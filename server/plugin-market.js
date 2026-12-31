import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync, zipSync, strToU8, strFromU8 } from "./zip-lite.js";
import { DATA_DIR, uid, getMcpServers, saveMcpServers, getSettings, saveSettings } from "./store.js";
import { PLUGINS_DIR, loadPlugins, listPlugins } from "./plugins.js";
import { connectMcpServer, disconnectMcpServer, getServerStatus } from "./mcp-manager.js";
import { startOAuth, finishOAuth, hasOAuthToken, clearOAuthToken } from "./mcp-oauth.js";

const REGISTRY_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "plugin-registry.json");
const STATE_PATH = path.join(DATA_DIR, "plugin-market.json");

function registry() {
  return JSON.parse(fs.readFileSync(REGISTRY_PATH, "utf8"));
}

function readState() {
  try { return JSON.parse(fs.readFileSync(STATE_PATH, "utf8")); } catch { return { connections: {} }; }
}
function writeState(state) {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
}

function commandExists(cmd) {
  const paths = String(process.env.PATH || "").split(path.delimiter);
  const exts = process.platform === "win32" ? ["", ".cmd", ".exe"] : [""];
  return paths.some((dir) => exts.some((ext) => {
    try { return fs.existsSync(path.join(dir, cmd + ext)); } catch { return false; }
  }));
}

function mask(value) {
  const s = String(value || "");
  if (!s) return "";
  if (s.length <= 6) return "••••";
  return s.slice(0, 2) + "••••" + s.slice(-2);
}

export function marketCatalog() {
  const reg = registry();
  const state = readState();
  const settings = getSettings();
  const disabled = new Set(settings.globalDisabledPlugins || []);
  const plugins = listPlugins(settings.globalDisabledPlugins || []);
  const servers = getMcpServers();
  const items = reg.items.map((item) => {
    let connected = false;
    let status = null;
    if (item.kind === "builtin") {
      connected = plugins.some((p) => p.id === item.pluginId) && !disabled.has(item.pluginId);
    } else {
      const link = state.connections[item.id];
      const server = link && servers.find((s) => s.id === link.serverId);
      connected = Boolean(server);
      status = server ? getServerStatus(server.id).status : null;
    }
    const missing = item.requires && !commandExists(item.requires) ? "需要先安装 " + item.requires : null;
    return {
      id: item.id,
      name: item.name,
      category: item.category,
      description: item.description,
      icon: item.icon,
      logo: item.logo || "",
      auth: item.auth || "",
      transport: item.kind === "builtin" ? "builtin" : (item.transport || "stdio"),
      url: item.url || "",
      commandLine: item.kind === "builtin" || item.transport === "http" ? "" : [item.command, ...(item.args || [])].filter(Boolean).join(" "),
      recommended: Boolean(item.recommended),
      kind: item.kind,
      homepage: item.homepage || "",
      fields: (item.fields || []).map((f) => ({ key: f.key, label: f.label, secret: Boolean(f.secret), required: f.required !== false, placeholder: f.placeholder || "" })),
      connected,
      ...(item.office ? { office: true } : {}),
      status,
      unavailable: missing
    };
  });
  return { categories: reg.categories, items, connectedCount: items.filter((i) => i.connected).length };
}

export async function connectMarketItem(id, values = {}) {
  const item = registry().items.find((i) => i.id === id);
  if (!item) throw new Error("插件不存在");
  if (item.requires && !commandExists(item.requires)) throw new Error("需要先安装 " + item.requires);
  for (const field of item.fields || []) {
    if (field.required !== false && !String(values[field.key] || "").trim()) throw new Error("请填写" + field.label);
  }
  if (item.auth === "oauth" && !hasOAuthToken(item.id) && !(item.fields || []).some((f) => String(values[f.key] || "").trim())) {
    throw new Error("请先登录授权，或填写访问令牌");
  }
  if (item.kind === "builtin") {
    const settings = getSettings();
    settings.globalDisabledPlugins = (settings.globalDisabledPlugins || []).filter((x) => x !== item.pluginId);
    saveSettings(settings);
    return marketCatalog();
  }
  await disconnectMarketItem(id, { silent: true });
  const env = {};
  const headers = {};
  let args = [...(item.args || [])];
  for (const field of item.fields || []) {
    const value = String(values[field.key] || "").trim();
    if (field.arg) args = args.map((a) => a.replaceAll("${" + field.key + "}", value));
    else if (field.header) { if (value) headers[field.header] = (field.prefix || "") + value; }
    else if (value) env[field.key] = value;
  }
  const command = item.command === "npx" && process.platform === "win32" ? "npx.cmd" : item.command;
  const server = {
    id: uid("mcp"),
    name: item.name,
    description: item.description,
    transport: item.transport || "stdio",
    command: item.transport === "http" ? "" : command || "",
    args: item.transport === "http" ? [] : args,
    env,
    url: item.url || "",
    headers,
    enabled: true,
    marketId: item.id,
    ...(item.auth === "oauth" && hasOAuthToken(item.id) && !headers.Authorization ? { oauthMarketId: item.id } : {}),
    createdAt: new Date().toISOString()
  };
  const servers = getMcpServers();
  servers.push(server);
  saveMcpServers(servers);
  const state = readState();
  state.connections[item.id] = { serverId: server.id, connectedAt: new Date().toISOString() };
  writeState(state);
  let runtime = null;
  try { runtime = await connectMcpServer(server); } catch (err) { runtime = { status: "error", error: err.message }; }
  return { ...marketCatalog(), runtime: runtime ? { status: runtime.status, error: runtime.error || null, tools: (runtime.tools || []).length } : null };
}

export async function disconnectMarketItem(id, { silent } = {}) {
  const item = registry().items.find((i) => i.id === id);
  if (!item) throw new Error("插件不存在");
  if (item.kind === "builtin") {
    const settings = getSettings();
    const disabled = new Set(settings.globalDisabledPlugins || []);
    disabled.add(item.pluginId);
    settings.globalDisabledPlugins = [...disabled];
    saveSettings(settings);
    return marketCatalog();
  }
  const state = readState();
  const link = state.connections[item.id];
  if (link) {
    await disconnectMcpServer(link.serverId);
    saveMcpServers(getMcpServers().filter((s) => s.id !== link.serverId));
    delete state.connections[item.id];
    writeState(state);
  }
  if (!silent) clearOAuthToken(id);
  return silent ? null : marketCatalog();
}

function safeId(id) {
  const value = String(id || "").trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,60}$/.test(value)) throw new Error("插件 ID 只能包含字母、数字、下划线和短横线");
  return value;
}

export function installPluginZip(buffer) {
  let files;
  try { files = unzipSync(new Uint8Array(buffer)); } catch { throw new Error("无法读取 ZIP 文件"); }
  const names = Object.keys(files).filter((n) => !n.endsWith("/") && !n.includes("__MACOSX/") && !path.basename(n).startsWith("."));
  const manifestName = names.find((n) => n === "manifest.json") || names.find((n) => n.split("/").length === 2 && n.endsWith("/manifest.json"));
  if (!manifestName) throw new Error("ZIP 中没有 manifest.json");
  const prefix = manifestName.slice(0, -"manifest.json".length);
  let manifest;
  try { manifest = JSON.parse(strFromU8(files[manifestName])); } catch { throw new Error("manifest.json 不是有效的 JSON"); }
  const id = safeId(manifest.id);
  if (["office-pptx", "office-xlsx", "office-docx", "office-pdf"].includes(id)) throw new Error("已存在同名内置插件：" + id);
  if (!manifest.name) throw new Error("manifest.json 缺少 name");
  const entry = manifest.entry || "index.js";
  if (entry.includes("..") || path.isAbsolute(entry)) throw new Error("入口文件路径无效");
  if (!files[prefix + entry]) throw new Error("ZIP 中缺少入口文件 " + entry);
  const target = path.join(PLUGINS_DIR, id);
  if (fs.existsSync(target)) throw new Error("已存在同名插件：" + id);
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    const rel = name.slice(prefix.length);
    if (!rel || rel.split("/").includes("..")) continue;
    const dest = path.join(target, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, files[name]);
  }
  return { id, name: manifest.name };
}

export function exportPluginZip(id) {
  const pluginId = safeId(id);
  const dir = path.join(PLUGINS_DIR, pluginId);
  if (!fs.existsSync(path.join(dir, "manifest.json"))) throw new Error("插件不存在");
  const entries = {};
  const walk = (current, rel) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const next = path.join(current, entry.name);
      const nextRel = rel ? rel + "/" + entry.name : entry.name;
      if (entry.isDirectory()) walk(next, nextRel);
      else entries[pluginId + "/" + nextRel] = new Uint8Array(fs.readFileSync(next));
    }
  };
  walk(dir, "");
  entries[pluginId + "/PUBLISH.md"] = strToU8([
    "# 提交到 Blubbo 插件登记表",
    "",
    "Blubbo 目前没有托管的公开插件市场。要把这个插件分享给其他人：",
    "",
    "1. 把这个 ZIP 发给对方，对方在「插件 → 添加插件 → 导入插件」中导入。",
    "2. 如果希望它出现在随软件附带的插件市场里，请在 https://github.com/Aboutsssss/blubbo 提交 Pull Request，",
    "   在 server/plugin-registry.json 中添加一条记录，并附上插件说明。",
    ""
  ].join("\n"));
  return { name: pluginId + ".zip", buffer: Buffer.from(zipSync(entries)) };
}

function callbackPage(title, message) {
  const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  return "<!doctype html><html lang=\"zh-CN\"><meta charset=\"utf-8\"><title>" + esc(title) + "</title><body style=\"font-family:sans-serif;padding:40px;text-align:center\"><h2>" + esc(title) + "</h2><p>" + esc(message) + "</p><script>setTimeout(function(){window.close()},2500)<\/script></body></html>";
}

export function registerPluginMarketRoutes(app) {
  app.post("/api/plugin-market/:id/oauth/start", async (req, res) => {
    try {
      const item = registry().items.find((i) => i.id === req.params.id);
      if (!item || item.auth !== "oauth" || !item.url) throw new Error("这个插件不支持登录授权");
      res.json(await startOAuth(item));
    } catch (err) { res.status(400).json({ error: err.message }); }
  });
  app.get("/api/plugin-market/:id/oauth/status", (req, res) => {
    const state = readState();
    const link = state.connections[req.params.id];
    const server = link && getMcpServers().find((s) => s.id === link.serverId);
    res.json({ authorized: hasOAuthToken(req.params.id), connected: Boolean(server) });
  });
  app.get("/oauth/callback", async (req, res) => {
    try {
      const marketId = await finishOAuth(req.query || {});
      await connectMarketItem(marketId, {});
      res.type("html").send(callbackPage("授权成功", "已连接插件，可以关闭此页面并返回 Blubbo。"));
    } catch (err) {
      res.status(400).type("html").send(callbackPage("授权失败", err.message));
    }
  });
  app.get("/api/plugin-market", (_req, res) => res.json(marketCatalog()));
  app.post("/api/plugin-market/:id/connect", async (req, res) => {
    try { res.json(await connectMarketItem(req.params.id, req.body?.values || {})); }
    catch (err) { res.status(400).json({ error: err.message }); }
  });
  app.post("/api/plugin-market/:id/disconnect", async (req, res) => {
    try { res.json(await disconnectMarketItem(req.params.id)); }
    catch (err) { res.status(400).json({ error: err.message }); }
  });
  app.post("/api/plugins/import", async (req, res) => {
    try {
      const raw = String(req.body?.data || "");
      const base64 = raw.includes(",") ? raw.slice(raw.indexOf(",") + 1) : raw;
      if (!base64) throw new Error("没有收到 ZIP 文件");
      const installed = installPluginZip(Buffer.from(base64, "base64"));
      await loadPlugins();
      res.json({ ok: true, plugin: installed, plugins: listPlugins(getSettings().globalDisabledPlugins || []) });
    } catch (err) { res.status(400).json({ error: err.message }); }
  });
  app.get("/api/plugins/:id/export", (req, res) => {
    try {
      const out = exportPluginZip(req.params.id);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", "attachment; filename=\"" + out.name + "\"");
      res.send(out.buffer);
    } catch (err) { res.status(400).json({ error: err.message }); }
  });
  app.post("/api/plugins/builder-chat", async (req, res) => {
    res.status(501).json({ error: "由前端创建会话" });
  });
}
