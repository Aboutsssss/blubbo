import TraySettings from "../TraySettings.jsx";
import React, { useEffect, useState } from "react";
import { conversationMenu, requestDeleteConversation, onConversationDeleted } from "../ConversationActions.jsx";
import { Plus, Search, RefreshCw, Play, Trash2 } from "lucide-react";
import { req, useResource, useAction, Header, Empty, ErrorBox, BotSelect, fmt } from "./common.jsx";

export function SearchPage({ bots, onOpenConversation }) {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [botId, setBotId] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 180);
    return () => clearTimeout(t);
  }, [query]);
  const resource = useResource("/search?q=" + encodeURIComponent(debounced) + "&botId=" + encodeURIComponent(botId) + (includeArchived ? "&archived=1" : ""));
  const reloadSearch = resource.reload;
  const setSearchData = resource.setData;
  useEffect(() => onConversationDeleted(({ id }) => {
    setSearchData((prev) => prev.filter((item) => item.id !== id));
    reloadSearch();
  }), [reloadSearch, setSearchData]);
  return <>
    <Header title="搜索" description="搜索单人对话和蜂巢的标题及消息内容。" />
    <div className="ws-toolbar">
      <div className="ws-search"><Search size={16} /><input autoFocus className="text-input" aria-label="搜索全部对话" placeholder="输入关键词…" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
      <BotSelect bots={bots} value={botId} onChange={setBotId} all />
      <label className="ws-muted" style={{display:"flex",alignItems:"center",gap:6}}><input type="checkbox" checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} />包含已归档</label>
    </div>
    <ErrorBox>{resource.error}</ErrorBox>
    <div className="ws-muted">共 {resource.data.length} 个结果</div>
    {!resource.data.length && <Empty>没有找到匹配的对话</Empty>}
    <div className="ws-list">
      {resource.data.map((r) => <div className="card ws-result-card" key={r.id} data-conversation-id={r.id} onContextMenu={conversationMenu(r)}>
        <button type="button" className="ws-result ws-result-open" onClick={() => onOpenConversation(r.id, r.isGroup)}>
        <div className="ws-between"><strong>{r.title}</strong><span className="ws-muted">{fmt(r.updatedAt)}</span></div>
        <div className="ws-snippet">{r.snippet || "暂无消息"}</div>
        <div className="ws-actions"><span className="badge">{r.isGroup ? "蜂巢" : (bots.find((b) => b.id === r.botId)?.name || "已删除的智能体")}</span><span className="ws-muted">{r.messageCount} 条消息{query && r.matchCount ? " · " + r.matchCount + " 条匹配" : ""}</span></div>
      </button>
        <button type="button" className="icon-btn danger ws-result-delete" title="删除对话" aria-label={"删除对话 " + (r.title || "新对话")}
          onClick={(ev) => { ev.stopPropagation(); requestDeleteConversation(r); }}><Trash2 size={16} /></button>
      </div>)}
    </div>
  </>;
}

export function MemoryPage({ bots, activeBotId }) {
  const r = useResource("/memories", [], 4000);
  const [botId, setBotId] = useState(activeBotId || bots[0]?.id || "");
  const [content, setContent] = useState("");
  const [edit, setEdit] = useState(null);
  const a = useAction(r.reload);
  const items = r.data.filter((m) => m.botId === botId);

  const submit = (e) => {
    e.preventDefault();
    a.run(async () => {
      if (edit) await req("/memories/" + edit, "PUT", { content });
      else await req("/memories", "POST", { botId, content });
      setContent(""); setEdit(null);
    });
  };

  return <>
    <Header title="记忆" description="每个智能体拥有独立的长期记忆。启用的记忆会加入该智能体的系统提示词，模型也可以调用 save_memory 保存记忆。" />
    <div className="ws-toolbar"><BotSelect bots={bots} value={botId} onChange={(v) => { setBotId(v); setEdit(null); setContent(""); }} /></div>
    <ErrorBox>{r.error || a.error}</ErrorBox>
    <form className="card ws-form" onSubmit={submit}>
      <textarea className="textarea-input" aria-label="记忆内容" maxLength={4000} rows={3} placeholder="例如：用户主要销售宠物用品，面向美国市场。" value={content} onChange={(e) => setContent(e.target.value)} required />
      <div className="ws-actions end">
        {edit && <button type="button" className="btn" onClick={() => { setEdit(null); setContent(""); }}>取消编辑</button>}
        <button className="btn btn-primary" disabled={a.busy || !botId}>{edit ? "保存修改" : "添加记忆"}</button>
      </div>
    </form>
    {!items.length && <Empty>这个智能体还没有保存的记忆</Empty>}
    <div className="ws-list">{items.map((m) => <div className="card" key={m.id}>
      <div className="ws-pre" style={{ opacity: m.enabled === false ? .55 : 1 }}>{m.content}</div>
      <div className="ws-between ws-mt">
        <span className="ws-muted">{m.source === "model" ? "模型保存" : "手动添加"} · {fmt(m.updatedAt)}</span>
        <div className="ws-actions">
          <label className="ws-check"><input type="checkbox" checked={m.enabled !== false} onChange={(e) => a.run(() => req("/memories/" + m.id, "PUT", { enabled: e.target.checked }))} />启用</label>
          <button className="btn btn-sm" onClick={() => { setEdit(m.id); setContent(m.content); document.querySelector(".ws-scroll")?.scrollTo({ top: 0 }); }}>编辑</button>
          <button className="btn btn-sm btn-danger" onClick={() => { if (confirm("确定删除这条记忆？")) a.run(() => req("/memories/" + m.id, "DELETE")); }}>删除</button>
        </div>
      </div>
    </div>)}</div>
  </>;
}

function toLocalInput(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function scheduleText(s) {
  if (!s || s.type === "none") return "手动执行";
  if (s.type === "once") return "单次 · " + fmt(s.runAt);
  if (s.type === "daily") return "每天 " + s.time;
  if (s.type === "interval") return "每 " + s.minutes + " 分钟";
  return "";
}

export function TasksPage({ bots, activeBotId, onOpenConversation, createRequest }) {
  const r = useResource("/tasks", [], 2500);
  const status = useResource("/workspace/status", {}, 0);
  const setTasks = r.setData;
  useEffect(() => onConversationDeleted(({ id }) => {
    setTasks((prev) => prev.map((t) => t.lastConversationId === id ? { ...t, lastConversationId: null } : t));
  }), [setTasks]);
  const a = useAction(r.reload);
  const blank = () => ({
    title: "", type: "todo", notes: "", dueDate: "",
    botId: activeBotId || bots[0]?.id || "", prompt: "",
    scheduleType: "none", minutes: 60, time: "09:00", runAt: "", enabled: true, catchUp: true
  });
  const [form, setForm] = useState(null);
  const [filter, setFilter] = useState("all");
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  useEffect(() => {
    if (!createRequest?.nonce) return;
    setForm({ ...blank(), type: "prompt", botId: createRequest.botId || activeBotId || bots[0]?.id || "", scheduleType: "daily" });
  }, [createRequest?.nonce]);

  function edit(t) {
    setForm({
      ...blank(), ...t,
      scheduleType: t.schedule?.type || "none",
      minutes: t.schedule?.minutes || 60,
      time: t.schedule?.time || "09:00",
      runAt: toLocalInput(t.schedule?.runAt)
    });
  }
  function submit(e) {
    e.preventDefault();
    a.run(async () => {
      const body = { title: form.title, type: form.type, notes: form.notes, dueDate: form.dueDate };
      if (form.type === "prompt") {
        body.botId = form.botId;
        body.prompt = form.prompt;
        body.enabled = form.enabled !== false;
        body.catchUp = form.catchUp !== false;
        body.schedule = form.scheduleType === "once" ? { type: "once", runAt: new Date(form.runAt).toISOString() }
          : form.scheduleType === "daily" ? { type: "daily", time: form.time }
          : form.scheduleType === "interval" ? { type: "interval", minutes: Number(form.minutes) }
          : { type: "none" };
        // Avoid rejecting an unchanged, already completed one-time schedule when only editing text.
        if (form.id) {
          const old = r.data.find((t) => t.id === form.id);
          if (old && JSON.stringify(old.schedule) === JSON.stringify(body.schedule)) delete body.schedule;
        }
      }
      if (form.id) await req("/tasks/" + form.id, "PUT", body);
      else await req("/tasks", "POST", body);
      setForm(null);
    });
  }

  const shown = r.data.filter((t) => filter === "all" || (filter === "done" ? t.completed : !t.completed));
  const statusLabel = { running: "执行中", success: "执行成功", error: "执行失败", skipped: "已跳过" };
  return <>
    <Header title="自动化" description={"管理待办事项，或让智能体立即、单次、每天或按间隔执行提示词。时区：" + (status.data.timezone || "服务器本地时区")}>
      <button className="btn btn-primary" onClick={() => setForm(blank())}><Plus size={15} />新建任务</button>
    </Header>
    <TraySettings />
    <ErrorBox>{r.error || a.error}</ErrorBox>
    {form && <form className="card ws-form" onSubmit={submit}>
      <strong>{form.id ? "编辑任务" : "新建任务"}</strong>
      <div className="form-grid">
        <label className="form-field"><span>任务标题 *</span><input className="text-input" value={form.title} onChange={(e) => set("title", e.target.value)} required autoFocus /></label>
        <label className="form-field"><span>任务类型</span><select className="select-input" value={form.type} onChange={(e) => set("type", e.target.value)}><option value="todo">待办事项</option><option value="prompt">智能体任务 / 定时任务</option></select></label>
        {form.type === "todo" ? <>
          <label className="form-field full"><span>备注</span><textarea className="textarea-input" rows={3} value={form.notes} onChange={(e) => set("notes", e.target.value)} /></label>
          <label className="form-field"><span>截止日期</span><input type="date" className="text-input" value={form.dueDate} onChange={(e) => set("dueDate", e.target.value)} /></label>
        </> : <>
          <label className="form-field"><span>执行智能体</span><BotSelect bots={bots} value={form.botId} onChange={(v) => set("botId", v)} /></label>
          <label className="form-field"><span>执行方式</span><select className="select-input" value={form.scheduleType} onChange={(e) => set("scheduleType", e.target.value)}><option value="none">仅手动执行</option><option value="once">指定时间执行一次</option><option value="daily">每天</option><option value="interval">固定间隔</option></select></label>
          {form.scheduleType === "once" && <label className="form-field"><span>执行时间</span><input type="datetime-local" className="text-input" required value={form.runAt} onChange={(e) => set("runAt", e.target.value)} /></label>}
          {form.scheduleType === "daily" && <label className="form-field"><span>每日时间（服务器时区）</span><input type="time" className="text-input" required value={form.time} onChange={(e) => set("time", e.target.value)} /></label>}
          {form.scheduleType === "interval" && <label className="form-field"><span>间隔（分钟）</span><input type="number" min="1" max="525600" step="1" className="text-input" required value={form.minutes} onChange={(e) => set("minutes", e.target.value)} /></label>}
          {form.scheduleType !== "none" && <label className="form-field"><span>错过执行时间时</span><select className="select-input" aria-label="错过执行时间时" value={form.catchUp === false ? "skip" : "run"} onChange={(e) => set("catchUp", e.target.value === "run")}><option value="run">重新启动后补执行一次</option><option value="skip">跳过错过的任务</option></select></label>}
          <label className="form-field full"><span>发送给智能体的提示词 *</span><textarea className="textarea-input" rows={3} required value={form.prompt} onChange={(e) => set("prompt", e.target.value)} /></label>
        </>}
      </div>
      <div className="ws-actions end"><button type="button" className="btn" onClick={() => setForm(null)}>取消</button><button className="btn btn-primary" disabled={a.busy}>保存任务</button></div>
    </form>}
    <div className="ws-tabs">{[["all","全部"],["open","未完成"],["done","已完成"]].map(([k,l]) => <button key={k} className={filter === k ? "active" : ""} onClick={() => setFilter(k)}>{l}</button>)}</div>
    {!shown.length && <Empty>暂无任务，点击“新建任务”添加。</Empty>}
    <div className="ws-list">{shown.map((t) => <div className="card" key={t.id}>
      <div className="ws-between">
        <label className="ws-check task-title"><input type="checkbox" checked={Boolean(t.completed)} onChange={(e) => a.run(() => req("/tasks/" + t.id, "PUT", { completed: e.target.checked }))} /><strong className={t.completed ? "ws-done" : ""}>{t.title}</strong></label>
        <div className="ws-actions">
          <span className="badge">{t.type === "todo" ? "待办" : "智能体任务"}</span>
          {t.lastStatus && <span className={"badge " + (t.lastStatus === "error" ? "badge-danger" : t.lastStatus === "success" ? "badge-success" : "badge-accent")}>{statusLabel[t.lastStatus]}</span>}
        </div>
      </div>
      {(t.type === "todo" ? t.notes : t.prompt) && <div className="ws-pre ws-muted ws-mt">{t.type === "todo" ? t.notes : t.prompt}</div>}
      <div className="ws-muted ws-mt">
        {t.type === "todo" ? (t.dueDate ? "截止日期：" + t.dueDate : "创建于 " + fmt(t.createdAt)) :
          <>{bots.find((b) => b.id === t.botId)?.name || "已删除的智能体"} · {scheduleText(t.schedule)}{t.schedule?.type !== "none" && <> · {t.enabled && t.nextRunAt && !t.completed ? "下次执行 " + fmt(t.nextRunAt) : (t.enabled ? "无后续计划" : "已暂停或结束")}</>}</>}
      </div>
      {t.lastTrigger === "catchup" && t.lastMissedAt && <div className="ws-muted ws-mt">已补执行原定于 {fmt(t.lastMissedAt)} 的任务</div>}
      {t.lastResult && <details className="ws-mt"><summary>查看上次执行结果</summary><div className="ws-pre ws-result-detail">{t.lastResult}</div></details>}
      {t.lastError && <div className="ws-error ws-mt">{t.lastError}</div>}
      <div className="ws-actions end ws-mt">
        {t.type === "prompt" && <>
          {t.lastConversationId && <button className="btn btn-sm" onContextMenu={conversationMenu({ id: t.lastConversationId, title: t.title || t.name })} onClick={() => onOpenConversation(t.lastConversationId)}>查看对话</button>}
          {t.schedule?.type !== "none" && !(t.schedule?.type === "once" && !t.nextRunAt) && <button className="btn btn-sm" onClick={() => a.run(() => req("/tasks/" + t.id, "PUT", { enabled: !t.enabled }))}>{t.enabled ? "暂停" : "恢复"}</button>}
          <button className="btn btn-sm" disabled={t.lastStatus === "running"} onClick={() => a.run(() => req("/tasks/" + t.id + "/run", "POST"))}><Play size={12} />立即执行</button>
        </>}
        <button className="btn btn-sm" onClick={() => edit(t)}>编辑</button>
        <button className="btn btn-sm btn-danger" onClick={() => { if (confirm("确定删除任务「" + t.title + "」？")) a.run(() => req("/tasks/" + t.id, "DELETE")); }}>删除</button>
      </div>
    </div>)}</div>
  </>;
}

const CHANNEL_TYPES = { telegram: "Telegram", discord: "Discord", slack: "Slack", feishu: "飞书", webhook: "通用 Webhook" };

export function ChannelsPage({ bots }) {
  const r = useResource("/channels");
  const a = useAction(r.reload);
  const [form, setForm] = useState(null);
  const set = (k,v) => setForm((f) => ({ ...f, [k]: v }));
  const create = (type = "telegram") => setForm({ name: CHANNEL_TYPES[type], type, webhookUrl: "", channelId: "", secret: "", botId: bots[0]?.id || "", notes: "" });
  function saveForm(e) {
    e.preventDefault();
    a.run(async () => {
      await req(form.id ? "/channels/" + form.id : "/channels", form.id ? "PUT" : "POST", form);
      setForm(null);
    });
  }
  return <>
    <Header title={<>频道 <span className="badge badge-warning">Beta</span></>} description="保存外部消息频道和 Webhook 配置。当前仅支持本地保存配置，尚未实现实际连接、接收或发送消息。">
      <button className="btn btn-primary" onClick={() => create()}><Plus size={15} />添加频道</button>
    </Header>
    <div className="ws-notice">Beta：此页面用于预先保存配置。密钥和 Webhook 地址以未加密形式保存在本机 data/channels.json 中。</div>
    <ErrorBox>{r.error || a.error}</ErrorBox>
    {form && <form className="card ws-form" onSubmit={saveForm}>
      <strong>{form.id ? "编辑频道配置" : "添加频道配置"}</strong>
      <div className="form-grid">
        <label className="form-field"><span>频道类型</span><select className="select-input" value={form.type} onChange={(e) => set("type", e.target.value)}>{Object.entries(CHANNEL_TYPES).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="form-field"><span>名称 *</span><input className="text-input" value={form.name} onChange={(e) => set("name", e.target.value)} required /></label>
        <label className="form-field full"><span>Webhook URL</span><input type="password" autoComplete="off" className="text-input" placeholder="https://…" value={form.webhookUrl} onChange={(e) => set("webhookUrl", e.target.value)} /></label>
        <label className="form-field"><span>频道 / Chat ID</span><input className="text-input" value={form.channelId} onChange={(e) => set("channelId", e.target.value)} /></label>
        <label className="form-field"><span>Bot Token / 密钥</span><input type="password" autoComplete="off" className="text-input" placeholder={form.hasSecret ? "已保存，留空保持不变" : "可选"} value={form.secret || ""} onChange={(e) => set("secret", e.target.value)} /></label>
        {form.hasSecret && <label className="ws-check"><input type="checkbox" checked={Boolean(form.clearSecret)} onChange={(e) => set("clearSecret", e.target.checked)} />清除已保存的密钥</label>}
        <label className="form-field"><span>关联智能体</span><BotSelect bots={bots} value={form.botId} onChange={(v) => set("botId", v)} all /></label>
        <label className="form-field full"><span>备注</span><textarea className="textarea-input" rows={2} value={form.notes} onChange={(e) => set("notes", e.target.value)} /></label>
      </div>
      <div className="ws-actions end"><button type="button" className="btn" onClick={() => setForm(null)}>取消</button><button className="btn btn-primary" disabled={a.busy}>保存配置</button></div>
    </form>}
    {!r.data.length && <>
      <div className="card-grid">{Object.entries(CHANNEL_TYPES).slice(0,4).map(([k,v]) => <div className="card ws-form" key={k}><strong>{v}</strong><span className="badge">Beta · 未连接</span><p className="ws-muted" style={{margin:0}}>保存连接配置，供后续接入使用。</p><button className="btn btn-sm" onClick={() => create(k)}>配置 {v}</button></div>)}</div>
    </>}
    <div className="card-grid">{r.data.map((c) => <div className="card ws-form" key={c.id}>
      <div className="ws-between"><strong>{c.name}</strong><span className="badge badge-warning">Beta · 未连接</span></div>
      <div className="ws-muted">{CHANNEL_TYPES[c.type]} · {bots.find((b) => b.id === c.botId)?.name || "未关联智能体"}</div>
      <div className="ws-muted">{c.webhookUrl ? "已保存 Webhook URL" : "未设置 Webhook URL"} · {c.hasSecret ? "已保存密钥" : "未设置密钥"}</div>
      {c.channelId && <div className="ws-muted">频道 ID：{c.channelId}</div>}
      {c.notes && <div className="ws-pre">{c.notes}</div>}
      <div className="ws-actions"><button className="btn btn-sm" onClick={() => setForm({...c, secret:""})}>编辑</button><button className="btn btn-sm btn-danger" onClick={() => { if(confirm("确定删除频道配置？")) a.run(() => req("/channels/" + c.id, "DELETE")); }}>删除</button></div>
    </div>)}</div>
  </>;
}

export function LogsPage() {
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [level, setLevel] = useState("");
  const [auto, setAuto] = useState(true);
  const params = new URLSearchParams({ q, type, level }).toString();
  // Avoid sending empty values that the backend interprets as no filter: empty strings are ignored.
  const r = useResource("/logs?" + params, [], auto ? 3000 : 0);
  const a = useAction(r.reload);
  const types = { request:"模型请求", tool:"工具调用", chat:"对话", task:"任务" };
  return <>
    <Header title="日志" description="查看本地记录的模型请求、工具调用和任务执行日志，最多保留最近 1000 条。">
      <button className="btn" onClick={r.reload}><RefreshCw size={14} />刷新</button>
      <button className="btn btn-danger" onClick={() => { if(confirm("确定清空全部日志？用量统计不会被清除。")) a.run(() => req("/logs","DELETE")); }}>清空日志</button>
    </Header>
    <div className="ws-toolbar">
      <input className="text-input ws-grow" placeholder="搜索日志…" aria-label="搜索日志" value={q} onChange={(e) => setQ(e.target.value)} />
      <select className="select-input" aria-label="日志类型" value={type} onChange={(e) => setType(e.target.value)}><option value="">全部类型</option>{Object.entries(types).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
      <select className="select-input" aria-label="日志级别" value={level} onChange={(e) => setLevel(e.target.value)}><option value="">全部级别</option><option value="info">信息</option><option value="warn">警告</option><option value="error">错误</option></select>
      <label className="ws-check"><input type="checkbox" checked={auto} onChange={(e)=>setAuto(e.target.checked)}/>自动刷新</label>
    </div>
    <ErrorBox>{r.error || a.error}</ErrorBox>
    {!r.data.length && <Empty>暂无日志</Empty>}
    <div className="ws-list">{r.data.map((l)=><details className="card ws-log" key={l.id}>
      <summary><span className={"badge " + (l.level==="error"?"badge-danger":l.level==="warn"?"badge-warning":"")}>{types[l.type] || l.type}</span><span className="ws-log-message">{l.message}</span><span className="ws-muted">{fmt(l.createdAt)}</span></summary>
      <div className="ws-result-detail">
        <div className="ws-muted">{[l.botName && "智能体："+l.botName,l.modelName && "模型："+l.modelName,l.durationMs!=null && "耗时："+l.durationMs+" ms",l.conversationId && "对话："+l.conversationId].filter(Boolean).join(" · ") || "无更多信息"}</div>
        {l.details && <pre className="tool-pre ws-mt">{l.details}</pre>}
      </div>
    </details>)}</div>
  </>;
}
