import React, { useCallback, useEffect, useRef, useState } from "react";

export async function req(path, method = "GET", body) {
  const res = await fetch("/api" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "请求失败 (" + res.status + ")");
  return data;
}

export function useResource(path, initial = [], poll = 0) {
  const [data, setData] = useState(initial);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const reload = useCallback(async () => {
    const n = ++sequence.current;
    try {
      const result = await req(path);
      if (n === sequence.current) { setData(result); setError(""); }
      return result;
    } catch (err) {
      if (n === sequence.current) setError(err.message);
    }
  }, [path]);
  useEffect(() => {
    reload();
    const timer = poll ? setInterval(reload, poll) : null;
    return () => { if (timer) clearInterval(timer); sequence.current++; };
  }, [reload, poll]);
  return { data, setData, error, reload };
}

export function fmt(time) {
  if (!time) return "—";
  return new Date(time).toLocaleString("zh-CN", { hour12: false });
}

export function Header({ title, description, children }) {
  return <div className="panel-header">
    <div><h2>{title}</h2>{description && <p>{description}</p>}</div>
    {children && <div className="ws-actions">{children}</div>}
  </div>;
}

export function Empty({ children }) {
  return <div className="ws-empty">{children}</div>;
}

export function BotSelect({ bots, value, onChange, all = false }) {
  return <select className="select-input" value={value || ""} onChange={(e) => onChange(e.target.value)}>
    {all && <option value="">全部智能体</option>}
    {!all && !value && <option value="">选择智能体</option>}
    {bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
  </select>;
}

export function useAction(after) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(fn) {
    setError("");
    setBusy(true);
    try {
      const result = await fn();
      if (after) await after(result);
      return true;
    } catch (err) {
      setError(err.message || String(err));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { run, error, busy, setError };
}

export function ErrorBox({ children }) {
  return children ? <div className="ws-error" role="alert">{children}</div> : null;
}
