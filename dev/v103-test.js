import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import pw from "playwright-core";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PORT = 18921;
const MOCK_PORT = 18922;
const BASE = "http://127.0.0.1:" + PORT;
const SHOT_DIR = "/workspace/blubbo-dist/screenshots-1.0.3";
fs.mkdirSync(SHOT_DIR, { recursive: true });

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-v103-data-"));
const TMP_WS = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-v103-ws-"));
fs.writeFileSync(path.join(TMP_WS, "notes.md"), "# 项目笔记\n初始内容：Alpha\n", "utf8");
fs.writeFileSync(path.join(TMP_WS, "config.json"), JSON.stringify({ env: "dev", version: 1 }, null, 2), "utf8");

const cachedAgents = "/workspace/blubbo-win/coding-agents-test";
if (fs.existsSync(cachedAgents)) {
  fs.symlinkSync(cachedAgents, path.join(TMP_DATA, "coding-agents"));
}

function sendSseDelta(res, { content = "", toolCalls = null }) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  const id = "chatcmpl-" + Date.now();
  if (content) {
    res.write("data: " + JSON.stringify({ id, object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] }) + "\n\n");
  }
  if (toolCalls && toolCalls.length) {
    res.write("data: " + JSON.stringify({ id, object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", tool_calls: toolCalls.map((tc, i) => ({ index: i, id: tc.id || ("call_" + i + "_" + Date.now()), type: "function", function: { name: tc.name, arguments: JSON.stringify(tc.arguments || {}) } })) }, finish_reason: "tool_calls" }] }) + "\n\n");
  } else {
    res.write("data: " + JSON.stringify({ id, object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }) + "\n\n");
  }
  res.write("data: [DONE]\n\n");
  res.end();
}

const mockServer = http.createServer(async (req, res) => {
  console.error("[MOCK]", req.method, req.url);
  let body = "";
  for await (const ch of req) body += ch;
  const parsed = body ? JSON.parse(body) : {};
  const msgs = parsed.messages || [];
  const last = msgs[msgs.length - 1] || {};
  const lastText = typeof last.content === "string" ? last.content : JSON.stringify(last.content || "");
  const userMsgs = msgs.filter((m) => m.role === "user").map((m) => typeof m.content === "string" ? m.content : "");
  const allUserText = userMsgs.join("\n");
  const lastUserText = [...userMsgs].reverse().find((s) => !s.includes("用户插话补充")) || "";
  const sysText = msgs.find((m) => m.role === "system")?.content || "";
  const toolNames = (parsed.tools || []).map((t) => t.function?.name || t.name);

  if (!parsed.stream) {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ id: "chatcmpl-sync", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: "MOCK_CLI_OK: 已完成编码检查" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } }));
  }

  if (sysText.includes("计划模式已开启")) {
    assert(!toolNames.includes("write_file"), "Plan mode must NOT expose write_file");
    assert(!toolNames.includes("run_command"), "Plan mode must NOT expose run_command");
    return sendSseDelta(res, { content: "## 执行计划\n1. 检查 notes.md\n2. 更新项目版本与说明\n3. 校验输出结果" });
  }

  if (lastUserText.includes("TEST_FILE_EDIT_AND_TODOS")) {
    const hasToolResults = msgs.some((m) => m.role === "tool");
    if (!hasToolResults) {
      return sendSseDelta(res, {
        content: "我先更新待办清单并修改 notes.md。",
        toolCalls: [
          { name: "update_todos", arguments: { todos: [{ id: "t1", content: "更新 notes.md 内容", status: "in_progress" }, { id: "t2", content: "创建 summary.txt 报告", status: "pending" }] } },
          { name: "write_file", arguments: { path: "notes.md", content: "# 项目笔记\n初始内容：Alpha\n新增内容：Beta (1.0.3)\n" } },
          { name: "write_file", arguments: { path: "summary.txt", content: "Blubbo 1.0.3 自动生成摘要\n" } }
        ]
      });
    }
    const doneTodos = msgs.some((m) => m.role === "tool" && m.name === "update_todos" && String(m.content).includes("completed"));
    if (!doneTodos) {
      return sendSseDelta(res, {
        toolCalls: [{ name: "update_todos", arguments: { todos: [{ id: "t1", content: "更新 notes.md 内容", status: "completed" }, { id: "t2", content: "创建 summary.txt 报告", status: "completed" }] } }]
      });
    }
    return sendSseDelta(res, { content: "已完成 notes.md 修改与 summary.txt 创建，所有待办均已完成。" });
  }

  if (lastUserText.includes("TEST_MENTION_CHECK")) {
    const sawAlpha = allUserText.includes("初始内容：Alpha");
    return sendSseDelta(res, { content: sawAlpha ? "MENTION_OK: 已读取到 notes.md 中的 Alpha 内容。" : "MENTION_MISSING" });
  }

  if (lastUserText.includes("TEST_SLOW_TURN")) {
    const turnStart = msgs.map((m) => typeof m.content === "string" && m.content.includes("TEST_SLOW_TURN")).lastIndexOf(true);
    const turnMsgs = turnStart >= 0 ? msgs.slice(turnStart) : msgs;
    const hasTool = turnMsgs.some((m) => m.role === "tool");
    if (!hasTool) {
      await new Promise((r) => setTimeout(r, 900));
      return sendSseDelta(res, { content: "正在执行耗时检查…", toolCalls: [{ name: "list_dir", arguments: { path: "." } }] });
    }
    const sawSteer = allUserText.includes("用户插话补充");
    return sendSseDelta(res, { content: "SLOW_TURN_DONE" + (sawSteer ? " | SAW_STEER" : "") });
  }

  if (lastUserText.includes("TEST_BG_COMMAND")) {
    const bgStart = msgs.map((m) => typeof m.content === "string" && m.content.includes("TEST_BG_COMMAND")).lastIndexOf(true);
    const bgMsgs = bgStart >= 0 ? msgs.slice(bgStart) : msgs;
    const hasBgStart = bgMsgs.some((m) => m.role === "tool" && m.name === "run_command");
    const hasStatus = bgMsgs.some((m) => m.role === "tool" && m.name === "command_status");
    if (!hasBgStart) {
      return sendSseDelta(res, { toolCalls: [{ name: "run_command", arguments: { command: "echo BG_HELLO && sleep 0.3 && echo BG_DONE", background: true } }] });
    }
    if (!hasStatus) {
      const startMsg = bgMsgs.find((m) => m.role === "tool" && m.name === "run_command");
      const parsedRes = JSON.parse(startMsg.content || "{}");
      if (parsedRes.denied) return sendSseDelta(res, { content: "CMD_DENIED_OK" });
      await new Promise((r) => setTimeout(r, 450));
      return sendSseDelta(res, { toolCalls: [{ name: "command_status", arguments: { jobId: parsedRes.jobId } }] });
    }
    return sendSseDelta(res, { content: "BG_COMMAND_VERIFIED" });
  }

  if (toolNames.includes("assign_task")) {
    const hasAssign = msgs.some((m) => m.role === "tool" && m.name === "assign_task");
    if (!hasAssign) {
      const w1 = "市场分析工蜂";
      const w2 = "内容运营工蜂";
      return sendSseDelta(res, {
        content: "【母体规划】我将任务拆分为 2 个并行子任务分别派发给工蜂执行。",
        toolCalls: [
          { name: "assign_task", arguments: { bot: w1, task: "分析市场竞品与定价策略", context: "面向美国宠物用品市场" } },
          { name: "assign_task", arguments: { bot: w2, task: "拟定首月发布与内容推广计划", context: "配合社媒短视频节奏" } }
        ]
      });
    }
    return sendSseDelta(res, { content: "### 蜂巢最终汇总方案\n已整合两位工蜂的并行输出：\n1. 市场定位聚焦高价值功能型宠物用品；\n2. 发布节奏分四周推进并持续复盘转化。" });
  }

  if (lastUserText.includes("给你分配了以下子任务")) {
    await new Promise((r) => setTimeout(r, 250));
    return sendSseDelta(res, { content: "工蜂已完成子任务分析：" + allUserText.slice(0, 60).replace(/\n/g, " ") });
  }

  return sendSseDelta(res, { content: "收到：" + lastText.slice(0, 80) });
});

await new Promise((resolve) => mockServer.listen(MOCK_PORT, "127.0.0.1", resolve));

const srv = spawn(process.execPath, [path.join(ROOT, "server/index.js")], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", BLUBBO_DATA_DIR: TMP_DATA },
  stdio: ["ignore", "pipe", "pipe"]
});
let srvLogs = "";
srv.stdout.on("data", (d) => { srvLogs += d; });
srv.stderr.on("data", (d) => { srvLogs += d; process.stderr.write("[SRV] " + d); });

async function api(p, method = "GET", body) {
  const res = await fetch(BASE + "/api" + p, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(method + " " + p + " -> " + res.status + ": " + (data.error || JSON.stringify(data)));
  return data;
}

for (let i = 0; i < 60; i++) {
  try {
    const h = await api("/health");
    if (h.ok) { assert.equal(h.version, "1.0.5"); break; }
  } catch {}
  await new Promise((r) => setTimeout(r, 250));
}

async function consumeSse(url, body, onEvent) {
  const res = await fetch(BASE + url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  assert.equal(res.status, 200, "SSE status " + res.status);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "", ev = "message";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, idx).replace(/\r$/, "");
      buf = buf.slice(idx + 1);
      if (line.startsWith("event:")) ev = line.slice(6).trim();
      else if (line.startsWith("data:")) {
        const raw = line.slice(5).trim();
        if (raw) { const p = JSON.parse(raw); if (ev === "error") console.error("[SSE ERROR]", p); onEvent(ev, p); }
      } else if (line === "") ev = "message";
    }
  }
}

try {
  const model = await api("/models", "POST", {
    displayName: "Mock DeepSeek",
    providerType: "openai",
    providerName: "DeepSeek",
    baseUrl: "http://127.0.0.1:" + MOCK_PORT + "/v1",
    apiKey: "sk-mock-103",
    modelName: "deepseek-chat",
    capabilities: { text: true, vision: true, tools: true }
  });
  const boot = await api("/bootstrap");
  const bot1 = boot.bots[0];
  await api("/bots/" + bot1.id, "PUT", { ...bot1, defaultModelId: model.id, maxSteps: 50 });
  const bot2 = await api("/bots", "POST", { name: "市场分析工蜂", defaultModelId: model.id, systemPrompt: "你是市场分析专家", maxSteps: 30 });
  const bot3 = await api("/bots", "POST", { name: "内容运营工蜂", defaultModelId: model.id, systemPrompt: "你是社媒内容专家", maxSteps: 30 });

  console.error("step: create project");
  const proj = await api("/projects", "POST", { name: "1.0.3测试项目", folderPath: TMP_WS });
  const conv = await api("/conversations", "POST", { title: "1.0.3 功能测试", botId: bot1.id, modelId: model.id, projectId: proj.id, permissionMode: "full" });

  // 1. @-mention API + context injection
  console.error("step: mentions search");
  const mSearch = await api("/mentions/files?conversationId=" + conv.id + "&q=not");
  assert(mSearch.items.some((x) => x.name === "notes.md"), "Should find notes.md via @ mention");
  const notesMention = mSearch.items.find((x) => x.name === "notes.md");
  let mentionReply = "";
  console.error("step: send mention msg");
  await consumeSse("/api/conversations/" + conv.id + "/messages", { content: "TEST_MENTION_CHECK 请总结这个文件", mentions: [notesMention] }, (ev, d) => { if (ev === "done") mentionReply = d.message?.content || ""; });
  assert(mentionReply.includes("MENTION_OK"), "Mention content should be injected: " + mentionReply);
  console.error("[PASS] 1. @-mention file picker & context injection");

  // 2. Plan mode (read-only)
  let planMsg = null;
  await consumeSse("/api/conversations/" + conv.id + "/messages", { content: "请先给我一个修改方案", planMode: true }, (ev, d) => { if (ev === "done") planMsg = d.message; });
  assert.equal(planMsg?.isPlan, true, "Plan mode message should have isPlan: true");
  console.error("[PASS] 2. Plan mode read-only & plan card");

  // 3. File edit + Todo list + Diff
  let editMsg = null;
  let sawTodos = false;
  await consumeSse("/api/conversations/" + conv.id + "/messages", { content: "TEST_FILE_EDIT_AND_TODOS" }, (ev, d) => {
    if (ev === "todos_updated" && d.todos?.length === 2) sawTodos = true;
    if (ev === "done") editMsg = d.message;
  });
  assert(sawTodos, "Should receive todos_updated events");
  assert(editMsg?.checkpoint?.fileCount === 2, "Checkpoint should record 2 changed files");
  const diffRes = await api("/conversations/" + conv.id + "/checkpoints/" + editMsg.checkpoint.id + "/diff");
  assert(diffRes.files.some((d) => d.relPath === "notes.md" && d.change === "modified" && d.diff.added >= 1), "Diff should show notes.md modified");
  assert(diffRes.files.some((d) => d.relPath === "summary.txt" && d.change === "created"), "Diff should show summary.txt created");
  console.error("[PASS] 3. File checkpoints, unified diff & live todos");

  // 4. Server-side turn persistence (disconnect + steer + reconnect) + notifications
  const pollBefore = await api("/notifications/poll?since=0");
  const abortSlow = new AbortController();
  const slowFetch = fetch(BASE + "/api/conversations/" + conv.id + "/messages", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: "TEST_SLOW_TURN" }), signal: abortSlow.signal
  }).catch(() => {});
  await new Promise((r) => setTimeout(r, 250));
  const statusMid = await api("/conversations/" + conv.id + "/turn-status");
  assert.equal(statusMid.running, true, "Turn should be running server-side");
  await api("/conversations/" + conv.id + "/queue", "POST", { content: "请顺便检查 config.json", mode: "steer" });
  abortSlow.abort();
  await slowFetch;
  const reconnectRes = await fetch(BASE + "/api/conversations/" + conv.id + "/stream");
  let reconnectedText = "";
  for await (const chunk of reconnectRes.body) reconnectedText += new TextDecoder().decode(chunk);
  assert(reconnectedText.includes("SLOW_TURN_DONE"), "Reconnected stream should receive final output");
  assert(reconnectedText.includes("SAW_STEER"), "Turn should have received steer message");
  const pollAfter = await api("/notifications/poll?since=" + pollBefore.cursor);
  assert(pollAfter.items.length >= 1, "Notification should be emitted on turn completion");
  console.error("[PASS] 4. Server-side turn reconnect, steer & notifications");

  // 5. Background command
  let bgReply = "";
  await consumeSse("/api/conversations/" + conv.id + "/messages", { content: "TEST_BG_COMMAND" }, (ev, d) => { if (ev === "done") bgReply = d.message?.content || ""; });
  assert(bgReply.includes("BG_COMMAND_VERIFIED"), "Background command should start and poll status");
  console.error("[PASS] 5. Background run_command + command_status");

  // 6. Granular approvals (deny policy)
  await api("/settings", "PUT", { toolPolicies: { read: "auto", write: "auto", command: "deny", browser: "ask", computer: "ask", mcp: "ask", send: "ask" } });
  const convAsk = await api("/conversations", "POST", { title: "审批测试", botId: bot1.id, modelId: model.id, projectId: proj.id, permissionMode: "auto" });
  let deniedCmd = false;
  await consumeSse("/api/conversations/" + convAsk.id + "/messages", { content: "TEST_BG_COMMAND" }, (ev, d) => {
    if (ev === "tool_call_result" && d.name === "run_command" && d.result?.denied) deniedCmd = true;
  });
  assert(deniedCmd, "Command category policy=deny should block run_command");
  await api("/settings", "PUT", { toolPolicies: { read: "auto", write: "auto", command: "ask", browser: "ask", computer: "ask", mcp: "ask", send: "ask" } });
  console.error("[PASS] 6. Granular 7-category approval policies");

  // 7. Coding Agents detection + config
  const caList = await api("/coding-agents");
  assert.equal(caList.agents.length, 2, "Should list Codex and Pi");
  const piAgent = caList.agents.find((a) => a.id === "pi");
  const codexAgent = caList.agents.find((a) => a.id === "codex");
  console.error("Coding agents detected:", { codex: codexAgent?.installed && codexAgent?.version, pi: piAgent?.installed && piAgent?.version });
  assert(piAgent?.installed && codexAgent?.installed, "Both Codex and Pi should be detected");
  await api("/coding-agents/pi", "PUT", { enabled: true, authMode: "blubbo_model", modelId: model.id, sandbox: "read-only" });
  console.error("[PASS] 7. Coding Agents (Codex + Pi) detection & config");

  // 8. Hive (蜂巢) Queen + parallel workers + live board
  const hive = await api("/groups", "POST", {
    title: "宠物品牌增长蜂巢",
    participantBotIds: [bot1.id, bot2.id, bot3.id],
    queenBotId: bot1.id,
    hiveMode: "hive",
    maxParallel: 3,
    maxRounds: 6,
    shareWorkerResults: true
  });
  let boardEvents = 0;
  let finalHiveMsg = null;
  await consumeSse("/api/groups/" + hive.id + "/messages", { content: "请并行完成美国宠物用品新品上市的市场分析与推广计划" }, (ev, d) => {
    if (ev === "hive_board") boardEvents++;
    if (ev === "bot_message" && d.message?.isQueen) finalHiveMsg = d.message;
  });
  assert(boardEvents >= 2, "Should emit live hive_board events");
  assert.equal(finalHiveMsg?.hiveTasks?.length, 2, "Queen should have dispatched 2 parallel worker subtasks");
  assert(finalHiveMsg.hiveTasks.every((t) => t.status === "done"), "All worker subtasks should complete");
  console.error("[PASS] 8. Hive (蜂巢) Queen + parallel workers + live board");

  // Playwright UI verification & Screenshots
  const browser = await pw.chromium.launch({ headless: true, executablePath: fs.existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1366, height: 860 } });
  await page.goto(BASE, { waitUntil: "networkidle" });

  await page.locator(".sidebar").getByText("1.0.3 功能测试").first().click();
  await page.locator("[data-testid=file-changes-card]").first().waitFor({ timeout: 8000 });
  await page.locator("[data-testid=file-changes-card] .file-changes-toggle").first().click();
  await page.locator(".file-diff-code").first().waitFor({ timeout: 5000 });
  await page.locator(".file-diff-code").first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(SHOT_DIR, "01-file-diff-and-plan.png") });

  const ta = page.locator("textarea.composer-textarea");
  await ta.click();
  await ta.type("@not");
  await page.locator(".mention-menu-item").first().waitFor({ timeout: 5000 });
  await page.screenshot({ path: path.join(SHOT_DIR, "02-at-mention-picker.png") });
  await ta.fill("");

  // Verify undo on disk
  await api("/conversations/" + conv.id + "/checkpoints/" + editMsg.checkpoint.id + "/undo", "POST");
  assert.equal(fs.readFileSync(path.join(TMP_WS, "notes.md"), "utf8"), "# 项目笔记\n初始内容：Alpha\n", "notes.md should be restored by undo");
  assert(!fs.existsSync(path.join(TMP_WS, "summary.txt")), "summary.txt should be deleted by undo");
  console.error("[PASS] 9. File undo verified on disk");

  // Settings -> 通用 (Granular approval policy table)
  await page.locator(".sidebar-account-btn, .account-trigger, .sidebar-footer button").first().click();
  await page.getByRole("menuitem", { name: "设置" }).click();
  await page.locator("[data-tab=general]").click();
  await page.locator("[data-testid=tool-policies-table]").waitFor({ timeout: 5000 });
  await page.locator("[data-testid=tool-policies-table]").scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(SHOT_DIR, "03-granular-approvals.png") });

  // Settings -> 编程智能体
  await page.locator("[data-tab=coding-agents]").click();
  await page.locator("[data-testid=coding-agent-codex]").waitFor({ timeout: 8000 });
  await page.screenshot({ path: path.join(SHOT_DIR, "04-coding-agents.png") });

  // Close settings, open 蜂巢 (Hive) and screenshot expanded worker board
  await page.keyboard.press("Escape");
  await page.locator(".sidebar").getByText("蜂巢", { exact: true }).first().click();
  await page.locator("[data-testid=hive-board]").first().waitFor({ timeout: 5000 });
  await page.locator(".hive-task-head").first().click();
  await page.screenshot({ path: path.join(SHOT_DIR, "05-hive-board.png") });

  await browser.close();
  console.error("ALL 1.0.3 TESTS & SCREENSHOTS PASSED!");
} finally {
  srv.kill("SIGTERM");
  mockServer.close();
  fs.rmSync(TMP_DATA, { recursive: true, force: true });
  fs.rmSync(TMP_WS, { recursive: true, force: true });
}
