import path from "node:path";
import { getConversations, saveConversations, getBots, getModels, uid } from "./store.js";
import { getFile, readFileBuffer } from "./files.js";
import { zipSync } from "./zip-lite.js";
import { compactedPrefix } from "./context.js";

const SECRET_KEY = /^(api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|secret|password|passwd|authorization|credential|private[_-]?key|token)$/i;
const SECRET_TEXT = [
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  /\bAIza[A-Za-z0-9_-]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi
];

function redactText(value) {
  let s = String(value ?? "");
  for (const re of SECRET_TEXT) s = s.replace(re, "[已移除密钥]");
  s = s.replace(/((?:api[_-]?key|access[_-]?token|client[_-]?secret|password|secret)\s*[:=]\s*)(["']?)[^\s"'&,}]{4,}\2/gi, "$1[已移除密钥]");
  return s;
}

function redact(value, key = "") {
  if (SECRET_KEY.test(key)) return "[已移除密钥]";
  if (typeof value === "string") {
    if (key === "dataUrl" && value.startsWith("data:")) return value;
    return redactText(value);
  }
  if (Array.isArray(value)) return value.map((v) => redact(v));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = redact(v, k);
    return out;
  }
  return value;
}

function safeName(name) {
  return String(name || "file").replace(/[\\/:*?"<>|\r\n]+/g, "_").slice(0, 80) || "file";
}

function collectFileIds(value, ids) {
  if (!value) return;
  if (Array.isArray(value)) { value.forEach((v) => collectFileIds(v, ids)); return; }
  if (typeof value === "object") {
    if (typeof value.fileId === "string") ids.add(value.fileId);
    for (const v of Object.values(value)) if (v && typeof v === "object") collectFileIds(v, ids);
  }
}

function messageText(m) {
  if (typeof m.content === "string") return m.content;
  if (Array.isArray(m.content)) return m.content.map((p) => typeof p === "string" ? p : (p?.text || "")).join("\n");
  return String(m.content || "");
}

function roleLabel(m, bots) {
  if (m.role === "user") return "用户";
  const bot = bots.find((b) => b.id === m.botId);
  return bot?.name || m.botName || "助手";
}

export function buildConversationExport(id) {
  const conv = getConversations().find((c) => c.id === id);
  if (!conv) return null;
  const bots = getBots();
  const models = getModels();
  const model = models.find((m) => m.id === conv.modelId);
  const ids = new Set();
  collectFileIds(conv.messages || [], ids);
  const attachments = [];
  const missing = [];
  for (const fileId of ids) {
    const meta = getFile(fileId);
    const data = readFileBuffer(fileId);
    if (!meta || !data) { missing.push(fileId); continue; }
    const filename = "attachments/" + safeName(fileId) + "-" + safeName(meta.name);
    attachments.push({ fileId, name: meta.name, filename, buffer: data.buffer, mimeType: meta.mimeType });
  }

  const exportedMessages = (conv.messages || []).map((m) => {
    const copy = redact(structuredClone(m));
    const stripData = (arr) => {
      if (!Array.isArray(arr)) return;
      for (const item of arr) {
        if (item && typeof item === "object" && typeof item.dataUrl === "string") delete item.dataUrl;
      }
    };
    stripData(copy.images);
    stripData(copy.attachments);
    stripData(copy.media);
    return copy;
  });

  const payload = {
    app: "blubbo",
    kind: "conversation",
    exportedAt: new Date().toISOString(),
    conversation: {
      id: conv.id,
      title: redactText(conv.title || "新对话"),
      botId: conv.botId || "",
      botName: bots.find((b) => b.id === conv.botId)?.name || "",
      modelName: model ? (model.displayName || model.modelName || "") : "",
      projectId: conv.projectId || null,
      isGroup: Boolean(conv.isGroup),
      createdAt: conv.createdAt,
      updatedAt: conv.updatedAt,
      messages: exportedMessages,
      ...(conv.contextSummary ? { contextSummary: redact(conv.contextSummary) } : {})
    },
    attachments: attachments.map(({ buffer, ...a }) => a),
    missingAttachments: missing,
    note: "此导出只包含这一段对话及其附件，不包含 API 密钥、模型配置或其他对话。"
  };

  const lines = [
    "# " + payload.conversation.title,
    "",
    "- 导出时间：" + payload.exportedAt,
    "- 智能体：" + (payload.conversation.botName || "未指定"),
    "- 模型：" + (payload.conversation.modelName || "未指定"),
    "",
    payload.note,
    ""
  ];
  if (conv.contextSummary?.summary) {
    lines.push("## 上下文摘要", "", redactText(conv.contextSummary.summary), "");
  }
  for (const m of conv.messages || []) {
    lines.push("## " + roleLabel(m, bots) + (m.createdAt ? " · " + m.createdAt : ""), "");
    lines.push(redactText(messageText(m)) || "（无文字）", "");
    for (const a of [...(m.attachments || []), ...(m.images || []), ...(m.media || [])]) {
      const found = attachments.find((x) => x.fileId === a.fileId);
      lines.push("- 附件：" + redactText(a.name || a.fileId || "文件") + (found ? "（" + found.filename + "）" : "（文件不可用）"));
    }
    if ((m.attachments || m.images || m.media)) lines.push("");
  }
  return { conv, payload, markdown: lines.join("\n"), attachments };
}

function downloadName(title, ext) {
  const base = safeName(title || "conversation").replace(/\.+$/, "") || "conversation";
  return base + "." + ext;
}

export function registerConversationExportRoutes(app) {
  app.get("/api/conversations/:id/export", (req, res) => {
    const built = buildConversationExport(req.params.id);
    if (!built) return res.status(404).json({ error: "对话不存在" });
    const format = String(req.query.format || "markdown");
    const title = built.payload.conversation.title;
    if (format === "json") {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(downloadName(title, "json")));
      return res.send(JSON.stringify(built.payload, null, 2));
    }
    if (format === "zip") {
      const entries = {
        "conversation.md": built.markdown,
        "conversation.json": JSON.stringify(built.payload, null, 2)
      };
      for (const a of built.attachments) entries[a.filename] = a.buffer;
      const zip = zipSync(entries);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(downloadName(title, "zip")));
      return res.send(Buffer.from(zip));
    }
    if (format !== "markdown" && format !== "md") return res.status(400).json({ error: "不支持的导出格式" });
    res.setHeader("Content-Type", "text/markdown; charset=utf-8");
    res.setHeader("Content-Disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(downloadName(title, "md")));
    res.send(built.markdown);
  });
}

export function forkConversation(id, messageId) {
  const convs = getConversations();
  const source = convs.find((c) => c.id === id);
  if (!source) throw Object.assign(new Error("对话不存在"), { status: 404 });
  const messages = source.messages || [];
  const index = messages.findIndex((m) => m.id === messageId);
  if (index < 0) throw Object.assign(new Error("消息不存在"), { status: 404 });
  const copied = structuredClone(messages.slice(0, index + 1));
  const now = new Date().toISOString();
  const fork = {
    ...structuredClone(source),
    id: uid("conv"),
    title: String(source.title || "新对话").replace(/（分叉）$/, "") + "（分叉）",
    messages: copied,
    createdAt: now,
    updatedAt: now,
    forkedFrom: { conversationId: source.id, messageId, title: source.title || "" }
  };
  delete fork.archivedAt;
  delete fork.queuedMessages;
  delete fork.pendingApproval;
  const prefix = compactedPrefix(source);
  if (!prefix || prefix > copied.length) delete fork.contextSummary;
  return fork;
}

export function registerConversationForkRoute(app) {
  app.post("/api/conversations/:id/fork", (req, res) => {
    try {
      const messageId = String(req.body?.messageId || "");
      if (!messageId) return res.status(400).json({ error: "请选择要分叉的消息" });
      const fork = forkConversation(req.params.id, messageId);
      const convs = getConversations();
      convs.unshift(fork);
      saveConversations(convs);
      res.status(201).json(fork);
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  });
}
