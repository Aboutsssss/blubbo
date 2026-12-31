import { initEnvironment } from "./runtime-env.js";
import { backfillWrittenFiles } from "./generated-files.js";
import { readJson, writeJson } from "./store.js";
import { registerPluginMarketRoutes } from "./plugin-market.js";
import { registerGoogleConnectors, removeGoogleConnectorCredentials } from "./google-connectors.js";
import { registerSandboxRoutes } from "./sandbox.js";
import { registerProjectInstructionRoutes } from "./project-instructions.js";
import { registerCommandTemplateRoutes } from "./command-templates.js";
import { registerTrayRoutes } from "./tray.js";
import { registerConversationExportRoutes, registerConversationForkRoute } from "./conversation-export.js";
import { registerIsolationRoutes } from "./windows-sandbox.js";
import { registerArchiveRoutes, permanentlyDeleteConversations } from "./archive.js";
import { registerWebSearchSettingsRoutes } from "./web-search-settings.js";
import express from "express";
import { applyAvatarChange, avatarChangeError, removeAvatar, registerAvatarRoutes } from "./avatars.js";
import { registerSlashRoutes } from "./slash.js";
import { registerBrowserRoutes, registerBrowserTools, closeAllBrowsers, closeBrowser } from "./browser-tools.js";
import { backfillFileBots, botLibraryFiles } from "./bot-library.js";
import cors from "cors";
import path from "node:path";
import fs from "node:fs";
import {
  DATA_DIR,
  ROOT_DIR,
  getBots,
  getConversations,
  getFolders,
  getMcpServers,
  getModels,
  getSettings,
  maskModel,
  saveBots,
  saveConversations,
  saveFolders,
  saveMcpServers,
  saveModels,
  saveSettings,
  uid,
  getBotPreviews,
  getPrimaryBotId,
  migratePrimaryBotName,
  migrateWebSearch,
  upgradeWebSearchPlugin,
  setPrimaryBotId
} from "./store.js";
import { deleteSkill, getSkill, importSkillMarkdown, listSkills, saveSkill, SKILLS_DIR } from "./skills.js";
import { getProjects, registerProjectRoutes } from "./projects.js";
import { listPlugins, loadPlugins } from "./plugins.js";
import {
  connectMcpServer,
  disconnectMcpServer,
  getAllMcpStatuses,
  getServerStatus,
  refreshMcpTools,
  shutdownAllMcp
} from "./mcp-manager.js";
import { runChatTurn } from "./chat-engine.js";
import { lockConversation, unlockConversation } from "./chat-engine.js";
import { registerContextRoutes } from "./context.js";
import { registerCostRoutes } from "./costs.js";
import { registerUpdateRoutes } from "./update-routes.js";
import { registerPreviewRoutes } from "./preview.js";
import { registerWorkspaceRoutes, startScheduler } from "./workspace.js";
import { registerLibraryRoutes } from "./library-routes.js";
import { validateBaseUrl, normalizeBaseUrl } from "./media.js";
import { registerModelDetectRoute } from "./model-detect.js";
import { registerPetRoutes } from "./pet-routes.js";
import { registerPetLibraryRoutes } from "./pets.js";
import { registerAppearanceRoutes } from "./appearance.js";
import { registerAgentRoutes } from "./agent-routes.js";
import { registerNotificationRoutes } from "./notifications.js";
import { registerFileHistoryRoutes } from "./file-history.js";
import { registerCodeReviewRoutes } from "./code-review.js";
import { registerMentionRoutes } from "./mentions.js";
import { registerTurnRoutes, startTurn } from "./turn-manager.js";
import { registerCodingAgentRoutes } from "./coding-agents.js";

const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 8795);

const app = express();
app.use(cors());
app.use(express.json({ limit: "30mb" }));

// Health check
app.get("/api/health", (_req, res) => {
  res.json({ ok: true, name: "Blubbo", version: "1.0.5", time: new Date().toISOString() });
});

// Bootstrap all state in one request
app.get("/api/bootstrap", (_req, res) => {
  const settings = getSettings();
  const models = getModels().map(maskModel);
  const bots = getBots();
  const folders = getFolders().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const conversations = getConversations().filter((c) => !c.isGroup)
    .map((c) => ({
      id: c.id,
      title: c.title,
      botId: c.botId,
      folderId: c.folderId || null,
      modelId: c.modelId || null,
      messageCount: c.messages?.length || 0,
      lastMessagePreview: (c.messages?.[c.messages.length - 1]?.content || "").slice(0, 80),
      createdAt: c.createdAt,
      updatedAt: c.updatedAt
    }))
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  const skills = listSkills();
  const plugins = listPlugins(settings.globalDisabledPlugins || []);
  const mcpStatuses = getAllMcpStatuses();
  const mcpServers = getMcpServers().map((s) => ({
    ...s,
    runtime: mcpStatuses[s.id] || { status: "disconnected", error: null, tools: [] }
  }));

  res.json({
    settings: { ...settings, primaryBotId: getPrimaryBotId() },
    botPreviews: getBotPreviews(),
    models,
    bots,
    folders,
    conversations,
    skills,
    plugins,
    mcpServers,
    dataDir: DATA_DIR
  });
});


const MODEL_TYPES = new Set(["chat", "image", "video"]);
const MEDIA_FORMATS = new Set(["openai-images", "ark-images", "generic-http", "openai-videos", "ark-video", "replicate", "fal", "generic-async"]);
function normalizeCaps(body, existing = {}) {
  const type = MODEL_TYPES.has(body.modelType) ? body.modelType : (existing.modelType || "chat");
  const caps = body.capabilities || existing.capabilities || {};
  if (type === "image") return { text: false, vision: false, tools: false, image: true };
  if (type === "video") return { text: false, vision: false, tools: false, video: true };
  return {
    text: caps.text !== false,
    vision: Boolean(caps.vision),
    tools: caps.tools !== false
  };
}
function mediaFields(body, existing = {}) {
  const type = MODEL_TYPES.has(body.modelType) ? body.modelType : (existing.modelType || "chat");
  const fmt = body.mediaFormat !== undefined ? body.mediaFormat : existing.mediaFormat;
  return {
    modelType: type,
    mediaFormat: type === "chat" ? "" : (MEDIA_FORMATS.has(fmt) ? fmt : (type === "image" ? "openai-images" : "openai-videos")),
    mediaConfig: body.mediaConfig && typeof body.mediaConfig === "object" ? body.mediaConfig : (existing.mediaConfig || {})
  };
}

// --- Models ---
registerModelDetectRoute(app);
app.get("/api/models", (_req, res) => {
  res.json(getModels().map(maskModel));
});

app.post("/api/models", (req, res) => {
  const body = req.body || {};
  if (!body.displayName || !body.modelName) {
    return res.status(400).json({ error: "显示名称和模型标识不能为空" });
  }
  const baseUrlError = validateBaseUrl(body.baseUrl || "https://api.openai.com/v1");
  if (baseUrlError) return res.status(400).json({ error: baseUrlError });
  const models = getModels();
  const item = {
    id: uid("model"),
    displayName: String(body.displayName).trim(),
    providerType: body.providerType || "openai",
    providerName: String(body.providerName || "Custom").trim(),
    baseUrl: normalizeBaseUrl(body.baseUrl || "https://api.openai.com/v1"),
    apiKey: String(body.apiKey || ""),
    modelName: String(body.modelName).trim(),
    capabilities: normalizeCaps(body),
    ...mediaFields(body),
    createdAt: new Date().toISOString()
  };
  models.push(item);
  saveModels(models);
  res.status(201).json(maskModel(item));
});

app.put("/api/models/:id", (req, res) => {
  const models = getModels();
  const idx = models.findIndex((m) => m.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: "模型不存在" });
  const body = req.body || {};
  if (body.baseUrl !== undefined) {
    const baseUrlError = validateBaseUrl(body.baseUrl);
    if (baseUrlError) return res.status(400).json({ error: baseUrlError });
  }
  const existing = models[idx];
  const updated = {
    ...existing,
    displayName: body.displayName !== undefined ? String(body.displayName).trim() : existing.displayName,
    providerType: body.providerType || existing.providerType,
    providerName: body.providerName !== undefined ? String(body.providerName).trim() : existing.providerName,
    baseUrl: body.baseUrl !== undefined ? normalizeBaseUrl(body.baseUrl) : existing.baseUrl,
    apiKey: typeof body.apiKey === "string" && body.apiKey.length > 0 ? body.apiKey : (body.clearApiKey ? "" : existing.apiKey),
    modelName: body.modelName !== undefined ? String(body.modelName).trim() : existing.modelName,
    capabilities: body.capabilities || body.modelType ? normalizeCaps(body, existing) : existing.capabilities,
    ...mediaFields(body, existing)
  };
  models[idx] = updated;
  saveModels(models);
  res.json(maskModel(updated));
});

app.delete("/api/models/:id", (req, res) => {
  const models = getModels();
  const next = models.filter((m) => m.id !== req.params.id);
  if (next.length === models.length) return res.status(404).json({ error: "模型不存在" });
  saveModels(next);
  res.json({ ok: true });
});

function validateBotExtras(body) {
  if (body.defaultProjectId !== undefined && body.defaultProjectId !== null && body.defaultProjectId !== "") {
    if (typeof body.defaultProjectId !== "string" || !getProjects().some((p) => p.id === body.defaultProjectId)) return "默认项目不存在";
  }
  if (body.voiceURI !== undefined && typeof body.voiceURI !== "string") return "无效的语音";
  if (body.browserChoice !== undefined && !["auto", "edge", "chrome", "chromium"].includes(body.browserChoice)) return "无效的浏览器选择";
  for (const key of ["browserEnabled", "browserHeadless"]) {
    if (body[key] !== undefined && typeof body[key] !== "boolean") return "无效的浏览器设置";
  }
  return null;
}

function applyBotExtras(bot, body) {
  if (body.defaultProjectId !== undefined) bot.defaultProjectId = body.defaultProjectId || "";
  if (body.voiceURI !== undefined) bot.voiceURI = body.voiceURI.slice(0, 300);
  if (body.browserChoice !== undefined) bot.browserChoice = body.browserChoice;
  if (body.browserEnabled !== undefined) bot.browserEnabled = body.browserEnabled;
  if (body.browserHeadless !== undefined) bot.browserHeadless = body.browserHeadless;
}

// --- Bots ---
app.get("/api/bots", (_req, res) => res.json(getBots()));

function validateAvatar(bot) {
  if (bot.avatarType !== undefined && !["blob", "emoji", "image"].includes(bot.avatarType)) {
    return "无效的头像类型";
  }
  if (bot.avatarColor !== undefined && bot.avatarColor !== "" && !/^#[0-9a-f]{6}$/i.test(bot.avatarColor)) {
    return "无效的头像颜色";
  }
  if (bot.avatarShape !== undefined && !["", "round", "pentagon", "triangle", "oval", "heart", "cloud", "pebble"].includes(bot.avatarShape)) {
    return "无效的头像形状";
  }
  return null;
}

app.post("/api/bots", (req, res) => {
  const body = req.body || {};
  if (!body.name) return res.status(400).json({ error: "智能体名称不能为空" });
  const avatarError = validateAvatar(body) || avatarChangeError(body) || validateBotExtras(body);
  if (avatarError) return res.status(400).json({ error: avatarError });
  const bots = getBots();
  const id = typeof body.draftId === "string" && /^bot_[a-zA-Z0-9]{6,32}$/.test(body.draftId) && !bots.some((b) => b.id === body.draftId)
    ? body.draftId : uid("bot");
  const item = {
    id,
    name: String(body.name).trim(),
    avatar: String(body.avatar || "🤖").trim(),
    avatarType: body.avatarType || "blob",
    avatarColor: body.avatarColor || "",
    avatarShape: body.avatarShape || "",
    description: String(body.description || "").trim(),
    systemPrompt: String(body.systemPrompt || ""),
    defaultModelId: body.defaultModelId || getModels().find((m) => (m.modelType || "chat") === "chat")?.id || "",
    visionModelId: body.visionModelId || "",
    imageModelId: body.imageModelId || "",
    videoModelId: body.videoModelId || "",
    enabledSkillIds: Array.isArray(body.enabledSkillIds) ? body.enabledSkillIds : [],
    enabledMcpIds: Array.isArray(body.enabledMcpIds) ? body.enabledMcpIds : [],
    enabledPluginIds: [...new Set([...(Array.isArray(body.enabledPluginIds) ? body.enabledPluginIds : ["web-search", "web-fetch"]), "office-pptx", "office-xlsx", "office-docx", "office-pdf"])],
    temperature: typeof body.temperature === "number" ? body.temperature : 0.7,
    maxSteps: typeof body.maxSteps === "number" ? body.maxSteps : 8,
    defaultProjectId: "",
    voiceURI: "",
    browserEnabled: false,
    browserChoice: "auto",
    browserHeadless: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  applyAvatarChange(item, body);
  applyBotExtras(item, body);
  getPrimaryBotId();
  const currentPrimary = getPrimaryBotId();
  bots.push(item);
  saveBots(bots);
  if (body.isPrimary === true) setPrimaryBotId(item.id);
  else setPrimaryBotId(currentPrimary);
  res.status(201).json(item);
});

app.put("/api/bots/:id", (req, res) => {
  const bots = getBots();
  const idx = bots.findIndex((b) => b.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: "智能体不存在" });
  const { isPrimary, draftId, avatarImageData, removeAvatarImage, ...changes } = req.body || {};
  const avatarError = validateAvatar(changes) || avatarChangeError({ avatarImageData }) || validateBotExtras(changes);
  if (avatarError) return res.status(400).json({ error: avatarError });
  const currentPrimary = getPrimaryBotId();
  const updated = {
    ...bots[idx],
    ...changes,
    id: bots[idx].id,
    updatedAt: new Date().toISOString()
  };
  applyAvatarChange(updated, { avatarImageData, removeAvatarImage }, bots[idx]);
  applyBotExtras(updated, changes);
  bots[idx] = updated;
  saveBots(bots);
  if (isPrimary === true) setPrimaryBotId(updated.id);
  else if (isPrimary === false && currentPrimary === updated.id) setPrimaryBotId(null);
  res.json(updated);
});

app.put("/api/bots/:id/primary", (req, res) => {
  if (!getBots().some((b) => b.id === req.params.id)) return res.status(404).json({ error: "智能体不存在" });
  setPrimaryBotId(req.params.id);
  res.json({ primaryBotId: req.params.id });
});

app.get("/api/bot-previews", (_req, res) => res.json(getBotPreviews()));

app.delete("/api/bots/:id", (req, res) => {
  const bots = getBots();
  if (bots.length <= 1) return res.status(400).json({ error: "至少保留一个智能体" });
  const next = bots.filter((b) => b.id !== req.params.id);
  if (next.length === bots.length) return res.status(404).json({ error: "智能体不存在" });
  const wasPrimary = getPrimaryBotId() === req.params.id;
  saveBots(next);
  removeAvatar(req.params.id);
  closeBrowser(req.params.id).catch(() => {});
  if (wasPrimary) setPrimaryBotId(next[0]?.id || null);
  res.json({ ok: true });
});

// --- Folders ---
app.get("/api/folders", (_req, res) => {
  res.json(getFolders().sort((a, b) => (a.order ?? 0) - (b.order ?? 0)));
});

app.post("/api/folders", (req, res) => {
  const body = req.body || {};
  if (!body.name) return res.status(400).json({ error: "文件夹名称不能为空" });
  const folders = getFolders();
  const item = {
    id: uid("folder"),
    name: String(body.name).trim(),
    color: body.color || "#6366f1",
    order: folders.length,
    createdAt: new Date().toISOString()
  };
  folders.push(item);
  saveFolders(folders);
  res.status(201).json(item);
});

app.put("/api/folders/:id", (req, res) => {
  const folders = getFolders();
  const idx = folders.findIndex((f) => f.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: "文件夹不存在" });
  const body = req.body || {};
  folders[idx] = {
    ...folders[idx],
    name: body.name !== undefined ? String(body.name).trim() : folders[idx].name,
    color: body.color || folders[idx].color
  };
  saveFolders(folders);
  res.json(folders[idx]);
});

app.delete("/api/folders/:id", (req, res) => {
  const folders = getFolders();
  const next = folders.filter((f) => f.id !== req.params.id);
  if (next.length === folders.length) return res.status(404).json({ error: "文件夹不存在" });
  saveFolders(next);
  // Move conversations out of deleted folder
  const convs = getConversations();
  let changed = false;
  for (const c of convs) {
    if (c.folderId === req.params.id) {
      c.folderId = null;
      changed = true;
    }
  }
  if (changed) saveConversations(convs);
  res.json({ ok: true });
});

// --- Conversations ---
app.get("/api/conversations", (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const botId = req.query.botId ? String(req.query.botId) : null;
  let list = getConversations().filter((c) => !c.isGroup && !c.archivedAt);
  if (botId) list = list.filter((c) => c.botId === botId);
  if (q) {
    list = list.filter((c) => {
      if ((c.title || "").toLowerCase().includes(q)) return true;
      return (c.messages || []).some((m) => (m.content || "").toLowerCase().includes(q));
    });
  }
  list.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  res.json(list.map((c) => ({
    id: c.id,
    title: c.title,
    botId: c.botId,
    folderId: c.folderId || null,
    modelId: c.modelId || null,
    messageCount: c.messages?.length || 0,
    lastMessagePreview: (c.messages?.[c.messages.length - 1]?.content || "").slice(0, 80),
    createdAt: c.createdAt,
    updatedAt: c.updatedAt
  })));
});

app.post("/api/conversations", (req, res) => {
  const body = req.body || {};
  const bots = getBots();
  let project = body.projectId ? getProjects().find((p) => p.id === body.projectId) : null;
  if (body.projectId && !project) return res.status(400).json({ error: "项目不存在" });
  const bot = bots.find((b) => b.id === body.botId) || bots.find((b) => b.id === project?.defaultBotId) || bots[0];
  if (!body.projectId && body.projectId !== null && bot?.defaultProjectId) {
    project = getProjects().find((p) => p.id === bot.defaultProjectId) || null;
  }
  const conv = {
    id: uid("conv"),
    title: String(body.title || "新对话").trim(),
    botId: bot?.id || "",
    folderId: body.folderId || null,
    modelId: body.modelId || bot?.defaultModelId || getModels()[0]?.id || null,
    messages: [],
    permissionMode: ["ask","auto","full"].includes(body.permissionMode) ? body.permissionMode : (getSettings().defaultPermissionMode || "auto"),
    reasoningEffort: body.reasoningEffort || getSettings().reasoningEffort || "medium",
    workspacePath: project?.folderPath || "",
    projectId: project?.id || null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  const convs = getConversations();
  convs.unshift(conv);
  saveConversations(convs);
  res.status(201).json(conv);
});

app.get("/api/conversations/:id", (req, res) => {
  const conv = getConversations().find((c) => c.id === req.params.id);
  if (!conv) return res.status(404).json({ error: "对话不存在" });
  res.json(conv);
});

app.put("/api/conversations/:id", (req, res) => {
  const convs = getConversations();
  const idx = convs.findIndex((c) => c.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: "对话不存在" });
  const body = req.body || {};
  if (body.title !== undefined) convs[idx].title = String(body.title).trim() || "新对话";
  if (body.folderId !== undefined) convs[idx].folderId = body.folderId || null;
  if (body.botId !== undefined) convs[idx].botId = body.botId;
  if (body.modelId !== undefined) convs[idx].modelId = body.modelId;
  if (body.permissionMode !== undefined && ["ask","auto","full"].includes(body.permissionMode)) convs[idx].permissionMode = body.permissionMode;
  if (body.reasoningEffort !== undefined && ["low","medium","high",""].includes(body.reasoningEffort)) convs[idx].reasoningEffort = body.reasoningEffort;
  convs[idx].updatedAt = new Date().toISOString();
  saveConversations(convs);
  res.json(convs[idx]);
});

app.delete("/api/conversations/:id", (req, res) => {
  const convs = getConversations();
  if (!convs.some((c) => c.id === req.params.id)) return res.status(404).json({ error: "对话不存在" });
  permanentlyDeleteConversations([req.params.id]);
  if (fs.existsSync(path.join(DATA_DIR, "tasks.json"))) {
    const tasks = readJson("tasks.json", []);
    if (tasks.some((t) => t.lastConversationId === req.params.id)) {
      writeJson("tasks.json", tasks.map((t) => t.lastConversationId === req.params.id ? { ...t, lastConversationId: null } : t));
    }
  }
  res.json({ ok: true });
});

// Streaming chat endpoint (SSE)
app.post("/api/conversations/:id/messages", async (req, res) => {
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const body = req.body || {};
  if (getConversations().find((c) => c.id === req.params.id)?.isGroup) {
    res.write(`event: error\ndata: ${JSON.stringify({ error: "请在蜂巢页面发送消息" })}\n\n`);
    return res.end();
  }

  startTurn(
    req.params.id,
    {
      content: body.content || "",
      images: Array.isArray(body.images) ? body.images : [],
      attachments: Array.isArray(body.attachments) ? body.attachments : [],
      mentions: Array.isArray(body.mentions) ? body.mentions : [],
      mode: body.mode || "chat",
      planMode: Boolean(body.planMode),
      modelId: body.modelId || undefined
    },
    runChatTurn,
    res
  );
});

// --- Skills ---
app.get("/api/skills", (_req, res) => res.json(listSkills()));

app.get("/api/skills/:id", (req, res) => {
  const sk = getSkill(req.params.id);
  if (!sk) return res.status(404).json({ error: "技能不存在" });
  const dir = path.join(SKILLS_DIR, sk.id);
  let files = [];
  try {
    const walk = (current, rel) => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const nextRel = rel ? rel + "/" + entry.name : entry.name;
        if (entry.isDirectory()) walk(path.join(current, entry.name), nextRel);
        else if (nextRel !== "SKILL.md") files.push(nextRel);
      }
    };
    walk(dir, "");
  } catch {}
  let raw = "";
  try { raw = fs.readFileSync(path.join(dir, "SKILL.md"), "utf8"); } catch {}
  res.json({ ...sk, files, raw });
});

app.post("/api/skills", (req, res) => {
  const body = req.body || {};
  if (!body.name) return res.status(400).json({ error: "技能名称不能为空" });
  const saved = saveSkill({
    id: body.id,
    name: body.name,
    description: body.description || "",
    tags: body.tags || [],
    instructions: body.instructions || ""
  });
  res.status(201).json(saved);
});

app.put("/api/skills/:id", (req, res) => {
  const body = req.body || {};
  const saved = saveSkill({
    id: req.params.id,
    name: body.name || req.params.id,
    description: body.description || "",
    tags: body.tags || [],
    instructions: body.instructions || ""
  });
  res.json(saved);
});

app.post("/api/skills/import", (req, res) => {
  const body = req.body || {};
  if (!body.markdown) return res.status(400).json({ error: "Markdown 内容不能为空" });
  const saved = importSkillMarkdown(body.markdown, body.filename || "");
  res.status(201).json(saved);
});

app.delete("/api/skills/:id", (req, res) => {
  const ok = deleteSkill(req.params.id);
  if (!ok) return res.status(404).json({ error: "技能不存在" });
  res.json({ ok: true });
});

// --- MCP Servers ---
app.get("/api/mcp", (_req, res) => {
  const statuses = getAllMcpStatuses();
  const list = getMcpServers().map((s) => ({
    ...s,
    runtime: statuses[s.id] || { status: "disconnected", error: null, tools: [] }
  }));
  res.json(list);
});

app.post("/api/mcp", (req, res) => {
  const body = req.body || {};
  if (!body.name) return res.status(400).json({ error: "MCP 服务器名称不能为空" });
  const servers = getMcpServers();
  const item = {
    id: uid("mcp"),
    name: String(body.name).trim(),
    description: String(body.description || "").trim(),
    transport: body.transport || "stdio",
    command: String(body.command || "").trim(),
    args: Array.isArray(body.args) ? body.args : [],
    env: body.env && typeof body.env === "object" ? body.env : {},
    url: String(body.url || "").trim(),
    headers: body.headers && typeof body.headers === "object" ? body.headers : {},
    enabled: body.enabled !== false,
    createdAt: new Date().toISOString()
  };
  servers.push(item);
  saveMcpServers(servers);
  res.status(201).json({ ...item, runtime: getServerStatus(item.id) });
});

app.put("/api/mcp/:id", (req, res) => {
  const servers = getMcpServers();
  const idx = servers.findIndex((s) => s.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: "MCP 服务器不存在" });
  const body = req.body || {};
  if (servers[idx].googleConnector) {
    const current = servers[idx];
    const allowed = { ...current };
    if (typeof body.enabled === "boolean") allowed.enabled = body.enabled;
    servers[idx] = allowed;
    saveMcpServers(servers);
    return res.json({ ...allowed, runtime: getServerStatus(allowed.id) });
  }
  servers[idx] = { ...servers[idx], ...body, id: servers[idx].id };
  saveMcpServers(servers);
  res.json({ ...servers[idx], runtime: getServerStatus(servers[idx].id) });
});

app.delete("/api/mcp/:id", async (req, res) => {
  await disconnectMcpServer(req.params.id);
  const servers = getMcpServers();
  const next = servers.filter((s) => s.id !== req.params.id);
  if (next.length === servers.length) return res.status(404).json({ error: "MCP 服务器不存在" });
  saveMcpServers(next);
  removeGoogleConnectorCredentials(req.params.id);
  res.json({ ok: true });
});

app.post("/api/mcp/:id/connect", async (req, res) => {
  const cfg = getMcpServers().find((s) => s.id === req.params.id);
  if (!cfg) return res.status(404).json({ error: "MCP 服务器不存在" });
  const runtime = await connectMcpServer(cfg);
  res.json({ ...cfg, runtime });
});

app.post("/api/mcp/:id/disconnect", async (req, res) => {
  await disconnectMcpServer(req.params.id);
  res.json({ ok: true, runtime: getServerStatus(req.params.id) });
});

app.post("/api/mcp/:id/refresh", async (req, res) => {
  try {
    const runtime = await refreshMcpTools(req.params.id);
    res.json({ ok: true, runtime });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// --- Plugins ---
app.get("/api/plugins", (_req, res) => {
  const settings = getSettings();
  res.json(listPlugins(settings.globalDisabledPlugins || []));
});

app.post("/api/plugins/reload", async (_req, res) => {
  await loadPlugins();
  const settings = getSettings();
  res.json(listPlugins(settings.globalDisabledPlugins || []));
});

app.put("/api/plugins/:id/toggle", (req, res) => {
  const settings = getSettings();
  const disabled = new Set(settings.globalDisabledPlugins || []);
  const enable = Boolean(req.body?.enabled);
  if (enable) disabled.delete(req.params.id);
  else disabled.add(req.params.id);
  settings.globalDisabledPlugins = Array.from(disabled);
  saveSettings(settings);
  res.json(listPlugins(settings.globalDisabledPlugins));
});

// --- Settings ---
app.get("/api/settings", (_req, res) => res.json(getSettings()));

app.put("/api/settings", (req, res) => {
  const current = getSettings();
  const updated = { ...current, ...(req.body || {}) };
  saveSettings(updated);
  res.json(updated);
});

registerWorkspaceRoutes(app);
registerLibraryRoutes(app);
registerPetRoutes(app);
registerPetLibraryRoutes(app);
registerAppearanceRoutes(app);
registerAgentRoutes(app);
registerNotificationRoutes(app);
registerFileHistoryRoutes(app);
registerCodeReviewRoutes(app);
registerContextRoutes(app, { lock: lockConversation, unlock: unlockConversation });
registerCostRoutes(app);
const updates = registerUpdateRoutes(app);
registerPreviewRoutes(app);
registerMentionRoutes(app);
registerTurnRoutes(app);
registerCodingAgentRoutes(app);
registerGoogleConnectors(app);
registerPluginMarketRoutes(app);
registerSandboxRoutes(app);
registerProjectInstructionRoutes(app);
registerCommandTemplateRoutes(app);
registerTrayRoutes(app);
registerConversationExportRoutes(app);
registerConversationForkRoute(app);
registerIsolationRoutes(app);
registerArchiveRoutes(app);
registerWebSearchSettingsRoutes(app);
registerProjectRoutes(app);
registerAvatarRoutes(app);
registerSlashRoutes(app);
registerBrowserRoutes(app, { getBots });
app.get("/api/bots/:id/files", (req, res) => {
  if (!getBots().some((b) => b.id === req.params.id)) return res.status(404).json({ error: "智能体不存在" });
  res.json(botLibraryFiles(req.params.id));
});
backfillFileBots();
app.use("/api", (err, _req, res, _next) => {
  res.status(err.status || 500).json({ error: err.message || "服务器错误" });
});

// Static UI serving (built into /public so it persists across box replacements)
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
if (fs.existsSync(PUBLIC_DIR)) {
  app.use(express.static(PUBLIC_DIR));
  app.get("/{*splat}", (req, res, next) => {
    if (req.path.startsWith("/api/")) return next();
    res.sendFile(path.join(PUBLIC_DIR, "index.html"));
  });
}

initEnvironment();
backfillWrittenFiles();
migratePrimaryBotName();
migrateWebSearch();
upgradeWebSearchPlugin();
await loadPlugins();

const scheduler = startScheduler();

const server = app.listen(PORT, HOST, () => {
  updates.start();
  console.log(`[Blubbo] 已启动: http://${HOST}:${PORT}`);
});

async function gracefulShutdown() {
  updates.stop();
  clearInterval(scheduler);
  await shutdownAllMcp();
  await closeAllBrowsers();
  server.close(() => process.exit(0));
}
process.on("SIGINT", gracefulShutdown);
process.on("SIGTERM", gracefulShutdown);
