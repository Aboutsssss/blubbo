import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  createSearch, parseHtmlResults, parseLiteResults, decodeResultUrl,
  isBlockedPage, register, RATE_LIMIT_MESSAGE
} from "../server/default-plugins/web-search/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = (name) => fs.readFileSync(path.join(root, "dev", "fixtures", "duckduckgo-" + name + ".html"), "utf8");
const html = fixture("html");
const lite = fixture("lite");
const blocked = fixture("blocked");
const empty = fixture("empty");

// All requests are mocked.
globalThis.fetch = async () => { throw new Error("Live network is disabled in this test"); };

function make(responses, options = {}) {
  const calls = [];
  const search = createSearch({
    minDelay: 0,
    ...options,
    fetchImpl: async (url, init) => {
      calls.push({ url, init, at: Date.now() });
      const next = responses[Math.min(calls.length - 1, responses.length - 1)];
      if (typeof next === "function") return next(url, init);
      if (next instanceof Error) throw next;
      if (Array.isArray(next)) return new Response(next[1], { status: next[0] });
      return new Response(next, { status: 200, headers: { "content-type": "text/html" } });
    }
  });
  return { search, calls };
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-web-search-"));
let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log("✓ " + name);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  await test("HTML parser extracts results, decodes redirects and removes ads", () => {
    assert.deepEqual(parseHtmlResults(html), [
      { title: "Tavily Pricing & Plans", url: "https://www.tavily.com/pricing?plan=pro&lang=en", snippet: "Compare Tavily plans & credits. Read the “billing” details…" },
      { title: "Tavily Documentation", url: "https://docs.tavily.com/", snippet: "Developer documentation <API>." },
      { title: "价格说明 例子", url: "https://example.com/pricing-guide", snippet: "" },
      { title: "Direct comparison", url: "https://www.example.org/search?uddg=keep", snippet: "A nested comparison snippet." }
    ]);
  });

  await test("Lite parser extracts results and removes ads", () => {
    assert.deepEqual(parseLiteResults(lite), [
      { title: "Tavily Pricing", url: "https://www.tavily.com/pricing", snippet: "Find the right Tavily plan & pricing." },
      { title: "Tavily Docs", url: "https://docs.tavily.com/", snippet: "中文摘要 'API'" },
      { title: "Result without snippet", url: "https://example.net/", snippet: "" }
    ]);
  });

  await test("URL decoding and blocked-page detection", () => {
    assert.equal(decodeResultUrl("https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa%2520b"), "https://example.com/a%20b");
    assert.equal(decodeResultUrl("javascript:alert(1)"), "");
    assert.equal(decodeResultUrl("//duckduckgo.com/l/?uddg=file%3A%2F%2F%2Fetc%2Fpasswd"), "");
    assert.equal(isBlockedPage(blocked), true);
    assert.equal(isBlockedPage(html), false);
  });

  await test("Sends query, region and time; caches and expires", async () => {
    let clock = 100000;
    const { search, calls } = make([html], { now: () => clock });
    const first = await search({ query: "Tavily pricing", region: "us-en", time: "w", max_results: 2 });
    assert.equal(calls[0].url, "https://html.duckduckgo.com/html/");
    assert.equal(calls[0].init.method, "POST");
    assert.match(calls[0].init.headers["User-Agent"], /Mozilla\/5\.0/);
    assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[0].init.body)), { q: "Tavily pricing", kl: "us-en", df: "w" });
    assert.equal(first.results.length, 2);
    assert.equal(first.cached, false);
    const second = await search({ query: "Tavily pricing", region: "us-en", time: "w" });
    assert.equal(second.cached, true);
    assert.equal(second.results.length, 4);
    assert.equal(calls.length, 1);
    await search({ query: "Tavily pricing" });
    assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[1].init.body)), { q: "Tavily pricing", kl: "wt-wt" });
    clock += 10 * 60 * 1000;
    assert.equal((await search({ query: "Tavily pricing", region: "us-en", time: "w" })).cached, false);
    assert.equal(calls.length, 3);
  });

  await test("Default and maximum result counts and input validation", async () => {
    const many = Array.from({ length: 25 }, (_, i) =>
      '<div class="result"><a class="result__a" href="https://example.com/' + i + '">Result ' + i + '</a><a class="result__snippet">Snippet ' + i + "</a></div>"
    ).join("");
    const { search, calls } = make([many]);
    assert.equal((await search({ query: "many" })).results.length, 8);
    assert.equal((await search({ query: "many", max_results: 99 })).results.length, 20);
    await assert.rejects(search({ query: " " }), /搜索关键词/);
    await assert.rejects(search({ query: "x", time: "hour" }), /时间范围/);
    await assert.rejects(search({ query: "x", region: "invalid region" }), /搜索地区/);
    assert.equal(calls.length, 1);
  });

  await test("Falls back to Lite after captcha, HTTP errors and network errors", async () => {
    for (const failure of [[202, blocked], blocked, [429, "Too many requests"], [500, "error"], new Error("network down"), "<html>Unknown page</html>"]) {
      const { search, calls } = make([failure, lite]);
      const result = await search({ query: "Tavily pricing", region: "cn-zh", time: "d" });
      assert.equal(result.source, "duckduckgo-lite");
      assert.equal(result.results.length, 3);
      assert.equal(calls[1].url, "https://lite.duckduckgo.com/lite/");
      assert.equal(new URLSearchParams(calls[1].init.body).get("df"), "d");
    }
  });

  await test("Reports a Chinese error when both endpoints are blocked and does not cache failures", async () => {
    const { search, calls } = make([[202, blocked], [403, "Forbidden"], html]);
    await assert.rejects(search({ query: "blocked" }), (err) => err.message === RATE_LIMIT_MESSAGE);
    assert.equal((await search({ query: "blocked" })).results.length, 4);
    assert.equal(calls.length, 3);
    const none = make([empty]);
    assert.deepEqual((await none.search({ query: "nothing" })).results, []);
    assert.equal(none.calls.length, 1);
  });

  await test("Throttles concurrent requests", async () => {
    const { search, calls } = make([blocked], { minDelay: 60 });
    const results = await Promise.allSettled([search({ query: "one" }), search({ query: "two" })]);
    assert.equal(results.every((r) => r.status === "rejected"), true);
    assert.equal(calls.length, 4);
    for (let i = 1; i < calls.length; i++) assert.ok(calls[i].at - calls[i - 1].at >= 55, "requests too close");
  });

  await test("Respects cancellation before, during a request and while queued", async () => {
    const pre = new AbortController();
    pre.abort();
    const a = make([html]);
    await assert.rejects(a.search({ query: "cancel" }, { signal: pre.signal }), { name: "AbortError" });
    assert.equal(a.calls.length, 0);

    const hang = () => new Promise(() => {});
    const b = make([hang, html]);
    // The second call waits behind the first; cancelling it must not start another request.
    const active = new AbortController();
    const queued = new AbortController();
    const p1 = b.search({ query: "active" }, { signal: active.signal });
    const p2 = b.search({ query: "queued" }, { signal: queued.signal });
    const p3 = b.search({ query: "later" });
    const checks = [
      assert.rejects(p1, { name: "AbortError" }),
      assert.rejects(p2, { name: "AbortError" })
    ];
    await sleep(10);
    queued.abort();
    assert.equal(b.calls.length, 1);
    active.abort();
    await Promise.all(checks);
    assert.equal(b.calls[0].init.signal.aborted, true);
    assert.equal((await p3).query, "later");
    assert.equal(b.calls.length, 2);

    const c = make([html], { minDelay: 200 });
    await c.search({ query: "first" });
    const delayAbort = new AbortController();
    const pending = c.search({ query: "second" }, { signal: delayAbort.signal });
    setTimeout(() => delayAbort.abort(), 20);
    await assert.rejects(pending, { name: "AbortError" });
    assert.equal(c.calls.length, 1);
  });

  await test("Times out", async () => {
    const { search } = make([() => new Promise(() => {})], { timeout: 60 });
    await assert.rejects(search({ query: "slow" }), /超时/);
  });

  await test("Plugin registration and migration preserve existing user data", async () => {
    const registry = JSON.parse(fs.readFileSync(path.join(root, "server", "plugin-registry.json"), "utf8"));
    const entry = registry.items.find((i) => i.id === "web-search");
    assert.equal(entry.kind, "builtin");
    assert.equal(entry.pluginId, "web-search");
    assert.equal(entry.name, "网页搜索");
    const [tool] = register().tools;
    assert.equal(tool.name, "web_search");
    assert.match(tool.description, /fetch_webpage/);
    assert.deepEqual(tool.parameters.required, ["query"]);

    let count = 0;
    async function setup(data) {
      const dir = path.join(temp, String(++count));
      fs.mkdirSync(path.join(dir, "server"), { recursive: true });
      fs.copyFileSync(path.join(root, "server", "store.js"), path.join(dir, "server", "store.js"));
      fs.cpSync(path.join(root, "server", "default-plugins", "web-search"), path.join(dir, "server", "default-plugins", "web-search"), { recursive: true });
      fs.mkdirSync(path.join(dir, "data"));
      for (const [name, value] of Object.entries(data)) {
        fs.writeFileSync(path.join(dir, "data", name), typeof value === "string" ? value : JSON.stringify(value));
      }
      const store = await import(pathToFileURL(path.join(dir, "server", "store.js")).href);
      return { dir, store, read: (name) => fs.readFileSync(path.join(dir, "data", name), "utf8") };
    }

    const bots = [
      { id: "bot_general", name: "My renamed bot", enabledPluginIds: ["web-fetch"], custom: "keep" },
      { id: "other", name: "Other", enabledPluginIds: [] }
    ];
    const upgraded = await setup({
      "bots.json": bots,
      "settings.json": { theme: "dark", primaryBotId: "bot_general", globalDisabledPlugins: ["time-calc"] }
    });
    upgraded.store.migrateWebSearch();
    const office = ["office-pptx", "office-xlsx", "office-docx", "office-pdf"];
    assert.deepEqual(JSON.parse(upgraded.read("bots.json")), bots.map((b, i) => ({
      ...b,
      enabledPluginIds: [...(i === 0 ? ["web-fetch", "web-search"] : b.enabledPluginIds), ...office],
      officePluginsInitialized: true
    })));
    assert.deepEqual(JSON.parse(upgraded.read("settings.json")), {
      theme: "dark", primaryBotId: "bot_general", globalDisabledPlugins: ["time-calc"], webSearchMigratedV1: true
    });
    assert.ok(fs.existsSync(path.join(upgraded.dir, "data", "plugins", "web-search", "index.js")));

    // A later choice to disable the plugin is preserved.
    const changed = JSON.parse(upgraded.read("bots.json"));
    changed[0].enabledPluginIds = ["web-fetch"];
    upgraded.store.saveBots(changed);
    fs.rmSync(path.join(upgraded.dir, "data", "plugins", "web-search"), { recursive: true });
    upgraded.store.migrateWebSearch();
    assert.deepEqual(JSON.parse(upgraded.read("bots.json")), changed);
    assert.equal(fs.existsSync(path.join(upgraded.dir, "data", "plugins", "web-search")), false);

    const existing = await setup({ "bots.json": bots, "settings.json": { primaryBotId: "other" } });
    const custom = path.join(existing.dir, "data", "plugins", "web-search");
    fs.mkdirSync(custom, { recursive: true });
    fs.writeFileSync(path.join(custom, "manifest.json"), JSON.stringify({ id: "web-search", name: "Custom" }));
    fs.writeFileSync(path.join(custom, "index.js"), "// keep custom plugin");
    existing.store.migrateWebSearch();
    assert.equal(fs.readFileSync(path.join(custom, "index.js"), "utf8"), "// keep custom plugin");
    assert.deepEqual(JSON.parse(existing.read("bots.json"))[1].enabledPluginIds, ["web-search", ...office]);
    assert.deepEqual(JSON.parse(existing.read("bots.json"))[0].enabledPluginIds, ["web-fetch", ...office]);

    const corrupt = await setup({ "bots.json": "{broken", "settings.json": { theme: "light" } });
    const originalError = console.error;
    console.error = () => {};
    try { corrupt.store.migrateWebSearch(); } finally { console.error = originalError; }
    assert.equal(corrupt.read("bots.json"), "{broken");
    assert.deepEqual(JSON.parse(corrupt.read("settings.json")), { theme: "light" });

    const none = await setup({ "bots.json": bots, "settings.json": { primaryBotId: null } });
    none.store.migrateWebSearch();
    assert.deepEqual(JSON.parse(none.read("bots.json")), bots);

    const fresh = await setup({});
    fresh.store.migrateWebSearch();
    assert.ok(fresh.store.getBots().find((b) => b.id === "bot_general").enabledPluginIds.includes("web-search"));
  });
  console.log("web-search tests passed: " + passed);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
