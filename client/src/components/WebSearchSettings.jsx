import React, { useEffect, useRef, useState } from "react";

const KEYS = [
  { id: "brave", name: "Brave", label: "Brave Search API Key", help: "https://brave.com/search/api/" },
  { id: "tavily", name: "Tavily", label: "Tavily API Key", help: "https://app.tavily.com/" },
  { id: "exa", name: "Exa", label: "Exa API Key", help: "https://dashboard.exa.ai/" }
];

async function request(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "请求失败");
  return data;
}

export default function WebSearchSettings({ onClose }) {
  const [saved, setSaved] = useState(null);
  const [provider, setProvider] = useState("auto");
  const [drafts, setDrafts] = useState({ brave: "", tavily: "", exa: "" });
  const [removed, setRemoved] = useState({});
  const [tests, setTests] = useState({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const controllers = useRef({});

  useEffect(() => {
    let active = true;
    request("/api/web-search/settings").then((data) => {
      if (!active) return;
      setSaved(data);
      setProvider(data.provider || "auto");
    }).catch((err) => { if (active) setError(err.message); });
    return () => {
      active = false;
      Object.values(controllers.current).forEach((c) => c.abort());
    };
  }, []);

  const changeDraft = (id, value) => {
    setDrafts((d) => ({ ...d, [id]: value }));
    setRemoved((r) => ({ ...r, [id]: false }));
    setTests((t) => ({ ...t, [id]: undefined }));
  };

  const remove = (id) => {
    setDrafts((d) => ({ ...d, [id]: "" }));
    setRemoved((r) => ({ ...r, [id]: true }));
    setTests((t) => ({ ...t, [id]: undefined }));
  };

  const runTest = async (id) => {
    controllers.current[id]?.abort();
    const controller = new AbortController();
    controllers.current[id] = controller;
    setTests((t) => ({ ...t, [id]: { pending: true } }));
    try {
      const body = { provider: id };
      if (drafts[id].trim()) body.key = drafts[id].trim();
      const data = await request("/api/web-search/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      if (!controller.signal.aborted) {
        setTests((t) => ({ ...t, [id]: data.ok ? { ok: true, text: "成功" } : { ok: false, text: "失败：" + (data.error || "未知错误") } }));
      }
    } catch (err) {
      if (!controller.signal.aborted) setTests((t) => ({ ...t, [id]: { ok: false, text: "失败：" + err.message } }));
    }
  };

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    const keys = {};
    for (const { id } of KEYS) {
      if (drafts[id].trim()) keys[id] = drafts[id].trim();
      else if (removed[id]) keys[id] = null;
    }
    try {
      await request("/api/web-search/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, keys })
      });
      setDrafts({ brave: "", tavily: "", exa: "" });
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="plugin-dialog-backdrop" onClick={onClose}>
      <form className="plugin-dialog web-search-dialog" role="dialog" aria-modal="true" aria-label="网页搜索配置"
        onClick={(e) => e.stopPropagation()} onSubmit={save}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
        <h3>配置 网页搜索</h3>
        <p>API Key 只保存在本机。机器人会先搜索网页，再配合「网页读取」查看重要网页。</p>
        <label>搜索服务
          <select aria-label="搜索服务" value={provider} disabled={!saved || saving} onChange={(e) => setProvider(e.target.value)}>
            <option value="auto">自动（默认）</option>
            <option value="brave">Brave</option>
            <option value="tavily">Tavily</option>
            <option value="exa">Exa</option>
            <option value="duckduckgo">DuckDuckGo</option>
          </select>
        </label>
        <div className="web-search-hint">自动模式依次尝试已配置的 Tavily、Brave、Exa，最后使用免费的 DuckDuckGo。</div>
        {KEYS.map((k) => {
          const info = saved?.keys?.[k.id];
          const configured = Boolean(info?.configured) && !removed[k.id];
          const test = tests[k.id];
          const inputId = "web-search-key-" + k.id;
          return (
            <div className="web-search-key" key={k.id} data-provider={k.id}>
              <div className="web-search-key-head">
                <label htmlFor={inputId}>{k.label}</label>
                <a href={k.help} target="_blank" rel="noreferrer noopener">获取 {k.name} Key</a>
              </div>
              <div className="web-search-key-row">
                {configured && !drafts[k.id] && saved ? (
                  <>
                    <input id={inputId} type="password" value={info.masked} readOnly aria-label={k.label} className="saved" />
                    <button type="button" disabled={saving} onClick={() => {
                      setRemoved((r) => ({ ...r, [k.id]: "replace" }));
                      setTimeout(() => document.getElementById(inputId)?.focus(), 0);
                    }}>更换</button>
                  </>
                ) : (
                  <input id={inputId} type="password" autoComplete="new-password" spellCheck={false}
                    aria-label={k.label} value={drafts[k.id]} disabled={!saved || saving}
                    placeholder={removed[k.id] === "replace" ? "输入新的 API Key" : "输入 API Key（可选）"}
                    onChange={(e) => changeDraftPreserve(k.id, e.target.value)} />
                )}
                <button type="button" aria-label={"测试 " + k.label}
                  disabled={!saved || saving || test?.pending || !(drafts[k.id].trim() || (configured || (removed[k.id] === "replace" && info?.configured)))}
                  onClick={() => runTest(k.id)}>{test?.pending ? "测试中…" : "测试"}</button>
              </div>
              <div className="web-search-key-foot">
                <span>{removed[k.id] === true ? "保存后将删除此 Key" : info?.configured ? "已保存，测试会消耗一次搜索额度" : "未配置"}</span>
                {info?.configured && (removed[k.id] ? (
                  <button type="button" className="web-search-link" onClick={() => {
                    setDrafts((d) => ({ ...d, [k.id]: "" }));
                    setRemoved((r) => ({ ...r, [k.id]: false }));
                    setTests((t) => ({ ...t, [k.id]: undefined }));
                  }}>撤销</button>
                ) : (
                  <button type="button" className="web-search-link" aria-label={"删除 " + k.label} onClick={() => remove(k.id)}>删除</button>
                ))}
              </div>
              {test && !test.pending && <div role="status" className={test.ok ? "web-search-ok" : "web-search-fail"}>{test.text}</div>}
            </div>
          );
        })}
        {error && <div className="plugin-market-error" role="alert">{error}</div>}
        <div className="plugin-dialog-actions">
          <button type="button" onClick={onClose}>取消</button>
          <button type="submit" className="primary" disabled={!saved || saving}>{saving ? "保存中…" : "保存"}</button>
        </div>
      </form>
    </div>
  );

  function changeDraftPreserve(id, value) {
    if (removed[id] === "replace") {
      setDrafts((d) => ({ ...d, [id]: value }));
      setTests((t) => ({ ...t, [id]: undefined }));
      if (!value) return;
    } else changeDraft(id, value);
  }
}
