import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createUpdater, compareVersions } from "../server/updater.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-update-test-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const screenshots = process.env.BLUBBO_UPDATE_SCREENSHOTS || "";
if (screenshots) fs.mkdirSync(screenshots, { recursive: true });
const current = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const next = current.split(".").map(Number); next[2]++; 
const version = next.join(".");
const content = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(2048, 7)]);
const hash = crypto.createHash("sha256").update(content).digest("hex");
const base = "https://github.com/Aboutsssss/blubbo/releases/download/v" + version + "/";
const name = "Blubbo-Setup-" + version + "-x64.exe";

let server, browser, logs = "";
try {
  let mode = "ok", launched = [], notifications = [], saved = {}, requests = 0, busy = false;
  async function mockFetch(url) {
    requests++;
    if (url.includes("api.github.com")) {
      if (mode === "404") return new Response("", { status: 404 });
      if (mode === "offline") throw new Error("网络不可用");
      return Response.json({
        tag_name: "v" + (mode === "same" ? current : version), draft: false, prerelease: mode === "pre",
        body: "新增功能与问题修复。", assets: [
          { name, size: content.length, digest: "sha256:" + hash, browser_download_url: mode === "evil" ? "https://example.com/evil.exe" : base + name },
          { name: "SHA256SUMS.txt", size: 100, browser_download_url: base + "SHA256SUMS.txt" }
        ]
      });
    }
    if (url === base + "SHA256SUMS.txt") return new Response(hash + "  " + name + "\n");
    if (url === base + name) return new Response(null, { status: 302, headers: { location: mode === "redirect" ? "https://example.com/evil.exe" : "https://release-assets.githubusercontent.com/test" } });
    if (url === "https://release-assets.githubusercontent.com/test") {
      const data = mode === "corrupt" ? Buffer.alloc(content.length, 1) : content;
      if (mode === "busy") busy = true;
      return new Response(data);
    }
    throw new Error("Unexpected URL " + url);
  }
  assert.equal(compareVersions("1.0.10", "1.0.9"), 1);
  assert.equal(compareVersions("v1.0.4", "1.0.4"), 0);
  assert.equal(compareVersions("1.1.0-beta", "1.1.0"), -1);
  const options = {
    currentVersion: current, readSettings: () => saved, writeSettings: (v) => { saved = v; },
    fetchImpl: mockFetch, notify: (n) => notifications.push(n),
    platform: "win32", arch: "x64", downloadDir: path.join(temp, "downloads"),
    launch: async (f) => { launched.push(fs.readFileSync(f)); }, isBusy: () => busy
  };
  let u = createUpdater(options);
  assert.equal((await u.check()).release.version, version);
  await u.check();
  assert.equal(notifications.length, 1);
  u.install(version); await u.waitForInstall();
  assert.equal(u.snapshot().phase, "launched");
  assert.deepEqual(launched[0], content);
  console.log("ok: version detection, single tray notification, verified download and launch");

  for (const bad of ["corrupt", "redirect", "evil", "busy"]) {
    mode = bad; busy = false;
    u = createUpdater(options);
    await u.check();
    u.install(version);
    await assert.rejects(u.waitForInstall());
    assert.equal(u.snapshot().phase, "error");
    assert.equal(launched.length, 1);
  }
  busy = false;
  for (const m of ["same", "pre", "404"]) {
    mode = m; u = createUpdater(options);
    assert.equal((await u.check()).release, null);
  }
  mode = "offline"; u = createUpdater(options);
  await u.check(); assert.ok(u.snapshot().error);
  mode = "ok";
  const before = requests;
  u.setAutoCheck(false); await u.check(); assert.equal(requests, before);
  await u.check({ manual: true }); assert.equal(requests, before + 1);
  const portable = createUpdater({ ...options, portable: true });
  await portable.check({ manual: true });
  assert.equal(portable.snapshot().canInstall, false);
  assert.throws(() => portable.install(version));
  console.log("ok: corrupted files, untrusted URLs, busy turns, disabled checks, portable builds");

  const data = path.join(temp, "data"); fs.mkdirSync(data);
  const preload = path.join(temp, "preload.cjs");
  fs.writeFileSync(preload, "const fs = require(\"fs\");\nconst crypto = require(\"crypto\");\nconst original = globalThis.fetch;\nObject.defineProperty(process, \"platform\", { value: \"win32\" });\nconst content = Buffer.concat([Buffer.from(\"MZ\"), Buffer.alloc(2048, 7)]);\nconst version = process.env.TEST_UPDATE_VERSION;\nconst name = \"Blubbo-Setup-\" + version + \"-x64.exe\";\nconst base = \"https://github.com/Aboutsssss/blubbo/releases/download/v\" + version + \"/\";\nglobalThis.fetch = async function(url, ...rest) {\n  const s = String(url);\n  if (s.startsWith(\"https://api.github.com/repos/Aboutsssss/blubbo/\")) {\n    return Response.json({ tag_name: \"v\" + version, draft: false, prerelease: false, body: \"新增功能与问题修复。\", assets: [{ name, size: content.length, digest: \"sha256:\" + crypto.createHash(\"sha256\").update(content).digest(\"hex\"), browser_download_url: base + name }] });\n  }\n  if (s === base + name) {\n    await new Promise(r => setTimeout(r, 300));\n    return new Response(content);\n  }\n  return original(url, ...rest);\n};\nconst cp = require(\"child_process\");\nconst originalSpawn = cp.spawn;\ncp.spawn = function(file, args, opts) {\n  if (String(file).toLowerCase().includes(\"powershell.exe\")) {\n    const encoded = args[args.indexOf(\"-EncodedCommand\") + 1];\n    fs.writeFileSync(process.env.TEST_UPDATE_LAUNCH, Buffer.from(encoded, \"base64\").toString(\"utf16le\"));\n    return originalSpawn(process.env.TEST_NODE, [\"-e\", \"process.exit(0)\"], opts);\n  }\n  return originalSpawn(file, args, opts);\n};\nrequire(\"module\").syncBuiltinESMExports();\n");
  fs.appendFileSync(preload, "require('os').tmpdir = () => process.env.TEST_UPDATE_TEMP;\nrequire('module').syncBuiltinESMExports();\n");
  const port = await new Promise((r) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
  const marker = path.join(temp, "launched.txt");
  server = spawn(process.execPath, ["--require", preload, "server/index.js"], {
    cwd: root,
    env: { ...process.env, PORT: String(port), BLUBBO_DATA_DIR: data, TEST_UPDATE_VERSION: version, TEST_UPDATE_LAUNCH: marker, TEST_NODE: process.execPath, TEST_UPDATE_TEMP: temp },
    stdio: ["ignore", "pipe", "pipe"]
  });
  server.stdout.on("data", (d) => logs += d); server.stderr.on("data", (d) => logs += d);
  const origin = "http://127.0.0.1:" + port;
  let ready = false;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(origin + "/api/health")).ok) { ready = true; break; } } catch {} await sleep(100); }
  assert.ok(ready, logs);
  async function api(url, method = "GET", body, expected = 200) {
    const r = await fetch(origin + "/api" + url, {
      method, headers: { "Content-Type": "application/json", "X-Blubbo-Update": "1" },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const d = await r.json(); assert.equal(r.status, expected, JSON.stringify(d)); return d;
  }
  const forbidden = await fetch(origin + "/api/updates/install", { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://example.com", "X-Blubbo-Update": "1" }, body: JSON.stringify({ version }) });
  assert.equal(forbidden.status, 403);
  const noHeader = await fetch(origin + "/api/updates/install", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version }) });
  assert.equal(noHeader.status, 403);
  assert.equal((await api("/updates/check", "POST", {})).release.version, version);

  const pw = (await import("playwright-core")).default;
  const executablePath = process.env.CHROME_PATH || ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => fs.existsSync(p));
  browser = await pw.chromium.launch({ executablePath, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(12000);
  const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  if (process.env.BLUBBO_UPDATE_BACKGROUND) {
    await api("/appearance", "PUT", { skin: "forest-campfire", mode: "dark" });
    await api("/appearance/backgrounds", "POST", { data: "data:image/png;base64," + fs.readFileSync(process.env.BLUBBO_UPDATE_BACKGROUND).toString("base64"), name: "background.png" });
  }
  await page.goto(origin);
  const banner = page.getByRole("complementary", { name: "软件更新" });
  await banner.waitFor();
  await banner.getByText("更新说明", { exact: true }).click();
  if (screenshots) { await sleep(400); await page.screenshot({ path: path.join(screenshots, "01-update-banner.png") }); }
  await banner.getByRole("button", { name: "稍后提醒" }).click();
  await banner.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "打开设置" }).click();
  await page.getByRole("button", { name: "关于", exact: true }).click();
  const toggle = page.getByLabel("自动检查更新并发送通知");
  await toggle.uncheck();
  for (let i = 0; i < 30 && (await api("/updates")).autoCheck; i++) await sleep(100);
  assert.equal((await api("/updates")).autoCheck, false);
  await page.getByRole("button", { name: "检查更新", exact: true }).click();
  if (screenshots) { await sleep(400); await page.screenshot({ path: path.join(screenshots, "02-update-settings.png") }); }
  await page.locator(".update-settings").getByRole("button", { name: "下载并安装更新" }).click();
  for (let i = 0; i < 100 && !fs.existsSync(marker); i++) await sleep(100);
  assert.ok(fs.existsSync(marker), JSON.stringify(await api("/updates")));
  assert.ok(fs.readFileSync(marker, "utf8").includes("/S /BLUBBOUPDATE"));
  assert.equal((await api("/updates")).phase, "launched");
  assert.deepEqual(errors, []);
  console.log("ok: update banner, settings toggle, browser installation, request protection");
} catch (e) {
  console.error(e); console.error(logs.slice(-5000)); process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (server) { server.kill(); }
  await sleep(150);
  // Remove only the simulated installer created by this test.
  try {
    const marker = path.join(temp, "launched.txt");
    if (fs.existsSync(marker)) {
      const text = fs.readFileSync(marker, "utf8");
      const m = text.match(/CurrentDirectory = '([^']+)'/);
      if (m && path.dirname(m[1]) === path.join(temp, "blubbo-updates") && path.basename(m[1]).startsWith("update-")) fs.rmSync(m[1], { recursive: true, force: true });
    }
  } catch {}
  fs.rmSync(temp, { recursive: true, force: true });
}
