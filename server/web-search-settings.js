import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DATA_DIR, ensureDir } from "./store.js";
import {
  readSearchConfig, validateSearchKey, getProviderSearch, createProviderSearch
} from "./default-plugins/web-search/index.js";

const PROVIDERS = ["brave", "tavily", "exa"];
const FILE = "web-search-settings.json";

function masked(value) {
  const s = String(value || "");
  if (!s) return "";
  if (s.length <= 6) return "••••";
  return s.slice(0, 2) + "••••" + s.slice(-2);
}

export function publicSearchSettings(dir = DATA_DIR) {
  const config = readSearchConfig(dir);
  const keys = {};
  for (const p of PROVIDERS) {
    keys[p] = { configured: Boolean(config.keys[p]), masked: masked(config.keys[p]) };
  }
  return { provider: config.provider, keys };
}

class InputError extends Error {}

export function saveSearchSettings(body, dir = DATA_DIR) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new InputError("无效的网页搜索设置");
  const config = readSearchConfig(dir);
  if (body.provider !== undefined) {
    if (!["auto", "brave", "tavily", "exa", "duckduckgo"].includes(body.provider)) throw new InputError("不支持的搜索服务");
    config.provider = body.provider;
  }
  if (body.keys !== undefined) {
    if (!body.keys || typeof body.keys !== "object" || Array.isArray(body.keys)) throw new InputError("无效的 API Key 设置");
    for (const [p, value] of Object.entries(body.keys)) {
      if (!PROVIDERS.includes(p)) throw new InputError("不支持的搜索服务");
      if (value === null) delete config.keys[p];
      else {
        try { config.keys[p] = validateSearchKey(value); }
        catch (err) { throw new InputError(err.message); }
      }
    }
  }
  ensureDir(dir);
  const file = path.join(dir, FILE);
  const temp = file + "." + crypto.randomBytes(4).toString("hex") + ".tmp";
  try {
    fs.writeFileSync(temp, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.rmSync(temp, { force: true });
  }
  return publicSearchSettings(dir);
}

export function registerWebSearchSettingsRoutes(app) {
  app.get("/api/web-search/settings", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try { res.json(publicSearchSettings()); }
    catch { res.status(500).json({ error: "无法读取网页搜索设置文件，请检查 data/web-search-settings.json" }); }
  });

  app.put("/api/web-search/settings", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try { res.json(saveSearchSettings(req.body)); }
    catch (err) {
      if (err instanceof InputError) res.status(400).json({ error: err.message });
      else res.status(500).json({ error: "无法保存网页搜索设置，请检查 data/web-search-settings.json" });
    }
  });

  app.post("/api/web-search/test", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const provider = req.body?.provider;
    if (!PROVIDERS.includes(provider)) return res.status(400).json({ ok: false, error: "不支持的搜索服务" });
    const controller = new AbortController();
    const onClose = () => { if (!res.writableEnded) controller.abort(); };
    res.on("close", onClose);
    try {
      const key = req.body?.key !== undefined && req.body.key !== ""
        ? validateSearchKey(req.body.key)
        : readSearchConfig(DATA_DIR).keys[provider];
      const result = await getProviderSearch().test(provider, key, { signal: controller.signal });
      if (!res.destroyed) res.json(result);
    } catch (err) {
      if (!res.destroyed) {
        // Provider errors are normalized; validation errors are fixed messages.
        res.json({ ok: false, provider, error: sanitizeError(err, req.body?.key) });
      }
    } finally {
      res.removeListener("close", onClose);
    }
  });
}

function sanitizeError(err, inputKey) {
  let message = String(err?.message || "测试失败");
  let secrets = [];
  try { secrets = Object.values(readSearchConfig(DATA_DIR).keys); } catch {}
  if (typeof inputKey === "string" && inputKey.trim()) secrets.push(inputKey.trim());
  for (const secret of secrets) message = message.split(secret).join("[已隐藏]");
  return message;
}
