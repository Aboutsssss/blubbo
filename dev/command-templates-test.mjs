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
  fs.mkdirSync(path.join(temp, "project", ".blubbo", "commands"), { recursive: true });
  const convs = JSON.parse(fs.readFileSync(path.join(data, "conversations.json"), "utf8"));
  convs[0].workspacePath = path.join(temp, "project");
  write("conversations.json", convs);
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

  const headers = { "Content-Type": "application/json", "X-Blubbo-Project": "1" };
  const save = (templates) => fetch(origin + "/api/command-templates", { method: "PUT", headers, body: JSON.stringify({ templates }) });
  const lastUser = () => [...(requests.at(-1)?.b.messages || [])].reverse().find(m => m.role === "user");
  const text = (m) => typeof m?.content === "string" ? m.content : JSON.stringify(m?.content);
  assert.ok((await api("/command-templates")).personal.some(t => t.name === "explain"));
  await send("manual", "/explain 二叉树");
  assert.match(text(lastUser()), /解释以下内容.*\n?二叉树|二叉树/s);

  const templates = [
    { name: "pair", description: "两个参数", content: "FIRST={{1}}; SECOND={{2}}; ALL={{input}}" },
    { name: "append", description: "", content: "APPEND_BASE" },
    { name: "explain", description: "个人说明", content: "PERSONAL {{input}}" }
  ];
  assert.equal((await save(templates)).status, 200);
  assert.equal((await save([{ name: "review", content: "x" }])).status, 400);
  assert.equal((await save([templates[0], templates[0]])).status, 400);
  assert.equal((await save([{ name: "empty", content: "" }])).status, 400);
  assert.equal((await fetch(origin + "/api/command-templates", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ templates }) })).status, 403);

  await send("manual", '/pair "hello world" second');
  assert.ok(text(lastUser()).includes('FIRST=hello world; SECOND=second; ALL="hello world" second'), text(lastUser()));
  await send("manual", "/append extra");
  assert.ok(text(lastUser()).includes("APPEND_BASE"), text(lastUser()));
  assert.ok(text(lastUser()).includes("extra"));
  await send("manual", "/unknown keep");
  assert.ok(text(lastUser()).includes("/unknown keep"));

  fs.writeFileSync(path.join(temp, "project", ".blubbo", "commands", "explain.md"), "---\ndescription: 项目解释\n---\nPROJECT {{input}}");
  const available = (await api("/command-templates?conversationId=auto")).available;
  assert.equal(available.find(t => t.name === "explain").source, "project");
  await send("auto", "/explain test $&");
  assert.ok(text(lastUser()).includes("PROJECT test $&"), text(lastUser()));
  await send("manual", "/explain test");
  assert.ok(text(lastUser()).includes("PERSONAL test"));
  await send("manual", "后续消息");
  assert.ok(JSON.stringify(requests.at(-1).b.messages).includes("FIRST=hello world"));
  console.log("command templates tests passed");

} catch (e) {
  console.error(e); console.error(logs.slice(-5000)); process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server?.kill(); mock.closeAllConnections?.(); mock.close();
  await sleep(100);
  fs.rmSync(temp, { recursive: true, force: true });
}
