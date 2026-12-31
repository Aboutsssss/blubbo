async function request(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data;
}

export const api = {
  bootstrap: () => request("/api/bootstrap"),

  // Models
  createModel: (body) => request("/api/models", { method: "POST", body: JSON.stringify(body) }),
  updateModel: (id, body) => request(`/api/models/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteModel: (id) => request(`/api/models/${id}`, { method: "DELETE" }),

  // Bots
  createBot: (body) => request("/api/bots", { method: "POST", body: JSON.stringify(body) }),
  updateBot: (id, body) => request(`/api/bots/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  setPrimaryBot: (id) => request("/api/bots/" + id + "/primary", { method: "PUT" }),
  botPreviews: () => request("/api/bot-previews"),
  deleteBot: (id) => request(`/api/bots/${id}`, { method: "DELETE" }),

  // Folders
  createFolder: (body) => request("/api/folders", { method: "POST", body: JSON.stringify(body) }),
  updateFolder: (id, body) => request(`/api/folders/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteFolder: (id) => request(`/api/folders/${id}`, { method: "DELETE" }),

  // Conversations
  listConversations: (q = "") => request(`/api/conversations${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  getConversation: (id) => request(`/api/conversations/${id}`),
  createConversation: (body) => request("/api/conversations", { method: "POST", body: JSON.stringify(body) }),
  updateConversation: (id, body) => request(`/api/conversations/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteConversation: (id) => request(`/api/conversations/${id}`, { method: "DELETE" }),

  // Skills
  createSkill: (body) => request("/api/skills", { method: "POST", body: JSON.stringify(body) }),
  updateSkill: (id, body) => request(`/api/skills/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  importSkill: (body) => request("/api/skills/import", { method: "POST", body: JSON.stringify(body) }),
  deleteSkill: (id) => request(`/api/skills/${id}`, { method: "DELETE" }),

  // MCP
  createMcp: (body) => request("/api/mcp", { method: "POST", body: JSON.stringify(body) }),
  updateMcp: (id, body) => request(`/api/mcp/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteMcp: (id) => request(`/api/mcp/${id}`, { method: "DELETE" }),
  connectMcp: (id) => request(`/api/mcp/${id}/connect`, { method: "POST" }),
  disconnectMcp: (id) => request(`/api/mcp/${id}/disconnect`, { method: "POST" }),
  refreshMcp: (id) => request(`/api/mcp/${id}/refresh`, { method: "POST" }),

  // Plugins
  reloadPlugins: () => request("/api/plugins/reload", { method: "POST" }),
  togglePlugin: (id, enabled) => request(`/api/plugins/${id}/toggle`, { method: "PUT", body: JSON.stringify({ enabled }) }),

  // Settings
  updateSettings: (body) => request("/api/settings", { method: "PUT", body: JSON.stringify(body) }),

  // Mentions (@files)
  searchMentionFiles: (convId, q = "") => request(`/api/mentions/files?conversationId=${encodeURIComponent(convId)}&q=${encodeURIComponent(q)}`),

  // File History & Checkpoints
  listCheckpoints: (convId) => request(`/api/conversations/${convId}/checkpoints`),
  getCheckpointDiff: (convId, cpId) => request(`/api/conversations/${convId}/checkpoints/${cpId}/diff`),
  undoCheckpoint: (convId, cpId) => request(`/api/conversations/${convId}/checkpoints/${cpId}/undo`, { method: "POST" }),
  rewindConversation: (convId, messageId) => request(`/api/conversations/${convId}/rewind`, { method: "POST", body: JSON.stringify({ messageId }) }),

  // Server-side Turns (reconnect, stop, queue/steer)
  getTurnStatus: (convId) => request(`/api/conversations/${convId}/turn-status`),
  stopTurn: (convId) => request(`/api/conversations/${convId}/stop`, { method: "POST" }),
  enqueueTurnMessage: (convId, body) => request(`/api/conversations/${convId}/queue`, { method: "POST", body: JSON.stringify(body) }),

  // Approvals
  resolveApproval: (id, decision) => request(`/api/approvals/${id}`, { method: "POST", body: JSON.stringify({ decision }) }),
  getApprovalPolicies: () => request("/api/approvals/policies"),

  // Coding Agents
  listCodingAgents: () => request("/api/coding-agents"),
  updateCodingAgent: (id, body) => request(`/api/coding-agents/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  installCodingAgent: async (id, onEvent) => {
    const res = await fetch(`/api/coding-agents/${id}/install`, { method: "POST" });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `安装失败 (${res.status})`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let currentEvent = "message";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, "");
        buffer = buffer.slice(idx + 1);
        if (line.startsWith("event:")) currentEvent = line.slice(6).trim();
        else if (line.startsWith("data:")) {
          const raw = line.slice(5).trim();
          if (!raw) continue;
          let payload;
          try { payload = JSON.parse(raw); } catch { payload = raw; }
          onEvent?.(currentEvent, payload);
        } else if (line === "") currentEvent = "message";
      }
    }
  }
};

async function consumeSseResponse(res, handlers = {}) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let currentEvent = "message";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let idx;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx).replace(/\r$/, "");
      buffer = buffer.slice(idx + 1);
      if (line.startsWith("event:")) {
        currentEvent = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        const raw = line.slice(5).trim();
        if (!raw) continue;
        let payload;
        try { payload = JSON.parse(raw); } catch { payload = raw; }
        if (currentEvent === "user_message") handlers.onUserMessage?.(payload);
        else if (currentEvent === "delta") handlers.onDelta?.(payload);
        else if (currentEvent === "activity") handlers.onActivity?.(payload);
        else if (currentEvent === "files_changed") window.dispatchEvent(new Event("blubbo-files-changed"));
        else if (currentEvent === "tool_call_start") handlers.onToolStart?.(payload);
        else if (currentEvent === "tool_call_result") handlers.onToolResult?.(payload);
        else if (currentEvent === "done") handlers.onDone?.(payload);
        else if (currentEvent === "error") handlers.onError?.(payload);
        else if (currentEvent === "media_progress") handlers.onMediaProgress?.(payload);
        else if (currentEvent === "media_ready") handlers.onMediaReady?.(payload);
        else if (currentEvent === "approval_request") handlers.onApprovalRequest?.(payload);
        else if (currentEvent === "approval_resolved") handlers.onApprovalResolved?.(payload);
        else if (currentEvent === "todos_updated") handlers.onTodosUpdated?.(payload);
        else if (currentEvent === "queue_updated") handlers.onQueueUpdated?.(payload);
        else if (currentEvent === "steer_injected") handlers.onSteerInjected?.(payload);
        else if (currentEvent === "resume_state") handlers.onResumeState?.(payload);
        else if (currentEvent === "turn_finished") handlers.onTurnFinished?.(payload);
        else if (currentEvent === "notify") handlers.onNotify?.(payload);
      } else if (line === "") {
        currentEvent = "message";
      }
    }
  }
}

export async function resumeChatStream(conversationId, handlers = {}, signal) {
  const res = await fetch(`/api/conversations/${conversationId}/stream`, { signal });
  if (!res.ok) return;
  await consumeSseResponse(res, handlers);
}

export async function sendChatMessage(conversationId, { content, images, attachments, mentions, mode, planMode, modelId }, handlers = {}, signal) {
  const res = await fetch(`/api/conversations/${conversationId}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, images, attachments, mentions, mode, planMode, modelId }),
    signal
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `发送失败 (${res.status})`);
  }

  await consumeSseResponse(res, handlers);
}
