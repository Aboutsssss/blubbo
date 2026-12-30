import React, { useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useResource, Header, Empty, ErrorBox, BotSelect } from "./common.jsx";

function dayKey(value) {
  const d = new Date(value);
  return d.getFullYear() + "-" + String(d.getMonth()+1).padStart(2,"0") + "-" + String(d.getDate()).padStart(2,"0");
}
const num = (n) => Number(n || 0).toLocaleString("zh-CN");

function aggregate(rows, key, label) {
  const map = new Map();
  for (const r of rows) {
    const k = key(r);
    if (!map.has(k)) map.set(k,{key:k,label:label(r),requests:0,prompt:0,completion:0,total:0,estimated:0});
    const x=map.get(k);
    x.requests++; x.prompt+=r.promptTokens||0; x.completion+=r.completionTokens||0; x.total+=r.totalTokens||0;
    if(r.estimated) x.estimated++;
  }
  return [...map.values()];
}
function UsageTable({title, rows}) {
  return <div className="card">
    <h3 className="ws-h3">{title}</h3>
    {!rows.length?<Empty>暂无数据</Empty>:<div className="ws-table-wrap"><table className="ws-table">
      <thead><tr><th>{title.replace("按","").replace("统计","")}</th><th>请求数</th><th>输入 tokens</th><th>输出 tokens</th><th>总计</th></tr></thead>
      <tbody>{rows.map(r=><tr key={r.key}><td>{r.label}{r.estimated>0 && <span className="badge ws-inline-badge">含估算</span>}</td><td>{num(r.requests)}</td><td>{num(r.prompt)}</td><td>{num(r.completion)}</td><td><strong>{num(r.total)}</strong></td></tr>)}</tbody>
    </table></div>}
  </div>;
}

export default function UsagePage({bots,models}) {
  const r=useResource("/usage",[],5000);
  const [range,setRange]=useState("7");
  const [botId,setBotId]=useState("");
  const [modelId,setModelId]=useState("");
  const stats=useMemo(()=>{
    const start=new Date(); start.setHours(0,0,0,0);
    if(range!=="all") start.setDate(start.getDate()-(Number(range)-1));
    const rows=r.data.filter(u=>(range==="all"||new Date(u.createdAt)>=start)&&(!botId||u.botId===botId)&&(!modelId||u.modelId===modelId));
    const days=aggregate(rows,u=>dayKey(u.createdAt),u=>dayKey(u.createdAt)).sort((a,b)=>a.key.localeCompare(b.key));
    let chart=days;
    if(range!=="all") {
      chart=[];
      const count=Math.min(Number(range),30);
      for(let i=count-1;i>=0;i--) {
        const d=new Date();d.setDate(d.getDate()-i);
        const k=dayKey(d);
        chart.push(days.find(x=>x.key===k)||{key:k,label:k,total:0,requests:0});
      }
    } else chart=days.slice(-30);
    return {
      rows,days:days.reverse(),chart,
      byModel:aggregate(rows,u=>u.modelId,u=>models.find(m=>m.id===u.modelId)?.displayName||u.modelName).sort((a,b)=>b.total-a.total),
      byBot:aggregate(rows,u=>u.botId,u=>bots.find(b=>b.id===u.botId)?.name||u.botName).sort((a,b)=>b.total-a.total),
      total:rows.reduce((s,u)=>s+(u.totalTokens||0),0),
      prompt:rows.reduce((s,u)=>s+(u.promptTokens||0),0),
      completion:rows.reduce((s,u)=>s+(u.completionTokens||0),0),
      estimated:rows.filter(u=>u.estimated).length
    };
  },[r.data,range,botId,modelId,bots,models]);
  const max=Math.max(1,...stats.chart.map(d=>d.total));
  return <>
    <Header title="用量" description="统计模型接口返回的 token 用量。接口未返回用量时会进行估算，并单独标注。">
      <button className="btn" onClick={r.reload}><RefreshCw size={14}/>刷新</button>
    </Header>
    <div className="ws-toolbar">
      <select className="select-input" aria-label="时间范围" value={range} onChange={e=>setRange(e.target.value)}><option value="7">最近 7 天</option><option value="30">最近 30 天</option><option value="all">全部时间</option></select>
      <BotSelect bots={bots} value={botId} onChange={setBotId} all/>
      <select className="select-input" aria-label="筛选模型" value={modelId} onChange={e=>setModelId(e.target.value)}><option value="">全部模型</option>{models.map(m=><option key={m.id} value={m.id}>{m.displayName}</option>)}</select>
    </div>
    <ErrorBox>{r.error}</ErrorBox>
    <div className="usage-stats">{[
      ["总 tokens",stats.total],["输入 tokens",stats.prompt],["输出 tokens",stats.completion],["模型请求",stats.rows.length]
    ].map(([l,v])=><div className="card" key={l}><div className="ws-muted">{l}</div><div className="usage-number">{num(v)}</div></div>)}</div>
    {stats.estimated>0 && <div className="ws-muted">其中 {stats.estimated} 次请求未返回用量数据，数值为估算值。</div>}
    <div className="card">
      <h3 className="ws-h3">每日 token 用量{range==="all"?"（最近有记录的 30 天）":""}</h3>
      <div className="usage-chart" role="img" aria-label="每日 token 用量柱状图">
        {stats.chart.length?stats.chart.map(d=><div className="usage-column" key={d.key} title={d.key+"："+num(d.total)+" tokens，"+d.requests+" 次请求"}>
          <div className="usage-bar-area"><div className="usage-bar" style={{height:d.total?Math.max(2,d.total/max*100)+"%":0}}/></div>
          <span>{d.key.slice(5)}</span>
        </div>):<Empty>暂无用量记录</Empty>}
      </div>
    </div>
    <UsageTable title="按模型统计" rows={stats.byModel}/>
    <UsageTable title="按智能体统计" rows={stats.byBot}/>
    <UsageTable title="按日期统计" rows={stats.days}/>
  </>;
}
