import { analyzePowerShell } from "./powershell-parse.js";
import { isolationFileAccess } from "./windows-sandbox.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DATA_DIR, getSettings, saveSettings } from "./store.js";
import { addLog } from "./monitor.js";

// Guardrails for local tools. This is not virtual-machine isolation: it limits
// what Blubbo's own file and command tools may touch, in every permission mode.

export const DEFAULT_BLOCKED_PATTERNS = [
  { id: "format", label: "格式化磁盘", pattern: "(^|[\\s;&|])format(\\.com|\\.exe)?\\s+[a-z]:" },
  { id: "diskpart", label: "diskpart 磁盘分区", pattern: "(^|[\\s;&|])diskpart(\\.exe)?\\b" },
  { id: "del-root", label: "删除磁盘根目录或系统/用户目录", pattern: "(^|[\\s;&|])(del|erase|rd|rmdir)(\\.exe)?\\b[^\\n]*\\/s\\b[^\\n]*(\\s[a-z]:\\\\?(\\s|$)|\\\\windows|\\\\users\\\\[^\\\\\\s]+\\\\?(\\s|$)|%userprofile%|%systemroot%)" },
  { id: "remove-item-root", label: "Remove-Item 递归删除根目录或系统/用户目录", pattern: "remove-item\\b[^\\n]*-recurse\\b[^\\n]*(\\s[a-z]:\\\\?(\\s|$)|\\\\windows|\\\\users\\\\[^\\\\\\s]+\\\\?(\\s|$)|\\$env:userprofile|\\$home|(^|\\s)~(\\s|$))" },
  { id: "rm-rf-root", label: "rm -rf 删除根目录或主目录", pattern: "(^|[\\s;&|])rm\\s+(-[a-z]*r[a-z]*f[a-z]*|-[a-z]*f[a-z]*r[a-z]*|-r\\s+-f|-f\\s+-r|--recursive)\\s+(/|~|\\$home|/\\*|~/)(\\s|$|\\*)" },
  { id: "reg-hklm", label: "修改或删除 HKLM 注册表", pattern: "(^|[\\s;&|])reg(\\.exe)?\\s+(delete|add)\\s+(hklm|hkey_local_machine)" },
  { id: "bcdedit", label: "修改启动配置 bcdedit", pattern: "(^|[\\s;&|])bcdedit(\\.exe)?\\b" },
  { id: "shutdown", label: "关机或重启", pattern: "(^|[\\s;&|])(shutdown(\\.exe)?|restart-computer|stop-computer)\\b" },
  { id: "defender", label: "关闭 Windows Defender", pattern: "set-mppreference|add-mppreference\\b[^\\n]*-exclusion|(^|[\\s;&|])sc(\\.exe)?\\s+(stop|config)\\s+(windefend|wdnissvc)" },
  { id: "vssadmin", label: "删除卷影副本", pattern: "vssadmin(\\.exe)?\\s+delete\\s+shadows|wmic\\s+shadowcopy\\s+delete" },
  { id: "cipher", label: "cipher /w 擦除磁盘", pattern: "(^|[\\s;&|])cipher(\\.exe)?\\s+/w" },
  { id: "takeown", label: "接管系统目录权限", pattern: "(takeown|icacls)(\\.exe)?\\b[^\\n]*(\\\\windows|\\\\program files|[a-z]:\\\\?(\\s|$))" },
  { id: "accounts", label: "修改用户或管理员组", pattern: "(^|[\\s;&|])net(\\.exe)?\\s+(user|localgroup)\\b|add-localgroupmember|new-localuser" },
  { id: "schtasks", label: "创建计划任务持久化", pattern: "(^|[\\s;&|])schtasks(\\.exe)?\\s+/create|register-scheduledtask" },
  { id: "encoded", label: "执行编码命令", pattern: "(powershell|pwsh)(\\.exe)?\\b[^\\n]*\\s-(e|en|enc|enco|encod|encode|encoded|encodedc|encodedco|encodedcom|encodedcomm|encodedcomma|encodedcomman|encodedcommand)\\b|frombase64string" },
  { id: "download-exec", label: "下载并直接执行", pattern: "(iwr|invoke-webrequest|irm|invoke-restmethod|curl|wget|invoke-expression|iex)\\b[^\\n]*\\|\\s*(iex|invoke-expression|bash|sh|zsh|powershell|pwsh|cmd)\\b" }
];

const NETWORK_RE = /\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|nc|ncat|ssh|scp|sftp|ftp|telnet|bitsadmin|start-bitstransfer)\b|\b(npm|pnpm|yarn|pip|pip3|git)\s+(install|i|clone|fetch|pull|push)\b/i;

export function getSandboxSettings() {
  const s = getSettings().sandbox || {};
  return {
    enabled: s.enabled !== false,
    fileScope: s.fileScope !== false,
    dangerousCommands: s.dangerousCommands !== false,
    sensitivePaths: s.sensitivePaths !== false,
    network: s.network === "ask" ? "ask" : "allow",
    allowList: Array.isArray(s.allowList) ? s.allowList.filter((x) => typeof x === "string") : [],
    blockedPatterns: Array.isArray(s.blockedPatterns) ? s.blockedPatterns : DEFAULT_BLOCKED_PATTERNS
  };
}

export function saveSandboxSettings(patch = {}) {
  const settings = getSettings();
  const cur = getSandboxSettings();
  const next = { ...cur };
  for (const key of ["enabled", "fileScope", "dangerousCommands", "sensitivePaths"]) {
    if (patch[key] !== undefined) next[key] = Boolean(patch[key]);
  }
  if (patch.network !== undefined) next.network = patch.network === "ask" ? "ask" : "allow";
  if (Array.isArray(patch.allowList)) next.allowList = patch.allowList.map((x) => String(x).trim()).filter(Boolean).slice(0, 50);
  if (Array.isArray(patch.blockedPatterns)) {
    next.blockedPatterns = patch.blockedPatterns
      .filter((x) => x && typeof x.pattern === "string" && x.pattern.trim())
      .slice(0, 100)
      .map((x, i) => ({ id: String(x.id || "custom-" + i), label: String(x.label || x.pattern).slice(0, 80), pattern: String(x.pattern) }));
  }
  settings.sandbox = next;
  saveSettings(settings);
  return next;
}

function stripDevicePrefix(value) {
  let v = String(value || "");
  if (/^\\\\\?\\UNC\\/i.test(v)) v = "\\\\" + v.slice(8);
  else if (/^\\\\\?\\/.test(v) || /^\\\\\.\\/.test(v)) v = v.slice(4);
  return v;
}

function realpathExisting(target) {
  let current = target;
  const tail = [];
  for (let i = 0; i < 64; i++) {
    try {
      const real = fs.realpathSync.native ? fs.realpathSync.native(current) : fs.realpathSync(current);
      return tail.length ? path.join(real, ...tail.reverse()) : real;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return target;
      tail.push(path.basename(current));
      current = parent;
    }
  }
  return target;
}

export function canonicalPath(input, base) {
  let raw = stripDevicePrefix(String(input || ".").trim().replace(/^["']|["']$/g, ""));
  if (raw === "~" || raw.startsWith("~/") || raw.startsWith("~\\")) raw = path.join(os.homedir(), raw.slice(1));
  const resolved = path.isAbsolute(raw) || /^[a-zA-Z]:[\\/]/.test(raw) ? path.resolve(raw) : path.resolve(base || process.cwd(), raw);
  return realpathExisting(resolved);
}

function norm(p) {
  const v = path.resolve(p);
  return process.platform === "win32" ? v.toLowerCase() : v;
}

function isWithin(root, target) {
  if (!root) return false;
  const a = norm(realpathExisting(path.resolve(root)));
  const b = norm(target);
  const rel = path.relative(a, b);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
}

function sensitiveRoots() {
  const home = os.homedir();
  const local = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  const roaming = process.env.APPDATA || path.join(home, "AppData", "Roaming");
  return [
    path.join(local, "Google", "Chrome", "User Data"),
    path.join(local, "Microsoft", "Edge", "User Data"),
    path.join(local, "BraveSoftware"),
    path.join(roaming, "Mozilla", "Firefox", "Profiles"),
    path.join(home, ".config", "google-chrome"),
    path.join(home, ".config", "chromium"),
    path.join(home, ".mozilla"),
    path.join(home, ".ssh"),
    path.join(home, ".aws"),
    path.join(home, ".gnupg"),
    path.join(roaming, "Microsoft", "Credentials"),
    path.join(local, "Microsoft", "Credentials"),
    "C:\\Windows\\System32\\config",
    path.join(DATA_DIR, "plugin-oauth.json"),
    path.join(DATA_DIR, "web-search-settings.json"),
    path.join(DATA_DIR, "models.json"),
    path.join(DATA_DIR, "settings.json"),
    path.join(DATA_DIR, "channels.json")
  ];
}

export function checkSensitivePath(target) {
  const cfg = getSandboxSettings();
  if (!cfg.enabled || !cfg.sensitivePaths) return null;
  const real = canonicalPath(target);
  for (const root of sensitiveRoots()) {
    if (isWithin(root, real)) {
      return "沙箱防护已阻止访问敏感位置：" + target + "。浏览器登录数据、SSH/云凭据、系统凭据和 Blubbo 自身的密钥文件不允许读取或修改。";
    }
  }
  return null;
}

export function allowedRoots(conv) {
  const roots = [];
  if (conv?.workspacePath) roots.push(conv.workspacePath);
  roots.push(path.join(DATA_DIR, "tmp"));
  roots.push(os.tmpdir());
  for (const extra of getSandboxSettings().allowList) roots.push(extra);
  return roots;
}

export function checkFileAccess(target, conv, action = "访问") {
  const sensitive = checkSensitivePath(target);
  if (sensitive) return { ok: false, error: sensitive };
  const cfg = getSandboxSettings();
  const base = conv?.workspacePath || process.cwd();
  const real = canonicalPath(target, base);
  const isolated = isolationFileAccess(real, conv, action);
  if (isolated && !isolated.ok) return isolated;
  if (!cfg.enabled || !cfg.fileScope) return { ok: true };
  if (allowedRoots(conv).some((root) => isWithin(root, real))) return { ok: true };
  return {
    ok: false,
    outside: true,
    path: real,
    error: "沙箱防护已阻止" + action + "项目文件夹之外的路径：" + real + "。如确需访问，请在 设置 → 电脑操控 的沙箱防护中把它添加到允许列表。"
  };
}

export function normalizeCommand(command) {
  return String(command || "")
    .replace(/\^/g, "")
    .replace(/\x60/g, "")
    .replace(/["']/g, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function checkCommand(command, conv) {
  const cfg = getSandboxSettings();
  if (!cfg.enabled) return { ok: true };
  const text = normalizeCommand(command);
  if (cfg.dangerousCommands) {
    for (const rule of cfg.blockedPatterns) {
      let re;
      try { re = new RegExp(rule.pattern, "i"); } catch { continue; }
      if (re.test(text) || re.test(String(command || ""))) {
        const error = "沙箱防护已拦截危险命令（" + rule.label + "）。该拦截在所有权限模式下都生效，包括自动审批和完全访问。";
        addLog({ type: "sandbox", level: "warn", conversationId: conv?.id, message: error + " 命令：" + String(command).slice(0, 300) });
        return { ok: false, error };
      }
    }
  }
  if (cfg.sensitivePaths) {
    const markers = ["\\.ssh", "/.ssh", "\\.aws", "/.aws", "user data", "login data", "\\config\\sam", "plugin-oauth.json", "web-search-settings.json"];
    if ([text, String(command || "").toLowerCase()].some((p) => markers.some((m) => p.includes(m)))) {
      const error = "沙箱防护已拦截访问敏感位置的命令（浏览器登录数据、SSH/云凭据或 Blubbo 密钥）。";
      addLog({ type: "sandbox", level: "warn", conversationId: conv?.id, message: error + " 命令：" + String(command).slice(0, 300) });
      return { ok: false, error };
    }
  }
  const ps = analyzePowerShell(command);
  if (cfg.dangerousCommands && ps.blocked.length) {
    const label = ps.blocked[0].label;
    const error = "沙箱防护已拦截危险命令（" + label + "）。该拦截在所有权限模式下都生效，包括自动审批和完全访问。";
    addLog({ type: "sandbox", level: "warn", conversationId: conv?.id, message: error + " 命令：" + String(command).slice(0, 300) });
    return { ok: false, error };
  }
  if (cfg.sensitivePaths) {
    for (const seg of ps.segments) {
      for (const token of seg.tokens) {
        let value = String(token);
        const param = value.match(/^-[A-Za-z]+:(.+)$/);
        if (param) value = param[1];
        if (!value || value.startsWith("-")) continue;
        value = value
          .replace(/^FileSystem::/i, "")
          .replace(/^\$\{?env:(USERPROFILE|HOME)\}?/i, os.homedir())
          .replace(/^\$HOME(?=[\\/]|$)/i, os.homedir());
        if (process.platform === "win32" || /[\\/]/.test(value) || value.startsWith(".")) {
          // Resolve Windows-style separators for sensitivity checks on every platform.
          const candidates = [value];
          if (value.includes("\\")) candidates.push(value.replace(/\\/g, "/"));
          for (const candidate of candidates) {
            const abs = path.resolve(conv?.workspacePath || process.cwd(), candidate.startsWith("~/") || candidate === "~" ? os.homedir() + candidate.slice(1) : candidate);
            const sensitive = checkSensitivePath(abs);
            if (sensitive) {
              logSandboxBlock(conv, sensitive);
              return { ok: false, error: sensitive };
            }
          }
        }
      }
    }
  }
  return { ok: true, network: cfg.network === "ask" && (NETWORK_RE.test(text) || ps.network) };
}

export function logSandboxBlock(conv, message) {
  addLog({ type: "sandbox", level: "warn", conversationId: conv?.id, message });
}

export function registerSandboxRoutes(app) {
  app.get("/api/sandbox", (_req, res) => res.json(getSandboxSettings()));
  app.put("/api/sandbox", (req, res) => {
    try { res.json(saveSandboxSettings(req.body || {})); }
    catch (err) { res.status(400).json({ error: err.message }); }
  });
}

