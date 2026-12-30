import fs from "node:fs";
import path from "node:path";

export const WINDOWS_DRIVES = "__windows_drives__";
export const nativePath = process.platform === "win32" ? path.win32 : path.posix;

function bad(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

export function normalizeAbsolutePath(input, platform = process.platform) {
  const p = platform === "win32" ? path.win32 : path.posix;
  if (typeof input !== "string") throw bad("请输入文件夹的绝对路径");
  let value = input.trim();
  if (value.length >= 2 && ((value[0] === '"' && value.endsWith('"')) || (value[0] === "'" && value.endsWith("'")))) {
    value = value.slice(1, -1).trim();
  }
  if (!value) throw bad("请输入文件夹的绝对路径");
  if (value.includes("\0")) throw bad("文件夹路径包含无效字符");

  if (platform === "win32") {
    value = value.replace(/\//g, "\\");
    const drive = /^[a-zA-Z]:\\/.test(value);
    const unc = /^\\\\[^\\]+\\[^\\]+(?:\\|$)/.test(value);
    if (!drive && !unc) throw bad("请输入完整的 Windows 绝对路径，例如 D:\\work\\shop");
    if (value.startsWith("\\\\?\\") || value.startsWith("\\\\.\\")) throw bad("不支持此类设备路径");
    const rest = drive ? value.slice(2) : value;
    if (/[<>:"|?*\x00-\x1f]/.test(rest)) throw bad("文件夹路径包含 Windows 不支持的字符");
    let normalized = p.normalize(value);
    if (normalized.length > p.parse(normalized).root.length) normalized = normalized.replace(/\\+$/, "");
    if (drive) normalized = normalized[0].toUpperCase() + normalized.slice(1);
    return normalized;
  }
  if (!p.isAbsolute(value)) throw bad("请输入文件夹的绝对路径");
  let normalized = p.normalize(value);
  if (normalized.length > 1) normalized = normalized.replace(/\/+$/, "");
  return normalized || "/";
}

export function parentDirectory(target, platform = process.platform) {
  const p = platform === "win32" ? path.win32 : path.posix;
  const parent = p.dirname(target);
  if (parent !== target) return parent;
  return platform === "win32" ? WINDOWS_DRIVES : null;
}

export function isInsideWorkspace(root, target, platform = process.platform) {
  if (!root) return false;
  const p = platform === "win32" ? path.win32 : path.posix;
  let a = p.resolve(root), b = p.resolve(target);
  if (platform === "win32") { a = a.toLowerCase(); b = b.toLowerCase(); }
  const rel = p.relative(a, b);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + p.sep) && !p.isAbsolute(rel));
}

export function resolveWorkspaceTarget(workspace, input, platform = process.platform) {
  const p = platform === "win32" ? path.win32 : path.posix;
  const raw = String(input || ".");
  const base = workspace || process.cwd();
  if (platform === "win32") {
    if (/^[a-zA-Z]:[^\\]/.test(raw) || /^[a-zA-Z]:$/.test(raw)) {
      return p.resolve(base, raw);
    }
  }
  if (p.isAbsolute(raw)) return p.resolve(platform === "win32" && /^[\\/]/.test(raw) && !/^[\\/]{2}/.test(raw) ? p.parse(p.resolve(base)).root : base, raw);
  return p.resolve(base, raw);
}

export function listWindowsDrives(exists = (p) => fs.existsSync(p)) {
  const drives = [];
  for (let c = 65; c <= 90; c++) {
    const root = String.fromCharCode(c) + ":\\";
    try {
      if (exists(root)) drives.push({ name: String.fromCharCode(c) + ":", path: root });
    } catch {}
  }
  return drives;
}
