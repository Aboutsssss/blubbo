import React, { useEffect, useState } from "react";
import BotAvatar from "./BotAvatar.jsx";

export default function RecycleBin({ bots = [] }) {
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState([]);
  const [error, setError] = useState("");
  const load = async () => {
    const res = await fetch("/api/archive");
    const data = await res.json();
    setItems(Array.isArray(data) ? data : []);
    setSelected([]);
  };
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);
  const restore = async (id) => {
    const res = await fetch("/api/conversations/" + encodeURIComponent(id) + "/restore", { method: "POST" });
    if (!res.ok) { const d = await res.json().catch(() => ({})); setError(d.error || "恢复失败"); return; }
    await load();
    window.dispatchEvent(new CustomEvent("blubbo-conversation-restored"));
  };
  const remove = async (ids) => {
    const res = await fetch("/api/archive/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) });
    if (!res.ok) { setError("删除失败"); return; }
    await load();
  };
  const empty = async () => {
    if (!window.confirm("确定清空回收站吗？将永久删除 " + items.length + " 个已归档对话及其附件，无法恢复。")) return;
    const typed = window.prompt("请输入「清空」以确认永久删除 " + items.length + " 个对话");
    if (typed !== "清空") return;
    await fetch("/api/archive", { method: "DELETE" });
    await load();
  };
  const toggle = (id) => setSelected((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
  return (
    <div className="recycle-bin">
      <div className="recycle-head">
        <div>
          <h2>回收站</h2>
          <p className="ws-muted">已归档的对话和群聊。恢复后会回到原来的列表；永久删除后无法恢复。</p>
        </div>
        <div className="ws-actions">
          <button type="button" className="btn btn-sm" disabled={!selected.length} onClick={() => { if (window.confirm("永久删除选中的 " + selected.length + " 个对话？删除后无法恢复。")) remove(selected); }}>删除所选</button>
          <button type="button" className="btn btn-sm danger" disabled={!items.length} onClick={empty}>全部删除</button>
        </div>
      </div>
      {error && <div className="plugin-market-error">{error}</div>}
      {!items.length ? <div className="recycle-empty">回收站是空的</div> : (
        <div className="recycle-list">
          {items.map((item) => {
            const bot = bots.find((b) => b.id === item.botId);
            return (
              <div className="recycle-item" key={item.id}>
                <input type="checkbox" aria-label={"选择 " + item.title} checked={selected.includes(item.id)} onChange={() => toggle(item.id)} />
                <span className="recycle-avatar">{item.isGroup ? "👥" : bot ? <BotAvatar bot={bot} size={24} /> : "💬"}</span>
                <div className="recycle-meta">
                  <strong>{item.title}</strong>
                  <span className="ws-muted">{item.isGroup ? "群聊" : (bot?.name || "智能体")} · {item.messageCount} 条消息 · 归档于 {new Date(item.archivedAt).toLocaleString()}</span>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => restore(item.id)}>恢复</button>
                <button type="button" className="btn btn-sm danger" onClick={() => { if (window.confirm("永久删除「" + item.title + "」？删除后无法恢复。")) remove([item.id]); }}>永久删除</button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
