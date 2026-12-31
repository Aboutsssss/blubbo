// Appearance runtime: applies theme mode, accent, density, font size, skins, backgrounds.
const KEY = "blubbo-appearance-cache";

export const ACCENT_PRESETS = [
  { id: "blue", name: "蓝", color: "#2563eb" },
  { id: "violet", name: "紫", color: "#7c3aed" },
  { id: "pink", name: "粉", color: "#db2777" },
  { id: "red", name: "红", color: "#dc2626" },
  { id: "orange", name: "橙", color: "#ea580c" },
  { id: "yellow", name: "黄", color: "#ca8a04" },
  { id: "green", name: "绿", color: "#16a34a" },
  { id: "cyan", name: "青", color: "#0891b2" }
];

const VAR_KEYS = ["--bg", "--bg-elevated", "--bg-card", "--bg-hover", "--bg-active", "--border", "--border-strong", "--text", "--text-muted", "--text-dim", "--accent", "--accent-hover", "--accent-soft", "--user-bubble", "--code-bg", "--skin-surface"];

let state = { appearance: null, skins: [], backgrounds: [], resolved: "light" };
const listeners = new Set();

export function subscribeAppearance(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function getAppearanceState() { return state; }

function hexToRgb(hex) {
  let h = String(hex || "").trim().replace("#", "");
  if (h.length === 3 || h.length === 4) h = h.split("").map((c) => c + c).join("");
  if (h.length < 6) return null;
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return null;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex([r, g, b]) { return "#" + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join(""); }
function mix(a, b, t) { const x = hexToRgb(a), y = hexToRgb(b); if (!x || !y) return a; return rgbToHex(x.map((v, i) => v + (y[i] - v) * t)); }
function rgba(hex, a) { const c = hexToRgb(hex); return c ? "rgba(" + c.join(",") + "," + a + ")" : hex; }
function luminance(hex) { const c = hexToRgb(hex); if (!c) return 0.5; const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); }
export function contrastText(hex) { return luminance(hex) > 0.45 ? "#171717" : "#ffffff"; }

export function resolveMode(mode) {
  if (mode === "dark" || mode === "light") return mode;
  try { return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"; } catch { return "light"; }
}

function skinVars(skin, mode) {
  if (!skin) return {};
  const p = skin[mode] || skin[mode === "dark" ? "light" : "dark"];
  if (!p) return {};
  const dark = mode === "dark";
  const v = {};
  if (p.background) { v["--bg"] = p.background; v["--code-bg"] = mix(p.background, dark ? "#000000" : "#000000", dark ? 0.25 : 0.04); }
  if (p.elevated || p.background) v["--bg-elevated"] = p.elevated || mix(p.background, dark ? "#ffffff" : "#000000", 0.03);
  if (p.surface) { v["--bg-card"] = p.surface; v["--skin-surface"] = p.surface; }
  const base = p.surface || p.background;
  if (base) {
    v["--bg-hover"] = mix(base, dark ? "#ffffff" : "#000000", 0.06);
    v["--bg-active"] = mix(base, dark ? "#ffffff" : "#000000", 0.11);
  }
  if (p.text) { v["--text"] = p.text; v["--text-muted"] = p.muted || mix(p.text, base || (dark ? "#000" : "#fff"), 0.35); v["--text-dim"] = mix(p.muted || p.text, base || (dark ? "#000" : "#fff"), 0.3); }
  else if (p.muted) v["--text-muted"] = p.muted;
  if (p.border) { v["--border"] = p.border; v["--border-strong"] = mix(p.border, dark ? "#ffffff" : "#000000", 0.15); }
  if (p.accent) v["--accent"] = p.accent;
  if (p.background && p.accent) v["--user-bubble"] = mix(p.background, p.accent, dark ? 0.22 : 0.12);
  return v;
}

function backgroundUrl(bg) {
  if (!bg || bg.type === "none") return "";
  if (bg.type === "builtin") return "/backgrounds/" + bg.id + ".webp";
  if (bg.type === "custom") return "/api/appearance/backgrounds/" + encodeURIComponent(bg.id);
  return "";
}

let forestImageKey = "";
let forestImageToken = 0;
const forestDimensions = new Map();

function applyForestBackground(root, url) {
  if (!url) {
    forestImageKey = "";
    forestImageToken++;
    root.removeAttribute("data-forest-lowres");
    return;
  }
  const applySize = (d) => {
    const low = d.width < 1600 || d.height < 900;
    if (low) root.setAttribute("data-forest-lowres", "");
    else root.removeAttribute("data-forest-lowres");
  };
  if (forestDimensions.has(url)) { forestImageKey = url; forestImageToken++; applySize(forestDimensions.get(url)); return; }
  if (forestImageKey === url) return;
  forestImageKey = url;
  const token = ++forestImageToken;
  root.removeAttribute("data-forest-lowres");
  const img = new Image();
  img.onload = () => {
    const d = { width: img.naturalWidth, height: img.naturalHeight };
    forestDimensions.set(url, d);
    if (token === forestImageToken) applySize(d);
  };
  img.src = url;
}

export function applyAppearance(appearance, skins, { preview } = {}) {
  const a = appearance || {};
  const all = skins || state.skins || [];
  const skin = all.find((s) => s.id === a.skin) || null;
  const mode = resolveMode(a.mode || "light");
  const root = document.documentElement;
  root.setAttribute("data-theme", mode);
  for (const k of VAR_KEYS) root.style.removeProperty(k);
  const vars = skinVars(skin, mode);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  if (a.accent) root.style.setProperty("--accent", a.accent);
  const accent = a.accent || vars["--accent"];
  if (accent) {
    root.style.setProperty("--accent-hover", mix(accent, mode === "dark" ? "#ffffff" : "#000000", 0.15));
    root.style.setProperty("--accent-soft", rgba(accent, mode === "dark" ? 0.2 : 0.1));
    root.style.setProperty("--accent-contrast", contrastText(accent));
    root.setAttribute("data-accent", "custom");
  } else {
    root.style.removeProperty("--accent-contrast");
    root.removeAttribute("data-accent");
  }
  const density = a.density || skin?.density || "standard";
  root.setAttribute("data-density", density);
  const fontSize = Number(a.fontSize) || Number(skin?.fontSize) || 100;
  root.style.fontSize = "";
  root.style.zoom = fontSize === 100 ? "" : String(fontSize / 100);
  root.setAttribute("data-ui-mode", a.uiMode || "advanced");
  root.setAttribute("data-skin", skin?.id || "default");

  // background artwork
  const bg = a.background || {};
  const url = backgroundUrl(bg);
  if (url) {
    root.setAttribute("data-bg", bg.scope === "app" ? "app" : "chat");
    root.style.setProperty("--app-bg-image", "url(\"" + url + "\")");
    root.style.setProperty("--app-bg-blur", (Number(bg.blur) || 0) + "px");
    root.style.setProperty("--app-bg-overlay", String((Number(bg.overlay ?? 45)) / 100));
  } else {
    root.removeAttribute("data-bg");
    root.style.removeProperty("--app-bg-image");
  }
  applyForestBackground(root, skin?.id === "forest-campfire" ? url : "");

  // customCSS only while this skin is active
  let styleEl = document.getElementById("blubbo-skin-css");
  const css = skin?.customCSS || "";
  if (css) {
    if (!styleEl) { styleEl = document.createElement("style"); styleEl.id = "blubbo-skin-css"; document.head.appendChild(styleEl); }
    styleEl.textContent = css;
  } else if (styleEl) styleEl.remove();

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", getComputedStyle(root).getPropertyValue("--bg").trim() || (mode === "dark" ? "#171717" : "#fafafa"));

  if (!preview) {
    state = { ...state, appearance: a, skins: all, resolved: mode };
    try { localStorage.setItem(KEY, JSON.stringify({ appearance: a, skins: all.map(({ customCSS, ...s }) => ({ ...s, customCSS })) })); } catch {}
    listeners.forEach((fn) => fn(state));
  }
  return mode;
}

export async function loadAppearance() {
  const res = await fetch("/api/appearance");
  const data = await res.json();
  state = { ...state, backgrounds: data.backgrounds || [], customBackgrounds: data.customBackgrounds || [], accents: data.accents || [] };
  applyAppearance(data.appearance, data.skins || []);
  state = { ...state, backgrounds: data.backgrounds || [], customBackgrounds: data.customBackgrounds || [], accents: data.accents || [] };
  listeners.forEach((fn) => fn(state));
  return data;
}

export async function updateAppearance(patch) {
  const previousSkin = state.appearance?.skin;
  const res = await fetch("/api/appearance", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "保存失败");
  state = { ...state, backgrounds: data.backgrounds || state.backgrounds, customBackgrounds: data.customBackgrounds || state.customBackgrounds };
  applyAppearance(data.appearance, data.skins || state.skins);
  if (data.appearance?.skin === "forest-campfire" && previousSkin !== "forest-campfire") {
    forestPromptOpen = true;
    window.dispatchEvent(new Event("blubbo-forest-background"));
  } else if (data.appearance?.skin !== "forest-campfire" && forestPromptOpen) {
    setForestPromptOpen(false);
  }
  return data;
}

let forestPromptOpen = false;
export function getForestPromptOpen() { return forestPromptOpen; }
export function setForestPromptOpen(open) {
  forestPromptOpen = Boolean(open);
  window.dispatchEvent(new Event("blubbo-forest-background"));
}

export async function refreshAppearance() { return loadAppearance(); }

export function installAppearanceListeners() {
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const onMq = () => { if (state.appearance?.mode === "auto") applyAppearance(state.appearance, state.skins); };
  mq.addEventListener?.("change", onMq);
  const onKey = (e) => {
    if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    if (String(e.key).toLowerCase() !== "x") return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName))) return;
    e.preventDefault();
    const next = resolveMode(state.appearance?.mode) === "dark" ? "light" : "dark";
    updateAppearance({ mode: next }).catch(() => {});
  };
  window.addEventListener("keydown", onKey);
  const onExternal = () => { loadAppearance().catch(() => {}); };
  window.addEventListener("blubbo-appearance-changed", onExternal);
  window.addEventListener("storage", (e) => { if (e.key === KEY) onExternal(); });
}
