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
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".js": "text/javascript", ".ts": "text/plain", ".py": "text/plain", ".html": "text/html", ".htm": "text/html",
  ".xml": "application/xml", ".yaml": "text/yaml", ".yml": "text/yaml", ".log": "text/plain"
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
  return readJson("files.json", []).map(inspectLinkedFile).sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
}

export function registerLinkedFile(target, { conversationId = null, botId = null, change = "created", tool = "" } = {}) {
  const abs = path.resolve(target);
  const st = fs.lstatSync(abs);
  if (!st.isFile() || st.isSymbolicLink()) throw new Error("不是普通文件：" + abs);
  const real = fs.realpathSync(abs);
  const all = readJson("files.json", []);
  const key = (v) => process.platform === "win32" ? path.resolve(v).toLowerCase() : path.resolve(v);
  const name = safeName(path.basename(abs));
  const mime = guessMime(name);
  const now = new Date().toISOString();
  const idx = all.findIndex((f) => f.externalPath && key(f.externalPath) === key(abs) && f.botId === botId && f.conversationId === conversationId);
  let item;
  if (idx >= 0) {
    item = { ...all[idx], realPath: real, size: st.size, updatedAt: now, change: all[idx].change === "created" ? "created" : change, tool };
    all[idx] = item;
  } else {
    item = {
      id: uid("file"), name, storedName: null, externalPath: abs, realPath: real,
      mimeType: mime, kind: kindOf(mime, name), size: st.size, source: "generated",
      conversationId, botId, modelId: null, prompt: "", createdAt: now, updatedAt: now, change, tool
    };
    all.push(item);
  }
  writeJson("files.json", all);
  return item;
}

export function linkedFileChip(f) {
  return { fileId: f.id, name: f.name, path: f.externalPath, size: f.size, kind: f.kind, mimeType: f.mimeType, change: f.change || "created", url: "/api/files/" + f.id + "/content" };
}

export function getFile(id) {
  return listFiles().find((f) => f.id === id) || null;
}

export function fileDiskPath(file) {
  if (file.externalPath) return file.externalPath;
  return path.join(FILES_DIR, file.storedName);
}

export const MISSING_FILE = "文件不存在：原文件可能已被删除、移动或重命名。";

export function inspectLinkedFile(file) {
  if (!file?.externalPath) return file;
  try {
    const st = fs.lstatSync(file.externalPath);
    if (!st.isFile() || st.isSymbolicLink()) throw new Error("not a file");
    const real = fs.realpathSync(file.externalPath);
    const a = process.platform === "win32" ? real.toLowerCase() : real;
    const expected = process.platform === "win32" ? String(file.realPath || real).toLowerCase() : (file.realPath || real);
    if (a !== expected) throw new Error("path changed");
    return { ...file, size: st.size, missing: false };
  } catch {
    return { ...file, missing: true, missingReason: MISSING_FILE };
  }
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
  // Linked library entries refer to the user's own files; removing the entry keeps the file.
  if (!item.externalPath) { try { fs.unlinkSync(fileDiskPath(item)); } catch {} }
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
  if (!f || f.missing) return null;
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

function decodeXml(s) {
  return String(s || "").replace(/&(#x[0-9a-f]+|#\d+|lt|gt|quot|apos|amp);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k === "lt") return "<";
    if (k === "gt") return ">";
    if (k === "quot") return '"';
    if (k === "apos") return "'";
    if (k === "amp") return "&";
    try { return String.fromCodePoint(k.startsWith("#x") ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10)); }
    catch { return m; }
  });
}

function xmlText(s) {
  return decodeXml(String(s || "").replace(/<[^>]+>/g, ""));
}

function attrs(tag) {
  const out = {};
  for (const m of String(tag || "").matchAll(/([\w:]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]] = decodeXml(m[2] ?? m[3] ?? "");
  return out;
}

async function officePreview(buffer, name) {
  const { unzipSync } = await import("./zip-lite.js");
  const z = unzipSync(new Uint8Array(buffer));
  const get = (n) => z[n] ? new TextDecoder().decode(z[n]) : "";
  if (/\.pptx$/i.test(name)) {
    const slides = Object.keys(z).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
      .sort((a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]));
    const text = slides.map((n, i) => {
      const paras = [...get(n).matchAll(/<a:p(?:\s[^>]*)?>([\s\S]*?)<\/a:p>/g)]
        .map((m) => [...m[1].matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g)].map((t) => decodeXml(t[1])).join(""))
        .filter(Boolean);
      return "第 " + (i + 1) + " 页\n" + paras.join("\n");
    }).join("\n\n");
    return { text: text.slice(0, TEXT_LIMIT), truncated: text.length > TEXT_LIMIT, pages: slides.length };
  }

  const shared = [...get("xl/sharedStrings.xml").matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)]
    .map((m) => [...m[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => decodeXml(t[1])).join(""));
  const rels = new Map([...get("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b[^>]*>/g)].map((m) => {
    const a = attrs(m[0]); return [a.Id, a.Target || ""];
  }));
  let truncated = false;
  const sheets = [];
  for (const m of get("xl/workbook.xml").matchAll(/<sheet\b[^>]*>/g)) {
    const a = attrs(m[0]);
    let target = rels.get(a["r:id"]) || "";
    target = target.startsWith("/") ? target.slice(1) : path.posix.normalize(path.posix.join("xl", target));
    const xml = get(target);
    const rows = [];
    for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>|<row\b[^>]*\/>/g)) {
      if (rows.length >= 200) { truncated = true; break; }
      const values = [];
      for (const c of String(row[1] || "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ca = attrs(c[1]);
        const body = c[2] || "";
        const col = String(ca.r || "").match(/^[A-Z]+/i)?.[0].toUpperCase();
        let index = values.length;
        if (col) { index = 0; for (const ch of col) index = index * 26 + ch.charCodeAt(0) - 64; index--; }
        if (index >= 50) { if (body) truncated = true; continue; }
        const v = body.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/);
        const f = body.match(/<f(?:\s[^>]*)?>([\s\S]*?)<\/f>/);
        let value = v ? decodeXml(v[1]) : "";
        if (ca.t === "s" && v) value = shared[Number(value)] ?? "";
        else if (ca.t === "inlineStr") value = [...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => decodeXml(t[1])).join("");
        else if (ca.t === "b" && v) value = value === "1" ? "TRUE" : "FALSE";
        if (f && value === "") value = "=" + decodeXml(f[1]);
        while (values.length < index) values.push("");
        values[index] = value;
      }
      rows.push(values);
    }
    sheets.push({ name: a.name || "Sheet", rows });
    if (sheets.length >= 20) { truncated = true; break; }
  }
  const text = sheets.map((s) => "【" + s.name + "】\n" + s.rows.map((r) => r.join("\t")).join("\n")).join("\n\n");
  return { text: text.slice(0, TEXT_LIMIT), truncated: truncated || text.length > TEXT_LIMIT, sheets };
}

export async function extractText(buffer, mimeType, name) {
  const mime = String(mimeType || guessMime(name)).toLowerCase();
  try {
    if (/\.xlsx$/i.test(name || "") || /\.pptx$/i.test(name || "")) return await officePreview(buffer, name);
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
      const { unzipSync } = await import("./zip-lite.js");
      if (!unzipSync) return { text: "", unsupported: true };
      const files = unzipSync(new Uint8Array(buffer));
      const xml = files["word/document.xml"] ? new TextDecoder().decode(files["word/document.xml"]) : "";
      const text = decodeXml(xml.replace(/<\/w:p>/g, "\n").replace(/<w:tab[^>]*\/>/g, "\t").replace(/<[^>]+>/g, "")).trim();
      return { text: text.slice(0, TEXT_LIMIT), truncated: text.length > TEXT_LIMIT };
    }
  } catch (err) {
    return { text: "", error: err.message };
  }
  return { text: "", unsupported: true };
}
