import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DATA_DIR } from "./store.js";

// MCP OAuth 2.1 (authorization code + PKCE) for official remote MCP servers.
// Tokens are stored only in data/plugin-oauth.json and are never exported or logged.

const STORE = () => path.join(DATA_DIR, "plugin-oauth.json");
const pending = new Map(); // state -> session

function readStore() {
  try { return JSON.parse(fs.readFileSync(STORE(), "utf8")); } catch { return { tokens: {}, clients: {} }; }
}
function writeStore(s) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(STORE(), JSON.stringify(s, null, 2), { mode: 0o600 });
}

export function redirectUri() {
  return "http://127.0.0.1:" + (process.env.PORT || 8795) + "/oauth/callback";
}

const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function getJson(url) {
  const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) return null;
  try { return await res.json(); } catch { return null; }
}

function wellKnown(base, name) {
  const u = new URL(base);
  const p = u.pathname.replace(/\/$/, "");
  return [u.origin + "/.well-known/" + name + p, u.origin + p + "/.well-known/" + name, u.origin + "/.well-known/" + name];
}

export async function discoverAuthServer(resourceUrl) {
  let metaUrl = null;
  try {
    const res = await fetch(resourceUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "Blubbo", version: "1.0.0" } } }),
      signal: AbortSignal.timeout(15000)
    });
    const wa = res.headers.get("www-authenticate") || "";
    const m = /resource_metadata="([^"]+)"/.exec(wa);
    if (m) metaUrl = m[1];
  } catch {}
  let prm = metaUrl ? await getJson(metaUrl) : null;
  if (!prm) {
    for (const u of wellKnown(resourceUrl, "oauth-protected-resource")) {
      prm = await getJson(u);
      if (prm?.authorization_servers) break;
    }
  }
  const issuer = prm?.authorization_servers?.[0] || new URL(resourceUrl).origin;
  let meta = null;
  for (const u of [...wellKnown(issuer, "oauth-authorization-server"), ...wellKnown(issuer, "openid-configuration")]) {
    meta = await getJson(u);
    if (meta?.authorization_endpoint) break;
  }
  if (!meta?.authorization_endpoint || !meta?.token_endpoint) throw new Error("无法发现该服务的 OAuth 授权服务器");
  return { issuer, meta, resource: prm?.resource || resourceUrl, scopes: prm?.scopes_supported || meta.scopes_supported || [] };
}

async function registerClient(marketId, issuer, meta) {
  const store = readStore();
  const key = marketId + "|" + issuer + "|" + redirectUri();
  if (store.clients?.[key]) return store.clients[key];
  if (!meta.registration_endpoint) return null;
  const res = await fetch(meta.registration_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      client_name: "Blubbo",
      redirect_uris: [redirectUri()],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none"
    }),
    signal: AbortSignal.timeout(15000)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.client_id) return null;
  const client = { client_id: data.client_id, client_secret: data.client_secret || "" };
  store.clients = store.clients || {};
  store.clients[key] = client;
  writeStore(store);
  return client;
}

export async function startOAuth(item) {
  const found = await discoverAuthServer(item.url);
  const client = await registerClient(item.id, found.issuer, found.meta);
  if (!client) return { needsToken: true, reason: "该服务不支持自动注册客户端，请改用访问令牌（PAT / API Key）。" };
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  const state = b64url(crypto.randomBytes(24));
  pending.set(state, { marketId: item.id, verifier, client, meta: found.meta, resource: found.resource, createdAt: Date.now() });
  for (const [k, v] of pending) if (Date.now() - v.createdAt > 15 * 60 * 1000) pending.delete(k);
  const url = new URL(found.meta.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", client.client_id);
  url.searchParams.set("redirect_uri", redirectUri());
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (found.scopes?.length) url.searchParams.set("scope", found.scopes.join(" "));
  url.searchParams.set("resource", found.resource);
  return { authorizationUrl: url.toString(), state };
}

async function tokenRequest(meta, params, client) {
  const body = new URLSearchParams(params);
  body.set("client_id", client.client_id);
  const headers = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
  if (client.client_secret) headers.Authorization = "Basic " + Buffer.from(client.client_id + ":" + client.client_secret).toString("base64");
  const res = await fetch(meta.token_endpoint, { method: "POST", headers, body, signal: AbortSignal.timeout(20000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error("获取访问令牌失败（HTTP " + res.status + "）");
  return data;
}

function saveToken(marketId, data, session, previous = {}) {
  const store = readStore();
  store.tokens = store.tokens || {};
  store.tokens[marketId] = {
    access_token: data.access_token,
    refresh_token: data.refresh_token || previous.refresh_token || "",
    token_type: data.token_type || "Bearer",
    expires_at: data.expires_in ? Date.now() + Number(data.expires_in) * 1000 : 0,
    token_endpoint: session.meta.token_endpoint,
    client: session.client,
    resource: session.resource
  };
  writeStore(store);
}

export async function finishOAuth(query) {
  const session = pending.get(String(query.state || ""));
  if (!session) throw new Error("授权会话不存在或已过期，请回到 Blubbo 重新点击连接。");
  pending.delete(String(query.state));
  if (query.error) throw new Error("授权被拒绝：" + (query.error_description || query.error));
  if (!query.code) throw new Error("授权服务器没有返回授权码");
  const data = await tokenRequest(session.meta, {
    grant_type: "authorization_code",
    code: String(query.code),
    redirect_uri: redirectUri(),
    code_verifier: session.verifier,
    resource: session.resource
  }, session.client);
  saveToken(session.marketId, data, session);
  return session.marketId;
}

export function hasOAuthToken(marketId) {
  return Boolean(readStore().tokens?.[marketId]?.access_token);
}

export function clearOAuthToken(marketId) {
  const store = readStore();
  if (store.tokens?.[marketId]) { delete store.tokens[marketId]; writeStore(store); }
}

export async function getOAuthAccessToken(marketId) {
  const store = readStore();
  const t = store.tokens?.[marketId];
  if (!t) return null;
  if (t.expires_at && t.expires_at - Date.now() < 60 * 1000 && t.refresh_token) {
    try {
      const data = await tokenRequest({ token_endpoint: t.token_endpoint }, { grant_type: "refresh_token", refresh_token: t.refresh_token, resource: t.resource }, t.client);
      saveToken(marketId, data, { meta: { token_endpoint: t.token_endpoint }, client: t.client, resource: t.resource }, t);
      return data.access_token;
    } catch {
      return t.access_token;
    }
  }
  return t.access_token;
}

export async function applyOAuthHeader(config) {
  if (!config?.oauthMarketId) return config;
  const token = await getOAuthAccessToken(config.oauthMarketId);
  if (!token) return config;
  return { ...config, headers: { ...(config.headers || {}), Authorization: "Bearer " + token } };
}
