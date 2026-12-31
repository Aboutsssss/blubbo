import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Folder, HardDrive } from "lucide-react";

async function load(dir = "") {
  const res = await fetch("/api/fs/dirs" + (dir ? "?path=" + encodeURIComponent(dir) : ""));
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "无法读取文件夹");
  return data;
}

export default function ImportFolderPicker({ initialPath, onSelect, onClose }) {
  const [browser, setBrowser] = useState(null);
  const [error, setError] = useState("");

  const browse = async (dir) => {
    try { setBrowser(await load(dir)); setError(""); }
    catch (err) { setError(err.message); }
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        let data;
        if (initialPath?.trim()) {
          try { data = await load(initialPath.trim()); } catch {}
        }
        if (!data) data = await load();
        if (alive) setBrowser(data);
      } catch (err) {
        if (alive) setError(err.message);
      }
    })();
    return () => { alive = false; };
  }, [initialPath]);

  return createPortal(
    <div className="file-lightbox" onClick={onClose}>
      <div className="file-lightbox-body folder-picker import-folder-picker" role="dialog" aria-label="选择要导入的文件夹" onClick={(e) => e.stopPropagation()}>
        <div className="ws-between"><strong>选择要导入的文件夹</strong><button type="button" className="btn btn-sm" onClick={onClose}>关闭</button></div>
        <div className="folder-path">{browser ? (browser.isRoot ? "此电脑" : browser.path) : "正在读取…"}</div>
        <div className="project-browser-nav">
          {browser?.parent && <button type="button" className="btn btn-sm" onClick={() => browse(browser.parent)}>上一级</button>}
          {browser?.platform === "win32" && <button type="button" className="btn btn-sm" onClick={() => browse("__windows_drives__")}><HardDrive size={14} />此电脑</button>}
        </div>
        <div className="folder-list">
          {(browser?.dirs || []).map((d) => <button type="button" key={d.path} onClick={() => browse(d.path)}>
            {browser.isRoot ? <HardDrive size={14} /> : <Folder size={14} />}{browser.isRoot ? d.path : d.name}
          </button>)}
          {browser && !(browser.dirs || []).length && <div className="ws-muted">没有子文件夹</div>}
        </div>
        {error && <div className="project-error" role="alert">{error}</div>}
        <button type="button" className="btn btn-primary" disabled={!browser || browser.isRoot || !browser.path}
          onClick={() => onSelect(browser.path)}>使用此文件夹</button>
      </div>
    </div>, document.body
  );
}
