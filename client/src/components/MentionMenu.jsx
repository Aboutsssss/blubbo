import React, { useEffect, useState, useCallback, useRef } from "react";
import { FileText, Image as ImageIcon, Folder } from "lucide-react";
import { api } from "../api.js";

export function useMentionMenu({ conversationId, text, setText, textareaRef, onPick }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [items, setItems] = useState([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [anchorPos, setAnchorPos] = useState(-1);
  const timerRef = useRef(null);

  const detect = useCallback((value, cursor) => {
    const pos = cursor != null ? cursor : value.length;
    const before = value.slice(0, pos);
    const m = before.match(/(?:^|\s)@([^\s@]*)$/);
    if (!m) {
      setOpen(false);
      setAnchorPos(-1);
      return;
    }
    const atIndex = before.lastIndexOf("@");
    setAnchorPos(atIndex);
    setQuery(m[1] || "");
    setOpen(true);
    setActiveIndex(0);
  }, []);

  useEffect(() => {
    if (!open || !conversationId) return;
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(async () => {
      try {
        const res = await api.searchMentionFiles(conversationId, query);
        setItems(res.items || []);
        setActiveIndex(0);
      } catch {
        setItems([]);
      }
    }, 90);
    return () => clearTimeout(timerRef.current);
  }, [open, query, conversationId]);

  const choose = useCallback((item) => {
    if (!item) return;
    const el = textareaRef?.current;
    const cursor = el ? el.selectionStart : text.length;
    if (anchorPos >= 0) {
      const next = text.slice(0, anchorPos) + text.slice(cursor);
      setText(next);
      requestAnimationFrame(() => {
        if (el) {
          el.focus();
          el.setSelectionRange(anchorPos, anchorPos);
        }
      });
    }
    setOpen(false);
    setAnchorPos(-1);
    onPick?.(item);
  }, [anchorPos, text, setText, textareaRef, onPick]);

  const onKeyDown = useCallback((e) => {
    if (!open || items.length === 0) return false;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % items.length);
      return true;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (i - 1 + items.length) % items.length);
      return true;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      choose(items[activeIndex] || items[0]);
      return true;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      return true;
    }
    return false;
  }, [open, items, activeIndex, choose]);

  return { open, query, items, activeIndex, setActiveIndex, detect, choose, close: () => setOpen(false), onKeyDown };
}

export function MentionMenu({ menu }) {
  if (!menu?.open) return null;
  return (
    <div className="mention-menu" role="listbox" aria-label="引用文件">
      <div className="mention-menu-head">
        <span>引用文件 (@)</span>
        <span className="mention-menu-hint">↑↓ 选择 · Enter 确认</span>
      </div>
      {menu.items.length === 0 ? (
        <div className="mention-menu-empty">未找到匹配文件（项目文件夹与智能体资料库）</div>
      ) : (
        <div className="mention-menu-list">
          {menu.items.map((it, idx) => (
            <button
              key={it.id}
              type="button"
              className={"mention-menu-item" + (idx === menu.activeIndex ? " active" : "")}
              onMouseEnter={() => menu.setActiveIndex(idx)}
              onMouseDown={(e) => { e.preventDefault(); menu.choose(it); }}
            >
              <span className="mention-menu-icon">
                {it.kind === "image" ? <ImageIcon size={14} /> : it.source === "workspace" ? <Folder size={14} /> : <FileText size={14} />}
              </span>
              <span className="mention-menu-name">{it.name}</span>
              <span className="mention-menu-path">{it.relPath}</span>
              <span className="mention-menu-tag">{it.source === "workspace" ? "项目" : "资料库"}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
