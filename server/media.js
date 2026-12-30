import { getModels, getSettings, getBots } from "./store.js";
import { saveFileBuffer, getFile, readFileBuffer, fileToDataUrl } from "./files.js";

export const MEDIA_PRESETS = [
  { id: "openai-image", label: "OpenAI 生图 (gpt-image-1 / dall-e-3)", modelType: "image", mediaFormat: "openai-images", providerType: "openai", providerName: "OpenAI", baseUrl: "https://api.openai.com/v1", modelName: "gpt-image-1", tested: false },
  { id: "xai-image", label: "xAI Grok 生图 (grok-2-image)", modelType: "image", mediaFormat: "openai-images", providerType: "openai", providerName: "xAI", baseUrl: "https://api.x.ai/v1", modelName: "grok-2-image", tested: false },
  { id: "siliconflow-image", label: "SiliconFlow 生图 (FLUX.1-schnell)", modelType: "image", mediaFormat: "openai-images", providerType: "openai", providerName: "SiliconFlow", baseUrl: "https://api.siliconflow.cn/v1", modelName: "black-forest-labs/FLUX.1-schnell", tested: false },
  { id: "generic-image", label: "通用 HTTP 生图（自定义请求/响应路径）", modelType: "image", mediaFormat: "generic-http", providerType: "openai", providerName: "Custom", baseUrl: "https://example.com/v1", modelName: "image-model", tested: false },
  { id: "openai-video", label: "OpenAI Sora 兼容 (/v1/videos)", modelType: "video", mediaFormat: "openai-videos", providerType: "openai", providerName: "OpenAI", baseUrl: "https://api.openai.com/v1", modelName: "sora-2", tested: false },
  { id: "replicate-video", label: "Replicate 视频模型", modelType: "video", mediaFormat: "replicate", providerType: "openai", providerName: "Replicate", baseUrl: "https://api.replicate.com/v1", modelName: "owner/model", tested: false },
  { id: "fal-video", label: "fal.ai 队列视频模型", modelType: "video", mediaFormat: "fal", providerType: "openai", providerName: "fal", baseUrl: "https://queue.fal.run", modelName: "fal-ai/model", tested: false },
  { id: "generic-video", label: "通用异步任务（提交 + 轮询，MiniMax / 可灵风格模板）", modelType: "video", mediaFormat: "generic-async", providerType: "openai", providerName: "Custom", baseUrl: "https://example.com/v1", modelName: "video-model", tested: false }
];

function joinUrl(base, p) {
  if (!p) return base;
  if (/^https?:\/\//i.test(p)) return p;
  return String(base || "").replace(/\/+$/, "") + "/" + String(p).replace(/^\/+/, "");
}

function authHeaders(model) {
  const h = {};
  if (!model.apiKey) return h;
  if (model.mediaFormat === "replicate") h.Authorization = "Token " + model.apiKey;
  else if (model.mediaFormat === "fal") h.Authorization = "Key " + model.apiKey;
  else h.Authorization = "Bearer " + model.apiKey;
  return h;
}

export function getPath(obj, dotted) {
  if (!dotted) return undefined;
  let cur = obj;
  for (const part of String(dotted).replace(/\[(\d+)\]/g, ".$1").split(".")) {
    if (cur == null) return undefined;
    cur = cur[part];
  }
  return cur;
}

function fillTemplate(tpl, vars) {
  if (typeof tpl === "string") {
    const whole = tpl.match(/^\{\{(\w+)\}\}$/);
    if (whole && vars[whole[1]] !== undefined) return vars[whole[1]];
    return tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] === undefined || vars[k] === null ? "" : String(vars[k])));
  }
  if (Array.isArray(tpl)) return tpl.map((v) => fillTemplate(v, vars));
  if (tpl && typeof tpl === "object") {
    const out = {};
    for (const [k, v] of Object.entries(tpl)) out[k] = fillTemplate(v, vars);
    return out;
  }
  return tpl;
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, { ...options, signal: options.signal || AbortSignal.timeout(120000) });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) {
    const msg = json?.error?.message || json?.error || json?.message || json?.detail || text.slice(0, 300);
    throw new Error("HTTP " + res.status + ": " + (typeof msg === "string" ? msg : JSON.stringify(msg)));
  }
  return json;
}

async function downloadToBuffer(url, model) {
  if (url.startsWith("data:")) {
    const m = url.match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
    return { buffer: Buffer.from(m[3], m[2] ? "base64" : "utf8"), mimeType: m[1] || "application/octet-stream" };
  }
  const sameHost = (() => { try { return new URL(url).host === new URL(model.baseUrl).host; } catch { return false; } })();
  const res = await fetch(url, { headers: sameHost || model.mediaFormat === "openai-videos" ? authHeaders(model) : {}, signal: AbortSignal.timeout(180000) });
  if (!res.ok) throw new Error("下载生成结果失败 HTTP " + res.status);
  return { buffer: Buffer.from(await res.arrayBuffer()), mimeType: (res.headers.get("content-type") || "").split(";")[0] };
}

function extFor(mime, fallback) {
  const map = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif", "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov" };
  return map[mime] || fallback;
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

export function modelTypeOf(m) {
  return m?.modelType || "chat";
}

export function resolveMediaModel(kind, bot, explicitId) {
  const models = getModels();
  const settings = getSettings();
  const want = kind === "video" ? "video" : "image";
  const candidates = [
    explicitId,
    bot?.[kind === "video" ? "videoModelId" : "imageModelId"],
    settings[kind === "video" ? "defaultVideoModelId" : "defaultImageModelId"]
  ];
  for (const id of candidates) {
    const m = id && models.find((x) => x.id === id);
    if (m && modelTypeOf(m) === want) return m;
  }
  return models.find((m) => modelTypeOf(m) === want) || null;
}

export function resolveVisionModel(bot, current) {
  const models = getModels();
  const settings = getSettings();
  if (current?.capabilities?.vision && modelTypeOf(current) === "chat") return current;
  for (const id of [bot?.visionModelId, settings.defaultVisionModelId]) {
    const m = id && models.find((x) => x.id === id);
    if (m && m.capabilities?.vision && modelTypeOf(m) === "chat") return m;
  }
  const vision = models.filter((m) => m.capabilities?.vision && modelTypeOf(m) === "chat");
  return vision.find((m) => m.apiKey) || vision[0] || null;
}

async function saveImageResult(item, model, meta) {
  let buffer, mimeType;
  if (item.b64) {
    const raw = String(item.b64).replace(/^data:[^,]*,/, "");
    buffer = Buffer.from(raw, "base64");
    mimeType = item.b64.startsWith("data:") ? item.b64.slice(5).split(";")[0] : "image/png";
  } else if (item.url) {
    const dl = await downloadToBuffer(item.url, model);
    buffer = dl.buffer;
    mimeType = dl.mimeType && dl.mimeType.startsWith("image/") ? dl.mimeType : "image/png";
  } else {
    throw new Error("生图接口没有返回图片数据（b64_json 或 url）");
  }
  return saveFileBuffer(buffer, {
    name: "image-" + stamp() + extFor(mimeType, ".png"),
    mimeType,
    source: "generated",
    ...meta,
    modelId: model.id
  });
}

export async function generateImage({ prompt, model, size, meta = {}, signal }) {
  if (!model) throw new Error("没有可用的生图模型，请先在设置 → 模型中添加生图模型");
  if (!String(prompt || "").trim()) throw new Error("请输入生图提示词");
  const format = model.mediaFormat || "openai-images";
  const cfg = model.mediaConfig || {};
  let items = [];
  if (format === "generic-http") {
    const url = joinUrl(model.baseUrl, cfg.generatePath || "/images/generations");
    const body = cfg.bodyTemplate && Object.keys(cfg.bodyTemplate).length
      ? fillTemplate(cfg.bodyTemplate, { prompt, model: model.modelName, size: size || cfg.size || "" })
      : { model: model.modelName, prompt, ...(size || cfg.size ? { size: size || cfg.size } : {}) };
    const json = await fetchJson(url, { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders(model) }, body: JSON.stringify(body), signal });
    const b64 = getPath(json, cfg.b64Path || "data.0.b64_json");
    const u = getPath(json, cfg.urlPath || "data.0.url");
    items = [{ b64, url: typeof u === "string" ? u : null }];
  } else {
    const url = joinUrl(model.baseUrl, cfg.generatePath || "/images/generations");
    const body = { model: model.modelName, prompt, n: 1 };
    if (size || cfg.size) body.size = size || cfg.size;
    if (cfg.responseFormat) body.response_format = cfg.responseFormat;
    if (cfg.extraBody && typeof cfg.extraBody === "object") Object.assign(body, cfg.extraBody);
    const json = await fetchJson(url, { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders(model) }, body: JSON.stringify(body), signal });
    const arr = Array.isArray(json?.data) ? json.data : Array.isArray(json?.images) ? json.images : [];
    items = arr.map((d) => (typeof d === "string" ? { url: d } : { b64: d.b64_json || d.b64, url: d.url }));
    if (!items.length && json?.data?.image_base64) items = [{ b64: json.data.image_base64 }];
  }
  if (!items.length) throw new Error("生图接口返回为空");
  const saved = [];
  for (const it of items) saved.push(await saveImageResult(it, model, { ...meta, prompt }));
  return saved;
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); reject(new Error("已取消")); }, { once: true });
});

function videoSubmitSpec(model, prompt, opts) {
  const cfg = model.mediaConfig || {};
  const vars = { prompt, model: model.modelName, seconds: opts.seconds || cfg.seconds || "4", size: opts.size || cfg.size || "" };
  switch (model.mediaFormat) {
    case "replicate":
      return {
        url: model.modelName.includes(":") || /^[0-9a-f]{32,}$/i.test(model.modelName)
          ? joinUrl(model.baseUrl, "/predictions")
          : joinUrl(model.baseUrl, "/models/" + model.modelName + "/predictions"),
        body: model.modelName.includes(":") || /^[0-9a-f]{32,}$/i.test(model.modelName)
          ? { version: model.modelName, input: { prompt, ...(cfg.extraBody || {}) } }
          : { input: { prompt, ...(cfg.extraBody || {}) } }
      };
    case "fal":
      return { url: joinUrl(model.baseUrl, "/" + model.modelName), body: { prompt, ...(cfg.extraBody || {}) } };
    case "generic-async":
      return {
        url: joinUrl(model.baseUrl, cfg.submitPath || "/video_generation"),
        body: cfg.submitTemplate && Object.keys(cfg.submitTemplate).length ? fillTemplate(cfg.submitTemplate, vars) : { model: model.modelName, prompt }
      };
    case "openai-videos":
    default: {
      const body = { model: model.modelName, prompt };
      if (vars.seconds) body.seconds = String(vars.seconds);
      if (vars.size) body.size = vars.size;
      if (cfg.extraBody && typeof cfg.extraBody === "object") Object.assign(body, cfg.extraBody);
      return { url: joinUrl(model.baseUrl, cfg.submitPath || "/videos"), body };
    }
  }
}

function jobIdFrom(model, json) {
  const cfg = model.mediaConfig || {};
  if (cfg.jobIdPath) return getPath(json, cfg.jobIdPath);
  if (model.mediaFormat === "fal") return json?.request_id;
  if (model.mediaFormat === "generic-async") return json?.task_id || json?.id || json?.data?.task_id;
  return json?.id;
}

async function pollVideo(model, jobId, submitJson) {
  const cfg = model.mediaConfig || {};
  let url;
  if (model.mediaFormat === "fal") url = submitJson?.status_url || joinUrl(model.baseUrl, "/" + model.modelName + "/requests/" + jobId + "/status");
  else if (model.mediaFormat === "replicate") url = submitJson?.urls?.get || joinUrl(model.baseUrl, "/predictions/" + jobId);
  else if (model.mediaFormat === "generic-async") url = joinUrl(model.baseUrl, String(cfg.pollPath || "/query/video_generation?task_id={id}").replace("{id}", encodeURIComponent(jobId)));
  else url = joinUrl(model.baseUrl, String(cfg.pollPath || "/videos/{id}").replace("{id}", encodeURIComponent(jobId)));
  const json = await fetchJson(url, { headers: authHeaders(model) });
  const statusRaw = String(getPath(json, cfg.statusPath || "status") ?? "").toLowerCase();
  const progress = Number(getPath(json, cfg.progressPath || "progress"));
  let state = "running";
  const doneWords = ["completed", "succeeded", "success", "done", "finished"];
  const failWords = ["failed", "error", "cancelled", "canceled", "expired"];
  if (doneWords.includes(statusRaw)) state = "done";
  else if (failWords.includes(statusRaw)) state = "failed";
  return { state, statusRaw, progress: Number.isFinite(progress) ? progress : null, json };
}

async function fetchVideoResult(model, jobId, pollJson, submitJson) {
  const cfg = model.mediaConfig || {};
  if (model.mediaFormat === "openai-videos" || (!model.mediaFormat && !cfg.videoUrlPath)) {
    const urlPath = cfg.contentPath || "/videos/{id}/content";
    if (cfg.videoUrlPath) {
      const u = getPath(pollJson, cfg.videoUrlPath);
      if (u) return downloadToBuffer(u, model);
    }
    const url = joinUrl(model.baseUrl, urlPath.replace("{id}", encodeURIComponent(jobId)));
    const res = await fetch(url, { headers: authHeaders(model), signal: AbortSignal.timeout(300000) });
    if (!res.ok) throw new Error("下载视频失败 HTTP " + res.status);
    return { buffer: Buffer.from(await res.arrayBuffer()), mimeType: (res.headers.get("content-type") || "video/mp4").split(";")[0] };
  }
  if (model.mediaFormat === "fal") {
    const url = submitJson?.response_url || joinUrl(model.baseUrl, "/" + model.modelName + "/requests/" + jobId);
    const json = await fetchJson(url, { headers: authHeaders(model) });
    const u = getPath(json, cfg.videoUrlPath || "video.url") || getPath(json, "video.url") || getPath(json, "videos.0.url");
    if (!u) throw new Error("fal 返回中没有视频地址");
    return downloadToBuffer(u, model);
  }
  if (model.mediaFormat === "replicate") {
    let out = getPath(pollJson, cfg.videoUrlPath || "output");
    if (Array.isArray(out)) out = out[0];
    if (out && typeof out === "object") out = out.url;
    if (!out) throw new Error("Replicate 返回中没有视频地址");
    return downloadToBuffer(out, model);
  }
  // generic-async
  let u = getPath(pollJson, cfg.videoUrlPath || "video_url");
  if (Array.isArray(u)) u = u[0];
  if (u && typeof u === "object") u = u.url;
  if (!u && cfg.filePath) {
    // MiniMax-style: poll returns file_id, then a file retrieve endpoint returns download_url
    const fileId = getPath(pollJson, cfg.fileIdPath || "file_id");
    const fj = await fetchJson(joinUrl(model.baseUrl, String(cfg.filePath).replace("{file_id}", encodeURIComponent(fileId || ""))), { headers: authHeaders(model) });
    u = getPath(fj, cfg.fileUrlPath || "file.download_url");
  }
  if (!u) throw new Error("轮询结果中没有找到视频地址（可在模型配置里设置 videoUrlPath）");
  return downloadToBuffer(u, model);
}

export async function generateVideo({ prompt, model, seconds, size, meta = {}, onProgress, signal, pollIntervalMs = 2000, timeoutMs = 15 * 60 * 1000 }) {
  if (!model) throw new Error("没有可用的生视频模型，请先在设置 → 模型中添加生视频模型");
  if (!String(prompt || "").trim()) throw new Error("请输入生视频提示词");
  const spec = videoSubmitSpec(model, prompt, { seconds, size });
  onProgress?.({ status: "submitting", progress: 0, message: "正在提交视频生成任务…" });
  const submitJson = await fetchJson(spec.url, { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders(model) }, body: JSON.stringify(spec.body), signal });
  const jobId = jobIdFrom(model, submitJson);
  if (!jobId) throw new Error("提交任务后没有返回任务 ID");
  const started = Date.now();
  let poll = { state: "running", progress: 0, json: submitJson };
  const immediate = String(submitJson?.status || "").toLowerCase();
  if (["completed", "succeeded"].includes(immediate)) poll = { state: "done", progress: 100, json: submitJson };
  while (poll.state === "running") {
    if (Date.now() - started > timeoutMs) throw new Error("视频生成超时");
    await sleep(pollIntervalMs, signal);
    poll = await pollVideo(model, jobId, submitJson);
    const elapsed = Math.round((Date.now() - started) / 1000);
    onProgress?.({
      status: poll.state === "failed" ? "failed" : "polling",
      progress: poll.progress ?? Math.min(90, Math.round(elapsed * 3)),
      jobId,
      providerStatus: poll.statusRaw,
      message: "视频生成中（" + (poll.statusRaw || "处理中") + "，已等待 " + elapsed + " 秒）"
    });
    if (poll.state === "failed") {
      const err = getPath(poll.json, "error.message") || getPath(poll.json, "error") || poll.statusRaw;
      throw new Error("视频生成失败: " + (typeof err === "string" ? err : JSON.stringify(err)));
    }
  }
  onProgress?.({ status: "downloading", progress: 95, jobId, message: "生成完成，正在下载视频…" });
  const dl = await fetchVideoResult(model, jobId, poll.json, submitJson);
  const mimeType = dl.mimeType && dl.mimeType.startsWith("video/") ? dl.mimeType : "video/mp4";
  const file = saveFileBuffer(dl.buffer, {
    name: "video-" + stamp() + extFor(mimeType, ".mp4"),
    mimeType,
    source: "generated",
    ...meta,
    modelId: model.id,
    prompt
  });
  onProgress?.({ status: "done", progress: 100, jobId, message: "视频已生成", file });
  return file;
}

export function mediaAttachment(file) {
  return {
    fileId: file.id,
    kind: file.kind,
    name: file.name,
    mimeType: file.mimeType,
    url: "/api/files/" + file.id + "/content",
    size: file.size
  };
}

export { getFile, readFileBuffer, fileToDataUrl, getBots };
