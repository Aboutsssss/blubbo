import { createPortal } from "react-dom";
import { marked } from "marked";
import BotMounts, { toggleMount } from "./BotMounts.jsx";
import React, { useEffect, useRef, useState } from "react";
import BotAvatar from "./BotAvatar.jsx";
import BotAvatarEditor from "./BotAvatarEditor.jsx";
import {
  ArrowLeft,
  Bot,
  Cpu,
  Eye,
  Palette,
  Plug,
  Plus,
  Puzzle,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  Wrench
} from "lucide-react";

const PROVIDER_PRESETS = [
  { label: "OpenAI", providerType: "openai", providerName: "OpenAI", baseUrl: "https://api.openai.com/v1", modelName: "gpt-4o", vision: true },
  { label: "OpenRouter", providerType: "openai", providerName: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", modelName: "openai/gpt-4o-mini", vision: true },
  { label: "DeepSeek", providerType: "openai", providerName: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", modelName: "deepseek-chat", vision: false },
  { label: "通义千问 (Qwen)", providerType: "openai", providerName: "Qwen", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", modelName: "qwen-vl-max", vision: true },
  { label: "xAI (Grok)", providerType: "openai", providerName: "xAI", baseUrl: "https://api.x.ai/v1", modelName: "grok-2-vision-1212", vision: true },
  { label: "Ollama 本地", providerType: "openai", providerName: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", modelName: "llama3.2-vision", vision: true },
  { label: "Anthropic Claude", providerType: "anthropic", providerName: "Anthropic", baseUrl: "https://api.anthropic.com/v1", modelName: "claude-3-5-sonnet-20241022", vision: true },
  { label: "Google Gemini", providerType: "gemini", providerName: "Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", modelName: "gemini-2.0-flash", vision: true },
  { label: "火山方舟 豆包 对话", providerType: "openai", providerName: "火山方舟", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", modelName: "doubao-seed-2-2-turbo-261215", vision: true },
  { label: "火山方舟 Agent Plan 对话", providerType: "openai", providerName: "火山方舟 Agent Plan", baseUrl: "https://ark.cn-beijing.volces.com/api/plan/v3", modelName: "doubao-seed-2-2-turbo-261215", vision: true }
];


function automaticModelName(prev) {
  const name = String(prev.displayName || "").trim();
  if (!name || name === prev.modelName) return true;
  if (PROVIDER_PRESETS.some((p) => name === p.label + " (" + p.modelName + ")")) return true;
  if (prev.modelName && name.endsWith(" (" + prev.modelName + ")")) return true;
  return ["OpenAI 生图", "xAI 生图", "SiliconFlow 生图", "OpenAI 视频", "Replicate 视频", "fal 视频", "通用视频任务"].includes(name)
    || /^火山方舟.*(?:对话|生图|生视频)/.test(name);
}

export default function SettingsView({
  tab,
  primaryBotId,
  createBotRequest = 0,
  editBotRequest = null,
  onChangeTab,
  onBack,
  theme,
  onToggleTheme,
  dataDir,
  models,
  bots,
  skills,
  mcpServers,
  plugins,
  actions,
  embedded = false,
  settings,
  onSaveSettings
}) {
  // --- Models Form ---
  const emptyModel = {
    id: null,
    displayName: "",
    providerType: "openai",
    providerName: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "",
    modelName: "",
    capabilities: { text: true, vision: false, tools: true },
    modelType: "chat",
    mediaFormat: "openai-images",
    mediaConfig: {}
  };
  const [modelForm, setModelForm] = useState(emptyModel);
  const [showModelForm, setShowModelForm] = useState(false);
  const [detect, setDetect] = useState({ loading: false, open: false, models: [], error: "", hint: "", query: "", source: "" });
  const detectModels = async () => {
    setDetect((d) => ({ ...d, loading: true, open: true, error: "", hint: "" }));
    try {
      const res = await fetch("/api/models/detect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseUrl: modelForm.baseUrl, apiKey: modelForm.apiKey, providerType: modelForm.providerType, providerName: modelForm.providerName, id: modelForm.id || undefined })
      });
      const data = await res.json().catch(() => ({}));
      setDetect((d) => ({ ...d, loading: false, open: true, models: data.models || [], error: data.ok ? "" : (data.error || "获取模型失败"), hint: data.hint || "", source: data.source || "", query: "" }));
    } catch (err) {
      setDetect((d) => ({ ...d, loading: false, open: true, models: [], error: "获取模型失败：" + err.message }));
    }
  };
  const pickDetected = (m) => {
    setModelForm((prev) => {
      const next = { ...prev, modelName: m.id };
      if (automaticModelName(prev)) {
        if (!prev.displayName || prev.displayName === prev.modelName) next.displayName = m.id;
        else if (m.kind === "image" || m.kind === "video") {
          const provider = prev.providerName || "";
          next.displayName = (provider ? provider + " " : "") + (m.kind === "image" ? "生图" : "生视频") + " (" + m.id + ")";
        } else {
          next.displayName = (prev.providerName || "模型") + " (" + m.id + ")";
        }
      }
      const ark = /volces\.com/i.test(prev.baseUrl || "");
      if (m.kind === "image") { next.modelType = "image"; next.mediaFormat = ark || /seedream/i.test(m.id) ? "ark-images" : "openai-images"; }
      else if (m.kind === "video") { next.modelType = "video"; next.mediaFormat = ark || /seedance/i.test(m.id) ? "ark-video" : "openai-videos"; }
      else if (m.kind === "chat") { next.modelType = "chat"; next.capabilities = { ...(prev.capabilities || {}), text: true, vision: Boolean(m.vision), tools: prev.capabilities?.tools !== false }; }
      return next;
    });
    setDetect((d) => ({ ...d, open: false }));
  };


  // --- Bots Form ---
  const emptyBot = {
    id: null,
    name: "",
    avatar: "🤖",
    avatarShape: "",
    description: "",
    systemPrompt: "",
    defaultModelId: models[0]?.id || "",
    enabledSkillIds: [],
    enabledMcpIds: [],
    enabledPluginIds: ["web-search", "web-fetch", "office-pptx", "office-xlsx", "office-docx", "office-pdf"],
    temperature: 0.7,
    maxSteps: 50
  };
  const [botForm, setBotForm] = useState(emptyBot);
  const [showBotForm, setShowBotForm] = useState(false);
  const [botBaseline, setBotBaseline] = useState("");
  useEffect(() => {
    if (!showBotForm) return;
    setBotBaseline(JSON.stringify(botForm));
  }, [showBotForm, botForm.id, botForm.draftId]);
  const botDirty = showBotForm && botBaseline !== "" && JSON.stringify(botForm) !== botBaseline;

  useEffect(() => {
    if (createBotRequest > 0) {
      setBotForm({ ...emptyBot, draftId: "bot_" + Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join(""), defaultModelId: models[0]?.id || "" });
      setShowBotForm(true);
      setTimeout(() => document.querySelector(".settings-content")?.scrollTo({ top: 0 }), 0);
    }
  }, [createBotRequest]);

  useEffect(() => {
    if (!editBotRequest) return;
    const b = bots.find((item) => item.id === editBotRequest.id);
    if (b) {
      setBotForm({ ...emptyBot, ...b });
      setShowBotForm(true);
      setTimeout(() => document.querySelector(".settings-content")?.scrollTo({ top: 0 }), 0);
    }
  }, [editBotRequest]);

  // --- Skills Form ---
  const emptySkill = { id: null, name: "", description: "", tags: "", instructions: "" };
  const [skillForm, setSkillForm] = useState(emptySkill);
  const [showSkillForm, setShowSkillForm] = useState(false);
  const [skillDetail, setSkillDetail] = useState(null);
  const openSkillDetail = async (sk) => {
    setSkillDetail(sk);
    try {
      const res = await fetch("/api/skills/" + encodeURIComponent(sk.id));
      if (res.ok) { const full = await res.json(); setSkillDetail((current) => current && current.id === sk.id ? full : current); }
    } catch {}
  };
  const skillFileRef = useRef(null);

  // --- MCP Form ---
  const emptyMcp = {
    id: null,
    name: "",
    description: "",
    transport: "stdio",
    command: "node",
    argsText: "",
    envText: "",
    url: "",
    headersText: "",
    enabled: true
  };
  const [mcpForm, setMcpForm] = useState(emptyMcp);
  const [showMcpForm, setShowMcpForm] = useState(false);
  const [busyMcpId, setBusyMcpId] = useState(null);

  const toggleInList = (list, id) =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

  // Handlers: Models
  const saveModelForm = async (e) => {
    e.preventDefault();
    if (!modelForm.displayName.trim() || !modelForm.modelName.trim()) return;
    try {
      if (modelForm.id) {
        await actions.updateModel(modelForm.id, modelForm);
      } else {
        await actions.createModel(modelForm);
      }
    } catch (err) {
      window.alert("保存模型失败：" + (err.message || err));
      return;
    }
    setModelForm(emptyModel);
    setShowModelForm(false);
  };

  // Handlers: Bots
  const saveBotForm = async (e) => {
    e.preventDefault();
    if (!botForm.name.trim()) return;
    const payload = {
      ...botForm,
      temperature: Number(botForm.temperature) || 0.7,
      maxSteps: Number(botForm.maxSteps) || 50
    };
    if (botForm.id) {
      await actions.updateBot(botForm.id, payload);
    } else {
      await actions.createBot(payload);
    }
    setBotForm(emptyBot);
    setShowBotForm(false);
  };

  // Handlers: Skills
  const saveSkillForm = async (e) => {
    e.preventDefault();
    if (!skillForm.name.trim()) return;
    const payload = {
      id: skillForm.id || undefined,
      name: skillForm.name.trim(),
      description: skillForm.description.trim(),
      tags: skillForm.tags.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
      instructions: skillForm.instructions
    };
    if (skillForm.id) {
      await actions.updateSkill(skillForm.id, payload);
    } else {
      await actions.createSkill(payload);
    }
    setSkillForm(emptySkill);
    setShowSkillForm(false);
  };

  const handleImportSkillFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    await actions.importSkill({ markdown: text, filename: file.name.replace(/\.md$/i, "") });
    e.target.value = "";
  };

  // Handlers: MCP
  const parseKvLines = (text) => {
    const obj = {};
    for (const line of String(text || "").split("\n")) {
      const idx = line.indexOf("=");
      if (idx > 0) {
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1).trim();
        if (k) obj[k] = v;
      }
    }
    return obj;
  };
  const formatKvLines = (obj) =>
    Object.entries(obj || {}).map(([k, v]) => `${k}=${v}`).join("\n");

  const saveMcpForm = async (e) => {
    e.preventDefault();
    if (!mcpForm.name.trim()) return;
    const payload = {
      name: mcpForm.name.trim(),
      description: mcpForm.description.trim(),
      transport: mcpForm.transport,
      command: mcpForm.command.trim(),
      args: mcpForm.argsText.split("\n").map((s) => s.trim()).filter(Boolean),
      env: parseKvLines(mcpForm.envText),
      url: mcpForm.url.trim(),
      headers: parseKvLines(mcpForm.headersText),
      enabled: mcpForm.enabled
    };
    if (mcpForm.id) {
      await actions.updateMcp(mcpForm.id, payload);
    } else {
      await actions.createMcp(payload);
    }
    setMcpForm(emptyMcp);
    setShowMcpForm(false);
  };

  const navItems = [
    { id: "models", label: "模型与服务商", icon: Cpu },
    { id: "bots", label: "智能体 (Bots)", icon: Bot },
    { id: "skills", label: "技能库 (Skills)", icon: Sparkles },
    { id: "mcp", label: "MCP 服务器", icon: Plug },
    { id: "plugins", label: "插件管理", icon: Puzzle },
    { id: "general", label: "外观与通用", icon: Palette }
  ];

  return (
    <div className="main-area">
      {!embedded && <header className="topbar">
        <div className="topbar-left">
          <button className="btn btn-sm" onClick={onBack}>
            <ArrowLeft size={14} />
            <span>返回聊天</span>
          </button>
          <span style={{ fontWeight: 600, fontSize: 15 }}>系统设置与能力中心</span>
        </div>
        <div className="topbar-right">
          <span className="badge">本地数据目录: {dataDir || "data/"}</span>
        </div>
      </header>}

      <div className={"settings-layout" + (embedded ? " embedded" : "")}>
        {!embedded && <nav className="settings-nav">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`settings-nav-item ${tab === item.id ? "active" : ""}`}
                onClick={() => onChangeTab(item.id)}
              >
                <Icon size={16} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>}

        <div className="settings-content">
          <div className="settings-inner">
            {/* 1. MODELS */}
            {tab === "models" && (
              <>
                <div className="panel-header">
                  <div>
                    <h2>自定义模型与视觉模型</h2>
                    <p>支持 OpenAI 兼容接口（OpenRouter、DeepSeek、通义千问、Ollama、xAI 等）、Anthropic 与 Gemini。API 密钥仅保存在本地。</p>
                  </div>
                  <button
                    className="btn btn-primary"
                    onClick={() => { setModelForm(emptyModel); setShowModelForm(true); }}
                  >
                    <Plus size={15} /> 添加模型
                  </button>
                </div>

                {showModelForm && (
                  <form className="card" onSubmit={saveModelForm} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                      <strong>{modelForm.id ? "编辑模型" : "新建模型"}</strong>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                        {PROVIDER_PRESETS.map((p) => (
                          <button
                            key={p.label}
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              setModelForm((prev) => ({
                                ...prev,
                                displayName: automaticModelName(prev) ? `${p.label} (${p.modelName})` : prev.displayName,
                                modelType: "chat",
                                mediaFormat: "",
                                providerType: p.providerType,
                                providerName: p.providerName,
                                baseUrl: p.baseUrl,
                                modelName: p.modelName,
                                capabilities: { text: true, vision: p.vision, tools: true }
                              }))
                            }
                          >
                            {p.label}
                          </button>
                        ))}

                        {[
                          ["OpenAI 生图", "image", "openai-images", "OpenAI", "https://api.openai.com/v1", "gpt-image-1"],
                          ["xAI 生图", "image", "openai-images", "xAI", "https://api.x.ai/v1", "grok-2-image"],
                          ["SiliconFlow 生图", "image", "openai-images", "SiliconFlow", "https://api.siliconflow.cn/v1", "black-forest-labs/FLUX.1-schnell"],
                          ["OpenAI 视频", "video", "openai-videos", "OpenAI", "https://api.openai.com/v1", "sora-2"],
                          ["Replicate 视频", "video", "replicate", "Replicate", "https://api.replicate.com/v1", "owner/model"],
                          ["fal 视频", "video", "fal", "fal", "https://queue.fal.run", "fal-ai/model"],
                          ["火山方舟 豆包 生图 (Seedream)", "image", "ark-images", "火山方舟", "https://ark.cn-beijing.volces.com/api/v3", "doubao-seedream-5-0-pro-260628"],
                          ["火山方舟 Agent Plan 生图 (Seedream)", "image", "ark-images", "火山方舟 Agent Plan", "https://ark.cn-beijing.volces.com/api/plan/v3", "doubao-seedream-5.0-pro"],
                          ["火山方舟 豆包 生视频 (Seedance)", "video", "ark-video", "火山方舟", "https://ark.cn-beijing.volces.com/api/v3", "doubao-seedance-2-0-260128"],
                          ["火山方舟 Agent Plan 生视频 (Seedance)", "video", "ark-video", "火山方舟 Agent Plan", "https://ark.cn-beijing.volces.com/api/plan/v3", "doubao-seedance-2.0"],
                          ["通用视频任务", "video", "generic-async", "Custom", "https://example.com/v1", "video-model"]
                        ].map(([label, modelType, mediaFormat, providerName, baseUrl, modelName]) => (
                          <button key={label} type="button" className="btn btn-sm" onClick={() => setModelForm((prev) => ({
                            ...prev, displayName: automaticModelName(prev) ? label : prev.displayName, providerType: "openai", providerName, baseUrl, modelName, modelType, mediaFormat
                          }))}>{label}</button>
                        ))}
                      </div>
                    </div>

                    <div className="form-grid">
                      <div className="form-field">
                        <label>显示名称 *</label>
                        <input
                          className="text-input"
                          placeholder="例如：GPT-4o 视觉版"
                          value={modelForm.displayName}
                          onChange={(e) => setModelForm({ ...modelForm, displayName: e.target.value })}
                          required
                        />
                      </div>
                      <div className="form-field">
                        <label>协议类型</label>
                        <select
                          className="select-input"
                          value={modelForm.providerType}
                          onChange={(e) => setModelForm({ ...modelForm, providerType: e.target.value })}
                        >
                          <option value="openai">OpenAI 兼容 (通用)</option>
                          <option value="anthropic">Anthropic Messages</option>
                          <option value="gemini">Google Gemini</option>
                        </select>
                      </div>
                      <div className="form-field">
                        <label>Base URL *</label>
                        <input
                          className="text-input"
                          placeholder="https://api.openai.com/v1"
                          value={modelForm.baseUrl}
                          onChange={(e) => setModelForm({ ...modelForm, baseUrl: e.target.value })}
                          required
                        />
                      </div>
                      <div className="form-field">
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <label>模型标识 (Model ID) *</label>
                          <button type="button" className="btn btn-sm" onClick={detectModels} disabled={detect.loading} title="用 Base URL 和 API Key 获取可用模型列表">{detect.loading ? "获取中…" : "获取模型"}</button>
                        </div>
                        {detect.open && (
                          <div className="model-detect-panel" style={{ border: "1px solid var(--border, #ddd)", borderRadius: 8, padding: 8, marginBottom: 6 }}>
                            {detect.loading && <p className="ws-muted">正在获取模型列表…</p>}
                            {!detect.loading && detect.error && <p style={{ color: "#c0392b", margin: "4px 0", whiteSpace: "pre-wrap" }}>{detect.error}</p>}
                            {!detect.loading && detect.hint && <p className="ws-muted" style={{ margin: "4px 0" }}>{detect.hint}</p>}
                            {!detect.loading && detect.models.length > 0 && (
                              <>
                                <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 6 }}>
                                  <input className="text-input" style={{ flex: 1 }} placeholder="搜索模型 ID" value={detect.query} onChange={(e) => setDetect((d) => ({ ...d, query: e.target.value }))} autoFocus />
                                  <span className="ws-muted" style={{ whiteSpace: "nowrap" }}>共 {detect.models.length} 个{detect.source === "curated" ? "（常用列表）" : ""}</span>
                                  <button type="button" className="btn btn-sm" onClick={() => setDetect((d) => ({ ...d, open: false }))}>关闭</button>
                                </div>
                                <div style={{ maxHeight: 240, overflowY: "auto", display: "flex", flexDirection: "column", gap: 2 }}>
                                  {detect.models.filter((m) => !detect.query || (m.id + " " + (m.name || "")).toLowerCase().includes(detect.query.toLowerCase())).map((m) => (
                                    <button type="button" key={m.id} className="btn btn-sm" style={{ display: "flex", justifyContent: "space-between", textAlign: "left", gap: 8, opacity: m.kind === "embedding" ? 0.6 : 1 }} onClick={() => pickDetected(m)} disabled={m.kind === "embedding"} title={m.kind === "embedding" ? "向量模型不能用于对话" : "点击填入模型标识"}>
                                      <span>{m.id}{m.name && m.name !== m.id ? " · " + m.name : ""}</span>
                                      <span className="ws-muted">{(m.tags || []).join(" / ")}</span>
                                    </button>
                                  ))}
                                </div>
                              </>
                            )}
                            {!detect.loading && detect.models.length === 0 && <button type="button" className="btn btn-sm" onClick={() => setDetect((d) => ({ ...d, open: false }))}>关闭</button>}
                          </div>
                        )}
                        <input
                          className="text-input"
                          placeholder="gpt-4o / deepseek-chat / qwen-vl-max"
                          value={modelForm.modelName}
                          onChange={(e) => setModelForm({ ...modelForm, modelName: e.target.value })}
                          required
                        />
                      </div>
                      <div className="form-field full">
                        <label>API Key（仅保存在本机 data/models.json{modelForm.id ? "；留空则保持原密钥不变" : ""}）</label>
                        <input
                          type="password"
                          className="text-input"
                          placeholder="sk-..."
                          value={modelForm.apiKey}
                          onChange={(e) => setModelForm({ ...modelForm, apiKey: e.target.value })}
                        />
                      </div>

                      <div className="form-field full">
                        <label>模型类型</label>
                        <div className="checkbox-row">
                          {[["chat","对话"],["vision","视觉"],["image","生图"],["video","生视频"]].map(([id,label]) => {
                            const active = id === "vision" ? ((modelForm.modelType || "chat") === "chat" && modelForm.capabilities?.vision) : id === "chat" ? ((modelForm.modelType || "chat") === "chat" && !modelForm.capabilities?.vision) : modelForm.modelType === id;
                            return <button type="button" key={id} className={"checkbox-pill " + (active ? "checked" : "")} onClick={() => {
                              if (id === "vision") setModelForm({ ...modelForm, modelType: "chat", capabilities: { ...modelForm.capabilities, text: true, vision: true } });
                              else if (id === "chat") setModelForm({ ...modelForm, modelType: "chat", capabilities: { ...modelForm.capabilities, vision: false } });
                              else setModelForm({ ...modelForm, modelType: id, mediaFormat: id === "image" ? "openai-images" : "openai-videos" });
                            }}>{label}</button>;
                          })}
                        </div>
                      </div>
                      {(modelForm.modelType === "image" || modelForm.modelType === "video") && (
                        <div className="form-field full">
                          <label>接口格式</label>
                          <select className="select-input" value={modelForm.mediaFormat || ""} onChange={(e) => setModelForm({ ...modelForm, mediaFormat: e.target.value })}>
                            {modelForm.modelType === "image" ? <>
                              <option value="openai-images">OpenAI 兼容 /images/generations</option>
                              <option value="ark-images">火山方舟 Seedream /images/generations</option>
                              <option value="generic-http">通用 HTTP（自定义路径）</option>
                            </> : <>
                              <option value="openai-videos">OpenAI Sora 兼容 /videos</option>
                              <option value="ark-video">火山方舟 Seedance 视频任务 /contents/generations/tasks</option>
                              <option value="replicate">Replicate</option>
                              <option value="fal">fal.ai 队列</option>
                              <option value="generic-async">通用异步任务（提交 + 轮询）</option>
                            </>}
                          </select>
                          <p className="ws-muted" style={{marginTop:6}}>除本地模拟服务外，第三方生图/生视频接口尚未用真实密钥验证。通用格式可填写路径和 JSON 字段。</p>
                          {(modelForm.mediaFormat === "generic-http" || modelForm.mediaFormat === "generic-async") && (
                            <div className="form-grid" style={{marginTop:8}}>
                              <div className="form-field"><label>生成/提交路径</label>
                                <input className="text-input" value={modelForm.mediaConfig?.generatePath || modelForm.mediaConfig?.submitPath || ""} onChange={(e) => setModelForm({ ...modelForm, mediaConfig: { ...modelForm.mediaConfig, generatePath: e.target.value, submitPath: e.target.value } })} placeholder="/images/generations" />
                              </div>
                              {modelForm.modelType === "video" && <div className="form-field"><label>轮询路径，用 ID 占位任务编号</label>
                                <input className="text-input" value={modelForm.mediaConfig?.pollPath || ""} onChange={(e) => setModelForm({ ...modelForm, mediaConfig: { ...modelForm.mediaConfig, pollPath: e.target.value } })} placeholder="/tasks/{id}" />
                              </div>}
                              <div className="form-field"><label>结果地址字段</label>
                                <input className="text-input" value={modelForm.mediaConfig?.urlPath || modelForm.mediaConfig?.videoUrlPath || ""} onChange={(e) => setModelForm({ ...modelForm, mediaConfig: { ...modelForm.mediaConfig, urlPath: e.target.value, videoUrlPath: e.target.value } })} placeholder="data.0.url 或 video_url" />
                              </div>
                              <div className="form-field"><label>Base64 字段（生图可选）</label>
                                <input className="text-input" value={modelForm.mediaConfig?.b64Path || ""} onChange={(e) => setModelForm({ ...modelForm, mediaConfig: { ...modelForm.mediaConfig, b64Path: e.target.value } })} placeholder="data.0.b64_json" />
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                      <div className="form-field full">
                        <label>模型能力标识</label>
                        <div className="checkbox-row">
                          <label className={`checkbox-pill ${modelForm.capabilities.text ? "checked" : ""}`}>
                            <input
                              type="checkbox"
                              checked={modelForm.capabilities.text}
                              onChange={(e) => setModelForm({ ...modelForm, capabilities: { ...modelForm.capabilities, text: e.target.checked } })}
                            />
                            文本对话
                          </label>
                          <label className={`checkbox-pill ${modelForm.capabilities.vision ? "checked" : ""}`}>
                            <input
                              type="checkbox"
                              checked={modelForm.capabilities.vision}
                              onChange={(e) => setModelForm({ ...modelForm, capabilities: { ...modelForm.capabilities, vision: e.target.checked } })}
                            />
                            <Eye size={13} /> 视觉识图 (允许聊天上传图片)
                          </label>
                          <label className={`checkbox-pill ${modelForm.capabilities.tools ? "checked" : ""}`}>
                            <input
                              type="checkbox"
                              checked={modelForm.capabilities.tools}
                              onChange={(e) => setModelForm({ ...modelForm, capabilities: { ...modelForm.capabilities, tools: e.target.checked } })}
                            />
                            <Wrench size={13} /> 工具/函数调用 (MCP / 插件 / 技能)
                          </label>
                        </div>
                      </div>
                    </div>

                    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                      <button type="button" className="btn" onClick={() => setShowModelForm(false)}>取消</button>
                      <button type="submit" className="btn btn-primary"><Save size={14} /> 保存模型</button>
                    </div>
                  </form>
                )}

                <div className="card-grid">
                  {models.map((m) => (
                    <div key={m.id} className="card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                        <div>
                          <div style={{ fontWeight: 600 }}>{m.displayName}</div>
                          <div style={{ fontSize: 12, color: "var(--text-dim)" }}>{m.modelName}</div>
                        </div>
                        <span className="badge">{m.providerType}</span>
                      </div>
                      <div style={{ fontSize: 12, color: "var(--text-muted)", wordBreak: "break-all" }}>{m.baseUrl}</div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {m.capabilities?.text && <span className="badge">文本</span>}
                        {m.capabilities?.vision && <span className="badge badge-accent"><Eye size={10} /> 视觉</span>}
                        {m.capabilities?.tools && <span className="badge badge-success">工具调用</span>}
                        {m.modelType === "image" && <span className="badge badge-accent">生图</span>}
                        {m.modelType === "video" && <span className="badge badge-accent">生视频</span>}
                        {(m.modelType || "chat") === "chat" && <span className="badge">对话</span>}
                        <span className={`badge ${m.hasApiKey ? "badge-success" : "badge-warning"}`}>
                          {m.hasApiKey ? `密钥: ${m.maskedApiKey}` : "未填密钥"}
                        </span>
                      </div>
                      <div style={{ display: "flex", gap: 6, marginTop: "auto", paddingTop: 6 }}>
                        <button
                          className="btn btn-sm"
                          onClick={() => {
                            setModelForm({ ...m, apiKey: "" });
                            setShowModelForm(true);
                          }}
                        >
                          编辑
                        </button>
                        <button
                          className="btn btn-danger btn-sm"
                          onClick={() => {
                            if (window.confirm(`确定删除模型「${m.displayName}」？`)) actions.deleteModel(m.id);
                          }}
                        >
                          <Trash2 size={12} /> 删除
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <ModelDefaults settings={settings} models={models} onSaveSettings={onSaveSettings} />
              </>
            )}

            {/* 2. BOTS */}
            {tab === "bots" && (
              <>
                <div className="panel-header">
                  <div>
                    <h2>智能体管理 (Bots)</h2>
                    <p>类似 Grok Bot 的多智能体能力：为每个智能体单独配置角色人设、默认模型、启用的技能、MCP 服务器和插件。</p>
                  </div>
                  <button
                    className="btn btn-primary"
                    onClick={() => { setBotForm({ ...emptyBot, draftId: "bot_" + Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join(""), defaultModelId: models[0]?.id || "" }); setShowBotForm(true); }}
                  >
                    <Plus size={15} /> 新建智能体
                  </button>
                </div>

                {showBotForm && (
                  <form className="card bot-editor-form" onSubmit={saveBotForm} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <strong>{botForm.id ? "编辑智能体" : "新建智能体"}</strong>
                    <div className="form-grid">
                      <div className="form-field">
                        <label>智能体名称 *</label>
                        <input
                          className="text-input"
                          placeholder="例如：视觉质检助手"
                          value={botForm.name}
                          onChange={(e) => setBotForm({ ...botForm, name: e.target.value })}
                          required
                        />
                      </div>
                      <div className="form-field">
                        <label>默认模型</label>
                        <select
                          className="select-input"
                          value={botForm.defaultModelId}
                          onChange={(e) => setBotForm({ ...botForm, defaultModelId: e.target.value })}
                        >
                          {models.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.capabilities?.vision ? "👁 " : ""}{m.displayName}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="form-field"><label>视觉模型</label>
                        <select className="select-input" value={botForm.visionModelId || ""} onChange={(e) => setBotForm({ ...botForm, visionModelId: e.target.value })}>
                          <option value="">跟随全局默认</option>
                          {models.filter((m) => (m.modelType || "chat") === "chat" && m.capabilities?.vision).map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
                        </select>
                      </div>
                      <div className="form-field"><label>生图模型</label>
                        <select className="select-input" value={botForm.imageModelId || ""} onChange={(e) => setBotForm({ ...botForm, imageModelId: e.target.value })}>
                          <option value="">跟随全局默认</option>
                          {models.filter((m) => m.modelType === "image").map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
                        </select>
                      </div>
                      <div className="form-field"><label>生视频模型</label>
                        <select className="select-input" value={botForm.videoModelId || ""} onChange={(e) => setBotForm({ ...botForm, videoModelId: e.target.value })}>
                          <option value="">跟随全局默认</option>
                          {models.filter((m) => m.modelType === "video").map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
                        </select>
                      </div>
                      <BotAvatarEditor form={botForm} setForm={setBotForm} primaryBotId={primaryBotId} />

                      <div className="form-field full">
                        <label>简短介绍</label>
                        <input
                          className="text-input"
                          placeholder="一句话说明这个智能体的用途"
                          value={botForm.description}
                          onChange={(e) => setBotForm({ ...botForm, description: e.target.value })}
                        />
                      </div>
                      <div className="form-field full">
                        <label>系统提示词 (System Prompt)</label>
                        <textarea
                          className="textarea-input"
                          rows={4}
                          placeholder="设定智能体的角色、风格、输出规范…"
                          value={botForm.systemPrompt}
                          onChange={(e) => setBotForm({ ...botForm, systemPrompt: e.target.value })}
                        />
                      </div>
                      <div className="form-field">
                        <label>温度 (Temperature: {botForm.temperature})</label>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          max="2"
                          className="text-input"
                          value={botForm.temperature}
                          onChange={(e) => setBotForm({ ...botForm, temperature: e.target.value })}
                        />
                      </div>
                      <div className="form-field">
                        <label>工具循环最大步数</label>
                        <input
                          type="number"
                          min="1"
                          max="200"
                          className="text-input"
                          value={botForm.maxSteps}
                          onChange={(e) => setBotForm({ ...botForm, maxSteps: e.target.value })}
                        />
                      </div>
                      <div className="form-field full bot-form-mounts">
                        <label>挂载能力（技能 / MCP / 插件）</label>
                        <BotMounts value={botForm} onToggle={(field, id, on) => setBotForm({ ...botForm, [field]: toggleMount(botForm[field], id, on) })} />
                      </div>
                    </div>

                    <div className="bot-editor-footer">
                      <span className="bot-editor-dirty">{botDirty ? "有未保存的更改" : "没有未保存的更改"}</span>
                      <button type="button" className="btn" onClick={() => setShowBotForm(false)}>取消</button>
                      <button type="submit" className="btn btn-primary"><Save size={14} /> 保存</button>
                    </div>
                  </form>
                )}

                <div className="card-grid">
                  {bots.map((b) => {
                    const defModel = models.find((m) => m.id === b.defaultModelId);
                    return (
                      <div key={b.id} className="card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <BotAvatar bot={b} size={42} primary={b.id === primaryBotId} />
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 15 }}>{b.name}</div>
                            <div style={{ fontSize: 12, color: "var(--text-dim)" }}>
                              默认模型: {defModel?.displayName || "未指定"}
                            </div>
                          </div>
                        </div>
                        <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-muted)" }}>{b.description || "暂无简介"}</p>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <span className="badge badge-warning">技能 {b.enabledSkillIds?.length || 0}</span>
                          <span className="badge badge-success">插件 {b.enabledPluginIds?.length || 0}</span>
                          <span className="badge badge-accent">MCP {b.enabledMcpIds?.length || 0}</span>
                        </div>
                        <div style={{ display: "flex", gap: 6, marginTop: "auto", paddingTop: 6 }}>
                          <button
                            className="btn btn-sm"
                            onClick={() => { setBotForm({ ...emptyBot, ...b }); setShowBotForm(true); }}
                          >
                            编辑配置
                          </button>
                          {b.id !== primaryBotId && (
                            <button type="button" className="btn btn-sm" onClick={() => actions.setPrimaryBot(b.id)}>
                              设为主要
                            </button>
                          )}
                          <button
                            className="btn btn-danger btn-sm"
                            disabled={bots.length <= 1}
                            onClick={() => {
                              if (window.confirm(`确定删除智能体「${b.name}」？`)) actions.deleteBot(b.id);
                            }}
                          >
                            <Trash2 size={12} /> 删除
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {/* 3. SKILLS */}
            {tab === "skills" && (
              <>
                <div className="panel-header">
                  <div>
                    <h2>技能库 (SKILL.md)</h2>
                    <p>采用类 Hermes / Claude Skills 的按需加载机制：系统提示词仅列出技能名称与简介，模型在需要时调用 <code>load_skill</code> 工具读取完整正文。</p>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      ref={skillFileRef}
                      type="file"
                      accept=".md,.markdown,.txt"
                      style={{ display: "none" }}
                      onChange={handleImportSkillFile}
                    />
                    <button className="btn" onClick={() => skillFileRef.current?.click()}>
                      <Upload size={14} /> 导入 SKILL.md
                    </button>
                    <button
                      className="btn btn-primary"
                      onClick={() => { setSkillForm(emptySkill); setShowSkillForm(true); }}
                    >
                      <Plus size={15} /> 新建技能
                    </button>
                  </div>
                </div>

                {showSkillForm && (
                  <form className="card skill-edit-form" onSubmit={saveSkillForm} ref={(el) => { if (el && !el.dataset.revealed) { el.dataset.revealed = "1"; requestAnimationFrame(() => el.isConnected && el.scrollIntoView({ block: "nearest" })); } }} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <strong>{skillForm.id ? `编辑技能: ${skillForm.id}` : "新建 SKILL.md 技能"}</strong>
                    <div className="form-grid">
                      <div className="form-field">
                        <label>技能名称 (name) *</label>
                        <input
                          className="text-input"
                          placeholder="例如：product-copywriting"
                          value={skillForm.name}
                          onChange={(e) => setSkillForm({ ...skillForm, name: e.target.value })}
                          required
                        />
                      </div>
                      <div className="form-field">
                        <label>标签（逗号分隔）</label>
                        <input
                          className="text-input"
                          placeholder="写作, 运营, 效率"
                          value={skillForm.tags}
                          onChange={(e) => setSkillForm({ ...skillForm, tags: e.target.value })}
                        />
                      </div>
                      <div className="form-field full">
                        <label>触发简介 (description — 告诉模型何时调用此技能) *</label>
                        <input
                          className="text-input"
                          placeholder="当用户需要……时使用此技能"
                          value={skillForm.description}
                          onChange={(e) => setSkillForm({ ...skillForm, description: e.target.value })}
                          required
                        />
                      </div>
                      <div className="form-field full">
                        <label>技能正文指令 (Markdown)</label>
                        <textarea
                          className="textarea-input mono"
                          rows={10}
                          placeholder="# 技能指南&#10;&#10;1. 第一步…&#10;2. 第二步…"
                          value={skillForm.instructions}
                          onChange={(e) => setSkillForm({ ...skillForm, instructions: e.target.value })}
                        />
                      </div>
                    </div>
                    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                      <button type="button" className="btn" onClick={() => setShowSkillForm(false)}>取消</button>
                      <button type="submit" className="btn btn-primary"><Save size={14} /> 保存 SKILL.md</button>
                    </div>
                  </form>
                )}

                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {skills.map((sk) => (
                    <div key={sk.id} className="card skill-card" role="button" tabIndex={0} style={{ display: "flex", flexDirection: "column", gap: 8, cursor: "pointer" }}
                      onClick={() => openSkillDetail(sk)}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openSkillDetail(sk); } }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                        <div>
                          <span style={{ fontWeight: 600, fontSize: 15 }}>{sk.name}</span>
                          <span style={{ marginLeft: 8, fontSize: 11.5, color: "var(--text-dim)" }}>data/skills/{sk.id}/SKILL.md</span>
                        </div>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            className="btn btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSkillForm({
                                id: sk.id,
                                name: sk.name,
                                description: sk.description,
                                tags: (sk.tags || []).join(", "),
                                instructions: sk.instructions
                              });
                              setShowSkillForm(true);
                            }}
                          >
                            编辑
                          </button>
                          <button
                            className="btn btn-danger btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (window.confirm(`确定删除技能「${sk.name}」？`)) actions.deleteSkill(sk.id);
                            }}
                          >
                            <Trash2 size={12} /> 删除
                          </button>
                        </div>
                      </div>
                      <div style={{ fontSize: 13, color: "var(--text-muted)" }}>{sk.description}</div>
                      {sk.tags?.length > 0 && (
                        <div style={{ display: "flex", gap: 6 }}>
                          {sk.tags.map((t) => <span key={t} className="badge">{t}</span>)}
                        </div>
                      )}

                    </div>
                  ))}
                </div>
                {skillDetail && createPortal(
                  <div className="skill-detail-backdrop" onClick={() => setSkillDetail(null)}>
                    <aside className="skill-detail" role="dialog" aria-label={skillDetail.name + " 详情"} onClick={(e) => e.stopPropagation()}>
                      <div className="skill-detail-head">
                        <div>
                          <strong>{skillDetail.name}</strong>
                          <span className="ws-muted"> data/skills/{skillDetail.id}/SKILL.md</span>
                        </div>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button type="button" className="btn btn-sm" onClick={() => {
                            const sk = skillDetail;
                            setSkillDetail(null);
                            setSkillForm({ id: sk.id, name: sk.name, description: sk.description, tags: (sk.tags || []).join(", "), instructions: sk.instructions });
                            setShowSkillForm(true);
                          }}>编辑</button>
                          <button type="button" className="btn btn-sm" onClick={() => setSkillDetail(null)}>关闭</button>
                        </div>
                      </div>
                      <p className="ws-muted">{skillDetail.description}</p>
                      {skillDetail.tags?.length > 0 && <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{skillDetail.tags.map((t) => <span key={t} className="badge">{t}</span>)}</div>}
                      <div className="markdown-body skill-detail-body" dangerouslySetInnerHTML={{ __html: marked.parse(skillDetail.raw || skillDetail.instructions || "") }} />
                      <div className="skill-detail-files">
                        <strong>辅助文件</strong>
                        {(skillDetail.files || []).length ? <ul>{skillDetail.files.map((f) => <li key={f}>{f}</li>)}</ul> : <div className="ws-muted">没有其他辅助文件</div>}
                      </div>
                    </aside>
                  </div>,
                  document.body
                )}
              </>
            )}

            {/* 4. MCP SERVERS */}
            {tab === "mcp" && (
              <>
                <div className="panel-header">
                  <div>
                    <h2>MCP 服务器 (Model Context Protocol)</h2>
                    <p>基于官方 @modelcontextprotocol/sdk，支持本地 stdio 进程以及远程 Streamable HTTP / SSE 服务器。</p>
                  </div>
                  <button
                    className="btn btn-primary"
                    onClick={() => { setMcpForm(emptyMcp); setShowMcpForm(true); }}
                  >
                    <Plus size={15} /> 添加 MCP 服务器
                  </button>
                </div>

                {showMcpForm && (
                  <form className="card" onSubmit={saveMcpForm} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <strong>{mcpForm.id ? "编辑 MCP 服务器" : "添加 MCP 服务器"}</strong>
                    <div className="form-grid">
                      <div className="form-field">
                        <label>名称 *</label>
                        <input
                          className="text-input"
                          placeholder="例如：本地测试 MCP / 文件系统"
                          value={mcpForm.name}
                          onChange={(e) => setMcpForm({ ...mcpForm, name: e.target.value })}
                          required
                        />
                      </div>
                      <div className="form-field">
                        <label>传输模式</label>
                        <select
                          className="select-input"
                          value={mcpForm.transport}
                          onChange={(e) => setMcpForm({ ...mcpForm, transport: e.target.value })}
                        >
                          <option value="stdio">stdio（本地命令行）</option>
                          <option value="http">Streamable HTTP（远程 URL）</option>
                          <option value="sse">SSE（远程 URL）</option>
                        </select>
                      </div>
                      <div className="form-field full">
                        <label>备注说明</label>
                        <input
                          className="text-input"
                          value={mcpForm.description}
                          onChange={(e) => setMcpForm({ ...mcpForm, description: e.target.value })}
                        />
                      </div>

                      {mcpForm.transport === "stdio" ? (
                        <>
                          <div className="form-field full">
                            <label>启动命令 (command) *</label>
                            <input
                              className="text-input"
                              placeholder="node / npx / python"
                              value={mcpForm.command}
                              onChange={(e) => setMcpForm({ ...mcpForm, command: e.target.value })}
                              required
                            />
                          </div>
                          <div className="form-field">
                            <label>命令参数 (args，每行一个)</label>
                            <textarea
                              className="textarea-input mono"
                              rows={4}
                              placeholder="dev/test-mcp-server.js"
                              value={mcpForm.argsText}
                              onChange={(e) => setMcpForm({ ...mcpForm, argsText: e.target.value })}
                            />
                          </div>
                          <div className="form-field">
                            <label>环境变量 (KEY=VALUE，每行一个)</label>
                            <textarea
                              className="textarea-input mono"
                              rows={4}
                              placeholder="API_TOKEN=xxx"
                              value={mcpForm.envText}
                              onChange={(e) => setMcpForm({ ...mcpForm, envText: e.target.value })}
                            />
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="form-field full">
                            <label>服务器 URL *</label>
                            <input
                              className="text-input"
                              placeholder="http://127.0.0.1:3001/mcp"
                              value={mcpForm.url}
                              onChange={(e) => setMcpForm({ ...mcpForm, url: e.target.value })}
                              required
                            />
                          </div>
                          <div className="form-field full">
                            <label>自定义请求头 (Header=Value，每行一个)</label>
                            <textarea
                              className="textarea-input mono"
                              rows={3}
                              placeholder="Authorization=Bearer xxx"
                              value={mcpForm.headersText}
                              onChange={(e) => setMcpForm({ ...mcpForm, headersText: e.target.value })}
                            />
                          </div>
                        </>
                      )}
                    </div>
                    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                      <button type="button" className="btn" onClick={() => setShowMcpForm(false)}>取消</button>
                      <button type="submit" className="btn btn-primary"><Save size={14} /> 保存</button>
                    </div>
                  </form>
                )}

                {mcpServers.length === 0 ? (
                  <div className="card" style={{ textAlign: "center", color: "var(--text-muted)", padding: 28 }}>
                    尚未配置 MCP 服务器。点击右上角「添加 MCP 服务器」开始接入 stdio 或 HTTP/SSE 工具。
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    {mcpServers.map((s) => {
                      const rt = s.runtime || { status: "disconnected", tools: [], error: null };
                      const isConnected = rt.status === "connected";
                      return (
                        <div key={s.id} className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                              <strong style={{ fontSize: 15 }}>{s.name}</strong>
                              <span className="badge">{s.transport}</span>
                              <span className={`badge ${isConnected ? "badge-success" : rt.status === "error" ? "badge-danger" : ""}`}>
                                {isConnected ? `已连接 (${rt.tools.length} 个工具)` : rt.status === "error" ? "连接失败" : "未连接"}
                              </span>
                            </div>
                            <div style={{ display: "flex", gap: 6 }}>
                              <button
                                className="btn btn-primary btn-sm"
                                disabled={busyMcpId === s.id}
                                onClick={async () => {
                                  setBusyMcpId(s.id);
                                  try { await actions.connectMcp(s.id); } finally { setBusyMcpId(null); }
                                }}
                              >
                                <RefreshCw size={12} /> {isConnected ? "重连 / 刷新" : "连接并读取工具"}
                              </button>
                              {isConnected && (
                                <button className="btn btn-sm" onClick={() => actions.disconnectMcp(s.id)}>断开</button>
                              )}
                              <button
                                className="btn btn-sm"
                                onClick={() => {
                                  setMcpForm({
                                    id: s.id,
                                    name: s.name,
                                    description: s.description || "",
                                    transport: s.transport || "stdio",
                                    command: s.command || "",
                                    argsText: (s.args || []).join("\n"),
                                    envText: formatKvLines(s.env),
                                    url: s.url || "",
                                    headersText: formatKvLines(s.headers),
                                    enabled: s.enabled !== false
                                  });
                                  setShowMcpForm(true);
                                }}
                              >
                                编辑
                              </button>
                              <button
                                className="btn btn-danger btn-sm"
                                onClick={() => {
                                  if (window.confirm(`确定删除 MCP 服务器「${s.name}」？`)) actions.deleteMcp(s.id);
                                }}
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </div>

                          <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
                            {s.transport === "stdio"
                              ? `命令: ${s.command} ${(s.args || []).join(" ")}`
                              : `URL: ${s.url}`}
                          </div>

                          {rt.error && (
                            <div className="badge badge-danger" style={{ borderRadius: 8, padding: "6px 10px" }}>
                              错误: {rt.error}
                            </div>
                          )}

                          {rt.tools?.length > 0 && (
                            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
                              <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-muted)" }}>已发现的工具：</div>
                              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                                {rt.tools.map((t) => (
                                  <span key={t.name} className="badge badge-accent" title={t.description}>
                                    <Wrench size={11} /> {t.name} — {(t.description || "").slice(0, 42)}
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}

            {/* 5. PLUGINS */}
            {tab === "plugins" && (
              <>
                <div className="panel-header">
                  <div>
                    <h2>本地插件系统 (Plugins)</h2>
                    <p>每个插件位于 <code>data/plugins/&lt;插件ID&gt;/</code>，包含 <code>manifest.json</code> 和 JS 模块。可在各智能体配置中单独开启或关闭。</p>
                  </div>
                  <button className="btn btn-primary" onClick={actions.reloadPlugins}>
                    <RefreshCw size={14} /> 重新扫描插件
                  </button>
                </div>

                <div className="card-grid">
                  {plugins.map((p) => (
                    <div key={p.id} className="card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div>
                          {p.logo && <img src={p.logo} alt="" width={28} height={28} style={{ verticalAlign: "middle", marginRight: 8 }} />}<strong style={{ fontSize: 15 }}>{p.name}</strong>
                          <span style={{ marginLeft: 6, fontSize: 11.5, color: "var(--text-dim)" }}>v{p.version}</span>
                        </div>
                        <label className={`checkbox-pill ${p.enabled ? "checked" : ""}`}>
                          <input
                            type="checkbox"
                            checked={p.enabled}
                            onChange={(e) => actions.togglePlugin(p.id, e.target.checked)}
                          />
                          {p.enabled ? "已启用" : "已禁用"}
                        </label>
                      </div>
                      <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>{p.description}</div>
                      {p.error && <div className="badge badge-danger">加载错误: {p.error}</div>}
                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        <div style={{ fontSize: 11.5, color: "var(--text-dim)" }}>注册工具 ({p.tools.length})：</div>
                        {p.tools.map((t) => (
                          <div key={t.name} style={{ fontSize: 12, padding: "4px 8px", borderRadius: 6, background: "var(--bg)" }}>
                            <code>{t.name}</code> — <span style={{ color: "var(--text-muted)" }}>{t.description}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {/* 6. GENERAL */}
            {tab === "general" && (
              <>
                <div className="panel-header">
                  <div>
                    <h2>外观与通用设置</h2>
                    <p>所有配置、对话记录、API 密钥与插件均保存在本地磁盘，不上传第三方服务器。</p>
                  </div>
                </div>
                <div className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div>
                      <strong>界面主题</strong>
                      <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>当前：{theme === "dark" ? "深色模式 (Dark)" : "浅色模式 (Light)"}</div>
                    </div>
                    <button className="btn btn-primary" onClick={onToggleTheme}>
                      切换到{theme === "dark" ? "浅色模式" : "深色模式"}
                    </button>
                  </div>
                  <hr style={{ border: "none", borderTop: "1px solid var(--border)", width: "100%" }} />
                  <div>
                    <strong>本地数据存储位置</strong>
                    <div style={{ fontSize: 12.5, color: "var(--text-muted)", marginTop: 4 }}>
                      <code>{dataDir || "data/"}</code>
                    </div>
                  </div>
                </div>
                <section className="settings-group-card general-permission-card">
                  <h3>默认权限模式</h3>
                  <div className="settings-group-body">
                    <div className="settings-row">
                      <div><div>新会话的默认权限</div><div className="ws-muted">只影响之后新建的会话。已有会话沿用各自保存的权限。完全访问不会再询问，模型可以以本机服务用户的身份执行命令、读写文件和访问网络。</div></div>
                      <div className="settings-row-control">
                        <select className="select-input" aria-label="默认权限模式" value={settings?.defaultPermissionMode || "auto"} onChange={(e) => onSaveSettings?.({ defaultPermissionMode: e.target.value })}>
                          <option value="ask">每次询问</option>
                          <option value="auto">自动审批</option>
                          <option value="full">完全访问</option>
                        </select>
                      </div>
                    </div>

                    <div className="settings-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 6 }}>
                      <div>
                        <div>细粒度工具审批策略</div>
                        <div className="ws-muted">在「自动审批」模式下，按工具类别分别设为 自动 / 询问 / 禁止。高危命令与沙箱边界始终受保护。</div>
                      </div>
                      <table className="policy-table" data-testid="tool-policies-table">
                        <thead><tr><th>工具类别</th><th>说明</th><th>策略</th></tr></thead>
                        <tbody>
                          {[
                            ["read", "读取", "读取文件、列目录、网页搜索、查看屏幕"],
                            ["write", "写文件", "创建/修改文件、生成办公文档"],
                            ["command", "执行命令", "运行本机 Shell 命令与编程智能体"],
                            ["browser", "浏览器", "打开网页、点击、输入、上传与下载"],
                            ["computer", "电脑操控", "真实鼠标与键盘操作"],
                            ["mcp", "MCP 工具", "外部 MCP 服务器工具调用"],
                            ["send", "对外发送", "发送邮件、消息或外部发布动作"]
                          ].map(([key, label, desc]) => {
                            const defaults = { read: "auto", write: "auto", command: "ask", browser: "ask", computer: "ask", mcp: "ask", send: "ask" };
                            const cur = (settings?.toolPolicies && settings.toolPolicies[key]) || defaults[key];
                            return (
                              <tr key={key}>
                                <td><strong>{label}</strong></td>
                                <td className="ws-muted">{desc}</td>
                                <td>
                                  <select
                                    className="select-input"
                                    aria-label={"策略-" + label}
                                    value={cur}
                                    onChange={(e) => onSaveSettings?.({ toolPolicies: { ...defaults, ...(settings?.toolPolicies || {}), [key]: e.target.value } })}
                                  >
                                    <option value="auto">自动</option>
                                    <option value="ask">询问</option>
                                    <option value="deny">禁止</option>
                                  </select>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div className="settings-row">
                      <div><div>覆盖已有文件前显示 Diff 确认</div><div className="ws-muted">开启后，每次覆写已有文件前都会弹出 Diff 对比审批卡片。</div></div>
                      <div className="settings-row-control">
                        <input type="checkbox" aria-label="覆盖已有文件前显示 Diff 确认" checked={Boolean(settings?.confirmOverwriteWithDiff)} onChange={(e) => onSaveSettings?.({ confirmOverwriteWithDiff: e.target.checked })} />
                      </div>
                    </div>

                    <div className="settings-row">
                      <div><div>任务完成 / 等待审批通知</div><div className="ws-muted">在后台运行长任务时，通过浏览器通知和 Windows 托盘气泡提醒你。</div></div>
                      <div className="settings-row-control">
                        <input type="checkbox" aria-label="任务完成通知" checked={settings?.notificationsEnabled !== false} onChange={(e) => {
                          const v = e.target.checked;
                          if (v && typeof Notification !== "undefined" && Notification.permission === "default") {
                            Notification.requestPermission().catch(() => {});
                          }
                          onSaveSettings?.({ notificationsEnabled: v });
                        }} />
                      </div>
                    </div>

                    <div className="settings-row">
                      <div><div>默认最大工具调用步数（长任务）</div><div className="ws-muted">默认 50 步，最高支持 200 步。</div></div>
                      <div className="settings-row-control">
                        <input type="number" min="1" max="200" className="text-input" style={{ width: 90 }} value={settings?.defaultMaxSteps || 50} onChange={(e) => onSaveSettings?.({ defaultMaxSteps: Math.max(1, Math.min(200, Number(e.target.value) || 50)) })} />
                      </div>
                    </div>

                    <div className="settings-row">
                      <div><div>命令执行超时（秒）</div><div className="ws-muted">单次 Shell 命令最长等待时间，默认 120 秒（后台命令不受此限）。</div></div>
                      <div className="settings-row-control">
                        <input type="number" min="10" max="1800" className="text-input" style={{ width: 90 }} value={settings?.commandTimeoutSec || 120} onChange={(e) => onSaveSettings?.({ commandTimeoutSec: Math.max(10, Math.min(1800, Number(e.target.value) || 120)) })} />
                      </div>
                    </div>
                  </div>
                </section>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function MdRow({ label, hint, children }) {
  return <div className="settings-row"><div><div>{label}</div>{hint && <div className="ws-muted">{hint}</div>}</div><div className="settings-row-control">{children}</div></div>;
}

function ModelDefaults({ settings, models, onSaveSettings }) {
  const chat = (models || []).filter((m) => (m.modelType || "chat") === "chat");
  const vision = chat.filter((m) => m.capabilities?.vision);
  const image = (models || []).filter((m) => m.modelType === "image");
  const video = (models || []).filter((m) => m.modelType === "video");
  const sel = (key, list, empty) => (
    <select className="select-input" value={settings?.[key] || ""} onChange={(e) => onSaveSettings({ [key]: e.target.value })}>
      <option value="">{empty}</option>
      {list.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
    </select>
  );
  return (
    <div className="model-defaults-inline">
      <section className="settings-group-card">
        <h3>默认媒体模型</h3>
        <div className="settings-group-body">
        <MdRow label="默认视觉模型" hint="当前对话模型不支持看图时，上传图片会自动改用这个模型。">{sel("defaultVisionModelId", vision, "自动选择第一个视觉模型")}</MdRow>
        <MdRow label="默认生图模型" hint="用于 /image 和 generate_image。">{sel("defaultImageModelId", image, image.length ? "自动选择第一个生图模型" : "尚未添加生图模型")}</MdRow>
        <MdRow label="默认生视频模型" hint="用于 /video 和 generate_video。">{sel("defaultVideoModelId", video, video.length ? "自动选择第一个生视频模型" : "尚未添加生视频模型")}</MdRow>
      </div>
      </section>
    </div>
  );
}

