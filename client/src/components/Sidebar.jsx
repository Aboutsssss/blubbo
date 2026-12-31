import { UserAvatar } from "./BotAvatar.jsx";
import React, { useState } from "react";
import { conversationMenu, requestDeleteConversation, archiveConversation } from "./ConversationActions.jsx";
import BotAvatar from "./BotAvatar.jsx";
import BotPanel from "./BotPanel.jsx";
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderPlus,
  MessageSquare,
  Moon,
  Pencil,
  Plus,
  Search,
  Settings,
  Sun,
  Trash2,
  FolderInput,
  Archive,
  Users,
  GraduationCap,
  Plug,
  Calendar,
  FolderOpen,
  UserRound,
  CircleHelp,
  Info,
  LayoutGrid
} from "lucide-react";

const FOLDER_COLORS = ["#6366f1", "#10b981", "#f59e0b", "#ec4899", "#06b6d4", "#8b5cf6"];

export default function Sidebar({
  open,
  activePage,
  onNavigate,
  onCloseMobile,
  theme,
  onToggleTheme,
  bots,
  botPreviews = {},
  primaryBotId,
  onCreateBot,
  activeBotId,
  onSelectBot,
  onOpenSettings,
  folders,
  conversations,
  activeConvId,
  searchQuery,
  onSearchChange,
  onSelectConv,
  onNewConv,
  onRenameConv,
  onDeleteConv,
  onMoveConv,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  localName,
  botListCollapsed,
  onToggleBotList,
  onBotContextMenu
}) {
  const [collapsed, setCollapsed] = useState({});
  const [dragOverFolder, setDragOverFolder] = useState(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderColor, setNewFolderColor] = useState(FOLDER_COLORS[0]);
  const [movingConvId, setMovingConvId] = useState(null);
  const [accountOpen, setAccountOpen] = useState(false);

  const toggleFolder = (id) => {
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCreateFolderSubmit = async (e) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    await onCreateFolder({ name: newFolderName.trim(), color: newFolderColor });
    setNewFolderName("");
    setCreatingFolder(false);
  };

  const handleDragStart = (e, convId) => {
    e.dataTransfer.setData("text/plain", convId);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDropOnFolder = async (e, folderId) => {
    e.preventDefault();
    setDragOverFolder(null);
    const convId = e.dataTransfer.getData("text/plain");
    if (convId) {
      await onMoveConv(convId, folderId);
    }
  };

  const botMap = Object.fromEntries(bots.map((b) => [b.id, b]));
  const primaryBot = bots.find((b) => b.id === primaryBotId);
  const unfiledConvs = conversations.filter((c) => !c.folderId || !folders.some((f) => f.id === c.folderId));

  const renderConvItem = (conv) => {
    const bot = botMap[conv.botId];
    return (
      <div
        key={conv.id}
        className={`conv-item ${activeConvId === conv.id ? "active" : ""}`}
        data-conversation-id={conv.id}
        onContextMenu={conversationMenu(conv)}
        draggable
        onDragStart={(e) => handleDragStart(e, conv.id)}
        onClick={() => {
          onSelectConv(conv.id);
          onCloseMobile?.();
        }}
      >
        <span style={{ fontSize: 13, flexShrink: 0 }} title={bot?.name || ""}>
          {bot ? <BotAvatar bot={bot} size={18} /> : "💬"}
        </span>
        <span className="conv-title" title={conv.title}>{conv.title || "新对话"}</span>
        <div className="conv-actions" onClick={(e) => e.stopPropagation()}>
          <button
            className="icon-btn"
            style={{ width: 22, height: 22 }}
            title="归档"
            aria-label="归档对话"
            onClick={() => { archiveConversation(conv).catch((err) => window.alert(err.message)); }}
          >
            <Archive size={13} />
          </button>
          <button
            className="icon-btn"
            style={{ width: 22, height: 22 }}
            title="移动到文件夹"
            onClick={() => setMovingConvId(movingConvId === conv.id ? null : conv.id)}
          >
            <FolderInput size={13} />
          </button>
          <button
            className="icon-btn"
            style={{ width: 22, height: 22 }}
            title="重命名对话"
            onClick={() => {
              const name = window.prompt("重命名对话", conv.title || "");
              if (name && name.trim()) onRenameConv(conv.id, name.trim());
            }}
          >
            <Pencil size={13} />
          </button>
          <button
            className="icon-btn danger"
            style={{ width: 22, height: 22 }}
            title="删除对话"
            onClick={() => {
              requestDeleteConversation(conv);
            }}
          >
            <Trash2 size={13} />
          </button>
        </div>
        {movingConvId === conv.id && (
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              position: "absolute",
              right: 8,
              top: 34,
              zIndex: 40,
              background: "var(--bg-card)",
              border: "1px solid var(--border-strong)",
              borderRadius: 8,
              padding: 4,
              boxShadow: "var(--shadow)",
              minWidth: 140
            }}
          >
            <div style={{ fontSize: 11, color: "var(--text-dim)", padding: "3px 8px" }}>移动到文件夹</div>
            <button
              className="bot-item"
              style={{ padding: "5px 8px", fontSize: 12 }}
              onClick={() => { onMoveConv(conv.id, null); setMovingConvId(null); }}
            >
              未分类
            </button>
            {folders.map((f) => (
              <button
                key={f.id}
                className="bot-item"
                style={{ padding: "5px 8px", fontSize: 12 }}
                onClick={() => { onMoveConv(conv.id, f.id); setMovingConvId(null); }}
              >
                <span className="folder-dot" style={{ background: f.color }} />
                <span>{f.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside className={`sidebar ${open ? "open" : ""}`}>
      <div className="sidebar-header">
        <div className="brand"><img className="brand-logo brand-seal" src="/icons/seal-64.png" alt="" /><span>Blubbo</span></div>
      </div>

      <div className="sidebar-scroll">
      <nav className="main-nav left-nav" aria-label="主导航">
        <button className="main-nav-item" data-nav="new" onClick={() => { onNewConv(null); onCloseMobile?.(); }}>
          <Plus size={16} strokeWidth={1.6}/><span>新建会话</span>
        </button>
        {[
          ["groups", "蜂巢", Users],
          ["skills", "技能", GraduationCap],
          ["mcp", "MCP", Plug],
          ["tasks", "自动化", Calendar],
          ["files", "文件", FolderOpen]
        ].map(([id, label, Icon]) => (
          <button key={id} data-nav={id} className={"main-nav-item " + (activePage === id ? "active" : "")}
            aria-current={activePage === id ? "page" : undefined}
            onClick={() => { onNavigate(id); onCloseMobile?.(); }}>
            <Icon size={16} strokeWidth={1.6}/><span>{label}</span>
          </button>
        ))}
      </nav>

      <BotPanel
        bots={bots}
        botPreviews={botPreviews}
        primaryBotId={primaryBotId}
        activeBotId={activeBotId}
        collapsedList={botListCollapsed}
        onToggleList={onToggleBotList}
        onSelectBot={(id) => { onSelectBot(id); onCloseMobile?.(); }}
        onCreateBot={() => { onCreateBot(); onCloseMobile?.(); }}
        onBotContextMenu={onBotContextMenu}
      />

      {/* New Chat & Folder Row */}
      <div className="new-chat-row folder-toolbar">
        <span className="folder-toolbar-label">会话</span>
        <button className="icon-btn" title="新建聊天文件夹" aria-label="新建聊天文件夹" onClick={() => setCreatingFolder((v) => !v)}>
          <FolderPlus size={15} />
        </button>
      </div>

      {creatingFolder && (
        <form onSubmit={handleCreateFolderSubmit} style={{ padding: "4px 12px 8px", display: "flex", flexDirection: "column", gap: 6 }}>
          <input
            className="text-input"
            placeholder="输入文件夹名称…"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            autoFocus
          />
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", gap: 5 }}>
              {FOLDER_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setNewFolderColor(c)}
                  style={{
                    width: 16,
                    height: 16,
                    borderRadius: "50%",
                    background: c,
                    border: newFolderColor === c ? "2px solid var(--text)" : "none",
                    cursor: "pointer"
                  }}
                />
              ))}
            </div>
            <div style={{ display: "flex", gap: 4 }}>
              <button type="button" className="btn btn-sm" onClick={() => setCreatingFolder(false)}>取消</button>
              <button type="submit" className="btn btn-primary btn-sm">创建</button>
            </div>
          </div>
        </form>
      )}

      {/* Folders & Conversations */}
      <div className="conversations-scroll">
        {folders.map((folder) => {
          const items = conversations.filter((c) => c.folderId === folder.id);
          const isCollapsed = Boolean(collapsed[folder.id]);
          return (
            <div
              key={folder.id}
              className={`folder-block ${dragOverFolder === folder.id ? "drag-over" : ""}`}
              onDragOver={(e) => { e.preventDefault(); setDragOverFolder(folder.id); }}
              onDragLeave={() => setDragOverFolder(null)}
              onDrop={(e) => handleDropOnFolder(e, folder.id)}
            >
              <div className="folder-header" onClick={() => toggleFolder(folder.id)}>
                {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                <span className="folder-dot" style={{ background: folder.color || "#6366f1" }} />
                <Folder size={13} />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {folder.name}
                </span>
                <span className="folder-count">{items.length}</span>
                <div className="folder-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    className="icon-btn"
                    style={{ width: 20, height: 20 }}
                    title="在此文件夹新建对话"
                    onClick={() => onNewConv(folder.id)}
                  >
                    <Plus size={12} />
                  </button>
                  <button
                    className="icon-btn"
                    style={{ width: 20, height: 20 }}
                    title="重命名文件夹"
                    onClick={() => {
                      const name = window.prompt("重命名文件夹", folder.name);
                      if (name && name.trim()) onRenameFolder(folder.id, name.trim());
                    }}
                  >
                    <Pencil size={12} />
                  </button>
                  <button
                    className="icon-btn danger"
                    style={{ width: 20, height: 20 }}
                    title="删除文件夹"
                    onClick={() => {
                      if (window.confirm(`删除文件夹「${folder.name}」？（里面的对话将移至未分类）`)) {
                        onDeleteFolder(folder.id);
                      }
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
              {!isCollapsed && (
                <div>
                  {items.length === 0 ? (
                    <div style={{ fontSize: 11.5, color: "var(--text-dim)", padding: "4px 18px 6px" }}>
                      拖拽对话到这里归类
                    </div>
                  ) : (
                    items.map(renderConvItem)
                  )}
                </div>
              )}
            </div>
          );
        })}

        {/* Unfiled conversations */}
        <div
          className={`folder-block ${dragOverFolder === "__unfiled__" ? "drag-over" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setDragOverFolder("__unfiled__"); }}
          onDragLeave={() => setDragOverFolder(null)}
          onDrop={(e) => handleDropOnFolder(e, null)}
        >
          <div className="folder-header" onClick={() => toggleFolder("__unfiled__")}>
            {collapsed.__unfiled__ ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
            <MessageSquare size={13} />
            <span>未分类对话</span>
            <span className="folder-count">{unfiledConvs.length}</span>
          </div>
          {!collapsed.__unfiled__ && (
            <div>
              {unfiledConvs.length === 0 ? (
                <div style={{ fontSize: 11.5, color: "var(--text-dim)", padding: "4px 18px" }}>
                  暂无对话
                </div>
              ) : (
                unfiledConvs.map(renderConvItem)
              )}
            </div>
          )}
        </div>
      </div>

      </div>

      <div className="sidebar-footer account-footer">
        {accountOpen && (
          <div className="account-menu" role="menu">
            <div className="account-menu-head">
              <div className="account-avatar"><UserAvatar size="100%" fallback={(localName || "本").slice(0, 1)} /></div>
              <div>
                <strong>{localName || "本地用户"}</strong>
                <div className="ws-muted">本地模式 · 无需登录</div>
              </div>
            </div>
            <button role="menuitem" onClick={() => { setAccountOpen(false); onOpenSettings("profile"); }}><UserRound size={15}/>个人资料</button>
            <button role="menuitem" onClick={() => { setAccountOpen(false); onOpenSettings("general"); }}><Settings size={15}/>设置</button>
            <button role="menuitem" onClick={() => { setAccountOpen(false); onOpenSettings("help"); }}><CircleHelp size={15}/>帮助</button>
            <button role="menuitem" onClick={() => { setAccountOpen(false); onOpenSettings("about"); }}><Info size={15}/>关于</button>
          </div>
        )}
        <button className="account-row" aria-haspopup="menu" aria-expanded={accountOpen} onClick={() => setAccountOpen((v) => !v)}>
          <span className="account-avatar"><UserAvatar size="100%" fallback={(localName || "本").slice(0, 1)} /></span>
          <span className="account-name">{localName || "本地用户"}</span>
          <span className="account-grid" aria-hidden="true"><LayoutGrid size={15}/></span>
        </button>
      </div>
    </aside>
  );
}
