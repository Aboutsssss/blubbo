import React, { useEffect, useState } from "react";

export default function TraySettings() {
  const [tray, setTray] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/tray").then(r => r.json()).then(setTray).catch(() => {});
  }, []);
  if (!tray) return null;
  const toggle = async () => {
    setError("");
    try {
      const r = await fetch("/api/tray", {
        method: "PUT", headers: { "Content-Type": "application/json", "X-Blubbo-Tray": "1" },
        body: JSON.stringify({ autostart: !tray.autostart })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "保存失败");
      setTray(d);
    } catch (e) { setError(e.message); }
  };
  return <div className="card ws-between" style={{ padding: "10px 14px", marginBottom: 12, gap: 12 }} data-testid="tray-settings">
    <div className="ws-muted">{tray.tray
      ? "关闭浏览器后，Blubbo 会继续在系统托盘中执行定时任务。退出托盘中的 Blubbo 才会停止。服务异常退出时会自动重启。"
      : "定时任务需要 Blubbo 服务保持运行。错过的任务会在下次启动时按各任务的设置处理。"}
      {error && <div className="ws-error">{error}</div>}
    </div>
    {tray.autostartSupported && <label className="ws-check" style={{ whiteSpace: "nowrap" }}><input type="checkbox" checked={Boolean(tray.autostart)} onChange={toggle} />登录 Windows 后在托盘启动</label>}
  </div>;
}
