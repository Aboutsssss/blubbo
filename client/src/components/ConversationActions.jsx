import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Trash2, Archive, Download } from "lucide-react";

let handler = null;

export const DELETED_EVENT = "blubbo-conversation-deleted";
export const ARCHIVED_EVENT = "blubbo-conversation-archived";

export async function archiveConversation(conv) {
  const res = await fetch("/api/conversations/" + encodeURIComponent(conv.id) + "/archive", { method: "POST" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "归档失败");
  window.dispatchEvent(new CustomEvent(ARCHIVED_EVENT, { detail: { id: conv.id, isGroup: Boolean(conv.isGroup) } }));
  return data;
}

export function conversationMenu(conv) {
  if (!conv?.id) return undefined;
  return (e) => {
    // Keep the normal browser menu for text inputs and selected message text.
    if (e.target.closest?.("input, textarea, [contenteditable='true']")) return;
    const selection = window.getSelection?.();
    if (selection && !selection.isCollapsed && e.currentTarget.contains(selection.anchorNode) && e.currentTarget.closest?.(".pet-chat")) return;
    e.preventDefault();
    e.stopPropagation();
    let x = e.clientX, y = e.clientY;
    if (!x && !y) {
      const rect = e.currentTarget.getBoundingClientRect();
      x = Math.max(8, rect.left + 12);
      y = Math.max(8, rect.top + Math.min(rect.height, 32));
    }
    window.dispatchEvent(new CustomEvent("blubbo-conversation-menu", {
      detail: { conv: { id: conv.id, title: conv.title, isGroup: Boolean(conv.isGroup || conv.is_group) }, x, y }
    }));
  };
}

export async function requestDeleteConversation(conv) {
  if (!handler) return false;
  return handler(conv);
}

export function onConversationDeleted(fn) {
  const listener = (e) => fn(e.detail);
  window.addEventListener(DELETED_EVENT, listener);
  return () => window.removeEventListener(DELETED_EVENT, listener);
}

export default function ConversationActions({ onDelete, onError }) {
  const [menu, setMenu] = useState(null);
  const ref = useRef(null);
  const latest = useRef({ onDelete, onError });
  latest.current = { onDelete, onError };
  const pending = useRef(new Set());

  useEffect(() => {
    const open = (e) => setMenu(e.detail);
    window.addEventListener("blubbo-conversation-menu", open);
    handler = async (conv) => {
      if (!conv?.id || pending.current.has(conv.id)) return false;
      const title = conv.title || (conv.isGroup ? "蜂巢" : "新对话");
      if (!window.confirm("确定删除" + (conv.isGroup ? "蜂巢" : "对话") + "「" + title + "」吗？删除后无法恢复。")) return false;
      pending.current.add(conv.id);
      try {
        await latest.current.onDelete(conv);
        window.dispatchEvent(new CustomEvent(DELETED_EVENT, { detail: { id: conv.id, isGroup: Boolean(conv.isGroup) } }));
        return true;
      } catch (err) {
        latest.current.onError?.("删除对话失败：" + (err.message || String(err)));
        return false;
      } finally {
        pending.current.delete(conv.id);
      }
    };
    return () => {
      window.removeEventListener("blubbo-conversation-menu", open);
      handler = null;
    };
  }, []);

  useEffect(() => {
    if (!menu) return;
    ref.current?.querySelector("button")?.focus({ preventScroll: true });
    const outside = (e) => { if (!ref.current?.contains(e.target)) setMenu(null); };
    const key = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setMenu(null);
      }
    };
    const close = (e) => {
      if (e.type === "wheel" && ref.current?.contains(e.target)) return;
      setMenu(null);
    };
    document.addEventListener("mousedown", outside, true);
    document.addEventListener("touchstart", outside, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("resize", close);
    window.addEventListener("wheel", close, true);
    return () => {
      document.removeEventListener("mousedown", outside, true);
      document.removeEventListener("touchstart", outside, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("wheel", close, true);
    };
  }, [menu]);

  if (!menu) return null;
  const width = 188, height = 168;
  const left = Math.max(8, Math.min(menu.x, window.innerWidth - width - 8));
  const top = Math.max(8, Math.min(menu.y, window.innerHeight - height - 8));
  return createPortal(
    <div ref={ref} className="bot-context-menu conversation-context-menu" role="menu" aria-label="对话操作"
      style={{ left, top }} onContextMenu={(e) => e.preventDefault()} onClick={(e) => e.stopPropagation()}>
      <button type="button" role="menuitem" onClick={() => {
        const conv = menu.conv;
        setMenu(null);
        archiveConversation(conv).catch((err) => latest.current.onError?.("归档失败：" + (err.message || String(err))));
      }}><Archive size={14} />归档</button>
      <button type="button" role="menuitem" onClick={() => {
        const conv = menu.conv;
        setMenu(null);
        window.location.href = "/api/conversations/" + encodeURIComponent(conv.id) + "/export?format=markdown";
      }}><Download size={14} />导出 Markdown</button>
      <button type="button" role="menuitem" onClick={() => {
        const conv = menu.conv;
        setMenu(null);
        window.location.href = "/api/conversations/" + encodeURIComponent(conv.id) + "/export?format=zip";
      }}><Download size={14} />导出 ZIP（含附件）</button>
      <button type="button" role="menuitem" className="danger" onClick={() => {
        const conv = menu.conv;
        setMenu(null);
        requestDeleteConversation(conv);
      }}><Trash2 size={14} />删除对话</button>
    </div>,
    document.body
  );
}
