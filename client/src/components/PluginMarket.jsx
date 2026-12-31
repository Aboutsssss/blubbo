import GoogleConnectors from "./GoogleConnectors.jsx";
import React, { useEffect, useRef, useState } from "react";
import WebSearchSettings from "./WebSearchSettings.jsx";
import { Search, Plus, ChevronDown } from "lucide-react";

const BUILDER_PROMPT = "请帮我创建一个 Blubbo 本地插件。先询问我想要的功能，然后在 data/plugins/<插件ID>/ 下生成 manifest.json 和 index.js。manifest.json 需要包含 id、name、version、description 和 entry。index.js 导出 register()，返回 tools 数组，每个工具包含 name、description、parameters 和 execute。完成后调用插件重新加载，或提醒我在插件页点击重新扫描。不要把密钥写进插件代码。";

export default function PluginMarket({ onOpenConversation, bots }) {
  const [catalog, setCatalog] = useState({ categories: [], items: [], connectedCount: 0 });
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("所有的");
  const [menu, setMenu] = useState(false);
  const [form, setForm] = useState(null);
  const [values, setValues] = useState({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [searchConfigOpen, setSearchConfigOpen] = useState(false);
  const [detail, setDetail] = useState(null);
  const [oauthNote, setOauthNote] = useState("");
  const [plugins, setPlugins] = useState([]);
  const [exportId, setExportId] = useState("");
  const fileRef = useRef(null);

  const load = async () => {
    const res = await fetch("/api/plugin-market");
    setCatalog(await res.json());
  };
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);

  const filtered = catalog.items.filter((item) => {
    const q = query.trim().toLowerCase();
    const hit = !q || [item.name, item.description, item.category].some((v) => String(v).toLowerCase().includes(q));
    const cat = category === "所有的" || item.category === category;
    return hit && cat;
  });

  const connect = async (item) => {
    setError("");
    if (item.auth === "oauth") {
      setBusy(item.id);
      try {
        const res = await fetch("/api/plugin-market/" + item.id + "/oauth/start", { method: "POST" });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "无法开始授权");
        if (data.needsToken) {
          setOauthNote(data.reason || "请填写访问令牌");
          setForm(item);
          setValues({});
          return;
        }
        window.open(data.authorizationUrl, "_blank", "noopener");
        setOauthNote("已在新标签页打开登录授权。完成后这里会显示已连接。");
        const started = Date.now();
        const timer = setInterval(async () => {
          try {
            const st = await (await fetch("/api/plugin-market/" + item.id + "/oauth/status")).json();
            if (st.connected || Date.now() - started > 5 * 60 * 1000) {
              clearInterval(timer);
              await load();
              setDetail((d) => d && d.id === item.id ? { ...d, connected: st.connected || d.connected } : d);
              if (st.connected) setOauthNote("");
            }
          } catch {}
        }, 1500);
      } catch (err) { setError(err.message); }
      finally { setBusy(""); }
      return;
    }
    if ((item.fields || []).some((f) => f.required !== false)) {
      setForm(item);
      setValues({});
      return;
    }
    setBusy(item.id);
    const res = await fetch("/api/plugin-market/" + item.id + "/connect", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const data = await res.json();
    setBusy("");
    if (!res.ok) setError(data.error || "连接失败");
    else setCatalog(data);
  };

  const submitForm = async () => {
    setBusy(form.id);
    const res = await fetch("/api/plugin-market/" + form.id + "/connect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ values }) });
    const data = await res.json();
    setBusy("");
    if (!res.ok) setError(data.error || "连接失败");
    else { setCatalog(data); setForm(null); }
  };

  const disconnect = async (item) => {
    setBusy(item.id);
    const res = await fetch("/api/plugin-market/" + item.id + "/disconnect", { method: "POST" });
    const data = await res.json();
    setBusy("");
    if (!res.ok) setError(data.error || "断开失败");
    else setCatalog(data);
  };

  const createPlugin = async () => {
    setMenu(false);
    const botId = bots?.[0]?.id;
    const res = await fetch("/api/conversations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "创建插件", botId }) });
    const conv = await res.json();
    if (!res.ok) { setError(conv.error || "无法创建对话"); return; }
    sessionStorage.setItem("blubbo-draft-" + conv.id, BUILDER_PROMPT);
    onOpenConversation?.(conv.id);
  };

  const importFile = async (file) => {
    if (!file) return;
    setError("");
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("读取文件失败"));
      reader.readAsDataURL(file);
    });
    const res = await fetch("/api/plugins/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data }) });
    const body = await res.json();
    if (!res.ok) setError(body.error || "导入失败");
    else { setImportOpen(false); await load(); }
  };

  const openExport = async () => {
    setMenu(false);
    const res = await fetch("/api/plugins");
    const list = await res.json();
    setPlugins(Array.isArray(list) ? list : []);
    setExportId(list?.[0]?.id || "");
    setExportOpen(true);
  };

  const sections = [];
  if (category === "所有的" && !query.trim()) {
    const recommended = filtered.filter((i) => i.recommended);
    if (recommended.length) sections.push(["为你推荐", recommended]);
    for (const cat of catalog.categories) {
      const rows = filtered.filter((i) => i.category === cat);
      if (rows.length) sections.push([cat, rows]);
    }
  } else {
    sections.push([category === "所有的" ? "搜索结果" : category, filtered]);
  }

  const card = (item) => (
    <div className="plugin-market-card" key={item.id} onClick={() => { setDetail(item); setOauthNote(""); }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") setDetail(item); }}>
      <div className="plugin-market-icon" aria-hidden="true">{item.logo ? <img src={item.logo} alt="" /> : (item.icon || item.name.slice(0, 1))}</div>
      <div className="plugin-market-meta">
        <strong>{item.name}</strong>
        <span>{item.description}</span>
        {item.unavailable && <em>{item.unavailable}</em>}
      </div>
      {item.id === "web-search" && (
        <button type="button" className="plugin-connect" aria-label="配置网页搜索" onClick={(e) => { e.stopPropagation(); setSearchConfigOpen(true); }}>配置</button>
      )}
      {item.office ? (
<button type="button" role="switch" aria-checked={item.connected} aria-label={(item.connected ? "停用 " : "启用 ") + item.name}
className={"plugin-connect" + (item.connected ? " connected" : "")} disabled={busy === item.id}
onClick={(e) => { e.stopPropagation(); item.connected ? disconnect(item) : connect(item); }}>{item.connected ? "已启用" : "已停用"}</button>
) : item.connected ? (
<button type="button" className="plugin-connect connected" disabled={busy === item.id} onClick={(e) => { e.stopPropagation(); disconnect(item); }}>已连接</button>
      ) : (
        <button type="button" className="plugin-connect" disabled={busy === item.id || Boolean(item.unavailable)} onClick={(e) => { e.stopPropagation(); connect(item); }}>{busy === item.id ? "连接中" : "连接"}</button>
      )}
    </div>
  );

  return (
    <div className="plugin-market">
      <div className="plugin-market-head">
        <div>
          <h2>插件</h2>
          <p>连接本机插件和公开的 MCP 集成。密钥只保存在本机 data/ 目录。</p>
        </div>
        <div className="plugin-market-actions">
          <span className="plugin-connected-count">{catalog.connectedCount} 已连接</span>
          <div className="plugin-add-wrap">
            <button type="button" className="plugin-add-btn" onClick={() => setMenu((v) => !v)}><Plus size={14} /> 添加插件 <ChevronDown size={14} /></button>
            {menu && (
              <div className="plugin-add-menu" role="menu">
                <button type="button" role="menuitem" onClick={createPlugin}><strong>创建插件</strong><small>新建对话，让 Blubbo 生成插件</small></button>
                <button type="button" role="menuitem" onClick={() => { setMenu(false); setImportOpen(true); }}><strong>导入插件</strong><small>点击或拖入插件 ZIP</small></button>
                <button type="button" role="menuitem" onClick={openExport}><strong>导出插件包</strong><small>没有公开托管市场，导出 ZIP 后可提交到 GitHub</small></button>
              </div>
            )}
          </div>
        </div>
      </div>
      <label className="plugin-market-search"><Search size={15} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索插件" /></label>
      <div className="plugin-market-chips">
        {["所有的", ...catalog.categories].map((c) => (
          <button type="button" key={c} className={category === c ? "active" : ""} onClick={() => setCategory(c)}>{c}</button>
        ))}
      </div>
      {error && <div className="plugin-market-error">{error}</div>}
{category === "所有的" && (!query.trim() || /google|gmail|drive|calendar|邮件|日历|云端/i.test(query.trim())) && <GoogleConnectors />}
      {sections.map(([title, rows]) => (
        <section key={title} className="plugin-market-section">
          <h3>{title}</h3>
          {rows.length ? <div className="plugin-market-grid">{rows.map(card)}</div> : <p className="ws-muted">这个分类暂时没有可连接的公开集成。</p>}
        </section>
      ))}
      {category !== "所有的" && filtered.length === 0 && null}

      {searchConfigOpen && <WebSearchSettings onClose={() => setSearchConfigOpen(false)} />}

      {detail && (() => {
        const item = catalog.items.find((i) => i.id === detail.id) || detail;
        return (
          <div className="plugin-dialog-backdrop" onClick={() => setDetail(null)}>
            <div className="plugin-dialog plugin-detail" role="dialog" aria-label={item.name + " 详情"} onClick={(e) => e.stopPropagation()}>
              <div className="plugin-detail-head">
                <div className="plugin-market-icon plugin-detail-logo">{item.logo ? <img src={item.logo} alt="" /> : (item.icon || item.name.slice(0, 1))}</div>
                <div>
                  <h3>{item.name}</h3>
                  <span className="plugin-detail-category">{item.category}{item.office ? " · 免费" : ""}</span>
                </div>
              </div>
              <p>{item.description}</p>
              <dl className="plugin-detail-meta">
                <dt>{item.transport === "http" ? "服务器地址" : item.transport === "builtin" ? "类型" : "启动命令"}</dt>
                <dd><code>{item.transport === "http" ? item.url : item.transport === "builtin" ? "Blubbo 内置插件" : (item.commandLine || "—")}</code></dd>
              </dl>
              {item.unavailable && <p className="plugin-market-error">{item.unavailable}</p>}
              {oauthNote && <p className="ws-muted">{oauthNote}</p>}
              {error && <p className="plugin-market-error" role="alert">{error}</p>}
              {item.auth === "oauth" && (item.fields || []).length > 0 && !item.connected && (
                <button type="button" className="btn btn-sm" onClick={() => { setForm(item); setValues({}); }}>改用访问令牌</button>
              )}
              <div className="plugin-dialog-actions">
                <button type="button" onClick={() => setDetail(null)}>关闭</button>
                {item.id === "web-search" && <button type="button" onClick={() => setSearchConfigOpen(true)}>配置</button>}
                {item.connected ? (
                  <button type="button" className="primary" disabled={busy === item.id} onClick={() => disconnect(item)}>{item.office ? "停用" : "断开"}</button>
                ) : (
                  <button type="button" className="primary" disabled={busy === item.id || Boolean(item.unavailable)} onClick={() => connect(item)}>{busy === item.id ? "连接中" : "连接"}</button>
                )}
                {item.connected && <span className="plugin-detail-connected">{item.office ? "已启用" : "已连接"}</span>}
              </div>
            </div>
          </div>
        );
      })()}

      {form && (
        <div className="plugin-dialog-backdrop" onClick={() => setForm(null)}>
          <div className="plugin-dialog" role="dialog" aria-label={"连接 " + form.name} onClick={(e) => e.stopPropagation()}>
            <h3>连接 {form.name}</h3>
            <p>{form.description}</p>
            {(form.fields || []).map((f) => (
              <label key={f.key}>{f.label}
                <input type={f.secret ? "password" : "text"} placeholder={f.placeholder || ""} value={values[f.key] || ""} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} />
              </label>
            ))}
            {error && <p className="plugin-market-error" role="alert">{error}</p>}
            <div className="plugin-dialog-actions">
              <button type="button" onClick={() => setForm(null)}>取消</button>
              <button type="button" className="primary" onClick={submitForm} disabled={busy === form.id}>连接</button>
            </div>
          </div>
        </div>
      )}

      {importOpen && (
        <div className="plugin-dialog-backdrop" onClick={() => setImportOpen(false)}>
          <div className="plugin-dialog" onClick={(e) => e.stopPropagation()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); importFile(e.dataTransfer.files?.[0]); }}>
            <h3>导入插件</h3>
            <p>点击选择或拖入 Plugin ZIP。压缩包需要包含 manifest.json 和入口文件。</p>
            <button type="button" className="plugin-drop" onClick={() => fileRef.current?.click()}>选择 ZIP 文件</button>
            <input ref={fileRef} type="file" accept=".zip,application/zip" hidden onChange={(e) => importFile(e.target.files?.[0])} />
            <div className="plugin-dialog-actions"><button type="button" onClick={() => setImportOpen(false)}>关闭</button></div>
          </div>
        </div>
      )}

      {exportOpen && (
        <div className="plugin-dialog-backdrop" onClick={() => setExportOpen(false)}>
          <div className="plugin-dialog" onClick={(e) => e.stopPropagation()}>
            <h3>导出插件包</h3>
            <p>Blubbo 没有托管的公开市场。导出可分享的 ZIP；如果希望它进入随软件附带的插件市场，请到 github.com/Aboutsssss/blubbo 提交 Pull Request，把它加入 server/plugin-registry.json。</p>
            <label>选择插件
              <select value={exportId} onChange={(e) => setExportId(e.target.value)}>
                {plugins.filter((p) => !p.builtin).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <div className="plugin-dialog-actions">
              <button type="button" onClick={() => setExportOpen(false)}>关闭</button>
              <a className="primary" href={exportId ? "/api/plugins/" + exportId + "/export" : undefined}>下载 ZIP</a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
