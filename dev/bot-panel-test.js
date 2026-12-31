import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const origin = "http://127.0.0.1:8795";
const base = origin + "/api";
const shots = process.env.BLUBBO_SHOTS || "";

async function api(url, method = "GET", body, expected = null) {
  const r = await fetch(base + url, {
    method, headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await r.json().catch(() => ({}));
  if (expected !== null) assert.equal(r.status, expected, JSON.stringify(data));
  else assert.ok(r.ok, url + " " + r.status + " " + JSON.stringify(data));
  return data;
}

const requests = [];
const pageHtml = fs.readFileSync(path.join(__dirname, "fixtures", "browser-test.html"));
const site = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(pageHtml);
});
const mock = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => raw += c);
  req.on("end", () => {
    const body = JSON.parse(raw || "{}");
    requests.push(body);
    const messages = body.messages || [];
    let last = -1;
    messages.forEach((m, i) => { if (m.role === "user") last = i; });
    const user = messages[last] || {};
    const text = typeof user.content === "string" ? user.content : "";
    const done = messages.slice(last + 1).filter((m) => m.role === "tool");
    const names = (body.tools || []).map((t) => t.function?.name);
    let call = null;
    if (text.includes("浏览器测试") && names.includes("browser_open") && done.length < 5) {
      const siteUrl = "http://127.0.0.1:" + site.address().port + "/";
      const plan = [
        ["browser_open", { url: siteUrl }],
        ["browser_type", { selector: "#name", text: "Blubbo" }],
        ["browser_click", { selector: "#greet" }],
        ["browser_get_text", { selector: "#result" }],
        ["browser_screenshot", {}]
      ];
      const [name, args] = plan[done.length];
      call = { name, arguments: args };
    }
    const delta = call
      ? { tool_calls: [{ index: 0, id: "bt_" + requests.length, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] }
      : { content: done.length ? "浏览器操作完成：" + done.map((m) => m.name).join("、") : "已收到消息。" };
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write("data: " + JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] }) + "\n\n");
    res.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: call ? "tool_calls" : "stop" }] }) + "\n\n");
    res.end("data: [DONE]\n\n");
  });
});

async function send(convId, content, modelId) {
  const start = requests.length;
  const r = await fetch(base + "/conversations/" + convId + "/messages", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, modelId })
  });
  const stream = await r.text();
  assert.ok(r.ok, stream);
  const saved = await api("/conversations/" + convId);
  return { requests: requests.slice(start), conv: saved, stream };
}
const systemOf = (r) => String(r.messages.find((m) => m.role === "system")?.content || "");

async function loadPlaywright() {
  for (const c of ["playwright-core"]) {
    try { const m = await import(c.startsWith("/") ? pathToFileURL(c).href : c); return m.default || m; } catch {}
  }
  return null;
}

let bot, model, conv, project, browser, folder;
const cleanup = { bots: [], convs: [], projects: [] };
try {
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  await new Promise((r) => mock.listen(0, "127.0.0.1", r));
  model = await api("/models", "POST", {
    displayName: "Bot 面板测试模型", modelName: "panel-mock", providerType: "openai",
    baseUrl: "http://127.0.0.1:" + mock.address().port + "/v1",
    capabilities: { text: true, vision: false, tools: true }
  });
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-bot-project-"));
  project = await api("/projects", "POST", { name: "面板默认项目", folderPath: folder });
  cleanup.projects.push(project.id);

  bot = await api("/bots", "POST", { name: "面板测试 Bot", defaultModelId: model.id });
  cleanup.bots.push(bot.id);
  assert.equal(bot.browserEnabled, false);

  // Panel saves
  let updated = await api("/bots/" + bot.id, "PUT", {
    name: "面板改名", description: "面板描述", systemPrompt: "你是面板人设测试助手，只回答与袜子有关的问题。",
    voiceURI: "test-voice", defaultProjectId: project.id
  });
  assert.equal(updated.name, "面板改名");
  assert.equal(updated.systemPrompt, "你是面板人设测试助手，只回答与袜子有关的问题。");
  assert.equal(updated.defaultProjectId, project.id);
  assert.equal(updated.voiceURI, "test-voice");
  await api("/bots/" + bot.id, "PUT", { defaultProjectId: "missing-project" }, 400);
  await api("/bots/" + bot.id, "PUT", { browserChoice: "netscape" }, 400);
  console.log("ok: bot panel fields save and validate");

  // Default project for new conversations
  let c = await api("/conversations", "POST", { botId: bot.id, modelId: model.id });
  cleanup.convs.push(c.id);
  assert.equal(c.projectId, project.id);
  assert.equal(c.workspacePath, folder);
  c = await api("/conversations", "POST", { botId: bot.id, modelId: model.id, projectId: null });
  cleanup.convs.push(c.id);
  assert.equal(c.projectId, null);
  conv = c;
  console.log("ok: new conversations use the bot default project");

  let turn = await send(conv.id, "你好", model.id);
  assert.ok(systemOf(turn.requests[0]).includes("你是面板人设测试助手"));
  assert.ok(!systemOf(turn.requests[0]).includes("browser_open"));
  console.log("ok: persona is injected into the system prompt");

  // Browser disabled: no tools
  turn = await send(conv.id, "浏览器测试", model.id);
  assert.ok(!(turn.requests[0].tools || []).some((t) => t.function.name === "browser_open"));

  const detected = await api("/browsers");
  assert.ok(detected.browsers.length > 0, "a browser is installed on this machine");
  updated = await api("/bots/" + bot.id, "PUT", { browserEnabled: true, browserHeadless: true });
  let status = await api("/bots/" + bot.id + "/browser");
  assert.equal(status.status, "就绪");

  const browserConv = await api("/conversations", "POST", { botId: bot.id, modelId: model.id, projectId: null, permissionMode: "full" });
  cleanup.convs.push(browserConv.id);
  await api("/conversations/" + browserConv.id, "PUT", { title: "浏览器工具演示" });
  turn = await send(browserConv.id, "浏览器测试", model.id);
  assert.ok(systemOf(turn.requests[0]).includes("browser_open"));
  const assistant = turn.conv.messages.at(-1);
  const calls = assistant.toolCalls || [];
  for (const name of ["browser_open", "browser_type", "browser_click", "browser_get_text", "browser_screenshot"]) {
    const call = calls.find((x) => x.fullName === name || x.name === name);
    assert.ok(call, name + " missing: " + JSON.stringify(calls.map((x) => [x.name, x.result])));
    assert.equal(call.isError, false, name + " " + JSON.stringify(call.result));
  }
  const textCall = calls.find((x) => (x.fullName || x.name) === "browser_get_text");
  assert.ok(JSON.stringify(textCall.result).includes("你好，Blubbo"), JSON.stringify(textCall.result));
  assert.equal((assistant.media || []).length, 1);
  assert.equal(assistant.media[0].kind, "image");
  const lib = await api("/bots/" + bot.id + "/files");
  const shot = lib.find((f) => f.id === assistant.media[0].fileId);
  assert.ok(shot && shot.source === "browser" && shot.botId === bot.id);
  status = await api("/bots/" + bot.id + "/browser");
  assert.equal(status.status, "运行中");
  status = await api("/bots/" + bot.id + "/browser/close", "POST");
  assert.equal(status.running, false);
  console.log("ok: browser tools open, type, click, read text, screenshot, close");

  // Permission: ask mode requests approval for browser_open; deny blocks it.
  const askConv = await api("/conversations", "POST", { botId: bot.id, modelId: model.id, projectId: null, permissionMode: "ask" });
  cleanup.convs.push(askConv.id);
  const controller = new AbortController();
  const resp = await fetch(base + "/conversations/" + askConv.id + "/messages", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: "浏览器测试", modelId: model.id }), signal: controller.signal
  });
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let approvalId = null;
  const deadline = Date.now() + 15000;
  while (!approvalId && Date.now() < deadline) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const m = buf.match(/event: approval_request\ndata: (\{.*\})/);
    if (m) approvalId = JSON.parse(m[1]).id;
  }
  assert.ok(approvalId, "ask mode should request approval before browsing: " + buf.slice(-500));
  await api("/approvals/" + approvalId, "POST", { decision: "deny" });
  const deniedApprovals = new Set([approvalId]);
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    for (const m of buf.matchAll(/event: approval_request\ndata: (\{.*\})\n/g)) {
      const id = JSON.parse(m[1]).id;
      if (!deniedApprovals.has(id)) {
        deniedApprovals.add(id);
        await api("/approvals/" + id, "POST", { decision: "deny" });
      }
    }
  }
  const denied = await api("/conversations/" + askConv.id);
  const deniedCall = (denied.messages.at(-1).toolCalls || [])[0];
  assert.ok(deniedCall && deniedCall.result?.denied, JSON.stringify(deniedCall));
  status = await api("/bots/" + bot.id + "/browser");
  assert.equal(status.running, false);
  console.log("ok: ask mode gates browser access");

  // Library association: upload in conversation is linked to bot
  const uploadConv = await api("/conversations", "POST", { botId: bot.id, modelId: model.id, projectId: null });
  cleanup.convs.push(uploadConv.id);
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  await send(uploadConv.id, "看看附件", model.id);
  const r = await fetch(base + "/conversations/" + uploadConv.id + "/messages", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: "附件", modelId: model.id, attachments: [{ name: "面板资料.txt", mimeType: "text/plain", dataUrl: "data:text/plain;base64," + Buffer.from("hello library").toString("base64") }], images: [{ name: "面板图片.png", mimeType: "image/png", dataUrl: png }] })
  });
  await r.text();
  const lib2 = await api("/bots/" + bot.id + "/files");
  assert.ok(lib2.some((f) => f.name === "面板资料.txt"));
  assert.ok(lib2.some((f) => f.name === "面板图片.png"));
  const other = await api("/bots/bot_general/files");
  assert.ok(!other.some((f) => f.name === "面板资料.txt"));
  console.log("ok: bot library lists this bot's uploads and screenshots");

  // Browser UI
  const pw = await loadPlaywright();
  if (!pw) throw new Error("Playwright is required for browser tests");
  browser = await pw.chromium.launch({ executablePath: fs.existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(origin + "/", { waitUntil: "networkidle" });
  await page.locator(".sidebar .conv-title").filter({ hasText: browserConv.title }).first().click().catch(() => {});
  // Select the test bot via chevron dropdown
  await page.locator(".bot-header-pill-chevron").click();
  await page.locator('.bot-header-row[data-bot-id="' + bot.id + '"] .bot-header-select').click();
  await page.waitForTimeout(400);
  await page.locator(".bot-header-pill-main").click();
  const panel = page.locator(".bot-side-panel");
  await panel.waitFor();
  assert.equal(Math.round((await panel.boundingBox()).width), 360);

  await panel.locator(".bsp-name").click();
  const nameInput = panel.getByLabel("Bot 名字");
  await nameInput.fill("面板界面改名");
  await nameInput.press("Enter");
  await page.waitForTimeout(500);
  assert.equal((await api("/bots")).find((b) => b.id === bot.id).name, "面板界面改名");

  await panel.locator(".bsp-avatar-btn").click();
  await panel.locator(".avatar-editor").waitFor();
  await panel.getByRole("button", { name: "颜色：绿色" }).click();
  await panel.getByRole("button", { name: "形状：爱心" }).click();
  await panel.getByRole("button", { name: "保存头像" }).click();
  await page.waitForTimeout(500);
  let saved = (await api("/bots")).find((b) => b.id === bot.id);
  assert.equal(saved.avatarColor, "#36ad8a");
  assert.equal(saved.avatarShape, "heart");

  const persona = panel.getByLabel("Bot 人设");
  await persona.fill("界面写入的人设：耐心、简洁。");
  await persona.blur();
  await panel.getByLabel("Bot 描述").fill("界面写入的描述");
  await panel.getByLabel("Bot 描述").blur();
  await page.waitForTimeout(600);
  saved = (await api("/bots")).find((b) => b.id === bot.id);
  assert.equal(saved.systemPrompt, "界面写入的人设：耐心、简洁。");
  assert.equal(saved.description, "界面写入的描述");
  await page.mouse.move(700, 300);
  await page.addStyleTag({ content: ".desktop-pet{display:none!important}" });
  if (shots) await page.screenshot({ path: path.join(shots, "87-bot-panel.png") });

  await panel.getByRole("button", { name: "选择项目" }).click();
  await page.locator(".project-popover").getByText("面板默认项目", { exact: true }).click();
  await page.waitForTimeout(500);
  saved = (await api("/bots")).find((b) => b.id === bot.id);
  assert.equal(saved.defaultProjectId, project.id);
  await panel.locator(".bsp-section").filter({ hasText: "语音聊天" }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await page.mouse.move(700, 300);
  if (shots) await page.screenshot({ path: path.join(shots, "88-bot-panel-persona-project.png") });

  await panel.getByRole("tab", { name: "资料库" }).click();
  await panel.locator(".bsp-lib-row").first().waitFor();
  await page.waitForTimeout(800);
  const broken = await panel.locator(".bsp-lib-thumb img").evaluateAll((imgs) => imgs.filter((i) => !i.complete || i.naturalWidth === 0).length);
  assert.equal(broken, 0, "library thumbnails should load");
  assert.ok(await panel.locator(".bsp-lib-row").count() >= 3);
  await panel.getByRole("button", { name: "文件", exact: true }).click();
  assert.ok(await panel.locator(".bsp-lib-row").filter({ hasText: "面板资料.txt" }).count() === 1);
  await panel.getByRole("button", { name: "媒体", exact: true }).click();
  assert.ok(await panel.locator(".bsp-lib-row").filter({ hasText: "面板资料.txt" }).count() === 0);
  await panel.getByRole("button", { name: "全部", exact: true }).click();
  await panel.locator(".bsp-lib-row").filter({ hasText: "面板图片.png" }).locator(".bsp-lib-thumb").click();
  await page.locator(".file-lightbox").waitFor();
  await page.locator(".file-lightbox").getByRole("button", { name: "关闭" }).click();
  if (shots) await page.screenshot({ path: path.join(shots, "89-bot-panel-library.png") });
  await panel.getByRole("button", { name: "关闭 Bot 面板" }).click();
  assert.equal(await panel.count(), 0);

  const sideBot = page.locator(".sidebar .bot-row, .sidebar .bot-featured").filter({ hasText: "面板界面改名" }).first();
  await sideBot.click({ button: "right" });
  const menu = page.locator(".bot-context-menu");
  await menu.waitFor();
  const items = await menu.locator("button").allInnerTexts();
  assert.deepEqual(items, ["新建 Bot", "编辑 Bot", "设为主要", "删除 Bot"]);
  if (shots) await page.screenshot({ path: path.join(shots, "90-bot-context-menu.png") });
  await menu.getByRole("menuitem", { name: "编辑 Bot" }).click();
  await panel.waitFor();
  await panel.getByRole("tab", { name: "动态" }).click();

  // Browser tool chat screenshot
  console.log("api title", (await api("/conversations/" + browserConv.id)).title, "items", (await page.locator(".sidebar .conv-item").allInnerTexts()).slice(0, 12));
  const convItem = page.locator(".sidebar .conv-item").filter({ hasText: "浏览器工具演示" }).first();
  console.log("wanted", JSON.stringify(browserConv.title), browserConv.id); console.log("match count", await page.locator(".sidebar .conv-item").filter({ hasText: browserConv.title }).count(), await convItem.boundingBox(), await convItem.innerText());
  await convItem.scrollIntoViewIfNeeded();
  await convItem.click();
  await page.waitForTimeout(300);
  console.log("after click", await page.locator(".sidebar .conv-item.active").allInnerTexts());
  await page.waitForTimeout(500);
  try {
    await page.locator(".msg-media img, .msg-generated-image").first().waitFor({ timeout: 8000 });
  } catch (e) {
    await page.screenshot({ path: "/tmp/botpanel-round/fail.png" });
    console.log("title", browserConv.title, "visible titles", await page.locator(".sidebar .conv-title").allInnerTexts());
    console.log((await page.locator(".main-area").innerText()).slice(0, 1500));
    throw e;
  }
  if (shots) await page.screenshot({ path: path.join(shots, "91-browser-tool-chat.png") });
  assert.deepEqual(errors, []);
  console.log("ok: browser UI panel, library, context menu");
  console.log("ALL BOT PANEL TESTS PASSED");
} finally {
  if (browser) await browser.close();
  if (bot) await api("/bots/" + bot.id + "/browser/close", "POST").catch(() => {});
  for (const id of cleanup.convs) await api("/conversations/" + id, "DELETE").catch(() => {});
  for (const id of cleanup.bots) await api("/bots/" + id, "DELETE").catch(() => {});
  for (const id of cleanup.projects) await api("/projects/" + id, "DELETE").catch(() => {});
  if (model) await api("/models/" + model.id, "DELETE").catch(() => {});
  if (folder) fs.rmSync(folder, { recursive: true, force: true });
  mock.close();
  site.close();
}
