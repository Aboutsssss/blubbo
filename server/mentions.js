import fs from "node:fs";
import path from "node:path";
import { getConversations } from "./store.js";
import { getProjects } from "./projects.js";
import { botLibraryFiles } from "./bot-library.js";
import { snapshotTree } from "./generated-files.js";
import { guessMime, kindOf, getFile, fileDiskPath, extractText, saveFileBuffer } from "./files.js";
import { checkFileAccess, checkSensitivePath } from "./sandbox.js";

function fuzzyScore(query, target) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return 1;
  const t = String(target || "").toLowerCase();
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800 - t.length;
  const idx = t.indexOf(q);
  if (idx >= 0) return 600 - idx * 2 - t.length * 0.1;
  let qi = 0, score = 300, prev = -1;
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] === q[qi]) {
      if (prev >= 0 && i === prev + 1) score += 15;
      prev = i; qi++;
    }
  }
  return qi === q.length ? score - t.length * 0.2 : 0;
}

export async function searchMentionFiles({ conversationId, botId, projectId, query = "", limit = 30 }) {
  let workspace = "";
  if (conversationId) {
    const conv = getConversations().find((c) => c.id === conversationId);
    if (conv?.workspacePath) workspace = conv.workspacePath;
    if (!botId && conv?.botId) botId = conv.botId;
    if (!projectId && conv?.projectId) projectId = conv.projectId;
  }
  if (!workspace && projectId) {
    const proj = getProjects().find((p) => p.id === projectId);
    if (proj?.folderPath) workspace = proj.folderPath;
  }

  const seen = new Set();
  const candidates = [];
  const norm = (p) => process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p);

  if (workspace && fs.existsSync(workspace)) {
    const snap = await snapshotTree(workspace, { maxEntries: 1500, maxDepth: 8, maxMs: 700 });
    for (const [full, info] of snap.files) {
      if (checkSensitivePath(full)) continue;
      seen.add(norm(full));
      const relPath = path.relative(workspace, full);
      const name = path.basename(full);
      const mimeType = guessMime(name);
      candidates.push({
        id: "ws:" + relPath, source: "workspace", name, relPath, path: full,
        size: info.size, mimeType, fileKind: kindOf(mimeType, name)
      });
    }
  }

  if (botId) {
    const lib = botLibraryFiles(botId);
    const libList = Array.isArray(lib) ? lib : (lib?.files || []);
    for (const f of libList) {
      if (f.missing) continue;
      const disk = f.externalPath || null;
      if (disk) {
        if (checkSensitivePath(disk)) continue;
        const key = norm(disk);
        if (seen.has(key)) continue;
        seen.add(key);
      }
      candidates.push({
        id: "lib:" + f.id, source: "library", fileId: f.id, name: f.name,
        relPath: "资料库 / " + f.name, path: disk || "", size: f.size || 0,
        mimeType: f.mimeType || guessMime(f.name), fileKind: f.kind || kindOf(f.mimeType, f.name)
      });
    }
  }

  const scored = candidates
    .map((item) => ({ item, score: Math.max(fuzzyScore(query, item.name) * 1.2, fuzzyScore(query, item.relPath)) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.item.relPath.localeCompare(b.item.relPath))
    .slice(0, limit)
    .map((x) => x.item);

  return { workspace, items: scored };
}

export async function resolveMentions(mentions, { conv, bot, botId }) {
  botId = botId || bot?.id;
  if (!Array.isArray(mentions) || !mentions.length) return { images: [], attachments: [] };
  const images = [], attachments = [];
  const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
  const MAX_DOC_BYTES = 30 * 1024 * 1024;

  for (const m of mentions.slice(0, 8)) {
    try {
      let diskPath = "", name = String(m.name || ""), mimeType = "", existingFileId = m.fileId || null;
      if (m.source === "library" && m.fileId) {
        const f = getFile(m.fileId);
        if (!f || f.missing) continue;
        diskPath = fileDiskPath(f);
        name = f.name;
        mimeType = f.mimeType || guessMime(name);
      } else if (m.path) {
        const target = path.resolve(m.path);
        const guard = checkFileAccess(target, conv, "读取");
        if (!guard.ok) continue;
        if (!fs.existsSync(target) || !fs.statSync(target).isFile()) continue;
        diskPath = target;
        name = name || path.basename(target);
        mimeType = guessMime(name);
      } else continue;

      const st = fs.statSync(diskPath);
      const kind = kindOf(mimeType, name);
      if (kind === "image") {
        if (st.size > MAX_IMAGE_BYTES) continue;
        const buf = fs.readFileSync(diskPath);
        images.push({ name, mimeType, dataUrl: "data:" + mimeType + ";base64," + buf.toString("base64"), fileId: existingFileId || undefined });
      } else {
        if (st.size > MAX_DOC_BYTES) {
          attachments.push({
            fileId: existingFileId || ("mention_" + name), name, mimeType, kind,
            url: existingFileId ? "/api/files/" + existingFileId + "/content" : "",
            extracted: "", extractNote: "文件过大，未自动提取文本", mentioned: true
          });
          continue;
        }
        const buf = fs.readFileSync(diskPath);
        const ex = await extractText(buf, mimeType, name);
        const saved = existingFileId ? { id: existingFileId } : saveFileBuffer(buf, {
          name, mimeType, source: "mention", conversationId: conv?.id || null, botId: botId || null
        });
        attachments.push({
          fileId: saved.id, name, mimeType, kind,
          url: "/api/files/" + saved.id + "/content",
          extracted: ex.text || "",
          extractNote: ex.error ? "提取失败：" + ex.error : ex.unsupported ? "无法提取文本" : ex.truncated ? "已提取前部分内容" : "",
          mentioned: true
        });
      }
    } catch {}
  }
  return { images, attachments };
}

export function registerMentionRoutes(app) {
  app.get("/api/mentions/files", async (req, res) => {
    try {
      res.json(await searchMentionFiles({
        conversationId: req.query.conversationId ? String(req.query.conversationId) : "",
        botId: req.query.botId ? String(req.query.botId) : "",
        projectId: req.query.projectId ? String(req.query.projectId) : "",
        query: req.query.q ? String(req.query.q) : ""
      }));
    } catch (err) { res.status(500).json({ error: err.message }); }
  });
}
