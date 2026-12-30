import { getBots, getSettings, getMcpServers } from "./store.js";
import { listSkills } from "./skills.js";
import { listPlugins } from "./plugins.js";
import { getServerStatus, connectMcpServer } from "./mcp-manager.js";

const pending = new Map();
const enc = (v) => String(v).replace(/[\s%]/g, (c) => encodeURIComponent(c));

function connectOnce(cfg) {
  if (!pending.has(cfg.id)) {
    pending.set(cfg.id, connectMcpServer(cfg).finally(() => pending.delete(cfg.id)));
  }
  return pending.get(cfg.id);
}

export async function slashCatalog(bot, { discover = false } = {}) {
  const settings = getSettings();
  const skillSet = new Set(bot.enabledSkillIds || []);
  const skills = listSkills().map((s) => {
    const enabled = skillSet.has(s.id) || skillSet.has(s.name);
    return {
      id: s.id, kind: "skill", name: s.name, description: s.description || "",
      enabled, status: enabled ? "" : "未在此 Bot 启用",
      token: "/skill:" + enc(s.id), instructions: s.instructions
    };
  });

  const pluginSet = new Set(bot.enabledPluginIds || []);
  const plugins = listPlugins(settings.globalDisabledPlugins || []).map((p) => {
    const inBot = pluginSet.has(p.id);
    const enabled = inBot && p.enabled && !p.error;
    const status = !inBot ? "未在此 Bot 启用" : !p.enabled ? "插件已全局停用" : p.error ? "插件加载失败" : "";
    return {
      id: p.id, name: p.name, description: p.description, enabled, status,
      tools: p.tools.map((t) => ({
        kind: "plugin", name: t.name, description: t.description,
        enabled, status, token: "/plugin:" + enc(p.id) + "." + enc(t.name),
        fullName: t.fullName
      }))
    };
  });

  const mcpSet = new Set(bot.enabledMcpIds || []);
  const servers = getMcpServers();
  if (discover) {
    const tasks = servers.filter((s) => s.enabled !== false && getServerStatus(s.id).status === "disconnected")
      .map((s) => connectOnce(s).catch(() => null));
    if (tasks.length) {
      let timer;
      await Promise.race([
        Promise.allSettled(tasks),
        new Promise((resolve) => { timer = setTimeout(resolve, 3000); })
      ]);
      clearTimeout(timer);
    }
  }
  const mcp = servers.map((s) => {
    const st = getServerStatus(s.id);
    const inBot = mcpSet.has(s.id);
    const enabled = inBot && s.enabled !== false && st.status === "connected";
    const status = !inBot ? "未在此 Bot 启用" : s.enabled === false ? "MCP 已全局停用" :
      st.status === "connecting" ? "正在连接" : st.status !== "connected" ? "MCP 未连接" : "";
    return {
      id: s.id, name: s.name || s.id, description: s.description || "", enabled, status,
      tools: (st.tools || []).map((t) => ({
        kind: "mcp", name: t.name, description: t.description,
        enabled, status, token: "/mcp:" + enc(s.id) + "." + enc(t.name),
        fullName: t.fullName
      }))
    };
  });
  return { skills, plugins, mcp };
}

export function registerSlashRoutes(app) {
  app.get("/api/slash-commands", async (req, res) => {
    const bots = getBots();
    const bot = req.query.botId ? bots.find((b) => b.id === req.query.botId) : bots[0];
    if (!bot) return res.status(404).json({ error: "未找到智能体" });
    const catalog = await slashCatalog(bot, { discover: true });
    res.json({
      ...catalog,
      skills: catalog.skills.map(({ instructions, ...s }) => s)
    });
  });
}

export async function resolveSlashCommands(bot, text) {
  const source = String(text || "");
  const pattern = /(^|\s)(\/(?:skill|plugin|mcp):[^\s]+)/g;
  const requested = [];
  for (const m of source.matchAll(pattern)) requested.push(m[2]);
  if (!requested.length) return { prompt: "", tools: [] };

  const catalog = await slashCatalog(bot);
  const all = [
    ...catalog.skills,
    ...catalog.plugins.flatMap((p) => p.tools),
    ...catalog.mcp.flatMap((p) => p.tools)
  ];
  let prompt = "";
  const tools = [];
  const seen = new Set();
  for (const raw of requested) {
    // Allow punctuation immediately following a token.
    let item = all.find((x) => x.token === raw);
    if (!item) {
      const cleaned = raw.replace(/[，。！？；：、,.!?;:]+$/u, "");
      item = all.find((x) => x.token === cleaned);
    }
    if (!item) {
      const skillName = raw.startsWith("/skill:") ? raw.slice(7) : "";
      item = catalog.skills.find((s) => s.name === skillName);
    }
    if (!item) {
      prompt += "\n用户指定的指令 " + raw + " 不存在或当前不可用。请告知用户，不要假装已执行。";
      continue;
    }
    if (seen.has(item.token)) continue;
    seen.add(item.token);
    if (!item.enabled) {
      prompt += "\n用户指定的指令 " + item.token + " 不可用（" + item.status + "）。不要执行该技能或工具，并请告知用户先启用它。";
      continue;
    }
    if (item.kind === "skill") {
      prompt += "\n\n<forced_skill name=" + JSON.stringify(item.name) + ">\n用户要求本轮使用以下技能，请遵循其完整内容：\n" +
        (item.instructions || "") + "\n</forced_skill>";
    } else {
      tools.push(item.fullName);
      prompt += "\n用户明确要求本轮使用" + (item.kind === "plugin" ? "插件" : "MCP") + "工具 " + item.fullName +
        "。请先调用该工具，再根据工具返回结果回答。";
    }
  }
  return { prompt, tools };
}
