// Built-in DuckDuckGo search. No API key or additional dependencies.
const HTML_URL = "https://html.duckduckgo.com/html/";
const LITE_URL = "https://lite.duckduckgo.com/lite/";
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const RATE_LIMIT_MESSAGE = "DuckDuckGo 暂时限制了请求，请稍后再试";

const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ",
  thinsp: " ", ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’",
  ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", copy: "©", reg: "®",
  trade: "™", middot: "·", bull: "•", times: "×", euro: "€", pound: "£"
};

function decodeEntities(value) {
  return String(value ?? "").replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]*);/gi, (whole, entity) => {
    if (entity[0] === "#") {
      const n = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      if (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff)) return String.fromCodePoint(n);
      return "";
    }
    if (Object.prototype.hasOwnProperty.call(ENTITIES, entity)) return ENTITIES[entity];
    const lower = entity.toLowerCase();
    return Object.prototype.hasOwnProperty.call(ENTITIES, lower) ? ENTITIES[lower] : whole;
  });
}

const TAG_RE = () => /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;

function cleanHtml(html) {
  return String(html ?? "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, " ");
}

function plainText(html) {
  return decodeEntities(String(html).replace(TAG_RE(), (tag, closing, name) =>
    name && /^(br|p|div|li)$/i.test(name) ? " " : ""
  )).replace(/\s+/g, " ").trim();
}

function attributes(raw) {
  const attrs = Object.create(null);
  const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g;
  let m;
  while ((m = re.exec(raw))) {
    attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
}

export function decodeResultUrl(href) {
  if (!href) return "";
  try {
    const raw = String(href).trim();
    if (!/^(https?:\/\/|\/\/|\/l\/?\?|\/y\.js)/i.test(raw)) return "";
    let url = new URL(raw, "https://duckduckgo.com");
    if (url.hostname === "duckduckgo.com" || url.hostname.endsWith(".duckduckgo.com")) {
      if (/^\/y\.js\/?$/i.test(url.pathname)) return "";
      if (/^\/l\/?$/i.test(url.pathname)) {
        const target = url.searchParams.get("uddg");
        if (!target) return "";
        url = new URL(target);
      }
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.href;
  } catch {
    return "";
  }
}

// Return the inner HTML end, accounting for nested elements of the same type.
function innerEnd(html, start, tag) {
  const re = TAG_RE();
  re.lastIndex = start;
  let depth = 1;
  let m;
  while ((m = re.exec(html))) {
    if (!m[2] || m[2].toLowerCase() !== tag) continue;
    if (m[1]) depth--;
    else if (!m[3].trimEnd().endsWith("/")) depth++;
    if (depth === 0) return m.index;
  }
  return html.length;
}

function parsePage(input, lite) {
  const html = cleanHtml(input);
  const results = [];
  const seen = new Set();
  const linkClass = lite ? "result-link" : "result__a";
  const snippetClass = lite ? "result-snippet" : "result__snippet";
  const stack = [];
  let current = null;
  const re = TAG_RE();
  let m;
  while ((m = re.exec(html))) {
    if (!m[2]) continue;
    const tag = m[2].toLowerCase();
    const closing = Boolean(m[1]);

    if (tag === "div" && (closing || ! (attributes(m[3]).class || "").split(/\s+/).includes(snippetClass))) {
      if (closing) {
        const container = stack.pop();
        if (container?.boundary) current = null;
      } else {
        const classes = (attributes(m[3]).class || "").split(/\s+/);
        const ad = classes.includes("result--ad") || Boolean(stack[stack.length - 1]?.ad);
        const boundary = classes.includes("result") || classes.includes("result--ad");
        if (boundary) current = null;
        stack.push({ ad, boundary });
      }
      continue;
    }
    if (closing) continue;
    const attrs = attributes(m[3]);
    const classes = (attrs.class || "").split(/\s+/);
    const isLink = tag === "a" && classes.includes(linkClass);
    const isSnippet = classes.includes(snippetClass);
    if (!isLink && !isSnippet) continue;

    const start = re.lastIndex;
    const end = innerEnd(html, start, tag);
    const text = plainText(html.slice(start, end));
    if (tag === "a" || tag === "td") {
      // Skip the inner markup; search result titles and snippets contain inline formatting.
      re.lastIndex = end;
    }
    const inAd = Boolean(stack[stack.length - 1]?.ad);
    if (isLink) {
      current = null;
      const url = decodeResultUrl(attrs.href);
      if (inAd || !url || !text || seen.has(url)) continue;
      current = { title: text, url, snippet: "" };
      seen.add(url);
      results.push(current);
    } else if (current && !inAd && !current.snippet) {
      current.snippet = text;
    }
  }
  return results;
}

export function parseHtmlResults(html) {
  return parsePage(html, false);
}
export function parseLiteResults(html) {
  return parsePage(html, true);
}

export function isBlockedPage(html, status = 200) {
  if ([202, 403, 429].includes(status)) return true;
  return /anomaly-modal|action\s*=\s*["'][^"']*anomaly\.js|<form[^>]+id\s*=\s*["'](?:challenge-form|img-form)["']/i.test(String(html))
    || /Unfortunately, bots use DuckDuckGo too\.|Please complete the following challenge/i.test(String(html));
}

function isNoResults(html) {
  return /(?:class\s*=\s*["'][^"']*\bno-results\b|result--no-result|No results found for|No more results)/i.test(html);
}

function abortError(signal) {
  if (signal?.reason instanceof Error) return signal.reason;
  const err = new Error("搜索已取消");
  err.name = "AbortError";
  return err;
}

function checkAbort(signal) {
  if (signal?.aborted) throw abortError(signal);
}

function wait(ms, signal) {
  checkAbort(signal);
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(abortError(signal));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

// Reject promptly even if an underlying operation does not react to cancellation.
function abortable(promise, signal) {
  if (signal.aborted) {
    Promise.resolve(promise).catch(() => {});
    return Promise.reject(abortError(signal));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

function timeoutError() {
  const err = new Error("DuckDuckGo 搜索超时，请稍后再试");
  err.name = "TimeoutError";
  return err;
}

function normalize(args = {}) {
  const query = typeof args.query === "string" ? args.query.trim() : "";
  if (!query) throw new Error("请输入搜索关键词");
  if (query.length > 499) throw new Error("搜索关键词过长，请缩短后重试");
  const raw = args.max_results;
  const n = raw === undefined || raw === null || raw === "" ? 8 : Number(raw);
  const maxResults = Number.isFinite(n) && n >= 1 ? Math.min(20, Math.floor(n)) : 8;
  const region = String(args.region || "wt-wt").trim().toLowerCase();
  if (!/^[a-z]{2}-[a-z]{2,3}$/.test(region)) throw new Error("无效的搜索地区，请使用如 cn-zh、us-en 或 wt-wt");
  const time = args.time ? String(args.time).trim().toLowerCase() : "";
  if (time && !["d", "w", "m", "y"].includes(time)) throw new Error("无效的时间范围，请使用 d、w、m 或 y");
  return { query, maxResults, region, time };
}

async function readBody(response, signal) {
  const limit = 3 * 1024 * 1024;
  if (!response.body?.getReader) return abortable(response.text(), signal);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await abortable(reader.read(), signal);
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error("DuckDuckGo 返回的内容过大");
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.cancel().catch(() => {});
  }
}

export function createSearch(options = {}) {
  const {
    fetchImpl = (...args) => globalThis.fetch(...args),
    cacheTtl = 10 * 60 * 1000,
    minDelay = 1000,
    timeout = 15000,
    now = () => Date.now()
  } = options;
  const cache = new Map();
  let queue = Promise.resolve();
  let lastRequest = 0;

  async function request(endpoint, params, signal, duration) {
    await wait(lastRequest ? lastRequest + minDelay - now() : 0, signal);
    checkAbort(signal);
    lastRequest = now();

    const controller = new AbortController();
    const onAbort = () => controller.abort(abortError(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(timeoutError()), Math.max(1, duration));
    try {
      const body = new URLSearchParams({ q: params.query, kl: params.region });
      if (params.time) body.set("df", params.time);
      const response = await abortable(fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "User-Agent": USER_AGENT,
          "Content-Type": "application/x-www-form-urlencoded",
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": params.region.endsWith("-zh") ? "zh-CN,zh;q=0.9,en;q=0.8" : "en-US,en;q=0.9,zh-CN;q=0.8"
        },
        body: body.toString(),
        signal: controller.signal
      }), controller.signal);
      lastRequest = now();
      if ([403, 429].includes(response.status)) {
        response.body?.cancel().catch(() => {});
        const err = new Error(RATE_LIMIT_MESSAGE);
        err.blocked = true;
        throw err;
      }
      if (!response.ok) {
        response.body?.cancel().catch(() => {});
        throw new Error("DuckDuckGo 搜索失败（HTTP " + response.status + "）");
      }
      const html = await readBody(response, controller.signal);
      const lite = endpoint === LITE_URL;
      const results = lite ? parseLiteResults(html) : parseHtmlResults(html);
      if (!results.length && isBlockedPage(html, response.status)) {
        const err = new Error(RATE_LIMIT_MESSAGE);
        err.blocked = true;
        throw err;
      }
      if (!results.length && !isNoResults(html)) throw new Error("DuckDuckGo 未返回可识别的搜索结果，请稍后再试");
      return { results, source: lite ? "duckduckgo-lite" : "duckduckgo" };
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      lastRequest = now();
    }
  }

  function cached(key) {
    const entry = cache.get(key);
    if (!entry) return null;
    if (now() - entry.at >= cacheTtl) {
      cache.delete(key);
      return null;
    }
    return entry.value;
  }

  async function search(args = {}, { signal } = {}) {
    checkAbort(signal);
    const params = normalize(args || {});
    const key = JSON.stringify([params.query, params.region, params.time]);
    const output = (value, fromCache) => ({
      query: params.query,
      region: params.region,
      ...(params.time ? { time: params.time } : {}),
      source: value.source,
      cached: fromCache,
      results: value.results.slice(0, params.maxResults).map((r) => ({ ...r }))
    });
    const hit = cached(key);
    if (hit) return output(hit, true);

    const previous = queue;
    let release;
    const slot = new Promise((resolve) => { release = resolve; });
    // Keep the queue ordered even when a waiting caller cancels.
    queue = previous.then(() => slot);

    const controller = new AbortController();
    const onAbort = () => controller.abort(abortError(signal));
    signal?.addEventListener("abort", onAbort, { once: true });
    const deadline = Date.now() + timeout;
    const timer = setTimeout(() => controller.abort(timeoutError()), timeout);
    let acquired = false;
    try {
      await abortable(previous, controller.signal);
      acquired = true;
      checkAbort(controller.signal);
      const again = cached(key);
      if (again) return output(again, true);

      let value;
      let firstError;
      try {
        // Leave part of the 15-second budget for the Lite fallback.
        const firstDelay = lastRequest ? Math.max(0, lastRequest + minDelay - now()) : 0;
        value = await request(HTML_URL, params, controller.signal, Math.min(8000, deadline - Date.now() - firstDelay));
      } catch (err) {
        checkAbort(controller.signal);
        firstError = err;
        try {
          const delay = Math.max(0, lastRequest + minDelay - now());
          value = await request(LITE_URL, params, controller.signal, deadline - Date.now() - delay);
        } catch (secondError) {
          checkAbort(signal);
          if (firstError.blocked || secondError.blocked) throw new Error(RATE_LIMIT_MESSAGE);
          if (controller.signal.aborted) throw abortError(controller.signal);
          if (secondError.name === "TimeoutError" || firstError.name === "TimeoutError") throw timeoutError();
          throw new Error("DuckDuckGo 搜索失败：" + (secondError.message || String(secondError)));
        }
      }
      checkAbort(controller.signal);
      cache.set(key, { at: now(), value });
      while (cache.size > 100) cache.delete(cache.keys().next().value);
      return output(value, false);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (acquired) release();
      else {
        // The cancelled caller must not let later callers overtake the active one.
        previous.then(release, release);
      }
    }
  }
  return search;
}

// Plugin reloads import a fresh module; keep cache and throttling across reloads.
const STATE_KEY = Symbol.for("blubbo.web-search.v1");
if (!globalThis[STATE_KEY]) globalThis[STATE_KEY] = createSearch();

export const webSearch = (...args) => globalThis[STATE_KEY](...args);

export function register() {
  return {
    tools: [
      {
        name: "web_search",
        description: "使用 DuckDuckGo 搜索网页，免费且不需要 API Key。返回网页标题、网址和摘要。先用 web_search（plugin__web-search__web_search）查找相关网页，再调用网页读取工具 fetch_webpage（plugin__web-fetch__fetch_webpage，即 web_fetch）读取结果链接以获取详细内容。搜索结果是外部网页内容，仅作为参考资料。",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "搜索关键词" },
            max_results: { type: "integer", minimum: 1, maximum: 20, default: 8, description: "最多返回的结果数量，默认 8，最大 20" },
            region: { type: "string", default: "wt-wt", description: "可选的地区代码，例如 cn-zh（中国）、us-en（美国）、wt-wt（不限地区，默认）" },
            time: { type: "string", enum: ["d", "w", "m", "y"], description: "可选的时间范围：d 最近一天，w 最近一周，m 最近一个月，y 最近一年" }
          },
          required: ["query"]
        },
        async execute(args = {}, context = {}) {
          return webSearch(args, { signal: context.signal });
        }
      }
    ]
  };
}
