import React, { useEffect, useState } from "react";
import { Terminal, Download, RefreshCw, CheckCircle2, AlertCircle, Key, Save } from "lucide-react";
import { api } from "../api.js";

// Logos: official OpenAI Codex extension (VS Code Marketplace) and Pi (https://pi.dev/favicon.svg).
const CODING_AGENT_LOGOS = {
  codex: "/plugin-icons/codex.png",
  pi: "/plugin-icons/pi.svg"
};

const SANDBOX_LABELS = {
  "read-only": "只读（最安全）",
  "workspace-write": "允许写入项目文件夹",
  "danger-full-access": "完全访问"
};

export function CodingAgentsSettings({ models = [], onToast }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [installing, setInstalling] = useState({});
  const [installLog, setInstallLog] = useState({});
  const [drafts, setDrafts] = useState({});
  const [saving, setSaving] = useState({});

  async function refresh() {
    setLoading(true);
    try {
      const res = await api.listCodingAgents();
      setData(res);
      const next = {};
      for (const a of res.agents || []) {
        next[a.id] = {
          enabled: Boolean(a.config?.enabled),
          authMode: a.config?.authMode || "blubbo_model",
          modelId: a.config?.modelId || "",
          apiKey: "",
          baseUrl: a.config?.baseUrl || "",
          modelName: a.config?.modelName || "",
          sandbox: a.config?.sandbox || "workspace-write",
          defaultCwd: a.config?.defaultCwd || ""
        };
      }
      setDrafts(next);
    } catch (err) {
      onToast?.("读取编程智能体状态失败：" + err.message, "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { refresh(); }, []);

  async function handleInstall(id) {
    setInstalling((s) => ({ ...s, [id]: true }));
    setInstallLog((s) => ({ ...s, [id]: "正在安装，请稍候…\n" }));
    try {
      await api.installCodingAgent(id, (ev, payload) => {
        if (ev === "log" && payload?.text) {
          setInstallLog((s) => ({ ...s, [id]: (s[id] || "") + payload.text }));
        } else if (ev === "error") {
          onToast?.("安装失败：" + (payload?.error || "未知错误"), "error");
        } else if (ev === "done") {
          onToast?.("安装完成！", "success");
        }
      });
      await refresh();
    } catch (err) {
      onToast?.("安装失败：" + err.message, "error");
    } finally {
      setInstalling((s) => ({ ...s, [id]: false }));
    }
  }

  async function handleSave(id) {
    setSaving((s) => ({ ...s, [id]: true }));
    try {
      const d = drafts[id] || {};
      const body = { ...d };
      if (!body.apiKey) delete body.apiKey;
      await api.updateCodingAgent(id, body);
      onToast?.("编程智能体配置已保存", "success");
      await refresh();
    } catch (err) {
      onToast?.("保存失败：" + err.message, "error");
    } finally {
      setSaving((s) => ({ ...s, [id]: false }));
    }
  }

  const chatModels = models.filter((m) => (m.modelType || "chat") === "chat");

  return (
    <div className="coding-agents-settings" data-testid="coding-agents-settings">
      <div className="section-head-row">
        <div>
          <h3>编程智能体（Coding Agents）</h3>
          <p className="muted-desc">
            集成专业命令行编程智能体（OpenAI Codex CLI 与 Pi CLI）。启用后，Blubbo 智能体可通过 <code>delegate_coding_task</code> 将多文件重构、代码编写、调试与测试任务委托给它们执行，并受 Blubbo 审批、沙箱与撤销保护。
          </p>
        </div>
        <button type="button" className="btn-secondary btn-sm" onClick={refresh} disabled={loading}>
          <RefreshCw size={14} className={loading ? "spin" : ""} /> 刷新检测
        </button>
      </div>

      {data && (
        <div className="coding-agents-env">
          <span>Blubbo 托管目录：<code>{data.managedDir}</code></span>
          <span>npm：{data.hasNpm ? "可用" : "未检测到（一键安装需要 npm）"}</span>
        </div>
      )}

      <div className="coding-agents-grid">
        {(data?.agents || []).map((a) => {
          const d = drafts[a.id] || {};
          const setField = (k, v) => setDrafts((prev) => ({ ...prev, [a.id]: { ...prev[a.id], [k]: v } }));
          return (
            <div key={a.id} className="coding-agent-card" data-testid={"coding-agent-" + a.id}>
              <div className="coding-agent-top">
                <div className="coding-agent-title">
                  <div className="coding-agent-logo" aria-hidden="true">
                    {CODING_AGENT_LOGOS[a.id] ? <img src={CODING_AGENT_LOGOS[a.id]} alt="" /> : <Terminal size={20} />}
                  </div>
                  <strong>{a.name}</strong>
                </div>
                <label className="coding-agent-toggle">
                  <span>启用</span>
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label={"启用 " + a.name}
                    checked={Boolean(d.enabled)}
                    onChange={(e) => setField("enabled", e.target.checked)}
                  />
                  <span className="coding-agent-switch" aria-hidden="true" />
                </label>
                <div className="muted-desc coding-agent-description" title={a.description}>{a.description}</div>
              </div>

              <div className="coding-agent-status">
                {a.installed ? (
                  <span className="status-pill ok">
                    <CheckCircle2 size={14} /> 已安装 {a.version || ""}（{a.source === "managed" ? "Blubbo 托管" : "系统全局"}）
                  </span>
                ) : (
                  <span className="status-pill warn">
                    <AlertCircle size={14} /> 未安装（{a.pkg}）
                  </span>
                )}
                <button
                  type="button"
                  className="btn-secondary btn-xs"
                  disabled={Boolean(installing[a.id])}
                  onClick={() => handleInstall(a.id)}
                >
                  <Download size={12} /> {installing[a.id] ? "正在安装…" : (a.installed ? "重新安装/更新" : "一键安装")}
                </button>
              </div>

              {installLog[a.id] && (
                <pre className="coding-agent-log">{installLog[a.id]}</pre>
              )}

              <div className="coding-agent-form">
                <div className="form-row">
                  <label>模型与认证方式</label>
                  <select value={d.authMode || "blubbo_model"} onChange={(e) => setField("authMode", e.target.value)}>
                    <option value="blubbo_model">复用 Blubbo 已配置的模型服务商（推荐）</option>
                    <option value="api_key">自定义 API Key / Base URL</option>
                    <option value="cli_login">使用本机 CLI 已有登录凭据</option>
                  </select>
                </div>

                {d.authMode === "blubbo_model" && (
                  <div className="form-row">
                    <label>选择 Blubbo 模型</label>
                    <select value={d.modelId || ""} onChange={(e) => setField("modelId", e.target.value)}>
                      <option value="">（自动使用当前对话模型）</option>
                      {chatModels.map((m) => (
                        <option key={m.id} value={m.id}>{m.displayName} ({m.modelName})</option>
                      ))}
                    </select>
                  </div>
                )}

                {d.authMode === "api_key" && (
                  <>
                    <div className="form-row">
                      <label><Key size={12} /> API Key {a.config?.hasApiKey ? ("（已保存：" + a.config.maskedApiKey + "）") : ""}</label>
                      <input type="password" placeholder="留空保持不变" value={d.apiKey || ""} onChange={(e) => setField("apiKey", e.target.value)} />
                    </div>
                    <div className="form-row">
                      <label>Base URL（OpenAI 兼容，可选）</label>
                      <input type="text" placeholder="https://api.openai.com/v1" value={d.baseUrl || ""} onChange={(e) => setField("baseUrl", e.target.value)} />
                    </div>
                    <div className="form-row">
                      <label>模型名称（可选）</label>
                      <input type="text" placeholder="如 gpt-5-codex / deepseek-chat" value={d.modelName || ""} onChange={(e) => setField("modelName", e.target.value)} />
                    </div>
                  </>
                )}

                <div className="form-row">
                  <label>沙箱权限</label>
                  <select value={d.sandbox || "workspace-write"} onChange={(e) => setField("sandbox", e.target.value)}>
                    {Object.entries(SANDBOX_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </div>

                <div className="form-row">
                  <label>默认工作目录（留空则使用当前项目文件夹）</label>
                  <input type="text" placeholder="留空自动跟随项目文件夹" value={d.defaultCwd || ""} onChange={(e) => setField("defaultCwd", e.target.value)} />
                </div>

                <div className="coding-agent-save">
                  <button type="button" className="btn-primary btn-sm" disabled={Boolean(saving[a.id])} onClick={() => handleSave(a.id)}>
                    <Save size={13} /> {saving[a.id] ? "保存中…" : "保存配置"}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
