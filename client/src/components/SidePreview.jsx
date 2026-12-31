import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Code2, Eye, FileText, Folder, MessageSquareText, Maximize2, Minimize2, RefreshCw, Search, X, Send, FolderOpen } from "lucide-react";
import { HtmlPreview, RichPreview, SpreadsheetPreview, SlidesPreview, PdfPreview } from "./PreviewRenderers.jsx";

export function openSidePreview(detail = {}) {
  window.dispatchEvent(new CustomEvent("blubbo-side-preview", { detail }));
}
export const canPreview = name => /\.(html?|md|markdown|docx|xlsx|pptx|pdf|png|jpe?g|gif|webp|svg|txt|csv|tsv|json|js|mjs|jsx|ts|tsx|py|css|xml|ya?ml|go|rs|java|sql|sh|log)$/i.test(name || "");

async function previewApi(endpoint, body) {
  const res=await fetch("/api/preview/"+endpoint,{method:"POST",headers:{"Content-Type":"application/json","X-Blubbo-Preview":"1"},body:JSON.stringify(body)});
  const data=await res.json().catch(()=>({}));
  if(!res.ok){const e=new Error(data.error||"预览失败");e.status=res.status;throw e;}
  return data;
}
export function contextQuery(c={}) {
  if(c.conversationId)return {conversationId:c.conversationId};
  if(c.projectId)return {projectId:c.projectId};
  return {};
}
function normalizeRelative(base, ref) {
  let value=String(ref||"").split(/[?#]/)[0];
  try{value=decodeURIComponent(value);}catch{}
  const parts=value.startsWith("/")?[]:String(base||"").split("/").slice(0,-1);
  for(const p of value.split("/")){
    if(!p||p===".")continue;
    if(p===".."){if(!parts.length)return null;parts.pop();}
    else parts.push(p);
  }
  return parts.join("/");
}
const labels={html:"HTML",markdown:"Markdown",docx:"Word",xlsx:"Excel",pptx:"PowerPoint",pdf:"PDF",image:"图片",text:"文本",unsupported:"文件"};

export default function SidePreview() {
  const [open,setOpen]=useState(false);
  const [ctx,setCtx]=useState({});
  const [selected,setSelected]=useState(null);
  const [listing,setListing]=useState({root:"",files:[],library:[]});
  const [data,setData]=useState(null);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(false);
  const [source,setSource]=useState(false);
  const [filter,setFilter]=useState("");
  const [folder,setFolder]=useState("");
  const [tab,setTab]=useState("project");
  const [live,setLive]=useState(true);
  const [selection,setSelection]=useState(null);
  const [editing,setEditing]=useState(false);
  const [instruction,setInstruction]=useState("");
  const [sending,setSending]=useState(false);
  const [notice,setNotice]=useState("");
  const [pending,setPending]=useState(false);
  const [width,setWidth]=useState(()=>{try{return Number(localStorage.getItem("blubbo-preview-width"))||520;}catch{return 520;}});
  const [expanded,setExpanded]=useState(false);
  const contentRef=useRef(null),panelRef=useRef(null);
  const state=useRef({});
  state.current={open,ctx,selected,data,selection,editing,live};
  const revision=useRef(0);
  const currentApp=useRef({});
  const preserve=useRef(null);

  const choose=useCallback((target)=>{
    revision.current++;
    setSelected(target);setData(null);setError("");setSource(false);
    setSelection(null);setEditing(false);setInstruction("");setPending(false);setNotice("");
  },[]);

  useEffect(()=>{
    const onOpen=e=>{
      const d=e.detail||{};
      const c=contextQuery(d);
      if(d.toggle&&state.current.open){setOpen(false);return;}
      setOpen(true);setCtx(c);setFilter("");setFolder("");
      setTab(c.conversationId||c.projectId?"project":"library");
      if(d.fileId)choose({...c,fileId:d.fileId});
      else if(d.path)choose({...c,path:d.path});
      else choose(null);
    };
    const onContext=e=>{
      const next=e.detail||{};
      const prev=currentApp.current;
      currentApp.current=next;
      const before=JSON.stringify(contextQuery(prev)),after=JSON.stringify(contextQuery(next));
      if(before===after || !state.current.open)return;
      if(preserve.current && next.conversationId===preserve.current){
        preserve.current=null;
        return;
      }
      const c=contextQuery(next);
      setCtx(c);choose(null);setFolder("");setFilter("");
      setTab(c.conversationId||c.projectId?"project":"library");
    };
    window.addEventListener("blubbo-side-preview",onOpen);
    window.addEventListener("blubbo-preview-context",onContext);
    const initial={};window.dispatchEvent(new CustomEvent("blubbo-preview-get-context",{detail:initial}));
    currentApp.current=initial;
    // The initial context is populated synchronously by App.
    return()=>{window.removeEventListener("blubbo-side-preview",onOpen);window.removeEventListener("blubbo-preview-context",onContext);};
  },[choose]);

  const ctxKey=JSON.stringify(ctx),selectedKey=JSON.stringify(selected);
  useEffect(()=>{
    if(!open||selected)return;
    let cancelled=false,busy=false;
    const load=async()=>{
      if(busy)return;busy=true;
      try{
        const l=await previewApi("list",JSON.parse(ctxKey));
        if(!cancelled){
          setListing(old=>JSON.stringify(old)===JSON.stringify(l)?old:l);
          setError("");
        }
      }catch(e){if(!cancelled)setError(e.message);}
      finally{busy=false;}
    };
    load();
    const timer=setInterval(()=>{if(state.current.live&&!document.hidden)load();},2500);
    window.addEventListener("blubbo-files-changed",load);
    return()=>{cancelled=true;clearInterval(timer);window.removeEventListener("blubbo-files-changed",load);};
  },[open,ctxKey,selectedKey]);

  const loadRef=useRef(null);
  useEffect(()=>{
    if(!open||!selected)return;
    let cancelled=false,busy=false;
    const target=JSON.parse(selectedKey);
    setLoading(true);
    const load=async(force=false)=>{
      if(busy&&!force)return;
      busy=true;
      const id=++revision.current;
      try{
        const old=state.current.data;
        const d=await previewApi("content",{...target,...(!force&&old?{version:old.version}:{})});
        if(cancelled||id!==revision.current)return;
        if(d.deferred)return;
        if(!d.unchanged){
          const s=state.current;
          if(!force&&old&&(s.selection||s.editing)){setPending(true);return;}
          setData(d);setPending(false);
          if(old){setSelection(null);setEditing(false);}
        }
        setError("");
      }catch(e){if(!cancelled&&id===revision.current)setError(e.message);}
      finally{if(!cancelled&&id===revision.current){setLoading(false);busy=false;}}
    };
    loadRef.current=load;
    load(true);
    const timer=setInterval(()=>{if(state.current.live&&!document.hidden)load(false);},1200);
    const changed=()=>{if(state.current.live)load(false);};
    window.addEventListener("focus",changed);
    window.addEventListener("blubbo-files-changed",changed);
    return()=>{cancelled=true;clearInterval(timer);loadRef.current=null;window.removeEventListener("focus",changed);window.removeEventListener("blubbo-files-changed",changed);};
  },[open,selectedKey]);

  const setSelectedText=useCallback((text,location="")=>{
    if(state.current.editing)return;
    const value=String(text||"").trim().slice(0,8000);
    if(!value){setSelection(null);return;}
    let loc=location;
    if(!loc&&["html","markdown","text"].includes(state.current.data?.kind)){
      const sourceText=state.current.data.text||"";
      const index=sourceText.indexOf(value);
      if(index>=0)loc="第 "+sourceText.slice(0,index).split("\n").length+" 行";
    }
    setSelection({text:value,location:loc,version:state.current.data?.version});
  },[]);

  const captureSelection=()=>{
    if(state.current.editing)return;
    const sel=window.getSelection();
    if(!sel||!sel.rangeCount||sel.isCollapsed)return;
    const range=sel.getRangeAt(0);
    if(!contentRef.current?.contains(range.commonAncestorContainer))return;
    const node=range.commonAncestorContainer;
    const el=node.nodeType===1?node:node.parentElement;
    const location=el?.closest("[data-preview-location]")?.getAttribute("data-preview-location")||"";
    setSelectedText(sel.toString(),location);
  };

  const clearSelection=()=>{
    const hadPending=state.current.selection||pending;
    setSelection(null);setEditing(false);setInstruction("");
    if(hadPending&&pending)setTimeout(()=>loadRef.current?.(true),0);
  };

  const follow=ref=>{
    const value=String(ref||"");
    if(value.startsWith("#")){
      const id=value.slice(1);
      const els=contentRef.current?.querySelectorAll("h1,h2,h3,h4,h5,h6")||[];
      for(const el of els)if(el.textContent.trim().toLowerCase().replace(/\s+/g,"-")===id.toLowerCase())el.scrollIntoView();
      return;
    }
    if(/^(https?:|mailto:)/i.test(value)){window.open(value,"_blank","noopener,noreferrer");return;}
    if(/^[a-z][\w+.-]*:/i.test(value)||value.startsWith("//"))return;
    if(!data?.path){setNotice("此链接无法在当前预览中打开。");return;}
    const p=normalizeRelative(data.path,value);
    if(!p){setNotice("只能打开当前项目中的文件。");return;}
    choose({...contextQuery(ctx),path:p});
  };

  const sendEdit=async()=>{
    if(!selection||!data||sending)return;
    setSending(true);setNotice("");
    try{
      const file=data.path?"项目内路径："+data.path+"\n完整路径："+data.absolutePath:"文件路径："+data.absolutePath;
      const lines=[
        "请修改下面文件中我选中的内容。",
        file,
        ...(selection.location?["位置："+selection.location]:[]),
        "",
        "选中的内容：",
        selection.text.split("\n").map(l=>"> "+l).join("\n"),
        "",
        "修改要求："+(instruction.trim()||"请改进并润色这段内容，保持原意。"),
        "",
        "请先读取文件，只修改这段内容，尽量保留文件其余内容和格式。",
        ...(data.uploaded?["这是用户上传到文件库的文件，请将修改后的内容另存为当前项目中的新文件。"]:[])
      ];
      const detail={context:editConversation?{conversationId:editConversation}:ctx,content:lines.join("\n"),onConversation:id=>{
          preserve.current=id;
          setEditConversation(id);
      }};
      window.dispatchEvent(new CustomEvent("blubbo-preview-edit",{detail}));
      if(!detail.promise)throw new Error("无法发送到对话");
      await detail.promise;
      setSelection(null);setEditing(false);setInstruction("");
      setNotice("已发送给 Bot。文件修改后，预览会自动更新。");
      if(pending)loadRef.current?.(true);
    }catch(e){setNotice(e.message);}
    finally{setSending(false);}
  };
  const [editConversation,setEditConversation]=useState("");

  useEffect(()=>{if(!selected)setEditConversation("");},[selectedKey]);

  useEffect(()=>{
    if(!open)return;
    let frame=0;
    const el=panelRef.current;
    if(!el)return;
    const update=()=>{
      document.documentElement.style.setProperty("--side-preview-width",el.getBoundingClientRect().width+"px");
    };
    update();
    const observer=new ResizeObserver(()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(update);});
    observer.observe(el);
    return()=>{observer.disconnect();cancelAnimationFrame(frame);document.documentElement.style.removeProperty("--side-preview-width");};
  },[open]);

  const resizeStart=e=>{
    e.preventDefault();
    const start=e.clientX,initial=panelRef.current?.getBoundingClientRect().width||width;
    const overlay=document.createElement("div");
    overlay.className="sp-resize-overlay";document.body.appendChild(overlay);
    let last=initial;
    const move=ev=>{
      const max=Math.max(320,(panelRef.current?.parentElement?.clientWidth||window.innerWidth)-360);
      last=Math.max(320,Math.min(max,initial+start-ev.clientX));
      setWidth(last);
    };
    const up=()=>{
      overlay.remove();
      window.removeEventListener("pointermove",move);window.removeEventListener("pointerup",up);
      try{localStorage.setItem("blubbo-preview-width",String(Math.round(last)));}catch{}
    };
    window.addEventListener("pointermove",move);window.addEventListener("pointerup",up);
  };

  if(!open)return null;
  const files=listing.files||[];
  const q=filter.trim().toLowerCase();
  const prefix=folder?folder+"/":"";
  const folders=[...new Set(files.filter(f=>f.path.startsWith(prefix)&&f.path.slice(prefix.length).includes("/")).map(f=>f.path.slice(prefix.length).split("/")[0]))];
  const visible=q?files.filter(f=>f.path.toLowerCase().includes(q)):files.filter(f=>f.path.startsWith(prefix)&&!f.path.slice(prefix.length).includes("/"));
  const library=(listing.library||[]).filter(f=>!q||f.name.toLowerCase().includes(q));
  const textKind=data&&["html","markdown"].includes(data.kind);

  return (<aside ref={panelRef} className={"side-preview "+(expanded?"is-expanded":"")} style={{width:expanded?undefined:width}} aria-label="侧边预览">
    <div className="sp-resizer" role="separator" aria-label="调整预览面板宽度" aria-orientation="vertical" tabIndex={0} onPointerDown={resizeStart}
      onKeyDown={e=>{if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();setWidth(w=>Math.max(320,Math.min(1000,w+(e.key==="ArrowLeft"?30:-30))));}}}/>
    <div className="sp-header">
      {selected&&<button className="icon-btn" type="button" title="返回文件列表" aria-label="返回预览文件列表" onClick={()=>choose(null)}><ArrowLeft size={17}/></button>}
      <div className="sp-title"><strong title={data?.absolutePath||""}>{data?.name||"文件预览"}</strong><small title={data?.path||listing.root}>{data?(labels[data.kind]+(data.path?" · "+data.path:"")):(listing.root||"选择一个文件")}</small></div>
      {textKind&&<button className="icon-btn" type="button" title={source?"显示预览":"查看源码"} aria-label={source?"显示预览":"查看源码"} aria-pressed={source} onClick={()=>{setSource(v=>!v);clearSelection();}}>{source?<Eye size={16}/>:<Code2 size={16}/>}</button>}
      {selected&&<button className="icon-btn" type="button" title="刷新预览" aria-label="刷新预览" onClick={()=>loadRef.current?.(true)}><RefreshCw size={16}/></button>}
      <button className="icon-btn" type="button" title={expanded?"还原预览面板":"放大预览面板"} aria-label={expanded?"还原预览面板":"放大预览面板"} onClick={()=>setExpanded(v=>!v)}>{expanded?<Minimize2 size={16}/>:<Maximize2 size={16}/>}</button>
      <button className="icon-btn" type="button" title="关闭预览" aria-label="关闭侧边预览" onClick={()=>{setOpen(false);choose(null);}}><X size={17}/></button>
    </div>
    {selected&&<div className="sp-status"><label><input type="checkbox" checked={live} onChange={e=>setLive(e.target.checked)}/>自动更新</label><span>{data?.modifiedAt?"更新于 "+new Date(data.modifiedAt).toLocaleTimeString("zh-CN",{hour12:false}):""}</span></div>}
    {error&&<div className="sp-error" role="alert">{error}</div>}
    {pending&&<div className="sp-notice">文件已更新。<button type="button" className="btn btn-sm" onClick={()=>{setSelection(null);setEditing(false);loadRef.current?.(true);}}>显示最新内容</button></div>}
    {!selected?<div className="sp-browser">
      <div className="sp-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab==="project"} onClick={()=>setTab("project")}>项目文件</button>
        <button type="button" role="tab" aria-selected={tab==="library"} onClick={()=>setTab("library")}>文件库</button>
      </div>
      <label className="sp-search"><Search size={15}/><input aria-label="搜索预览文件" placeholder="搜索文件…" value={filter} onChange={e=>setFilter(e.target.value)}/></label>
      {tab==="project"?<>
        {(folder)&&<div className="sp-breadcrumb"><button type="button" className="icon-btn" aria-label="返回上级文件夹" onClick={()=>setFolder(folder.split("/").slice(0,-1).join("/"))}><ArrowLeft size={15}/></button><FolderOpen size={15}/><span>{folder}</span></div>}
        <div className="sp-file-list">
          {!q&&folders.map(f=><button type="button" className="sp-file" key={"dir:"+f} onClick={()=>setFolder(prefix+f)}><Folder size={17}/><span>{f}</span></button>)}
          {visible.map(f=><button type="button" className="sp-file" key={f.path} onClick={()=>choose({...contextQuery(ctx),path:f.path})}><FileText size={17}/><span>{q?f.path:f.name}</span><small>{labels[f.kind]}</small></button>)}
          {!visible.length&&(q||!folders.length)&&<div className="sp-empty">{listing.root?"没有找到可预览的文件。":"当前对话还没有项目文件夹。选择一个项目，或打开「文件库」预览上传和生成的文件。"}</div>}
        </div>
        {listing.truncated&&<p className="sp-muted">文件较多，仅显示部分文件。</p>}
      </>:<div className="sp-file-list">
        {library.map(f=><button type="button" className="sp-file" key={f.fileId} onClick={()=>choose({...contextQuery(ctx),fileId:f.fileId})}><FileText size={17}/><span>{f.name}</span><small>{labels[f.kind]}</small></button>)}
        {!library.length&&<div className="sp-empty">文件库中没有可预览的文件。</div>}
      </div>}
    </div>:<>
      {loading&&!data&&<div className="sp-empty">正在加载预览…</div>}
      {data&&<div className={"sp-content sp-kind-"+data.kind} ref={contentRef} onMouseUp={()=>setTimeout(captureSelection,0)} onKeyUp={()=>setTimeout(captureSelection,0)} onTouchEnd={()=>setTimeout(captureSelection,0)}>
        {source&&textKind?<pre className="sp-source">{data.text}</pre>:
          data.kind==="html"?<HtmlPreview key={selectedKey} data={data} onSelection={setSelectedText} onLink={follow}/>:
          data.kind==="markdown"||data.kind==="docx"?<RichPreview data={data} onLink={follow}/>:
          data.kind==="xlsx"?<SpreadsheetPreview key={selectedKey} data={data}/>:
          data.kind==="pptx"?<SlidesPreview key={selectedKey} data={data}/>:
          data.kind==="pdf"?<PdfPreview data={data}/>:
          data.kind==="image"?<img className="sp-image" src={data.image} alt={data.name}/>:
          data.kind==="text"?<pre className="sp-source">{data.text}</pre>:
          <div className="sp-empty">此文件类型暂不支持预览。</div>}
        {data.truncated&&<p className="sp-muted">内容较多，仅显示文件的一部分。</p>}
      </div>}
      {selection&&<div className="sp-selection" aria-label="选中内容操作">
        <blockquote>{selection.text.length>400?selection.text.slice(0,400)+"…":selection.text}</blockquote>
        {editing?<>
          <textarea autoFocus aria-label="修改要求" rows={3} maxLength={4000} value={instruction} onChange={e=>setInstruction(e.target.value)} placeholder="告诉 Bot 要如何修改选中的内容…" onKeyDown={e=>{if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)){e.preventDefault();sendEdit();}}}/>
          <div className="sp-selection-actions"><button type="button" className="btn btn-sm" disabled={sending} onClick={clearSelection}>取消</button><button type="button" className="btn btn-sm btn-primary" disabled={sending||!instruction.trim()} onClick={sendEdit}><Send size={14}/>{sending?"正在发送…":"发送给 Bot"}</button></div>
        </>:<div className="sp-selection-actions"><button type="button" className="btn btn-sm" onClick={clearSelection}>取消选择</button><button type="button" className="btn btn-sm btn-primary" onClick={()=>setEditing(true)}><MessageSquareText size={14}/>让 Bot 修改选中内容</button></div>}
      </div>}
      {notice&&<div className="sp-notice" role="status">{notice}<button type="button" className="icon-btn" aria-label="关闭提示" onClick={()=>setNotice("")}><X size={14}/></button></div>}
      {data&&!selection&&!notice&&data.kind!=="image"&&<div className="sp-hint">选中文字即可让 Bot 修改</div>}
    </>}
  </aside>);
}
