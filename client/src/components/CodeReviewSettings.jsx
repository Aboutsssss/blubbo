import React, { useEffect, useState } from "react";
import { reviewApi } from "../reviewEvents.js";

const CHECKS = [
  ["security", "安全", "注入、越权、敏感信息和不安全的文件操作"],
  ["bugs", "缺陷", "逻辑错误、边界条件、异常处理和数据丢失"],
  ["performance", "性能", "重复计算、阻塞操作和内存问题"],
  ["style", "风格", "命名、可读性、重复代码和项目约定"]
];

export default function CodeReviewSettings({ onSaved }) {
  const [value, setValue] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    reviewApi("/settings").then((v) => { if (alive) setValue(v); }).catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, []);
  const change = (patch) => { setValue((v) => ({ ...v, ...patch })); setMessage(""); };
  async function save() {
    setBusy(true); setError(""); setMessage("");
    try {
      const v = await reviewApi("/settings", "PUT", value);
      setValue(v); setMessage("已保存");
      window.dispatchEvent(new CustomEvent("blubbo-review-settings", { detail: v }));
      onSaved?.(v);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <section className="settings-group-card review-settings" aria-label="代码审查设置">
    <h3>代码审查</h3>
    <div className="settings-group-body">
      <p className="review-muted">在聊天中输入 /review，或从项目菜单、文件改动面板开始审查。文档、表格和其他非代码文件会进行基础审查。</p>
      {!value && !error && <p>正在加载…</p>}
      {value && <>
        <label className="review-check"><input type="checkbox" checked={value.enabled} onChange={(e) => change({ enabled: e.target.checked })} />使用自定义审查模板</label>
        <label className="review-field">审查提示词模板
          <textarea aria-label="审查提示词模板" rows={8} maxLength={20000} value={value.template} onChange={(e) => change({ template: e.target.value })} />
        </label>
        <div className="review-checks">
          {CHECKS.map(([id, label, hint]) => <label key={id} className="review-check" title={hint}>
            <input type="checkbox" checked={value.checks[id]} onChange={(e) => change({ checks: { ...value.checks, [id]: e.target.checked } })} />{label}
          </label>)}
        </div>
        <label className="review-check"><input type="checkbox" checked={value.showTurnAction} onChange={(e) => change({ showTurnAction: e.target.checked })} />在助手回复的文件改动上显示「审查」</label>
        <div className="review-actions">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "正在保存…" : "保存"}</button>
          <button type="button" className="btn" disabled={busy} onClick={() => change({ template: value.defaultTemplate })}>恢复默认模板</button>
          {message && <span role="status" className="review-muted">{message}</span>}
        </div>
      </>}
      {error && <div className="review-error" role="alert">{error}</div>}
    </div>
  </section>;
}
