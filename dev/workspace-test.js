import assert from "node:assert/strict";

const BASE = process.env.STUDIO_URL || "http://127.0.0.1:8795";
const MOCK = process.env.MOCK_URL || "http://127.0.0.1:8799";
const cleanup = [];
async function api(path, method = "GET", body) {
  const r = await fetch(BASE + "/api" + path, {
    method, headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const d = await r.json();
  if (!r.ok) throw new Error(path + " -> " + r.status + " " + JSON.stringify(d));
  return d;
}
async function post(path, body, resource = path) {
  const d = await api(path, "POST", body);
  if (d.id) cleanup.push(resource + "/" + d.id);
  return d;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(250);
  }
  throw new Error("等待超时");
}
async function chat(id, content) {
  const r = await fetch(BASE + "/api/conversations/" + id + "/messages", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content })
  });
  const text = await r.text();
  assert(!text.includes("event: error"), text);
  return text;
}

try {
  const model = await post("/models", {
    displayName: "新增功能测试模型", providerType: "openai", providerName: "Mock",
    baseUrl: MOCK + "/v1", modelName: "mock-workspace",
    capabilities: { text: true, vision: true, tools: true }
  });
  const a = await post("/bots", { name: "测试甲", defaultModelId: model.id });
  const b = await post("/bots", { name: "测试乙", defaultModelId: model.id });

  const mem = await post("/memories", { botId: a.id, content: "测试记忆：偏好蓝色包装" });
  const conv = await post("/conversations", { botId: a.id, modelId: model.id });
  await chat(conv.id, "读取一下我的偏好");
  let last = await (await fetch(MOCK + "/v1/last-request")).json();
  assert(last.messages[0].content.includes("测试记忆：偏好蓝色包装"));
  await chat(conv.id, "记住：每周一检查库存");
  assert((await api("/memories")).some((m) => m.botId === a.id && m.source === "model" && m.content === "每周一检查库存"));
  const other = await post("/conversations", { botId: b.id, modelId: model.id });
  await chat(other.id, "读取一下我的偏好");
  last = await (await fetch(MOCK + "/v1/last-request")).json();
  assert(last.messages[0].content.includes("测试记忆：偏好蓝色包装"), "全局记忆应被其他智能体读取");
  await api("/memories/" + mem.id, "PUT", { enabled: false });
  await chat(conv.id, "再次读取");
  last = await (await fetch(MOCK + "/v1/last-request")).json();
  assert(!last.messages[0].content.includes("测试记忆：偏好蓝色包装"));
  console.log("Memory: injection, global sharing, disable and save_memory tool passed");

  const group = await post("/groups", { title: "测试群聊", participantBotIds: [a.id, b.id], hiveMode: "discussion" });
  const gr = await fetch(BASE + "/api/groups/" + group.id + "/messages", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: "群聊讨论产品方案" })
  });
  const gt = await gr.text();
  assert(gt.includes("event: group_done"), gt);
  const saved = (await api("/groups")).find((g) => g.id === group.id);
  assert.deepEqual(saved.messages.map((m) => m.role), ["user", "assistant", "assistant"]);
  assert.deepEqual(saved.messages.slice(1).map((m) => m.botId), [a.id, b.id]);
  assert(saved.messages[2].content.trim().length > 0 && !saved.messages[2].error);
  console.log("Group chat: sequential replies passed");

  assert((await api("/search?q=" + encodeURIComponent("群聊讨论产品方案"))).some((c) => c.id === group.id));
  console.log("Search passed");

  const todo = await post("/tasks", { title: "测试待办", type: "todo" });
  assert((await api("/tasks/" + todo.id, "PUT", { completed: true })).completed);
  const scheduled = await api("/tasks", "POST", {
    title: "测试定时任务", type: "prompt", botId: a.id, prompt: "生成一份测试报告",
    schedule: { type: "once", runAt: new Date(Date.now() + 1500).toISOString() }
  });
  cleanup.push("/tasks/" + scheduled.id);
  const done = await until(async () => {
    const t = (await api("/tasks")).find((x) => x.id === scheduled.id);
    if (t?.lastStatus === "error") throw new Error(t.lastError);
    return t?.lastStatus === "success" && t;
  });
  cleanup.push("/conversations/" + done.lastConversationId);
  assert.equal(done.nextRunAt, null);
  console.log("Tasks: todo and scheduled prompt passed");

  const channel = await post("/channels", { type: "discord", name: "测试频道", webhookUrl: "https://example.invalid/webhook", secret: "test-secret", botId: a.id });
  assert.equal(channel.hasSecret, true);
  assert.equal(channel.secret, undefined);
  await api("/channels/" + channel.id, "PUT", { name: "修改后的测试频道" });
  assert((await api("/channels")).some((c) => c.id === channel.id && c.name === "修改后的测试频道" && c.hasSecret));
  console.log("Channels: configuration storage passed");

  const usage = (await api("/usage")).filter((u) => u.modelId === model.id);
  assert(usage.length >= 6);
  assert(usage.every((u) => !u.estimated && u.totalTokens > 0));
  const logs = await api("/logs");
  assert(logs.some((l) => l.type === "request" && l.modelId === model.id));
  assert(logs.some((l) => l.type === "tool" && l.botId === a.id));
  console.log("Logs and usage passed");
  console.log("ALL WORKSPACE TESTS PASSED");
} finally {
  const memories = await api("/memories");
  for (const path of [...cleanup].reverse()) {
    try { await api(path, "DELETE"); } catch (err) { console.error("清理失败", path, err.message); }
  }
  // Deleting test bots leaves their memories; remove only those associated with deleted test bots.
  const remainingBots = new Set((await api("/bots")).map((b) => b.id));
  for (const m of memories) {
    if (!remainingBots.has(m.botId)) await api("/memories/" + m.id, "DELETE");
  }
}
