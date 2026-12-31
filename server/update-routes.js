import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createUpdater } from "./updater.js";
import { readJson, writeJson, ROOT_DIR } from "./store.js";
import { pushNotification } from "./notifications.js";
import { hasActiveTurns } from "./turn-manager.js";

export function registerUpdateRoutes(app) {
  const { version } = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "package.json"), "utf8"));
  const downloadDir = path.join(os.tmpdir(), "blubbo-updates");
  const updater = createUpdater({
    currentVersion: version,
    readSettings: () => readJson("update-settings.json", {}),
    writeSettings: (v) => writeJson("update-settings.json", v),
    notify: pushNotification,
    portable: process.env.BLUBBO_PORTABLE === "1",
    downloadDir,
    isBusy: hasActiveTurns
  });
  let timer = null, initial = null;
  const auto = () => {
    if (updater.snapshot().autoCheck) updater.check().catch(() => {});
  };
  const route = (fn, mutation = false) => async (req, res) => {
    try {
      if (mutation) {
        const origin = req.headers.origin;
        let same = true;
        try { if (origin) same = new URL(origin).host === req.headers.host; } catch { same = false; }
        const site = req.headers["sec-fetch-site"];
        if (!same || (site && site !== "same-origin" && site !== "none") || req.headers["x-blubbo-update"] !== "1") {
          throw Object.assign(new Error("不允许从其他页面执行更新操作"), { status: 403 });
        }
      }
      res.json(await fn(req));
    } catch (e) {
      if (!res.headersSent) res.status(e.status || 500).json({ error: e.message });
    }
  };
  app.get("/api/updates", route(() => updater.snapshot()));
  app.put("/api/updates/settings", route((req) => updater.setAutoCheck(req.body?.autoCheck), true));
  app.post("/api/updates/check", route(async () => {
    try { return await updater.check({ manual: true }); }
    catch { return updater.snapshot(); }
  }, true));
  app.post("/api/updates/install", route((req) => updater.install(String(req.body?.version || "")), true));

  // Remove downloads left by previous updates, keeping recent files in case an installer is still running.
  try {
    for (const name of fs.readdirSync(downloadDir)) {
      if (!/^update-[A-Za-z0-9]+$/.test(name)) continue;
      const p = path.join(downloadDir, name);
      if (Date.now() - fs.statSync(p).mtimeMs > 24 * 3600000) fs.rmSync(p, { recursive: true, force: true });
    }
  } catch {}

  return {
    start() {
      initial = setTimeout(auto, 5000); initial.unref?.();
      timer = setInterval(auto, 6 * 3600000); timer.unref?.();
    },
    stop() { clearTimeout(initial); clearInterval(timer); }
  };
}
