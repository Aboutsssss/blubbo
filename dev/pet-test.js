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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-pet-test-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

let requests = [];
const reply = "你好！我是 Blubbo，今天也陪你一起把事情做好。";
const mock = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => raw += c);
  req.on("end", async () => {
    let body = {};
    try { body = JSON.parse(raw || "{}"); } catch {}
    requests.push(body);
    if (!body.stream) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "mock", choices: [{ index: 0, message: { role: "assistant", content: "桌宠测试" }, finish_reason: "stop" }] }));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const text of [reply.slice(0, 12), reply.slice(12)]) {
      res.write("data: " + JSON.stringify({ id: "mock", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content: text }, finish_reason: null }] }) + "\n\n");
      await sleep(700);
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

  // Migration tests against isolated data only.
  const store = await import(pathToFileURL(path.join(app, "server", "store.js")).href);
  const defaults = store.getBots();
  assert.equal(defaults.find((b) => b.id === "bot_general").name, "Blubbo");
  store.migratePrimaryBotName();
  assert.equal(store.getBots()[0].name, "Blubbo");
  console.log("ok: fresh install defaults to Blubbo");

  write("bots.json", defaults.map((b, i) => ({ ...b, name: i === 0 ? "山丘子" : b.name })));
  write("settings.json", { theme: "light", defaultBotId: "bot_general", primaryBotId: "bot_general", petBubbleFrequency: "off", keepMe: "unchanged" });
  write("models.json", [{
    id: "mock", displayName: "Mock", providerType: "openai", providerName: "Mock",
    baseUrl: "http://127.0.0.1:" + mockPort + "/v1", apiKey: "", modelName: "mock",
    capabilities: { text: true, vision: false, tools: false }, createdAt: new Date().toISOString()
  }]);
  write("bots.json", read("bots.json").map((b) => ({ ...b, defaultModelId: "mock", enabledSkillIds: [], enabledMcpIds: [], enabledPluginIds: [] })));

  const originalFixture = read("bots.json");
  const originalSettings = read("settings.json");
  write("settings.json", { ...originalSettings, primaryBotId: "bot_ecommerce" });
  store.migratePrimaryBotName();
  assert.equal(read("bots.json")[0].name, "山丘子", "non-primary bot must remain unchanged");
  write("bots.json", originalFixture);
  write("settings.json", originalSettings);

  // Corrupt settings must not be overwritten.
  fs.writeFileSync(data("broken-backup"), fs.readFileSync(data("settings.json")));
  fs.writeFileSync(data("settings.json"), "{broken");
  store.migratePrimaryBotName();
  assert.equal(fs.readFileSync(data("settings.json"), "utf8"), "{broken");
  assert.equal(read("bots.json")[0].name, "山丘子");
  fs.copyFileSync(data("broken-backup"), data("settings.json"));
  fs.unlinkSync(data("broken-backup"));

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

  assert.equal(read("bots.json")[0].name, "Blubbo");
  assert.equal(read("settings.json").keepMe, "unchanged");
  const migrated = read("bots.json");
  store.saveBots(migrated.map((b, i) => i === 0 ? { ...b, name: "山丘子" } : b));
  store.migratePrimaryBotName();
  assert.equal(read("bots.json")[0].name, "山丘子", "migration runs only once");
  store.saveBots(migrated);
  console.log("ok: startup migration renames only the primary bot, once");

  async function api(url, method = "GET") {
    const r = await fetch(origin + "/api" + url, { method });
    const d = await r.json();
    assert.ok(r.ok, url + " " + JSON.stringify(d));
    return d;
  }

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
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(origin);
  const pet = page.locator("canvas.desktop-pet-sprite");
  const poseImg = page.locator("img.desktop-pet-img");
  await pet.waitFor();
  await page.locator(".sidebar").getByText("Blubbo", { exact: true }).first().waitFor();
  if (shots) { fs.mkdirSync(shots, { recursive: true }); await sleep(500); await page.screenshot({ path: path.join(shots, "118-blubbo-renamed.png") }); }

  await pet.click({ force: true });
  const dialog = page.getByRole("dialog", { name: "桌宠聊天" });
  await dialog.waitFor();
  assert.equal(await dialog.locator(".pet-chat-head strong").innerText(), "Blubbo");
  await dialog.locator(".pet-chat-empty").filter({ hasText: "说点什么" }).waitFor();
  const first = await api("/pet/conversation");
  assert.equal(first.conversation.title, "桌宠对话");
  assert.equal(first.conversation.botId, "bot_general");

  const input = dialog.getByRole("textbox", { name: "桌宠对话" });
  await input.fill("Blubbo，你好呀！");
  await input.press("Enter");
  await dialog.locator(".pet-streaming").filter({ hasText: reply.slice(0, 12) }).waitFor();
  assert.equal((await dialog.locator(".pet-streaming").evaluate((el) => {
    const copy = el.cloneNode(true);
    copy.querySelectorAll(".activity-timeline").forEach((timeline) => timeline.remove());
    document.body.appendChild(copy);
    const text = copy.innerText;
    copy.remove();
    return text;
  })).trim(), reply.slice(0, 12), "partial reply should stream before completion");
  assert.equal((await dialog.locator(".pet-streaming .activity-live-status").innerText()).trim(), "正在搞定");
  await dialog.locator(".pet-streaming").waitFor({ state: "detached" });
  assert.equal(await dialog.locator(".pet-msg.from-bot").last().innerText(), reply);
  await input.fill("再陪我一会儿吧");
  await input.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll(".pet-chat-bubble .pet-msg").length === 4 && !document.querySelector(".pet-streaming"));
  await page.locator(".sidebar").getByText("桌宠对话", { exact: true }).first().waitFor();
  assert.equal((await api("/pet/conversation")).conversation.id, first.conversation.id);
  assert.equal((await api("/conversations")).filter((c) => c.title === "桌宠对话").length, 1);
  assert.equal(await dialog.evaluate((el) => getComputedStyle(el).backgroundImage), "none");
  if (shots) {
    await page.locator(".sidebar").getByText("桌宠对话", { exact: true }).first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(shots, "119-pet-chat.png") });
  }
  console.log("ok: pet chat sends, streams, stores and shows sidebar conversation");

  await dialog.getByRole("button", { name: "关闭桌宠对话" }).click();
  await pet.click({ force: true });
  await page.waitForFunction(() => document.querySelectorAll(".pet-chat-bubble .pet-msg").length === 4);
  await dialog.getByRole("button", { name: "打开完整对话" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.locator(".main-area").getByText("再陪我一会儿吧", { exact: true }).first().waitFor();
  console.log("ok: history persists and full chat opens");

  const interact = async (label) => {
    await pet.click({ button: "right", force: true });
    await page.getByRole("menuitem", { name: "互动" }).click();
    await page.getByRole("menu", { name: "互动" }).getByRole("menuitem", { name: label, exact: true }).click();
  };
  await pet.click({ button: "right", force: true });
  await page.getByRole("menuitem", { name: "互动" }).click();
  for (const name of ["隐藏", "大小与桌宠设置", "新建会话", "打开主窗口"]) {
    assert.ok(await page.getByRole("menu", { name: "桌宠菜单", exact: true }).getByRole("button", { name, exact: true }).isVisible());
  }
  if (shots) { await page.mouse.move(700, 300); await sleep(300); await page.screenshot({ path: path.join(shots, "120-pet-interactions-menu.png") }); }
  await page.keyboard.press("Escape");

  const poses = [["戴上帽子", "hood-up"], ["拉", ""], ["捂帽子", "shy"], ["挥手", "wave"], ["开心跳跃", "jump"], ["睡觉", "sleep"], ["歪头", "tilt"], ["比心", "heart"]].filter((p) => p[1]);
  for (const [label, id] of poses) {
    await interact(label);
    await page.waitForFunction((id) => document.querySelector("img.desktop-pet-img")?.getAttribute("data-pose") === id, id);
    const dims = await poseImg.evaluate(async (el) => { await el.decode(); return [el.naturalWidth, el.naturalHeight]; });
    assert.deepEqual(dims, [768, 982]);
  }
  await sleep(3500);
  assert.equal(await poseImg.getAttribute("data-pose"), "idle");
  await interact("摘下帽子");
  assert.equal(await poseImg.getAttribute("data-pose"), "hood-down");
  await interact("挥手");
  await sleep(3500);
  assert.equal(await poseImg.getAttribute("data-pose"), "hood-down");
  await page.reload();
  await pet.waitFor();
  assert.equal(await poseImg.getAttribute("data-pose"), "hood-down");
  await interact("戴上帽子");
  await sleep(900);
  assert.equal(await poseImg.getAttribute("data-pose"), "idle");
  console.log("ok: all interaction poses, idle return and hood toggle");

  await api("/bots/bot_vision/primary", "PUT");
  await page.reload();
  await pet.click({ force: true });
  await dialog.waitFor();
  await page.waitForFunction(() => document.querySelector(".pet-chat-head strong")?.textContent === "视觉分析专家");
  const other = await api("/pet/conversation");
  assert.equal(other.conversation.botId, "bot_vision");
  assert.notEqual(other.conversation.id, first.conversation.id);
  await api("/bots/bot_general/primary", "PUT");
  assert.equal((await api("/pet/conversation")).conversation.id, first.conversation.id);

  // Drag the pet to the top-left and ensure the dialog stays in view.
  await dialog.getByRole("button", { name: "关闭桌宠对话" }).click();
  await page.evaluate(() => localStorage.setItem("blubbo-pet-pos", JSON.stringify({ x: 20, y: 45 })));
  await page.reload();
  await pet.click({ force: true });
  await dialog.waitFor();
  await sleep(200);
  const box = await dialog.boundingBox();
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1440 && box.y + box.height <= 900, JSON.stringify(box));
  assert.deepEqual(errors, []);
  console.log("ok: follows primary bot and stays inside viewport");
} catch (err) {
  console.error(err);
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
