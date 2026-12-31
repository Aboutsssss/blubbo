import React, { useEffect, useState } from "react";

export default function ProjectInstructionsSettings() {
  const [enabled, setEnabled] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/project-instructions").then(r => r.json()).then(d => setEnabled(d.enabled)).catch(e => setError(e.message));
  }, []);
  const toggle = async () => {
    setError("");
    try {
      const r = await fetch("/api/project-instructions", {
        method: "PUT", headers: { "Content-Type": "application/json", "X-Blubbo-Project": "1" },
        body: JSON.stringify({ enabled: !enabled })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "保存失败");
      setEnabled(d.enabled);
    } catch (e) { setError(e.message); }
  };
  return <section className="settings-group-card"><h3>项目说明</h3><div className="settings-group-body">
    <div className="settings-row"><div><div>自动读取 AGENTS.md</div><div className="ws-muted">每次对话自动读取项目根目录的 AGENTS.md（AGENTS.override.md 优先）。访问子目录中的文件时，也会读取对应子目录的说明。项目说明不会改变权限审批或沙箱限制。</div></div>
      <div className="settings-row-control"><button type="button" role="switch" aria-label="自动读取 AGENTS.md" aria-checked={Boolean(enabled)} disabled={enabled === null} className={"bsp-switch" + (enabled ? " on" : "")} onClick={toggle}><span /></button></div>
    </div>
    {error && <div className="plugin-market-error">{error}</div>}
  </div></section>;
}
