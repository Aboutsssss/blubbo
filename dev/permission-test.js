import path from "node:path";
import { fileURLToPath } from "node:url";

const testRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = "http://127.0.0.1:8795";

async function j(url, opt) {
  const res = await fetch(base + url, opt);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(url + " " + res.status + " " + (data.error || ""));
  return data;
}
function assert(cond, msg) { if (!cond) throw new Error(msg); console.log("ok:", msg); }

const boot = await j("/api/bootstrap");
const bot = boot.bots.find((b) => b.id === boot.settings.primaryBotId) || boot.bots[0];
const model = boot.models.find((m) => m.displayName.includes("模拟视觉")) || boot.models[0];

async function createConv(mode) {
  const conv = await j("/api/conversations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "权限测试", botId: bot.id, modelId: model.id, permissionMode: mode }) });
  if (mode) await j("/api/conversations/" + conv.id, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ permissionMode: mode, reasoningEffort: "high" }) });
  return conv.id;
}

function startChat(id, content) {
  const events = [];
  const done = (async () => {
    const res = await fetch(base + "/api/conversations/" + id + "/messages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content, modelId: model.id }) });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    while (true) {
      const { done: end, value } = await reader.read();
      if (end) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n\n")) !== -1) {
        const block = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const ev = block.match(/^event: (.+)$/m)?.[1];
        const data = block.match(/^data: (.+)$/m)?.[1];
        if (ev) events.push({ ev, data: data ? JSON.parse(data) : null });
      }
    }
    return events;
  })();
  return { events, done };
}

async function waitFor(events, name, ms = 8000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const hit = events.find((e) => e.ev === name);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

const askId = await createConv("ask");
const ask = startChat(askId, "运行命令 echo ask-ok");
const req = await waitFor(ask.events, "approval_request");
assert(req && /echo ask-ok/.test(req.data.summary), "每次询问模式会发出审批请求");
await j("/api/approvals/" + req.data.id, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision: "allow" }) });
const askEvents = await ask.done;
const askDone = askEvents.find((e) => e.ev === "done")?.data?.message;
const askTool = askDone?.toolCalls?.find((t) => t.fullName === "run_command");
assert(askTool && String(askTool.result?.stdout || "").includes("ask-ok"), "允许后命令执行成功");

const denyId = await createConv("ask");
const deny = startChat(denyId, "运行命令 echo should-not-run");
const denyReq = await waitFor(deny.events, "approval_request");
assert(denyReq, "拒绝流程也会先请求审批");
await j("/api/approvals/" + denyReq.data.id, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision: "deny" }) });
const denyEvents = await deny.done;
const denyTool = denyEvents.find((e) => e.ev === "done")?.data?.message?.toolCalls?.find((t) => t.fullName === "run_command");
assert(denyTool?.result?.denied === true, "拒绝后命令不执行");

const autoId = await createConv("auto");
const auto = startChat(autoId, "运行命令 echo auto-ok");
const autoEvents = await auto.done;
assert(!autoEvents.some((e) => e.ev === "approval_request"), "自动审批对普通命令不询问");
const autoTool = autoEvents.find((e) => e.ev === "done")?.data?.message?.toolCalls?.find((t) => t.fullName === "run_command");
assert(String(autoTool?.result?.stdout || "").includes("auto-ok"), "自动审批执行普通命令");

const riskyId = await createConv("auto");
const risky = startChat(riskyId, "运行命令 rm -rf /tmp/blubbo-should-not-exist-xyz");
const riskyReq = await waitFor(risky.events, "approval_request");
assert(riskyReq && /rm -rf/.test(riskyReq.data.summary), "自动审批对 rm -rf 会询问");
await j("/api/approvals/" + riskyReq.data.id, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision: "deny" }) });
await risky.done;

const fullId = await createConv("full");
const full = startChat(fullId, "运行命令 echo full-ok");
const fullEvents = await full.done;
assert(!fullEvents.some((e) => e.ev === "approval_request"), "完全访问不询问");
const fullTool = fullEvents.find((e) => e.ev === "done")?.data?.message?.toolCalls?.find((t) => t.fullName === "run_command");
assert(String(fullTool?.result?.stdout || "").includes("full-ok"), "完全访问直接执行命令");

const dirs = await j("/api/fs/dirs?path=" + encodeURIComponent(path.dirname(testRoot)));
assert(Array.isArray(dirs.dirs), "服务端文件夹浏览可用");
await j("/api/conversations/" + fullId + "/workspace", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ workspacePath: testRoot }) });
const saved = await j("/api/conversations/" + fullId);
assert(saved.workspacePath === testRoot && saved.permissionMode === "full" && saved.reasoningEffort === "high", "工作区、权限模式和推理强度已保存");

console.log("ALL PERMISSION TESTS PASSED");
