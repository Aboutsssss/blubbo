import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { DATA_DIR, ensureDir, readJson, writeJson, uid } from "./store.js";

const require = createRequire(import.meta.url);
export const FILES_DIR = path.join(DATA_DIR, "files");

const MIME_BY_EXT = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".bmp": "image/bmp",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".m4v": "video/mp4",
  ".mp3": "audio/mpeg", ".wav": "audio/wav",
  ".pdf": "application/pdf", ".txt": "text/plain", ".md": "text/markdown", ".csv": "text/csv", ".json": "application/json",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
};

export function guessMime(name, fallback = "application/octet-stream") {
  return MIME_BY_EXT[path.extname(String(name || "")).toLowerCase()] || fallback;
}

export function kindOf(mime, name = "") {
  const m = String(mime || "").toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  if (m.startsWith("text/") || /pdf|json|word|officedocument|csv|markdown|xml/.test(m) || /\.(md|txt|csv|json|pdf|docx)$/i.test(name)) return "document";
  return "other";
}

function safeName(name) {
  const base = path.basename(String(name || "file")).replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim();
  return (base || "file").slice(0, 120);
}

export function listFiles() {
  return readJson("files.json", []).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

export function getFile(id) {
  return listFiles().find((f) => f.id === id) || null;
}

export function fileDiskPath(file) {
  return path.join(FILES_DIR, file.storedName);
}

export function saveFileBuffer(buffer, { name, mimeType, source = "upload", conversationId = null, botId = null, modelId = null, prompt = "" }) {
  ensureDir(FILES_DIR);
  const id = uid("file");
  const clean = safeName(name);
  const mime = mimeType || guessMime(clean);
  const storedName = id + "_" + clean;
  fs.writeFileSync(path.join(FILES_DIR, storedName), buffer);
  const item = {
    id,
    name: clean,
    storedName,
    mimeType: mime,
    kind: kindOf(mime, clean),
    size: buffer.length,
    source,
    conversationId,
    botId,
    modelId,
    prompt: String(prompt || "").slice(0, 500),
    createdAt: new Date().toISOString()
  };
  const all = readJson("files.json", []);
  all.push(item);
  writeJson("files.json", all);
  return item;
}

export function deleteFile(id) {
  const all = readJson("files.json", []);
  const item = all.find((f) => f.id === id);
  if (!item) return false;
  try { fs.unlinkSync(fileDiskPath(item)); } catch {}
  writeJson("files.json", all.filter((f) => f.id !== id));
  return true;
}

export function updateFileMeta(id, changes) {
  const all = readJson("files.json", []);
  const idx = all.findIndex((f) => f.id === id);
  if (idx < 0) return null;
  all[idx] = { ...all[idx], ...changes };
  writeJson("files.json", all);
  return all[idx];
}

export function readFileBuffer(id) {
  const f = getFile(id);
  if (!f) return null;
  const p = fileDiskPath(f);
  if (!fs.existsSync(p)) return null;
  return { file: f, buffer: fs.readFileSync(p) };
}

export function fileToDataUrl(id) {
  const r = readFileBuffer(id);
  if (!r) return null;
  return "data:" + r.file.mimeType + ";base64," + r.buffer.toString("base64");
}

export function parseDataUrl(dataUrl) {
  const m = String(dataUrl || "").match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
  if (!m) return null;
  const mimeType = m[1] || "application/octet-stream";
  const buffer = m[2] ? Buffer.from(m[3], "base64") : Buffer.from(decodeURIComponent(m[3]), "utf8");
  return { mimeType, buffer };
}

const TEXT_LIMIT = 40000;

export async function extractText(buffer, mimeType, name) {
  const mime = String(mimeType || guessMime(name)).toLowerCase();
  try {
    if (mime === "application/pdf" || /\.pdf$/i.test(name || "")) {
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), disableWorker: true, isEvalSupported: false, useSystemFonts: true }).promise;
      let text = "";
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const content = await page.getTextContent();
        text += content.items.map((it) => it.str || "").join(" ") + "\n";
      }
      text = text.trim();
      return { text: text.slice(0, TEXT_LIMIT), truncated: text.length > TEXT_LIMIT, pages: doc.numPages };
    }
    if (mime.startsWith("text/") || /json|xml|csv|markdown|javascript/.test(mime) || /\.(txt|md|csv|json|xml|log|ya?ml|js|ts|py|html?)$/i.test(name || "")) {
      const text = buffer.toString("utf8");
      return { text: text.slice(0, TEXT_LIMIT), truncated: text.length > TEXT_LIMIT };
    }
    if (/\.docx$/i.test(name || "") || /wordprocessingml/.test(mime)) {
      // Minimal DOCX extraction: read word/document.xml from the zip.
      const { unzipSync } = await import("fflate").catch(() => ({}));
      if (!unzipSync) return { text: "", unsupported: true };
      const files = unzipSync(new Uint8Array(buffer));
      const xml = files["word/document.xml"] ? new TextDecoder().decode(files["word/document.xml"]) : "";
      const text = xml.replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, "").trim();
      return { text: text.slice(0, TEXT_LIMIT), truncated: text.length > TEXT_LIMIT };
    }
  } catch (err) {
    return { text: "", error: err.message };
  }
  return { text: "", unsupported: true };
}
