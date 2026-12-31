import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-appearance-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const children = [];
let browser = null;
let logs = "";

async function sse(origin, convId, content) {
  const r = await fetch(origin + "/api/conversations/" + convId + "/messages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content }) });
  return r.text();
}

try {
  const mp = await freePort();
  const mock = spawn(process.execPath, [path.join(root, "dev", "mock-openai-server.js")], { cwd: root, env: { ...process.env, MOCK_PORT: String(mp) }, stdio: ["ignore", "pipe", "pipe"] });
  children.push(mock);
  const app = path.join(tmp, "app");
  fs.mkdirSync(app);
  for (const dir of ["server", "public"]) fs.cpSync(path.join(root, dir), path.join(app, dir), { recursive: true });
  fs.copyFileSync(path.join(root, "package.json"), path.join(app, "package.json"));
  fs.symlinkSync(path.join(root, "node_modules"), path.join(app, "node_modules"), "junction");
  const dataDir = path.join(app, "data");
  fs.mkdirSync(dataDir);
  const now = new Date().toISOString();
  fs.writeFileSync(path.join(dataDir, "models.json"), JSON.stringify([{ id: "mock-chat", displayName: "Mock Chat", providerType: "openai", providerName: "Mock", baseUrl: "http://127.0.0.1:" + mp + "/v1", apiKey: "", modelName: "mock", capabilities: { text: true, vision: true, tools: true }, createdAt: now }]));
  fs.writeFileSync(path.join(dataDir, "bots.json"), JSON.stringify([{ id: "bot_general", name: "Blubbo", avatar: "🤖", systemPrompt: "助手", defaultModelId: "mock-chat", enabledSkillIds: [], enabledMcpIds: [], enabledPluginIds: [], maxSteps: 8, createdAt: now, updatedAt: now }]));
  fs.writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify({ theme: "light", defaultBotId: "bot_general", primaryBotId: "bot_general" }));
  const port = await freePort();
  const srv = spawn(process.execPath, ["server/index.js"], { cwd: app, env: { ...process.env, PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] });
  srv.stdout.on("data", (d) => logs += d); srv.stderr.on("data", (d) => logs += d);
  children.push(srv);
  const origin = "http://127.0.0.1:" + port;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(origin + "/api/health")).ok) break; } catch {} await sleep(100); }
  const api = async (url, method = "GET", body) => {
    const r = await fetch(origin + "/api" + url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, data: await r.json().catch(() => ({})), res: r };
  };

  let a = (await api("/appearance")).data;
  assert.equal(a.appearance.skin, "default");
  assert.deepEqual(a.skins.filter((s) => s.builtin).map((s) => s.id), ["default", "classic", "mono", "slate", "warm", "lavender", "forest-campfire"]);
  const lavender = a.skins.find((s) => s.id === "lavender");
  assert.equal(lavender.name, "淡紫 Interface");
  assert.equal(lavender.light.accent, "#5756b1");
  assert.equal(lavender.light.background, "#f5f7fb");
  assert.ok(lavender.dark && lavender.dark.background !== lavender.light.background);
  assert.ok(lavender.customCSS.includes("lavender"));
  assert.ok(Buffer.byteLength(lavender.customCSS) <= 32768);
  assert.equal(a.skins.find((s) => s.id === "default").customCSS, "");
  const appliedLavender = (await api("/appearance", "PUT", { skin: "淡紫" })).data.appearance;
  assert.equal(appliedLavender.skin, "lavender");
  assert.equal(appliedLavender.accent, "");
  await api("/appearance/reset", "POST");
  assert.equal(a.backgrounds.length, 6);
  for (const b of a.backgrounds) assert.ok(fs.existsSync(path.join(root, "client", "public", "backgrounds", b.file)), "missing " + b.file);
  console.log("ok: defaults, 6 built-in skins including lavender, 6 backgrounds");

  const saved = await api("/appearance", "PUT", { accent: "#db2777", mode: "auto", density: "compact", fontSize: 125, uiMode: "simple", background: { type: "builtin", id: "forest", blur: 4, overlay: 60, scope: "app" } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const disk = JSON.parse(fs.readFileSync(path.join(dataDir, "appearance.json"), "utf8"));
  assert.equal(disk.accent, "#db2777");
  assert.equal(disk.mode, "auto");
  assert.equal(disk.density, "compact");
  assert.equal(disk.fontSize, 125);
  assert.equal(disk.uiMode, "simple");
  assert.equal(disk.background.id, "forest");
  assert.equal(disk.background.overlay, 60);
  a = (await api("/appearance")).data;
  assert.equal(a.appearance.background.scope, "app");
  assert.equal((await api("/appearance", "PUT", { accent: "red; background:url(x)" })).status, 400);
  console.log("ok: appearance settings persist to data/appearance.json");

  // upload custom background
  const png = fs.readFileSync(path.join(root, "client", "public", "pet", "blubbo-pet.png")).toString("base64");
  const up = await api("/appearance/backgrounds", "POST", { data: "data:image/png;base64," + png, name: "mine.png" });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  assert.equal(up.data.appearance.background.type, "custom");
  assert.equal((await fetch(origin + "/api/appearance/backgrounds/" + up.data.file)).status, 200);
  console.log("ok: custom background upload");

  // skin import JSON + YAML, sanitization
  const imp = await api("/skins", "POST", { filename: "ocean.json", text: JSON.stringify({ name: "Ocean", description: "json", light: { accent: "#0369a1", background: "#f0f9ff" }, customCSS: "@import url(\"https://evil.example/a.css\");\n.x{background:url(javascript:alert(1))}\n@import \"local.css\";" }) });
  assert.equal(imp.status, 200, JSON.stringify(imp.data));
  assert.ok(!/evil\.example/.test(imp.data.skin.customCSS), imp.data.skin.customCSS);
  assert.ok(!/javascript:/i.test(imp.data.skin.customCSS));
  assert.ok(/local\.css/.test(imp.data.skin.customCSS), "relative import kept");
  const yaml = "name: hermes-copy\ndescription: yaml\ncolors:\n  ui_accent: \"#FF1493\"\n  status_bar_bg: \"#1a1030\"\n  banner_text: \"#FFF8DC\"\ncustomCSS: |\n  .composer-box { border-radius: 20px; }\n";
  const imp2 = await api("/skins", "POST", { filename: "hermes-copy.yaml", text: yaml });
  assert.equal(imp2.status, 200, JSON.stringify(imp2.data));
  assert.equal(imp2.data.skin.dark.accent, "#FF1493");
  assert.match(imp2.data.skin.customCSS, /border-radius: 20px/);
  const big = await api("/skins", "POST", { skin: { name: "big", customCSS: "a{}".padEnd(40000, " ") + ".bad{}" } });
  assert.ok(Buffer.byteLength(big.data.skin.customCSS) <= 32768);
  assert.ok(fs.existsSync(path.join(dataDir, "skins", "ocean.json")));
  console.log("ok: skin import (JSON/YAML, Hermes colors), customCSS sanitized and capped");

  const ex = await fetch(origin + "/api/skins/ocean/export");
  assert.equal(ex.status, 200);
  const exText = await ex.text();
  assert.match(exText, /name: Ocean/);
  const exj = await (await fetch(origin + "/api/skins/hermes-copy/export?format=json")).json();
  assert.equal(exj.name, "hermes-copy");
  console.log("ok: skin export yaml/json");

  assert.equal((await api("/appearance", "PUT", { skin: "Ocean" })).data.appearance.skin, "ocean");
  assert.equal((await api("/appearance", "PUT", { skin: "经典" })).data.appearance.skin, "classic");
  assert.equal((await api("/skins/classic", "DELETE")).status, 400);
  assert.equal((await api("/skins/ocean", "DELETE")).status, 200);
  assert.equal((await api("/appearance")).data.appearance.skin, "classic");
  await api("/appearance", "PUT", { skin: "hermes-copy" });
  assert.equal((await api("/skins/hermes-copy", "DELETE")).status, 200);
  assert.equal((await api("/appearance")).data.appearance.skin, "default");
  console.log("ok: apply by name, delete falls back to default, built-ins protected");

  // bot tools
  const conv = (await api("/conversations", "POST", { botId: "bot_general" })).data;
  const convId = conv.id || conv.conversation?.id;
  await sse(origin, convId, "外观测试：把界面改成经典深色");
  let cur = (await api("/appearance")).data.appearance;
  assert.equal(cur.skin, "classic");
  assert.equal(cur.mode, "dark");
  await sse(origin, convId, "外观测试 创建皮肤");
  cur = (await api("/appearance")).data.appearance;
  const created = (await api("/skins")).data.skins.find((s) => s.name === "海洋");
  assert.ok(created, "create_skin should save skin");
  assert.equal(cur.skin, created.id);
  console.log("ok: set_appearance and create_skin tools");

  const before = (await api("/appearance")).data.appearance.skin;
  assert.equal((await api("/conversations/" + convId, "PUT", { permissionMode: "ask" })).status, 200);
  const resp = await fetch(origin + "/api/conversations/" + convId + "/messages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: "外观测试：把界面改成经典深色" }) });
  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let approvalId = null;
  while (!approvalId) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const m = /event: approval_request\ndata: (\{[^\n]*\})/.exec(buf);
    if (m) approvalId = JSON.parse(m[1]).id;
  }
  assert.ok(approvalId, "approval_request should be sent in ask mode: " + buf.slice(0, 500));
  assert.equal((await api("/appearance")).data.appearance.skin, before, "ask mode must wait for approval");
  await api("/approvals/" + approvalId, "POST", { decision: "deny" });
  while (true) { const { done } = await reader.read(); if (done) break; }
  assert.equal((await api("/appearance")).data.appearance.skin, before, "denied appearance change must not apply");
  console.log("ok: ask mode gates appearance writes behind approval");

  // UI
  let pw = null;
  for (const c of [pathToFileURL(path.join(root, "node_modules", "playwright-core", "index.js")).href, "playwright-core"]) {
    try { const mod = await import(c); pw = mod.default || mod; if (pw.chromium) break; } catch {}
  }
  assert.ok(pw?.chromium, "playwright-core required");
  browser = await pw.chromium.launch({ executablePath: fs.existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined, args: ["--no-sandbox"] });
  await api("/appearance/reset", "POST");
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(origin);
  await page.waitForTimeout(800);
  const ta = page.locator("textarea").first();
  await ta.click();
  await ta.fill("/skin");
  await page.locator(".skin-command-menu").waitFor();
  assert.ok((await page.locator(".skin-command-item").count()) >= 5);
  await ta.press("Enter");
  await page.waitForTimeout(500);
  await ta.fill("/skin 暖阳");
  await page.locator(".skin-command-menu").waitFor();
  await ta.press("Enter");
  await page.waitForTimeout(600);
  assert.equal((await api("/appearance")).data.appearance.skin, "warm");
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute("data-skin")), "warm");
  assert.equal(await ta.inputValue(), "");
  console.log("ok: /skin lists and switches skins");

  await page.locator(".hero-title, .main-area").first().click({ position: { x: 300, y: 200 } });
  await page.keyboard.press("Shift+X");
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute("data-theme")), "dark");
  await ta.click();
  await ta.fill("X");
  await page.keyboard.press("Shift+X");
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute("data-theme")), "dark", "Shift+X ignored while typing");
  await ta.fill("");
  console.log("ok: Shift+X toggles theme except while typing");

  await page.reload();
  const early = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
  assert.equal(early, "dark", "cached theme applied before app load");

  await page.getByRole("button", { name: "打开设置" }).click();
  await page.getByRole("button", { name: "外观", exact: true }).click();
  await page.locator(".appearance-settings").waitFor();
  await page.getByRole("radio", { name: "蓝", exact: true }).click();
  await page.waitForTimeout(400);
  assert.equal((await api("/appearance")).data.appearance.accent, "#2563eb");
  await page.getByRole("radio", { name: "简洁", exact: true }).click();
  await page.waitForTimeout(400);
  assert.equal(await page.locator('[data-nav="mcp"]').isVisible(), false);
  await page.getByRole("radio", { name: "跟随皮肤", exact: true }).click();
  await page.locator(".ap-skin-card[data-skin-id='lavender']").getByRole("button", { name: "应用", exact: true }).click();
  await page.waitForTimeout(400);
  for (const mode of ["light", "dark"]) {
    await page.evaluate(async (mode) => {
      await fetch("/api/appearance", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode }) });
      window.dispatchEvent(new Event("blubbo-appearance-changed"));
    }, mode);
    await page.waitForTimeout(400);
    const actual = await page.evaluate(() => ({
      skin: document.documentElement.getAttribute("data-skin"),
      theme: document.documentElement.getAttribute("data-theme"),
      accent: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim(),
      css: Boolean(document.getElementById("blubbo-skin-css"))
    }));
    assert.deepEqual(actual, { skin: "lavender", theme: mode, accent: mode === "light" ? "#5756b1" : "#aaa5f0", css: true });
  }
  console.log("ok: lavender skin applies in light and dark with its indigo accent");

  await page.getByRole("button", { name: "恢复默认外观" }).click();
  await page.waitForTimeout(500);
  const reset = (await api("/appearance")).data.appearance;
  assert.equal(await page.evaluate(() => Boolean(document.getElementById("blubbo-skin-css"))), false);
  assert.equal(reset.skin, "default");
  assert.equal(reset.accent, "");
  assert.equal(reset.uiMode, "advanced");
  assert.deepEqual(errors, []);
  console.log("ok: settings UI accent, simple mode, reset; reload keeps theme without flash");
} catch (err) {
  console.error(err);
  console.error(logs.slice(-3000));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  for (const c of children) { if (c.exitCode === null) c.kill(); }
  await sleep(300);
  fs.rmSync(tmp, { recursive: true, force: true });
}
