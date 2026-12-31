import { UserAvatar } from "./BotAvatar.jsx";
import { conversationMenu } from "./ConversationActions.jsx";
import { ProfileAvatarUpload } from "./AvatarUpload.jsx";
import React, { useEffect, useRef, useState } from "react";
import {
  ChevronDown, ChevronRight, MessageSquare, Users, Search, Calendar,
  Phone, GraduationCap, Lightbulb, Sparkles as ModelIcon, FileText, BarChart3,
  Plug, Puzzle, PanelLeft, PanelRight, Volume2, VolumeX, CircleUserRound,
  Settings, Plus, Moon, Sun, Radio, Bot, Clock, X
} from "lucide-react";
import { req } from "./workspace/common.jsx";
import { Eye } from "lucide-react";
import { openSidePreview } from "../previewEvents.js";

const NAV = [
  { id:"chat", label:"对话", items:[
    {id:"chat",label:"对话",icon:MessageSquare},
    {id:"groups",label:"群聊",icon:Users,beta:true},
    {id:"search",label:"搜索",icon:Search}
  ]},
  { id:"agents",label:"代理",items:[
    {id:"tasks",label:"任务",icon:Calendar},
    {id:"channels",label:"频道",icon:Phone},
    {id:"skills",label:"技能",icon:GraduationCap,settings:true},
    {id:"mcp",label:"MCP",icon:Plug,settings:true},
    {id:"plugins",label:"插件",icon:Puzzle,settings:true},
    {id:"memory",label:"记忆",icon:Lightbulb},
    {id:"models",label:"模型",icon:ModelIcon,settings:true}
  ]},
  { id:"monitor",label:"监控",items:[
    {id:"logs",label:"日志",icon:FileText},
    {id:"usage",label:"用量",icon:BarChart3}
  ]}
];

export function Navigation({ active, onNavigate }) {
  const [closed,setClosed]=useState(()=>{
    try { return JSON.parse(localStorage.getItem("agent-studio-nav") || "{}"); }
    catch { return {}; }
  });
  function toggle(id) {
    setClosed(prev=>{
      const next={...prev,[id]:!prev[id]};
      try { localStorage.setItem("agent-studio-nav",JSON.stringify(next)); } catch {}
      return next;
    });
  }
  return <nav className="main-nav" aria-label="主导航">{NAV.map(g=><div className="main-nav-group" key={g.id}>
    <button className="main-nav-heading" aria-expanded={!closed[g.id]} onClick={()=>toggle(g.id)}>
      <span>{g.label}</span>{closed[g.id]?<ChevronRight size={13}/>:<ChevronDown size={13}/>}
    </button>
    {!closed[g.id] && g.items.map(item=>{
      const Icon=item.icon;
      return <button key={item.id} data-nav={item.id} className={"main-nav-item "+(active===item.id?"active":"")}
        aria-current={active===item.id?"page":undefined} onClick={()=>onNavigate(item.id)}>
        <Icon size={16} strokeWidth={1.6}/><span>{item.label}</span>{item.beta&&<small>(beta)</small>}
      </button>;
    })}
  </div>)}</nav>;
}

export const PAGE_TITLES = {
  groups:"蜂巢", search:"搜索", tasks:"任务", channels:"频道", memory:"记忆",
  files:"文件", logs:"日志", usage:"用量", skills:"技能", mcp:"MCP", plugins:"插件",
  models:"模型", bots:"智能体", general:"设置"
};

export function AppHeader({
  view, page, conversation, conversations, onSelectConv, onNewConv,
  onToggleSidebar, onToggleDetails, detailsOpen, sound, onToggleSound,
  theme, onToggleTheme, onOpenSettings, localName, onSaveName, activeBot, botPanelOpen, onToggleBotPanel, onOpenSearch, botMenu, sidebarHidden
}) {
  const [menu,setMenu]=useState(null);
  const ref=useRef(null);
  useEffect(()=>{
    if(!menu) return;
    const close=e=>{if(!ref.current?.contains(e.target)) setMenu(null);};
    const esc=e=>{if(e.key==="Escape")setMenu(null);};
    document.addEventListener("mousedown",close);
    document.addEventListener("keydown",esc);
    return ()=>{document.removeEventListener("mousedown",close);document.removeEventListener("keydown",esc);};
  },[menu]);
  const title=view==="chat"?(conversation?.title || "新对话"):(PAGE_TITLES[page] || "Blubbo");
  const isGroup = view === "workspace" && page === "groups";
  const showBotPill = Boolean(botMenu && (view === "chat" || isGroup));
  return <header className={"app-header" + (showBotPill ? " has-bot-pill" : "") + (sidebarHidden ? " header-sidebar-hidden" : "")} ref={ref}>
    <div className="app-header-left">
      <img className="header-seal" src="/icons/seal-32.png" alt="Blubbo" />
      <button className="icon-btn" title="切换左侧栏" aria-label="切换左侧栏" onClick={onToggleSidebar}><PanelLeft size={16}/></button>
      <button className="icon-btn" title="搜索对话" aria-label="打开搜索" onClick={()=>onOpenSearch ? onOpenSearch() : onOpenSettings("search")}><Search size={16}/></button>
    </div>
    <div className="app-header-center">
      {showBotPill ? null :
      <button className="session-title" onClick={()=>setMenu(menu==="session"?null:"session")} aria-expanded={menu==="session"}>
        <span>{title}</span><ChevronDown size={13}/>
      </button>}
      {menu==="session" && <div className="header-popover session-menu">
        <button onClick={()=>{setMenu(null);onNewConv();}}><Plus size={14}/>新建对话</button>
        <div className="popover-label">最近对话</div>
        {conversations.slice(0,12).map(c=><button key={c.id} onContextMenu={conversationMenu(c)} className={conversation?.id===c.id&&view==="chat"?"selected":""} onClick={()=>{setMenu(null);onSelectConv(c.id);}}><MessageSquare size={13}/><span>{c.title}</span></button>)}
      </div>}
    </div>
    <div className="app-header-right">
      <button className="icon-btn header-preview-btn" type="button" title="侧边预览" aria-label="侧边预览" onClick={()=>openSidePreview({toggle:true})}><Eye size={16}/><span>预览</span></button>
      <button className={"icon-btn "+(sound?"sound-on":"")} title={sound?"关闭自动朗读回复":"开启自动朗读回复"} aria-pressed={sound} onClick={onToggleSound}>{sound?<Volume2 size={16}/>:<VolumeX size={16}/>}</button>
      <button className="icon-btn" title="本地用户" aria-label="本地用户" onClick={()=>setMenu(menu==="user"?null:"user")}><UserAvatar size={18} fallback={<CircleUserRound size={16}/>}/></button>
      <button className="icon-btn" title="打开设置" aria-label="打开设置" onClick={()=>onOpenSettings("general")}><Settings size={16}/></button>
      <button className="icon-btn" title="切换详情面板" aria-label="切换详情面板" aria-pressed={detailsOpen} onClick={onToggleDetails}><PanelRight size={16}/></button>
      {menu==="user" && <div className="header-popover user-menu">
        <div className="ws-between"><strong>本地用户</strong><button className="icon-btn" onClick={()=>setMenu(null)} aria-label="关闭"><X size={14}/></button></div>
        <label className="form-field"><span>显示名称</span><input className="text-input" defaultValue={localName} maxLength={40} onBlur={e=>onSaveName(e.target.value)} onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}}/></label>
        <p className="ws-muted">此应用为本地单用户模式，无需登录。</p>
        <button onClick={onToggleTheme}>{theme==="dark"?<Sun size={14}/>:<Moon size={14}/>}切换到{theme==="dark"?"浅色":"深色"}主题</button>
        <button onClick={()=>{setMenu(null);onOpenSettings("bots");}}><Bot size={14}/>管理智能体{activeBot?" · "+activeBot.name:""}</button>
      </div>}
    </div>
  </header>;
}

export function StatusBar({ model, streaming, onNavigate }) {
  const [status,setStatus]=useState(null);
  const [offline,setOffline]=useState(false);
  useEffect(()=>{
    let cancelled=false;
    const check=()=>req("/workspace/status").then(d=>{if(!cancelled){setStatus(d);setOffline(false);}}).catch(()=>{if(!cancelled)setOffline(true);});
    check();
    const t=setInterval(check,5000);
    return ()=>{cancelled=true;clearInterval(t);};
  },[]);
  return <footer className="status-bar">
    <div>
      <button onClick={()=>onNavigate("general")}><Radio size={12}/><span className={"status-dot "+(offline?"offline":"")}/>{offline?"网关 离线":status?(streaming?"网关 生成中":"网关 就绪"):"网关 连接中"}</button>
      <button onClick={()=>onNavigate("bots")}><Bot size={12}/>智能体</button>
      <button onClick={()=>onNavigate("tasks")}><Clock size={12}/>自动化{status?.scheduledTasks?" ("+status.scheduledTasks+")":""}{status?.runningTasks?" · 执行中":""}</button>
    </div>
    <div><button onClick={()=>onNavigate("models")}>{model?.displayName || "未选择模型"}</button><span>v{status?.version || "1.0.4"}</span></div>
  </footer>;
}
