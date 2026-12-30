import assert from "node:assert/strict";
import fs from "node:fs";

const BASE = "http://127.0.0.1:8795";
const MOCK = "http://127.0.0.1:8799";

async function api(path, method = "GET", body) {
  const r = await fetch(BASE + "/api" + path, {
    method, headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(path + " -> " + r.status + " " + JSON.stringify(d));
  return d;
}
async function chat(id, content) {
  const r = await fetch(BASE + "/api/conversations/" + id + "/messages", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content })
  });
  const text = await r.text();
  assert.ok(!text.includes("event: error"), text);
  return text;
}
async function systemPrompt() {
  const last = await (await fetch(MOCK + "/v1/last-request")).json();
  return String(last.messages?.[0]?.content || "");
}
const hasTool = async () => {
  const last = await (await fetch(MOCK + "/v1/last-request")).json();
  return (last.tools || []).some((t) => t.function?.name === "save_memory");
};

const created = { bots: [], projects: [], conversations: [], memories: [] };
const settingsBefore = await api("/settings");
try {
  const model = await api("/models", "POST", {
    displayName: "记忆开关测试模型", providerType: "openai", providerName: "Mock",
    baseUrl: MOCK + "/v1", modelName: "mock-memory",
    capabilities: { text: true, vision: true, tools: true }
  });
  created.model = model.id;
  const bot = await api("/bots", "POST", { name: "记忆开关测试", defaultModelId: model.id });
  created.bots.push(bot.id);

  const folder = fs.mkdtempSync("/tmp/blubbo-memory-project-");
  const project = await api("/projects", "POST", { name: "记忆测试项目", folderPath: folder });
  created.projects.push(project.id);

  const g = await api("/memories", "POST", { content: "全局记忆标记ALPHA", scope: "global" });
  const pm = await api("/memories", "POST", { content: "项目记忆标记BETA", scope: "project", projectId: project.id });
  created.memories.push(g.id, pm.id);

  await api("/settings", "PUT", { globalMemoryEnabled: true, projectMemoryEnabled: true });
  const conv = await api("/conversations", "POST", { botId: bot.id, modelId: model.id, projectId: project.id });
  created.conversations.push(conv.id);
  await chat(conv.id, "看看记忆");
  let sys = await systemPrompt();
  assert.ok(sys.includes("全局记忆标记ALPHA"), "global memory should be injected");
  assert.ok(sys.includes("项目记忆标记BETA"), "project memory should be injected");
  assert.equal(await hasTool(), true);
  console.log("ok: enabled toggles inject global and project memory");

  await chat(conv.id, "记住：项目默认保存GAMMA");
  let memories = await api("/memories");
  const gamma = memories.find((m) => m.content === "项目默认保存GAMMA");
  assert.ok(gamma, "save_memory should store");
  assert.equal(gamma.scope, "project");
  assert.equal(gamma.projectId, project.id);
  console.log("ok: save_memory defaults to the current project");

  await api("/settings", "PUT", { globalMemoryEnabled: false });
  await chat(conv.id, "全局关闭后");
  sys = await systemPrompt();
  assert.ok(!sys.includes("全局记忆标记ALPHA"), "global off should not inject global memory");
  assert.ok(sys.includes("项目记忆标记BETA"), "project memory remains when only global is off");
  const beforeGlobal = (await api("/memories")).filter((m) => m.scope === "global").length;
  await chat(conv.id, "记住：不应写入全局DELTA");
  memories = await api("/memories");
  assert.ok(!memories.some((m) => m.content === "不应写入全局DELTA" && m.scope === "global"));
  assert.equal(memories.filter((m) => m.scope === "global").length, beforeGlobal);
  console.log("ok: global off => no global injection; default save stays in project");

  await api("/settings", "PUT", { projectMemoryEnabled: false });
  await chat(conv.id, "两个都关闭");
  sys = await systemPrompt();
  assert.ok(!sys.includes("全局记忆标记ALPHA"));
  assert.ok(!sys.includes("项目记忆标记BETA"));
  assert.equal(await hasTool(), false, "save_memory should be unavailable when both are off");
  const countBefore = (await api("/memories")).length;
  await chat(conv.id, "记住：全部关闭EPSILON");
  assert.equal((await api("/memories")).length, countBefore);
  console.log("ok: both off => no injection and no save");

  await api("/settings", "PUT", { globalMemoryEnabled: true, projectMemoryEnabled: false });
  const plain = await api("/conversations", "POST", { botId: bot.id, modelId: model.id });
  created.conversations.push(plain.id);
  await chat(plain.id, "没有项目");
  sys = await systemPrompt();
  assert.ok(sys.includes("全局记忆标记ALPHA"));
  assert.ok(!sys.includes("项目记忆标记BETA"));
  await chat(plain.id, "记住：无项目写入全局ZETA");
  const zeta = (await api("/memories")).find((m) => m.content === "无项目写入全局ZETA");
  assert.ok(zeta);
  assert.equal(zeta.scope, "global");
  console.log("ok: without a project, save_memory writes global memory");

  await api("/settings", "PUT", { globalMemoryEnabled: false, projectMemoryEnabled: true });
  await chat(plain.id, "全局关闭且无项目");
  sys = await systemPrompt();
  assert.ok(!sys.includes("全局记忆标记ALPHA"));
  assert.equal(await hasTool(), false);
  const count2 = (await api("/memories")).length;
  await chat(plain.id, "记住：不能保存ETA");
  assert.equal((await api("/memories")).length, count2);
  console.log("ok: global off and no project => no save");

  await api("/settings", "PUT", { globalMemoryEnabled: true, projectMemoryEnabled: true });
  await api("/bots/" + bot.id, "PUT", { useLongTermMemory: false });
  await chat(conv.id, "bot 关闭长期记忆");
  sys = await systemPrompt();
  assert.ok(!sys.includes("全局记忆标记ALPHA"));
  assert.ok(!sys.includes("项目记忆标记BETA"));
  assert.equal(await hasTool(), false);
  const count3 = (await api("/memories")).length;
  await chat(conv.id, "记住：bot关闭THETA");
  assert.equal((await api("/memories")).length, count3);
  console.log("ok: per-bot toggle off => no injection and no save");

  const overview = await api("/memory-overview");
  assert.ok(overview.projects.some((p) => p.projectId === project.id && p.count >= 1));
  console.log("ok: overview lists project memory");
  console.log("ALL MEMORY TOGGLE TESTS PASSED");
} finally {
  await api("/settings", "PUT", {
    globalMemoryEnabled: settingsBefore.globalMemoryEnabled !== false,
    projectMemoryEnabled: settingsBefore.projectMemoryEnabled !== false
  }).catch(() => {});
  for (const id of created.conversations) await fetch(BASE + "/api/conversations/" + id, { method: "DELETE" }).catch(() => {});
  for (const id of created.projects) await fetch(BASE + "/api/projects/" + id, { method: "DELETE" }).catch(() => {});
  for (const id of created.bots) await fetch(BASE + "/api/bots/" + id, { method: "DELETE" }).catch(() => {});
  if (created.model) await fetch(BASE + "/api/models/" + created.model, { method: "DELETE" }).catch(() => {});
  const leftovers = await api("/memories").catch(() => []);
  for (const m of leftovers) {
    if (String(m.content).includes("标记") || /GAMMA|DELTA|EPSILON|ZETA|ETA|THETA/.test(m.content)) {
      await fetch(BASE + "/api/memories/" + m.id, { method: "DELETE" }).catch(() => {});
    }
  }
}
