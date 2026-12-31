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
const screenshots = process.env.BLUBBO_CONNECTOR_SCREENSHOTS || "";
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
  const testLog=path.join(temp,"google-log.jsonl");
  const preloadFile=path.join(temp,"google-preload.cjs");
  fs.writeFileSync(preloadFile,"\nconst fs=require(\"fs\");\nconst original=globalThis.fetch;\nconst log=process.env.TEST_GOOGLE_LOG;\nfunction record(type,data={}){fs.appendFileSync(log,JSON.stringify({type,...data})+\"\\n\");}\nglobalThis.fetch=async function(input,init={}){\n const url=new URL(typeof input===\"string\"||input instanceof URL?String(input):input.url);\n if(url.origin===\"https://oauth2.googleapis.com\"){\n   const b=new URLSearchParams(String(init.body||\"\"));\n   if(url.pathname===\"/revoke\"){record(\"revoke\");return Response.json({});}\n   record(\"token\",{grant:b.get(\"grant_type\"),hasVerifier:Boolean(b.get(\"code_verifier\")),client:b.get(\"client_id\"),redirect:b.get(\"redirect_uri\")});\n   if(b.get(\"grant_type\")===\"refresh_token\")return Response.json({access_token:\"mock-access-refreshed\",expires_in:3600,token_type:\"Bearer\"});\n   return Response.json({access_token:\"mock-access\",refresh_token:\"mock-refresh\",expires_in:1,token_type:\"Bearer\",scope:\"test\"});\n }\n if(/^(gmailmcp|drivemcp|calendarmcp)\\.googleapis\\.com$/.test(url.hostname)){\n   const headers=new Headers(init.headers||{});\n   const method=init.method||\"GET\";\n   if(method===\"GET\")return new Response(null,{status:405});\n   if(method===\"DELETE\")return new Response(null,{status:200});\n   const b=JSON.parse(String(init.body||\"{}\"));\n   record(\"mcp\",{host:url.hostname,method:b.method,auth:headers.get(\"authorization\")});\n   if(b.id===undefined)return new Response(null,{status:202});\n   let result;\n   if(b.method===\"initialize\")result={protocolVersion:b.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:\"mock-google\",version:\"1\"}};\n   else if(b.method===\"tools/list\"){\n     const names=url.hostname.startsWith(\"gmail\")?[\"search_threads\",\"get_thread\",\"send_message\"]:url.hostname.startsWith(\"drive\")?[\"search_files\",\"read_file\",\"create_file\"]:[\"list_events\",\"create_event\"];\n     result={tools:names.map(name=>({name,description:name,inputSchema:{type:\"object\",properties:{}}}))};\n   }else if(b.method===\"tools/call\")result={content:[{type:\"text\",text:\"mock result\"}]};\n   else if(b.method===\"ping\")result={};\n   else return Response.json({jsonrpc:\"2.0\",id:b.id,error:{code:-32601,message:\"Method not found\"}});\n   return Response.json({jsonrpc:\"2.0\",id:b.id,result});\n }\n return original(input,init);\n};\n");
  server = spawn(process.execPath,["--require",preloadFile,"server/index.js"],{cwd:root,env:{...process.env,PORT:String(port),BLUBBO_DATA_DIR:data,TEST_GOOGLE_LOG:testLog,BLUBBO_GOOGLE_CLIENT_ID:"",BLUBBO_GOOGLE_CLIENT_SECRET:""},stdio:["ignore","pipe","pipe"]});
  server.stdout.on("data", d => logs += d); server.stderr.on("data", d => logs += d);
  const origin = "http://127.0.0.1:" + port;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(origin + "/api/health")).ok) break; } catch {} await sleep(100); }
  async function api(url, method = "GET", body, expected = 200) {
    const r = await fetch(origin + "/api" + url, { method, headers: body === undefined ? {} : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
    assert.equal(r.status, expected, method + " " + url + " " + JSON.stringify(d));
    return d;
  }


  const readLog=()=>fs.existsSync(testLog)?fs.readFileSync(testLog,"utf8").trim().split("\n").filter(Boolean).map(JSON.parse):[];
  async function gc(url="",method="GET",body,expected=200){
    const r=await fetch(origin+"/api/google-connectors"+url,{method,headers:{"X-Blubbo-Connectors":"1",...(body===undefined?{}:{"Content-Type":"application/json"})},body:body===undefined?undefined:JSON.stringify(body)});
    const d=await r.json();assert.equal(r.status,expected,JSON.stringify(d));return d;
  }
  assert.equal((await gc()).configured,false);
  assert.equal((await fetch(origin+"/api/google-connectors")).status,403);
  await gc("/gmail/connect","POST",{},409);
  await gc("/config","PUT",{clientId:"invalid"},400);
  let d=await gc("/config","PUT",{credentialsJson:JSON.stringify({installed:{client_id:"12345.apps.googleusercontent.com",client_secret:"test-client-secret"}})});
  assert.equal(d.configured,true);
  assert.ok(!JSON.stringify(d).includes("test-client-secret"));

  async function authorize(id,mode="read",deny=false){
    const start=await gc("/"+id+"/connect","POST",{mode,botIds:["bot_general"]});
    const u=new URL(start.authorizationUrl);
    assert.equal(u.origin,"https://accounts.google.com");
    assert.equal(u.searchParams.get("code_challenge_method"),"S256");
    assert.equal(u.searchParams.get("access_type"),"offline");
    const cb=new URL(u.searchParams.get("redirect_uri"));
    cb.searchParams.set("state",u.searchParams.get("state"));
    if(deny)cb.searchParams.set("error","access_denied");else cb.searchParams.set("code","test-code");
    const r=await fetch(cb);
    assert.equal(r.status,deny?400:200,await r.text());
    return u;
  }
  const g=await authorize("gmail");
  assert.equal(g.searchParams.get("scope"),"https://www.googleapis.com/auth/gmail.readonly");
  await authorize("drive");
  await authorize("calendar","write");
  d=await gc();
  assert.ok(d.services.every(s=>s.connected),JSON.stringify(d));
  assert.deepEqual(d.services[0].tools,["search_threads","get_thread"]);
  assert.ok(d.services[2].tools.includes("create_event"));
  assert.ok(!JSON.stringify(d).includes("mock-access"));
  const entries=readLog();
  assert.ok(entries.some(l=>l.type==="token"&&l.grant==="refresh_token"));
  assert.ok(entries.some(l=>l.type==="mcp"&&l.auth==="Bearer mock-access-refreshed"));
  await gc("/config","PUT",{clientId:"999.apps.googleusercontent.com"},409);
  const replay=await fetch(origin+"/oauth/callback?state=google_invalid&code=x");
  assert.equal(replay.status,400);
  const servers=await api("/mcp");
  assert.ok(!JSON.stringify(servers).includes("mock-access"));
  console.log("ok: simulated Google OAuth, token refresh, three MCP services, read-only tools");

  for(const id of ["gmail","drive","calendar"])await gc("/"+id+"/disconnect","POST",{});
  d=await gc();assert.ok(d.services.every(s=>!s.authorized&&!s.connected));
  await authorize("gmail","read",true);
  assert.equal((await gc()).services[0].authorized,false);

  const pw=(await import("playwright-core")).default;
  const executablePath=process.env.CHROME_PATH||["/usr/bin/google-chrome","/usr/bin/chromium","/usr/bin/chromium-browser"].find(p=>fs.existsSync(p));
  browser=await pw.chromium.launch({executablePath,args:["--no-sandbox"]});
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  page.setDefaultTimeout(12000);
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await api("/appearance","PUT",{skin:"forest-campfire",mode:"dark"});
  if(process.env.BLUBBO_CONNECTOR_BACKGROUND)await api("/appearance/backgrounds","POST",{data:"data:image/png;base64,"+fs.readFileSync(process.env.BLUBBO_CONNECTOR_BACKGROUND).toString("base64"),name:"background.png"});
  await page.context().route("https://accounts.google.com/**",async route=>{
    const u=new URL(route.request().url());
    const cb=new URL(u.searchParams.get("redirect_uri"));
    cb.searchParams.set("state",u.searchParams.get("state"));cb.searchParams.set("code","browser-code");
    const r=await fetch(cb);
    await route.fulfill({status:r.status,contentType:"text/html",body:await r.text()});
  });
  await page.goto(origin);
  await page.getByRole("button",{name:"打开设置"}).click();
  await page.locator('.settings-hub-item[data-tab="plugins"]').click();
  const section=page.getByRole("region",{name:"Google 连接器"});
  await section.waitFor();
  await section.getByRole("button",{name:"连接 Gmail",exact:true}).click();
  await section.getByRole("button",{name:"更改配置"}).click();
  if(screenshots){await section.scrollIntoViewIfNeeded();await sleep(400);await page.screenshot({path:path.join(screenshots,"01-google-setup.png")});}
  await section.getByRole("button",{name:"使用 Google 登录"}).click();
  await section.locator('[data-google-service="gmail"]').getByText("已连接 · 只读").waitFor();
  await section.getByRole("button",{name:"关闭",exact:true}).click();
  if(screenshots){await section.scrollIntoViewIfNeeded();await sleep(400);await page.screenshot({path:path.join(screenshots,"02-google-connected-simulated.png")});}
  page.on("dialog",d=>d.accept());
  await section.getByRole("button",{name:"管理 Gmail"}).click();
  await section.getByRole("button",{name:"断开连接"}).click();
  await section.locator('[data-google-service="gmail"]').getByText("未连接",{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  console.log("ok: browser setup, authorization, denial and disconnection");
}catch(e){console.error(e);console.error(logs.slice(-5000));process.exitCode=1;}
finally{
 if(browser)await browser.close();
 server?.kill();mock.closeAllConnections?.();mock.close();
 await sleep(150);
 fs.rmSync(temp,{recursive:true,force:true});
}
