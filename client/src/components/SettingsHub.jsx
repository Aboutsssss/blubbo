import IsolationSettings from "./IsolationSettings.jsx";
import ProjectInstructionsSettings from "./ProjectInstructionsSettings.jsx";
import CommandTemplatesSettings from "./CommandTemplatesSettings.jsx";
import { UpdateSettings } from "./Updates.jsx";
import RecycleBin from "./RecycleBin.jsx";
import ImportFolderPicker from "./ImportFolderPicker.jsx";

import React, { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { ProfileAvatarUpload } from "./AvatarUpload.jsx";
import { UserAvatar } from "./BotAvatar.jsx";
import SettingsView from "./SettingsView.jsx";
import UsagePage from "./workspace/Usage.jsx";
import { SearchPage, ChannelsPage, LogsPage } from "./workspace/Pages.jsx";
import MemorySettings from "./MemorySettings.jsx";
import PluginMarket from "./PluginMarket.jsx";
import PetSettings from "./PetSettings.jsx";
import AppearanceSettings from "./AppearanceSettings.jsx";
import { CodingAgentsSettings } from "./CodingAgentsSettings.jsx";
import CodeReviewSettings from "./CodeReviewSettings.jsx";
import { ContextSettings } from "./ContextMeter.jsx";
import CostSettings from "./CostMeter.jsx";

const GROUPS = [
  { title: "账户偏好", items: [
    ["profile", "个人资料"],
    ["appearance", "外观"],
    ["shortcuts", "快捷键"],
    ["pet", "桌宠"],
    ["browser", "本地浏览器"],
    ["computer", "电脑操控"]
  ]},
  { title: "管理", items: [
    ["models", "模型"],
    ["bots", "智能体"],
    ["coding-agents", "编程智能体"],
    ["code-review", "代码审查"],
    ["context", "上下文压缩"],
    ["command-templates", "命令模板"],
    ["memory", "记忆"],
    ["plugins", "插件"],
    ["channels", "频道"],
    ["search", "搜索"]
  ]},
  { title: "数据与监控", items: [
    ["backup", "数据导入导出"],
    ["recycle", "回收站"],
    ["logs", "日志"],
    ["usage", "用量"],
    ["costs", "费用"],
    ["general", "通用"]
  ]},
  { title: "其他", items: [
    ["help", "帮助"],
    ["about", "关于"]
  ]}
];

const EMBEDDED = new Set(["models", "bots", "skills", "mcp", "general"]);

export default function SettingsHub(props) {
  const { tab, onChangeTab, settings, onSaveSettings, theme, onToggleTheme, localName, onSaveName, models, bots, onOpenConversation } = props;
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const groups = useMemo(() => GROUPS.map((g) => ({
    ...g,
    items: g.items.filter(([, label]) => !q || label.toLowerCase().includes(q) || g.title.includes(q))
  })).filter((g) => g.items.length), [q]);

  return (
    <div className="settings-hub">
      <aside className="settings-hub-nav">
        <label className="bot-search">
          <Search size={14}/>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索" aria-label="搜索设置" />
        </label>
        {groups.map((g) => (
          <div key={g.title} className="settings-hub-group">
            <div className="settings-hub-group-title">{g.title}</div>
            {g.items.map(([id, label]) => (
              <button key={id} data-tab={id} className={"settings-hub-item " + (tab === id ? "active" : "")} onClick={() => onChangeTab(id)}>{label}</button>
            ))}
          </div>
        ))}
        {groups.length === 0 && <div className="ws-muted" style={{ padding: 8 }}>没有匹配的设置</div>}
      </aside>
      <div className="settings-hub-content">
        {EMBEDDED.has(tab) ? (
          <SettingsView {...props} embedded />
        ) : (
          <div className="settings-cards">
            {tab === "profile" && <ProfileCard localName={localName} onSaveName={onSaveName} />}
            {tab === "appearance" && <AppearanceSettings />}
            {tab === "shortcuts" && <ShortcutsCard />}
            {tab === "pet" && <PetSettings settings={settings} bots={bots} primaryBotId={props.primaryBotId} onSaveSettings={onSaveSettings} onOpenConversation={onOpenConversation} onChangeTab={onChangeTab} />}
            {tab === "browser" && <BrowserSettingsCard bots={bots} onBotSaved={props.onBotSaved} />}
            {tab === "computer" && <ComputerControlCard settings={settings} onSaveSettings={onSaveSettings} />}
            {tab === "backup" && <BackupCard />}
            {tab === "recycle" && <RecycleBin bots={bots} />}
            {tab === "help" && <HelpCard />}
            {tab === "about" && <AboutCard />}
            {tab === "defaults" && null}
            {tab === "search" && <SearchPage bots={bots} onOpenConversation={onOpenConversation} />}
            {tab === "memory" && <MemorySettings />}
            {tab === "plugins" && <PluginMarket bots={bots} onOpenConversation={onOpenConversation} />}
            {tab === "channels" && <ChannelsPage bots={bots} />}
            {tab === "logs" && <LogsPage />}
            {tab === "usage" && <UsagePage bots={bots} models={models} />}
            {tab === "coding-agents" && <CodingAgentsSettings models={models} onToast={props.onToast} />}
            {tab === "code-review" && <CodeReviewSettings />}
            {tab === "context" && <><ContextSettings /><ProjectInstructionsSettings /></>}
            {tab === "costs" && <CostSettings />}
            {tab === "command-templates" && <CommandTemplatesSettings />}
            {tab === "models" ? null : null}
          </div>
        )}
      </div>
    </div>
  );
}

function Card({ title, children }) {
  return <section className="settings-group-card"><h3>{title}</h3><div className="settings-group-body">{children}</div></section>;
}
function Row({ label, hint, children }) {
  return <div className="settings-row"><div><div>{label}</div>{hint && <div className="ws-muted">{hint}</div>}</div><div className="settings-row-control">{children}</div></div>;
}

function ProfileCard({ localName, onSaveName }) {
  const [name, setName] = useState(localName || "本地用户");
  return <Card title="个人资料">
    <Row label="个人头像" hint="上传后自动保存，显示在侧边栏和顶部栏。">
      <div style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "flex-start" }}>
        <UserAvatar size={48} />
        <ProfileAvatarUpload />
      </div>
    </Row>
    <Row label="显示名称" hint="仅保存在本机浏览器，不需要登录。">
      <input className="text-input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onBlur={() => onSaveName(name)} />
    </Row>
  </Card>;
}

function AppearanceCard({ theme, onToggleTheme }) {
  return <Card title="外观">
    <Row label="主题" hint="浅色或深色界面">
      <button className="btn" onClick={onToggleTheme}>{theme === "dark" ? "切换到浅色" : "切换到深色"}</button>
    </Row>
    <Row label="当前主题"><span className="badge">{theme === "dark" ? "深色" : "浅色"}</span></Row>
  </Card>;
}

function BrowserSettingsCard({ bots, onBotSaved }) {
  const [detected, setDetected] = useState([]);
  const [botId, setBotId] = useState(bots[0]?.id || "");
  const bot = bots.find((b) => b.id === botId) || bots[0];
  useEffect(() => {
    fetch("/api/browsers").then((r) => r.json()).then((d) => setDetected(d.browsers || [])).catch(() => {});
  }, []);
  const save = async (patch) => {
    if (!bot) return;
    const res = await fetch("/api/bots/" + bot.id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
    const data = await res.json();
    if (res.ok) onBotSaved?.(data);
  };
  if (!bot) return <Card title="本地浏览器"><Row label="还没有智能体" /></Card>;
  return <Card title="本地浏览器">
    <Row label="智能体" hint="浏览器选择和后台运行按 Bot 分别保存。">
      <select className="select-input" aria-label="选择要设置的 Bot" value={bot.id} onChange={(e) => setBotId(e.target.value)}>
        {bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
    </Row>
    <Row label="浏览器" hint="自动检测会优先使用本机已安装的 Edge 或 Chrome。">
      <select className="select-input" aria-label="选择浏览器" value={bot.browserChoice || "auto"} onChange={(e) => save({ browserChoice: e.target.value })}>
        <option value="auto">自动检测</option>
        {[["edge", "Microsoft Edge"], ["chrome", "Google Chrome"], ["chromium", "Chromium"]].map(([id, label]) => (
          <option key={id} value={id} disabled={!detected.some((b) => b.id === id)}>{label}{detected.some((b) => b.id === id) ? "" : "（未安装）"}</option>
        ))}
      </select>
    </Row>
    <Row label="后台运行" hint="开启后不显示独立的浏览器窗口，在软件里的预览窗口中查看。新建的 Bot 默认后台运行。">
      <input type="checkbox" aria-label="后台运行" checked={bot.browserHeadless !== false} onChange={(e) => save({ browserHeadless: e.target.checked })} />
    </Row>
  </Card>;
}

function PetCard({ settings, bots, primaryBotId, onSaveSettings }) {
  const enabled = settings?.petEnabled !== false;
  return <Card title="桌宠">
    <Row label="显示桌宠" hint="在应用窗口右下角显示卡通形象。">
      <button className="btn" onClick={() => onSaveSettings({ petEnabled: !enabled })}>{enabled ? "已开启" : "已关闭"}</button>
    </Row>
    <Row label="大小">
      <select className="select-input" value={settings?.petSize || "medium"} onChange={(e) => onSaveSettings({ petSize: e.target.value })}>
        <option value="small">小 120px</option>
        <option value="medium">中 140px</option>
        <option value="large">大 160px</option>
      </select>
    </Row>
    <Row label="桌宠连接的 Bot" hint="桌宠对话跟随主要智能体，切换主要智能体后会自动更换。">
      <span>{(bots.find((b) => b.id === primaryBotId) || bots[0])?.name || "暂无智能体"}</span>
    </Row>
    <Row label="气泡频率">
      <select className="select-input" value={settings?.petBubbleFrequency || "normal"} onChange={(e) => onSaveSettings({ petBubbleFrequency: e.target.value })}>
        <option value="off">关闭</option>
        <option value="rare">较少</option>
        <option value="normal">正常</option>
        <option value="often">频繁</option>
      </select>
    </Row>
  </Card>;
}

function ShortcutsCard() {
  return <Card title="快捷键">
    <Row label="搜索对话"><kbd>Ctrl</kbd> + <kbd>K</kbd></Row>
    <Row label="发送消息"><kbd>Enter</kbd></Row>
    <Row label="换行"><kbd>Shift</kbd> + <kbd>Enter</kbd></Row>
    <Row label="生成图片"><span>/image 描述</span></Row>
    <Row label="生成视频"><span>/video 描述</span></Row>
  </Card>;
}

function BackupCard() {
  const [msg, setMsg] = useState("");
  const [folder, setFolder] = useState("");
  const [folderMsg, setFolderMsg] = useState("");
  const [browseImport, setBrowseImport] = useState(false);
  const importFolder = async () => {
    if (!folder.trim()) { setFolderMsg("请先填写旧版本文件夹的路径。"); return; }
    if (!window.confirm("导入会用旧文件夹里的数据替换当前数据（当前数据会先自动备份一份），确定继续吗？")) return;
    setFolderMsg("正在导入…");
    try {
      const res = await fetch("/api/import-folder", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: folder }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "导入失败");
      setFolderMsg("导入完成。请在托盘图标上选择「重启」，或关闭后重新打开 Blubbo，然后刷新页面。");
    } catch (err) { setFolderMsg(err.message); }
  };
  return <Card title="数据导入导出">
    <Row label="导出备份" hint="包含模型、智能体、对话、技能和文件库。备份中含有 API 密钥，请妥善保存。">
      <a className="btn" href="/api/backup">导出备份</a>
    </Row>
    <Row label="导入备份" hint="会覆盖当前的模型、智能体和对话数据。">
      <label className="btn">选择备份文件
        <input type="file" accept="application/json" hidden onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          if (!window.confirm("导入会覆盖当前数据，确定继续吗？")) return;
          try {
            const bundle = JSON.parse(await file.text());
            const res = await fetch("/api/backup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(bundle) });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "导入失败");
            setMsg("导入完成，请刷新页面。");
          } catch (err) { setMsg(err.message); }
          e.target.value = "";
        }} />
      </label>
    </Row>
    <Row label="从旧文件夹导入" hint="以前用 启动Blubbo.bat 或 ZIP 版运行过？填写旧的 Blubbo / agent-studio 文件夹路径（里面有 data 文件夹），例如 D:\agent-studio。">
      <input className="text-input" style={{ width: 260 }} value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="例如 D:\agent-studio" />
      <button type="button" className="btn" onClick={() => setBrowseImport(true)}>浏览</button>
      <button className="btn" onClick={importFolder}>导入</button>
    </Row>
    {browseImport && <ImportFolderPicker initialPath={folder} onClose={() => setBrowseImport(false)} onSelect={(p) => { setFolder(p); setFolderMsg(""); setBrowseImport(false); }} />}
    {folderMsg && <p className="ws-muted">{folderMsg}</p>}
    {msg && <p className="ws-muted">{msg}</p>}
  </Card>;
}

function HelpCard() {
  return <Card title="帮助">
    <Row label="上传图片" hint="在输入框左侧点 +，图片会交给视觉模型查看，并保存到文件库。" />
    <Row label="生成图片" hint="输入 /image 加描述，或在输入框切换到生图模式。" />
    <Row label="生成视频" hint="输入 /video 加描述，或切换到生视频模式。生成过程会显示进度。" />
    <Row label="Bot 面板" hint="Bot 列表在右侧，可以搜索，也可以用顶部按钮收起。" />
  </Card>;
}

function AboutCard() {
  return <><Card title="关于">
    <Row label="Blubbo"><span>本地多模型智能体</span></Row>
    <Row label="数据位置"><span>本机 data/ 目录</span></Row>
  </Card><UpdateSettings /></>;
}

function ComputerControlCard({ settings, onSaveSettings }) {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    fetch("/api/computer/status").then((r) => r.json()).then(setStatus).catch(() => {});
  }, []);
  const enabled = settings?.computerControlEnabled === true;
  return <div className="computer-settings">
    <h2>电脑操控</h2>
    <p className="ws-muted">让 Blubbo 查看屏幕并操作桌面应用。它会控制这台电脑的真实鼠标和键盘，操作期间请不要同时使用鼠标。</p>
    <Card title="电脑操控">
      <Row label="启用电脑操控" hint="允许 Blubbo 查看并操作桌面应用。默认关闭。">
        <button type="button" role="switch" aria-checked={enabled} aria-label="启用电脑操控"
          className={"bsp-switch memory-switch" + (enabled ? " on" : "")}
          onClick={() => onSaveSettings?.({ computerControlEnabled: !enabled })}><span /></button>
      </Row>
      <Row label="本机支持情况" hint={status ? (status.supported ? "可用，使用 " + status.backend : (status.reason || "当前系统不支持电脑操控")) : "正在检测…"}>
        <span className="ws-muted">{status ? (status.platform === "win32" ? "Windows" : status.platform === "darwin" ? "macOS" : "Linux") : ""}</span>
      </Row>
    </Card>
    <Card title="权限与紧急停止">
      <Row label="每次询问" hint="电脑操控的每个动作都会先询问你，允许后才会执行。" />
      <Row label="完全访问" hint="不再逐个询问，直接操作鼠标和键盘。" />
      <Row label="紧急停止" hint="电脑操控进行时，对话输入框上方会出现「紧急停止 (Esc)」按钮，点击后立即中止正在执行的电脑操作并停止本轮回复。" />
    </Card>
    <SandboxCard />
    <IsolationSettings />
  </div>;
}


function SandboxCard() {
  const [sb, setSb] = useState(null);
  const [folder, setFolder] = useState("");
  const [pattern, setPattern] = useState("");
  const [error, setError] = useState("");
  const load = () => fetch("/api/sandbox").then((r) => r.json()).then(setSb).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);
  const save = async (patch) => {
    setError("");
    const res = await fetch("/api/sandbox", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
    const data = await res.json();
    if (!res.ok) setError(data.error || "保存失败");
    else setSb(data);
  };
  if (!sb) return null;
  const toggle = (key, label) => (
    <button type="button" role="switch" aria-checked={sb[key]} aria-label={label} className={"bsp-switch" + (sb[key] ? " on" : "")} onClick={() => save({ [key]: !sb[key] })}><span /></button>
  );
  return <Card title="沙箱防护">
    <p className="ws-muted" style={{ padding: "8px 10px", margin: 0 }}>沙箱防护是一层防护规则，不是虚拟机隔离。它限制 Blubbo 自己的文件工具和命令能访问的范围，并拦截危险命令。默认开启，对所有权限模式生效，包括自动审批和完全访问，除非你在这里明确关闭某一层。</p>
    <Row label="启用沙箱防护" hint="关闭后下面的限制都不再生效。">{toggle("enabled", "启用沙箱防护")}</Row>
    <Row label="文件范围" hint="文件读写和命令工作目录只能在当前对话的项目文件夹、应用临时目录和允许列表内。">{toggle("fileScope", "文件范围")}</Row>
    <Row label="危险命令拦截" hint="拦截格式化、删除磁盘根目录、关机、关闭 Defender、编码命令、下载后直接执行等。">{toggle("dangerousCommands", "危险命令拦截")}</Row>
    <Row label="敏感位置保护" hint="始终拒绝读取浏览器登录数据、SSH/云凭据、系统凭据和 Blubbo 自己的密钥。">{toggle("sensitivePaths", "敏感位置保护")}</Row>
    <Row label="命令网络访问" hint="询问时，命令访问网络前需要你批准。">
      <select className="select-input" aria-label="命令网络访问" value={sb.network} onChange={(e) => save({ network: e.target.value })}>
        <option value="allow">允许</option>
        <option value="ask">询问</option>
      </select>
    </Row>
    <div style={{ padding: "8px 10px" }}>
      <strong>允许列表</strong>
      <div className="ws-muted">项目文件夹之外、允许访问的文件夹。</div>
      {(sb.allowList || []).map((f) => <div key={f} className="sandbox-line"><code>{f}</code><button type="button" className="btn btn-sm" onClick={() => save({ allowList: sb.allowList.filter((x) => x !== f) })}>移除</button></div>)}
      <div className="sandbox-line"><input className="text-input" aria-label="允许访问的文件夹" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="例如 D:\\shared" /><button type="button" className="btn btn-sm" onClick={() => { if (folder.trim()) { save({ allowList: [...(sb.allowList || []), folder.trim()] }); setFolder(""); } }}>添加到允许列表</button></div>
    </div>
    <div style={{ padding: "8px 10px" }}>
      <strong>拦截规则</strong>
      {(sb.blockedPatterns || []).map((rule) => <div key={rule.id} className="sandbox-line"><span>{rule.label}</span><code>{rule.pattern}</code><button type="button" className="btn btn-sm" onClick={() => save({ blockedPatterns: sb.blockedPatterns.filter((x) => x.id !== rule.id) })}>删除</button></div>)}
      <div className="sandbox-line"><input className="text-input" aria-label="新增拦截规则" value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="正则表达式" /><button type="button" className="btn btn-sm" onClick={() => { if (pattern.trim()) { save({ blockedPatterns: [...(sb.blockedPatterns || []), { id: "custom-" + Date.now(), label: pattern.trim(), pattern: pattern.trim() }] }); setPattern(""); } }}>添加规则</button></div>
    </div>
    {error && <div className="plugin-market-error">{error}</div>}
  </Card>;
}
