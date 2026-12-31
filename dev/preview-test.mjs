import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import http from "node:http";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "blubbo-preview-test-"));
const data = path.join(temp, "data");
fs.mkdirSync(data);
const screenshots = process.env.BLUBBO_PREVIEW_SCREENSHOTS || "";
if (screenshots) fs.mkdirSync(screenshots, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const write = (name, value) => fs.writeFileSync(path.join(data, name), JSON.stringify(value, null, 2));
const requests = [];
let failSummary = false;
const mock = http.createServer(async (req, res) => {
  let raw = "";
  for await (const c of req) raw += c;
  let b = {}; try { b = JSON.parse(raw); } catch {}
  const isSummary = JSON.stringify(b.messages?.[0] || {}).includes("你负责压缩对话上下文");
  requests.push({ b, isSummary });
  if (isSummary && failSummary) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { message: "summary failed" } }));
    return;
  }
  const content = isSummary
    ? "用户正在规划周末露营，目的地是松林营地，计划住两晚。用户希望携带帐篷和热水壶，并在晚上观察萤火虫。接下来需要确认交通方式和预算。"
    : "好的，我会根据之前确定的行程继续安排。";
  if (b.stream) {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] }) + "\n\n");
    res.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10000, completion_tokens: 2000, total_tokens: 12000, prompt_tokens_details: { cached_tokens: 2000 } } }) + "\n\n");
    res.end("data: [DONE]\n\n");
  } else {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }] }));
  }
});
await new Promise(r => mock.listen(0, "127.0.0.1", r));
let server, browser, logs = "";
try {
  const now = new Date().toISOString();
  write("models.json", [{ id: "mock-chat", displayName: "DeepSeek Flash（演示）", providerType: "openai", providerName: "Mock", baseUrl: "http://127.0.0.1:" + mock.address().port + "/v1", apiKey: "", modelName: "deepseek-flash", capabilities: { text: true, vision: true, tools: true }, createdAt: now }]);
  write("bots.json", [{ id: "bot_general", name: "Blubbo", avatar: "🤖", systemPrompt: "助手", defaultModelId: "mock-chat", enabledSkillIds: [], enabledMcpIds: [], enabledPluginIds: [], maxSteps: 8, createdAt: now, updatedAt: now }]);
  write("settings.json", { theme: "dark", defaultBotId: "bot_general", primaryBotId: "bot_general" });
  const make = (id, title) => ({ id, title, botId: "bot_general", folderId: null, modelId: "mock-chat", messages: [], createdAt: now, updatedAt: now });
  write("conversations.json", [make("auto", "周末露营计划"), make("manual", "手动压缩测试"), make("disabled", "关闭自动压缩测试")]);
  const port = await new Promise(r => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
  server = spawn(process.execPath, ["server/index.js"], { cwd: root, env: { ...process.env, PORT: String(port), BLUBBO_DATA_DIR: data }, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", d => logs += d); server.stderr.on("data", d => logs += d);
  const origin = "http://127.0.0.1:" + port;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(origin + "/api/health")).ok) break; } catch {} await sleep(100); }
  async function api(url, method = "GET", body, expected = 200) {
    const r = await fetch(origin + "/api" + url, { method, headers: body === undefined ? {} : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
    assert.equal(r.status, expected, method + " " + url + " " + JSON.stringify(d));
    return d;
  }

  const project = path.join(temp, "project");
  fs.mkdirSync(project);
  const put = (name, value) => fs.writeFileSync(path.join(project, name), value);
  const html = (title) => '<!doctype html><html><head><meta charset="utf-8"><title>demo</title><link rel="stylesheet" href="style.css"><script defer src="app.js"><\/script><script type="module" src="module.js"><\/script></head><body><main><small>周末出行</small><h1>' + title + '</h1><p id="intro">在松林中度过一个安静的周末。</p><img src="image.svg" alt="营地"><button id="counter">互动次数 0</button><p id="module"></p></main><script>try { parent.document.body.dataset.previewBreach="yes"; } catch { document.body.dataset.isolated="yes"; }<\/script></body></html>';
  put("index.html", html("林间露营"));
  put("style.css", 'body{margin:0;padding:32px;background:#fff8e8;color:#173f38;font-family:Arial,"Microsoft YaHei",sans-serif}small{letter-spacing:3px;color:#a44920}h1{font-size:38px;margin:12px 0}p{font-size:17px;line-height:1.7}img{width:100%;border-radius:14px}button{margin-top:20px;padding:10px 18px;border:0;border-radius:9px;background:#174d42;color:white;cursor:pointer}');
  put("app.js", 'document.getElementById("counter").onclick=function(){this.textContent="互动次数 "+(++window.count)};window.count=0;');
  put("helper.js", 'export const message="模块加载成功";');
  put("module.js", 'import {message} from "./helper.js";document.getElementById("module").textContent=message;');
  put("image.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="280" viewBox="0 0 600 280"><rect width="600" height="280" fill="#244e48"/><circle cx="450" cy="70" r="35" fill="#f4dca6"/><path d="M0 220L150 80L300 220L420 120L600 240V280H0Z" fill="#153b35"/><path d="M230 250L320 140L420 250Z" fill="#e28b45"/><path d="M305 250L325 185L350 250Z" fill="#5b3524"/></svg>');
  put("README.md", '# 露营清单\n\n带上 **帐篷** 和热水壶。\n\n- 检查天气\n- 准备晚餐\n\n[打开网页](index.html)\n\n<script>window.previewMarkdownBreach=true<\/script>\n<img src="x" onerror="window.previewMarkdownBreach=true">');
  put(".env", "PRIVATE=hidden");
  fs.writeFileSync(path.join(temp, "outside.txt"), "outside");
  try { fs.symlinkSync(path.join(temp, "outside.txt"), path.join(project, "outside-link.txt")); } catch {}

  const { Document, Packer, Paragraph, HeadingLevel } = await import("docx");
  put("计划.docx", await Packer.toBuffer(new Document({ sections: [{ children: [
    new Paragraph({ text: "露营行程", heading: HeadingLevel.HEADING_1 }),
    new Paragraph("周六上午出发，周日下午返回。")
  ] }] })));
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("预算");
  ws.columns = [{width:18},{width:18},{width:18}];
  ws.addRows([["项目","数量","金额"],["帐篷","1","300"],["餐食","2","160"]]);
  ws.getCell("C4").value={formula:"SUM(C2:C3)",result:460};
  ws.getRow(1).eachCell(c=>{c.font={bold:true,color:{argb:"FFFFFFFF"}};c.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF174D42"}};});
  wb.addWorksheet("交通").addRows([["交通","火车"]]);
  await wb.xlsx.writeFile(path.join(project,"预算.xlsx"));

  const PptxGenJS=(await import("pptxgenjs")).default;
  const ppt=new PptxGenJS();ppt.layout="LAYOUT_WIDE";
  const slide=ppt.addSlide();slide.background={color:"FFF8E8"};
  slide.addText("林间露营计划",{x:.6,y:.5,w:12,h:1,fontSize:32,bold:true,color:"173F38"});
  slide.addText([{text:"周六：沿森林步道徒步",options:{bullet:true,breakLine:true}},{text:"晚上：围坐篝火，观察星空",options:{bullet:true}}],{x:.7,y:1.8,w:11,h:1.6,fontSize:22,color:"333333"});
  slide.addTable([["时间","活动"],["09:00","出发"],["19:00","篝火晚会"]],{x:.7,y:3.6,w:8,h:2,fontSize:16,border:{type:"solid",color:"C9C1AE",pt:1}});
  slide.addNotes("记得携带雨具。");
  ppt.addSlide().addText("安全返回",{x:1,y:1,w:8,h:1});
  await ppt.writeFile({fileName:path.join(project,"演示.pptx")});

  const { PDFDocument, StandardFonts } = await import("pdf-lib");
  const pdf=await PDFDocument.create();
  const font=await pdf.embedFont(StandardFonts.Helvetica);
  for(const t of ["Camping itinerary","Second page"]){const p=pdf.addPage([600,800]);p.drawText(t,{x:60,y:720,size:28,font});p.drawText("Bring a tent and warm water.",{x:60,y:670,size:16,font});}
  put("行程.pdf",Buffer.from(await pdf.save()));

  const p=await api("/projects","POST",{name:"露营项目",folderPath:project},201);
  const convResponse=await fetch(origin+"/api/conversations/auto/workspace",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({workspacePath:project})});
  assert.ok(convResponse.ok,await convResponse.text());
  const conv={id:"auto"};
  const cid=conv.id;
  async function pv(endpoint,body={},expected=200){
    const r=await fetch(origin+"/api/preview/"+endpoint,{method:"POST",headers:{"Content-Type":"application/json","X-Blubbo-Preview":"1"},body:JSON.stringify({conversationId:cid,...body})});
    const d=await r.json();assert.equal(r.status,expected,JSON.stringify(d));return d;
  }
  const listing=await pv("list");
  assert.ok(listing.files.some(f=>f.path==="index.html"));
  assert.ok(!listing.files.some(f=>[".env","outside-link.txt"].includes(f.path)));
  for(const bad of ["../outside.txt",".env","outside-link.txt"])await pv("content",{path:bad},403);
  const forbidden=await fetch(origin+"/api/preview/list",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
  assert.equal(forbidden.status,403);
  const first=await pv("content",{path:"index.html"});
  assert.equal((await pv("content",{path:"index.html",version:first.version})).unchanged,true);
  const sheet=await pv("content",{path:"预算.xlsx"});
  assert.equal(sheet.sheets[0].rows[1][0].value,"帐篷");
  const slides=await pv("content",{path:"演示.pptx"});
  assert.equal(slides.slides.length,2);
  assert.equal(slides.slides[0].notes,"记得携带雨具。");
  const uploadResponse=await fetch(origin+"/api/files",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:"上传.md",mimeType:"text/markdown",dataUrl:"data:text/markdown;base64,"+Buffer.from("# 上传的文件").toString("base64")})});
  assert.ok(uploadResponse.ok);
  const uploaded=await uploadResponse.json();
  const uploadedFile=uploaded.file||uploaded;
  assert.equal((await pv("content",{fileId:uploadedFile.id})).text,"# 上传的文件");
  console.log("ok: preview APIs, office documents, project boundaries");

  const pw=(await import("playwright-core")).default;
  const executablePath=process.env.CHROME_PATH||["/usr/bin/google-chrome","/usr/bin/chromium","/usr/bin/chromium-browser"].find(p=>fs.existsSync(p));
  browser=await pw.chromium.launch({executablePath,args:["--no-sandbox"]});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(12000);
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await api("/appearance","PUT",{skin:"forest-campfire",mode:"dark"});
  if(process.env.BLUBBO_PREVIEW_BACKGROUND)await api("/appearance/backgrounds","POST",{data:"data:image/png;base64,"+fs.readFileSync(process.env.BLUBBO_PREVIEW_BACKGROUND).toString("base64"),name:"background.png"});
  await page.goto(origin);
  await page.locator(".sidebar").getByText("周末露营计划",{exact:true}).click();
  await page.getByRole("button",{name:"侧边预览",exact:true}).click();
  const panel=page.getByRole("complementary",{name:"侧边预览"});
  await panel.waitFor();
  const shot=async name=>{if(screenshots){await sleep(400);await page.screenshot({path:path.join(screenshots,name)});}};
  const open=async name=>{
    const back=panel.getByRole("button",{name:"返回预览文件列表"});
    if(await back.count())await back.click();
    await panel.locator(".sp-file > span").getByText(name,{exact:true}).click();
    await panel.locator(".sp-title strong").filter({hasText:name}).waitFor();
  };
  await shot("01-file-list.png");
  await open("index.html");
  const frame=page.frameLocator('.side-preview iframe');
  await frame.locator("h1").filter({hasText:"林间露营"}).waitFor();
  await frame.getByText("模块加载成功").waitFor();
  assert.equal(await panel.locator("iframe").getAttribute("sandbox"),"allow-scripts");
  assert.equal(await frame.locator("body").getAttribute("data-isolated"),"yes");
  assert.equal(await page.locator("body").getAttribute("data-preview-breach"),null);
  assert.equal(await frame.locator("h1").evaluate(e=>getComputedStyle(e).fontSize),"38px");
  await frame.locator("#counter").click();
  assert.equal(await frame.locator("#counter").innerText(),"互动次数 1");
  await shot("02-html-preview.png");
  fs.appendFileSync(path.join(project,"style.css"),"\nh1{font-size:40px}");
  for(let i=0;i<30;i++){if(await frame.locator("h1").evaluate(e=>getComputedStyle(e).fontSize).catch(()=>"")==="40px")break;await sleep(200);}
  assert.equal(await frame.locator("h1").evaluate(e=>getComputedStyle(e).fontSize),"40px");
  put("index.html",html("更新后的林间露营"));
  await frame.locator("h1").filter({hasText:"更新后的林间露营"}).waitFor();
  await frame.locator("#intro").evaluate(el=>{const r=document.createRange();r.selectNodeContents(el);const s=window.getSelection();s.removeAllRanges();s.addRange(r);});
  await panel.getByRole("button",{name:"让 Bot 修改选中内容"}).click();
  await panel.getByLabel("修改要求").fill("改得更有画面感");
  await shot("03-selection-edit.png");
  await panel.getByRole("button",{name:"发送给 Bot"}).click();
  for(let i=0;i<50&&!requests.some(r=>JSON.stringify(r.b.messages).includes("改得更有画面感"));i++)await sleep(200);
  const sent=requests.find(r=>JSON.stringify(r.b.messages).includes("改得更有画面感"));
  assert.ok(sent,"selection edit was not sent");
  const sentText=JSON.stringify(sent.b.messages);
  assert.ok(sentText.includes("在松林中度过一个安静的周末。")&&sentText.includes("index.html"));
  console.log("ok: live sandboxed HTML, local assets, selection editing");
  await sleep(500);

  await open("README.md");
  await panel.locator(".sp-rich h1").filter({hasText:"露营清单"}).waitFor();
  assert.equal(await panel.locator(".sp-rich script,.sp-rich [onerror]").count(),0);
  assert.equal(await page.evaluate(()=>window.previewMarkdownBreach),undefined);
  await panel.getByRole("button",{name:"查看源码"}).click();
  await panel.locator(".sp-source").waitFor();

  await open("计划.docx");
  await panel.locator(".sp-rich").getByText("周六上午出发，周日下午返回。").waitFor();
  await shot("04-docx-preview.png");
  await open("预算.xlsx");
  await panel.getByRole("tab",{name:"交通"}).click();
  await panel.locator(".sp-sheet").getByText("火车").waitFor();
  await panel.getByRole("tab",{name:"预算"}).click();
  await shot("05-xlsx-preview.png");
  await open("演示.pptx");
  await panel.locator(".sp-slide").getByText("林间露营计划").waitFor();
  await shot("06-pptx-preview.png");
  await panel.getByRole("button",{name:"下一页"}).click();
  await panel.locator(".sp-slide").getByText("安全返回").waitFor();
  await open("行程.pdf");
  await panel.locator(".sp-pdf-text").getByText("Camping itinerary").waitFor();
  await shot("07-pdf-preview.png");
  await panel.getByRole("button",{name:"下一页"}).click();
  await panel.locator(".sp-pdf-text").getByText("Second page").waitFor();

  await page.setViewportSize({width:1000,height:800});
  assert.ok(await panel.isVisible());
  await panel.getByRole("button",{name:"关闭侧边预览"}).click();
  assert.equal(await panel.count(),0);
  assert.deepEqual(errors,[]);
  console.log("ok: Markdown, Word, Excel, PowerPoint and PDF previews");
 } catch(e) {
   console.error(e);console.error(logs.slice(-5000));process.exitCode=1;
} finally {
  if(browser)await browser.close();
  server?.kill();mock.closeAllConnections?.();mock.close();
  await sleep(150);
  fs.rmSync(temp,{recursive:true,force:true});
}
