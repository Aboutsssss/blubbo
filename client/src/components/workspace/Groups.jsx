import React, { useEffect, useRef, useState } from "react";
import { marked } from "marked";
import { Plus, Send, Square, Pencil, Trash2 } from "lucide-react";
import BotAvatar from "../BotAvatar.jsx";
import GeneratedFiles from "../GeneratedFiles.jsx";
import ActivityTimeline, { Shimmer, emptyActivity, reduceActivity } from "../ActivityTimeline.jsx";
import { conversationMenu, requestDeleteConversation, onConversationDeleted, archiveConversation, ARCHIVED_EVENT } from "../ConversationActions.jsx";
import { req, useResource, Header, Empty, ErrorBox } from "./common.jsx";

export default function GroupsPage({ bots, initialGroupId, onChanged, onActiveGroupChange }) {
  const r = useResource("/groups", [], 0);
  const [selected, setSelected] = useState(initialGroupId || null);
  const [form, setForm] = useState(null);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [live, setLive] = useState(null);
  const [failures, setFailures] = useState([]);
  const [groupApproval, setGroupApproval] = useState(null);
  const abort = useRef(null);
  const end = useRef(null);
  const group = r.data.find((g) => g.id === selected) || null;
  const selectedGroupRef = useRef(selected);
  selectedGroupRef.current = selected;
  const reloadGroups = r.reload;
  const setGroups = r.setData;
  useEffect(() => {
    const onArchived = ({ detail }) => {
      reloadGroups();
      if (detail?.id === selected) setSelected(null);
    };
    window.addEventListener(ARCHIVED_EVENT, onArchived);
    return () => window.removeEventListener(ARCHIVED_EVENT, onArchived);
  }, [selected, reloadGroups]);
  useEffect(() => onConversationDeleted(({ id }) => {
    if (selectedGroupRef.current === id) {
      setSelected(null);
      setError("");
    }
    setGroups((prev) => prev.filter((item) => item.id !== id));
    reloadGroups();
  }), [reloadGroups, setGroups]);

  useEffect(() => {
    if (!selected && r.data.length) setSelected(r.data.find((g) => g.id === initialGroupId)?.id || r.data[0].id);
  }, [r.data, selected, initialGroupId]);

  useEffect(() => {
    onActiveGroupChange?.(group ? { id: group.id, title: group.title, participantBotIds: group.participantBotIds || [] } : null);
  }, [group?.id, group?.title, group?.participantBotIds?.join(","), onActiveGroupChange]);

  useEffect(() => {
    if (!group?.running || live) return;
    const t = setInterval(r.reload, 1500);
    return () => clearInterval(t);
  }, [group?.running, live, r.reload]);

  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [group?.messages?.length, live?.text, live?.activity?.steps?.length, selected]);

  useEffect(() => () => abort.current?.abort(), []);

  async function saveForm(e) {
    e.preventDefault();
    try {
      setError("");
      if (form.id) await req("/groups/" + form.id, "PUT", form);
      else {
        const g = await req("/groups", "POST", form);
        setSelected(g.id);
      }
      setForm(null);
      await r.reload();
    } catch (err) { setError(err.message); }
  }

  async function send(e) {
    e?.preventDefault();
    if (!group || !input.trim() || live || group.running) return;
    const content = input.trim();
    const id = group.id;
    setInput(""); setError(""); setFailures([]); setGroupApproval(null);
    const controller = new AbortController();
    abort.current = controller;
    setLive({ groupId: id, botId: null, text: "", tools: [] });
    let ended = false;
    try {
      const res = await fetch("/api/groups/" + id + "/messages", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }), signal: controller.signal
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "发送失败");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "", event = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 1);
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) {
            const data = JSON.parse(line.slice(5));
            if (event === "user_message" || event === "bot_message") {
              r.setData((prev) => prev.map((g) => g.id === id && !g.messages.some((m) => m.id === data.message.id)
                ? { ...g, messages: [...g.messages, data.message] } : g));
              if (event === "bot_message") setLive({ groupId:id, botId:null, text:"", tools:[] });
            } else if (event === "bot_start") {
              setLive({ groupId:id, botId:data.botId, text:"", tools:[] });
            } else if (event === "delta") {
              setLive((p) => ({ ...p, text:(p?.text || "") + data.text }));
            } else if (event === "files_changed") {
              window.dispatchEvent(new Event("blubbo-files-changed"));
            } else if (event === "activity") {
              setLive((p) => ({ ...p, activity: reduceActivity(p?.activity || emptyActivity(), data) }));
            } else if (event === "tool_call_start") {
              setLive((p) => ({ ...p, tools:[...(p?.tools || []), data] }));
            } else if (event === "tool_call_result") {
              setLive((p) => ({ ...p, tools:(p?.tools || []).map((t)=>t.id===data.id ? data : t) }));
            } else if (event === "approval_request") {
              setGroupApproval({ ...data, groupId: id });
            } else if (event === "approval_resolved") {
              setGroupApproval(null);
            } else if (event === "error" || event === "bot_error") {
              setError((p) => [p, data.error].filter(Boolean).join("\n"));
              if (event === "error") setFailures((prev) => [...prev, { groupId: id, error: data.error }]);
            } else if (event === "group_done") ended = true;
          }
        }
      }
      if (!ended && !controller.signal.aborted) setError("群聊连接已中断，请检查日志。");
    } catch (err) {
      if (err.name !== "AbortError") setError(err.message);
    } finally {
      setLive(null);
      abort.current = null;
      await r.reload();
      onChanged?.();
    }
  }

  async function decideGroupApproval(decision) {
    if (!groupApproval?.id) return;
    try {
      await req("/approvals/" + groupApproval.id, "POST", { decision });
      setGroupApproval(null);
    } catch (err) { setError(err.message); }
  }

  async function stop() {
    if (!group) return;
    try { await req("/groups/" + group.id + "/stop", "POST"); }
    catch (err) { setError(err.message); }
  }

  async function remove() {
    if (!group) return;
    await requestDeleteConversation({ ...group, isGroup: true });
  }

  const running = Boolean(live || group?.running);
  return <div className="ws-groups">
    <Header title={<>群聊 <span className="badge">Beta</span></>} description="让多个智能体在同一对话中依次回复，后发言的智能体可以看到之前的消息。">
      <button className="btn btn-primary" disabled={running} onClick={() => setForm({ title:"", participantBotIds:bots.slice(0,2).map(b=>b.id) })}><Plus size={15}/>新建群聊</button>
    </Header>
    <ErrorBox>{error || r.error}</ErrorBox>
    {form && <form className="card ws-form" onSubmit={saveForm}>
      <strong>{form.id ? "编辑群聊" : "新建群聊"}</strong>
      <input className="text-input" aria-label="群聊名称" placeholder="群聊名称" value={form.title} onChange={(e)=>setForm({...form,title:e.target.value})} required autoFocus/>
      <div className="ws-muted">选择 2–8 个智能体，按勾选顺序回复。</div>
      <div className="checkbox-row">{bots.map(b=>{
        const checked=form.participantBotIds.includes(b.id);
        return <label key={b.id} className={"checkbox-pill "+(checked?"checked":"")}>
          <input type="checkbox" checked={checked} onChange={()=>setForm({...form,participantBotIds:checked?form.participantBotIds.filter(id=>id!==b.id):[...form.participantBotIds,b.id]})}/>
          <BotAvatar bot={b} size={22}/>{b.name}
        </label>;
      })}</div>
      <div className="ws-actions end"><button type="button" className="btn" onClick={()=>setForm(null)}>取消</button><button className="btn btn-primary" disabled={form.participantBotIds.length<2||form.participantBotIds.length>8}>保存群聊</button></div>
    </form>}
    <div className="group-layout">
      <div className="group-list">
        {!r.data.length && <div className="ws-muted" style={{padding:12}}>暂无群聊</div>}
        {r.data.map(g=><div key={g.id} className={"group-list-item group-list-row "+(selected===g.id?"active":"")} onContextMenu={conversationMenu({ ...g, isGroup: true })} onClick={()=>{setSelected(g.id);setError("");}}>
          <strong>{g.title}</strong><span className="ws-muted">{g.participantBotIds.length} 个智能体 · {g.messages.length} 条消息</span>
          <button type="button" className="icon-btn group-archive" title="归档" aria-label={"归档群聊 " + g.title} onClick={(e)=>{e.stopPropagation(); archiveConversation({ ...g, isGroup: true }).catch(err=>setError(err.message));}}>归档</button>
        </div>)}
      </div>
      <div className="group-chat card">
        {!group ? <Empty>创建一个群聊，邀请多个智能体一起讨论。</Empty> : <>
          <div className="group-chat-header" onContextMenu={conversationMenu({ ...group, isGroup: true })}>
            <div><strong>{group.title}</strong><div className="ws-actions ws-mt">{group.participantBotIds.map(id=>{
              const b=bots.find(x=>x.id===id);
              return b?<span className="ws-check" key={id}><BotAvatar bot={b} size={20}/><span className="ws-muted">{b.name}</span></span>:null;
            })}</div></div>
            <div className="ws-actions">
              <button className="icon-btn" title="编辑群聊" disabled={running} onClick={()=>setForm({id:group.id,title:group.title,participantBotIds:[...group.participantBotIds]})}><Pencil size={15}/></button>
              <button className="icon-btn danger" title="删除群聊" disabled={running} onClick={remove}><Trash2 size={15}/></button>
            </div>
          </div>
          <div className="group-messages">
            {!group.messages.length && <Empty>发送消息，开始群聊讨论。</Empty>}
            {group.messages.map(m=>{
              const b=bots.find(x=>x.id===m.botId);
              return <div key={m.id} className={"group-message "+m.role}>
                {m.role==="assistant" && <BotAvatar bot={b || {id:m.botId}} size={30}/>}
                <div className="group-message-content">
                  <div className="ws-muted">{m.role==="user"?"我":(b?.name || m.botName || "智能体")}</div>
                  {m.error ? <div className="msg-bubble group-bot-error" role="alert">回复失败：{m.error}</div> : m.role==="user"?<div className="msg-bubble ws-pre">{m.content}</div>:<div className="msg-bubble markdown-body" dangerouslySetInnerHTML={{__html:marked.parse(m.content||"")}}/>}
                  {m.role==="assistant" && <ActivityTimeline message={m}/>}
                  {m.role==="assistant" && <GeneratedFiles message={m}/>}
                </div>
              </div>;
            })}
            {live && live.groupId===group.id && <div className="group-message assistant">
              {live.botId && <BotAvatar bot={bots.find(b=>b.id===live.botId)} size={30}/>}
              <div className="group-message-content"><div className="ws-muted">{bots.find(b=>b.id===live.botId)?.name || "正在处理…"}</div>{live.text && <div className="msg-bubble ws-pre">{live.text}</div>}<ActivityTimeline live activity={live.activity}/><GeneratedFiles activity={live.activity}/></div>
            </div>}
            {groupApproval && groupApproval.groupId === group.id && <div className="group-approval" role="alertdialog" aria-label="群聊操作确认">
              <div>{groupApproval.summary || "需要你的批准"}</div>
              <div className="ws-actions">
                <button type="button" className="btn btn-sm btn-primary" onClick={() => decideGroupApproval("allow")}>允许</button>
                <button type="button" className="btn btn-sm" onClick={() => decideGroupApproval("deny")}>拒绝</button>
              </div>
            </div>}
            {failures.filter((f) => f.groupId === group.id).map((f, i) => <div key={i} className="group-bot-error msg-bubble" role="alert">回复失败：{f.error}</div>)}
            <div ref={end}/>
          </div>
          <form className="composer-box group-composer" onSubmit={send}>
            <div className="composer-line">
              <textarea className="composer-textarea" aria-label="群聊消息" rows={1} placeholder="发送消息…" value={input} onChange={e=>setInput(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();send();}}}/>
              {running?<button type="button" className="round-send" title="停止群聊" onClick={stop}><Square size={13}/></button>:<button className="round-send" title="发送群聊消息" disabled={!input.trim()}><Send size={15}/></button>}
            </div>
          </form>
        </>}
      </div>
    </div>
  </div>;
}
