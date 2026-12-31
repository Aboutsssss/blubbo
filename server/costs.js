import fs from "node:fs";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { DATA_DIR, readJson, writeJson, uid, getModels, getConversations } from "./store.js";
import { pushNotification } from "./notifications.js";

const als = new AsyncLocalStorage();
export const withCostContext = (context, fn) => als.run({ ...(als.getStore() || {}), ...context }, fn);
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
const round = (n) => Math.round(n * 1e8) / 1e8;

const p = (id, provider, model, input, output, cached, tiers) => ({ id, provider, model, input, output, cached, estimated: true, ...(tiers ? { tiers } : {}) });
export const DEFAULT_PRICES = [
  p("ds-flash", "deepseek", "deepseek-flash", 2, 8, 0.04),
  p("ds-v4-flash", "deepseek", "deepseek-v4-flash", 2, 8, 0.04),
  p("ds-v4-flash-vision", "deepseek", "deepseek-v4-flash-vision-exp", 2, 8, 0.04),
  p("ds-v4-pro", "deepseek", "deepseek-v4-pro", 9, 27, 0.3),
  p("ark-22-turbo", "ark", "doubao-seed-2-2-turbo", 3, 15, 0.15),
  p("ark-21-pro", "ark", "doubao-seed-2-1-pro", 6, 30, 1.2),
  p("ark-21-lite", "ark", "doubao-seed-2-1-lite", 0.8, 2.7, 0.16),
  p("ark-21-turbo", "ark", "doubao-seed-2-1-turbo", 3, 15, 0.6),
  p("ark-20-pro", "ark", "doubao-seed-2-0-pro", 3.2, 16, 0.64, [{ above: 32000, input: 4.8, output: 24, cached: 0.96 }, { above: 128000, input: 9.6, output: 48, cached: 1.92 }]),
  p("ark-20-lite", "ark", "doubao-seed-2-0-lite", 0.6, 3.6, 0.12, [{ above: 32000, input: 0.9, output: 5.4, cached: 0.18 }, { above: 128000, input: 1.8, output: 10.8, cached: 0.36 }]),
  p("ark-20-mini", "ark", "doubao-seed-2-0-mini", 0.2, 2, 0.04, [{ above: 32000, input: 0.4, output: 4, cached: 0.08 }, { above: 128000, input: 0.8, output: 8, cached: 0.16 }]),
  p("ark-ds-flash", "ark", "deepseek-v4-1-flash", 2, 8, 0.04),
  p("ark-ds-pro", "ark", "deepseek-v4-pro", 9, 27, 0.3),
  p("ark-glm", "ark", "glm-5-4", 8, 28, 2),
  p("ark-kimi", "ark", "kimi-k3-2-flash", 2, 8, 0.04)
];

export function getCostSettings() {
  const saved = fs.existsSync(path.join(DATA_DIR, "cost-settings.json")) ? strictRead("cost-settings.json") : {};
  return { monthlyLimit: 0, action: "warn", warnPercent: 80, prices: structuredClone(DEFAULT_PRICES), ...saved };
}

function strictRead(name) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), "utf8")); }
  catch { throw fail("费用数据文件 " + name + " 无法读取", 500); }
}

function priceNumber(v, label, nullable = false) {
  if (nullable && (v === null || v === undefined || v === "")) return null;
  if (v === "" || v === null || v === undefined || typeof v === "boolean") throw fail(label + "必须是非负数字");
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 10000000) throw fail(label + "必须是非负数字");
  return n;
}

export function saveCostSettings(b = {}) {
  const prev = getCostSettings();
  const next = { ...prev };
  if (b.monthlyLimit !== undefined) next.monthlyLimit = priceNumber(b.monthlyLimit, "每月上限");
  if (b.action !== undefined) {
    if (!["warn", "stop"].includes(b.action)) throw fail("达到上限后的处理方式无效");
    next.action = b.action;
  }
  if (b.warnPercent !== undefined) {
    const n = priceNumber(b.warnPercent, "提醒比例");
    if (n < 1 || n > 100) throw fail("提醒比例必须在 1% 到 100% 之间");
    next.warnPercent = n;
  }
  if (b.prices !== undefined) {
    if (!Array.isArray(b.prices) || b.prices.length > 500) throw fail("价格表无效或超过 500 条");
    const seen = new Set();
    next.prices = b.prices.map((r) => {
      if (!r || typeof r !== "object") throw fail("价格条目无效");
      const model = String(r.model || "").trim();
      if (!model || model.length > 200) throw fail("请填写模型名称（最多 200 个字符）");
      const provider = r.provider || "any";
      if (!["any", "deepseek", "ark"].includes(provider)) throw fail("价格表中的服务商无效");
      const key = provider + ":" + normalize(model);
      if (seen.has(key)) throw fail("价格表中有重复的模型：" + model);
      seen.add(key);
      const row = {
        id: typeof r.id === "string" && r.id ? r.id.slice(0, 100) : uid("price"),
        model, provider,
        input: priceNumber(r.input, model + " 的输入价格"),
        output: priceNumber(r.output, model + " 的输出价格"),
        cached: priceNumber(r.cached, model + " 的缓存价格", true),
        estimated: Boolean(r.estimated)
      };
      if (Array.isArray(r.tiers) && r.tiers.length) {
        if (r.tiers.length > 10) throw fail("分段价格过多");
        row.tiers = r.tiers.map((t) => ({
          above: priceNumber(t.above, "分段长度"),
          input: priceNumber(t.input, model + " 的输入价格"),
          output: priceNumber(t.output, model + " 的输出价格"),
          cached: priceNumber(t.cached, model + " 的缓存价格", true)
        })).sort((x, y) => x.above - y.above);
      }
      return row;
    });
  }
  writeJson("cost-settings.json", next);
  return next;
}

function normalize(s) { return String(s || "").trim().toLowerCase().replaceAll(".", "-").replaceAll("_", "-"); }
function hostOf(url) { try { return new URL(url).hostname.toLowerCase(); } catch { return ""; } }
function providerOf(m) {
  const h = hostOf(m?.baseUrl);
  if (/(^|\.)deepseek\.com$/.test(h)) return "deepseek";
  if (/(^|\.)(volces\.com|volcengineapi\.com)$/.test(h)) return "ark";
  return "any";
}
function isLocal(m) {
  if (!m?.baseUrl) return false;
  try {
    const u = new URL(m.baseUrl);
    return (["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) && u.port === "11434");
  } catch { return false; }
}

export function findPrice(entry, prices) {
  const name = normalize(entry.model);
  const provider = entry.provider || "any";
  let best = null, bestScore = -1;
  for (const r of prices) {
    const q = normalize(r.model);
    let score = -1;
    if (q === name) score = 1000;
    else if (q.endsWith("*") && name.startsWith(q.slice(0, -1))) score = 100 + q.length;
    else if (name.startsWith(q + "-") && /^(-ga)?-\d{4,8}$/.test(name.slice(q.length))) score = 500 + q.length;
    if (score < 0 && name.includes("/")) {
      const short = name.slice(name.lastIndexOf("/") + 1);
      if (q === short) score = 300;
    }
    if (score < 0) continue;
    if (r.provider !== "any" && provider !== "any" && r.provider !== provider) {
      // The official provider should override a generic row, never use another official provider's row.
      continue;
    }
    if (r.provider === provider) score += 20;
    if (r.provider === "any") score += 10;
    if (provider === "any" && r.provider === "deepseek") score += 5;
    if (score > bestScore) { best = r; bestScore = score; }
  }
  return best;
}

function calculate(e, settings) {
  const price = findPrice(e, settings.prices);
  if (!price) {
    if (e.local) return { cost: 0, priced: true, estimated: false };
    return { cost: 0, priced: false, estimated: true };
  }
  let rates = price;
  for (const t of price.tiers || []) if (e.promptTokens > t.above) rates = t;
  const input = num(e.promptTokens);
  const cached = Math.min(input, num(e.cachedTokens));
  const cacheRate = rates.cached === null || rates.cached === undefined ? rates.input : rates.cached;
  return {
    cost: ((input - cached) * rates.input + cached * cacheRate + num(e.completionTokens) * rates.output) / 1000000,
    priced: true,
    estimated: Boolean(price.estimated || e.estimated)
  };
}

function modelEntry(m = {}) {
  return {
    modelId: m?.id || "",
    model: String(m?.modelName || m?.displayName || "未知模型"),
    displayName: String(m?.displayName || m?.modelName || "未知模型"),
    provider: providerOf(m),
    local: isLocal(m)
  };
}

let cache = null;
function ledger() {
  const file = path.join(DATA_DIR, "cost-usage.json");
  if (!fs.existsSync(file)) {
    const models = getModels();
    const old = fs.existsSync(path.join(DATA_DIR, "usage.json")) ? readJson("usage.json", []) : [];
    const entries = (Array.isArray(old) ? old : []).map((u) => {
      const m = models.find((x) => x.id === u.modelId);
      return {
        ...(m ? modelEntry(m) : { modelId: u.modelId || "", model: String(u.modelName || "未知模型"), displayName: String(u.modelName || "未知模型"), provider: "any", local: false }),
        id: u.id || uid("cost"), createdAt: u.createdAt || new Date().toISOString(),
        conversationId: u.conversationId || "", source: u.source || "chat",
        promptTokens: num(u.promptTokens), completionTokens: num(u.completionTokens),
        cachedTokens: num(u.cachedTokens), estimated: Boolean(u.estimated)
      };
    });
    writeLedger(entries);
    return entries;
  }
  const st = fs.statSync(file);
  const sig = st.ino + ":" + st.mtimeMs + ":" + st.size;
  if (cache && cache.file === file && cache.sig === sig) return cache.entries;
  const entries = strictRead("cost-usage.json");
  if (!Array.isArray(entries)) throw fail("费用记录文件无效", 500);
  cache = { file, sig, entries };
  return entries;
}
function writeLedger(entries) {
  writeJson("cost-usage.json", entries);
  cache = null;
}
export function initCostLedger() { ledger(); }

export function monthOf(date = new Date()) {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  return new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 7);
}
const empty = () => ({ cost: 0, requests: 0, promptTokens: 0, completionTokens: 0, unpricedRequests: 0, estimated: false });
function add(t, e, c) {
  t.cost += c.cost; t.requests++;
  t.promptTokens += num(e.promptTokens); t.completionTokens += num(e.completionTokens);
  if (!c.priced) t.unpricedRequests++;
  if (c.estimated) t.estimated = true;
}
function done(t) { return { ...t, cost: round(t.cost) }; }

function monthlyTotal(settings = getCostSettings(), month = monthOf()) {
  let total = 0;
  for (const e of ledger()) if (monthOf(e.createdAt) === month) total += calculate(e, settings).cost;
  return total;
}

export function costSummary({ month = "", conversationId = "" } = {}) {
  const current = monthOf();
  month = month || current;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw fail("月份格式应为 YYYY-MM");
  const settings = getCostSettings();
  const monthly = empty(), conversation = empty(), now = empty();
  const byModel = new Map(), byConv = new Map();
  const months = new Set([current]);
  for (const e of ledger()) {
    const m = monthOf(e.createdAt);
    if (m) months.add(m);
    if (m !== month && m !== current && e.conversationId !== conversationId) continue;
    const c = calculate(e, settings);
    if (m === current) add(now, e, c);
    if (conversationId && e.conversationId === conversationId) add(conversation, e, c);
    if (m === month) {
      add(monthly, e, c);
      const k = [e.provider, e.model].join(":");
      if (!byModel.has(k)) byModel.set(k, { ...empty(), model: e.model, displayName: e.displayName, provider: e.provider });
      add(byModel.get(k), e, c);
      const id = e.conversationId || "";
      if (!byConv.has(id)) byConv.set(id, { ...empty(), conversationId: id });
      add(byConv.get(id), e, c);
    }
  }
  const convs = getConversations();
  const titles = new Map(convs.map((c) => [c.id, c.title || "未命名对话"]));
  const limit = settings.monthlyLimit;
  const percent = limit > 0 ? now.cost / limit * 100 : 0;
  const models = getModels().filter((m) => !m.modelType || m.modelType === "chat").map((m) => {
    const e = modelEntry(m);
    const price = findPrice(e, settings.prices);
    return { id: m.id, model: e.model, displayName: e.displayName, provider: e.provider, priced: Boolean(price || e.local), freeLocal: Boolean(!price && e.local) };
  });
  return {
    currency: "CNY", month, currentMonth: current, months: [...months].sort().reverse(),
    monthly: done(monthly), conversation: done(conversation), current: done(now),
    limit, action: settings.action, warnPercent: settings.warnPercent,
    percent: Math.round(percent * 10) / 10,
    warning: limit > 0 && percent >= settings.warnPercent,
    reached: limit > 0 && now.cost >= limit,
    byModel: [...byModel.values()].map(done).sort((a, b) => b.cost - a.cost),
    byConversation: [...byConv.values()].map((x) => ({ ...done(x), title: x.conversationId ? (titles.get(x.conversationId) || "已删除的对话") : "未关联对话" })).sort((a, b) => b.cost - a.cost),
    models
  };
}

export function checkCostLimit() {
  const s = getCostSettings();
  if (s.monthlyLimit > 0 && s.action === "stop") {
    const total = monthlyTotal(s);
    if (total >= s.monthlyLimit) {
      throw Object.assign(new Error("已达到本月费用上限（¥" + total.toFixed(4) + " / ¥" + s.monthlyLimit.toFixed(2) + "），已停止新的模型请求。可以在 设置 → 费用 中提高或关闭上限。"), { status: 402, code: "COST_LIMIT" });
    }
  }
}

let notified = "";
function record(entry) {
  const entries = ledger();
  writeLedger([...entries, entry]);
  const s = getCostSettings();
  if (s.monthlyLimit > 0) {
    const total = monthlyTotal(s);
    const level = total >= s.monthlyLimit ? "reached" : total >= s.monthlyLimit * s.warnPercent / 100 ? "warning" : "";
    const key = monthOf() + ":" + level + ":" + s.monthlyLimit;
    if (level && notified !== key) {
      notified = key;
      pushNotification({
        title: level === "reached" ? "已达到每月费用上限" : "本月费用接近上限",
        body: "本月估算费用 ¥" + total.toFixed(4) + "，上限 ¥" + s.monthlyLimit.toFixed(2) + "。",
        kind: "cost", conversationId: entry.conversationId || null
      });
    }
  }
}

export function estimateRequestTokens(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? "", (k, v) => k === "dataUrl" || k === "images" ? undefined : v) || "";
  let cjk = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0x3000 && c <= 0x9fff) cjk++;
  }
  return Math.ceil(cjk + (text.length - cjk) / 4);
}

export function assignCostConversation(receipt, conversationId) {
  if (!receipt?.id || !conversationId) return;
  const entries = ledger().map((e) => e.id === receipt.id ? { ...e, conversationId } : e);
  writeLedger(entries);
}

export async function trackCompletion(opts, invoke) {
  checkCostLimit();
  initCostLedger();
  const ctx = als.getStore() || {};
  let usage = null, output = "", reasoning = "";
  const wrapped = {
    ...opts,
    onUsage(u) { usage = u; opts.onUsage?.(u); },
    onDelta(d, ...rest) { if (typeof d === "string") output += d; return opts.onDelta?.(d, ...rest); },
    onReasoning(d, ...rest) { if (typeof d === "string") reasoning += d; return opts.onReasoning?.(d, ...rest); }
  };
  let result, failed = false, failure;
  try { result = await invoke(wrapped); }
  catch (e) { failed = true; failure = e; }
  if (!failed || usage || output || reasoning) {
    const reported = usage && (num(usage.promptTokens) + num(usage.completionTokens) > 0);
    const imageCount = (opts.messages || []).reduce((n, m) => n + (Array.isArray(m?.images) ? m.images.length : 0), 0);
    const promptTokens = reported ? num(usage.promptTokens) : estimateRequestTokens({ system: opts.systemPrompt || "", messages: opts.messages || [], tools: opts.tools || [] }) + imageCount * 1000;
    const completionTokens = reported ? num(usage.completionTokens) : estimateRequestTokens((result?.content || output || "") + (result?.reasoningContent || reasoning || "") + (result?.toolCalls?.length ? JSON.stringify(result.toolCalls) : ""));
    const entry = {
      id: uid("cost"), createdAt: new Date().toISOString(), ...modelEntry(opts.model || {}),
      conversationId: opts.billingConversationId || ctx.conversationId || "",
      source: opts.billingSource || ctx.source || "chat",
      promptTokens, completionTokens, cachedTokens: reported ? num(usage.cachedTokens) : 0,
      estimated: !reported, failed
    };
    try {
      record(entry);
      if (opts.billingReceipt) opts.billingReceipt.id = entry.id;
    } catch (e) {
      console.error("Failed to record model cost:", e.message);
      if (!failed) throw e;
    }
  }
  if (failed) throw failure;
  return result;
}

export function registerCostRoutes(app) {
  initCostLedger();
  const route = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); }
    catch (e) { if (!res.headersSent) res.status(e.status || 400).json({ error: e.message }); }
  };
  app.get("/api/costs", route((req) => costSummary({ month: String(req.query.month || ""), conversationId: String(req.query.conversationId || "") })));
  app.get("/api/costs/settings", route(() => getCostSettings()));
  app.put("/api/costs/settings", route((req) => saveCostSettings(req.body || {})));
  app.get("/api/costs/defaults", route(() => DEFAULT_PRICES));
}
