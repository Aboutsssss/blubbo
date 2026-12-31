import React,{useEffect,useRef,useState} from "react";
import {Mail,HardDrive,CalendarDays,ExternalLink,RefreshCw} from "lucide-react";

async function request(url="",method="GET",body){
 const r=await fetch("/api/google-connectors"+url,{method,headers:{"X-Blubbo-Connectors":"1",...(body===undefined?{}:{"Content-Type":"application/json"})},body:body===undefined?undefined:JSON.stringify(body)});
 const d=await r.json().catch(()=>({}));
 if(!r.ok)throw new Error(d.error||"操作失败");
 return d;
}
const icons={gmail:Mail,drive:HardDrive,calendar:CalendarDays};
export default function GoogleConnectors(){
 const [data,setData]=useState(null),[setup,setSetup]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState("");
 const [editingConfig,setEditingConfig]=useState(false);
 const [clientId,setClientId]=useState(""),[clientSecret,setClientSecret]=useState("");
 const [mode,setMode]=useState("read"),[botIds,setBotIds]=useState([]);
 const fileRef=useRef(null);
 const load=async()=>{const d=await request();setData(d);return d;};
 useEffect(()=>{
   let cancelled=false;
   const tick=()=>request().then(d=>{if(!cancelled)setData(d);}).catch(e=>{if(!cancelled)setError(e.message);});
   tick();
   const timer=setInterval(tick,2500);
   return()=>{cancelled=true;clearInterval(timer);};
 },[]);
 const act=async(name,fn)=>{
   setBusy(name);setError("");
   try{return await fn();}catch(e){setError(e.message);}finally{setBusy("");}
 };
 const open=(s,manage=false)=>{
   setError("");setSetup(s.id);setMode(s.mode||"read");
   setBotIds(s.authorized?s.botIds:[data.defaultBotId].filter(Boolean));
   setEditingConfig(!data.configured);setClientId(data.clientId||"");setClientSecret("");
 };
 const current=data?.services.find(s=>s.id===setup);
 const saveConfig=async(extra={})=>{
   const d=await request("/config","PUT",{clientId,clientSecret,...extra});
   setData(d);setEditingConfig(false);setClientSecret("");return d;
 };
 const authorize=()=>{
   // Open synchronously to avoid browser popup blocking.
   const popup=window.open("about:blank","_blank");
   if(popup)popup.opener=null;
   act(current.id,async()=>{
     try{
       if(editingConfig)await saveConfig();
       const d=await request("/"+current.id+"/connect","POST",{mode,botIds});
       if(popup)popup.location.href=d.authorizationUrl;
       else {
         // Keep a fallback link in the panel if the browser blocked the popup.
         setFallback(d.authorizationUrl);
       }
       await load();
     }catch(e){if(popup)popup.close();throw e;}
   });
 };
 const [fallback,setFallback]=useState("");
 if(!data)return error?<div className="gc-error" role="alert">{error}</div>:null;
 return <section className="google-connectors" aria-label="Google 连接器">
   <div className="gc-heading"><h3>Google 连接器</h3><span>官方 Google Workspace MCP</span></div>
   <p className="gc-muted">首次使用需要配置你自己的 Google OAuth 桌面客户端。配置一次后，连接各服务只需登录 Google。此功能尚未使用真实 Google 账号完成测试。</p>
   <div className="gc-grid">{data.services.map(s=>{
     const Icon=icons[s.id];
     const waiting=s.attempt?.status==="pending"||s.attempt?.status==="connecting";
     return <div className="gc-card" key={s.id} data-google-service={s.id}>
       <div className="gc-card-head"><span className={"gc-icon gc-"+s.id}><Icon size={20}/></span><div><strong>{s.name}</strong><small>{s.connected?(s.mode==="read"?"已连接 · 只读":"已连接 · 可读写"):waiting?"等待 Google 授权…":s.authorized?"已授权 · 未连接":"未连接"}</small></div></div>
       <p>{s.description}</p>
       {(s.error||s.attempt?.error)&&<div className="gc-error" role="alert">{s.attempt?.error||s.error}</div>}
       <div className="gc-actions">
         {!s.authorized?<button type="button" className="btn btn-sm btn-primary" disabled={Boolean(busy)} onClick={()=>open(s)}>{waiting?"重新连接":"连接 "+s.name}</button>:
           <button type="button" className="btn btn-sm" onClick={()=>open(s,true)}>管理 {s.name}</button>}
         {s.authorized&&!s.connected&&<button type="button" className="btn btn-sm" disabled={Boolean(busy)} onClick={()=>act(s.id,async()=>setData(await request("/"+s.id+"/retry","POST",{})))}><RefreshCw size={13}/>重试</button>}
       </div>
     </div>;
   })}</div>
   {!current&&error&&<div className="gc-error" role="alert">{error}</div>}
   {current&&<div className="gc-setup" aria-label={"设置 "+current.name}>
     <div className="gc-heading"><h4>{current.name} 连接设置</h4><button type="button" className="btn btn-sm" onClick={()=>{setSetup("");setError("");setClientSecret("");}}>关闭</button></div>
     {editingConfig?<>
       <ol className="gc-steps">
         <li>打开 <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">Google Cloud 控制台<ExternalLink size={12}/></a>，创建或选择一个项目。</li>
         <li>启用此服务所需的 API：{current.apiLinks.map(l=><a key={l.url} href={l.url} target="_blank" rel="noreferrer" className="gc-inline">{l.name}<ExternalLink size={12}/></a>)}</li>
         <li>在 <a href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noreferrer">Google Auth Platform<ExternalLink size={12}/></a> 配置同意页面。如果应用处于测试状态，请把自己的 Google 账号添加为测试用户。</li>
         <li>前往 <a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noreferrer">客户端<ExternalLink size={12}/></a>，创建 <strong>桌面应用（Desktop app）</strong>类型的 OAuth 客户端，并启用 <strong>Use this client for an AI-powered agent</strong>。同一个客户端可用于这三个服务。<a className="gc-inline" href={current.docs} target="_blank" rel="noreferrer">查看 Google 官方说明<ExternalLink size={12}/></a></li>
         <li>导入下载的 JSON 凭据，或填写客户端 ID 和客户端密钥。</li>
       </ol>
       <div className="gc-fields">
         <label>OAuth 客户端 ID<input aria-label="OAuth 客户端 ID" value={clientId} onChange={e=>setClientId(e.target.value)} placeholder="123456789.apps.googleusercontent.com" autoComplete="off"/></label>
         <label>客户端密钥<input aria-label="OAuth 客户端密钥" type="password" value={clientSecret} onChange={e=>setClientSecret(e.target.value)} placeholder={data.hasClientSecret&&clientId===data.clientId?"留空以保留已保存的密钥":"从 Google Cloud 复制"} autoComplete="new-password"/></label>
       </div>
       <div className="gc-actions">
         <input ref={fileRef} hidden type="file" accept=".json,application/json" onChange={e=>{
           const f=e.target.files?.[0];e.target.value="";
           if(f)act("import",async()=>{if(f.size>100000)throw new Error("JSON 文件过大");await saveConfig({credentialsJson:await f.text()});});
         }}/>
         <button type="button" className="btn btn-sm" disabled={Boolean(busy)} onClick={()=>fileRef.current?.click()}>导入 JSON 凭据</button>
         <button type="button" className="btn btn-sm" disabled={Boolean(busy)||!clientId.trim()} onClick={()=>act("save",()=>saveConfig())}>保存客户端配置</button>
       </div>
     </>:<p className="gc-muted">已配置 Google OAuth 客户端。<button type="button" className="gc-text-button" onClick={()=>{setClientId(data.clientId);setEditingConfig(true);}}>更改配置</button></p>}
     <fieldset><legend>访问权限</legend>
       <label><input type="radio" name="gc-mode" checked={mode==="read"} onChange={()=>setMode("read")}/>只读（推荐）</label>
       <label><input type="radio" name="gc-mode" checked={mode==="write"} onChange={()=>setMode("write")}/>允许读取和修改</label>
     </fieldset>
     <fieldset><legend>可使用此连接的智能体</legend><div className="gc-bots">{data.bots.map(b=><label key={b.id}><input type="checkbox" checked={botIds.includes(b.id)} onChange={e=>setBotIds(v=>e.target.checked?[...v,b.id]:v.filter(id=>id!==b.id))}/>{b.name}</label>)}</div></fieldset>
     {current.authorized&&<p className="gc-muted">可用工具：{current.tools.length?current.tools.join("、"):"暂无"}</p>}
     {error&&<div className="gc-error" role="alert">{error}</div>}
     {current.attempt?.status==="pending"&&<p className="gc-muted" role="status">请在打开的 Google 页面完成授权。完成后此处会自动更新。</p>}
     {fallback&&<p><a href={fallback} target="_blank" rel="noreferrer">打开 Google 授权页面</a></p>}
     <div className="gc-actions">
       <button type="button" className="btn btn-sm btn-primary" disabled={Boolean(busy)} onClick={authorize}>{current.authorized?"重新登录并授权":"使用 Google 登录"}</button>
       {current.authorized&&<button type="button" className="btn btn-sm" disabled={Boolean(busy)} onClick={()=>act(current.id,async()=>setData(await request("/"+current.id+"/bots","PUT",{botIds})))}>保存智能体设置</button>}
       {(current.authorized||current.attempt?.status==="pending")&&<button type="button" className="btn btn-sm" disabled={Boolean(busy)} onClick={()=>act(current.id,async()=>{
         if(current.authorized&&!window.confirm("断开 "+current.name+" 并删除本机保存的授权？"))return;
         setData(await request("/"+current.id+"/disconnect","POST",{}));setSetup("");setFallback("");
       })}>{current.authorized?"断开连接":"取消授权"}</button>}
     </div>
     <p className="gc-muted">授权信息只保存在本机。你可以随时在 <a href="https://myaccount.google.com/connections" target="_blank" rel="noreferrer">Google 账号的第三方连接</a>中撤销访问。</p>
   </div>}
 </section>;
}
