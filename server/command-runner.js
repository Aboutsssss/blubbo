import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import path from "node:path";
import { getIsolationSettings, spawnIsolated } from "./windows-sandbox.js";
import { commandEnv, initEnvironment } from "./runtime-env.js";

// Send the script over stdin so quotes, newlines and Unicode never depend on
// Windows command-line quoting.
export const POWERSHELL_BOOTSTRAP =
  "$__b_ms = New-Object System.IO.MemoryStream; " +
  "[Console]::OpenStandardInput().CopyTo($__b_ms); " +
  "$__b_src = [System.Text.Encoding]::UTF8.GetString($__b_ms.ToArray()); " +
  ". ([ScriptBlock]::Create($__b_src))";

export function buildPowerShellScript(command) {
  const encoded = Buffer.from(String(command), "utf8").toString("base64");
  return [
    "$ErrorActionPreference = 'Continue'",
    "$ProgressPreference = 'SilentlyContinue'",
    "$__b_utf8 = New-Object System.Text.UTF8Encoding($false)",
    "try { [Console]::OutputEncoding = $__b_utf8 } catch {}",
    "try { [Console]::InputEncoding = $__b_utf8 } catch {}",
    "$OutputEncoding = $__b_utf8",
    "try { & chcp.com 65001 *> $null } catch {}",
    "$global:Error.Clear()",
    "$global:LASTEXITCODE = 0",
    "$__b_code = 0",
    "$__b_ok = $true",
    "try {",
    "  $__b_cmd = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + encoded + "'))",
    "  . ([ScriptBlock]::Create($__b_cmd)) | Out-String -Stream -Width 4096 | ForEach-Object { [Console]::Out.WriteLine($_) }",
    "  $__b_ok = $?",
    "} catch {",
    "  $__b_ok = $false",
    "  [Console]::Error.WriteLine(($_ | Out-String -Width 4096).TrimEnd())",
    "  $__b_code = 1",
    "}",
    "if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { $__b_code = [int]$LASTEXITCODE }",
    "elseif (-not $__b_ok -or $global:Error.Count -gt 0) { if ($__b_code -eq 0) { $__b_code = 1 } }",
    "exit $__b_code",
    ""
  ].join("\r\n");
}

export function cleanPowerShellError(text) {
  const s = String(text || "");
  const idx = s.indexOf("#< CLIXML");
  if (idx < 0) return s;
  const prefix = s.slice(0, idx);
  const rest = s.slice(idx);
  const out = [];
  const re = /<S S="(Error|warning|Warning)">([\s\S]*?)<\/S>/g;
  let m;
  while ((m = re.exec(rest))) {
    out.push(m[2]
      .replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&"));
  }
  return out.length ? prefix + out.join("") : ( /<Objs[\s\S]*<\/Objs>/.test(rest) ? prefix : s );
}


async function launchIsolatedIfNeeded(command, cwd, shell, env, options) {
  const isolation = options.isolation;
  if (!isolation) return null;
  if (isolation.fallbackApproved) return null;
  const input = shell.kind === "powershell" ? buildPowerShellScript(command) : "";
  const child = await spawnIsolated({
    command, cwd, shell, env, input,
    options: { ...options, powershellArgs: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", POWERSHELL_BOOTSTRAP] }
  });
  return child;
}

function killTree(child, platform) {
  if (child?.blubboIsolated) {
    try { child.stdin.end(); } catch {}
    const timer = setTimeout(() => { try { child.kill(); } catch {} }, 3000);
    timer.unref?.();
    return;
  }
  if (!child || !child.pid) return;
  if (platform === "win32" && process.platform === "win32") {
    try {
      const root = process.env.SystemRoot || "C:\\Windows";
      const k = spawn(path.join(root, "System32", "taskkill.exe"), ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      k.on("error", () => { try { child.kill(); } catch {} });
      return;
    } catch {}
  }
  try { child.kill(); } catch {}
}

function effectiveOptions(options) {
  if (options.isolation !== undefined) return options;
  if (getIsolationSettings().mode === "off") return options;
  return { ...options, isolation: { root: "", network: false } };
}

export async function runShell(command, cwd, signal, options = {}) {
  options = effectiveOptions(options);
  const info = options.environment || await initEnvironment();
  const shell = info.shell;
  const platform = info.platform || process.platform;
  return new Promise(async (resolve) => {
    let child;
    let input = null;
    try {
      const env = commandEnv(platform);
const isolatedChild = options.isolation ? await launchIsolatedIfNeeded(command, cwd, shell, env, options) : null;
if (isolatedChild) {
  child = isolatedChild;
} else if (shell.kind === "powershell") {
        input = buildPowerShellScript(command);
        child = spawn(shell.path, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", POWERSHELL_BOOTSTRAP], {
          cwd, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"]
        });
      } else if (shell.kind === "cmd") {
        child = spawn(shell.path || "cmd.exe", ["/d", "/s", "/c", "chcp 65001 >nul & " + command], {
          cwd, env, windowsHide: true, windowsVerbatimArguments: true
        });
      } else {
        child = spawn(command, { cwd, shell: true, windowsHide: true, env });
      }
    } catch (err) {
      resolve({ exitCode: -1, stdout: "", stderr: err.message, cwd, shell: shell.name });
      return;
    }

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let finished = false;
    const outDec = new StringDecoder("utf8");
    const errDec = new StringDecoder("utf8");
    const timer = setTimeout(() => { timedOut = true; killTree(child, platform); }, options.timeout || 120000);
    const onAbort = () => killTree(child, platform);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();

    child.stdout.on("data", (d) => { if (stdout.length < 20000) stdout += outDec.write(d); });
    child.stderr.on("data", (d) => { if (stderr.length < 32000) stderr += errDec.write(d); });

    const finish = (code, extraError = "") => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      stdout += outDec.end();
      stderr += errDec.end();
      if (shell.kind === "powershell") stderr = cleanPowerShellError(stderr);
      stderr = [stderr.trimEnd(), extraError].filter(Boolean).join("\n");
      let exitCode = code;
      if (timedOut) {
        exitCode = exitCode || -1;
        stderr = [stderr, "命令执行超时，已终止。"].filter(Boolean).join("\n");
      } else if (signal?.aborted) {
        exitCode = exitCode || -1;
        stderr = [stderr, "命令已停止。"].filter(Boolean).join("\n");
      }
      if (exitCode == null) exitCode = -1;
      const result = { exitCode, stdout: stdout.slice(0, 20000), stderr: stderr.slice(0, 8000), cwd, shell: shell.name };
      if (child.blubboIsolated) result.sandbox = { mode: child.blubboMode };
      if (exitCode !== 0) {
        result.success = false;
        if (!result.stderr) result.stderr = "命令退出，退出码 " + exitCode + "。" + (result.stdout ? "" : "命令没有输出错误信息。");
        result.hint = platform === "win32"
          ? "命令失败（退出码 " + exitCode + "）。当前系统是 Windows，请查看 stderr，并改用 " + shell.name + " 的语法重试。"
          : "命令失败（退出码 " + exitCode + "）。请查看 stderr 并修正命令。";
      }
      resolve(result);
    };
    child.on("error", (err) => finish(-1, err.message));
    child.on("close", (code) => finish(code));
    if (input !== null) {
      child.stdin.on("error", () => {});
      child.stdin.end(Buffer.from(input, "utf8"));
    } else if (!child.blubboIsolated) {
      child.stdin?.end();
    }
  });
}


const backgroundJobs = new Map(); // jobId -> job state
let jobSeq = 0;

export async function startBackgroundShell(command, cwd, options = {}) {
  options = effectiveOptions(options);
  const info = options.environment || await initEnvironment();
  const shell = info.shell;
  const platform = info.platform || process.platform;
  const env = commandEnv(platform);
  const jobId = "cmd_" + (++jobSeq) + "_" + Math.random().toString(36).slice(2, 6);

  let child, input = null;
let isolatedChild = null;
try {
  isolatedChild = options.isolation ? await launchIsolatedIfNeeded(command, cwd, shell, env, { ...options, timeout: Math.max(10000, Math.min(3600000, options.timeout || 600000)) }) : null;
} catch (err) {
  if (options.isolation) return { error: err.message };
  throw err;
}
if (isolatedChild) {
  child = isolatedChild;
} else if (shell.kind === "powershell") {
    input = buildPowerShellScript(command);
    child = spawn(shell.path, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", POWERSHELL_BOOTSTRAP], {
      cwd, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"]
    });
  } else if (shell.kind === "cmd") {
    child = spawn(shell.path || "cmd.exe", ["/d", "/s", "/c", "chcp 65001 >nul & " + command], {
      cwd, env, windowsHide: true, windowsVerbatimArguments: true
    });
  } else {
    child = spawn(command, { cwd, shell: true, windowsHide: true, env });
  }

  const outDec = new StringDecoder("utf8");
  const errDec = new StringDecoder("utf8");
  const job = {
    jobId, command, cwd, shell: shell.name, pid: child.pid || null,
    status: "running", exitCode: null, stdout: "", stderr: "",
    startedAt: new Date().toISOString(), finishedAt: null,
    child, platform, beforeSnapshot: options.beforeSnapshot || null, cmdSnap: options.cmdSnap || null,
    harvested: false, waiters: []
  };
  backgroundJobs.set(jobId, job);

  const maxMs = Math.max(10000, Math.min(3600000, options.timeout || 600000));
  const timer = setTimeout(() => {
    if (job.status === "running") {
      job.stderr += "\n后台命令运行超时，已终止。";
      killTree(child, platform);
    }
  }, maxMs);
  timer.unref?.();

  child.stdout?.on("data", (d) => {
    job.stdout += outDec.write(d);
    if (job.stdout.length > 40000) job.stdout = job.stdout.slice(-30000);
  });
  child.stderr?.on("data", (d) => {
    job.stderr += errDec.write(d);
    if (job.stderr.length > 20000) job.stderr = job.stderr.slice(-16000);
  });

  const done = (code, extra = "") => {
    if (job.status !== "running") return;
    clearTimeout(timer);
    job.stdout += outDec.end();
    job.stderr += errDec.end();
    if (shell.kind === "powershell") job.stderr = cleanPowerShellError(job.stderr);
    if (extra) job.stderr = [job.stderr.trimEnd(), extra].filter(Boolean).join("\n");
    job.exitCode = code == null ? -1 : code;
    job.status = job.exitCode === 0 ? "done" : "error";
    job.finishedAt = new Date().toISOString();
    for (const fn of job.waiters.splice(0)) fn();
  };
  child.on("error", (err) => done(-1, err.message));
  child.on("close", (code) => done(code));
  if (input !== null) {
    child.stdin.on("error", () => {});
    child.stdin.end(Buffer.from(input, "utf8"));
  } else if (!child.blubboIsolated) {
    child.stdin?.end();
  }

  return { jobId, pid: job.pid, status: "running", cwd, shell: shell.name };
}

export async function pollBackgroundShell(jobId, waitSec = 0) {
  const job = backgroundJobs.get(jobId);
  if (!job) return null;
  const ms = Math.max(0, Math.min(30000, (Number(waitSec) || 0) * 1000));
  if (job.status === "running" && ms > 0) {
    await new Promise((resolve) => {
      const t = setTimeout(resolve, ms);
      job.waiters.push(() => { clearTimeout(t); resolve(); });
    });
  }
  return job;
}

export function stopBackgroundShell(jobId) {
  const job = backgroundJobs.get(jobId);
  if (!job) return null;
  if (job.status === "running") {
    killTree(job.child, job.platform);
    job.status = "stopped";
    job.exitCode = -1;
    job.finishedAt = new Date().toISOString();
    for (const fn of job.waiters.splice(0)) fn();
  }
  return job;
}
