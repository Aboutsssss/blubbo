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

  const secret = "sk-testsecretvalue123456";
  const convs = JSON.parse(fs.readFileSync(path.join(data, "conversations.json"), "utf8"));
  const filesDir = path.join(data, "files");
  fs.mkdirSync(filesDir, { recursive: true });
  fs.writeFileSync(path.join(filesDir, "file_note_note.txt"), "attachment body");
  write("files.json", [{
    id: "file_note", name: "note.txt", storedName: "file_note_note.txt", mimeType: "text/plain",
    kind: "document", size: 15, source: "upload", conversationId: "auto", createdAt: now
  }]);
  const target = convs.find(c => c.id === "auto");
  target.title = "导出测试";
  target.messages = [
    { id: "m1", role: "user", content: "请看附件，密钥是 " + secret, attachments: [{ fileId: "file_note", name: "note.txt", url: "/api/files/file_note/content" }], createdAt: now },
    { id: "m2", role: "assistant", content: "已经看过了。", apiKey: "should-not-export", createdAt: now },
    { id: "m3", role: "user", content: "后面的消息不应进入分叉", createdAt: now }
  ];
  write("conversations.json", convs);
  write("models.json", JSON.parse(fs.readFileSync(path.join(data, "models.json"), "utf8")).map(m => ({ ...m, apiKey: "model-secret-key-xyz" })));

  const md = await fetch(origin + "/api/conversations/auto/export?format=markdown");
  assert.equal(md.status, 200);
  const mdText = await md.text();
  assert.match(md.headers.get("content-disposition") || "", /attachment/);
  assert.ok(mdText.includes("请看附件"));
  assert.ok(mdText.includes("已经看过了"));
  assert.ok(!mdText.includes(secret), mdText);
  assert.ok(!mdText.includes("model-secret-key-xyz"));
  assert.ok(!mdText.includes("should-not-export"));

  const js = await fetch(origin + "/api/conversations/auto/export?format=json");
  const jsonText = await js.text();
  assert.ok(!jsonText.includes(secret));
  assert.ok(!jsonText.includes("model-secret-key-xyz"));
  assert.ok(!jsonText.includes("should-not-export"));
  const parsed = JSON.parse(jsonText);
  assert.equal(parsed.kind, "conversation");
  assert.equal(parsed.conversation.messages.length, 3);

  const zipRes = await fetch(origin + "/api/conversations/auto/export?format=zip");
  assert.equal(zipRes.status, 200);
  const zipBuf = Buffer.from(await zipRes.arrayBuffer());
  const { unzipSync } = await import("../server/zip-lite.js");
  const files = unzipSync(zipBuf);
  const names = Object.keys(files);
  assert.ok(names.includes("conversation.md"), names.join(","));
  assert.ok(names.includes("conversation.json"), names.join(","));
  assert.ok(names.some(n => n.startsWith("attachments/") && n.endsWith("note.txt")), names.join(","));
  const zipText = names.map(n => Buffer.from(files[n]).toString("utf8")).join("\n");
  assert.ok(zipText.includes("attachment body"));
  assert.ok(!zipText.includes(secret));
  assert.ok(!zipText.includes("model-secret-key-xyz"));

  const bad = await fetch(origin + "/api/conversations/auto/export?format=exe");
  assert.equal(bad.status, 400);
  const missing = await fetch(origin + "/api/conversations/nope/export");
  assert.equal(missing.status, 404);

  const forkRes = await fetch(origin + "/api/conversations/auto/fork", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messageId: "m2" })
  });
  assert.equal(forkRes.status, 201);
  const fork = await forkRes.json();
  assert.notEqual(fork.id, "auto");
  assert.equal(fork.messages.length, 2);
  assert.equal(fork.messages.at(-1).id, "m2");
  assert.ok(fork.title.includes("分叉"));
  assert.equal(fork.forkedFrom.messageId, "m2");
  const original = await api("/conversations/auto");
  assert.equal(original.messages.length, 3);
  const again = await api("/conversations/" + fork.id);
  assert.equal(again.messages.length, 2);
  const badFork = await fetch(origin + "/api/conversations/auto/fork", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messageId: "missing" })
  });
  assert.equal(badFork.status, 404);
  console.log("conversation export and fork tests passed");

} catch (e) {
  console.error(e); console.error(logs.slice(-5000)); process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server?.kill(); mock.closeAllConnections?.(); mock.close();
  await sleep(100);
  fs.rmSync(temp, { recursive: true, force: true });
}
