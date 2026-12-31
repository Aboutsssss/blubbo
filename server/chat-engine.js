import {
  getBots,
  getConversations,
  getModels,
  getSettings,
  saveConversations,
  uid
} from "./store.js";
import { getSkillByName, listSkills, getSkill } from "./skills.js";
import { registerPetBuilderTools } from "./pets.js";
import { registerAppearanceTools } from "./appearance.js";
import { gateTool } from "./approvals.js";
import { createTurnCheckpoint } from "./file-history.js";
import { resolveMentions } from "./mentions.js";
import { registerCodingAgentTools, codingAgentsPrompt } from "./coding-agents.js";
import { executePluginTool, getPluginToolsForBot } from "./plugins.js";
import { callMcpTool, getMcpToolsForBot } from "./mcp-manager.js";
import { streamCompletion } from "./llm.js";
import { addLog, addMemory, addUsage, memoryPrompt, memorySettings } from "./monitor.js";
import { saveFileBuffer, parseDataUrl, extractText, getFile, readFileBuffer } from "./files.js";
import { generateImage, generateVideo, resolveMediaModel, mediaModelLabel, resolveVisionModel, mediaAttachment, modelTypeOf } from "./media.js";
import { registerAgentTools, gateNetwork, listTree } from "./agent-tools.js";
import { getProjects } from "./projects.js";
import { registerBrowserTools } from "./browser-tools.js";
import { registerComputerTools } from "./computer-use.js";
import { resolveSlashCommands } from "./slash.js";
import { createActivity } from "./activity.js";
import { createFileTracker } from "./generated-files.js";
import { registerOfficeTools, officePrompt } from "./office-tools.js";
import { initEnvironment, environmentPrompt } from "./runtime-env.js";

function estimateTokens(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value || "");
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    if (/[\u3400-\u9fff]/.test(ch)) cjk++;
    else other++;
  }
  return Math.ceil(cjk + other / 4);
}

function buildSkillsPrompt(enabledSkills) {
  if (!enabledSkills.length) return "";
  const lines = [
    "",
    "<available_skills>",
    "以下专业技能已启用。当用户任务匹配某项技能的描述时，请调用 load_skill 工具读取完整指南后再作答："
  ];
  for (const sk of enabledSkills) {
    lines.push(`- ${sk.name}: ${sk.description || "无描述"}`);
  }
  lines.push("</available_skills>");
  return lines.join("\n");
}

const activeConversations = new Set();

const TOOL_NAMES = {
  run_command: "执行命令", read_file: "读取文件", write_file: "写入文件", list_dir: "查看目录",
  web_search: "网页搜索", web_fetch: "读取网页", load_skill: "读取技能", save_memory: "保存记忆",
  browser_open: "打开网页", browser_get_text: "读取网页", browser_click: "点击网页元素",
  browser_type: "输入网页内容", browser_screenshot: "网页截图", browser_close: "关闭浏览器"
};
function toolDisplayName(name, fallback) {
  const short = String(name || "").split("__").pop();
  return TOOL_NAMES[name] || TOOL_NAMES[short] || fallback || name || "工具";
}

export async function runChatTurn(options) {
  const { conversationId, groupLock } = options;
  if (!groupLock) {
    if (activeConversations.has(conversationId)) throw new Error("当前对话正在生成回复，请稍后再试");
    activeConversations.add(conversationId);
  }
  try {
    return await executeChatTurn({ ...options, sendEvent: options.sendEvent || (() => {}) });
  } catch (err) {
    addLog({
      type: "chat",
      level: err.name === "AbortError" ? "warn" : "error",
      conversationId,
      message: err.name === "AbortError" ? "对话已停止" : "对话失败：" + err.message
    });
    throw err;
  } finally {
    if (!groupLock) activeConversations.delete(conversationId);
  }
}

export function lockConversation(id) {
  if (activeConversations.has(id)) throw new Error("当前对话正在生成回复，请稍后再试");
  activeConversations.add(id);
}
export function unlockConversation(id) {
  activeConversations.delete(id);
}

async function executeChatTurn({
  conversationId,
  userText,
  images = [],
  overrideModelId,
  signal,
  sendEvent,
  actingBotId,
  group = false,
  attachments = [],
  mentions = [],
  mode = "chat",
  planMode = false,
  consumeSteer = null,
  extraTools = null,
  extraSystemPrompt = "",
  parallelTools = false,
  maxStepsOverride = null,
  ephemeralWorkerPrompt = "",
  skipPersistMessage = false
}) {
  const conversations = getConversations();
  const convIdx = conversations.findIndex((c) => c.id === conversationId);
  if (convIdx === -1) throw new Error("对话不存在");
  const conv = conversations[convIdx];

  const bots = getBots();
  const bot = group ? bots.find((b) => b.id === actingBotId) : (bots.find((b) => b.id === conv.botId) || bots[0]);
  if (!bot) throw new Error("未找到可用的智能体 (Bot)");

  const models = getModels();
  const modelId = group ? bot.defaultModelId : (overrideModelId || conv.modelId || bot.defaultModelId);
  let model = models.find((m) => m.id === modelId) || models.find((m) => modelTypeOf(m) === "chat") || models[0];
  if (!model) throw new Error("请先在设置中添加至少一个模型");
  if (modelTypeOf(model) !== "chat") {
    model = models.find((m) => m.id === bot.defaultModelId && modelTypeOf(m) === "chat") || models.find((m) => modelTypeOf(m) === "chat") || model;
  }

  const incomingImages = Array.isArray(images) ? images : [];
  const incomingFiles = Array.isArray(attachments) ? attachments : [];
  const allIncoming = [...incomingImages, ...incomingFiles];
  const savedAttachments = [];
  if (!group) {
    for (const att of allIncoming) {
      const parsed = parseDataUrl(att.dataUrl);
      if (!parsed) continue;
      const saved = saveFileBuffer(parsed.buffer, {
        name: att.name || "file",
        mimeType: att.mimeType || parsed.mimeType,
        source: "upload",
        conversationId,
        botId: bot.id
      });
      const entry = { fileId: saved.id, kind: saved.kind, name: saved.name, mimeType: saved.mimeType, url: "/api/files/" + saved.id + "/content", size: saved.size };
      if (saved.kind === "image") entry.dataUrl = att.dataUrl;
      else {
        const ex = await extractText(parsed.buffer, saved.mimeType, saved.name);
        entry.extracted = Boolean(ex.text);
        entry.extractNote = ex.error ? "解析失败：" + ex.error : ex.unsupported ? "暂不支持解析此文件类型" : ex.truncated ? "内容过长，已截取前 40000 字符" : "";
      }
      savedAttachments.push(entry);
    }
  }
  if (!group && Array.isArray(mentions) && mentions.length) {
    const resolved = await resolveMentions(mentions, { conv, bot });
    for (const item of [...(resolved?.images || []), ...(resolved?.attachments || [])]) savedAttachments.push(item);
  }
  const turnImages = savedAttachments.filter((a) => a.kind === "image");

  let genMode = mode === "image" || mode === "video" ? mode : null;
  let genPrompt = String(userText || "");
  const slash = genPrompt.match(/^\/(image|img|video|vid)\s*([\s\S]*)$/i);
  if (!group && slash) {
    genMode = /^i/i.test(slash[1]) ? "image" : "video";
    genPrompt = slash[2].trim();
  }
  if (!group && genMode) {
    await runMediaTurn({ conversations, bot, genMode, genPrompt, savedAttachments, signal, sendEvent, conversationId });
    return;
  }

  let visionNote = "";
  if (turnImages.length > 0 && !model.capabilities?.vision) {
    const vm = resolveVisionModel(bot, model);
    if (!vm) {
      throw new Error("当前模型不支持视觉，且没有配置可用的视觉模型。请在设置 → 模型中添加视觉模型，或指定默认视觉模型。");
    }
    visionNote = "已自动切换到视觉模型「" + vm.displayName + "」查看图片";
    model = vm;
  }

  // Append user message
  if (!group) {
  const userMsg = {
    id: uid("msg"),
    role: "user",
    content: String(userText || ""),
    images: turnImages.map((img) => ({
      name: img.name || "image.png",
      mimeType: img.mimeType || "image/png",
      dataUrl: img.dataUrl,
      fileId: img.fileId,
      url: img.url
    })),
    attachments: savedAttachments.filter((a) => a.kind !== "image").map(({ dataUrl, ...a }) => a),
    createdAt: new Date().toISOString()
  };
  conv.messages.push(userMsg);
  conv.modelId = model.id;
  conv.updatedAt = new Date().toISOString();

  // Auto-title on first user message
  if (conv.messages.filter((m) => m.role === "user").length === 1 && (!conv.title || conv.title === "新对话")) {
    const clean = (userMsg.content || "图片对话").replace(/\s+/g, " ").trim();
    conv.title = clean.slice(0, 26) + (clean.length > 26 ? "…" : "");
  }
  saveConversations(conversations);
  sendEvent("user_message", { message: userMsg, title: conv.title });
  }

  // Gather skills, plugins, MCP tools
  const settings = getSettings();
  const allSkills = listSkills();
  const enabledSkillSet = new Set(bot.enabledSkillIds || []);
  const enabledSkills = allSkills.filter((s) => enabledSkillSet.has(s.id) || enabledSkillSet.has(s.name));

  const tools = [];
  const toolRegistry = new Map();

  if (enabledSkills.length > 0) {
    const loadSkillTool = {
      fullName: "load_skill",
      source: "skill",
      sourceName: "技能库",
      description: "按名称加载已启用技能的完整 SKILL.md 操作指南",
      parameters: {
        type: "object",
        properties: {
          name: {
            type: "string",
            description: "要加载的技能名称（来自 available_skills 列表）"
          }
        },
        required: ["name"]
      }
    };
    tools.push(loadSkillTool);
    toolRegistry.set("load_skill", {
      kind: "skill",
      sourceName: "技能库",
      async run(args) {
        const sk = getSkillByName(args?.name);
        if (!sk) return { error: `未找到技能: ${args?.name}` };
        if (!enabledSkillSet.has(sk.id) && !enabledSkillSet.has(sk.name)) {
          return { error: `技能 "${sk.name}" 未在此智能体中启用` };
        }
        return { name: sk.name, description: sk.description, instructions: sk.instructions };
      }
    });
  }

  const pluginTools = getPluginToolsForBot(bot.enabledPluginIds || [], settings.globalDisabledPlugins || []);
  for (const pt of pluginTools) {
    if (pt.contextual) continue;
    tools.push({
      fullName: pt.fullName,
      source: "plugin",
      sourceName: pt.pluginName,
      description: `[插件:${pt.pluginName}] ${pt.description}`,
      parameters: pt.parameters
    });
    toolRegistry.set(pt.fullName, {
      kind: "plugin",
      sourceName: pt.pluginName,
      displayName: pt.name,
      async run(args) {
        if (/fetch|http|web/i.test(pt.fullName)) {
          const target = pt.pluginId === "web-search" && pt.name === "web_search" ? "网页搜索：" + String(args?.query || "") : args?.url || pt.fullName;
          const allowed = await gateNetwork({ conv, settings, sendEvent, signal, bot, url: target });
          if (!allowed) return { denied: true, error: "用户拒绝访问网络" };
        }
        return await (pt.pluginId === "web-search" ? executePluginTool(pt.fullName, args, signal) : executePluginTool(pt.fullName, args));
      }
    });
  }

  const mcpTools = await getMcpToolsForBot(bot.enabledMcpIds || []);
  for (const mt of mcpTools) {
    if (planMode && /write|create|delete|remove|update|post|send|put|patch|exec|run/i.test(mt.name)) continue;
    tools.push({
      fullName: mt.fullName,
      source: "mcp",
      sourceName: mt.serverName,
      description: `[MCP:${mt.serverName}] ${mt.description}`,
      parameters: mt.parameters
    });
    toolRegistry.set(mt.fullName, {
      kind: "mcp",
      sourceName: mt.serverName,
      displayName: mt.name,
      async run(args) {
        const isSend = /send|mail|email|slack|post|publish|tweet|message/i.test(mt.name);
        const g = await gateTool({
          category: isSend ? "send" : "mcp",
          toolName: mt.fullName,
          kind: "mcp",
          summary: `MCP 工具 ${mt.serverName} / ${mt.name}` + (args && Object.keys(args).length ? " " + JSON.stringify(args).slice(0, 120) : ""),
          risky: isSend || /delete|remove|drop|exec|run/i.test(mt.name),
          conv, settings, sendEvent, signal, bot
        });
        if (!g.allowed) return { denied: true, error: g.error || "用户拒绝调用 MCP 工具" };
        return await callMcpTool(mt.serverId, mt.name, args);
      }
    });
  }

  const environment = await initEnvironment();
  const fileTracker = createFileTracker({ conv, bot, sendEvent });
  const checkpoint = planMode ? null : createTurnCheckpoint({ conv, workspacePath: conv.workspacePath || "" });
  const agentCtx = registerAgentTools({ tools, toolRegistry, conv, settings, sendEvent, signal, bot, fileTracker, environment, checkpoint, planMode });
  const officeTools = registerOfficeTools({ tools, toolRegistry, conv, settings, sendEvent, signal, bot, fileTracker, environment, checkpoint, planMode });
  const generatedMedia = [];
  registerBrowserTools({ tools, toolRegistry, conv, settings, sendEvent, signal, bot, generatedMedia, fileTracker, planMode });
  registerComputerTools({ tools, toolRegistry, conv, settings, sendEvent, signal, bot, model, generatedMedia, planMode });
  if (!planMode) registerAppearanceTools({ tools, toolRegistry, conv, settings, sendEvent, signal });
  const codingAgentNames = registerCodingAgentTools({ tools, toolRegistry, conv, settings, sendEvent, signal, bot, fileTracker, checkpoint, planMode });

  if (!planMode && !ephemeralWorkerPrompt) {
    tools.push({
      fullName: "update_todos",
      source: "agent",
      sourceName: "任务清单",
      description: "创建或更新当前任务的待办清单（供用户实时查看进度）。每项包含 id、content、status（pending / in_progress / completed / cancelled）。执行多步骤或复杂计划时调用。",
      parameters: {
        type: "object",
        properties: {
          todos: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                content: { type: "string" },
                status: { type: "string", enum: ["pending", "in_progress", "completed", "cancelled"] }
              },
              required: ["content", "status"]
            }
          }
        },
        required: ["todos"]
      }
    });
    toolRegistry.set("update_todos", {
      kind: "agent",
      sourceName: "任务清单",
      displayName: "update_todos",
      async run(args) {
        const list = (Array.isArray(args?.todos) ? args.todos : []).map((t, i) => ({
          id: String(t.id || ("todo_" + (i + 1))),
          content: String(t.content || "").trim(),
          status: ["pending", "in_progress", "completed", "cancelled"].includes(t.status) ? t.status : "pending"
        })).filter((t) => t.content);
        const cs = getConversations();
        const ci = cs.findIndex((c) => c.id === conversationId);
        if (ci !== -1) {
          cs[ci].todos = list;
          saveConversations(cs);
        }
        sendEvent("todos_updated", { todos: list });
        return { ok: true, count: list.length, todos: list };
      }
    });
  }

  if (Array.isArray(extraTools)) {
    for (const et of extraTools) {
      tools.push({
        fullName: et.fullName,
        source: et.source || "hive",
        sourceName: et.sourceName || "蜂巢协作",
        description: et.description,
        parameters: et.parameters
      });
      toolRegistry.set(et.fullName, {
        kind: et.source || "hive",
        sourceName: et.sourceName || "蜂巢协作",
        displayName: et.displayName || et.fullName,
        run: et.run
      });
    }
  }

  const memFlags = memorySettings();
  const botUsesMemory = bot.useLongTermMemory !== false;
  const memoryProject = conv.projectId ? getProjects().find((p) => p.id === conv.projectId) : null;
  const canGlobalMemory = botUsesMemory && memFlags.globalMemoryEnabled;
  const canProjectMemory = botUsesMemory && memFlags.projectMemoryEnabled && Boolean(memoryProject);
  if (canGlobalMemory || canProjectMemory) {
    const scopes = [canGlobalMemory ? "global" : "", canProjectMemory ? "project" : ""].filter(Boolean);
    tools.push({
      fullName: "save_memory",
      source: "memory",
      sourceName: "长期记忆",
      description: "保存一条长期记忆。scope 为 global 时保存用户偏好、习惯等适用于所有项目的内容；scope 为 project 时保存当前项目的规则、经验和上下文。" +
        (memoryProject ? "当前对话属于项目「" + memoryProject.name + "」，未指定 scope 时默认保存为项目记忆。" : "当前对话没有选择项目，只能保存为全局记忆。") +
        "当用户要求记住某些信息，或分享了有助于后续对话的稳定信息时使用。不要保存密码或 API 密钥。",
      parameters: {
        type: "object",
        properties: {
          content: { type: "string", description: "要记住的简短内容" },
          scope: { type: "string", enum: scopes, description: "global = 全局记忆，project = 当前项目记忆" }
        },
        required: ["content"]
      }
    });
  }

  const activity = createActivity(sendEvent);
  const hasImageModel = Boolean(resolveMediaModel("image", bot));
  const hasVideoModel = Boolean(resolveMediaModel("video", bot));

  function mediaForTool(kind, args) {
    const currentBot = getBots().find((b) => b.id === bot.id) || bot;
    const requested = String(args?.model || "").trim();
    let selected = null;
    if (requested) {
      const models = getModels().filter((m) => modelTypeOf(m) === kind);
      selected = models.find((m) => m.id === requested)
        || models.find((m) => m.modelName === requested)
        || models.find((m) => m.displayName === requested)
        || null;
      if (!selected) throw new Error("指定的模型「" + requested + "」不是可用的" + (kind === "image" ? "生图" : "生视频") + "模型。请省略 model 参数以使用 Bot 或默认的" + (kind === "image" ? "生图" : "生视频") + "模型。");
    } else {
      selected = resolveMediaModel(kind, currentBot);
    }
    return selected;
  }

  function missingMedia(kind) {
    return kind === "image"
      ? "还没有配置可用的生图模型，因此无法生成图片。请在 设置 → 模型 中添加生图模型，并在 默认生图模型 或 Bot 设置中选择它。"
      : "还没有配置可用的生视频模型，因此无法生成视频。请在 设置 → 模型 中添加生视频模型，并在 默认生视频模型 中选择它。";
  }

  if (hasImageModel) {
    tools.push({
      fullName: "generate_image", source: "media", sourceName: "生图模型",
      description: "根据文字描述生成图片。当用户要求画图、生成图片、设计海报或插图时调用。生成的图片会直接显示在对话中并保存到文件库。",
      parameters: { type: "object", properties: {
        prompt: { type: "string", description: "图片描述" },
        size: { type: "string", description: "可选尺寸，如 1024x1024" },
        model: { type: "string", description: "可选，仅当用户指定生图模型时填写；默认使用 Bot 或全局默认生图模型" }
      }, required: ["prompt"] }
    });
  }
  toolRegistry.set("generate_image", {
    kind: "media", sourceName: "生图模型", displayName: "generate_image",
    async run(args) {
      const m = mediaForTool("image", args);
      if (!m) return { ok: false, error: missingMedia("image"), missingModel: "image" };
      const label = mediaModelLabel(m);
      activity.setToolModel(label);
      sendEvent("media_progress", { kind: "image", status: "running", progress: 10, message: "正在生成图片…", modelId: m.id, modelName: label });
      const files = await generateImage({ prompt: args?.prompt, size: args?.size, model: m, meta: { conversationId, botId: bot.id }, signal });
      const media = files.map((f) => ({ ...mediaAttachment(f), modelId: m.id, modelName: label }));
      generatedMedia.push(...media);
      sendEvent("media_ready", { kind: "image", media });
      sendEvent("media_progress", { kind: "image", status: "done", progress: 100, message: "图片已生成", modelId: m.id, modelName: label });
      return { ok: true, model: label, files: media.map((x) => ({ fileId: x.fileId, name: x.name, url: x.url })), note: "图片已生成并展示给用户" };
    }
  });

  if (conv.isPetBuilder) {
    registerPetBuilderTools({ tools, toolRegistry, bot, conversationId, signal });
  }

  if (hasVideoModel) {
    tools.push({
      fullName: "generate_video", source: "media", sourceName: "生视频模型",
      description: "根据文字描述生成短视频。当用户要求生成视频、动画或短片时调用。生成需要等待，完成后视频会显示在对话中并保存到文件库。",
      parameters: { type: "object", properties: { prompt: { type: "string", description: "视频内容描述" }, seconds: { type: "string", description: "可选时长（秒）" } }, required: ["prompt"] }
    });
  }
  toolRegistry.set("generate_video", {
    kind: "media", sourceName: "生视频模型", displayName: "generate_video",
    async run(args) {
      const m = mediaForTool("video", args);
      if (!m) return { ok: false, error: missingMedia("video"), missingModel: "video" };
      const label = mediaModelLabel(m);
      activity.setToolModel(label);
      sendEvent("media_progress", { kind: "video", status: "submitting", progress: 0, message: "正在提交视频生成任务…", modelId: m.id, modelName: label });
      const file = await generateVideo({
        prompt: args?.prompt, seconds: args?.seconds, model: m, meta: { conversationId, botId: bot.id }, signal,
        onProgress: (pr) => sendEvent("media_progress", { ...pr, kind: "video", modelId: m.id, modelName: label, file: undefined })
      });
      const media = [{ ...mediaAttachment(file), modelId: m.id, modelName: label }];
      generatedMedia.push(...media);
      sendEvent("media_ready", { kind: "video", media });
      sendEvent("media_progress", { kind: "video", status: "done", progress: 100, message: "视频已生成", modelId: m.id, modelName: label });
      return { ok: true, model: label, files: media.map((x) => ({ fileId: x.fileId, name: x.name, url: x.url })), note: "视频已生成并展示给用户" };
    }
  });

  if (canGlobalMemory || canProjectMemory) toolRegistry.set("save_memory", {
    kind: "memory",
    sourceName: "长期记忆",
    displayName: "save_memory",
    async run(args) {
      const flags = memorySettings();
      let scope = args?.scope === "project" || args?.scope === "global" ? args.scope : "";
      if (!scope) scope = memoryProject && flags.projectMemoryEnabled ? "project" : "global";
      if (scope === "project" && !memoryProject) scope = "global";
      if (bot.useLongTermMemory === false) return { saved: false, error: "这个智能体已关闭长期记忆" };
      if (scope === "global" && !flags.globalMemoryEnabled) return { saved: false, error: "全局记忆已关闭，未保存" };
      if (scope === "project" && !flags.projectMemoryEnabled) return { saved: false, error: "项目记忆已关闭，未保存" };
      const item = addMemory(bot.id, args?.content, "model", { scope, projectId: memoryProject?.id });
      return { saved: true, id: item.id, scope: item.scope, content: item.content };
    }
  });

  let systemPrompt = (bot.systemPrompt || "") + buildSkillsPrompt(enabledSkills) + memoryPrompt(bot.id, conv.projectId || null, bot);
  systemPrompt += "\n\n你可以使用本机工具 run_command、read_file、write_file、list_dir。当前权限模式：" + agentCtx.mode + "。";
  if (bot.browserEnabled === true) {
    systemPrompt += "\n你可以使用本地浏览器工具：browser_open 打开网页，browser_get_text 读取页面文字，browser_click 点击元素，browser_type 输入文字，browser_screenshot 截图（截图会自动显示在对话中），browser_close 关闭浏览器。需要查看网页时请使用这些工具，不要编造网页内容。";
  }
  const project = conv.projectId ? getProjects().find((p) => p.id === conv.projectId) : null;
  systemPrompt += "\n" + environmentPrompt(environment, agentCtx.workspace || process.cwd(), project?.folderPath || "");
  systemPrompt += officePrompt(officeTools) + (officeTools.length ? "\n可用办公工具：" + officeTools.join("、") + "。" : "");
  if (project) {
    systemPrompt += "\n当前项目：" + project.name + "\n项目文件夹：" + project.folderPath;
    if (project.description) systemPrompt += "\n项目说明：" + project.description;
  }
  if (agentCtx.workspace) {
    systemPrompt += "\n当前会话工作区：" + agentCtx.workspace + "\n工作区文件：\n" + listTree(agentCtx.workspace);
  }
  if (hasImageModel || hasVideoModel) {
    systemPrompt += "\n\n你可以使用" + [hasImageModel ? " generate_image 生成图片" : "", hasVideoModel ? " generate_video 生成视频" : ""].filter(Boolean).join("、") + "。生成结果会自动展示给用户，回复中简要说明即可，不要编造链接。";
  }
  if (!hasImageModel) {
    systemPrompt += "\n\n当前没有配置生图模型。如果用户要求生成图片，请明确告诉用户：" + missingMedia("image") + "不要声称已经生成图片。";
  }
  if (codingAgentNames.length) {
    systemPrompt += codingAgentsPrompt(codingAgentNames);
  }
  if (planMode) {
    systemPrompt += "\n\n【计划模式已开启】你当前只能使用只读工具（读取文件、列出目录、搜索、查看网页等），不能修改文件、不能执行命令。请先调研现状，然后给出清晰、分步骤的可执行计划（包含目标、涉及文件、步骤清单和潜在风险），等待用户点击「执行计划」后再实际改动。";
  } else if (!ephemeralWorkerPrompt) {
    systemPrompt += "\n执行多步骤复杂任务时，可调用 update_todos 实时维护任务清单让用户看到进展。";
  }
  if (group) {
    const participants = bots.filter((b) => (conv.participantBotIds || []).includes(b.id)).map((b) => b.name);
    systemPrompt += "\n\n你正在参与蜂巢协作。当前你的身份是「" + bot.name + "」，其他成员：" + participants.filter((n) => n !== bot.name).join("、") + "。请以自己的身份回答，可以参考其他智能体之前的发言。";
  }
  if (extraSystemPrompt) {
    systemPrompt += "\n" + extraSystemPrompt;
  }

  const slashCommands = await resolveSlashCommands(bot, userText);
  if (conv.isPetBuilder) {
    const petSkill = getSkill("pet-builder");
    systemPrompt += "\n\n当前对话用于创建桌宠。请严格按照 pet-builder 技能执行，依次调用 analyse_character、generate_pet_strip、process_pet、save_pet。\n" + (petSkill?.instructions || "");
  }
  if (slashCommands.prompt) systemPrompt += "\n" + slashCommands.prompt;
  const pendingSlashTools = slashCommands.tools.filter((name) => toolRegistry.has(name));

  // Working message history for the multi-step tool loop
  const workingMessages = await Promise.all(conv.messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map(async (m) => {
      if (group && m.role === "assistant" && m.botId !== bot.id) {
        return { role: "user", content: "[" + (m.botName || "其他智能体") + " 的发言] " + m.content };
      }

      let content = m.content || "";
      if (m.role === "user" && Array.isArray(m.attachments) && m.attachments.length) {
        for (const a of m.attachments) {
          const r = a.fileId ? getFile(a.fileId) : null;
          const buf = r ? readFileBuffer(a.fileId) : null;
          if (!buf) { content += "\n\n[附件 " + a.name + " 已被删除]"; continue; }
          const ex = await extractText(buf.buffer, r.mimeType, r.name);
          content += "\n\n<attachment name=\"" + a.name + "\">\n" + (ex.text || "（无法提取文本：" + (a.extractNote || "不支持的类型") + "）") + "\n</attachment>";
        }
      }
      let imgs = m.images;
      if (!model.capabilities?.vision && m.images?.length) {
        content += "\n[此消息包含 " + m.images.length + " 张图片，当前模型无法查看]";
        imgs = undefined;
      }
      const item = { role: m.role, content, images: imgs };
      if (m.role === "assistant" && typeof m.reasoningContent === "string") item.reasoningContent = m.reasoningContent;
      return item;
    }));

  if (ephemeralWorkerPrompt) {
    workingMessages.push({ role: "user", content: ephemeralWorkerPrompt });
  } else if (group) {
    const lastUser = [...conv.messages].reverse().find((m) => m.role === "user");
    workingMessages.push({
      role: "user",
      content: "轮到你（" + bot.name + "）发言了。请直接回应上面最新的用户消息" + (lastUser ? "：「" + String(lastUser.content || "").slice(0, 500) + "」" : "") + "。以你自己的身份回答，可以参考其他智能体的发言，但不要复述或扮演其他智能体，也不要把其他智能体的发言当成用户的问题。需要完成工作时，请使用你可用的工具实际执行。"
    });
  }

  const defaultSteps = Math.max(1, Math.min(200, Number(settings.defaultMaxSteps) || 50));
  const rawSteps = maxStepsOverride != null ? Number(maxStepsOverride) : (Number(bot.maxSteps) || defaultSteps);
  const maxSteps = conv.isPetBuilder ? 20 : Math.min(Math.max(rawSteps, 1), 200);
  const allToolRecords = [];
  let finalText = "";

  let lastReasoning = "";
  let hitMaxSteps = true;
  for (let step = 0; step < maxSteps; step++) {
    if (signal?.aborted) throw Object.assign(new Error("已停止"), { name: "AbortError" });
    if (typeof consumeSteer === "function") {
      const steers = consumeSteer();
      for (const st of steers) {
        const steerText = String(st.content || "").trim();
        if (!steerText) continue;
        workingMessages.push({ role: "user", content: "【用户插话补充】" + steerText });
        sendEvent("steer_injected", { content: steerText });
      }
    }
    let stepText = "";
    let streamedReasoning = false;
    const started = Date.now();
    activity.status("正在思考");
    let usage = null;
    let result;
    try {
      result = await streamCompletion({
        model,
        systemPrompt,
        messages: workingMessages,
        tools,
        temperature: bot.temperature,
        forcedTool: pendingSlashTools[0] || null,
        reasoningEffort: conv.reasoningEffort || settings.reasoningEffort || "",
        signal,
        onUsage(u) { usage = u; },
        onReasoning(chunk) {
          streamedReasoning = true;
          activity.reasoning(chunk, started);
        },
        onDelta(chunk) {
          if (chunk) activity.endReasoning();
          if (chunk.trim()) activity.status("正在搞定");
          stepText += chunk;
          finalText += chunk;
          sendEvent("delta", { text: chunk });
        }
      });
    } catch (err) {
      if (usage || stepText) recordUsage(usage, true);
      addLog({
        type: "request", level: "error", modelId: model.id, modelName: model.displayName,
        botId: bot.id, botName: bot.name, conversationId,
        durationMs: Date.now() - started, message: "模型请求失败：" + (model.apiKey ? String(err.message).split(model.apiKey).join("***") : err.message)
      });
      if (err.name === "AbortError" || signal?.aborted) throw err;
      // Show the failure in the chat itself instead of only a toast.
      const errMsg = {
        activity: activity.finish(),
        id: uid("msg"), role: "assistant", botId: bot.id, botName: bot.name,
        content: (finalText.trim() ? finalText.trim() + "\n\n" : "") + "回复失败：" + (err.message || String(err)),
        toolCalls: allToolRecords, modelId: model.id, modelName: model.displayName, media: generatedMedia, mediaError: true,
        generatedFiles: fileTracker.list(),
        createdAt: new Date().toISOString()
      };
      const cs = getConversations();
      const ci = cs.findIndex((c) => c.id === conversationId);
      if (ci !== -1) { cs[ci].messages.push(errMsg); cs[ci].updatedAt = new Date().toISOString(); saveConversations(cs); }
      sendEvent("done", { message: errMsg });
      return errMsg;
    }
    if (typeof result.reasoningContent === "string") lastReasoning = result.reasoningContent;
    if (!streamedReasoning && result.reasoningContent) activity.reasoning(result.reasoningContent, started);
    activity.endReasoning();
    const requestedUsage = recordUsage(usage, false);
    addLog({
      type: "request", level: "info", modelId: model.id, modelName: model.displayName,
      botId: bot.id, botName: bot.name, conversationId,
      durationMs: Date.now() - started,
      message: "模型请求完成，" + requestedUsage.totalTokens + " tokens" + (requestedUsage.estimated ? "（估算）" : "")
    });

    function recordUsage(u, failed) {
      if (!u && failed && !stepText) return;
      const estimated = !u;
      const promptTokens = u ? u.promptTokens : estimateTokens({ system: systemPrompt, messages: workingMessages.map(({ images, ...m }) => m), tools });
      const completionTokens = u ? u.completionTokens : estimateTokens(stepText + JSON.stringify(result?.toolCalls || []));
      const item = {
        modelId: model.id, modelName: model.displayName, botId: bot.id, botName: bot.name,
        conversationId, promptTokens, completionTokens,
        totalTokens: u?.totalTokens ?? promptTokens + completionTokens,
        estimated, failed: Boolean(failed)
      };
      addUsage(item);
      return item;
    }

    const toolCalls = result.toolCalls || [];
    if (toolCalls.length === 0) {
      hitMaxSteps = false;
      break;
    }

    // Record assistant message with rawToolCalls in working history
    workingMessages.push({
      role: "assistant",
      content: stepText || "",
      reasoningContent: typeof result.reasoningContent === "string" ? result.reasoningContent : "",
      rawToolCalls: toolCalls.map((tc) => ({
        id: tc.id,
        type: "function",
        function: { name: tc.name, arguments: tc.argumentsRaw || "{}" }
      }))
    });

    // Execute each tool call
    const executeOneToolCall = async (tc) => {
      const pendingIndex = pendingSlashTools.indexOf(tc.name);
      if (pendingIndex !== -1) pendingSlashTools.splice(pendingIndex, 1);
      const reg = toolRegistry.get(tc.name);
      let parsedArgs = {};
      if (tc.arguments && typeof tc.arguments === "object") {
        parsedArgs = tc.arguments;
      } else {
        try { parsedArgs = tc.argumentsRaw ? JSON.parse(tc.argumentsRaw) : {}; } catch { parsedArgs = { _raw: tc.argumentsRaw }; }
      }
      const record = {
        id: tc.id,
        fullName: tc.name,
        name: reg?.displayName || tc.name,
        sourceName: reg?.sourceName || "未知工具",
        kind: reg?.kind || "unknown",
        arguments: parsedArgs,
        result: null,
        isError: false,
        durationMs: 0
      };
      activity.startTool(record);
      sendEvent("tool_call_start", record);
      const t0 = Date.now();
      try {
        if (!reg) throw new Error(`未注册的工具: ${tc.name}`);
        record.result = await reg.run(parsedArgs);
      } catch (err) {
        record.isError = true;
        record.result = { error: err.message || String(err) };
        if (tc.name === "generate_image" || tc.name === "generate_video") {
          sendEvent("media_progress", { kind: tc.name === "generate_video" ? "video" : "image", status: "failed", message: (tc.name === "generate_video" ? "视频生成失败：" : "图片生成失败：") + (err.message || String(err)) });
        }
      }
      record.durationMs = Date.now() - t0;
      if (reg?.kind === "mcp" && record.result?.isError) record.isError = true;
      allToolRecords.push(record);
      addLog({
        type: "tool", level: record.isError ? "error" : "info",
        botId: bot.id, botName: bot.name, conversationId,
        modelId: model.id, modelName: model.displayName,
        durationMs: record.durationMs,
        message: record.sourceName + " / " + record.name + (record.isError ? " 调用失败" : " 调用完成"),
        details: JSON.stringify({ arguments: record.arguments, result: record.result })?.slice(0, 4000)
      });
      const computerImage = record.result && typeof record.result === "object" ? record.result.__computerImage : null;
      if (record.result && typeof record.result === "object" && "__computerImage" in record.result) {
        const { __computerImage, ...publicResult } = record.result;
        record.result = publicResult;
      }
      activity.endTool(record);
      sendEvent("tool_call_result", record);
      return { tc, record, computerImage };
    };

    const outcomes = parallelTools && toolCalls.length > 1
      ? await Promise.all(toolCalls.map(executeOneToolCall))
      : await (async () => {
          const out = [];
          for (const tc of toolCalls) out.push(await executeOneToolCall(tc));
          return out;
        })();

    for (const { tc, record, computerImage } of outcomes) {
      workingMessages.push({
        role: "tool",
        toolCallId: tc.id,
        name: tc.name,
        content: typeof record.result === "string" ? record.result : JSON.stringify(record.result)
      });
      if (computerImage) {
        workingMessages.push({ role: "user", content: "这是刚刚截取的屏幕画面。", images: [computerImage] });
      }
    }

    if (stepText && !finalText.endsWith("\n")) {
      finalText += "\n\n";
      sendEvent("delta", { text: "\n\n" });
    }
  }

  if (!finalText.trim() && allToolRecords.length && hitMaxSteps) {
    finalText = "已达到本次工具调用的最大步数，请继续发送消息以完成任务。";
  }

  // Always make missing image/video configuration visible in the reply.
  for (const r of allToolRecords) {
    const missing = r.result && typeof r.result === "object" ? r.result.missingModel : null;
    if (missing) {
      const explanation = missingMedia(missing);
      if (!finalText.includes(explanation)) {
        finalText = (finalText.trim() ? finalText.trim() + "\n\n" : "") + explanation;
        sendEvent("delta", { text: "\n\n" + explanation });
      }
    }
  }
  // A model may describe the chat model in its final text; include the actual media model.
  const generatedLabels = [...new Set(generatedMedia.map((m) => m.modelName).filter(Boolean))];
  if (generatedLabels.length) {
    const suffix = generatedLabels.map((l) => "生成所用模型：" + l).join("；");
    if (!generatedLabels.every((l) => finalText.includes(l))) {
      const addition = (finalText.trim() ? "\n\n" : "") + suffix;
      finalText += addition;
      sendEvent("delta", { text: addition });
    }
  }

  // Never leave the user without a reply: if the model returned no text, explain what happened.
  if (!finalText.trim()) {
    const failedMedia = allToolRecords.filter((r) => r.isError && (r.fullName === "generate_image" || r.fullName === "generate_video"));
    if (generatedMedia.length) {
      finalText = "已生成" + (generatedMedia.some((m) => m.kind === "video") ? "视频" : "图片") + "，结果见上方。";
    } else if (failedMedia.length) {
      const r = failedMedia[failedMedia.length - 1];
      const msg = r.result && typeof r.result === "object" ? (r.result.error || JSON.stringify(r.result)) : String(r.result || "");
      finalText = (r.fullName === "generate_video" ? "视频生成失败：" : "图片生成失败：") + msg;
    } else if (allToolRecords.some((r) => r.isError)) {
      const r = [...allToolRecords].reverse().find((x) => x.isError);
      const msg = r.result && typeof r.result === "object" ? (r.result.error || JSON.stringify(r.result)) : String(r.result || "");
      finalText = "工具「" + r.name + "」调用失败：" + msg;
    } else {
      const wantsImage = /(生成|画|绘制|做|来|创作).{0,12}(图片|图像|图|照片|插画|海报)|(图片|图像|照片)生成/.test(String(userText || ""));
      const wantsVideo = /(生成|做|制作|来).{0,12}(视频|短片|动画)/.test(String(userText || ""));
      if (wantsImage && !hasImageModel) {
        finalText = "模型没有返回内容。你似乎想生成图片，但还没有可用的生图模型。请在 设置 → 模型 中添加生图模型，并在 默认生图模型 中选择它；也可以直接发送「/image 图片描述」。";
      } else if (wantsVideo && !hasVideoModel) {
        finalText = "模型没有返回内容。你似乎想生成视频，但还没有可用的生视频模型。请在 设置 → 模型 中添加生视频模型，并在 默认生视频模型 中选择它；也可以直接发送「/video 视频描述」。";
      } else if (wantsImage && hasImageModel) {
        finalText = "模型没有返回内容，也没有调用生图工具。可以直接发送「/image " + String(userText || "").trim() + "」来生成图片。";
      } else {
        finalText = "模型没有返回内容。请重试一次；如果仍然如此，请在 设置 → 模型 中检查当前对话使用的模型（模型：" + (model.displayName || model.modelName) + "）是否可用。";
      }
    }
    sendEvent("delta", { text: finalText });
  }

  const msgId = uid("msg");
  const committedCheckpoint = checkpoint ? checkpoint.commit(msgId) : null;
  const assistantMsg = {
    id: msgId,
    role: "assistant",
    botId: bot.id,
    botName: bot.name,
    content: finalText.trim(),
    toolCalls: allToolRecords,
    activity: activity.finish(),
    modelId: model.id,
    modelName: model.displayName,
    media: generatedMedia,
    generatedFiles: fileTracker.list(),
    ...(committedCheckpoint ? { checkpoint: committedCheckpoint } : {}),
    ...(planMode ? { isPlan: true } : {}),
    visionNote,
    ...(lastReasoning ? { reasoningContent: lastReasoning } : {}),
    createdAt: new Date().toISOString()
  };

  if (!skipPersistMessage) {
    const freshConvs = getConversations();
    const idx = freshConvs.findIndex((c) => c.id === conversationId);
    if (idx !== -1) {
      freshConvs[idx].messages.push(assistantMsg);
      freshConvs[idx].updatedAt = new Date().toISOString();
      saveConversations(freshConvs);
    }
  }

  sendEvent("done", { message: assistantMsg });
  return assistantMsg;
}


async function runMediaTurn({ conversations, bot, genMode, genPrompt, savedAttachments, signal, sendEvent, conversationId }) {
  const conv = conversations.find((c) => c.id === conversationId);
  const userMsg = {
    id: uid("msg"),
    role: "user",
    content: (genMode === "image" ? "/image " : "/video ") + genPrompt,
    images: savedAttachments.filter((a) => a.kind === "image").map((img) => ({ name: img.name, mimeType: img.mimeType, dataUrl: img.dataUrl, fileId: img.fileId, url: img.url })),
    attachments: savedAttachments.filter((a) => a.kind !== "image").map(({ dataUrl, ...a }) => a),
    createdAt: new Date().toISOString()
  };
  conv.messages.push(userMsg);
  conv.updatedAt = new Date().toISOString();
  if (conv.messages.filter((m) => m.role === "user").length === 1 && (!conv.title || conv.title === "新对话")) {
    conv.title = (genPrompt || "媒体生成").slice(0, 26);
  }
  saveConversations(conversations);
  sendEvent("user_message", { message: userMsg, title: conv.title });

  const mediaModel = resolveMediaModel(genMode, getBots().find((b) => b.id === bot.id) || bot);
  const mediaLabel = mediaModelLabel(mediaModel);
  let media = [];
  let content = "";
  let isError = false;
  const started = Date.now();
  const directActivity = createActivity(sendEvent);
  const directRecord = {
    id: uid("media"), name: genMode === "image" ? "generate_image" : "generate_video",
    fullName: genMode === "image" ? "generate_image" : "generate_video",
    source: "media", sourceName: genMode === "image" ? "生图模型" : "生视频模型",
    arguments: { prompt: genPrompt }, result: null, isError: false
  };
  directActivity.startTool(directRecord, genMode === "image" ? "正在生成图片" : "正在生成视频");
  if (mediaModel) directActivity.setToolModel(mediaLabel);
  try {
    if (!mediaModel) throw new Error(genMode === "image"
      ? "还没有配置可用的生图模型，因此无法生成图片。请在 设置 → 模型 中添加生图模型，并在 默认生图模型 或 Bot 设置中选择它。"
      : "还没有配置可用的生视频模型，因此无法生成视频。请在 设置 → 模型 中添加生视频模型，并在 默认生视频模型 中选择它。");
    if (!genPrompt) throw new Error(genMode === "image" ? "请在 /image 后面输入图片描述" : "请在 /video 后面输入视频描述");
    if (genMode === "image") {
      sendEvent("media_progress", { kind: "image", status: "running", progress: 10, message: "正在生成图片…", modelId: mediaModel.id, modelName: mediaLabel });
      const files = await generateImage({ prompt: genPrompt, model: mediaModel, meta: { conversationId, botId: bot.id }, signal });
      media = files.map((f) => ({ ...mediaAttachment(f), modelId: mediaModel.id, modelName: mediaLabel }));
      sendEvent("media_ready", { kind: "image", media });
      content = "已根据描述生成图片（模型：" + mediaLabel + "）。";
    } else {
      sendEvent("media_progress", { kind: "video", status: "submitting", progress: 0, message: "正在提交视频生成任务…", modelId: mediaModel.id, modelName: mediaLabel });
      const file = await generateVideo({
        prompt: genPrompt, model: mediaModel, meta: { conversationId, botId: bot.id }, signal,
        onProgress: (pr) => sendEvent("media_progress", { ...pr, kind: "video", modelId: mediaModel.id, modelName: mediaLabel, file: undefined })
      });
      media = [{ ...mediaAttachment(file), modelId: mediaModel.id, modelName: mediaLabel }];
      sendEvent("media_ready", { kind: "video", media });
      content = "已根据描述生成视频（模型：" + mediaLabel + "）。";
    }
  } catch (err) {
    if (err.name === "AbortError" || signal?.aborted) throw Object.assign(new Error("已停止"), { name: "AbortError" });
    isError = true;
    content = !mediaModel ? err.message : (genMode === "image" ? "图片生成失败：" : "视频生成失败：") + err.message;
    if (mediaModel) sendEvent("media_progress", { kind: genMode, status: "failed", message: content });
  }
  directRecord.isError = isError;
  directRecord.result = isError ? { error: content } : { ok: true, model: mediaLabel, files: media.map((m) => ({ fileId: m.fileId, name: m.name, url: m.url })) };
  directActivity.endTool(directRecord);
  addLog({
    type: "media", level: isError ? "error" : "info", botId: bot.id, botName: bot.name, conversationId,
    modelId: mediaModel?.id, modelName: mediaModel?.displayName, durationMs: Date.now() - started,
    message: (genMode === "image" ? "生图" : "生视频") + (isError ? "失败：" : "完成：") + (isError ? content : genPrompt.slice(0, 80))
  });
  const assistantMsg = {
    id: uid("msg"),
    role: "assistant",
    botId: bot.id,
    botName: bot.name,
    content,
    toolCalls: [],
    activity: directActivity.finish(),
    media,
    mediaError: isError,
    modelId: mediaModel?.id || null,
    modelName: mediaLabel || (genMode === "image" ? "生图" : "生视频"),
    createdAt: new Date().toISOString()
  };
  const fresh = getConversations();
  const idx = fresh.findIndex((c) => c.id === conversationId);
  if (idx !== -1) {
    fresh[idx].messages.push(assistantMsg);
    fresh[idx].updatedAt = new Date().toISOString();
    saveConversations(fresh);
  }
  sendEvent("done", { message: assistantMsg });
  return assistantMsg;
}
