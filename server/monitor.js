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

export function addMemory(botId, content, source = "user") {
  const text = String(content || "").trim();
  if (!getBots().some((b) => b.id === botId)) throw new Error("智能体不存在");
  if (!text) throw new Error("记忆内容不能为空");
  if (text.length > 4000) throw new Error("单条记忆不能超过 4000 字");
  const memories = list("memories");
  const existing = memories.find((m) => m.botId === botId && m.content === text);
  if (existing) return existing;
  const now = new Date().toISOString();
  const item = { id: uid("mem"), botId, content: text, enabled: true, source, createdAt: now, updatedAt: now };
  memories.push(item);
  save("memories", memories);
  return item;
}

export function memoryPrompt(botId) {
  const memories = list("memories").filter((m) => m.botId === botId && m.enabled !== false);
  if (!memories.length) return "";
  let size = 0;
  const lines = [];
  for (const m of [...memories].reverse()) {
    if (size + m.content.length > 12000) break;
    lines.push("- " + m.content);
    size += m.content.length;
  }
  return "\n\n<bot_memory>\n以下是当前智能体保存的长期记忆：\n" + lines.reverse().join("\n") + "\n</bot_memory>";
}
