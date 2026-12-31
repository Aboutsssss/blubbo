import React, { useEffect, useMemo, useRef, useState } from "react";
import { marked } from "marked";

function utf8Url(text, mime = "text/javascript") {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return "data:" + mime + ";charset=utf-8;base64," + btoa(binary);
}
function assetHelpers(data) {
  const map = data.assets?.map || {}, files = data.assets?.files || {};
  const get = (ref, from = "") => {
    if (!ref) return null;
    const k = from ? from + "\n" + ref : ref;
    return files[map[k]] || null;
  };
  const binary = (a) => a?.dataUrl || "";
  function css(text, from = "", stack = []) {
    let out = String(text || "").replace(/@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1\s*\)?\s*;?/gi, (m, q, ref) => {
      const a = get(ref, from);
      if (!a || a.text === undefined || stack.includes(a.path)) return m;
      return css(a.text, a.path, [...stack, a.path]);
    });
    out = out.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")\s]*))\s*\)/gi, (m, a, b, c) => {
      const item = get(a ?? b ?? c, from);
      return item?.dataUrl ? "url(\"" + item.dataUrl + "\")" : m;
    });
    return out;
  }
  function moduleCode(text, from = "", stack = []) {
    return String(text || "").replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(["'])([^"']+)\2/g, (m, prefix, q, ref) => {
      const a = get(ref, from);
      if (!a || a.text === undefined || stack.includes(a.path)) return m;
      return prefix + JSON.stringify(utf8Url(moduleCode(a.text, a.path, [...stack, a.path])));
    });
  }
  return { get, binary, css, moduleCode };
}

export function buildHtml(data, { external = false } = {}) {
  const h = assetHelpers(data);
  const doc = new DOMParser().parseFromString(data.text || "", "text/html");
  doc.querySelectorAll("base,meta[http-equiv],iframe,frame,object,embed").forEach(e => e.remove());
  const deferred = [];
  for (const script of [...doc.querySelectorAll("script")]) {
    const ref = script.getAttribute("src");
    const module = (script.getAttribute("type") || "").toLowerCase() === "module";
    if (ref) {
      const a = h.get(ref);
      if (a?.text !== undefined) {
        script.removeAttribute("src");
        script.removeAttribute("integrity");
        script.removeAttribute("crossorigin");
        if (module) script.src = utf8Url(h.moduleCode(a.text, a.path, [a.path]));
        else {
          script.textContent = a.text.replace(/<\/script/gi, "<\\/script");
          if (script.hasAttribute("defer")) deferred.push(script);
        }
      }
    } else if (module) {
      script.textContent = h.moduleCode(script.textContent).replace(/<\/script/gi, "<\\/script");
    }
  }
  for (const s of deferred) doc.body.appendChild(s);
  for (const link of [...doc.querySelectorAll("link")]) {
    const a = h.get(link.getAttribute("href"));
    if (a?.text !== undefined && (link.getAttribute("rel") || "").toLowerCase().includes("stylesheet")) {
      const style = doc.createElement("style");
      if (link.hasAttribute("media")) style.media = link.getAttribute("media");
      style.textContent = h.css(a.text, a.path, [a.path]).replace(/<\/style/gi, "<\\/style");
      link.replaceWith(style);
    } else if (a?.dataUrl) link.setAttribute("href", a.dataUrl);
  }
  for (const el of doc.querySelectorAll("[src],[poster],[srcset]")) {
    for (const attr of ["src","poster"]) {
      const ref = el.getAttribute(attr);
      const a = h.get(ref);
      if (a?.dataUrl) el.setAttribute(attr, a.dataUrl);
    }
    if (el.hasAttribute("srcset") && !el.getAttribute("srcset").startsWith("data:")) {
      const parts = el.getAttribute("srcset").split(",").map(p => p.trim().split(/\s+/));
      el.setAttribute("srcset", parts.map(([ref,...rest]) => [h.get(ref)?.dataUrl || ref, ...rest].join(" ")).join(", "));
    }
  }
  for (const el of doc.querySelectorAll("style")) el.textContent = h.css(el.textContent).replace(/<\/style/gi, "<\\/style");
  for (const el of doc.querySelectorAll("[style]")) el.setAttribute("style", h.css(el.getAttribute("style")));
  for (const a of doc.querySelectorAll("a[href]")) {
    const ref = a.getAttribute("href");
    if (ref && !/^(#|[a-z][\w+.-]*:|\/\/)/i.test(ref)) {
      a.setAttribute("data-blubbo-link", ref);
    }
  }
  const ext = external ? " https: http:" : "";
  const csp = [
    "default-src 'none'",
    "script-src 'unsafe-inline' 'unsafe-eval' data: blob:" + ext,
    "style-src 'unsafe-inline' data:" + ext,
    "img-src data: blob:" + ext,
    "font-src data:" + ext,
    "media-src data: blob:" + ext,
    "connect-src " + (external ? "https:" : "'none'"),
    "frame-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'"
  ].join("; ");
  const meta = doc.createElement("meta");
  meta.setAttribute("http-equiv","Content-Security-Policy");
  meta.setAttribute("content",csp);
  doc.head.prepend(meta);
  const charset = doc.createElement("meta"); charset.setAttribute("charset","utf-8"); doc.head.prepend(charset);

  const bridge = doc.createElement("script");
  bridge.textContent = "(" + function () {
    const send = (type, extra) => parent.postMessage(Object.assign({ channel:"blubbo-preview", type }, extra || {}), "*");
    document.addEventListener("selectionchange", function () {
      const s = window.getSelection();
      const text = s ? String(s.toString()).trim() : "";
      send("selection", { text:text.slice(0,8000) });
    });
    document.addEventListener("mousedown", function () { send("start-selection"); });
    window.addEventListener("error", function (e) { send("error", { text:String(e.message || "页面脚本出错").slice(0,500) }); });
    window.addEventListener("unhandledrejection", function (e) { send("error", { text:String(e.reason || "页面脚本出错").slice(0,500) }); });
    document.addEventListener("click", function (e) {
      const a = e.target && e.target.closest ? e.target.closest("a") : null;
      if (!a) return;
      const href = a.getAttribute("href") || "";
      if (href.startsWith("#")) {
        e.preventDefault();
        try { document.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView(); } catch (_) {}
        return;
      }
      const link = a.getAttribute("data-blubbo-link");
      if (link) { e.preventDefault(); send("link", { text:link }); }
      else e.preventDefault();
    });
    window.addEventListener("load", function () { send("ready"); });
    window.addEventListener("message", function (e) {
      if (e.source === parent && e.data && e.data.channel === "blubbo-preview-parent" && e.data.type === "scroll") {
        window.scrollTo(0, Number(e.data.y) || 0);
      }
    });
    let timer;
    window.addEventListener("scroll", function () {
      clearTimeout(timer);
      timer=setTimeout(function(){send("scroll",{y:window.scrollY});},100);
    }, {passive:true});
  }.toString() + ")();";
  meta.after(bridge);
  return "<!doctype html>\n" + doc.documentElement.outerHTML;
}

export function sanitizeDocument(html, data = {}) {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  const h = assetHelpers(data);
  const allowed = new Set(["P","BR","H1","H2","H3","H4","H5","H6","UL","OL","LI","STRONG","B","EM","I","U","S","DEL","INS","BLOCKQUOTE","PRE","CODE","TABLE","THEAD","TBODY","TFOOT","TR","TH","TD","HR","A","IMG","SUP","SUB","DIV","SPAN","DL","DT","DD","INPUT"]);
  const clean = (node) => {
    for (const el of [...node.children]) {
      if (!allowed.has(el.tagName)) {
        if (["SCRIPT","STYLE","IFRAME","OBJECT","EMBED","SVG","MATH","TEMPLATE","LINK","META","FORM","NOSCRIPT"].includes(el.tagName)) el.remove();
        else { clean(el); el.replaceWith(...el.childNodes); }
        continue;
      }
      clean(el);
      const attrs = [...el.attributes];
      const get = n => el.getAttribute(n);
      const src=get("src"), href=get("href"), alt=get("alt"), title=get("title");
      const colspan=get("colspan"), rowspan=get("rowspan"), align=get("align");
      const type=get("type"), checked=el.hasAttribute("checked"), cls=get("class");
      for (const a of attrs) el.removeAttribute(a.name);
      if (title) el.setAttribute("title",title);
      if (el.tagName === "IMG") {
        const local = h.get(src)?.dataUrl;
        if (local && local.startsWith("data:image/")) el.setAttribute("src",local);
        else if (/^data:image\/(png|jpeg|jpg|gif|webp|bmp);/i.test(src || "")) el.setAttribute("src",src);
        el.setAttribute("alt",alt || "");
      } else if (el.tagName === "A" && href) {
        el.setAttribute("href","#");
        el.setAttribute("data-preview-link",href);
        el.setAttribute("title",title || href);
      } else if (el.tagName === "INPUT") {
        if (type !== "checkbox") { el.remove(); continue; }
        el.setAttribute("type","checkbox"); el.setAttribute("disabled","");
        if(checked) el.setAttribute("checked","");
      }
      if (["TD","TH"].includes(el.tagName)) {
        if (/^\d+$/.test(colspan || "")) el.setAttribute("colspan",colspan);
        if (/^\d+$/.test(rowspan || "")) el.setAttribute("rowspan",rowspan);
        if (["left","center","right"].includes(align || "")) el.style.textAlign=align;
      }
      if (el.tagName === "CODE" && /^language-[\w+-]+$/.test(cls || "")) el.className=cls;
    }
  };
  clean(doc.body);
  return doc.body.innerHTML;
}

function useWidth() {
  const ref=useRef(null);
  const [width,setWidth]=useState(500);
  useEffect(() => {
    if(!ref.current) return;
    const el=ref.current;
    const update=()=>setWidth(Math.max(100,el.clientWidth));
    update();
    const ro=new ResizeObserver(update); ro.observe(el);
    return ()=>ro.disconnect();
  },[]);
  return [ref,width];
}

export function HtmlPreview({ data, onSelection, onLink }) {
  const frame=useRef(null);
  const [external,setExternal]=useState(false);
  const [errors,setErrors]=useState([]);
  const scroll=useRef(0);
  const callbacks=useRef({onSelection,onLink}); callbacks.current={onSelection,onLink};
  const srcDoc=useMemo(()=>buildHtml(data,{external}),[data.version,data.absolutePath,external]);
  useEffect(()=>{setErrors([]);},[srcDoc]);
  useEffect(()=>{
    const receive=e=>{
      if(e.source!==frame.current?.contentWindow || e.data?.channel!=="blubbo-preview") return;
      const d=e.data;
      if(d.type==="selection") callbacks.current.onSelection(String(d.text||"").slice(0,8000));
      if(d.type==="start-selection") callbacks.current.onSelection("");
      if(d.type==="error") setErrors(old=>old.length<5?[...old,String(d.text||"").slice(0,500)]:old);
      if(d.type==="link") callbacks.current.onLink(String(d.text||""));
      if(d.type==="scroll") scroll.current=Number(d.y)||0;
      if(d.type==="ready" && scroll.current) frame.current?.contentWindow?.postMessage({channel:"blubbo-preview-parent",type:"scroll",y:scroll.current},"*");
    };
    window.addEventListener("message",receive);
    return ()=>window.removeEventListener("message",receive);
  },[]);
  return <div className="sp-html">
    <div className="sp-subbar"><span>隔离预览 · 网页无法访问 Blubbo</span>
      <label title="仅在信任此网页时启用。启用后网页可以加载外部脚本、样式和图片。"><input type="checkbox" checked={external} onChange={e=>setExternal(e.target.checked)}/>允许外部资源</label>
    </div>
    <iframe ref={frame} title={"HTML 预览 " + data.name} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={srcDoc}/>
    {errors.length>0 && <details className="sp-script-errors"><summary>网页脚本错误（{errors.length}）</summary>{errors.map((e,i)=><div key={i}>{e}</div>)}</details>}
  </div>;
}

export function RichPreview({ data, onLink }) {
  const html=useMemo(()=>sanitizeDocument(data.kind==="markdown"?marked.parse(data.text||"",{async:false}):data.html,data),[data]);
  return <article className="sp-paper sp-rich" dangerouslySetInnerHTML={{__html:html}} onClick={e=>{
    const a=e.target.closest?.("a[data-preview-link]");
    if(!a)return;
    e.preventDefault();
    onLink(a.getAttribute("data-preview-link"));
  }}/>;
}

const colName = n => {
  let s=""; for(n++;n>0;n=Math.floor((n-1)/26)) s=String.fromCharCode(65+(n-1)%26)+s;
  return s;
};
export function SpreadsheetPreview({data}) {
  const [index,setIndex]=useState(0);
  const [cell,setCell]=useState(null);
  const active=Math.min(index,Math.max(0,data.sheets.length-1));
  const sheet=data.sheets[active];
  if(!sheet)return <div className="sp-empty">此工作簿没有可显示的工作表。</div>;
  return <div className="sp-workbook">
    <div className="sp-tabs" role="tablist" aria-label="工作表">{data.sheets.map((s,i)=><button type="button" role="tab" aria-selected={i===active} key={i} onClick={()=>{setIndex(i);setCell(null);}}>{s.name}</button>)}</div>
    {cell && <div className="sp-cell-info"><strong data-preview-ignore>{cell.address}</strong><span>{cell.formula?"="+cell.formula+" → "+cell.value:cell.value}</span></div>}
    <div className="sp-sheet-scroll" data-preview-location={"工作表 "+sheet.name}>
      <table className="sp-sheet"><colgroup><col style={{width:42}}/>{sheet.columns.map((c,i)=><col key={i} style={{width:c.width}}/>)}</colgroup>
        <thead><tr><th data-preview-ignore></th>{sheet.columns.map((c,i)=><th key={i} data-preview-ignore>{colName(i)}</th>)}</tr></thead>
        <tbody>{sheet.rows.map((r,i)=><tr key={i}><th data-preview-ignore>{i+1}</th>{r.map((c,j)=>c.hidden?null:<td key={j} rowSpan={c.rowSpan} colSpan={c.colSpan} onClick={()=>setCell(c)} title={c.formula?"="+c.formula:undefined}
          style={{background:c.fill||"#fff",color:c.color|| (c.fill && parseInt(c.fill.slice(1,3),16)*.299+parseInt(c.fill.slice(3,5),16)*.587+parseInt(c.fill.slice(5,7),16)*.114<128?"#fff":"#222"),fontWeight:c.bold?700:400,fontStyle:c.italic?"italic":"normal",textAlign:["left","center","right","justify"].includes(c.align)?c.align:"left"}}>{c.value}</td>)}</tr>)}</tbody>
      </table>
      {!sheet.rows.length && <div className="sp-empty">此工作表为空。</div>}
    </div>
  </div>;
}

function SlideParagraphs({paragraphs=[]}) {
  return paragraphs.map((p,i)=><div key={i} className="sp-slide-p" style={{textAlign:p.align==="ctr"?"center":p.align==="r"?"right":p.align==="just"?"justify":"left"}}>
    {p.bullet && <span aria-hidden="true" style={{fontSize:(p.runs[0]?.size||18)*4/3}}>{p.bullet} </span>}
    {p.runs.length?p.runs.map((r,j)=><span key={j} style={{fontSize:r.size?(r.size*4/3):undefined,fontWeight:r.bold?700:400,fontStyle:r.italic?"italic":"normal",textDecoration:r.underline?"underline":undefined,color:r.color,fontFamily:r.font&&!r.font.startsWith("+")?JSON.stringify(r.font)+", sans-serif":undefined}}>{r.text}</span>):<br/>}
  </div>);
}
export function SlidesPreview({data}) {
  const [index,setIndex]=useState(0);
  const [ref,width]=useWidth();
  const i=Math.min(index,Math.max(0,data.slides.length-1));
  const slide=data.slides[i];
  const scale=width/data.width;
  if(!slide)return <div ref={ref} className="sp-empty">此演示文稿没有幻灯片。</div>;
  return <div className="sp-slides">
    <div className="sp-pager"><button type="button" className="btn btn-sm" disabled={!i} onClick={()=>setIndex(i-1)}>上一页</button><span>第 {i+1} / {data.slides.length} 页</span><button type="button" className="btn btn-sm" disabled={i>=data.slides.length-1} onClick={()=>setIndex(i+1)}>下一页</button></div>
    <div ref={ref} className="sp-slide-wrap" style={{height:data.height*scale}} data-preview-location={"第 "+(i+1)+" 页幻灯片"}>
      <div className="sp-slide" style={{width:data.width,height:data.height,transform:"scale("+scale+")",background:slide.background,backgroundImage:slide.backgroundImage?"url("+JSON.stringify(slide.backgroundImage)+")":undefined}}>
        {slide.elements.map((e,j)=>{
          const style={left:e.x,top:e.y,width:Math.max(e.w,e.type==="line"?1:0),height:Math.max(e.h,e.type==="line"?1:0),transform:e.rotation?"rotate("+e.rotation+"deg)":undefined};
          if(e.type==="image")return <img key={j} className="sp-slide-el" src={e.src} alt="" style={style}/>;
          if(e.type==="table")return <div key={j} className="sp-slide-el" style={style}><table className="sp-slide-table"><colgroup>{e.columns.map((c,k)=><col key={k} style={{width:(c/(e.columns.reduce((a,b)=>a+b,0)||1)*100)+"%"}}/>)}</colgroup><tbody>{e.rows.map((r,k)=><tr key={k} style={{height:r.height/9525}}>{r.cells.map((c,n)=><td key={n} colSpan={c.colSpan} rowSpan={c.rowSpan} style={{background:c.fill}}><SlideParagraphs paragraphs={c.paragraphs}/></td>)}</tr>)}</tbody></table></div>;
          if(e.type==="placeholder")return <div key={j} className="sp-slide-el sp-slide-placeholder" style={style}>{e.text}（请打开原文件查看）</div>;
          return <div key={j} className="sp-slide-el sp-slide-shape" style={{...style,background:e.fill,border:e.stroke?e.strokeWidth+"px solid "+e.stroke:undefined,borderRadius:e.geometry==="ellipse"?"50%":e.geometry==="roundRect"?"12px":0,justifyContent:e.anchor==="ctr"?"center":e.anchor==="b"?"flex-end":"flex-start"}}><SlideParagraphs paragraphs={e.paragraphs}/></div>;
        })}
      </div>
    </div>
    {slide.notes && <details className="sp-notes" data-preview-location={"第 "+(i+1)+" 页演讲备注"}><summary>演讲备注</summary><p>{slide.notes}</p></details>}
    <div className="sp-slide-thumbs" aria-label="选择幻灯片">{data.slides.map((s,n)=><button type="button" key={n} aria-label={"转到第 "+(n+1)+" 页"} aria-pressed={n===i} onClick={()=>setIndex(n)}>{n+1}</button>)}</div>
  </div>;
}

let pdfPromise=null;
function loadPdf() {
  if(!pdfPromise) pdfPromise=Promise.all([
    import("pdfjs-dist/build/pdf.mjs"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url")
  ]).then(([pdf,worker])=>{pdf.GlobalWorkerOptions.workerSrc=worker.default;return pdf;}).catch(e=>{pdfPromise=null;throw e;});
  return pdfPromise;
}
export function PdfPreview({data}) {
  const [doc,setDoc]=useState(null);
  const [page,setPage]=useState(1);
  const [zoom,setZoom]=useState(1);
  const [error,setError]=useState("");
  const [dims,setDims]=useState({width:500,height:700});
  const canvas=useRef(null), layer=useRef(null);
  const [ref,width]=useWidth();
  useEffect(()=>{
    let cancelled=false,task=null;
    setError("");setDoc(null);setPage(1);
    loadPdf().then(async pdf=>{
      if(cancelled)return;
      const raw=atob(data.pdf),bytes=new Uint8Array(raw.length);
      for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
      task=pdf.getDocument({data:bytes,isEvalSupported:false,useSystemFonts:true,cMapUrl:"/pdfjs/cmaps/",cMapPacked:true,standardFontDataUrl:"/pdfjs/standard_fonts/"});
      const d=await task.promise;
      if(!cancelled)setDoc(d);
    }).catch(e=>{if(!cancelled)setError(e.name==="PasswordError"?"此 PDF 受密码保护，请打开原文件查看。":e.message);});
    return ()=>{cancelled=true;if(task)task.destroy().catch(()=>{});};
  },[data.version,data.absolutePath]);
  useEffect(()=>{
    if(!doc)return;
    let cancelled=false,render=null,text=null;
    (async()=>{
      try{
        const pdf=await loadPdf();
        const p=await doc.getPage(Math.min(page,doc.numPages));
        if(cancelled)return;
        const base=p.getViewport({scale:1});
        const scale=width/base.width*zoom;
        const viewport=p.getViewport({scale});
        const ratio=Math.min(window.devicePixelRatio||1,2);
        setDims({width:viewport.width,height:viewport.height});
        const c=canvas.current,t=layer.current;
        if(!c||!t)return;
        c.width=Math.floor(viewport.width*ratio);c.height=Math.floor(viewport.height*ratio);
        c.style.width=viewport.width+"px";c.style.height=viewport.height+"px";
        t.replaceChildren();
        t.style.setProperty("--scale-factor",String(scale));
        render=p.render({canvasContext:c.getContext("2d"),viewport,transform:ratio!==1?[ratio,0,0,ratio,0,0]:undefined});
        const tc=p.getTextContent();
        text=new pdf.TextLayer({textContentSource:p.streamTextContent(),container:t,viewport});
        await Promise.all([render.promise,text.render(),tc]);
      }catch(e){if(!cancelled && e.name!=="RenderingCancelledException" && e.name!=="AbortException")setError(e.message);}
    })();
    return ()=>{cancelled=true;render?.cancel();text?.cancel();};
  },[doc,page,width,zoom]);
  return <div className="sp-pdf">
    {error&&<div className="sp-error" role="alert">{error}</div>}
    <div className="sp-pager">
      <button type="button" className="btn btn-sm" disabled={!doc||page<=1} onClick={()=>setPage(p=>p-1)}>上一页</button>
      <span>{doc?"第 "+page+" / "+doc.numPages+" 页":"正在加载 PDF…"}</span>
      <button type="button" className="btn btn-sm" disabled={!doc||page>=doc.numPages} onClick={()=>setPage(p=>p+1)}>下一页</button>
      <select aria-label="PDF 缩放" value={zoom} onChange={e=>setZoom(Number(e.target.value))}><option value={1}>适合宽度</option><option value={1.5}>150%</option><option value={2}>200%</option></select>
    </div>
    <div className="sp-pdf-scroll"><div ref={ref} style={{width:"100%",minWidth:0}}>
      <div className="sp-pdf-page" style={{width:dims.width,height:dims.height}} data-preview-location={"第 "+page+" 页"}><canvas ref={canvas}/><div ref={layer} className="sp-pdf-text"/></div>
    </div></div>
  </div>;
}
