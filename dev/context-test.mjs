import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import http from "node:http";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-context-test-"));
const data = path.join(temp, "data");
fs.mkdirSync(data);
const screenshots = process.env.BLUBBO_CONTEXT_SCREENSHOTS || "";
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
    res.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }) + "\n\n");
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
  write("models.json", [{ id: "mock-chat", displayName: "演示模型", providerType: "openai", providerName: "Mock", baseUrl: "http://127.0.0.1:" + mock.address().port + "/v1", apiKey: "", modelName: "mock", capabilities: { text: true, vision: true, tools: true }, createdAt: now }]);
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
  const lastChat = () => JSON.stringify([...requests].reverse().find(r => !r.isSummary)?.b.messages || []);
  const attachment = (name, text) => ({ name, mimeType: "text/plain", dataUrl: "data:text/plain;base64," + Buffer.from(text).toString("base64") });

  assert.equal((await api("/context/settings")).threshold, 80);
  await api("/context/settings", "PUT", { threshold: 5 }, 400);
  const first = "第一份附件开头" + "甲".repeat(500) + "FIRST_ATTACHMENT_END";
  const second = "第二份附件开头" + "乙".repeat(500) + "SECOND_ATTACHMENT_END";
  await send("auto", "第一天去哪里？", [attachment("first.txt", first)]);
  assert.ok(lastChat().includes("FIRST_ATTACHMENT_END"));
  await send("auto", "第二天去哪里？", [attachment("second.txt", second)]);
  assert.ok(!lastChat().includes("FIRST_ATTACHMENT_END"));
  assert.ok(lastChat().includes("第二份附件开头"));
  assert.ok(lastChat().includes("SECOND_ATTACHMENT_END"));
  assert.ok(lastChat().includes("历史附件：first.txt"));
  await send("auto", "继续");
  assert.ok(!lastChat().includes("SECOND_ATTACHMENT_END"));
  const tools = [...requests].reverse().find(r => !r.isSummary).b.tools || [];
  assert.ok(JSON.stringify(tools).includes("read_conversation_attachment"));
  console.log("ok: only the latest message sends full attachments");

  const base = await api("/conversations/auto/context");
  assert.ok(base.used > 0 && base.limit === 128000);
  const limit = Math.max(4096, base.overhead + 3000);
  await api("/context/settings", "PUT", { contextWindow: limit, threshold: 70 });
  for (let i = 0; i < 3; i++) await send("auto", "补充露营细节 " + i + "：" + "希望在松林营地住两晚，晚上观察萤火虫。".repeat(35));
  let auto = await api("/conversations/auto/context");
  assert.ok(auto.compactedMessages > 0, JSON.stringify(auto));
  assert.ok(lastChat().includes("之前对话的摘要"));
  assert.ok(requests.some(r => r.isSummary));
  const stored = await api("/conversations/auto");
  assert.equal(stored.messages.length, 12);
  assert.ok(auto.used < limit);
  console.log("ok: automatic compaction preserves original messages");

  await api("/context/settings", "PUT", { autoCompact: false });
  const beforeCount = requests.filter(r => r.isSummary).length;
  await send("disabled", "这是一段较长的内容。".repeat(Math.ceil(limit / 8)));
  await send("disabled", "继续");
  assert.equal(requests.filter(r => r.isSummary).length, beforeCount);

  await api("/context/settings", "PUT", { contextWindow: 16000, autoCompact: true, threshold: 80 });
  await send("manual", "帮我规划周末露营，目的地是松林营地。");
  await send("manual", "我们计划住两晚，晚上一起观察萤火虫。");
  await send("manual", "我需要准备哪些装备？");
  await send("manual", "最后再帮我安排一下交通和预算吧，我需要一份完整的清单，包含所有必要的信息。".repeat(12));
  const manualBefore = await api("/conversations/manual/context");
  failSummary = true;
  const failed = await fetch(origin + "/api/conversations/manual/compact", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.ok(!failed.ok);
  assert.equal((await api("/conversations/manual/context")).compactedMessages, 0);
  failSummary = false;
  const manual = await api("/conversations/manual/compact", "POST", {});
  assert.ok(manual.compactedMessages > 0);
  assert.ok(manual.used < manualBefore.used, JSON.stringify({ manualBefore, manual }));
  await send("manual", "继续讨论");
  assert.ok(lastChat().includes("之前对话的摘要"));
  console.log("ok: disabled automatic compaction, manual compaction, failed summary recovery");

  if (process.env.BLUBBO_CONTEXT_BROWSER !== "0") {
    const pw = (await import("playwright-core")).default;
    const executablePath = process.env.CHROME_PATH || ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find(p => fs.existsSync(p));
    browser = await pw.chromium.launch({ executablePath, args: ["--no-sandbox"] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(12000);
    const errors = []; page.on("pageerror", e => errors.push(e.message));
    if (process.env.BLUBBO_CONTEXT_BACKGROUND) {
      await api("/appearance", "PUT", { skin: "forest-campfire", mode: "dark" });
      await api("/appearance/backgrounds", "POST", { data: "data:image/png;base64," + fs.readFileSync(process.env.BLUBBO_CONTEXT_BACKGROUND).toString("base64"), name: "background.png" });
    }
    await page.goto(origin);
    await page.locator(".sidebar").getByText("周末露营计划", { exact: true }).click();
    const meter = page.getByRole("button", { name: "上下文用量", exact: true });
    await meter.click();
    await page.getByRole("dialog", { name: "上下文用量" }).waitFor();
    await page.locator(".context-summary summary").click();
    if (screenshots) { await sleep(300); await page.screenshot({ path: path.join(screenshots, "01-context-meter.png") }); }
    await page.keyboard.press("Escape");
    const previous = (await api("/conversations/auto/context")).compactedAt;
    const ta = page.locator("textarea.composer-textarea");
    await ta.fill("/compact");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    for (let i = 0; i < 60; i++) {
      if ((await api("/conversations/auto/context")).compactedAt !== previous) break;
      await sleep(100);
    }
    assert.notEqual((await api("/conversations/auto/context")).compactedAt, previous);
    await page.getByRole("button", { name: "打开设置" }).click();
    await page.getByRole("button", { name: "上下文压缩", exact: true }).click();
    await page.getByRole("slider", { name: "自动压缩阈值" }).fill("75");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await page.getByText("已保存", { exact: true }).waitFor();
    assert.equal((await api("/context/settings")).threshold, 75);
    if (screenshots) await page.screenshot({ path: path.join(screenshots, "02-context-settings.png") });
    assert.deepEqual(errors, []);
    console.log("ok: context meter, /compact command, settings UI");
  }
} catch (e) {
  console.error(e); console.error(logs.slice(-5000)); process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server?.kill(); mock.closeAllConnections?.(); mock.close();
  await sleep(100);
  fs.rmSync(temp, { recursive: true, force: true });
}
