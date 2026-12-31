import React, { useCallback, useEffect, useRef, useState } from "react";
import { FoldVertical, Settings } from "lucide-react";
import FloatingLayer from "./FloatingLayer.jsx";

export async function contextApi(url, method = "GET", body) {
  const r = await fetch("/api" + url, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "请求失败");
  return d;
}
const fmt = (n) => n >= 1000000 ? (n / 1000000).toFixed(n % 1000000 ? 1 : 0) + "M" :
  n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + "k" : String(n || 0);

export default function ContextMeter({ conversation, modelId, streaming, onToast, onOpenSettings }) {
  const [ctx, setCtx] = useState(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const anchor = useRef(null);
  const id = conversation?.id;
  const count = conversation?.messages?.length || 0;

  const load = useCallback(async () => {
    if (!id) { setCtx(null); return; }
    try {
      const q = modelId ? "?modelId=" + encodeURIComponent(modelId) : "";
      setCtx({ ...(await contextApi("/conversations/" + encodeURIComponent(id) + "/context" + q)), conversationId: id });
    } catch (e) { setError(e.message); }
  }, [id, modelId]);

  useEffect(() => { load(); }, [load, count, streaming]);
  useEffect(() => { setOpen(false); setError(""); }, [id]);
  useEffect(() => {
    if (!streaming) return;
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, [streaming, load]);

  const compact = useCallback(async (instructions = "") => {
    if (!id) { onToast?.("当前还没有可压缩的对话"); return; }
    if (streaming) { onToast?.("请等待当前回复完成后再压缩上下文"); return; }
    setBusy(true); setError("");
    try {
      const d = await contextApi("/conversations/" + encodeURIComponent(id) + "/compact", "POST", { modelId, instructions });
      setCtx({ ...d, conversationId: id });
      onToast?.("上下文已压缩：" + fmt(d.beforeTokens) + " → " + fmt(d.used) + " tokens");
    } catch (e) {
      setError(e.message);
      onToast?.("压缩失败：" + e.message, "error");
    } finally { setBusy(false); }
  }, [id, modelId, streaming, onToast]);

  useEffect(() => {
    const refresh = () => load();
    const command = (e) => { if (e.detail?.conversationId === id) compact(e.detail.instructions || ""); };
    window.addEventListener("blubbo-context-changed", refresh);
    window.addEventListener("blubbo-compact", command);
    return () => {
      window.removeEventListener("blubbo-context-changed", refresh);
      window.removeEventListener("blubbo-compact", command);
    };
  }, [load, compact, id]);

  useEffect(() => {
    if (!open) return;
    load();
    const close = (e) => {
      if (e.type === "keydown" && e.key !== "Escape") return;
      if (e.type === "pointerdown" && (anchor.current?.contains(e.target) || e.target.closest?.(".context-popover"))) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open, load]);

  if (!id || !ctx || ctx.conversationId !== id) return null;
  const percent = ctx.percent || 0;
  const level = percent >= ctx.settings.threshold ? " high" : percent >= ctx.settings.threshold * .75 ? " medium" : "";
  return <div className="composer-pop-wrap context-meter-wrap" ref={anchor}>
    <button type="button" className={"composer-pill context-meter" + level} aria-label="上下文用量"
      aria-expanded={open} title={"上下文用量（估算）：" + ctx.used.toLocaleString() + " / " + ctx.limit.toLocaleString() + " tokens"}
      onClick={() => setOpen((v) => !v)}>
      <span className="context-ring" style={{ "--context-percent": percent + "%" }} aria-hidden="true" />
      <span>{busy ? "压缩中…" : (percent > 0 && percent < 1 ? "<1" : Math.round(percent)) + "%"}</span>
    </button>
    {open && <FloatingLayer anchorRef={anchor} open={open} placement="top-end" className="composer-popover context-popover" role="dialog" ariaLabel="上下文用量">
      <div className="context-pop-head"><strong>上下文用量</strong>
        <button type="button" className="icon-btn" aria-label="上下文设置" title="上下文设置" onClick={() => { setOpen(false); onOpenSettings?.("context"); }}><Settings size={15} /></button>
      </div>
      <div className="context-bar" role="progressbar" aria-label="上下文用量" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><span className={level.trim()} style={{ width: percent + "%" }} /></div>
      <div className="context-pop-stats"><strong>{ctx.used.toLocaleString()} / {ctx.limit.toLocaleString()}</strong><span>tokens（估算）</span></div>
      <p className="context-muted">消息 {fmt(ctx.messageTokens)} · 系统提示与工具 {fmt(ctx.overhead)}{ctx.modelName ? " · " + ctx.modelName : ""}</p>
      <p className="context-muted">{ctx.settings.autoCompact ? "达到 " + ctx.settings.threshold + "% 时自动压缩较早的对话。" : "自动压缩已关闭。"} 原始聊天记录会保留。</p>
      {ctx.summary && <details className="context-summary"><summary>已压缩 {ctx.compactedMessages} 条消息 · 查看摘要</summary><div>{ctx.summary}</div></details>}
      {error && <p className="context-error" role="alert">{error}</p>}
      <button type="button" className="btn btn-primary context-compact" disabled={busy || streaming || !ctx.canCompact} onClick={() => compact("")}>
        <FoldVertical size={15} />{busy ? "正在压缩…" : "立即压缩上下文"}
      </button>
    </FloatingLayer>}
  </div>;
}

export function ContextSettings() {
  const [value, setValue] = useState(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { contextApi("/context/settings").then(setValue).catch((e) => setError(e.message)); }, []);
  const change = (patch) => { setValue((v) => ({ ...v, ...patch })); setMessage(""); };
  async function save() {
    setBusy(true); setError(""); setMessage("");
    try {
      setValue(await contextApi("/context/settings", "PUT", value));
      setMessage("已保存");
      window.dispatchEvent(new Event("blubbo-context-changed"));
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <section className="settings-group-card review-settings">
    <h3>上下文压缩</h3>
    <div className="settings-group-body">
      <p className="review-muted">长对话接近模型上限时，Blubbo 会把较早的消息总结为摘要。原始聊天记录仍会保留。也可以在聊天中输入 /compact 手动压缩。较早消息中的附件只发送简短摘要，模型需要时可以重新读取。</p>
      {value && <>
        <label className="review-check"><input type="checkbox" checked={value.autoCompact} onChange={(e) => change({ autoCompact: e.target.checked })} />自动压缩上下文</label>
        <label className="review-field">自动压缩阈值（{value.threshold}%）
          <input type="range" aria-label="自动压缩阈值" min={30} max={95} step={5} value={value.threshold} onChange={(e) => change({ threshold: Number(e.target.value) })} />
        </label>
        <label className="review-field">默认上下文长度（tokens）
          <input type="number" aria-label="默认上下文长度" min={0} max={10000000} step={1024} value={value.contextWindow} onChange={(e) => change({ contextWindow: Number(e.target.value) })} />
          <span className="review-muted">填 0 表示根据模型名称自动判断；无法识别的模型按 128,000 tokens 计算。设置后会覆盖自动判断，单个模型明确配置的上下文长度仍然优先。</span>
        </label>
        <label className="review-field">自动压缩时尽量保留的近期消息数量
          <input type="number" aria-label="保留的近期消息数量" min={0} max={20} value={value.keepRecentMessages} onChange={(e) => change({ keepRecentMessages: Number(e.target.value) })} />
        </label>
        <div className="review-actions"><button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "正在保存…" : "保存"}</button>{message && <span className="review-muted" role="status">{message}</span>}</div>
      </>}
      {error && <div className="review-error" role="alert">{error}</div>}
    </div>
  </section>;
}
