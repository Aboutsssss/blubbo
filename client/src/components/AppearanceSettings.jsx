import React, { useEffect, useMemo, useRef, useState } from "react";
import { ForestBackgroundSlot } from "./ForestBackgroundPrompt.jsx";
import { applyAppearance, getAppearanceState, subscribeAppearance, updateAppearance, loadAppearance, resolveMode, ACCENT_PRESETS, contrastText } from "../appearance.js";

const MODES = [["auto", "自动"], ["light", "浅色"], ["dark", "深色"]];
const FONT_STEPS = [[90, "小"], [100, "标准"], [110, "较大"], [125, "大"], [150, "特大"]];
const COLOR_FIELDS = [["accent", "强调色"], ["background", "背景"], ["surface", "卡片"], ["elevated", "侧栏"], ["text", "文字"], ["muted", "次要文字"], ["border", "边框"]];

function Seg({ value, options, onChange, label }) {
  return <div className="ap-seg" role="radiogroup" aria-label={label}>
    {options.map(([id, text]) => <button key={id} type="button" role="radio" aria-checked={value === id} className={value === id ? "active" : ""} onClick={() => onChange(id)}>{text}</button>)}
  </div>;
}

function Row({ label, hint, children }) {
  return <div className="ap-row"><div className="ap-row-label"><div>{label}</div>{hint && <small>{hint}</small>}</div><div className="ap-row-control">{children}</div></div>;
}

function bgThumb(bg) {
  if (bg.type === "builtin") return "/backgrounds/" + bg.id + ".webp";
  if (bg.type === "custom") return "/api/appearance/backgrounds/" + encodeURIComponent(bg.id);
  return "";
}

function SkinPreview({ skin, mode }) {
  const m = skin.defaultMode || (mode === "auto" ? resolveMode("auto") : mode);
  const p = skin[m] || skin[m === "dark" ? "light" : "dark"];
  const fallback = m === "dark"
    ? { accent: "#e5e5e5", background: "#171717", surface: "#242424", elevated: "#1c1c1c", text: "#f2f2f2", border: "#333333" }
    : { accent: "#262626", background: "#fafafa", surface: "#ffffff", elevated: "#efefee", text: "#1c1c1c", border: "#e5e5e5" };
  const c = { ...fallback, ...(p || {}) };
  return <div className="ap-skin-preview" style={{ background: c.background, borderColor: c.border }} aria-hidden="true">
    <div className="ap-skin-side" style={{ background: c.elevated, borderColor: c.border }}>
      <span style={{ background: c.accent }} />
      <i style={{ background: c.text, opacity: 0.35 }} /><i style={{ background: c.text, opacity: 0.25 }} /><i style={{ background: c.text, opacity: 0.25 }} />
    </div>
    <div className="ap-skin-main">
      <b style={{ background: c.text, opacity: 0.75 }} />
      <em style={{ background: c.surface, borderColor: c.border }} />
      <u style={{ background: c.accent }} />
    </div>
  </div>;
}

function download(url, name) {
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
}

const emptyDraft = () => ({ id: "", name: "", description: "", light: {}, dark: {}, customCSS: "" });

function SkinEditor({ initial, mode, onClose, onSaved }) {
  const [draft, setDraft] = useState(() => initial || emptyDraft());
  const [tab, setTab] = useState(mode === "dark" ? "dark" : "light");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const setColor = (k, v) => setDraft((d) => ({ ...d, [tab]: { ...(d[tab] || {}), [k]: v } }));
  const previewSkin = { id: "__preview", ...draft };
  const save = async () => {
    setSaving(true); setError("");
    try {
      const res = await fetch("/api/skins", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ skin: { name: draft.name, description: draft.description, light: draft.light, dark: draft.dark, customCSS: draft.customCSS }, id: draft.id || undefined }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "保存失败");
      onSaved(data);
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  };
  const bytes = new Blob([draft.customCSS || ""]).size;
  return <div className="ap-editor" role="dialog" aria-label="皮肤编辑器">
    <div className="ap-editor-form">
      <div className="ap-editor-head"><strong>{draft.id ? "编辑皮肤" : "新建皮肤"}</strong><button type="button" className="btn" onClick={onClose}>关闭</button></div>
      <label className="ap-field">名称<input className="text-input" value={draft.name} maxLength={60} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="例如：我的皮肤" /></label>
      <label className="ap-field">描述<input className="text-input" value={draft.description} maxLength={300} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label>
      <Seg label="编辑配色" value={tab} options={[["light", "浅色配色"], ["dark", "深色配色"]]} onChange={setTab} />
      <div className="ap-color-grid">
        {COLOR_FIELDS.map(([k, label]) => {
          const v = draft[tab]?.[k] || "";
          return <label key={k} className="ap-color-field"><span>{label}</span>
            <input type="color" value={/^#[0-9a-f]{6}$/i.test(v) ? v : "#888888"} onChange={(e) => setColor(k, e.target.value)} aria-label={label} />
            <input className="text-input" value={v} placeholder="默认" onChange={(e) => setColor(k, e.target.value)} />
          </label>;
        })}
      </div>
      <label className="ap-field">自定义 CSS（仅在此皮肤启用时注入，最多 32 KiB）
        <textarea className="textarea-input ap-css" rows={7} value={draft.customCSS || ""} onChange={(e) => setDraft({ ...draft, customCSS: e.target.value })} placeholder={".message { border-radius: 12px; }"} spellCheck={false} />
        <small className={bytes > 32768 ? "ap-error" : ""}>{bytes} / 32768 字节。远程 @import 和 javascript: 链接会被移除。</small>
      </label>
      {error && <div className="ap-error">{error}</div>}
      <div className="ap-editor-actions">
        <button type="button" className="btn btn-primary" disabled={saving || !draft.name.trim()} onClick={save}>保存皮肤</button>
      </div>
    </div>
    <div className="ap-editor-preview">
      <div className="ap-preview-title">实时预览</div>
      <div className="ap-preview-pair">
        <figure><SkinPreview skin={previewSkin} mode="light" /><figcaption>浅色</figcaption></figure>
        <figure><SkinPreview skin={previewSkin} mode="dark" /><figcaption>深色</figcaption></figure>
      </div>
      {draft.customCSS && <pre className="ap-css-preview">{draft.customCSS.slice(0, 600)}</pre>}
    </div>
  </div>;
}

export default function AppearanceSettings() {
  const [st, setSt] = useState(getAppearanceState());
  const [error, setError] = useState("");
  const [editor, setEditor] = useState(null);
  const [customColors, setCustomColors] = useState([]);
  const fileRef = useRef(null);
  const bgRef = useRef(null);
  useEffect(() => subscribeAppearance(setSt), []);
  useEffect(() => { loadAppearance().catch(() => {}); }, []);
  const a = st.appearance || { skin: "default", accent: "", mode: "light", density: "standard", background: { type: "none", blur: 0, overlay: 45, scope: "chat" }, fontSize: 100, uiMode: "advanced" };
  const bg = a.background || {};
  const skins = st.skins || [];
  const customBackgrounds = Array.isArray(st.customBackgrounds) ? st.customBackgrounds : [];
  const backgrounds = st.backgrounds?.length ? st.backgrounds : [
    { id: "mountains", name: "山峦" }, { id: "forest", name: "森林" }, { id: "sea", name: "海" },
    { id: "mist", name: "晨雾" }, { id: "stars", name: "星空" }, { id: "paper", name: "纸纹" }
  ];

  const save = async (patch) => {
    setError("");
    try { await updateAppearance(patch); } catch (err) { setError(err.message); }
  };
  const live = (patch) => {
    const next = { ...a, ...patch, background: { ...bg, ...(patch.background || {}) } };
    applyAppearance(next, skins);
  };
  const commitBg = (patch) => save({ background: { ...bg, ...patch } });

  const importSkin = async (file) => {
    if (!file) return;
    setError("");
    try {
      const text = await file.text();
      const res = await fetch("/api/skins", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, filename: file.name }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "导入失败");
      await loadAppearance();
    } catch (err) { setError(err.message); }
  };
  const uploadBg = async (file) => {
    if (!file) return;
    setError("");
    const data = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file); });
    const res = await fetch("/api/appearance/backgrounds", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data, name: file.name }) });
    const out = await res.json();
    if (!res.ok) { setError(out.error || "上传失败"); return; }
    await loadAppearance();
  };
  const removeBg = async (c, i) => {
    if (!window.confirm("删除上传的背景图片「我的图片 " + (i + 1) + "」？删除后无法恢复。")) return;
    setError("");
    const res = await fetch("/api/appearance/backgrounds/" + encodeURIComponent(c.id), { method: "DELETE" });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) { setError(out.error || "删除失败"); return; }
    await loadAppearance();
  };
  const removeSkin = async (skin) => {
    if (!window.confirm("删除皮肤「" + skin.name + "」？")) return;
    const res = await fetch("/api/skins/" + encodeURIComponent(skin.id), { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) { setError(data.error || "删除失败"); return; }
    await loadAppearance();
  };
  const reset = async () => {
    const res = await fetch("/api/appearance/reset", { method: "POST" });
    if (res.ok) await loadAppearance();
  };
  const editSkin = (skin) => {
    if (skin.builtin) {
      setEditor({ ...emptyDraft(), name: skin.name + " 副本", description: skin.description, light: { ...(skin.light || {}) }, dark: { ...(skin.dark || {}) }, customCSS: skin.customCSS || "" });
    } else setEditor({ id: skin.id, name: skin.name, description: skin.description || "", light: { ...(skin.light || {}) }, dark: { ...(skin.dark || {}) }, customCSS: skin.customCSS || "" });
  };

  const accentActive = (c) => (a.accent || "").toLowerCase() === c.toLowerCase();
  const isCustomAccent = a.accent && !ACCENT_PRESETS.some((p) => accentActive(p.color));

  return <div className="appearance-settings">
    {error && <div className="ap-error" role="alert">{error}</div>}
    <section className="settings-card ap-section">
      <h3>主题</h3>
      <Row label="强调色" hint="用于按钮、选中项、焦点框、链接和开关">
        <div className="ap-accents" role="radiogroup" aria-label="强调色">
          <button type="button" role="radio" aria-checked={!a.accent} className={"ap-swatch ap-swatch-default" + (!a.accent ? " active" : "")} title="跟随皮肤" aria-label="跟随皮肤" onClick={() => save({ accent: "" })} />
          {ACCENT_PRESETS.map((p) => <button key={p.id} type="button" role="radio" aria-checked={accentActive(p.color)} className={"ap-swatch" + (accentActive(p.color) ? " active" : "")} style={{ background: p.color }} title={p.name} aria-label={p.name} onClick={() => save({ accent: p.color })} />)}
          <label className={"ap-swatch ap-swatch-custom" + (isCustomAccent ? " active" : "")} title="自定义颜色">
            <input type="color" aria-label="自定义强调色" value={isCustomAccent ? a.accent : "#2563eb"} onChange={(e) => save({ accent: e.target.value })} />
          </label>
        </div>
      </Row>
      <Row label="明暗" hint="自动模式跟随系统外观；不在输入框中时按 Shift+X 切换浅色/深色">
        <Seg label="明暗" value={a.mode} options={MODES} onChange={(mode) => save({ mode })} />
      </Row>
      <Row label="间距" hint="侧边栏和列表的行高">
        <Seg label="间距" value={a.density} options={[["standard", "标准"], ["compact", "紧凑"]]} onChange={(density) => save({ density })} />
      </Row>
      <Row label="背景图" hint="内置画作或上传自己的图片">
        <div className="ap-bg-grid" role="radiogroup" aria-label="背景图">
          <button type="button" role="radio" aria-checked={bg.type === "none" || !bg.type} className={"ap-bg-item ap-bg-none" + (bg.type === "none" || !bg.type ? " active" : "")} onClick={() => commitBg({ type: "none" })}><span>无背景</span></button>
          {backgrounds.map((b) => <button key={b.id} type="button" role="radio" aria-checked={bg.type === "builtin" && bg.id === b.id} className={"ap-bg-item" + (bg.type === "builtin" && bg.id === b.id ? " active" : "")} onClick={() => commitBg({ type: "builtin", id: b.id })}>
            <img src={"/backgrounds/" + b.id + ".webp"} alt="" /><span>{b.name}</span>
          </button>)}
          {customBackgrounds.map((c, i) => <span key={c.id} className="ap-bg-custom-wrap">
            <button type="button" role="radio" aria-checked={bg.type === "custom" && bg.id === c.id} className={"ap-bg-item" + (bg.type === "custom" && bg.id === c.id ? " active" : "")} onClick={() => commitBg({ type: "custom", id: c.id })}>
              <img src={"/api/appearance/backgrounds/" + encodeURIComponent(c.id)} alt="" /><span>{"我的图片 " + (i + 1)}</span>
            </button>
            <button type="button" className="ap-bg-delete" aria-label={"删除上传的背景图片 " + (i + 1)} title="删除这张图片" onClick={(e) => { e.stopPropagation(); removeBg(c, i); }}>×</button>
          </span>)}
          {bg.type === "custom" && bg.id && !customBackgrounds.some((c) => c.id === bg.id) && <button type="button" role="radio" aria-checked="true" className="ap-bg-item active"><img src={bgThumb(bg)} alt="" /><span>我的图片</span></button>}
          <button type="button" className="ap-bg-item ap-bg-upload" onClick={() => bgRef.current?.click()}><span>上传图片</span></button>
          <input ref={bgRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => { uploadBg(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
      </Row>
      {bg.type && bg.type !== "none" && <>
        <Row label="模糊" hint={String(bg.blur || 0) + " px"}>
          <input type="range" min="0" max="30" value={bg.blur || 0} aria-label="背景模糊" onChange={(e) => live({ background: { blur: Number(e.target.value) } })} onPointerUp={(e) => commitBg({ blur: Number(e.target.value) })} onKeyUp={(e) => commitBg({ blur: Number(e.target.value) })} />
        </Row>
        <Row label="遮罩" hint={(bg.overlay ?? 45) + "%，数值越大文字越清晰"}>
          <input type="range" min="0" max="95" value={bg.overlay ?? 45} aria-label="背景遮罩" onChange={(e) => live({ background: { overlay: Number(e.target.value) } })} onPointerUp={(e) => commitBg({ overlay: Number(e.target.value) })} onKeyUp={(e) => commitBg({ overlay: Number(e.target.value) })} />
        </Row>
        <Row label="应用范围">
          <Seg label="应用范围" value={bg.scope || "chat"} options={[["chat", "聊天区域"], ["app", "整个应用"]]} onChange={(scope) => commitBg({ scope })} />
        </Row>
      </>}
    </section>

    <section className="settings-card ap-section">
      <h3>文字与显示</h3>
      <Row label="文字大小" hint={(a.fontSize || 100) + "%"}>
        <div className="ap-font">
          <Seg label="文字大小" value={Number(a.fontSize) || 100} options={FONT_STEPS} onChange={(fontSize) => save({ fontSize })} />
          <input type="range" min="80" max="150" step="5" value={a.fontSize || 100} aria-label="文字大小" onChange={(e) => live({ fontSize: Number(e.target.value) })} onPointerUp={(e) => save({ fontSize: Number(e.target.value) })} onKeyUp={(e) => save({ fontSize: Number(e.target.value) })} />
        </div>
      </Row>
      <Row label="界面模式" hint="简洁模式隐藏 MCP、日志、用量和工具调用详情">
        <Seg label="界面模式" value={a.uiMode || "advanced"} options={[["simple", "简洁"], ["advanced", "高级"]]} onChange={(uiMode) => save({ uiMode })} />
      </Row>
      <Row label="恢复默认" hint="恢复默认皮肤、强调色、明暗、间距、背景和文字大小">
        <button type="button" className="btn" onClick={reset}>恢复默认外观</button>
      </Row>
    </section>

    <section className="settings-card ap-section">
      <div className="ap-section-head">
        <h3>皮肤</h3>
        <div className="ap-actions">
          <button type="button" className="btn" onClick={() => fileRef.current?.click()}>导入</button>
          <button type="button" className="btn" onClick={() => setEditor(emptyDraft())}>新建皮肤</button>
          <input ref={fileRef} type="file" accept=".json,.yaml,.yml,application/json,text/yaml" hidden onChange={(e) => { importSkin(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
      </div>
      <p className="ap-hint">皮肤保存在 data/skins/，支持 JSON 和 YAML（兼容 Hermes 皮肤文件的颜色字段）。在输入框输入 <code>/skin</code> 也可以切换。</p>
      <ForestBackgroundSlot />
      <div className="ap-skin-grid">
        {skins.map((skin) => <div key={skin.id} className={"ap-skin-card" + (a.skin === skin.id ? " active" : "")} data-skin-id={skin.id}>
          <SkinPreview skin={skin} mode={a.mode} />
          <div className="ap-skin-name">{skin.name}{skin.builtin && <small>内置</small>}{a.skin === skin.id && <small className="ap-current">使用中</small>}</div>
          <div className="ap-skin-desc">{skin.description}</div>
          <div className="ap-skin-actions">
            {a.skin !== skin.id && <button type="button" className="btn" onClick={() => save({ skin: skin.id })}>应用</button>}
            <button type="button" className="btn" onClick={() => editSkin(skin)}>{skin.builtin ? "复制编辑" : "编辑"}</button>
            <button type="button" className="btn" onClick={() => download("/api/skins/" + encodeURIComponent(skin.id) + "/export", skin.id + ".yaml")}>导出</button>
            {!skin.builtin && <button type="button" className="btn" onClick={() => removeSkin(skin)}>删除</button>}
          </div>
        </div>)}
      </div>
    </section>
    {editor && <SkinEditor initial={editor} mode={a.mode} onClose={() => setEditor(null)} onSaved={async () => { setEditor(null); await loadAppearance(); }} />}
  </div>;
}
