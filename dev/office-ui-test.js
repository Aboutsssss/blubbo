import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import pw from "playwright-core";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shots = process.env.BLUBBO_SHOTS || path.join(os.tmpdir(), "blubbo-office-shots-" + process.pid);
fs.mkdirSync(shots, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-ui102-"));
const project = path.join(tmp, "项目");
fs.mkdirSync(project);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let child, browser, mock;
const requests = [];
let count = 0;
try {
 mock = http.createServer(async (req, res) => {
  let raw = ""; for await (const c of req) raw += c;
  const body = JSON.parse(raw || "{}");
  if (!body.stream) { res.writeHead(200, {"Content-Type":"application/json"}); return res.end(JSON.stringify({choices:[{message:{role:"assistant",content:"完成"}}]})); }
  requests.push(body);
  res.writeHead(200, {"Content-Type":"text/event-stream"});
  const send = (delta, finish=null) => res.write("data: " + JSON.stringify({choices:[{index:0,delta,finish_reason:finish}]}) + "\n\n");
  const messages = body.messages || [];
  let lastUser = -1;
  messages.forEach((m,i)=>{if(m.role==="user") lastUser=i;});
  const n = messages.slice(lastUser+1).filter(m=>m.role==="tool").length;
  const disabled = JSON.stringify(messages[lastUser]?.content || "").includes("检查停用");
  const calls = [
   ["plugin__office-xlsx__create_xlsx", {path:"工资表.xlsx",sheets:[{name:"员工工资",rows:[["姓名","工资","奖金","合计"],["张三",8000,1200,"=B2+C2"],["李四",9500,1500,"=B3+C3"]]},{name:"备注",rows:[["月份"],["十二月"]]}]}],
   ["plugin__office-pptx__create_pptx", {path:"季度汇报.pptx",slides:[{title:"季度汇报",bullets:["中文演示文稿"]}]}],
   ["plugin__office-docx__create_docx", {path:"工作总结.docx",title:"工作总结",content:"这是中文 Word 文档。"}],
   ["plugin__office-pdf__create_pdf", {path:"项目说明.pdf",title:"项目说明",content:"这是中文 PDF 文档。"}],
   ["run_command", {command:"node -e \"require('fs').writeFileSync('运行记录.txt','命令生成的中文文件')\""}],
   ["run_command", {command:"echo '找不到指定的命令：head' >&2; exit 127"}]
  ];
  if (!disabled && n < calls.length) {
   send({tool_calls:[{index:0,id:"call_"+(++count),function:{name:calls[n][0],arguments:JSON.stringify(calls[n][1])}}]});
  } else send({content:disabled ? "已检查停用状态。" : "已生成所需的办公文件，其中一个命令执行失败。"});
  send({}, "stop"); res.end("data: [DONE]\n\n");
 });
 await new Promise(r=>mock.listen(0,"127.0.0.1",r));
 const port=await new Promise(r=>{const s=net.createServer();s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>r(p));});});
 const data=path.join(tmp,"data");fs.mkdirSync(data);
 child=spawn(process.execPath,["server/index.js"],{cwd:root,env:{...process.env,PORT:String(port),HOST:"127.0.0.1",BLUBBO_DATA_DIR:data},stdio:["ignore","pipe","pipe"]});
 let logs="";child.stdout.on("data",d=>logs+=d);child.stderr.on("data",d=>logs+=d);
 const base="http://127.0.0.1:"+port;
 for(let i=0;i<100;i++){try{if((await fetch(base+"/api/health")).ok)break;}catch{}await sleep(100);}
 const api=async(url,method="GET",body)=>{
  const r=await fetch(base+"/api"+url,{method,headers:body?{"Content-Type":"application/json"}:undefined,body:body?JSON.stringify(body):undefined});
  const d=await r.json();assert(r.ok,url+" "+JSON.stringify(d));return d;
 };
 const model=await api("/models","POST",{displayName:"测试模型",providerType:"openai",baseUrl:"http://127.0.0.1:"+mock.address().port+"/v1",modelName:"mock",modelType:"chat",capabilities:{text:true,tools:true}});
 const boot=await api("/bootstrap");
 const bot=boot.bots[0];
 await api("/bots/"+bot.id,"PUT",{defaultModelId:model.id,maxSteps:12});
 const p=await api("/projects","POST",{name:"办公项目",folderPath:project});
 const conv=await api("/conversations","POST",{title:"办公文件测试",botId:bot.id,modelId:model.id,projectId:p.id,permissionMode:"full"});
 browser=await pw.chromium.launch({executablePath:fs.existsSync("/usr/bin/google-chrome")?"/usr/bin/google-chrome":undefined,args:["--no-sandbox"]});
 const page=await browser.newPage({viewport:{width:1440,height:960}});
 page.setDefaultTimeout(10000);
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await api("/appearance","PUT",{mode:"light",uiMode:"advanced"});
 await page.goto(base);
 await page.locator(".sidebar").waitFor();
 await sleep(500);
 const convLink=page.getByText("办公文件测试",{exact:true});
 if(await convLink.count()) await convLink.first().click();
 else {
   const proj=page.getByText("办公项目",{exact:true});
   if(await proj.count()) await proj.first().click();
   if(await convLink.count()) await convLink.first().click();
 }

 // Submit through API to ensure the project conversation is used; UI is then reloaded.
 const send=async(content)=>{const r=await fetch(base+"/api/conversations/"+conv.id+"/messages",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({content})});return r.text();};
 const response=await send("生成办公文件");
 const saved=await api("/conversations/"+conv.id);
 const msg=saved.messages.at(-1);
 console.log("MESSAGE",JSON.stringify({content:msg.content,files:msg.generatedFiles?.map(f=>f.name)}));
 assert.equal(msg.generatedFiles?.length,5,response.slice(-2000));
 const first=requests[0];
 const system=JSON.stringify(first.messages.filter(m=>m.role==="system"));
 assert(system.includes("<environment>"));
 assert(system.includes("优先使用"));
 assert(first.tools.some(t=>t.function?.name==="plugin__office-pdf__create_pdf"));

 const library=await api("/bots/"+bot.id+"/files");
 assert.equal((Array.isArray(library)?library:library.files).length,5);
 for(const f of msg.generatedFiles){
   const content=await fetch(base+"/api/files/"+f.fileId+"/content?download=1");
   assert.equal(content.status,200);
   const text=await api("/files/"+f.fileId+"/text");
   assert(text.text, f.name+" preview: "+JSON.stringify(text));
 }

 await page.reload();await page.locator(".sidebar").waitFor();await sleep(600);
 if(await page.getByText("办公文件测试",{exact:true}).count()) await page.getByText("办公文件测试",{exact:true}).first().click();
 await sleep(400);
 await page.screenshot({path:path.join(shots,"chat.png")});

 const toggle=page.getByRole("button",{name:"切换详情面板"});
 if(await toggle.count()) await toggle.click();
 await sleep(300);
 if(await toggle.count()) await toggle.click();

 
 const headerButtons=page.locator(".chat-floating-nav button");
 for(let i=0;i<await headerButtons.count();i++){
   if(await page.getByRole("tab",{name:"资料库"}).count())break;
   await headerButtons.nth(i).click();
   await sleep(300);
 }
 await page.getByRole("tab",{name:"资料库"}).click();
 await sleep(500);
 await page.screenshot({path:path.join(shots,"library.png")});
 assert((await page.locator("body").innerText()).includes("工资表.xlsx"));
 await page.getByRole("button",{name:"关闭 Bot 面板"}).click();
const xlsx=page.locator(".generated-file-chip").filter({hasText:"工资表.xlsx"});
 if(await xlsx.count()){
   await xlsx.locator(".generated-file-main").click();
    await page.getByRole("complementary",{name:"侧边预览"}).getByText("张三").waitFor();
   await page.screenshot({path:path.join(shots,"excel-preview.png")});
   await page.getByRole("button",{name:"关闭侧边预览"}).click();
   await page.locator(".generated-file-chip").filter({hasText:"项目说明.pdf"}).locator(".generated-file-main").click();
    await page.waitForFunction(() => (document.querySelector(".sp-pdf-text")?.textContent || "").replace(/\s/g,"").includes("中文PDF"));
   await page.locator(".sp-pdf-page canvas").waitFor();
   await page.screenshot({path:path.join(shots,"pdf-preview.png")});
   await page.getByRole("button",{name:"关闭侧边预览"}).click();
 }

 await page.getByRole("button",{name:"打开设置"}).click();
 await page.locator('.settings-hub-item[data-tab="plugins"]').click();
 const sw=page.getByRole("switch",{name:"停用 PDF 文档"}).first();
 await sw.waitFor();
 await page.screenshot({path:path.join(shots,"plugin-market.png")});
 await sw.click();
 await page.getByRole("switch",{name:"启用 PDF 文档"}).first().waitFor();
 await send("检查停用");
 const last=requests.at(-1);
 assert(!last.tools.some(t=>t.function?.name?.startsWith("plugin__office-pdf__")));
 assert(last.tools.some(t=>t.function?.name?.startsWith("plugin__office-xlsx__")));
 await page.getByRole("switch",{name:"启用 PDF 文档"}).first().click();
 await page.getByRole("switch",{name:"停用 PDF 文档"}).first().waitFor();

 const removed=msg.generatedFiles.find(f=>f.name==="运行记录.txt");
 fs.unlinkSync(removed.path);
 const missing=await fetch(base+"/api/files/"+removed.fileId+"/content");
 assert.equal(missing.status,404);
 assert((await api("/files/"+removed.fileId)).missing);
 assert.deepEqual(errors,[]);
 console.log("UI102 PASSED");
} catch(e) {
 console.error(e);
 if(browser){const p=browser.contexts()[0]?.pages()[0];if(p)await p.screenshot({path:path.join(os.tmpdir(), "blubbo-office-ui-failure.png")}).catch(()=>{});}
 process.exitCode=1;
} finally {
 if(browser) await browser.close();
 if(child) child.kill();
 if(mock) mock.closeAllConnections?.(), mock.close();
 await sleep(200);
 fs.rmSync(tmp,{recursive:true,force:true});
 if(!process.env.BLUBBO_SHOTS) fs.rmSync(shots,{recursive:true,force:true});
}
