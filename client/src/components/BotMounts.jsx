import React, { useEffect, useMemo, useState } from "react";
import { BookOpen, Plug, Puzzle, Search } from "lucide-react";

const GROUPS = [
  { key: "skills", field: "enabledSkillIds", label: "技能", Icon: BookOpen },
  { key: "mcp", field: "enabledMcpIds", label: "MCP", Icon: Plug },
  { key: "plugins", field: "enabledPluginIds", label: "插件", Icon: Puzzle }
];

function mcpStatus(server) {
  if (server.enabled === false) return "已全局停用";
  const st = server.runtime?.status;
  if (st === "connected") return "已连接";
  if (st === "connecting") return "正在连接";
  if (st === "error") return "连接失败";
  return "未连接";
}

export default function BotMounts({ value, onToggle, compact = false }) {
  const [catalog, setCatalog] = useState({ skills: [], mcp: [], plugins: [] });
  const [query, setQuery] = useState("");
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/skills").then((r) => r.json()).catch(() => []),
      fetch("/api/mcp").then((r) => r.json()).catch(() => []),
      fetch("/api/plugins").then((r) => r.json()).catch(() => [])
    ]).then(([skills, mcp, plugins]) => {
      if (cancelled) return;
      setCatalog({
        skills: Array.isArray(skills) ? skills : [],
        mcp: Array.isArray(mcp) ? mcp : [],
        plugins: Array.isArray(plugins) ? plugins : []
      });
      setLoaded(true);
    });
    return () => { cancelled = true; };
  }, []);

  const q = query.trim().toLowerCase();
  const total = catalog.skills.length + catalog.mcp.length + catalog.plugins.length;
  const match = (item) => !q || [item.name, item.id, item.description].some((v) => String(v || "").toLowerCase().includes(q));

  const groups = useMemo(() => GROUPS.map((g) => ({
    ...g,
    items: (catalog[g.key] || []).filter(match)
  })), [catalog, q]);

  return (
    <div className={"bot-mounts" + (compact ? " compact" : "")}>
      {total > 6 && (
        <label className="bot-mounts-search">
          <Search size={13} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索技能、MCP、插件" aria-label="搜索可挂载的能力" />
        </label>
      )}
      {groups.map((g) => {
        const Icon = g.Icon;
        const enabled = new Set(value?.[g.field] || []);
        const all = catalog[g.key] || [];
        const onCount = all.filter((item) => enabled.has(item.id)).length;
        return (
          <div key={g.key} className="bot-mount-group" data-mount-group={g.key}>
            <div className="bot-mount-head">
              <Icon size={14} />
              <span>{g.label}</span>
              <small>{onCount}/{all.length}</small>
            </div>
            {loaded && all.length === 0 && <div className="bot-mount-empty">暂无{g.label}</div>}
            {loaded && all.length > 0 && g.items.length === 0 && <div className="bot-mount-empty">没有匹配的{g.label}</div>}
            {g.items.map((item) => {
              const checked = enabled.has(item.id);
              let meta = "";
              if (g.key === "mcp") meta = mcpStatus(item) + " · " + ((item.runtime?.tools || []).length) + " 个工具";
              if (g.key === "plugins") meta = (item.tools || []).length + " 个工具" + (item.enabled === false ? " · 已全局停用" : "");
              if (g.key === "skills" && item.description) meta = item.description;
              return (
                <div key={item.id} className="bot-mount-row">
                  <span className="bot-mount-text">
                    <span className="bot-mount-name">{item.logo && <img src={item.logo} alt="" width={18} height={18} style={{ verticalAlign: "middle", marginRight: 6 }} />}{item.name}</span>
                    {meta && <small title={meta}>{meta}</small>}
                  </span>
                  <button type="button" role="switch" aria-checked={checked}
                    aria-label={(checked ? "停用" : "启用") + g.label + " " + item.name}
                    className={"bsp-switch " + (checked ? "on" : "")}
                    onClick={() => onToggle(g.field, item.id, !checked)}><span /></button>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

export function toggleMount(list, id, on) {
  const set = new Set(list || []);
  if (on) set.add(id);
  else set.delete(id);
  return [...set];
}
