import { checkFileAccess, checkCommand, logSandboxBlock } from "./sandbox.js";
import fs from "node:fs";
import path from "node:path";
import { runShell } from "./command-runner.js";
import { commandDescription, shellInstructions } from "./runtime-env.js";
import { beginSnapshot } from "./generated-files.js";
import { isPowerShellRisky } from "./powershell-parse.js";
import { uid } from "./store.js";
import { addLog } from "./monitor.js";
import { isInsideWorkspace, resolveWorkspaceTarget, normalizeAbsolutePath } from "./fs-paths.js";

const pending = new Map();
const sessionAllow = new Set();

export const PERMISSION_MODES = ["ask", "auto", "full"];

export function normalizeMode(mode, fallback = "auto") {
  return PERMISSION_MODES.includes(mode) ? mode : fallback;
}

export function resolveApproval(id, decision) {
  const item = pending.get(id);
  if (!item) return false;
  pending.delete(id);
  if (decision === "always") sessionAllow.add(item.conversationId);
  item.resolve(decision === "deny" ? "deny" : "allow");
  return true;
}

function waitForApproval({ conversationId, request, sendEvent, signal }) {
  const id = uid("approval");
  return new Promise((resolve) => {
    const done = (value) => {
      pending.delete(id);
      resolve(value);
    };
    pending.set(id, { conversationId, resolve: done });
    sendEvent("approval_request", { id, ...request });
    const onAbort = () => done("deny");
    signal?.addEventListener("abort", onAbort, { once: true });
    setTimeout(() => {
      if (pending.has(id)) done("deny");
    }, 10 * 60 * 1000).unref?.();
  });
}

const RISKY = [
  /\brm\s+(-[a-zA-Z]*r|-[a-zA-Z]*f)/i,
  /\brm\b/i,
  /\bdel\b/i,
  /\brmdir\b/i,
  /\bformat\b/i,
  /\bshutdown\b/i,
  /\breboot\b/i,
  /\bmkfs\b/i,
  /\bdd\b/i,
  /\breg(\.exe)?\s+(add|delete)/i,
  /\b(curl|wget)\b[^|\n]*\|\s*(sh|bash|zsh|powershell)/i,
  />\s*\/dev\/sd/i,
  /\bchmod\s+-R\s+777\b/i,
  /\bsudo\b/i,
  /\bgit\s+push\s+.*--force/i,
  /\bRemove-Item\b/i
];

export function isRiskyCommand(command) {
  return RISKY.some((re) => re.test(String(command || ""))) || (process.platform === "win32" && isPowerShellRisky(command));
}

const inside = (root, target) => isInsideWorkspace(root, target);
const resolveTarget = (workspace, p) => resolveWorkspaceTarget(workspace, p);

export function listTree(dir, depth = 2, limit = 80) {
  const lines = [];
  function walk(current, level, prefix) {
    if (lines.length >= limit || level > depth) return;
    let entries = [];
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    entries = entries.filter((e) => !e.name.startsWith(".") && e.name !== "node_modules").slice(0, 40);
    for (const e of entries) {
      if (lines.length >= limit) { lines.push(prefix + "…"); return; }
      lines.push(prefix + (e.isDirectory() ? e.name + "/" : e.name));
      if (e.isDirectory()) walk(path.join(current, e.name), level + 1, prefix + "  ");
    }
  }
  walk(dir, 1, "");
  return lines.join("\n");
}

async function gate({ kind, summary, risky, mode, conversationId, sendEvent, signal, bot }) {
  if (sessionAllow.has(conversationId) || mode === "full") {
    addLog({ type: "approval", level: "info", conversationId, botId: bot?.id, botName: bot?.name, message: "已放行（" + (mode === "full" ? "完全访问" : "本次会话总是允许") + "）：" + summary });
    return true;
  }
  const mustAsk = mode === "ask" ? kind !== "read-inside" && kind !== "write-inside" && kind !== "list-inside" : risky;
  if (!mustAsk) {
    addLog({ type: "approval", level: "info", conversationId, botId: bot?.id, botName: bot?.name, message: "自动审批通过：" + summary });
    return true;
  }
  const decision = await waitForApproval({
    conversationId,
    signal,
    sendEvent,
    request: { kind, summary, mode, risky: Boolean(risky) }
  });
  addLog({
    type: "approval",
    level: decision === "allow" ? "info" : "warn",
    conversationId,
    botId: bot?.id,
    botName: bot?.name,
    message: (decision === "allow" ? "用户允许：" : "用户拒绝或超时：") + summary
  });
  sendEvent("approval_resolved", { decision, summary });
  return decision === "allow";
}

export function registerAgentTools({ tools, toolRegistry, conv, settings, sendEvent, signal, bot, fileTracker = null, environment = null }) {
  const mode = normalizeMode(conv.permissionMode, normalizeMode(settings.defaultPermissionMode, "auto"));
  let configuredWorkspace = conv.workspacePath || "";
  if (configuredWorkspace) {
    try { configuredWorkspace = normalizeAbsolutePath(configuredWorkspace); } catch {}
  }
  let workspaceAvailable = false;
  try { workspaceAvailable = Boolean(configuredWorkspace && fs.statSync(configuredWorkspace).isDirectory()); } catch {}
  const workspace = workspaceAvailable ? configuredWorkspace : "";

  const add = (def, run) => {
    tools.push(def);
    const guardedRun = async (args) => {
      if (configuredWorkspace) {
        let available = false;
        try { available = fs.statSync(configuredWorkspace).isDirectory(); } catch {}
        if (!available) return { error: "当前工作区文件夹不存在或无法访问：" + configuredWorkspace + "。请重新选择项目文件夹。" };
      }
      return run(args);
    };
    toolRegistry.set(def.fullName, { kind: "agent", sourceName: "本机工具", displayName: def.fullName, run: guardedRun });
  };

  add({
    fullName: "run_command",
    source: "agent",
    sourceName: "本机工具",
    description: commandDescription(environment),
    parameters: { type: "object", properties: { command: { type: "string", description: "要执行的命令。" + (environment ? shellInstructions(environment) : "") } }, required: ["command"] }
  }, async (args) => {
    const command = String(args?.command || "").trim();
    if (!command) return { error: "命令为空" };
    const sandbox = checkCommand(command, conv);
    if (!sandbox.ok) return { denied: true, error: sandbox.error };
    if (sandbox.network) {
      const netOk = await gate({ kind: "network", summary: "命令访问网络：" + command, risky: true, mode: "ask", conversationId: conv.id, sendEvent, signal, bot });
      if (!netOk) return { denied: true, error: "用户拒绝该命令访问网络" };
    }
    const ok = await gate({
      kind: "command",
      summary: "执行命令：" + command,
      risky: isRiskyCommand(command),
      mode, conversationId: conv.id, sendEvent, signal, bot
    });
    if (!ok) return { denied: true, error: "用户拒绝执行该命令" };
    const cwd = workspace || process.cwd();
    let before = null;
    if (fileTracker) { try { before = await beginSnapshot(cwd); } catch {} }
    const result = await runShell(command, cwd, signal, environment ? { environment } : {});
    if (fileTracker && before) {
      try {
        const found = await fileTracker.finishCommand(before);
        if (found.files.length) result.files = found.files.map(({ name, path: filePath, size, change, fileId }) => ({ name, path: filePath, size, change, fileId }));
        if (found.truncated) result.filesNote = "目录较大或变更文件较多，仅登记了部分文件。";
      } catch (err) { result.filesNote = "登记生成文件失败：" + err.message; }
    }
    return result;
  });

  add({
    fullName: "read_file",
    source: "agent",
    sourceName: "本机工具",
    description: "读取文本文件。相对路径相对于会话工作区。",
    parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] }
  }, async (args) => {
    const target = resolveTarget(workspace, args?.path);
    const guard = checkFileAccess(target, conv, "读取");
    if (!guard.ok) { logSandboxBlock(conv, guard.error); return { denied: true, error: guard.error, canAllow: Boolean(guard.outside), path: guard.path }; }
    const insideWs = inside(workspace, target);
    const ok = await gate({
      kind: insideWs ? "read-inside" : "read-outside",
      summary: "读取文件：" + target,
      risky: !insideWs,
      mode: mode === "ask" && !insideWs ? "ask" : mode,
      conversationId: conv.id, sendEvent, signal, bot
    });
    if (!ok) return { denied: true, error: "用户拒绝读取该文件" };
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return { error: "文件不存在" };
    const text = fs.readFileSync(target, "utf8");
    return { path: target, content: text.slice(0, 40000), truncated: text.length > 40000 };
  });

  add({
    fullName: "write_file",
    source: "agent",
    sourceName: "本机工具",
    description: "写入文本文件。相对路径相对于会话工作区。工作区外的写入会按权限模式请求批准。",
    parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] }
  }, async (args) => {
    const target = resolveTarget(workspace, args?.path);
    const guard = checkFileAccess(target, conv, "写入");
    if (!guard.ok) { logSandboxBlock(conv, guard.error); return { denied: true, error: guard.error, canAllow: Boolean(guard.outside), path: guard.path }; }
    const insideWs = inside(workspace, target);
    const ok = await gate({
      kind: insideWs ? "write-inside" : "write-outside",
      summary: "写入文件：" + target,
      risky: !insideWs,
      mode, conversationId: conv.id, sendEvent, signal, bot
    });
    if (!ok) return { denied: true, error: "用户拒绝写入该文件" };
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const existed = fs.existsSync(target);
    fs.writeFileSync(target, String(args?.content ?? ""), "utf8");
    const result = { ok: true, path: target, outsideWorkspace: !insideWs };
    if (fileTracker) {
      try {
        // A symlink points to another file; register the actual approved target.
        const actual = fs.lstatSync(target).isSymbolicLink() ? fs.realpathSync(target) : target;
        const chip = fileTracker.add(actual, existed ? "modified" : "created", "write_file");
        if (chip) result.files = [chip];
      } catch (err) { result.filesNote = "登记生成文件失败：" + err.message; }
    }
    return result;
  });

  add({
    fullName: "list_dir",
    source: "agent",
    sourceName: "本机工具",
    description: "列出目录内容。相对路径相对于会话工作区。",
    parameters: { type: "object", properties: { path: { type: "string" } } }
  }, async (args) => {
    const target = resolveTarget(workspace, args?.path || ".");
    const guard = checkFileAccess(target, conv, "列出");
    if (!guard.ok) { logSandboxBlock(conv, guard.error); return { denied: true, error: guard.error, canAllow: Boolean(guard.outside), path: guard.path }; }
    const insideWs = inside(workspace, target);
    const ok = await gate({
      kind: insideWs ? "list-inside" : "list-outside",
      summary: "列出目录：" + target,
      risky: !insideWs,
      mode, conversationId: conv.id, sendEvent, signal, bot
    });
    if (!ok) return { denied: true, error: "用户拒绝列出该目录" };
    if (!fs.existsSync(target)) return { error: "目录不存在" };
    const entries = fs.readdirSync(target, { withFileTypes: true }).slice(0, 200).map((e) => ({ name: e.name, type: e.isDirectory() ? "dir" : "file" }));
    return { path: target, entries };
  });

  return { mode, workspace };
}

export async function gateNetwork({ conv, settings, sendEvent, signal, bot, url }) {
  const mode = normalizeMode(conv.permissionMode, normalizeMode(settings.defaultPermissionMode, "auto"));
  return gate({
    kind: "network",
    summary: "访问网络：" + url,
    risky: false,
    mode: mode === "ask" ? "ask" : mode === "full" ? "full" : "auto",
    conversationId: conv.id,
    sendEvent,
    signal,
    bot
  });
}

// App-level writes (appearance, skins): "ask" mode prompts, "auto" and "full" allow.
export async function gateAppWrite({ conv, settings, sendEvent, signal, bot, summary, kind = "app-write" }) {
  const mode = normalizeMode(conv?.permissionMode, normalizeMode(settings?.defaultPermissionMode, "auto"));
  return gate({ kind, summary, risky: false, mode, conversationId: conv?.id, sendEvent, signal, bot });
}

export async function gateOfficeFile({ conv, settings, sendEvent, signal, bot, target, write }) {
  const mode = normalizeMode(conv.permissionMode, normalizeMode(settings.defaultPermissionMode, "auto"));
  const insideWs = inside(conv.workspacePath || "", target);
  return gate({
    kind: write ? (insideWs ? "write-inside" : "write-outside") : insideWs ? "read-inside" : "read-outside",
    summary: (write ? "创建或修改办公文件：" : "读取办公文件：") + target,
    risky: !insideWs,
    mode: mode === "ask" && !insideWs ? "ask" : mode,
    conversationId: conv.id, sendEvent, signal, bot
  });
}
