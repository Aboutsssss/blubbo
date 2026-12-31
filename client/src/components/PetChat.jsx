import React, { useCallback, useEffect, useRef, useState } from "react";
import GeneratedFiles from "./GeneratedFiles.jsx";
import ActivityTimeline, { Shimmer, emptyActivity, reduceActivity } from "./ActivityTimeline.jsx";
import { conversationMenu, onConversationDeleted } from "./ConversationActions.jsx";

async function json(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "请求失败");
  return data;
}

export default function PetChat({ bot, visible, onClose, onOpenFull, onChanged }) {
  const [conv, setConv] = useState(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [stream, setStream] = useState(null);
  const [error, setError] = useState("");
  const [approval, setApproval] = useState(null);
  const [tool, setTool] = useState("");
  const [activity, setActivity] = useState(emptyActivity);
  const busyRef = useRef(false);
  const convRef = useRef(null);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const changedRef = useRef(onChanged);
  changedRef.current = onChanged;
  const mounted = useRef(true);
  const deletionVersion = useRef(0);
  const deletedIds = useRef(new Set());

  const load = useCallback(async () => {
    try {
      const version = deletionVersion.current;
      const data = await json("/api/pet/conversation");
      if (!mounted.current || version !== deletionVersion.current) return null;
      if (!busyRef.current) {
        convRef.current = data.conversation;
        setConv(data.conversation);
      }
      return data.conversation;
    } catch (err) {
      if (mounted.current) setError(err.message);
      return null;
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => onConversationDeleted(({ id }) => {
    deletedIds.current.add(id);
    if (convRef.current?.id !== id) return;
    deletionVersion.current++;
    convRef.current = null;
    setConv(null);
    setError("");
    closeRef.current?.();
  }), []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    (async () => {
      const first = !convRef.current;
      await load();
      if (!cancelled) {
        if (first) changedRef.current?.();
        inputRef.current?.focus();
      }
    })();
    const timer = setInterval(() => { if (!busyRef.current) load(); }, 3000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [visible, load]);

  const messages = (conv?.messages || []).filter((m) => (m.role === "user" || m.role === "assistant") && (m.content || m.media?.length)).slice(-20);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, stream, approval, visible, activity.steps.length]);

  const send = async () => {
    const message = draft.trim();
    if (!message || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    window.dispatchEvent(new CustomEvent("blubbo-pet-chat", { detail: { streaming: true } }));
    setError("");
    let id = convRef.current?.id;
    try {
      if (!id) {
        const data = await json("/api/pet/conversation");
        id = data.conversation.id;
        convRef.current = data.conversation;
        setConv(data.conversation);
      }
      setDraft("");
      setConv((c) => ({ ...c, messages: [...(c?.messages || []), { id: "local-" + Date.now(), role: "user", content: message }] }));
      setStream("");
      setActivity(emptyActivity());
      const res = await fetch("/api/conversations/" + id + "/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: message, mode: "chat" })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "发送失败");
      }
      changedRef.current?.();
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const handle = (block) => {
        let event = "message";
        const lines = [];
        for (const line of block.split(/\r?\n/)) {
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) lines.push(line.slice(5).trimStart());
        }
        if (!lines.length) return;
        let data;
        try { data = JSON.parse(lines.join("\n")); } catch { return; }
        if (event === "files_changed") window.dispatchEvent(new Event("blubbo-files-changed"));
        else if (event === "activity") setActivity((prev) => reduceActivity(prev, data));
        else if (event === "delta") { setStream((s) => (s || "") + (data.text || "")); setTool(""); }
        else if (event === "tool_call_start") setTool("正在使用工具：" + (data.name || "工具"));
        else if (event === "tool_call_result") setTool("");
        else if (event === "approval_request") setApproval(data);
        else if (event === "approval_resolved") setApproval(null);
        else if (event === "error") { setError(data.error || "回复失败"); window.dispatchEvent(new CustomEvent("blubbo-pet-error", { detail: { error: true } })); }
      };
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        buffer = buffer.replace(/\r\n/g, "\n");
        let idx;
        while ((idx = buffer.indexOf("\n\n")) >= 0) {
          handle(buffer.slice(0, idx));
          buffer = buffer.slice(idx + 2);
        }
      }
      if (buffer.trim()) handle(buffer);
    } catch (err) {
      setError(err.message || "发送失败");
    } finally {
      try {
        const latest = id ? await json("/api/conversations/" + id) : null;
        if (latest && mounted.current) { convRef.current = latest; setConv(latest); }
      } catch {}
      busyRef.current = false;
      if (mounted.current) {
        setBusy(false);
        setStream(null);
        setApproval(null);
        setTool("");
      }
      changedRef.current?.(id);
      window.dispatchEvent(new CustomEvent("blubbo-pet-chat", { detail: { streaming: false } }));
    }
  };

  const decide = async (decision) => {
    if (!approval) return;
    try {
      await json("/api/approvals/" + approval.id, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision })
      });
      setApproval(null);
    } catch (err) { setError(err.message); }
  };

  const openFull = async () => {
    let id = convRef.current?.id;
    if (!id) {
      const c = await load();
      id = c?.id;
    }
    if (id) onOpenFull?.(id);
  };

  return (
    <div className="pet-chat">
      <div className="pet-chat-head" onContextMenu={conversationMenu(conv)}>
        <div><strong>{bot?.name || "Blubbo"}</strong><span>桌宠对话</span></div>
        <div className="pet-chat-head-actions">
          <button type="button" className="pet-open-full" onClick={openFull}>打开完整对话</button>
          <button type="button" className="pet-close" aria-label="关闭桌宠对话" onClick={onClose}>×</button>
        </div>
      </div>
      <div className="pet-chat-history" onContextMenu={conversationMenu(conv)} ref={listRef} aria-live="polite">
        {!messages.length && stream === null && <div className="pet-chat-empty">{conv ? "和 " + (bot?.name || "Blubbo") + " 说点什么吧。" : "正在加载对话…"}</div>}
        {messages.map((m) => (
          <div key={m.id} className={"pet-msg " + (m.role === "user" ? "from-user" : "from-bot")}>
            {typeof m.content === "string" ? m.content : ""}
            {Array.isArray(m.media) && m.media.filter((x) => x.kind === "image" && x.url).map((x, i) => <img key={i} src={x.url} alt={x.name || "图片"} />)}
            {m.role === "assistant" && <ActivityTimeline message={m} compact />}
            {m.role === "assistant" && <GeneratedFiles message={m} />}
          </div>
        ))}
        {stream !== null && <div className="pet-msg from-bot pet-streaming">
          {stream ? stream : <Shimmer>{activity.status || tool || "正在思考"}</Shimmer>}
          <ActivityTimeline live activity={activity} compact hideStatus={!stream} />
        </div>}
        {approval && (
          <div className="pet-approval">
            <div>{approval.summary || "需要你的批准"}</div>
            <button type="button" onClick={() => decide("allow")}>允许</button>
            <button type="button" onClick={() => decide("deny")}>拒绝</button>
          </div>
        )}
        {error && <div className="pet-chat-error" role="alert">{error}</div>}
      </div>
      <div className="pet-chat-row">
        <input ref={inputRef} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={"给 " + (bot?.name || "Blubbo") + " 发消息…"} aria-label="桌宠对话"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); send(); }
          }} />
        <button type="button" onClick={send} disabled={busy || !draft.trim()}>发送</button>
      </div>
    </div>
  );
}
