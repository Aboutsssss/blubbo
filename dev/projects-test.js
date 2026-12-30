import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  normalizeAbsolutePath, parentDirectory, isInsideWorkspace,
  resolveWorkspaceTarget, listWindowsDrives, WINDOWS_DRIVES
} from "../server/fs-paths.js";

const win = (p) => normalizeAbsolutePath(p, "win32");
assert.equal(win("D:\\work\\shop"), "D:\\work\\shop");
assert.equal(win("d:/work/shop/"), "D:\\work\\shop");
assert.equal(win('"D:\\work\\中文 店铺"'), "D:\\work\\中文 店铺");
assert.equal(win("C:\\"), "C:\\");
assert.equal(win("D:\\work\\..\\shop\\.\\"), "D:\\shop");
assert.equal(win("\\\\server\\share\\folder\\"), "\\\\server\\share\\folder");
for (const invalid of ["", "work\\shop", "D:work", "D:", "\\work", "/work", "D:\\bad?name", "D:\\bad\0name"]) {
  assert.throws(() => win(invalid), undefined, "reject " + JSON.stringify(invalid));
}
assert.equal(parentDirectory("D:\\work\\shop", "win32"), "D:\\work");
assert.equal(parentDirectory("D:\\work", "win32"), "D:\\");
assert.equal(parentDirectory("D:\\", "win32"), WINDOWS_DRIVES);
assert.deepEqual(listWindowsDrives((p) => p === "C:\\" || p === "D:\\").map((d) => d.path), ["C:\\", "D:\\"]);
assert.equal(isInsideWorkspace("D:\\work\\shop", "d:\\WORK\\shop\\a.txt", "win32"), true);
assert.equal(isInsideWorkspace("D:\\work\\shop", "D:\\work\\shop2\\a.txt", "win32"), false);
assert.equal(isInsideWorkspace("D:\\work\\shop", "C:\\work\\shop", "win32"), false);
assert.equal(isInsideWorkspace("D:\\work\\shop", "D:\\work\\other", "win32"), false);
assert.equal(isInsideWorkspace("D:\\work\\shop", "D:\\work\\shop\\..notes", "win32"), true);
assert.equal(resolveWorkspaceTarget("D:\\work\\shop", "src\\index.js", "win32"), "D:\\work\\shop\\src\\index.js");
assert.equal(resolveWorkspaceTarget("D:\\work\\shop", "C:\\temp\\a.txt", "win32"), "C:\\temp\\a.txt");
assert.equal(resolveWorkspaceTarget("D:\\work\\shop", "\\temp", "win32"), "D:\\temp");
assert.equal(normalizeAbsolutePath("/tmp/example/", "linux"), "/tmp/example");
assert.equal(parentDirectory("/", "linux"), null);
console.log("ok: Windows and POSIX path handling");

if (process.argv.includes("--unit")) process.exit(0);

const base = "http://127.0.0.1:8795/api";
async function api(url, method = "GET", body, expected = null) {
  const r = await fetch(base + url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await r.json();
  if (expected !== null) assert.equal(r.status, expected, JSON.stringify(data));
  else assert.ok(r.ok, url + " " + r.status + " " + JSON.stringify(data));
  return data;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-projects-"));
const createdProjects = [];
const createdConvs = [];
try {
  const boot = await api("/bootstrap");
  const bot = boot.bots[0];
  const model = boot.models.find((m) => m.displayName.includes("模拟视觉")) || boot.models[0];
  const folder = path.join(tmp, "shop");

  const missing = await api("/projects", "POST", { name: "测试项目", folderPath: folder }, 400);
  assert.equal(missing.code, "FOLDER_MISSING");
  assert.equal(fs.existsSync(folder), false);
  await api("/projects", "POST", { name: "相对路径", folderPath: "relative" }, 400);

  const p = await api("/projects", "POST", {
    name: "测试项目", folderPath: folder, createFolder: true,
    description: "项目说明", defaultBotId: bot.id
  });
  createdProjects.push(p.id);
  assert.ok(fs.statSync(folder).isDirectory());
  assert.ok((await api("/projects")).some((x) => x.id === p.id));

  const c = await api("/conversations", "POST", { title: "项目测试", botId: bot.id, modelId: model.id, permissionMode: "full" });
  createdConvs.push(c.id);
  let updated = await api("/conversations/" + c.id + "/workspace", "PUT", { projectId: p.id });
  assert.equal(updated.projectId, p.id);
  assert.equal(updated.workspacePath, folder);

  const inherited = await api("/conversations", "POST", { projectId: p.id });
  createdConvs.push(inherited.id);
  assert.equal(inherited.projectId, p.id);
  assert.equal(inherited.workspacePath, folder);
  assert.equal(inherited.botId, bot.id);

  const response = await fetch(base + "/conversations/" + c.id + "/messages", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: "运行命令 echo project-ok", modelId: model.id })
  });
  const stream = await response.text();
  assert.ok(response.ok);
  assert.ok(stream.includes("project-ok"), stream.slice(-1500));
  const saved = await api("/conversations/" + c.id);
  assert.ok(JSON.stringify(saved.messages).includes(JSON.stringify(folder).slice(1, -1)), "command ran in project folder");

  const folder2 = path.join(tmp, "shop2");
  fs.mkdirSync(folder2);
  await api("/projects/" + p.id, "PUT", { name: "重命名项目", folderPath: folder2 });
  updated = await api("/conversations/" + c.id);
  assert.equal(updated.workspacePath, folder2);
  await api("/conversations/" + c.id + "/workspace", "PUT", { projectId: null });
  updated = await api("/conversations/" + c.id);
  assert.equal(updated.projectId, null);
  assert.equal(updated.workspacePath, "");

  updated = await api("/conversations/" + c.id + "/workspace", "PUT", { workspacePath: folder });
  assert.equal(updated.workspacePath, folder);
  assert.equal(updated.projectId, null);

  fs.rmdirSync(folder2);
  const missingResponse = await fetch(base + "/conversations/" + inherited.id + "/messages", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: "运行命令 echo should-not-run", modelId: model.id })
  });
  const missingStream = await missingResponse.text();
  assert.ok(missingStream.includes("当前工作区文件夹不存在"), missingStream.slice(-1500));

  const backup = await api("/backup");
  assert.ok(backup.data["projects.json"].some((x) => x.id === p.id));

  await api("/projects/" + p.id, "DELETE");
  createdProjects.splice(createdProjects.indexOf(p.id), 1);
  assert.ok(fs.existsSync(folder));
  updated = await api("/conversations/" + inherited.id);
  assert.equal(updated.projectId, null);
  console.log("ok: project CRUD, workspace, inheritance, command cwd, missing folder, backup, and folder preservation");
  console.log("ALL PROJECT TESTS PASSED");
} finally {
  for (const id of createdProjects) await api("/projects/" + id, "DELETE").catch(() => {});
  for (const id of createdConvs) await api("/conversations/" + id, "DELETE").catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}
