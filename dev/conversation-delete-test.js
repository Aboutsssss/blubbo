import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shots = process.env.BLUBBO_SHOTS || "";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-delete-test-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

const reply = "你好！很高兴见到你，今天想聊些什么？";
const mock = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => raw += c);
  req.on("end", async () => {
    let body = {};
    try { body = JSON.parse(raw || "{}"); } catch {}
    
    if (!body.stream) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "mock", choices: [{ index: 0, message: { role: "assistant", content: "桌宠测试" }, finish_reason: "stop" }] }));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const text of [reply.slice(0, 12), reply.slice(12)]) {
      res.write("data: " + JSON.stringify({ id: "mock", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content: text }, finish_reason: null }] }) + "\n\n");
      await sleep(5);
    }
    res.write("data: " + JSON.stringify({ id: "mock", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }) + "\n\n");
    res.end("data: [DONE]\n\n");
  });
});

let child = null;
let browser = null;
let logs = "";
const app = path.join(tmp, "app");
const data = (name) => path.join(app, "data", name);
const read = (name) => JSON.parse(fs.readFileSync(data(name), "utf8"));
const write = (name, value) => { fs.mkdirSync(path.join(app, "data"), { recursive: true }); fs.writeFileSync(data(name), JSON.stringify(value, null, 2)); };

try {
  await new Promise((r) => mock.listen(0, "127.0.0.1", r));
  const mockPort = mock.address().port;
  const port = await freePort();
  fs.mkdirSync(app);
  for (const dir of ["server", "public"]) fs.cpSync(path.join(root, dir), path.join(app, dir), { recursive: true });
  fs.copyFileSync(path.join(root, "package.json"), path.join(app, "package.json"));
  fs.symlinkSync(path.join(root, "node_modules"), path.join(app, "node_modules"), "junction");
  const store = await import(pathToFileURL(path.join(app, "server", "store.js")).href);
  const bots = store.getBots().map((b) => ({ ...b, defaultModelId: "mock", enabledSkillIds: [], enabledMcpIds: [], enabledPluginIds: [] }));
  write("models.json", [{
    id: "mock", displayName: "Mock", providerType: "openai", providerName: "Mock",
    baseUrl: "http://127.0.0.1:" + mockPort + "/v1", apiKey: "", modelName: "mock",
    capabilities: { text: true, vision: true, tools: false }, createdAt: new Date().toISOString()
  }]);
  write("bots.json", bots);
  write("settings.json", { theme: "light", defaultBotId: bots[0].id, primaryBotId: bots[0].id, petBubbleFrequency: "off" });

  child = spawn(process.execPath, ["server/index.js"], {
    cwd: app, env: { ...process.env, PORT: String(port), HOST: "127.0.0.1" }, stdio: ["ignore", "pipe", "pipe"]
  });
  child.stdout.on("data", (d) => logs += d);
  child.stderr.on("data", (d) => logs += d);
  const origin = "http://127.0.0.1:" + port;
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(origin + "/api/health")).ok) { ready = true; break; } } catch {}
    await sleep(100);
  }
  assert.ok(ready, "server did not start: " + logs);

  async function api(url, method = "GET", body) {
    const r = await fetch(origin + "/api" + url, {
      method, headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const d = await r.json();
    assert.ok(r.ok, method + " " + url + " -> " + r.status + " " + JSON.stringify(d));
    return d;
  }
  async function until(fn, message = "等待超时", timeout = 10000) {
    const end = Date.now() + timeout;
    let last;
    while (Date.now() < end) {
      try { last = await fn(); if (last) return last; } catch (e) { last = e; }
      await sleep(100);
    }
    throw new Error(message);
  }
  const exists = async (id) => (await fetch(origin + "/api/conversations/" + id)).status === 200;
  const gone = (c) => until(async () => !(await exists(c.id)), "conversation was not deleted: " + c.title);

  let pw = null;
  const candidates = [process.env.BLUBBO_PLAYWRIGHT, pathToFileURL(path.join(root, "node_modules", "playwright-core", "index.js")).href, "playwright-core"].filter(Boolean);
  for (const c of candidates) {
    try { const m = await import(c.startsWith("/") ? pathToFileURL(c).href : c); pw = m.default || m; if (pw.chromium) break; } catch {}
  }
  assert.ok(pw?.chromium, "playwright-core is required");
  browser = await pw.chromium.launch({ executablePath: fs.existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (e) => { errors.push(e.message); console.error("页面错误:", e.message); });

  let accept = true;
  const dialogs = [];
  page.on("dialog", async (d) => {
    dialogs.push(d.message());
    if (accept) await d.accept(); else await d.dismiss();
  });
  await page.addInitScript(() => {
    window.__contextResults = [];
    window.addEventListener("contextmenu", (e) => setTimeout(() => window.__contextResults.push(e.defaultPrevented), 0), true);
  });

  const bot = bots[0];
  async function make(title, folderId = null) {
    const c = await api("/conversations", "POST", { title, botId: bot.id, modelId: "mock", folderId });
    const r = await fetch(origin + "/api/conversations/" + c.id + "/messages", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "消息：" + title })
    });
    const text = await r.text();
    assert.ok(!text.includes("event: error"), text);
    await api("/conversations/" + c.id, "PUT", { title });
    return c;
  }
  const avatarImageData = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#777777";
    ctx.fillRect(0, 0, 256, 256);
    return canvas.toDataURL("image/png");
  });
  await api("/profile/avatar", "PUT", { avatarImageData });

  const keep = await make("保留的对话");
  const folder = await api("/folders", "POST", { name: "项目文件夹" });
  const first = await make("侧边栏对话");
  const filed = await make("文件夹内的对话", folder.id);

  async function start() {
    await page.goto(origin);
    await page.locator(".sidebar").waitFor();
    await page.locator(".conv-item").first().waitFor();
  }
  const side = (c) => page.locator('.sidebar .conv-item[data-conversation-id="' + c.id + '"]');
  const menu = () => page.getByRole("menu", { name: "对话操作", exact: true });
  const shot = async (name) => {
    if (!shots) return;
    fs.mkdirSync(shots, { recursive: true });
    await sleep(400);
    await page.screenshot({ path: path.join(shots, name) });
  };
  async function openConv(c) {
    await side(c).locator(".conv-title").click();
    await page.locator(".main-area .msg-row.user").filter({ hasText: "消息：" + c.title }).waitFor();
  }
  async function openMenu(target) {
    await target.waitFor({ state: "visible" });
    await page.evaluate(() => { window.__contextResults = []; });
    await target.click({ button: "right" });
    await menu().waitFor({ state: "visible" });
    await sleep(30);
    const results = await page.evaluate(() => window.__contextResults);
    assert.deepEqual(results, [true], "browser default context menu must be prevented");
    const item = menu().getByRole("menuitem", { name: "删除对话", exact: true });
    assert.ok(await item.isVisible());
    assert.ok(await item.evaluate((el) => {
      const b = el.getBoundingClientRect();
      const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
      return el === top || el.contains(top);
    }), "context menu must not be covered by another element");
  }
  async function remove(target, c, confirmed = true) {
    accept = confirmed;
    const before = dialogs.length;
    await openMenu(target);
    await menu().getByRole("menuitem", { name: "删除对话", exact: true }).click();
    await until(() => dialogs.length === before + 1, "confirmation dialog did not appear");
    assert.match(dialogs.at(-1), /确定删除/);
    accept = true;
    if (confirmed) {
      await gone(c);
      await until(async () => (await side(c).count()) === 0, "deleted conversation remains in sidebar");
    } else {
      await sleep(200);
      assert.ok(await exists(c.id), "cancel must keep the conversation");
    }
  }
  async function leftChat(c) {
    await until(async () => (await page.locator(".main-area").getByText("消息：" + c.title, { exact: true }).count()) === 0, "deleted conversation is still displayed");
    await page.locator(".main-area .welcome-box").waitFor();
    assert.equal(await page.locator(".sidebar .conv-item.active").count(), 0);
  }
  async function search(query, scope = ".settings-modal") {
    if (scope === ".settings-modal") {
      if (!(await page.locator(".settings-modal").count())) await page.getByRole("button", { name: "打开设置" }).click();
      await page.locator('.settings-hub-item[data-tab="search"]').click();
    } else if (scope === ".search-dialog") {
      await page.getByRole("button", { name: "打开搜索" }).click();
    }
    await page.locator(scope).getByRole("textbox", { name: "搜索全部对话" }).fill(query);
    await sleep(350);
    return page.locator(scope);
  }
  const card = (c, scope = ".settings-modal") => page.locator(scope + ' .ws-result-card[data-conversation-id="' + c.id + '"]');

  await start();
  await openConv(keep);
  assert.equal(await page.locator(".main-area .msg-row.user .msg-avatar").count(), 0);
  assert.ok(await page.locator(".main-area .msg-row.assistant .msg-avatar-bot").count() > 0);
  const align = await page.locator(".main-area .msg-row.user").first().evaluate((el) => {
    const row = el.getBoundingClientRect();
    const bubble = el.querySelector(".msg-bubble").getBoundingClientRect();
    const other = document.querySelector(".main-area .msg-row.assistant").getBoundingClientRect();
    return { row: row.right - bubble.right, other: other.right - bubble.right };
  });
  assert.ok(Math.abs(align.row) <= 2 && Math.abs(align.other) <= 2, JSON.stringify(align));
  assert.equal(await page.locator('.sidebar .account-row img[src*="__profile__"]').count(), 1);
  await page.getByRole("button", { name: "打开设置" }).click();
  await page.locator('.settings-hub-item[data-tab="profile"]').click();
  await page.locator('.settings-modal img[src*="__profile__"]').first().waitFor();
  await page.locator(".settings-modal-close").click();
  console.log("ok: user avatar hidden in chat, bubble aligned right, bot and profile avatars retained");

  // Cancel, dismiss, and fail without losing data.
  await openConv(first);
  await remove(side(first).locator(".conv-title"), first, false);
  await openMenu(side(first).locator(".conv-title"));
  await page.keyboard.press("Escape");
  await menu().waitFor({ state: "hidden" });
  await openMenu(side(first).locator(".conv-title"));
  await page.locator(".sidebar .account-row").click({ position: { x: 5, y: 5 } });
  await menu().waitFor({ state: "hidden" });
  if (await page.locator(".account-menu").count()) await page.locator(".sidebar .account-row").click();

  const failPattern = "**/api/conversations/" + first.id;
  await page.route(failPattern, async (route) => {
    if (route.request().method() === "DELETE") await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "模拟删除失败" }) });
    else await route.continue();
  });
  await openMenu(side(first).locator(".conv-title"));
  await menu().getByRole("menuitem", { name: "删除对话" }).click();
  await page.locator(".toast").filter({ hasText: "模拟删除失败" }).waitFor();
  assert.ok(await exists(first.id));
  assert.equal(await side(first).count(), 1);
  assert.equal(await page.locator(".main-area .msg-row.user").count(), 1);
  await page.unroute(failPattern);
  console.log("ok: cancel, Escape, outside click and API error handling");

  await remove(side(first).locator(".conv-title"), first);
  await leftChat(first);

  await openConv(keep);
  await remove(side(filed).locator(".conv-title"), filed);
  assert.equal(await page.locator(".main-area .msg-row.user").filter({ hasText: "消息：" + keep.title }).count(), 1);
  console.log("ok: sidebar and folder conversations deleted; only active deletion navigates away");

  let c = await make("最近对话删除测试");
  await start();
  await openConv(c);
  await page.locator(".bot-header-pill-chevron").click();
  await page.locator(".bot-header-footer").getByRole("button", { name: /最近对话/ }).click();
  await remove(page.locator(".bot-header-recent button").filter({ hasText: c.title }), c);
  await leftChat(c);
  assert.equal(await page.locator(".bot-header-recent").getByText(c.title, { exact: true }).count(), 0);

  c = await make("顶部最近对话删除测试");
  await start();
  await openConv(c);
  await page.locator('[data-nav="tasks"]').first().click();
  await page.locator(".session-title").click();
  await remove(page.locator(".session-menu button").filter({ hasText: c.title }), c);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".sidebar .conv-item.active").count(), 0);
  await page.getByRole("button", { name: "切换详情面板" }).click();
  const detail = page.locator(".details-panel .details-section").filter({ hasText: "当前对话" });
  await detail.filter({ hasText: "新对话" }).waitFor();
  assert.ok(!(await detail.innerText()).includes(c.title));
  await page.getByRole("button", { name: "关闭详情面板" }).click();

  c = await make("详情面板删除测试");
  await start();
  await openConv(c);
  await page.getByRole("button", { name: "切换详情面板" }).click();
  await remove(page.locator(".details-panel .details-section").filter({ hasText: "当前对话" }), c);
  await leftChat(c);
  await page.locator(".details-panel").waitFor({ state: "hidden" });

  c = await make("侧边栏按钮删除测试");
  await start();
  await side(c).hover();
  const beforeHover = dialogs.length;
  await side(c).getByTitle("删除对话").click();
  await gone(c);
  assert.equal(dialogs.length, beforeHover + 1);
  console.log("ok: recent conversations, details panel and sidebar delete button");

  // Search results.
  const s1 = await make("搜索测试一");
  const s2 = await make("搜索测试二");
  const s3 = await make("搜索测试三");
  await start();
  await openConv(s1);
  let panel = await search("搜索测试");
  await panel.getByText("共 3 个结果", { exact: true }).waitFor();
  await page.mouse.move(5, 5);
  await until(async () => (await card(s1).locator(".ws-result-delete").evaluate((el) => getComputedStyle(el).opacity)) === "0");
  await card(s1).hover();
  await until(async () => (await card(s1).locator(".ws-result-delete").evaluate((el) => getComputedStyle(el).opacity)) === "1");
  assert.equal(await page.locator(".ws-result button").count(), 0, "buttons must not be nested");

  accept = false;
  let n = dialogs.length;
  await card(s1).getByRole("button", { name: "删除对话 " + s1.title }).click();
  await until(() => dialogs.length === n + 1);
  assert.ok(await exists(s1.id));
  accept = true;

  await page.route("**/api/conversations/" + s1.id, async (route) => {
    if (route.request().method() === "DELETE") await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "搜索删除失败测试" }) });
    else await route.continue();
  });
  await card(s1).getByRole("button", { name: "删除对话 " + s1.title }).click();
  const errorToast = page.locator(".toast").filter({ hasText: "搜索删除失败测试" });
  await errorToast.waitFor();
  assert.ok(await errorToast.evaluate((el) => {
    const b = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
  }), "error toast must be visible above settings");
  assert.equal(await card(s1).count(), 1);
  await page.unroute("**/api/conversations/" + s1.id);

  await card(s1).getByRole("button", { name: "删除对话 " + s1.title }).click();
  await gone(s1);
  await card(s1).waitFor({ state: "hidden" });
  await panel.getByText("共 2 个结果", { exact: true }).waitFor();
  await until(async () => (await side(s1).count()) === 0);
  assert.ok(await page.locator(".settings-modal").isVisible(), "delete must not open the result");

  await openMenu(card(s2).locator(".ws-snippet"));
  await page.keyboard.press("Escape");
  await menu().waitFor({ state: "hidden" });
  assert.ok(await page.locator(".settings-modal").isVisible(), "Escape should close only the context menu");
  await remove(card(s2).locator(".ws-snippet"), s2);
  await panel.getByText("共 1 个结果", { exact: true }).waitFor();
  await card(s2).waitFor({ state: "hidden" });
  await remove(card(s3).locator(".ws-snippet"), s3);
  await panel.getByText("共 0 个结果", { exact: true }).waitFor();
  await panel.getByText("没有找到匹配的对话", { exact: true }).waitFor();
  await page.locator(".settings-modal-close").click();
  await leftChat(s1);

  c = await make("快捷搜索删除测试");
  await start();
  await openConv(c);
  await search("快捷搜索", ".search-dialog");
  await remove(card(c, ".search-dialog").locator(".ws-snippet"), c);
  await page.keyboard.press("Escape");
  await leftChat(c);
  console.log("ok: search delete button, right-click, counts and empty results");

  // A remaining search result still opens normally.
  await search("保留的对话");
  await card(keep).locator(".ws-result-open").click();
  await page.locator(".main-area .msg-row.user").filter({ hasText: "消息：" + keep.title }).waitFor();

  // Touch devices always show the delete button.
  const touch = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const tp = await touch.newPage();
  tp.on("pageerror", (e) => errors.push(e.message));
  await tp.goto(origin);
  await tp.getByRole("button", { name: "打开搜索" }).click();
  await tp.locator(".search-dialog .ws-result-delete").first().waitFor();
  assert.equal(await tp.locator(".search-dialog .ws-result-delete").first().evaluate((el) => getComputedStyle(el).opacity), "1");
  await touch.close();
  console.log("ok: opening search results and touch visibility");

  // Groups.
  const makeGroup = async (title) => {
    const g = await api("/groups", "POST", { title, participantBotIds: bots.slice(0, 2).map((b) => b.id) });
    return g;
  };
  const g1 = await makeGroup("群聊测试一");
  const g2 = await makeGroup("群聊测试二");
  const g3 = await makeGroup("群聊测试三");
  const gr = await fetch(origin + "/api/groups/" + g1.id + "/messages", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: "群聊中的用户消息" })
  });
  assert.ok((await gr.text()).includes("group_done"));
  await start();
  await search("群聊测试");
  await card(g1).locator(".ws-result-open").click();
  await page.locator(".group-message.user").filter({ hasText: "群聊中的用户消息" }).waitFor();
  assert.equal(await page.locator(".group-message.user img, .group-message.user .msg-avatar").count(), 0);
  assert.ok(await page.locator(".group-message.assistant").count() > 0);
  const groupAlign = await page.locator(".group-message.user").first().evaluate((el) => {
    const a = el.getBoundingClientRect(), b = el.querySelector(".msg-bubble").getBoundingClientRect();
    return Math.abs(a.right - b.right);
  });
  assert.ok(groupAlign <= 2, "group user bubble is not right-aligned: " + groupAlign);

  await remove(page.locator(".group-list-item").filter({ hasText: g1.title }), g1, false);
  await remove(page.locator(".group-list-item").filter({ hasText: g1.title }), g1);
  await page.locator(".group-list-item").filter({ hasText: g1.title }).waitFor({ state: "hidden" });
  await until(async () => (await page.locator(".group-message.user").count()) === 0);
  assert.equal(await page.locator(".group-list-item.active").count(), 1);

  await search("群聊测试二");
  await card(g2).locator(".ws-result-open").click();
  await page.locator(".group-chat-header").filter({ hasText: g2.title }).waitFor();
  await search("群聊测试二");
  await card(g2).hover();
  await card(g2).getByRole("button", { name: "删除对话 " + g2.title }).click();
  await gone(g2);
  await card(g2).waitFor({ state: "hidden" });
  await page.locator(".settings-modal-close").click();
  await page.locator(".group-chat-header").filter({ hasText: g3.title }).waitFor();
  assert.equal(await page.locator(".group-list-item").filter({ hasText: g2.title }).count(), 0);

  await remove(page.locator(".group-chat-header"), g3);
  await page.locator(".group-list").getByText("暂无蜂巢").waitFor();
  console.log("ok: group avatars, group list, group header and group search deletion");

  // Task conversation link.
  const task = await api("/tasks", "POST", {
    title: "任务对话删除测试", type: "prompt", botId: bot.id, prompt: "生成测试内容",
    schedule: { type: "none" }
  });
  await api("/tasks/" + task.id + "/run", "POST");
  const finished = await until(async () => {
    const t = (await api("/tasks")).find((x) => x.id === task.id);
    if (t?.lastStatus === "error") throw new Error(t.lastError);
    return t?.lastStatus === "success" && t;
  }, "task did not finish", 15000);
  const taskConv = await api("/conversations/" + finished.lastConversationId);
  await start();
  await page.locator('[data-nav="tasks"]').first().click();
  await remove(page.locator(".card").filter({ has: page.locator(".task-title", { hasText: task.title }) }).getByRole("button", { name: "查看对话" }), taskConv);
  await until(async () => (await page.getByRole("button", { name: "查看对话", exact: true }).count()) === 0);
  assert.equal((await api("/tasks")).find((t) => t.id === task.id).lastConversationId, null);
  console.log("ok: task conversation link");

  // Desktop pet.
  const pet = page.locator("canvas.desktop-pet-sprite");
  await start();
  await pet.click({ force: true });
  const petDialog = page.getByRole("dialog", { name: "桌宠聊天" });
  await petDialog.locator(".pet-chat-empty").filter({ hasText: "说点什么" }).waitFor();
  let p = (await api("/pet/conversation")).conversation;
  await remove(petDialog.locator(".pet-chat-head"), p, false);
  await remove(petDialog.locator(".pet-chat-head"), p);
  await petDialog.waitFor({ state: "hidden" });
  await sleep(3300);
  assert.equal(read("conversations.json").filter((x) => x.isPetChat).length, 0, "polling must not recreate a deleted pet conversation");

  await pet.click({ force: true });
  await petDialog.locator(".pet-chat-empty").filter({ hasText: "说点什么" }).waitFor();
  p = (await api("/pet/conversation")).conversation;
  await side(p).waitFor();
  await remove(side(p).locator(".conv-title"), p);
  await petDialog.waitFor({ state: "hidden" });
  await sleep(3200);
  assert.equal(read("conversations.json").filter((x) => x.isPetChat).length, 0);
  console.log("ok: desktop pet conversation deletion closes pet chat");

  // Preserve the separate context menu for bots.
  await start();
  await page.locator(".bot-featured").click({ button: "right" });
  await page.locator(".bot-context-menu").waitFor();
  assert.equal(await menu().count(), 0);

  if (shots) {
    const demo = await make("你好，Blubbo");
    const other = await make("周末阅读清单");
    await make("本周工作安排", folder.id);
    await start();
    await openConv(demo);
    await shot("142-chat-without-user-avatar.png");
    await openMenu(side(other).locator(".conv-title"));
    await shot("143-conversation-right-click-delete.png");
    await page.keyboard.press("Escape");
    await search("");
    await card(demo).hover();
    await shot("144-search-delete-conversation.png");
  }

  await page.reload();
  await side(keep).waitFor();
  assert.equal(await side(first).count(), 0);
  assert.deepEqual(errors, []);
  assert.equal((await fetch(origin + "/api/conversations/" + first.id)).status, 404);
  console.log("ALL CONVERSATION DELETE TESTS PASSED");
} catch (err) {
  console.error(err);
  try {
    const pages = browser?.contexts().flatMap((ctx) => ctx.pages()) || [];
    if (process.env.BLUBBO_SHOTS && pages[0]) await pages[0].screenshot({ path: path.join(os.tmpdir(), "blubbo-delete-failure.png") });
  } catch {}
  if (logs) console.error(logs.slice(-3000));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (child && child.exitCode === null) {
    child.kill();
    await new Promise((r) => { child.once("exit", r); setTimeout(r, 2000); });
  }
  mock.closeAllConnections?.();
  mock.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
