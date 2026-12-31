import { checkFileAccess, checkCommand, logSandboxBlock } from "./sandbox.js";
import { getIsolationSettings, isolationStatus } from "./windows-sandbox.js";
import fs from "node:fs";
import { registerNestedInstructions } from "./project-instructions.js";
import path from "node:path";
import { runShell, startBackgroundShell, pollBackgroundShell, stopBackgroundShell } from "./command-runner.js";
import { commandDescription, shellInstructions } from "./runtime-env.js";
import { beginSnapshot } from "./generated-files.js";
import { isPowerShellRisky } from "./powershell-parse.js";
import { isInsideWorkspace, resolveWorkspaceTarget, normalizeAbsolutePath } from "./fs-paths.js";
import { PERMISSION_MODES, normalizeMode, resolveApproval, gateTool } from "./approvals.js";
import { summarizeFileDiff } from "./file-history.js";

export { PERMISSION_MODES, normalizeMode, resolveApproval };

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

const ISOLATION_NETWORK_RE = /https?:\/\/|\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|nc|ncat|ssh|scp|sftp|ftp|telnet|bitsadmin|start-bitstransfer|ping|nslookup|resolve-dnsname|test-netconnection)\b|\b(npm|pnpm|yarn|pip|pip3|git|cargo|go|gem)\s+(install|i|add|clone|fetch|pull|push|download|get)\b/i;

const inside = (rootDir, target) => isInsideWorkspace(rootDir, target);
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

export function registerAgentTools({
  tools, toolRegistry, conv, settings, sendEvent, signal, bot,
  fileTracker = null, environment = null, checkpoint = null, planMode = false
}) {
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

  if (!planMode) {
    add({
      fullName: "run_command",
      source: "agent",
      sourceName: "本机工具",
      description: commandDescription(environment) + " 默认超时 120 秒（可在设置中调整）。耗时较长的命令可传 background: true 在后台运行，并用 command_status 轮询。",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "要执行的命令。" + (environment ? shellInstructions(environment) : "") },
          timeoutSec: { type: "integer", description: "可选：单次命令超时秒数（10~3600）" },
          background: { type: "boolean", description: "可选：设为 true 时在后台启动命令并立即返回 jobId" },
          network: { type: "boolean", description: "可选：系统沙箱中的命令需要联网时设为 true，由用户批准。严格模式默认禁止联网。" }
        },
        required: ["command"]
      }
    }, async (args) => {
      const command = String(args?.command || "").trim();
      if (!command) return { error: "命令为空" };
      const sandbox = checkCommand(command, conv);
      if (!sandbox.ok) return { denied: true, error: sandbox.error };
      const isolationCfg = getIsolationSettings();
      let isolation;
      if (isolationCfg.mode !== "off") {
        if (!workspace) return { denied: true, error: "启用系统沙箱后，请先为当前对话选择项目文件夹。" };
        const wantsNetwork = args?.network === true || ISOLATION_NETWORK_RE.test(command);
        isolation = { root: workspace, network: false };
        if (wantsNetwork) {
          if (isolationCfg.mode === "strict" && !isolationCfg.strictAllowNetworkApproval) {
            return { denied: true, error: "严格沙箱禁止命令访问网络。命令未执行。" };
          }
          const approval = await gateTool({
            category: "outbound", toolName: "run_command:sandbox-network", kind: "network",
            summary: "允许此沙箱命令访问网络：" + command, risky: true, forceAsk: true,
            conv, settings, sendEvent, signal, bot
          });
          if (!approval.allowed) return { denied: true, error: approval.error || "用户拒绝该命令访问网络" };
          isolation.network = true;
        }
        const status = await isolationStatus();
        if (!status.available) {
          if (isolationCfg.fallback !== "ask") return { denied: true, error: "系统沙箱不可用，命令未执行：" + status.reason };
          const fallback = await gateTool({
            category: "command", toolName: "run_command:sandbox-fallback", kind: "command",
            summary: "系统沙箱不可用（" + status.reason + "）。是否仅本次在系统沙箱外执行：" + command,
            risky: true, forceAsk: true, conv, settings, sendEvent, signal, bot
          });
          if (!fallback.allowed) return { denied: true, error: fallback.error || "用户拒绝在系统沙箱外执行命令" };
          isolation.fallbackApproved = true;
        }
      } else if (sandbox.network) {
        const netRes = await gateTool({
          category: "outbound", toolName: "run_command:network", kind: "network",
          summary: "命令访问网络：" + command, risky: true, forceAsk: true,
          conv, settings, sendEvent, signal, bot
        });
        if (!netRes.allowed) return { denied: true, error: netRes.error || "用户拒绝该命令访问网络" };
      }
      const gateRes = await gateTool({
        category: "command", toolName: "run_command", kind: "command",
        summary: "执行命令：" + command, risky: isRiskyCommand(command),
        conv, settings, sendEvent, signal, bot
      });
      if (!gateRes.allowed) return { denied: true, error: gateRes.error || "用户拒绝执行该命令" };

      const cwd = workspace || process.cwd();
      const defaultTimeoutSec = Math.max(10, Math.min(3600, Number(settings?.commandTimeoutSec) || 120));
      const timeoutMs = Math.max(10, Math.min(3600, Number(args?.timeoutSec) || defaultTimeoutSec)) * 1000;

      let before = null;
      let cmdSnap = null;
      if (fileTracker) { try { before = await beginSnapshot(cwd); } catch {} }
      if (checkpoint) { try { cmdSnap = await checkpoint.prepareCommand(cwd); } catch {} }

      if (args?.background === true) {
        const started = await startBackgroundShell(command, cwd, {
          environment, timeout: Math.max(timeoutMs, 300000), beforeSnapshot: before, cmdSnap, ...(isolation ? { isolation } : {})
        });
        if (started.error) return { error: started.error, denied: true };
        return { ok: true, background: true, ...started, note: "命令已在后台启动，请使用 command_status 查询输出和完成状态。" };
      }

      const result = await runShell(command, cwd, signal, { ...(environment ? { environment } : {}), timeout: timeoutMs, ...(isolation ? { isolation } : {}) });
      if (isolation?.fallbackApproved) result.sandbox = { mode: isolationCfg.mode, fallback: true, note: "用户仅批准本次在系统沙箱外执行。" };
      if (fileTracker && before) {
        try {
          const found = await fileTracker.finishCommand(before);
          if (found.files.length) result.files = found.files;
          if (found.truncated) result.filesNote = "工作区文件较多，已部分扫描生成的文件。";
          if (checkpoint && cmdSnap) checkpoint.finishCommand(cmdSnap, found.files, "run_command");
        } catch (err) {
          result.filesNote = "扫描生成文件失败：" + err.message;
        }
      }
      return result;
    });

    add({
      fullName: "command_status",
      source: "agent",
      sourceName: "本机工具",
      description: "查询后台命令 (run_command background: true) 的最新输出和状态。可传 waitSec 等待最多 30 秒。",
      parameters: {
        type: "object",
        properties: {
          jobId: { type: "string", description: "run_command 返回的 jobId" },
          waitSec: { type: "integer", description: "可选：等待完成的秒数（0~30）" }
        },
        required: ["jobId"]
      }
    }, async (args) => {
      const job = await pollBackgroundShell(String(args?.jobId || ""), args?.waitSec || 0);
      if (!job) return { error: "找不到后台命令：" + args?.jobId };
      const out = {
        jobId: job.jobId, status: job.status, exitCode: job.exitCode,
        stdout: job.stdout.slice(-16000), stderr: job.stderr.slice(-8000),
        startedAt: job.startedAt, finishedAt: job.finishedAt
      };
      if (job.status !== "running" && !job.harvested && fileTracker && job.beforeSnapshot) {
        job.harvested = true;
        try {
          const found = await fileTracker.finishCommand(job.beforeSnapshot);
          if (found.files.length) out.files = found.files;
          if (checkpoint && job.cmdSnap) checkpoint.finishCommand(job.cmdSnap, found.files, "run_command");
        } catch {}
      }
      return out;
    });

    add({
      fullName: "command_stop",
      source: "agent",
      sourceName: "本机工具",
      description: "终止正在运行的后台命令。",
      parameters: {
        type: "object",
        properties: { jobId: { type: "string", description: "要终止的 jobId" } },
        required: ["jobId"]
      }
    }, async (args) => {
      const job = stopBackgroundShell(String(args?.jobId || ""));
      if (!job) return { error: "找不到后台命令：" + args?.jobId };
      return { ok: true, jobId: job.jobId, status: job.status };
    });
  }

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
    const gateRes = await gateTool({
      category: "read", toolName: "read_file", kind: insideWs ? "read-inside" : "read-outside",
      summary: "读取文件：" + target, risky: !insideWs,
      conv, settings, sendEvent, signal, bot
    });
    if (!gateRes.allowed) return { denied: true, error: gateRes.error || "用户拒绝读取该文件" };
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return { error: "文件不存在" };
    const text = fs.readFileSync(target, "utf8");
    return { path: target, content: text.slice(0, 40000), truncated: text.length > 40000 };
  });

  if (!planMode) {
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
      const existed = fs.existsSync(target) && fs.lstatSync(target).isFile();
      const newContent = String(args?.content ?? "");
      let diff = null;
      let forceAsk = false;
      if (existed && settings?.confirmOverwriteWithDiff === true) {
        forceAsk = true;
        try {
          const oldBuf = fs.readFileSync(target);
          diff = await summarizeFileDiff(path.basename(target), oldBuf, Buffer.from(newContent, "utf8"));
        } catch {}
      }
      const gateRes = await gateTool({
        category: "write", toolName: "write_file", kind: insideWs ? "write-inside" : "write-outside",
        summary: (existed ? "覆盖文件：" : "写入文件：") + target,
        risky: !insideWs, forceAsk, diff,
        conv, settings, sendEvent, signal, bot
      });
      if (!gateRes.allowed) return { denied: true, error: gateRes.error || "用户拒绝写入该文件" };

      if (checkpoint) checkpoint.captureBefore(target);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, newContent, "utf8");
      if (checkpoint) checkpoint.captureAfter(target, "write_file");

      const result = { ok: true, path: target, outsideWorkspace: !insideWs };
      if (fileTracker) {
        try {
          const actual = fs.lstatSync(target).isSymbolicLink() ? fs.realpathSync(target) : target;
          const chip = fileTracker.add(actual, existed ? "modified" : "created", "write_file");
          if (chip) result.files = [chip];
        } catch (err) { result.filesNote = "登记生成文件失败：" + err.message; }
      }
      return result;
    });
  }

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
    const gateRes = await gateTool({
      category: "read", toolName: "list_dir", kind: insideWs ? "list-inside" : "list-outside",
      summary: "列出目录：" + target, risky: !insideWs,
      conv, settings, sendEvent, signal, bot
    });
    if (!gateRes.allowed) return { denied: true, error: gateRes.error || "用户拒绝列出该目录" };
    if (!fs.existsSync(target)) return { error: "目录不存在" };
    const entries = fs.readdirSync(target, { withFileTypes: true }).slice(0, 200).map((e) => ({ name: e.name, type: e.isDirectory() ? "dir" : "file" }));
    return { path: target, entries };
  });

  registerNestedInstructions(toolRegistry, workspace, conv, resolveWorkspaceTarget);
  return { mode, workspace };
}

export async function gateNetwork({ conv, settings, sendEvent, signal, bot, url }) {
  const res = await gateTool({
    category: "outbound", toolName: "network", kind: "network",
    summary: "访问网络：" + url, risky: false,
    conv, settings, sendEvent, signal, bot
  });
  return res.allowed;
}

export async function gateAppWrite({ conv, settings, sendEvent, signal, bot, summary, kind = "app-write" }) {
  const res = await gateTool({
    category: "write", toolName: kind, kind, summary, risky: false,
    conv, settings, sendEvent, signal, bot
  });
  return res.allowed;
}

export async function gateOfficeFile({ conv, settings, sendEvent, signal, bot, target, write, toolName = "office", diff = null, forceAsk = false }) {
  const insideWs = inside(conv.workspacePath || "", target);
  const res = await gateTool({
    category: write ? "write" : "read",
    toolName,
    kind: write ? (insideWs ? "write-inside" : "write-outside") : insideWs ? "read-inside" : "read-outside",
    summary: (write ? "创建或修改办公文件：" : "读取办公文件：") + target,
    risky: !insideWs, forceAsk, diff,
    conv, settings, sendEvent, signal, bot
  });
  return res.allowed;
}
