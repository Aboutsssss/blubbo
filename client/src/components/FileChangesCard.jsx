import React, { useEffect, useState } from "react";
import { FileDiff, RotateCcw, History, ChevronDown, ChevronRight, Check, ScanSearch } from "lucide-react";
import { openReview, reviewApi } from "../reviewEvents.js";
import { openSidePreview, canPreview } from "../previewEvents.js";
import { api } from "../api.js";

let reviewSettingsPromise = null;
function getReviewUiSettings() {
  if (!reviewSettingsPromise) reviewSettingsPromise = reviewApi("/settings").catch(() => { reviewSettingsPromise = null; return null; });
  return reviewSettingsPromise;
}
if (typeof window !== "undefined") window.addEventListener("blubbo-review-settings", (e) => { reviewSettingsPromise = Promise.resolve(e.detail); });

export function FileChangesCard({ conversationId, messageId, checkpoint, onReverted, onToast }) {
  const [expanded, setExpanded] = useState(false);
  const [diffData, setDiffData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [undone, setUndone] = useState(Boolean(checkpoint?.undoneAt));
  const [showTurnReview, setShowTurnReview] = useState(true);
  useEffect(() => {
    let alive = true;
    getReviewUiSettings().then((s) => { if (alive && s) setShowTurnReview(s.showTurnAction !== false); });
    const changed = (e) => setShowTurnReview(e.detail?.showTurnAction !== false);
    window.addEventListener("blubbo-review-settings", changed);
    return () => { alive = false; window.removeEventListener("blubbo-review-settings", changed); };
  }, []);
  const startReview = () => openReview({ conversationId, scope: { type: "checkpoint", checkpointId: checkpoint.id } });

  const count = checkpoint?.fileCount ?? checkpoint?.count ?? checkpoint?.files?.length ?? 0;
  if (!checkpoint || !count) return null;

  async function toggleDiff() {
    const next = !expanded;
    setExpanded(next);
    if (next && !diffData) {
      setLoading(true);
      try {
        const res = await api.getCheckpointDiff(conversationId, checkpoint.id);
        setDiffData(res);
      } catch (err) {
        onToast?.("加载改动详情失败：" + err.message, "error");
      } finally {
        setLoading(false);
      }
    }
  }

  async function handleUndo() {
    if (busy) return;
    if (!window.confirm("确定要撤销这次文件改动吗？修改过的文件将恢复为改动前的版本，新建的文件将被删除。")) return;
    setBusy(true);
    try {
      const res = await api.undoCheckpoint(conversationId, checkpoint.id);
      setUndone(true);
      onToast?.("已撤销 " + (res.restored?.length || 0) + " 个文件的改动", "success");
      onReverted?.();
    } catch (err) {
      onToast?.("撤销失败：" + err.message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleRewind() {
    if (busy) return;
    if (!window.confirm("确定要恢复到这条消息之前吗？将按时间倒序撤销这条消息及之后的所有文件改动，并截断后续对话消息。")) return;
    setBusy(true);
    try {
      const res = await api.rewindConversation(conversationId, messageId);
      onToast?.("已恢复到该消息之前（撤销 " + (res.undoneCheckpoints?.length || 0) + " 次改动）", "success");
      onReverted?.();
    } catch (err) {
      onToast?.("恢复失败：" + err.message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="file-changes-card" data-testid="file-changes-card">
      <div className="file-changes-head">
        <button type="button" className="file-changes-toggle" onClick={toggleDiff}>
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <FileDiff size={14} />
          <span>改动了 {count} 个文件</span>
          {undone && <span className="file-changes-undone"><Check size={12} /> 已撤销</span>}
        </button>
        <div className="file-changes-actions">
          {!undone && showTurnReview && (
            <button type="button" className="btn-xs" disabled={busy} onClick={startReview}>
              <ScanSearch size={12} /> 审查
            </button>
          )}
          {!undone && (
            <button type="button" className="btn-xs" disabled={busy} onClick={handleUndo}>
              <RotateCcw size={12} /> 撤销这次改动
            </button>
          )}
          <button type="button" className="btn-xs" disabled={busy} onClick={handleRewind}>
            <History size={12} /> 恢复到这条消息之前
          </button>
        </div>
      </div>

      {expanded && (
        <div className="file-changes-body">
          {!undone && <div className="file-changes-review"><button type="button" className="btn-xs" onClick={startReview}><ScanSearch size={12} />审查这些改动</button></div>}
          {loading && <div className="file-changes-loading">正在计算 Diff…</div>}
          {!loading && diffData && (
            <div className="file-changes-list">
              {(diffData.files || diffData.diffs || []).map((d, i) => { const ct = d.change || d.changeType; const lines = d.diff?.lines || []; return (
                <div key={i} className="file-diff-item">
                  <div className="file-diff-head">
                    <span className={"file-diff-badge " + ct}>
                      {ct === "created" ? "新建" : ct === "deleted" ? "删除" : "修改"}
                    </span>
                    <span className="file-diff-path">{d.relPath || d.path}</span>
                    {d.summary && <span className="file-diff-summary">{d.summary}</span>}
                    {ct !== "deleted" && canPreview(d.relPath || d.path) && (d.relPath || !/^([/\\]|[a-z]:)/i.test(d.path || "")) && <button type="button" className="btn-xs" onClick={() => openSidePreview({ conversationId, path: d.relPath || d.path })}>预览</button>}
                    {d.diff && (
                      <span className="file-diff-stats">
                        <span className="diff-add">+{d.diff.added}</span>
                        <span className="diff-del">-{d.diff.removed}</span>
                      </span>
                    )}
                  </div>
                  {lines.length > 0 && (
                    <pre className="file-diff-code">
                      {lines.map((line, li) => (
                        <div key={li} className={"diff-line " + (line.type || "ctx")}>
                          {(line.type === "add" ? "+" : line.type === "del" ? "-" : " ") + (line.text ?? "")}
                        </div>
                      ))}
                    </pre>
                  )}
                </div>
              ); })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
