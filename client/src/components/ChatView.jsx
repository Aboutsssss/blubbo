import React, { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Mic, ArrowUp, Paperclip, Shield, Zap, Folder, Settings, Check, File } from "lucide-react";
import BotAvatar from "./BotAvatar.jsx";
import ProjectPicker from "./ProjectPicker.jsx";
import FloatingLayer from "./FloatingLayer.jsx";
import { useSlashMenu, SlashChips, renderSlashMessage } from "./SlashMenu.jsx";
import { SkinCommandMenu, parseSkinCommand } from "./SkinCommandMenu.jsx";
import { marked } from "marked";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  ImagePlus,
  Loader2,
  Menu,
  Plug,
  Puzzle,
  Send,
  Settings2,
  Sparkles,
  Square,
  Wrench,
  X,
  XCircle
} from "lucide-react";

marked.setOptions({ breaks: true, gfm: true });

import PetProgressCard from "./PetProgressCard.jsx";

function ToolCallCard({ tool }) {
  if (tool.result?.petCard) return <PetProgressCard card={tool.result.petCard} />;
  const [expanded, setExpanded] = useState(false);
  const sourceLabel =
    tool.source === "mcp" ? "MCP" :
    tool.source === "plugin" ? "插件" :
    tool.source === "skill" ? "技能" : tool.source === "memory" ? "记忆" : tool.source === "browser" ? "本地浏览器" : "工具";

  const sourceBadgeClass =
    tool.source === "mcp" ? "badge-accent" :
    tool.source === "plugin" ? "badge-success" :
    tool.source === "skill" ? "badge-warning" : "";

  const isRunning = tool.status === "running";

  return (
    <div className="tool-card">
      <div className="tool-card-header" onClick={() => setExpanded((v) => !v)}>
        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span className={`badge ${sourceBadgeClass}`}>{sourceLabel}</span>
        <span style={{ fontWeight: 600 }}>{tool.name}</span>
        {tool.sourceName && (
          <span style={{ color: "var(--text-dim)", fontSize: 11.5 }}>({tool.sourceName})</span>
        )}
        <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 5 }}>
          {tool.durationMs > 0 && (
            <span style={{ color: "var(--text-dim)", fontSize: 11 }}>{tool.durationMs}ms</span>
          )}
          {isRunning ? (
            <Loader2 size={14} style={{ color: "var(--accent)" }} />
          ) : tool.isError ? (
            <XCircle size={14} style={{ color: "var(--danger)" }} />
          ) : (
            <CheckCircle2 size={14} style={{ color: "var(--success)" }} />
          )}
        </span>
      </div>
      {expanded && (
        <div className="tool-card-body">
          <div>
            <div style={{ fontSize: 11, color: "var(--text-dim)", marginBottom: 4 }}>调用参数</div>
            <pre className="tool-pre">{JSON.stringify(tool.arguments || {}, null, 2)}</pre>
          </div>
          {!isRunning && (
            <div>
              <div style={{ fontSize: 11, color: "var(--text-dim)", marginBottom: 4 }}>返回结果</div>
              <pre className="tool-pre">
                {typeof tool.result === "string"
                  ? tool.result
                  : JSON.stringify(tool.result ?? null, null, 2)}
              </pre>
              {tool.result && typeof tool.result === "object" && tool.result.screenshotUrl && (
                <img className="computer-shot" src={tool.result.screenshotUrl} alt="屏幕截图" />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function ChatView({
  floatingNav = null,
  bot,
  bots,
  models,
  conversation,
  selectedModelId,
  onSelectModel,
  streaming,
  streamingText,
  streamingTools,
  onSendMessage,
  onStopStreaming,
  onOpenSettings,
  onOpenMobileMenu,
  mediaProgress,
  settings,
  onConversationPatch,
  approval,
  onApproval,
  projects = [],
  currentProjectId = null,
  onSelectProject,
  onProjectsChanged,
  onBotSaved
}) {
  const [input, setInput] = useState("");
  useEffect(() => {
    const id = conversation?.id;
    if (!id) return;
    const draft = sessionStorage.getItem("blubbo-draft-" + id);
    if (draft) {
      sessionStorage.removeItem("blubbo-draft-" + id);
      setInput(draft);
    }
  }, [conversation?.id]);
  const [listening, setListening] = useState(false);
  const [speechError, setSpeechError] = useState("");
  const recognitionRef = useRef(null);
  useEffect(() => () => recognitionRef.current?.abort(), []);

  function toggleListening() {
    setSpeechError("");
    if (listening) { recognitionRef.current?.stop(); return; }
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) { setSpeechError("当前浏览器不支持语音输入，请使用支持语音识别的 Chrome 或 Edge。"); return; }
    const recognition = new Recognition();
    recognition.lang = "zh-CN";
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.onresult = (e) => {
      const text = Array.from(e.results).map((r) => r[0].transcript).join("");
      setInput((prev) => prev + text);
    };
    recognition.onerror = (e) => setSpeechError(e.error === "not-allowed" ? "麦克风权限被拒绝" : "语音输入失败：" + e.error);
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    try { recognition.start(); setListening(true); }
    catch { setSpeechError("无法启动语音输入"); }
  }
  const [images, setImages] = useState([]);
  const [docs, setDocs] = useState([]);
  const [mode, setMode] = useState("chat");
  const [plusMenu, setPlusMenu] = useState(false);
  const plusAnchor = useRef(null);
  const permAnchor = useRef(null);
  const modelAnchor = useRef(null);
  const [permMenu, setPermMenu] = useState(false);
  const [modelMenu, setModelMenu] = useState(false);
  const [modelTab, setModelTab] = useState("default");
  const [folderPicker, setFolderPicker] = useState(null);
  const [dragActive, setDragActive] = useState(false);
  const [previewImage, setPreviewImage] = useState(null);
  const bottomRef = useRef(null);
  const fileInputRef = useRef(null);
  const composerRef = useRef(null);
  const textareaRef = useRef(null);
  const slash = useSlashMenu({
    input, setInput, botId: bot?.id, bot, onBotSaved, textareaRef,
    resetKey: conversation?.id || "new"
  });

  useEffect(() => {
    if (!plusMenu && !permMenu && !modelMenu) return;
    const close = (e) => {
      if (composerRef.current && !composerRef.current.contains(e.target) && !e.target.closest?.(".floating-layer")) {
        setPlusMenu(false); setPermMenu(false); setModelMenu(false);
      }
    };
    const esc = (e) => {
      if (e.key === "Escape") { setPlusMenu(false); setPermMenu(false); setModelMenu(false); }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [plusMenu, permMenu, modelMenu]);

  const currentModel = useMemo(
    () => models.find((m) => m.id === selectedModelId) || models[0],
    [models, selectedModelId]
  );
  const supportsVision = Boolean(currentModel?.capabilities?.vision);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [conversation?.messages?.length, streamingText, streamingTools?.length]);

  const readFilesAsImages = async (fileList) => {
    const all = Array.from(fileList || []);
    const docsIn = all.filter((f) => !f.type.startsWith("image/"));
    if (docsIn.length) {
      const loadedDocs = await Promise.all(docsIn.slice(0, 6).map((file) => new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve({ name: file.name, mimeType: file.type || "application/octet-stream", dataUrl: reader.result });
        reader.readAsDataURL(file);
      })));
      setDocs((prev) => [...prev, ...loadedDocs].slice(0, 6));
    }
    const files = all.filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    const loaded = await Promise.all(
      files.slice(0, 6).map(
        (file) =>
          new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = () =>
              resolve({
                name: file.name,
                mimeType: file.type,
                dataUrl: reader.result
              });
            reader.readAsDataURL(file);
          })
      )
    );
    setImages((prev) => [...prev, ...loaded].slice(0, 6));
  };

  const handleSend = () => {
    if (streaming) return;
    const text = input.trim();
    if (parseSkinCommand(text)) return;
    if (!text && images.length === 0 && docs.length === 0) return;
    onSendMessage({ content: text, images, attachments: docs, mode: "chat", modelId: currentModel?.id });
    setInput("");
    setImages([]);
    setDocs([]);
    setMode("chat");
  };

  const handleKeyDown = (e) => {
    if (/^\s*\/skin/i.test(input)) { if (e.key === "Escape") setInput(""); return; }
    if (slash.onKeyDown(e)) return;
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSend();
    }
  };

  const handlePaste = (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imgFiles = [];
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        const f = item.getAsFile();
        if (f) imgFiles.push(f);
      }
    }
    if (imgFiles.length) {
      readFilesAsImages(imgFiles);
    }
  };


  const permission = conversation?.permissionMode || settings?.defaultPermissionMode || "auto";
  const effort = conversation?.reasoningEffort || settings?.reasoningEffort || "medium";
  const permissionLabel = (m) => m === "ask" ? "每次询问" : m === "full" ? "完全访问" : "自动审批";
  const effortLabel = (m) => m === "low" ? "低" : m === "high" ? "高" : "中";
  const chatModels = models.filter((m) => (m.modelType || "chat") === "chat");
  const defaults = [];
  const pushDefault = (id, role) => { const m = models.find((x) => x.id === id); if (m && !defaults.some((d) => d.id === m.id)) defaults.push({ ...m, _role: role }); };
  pushDefault(bot?.defaultModelId, "对话");
  pushDefault(bot?.visionModelId || settings?.defaultVisionModelId, "视觉");
  pushDefault(bot?.imageModelId || settings?.defaultImageModelId, "生图");
  pushDefault(bot?.videoModelId || settings?.defaultVideoModelId, "生视频");
  if (!defaults.length && chatModels[0]) defaults.push(chatModels[0]);
  const modelChoices = modelTab === "default" ? defaults : models;

  const choosePermission = async (mode) => {
    setPermMenu(false);
    await onConversationPatch?.({ permissionMode: mode });
  };
  const openFolderPicker = async () => {
    const res = await fetch("/api/fs/dirs");
    const data = await res.json();
    setFolderPicker(data);
  };
  const browseFolder = async (dir) => {
    const res = await fetch("/api/fs/dirs?path=" + encodeURIComponent(dir));
    const data = await res.json();
    if (res.ok) setFolderPicker(data);
  };
  const chooseFolder = async () => {
    if (!folderPicker?.path) return;
    await onConversationPatch?.({ workspacePath: folderPicker.path });
    setFolderPicker(null);
  };

  const messages = conversation?.messages || [];

  return (
    <div className={"main-area" + (floatingNav ? " has-floating-nav" : "")}>
      {floatingNav}
      {/* Messages */}
      <div className="messages-container">
        {messages.length === 0 && !streaming ? (
          <div className="welcome-box">
            <h1 className="hero-title">BLUBBO</h1>
            <p className="hero-subtitle">提出问题、上传图片，或让智能体调用技能与工具帮你完成任务。</p>
          </div>
        ) : (
          <>
            {messages.map((msg) => (
              <div key={msg.id} className={`msg-row ${msg.role}`}>
                {msg.role !== "user" && <div className="msg-avatar msg-avatar-bot">
                  <BotAvatar bot={bots?.find(b => b.id === msg.botId) || bot} size={34} />
                </div>}
                <div className="msg-body">
                  {msg.role === "assistant" && Array.isArray(msg.toolCalls) && msg.toolCalls.length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {msg.toolCalls.map((tc) => (
                        <ToolCallCard key={tc.id} tool={tc} />
                      ))}
                    </div>
                  )}
                  <div className="msg-bubble">
                    {Array.isArray(msg.images) && msg.images.length > 0 && (
                      <div className="msg-images">
                        {msg.images.map((img, i) => (
                          <img
                            key={i}
                            src={img.dataUrl}
                            alt={img.name || "上传图片"}
                            className="msg-image-thumb"
                            onClick={() => setPreviewImage(img.dataUrl)}
                          />
                        ))}
                      </div>
                    )}
                    
                    {Array.isArray(msg.attachments) && msg.attachments.length > 0 && (
                      <div className="msg-attachments">
                        {msg.attachments.map((a) => (
                          <a key={a.fileId} className="msg-attachment" href={a.url + "?download=1"}>{a.name}{a.extractNote ? " · " + a.extractNote : a.extracted ? " · 已提取文字" : ""}</a>
                        ))}
                      </div>
                    )}
                    {Array.isArray(msg.media) && msg.media.length > 0 && (
                      <div className="msg-media">
                        {msg.media.map((m) => m.kind === "video" ? (
                          <video key={m.fileId} className="msg-video" src={m.url} controls preload="metadata" />
                        ) : (
                          <img key={m.fileId} className="msg-generated-image" src={m.url} alt={m.name} onClick={() => setPreviewImage(m.url)} />
                        ))}
                      </div>
                    )}
                    {msg.visionNote && <div className="ws-muted" style={{fontSize:12}}>{msg.visionNote}</div>}

                    {msg.role === "assistant" ? (
                      <div
                        className="markdown-body"
                        dangerouslySetInnerHTML={{ __html: marked.parse(msg.content || "") }}
                      />
                    ) : (
                      <div style={{ whiteSpace: "pre-wrap" }}>{renderSlashMessage(msg.content)}</div>
                    )}
                  </div>
                  <div className="msg-meta">
                    {msg.modelName && <span>{msg.modelName}</span>}
                    {msg.createdAt && (
                      <span>
                        {new Date(msg.createdAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))}

            {streaming && (
              <div className="msg-row assistant">
                <div className="msg-avatar msg-avatar-bot"><BotAvatar bot={bot} size={34} /></div>
                <div className="msg-body">
                  {streamingTools.length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {streamingTools.map((tc) => (
                        <ToolCallCard key={tc.id} tool={tc} />
                      ))}
                    </div>
                  )}
                  <div className="msg-bubble">
                    {streamingText ? (
                      <div
                        className="markdown-body"
                        dangerouslySetInnerHTML={{ __html: marked.parse(streamingText) }}
                      />
                    ) : (
                      <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--text-muted)" }}>
                        <Loader2 size={15} />
                        <span>思考与调用工具中…</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
        
            {streaming && mediaProgress && mediaProgress.status !== "done" && (
              <div className="media-progress" role="status">
                <div className="media-progress-label">{mediaProgress.message || "正在生成…"}{mediaProgress.modelName ? " · " + mediaProgress.modelName : ""}</div>
                <div className="media-progress-bar"><span style={{ width: Math.max(4, Math.min(100, mediaProgress.progress || 8)) + "%" }} /></div>
              </div>
            )}

        <div ref={bottomRef} />
      </div>


      {approval && (
        <div className="approval-card" role="dialog" aria-label="操作审批">
          <strong>需要你的批准</strong>
          <p>{approval.summary}</p>
          <div className="approval-actions">
            <button type="button" className="btn btn-primary" onClick={() => onApproval?.("allow")}>允许</button>
            <button type="button" className="btn" onClick={() => onApproval?.("deny")}>拒绝</button>
            <button type="button" className="btn" onClick={() => onApproval?.("always")}>本次会话总是允许</button>
          </div>
        </div>
      )}

      {/* Composer */}
      <div className="composer-wrap">
        <div
          ref={composerRef}
          className={`composer-box ${dragActive ? "drag-active" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            readFilesAsImages(e.dataTransfer.files);
          }}
        >
            {streaming && settings?.computerControlEnabled === true && (
              <div className="computer-stop-row">
                <button type="button" className="computer-stop" onClick={() => { fetch("/api/computer/stop", { method: "POST" }).catch(() => {}); onStopStreaming?.(); }}>紧急停止 (Esc)</button>
                <span>电脑操控会控制真实的鼠标和键盘</span>
              </div>
            )}
          {(conversation?.workspacePath || (!conversation && currentProjectId)) && (
            <div className="composer-docs"><span className="composer-doc-chip" title={conversation?.workspacePath || projects.find((p) => p.id === currentProjectId)?.folderPath || ""}><Folder size={12} />{projects.find((p) => p.id === currentProjectId)?.name || (conversation?.workspacePath || "").split(/[\\/]/).filter(Boolean).pop() || conversation?.workspacePath}<button type="button" aria-label="移除工作区" disabled={streaming} onClick={async () => { try { if (currentProjectId) await onSelectProject(null); else await onConversationPatch?.({ workspacePath: "" }); } catch (e) { window.alert(e.message); } }}>×</button></span></div>
          )}
          {docs.length > 0 && (
            <div className="composer-docs">
              {docs.map((d, i) => (
                <span key={i} className="composer-doc-chip">{d.name}
                  <button type="button" onClick={() => setDocs((prev) => prev.filter((_, idx) => idx !== i))}>×</button>
                </span>
              ))}
            </div>
          )}
          {images.length > 0 && (
            <div className="composer-images">
              {images.map((img, i) => (
                <div key={i} className="composer-img-chip">
                  <img src={img.dataUrl} alt={img.name} />
                  <button
                    className="composer-img-remove"
                    onClick={() => setImages((prev) => prev.filter((_, idx) => idx !== i))}
                  >
                    <X size={11} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/^\s*\/skin/i.test(input) ? null : slash.menu}
          <SkinCommandMenu input={input} onDone={() => setInput("")} />
          <SlashChips text={input} onRemove={slash.removeChip} />
          {speechError && <div className="ws-error" role="status">{speechError}</div>}
          <div className="composer-line">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,.pdf,.txt,.md,.csv,.json,.docx,text/*"
              multiple
              style={{ display: "none" }}
              onChange={(e) => { readFilesAsImages(e.target.files); e.target.value = ""; }}
            />
            <div className="composer-pop-wrap" ref={plusAnchor}>
              <button type="button" className="icon-btn composer-add" title="添加" aria-label="添加" onClick={() => { setPermMenu(false); setModelMenu(false); setPlusMenu((v) => !v); }}>
                <Plus size={20} />
              </button>
              {plusMenu && (
                <FloatingLayer anchorRef={plusAnchor} open={plusMenu} placement="top-start" className="composer-popover plus-menu">
                  <button type="button" onClick={() => { setPlusMenu(false); fileInputRef.current?.click(); }}><File size={14} />添加文件</button>
                  <button type="button" onClick={() => { setPlusMenu(false); openFolderPicker(); }}><Folder size={14} />添加文件夹</button>
                </FloatingLayer>
              )}
            </div>
            <button type="button" className="icon-btn" title="附加文件" aria-label="附加文件" onClick={() => fileInputRef.current?.click()}><Paperclip size={17} /></button>
            <ProjectPicker projects={projects} currentProjectId={currentProjectId} bots={bots} disabled={streaming}
              onSelect={onSelectProject} onProjectsChanged={onProjectsChanged} />
            <div className="composer-pop-wrap" ref={permAnchor}>
              <button type="button" className={"composer-pill permission-pill " + (permission === "full" ? "full" : "")} aria-label="权限模式" onClick={() => { setPlusMenu(false); setModelMenu(false); setPermMenu((v) => !v); }}>
                <Shield size={14} /><span>{permissionLabel(permission)}</span><ChevronDown size={13} />
              </button>
              {permMenu && (
                <FloatingLayer anchorRef={permAnchor} open={permMenu} placement="top-start" className="composer-popover perm-menu">
                  <button type="button" onClick={() => choosePermission("ask")}><strong>每次询问</strong><small>执行命令、修改 Workspace 外文件或访问网络前，始终询问</small>{permission === "ask" && <Check size={15} className="perm-check" />}</button>
                  <button type="button" onClick={() => choosePermission("auto")}><strong>自动审批</strong><small>仅在检测到潜在风险时询问</small>{permission === "auto" && <Check size={15} className="perm-check" />}</button>
                  <button type="button" className="danger-choice" onClick={() => choosePermission("full")}><strong>完全访问</strong><small>不再询问，可自由访问你的文件、终端和网络</small>{permission === "full" && <Check size={15} className="perm-check" />}</button>
                </FloatingLayer>
              )}
            </div>
            <textarea ref={textareaRef} className="composer-textarea" aria-label="发送消息" placeholder="输入消息，/ 使用技能、插件或 MCP…"
              value={input} onChange={(e) => { setInput(e.target.value); slash.onChange(e); }}
              onSelect={slash.sync} onClick={slash.sync}
              onKeyDown={handleKeyDown} onPaste={handlePaste} rows={1} />
            <div className="composer-spacer" />
            <div className="composer-pop-wrap" ref={modelAnchor}>
              <button type="button" className="composer-pill" aria-label="选择模型" onClick={() => { setPlusMenu(false); setPermMenu(false); setModelMenu((v) => !v); }}>
                <Zap size={14} /><span>{currentModel?.displayName || "选择模型"}</span><span className="effort-label">{effortLabel(effort)}</span><ChevronDown size={13} />
              </button>
              {modelMenu && (
                <FloatingLayer anchorRef={modelAnchor} open={modelMenu} placement="top-end" className="composer-popover model-popover">
                  <div className="seg">
                    <button type="button" className={modelTab === "default" ? "active" : ""} onClick={() => setModelTab("default")}>默认</button>
                    <button type="button" className={modelTab === "custom" ? "active" : ""} onClick={() => setModelTab("custom")}>自定义</button>
                  </div>
                  <div className="model-list">
                    {modelChoices.map((m) => (
                      <button type="button" key={m.id + (m._role || "")} className={"model-option " + (currentModel?.id === m.id ? "selected" : "")} onClick={() => { onSelectModel(m.id); setModelMenu(false); }}>
                        <Zap size={14} /><span>{m._role ? m._role + " · " : ""}{m.displayName}</span>
                      </button>
                    ))}
                  </div>
                  <div className="effort-row">
                    <span>推理强度</span>
                    {[["low","低"],["medium","中"],["high","高"]].map(([id, label]) => (
                      <button type="button" key={id} className={effort === id ? "active" : ""} onClick={() => { setEffort(id); onConversationPatch?.({ reasoningEffort: id }); }}>{label}</button>
                    ))}
                  </div>
                  <button type="button" className="model-manage" onClick={() => { setModelMenu(false); onOpenSettings?.("models"); }}><Settings size={14} />模型管理</button>
                </FloatingLayer>
              )}
            </div>
            <button type="button" className={"icon-btn " + (listening ? "listening" : "")}
              title={listening ? "停止语音输入" : "语音输入"} aria-label="语音输入" onClick={toggleListening}>
              <Mic size={18} />
            </button>
            {streaming ? (
              <button className="round-send" title="停止生成" aria-label="停止生成" onClick={onStopStreaming}><Square size={12}/></button>
            ) : (
              <button className="round-send" title="发送" aria-label="发送" onClick={handleSend}
                disabled={!input.trim() && images.length === 0}><ArrowUp size={17}/></button>
            )}
          </div>
        </div>
      </div>


      {folderPicker && (
        <div className="file-lightbox" onClick={() => setFolderPicker(null)}>
          <div className="file-lightbox-body folder-picker" onClick={(e) => e.stopPropagation()}>
            <div className="ws-between"><strong>选择工作区文件夹</strong><button className="btn btn-sm" onClick={() => setFolderPicker(null)}>关闭</button></div>
            <div className="folder-path">{folderPicker.isRoot ? "此电脑" : folderPicker.path}</div>
            <div className="project-browser-nav">
              {folderPicker.parent && <button className="btn btn-sm" onClick={() => browseFolder(folderPicker.parent)}>上一级</button>}
              {folderPicker.platform === "win32" && <button className="btn btn-sm" onClick={() => browseFolder("__windows_drives__")}>此电脑</button>}
            </div>
            <div className="folder-list">
              {(folderPicker.dirs || []).map((d) => <button type="button" key={d.path} onClick={() => browseFolder(d.path)}><Folder size={14} />{d.name}</button>)}
              {(folderPicker.dirs || []).length === 0 && <div className="ws-muted">没有子文件夹</div>}
            </div>
            <button className="btn btn-primary" disabled={!folderPicker.path} onClick={chooseFolder}>使用此文件夹</button>
          </div>
        </div>
      )}

      {/* Fullscreen Image Lightbox */}
      {previewImage && (
        <div
          onClick={() => setPreviewImage(null)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.8)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 200,
            padding: 24
          }}
        >
          <img
            src={previewImage}
            alt="预览"
            style={{ maxWidth: "90vw", maxHeight: "90vh", borderRadius: 12 }}
          />
        </div>
      )}
    </div>
  );
}
