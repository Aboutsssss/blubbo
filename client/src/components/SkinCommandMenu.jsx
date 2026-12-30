import React, { useEffect, useState } from "react";
import { getAppearanceState, loadAppearance, updateAppearance } from "../appearance.js";

export function parseSkinCommand(text) {
  const m = /^\s*\/skin(?:\s+(.*?))?\s*$/i.exec(String(text || ""));
  if (!m) return null;
  return { name: (m[1] || "").trim() };
}

export function SkinCommandMenu({ input, onDone }) {
  const cmd = parseSkinCommand(input);
  const [skins, setSkins] = useState(getAppearanceState().skins || []);
  const [current, setCurrent] = useState(getAppearanceState().appearance?.skin || "default");
  const [active, setActive] = useState(0);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    if (!cmd) return;
    loadAppearance().then((d) => { setSkins(d.skins || []); setCurrent(d.appearance?.skin || "default"); }).catch(() => {});
  }, [Boolean(cmd)]);
  const query = (cmd?.name || "").toLowerCase();
  const list = skins.filter((s) => !s.invalid && (!query || s.id.toLowerCase().includes(query) || String(s.name).toLowerCase().includes(query)));
  const apply = async (skin) => {
    try {
      await updateAppearance({ skin: skin.id });
      setCurrent(skin.id);
      setMsg("已切换到皮肤「" + skin.name + "」");
      onDone?.("已切换到皮肤「" + skin.name + "」");
    } catch (err) { setMsg(err.message); }
  };
  useEffect(() => {
    if (!cmd) return;
    const onKey = (e) => {
      if (e.isComposing) return;
      if (e.key === "ArrowDown") { e.preventDefault(); e.stopPropagation(); setActive((i) => Math.min(list.length - 1, i + 1)); }
      else if (e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); setActive((i) => Math.max(0, i - 1)); }
      else if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault(); e.stopPropagation();
        const exact = list.find((s) => s.id.toLowerCase() === query || String(s.name).toLowerCase() === query);
        const target = query ? (exact || list[active]) : list[active];
        if (target) apply(target);
        else setMsg("没有找到皮肤：" + query);
      } else if (e.key === "Escape") { onDone?.(""); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });
  if (!cmd) return null;
  return <div className="skin-command-menu" role="listbox" aria-label="皮肤列表">
    <div className="skin-command-head"><strong>/skin</strong><span>选择皮肤，Enter 应用{msg ? " · " + msg : ""}</span></div>
    {list.length === 0 && <div className="skin-command-empty">没有匹配的皮肤</div>}
    {list.map((s, i) => {
      const p = s.light || s.dark || {};
      return <button type="button" role="option" aria-selected={i === active} key={s.id} className={"skin-command-item" + (i === active ? " active" : "")} onMouseEnter={() => setActive(i)} onClick={() => apply(s)}>
        <span className="skin-command-dots" aria-hidden="true">
          <i style={{ background: p.background || "#fafafa" }} /><i style={{ background: p.accent || "#262626" }} /><i style={{ background: (s.dark || {}).background || "#171717" }} />
        </span>
        <span className="skin-command-name">{s.name}</span>
        <span className="skin-command-desc">{s.description}</span>
        {current === s.id && <span className="skin-command-current">当前</span>}
      </button>;
    })}
  </div>;
}
