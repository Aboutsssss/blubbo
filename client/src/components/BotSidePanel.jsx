import FloatingLayer from "./FloatingLayer.jsx";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileText, Film, Image as ImageIcon, Search, SlidersHorizontal, X, Clock, Volume2 } from "lucide-react";
import BotAvatar from "./BotAvatar.jsx";
import BotAvatarEditor from "./BotAvatarEditor.jsx";
import ProjectPicker from "./ProjectPicker.jsx";
import { api } from "../api.js";
import BotMounts, { toggleMount } from "./BotMounts.jsx";
import { FileActions, FilePreview } from "./GeneratedFiles.jsx";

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

function fmtSize(n) {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / 1024 / 1024).toFixed(1) + " MB";
}

function dayLabel(iso) {
  const d = new Date(iso);
  const now = new Date();
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(now) - start(d)) / 86400000);
  if (diff <= 0) return "今天";
  if (diff === 1) return "昨天";
  return d.toLocaleDateString("zh-CN", { year: d.getFullYear() === now.getFullYear() ? undefined : "numeric", month: "long", day: "numeric" });
}

function useVoices() {
  const [voices, setVoices] = useState([]);
  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    const load = () => setVoices(window.speechSynthesis.getVoices());
    load();
    window.speechSynthesis.addEventListener?.("voiceschanged", load);
    return () => window.speechSynthesis.removeEventListener?.("voiceschanged", load);
  }, []);
  return voices;
}

function Library({ botId, refreshKey }) {
  const [files, setFiles] = useState([]);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("newest");
  const [sortOpen, setSortOpen] = useState(false);
  const sortAnchor = useRef(null);
  const [preview, setPreview] = useState(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    const load = () => request("/bots/" + botId + "/files").then((list) => { if (!cancelled) { setFiles(list); setError(""); } })
      .catch((e) => { if (!cancelled) setError(e.message); });
    load();
    window.addEventListener("blubbo-files-changed", load);
    window.addEventListener("focus", load);
    const timer = setInterval(() => { if (!document.hidden) load(); }, 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("blubbo-files-changed", load);
      window.removeEventListener("focus", load);
    };
  }, [botId, refreshKey]);

  const shown = useMemo(() => {
    const query = q.trim().toLowerCase();
    const list = files.filter((f) => {
      const media = f.kind === "image" || f.kind === "video" || f.kind === "audio";
      if (filter === "media" && !media) return false;
      if (filter === "files" && media) return false;
      return !query || (f.name + " " + (f.conversationTitle || "") + " " + (f.externalPath || "")).toLowerCase().includes(query);
    });
    return list.sort((a, b) => sort === "name" ? a.name.localeCompare(b.name, "zh-CN")
      : sort === "oldest" ? new Date(a.createdAt) - new Date(b.createdAt)
      : new Date(b.createdAt) - new Date(a.createdAt));
  }, [files, q, filter, sort]);

  const groups = [];
  for (const f of shown) {
    const label = sort === "name" ? "" : dayLabel(f.createdAt);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(f);
    else groups.push({ label, items: [f] });
  }

  const open = async (f) => {
    setPreview(f);
    setText("");
    if (f.kind === "document") {
      try {
        const data = await request("/files/" + f.id + "/text");
        setText(data.text || data.error || (data.unsupported ? "此文件类型暂不支持文本预览，可下载查看。" : "（没有可提取的文本）"));
      } catch (e) { setText(e.message); }
    }
  };

  return <div className="bsp-library">
    <label className="bsp-search"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索" aria-label="搜索资料库" /></label>
    <div className="bsp-filter-row">
      <div className="bsp-chips">
        {[["all", "全部"], ["media", "媒体"], ["files", "文件"]].map(([id, label]) => (
          <button type="button" key={id} className={filter === id ? "active" : ""} onClick={() => setFilter(id)}>{label}</button>
        ))}
      </div>
      <div className="bsp-sort" ref={sortAnchor}>
        <button type="button" className="icon-btn" aria-label="排序" title="排序" aria-expanded={sortOpen} onClick={() => setSortOpen((v) => !v)}><SlidersHorizontal size={15} /></button>
        {sortOpen && <FloatingLayer anchorRef={sortAnchor} open={sortOpen} placement="bottom-end" className="bsp-sort-menu">
          {[["newest", "最新优先"], ["oldest", "最早优先"], ["name", "按名称"]].map(([id, label]) => (
            <button type="button" key={id} className={sort === id ? "active" : ""} onClick={() => { setSort(id); setSortOpen(false); }}>{label}</button>
          ))}
        </FloatingLayer>}
      </div>
    </div>
    {error && <div className="bsp-error" role="alert">{error}</div>}
    {!shown.length && !error && <div className="bsp-empty">{files.length ? "没有匹配的资料" : "这个 Bot 还没有上传或生成的文件"}</div>}
    {groups.map((g, gi) => <div key={gi} className="bsp-lib-group">
      {g.label && <div className="bsp-lib-date">{g.label}</div>}
      {g.items.map((f) => <div key={f.id} className={"bsp-lib-row" + (f.externalPath ? " bsp-lib-linked" : "")} data-file-id={f.id}>
        <button type="button" className="bsp-lib-thumb" onClick={() => open(f)} title="预览" aria-label={"预览 " + f.name}>
          {f.missing ? <FileText size={18} />
            : f.kind === "image" ? <img src={"/api/files/" + f.id + "/content"} alt="" />
            : f.kind === "video" ? <video src={"/api/files/" + f.id + "/content"} muted preload="metadata" />
            : f.kind === "audio" ? <Volume2 size={18} />
            : f.kind === "document" || f.externalPath ? <FileText size={18} /> : <ImageIcon size={18} />}
        </button>
        <button type="button" className="bsp-lib-name" onClick={() => open(f)}>
          <span>{f.name}</span>
          <small>{f.source === "browser" ? "浏览器截图" : f.source === "generated" ? "生成" : "上传"} · {fmtSize(f.size || 0)}{f.conversationTitle ? " · " + f.conversationTitle : ""}</small>
          {f.externalPath && <small className="generated-file-path" title={f.externalPath}>{f.externalPath}</small>}
        </button>
        {f.externalPath ? <div className="bsp-lib-inline-actions"><FileActions file={f} /></div>
          : <a className="icon-btn" href={"/api/files/" + f.id + "/content?download=1"} title="下载" aria-label={"下载 " + f.name}><Download size={14} /></a>}
      </div>)}
    </div>)}
    {preview?.externalPath ? <FilePreview file={preview} onClose={() => setPreview(null)} /> : preview && <div className="file-lightbox" onClick={() => setPreview(null)}>
      <div className="file-lightbox-body" onClick={(e) => e.stopPropagation()}>
        <div className="ws-between"><strong>{preview.name}</strong><button className="btn btn-sm" onClick={() => setPreview(null)}>关闭</button></div>
        {preview.kind === "image" && <img src={"/api/files/" + preview.id + "/content"} alt={preview.name} />}
        {preview.kind === "video" && <video src={"/api/files/" + preview.id + "/content"} controls autoPlay />}
        {preview.kind === "audio" && <audio src={"/api/files/" + preview.id + "/content"} controls />}
        {!["image", "video", "audio"].includes(preview.kind) && <pre className="file-text">{text}</pre>}
        <a className="btn" href={"/api/files/" + preview.id + "/content?download=1"}><Download size={14} />下载</a>
      </div>
    </div>}
  </div>;
}

export default function BotSidePanel({
  bot, primaryBotId, projects = [], bots = [], onClose, onBotSaved, onProjectsChanged, onCreateRoutine, onOpenBrowser, refreshKey = 0
}) {
  const [tab, setTab] = useState("activity");
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [avatarForm, setAvatarForm] = useState(null);
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState(bot?.name || "");
  const [description, setDescription] = useState(bot?.description || "");
  const [persona, setPersona] = useState(bot?.systemPrompt || "");
  const [suggestHidden, setSuggestHidden] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [browser, setBrowser] = useState(null);
  const [detected, setDetected] = useState([]);
  const [previewTick, setPreviewTick] = useState(0);
  const voices = useVoices();
  const timers = useRef({});
  const botId = bot?.id;

  useEffect(() => {
    setName(bot?.name || "");
    setDescription(bot?.description || "");
    setPersona(bot?.systemPrompt || "");
    setEditingName(false);
    setAvatarOpen(false);
  }, [botId]);

  useEffect(() => {
    if (!editingName && bot) setName(bot.name || "");
  }, [bot?.name]);

  useEffect(() => {
    if (!botId) return;
    let cancelled = false;
    const load = () => request("/bots/" + botId + "/browser").then((s) => { if (!cancelled) setBrowser(s); }).catch(() => {});
    load();
    request("/browsers").then((d) => { if (!cancelled) setDetected(d.browsers || []); }).catch(() => {});
    const t = setInterval(() => { load(); setPreviewTick(Date.now()); }, 3000);
    return () => { cancelled = true; clearInterval(t); };
  }, [botId, bot?.browserEnabled, bot?.browserChoice, bot?.browserHeadless]);

  useEffect(() => () => { Object.values(timers.current).forEach(clearTimeout); }, []);

  if (!bot) return null;

  const save = async (patch) => {
    setError("");
    try {
      const updated = await api.updateBot(bot.id, patch);
      onBotSaved?.(updated);
      setStatus("已保存");
      setTimeout(() => setStatus(""), 1500);
      return updated;
    } catch (e) {
      setError(e.message || "保存失败");
      return null;
    }
  };

  const debounced = (key, patch) => {
    clearTimeout(timers.current[key]);
    timers.current[key] = setTimeout(() => save(patch), 600);
  };

  const saveName = async () => {
    setEditingName(false);
    const value = name.trim();
    if (!value) { setName(bot.name); return; }
    if (value !== bot.name) await save({ name: value });
  };

  const openAvatar = () => {
    setAvatarForm({ ...bot });
    setAvatarOpen((v) => !v);
  };

  const saveAvatar = async () => {
    if (!avatarForm) return;
    const { id, createdAt, updatedAt, ...rest } = avatarForm;
    await save(rest);
    setAvatarOpen(false);
  };

  const browserLabel = browser?.status || (bot.browserEnabled ? "就绪" : "未启用");

  return <aside className="bot-side-panel" aria-label="编辑 Bot">
    <div className="bsp-top">
      <span className="bsp-top-title">编辑 {bot.name}</span>
      <span className="bsp-status" role="status">{status}</span>
      <button type="button" className="icon-btn" aria-label="关闭 Bot 面板" title="关闭" onClick={onClose}><X size={17} /></button>
    </div>
    <div className="bsp-scroll">
      <div className="bsp-hero">
        <button type="button" className="bsp-avatar-btn" title="更换头像" aria-label="更换头像" onClick={openAvatar}>
          <BotAvatar bot={bot} size={112} primary={bot.id === primaryBotId} />
        </button>
        {editingName ? (
          <input className="bsp-name-input" autoFocus value={name} maxLength={80} aria-label="Bot 名字"
            onChange={(e) => setName(e.target.value)} onBlur={saveName}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setName(bot.name); setEditingName(false); } }} />
        ) : (
          <button type="button" className="bsp-name" title="点击修改名字" onClick={() => setEditingName(true)}>{bot.name}</button>
        )}
        <div className="bsp-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "activity"} className={tab === "activity" ? "active" : ""} onClick={() => setTab("activity")}>动态</button>
          <button type="button" role="tab" aria-selected={tab === "library"} className={tab === "library" ? "active" : ""} onClick={() => setTab("library")}>资料库</button>
        </div>
      </div>

      {error && <div className="bsp-error" role="alert">{error}</div>}

      {avatarOpen && avatarForm && <div className="bsp-avatar-editor">
        <BotAvatarEditor form={avatarForm} setForm={setAvatarForm} primaryBotId={primaryBotId} />
        <div className="bsp-actions">
          <button type="button" className="btn btn-sm" onClick={() => setAvatarOpen(false)}>取消</button>
          <button type="button" className="btn btn-sm btn-primary" onClick={saveAvatar}>保存头像</button>
        </div>
      </div>}

      {tab === "library" ? <Library botId={bot.id} refreshKey={refreshKey} /> : <>
        <section className="bsp-section">
          <div className="bsp-label">关于</div>
          <div className="bsp-card">
            <textarea className="bsp-textarea" rows={2} value={description} placeholder="添加描述" aria-label="Bot 描述"
              onChange={(e) => { setDescription(e.target.value); debounced("description", { description: e.target.value }); }}
              onBlur={() => { clearTimeout(timers.current.description); if (description !== (bot.description || "")) save({ description }); }} />
          </div>
        </section>

        <section className="bsp-section">
          <div className="bsp-label">人设</div>
          <div className="bsp-card">
            <textarea className="bsp-textarea" rows={5} value={persona} aria-label="Bot 人设"
              placeholder="描述这个 Bot 的性格、说话风格和负责的工作内容…"
              onChange={(e) => { setPersona(e.target.value); debounced("persona", { systemPrompt: e.target.value }); }}
              onBlur={() => { clearTimeout(timers.current.persona); if (persona !== (bot.systemPrompt || "")) save({ systemPrompt: persona }); }} />
          </div>
        </section>

        {!suggestHidden && <section className="bsp-section">
          <div className="bsp-label bsp-label-row"><span>建议</span><button type="button" className="bsp-link" onClick={() => setSuggestHidden(true)}>隐藏</button></div>
          <div className="bsp-card">
            <button type="button" className="bsp-row-btn" onClick={() => onCreateRoutine?.(bot.id)}><Clock size={15} />创建例行任务</button>
          </div>
        </section>}

        <section className="bsp-section">
          <div className="bsp-label">项目</div>
          <div className="bsp-card bsp-project-card">
            <div className="bsp-row">
              <span>默认项目</span>
              <ProjectPicker projects={projects} currentProjectId={bot.defaultProjectId || null} bots={bots}
                onSelect={(id) => save({ defaultProjectId: id || "" })} onProjectsChanged={onProjectsChanged} placement="bottom-end" />
            </div>
            <div className="bsp-hint">用这个 Bot 新建的对话会默认放进该项目文件夹。</div>
          </div>
        </section>

        <section className="bsp-section">
          <div className="bsp-label">本地浏览器</div>
          <div className="bsp-card">
            <div className="bsp-row">
              <span>允许使用本地浏览器</span>
              <button type="button" role="switch" aria-checked={bot.browserEnabled === true} aria-label="允许使用本地浏览器"
                className={"bsp-switch " + (bot.browserEnabled ? "on" : "")}
                onClick={() => save({ browserEnabled: !(bot.browserEnabled === true) })}><span /></button>
            </div>
            <button type="button" className="bsp-browser-preview" onClick={() => onOpenBrowser?.(bot.id)} aria-label="打开本地浏览器预览">
              <span className="bsp-browser-preview-text">
                <span className={"bsp-badge " + (browser?.running ? "running" : "")}>{browserLabel}</span>
                <small title={browser?.url || ""}>{browser?.running ? (browser.title || browser.url || "浏览器已打开") : "未打开"}</small>
              </span>
              <span className="bsp-browser-thumb">
                {browser?.running ? <img src={"/api/bots/" + bot.id + "/browser/frame?t=" + previewTick} alt="" /> : <><img src="/icons/seal-64.png" alt="" /><em>未打开</em></>}
              </span>
            </button>
            {!detected.length && <div className="bsp-hint">没有检测到可用的浏览器，请安装 Microsoft Edge 或 Google Chrome。</div>}
          </div>
        </section>

        <section className="bsp-section" data-section="mounts">
          <div className="bsp-label">能力</div>
          <div className="bsp-card bsp-mounts-card">
            <BotMounts compact value={bot} onToggle={(field, id, on) => save({ [field]: toggleMount(bot[field], id, on) })} />
          </div>
          <div className="bsp-card bsp-memory-toggle">
            <div className="bsp-row">
              <span>使用长期记忆</span>
              <button type="button" role="switch" aria-checked={bot.useLongTermMemory !== false} aria-label="使用长期记忆"
                className={"bsp-switch " + (bot.useLongTermMemory !== false ? "on" : "")}
                onClick={() => save({ useLongTermMemory: bot.useLongTermMemory === false })}><span /></button>
            </div>
            <div className="bsp-hint">关闭后，这个 Bot 不会读取或保存全局记忆和项目记忆。</div>
          </div>
          <div className="bsp-hint">打开后立即保存到这个 Bot。技能、MCP 和插件只对当前 Bot 生效。</div>
        </section>

        <section className="bsp-section">
          <div className="bsp-label">语音聊天</div>
          <div className="bsp-card">
            <div className="bsp-row">
              <span>语音</span>
              <select className="select-input bsp-select" aria-label="朗读语音" value={bot.voiceURI || ""}
                onChange={(e) => save({ voiceURI: e.target.value })}>
                <option value="">默认语音</option>
                {voices.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{v.name}（{v.lang}）</option>)}
              </select>
            </div>
            <div className="bsp-hint">{voices.length ? "开启顶部的朗读后，回复会用这个声音朗读。" : "当前浏览器没有可用的朗读语音。"}</div>
          </div>
        </section>
      </>}
    </div>
  </aside>;
}
