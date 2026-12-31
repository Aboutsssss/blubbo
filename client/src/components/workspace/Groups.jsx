import React, { useEffect, useRef, useState } from "react";
import { marked } from "marked";
import { Plus, Send, Square, Pencil, Trash2, Crown, ChevronDown, ChevronRight, Layers } from "lucide-react";
import BotAvatar from "../BotAvatar.jsx";
import GeneratedFiles from "../GeneratedFiles.jsx";
import ActivityTimeline, { emptyActivity, reduceActivity } from "../ActivityTimeline.jsx";
import { conversationMenu, requestDeleteConversation, onConversationDeleted, archiveConversation, ARCHIVED_EVENT } from "../ConversationActions.jsx";
import { req, useResource, Header, Empty, ErrorBox } from "./common.jsx";

const STATUS_LABEL = { queued: "排队", running: "进行中", done: "完成", failed: "失败" };

function HiveBoard({ tasks = [], bots = [], live = false }) {
  const [openMap, setOpenMap] = useState({});
  if (!Array.isArray(tasks) || tasks.length === 0) return null;
  const doneCount = tasks.filter((t) => t.status === "done").length;
  return (
    <div className="hive-board" data-testid="hive-board">
      <div className="hive-board-head">
        <span><Layers size={14} style={{ verticalAlign: -2, marginRight: 5 }} />蜂巢工蜂任务看板（{doneCount}/{tasks.length} 完成）</span>
        {live && <span className="ws-muted">实时协作中…</span>}
      </div>
      <div className="hive-tasks-grid">
        {tasks.map((t) => {
          const b = bots.find((x) => x.id === t.botId);
          const expanded = Boolean(openMap[t.id]);
          return (
            <div key={t.id} className="hive-task-card" data-testid={"hive-task-" + t.id}>
              <div className="hive-task-head" onClick={() => setOpenMap((m) => ({ ...m, [t.id]: !m[t.id] }))}>
                <span className="hive-task-bot">
                  {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  <BotAvatar bot={b || { id: t.botId, name: t.botName }} size={18} />
                  {b?.name || t.botName || "工蜂"}
                </span>
                <span className={"hive-status " + (t.status || "queued")}>{STATUS_LABEL[t.status] || t.status}</span>
              </div>
              <div className="hive-task-desc">{t.task}</div>
              {expanded && (
                <div className="hive-task-output">
                  {t.error ? <div className="group-bot-error">失败：{t.error}</div> : null}
                  {t.output ? <div className="markdown-body" dangerouslySetInnerHTML={{ __html: marked.parse(t.output) }} /> : <span className="ws-muted">{t.status === "running" ? "正在执行…" : "暂无输出"}</span>}
                  {t.activity && <ActivityTimeline live={t.status === "running"} activity={t.activity} />}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function GroupsPage({ bots, initialGroupId, onChanged, onActiveGroupChange }) {
  const r = useResource("/groups", [], 0);
  const [selected, setSelected] = useState(initialGroupId || null);
  const [form, setForm] = useState(null);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [live, setLive] = useState(null);
  const [liveBoard, setLiveBoard] = useState([]);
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

  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [group?.messages?.length, live?.text, live?.activity?.steps?.length, liveBoard.length, selected]);
  useEffect(() => () => abort.current?.abort(), []);

  async function saveForm(e) {
    e.preventDefault();
    try {
      setError("");
      const payload = {
        ...form,
        queenBotId: form.queenBotId && form.participantBotIds.includes(form.queenBotId) ? form.queenBotId : form.participantBotIds[0]
      };
      if (form.id) await req("/groups/" + form.id, "PUT", payload);
      else {
        const g = await req("/groups", "POST", payload);
        setSelected(g.id);
      }
      setForm(null);
      await r.reload();
    } catch (err) { setError(err.message); }
  }

  async function patchHiveSetting(patch) {
    if (!group || running) return;
    try {
      await req("/groups/" + group.id, "PUT", patch);
      await r.reload();
    } catch (err) { setError(err.message); }
  }

  async function send(e) {
    e?.preventDefault();
    if (!group || !input.trim() || live || group.running) return;
    const content = input.trim();
    const id = group.id;
    setInput(""); setError(""); setFailures([]); setGroupApproval(null); setLiveBoard([]);
    const controller = new AbortController();
    abort.current = controller;
    setLive({ groupId: id, botId: null, text: "", tools: [], isQueen: false });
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
              if (event === "bot_message") setLive({ groupId: id, botId: null, text: "", tools: [] });
            } else if (event === "bot_start") {
              setLive({ groupId: id, botId: data.botId, text: "", tools: [], isQueen: Boolean(data.isQueen || data.role === "queen") });
            } else if (event === "hive_board") {
              setLiveBoard(Array.isArray(data.tasks) ? data.tasks : []);
            } else if (event === "hive_worker_delta") {
              setLiveBoard((prev) => prev.map((t) => t.id === data.taskId ? { ...t, output: (t.output || "") + (data.text || "") } : t));
            } else if (event === "hive_worker_activity") {
              setLiveBoard((prev) => prev.map((t) => t.id === data.taskId ? { ...t, activity: reduceActivity(t.activity || emptyActivity(), data.event || data.activity) } : t));
            } else if (event === "delta") {
              setLive((p) => ({ ...p, text: (p?.text || "") + data.text }));
            } else if (event === "files_changed") {
              window.dispatchEvent(new Event("blubbo-files-changed"));
            } else if (event === "activity") {
              setLive((p) => ({ ...p, activity: reduceActivity(p?.activity || emptyActivity(), data) }));
            } else if (event === "tool_call_start") {
              setLive((p) => ({ ...p, tools: [...(p?.tools || []), data] }));
            } else if (event === "tool_call_result") {
              setLive((p) => ({ ...p, tools: (p?.tools || []).map((t) => t.id === data.id ? data : t) }));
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
      if (!ended && !controller.signal.aborted) setError("蜂巢连接已中断，请检查日志。");
    } catch (err) {
      if (err.name !== "AbortError") setError(err.message);
    } finally {
      setLive(null);
      setLiveBoard([]);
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
  const queenId = group?.queenBotId || group?.participantBotIds?.[0];
  const hiveMode = group?.hiveMode || "hive";

  return <div className="ws-groups" data-testid="hive-page">
    <Header title={<>蜂巢 <span className="badge">Hive</span></>} description="母体智能体负责规划与并行派发子任务给工蜂，汇总最终答复；支持 @ 指定工蜂或切换为传统讨论模式。">
      <button className="btn btn-primary" disabled={running} onClick={() => {
        const initIds = bots.slice(0, 2).map((b) => b.id);
        setForm({
          title: "", participantBotIds: initIds, queenBotId: initIds[0] || "",
          hiveMode: "hive", maxParallel: 3, maxRounds: 6, shareWorkerResults: true
        });
      }}><Plus size={15} />新建蜂巢</button>
    </Header>
    <ErrorBox>{error || r.error}</ErrorBox>
    {form && <form className="card ws-form" onSubmit={saveForm} data-testid="hive-form">
      <strong>{form.id ? "编辑蜂巢" : "新建蜂巢"}</strong>
      <input className="text-input" aria-label="蜂巢名称" placeholder="蜂巢名称（如：产品研发蜂巢）" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required autoFocus />
      <div className="ws-muted">选择 2–8 个成员智能体：</div>
      <div className="checkbox-row">{bots.map((b) => {
        const checked = form.participantBotIds.includes(b.id);
        return <label key={b.id} className={"checkbox-pill " + (checked ? "checked" : "")}>
          <input type="checkbox" checked={checked} onChange={() => {
            const nextIds = checked ? form.participantBotIds.filter((id) => id !== b.id) : [...form.participantBotIds, b.id];
            const nextQueen = nextIds.includes(form.queenBotId) ? form.queenBotId : (nextIds[0] || "");
            setForm({ ...form, participantBotIds: nextIds, queenBotId: nextQueen });
          }} />
          <BotAvatar bot={b} size={22} />{b.name}
        </label>;
      })}</div>
      {form.participantBotIds.length >= 2 && (
        <div className="ws-actions" style={{ flexWrap: "wrap", gap: 12 }}>
          <label className="ws-check">
            <span>母体（主控智能体）：</span>
            <select className="select-input" aria-label="选择母体" value={form.queenBotId || form.participantBotIds[0]} onChange={(e) => setForm({ ...form, queenBotId: e.target.value })}>
              {form.participantBotIds.map((id) => {
                const b = bots.find((x) => x.id === id);
                return b ? <option key={id} value={id}>{b.name}</option> : null;
              })}
            </select>
          </label>
          <label className="ws-check">
            <span>协作模式：</span>
            <select className="select-input" value={form.hiveMode || "hive"} onChange={(e) => setForm({ ...form, hiveMode: e.target.value })}>
              <option value="hive">蜂巢模式（母体规划 + 并行工蜂）</option>
              <option value="discussion">讨论模式（依次轮流发言）</option>
            </select>
          </label>
          <label className="ws-check">
            <span>最大并行工蜂：</span>
            <input type="number" min="1" max="6" className="text-input" style={{ width: 64 }} value={form.maxParallel || 3} onChange={(e) => setForm({ ...form, maxParallel: Number(e.target.value) || 3 })} />
          </label>
          <label className="ws-check">
            <span>最大调度轮数：</span>
            <input type="number" min="1" max="20" className="text-input" style={{ width: 64 }} value={form.maxRounds || 6} onChange={(e) => setForm({ ...form, maxRounds: Number(e.target.value) || 6 })} />
          </label>
          <label className="ws-check">
            <input type="checkbox" checked={form.shareWorkerResults !== false} onChange={(e) => setForm({ ...form, shareWorkerResults: e.target.checked })} />
            <span>工蜂可看到其他工蜂的结果</span>
          </label>
        </div>
      )}
      <div className="ws-actions end">
        <button type="button" className="btn" onClick={() => setForm(null)}>取消</button>
        <button className="btn btn-primary" disabled={form.participantBotIds.length < 2 || form.participantBotIds.length > 8}>保存蜂巢</button>
      </div>
    </form>}

    <div className="group-layout">
      <div className="group-list">
        {!r.data.length && <div className="ws-muted" style={{ padding: 12 }}>暂无蜂巢</div>}
        {r.data.map((g) => <div key={g.id} className={"group-list-item group-list-row " + (selected === g.id ? "active" : "")} onContextMenu={conversationMenu({ ...g, isGroup: true })} onClick={() => { setSelected(g.id); setError(""); }}>
          <strong>{g.title}</strong>
          <span className="ws-muted">{g.hiveMode === "discussion" ? "讨论模式" : "蜂巢"} · {g.participantBotIds.length} 成员 · {g.messages.length} 条消息</span>
          <button type="button" className="icon-btn group-archive" title="归档" aria-label={"归档蜂巢 " + g.title} onClick={(e) => { e.stopPropagation(); archiveConversation({ ...g, isGroup: true }).catch((err) => setError(err.message)); }}>归档</button>
        </div>)}
      </div>

      <div className="group-chat card">
        {!group ? <Empty>创建一个蜂巢，指定母体与工蜂协同完成复杂任务。</Empty> : <>
          <div className="group-chat-header" onContextMenu={conversationMenu({ ...group, isGroup: true })}>
            <div>
              <strong>{group.title}</strong>
              <div className="ws-actions ws-mt">
                {group.participantBotIds.map((id) => {
                  const b = bots.find((x) => x.id === id);
                  if (!b) return null;
                  const isQ = id === queenId;
                  return (
                    <span className="ws-check" key={id} style={{ cursor: "pointer" }} title={"点击 @ " + b.name} onClick={() => setInput((prev) => (prev ? prev + " " : "") + "@" + b.name + " ")}>
                      <BotAvatar bot={b} size={20} />
                      <span className="ws-muted">{b.name}</span>
                      {isQ && <span className="hive-queen-tag"><Crown size={11} />母体</span>}
                    </span>
                  );
                })}
              </div>
            </div>
            <div className="ws-actions">
              <button className="icon-btn" title="编辑蜂巢" disabled={running} onClick={() => setForm({
                id: group.id, title: group.title, participantBotIds: [...group.participantBotIds],
                queenBotId: queenId, hiveMode, maxParallel: group.maxParallel || 3,
                maxRounds: group.maxRounds || 6, shareWorkerResults: group.shareWorkerResults !== false
              })}><Pencil size={15} /></button>
              <button className="icon-btn danger" title="删除蜂巢" disabled={running} onClick={remove}><Trash2 size={15} /></button>
            </div>
          </div>

          <div className="hive-settings-bar">
            <label className="ws-check">
              <input type="checkbox" disabled={running} checked={hiveMode === "discussion"} onChange={(e) => patchHiveSetting({ hiveMode: e.target.checked ? "discussion" : "hive" })} />
              <span>讨论模式（依次轮流发言）</span>
            </label>
            {hiveMode !== "discussion" && (
              <>
                <span className="ws-muted">并行上限：{group.maxParallel || 3}</span>
                <span className="ws-muted">最大轮数：{group.maxRounds || 6}</span>
                <span className="ws-muted">{group.shareWorkerResults !== false ? "工蜂共享结果" : "工蜂独立执行"}</span>
              </>
            )}
            <span className="ws-muted" style={{ marginLeft: "auto" }}>提示：点击成员头像或输入 @名称 可直接提问</span>
          </div>

          <div className="group-messages">
            {!group.messages.length && <Empty>发送任务给母体，由母体拆解并并行派发给工蜂执行；或输入 @成员名 直接对话。</Empty>}
            {group.messages.map((m) => {
              const b = bots.find((x) => x.id === m.botId);
              const isQueenMsg = m.role === "assistant" && (m.isQueen || m.botId === queenId);
              return <div key={m.id} className={"group-message " + m.role}>
                {m.role === "assistant" && <BotAvatar bot={b || { id: m.botId }} size={30} />}
                <div className="group-message-content">
                  <div className="ws-muted">
                    {m.role === "user" ? "我" : (b?.name || m.botName || "智能体")}
                    {isQueenMsg && <span className="hive-queen-tag" style={{ marginLeft: 6 }}><Crown size={10} />母体</span>}
                  </div>
                  {m.role === "assistant" && Array.isArray(m.hiveTasks) && m.hiveTasks.length > 0 && (
                    <HiveBoard tasks={m.hiveTasks} bots={bots} />
                  )}
                  {m.error ? <div className="msg-bubble group-bot-error" role="alert">回复失败：{m.error}</div> :
                    m.role === "user" ? <div className="msg-bubble ws-pre">{m.content}</div> :
                      <div className="msg-bubble markdown-body" dangerouslySetInnerHTML={{ __html: marked.parse(m.content || "") }} />}
                  {m.role === "assistant" && <ActivityTimeline message={m} />}
                  {m.role === "assistant" && <GeneratedFiles message={m} />}
                </div>
              </div>;
            })}

            {live && live.groupId === group.id && <div className="group-message assistant">
              {live.botId && <BotAvatar bot={bots.find((b) => b.id === live.botId)} size={30} />}
              <div className="group-message-content">
                <div className="ws-muted">
                  {bots.find((b) => b.id === live.botId)?.name || "母体正在规划…"}
                  {live.isQueen && <span className="hive-queen-tag" style={{ marginLeft: 6 }}><Crown size={10} />母体</span>}
                </div>
                {liveBoard.length > 0 && <HiveBoard tasks={liveBoard} bots={bots} live />}
                {live.text && <div className="msg-bubble markdown-body" dangerouslySetInnerHTML={{ __html: marked.parse(live.text) }} />}
                <ActivityTimeline live activity={live.activity} />
                <GeneratedFiles activity={live.activity} />
              </div>
            </div>}

            {groupApproval && groupApproval.groupId === group.id && <div className="group-approval" role="alertdialog" aria-label="蜂巢操作确认">
              <div>{groupApproval.summary || "需要你的批准"}</div>
              <div className="ws-actions">
                <button type="button" className="btn btn-sm btn-primary" onClick={() => decideGroupApproval("allow")}>仅这一次</button>
                <button type="button" className="btn btn-sm" onClick={() => decideGroupApproval("allow_tool")}>本会话都允许</button>
                <button type="button" className="btn btn-sm" onClick={() => decideGroupApproval("deny")}>拒绝</button>
              </div>
            </div>}
            {failures.filter((f) => f.groupId === group.id).map((f, i) => <div key={i} className="group-bot-error msg-bubble" role="alert">回复失败：{f.error}</div>)}
            <div ref={end} />
          </div>

          <form className="composer-box group-composer" onSubmit={send}>
            <div className="composer-line">
              <textarea className="composer-textarea" aria-label="蜂巢消息" rows={1} placeholder={hiveMode === "discussion" ? "发送消息开始轮流讨论…" : "发送任务给母体规划，或 @工蜂名 直接指派…"} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
              {running ? <button type="button" className="round-send" title="停止蜂巢" onClick={stop}><Square size={13} /></button> : <button className="round-send" title="发送蜂巢消息" disabled={!input.trim()}><Send size={15} /></button>}
            </div>
          </form>
        </>}
      </div>
    </div>
  </div>;
}
