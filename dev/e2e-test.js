import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const BASE = process.env.STUDIO_URL || "http://127.0.0.1:8795";
const MOCK = process.env.MOCK_URL || "http://127.0.0.1:8799";

async function api(p, opts = {}) {
  const res = await fetch(BASE + p, {
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    ...opts
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${p} -> ${res.status}: ${JSON.stringify(data)}`);
  return data;
}

async function sendSse(convId, body) {
  const res = await fetch(`${BASE}/api/conversations/${convId}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  assert.equal(res.status, 200);
  const raw = await res.text();
  const events = [];
  let curEv = "message";
  for (const line of raw.split("\n")) {
    if (line.startsWith("event:")) curEv = line.slice(6).trim();
    else if (line.startsWith("data:")) {
      events.push({ event: curEv, data: JSON.parse(line.slice(5).trim()) });
    }
  }
  return events;
}

async function main() {
  console.log("1. Checking health & bootstrap...");
  const health = await api("/api/health");
  assert.equal(health.ok, true);
  const boot = await api("/api/bootstrap");
  assert.ok(boot.plugins.length >= 2, "Expected at least 2 plugins");
  assert.ok(boot.skills.length >= 2, "Expected at least 2 skills");

  console.log("2. Adding Mock Vision Model...");
  const mockModel = await api("/api/models", {
    method: "POST",
    body: JSON.stringify({
      displayName: "本地模拟视觉模型 (Mock)",
      providerType: "openai",
      providerName: "Mock",
      baseUrl: `${MOCK}/v1`,
      apiKey: "mock-key-local",
      modelName: "mock-vision-1",
      capabilities: { text: true, vision: true, tools: true }
    })
  });

  console.log("3. Adding & connecting local stdio Test MCP Server...");
  const mcpSrv = await api("/api/mcp", {
    method: "POST",
    body: JSON.stringify({
      name: "本地测试 MCP",
      description: "内置测试 MCP 服务器 (echo_upper, text_stats)",
      transport: "stdio",
      command: process.execPath,
      args: [path.join(ROOT, "dev", "test-mcp-server.js")]
    })
  });
  const mcpConn = await api(`/api/mcp/${mcpSrv.id}/connect`, { method: "POST" });
  assert.equal(mcpConn.runtime.status, "connected", `MCP connect failed: ${mcpConn.runtime.error}`);
  assert.ok(mcpConn.runtime.tools.some((t) => t.name === "echo_upper"), "Expected echo_upper tool");
  console.log("   MCP connected! Tools:", mcpConn.runtime.tools.map((t) => t.name).join(", "));

  console.log("4. Creating E2E Bot with Skills + Plugins + MCP...");
  const bot = await api("/api/bots", {
    method: "POST",
    body: JSON.stringify({
      name: "全能演示助手",
      avatar: "🚀",
      description: "已启用技能、插件与 MCP 工具的演示智能体",
      systemPrompt: "你是全能演示智能体，请积极使用工具帮助用户。",
      defaultModelId: mockModel.id,
      enabledSkillIds: ["structured-writing", "ecommerce-listing"],
      enabledPluginIds: ["time-calc", "web-fetch"],
      enabledMcpIds: [mcpSrv.id]
    })
  });

  console.log("5. Testing Chat Folders & Conversation Move/Search...");
  const folder = await api("/api/folders", {
    method: "POST",
    body: JSON.stringify({ name: "测试验证目录", color: "#ec4899" })
  });
  const conv = await api("/api/conversations", {
    method: "POST",
    body: JSON.stringify({ title: "全功能联调演示", botId: bot.id, folderId: folder.id, modelId: mockModel.id })
  });

  console.log("6. Testing Streaming Chat + Plugin Tool Call (time-calc)...");
  const pluginEvents = await sendSse(conv.id, {
    content: "现在北京时间是几点？顺便帮我计算一下 (128.5 * 3 + 45) / 2"
  });
  const pluginDone = pluginEvents.find((e) => e.event === "done");
  assert.ok(pluginDone, "Expected done event");
  assert.ok(pluginDone.data.message.toolCalls.some((t) => t.name === "calculate" && t.result?.result === 215.25), "Expected calculate=215.25");
  assert.ok(pluginDone.data.message.toolCalls.some((t) => t.name === "get_current_time" && !t.isError), "Expected get_current_time");
  console.log("   Plugin tool calls verified! calculate -> 215.25");

  console.log("7. Testing Skill On-Demand Loading (load_skill)...");
  const skillEvents = await sendSse(conv.id, {
    content: "请加载 structured-writing 技能帮我整理写作规范"
  });
  const skillDone = skillEvents.find((e) => e.event === "done");
  assert.ok(skillDone.data.message.toolCalls.some((t) => t.name === "load_skill" && t.result?.name === "structured-writing"), "Expected load_skill result");
  console.log("   Skill load_skill verified!");

  console.log("8. Testing MCP Tool Call (echo_upper via stdio)...");
  const mcpPending = sendSse(conv.id, {
    content: "请调用 MCP 工具把文本转为大写"
  });
  let mcpFinished = false;
  mcpPending.then(() => { mcpFinished = true; }, () => { mcpFinished = true; });
  const approved = new Set();
  while (!mcpFinished) {
    const status = await api("/api/conversations/" + conv.id + "/turn-status");
    if (status.approval && !approved.has(status.approval.id)) {
      assert.equal(status.approval.kind, "mcp");
      approved.add(status.approval.id);
      await api("/api/approvals/" + status.approval.id, { method: "POST", body: JSON.stringify({ decision: "allow" }) });
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  const mcpEvents = await mcpPending;
  const mcpDone = mcpEvents.find((e) => e.event === "done");
  assert.ok(mcpDone.data.message.toolCalls.some((t) => (t.kind || t.source) === "mcp" && t.name === "echo_upper" && !t.isError), "Expected MCP echo_upper tool call");
  console.log("   MCP tool call verified!");

  console.log("9. Testing Vision Image Upload Formatting...");
  // Valid 1x1 PNG base64
  const tinyPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";
  const visionEvents = await sendSse(conv.id, {
    content: "请帮我看看这张产品图有什么特点？",
    images: [{ name: "sample.png", mimeType: "image/png", dataUrl: tinyPng }]
  });
  const visionDone = visionEvents.find((e) => e.event === "done");
  assert.ok(visionDone.data.message.content.includes("视觉模型已收到图片"), "Expected vision confirmation");
  const lastReq = await (await fetch(`${MOCK}/v1/last-request`)).json();
  const lastUserMsg = [...lastReq.messages].reverse().find((m) => m.role === "user");
  assert.ok(Array.isArray(lastUserMsg.content) && lastUserMsg.content.some((p) => p.type === "image_url" && p.image_url?.url === tinyPng), "Expected OpenAI image_url payload");
  console.log("   Vision image_url payload verified!");

  console.log("10. Testing Conversation Search...");
  const found = await api(`/api/conversations?q=${encodeURIComponent("215.25")}`);
  assert.ok(found.some((c) => c.id === conv.id), "Expected search to find conversation by message content");
  console.log("   Search verified!");

  console.log("\nALL E2E TESTS PASSED!");
}

main().catch((err) => {
  console.error("E2E TEST FAILED:", err);
  process.exit(1);
});
