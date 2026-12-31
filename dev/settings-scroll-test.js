// Browser test: every settings page has one right-pane scroll container that reaches the modal bottom,
// and scrolling to the end reveals the last element.
import pw from "playwright-core";
const { chromium } = pw;
const BASE = process.env.STUDIO_URL || "http://127.0.0.1:8795";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const cases = [
  { width: 1024, height: 736 }, { width: 1024, height: 700 }, { width: 1280, height: 720 }, { width: 800, height: 600 },
  { width: 819, height: 589, label: "zoom125" }, { width: 683, height: 491, label: "zoom150" },
  { width: 1024, height: 736, font: 1.5 }, { width: 800, height: 600, font: 1.5 }
];
let failures = 0;
for (const c of cases) {
  const page = await browser.newPage({ viewport: { width: c.width, height: c.height } });
  await page.goto(BASE);
  await page.locator(".sidebar").waitFor();
  if (c.font) await page.evaluate((z) => { document.documentElement.style.zoom = String(z); }, c.font);
  await page.getByRole("button", { name: "打开设置" }).click();
  await page.locator(".settings-modal").waitFor();
  const tabs = await page.locator(".settings-hub-item").evaluateAll((els) => els.map((e) => e.dataset.tab));
  for (const tab of tabs) {
    await page.locator('.settings-hub-item[data-tab="' + tab + '"]').click();
    await page.waitForTimeout(200);
    const result = await page.evaluate(() => {
      const content = document.querySelector(".settings-hub-content");
      const scrollers = [content, ...content.querySelectorAll("*")].filter((el) => {
        const cs = getComputedStyle(el);
        return /(auto|scroll)/.test(cs.overflowY) && el.clientHeight > 40;
      });
      const active = scrollers.filter((el) => el.scrollHeight > el.clientHeight + 1);
      const scroller = active[0] || scrollers[0];
      if (!scroller) return { ok: false, reason: "no scroll container" };
      scroller.scrollTop = scroller.scrollHeight;
      const modal = document.querySelector(".settings-modal").getBoundingClientRect();
      const sr = scroller.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(scroller).paddingBottom) || 0;
      const kids = [...scroller.children].filter((el) => el.getBoundingClientRect().height > 0);
      const last = kids[kids.length - 1];
      const lr = last?.getBoundingClientRect();
      const atEnd = Math.abs(scroller.scrollTop - (scroller.scrollHeight - scroller.clientHeight)) < 2;
      const visible = lr ? lr.bottom <= sr.bottom - pad + 3 && lr.bottom <= modal.bottom + 2 : false;
      const reachesBottom = Math.abs(sr.bottom - modal.bottom) < 4;
      return { ok: Boolean(scroller && atEnd && visible && reachesBottom && active.length <= 1), active: active.map((el) => el.className), visible, reachesBottom, atEnd };
    });
    // wheel scroll check on models
    if (!result.ok) {
      failures++;
      console.log("FAIL", JSON.stringify({ ...c, tab, ...result }));
    }
  }
  await page.close();
}
await browser.close();
if (failures) {
  console.error("settings scroll failures:", failures);
  process.exit(1);
}
console.log("settings scroll tests passed");
