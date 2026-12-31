import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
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
  const data = await r.json();
  if (expected !== null) assert.equal(r.status, expected, JSON.stringify(data));
  else assert.ok(r.ok, url + " " + r.status + " " + JSON.stringify(data));
  return data;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}
function png(w = 256, h = 256) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * (w * 3 + 1) + 1 + x * 3;
    const cx = (x - w / 2) / h, cy = (y - h / 2) / h;
    const face = (cx / .25) ** 2 + ((cy - .03) / .23) ** 2 < 1;
    const ear = Math.abs(cx) > .16 && Math.abs(cx) < .36 && cy > -.2 && cy < .24;
    const eye = Math.abs(Math.abs(cx) - .09) < .028 && Math.abs(cy + .02) < .04;
    const nose = Math.abs(cx) < .045 && Math.abs(cy - .09) < .033;
    let color = [119, 174, 163];
    if (face) color = [238, 207, 160];
    if (ear) color = [117, 79, 55];
    if (eye || nose) color = [40, 35, 32];
    raw[i] = color[0]; raw[i + 1] = color[1]; raw[i + 2] = color[2];
  }
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const dataUrl = (b) => "data:image/png;base64," + b.toString("base64");

const requests = [];
let rejectForced = false;
const mock = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => raw += c);
  req.on("end", () => {
    const body = JSON.parse(raw || "{}");
    requests.push(body);
    if (rejectForced && body.tool_choice && typeof body.tool_choice === "object") {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "tool_choice is not supported" } }));
      return;
    }
    const messages = body.messages || [];
    const system = String(messages.find((m) => m.role === "system")?.content || "");
    let last = -1;
    messages.forEach((m, i) => { if (m.role === "user") last = i; });
    const called = messages.slice(last + 1).filter((m) => m.role === "tool").map((m) => m.name);
    let chosen = body.tool_choice?.function?.name;
    if (!chosen && rejectForced) {
      chosen = [...system.matchAll(/用户明确要求本轮使用(?:插件|MCP)工具 (\S+?)。/g)]
        .map((m) => m[1]).find((n) => !called.includes(n));
    }
    const delta = chosen
      ? { tool_calls: [{ index: 0, id: "slash_" + requests.length, type: "function", function: {
          name: chosen, arguments: JSON.stringify(chosen.startsWith("mcp__") ? { text: "slash test" } : {})
        } }] }
      : { content: called.length ? "已完成指定工具调用。" : "已收到消息。" };
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write("data: " + JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] }) + "\n");
    res.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: chosen ? "tool_calls" : "stop" }] }) + "\n");
    res.end("data: [DONE]\n\n");
  });
});

let browser, bot, model, mcp, conv;
const systemOf = (r) => String(r.messages.find((m) => m.role === "system")?.content || "");
async function send(content) {
  const start = requests.length;
  const r = await fetch(base + "/conversations/" + conv.id + "/messages", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, modelId: model.id })
  });
  const stream = await r.text();
  assert.ok(r.ok, stream);
  const saved = await api("/conversations/" + conv.id);
  const assistant = saved.messages.at(-1);
  assert.equal(assistant.role, "assistant", stream);
  return { requests: requests.slice(start), assistant };
}

async function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_MODULE,
    "playwright-core"
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      const m = await import(c.startsWith("/") ? pathToFileURL(c).href : c);
      return m.default || m;
    } catch {}
  }
  return null;
}

try {
  await new Promise((resolve) => mock.listen(0, "127.0.0.1", resolve));
  model = await api("/models", "POST", {
    displayName: "斜杠菜单测试模型", modelName: "slash-mock", providerType: "openai",
    baseUrl: "http://127.0.0.1:" + mock.address().port + "/v1",
    capabilities: { text: true, vision: false, tools: true }
  });
  mcp = await api("/mcp", "POST", {
    name: "斜杠测试 MCP", transport: "stdio", command: process.execPath,
    args: [path.join(__dirname, "test-mcp-server.js")]
  });
  const suffix = Date.now().toString(36);
  bot = await api("/bots", "POST", {
    name: "斜杠测试 " + suffix, avatarType: "blob", avatarColor: "#3b9ede",
    defaultModelId: model.id, enabledSkillIds: ["structured-writing"],
    enabledPluginIds: ["time-calc"], enabledMcpIds: [mcp.id]
  });
  conv = await api("/conversations", "POST", { title: "斜杠菜单测试 " + suffix, botId: bot.id, modelId: model.id, permissionMode: "full" });

  let catalog = await api("/slash-commands?botId=" + bot.id);
  assert.equal(catalog.skills.find((s) => s.id === "structured-writing").enabled, true);
  assert.equal(catalog.skills.find((s) => s.id === "ecommerce-listing").status, "未在此 Bot 启用");
  assert.equal(catalog.plugins.find((p) => p.id === "web-fetch").enabled, false);
  const server = catalog.mcp.find((m) => m.id === mcp.id);
  assert.equal(server.enabled, true);
  const mcpTool = server.tools.find((t) => t.name === "echo_upper");
  console.log("ok: catalog respects bot settings");

  let turn = await send("/skill:structured-writing 帮我写一段内容");
  assert.ok(systemOf(turn.requests[0]).includes("<forced_skill"));
  const skill = await api("/skills/structured-writing");
  const sk = skill.skill || skill;
  assert.ok(systemOf(turn.requests[0]).includes(sk.instructions));
  turn = await send("下一轮普通消息");
  assert.ok(!systemOf(turn.requests[0]).includes("<forced_skill"), "skill only applies to current turn");
  turn = await send("/skill:ecommerce-listing 帮我写一段内容");
  assert.ok(!systemOf(turn.requests[0]).includes("<forced_skill"));
  assert.ok(systemOf(turn.requests[0]).includes("未在此 Bot 启用"));
  console.log("ok: skill forced for one turn; disabled skill blocked");

  async function checkTool(token, fullName) {
    const t = await send(token + " 请执行");
    assert.deepEqual(t.requests[0].tool_choice, { type: "function", function: { name: fullName } });
    assert.ok(t.requests.length >= 2, "model continues after tool call");
    assert.equal(t.requests.at(-1).tool_choice, "auto");
    const call = (t.assistant.toolCalls || []).find((c) => c.name === fullName || c.name === fullName.split("__").at(-1));
    assert.ok(call, JSON.stringify(t.assistant));
    assert.notEqual(call.status, "error", JSON.stringify(call));
    const result = t.requests.at(-1).messages.find((m) => m.role === "tool" && m.name === fullName);
    assert.ok(result && result.content, "tool returned a result");
    assert.ok(!String(result.content).includes('"error"'), result.content);
    return t;
  }
  await checkTool("/plugin:time-calc.get_current_time", "plugin__time-calc__get_current_time");
  const mt = await checkTool(mcpTool.token, mcpTool.fullName);
  assert.ok(JSON.stringify(mt.assistant.toolCalls).includes("SLASH TEST"));
  console.log("ok: selected plugin and MCP tools actually called");

  turn = await send("/plugin:web-fetch.fetch_webpage 请执行");
  assert.equal(turn.requests[0].tool_choice, "auto");
  assert.equal((turn.assistant.toolCalls || []).length, 0);
  assert.ok(!turn.requests[0].tools.some((t) => t.function.name === "plugin__web-fetch__fetch_webpage"));

  turn = await send("/plugin:time-calc.get_current_time " + mcpTool.token + " 请执行");
  const used = turn.requests.flatMap((r) => r.messages.filter((m) => m.role === "tool").map((m) => m.name));
  assert.ok(used.includes("plugin__time-calc__get_current_time"));
  assert.ok(used.includes(mcpTool.fullName));

  rejectForced = true;
  turn = await send("/plugin:time-calc.get_current_time 请执行");
  assert.equal(turn.requests[1].tool_choice, "auto");
  assert.ok((turn.assistant.toolCalls || []).length > 0);
  rejectForced = false;
  console.log("ok: disabled tools, multiple tools, unsupported tool_choice fallback");

  // Avatar API
  await api("/bots/" + bot.id, "PUT", { avatarImageData: "data:image/svg+xml;base64,AAAA" }, 400);
  await api("/bots/" + bot.id, "PUT", { avatarImageData: dataUrl(png(32, 32)) }, 400);
  let savedBot = await api("/bots/" + bot.id, "PUT", { avatarImageData: dataUrl(png()) });
  assert.equal(savedBot.avatarType, "image");
  const avatarFile = path.join(__dirname, "..", "data", "avatars", bot.id + ".png");
  assert.ok(fs.existsSync(avatarFile));
  const img = await fetch(origin + savedBot.avatarImage);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/png");
  const backup = await api("/backup");
  assert.ok(backup.avatars[bot.id + ".png"]);
  savedBot = await api("/bots/" + bot.id, "PUT", { description: "保留图片" });
  assert.equal(savedBot.avatarType, "image");
  savedBot = await api("/bots/" + bot.id, "PUT", { removeAvatarImage: true });
  assert.equal(savedBot.avatarType, "blob");
  assert.equal(fs.existsSync(avatarFile), false);
  console.log("ok: avatar API upload, persistence, backup, removal");

  const pw = await loadPlaywright();
  if (!pw) {
    if (process.argv.includes("--browser") || shots) throw new Error("Playwright is required for browser tests");
    console.log("skip: browser checks (playwright-core not installed)");
  } else {
    const chrome = process.env.CHROME_PATH || (fs.existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined);
    browser = await pw.chromium.launch({ executablePath: chrome, args: process.platform === "linux" ? ["--no-sandbox"] : [] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(origin + "/", { waitUntil: "networkidle" });
    await page.locator(".sidebar .conv-title").filter({ hasText: conv.title }).first().click();
    const input = page.getByRole("textbox", { name: "发送消息" });
    await input.waitFor();
    await page.mouse.move(1400, 100);

    const openEditor = async () => {
      await page.locator(".bot-header-pill-chevron").click();
      const row = page.locator('.bot-header-row[data-bot-id="' + bot.id + '"]');
      await row.hover();
      await row.getByRole("button", { name: "编辑 " + bot.name }).click();
      await page.locator(".avatar-editor").waitFor();
    };
    const openConv = async () => {
      await page.goto(origin + "/", { waitUntil: "networkidle" });
      await page.locator(".sidebar .conv-title").filter({ hasText: conv.title }).first().click();
      await input.waitFor();
    };

    if (shots) {
      fs.mkdirSync(shots, { recursive: true });
      await page.locator(".bot-header-pill-chevron").click();
      await page.mouse.move(1400, 100);
      await page.screenshot({ path: path.join(shots, "81-round-avatars.png") });
      await page.keyboard.press("Escape");
      await page.mouse.click(1300, 250);
    }
    assert.ok(await page.locator(".sidebar .round-avatar").count() > 0);
    assert.equal(await page.locator(".planet-avatar").count(), 0);
    assert.equal(await page.locator(".sidebar .blob-primary-badge").count(), 1);

    await openEditor();
    const editor = page.locator(".avatar-editor");
    assert.equal(await editor.locator(".avatar-shape").count(), 8);
    assert.equal(await editor.locator(".avatar-shape").first().getAttribute("aria-label"), "形状：圆形");
    assert.equal(await editor.locator(".avatar-shape").first().getAttribute("aria-pressed"), "true");
    await editor.getByRole("button", { name: "形状：爱心" }).click();
    assert.equal(await editor.locator(".avatar-editor-top img.fur-avatar").getAttribute("data-shape"), "heart");
    await editor.getByRole("button", { name: "形状：圆形" }).click();
    assert.equal(await editor.locator(".avatar-editor-top img.fur-avatar").getAttribute("data-shape"), "circle");
    assert.ok(await editor.locator(".avatar-color").count() > 0);
    const fileInput = editor.locator('input[type="file"]');
    await fileInput.setInputFiles({ name: "bad.txt", mimeType: "text/plain", buffer: Buffer.from("bad") });
    await editor.getByRole("alert").waitFor();
    await fileInput.setInputFiles({ name: "large.png", mimeType: "image/png", buffer: Buffer.alloc(2 * 1024 * 1024 + 1) });
    assert.match(await editor.getByRole("alert").innerText(), /2MB/);
    await fileInput.setInputFiles({ name: "dog.png", mimeType: "image/png", buffer: png(400, 256) });
    await editor.locator("canvas").waitFor();
    await editor.getByLabel("头像缩放").fill("1.2");
    await page.waitForTimeout(200);
    await editor.scrollIntoViewIfNeeded();
    if (shots) await page.screenshot({ path: path.join(shots, "82-avatar-upload.png") });
    await page.locator(".bot-editor-footer").getByRole("button", { name: "保存" }).click();
    await editor.waitFor({ state: "hidden" });
    savedBot = (await api("/bots")).find((b) => b.id === bot.id);
    assert.equal(savedBot.avatarType, "image");
    const stored = fs.readFileSync(avatarFile);
    assert.equal(stored.readUInt32BE(16), 256);
    assert.equal(stored.readUInt32BE(20), 256);

    await openConv();
    const customImages = page.locator('img.bot-avatar-image[src="' + savedBot.avatarImage + '"]');
    await customImages.first().waitFor();
    assert.ok(await customImages.count() > 0);
    assert.equal(await customImages.first().evaluate((e) => getComputedStyle(e).borderRadius), "50%");
    const selected = await page.locator(".bot-header-pill .bot-header-name").innerText();
    if (selected !== bot.name) {
      await page.locator(".bot-header-pill-chevron").click();
      await page.locator('.bot-header-row[data-bot-id="' + bot.id + '"] .bot-header-select').click();
    }
    console.log("browser bot:", await page.locator(".bot-header-pill").innerText());
    console.log("ok: browser avatar upload and crop");

    const setText = async (value) => {
      await input.fill(value);
      await input.focus();
      await page.evaluate(() => {});
      await page.waitForTimeout(80);
    };
    await page.mouse.move(1400, 100);
    await setText("/");
    await page.locator(".slash-menu").waitFor();
    const top = await page.locator(".slash-main .slash-item").allInnerTexts();
    assert.equal(top.length, 8);
    assert.ok(top.some((t) => t.includes("命令模板")));
    assert.match(top[0], /技能/); assert.match(top[1], /插件/); assert.match(top[2], /MCP/);
    for (const command of ["/image", "/video", "/review", "/compact"]) assert.ok(top.slice(3).some((t) => t.split("\n")[0].includes(command)), command);
    if (shots) await page.screenshot({ path: path.join(shots, "83-slash-menu.png") });

    await page.locator(".slash-main .slash-item").nth(1).hover();
    await page.locator(".slash-submenu").getByText("get_current_time", { exact: true }).waitFor();
    assert.ok(await page.locator(".slash-submenu .disabled").filter({ hasText: "未在此 Bot 启用" }).count() > 0);
    if (shots) await page.screenshot({ path: path.join(shots, "84-slash-submenu.png") });
    await page.mouse.move(1400, 100);

    await input.press("Escape");
    await input.press("Escape");
    assert.equal(await page.locator(".slash-menu").count(), 0);

    await setText("hello/");
    assert.equal(await page.locator(".slash-menu").count(), 0);
    await setText("你好 /");
    await page.locator(".slash-menu").waitFor();
    await input.press("ArrowRight");
    await page.locator(".slash-submenu").waitFor();
    await input.press("ArrowLeft");
    assert.equal(await page.locator(".slash-submenu").count(), 0);
    await input.press("ArrowRight");
    await input.press("Enter");
    assert.equal(await input.inputValue(), "你好 /skill:structured-writing ");
    assert.equal(await page.locator(".slash-menu").count(), 0);
    assert.equal(await page.locator(".slash-chips .slash-chip").count(), 1);
    await page.locator(".slash-chips button").click();
    assert.equal((await input.inputValue()).trim(), "你好");

    await setText("/ecommerce-listing");
    const disabled = page.locator(".slash-main .slash-item.disabled");
    await disabled.waitFor();
    await disabled.dispatchEvent("click");
    assert.equal(await input.inputValue(), "/ecommerce-listing");

    await setText("/image");
    await page.locator(".slash-main .slash-item").filter({ hasText: "/image" }).click();
    assert.equal(await input.inputValue(), "/image ");

    await setText("/explain");
    await page.locator(".slash-main .slash-item").filter({ hasText: "/explain" }).waitFor();
    if (process.env.BLUBBO_TEMPLATE_SCREENSHOTS) {
      fs.mkdirSync(process.env.BLUBBO_TEMPLATE_SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.BLUBBO_TEMPLATE_SCREENSHOTS, "01-template-menu.png") });
    }
    await page.locator(".slash-main .slash-item").filter({ hasText: "/explain" }).first().click();
    assert.equal(await input.inputValue(), "/explain ");
    if (process.env.BLUBBO_TEMPLATE_SCREENSHOTS) {
      await setText("");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "打开设置" }).click();
      await page.getByRole("button", { name: "命令模板", exact: true }).click();
      await page.locator(".command-template").first().waitFor();
      await page.screenshot({ path: path.join(process.env.BLUBBO_TEMPLATE_SCREENSHOTS, "02-template-settings.png") });
      await page.getByRole("button", { name: "关闭设置" }).click();
    }

    await setText("/get_current_time");
    await page.locator(".slash-main .slash-item").filter({ hasText: "get_current_time" }).waitFor();
    await input.press("Enter");
    assert.equal(await input.inputValue(), "/plugin:time-calc.get_current_time ");
    const before = requests.length;
    await input.press("Enter");
    await page.locator(".msg-row.assistant").filter({ hasText: "已完成指定工具调用。" }).last().waitFor({ timeout: 15000 });
    // Wait until the current browser request has reached the dedicated mock.
    for (let i = 0; i < 50; i++) {
      const c = await api("/conversations/" + conv.id);
      if (requests.length > before && c.messages.at(-2)?.content?.startsWith("/plugin:time-calc.get_current_time") &&
          c.messages.length > 0 && !await page.getByRole("button", { name: "停止生成" }).count()) break;
      await page.waitForTimeout(100);
    }
    assert.ok(requests.slice(before).some((r) => r.tool_choice?.function?.name === "plugin__time-calc__get_current_time"));
    assert.ok(await page.locator(".msg-row.user img.bot-avatar-image, .msg-row.assistant img.bot-avatar-image").count() > 0);
    assert.ok(await page.locator(".msg-row.user .slash-chip").count() > 0);

    await setText("/echo_upper");
    const enabledMcp = page.locator(".slash-main .slash-item:not(.disabled)").filter({ hasText: "echo_upper" });
    await enabledMcp.first().click();
    assert.equal(await input.inputValue(), mcpTool.token + " ");
    const beforeMcp = requests.length;
    await input.press("Enter");
    for (let i = 0; i < 100; i++) {
      const c = await api("/conversations/" + conv.id);
      const a = c.messages.at(-1), u = c.messages.at(-2);
      if (a?.role === "assistant" && u?.content?.trim() === mcpTool.token && requests.length >= beforeMcp + 2) break;
      await page.waitForTimeout(100);
    }
    const finalConv = await api("/conversations/" + conv.id);
    assert.ok(JSON.stringify(finalConv.messages.at(-1).toolCalls || []).includes("SLASH TEST"), JSON.stringify(finalConv.messages.slice(-2)));
    console.log("ok: browser slash menu, keyboard navigation, filtering, sending");

    await openConv();
    await openEditor();
    await editor.getByRole("button", { name: "移除图片" }).click();
    assert.equal(await editor.locator(".avatar-editor-top .round-avatar").count(), 1);
    await page.locator(".bot-editor-footer").getByRole("button", { name: "保存" }).click();
    await editor.waitFor({ state: "hidden" });
    assert.equal((await api("/bots")).find((b) => b.id === bot.id).avatarType, "blob");
    assert.deepEqual(errors, []);
    console.log("ok: browser avatar removal");
  }
  console.log("ALL SLASH MENU TESTS PASSED");
} finally {
  if (browser) await browser.close();
  if (conv) await api("/conversations/" + conv.id, "DELETE").catch(() => {});
  if (bot) await api("/bots/" + bot.id, "DELETE").catch(() => {});
  if (mcp) await api("/mcp/" + mcp.id, "DELETE").catch(() => {});
  if (model) await api("/models/" + model.id, "DELETE").catch(() => {});
  mock.closeAllConnections?.();
  mock.close();
}
