import { getModels } from "./store.js";
import { normalizeBaseUrl, validateBaseUrl } from "./media.js";

// Curated list used when Volcengine Ark cannot list models (e.g. Agent Plan key without list permission).
// Source: 火山方舟 模型列表 (docs, Dec 2026).
export const ARK_CURATED_MODELS = [
  { id: "doubao-seed-2-2-turbo-261215", kind: "chat", vision: true },
  { id: "doubao-seed-2-1-pro-260915", kind: "chat", vision: true },
  { id: "doubao-seed-2-1-turbo-260628", kind: "chat", vision: true },
  { id: "doubao-seed-2-1-lite-260915", kind: "chat", vision: true },
  { id: "doubao-seed-2-0-lite-260428", kind: "chat", vision: true },
  { id: "doubao-seed-2-0-mini-260428", kind: "chat", vision: true },
  { id: "deepseek-v4-1-flash-261214", kind: "chat", vision: true },
  { id: "deepseek-v4-pro-ga-260813", kind: "chat", vision: false },
  { id: "glm-5-4-261123", kind: "chat", vision: true },
  { id: "kimi-k3-2-flash-261221", kind: "chat", vision: true },
  { id: "doubao-seedream-5-5-261028", kind: "image" },
  { id: "doubao-seedream-5-0-pro-260628", kind: "image" },
  { id: "doubao-seedream-5-0-flash-260915", kind: "image" },
  { id: "doubao-seedream-4-0-260415", kind: "image" },
  { id: "doubao-seedance-2-6-261215", kind: "video" },
  { id: "doubao-seedance-2-5-260628", kind: "video" },
  { id: "doubao-seedance-2-0-260128", kind: "video" },
  { id: "doubao-seedance-2-0-fast-260128", kind: "video" },
  { id: "doubao-embedding-vision-251215", kind: "embedding" }
];

const ARK_PLAN_MODELS = [
  { id: "doubao-seedream-5.0-pro", kind: "image" },
  { id: "doubao-seedream-5.0-flash", kind: "image" },
  { id: "doubao-seedream-5.5", kind: "image" },
  { id: "doubao-seedance-2.0", kind: "video" },
  { id: "doubao-seedance-2.5", kind: "video" }
];

function isArk(baseUrl, providerName = "") {
  try {
    const h = new URL(baseUrl).hostname;
    if (/(^|\.)volces\.com$/i.test(h)) return true;
  } catch {}
  return /火山|volc|ark|豆包/i.test(providerName);
}

export function classifyModel(id, meta = {}) {
  const name = String(id || "").toLowerCase();
  const domain = String(meta.domain || "").toLowerCase();
  const outs = (meta.outputModalities || []).map((x) => String(x).toLowerCase());
  const ins = (meta.inputModalities || []).map((x) => String(x).toLowerCase());
  const methods = (meta.methods || []).map((x) => String(x).toLowerCase());
  let kind = "chat";
  if (domain === "embedding" || outs.includes("embedding") || methods.includes("embedcontent") || /embed|bge-|e5-|gte-/.test(name)) kind = "embedding";
  else if (domain === "videogeneration" || outs.includes("video") || /seedance|kling|sora|veo|video|wan[0-9.]*-?(t2v|i2v)|t2v|i2v|hailuo|cogvideo/.test(name)) kind = "video";
  else if (domain === "imagegeneration" || (outs.includes("image") && !outs.includes("text")) || /seedream|dall-e|gpt-image|flux|stable-diffusion|sdxl|imagen|image|kolors|cogview|janus/.test(name)) kind = "image";
  else if (domain === "3dgeneration" || domain === "audio" || /tts|whisper|audio|speech|3d/.test(name)) kind = "other";
  let vision = false;
  if (kind === "chat") {
    if (domain === "vlm" || ins.includes("image")) vision = true;
    else if (/(^|[-_\/.])vl([-_\/.]|$)|vision|-v$|gpt-4o|gpt-4\.1|gpt-5|gemini|claude|qwen.*vl|doubao-seed-2|doubao-1[.-]5-vision|llava|pixtral/.test(name)) vision = true;
    if (meta.vision === false) vision = false;
    if (meta.vision === true) vision = true;
  }
  return { kind, vision };
}

function tagsFor(c) {
  if (c.kind === "embedding") return ["向量模型（不可用于对话）"];
  if (c.kind === "image") return ["生图"];
  if (c.kind === "video") return ["生视频"];
  if (c.kind === "other") return ["其他（音频/3D 等）"];
  return c.vision ? ["对话", "视觉"] : ["对话"];
}

async function getJson(url, headers) {
  let res;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
  } catch (err) {
    const e = new Error("无法连接 " + url.replace(/key=[^&]+/, "key=***") + "：" + (err.cause?.code || err.message) + "。请检查 Base URL 和网络。");
    e.status = 0;
    throw e;
  }
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  return { res, json, text };
}

function listError(status, providerText) {
  if (status === 401 || status === 403) return "API Key 错误或没有权限（HTTP " + status + "）。请检查 API Key 是否正确，以及是否与 Base URL 对应。";
  if (status === 404 || status === 405) return "该地址不支持列出模型（HTTP " + status + "）。可以手动填写模型标识。";
  if (status === 429) return "请求过于频繁（HTTP 429），请稍后重试。";
  if (status >= 500) return "服务商返回服务端错误（HTTP " + status + "）。请稍后重试，或手动填写模型标识。";
  return "获取模型列表失败（HTTP " + status + "）" + (providerText ? "：" + providerText.slice(0, 200) : "") + "。可以手动填写模型标识。";
}

function extractList(json) {
  if (Array.isArray(json)) return json;
  if (Array.isArray(json?.data)) return json.data;
  if (Array.isArray(json?.models)) return json.models;
  return [];
}

export async function detectModels({ baseUrl, apiKey, providerType, providerName, id }) {
  const urlError = validateBaseUrl(baseUrl);
  if (urlError) return { ok: false, error: urlError };
  const base = normalizeBaseUrl(baseUrl);
  let key = String(apiKey || "");
  if (!key && id) {
    const saved = getModels().find((m) => m.id === id);
    if (saved?.apiKey) key = saved.apiKey;
  }
  const type = providerType || "openai";
  const ark = isArk(base, providerName);
  let url;
  const headers = {};
  if (type === "anthropic") {
    url = base.replace(/\/v1$/, "") + "/v1/models?limit=1000";
    if (key) headers["x-api-key"] = key;
    headers["anthropic-version"] = "2023-06-01";
  } else if (type === "gemini") {
    url = base + "/models?pageSize=1000" + (key ? "&key=" + encodeURIComponent(key) : "");
  } else {
    url = base + "/models";
    if (key) headers.Authorization = "Bearer " + key;
  }

  const curated = () => {
    const plan = /\/api\/plan\//.test(base);
    const list = [...(plan ? ARK_PLAN_MODELS : []), ...ARK_CURATED_MODELS];
    const seen = new Set();
    return list.filter((m) => (seen.has(m.id) ? false : seen.add(m.id))).map((m) => ({ id: m.id, kind: m.kind, vision: Boolean(m.vision), tags: tagsFor({ kind: m.kind, vision: m.vision }) }));
  };

  let result;
  try {
    result = await getJson(url, headers);
    // Ollama: /v1/models may be missing on old versions; fall back to native /api/tags.
    if (!result.res.ok && /11434|ollama/i.test(base)) {
      const alt = await getJson(base.replace(/\/v1$/, "") + "/api/tags", {});
      if (alt.res.ok) result = alt;
    }
  } catch (err) {
    if (ark) return { ok: true, source: "curated", models: curated(), count: curated().length, hint: err.message + " 已显示火山方舟常用模型列表，请以方舟控制台中的 Model ID / Endpoint ID 为准。" };
    return { ok: false, error: err.message };
  }

  if (!result.res.ok) {
    const providerText = result.json?.error?.message || result.json?.message || result.text || "";
    const msg = listError(result.res.status, providerText);
    if (ark) {
      const models = curated();
      const keyBad = result.res.status === 401 || result.res.status === 403;
      return {
        ok: !keyBad, source: "curated", models, count: models.length,
        ...(keyBad ? { error: msg } : {}),
        hint: (keyBad ? "" : msg + " ") + "已附上火山方舟常用模型列表。Agent Plan 的模型 ID 可能与普通方舟不同（如 doubao-seedream-5.0-pro），请从方舟控制台复制 Model ID 或 Endpoint ID。"
      };
    }
    return { ok: false, error: msg };
  }

  const raw = extractList(result.json);
  const models = [];
  const seen = new Set();
  for (const item of raw) {
    let mid = typeof item === "string" ? item : (item.id || item.name || item.model);
    if (!mid) continue;
    mid = String(mid).replace(/^models\//, "");
    if (seen.has(mid)) continue;
    seen.add(mid);
    const meta = typeof item === "object" ? {
      domain: item.domain,
      outputModalities: item.modalities?.output_modalities || item.architecture?.output_modalities,
      inputModalities: item.modalities?.input_modalities || item.architecture?.input_modalities,
      methods: item.supportedGenerationMethods
    } : {};
    if (Array.isArray(item?.capabilities)) {
      // ignore
    }
    const c = classifyModel(mid + " " + (item?.displayName || item?.display_name || ""), meta);
    // classify on id primarily; display name appended may add noise but ok
    const c2 = classifyModel(mid, meta);
    const chosen = c2.kind !== "chat" ? c2 : c;
    models.push({ id: mid, name: item?.displayName || item?.display_name || "", kind: chosen.kind, vision: chosen.vision, tags: tagsFor(chosen) });
  }
  models.sort((a, b) => a.id.localeCompare(b.id));
  if (!models.length) {
    if (ark) {
      const c = curated();
      return { ok: true, source: "curated", models: c, count: c.length, hint: "接口没有返回模型。已显示火山方舟常用模型列表，请以方舟控制台中的 Model ID / Endpoint ID 为准。" };
    }
    return { ok: false, error: "接口返回的模型列表为空。可以手动填写模型标识。" };
  }
  return { ok: true, source: "remote", models, count: models.length };
}

export function registerModelDetectRoute(app) {
  app.post("/api/models/detect", async (req, res) => {
    try {
      const out = await detectModels(req.body || {});
      res.status(out.ok ? 200 : 400).json(out);
    } catch (err) {
      res.status(500).json({ ok: false, error: "获取模型失败：" + err.message });
    }
  });
}
