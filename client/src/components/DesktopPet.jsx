import React, { useCallback, useEffect, useRef, useState } from "react";
import PetChat from "./PetChat.jsx";
import PetSprite, { resolveState } from "./PetSprite.jsx";

const SIZES = { small: 120, medium: 140, large: 160 };
const POSE_SRC = (id) => id === "idle" || id === "hood-up" ? "/pet/blubbo-pet.png?v=2" : "/pet/blubbo-pet-" + id + ".png?v=1";

const ACTIONS = [
  { id: "hood-up", label: "戴上帽子" },
  { id: "hood-down", label: "摘下帽子" },
  { id: "shy", label: "捂帽子" },
  { id: "wave", label: "挥手" },
  { id: "jump", label: "开心跳跃" },
  { id: "sleep", label: "睡觉" },
  { id: "tilt", label: "歪头" },
  { id: "heart", label: "比心" }
];

export default function DesktopPet({ settings, bots, primaryBotId, onNewConv, onOpenSettings, onOpenConversation, onConversationChanged, activity = null }) {
  const enabled = settings?.petEnabled !== false;
  const sizeKey = settings?.petSize || "medium";
  const size = Math.max(60, Math.min(320, Number(settings?.petSizePx) || SIZES[sizeKey] || 140));
  const frequency = settings?.petBubbleFrequency || "normal";
  // The pet chat always follows the current primary bot.
  const bot = bots.find((b) => b.id === primaryBotId) || bots[0];

  const [pos, setPos] = useState(() => {
    try { return JSON.parse(localStorage.getItem("blubbo-pet-pos") || "null"); } catch { return null; }
  });
  const [bubble, setBubble] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [chatUsed, setChatUsed] = useState(false);
  const [menu, setMenu] = useState(null);
  const [interactions, setInteractions] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [hoodDown, setHoodDown] = useState(() => {
    try { return localStorage.getItem("blubbo-pet-hood") === "down"; } catch { return false; }
  });
  const [action, setAction] = useState(null);
  const [previous, setPrevious] = useState(null);
  const [floating, setFloating] = useState({});
  const petRef = useRef(null);
  const menuRef = useRef(null);
  const actionTimer = useRef(null);
  const fadeTimer = useRef(null);
  const drag = useRef(null);
  const moved = useRef(false);
  const hoodRef = useRef(hoodDown);
  hoodRef.current = hoodDown;
  const actionRef = useRef(action);
  actionRef.current = action;

  const [spritePet, setSpritePet] = useState(null);
  const [hover, setHover] = useState(false);
  const [dragDir, setDragDir] = useState(null);
  const [doneUntil, setDoneUntil] = useState(0);
  const lastActivity = useRef(null);
  const loadSprite = useCallback(async () => {
    try {
      const data = await (await fetch("/api/pets/selected")).json();
      setSpritePet(data.pet && data.pet.states?.length ? data.pet : null);
    } catch { setSpritePet(null); }
  }, []);
  useEffect(() => {
    loadSprite();
    const onChange = () => loadSprite();
    window.addEventListener("blubbo-pet-changed", onChange);
    window.addEventListener("focus", onChange);
    return () => { window.removeEventListener("blubbo-pet-changed", onChange); window.removeEventListener("focus", onChange); };
  }, [loadSprite]);
  useEffect(() => {
    const prev = lastActivity.current;
    lastActivity.current = activity;
    if (prev && (prev.streaming || prev.petStreaming) && activity && !(activity.streaming || activity.petStreaming) && !activity.error) {
      setDoneUntil(Date.now() + 2600);
      const t = setTimeout(() => setDoneUntil(0), 2700);
      return () => clearTimeout(t);
    }
  }, [activity]);

  const pose = action?.id || (hoodDown ? "hood-down" : "idle");
  const poseRef = useRef(pose);
  poseRef.current = pose;

  const swapPose = (next) => {
    const current = POSE_SRC(poseRef.current);
    if (current !== POSE_SRC(next)) {
      setPrevious({ src: current, key: Date.now() });
      clearTimeout(fadeTimer.current);
      fadeTimer.current = setTimeout(() => setPrevious(null), 260);
    }
  };

  const play = useCallback((id) => {
    clearTimeout(actionTimer.current);
    swapPose(id === "hood-down" ? "hood-down" : id);
    if (id === "hood-down" || id === "hood-up") {
      const down = id === "hood-down";
      setHoodDown(down);
      hoodRef.current = down;
      try { localStorage.setItem("blubbo-pet-hood", down ? "down" : "up"); } catch {}
    }
    const duration = id === "sleep" ? 5000 : id === "hood-up" || id === "hood-down" ? 650 : 3200;
    setAction({ id, key: Date.now() });
    actionTimer.current = setTimeout(() => {
      const idle = hoodRef.current ? "hood-down" : "idle";
      swapPose(idle);
      setAction(null);
    }, duration);
  }, []);

  useEffect(() => {
    if (!enabled || hidden) return;
    for (const a of ACTIONS) { const img = new Image(); img.src = POSE_SRC(a.id); }
  }, [enabled, hidden]);

  useEffect(() => () => { clearTimeout(actionTimer.current); clearTimeout(fadeTimer.current); }, []);

  // Occasional random idle interactions.
  useEffect(() => {
    if (!enabled || hidden) return;
    let timer;
    const schedule = () => {
      timer = setTimeout(() => {
        if (!document.hidden && !actionRef.current && !hoodRef.current && !drag.current) {
          const choices = ["tilt", "wave", "shy", "heart", "jump"];
          play(choices[Math.floor(Math.random() * choices.length)]);
        }
        schedule();
      }, 35000 + Math.random() * 35000);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [enabled, hidden, play]);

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

  // Keep the chat and menu inside the viewport wherever the pet is dragged.
  const place = useCallback(() => {
    const el = petRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    const w = Math.min(320, vw - 16);
    const h = Math.min(400, vh - 16);
    let chat;
    if (r.top >= Math.min(h, 300) + 12) {
      chat = { width: w, left: Math.max(8, Math.min(vw - w - 8, r.right - w)), bottom: vh - r.top + 8, maxHeight: Math.min(h, r.top - 16) };
    } else {
      const leftSide = r.left - w - 8;
      const left = leftSide >= 8 ? leftSide : Math.min(vw - w - 8, r.right + 8);
      chat = { width: w, left: Math.max(8, left), top: Math.max(8, Math.min(vh - h - 8, r.top)), maxHeight: h };
    }
    const mw = interactions ? 246 : 174;
    const mh = menuRef.current?.offsetHeight || 320;
    const menuLeft = Math.max(8, Math.min(vw - mw - 8, r.left + r.width / 2 - mw));
    const menuTop = Math.max(8, Math.min(vh - mh - 8, r.top + 10));
    setFloating({ chat, menu: { left: menuLeft, top: menuTop, width: mw } });
  }, [interactions]);

  useEffect(() => {
    if (!chatOpen && !menu) return;
    place();
    const frame = requestAnimationFrame(place);
    window.addEventListener("resize", place);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("resize", place); };
  }, [chatOpen, menu, interactions, pos, size, place]);

  useEffect(() => {
    if (!menu) return;
    const close = (e) => {
      if (!menuRef.current?.contains(e.target)) { setMenu(null); setInteractions(false); }
    };
    const key = (e) => { if (e.key === "Escape") { setMenu(null); setInteractions(false); } };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", key); };
  }, [menu]);

  let spriteState = "idle";
  if (spritePet) {
    const hoodIdle = hoodDown && spritePet.states.some((st) => st.id === "hood-down") ? "hood-down" : "idle";
    if (dragDir) spriteState = dragDir;
    else if (action) {
      const map = {
        "hood-up": "idle", "hood-down": "hood-down", shy: "shy", wave: "waving", jump: "jumping",
        sleep: "sleep", tilt: "tilt", heart: "heart"
      };
      spriteState = resolveState(spritePet, [map[action.id] || action.id, action.id === "sleep" ? "waiting" : "idle", "idle"]);
    } else if (activity?.approval) spriteState = "waiting";
    else if (activity?.error) spriteState = "failed";
    else if (activity?.toolRunning) spriteState = "running";
    else if (activity?.streaming || activity?.petStreaming) spriteState = "review";
    else if (doneUntil) spriteState = "jumping";
    else if (hover) spriteState = "waving";
    else spriteState = hoodIdle;
    spriteState = resolveState(spritePet, [spriteState, "idle"]);
  }

  if (!enabled || hidden) return null;

  const style = pos
    ? { left: pos.x, top: pos.y, right: "auto", bottom: "auto", width: size }
    : { right: 24, bottom: 42, width: size };

  const closeMenu = () => { setMenu(null); setInteractions(false); };
  const toggleChat = () => {
    setChatUsed(true);
    setChatOpen((v) => !v);
    setBubble("");
    closeMenu();
  };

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
    if (moved.current) {
      const dx = e.clientX - (drag.current.lastX ?? drag.current.x);
      if (Math.abs(dx) > 2) setDragDir(dx < 0 ? "running-left" : "running-right");
      drag.current.lastX = e.clientX;
    }
    const x = Math.max(0, Math.min(window.innerWidth - size, e.clientX - drag.current.dx));
    const y = Math.max(36, Math.min(window.innerHeight - size - 20, e.clientY - drag.current.dy));
    setPos({ x, y });
  };
  const onPointerUp = () => {
    if (drag.current && pos) localStorage.setItem("blubbo-pet-pos", JSON.stringify(pos));
    drag.current = null;
    setDragDir(null);
  };

  return (
    <div ref={petRef} className="desktop-pet" style={style} aria-label="桌宠">
      {chatUsed && bot && (
        <div className="pet-bubble pet-chat-bubble" role="dialog" aria-label="桌宠聊天"
          style={{ ...(floating.chat || { visibility: "hidden" }), display: chatOpen ? "block" : "none" }}>
          <PetChat key={bot.id} bot={bot} visible={chatOpen}
            onClose={() => setChatOpen(false)}
            onOpenFull={(id) => { setChatOpen(false); onOpenConversation?.(id); }}
            onChanged={onConversationChanged} />
        </div>
      )}
      {!chatOpen && bubble && <div className="pet-bubble" role="status">{bubble}</div>}
      {menu && (
        <div ref={menuRef} className="pet-menu pet-menu-fixed" style={floating.menu || {}} role="menu" aria-label="桌宠菜单">
          <button type="button" role="menuitem" aria-expanded={interactions} aria-haspopup="menu"
            className={"pet-menu-interactions" + (interactions ? " active" : "")}
            onClick={() => setInteractions((v) => !v)}>
            <span>互动</span><span aria-hidden="true">{interactions ? "▾" : "▸"}</span>
          </button>
          {interactions && (
            <div className="pet-interactions" role="menu" aria-label="互动">
              {ACTIONS.map((a) => (
                <button type="button" role="menuitem" key={a.id} data-action={a.id}
                  className={((a.id === "hood-down" && hoodDown) || (a.id === "hood-up" && !hoodDown)) ? "selected" : ""}
                  onClick={() => { closeMenu(); play(a.id); }}>
                  <img src={POSE_SRC(a.id)} alt="" draggable={false} />
                  <span>{a.label}</span>
                </button>
              ))}
            </div>
          )}
          <div className="pet-menu-sep" />
          <button onClick={() => { setHidden(true); closeMenu(); }}>隐藏</button>
          <button onClick={() => { closeMenu(); onOpenSettings?.("pet"); }}>大小与桌宠设置</button>
          <button onClick={() => { closeMenu(); onNewConv?.(); }}>新建会话</button>
          <button onClick={() => { closeMenu(); setChatOpen(false); setBubble(""); }}>打开主窗口</button>
        </div>
      )}
      <div className="desktop-pet-stage" key={action?.key || "idle"} data-sprite={spritePet ? spritePet.id : ""}>
        {spritePet && (
          <PetSprite
            pet={spritePet}
            state={spriteState}
            width={size}
            className="desktop-pet-img desktop-pet-sprite"
            role="img"
            aria-label="Blubbo 桌宠"
            onPointerEnter={() => setHover(true)}
            onPointerLeave={() => setHover(false)}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(e) => {
              onPointerUp(e);
              if (e.button === 0 && !moved.current) toggleChat();
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setInteractions(false);
              setMenu({ x: e.clientX, y: e.clientY });
            }}
          />
        )}
        <img
          style={spritePet ? { display: "none" } : undefined}
          className={"desktop-pet-img" + (action ? " pet-action pet-action-" + action.id : "")}
          src={POSE_SRC(pose)}
          data-pose={pose}
          data-hood={hoodDown ? "down" : "up"}
          alt="Blubbo 桌宠"
          draggable={false}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(e) => {
            onPointerUp(e);
            if (e.button === 0 && !moved.current) toggleChat();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setInteractions(false);
            setMenu({ x: e.clientX, y: e.clientY });
          }}
        />
        {previous && <img className="desktop-pet-prev" key={previous.key} src={previous.src} alt="" draggable={false} />}
        {pose === "sleep" && <span className="pet-zzz" aria-hidden="true">z z Z</span>}
      </div>
    </div>
  );
}
