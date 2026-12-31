import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import http from "node:http";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-review-test-"));
const data = path.join(temp, "data"), repo = path.join(temp, "shop"), plain = path.join(temp, "notes"), bin = path.join(temp, "bin");
for (const d of [data, repo, plain, bin]) fs.mkdirSync(d, { recursive: true });
process.env.BLUBBO_DATA_DIR = data;
const screenshots = process.env.BLUBBO_REVIEW_SCREENSHOTS || "";
if (screenshots) fs.mkdirSync(screenshots, { recursive: true });
const write = (p, v) => fs.writeFileSync(p, typeof v === "string" ? v : JSON.stringify(v, null, 2));
const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const listen = (s) => new Promise((r) => s.listen(0, "127.0.0.1", () => r(s.address().port)));

const original = [
  "export function findOrders(db, userId) {",
  "  return db.query(\"SELECT * FROM orders WHERE user_id = '\" + userId + \"'\");",
  "}",
  "",
  "export function averagePrice(items) {",
  "  const total = items.reduce((sum, item) => sum + item.price, 0);",
  "  return total / items.length;",
  "}",
  "",
  "export const X = 10;",
  ""
].join("\n");
const findings = [
  { severity: "critical", category: "security", file: "orders.js", line: 2, title: "查询语句直接拼接用户输入", explanation: "userId 未经处理就拼接到 SQL 中，攻击者可以读取其他用户的订单。请使用参数化查询。", original: "  return db.query(\"SELECT * FROM orders WHERE user_id = '\" + userId + \"'\");", replacement: "  return db.query(\"SELECT * FROM orders WHERE user_id = ?\", [userId]);" },
  { severity: "suggestion", category: "bugs", file: "orders.js", line: 7, title: "空列表会得到 NaN", explanation: "当 items 为空时，除数为零。建议在计算前处理空列表。", original: "  return total / items.length;", replacement: "  return items.length ? total / items.length : 0;" },
  { severity: "detail", category: "style", file: "orders.js", line: 10, title: "常量名称不够明确", explanation: "X 无法表达其含义，建议使用描述性名称。", original: "export const X = 10;", replacement: "export const DEFAULT_PAGE_SIZE = 10;" }
];
const result = { summary: "发现 1 个安全问题、1 个边界条件错误和 1 处命名问题。建议优先修复 SQL 注入风险。", findings };
let lastPrompt = "", fixRequests = 0, hold = false;
const prompts = [];
const mock = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  let b = {};
  try { b = JSON.parse(body); } catch {}
  const text = JSON.stringify(b.messages || []);
  let content;
  if (text.includes("最终只输出一个 JSON 对象")) {
    lastPrompt = (b.messages || []).map((m) => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n");
    prompts.push(lastPrompt);
    if (hold) { await sleep(1500); }
    if (lastPrompt.includes("文件：README.md") && !lastPrompt.includes("文件：orders.js")) {
      content = JSON.stringify({ summary: "文档存在一处前后不一致。", findings: [{ severity: "suggestion", category: "bugs", file: "README.md", line: 2, title: "配送时间不一致", explanation: "请统一配送天数。", original: "配送需要 3 天。", replacement: "配送需要 2 天。" }] });
    } else content = JSON.stringify(result);
  } else {
    if (text.includes("请修复代码审查中发现的问题")) fixRequests++;
    content = "收到，我会检查这个问题。";
  }
  if (res.destroyed) return;
  if (b.stream) {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] }) + "\n\n");
    res.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 } }) + "\n\n");
    res.end("data: [DONE]\n\n");
  } else {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 } }));
  }
});

let server, browser, logs = "";
try {
  git("init", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  write(path.join(repo, "README.md"), "# 商店\n配送需要 3 天。\n");
  git("add", "."); git("commit", "-m", "Initial commit");
  const first = git("rev-parse", "HEAD");
  git("checkout", "-b", "feature");
  write(path.join(repo, "feature.txt"), "feature branch\n");
  git("add", "."); git("commit", "-m", "Add feature");
  const second = git("rev-parse", "HEAD");
  write(path.join(repo, "orders.js"), original);
  write(path.join(repo, ".env"), "SECRET_TEST_VALUE=do-not-send\n");
  fs.symlinkSync(path.join(repo, ".env"), path.join(repo, "linked.txt"));

  const cliLog = path.join(temp, "cli.jsonl");
  const fake = (name) => {
    const code = "#!" + process.execPath + "\n" + [
      'const fs=require("fs");',
      'const args=process.argv.slice(2);',
      'if(args.includes("--help")){console.log("Usage: codex review --uncommitted --base <BRANCH> --commit <SHA>");process.exit(0);}',
      'let input="";',
      'process.stdin.on("data",d=>input+=d);',
      'process.stdin.on("end",()=>{',
      'const attached=args.find(a=>a.startsWith("@")); if(attached)input=fs.readFileSync(attached.slice(1),"utf8");',
      'fs.appendFileSync(' + JSON.stringify(cliLog) + ',JSON.stringify({name:' + JSON.stringify(name) + ',args,input,attached:attached||null})+"\\n");',
      'const result=' + JSON.stringify(JSON.stringify(result)) + ';',
      name === "pi" ? 'console.log(JSON.stringify({type:"message_end",message:{role:"assistant",content:[{type:"text",text:result}]}}));' : 'console.log(result);',
      '});',
      name === "pi" ? 'process.stdin.emit("end");' : ''
    ].join("\n");
    // Pi does not receive a piped stdin; emit completion after setting the handler.
    fs.writeFileSync(path.join(bin, name), code, { mode: 0o755 });
    fs.mkdirSync(path.join(data, "coding-agents", "node_modules", ".bin"), { recursive: true });
    fs.copyFileSync(path.join(bin, name), path.join(data, "coding-agents", "node_modules", ".bin", name));
  };
  fake("codex"); fake("pi");

  const mockPort = await listen(mock);
  const now = new Date().toISOString();
  write(path.join(data, "models.json"), [{ id: "mock-chat", displayName: "演示模型", providerType: "openai", providerName: "Mock", baseUrl: "http://127.0.0.1:" + mockPort + "/v1", apiKey: "", modelName: "mock", capabilities: { text: true, vision: true, tools: true }, createdAt: now }]);
  write(path.join(data, "bots.json"), [{ id: "bot_general", name: "Blubbo", avatar: "🤖", systemPrompt: "助手", defaultModelId: "mock-chat", enabledSkillIds: [], enabledMcpIds: [], enabledPluginIds: [], maxSteps: 8, createdAt: now, updatedAt: now }]);
  write(path.join(data, "projects.json"), [
    { id: "proj_shop", name: "商店项目", folderPath: repo, createdAt: now, updatedAt: now },
    { id: "proj_notes", name: "文档项目", folderPath: plain, createdAt: now, updatedAt: now }
  ]);
  write(path.join(data, "settings.json"), { theme: "dark", defaultBotId: "bot_general", primaryBotId: "bot_general", codingAgents: { codex: { enabled: true, authMode: "login" }, pi: { enabled: true } } });
  const conv = { id: "conv_main", title: "订单功能开发", botId: "bot_general", folderId: null, modelId: "mock-chat", projectId: "proj_shop", workspacePath: repo, messages: [], createdAt: now, updatedAt: now };
  write(path.join(plain, "README.md"), "# 笔记\n配送需要 3 天。\n");
  const plainConv = { ...conv, id: "conv_plain", title: "文档整理", projectId: "proj_notes", workspacePath: plain, messages: [] };

  const history = await import(pathToFileURL(path.join(root, "server/file-history.js")).href);
  const cp = history.createTurnCheckpoint({ conv, workspacePath: repo });
  const orderFile = path.join(repo, "orders.js");
  write(orderFile, "// orders\n");
  cp.captureBefore(orderFile);
  write(orderFile, original);
  cp.captureAfter(orderFile, "write_file");
  const checkpoint = cp.commit("assistant");
  conv.messages = [
    { id: "user", role: "user", content: "帮我编写订单查询功能。", createdAt: now },
    { id: "assistant", role: "assistant", content: "已经创建了 orders.js。", checkpoint, createdAt: now }
  ];
  const pcp = history.createTurnCheckpoint({ conv: plainConv, workspacePath: plain });
  write(path.join(plain, "README.md"), "# 笔记\n");
  pcp.captureBefore(path.join(plain, "README.md"));
  write(path.join(plain, "README.md"), "# 笔记\n配送需要 3 天。\n");
  pcp.captureAfter(path.join(plain, "README.md"), "write_file");
  pcp.commit(null);
  write(path.join(data, "conversations.json"), [conv, plainConv]);

  const port = await new Promise((resolve) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  server = spawn(process.execPath, ["server/index.js"], { cwd: root, env: { ...process.env, PORT: String(port), BLUBBO_DATA_DIR: data }, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", (d) => logs += d);
  server.stderr.on("data", (d) => logs += d);
  const origin = "http://127.0.0.1:" + port;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(origin + "/api/health")).ok) break; } catch {} await sleep(100); }
  async function api(url, method = "GET", body, expected = 200) {
    const r = await fetch(origin + "/api" + url, { method, headers: body === undefined ? {} : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let value; try { value = JSON.parse(text); } catch { value = text; }
    assert.equal(r.status, expected, method + " " + url + ": " + JSON.stringify(value));
    return value;
  }
  const run = (scope, extra = {}) => api("/code-review/run", "POST", { conversationId: conv.id, scope, ...extra });

  const context = await api("/code-review/context?conversationId=" + conv.id);
  assert.equal(context.isGit, true);
  assert.equal(context.agents.codex.reviewCommand, true);
  let r = await run({ type: "uncommitted" });
  assert.deepEqual(r.files.map((f) => f.path), ["orders.js"]);
  assert.ok(!lastPrompt.includes("do-not-send"));
  assert.deepEqual(r.findings.map((f) => f.severity), ["critical", "suggestion", "detail"]);

  r = await run({ type: "commit", commit: first });
  assert.deepEqual(r.files.map((f) => f.path), ["README.md"]);
  r = await run({ type: "commit", commit: second });
  assert.deepEqual(r.files.map((f) => f.path), ["feature.txt"]);
  r = await run({ type: "branches", base: "main", head: "feature" });
  assert.deepEqual(r.files.map((f) => f.path), ["feature.txt"]);
  r = await run({ type: "files", paths: ["README.md"] });
  assert.equal(r.findings[0].file, "README.md");
  r = await run({ type: "files", paths: ["."] });
  assert.ok(r.files.some((f) => f.path === "orders.js"));
  r = await run({ type: "conversation" });
  assert.deepEqual(r.files.map((f) => f.path), ["orders.js"]);
  r = await run({ type: "checkpoint", checkpointId: checkpoint.id });
  assert.deepEqual(r.files.map((f) => f.path), ["orders.js"]);
  r = await run({ type: "uncommitted" }, { conversationId: plainConv.id });
  assert.match(r.scopeLabel, /文件历史/);
  await api("/code-review/run", "POST", { conversationId: conv.id, scope: { type: "files", paths: ["../notes/README.md"] } }, 400);
  await api("/code-review/run", "POST", { conversationId: conv.id, scope: { type: "commit", commit: "--help" } }, 400);
  console.log("ok: review scopes, git and snapshot history, document review, path restrictions");

  for (const reviewer of ["codex", "pi"]) {
    r = await run({ type: "uncommitted" }, { reviewer });
    assert.equal(r.reviewer, reviewer);
    assert.equal(r.findings.length, 3);
  }
  const calls = fs.readFileSync(cliLog, "utf8").trim().split("\n").map(JSON.parse);
  assert.equal(calls[0].args[0], "review");
  assert.ok(calls[0].args.includes('sandbox_mode="read-only"'));
  assert.equal(calls[0].args.at(-1), "-");
  assert.ok(calls[1].args.includes("read,grep,find,ls"));
  assert.equal(fs.existsSync(calls[1].attached.slice(1)), false);
  console.log("ok: Codex and Pi review integrations");

  const defaults = await api("/code-review/settings");
  await api("/code-review/settings", "PUT", { template: "CUSTOM REVIEW TEMPLATE", checks: { style: false } });
  r = await run({ type: "uncommitted" });
  assert.ok(lastPrompt.includes("CUSTOM REVIEW TEMPLATE"));
  assert.equal(r.findings.length, 2);
  await api("/code-review/settings", "PUT", defaults);
  r = await run({ type: "uncommitted" }, { useTemplate: false });
  assert.ok(!lastPrompt.includes("1. 安全："));

  const ignored = await api("/code-review/" + r.id + "/status", "POST", { findingId: "f3", status: "ignored" });
  assert.equal(ignored.findings.find((f) => f.id === "f3").status, "ignored");
  let applied = await api("/code-review/" + r.id + "/apply", "POST", { findingIds: ["f1"] });
  assert.equal(applied.applied.length, 1);
  assert.ok(fs.readFileSync(orderFile, "utf8").includes("[userId]"));
  const md = await api("/code-review/" + r.id + "/export");
  assert.match(md, /# 代码审查/); assert.match(md, /orders.js:2/); assert.match(md, /已应用/);
  await api("/code-review/" + r.id + "/undo", "POST", { checkpointId: applied.review.checkpoints[0].id });
  assert.equal(fs.readFileSync(orderFile, "utf8"), original);

  r = await run({ type: "uncommitted" });
  write(orderFile, original.replace("return total / items.length;", "return 42;"));
  await api("/code-review/" + r.id + "/apply", "POST", { findingIds: ["f2"] }, 409);
  write(orderFile, original);
  applied = await api("/code-review/" + r.id + "/apply", "POST", { all: true });
  assert.equal(applied.applied.length, 3);
  const changed = fs.readFileSync(orderFile, "utf8");
  write(orderFile, changed + "// later edit\n");
  await api("/code-review/" + r.id + "/undo", "POST", { checkpointId: applied.review.checkpoints[0].id }, 409);
  write(orderFile, changed);
  await api("/code-review/" + r.id + "/undo", "POST", { checkpointId: applied.review.checkpoints[0].id });
  assert.equal(fs.readFileSync(orderFile, "utf8"), original);
  console.log("ok: settings, apply, apply all, ignore, export, undo, conflict detection");

  hold = true;
  const pending = fetch(origin + "/api/code-review/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ conversationId: conv.id, scope: { type: "uncommitted" }, requestId: "cancel-test" }) });
  await sleep(400);
  await api("/code-review/cancel", "POST", { requestId: "cancel-test" });
  const cancelled = await (await pending).json();
  assert.match(cancelled.error || "", /取消/);
  hold = false;
  console.log("ok: cancellation");

  if (process.env.BLUBBO_REVIEW_BROWSER !== "0") {
    const pw = (await import("playwright-core")).default;
    const executablePath = process.env.CHROME_PATH || ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => fs.existsSync(p));
    browser = await pw.chromium.launch({ executablePath, args: ["--no-sandbox"] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    if (process.env.BLUBBO_REVIEW_BACKGROUND) {
      await api("/appearance", "PUT", { skin: "forest-campfire", mode: "dark" });
      await api("/appearance/backgrounds", "POST", { data: "data:image/png;base64," + fs.readFileSync(process.env.BLUBBO_REVIEW_BACKGROUND).toString("base64"), name: "background.png" });
    }
    await page.goto(origin);
    await page.locator(".sidebar").getByText("订单功能开发", { exact: true }).first().click();
    await page.locator(".messages-container").getByText("已经创建了 orders.js。").waitFor();
    const ta = page.locator("textarea.composer-textarea");
    await ta.fill("/rev");
    await page.getByText("/review", { exact: true }).first().waitFor();
    await ta.fill("/review");
    await ta.press("Enter");
    // Selecting the slash suggestion inserts the command; send it if still present.
    await sleep(200);
    if (!(await page.locator(".code-review-dialog").count())) await page.getByRole("button", { name: "发送", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "代码审查" });
    await dialog.waitFor();
    await dialog.getByText("未提交的改动", { exact: true }).waitFor();
    const shot = async (name) => { if (screenshots) { await page.mouse.move(5, 995); await sleep(250); await page.screenshot({ path: path.join(screenshots, name + ".png") }); } };
    await shot("01-review-setup");
    await dialog.getByRole("button", { name: "开始审查" }).click();
    await dialog.getByText("审查总结").waitFor();
    assert.equal(await dialog.getByTestId("review-finding").count(), 3);
    await shot("02-review-results");
    const download = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "导出 Markdown" }).click();
    assert.match((await download).suggestedFilename(), /\.md$/);
    await dialog.getByTestId("review-finding").nth(2).getByRole("button", { name: "忽略" }).click();
    await dialog.getByTestId("review-finding").nth(2).getByText("已忽略").waitFor();
    await dialog.getByTestId("review-finding").nth(0).getByRole("button", { name: "应用修改" }).click();
    await dialog.getByTestId("review-finding").nth(0).getByText("已应用").waitFor();
    await dialog.getByTestId("review-finding").nth(0).getByRole("button", { name: "撤销修改" }).click();
    await dialog.getByTestId("review-finding").nth(0).getByText("已撤销").waitFor();
    assert.equal(fs.readFileSync(orderFile, "utf8"), original);
    await dialog.getByRole("button", { name: /全部应用/ }).click();
    await dialog.getByTestId("review-finding").nth(1).getByText("已应用").waitFor();
    await dialog.getByRole("button", { name: "撤销这批修改" }).click();
    await sleep(200);
    assert.equal(fs.readFileSync(orderFile, "utf8"), original);
    await dialog.getByRole("button", { name: "关闭代码审查" }).click();

    await page.getByRole("button", { name: "选择项目" }).click();
    await page.getByRole("button", { name: "审查当前项目" }).click();
    await dialog.getByText("商店项目", { exact: false }).first().waitFor();
    await dialog.getByRole("button", { name: "关闭代码审查" }).click();

    const changes = page.getByTestId("file-changes-card").first();
    await changes.getByRole("button", { name: "审查", exact: true }).click();
    await dialog.getByRole("radio", { name: "本次回复的改动" }).waitFor();
    assert.equal(await dialog.getByRole("radio", { name: "本次回复的改动" }).isChecked(), true);
    await dialog.getByRole("button", { name: "关闭代码审查" }).click();
    await changes.locator(".file-changes-toggle").click();
    await changes.getByRole("button", { name: "审查这些改动" }).click();
    await dialog.getByRole("button", { name: "开始审查" }).click();
    await dialog.getByText("审查总结").waitFor();
    await dialog.getByTestId("review-finding").first().getByRole("button", { name: "让 Bot 修复" }).click();
    await dialog.waitFor({ state: "hidden" });
    for (let i = 0; i < 50 && !fixRequests; i++) await sleep(100);
    assert.ok(fixRequests > 0, "delegated fix reached the model");

    await page.getByRole("button", { name: "打开设置" }).click();
    await page.getByRole("button", { name: "代码审查", exact: true }).click();
    await page.getByRole("textbox", { name: "审查提示词模板" }).waitFor();
    await page.getByRole("checkbox", { name: "在助手回复的文件改动上显示「审查」" }).uncheck();
    await page.locator(".review-settings").getByRole("button", { name: "保存", exact: true }).click();
    await page.getByText("已保存", { exact: true }).waitFor();
    await shot("03-review-settings");
    await page.getByRole("button", { name: "关闭设置" }).click();
    assert.equal(await page.getByTestId("file-changes-card").first().getByRole("button", { name: "审查", exact: true }).count(), 0);
    assert.deepEqual(errors, []);
    console.log("ok: browser entry points, review actions, delegation, settings");
  }
} catch (err) {
  console.error(err);
  console.error(logs.slice(-6000));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (server) server.kill();
  mock.closeAllConnections?.();
  mock.close();
  await sleep(100);
  fs.rmSync(temp, { recursive: true, force: true });
}
