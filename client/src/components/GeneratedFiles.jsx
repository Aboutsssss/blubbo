import React, { useEffect, useState } from "react";
import { openSidePreview, canPreview } from "../previewEvents.js";
import { Download, ExternalLink, FileText, FolderOpen, FileX, X } from "lucide-react";

export function fmtFileSize(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + " MB";
  return (n / 1024 / 1024 / 1024).toFixed(1) + " GB";
}

async function getJson(url, options) {
  const res = await fetch("/api" + url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || "操作失败");
    err.status = res.status;
    throw err;
  }
  return data;
}

export function FileActions({ file, onError }) {
  const [localError, setLocalError] = useState("");
  const id = file.id || file.fileId;
  const act = async (action) => {
    setLocalError("");
    try {
      await getJson("/files/" + id + "/" + action, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    } catch (e) {
      setLocalError(e.message);
      onError?.(e.message);
      window.dispatchEvent(new Event("blubbo-files-changed"));
    }
  };
  if (file.missing) return <span className="generated-file-missing">文件已删除或移动</span>;
  return <>
    <button type="button" className="icon-btn" title="打开文件" aria-label={"打开 " + file.name} onClick={() => act("open")}><ExternalLink size={14} /></button>
    <button type="button" className="icon-btn" title="在文件夹中显示" aria-label={"显示 " + file.name + " 所在文件夹"} onClick={() => act("reveal")}><FolderOpen size={14} /></button>
    <a className="icon-btn" href={"/api/files/" + id + "/content?download=1"} title="下载" aria-label={"下载 " + file.name}><Download size={14} /></a>
    {localError && <small className="generated-file-error" role="alert">{localError}</small>}
  </>;
}

export function FilePreview({ file, onClose }) {
  const id = file.id || file.fileId;
  const [current, setCurrent] = useState(file);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [sheet, setSheet] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError("");
    setData(null);
    (async () => {
      try {
        const f = await getJson("/files/" + id);
        if (cancelled) return;
        setCurrent(f);
        if (f.missing) { setError(f.missingReason || "文件已删除或移动。"); return; }
        if (/\.(pdf|xlsx|pptx|docx)$/i.test(f.name) || !["image", "video", "audio"].includes(f.kind)) {
          if (/\.pdf$/i.test(f.name)) { setData({ text: "" }); return; }
          const t = await getJson("/files/" + id + "/text");
          if (!cancelled) setData(t);
        }
      } catch (e) {
        if (!cancelled) setError(e.message);
      }
    })();
    return () => { cancelled = true; };
  }, [id]);

  const url = "/api/files/" + id + "/content";
  const name = current.name || "";
  const sheets = data?.sheets;
  return <div className="file-lightbox" onClick={onClose}>
    <div className="file-lightbox-body generated-file-preview" role="dialog" aria-label={"预览 " + name} onClick={(e) => e.stopPropagation()}>
      <div className="ws-between"><strong>{name}</strong><button type="button" className="btn btn-sm" onClick={onClose}><X size={14} />关闭</button></div>
      <div className="generated-file-details">
        <span>{fmtFileSize(current.size)}</span>
        {(current.externalPath || current.path) && <span className="generated-file-path" title={current.externalPath || current.path}>{current.externalPath || current.path}</span>}
      </div>
      {error ? <div className="generated-file-missing" role="alert"><FileX size={18} />{error}</div> : <>
        {current.kind === "image" ? <img src={url} alt={name} /> :
          current.kind === "video" ? <video src={url} controls autoPlay /> :
          current.kind === "audio" ? <audio src={url} controls /> :
          /\.pdf$/i.test(name) ? <iframe className="generated-pdf-preview" src={url} title={name} /> :
          sheets ? <div className="generated-sheet-preview">
            <div className="generated-sheet-tabs">{sheets.map((s, i) => <button type="button" key={i} className={"btn btn-sm" + (i === sheet ? " active" : "")} aria-pressed={i === sheet} onClick={() => setSheet(i)}>{s.name}</button>)}</div>
            <div className="generated-sheet-scroll"><table><tbody>
              {(sheets[sheet]?.rows || []).map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}
            </tbody></table></div>
            {data.truncated && <small>仅显示部分内容。</small>}
          </div> :
          <pre className="file-text">{data ? (data.text || data.error || (data.unsupported ? "此文件类型暂不支持预览，可打开或下载查看。" : "（没有可提取的文本）")) : "正在加载预览…"}</pre>}
      </>}
      <div className="generated-file-preview-actions"><FileActions file={current} />{!current.missing && !error && canPreview(name) && <button type="button" className="btn btn-sm" onClick={() => {
          openSidePreview({ fileId: id, ...(current.conversationId ? { conversationId: current.conversationId } : {}) });
          onClose();
        }}>在侧边打开</button>}</div>
    </div>
  </div>;
}

function fromActivity(activity) {
  const out = new Map();
  for (const s of activity?.steps || []) {
    const files = s.result && typeof s.result === "object" ? s.result.files : null;
    if (!Array.isArray(files)) continue;
    if (!["write_file", "run_command"].includes(s.fullName || s.name) && !String(s.fullName || "").startsWith("plugin__office-")) continue;
    for (const f of files) if (f?.fileId && f.path) out.set(f.fileId, f);
  }
  return [...out.values()];
}

export default function GeneratedFiles({ message, activity }) {
  const [preview, setPreview] = useState(null);
  const initial = message ? (Array.isArray(message.generatedFiles) ? message.generatedFiles : []) : fromActivity(activity);
  const [fresh, setFresh] = useState({});
  const key = initial.map((f) => f.fileId).join(",");

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    const load = () => {
      Promise.all(key.split(",").map(async (id) => {
        try { return [id, await getJson("/files/" + id)]; }
        catch (e) { return [id, e.status === 404 ? { missing: true, missingReason: "文件已从资料库移除。" } : {}]; }
      })).then((entries) => { if (!cancelled) setFresh(Object.fromEntries(entries)); });
    };
    load();
    window.addEventListener("focus", load);
    return () => { cancelled = true; window.removeEventListener("focus", load); };
  }, [key]);

  if (!initial.length) return null;
  return <div className="generated-files" aria-label="生成的文件">
    <div className="generated-files-title">生成的文件</div>
    <div className="generated-files-list">
      {initial.map((f) => {
        const cur = { ...f, ...(fresh[f.fileId] || {}), id: f.fileId, path: f.path };
        return <div key={f.fileId} className={"generated-file-chip" + (cur.missing ? " missing" : "")} data-file-id={f.fileId}>
          <button type="button" className="generated-file-main" onClick={() => { if (!cur.missing && canPreview(cur.name)) openSidePreview({ fileId: f.fileId }); else setPreview(cur); }} title={f.path}>
            {cur.missing ? <FileX size={17} /> : <FileText size={17} />}
            <span><strong>{cur.name}</strong><small>{cur.missing ? "文件已删除或移动" : fmtFileSize(cur.size) + (f.change === "modified" ? " · 已修改" : "")}</small></span>
          </button>
          {!cur.missing && <a className="icon-btn" href={"/api/files/" + f.fileId + "/content?download=1"} title="下载" aria-label={"下载 " + cur.name}><Download size={14} /></a>}
        </div>;
      })}
    </div>
    {preview && <FilePreview file={preview} onClose={() => setPreview(null)} />}
  </div>;
}
