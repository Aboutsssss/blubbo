import React, { useEffect, useState } from "react";
import { Folder, Globe, Trash2 } from "lucide-react";

async function req(url, method = "GET", body) {
  const res = await fetch("/api" + url, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "操作失败");
  return data;
}

function fmt(iso) {
  if (!iso) return "暂无更新";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "暂无更新";
  return "更新于 " + (d.getMonth() + 1) + "月" + d.getDate() + "日 " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}

function Toggle({ on, label, onChange }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label}
    className={"bsp-switch memory-switch " + (on ? "on" : "")} onClick={() => onChange(!on)}><span /></button>;
}

function EntryManager({ title, items, onClose, onAdd, onEdit, onDelete }) {
  const [content, setContent] = useState("");
  const [editId, setEditId] = useState(null);
  return <div className="memory-manager">
    <div className="memory-manager-head">
      <strong>{title}</strong>
      <button type="button" className="btn btn-sm" onClick={onClose}>返回</button>
    </div>
    <form className="memory-add" onSubmit={async (e) => {
      e.preventDefault();
      if (!content.trim()) return;
      if (editId) await onEdit(editId, content.trim());
      else await onAdd(content.trim());
      setContent("");
      setEditId(null);
    }}>
      <textarea className="textarea-input" aria-label="记忆内容" rows={2} maxLength={4000} placeholder="添加一条记忆…" value={content} onChange={(e) => setContent(e.target.value)} />
      <div className="memory-add-actions">
        {editId && <button type="button" className="btn btn-sm" onClick={() => { setEditId(null); setContent(""); }}>取消编辑</button>}
        <button className="btn btn-sm btn-primary">{editId ? "保存修改" : "添加记忆"}</button>
      </div>
    </form>
    {!items.length && <div className="memory-empty-inline">还没有记忆条目</div>}
    {items.map((m) => <div className="memory-entry" key={m.id}>
      <div className="memory-entry-text" style={{ opacity: m.enabled === false ? .55 : 1 }}>{m.content}</div>
      <div className="memory-entry-actions">
        <span>{m.source === "model" ? "模型保存" : "手动添加"} · {fmt(m.updatedAt)}</span>
        <button type="button" className="btn btn-sm" onClick={() => { setEditId(m.id); setContent(m.content); }}>编辑</button>
        <button type="button" className="btn btn-sm btn-danger" onClick={() => { if (confirm("确定删除这条记忆？")) onDelete(m.id); }}>删除</button>
      </div>
    </div>)}
  </div>;
}

export default function MemorySettings() {
  const [overview, setOverview] = useState(null);
  const [memories, setMemories] = useState([]);
  const [view, setView] = useState(null);
  const [error, setError] = useState("");

  const reload = async () => {
    try {
      const [o, m] = await Promise.all([req("/memory-overview"), req("/memories")]);
      setOverview(o);
      setMemories(m);
      setError("");
    } catch (e) { setError(e.message); }
  };
  useEffect(() => { reload(); }, []);

  const setFlag = async (key, value) => {
    await req("/settings", "PUT", { [key]: value });
    await reload();
  };

  if (!overview) return <div className="memory-page"><h2>记忆</h2><p className="memory-sub">正在加载…</p></div>;

  const globalItems = memories.filter((m) => m.scope !== "project");
  const projectView = view && view !== "global" ? view : null;
  const projectItems = projectView ? memories.filter((m) => m.scope === "project" && m.projectId === projectView.projectId) : [];

  return <div className="memory-page">
    <h2>记忆</h2>
    <p className="memory-sub">查看和管理 Blubbo 在本机保存的长期记忆。</p>
    {error && <div className="memory-error">{error}</div>}

    {view === "global" ? <EntryManager title="全局记忆" items={globalItems} onClose={() => setView(null)}
      onAdd={async (content) => { await req("/memories", "POST", { content, scope: "global" }); await reload(); }}
      onEdit={async (id, content) => { await req("/memories/" + id, "PUT", { content }); await reload(); }}
      onDelete={async (id) => { await req("/memories/" + id, "DELETE"); await reload(); }} />
    : projectView ? <EntryManager title={"项目记忆 · " + projectView.name} items={projectItems} onClose={() => setView(null)}
      onAdd={async (content) => { await req("/memories", "POST", { content, scope: "project", projectId: projectView.projectId }); await reload(); }}
      onEdit={async (id, content) => { await req("/memories/" + id, "PUT", { content }); await reload(); }}
      onDelete={async (id) => { await req("/memories/" + id, "DELETE"); await reload(); }} />
    : <>
      <h3 className="memory-section-title">记忆行为</h3>
      <div className="memory-card">
        <div className="memory-row">
          <Globe size={16} />
          <div className="memory-row-text">
            <strong>全局记忆</strong>
            <small>开启后，Blubbo 会在所有项目中读取和更新你的个人偏好、习惯和长期上下文；关闭后不会使用或更新全局记忆。</small>
          </div>
          <Toggle on={overview.globalMemoryEnabled} label="全局记忆" onChange={(v) => setFlag("globalMemoryEnabled", v)} />
        </div>
        <div className="memory-row">
          <Folder size={16} />
          <div className="memory-row-text">
            <strong>项目记忆</strong>
            <small>开启后，Blubbo 会按项目读取和更新代码库规则、经验和长期上下文；关闭后不会使用或更新任何项目记忆。</small>
          </div>
          <Toggle on={overview.projectMemoryEnabled} label="项目记忆" onChange={(v) => setFlag("projectMemoryEnabled", v)} />
        </div>
      </div>

      <h3 className="memory-section-title">全局记忆</h3>
      <div className="memory-card">
        <div className="memory-row">
          <span className="memory-icon"><Globe size={16} /></span>
          <div className="memory-row-text">
            <strong>全局记忆</strong>
            <small>{overview.global.count} 条记忆 · {fmt(overview.global.updatedAt)}</small>
          </div>
          <button type="button" className="icon-btn" title="查看和管理" aria-label="查看和管理全局记忆" onClick={() => setView("global")}><Folder size={16} /></button>
          <button type="button" className="icon-btn memory-danger" title="删除全部全局记忆" aria-label="删除全部全局记忆" onClick={async () => {
            if (!confirm("确定删除全部全局记忆？此操作无法撤销。")) return;
            await req("/memories?scope=global", "DELETE");
            await reload();
          }}><Trash2 size={16} /></button>
        </div>
      </div>

      <h3 className="memory-section-title">项目记忆</h3>
      {!overview.projects.length ? <div className="memory-card memory-empty">
        <span className="memory-icon"><Folder size={16} /></span>
        <div className="memory-row-text">
          <strong>尚无项目记忆。</strong>
          <small>打开项目并开始对话后，Blubbo 会在这里列出对应的项目记忆。</small>
        </div>
      </div> : <div className="memory-card">
        {overview.projects.map((p) => <div className="memory-row" key={p.projectId}>
          <span className="memory-icon"><Folder size={16} /></span>
          <div className="memory-row-text">
            <strong>{p.name}</strong>
            <small>{p.folderPath ? p.folderPath + " · " : ""}{p.count} 条记忆 · {fmt(p.updatedAt)}</small>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => setView(p)}>管理</button>
          <button type="button" className="icon-btn memory-danger" title="删除该项目记忆" aria-label={"删除项目记忆 " + p.name} onClick={async () => {
            if (!confirm("确定删除项目「" + p.name + "」的全部记忆？")) return;
            await req("/memories?scope=project&projectId=" + encodeURIComponent(p.projectId), "DELETE");
            await reload();
          }}><Trash2 size={16} /></button>
        </div>)}
      </div>}
    </>}
  </div>;
}
