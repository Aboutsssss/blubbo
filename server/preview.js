import fs from "node:fs";
import express from "express";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { getConversations, DATA_DIR } from "./store.js";
import { getProjects } from "./projects.js";
import { getFile, fileDiskPath, guessMime, extractText } from "./files.js";
import { checkSensitivePath } from "./sandbox.js";

const require = createRequire(import.meta.url);
const MAX_FILE = 25 * 1024 * 1024;
const TEXT = new Set([".txt",".csv",".tsv",".json",".jsonl",".js",".mjs",".cjs",".jsx",".ts",".tsx",".py",".css",".scss",".xml",".yaml",".yml",".log",".sh",".ps1",".go",".rs",".java",".c",".cpp",".h",".sql",".toml",".ini",".vue"]);
const IMAGES = new Set([".png",".jpg",".jpeg",".gif",".webp",".svg",".bmp",".ico",".avif"]);
const SKIP = new Set(["node_modules",".git",".svn",".hg","__pycache__",".venv","venv",".next",".cache"]);
function fail(message, status = 400) { return Object.assign(new Error(message), { status }); }
function inside(root, target) {
  const norm = (p) => process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p);
  const rel = path.relative(norm(root), norm(target));
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
}
const relPath = (root, p) => path.relative(root, p).split(path.sep).join("/");
function mime(name) {
  const ext = path.extname(name).toLowerCase();
  return ({ ".mjs":"text/javascript", ".cjs":"text/javascript", ".woff":"font/woff", ".woff2":"font/woff2", ".ttf":"font/ttf", ".otf":"font/otf", ".ico":"image/x-icon", ".avif":"image/avif" })[ext] || guessMime(name);
}
export function previewKind(name) {
  const e = path.extname(name).toLowerCase();
  if (e === ".html" || e === ".htm") return "html";
  if (e === ".md" || e === ".markdown") return "markdown";
  if (e === ".docx") return "docx";
  if (e === ".xlsx") return "xlsx";
  if (e === ".pptx") return "pptx";
  if (e === ".pdf") return "pdf";
  if (IMAGES.has(e)) return "image";
  if (TEXT.has(e) || [".env.example",".env.sample",".env.template"].includes(path.basename(name))) return "text";
  return "unsupported";
}
function sensitive(full) {
  const name = path.basename(full);
  if (/^\.env(?:\..+)?$/i.test(name) && !/^\.env\.(example|sample|template)$/i.test(name)) return true;
  if (/^(id_rsa|id_ed25519|credentials\.json)$/i.test(name) || /\.(pem|p12|pfx)$/i.test(name)) return true;
  return Boolean(checkSensitivePath(full));
}
function context(body = {}) {
  let conv = null;
  if (body.conversationId) {
    conv = getConversations().find(c => c.id === body.conversationId);
    if (!conv) throw fail("对话不存在", 404);
  }
  const pid = body.projectId || conv?.projectId;
  const project = pid ? getProjects().find(p => p.id === pid) : null;
  if (body.projectId && !project) throw fail("项目不存在", 404);
  let root = body.projectId ? project.folderPath : conv?.workspacePath || project?.folderPath || "";
  if (root) {
    try { root = fs.realpathSync(root); } catch { root = ""; }
  }
  return { conv, project, root: root || "" };
}
function safeProject(root, relative) {
  if (!root) throw fail("当前对话没有可访问的项目文件夹", 404);
  const value = String(relative ?? "");
  if (value.includes("\0") || path.isAbsolute(value) || /^[a-zA-Z]:/.test(value) || value.startsWith("\\\\")) throw fail("只能预览项目中的相对路径", 403);
  const full = path.resolve(root, value || ".");
  if (!inside(root, full)) throw fail("路径不在当前项目中", 403);
  const parts = relPath(root, full).split("/").filter(Boolean);
  let cur = root;
  for (const p of parts) {
    if ([".git",".ssh",".aws",".gnupg"].includes(p.toLowerCase())) throw fail("无法预览敏感文件", 403);
    cur = path.join(cur, p);
    try { if (fs.lstatSync(cur).isSymbolicLink()) throw fail("无法预览符号链接", 403); }
    catch (e) { if (e.status) throw e; }
  }
  if (inside(DATA_DIR, full) && !inside(DATA_DIR, root)) throw fail("无法预览 Blubbo 的内部数据", 403);
  if (sensitive(full)) throw fail("无法预览敏感文件", 403);
  return full;
}
function resolve(body = {}) {
  if (body.fileId) {
    const f = getFile(String(body.fileId));
    if (!f || f.missing) throw fail("文件不存在或已被删除", 404);
    const full = fileDiskPath(f);
    if (sensitive(f.name) || sensitive(full)) throw fail("无法预览敏感文件", 403);
    try {
      const st = fs.lstatSync(full);
      if (!st.isFile() || st.isSymbolicLink()) throw fail("文件不存在或无法预览", 404);
    } catch (e) { if (e.status) throw e; throw fail("文件不存在或已被删除", 404); }
    let root = "", relative = "";
    if (f.externalPath) {
      try {
        const c = context({ conversationId: body.conversationId || f.conversationId || undefined });
        const dir = relPath(c.root || "/", full);
        if (c.root && inside(c.root, full)) {
          safeProject(c.root, dir);
          root = c.root; relative = dir;
        }
      } catch {}
    }
    return { full, name: f.name, root, relative, fileId: f.id, uploaded: !f.externalPath };
  }
  const c = context(body);
  if (!body.path) throw fail("请选择要预览的文件");
  const full = safeProject(c.root, body.path);
  try {
    if (!fs.statSync(full).isFile()) throw fail("请选择一个文件", 400);
  } catch (e) { if (e.status) throw e; throw fail("文件不存在或已被删除", 404); }
  return { full, name: path.basename(full), root: c.root, relative: relPath(c.root, full), fileId: null };
}
function signature(full) {
  try { const s = fs.statSync(full); return [s.size, s.mtimeMs, s.ctimeMs, s.ino].join(":"); }
  catch { return "missing"; }
}
const hash = s => crypto.createHash("sha256").update(s).digest("hex");

function unzip(buffer) {
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x02004b50) continue;
    if (buffer.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw fail("文档不是有效的 Office 文件");
  const count = buffer.readUInt16LE(end + 10);
  let off = buffer.readUInt32LE(end + 16), total = 0;
  const files = Object.create(null);
  if (count > 10000) throw fail("文档包含过多文件，无法预览", 413);
  for (let n = 0; n < count; n++) {
    if (off + 46 > buffer.length || buffer.readUInt32LE(off) !== 0x02014b50) throw fail("文档压缩目录损坏");
    const method = buffer.readUInt16LE(off + 10);
    const size = buffer.readUInt32LE(off + 20);
    const unpacked = buffer.readUInt32LE(off + 24);
    const nl = buffer.readUInt16LE(off + 28), el = buffer.readUInt16LE(off + 30), cl = buffer.readUInt16LE(off + 32);
    const local = buffer.readUInt32LE(off + 42);
    const name = buffer.toString("utf8", off + 46, off + 46 + nl);
    total += unpacked;
    if (total > 100 * 1024 * 1024) throw fail("文档解压后过大，无法预览", 413);
    if (local + 30 > buffer.length) throw fail("文档压缩目录损坏");
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const raw = buffer.subarray(start, start + size);
    if (!name.endsWith("/")) {
      Object.defineProperty(files, name, { enumerable: true, configurable: true, get() {
        let out;
        if (method === 0) out = raw;
        else if (method === 8) out = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, unpacked) });
        else throw fail("不支持此文档的压缩方式");
        Object.defineProperty(files, name, { value: out, enumerable: true, configurable: true });
        return out;
      }});
    }
    off += 46 + nl + el + cl;
  }
  return files;
}

function localRef(value) {
  if (!value) return null;
  const v = value.trim().replace(/&amp;/g, "&").replace(/&#38;/g, "&");
  if (!v || v.startsWith("#") || v.startsWith("//") || /^[a-zA-Z][\w+.-]*:/.test(v)) return null;
  let p = v.split(/[?#]/)[0];
  try { p = decodeURIComponent(p); } catch { return null; }
  if (!p || p.includes("\0")) return null;
  return p;
}
function assetFile(target, from, ref) {
  if (!target.root) return null;
  const p = localRef(ref);
  if (!p) return null;
  try {
    const full = p.startsWith("/") ? path.resolve(target.root, "." + p) : path.resolve(path.dirname(from), p);
    if (!inside(target.root, full)) return null;
    const safe = safeProject(target.root, relPath(target.root, full));
    if (!fs.statSync(safe).isFile()) return null;
    return safe;
  } catch { return null; }
}
function collectAssets(target, text) {
  const assets = Object.create(null);
  const dependencies = [];
  const seen = new Set();
  let total = 0;
  const add = (from, ref, key) => {
    const full = assetFile(target, from, ref);
    if (!full) return null;
    const relative = relPath(target.root, full);
    if (!seen.has(relative)) {
      seen.add(relative);
      dependencies.push(full);
      const ext = path.extname(full).toLowerCase();
      const allowed = IMAGES.has(ext) || [".css",".js",".mjs",".cjs",".json",".woff",".woff2",".ttf",".otf",".mp3",".mp4",".webm"].includes(ext);
      if (!allowed || seen.size > 150) return null;
      const size = fs.statSync(full).size;
      if (size > 8 * 1024 * 1024 || total + size > 20 * 1024 * 1024) return null;
      total += size;
      const buf = fs.readFileSync(full);
      const item = { path: relative, mime: mime(full) };
      assetsByPath[relative] = item;
      if ([".css",".js",".mjs"].includes(ext)) {
        item.text = buf.toString("utf8");
        scan(full, item.text, ext);
      } else item.dataUrl = "data:" + item.mime + ";base64," + buf.toString("base64");
    }
    if (assetsByPath[relative]) {
      if (key !== undefined) assets[key] = relative;
      return relative;
    }
    return null;
  };
  const assetsByPath = Object.create(null);
  const cssRefs = (s) => {
    const refs = [];
    for (const m of s.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")\s]*))\s*\)/gi)) refs.push(m[1] ?? m[2] ?? m[3]);
    for (const m of s.matchAll(/@import\s+["']([^"']+)["']/gi)) refs.push(m[1]);
    return refs;
  };
  function scan(from, s, type) {
    const keyOf = (ref) => type === "main" ? ref : relPath(target.root, from) + "\n" + ref;
    const refs = [];
    if (type === "main") {
      for (const m of s.matchAll(/(?:^|[\s"'/])(?:src|href|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/gi)) refs.push(m[1] ?? m[2] ?? m[3]);
      refs.push(...cssRefs(s));
      for (const m of s.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["'](\.{1,2}\/[^"']+|\/[^"']+)["']/g)) refs.push(m[1]);
    } else if (type === ".css") refs.push(...cssRefs(s));
    else {
      for (const m of s.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\bimport\s+)["'](\.{1,2}\/[^"']+|\/[^"']+)["']/g)) refs.push(m[1]);
    }
    for (const ref of refs) add(from, ref, keyOf(ref));
    if (type === "main") {
      // Browser attribute parsing decodes HTML entities; normalize common ones.
      for (const ref of refs) {
        const decoded = ref.replace(/&amp;/g, "&").replace(/&#38;/g, "&");
        if (decoded !== ref && assets[keyOf(ref)]) assets[decoded] = assets[keyOf(ref)];
      }
    }
  }
  if (target.root) scan(target.full, text, "main");
  return { assets, files: assetsByPath, dependencies };
}

function children(n, name) {
  const out = [];
  for (let c = n?.firstChild; c; c = c.nextSibling) if (c.nodeType === 1 && (!name || (c.localName || c.nodeName.split(":").pop()) === name)) out.push(c);
  return out;
}
const child = (n, name) => children(n, name)[0] || null;
function walk(n, name, out = []) {
  for (let c = n?.firstChild; c; c = c.nextSibling) {
    if (c.nodeType !== 1) continue;
    if ((c.localName || c.nodeName.split(":").pop()) === name) out.push(c);
    walk(c, name, out);
  }
  return out;
}
const desc = (n, name) => walk(n, name)[0] || null;
const at = (n, k, fallback = "") => n && n.hasAttribute?.(k) ? n.getAttribute(k) : fallback;

function pptx(buffer) {
  const { DOMParser } = require("@xmldom/xmldom");
  const z = unzip(buffer);
  const cache = new Map();
  const xml = name => {
    if (!z[name]) return null;
    if (!cache.has(name)) cache.set(name, new DOMParser({ onError() {} }).parseFromString(Buffer.from(z[name]).toString("utf8"), "text/xml").documentElement);
    return cache.get(name);
  };
  const resolveRel = (from, t) => t.startsWith("/") ? t.slice(1) : path.posix.normalize(path.posix.join(path.posix.dirname(from), t));
  const rels = from => {
    const r = xml(path.posix.join(path.posix.dirname(from), "_rels", path.posix.basename(from) + ".rels"));
    const map = new Map();
    for (const e of children(r, "Relationship")) {
      if (at(e, "TargetMode") === "External") continue;
      map.set(at(e, "Id"), { type: at(e, "Type"), target: resolveRel(from, at(e, "Target")) });
    }
    return map;
  };
  const presentation = xml("ppt/presentation.xml");
  const pr = rels("ppt/presentation.xml");
  const size = desc(presentation, "sldSz");
  const width = Number(at(size, "cx", "12192000")) / 9525;
  const height = Number(at(size, "cy", "6858000")) / 9525;
  let order = walk(presentation, "sldId").map(e => pr.get(at(e, "r:id"))?.target).filter(Boolean);
  if (!order.length) order = Object.keys(z).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a,b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]));
  let embedded = 0;
  const image = (map, id) => {
    const target = map.get(id)?.target;
    if (!target || !z[target]) return null;
    const ext = path.extname(target).toLowerCase();
    if (!IMAGES.has(ext)) return null;
    const b = Buffer.from(z[target]);
    embedded += b.length;
    if (embedded > 20 * 1024 * 1024) return null;
    return "data:" + mime(target) + ";base64," + b.toString("base64");
  };
  const slides = order.slice(0, 100).map((name, index) => {
    const doc = xml(name), map = rels(name);
    const layoutName = [...map.values()].find(r => r.type.endsWith("/slideLayout"))?.target;
    const layout = layoutName ? xml(layoutName) : null;
    const lr = layoutName ? rels(layoutName) : new Map();
    const masterName = [...lr.values()].find(r => r.type.endsWith("/slideMaster"))?.target;
    const master = masterName ? xml(masterName) : null;
    const mr = masterName ? rels(masterName) : new Map();
    const themeName = [...mr.values()].find(r => r.type.endsWith("/theme"))?.target;
    const theme = themeName ? xml(themeName) : null;
    const scheme = desc(theme, "clrScheme");
    const colors = { dk1:"000000", lt1:"FFFFFF", accent1:"4472C4", accent2:"ED7D31", accent3:"A5A5A5", accent4:"FFC000", accent5:"5B9BD5", accent6:"70AD47" };
    for (const c of children(scheme)) {
      const v = children(c)[0];
      colors[c.localName] = at(v, "val") && v.localName === "srgbClr" ? at(v, "val") : at(v, "lastClr", "000000");
    }
    const mapping = child(master, "clrMap");
    function color(n) {
      if (!n) return undefined;
      const c = child(n, "srgbClr") || child(n, "schemeClr") || child(n, "sysClr");
      if (!c) return undefined;
      let v = at(c, "val");
      if (c.localName === "schemeClr") v = colors[at(mapping, v, ({tx1:"dk1",bg1:"lt1",tx2:"dk2",bg2:"lt2"})[v] || v)] || colors[v];
      if (c.localName === "sysClr") v = at(c, "lastClr");
      return /^[0-9a-f]{6}$/i.test(v || "") ? "#" + v : undefined;
    }
    const fill = n => color(child(n, "solidFill"));
    let background = "#ffffff", backgroundImage = null;
    for (const [d, m] of [[doc,map],[layout,lr],[master,mr]]) {
      const bg = desc(child(d, "cSld"), "bg");
      if (!bg) continue;
      const pr = child(bg, "bgPr");
      background = fill(pr) || color(child(bg, "bgRef")) || background;
      if (desc(pr, "blip")) backgroundImage = image(m, at(desc(pr,"blip"), "r:embed"));
      break;
    }
    const elements = [];
    const paragraphs = (body, defaultSize = 18, defaultColor = colors.dk1 ? "#" + colors.dk1 : "#000000") => children(body, "p").map(p => {
      const pp = child(p, "pPr"), def = child(pp, "defRPr");
      const runs = children(p).flatMap(r => {
        if (r.localName === "br") return [{ text:"\n" }];
        if (r.localName !== "r" && r.localName !== "fld") return [];
        const rp = child(r, "rPr");
        const sz = at(rp,"sz") || at(def,"sz");
        return [{
          text: child(r,"t")?.textContent || "",
          size: sz ? Number(sz) / 100 : defaultSize,
          bold: (at(rp,"b") || at(def,"b")) === "1",
          italic: (at(rp,"i") || at(def,"i")) === "1",
          underline: Boolean(at(rp,"u") && at(rp,"u") !== "none"),
          color: fill(rp) || fill(def) || defaultColor,
          font: at(child(rp,"latin"),"typeface") || at(child(rp,"ea"),"typeface") || ""
        }];
      });
      const bullet = child(pp,"buChar") ? at(child(pp,"buChar"),"char","•") : child(pp,"buAutoNum") ? "•" : "";
      return { runs, bullet, align: at(pp,"algn","l") };
    });
    function placeholder(shape) { return desc(children(shape)[0], "ph"); }
    function inherited(d, ph) {
      if (!d || !ph) return null;
      return walk(d, "sp").find(s => {
        const p = placeholder(s);
        return p && ((at(ph,"idx") && at(p,"idx") === at(ph,"idx")) || (!at(ph,"idx") && at(p,"type","body") === at(ph,"type","body")));
      }) || null;
    }
    function renderTree(tree, mapForTree, transform = { x:0,y:0,sx:1,sy:1 }) {
      for (const node of children(tree)) {
        const type = node.localName;
        if (!["sp","pic","graphicFrame","grpSp","cxnSp"].includes(type)) continue;
        const ph = type === "sp" ? placeholder(node) : null;
        const lp = inherited(layout, ph), mp = inherited(master, ph) || inherited(master, lp ? placeholder(lp) : ph);
        const sp = child(node,"spPr");
        const xf = child(node,"xfrm") || child(sp,"xfrm") || child(child(node,"grpSpPr"),"xfrm") || child(child(lp,"spPr"),"xfrm") || child(child(mp,"spPr"),"xfrm");
        const off = child(xf,"off"), ext = child(xf,"ext");
        let x = Number(at(off,"x","0")) / 9525, y = Number(at(off,"y","0")) / 9525;
        let w = Number(at(ext,"cx","0")) / 9525, h = Number(at(ext,"cy","0")) / 9525;
        x = transform.x + x * transform.sx; y = transform.y + y * transform.sy;
        w *= transform.sx; h *= transform.sy;
        if (type === "grpSp") {
          const co = child(xf,"chOff"), ce = child(xf,"chExt");
          const sx = Number(at(ce,"cx")) ? w / (Number(at(ce,"cx")) / 9525) : transform.sx;
          const sy = Number(at(ce,"cy")) ? h / (Number(at(ce,"cy")) / 9525) : transform.sy;
          renderTree(node, mapForTree, { x:x - Number(at(co,"x","0"))/9525*sx, y:y - Number(at(co,"y","0"))/9525*sy, sx,sy });
          continue;
        }
        const base = { x, y, w, h, rotation:Number(at(xf,"rot","0"))/60000 };
        if (type === "pic") {
          const src = image(mapForTree, at(desc(node,"blip"),"r:embed"));
          if (src) elements.push({ ...base, type:"image", src });
          continue;
        }
        if (type === "graphicFrame") {
          const table = desc(node,"tbl");
          if (table) {
            elements.push({ ...base, type:"table", columns:children(child(table,"tblGrid"),"gridCol").map(c => Number(at(c,"w","1"))),
              rows:children(table,"tr").map(r => ({ height:Number(at(r,"h","1")), cells:children(r,"tc").filter(c => at(c,"hMerge") !== "1" && at(c,"vMerge") !== "1").map(c => ({
                paragraphs:paragraphs(child(c,"txBody"),14), colSpan:Number(at(c,"gridSpan","1")), rowSpan:Number(at(c,"rowSpan","1")), fill:fill(child(c,"tcPr"))
              })) })) });
          } else elements.push({ ...base, type:"placeholder", text: desc(node,"chart") ? "图表" : "嵌入内容" });
          continue;
        }
        const body = child(node,"txBody");
        const ptype = at(ph,"type", ph ? "body" : "");
        const defaultSize = ptype === "title" || ptype === "ctrTitle" ? 36 : ptype === "subTitle" ? 24 : 18;
        const line = child(sp,"ln");
        const geometry = at(child(sp,"prstGeom"),"prst","rect");
        elements.push({ ...base, type:type === "cxnSp" || geometry === "line" ? "line" : "shape", geometry,
          fill:fill(sp), stroke:fill(line), strokeWidth:Math.max(1,Number(at(line,"w","9525"))/9525),
          anchor:at(child(body,"bodyPr"),"anchor", ptype === "title" || ptype === "ctrTitle" ? "ctr" : "t"),
          paragraphs:body ? paragraphs(body, defaultSize) : [] });
      }
    }
    const masterShows = at(layout,"showMasterSp","1") !== "0" && at(doc,"showMasterSp","1") !== "0";
    for (const [d,m] of [[masterShows ? master : null,mr],[at(doc,"showMasterSp","1") !== "0" ? layout : null,lr]]) {
      const tree = desc(d,"spTree");
      if (tree) {
        for (const n of children(tree)) {
          if (["sp","pic","grpSp","cxnSp"].includes(n.localName) && !desc(n,"ph")) {
            // Render decorative master and layout elements only.
            renderTree(n.localName === "grpSp" ? n : { firstChild: singleNode(n) }, m);
          }
        }
      }
    }
    renderTree(desc(doc,"spTree"),map);
    const notesName = [...map.values()].find(r => r.type.endsWith("/notesSlide"))?.target;
    let notes = "";
    if (notesName) {
      const nd = xml(notesName);
      const body = walk(nd,"sp").find(s => at(placeholder(s),"type") === "body");
      if (body) notes = walk(body,"p").map(p => walk(p,"t").map(t => t.textContent).join("")).join("\n").trim();
    }
    return { index, background, backgroundImage, elements, notes };
  });
  return { width, height, slides, truncated:order.length > 100 };
}
function singleNode(n) {
  return {
    nodeType:1, localName:n.localName, nodeName:n.nodeName, firstChild:n.firstChild,
    hasAttribute:k => n.hasAttribute(k), getAttribute:k => n.getAttribute(k), nextSibling:null
  };
}

function spreadsheet(buffer) {
  return (async () => {
    unzip(buffer);
    const ExcelJS = require("exceljs");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    let truncated = false;
    const argb = c => c?.argb && /^[a-f0-9]{6,8}$/i.test(c.argb) ? "#" + c.argb.slice(-6) : undefined;
    const sheets = wb.worksheets.filter(w => w.state !== "veryHidden").slice(0,20).map(ws => {
      const rows = Math.min(ws.rowCount, 300), cols = Math.min(ws.columnCount, 50);
      if (ws.rowCount > rows || ws.columnCount > cols) truncated = true;
      const data = [];
      for (let r=1;r<=rows;r++) {
        const row = [];
        for (let c=1;c<=cols;c++) {
          const cell = ws.getRow(r).getCell(c);
          if (cell.isMerged && cell.master.address !== cell.address) { row.push({hidden:true,value:""}); continue; }
          let value = "";
          const v = cell.value;
          try {
            if (v == null) value = "";
            else if (v instanceof Date) value = v.toISOString().slice(0,10);
            else if (typeof v === "object") {
              if ("formula" in v || "sharedFormula" in v) value = v.result != null ? (v.result instanceof Date ? v.result.toISOString().slice(0,10) : typeof v.result === "object" ? JSON.stringify(v.result) : String(v.result)) : "=" + (v.formula || ws.getCell(v.sharedFormula || cell.address).formula || "");
              else if (v.richText) value = v.richText.map(t => t.text).join("");
              else if (v.text != null) value = String(v.text);
              else if (v.error) value = v.error;
              else value = String(cell.text || "");
            } else value = String(v);
          } catch { value = String(cell.value ?? ""); }
          row.push({ value, address:cell.address, bold:Boolean(cell.font?.bold), italic:Boolean(cell.font?.italic),
            color:argb(cell.font?.color), fill:cell.fill?.type === "pattern" ? argb(cell.fill.fgColor) : undefined,
            align:cell.alignment?.horizontal || (typeof v === "number" ? "right" : "left"),
            formula:cell.formula || undefined });
        }
        data.push(row);
      }
      for (const range of Object.values(ws._merges || {})) {
        const m = range.model || range;
        if (!m || !data[m.top-1]) continue;
        const cell = data[m.top-1][m.left-1];
        if (cell) { cell.rowSpan=Math.min(m.bottom,rows)-m.top+1; cell.colSpan=Math.min(m.right,cols)-m.left+1; }
      }
      return { name:ws.name, columns:Array.from({length:cols},(_,i)=>({width:Math.round(Math.min(50,Math.max(8,ws.getColumn(i+1).width || 12))*7.5)})), rows:data };
    });
    return { sheets, truncated:truncated || wb.worksheets.length > 20 };
  })();
}

const cache = new Map();
async function getContent(body) {
  const t = resolve(body);
  const st = await fsp.stat(t.full);
  if (st.size > MAX_FILE) throw fail("文件超过 25 MB，无法预览，请下载后打开",413);
  const key = t.full + "\n" + t.name + "\n" + t.root;
  const sig = signature(t.full);
  let entry = cache.get(key);
  const versionOf = e => hash(JSON.stringify([sig, ...e.dependencies.map(p => [p,signature(p)])]));
  if (!entry || entry.version !== versionOf(entry)) {
    const kind = previewKind(t.name);
    const buf = await fsp.readFile(t.full);
    let data = {}, deps = [];
    if (kind === "html" || kind === "markdown" || kind === "text") {
      if (buf.length > 3 * 1024 * 1024) throw fail("文本文件超过 3 MB，无法预览，请下载后打开",413);
      const text = buf.toString("utf8");
      data.text = text;
      if (kind === "html") {
        const a = collectAssets(t,text);
        data.assets = { map:a.assets, files:a.files };
        deps = a.dependencies;
      } else if (kind === "markdown") {
        const refs = [...text.matchAll(/!\[[^\]]*\]\(\s*(?:<([^>]+)>|([^\s)]+))/g)].map(m => m[1] || m[2]);
        const synthetic = refs.map(r => '<img src="' + r.replace(/"/g,"&quot;") + '">').join("");
        const a = collectAssets(t,synthetic);
        data.assets = {map:a.assets,files:a.files}; deps=a.dependencies;
      }
    } else if (kind === "docx") {
      unzip(buf);
      const mammoth = require("mammoth");
      const d = await mammoth.convertToHtml({buffer:buf});
      data.html = d.value;
    } else if (kind === "xlsx") data = await spreadsheet(buf);
    else if (kind === "pptx") data = pptx(buf);
    else if (kind === "pdf") data.pdf = buf.toString("base64");
    else if (kind === "image") data.image = "data:" + mime(t.name) + ";base64," + buf.toString("base64");
    entry = { kind, data, dependencies:deps };
    entry.version = versionOf(entry);
    cache.delete(key); cache.set(key,entry);
    while (cache.size > 6) cache.delete(cache.keys().next().value);
  }
  if (body.version === entry.version) return { unchanged:true, version:entry.version };
  return {
    kind:entry.kind, ...entry.data, version:entry.version, name:t.name,
    path:t.relative, absolutePath:t.full, fileId:t.fileId,
    size:st.size, modifiedAt:st.mtime.toISOString(),
    uploaded:Boolean(t.uploaded)
  };
}

function list(body) {
  const c = context(body);
  const files = [];
  let truncated = false;
  if (c.root) {
    const queue = [c.root];
    let visited = 0;
    while (queue.length) {
      const dir = queue.shift();
      let entries = [];
      try { entries = fs.readdirSync(dir,{withFileTypes:true}); } catch { continue; }
      entries.sort((a,b)=>a.name.localeCompare(b.name,"zh-CN"));
      for (const e of entries) {
        if (++visited > 6000 || files.length >= 1500) { truncated=true; break; }
        if (e.isSymbolicLink()) continue;
        const full=path.join(dir,e.name), rel=relPath(c.root,full);
        if (e.isDirectory()) {
          if (!SKIP.has(e.name) && !e.name.startsWith(".") && !(inside(DATA_DIR,full) && !inside(DATA_DIR,c.root))) queue.push(full);
        } else if (e.isFile() && !sensitive(full)) {
          const kind=previewKind(e.name);
          if (kind !== "unsupported") {
            try { const s=fs.statSync(full); files.push({path:rel,name:e.name,kind,size:s.size,modifiedAt:s.mtime.toISOString()}); } catch {}
          }
        }
      }
      if (truncated) break;
    }
  }
  return { root:c.root, files, truncated, library: library(body,c) };
}
function library(body,c) {
  // Imported synchronously through the module registry.
  return requireFiles().listFiles().filter(f => !f.missing && (!body.conversationId || !c.conv || f.conversationId === c.conv.id || !f.conversationId))
    .filter(f => !sensitive(f.name) && previewKind(f.name) !== "unsupported")
    .slice(0,200).map(f => ({fileId:f.id,name:f.name,kind:previewKind(f.name),size:f.size,conversationId:f.conversationId || null,path:f.externalPath || ""}));
}
import * as fileStore from "./files.js";
function requireFiles() { return fileStore; }

export function registerPreviewRoutes(app) {
  const route = (fn, raw=false) => async (req,res) => {
    try {
      const origin=req.headers.origin, site=req.headers["sec-fetch-site"];
      let same=true;
      try { if(origin) same=new URL(origin).host === req.headers.host; } catch { same=false; }
      if (!same || (site && site !== "same-origin" && site !== "none") || req.headers["x-blubbo-preview"] !== "1") throw fail("不允许从其他页面读取预览",403);
      const result=await fn(req.body || {});
      res.setHeader("Cache-Control","no-store");
      res.json(result);
    } catch(e) { res.status(e.status || 500).json({error:e.message || "预览失败"}); }
  };
  for (const dir of ["cmaps", "standard_fonts"]) {
    const folder = path.join(path.dirname(require.resolve("pdfjs-dist/package.json")), dir);
    app.use("/pdfjs/" + dir, express.static(folder, { fallthrough: false, index: false }));
  }
  app.post("/api/preview/list",route(list));
  app.post("/api/preview/content",route(getContent));
}
