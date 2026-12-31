import { checkCostLimit } from "./costs.js";
import { getIsolationSettings } from "./windows-sandbox.js";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { DATA_DIR, ensureDir, getSettings, saveSettings, getModels } from "./store.js";
import { commandEnv, findExecutable } from "./runtime-env.js";
import { checkFileAccess, logSandboxBlock } from "./sandbox.js";
import { resolveWorkspaceTarget } from "./fs-paths.js";
import { gateTool } from "./approvals.js";
import { beginSnapshot } from "./generated-files.js";

const MANAGED_PREFIX = path.join(DATA_DIR, "coding-agents");
const CONFIG_DIR = path.join(DATA_DIR, "coding-agents-config");

export const CODING_AGENTS = {
  codex: {
    id: "codex",
    name: "OpenAI Codex CLI",
    pkg: "@openai/codex",
    bin: "codex",
    description: "OpenAI 官方终端编程智能体（codex exec），擅长代码重构、调试、测试和多文件工程任务。"
  },
  pi: {
    id: "pi",
    name: "Pi CLI",
    pkg: "@mariozechner/pi-coding-agent",
    bin: "pi",
    description: "轻量多模型终端编程智能体（read / bash / edit / write），原生支持 DeepSeek 及 OpenAI 兼容接口。"
  }
};

const installJobs = new Map(); // agentId -> { running, ok, log, startedAt, finishedAt }

export function defaultCodingAgentConfig() {
  return {
    codex: {
      enabled: false,
      authMode: "model", // "model" | "apiKey" | "login"
      modelId: "",
      apiKey: "",
      baseUrl: "",
      modelName: "",
      sandbox: "workspace-write", // "read-only" | "workspace-write" | "danger-full-access"
      defaultCwd: ""
    },
    pi: {
      enabled: false,
      authMode: "model", // "model" | "apiKey"
      modelId: "",
      apiKey: "",
      baseUrl: "",
      modelName: "",
      sandbox: "workspace-write", // "read-only" | "workspace-write"
      defaultCwd: ""
    }
  };
}

export function getCodingAgentsConfig() {
  const settings = getSettings();
  const defaults = defaultCodingAgentConfig();
  const saved = settings.codingAgents || {};
  return {
    codex: { ...defaults.codex, ...(saved.codex || {}) },
    pi: { ...defaults.pi, ...(saved.pi || {}) }
  };
}

function maskKey(k) {
  const s = String(k || "");
  if (!s) return "";
  if (s.length <= 6) return "••••";
  return s.slice(0, 3) + "••••" + s.slice(-3);
}

export function publicCodingAgentsConfig() {
  const cfg = getCodingAgentsConfig();
  const out = {};
  for (const id of ["codex", "pi"]) {
    out[id] = {
      ...cfg[id],
      apiKey: undefined,
      hasApiKey: Boolean(cfg[id].apiKey),
      maskedApiKey: maskKey(cfg[id].apiKey)
    };
  }
  return out;
}

export function saveCodingAgentsConfig(patch = {}) {
  const settings = getSettings();
  const cur = getCodingAgentsConfig();
  const next = { ...cur };
  for (const id of ["codex", "pi"]) {
    if (!patch[id] || typeof patch[id] !== "object") continue;
    const p = patch[id];
    const updated = { ...cur[id] };
    if (p.enabled !== undefined) updated.enabled = Boolean(p.enabled);
    if (["model", "apiKey", "login"].includes(p.authMode)) updated.authMode = p.authMode;
    if (p.modelId !== undefined) updated.modelId = String(p.modelId || "");
    if (p.apiKey !== undefined && p.apiKey !== "") updated.apiKey = String(p.apiKey);
    if (p.clearApiKey) updated.apiKey = "";
    if (p.baseUrl !== undefined) updated.baseUrl = String(p.baseUrl || "").trim();
    if (p.modelName !== undefined) updated.modelName = String(p.modelName || "").trim();
    if (["read-only", "workspace-write", "danger-full-access"].includes(p.sandbox)) updated.sandbox = p.sandbox;
    if (p.defaultCwd !== undefined) updated.defaultCwd = String(p.defaultCwd || "").trim();
    next[id] = updated;
  }
  settings.codingAgents = next;
  saveSettings(settings);
  return publicCodingAgentsConfig();
}

function findNpmCommand() {
  const nodeDir = path.dirname(process.execPath);
  const env = commandEnv();
  if (process.platform === "win32") {
    const bundledCli = path.join(nodeDir, "node_modules", "npm", "bin", "npm-cli.js");
    if (fs.existsSync(bundledCli)) return { exe: process.execPath, prefixArgs: [bundledCli] };
    const bundledCmd = path.join(nodeDir, "npm.cmd");
    if (fs.existsSync(bundledCmd)) return { exe: bundledCmd, prefixArgs: [] };
    const sys = findExecutable("npm", { platform: "win32", env });
    if (sys) return { exe: sys, prefixArgs: [] };
  } else {
    const bundledCli = path.join(nodeDir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js");
    if (fs.existsSync(bundledCli)) return { exe: process.execPath, prefixArgs: [bundledCli] };
    const sys = findExecutable("npm", { env });
    if (sys) return { exe: sys, prefixArgs: [] };
  }
  return null;
}

export function resolveAgentBinary(agentId) {
  const meta = CODING_AGENTS[agentId];
  if (!meta) return null;
  const binDir = path.join(MANAGED_PREFIX, "node_modules", ".bin");
  const exts = process.platform === "win32" ? [".cmd", ".exe", ""] : [""];
  for (const ext of exts) {
    const p = path.join(binDir, meta.bin + ext);
    if (fs.existsSync(p)) return { path: p, managed: true };
  }
  // Check JS entrypoint directly under managed prefix for cross-platform reliability
  const jsEntry = agentId === "codex"
    ? path.join(MANAGED_PREFIX, "node_modules", "@openai", "codex", "bin", "codex.js")
    : path.join(MANAGED_PREFIX, "node_modules", "@mariozechner", "pi-coding-agent", "dist", "cli.js");
  if (fs.existsSync(jsEntry)) return { path: jsEntry, viaNode: true, managed: true };

  const env = commandEnv();
  const globalBin = findExecutable(meta.bin, { env });
  if (globalBin) return { path: globalBin, managed: false };
  return null;
}

function probeVersion(bin) {
  return new Promise((resolve) => {
    const exe = bin.viaNode ? process.execPath : bin.path;
    const args = bin.viaNode ? [bin.path, "--version"] : ["--version"];
    execFile(exe, args, { timeout: 8000, windowsHide: true, encoding: "utf8", env: commandEnv(), shell: process.platform === "win32" && /\.cmd$/i.test(exe) }, (err, stdout, stderr) => {
      if (err) return resolve(null);
      const line = String(stdout || stderr || "").trim().split(/\r?\n/)[0];
      resolve(line || "installed");
    });
  });
}

export async function getCodingAgentsStatus() {
  const cfg = publicCodingAgentsConfig();
  const out = {};
  for (const id of ["codex", "pi"]) {
    const bin = resolveAgentBinary(id);
    const version = bin ? await probeVersion(bin) : null;
    const job = installJobs.get(id) || null;
    out[id] = {
      ...CODING_AGENTS[id],
      installed: Boolean(bin),
      managed: Boolean(bin?.managed),
      binaryPath: bin?.path || "",
      version: version || "",
      installJob: job ? { running: job.running, ok: job.ok, log: job.log.slice(-4000), startedAt: job.startedAt, finishedAt: job.finishedAt } : null,
      config: cfg[id]
    };
  }
  return { managedPrefix: MANAGED_PREFIX, npmAvailable: Boolean(findNpmCommand()), agents: out };
}

export function startAgentInstall(agentId) {
  const meta = CODING_AGENTS[agentId];
  if (!meta) throw new Error("未知的编程智能体：" + agentId);
  const existing = installJobs.get(agentId);
  if (existing?.running) return existing;
  const npm = findNpmCommand();
  if (!npm) throw new Error("未检测到 npm，无法自动安装。请先安装 Node.js/npm 或使用内置运行时的完整包。");
  ensureDir(MANAGED_PREFIX);
  const job = { running: true, ok: null, log: "正在安装 " + meta.pkg + " 到 " + MANAGED_PREFIX + " ...\n", startedAt: new Date().toISOString(), finishedAt: null };
  installJobs.set(agentId, job);

  const args = [...npm.prefixArgs, "install", "--prefix", MANAGED_PREFIX, "--no-audit", "--no-fund", meta.pkg];
  const child = spawn(npm.exe, args, {
    cwd: MANAGED_PREFIX,
    env: commandEnv(),
    windowsHide: true,
    shell: process.platform === "win32" && /\.cmd$/i.test(npm.exe)
  });
  const append = (d) => {
    job.log += d.toString("utf8");
    if (job.log.length > 32000) job.log = job.log.slice(-24000);
  };
  child.stdout?.on("data", append);
  child.stderr?.on("data", append);
  child.on("error", (err) => {
    append("\n安装启动失败: " + err.message + "\n");
    job.running = false;
    job.ok = false;
    job.finishedAt = new Date().toISOString();
  });
  child.on("close", (code) => {
    job.running = false;
    job.ok = code === 0;
    job.finishedAt = new Date().toISOString();
    append("\n安装" + (code === 0 ? "成功" : "失败，退出码 " + code) + "\n");
  });
  return job;
}

function resolveProviderCredentials(agentCfg) {
  let apiKey = agentCfg.apiKey || "";
  let baseUrl = agentCfg.baseUrl || "";
  let modelName = agentCfg.modelName || "";
  if (agentCfg.authMode === "model") {
    const models = getModels();
    const m = models.find((x) => x.id === agentCfg.modelId) || models.find((x) => (x.modelType || "chat") === "chat" && x.apiKey) || models[0];
    if (m) {
      apiKey = m.apiKey || apiKey || "blubbo-local";
      baseUrl = m.baseUrl || baseUrl;
      modelName = modelName || m.modelName || "";
    }
  }
  return { apiKey, baseUrl: baseUrl.replace(/\/+$/, ""), modelName };
}

function prepareCodexEnv(agentCfg, baseEnv) {
  const env = { ...baseEnv };
  const args = [];
  if (agentCfg.authMode === "login") return { env, args };
  const { apiKey, baseUrl, modelName } = resolveProviderCredentials(agentCfg);
  if (baseUrl && !/^https:\/\/api\.openai\.com\/v1$/i.test(baseUrl)) {
    const codexHome = path.join(CONFIG_DIR, "codex");
    ensureDir(codexHome);
    const toml = [
      'model_provider = "blubbo"',
      modelName ? 'model = ' + JSON.stringify(modelName) : "",
      "",
      "[model_providers.blubbo]",
      'name = "Blubbo"',
      "base_url = " + JSON.stringify(baseUrl),
      'env_key = "BLUBBO_CODEX_API_KEY"',
      'wire_api = "chat"'
    ].filter(Boolean).join("\n") + "\n";
    fs.writeFileSync(path.join(codexHome, "config.toml"), toml, "utf8");
    env.CODEX_HOME = codexHome;
    env.BLUBBO_CODEX_API_KEY = apiKey || "dummy-key";
    env.OPENAI_API_KEY = apiKey || "dummy-key";
  } else {
    if (apiKey) env.OPENAI_API_KEY = apiKey;
    if (modelName) args.push("-m", modelName);
  }
  return { env, args };
}

function preparePiEnv(agentCfg, baseEnv) {
  const env = { ...baseEnv };
  const args = [];
  const { apiKey, baseUrl, modelName } = resolveProviderCredentials(agentCfg);
  const piDir = path.join(CONFIG_DIR, "pi");
  ensureDir(piDir);
  if (baseUrl) {
    const modelId = modelName || "gpt-4o";
    const modelsJson = {
      providers: {
        blubbo: {
          baseUrl,
          api: "openai-completions",
          apiKey: apiKey || "blubbo-local",
          compat: { supportsDeveloperRole: false, supportsReasoningEffort: false },
          models: [{ id: modelId }]
        }
      }
    };
    fs.writeFileSync(path.join(piDir, "models.json"), JSON.stringify(modelsJson, null, 2) + "\n", "utf8");
    env.PI_CODING_AGENT_DIR = piDir;
    args.push("--provider", "blubbo", "--model", modelId);
  } else {
    if (apiKey) {
      env.OPENAI_API_KEY = apiKey;
      args.push("--api-key", apiKey);
    }
    if (modelName) args.push("--model", modelName);
  }
  return { env, args };
}

function probeCodexReview(bin) {
  return new Promise((resolve) => {
    const exe = bin.viaNode ? process.execPath : bin.path;
    const args = [...(bin.viaNode ? [bin.path] : []), "review", "--help"];
    execFile(exe, args, { timeout: 8000, windowsHide: true, encoding: "utf8", env: commandEnv(), shell: process.platform === "win32" && /\.cmd$/i.test(exe) }, (err, stdout, stderr) => {
      const text = String(stdout || "") + "\n" + String(stderr || "");
      resolve(!err && /--uncommitted/.test(text) && /--commit/.test(text));
    });
  });
}

export async function getCodexReviewSupport() {
  const bin = resolveAgentBinary("codex");
  return bin ? probeCodexReview(bin) : false;
}

export async function runCodingAgent({ agentId, task, cwd, signal, onProgress, review = false, isolationApproved = false }) {
  checkCostLimit();
  const isolation = getIsolationSettings();
  if (isolation.mode === "strict" || (isolation.mode !== "off" && !isolationApproved)) {
    throw new Error("系统沙箱已启用。外部编程智能体不在 Blubbo 沙箱内运行，因此未启动。请使用当前 Bot 模型，或在设置中关闭系统沙箱。");
  }
  const cfgAll = getCodingAgentsConfig();
  const agentCfg = cfgAll[agentId];
  if (!agentCfg || !agentCfg.enabled) throw new Error("编程智能体 " + agentId + " 未启用，请在 设置 → 编程智能体 中开启。");
  const bin = resolveAgentBinary(agentId);
  if (!bin) throw new Error("未安装 " + (CODING_AGENTS[agentId]?.name || agentId) + "，请在 设置 → 编程智能体 中点击一键安装。");

  const baseEnv = commandEnv();
  let exe = bin.viaNode ? process.execPath : bin.path;
  let args = bin.viaNode ? [bin.path] : [];
  let env = baseEnv;

  let reviewTemp = null;
  let reviewStdin = false;
  if (review && agentId === "codex") {
    const prep = prepareCodexEnv(agentCfg, baseEnv);
    env = prep.env;
    const nativeReview = await probeCodexReview(bin);
    const cfgArgs = [...prep.args];
    for (let i = 0; i + 1 < cfgArgs.length; i++) {
      if (cfgArgs[i] === "-m") {
        cfgArgs[i] = "-c";
        cfgArgs[i + 1] = "model=" + JSON.stringify(cfgArgs[i + 1]);
      }
    }
    const readonly = ["-c", 'sandbox_mode="read-only"', "-c", 'approval_policy="never"'];
    // Codex preset review scopes cannot be combined with a custom prompt.
    // Supply the exact selected scope, including non-git and file scopes, through stdin.
    if (nativeReview) args.push("review", ...readonly, ...cfgArgs, "-");
    else args.push("exec", "--json", "--skip-git-repo-check", "-C", cwd, "-s", "read-only", ...cfgArgs, "-");
    reviewStdin = true;
  } else if (agentId === "codex") {
    const prep = prepareCodexEnv(agentCfg, baseEnv);
    env = prep.env;
    args.push("exec", "--json", "--skip-git-repo-check", "-C", cwd, "-s", agentCfg.sandbox || "workspace-write", ...prep.args, task);
  } else if (agentId === "pi" && review) {
    const prep = preparePiEnv(agentCfg, baseEnv);
    env = prep.env;
    reviewTemp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-review-"));
    const promptFile = path.join(reviewTemp, "review.txt");
    fs.writeFileSync(promptFile, task, { mode: 0o600 });
    args.push("--print", "--mode", "json", "--no-session", "--tools", "read,grep,find,ls", ...prep.args, "@" + promptFile, "Complete the read-only review described in the attached file.");
  } else if (agentId === "pi") {
    const prep = preparePiEnv(agentCfg, baseEnv);
    env = prep.env;
    const toolsFlag = agentCfg.sandbox === "read-only" ? "read,grep,find,ls" : "read,bash,edit,write";
    args.push("--print", "--mode", "json", "--no-session", "--tools", toolsFlag, ...prep.args, task);
  } else {
    throw new Error("不支持的编程智能体：" + agentId);
  }

  return await new Promise((resolve) => {
    const child = spawn(exe, args, {
      cwd, env, windowsHide: true,
      shell: process.platform === "win32" && /\.cmd$/i.test(exe),
      stdio: [reviewStdin ? "pipe" : "ignore", "pipe", "pipe"]
    });

    let rawOut = "";
    let stderr = "";
    let lineBuf = "";
    let lastAssistantText = "";
    const progressLines = [];
    const timeoutMs = Math.max(30000, Math.min(3600000, (Number(getSettings().commandTimeoutSec) || 120) * 1000 * 3));
    const timer = setTimeout(() => { try { child.kill(); } catch {} }, timeoutMs);
    const onAbort = () => { try { child.kill(); } catch {} };
    signal?.addEventListener("abort", onAbort, { once: true });

    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const obj = JSON.parse(trimmed);
        // Extract progress from Codex JSONL or Pi JSONL events
        if (obj.type === "item.completed" && obj.item?.text) {
          lastAssistantText = String(obj.item.text);
          progressLines.push(lastAssistantText.slice(0, 200));
          onProgress?.(lastAssistantText.slice(0, 120));
        } else if (obj.type === "message_end" && obj.message?.role === "assistant") {
          const txt = Array.isArray(obj.message.content)
            ? obj.message.content.filter((c) => c.type === "text").map((c) => c.text).join("\n")
            : String(obj.message.content || "");
          if (txt) {
            lastAssistantText = txt;
            onProgress?.(txt.slice(0, 120));
          }
        } else if (obj.type === "tool_execution_start" || obj.type === "item.started") {
          const note = obj.toolName || obj.item?.type || obj.type;
          progressLines.push("执行: " + note);
          onProgress?.("正在执行: " + note);
        } else if (obj.type === "error" || obj.error) {
          const msg = obj.message || obj.error?.message || JSON.stringify(obj.error || obj);
          progressLines.push("错误: " + msg);
        }
      } catch {
        progressLines.push(trimmed.slice(0, 200));
      }
    };

    if (reviewStdin) {
      child.stdin.on("error", () => {});
      child.stdin.end(task);
    }
    const cleanupReview = () => {
      if (reviewTemp) { try { fs.rmSync(reviewTemp, { recursive: true, force: true }); } catch {} reviewTemp = null; }
    };
    child.stdout?.on("data", (d) => {
      const s = d.toString("utf8");
      if (rawOut.length < (review ? 500000 : 40000)) rawOut += s;
      lineBuf += s;
      let idx;
      while ((idx = lineBuf.indexOf("\n")) !== -1) {
        handleLine(lineBuf.slice(0, idx));
        lineBuf = lineBuf.slice(idx + 1);
      }
    });
    child.stderr?.on("data", (d) => {
      if (stderr.length < 16000) stderr += d.toString("utf8");
    });
    child.on("error", (err) => {
        cleanupReview();
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve({ ok: false, exitCode: -1, summary: "", stderr: err.message, progress: progressLines.slice(-20) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (lineBuf.trim()) handleLine(lineBuf);
      cleanupReview();
      resolve({
        ok: code === 0,
        exitCode: code ?? -1,
        summary: (lastAssistantText || rawOut.trim()).slice(0, review ? 200000 : 16000),
        stderr: stderr.trim().slice(0, 6000),
        progress: progressLines.slice(-20)
      });
    });
  });
}

export function registerCodingAgentTools({ tools, toolRegistry, conv, settings, sendEvent, signal, bot, fileTracker, checkpoint, planMode = false }) {
  if (planMode) return [];
  const cfg = getCodingAgentsConfig();
  const enabledAgents = ["codex", "pi"].filter((id) => cfg[id].enabled && resolveAgentBinary(id));
  if (!enabledAgents.length) return [];

  const fullName = "delegate_coding_task";
  tools.push({
    fullName,
    source: "coding-agent",
    sourceName: "编程智能体",
    description: "将复杂的编程、重构、调试或多文件代码任务委派给已启用的终端编程智能体（" + enabledAgents.join(" / ") + "）在项目目录中非交互式执行，返回结果摘要和改动的文件。",
    parameters: {
      type: "object",
      properties: {
        agent: { type: "string", enum: enabledAgents, description: "要调用的编程智能体：" + enabledAgents.join(" 或 ") },
        task: { type: "string", description: "清晰具体的编程任务说明" },
        cwd: { type: "string", description: "可选的工作目录，默认使用当前项目文件夹" }
      },
      required: ["agent", "task"]
    }
  });

  toolRegistry.set(fullName, {
    kind: "coding-agent",
    sourceName: "编程智能体",
    displayName: "委派编程智能体",
    async run(args) {
      const agentId = String(args?.agent || enabledAgents[0]);
      if (!enabledAgents.includes(agentId)) return { error: "编程智能体未启用或未安装：" + agentId };
      const task = String(args?.task || "").trim();
      if (!task) return { error: "请提供具体的编程任务 task" };

      const base = conv.workspacePath || cfg[agentId].defaultCwd || process.cwd();
      const targetCwd = args?.cwd ? resolveWorkspaceTarget(base, args.cwd) : base;
      const guard = checkFileAccess(targetCwd, conv, "在目录中运行编程智能体");
      if (!guard.ok) { logSandboxBlock(conv, guard.error); return { denied: true, error: guard.error }; }

      let isolationApproved = false;
      const isolation = getIsolationSettings();
      if (isolation.mode !== "off") {
        if (isolation.mode === "strict" || isolation.fallback !== "ask") {
          return { denied: true, error: "系统沙箱已启用。外部编程智能体需要访问自身的登录信息和网络，不能在 Blubbo 沙箱内运行。严格模式下不允许调用外部编程智能体；标准模式下可在设置中允许逐次批准降级执行。" };
        }
        const approval = await gateTool({
          category: "command", toolName: "delegate_coding_task:sandbox-fallback", kind: "command",
          summary: "外部编程智能体 (" + agentId + ") 将在 Blubbo 系统沙箱外运行，并可访问网络。是否仅本次允许：" + task.slice(0, 120),
          risky: true, forceAsk: true, conv, settings, sendEvent, signal, bot
        });
        if (!approval.allowed) return { denied: true, error: approval.error || "用户拒绝在系统沙箱外运行编程智能体" };
        isolationApproved = true;
      }

      const cmdGate = await gateTool({
        category: "command",
        toolName: "delegate_coding_task:" + agentId,
        summary: "委派编程智能体 (" + agentId + ") 执行任务：" + task.slice(0, 120),
        risky: false,
        conv, settings, sendEvent, signal, bot
      });
      if (!cmdGate.allowed) return { denied: true, error: cmdGate.error || "用户拒绝运行编程智能体" };

      if (cfg[agentId].sandbox !== "read-only") {
        const writeGate = await gateTool({
          category: "write",
          toolName: "delegate_coding_task:" + agentId,
          summary: "允许编程智能体 (" + agentId + ") 在 " + targetCwd + " 中修改文件",
          risky: false,
          conv, settings, sendEvent, signal, bot
        });
        if (!writeGate.allowed) return { denied: true, error: writeGate.error || "用户拒绝编程智能体写入文件" };
      }

      let before = null;
      let cmdSnap = null;
      if (fileTracker) { try { before = await beginSnapshot(targetCwd); } catch {} }
      if (checkpoint) { try { cmdSnap = await checkpoint.prepareCommand(targetCwd); } catch {} }

      const result = await runCodingAgent({
        agentId, task, cwd: targetCwd, signal, isolationApproved,
        onProgress: (text) => sendEvent?.("activity", { kind: "status", status: (agentId === "codex" ? "Codex" : "Pi") + "：" + text.slice(0, 60) })
      });

      if (fileTracker && before) {
        try {
          const found = await fileTracker.finishCommand(before, "delegate_coding_task");
          if (found.files.length) result.files = found.files;
          if (checkpoint && cmdSnap) checkpoint.finishCommand(cmdSnap, found.files, "delegate_coding_task");
        } catch {}
      }
      return result;
    }
  });
  return enabledAgents;
}

export function codingAgentsPrompt(enabledAgents) {
  if (!enabledAgents?.length) return "";
  return "\n\n已启用编程智能体：" + enabledAgents.map((id) => CODING_AGENTS[id]?.name || id).join("、") +
    "。遇到复杂的代码编写、多文件重构、调试或测试任务时，优先使用 delegate_coding_task 工具委派给它们执行。";
}

export function registerCodingAgentRoutes(app) {
  const formatAgentsList = async () => {
    const st = await getCodingAgentsStatus();
    const hasNpm = Boolean(findExecutable("npm") || (process.platform === "win32" && findExecutable("npm.cmd")));
    const agents = Object.values(st.agents || {}).map((a) => ({
      ...a,
      config: {
        ...(a.config || {}),
        authMode: a.config?.authMode === "apiKey" ? "api_key" : a.config?.authMode === "login" ? "cli_login" : "blubbo_model"
      }
    }));
    return { managedDir: st.managedDir || MANAGED_PREFIX, hasNpm, agents };
  };
  app.get("/api/coding-agents", async (_req, res) => {
    try { res.json(await formatAgentsList()); }
    catch (err) { res.status(500).json({ error: err.message }); }
  });
  app.get("/api/coding-agents/status", async (_req, res) => {
    try { res.json(await getCodingAgentsStatus()); }
    catch (err) { res.status(500).json({ error: err.message }); }
  });
  app.put("/api/coding-agents/:agent", (req, res) => {
    try {
      const id = req.params.agent;
      if (!CODING_AGENTS[id]) return res.status(404).json({ error: "未知的编程智能体" });
      const b = { ...(req.body || {}) };
      if (b.authMode === "blubbo_model") b.authMode = "model";
      else if (b.authMode === "api_key") b.authMode = "apiKey";
      else if (b.authMode === "cli_login") b.authMode = "login";
      const config = saveCodingAgentsConfig({ [id]: b });
      res.json({ ok: true, config: config[id] });
    } catch (err) { res.status(400).json({ error: err.message }); }
  });
  app.put("/api/coding-agents/config", (req, res) => {
    try { res.json({ ok: true, config: saveCodingAgentsConfig(req.body || {}) }); }
    catch (err) { res.status(400).json({ error: err.message }); }
  });
  app.post("/api/coding-agents/:agent/install", (req, res) => {
    try {
      const job = startAgentInstall(req.params.agent);
      res.json({ ok: true, job });
    } catch (err) { res.status(400).json({ error: err.message }); }
  });
  app.post("/api/coding-agents/codex/login", (_req, res) => {
    const bin = resolveAgentBinary("codex");
    if (!bin) return res.status(400).json({ error: "请先安装 Codex CLI" });
    try {
      const exe = bin.viaNode ? process.execPath : bin.path;
      const args = bin.viaNode ? [bin.path, "login"] : ["login"];
      const child = spawn(exe, args, { detached: true, stdio: "ignore", windowsHide: false, env: commandEnv(), shell: process.platform === "win32" && /\.cmd$/i.test(exe) });
      child.unref();
      res.json({ ok: true, message: "已启动 codex login，请在弹出的浏览器窗口中完成登录。" });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });
}
