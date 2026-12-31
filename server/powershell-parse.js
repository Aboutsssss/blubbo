// Lightweight PowerShell tokenizer used by the command guardrails.
export function splitPowerShell(command) {
  const s = String(command || "").replace(/^\uFEFF/, "");
  const segments = [];
  let tokens = [];
  let cur = "";
  let active = false;
  let separator = "";

  const endToken = () => {
    if (active) tokens.push(cur);
    cur = "";
    active = false;
  };
  const endSegment = (sep) => {
    endToken();
    if (tokens.length) segments.push({ tokens, separator });
    tokens = [];
    separator = sep;
  };

  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "`") {
      if (i + 1 < s.length) {
        const n = s[++i];
        if (n === "\r" && s[i + 1] === "\n") { i++; continue; }
        if (n === "\n" || n === "\r") continue;
        cur += n; active = true;
      }
      continue;
    }
    if (c === "'" || c === "‘" || c === "’") {
      active = true;
      for (i++; i < s.length; i++) {
        if (s[i] === "'" || s[i] === "‘" || s[i] === "’") {
          if (s[i + 1] === "'" || s[i + 1] === "‘" || s[i + 1] === "’") { cur += "'"; i++; continue; }
          break;
        }
        cur += s[i];
      }
      continue;
    }
    if (c === '"' || c === "“" || c === "”") {
      active = true;
      for (i++; i < s.length; i++) {
        const d = s[i];
        if (d === "`" && i + 1 < s.length) { cur += s[++i]; continue; }
        if (d === '"' || d === "“" || d === "”") {
          if (s[i + 1] === '"') { cur += '"'; i++; continue; }
          break;
        }
        cur += d;
      }
      continue;
    }
    if (c === "<" && s[i + 1] === "#") {
      const end = s.indexOf("#>", i + 2);
      i = end < 0 ? s.length : end + 1;
      continue;
    }
    if (c === "#" && !active) {
      while (i + 1 < s.length && s[i + 1] !== "\n") i++;
      continue;
    }
    if (c === ";" || c === "\n" || c === "\r" || c === "|" || c === "&" || c === "{" || c === "}" || c === "(" || c === ")" ) {
      let sep = c;
      if ((c === "|" || c === "&") && s[i + 1] === c) { sep += c; i++; }
      endSegment(sep);
      continue;
    }
    if (/\s/.test(c) || c === ",") {
      endToken();
      continue;
    }
    cur += c;
    active = true;
  }
  endSegment("");
  return segments;
}

const ALIASES = {
  rm: "remove-item", del: "remove-item", erase: "remove-item", rd: "remove-item", rmdir: "remove-item", ri: "remove-item",
  gc: "get-content", cat: "get-content", type: "get-content", gp: "get-itemproperty",
  iwr: "invoke-webrequest", curl: "invoke-webrequest", wget: "invoke-webrequest",
  irm: "invoke-restmethod", iex: "invoke-expression",
  saps: "start-process", start: "start-process",
  sp: "set-itemproperty", rp: "remove-itemproperty", ni: "new-item",
  kill: "stop-process", spps: "stop-process",
  icm: "invoke-command"
};

export function canonicalPowerShellName(token) {
  let n = String(token || "").trim().toLowerCase();
  const base = n.split(/[\\/]/).pop();
  if (n.includes("\\") || n.includes("/")) {
    if (base.endsWith(".exe") || n.includes("microsoft.powershell.") || /^[a-z]:/.test(n)) n = base;
  }
  n = n.replace(/\.exe$/, "");
  return ALIASES[n] || n;
}

function commandParts(tokens) {
  let i = 0;
  // Skip assignment prefixes such as $x = Remove-Item ...
  for (let j = 0; j < tokens.length; j++) {
    if (tokens[j].startsWith("$") && tokens[j].includes("=")) { i = j + 1; continue; }
    if (tokens[j].startsWith("$") && tokens[j + 1] === "=") { i = j + 2; break; }
    break;
  }
  if (tokens[i] === ".") i++;
  const name = canonicalPowerShellName(tokens[i]);
  return { name, args: tokens.slice(i + 1) };
}

function protectedTarget(arg) {
  let t = String(arg || "").trim().toLowerCase().replace(/\//g, "\\");
  t = t.replace(/^filesystem::/, "").replace(/^\\\\\?\\/, "");
  t = t.replace(/\\(\*|\*\.\*)$/, "");
  t = t.replace(/\\+$/, "");
  if (/^[a-z]:$/.test(t)) return true;
  if (["~", "$home", "$env:userprofile", "$env:systemroot", "$env:windir", "$env:homedrive", "$psdrive", "$pshome"].includes(t)) return true;
  if (/^[a-z]:\\windows(\\system32)?$/.test(t)) return true;
  if (/^[a-z]:\\program files( \(x86\))?$/.test(t)) return true;
  if (/^[a-z]:\\users(\\[^\\]+)?$/.test(t)) return true;
  if (t === "hkcu:" || t === "hklm:") return true;
  return false;
}

export function analyzePowerShell(command, depth = 0) {
  const blocked = [];
  let network = false;
  let risky = false;
  const segments = splitPowerShell(command);

  segments.forEach((seg, index) => {
    let { name, args } = commandParts(seg.tokens);
    // & "C:\Program Files\...\cmd.exe" is a separate segment because & is a separator.
    if (!name) return;

    if (name === "remove-item") {
      risky = true;
      const targets = args.filter((a) => !a.startsWith("-"));
      // Parameter: value form, e.g. -Path:C:\
      for (const a of args) {
        const m = String(a).match(/^-(?:path|literalpath|lp|pspath):(.+)$/i);
        if (m) targets.push(m[1]);
      }
      const prev = segments[index - 1];
      if (seg.separator === "|" && prev) {
        targets.push(...prev.tokens.slice(1).filter((a) => !a.startsWith("-")));
      }
      if (targets.some(protectedTarget)) blocked.push({ label: "PowerShell 删除根目录或系统/用户目录" });
    }

    if (["move-item", "clear-content", "set-content", "rename-item", "set-item", "new-item"].includes(name)) {
      if (args.some((a) => /^(hklm:|hkey_local_machine|registry::hkey_local_machine)/i.test(a))) blocked.push({ label: "修改或删除 HKLM 注册表" });
    }
    if (["set-itemproperty", "remove-itemproperty", "remove-item", "new-itemproperty", "clear-item"].includes(name)) {
      if (args.some((a) => /^(hklm:|hkey_local_machine|registry::hkey_local_machine)/i.test(a))) blocked.push({ label: "修改或删除 HKLM 注册表" });
      risky = true;
    }
    if (["format-volume", "clear-disk", "initialize-disk", "remove-partition", "clear-recyclebin"].includes(name)) {
      risky = true;
      if (name !== "clear-recyclebin") blocked.push({ label: "格式化或清除磁盘" });
    }
    if (["stop-computer", "restart-computer"].includes(name)) {
      risky = true;
      blocked.push({ label: "关机或重启" });
    }
    if (["disable-computerrestore"].includes(name)) blocked.push({ label: "关闭系统还原" });

    if (["invoke-webrequest", "invoke-restmethod", "start-bitstransfer", "send-mailmessage", "invoke-webrequest"].includes(name)) network = true;
    if (name === "start-process" || name === "stop-process") risky = risky || name === "stop-process";

    if (name === "start-process" || name === "invoke-command" || name === "invoke-expression" ||
        name === "powershell" || name === "pwsh" || name === "cmd") {
      if (name === "powershell" || name === "pwsh") {
        if (args.some((a) => /^-(e|ec|en|enc|enco|encod|encode|encoded|encodedc|encodedco|encodedcom|encodedcomm|encodedcomma|encodedcomman|encodedcommand)$/i.test(a))) {
          blocked.push({ label: "执行编码命令" });
        }
      }
      const inner = args.map((a) => a).join(" ");
      if (depth < 3 && inner && (name === "invoke-expression" || name === "invoke-command" || name === "powershell" || name === "pwsh" || name === "cmd" || name === "start-process")) {
        const cleaned = args.filter((a, j) => {
          if (name === "cmd") return !/^\/[ck]$/i.test(a);
          return !(j === 0 && /^-(command|c|file|filepath|filePath|argumentlist)$/i.test(a));
        }).join(" ");
        const sub = analyzePowerShell(cleaned, depth + 1);
        blocked.push(...sub.blocked);
        network ||= sub.network;
        risky ||= sub.risky;
      }
      if (name === "invoke-expression") risky = true;
    }
  });

  const text = String(command || "");
  if (/(?:System\.)?Net\.(WebClient|HttpClient|WebRequest)|DownloadString|DownloadFile|OpenReadAsync/i.test(text)) network = true;
  if (/\[(?:System\.)?IO\.(?:File|Directory)\]::Delete/i.test(text)) {
    risky = true;
    const calls = [...text.matchAll(/\[(?:System\.)?IO\.Directory\]::Delete\s*\(\s*['"]([^'"]+)['"]/gi)];
    if (calls.some((m) => protectedTarget(m[1]))) blocked.push({ label: "PowerShell 删除根目录或系统/用户目录" });
  }
  return { blocked, network, risky, segments };
}

export function isPowerShellRisky(command) {
  return analyzePowerShell(command).risky;
}
