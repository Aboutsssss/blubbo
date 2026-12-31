// Browser and API test for live reasoning, tool timelines and image model selection.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import pw from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shots = process.env.BLUBBO_SHOTS || "";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-activity-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhBEKAAAABklEQVR42mNk+A8I/mNkYGBgAAAADUlEQVR42mNkYAAAAASUVORK5CYII=";
let child, browser, mock, logs = "";
let gated = false;
const gates = new Map();
function gate(name) {
  if (!gated) return Promise.resolve();
  return new Promise((resolve) => gates.set(name, resolve));
}
async function release(name) {
  for (let i = 0; i < 100 && !gates.has(name); i++) await sleep(50);
  const fn = gates.get(name);
  assert.ok(fn, "gate not reached: " + name);
  gates.delete(name);
  fn();
}
const imageRequests = [];
let callCounter = 0;

try {
  mock = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    let body = {};
    try { body = JSON.parse(raw || "{}"); } catch {}
    if (req.url.endsWith("/images/generations")) {
      imageRequests.push({ url: req.url, model: body.model });
      await gate("image");
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ data: [{ b64_json: PNG }] }));
    }
    if (!req.url.endsWith("/chat/completions")) {
      res.writeHead(404); return res.end("{}");
    }
    const messages = body.messages || [];
    const str = (c) => typeof c === "string" ? c : JSON.stringify(c || "");
    let start = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "user" && /SCENARIO/.test(str(messages[i].content)) && !str(messages[i].content).startsWith("轮到你")) { start = i; break; }
    }
    const scenarioText = start >= 0 ? str(messages[start].content) : "";
    const scenario = (scenarioText.match(/SCENARIO[A-Z]+/) || [""])[0];
    const after = start >= 0 ? messages.slice(start + 1) : messages;
    const toolResults = after.filter((m) => m.role === "tool");
    if (!body.stream) {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "完成" } }] }));
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = (delta, finish = null) => res.write("data: " + JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] }) + "\n\n");
    const tool = (name, args) => send({ tool_calls: [{ index: 0, id: "call_" + (++callCounter), function: { name, arguments: JSON.stringify(args) } }] });
    const end = () => { send({}, "stop"); res.end("data: [DONE]\n\n"); };

    if (scenario === "SCENARIOTOOLS") {
      const n = toolResults.length;
      if (n === 0) {
        send({ reasoning_content: "先检查工作目录中的文件，" });
        await gate("reasoning");
        send({ reasoning_content: "然后读取配置并生成图片。" });
        await gate("beforetool");
        tool("run_command", { command: "sleep 0.2; echo timeline-output" });
      } else if (n === 1) {
        send({ reasoning_content: "命令执行完成，读取一个不存在的文件。" });
        tool("read_file", { path: "missing.txt" });
      } else if (n === 2) {
        tool("generate_image", { prompt: "一只小猫" });
      } else {
        send({ content: "所有操作已经完成。" });
      }
      return end();
    }
    if (scenario === "SCENARIOIMAGE" || scenario === "SCENARIOEXPLICIT" || scenario === "SCENARIOMISSING") {
      if (!toolResults.length) {
        tool("generate_image", scenario === "SCENARIOEXPLICIT" ? { prompt: "小狗", model: "test-image-explicit" } : { prompt: "小狗" });
      } else {
        send({ content: "处理结束。" });
      }
      return end();
    }
    send({ content: "普通回复。" });
    end();
  });
  await new Promise((r) => mock.listen(0, "127.0.0.1", r));
  const mockBase = "http://127.0.0.1:" + mock.address().port + "/api/plan/v3";
  const port = await new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
  const dataDir = path.join(tmp, "data");
  fs.mkdirSync(dataDir);
  child = spawn(process.execPath, ["server/index.js"], {
    cwd: root, env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", BLUBBO_DATA_DIR: dataDir },
    stdio: ["ignore", "pipe", "pipe"]
  });
  child.stdout.on("data", (d) => logs += d);
  child.stderr.on("data", (d) => logs += d);
  const base = "http://127.0.0.1:" + port;
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + "/api/health")).ok) { ready = true; break; } } catch {}
    await sleep(100);
  }
  assert.ok(ready, "server did not start: " + logs);
  const api = async (url, method = "GET", body) => {
    const r = await fetch(base + "/api" + url, {
      method, headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    const d = await r.json();
    assert.ok(r.ok, url + " " + JSON.stringify(d));
    return d;
  };

  const boot = await api("/bootstrap");
  const chatName = "火山方舟 Agent Plan 对话 (doubao-seed-2-2-turbo-261215)";
  const chat = await api("/models", "POST", {
    displayName: chatName, providerType: "openai", providerName: "火山方舟 Agent Plan",
    baseUrl: mockBase, apiKey: "test", modelName: "doubao-seed-2-2-turbo-261215",
    modelType: "chat", capabilities: { text: true, vision: false, tools: true }
  });
  const makeImage = (displayName, modelName) => api("/models", "POST", {
    displayName, providerType: "openai", providerName: "火山方舟 Agent Plan",
    baseUrl: mockBase, apiKey: "test", modelName, modelType: "image", mediaFormat: "ark-images"
  });
  // Remove any built-in media models so the missing-model case is deterministic.
  for (const m of boot.models || []) if (m.modelType === "image" || m.modelType === "video") await api("/models/" + m.id, "DELETE");

  const bots = boot.bots;
  for (const [i, b] of bots.entries()) {
    await api("/bots/" + b.id, "PUT", {
      defaultModelId: chat.id, enabledSkillIds: [], enabledMcpIds: [], enabledPluginIds: [],
      imageModelId: "", permissionMode: "full"
    });
  }
  const newConv = async (title) => {
    const c = await api("/conversations", "POST", { title, botId: bots[0].id, modelId: chat.id, permissionMode: "full", workspacePath: tmp });
    return c;
  };
  const sendApi = async (content, convId) => {
    const c = convId ? { id: convId } : await newConv("接口测试");
    const r = await fetch(base + "/api/conversations/" + c.id + "/messages", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content })
    });
    const text = await r.text();
    const events = [];
    for (const block of text.split("\n\n")) {
      const ev = block.match(/^event:\s*(.+)$/m)?.[1];
      const data = block.match(/^data:\s*(.+)$/m)?.[1];
      if (ev && data) events.push({ event: ev.trim(), data: JSON.parse(data) });
    }
    const done = events.find((e) => e.event === "done");
    assert.ok(done, "no done event: " + text.slice(-1000));
    return { message: done.data.message, events };
  };

  const missing = await sendApi("SCENARIOMISSING 生成一张图片");
  assert.ok(missing.message.content.includes("还没有配置可用的生图模型"), missing.message.content);
  const missingDirect = await sendApi("/image 小猫");
  assert.ok(missingDirect.message.content.includes("还没有配置可用的生图模型"), missingDirect.message.content);
  assert.equal(imageRequests.length, 0);
  console.log("ok: missing image model is explained");

  const other = await makeImage("其他生图模型", "test-image-other");
  const def = await makeImage("默认小猫生图", "test-image-default");
  // Existing users may have an image model that retained a chat preset's display name.
  const botImage = await makeImage(chatName, "doubao-seedream-5.0-pro");
  const explicit = await makeImage("指定生图模型", "test-image-explicit");
  await api("/settings", "PUT", { defaultImageModelId: def.id });

  let r = await sendApi("SCENARIOIMAGE");
  assert.equal(imageRequests.at(-1).model, "test-image-default");
  assert.ok(r.events.some((e) => e.event === "media_progress" && e.data.modelId === def.id));

  await api("/bots/" + bots[0].id, "PUT", { imageModelId: botImage.id });
  r = await sendApi("SCENARIOIMAGE");
  assert.equal(imageRequests.at(-1).model, "doubao-seedream-5.0-pro");
  const expected = "火山方舟 Agent Plan 生图 (doubao-seedream-5.0-pro)";
  assert.equal(r.events.find((e) => e.event === "media_progress").data.modelName, expected);
  assert.ok(r.message.content.includes(expected));
  assert.ok(!r.message.content.includes(chatName));

  r = await sendApi("SCENARIOEXPLICIT");
  assert.equal(imageRequests.at(-1).model, "test-image-explicit");

  r = await sendApi("/image 小猫");
  assert.equal(imageRequests.at(-1).model, "doubao-seedream-5.0-pro");
  assert.equal(r.message.content, "已根据描述生成图片（模型：" + expected + "）。");
  assert.equal(r.message.modelId, botImage.id);
  assert.equal(r.message.activity[0].status, "done");
  assert.equal(r.message.media.length, 1);
  console.log("ok: default, bot and explicit image models; progress and reply show the actual image model");

  browser = await pw.chromium.launch({
    executablePath: fs.existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined,
    args: ["--no-sandbox"]
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = async (name) => {
    if (!shots) return;
    fs.mkdirSync(shots, { recursive: true });
    await page.screenshot({ path: path.join(shots, name + ".png") });
  };
  const setMode = async (mode, uiMode = "advanced") => {
    await api("/appearance", "PUT", { mode, uiMode });
    await page.evaluate(async ({ mode, uiMode }) => {
      document.documentElement.setAttribute("data-theme", mode);
      document.documentElement.setAttribute("data-ui-mode", uiMode);
    }, { mode, uiMode });
    await sleep(350);
  };

  await api("/appearance", "PUT", { mode: "light", uiMode: "advanced" });
  await page.goto(base);
  const input = page.getByRole("textbox", { name: "发送消息" });
  await input.waitFor();

  gated = true;
  await input.fill("SCENARIOTOOLS 请检查目录并生成图片");
  await input.press("Enter");
  const live = page.locator(".main-area .activity-timeline.live");
  await live.locator(".activity-reasoning-text").filter({ hasText: "先检查工作目录" }).waitFor();
  const shimmer = page.locator(".main-area .activity-shimmer").first();
  assert.equal(await shimmer.innerText(), "正在思考");
  const css = await shimmer.evaluate((el) => {
    const s = getComputedStyle(el);
    return { animation: s.animationName, duration: s.animationDuration, clip: s.webkitBackgroundClip || s.backgroundClip, image: s.backgroundImage };
  });
  assert.equal(css.animation, "activity-shimmer");
  assert.equal(css.duration, "1.8s");
  assert.equal(css.clip, "text");
  assert.ok(css.image.includes("linear-gradient"));

  for (const mode of ["light", "dark"]) {
    await setMode(mode);
    await page.evaluate(() => {
      for (const a of document.getAnimations()) {
        if (a.animationName === "activity-shimmer") { a.pause(); a.currentTime = 900; }
      }
    });
    await shot("activity-1.0.1-thinking-" + mode);
    await page.evaluate(() => {
      for (const a of document.getAnimations()) if (a.animationName === "activity-shimmer") a.play();
    });
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await shimmer.evaluate((el) => getComputedStyle(el).animationName), "none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await setMode("light");

  await release("reasoning");
  await release("beforetool");
  await live.locator('.activity-tool[data-tool="generate_image"].is-running').waitFor();
  assert.equal(await live.locator('.activity-tool[data-tool="run_command"]').getAttribute("class").then((c) => c.includes("is-done")), true);
  assert.equal(await live.locator('.activity-tool[data-tool="read_file"]').getAttribute("class").then((c) => c.includes("is-error")), true);
  assert.equal(await live.locator(".activity-reasoning-text").count(), 0, "finished reasoning collapses");
  assert.ok((await live.innerText()).includes("已思考"));
  assert.ok((await page.locator(".media-progress").innerText()).includes(expected));

  const imageRow = live.locator('.activity-tool[data-tool="run_command"] .activity-row');
  await imageRow.click();
  assert.ok((await live.innerText()).includes("timeline-output"));
  await live.locator('.activity-tool[data-tool="run_command"]').getByRole("button", { name: "复制返回结果" }).click();
  assert.ok((await page.evaluate(() => navigator.clipboard.readText())).includes("timeline-output"));

  for (const mode of ["light", "dark"]) {
    await setMode(mode);
    await page.locator(".media-progress").scrollIntoViewIfNeeded();
    await shot("activity-1.0.1-timeline-" + mode);
  }
  await setMode("light", "simple");
  assert.equal(await live.locator(".activity-list").count(), 0, "simple mode collapses timeline");
  await shot("activity-1.0.1-simple-light");
  await setMode("light", "advanced");
  assert.equal(await live.locator(".activity-list").count(), 1);

  await release("image");
  gated = false;
  await live.waitFor({ state: "detached" });
  const done = page.locator(".main-area .msg-row.assistant .activity-timeline").last();
  await done.waitFor();
  assert.ok((await done.locator(".activity-summary").innerText()).includes("已执行 3 个操作"));
  assert.equal(await done.locator(".activity-list").count(), 0);
  await done.locator(".activity-summary").click();
  assert.equal(await done.locator(".activity-tool").count(), 3);
  console.log("ok: single chat live timeline, shimmer, reduced motion, copy and completed summary");

  await page.reload();
  await page.locator(".sidebar").waitFor();
  const persisted = (await api("/conversations")).length;
  assert.ok(persisted > 0);

  // Group chat
  const group = await api("/groups", "POST", { title: "活动测试群聊", participantBotIds: [bots[0].id, bots[1].id], hiveMode: "discussion" });
  await api("/bots/" + bots[1].id, "PUT", { imageModelId: botImage.id });
  await page.reload();
  await page.locator(".sidebar").getByText("蜂巢", { exact: true }).first().click();
  await page.locator(".group-list").getByText("活动测试群聊", { exact: true }).click();
  gated = true;
  await page.getByRole("textbox", { name: "蜂巢消息" }).fill("SCENARIOTOOLS 群聊测试");
  await page.getByRole("textbox", { name: "蜂巢消息" }).press("Enter");
  const groupLive = page.locator(".group-messages .activity-timeline.live");
  for (let i = 0; i < 2; i++) {
    await groupLive.locator(".activity-reasoning-text").filter({ hasText: "先检查工作目录" }).waitFor();
    await release("reasoning");
    await release("beforetool");
    await groupLive.locator('.activity-tool[data-tool="generate_image"].is-running').waitFor();
    if (i === 0) await shot("activity-1.0.1-group-light");
    await release("image");
    if (i === 0) await page.locator(".group-messages .group-message.assistant:not(:has(.live)) .activity-summary").first().waitFor();
  }
  gated = false;
  await groupLive.waitFor({ state: "detached" });
  assert.equal(await page.locator(".group-messages .activity-summary").count(), 2);
  assert.ok(group.id);
  console.log("ok: group chat live and completed timelines");

  // Pet mini chat
  await page.locator(".desktop-pet .desktop-pet-img").first().click({ force: true });
  const pet = page.getByRole("dialog", { name: "桌宠聊天" });
  await pet.waitFor();
  gated = true;
  await pet.getByRole("textbox", { name: "桌宠对话" }).fill("SCENARIOTOOLS 桌宠测试");
  await pet.getByRole("textbox", { name: "桌宠对话" }).press("Enter");
  await pet.locator(".activity-reasoning-text").filter({ hasText: "先检查工作目录" }).waitFor();
  await release("reasoning");
  await release("beforetool");
  await pet.locator('.activity-tool[data-tool="generate_image"].is-running').waitFor();
  await setMode("dark");
  await shot("activity-1.0.1-pet-dark");
  await release("image");
  gated = false;
  await pet.locator(".pet-streaming").waitFor({ state: "detached" });
  assert.ok((await pet.locator(".activity-summary").last().innerText()).includes("已执行 3 个操作"));
  console.log("ok: pet chat live and completed timelines");

  // Editing a model must not leave the chat preset name on an image model.
  await api("/appearance", "PUT", { mode: "light", uiMode: "advanced" });
  await page.reload();
  await page.getByRole("button", { name: "打开设置" }).click();
  await page.locator('.settings-hub-item[data-tab="models"]').click();
  await page.getByRole("button", { name: "添加模型", exact: true }).click();
  await page.getByRole("button", { name: "火山方舟 Agent Plan 对话", exact: true }).click();
  await page.getByRole("button", { name: "火山方舟 Agent Plan 生图 (Seedream)", exact: true }).click();
  assert.equal(await page.locator(".form-field").filter({ has: page.locator("label", { hasText: "显示名称 *" }) }).locator("input").inputValue(), "火山方舟 Agent Plan 生图 (Seedream)");
  console.log("ok: switching presets updates the generated display name");

  assert.deepEqual(errors, []);
  void other; void explicit;
  console.log("ALL ACTIVITY TESTS PASSED");
} catch (err) {
  console.error(err);
  for (const fn of gates.values()) fn();
  if (browser) {
    const pages = browser.contexts().flatMap((c) => c.pages());
    if (pages[0]) {
      await pages[0].screenshot({ path: path.join(os.tmpdir(), "blubbo-activity-failure.png") }).catch(() => {});
      console.error((await pages[0].locator("body").innerText().catch(() => "")).slice(-3500));
    }
  }
  console.error(logs.slice(-2000));
  process.exitCode = 1;
} finally {
  for (const fn of gates.values()) fn();
  await browser?.close().catch(() => {});
  if (child && child.exitCode === null) {
    child.kill("SIGTERM");
    await Promise.race([new Promise((r) => child.once("exit", r)), sleep(2000)]);
  }
  if (mock) { mock.closeAllConnections?.(); await new Promise((r) => mock.close(r)); }
  fs.rmSync(tmp, { recursive: true, force: true });
}
