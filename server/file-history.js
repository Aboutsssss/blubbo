import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DATA_DIR, ensureDir, uid, getConversations, saveConversations } from "./store.js";
import { checkSensitivePath } from "./sandbox.js";
import { extractText } from "./files.js";
import { snapshotTree } from "./generated-files.js";

const CHECKPOINTS_ROOT = path.join(DATA_DIR, "checkpoints");
const MAX_BLOB_BYTES = 5 * 1024 * 1024;
const MAX_CONV_BYTES = 50 * 1024 * 1024;
const MAX_CMD_SNAPSHOT_FILE = 1024 * 1024;
const MAX_CMD_SNAPSHOT_FILES = 400;
const MAX_CMD_SNAPSHOT_TOTAL = 15 * 1024 * 1024;
const MAX_DIFF_BYTES = 200 * 1024;

function safeConvId(convId) {
  return String(convId || "default").replace(/[^a-zA-Z0-9_-]/g, "_");
}
function convDir(convId) { return path.join(CHECKPOINTS_ROOT, safeConvId(convId)); }
function blobsDir(convId) { return path.join(convDir(convId), "blobs"); }
function indexFile(convId) { return path.join(convDir(convId), "index.json"); }

export function listCheckpoints(convId) {
  const f = indexFile(convId);
  if (!fs.existsSync(f)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(f, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function saveCheckpoints(convId, list) {
  ensureDir(convDir(convId));
  const tmp = indexFile(convId) + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, indexFile(convId));
}

function writeBlob(convId, buffer) {
  if (!buffer || buffer.length > MAX_BLOB_BYTES) return null;
  const dir = blobsDir(convId);
  ensureDir(dir);
  const hash = crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 24) + "_" + buffer.length;
  const p = path.join(dir, hash);
  if (!fs.existsSync(p)) fs.writeFileSync(p, buffer);
  pruneBlobs(convId);
  return hash;
}

function readBlob(convId, hash) {
  if (!hash) return null;
  const p = path.join(blobsDir(convId), path.basename(hash));
  if (!fs.existsSync(p)) return null;
  return fs.readFileSync(p);
}

function pruneBlobs(convId) {
  try {
    const dir = blobsDir(convId);
    if (!fs.existsSync(dir)) return;
    const entries = fs.readdirSync(dir).map((name) => {
      const p = path.join(dir, name);
      const st = fs.statSync(p);
      return { name, p, size: st.size, mtimeMs: st.mtimeMs };
    });
    let total = entries.reduce((a, b) => a + b.size, 0);
    if (total <= MAX_CONV_BYTES) return;
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const e of entries) {
      if (total <= MAX_CONV_BYTES * 0.8) break;
      try { fs.unlinkSync(e.p); total -= e.size; } catch {}
    }
  } catch {}
}

function isBinaryBuffer(buf) {
  if (!buf || !buf.length) return false;
  const len = Math.min(buf.length, 4096);
  for (let i = 0; i < len; i++) if (buf[i] === 0) return true;
  return false;
}

export function computeTextDiff(beforeText, afterText, maxLines = 400) {
  const a = String(beforeText ?? "").replace(/\r\n/g, "\n").split("\n");
  const b = String(afterText ?? "").replace(/\r\n/g, "\n").split("\n");
  if (a.length === 1 && a[0] === "" && b.length === 1 && b[0] === "") {
    return { lines: [], added: 0, removed: 0, truncated: false };
  }
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1, endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) { endA--; endB--; }

  const midA = a.slice(start, endA + 1);
  const midB = b.slice(start, endB + 1);
  const ops = [];
  const ctxStart = Math.max(0, start - 3);
  for (let i = ctxStart; i < start; i++) ops.push({ type: "ctx", text: a[i], oldLine: i + 1, newLine: i + 1 });

  if (midA.length * midB.length <= 250000) {
    const m = midA.length, n = midB.length;
    const dp = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i][j] = midA[i] === midB[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0, j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        ops.push({ type: "ctx", text: midA[i], oldLine: start + i + 1, newLine: start + j + 1 });
        i++; j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        ops.push({ type: "del", text: midA[i], oldLine: start + i + 1, newLine: null });
        i++;
      } else {
        ops.push({ type: "add", text: midB[j], oldLine: null, newLine: start + j + 1 });
        j++;
      }
    }
    while (i < m) { ops.push({ type: "del", text: midA[i], oldLine: start + i + 1, newLine: null }); i++; }
    while (j < n) { ops.push({ type: "add", text: midB[j], oldLine: null, newLine: start + j + 1 }); j++; }
  } else {
    midA.forEach((line, idx) => ops.push({ type: "del", text: line, oldLine: start + idx + 1, newLine: null }));
    midB.forEach((line, idx) => ops.push({ type: "add", text: line, oldLine: null, newLine: start + idx + 1 }));
  }

  const ctxEnd = Math.min(a.length, endA + 1 + 3);
  for (let i = endA + 1; i < ctxEnd; i++) {
    ops.push({ type: "ctx", text: a[i], oldLine: i + 1, newLine: i - endA + endB + 1 });
  }

  let added = 0, removed = 0;
  for (const op of ops) {
    if (op.type === "add") added++;
    else if (op.type === "del") removed++;
  }
  return { lines: ops.slice(0, maxLines), added, removed, truncated: ops.length > maxLines };
}

export async function summarizeFileDiff(name, beforeBuf, afterBuf) {
  const ext = path.extname(String(name || "")).toLowerCase();
  if ([".xlsx", ".docx", ".pptx", ".pdf"].includes(ext)) {
    const [bInfo, aInfo] = await Promise.all([
      beforeBuf ? extractText(beforeBuf, undefined, name).catch(() => null) : null,
      afterBuf ? extractText(afterBuf, undefined, name).catch(() => null) : null
    ]);
    if (ext === ".xlsx") {
      const fmt = (info) => (info?.sheets || []).map((s) => s.name + "(" + (s.rows?.length || 0) + "行)").join("、") || "空";
      const summary = beforeBuf
        ? "工作表对比：变更前 [" + fmt(bInfo) + "] → 变更后 [" + fmt(aInfo) + "]"
        : "新建工作簿：[" + fmt(aInfo) + "]";
      return { kind: "office", summary, diff: computeTextDiff(bInfo?.text || "", aInfo?.text || "", 120) };
    }
    const bLen = (bInfo?.text || "").length;
    const aLen = (aInfo?.text || "").length;
    const summary = beforeBuf
      ? ext.slice(1).toUpperCase() + " 文档：文本约 " + bLen + " 字 → " + aLen + " 字"
      : "新建 " + ext.slice(1).toUpperCase() + " 文档（约 " + aLen + " 字）";
    return { kind: "office", summary, diff: computeTextDiff(bInfo?.text || "", aInfo?.text || "", 120) };
  }
  const bin = isBinaryBuffer(beforeBuf) || isBinaryBuffer(afterBuf);
  if (bin || (beforeBuf && beforeBuf.length > MAX_DIFF_BYTES) || (afterBuf && afterBuf.length > MAX_DIFF_BYTES)) {
    return {
      kind: "binary",
      summary: "二进制或大文件：" + (beforeBuf ? beforeBuf.length + " B" : "新建") + " → " + (afterBuf ? afterBuf.length + " B" : "已删除")
    };
  }
  const diff = computeTextDiff(beforeBuf ? beforeBuf.toString("utf8") : "", afterBuf ? afterBuf.toString("utf8") : "");
  return { kind: "text", summary: "+" + diff.added + " / -" + diff.removed + " 行", diff };
}

export function createTurnCheckpoint({ conv, workspacePath = "" }) {
  const convId = conv?.id || "default";
  const base = workspacePath || conv?.workspacePath || "";
  const id = uid("cp");
  const records = new Map();

  const normKey = (p) => process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p);
  const relPath = (p) => {
    if (!base) return path.basename(p);
    const rel = path.relative(path.resolve(base), path.resolve(p));
    return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel : p;
  };

  function captureBefore(targetPath) {
    const abs = path.resolve(targetPath);
    if (checkSensitivePath(abs)) return;
    const key = normKey(abs);
    if (records.has(key)) return;
    let beforeMissing = true, beforeBlob = null, beforeSize = 0, beforeUncaptured = false;
    try {
      const st = fs.lstatSync(abs);
      if (st.isFile() && !st.isSymbolicLink()) {
        beforeMissing = false;
        beforeSize = st.size;
        if (st.size <= MAX_BLOB_BYTES) beforeBlob = writeBlob(convId, fs.readFileSync(abs));
        else beforeUncaptured = true;
      }
    } catch {}
    records.set(key, {
      path: abs, relPath: relPath(abs), name: path.basename(abs),
      beforeMissing, beforeBlob, beforeSize, beforeUncaptured,
      afterMissing: false, afterBlob: null, afterSize: 0,
      change: beforeMissing ? "created" : "modified", tool: ""
    });
  }

  function captureAfter(targetPath, tool = "") {
    const abs = path.resolve(targetPath);
    if (checkSensitivePath(abs)) return;
    const key = normKey(abs);
    if (!records.has(key)) {
      records.set(key, {
        path: abs, relPath: relPath(abs), name: path.basename(abs),
        beforeMissing: true, beforeBlob: null, beforeSize: 0, beforeUncaptured: false,
        afterMissing: false, afterBlob: null, afterSize: 0,
        change: "created", tool
      });
    }
    const rec = records.get(key);
    rec.tool = tool || rec.tool;
    try {
      const st = fs.lstatSync(abs);
      if (st.isFile() && !st.isSymbolicLink()) {
        rec.afterMissing = false;
        rec.afterSize = st.size;
        if (st.size <= MAX_BLOB_BYTES) rec.afterBlob = writeBlob(convId, fs.readFileSync(abs));
        rec.change = rec.beforeMissing ? "created" : "modified";
      }
    } catch {
      rec.afterMissing = true;
      rec.change = "deleted";
    }
  }

  async function prepareCommand(cwd) {
    const snap = await snapshotTree(cwd, { maxEntries: 2000, maxDepth: 8, maxMs: 800 });
    const preBlobs = new Map();
    let totalBytes = 0, count = 0;
    for (const [file, info] of snap.files) {
      if (count >= MAX_CMD_SNAPSHOT_FILES || totalBytes >= MAX_CMD_SNAPSHOT_TOTAL) break;
      if (info.size > MAX_CMD_SNAPSHOT_FILE) continue;
      if (checkSensitivePath(file)) continue;
      try {
        const buf = fs.readFileSync(file);
        preBlobs.set(normKey(file), { path: file, size: info.size, blob: writeBlob(convId, buf) });
        totalBytes += buf.length;
        count++;
      } catch {}
    }
    return { cwd, preBlobs, beforeFiles: snap.files };
  }

  function finishCommand(cmdSnap, changedChips = [], tool = "run_command") {
    if (!cmdSnap) return;
    for (const chip of changedChips || []) {
      const abs = path.resolve(chip.path);
      if (checkSensitivePath(abs)) continue;
      const key = normKey(abs);
      if (!records.has(key)) {
        const pre = cmdSnap.preBlobs.get(key);
        const existed = cmdSnap.beforeFiles.has(abs);
        records.set(key, {
          path: abs, relPath: relPath(abs), name: path.basename(abs),
          beforeMissing: !existed,
          beforeBlob: pre?.blob || null,
          beforeSize: pre?.size || 0,
          beforeUncaptured: existed && !pre?.blob,
          afterMissing: false, afterBlob: null, afterSize: 0,
          change: existed ? "modified" : "created", tool
        });
      }
      captureAfter(abs, tool);
    }
  }

  function commit(messageId) {
    const files = [...records.values()].filter((r) => !(r.beforeMissing && r.afterMissing));
    if (!files.length) return null;
    const entry = { id, messageId, createdAt: new Date().toISOString(), undone: false, files };
    const all = listCheckpoints(convId);
    all.push(entry);
    saveCheckpoints(convId, all);
    return {
      id: entry.id,
      fileCount: files.length,
      files: files.map((f) => ({
        path: f.path, relPath: f.relPath, name: f.name, change: f.change,
        beforeSize: f.beforeSize, afterSize: f.afterSize, beforeUncaptured: Boolean(f.beforeUncaptured)
      }))
    };
  }

  return { id, captureBefore, captureAfter, prepareCommand, finishCommand, commit, count: () => records.size };
}

export function getCheckpointContents(convId, cpId) {
  const cp = listCheckpoints(convId).find((c) => c.id === cpId);
  if (!cp) return null;
  return {
    ...cp,
    files: (cp.files || []).map((file) => ({
      ...file,
      before: file.beforeMissing ? null : readBlob(convId, file.beforeBlob),
      after: file.afterMissing ? null : readBlob(convId, file.afterBlob)
    }))
  };
}

export async function getCheckpointDiff(convId, cpId) {
  const cp = listCheckpoints(convId).find((c) => c.id === cpId);
  if (!cp) return null;
  const files = [];
  for (const f of cp.files || []) {
    const beforeBuf = f.beforeMissing ? null : readBlob(convId, f.beforeBlob);
    const afterBuf = f.afterMissing ? null : readBlob(convId, f.afterBlob);
    const detail = await summarizeFileDiff(f.name, beforeBuf, afterBuf);
    files.push({
      path: f.path, relPath: f.relPath, name: f.name, change: f.change,
      beforeSize: f.beforeSize, afterSize: f.afterSize, beforeUncaptured: Boolean(f.beforeUncaptured),
      ...detail
    });
  }
  return { id: cp.id, messageId: cp.messageId, undone: Boolean(cp.undone), createdAt: cp.createdAt, files };
}

export function undoCheckpoint(convId, cpId) {
  const all = listCheckpoints(convId);
  const cp = all.find((c) => c.id === cpId);
  if (!cp) throw new Error("找不到对应的文件改动记录");
  const restored = [], skipped = [];
  for (const f of [...(cp.files || [])].reverse()) {
    if (checkSensitivePath(f.path)) { skipped.push({ path: f.path, reason: "敏感路径已跳过" }); continue; }
    if (f.beforeMissing) {
      if (fs.existsSync(f.path)) { fs.unlinkSync(f.path); restored.push({ path: f.path, action: "deleted" }); }
    } else if (f.beforeBlob) {
      const buf = readBlob(convId, f.beforeBlob);
      if (!buf) { skipped.push({ path: f.path, reason: "历史快照已被清理" }); continue; }
      fs.mkdirSync(path.dirname(f.path), { recursive: true });
      fs.writeFileSync(f.path, buf);
      restored.push({ path: f.path, action: "restored" });
    } else {
      skipped.push({ path: f.path, reason: "该文件变更前超过快照限制，无法自动恢复" });
    }
  }
  cp.undone = true;
  saveCheckpoints(convId, all);
  return { ok: true, id: cp.id, restored, skipped };
}

export function rewindConversation(convId, messageId, { truncateMessages = true } = {}) {
  const convs = getConversations();
  const conv = convs.find((c) => c.id === convId);
  if (!conv) throw new Error("对话不存在");
  const msgIdx = (conv.messages || []).findIndex((m) => m.id === messageId);
  if (msgIdx < 0) throw new Error("消息不存在");
  const affectedMsgIds = new Set((conv.messages || []).slice(msgIdx).map((m) => m.id));
  const all = listCheckpoints(convId);
  const toUndo = all.filter((cp) => !cp.undone && affectedMsgIds.has(cp.messageId)).reverse();
  const results = [];
  for (const cp of toUndo) results.push(undoCheckpoint(convId, cp.id));
  if (truncateMessages) {
    conv.messages = conv.messages.slice(0, msgIdx);
    conv.updatedAt = new Date().toISOString();
    saveConversations(convs);
  }
  return { ok: true, undoneCheckpoints: results.length, results, conversation: conv };
}

export function registerFileHistoryRoutes(app) {
  app.get("/api/conversations/:id/checkpoints", (req, res) => {
    res.json(listCheckpoints(req.params.id));
  });
  app.get("/api/conversations/:id/checkpoints/:cpId/diff", async (req, res) => {
    try {
      const diff = await getCheckpointDiff(req.params.id, req.params.cpId);
      if (!diff) return res.status(404).json({ error: "找不到文件改动记录" });
      res.json(diff);
    } catch (err) { res.status(500).json({ error: err.message }); }
  });
  app.post("/api/conversations/:id/checkpoints/:cpId/undo", (req, res) => {
    try {
      const result = undoCheckpoint(req.params.id, req.params.cpId);
      const convs = getConversations();
      const conv = convs.find((c) => c.id === req.params.id);
      if (conv) {
        const msg = (conv.messages || []).find((m) => m.checkpoint?.id === req.params.cpId);
        if (msg && msg.checkpoint) { msg.checkpoint.undone = true; saveConversations(convs); }
      }
      res.json(result);
    } catch (err) { res.status(400).json({ error: err.message }); }
  });
  app.post("/api/conversations/:id/rewind", (req, res) => {
    try {
      const { messageId, truncateMessages = true } = req.body || {};
      if (!messageId) return res.status(400).json({ error: "缺少 messageId" });
      res.json(rewindConversation(req.params.id, messageId, { truncateMessages }));
    } catch (err) { res.status(400).json({ error: err.message }); }
  });
}
