import { permanentlyDeleteConversations } from "./archive.js";
import { getBots, getConversations, saveConversations, uid, readJson } from "./store.js";
import { addLog, addMemory, list, save, listMemories } from "./monitor.js";
import { lockConversation, runChatTurn, unlockConversation } from "./chat-engine.js";
import { normalizeHive, runHiveTurn } from "./hive.js";
import { pushNotification } from "./notifications.js";

const groupControllers = new Map();
const runningTasks = new Set();

function fail(message, status = 400) {
  return Object.assign(new Error(message), { status });
}
function route(fn) {
  return async (req, res) => {
    try { await fn(req, res); }
    catch (err) {
      if (!res.headersSent) res.status(err.status || 400).json({ error: err.message || String(err) });
      else res.end();
    }
  };
}
function sse(res) {
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();
  return (event, data) => {
    if (!res.writableEnded && !res.destroyed) res.write("event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n");
  };
}
function updateTask(id, changes) {
  const tasks = list("tasks");
  const idx = tasks.findIndex((t) => t.id === id);
  if (idx < 0) return null;
  tasks[idx] = { ...tasks[idx], ...changes, updatedAt: new Date().toISOString() };
  save("tasks", tasks);
  return tasks[idx];
}

function nextRun(schedule, from = new Date()) {
  if (!schedule || schedule.type === "none") return null;
  if (schedule.type === "once") {
    const d = new Date(schedule.runAt);
    if (Number.isNaN(d.getTime())) throw fail("请选择有效的执行时间");
    return d.toISOString();
  }
  if (schedule.type === "interval") {
    const n = Number(schedule.minutes);
    if (!Number.isFinite(n) || n < 1 || n > 525600) throw fail("间隔时间须为 1 到 525600 分钟");
    return new Date(from.getTime() + n * 60000).toISOString();
  }
  if (schedule.type === "daily") {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.time || "")) throw fail("请选择有效的每日执行时间");
    const [h, m] = schedule.time.split(":").map(Number);
    const d = new Date(from);
    d.setHours(h, m, 0, 0);
    if (d <= from) d.setDate(d.getDate() + 1);
    return d.toISOString();
  }
  throw fail("不支持的定时类型");
}

function normalizeTask(body, existing = null) {
  const title = String(body.title ?? existing?.title ?? "").trim();
  if (!title) throw fail("任务标题不能为空");
  const type = body.type ?? existing?.type ?? "todo";
  if (!["todo", "prompt"].includes(type)) throw fail("无效的任务类型");
  const now = new Date().toISOString();
  const task = {
    ...(existing || { id: uid("task"), createdAt: now, completed: false, lastStatus: null }),
    title,
    type,
    notes: String(body.notes ?? existing?.notes ?? ""),
    dueDate: String(body.dueDate ?? existing?.dueDate ?? ""),
    updatedAt: now
  };
  if (type === "prompt") {
    task.botId = body.botId ?? existing?.botId ?? "";
    task.prompt = String(body.prompt ?? existing?.prompt ?? "").trim();
    if (!getBots().some((b) => b.id === task.botId)) throw fail("请选择有效的智能体");
    if (!task.prompt) throw fail("提示词不能为空");
    task.schedule = body.schedule ?? existing?.schedule ?? { type: "none" };
    const scheduleChanged = !existing || body.schedule !== undefined;
    if (body.catchUp !== undefined) task.catchUp = Boolean(body.catchUp);
    else if (!existing) task.catchUp = true;
    if (body.enabled !== undefined) task.enabled = Boolean(body.enabled);
    else if (!existing) task.enabled = true;
    if (scheduleChanged || (body.enabled === true && existing && !existing.enabled)) {
      task.nextRunAt = nextRun(task.schedule);
      if (task.schedule.type === "once" && new Date(task.nextRunAt).getTime() <= Date.now()) {
        throw fail("执行时间必须晚于当前时间");
      }
    }
  }
  if (body.completed !== undefined) task.completed = Boolean(body.completed);
  return task;
}

function createConversation(title, bot, extra = {}) {
  const now = new Date().toISOString();
  const conv = {
    id: uid("conv"), title, botId: bot.id, folderId: null,
    modelId: bot.defaultModelId || null, messages: [],
    createdAt: now, updatedAt: now, ...extra
  };
  const convs = getConversations();
  convs.unshift(conv);
  saveConversations(convs);
  return conv;
}

async function executeTask(id, trigger = "manual") {
  const task = list("tasks").find((t) => t.id === id);
  if (!task) throw fail("任务不存在", 404);
  if (task.type !== "prompt") throw fail("待办任务没有可执行的提示词");
  if (runningTasks.has(id)) throw fail("该任务正在执行", 409);
  runningTasks.add(id);
  const started = new Date().toISOString();
  let conversationId = null;
  try {
    const bot = getBots().find((b) => b.id === task.botId);
    if (!bot) throw fail("任务指定的智能体已被删除");
    const conv = createConversation("任务：" + task.title, bot, { taskId: task.id });
    conversationId = conv.id;
    updateTask(id, { lastStatus: "running", lastRunAt: started, lastConversationId: conv.id, lastError: null, lastTrigger: trigger, lastMissedAt: trigger === "catchup" ? task.lastMissedAt || null : null });
    addLog({ type: "task", botId: bot.id, botName: bot.name, conversationId,
      message: (trigger === "catchup" ? "补执行定时任务：" : trigger === "schedule" ? "定时执行任务：" : "手动执行任务：") + task.title });
    const result = await runChatTurn({
      conversationId, userText: task.prompt,
      signal: AbortSignal.timeout(10 * 60 * 1000), sendEvent: () => {}
    });
    const done = updateTask(id, { lastStatus: "success", lastResult: result.content, lastError: null });
    if (trigger !== "manual") pushNotification({ title: trigger === "catchup" ? "定时任务已补执行" : "定时任务已完成", body: task.title, kind: "task", conversationId });
    return done;
  } catch (err) {
    addLog({ type: "task", level: "error", conversationId, message: "任务失败：" + task.title + "：" + err.message });
    if (trigger !== "manual") pushNotification({ title: "定时任务执行失败", body: task.title + "：" + err.message, kind: "task", conversationId });
    return updateTask(id, { lastStatus: "error", lastError: err.message });
  } finally {
    runningTasks.delete(id);
  }
}

function channelPublic(c) {
  const { secret, ...rest } = c;
  return { ...rest, hasSecret: Boolean(secret) };
}

function normalizeChannel(body, existing = null) {
  const name = String(body.name ?? existing?.name ?? "").trim();
  const type = body.type ?? existing?.type ?? "webhook";
  if (!name) throw fail("频道名称不能为空");
  if (!["telegram", "discord", "slack", "feishu", "webhook"].includes(type)) throw fail("不支持的频道类型");
  const webhookUrl = String(body.webhookUrl ?? existing?.webhookUrl ?? "").trim();
  if (webhookUrl) {
    let u;
    try { u = new URL(webhookUrl); } catch { throw fail("Webhook URL 格式无效"); }
    if (!["http:", "https:"].includes(u.protocol)) throw fail("Webhook URL 仅支持 http 或 https");
  }
  const now = new Date().toISOString();
  return {
    ...(existing || { id: uid("channel"), createdAt: now }),
    name, type, webhookUrl,
    channelId: String(body.channelId ?? existing?.channelId ?? "").trim(),
    botId: body.botId ?? existing?.botId ?? "",
    notes: String(body.notes ?? existing?.notes ?? ""),
    secret: body.clearSecret ? "" : (body.secret ? String(body.secret) : (existing?.secret || "")),
    updatedAt: now
  };
}

export function registerWorkspaceRoutes(app) {
  app.get("/api/workspace/status", (_req, res) => {
    const tasks = list("tasks");
    res.json({
      ok: true, version: "1.0.5",
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      runningTasks: runningTasks.size,
      scheduledTasks: tasks.filter((t) => t.enabled && !t.completed && t.nextRunAt).length
    });
  });

  app.get("/api/search", (req, res) => {
    const q = String(req.query.q || "").trim().toLowerCase();
    const botId = String(req.query.botId || "");
    let convs = getConversations().filter((c) => !c.archivedAt || String(req.query.archived || "") === "1");
    if (botId) convs = convs.filter((c) => c.botId === botId || c.participantBotIds?.includes(botId));
    const results = [];
    for (const c of convs) {
      const matches = q ? (c.messages || []).filter((m) => String(m.content || "").toLowerCase().includes(q)) : [];
      if (q && !String(c.title || "").toLowerCase().includes(q) && !matches.length) continue;
      const m = matches[0] || c.messages?.[c.messages.length - 1];
      const text = String(m?.content || "");
      const pos = q ? text.toLowerCase().indexOf(q) : 0;
      const start = Math.max(0, pos - 45);
      results.push({
        id: c.id, title: c.title, botId: c.botId, isGroup: Boolean(c.isGroup),
        updatedAt: c.updatedAt, messageCount: c.messages?.length || 0,
        matchCount: matches.length,
        snippet: (start ? "…" : "") + text.slice(start, start + 180) + (text.length > start + 180 ? "…" : "")
      });
    }
    results.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
    res.json(results);
  });

  app.get("/api/memories", (_req, res) => res.json(listMemories()));
  app.post("/api/memories", route((req, res) => {
    const scope = req.body?.scope === "project" ? "project" : "global";
    res.status(201).json(addMemory(req.body?.botId || "", req.body?.content, "user", { scope, projectId: req.body?.projectId }));
  }));
  app.get("/api/memory-overview", (_req, res) => {
    const memories = listMemories();
    const settings = readJson("settings.json", {});
    const projects = readJson("projects.json", []);
    const summarize = (items) => ({
      count: items.length,
      updatedAt: items.reduce((latest, m) => (!latest || String(m.updatedAt || "") > latest ? String(m.updatedAt || "") : latest), "")
    });
    const global = summarize(memories.filter((m) => m.scope === "global"));
    const projectRows = [];
    const ids = [...new Set(memories.filter((m) => m.scope === "project").map((m) => m.projectId))];
    for (const id of ids) {
      const items = memories.filter((m) => m.scope === "project" && m.projectId === id);
      const project = projects.find((p) => p.id === id);
      projectRows.push({ projectId: id, name: project?.name || "已删除的项目", folderPath: project?.folderPath || "", ...summarize(items) });
    }
    projectRows.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    res.json({
      globalMemoryEnabled: settings.globalMemoryEnabled !== false,
      projectMemoryEnabled: settings.projectMemoryEnabled !== false,
      global,
      projects: projectRows
    });
  });
  app.delete("/api/memories", route((req, res) => {
    const scope = req.query.scope === "project" ? "project" : "global";
    const projectId = String(req.query.projectId || "");
    if (scope === "project" && !projectId) throw fail("缺少项目");
    const memories = listMemories();
    const kept = memories.filter((m) => scope === "global" ? m.scope !== "global" : !(m.scope === "project" && m.projectId === projectId));
    save("memories", kept);
    res.json({ ok: true, deleted: memories.length - kept.length });
  }));
  app.put("/api/memories/:id", route((req, res) => {
    const memories = list("memories");
    const item = memories.find((m) => m.id === req.params.id);
    if (!item) throw fail("记忆不存在", 404);
    if (req.body.content !== undefined) {
      const text = String(req.body.content).trim();
      if (!text || text.length > 4000) throw fail("记忆内容须为 1 到 4000 字");
      item.content = text;
    }
    if (req.body.enabled !== undefined) item.enabled = Boolean(req.body.enabled);
    item.updatedAt = new Date().toISOString();
    save("memories", memories);
    res.json(item);
  }));
  app.delete("/api/memories/:id", (req, res) => {
    save("memories", list("memories").filter((m) => m.id !== req.params.id));
    res.json({ ok: true });
  });

  app.get("/api/tasks", (_req, res) => res.json(list("tasks")));
  app.post("/api/tasks", route((req, res) => {
    const task = normalizeTask(req.body || {});
    save("tasks", [task, ...list("tasks")]);
    res.status(201).json(task);
  }));
  app.put("/api/tasks/:id", route((req, res) => {
    const existing = list("tasks").find((t) => t.id === req.params.id);
    if (!existing) throw fail("任务不存在", 404);
    const task = normalizeTask(req.body || {}, existing);
    save("tasks", list("tasks").map((t) => t.id === task.id ? task : t));
    res.json(task);
  }));
  app.delete("/api/tasks/:id", (req, res) => {
    save("tasks", list("tasks").filter((t) => t.id !== req.params.id));
    res.json({ ok: true });
  });
  app.post("/api/tasks/:id/run", route((req, res) => {
    const task = list("tasks").find((t) => t.id === req.params.id);
    if (!task) throw fail("任务不存在", 404);
    if (task.type !== "prompt") throw fail("待办任务没有可执行的提示词");
    if (runningTasks.has(task.id)) throw fail("该任务正在执行", 409);
    executeTask(task.id, "manual").catch((err) => console.error(err));
    res.status(202).json({ ok: true });
  }));

  app.get("/api/channels", (_req, res) => res.json(list("channels").map(channelPublic)));
  app.post("/api/channels", route((req, res) => {
    const c = normalizeChannel(req.body || {});
    save("channels", [...list("channels"), c]);
    res.status(201).json(channelPublic(c));
  }));
  app.put("/api/channels/:id", route((req, res) => {
    const existing = list("channels").find((c) => c.id === req.params.id);
    if (!existing) throw fail("频道不存在", 404);
    const c = normalizeChannel(req.body || {}, existing);
    save("channels", list("channels").map((x) => x.id === c.id ? c : x));
    res.json(channelPublic(c));
  }));
  app.delete("/api/channels/:id", (req, res) => {
    save("channels", list("channels").filter((c) => c.id !== req.params.id));
    res.json({ ok: true });
  });

  app.get("/api/logs", (req, res) => {
    let logs = list("logs");
    if (req.query.type) logs = logs.filter((l) => l.type === req.query.type);
    if (req.query.level) logs = logs.filter((l) => l.level === req.query.level);
    const q = String(req.query.q || "").toLowerCase();
    if (q) logs = logs.filter((l) => [l.message, l.botName, l.modelName, l.details].some((v) => String(v || "").toLowerCase().includes(q)));
    res.json(logs);
  });
  app.delete("/api/logs", (_req, res) => { save("logs", []); res.json({ ok: true }); });
  app.get("/api/usage", (_req, res) => res.json(list("usage")));

  function participants(ids) {
    const unique = [...new Set(Array.isArray(ids) ? ids : [])];
    const bots = getBots();
    if (unique.length < 2 || unique.length > 8) throw fail("请选择 2 到 8 个智能体");
    if (unique.some((id) => !bots.some((b) => b.id === id))) throw fail("所选智能体不存在");
    return unique;
  }

  app.get("/api/groups", (_req, res) => {
    res.json(getConversations().filter((c) => c.isGroup && !c.archivedAt).map((c) => ({
      ...normalizeHive(c), running: groupControllers.has(c.id)
    })).sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt)));
  });
  app.post("/api/groups", route((req, res) => {
    const ids = participants(req.body?.participantBotIds);
    const queenBotId = req.body?.queenBotId && ids.includes(req.body.queenBotId) ? req.body.queenBotId : ids[0];
    const bot = getBots().find((b) => b.id === queenBotId) || getBots().find((b) => b.id === ids[0]);
    const title = String(req.body?.title || "").trim() || "新蜂巢";
    const hiveMode = req.body?.hiveMode === "discussion" ? "discussion" : "hive";
    const maxParallel = Math.max(1, Math.min(6, Number(req.body?.maxParallel) || 3));
    const maxRounds = Math.max(1, Math.min(20, Number(req.body?.maxRounds) || 6));
    const shareWorkerResults = req.body?.shareWorkerResults !== false;
    res.status(201).json(createConversation(title, bot, {
      isGroup: true, participantBotIds: ids, queenBotId, hiveMode, maxParallel, maxRounds, shareWorkerResults
    }));
  }));
  app.put("/api/groups/:id", route((req, res) => {
    const convs = getConversations();
    const c = convs.find((x) => x.id === req.params.id && x.isGroup);
    if (!c) throw fail("群聊不存在", 404);
    if (groupControllers.has(c.id)) throw fail("群聊正在回复，请结束后再编辑", 409);
    if (req.body?.title !== undefined) {
      const title = String(req.body.title).trim();
      if (!title) throw fail("群聊名称不能为空");
      c.title = title;
    }
    if (req.body?.participantBotIds !== undefined) {
      c.participantBotIds = participants(req.body.participantBotIds);
      c.botId = c.participantBotIds[0];
      if (!c.queenBotId || !c.participantBotIds.includes(c.queenBotId)) c.queenBotId = c.participantBotIds[0];
    }
    if (req.body?.queenBotId !== undefined && (c.participantBotIds || []).includes(req.body.queenBotId)) {
      c.queenBotId = req.body.queenBotId;
      c.botId = c.queenBotId;
    }
    if (req.body?.hiveMode === "hive" || req.body?.hiveMode === "discussion") c.hiveMode = req.body.hiveMode;
    if (req.body?.maxParallel !== undefined) c.maxParallel = Math.max(1, Math.min(6, Number(req.body.maxParallel) || 3));
    if (req.body?.maxRounds !== undefined) c.maxRounds = Math.max(1, Math.min(20, Number(req.body.maxRounds) || 6));
    if (req.body?.shareWorkerResults !== undefined) c.shareWorkerResults = Boolean(req.body.shareWorkerResults);
    saveConversations(convs);
    res.json(normalizeHive(c));
  }));
  app.delete("/api/groups/:id", (req, res) => {
    groupControllers.get(req.params.id)?.abort();
    permanentlyDeleteConversations([req.params.id]);
    res.json({ ok: true });
  });
  app.post("/api/groups/:id/stop", (req, res) => {
    groupControllers.get(req.params.id)?.abort();
    res.json({ ok: true });
  });
  app.post("/api/groups/:id/messages", route(async (req, res) => {
    const id = req.params.id;
    const content = String(req.body?.content || "").trim();
    if (!content) throw fail("消息不能为空");
    const initial = getConversations().find((c) => c.id === id && c.isGroup);
    if (!initial) throw fail("群聊不存在", 404);
    lockConversation(id);
    const controller = new AbortController();
    groupControllers.set(id, controller);
    res.on("close", () => { if (!res.writableEnded) controller.abort(); });
    const send = sse(res);
    try {
      const convs = getConversations();
      const c = convs.find((x) => x.id === id);
      const msg = { id: uid("msg"), role: "user", content, images: [], createdAt: new Date().toISOString() };
      c.messages.push(msg);
      c.updatedAt = msg.createdAt;
      saveConversations(convs);
      send("user_message", { message: msg });
      await runHiveTurn({ conversationId: id, content, signal: controller.signal, send });
      send("group_done", { ok: true });
    } catch (err) {
      send("error", { error: err.message });
    } finally {
      unlockConversation(id);
      groupControllers.delete(id);
      res.end();
    }
  }));
}

function followingRun(task, now) {
  if (task.schedule?.type === "once") return null;
  if (task.schedule?.type === "interval") {
    nextRun(task.schedule, now);
    const step = Number(task.schedule.minutes) * 60000;
    const previous = new Date(task.nextRunAt).getTime();
    if (Number.isFinite(previous)) {
      const count = Math.max(1, Math.floor((now.getTime() - previous) / step) + 1);
      return new Date(previous + count * step).toISOString();
    }
  }
  return nextRun(task.schedule, now);
}

export function startScheduler({ recover = true } = {}) {
  if (recover) {
    for (const t of list("tasks")) {
      if (t.lastStatus !== "running") continue;
      const scheduled = t.lastTrigger === "schedule" || (t.lastTrigger === "catchup" && !t.recoveredInterruption);
      if (scheduled && t.catchUp !== false && !t.completed && (t.enabled || (t.schedule?.type === "once" && !t.nextRunAt))) {
        updateTask(t.id, {
          lastStatus: "error", lastError: "上次执行因服务器重启而中断，将补执行一次",
          recoveredInterruption: true, pendingRecovery: true, enabled: true,
          recoveryAt: new Date().toISOString()
        });
      } else {
        updateTask(t.id, { lastStatus: "error", lastError: "上次执行因服务器重启而中断" });
      }
    }
  }
  let first = true;
  const tick = () => {
    const now = new Date();
    let tasks;
    try { tasks = list("tasks"); }
    catch (err) { console.error("Scheduler error:", err); return; }
    for (const task of tasks) {
      try {
        if (task.type !== "prompt" || !task.enabled || task.completed || runningTasks.has(task.id)) continue;
        if (task.pendingRecovery) {
          updateTask(task.id, {
            pendingRecovery: false, lastMissedAt: task.lastRunAt,
            ...(task.schedule?.type === "once" ? { enabled: false, nextRunAt: null } : {})
          });
          executeTask(task.id, "catchup").catch((err) => console.error(err));
          continue;
        }
        if (!task.nextRunAt || new Date(task.nextRunAt) > now) continue;
        const missed = first || now.getTime() - new Date(task.nextRunAt).getTime() > 60000;
        const next = followingRun(task, now);
        const skip = missed && task.catchUp === false;
        updateTask(task.id, {
          nextRunAt: next,
          enabled: task.schedule?.type === "once" ? false : task.enabled,
          recoveredInterruption: false,
          ...(missed ? { lastMissedAt: task.nextRunAt } : {}),
          ...(skip ? { lastStatus: "skipped" } : {})
        });
        if (skip) {
          addLog({ type: "task", message: "已跳过错过的定时任务：" + task.title });
          continue;
        }
        executeTask(task.id, missed ? "catchup" : "schedule").catch((err) => console.error(err));
      } catch (err) {
        console.error("Scheduler error:", err);
        updateTask(task.id, { enabled: false, lastStatus: "error", lastError: "定时设置无效：" + err.message });
      }
    }
    first = false;
  };
  const initial = setTimeout(tick, 0);
  initial.unref();
  const timer = setInterval(tick, 1000);
  timer.unref();
  return timer;
}
