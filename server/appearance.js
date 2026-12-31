import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DATA_DIR } from "./store.js";
import { gateAppWrite } from "./agent-tools.js";

const APPEARANCE_FILE = () => path.join(DATA_DIR, "appearance.json");
const SKINS_DIR = () => path.join(DATA_DIR, "skins");
const BG_DIR = () => path.join(DATA_DIR, "backgrounds");
export const CSS_LIMIT = 32 * 1024;

export const BUILTIN_BACKGROUNDS = [
  { id: "mountains", name: "山峦", file: "mountains.webp" },
  { id: "forest", name: "森林", file: "forest.webp" },
  { id: "sea", name: "海", file: "sea.webp" },
  { id: "mist", name: "晨雾", file: "mist.webp" },
  { id: "stars", name: "星空", file: "stars.webp" },
  { id: "paper", name: "纸纹", file: "paper.webp" }
];

export const ACCENTS = [
  { id: "blue", name: "蓝", color: "#2563eb" },
  { id: "violet", name: "紫", color: "#7c3aed" },
  { id: "pink", name: "粉", color: "#db2777" },
  { id: "red", name: "红", color: "#dc2626" },
  { id: "orange", name: "橙", color: "#ea580c" },
  { id: "yellow", name: "黄", color: "#ca8a04" },
  { id: "green", name: "绿", color: "#16a34a" },
  { id: "cyan", name: "青", color: "#0891b2" }
];

const palette = (accent, background, surface, elevated, text, muted, border, extra = {}) =>
  ({ accent, background, surface, elevated, text, muted, border, ...extra });

export const BUILTIN_SKINS = [
  { id: "default", name: "默认", description: "Blubbo 灰白界面", builtin: true, light: null, dark: null, customCSS: "" },
  { id: "classic", name: "经典", description: "经典 Hermes：深色为海军蓝配金色，浅色为羊皮纸配金褐色", builtin: true,
    light: palette("#8a6d1f", "#fbf6e8", "#fffdf5", "#f3ead2", "#1b2440", "#5f5a48", "#e2d5b0"),
    dark: palette("#e6c35c", "#0f1730", "#182244", "#131c3a", "#f6edd0", "#b9b193", "#2c3a66"), customCSS: "" },
  { id: "mono", name: "单色", description: "纯灰阶，没有彩色", builtin: true,
    light: palette("#3a3a3a", "#f4f4f4", "#ffffff", "#ebebeb", "#1a1a1a", "#5a5a5a", "#d6d6d6"),
    dark: palette("#c9d1d9", "#111111", "#1b1b1b", "#161616", "#d6d6d6", "#9a9a9a", "#3a3a3a"), customCSS: "" },
  { id: "slate", name: "冷蓝", description: "冷静的蓝色调，适合开发", builtin: true,
    light: palette("#2f55d4", "#f3f6fc", "#ffffff", "#e9eef9", "#16203a", "#52607d", "#d5deef"),
    dark: palette("#6f8cff", "#0f1629", "#17203a", "#131b31", "#dbe4ff", "#9aa8cc", "#2a3658"), customCSS: "" },
  { id: "warm", name: "暖阳", description: "暖棕与奶油色，柔和的纸张质感", builtin: true,
    light: palette("#9a5b2e", "#fbf5ec", "#fffaf3", "#f4eadb", "#3b2a1e", "#7a6452", "#e6d6c2"),
    dark: palette("#e0a066", "#221a15", "#2d231c", "#281f19", "#f3e6d6", "#c2ad99", "#46372c"), customCSS: "" },
  { id: "lavender", name: "淡紫 Interface", description: "淡紫：柔和的淡紫灰背景、白色卡片，靛蓝与浅粉色点缀", builtin: true,
    light: palette("#5756b1", "#f5f7fb", "#ffffff", "#fdfdfe", "#25263f", "#6d6b86", "#e5e6f2"),
    dark: palette("#aaa5f0", "#17172b", "#22223c", "#1c1c33", "#eeedfa", "#b0aecb", "#38385a"),
    customCSS: "html:root[data-skin=\"lavender\"] {\n  --lav-soft: 0 10px 30px rgba(112,108,178,.10), 0 2px 8px rgba(112,108,178,.04);\n  --lav-lift: 0 18px 55px rgba(87,86,177,.20), 0 4px 14px rgba(87,86,177,.08);\n  --lav-selected: #f2e4eb;\n  --lav-pink: #e7bdd2;\n  --lav-wash: radial-gradient(ellipse at 0% 0%, rgba(199,239,248,.50) 0%, rgba(199,239,248,0) 30%), radial-gradient(ellipse at 100% 100%, rgba(240,218,230,.75) 0%, rgba(240,218,230,0) 38%), radial-gradient(ellipse at 100% 0%, rgba(223,224,242,.48) 0%, rgba(223,224,242,0) 35%);\n  --shadow: 0 10px 30px rgba(112,108,178,.12);\n  --user-bubble: #f2e4eb;\n  --bg-hover: #eeeff8;\n  --bg-active: #f2e4eb;\n  --code-bg: #f0f1f8;\n  --text-dim: #77758f;\n  accent-color: var(--accent);\n}\nhtml:root[data-skin=\"lavender\"][data-theme=\"dark\"] {\n  --lav-soft: 0 10px 30px rgba(8,7,25,.28), 0 2px 8px rgba(8,7,25,.16);\n  --lav-lift: 0 18px 55px rgba(8,7,25,.48), 0 4px 14px rgba(8,7,25,.25);\n  --lav-selected: #453752;\n  --lav-pink: #e7bdd2;\n  --lav-wash: radial-gradient(ellipse at 0% 0%, rgba(61,116,151,.20) 0%, rgba(61,116,151,0) 42%), radial-gradient(ellipse at 100% 100%, rgba(177,112,158,.18) 0%, rgba(177,112,158,0) 45%), radial-gradient(ellipse at 100% 0%, rgba(87,86,177,.22) 0%, rgba(87,86,177,0) 35%);\n  --shadow: 0 10px 30px rgba(8,7,25,.32);\n  --user-bubble: #453752;\n  --bg-hover: #2b2b49;\n  --bg-active: #453752;\n  --code-bg: #131325;\n  --text-dim: #aaa8c4;\n}\nhtml:root[data-skin=\"lavender\"]:not([data-bg]) .workspace-root,\nhtml:root[data-skin=\"lavender\"]:not([data-bg]) .main-area,\nhtml:root[data-skin=\"lavender\"]:not([data-bg]) .app-header,\nhtml:root[data-skin=\"lavender\"]:not([data-bg]) .status-bar { background-color: var(--bg) !important; background-image: var(--lav-wash) !important; background-attachment: fixed !important; }\nhtml:root[data-skin=\"lavender\"]:not([data-bg]) .app-shell { background: transparent !important; }\nhtml:root[data-skin=\"lavender\"]:not([data-bg]) .sidebar { background-color: var(--bg-elevated) !important; background-image: var(--lav-wash) !important; background-attachment: fixed !important; }\nhtml:root[data-skin=\"lavender\"] .sidebar { border-right-color: var(--border) !important; --bot-text: var(--text); --bot-muted: var(--text-muted); --bot-add-bg: var(--bg-card); --bot-active: var(--lav-selected); --bot-hover: var(--bg-hover); }\nhtml:root[data-skin=\"lavender\"][data-bg=\"chat\"] .app-header,\nhtml:root[data-skin=\"lavender\"][data-bg=\"chat\"] .sidebar,\nhtml:root[data-skin=\"lavender\"][data-bg=\"chat\"] .status-bar { background-color: var(--bg-elevated) !important; }\nhtml:root[data-skin=\"lavender\"][data-bg=\"app\"] .app-header,\nhtml:root[data-skin=\"lavender\"][data-bg=\"app\"] .status-bar { background-color: transparent !important; }\nhtml:root[data-skin=\"lavender\"] .app-header,\nhtml:root[data-skin=\"lavender\"] .status-bar,\nhtml:root[data-skin=\"lavender\"] .sidebar-header,\nhtml:root[data-skin=\"lavender\"] .sidebar-footer { border-color: var(--border) !important; }\nhtml:root[data-skin=\"lavender\"] .main-area.has-floating-nav { --chat-fade-bg: transparent; }\nhtml:root[data-skin=\"lavender\"] .hero-title { color: var(--text) !important; }\nhtml:root[data-skin=\"lavender\"] .hero-subtitle { color: var(--text-muted) !important; }\nhtml:root[data-skin=\"lavender\"] .bot-row.active,\nhtml:root[data-skin=\"lavender\"] .main-nav-item.active,\nhtml:root[data-skin=\"lavender\"] .conv-item.active,\nhtml:root[data-skin=\"lavender\"] .bot-item.active,\nhtml:root[data-skin=\"lavender\"] .settings-hub-item.active,\nhtml:root[data-skin=\"lavender\"] .settings-nav-item.active,\nhtml:root[data-skin=\"lavender\"] .slash-item.active,\nhtml:root[data-skin=\"lavender\"] .skin-command-item.active,\nhtml:root[data-skin=\"lavender\"] .bot-header-row.current,\nhtml:root[data-skin=\"lavender\"] .ws-tabs .active,\nhtml:root[data-skin=\"lavender\"] .group-list-item.active,\nhtml:root[data-skin=\"lavender\"] .slash-chip { background: var(--lav-selected) !important; color: var(--text) !important; border-radius: 12px; }\nhtml:root[data-skin=\"lavender\"] .bot-row.active *,\nhtml:root[data-skin=\"lavender\"] .main-nav-item.active *,\nhtml:root[data-skin=\"lavender\"] .conv-item.active .conv-title { color: var(--text); }\nhtml:root[data-skin=\"lavender\"] .slash-chip { border-color: transparent !important; }\nhtml:root[data-skin=\"lavender\"] .bot-row:hover,\nhtml:root[data-skin=\"lavender\"] .main-nav-item:hover { --bot-hover: var(--bg-hover); }\nhtml:root[data-skin=\"lavender\"] .msg-bubble,\nhtml:root[data-skin=\"lavender\"] .tool-card,\nhtml:root[data-skin=\"lavender\"] .settings-card,\nhtml:root[data-skin=\"lavender\"] .settings-group-card,\nhtml:root[data-skin=\"lavender\"] .ap-section,\nhtml:root[data-skin=\"lavender\"] .ap-skin-card,\nhtml:root[data-skin=\"lavender\"] .pet-card,\nhtml:root[data-skin=\"lavender\"] .pet-progress-card,\nhtml:root[data-skin=\"lavender\"] .pet-settings .settings-card { background: var(--bg-card) !important; color: var(--text); border-color: var(--border) !important; border-radius: 18px; box-shadow: var(--lav-soft); }\nhtml:root[data-skin=\"lavender\"] .msg-row.user .msg-bubble,\nhtml:root[data-skin=\"lavender\"] .group-message.user .msg-bubble { background: var(--user-bubble) !important; border-color: transparent !important; box-shadow: none; }\nhtml:root[data-skin=\"lavender\"] .ap-skin-card.active,\nhtml:root[data-skin=\"lavender\"] .pet-card.selected { border-color: var(--accent) !important; box-shadow: 0 0 0 1px var(--accent), var(--lav-soft); }\nhtml:root[data-skin=\"lavender\"] .composer-box { background: var(--bg-card) !important; border-color: var(--border) !important; border-radius: 20px; box-shadow: var(--lav-soft); }\nhtml:root[data-skin=\"lavender\"] .composer-box:focus-within { border-color: var(--accent) !important; box-shadow: 0 0 0 3px var(--accent-soft), var(--lav-soft); }\nhtml:root[data-skin=\"lavender\"] .composer-textarea,\nhtml:root[data-skin=\"lavender\"] .text-input,\nhtml:root[data-skin=\"lavender\"] .textarea-input,\nhtml:root[data-skin=\"lavender\"] .select-input { color: var(--text); }\nhtml:root[data-skin=\"lavender\"] .composer-textarea::placeholder { color: var(--text-dim); opacity: 1; }\nhtml:root[data-skin=\"lavender\"] .text-input,\nhtml:root[data-skin=\"lavender\"] .textarea-input,\nhtml:root[data-skin=\"lavender\"] .select-input { background: var(--bg-card); border-color: var(--border); border-radius: 12px; }\nhtml:root[data-skin=\"lavender\"] .bot-search { background: var(--bg-card); border-radius: 14px; border-color: var(--border); }\nhtml:root[data-skin=\"lavender\"] .text-input:focus,\nhtml:root[data-skin=\"lavender\"] .textarea-input:focus,\nhtml:root[data-skin=\"lavender\"] .select-input:focus,\nhtml:root[data-skin=\"lavender\"] .search-box input:focus,\nhtml:root[data-skin=\"lavender\"] .bot-search:focus-within { border-color: var(--accent) !important; box-shadow: 0 0 0 3px var(--accent-soft); }\nhtml:root[data-skin=\"lavender\"] :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }\nhtml:root[data-skin=\"lavender\"] .btn { border-radius: 12px; }\nhtml:root[data-skin=\"lavender\"] .btn-primary { background: var(--accent); border-color: var(--accent); color: var(--accent-contrast); }\nhtml:root[data-skin=\"lavender\"] .ap-seg { border-radius: 12px; background: var(--bg-elevated); }\nhtml:root[data-skin=\"lavender\"] .bsp-switch,\nhtml:root[data-skin=\"lavender\"] .memory-switch { background: var(--border-strong); }\nhtml:root[data-skin=\"lavender\"] .bsp-switch.on,\nhtml:root[data-skin=\"lavender\"] .memory-switch.on { background: var(--accent); }\nhtml:root[data-skin=\"lavender\"] input[type=\"range\"],\nhtml:root[data-skin=\"lavender\"] input[type=\"checkbox\"],\nhtml:root[data-skin=\"lavender\"] input[type=\"radio\"] { accent-color: var(--accent); }\nhtml:root[data-skin=\"lavender\"] .link-btn { color: var(--accent); }\nhtml:root[data-skin=\"lavender\"] .ap-swatch-default { background: var(--bg-card); }\nhtml:root[data-skin=\"lavender\"] .settings-modal-backdrop { background: rgba(48,45,95,.25); }\nhtml:root[data-skin=\"lavender\"] .settings-modal,\nhtml:root[data-skin=\"lavender\"] .settings-modal .settings-hub { background-color: var(--bg) !important; color: var(--text); }\nhtml:root[data-skin=\"lavender\"] .settings-modal { border-radius: 24px; box-shadow: var(--lav-lift); border: 1px solid var(--border); }\nhtml:root[data-skin=\"lavender\"] .settings-modal .settings-hub { background-image: var(--lav-wash); }\nhtml:root[data-skin=\"lavender\"] .settings-hub-nav { background: var(--bg-elevated); border-right-color: var(--border); --bot-active: var(--lav-selected); --bot-hover: var(--bg-hover); --bot-text: var(--text); }\nhtml:root[data-skin=\"lavender\"] .settings-hub-item:hover { background: var(--bg-hover); }\nhtml:root[data-skin=\"lavender\"] .settings-hub-item.active { background: var(--lav-selected) !important; color: var(--text) !important; }\nhtml:root[data-skin=\"lavender\"] .slash-panel,\nhtml:root[data-skin=\"lavender\"] .skin-command-menu,\nhtml:root[data-skin=\"lavender\"] .composer-popover,\nhtml:root[data-skin=\"lavender\"] .bot-header-dropdown,\nhtml:root[data-skin=\"lavender\"] .pet-menu,\nhtml:root[data-skin=\"lavender\"] .header-popover,\nhtml:root[data-skin=\"lavender\"] .user-menu { background: var(--bg-card) !important; color: var(--text) !important; border-color: var(--border) !important; border-radius: 18px; box-shadow: var(--lav-lift); }\nhtml:root[data-skin=\"lavender\"] .composer-popover button,\nhtml:root[data-skin=\"lavender\"] .pet-menu button { color: var(--text); }\nhtml:root[data-skin=\"lavender\"] .composer-popover button:hover,\nhtml:root[data-skin=\"lavender\"] .model-option.selected,\nhtml:root[data-skin=\"lavender\"] .pet-menu button:hover,\nhtml:root[data-skin=\"lavender\"] .bot-header-row:hover,\nhtml:root[data-skin=\"lavender\"] .bot-header-dropdown button:hover { background: var(--bg-hover) !important; }\nhtml:root[data-skin=\"lavender\"] .bot-header-pill,\nhtml:root[data-skin=\"lavender\"] .bot-header-pill:hover,\nhtml:root[data-skin=\"lavender\"] .bot-header-pill.open { background: var(--bg-card) !important; color: var(--text) !important; border-color: var(--border) !important; box-shadow: var(--lav-soft); --avatar-badge-ring: var(--bg-card); }\nhtml:root[data-skin=\"lavender\"] .chat-floating-nav .bot-header-pill { text-shadow: none; }\nhtml:root[data-skin=\"lavender\"] .bot-header-pill svg,\nhtml:root[data-skin=\"lavender\"] .bot-header-pill-chevron,\nhtml:root[data-skin=\"lavender\"] .bot-header-count,\nhtml:root[data-skin=\"lavender\"] .bot-header-desc { color: var(--text-muted); }\nhtml:root[data-skin=\"lavender\"] .bot-header-search,\nhtml:root[data-skin=\"lavender\"] .bot-header-members > span { background: var(--bg) !important; color: var(--text); border-color: var(--border); }\nhtml:root[data-skin=\"lavender\"] .bot-header-dropdown .bot-header-footer { border-color: var(--border); }\nhtml:root[data-skin=\"lavender\"] .sidebar .blob-primary-badge { --avatar-badge-ring: var(--bg-elevated); }\nhtml:root[data-skin=\"lavender\"] .desktop-pet .pet-bubble.pet-chat-bubble { background: var(--bg-card) !important; color: var(--text) !important; border-color: var(--border) !important; border-radius: 20px; box-shadow: var(--lav-lift); }\nhtml:root[data-skin=\"lavender\"] .pet-chat > .pet-chat-head { border-bottom-color: var(--border); }\nhtml:root[data-skin=\"lavender\"] .pet-chat-head span,\nhtml:root[data-skin=\"lavender\"] .pet-chat-head-actions button,\nhtml:root[data-skin=\"lavender\"] .pet-chat-empty { color: var(--text-muted); }\nhtml:root[data-skin=\"lavender\"] .pet-chat-head-actions button:hover { background: var(--bg-hover); color: var(--text); }\nhtml:root[data-skin=\"lavender\"] .pet-reply,\nhtml:root[data-skin=\"lavender\"] .pet-msg.from-bot { background: var(--bg); color: var(--text); border-color: var(--border); }\nhtml:root[data-skin=\"lavender\"] .pet-msg.from-user { background: var(--user-bubble); color: var(--text); }\nhtml:root[data-skin=\"lavender\"] .pet-chat-row input,\nhtml:root[data-skin=\"lavender\"] .pet-chat-bubble .pet-chat-row input { background: var(--bg); color: var(--text); border-color: var(--border); }\nhtml:root[data-skin=\"lavender\"] .pet-chat-bubble .pet-chat-row input:focus,\nhtml:root[data-skin=\"lavender\"] .pet-chat-row input:focus { border-color: var(--accent); outline: none; box-shadow: 0 0 0 2px var(--accent-soft); }\nhtml:root[data-skin=\"lavender\"] .pet-chat-row button { background: var(--accent); color: var(--accent-contrast); }\nhtml:root[data-skin=\"lavender\"] .pet-settings-hint,\nhtml:root[data-skin=\"lavender\"] .pet-settings-row-hint,\nhtml:root[data-skin=\"lavender\"] .pet-settings .settings-row-hint,\nhtml:root[data-skin=\"lavender\"] .pet-card-meta { color: var(--text-muted); }\nhtml:root[data-skin=\"lavender\"] .pet-settings-warn,\nhtml:root[data-skin=\"lavender\"] .pet-card-current { background: var(--bg); color: var(--text); border-color: var(--border); }\nhtml:root[data-skin=\"lavender\"] .pet-settings-notice { color: var(--text-muted); }\nhtml:root[data-skin=\"lavender\"] .pet-settings .settings-row { border-bottom-color: var(--border); }\nhtml:root[data-skin=\"lavender\"] .seg button.active,\nhtml:root[data-skin=\"lavender\"] .effort-row button.active,\nhtml:root[data-skin=\"lavender\"] .bsp-chips button.active,\nhtml:root[data-skin=\"lavender\"] .plugin-market-chips button.active { background: var(--lav-selected) !important; color: var(--text) !important; }\nhtml:root[data-skin=\"lavender\"] .ap-editor-form,\nhtml:root[data-skin=\"lavender\"] .ap-editor-preview { background: var(--bg-card); color: var(--text); border-color: var(--border); }\nhtml:root[data-skin=\"lavender\"][data-theme=\"light\"]:not([data-bg]) .sidebar { background-color: #fdfdfe !important; background-image: radial-gradient(ellipse at 0% 0%, rgba(199,239,248,.30), rgba(199,239,248,0) 60%) !important; }\nhtml:root[data-skin=\"lavender\"][data-theme=\"dark\"]:not([data-bg]) .sidebar { background-image: none !important; }\nhtml:root[data-skin=\"lavender\"][data-theme=\"light\"] .msg-row.user .msg-bubble,\nhtml:root[data-skin=\"lavender\"][data-theme=\"light\"] .group-message.user .msg-bubble,\nhtml:root[data-skin=\"lavender\"][data-theme=\"light\"] .pet-msg.from-user { background: #f0dae6 !important; color: var(--text); }\nhtml:root[data-skin=\"lavender\"][data-theme=\"dark\"] .msg-row.user .msg-bubble,\nhtml:root[data-skin=\"lavender\"][data-theme=\"dark\"] .group-message.user .msg-bubble,\nhtml:root[data-skin=\"lavender\"][data-theme=\"dark\"] .pet-msg.from-user { background: #453752 !important; color: var(--text); }\nhtml:root[data-skin=\"lavender\"] .composer-box .composer-textarea:focus,\nhtml:root[data-skin=\"lavender\"] .composer-box .composer-textarea:focus-visible,\nhtml:root[data-skin=\"lavender\"] .bot-search input:focus-visible { outline: none !important; box-shadow: none !important; }\nhtml:root[data-skin=\"lavender\"][data-theme=\"light\"] { --bg-hover: #eeeff8 !important; --bg-active: #f2e4eb !important; }\nhtml:root[data-skin=\"lavender\"][data-theme=\"dark\"] { --bg-hover: #2b2b49 !important; --bg-active: #453752 !important; }\n" },
  { id: "forest-campfire", name: "林间篝火", description: "深青松林夜色、雾蓝绿色磨砂面板，篝火橙与深绯红点缀；可上传自己的背景图", builtin: true,
    light: palette("#a84a10", "#d5e3df", "#edf3ef", "#cfdfdb", "#142e2e", "#304d4c", "#a5bfb9"),
    dark: palette("#f3a04d", "#0b2323", "#1a383a", "#122e30", "#f7efdd", "#c9d8d1", "#3c6261"),
    backgroundSlot: true, defaultMode: "dark", customCSS: "" }
];
const BUILTIN_IDS = new Set(BUILTIN_SKINS.map((s) => s.id));
export const FOREST_SKIN_ID = "forest-campfire";

export const DEFAULT_APPEARANCE = {
  skin: "default",
  accent: "",
  mode: "light",
  density: "standard",
  background: { type: "none", id: "", blur: 0, overlay: 45, scope: "chat" },
  fontSize: 100,
  uiMode: "advanced"
};

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const isColor = (v) => typeof v === "string" && (HEX.test(v.trim()) || /^rgba?\([\d\s.,%]+\)$/i.test(v.trim()));
const clamp = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };
const pick = (v, allowed, d) => (allowed.includes(v) ? v : d);

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

export function sanitizeCSS(css) {
  let s = String(css || "");
  const notes = [];
  if (Buffer.byteLength(s, "utf8") > CSS_LIMIT) {
    s = Buffer.from(s, "utf8").subarray(0, CSS_LIMIT).toString("utf8").replace(/\uFFFD+$/, "");
    notes.push("customCSS 超过 32 KiB，已截断");
  }
  const before = s;
  s = s.replace(/@import\b[^;]*(?:;|$)/gi, (m) => (/url\(\s*['"]?\s*(?:https?:)?\/\//i.test(m) || /['"]\s*(?:https?:)?\/\//i.test(m) || /(?:https?:)?\/\//i.test(m) ? "" : m));
  if (s !== before) notes.push("已移除远程 @import");
  const b2 = s;
  s = s.replace(/javascript\s*:/gi, "blocked:");
  s = s.replace(/expression\s*\(/gi, "blocked(");
  s = s.replace(/<\/style/gi, "<\\/style");
  s = s.replace(/@charset[^;]*;/gi, "");
  if (s !== b2) notes.push("已移除不安全的内容");
  return { css: s, notes };
}

// --- Minimal YAML reader (maps, lists, scalars, block strings) ---
function parseScalar(raw) {
  let v = raw.trim();
  if (!v) return "";
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    const q = v[0];
    v = v.slice(1, -1);
    return q === '"' ? v.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\") : v.replace(/''/g, "'");
  }
  v = v.replace(/\s+#.*$/, "");
  if (v === "true") return true;
  if (v === "false") return false;
  if (v === "null" || v === "~") return null;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (v.startsWith("[") && v.endsWith("]")) return v.slice(1, -1).split(",").map((x) => parseScalar(x)).filter((x) => x !== "");
  return v;
}

export function parseYaml(text) {
  const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  const indentOf = (l) => l.match(/^ */)[0].length;
  function skipEmpty() {
    while (i < lines.length && (!lines[i].trim() || /^\s*#/.test(lines[i]) || /^\s*---\s*$/.test(lines[i]))) i++;
  }
  function block(indent, style) {
    const out = [];
    let base = null;
    while (i < lines.length) {
      const l = lines[i];
      if (l.trim() && indentOf(l) < indent) break;
      if (!l.trim()) { out.push(""); i++; continue; }
      if (base === null) base = indentOf(l);
      out.push(l.slice(base));
      i++;
    }
    while (out.length && out[out.length - 1] === "") out.pop();
    return style === ">" ? out.join(" ").trim() : out.join("\n");
  }
  function node(indent) {
    skipEmpty();
    if (i >= lines.length) return null;
    const l = lines[i];
    if (indentOf(l) < indent) return null;
    if (/^\s*-(\s|$)/.test(l)) {
      const arr = [];
      const ind = indentOf(l);
      while (i < lines.length) {
        skipEmpty();
        if (i >= lines.length) break;
        const cur = lines[i];
        if (indentOf(cur) !== ind || !/^\s*-(\s|$)/.test(cur)) break;
        const rest = cur.slice(ind + 1).trim();
        i++;
        if (!rest) arr.push(node(ind + 1));
        else if (/^[^'"\s][^:]*:(\s|$)/.test(rest)) {
          lines.splice(i, 0, " ".repeat(ind + 2) + rest);
          arr.push(node(ind + 2));
        } else arr.push(parseScalar(rest));
      }
      return arr;
    }
    const obj = {};
    const ind = indentOf(l);
    while (i < lines.length) {
      skipEmpty();
      if (i >= lines.length) break;
      const cur = lines[i];
      const ci = indentOf(cur);
      if (ci < ind || /^\s*-(\s|$)/.test(cur)) break;
      if (ci > ind) { i++; continue; }
      const m = cur.trim().match(/^("[^"]+"|'[^']+'|[^:]+):\s*(.*)$/);
      if (!m) { i++; continue; }
      const key = String(parseScalar(m[1]));
      const rest = m[2];
      i++;
      const bm = rest.match(/^([|>])[-+]?\s*$/);
      if (bm) {
        let childIndent = ind + 1;
        for (let j = i; j < lines.length; j++) { if (lines[j].trim()) { childIndent = Math.max(ind + 1, indentOf(lines[j])); break; } }
        obj[key] = block(childIndent, bm[1]);
      } else if (rest === "" || rest.startsWith("#")) {
        skipEmpty();
        if (i < lines.length && (indentOf(lines[i]) > ind || (indentOf(lines[i]) === ind && /^\s*-(\s|$)/.test(lines[i])))) obj[key] = node(indentOf(lines[i]));
        else obj[key] = null;
      } else obj[key] = parseScalar(rest);
    }
    return obj;
  }
  return node(0) || {};
}

export function parseSkinText(text, filename = "") {
  const src = String(text || "").replace(/^\uFEFF/, "");
  if (/\.json$/i.test(filename) || /^\s*\{/.test(src)) return JSON.parse(src);
  return parseYaml(src);
}

const COLOR_KEYS = ["accent", "background", "surface", "elevated", "text", "muted", "border"];

function cleanPalette(p) {
  if (!p || typeof p !== "object") return null;
  const out = {};
  for (const k of COLOR_KEYS) if (isColor(p[k])) out[k] = String(p[k]).trim();
  return Object.keys(out).length ? out : null;
}

// Map Hermes CLI skin colors to GUI palette.
function fromHermesColors(c) {
  if (!c || typeof c !== "object") return null;
  const p = {};
  if (isColor(c.ui_accent)) p.accent = c.ui_accent;
  if (isColor(c.banner_title) && !p.accent) p.accent = c.banner_title;
  if (isColor(c.status_bar_bg)) { p.background = c.status_bar_bg; p.elevated = c.status_bar_bg; }
  if (isColor(c.completion_menu_bg)) p.surface = c.completion_menu_bg;
  if (isColor(c.banner_text)) p.text = c.banner_text;
  else if (isColor(c.prompt)) p.text = c.prompt;
  if (isColor(c.banner_border)) p.border = c.banner_border;
  if (isColor(c.background)) p.background = c.background;
  if (isColor(c.surface)) p.surface = c.surface;
  if (isColor(c.text)) p.text = c.text;
  if (isColor(c.border)) p.border = c.border;
  return Object.keys(p).length ? p : null;
}

function luminance(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
}

export function skinIdFromName(name) {
  const s = String(name || "").trim().toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return s || "skin-" + crypto.randomBytes(3).toString("hex");
}

export function normalizeSkin(raw, { id } = {}) {
  if (!raw || typeof raw !== "object") throw new Error("皮肤内容不是有效的对象");
  const name = String(raw.name || raw.displayName || id || "").trim().slice(0, 60);
  if (!name) throw new Error("皮肤缺少 name");
  const skin = { id: id || skinIdFromName(raw.id || name), name, description: String(raw.description || "").slice(0, 300), builtin: false };
  let light = cleanPalette(raw.light || raw.colors?.light);
  let dark = cleanPalette(raw.dark || raw.colors?.dark);
  if (!light && !dark && raw.colors && typeof raw.colors === "object") {
    const flat = cleanPalette(raw.colors) || fromHermesColors(raw.colors);
    if (flat) {
      const lum = luminance(flat.background);
      if (lum !== null && lum < 0.5) dark = flat; else light = flat;
    }
  }
  skin.light = light;
  skin.dark = dark;
  if (raw.density) skin.density = pick(raw.density, ["standard", "compact"], undefined);
  if (raw.fontSize) skin.fontSize = clamp(raw.fontSize, 80, 150, undefined);
  if (raw.background && typeof raw.background === "object") skin.background = raw.background;
  else if (typeof raw.background === "string") skin.background = { type: "builtin", id: raw.background };
  const { css, notes } = sanitizeCSS(raw.customCSS ?? raw.customCss ?? raw.custom_css ?? "");
  skin.customCSS = css;
  return { skin, notes };
}

function skinFiles() {
  const dir = SKINS_DIR();
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => /\.(json|ya?ml)$/i.test(f));
}

export function listSkins() {
  const out = BUILTIN_SKINS.map((s) => ({ ...s }));
  for (const f of skinFiles()) {
    try {
      const raw = parseSkinText(fs.readFileSync(path.join(SKINS_DIR(), f), "utf8"), f);
      const base = f.replace(/\.(json|ya?ml)$/i, "");
      const { skin } = normalizeSkin(raw, { id: skinIdFromName(base) });
      if (BUILTIN_IDS.has(skin.id)) skin.id = skin.id + "-custom";
      skin.file = f;
      const idx = out.findIndex((s) => s.id === skin.id);
      if (idx >= 0) out[idx] = skin; else out.push(skin);
    } catch (err) {
      out.push({ id: skinIdFromName(f), name: f, description: "无法读取：" + err.message, builtin: false, invalid: true, file: f });
    }
  }
  return out;
}

export function getSkin(id) {
  return listSkins().find((s) => s.id === id) || null;
}

export function findSkin(nameOrId) {
  const q = String(nameOrId || "").trim().toLowerCase();
  const all = listSkins().filter((s) => !s.invalid);
  const alias = { gold: "classic", hermes: "classic", nous: "default", "淡紫": "lavender", "interface": "lavender" }[q];
  return all.find((s) => s.id.toLowerCase() === q) || all.find((s) => s.name.toLowerCase() === q) || (alias && all.find((s) => s.id === alias)) || null;
}

export function saveSkin(raw, { id } = {}) {
  const { skin, notes } = normalizeSkin(raw, { id });
  if (BUILTIN_IDS.has(skin.id)) throw new Error("不能覆盖内置皮肤，请换一个名称");
  fs.mkdirSync(SKINS_DIR(), { recursive: true });
  const existing = skinFiles().find((f) => skinIdFromName(f.replace(/\.(json|ya?ml)$/i, "")) === skin.id);
  if (existing && !/\.json$/i.test(existing)) fs.unlinkSync(path.join(SKINS_DIR(), existing));
  const { file, ...stored } = skin;
  writeJson(path.join(SKINS_DIR(), skin.id + ".json"), stored);
  return { skin: { ...stored, file: skin.id + ".json" }, notes };
}

export function deleteSkin(id) {
  if (BUILTIN_IDS.has(id)) throw new Error("内置皮肤不能删除");
  let removed = false;
  for (const f of skinFiles()) {
    if (skinIdFromName(f.replace(/\.(json|ya?ml)$/i, "")) === id) { fs.unlinkSync(path.join(SKINS_DIR(), f)); removed = true; }
  }
  if (!removed) throw new Error("皮肤不存在");
  const a = getAppearance();
  if (a.skin === id) saveAppearance({ skin: "default" });
  return true;
}

function yamlScalar(v) {
  const s = String(v);
  return /^[\w\u4e00-\u9fff .-]+$/.test(s) && !/^(true|false|null)$/.test(s) ? s : JSON.stringify(s);
}
export function skinToYaml(skin) {
  const lines = ["name: " + yamlScalar(skin.name), "description: " + yamlScalar(skin.description || "")];
  for (const mode of ["light", "dark"]) {
    if (!skin[mode]) continue;
    lines.push(mode + ":");
    for (const [k, v] of Object.entries(skin[mode])) lines.push("  " + k + ": " + JSON.stringify(v));
  }
  if (skin.density) lines.push("density: " + skin.density);
  if (skin.fontSize) lines.push("fontSize: " + skin.fontSize);
  if (skin.customCSS) {
    lines.push("customCSS: |");
    for (const l of String(skin.customCSS).split("\n")) lines.push("  " + l);
  }
  return lines.join("\n") + "\n";
}

function normalizeBackground(bg, prev) {
  const b = { ...prev, ...(bg && typeof bg === "object" ? bg : {}) };
  b.type = pick(b.type, ["none", "builtin", "custom"], "none");
  if (b.type === "builtin" && !BUILTIN_BACKGROUNDS.some((x) => x.id === b.id)) b.type = "none";
  if (b.type === "custom") {
    const f = String(b.id || "");
    if (!/^[\w.-]+$/.test(f) || !fs.existsSync(path.join(BG_DIR(), f))) b.type = "none";
  }
  if (b.type === "none") b.id = "";
  b.blur = clamp(b.blur, 0, 30, 0);
  b.overlay = clamp(b.overlay, 0, 95, 45);
  b.scope = pick(b.scope, ["chat", "app"], "chat");
  return b;
}

function uploadedBackgrounds() {
  try {
    const files = fs.readdirSync(BG_DIR()).filter((f) => /^custom-[\w.-]+\.(png|jpg|jpeg|webp|gif)$/i.test(f));
    return files.map((f) => {
      let mtime = 0;
      try { mtime = fs.statSync(path.join(BG_DIR(), f)).mtimeMs; } catch {}
      return { id: f, mtime };
    }).sort((a, b) => b.mtime - a.mtime).map(({ id }) => ({ id }));
  } catch { return []; }
}

const FOREST_BG = { type: "none", id: "", blur: 0, overlay: 32, scope: "app" };

export function getAppearance() {
  const stored = readJson(APPEARANCE_FILE(), {});
  const a = { ...DEFAULT_APPEARANCE, ...stored, background: normalizeBackground(stored.background, DEFAULT_APPEARANCE.background) };
  if (!getSkin(a.skin)) a.skin = "default";
  return a;
}

export function saveAppearance(patch = {}) {
  const cur = getAppearance();
  const next = { ...cur };
  if (patch.skin !== undefined) {
    const s = findSkin(patch.skin);
    if (!s) throw new Error("皮肤不存在：" + patch.skin);
    next.skin = s.id;
    if (s.id !== cur.skin && s.id === FOREST_SKIN_ID) {
      const saved = cur.forestBackground ? normalizeBackground(cur.forestBackground, FOREST_BG) : null;
      const savedOk = saved && saved.type === "custom";
      const currentCustom = cur.background?.type === "custom" ? cur.background.id : "";
      const chosen = savedOk ? saved.id : currentCustom || uploadedBackgrounds()[0]?.id || "";
      next.forestPrevious = { background: cur.background, accent: cur.accent };
      next.background = savedOk
        ? { ...saved, scope: "app" }
        : { ...FOREST_BG, type: chosen ? "custom" : "none", id: chosen };
      next.mode = "dark";
      next.accent = "";
    } else if (s.id !== cur.skin && cur.skin === FOREST_SKIN_ID) {
      next.forestBackground = { ...cur.background };
      if (cur.forestPrevious?.background) next.background = normalizeBackground(cur.forestPrevious.background, DEFAULT_APPEARANCE.background);
      if (cur.forestPrevious) next.accent = cur.forestPrevious.accent || "";
      delete next.forestPrevious;
    }
  }
  if (patch.accent !== undefined) {
    const v = String(patch.accent || "").trim();
    if (v && !isColor(v)) throw new Error("强调色格式不正确");
    next.accent = v;
  }
  if (patch.mode !== undefined) next.mode = pick(patch.mode, ["auto", "light", "dark"], cur.mode);
  if (patch.density !== undefined) next.density = pick(patch.density, ["standard", "compact"], cur.density);
  if (patch.fontSize !== undefined) next.fontSize = clamp(patch.fontSize, 80, 150, cur.fontSize);
  if (patch.uiMode !== undefined) next.uiMode = pick(patch.uiMode, ["simple", "advanced"], cur.uiMode);
  if (patch.background !== undefined) next.background = normalizeBackground(patch.background, cur.background);
  if (next.skin === FOREST_SKIN_ID) next.forestBackground = { ...next.background };
  writeJson(APPEARANCE_FILE(), next);
  return next;
}

export function listCustomBackgrounds() {
  try {
    return fs.readdirSync(BG_DIR()).filter((f) => /^custom-[\w.-]+\.(png|jpg|jpeg|webp|gif)$/i.test(f)).sort().map((f) => ({ id: f }));
  } catch { return []; }
}

export function appearancePayload() {
  return { appearance: getAppearance(), skins: listSkins(), backgrounds: BUILTIN_BACKGROUNDS, customBackgrounds: listCustomBackgrounds(), accents: ACCENTS };
}

function notify(reason) {
  appearanceListeners.forEach((fn) => { try { fn(reason); } catch {} });
}
const appearanceListeners = new Set();
export function onAppearanceChange(fn) { appearanceListeners.add(fn); }

export function registerAppearanceRoutes(app) {
  app.get("/api/appearance", (_req, res) => res.json(appearancePayload()));
  app.put("/api/appearance", (req, res) => {
    try {
      const body = { ...(req.body || {}) };
      if (body.mode === undefined && (body.theme === "light" || body.theme === "dark")) body.mode = body.theme;
      const appearance = saveAppearance(body);
      if (body.mode) {
        // keep legacy settings.theme in sync for older readers
      }
      notify("appearance");
      res.json({ ...appearancePayload(), appearance });
    } catch (err) { res.status(400).json({ error: err.message }); }
  });
  app.post("/api/appearance/reset", (_req, res) => {
    writeJson(APPEARANCE_FILE(), DEFAULT_APPEARANCE);
    notify("appearance");
    res.json(appearancePayload());
  });
  app.get("/api/appearance/backgrounds/:file", (req, res) => {
    const f = String(req.params.file || "");
    if (!/^[\w.-]+$/.test(f)) return res.status(400).end();
    const p = path.join(BG_DIR(), f);
    if (!fs.existsSync(p)) return res.status(404).end();
    res.sendFile(p);
  });
  app.post("/api/appearance/backgrounds", (req, res) => {
    try {
      const { data, name } = req.body || {};
      const m = /^data:(image\/(png|jpeg|jpg|webp|gif));base64,(.+)$/s.exec(String(data || ""));
      if (!m) return res.status(400).json({ error: "请上传 PNG、JPEG、WebP 或 GIF 图片" });
      const buf = Buffer.from(m[3], "base64");
      if (buf.length > 15 * 1024 * 1024) return res.status(400).json({ error: "图片不能超过 15 MB" });
      const ext = m[2] === "jpeg" ? "jpg" : m[2];
      fs.mkdirSync(BG_DIR(), { recursive: true });
      const file = "custom-" + crypto.randomBytes(4).toString("hex") + "." + ext;
      fs.writeFileSync(path.join(BG_DIR(), file), buf);
      const appearance = saveAppearance({ background: { type: "custom", id: file } });
      notify("appearance");
      res.json({ ...appearancePayload(), appearance, file, name: String(name || "") });
    } catch (err) { res.status(400).json({ error: err.message }); }
  });
  app.delete("/api/appearance/backgrounds/:file", (req, res) => {
    try {
      const f = String(req.params.file || "");
      if (!/^custom-[\w.-]+\.(png|jpg|jpeg|webp|gif)$/i.test(f)) return res.status(400).json({ error: "只能删除上传的背景图片" });
      const p = path.join(BG_DIR(), f);
      if (fs.existsSync(p)) fs.unlinkSync(p);
      let appearance = getAppearance();
      if (appearance.background?.type === "custom" && appearance.background?.id === f) {
        appearance = saveAppearance({ background: { type: "none", id: "" } });
      }
      const stored = readJson(APPEARANCE_FILE(), {});
      if (stored.forestBackground?.id === f || stored.forestPrevious?.background?.id === f) {
        if (stored.forestBackground?.id === f) delete stored.forestBackground;
        if (stored.forestPrevious?.background?.id === f) stored.forestPrevious.background = { ...DEFAULT_APPEARANCE.background };
        writeJson(APPEARANCE_FILE(), stored);
        appearance = getAppearance();
      }
      notify("appearance");
      res.json({ ...appearancePayload(), appearance });
    } catch (err) { res.status(400).json({ error: err.message }); }
  });
  app.get("/api/skins", (_req, res) => res.json({ skins: listSkins() }));
  app.post("/api/skins", (req, res) => {
    try {
      const body = req.body || {};
      let raw = body.skin;
      if (body.text !== undefined) raw = parseSkinText(body.text, body.filename || "");
      if (!raw) throw new Error("没有皮肤内容");
      if (body.id && typeof raw === "object") raw = { ...raw };
      const result = saveSkin(raw, { id: body.id ? skinIdFromName(body.id) : undefined });
      notify("skins");
      res.json({ ...result, skins: listSkins() });
    } catch (err) { res.status(400).json({ error: err.message }); }
  });
  app.get("/api/skins/:id/export", (req, res) => {
    const skin = getSkin(req.params.id);
    if (!skin) return res.status(404).json({ error: "皮肤不存在" });
    const fmt = req.query.format === "json" ? "json" : "yaml";
    const { file, builtin, invalid, ...stored } = skin;
    res.setHeader("Content-Disposition", "attachment; filename=\"" + encodeURIComponent(skin.id) + (fmt === "json" ? ".json" : ".yaml") + "\"");
    if (fmt === "json") { res.type("application/json"); res.send(JSON.stringify(stored, null, 2)); }
    else { res.type("text/yaml; charset=utf-8"); res.send(skinToYaml(stored)); }
  });
  app.delete("/api/skins/:id", (req, res) => {
    try { deleteSkin(req.params.id); notify("skins"); res.json({ ok: true, ...appearancePayload() }); }
    catch (err) { res.status(400).json({ error: err.message }); }
  });
}

export function registerAppearanceTools({ tools, toolRegistry, conv, settings, sendEvent, signal }) {
  const add = (name, description, parameters, run) => {
    tools.push({ fullName: name, source: "agent", sourceName: "外观", description, parameters });
    toolRegistry.set(name, { kind: "agent", sourceName: "外观", displayName: name, run });
  };
  add("set_appearance",
    "修改 Blubbo 界面外观。可切换皮肤（skin，皮肤 id 或名称），设置强调色 accent（如 #2563eb，空字符串恢复默认），明暗 mode（auto/light/dark），间距 density（standard/compact），文字大小 fontSize（80-150），界面模式 uiMode（simple/advanced），背景 background（{type:'none'|'builtin', id:'mountains|forest|sea|mist|stars|paper', blur, overlay, scope:'chat'|'app'}）。用户说“把界面改成…”时使用。",
    { type: "object", properties: {
      skin: { type: "string" }, accent: { type: "string" }, mode: { type: "string", enum: ["auto", "light", "dark"] },
      density: { type: "string", enum: ["standard", "compact"] }, fontSize: { type: "number" },
      uiMode: { type: "string", enum: ["simple", "advanced"] }, background: { type: "object" },
      reset: { type: "boolean", description: "恢复默认外观" }
    } },
    async (args = {}) => {
      const ok = await gateAppWrite({ conv, settings, sendEvent, signal, bot: undefined, summary: "修改界面外观：" + JSON.stringify(args).slice(0, 200) });
      if (!ok) return { denied: true, error: "用户拒绝修改外观" };
      try {
        let appearance;
        if (args.reset) { writeJson(APPEARANCE_FILE(), DEFAULT_APPEARANCE); appearance = getAppearance(); }
        else appearance = saveAppearance(args);
        notify("appearance");
        return { ok: true, appearance, skin: getSkin(appearance.skin)?.name, appearanceChanged: true };
      } catch (err) { return { error: err.message }; }
    });
  add("create_skin",
    "创建一个自定义皮肤并保存到 data/skins。skin 对象包含 name、description、light/dark 两组颜色（accent、background、surface、elevated、text、muted、border，十六进制），可选 customCSS。apply 为 true 时立即应用。",
    { type: "object", properties: { skin: { type: "object" }, apply: { type: "boolean" } }, required: ["skin"] },
    async (args = {}) => {
      const ok = await gateAppWrite({ conv, settings, sendEvent, signal, bot: undefined, summary: "创建皮肤：" + (args.skin?.name || "") });
      if (!ok) return { denied: true, error: "用户拒绝创建皮肤" };
      try {
        const result = saveSkin(args.skin || {});
        let appearance = getAppearance();
        if (args.apply) appearance = saveAppearance({ skin: result.skin.id });
        notify("skins");
        return { ok: true, skin: result.skin, notes: result.notes, appearance, appearanceChanged: true };
      } catch (err) { return { error: err.message }; }
    });
  add("list_skins", "列出可用皮肤和当前外观设置。", { type: "object", properties: {} }, async () => ({
    current: getAppearance(), skins: listSkins().map((s) => ({ id: s.id, name: s.name, description: s.description, builtin: Boolean(s.builtin) }))
  }));
}
