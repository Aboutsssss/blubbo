import { getBots, getPrimaryBotId, readJson, getConversations, saveConversations, getModels, getSettings, uid } from "./store.js";

function primaryBot() {
  const bots = getBots();
  const id = getPrimaryBotId();
  return bots.find((b) => b.id === id) || bots[0] || null;
}

function findPetConversation(bot) {
  return getConversations().find((c) => !c.isGroup && c.isPetChat && c.botId === bot.id) || null;
}

function ensurePetConversation(bot) {
  const existing = findPetConversation(bot);
  if (existing) return existing;
  const settings = getSettings();
  const now = new Date().toISOString();
  const conv = {
    id: uid("conv"),
    title: "桌宠对话",
    botId: bot.id,
    folderId: null,
    modelId: bot.defaultModelId || getModels()[0]?.id || null,
    messages: [],
    permissionMode: settings.defaultPermissionMode || "auto",
    reasoningEffort: settings.reasoningEffort || "medium",
    workspacePath: "",
    projectId: null,
    isPetChat: true,
    createdAt: now,
    updatedAt: now
  };
  const convs = getConversations();
  convs.unshift(conv);
  saveConversations(convs);
  return conv;
}

export function registerPetRoutes(app) {
  app.get("/api/pet/hints", (_req, res) => {
    const tasks = readJson("tasks.json", []);
    const upcoming = tasks
      .filter((t) => !t.completed && (t.nextRunAt || t.dueDate))
      .sort((a, b) => new Date(a.nextRunAt || a.dueDate) - new Date(b.nextRunAt || b.dueDate))
      .slice(0, 3)
      .map((t) => ({ title: t.title, when: t.nextRunAt || t.dueDate, enabled: t.enabled !== false }));
    res.json({ upcoming });
  });

  // Get or create the dedicated conversation for the current primary bot.
  app.get("/api/pet/conversation", (_req, res) => {
    const bot = primaryBot();
    if (!bot) return res.status(400).json({ error: "没有可用的智能体" });
    const conv = ensurePetConversation(bot);
    res.json({ bot: { id: bot.id, name: bot.name }, conversation: conv });
  });
}
