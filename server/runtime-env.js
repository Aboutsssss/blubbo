import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";

let cached = null;
let pending = null;

function envGet(env, name) {
  const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? env[key] : undefined;
}

export function commandEnv(platform = process.platform, env = process.env) {
  const out = { ...env };
  const key = Object.keys(out).find((k) => k.toLowerCase() === "path") || (platform === "win32" ? "Path" : "PATH");
  const p = platform === "win32" ? path.win32 : path.posix;
  const exe = process.execPath;
  if (/^node(\.exe)?$/i.test(path.basename(exe.replace(/\\/g, "/")))) {
    const dir = p.dirname(exe);
    const sep = platform === "win32" ? ";" : ":";
    const parts = String(out[key] || "").split(sep).filter(Boolean);
    if (isBundledNode() || platform === "win32") {
      const same = (a, b) => platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
      out[key] = [dir, ...parts.filter((x) => !same(x, dir))].join(sep);
    }
  }
  return out;
}

export function isBundledNode() {
  const dir = path.dirname(process.execPath);
  return path.basename(dir).toLowerCase() === "runtime" && fs.existsSync(path.join(dir, "NODE-LICENSE.txt"));
}

export function findExecutable(name, { platform = process.platform, env = process.env } = {}) {
  const p = platform === "win32" ? path.win32 : path.posix;
  const candidates = [];
  if (p.isAbsolute(name)) candidates.push(name);
  else {
    const dirs = String(envGet(env, "PATH") || "").split(platform === "win32" ? ";" : ":").filter(Boolean);
    const exts = platform === "win32"
      ? (p.extname(name) ? [""] : [".exe", ".com", ".cmd", ".bat"])
      : [""];
    for (const d of dirs) for (const ext of exts) candidates.push(p.join(d.replace(/^"|"$/g, ""), name + ext));
  }
  for (const c of candidates) {
    try {
      if (!fs.statSync(c).isFile()) continue;
      if (platform !== "win32") fs.accessSync(c, fs.constants.X_OK);
      return c;
    } catch {}
  }
  return null;
}

function probe(exe, args, timeout = 5000) {
  return new Promise((resolve) => {
    try {
      execFile(exe, args, { timeout, windowsHide: true, encoding: "utf8", maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) return resolve(null);
        resolve(String(stdout || stderr || "").trim());
      });
    } catch { resolve(null); }
  });
}

export function selectShell({ platform = process.platform, env = process.env, exists = null } = {}) {
  if (platform !== "win32") return { kind: "posix", name: "/bin/sh", path: "/bin/sh" };
  const p = path.win32;
  const find = (name) => {
    if (exists) {
      if (p.isAbsolute(name)) return exists(name) ? name : null;
      const dirs = String(envGet(env, "PATH") || "").split(";").filter(Boolean);
      for (const d of dirs) {
        const c = p.join(d, name.endsWith(".exe") ? name : name + ".exe");
        if (exists(c)) return c;
      }
      return null;
    }
    return findExecutable(name, { platform, env });
  };
  const pwsh = find("pwsh");
  if (pwsh && /\.exe$/i.test(pwsh)) return { kind: "powershell", name: "PowerShell (pwsh)", path: pwsh };
  const programFiles = envGet(env, "ProgramFiles") || "C:\\Program Files";
  const installedPwsh = find(p.join(programFiles, "PowerShell", "7", "pwsh.exe"));
  if (installedPwsh) return { kind: "powershell", name: "PowerShell (pwsh)", path: installedPwsh };
  const systemRoot = envGet(env, "SystemRoot") || envGet(env, "windir") || "C:\\Windows";
  const winps = find(p.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")) || find("powershell");
  if (winps) return { kind: "powershell", name: "Windows PowerShell", path: winps };
  const cmd = envGet(env, "ComSpec") || p.join(systemRoot, "System32", "cmd.exe");
  return { kind: "cmd", name: "cmd.exe", path: cmd, fallback: true };
}

export function osName(platform = process.platform, release = os.release()) {
  if (platform === "win32") {
    const [major, minor, build] = String(release).split(".").map(Number);
    let name = "Windows";
    if (major === 10 && build >= 22000) name = "Windows 11";
    else if (major === 10) name = "Windows 10";
    else name = "Windows " + major + "." + minor;
    return name + " (" + release + ", " + os.arch() + ")";
  }
  if (platform === "darwin") return "macOS (" + release + ", " + os.arch() + ")";
  return "Linux (" + release + ", " + os.arch() + ")";
}

export async function detectEnvironment({ platform = process.platform, env = process.env } = {}) {
  const opts = { platform, env };
  const shell = selectShell(opts);
  const find = (n) => findExecutable(n, opts);

  const pythonCandidates = (platform === "win32" ? ["python", "py", "python3"] : ["python3", "python"])
    .map((n) => ({ name: n, path: find(n) })).filter((x) => x.path);

  const pythonTask = (async () => {
    for (const c of pythonCandidates) {
      const version = await probe(c.path, ["--version"], 3000);
      if (version && /^Python\s+\d/i.test(version)) return { available: true, command: c.name, path: c.path, version: version.split(/\r?\n/)[0] };
    }
    return { available: false };
  })();

  const gitPath = find("git");
  const gitTask = (async () => {
    if (!gitPath) return { available: false };
    const version = await probe(gitPath, ["--version"], 3000);
    return version ? { available: true, path: gitPath, version } : { available: false };
  })();

  const shellTask = (async () => {
    if (shell.kind !== "powershell") return null;
    const version = await probe(shell.path, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "$PSVersionTable.PSVersion.ToString()"], 10000);
    return version || null;
  })();

  const [python, git, shellVersion] = await Promise.all([pythonTask, gitTask, shellTask]);
  let finalShell = { ...shell, version: shellVersion };
  if (shell.kind === "powershell") {
    if (!shellVersion) finalShell.unavailable = true;
    else if (/\\powershell\.exe$/i.test(shell.path) || /\/powershell\.exe$/i.test(shell.path)) finalShell.name = "Windows PowerShell " + shellVersion;
    else finalShell.name = "PowerShell " + shellVersion;
  }
  return {
    platform,
    os: osName(platform),
    shell: finalShell,
    node: { path: process.execPath, version: process.version, bundled: isBundledNode() },
    python,
    git
  };
}

export function initEnvironment() {
  if (!pending) {
    pending = detectEnvironment().then((value) => {
      cached = value;
      return value;
    }).catch((err) => {
      cached = {
        platform: process.platform, os: osName(), shell: selectShell(),
        node: { path: process.execPath, version: process.version, bundled: isBundledNode() },
        python: { available: false }, git: { available: false }, error: err.message
      };
      return cached;
    });
  }
  return pending;
}

export function currentShell() {
  return cached?.shell || selectShell();
}

export function shellInstructions(info) {
  const kind = info?.shell?.kind || "posix";
  if (kind === "powershell" || (info?.platform === "win32" && kind !== "cmd")) {
    return "Windows 使用 PowerShell 语法。不要使用 bash 工具或语法，例如 head、tail、grep、sed、awk、ls -la、2>/dev/null、&&（Windows PowerShell 5.1 不支持 && 和 ||）、cd /d。" +
      "查看目录用 Get-ChildItem -Force | Select-Object -First 50；搜索文本用 Select-String；读取文件用 Get-Content -Encoding UTF8；切换目录用 Set-Location -LiteralPath 'D:\\目录'；多条命令用分号 ; 分隔；环境变量用 $env:NAME。" +
      "字符串中的单引号写成两个单引号。每次命令都从当前工作区开始，目录切换不会保留到下一次。";
  }
  if (kind === "cmd") return "当前 Windows 未找到 PowerShell，run_command 回退使用 cmd.exe，请使用 cmd 语法，不要使用 bash 命令。";
  return "run_command 使用 /bin/sh，请使用 POSIX shell 语法。每次命令都从当前工作区开始。";
}

export function commandDescription(info) {
  const base = "在当前会话的工作区目录中执行一条 shell 命令。是否需要用户批准取决于会话的权限模式。";
  if (!info) return base;
  let s = base + " 使用的 shell：" + info.shell.name + "。" + shellInstructions(info);
  s += " 可用 Node.js" + (info.node.bundled ? "（Blubbo 内置）" : "") + "：" + info.node.version + "，路径：" + info.node.path + "。";
  if (!info.python?.available) s += " 未检测到 Python，需要运行脚本时请使用 node。";
  s += " 创建或修改的文件会自动加入资料库。";
  return s;
}

export function environmentPrompt(info, cwd, projectPath = "") {
  const lines = [
    "",
    "<environment>",
    "运行环境：",
    "- 操作系统：" + info.os,
    "- run_command 使用的 shell：" + info.shell.name + "（" + info.shell.path + "）",
    "- 当前工作目录 cwd：" + cwd,
  ];
  if (projectPath) lines.push("- 项目路径：" + projectPath);
  lines.push("- Node.js：" + info.node.version + "，路径 " + info.node.path + (info.node.bundled ? "（Blubbo 内置）" : ""));
  lines.push("- Python：" + (info.python?.available ? "可用，命令 " + info.python.command + "，" + info.python.version + "，路径 " + info.python.path : "不可用（未检测到）"));
  lines.push("- PowerShell：" + (info.shell.kind === "powershell" ? (info.shell.version || "版本未知") + (info.shell.unavailable ? "（启动检测失败）" : "") : "未使用"));
  lines.push("- Git：" + (info.git?.available ? "可用，" + info.git.version : "不可用（未检测到）"));
  lines.push("- 命令规则：" + shellInstructions(info));
  if (!info.python?.available) lines.push("- Python 不可用时，请使用 node 编写和运行 JavaScript 脚本（例如 node script.js），不要尝试安装或调用 Python，除非用户要求。");
  else if (info.node.bundled) lines.push("- 运行脚本时可直接使用内置的 node。");
  lines.push("- 命令失败时，根据返回的退出码和 stderr 修正命令，不要重复执行同样的错误命令。");
  lines.push("</environment>");
  return lines.join("\n");
}
