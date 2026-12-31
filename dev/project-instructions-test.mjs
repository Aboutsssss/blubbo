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
  fs.mkdirSync(path.join(temp, "project", "sub"), { recursive: true });
  const convs = JSON.parse(fs.readFileSync(path.join(data, "conversations.json"), "utf8"));
  for (const c of convs) c.workspacePath = path.join(temp, "project");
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

  const project = path.join(temp, "project");
  const last = () => JSON.stringify(requests.at(-1)?.b.messages || []);
  await send("auto", "你好");
  assert.ok(!last().includes("【项目说明："));
  fs.writeFileSync(path.join(project, "AGENTS.md"), "PROJECT_RULE_FIRST: use Chinese comments.");
  await send("auto", "继续");
  assert.ok(last().includes("PROJECT_RULE_FIRST"));
  fs.writeFileSync(path.join(project, "AGENTS.override.md"), "PROJECT_RULE_OVERRIDE");
  await send("auto", "继续");
  assert.ok(last().includes("PROJECT_RULE_OVERRIDE"));
  assert.ok(!last().includes("PROJECT_RULE_FIRST"));
  const headers = { "Content-Type": "application/json", "X-Blubbo-Project": "1" };
  let r = await fetch(origin + "/api/project-instructions", { method: "PUT", headers, body: JSON.stringify({ enabled: false }) });
  assert.equal(r.status, 200);
  await send("auto", "继续");
  assert.ok(!last().includes("PROJECT_RULE_OVERRIDE"));
  r = await fetch(origin + "/api/project-instructions", { method: "PUT", headers, body: JSON.stringify({ enabled: true }) });
  assert.equal(r.status, 200);
  fs.rmSync(path.join(project, "AGENTS.override.md"));
  fs.writeFileSync(path.join(project, "AGENTS.md"), "A".repeat(40000));
  await send("auto", "继续");
  assert.ok(last().includes("项目说明超过大小限制"));
  fs.rmSync(path.join(project, "AGENTS.md"));
  if (process.platform !== "win32") {
    fs.writeFileSync(path.join(temp, "private.txt"), "PRIVATE_OUTSIDE_CONTENT");
    fs.symlinkSync(path.join(temp, "private.txt"), path.join(project, "AGENTS.md"));
    await send("auto", "继续");
    assert.ok(!last().includes("PRIVATE_OUTSIDE_CONTENT"));
    fs.rmSync(path.join(project, "AGENTS.md"));
  }

  const { execFileSync } = await import("node:child_process");
  fs.writeFileSync(path.join(project, "AGENTS.md"), "ROOT_RULE");
  fs.writeFileSync(path.join(project, "sub", "AGENTS.md"), "SUB_RULE");
  fs.writeFileSync(path.join(project, "sub", "file.txt"), "content");
  const code = `
    import assert from "node:assert/strict";
    import fs from "node:fs";
    const { registerAgentTools } = await import(process.env.TEST_AGENT_MODULE);
    const workspace = process.env.TEST_PROJECT;
    const registry = new Map();
    registerAgentTools({ tools: [], toolRegistry: registry, conv: { id: "nested", workspacePath: workspace, permissionMode: "full" }, settings: {} });
    const a = await registry.get("read_file").run({ path: "sub/file.txt" });
    assert.equal(a.projectInstructions?.[0]?.content, "SUB_RULE", JSON.stringify(a));
    const b = await registry.get("read_file").run({ path: "sub/file.txt" });
    assert.equal(b.projectInstructions, undefined);
  `;
  execFileSync(process.execPath, ["--input-type=module", "-e", code], {
    cwd: root, stdio: "pipe",
    env: { ...process.env, BLUBBO_DATA_DIR: path.join(temp, "unit"), TEST_PROJECT: project, TEST_AGENT_MODULE: new URL("../server/agent-tools.js", import.meta.url).href }
  });
  console.log("project instructions tests passed");

} catch (e) {
  console.error(e); console.error(logs.slice(-5000)); process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server?.kill(); mock.closeAllConnections?.(); mock.close();
  await sleep(100);
  fs.rmSync(temp, { recursive: true, force: true });
}
