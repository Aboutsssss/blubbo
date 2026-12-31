import React, { useEffect, useState } from "react";
import "../command-templates.css";

export default function CommandTemplatesSettings() {
  const [items, setItems] = useState(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch("/api/command-templates").then(async r => {
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "加载失败");
      setItems(d.personal);
    }).catch(e => setError(e.message));
  }, []);
  const update = (i, key, value) => {
    setItems(items.map((t, n) => n === i ? { ...t, [key]: value } : t));
    setSaved(false);
  };
  const save = async () => {
    setBusy(true); setError(""); setSaved(false);
    try {
      const r = await fetch("/api/command-templates", {
        method: "PUT", headers: { "Content-Type": "application/json", "X-Blubbo-Project": "1" },
        body: JSON.stringify({ templates: items })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "保存失败");
      setItems(d.personal); setSaved(true);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  return <section className="settings-group-card command-templates"><h3>命令模板</h3><div className="settings-group-body command-template-body">
    <p className="ws-muted">在输入框中输入 / 即可选择模板。{"{{input}}"} 会被替换为命令后的全部内容，{"{{1}}"}、{"{{2}}"} 表示第几个参数。项目中的 <code>.blubbo/commands/名称.md</code> 也会成为命令，同名时优先使用项目模板。</p>
    {items?.map((t, i) => <div className="command-template" key={i}>
      <div className="command-template-head">
        <label><span>/</span><input className="text-input" aria-label={"命令名称 " + (i + 1)} value={t.name} placeholder="命令名称" onChange={e => update(i, "name", e.target.value)} /></label>
        <input className="text-input" aria-label={"命令说明 " + (i + 1)} value={t.description} placeholder="简短说明" onChange={e => update(i, "description", e.target.value)} />
        <button type="button" className="btn btn-sm" onClick={() => { setItems(items.filter((_, n) => n !== i)); setSaved(false); }}>删除</button>
      </div>
      <textarea className="text-input" aria-label={"模板内容 " + (i + 1)} rows={3} value={t.content} placeholder="发送给 Bot 的提示词，可使用 {{input}}" onChange={e => update(i, "content", e.target.value)} />
    </div>)}
    {items?.length === 0 && <p className="ws-muted">还没有个人命令模板。</p>}
    <div className="command-template-actions">
      <button type="button" className="btn" disabled={!items || items.length >= 100} onClick={() => { setItems([...items, { name: "", description: "", content: "" }]); setSaved(false); }}>添加模板</button>
      <button type="button" className="btn btn-primary" disabled={!items || busy} onClick={save}>{busy ? "保存中…" : "保存命令模板"}</button>
      {saved && <span className="ws-muted">已保存</span>}
    </div>
    {error && <div className="plugin-market-error" role="alert">{error}</div>}
  </div></section>;
}
