import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import http from "node:http";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-cost-test-"));
const data = path.join(temp, "data");
fs.mkdirSync(data);
const screenshots = "";
if (screenshots) fs.mkdirSync(screenshots, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const write = (name, value) => fs.writeFileSync(path.join(data, name), JSON.stringify(value, null, 2));
const requests = [];
let failSummary = false;
const mock = http.createServer(async (req, res) => {
  let raw = "";
  for await (const c of req) raw += c;
  let b = {}; try { b = JSON.parse(raw); } catch {}
  const isSummary = JSON.stringify(b.messages?.[0] || {}).includes("你负责压缩对话上下文");
  requests.push({ b, isSummary });
  if (isSummary && failSummary) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { message: "summary failed" } }));
    return;
  }
  const content = isSummary
    ? "用户正在规划周末露营，目的地是松林营地，计划住两晚。用户希望携带帐篷和热水壶，并在晚上观察萤火虫。接下来需要确认交通方式和预算。"
    : "好的，我会根据之前确定的行程继续安排。";
  if (b.stream) {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] }) + "\n\n");
    res.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10000, completion_tokens: 2000, total_tokens: 12000, prompt_tokens_details: { cached_tokens: 2000 } } }) + "\n\n");
    res.end("data: [DONE]\n\n");
  } else {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }] }));
  }
});
await new Promise(r => mock.listen(0, "127.0.0.1", r));
let server, browser, logs = "";
try {
  const now = new Date().toISOString();
  write("models.json", [{ id: "mock-chat", displayName: "DeepSeek Flash（演示）", providerType: "openai", providerName: "Mock", baseUrl: "http://127.0.0.1:" + mock.address().port + "/v1", apiKey: "", modelName: "deepseek-flash", capabilities: { text: true, vision: true, tools: true }, createdAt: now }]);
  write("bots.json", [{ id: "bot_general", name: "Blubbo", avatar: "🤖", systemPrompt: "助手", defaultModelId: "mock-chat", enabledSkillIds: [], enabledMcpIds: [], enabledPluginIds: [], maxSteps: 8, createdAt: now, updatedAt: now }]);
  write("settings.json", { theme: "dark", defaultBotId: "bot_general", primaryBotId: "bot_general" });
  const make = (id, title) => ({ id, title, botId: "bot_general", folderId: null, modelId: "mock-chat", messages: [], createdAt: now, updatedAt: now });
  write("conversations.json", [make("auto", "周末露营计划"), make("manual", "手动压缩测试"), make("disabled", "关闭自动压缩测试")]);
  const past = new Date(Date.now() - 3 * 3600000).toISOString();
  const task = (id, extra = {}) => ({ id, title: id, type: "prompt", prompt: "PROMPT_" + id, botId: "bot_general", schedule: { type: "interval", minutes: 60 }, enabled: true, completed: false, nextRunAt: past, createdAt: past, ...extra });
  write("tasks.json", [
    task("catch"),
    task("skip", { catchUp: false }),
    task("paused", { enabled: false }),
    task("once", { schedule: { type: "once", runAt: past } }),
    task("interrupted", { schedule: { type: "once", runAt: past }, enabled: false, nextRunAt: null, lastStatus: "running", lastTrigger: "schedule", lastRunAt: past }),
    task("manualInterrupted", { enabled: false, nextRunAt: null, lastStatus: "running", lastTrigger: "manual" })
  ]);
  const port = await new Promise(r => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
  server = spawn(process.execPath, ["server/index.js"], { cwd: root, env: { ...process.env, PORT: String(port), BLUBBO_DATA_DIR: data }, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", d => logs += d); server.stderr.on("data", d => logs += d);
  const origin = "http://127.0.0.1:" + port;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(origin + "/api/health")).ok) break; } catch {} await sleep(100); }
  async function api(url, method = "GET", body, expected = 200) {
    const r = await fetch(origin + "/api" + url, { method, headers: body === undefined ? {} : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
    assert.equal(r.status, expected, method + " " + url + " " + JSON.stringify(d));
    return d;
  }
  async function send(id, content, attachments = []) {
    const r = await fetch(origin + "/api/conversations/" + id + "/messages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content, attachments, mode: "chat" }) });
    const text = await r.text();
    assert.ok(!text.includes("event: error"), text);
    for (let i = 0; i < 50; i++) { const st = await api("/conversations/" + id + "/turn-status"); if (!st?.running) break; await sleep(50); }
  }

  let tasks = [];
  for (let i = 0; i < 100; i++) {
    tasks = await api("/tasks");
    if (["catch", "once", "interrupted"].every(id => tasks.find(t => t.id === id)?.lastStatus === "success")) break;
    await sleep(100);
  }
  const get = id => tasks.find(t => t.id === id);
  for (const id of ["catch", "once", "interrupted"]) {
    assert.equal(get(id).lastStatus, "success", JSON.stringify(tasks));
    assert.equal(get(id).lastTrigger, "catchup");
  }
  assert.equal(get("skip").lastStatus, "skipped");
  assert.equal(get("paused").lastStatus ?? null, null);
  assert.equal(get("manualInterrupted").lastStatus, "error");
  assert.equal(get("once").enabled, false);
  assert.equal(get("interrupted").enabled, false);
  assert.ok(new Date(get("catch").nextRunAt) > new Date());
  assert.equal((new Date(get("catch").nextRunAt).getTime() - new Date(past).getTime()) % 3600000, 0);
  await sleep(1200);
  const count = id => requests.filter(r => JSON.stringify(r.b.messages || []).includes("PROMPT_" + id)).length;
  for (const id of ["catch", "once", "interrupted"]) assert.equal(count(id), 1, id);
  for (const id of ["skip", "paused", "manualInterrupted"]) assert.equal(count(id), 0, id);

  const created = await api("/tasks", "POST", { title: "new", type: "prompt", prompt: "x", botId: "bot_general", schedule: { type: "daily", time: "09:00" }, catchUp: false }, 201);
  assert.equal(created.catchUp, false);
  assert.equal((await api("/tasks/" + created.id, "PUT", { title: "renamed" })).catchUp, false);
  assert.equal((await api("/tasks/" + created.id, "PUT", { catchUp: true })).catchUp, true);
  const notes = await api("/notifications/poll?since=0");
  assert.ok(notes.items.some(n => n.title === "定时任务已补执行"));
  const tray = await api("/tray");
  assert.equal(tray.autostart, false);
  await api("/tray", "PUT", { autostart: true }, 403);

  const before = requests.length;
  server.kill();
  await new Promise(r => server.once("exit", r));
  server = spawn(process.execPath, ["server/index.js"], { cwd: root, env: { ...process.env, PORT: String(port), BLUBBO_DATA_DIR: data }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(origin + "/api/health")).ok) break; } catch {} await sleep(100); }
  await sleep(1300);
  assert.equal(requests.length, before, "restart must not repeat completed tasks");
  console.log("scheduler catch-up tests passed");

} catch (e) {
  console.error(e); console.error(logs.slice(-5000)); process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server?.kill(); mock.closeAllConnections?.(); mock.close();
  await sleep(100);
  fs.rmSync(temp, { recursive: true, force: true });
}
