import { getBots, getModels, getSettings, getPrimaryBotId, readJson } from "./store.js";
import { streamCompletion } from "./llm.js";
import { modelTypeOf } from "./media.js";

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

  app.post("/api/pet/chat", async (req, res) => {
    try {
      const message = String(req.body?.message || "").trim();
      if (!message) return res.status(400).json({ error: "请输入内容" });
      const settings = getSettings();
      const bots = getBots();
      const botId = req.body?.botId || settings.petBotId || getPrimaryBotId();
      const bot = bots.find((b) => b.id === botId) || bots[0];
      if (!bot) return res.status(400).json({ error: "没有可用的智能体" });
      const models = getModels().filter((m) => modelTypeOf(m) === "chat");
      const model = models.find((m) => m.id === bot.defaultModelId) || models[0];
      if (!model) return res.status(400).json({ error: "请先配置对话模型" });
      let text = "";
      await streamCompletion({
        model,
        systemPrompt: (bot.systemPrompt || "") + "\n\n你是桌宠形象，正在和用户简短聊天。请用一两句话回答，语气友好，不要使用标题或列表。",
        messages: [{ role: "user", content: message }],
        tools: [],
        temperature: 0.7,
        onDelta(chunk) { text += chunk; }
      });
      res.json({ reply: text.trim() || "我在呢。", botName: bot.name, modelName: model.displayName });
    } catch (err) {
      res.status(400).json({ error: err.message || "桌宠回复失败" });
    }
  });
}
