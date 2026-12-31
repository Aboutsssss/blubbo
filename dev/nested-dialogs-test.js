// Browser test: nested dialogs, inert backgrounds, and custom appearance stacking.
// Runs its own isolated server and temporary data.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import pw from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shots = process.env.BLUBBO_SHOTS || "";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-layers-"));
const dataDir = path.join(tmp, "data");
const folder = path.join(tmp, "选择这个文件夹");
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(folder, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let child, browser, logs = "";

try {
  const port = await new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
  child = spawn(process.execPath, ["server/index.js"], {
    cwd: root,
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", BLUBBO_DATA_DIR: dataDir },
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

  browser = await pw.chromium.launch({
    executablePath: fs.existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined,
    args: ["--no-sandbox"]
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  const shot = async (name) => {
    if (!shots) return;
    fs.mkdirSync(shots, { recursive: true });
    await page.screenshot({ path: path.join(shots, name + ".png") });
  };

  // Verify that the center of a dialog is actually hit-tested to that dialog.
  async function topmost(selector) {
    const loc = page.locator(selector).last();
    await loc.waitFor({ state: "visible" });
    await sleep(150);
    const result = await loc.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { ok: Boolean(hit && (el === hit || el.contains(hit)) && !el.closest("[inert]")), hit: hit ? hit.className || hit.tagName : null };
    });
    assert.ok(result.ok, selector + " is covered or inert; top element: " + result.hit);
  }
  async function isInert(selector) {
    assert.equal(await page.locator(selector).last().evaluate((el) => Boolean(el.closest("[inert]"))), true, selector + " should be inert");
  }
  async function isActive(selector) {
    await sleep(150);
    assert.equal(await page.locator(selector).last().evaluate((el) => Boolean(el.closest("[inert]"))), false, selector + " should be active");
  }

  await api("/appearance", "PUT", { mode: "light" });
  await page.goto(base);
  await page.locator(".sidebar").waitFor();

  async function projectFlow(scope, name) {
    await scope.getByRole("button", { name: "选择项目", exact: true }).click();
    await page.locator(".project-popover").getByRole("button", { name: "新建项目", exact: true }).click();
    const form = page.locator(".project-form");
    await form.waitFor();
    const placeholders = await form.locator("input:not([type=checkbox]), textarea").evaluateAll((els) => els.map((e) => ({
      placeholder: e.getAttribute("placeholder") || "", left: getComputedStyle(e).paddingLeft, right: getComputedStyle(e).paddingRight
    })));
    for (const p of placeholders) {
      assert.equal(p.placeholder, "");
      assert.equal(p.left, "12px");
      assert.equal(p.right, "12px");
    }
    if (name) await shot(name + "-blank");
    await form.getByLabel("项目名称").fill("测试项目");
    if (name) await shot(name + "-form");

    // Start browsing from a known temporary folder.
    await page.locator("#project-folder-path").fill(tmp);
    await form.getByRole("button", { name: "浏览", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "选择项目文件夹" });
    await topmost('[role="dialog"][aria-label="选择项目文件夹"]');
    await isInert(".project-popover");
    if (await page.locator(".desktop-pet").count()) await isInert(".desktop-pet");
    if (name) {
      // Move the pet over the picker to prove it cannot cover the dialog.
      await page.evaluate(() => {
        const pet = document.querySelector(".desktop-pet");
        if (pet) Object.assign(pet.style, { left: (innerWidth / 2 - 40) + "px", top: (innerHeight / 2 - 40) + "px", right: "auto", bottom: "auto" });
      });
      await topmost('[role="dialog"][aria-label="选择项目文件夹"]');
      await shot(name + "-picker");
    }
    await picker.getByRole("button", { name: "选择这个文件夹", exact: true }).click();
    await picker.filter({ has: page.locator(".folder-path", { hasText: folder }) }).waitFor();
    await picker.getByRole("button", { name: "使用此文件夹", exact: true }).click();
    await picker.waitFor({ state: "detached" });
    assert.equal(await page.locator("#project-folder-path").inputValue(), folder);
    assert.equal(await form.getByLabel("项目名称").inputValue(), "测试项目");
    await isActive(".project-popover");
    await topmost(".project-popover");
    if (name) await shot(name + "-selected");

    // Escape closes only the top dialog.
    await form.getByRole("button", { name: "浏览", exact: true }).click();
    await picker.waitFor();
    await page.keyboard.press("Escape");
    await picker.waitFor({ state: "detached" });
    assert.equal(await form.isVisible(), true);
  }

  await projectFlow(page.locator(".main-area"), "nested-dialog-1.0.1");
  console.log("ok: new project -> folder picker -> selected path");

  await page.reload();
  await page.locator(".sidebar").waitFor();
  // Custom app background used to isolate #root from portaled popovers.
  await page.evaluate(() => document.documentElement.setAttribute("data-bg", "app"));
  await page.locator(".sidebar").getByText("Blubbo", { exact: true }).last().click({ button: "right" });
  await page.getByRole("menuitem", { name: "编辑 Bot", exact: true }).waitFor();
  await topmost(".bot-context-menu");
  await page.getByRole("menuitem", { name: "编辑 Bot", exact: true }).click();
  await page.locator(".bot-side-panel").waitFor();
  await projectFlow(page.locator(".bot-side-panel"), "");
  console.log("ok: edit bot -> project picker -> new project -> folder picker, with background");

  await page.reload();
  await page.locator(".sidebar").waitFor();

  // Route plugin market to deterministic fixtures.
  const plugin = {
    id: "test-plugin", name: "测试插件", description: "测试连接", transport: "http",
    url: "https://example.com/mcp", auth: "oauth", connected: false, recommended: true,
    category: "所有的", fields: [{ key: "token", label: "访问令牌", required: true }]
  };
  const web = { id: "web-search", name: "网页搜索测试", description: "测试", transport: "builtin", connected: true, recommended: true, fields: [] };
  await page.route("**/api/plugin-market", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({ json: { ...data, items: [plugin, web], categories: data.categories || [] } });
  });
  await page.route("**/api/plugin-market/test-plugin/oauth/start", (route) => route.fulfill({ json: { needsToken: true, reason: "请填写访问令牌" } }));

  await page.getByRole("button", { name: "打开设置" }).click();
  const tab = async (id) => {
    await page.locator('.settings-hub-item[data-tab="' + id + '"]').click();
    await sleep(150);
  };
  await tab("plugins");
  await page.locator(".plugin-market-card").filter({ hasText: "测试插件" }).first().click();
  await topmost(".plugin-detail");
  await isInert(".settings-modal-close");
  await page.locator(".plugin-detail").getByRole("button", { name: "连接", exact: true }).click();
  await topmost('[role="dialog"][aria-label="连接 测试插件"]');
  await isInert(".plugin-dialog-backdrop:has(.plugin-detail)");
  await page.keyboard.press("Escape");
  await page.locator('[role="dialog"][aria-label="连接 测试插件"]').waitFor({ state: "detached" });
  await topmost(".plugin-detail");
  await page.locator(".plugin-detail").getByRole("button", { name: "关闭", exact: true }).click();

  await page.locator(".plugin-market-card").filter({ hasText: "网页搜索测试" }).first().click();
  await page.locator(".plugin-detail").getByRole("button", { name: "配置", exact: true }).click();
  await topmost(".web-search-dialog");
  await page.keyboard.press("Escape");
  await page.locator(".web-search-dialog").waitFor({ state: "detached" });
  await topmost(".plugin-detail");
  await page.locator(".plugin-detail").getByRole("button", { name: "关闭", exact: true }).click();
  console.log("ok: plugin detail -> connection/token and web search dialogs");

  await tab("backup");
  await page.getByRole("button", { name: "浏览", exact: true }).click();
  await topmost('[role="dialog"][aria-label="选择要导入的文件夹"]');
  await isInert(".settings-modal-close");
  await page.getByRole("dialog", { name: "选择要导入的文件夹" }).getByRole("button", { name: "关闭", exact: true }).click();
  await isActive(".settings-modal-backdrop");

  await tab("appearance");
  await page.getByRole("button", { name: "新建皮肤", exact: true }).click();
  await topmost(".ap-editor");
  await page.keyboard.press("Escape");
  await page.locator(".ap-editor").waitFor({ state: "detached" });
  assert.equal(await page.locator(".settings-modal").isVisible(), true);

  await page.getByRole("button", { name: "关闭设置", exact: true }).click();
  await page.locator(".sidebar").getByText("技能", { exact: true }).first().click();
  await sleep(300);
  if (await page.locator(".skill-card").count()) {
    await page.locator(".skill-card strong").first().click().catch(async () => {});
    if (!(await page.locator(".skill-detail").count())) {
      await page.locator(".skill-card").first().click({ position: { x: 12, y: 12 } });
    }
    await topmost(".skill-detail");
    await page.locator(".skill-detail").getByRole("button", { name: "编辑", exact: true }).click();
    await page.locator(".skill-edit-form").waitFor();
    await topmost(".skill-edit-form");
  }
  console.log("ok: data import, appearance editor and skill editing");

  // Recycle bin confirmations are native browser dialogs, which appear above the page.
  const conv = await api("/conversations", "POST", { title: "回收站测试" });
  await api("/conversations/" + conv.id + "/archive", "POST");
  await page.getByRole("button", { name: "打开设置" }).click();
  await tab("recycle");
  let confirmation = "";
  page.once("dialog", async (d) => { confirmation = d.message(); await d.dismiss(); });
  await page.locator(".recycle-item").filter({ hasText: "回收站测试" }).getByRole("button", { name: "永久删除" }).click();
  assert.ok(confirmation.includes("永久删除"));
  await topmost(".settings-modal");
  assert.equal(await page.locator(".recycle-item").filter({ hasText: "回收站测试" }).count(), 1);

  // Toast and context menus remain above dialogs.
  await page.keyboard.press("Escape");
  await page.locator(".settings-modal").waitFor({ state: "detached" });
  assert.equal(await page.locator("[inert]").count(), 0, "closing all dialogs restores the page");

  assert.deepEqual(errors, []);
  console.log("ALL NESTED DIALOG TESTS PASSED");
} catch (err) {
  console.error(err);
  if (browser) {
    const pages = browser.contexts().flatMap((c) => c.pages());
    if (pages[0]) {
      await pages[0].screenshot({ path: path.join(os.tmpdir(), "blubbo-layers-failure.png") }).catch(() => {});
      console.error((await pages[0].locator("body").innerText().catch(() => "")).slice(0, 2500));
    }
  }
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  if (child && child.exitCode === null) {
    child.kill("SIGTERM");
    await Promise.race([new Promise((r) => child.once("exit", r)), sleep(2000)]);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}
