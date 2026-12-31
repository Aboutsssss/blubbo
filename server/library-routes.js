import { decodeAvatar } from "./avatars.js";

import fs from "node:fs";
import path from "node:path";
import {
  listFiles, getFile, saveFileBuffer, deleteFile, readFileBuffer, parseDataUrl, extractText, fileDiskPath, updateFileMeta
} from "./files.js";
import { generateImage, generateVideo, resolveMediaModel, mediaModelLabel, MEDIA_PRESETS, mediaAttachment, modelTypeOf } from "./media.js";
import { getModels, getBots } from "./store.js";
import { DATA_DIR, readJson, writeJson } from "./store.js";

export function registerLibraryRoutes(app) {
  app.get("/api/files", (req, res) => {
    let files = listFiles();
    const kind = String(req.query.kind || "");
    const source = String(req.query.source || "");
    const q = String(req.query.q || "").trim().toLowerCase();
    if (kind && kind !== "all") files = files.filter((f) => f.kind === kind);
    if (source) files = files.filter((f) => f.source === source);
    if (q) files = files.filter((f) => (f.name + " " + (f.prompt || "")).toLowerCase().includes(q));
    res.json(files);
  });

  app.post("/api/files", (req, res) => {
    const body = req.body || {};
    const parsed = parseDataUrl(body.dataUrl);
    if (!parsed) return res.status(400).json({ error: "缺少文件内容" });
    if (parsed.buffer.length > 80 * 1024 * 1024) return res.status(413).json({ error: "文件过大（上限 80MB）" });
    const item = saveFileBuffer(parsed.buffer, {
      name: body.name || "file",
      mimeType: body.mimeType || parsed.mimeType,
      source: "upload",
      conversationId: body.conversationId || null,
      botId: body.botId || null
    });
    res.status(201).json(item);
  });

  app.get("/api/files/:id", (req, res) => {
    const f = getFile(req.params.id);
    if (!f) return res.status(404).json({ error: "文件不存在" });
    res.json(f);
  });

  app.get("/api/files/:id/content", (req, res) => {
    const r = readFileBuffer(req.params.id);
    if (!r) return res.status(404).json({ error: "文件不存在" });
    res.setHeader("Content-Type", r.file.mimeType || "application/octet-stream");
    res.setHeader("Content-Length", r.buffer.length);
    if (req.query.download) {
      res.setHeader("Content-Disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(r.file.name));
    } else {
      res.setHeader("Content-Disposition", "inline; filename*=UTF-8''" + encodeURIComponent(r.file.name));
    }
    res.send(r.buffer);
  });

  app.get("/api/files/:id/text", async (req, res) => {
    const r = readFileBuffer(req.params.id);
    if (!r) return res.status(404).json({ error: "文件不存在" });
    const ex = await extractText(r.buffer, r.file.mimeType, r.file.name);
    res.json({ name: r.file.name, ...ex });
  });

  app.put("/api/files/:id", (req, res) => {
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ error: "名称不能为空" });
    const updated = updateFileMeta(req.params.id, { name: path.basename(name).slice(0, 120) });
    if (!updated) return res.status(404).json({ error: "文件不存在" });
    res.json(updated);
  });

  app.delete("/api/files/:id", (req, res) => {
    if (!deleteFile(req.params.id)) return res.status(404).json({ error: "文件不存在" });
    res.json({ ok: true });
  });

  app.get("/api/media/presets", (_req, res) => res.json(MEDIA_PRESETS));

  app.post("/api/media/generate", async (req, res) => {
    const body = req.body || {};
    const kind = body.kind === "video" ? "video" : "image";
    const bot = getBots().find((b) => b.id === body.botId) || null;
    const models = getModels();
    const explicit = body.modelId && models.find((m) => m.id === body.modelId && modelTypeOf(m) === kind);
    const model = explicit || resolveMediaModel(kind, bot);
    try {
      if (kind === "image") {
        const files = await generateImage({ prompt: body.prompt, size: body.size, model, meta: { botId: bot?.id || null, conversationId: body.conversationId || null } });
        return res.json({ kind, modelName: mediaModelLabel(model), media: files.map(mediaAttachment), files });
      }
      const file = await generateVideo({ prompt: body.prompt, seconds: body.seconds, model, meta: { botId: bot?.id || null }, pollIntervalMs: 1500 });
      res.json({ kind, modelName: mediaModelLabel(model), media: [mediaAttachment(file)], files: [file] });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });


  // Import user data from an old Blubbo / agent-studio folder (the folder itself or its data/ subfolder).
  app.post("/api/import-folder", (req, res) => {
    try {
      let src = String(req.body?.path || "").trim().replace(/^["']|["']$/g, "");
      if (!src) return res.status(400).json({ error: "请填写旧版本文件夹的路径" });
      src = path.resolve(src);
      const looksLikeData = (d) => fs.existsSync(d) && ["settings.json", "bots.json", "conversations.json", "models.json"].some((n) => fs.existsSync(path.join(d, n)));
      if (!looksLikeData(src) && looksLikeData(path.join(src, "data"))) src = path.join(src, "data");
      if (!looksLikeData(src)) return res.status(400).json({ error: "这个文件夹里没有找到 Blubbo 数据（应包含 data 文件夹或 settings.json 等文件）" });
      const dest = path.resolve(DATA_DIR);
      if (src === dest) return res.status(400).json({ error: "选择的就是当前数据目录，无需导入" });
      if (dest.startsWith(src + path.sep)) return res.status(400).json({ error: "当前数据目录位于所选文件夹内，无法导入" });
      // Keep a copy of the current data before replacing it.
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const backupDir = dest + ".before-import-" + stamp;
      if (fs.existsSync(dest)) fs.cpSync(dest, backupDir, { recursive: true });
      let copied = 0;
      const skip = new Set([".default-plugins-seeded"]);
      for (const name of fs.readdirSync(src)) {
        if (skip.has(name) || name.endsWith(".tmp")) continue;
        const from = path.join(src, name);
        if (backupDir.startsWith(from)) continue;
        fs.rmSync(path.join(dest, name), { recursive: true, force: true });
        fs.cpSync(from, path.join(dest, name), { recursive: true });
        copied++;
      }
      res.json({ ok: true, copied, from: src, backup: backupDir, restartRequired: true });
    } catch (err) {
      res.status(400).json({ error: "导入失败：" + err.message });
    }
  });

  app.get("/api/backup", (_req, res) => {
    const names = ["settings.json", "models.json", "bots.json", "folders.json", "projects.json", "conversations.json", "mcp.json", "memories.json", "tasks.json", "channels.json", "files.json"];
    const bundle = { app: "blubbo", version: 3, exportedAt: new Date().toISOString(), data: {} };
    for (const n of names) {
      const p = path.join(DATA_DIR, n);
      if (fs.existsSync(p)) bundle.data[n] = JSON.parse(fs.readFileSync(p, "utf8"));
    }
    const skillsDir = path.join(DATA_DIR, "skills");
    bundle.skills = {};
    if (fs.existsSync(skillsDir)) {
      for (const d of fs.readdirSync(skillsDir)) {
        const f = path.join(skillsDir, d, "SKILL.md");
        if (fs.existsSync(f)) bundle.skills[d] = fs.readFileSync(f, "utf8");
      }
    }
    bundle.avatars = {};
    const avatarDir = path.join(DATA_DIR, "avatars");
    if (fs.existsSync(avatarDir)) {
      for (const name of fs.readdirSync(avatarDir)) {
        if (/^[a-zA-Z0-9_-]+\.png$/.test(name)) bundle.avatars[name] = "data:image/png;base64," + fs.readFileSync(path.join(avatarDir, name)).toString("base64");
      }
    }
    bundle.files = [];
    for (const f of listFiles()) {
      const r = readFileBuffer(f.id);
      if (r && r.buffer.length <= 15 * 1024 * 1024) bundle.files.push({ meta: f, base64: r.buffer.toString("base64") });
    }
    res.setHeader("Content-Disposition", "attachment; filename=agent-studio-backup.json");
    res.json(bundle);
  });

  app.post("/api/backup", (req, res) => {
    const bundle = req.body || {};
    if (!["agent-studio","blubbo"].includes(bundle.app) || !bundle.data) return res.status(400).json({ error: "不是有效的 Blubbo 备份文件" });
    const restoredAvatars = [];
    if (bundle.avatars && typeof bundle.avatars === "object" && !Array.isArray(bundle.avatars)) {
      try {
        for (const [name, data] of Object.entries(bundle.avatars)) {
          if (!/^[a-zA-Z0-9_-]+\.png$/.test(name)) throw new Error("备份中的头像文件名无效");
          restoredAvatars.push([name, decodeAvatar(data)]);
        }
      } catch (e) { return res.status(400).json({ error: e.message }); }
    }
    if (bundle.avatars && typeof bundle.avatars === "object") {
      const dir = path.join(DATA_DIR, "avatars");
      fs.mkdirSync(dir, { recursive: true });
      for (const [name, buf] of restoredAvatars) fs.writeFileSync(path.join(dir, name), buf);
    }
    const allowed = new Set(["settings.json", "models.json", "bots.json", "folders.json", "projects.json", "conversations.json", "mcp.json", "memories.json", "tasks.json", "channels.json"]);
    let restored = 0;
    for (const [n, v] of Object.entries(bundle.data)) {
      if (!allowed.has(n)) continue;
      writeJson(n, v);
      restored++;
    }
    if (bundle.skills && typeof bundle.skills === "object") {
      for (const [d, content] of Object.entries(bundle.skills)) {
        if (!/^[\w.-]+$/.test(d) || typeof content !== "string") continue;
        const dir = path.join(DATA_DIR, "skills", d);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "SKILL.md"), content);
      }
    }
    if (Array.isArray(bundle.files)) {
      const existing = new Set(listFiles().map((f) => f.id));
      const index = readJson("files.json", []);
      fs.mkdirSync(path.join(DATA_DIR, "files"), { recursive: true });
      for (const item of bundle.files) {
        if (!item?.meta?.id || existing.has(item.meta.id) || typeof item.base64 !== "string") continue;
        const storedName = path.basename(item.meta.storedName || item.meta.id);
        fs.writeFileSync(path.join(DATA_DIR, "files", storedName), Buffer.from(item.base64, "base64"));
        index.push({ ...item.meta, storedName });
      }
      writeJson("files.json", index);
    }
    res.json({ ok: true, restored });
  });
}
