import assert from "node:assert/strict";
import { buildWindowsScript, windowsKeyCode, computerCapabilities, performComputerAction } from "../server/computer-use.js";
import { unzipSync } from "../server/zip-lite.js";
import { execFileSync } from "node:child_process";

const shot = buildWindowsScript("screenshot", { path: "C:\\Temp\\a.png" });
assert.match(shot, /CopyFromScreen/);
assert.match(shot, /System\.Drawing/);
const typed = buildWindowsScript("type", { text: "你好" });
assert.match(typed, /FromBase64String/);
assert.match(typed, /0x0004/);
assert.equal(windowsKeyCode("ctrl"), 0x11);
assert.match(buildWindowsScript("key", { key: "ctrl+c" }), /Key\(17, 0, 0\)/);
assert.match(buildWindowsScript("click", { x: 3, y: 4 }), /SetCursorPos\(3, 4\)/);
assert.match(buildWindowsScript("right", { x: 3, y: 4 }), /mouse_event\(8/);
assert.match(buildWindowsScript("double", {}), /i -lt 2/);
assert.match(buildWindowsScript("drag", { x: 1, y: 2, toX: 8, toY: 9 }), /SetCursorPos/);
assert.match(buildWindowsScript("list_windows"), /EnumWindows|Windows\(\)/);
console.log("ok: powershell scripts generated");

const caps = computerCapabilities();
assert.equal(caps.platform, "linux");
assert.equal(caps.supported, true);
const image = await performComputerAction("screenshot");
assert.equal(image.buffer.slice(1, 4).toString(), "PNG");
await performComputerAction("move", { x: 410, y: 310 });
const loc = execFileSync("xdotool", ["getmouselocation"]).toString();
assert.match(loc, /x:410 y:310/);
const wins = await performComputerAction("list_windows");
assert.ok(Array.isArray(wins.windows));
console.log("ok: linux screenshot, mouse move and window list");

const BASE = "http://127.0.0.1:8795";
async function api(path, method = "GET", body) {
  const r = await fetch(BASE + "/api" + path, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(path + " -> " + r.status + " " + JSON.stringify(d));
  return d;
}

const before = await api("/settings");
try {
  await api("/settings", "PUT", { computerControlEnabled: false });
  const model = await api("/models", "POST", { displayName: "电脑操控测试", providerType: "openai", providerName: "Mock", baseUrl: "http://127.0.0.1:8799/v1", modelName: "mock-computer", capabilities: { text: true, vision: true, tools: true } });
  const bot = await api("/bots", "POST", { name: "电脑操控测试", defaultModelId: model.id });
  const conv = await api("/conversations", "POST", { botId: bot.id, modelId: model.id });
  await api("/conversations/" + conv.id, "PUT", { permissionMode: "full" }).catch(() => {});
  async function chat(content) {
    const r = await fetch(BASE + "/api/conversations/" + conv.id + "/messages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content }) });
    return r.text();
  }
  await chat("截屏测试");
  let last = await (await fetch("http://127.0.0.1:8799/v1/last-request")).json();
  assert.ok(!(last.tools || []).some((t) => t.function?.name === "computer_screenshot"), "disabled computer control should not expose tools");
  console.log("ok: computer tools hidden while disabled");

  await api("/settings", "PUT", { computerControlEnabled: true });
  const convs = await api("/conversations");
  const current = (Array.isArray(convs) ? convs : convs.conversations || []).find((c) => c.id === conv.id);
  if (current) await fetch(BASE + "/api/conversations/" + conv.id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ permissionMode: "full" }) });
  const text = await chat("截屏测试");
  last = await (await fetch("http://127.0.0.1:8799/v1/last-request")).json();
  assert.ok((last.tools || []).some((t) => t.function?.name === "computer_screenshot") || text.includes("screenshotUrl") || text.includes("computer_screenshot"), "enabled computer control should run screenshot");
  assert.ok(text.includes("screenshotUrl"), text.slice(0, 500));
  const sawImage = (last.messages || []).some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === "image_url"));
  assert.ok(sawImage, "vision model should receive screenshot image");
  console.log("ok: screenshot tool returns image and vision model sees it");

  const catalog = await api("/plugin-market");
  assert.ok(catalog.items.length >= 10);
  assert.ok(catalog.categories.includes("Developer"));
  const connected = await api("/plugin-market/memory/connect", "POST", { values: {} });
  assert.ok(connected.items.find((i) => i.id === "memory").connected);
  assert.equal(connected.runtime.status, "connected");
  const disconnected = await api("/plugin-market/memory/disconnect", "POST", {});
  assert.equal(disconnected.items.find((i) => i.id === "memory").connected, false);
  console.log("ok: plugin market connect and disconnect");

  const { zipSync, strToU8 } = await import("../server/zip-lite.js");
  const zip = zipSync({
    "sample-import/manifest.json": strToU8(JSON.stringify({ id: "sample-import", name: "导入样例", version: "1.0.0", entry: "index.js" })),
    "sample-import/index.js": strToU8("export function register(){ return { tools: [] }; }")
  });
  const imported = await api("/plugins/import", "POST", { data: Buffer.from(zip).toString("base64") });
  assert.equal(imported.plugin.id, "sample-import");
  const exported = await fetch(BASE + "/api/plugins/sample-import/export");
  assert.equal(exported.status, 200);
  const names = Object.keys(unzipSync(new Uint8Array(await exported.arrayBuffer())));
  assert.ok(names.includes("sample-import/manifest.json"));
  console.log("ok: plugin zip import and export");

  await api("/bots/" + bot.id, "DELETE").catch(() => {});
  await api("/models/" + model.id, "DELETE").catch(() => {});
  await api("/conversations/" + conv.id, "DELETE").catch(() => {});
} finally {
  await api("/settings", "PUT", { computerControlEnabled: before.computerControlEnabled === true });
  const fs = await import("node:fs");
  fs.rmSync("data/plugins/sample-import", { recursive: true, force: true });
}
