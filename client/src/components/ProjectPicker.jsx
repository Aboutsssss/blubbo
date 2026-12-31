import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import FloatingLayer from "./FloatingLayer.jsx";
import { openReview } from "../reviewEvents.js";
import { openSidePreview } from "../previewEvents.js";
import { Eye } from "lucide-react";
import { Check, ChevronRight, Folder, FolderOpen, HardDrive, Pencil, Plus, ScanSearch, Search, Settings, Trash2, X } from "lucide-react";

async function request(url, method = "GET", body) {
  const res = await fetch("/api" + url, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "操作失败"), { code: data.code });
  return data;
}

export default function ProjectPicker({ projects = [], currentProjectId, bots = [], disabled = false, onSelect, onProjectsChanged, placement = "top-start" }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState("list");
  const [query, setQuery] = useState("");
  const [form, setForm] = useState(null);
  const [browser, setBrowser] = useState(null);
  const [error, setError] = useState("");
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [platform, setPlatform] = useState("");
  const ref = useRef(null);
  const modalRef = useRef(null);
  const popRef = useRef(null);
  const current = projects.find((p) => p.id === currentProjectId);

  useEffect(() => {
    if (!open) return;
    const close = (e) => {
      if (ref.current?.contains(e.target) || popRef.current?.contains(e.target) || modalRef.current?.contains(e.target)) return;
      if (mode === "list" || mode === "manage") setOpen(false);
    };
    const esc = (e) => {
      if (e.key !== "Escape") return;
      if (browser) setBrowser(null);
      else setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open, mode, browser]);

  const run = async (fn) => {
    setError("");
    try { return await fn(); }
    catch (e) {
      setError(e.message);
      if (e.code === "FOLDER_MISSING") setMissing(true);
      return null;
    }
  };

  const toggle = () => {
    if (open) { setOpen(false); return; }
    setOpen(true); setMode("list"); setQuery(""); setError(""); setMissing(false);
    run(async () => {
      const list = await request("/projects");
      await onProjectsChanged?.(list);
      const info = await request("/fs/info");
      setPlatform(info.platform);
    });
  };

  const select = async (id) => {
    setBusy(true);
    await run(async () => {
      await onSelect(id);
      setOpen(false);
    });
    setBusy(false);
  };

  const edit = (p = null) => {
    setError(""); setMissing(false);
    setForm({
      id: p?.id || "",
      name: p?.name || "",
      folderPath: p?.folderPath || "",
      description: p?.description || "",
      defaultBotId: p?.defaultBotId || "",
      createFolder: false
    });
    setMode("form");
  };

  const browse = (dir = "") => run(async () => {
    const data = await request("/fs/dirs" + (dir ? "?path=" + encodeURIComponent(dir) : ""));
    setBrowser(data);
  });

  const openBrowser = async () => {
    setError("");
    if (form?.folderPath.trim()) {
      try {
        setBrowser(await request("/fs/dirs?path=" + encodeURIComponent(form.folderPath.trim())));
        return;
      } catch {}
    }
    browse();
  };

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    await run(async () => {
      const { id, ...body } = form;
      const saved = await request(id ? "/projects/" + id : "/projects", id ? "PUT" : "POST", body);
      const list = await request("/projects");
      await onProjectsChanged?.(list);
      if (!id) {
        await onSelect(saved.id);
        setOpen(false);
      } else {
        setForm(null);
        setMode("manage");
      }
    });
    setBusy(false);
  };

  const remove = async (p) => {
    if (!window.confirm("确定删除项目「" + p.name + "」？\n磁盘上的文件夹和文件不会被删除。相关对话将不再使用此项目。")) return;
    setBusy(true);
    await run(async () => {
      await request("/projects/" + p.id, "DELETE");
      await onProjectsChanged?.(await request("/projects"));
    });
    setBusy(false);
  };

  const q = query.trim().toLowerCase();
  const filtered = projects.filter((p) => !q || [p.name, p.folderPath, p.description].some((v) => String(v || "").toLowerCase().includes(q)));

  return <>
    <div className="composer-pop-wrap project-picker" ref={ref}>
      <button type="button" className={"project-pill" + (open ? " open" : "")}
        title={current ? current.name + " — " + current.folderPath : "选择项目"}
        aria-label="选择项目" aria-expanded={open} disabled={disabled || busy} onClick={toggle}>
        <Folder size={15} /><span>{current?.name || "项目"}</span><ChevronRight size={14} />
      </button>
      {open && <FloatingLayer anchorRef={ref} open={open} placement={placement} layerRef={popRef} className="project-popover" role="dialog" ariaLabel="项目管理菜单">
        {mode !== "form" ? <>
          <div className="project-popover-head">
            <strong>{mode === "manage" ? "管理项目" : "选择项目"}</strong>
            {mode === "manage" && <button type="button" className="btn btn-sm" onClick={() => { setMode("list"); setError(""); }}>返回</button>}
          </div>
          <label className="project-search"><Search size={14} />
            <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索项目名称或路径" aria-label="搜索项目" />
          </label>
          <div className="project-list">
            {filtered.map((p) => <div key={p.id} className={"project-row" + (p.id === currentProjectId ? " current" : "")}>
              <button type="button" className="project-select" disabled={busy} onClick={() => mode === "manage" ? edit(p) : select(p.id)} title={p.description || p.folderPath}>
                <Folder size={17} />
                <span className="project-text"><strong>{p.name}</strong><small>{p.folderPath}</small></span>
                {p.id === currentProjectId && <Check size={15} />}
              </button>
              {mode === "manage" && <div className="project-row-actions">
                <button type="button" className="icon-btn" aria-label={"编辑项目 " + p.name} title="编辑" disabled={busy} onClick={() => edit(p)}><Pencil size={14} /></button>
                <button type="button" className="icon-btn project-delete" aria-label={"删除项目 " + p.name} title="删除项目（保留文件夹）" disabled={busy} onClick={() => remove(p)}><Trash2 size={14} /></button>
              </div>}
            </div>)}
            {!filtered.length && <div className="project-empty">{q ? "没有找到匹配的项目" : "还没有项目，创建一个项目并选择存放文件夹。"}</div>}
          </div>
          <div className="project-footer">
            {current && current.folderPath && <button type="button" disabled={busy} onClick={() => { setOpen(false); openSidePreview({ projectId: current.id }); }}><Eye size={15} />预览项目文件</button>}
            {current && current.folderPath && <button type="button" disabled={busy} onClick={() => { setOpen(false); openReview({ projectId: current.id }); }}><ScanSearch size={15} />审查当前项目</button>}
            <button type="button" onClick={() => edit()} disabled={busy}><Plus size={15} />新建项目</button>
            <button type="button" onClick={() => select(null)} disabled={busy}><X size={15} />不使用项目{!current && <Check size={14} style={{ marginLeft: "auto" }} />}</button>
            {mode !== "manage" && <button type="button" onClick={() => { setMode("manage"); setError(""); }}><Settings size={15} />管理项目</button>}
          </div>
          {error && <div className="project-error" role="alert">{error}</div>}
        </> :
        <form className="project-form" onSubmit={save}>
          <div className="project-popover-head"><strong>{form.id ? "编辑项目" : "新建项目"}</strong>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => { setMode(form.id ? "manage" : "list"); setError(""); }}>取消</button>
          </div>
          <label>项目名称
            <input autoFocus className="text-input" value={form.name} maxLength={80} required
              onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <div className="project-field"><label htmlFor="project-folder-path">存放文件夹</label>
            <div className="project-path-input">
              <input id="project-folder-path" className="text-input" required value={form.folderPath}
                onChange={(e) => { setForm({ ...form, folderPath: e.target.value, createFolder: false }); setMissing(false); setError(""); }} />
              <button type="button" className="btn" onClick={openBrowser} disabled={busy}><FolderOpen size={14} />浏览</button>
            </div>
          </div>
          <label className="project-checkbox"><input type="checkbox" checked={form.createFolder}
            onChange={(e) => { setForm({ ...form, createFolder: e.target.checked }); setError(""); }} />如果文件夹不存在，则创建它</label>
          <label>项目说明（可选）
            <textarea className="text-input" rows={2} maxLength={2000} value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </label>
          <label>默认 Bot（可选）
            <select className="select-input" value={form.defaultBotId} onChange={(e) => setForm({ ...form, defaultBotId: e.target.value })}>
              <option value="">不指定</option>
              {bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
          {error && <div className="project-error" role="alert">{error}{missing && !form.createFolder ? "。可勾选上方选项以创建文件夹。" : ""}</div>}
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "保存中…" : form.id ? "保存修改" : "创建并使用项目"}</button>
        </form>}
      </FloatingLayer>}
    </div>
    {browser && createPortal(
      <div className="file-lightbox" ref={modalRef} onClick={() => setBrowser(null)}>
        <div className="file-lightbox-body folder-picker" role="dialog" aria-label="选择项目文件夹" onClick={(e) => e.stopPropagation()}>
          <div className="ws-between"><strong>选择项目文件夹</strong><button type="button" className="btn btn-sm" onClick={() => setBrowser(null)}>关闭</button></div>
          <div className="folder-path">{browser.isRoot ? "此电脑" : browser.path}</div>
          <div className="project-browser-nav">
            {browser.parent && <button type="button" className="btn btn-sm" onClick={() => browse(browser.parent)}>上一级</button>}
            {browser.platform === "win32" && <button type="button" className="btn btn-sm" onClick={() => browse("__windows_drives__")}><HardDrive size={13} />此电脑</button>}
          </div>
          <div className="folder-list">
            {(browser.dirs || []).map((d) => <button type="button" key={d.path} onClick={() => browse(d.path)}>
              {browser.isRoot ? <HardDrive size={14} /> : <Folder size={14} />}{browser.isRoot ? d.path : d.name}
            </button>)}
            {!(browser.dirs || []).length && <div className="ws-muted">没有子文件夹</div>}
          </div>
          {error && <div className="project-error" role="alert">{error}</div>}
          <button type="button" className="btn btn-primary" disabled={browser.isRoot || !browser.path}
            onClick={() => { setForm((f) => ({ ...f, folderPath: browser.path, createFolder: false })); setBrowser(null); setError(""); setMissing(false); }}>使用此文件夹</button>
        </div>
      </div>, document.body)}
  </>;
}
