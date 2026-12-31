import { checkCostLimit } from "./costs.js";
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
  { id: "ark-chat", label: "火山方舟 豆包 对话", modelType: "chat", mediaFormat: "", providerType: "openai", providerName: "火山方舟", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", modelName: "doubao-seed-2-2-turbo-261215", tested: false },
  { id: "ark-plan-chat", label: "火山方舟 Agent Plan 对话", modelType: "chat", mediaFormat: "", providerType: "openai", providerName: "火山方舟 Agent Plan", baseUrl: "https://ark.cn-beijing.volces.com/api/plan/v3", modelName: "doubao-seed-2-2-turbo-261215", tested: false },
  { id: "ark-image", label: "火山方舟 豆包 生图 (Seedream)", modelType: "image", mediaFormat: "ark-images", providerType: "openai", providerName: "火山方舟", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", modelName: "doubao-seedream-5-0-pro-260628", tested: false },
  { id: "ark-plan-image", label: "火山方舟 Agent Plan 生图 (Seedream)", modelType: "image", mediaFormat: "ark-images", providerType: "openai", providerName: "火山方舟 Agent Plan", baseUrl: "https://ark.cn-beijing.volces.com/api/plan/v3", modelName: "doubao-seedream-5.0-pro", tested: false },
  { id: "ark-video", label: "火山方舟 豆包 生视频 (Seedance)", modelType: "video", mediaFormat: "ark-video", providerType: "openai", providerName: "火山方舟", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", modelName: "doubao-seedance-2-0-260128", tested: false },
  { id: "ark-plan-video", label: "火山方舟 Agent Plan 生视频 (Seedance)", modelType: "video", mediaFormat: "ark-video", providerType: "openai", providerName: "火山方舟 Agent Plan", baseUrl: "https://ark.cn-beijing.volces.com/api/plan/v3", modelName: "doubao-seedance-2.0", tested: false },
  { id: "generic-video", label: "通用异步任务（提交 + 轮询，MiniMax / 可灵风格模板）", modelType: "video", mediaFormat: "generic-async", providerType: "openai", providerName: "Custom", baseUrl: "https://example.com/v1", modelName: "video-model", tested: false }
];


// Endpoint suffixes users sometimes paste into the Base URL field; they are appended by the app itself.
const ENDPOINT_SUFFIXES = [
  /\/images\/generations$/i,
  /\/images\/edits$/i,
  /\/chat\/completions$/i,
  /\/completions$/i,
  /\/responses$/i,
  /\/messages$/i,
  /\/contents\/generations\/tasks(\/.*)?$/i,
  /\/videos(\/.*)?$/i
];

export function normalizeBaseUrl(raw) {
  let url = String(raw || "").trim().replace(/^["'`]+|["'`]+$/g, "");
  url = url.replace(/\/+$/, "");
  let changed = true;
  while (changed) {
    changed = false;
    for (const re of ENDPOINT_SUFFIXES) {
      if (re.test(url)) { url = url.replace(re, "").replace(/\/+$/, ""); changed = true; }
    }
  }
  return url;
}

// Returns a Chinese error message if the Base URL is not a usable http(s) URL, otherwise null.
export function validateBaseUrl(raw) {
  const value = String(raw || "").trim();
  if (!value) return "Base URL 不能为空";
  if (/\s/.test(value) || /^(npx|npm|pnpm|yarn|curl|pip|uvx?)\b/i.test(value) || (!/^https?:\/\//i.test(value) && /\//.test(value) && !/^[\w.-]+(:\d+)?(\/|$)/.test(value))) {
    return "Base URL 看起来是一段命令或说明文字，不是接口地址。请只填写以 https:// 开头的地址，例如火山方舟：https://ark.cn-beijing.volces.com/api/v3（Agent Plan 为 https://ark.cn-beijing.volces.com/api/plan/v3）。";
  }
  const withScheme = /^https?:\/\//i.test(value) ? value : "https://" + value;
  try {
    const u = new URL(withScheme);
    if (!u.hostname) throw new Error("no host");
  } catch {
    return "Base URL 格式不正确，请填写以 https:// 开头的接口地址，例如 https://ark.cn-beijing.volces.com/api/v3";
  }
  if (!/^https?:\/\//i.test(value)) return "Base URL 需要以 http:// 或 https:// 开头，例如 https://ark.cn-beijing.volces.com/api/v3";
  return null;
}

export function isArkModel(model) {
  if (["ark-images", "ark-video"].includes(model?.mediaFormat)) return true;
  if (/seedream|seedance|doubao/i.test(String(model?.modelName || ""))) return true;
  try { return /(^|\.)volces\.com$|(^|\.)volcengineapi\.com$/i.test(new URL(normalizeBaseUrl(model?.baseUrl)).hostname); } catch { return false; }
}

function requestIdOf(res, json) {
  return res?.headers?.get("x-request-id") || res?.headers?.get("x-tt-logid") || json?.request_id || json?.error?.request_id || "";
}

export function providerErrorHint(status, message = "") {
  const m = String(message || "");
  if (status === 400) return "请求参数有误：请检查模型 ID、尺寸（Seedream 5.0 建议用 2K）等参数。";
  if (status === 401 || status === 403) return "API Key 错误或没有权限：请检查 API Key 是否正确、是否与 Base URL 对应（Agent Plan 需要专属 API Key），以及该模型是否已开通。";
  if (status === 404) return "模型 ID 或接口地址错误：请检查模型 ID 是否正确，Base URL 是否只填到 /api/v3 或 /api/plan/v3（不要带 /images/generations 等路径）。";
  if (status === 429) return "请求过于频繁或额度不足：请稍后重试，并检查账户余额或套餐额度。";
  if (status >= 500) return "服务端错误：请稍后重试；如果持续失败，请检查 Base URL 是否正确（火山方舟应为 https://ark.cn-beijing.volces.com/api/v3 或 Agent Plan 的 https://ark.cn-beijing.volces.com/api/plan/v3，且不要包含 /images/generations）、模型 ID 是否正确，并把 Request id 提供给服务商排查。";
  if (/failed to parse url/i.test(m)) return "Base URL 不是有效的网址，请在设置 → 模型中修改。";
  return "";
}

function baseUrlProblem(model) {
  const err = validateBaseUrl(model?.baseUrl);
  if (!err) return null;
  return new Error("模型「" + (model?.displayName || model?.modelName || "") + "」的 Base URL 无效（当前值：" + String(model?.baseUrl || "").slice(0, 160) + "）。" + err);
}

function joinUrl(base, p) {
  if (!p) return base;
  if (/^https?:\/\//i.test(p)) return p;
  return normalizeBaseUrl(base) + "/" + String(p).replace(/^\/+/, "");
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
  let res;
  try {
    res = await fetch(url, { ...options, signal: options.signal || AbortSignal.timeout(120000) });
  } catch (err) {
    if (err.name === "AbortError" || err.name === "TimeoutError") throw err;
    const cause = err.cause?.code || err.cause?.message || "";
    throw new Error("无法连接接口 " + url + "：" + err.message + (cause ? "（" + cause + "）" : "") + "。请检查 Base URL 和网络连接。");
  }
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) {
    const msg = json?.error?.message || json?.error || json?.message || json?.detail || text.slice(0, 300);
    const msgText = typeof msg === "string" ? msg : JSON.stringify(msg);
    const rid = requestIdOf(res, json) || (text.match(/Request id:\s*([0-9a-f]+)/i) || [])[1] || "";
    const hint = providerErrorHint(res.status, msgText);
    throw new Error("HTTP " + res.status + ": " + msgText + (rid && !msgText.includes(rid) ? " Request id: " + rid : "") + (hint ? "\n提示：" + hint : ""));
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

// Older saved models may keep the display name of a previously selected preset.
export function mediaModelLabel(model) {
  if (!model) return "";
  const display = String(model.displayName || "").trim();
  const actual = String(model.modelName || "").trim();
  if (!actual) return display;
  if (!display) return actual;
  const kind = modelTypeOf(model);
  const suffix = display.match(/\(([^()]+)\)\s*$/);
  const printed = suffix ? suffix[1].trim() : "";
  const staleId = printed && printed !== actual && /^[a-zA-Z][a-zA-Z0-9_.:/-]*$/.test(printed) && /[\d-]/.test(printed);
  const staleChat = kind !== "chat" && /对话/.test(display);
  if (staleId || staleChat) {
    const provider = String(model.providerName || "").trim();
    return (provider ? provider + " " : "") + (kind === "video" ? "生视频" : kind === "image" ? "生图" : "对话") + " (" + actual + ")";
  }
  return display.includes(actual) ? display : display + " (" + actual + ")";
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
  checkCostLimit();
  if (!model) throw new Error("没有可用的生图模型，请先在设置 → 模型中添加生图模型");
  if (modelTypeOf(model) !== "image") throw new Error("所选模型不是生图模型，请在设置 → 模型中选择生图模型");
  if (!String(prompt || "").trim()) throw new Error("请输入生图提示词");
  const problem = baseUrlProblem(model);
  if (problem) throw problem;
  let format = model.mediaFormat || "openai-images";
  const cfg = model.mediaConfig || {};
  // Existing Ark models saved as "OpenAI 兼容" still need the Ark request shape.
  if (format === "openai-images" && isArkModel(model)) format = "ark-images";
  let items = [];
  if (format === "ark-images") {
    const url = joinUrl(model.baseUrl, cfg.generatePath || "/images/generations");
    const body = { model: model.modelName, prompt, response_format: cfg.responseFormat || "url", watermark: cfg.watermark === true };
    const chosenSize = size || cfg.size;
    if (chosenSize) body.size = chosenSize;
    if (cfg.extraBody && typeof cfg.extraBody === "object") Object.assign(body, cfg.extraBody);
    const json = await fetchJson(url, { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders(model) }, body: JSON.stringify(body), signal });
    const arr = Array.isArray(json?.data) ? json.data : [];
    const failed = arr.find((d) => d && d.error);
    items = arr.filter((d) => d && !d.error).map((d) => ({ b64: d.b64_json || d.b64, url: d.url }));
    if (!items.length && failed) throw new Error("生图失败：" + (failed.error?.message || JSON.stringify(failed.error)));
  } else if (format === "generic-http") {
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
    case "ark-video": {
      const content = [{ type: "text", text: prompt }];
      for (const img of opts.images || []) content.push({ type: "image_url", image_url: { url: img } });
      const body = { model: model.modelName, content };
      if (cfg.extraBody && typeof cfg.extraBody === "object") Object.assign(body, cfg.extraBody);
      return { url: joinUrl(model.baseUrl, cfg.submitPath || "/contents/generations/tasks"), body };
    }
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
  if (model.mediaFormat === "ark-video") return json?.id;
  if (model.mediaFormat === "fal") return json?.request_id;
  if (model.mediaFormat === "generic-async") return json?.task_id || json?.id || json?.data?.task_id;
  return json?.id;
}

async function pollVideo(model, jobId, submitJson) {
  const cfg = model.mediaConfig || {};
  let url;
  if (model.mediaFormat === "fal") url = submitJson?.status_url || joinUrl(model.baseUrl, "/" + model.modelName + "/requests/" + jobId + "/status");
  else if (model.mediaFormat === "replicate") url = submitJson?.urls?.get || joinUrl(model.baseUrl, "/predictions/" + jobId);
  else if (model.mediaFormat === "ark-video") url = joinUrl(model.baseUrl, String(cfg.pollPath || "/contents/generations/tasks/{id}").replace("{id}", encodeURIComponent(jobId)));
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
  if (model.mediaFormat === "ark-video") {
    const u = getPath(pollJson, cfg.videoUrlPath || "content.video_url");
    if (!u) throw new Error("火山方舟返回结果中没有视频地址（content.video_url）");
    return downloadToBuffer(u, model);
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
  checkCostLimit();
  if (!model) throw new Error("没有可用的生视频模型，请先在设置 → 模型中添加生视频模型");
  if (modelTypeOf(model) !== "video") throw new Error("所选模型不是生视频模型，请在设置 → 模型中选择生视频模型");
  if (!String(prompt || "").trim()) throw new Error("请输入生视频提示词");
  const problem = baseUrlProblem(model);
  if (problem) throw problem;
  if ((model.mediaFormat === "openai-videos" || !model.mediaFormat) && isArkModel(model)) model = { ...model, mediaFormat: "ark-video" };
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
