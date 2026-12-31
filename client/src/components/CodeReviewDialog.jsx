import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bot, Check, Download, Folder, FileText, LoaderCircle, ScanSearch, Settings, Undo2, X } from "lucide-react";
import { reviewApi } from "../reviewEvents.js";
import CodeReviewSettings from "./CodeReviewSettings.jsx";

const SCOPES = [
  ["uncommitted", "未提交的改动"],
  ["commit", "某次提交"],
  ["branches", "两个分支对比"],
  ["files", "指定文件或文件夹"],
  ["conversation", "本次对话的改动"]
];
const SEVERITIES = [["critical", "严重"], ["suggestion", "建议"], ["detail", "细节"]];
const CATEGORIES = { security: "安全", bugs: "缺陷", performance: "性能", style: "风格" };
const STATES = { applied: "已应用", ignored: "已忽略", delegated: "已交给 Bot 修复", reverted: "已撤销" };

export default function CodeReviewHost() {
  const [request, setRequest] = useState(null);
  useEffect(() => {
    const open = (e) => setRequest((cur) => cur?.running ? cur : { ...e.detail, key: Math.random() });
    window.addEventListener("blubbo-open-review", open);
    return () => window.removeEventListener("blubbo-open-review", open);
  }, []);
  if (!request) return null;
  return createPortal(<CodeReviewDialog key={request.key} request={request} onClose={() => setRequest(null)} />, document.body);
}

function CodeReviewDialog({ request, onClose }) {
  const initial = request.scope || {};
  const [ctx, setCtx] = useState(null);
  const [type, setType] = useState(initial.type || "uncommitted");
  const [commit, setCommit] = useState(initial.commit || "");
  const [base, setBase] = useState("");
  const [head, setHead] = useState("");
  const [paths, setPaths] = useState((initial.paths || []).join("\n"));
  const [filter, setFilter] = useState("");
  const [reviewer, setReviewer] = useState("model");
  const [instructions, setInstructions] = useState(request.instructions || "");
  const [useTemplate, setUseTemplate] = useState(true);
  const [review, setReview] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const runId = useRef("");
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const q = new URLSearchParams();
    for (const k of ["conversationId", "projectId", "botId", "modelId"]) if (request[k]) q.set(k, request[k]);
    reviewApi("/context?" + q.toString()).then((c) => {
      if (!alive.current) return;
      setCtx(c);
      setCommit((v) => v || c.commits[0]?.sha || "");
      setBase(c.branches.includes("main") ? "main" : c.branches.includes("master") ? "master" : c.branches[0] || "");
      setHead(c.currentBranch || c.branches[1] || c.branches[0] || "");
      setUseTemplate(c.settings.enabled);
      setPaths((v) => {
        if (!v && request.commandArg) {
          const arg = request.commandArg;
          if (c.paths.some((p) => p.path === arg.replace(/\/+$/, ""))) { setType("files"); setInstructions(""); return arg; }
        }
        return v;
      });
    }).catch((e) => { if (alive.current) setError(e.message); });
    return () => { alive.current = false; };
  }, []);

  function cancel() {
    if (runId.current) reviewApi("/cancel", "POST", { requestId: runId.current }).catch(() => {});
  }
  function close() {
    if (busy === "action") return;
    if (busy === "run") cancel();
    onClose();
  }
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const key = (e) => {
      if (e.key === "Escape") {
        const backdrops = document.querySelectorAll(".code-review-backdrop");
        if (!backdrops.length) return;
        e.preventDefault(); e.stopImmediatePropagation();
        closeRef.current();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  function scope() {
    if (type === "commit") return { type, commit };
    if (type === "branches") return { type, base, head };
    if (type === "files") return { type, paths: paths.split(/\r?\n/).map((p) => p.trim()).filter(Boolean) };
    if (type === "checkpoint") return { type, checkpointId: initial.checkpointId };
    if (type === "uncommitted" && request.conversationId) return { type, conversationOnly: true };
    return { type };
  }

  async function run() {
    if (!ctx || busy) return;
    const id = "review-" + Date.now() + "-" + Math.random().toString(36).slice(2);
    runId.current = id;
    setBusy("run"); setError("");
    try {
      const result = await reviewApi("/run", "POST", {
        conversationId: ctx.conversationId || undefined,
        projectId: !ctx.conversationId && ctx.projectId ? ctx.projectId : undefined,
        botId: request.botId || undefined,
        modelId: ctx.model?.id || undefined,
        scope: scope(), reviewer, instructions, useTemplate, requestId: id
      });
      if (alive.current) setReview(result);
      window.dispatchEvent(new Event("blubbo-review-changed"));
    } catch (e) {
      if (alive.current) setError(e.message);
    } finally {
      runId.current = "";
      if (alive.current) setBusy("");
    }
  }

  async function act(fn) {
    if (busy) return;
    setBusy("action"); setError("");
    try { await fn(); }
    catch (e) { if (alive.current) setError(e.message); }
    finally { if (alive.current) setBusy(""); }
  }
  function apply(finding) {
    return act(async () => {
      const r = await reviewApi("/" + review.id + "/apply", "POST", finding ? { findingIds: [finding.id] } : { all: true });
      setReview(r.review);
      if (r.errors?.length) setError(r.errors.map((e) => e.error).join("；"));
      window.dispatchEvent(new CustomEvent("blubbo-review-changed", { detail: { conversationId: review.conversationId } }));
    });
  }
  function setStatus(f, status) {
    return act(async () => setReview(await reviewApi("/" + review.id + "/status", "POST", { findingId: f.id, status })));
  }
  function undo(cp) {
    return act(async () => {
      const r = await reviewApi("/" + review.id + "/undo", "POST", { checkpointId: cp.id });
      setReview(r.review);
      window.dispatchEvent(new CustomEvent("blubbo-review-changed", { detail: { conversationId: review.conversationId } }));
    });
  }
  function delegate(f) {
    return act(async () => {
      const lines = [
        "请修复代码审查中发现的问题。",
        "工作目录：" + review.root,
        "文件：" + f.file + ":" + f.line,
        "问题：" + f.title,
        "说明：" + f.explanation
      ];
      const fence = String.fromCharCode(96).repeat(3);
      if (f.original) lines.push("原内容：", fence, f.original, fence);
      if (f.original || f.replacement) lines.push("建议修改为：", fence, f.replacement, fence);
      const content = lines.join("\n");
      const detail = { conversationId: review.conversationId, content, promise: null };
      window.dispatchEvent(new CustomEvent("blubbo-review-fix", { detail }));
      if (!detail.promise) throw new Error("无法将问题发送给 Bot");
      await detail.promise;
      const updated = await reviewApi("/" + review.id + "/status", "POST", { findingId: f.id, status: "delegated" });
      if (alive.current) { setReview(updated); onClose(); }
    });
  }
  function exportMarkdown() {
    return act(async () => {
      const res = await fetch("/api/code-review/" + encodeURIComponent(review.id) + "/export");
      if (!res.ok) throw new Error("导出失败");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url; a.download = "blubbo-review-" + review.id + ".md";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  const selected = paths.split(/\r?\n/).map((p) => p.trim()).filter(Boolean);
  function togglePath(p) {
    setPaths((selected.includes(p) ? selected.filter((x) => x !== p) : [...selected, p]).join("\n"));
  }
  const applicable = review ? review.findings.filter((f) => f.status === "open" && f.applicable).length : 0;
  const invalid = !ctx || !ctx.root ||
    (type === "files" && !selected.length) ||
    (type === "commit" && (!ctx.isGit || !commit)) ||
    (type === "branches" && (!ctx.isGit || !base || !head));
  const scopes = type === "checkpoint" || initial.type === "checkpoint" ? [...SCOPES, ["checkpoint", "本次回复的改动"]] : SCOPES;

  return <div className="code-review-backdrop" onClick={(e) => { if (e.target === e.currentTarget && busy !== "run") close(); }}>
    <div className="code-review-dialog" role="dialog" aria-modal="true" aria-labelledby="code-review-title" tabIndex={-1}>
      <header className="code-review-head">
        <div><h2 id="code-review-title"><ScanSearch size={20} />代码审查</h2>
          {ctx && <div className="review-muted review-path" title={ctx.root}>{ctx.projectName || "未选择项目"}{ctx.root ? " · " + ctx.root : ""}</div>}
        </div>
        <div className="review-actions">
          <button type="button" className="icon-btn" aria-label="审查设置" title="审查设置" disabled={Boolean(busy)} onClick={() => setShowSettings((v) => !v)}><Settings size={17} /></button>
          <button type="button" className="icon-btn" aria-label="关闭代码审查" data-review-close="" disabled={busy === "action"} onClick={close}><X size={18} /></button>
        </div>
      </header>
      <div className="code-review-content">
        {error && <div className="review-error" role="alert">{error}</div>}
        {showSettings ? <CodeReviewSettings onSaved={(v) => { setUseTemplate(v.enabled); setCtx((c) => c ? { ...c, settings: v } : c); }} /> :
        !review ? <>
          {!ctx && !error && <p>正在加载项目…</p>}
          {ctx && <fieldset className="review-setup" disabled={Boolean(busy)}>
            {!ctx.root && <div className="review-error">请先为当前对话选择一个项目或工作区文件夹。</div>}
            <div className="review-field"><span>审查范围</span>
              <div className="review-scopes">
                {scopes.map(([id, label]) => <label key={id} className={"review-scope" + (type === id ? " active" : "")}>
                  <input type="radio" name="review-scope" value={id} checked={type === id}
                    disabled={((id === "commit" || id === "branches") && !ctx.isGit) || (id === "conversation" && !ctx.conversationId)}
                    onChange={() => setType(id)} />{label}
                </label>)}
              </div>
            </div>
            {type === "uncommitted" && <p className="review-muted">{ctx.isGit ? "比较当前工作区与 HEAD，包括尚未提交和新创建的文件。" : "当前目录没有使用 Git，将根据 Blubbo 保存的文件历史进行审查。"}</p>}
            {type === "commit" && <label className="review-field">提交
              <input list="review-commits" aria-label="提交" value={commit} onChange={(e) => setCommit(e.target.value)} placeholder="选择或输入提交 SHA" />
              <datalist id="review-commits">{ctx.commits.map((c) => <option key={c.sha} value={c.sha}>{c.subject}</option>)}</datalist>
              <select aria-label="选择提交" value={ctx.commits.some((c) => c.sha === commit) ? commit : ""} onChange={(e) => setCommit(e.target.value)}>
                <option value="" disabled>从最近的提交中选择</option>
                {ctx.commits.map((c) => <option key={c.sha} value={c.sha}>{c.sha.slice(0, 8)} · {c.subject}</option>)}
              </select>
            </label>}
            {type === "branches" && <div className="review-grid">
              <label className="review-field">基准分支<select aria-label="基准分支" value={base} onChange={(e) => setBase(e.target.value)}>{ctx.branches.map((b) => <option key={b}>{b}</option>)}</select></label>
              <label className="review-field">对比分支<select aria-label="对比分支" value={head} onChange={(e) => setHead(e.target.value)}>{ctx.branches.map((b) => <option key={b}>{b}</option>)}</select></label>
            </div>}
            {type === "files" && <div className="review-field">
              <label htmlFor="review-paths">文件或文件夹（每行一个相对路径，输入 . 审查整个项目）</label>
              <textarea id="review-paths" rows={3} value={paths} onChange={(e) => setPaths(e.target.value)} placeholder={"src/\nREADME.md"} />
              {ctx.paths.length > 0 && <details className="review-picker" open={ctx.paths.length <= 15}>
                <summary>从项目中选择（已选 {selected.length} 项）</summary>
                <input aria-label="筛选文件" placeholder="筛选文件或文件夹" value={filter} onChange={(e) => setFilter(e.target.value)} />
                <div className="review-file-list">{ctx.paths.filter((p) => p.path.toLowerCase().includes(filter.toLowerCase())).map((p) =>
                  <label key={p.path} className="review-check"><input type="checkbox" checked={selected.includes(p.path)} onChange={() => togglePath(p.path)} />
                    {p.directory ? <Folder size={14} /> : <FileText size={14} />}<span>{p.path}</span></label>)}</div>
              </details>}
            </div>}
            <label className="review-field">审查者
              <select aria-label="审查者" value={reviewer} onChange={(e) => setReviewer(e.target.value)}>
                <option value="model">当前 Bot 模型{ctx.model ? " · " + ctx.model.name : "（未配置）"}</option>
                <option value="codex" disabled={!ctx.agents.codex.enabled || !ctx.agents.codex.installed}>OpenAI Codex CLI{!ctx.agents.codex.installed ? "（未安装）" : !ctx.agents.codex.enabled ? "（未启用）" : ctx.agents.codex.reviewCommand ? " · codex review" : " · 只读 exec"}</option>
                <option value="pi" disabled={!ctx.agents.pi.enabled || !ctx.agents.pi.installed}>Pi CLI{!ctx.agents.pi.installed ? "（未安装）" : !ctx.agents.pi.enabled ? "（未启用）" : ""}</option>
              </select>
            </label>
            <label className="review-field">补充要求（可选）<textarea aria-label="补充要求" rows={2} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="例如：重点检查权限和输入验证" /></label>
            <label className="review-check"><input type="checkbox" checked={useTemplate} onChange={(e) => setUseTemplate(e.target.checked)} />使用设置中的审查模板
              <span className="review-muted">{useTemplate ? "（" + Object.entries(ctx.settings.checks).filter(([, v]) => v).map(([k]) => CATEGORIES[k]).join("、") + "）" : ""}</span>
            </label>
            {ctx.history.length > 0 && <label className="review-field">之前的审查
              <select aria-label="之前的审查" defaultValue="" onChange={(e) => { if (e.target.value) act(async () => setReview(await reviewApi("/" + e.target.value))); }}>
                <option value="">选择一条审查记录</option>
                {ctx.history.map((h) => <option key={h.id} value={h.id}>{new Date(h.createdAt).toLocaleString()} · {h.scopeLabel} · {h.summary.slice(0, 60)}</option>)}
              </select>
            </label>}
          </fieldset>}
        </> : <div className="review-card">
          <section className="review-summary">
            <div className="review-summary-head"><h3>审查总结</h3><span className="review-muted">{review.scopeLabel} · {review.reviewerName}</span></div>
            <p>{review.summary}</p>
            <div className="review-counts">{SEVERITIES.map(([id, label]) => <span key={id} className={"review-severity " + id}>{label} {review.findings.filter((f) => f.severity === id).length}</span>)}</div>
            {(review.warnings || []).map((w, i) => <p key={i} className="review-warning">{w}</p>)}
          </section>
          {!review.findings.length && <div className="review-empty"><Check size={18} />未发现需要修改的问题。</div>}
          {SEVERITIES.map(([id, label]) => {
            const list = review.findings.filter((f) => f.severity === id);
            if (!list.length) return null;
            return <section key={id} className="review-group" aria-label={label}>
              <h3><span className={"review-severity " + id}>{label}</span> {list.length} 个问题</h3>
              {list.map((f) => <article key={f.id} className={"review-finding " + f.status} data-testid="review-finding">
                <div className="review-finding-head"><h4>{f.title}</h4>
                  {f.category && <span className="review-muted">{CATEGORIES[f.category]}</span>}
                  {f.status !== "open" && <span className="review-state">{STATES[f.status] || f.status}</span>}
                </div>
                <code className="review-location">{f.file || "未指定文件"}:{f.line}</code>
                <p>{f.explanation}</p>
                {f.patch && <div className="review-patch"><div className="review-muted">建议修改</div>
                  <pre>{f.patch.split("\n").map((l, i) => <div key={i} className={l.startsWith("+") ? "add" : l.startsWith("-") ? "del" : ""}>{l || " "}</div>)}</pre>
                </div>}
                <div className="review-actions">
                  {f.status === "applied" ? <button type="button" className="btn btn-sm" disabled={Boolean(busy)} onClick={() => undo((review.checkpoints || []).find((c) => c.id === f.checkpointId) || { id: f.checkpointId })}><Undo2 size={14} />撤销修改</button> :
                  f.status === "ignored" ? <button type="button" className="btn btn-sm" disabled={Boolean(busy)} onClick={() => setStatus(f, "open")}>恢复</button> :
                  <>
                    {f.status !== "reverted" && <button type="button" className="btn btn-sm btn-primary" disabled={Boolean(busy) || !f.applicable}
                      title={f.applicable ? "应用此修改，之后可撤销" : "无法直接应用：文件已变化、内容不匹配或不支持自动修改"} onClick={() => apply(f)}><Check size={14} />应用修改</button>}
                    {f.status !== "reverted" && <button type="button" className="btn btn-sm" disabled={Boolean(busy)} onClick={() => setStatus(f, "ignored")}>忽略</button>}
                    <button type="button" className="btn btn-sm" disabled={Boolean(busy)} onClick={() => delegate(f)}><Bot size={14} />让 Bot 修复</button>
                  </>}
                </div>
              </article>)}
            </section>;
          })}
          {(review.checkpoints || []).some((c) => !c.undone) && <section className="review-history">
            <h3>已应用的修改</h3>
            {review.checkpoints.filter((c) => !c.undone).map((c, i) => <div key={c.id} className="review-actions">
              <span className="review-muted">第 {i + 1} 批：已修改 {c.files?.length || c.fileCount || 1} 个文件</span>
              <button type="button" className="btn btn-sm" disabled={Boolean(busy)} onClick={() => undo(c)}><Undo2 size={14} />撤销这批修改</button>
            </div>)}
          </section>}
        </div>}
      </div>
      <footer className="code-review-foot">
        {showSettings ? <button type="button" className="btn" onClick={() => setShowSettings(false)}>返回审查</button> :
        review ? <>
          <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => { setReview(null); setError(""); }}>新建审查</button>
          <button type="button" className="btn" disabled={Boolean(busy)} onClick={exportMarkdown}><Download size={15} />导出 Markdown</button>
          <span className="review-spacer" />
          <button type="button" className="btn btn-primary" disabled={Boolean(busy) || applicable === 0} onClick={() => apply(null)}><Check size={15} />全部应用{applicable ? "（" + applicable + "）" : ""}</button>
        </> : <>
          <span className="review-muted review-spacer">{busy === "run" && <><LoaderCircle size={15} className="review-spin" /> 正在审查，请稍候…</>}</span>
          {busy === "run" ? <button type="button" className="btn" onClick={cancel}>取消审查</button> :
            <button type="button" className="btn" onClick={close}>关闭</button>}
          <button type="button" className="btn btn-primary" disabled={Boolean(busy) || invalid} onClick={run}><ScanSearch size={15} />开始审查</button>
        </>}
      </footer>
    </div>
  </div>;
}
