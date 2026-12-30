
const base = process.env.BASE || "http://127.0.0.1:8795";
import fs from "node:fs";

async function j(url, opt) {
  const res = await fetch(base + url, opt);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(url + " " + res.status + " " + (data.error || ""));
  return data;
}
function assert(cond, msg) { if (!cond) throw new Error(msg); console.log("ok:", msg); }

const boot = await j("/api/bootstrap");
const bot = boot.bots.find((b) => b.id === boot.settings.primaryBotId) || boot.bots[0];
const vision = boot.models.find((m) => m.displayName.includes("模拟视觉"));
const textOnly = boot.models.find((m) => m.displayName.includes("DeepSeek"));
assert(boot.models.some((m) => m.modelType === "image"), "存在生图模型");
assert(boot.models.some((m) => m.modelType === "video"), "存在生视频模型");

async function conv(modelId) {
  return j("/api/conversations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "媒体回归", botId: bot.id, modelId }) });
}
async function send(id, body) {
  const res = await fetch(base + "/api/conversations/" + id + "/messages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  const events = [];
  for (const block of text.split("\n\n")) {
    const ev = block.match(/^event: (.+)$/m)?.[1];
    const data = block.match(/^data: (.+)$/m)?.[1];
    if (ev) events.push({ ev, data: data ? JSON.parse(data) : null });
  }
  return events;
}

const c1 = await conv(vision.id);
const e1 = await send(c1.id, { content: "/image 蓝色腊肠犬", modelId: vision.id });
const d1 = e1.find((e) => e.ev === "done")?.data?.message;
assert(d1?.media?.[0]?.kind === "image", "/image 生成图片并写入消息");

const c2 = await conv(vision.id);
const e2 = await send(c2.id, { content: "小狗在草地上奔跑", mode: "video", modelId: vision.id });
const d2 = e2.find((e) => e.ev === "done")?.data?.message;
assert(d2?.media?.[0]?.kind === "video", "生视频模式生成视频");
assert(e2.some((e) => e.ev === "media_progress" && e.data.status === "polling"), "视频生成过程有轮询进度事件");

const c3 = await conv(vision.id);
const e3 = await send(c3.id, { content: "请画一张猫咪海报", modelId: vision.id });
const d3 = e3.find((e) => e.ev === "done")?.data?.message;
assert(d3?.toolCalls?.some((t) => t.fullName === "generate_image") && d3.media?.[0]?.kind === "image", "对话模型调用 generate_image");

const c4 = await conv(vision.id);
const e4 = await send(c4.id, { content: "请生成视频：海边日落", modelId: vision.id });
const d4 = e4.find((e) => e.ev === "done")?.data?.message;
assert(d4?.toolCalls?.some((t) => t.fullName === "generate_video") && d4.media?.[0]?.kind === "video", "对话模型调用 generate_video");

const pdf = fs.readFileSync("/tmp/pdfsrc.pdf");
const c5 = await conv(textOnly?.id || vision.id);
const e5 = await send(c5.id, { content: "请总结附件", modelId: textOnly?.id || vision.id, attachments: [{ name: "pdfsrc.pdf", mimeType: "application/pdf", dataUrl: "data:application/pdf;base64," + pdf.toString("base64") }] });
const u5 = e5.find((e) => e.ev === "user_message")?.data?.message;
assert(u5?.attachments?.[0]?.extracted === true, "PDF 附件提取文本");

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhGmM/9k=", "base64");
const c6 = await conv(textOnly?.id || vision.id);
const e6 = await send(c6.id, { content: "看看这张图", modelId: textOnly?.id || vision.id, images: [{ name: "dot.png", mimeType: "image/png", dataUrl: "data:image/png;base64," + png.toString("base64") }] });
const d6 = e6.find((e) => e.ev === "done")?.data?.message;
const err6 = e6.find((e) => e.ev === "error")?.data?.error;
assert(!err6 && d6?.visionNote, "非视觉模型上传图片时自动改用视觉模型: " + (d6?.visionNote || err6));

const files = await j("/api/files");
assert(files.some((f) => f.kind === "image" && f.source === "generated"), "文件库包含生成图片");
assert(files.some((f) => f.kind === "video" && f.source === "generated"), "文件库包含生成视频");
assert(files.some((f) => f.kind === "document" && f.source === "upload"), "文件库包含上传文档");
assert(files.some((f) => f.kind === "image" && f.source === "upload"), "文件库包含上传图片");

const docs = await j("/api/files?kind=document");
assert(docs.every((f) => f.kind === "document"), "文件库可按类型筛选");

const target = files[0];
const content = await fetch(base + "/api/files/" + target.id + "/content?download=1");
assert(content.ok && content.headers.get("content-disposition")?.includes("attachment"), "文件可下载");

const uploaded = await j("/api/files", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "note.txt", mimeType: "text/plain", dataUrl: "data:text/plain;base64," + Buffer.from("hello").toString("base64") }) });
await j("/api/files/" + uploaded.id, { method: "DELETE" });
const after = await j("/api/files");
assert(!after.some((f) => f.id === uploaded.id), "文件可删除");

const backup = await fetch(base + "/api/backup");
const bundle = await backup.json();
assert(["agent-studio","blubbo"].includes(bundle.app) && bundle.data["models.json"], "备份导出可用");

console.log("ALL MEDIA TESTS PASSED");
