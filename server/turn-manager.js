import { uid, getConversations } from "./store.js";
import { getPendingApproval } from "./approvals.js";
import { pushNotification } from "./notifications.js";

// Server-side turn runner: browser disconnects detach the SSE listener without aborting the agent turn.
const activeTurns = new Map(); // convId -> TurnState

function writeSse(res, event, data) {
  if (!res || res.writableEnded || res.destroyed) return false;
  try {
    res.write("event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n");
    return true;
  } catch {
    return false;
  }
}

function broadcast(turn, event, data) {
  // Update replayable state for reconnecting tabs
  if (event === "delta" && data?.text) turn.streamingText += data.text;
  else if (event === "activity") turn.activityEvents.push(data);
  else if (event === "todos_updated" && Array.isArray(data?.todos)) turn.todos = data.todos;
  else if (event === "approval_request") turn.approval = data;
  else if (event === "approval_resolved") turn.approval = null;
  else if (event === "media_progress") turn.mediaProgress = data;
  else if (event === "files_changed" && Array.isArray(data?.files)) turn.files = data.files;

  for (const res of [...turn.subscribers]) {
    if (!writeSse(res, event, data)) turn.subscribers.delete(res);
  }
}

export function getTurnState(convId) {
  const turn = activeTurns.get(convId);
  if (!turn) return null;
  return {
    running: turn.running,
    streamingText: turn.streamingText,
    activityEvents: turn.activityEvents,
    todos: turn.todos,
    approval: turn.approval || getPendingApproval(convId),
    mediaProgress: turn.mediaProgress,
    files: turn.files,
    queue: turn.queue.map(({ id, content, mode, createdAt }) => ({ id, content, mode, createdAt }))
  };
}

export function isTurnRunning(convId) {
  return Boolean(activeTurns.get(convId)?.running);
}

export function hasActiveTurns() {
  return [...activeTurns.values()].some((t) => t.running || t.queue?.length);
}

export function stopTurn(convId) {
  const turn = activeTurns.get(convId);
  if (!turn) return false;
  turn.queue.length = 0;
  turn.steerQueue.length = 0;
  turn.controller.abort();
  return true;
}

export function consumeSteerMessages(convId) {
  const turn = activeTurns.get(convId);
  if (!turn || !turn.steerQueue.length) return [];
  const items = turn.steerQueue.splice(0, turn.steerQueue.length);
  broadcast(turn, "queue_updated", { queue: turn.queue.map(({ id, content, mode, createdAt }) => ({ id, content, mode, createdAt })) });
  return items;
}

export function enqueueMessage(convId, payload) {
  const turn = activeTurns.get(convId);
  if (!turn || !turn.running) return null;
  const item = {
    id: uid("qmsg"),
    content: String(payload.content || ""),
    images: Array.isArray(payload.images) ? payload.images : [],
    attachments: Array.isArray(payload.attachments) ? payload.attachments : [],
    mentions: Array.isArray(payload.mentions) ? payload.mentions : [],
    mode: (payload.steer || payload.mode === "steer") ? "steer" : "queue",
    modelId: payload.modelId || undefined,
    planMode: Boolean(payload.planMode),
    createdAt: new Date().toISOString()
  };
  if (item.mode === "steer") {
    turn.steerQueue.push(item);
    broadcast(turn, "steer_queued", { item: { id: item.id, content: item.content, mode: "steer", createdAt: item.createdAt } });
  } else {
    turn.queue.push(item);
    broadcast(turn, "queue_updated", { queue: turn.queue.map(({ id, content, mode, createdAt }) => ({ id, content, mode, createdAt })) });
  }
  return item;
}

export function removeQueuedMessage(convId, qid) {
  const turn = activeTurns.get(convId);
  if (!turn) return false;
  const before = turn.queue.length;
  turn.queue = turn.queue.filter((x) => x.id !== qid);
  const removed = turn.queue.length !== before;
  if (removed) {
    broadcast(turn, "queue_updated", { queue: turn.queue.map(({ id, content, mode, createdAt }) => ({ id, content, mode, createdAt })) });
  }
  return removed;
}

export function attachTurnStream(convId, res) {
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const turn = activeTurns.get(convId);
  if (!turn || !turn.running) {
    writeSse(res, "resume_state", { running: false });
    res.end();
    return;
  }
  turn.subscribers.add(res);
  res.on("close", () => { turn.subscribers.delete(res); });
  writeSse(res, "resume_state", getTurnState(convId));
}

export async function startTurn(convId, payload, runChatTurnFn, initialRes = null) {
  let turn = activeTurns.get(convId);
  if (turn && turn.running) {
    // If already running, queue or steer instead of erroring
    const item = enqueueMessage(convId, payload);
    if (initialRes) {
      if (!initialRes.headersSent) {
        initialRes.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        initialRes.setHeader("Cache-Control", "no-cache, no-transform");
        initialRes.setHeader("Connection", "keep-alive");
        initialRes.flushHeaders?.();
      }
      turn.subscribers.add(initialRes);
      initialRes.on("close", () => { turn.subscribers.delete(initialRes); });
      writeSse(initialRes, item.mode === "steer" ? "steer_queued" : "queue_updated", {
        item: { id: item.id, content: item.content, mode: item.mode, createdAt: item.createdAt },
        queue: turn.queue.map(({ id, content, mode, createdAt }) => ({ id, content, mode, createdAt }))
      });
    }
    return;
  }

  turn = {
    convId,
    running: true,
    controller: new AbortController(),
    streamingText: "",
    activityEvents: [],
    todos: [],
    approval: null,
    mediaProgress: null,
    files: [],
    queue: [],
    steerQueue: [],
    subscribers: new Set()
  };
  activeTurns.set(convId, turn);

  if (initialRes) {
    if (!initialRes.headersSent) {
      initialRes.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      initialRes.setHeader("Cache-Control", "no-cache, no-transform");
      initialRes.setHeader("Connection", "keep-alive");
      initialRes.flushHeaders?.();
    }
    turn.subscribers.add(initialRes);
    // Detach only — do NOT abort turn.controller on tab close/refresh!
    initialRes.on("close", () => { turn.subscribers.delete(initialRes); });
  }

  const runNext = async (currentPayload) => {
    turn.streamingText = "";
    turn.activityEvents = [];
    turn.approval = null;
    turn.mediaProgress = null;
    turn.files = [];
    turn.controller = new AbortController();

    try {
      await runChatTurnFn({
        conversationId: convId,
        userText: currentPayload.content || "",
        images: Array.isArray(currentPayload.images) ? currentPayload.images : [],
        attachments: Array.isArray(currentPayload.attachments) ? currentPayload.attachments : [],
        mentions: Array.isArray(currentPayload.mentions) ? currentPayload.mentions : [],
        mode: currentPayload.mode || "chat",
        planMode: Boolean(currentPayload.planMode),
        overrideModelId: currentPayload.modelId || undefined,
        signal: turn.controller.signal,
        sendEvent: (event, data) => broadcast(turn, event, data),
        consumeSteer: () => consumeSteerMessages(convId)
      });
      const conv = getConversations().find((c) => c.id === convId);
      const note = pushNotification({
        title: "Blubbo 已完成回复",
        body: (conv?.title || "对话") + " 已完成",
        kind: "done",
        conversationId: convId
      });
      if (note) broadcast(turn, "notify", note);
    } catch (err) {
      if (err.name !== "AbortError") {
        broadcast(turn, "error", { error: err.message || String(err) });
      } else {
        broadcast(turn, "stopped", { ok: true });
      }
    }

    if (turn.queue.length > 0 && !turn.controller.signal.aborted) {
      const next = turn.queue.shift();
      broadcast(turn, "queue_updated", { queue: turn.queue.map(({ id, content, mode, createdAt }) => ({ id, content, mode, createdAt })) });
      await runNext(next);
      return;
    }

    turn.running = false;
    activeTurns.delete(convId);
    for (const res of [...turn.subscribers]) {
      try { if (!res.writableEnded) res.end(); } catch {}
    }
    turn.subscribers.clear();
  };

  // Run detached from the HTTP request lifecycle
  runNext(payload).catch((e) => console.error("[turn-manager]", e));
}

export function registerTurnRoutes(app) {
  app.get("/api/conversations/:id/turn-status", (req, res) => {
    const state = getTurnState(req.params.id);
    res.json(state || { running: false });
  });

  app.get("/api/conversations/:id/stream", (req, res) => {
    attachTurnStream(req.params.id, res);
  });

  app.post("/api/conversations/:id/stop", (req, res) => {
    res.json({ ok: true, stopped: stopTurn(req.params.id) });
  });

  app.post("/api/conversations/:id/queue", (req, res) => {
    const body = req.body || {};
    if (!isTurnRunning(req.params.id)) {
      return res.status(409).json({ error: "当前没有正在运行的任务，请直接发送消息" });
    }
    const item = enqueueMessage(req.params.id, body);
    res.status(201).json({ ok: true, item });
  });

  app.delete("/api/conversations/:id/queue/:qid", (req, res) => {
    res.json({ ok: removeQueuedMessage(req.params.id, req.params.qid) });
  });
}
