import FloatingLayer from "./FloatingLayer.jsx";
import React, { useEffect, useRef, useState } from "react";
import { conversationMenu } from "./ConversationActions.jsx";
import { Check, ChevronDown, MessageSquare, Pencil, Plus, Search, Settings, Star, Trash2 } from "lucide-react";
import BotAvatar from "./BotAvatar.jsx";

export default function BotHeaderPill({
  bots = [], activeBot, primaryBotId, groupMode = false, group,
  conversations = [], conversation, onSelectConv, onNewConv,
  onSwitch, onEdit, onPrimary, onDelete, onCreate, onManage, onOpenPanel, panelOpen
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [showRecent, setShowRecent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  const searchRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    const close = (e) => { if (!ref.current?.contains(e.target) && !e.target.closest?.(".floating-layer")) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const participants = groupMode
    ? (group?.participantBotIds || []).map((id) => bots.find((b) => b.id === id)).filter(Boolean)
    : [];
  const q = query.trim().toLowerCase();
  const sorted = [...bots].sort((a, b) => Number(b.id === primaryBotId) - Number(a.id === primaryBotId));
  const filtered = sorted.filter((b) => !q || [b.name, b.description].some((s) => String(s || "").toLowerCase().includes(q)));

  const run = async (fn, closeAfter = false) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await fn();
      if (closeAfter && result !== false) setOpen(false);
    } catch (e) {
      setError(e.message || "操作失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bot-header-pill-wrap" ref={ref}>
      <div className={"bot-header-pill" + (open || panelOpen ? " open" : "")}>
      <button type="button" className="bot-header-pill-main"
        aria-label={groupMode ? "蜂巢成员与 Bot 管理" : onOpenPanel ? "编辑当前 Bot" : "切换和管理 Bot"}
        aria-expanded={groupMode || !onOpenPanel ? open : Boolean(panelOpen)} aria-haspopup="dialog"
        onClick={() => {
          if (!groupMode && onOpenPanel) { setOpen(false); onOpenPanel(); return; }
          setOpen((v) => !v); setQuery(""); setShowRecent(false); setError("");
        }}>
        {groupMode ? (
          <>
            {participants.length > 0 && <span className="bot-header-stack">
              {participants.slice(0, 3).map((b) => <BotAvatar key={b.id} bot={b} size={22} />)}
            </span>}
            <span className="bot-header-name">{group?.title || "蜂巢"}</span>
            <span className="bot-header-count">{participants.length} 位成员</span>
          </>
        ) : (
          <>
            <BotAvatar bot={activeBot} size={24} primary={Boolean(activeBot && activeBot.id === primaryBotId)} />
            <span className="bot-header-name">{activeBot?.name || "选择 Bot"}</span>
          </>
        )}
      </button>
      <button type="button" className="bot-header-pill-chevron" aria-label="切换和管理 Bot" title="切换和管理 Bot"
        aria-expanded={open} aria-haspopup="dialog"
        onClick={() => { setOpen((v) => !v); setQuery(""); setShowRecent(false); setError(""); }}>
        <ChevronDown size={13} />
      </button>
      </div>

      {open && <FloatingLayer anchorRef={ref} open={open} placement="bottom-start" className="bot-header-dropdown" role="dialog" ariaLabel="Bot 管理">
        <label className="bot-header-search">
          <Search size={14} />
          <input ref={searchRef} value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索 Bot 名称或简介" aria-label="在顶部菜单搜索 Bot" />
        </label>
        {error && <div className="bot-header-error" role="alert">{error}</div>}
        {groupMode && !q && (
          <div className="bot-header-group">
            <div className="popover-label">当前蜂巢成员（{participants.length}）</div>
            <div className="bot-header-members">
              {participants.length ? participants.map((b) => (
                <span key={b.id}><BotAvatar bot={b} size={18} />{b.name}</span>
              )) : <span>暂无成员</span>}
            </div>
          </div>
        )}
        <div className="popover-label">{groupMode ? "所有 Bot（选择后开始新对话）" : "切换 Bot"}</div>
        <div className="bot-header-list">
          {filtered.map((b) => {
            const current = !groupMode && b.id === activeBot?.id;
            const primary = b.id === primaryBotId;
            return (
              <div key={b.id} className={"bot-header-row" + (current ? " current" : "")} data-bot-id={b.id}>
                <button type="button" className="bot-header-select" disabled={busy}
                  onClick={() => run(() => onSwitch(b.id), true)} aria-current={current ? "true" : undefined}>
                  <BotAvatar bot={b} size={32} primary={primary} />
                  <span className="bot-header-text">
                    <span className="bot-header-row-name">{b.name}
                      {primary && <span className="bot-header-primary"><Star size={11} fill="currentColor" />主要</span>}
                    </span>
                    <span className="bot-header-desc">{b.description || "暂无简介"}</span>
                  </span>
                  {current && <Check size={15} className="bot-header-check" />}
                </button>
                <div className="bot-header-actions">
                  <button type="button" title="编辑" aria-label={"编辑 " + b.name} disabled={busy}
                    onClick={() => { setOpen(false); onEdit(b.id); }}><Pencil size={14} /></button>
                  {!primary && <button type="button" title="设为主要" aria-label={"设为主要 " + b.name} disabled={busy}
                    onClick={() => run(() => onPrimary(b.id))}><Star size={14} /></button>}
                  <button type="button" className="danger" title={bots.length <= 1 ? "至少保留一个智能体" : "删除"}
                    aria-label={"删除 " + b.name} disabled={busy || bots.length <= 1}
                    onClick={() => {
                      if (window.confirm("确定删除智能体「" + b.name + "」？")) run(() => onDelete(b.id));
                    }}><Trash2 size={14} /></button>
                </div>
              </div>
            );
          })}
          {!filtered.length && <div className="bot-header-empty">没有找到匹配的 Bot</div>}
        </div>
        <div className="bot-header-footer">
          <button type="button" onClick={() => { setOpen(false); onCreate(); }}><Plus size={15} />新建 Bot</button>
          <button type="button" onClick={() => { setOpen(false); onManage(); }}><Settings size={15} />管理所有 Bot</button>
          <button type="button" aria-expanded={showRecent} onClick={() => setShowRecent((v) => !v)}>
            <MessageSquare size={15} />最近对话<ChevronDown size={13} style={{ marginLeft: "auto", transform: showRecent ? "rotate(180deg)" : undefined }} />
          </button>
          {showRecent && <div className="bot-header-recent">
            <button type="button" onClick={() => { setOpen(false); onNewConv(); }}><Plus size={14} />新建对话</button>
            {conversations.slice(0, 12).map((c) => (
              <button type="button" key={c.id} onContextMenu={conversationMenu(c)} className={!groupMode && c.id === conversation?.id ? "selected" : ""}
                onClick={() => { setOpen(false); onSelectConv(c.id); }}>
                <MessageSquare size={13} /><span>{c.title}</span>
              </button>
            ))}
          </div>}
        </div>
      </FloatingLayer>}
    </div>
  );
}
