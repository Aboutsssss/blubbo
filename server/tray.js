import path from "node:path";
import { execFile } from "node:child_process";

const KEY = ["HKCU", "Software", "Microsoft", "Windows", "CurrentVersion", "Run"].join(String.fromCharCode(92));
function reg(args) {
  return new Promise((resolve) => {
    const exe = path.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "reg.exe");
    execFile(exe, args, { windowsHide: true, timeout: 5000 }, (err, stdout, stderr) => resolve({ ok: !err, stdout: String(stdout || ""), stderr: String(stderr || err?.message || "") }));
  });
}
function supported() {
  return process.platform === "win32" && Boolean(process.env.BLUBBO_LAUNCHER_EXE);
}
export async function trayStatus() {
  if (!supported()) return { tray: false, autostartSupported: false, autostart: false };
  const r = await reg(["query", KEY, "/v", "Blubbo"]);
  const exe = process.env.BLUBBO_LAUNCHER_EXE;
  return { tray: true, autostartSupported: true, autostart: r.ok && r.stdout.toLowerCase().includes(exe.toLowerCase()) };
}
export function registerTrayRoutes(app) {
  app.get("/api/tray", async (_req, res) => res.json(await trayStatus()));
  app.put("/api/tray", async (req, res) => {
    let same = true;
    try { if (req.headers.origin) same = new URL(req.headers.origin).host === req.headers.host; } catch { same = false; }
    if (!same || req.headers["x-blubbo-tray"] !== "1") return res.status(403).json({ error: "不允许修改开机启动设置" });
    if (!supported()) return res.status(400).json({ error: "开机自动启动仅支持 Windows 桌面版 Blubbo" });
    const enabled = req.body?.autostart === true;
    const r = enabled
      ? await reg(["add", KEY, "/v", "Blubbo", "/t", "REG_SZ", "/d", '"' + process.env.BLUBBO_LAUNCHER_EXE + '" --background', "/f"])
      : await reg(["delete", KEY, "/v", "Blubbo", "/f"]);
    const status = await trayStatus();
    if (!r.ok && status.autostart !== enabled) return res.status(500).json({ error: "无法修改开机启动设置：" + r.stderr });
    res.json(status);
  });
}
