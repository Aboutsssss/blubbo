import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { normalizeMode } from "./agent-tools.js";
import { saveFileBuffer } from "./files.js";
import { mediaAttachment } from "./media.js";
import { addLog } from "./monitor.js";

// ---------- emergency stop ----------
const activeChildren = new Set();
let stopGeneration = 0;
const stopListeners = new Set();

export function emergencyStopComputer() {
  stopGeneration++;
  for (const child of activeChildren) {
    try { child.kill(); } catch {}
  }
  activeChildren.clear();
  for (const fn of stopListeners) fn();
  return true;
}

export function computerStopped(since) {
  return stopGeneration !== since;
}

// ---------- capability detection ----------
function has(cmd) {
  try {
    execFileSync(process.platform === "win32" ? "where" : "which", [cmd], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function computerCapabilities() {
  const platform = process.platform;
  if (platform === "win32") {
    return { platform, supported: true, backend: "powershell", screenshot: true, input: true };
  }
  if (platform === "darwin") {
    return { platform, supported: true, backend: "screencapture+osascript", screenshot: has("screencapture"), input: has("osascript") };
  }
  if (platform === "linux") {
    const xdotool = has("xdotool");
    const shot = has("scrot") || has("import") || has("gnome-screenshot") || has("ffmpeg");
    const display = Boolean(process.env.DISPLAY);
    return {
      platform,
      supported: display && xdotool && shot,
      backend: "xdotool",
      screenshot: shot,
      input: xdotool,
      display,
      reason: !display ? "没有可用的图形显示 (DISPLAY)" : !xdotool ? "未安装 xdotool" : !shot ? "未安装截图工具 (scrot / imagemagick / ffmpeg)" : null
    };
  }
  return { platform, supported: false, backend: null, reason: "当前系统不支持电脑操控" };
}

// ---------- process helpers ----------
function run(command, args, { input, signal, timeout = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const since = stopGeneration;
    let child;
    try {
      child = spawn(command, args, { windowsHide: true });
    } catch (err) {
      reject(err);
      return;
    }
    activeChildren.add(child);
    let stdout = Buffer.alloc(0);
    let stderr = "";
    const timer = setTimeout(() => child.kill(), timeout);
    const onAbort = () => child.kill();
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (d) => { stdout = Buffer.concat([stdout, d]); });
    child.stderr.on("data", (d) => { if (stderr.length < 8000) stderr += d.toString(); });
    child.on("error", (err) => {
      clearTimeout(timer);
      activeChildren.delete(child);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      activeChildren.delete(child);
      signal?.removeEventListener("abort", onAbort);
      if (computerStopped(since) || signal?.aborted) {
        reject(new Error("电脑操控已被紧急停止"));
        return;
      }
      if (code !== 0) {
        reject(new Error((stderr || command + " 退出码 " + code).trim().slice(0, 600)));
        return;
      }
      resolve({ stdout, stderr });
    });
    if (input != null) child.stdin.end(input);
    else child.stdin.end();
  });
}

function psQuote(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

// ---------- Windows PowerShell generation ----------
const WIN_NATIVE = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
if (-not ("BlubboNative" -as [type])) {
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;
public class BlubboNative {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion U; }
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion {
    [FieldOffset(0)] public KEYBDINPUT ki;
    [FieldOffset(0)] public MOUSEINPUT mi;
  }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo; }

  public static void Key(ushort vk, ushort scan, uint flags) {
    INPUT[] inputs = new INPUT[1];
    inputs[0].type = 1;
    inputs[0].U.ki.wVk = vk;
    inputs[0].U.ki.wScan = scan;
    inputs[0].U.ki.dwFlags = flags;
    SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
  }
  public static void TypeText(string text) {
    foreach (char c in text) {
      if (c == '\r') continue;
      if (c == '\n') { Key(0x0D, 0, 0); Key(0x0D, 0, 2); continue; }
      Key(0, c, 0x0004);
      Key(0, c, 0x0004 | 0x0002);
    }
  }
  public static List<string> Windows() {
    List<string> list = new List<string>();
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      StringBuilder sb = new StringBuilder(512);
      GetWindowText(h, sb, sb.Capacity);
      if (sb.Length > 0) list.Add(h.ToInt64() + "\t" + sb.ToString());
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
"@
}
[BlubboNative]::SetProcessDPIAware() | Out-Null
`;

const WIN_KEYS = {
  enter: 0x0d, return: 0x0d, tab: 0x09, esc: 0x1b, escape: 0x1b, space: 0x20, backspace: 0x08,
  delete: 0x2e, del: 0x2e, insert: 0x2d, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22,
  up: 0x26, down: 0x28, left: 0x25, right: 0x27, ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10,
  win: 0x5b, meta: 0x5b, cmd: 0x5b, capslock: 0x14
};
for (let i = 1; i <= 12; i++) WIN_KEYS["f" + i] = 0x6f + i;

export function windowsKeyCode(name) {
  const key = String(name || "").trim().toLowerCase();
  if (WIN_KEYS[key] != null) return WIN_KEYS[key];
  if (/^[a-z0-9]$/.test(key)) return key.toUpperCase().charCodeAt(0);
  throw new Error("不支持的按键：" + name);
}

export function buildWindowsScript(action, p = {}) {
  const head = "$ErrorActionPreference = 'Stop'\n[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n" + WIN_NATIVE;
  const n = (v, d = 0) => {
    const x = Number(v);
    return Number.isFinite(x) ? Math.round(x) : d;
  };
  let body = "";
  if (action === "screenshot") {
    body = `
$b = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
$bmp.Save(${psQuote(p.path)}, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output ("$($b.Width)x$($b.Height) $($b.Left) $($b.Top)")
`;
  } else if (action === "move") {
    body = `[BlubboNative]::SetCursorPos(${n(p.x)}, ${n(p.y)}) | Out-Null\n`;
  } else if (["click", "double", "right"].includes(action)) {
    const down = action === "right" ? 0x0008 : 0x0002;
    const up = action === "right" ? 0x0010 : 0x0004;
    const times = action === "double" ? 2 : 1;
    const move = p.x != null && p.y != null ? `[BlubboNative]::SetCursorPos(${n(p.x)}, ${n(p.y)}) | Out-Null\nStart-Sleep -Milliseconds 40\n` : "";
    body = move + `for ($i = 0; $i -lt ${times}; $i++) { [BlubboNative]::mouse_event(${down}, 0, 0, 0, [UIntPtr]::Zero); [BlubboNative]::mouse_event(${up}, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60 }\n`;
  } else if (action === "drag") {
    body = `
[BlubboNative]::SetCursorPos(${n(p.x)}, ${n(p.y)}) | Out-Null
Start-Sleep -Milliseconds 60
[BlubboNative]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
$steps = 16
for ($i = 1; $i -le $steps; $i++) {
  $cx = ${n(p.x)} + (${n(p.toX)} - ${n(p.x)}) * $i / $steps
  $cy = ${n(p.y)} + (${n(p.toY)} - ${n(p.y)}) * $i / $steps
  [BlubboNative]::SetCursorPos([int]$cx, [int]$cy) | Out-Null
  Start-Sleep -Milliseconds 15
}
[BlubboNative]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
`;
  } else if (action === "scroll") {
    const amount = n(p.amount, 3) * 120 * (p.direction === "up" ? 1 : -1);
    const move = p.x != null && p.y != null ? `[BlubboNative]::SetCursorPos(${n(p.x)}, ${n(p.y)}) | Out-Null\n` : "";
    body = move + (p.direction === "left" || p.direction === "right"
      ? `[BlubboNative]::mouse_event(0x01000, 0, 0, ${n(p.amount, 3) * 120 * (p.direction === "right" ? 1 : -1)}, [UIntPtr]::Zero)\n`
      : `[BlubboNative]::mouse_event(0x0800, 0, 0, ${amount}, [UIntPtr]::Zero)\n`);
  } else if (action === "type") {
    const b64 = Buffer.from(String(p.text ?? ""), "utf8").toString("base64");
    body = `$t = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))\n[BlubboNative]::TypeText($t)\n`;
  } else if (action === "key") {
    const keys = String(p.key || "").split("+").map((k) => k.trim()).filter(Boolean);
    if (!keys.length) throw new Error("缺少按键");
    const codes = keys.map(windowsKeyCode);
    body = codes.map((c) => `[BlubboNative]::Key(${c}, 0, 0)`).join("\n") + "\n" +
      codes.slice().reverse().map((c) => `[BlubboNative]::Key(${c}, 0, 2)`).join("\n") + "\n";
  } else if (action === "list_windows") {
    body = "[BlubboNative]::Windows() | ForEach-Object { Write-Output $_ }\n";
  } else if (action === "focus_window") {
    if (p.id) {
      body = `$h = [IntPtr]${n(p.id)}\n[BlubboNative]::ShowWindow($h, 9) | Out-Null\n[BlubboNative]::SetForegroundWindow($h) | Out-Null\n`;
    } else {
      const title = String(p.title || "");
      body = `$target = [BlubboNative]::Windows() | Where-Object { ($_ -split [char]9, 2)[1] -like ${psQuote("*" + title + "*")} } | Select-Object -First 1\nif (-not $target) { throw '找不到窗口' }\n$h = [IntPtr][int64](($target -split [char]9, 2)[0])\n[BlubboNative]::ShowWindow($h, 9) | Out-Null\n[BlubboNative]::SetForegroundWindow($h) | Out-Null\nWrite-Output $target\n`;
    }
  } else {
    throw new Error("未知的电脑操控动作：" + action);
  }
  return head + body;
}

async function runPowerShell(script, opts) {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const { stdout } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], opts);
  return stdout.toString("utf8").replace(/^\uFEFF/, "");
}

// ---------- action execution ----------
const LINUX_KEYS = {
  enter: "Return", return: "Return", esc: "Escape", escape: "Escape", ctrl: "ctrl", control: "ctrl",
  alt: "alt", shift: "shift", win: "super", meta: "super", cmd: "super", space: "space",
  tab: "Tab", backspace: "BackSpace", delete: "Delete", del: "Delete", up: "Up", down: "Down",
  left: "Left", right: "Right", home: "Home", end: "End", pageup: "Prior", pagedown: "Next"
};

function linuxKey(combo) {
  return String(combo || "").split("+").map((k) => k.trim()).filter(Boolean).map((k) => {
    const low = k.toLowerCase();
    if (LINUX_KEYS[low]) return LINUX_KEYS[low];
    if (/^f\d{1,2}$/.test(low)) return low.toUpperCase();
    return k.length === 1 ? k : k;
  }).join("+");
}

function tmpPng() {
  return path.join(os.tmpdir(), "blubbo-screen-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7) + ".png");
}

async function linuxScreenshot(signal) {
  const file = tmpPng();
  if (has("scrot")) await run("scrot", ["-o", file], { signal });
  else if (has("import")) await run("import", ["-window", "root", file], { signal });
  else if (has("gnome-screenshot")) await run("gnome-screenshot", ["-f", file], { signal });
  else if (has("ffmpeg")) await run("ffmpeg", ["-y", "-loglevel", "error", "-f", "x11grab", "-i", process.env.DISPLAY, "-frames:v", "1", file], { signal });
  else throw new Error("未安装截图工具");
  return file;
}

async function macScreenshot(signal) {
  const file = tmpPng();
  await run("screencapture", ["-x", file], { signal });
  return file;
}

const MAC_KEYS = { enter: 36, return: 36, tab: 48, esc: 53, escape: 53, space: 49, backspace: 51, delete: 117, up: 126, down: 125, left: 123, right: 124 };
const MAC_MODS = { ctrl: "control down", control: "control down", alt: "option down", option: "option down", shift: "shift down", cmd: "command down", win: "command down", meta: "command down" };

function macKeyScript(combo) {
  const parts = String(combo || "").split("+").map((k) => k.trim().toLowerCase()).filter(Boolean);
  const key = parts.pop();
  const mods = parts.map((m) => MAC_MODS[m]).filter(Boolean);
  const using = mods.length ? " using {" + mods.join(", ") + "}" : "";
  if (MAC_KEYS[key] != null) return `tell application "System Events" to key code ${MAC_KEYS[key]}${using}`;
  return `tell application "System Events" to keystroke ${JSON.stringify(key)}${using}`;
}

export async function performComputerAction(action, params = {}, { signal } = {}) {
  const caps = computerCapabilities();
  if (!caps.supported) throw new Error("电脑操控不可用：" + (caps.reason || "当前系统不支持"));
  const platform = process.platform;
  const xdo = (args) => run("xdotool", args, { signal });
  const osa = (script) => run("osascript", ["-e", script], { signal });
  const win = (act, p = params) => runPowerShell(buildWindowsScript(act, p), { signal });
  const num = (v) => Math.round(Number(v) || 0);
  const hasXY = params.x != null && params.y != null;

  if (action === "screenshot") {
    let file;
    if (platform === "win32") {
      file = tmpPng();
      await win("screenshot", { path: file });
    } else if (platform === "darwin") file = await macScreenshot(signal);
    else file = await linuxScreenshot(signal);
    const buffer = fs.readFileSync(file);
    fs.unlinkSync(file);
    return { buffer };
  }

  if (platform === "win32") {
    const out = await win(action, params);
    if (action === "list_windows") {
      return { windows: out.split(/\r?\n/).filter(Boolean).map((line) => {
        const [id, ...rest] = line.split("\t");
        return { id, title: rest.join("\t") };
      }) };
    }
    return { ok: true, output: out.trim() || undefined };
  }

  if (platform === "linux") {
    if (action === "move") await xdo(["mousemove", String(num(params.x)), String(num(params.y))]);
    else if (action === "click" || action === "double" || action === "right") {
      if (hasXY) await xdo(["mousemove", String(num(params.x)), String(num(params.y))]);
      const button = action === "right" ? "3" : "1";
      await xdo(["click", ...(action === "double" ? ["--repeat", "2", "--delay", "80"] : []), button]);
    } else if (action === "drag") {
      await xdo(["mousemove", String(num(params.x)), String(num(params.y)), "mousedown", "1"]);
      await xdo(["mousemove", "--sync", String(num(params.toX)), String(num(params.toY))]);
      await xdo(["mouseup", "1"]);
    } else if (action === "scroll") {
      if (hasXY) await xdo(["mousemove", String(num(params.x)), String(num(params.y))]);
      const map = { up: "4", down: "5", left: "6", right: "7" };
      const button = map[params.direction || "down"] || "5";
      const times = Math.max(1, Math.min(30, num(params.amount) || 3));
      await xdo(["click", "--repeat", String(times), button]);
    } else if (action === "type") {
      await xdo(["type", "--delay", "12", "--", String(params.text ?? "")]);
    } else if (action === "key") {
      await xdo(["key", "--", linuxKey(params.key)]);
    } else if (action === "list_windows") {
      const { stdout } = await xdo(["search", "--onlyvisible", "--name", "."]);
      const ids = stdout.toString().split(/\s+/).filter(Boolean).slice(0, 60);
      const windows = [];
      for (const id of ids) {
        try {
          const name = await xdo(["getwindowname", id]);
          const title = name.stdout.toString().trim();
          if (title) windows.push({ id, title });
        } catch {}
      }
      return { windows };
    } else if (action === "focus_window") {
      if (params.id) await xdo(["windowactivate", "--sync", String(params.id)]);
      else await xdo(["search", "--name", String(params.title || ""), "windowactivate", "--sync"]);
    } else throw new Error("未知的电脑操控动作：" + action);
    return { ok: true };
  }

  // macOS
  if (action === "move") {
    // cliclick is not assumed; use CoreGraphics via python? Fall back to osascript is not able to move cursor.
    throw new Error("macOS 上暂不支持单独移动鼠标，请直接使用点击");
  } else if (action === "click" || action === "double" || action === "right") {
    throw new Error("macOS 上的鼠标点击需要辅助功能支持，当前版本仅支持截图、输入文字和按键");
  } else if (action === "type") {
    await osa(`tell application "System Events" to keystroke ${JSON.stringify(String(params.text ?? ""))}`);
  } else if (action === "key") {
    await osa(macKeyScript(params.key));
  } else if (action === "list_windows") {
    const { stdout } = await osa('tell application "System Events" to get name of every process whose background only is false');
    return { windows: stdout.toString().trim().split(", ").filter(Boolean).map((title) => ({ id: title, title })) };
  } else if (action === "focus_window") {
    await osa(`tell application ${JSON.stringify(String(params.title || params.id || ""))} to activate`);
  } else {
    throw new Error("macOS 上暂不支持该电脑操控动作：" + action);
  }
  return { ok: true };
}

// ---------- approval ----------
async function gateComputer({ conv, settings, sendEvent, signal, bot, summary }) {
  const mode = normalizeMode(conv.permissionMode, normalizeMode(settings.defaultPermissionMode, "auto"));
  if (mode === "full") {
    addLog({ type: "approval", level: "info", conversationId: conv.id, botId: bot?.id, botName: bot?.name, message: "已放行（完全访问）：" + summary });
    return true;
  }
  // 每次询问与自动审批：电脑操控直接操作真实键鼠，逐个动作询问。
  const id = "computer-" + Math.random().toString(36).slice(2);
  sendEvent("approval_request", { id, kind: "computer", summary, mode, risky: true, computer: true });
  const decision = await new Promise((resolve) => {
    pendingComputer.set(id, resolve);
    const onAbort = () => resolve("deny");
    signal?.addEventListener("abort", onAbort, { once: true });
    stopListeners.add(onAbort);
    setTimeout(() => { if (pendingComputer.has(id)) resolve("deny"); }, 10 * 60 * 1000).unref?.();
  });
  pendingComputer.delete(id);
  sendEvent("approval_resolved", { decision, summary });
  addLog({ type: "approval", level: decision === "allow" ? "info" : "warn", conversationId: conv.id, botId: bot?.id, message: (decision === "allow" ? "用户允许：" : "用户拒绝或超时：") + summary });
  return decision === "allow";
}

const pendingComputer = new Map();

export function resolveComputerApproval(id, decision) {
  const resolve = pendingComputer.get(id);
  if (!resolve) return false;
  pendingComputer.delete(id);
  resolve(decision === "deny" ? "deny" : "allow");
  return true;
}

// ---------- tool registration ----------
const TOOL_DEFS = [
  ["computer_screenshot", "截取整个屏幕，返回截图。视觉模型可以直接看到屏幕内容。", {}],
  ["computer_mouse_move", "把鼠标移动到屏幕坐标 (x, y)。", { x: "横坐标", y: "纵坐标" }],
  ["computer_click", "在 (x, y) 单击左键；省略坐标则在当前位置单击。", { x: "横坐标，可选", y: "纵坐标，可选" }],
  ["computer_double_click", "在 (x, y) 双击左键。", { x: "横坐标，可选", y: "纵坐标，可选" }],
  ["computer_right_click", "在 (x, y) 单击右键。", { x: "横坐标，可选", y: "纵坐标，可选" }],
  ["computer_drag", "从 (x, y) 按住左键拖到 (toX, toY)。", { x: "起点横坐标", y: "起点纵坐标", toX: "终点横坐标", toY: "终点纵坐标" }],
  ["computer_scroll", "滚动鼠标滚轮。", { direction: "up / down / left / right", amount: "滚动格数，默认 3", x: "可选", y: "可选" }],
  ["computer_type", "输入文字，支持中文等 Unicode 字符。", { text: "要输入的文字" }],
  ["computer_key", "按下按键或组合键，例如 enter、ctrl+c、alt+tab。", { key: "按键或用 + 连接的组合键" }],
  ["computer_list_windows", "列出当前可见窗口。", {}],
  ["computer_focus_window", "把指定窗口切换到前台。", { id: "窗口 id，可选", title: "窗口标题的一部分，可选" }]
];

const ACTION_OF = {
  computer_screenshot: "screenshot",
  computer_mouse_move: "move",
  computer_click: "click",
  computer_double_click: "double",
  computer_right_click: "right",
  computer_drag: "drag",
  computer_scroll: "scroll",
  computer_type: "type",
  computer_key: "key",
  computer_list_windows: "list_windows",
  computer_focus_window: "focus_window"
};

function describe(action, a) {
  if (action === "screenshot") return "截取屏幕";
  if (action === "move") return `移动鼠标到 (${a.x}, ${a.y})`;
  if (action === "click") return "单击" + (a.x != null ? ` (${a.x}, ${a.y})` : "");
  if (action === "double") return "双击" + (a.x != null ? ` (${a.x}, ${a.y})` : "");
  if (action === "right") return "右键单击" + (a.x != null ? ` (${a.x}, ${a.y})` : "");
  if (action === "drag") return `拖拽 (${a.x}, ${a.y}) → (${a.toX}, ${a.toY})`;
  if (action === "scroll") return `滚动 ${a.direction || "down"} ${a.amount || 3}`;
  if (action === "type") return "输入文字：" + String(a.text ?? "").slice(0, 80);
  if (action === "key") return "按键：" + a.key;
  if (action === "list_windows") return "列出窗口";
  if (action === "focus_window") return "切换窗口：" + (a.title || a.id || "");
  return action;
}

export function registerComputerTools({ tools, toolRegistry, conv, settings, sendEvent, signal, bot, model, generatedMedia }) {
  if (settings.computerControlEnabled !== true) return;
  for (const [name, description, props] of TOOL_DEFS) {
    const tool = {
      fullName: name,
      name,
      description: description + " 该操作会控制用户电脑的真实鼠标和键盘。",
      parameters: {
        type: "object",
        properties: Object.fromEntries(Object.entries(props).map(([k, d]) => [k, { type: ["x", "y", "toX", "toY", "amount"].includes(k) ? "number" : "string", description: d }])),
        required: name === "computer_type" ? ["text"] : name === "computer_key" ? ["key"] : name === "computer_drag" ? ["x", "y", "toX", "toY"] : name === "computer_mouse_move" ? ["x", "y"] : []
      }
    };
    tools.push(tool);
    toolRegistry.set(name, {
      kind: "builtin",
      sourceName: "电脑操控",
      displayName: name,
      run: async (args) => {
        const action = ACTION_OF[name];
        const summary = "电脑操控 · " + describe(action, args || {});
        const allowed = await gateComputer({ conv, settings, sendEvent, signal, bot, summary });
        if (!allowed) return { ok: false, denied: true, error: "用户未允许这次电脑操控" };
        const result = await performComputerAction(action, args || {}, { signal });
        if (action === "screenshot") {
          const file = saveFileBuffer(result.buffer, { name: "screen-" + Date.now() + ".png", mimeType: "image/png", source: "computer", conversationId: conv.id, botId: bot?.id });
          const media = mediaAttachment(file);
          generatedMedia?.push(media);
          sendEvent("computer_screenshot", { conversationId: conv.id, media });
          const vision = Boolean(model?.capabilities?.vision);
          return {
            ok: true,
            screenshotUrl: media.url,
            fileId: file.id,
            vision,
            note: vision ? "截图已附在下一条消息中" : "当前模型不支持看图，截图已保存并显示在对话中",
            __computerImage: vision ? { name: media.name, mimeType: "image/png", dataUrl: "data:image/png;base64," + result.buffer.toString("base64"), fileId: file.id, url: media.url } : null
          };
        }
        return result;
      }
    });
  }
}
