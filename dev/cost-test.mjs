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
const screenshots = process.env.BLUBBO_COST_SCREENSHOTS || "";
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
  const lastChat = () => JSON.stringify([...requests].reverse().find(r => !r.isSummary)?.b.messages || []);
  const attachment = (name, text) => ({ name, mimeType: "text/plain", dataUrl: "data:text/plain;base64," + Buffer.from(text).toString("base64") });

  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + " != " + b);
  // (8000 * 2 + 2000 * 0.04 + 2000 * 8) / 1,000,000
  const each = 0.03208;
  let initial = await api("/costs/settings");
  assert.equal(initial.monthlyLimit, 0);
  assert.ok(initial.prices.some((p) => p.model === "deepseek-flash" && p.estimated));
  assert.ok(initial.prices.some((p) => p.model === "doubao-seed-2-1-pro" && p.provider === "ark"));
  await api("/costs/settings", "PUT", { monthlyLimit: -1 }, 400);
  await api("/costs/settings", "PUT", { action: "invalid" }, 400);
  await api("/costs/settings", "PUT", { prices: [{ model: "x", input: -1, output: 1 }] }, 400);

  await send("auto", "帮我规划周末露营，目的地是松林营地。");
  await send("auto", "我们计划住两晚，晚上一起观察萤火虫。需要准备哪些装备？".repeat(8));
  await send("auto", "请继续安排交通。");
  await send("manual", "你好");
  let d = await api("/costs?conversationId=auto");
  near(d.conversation.cost, each * 3);
  near(d.current.cost, each * 4);
  const compact = await api("/conversations/auto/compact", "POST", {});
  assert.ok(compact.compactedMessages > 0);
  d = await api("/costs?conversationId=auto");
  near(d.conversation.cost, each * 4);
  near(d.current.cost, each * 5);
  console.log("ok: chat and compaction costs, cached input pricing");

  await api("/costs/settings", "PUT", { monthlyLimit: 0.15, action: "warn", warnPercent: 80 });
  await send("manual", "提醒模式下继续");
  d = await api("/costs?conversationId=manual");
  assert.equal(d.reached, true);
  near(d.conversation.cost, each * 2);
  await api("/costs/settings", "PUT", { action: "stop" });
  const before = requests.length;
  const blocked = await fetch(origin + "/api/conversations/manual/messages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: "这条消息不应调用模型" }) });
  const blockedText = await blocked.text();
  assert.ok(blockedText.includes("已达到本月费用上限"), blockedText);
  assert.equal(requests.length, before);
  const blockedCompact = await fetch(origin + "/api/conversations/auto/messages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: "仍然停止" }) });
  await blockedCompact.text();
  assert.equal(requests.length, before);
  console.log("ok: warning and stopping at monthly cap");

  if (process.env.BLUBBO_COST_BROWSER !== "0") {
    const pw = (await import("playwright-core")).default;
    const executablePath = process.env.CHROME_PATH || ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find(p => fs.existsSync(p));
    browser = await pw.chromium.launch({ executablePath, args: ["--no-sandbox"] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(12000);
    const errors = []; page.on("pageerror", e => errors.push(e.message));
    if (process.env.BLUBBO_COST_BACKGROUND) {
      await api("/appearance", "PUT", { skin: "forest-campfire", mode: "dark" });
      await api("/appearance/backgrounds", "POST", { data: "data:image/png;base64," + fs.readFileSync(process.env.BLUBBO_COST_BACKGROUND).toString("base64"), name: "background.png" });
    }
    await page.goto(origin);
    await page.locator(".sidebar").getByText("周末露营计划", { exact: true }).click();
    await page.locator(".cost-banner").waitFor();
    await page.getByRole("button", { name: "对话费用", exact: true }).click();
    await page.getByRole("dialog", { name: "对话费用" }).waitFor();
    if (screenshots) { await sleep(300); await page.screenshot({ path: path.join(screenshots, "01-cost-meter.png") }); }
    await page.getByRole("button", { name: "费用设置", exact: true }).click();
    await page.getByLabel("每月上限", { exact: true }).fill("20");
    await page.getByLabel("达到上限后").selectOption("warn");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await page.getByText("已保存", { exact: true }).waitFor();
    assert.equal((await api("/costs/settings")).monthlyLimit, 20);
    if (screenshots) {
      await page.locator(".cost-settings > section").first().evaluate((el) => el.scrollIntoView({ block: "start" }));
      await sleep(800);
      await page.screenshot({ path: path.join(screenshots, "02-cost-settings.png") });
      await page.locator(".cost-prices").scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(screenshots, "03-cost-prices.png") });
    }
    const inputPrice = page.getByLabel("输入价格 1", { exact: true });
    await inputPrice.fill("4");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await page.waitForTimeout(300);
    near((await api("/costs?conversationId=auto")).conversation.cost, (each + 0.016) * 4);
    assert.deepEqual(errors, []);
    console.log("ok: cost meter and settings UI");
  }

  await api("/costs/settings", "PUT", { prices: [], monthlyLimit: 0 });
  d = await api("/costs?conversationId=auto");
  assert.equal(d.conversation.unpricedRequests, 4);
  assert.equal(d.conversation.cost, 0);
  await send("disabled", "未定价模型也可以使用");
  const unitDir = path.join(temp, "unit");
  fs.mkdirSync(unitDir);
  const currentTime = new Date();
  fs.writeFileSync(path.join(unitDir, "models.json"), JSON.stringify([
    { id: "ark", modelName: "doubao-seed-2-0-lite-260428", displayName: "豆包", baseUrl: "https://ark.cn-beijing.volces.com/api/v3" }
  ]));
  fs.writeFileSync(path.join(unitDir, "usage.json"), JSON.stringify([
    { id: "old", modelId: "ark", conversationId: "c", promptTokens: 1000000, completionTokens: 0, createdAt: currentTime.toISOString() },
    { id: "older", modelId: "ark", conversationId: "c", promptTokens: 1000, completionTokens: 1000, createdAt: "2020-01-01T00:00:00.000Z" }
  ]));
  const unitCode = "\nimport assert from \"node:assert/strict\";\nconst c = await import(process.env.COST_MODULE);\nlet s = c.costSummary({ conversationId: \"c\" });\nassert.equal(s.current.requests, 1);\nassert.equal(s.conversation.requests, 2);\nassert.equal(s.current.cost, 1.8);\nc.initCostLedger();\nassert.equal(c.costSummary({ conversationId: \"c\" }).conversation.requests, 2);\nassert.equal(c.monthOf(\"2026-12-31T16:00:00Z\"), \"2027-01\");\nconst model = { id: \"unknown\", modelName: \"unknown\" };\nassert.equal(c.findPrice({ model: \"doubao-seed-2-1-pro-260915\", provider: \"ark\" }, c.DEFAULT_PRICES).id, \"ark-21-pro\");\nawait c.withCostContext({ conversationId: \"c\" }, () => c.trackCompletion({ model, messages: [{ role: \"user\", content: \"你好\" }] }, async () => ({ content: \"你好\", toolCalls: [] })));\ns = c.costSummary({ conversationId: \"c\" });\nassert.equal(s.current.unpricedRequests, 1);\nawait assert.rejects(c.trackCompletion({ model, messages: [] }, async () => { throw new Error(\"failed\"); }));\nassert.equal(c.costSummary().current.requests, 2);\n" ;
  const { execFileSync } = await import("node:child_process");
  const { pathToFileURL } = await import("node:url");
  execFileSync(process.execPath, ["--input-type=module", "-e", unitCode], { cwd: root, env: { ...process.env, BLUBBO_DATA_DIR: unitDir, COST_MODULE: pathToFileURL(path.join(root, "server/costs.js")).href }, stdio: "pipe" });
  console.log("ok: historical migration, monthly boundaries, tiered and estimated usage");

  console.log("ok: unpriced models are reported");
} catch (e) {
  console.error(e); console.error(logs.slice(-5000)); process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server?.kill(); mock.closeAllConnections?.(); mock.close();
  await sleep(100);
  fs.rmSync(temp, { recursive: true, force: true });
}
