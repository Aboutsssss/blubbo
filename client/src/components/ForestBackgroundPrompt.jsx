import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getAppearanceState, subscribeAppearance, updateAppearance, loadAppearance, getForestPromptOpen, setForestPromptOpen } from "../appearance.js";

const FOREST = "forest-campfire";
const imageUrl = (bg) => {
  if (!bg || bg.type === "none" || !bg.id) return "";
  if (bg.type === "custom") return "/api/appearance/backgrounds/" + encodeURIComponent(bg.id);
  if (bg.type === "builtin") return "/backgrounds/" + bg.id + ".webp";
  return "";
};

export function ForestBackgroundSlot() {
  const [st, setSt] = useState(getAppearanceState());
  useEffect(() => subscribeAppearance(setSt), []);
  const a = st.appearance;
  if (a?.skin !== FOREST) return null;
  const url = imageUrl(a.background);
  return <div className="forest-bg-slot">
    {url ? <img src={url} alt="当前林间篝火背景图" /> : <div className="forest-bg-empty" aria-hidden="true" />}
    <div className="forest-bg-slot-text">
      <strong>林间篝火背景图</strong>
      <small>{url ? "已应用背景图，铺满整个应用。" : "上传自己的图片，或选择已有的图片作为背景。"}</small>
    </div>
    <button type="button" className="btn" onClick={() => setForestPromptOpen(true)}>{url ? "更换背景图" : "上传背景图"}</button>
  </div>;
}

export default function ForestBackgroundPrompt() {
  const [open, setOpen] = useState(getForestPromptOpen());
  const [st, setSt] = useState(getAppearanceState());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef(null);
  const file = useRef(null);
  const visible = open && st.appearance?.skin === FOREST;

  useEffect(() => {
    const sync = () => setOpen(getForestPromptOpen());
    window.addEventListener("blubbo-forest-background", sync);
    const off = subscribeAppearance(setSt);
    sync();
    return () => { window.removeEventListener("blubbo-forest-background", sync); off(); };
  }, []);

  useEffect(() => {
    if (!visible) return;
    setError("");
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setForestPromptOpen(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [visible]);

  if (!visible) return null;
  const a = st.appearance;
  const bg = a.background || {};
  const uploaded = Array.isArray(st.customBackgrounds) ? st.customBackgrounds : [];
  const current = imageUrl(bg);

  const upload = async (f) => {
    if (!f) return;
    setBusy(true); setError("");
    try {
      const data = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(new Error("无法读取图片"));
        r.readAsDataURL(f);
      });
      const res = await fetch("/api/appearance/backgrounds", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data, name: f.name })
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || "上传失败");
      await updateAppearance({ background: { type: "custom", id: out.file, scope: "app" } });
      await loadAppearance();
      setForestPromptOpen(false);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };
  const choose = async (id) => {
    setBusy(true); setError("");
    try {
      await updateAppearance({ background: { type: "custom", id, scope: "app" } });
      setForestPromptOpen(false);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  return createPortal(
    <div className="forest-bg-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setForestPromptOpen(false); }}>
    <div ref={dialog} className="forest-bg-dialog" role="dialog" aria-modal="true" aria-labelledby="forest-bg-title">
      <div className="forest-bg-dialog-inner">
        <h2 id="forest-bg-title">为「林间篝火」添加背景图</h2>
        <p>{current ? "已应用之前的背景图。你可以继续使用，也可以更换。" : "上传一张自己的图片，透过磨砂面板显示出来。图片只保存在本机。"}</p>
        {current && <img className="forest-bg-current" src={current} alt="当前背景图" />}
        <button type="button" className="btn btn-primary forest-bg-upload" autoFocus disabled={busy} onClick={() => file.current?.click()}>
          {busy ? "正在处理…" : "上传背景图"}
        </button>
        <input ref={file} type="file" aria-label="选择林间篝火背景图" accept="image/png,image/jpeg,image/webp,image/gif" hidden
          onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
        <small className="forest-bg-hint">支持 PNG、JPEG、WebP、GIF，最大 15 MB。低分辨率图片会自动柔化。</small>
        {uploaded.length > 1 || (uploaded.length > 0 && !current) ? <>
          <h3>使用已上传的图片</h3>
          <div className="forest-bg-choices">
            {uploaded.map((c, i) => <button type="button" key={c.id} disabled={busy}
              className={bg.type === "custom" && bg.id === c.id ? "active" : ""}
              aria-label={"使用我的图片 " + (i + 1)} onClick={() => choose(c.id)}>
              <img src={"/api/appearance/backgrounds/" + encodeURIComponent(c.id)} alt="" />
            </button>)}
          </div>
        </> : null}
        {error && <div className="ap-error forest-bg-error" role="alert">{error}</div>}
        <div className="forest-bg-actions">
          <button type="button" className="btn" data-forest-close="" disabled={busy} onClick={() => setForestPromptOpen(false)}>{current ? "使用当前背景图" : "暂时跳过"}</button>
        </div>
      </div>
    </div>
    </div>, document.body);
}
