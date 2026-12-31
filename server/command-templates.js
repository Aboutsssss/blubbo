import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, writeJson, getConversations } from "./store.js";
import { getProjects } from "./projects.js";
import { checkFileAccess } from "./sandbox.js";

const RESERVED = new Set(["compact", "review", "image", "img", "video", "vid", "skin"]);
const NAME = /^[\p{L}\p{N}_-]{1,40}$/u;
const DEFAULTS = [
  { name: "explain", description: "解释代码或概念", content: "请用浅显的语言解释以下内容，并给出一个简单示例：\n{{input}}" },
  { name: "translate", description: "翻译内容", content: "请将以下内容翻译成英文；如果原文是英文，请翻译成中文。只输出译文：\n{{input}}" },
  { name: "tests", description: "为代码编写测试", content: "请为以下代码或功能编写测试，覆盖正常情况、边界情况和错误情况：\n{{input}}" }
];
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

function validate(list) {
  if (!Array.isArray(list) || list.length > 100) throw fail("最多可保存 100 个命令模板");
  const seen = new Set();
  return list.map(t => {
    const name = String(t?.name || "").trim().replace(/^\//, "").toLowerCase();
    if (!NAME.test(name)) throw fail("命令名称只能包含文字、数字、下划线和连字符，长度为 1 到 40 个字符");
    if (RESERVED.has(name)) throw fail("/" + name + " 是内置命令，请使用其他名称");
    if (seen.has(name)) throw fail("命令名称重复：/" + name);
    seen.add(name);
    const content = String(t?.content || "").trim();
    if (!content || content.length > 10000) throw fail("/" + name + " 的模板内容不能为空，且不能超过 10000 个字符");
    return { name, description: String(t?.description || "").trim().slice(0, 200), content };
  });
}
function personal() {
  const file = path.join(DATA_DIR, "command-templates.json");
  if (!fs.existsSync(file)) return structuredClone(DEFAULTS);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
function within(root, target) {
  const rel = path.relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
}
function projectTemplates(conv) {
  if (!conv?.workspacePath) return [];
  try {
    const root = fs.realpathSync(conv.workspacePath);
    let dir = root;
    for (const part of [".blubbo", "commands"]) {
      dir = path.join(dir, part);
      const st = fs.lstatSync(dir);
      if (!st.isDirectory() || st.isSymbolicLink()) return [];
    }
    if (!within(root, fs.realpathSync(dir))) return [];
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name))) {
      if (out.length >= 100) break;
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const name = entry.name.slice(0, -3).toLowerCase();
      if (!NAME.test(name) || RESERVED.has(name)) continue;
      const file = path.join(dir, entry.name);
      try {
        if (!checkFileAccess(file, conv, "读取").ok) continue;
        const st = fs.lstatSync(file);
        if (!st.isFile() || st.size > 40000) continue;
        let content = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
        let description = "";
        const front = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
        if (front) {
          description = (front[1].match(/^description:\s*(.*)$/m)?.[1] || "").trim().replace(/^["']|["']$/g, "");
          content = content.slice(front[0].length);
        }
        content = content.trim();
        if (!content || content.length > 10000) continue;
        out.push({ name, description: description || "项目命令模板", content: content, source: "project" });
      } catch {}
    }
    return out;
  } catch { return []; }
}
export function listCommandTemplates(conv) {
  const map = new Map();
  for (const t of personal()) map.set(t.name, { ...t, source: "personal" });
  for (const t of projectTemplates(conv)) map.set(t.name, t);
  return [...map.values()];
}
export function expandCommandTemplate(conv, text) {
  const m = String(text || "").match(/^\s*\/([\p{L}\p{N}_-]{1,40})(?:\s+([\s\S]*))?$/u);
  if (!m) return null;
  const template = listCommandTemplates(conv).find(t => t.name === m[1].toLowerCase());
  if (!template) return null;
  const input = (m[2] || "").trim();
  const positional = [...input.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(x => x[1] ?? x[2] ?? x[3]);
  let hasPlaceholder = false;
  let content = template.content.replace(/\{\{\s*(input|[1-9])\s*\}\}|\$ARGUMENTS\b/g, (_all, key) => {
    hasPlaceholder = true;
    if (!key || key === "input") return input;
    return positional[Number(key) - 1] || "";
  });
  if (!hasPlaceholder && input) content += "\n\n" + input;
  return { name: template.name, content, source: template.source };
}

function conversationContext(req) {
  const id = req.query.conversationId;
  const conv = id ? getConversations().find(c => c.id === id) : null;
  if (conv) return conv;
  const project = req.query.projectId ? getProjects().find(p => p.id === req.query.projectId) : null;
  return project ? { workspacePath: project.folderPath, projectId: project.id } : null;
}
export function registerCommandTemplateRoutes(app) {
  app.get("/api/command-templates", (req, res) => {
    try {
      const conv = conversationContext(req);
      res.json({ personal: personal(), available: listCommandTemplates(conv) });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
  app.put("/api/command-templates", (req, res) => {
    let same = true;
    try { if (req.headers.origin) same = new URL(req.headers.origin).host === req.headers.host; } catch { same = false; }
    if (!same || req.headers["x-blubbo-project"] !== "1") return res.status(403).json({ error: "不允许修改命令模板" });
    try {
      const list = validate(req.body?.templates);
      writeJson("command-templates.json", list);
      const conv = conversationContext(req);
      res.json({ personal: list, available: listCommandTemplates(conv) });
    } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
  });
}
