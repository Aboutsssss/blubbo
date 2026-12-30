// Additional workspace features: persistent collections, monitoring and scheduling.
import { readJson, writeJson, uid, getBots, getModels, getConversations, saveConversations } from "./store.js";

export const collections = {
  get memories() { return readJson("memories.json", []); },
  get tasks() { return readJson("tasks.json", []); },
  get channels() { return readJson("channels.json", []); },
  get groups() { return readJson("groups.json", []); }
};

export function list(name) {
  return readJson(name + ".json", []);
}
export function save(name, value) {
  writeJson(name + ".json", value);
}

export function addLog(entry) {
  const logs = readJson("logs.json", []);
  logs.unshift({ id: uid("log"), createdAt: new Date().toISOString(), level: "info", ...entry });
  writeJson("logs.json", logs.slice(0, 1000));
}

export function addUsage(entry) {
  const usage = readJson("usage.json", []);
  usage.push({ id: uid("use"), createdAt: new Date().toISOString(), ...entry });
  writeJson("usage.json", usage);
}

function normalizeMemory(m) {
  if (!m.scope) m.scope = "global";
  if (m.scope !== "project") m.scope = "global";
  if (m.scope === "global") delete m.projectId;
  return m;
}

export function listMemories() {
  const memories = list("memories");
  let changed = false;
  for (const m of memories) {
    if (!m.scope) { normalizeMemory(m); changed = true; }
  }
  if (changed) save("memories", memories);
  return memories;
}

export function memorySettings() {
  const settings = readJson("settings.json", {});
  return {
    globalMemoryEnabled: settings.globalMemoryEnabled !== false,
    projectMemoryEnabled: settings.projectMemoryEnabled !== false
  };
}

export function addMemory(botId, content, source = "user", options = {}) {
  const text = String(content || "").trim();
  if (botId && !getBots().some((b) => b.id === botId)) throw new Error("智能体不存在");
  if (!text) throw new Error("记忆内容不能为空");
  if (text.length > 4000) throw new Error("单条记忆不能超过 4000 字");
  const scope = options.scope === "project" ? "project" : "global";
  const projectId = scope === "project" ? String(options.projectId || "") : "";
  if (scope === "project" && !projectId) throw new Error("项目记忆需要指定项目");
  const memories = listMemories();
  const existing = memories.find((m) => m.scope === scope && (scope === "global" || m.projectId === projectId) && m.content === text);
  if (existing) return existing;
  const now = new Date().toISOString();
  const item = { id: uid("mem"), botId: botId || "", content: text, enabled: true, source, scope, createdAt: now, updatedAt: now };
  if (scope === "project") item.projectId = projectId;
  memories.push(item);
  save("memories", memories);
  return item;
}

function memoryLines(memories) {
  let size = 0;
  const lines = [];
  for (const m of [...memories].reverse()) {
    if (m.enabled === false) continue;
    if (size + m.content.length > 12000) break;
    lines.push("- " + m.content);
    size += m.content.length;
  }
  return lines.reverse();
}

export function memoryPrompt(botId, projectId = null, bot = null) {
  if (bot && bot.useLongTermMemory === false) return "";
  const flags = memorySettings();
  const memories = listMemories();
  let out = "";
  if (flags.globalMemoryEnabled) {
    const lines = memoryLines(memories.filter((m) => m.scope === "global"));
    if (lines.length) out += "\n\n<global_memory>\n以下是全局长期记忆（用户偏好、习惯和长期上下文），适用于所有项目：\n" + lines.join("\n") + "\n</global_memory>";
  }
  if (flags.projectMemoryEnabled && projectId) {
    const lines = memoryLines(memories.filter((m) => m.scope === "project" && m.projectId === projectId));
    if (lines.length) out += "\n\n<project_memory>\n以下是当前项目的长期记忆（项目规则、经验和上下文）：\n" + lines.join("\n") + "\n</project_memory>";
  }
  return out;
}
