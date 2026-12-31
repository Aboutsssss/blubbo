import { getBots, getConversations, saveConversations, uid } from "./store.js";
import { runChatTurn } from "./chat-engine.js";

export function normalizeHive(c) {
  if (!c || !c.isGroup) return c;
  const ids = Array.isArray(c.participantBotIds) ? c.participantBotIds : [];
  const queenBotId = c.queenBotId && ids.includes(c.queenBotId) ? c.queenBotId : (ids[0] || c.botId || "");
  const hiveMode = c.hiveMode === "discussion" ? "discussion" : "hive";
  const maxParallel = Math.max(1, Math.min(6, Number(c.maxParallel) || 3));
  const maxRounds = Math.max(1, Math.min(20, Number(c.maxRounds) || 6));
  const shareWorkerResults = c.shareWorkerResults !== false;
  return { ...c, queenBotId, hiveMode, maxParallel, maxRounds, shareWorkerResults };
}

function findDirectMention(content, workers) {
  const text = String(content || "").trim();
  if (!text.startsWith("@")) return null;
  for (const w of workers) {
    if (text.startsWith("@" + w.name + " ") || text === "@" + w.name || text.startsWith("@" + w.name + "\n")) {
      return { worker: w, cleaned: text.slice(w.name.length + 1).trim() || text };
    }
  }
  return null;
}

export async function runHiveTurn({ conversationId, content, signal, send }) {
  const convs = getConversations();
  const rawConv = convs.find((x) => x.id === conversationId && x.isGroup);
  if (!rawConv) throw new Error("蜂巢不存在");
  const conv = normalizeHive(rawConv);
  const allBots = getBots();
  const participants = (conv.participantBotIds || []).map((id) => allBots.find((b) => b.id === id)).filter(Boolean);
  const queen = participants.find((b) => b.id === conv.queenBotId) || participants[0];
  if (!queen) throw new Error("找不到母体智能体");
  const workers = participants.filter((b) => b.id !== queen.id);

  // Direct @worker mention bypasses queen and routes straight to that worker
  const direct = findDirectMention(content, participants);
  if (direct) {
    const target = direct.worker;
    send("bot_start", { botId: target.id, botName: target.name, role: target.id === queen.id ? "queen" : "worker" });
    const result = await runChatTurn({
      conversationId, actingBotId: target.id, group: true, groupLock: true,
      signal,
      sendEvent: (ev, data) => send(ev, { ...data, botId: target.id })
    });
    send("bot_message", { message: result, botId: target.id });
    return;
  }

  // Discussion mode: legacy round-robin
  if (conv.hiveMode === "discussion" || workers.length === 0) {
    for (const bot of participants) {
      if (signal.aborted) break;
      send("bot_start", { botId: bot.id, botName: bot.name });
      try {
        const result = await runChatTurn({
          conversationId, actingBotId: bot.id, group: true, groupLock: true,
          signal,
          sendEvent: (ev, data) => send(ev, { ...data, botId: bot.id })
        });
        send("bot_message", { message: result, botId: bot.id });
      } catch (err) {
        if (signal.aborted) break;
        const message = bot.name + "：" + (err.name === "AbortError" ? "已停止" : err.message);
        send("bot_error", { botId: bot.id, error: message });
        const convsNow = getConversations();
        const current = convsNow.find((x) => x.id === conversationId);
        if (current) {
          const failure = { id: uid("msg"), role: "assistant", botId: bot.id, botName: bot.name, content: "", error: message, toolCalls: [], createdAt: new Date().toISOString() };
          current.messages.push(failure);
          current.updatedAt = failure.createdAt;
          saveConversations(convsNow);
          send("bot_message", { message: failure, botId: bot.id });
        }
      }
      if (!getConversations().some((x) => x.id === conversationId)) break;
    }
    return;
  }

  // Hive mode: Queen plans & dispatches parallel worker subtasks via assign_task
  const hiveRunId = uid("hive");
  const tasks = []; // persisted on queen's final assistant message
  const completedSummaries = [];
  let runningCount = 0;
  const waitQueue = [];

  const acquireSlot = () => new Promise((resolve) => {
    if (runningCount < conv.maxParallel) { runningCount++; resolve(); }
    else waitQueue.push(resolve);
  });
  const releaseSlot = () => {
    runningCount = Math.max(0, runningCount - 1);
    const next = waitQueue.shift();
    if (next) { runningCount++; next(); }
  };

  const emitBoard = () => {
    send("hive_board", {
      hiveRunId,
      queenBotId: queen.id,
      queenName: queen.name,
      tasks: tasks.map((t) => ({ ...t }))
    });
  };

  const resolveWorker = (nameOrId) => {
    const q = String(nameOrId || "").trim().toLowerCase();
    return workers.find((w) => w.id.toLowerCase() === q || w.name.toLowerCase() === q)
      || workers.find((w) => w.name.toLowerCase().includes(q));
  };

  const extraTools = [{
    fullName: "assign_task",
    source: "hive",
    sourceName: "蜂巢调度",
    description: "将子任务分配给蜂巢中的某个工蜂智能体执行。你可以在同一轮中并行调用多次 assign_task 来同时派发多个工蜂任务。可用工蜂：" +
      workers.map((w) => w.name + "（" + (w.description || "通用工蜂") + "）").join("；"),
    parameters: {
      type: "object",
      properties: {
        bot: { type: "string", description: "目标工蜂的名称或 ID，必须是：" + workers.map((w) => w.name).join(" / ") },
        task: { type: "string", description: "要交给该工蜂完成的具体子任务" },
        context: { type: "string", description: "可选的补充背景信息或前置结论" }
      },
      required: ["bot", "task"]
    },
    async run(args) {
      const worker = resolveWorker(args?.bot);
      if (!worker) return { error: "找不到工蜂「" + args?.bot + "」。可用工蜂：" + workers.map((w) => w.name).join("、") };
      const taskText = String(args?.task || "").trim();
      if (!taskText) return { error: "子任务 task 不能为空" };

      const taskItem = {
        id: uid("htask"),
        botId: worker.id,
        botName: worker.name,
        task: taskText,
        context: String(args?.context || ""),
        status: "queued",
        output: "",
        error: "",
        activity: [],
        startedAt: null,
        finishedAt: null
      };
      tasks.push(taskItem);
      emitBoard();

      await acquireSlot();
      try {
        if (signal.aborted) {
          taskItem.status = "failed";
          taskItem.error = "已停止";
          emitBoard();
          return { error: "已停止" };
        }
        taskItem.status = "running";
        taskItem.startedAt = new Date().toISOString();
        emitBoard();

        const sharedCtx = conv.shareWorkerResults && completedSummaries.length
          ? "\n\n其他工蜂已完成的结果参考：\n" + completedSummaries.map((s) => "- " + s.botName + "：" + s.output.slice(0, 600)).join("\n")
          : "";
        const workerPrompt = "你是蜂巢中的工蜂「" + worker.name + "」。母体「" + queen.name + "」给你分配了以下子任务，请发挥你的专长和工具认真完成，并直接返回清晰的结果：\n\n子任务：" +
          taskText + (taskItem.context ? "\n\n补充上下文：" + taskItem.context : "") + sharedCtx;

        const workerMsg = await runChatTurn({
          conversationId,
          actingBotId: worker.id,
          group: true,
          groupLock: true,
          ephemeralWorkerPrompt: workerPrompt,
          skipPersistMessage: true,
          signal,
          sendEvent: (ev, data) => {
            if (ev === "activity") {
              send("hive_worker_activity", { hiveRunId, taskId: taskItem.id, botId: worker.id, event: data });
            } else if (ev === "delta" && data?.text) {
              taskItem.output += data.text;
              send("hive_worker_delta", { hiveRunId, taskId: taskItem.id, botId: worker.id, text: data.text });
            } else if (ev === "approval_request" || ev === "approval_resolved") {
              send(ev, { ...data, botId: worker.id, taskId: taskItem.id });
            }
          }
        });
        taskItem.status = "done";
        taskItem.output = workerMsg.content || taskItem.output || "（已完成，无文本输出）";
        taskItem.activity = workerMsg.activity || [];
        taskItem.generatedFiles = workerMsg.generatedFiles || [];
        taskItem.finishedAt = new Date().toISOString();
        completedSummaries.push({ botName: worker.name, output: taskItem.output });
        emitBoard();
        return {
          ok: true,
          bot: worker.name,
          status: "done",
          output: taskItem.output.slice(0, 8000),
          files: taskItem.generatedFiles
        };
      } catch (err) {
        taskItem.status = "failed";
        taskItem.error = err.message || String(err);
        taskItem.finishedAt = new Date().toISOString();
        emitBoard();
        return { ok: false, bot: worker.name, status: "error", error: taskItem.error };
      } finally {
        releaseSlot();
      }
    }
  }];

  const workerListText = workers.map((w) => "- " + w.name + "：" + (w.description || "通用助手")).join("\n");
  const queenSystemAddition = "\n\n<hive_role>\n你是蜂巢的母体（总控智能体）「" + queen.name + "」。\n" +
    "你手下有以下工蜂智能体可以调遣：\n" + workerListText + "\n" +
    "工作流程：\n1. 先分析用户需求，制定简洁的分工计划。\n" +
    "2. 使用 assign_task 工具把子任务分派给合适的工蜂（可在同一轮并行调用多个 assign_task 并发执行，最多并行 " + conv.maxParallel + " 个）。\n" +
    "3. 收到各工蜂结果后，如有需要可以追问或重新指派；全部完成后，综合所有结果给用户输出清晰、完整的最终总结。\n</hive_role>";

  send("bot_start", { botId: queen.id, botName: queen.name, role: "queen", hiveRunId });
  const queenMsg = await runChatTurn({
    conversationId,
    actingBotId: queen.id,
    group: true,
    groupLock: true,
    extraTools,
    extraSystemPrompt: queenSystemAddition,
    parallelTools: true,
    maxStepsOverride: conv.maxRounds + 2,
    signal,
    sendEvent: (ev, data) => send(ev, { ...data, botId: queen.id, role: "queen", hiveRunId })
  });

  // Attach hiveTasks to queen's persisted message
  if (tasks.length && queenMsg?.id) {
    const convsNow = getConversations();
    const cur = convsNow.find((x) => x.id === conversationId);
    const savedMsg = cur?.messages?.find((m) => m.id === queenMsg.id);
    if (savedMsg) {
      savedMsg.hiveRole = "queen";
      savedMsg.isQueen = true;
      savedMsg.hiveTasks = tasks;
      saveConversations(convsNow);
      queenMsg.hiveRole = "queen";
      queenMsg.isQueen = true;
      queenMsg.hiveTasks = tasks;
    }
  }
  send("bot_message", { message: queenMsg, botId: queen.id, role: "queen", hiveRunId });
}
