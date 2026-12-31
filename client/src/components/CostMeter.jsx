import React, { useCallback, useEffect, useRef, useState } from "react";
import { RotateCcw, Settings, Trash2 } from "lucide-react";
import FloatingLayer from "./FloatingLayer.jsx";
import { contextApi as api } from "./ContextMeter.jsx";

export function money(n = 0) {
  const v = Number(n) || 0;
  if (v === 0) return "¥0.00";
  if (v < 0.0001) return "<¥0.0001";
  if (v < 1) return "¥" + v.toFixed(4);
  return "¥" + v.toFixed(2);
}
const providerName = { any: "通用", deepseek: "DeepSeek", ark: "火山方舟" };

export function CostMeter({ conversation, streaming, onOpenSettings }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);
  const anchor = useRef(null);
  const id = conversation?.id;
  const count = conversation?.messages?.length || 0;
  const load = useCallback(async () => {
    if (!id) { setData(null); return; }
    try {
      const d = await api("/costs?conversationId=" + encodeURIComponent(id));
      setData({ ...d, conversationId: id });
    } catch { /* Keep chat usable if cost data is unavailable. */ }
  }, [id]);
  useEffect(() => { load(); }, [load, count, streaming]);
  useEffect(() => { setOpen(false); }, [id]);
  useEffect(() => {
    const timer = setInterval(load, streaming ? 3000 : 30000);
    window.addEventListener("blubbo-costs-changed", load);
    window.addEventListener("blubbo-context-changed", load);
    return () => {
      clearInterval(timer);
      window.removeEventListener("blubbo-costs-changed", load);
      window.removeEventListener("blubbo-context-changed", load);
    };
  }, [load, streaming]);
  useEffect(() => {
    if (!open) return;
    load();
    const close = (e) => {
      if (e.type === "keydown" && e.key !== "Escape") return;
      if (e.type === "pointerdown" && (anchor.current?.contains(e.target) || e.target.closest?.(".cost-popover"))) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open, load]);
  if (!id || !data || data.conversationId !== id) return null;
  const label = data.conversation.unpricedRequests && !data.conversation.cost ? "未定价" : money(data.conversation.cost) + (data.conversation.unpricedRequests ? "+" : "");
  return <div ref={anchor} className={"composer-pop-wrap cost-meter-wrap" + (data.warning ? " cost-has-warning" : "")}>
    <button type="button" className="composer-pill cost-meter" aria-label="对话费用" aria-expanded={open}
      title={"本对话估算费用 " + money(data.conversation.cost) + "；本月 " + money(data.current.cost)} onClick={() => setOpen((v) => !v)}>
      <span>{label}</span>
    </button>
    {open && <FloatingLayer anchorRef={anchor} open={open} placement="top-end" className="composer-popover context-popover cost-popover" role="dialog" ariaLabel="对话费用">
      <div className="context-pop-head"><strong>费用（人民币）</strong><button type="button" className="icon-btn" aria-label="费用设置" title="费用设置" onClick={() => { setOpen(false); onOpenSettings?.("costs"); }}><Settings size={15} /></button></div>
      <div className="context-pop-stats"><span>本对话</span><strong>{money(data.conversation.cost)}</strong></div>
      <p className="context-muted">{data.conversation.requests} 次请求 · 输入 {data.conversation.promptTokens.toLocaleString()} / 输出 {data.conversation.completionTokens.toLocaleString()} tokens</p>
      <div className="context-pop-stats"><span>本月（{data.currentMonth}）</span><strong>{money(data.current.cost)}</strong></div>
      {data.limit > 0 ? <>
        <div className="context-bar"><span className={data.warning ? "high" : ""} style={{ width: Math.min(100, data.percent) + "%" }} /></div>
        <p className="context-muted">每月上限 {money(data.limit)}，已用 {data.percent}%。达到上限后{data.action === "stop" ? "停止新的模型请求" : "仅提醒"}。</p>
      </> : <p className="context-muted">未设置每月上限。</p>}
      {data.conversation.unpricedRequests > 0 && <p className="context-error">本对话有 {data.conversation.unpricedRequests} 次请求的模型未设置价格，未计入金额。</p>}
      <p className="context-muted">按价格表估算，实际费用以服务商账单为准。</p>
      <button type="button" className="btn" onClick={() => { setOpen(false); onOpenSettings?.("costs"); }}>管理价格与每月上限</button>
    </FloatingLayer>}
  </div>;
}

export function CostBanner({ streaming, conversation, onOpenSettings }) {
  const [data, setData] = useState(null);
  const count = conversation?.messages?.length || 0;
  useEffect(() => {
    let live = true;
    const load = () => api("/costs").then((d) => { if (live) setData(d); }).catch(() => {});
    load();
    const t = setInterval(load, streaming ? 3000 : 30000);
    window.addEventListener("blubbo-costs-changed", load);
    return () => { live = false; clearInterval(t); window.removeEventListener("blubbo-costs-changed", load); };
  }, [streaming, count, conversation?.id]);
  if (!data?.warning) return null;
  return <div className="cost-banner" role="status">
    <span>{data.reached ? "已达到本月费用上限" : "本月费用接近上限"}：{money(data.current.cost)} / {money(data.limit)}。{data.reached ? (data.action === "stop" ? "新的模型请求已停止。" : "仍可继续使用。") : ""}</span>
    <button type="button" onClick={() => onOpenSettings?.("costs")}>调整</button>
  </div>;
}

export default function CostSettings() {
  const [value, setValue] = useState(null);
  const [data, setData] = useState(null);
  const [month, setMonth] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setData(await api("/costs" + (month ? "?month=" + encodeURIComponent(month) : ""))); }
    catch (e) { setError(e.message); }
  }, [month]);
  useEffect(() => { api("/costs/settings").then(setValue).catch((e) => setError(e.message)); }, []);
  useEffect(() => { load(); }, [load]);
  const change = (patch) => { setValue((v) => ({ ...v, ...patch })); setMessage(""); };
  const update = (i, patch) => change({ prices: value.prices.map((r, j) => j === i ? { ...r, ...patch } : r) });
  function editRow(i, key, v) {
    const r = value.prices[i];
    const patch = { [key]: v, estimated: false };
    // Editing a tiered price turns it into a single user-defined rate.
    if (["model", "provider", "input", "output", "cached"].includes(key) && r.tiers) patch.tiers = undefined;
    update(i, patch);
  }
  async function save() {
    setBusy(true); setError(""); setMessage("");
    try {
      const d = await api("/costs/settings", "PUT", value);
      setValue(d); setMessage("已保存"); await load();
      window.dispatchEvent(new Event("blubbo-costs-changed"));
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  async function restore() {
    try { change({ prices: await api("/costs/defaults") }); }
    catch (e) { setError(e.message); }
  }
  const add = (model = "", provider = "any") => change({ prices: [{ id: "new-" + Math.random().toString(36).slice(2), model, provider, input: "", output: "", cached: "", estimated: false }, ...value.prices] });
  return <div className="cost-settings">
    <section className="settings-group-card review-settings">
      <h3>费用统计</h3>
      <div className="settings-group-body">
        <div className="cost-toolbar">
          <p className="review-muted">所有金额为人民币。月份按北京时间计算，费用根据当前价格表重新计算。</p>
          <input type="month" aria-label="统计月份" value={month || data?.month || ""} onChange={(e) => setMonth(e.target.value)} />
        </div>
        {data && <>
          <div className="cost-cards">
            <div><span>{data.month} 费用</span><strong>{money(data.monthly.cost)}</strong></div>
            <div><span>请求次数</span><strong>{data.monthly.requests.toLocaleString()}</strong></div>
            <div><span>输入 / 输出 tokens</span><strong className="cost-small">{data.monthly.promptTokens.toLocaleString()} / {data.monthly.completionTokens.toLocaleString()}</strong></div>
          </div>
          {data.warning && <div className="cost-banner" role="status">{data.reached ? "本月已达到费用上限" : "本月费用接近上限"}：{money(data.current.cost)} / {money(data.limit)}</div>}
          {data.monthly.unpricedRequests > 0 && <p className="context-error">该月有 {data.monthly.unpricedRequests} 次请求未设置价格，金额不完整。补充价格后会自动重新计算。</p>}
          <details className="cost-details">
            <summary>查看各模型和各对话的费用</summary>
            <div className="cost-table-wrap"><table className="cost-table">
              <thead><tr><th>模型</th><th>请求</th><th>费用</th></tr></thead>
              <tbody>{data.byModel.map((r) => <tr key={r.provider + ":" + r.model}><td>{r.displayName}<div className="review-muted">{r.model}</div></td><td>{r.requests}</td><td>{money(r.cost)}{r.unpricedRequests ? "（含未定价）" : ""}</td></tr>)}
              {!data.byModel.length && <tr><td colSpan={3}>该月暂无用量</td></tr>}</tbody>
            </table></div>
            <div className="cost-table-wrap"><table className="cost-table">
              <thead><tr><th>对话</th><th>请求</th><th>费用</th></tr></thead>
              <tbody>{data.byConversation.map((r) => <tr key={r.conversationId}><td>{r.title}</td><td>{r.requests}</td><td>{money(r.cost)}{r.unpricedRequests ? "（含未定价）" : ""}</td></tr>)}
              {!data.byConversation.length && <tr><td colSpan={3}>该月暂无对话</td></tr>}</tbody>
            </table></div>
          </details>
        </>}
      </div>
    </section>
    {value && <section className="settings-group-card review-settings">
      <h3>每月上限与价格</h3>
      <div className="settings-group-body">
        <div className="cost-limit-grid">
          <label className="review-field">每月上限（元）
            <input type="number" min="0" step="any" aria-label="每月上限" value={value.monthlyLimit} onChange={(e) => change({ monthlyLimit: e.target.value })} />
            <span className="review-muted">填 0 表示不限制。</span>
          </label>
          <label className="review-field">达到上限后
            <select aria-label="达到上限后" value={value.action} onChange={(e) => change({ action: e.target.value })}>
              <option value="warn">仅提醒，继续使用</option>
              <option value="stop">停止新的模型请求</option>
            </select>
          </label>
          <label className="review-field">提前提醒（%）
            <input type="number" min="1" max="100" aria-label="提前提醒比例" value={value.warnPercent} onChange={(e) => change({ warnPercent: e.target.value })} />
          </label>
        </div>
        <p className="review-muted">上限在每次请求开始前检查。正在进行的请求可能使费用略超上限。统计范围是 Blubbo 直接调用的对话模型；外部编程智能体（Codex、Pi）以及图片和视频生成的费用未计入，但达到停止上限后也不会启动这些操作。未定价的模型无法计入上限，请先填写价格。</p>
        <div className="cost-toolbar">
          <h4>模型价格（元 / 百万 tokens）</h4>
          <button type="button" className="btn btn-sm" onClick={() => add()}>添加价格</button>
        </div>
        <p className="review-muted">默认价格是可编辑的估算值，参考 2026 年 12 月的官方价格。DeepSeek 分时模型按高峰价格估算。缓存价格留空时按普通输入价格计算。模型名称末尾可用 * 匹配前缀；火山方舟推理接入点（ep-…）请直接填写接入点 ID。</p>
        {data?.models.some((m) => !m.priced) && <div className="cost-unpriced">
          <span>已配置但未定价的模型：</span>
          {data.models.filter((m) => !m.priced).map((m) => <button type="button" className="btn btn-sm" key={m.id} onClick={() => add(m.model, m.provider)} title={m.model}>{m.displayName}</button>)}
        </div>}
        <div className="cost-table-wrap"><table className="cost-table cost-prices">
          <thead><tr><th>模型名称</th><th>服务商</th><th>输入</th><th>输出</th><th>缓存输入</th><th><span className="cost-sr">删除</span></th></tr></thead>
          <tbody>{value.prices.map((r, i) => <tr key={r.id}>
            <td><input aria-label={"模型名称 " + (i + 1)} value={r.model} onChange={(e) => editRow(i, "model", e.target.value)} />
              {r.estimated && <span className="cost-estimate">估算默认值</span>}
              {r.tiers?.length > 0 && <details className="review-muted cost-tier"><summary>分段计价</summary>{r.tiers.map((t) => <div key={t.above}>超过 {t.above / 1000}K：输入 {t.input} / 输出 {t.output}</div>)}<div>修改此行后改为统一价格。</div></details>}
            </td>
            <td><select aria-label={"服务商 " + (i + 1)} value={r.provider} onChange={(e) => editRow(i, "provider", e.target.value)}>{Object.entries(providerName).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
            {[["input", "输入"], ["output", "输出"], ["cached", "缓存输入"]].map(([k, label]) => <td key={k}><input type="number" min="0" step="any" aria-label={label + "价格 " + (i + 1)} value={r[k] ?? ""} placeholder={k === "cached" ? "同输入" : ""} onChange={(e) => editRow(i, k, e.target.value)} /></td>)}
            <td><button type="button" className="icon-btn" aria-label={"删除价格 " + (r.model || i + 1)} title="删除" onClick={() => change({ prices: value.prices.filter((_, j) => j !== i) })}><Trash2 size={15} /></button></td>
          </tr>)}</tbody>
        </table></div>
        <div className="review-actions">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "正在保存…" : "保存"}</button>
          <button type="button" className="btn" disabled={busy} onClick={restore}><RotateCcw size={14} />恢复默认价格</button>
          {message && <span className="review-muted" role="status">{message}</span>}
        </div>
      </div>
    </section>}
    {error && <div className="review-error" role="alert">{error}</div>}
  </div>;
}
