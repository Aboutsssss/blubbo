import { applyOAuthHeader } from "./mcp-oauth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { getMcpServers } from "./store.js";

const connections = new Map(); // serverId -> { client, transport, tools, status, error, lastConnectedAt }

function sanitizeName(str) {
  return String(str || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40);
}

export function getServerStatus(serverId) {
  const conn = connections.get(serverId);
  if (!conn) {
    return { status: "disconnected", error: null, tools: [], lastConnectedAt: null };
  }
  return {
    status: conn.status,
    error: conn.error,
    tools: conn.tools || [],
    lastConnectedAt: conn.lastConnectedAt || null
  };
}

export function getAllMcpStatuses() {
  const result = {};
  for (const [id] of connections) {
    result[id] = getServerStatus(id);
  }
  return result;
}

export async function disconnectMcpServer(serverId) {
  const conn = connections.get(serverId);
  if (!conn) return;
  try {
    if (conn.client) await conn.client.close();
  } catch {
    // ignore close errors
  }
  try {
    if (conn.transport && typeof conn.transport.close === "function") {
      await conn.transport.close();
    }
  } catch {
    // ignore
  }
  connections.delete(serverId);
}

export async function connectMcpServer(input) {
  const config = await applyOAuthHeader(input);
  await disconnectMcpServer(config.id);

  const state = {
    client: null,
    transport: null,
    tools: [],
    status: "connecting",
    error: null,
    lastConnectedAt: null
  };
  connections.set(config.id, state);

  try {
    const client = new Client(
      { name: "agent-studio", version: "1.0.5" },
      { capabilities: {} }
    );

    let transport;
    const transportType = config.transport || "stdio";

    if (transportType === "stdio") {
      if (!config.command) throw new Error("stdio 模式必须填写启动命令 (command)");
      const args = Array.isArray(config.args) ? config.args.map(String) : [];
      const env = { ...process.env, ...(config.env || {}) };
      const useShell = process.platform === "win32" && /\.(cmd|bat)$/i.test(config.command);
      transport = new StdioClientTransport({
        command: useShell ? "cmd.exe" : config.command,
        args: useShell ? ["/d", "/s", "/c", config.command, ...args] : args,
        env
      });
    } else if (transportType === "http") {
      if (!config.url) throw new Error("Streamable HTTP 模式必须填写 URL");
      const requestInit = config.headers && Object.keys(config.headers).length
        ? { headers: config.headers }
        : undefined;
      if (config.googleConnector) {
        const google = await import("./google-connectors.js");
        const def = google.GOOGLE_SERVICES[config.googleConnector];
        if (!def || config.url !== def.url) throw new Error("Google 连接地址无效，请重新连接");
        transport = new StreamableHTTPClientTransport(new URL(def.url), {
          fetch: async (url, init = {}) => {
            const target = new URL(typeof url === "string" || url instanceof URL ? String(url) : url.url);
            if (target.origin !== new URL(def.url).origin) throw new Error("已拒绝向其他地址发送 Google 授权");
            const headers = new Headers(init.headers || (typeof url === "object" && !(url instanceof URL) ? url.headers : undefined));
            headers.set("Authorization", "Bearer " + await google.googleAccessToken(config.googleConnector));
            return fetch(url, { ...init, headers });
          }
        });
      } else transport = new StreamableHTTPClientTransport(new URL(config.url), { requestInit });
    } else if (transportType === "sse") {
      if (!config.url) throw new Error("SSE 模式必须填写 URL");
      const requestInit = config.headers && Object.keys(config.headers).length
        ? { headers: config.headers }
        : undefined;
      transport = new SSEClientTransport(new URL(config.url), { requestInit });
    } else {
      throw new Error(`不支持的 MCP 传输类型: ${transportType}`);
    }

    await client.connect(transport);
    const listRes = await client.listTools();
    const rawTools = Array.isArray(listRes?.tools) ? listRes.tools : [];

    const tools = rawTools.map((t) => ({
      name: t.name,
      fullName: `mcp__${sanitizeName(config.id)}__${sanitizeName(t.name)}`,
      serverId: config.id,
      serverName: config.name || config.id,
      description: t.description || "",
      parameters: t.inputSchema || { type: "object", properties: {} }
    }));

    state.client = client;
    state.transport = transport;
    state.tools = await filterGoogleTools(config, tools);
    state.status = "connected";
    state.error = null;
    state.lastConnectedAt = new Date().toISOString();
    return getServerStatus(config.id);
  } catch (err) {
    state.status = "error";
    state.error = err.message || String(err);
    state.tools = [];
    return getServerStatus(config.id);
  }
}

export async function refreshMcpTools(serverId) {
  const conn = connections.get(serverId);
  const servers = getMcpServers();
  const cfg = servers.find((s) => s.id === serverId);
  if (!cfg) throw new Error("未找到该 MCP 服务器配置");

  if (!conn || conn.status !== "connected" || !conn.client) {
    return await connectMcpServer(cfg);
  }

  try {
    const listRes = await conn.client.listTools();
    const rawTools = Array.isArray(listRes?.tools) ? listRes.tools : [];
    conn.tools = await filterGoogleTools(cfg, rawTools.map((t) => ({
      name: t.name,
      fullName: `mcp__${sanitizeName(cfg.id)}__${sanitizeName(t.name)}`,
      serverId: cfg.id,
      serverName: cfg.name || cfg.id,
      description: t.description || "",
      parameters: t.inputSchema || { type: "object", properties: {} }
    })));
    conn.error = null;
    return getServerStatus(serverId);
  } catch (err) {
    conn.status = "error";
    conn.error = err.message || String(err);
    return getServerStatus(serverId);
  }
}

export async function getMcpToolsForBot(enabledMcpIds = []) {
  const servers = getMcpServers();
  const tools = [];
  for (const id of enabledMcpIds) {
    const cfg = servers.find((s) => s.id === id);
    if (!cfg || cfg.enabled === false) continue;
    let conn = connections.get(id);
    if (!conn || conn.status !== "connected") {
      await connectMcpServer(cfg);
      conn = connections.get(id);
    }
    if (conn && conn.status === "connected" && conn.tools.length) {
      tools.push(...conn.tools);
    }
  }
  return tools;
}

async function filterGoogleTools(config, tools) {
  if (!config.googleConnector || config.googleMode === "write") return tools;
  const { googleReadOnlyTool } = await import("./google-connectors.js");
  return tools.filter(t => googleReadOnlyTool(t.name));
}

export async function callMcpTool(serverId, toolName, args = {}) {
  const current = getMcpServers().find(s => s.id === serverId);
  if (serverId.startsWith("google_") && (!current || current.enabled === false)) throw new Error("Google 连接已断开或停用");
  if (current?.googleConnector && current.googleMode !== "write") {
    const { googleReadOnlyTool } = await import("./google-connectors.js");
    if (!googleReadOnlyTool(toolName)) throw new Error("此 Google 连接为只读，请在插件设置中重新授权以允许修改");
  }
  let conn = connections.get(serverId);
  if (!conn || conn.status !== "connected" || !conn.client) {
    const cfg = getMcpServers().find((s) => s.id === serverId);
    if (!cfg) throw new Error(`未找到 MCP 服务器: ${serverId}`);
    await connectMcpServer(cfg);
    conn = connections.get(serverId);
  }
  if (!conn || conn.status !== "connected" || !conn.client) {
    throw new Error(`MCP 服务器未连接: ${conn?.error || serverId}`);
  }
  const result = await conn.client.callTool({ name: toolName, arguments: args || {} });
  return result;
}

export async function shutdownAllMcp() {
  const ids = Array.from(connections.keys());
  await Promise.allSettled(ids.map((id) => disconnectMcpServer(id)));
}
