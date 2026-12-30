
import React, { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Plus, Search } from "lucide-react";
import BotAvatar from "./BotAvatar.jsx";

export default function BotPanel({
  bots, botPreviews = {}, primaryBotId, activeBotId,
  onSelectBot, onCreateBot, collapsedList, onToggleList, onBotContextMenu
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => bots.filter((b) => !q || b.name.toLowerCase().includes(q)), [bots, q]);
  const primaryBot = filtered.find((b) => b.id === primaryBotId);
  const rest = filtered.filter((b) => b.id !== primaryBot?.id);
  const listOpen = !collapsedList;

  return (
    <section className="bot-panel bot-panel-embedded" aria-label="Bot 列表">
      <div className="bot-panel-head">
        <button className="bot-collapse-pill" onClick={onToggleList} aria-expanded={listOpen} title={listOpen ? "收起 Bot 列表" : "展开 Bot 列表"}>
          <span>Bot</span>
          {listOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        <div className="bot-panel-head-actions">
          <button className="bot-add-btn" title="新建智能体" aria-label="新建智能体" onClick={onCreateBot}><Plus size={18} /></button>
        </div>
      </div>
      {listOpen && (
        <>
          <label className="bot-search">
            <Search size={14} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索 Bot" aria-label="搜索 Bot" />
          </label>
          <div className="bots-list">
            {primaryBot && (
              <button
                className={"bot-featured " + (activeBotId === primaryBot.id ? "active" : "")}
                onClick={() => onSelectBot(primaryBot.id)}
                onContextMenu={(e) => { if (onBotContextMenu) { e.preventDefault(); onBotContextMenu(primaryBot.id, e.clientX, e.clientY); } }}
                title={primaryBot.name + "（主要智能体）"}
              >
                <BotAvatar bot={primaryBot} size={64} primary />
                <span className="bot-featured-name">{primaryBot.name}</span>
              </button>
            )}
            {rest.map((bot) => {
              const preview = botPreviews[bot.id]?.text || bot.description || "暂无消息";
              return (
                <button
                  key={bot.id}
                  className={"bot-row " + (activeBotId === bot.id ? "active" : "")}
                  onClick={() => onSelectBot(bot.id)}
                  onContextMenu={(e) => { if (onBotContextMenu) { e.preventDefault(); onBotContextMenu(bot.id, e.clientX, e.clientY); } }}
                  title={bot.name + "：" + preview}
                >
                  <BotAvatar bot={bot} size={40} />
                  <span className="bot-row-text">
                    <span className="bot-row-name">{bot.name}</span>
                    <span className="bot-row-preview">{preview}</span>
                  </span>
                </button>
              );
            })}
            {filtered.length === 0 && <div className="bot-empty">没有匹配的 Bot</div>}
          </div>
        </>
      )}
    </section>
  );
}
