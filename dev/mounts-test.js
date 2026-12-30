import assert from "node:assert/strict";
import fs from "node:fs";

const origin = "http://127.0.0.1:8795";
const base = origin + "/api";

async function api(url, method = "GET", body) {
  const r = await fetch(base + url, {
    method, headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await r.json().catch(() => ({}));
  assert.ok(r.ok, url + " " + r.status + " " + JSON.stringify(data));
  return data;
}

async function loadPlaywright() {
  for (const c of ["playwright-core"]) {
    try { return await import(c); } catch {}
  }
  throw new Error("Playwright is required");
}

const skills = await api("/skills");
assert.ok(skills.length, "need a skill");
const bot = await api("/bots", "POST", { name: "挂载测试", enabledSkillIds: [], enabledPluginIds: [], enabledMcpIds: [] });
const pw = await loadPlaywright();
const browser = await (pw.chromium || pw.default.chromium).launch({
  executablePath: fs.existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined,
  args: ["--no-sandbox"]
});
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(origin + "/", { waitUntil: "networkidle" });
  await page.addStyleTag({ content: ".desktop-pet{display:none!important}" });
  await page.locator(".bot-header-pill-chevron").click();
  await page.locator('.bot-header-row[data-bot-id="' + bot.id + '"] .bot-header-select').click();
  await page.waitForTimeout(300);
  await page.locator(".bot-header-pill-main").click();
  const panel = page.locator(".bot-side-panel");
  await panel.waitFor();
  const mounts = panel.locator('[data-section="mounts"]');
  await mounts.scrollIntoViewIfNeeded();
  assert.equal(await mounts.locator(".bot-mount-group").count(), 3);
  const skillSwitch = mounts.getByRole("switch", { name: "启用技能 " + skills[0].name });
  await skillSwitch.click();
  await page.waitForTimeout(400);
  let saved = (await api("/bots")).find((b) => b.id === bot.id);
  assert.ok(saved.enabledSkillIds.includes(skills[0].id), "panel toggle should autosave skill");
  console.log("ok: bot panel mounts autosave");

  const input = page.getByRole("textbox", { name: "发送消息" });
  await input.click();
  await input.fill("/");
  await page.locator(".slash-menu").waitFor();
  await page.locator(".slash-main .slash-item", { hasText: "技能" }).first().hover();
  await page.waitForTimeout(400);
  const disabled = page.locator(".slash-submenu .slash-item.disabled").first();
  if (await page.locator(".slash-enable").count()) {
    const before = (await api("/bots")).find((b) => b.id === bot.id);
    await page.locator(".slash-enable").first().click({ force: true });
    await page.waitForTimeout(500);
    const after = (await api("/bots")).find((b) => b.id === bot.id);
    const grew = (after.enabledSkillIds || []).length + (after.enabledPluginIds || []).length + (after.enabledMcpIds || []).length
      > (before.enabledSkillIds || []).length + (before.enabledPluginIds || []).length + (before.enabledMcpIds || []).length;
    assert.ok(grew, "slash enable should mount an item");
    console.log("ok: slash enable mounts item");
  } else {
    console.log("note: no disabled slash item with enable button");
  }

  await page.locator(".account-row").click();
  await page.getByRole("menuitem", { name: "设置" }).click();
  const modal = page.locator(".settings-modal");
  await modal.waitFor();
  await modal.getByRole("button", { name: "智能体", exact: true }).click();
  await modal.locator("button.btn-primary", { hasText: "新建智能体" }).first().click();
  await page.waitForTimeout(300);
  assert.equal(await modal.locator("form.bot-editor-form").count(), 1);
  assert.equal(await modal.locator(".bot-form-mounts .bot-mount-group").count(), 3);
  const save = modal.locator(".bot-editor-footer").getByRole("button", { name: "保存" });
  const box = await save.boundingBox();
  const modalBox = await modal.boundingBox();
  assert.ok(box && box.y + box.height <= modalBox.y + modalBox.height + 1, "save should be visible");
  await modal.getByPlaceholder("例如：视觉质检助手").fill("滚动保存");
  await page.waitForTimeout(200);
  assert.match(await modal.locator(".bot-editor-dirty").innerText(), /未保存/);
  const scrollable = await page.locator(".settings-content").evaluate((el) => el.scrollHeight > el.clientHeight + 20);
  assert.equal(scrollable, true);
  await page.locator(".settings-content").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  const box2 = await save.boundingBox();
  assert.ok(box2 && box2.y + box2.height <= modalBox.y + modalBox.height + 1, "save stays visible after scroll");
  console.log("ok: bots editor mounts, scroll, sticky save");
  assert.deepEqual(errors, []);
  console.log("ALL MOUNTS TESTS PASSED");
} finally {
  await browser.close();
  await fetch(base + "/bots/" + bot.id, { method: "DELETE" }).catch(() => {});
}
