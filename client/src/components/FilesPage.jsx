import { openReview } from "../reviewEvents.js";
import { openSidePreview, canPreview } from "../previewEvents.js";

import React, { useEffect, useRef, useState } from "react";
import { FileActions, FilePreview } from "./GeneratedFiles.jsx";
import { Download, FileText, Image as ImageIcon, Film, Trash2, Upload, Search } from "lucide-react";

const KINDS = [
  ["all", "全部"],
  ["image", "图片"],
  ["video", "视频"],
  ["document", "文档"],
  ["audio", "音频"],
  ["other", "其他"]
];

function fmtSize(n) {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / 1024 / 1024).toFixed(1) + " MB";
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

export default function FilesPage({ onToast }) {
  const [files, setFiles] = useState([]);
  const [kind, setKind] = useState("all");
  const [q, setQ] = useState("");
  const [preview, setPreview] = useState(null);
  const [textPreview, setTextPreview] = useState("");
  const inputRef = useRef(null);

  const load = async () => {
    const params = new URLSearchParams();
    if (kind !== "all") params.set("kind", kind);
    if (q.trim()) params.set("q", q.trim());
    const res = await fetch("/api/files?" + params.toString());
    setFiles(await res.json());
  };

  useEffect(() => { load().catch(() => {}); }, [kind, q]);

  const upload = async (list) => {
    for (const file of Array.from(list || [])) {
      const dataUrl = await readAsDataUrl(file);
      const res = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: file.name, mimeType: file.type, dataUrl })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        onToast?.(err.error || "上传失败");
      }
    }
    await load();
    onToast?.("已上传到文件库");
  };

  const openPreview = async (f) => {
    setPreview(f);
    setTextPreview("");
    if (f.kind === "document") {
      const res = await fetch("/api/files/" + f.id + "/text");
      const data = await res.json();
      setTextPreview(data.text || data.error || (data.unsupported ? "此文件类型暂不支持文本预览，可下载查看。" : "（没有可提取的文本）"));
    }
  };

  return (
    <div className="main-area">
      <div className="ws-scroll">
        <div className="ws-inner files-page">
          <div className="panel-header">
            <div>
              <h2>文件</h2>
              <p>聊天中上传的图片和文档，以及生成的图片和视频，都会保存在这里。</p>
            </div>
            <button type="button" className="btn" onClick={() => openReview({ useCurrent: true, scope: { type: "files" } })}>审查项目文件</button>
            <button className="btn btn-primary" onClick={() => inputRef.current?.click()}><Upload size={15}/>上传文件</button>
            <input ref={inputRef} type="file" multiple hidden onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
          </div>
          <div className="files-toolbar">
            <div className="files-filters">
              {KINDS.map(([id, label]) => (
                <button key={id} className={"files-filter " + (kind === id ? "active" : "")} onClick={() => setKind(id)}>{label}</button>
              ))}
            </div>
            <label className="bot-search files-search"><Search size={14}/><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索文件名" aria-label="搜索文件" /></label>
          </div>
          {files.length === 0 ? <div className="card ws-muted">暂无文件</div> : (
            <div className="files-grid">
              {files.map((f) => (
                <div key={f.id} className="file-card">
                  <button className="file-thumb" onClick={() => openPreview(f)} title="预览">
                    {f.missing ? <FileText size={28}/> : f.kind === "image" ? <img src={"/api/files/" + f.id + "/content"} alt={f.name} />
                      : f.kind === "video" ? <video src={"/api/files/" + f.id + "/content"} muted preload="metadata" />
                      : f.kind === "document" || f.externalPath ? <FileText size={28}/> : <ImageIcon size={28}/>}
                  </button>
                  <div className="file-meta">
                    <strong title={f.name}>{f.name}</strong>
                    <span>{f.source === "generated" ? "生成" : "上传"} · {fmtSize(f.size)} · {new Date(f.createdAt).toLocaleString("zh-CN")}</span>
                    {f.externalPath && <small className="generated-file-path" title={f.externalPath}>{f.externalPath}</small>}
                  </div>
                  <div className="file-actions">
                    {!f.missing && canPreview(f.name) && <button type="button" className="icon-btn" title="侧边预览" aria-label={"侧边预览 " + f.name} onClick={() => openSidePreview({ fileId: f.id })}><FileText size={14}/></button>}
                    {f.externalPath ? <FileActions file={f} /> : <a className="icon-btn" href={"/api/files/" + f.id + "/content?download=1"} title="下载" aria-label="下载"><Download size={14}/></a>}
                    <button className="icon-btn danger" title="删除" aria-label="删除" onClick={async () => {
                      if (!window.confirm(f.externalPath ? "从资料库移除「" + f.name + "」吗？原文件会保留。" : "确定删除「" + f.name + "」吗？")) return;
                      await fetch("/api/files/" + f.id, { method: "DELETE" });
                      if (preview?.id === f.id) setPreview(null);
                      await load();
                    }}><Trash2 size={14}/></button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {preview?.externalPath && <FilePreview file={preview} onClose={() => setPreview(null)} />}
      {preview && !preview.externalPath && (
        <div className="file-lightbox" onClick={() => setPreview(null)}>
          <div className="file-lightbox-body" onClick={(e) => e.stopPropagation()}>
            <div className="ws-between"><strong>{preview.name}</strong><button className="btn btn-sm" onClick={() => setPreview(null)}>关闭</button></div>
            {preview.kind === "image" && <img src={"/api/files/" + preview.id + "/content"} alt={preview.name} />}
            {preview.kind === "video" && <video src={"/api/files/" + preview.id + "/content"} controls autoPlay />}
            {preview.kind === "audio" && <audio src={"/api/files/" + preview.id + "/content"} controls />}
            {preview.kind !== "image" && preview.kind !== "video" && preview.kind !== "audio" && <pre className="file-text">{textPreview}</pre>}
            <a className="btn" href={"/api/files/" + preview.id + "/content?download=1"}><Download size={14}/>下载</a>
          </div>
        </div>
      )}
    </div>
  );
}
