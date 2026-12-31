import React, { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Mic, ArrowUp, Paperclip, Shield, Zap, Folder, Settings, Check, File, ListChecks } from "lucide-react";
import BotAvatar from "./BotAvatar.jsx";
import { openReview } from "../reviewEvents.js";
import ContextMeter from "./ContextMeter.jsx";
import { CostMeter, CostBanner } from "./CostMeter.jsx";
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

import GeneratedFiles from "./GeneratedFiles.jsx";
import ActivityTimeline, { Shimmer } from "./ActivityTimeline.jsx";
import { useMentionMenu, MentionMenu } from "./MentionMenu.jsx";
import { FileChangesCard } from "./FileChangesCard.jsx";
import { PlanActionCard, TodoListCard } from "./PlanTodoCard.jsx";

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
  streamingActivity,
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
  onBotSaved,
  todos = [],
  queuedMessages = [],
  onEnqueueMessage,
  onReloadConversation,
  onToast
}) {
  const [input, setInput] = useState("");
  const [mentions, setMentions] = useState([]);
  const [planMode, setPlanMode] = useState(false);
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
    resetKey: conversation?.id || "new",
    conversationId: conversation?.id || "",
    projectId: conversation?.projectId || currentProjectId || ""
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
  }, [conversation?.messages?.length, streamingText, streamingTools?.length, streamingActivity?.steps?.length]);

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

  const mentionMenu = useMentionMenu({
    conversationId: conversation?.id,
    text: input,
    setText: setInput,
    textareaRef,
    onPick: (item) => {
      setMentions((prev) => prev.some((m) => m.id === item.id) ? prev : [...prev, item]);
    }
  });

  const handleSend = (queueMode = null) => {
    const text = input.trim();
    const compactCommand = /^\/compact(?:\s+([\s\S]*))?$/i.exec(text);
    if (compactCommand) {
      window.dispatchEvent(new CustomEvent("blubbo-compact", { detail: { conversationId: conversation?.id, instructions: (compactCommand[1] || "").trim() } }));
      if (!conversation?.id) onToast?.("当前还没有可压缩的对话");
      setInput("");
      return;
    }
    const reviewCommand = /^\/review(?:\s+([\s\S]*))?$/i.exec(text);
    if (reviewCommand) {
      const arg = (reviewCommand[1] || "").trim();
      const conversationScope = ["conversation", "对话", "本次对话"].includes(arg);
      openReview({
        conversationId: conversation?.id || undefined,
        projectId: !conversation && currentProjectId ? currentProjectId : undefined,
        botId: bot?.id || undefined,
        modelId: currentModel?.id || undefined,
        scope: { type: conversationScope ? "conversation" : "uncommitted" },
        instructions: conversationScope ? "" : arg,
        commandArg: conversationScope ? "" : arg
      });
      setInput("");
      return;
    }
    if (parseSkinCommand(text)) return;
    if (!text && images.length === 0 && docs.length === 0 && mentions.length === 0) return;
    if (streaming) {
      onEnqueueMessage?.({ content: text, mode: queueMode || "queue", mentions, images, attachments: docs });
      setInput("");
      setMentions([]);
      setImages([]);
      setDocs([]);
      return;
    }
    onSendMessage({ content: text, images, attachments: docs, mentions, mode: "chat", planMode, modelId: currentModel?.id });
    setInput("");
    setImages([]);
    setDocs([]);
    setMentions([]);
    setMode("chat");
  };

  const handleKeyDown = (e) => {
    if (/^\s*\/skin/i.test(input)) { if (e.key === "Escape") setInput(""); return; }
    if (mentionMenu.onKeyDown(e)) return;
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
                  {msg.role === "assistant" && msg.isPlan && (
                    <PlanActionCard
                      disabled={streaming}
                      onExecute={() => {
                        setPlanMode(false);
                        onSendMessage({ content: "请按照上面的计划开始执行，并使用任务清单记录进度。", mode: "chat", planMode: false, modelId: currentModel?.id });
                      }}
                      onModify={() => {
                        setPlanMode(true);
                        setInput("请修改上面的计划：");
                        textareaRef.current?.focus();
                      }}
                    />
                  )}
                  {msg.role === "assistant" && msg.checkpoint && (
                    <FileChangesCard
                      conversationId={conversation?.id}
                      messageId={msg.id}
                      checkpoint={msg.checkpoint}
                      onReverted={onReloadConversation}
                      onToast={onToast}
                    />
                  )}
                  {conversation?.id && msg.id && !streaming && (
                    <button type="button" className="btn btn-sm msg-fork" onClick={async () => {
                      try {
                        const res = await fetch("/api/conversations/" + encodeURIComponent(conversation.id) + "/fork", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ messageId: msg.id })
                        });
                        const data = await res.json();
                        if (!res.ok) throw new Error(data.error || "分叉失败");
                        window.dispatchEvent(new CustomEvent("blubbo-open-conversation", { detail: { id: data.id, isGroup: Boolean(data.isGroup) } }));
                        onToast?.("已从这条消息创建分叉对话");
                      } catch (err) {
                        onToast?.(err.message || "分叉失败");
                      }
                    }}>从此处分叉</button>
                  )}
                  {msg.role === "assistant" && <ActivityTimeline message={msg} />}
                  {msg.role === "assistant" && <GeneratedFiles message={msg} />}
                </div>
              </div>
            ))}

            {streaming && (
              <div className="msg-row assistant">
                <div className="msg-avatar msg-avatar-bot"><BotAvatar bot={bot} size={34} /></div>
                <div className="msg-body">
                  <div className="msg-bubble">
                    {streamingText ? (
                      <div
                        className="markdown-body"
                        dangerouslySetInnerHTML={{ __html: marked.parse(streamingText) }}
                      />
                    ) : (
                      <Shimmer>{streamingActivity?.status || "正在思考"}</Shimmer>
                    )}
                  </div>
                  <TodoListCard todos={todos} />
                  <ActivityTimeline live activity={streamingActivity} hideStatus={!streamingText} />
                  <GeneratedFiles activity={streamingActivity} />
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
        <div className="approval-card" role="dialog" aria-label="操作审批" data-testid="approval-card">
          <strong>需要你的批准{approval.categoryLabel ? " · " + approval.categoryLabel : ""}{approval.toolName ? " (" + approval.toolName + ")" : ""}</strong>
          <p>{approval.summary}</p>
          {approval.diff?.lines?.length > 0 && (
            <pre className="approval-diff-preview">
              {approval.diff.lines.slice(0, 40).map((l) => (l.type === "add" ? "+" : l.type === "del" ? "-" : " ") + (l.text ?? "")).join("\n")}
            </pre>
          )}
          <div className="approval-actions">
            <button type="button" className="btn btn-primary" onClick={() => onApproval?.("allow")}>仅这一次</button>
            <button type="button" className="btn" onClick={() => onApproval?.("allow_tool")}>这个工具本会话都允许</button>
            <button type="button" className="btn" onClick={() => onApproval?.("deny")}>拒绝</button>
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

          <MentionMenu menu={mentionMenu} />
          {mentions.length > 0 && (
            <div className="mention-chips">
              {mentions.map((m) => (
                <span key={m.id} className="mention-chip">@{m.name}<button type="button" onClick={() => setMentions((prev) => prev.filter((x) => x.id !== m.id))}>×</button></span>
              ))}
            </div>
          )}
          {queuedMessages.length > 0 && (
            <div className="queue-chips" data-testid="queue-chips">
              {queuedMessages.map((q) => (
                <span key={q.id} className="queue-chip">排队中：{String(q.content || "").slice(0, 32)}</span>
              ))}
            </div>
          )}
          {/^\s*\/skin/i.test(input) ? null : slash.menu}
          <SkinCommandMenu input={input} onDone={() => setInput("")} />
          <SlashChips text={input} onRemove={slash.removeChip} />
          {speechError && <div className="ws-error" role="status">{speechError}</div>}
          <CostBanner conversation={conversation} streaming={streaming} onOpenSettings={onOpenSettings} />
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
            <button type="button" className={"plan-toggle-btn" + (planMode ? " active" : "")} title="计划模式：只读分析并生成执行计划" aria-pressed={planMode} onClick={() => setPlanMode((v) => !v)}>
              <ListChecks className="forest-plan-icon" size={15} aria-hidden="true" />
              计划模式
            </button>
            <textarea ref={textareaRef} className="composer-textarea" aria-label="发送消息" placeholder={streaming ? "正在工作中…可输入消息点击「排队」或「插话」" : "输入消息，@ 引用文件，/ 使用技能或插件…"}
              value={input} onChange={(e) => { setInput(e.target.value); slash.onChange(e); mentionMenu.detect(e.target.value, e.target.selectionStart); }}
              onSelect={(e) => { slash.sync(e); mentionMenu.detect(e.target.value, e.target.selectionStart); }} onClick={(e) => { slash.sync(e); mentionMenu.detect(e.target.value, e.target.selectionStart); }}
              onKeyDown={handleKeyDown} onPaste={handlePaste} rows={1} />
            <div className="composer-spacer" />
            <CostMeter conversation={conversation} streaming={streaming} onOpenSettings={onOpenSettings} />
            <ContextMeter conversation={conversation} modelId={currentModel?.id} streaming={streaming} onToast={onToast} onOpenSettings={onOpenSettings} />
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
              <>
                {input.trim() && (
                  <>
                    <button type="button" className="btn-xs" title="等当前任务完成后自动发送" onClick={() => handleSend("queue")}>排队</button>
                    <button type="button" className="btn-xs" title="下一步立即注入给智能体" onClick={() => handleSend("steer")}>插话</button>
                  </>
                )}
                <button className="round-send" title="停止生成" aria-label="停止生成" onClick={onStopStreaming}><Square size={12}/></button>
              </>
            ) : (
              <button className="round-send" title="发送" aria-label="发送" onClick={() => handleSend()}
                disabled={!input.trim() && images.length === 0 && docs.length === 0 && mentions.length === 0}><ArrowUp size={17}/></button>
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
          className="image-lightbox"
          onClick={() => setPreviewImage(null)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.8)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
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
