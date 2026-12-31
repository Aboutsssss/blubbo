import { inspectLinkedFile } from "./files.js";
import { readJson, writeJson, getConversations } from "./store.js";

function fileIdsOfMessage(m) {
  const ids = [];
  for (const a of [...(m.images || []), ...(m.attachments || []), ...(m.media || []), ...(m.generatedFiles || [])]) {
    if (a?.fileId) ids.push(a.fileId);
  }
  return ids;
}

export function backfillFileBots() {
  const files = readJson("files.json", []);
  if (!files.some((f) => !f.botId)) return 0;
  const convs = getConversations();
  const byConv = new Map(convs.map((c) => [c.id, c]));
  const byFile = new Map();
  for (const c of convs) {
    for (const m of c.messages || []) {
      for (const id of fileIdsOfMessage(m)) {
        if (!byFile.has(id)) byFile.set(id, { conversationId: c.id, botId: m.botId || c.botId || null });
      }
    }
  }
  let changed = 0;
  for (const f of files) {
    if (f.botId) continue;
    const conv = f.conversationId ? byConv.get(f.conversationId) : null;
    const ref = byFile.get(f.id);
    const botId = conv?.botId || ref?.botId || null;
    if (!botId) continue;
    f.botId = botId;
    if (!f.conversationId && ref?.conversationId) f.conversationId = ref.conversationId;
    changed++;
  }
  if (changed) writeJson("files.json", files);
  return changed;
}

export function botLibraryFiles(botId) {
  backfillFileBots();
  const files = readJson("files.json", []);
  const convs = getConversations();
  const titles = new Map(convs.map((c) => [c.id, c.title]));
  const referenced = new Set();
  for (const c of convs) {
    const belongs = c.botId === botId || (c.participantBotIds || []).includes(botId);
    if (!belongs) continue;
    for (const m of c.messages || []) {
      if (c.isGroup && m.role === "assistant" && m.botId && m.botId !== botId) continue;
      for (const id of fileIdsOfMessage(m)) referenced.add(id);
    }
  }
  return files
    .filter((f) => f.botId === botId || referenced.has(f.id))
    .map((f) => ({ ...inspectLinkedFile(f), conversationTitle: titles.get(f.conversationId) || "" }))
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
}
