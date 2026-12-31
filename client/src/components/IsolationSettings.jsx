import React, { useEffect, useState } from "react";
import "../isolation.css";

const MODES = [
  { id: "off", title: "关闭", desc: "命令以普通进程运行，仍受原有沙箱防护规则限制。" },
  { id: "standard", title: "标准", desc: "使用受限令牌。可以读取文件，只能写入当前项目；联网前询问。" },
  { id: "strict", title: "严格", desc: "使用 AppContainer。只能读取项目和运行时目录，只能写入项目；默认禁止联网。" }
];

export default function IsolationSettings() {
  const [status, setStatus] = useState(null);
  const [draft, setDraft] = useState(null);
  const [dirs, setDirs] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  const apply = (d) => {
    setStatus(d);
    setDraft(d.settings);
    setDirs((d.settings.runtimeDirs || []).join("\n"));
  };
  const load = async () => {
    setError("");
    try {
      const r = await fetch("/api/isolation?refresh=1");
      const d = await r.json();
      if (!r.ok || !d.settings) throw new Error(d.error || "无法读取系统沙箱设置");
      apply(d);
    } catch (e) { setError(e.message); }
  };
  useEffect(() => { load(); }, []);

  const change = (key, value) => { setDraft({ ...draft, [key]: value }); setSaved(false); };
  const save = async () => {
    setBusy(true); setError(""); setSaved(false);
    try {
      const r = await fetch("/api/isolation", {
        method: "PUT",
        headers: { "Content-Type": "application/json", "X-Blubbo-Sandbox": "1" },
        body: JSON.stringify({ ...draft, runtimeDirs: dirs.split("\n").map(x => x.trim()).filter(Boolean) })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "保存失败");
      apply(d); setSaved(true);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  return <section className="settings-group-card isolation-card" data-testid="isolation-settings">
    <h3>系统沙箱（Windows）</h3>
    <div className="settings-group-body isolation-body">
      <p className="ws-muted">Blubbo 通过 BlubboSandbox.exe 在低权限进程中运行 Bot 的命令，并限制内存、CPU、进程数和运行时间。此功能尚未在真实 Windows 上验证。</p>
      {draft && <>
        <div className="isolation-status" role="status">
          {status.available ? "已检测到 Windows 沙箱组件。" : status.reason}
          {(status.warnings || []).map((w, i) => <div key={i}>警告：{w}</div>)}
        </div>
        <div className="isolation-modes" role="radiogroup" aria-label="系统沙箱模式">
          {MODES.map(m => <label key={m.id} className={"isolation-mode" + (draft.mode === m.id ? " selected" : "")}>
            <input type="radio" name="isolation-mode" value={m.id} checked={draft.mode === m.id} onChange={() => change("mode", m.id)} />
            <span><strong>{m.title}</strong><small>{m.desc}</small></span>
          </label>)}
        </div>
        <div className="settings-row"><div><div>系统沙箱不可用时</div><div className="ws-muted">默认阻止命令。选择询问后，每次在沙箱外执行都需要你单独批准。</div></div>
          <div className="settings-row-control"><select className="select-input" aria-label="系统沙箱不可用时" value={draft.fallback} onChange={e => change("fallback", e.target.value)}>
            <option value="block">阻止执行</option><option value="ask">逐次询问</option>
          </select></div>
        </div>
        <label className="isolation-check"><input type="checkbox" checked={Boolean(draft.strictAllowNetworkApproval)} onChange={e => change("strictAllowNetworkApproval", e.target.checked)} />严格模式下，允许我逐次批准命令联网</label>
        <div className="isolation-limits">
          {[["memoryMB","内存上限（MB）",128,16384],["cpuPercent","CPU 上限（%）",5,100],["maxProcesses","进程数上限",1,128],["timeoutSec","最长时间（秒）",10,3600]].map(([key,label,min,max]) =>
            <label key={key}>{label}<input className="text-input" type="number" aria-label={label} min={min} max={max} value={draft[key]} onChange={e => change(key, e.target.value === "" ? "" : Number(e.target.value))} /></label>
          )}
        </div>
        <label className="isolation-dirs">额外只读运行时目录<textarea className="text-input" aria-label="额外只读运行时目录" rows={3} value={dirs} onChange={e => { setDirs(e.target.value); setSaved(false); }} placeholder={"每行一个绝对路径，例如 C:\\Program Files\\Git"} /><small className="ws-muted">严格模式会自动加入内置 Node.js 目录和当前命令解释器目录。需要 Git、Python 等工具时，在这里添加它们的安装目录。</small></label>
        <p className="ws-muted">严格模式由 Windows 阻止网络访问。标准模式通过识别网络命令和设置代理来限制联网，无法在系统层面阻止所有网络连接。电脑操控、浏览器和外部连接在启用沙箱后仍需审批。外部编程智能体（Codex、Pi）不在此沙箱内运行。</p>
        <div className="isolation-actions"><button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "保存中…" : "保存系统沙箱设置"}</button><button type="button" className="btn" disabled={busy} onClick={load}>重新检测</button>{saved && <span className="ws-muted">已保存</span>}</div>
      </>}
      {error && <div className="plugin-market-error" role="alert">{error}</div>}
    </div>
  </section>;
}
