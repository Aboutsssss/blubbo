import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const videoJobs = new Map();

function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function makePng(prompt) {
  const w = 320, h = 200;
  const seed = [...String(prompt || "image")].reduce((a, ch) => (a + ch.charCodeAt(0)) % 200, 20);
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const i = y * (w * 3 + 1) + 1 + x * 3;
      raw[i] = (seed + x) % 256;
      raw[i + 1] = (80 + y) % 256;
      raw[i + 2] = (180 + seed) % 256;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}
// Test strip: N chibi-like figures in a row on a solid magenta background.
function makeStripPng(prompt) {
  const m = String(prompt || "").match(/Exactly (\d+) frames/);
  const frames = Math.max(1, Math.min(8, m ? Number(m[1]) : 6));
  const fw = 160, h = 240, w = fw * frames;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  const put = (x, y, r, g, b) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = y * (w * 3 + 1) + 1 + x * 3;
    raw[i] = r; raw[i + 1] = g; raw[i + 2] = b;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) put(x, y, 255, 0, 255);
  for (let f = 0; f < frames; f++) {
    const cx = f * fw + fw / 2;
    const bob = [0, -4, -8, -4, 0, 3][f % 6];
    for (let y = 0; y < h; y++) {
      for (let x = f * fw; x < (f + 1) * fw; x++) {
        const dx = x - cx, dy = y - (95 + bob);
        if (dx * dx + dy * dy < 42 * 42) put(x, y, 40, 40, 48); // head
        if (Math.abs(dx) < 34 && y > 130 + bob && y < 195 + bob) put(x, y, 30, 30, 36); // body
        if ((Math.abs(dx - 14) < 7 || Math.abs(dx + 14) < 7) && y >= 195 + bob && y < 222) put(x, y, 235, 235, 235); // legs
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); } });
  });
}


const PORT = Number(process.env.MOCK_PORT || 8799);
const HOST = "127.0.0.1";
let lastRequest = null;

function sendSseChunks(res, chunks) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    "Connection": "keep-alive"
  });
  chunks = [...chunks];
  if (res.mockUsage) chunks.push({ id: "chatcmpl-mock", object: "chat.completion.chunk", choices: [], model: chunks[0]?.model, usage: res.mockUsage });
  let i = 0;
  const timer = setInterval(() => {
    if (i >= chunks.length) {
      res.write("data: [DONE]\n\n");
      res.end();
      clearInterval(timer);
      return;
    }
    res.write(`data: ${JSON.stringify(chunks[i])}\n\n`);
    i++;
  }, 15);
}

function makeTextChunks(model, text) {
  const parts = text.match(/.{1,12}/gs) || [text];
  const chunks = parts.map((p) => ({
    id: "chatcmpl-mock",
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta: { content: p }, finish_reason: null }]
  }));
  chunks.push({
    id: "chatcmpl-mock",
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta: {}, finish_reason: "stop" }]
  });
  return chunks;
}

function makeToolCallChunks(model, calls) {
  const chunks = [];
  calls.forEach((c, idx) => {
    const argStr = JSON.stringify(c.arguments || {});
    chunks.push({
      id: "chatcmpl-mock",
      object: "chat.completion.chunk",
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [{
        index: 0,
        delta: {
          tool_calls: [{
            index: idx,
            id: c.id || `call_mock_${idx}_${Date.now()}`,
            type: "function",
            function: { name: c.name, arguments: argStr.slice(0, Math.ceil(argStr.length / 2)) }
          }]
        },
        finish_reason: null
      }]
    });
    chunks.push({
      id: "chatcmpl-mock",
      object: "chat.completion.chunk",
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [{
        index: 0,
        delta: {
          tool_calls: [{
            index: idx,
            function: { arguments: argStr.slice(Math.ceil(argStr.length / 2)) }
          }]
        },
        finish_reason: null
      }]
    });
  });
  chunks.push({
    id: "chatcmpl-mock",
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }]
  });
  return chunks;
}

const server = http.createServer(async (req, res) => {

  if (req.method === "POST" && req.url === "/v1/images/generations") {
    const body = await readBody(req);
    const png = /Sprite animation strip|sprite strip/i.test(body.prompt || "") ? makeStripPng(body.prompt) : makePng(body.prompt);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ created: Math.floor(Date.now() / 1000), data: [{ b64_json: png.toString("base64"), revised_prompt: body.prompt || "" }] }));
    return;
  }

  if (req.method === "POST" && req.url === "/v1/videos") {
    const body = await readBody(req);
    const id = "video_" + Date.now().toString(36);
    videoJobs.set(id, { id, prompt: body.prompt || "", created: Date.now(), polls: 0 });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id, object: "video", status: "queued", progress: 0, model: body.model || "sora-mock" }));
    return;
  }

  const videoMatch = req.url.match(/^\/v1\/videos\/([^/]+)(\/content)?$/);
  if (req.method === "GET" && videoMatch) {
    const job = videoJobs.get(videoMatch[1]);
    if (!job) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: "video not found" })); return; }
    if (videoMatch[2]) {
      const file = path.join(__dirname, "fixtures", "sample.mp4");
      const buf = fs.readFileSync(file);
      res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": buf.length });
      res.end(buf);
      return;
    }
    job.polls += 1;
    const done = job.polls >= 3;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id: job.id, object: "video", status: done ? "completed" : "in_progress", progress: done ? 100 : job.polls * 30 }));
    return;
  }

  if (req.method === "GET" && req.url === "/v1/last-request") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(lastRequest || {}));
    return;
  }

  if (req.method === "POST" && req.url === "/v1/chat/completions") {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      try {
        const body = JSON.parse(raw);
        lastRequest = body;
        const promptTokens = Math.ceil(JSON.stringify(body.messages || []).length / 2);
        res.mockUsage = { prompt_tokens: promptTokens, completion_tokens: 24, total_tokens: promptTokens + 24 };
        const model = body.model || "mock-vision-1";
        const messages = body.messages || [];
        const tools = (body.tools || []).map((t) => t.function?.name).filter(Boolean);

        // Find last user message & any tool messages after it
        let lastUserIdx = -1;
        for (let i = messages.length - 1; i >= 0; i--) {
          if (messages[i].role === "user") { lastUserIdx = i; break; }
        }
        const lastUser = lastUserIdx >= 0 ? messages[lastUserIdx] : { content: "" };
        const toolResultsAfterUser = messages.slice(lastUserIdx + 1).filter((m) => m.role === "tool");

        // Extract text & images from last user message
        let userText = "";
        const imageUrls = [];
        if (typeof lastUser.content === "string") {
          userText = lastUser.content;
        } else if (Array.isArray(lastUser.content)) {
          for (const part of lastUser.content) {
            if (part.type === "text") userText += part.text + " ";
            if (part.type === "image_url" && part.image_url?.url) {
              imageUrls.push(part.image_url.url);
            }
          }
        }
        userText = userText.trim();

        // Pet builder flow: drive the pet tools step by step.
        if (tools.includes("analyse_character") && /桌宠|pet/i.test(userText + " " + String(messages.find((m) => m.role === "system")?.content || ""))) {
          const done = toolResultsAfterUser.map((t) => t.name);
          const lastResult = toolResultsAfterUser[toolResultsAfterUser.length - 1];
          if (lastResult && /没有配置生图模型/.test(String(lastResult.content || ""))) {
            sendSseChunks(res, makeTextChunks(model, "没有配置生图模型，无法生成桌宠动作。请到 设置 → 模型 添加一个生图模型后再试。"));
            return;
          }
          if (!done.includes("analyse_character")) {
            sendSseChunks(res, makeToolCallChunks(model, [{ name: "analyse_character", arguments: { description: userText || "测试桌宠", name: "测试桌宠" } }]));
            return;
          }
          if (!done.includes("generate_pet_strip")) {
            sendSseChunks(res, makeToolCallChunks(model, [{ name: "generate_pet_strip", arguments: { state: "all" } }]));
            return;
          }
          if (!done.includes("process_pet")) {
            sendSseChunks(res, makeToolCallChunks(model, [{ name: "process_pet", arguments: {} }]));
            return;
          }
          if (!done.includes("save_pet")) {
            sendSseChunks(res, makeToolCallChunks(model, [{ name: "save_pet", arguments: { name: "测试桌宠" } }]));
            return;
          }
          sendSseChunks(res, makeTextChunks(model, "桌宠已经做好了，可以点击「使用这个桌宠」。"));
          return;
        }

        // If we already received tool results, synthesize final answer
        if (toolResultsAfterUser.length > 0) {
          const summaryLines = toolResultsAfterUser.map((tr) => `- 工具 **${tr.name}** 返回：${tr.content}`);
          const reply = `已完成工具调用，结果汇总如下：\n\n${summaryLines.join("\n")}\n\n以上数据来自本地实时工具执行。`;
          sendSseChunks(res, makeTextChunks(model, reply));
          return;
        }

        if (userText.includes("外观测试") && tools.includes("set_appearance")) {
          if (toolResultsAfterUser.length > 0) {
            sendSseChunks(res, makeTextChunks(model, "外观已处理：" + String(toolResultsAfterUser[toolResultsAfterUser.length - 1].content || "").slice(0, 300)));
            return;
          }
          if (userText.includes("创建皮肤")) {
            sendSseChunks(res, makeToolCallChunks(model, [{ name: "create_skin", arguments: { skin: { name: "海洋", description: "测试皮肤", light: { accent: "#0e7490", background: "#f0f9fb", text: "#12303a" } }, apply: true } }]));
          } else {
            sendSseChunks(res, makeToolCallChunks(model, [{ name: "set_appearance", arguments: { skin: "classic", mode: "dark" } }]));
          }
          return;
        }

        if (userText.includes("截屏测试") && tools.includes("computer_screenshot")) {
          sendSseChunks(res, makeToolCallChunks(model, [
            { name: "computer_screenshot", arguments: {} }
          ]));
          return;
        }
        if (userText.includes("移动鼠标测试") && tools.includes("computer_mouse_move")) {
          sendSseChunks(res, makeToolCallChunks(model, [
            { name: "computer_mouse_move", arguments: { x: 420, y: 320 } }
          ]));
          return;
        }

        if (userText.startsWith("记住：") && tools.includes("save_memory")) {
          sendSseChunks(res, makeToolCallChunks(model, [
            { name: "save_memory", arguments: { content: userText.slice(3).trim() } }
          ]));
          return;
        }

        if (userText.startsWith("群聊讨论") || (userText.startsWith("[") && messages.some((m) => m.role === "user" && typeof m.content === "string" && m.content.startsWith("群聊讨论")))) {
          const sys = String(messages.find((m) => m.role === "system")?.content || "");
          const identity = sys.match(/当前你的身份是「([^」]+)」/)?.[1] || "智能体";
          const seen = messages.filter((m) => m.role === "user" && typeof m.content === "string" && m.content.startsWith("[")).length;
          sendSseChunks(res, makeTextChunks(model, "我是" + identity + "，已参考 " + seen + " 条其他智能体的发言。我的建议是优先突出产品的核心卖点，再搭配清晰的使用场景。"));
          return;
        }


        if (/画|生成图片|生图|draw|generate image/i.test(userText) && tools.includes("generate_image")) {
          sendSseChunks(res, makeToolCallChunks(model, [
            { name: "generate_image", arguments: { prompt: userText } }
          ]));
          return;
        }
        if (/生成视频|生视频|generate video/i.test(userText) && tools.includes("generate_video")) {
          sendSseChunks(res, makeToolCallChunks(model, [
            { name: "generate_video", arguments: { prompt: userText } }
          ]));
          return;
        }

        if (/运行命令|执行命令/.test(userText) && tools.includes("run_command")) {
          const cmd = userText.replace(/^.*?(运行命令|执行命令)[:：]?\s*/, "").trim() || "echo hello-blubbo";
          sendSseChunks(res, makeToolCallChunks(model, [
            { name: "run_command", arguments: { command: cmd } }
          ]));
          return;
        }

        // 1. Vision test
        if (imageUrls.length > 0) {
          const firstUrl = imageUrls[0];
          const mimeMatch = firstUrl.match(/^data:([^;]+);base64,/);
          const mime = mimeMatch ? mimeMatch[1] : "unknown";
          const reply = `【视觉模型已收到图片】共收到 ${imageUrls.length} 张图片（MIME: \`${mime}\`，Base64 长度: ${firstUrl.length} 字符）。针对你的提问「${userText || "请分析图片"}」，图像数据格式符合 OpenAI Vision 标准。`;
          sendSseChunks(res, makeTextChunks(model, reply));
          return;
        }

        // 2. MCP tool call trigger
        const mcpEchoTool = tools.find((n) => n.startsWith("mcp__") && n.includes("echo_upper"));
        if ((/mcp|大写/i.test(userText)) && mcpEchoTool) {
          sendSseChunks(res, makeToolCallChunks(model, [
            { name: mcpEchoTool, arguments: { text: "hello agent studio mcp" } }
          ]));
          return;
        }

        // 3. Skill load_skill trigger
        if ((/技能|skill|structured-writing/i.test(userText)) && tools.includes("load_skill")) {
          sendSseChunks(res, makeToolCallChunks(model, [
            { name: "load_skill", arguments: { name: "structured-writing" } }
          ]));
          return;
        }

        // 4. Plugin tool call trigger (time-calc)
        const calcTool = tools.find((n) => n === "plugin__time-calc__calculate");
        const timeTool = tools.find((n) => n === "plugin__time-calc__get_current_time");
        if ((/计算|算一下|时间|几点/.test(userText)) && (calcTool || timeTool)) {
          const calls = [];
          if (timeTool && /时间|几点/.test(userText)) {
            calls.push({ name: timeTool, arguments: { timezone: "Asia/Shanghai" } });
          }
          if (calcTool && /计算|算一下|\d/.test(userText)) {
            calls.push({ name: calcTool, arguments: { expression: "(128.5 * 3 + 45) / 2" } });
          }
          if (calls.length === 0 && calcTool) {
            calls.push({ name: calcTool, arguments: { expression: "21 * 2" } });
          }
          sendSseChunks(res, makeToolCallChunks(model, calls));
          return;
        }

        // 5. Default streaming reply
        const reply = `你好！我是本地模拟测试模型（\`${model}\`）。已收到你的消息：「${userText}」。当前可用工具数量：${tools.length} 个。`;
        sendSseChunks(res, makeTextChunks(model, reply));
      } catch (err) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  res.writeHead(404);
  res.end("Not Found");
});

server.listen(PORT, HOST, () => {
  console.log(`[Mock OpenAI] Listening on http://${HOST}:${PORT}/v1`);
});
