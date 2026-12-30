import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-pet-builder-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); }); });

const children = [];
let browser = null;
let logs = "";
async function start(cwd, env) {
  const port = await freePort();
  const child = spawn(process.execPath, [env.script], { cwd, env: { ...process.env, ...env.vars, PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (d) => logs += d);
  child.stderr.on("data", (d) => logs += d);
  children.push(child);
  return { child, port, origin: "http://127.0.0.1:" + port };
}
async function waitUp(url) {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url)).ok) return; } catch {} await sleep(100); }
  throw new Error("server did not start " + url + "\n" + logs.slice(-2000));
}

try {
  const mock = await start(root, { script: path.join(root, "dev", "mock-openai-server.js"), vars: { MOCK_PORT: "0" } });
  // mock uses MOCK_PORT; if it ignores 0, detect from output
  await sleep(500);
  const m = logs.match(/(\d{4,5})/g);
  const mockPort = mock.port;
  // The mock listens on MOCK_PORT || 8799. Start it explicitly on a free port instead.
  mock.child.kill();
  const mp = await freePort();
  const mockChild = spawn(process.execPath, [path.join(root, "dev", "mock-openai-server.js")], { cwd: root, env: { ...process.env, MOCK_PORT: String(mp) }, stdio: ["ignore", "pipe", "pipe"] });
  children.push(mockChild);
  await waitUp("http://127.0.0.1:" + mp + "/v1/last-request").catch(() => {});

  const app = path.join(tmp, "app");
  fs.mkdirSync(app);
  for (const dir of ["server", "public"]) fs.cpSync(path.join(root, dir), path.join(app, dir), { recursive: true });
  fs.copyFileSync(path.join(root, "package.json"), path.join(app, "package.json"));
  fs.symlinkSync(path.join(root, "node_modules"), path.join(app, "node_modules"), "junction");
  const dataDir = path.join(app, "data");
  fs.mkdirSync(dataDir);
  const now = new Date().toISOString();
  fs.writeFileSync(path.join(dataDir, "models.json"), JSON.stringify([
    { id: "mock-chat", displayName: "Mock Chat", providerType: "openai", providerName: "Mock", baseUrl: "http://127.0.0.1:" + mp + "/v1", apiKey: "", modelName: "mock", capabilities: { text: true, vision: true, tools: true }, createdAt: now },
    { id: "mock-image", displayName: "Mock Image", providerType: "openai", providerName: "Mock", baseUrl: "http://127.0.0.1:" + mp + "/v1", apiKey: "", modelName: "mock-image-1", modelType: "image", capabilities: { text: false, vision: false, tools: false }, createdAt: now }
  ]));
  fs.writeFileSync(path.join(dataDir, "bots.json"), JSON.stringify([{ id: "bot_general", name: "Blubbo", avatar: "🤖", systemPrompt: "助手", defaultModelId: "mock-chat", enabledSkillIds: [], enabledMcpIds: [], enabledPluginIds: [], maxSteps: 8, createdAt: now, updatedAt: now }]));
  fs.writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify({ theme: "light", defaultBotId: "bot_general", primaryBotId: "bot_general", petBubbleFrequency: "off" }));

  const srv = await start(app, { script: "server/index.js", vars: {} });
  await waitUp(srv.origin + "/api/health");
  const origin = srv.origin;
  const api = async (url, method = "GET", body) => {
    const r = await fetch(origin + "/api" + url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    return { status: r.status, data: d };
  };

  let list = (await api("/pets")).data;
  assert.equal(list.pets.length, 1);
  assert.equal(list.pets[0].id, "blubbo-girl");
  assert.equal(list.pets[0].builtin, true);
  assert.ok(list.pets[0].states.length >= 9, "builtin pet should have the 9 Codex states");
  assert.ok(list.pets[0].states.some((s) => s.id === "hood-down"), "builtin pet keeps hood actions");
  assert.equal(list.imageModel.configured, true);
  console.log("ok: builtin sprite pet listed");

  // Codex-format import: pet.json without states + spritesheet.png
  const sheet = fs.readFileSync(path.join(root, "client", "public", "pet", "builtin", "spritesheet.png"));
  const { zipSync } = await import(pathToFileURL(path.join(root, "server", "zip-lite.js")).href);
  const zip = zipSync({
    "codex-cat/pet.json": JSON.stringify({ id: "codex-cat", displayName: "Codex Cat", description: "imported", spritesheetPath: "spritesheet.png" }),
    "codex-cat/spritesheet.png": sheet
  });
  const imported = await api("/pets/import", "POST", { data: Buffer.from(zip).toString("base64") });
  assert.equal(imported.status, 200, JSON.stringify(imported.data));
  assert.equal(imported.data.sourceFormat, "codex");
  assert.ok(imported.data.states >= 9);
  const codexId = imported.data.id;
  console.log("ok: Codex-format pet folder imported");

  const exported = await fetch(origin + "/api/pets/" + encodeURIComponent(codexId) + "/export");
  assert.equal(exported.status, 200);
  const { unzipSync } = await import(pathToFileURL(path.join(root, "server", "zip-lite.js")).href);
  const files = unzipSync(Buffer.from(await exported.arrayBuffer()));
  assert.ok(Object.keys(files).some((n) => n.endsWith("pet.json")));
  assert.ok(Object.keys(files).some((n) => /spritesheet\.(png|webp)$/.test(n)));
  console.log("ok: pet exported as folder zip");

  assert.equal((await api("/pets/select", "POST", { id: codexId })).status, 200);
  assert.equal((await api("/pets/selected")).data.pet.id, codexId);
  assert.equal((await api("/pets/" + encodeURIComponent(codexId), "DELETE")).status, 200);
  assert.equal((await api("/pets/selected")).data.pet.id, "blubbo-girl");
  assert.equal((await api("/pets/blubbo-girl", "DELETE")).status, 400);
  console.log("ok: select, delete and fallback to builtin");

  // Create flow through chat with mock models
  const created = await api("/pets/create-chat", "POST");
  assert.equal(created.status, 201);
  const convId = created.data.conversation.id;
  assert.equal(created.data.conversation.isPetBuilder, true);
  const chat = async (content) => {
    const r = await fetch(origin + "/api/conversations/" + convId + "/messages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content }) });
    return r.text();
  };
  await chat("帮我创建一个桌宠：戴兜帽的女孩");
  let conv = (await api("/conversations/" + convId)).data;
  let last = conv.messages[conv.messages.length - 1];
  const names = last.toolCalls.map((t) => t.fullName || t.name);
  for (const n of ["analyse_character", "generate_pet_strip", "process_pet", "save_pet"]) assert.ok(names.includes(n), "missing tool " + n + " in " + names.join(","));
  assert.ok(last.toolCalls.every((t) => !t.isError), JSON.stringify(last.toolCalls.map((t) => t.result)).slice(0, 800));
  const saved = last.toolCalls.find((t) => (t.fullName || t.name) === "save_pet").result;
  assert.equal(saved.petCard.stage, "saved");
  assert.ok(saved.petCard.states.length >= 9);
  const gif = await fetch(origin + saved.petCard.states[0].previewUrl);
  assert.equal(gif.status, 200);
  assert.equal(Buffer.from(await gif.arrayBuffer()).subarray(0, 3).toString(), "GIF");
  list = (await api("/pets")).data;
  assert.ok(list.pets.some((p) => p.id === saved.petId));
  const petDir = path.join(dataDir, "pets", saved.petId);
  assert.ok(fs.existsSync(path.join(petDir, "pet.json")) && fs.existsSync(path.join(petDir, "spritesheet.png")));
  const meta = JSON.parse(fs.readFileSync(path.join(petDir, "pet.json"), "utf8"));
  assert.equal(meta.cellWidth, 192);
  assert.equal(meta.cellHeight, 208);
  const idle = meta.states.find((s) => s.id === "idle");
  assert.equal(idle.frames, 6);
  console.log("ok: create flow analyse -> generate -> process -> save");

  // UI
  let pw = null;
  for (const c of [pathToFileURL(path.join(root, "node_modules", "playwright-core", "index.js")).href, "playwright-core"]) {
    try { const mod = await import(c); pw = mod.default || mod; if (pw.chromium) break; } catch {}
  }
  assert.ok(pw?.chromium, "playwright-core required");
  browser = await pw.chromium.launch({ executablePath: fs.existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(origin);
  const sprite = page.locator("canvas.desktop-pet-sprite");
  await sprite.waitFor();
  await page.waitForTimeout(500);
  const f1 = await sprite.getAttribute("data-frame");
  await page.waitForTimeout(700);
  const f2 = await sprite.getAttribute("data-frame");
  assert.notEqual(f1, f2, "idle animation should advance frames");
  await sprite.hover({ force: true });
  await page.waitForTimeout(200);
  assert.equal(await sprite.getAttribute("data-state"), "waving");
  await page.mouse.move(500, 300);
  await sprite.click({ force: true });
  await page.getByRole("dialog", { name: "桌宠聊天" }).waitFor();
  await page.getByRole("button", { name: "关闭桌宠对话" }).click();
  console.log("ok: sprite pet animates, waves on hover, left click opens chat");

  // No image model
  const models = JSON.parse(fs.readFileSync(path.join(dataDir, "models.json"), "utf8")).filter((m) => m.id !== "mock-image");
  fs.writeFileSync(path.join(dataDir, "models.json"), JSON.stringify(models));
  const created2 = await api("/pets/create-chat", "POST");
  const r2 = await fetch(origin + "/api/conversations/" + created2.data.conversation.id + "/messages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: "创建一个桌宠" }) });
  await r2.text();
  const conv2 = (await api("/conversations/" + created2.data.conversation.id)).data;
  const last2 = conv2.messages[conv2.messages.length - 1];
  const analysed = last2.toolCalls.find((t) => (t.fullName || t.name) === "analyse_character");
  assert.equal(analysed.result.imageModel.configured, false);
  assert.match(last2.content, /没有配置生图模型/);
  assert.match(last2.content, /模型/);
  const direct = await api("/pets/create-chat", "POST");
  void direct;
  assert.deepEqual(errors, []);
  console.log("ok: missing image model is reported clearly");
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
