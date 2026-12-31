import SidePreview from "./components/SidePreview.jsx";
import { canDismiss } from "./layers.js";
import { emptyActivity, reduceActivity } from "./components/ActivityTimeline.jsx";
import React, { useCallback, useEffect, useRef, useState } from "react";
import ConversationActions, { conversationMenu, ARCHIVED_EVENT } from "./components/ConversationActions.jsx";
import { api, sendChatMessage, resumeChatStream } from "./api.js";
import Sidebar from "./components/Sidebar.jsx";
import ChatView from "./components/ChatView.jsx";
import SettingsView from "./components/SettingsView.jsx";
import SettingsHub from "./components/SettingsHub.jsx";
import FilesPage from "./components/FilesPage.jsx";
import DesktopPet from "./components/DesktopPet.jsx";
import { loadAppearance, updateAppearance, subscribeAppearance, resolveMode } from "./appearance.js";

import { PanelRightClose, X } from "lucide-react";
import { AppHeader, StatusBar } from "./components/Chrome.jsx";
import BotHeaderPill from "./components/BotHeaderPill.jsx";
import BotAvatar from "./components/BotAvatar.jsx";
import BotSidePanel from "./components/BotSidePanel.jsx";
import BrowserViewer from "./components/BrowserViewer.jsx";
import GroupsPage from "./components/workspace/Groups.jsx";
import UsagePage from "./components/workspace/Usage.jsx";
import { SearchPage, MemoryPage, TasksPage, ChannelsPage, LogsPage } from "./components/workspace/Pages.jsx";

export default function App() {
  const [loading, setLoading] = useState(true);
  const [theme, setTheme] = useState("light");
  const [dataDir, setDataDir] = useState("");
  const [models, setModels] = useState([]);
  const [bots, setBots] = useState([]);
  const [botPreviews, setBotPreviews] = useState({});
  const [primaryBotId, setPrimaryBotId] = useState(null);
  const [createBotRequest, setCreateBotRequest] = useState(0);
  const [editBotRequest, setEditBotRequest] = useState(null);
  const [projects, setProjects] = useState([]);
  const [draftProjectId, setDraftProjectId] = useState(null);
  const [draftKeepBot, setDraftKeepBot] = useState(false);

  useEffect(() => {
    fetch("/api/projects").then((r) => r.ok ? r.json() : []).then(setProjects).catch(() => {});
  }, []);
  const [headerGroup, setHeaderGroup] = useState(null);
  const [workspacePage, setWorkspacePage] = useState("search");
  const [groupId, setGroupId] = useState(null);
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [botSidePanelId, setBotSidePanelId] = useState(null);
  const [botContextMenu, setBotContextMenu] = useState(null);
  const [taskCreateRequest, setTaskCreateRequest] = useState(null);
  const [projectCleared, setProjectCleared] = useState(false);
  const [botPanelOpen, setBotPanelOpen] = useState(() => localStorage.getItem("agent-studio-bot-panel") !== "0");
  const [botListCollapsed, setBotListCollapsed] = useState(false);
  const [mediaProgress, setMediaProgress] = useState(null);
  const [settings, setSettings] = useState({});
  const [searchOpen, setSearchOpen] = useState(false);
  const [approval, setApproval] = useState(null);
  const [todos, setTodos] = useState([]);
  const [queuedMessages, setQueuedMessages] = useState([]);
  const [sound, setSound] = useState(() => localStorage.getItem("agent-studio-sound") === "1");
  const soundRef = useRef(sound);
  const [localName, setLocalName] = useState(() => localStorage.getItem("agent-studio-user") || "本地用户");
  const selectionRef = useRef(0);
  const deletedConversations = useRef(new Set());
  const [folders, setFolders] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [skills, setSkills] = useState([]);
  const [plugins, setPlugins] = useState([]);
  const [mcpServers, setMcpServers] = useState([]);

  const [activeBotId, setActiveBotId] = useState(null);
  const [activeConvId, setActiveConvId] = useState(null);
  const [activeConv, setActiveConv] = useState(null);
  const [selectedModelId, setSelectedModelId] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    const onArchived = async (e) => {
      const id = e.detail?.id;
      if (!id) return;
      setConversations((prev) => prev.filter((c) => c.id !== id));
      setActiveConv((prev) => prev?.id === id ? null : prev);
      setActiveConvId((prev) => prev === id ? null : prev);
      setGroupId((prev) => prev === id ? null : prev);
      showToast("已归档，可在 设置 → 回收站 中恢复");
      try { setConversations(await api.listConversations(searchQuery)); } catch {}
    };
    window.addEventListener(ARCHIVED_EVENT, onArchived);
    return () => window.removeEventListener(ARCHIVED_EVENT, onArchived);
  }, [searchQuery]);

  const [view, setView] = useState("chat"); // "chat" | "settings"
  const [settingsTab, setSettingsTab] = useState("models");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [browserViewerBotId, setBrowserViewerBotId] = useState(null);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [toast, setToast] = useState(null);

  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [streamingTools, setStreamingTools] = useState([]);
  const [streamingActivity, setStreamingActivity] = useState(emptyActivity);
  const refreshPolling = useRef(null);
  const streamingPolling = useRef(false);
  const abortRef = useRef(null);

  const showToast = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  const refreshBootstrap = useCallback(async () => {
    const data = await api.bootstrap();
    setSettings(data.settings || {});
    setDataDir(data.dataDir || "");
    setModels(data.models || []);
    setBots(data.bots || []);
    setBotPreviews(data.botPreviews || {});
    setPrimaryBotId(data.settings?.primaryBotId || null);
    setFolders(data.folders || []);
    setConversations(data.conversations || []);
    setSkills(data.skills || []);
    setPlugins(data.plugins || []);
    setMcpServers(data.mcpServers || []);
    return data;
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const data = await refreshBootstrap();
        const defBot = data.bots?.find((b) => b.id === data.settings?.primaryBotId) || data.bots?.[0];
        if (defBot) {
          setActiveBotId(defBot.id);
          setSelectedModelId(defBot.defaultModelId || data.models?.[0]?.id || null);
        }
      } catch (err) {
        showToast("加载失败: " + err.message);
      } finally {
        setLoading(false);
      }
    })();
  }, [refreshBootstrap, showToast]);

  useEffect(() => {
    if (loading) return;
    let cancelled = false;
    api.botPreviews().then((data) => {
      if (!cancelled) setBotPreviews(data);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [conversations, bots, activeConv, loading]);

  // Search conversations
  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        const list = await api.listConversations(searchQuery);
        setConversations(list);
      } catch {}
    }, 180);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const handleToggleTheme = async () => {
    const next = resolveMode(theme) === "dark" ? "light" : "dark";
    setTheme(next);
    await updateAppearance({ mode: next });
  };

  useEffect(() => {
    const unsub = subscribeAppearance((st) => setTheme(st.resolved || "light"));
    loadAppearance().catch(() => {});
    return unsub;
  }, []);

  const handleSelectBot = async (botId) => {
    if (streaming) {
      showToast("请等待当前回复完成或停止生成后再切换智能体");
      return;
    }
    const bot = bots.find((b) => b.id === botId);
    const requestId = ++selectionRef.current;
    setActiveBotId(botId);
    setProjectCleared(false);
    if (bot?.defaultModelId) setSelectedModelId(bot.defaultModelId);
    setView("chat");
    try {
      const previews = await api.botPreviews();
      if (requestId !== selectionRef.current) return;
      setBotPreviews(previews);
      const latestId = previews[botId]?.conversationId;
      if (latestId) {
        const full = await api.getConversation(latestId);
        if (requestId !== selectionRef.current) return;
        setActiveConvId(full.id);
        setActiveConv(full);
        setSelectedModelId(full.modelId || bot?.defaultModelId || models[0]?.id || null);
      } else {
        setDraftProjectId(null);
        setActiveConvId(null);
        setActiveConv(null);
      }
    } catch (err) {
      showToast("切换智能体失败: " + err.message);
    }
  };

  const [petChatStreaming, setPetChatStreaming] = useState(false);
  const [petActivityError, setPetActivityError] = useState(false);
  useEffect(() => {
    const onPetChat = (e) => setPetChatStreaming(Boolean(e.detail?.streaming));
    const onPetError = (e) => setPetActivityError(Boolean(e.detail?.error));
    const onOpenSettings = (e) => { setSettingsTab(e.detail?.tab || "models"); setSettingsOpen(true); };
    window.addEventListener("blubbo-pet-chat", onPetChat);
    window.addEventListener("blubbo-pet-error", onPetError);
    window.addEventListener("blubbo-open-settings", onOpenSettings);
    return () => {
      window.removeEventListener("blubbo-pet-chat", onPetChat);
      window.removeEventListener("blubbo-pet-error", onPetError);
      window.removeEventListener("blubbo-open-settings", onOpenSettings);
    };
  }, []);
  useEffect(() => {
    if (streaming) setPetActivityError(false);
  }, [streaming]);
  const petActivity = {
    streaming,
    petStreaming: petChatStreaming,
    toolRunning: streaming && streamingTools.some((t) => t.status === "running"),
    approval: Boolean(approval),
    error: petActivityError
  };

  const petSyncRef = useRef({ active: null });
  petSyncRef.current.active = activeConvId;

  const handleSelectConv = async (convId) => {
    selectionRef.current++;
    setActiveConvId(convId);
    setView("chat");
    try {
      const full = await api.getConversation(convId);
      if (deletedConversations.current.has(convId)) return;
      setActiveConv(full);
      setTodos(Array.isArray(full.todos) ? full.todos : []);
      if (full.botId) setActiveBotId(full.botId);
      if (full.modelId) setSelectedModelId(full.modelId);
      api.getTurnStatus(convId).then((st) => {
        if (st?.running) attachRunningTurn(convId);
        else setQueuedMessages(st?.queue || []);
      }).catch(() => {});
    } catch (err) {
      showToast("无法加载对话: " + err.message);
    }
  };

  useEffect(() => {
    const open = (e) => {
      const id = e.detail?.id;
      if (!id) return;
      refreshConversations().catch(() => {});
      if (e.detail?.isGroup) {
        setGroupId(id);
        navigate("groups");
        return;
      }
      handleSelectConv(id);
    };
    window.addEventListener("blubbo-open-conversation", open);
    return () => window.removeEventListener("blubbo-open-conversation", open);
  }, []);

  const draftBot = bots.find((b) => b.id === activeBotId);
  const botDefaultProjectId = !projectCleared && draftBot?.defaultProjectId && projects.some((p) => p.id === draftBot.defaultProjectId)
    ? draftBot.defaultProjectId : null;
  const currentProjectId = activeConv ? (activeConv.projectId || null) : (draftProjectId || botDefaultProjectId);

  const handleNewConv = async (folderId = null, options = {}) => {
    selectionRef.current++;
    const inheritedId = options.projectId !== undefined ? options.projectId : currentProjectId;
    let project = projects.find((p) => p.id === inheritedId);
    if (!project && !inheritedId && !projectCleared && options.projectId === undefined) {
      const candidateBot = bots.find((b) => b.id === activeBotId);
      const fallback = candidateBot?.defaultProjectId && projects.find((p) => p.id === candidateBot.defaultProjectId);
      if (fallback) project = fallback;
    }
    const fromBotDefault = Boolean(project && !activeConv && !draftProjectId && options.projectId === undefined && project.id === bots.find((b) => b.id === activeBotId)?.defaultProjectId);
    const useDefault = project?.defaultBotId && !activeConv && !draftKeepBot && !options.keepBot && !fromBotDefault;
    const bot = (useDefault && bots.find((b) => b.id === project.defaultBotId)) || bots.find((b) => b.id === activeBotId) || bots[0];
    const modelId = useDefault && bot?.id !== activeBotId
      ? (bot?.defaultModelId || models[0]?.id)
      : (selectedModelId || bot?.defaultModelId || models[0]?.id);
    const conv = await api.createConversation({
      title: "新对话",
      botId: bot?.id,
      folderId,
      modelId,
      projectId: project?.id || null
    });
    if (bot?.id !== activeBotId) {
      setActiveBotId(bot?.id || null);
      setSelectedModelId(modelId);
    }
    setActiveConvId(conv.id);
    setActiveConv(conv);
    setView("chat");
    const list = await api.listConversations(searchQuery);
    setConversations(list);
    return conv;
  };

  const openBotSettings = () => {
    setCreateBotRequest(0);
    setEditBotRequest(null);
    setSettingsTab("bots");
    setSettingsOpen(true);
  };

  const switchBotFromHeader = async (botId) => {
    if (streaming) throw new Error("请等待当前回复完成或停止生成后再切换智能体");
    const bot = bots.find((b) => b.id === botId);
    if (!bot) return false;
    if (view === "chat" && bot.id === (activeConv?.botId || activeBotId)) return true;
    const requestId = ++selectionRef.current;
    const modelId = bot.defaultModelId || models[0]?.id || null;

    if (view === "chat" && activeConvId) {
      const latest = await api.getConversation(activeConvId);
      if (requestId !== selectionRef.current) return false;
      if (!latest.messages?.length) {
        const updated = await api.updateConversation(latest.id, { botId: bot.id, modelId });
        if (requestId !== selectionRef.current) return false;
        setActiveBotId(bot.id);
        setSelectedModelId(modelId);
        setActiveConv(updated);
        setConversations(await api.listConversations(searchQuery));
        return true;
      }
    }

    setActiveBotId(bot.id);
    setSelectedModelId(modelId);
    setDraftProjectId(currentProjectId);
    setDraftKeepBot(true);
    setActiveConvId(null);
    setActiveConv(null);
    setView("chat");
    return true;
  };

  const updateProjects = async (list) => {
    setProjects(list);
    if (draftProjectId && !list.some((p) => p.id === draftProjectId)) setDraftProjectId(null);
    if (activeConvId) {
      if (activeConv?.projectId) {
        const project = list.find((p) => p.id === activeConv.projectId);
        setActiveConv((prev) => prev && prev.id === activeConvId ? {
          ...prev,
          projectId: project?.id || null,
          workspacePath: project ? project.folderPath : ""
        } : prev);
      }
    }
  };

  const selectProject = async (projectId) => {
    if (streaming) throw new Error("请等待当前回复完成后再切换项目");
    const project = projectId ? (projects.find((p) => p.id === projectId) || null) : null;
    let chosen = project;
    if (projectId && !chosen) {
      const res = await fetch("/api/projects");
      if (res.ok) chosen = (await res.json()).find((p) => p.id === projectId) || null;
    }
    if (projectId && !chosen) throw new Error("项目不存在");

    setProjectCleared(!projectId);
    if (!activeConvId) {
      // Validate the directory through the existing folder browser before storing a draft.
      if (chosen) {
        const res = await fetch("/api/fs/dirs?path=" + encodeURIComponent(chosen.folderPath));
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || "项目文件夹不存在");
        }
      }
      setDraftProjectId(chosen?.id || null);
      setDraftKeepBot(false);
    } else {
      const res = await fetch("/api/conversations/" + activeConvId + "/workspace", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: chosen?.id || null })
      });
      let data = await res.json();
      if (!res.ok) throw new Error(data.error || "无法切换项目");
      const defaultBot = chosen?.defaultBotId && bots.find((b) => b.id === chosen.defaultBotId);
      if (defaultBot && !data.messages?.length) {
        data = await api.updateConversation(data.id, {
          botId: defaultBot.id,
          modelId: defaultBot.defaultModelId || models[0]?.id || null
        });
      }
      setActiveConv(data);
    }
    const defaultBot = chosen?.defaultBotId && bots.find((b) => b.id === chosen.defaultBotId);
    if (defaultBot && !activeConv?.messages?.length) {
      setActiveBotId(defaultBot.id);
      setSelectedModelId(defaultBot.defaultModelId || models[0]?.id || null);
    }
  };

  const inheritProjectForNewChat = () => {
    setDraftProjectId(currentProjectId);
    setDraftKeepBot(false);
    const project = projects.find((p) => p.id === currentProjectId);
    const bot = project?.defaultBotId && bots.find((b) => b.id === project.defaultBotId);
    if (bot) {
      setActiveBotId(bot.id);
      setSelectedModelId(bot.defaultModelId || models[0]?.id || null);
    }
  };

  const deleteBotFromHeader = async (id) => {
    if (streaming) throw new Error("请等待当前回复完成或停止生成后再删除智能体");
    await api.deleteBot(id);
    const data = await refreshBootstrap();
    showToast("已删除智能体");
    if (activeBotId === id || activeConv?.botId === id) {
      selectionRef.current++;
      const next = data.bots?.find((b) => b.id === data.settings?.primaryBotId) || data.bots?.[0];
      setActiveBotId(next?.id || null);
      setSelectedModelId(next?.defaultModelId || data.models?.[0]?.id || null);
      setActiveConvId(null);
      setActiveConv(null);
    }
  };

  const botHeaderMenu = {
    bots,
    primaryBotId,
    group: headerGroup,
    onSwitch: switchBotFromHeader,
    onEdit: (id) => {
      setCreateBotRequest(0);
      setEditBotRequest((prev) => ({ id, nonce: (prev?.nonce || 0) + 1 }));
      setSettingsTab("bots");
      setSettingsOpen(true);
    },
    onPrimary: async (id) => {
      await api.setPrimaryBot(id);
      await refreshBootstrap();
      showToast("已设为主要智能体");
    },
    onDelete: deleteBotFromHeader,
    onCreate: () => {
      setEditBotRequest(null);
      setCreateBotRequest((n) => n + 1);
      setSettingsTab("bots");
      setSettingsOpen(true);
    },
    onManage: openBotSettings
  };

  const fireBrowserNotification = (n) => {
    if (settings?.notificationsEnabled === false) return;
    if (typeof Notification === "undefined") return;
    if (Notification.permission === "granted" && document.hidden) {
      try { new Notification(n?.title || "Blubbo", { body: n?.body || "" }); } catch {}
    }
  };

  const makeTurnHandlers = (convId) => ({
    onResumeState(st) {
      if (st?.text) setStreamingText(st.text);
      if (st?.activity) setStreamingActivity(st.activity);
      if (Array.isArray(st?.todos)) setTodos(st.todos);
      if (Array.isArray(st?.queue)) setQueuedMessages(st.queue);
      if (st?.pendingApproval) setApproval(st.pendingApproval);
    },
    onUserMessage({ message, title }) {
      setActiveConv((prev) =>
        prev ? { ...prev, title: title || prev.title, messages: [...(prev.messages || []), message] } : prev
      );
    },
    onDelta({ text }) {
      setStreamingText((prev) => prev + text);
    },
    onActivity(data) { setStreamingActivity((prev) => reduceActivity(prev, data)); },
    onToolStart(tc) {
      setStreamingTools((prev) => [...prev, { ...tc, status: "running" }]);
    },
    onToolResult(tc) {
      if (tc?.result?.appearanceChanged) loadAppearance().catch(() => {});
      setStreamingTools((prev) =>
        prev.map((item) => (item.id === tc.id ? { ...tc, status: "done" } : item))
      );
    },
    onMediaProgress(p) { setMediaProgress(p); },
    onApprovalRequest(p) { setApproval(p); },
    onApprovalResolved() { setApproval(null); },
    onTodosUpdated({ todos: nextTodos }) { setTodos(Array.isArray(nextTodos) ? nextTodos : []); },
    onQueueUpdated({ queue }) { setQueuedMessages(Array.isArray(queue) ? queue : []); },
    onSteerInjected({ content }) { showToast("已插话：" + String(content || "").slice(0, 30)); },
    onNotify(n) { fireBrowserNotification(n); },
    onDone({ message }) {
      if (soundRef.current && message.content && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(message.content);
        utterance.lang = "zh-CN";
        const speakingBot = bots.find((b) => b.id === (message.botId || activeConv?.botId || activeBotId));
        const voice = speakingBot?.voiceURI && window.speechSynthesis.getVoices().find((v) => v.voiceURI === speakingBot.voiceURI);
        if (voice) utterance.voice = voice;
        window.speechSynthesis.speak(utterance);
      }
      setActiveConv((prev) => {
        if (!prev) return prev;
        if ((prev.messages || []).some((m) => m.id === message.id)) return prev;
        return { ...prev, messages: [...(prev.messages || []), message] };
      });
    },
    onError({ error }) {
      setPetActivityError(true);
      showToast("对话出错: " + error);
    }
  });

  const attachRunningTurn = async (convId) => {
    if (streaming) return;
    setStreaming(true);
    setStreamingText("");
    setStreamingTools([]);
    setStreamingActivity(emptyActivity());
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await resumeChatStream(convId, makeTurnHandlers(convId), controller.signal);
      const full = await api.getConversation(convId);
      setActiveConv(full);
      setTodos(Array.isArray(full.todos) ? full.todos : []);
    } catch {}
    finally {
      setStreaming(false);
      setMediaProgress(null);
      setApproval(null);
      setStreamingText("");
      setStreamingTools([]);
      abortRef.current = null;
    }
  };

  const handleSendMessage = async ({ content, images, attachments, mentions = [], mode, planMode = false, modelId, targetConversation = null }) => {
    let convId = targetConversation?.id || activeConvId;
    let currentConv = targetConversation || activeConv;
    if (!convId || !currentConv) {
      currentConv = await handleNewConv(null);
      convId = currentConv.id;
    }

    setStreaming(true);
    setStreamingText("");
    setStreamingTools([]);
    setStreamingActivity(emptyActivity());
    setMediaProgress(null);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await sendChatMessage(
        convId,
        { content, images, attachments, mentions, mode, planMode, modelId },
        makeTurnHandlers(convId),
        controller.signal
      );
      const list = await api.listConversations(searchQuery);
      setConversations(list);
    } catch (err) {
      if (err.name !== "AbortError") {
        showToast("发送失败: " + err.message);
      }
    } finally {
      setStreaming(false);
      setMediaProgress(null);
      setApproval(null);
      setStreamingText("");
      setStreamingTools([]);
      abortRef.current = null;
    }
  };

  const reviewBridge = useRef(null);
  reviewBridge.current = async (detail) => {
    if (streaming) throw new Error("当前对话仍在生成回复，请等待完成或停止后再让 Bot 修复");
    const target = await api.getConversation(detail.conversationId);
    await handleSelectConv(target.id);
    setView("chat");
    setSettingsOpen(false);
    // The review closes once the fix is handed off; the conversation displays the running turn.
    void handleSendMessage({ content: detail.content, images: [], attachments: [], mentions: [], mode: "chat", planMode: false, modelId: target.modelId || undefined, targetConversation: target });
  };
  const previewBridge = useRef(null);
  previewBridge.current = async (detail) => {
    if (streaming) throw new Error("当前对话仍在生成回复，请等待完成或停止后再让 Bot 修改");
    let target;
    if (detail.context?.conversationId) {
      target = await api.getConversation(detail.context.conversationId);
      await handleSelectConv(target.id);
    } else {
      target = await handleNewConv(null, { projectId: detail.context?.projectId || null });
      detail.onConversation?.(target.id);
    }
    setView("chat");
    setSettingsOpen(false);
    const full = await api.getConversation(target.id);
    void handleSendMessage({ content: detail.content, images: [], attachments: [], mentions: [], mode: "chat", planMode: false, modelId: full.modelId || undefined, targetConversation: full });
  };
  const previewAppContext = useRef(null);
  previewAppContext.current = {
    conversationId: activeConv?.id || undefined,
    projectId: activeConv ? (activeConv.projectId || undefined) : (currentProjectId || undefined)
  };
  const reviewContext = useRef(null);
  reviewContext.current = { activeConv, currentProjectId, projects, activeBotId, selectedModelId };
  useEffect(() => {
    const fix = (e) => {
      if (!e.detail) return;
      e.detail.promise = reviewBridge.current(e.detail);
    };
    const open = (e) => {
      const d = e.detail;
      const c = reviewContext.current;
      if (!d || !c) return;
      if (d.projectId && !d.conversationId && c.activeConv?.projectId === d.projectId) {
        d.conversationId = c.activeConv.id;
        delete d.projectId;
      } else if (!d.conversationId && !d.projectId && c.activeConv) {
        d.conversationId = c.activeConv.id;
      } else if (d.useCurrent) {
        if (c.activeConv) d.conversationId = c.activeConv.id;
        else if (c.currentProjectId) d.projectId = c.currentProjectId;
        d.botId = c.activeBotId || undefined;
      }
    };
    window.addEventListener("blubbo-review-fix", fix);
    window.addEventListener("blubbo-open-review", open, true);
    return () => {
      window.removeEventListener("blubbo-review-fix", fix);
      window.removeEventListener("blubbo-open-review", open, true);
    };
  }, []);
  useEffect(() => {
    const changed = async (e) => {
      try {
        const list = await api.listConversations(searchQuery);
        setConversations(list);
        const id = e.detail?.conversationId;
        if (id && id === activeConvId) {
          const full = await api.getConversation(id);
          setActiveConv(full);
        }
      } catch {}
    };
    window.addEventListener("blubbo-review-changed", changed);
    return () => window.removeEventListener("blubbo-review-changed", changed);
  }, [activeConvId, searchQuery]);

  const previewConversationId = activeConvId || "";
  useEffect(() => {
    const c = previewAppContext.current || {};
    window.dispatchEvent(new CustomEvent("blubbo-preview-context", { detail: c }));
  }, [previewConversationId, currentProjectId, activeConv?.id]);
  useEffect(() => {
    const open = (e) => {
      const d = e.detail;
      if (!d) return;
      const c = previewAppContext.current || {};
      if (d.projectId && !d.conversationId && c.projectId === d.projectId && c.conversationId) d.conversationId = c.conversationId;
      if (d.projectId && d.conversationId) delete d.projectId;
      if (!d.conversationId && !d.projectId) {
        if (c.conversationId) d.conversationId = c.conversationId;
        else if (c.projectId) d.projectId = c.projectId;
      }
    };
    const edit = (e) => { if (e.detail) e.detail.promise = previewBridge.current(e.detail); };
    const get = (e) => { Object.assign(e.detail, previewAppContext.current || {}); };
    window.addEventListener("blubbo-side-preview", open, true);
    window.addEventListener("blubbo-preview-edit", edit);
    window.addEventListener("blubbo-preview-get-context", get);
    return () => {
      window.removeEventListener("blubbo-side-preview", open, true);
      window.removeEventListener("blubbo-preview-edit", edit);
      window.removeEventListener("blubbo-preview-get-context", get);
    };
  }, []);

  const handleStopStreaming = () => {
    if (activeConvId) api.stopTurn(activeConvId).catch(() => {});
    abortRef.current?.abort();
  };

  const settingsActions = {
    createModel: async (body) => { await api.createModel(body); await refreshBootstrap(); showToast("已添加模型"); },
    updateModel: async (id, body) => { await api.updateModel(id, body); await refreshBootstrap(); showToast("已更新模型"); },
    deleteModel: async (id) => { await api.deleteModel(id); await refreshBootstrap(); showToast("已删除模型"); },

    createBot: async (body) => { await api.createBot(body); await refreshBootstrap(); showToast("已新建智能体"); },
    updateBot: async (id, body) => { await api.updateBot(id, body); await refreshBootstrap(); showToast("已保存智能体"); },
    setPrimaryBot: async (id) => { await api.setPrimaryBot(id); await refreshBootstrap(); showToast("已设为主要智能体"); },
    deleteBot: async (id) => { await api.deleteBot(id); await refreshBootstrap(); showToast("已删除智能体"); },

    createSkill: async (body) => { await api.createSkill(body); await refreshBootstrap(); showToast("已保存技能"); },
    updateSkill: async (id, body) => { await api.updateSkill(id, body); await refreshBootstrap(); showToast("已更新技能"); },
    importSkill: async (body) => { await api.importSkill(body); await refreshBootstrap(); showToast("已导入 SKILL.md"); },
    deleteSkill: async (id) => { await api.deleteSkill(id); await refreshBootstrap(); showToast("已删除技能"); },

    createMcp: async (body) => { await api.createMcp(body); await refreshBootstrap(); showToast("已添加 MCP 服务器"); },
    updateMcp: async (id, body) => { await api.updateMcp(id, body); await refreshBootstrap(); showToast("已更新 MCP 服务器"); },
    deleteMcp: async (id) => { await api.deleteMcp(id); await refreshBootstrap(); showToast("已删除 MCP 服务器"); },
    connectMcp: async (id) => {
      const res = await api.connectMcp(id);
      await refreshBootstrap();
      if (res.runtime?.status === "connected") {
        showToast(`已连接，发现 ${res.runtime.tools.length} 个工具`);
      } else {
        showToast("连接失败: " + (res.runtime?.error || "未知错误"));
      }
    },
    disconnectMcp: async (id) => { await api.disconnectMcp(id); await refreshBootstrap(); showToast("已断开 MCP"); },

    reloadPlugins: async () => { await api.reloadPlugins(); await refreshBootstrap(); showToast("插件已重新扫描"); },
    togglePlugin: async (id, enabled) => { await api.togglePlugin(id, enabled); await refreshBootstrap(); showToast(enabled ? "已启用插件" : "已禁用插件"); }
  };

  useEffect(() => {
    const timer = setInterval(() => refreshPolling.current?.(), 10000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
      if (e.key === "Escape" && canDismiss(".search-overlay")) setSearchOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!settingsOpen) return;
    const onKey = (e) => { if (e.key === "Escape" && canDismiss(".settings-modal-backdrop")) setSettingsOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [settingsOpen]);

  if (loading) {
    return (
      <div style={{ height: "100vh", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-muted)" }}>
        正在加载 Blubbo…
      </div>
    );
  }

  const activeBot = bots.find((b) => b.id === activeBotId) || bots[0];
  const activePage = view === "chat" ? "chat" : view === "settings" ? settingsTab : workspacePage;
  const currentModel = models.find((m) => m.id === (selectedModelId || activeBot?.defaultModelId)) || models[0];

  const navigate = (page) => {
    setMobileSidebarOpen(false);
    if (page === "chat") setView("chat");
    else if (page === "skills" || page === "mcp") {
      setWorkspacePage(page);
      setView("extension");
    } else if (page === "groups" || page === "tasks" || page === "files") {
      setWorkspacePage(page);
      setView("workspace");
    } else {
      setSettingsTab(page === "automation" ? "tasks" : page);
      setSettingsOpen(true);
    }
  };

  const openSearchResult = (id, isGroup = false) => {
    if (isGroup) {
      setGroupId(id);
      navigate("groups");
      return;
    }
    if (streaming) { showToast("请等待当前回复完成或停止生成后再切换对话"); return; }
    handleSelectConv(id);
  };

  const deleteConversationById = async (target) => {
    const id = target.id;
    const known = conversations.find((c) => c.id === id);
    const isGroup = Boolean(target.isGroup || known?.isGroup || (activeConv?.id === id && activeConv.isGroup));
    const isActive = activeConvId === id || activeConv?.id === id;
    if (isActive && streaming) throw new Error("请先停止当前回复，再删除这个对话");
    if (isGroup) {
      const res = await fetch("/api/groups/" + encodeURIComponent(id), { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "请求失败 (" + res.status + ")");
    } else {
      await api.deleteConversation(id);
    }
    deletedConversations.current.add(id);
    setConversations((prev) => prev.filter((c) => c.id !== id));
    setBotPreviews((prev) => Object.fromEntries(Object.entries(prev || {}).filter(([, p]) => p?.conversationId !== id)));
    if (petSyncRef.current.active === id) {
      selectionRef.current++;
      petSyncRef.current.active = null;
      setActiveConvId(null);
      setActiveConv(null);
      setDetailsOpen(false);
    }
    setActiveConv((prev) => prev?.id === id ? null : prev);
    setActiveConvId((prev) => prev === id ? null : prev);
    if (groupId === id) {
      setGroupId(null);
      setHeaderGroup(null);
    }
    showToast("对话已删除");
    try { setConversations(await api.listConversations(searchQuery)); } catch {}
  };

  const refreshConversations = async () => {
    try { setConversations(await api.listConversations(searchQuery)); } catch {}
  };

  const toggleSidebar = () => {
    if (window.innerWidth <= 820) setMobileSidebarOpen((v) => !v);
    else setSidebarHidden((v) => !v);
  };

  refreshPolling.current = () => { if (!streamingPolling.current) refreshConversations(); };
  streamingPolling.current = streaming;

  const toggleSound = () => {
    if (!sound && !("speechSynthesis" in window)) { showToast("当前浏览器不支持语音朗读"); return; }
    const next = !sound;
    soundRef.current = next;
    setSound(next);
    localStorage.setItem("agent-studio-sound", next ? "1" : "0");
    if (!next) window.speechSynthesis?.cancel();
  };



  const floatingPillNewConv = () => {
    if (streaming) { showToast("请等待当前回复完成或停止生成"); return; }
    inheritProjectForNewChat();
    selectionRef.current++;
    setActiveConvId(null); setActiveConv(null); setView("chat");
  };
  const floatingIsGroup = view === "workspace" && (activePage === "groups");
  const floatingPill = (view === "chat" || floatingIsGroup) ? (
    <div className="chat-floating-nav">
      <BotHeaderPill key={floatingIsGroup ? "groups" : "chat"} {...botHeaderMenu}
        panelOpen={Boolean(botSidePanelId)}
        onOpenPanel={() => {
          const id = (activeConv && activeConv.botId) || activeBotId;
          setDetailsOpen(false);
          setBotSidePanelId((prev) => prev && prev === id ? null : id);
        }}
        activeBot={activeConv ? (bots.find((b) => b.id === activeConv.botId) || activeBot) : activeBot}
        groupMode={floatingIsGroup} conversations={conversations} conversation={activeConv}
        onSelectConv={(id) => openSearchResult(id)} onNewConv={floatingPillNewConv} />
    </div>
  ) : null;

  return (
    <div className="workspace-root">
      <AppHeader
        view={view} page={activePage} conversation={activeConv} conversations={conversations}
        onSelectConv={(id) => openSearchResult(id)}
        onNewConv={() => {
          if (streaming) { showToast("请等待当前回复完成或停止生成"); return; }
          inheritProjectForNewChat();
          selectionRef.current++;
          setActiveConvId(null); setActiveConv(null); setView("chat");
        }}
        onToggleSidebar={toggleSidebar}
        onToggleDetails={() => { setBotSidePanelId(null); setDetailsOpen((v) => !v); }} detailsOpen={detailsOpen}
        onOpenSearch={() => setSearchOpen(true)}
        sound={sound} onToggleSound={toggleSound}
        theme={theme} onToggleTheme={handleToggleTheme}
        onOpenSettings={(p) => navigate(p === "__search" ? "search" : p)}
        localName={localName}
        onSaveName={(name) => {
          const value = name.trim() || "本地用户";
          setLocalName(value); localStorage.setItem("agent-studio-user", value);
        }}
        activeBot={activeConv ? (bots.find((b) => b.id === activeConv.botId) || activeBot) : activeBot}
        botMenu={botHeaderMenu}
        sidebarHidden={sidebarHidden}
      />
    <div className={"app-shell " + (sidebarHidden ? "sidebar-hidden" : "")}>
      <Sidebar
        open={mobileSidebarOpen}
        activePage={activePage}
        onNavigate={navigate}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        bots={bots}
        botPreviews={botPreviews}
        primaryBotId={primaryBotId}
        onCreateBot={() => { setCreateBotRequest((n) => n + 1); setSettingsTab("bots"); setSettingsOpen(true); }}
        botListCollapsed={botListCollapsed}
        onToggleBotList={() => setBotListCollapsed((v) => !v)}
        onBotContextMenu={(id, x, y) => setBotContextMenu({ id, x, y })}
        activeBotId={activeBot?.id}
        onSelectBot={handleSelectBot}
        localName={localName}
        onOpenSettings={(t) => { setSettingsTab(t); setSettingsOpen(true); }}
        folders={folders}
        conversations={conversations}
        activeConvId={activeConvId}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onSelectConv={handleSelectConv}
        onNewConv={handleNewConv}
        onRenameConv={async (id, title) => {
          await api.updateConversation(id, { title });
          if (activeConv?.id === id) setActiveConv((p) => ({ ...p, title }));
          setConversations(await api.listConversations(searchQuery));
        }}
        onDeleteConv={(id) => deleteConversationById({ id })}
        onMoveConv={async (id, folderId) => {
          await api.updateConversation(id, { folderId });
          setConversations(await api.listConversations(searchQuery));
          showToast("已移动对话");
        }}
        onCreateFolder={async (body) => {
          await api.createFolder(body);
          await refreshBootstrap();
          showToast("已创建文件夹");
        }}
        onRenameFolder={async (id, name) => {
          await api.updateFolder(id, { name });
          await refreshBootstrap();
        }}
        onDeleteFolder={async (id) => {
          await api.deleteFolder(id);
          await refreshBootstrap();
          showToast("已删除文件夹");
        }}
      />

      {view === "extension" ? (
        <div className="standalone-extension">
          <SettingsView
            key={workspacePage}
            embedded
            tab={workspacePage}
            primaryBotId={primaryBotId}
            createBotRequest={createBotRequest}
            onChangeTab={(t) => {
              if (t === "skills" || t === "mcp") navigate(t);
              else { setSettingsTab(t); setSettingsOpen(true); }
            }}
            onBack={() => setView("chat")}
            theme={theme}
            onToggleTheme={handleToggleTheme}
            dataDir={dataDir}
            models={models}
            bots={bots}
            skills={skills}
            mcpServers={mcpServers}
            plugins={plugins}
            actions={settingsActions}
          />
        </div>
      ) : view === "workspace" ? (
        <div className={"main-area" + (workspacePage === "groups" ? " has-floating-nav" : "")}>
          {workspacePage === "groups" && floatingPill}
          <div className={"ws-scroll" + (workspacePage === "groups" ? " ws-scroll-groups" : "")}>
            <div className={"ws-inner " + (workspacePage === "groups" ? "ws-inner-groups" : "")}>
              {workspacePage === "files" && <FilesPage onToast={showToast} />}
              {workspacePage === "groups" && <GroupsPage key={groupId || "groups"} bots={bots} initialGroupId={groupId} onChanged={refreshConversations} onActiveGroupChange={setHeaderGroup} />}
              {workspacePage === "search" && <SearchPage bots={bots} onOpenConversation={(id, isGroup) => { setSettingsOpen(false); openSearchResult(id, isGroup); }} />}
              {workspacePage === "tasks" && <TasksPage bots={bots} activeBotId={activeBot?.id} onOpenConversation={openSearchResult} createRequest={taskCreateRequest} />}
              {workspacePage === "channels" && <ChannelsPage bots={bots} />}
              {workspacePage === "memory" && <MemoryPage bots={bots} activeBotId={activeBot?.id} />}
              {workspacePage === "logs" && <LogsPage />}
              {workspacePage === "usage" && <UsagePage bots={bots} models={models} />}
            </div>
          </div>
        </div>
      ) : (
        <ChatView
          floatingNav={floatingPill}
          bot={activeBot}
          onBotSaved={(updated) => setBots((prev) => prev.map((b) => b.id === updated.id ? { ...b, ...updated } : b))}
          bots={bots}
          models={models}
          conversation={activeConv}
          projects={projects}
          currentProjectId={currentProjectId}
          onSelectProject={selectProject}
          onProjectsChanged={updateProjects}
          selectedModelId={selectedModelId || activeBot?.defaultModelId || models[0]?.id}
          onSelectModel={async (mid) => {
            setSelectedModelId(mid);
            if (activeConvId) {
              await api.updateConversation(activeConvId, { modelId: mid });
            }
          }}
          streaming={streaming}
          streamingText={streamingText}
          streamingTools={streamingTools}
          streamingActivity={streamingActivity}
          onSendMessage={handleSendMessage}
          onStopStreaming={handleStopStreaming}
          onOpenMobileMenu={() => setMobileSidebarOpen((v) => !v)}
          mediaProgress={mediaProgress}
          settings={settings}
          approval={approval}
          onApproval={async (decision) => {
            if (!approval?.id) return;
            await api.resolveApproval(approval.id, decision);
            setApproval(null);
          }}
          todos={todos}
          queuedMessages={queuedMessages}
          onEnqueueMessage={async (item) => {
            if (!activeConvId) return;
            try {
              const res = await api.enqueueTurnMessage(activeConvId, item);
              if (Array.isArray(res.queue)) setQueuedMessages(res.queue);
              showToast(item.mode === "steer" ? "已插入补充说明，将在下一步生效" : "已加入排队");
            } catch (err) {
              showToast("操作失败: " + err.message);
            }
          }}
          onReloadConversation={async () => {
            if (!activeConvId) return;
            const full = await api.getConversation(activeConvId);
            setActiveConv(full);
            setTodos(Array.isArray(full.todos) ? full.todos : []);
          }}
          onToast={(msg) => showToast(msg)}
          onOpenSettings={(t) => { setSettingsTab(t || "models"); setSettingsOpen(true); }}
          onConversationPatch={async (patch) => {
            let convId = activeConvId;
            if (!convId) {
              const created = await handleNewConv(null);
              convId = created.id;
            }
            if (patch.workspacePath !== undefined) {
              const res = await fetch("/api/conversations/" + convId + "/workspace", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspacePath: patch.workspacePath }) });
              const data = await res.json();
              if (!res.ok) { showToast(data.error || "无法设置文件夹"); return; }
              setActiveConv(data);
              return;
            }
            const updated = await api.updateConversation(convId, patch);
            setActiveConv((prev) => ({ ...(prev || {}), ...updated, messages: prev?.messages || updated.messages }));
          }}
        />
      )}


      {botSidePanelId && bots.some((b) => b.id === botSidePanelId) && (
        <BotSidePanel
          bot={bots.find((b) => b.id === botSidePanelId)}
          primaryBotId={primaryBotId}
          projects={projects}
          bots={bots}
          refreshKey={activeConv?.updatedAt || ""}
          onClose={() => setBotSidePanelId(null)}
          onOpenBrowser={(id) => setBrowserViewerBotId(id)}
          onBotSaved={(updated) => setBots((prev) => prev.map((b) => b.id === updated.id ? { ...b, ...updated } : b))}
          onProjectsChanged={updateProjects}
          onCreateRoutine={(id) => {
            setTaskCreateRequest((prev) => ({ botId: id, nonce: (prev?.nonce || 0) + 1 }));
            navigate("tasks");
          }}
        />
      )}

      {botContextMenu && (() => {
        const target = bots.find((b) => b.id === botContextMenu.id);
        if (!target) return null;
        const close = () => setBotContextMenu(null);
        const left = Math.max(8, Math.min(botContextMenu.x, window.innerWidth - 190));
        const top = Math.max(8, Math.min(botContextMenu.y, window.innerHeight - 190));
        return (
          <div className="bot-context-backdrop" onMouseDown={close} onContextMenu={(e) => { e.preventDefault(); close(); }}>
            <div className="bot-context-menu" role="menu" aria-label="Bot 操作" style={{ left, top }} onMouseDown={(e) => e.stopPropagation()}>
              <button type="button" role="menuitem" onClick={() => { close(); botHeaderMenu.onCreate(); }}>新建 Bot</button>
              <button type="button" role="menuitem" onClick={() => { close(); setDetailsOpen(false); setBotSidePanelId(target.id); }}>编辑 Bot</button>
              {target.id !== primaryBotId && <button type="button" role="menuitem" onClick={() => { close(); botHeaderMenu.onPrimary(target.id).catch((e) => showToast(e.message)); }}>设为主要</button>}
              <button type="button" role="menuitem" className="danger" disabled={bots.length <= 1} onClick={() => {
                close();
                if (window.confirm("确定删除智能体「" + target.name + "」？")) {
                  botHeaderMenu.onDelete(target.id).then(() => setBotSidePanelId((prev) => prev === target.id ? null : prev)).catch((e) => showToast(e.message));
                }
              }}>删除 Bot</button>
            </div>
          </div>
        );
      })()}

      {detailsOpen && <aside className="details-panel" aria-label="详情面板">
        <div className="ws-between"><strong>当前详情</strong><button className="icon-btn" onClick={() => setDetailsOpen(false)} aria-label="关闭详情面板"><PanelRightClose size={16}/></button></div>
        <div className="details-bot"><BotAvatar bot={activeBot} size={56} primary={activeBot?.id === primaryBotId}/><strong>{activeBot?.name}</strong><p className="ws-muted">{activeBot?.description}</p></div>
        <div className="details-section" onContextMenu={conversationMenu(activeConv)}><span className="ws-muted">当前对话</span><div>{activeConv?.title || "新对话"}</div><span className="ws-muted">{activeConv?.messages?.length || 0} 条消息</span></div>
        <div className="details-section"><span className="ws-muted">当前模型</span>
          <select className="select-input" value={currentModel?.id || ""} onChange={async (e) => {
            const mid=e.target.value; setSelectedModelId(mid);
            if(activeConvId) await api.updateConversation(activeConvId,{modelId:mid});
          }}>{models.map(m=><option key={m.id} value={m.id}>{m.displayName}</option>)}</select>
        </div>
        <div className="details-section"><span className="ws-muted">能力</span><div>技能 {activeBot?.enabledSkillIds?.length || 0} · MCP {activeBot?.enabledMcpIds?.length || 0} · 插件 {activeBot?.enabledPluginIds?.length || 0}</div></div>
        <button className="btn" onClick={() => navigate("bots")}>管理智能体</button>
        <button className="btn" onClick={() => navigate("memory")}>查看记忆</button>
        <button className="btn" onClick={() => navigate("usage")}>查看用量</button>
      </aside>}

      
      {browserViewerBotId && bots.some((b) => b.id === browserViewerBotId) && (
        <BrowserViewer bot={bots.find((b) => b.id === browserViewerBotId)} onClose={() => setBrowserViewerBotId(null)} />
      )}

      {settingsOpen && (
        <div className="settings-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setSettingsOpen(false); }}>
          <div className="settings-modal" role="dialog" aria-modal="true" aria-label="设置">
            <button type="button" className="icon-btn settings-modal-close" aria-label="关闭设置" title="关闭" onClick={() => setSettingsOpen(false)}><X size={18} /></button>
            <SettingsHub
              tab={settingsTab}
              primaryBotId={primaryBotId}
              createBotRequest={createBotRequest}
              editBotRequest={editBotRequest}
              onChangeTab={setSettingsTab}
              onBack={() => setSettingsOpen(false)}
              theme={theme}
              onToggleTheme={handleToggleTheme}
              dataDir={dataDir}
              models={models}
              bots={bots}
              skills={skills}
              mcpServers={mcpServers}
              plugins={plugins}
              actions={settingsActions}
              settings={settings}
              onSaveSettings={async (body) => { const next = await api.updateSettings(body); setSettings(next); }}
              localName={localName}
              onSaveName={(name) => { const value = (name || "").trim() || "本地用户"; setLocalName(value); localStorage.setItem("agent-studio-user", value); }}
              activeBotId={activeBot?.id}
              onBotSaved={(updated) => setBots((prev) => prev.map((b) => b.id === updated.id ? { ...b, ...updated } : b))}
              onOpenConversation={(id, isGroup) => { setSettingsOpen(false); refreshConversations().catch(() => {}); openSearchResult(id, isGroup); }}
            />
    
          </div>
        </div>
      )}

      {searchOpen && (
        <div className="search-overlay" onClick={() => setSearchOpen(false)}>
          <div className="search-dialog" onClick={(e) => e.stopPropagation()}>
            <SearchPage bots={bots} onOpenConversation={(id, isGroup) => { setSearchOpen(false); openSearchResult(id, isGroup); }} />
          </div>
        </div>
      )}

      <DesktopPet
        activity={petActivity}
        settings={settings}
        bots={bots}
        primaryBotId={primaryBotId}
        onNewConv={() => { inheritProjectForNewChat(); selectionRef.current++; setActiveConvId(null); setActiveConv(null); setView("chat"); }}
        onOpenSettings={(t) => { setSettingsTab(t); setSettingsOpen(true); }}
        onOpenConversation={(id) => { refreshConversations().catch(() => {}); handleSelectConv(id); }}
        onConversationChanged={async (id) => {
          refreshConversations().catch(() => {});
          if (id && petSyncRef.current.active === id) {
            try {
              const full = await api.getConversation(id);
              if (petSyncRef.current.active === id) setActiveConv(full);
            } catch {}
          }
        }}
      />
      <SidePreview />
      <ConversationActions onDelete={deleteConversationById} onError={showToast} />
      {toast && <div className="toast">{toast}</div>}
    </div>
      <StatusBar model={currentModel} streaming={streaming} onNavigate={navigate} />
    </div>
  );
}
