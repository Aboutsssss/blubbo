import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, readJson, getConversations } from "./store.js";
import { registerLinkedFile, linkedFileChip } from "./files.js";
import { checkSensitivePath } from "./sandbox.js";

const IGNORE_DIRS = new Set([
  "node_modules", ".git", ".svn", ".hg", "__pycache__", ".venv", "venv", ".cache",
  ".next", ".nuxt", ".pytest_cache", ".mypy_cache", ".tox", ".gradle", ".idea",
  "tmp", "temp", ".tmp", ".temp"
]);

function inside(root, target) {
  const norm = (p) => process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p);
  const rel = path.relative(norm(root), norm(target));
  return rel === "" || (!rel.startsWith(".." + path.sep) && rel !== ".." && !path.isAbsolute(rel));
}

export function ignoredFile(name) {
  return /\.(tmp|temp|swp|swo|part|crdownload|pyc)$/i.test(name) ||
    name.endsWith("~") || name.startsWith("~$") || name.startsWith(".~") ||
    name === ".DS_Store" || name === "Thumbs.db" || name === "desktop.ini";
}

export async function snapshotTree(root, limits = {}) {
  const maxEntries = limits.maxEntries || 6000;
  const maxDepth = limits.maxDepth || 12;
  const maxMs = limits.maxMs || 1500;
  const files = new Map();
  const start = Date.now();
  let truncated = false;
  let visited = 0;
  const queue = [{ dir: path.resolve(root), depth: 0 }];
  const excluded = path.resolve(DATA_DIR);
  // When the workspace itself contains Blubbo's data directory, skip only that directory.
  const skipData = !inside(excluded, root);

  while (queue.length) {
    const { dir, depth } = queue.shift();
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); }
    catch { continue; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (++visited > maxEntries || Date.now() - start > maxMs) {
        truncated = true;
        return { root, files, truncated };
      }
      const full = path.join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (IGNORE_DIRS.has(e.name.toLowerCase())) continue;
        if (skipData && inside(excluded, full)) continue;
        if (e.name === ".ssh" || e.name === ".aws" || e.name === ".gnupg") continue;
        if (depth + 1 > maxDepth) { truncated = true; continue; }
        queue.push({ dir: full, depth: depth + 1 });
      } else if (e.isFile()) {
        if (ignoredFile(e.name)) continue;
        try {
          const st = await fs.promises.lstat(full);
          if (st.isFile()) files.set(full, { mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, size: st.size, ino: st.ino });
        } catch {}
      }
    }
  }
  return { root, files, truncated };
}

export function createFileTracker({ conv, bot, sendEvent }) {
  const produced = new Map();
  const meta = { conversationId: conv.id, botId: bot.id };

  function add(target, change, tool) {
    if (checkSensitivePath(target)) return null;
    const before = produced.get(process.platform === "win32" ? path.resolve(target).toLowerCase() : path.resolve(target));
    const f = registerLinkedFile(target, { ...meta, change, tool });
    const chip = linkedFileChip(f);
    if (before) chip.change = before.change === "created" ? "created" : change;
    else if (change === "created" || change === "modified") chip.change = change;
    produced.set(process.platform === "win32" ? path.resolve(target).toLowerCase() : path.resolve(target), chip);
    sendEvent("files_changed", { files: [...produced.values()] });
    return chip;
  }

  return {
    add,
    list() { return [...produced.values()]; },
    async finishCommand(before, tool = "run_command") {
      if (!before) return { files: [], truncated: true };
      const after = await snapshotTree(before.root);
      const changes = [];
      for (const [file, now] of after.files) {
        const old = before.files.get(file);
        if (!old) {
          // If the earlier scan was incomplete, don't register pre-existing files it never saw.
          if (before.truncated && now.mtimeMs < (before.startedAt || 0) - 2000) continue;
          changes.push({ file, change: "created" });
        } else if (old.mtimeMs !== now.mtimeMs || old.size !== now.size || old.ino !== now.ino) {
          changes.push({ file, change: "modified" });
        }
      }
      const max = 100;
      const result = [];
      for (const c of changes.slice(0, max)) {
        try {
          const chip = add(c.file, c.change, tool);
          if (chip) result.push(chip);
        } catch {}
      }
      return { files: result, truncated: before.truncated || after.truncated || changes.length > max };
    }
  };
}

export async function beginSnapshot(root) {
  const startedAt = Date.now();
  const snap = await snapshotTree(root);
  snap.startedAt = startedAt;
  return snap;
}

// Restore library entries for files written by earlier versions, using recorded tool results.
export function backfillWrittenFiles() {
  const marker = path.join(DATA_DIR, ".written-files-backfilled");
  if (fs.existsSync(marker)) return 0;
  let count = 0;
  try {
    for (const c of getConversations()) {
      for (const m of c.messages || []) {
        if (m.role !== "assistant" || !Array.isArray(m.toolCalls)) continue;
        for (const t of m.toolCalls) {
          if ((t.fullName || t.name) !== "write_file" || !t.result?.ok || !t.result.path) continue;
          const target = t.result.path;
          try {
            if (!path.isAbsolute(target) || checkSensitivePath(target)) continue;
            if (!fs.lstatSync(target).isFile()) continue;
            const botId = m.botId || c.botId || null;
            const existing = readJson("files.json", []).some((f) => f.externalPath === target && f.botId === botId && f.conversationId === c.id);
            if (!existing) {
              registerLinkedFile(target, { conversationId: c.id, botId, change: "created", tool: "write_file" });
              count++;
            }
          } catch {}
        }
      }
    }
    fs.writeFileSync(marker, "1\n");
  } catch (err) {
    console.error("恢复已写入文件的资料库记录失败：", err.message);
  }
  return count;
}
