import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createProviderSearch, createSearch, register } from "../server/default-plugins/web-search/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const secrets = { tavily: "fake-tavily-secret-1111", brave: "fake-brave-secret-2222", exa: "fake-exa-secret-3333" };
const all = { provider: "auto", keys: secrets };
const logs = [];
const originalConsole = {};
for (const k of ["log", "info", "warn", "error", "debug"]) {
  originalConsole[k] = console[k];
}
const print = console.log.bind(console);
for (const k of Object.keys(originalConsole)) console[k] = (...args) => logs.push(args.map(String).join(" "));
globalThis.fetch = async () => { throw new Error("Live network disabled"); };

const payloads = {
  tavily: { results: [{ title: "Tavily page", url: "https://example.com/t", content: "Tavily content", published_date: "2026-01-02T00:00:00Z" }, { title: "Unsafe", url: "javascript:alert(1)", content: "no" }] },
  brave: { type: "search", web: { results: [{ title: "Brave <strong>page</strong>", url: "https://example.com/b", description: "Brave &amp; <strong>search</strong>", page_age: "2026-01-03T00:00:00Z" }] } },
  exa: { results: [{ title: "Exa page", url: "https://example.com/e", text: "Exa text", publishedDate: "2026-01-04T00:00:00Z" }] }
};
function providerOf(url) {
  const host = new URL(url).hostname;
  if (host === "api.tavily.com") return "tavily";
  if (host === "api.search.brave.com") return "brave";
  if (host === "api.exa.ai") return "exa";
  if (host.endsWith("duckduckgo.com")) return "duckduckgo";
  throw new Error("Unexpected URL");
}
function setup(responses = {}, options = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const p = providerOf(url);
    calls.push({ p, url: String(url), init });
    const r = responses[p];
    if (typeof r === "function") return r(url, init);
    if (r instanceof Error) throw r;
    if (Array.isArray(r)) return new Response(typeof r[1] === "string" ? r[1] : JSON.stringify(r[1]), { status: r[0] });
    if (p === "duckduckgo") return new Response(fs.readFileSync(path.join(root, "dev/fixtures/duckduckgo-html.html"), "utf8"));
    return Response.json(payloads[p]);
  };
  const duckSearch = createSearch({ fetchImpl, minDelay: 0 });
  const service = createProviderSearch({ fetchImpl, duckSearch, ...options });
  return { service, calls, fetchImpl };
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-search-providers-"));
let passed = 0;
let failure = null;
async function test(name, fn) {
  await fn();
  passed++;
  print("✓ " + name);
}

try {
  await test("Tavily request, authentication and response", async () => {
    const { service, calls } = setup();
    const r = await service.search({ query: "cats", max_results: 3, region: "us-en", time: "w" }, { config: { provider: "tavily", keys: secrets } });
    assert.equal(calls[0].url, "https://api.tavily.com/search");
    assert.equal(calls[0].init.method, "POST");
    assert.equal(calls[0].init.headers.Authorization, "Bearer " + secrets.tavily);
    assert.deepEqual(JSON.parse(calls[0].init.body), {
      query: "cats", max_results: 3, search_depth: "basic", topic: "general",
      include_published_date: true, time_range: "week", country: "united states", language: "en"
    });
    assert.deepEqual(r.results, [{ title: "Tavily page", url: "https://example.com/t", snippet: "Tavily content", published: "2026-01-02T00:00:00Z", provider: "tavily" }]);
    assert.match(r.message, /Tavily/);
    const news = setup();
    await news.service.search({ query: "news", topic: "news", region: "cn-zh" }, { config: { provider: "tavily", keys: secrets } });
    const body = JSON.parse(news.calls[0].init.body);
    assert.equal(body.topic, "news");
    assert.equal(body.country, undefined);
    assert.equal(body.time_range, undefined);
    assert.equal(body.max_results, 8);
  });

  await test("Brave request, authentication and response", async () => {
    const { service, calls } = setup();
    const r = await service.search({ query: "猫 & dogs", max_results: 5, region: "cn-zh", time: "d" }, { config: { provider: "brave", keys: secrets } });
    const u = new URL(calls[0].url);
    assert.equal(u.origin + u.pathname, "https://api.search.brave.com/res/v1/web/search");
    assert.equal(calls[0].init.method, "GET");
    assert.deepEqual(Object.fromEntries(u.searchParams), { q: "猫 & dogs", count: "5", country: "CN", search_lang: "zh-hans", freshness: "pd" });
    assert.equal(calls[0].init.headers["X-Subscription-Token"], secrets.brave);
    assert.equal(calls[0].init.headers.Accept, "application/json");
    assert.deepEqual(r.results, [{ title: "Brave page", url: "https://example.com/b", snippet: "Brave & search", published: "2026-01-03T00:00:00Z", provider: "brave" }]);
    const empty = setup({ brave: [200, { type: "search", query: {} }] });
    assert.deepEqual((await empty.service.search({ query: "none" }, { config: { provider: "brave", keys: secrets } })).results, []);
    assert.equal(new URL(empty.calls[0].url).searchParams.get("country"), "ALL");
  });

  await test("Exa request, authentication and response", async () => {
    const { service, calls } = setup();
    const before = Date.now();
    const r = await service.search({ query: "cats", region: "uk-en", time: "m" }, { config: { provider: "exa", keys: secrets } });
    assert.equal(calls[0].url, "https://api.exa.ai/search");
    assert.equal(calls[0].init.method, "POST");
    assert.equal(calls[0].init.headers["x-api-key"], secrets.exa);
    const body = JSON.parse(calls[0].init.body);
    const delta = before - Date.parse(body.startPublishedDate);
    assert.ok(Math.abs(delta - 30 * 86400000) < 5000);
    delete body.startPublishedDate;
    assert.deepEqual(body, { query: "cats", numResults: 8, type: "auto", contents: { text: { maxCharacters: 1000 } }, userLocation: "GB" });
    assert.deepEqual(r.results, [{ title: "Exa page", url: "https://example.com/e", snippet: "Exa text", published: "2026-01-04T00:00:00Z", provider: "exa" }]);
  });

  await test("Auto mode tries Tavily, Brave, Exa, then DuckDuckGo", async () => {
    const s = setup({
      tavily: [401, { detail: "bad key " + secrets.tavily }],
      brave: [429, { error: { code: "RATE_LIMITED", detail: secrets.brave } }],
      exa: [402, { error: "out of credits " + secrets.exa }]
    });
    const r = await s.service.search({ query: "fallback" }, { config: all });
    assert.deepEqual(s.calls.map((c) => c.p), ["tavily", "brave", "exa", "duckduckgo"]);
    assert.equal(r.provider, "duckduckgo");
    assert.equal(r.results[0].provider, "duckduckgo");
    assert.deepEqual(r.fallback.map((f) => f.provider), ["tavily", "brave", "exa"]);
    assert.match(r.message, /DuckDuckGo/);
    logs.push(JSON.stringify(r));

    for (const [status, body] of [[403, {}], [432, {}], [433, {}], [400, { detail: "quota exceeded" }]]) {
      const x = setup({ tavily: [status, body] });
      assert.equal((await x.service.search({ query: "q" }, { config: all })).provider, "brave");
    }
    const invalid = setup({ brave: [422, { error: { code: "SUBSCRIPTION_TOKEN_INVALID" } }] });
    assert.equal((await invalid.service.search({ query: "q" }, { config: { provider: "auto", keys: { brave: secrets.brave, exa: secrets.exa } } })).provider, "exa");

    const none = setup();
    assert.equal((await none.service.search({ query: "q" })).provider, "duckduckgo");
    assert.deepEqual(none.calls.map((c) => c.p), ["duckduckgo"]);
  });

  await test("Explicit provider never falls back", async () => {
    const s = setup({ tavily: [401, {}] });
    await assert.rejects(s.service.search({ query: "q" }, { config: { provider: "tavily", keys: secrets } }), /Tavily.*API Key/);
    assert.equal(s.calls.length, 1);
    const missing = setup();
    await assert.rejects(missing.service.search({ query: "q" }, { config: { provider: "exa", keys: {} } }), /尚未配置 Exa API Key/);
    assert.equal(missing.calls.length, 0);
    assert.equal((await missing.service.search({ query: "q" }, { config: { provider: "duckduckgo", keys: secrets } })).provider, "duckduckgo");
    const serverError = setup({ tavily: [500, {}] });
    await assert.rejects(serverError.service.search({ query: "q" }, { config: all }), /HTTP 500/);
    assert.equal(serverError.calls.length, 1);
  });

  await test("Cache is separate per provider, key and query and expires", async () => {
    let clock = 1000;
    const s = setup({}, { now: () => clock });
    const tavily = { provider: "tavily", keys: secrets };
    const brave = { provider: "brave", keys: secrets };
    assert.equal((await s.service.search({ query: "same" }, { config: tavily })).cached, false);
    assert.equal((await s.service.search({ query: "same" }, { config: tavily })).cached, true);
    assert.equal((await s.service.search({ query: "same" }, { config: brave })).cached, false);
    assert.equal((await s.service.search({ query: "same", time: "y" }, { config: tavily })).cached, false);
    assert.equal(s.calls.length, 3);
    await s.service.search({ query: "same" }, { config: { provider: "tavily", keys: { tavily: "different-fake-key" } } });
    assert.equal(s.calls.length, 4);
    clock += 10 * 60 * 1000;
    assert.equal((await s.service.search({ query: "same" }, { config: tavily })).cached, false);
    assert.equal(s.calls.length, 5);
  });

  await test("Connection tests use one small uncached query", async () => {
    for (const p of ["tavily", "brave", "exa"]) {
      const s = setup();
      const r = await s.service.test(p, secrets[p]);
      assert.equal(r.ok, true);
      assert.equal(s.calls.length, 1);
      if (p === "tavily") assert.equal(JSON.parse(s.calls[0].init.body).max_results, 1);
      if (p === "exa") assert.equal(JSON.parse(s.calls[0].init.body).numResults, 1);
      if (p === "brave") assert.equal(new URL(s.calls[0].url).searchParams.get("count"), "1");
    }
    const bad = setup({ brave: [403, "forbidden " + secrets.brave] });
    await assert.rejects(bad.service.test("brave", secrets.brave), /Brave/);
  });

  await test("Timeouts and cancellation", async () => {
    const hang = () => new Promise(() => {});
    const s = setup({ tavily: hang }, { timeout: 30 });
    await assert.rejects(s.service.search({ query: "q" }, { config: all }), /Tavily 搜索超时/);
    const c = setup({ tavily: hang });
    const controller = new AbortController();
    const pending = c.service.search({ query: "q" }, { config: all, signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, { name: "AbortError" });
    assert.equal(c.calls.length, 1);
    assert.equal(c.calls[0].init.signal.aborted, true);
  });

  await test("Keys never appear in errors, results or logs", async () => {
    for (const p of ["tavily", "brave", "exa"]) {
      for (const response of [
        [401, { error: secrets[p] }],
        [500, secrets[p]],
        [200, "invalid " + secrets[p]],
        new Error("network failure " + secrets[p])
      ]) {
        const s = setup({ [p]: response });
        try {
          await s.service.search({ query: "q" }, { config: { provider: p, keys: secrets } });
          assert.fail("expected failure");
        } catch (err) {
          assert.equal(err.code === "ERR_ASSERTION", false);
          logs.push(String(err.stack || err));
          assert.equal(String(err.message).includes(secrets[p]), false);
        }
      }
      const leaked = setup({ [p]: [200, { results: [{ title: secrets[p], url: "https://example.com/", content: secrets[p], text: secrets[p] }], web: { results: [{ title: secrets[p], url: "https://example.com/", description: secrets[p] }] } }] });
      const r = await leaked.service.search({ query: "q" }, { config: { provider: p, keys: secrets } });
      assert.equal(JSON.stringify(r).includes(secrets[p]), false);
    }
  });

  await test("Saved settings are masked, plugin reads them, and old plugin files upgrade", async () => {
    fs.mkdirSync(path.join(temp, "server"));
    for (const f of ["store.js", "web-search-settings.js"]) fs.copyFileSync(path.join(root, "server", f), path.join(temp, "server", f));
    fs.cpSync(path.join(root, "server/default-plugins/web-search"), path.join(temp, "server/default-plugins/web-search"), { recursive: true });
    const load = (f) => import(pathToFileURL(path.join(temp, "server", f)).href);
    const settings = await load("web-search-settings.js");
    const store = await load("store.js");
    const data = path.join(temp, "data");
    const saved = settings.saveSearchSettings({ provider: "auto", keys: secrets });
    for (const secret of Object.values(secrets)) assert.equal(JSON.stringify(saved).includes(secret), false);
    assert.equal(saved.keys.tavily.configured, true);

    const routes = {};
    const app = { get: (u, f) => { routes["GET " + u] = f; }, put: (u, f) => { routes["PUT " + u] = f; }, post: (u, f) => { routes["POST " + u] = f; } };
    settings.registerWebSearchSettingsRoutes(app);
    let response;
    routes["GET /api/web-search/settings"]({}, { setHeader() {}, json(v) { response = v; } });
    assert.deepEqual(response, saved);

    const [tool] = register({ dataDir: data }).tools;
    assert.match(tool.description, /web_search.*web_fetch.*fetch_webpage/s);
    globalThis.fetch = setup().fetchImpl;
    const r = await tool.execute({ query: "registered plugin" });
    assert.equal(r.provider, "tavily");

    settings.saveSearchSettings({ provider: "brave", keys: { tavily: null } });
    assert.equal(settings.publicSearchSettings().keys.tavily.configured, false);
    assert.equal(settings.publicSearchSettings().keys.brave.configured, true);
    assert.throws(() => settings.saveSearchSettings({ keys: { brave: "bad key\nvalue" } }), /格式无效/);

    // Deleted plugins are not restored by the upgrade.
    store.upgradeWebSearchPlugin();
    assert.equal(fs.existsSync(path.join(data, "plugins", "web-search")), false);

    const installed = path.join(data, "plugins", "web-search");
    fs.mkdirSync(installed, { recursive: true });
    fs.writeFileSync(path.join(installed, "index.js"), "// custom user plugin");
    store.upgradeWebSearchPlugin();
    assert.equal(fs.readFileSync(path.join(installed, "index.js"), "utf8"), "// custom user plugin");

    fs.rmSync(installed, { recursive: true });
    store.migrateWebSearch();
    assert.equal(
      fs.readFileSync(path.join(installed, "index.js"), "utf8"),
      fs.readFileSync(path.join(root, "server/default-plugins/web-search/index.js"), "utf8")
    );
  });

  const combined = logs.join("\n");
  for (const secret of Object.values(secrets)) assert.equal(combined.includes(secret), false);
  print("web-search provider tests passed: " + passed);
} catch (err) {
  failure = err;
} finally {
  Object.assign(console, originalConsole);
  fs.rmSync(temp, { recursive: true, force: true });
}
if (failure) throw failure;
