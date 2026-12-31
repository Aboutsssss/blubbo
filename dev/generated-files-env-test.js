import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-generated-"));
process.env.BLUBBO_DATA_DIR = path.join(temp, "data");
const project = path.join(temp, "project");
fs.mkdirSync(project);
fs.mkdirSync(process.env.BLUBBO_DATA_DIR);

try {
  const env = await import("../server/runtime-env.js");
  const runner = await import("../server/command-runner.js");
  const { registerAgentTools } = await import("../server/agent-tools.js");
  const { createFileTracker } = await import("../server/generated-files.js");
  const files = await import("../server/files.js");
  const { botLibraryFiles } = await import("../server/bot-library.js");
  const { checkCommand } = await import("../server/sandbox.js");
  const { isPowerShellRisky } = await import("../server/powershell-parse.js");

  const conv = { id: "c1", workspacePath: project, permissionMode: "full" };
  const bot = { id: "b1", name: "test" };
  const events = [];
  const fileTracker = createFileTracker({ conv, bot, sendEvent: (name, data) => events.push({ name, data }) });
  const tools = [], toolRegistry = new Map();
  const environment = await env.initEnvironment();
  registerAgentTools({ tools, toolRegistry, conv, settings: {}, sendEvent() {}, bot, fileTracker, environment });
  const run = (name, args) => toolRegistry.get(name).run(args);

  const written = await run("write_file", { path: "说明.txt", content: "中文内容" });
  assert.equal(written.ok, true);
  assert.equal(written.files[0].path, path.join(project, "说明.txt"));

  if (process.platform !== "win32") {
    fs.writeFileSync(path.join(project, "make.cjs"), [
      "const fs=require('fs');",
      "fs.writeFileSync('工资表.xlsx','xlsx-data');",
      "fs.writeFileSync('说明.txt','修改后的中文内容');",
      "for(const d of ['node_modules','.git','tmp']){fs.mkdirSync(d,{recursive:true});fs.writeFileSync(d+'/ignored.txt','x');}",
      "fs.writeFileSync('scratch.tmp','x');"
    ].join("\n"));
    // Remove the helper from tracking expectations by registering changes through a command.
    const before = new Set(files.listFiles().map((f) => f.name));
    const result = await run("run_command", { command: "node make.cjs" });
    assert.equal(result.exitCode, 0, JSON.stringify(result));
    const registered = files.listFiles();
    assert(registered.some((f) => f.name === "工资表.xlsx"));
    assert(!registered.some((f) => ["ignored.txt", "scratch.tmp"].includes(f.name)));
    assert.match(fs.readFileSync(registered.find((f) => f.name === "说明.txt").externalPath, "utf8"), /修改后/);
    assert(before.has("说明.txt"));

    const failed = await run("run_command", { command: "echo '具体错误' >&2; exit 7" });
    assert.equal(failed.exitCode, 7);
    assert.match(failed.stderr, /具体错误/);

    const partial = await run("run_command", { command: "printf partial > partial.txt; exit 2" });
    assert.equal(partial.exitCode, 2);
    assert(files.listFiles().some((f) => f.name === "partial.txt"));
  }

  assert(events.some((e) => e.name === "files_changed"));
  const note = files.listFiles().find((f) => f.name === "说明.txt");
  assert.equal(note.storedName, null);
  assert(JSON.stringify(botLibraryFiles(bot.id)).includes("说明.txt"));
  fs.renameSync(note.externalPath, note.externalPath + ".moved");
  assert.equal(files.getFile(note.id).missing, true);
  fs.renameSync(note.externalPath + ".moved", note.externalPath);
  assert.equal(files.getFile(note.id).missing, false);
  files.deleteFile(note.id);
  assert(fs.existsSync(note.externalPath));

  const winps = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
  const pwsh = "C:\\Program Files\\PowerShell\\7\\pwsh.exe";
  const winEnv = { Path: "C:\\Tools", SystemRoot: "C:\\Windows", ProgramFiles: "C:\\Program Files" };
  assert.equal(env.selectShell({ platform: "win32", env: winEnv, exists: (p) => [winps, pwsh].includes(p) }).path, pwsh);
  assert.equal(env.selectShell({ platform: "win32", env: winEnv, exists: (p) => p === winps }).path, winps);
  assert.equal(env.selectShell({ platform: "win32", env: winEnv, exists: () => false }).kind, "cmd");
  assert.equal(env.selectShell({ platform: "linux" }).kind, "posix");
  assert.match(env.osName("win32", "10.0.19044"), /Windows 10/);

  if (process.platform !== "win32") {
    const fake = path.join(temp, "powershell.exe");
    fs.writeFileSync(fake, [
      "#!" + process.execPath,
      "const fs=require('fs');",
      "let input='';process.stdin.setEncoding('utf8');",
      "process.stdin.on('data',d=>input+=d);",
      "process.stdin.on('end',()=>{",
      " const m=input.match(/FromBase64String\\('([^']+)'\\)/);",
      " const cmd=Buffer.from(m[1],'base64').toString('utf8');",
      " fs.writeFileSync(" + JSON.stringify(path.join(temp, "capture.json")) + ",JSON.stringify({args:process.argv.slice(2),input,cmd}));",
      " if(cmd.includes('失败')){process.stderr.write('#< CLIXML\\n<Objs><S S=\"Error\">找不到命令_x000D__x000A_</S></Objs>');process.exit(3);}",
      " process.stdout.write(cmd);",
      "});"
    ].join("\n"));
    fs.chmodSync(fake, 0o755);
    const fakeInfo = {
      platform: "win32", os: env.osName("win32", "10.0.19044"),
      shell: { kind: "powershell", name: "Windows PowerShell 5.1", path: fake, version: "5.1" },
      node: { path: "C:\\Blubbo\\runtime\\node.exe", version: "v26.15.1", bundled: true },
      python: { available: false }, git: { available: false }
    };
    const command = "Write-Output '中文 \"引号\" $value'\nGet-ChildItem -Force";
    const result = await runner.runShell(command, project, undefined, { environment: fakeInfo });
    assert.equal(result.exitCode, 0, JSON.stringify(result));
    assert.equal(result.stdout, command);
    const capture = JSON.parse(fs.readFileSync(path.join(temp, "capture.json"), "utf8"));
    assert(capture.args.includes("-NoProfile"));
    assert.match(capture.input, /OutputEncoding/);
    assert.match(capture.input, /chcp\.com 65001/);
    const error = await runner.runShell("失败", project, undefined, { environment: fakeInfo });
    assert.equal(error.exitCode, 3);
    assert.match(error.stderr, /找不到命令/);
    const prompt = env.environmentPrompt(fakeInfo, "D:\\ooo", "D:\\ooo");
    for (const s of ["Windows 10", "PowerShell", "D:\\ooo", "内置", "Python：不可用"]) assert(prompt.includes(s), s);
    assert.match(env.commandDescription(fakeInfo), /PowerShell/);
  }

  assert.equal(checkCommand("Get-ChildItem -Force | Select-Object -First 50", conv).ok, true);
  assert.equal(checkCommand("ri -Recurse -Force C:\\", conv).ok, false);
  assert.equal(checkCommand("Set-ItemProperty -Path HKLM:\\Software\\Test -Name x -Value 1", conv).ok, false);
  assert.equal(checkCommand("Get-Content -LiteralPath \"$HOME\\.ssh\\id_rsa\"", conv).ok, false);
  assert.equal(isPowerShellRisky("Remove-Item -LiteralPath .\\a.txt"), true);
  console.log("generated-files-env-test: all passed");
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
