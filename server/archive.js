import { getConversations, saveConversations, readJson, writeJson } from "./store.js";
import { listFiles, deleteFile } from "./files.js";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./store.js";

function fileIdsOf(conv) {
  const ids = new Set();
  const visit = (value) => {
    if (!value) return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (typeof value === "object") {
      if (typeof value.fileId === "string") ids.add(value.fileId);
      if (typeof value.id === "string" && value.id.startsWith("file_")) ids.add(value.id);
      for (const v of Object.values(value)) if (v && typeof v === "object") visit(v);
    }
  };
  visit(conv.messages || []);
  return ids;
}

export function purgeConversationFiles(conv, remaining) {
  const mine = fileIdsOf(conv);
  const others = new Set();
  for (const c of remaining) for (const id of fileIdsOf(c)) others.add(id);
  let removed = 0;
  for (const f of listFiles()) {
    const owned = f.conversationId === conv.id || mine.has(f.id);
    if (!owned) continue;
    if (f.conversationId && f.conversationId !== conv.id) continue;
    if (others.has(f.id)) continue;
    if (deleteFile(f.id)) removed++;
  }
  return removed;
}

function disableBoundTasks(conversationId) {
  const file = path.join(DATA_DIR, "tasks.json");
  if (!fs.existsSync(file)) return;
  const tasks = readJson("tasks.json", []);
  let changed = false;
  const next = tasks.map((t) => {
    if (t.lastConversationId === conversationId || t.conversationId === conversationId || t.targetConversationId === conversationId) {
      changed = true;
      return { ...t, enabled: false, pausedByArchive: true, lastConversationId: t.lastConversationId === conversationId ? t.lastConversationId : t.lastConversationId };
    }
    return t;
  });
  if (changed) writeJson("tasks.json", next);
}

export function archiveConversation(id) {
  const convs = getConversations();
  const conv = convs.find((c) => c.id === id);
  if (!conv) return null;
  if (!conv.archivedAt) conv.archivedAt = new Date().toISOString();
  saveConversations(convs);
  disableBoundTasks(id);
  return conv;
}

export function restoreConversation(id) {
  const convs = getConversations();
  const conv = convs.find((c) => c.id === id);
  if (!conv) return null;
  delete conv.archivedAt;
  saveConversations(convs);
  const tasks = readJson("tasks.json", []);
  let changed = false;
  const next = tasks.map((t) => {
    if (t.pausedByArchive && (t.lastConversationId === id || t.conversationId === id || t.targetConversationId === id)) {
      changed = true;
      const { pausedByArchive, ...rest } = t;
      return { ...rest, enabled: true };
    }
    return t;
  });
  if (changed) writeJson("tasks.json", next);
  return conv;
}

export function permanentlyDeleteConversations(ids) {
  const set = new Set(ids);
  const convs = getConversations();
  const removed = convs.filter((c) => set.has(c.id));
  const remaining = convs.filter((c) => !set.has(c.id));
  saveConversations(remaining);
  let files = 0;
  for (const conv of removed) files += purgeConversationFiles(conv, remaining);
  return { deleted: removed.length, filesRemoved: files };
}

export function listArchived() {
  return getConversations().filter((c) => c.archivedAt).map((c) => ({
    id: c.id,
    title: c.title || (c.isGroup ? "群聊" : "新对话"),
    isGroup: Boolean(c.isGroup),
    botId: c.botId || null,
    participantBotIds: c.participantBotIds || [],
    archivedAt: c.archivedAt,
    messageCount: c.messages?.length || 0
  })).sort((a, b) => new Date(b.archivedAt) - new Date(a.archivedAt));
}

export function registerArchiveRoutes(app) {
  app.get("/api/archive", (_req, res) => res.json(listArchived()));
  app.post("/api/conversations/:id/archive", (req, res) => {
    const conv = archiveConversation(req.params.id);
    if (!conv) return res.status(404).json({ error: "对话不存在" });
    res.json({ ok: true, id: conv.id, archivedAt: conv.archivedAt });
  });
  app.post("/api/conversations/:id/restore", (req, res) => {
    const conv = restoreConversation(req.params.id);
    if (!conv) return res.status(404).json({ error: "对话不存在" });
    res.json({ ok: true, id: conv.id });
  });
  app.post("/api/archive/delete", (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    const archived = new Set(listArchived().map((c) => c.id));
    const targets = ids.filter((id) => archived.has(id));
    res.json({ ok: true, ...permanentlyDeleteConversations(targets) });
  });
  app.delete("/api/archive", (_req, res) => {
    const ids = listArchived().map((c) => c.id);
    res.json({ ok: true, ...permanentlyDeleteConversations(ids) });
  });
}
