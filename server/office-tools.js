import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { DATA_DIR } from "./store.js";
import { checkFileAccess, logSandboxBlock } from "./sandbox.js";
import { resolveWorkspaceTarget } from "./fs-paths.js";
import { gateOfficeFile } from "./agent-tools.js";
import { extractText } from "./files.js";
import { summarizeFileDiff } from "./file-history.js";

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const str = { type: "string" };
const arr = (items, description) => ({ type: "array", items, ...(description ? { description } : {}) });
const obj = (properties, required = []) => ({ type: "object", properties, required });
const cell = { anyOf: [
  { type: "string" }, { type: "number" }, { type: "boolean" }, { type: "null" },
  { type: "object", properties: {
    value: { anyOf: [{ type: "string" }, { type: "number" }, { type: "boolean" }, { type: "null" }] },
    formula: { type: "string", description: "Excel 公式，例如 =SUM(B2:B5)" },
    bold: { type: "boolean" }, italic: { type: "boolean" },
    color: { type: "string", description: "字体颜色，十六进制，如 FF0000" },
    fill: { type: "string", description: "背景色，十六进制，如 1F4E78" },
    fontSize: { type: "number" },
    numberFormat: { type: "string", description: "数字格式，如 #,##0.00" },
    align: { type: "string", enum: ["left", "center", "right"] },
    border: { type: "boolean" }, wrap: { type: "boolean" }
  } }
] };
const table = arr(arr({ anyOf: [{ type: "string" }, { type: "number" }, { type: "boolean" }, { type: "null" }] }));
const blocks = arr(obj({
  type: { type: "string", enum: ["heading", "paragraph", "bullets", "numbered", "table", "pagebreak"] },
  text: str,
  level: { type: "integer", minimum: 1, maximum: 3 },
  items: arr(str),
  rows: table
}, ["type"]), "按顺序排列的内容块");
const outProps = (ext) => ({
  path: { type: "string", description: "输出文件路径，相对路径保存在当前项目文件夹中，扩展名为 ." + ext },
  overwrite: { type: "boolean", description: "是否覆盖同名文件，默认 false" }
});

function parse(v, label = "参数") {
  if (typeof v === "string") {
    try { return JSON.parse(v); } catch { throw new Error(label + " 格式不正确，需要数组或对象"); }
  }
  return v;
}
function list(v, label) {
  if (v == null) return [];
  const x = parse(v, label);
  if (!Array.isArray(x)) throw new Error((label || "参数") + " 必须是数组");
  return x;
}
const text = (v) => v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
function color(v, fallback = "000000") {
  const s = String(v || "").replace(/^#/, "");
  return /^[0-9a-f]{6}$/i.test(s) ? s.toUpperCase() : fallback;
}
function display(v) {
  if (v && typeof v === "object") return text(v.value ?? v.text ?? (v.formula ? "=" + String(v.formula).replace(/^=/, "") : ""));
  return text(v);
}

function documentBlocks(args) {
  let b = list(args.blocks, "blocks");
  if (!b.length && typeof args.content === "string") {
    b = args.content.replace(/\r\n/g, "\n").split("\n").map((line) => {
      const h = line.match(/^(#{1,3})\s+(.*)$/);
      if (h) return { type: "heading", level: h[1].length, text: h[2] };
      if (/^\s*[-*+]\s+/.test(line)) return { type: "bullets", items: [line.replace(/^\s*[-*+]\s+/, "")] };
      if (/^\s*\d+[.)、]\s*/.test(line)) return { type: "numbered", items: [line.replace(/^\s*\d+[.)、]\s*/, "")] };
      return { type: "paragraph", text: line };
    });
  }
  return b;
}

export const OFFICE_PLUGINS = [
  { id: "office-pptx", name: "PowerPoint 演示文稿", icon: "office-pptx.svg", description: "免费内置：离线创建和读取 PPTX 演示文稿，无需安装 Office 或 Python。" },
  { id: "office-xlsx", name: "Excel 电子表格", icon: "office-xlsx.svg", description: "免费内置：离线创建、读取和编辑 XLSX，支持公式、样式和多个工作表。" },
  { id: "office-docx", name: "Word 文档", icon: "office-docx.svg", description: "免费内置：离线创建和读取 DOCX 文档，支持标题、列表和表格。" },
  { id: "office-pdf", name: "PDF 文档", icon: "office-pdf.svg", description: "免费内置：离线创建中文 PDF、提取文本、合并和拆分页面。" }
];
export const OFFICE_IDS = OFFICE_PLUGINS.map((p) => p.id);

function load(name) {
  return require(name);
}

export function findPdfFont() {
  const candidates = [];
  const bundled = path.join(HERE, "office-assets", "NotoSansSC-Regular.ttf");
  if (process.platform === "win32") {
    const win = path.join(process.env.SystemRoot || process.env.windir || "C:\\Windows", "Fonts");
    // Prefer bundled font for consistent embedding; use Windows fonts as fallback.
    candidates.push(bundled, path.join(win, "simhei.ttf"), path.join(win, "msyh.ttc"), path.join(win, "simsun.ttc"), path.join(win, "Deng.ttf"));
  } else {
    candidates.push(bundled,
      "/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf",
      "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
      "/System/Library/Fonts/STHeiti Medium.ttc",
      "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc");
  }
  return candidates.find((p) => fs.existsSync(p)) || null;
}

async function makePptx(args) {
  const P = load("pptxgenjs");
  const Ctor = P.default || P;
  const pptx = new Ctor();
  pptx.layout = args.layout === "standard" ? "LAYOUT_STANDARD" : "LAYOUT_WIDE";
  pptx.author = "Blubbo";
  pptx.title = text(args.title);
  pptx.theme = { headFontFace: "Microsoft YaHei", bodyFontFace: "Microsoft YaHei", lang: "zh-CN" };
  pptx.lang = "zh-CN";
  const W = args.layout === "standard" ? 10 : 13.333;
  let slides = list(args.slides, "slides");
  if (!slides.length) throw new Error("请提供 slides，至少需要一页幻灯片");
  if (slides.length > 200) throw new Error("一次最多创建 200 页幻灯片");
  const accent = color(args.accentColor, "C43E1C");
  slides.forEach((s, i) => {
    if (typeof s === "string") s = { title: s };
    const slide = pptx.addSlide();
    slide.background = { color: "FFFFFF" };
    slide.addShape("rect", { x: 0, y: 0, w: W, h: 0.13, fill: { color: accent }, line: { color: accent } });
    const cover = s.layout === "cover" || (!s.layout && i === 0 && slides.length > 1 && !s.bullets?.length && !s.table?.length && !s.content);
    if (cover) {
      slide.addText(text(s.title || args.title), { x: .8, y: 2.2, w: W - 1.6, h: 1.5, fontFace: "Microsoft YaHei", fontSize: 36, bold: true, color: "222222", align: "center", valign: "middle", lang: "zh-CN" });
      if (s.subtitle) slide.addText(text(s.subtitle), { x: .8, y: 3.8, w: W - 1.6, h: 1, fontFace: "Microsoft YaHei", fontSize: 20, color: "666666", align: "center", lang: "zh-CN" });
    } else {
      slide.addText(text(s.title || (i === 0 ? args.title : "")), { x: .65, y: .4, w: W - 1.3, h: .9, fontFace: "Microsoft YaHei", fontSize: 28, bold: true, color: "222222", valign: "middle", fit: "shrink", lang: "zh-CN" });
      let y = 1.5;
      if (s.subtitle) {
        slide.addText(text(s.subtitle), { x: .7, y, w: W - 1.4, h: .45, fontFace: "Microsoft YaHei", fontSize: 17, color: "666666", lang: "zh-CN" });
        y += .5;
      }
      const bullets = list(s.bullets, "bullets");
      const rows = list(s.table, "table");
      const body = bullets.length ? bullets.map((b) => ({ text: display(b), options: { bullet: true, breakLine: true } })) : null;
      if (body || s.content) {
        const available = 6.9 - y;
        const h = rows.length ? Math.min(available * .4, Math.max(.8, (bullets.length || 2) * .48)) : available;
        slide.addText(body || text(s.content), { x: .75, y, w: W - 1.5, h, fontFace: "Microsoft YaHei", fontSize: bullets.length > 8 ? 16 : 20, color: "333333", valign: "top", paraSpaceAfterPt: 10, fit: "shrink", lang: "zh-CN" });
        y += h + .1;
      }
      if (rows.length) {
        const cols = Math.max(...rows.map((r) => Array.isArray(r) ? r.length : 1));
        const data = rows.map((r, ri) => Array.from({ length: cols }, (_, ci) => ({
          text: display(Array.isArray(r) ? r[ci] : r),
          options: {
            fontFace: "Microsoft YaHei", fontSize: rows.length > 10 ? 11 : 14,
            color: ri === 0 ? "FFFFFF" : "333333", bold: ri === 0,
            fill: { color: ri === 0 ? accent : ri % 2 ? "FFFFFF" : "F5F5F5" },
            align: "left", valign: "middle", margin: 4
          }
        })));
        slide.addTable(data, { x: .7, y, w: W - 1.4, h: Math.min(6.95 - y, rows.length * .42), border: { type: "solid", pt: .5, color: "DDDDDD" }, autoPage: false });
      }
    }
    slide.addText(String(i + 1), { x: W - 1.1, y: 7.05, w: .45, h: .25, fontSize: 10, color: "888888", align: "right" });
    if (s.notes) slide.addNotes(text(s.notes));
  });
  return Buffer.from(await pptx.write({ outputType: "nodebuffer" }));
}

function setCell(target, value) {
  let v = value;
  let style = null;
  if (v && typeof v === "object" && !Array.isArray(v)) {
    style = v;
    if (v.formula != null) v = "=" + String(v.formula).replace(/^=/, "");
    else if ("value" in v || "text" in v) v = v.value ?? v.text ?? null;
    else v = null;
  }
  if (style && !("value" in style) && !("formula" in style) && !("text" in style)) {
    // Style-only update preserves the existing value.
  } else if (typeof v === "string" && v.startsWith("=")) {
    target.value = { formula: v.slice(1) };
  } else {
    target.value = v === undefined ? null : Array.isArray(v) ? JSON.stringify(v) : v;
  }
  if (style) {
    const font = { name: "Microsoft YaHei", ...(target.font || {}) };
    if (style.bold != null) font.bold = Boolean(style.bold);
    if (style.italic != null) font.italic = Boolean(style.italic);
    if (style.color) font.color = { argb: "FF" + color(style.color) };
    if (style.fontSize) font.size = Number(style.fontSize);
    target.font = font;
    if (style.fill) target.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF" + color(style.fill, "FFFFFF") } };
    if (style.numberFormat) target.numFmt = String(style.numberFormat);
    if (style.align || style.wrap != null) target.alignment = { vertical: "middle", ...(target.alignment || {}), ...(style.align ? { horizontal: style.align } : {}), ...(style.wrap != null ? { wrapText: Boolean(style.wrap) } : {}) };
    if (style.border != null) {
      if (style.border) {
        const side = { style: "thin", color: { argb: "FFBFBFBF" } };
        target.border = { top: side, left: side, bottom: side, right: side };
      } else target.border = {};
    }
  } else if (v !== null && v !== undefined && !target.font) {
    target.font = { name: "Microsoft YaHei" };
  }
}

function excelApi() {
  const E = load("exceljs");
  return E.Workbook ? E : E.default;
}

function applySheetOptions(ws, s) {
  if (s.header === true || (s.header == null && s._defaultHeader)) {
    const row = ws.getRow(Number(s.headerRow) || 1);
    row.eachCell({ includeEmpty: false }, (c) => {
      if (c.fill?.fgColor?.argb && c._explicitFill) return;
      c.font = { name: "Microsoft YaHei", ...(c.font || {}), bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF217346" } };
    });
    row.height = 24;
  }
  const cells = list(s.cells, "cells");
  for (const c of cells) {
    const address = String(c.cell || c.address || "");
    if (!/^[A-Z]{1,3}[1-9]\d*$/i.test(address)) throw new Error("无效的单元格地址：" + address);
    const { cell: _cell, address: _address, ...rest } = c;
    setCell(ws.getCell(address.toUpperCase()), rest);
  }
  if (Array.isArray(s.columnWidths)) s.columnWidths.forEach((w, i) => { if (Number(w) > 0) ws.getColumn(i + 1).width = Math.min(100, Number(w)); });
  for (const m of list(s.merges, "merges")) {
    if (!/^[A-Z]+\d+:[A-Z]+\d+$/i.test(String(m))) throw new Error("无效的合并范围：" + m);
    ws.mergeCells(String(m).toUpperCase());
  }
  if (s.freezeHeader) ws.views = [{ state: "frozen", ySplit: Number(s.headerRow) || 1 }];
  if (s.autoFilter && ws.rowCount && ws.columnCount) ws.autoFilter = { from: { row: Number(s.headerRow) || 1, column: 1 }, to: { row: ws.rowCount, column: ws.columnCount } };
  if (s.orientation || s.fitToPage) {
    ws.pageSetup = { ...ws.pageSetup, paperSize: 9, orientation: s.orientation === "portrait" ? "portrait" : "landscape", fitToPage: Boolean(s.fitToPage), fitToWidth: 1, fitToHeight: 0 };
  }
}

function fillRows(ws, rows, start = 1) {
  if (rows.length > 20000) throw new Error("一次最多写入 20000 行");
  rows.forEach((r, ri) => {
    if (!Array.isArray(r)) {
      if (r && typeof r === "object") r = Object.values(r);
      else r = [r];
    }
    if (r.length > 500) throw new Error("每行最多 500 列");
    r.forEach((v, ci) => setCell(ws.getCell(start + ri, ci + 1), v));
  });
}

function sheetName(name, index) {
  const n = String(name || "工作表" + (index + 1)).replace(/[\\/*?:\[\]]/g, "_").slice(0, 31);
  return n || "工作表" + (index + 1);
}

async function makeXlsx(args, existing = null) {
  const ExcelJS = excelApi();
  const wb = new ExcelJS.Workbook();
  if (existing) await wb.xlsx.readFile(existing);
  else {
    wb.creator = "Blubbo";
    wb.created = new Date();
  }
  let sheets = list(args.sheets, "sheets");
  if (!sheets.length && args.rows) sheets = [{ name: args.sheet || "Sheet1", rows: args.rows }];
  if (!sheets.length && !existing) throw new Error("请提供 sheets，至少需要一个工作表");
  for (const name of list(args.deleteSheets, "deleteSheets")) {
    const ws = wb.getWorksheet(String(name));
    if (!ws) throw new Error("工作表不存在：" + name);
    if (wb.worksheets.length <= 1) throw new Error("工作簿必须至少保留一个工作表");
    wb.removeWorksheet(ws.id);
  }
  sheets.forEach((s, i) => {
    const name = sheetName(s.name || s.sheet, existing && !s.name && !s.sheet ? 0 : i);
    let ws = existing ? (s.name || s.sheet ? wb.getWorksheet(name) : wb.worksheets[0]) : null;
    if (!ws) {
      if (!existing && wb.getWorksheet(name)) throw new Error("工作表名称重复：" + name);
      ws = wb.addWorksheet(name);
    }
    const rows = list(s.rows, "rows");
    const start = s.append ? ws.rowCount + 1 : Math.max(1, Number(s.startRow) || 1);
    fillRows(ws, rows, start);
    if (!existing && !s.columnWidths) {
      let max = 0;
      ws.eachRow((row) => row.eachCell((c, col) => {
        max = Math.max(max, col);
        const raw = c.value;
        const val = raw && typeof raw === "object" ? (raw.formula ? 12 : text(raw)) : text(raw);
        const width = Math.min(60, Math.max(10, ...[String(val)].map((x) => [...x].reduce((n, ch) => n + (/[^\u0000-\u00ff]/.test(ch) ? 2 : 1), 0) + 2)));
        const column = ws.getColumn(col);
        column.width = Math.max(column.width || 0, width);
      }));
    }
    applySheetOptions(ws, existing ? s : { ...s, _defaultHeader: true });
    if (existing && s.renameTo) ws.name = sheetName(s.renameTo, i);
  });
  wb.calcProperties = { ...wb.calcProperties, fullCalcOnLoad: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function richRuns(d, value, base = {}) {
  // Support simple **bold** inline emphasis.
  return String(value ?? "").split(/(\*\*[^*]+\*\*)/g).filter((x) => x !== "").map((part) => {
    const bold = part.startsWith("**") && part.endsWith("**") && part.length > 4;
    return new d.TextRun({ text: bold ? part.slice(2, -2) : part, font: { ascii: "Calibri", hAnsi: "Calibri", eastAsia: "Microsoft YaHei" }, ...base, ...(bold ? { bold: true } : {}) });
  });
}

async function makeDocx(args) {
  const d = load("docx");
  const children = [];
  const font = { ascii: "Calibri", hAnsi: "Calibri", eastAsia: "Microsoft YaHei" };
  if (args.title) children.push(new d.Paragraph({ heading: d.HeadingLevel.TITLE, children: richRuns(d, args.title), spacing: { after: 240 } }));
  let listInstance = 0;
  let previous = "";
  for (const b of documentBlocks(args)) {
    const type = b.type || "paragraph";
    if (type === "numbered" && previous !== "numbered") listInstance++;
    previous = type;
    if (type === "heading") {
      const levels = [d.HeadingLevel.HEADING_1, d.HeadingLevel.HEADING_2, d.HeadingLevel.HEADING_3];
      children.push(new d.Paragraph({ heading: levels[Math.min(3, Math.max(1, Number(b.level) || 1)) - 1], children: richRuns(d, b.text), spacing: { before: 240, after: 120 } }));
    } else if (type === "bullets" || type === "numbered") {
      for (const item of list(b.items, "items")) {
        children.push(new d.Paragraph({
          children: richRuns(d, display(item)), spacing: { after: 80 },
          ...(type === "bullets" ? { bullet: { level: 0 } } : { numbering: { reference: "office-numbered", level: 0, instance: listInstance } })
        }));
      }
    } else if (type === "table") {
      const rows = list(b.rows, "rows");
      if (!rows.length) continue;
      const cols = Math.max(1, ...rows.map((r) => Array.isArray(r) ? r.length : 1));
      children.push(new d.Table({
        width: { size: 100, type: d.WidthType.PERCENTAGE },
        rows: rows.map((r, ri) => new d.TableRow({
          tableHeader: ri === 0,
          children: Array.from({ length: cols }, (_, ci) => new d.TableCell({
            shading: ri === 0 ? { fill: "2B579A", type: d.ShadingType.CLEAR, color: "auto" } : undefined,
            margins: { top: 80, bottom: 80, left: 100, right: 100 },
            children: [new d.Paragraph({ children: richRuns(d, display(Array.isArray(r) ? r[ci] : r), ri === 0 ? { bold: true, color: "FFFFFF" } : {}) })]
          }))
        }))
      }));
      children.push(new d.Paragraph({ text: "" }));
    } else if (type === "pagebreak") {
      children.push(new d.Paragraph({ children: [new d.PageBreak()] }));
    } else {
      children.push(new d.Paragraph({ children: richRuns(d, b.text), spacing: { after: 140, line: 300 } }));
    }
  }
  const doc = new d.Document({
    creator: "Blubbo",
    title: text(args.title),
    styles: {
      default: {
        document: { run: { font, size: 22 } },
        title: { run: { font, size: 40, bold: true, color: "1F3763" } },
        heading1: { run: { font, size: 32, bold: true, color: "2B579A" } },
        heading2: { run: { font, size: 28, bold: true, color: "2B579A" } },
        heading3: { run: { font, size: 24, bold: true, color: "2B579A" } }
      }
    },
    numbering: { config: [{ reference: "office-numbered", levels: [{ level: 0, format: d.LevelFormat.DECIMAL, text: "%1.", alignment: d.AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] }] },
    sections: [{ properties: { page: { size: args.orientation === "landscape" ? { width: 11906, height: 16838, orientation: d.PageOrientation.LANDSCAPE } : "A4" } }, children }]
  });
  return await d.Packer.toBuffer(doc);
}

async function makePdf(args) {
  const PDFDocument = load("pdfkit");
  const fontPath = findPdfFont();
  if (!fontPath) throw new Error("未找到中文字体，无法创建 PDF");
  const doc = new PDFDocument({ size: "A4", layout: args.orientation === "landscape" ? "landscape" : "portrait", margin: 50, info: { Title: text(args.title), Creator: "Blubbo" } });
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  doc.registerFont("cjk", fontPath);
  doc.registerFont("latin", "Helvetica");
  const fontCache = new Map();
  doc.font("cjk");
  const cjkFont = doc._font?.font;
  const hasGlyph = (ch) => {
    if (ch === "\n" || ch === "\r" || ch === "\t") return true;
    if (!fontCache.has(ch)) {
      let ok = true;
      try { ok = Boolean(cjkFont?.hasGlyphForCodePoint?.(ch.codePointAt(0))); } catch {}
      fontCache.set(ch, ok);
    }
    return fontCache.get(ch);
  };
  const full = (() => { for (const ch of "A0中") if (!hasGlyph(ch)) return false; return true; })();

  // Split mixed text only when the chosen CJK font lacks Latin glyphs.
  function runs(value) {
    const s = text(value).replace(/\*\*([^*]+)\*\*/g, "$1");
    if (full) return [{ font: "cjk", text: s }];
    const out = [];
    for (const ch of s) {
      const f = hasGlyph(ch) ? "cjk" : "latin";
      if (out.length && out[out.length - 1].font === f) out[out.length - 1].text += ch;
      else out.push({ font: f, text: ch });
    }
    return out.length ? out : [{ font: "cjk", text: "" }];
  }
  function write(value, options = {}) {
    const rs = runs(value);
    rs.forEach((r, i) => {
      doc.font(r.font).text(r.text, { ...options, continued: i < rs.length - 1 });
    });
  }
  const width = () => doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const ensure = (h) => {
    if (doc.y + h > doc.page.height - doc.page.margins.bottom) doc.addPage();
  };
  const left = () => { doc.x = doc.page.margins.left; };

  if (args.title) {
    doc.fillColor("#1F3763").fontSize(24);
    write(args.title, { align: "center", paragraphGap: 12 });
    doc.moveDown(.6);
  }
  let number = 0;
  for (const b of documentBlocks(args)) {
    const type = b.type || "paragraph";
    if (type !== "numbered") number = 0;
    left();
    if (type === "heading") {
      const size = [20, 17, 14][Math.min(3, Math.max(1, Number(b.level) || 1)) - 1];
      ensure(size * 2.5);
      doc.moveDown(.35);
      doc.fillColor("#B30B00").fontSize(size);
      write(b.text);
      doc.moveDown(.4);
    } else if (type === "bullets" || type === "numbered") {
      doc.fillColor("#222222").fontSize(12);
      for (const item of list(b.items, "items")) {
        ensure(22);
        const prefix = type === "numbered" ? (++number) + ". " : "• ";
        doc.x = doc.page.margins.left + 12;
        write(prefix + display(item), { width: width() - 12, lineGap: 3 });
        doc.moveDown(.25);
      }
    } else if (type === "table") {
      const rows = list(b.rows, "rows");
      if (!rows.length) continue;
      const cols = Math.max(1, ...rows.map((r) => Array.isArray(r) ? r.length : 1));
      const cw = width() / cols;
      rows.forEach((r, ri) => {
        const vals = Array.from({ length: cols }, (_, ci) => display(Array.isArray(r) ? r[ci] : r).replace(/\*\*/g, ""));
        doc.fontSize(10.5);
        const measure = (v) => {
          // Conservative wrapping estimate for mixed scripts.
          const lines = v.split("\n");
          let count = 0;
          for (const line of lines) {
            let w = 0;
            for (const ch of line) w += /[^\u0000-\u00ff]/.test(ch) ? 10.5 : 6.2;
            count += Math.max(1, Math.ceil(w / Math.max(10, cw - 12)));
          }
          return count;
        };
        const h = Math.max(...vals.map(measure)) * 14 + 12;
        ensure(h);
        const y = doc.y;
        const x = doc.page.margins.left;
        vals.forEach((v, ci) => {
          doc.save().rect(x + ci * cw, y, cw, h).fillAndStroke(ri === 0 ? "#B30B00" : ri % 2 ? "#FFFFFF" : "#F6F6F6", "#DDDDDD").restore();
          // Render table cell with manual character wrapping to keep positions independent.
          doc.fillColor(ri === 0 ? "#FFFFFF" : "#222222").fontSize(10.5);
          let cy = y + 6;
          for (const line of v.split("\n")) {
            let currentLine = "";
            let lw = 0;
            const flush = () => {
              let cx = x + ci * cw + 6;
              for (const run of runs(currentLine)) {
                doc.font(run.font);
                doc.text(run.text, cx, cy, { lineBreak: false });
                cx += doc.widthOfString(run.text);
              }
              cy += 14;
              currentLine = "";
              lw = 0;
            };
            for (const ch of line) {
              const f = runs(ch)[0].font;
              doc.font(f);
              const w = doc.widthOfString(ch);
              if (lw + w > cw - 12 && currentLine) flush();
              currentLine += ch; lw += w;
            }
            flush();
          }
        });
        doc.x = x;
        doc.y = y + h;
      });
      left();
      doc.moveDown(.7);
    } else if (type === "pagebreak") {
      doc.addPage();
    } else {
      doc.fillColor("#222222").fontSize(12);
      if (!text(b.text)) doc.moveDown(.5);
      else {
        write(b.text, { lineGap: 3 });
        doc.moveDown(.45);
      }
    }
  }
  doc.end();
  return await done;
}

function pageIndexes(spec, count) {
  if (spec == null || spec === "") return Array.from({ length: count }, (_, i) => i);
  const parts = Array.isArray(spec) ? spec : String(spec).split(/[,，]/);
  const out = [];
  for (const part of parts) {
    const s = String(part).trim();
    const m = s.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) throw new Error("无效的页码范围：" + s);
    const a = Number(m[1]), b = Number(m[2] || m[1]);
    if (a < 1 || b < a || b > count) throw new Error("页码超出范围：" + s + "（共 " + count + " 页）");
    for (let i = a; i <= b; i++) out.push(i - 1);
  }
  return out;
}

export function registerOfficeTools({ tools, toolRegistry, conv, settings, sendEvent, signal, bot, fileTracker, checkpoint = null, planMode = false }) {
  const disabled = new Set(settings?.globalDisabledPlugins || []);
  function enabled(id) { return !disabled.has(id); }

  const base = conv.workspacePath || path.join(DATA_DIR, "tmp", "office-output");
  function target(input, ext, writing = false) {
    if (conv.workspacePath) {
      try {
        if (!fs.statSync(conv.workspacePath).isDirectory()) throw new Error();
      } catch {
        throw new Error("当前工作区文件夹不存在或无法访问：" + conv.workspacePath + "。请重新选择项目文件夹。");
      }
    }
    if (!input || typeof input !== "string") throw new Error("请提供文件路径 path");
    let p = input.trim();
    if (writing) {
      const actual = path.extname(p).toLowerCase();
      if (!actual) p += "." + ext;
      else if (actual !== "." + ext) throw new Error("输出文件必须使用 ." + ext + " 扩展名");
    } else if (path.extname(p).toLowerCase() !== "." + ext) {
      throw new Error("此工具只能读取 ." + ext + " 文件");
    }
    return resolveWorkspaceTarget(base, p);
  }

  async function authorize(p, writing) {
    const accessConv = conv.workspacePath ? conv : { ...conv, workspacePath: base };
    // When there is no project, only the dedicated output directory is allowed unless
    // the normal sandbox permits another location.
    let guard = checkFileAccess(p, accessConv, writing ? "写入" : "读取");
    if (!guard.ok && !conv.workspacePath) {
      const normal = checkFileAccess(p, conv, writing ? "写入" : "读取");
      if (normal.ok) guard = normal;
    }
    if (!guard.ok) {
      logSandboxBlock(conv, guard.error);
      throw new Error(guard.error);
    }
    const ok = await gateOfficeFile({ conv: accessConv, settings, sendEvent, signal, bot, target: p, write: writing, toolName: writing ? "office_write" : "office_read" });
    if (!ok) throw new Error("用户拒绝访问该文件");
    if (!writing) {
      if (!fs.existsSync(p) || !fs.statSync(p).isFile()) throw new Error("文件不存在：" + p);
      if (fs.statSync(p).size > 80 * 1024 * 1024) throw new Error("文件过大，无法处理（上限 80MB）");
    }
  }

  async function output(args, ext) {
    const p = target(args.path, ext, true);
    await authorize(p, true);
    if (fs.existsSync(p) && !args.overwrite) throw new Error("文件已存在：" + p + "。如需覆盖请设置 overwrite 为 true，或使用其他文件名。");
    return p;
  }

  async function save(p, buffer, tool) {
    if (signal?.aborted) throw new Error("已停止");
    const existed = fs.existsSync(p);
    if (existed && settings?.confirmOverwriteWithDiff === true) {
      let diff = null;
      try { diff = await summarizeFileDiff(path.basename(p), fs.readFileSync(p), buffer); } catch {}
      const ok = await gateOfficeFile({ conv, settings, sendEvent, signal, bot, target: p, write: true, toolName: tool, diff, forceAsk: true });
      if (!ok) throw new Error("用户拒绝覆盖该办公文件");
    }
    if (checkpoint) checkpoint.captureBefore(p);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const temp = p + "." + process.pid + "." + Math.random().toString(36).slice(2) + ".tmp";
    try {
      fs.writeFileSync(temp, buffer);
      fs.renameSync(temp, p);
      if (checkpoint) checkpoint.captureAfter(p, tool);
    } finally {
      try { if (fs.existsSync(temp)) fs.unlinkSync(temp); } catch {}
    }
    const result = { ok: true, path: p, size: buffer.length };
    try {
      if (fileTracker) {
        const chip = fileTracker.add(p, existed ? "modified" : "created", tool);
        result.files = chip ? [chip] : [];
      }
    } catch (err) { result.filesNote = "登记生成文件失败：" + err.message; }
    return result;
  }

  const registered = [];
  function add(pluginIndex, name, description, properties, required, run) {
    if (planMode && !name.startsWith("read_")) return;
    const plugin = OFFICE_PLUGINS[pluginIndex];
    if (!enabled(plugin.id)) return;
    if (activeBotFilter && !activeBotFilter(plugin.id)) return;
    const fullName = "plugin__" + plugin.id + "__" + name;
    tools.push({ fullName, source: "plugin", sourceName: plugin.name, description, parameters: obj(properties, required) });
    toolRegistry.set(fullName, { kind: "plugin", sourceName: plugin.name, displayName: name, run });
    registered.push(fullName);
  }
  // Per-bot switches: the migrating store adds every office plugin to existing and new bots.
  const activeBotFilter = (id) => (bot?.enabledPluginIds || []).includes(id);

  const readTool = (index, ext, label, reader = null) => add(index, "read_" + ext, "读取并提取 " + label + " 文件内容。", { path: str }, ["path"], async (args) => {
    const p = target(args.path, ext);
    await authorize(p, false);
    const buffer = await fs.promises.readFile(p);
    const result = reader ? await reader(buffer, p) : await extractText(buffer, undefined, p);
    return { ok: true, path: p, ...result };
  });

  add(0, "create_pptx", "离线创建 PowerPoint 演示文稿 (.pptx)，无需安装 Office 或 Python。每页可包含标题、要点、正文、表格和演讲备注。", {
    ...outProps("pptx"), title: str,
    layout: { type: "string", enum: ["wide", "standard"] },
    accentColor: { type: "string", description: "主题色十六进制，如 C43E1C" },
    slides: arr(obj({
      title: str, subtitle: str,
      layout: { type: "string", enum: ["cover", "content"] },
      bullets: arr(str), content: str, table, notes: str
    }, ["title"]))
  }, ["path", "slides"], async (a) => save(await output(a, "pptx"), await makePptx(a), "create_pptx"));
  readTool(0, "pptx", "PowerPoint");

  const sheetProps = (editing) => obj({
    name: { type: "string", description: "工作表名称" },
    rows: arr(arr(cell), "二维数组。以 = 开头的字符串会保存为 Excel 公式；单元格也可以是包含格式的对象。"),
    header: { type: "boolean", description: "是否将首行设为表头样式，创建时默认 true" },
    headerRow: { type: "integer" },
    startRow: { type: "integer", description: "开始写入的行号，从 1 开始" },
    ...(editing ? {
      append: { type: "boolean", description: "将 rows 追加到工作表末尾" },
      renameTo: str
    } : {}),
    columnWidths: arr({ type: "number" }),
    merges: arr(str, "合并范围，如 A1:C1"),
    cells: arr({ type: "object", properties: { cell: { type: "string", description: "单元格地址，如 B2" }, ...cell.anyOf[4].properties }, required: ["cell"] }),
    freezeHeader: { type: "boolean" },
    autoFilter: { type: "boolean" },
    orientation: { type: "string", enum: ["portrait", "landscape"] },
    fitToPage: { type: "boolean" }
  });

  add(1, "create_xlsx", "离线创建 Excel 工作簿 (.xlsx)，支持多个工作表、公式和单元格样式。无需安装 Office 或 Python。", {
    ...outProps("xlsx"), sheets: arr(sheetProps(false))
  }, ["path", "sheets"], async (a) => save(await output(a, "xlsx"), await makeXlsx(a), "create_xlsx"));

  readTool(1, "xlsx", "Excel", async (buffer) => {
    const ExcelJS = excelApi();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    let truncated = false;
    const sheets = wb.worksheets.map((ws) => {
      const rows = [];
      let n = 0;
      ws.eachRow({ includeEmpty: true }, (row, rowNumber) => {
        if (n++ >= 300) { truncated = true; return; }
        const values = [];
        row.eachCell({ includeEmpty: true }, (c, col) => {
          if (col > 100) { truncated = true; return; }
          const v = c.value;
          let value = v;
          if (v && typeof v === "object") {
            if (v.formula || v.sharedFormula) value = { formula: "=" + String(v.formula || c.formula || ""), result: v.result ?? null };
            else if (v instanceof Date) value = v.toISOString();
            else if (v.richText) value = v.richText.map((r) => r.text).join("");
            else if (v.text != null) value = v.text;
          }
          values[col - 1] = value ?? null;
        });
        rows.push(Array.from({ length: values.length }, (_, i) => values[i] ?? null));
      });
      return { name: ws.name, rowCount: ws.rowCount, rows };
    });
    return { sheets, truncated };
  });

  add(1, "edit_xlsx", "离线编辑现有 Excel 工作簿，保留其他内容。默认修改原文件；提供 outputPath 可另存为新文件。", {
    path: str,
    outputPath: { type: "string", description: "可选的另存路径" },
    overwrite: { type: "boolean", description: "另存时是否覆盖已存在的目标文件" },
    sheets: arr(sheetProps(true)),
    deleteSheets: arr(str)
  }, ["path"], async (a) => {
    const p = target(a.path, "xlsx");
    await authorize(p, false);
    const destination = a.outputPath ? await output({ path: a.outputPath, overwrite: a.overwrite }, "xlsx") : p;
    if (!a.outputPath) await authorize(p, true);
    return save(destination, await makeXlsx(a, p), "edit_xlsx");
  });

  add(2, "create_docx", "离线创建 Word 文档 (.docx)，支持标题、段落、列表和表格。无需安装 Office 或 Python。", {
    ...outProps("docx"), title: str, blocks,
    content: { type: "string", description: "可选：简单的 Markdown 文本，与 blocks 二选一" },
    orientation: { type: "string", enum: ["portrait", "landscape"] }
  }, ["path"], async (a) => save(await output(a, "docx"), await makeDocx(a), "create_docx"));
  readTool(2, "docx", "Word", async (buffer) => {
    const m = load("mammoth");
    const r = await m.extractRawText({ buffer });
    const value = String(r.value || "");
    return { text: value.slice(0, 60000), truncated: value.length > 60000 };
  });

  add(3, "create_pdf", "离线创建 PDF 文档，支持中文、标题、段落、列表和表格。无需安装 Office 或 Python。", {
    ...outProps("pdf"), title: str, blocks,
    content: { type: "string", description: "可选：简单的 Markdown 文本，与 blocks 二选一" },
    orientation: { type: "string", enum: ["portrait", "landscape"] }
  }, ["path"], async (a) => save(await output(a, "pdf"), await makePdf(a), "create_pdf"));
  readTool(3, "pdf", "PDF", async (buffer, p) => {
    try {
      const pdfParse = load("pdf-parse/lib/pdf-parse.js");
      const r = await pdfParse(buffer);
      const value = String(r.text || "").trim();
      if (value) return { text: value.slice(0, 60000), truncated: value.length > 60000, pages: r.numpages };
    } catch {}
    return await extractText(buffer, "application/pdf", p);
  });

  add(3, "merge_pdf", "按顺序合并多个 PDF 文件。", {
    ...outProps("pdf"), paths: arr(str, "要合并的 PDF 路径，至少两个")
  }, ["path", "paths"], async (a) => {
    const { PDFDocument } = load("pdf-lib");
    const paths = list(a.paths, "paths");
    if (paths.length < 2) throw new Error("请提供至少两个 PDF 文件");
    const dest = await output(a, "pdf");
    const merged = await PDFDocument.create();
    for (const item of paths) {
      const p = target(item, "pdf");
      await authorize(p, false);
      const src = await PDFDocument.load(await fs.promises.readFile(p));
      const pages = await merged.copyPages(src, src.getPageIndices());
      pages.forEach((pg) => merged.addPage(pg));
    }
    return { ...(await save(dest, Buffer.from(await merged.save()), "merge_pdf")), pages: merged.getPageCount() };
  });

  add(3, "split_pdf", "提取 PDF 指定页面并保存为新文件；设置 eachPage 为 true 时，每一页分别保存为一个 PDF。页码从 1 开始。", {
    path: str,
    outputPath: { type: "string", description: "输出 PDF 路径；省略时根据原文件名生成" },
    pages: { type: "string", description: "页码或范围，如 1-3,5；省略表示全部页面" },
    eachPage: { type: "boolean" },
    overwrite: { type: "boolean" }
  }, ["path"], async (a) => {
    const { PDFDocument } = load("pdf-lib");
    const p = target(a.path, "pdf");
    await authorize(p, false);
    const src = await PDFDocument.load(await fs.promises.readFile(p));
    const indexes = pageIndexes(a.pages, src.getPageCount());
    const stem = p.slice(0, -path.extname(p).length);
    const groups = a.eachPage ? indexes.map((i) => [i]) : [indexes];
    if (groups.length > 200) throw new Error("一次最多拆分为 200 个文件");
    const planned = [];
    const baseOut = a.outputPath ? resolveWorkspaceTarget(base, a.outputPath) : stem + "_拆分.pdf";
    for (let i = 0; i < groups.length; i++) {
      const out = a.eachPage ? baseOut.replace(/\.pdf$/i, "") + "_" + (groups[i][0] + 1) + ".pdf" : baseOut;
      planned.push(await output({ path: out, overwrite: a.overwrite }, "pdf"));
    }
    const results = [];
    for (let i = 0; i < groups.length; i++) {
      const doc = await PDFDocument.create();
      const copied = await doc.copyPages(src, groups[i]);
      copied.forEach((pg) => doc.addPage(pg));
      results.push(await save(planned[i], Buffer.from(await doc.save()), "split_pdf"));
    }
    return { ok: true, files: results.flatMap((r) => r.files || []), paths: results.map((r) => r.path) };
  });

  return registered;
}


export function officePrompt(registered) {
  if (!registered?.length) return "";
  const plugins = OFFICE_PLUGINS.filter((p) => registered.some((t) => t.startsWith("plugin__" + p.id + "__")));
  return "\n\n已启用免费内置办公插件：" + plugins.map((p) => p.name).join("、") +
    "。创建、读取或编辑 PPT/PPTX、Excel/XLSX、Word/DOCX、PDF 时，优先使用这些插件提供的 create_*、read_*、edit_xlsx、merge_pdf、split_pdf 工具，" +
    "不要先编写临时脚本或调用外部程序。这些工具完全离线，无需安装 Office 或 Python，生成的文件会自动加入资料库。";
}

export function officePluginTools(pluginId) {
  const tools = [];
  registerOfficeTools({
    tools, toolRegistry: new Map(), conv: {}, settings: {},
    sendEvent: () => {}, signal: undefined, bot: { enabledPluginIds: [pluginId] }, fileTracker: null
  });
  return tools.map((t) => {
    const name = t.fullName.split("__").pop();
    return {
      name, fullName: t.fullName, pluginId, pluginName: t.sourceName,
      description: t.description, parameters: t.parameters, contextual: true,
      execute: async () => ({ error: "此办公工具需要在对话中使用" })
    };
  });
}
