// Tests Node integration with a simulated Windows helper.
// This does not verify Windows process isolation.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const self = fileURLToPath(import.meta.url);
const load = (name) => import(pathToFileURL(path.join(root, "server", name)).href);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

if (!process.env.BLUBBO_ISOLATION_TEST_CHILD) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-isolation-"));
  try {
    const preload = path.join(temp, "preload.cjs");
    fs.writeFileSync(preload, String.raw`
const fs = require("fs"), cp = require("child_process");
if (process.env.BLUBBO_ISOLATION_TEST_CHILD === "windows") {
  Object.defineProperty(process, "platform", { value: "win32" });
  const helper = process.env.BLUBBO_TEST_HELPER;
  const exists = fs.existsSync;
  fs.existsSync = function(p) { if (String(p) === helper) return true; return exists.apply(this, arguments); };
  cp.execFile = function(file, args, opts, cb) {
    if (String(file) === helper) {
      setImmediate(() => cb(null, JSON.stringify({ ok: true, protocol: 1 }), ""));
      return {};
    }
    throw new Error("Unexpected execFile: " + file);
  };
  const original = cp.spawn;
  cp.spawn = function(file, args, opts) {
    if (String(file) !== helper) return original.apply(this, arguments);
    const cfg = JSON.parse(fs.readFileSync(args[0], "utf8"));
    fs.appendFileSync(process.env.BLUBBO_TEST_LOG, JSON.stringify(cfg) + "\n");
    const script = "const fs=require('fs');const c=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));console.log('simulated sandbox');" +
      "process.stdin.on('end',()=>process.exit(125));process.stdin.resume();" +
      "if(!c.commandLine.includes('wait-test'))setTimeout(()=>process.exit(0),100);";
    return original(process.execPath, ["-e", script, args[0]], opts);
  };
  require("module").syncBuiltinESMExports();
}
`);
    for (const mode of ["linux", "windows"]) {
      const data = path.join(temp, mode, "data");
      const project = path.join(temp, mode, "project");
      fs.mkdirSync(data, { recursive: true }); fs.mkdirSync(project, { recursive: true });
      const r = spawnSync(process.execPath, ["--require", preload, self], {
        cwd: root, encoding: "utf8", timeout: 60000,
        env: { ...process.env, BLUBBO_DATA_DIR: data, BLUBBO_ISOLATION_TEST_CHILD: mode,
          BLUBBO_TEST_PROJECT: project, BLUBBO_TEST_HELPER: path.join(root, "windows", "sandbox", "BlubboSandbox.exe"),
          BLUBBO_TEST_LOG: path.join(temp, mode, "calls.jsonl") }
      });
      process.stdout.write(r.stdout || ""); process.stderr.write(r.stderr || "");
      if (r.error) throw r.error;
      assert.equal(r.status, 0, mode + " isolation test failed");
    }
    console.log("Windows sandbox integration tests passed (simulated helper; not tested on real Windows).");
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
} else {
  const ws = await load("windows-sandbox.js");
  const sb = await load("sandbox.js");
  const agents = await load("agent-tools.js");
  const runner = await load("command-runner.js");
  const approvals = await load("approvals.js");
  const coding = await load("coding-agents.js");
  const project = process.env.BLUBBO_TEST_PROJECT;
  const outside = path.dirname(project);
  fs.writeFileSync(path.join(outside, "outside.txt"), "outside");
  fs.symlinkSync(outside, path.join(project, "link"));
  const windows = process.env.BLUBBO_ISOLATION_TEST_CHILD === "windows";
  const environment = windows
    ? { platform: "win32", shell: { kind: "cmd", name: "cmd.exe", path: "C:\\Windows\\System32\\cmd.exe" } }
    : { platform: "linux", shell: { kind: "posix", name: "/bin/sh", path: "/bin/sh" } };
  Object.assign(environment, { node: { bundled: false, version: process.version, path: process.execPath } });
  const conv = { id: "iso", workspacePath: project, permissionMode: "full" };
  let approve = false;
  const requests = [];
  const registry = new Map();
  agents.registerAgentTools({
    tools: [], toolRegistry: registry, conv, settings: {}, environment,
    sendEvent: (type, data) => {
      if (type === "approval_request") {
        requests.push(data);
        setImmediate(() => approvals.resolveApproval(data.id, approve ? "allow" : "deny"));
      }
    }, bot: { id: "b" }
  });
  const run = (args) => registry.get("run_command").run(args);
  const calls = () => fs.existsSync(process.env.BLUBBO_TEST_LOG)
    ? fs.readFileSync(process.env.BLUBBO_TEST_LOG, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];

  assert.equal(ws.getIsolationSettings().mode, "off");
  assert.throws(() => ws.saveIsolationSettings({ mode: "invalid" }));
  assert.throws(() => ws.saveIsolationSettings({ memoryMB: 1 }));
  assert.throws(() => ws.saveIsolationSettings({ runtimeDirs: [path.parse(project).root] }));
  assert.deepEqual(ws.filteredEnvironment({ PATH: "x", OPENAI_API_KEY: "secret", MY_TOKEN: "secret", BLUBBO_DATA_DIR: "x" }), { PATH: "x" });

  ws.saveIsolationSettings({ mode: "standard" });
  assert.equal(sb.checkFileAccess(path.join(project, "a.txt"), conv, "写入").ok, true);
  assert.equal(sb.checkFileAccess(path.join(project, ".git", "config"), conv, "写入").ok, false);
  assert.equal(sb.checkFileAccess(path.join(project, "link", "outside.txt"), conv, "写入").ok, false);
  sb.saveSandboxSettings({ enabled: false });
  assert.equal(sb.checkFileAccess(path.join(outside, "outside.txt"), conv, "读取").ok, true);
  assert.equal(sb.checkFileAccess(path.join(outside, "outside.txt"), conv, "写入").ok, false);

  const deniedNet = await run({ command: "curl https://example.com" });
  assert.equal(deniedNet.denied, true);
  assert.equal(requests.at(-1).category, "outbound");

  for (const category of ["computer", "browser", "outbound", "mcp"]) {
    const g = await approvals.gateTool({
      category, summary: category, conv, settings: {},
      sendEvent: (type, data) => { if (type === "approval_request") setImmediate(() => approvals.resolveApproval(data.id, "deny")); }
    });
    assert.equal(g.allowed, false, category + " requires approval");
  }

  if (!windows) {
    const marker = path.join(project, "executed.txt");
    const blocked = await run({ command: "touch executed.txt" });
    assert.equal(blocked.denied, true);
    assert.equal(fs.existsSync(marker), false);
    const direct = await runner.runShell("touch executed.txt", project, null, { environment, isolation: { root: project } });
    assert.notEqual(direct.exitCode, 0);
    assert.equal(fs.existsSync(marker), false);
    const bg = await runner.startBackgroundShell("touch executed.txt", project, { environment, isolation: { root: project } });
    assert.ok(bg.error);

    ws.saveIsolationSettings({ fallback: "ask" });
    approve = true;
    const allowed = await run({ command: "touch executed.txt" });
    assert.equal(allowed.exitCode, 0, JSON.stringify(allowed));
    assert.equal(allowed.sandbox.fallback, true);
    assert.ok(fs.existsSync(marker));
    approve = false;
    assert.equal((await run({ command: "echo again" })).denied, true);
  } else {
    process.env.TEST_SECRET_TOKEN = "should-not-pass";
    const result = await run({ command: "echo hello" });
    assert.equal(result.exitCode, 0, JSON.stringify(result));
    assert.equal(result.sandbox.mode, "standard");
    assert.match(result.stdout, /simulated sandbox/);
    let cfg = calls().at(-1);
    assert.equal(cfg.root, fs.realpathSync(project));
    assert.equal(cfg.network, false);
    assert.equal(cfg.env.TEST_SECRET_TOKEN, undefined);
    assert.equal(cfg.memoryMB, 1024);

    approve = true;
    assert.equal((await run({ command: "npm install" })).exitCode, 0);
    assert.equal(calls().at(-1).network, true);
    approve = false;

    const ps = await runner.runShell("Write-Output 你好", project, null, {
      environment: { platform: "win32", shell: { kind: "powershell", name: "PowerShell", path: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" } },
      isolation: { root: project }
    });
    assert.equal(ps.exitCode, 0, JSON.stringify(ps));
    assert.ok(Buffer.from(calls().at(-1).input, "base64").toString().includes(Buffer.from("Write-Output 你好").toString("base64")));

    const controller = new AbortController();
    const pending = runner.runShell("wait-test", project, controller.signal, { environment, isolation: { root: project } });
    await sleep(500); controller.abort();
    const cancelled = await pending;
    assert.equal(cancelled.exitCode, 125, JSON.stringify(cancelled));

    const bg = await run({ command: "wait-test", background: true });
    assert.equal(bg.ok, true, JSON.stringify(bg));
    runner.stopBackgroundShell(bg.jobId);
    assert.equal((await runner.pollBackgroundShell(bg.jobId)).status, "stopped");
    const outsideRun = await runner.runShell("echo bad", outside, null, { environment, isolation: { root: project } });
    assert.notEqual(outsideRun.exitCode, 0);
    await sleep(100);
  }

  ws.saveIsolationSettings({ mode: "strict", runtimeDirs: [] });
  assert.equal(sb.checkFileAccess(path.join(outside, "outside.txt"), conv, "读取").ok, false);
  const before = requests.length;
  assert.equal((await run({ command: "echo hello", network: true })).denied, true);
  assert.equal(requests.length, before);
  await assert.rejects(() => coding.runCodingAgent({ agentId: "codex", task: "test", cwd: project, isolationApproved: true }), /沙箱/);
  if (windows) {
    const strict = await run({ command: "echo strict" });
    assert.equal(strict.exitCode, 0, JSON.stringify(strict));
    assert.equal(calls().at(-1).mode, "strict");
  }

  ws.saveIsolationSettings({ mode: "off", fallback: "block" });
  fs.writeFileSync(path.join(process.env.BLUBBO_DATA_DIR, "windows-sandbox.json"), "{broken");
  assert.throws(() => ws.getIsolationSettings(), /沙箱/);
  fs.rmSync(path.join(process.env.BLUBBO_DATA_DIR, "windows-sandbox.json"));
  console.log("ok:", windows ? "simulated Windows" : "unavailable sandbox and fallback");
  process.exit(0);
}
