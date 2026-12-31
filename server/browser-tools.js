import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, ensureDir } from "./store.js";
import { saveFileBuffer } from "./files.js";
import { mediaAttachment } from "./media.js";
import { gateNetwork } from "./agent-tools.js";
import { gateTool } from "./approvals.js";
import { checkFileAccess, logSandboxBlock } from "./sandbox.js";
import { resolveWorkspaceTarget } from "./fs-paths.js";

const sessions = new Map(); // botId -> { browser, context, page, browserId, label, headless, busy, lastUrl, lastTitle }
const launching = new Map();

function exists(p) {
  try { return Boolean(p) && fs.statSync(p).isFile(); } catch { return false; }
}

export function detectBrowsers() {
  const found = [];
  const add = (id, label, candidates, channel) => {
    const executablePath = candidates.find(exists);
    if (executablePath) found.push({ id, label, executablePath, channel });
  };
  if (process.platform === "win32") {
    const pf = process.env.ProgramFiles || "C:\\Program Files";
    const pf86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const local = process.env.LOCALAPPDATA || "";
    add("edge", "Microsoft Edge", [
      path.win32.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.win32.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
      local && path.win32.join(local, "Microsoft", "Edge", "Application", "msedge.exe")
    ], "msedge");
    add("chrome", "Google Chrome", [
      path.win32.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
      path.win32.join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
      local && path.win32.join(local, "Google", "Chrome", "Application", "chrome.exe")
    ], "chrome");
  } else if (process.platform === "darwin") {
    add("chrome", "Google Chrome", ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"], "chrome");
    add("edge", "Microsoft Edge", ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"], "msedge");
    add("chromium", "Chromium", ["/Applications/Chromium.app/Contents/MacOS/Chromium"]);
  } else {
    add("chrome", "Google Chrome", ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/opt/google/chrome/chrome", "/usr/bin/google-chrome-beta"]);
    add("edge", "Microsoft Edge", ["/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable"]);
    add("chromium", "Chromium", ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium"]);
  }
  return found;
}

function chooseBrowser(bot) {
  const found = detectBrowsers();
  const choice = bot?.browserChoice || "auto";
  if (choice === "auto") return found[0] || null;
  return found.find((b) => b.id === choice) || null;
}

function alive(session) {
  try { return Boolean(session?.browser?.isConnected()); } catch { return false; }
}

export function browserStatus(bot) {
  const available = detectBrowsers();
  const chosen = chooseBrowser(bot);
  const session = sessions.get(bot.id);
  const running = alive(session);
  if (session && !running) sessions.delete(bot.id);
  const enabled = bot.browserEnabled === true;
  return {
    enabled,
    status: !enabled ? "未启用" : running ? (session.busy ? "运行中" : "运行中") : "就绪",
    running,
    busy: Boolean(running && session.busy),
    browser: chosen ? { id: chosen.id, label: chosen.label } : null,
    available: available.map(({ id, label }) => ({ id, label })),
    headless: bot.browserHeadless !== false,
    userControl: Boolean(alive(session) && session.userControl),
    viewport: running ? session.viewport || null : null,
    url: running ? session.lastUrl || "" : "",
    title: running ? session.lastTitle || "" : "",
    platform: process.platform
  };
}

async function launch(bot) {
  const existing = sessions.get(bot.id);
  const headless = bot.browserHeadless !== false;
  const chosen = chooseBrowser(bot);
  if (alive(existing) && existing.browserId === chosen?.id && existing.headless === headless) return existing;
  if (existing) await closeBrowser(bot.id);
  if (!chosen) {
    const wanted = bot.browserChoice && bot.browserChoice !== "auto" ? "所选浏览器" : "可用浏览器";
    throw new Error("没有找到" + wanted + "。请安装 Microsoft Edge、Google Chrome 或 Chromium 后再试。");
  }
  let playwright;
  try {
    playwright = await import("playwright-core");
  } catch {
    throw new Error("本地浏览器组件未安装，请重新运行 npm install。");
  }
  const profile = path.join(DATA_DIR, "browser-profiles", String(bot.id).replace(/[^a-zA-Z0-9_-]/g, "_"));
  ensureDir(profile);
  const args = ["--no-first-run", "--no-default-browser-check"];
  if (process.platform === "linux") args.push("--no-sandbox");
  let context;
  try {
    context = await playwright.chromium.launchPersistentContext(profile, {
      executablePath: chosen.executablePath,
      headless,
      viewport: { width: 1280, height: 860 },
      args,
      acceptDownloads: false
    });
  } catch (err) {
    throw new Error("无法启动" + chosen.label + "：" + String(err.message || err).split("\n")[0]);
  }
  const session = {
    browser: context.browser(),
    context,
    page: context.pages()[0] || await context.newPage(),
    browserId: chosen.id,
    label: chosen.label,
    headless,
    busy: 0,
    lastUrl: "",
    lastTitle: "",
    userControl: false,
    viewport: { width: 1280, height: 860 },
    casts: new Set()
  };
  context.on("close", () => {
    if (sessions.get(bot.id) === session) sessions.delete(bot.id);
  });
  sessions.set(bot.id, session);
  return session;
}

async function getSession(bot) {
  if (launching.has(bot.id)) await launching.get(bot.id).catch(() => {});
  const p = launch(bot);
  launching.set(bot.id, p);
  try { return await p; }
  finally { if (launching.get(bot.id) === p) launching.delete(bot.id); }
}

function currentPage(session) {
  const pages = session.context.pages().filter((p) => !p.isClosed());
  if (!pages.length) return null;
  if (!session.page || session.page.isClosed()) session.page = pages[pages.length - 1];
  return session.page;
}

async function remember(session) {
  const page = currentPage(session);
  if (!page) return;
  session.lastUrl = page.url();
  session.lastTitle = await page.title().catch(() => "");
}

export async function closeBrowser(botId) {
  const session = sessions.get(botId);
  sessions.delete(botId);
  if (session) {
    try { await session.context.close(); } catch {}
  }
  return { ok: true, closed: Boolean(session) };
}

export async function closeAllBrowsers() {
  await Promise.allSettled([...sessions.keys()].map((id) => closeBrowser(id)));
}

function normalizeUrl(raw) {
  let url = String(raw || "").trim();
  if (!url) throw new Error("请提供网址");
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = "https://" + url;
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error("网址无效：" + raw); }
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("只支持 http 或 https 网址");
  return parsed.href;
}

async function locate(page, args, { requireTarget = true } = {}) {
  const selector = String(args?.selector || "").trim();
  const text = String(args?.text ?? "").trim();
  if (selector) return page.locator(selector).first();
  if (args?.targetText) {
    const t = String(args.targetText);
    const byRole = page.getByRole("button", { name: t }).or(page.getByRole("link", { name: t }));
    if (await byRole.count()) return byRole.first();
    return page.getByText(t, { exact: false }).first();
  }
  if (!requireTarget && text && !selector) return null;
  throw new Error("请提供 selector（CSS 选择器）或要点击的文字");
}

async function pageSummary(session) {
  await remember(session);
  return { url: session.lastUrl, title: session.lastTitle, browser: session.label };
}

export function registerBrowserTools({ tools, toolRegistry, conv, settings, sendEvent, signal, bot, generatedMedia, fileTracker = null, planMode = false }) {
  if (bot.browserEnabled !== true) return;
  const add = (name, description, parameters, run) => {
    if (planMode && !["browser_get_text", "browser_screenshot"].includes(name)) return;
    tools.push({ fullName: name, source: "browser", sourceName: "本地浏览器", description, parameters });
    toolRegistry.set(name, {
      kind: "browser",
      sourceName: "本地浏览器",
      displayName: name,
      async run(args) {
        const current = sessions.get(bot.id);
        if (current?.userControl && name !== "browser_close") {
          return { error: "用户正在接管本地浏览器，请等用户点击“交给 Bot”后再操作。" };
        }
        if (name !== "browser_close") {
          const cat = ["browser_get_text", "browser_screenshot"].includes(name) ? "read" : "browser";
          const g = await gateTool({
            category: cat, toolName: name, kind: "browser",
            summary: "本地浏览器操作：" + name + (args?.url ? " " + args.url : args?.selector ? " " + args.selector : ""),
            risky: ["browser_upload", "browser_download"].includes(name),
            conv, settings, sendEvent, signal, bot
          });
          if (!g.allowed) return { denied: true, error: g.error || "用户拒绝该浏览器操作" };
        }
        const session = name === "browser_open" || name === "browser_close" ? null : sessions.get(bot.id);
        if (session) session.busy++;
        try { return await run(args || {}); }
        finally { if (session) session.busy = Math.max(0, session.busy - 1); }
      }
    });
  };

  const requirePage = () => {
    const session = sessions.get(bot.id);
    const page = alive(session) ? currentPage(session) : null;
    if (!page) throw new Error("本地浏览器尚未打开页面，请先调用 browser_open。");
    return { session, page };
  };

  add("browser_open", "在本机浏览器中打开一个网页（http/https）。默认显示浏览器窗口，方便用户观看。返回页面标题和网址。", {
    type: "object",
    properties: { url: { type: "string", description: "要打开的网址" } },
    required: ["url"]
  }, async (args) => {
    const url = normalizeUrl(args.url);
    const allowed = await gateNetwork({ conv, settings, sendEvent, signal, bot, url });
    if (!allowed) return { denied: true, error: "用户拒绝访问网络" };
    const session = await getSession(bot);
    session.busy++;
    try {
      let page = currentPage(session);
      if (!page) page = session.page = await session.context.newPage();
      const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
      await page.waitForLoadState("load", { timeout: 10000 }).catch(() => {});
      return { ok: true, status: response?.status() ?? null, ...(await pageSummary(session)) };
    } finally {
      session.busy = Math.max(0, session.busy - 1);
    }
  });

  add("browser_get_text", "读取当前网页的文字内容。可提供 CSS 选择器只读取某个区域；不提供时读取整个页面正文。", {
    type: "object",
    properties: { selector: { type: "string", description: "可选 CSS 选择器" } }
  }, async (args) => {
    const { session, page } = requirePage();
    const selector = String(args.selector || "").trim();
    const text = selector
      ? await page.locator(selector).first().innerText({ timeout: 10000 })
      : await page.locator("body").innerText({ timeout: 10000 });
    const clean = text.replace(/\n{3,}/g, "\n\n").trim();
    return { ...(await pageSummary(session)), text: clean.slice(0, 20000), truncated: clean.length > 20000 };
  });

  add("browser_click", "点击当前网页中的元素。提供 selector（CSS 选择器），或提供 targetText（按钮、链接或文字）。", {
    type: "object",
    properties: {
      selector: { type: "string", description: "CSS 选择器" },
      targetText: { type: "string", description: "要点击的按钮、链接或文字" }
    }
  }, async (args) => {
    const { session, page } = requirePage();
    const target = await locate(page, args);
    const allowed = await gateNetwork({ conv, settings, sendEvent, signal, bot, url: page.url() + "（点击页面元素）" });
    if (!allowed) return { denied: true, error: "用户拒绝操作浏览器" };
    const popupPromise = session.context.waitForEvent("page", { timeout: 1500 }).catch(() => null);
    await target.click({ timeout: 15000 });
    const popup = await Promise.race([popupPromise, page.waitForTimeout(400).then(() => null)]);
    if (popup) session.page = popup;
    await currentPage(session)?.waitForLoadState("domcontentloaded", { timeout: 10000 }).catch(() => {});
    return { ok: true, ...(await pageSummary(session)) };
  });

  add("browser_type", "在当前网页的输入框中输入文字。selector 为输入框的 CSS 选择器；submit 为 true 时输入后按回车。", {
    type: "object",
    properties: {
      selector: { type: "string", description: "输入框的 CSS 选择器" },
      text: { type: "string", description: "要输入的文字" },
      submit: { type: "boolean", description: "输入后是否按回车" }
    },
    required: ["selector", "text"]
  }, async (args) => {
    const { session, page } = requirePage();
    const selector = String(args.selector || "").trim();
    if (!selector) throw new Error("请提供输入框的 selector");
    await page.locator(selector).first().fill(String(args.text ?? ""), { timeout: 15000 });
    if (args.submit === true) {
      await page.locator(selector).first().press("Enter");
      await page.waitForLoadState("domcontentloaded", { timeout: 10000 }).catch(() => {});
    }
    return { ok: true, submitted: args.submit === true, ...(await pageSummary(session)) };
  });

  add("browser_screenshot", "截取当前网页的屏幕截图。截图会保存到文件库，并直接显示在对话中。", {
    type: "object",
    properties: { fullPage: { type: "boolean", description: "是否截取整个页面，默认只截取可见区域" } }
  }, async (args) => {
    const { session, page } = requirePage();
    const buffer = await page.screenshot({ fullPage: args.fullPage === true, type: "png", timeout: 20000 });
    await remember(session);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const file = saveFileBuffer(buffer, {
      name: "浏览器截图-" + stamp + ".png",
      mimeType: "image/png",
      source: "browser",
      conversationId: conv.id,
      botId: bot.id,
      prompt: session.lastTitle || session.lastUrl
    });
    const media = mediaAttachment(file);
    generatedMedia.push(media);
    sendEvent("media_ready", { kind: "image", media: [media] });
    return { ok: true, fileId: file.id, url: media.url, name: file.name, note: "截图已保存到文件库并显示在对话中", ...(await pageSummary(session)) };
  });

  add("browser_upload", "在网页的文件上传控件中选择本机文件。受沙箱路径防护与审批控制。", {
    type: "object",
    properties: {
      selector: { type: "string", description: "input[type=file] 的 CSS 选择器" },
      path: { type: "string", description: "要上传的本机文件路径（相对路径基于项目文件夹）" }
    },
    required: ["selector", "path"]
  }, async (args) => {
    const { session, page } = requirePage();
    const target = resolveWorkspaceTarget(conv.workspacePath || process.cwd(), args.path);
    const guard = checkFileAccess(target, conv, "上传");
    if (!guard.ok) { logSandboxBlock(conv, guard.error); return { denied: true, error: guard.error }; }
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) throw new Error("要上传的文件不存在：" + target);
    await page.locator(String(args.selector)).first().setInputFiles(target, { timeout: 15000 });
    return { ok: true, uploaded: target, ...(await pageSummary(session)) };
  });

  add("browser_download", "点击网页中的下载按钮或链接并保存下载的文件到项目文件夹，自动登记到资料库。", {
    type: "object",
    properties: {
      selector: { type: "string", description: "下载链接或按钮的 CSS 选择器" },
      targetText: { type: "string", description: "或按钮/链接上的文字" },
      savePath: { type: "string", description: "可选：保存路径（相对路径基于项目文件夹）" }
    }
  }, async (args) => {
    const { session, page } = requirePage();
    const loc = await locate(page, args);
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 30000 }),
      loc.click({ timeout: 15000 })
    ]);
    const suggested = download.suggestedFilename() || "download.bin";
    const baseDir = conv.workspacePath || path.join(DATA_DIR, "tmp");
    const target = args.savePath ? resolveWorkspaceTarget(baseDir, args.savePath) : path.join(baseDir, suggested);
    const guard = checkFileAccess(target, conv, "保存下载文件到");
    if (!guard.ok) { logSandboxBlock(conv, guard.error); return { denied: true, error: guard.error }; }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    await download.saveAs(target);
    const res = { ok: true, path: target, name: path.basename(target) };
    if (fileTracker) {
      try { const chip = fileTracker.add(target, "created", "browser_download"); if (chip) res.files = [chip]; } catch {}
    }
    return res;
  });

  add("browser_close", "关闭本 Bot 打开的本地浏览器。", { type: "object", properties: {} }, async () => {
    return closeBrowser(bot.id);
  });
}


async function viewportOf(page) {
  const vp = page.viewportSize();
  if (vp) return vp;
  return page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })).catch(() => ({ width: 1280, height: 860 }));
}

async function captureFrame(bot) {
  const session = sessions.get(bot.id);
  const page = alive(session) ? currentPage(session) : null;
  if (!page) return null;
  const buffer = await page.screenshot({ type: "jpeg", quality: 62, timeout: 15000 });
  await remember(session);
  session.viewport = await viewportOf(page);
  return { buffer, session, page };
}

function findBot(getBots, id) {
  return getBots().find((b) => b.id === id);
}

async function applyInput(bot, body) {
  const action = String(body?.action || "");
  if (action === "open") {
    if (bot.browserEnabled !== true) throw new Error("请先允许这个 Bot 使用本地浏览器");
    const session = await getSession(bot);
    let page = currentPage(session);
    if (!page) page = session.page = await session.context.newPage();
    const url = String(body.url || "").trim();
    if (url) {
      await page.goto(normalizeUrl(url), { waitUntil: "domcontentloaded", timeout: 45000 });
    }
    await remember(session);
    return browserStatus(bot);
  }
  const session = sessions.get(bot.id);
  const page = alive(session) ? currentPage(session) : null;
  if (!page) throw new Error("本地浏览器尚未打开");
  if (action === "control") {
    session.userControl = body.user === true;
    return browserStatus(bot);
  }
  if (!session.userControl && !["back", "forward", "reload", "goto"].includes(action)) {
    throw new Error("请先点击“接管”，再操作页面");
  }
  if (action === "goto") {
    await page.goto(normalizeUrl(body.url), { waitUntil: "domcontentloaded", timeout: 45000 });
  } else if (action === "back") {
    await page.goBack({ waitUntil: "domcontentloaded", timeout: 20000 }).catch(() => {});
  } else if (action === "forward") {
    await page.goForward({ waitUntil: "domcontentloaded", timeout: 20000 }).catch(() => {});
  } else if (action === "reload") {
    await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
  } else if (action === "click") {
    const vp = await viewportOf(page);
    const x = Math.max(0, Math.min(vp.width - 1, Number(body.x) * vp.width));
    const y = Math.max(0, Math.min(vp.height - 1, Number(body.y) * vp.height));
    await page.mouse.click(x, y);
  } else if (action === "scroll") {
    await page.mouse.wheel(Number(body.dx) || 0, Number(body.dy) || 0);
  } else if (action === "type") {
    const text = String(body.text || "");
    if (text) await page.keyboard.type(text, { delay: 8 });
  } else if (action === "key") {
    const key = String(body.key || "");
    if (key) await page.keyboard.press(key);
  } else {
    throw new Error("不支持的浏览器操作");
  }
  await remember(session);
  session.viewport = await viewportOf(page);
  return browserStatus(bot);
}

async function streamFrames(req, res, bot) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive"
  });
  const send = (event, data) => {
    if (!res.writableEnded) res.write("event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n");
  };
  let closed = false;
  let cdp = null;
  let timer = null;
  const stop = async () => {
    if (closed) return;
    closed = true;
    if (timer) clearInterval(timer);
    if (cdp) {
      try { await cdp.send("Page.stopScreencast"); } catch {}
      try { await cdp.detach(); } catch {}
    }
    try { res.end(); } catch {}
  };
  req.on("close", () => { stop(); });

  const session = sessions.get(bot.id);
  const page = alive(session) ? currentPage(session) : null;
  if (!page) {
    send("status", browserStatus(bot));
    const idle = setInterval(() => {
      const live = sessions.get(bot.id);
      if (alive(live) && currentPage(live)) {
        clearInterval(idle);
        streamFramesContinue(req, res, bot, send, () => closed).catch(() => stop());
      } else send("status", browserStatus(bot));
    }, 1500);
    req.on("close", () => clearInterval(idle));
    return;
  }
  await streamFramesContinue(req, res, bot, send, () => closed, (next) => { cdp = next; }, (next) => { timer = next; });
}

async function streamFramesContinue(req, res, bot, send, isClosed, setCdp, setTimer) {
  const session = sessions.get(bot.id);
  const page = alive(session) ? currentPage(session) : null;
  if (!page) { send("status", browserStatus(bot)); return; }
  send("status", { ...browserStatus(bot), viewport: await viewportOf(page) });
  try {
    const cdp = await session.context.newCDPSession(page);
    setCdp?.(cdp);
    cdp.on("Page.screencastFrame", async (frame) => {
      if (isClosed()) return;
      send("frame", { data: frame.data, metadata: frame.metadata || null });
      try { await cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }); } catch {}
    });
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: 1280, maxHeight: 860, everyNthFrame: 1 });
    const shot = await page.screenshot({ type: "jpeg", quality: 62 }).catch(() => null);
    if (shot && !isClosed()) send("frame", { data: shot.toString("base64") });
  } catch {
    const tick = async () => {
      if (isClosed()) return;
      try {
        const live = sessions.get(bot.id);
        const p = alive(live) ? currentPage(live) : null;
        if (!p) { send("status", browserStatus(bot)); return; }
        const shot = await p.screenshot({ type: "jpeg", quality: 58 });
        send("frame", { data: shot.toString("base64") });
        send("status", browserStatus(bot));
      } catch {}
    };
    await tick();
    setTimer?.(setInterval(tick, 700));
  }
}

export function registerBrowserRoutes(app, { getBots }) {
  app.get("/api/browsers", (_req, res) => {
    res.json({ platform: process.platform, browsers: detectBrowsers().map(({ id, label }) => ({ id, label })) });
  });
  app.get("/api/bots/:id/browser", (req, res) => {
    const bot = getBots().find((b) => b.id === req.params.id);
    if (!bot) return res.status(404).json({ error: "智能体不存在" });
    res.json(browserStatus(bot));
  });
  app.post("/api/bots/:id/browser/close", async (req, res) => {
    const bot = getBots().find((b) => b.id === req.params.id);
    if (!bot) return res.status(404).json({ error: "智能体不存在" });
    await closeBrowser(bot.id);
    res.json(browserStatus(bot));
  });
  app.get("/api/bots/:id/browser/frame", async (req, res) => {
    const bot = findBot(getBots, req.params.id);
    if (!bot) return res.status(404).json({ error: "智能体不存在" });
    try {
      const frame = await captureFrame(bot);
      if (!frame) return res.status(204).end();
      res.setHeader("Content-Type", "image/jpeg");
      res.setHeader("Cache-Control", "no-store");
      res.end(frame.buffer);
    } catch (err) {
      res.status(500).json({ error: err.message || "无法截取浏览器画面" });
    }
  });
  app.get("/api/bots/:id/browser/stream", async (req, res) => {
    const bot = findBot(getBots, req.params.id);
    if (!bot) return res.status(404).json({ error: "智能体不存在" });
    await streamFrames(req, res, bot);
  });
  app.post("/api/bots/:id/browser/open", async (req, res) => {
    const bot = findBot(getBots, req.params.id);
    if (!bot) return res.status(404).json({ error: "智能体不存在" });
    try { res.json(await applyInput(bot, { ...(req.body || {}), action: "open" })); }
    catch (err) { res.status(400).json({ error: err.message || "无法打开浏览器" }); }
  });
  app.post("/api/bots/:id/browser/input", async (req, res) => {
    const bot = findBot(getBots, req.params.id);
    if (!bot) return res.status(404).json({ error: "智能体不存在" });
    try { res.json(await applyInput(bot, req.body || {})); }
    catch (err) { res.status(400).json({ error: err.message || "操作失败" }); }
  });
}
