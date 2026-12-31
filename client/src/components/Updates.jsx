import React, { useCallback, useEffect, useState } from "react";
import { Download, RefreshCw, X } from "lucide-react";

async function api(url = "", method = "GET", body) {
  const r = await fetch("/api/updates" + url, {
    method,
    headers: method === "GET" ? {} : { "Content-Type": "application/json", "X-Blubbo-Update": "1" },
    body: method === "GET" ? undefined : JSON.stringify(body || {})
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "请求失败");
  return d;
}
const working = (s) => ["downloading", "verifying", "launching"].includes(s?.phase);

function useUpdates() {
  const [state, setState] = useState(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const load = useCallback(async () => {
    try { setState(await api()); } catch {}
  }, []);
  const active = working(state);
  useEffect(() => {
    load();
    const changed = (e) => setState(e.detail);
    window.addEventListener("blubbo-updates", changed);
    const timer = setInterval(load, active ? 700 : 30000);
    return () => { clearInterval(timer); window.removeEventListener("blubbo-updates", changed); };
  }, [load, active]);
  async function run(url, method = "POST", body) {
    setError("");
    if (url === "/check") setChecking(true);
    try {
      if (url === "/settings") setState((old) => old ? { ...old, autoCheck: body.autoCheck } : old);
      const d = await api(url, method, body);
      setState(d);
      window.dispatchEvent(new CustomEvent("blubbo-updates", { detail: d }));
      return d;
    } catch (e) { setError(e.message); load(); }
    finally { if (url === "/check") setChecking(false); }
  }
  return { state, error, checking, run };
}

function UpdateDetails({ state, error, run, checking = false }) {
  const r = state.release;
  const active = working(state);
  const percent = state.total > 0 ? Math.min(100, Math.round(state.received / state.total * 100)) : 0;
  return <>
    {r && <>
      <div className="update-actions">
        {state.canInstall && <button type="button" className="btn btn-primary btn-sm" disabled={active || state.phase === "launched"} onClick={() => run("/install", "POST", { version: r.version })}>
          <Download size={14} />{active ? "正在更新…" : state.phase === "launched" ? "正在安装…" : "下载并安装更新"}
        </button>}
        <a className="btn btn-sm" href={r.url} target="_blank" rel="noreferrer">查看发布页面</a>
      </div>
      {!state.canInstall && <p className="update-muted">{state.portable ? "便携版请从发布页面下载新的压缩包，并保留原有的 data 文件夹。" : "当前系统不支持自动安装，请从发布页面获取新版本。"}</p>}
    </>}
    {state.phase === "downloading" && <div className="update-progress" role="status"><progress max={100} value={state.total ? percent : undefined} /><span>正在下载 {state.total ? percent + "%" : (state.received / 1048576).toFixed(1) + " MB"}</span></div>}
    {state.phase === "verifying" && <p className="update-muted" role="status">正在校验更新文件…</p>}
    {state.phase === "launching" && <p className="update-muted" role="status">正在启动安装程序…</p>}
    {state.phase === "launched" && <p className="update-muted" role="status">安装程序已启动，Blubbo 将关闭并在更新后重新启动。<button type="button" className="update-link" onClick={() => window.location.reload()}>刷新页面</button></p>}
    {(error || state.error) && <p className="update-error" role="alert">{error || state.error}</p>}
  </>;
}

export default function UpdateBanner() {
  const { state, error, run } = useUpdates();
  const [dismissed, setDismissed] = useState(() => {
    try { return sessionStorage.getItem("blubbo-update-dismissed") || ""; } catch { return ""; }
  });
  const r = state?.release;
  if (!r) return null;
  const active = working(state) || state.phase === "launched";
  if (!active && dismissed === r.version) return null;
  if (!active && !state.autoCheck) return null;
  const dismiss = () => {
    setDismissed(r.version);
    try { sessionStorage.setItem("blubbo-update-dismissed", r.version); } catch {}
  };
  return <aside className="update-banner" aria-label="软件更新">
    <button type="button" className="update-close" aria-label="稍后提醒" title="稍后提醒" onClick={dismiss} disabled={active}><X size={16} /></button>
    <strong>Blubbo {r.version} 可用</strong>
    <p className="update-muted">当前版本 {state.currentVersion}。{state.canInstall ? "安装时会重启 Blubbo，用户数据会保留。" : ""}</p>
    {r.notes && <details><summary>更新说明</summary><div className="update-notes">{r.notes}</div></details>}
    <UpdateDetails state={state} error={error} run={run} />
  </aside>;
}

export function UpdateSettings() {
  const { state, error, run, checking } = useUpdates();
  return <section className="settings-group-card update-settings">
    <h3>软件更新</h3>
    <div className="settings-group-body update-settings-body">
      {!state ? <p className="update-muted">正在读取更新设置…</p> : <>
        <div className="update-row">
          <div><strong>Blubbo {state.currentVersion}</strong>
            <p className="update-muted" role="status">{state.release ? "发现新版本 " + state.release.version : state.checkedAt && !state.error ? (state.noReleases ? "暂未找到已发布的版本" : "当前已是最新版本") : "尚未检查更新"}</p>
          </div>
          <button type="button" className="btn btn-sm" disabled={checking || working(state) || state.phase === "launched"} onClick={() => run("/check")}><RefreshCw size={14} />{checking ? "正在检查…" : "检查更新"}</button>
        </div>
        <label className="review-check"><input type="checkbox" checked={state.autoCheck} onChange={(e) => run("/settings", "PUT", { autoCheck: e.target.checked })} />自动检查更新并发送通知</label>
        <p className="update-muted">开启后，Blubbo 会在启动时及每隔 6 小时检查 GitHub 上的新版本。只有点击安装后才会下载并安装更新。</p>
        {state.release?.notes && <details><summary>更新说明</summary><div className="update-notes">{state.release.notes}</div></details>}
        <UpdateDetails state={state} error={error} run={run} />
      </>}
    </div>
  </section>;
}
