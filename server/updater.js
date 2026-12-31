import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export const UPDATE_REPO = "Aboutsssss/blubbo";
const RELEASES = "https://github.com/" + UPDATE_REPO + "/releases";
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

export function parseVersion(v) {
  const m = String(v || "").trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!m) return null;
  const nums = m.slice(1, 4).map(Number);
  if (!nums.every(Number.isSafeInteger)) return null;
  return { nums, pre: m[4] || "" };
}
export function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) throw fail("版本号无效");
  for (let i = 0; i < 3; i++) if (x.nums[i] !== y.nums[i]) return x.nums[i] > y.nums[i] ? 1 : -1;
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  const aa = x.pre.split("."), bb = y.pre.split(".");
  for (let i = 0; i < Math.max(aa.length, bb.length); i++) {
    if (aa[i] === undefined) return -1;
    if (bb[i] === undefined) return 1;
    if (aa[i] === bb[i]) continue;
    const an = /^\d+$/.test(aa[i]), bn = /^\d+$/.test(bb[i]);
    if (an && bn) return Number(aa[i]) > Number(bb[i]) ? 1 : -1;
    if (an !== bn) return an ? -1 : 1;
    return aa[i] > bb[i] ? 1 : -1;
  }
  return 0;
}

function allowedDownload(raw, initial = false) {
  let u;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
  if (u.hostname === "github.com") return u.pathname.startsWith("/" + UPDATE_REPO + "/releases/download/");
  return !initial && ["objects.githubusercontent.com", "release-assets.githubusercontent.com", "github-releases.githubusercontent.com"].includes(u.hostname);
}

function psQuote(s) { return "'" + String(s).replaceAll("'", "''") + "'"; }

// Launch outside Blubbo's process tree and job, both of which are terminated by the installer.
export async function launchWindowsInstaller(file) {
  const dir = path.dirname(file);
  const command = '"' + file + '" /S /BLUBBOUPDATE';
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = " + psQuote(command) + "; CurrentDirectory = " + psQuote(dir) + " }",
    "if ($r.ReturnValue -ne 0) { throw ('Windows 无法启动安装程序：' + $r.ReturnValue) }"
  ].join("\n");
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const powershell = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  await new Promise((resolve, reject) => {
    const child = spawn(powershell, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], {
      detached: true, windowsHide: true, stdio: ["ignore", "ignore", "pipe"]
    });
    let err = "";
    child.stderr?.on("data", (d) => { if (err.length < 4000) err += d.toString(); });
    child.once("error", reject);
    child.once("close", (code) => code === 0 ? resolve() : reject(fail("无法启动安装程序。" + (err ? " " + err.slice(0, 500) : ""), 500)));
  });
}

export function createUpdater(options) {
  const {
    currentVersion, readSettings, writeSettings,
    fetchImpl = globalThis.fetch,
    notify = () => {},
    platform = process.platform,
    arch = process.arch,
    portable = false,
    downloadDir = path.join(os.tmpdir(), "blubbo-updates"),
    launch = launchWindowsInstaller,
    isBusy = () => false,
    now = () => Date.now()
  } = options;
  if (!parseVersion(currentVersion)) throw new Error("Invalid current version");
  let release = null;
  let checking = null;
  let state = { phase: "idle", received: 0, total: 0, error: "", checkedAt: null, noReleases: false };
  let installTask = null;
  const settings = () => ({ autoCheck: true, lastNotified: "", ...(readSettings() || {}) });
  const canInstall = () => platform === "win32" && ["x64", "ia32"].includes(arch) && !portable;

  function snapshot() {
    const s = settings();
    return {
      currentVersion, autoCheck: s.autoCheck !== false,
      ...state,
      release: release ? {
        version: release.version, notes: release.notes, url: release.url,
        assetName: release.asset?.name || "", size: release.asset?.size || 0
      } : null,
      canInstall: Boolean(canInstall() && release?.asset),
      portable, platform
    };
  }

  async function check({ manual = false } = {}) {
    if (!manual && settings().autoCheck === false) return snapshot();
    if (checking) return checking;
    if (installTask || state.phase === "launched") return snapshot();
    checking = (async () => {
      try {
        const r = await fetchImpl("https://api.github.com/repos/" + UPDATE_REPO + "/releases/latest", {
          headers: { Accept: "application/vnd.github+json", "User-Agent": "Blubbo/" + currentVersion },
          signal: AbortSignal.timeout(15000), redirect: "error"
        });
        if (r.status === 404) {
          release = null;
          state = { ...state, phase: "idle", error: "", checkedAt: new Date(now()).toISOString(), noReleases: true };
          return snapshot();
        }
        if (!r.ok) throw fail(r.status === 403 || r.status === 429 ? "GitHub 暂时限制了请求，请稍后再试" : "检查更新失败（GitHub " + r.status + "）", 502);
        const d = await r.json();
        const v = parseVersion(d.tag_name);
        if (!v) throw fail("GitHub 返回的版本号无效", 502);
        const version = String(d.tag_name).replace(/^v/, "");
        if (!d.draft && !d.prerelease && !v.pre && compareVersions(version, currentVersion) > 0) {
          const assets = Array.isArray(d.assets) ? d.assets : [];
          const expected = "Blubbo-Setup-" + version + "-x64.exe";
          const a = assets.find((x) => x.name === expected);
          const assetOf = (x) => x ? { name: x.name, url: x.browser_download_url, size: Number(x.size) || 0, digest: x.digest || "" } : null;
          release = {
            version, notes: String(d.body || "").slice(0, 8000),
            url: RELEASES + "/tag/" + encodeURIComponent(d.tag_name),
            asset: assetOf(a), sums: assetOf(assets.find((x) => x.name === "SHA256SUMS.txt"))
          };
          const s = settings();
          if (s.lastNotified !== version && (manual || s.autoCheck !== false)) {
            notify({ title: "Blubbo 有新版本 " + version, body: "打开 Blubbo 即可查看并安装更新。", kind: "update" });
            writeSettings({ ...s, lastNotified: version });
          }
        } else release = null;
        state = { ...state, phase: "idle", error: "", checkedAt: new Date(now()).toISOString(), noReleases: false };
      } catch (e) {
        state = { ...state, phase: "idle", error: e.name === "TimeoutError" ? "检查更新超时，请稍后再试" : e.message, checkedAt: new Date(now()).toISOString() };
        if (manual) throw e;
      }
      return snapshot();
    })();
    try { return await checking; }
    finally { checking = null; }
  }

  async function requestDownload(url, signal) {
    if (!allowedDownload(url, true)) throw fail("更新文件地址不是 Blubbo 官方发布地址");
    let current = url;
    for (let i = 0; i < 6; i++) {
      if (!allowedDownload(current)) throw fail("更新下载被重定向到不受信任的地址");
      const r = await fetchImpl(current, { headers: { "User-Agent": "Blubbo/" + currentVersion }, redirect: "manual", signal });
      if ([301, 302, 303, 307, 308].includes(r.status)) {
        const loc = r.headers.get("location");
        await r.body?.cancel().catch(() => {});
        if (!loc) throw fail("更新下载重定向无效");
        current = new URL(loc, current).href;
        continue;
      }
      if (!r.ok) { await r.body?.cancel().catch(() => {}); throw fail("下载更新失败（" + r.status + "）", 502); }
      return r;
    }
    throw fail("更新下载重定向次数过多");
  }

  async function sha256File(file) {
    const h = crypto.createHash("sha256");
    for await (const chunk of fs.createReadStream(file)) h.update(chunk);
    return h.digest("hex");
  }

  async function performInstall(rel) {
    const asset = rel.asset;
    const max = 1024 * 1024 * 1024;
    await fsp.mkdir(downloadDir, { recursive: true });
    const dir = await fsp.mkdtemp(path.join(downloadDir, "update-"));
    const file = path.join(dir, asset.name);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new Error("下载更新超时")), 30 * 60 * 1000);
    timeout.unref?.();
    try {
      let expected = "";
      if (asset.digest) {
        const m = /^sha256:([a-f0-9]{64})$/i.exec(asset.digest);
        if (!m) throw fail("更新文件的校验信息无效");
        expected = m[1].toLowerCase();
      }
      if (rel.sums) {
        const r = await requestDownload(rel.sums.url, controller.signal);
        const reader = r.body.getReader();
        const chunks = []; let size = 0;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 65536) { await reader.cancel(); throw fail("校验文件过大"); }
          chunks.push(Buffer.from(value));
        }
        const text = Buffer.concat(chunks).toString("utf8");
        let sum = "";
        for (const line of text.split(/\r?\n/)) {
          const m = line.trim().match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
          if (m && m[2] === asset.name) sum = m[1].toLowerCase();
        }
        if (!sum) throw fail("校验文件中没有此安装程序");
        if (expected && expected !== sum) throw fail("更新文件的校验信息不一致");
        expected = sum;
      }
      if (!expected) throw fail("此版本没有提供校验信息，请从发布页面下载");
      if (asset.size > max) throw fail("更新文件过大");
      const r = await requestDownload(asset.url, controller.signal);
      if (!r.body) throw fail("更新文件内容为空");
      state = { ...state, phase: "downloading", received: 0, total: asset.size || Number(r.headers.get("content-length")) || 0, error: "" };
      const counter = new Transform({
        transform(chunk, _enc, cb) {
          state.received += chunk.length;
          if (state.received > max || (asset.size && state.received > asset.size)) cb(fail("下载的更新文件大小不正确"));
          else cb(null, chunk);
        }
      });
      await pipeline(Readable.fromWeb(r.body), counter, fs.createWriteStream(file, { flags: "wx", mode: 0o600 }), { signal: controller.signal });
      if (asset.size && state.received !== asset.size) throw fail("更新文件下载不完整");
      state = { ...state, phase: "verifying" };
      if (await sha256File(file) !== expected) throw fail("更新文件校验失败，未运行安装程序");
      const h = await fsp.open(file, "r");
      try {
        const b = Buffer.alloc(2); await h.read(b, 0, 2, 0);
        if (b.toString() !== "MZ") throw fail("下载的文件不是 Windows 安装程序");
      } finally { await h.close(); }
      if (isBusy()) throw fail("仍有对话正在生成，请等待完成后再安装更新", 409);
      state = { ...state, phase: "launching" };
      await launch(file);
      state = { ...state, phase: "launched", error: "" };
      return snapshot();
    } catch (e) {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
      state = { ...state, phase: "error", error: controller.signal.aborted ? "下载更新超时，请重试" : e.message };
      throw e;
    } finally { clearTimeout(timeout); }
  }

  function install(version) {
    if (installTask) throw fail("正在下载或安装更新", 409);
    if (state.phase === "launched") throw fail("安装程序已启动", 409);
    if (!release) throw fail("当前没有可用的更新", 409);
    if (version !== release.version) throw fail("可用版本已变化，请重新检查更新", 409);
    if (!canInstall() || !release.asset) throw fail(portable ? "便携版请从发布页面下载新的便携压缩包" : "当前系统无法自动安装此更新，请打开更新发布页面");
    if (isBusy()) throw fail("仍有对话正在生成，请等待完成后再安装更新", 409);
    const rel = release;
    state = { ...state, phase: "downloading", received: 0, total: rel.asset.size, error: "" };
    installTask = performInstall(rel).finally(() => { installTask = null; });
    // Callers may choose to poll; always attach a rejection handler.
    installTask.catch(() => {});
    return snapshot();
  }

  function setAutoCheck(value) {
    if (typeof value !== "boolean") throw fail("自动检查更新设置无效");
    writeSettings({ ...settings(), autoCheck: value });
    return snapshot();
  }
  return { snapshot, check, install, setAutoCheck, waitForInstall: () => installTask };
}
