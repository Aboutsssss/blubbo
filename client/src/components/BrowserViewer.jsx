import { canDismiss } from "../layers.js";
import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, RotateCw, X } from "lucide-react";

async function request(url, method = "GET", body) {
  const res = await fetch("/api" + url, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "操作失败");
  return data;
}

export default function BrowserViewer({ bot, onClose }) {
  const [status, setStatus] = useState(null);
  const [frame, setFrame] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const imgRef = useRef(null);
  const typing = useRef("");

  useEffect(() => {
    if (!bot?.id) return;
    const es = new EventSource("/api/bots/" + bot.id + "/browser/stream");
    es.addEventListener("frame", (e) => {
      try {
        const data = JSON.parse(e.data);
        if (data.data) setFrame("data:image/jpeg;base64," + data.data);
      } catch {}
    });
    es.addEventListener("status", (e) => {
      try {
        const data = JSON.parse(e.data);
        setStatus(data);
        if (data.url) setUrl(data.url);
        if (!data.running) setFrame("");
      } catch {}
    });
    es.onerror = () => {};
    const poll = setInterval(() => {
      request("/bots/" + bot.id + "/browser").then((s) => {
        setStatus(s);
        if (s.url) setUrl((prev) => document.activeElement?.getAttribute("aria-label") === "浏览器地址" ? prev : s.url);
      }).catch(() => {});
    }, 2000);
    return () => { es.close(); clearInterval(poll); };
  }, [bot?.id]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && canDismiss(".browser-viewer-backdrop")) onClose?.(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const act = async (body) => {
    setError("");
    setBusy(true);
    try {
      const next = await request("/bots/" + bot.id + "/browser/input", "POST", body);
      setStatus(next);
      if (next.url) setUrl(next.url);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const open = async (target) => {
    setError("");
    setBusy(true);
    try {
      const next = await request("/bots/" + bot.id + "/browser/open", "POST", { url: target || url || "https://example.com" });
      setStatus(next);
      if (next.url) setUrl(next.url);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const point = (e) => {
    const img = imgRef.current;
    if (!img) return null;
    const r = img.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  const user = status?.userControl === true;
  const running = status?.running === true;

  return (
    <div className="browser-viewer-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className="browser-viewer" role="dialog" aria-modal="true" aria-label="本地浏览器">
        <div className="browser-viewer-bar">
          <button type="button" className="icon-btn" title="后退" aria-label="后退" disabled={!running || busy} onClick={() => act({ action: "back" })}><ArrowLeft size={16} /></button>
          <button type="button" className="icon-btn" title="前进" aria-label="前进" disabled={!running || busy} onClick={() => act({ action: "forward" })}><ArrowRight size={16} /></button>
          <button type="button" className="icon-btn" title="刷新" aria-label="刷新" disabled={!running || busy} onClick={() => act({ action: "reload" })}><RotateCw size={16} /></button>
          <form className="browser-viewer-url" onSubmit={(e) => { e.preventDefault(); if (running) act({ action: "goto", url }); else open(url); }}>
            <input aria-label="浏览器地址" value={url} placeholder="输入网址" onChange={(e) => setUrl(e.target.value)} />
            <button type="submit" className="btn btn-sm">前往</button>
          </form>
          <button type="button" className="btn btn-sm" onClick={() => act({ action: "control", user: !user })}>
            {user ? "交给 Bot" : "接管"}
          </button>
          <button type="button" className="btn btn-sm" disabled={!running} onClick={async () => {
            await request("/bots/" + bot.id + "/browser/close", "POST");
            setStatus(await request("/bots/" + bot.id + "/browser"));
            setFrame("");
          }}>关闭浏览器</button>
          <button type="button" className="icon-btn" aria-label="关闭浏览器窗口" title="关闭" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="browser-viewer-stage" tabIndex={0}
          onKeyDown={(e) => {
            if (!user || !running) return;
            if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
              e.preventDefault();
              act({ action: "type", text: e.key });
            } else if (["Enter", "Backspace", "Tab", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Delete"].includes(e.key)) {
              e.preventDefault();
              act({ action: "key", key: e.key });
            }
          }}>
          {frame ? (
            <img ref={imgRef} src={frame} alt={status?.title || "浏览器画面"} draggable={false}
              onClick={(e) => {
                const p = point(e);
                if (!p || !running) return;
                if (!user) { setError("请先点击“接管”，再操作页面"); return; }
                act({ action: "click", ...p });
                e.currentTarget.parentElement?.focus();
              }}
              onWheel={(e) => {
                if (!user || !running) return;
                act({ action: "scroll", dx: e.deltaX, dy: e.deltaY });
              }} />
          ) : (
            <div className="browser-viewer-empty">
              <img src="/icons/seal-64.png" alt="" />
              <strong>{bot.browserEnabled ? "未打开" : "未启用"}</strong>
              <span>{bot.browserEnabled ? "打开后可以在这里查看和操作页面。" : "请先在 Bot 面板打开“允许使用本地浏览器”。"}</span>
              {bot.browserEnabled && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => open(url)}>打开浏览器</button>}
            </div>
          )}
        </div>
        <div className="browser-viewer-foot">
          <span>{status?.status || ""}{status?.title ? " · " + status.title : ""}</span>
          <span>{user ? "你正在操作这个页面" : "Bot 正在操作，点击“接管”后你可以操作"}</span>
          {error && <span className="browser-viewer-error" role="alert">{error}</span>}
        </div>
      </div>
    </div>
  );
}
