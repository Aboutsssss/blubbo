import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, "..");
// BLUBBO_DATA_DIR lets packaged builds (Windows installer) keep user data outside the install folder.
export const DATA_DIR = process.env.BLUBBO_DATA_DIR
  ? path.resolve(process.env.BLUBBO_DATA_DIR)
  : path.join(ROOT_DIR, "data");
export const DEFAULT_DATA_DIR = path.join(ROOT_DIR, "data");

export function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function uid(prefix = "id") {
  return `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
}

export function readJson(filename, fallback) {
  ensureDir(DATA_DIR);
  const filePath = path.join(DATA_DIR, filename);
  if (!fs.existsSync(filePath)) {
    writeJson(filename, fallback);
    return structuredClone(fallback);
  }
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(raw);
  } catch (err) {
    console.error(`Failed to parse ${filename}:`, err.message);
    return structuredClone(fallback);
  }
}

export function writeJson(filename, data) {
  ensureDir(DATA_DIR);
  const filePath = path.join(DATA_DIR, filename);
  const tmpPath = filePath + ".tmp";
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, filePath);
}

const DEFAULT_MODELS = [
  {
    id: "model_openai_gpt4o",
    displayName: "GPT-4o (OpenAI 兼容)",
    providerType: "openai",
    providerName: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "",
    modelName: "gpt-4o",
    capabilities: { text: true, vision: true, tools: true },
    createdAt: new Date().toISOString()
  },
  {
    id: "model_deepseek_chat",
    displayName: "DeepSeek Chat",
    providerType: "openai",
    providerName: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    apiKey: "",
    modelName: "deepseek-chat",
    capabilities: { text: true, vision: false, tools: true },
    createdAt: new Date().toISOString()
  },
  {
    id: "model_ollama_local",
    displayName: "Ollama 本地模型 (Llama 3.2 Vision)",
    providerType: "openai",
    providerName: "Ollama",
    baseUrl: "http://127.0.0.1:11434/v1",
    apiKey: "ollama",
    modelName: "llama3.2-vision",
    capabilities: { text: true, vision: true, tools: true },
    createdAt: new Date().toISOString()
  }
];

const DEFAULT_BOTS = [
  {
    id: "bot_general",
    name: "Blubbo",
    avatar: "🤖",
    description: "日常问答、信息整理、计算与网页查询的全能助手",
    systemPrompt: "你是智能体工作室（Agent Studio）中的通用智能助手。请使用清晰、简洁、准确的简体中文回答问题。需要时主动调用可用工具、插件、MCP 工具或加载专业技能（load_skill）。",
    defaultModelId: "model_openai_gpt4o",
    enabledSkillIds: ["structured-writing"],
    enabledMcpIds: [],
    enabledPluginIds: ["time-calc", "web-fetch", "web-search"],
    temperature: 0.7,
    maxSteps: 50,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  },
  {
    id: "bot_vision",
    name: "视觉分析专家",
    avatar: "👁️",
    description: "支持图片上传，擅长商品图审阅、截图解读与细节提取",
    systemPrompt: "你是一名专业的视觉分析与图像解读专家。用户会上传产品图、设计稿或截图，请你仔细观察构图、文字、色彩与细节，给出条理清晰的中文分析与改进建议。",
    defaultModelId: "model_openai_gpt4o",
    enabledSkillIds: ["structured-writing"],
    enabledMcpIds: [],
    enabledPluginIds: ["time-calc"],
    temperature: 0.5,
    maxSteps: 50,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  },
  {
    id: "bot_ecommerce",
    name: "跨境运营助手",
    avatar: "🛍️",
    description: "专为跨境电商打造，辅助编写卖点、Listing 与选品调研",
    systemPrompt: "你是一名资深的跨境电商运营专家，熟悉 Amazon、Temu、TikTok Shop 与独立站运营。回答请务实落地，必要时加载电商技能或抓取网页信息辅助分析。",
    defaultModelId: "model_openai_gpt4o",
    enabledSkillIds: ["ecommerce-listing", "structured-writing"],
    enabledMcpIds: [],
    enabledPluginIds: ["time-calc", "web-fetch", "web-search"],
    temperature: 0.7,
    maxSteps: 50,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
];

const DEFAULT_FOLDERS = [
  { id: "folder_daily", name: "日常对话", color: "#6366f1", order: 0, createdAt: new Date().toISOString() },
  { id: "folder_work", name: "工作项目", color: "#10b981", order: 1, createdAt: new Date().toISOString() },
  { id: "folder_ideas", name: "灵感收藏", color: "#f59e0b", order: 2, createdAt: new Date().toISOString() }
];

const DEFAULT_SETTINGS = {
  theme: "light",
  defaultBotId: "bot_general",
  globalDisabledPlugins: [],
  notificationsEnabled: true,
  commandTimeoutSec: 120,
  defaultMaxSteps: 50,
  confirmOverwriteWithDiff: false
};

export function getModels() {
  return readJson("models.json", DEFAULT_MODELS);
}
export function saveModels(models) {
  writeJson("models.json", models);
}
export function maskModel(model) {
  const key = model.apiKey || "";
  let maskedKey = "";
  if (key.length > 8) {
    maskedKey = key.slice(0, 4) + "••••" + key.slice(-4);
  } else if (key.length > 0) {
    maskedKey = "••••";
  }
  return { ...model, apiKey: undefined, hasApiKey: key.length > 0, maskedApiKey: maskedKey };
}

const DEFAULT_OFFICE_PLUGINS = ["office-pptx", "office-xlsx", "office-docx", "office-pdf"];
function addDefaultOfficePlugins(bots) {
  let changed = false;
  if (!Array.isArray(bots)) return false;
  for (const bot of bots) {
    if (!bot || typeof bot !== "object" || bot.officePluginsInitialized) continue;
    if (bot.enabledPluginIds !== undefined && !Array.isArray(bot.enabledPluginIds)) continue;
    bot.enabledPluginIds = [...new Set([...(bot.enabledPluginIds || []), ...DEFAULT_OFFICE_PLUGINS])];
    bot.officePluginsInitialized = true;
    changed = true;
  }
  return changed;
}
export function getBots() {
  const bots = readJson("bots.json", DEFAULT_BOTS);
  if (addDefaultOfficePlugins(bots)) {
    // Preserve unreadable user data instead of overwriting it with defaults.
    try {
      if (Array.isArray(JSON.parse(fs.readFileSync(path.join(DATA_DIR, "bots.json"), "utf8")))) writeJson("bots.json", bots);
    } catch {}
  }
  return bots;
}
export function saveBots(bots) {
  addDefaultOfficePlugins(bots);
  writeJson("bots.json", bots);
}

export function getFolders() {
  return readJson("folders.json", DEFAULT_FOLDERS);
}
export function saveFolders(folders) {
  writeJson("folders.json", folders);
}

export function getConversations() {
  return readJson("conversations.json", []);
}
export function saveConversations(convs) {
  writeJson("conversations.json", convs);
}

export function getMcpServers() {
  return readJson("mcp.json", []);
}
export function saveMcpServers(servers) {
  writeJson("mcp.json", servers);
}

export function getPrimaryBotId() {
  const bots = getBots();
  const settings = getSettings();
  if (settings.primaryBotId === null) return null;
  if (bots.some((b) => b.id === settings.primaryBotId)) return settings.primaryBotId;
  if (!settings.primaryBotId && bots.some((b) => b.id === settings.defaultBotId)) return settings.defaultBotId;
  return bots[0]?.id || null;
}

export function setPrimaryBotId(id) {
  const settings = getSettings();
  settings.primaryBotId = id;
  saveSettings(settings);
}

export function getBotPreviews() {
  const previews = {};
  for (const c of getConversations()) {
    if (c.isGroup) continue;
    const messages = c.messages || [];
    if (!messages.length) continue;
    const last = messages[messages.length - 1];
    const time = last.createdAt || c.updatedAt || c.createdAt || "";
    const prev = previews[c.botId];
    if (prev && new Date(prev.updatedAt).getTime() > new Date(time).getTime()) continue;
    let text = String(last.content || "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[*#>~`]+/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!text && last.images?.length) text = "[图片]";
    if (!text && last.toolCalls?.length) text = "[工具调用]";
    previews[c.botId] = { conversationId: c.id, text: text.slice(0, 120), updatedAt: time };
  }
  return previews;
}

export function getSettings() {
  return readJson("settings.json", DEFAULT_SETTINGS);
}
export function saveSettings(settings) {
  writeJson("settings.json", settings);
}

// Rename the original primary bot once. A later manual rename by the user is preserved.
export function migratePrimaryBotName() {
  const marker = "primaryBotRenamedToBlubbo";
  const botsFile = path.join(DATA_DIR, "bots.json");
  const settingsFile = path.join(DATA_DIR, "settings.json");
  let settings;
  try {
    settings = fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, "utf8")) : { ...DEFAULT_SETTINGS };
  } catch (err) {
    console.error("Skipping primary bot migration: settings could not be read", err.message);
    return;
  }
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return;
  if (settings[marker]) return;
  let bots;
  try {
    bots = fs.existsSync(botsFile) ? JSON.parse(fs.readFileSync(botsFile, "utf8")) : null;
  } catch (err) {
    console.error("Skipping primary bot migration: bots could not be read", err.message);
    return;
  }
  if (Array.isArray(bots) && settings.primaryBotId !== null) {
    const find = (id) => bots.find((b) => b.id === id);
    let primary = find(settings.primaryBotId);
    if (!primary && !settings.primaryBotId) primary = find(settings.defaultBotId);
    if (!primary) primary = bots[0];
    if (primary && primary.name === "山丘子") {
      primary.name = "Blubbo";
      primary.updatedAt = new Date().toISOString();
      saveBots(bots);
    }
  }
  settings[marker] = true;
  saveSettings(settings);
}

// Install the new search plugin once and mount it on the primary bot.
// Runs only once, preserving later user choices.
export function migrateWebSearch() {
  const marker = "webSearchMigratedV1";
  const settingsFile = path.join(DATA_DIR, "settings.json");
  const botsFile = path.join(DATA_DIR, "bots.json");
  let settings, bots;
  try {
    settings = fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, "utf8")) : structuredClone(DEFAULT_SETTINGS);
    bots = fs.existsSync(botsFile) ? JSON.parse(fs.readFileSync(botsFile, "utf8")) : getBots();
  } catch (err) {
    console.error("Skipping web search migration: user data could not be read", err.message);
    return;
  }
  if (!settings || typeof settings !== "object" || Array.isArray(settings) || !Array.isArray(bots)) {
    console.error("Skipping web search migration: unexpected user data format");
    return;
  }
  if (settings[marker]) return;

  try {
    const pluginsDir = path.join(DATA_DIR, "plugins");
    const target = path.join(pluginsDir, "web-search");
    if (!fs.existsSync(target)) {
      const source = path.join(__dirname, "default-plugins", "web-search");
      if (!fs.existsSync(source)) throw new Error("找不到内置网页搜索插件");
      ensureDir(pluginsDir);
      const staging = path.join(DATA_DIR, ".web-search-install-" + crypto.randomBytes(4).toString("hex"));
      try {
        fs.cpSync(source, staging, { recursive: true });
        fs.renameSync(staging, target);
      } finally {
        if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true });
      }
    }
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(target, "manifest.json"), "utf8"));
    } catch {
      manifest = null;
    }
    if (manifest && (manifest.id || "web-search") === "web-search") {
      const find = (id) => bots.find((b) => b && b.id === id);
      let primary;
      if (settings.primaryBotId !== null) {
        primary = find(settings.primaryBotId);
        if (!primary && !settings.primaryBotId) primary = find(settings.defaultBotId);
        if (!primary) primary = bots[0];
      }
      if (primary && (primary.enabledPluginIds === undefined || Array.isArray(primary.enabledPluginIds))) {
        const ids = primary.enabledPluginIds || [];
        if (!ids.includes("web-search")) {
          primary.enabledPluginIds = [...ids, "web-search"];
          saveBots(bots);
        }
      }
    }
    settings[marker] = true;
    saveSettings(settings);
  } catch (err) {
    console.error("Skipping web search migration:", err.message);
  }
}

// Upgrade only the unchanged plugin files shipped with the previous release.
export function upgradeWebSearchPlugin() {
  const previous = {
  "index.js": "d9ccb03c06f092810c6e81c2a9df6ec943cc2a335c4bd88cf9650805b5465bc7",
  "manifest.json": "f1bf43cdaa419285fedba632fd4f9ef43645824c2749fd15517efe182404b814"
};
  const source = path.join(__dirname, "default-plugins", "web-search");
  const target = path.join(DATA_DIR, "plugins", "web-search");
  if (!fs.existsSync(target) || !fs.existsSync(source)) return;
  try {
    if (fs.lstatSync(target).isSymbolicLink()) return;
    for (const [name, hash] of Object.entries(previous)) {
      const file = path.join(target, name);
      if (!fs.existsSync(file) || fs.lstatSync(file).isSymbolicLink()) continue;
      const current = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
      if (current !== hash) continue;
      const temp = file + "." + crypto.randomBytes(4).toString("hex") + ".tmp";
      try {
        fs.copyFileSync(path.join(source, name), temp);
        fs.renameSync(temp, file);
      } finally {
        if (fs.existsSync(temp)) fs.rmSync(temp, { force: true });
      }
    }
  } catch (err) {
    console.error("Skipping web search plugin upgrade:", err.code || "unknown error");
  }
}
