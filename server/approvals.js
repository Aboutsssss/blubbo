import { uid, getSettings } from "./store.js";
import { getIsolationSettings } from "./windows-sandbox.js";
import { addLog } from "./monitor.js";
import { pushNotification } from "./notifications.js";

export const TOOL_CATEGORIES = [
  { id: "read", label: "读取", description: "读取文件、列出目录、提取文档内容、页面截图与读取" },
  { id: "write", label: "写文件", description: "写入文本文件、创建或修改办公文档" },
  { id: "command", label: "执行命令", description: "运行本机 Shell 命令或委派编程智能体" },
  { id: "browser", label: "浏览器", description: "打开网页、点击、输入、上传与下载文件" },
  { id: "computer", label: "电脑操控", description: "控制本机鼠标、键盘和桌面截图" },
  { id: "mcp", label: "MCP 工具", description: "调用外部 MCP 服务器提供的工具" },
  { id: "outbound", label: "对外发送", description: "访问网络、发送消息或对外提交数据" }
];

export const DEFAULT_TOOL_POLICIES = {
  read: "auto",
  write: "auto",
  command: "auto",
  browser: "auto",
  computer: "ask",
  mcp: "ask",
  outbound: "auto"
};

export const PERMISSION_MODES = ["ask", "auto", "full"];

export function normalizeMode(mode, fallback = "auto") {
  return PERMISSION_MODES.includes(mode) ? mode : fallback;
}

export function getToolPolicies(settings = null) {
  const s = settings || getSettings();
  const raw = s?.toolPolicies && typeof s.toolPolicies === "object" ? s.toolPolicies : {};
  const out = { ...DEFAULT_TOOL_POLICIES };
  for (const cat of TOOL_CATEGORIES) {
    if (["auto", "ask", "deny"].includes(raw[cat.id])) out[cat.id] = raw[cat.id];
  }
  return out;
}

const pending = new Map();
const sessionToolAllow = new Set();

export function getPendingApproval(conversationId) {
  for (const item of pending.values()) {
    if (item.conversationId === conversationId) return item.request;
  }
  return null;
}

export function resolveApproval(id, decision) {
  const item = pending.get(id);
  if (!item) return false;
  pending.delete(id);
  if (decision === "always" || decision === "allow_tool") {
    if (item.conversationId && item.toolKey) {
      sessionToolAllow.add(item.conversationId + "::" + item.toolKey);
    }
    item.resolve("allow");
    return true;
  }
  item.resolve(decision === "deny" ? "deny" : "allow");
  return true;
}

function waitForApproval({ conversationId, toolKey, request, sendEvent, signal }) {
  const id = uid("approval");
  const fullReq = { id, ...request };
  return new Promise((resolve) => {
    const done = (value) => {
      pending.delete(id);
      resolve(value);
    };
    pending.set(id, { conversationId, toolKey, resolve: done, request: fullReq });
    sendEvent?.("approval_request", fullReq);
    const note = pushNotification({
      title: "Blubbo 等待审批",
      body: request.summary || "有一个操作需要你确认",
      kind: "approval",
      conversationId
    });
    if (note) sendEvent?.("notify", note);
    const onAbort = () => done("deny");
    signal?.addEventListener("abort", onAbort, { once: true });
    setTimeout(() => {
      if (pending.has(id)) done("deny");
    }, 10 * 60 * 1000).unref?.();
  });
}

export async function gateTool({
  category = "command",
  toolName = "",
  kind = "",
  summary = "",
  risky = false,
  forceAsk = false,
  diff = null,
  conv,
  settings,
  sendEvent,
  signal,
  bot
}) {
  const s = settings || getSettings();
  const mode = normalizeMode(conv?.permissionMode, normalizeMode(s?.defaultPermissionMode, "auto"));
  const policies = getToolPolicies(s);
  const policy = policies[category] || "ask";
  const conversationId = conv?.id || "";
  const toolKey = toolName || kind || category;
  const isolation = getIsolationSettings();
  if (isolation.mode !== "off" && (category === "computer" || category === "browser" || category === "outbound" || category === "mcp" || category === "send" || kind === "browser" || kind === "network")) {
    forceAsk = true;
  }

  if (policy === "deny") {
    const catLabel = TOOL_CATEGORIES.find((c) => c.id === category)?.label || category;
    addLog({ type: "approval", level: "warn", conversationId, botId: bot?.id, botName: bot?.name, message: "已被工具策略禁止（" + catLabel + "）：" + summary });
    return { allowed: false, deniedByPolicy: true, error: "设置已禁止「" + catLabel + "」类工具，如需使用请在 设置 → 电脑操控 中调整权限策略。" };
  }

  if (!forceAsk && conversationId && sessionToolAllow.has(conversationId + "::" + toolKey)) {
    addLog({ type: "approval", level: "info", conversationId, botId: bot?.id, botName: bot?.name, message: "已放行（本会话允许该工具）：" + summary });
    return { allowed: true };
  }

  if (!forceAsk && mode === "full") {
    addLog({ type: "approval", level: "info", conversationId, botId: bot?.id, botName: bot?.name, message: "已放行（完全访问）：" + summary });
    return { allowed: true };
  }

  let mustAsk = false;
  if (forceAsk) {
    mustAsk = true;
  } else if (policy === "ask") {
    mustAsk = true;
  } else if (mode === "ask") {
    mustAsk = kind !== "read-inside" && kind !== "write-inside" && kind !== "list-inside" && category !== "read";
  } else {
    mustAsk = Boolean(risky);
  }

  if (!mustAsk) {
    addLog({ type: "approval", level: "info", conversationId, botId: bot?.id, botName: bot?.name, message: "自动审批通过：" + summary });
    return { allowed: true };
  }

  const catLabel = TOOL_CATEGORIES.find((c) => c.id === category)?.label || category;
  const decision = await waitForApproval({
    conversationId,
    toolKey,
    signal,
    sendEvent,
    request: {
      kind: kind || category,
      category,
      categoryLabel: catLabel,
      toolName: toolKey,
      summary,
      mode,
      risky: Boolean(risky),
      ...(diff ? { diff } : {})
    }
  });
  addLog({
    type: "approval",
    level: decision === "allow" ? "info" : "warn",
    conversationId,
    botId: bot?.id,
    botName: bot?.name,
    message: (decision === "allow" ? "用户允许：" : "用户拒绝或超时：") + summary
  });
  sendEvent?.("approval_resolved", { decision, summary, toolName: toolKey });
  return { allowed: decision === "allow" };
}
