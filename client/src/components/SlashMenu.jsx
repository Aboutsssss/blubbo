import FloatingLayer from "./FloatingLayer.jsx";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Plug, Puzzle, BookOpen, ImagePlus, Video, X, ScanSearch, FoldVertical, FileText } from "lucide-react";

const GROUPS = [
  { id: "skills", kind: "skill", label: "技能", Icon: BookOpen },
  { id: "plugins", kind: "plugin", label: "插件", Icon: Puzzle },
  { id: "mcp", kind: "mcp", label: "MCP", Icon: Plug }
];
const COMMANDS = [
  { id: "compact", label: "/compact", description: "压缩当前对话的上下文", command: "/compact", Icon: FoldVertical },
  { id: "review", label: "/review", description: "审查代码或文件改动", command: "/review", Icon: ScanSearch },
  { id: "image", label: "/image", description: "生成图片", command: "/image", Icon: ImagePlus },
  { id: "video", label: "/video", description: "生成视频", command: "/video", Icon: Video }
];
const TEMPLATE_GROUP = { id: "templates", kind: "template", label: "命令模板", Icon: FileText };
const TOP = [...GROUPS.map((g) => ({ ...g, group: true })), { ...TEMPLATE_GROUP, group: true }, ...COMMANDS];
const tokenRegex = () => /(^|\s)(\/(?:skill|plugin|mcp):[^\s]+)/g;

function flatten(catalog) {
  if (!catalog) return [];
  const out = [];
  for (const t of catalog.templates || []) out.push({
    id: "template:" + t.name, category: "template", name: "/" + t.name, label: "/" + t.name,
    description: (t.description || "命令模板") + (t.source === "project" ? "（项目）" : ""),
    command: "/" + t.name, enabled: true, groupName: "", Icon: FileText
  });
  for (const s of catalog.skills || []) out.push({ ...s, category: "skill", groupName: "" });
  for (const key of ["plugins", "mcp"]) {
    for (const p of catalog[key] || []) {
      for (const t of p.tools || []) out.push({ ...t, category: key === "plugins" ? "plugin" : "mcp", parentId: p.id, groupName: p.name, groupDescription: p.description });
      if (!(p.tools || []).length) {
        out.push({
          name: p.name, description: p.description || "暂无可用工具", category: key === "plugins" ? "plugin" : "mcp",
          parentId: p.id, groupName: "", enabled: false, status: p.status || "暂无可用工具", placeholder: true, token: ""
        });
      }
    }
  }
  return out;
}

export function SlashChips({ text, onRemove }) {
  const tokens = [];
  for (const m of String(text || "").matchAll(tokenRegex())) tokens.push({ token: m[2], index: m.index + m[1].length });
  if (!tokens.length) return null;
  return <div className="composer-docs slash-chips" aria-label="已选择的技能与工具">
    {tokens.map(({ token, index }) => {
      const Icon = token.startsWith("/skill:") ? BookOpen : token.startsWith("/plugin:") ? Puzzle : Plug;
      return <span className="slash-chip" key={index + token} title={token}>
        <Icon size={12} /><span>{decodeToken(token.slice(1))}</span>
        {onRemove && <button type="button" aria-label={"移除 " + token} onClick={() => onRemove(index, token)}><X size={12} /></button>}
      </span>;
    })}
  </div>;
}

function decodeToken(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

export function renderSlashMessage(text) {
  const source = String(text || "");
  const parts = [];
  let last = 0;
  for (const m of source.matchAll(tokenRegex())) {
    const start = m.index + m[1].length;
    parts.push(source.slice(last, start));
    parts.push(<span className="slash-chip" key={start} title={m[2]}>{decodeToken(m[2].slice(1))}</span>);
    last = start + m[2].length;
  }
  parts.push(source.slice(last));
  return parts;
}

export function useSlashMenu({ input, setInput, botId, bot, onBotSaved, textareaRef, resetKey, conversationId = "", projectId = "" }) {
  const [cursor, setCursor] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [catalog, setCatalog] = useState(null);
  const [error, setError] = useState("");
  const [active, setActive] = useState(0);
  const [subIndex, setSubIndex] = useState(0);
  const [subOpen, setSubOpen] = useState(false);
  const [inSub, setInSub] = useState(false);
  const menuRef = useRef(null);
  const pendingCaret = useRef(null);

  const before = input.slice(0, Math.min(cursor, input.length));
  const match = before.match(/(^|\s)\/([^\s\/]*)$/);
  const trigger = match ? { start: match.index + match[1].length, query: match[2], end: before.length } : null;
  const open = Boolean(trigger && !dismissed);

  useEffect(() => {
    setDismissed(true);
    setSubOpen(false);
    setInSub(false);
  }, [resetKey, botId]);

  useEffect(() => {
    if (pendingCaret.current === null) return;
    const el = textareaRef.current;
    const pos = pendingCaret.current;
    pendingCaret.current = null;
    if (el) {
      el.focus();
      el.setSelectionRange(pos, pos);
    }
    setCursor(pos);
  }, [input]);

  useEffect(() => {
    setActive(0);
    setSubIndex(0);
    setSubOpen(false);
    setInSub(false);
  }, [trigger?.start, trigger?.query]);

  useEffect(() => {
    if (!open || !botId) return;
    let cancelled = false;
    setError("");
    const params = new URLSearchParams({ conversationId, projectId });
    const templateRequest = fetch("/api/command-templates?" + params.toString())
      .then(r => r.ok ? r.json() : { available: [] })
      .then(d => d.available || []).catch(() => []);
    Promise.all([fetch("/api/slash-commands?botId=" + encodeURIComponent(botId)), templateRequest])
      .then(async ([r, templates]) => {
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || "加载失败");
        if (!cancelled) setCatalog({ ...data, botId, templates });
      })
      .catch((e) => { if (!cancelled) setError(e.message || "加载失败"); });
    return () => { cancelled = true; };
  }, [open, botId, trigger?.start, conversationId, projectId]);

  useEffect(() => {
    if (!open) return;
    const close = (e) => {
      if (menuRef.current?.contains(e.target) || textareaRef.current === e.target) return;
      setDismissed(true);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  useEffect(() => {
    const el = menuRef.current?.querySelector(inSub ? ".slash-submenu .active" : ".slash-main .active");
    el?.scrollIntoView({ block: "nearest" });
  }, [active, subIndex, inSub, subOpen]);

  const currentCatalog = catalog?.botId === botId ? catalog : null;
  const all = useMemo(() => flatten(currentCatalog), [currentCatalog]);
  const query = (trigger?.query || "").toLowerCase();
  const filtering = query.length > 0;

  const filtered = useMemo(() => {
    if (!filtering) return [];
    const synonyms = { skill: "skill", skills: "skill", "技能": "skill", plugin: "plugin", plugins: "plugin", "插件": "plugin", mcp: "mcp" };
    const category = synonyms[query];
    const items = all.filter((it) => {
      if (category && it.category === category) return true;
      const hay = [it.name, it.description, it.groupName, it.groupDescription, it.token, it.category].join(" ").toLowerCase();
      return hay.includes(query);
    }).sort((a, b) => Number(Boolean(b.enabled)) - Number(Boolean(a.enabled)));
    const commands = COMMANDS.filter((c) => c.id.includes(query) || c.description.includes(query));
    const templates = items.filter((it) => it.category === "template");
    return [...templates, ...items.filter((it) => it.category !== "template"), ...commands];
  }, [all, filtering, query]);

  const mainItems = filtering ? filtered : TOP;
  const activeGroup = !filtering && TOP[active]?.group ? TOP[active] : null;
  const subItems = activeGroup ? all.filter((it) => it.category === activeGroup.kind) : [];
  // Keep empty servers visible in their category only.
  const submenuItems = subItems;

  const replaceRange = (start, end, replacement) => {
    const next = input.slice(0, start) + replacement + input.slice(end);
    const pos = start + replacement.length;
    pendingCaret.current = pos;
    setInput(next);
    setCursor(pos);
    setDismissed(true);
    setSubOpen(false);
    setInSub(false);
  };

  const enableItem = async (item) => {
    if (!botId || !bot) return;
    const field = item.category === "skill" ? "enabledSkillIds" : item.category === "plugin" ? "enabledPluginIds" : "enabledMcpIds";
    const id = item.category === "skill" ? item.id : item.parentId;
    if (!id) return;
    const next = [...new Set([...(bot[field] || []), id])];
    try {
      const res = await fetch("/api/bots/" + botId, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: next })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "启用失败");
      onBotSaved?.(data);
      const refreshed = await fetch("/api/slash-commands?botId=" + encodeURIComponent(botId)).then((r) => r.json());
      setCatalog((previous) => ({ ...refreshed, botId, templates: previous?.templates || [] }));
    } catch (e) {
      setError(e.message || "启用失败");
    }
  };

  const choose = (item) => {
    if (!item || !trigger) return;
    if (item.group) {
      setSubOpen(true);
      setInSub(true);
      setSubIndex(Math.max(0, all.filter((it) => it.category === item.kind).findIndex((it) => it.enabled)));
      return;
    }
    if (item.command) {
      // Media commands are recognized by the backend at the beginning of a message.
      if (trigger.start !== 0) {
        const rest = (input.slice(0, trigger.start) + input.slice(trigger.end)).trimStart();
        pendingCaret.current = item.command.length + 1;
        setInput(item.command + " " + rest);
        setDismissed(true);
      } else replaceRange(trigger.start, trigger.end, item.command + " ");
      return;
    }
    if (!item.enabled || !item.token) return;
    const suffix = /^\s/.test(input.slice(trigger.end)) ? "" : " ";
    if (!suffix) {
      const next = input.slice(0, trigger.start) + item.token + input.slice(trigger.end);
      const pos = trigger.start + item.token.length + 1;
      pendingCaret.current = pos;
      setInput(next);
      setCursor(pos);
      setDismissed(true);
      setSubOpen(false);
      setInSub(false);
    } else replaceRange(trigger.start, trigger.end, item.token + suffix);
  };

  const openSub = (index, focusSub = false) => {
    const g = TOP[index];
    setActive(index);
    if (g?.group) {
      if (index !== active || !subOpen) {
        const items = all.filter((it) => it.category === g.kind);
        setSubIndex(Math.max(0, items.findIndex((it) => it.enabled)));
      }
      setSubOpen(true);
      setInSub(focusSub);
    } else {
      setSubOpen(false);
      setInSub(false);
    }
  };

  const onKeyDown = (e) => {
    if (!open || e.nativeEvent.isComposing || e.keyCode === 229) return false;
    const stop = () => { e.preventDefault(); e.stopPropagation(); return true; };
    if (e.key === "Escape") {
      if (subOpen) { setSubOpen(false); setInSub(false); }
      else setDismissed(true);
      return stop();
    }
    const list = inSub && subOpen && !filtering ? submenuItems : mainItems;
    const setter = inSub && subOpen && !filtering ? setSubIndex : null;

    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (list.length) {
        const delta = e.key === "ArrowDown" ? 1 : -1;
        if (setter) setter((i) => (i + delta + list.length) % list.length);
        else {
          setActive((i) => (i + delta + list.length) % list.length);
          setSubOpen(false);
        }
      }
      return stop();
    }
    if (e.key === "ArrowRight" && !filtering) {
      if (!inSub && TOP[active]?.group) { openSub(active, true); return stop(); }
      if (inSub) return stop();
    }
    if (e.key === "ArrowLeft" && subOpen && !filtering) {
      setSubOpen(false);
      setInSub(false);
      return stop();
    }
    if ((e.key === "Enter" && !e.shiftKey) || (e.key === "Tab" && !e.shiftKey)) {
      if (e.key === "Tab" && !list.length) return false;
      const item = setter ? list[subIndex] : list[active];
      if (item) {
        choose(item);
        return stop();
      }
      if (e.key === "Enter") {
        // No matches: allow sending normal text.
        setDismissed(true);
        return false;
      }
    }
    return false;
  };

  const sync = (e) => {
    const el = e.currentTarget;
    setCursor(el.selectionStart ?? el.value.length);
  };
  const onChange = (e) => {
    setCursor(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
    setDismissed(false);
  };

  const removeChip = (index, token) => {
    let end = index + token.length;
    if (input[end] === " ") end++;
    const next = input.slice(0, index) + input.slice(end);
    pendingCaret.current = Math.min(index, next.length);
    setInput(next);
    setDismissed(true);
  };

  const renderItem = (item, index, selected, subset = false) => {
    const Icon = item.Icon || (item.category === "skill" ? BookOpen : item.category === "plugin" ? Puzzle : Plug);
    const disabled = !item.group && !item.command && !item.enabled;
    const prev = subset ? submenuItems[index - 1] : null;
    const header = subset && item.parentId && (!prev || prev.parentId !== item.parentId) ? (
      <div className="slash-section">{currentCatalog?.[activeGroup.id]?.find((p) => p.id === item.parentId)?.name || item.name}</div>
    ) : null;
    return <React.Fragment key={(item.token || item.id || item.category + ":" + item.parentId || item.label) + ":" + index}>
      {header}
      <button type="button" role="option" aria-selected={selected} aria-disabled={disabled || undefined}
        aria-haspopup={item.group ? "listbox" : undefined}
        aria-expanded={item.group ? subOpen && selected : undefined}
        className={"slash-item " + (selected ? "active " : "") + (disabled ? "disabled" : "")}
        onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={() => {
          if (subset) { setSubIndex(index); setInSub(true); }
          else if (filtering) setActive(index);
          else openSub(index, false);
        }}
        onClick={() => { if (!subset) setActive(index); choose(item); }}>
        <Icon size={16} className="slash-icon" />
        <span className="slash-text">
          <span className="slash-label">{item.command || item.label || decodeToken(item.name || "")}
            {filtering && item.category && <span className="slash-kind">{item.category === "skill" ? "技能" : item.category === "plugin" ? "插件" : "MCP"}{item.groupName ? " · " + item.groupName : ""}</span>}
          </span>
          {!item.group && !item.command && item.description && <span className="slash-desc">{item.description}</span>}
        </span>
        {disabled && <span className="slash-status">{item.status || "未在此 Bot 启用"}</span>}
        {disabled && subset && (item.status || "未在此 Bot 启用") === "未在此 Bot 启用" && (
          <span role="button" tabIndex={0} className="slash-enable" aria-label={"启用 " + (item.groupName || item.name || item.label || "")}
            onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); enableItem(item); }}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); enableItem(item); } }}>启用</span>
        )}
        {item.group && <ChevronRight size={15} className="slash-chevron" />}
      </button>
    </React.Fragment>;
  };

  const menu = open ? (
    <FloatingLayer anchorRef={textareaRef} open={open} placement="top-start" className="slash-menu" layerRef={menuRef}>
      <div className={"slash-panel slash-main " + (filtering ? "slash-filtered" : "")} role="listbox" aria-label="斜杠菜单">
        {error && <div className="slash-empty" role="alert">{error}</div>}
        {mainItems.map((item, i) => (
          <React.Fragment key={i}>
            {!filtering && i === GROUPS.length + 1 && <div className="slash-separator" />}
            {renderItem(item, i, active === i)}
          </React.Fragment>
        ))}
        {filtering && !mainItems.length && <div className="slash-empty">{currentCatalog ? "没有匹配的技能、插件或 MCP 工具" : "正在加载…"}</div>}
      </div>
      {!filtering && subOpen && activeGroup && (
        <div className="slash-panel slash-submenu" role="listbox" aria-label={activeGroup.label}>
          {submenuItems.map((item, i) => renderItem(item, i, inSub && subIndex === i, true))}
          {!submenuItems.length && <div className="slash-empty">{currentCatalog ? "暂无" + activeGroup.label : "正在加载…"}</div>}
        </div>
      )}
    </FloatingLayer>
  ) : null;

  return { menu, onKeyDown, sync, onChange, removeChip, open };
}
