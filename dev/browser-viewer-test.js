import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

const pageHtml = fs.readFileSync(path.join(__dirname, "fixtures", "browser-test.html"));
const site = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(pageHtml);
});
await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
const siteUrl = "http://127.0.0.1:" + site.address().port + "/";

async function loadPlaywright() {
  for (const c of ["playwright-core"]) {
    try { return await import(c); } catch {}
  }
  return null;
}

let bot;
let browser;
try {
  bot = await api("/bots", "POST", { name: "浏览器预览测试", browserEnabled: true, browserHeadless: true });
  assert.equal(bot.browserHeadless, true);
  const idle = await api("/bots/" + bot.id + "/browser");
  assert.equal(idle.running, false);
  const empty = await fetch(base + "/bots/" + bot.id + "/browser/frame");
  assert.equal(empty.status, 204);

  const opened = await api("/bots/" + bot.id + "/browser/open", "POST", { url: siteUrl });
  assert.equal(opened.running, true);
  assert.match(opened.url, /^http:\/\/127\.0\.0\.1:/);
  assert.equal(opened.headless, true);

  const frame = await fetch(base + "/bots/" + bot.id + "/browser/frame");
  assert.equal(frame.status, 200);
  assert.match(frame.headers.get("content-type") || "", /image\/jpeg/);
  const bytes = Buffer.from(await frame.arrayBuffer());
  assert.ok(bytes.length > 1000, "frame should contain an image");

  const stream = await fetch(base + "/bots/" + bot.id + "/browser/stream");
  assert.match(stream.headers.get("content-type") || "", /text\/event-stream/);
  const reader = stream.body.getReader();
  let buf = "";
  const deadline = Date.now() + 8000;
  while (!buf.includes("event: frame") && Date.now() < deadline) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += Buffer.from(value).toString("utf8");
  }
  await reader.cancel();
  assert.ok(buf.includes("event: frame"), "screencast should send a frame");
  console.log("ok: preview frame and screencast");

  const blocked = await api("/bots/" + bot.id + "/browser/input", "POST", { action: "click", x: 0.2, y: 0.2 }, 400);
  assert.match(blocked.error, /接管/);

  await api("/bots/" + bot.id + "/browser/input", "POST", { action: "control", user: true });
  const controlled = await api("/bots/" + bot.id + "/browser");
  assert.equal(controlled.userControl, true);

  // Click the name field, type, then click the greet button by coordinates discovered from the page is hard.
  // Use keyboard after focusing via a click near the input. The fixture input is near the top-left.
  await api("/bots/" + bot.id + "/browser/input", "POST", { action: "click", x: 0.12, y: 0.16 });
  await api("/bots/" + bot.id + "/browser/input", "POST", { action: "type", text: "Viewer" });
  await api("/bots/" + bot.id + "/browser/input", "POST", { action: "scroll", dx: 0, dy: 40 });
  await api("/bots/" + bot.id + "/browser/input", "POST", { action: "reload" });
  await api("/bots/" + bot.id + "/browser/input", "POST", { action: "goto", url: siteUrl });
  await api("/bots/" + bot.id + "/browser/input", "POST", { action: "control", user: false });
  assert.equal((await api("/bots/" + bot.id + "/browser")).userControl, false);
  console.log("ok: viewer input, takeover, and hand back");

  const pw = await loadPlaywright();
  if (!pw) throw new Error("Playwright is required");
  browser = await pw.chromium.launch({ executablePath: fs.existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  const errors = [];
  page.on("pageerror", (e) => { errors.push(e.message); console.log("PAGEERROR", e.message, e.stack); });
  await page.goto(origin + "/", { waitUntil: "networkidle" });
  await page.addStyleTag({ content: ".desktop-pet{display:none!important}" });

  const scroll = page.locator(".sidebar-scroll");
  await scroll.waitFor();
  const metrics = await page.evaluate(() => {
    const s = document.querySelector(".sidebar-scroll");
    const bots = document.querySelector(".bots-list");
    const conv = document.querySelector(".conversations-scroll");
    return {
      botsOverflow: getComputedStyle(bots).overflowY,
      botsMax: getComputedStyle(bots).maxHeight,
      convOverflow: getComputedStyle(conv).overflowY,
      canScroll: s.scrollHeight > s.clientHeight + 20
    };
  });
  assert.equal(metrics.botsOverflow, "visible");
  assert.equal(metrics.botsMax, "none");
  assert.equal(metrics.convOverflow, "visible");
  assert.equal(metrics.canScroll, true);
  await scroll.evaluate((el) => { el.scrollTop = 280; });
  await page.waitForTimeout(200);
  if (shots) await page.screenshot({ path: path.join(shots, "100-sidebar-scroll.png") });
  await scroll.evaluate((el) => { el.scrollTop = 0; });
  console.log("ok: sidebar uses one scroll area");

  await page.locator(".account-row").click();
  await page.getByRole("menuitem", { name: "设置" }).click();
  const modal = page.locator(".settings-modal");
  await modal.waitFor();
  await modal.getByRole("button", { name: "本地浏览器" }).click();
  await modal.getByLabel("选择浏览器").waitFor();
  if (shots) await page.screenshot({ path: path.join(shots, "101-settings-modal.png") });
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "hidden" });
  assert.equal(await page.locator(".welcome-box, .messages-container").count() > 0, true);
  console.log("ok: settings modal opens and closes");

  await page.locator(".bot-header-pill-chevron").click();
  const row = page.locator('.bot-header-row[data-bot-id="' + bot.id + '"]');
  await row.locator(".bot-header-select").click();
  await page.waitForTimeout(300);
  await page.locator(".bot-header-pill-main").click();
  const panel = page.locator(".bot-side-panel");
  await panel.waitFor().catch(async (e) => {
    await page.screenshot({ path: "/tmp/panel-fail.png" });
    console.log("debug", await page.evaluate(() => ({
      pill: document.querySelector(".bot-header-pill-main")?.outerHTML?.slice(0,200),
      expanded: document.querySelector(".bot-header-pill-main")?.getAttribute("aria-expanded"),
      panel: document.querySelectorAll(".bot-side-panel").length,
      menu: document.querySelectorAll(".bot-header-row").length,
      modal: document.querySelectorAll(".settings-modal").length
    })));
    throw e;
  });
  const preview = panel.locator(".bsp-browser-preview");
  await preview.scrollIntoViewIfNeeded();
  await preview.locator("img").first().waitFor();
  if (shots) await page.screenshot({ path: path.join(shots, "102-browser-card-preview.png") });
  await preview.click();
  const viewer = page.locator(".browser-viewer");
  await viewer.waitFor();
  await viewer.locator(".browser-viewer-stage img").waitFor({ timeout: 10000 });
  await viewer.getByRole("button", { name: "接管" }).click();
  await viewer.getByRole("button", { name: "交给 Bot" }).waitFor();
  if (shots) await page.screenshot({ path: path.join(shots, "103-browser-viewer.png") });
  await viewer.getByRole("button", { name: "关闭浏览器窗口" }).click();
  await viewer.waitFor({ state: "hidden" });
  console.log("ok: browser preview card and in-app viewer");

  if (shots) {
    await page.locator(".bsp-avatar-btn").click().catch(() => {});
  }
  assert.deepEqual(errors, []);
  console.log("ALL BROWSER VIEWER TESTS PASSED");
} finally {
  if (browser) await browser.close();
  if (bot) await api("/bots/" + bot.id + "/browser/close", "POST").catch(() => {});
  if (bot) await fetch(base + "/bots/" + bot.id, { method: "DELETE" }).catch(() => {});
  site.close();
}
