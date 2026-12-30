import React, { useEffect, useRef, useState } from "react";

const SIZES = { small: 120, medium: 140, large: 160 };

export default function DesktopPet({ settings, bots, primaryBotId, onNewConv, onOpenSettings }) {
  const enabled = settings?.petEnabled !== false;
  const sizeKey = settings?.petSize || "medium";
  const size = SIZES[sizeKey] || 140;
  const frequency = settings?.petBubbleFrequency || "normal";
  const botId = settings?.petBotId || primaryBotId;
  const bot = bots.find((b) => b.id === botId) || bots[0];

  const [pos, setPos] = useState(() => {
    try { return JSON.parse(localStorage.getItem("blubbo-pet-pos") || "null"); } catch { return null; }
  });
  const [bubble, setBubble] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(null);
  const [hidden, setHidden] = useState(false);
  const drag = useRef(null);
  const moved = useRef(false);

  useEffect(() => {
    if (!enabled || hidden || frequency === "off") return;
    const interval = frequency === "often" ? 25000 : frequency === "rare" ? 120000 : 55000;
    let cancelled = false;
    const speak = async () => {
      const greetings = ["你好呀，我在这里陪你。", "要不要新建一个会话？", "今天也一起把事情做好吧。"];
      let text = greetings[Math.floor(Math.random() * greetings.length)];
      try {
        const hints = await (await fetch("/api/pet/hints")).json();
        if (hints.upcoming?.length && Math.random() > 0.4) {
          const t = hints.upcoming[0];
          text = "提醒：自动化「" + t.title + "」" + (t.when ? "将在 " + new Date(t.when).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "还在待办里");
        }
      } catch {}
      if (!cancelled && !chatOpen) {
        setBubble(text);
        setTimeout(() => { if (!cancelled) setBubble(""); }, 6000);
      }
    };
    const timer = setInterval(speak, interval);
    const first = setTimeout(speak, 4000);
    return () => { cancelled = true; clearInterval(timer); clearTimeout(first); };
  }, [enabled, hidden, frequency, chatOpen]);

  if (!enabled || hidden) return null;

  const style = pos
    ? { left: pos.x, top: pos.y, right: "auto", bottom: "auto", width: size }
    : { right: 24, bottom: 42, width: size };

  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    drag.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top, x: e.clientX, y: e.clientY };
    moved.current = false;
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e) => {
    if (!drag.current) return;
    if (Math.hypot(e.clientX - drag.current.x, e.clientY - drag.current.y) > 4) moved.current = true;
    const x = Math.max(0, Math.min(window.innerWidth - size, e.clientX - drag.current.dx));
    const y = Math.max(36, Math.min(window.innerHeight - size - 20, e.clientY - drag.current.dy));
    setPos({ x, y });
  };
  const onPointerUp = () => {
    if (drag.current && pos) localStorage.setItem("blubbo-pet-pos", JSON.stringify(pos));
    drag.current = null;
  };

  const send = async () => {
    const message = draft.trim();
    if (!message || busy) return;
    setBusy(true);
    setReply("");
    try {
      const res = await fetch("/api/pet/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, botId: bot?.id })
      });
      const data = await res.json();
      setReply(res.ok ? data.reply : (data.error || "回复失败"));
    } catch (err) {
      setReply(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="desktop-pet" style={style} aria-label="桌宠">
      {(bubble || chatOpen) && (
        <div className="pet-bubble" role="status">
          {chatOpen ? (
            <div className="pet-chat">
              <strong>{bot?.name || "Blubbo"}</strong>
              <div className="pet-reply">{busy ? "正在想…" : (reply || "和我说点什么吧。")}</div>
              <div className="pet-chat-row">
                <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="和桌宠说一句…" aria-label="桌宠对话"
                  onKeyDown={(e) => { if (e.key === "Enter") send(); }} />
                <button type="button" onClick={send} disabled={busy}>发送</button>
              </div>
            </div>
          ) : bubble}
        </div>
      )}
      {menu && (
        <div className="pet-menu" style={{ left: menu.x, top: menu.y }} role="menu">
          <button onClick={() => { setHidden(true); setMenu(null); }}>隐藏</button>
          <button onClick={() => { setMenu(null); onOpenSettings?.("pet"); }}>大小与桌宠设置</button>
          <button onClick={() => { setMenu(null); onNewConv?.(); }}>新建会话</button>
          <button onClick={() => { setMenu(null); setChatOpen(false); setBubble(""); }}>打开主窗口</button>
        </div>
      )}
      <img
        className="desktop-pet-img"
        src="/pet/blubbo-pet.png?v=2"
        alt="Blubbo 桌宠"
        draggable={false}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => {
          onPointerUp(e);
          if (!moved.current) { setChatOpen((v) => !v); setBubble(""); }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: 0, y: -8 });
        }}
      />
    </div>
  );
}
