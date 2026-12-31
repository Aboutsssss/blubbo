import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DATA_DIR, getMcpServers, saveMcpServers, getBots, saveBots, getPrimaryBotId } from "./store.js";
import { connectMcpServer, disconnectMcpServer, getServerStatus } from "./mcp-manager.js";

const A = "https://www.googleapis.com/auth/";
export const GOOGLE_SERVICES = {
  gmail: {
    name:"Gmail", description:"搜索和阅读邮件；允许修改后可创建草稿、整理或发送邮件。",
    url:"https://gmailmcp.googleapis.com/mcp/v1",
    read:[A+"gmail.readonly"], write:[A+"gmail.readonly",A+"gmail.modify"],
    apis:["gmail.googleapis.com","gmailmcp.googleapis.com"],
    docs:"https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server"
  },
  drive: {
    name:"Google Drive", description:"搜索和读取云端文件；允许修改后可创建或修改此应用管理的文件。",
    url:"https://drivemcp.googleapis.com/mcp/v1",
    read:[A+"drive.readonly"], write:[A+"drive.readonly",A+"drive.file"],
    apis:["drive.googleapis.com","drivemcp.googleapis.com"],
    docs:"https://developers.google.com/workspace/drive/api/guides/configure-mcp-server"
  },
  calendar: {
    name:"Google Calendar", description:"查看日历、日程和空闲时间；允许修改后可创建或更改日程。",
    url:"https://calendarmcp.googleapis.com/mcp/v1",
    read:[A+"calendar.calendarlist.readonly",A+"calendar.events.readonly",A+"calendar.events.freebusy"],
    write:[A+"calendar.calendarlist.readonly",A+"calendar.events",A+"calendar.events.freebusy"],
    apis:["calendar-json.googleapis.com","calendarmcp.googleapis.com"],
    docs:"https://developers.google.com/workspace/calendar/api/guides/configure-mcp-server"
  }
};

const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const file=()=>path.join(DATA_DIR,"plugin-oauth.json");
function load(){
  try{return JSON.parse(fs.readFileSync(file(),"utf8"));}
  catch(e){if(e.code==="ENOENT")return {tokens:{},clients:{}};throw new Error("无法读取本机授权数据");}
}
function save(s){
  fs.mkdirSync(DATA_DIR,{recursive:true});
  const tmp=file()+".tmp";
  fs.writeFileSync(tmp,JSON.stringify(s,null,2),{mode:0o600});
  fs.renameSync(tmp,file());
  try{fs.chmodSync(file(),0o600);}catch{}
}
const key=id=>"google-connector-"+id;
const serverId=id=>"google_"+id;
function service(id){
  if(!Object.hasOwn(GOOGLE_SERVICES,id))throw fail("不支持的 Google 服务",404);
  return GOOGLE_SERVICES[id];
}
function client(){
  const s=load();
  if(s.googleClient?.clientId)return s.googleClient;
  if(process.env.BLUBBO_GOOGLE_CLIENT_ID)return {
    clientId:process.env.BLUBBO_GOOGLE_CLIENT_ID,
    clientSecret:process.env.BLUBBO_GOOGLE_CLIENT_SECRET||"",
    builtin:true
  };
  return null;
}
const pending=new Map();
const attempts=new Map();
const refreshing=new Map();

export function googleReadOnlyTool(name){
  const n=String(name||"").replace(/([a-z0-9])([A-Z])/g,"$1_$2").toLowerCase().replace(/^(gmail|drive|calendar)[_.-]/,"");
  if(/(^|[_\-.])(create|update|delete|remove|send|forward|reply|trash|move|copy|share|write|upload|patch|apply|label|unlabel|insert|archive|restore|mark)([_\-.]|$)/.test(n))return false;
  return /^(get|list|search|read|download|export|find|suggest|query|check|fetch|view)([_\-.]|$)/.test(n);
}

function publicStatus(req){
  const s=load(),c=client(),servers=getMcpServers(),bots=getBots();
  return {
    configured:Boolean(c),clientId:c?.clientId||"",hasClientSecret:Boolean(c?.clientSecret),
    redirectUri:callbackUri(req),
    verifiedWithGoogle:false,
    bots:bots.map(b=>({id:b.id,name:b.name})),
    defaultBotId:getPrimaryBotId()||bots[0]?.id||"",
    services:Object.entries(GOOGLE_SERVICES).map(([id,def])=>{
      const t=s.tokens?.[key(id)];
      const cfg=servers.find(x=>x.id===serverId(id));
      const rt=getServerStatus(serverId(id));
      for(const [state,p] of pending)if(Date.now()-p.createdAt>15*60*1000){pending.delete(state);attempts.set(p.id,{status:"error",error:"授权已超时，请重新连接。"});}
      const attempt=attempts.get(id)||null;
      return {
        id,name:def.name,description:def.description,docs:def.docs,
        apiLinks:def.apis.map(a=>({name:a,url:"https://console.cloud.google.com/apis/library/"+a})),
        authorized:Boolean(t?.access_token),connected:Boolean(t&&cfg&&cfg.enabled!==false&&rt.status==="connected"),
        status:t&&cfg?(cfg.enabled===false?"disabled":rt.status):"disconnected",
        error:rt.error||t?.refresh_error||"",
        mode:t?.mode||"read",
        tools:cfg?rt.tools.map(x=>x.name):[],
        botIds:bots.filter(b=>(b.enabledMcpIds||[]).includes(serverId(id))).map(b=>b.id),
        attempt
      };
    })
  };
}
function callbackUri(req){
  const port=req?.socket?.localPort||process.env.PORT||8795;
  return "http://127.0.0.1:"+port+"/oauth/callback";
}
async function exchange(params,c){
  const body=new URLSearchParams({...params,client_id:c.clientId});
  if(c.clientSecret)body.set("client_secret",c.clientSecret);
  const r=await fetch("https://oauth2.googleapis.com/token",{
    method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded",Accept:"application/json"},
    body,signal:AbortSignal.timeout(20000)
  });
  const d=await r.json().catch(()=>({}));
  if(!r.ok||!d.access_token){
    const code=String(d.error||"HTTP "+r.status).slice(0,100);
    throw fail("Google 授权失败（"+code+"）。请检查 OAuth 客户端配置，或重新连接。",400);
  }
  return d;
}

export async function googleAccessToken(id){
  const t=load().tokens?.[key(id)];
  if(!t?.access_token)throw fail("Google 连接已断开，请在插件设置中重新连接。",401);
  if(!t.expires_at||t.expires_at-Date.now()>60000)return t.access_token;
  if(refreshing.has(id))return refreshing.get(id);
  const task=(async()=>{
    try{
      if(!t.refresh_token)throw fail("Google 授权已过期，请重新连接。",401);
      const d=await exchange({grant_type:"refresh_token",refresh_token:t.refresh_token},t.client);
      const s=load();
      // Do not restore credentials if the user disconnected during refresh.
      if(s.tokens?.[key(id)]?.connectionId!==t.connectionId)throw fail("Google 连接已更改，请重试。",401);
      s.tokens[key(id)]={...t,access_token:d.access_token,refresh_token:d.refresh_token||t.refresh_token,expires_at:Date.now()+Number(d.expires_in||3600)*1000,refresh_error:""};
      save(s);
      return d.access_token;
    }catch(e){
      const s=load();
      if(s.tokens?.[key(id)]?.connectionId===t.connectionId){
        s.tokens[key(id)].refresh_error=e.message;save(s);
      }
      throw e;
    }
  })().finally(()=>refreshing.delete(id));
  refreshing.set(id,task);
  return task;
}

function setBots(id,ids){
  const bots=getBots();
  const chosen=new Set(Array.isArray(ids)?ids:[]);
  for(const b of chosen)if(!bots.some(x=>x.id===b))throw fail("智能体不存在");
  saveBots(bots.map(b=>{
    const old=(b.enabledMcpIds||[]).filter(x=>x!==serverId(id));
    return {...b,enabledMcpIds:chosen.has(b.id)?[...old,serverId(id)]:old};
  }));
}
const esc=v=>String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function callbackHtml(title,message){
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>'+esc(title)+'</title><body style="font-family:sans-serif;padding:40px;text-align:center"><h2>'+esc(title)+'</h2><p>'+esc(message)+'</p></body></html>';
}

export function registerGoogleConnectors(app){
  const route=fn=>async(req,res)=>{
    try{
      let same=true;
      try{if(req.headers.origin)same=new URL(req.headers.origin).host===req.headers.host;}catch{same=false;}
      const site=req.headers["sec-fetch-site"];
      if(!same||(site&&site!=="same-origin"&&site!=="none")||req.headers["x-blubbo-connectors"]!=="1")throw fail("不允许从其他页面管理 Google 连接",403);
      const result=await fn(req);
      res.setHeader("Cache-Control","no-store");
      res.json(result);
    }catch(e){res.status(e.status||500).json({error:e.message});}
  };
  app.get("/api/google-connectors",route(req=>publicStatus(req)));
  app.put("/api/google-connectors/config",route(req=>{
    const body=req.body||{};
    let clientId=String(body.clientId||"").trim();
    let clientSecret=String(body.clientSecret||"").trim();
    if(body.credentialsJson){
      let parsed;try{parsed=JSON.parse(String(body.credentialsJson));}catch{throw fail("JSON 文件格式不正确");}
      if(!parsed.installed)throw fail(parsed.web?"这是 Web 应用凭据。请在 Google Cloud 中创建「桌面应用」类型的 OAuth 客户端。":"JSON 文件中没有桌面应用凭据");
      clientId=String(parsed.installed.client_id||"").trim();
      clientSecret=String(parsed.installed.client_secret||"").trim();
    }
    if(!/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(clientId))throw fail("请输入有效的 Google OAuth 客户端 ID（以 .apps.googleusercontent.com 结尾）");
    if(clientSecret.length>1000)throw fail("客户端密钥格式不正确");
    const old=client(),s=load();
    const active=Object.keys(GOOGLE_SERVICES).some(id=>s.tokens?.[key(id)]);
    if(active&&old?.clientId!==clientId)throw fail("更换 OAuth 客户端前，请先断开现有 Google 服务。",409);
    if(!clientSecret&&old?.clientId===clientId)clientSecret=old.clientSecret||"";
    s.googleClient={clientId,clientSecret};save(s);
    pending.clear();
    return publicStatus(req);
  }));

  app.post("/api/google-connectors/:id/connect",route(req=>{
    const id=req.params.id,def=service(id),c=client();
    if(!c)throw fail("请先设置 Google OAuth 客户端",409);
    const mode=req.body?.mode||"read";
    if(!["read","write"].includes(mode))throw fail("权限选项无效");
    const bots=getBots();
    const botIds=Array.isArray(req.body?.botIds)?req.body.botIds:[getPrimaryBotId()||bots[0]?.id].filter(Boolean);
    for(const b of botIds)if(!bots.some(x=>x.id===b))throw fail("智能体不存在");
    for(const [state,p] of pending)if(p.id===id)pending.delete(state);
    const state="google_"+crypto.randomBytes(24).toString("base64url");
    const verifier=crypto.randomBytes(48).toString("base64url");
    const redirect=callbackUri(req);
    pending.set(state,{id,mode,botIds,verifier,redirect,client:{clientId:c.clientId,clientSecret:c.clientSecret||""},createdAt:Date.now()});
    attempts.set(id,{status:"pending",error:""});
    const u=new URL("https://accounts.google.com/o/oauth2/v2/auth");
    u.search=new URLSearchParams({
      client_id:c.clientId,redirect_uri:redirect,response_type:"code",
      scope:def[mode].join(" "),access_type:"offline",prompt:"consent",
      state,code_challenge:crypto.createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method:"S256"
    }).toString();
    return {authorizationUrl:u.toString()};
  }));

  // Register before the generic OAuth callback.
  app.get("/oauth/callback",async(req,res,next)=>{
    const state=String(req.query.state||"");
    if(!state.startsWith("google_"))return next();
    const p=pending.get(state);
    res.setHeader("Cache-Control","no-store");
    res.setHeader("Referrer-Policy","no-referrer");
    if(!p)return res.status(400).type("html").send(callbackHtml("授权失败","授权会话不存在或已取消，请返回 Blubbo 重试。"));
    pending.delete(state);
    try{
      if(Date.now()-p.createdAt>15*60*1000)throw fail("授权已超时，请重新连接。");
      if(req.query.error)throw fail(req.query.error==="access_denied"?"你取消了 Google 授权，或 Google 拒绝了访问。":"Google 授权失败："+String(req.query.error).slice(0,100));
      if(!req.query.code)throw fail("Google 没有返回授权码。");
      attempts.set(p.id,{status:"connecting",error:""});
      const d=await exchange({grant_type:"authorization_code",code:String(req.query.code),redirect_uri:p.redirect,code_verifier:p.verifier},p.client);
      // A disconnect or cancellation during token exchange removes this attempt.
      if(attempts.get(p.id)?.status!=="connecting")throw fail("连接已取消。");
      const s=load(),previous=s.tokens?.[key(p.id)];
      s.tokens=s.tokens||{};
      s.tokens[key(p.id)]={
        access_token:d.access_token,
        refresh_token:d.refresh_token||(previous?.client?.clientId===p.client.clientId?previous.refresh_token:""),
        expires_at:Date.now()+Number(d.expires_in||3600)*1000,
        client:p.client,mode:p.mode,scope:d.scope||"",connectionId:crypto.randomUUID()
      };
      save(s);
      const def=service(p.id);
      const cfg={
        id:serverId(p.id),name:def.name,description:def.description,transport:"http",
        command:"",args:[],env:{},headers:{},url:def.url,enabled:true,
        googleConnector:p.id,googleMode:p.mode,createdAt:new Date().toISOString()
      };
      await disconnectMcpServer(cfg.id);
      saveMcpServers([...getMcpServers().filter(x=>x.id!==cfg.id),cfg]);
      const validBots=new Set(getBots().map(b=>b.id));
      setBots(p.id,p.botIds.filter(b=>validBots.has(b)));
      const rt=await connectMcpServer(cfg);
      if(rt.status!=="connected"){
        const message="Google 已授权，但无法连接 "+def.name+"："+(rt.error||"未知错误")+"。请确认已启用对应 API 和 MCP 服务，并为 OAuth 客户端启用 AI 智能体选项。";
        attempts.set(p.id,{status:"error",error:message});
        return res.status(502).type("html").send(callbackHtml("连接未完成",message));
      }
      attempts.set(p.id,{status:"connected",error:""});
      res.type("html").send(callbackHtml("已连接 "+def.name,"可以关闭此页面并返回 Blubbo。"));
    }catch(e){
      attempts.set(p.id,{status:"error",error:e.message});
      res.status(400).type("html").send(callbackHtml("连接失败",e.message));
    }
  });

  app.post("/api/google-connectors/:id/retry",route(async req=>{
    const id=req.params.id;service(id);
    const cfg=getMcpServers().find(x=>x.id===serverId(id));
    if(!cfg||!load().tokens?.[key(id)])throw fail("请先连接此 Google 服务");
    await connectMcpServer({...cfg,enabled:true});
    if(cfg.enabled===false)saveMcpServers(getMcpServers().map(x=>x.id===cfg.id?{...x,enabled:true}:x));
    attempts.delete(id);
    return publicStatus(req);
  }));
  app.put("/api/google-connectors/:id/bots",route(req=>{
    const id=req.params.id;service(id);
    if(!getMcpServers().some(x=>x.id===serverId(id)))throw fail("请先连接此 Google 服务");
    setBots(id,Array.isArray(req.body?.botIds)?req.body.botIds:[]);
    return publicStatus(req);
  }));
  app.post("/api/google-connectors/:id/disconnect",route(async req=>{
    const id=req.params.id;service(id);
    for(const [state,p] of pending)if(p.id===id)pending.delete(state);
    attempts.delete(id);
    const s=load(),t=s.tokens?.[key(id)];
    if(s.tokens)delete s.tokens[key(id)];
    save(s);
    await disconnectMcpServer(serverId(id));
    saveMcpServers(getMcpServers().filter(x=>x.id!==serverId(id)));
    setBots(id,[]);
    // Remove local credentials immediately. Revoke only if no other local service
    // uses the same client, because Google revocation can affect the whole grant.
    let revoked=false;
    const others=Object.keys(GOOGLE_SERVICES).some(other=>s.tokens?.[key(other)]);
    if(t&&!others){
      try{
        const r=await fetch("https://oauth2.googleapis.com/revoke",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({token:t.refresh_token||t.access_token}),signal:AbortSignal.timeout(5000)});
        revoked=r.ok;
      }catch{}
    }
    return {...publicStatus(req),revoked};
  }));
}

export function removeGoogleConnectorCredentials(sid) {
  const id=Object.keys(GOOGLE_SERVICES).find(id=>serverId(id)===sid);
  if(!id)return;
  const s=load();
  if(s.tokens?.[key(id)]){delete s.tokens[key(id)];save(s);}
  for(const [state,p] of pending)if(p.id===id)pending.delete(state);
  attempts.delete(id);
  setBots(id,[]);
}
