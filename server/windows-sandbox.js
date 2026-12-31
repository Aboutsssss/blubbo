import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DATA_DIR, writeJson } from "./store.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ISOLATION_DEFAULTS = {
  mode:"off", fallback:"block", memoryMB:1024, cpuPercent:50, maxProcesses:16,
  timeoutSec:600, runtimeDirs:[], strictAllowNetworkApproval:false
};
const fail=(m,status=400)=>Object.assign(new Error(m),{status});

export function getIsolationSettings(){
  const file=path.join(DATA_DIR,"windows-sandbox.json");
  let data={};
  try{data=JSON.parse(fs.readFileSync(file,"utf8"));}
  catch(e){
    if(e.code!=="ENOENT")throw fail("无法读取系统沙箱设置，已停止执行："+e.message);
  }
  return {...ISOLATION_DEFAULTS,...data};
}
export function saveIsolationSettings(patch={}){
  const next={...getIsolationSettings()};
  if(patch.mode!==undefined){
    if(!["off","standard","strict"].includes(patch.mode))throw fail("沙箱模式无效");
    next.mode=patch.mode;
  }
  if(patch.fallback!==undefined){
    if(!["block","ask"].includes(patch.fallback))throw fail("降级选项无效");
    next.fallback=patch.fallback;
  }
  for(const [key,min,max] of [["memoryMB",128,16384],["cpuPercent",5,100],["maxProcesses",1,128],["timeoutSec",10,3600]]){
    if(patch[key]!==undefined){
      const n=patch[key]===null||patch[key]===""?NaN:Number(patch[key]);
      if(!Number.isInteger(n)||n<min||n>max)throw fail("沙箱限制无效："+key);
      next[key]=n;
    }
  }
  if(patch.runtimeDirs!==undefined){
    if(!Array.isArray(patch.runtimeDirs)||patch.runtimeDirs.length>30)throw fail("运行时目录无效");
    next.runtimeDirs=patch.runtimeDirs.map(v=>String(v).trim()).filter(Boolean);
    for(const d of next.runtimeDirs){
      if(!path.isAbsolute(d))throw fail("运行时目录必须是绝对路径："+d);
      const resolved=path.resolve(d);
      if(path.dirname(resolved)===resolved||resolved===path.resolve(os.homedir()))throw fail("运行时目录范围过大："+d);
    }
  }
  if(patch.strictAllowNetworkApproval!==undefined)next.strictAllowNetworkApproval=Boolean(patch.strictAllowNetworkApproval);
  writeJson("windows-sandbox.json",next);
  return next;
}

export function sandboxHelper(){
  const candidates=[
    path.join(ROOT,"windows","sandbox","BlubboSandbox.exe"),
    path.resolve(ROOT,"..","BlubboSandbox.exe")
  ];
  return candidates.find(p=>fs.existsSync(p))||"";
}
let probeCache=null;
export async function isolationStatus(refresh=false){
  const settings=getIsolationSettings();
  if(process.platform!=="win32")return {settings,available:false,platform:process.platform,reason:"系统级命令隔离目前仅支持 Windows。当前系统仍可对 Blubbo 的文件工具应用相同的文件范围限制。",verifiedOnWindows:false};
  const helper=sandboxHelper();
  if(!helper)return {settings,available:false,platform:process.platform,reason:"未找到 BlubboSandbox.exe，请重新安装完整的 Windows 版本。",verifiedOnWindows:false};
  if(!refresh&&probeCache&&Date.now()-probeCache.time<60000)return {...probeCache.value,settings};
  const probe=await new Promise(resolve=>{
    execFile(helper,["--probe"],{windowsHide:true,timeout:5000,encoding:"utf8"},(err,stdout)=>{
      try{resolve(JSON.parse(String(stdout).trim()));}
      catch{resolve({ok:false,error:err?.message||"沙箱检查失败"});}
    });
  });
  const value={available:Boolean(probe.ok),platform:process.platform,reason:probe.ok?"":(probe.error||"沙箱检查失败"),warnings:probe.warnings||[],verifiedOnWindows:false};
  probeCache={time:Date.now(),value};
  return {...value,settings};
}

export function within(root,target){
  if(!root||!target)return false;
  const norm=p=>process.platform==="win32"?path.resolve(p).toLowerCase():path.resolve(p);
  const rel=path.relative(norm(root),norm(target));
  return rel===""||(rel!==".."&&!rel.startsWith(".."+path.sep)&&!path.isAbsolute(rel));
}
function canonical(p){
  let cur=path.resolve(p);const rest=[];
  while(!fs.existsSync(cur)){
    const parent=path.dirname(cur);
    if(parent===cur)break;
    rest.unshift(path.basename(cur));cur=parent;
  }
  try{return path.join(fs.realpathSync(cur),...rest);}catch{return path.resolve(p);}
}
export function runtimeDirectories(settings=getIsolationSettings()){
  const dirs=[...settings.runtimeDirs];
  const nodeDir=path.dirname(process.execPath);
  if(fs.existsSync(path.join(nodeDir,"NODE-LICENSE.txt")))dirs.push(nodeDir);
  return [...new Set(dirs)];
}
export function isolationFileAccess(target,conv,action="访问"){
  const s=getIsolationSettings();
  if(s.mode==="off")return null;
  const root=conv?.workspacePath?canonical(conv.workspacePath):"";
  const real=canonical(target);
  const writing=/写入|修改|删除|保存|创建|在目录中运行|移动/.test(action);
  if(root&&within(root,real)){
    if(within(canonical(path.join(DATA_DIR,"windows-sandbox.json")),real)||within(canonical(path.join(DATA_DIR,"sandbox-runs")),real))return {ok:false,error:"沙箱禁止访问系统沙箱配置"};
    if(writing){
      const first=path.relative(root,real).split(path.sep)[0]?.toLowerCase();
      if([".git",".codex",".agents",".blubbo"].includes(first))return {ok:false,error:"沙箱禁止修改项目中的 "+first+" 目录"};
    }
    return {ok:true};
  }
  if(!writing&&s.mode==="standard")return {ok:true};
  if(!writing&&s.mode==="strict"&&runtimeDirectories(s).some(d=>within(canonical(d),real)))return {ok:true};
  return {ok:false,outside:true,path:real,error:"系统沙箱已阻止"+action+"项目文件夹之外的路径："+real};
}

export function filteredEnvironment(env={}){
  const out={};
  for(const [k,v] of Object.entries(env)){
    if(v===undefined||v===null)continue;
    if(/(secret|token|password|passwd|api[_-]?key|credential|private[_-]?key|authorization|cookie)/i.test(k))continue;
    if(/^BLUBBO_/i.test(k))continue;
    out[k]=String(v);
  }
  return out;
}

function winQuote(arg){
  // Quote one Windows command-line argument using the MSVC parsing rules.
  let s=String(arg);
  if(s&&!/[\s"]/.test(s))return s;
  let out='"';
  let slashes=0;
  for(const c of s){
    if(c==="\\"){slashes++;continue;}
    if(c==='"'){out+="\\".repeat(slashes*2+1)+'"';slashes=0;continue;}
    out+="\\".repeat(slashes)+c;slashes=0;
  }
  return out+"\\".repeat(slashes*2)+'"';
}

export async function spawnIsolated({command,cwd,shell,env,input,options={}}){
  const settings=getIsolationSettings();
  const status=await isolationStatus();
  if(!status.available)throw fail("系统沙箱不可用，命令未执行："+status.reason);
  const root=options.isolation?.root;
  if(!root)throw fail("启用系统沙箱后，请先为当前对话选择项目文件夹。");
  const realRoot=canonical(root),realCwd=canonical(cwd);
  if(path.dirname(realRoot)===realRoot||realRoot===canonical(os.homedir()))throw fail("项目文件夹范围过大，不能启用沙箱："+realRoot);
  if(within(realRoot,canonical(DATA_DIR)))throw fail("项目文件夹包含 Blubbo 的数据目录，不能在其中运行沙箱命令。");
  if(within(realRoot,canonical(ROOT)))throw fail("项目文件夹包含 Blubbo 的程序目录，不能在其中运行沙箱命令。");
  if(!within(realRoot,realCwd))throw fail("命令工作目录不在项目文件夹中。");
  const systemRoot=process.env.SystemRoot||"C:\\Windows";
  let exe=shell.path||"";
  let args=[],commandLine="";
  if(shell.kind==="powershell"){
    args=options.powershellArgs||[];
  }else if(shell.kind==="cmd"){
    exe=exe||path.win32.join(systemRoot,"System32","cmd.exe");
    commandLine=winQuote(exe)+' /d /s /c "'+"chcp 65001 >nul & "+command+'"';
  }else{
    throw fail("Windows 沙箱不支持此命令解释器："+shell.name);
  }
  if(!path.win32.isAbsolute(exe))throw fail("无法确定命令解释器的完整路径。");
  const readDirs=runtimeDirectories(settings);
  if(settings.mode==="strict"&&!within(systemRoot,exe))readDirs.push(path.win32.dirname(exe));
  const timeoutSec=Math.max(1,Math.min(settings.timeoutSec,Math.ceil((options.timeout||120000)/1000)));
  const cfg={
    mode:settings.mode,root:realRoot,cwd:realCwd,exe,args,commandLine,
    input:Buffer.from(input||"","utf8").toString("base64"),
    env:filteredEnvironment(env),readDirs,network:Boolean(options.isolation?.network),
    memoryMB:settings.memoryMB,cpuPercent:settings.cpuPercent,timeoutSec,maxProcesses:settings.maxProcesses
  };
  const dir=fs.mkdtempSync(path.join(ensureTemp(),"run-"));
  const configFile=path.join(dir,"config.json");
  try{fs.writeFileSync(configFile,JSON.stringify(cfg),{mode:0o600});}
  catch(e){fs.rmSync(dir,{recursive:true,force:true});throw e;}
  let child;
  try{
    child=spawn(sandboxHelper(),[configFile],{cwd:realCwd,env:filteredEnvironment(env),windowsHide:true,stdio:["pipe","pipe","pipe"]});
  }catch(e){fs.rmSync(dir,{recursive:true,force:true});throw e;}
  child.blubboIsolated=true;
  child.blubboMode=settings.mode;
  child.stdin.on("error",()=>{});
  let cleaned=false;
  const cleanup=()=>{if(cleaned)return;cleaned=true;fs.rmSync(dir,{recursive:true,force:true});};
  child.once("close",cleanup);
  child.once("error",cleanup);
  return child;
}
function ensureTemp(){
  const d=path.join(DATA_DIR,"sandbox-runs");
  fs.mkdirSync(d,{recursive:true});return d;
}

export function registerIsolationRoutes(app){
  const guard=(req,res,next)=>{
    let same=true;
    try{if(req.headers.origin)same=new URL(req.headers.origin).host===req.headers.host;}catch{same=false;}
    const site=req.headers["sec-fetch-site"];
    if(!same||(site&&site!=="same-origin"&&site!=="none")||(req.method!=="GET"&&req.headers["x-blubbo-sandbox"]!=="1")){
      return res.status(403).json({error:"不允许从其他页面修改沙箱设置"});
    }
    next();
  };
  app.get("/api/isolation", guard, async (req, res) => {
    res.json(await isolationStatus(req.query.refresh === "1"));
  });
  app.put("/api/isolation", guard, async (req, res) => {
    try { saveIsolationSettings(req.body || {}); res.json(await isolationStatus()); }
    catch (e) { res.status(e.status || 500).json({ error: e.message }); }
  });
}
