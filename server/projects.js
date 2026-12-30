import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { readJson, writeJson, uid, getConversations, saveConversations, getBots, saveBots } from "./store.js";
import { normalizeAbsolutePath, parentDirectory, listWindowsDrives, WINDOWS_DRIVES } from "./fs-paths.js";

export function getProjects() { return readJson("projects.json", []); }
function saveProjects(projects) { writeJson("projects.json", projects); }

function fail(message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { status, extra });
}

export function browseDirectories(requested) {
  const win = process.platform === "win32";
  const drives = win ? listWindowsDrives() : [];
  if (win && requested === WINDOWS_DRIVES) {
    return { path: "", parent: null, isRoot: true, platform: process.platform, drives, dirs: drives };
  }
  const target = normalizeAbsolutePath(String(requested || os.homedir()));
  let st;
  try { st = fs.statSync(target); } catch { throw fail("目录不存在", 404); }
  if (!st.isDirectory()) throw fail("所选路径不是文件夹", 404);
  let entries;
  try {
    entries = fs.readdirSync(target, { withFileTypes: true })
      .filter((e) => {
        if (e.name.startsWith(".")) return false;
        if (e.isDirectory()) return true;
        if (e.isSymbolicLink()) {
          try { return fs.statSync(path.join(target, e.name)).isDirectory(); } catch { return false; }
        }
        return false;
      })
      .map((e) => ({ name: e.name, path: path.join(target, e.name) }))
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  } catch (err) {
    throw fail("无法读取目录：" + err.message, 403);
  }
  return { path: target, parent: parentDirectory(target), platform: process.platform, drives, dirs: entries.slice(0, 300) };
}

export function checkDirectory(input, create = false) {
  let target = normalizeAbsolutePath(input);
  let st = null;
  try { st = fs.statSync(target); }
  catch (err) {
    if (err.code !== "ENOENT") throw fail("无法访问文件夹：" + err.message);
  }
  if (!st) {
    if (!create) throw fail("文件夹不存在：" + target, 400, { code: "FOLDER_MISSING" });
    try {
      fs.mkdirSync(target, { recursive: true });
      st = fs.statSync(target);
    } catch (err) { throw fail("无法创建文件夹：" + err.message); }
  }
  if (!st.isDirectory()) throw fail("所选路径是文件，不是文件夹");
  return target;
}

function projectFields(body, previous = {}) {
  const name = String(body.name ?? previous.name ?? "").trim();
  if (!name) throw fail("请输入项目名称");
  if (name.length > 80) throw fail("项目名称不能超过 80 个字符");
  const defaultBotId = String(body.defaultBotId ?? previous.defaultBotId ?? "");
  if (defaultBotId && !getBots().some((b) => b.id === defaultBotId)) throw fail("默认 Bot 不存在");
  const inputPath = body.folderPath ?? previous.folderPath;
  // Allow renaming or editing metadata even if an existing project folder was moved.
  let folderPath;
  if (previous.id && typeof inputPath === "string" && normalizeAbsolutePath(inputPath) === previous.folderPath && !body.createFolder) {
    folderPath = previous.folderPath;
  } else {
    folderPath = checkDirectory(inputPath, body.createFolder === true);
  }
  return {
    name,
    folderPath,
    description: String(body.description ?? previous.description ?? "").trim().slice(0, 2000),
    defaultBotId
  };
}

const route = (fn) => (req, res) => {
  try { fn(req, res); }
  catch (err) { res.status(err.status || 500).json({ error: err.message, ...(err.extra || {}) }); }
};

export function registerProjectRoutes(app) {
  app.get("/api/projects", route((_req, res) => res.json(getProjects())));
  app.get("/api/fs/info", route((_req, res) => res.json({ platform: process.platform, home: os.homedir() })));

  app.post("/api/projects", route((req, res) => {
    const fields = projectFields(req.body || {});
    const now = new Date().toISOString();
    const project = { id: uid("project"), ...fields, createdAt: now, updatedAt: now };
    const projects = getProjects();
    projects.push(project);
    saveProjects(projects);
    res.status(201).json(project);
  }));

  app.put("/api/projects/:id", route((req, res) => {
    const projects = getProjects();
    const idx = projects.findIndex((p) => p.id === req.params.id);
    if (idx < 0) throw fail("项目不存在", 404);
    const updated = { ...projects[idx], ...projectFields(req.body || {}, projects[idx]), updatedAt: new Date().toISOString() };
    projects[idx] = updated;
    saveProjects(projects);
    const convs = getConversations();
    let changed = false;
    for (const c of convs) {
      if (c.projectId === updated.id && c.workspacePath !== updated.folderPath) {
        c.workspacePath = updated.folderPath;
        changed = true;
      }
    }
    if (changed) saveConversations(convs);
    res.json(updated);
  }));

  app.delete("/api/projects/:id", route((req, res) => {
    const projects = getProjects();
    if (!projects.some((p) => p.id === req.params.id)) throw fail("项目不存在", 404);
    saveProjects(projects.filter((p) => p.id !== req.params.id));
    const convs = getConversations();
    let changed = false;
    for (const c of convs) {
      if (c.projectId === req.params.id) {
        c.projectId = null;
        c.workspacePath = "";
        changed = true;
      }
    }
    if (changed) saveConversations(convs);
    const bots = getBots();
    let botsChanged = false;
    for (const b of bots) {
      if (b.defaultProjectId === req.params.id) { b.defaultProjectId = ""; botsChanged = true; }
    }
    if (botsChanged) saveBots(bots);
    res.json({ ok: true });
  }));
}
