import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pathToFileURL } from "node:url";
import { DATA_DIR, ensureDir } from "./store.js";

export const PLUGINS_DIR = path.join(DATA_DIR, "plugins");

let loadedPlugins = new Map(); // pluginId -> { manifest, dir, tools, bundledSkills, bundledMcp, error }

const DEFAULT_PLUGINS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "default-plugins");

function seedDefaultPlugins() {
  // Seed once per installation so deleted built-in plugins stay deleted.
  const marker = path.join(DATA_DIR, ".default-plugins-seeded");
  if (fs.existsSync(marker)) return;
  if (fs.existsSync(DEFAULT_PLUGINS_DIR)) {
    for (const name of fs.readdirSync(DEFAULT_PLUGINS_DIR)) {
      const source = path.join(DEFAULT_PLUGINS_DIR, name);
      const target = path.join(PLUGINS_DIR, name);
      if (fs.statSync(source).isDirectory() && !fs.existsSync(target)) {
        fs.cpSync(source, target, { recursive: true, errorOnExist: true });
      }
    }
  }
  fs.writeFileSync(marker, "1\n");
}

export async function loadPlugins() {
  ensureDir(PLUGINS_DIR);
  seedDefaultPlugins();
  const next = new Map();
  const entries = fs.readdirSync(PLUGINS_DIR, { withFileTypes: true });

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(PLUGINS_DIR, entry.name);
    const manifestPath = path.join(dir, "manifest.json");
    if (!fs.existsSync(manifestPath)) continue;

    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      const pluginId = manifest.id || entry.name;
      const entryFile = path.join(dir, manifest.entry || "index.js");
      if (!fs.existsSync(entryFile)) {
        throw new Error(`找不到插件入口文件: ${manifest.entry || "index.js"}`);
      }

      const modUrl = pathToFileURL(entryFile).href + `?v=${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const mod = await import(modUrl);

      let tools = [];
      if (typeof mod.register === "function") {
        const reg = await mod.register({ pluginId, pluginDir: dir, dataDir: DATA_DIR });
        tools = Array.isArray(reg?.tools) ? reg.tools : [];
      } else if (Array.isArray(mod.tools)) {
        tools = mod.tools;
      } else if (mod.default && Array.isArray(mod.default.tools)) {
        tools = mod.default.tools;
      }

      const normalizedTools = tools.map((t) => ({
        name: String(t.name),
        fullName: `plugin__${pluginId}__${t.name}`,
        pluginId,
        pluginName: manifest.name || pluginId,
        description: String(t.description || ""),
        parameters: t.parameters || { type: "object", properties: {} },
        execute: t.execute
      }));

      next.set(pluginId, {
        id: pluginId,
        manifest: {
          id: pluginId,
          name: manifest.name || pluginId,
          version: manifest.version || "1.0.0",
          author: manifest.author || "",
          description: manifest.description || "",
          entry: manifest.entry || "index.js",
          skills: manifest.skills || [],
          mcpServers: manifest.mcpServers || []
        },
        dir,
        tools: normalizedTools,
        error: null
      });
    } catch (err) {
      next.set(entry.name, {
        id: entry.name,
        manifest: { id: entry.name, name: entry.name, version: "0.0.0", description: "加载失败" },
        dir,
        tools: [],
        error: err.message || String(err)
      });
    }
  }

  const { OFFICE_PLUGINS, officePluginTools } = await import("./office-tools.js");
  for (const p of OFFICE_PLUGINS) {
    const tools = officePluginTools(p.id);
    next.set(p.id, {
      id: p.id,
      manifest: { id: p.id, name: p.name, version: "1.0.0", author: "Blubbo", description: p.description, entry: "", skills: [], mcpServers: [] },
      dir: path.dirname(fileURLToPath(import.meta.url)),
      logo: "/plugin-icons/" + p.icon,
      builtin: true,
      tools,
      error: null
    });
  }

  loadedPlugins = next;
  return listPlugins();
}

export function listPlugins(globalDisabled = []) {
  const disabledSet = new Set(globalDisabled);
  return Array.from(loadedPlugins.values()).map((p) => ({
    id: p.id,
    name: p.manifest.name,
    version: p.manifest.version,
    author: p.manifest.author,
    description: p.manifest.description,
    entry: p.manifest.entry,
    dir: p.dir,
    ...(p.builtin ? { builtin: true, logo: p.logo } : {}),
    enabled: !disabledSet.has(p.id),
    error: p.error,
    tools: p.tools.map((t) => ({
      name: t.name,
      fullName: t.fullName,
      description: t.description,
      parameters: t.parameters
    }))
  }));
}

export function getPluginToolsForBot(enabledPluginIds = [], globalDisabled = []) {
  const disabledSet = new Set(globalDisabled);
  const tools = [];
  for (const pid of enabledPluginIds) {
    if (disabledSet.has(pid)) continue;
    const plugin = loadedPlugins.get(pid);
    if (!plugin || plugin.error) continue;
    tools.push(...plugin.tools);
  }
  return tools;
}

export async function executePluginTool(fullName, args, signal) {
  for (const plugin of loadedPlugins.values()) {
    const tool = plugin.tools.find((t) => t.fullName === fullName);
    if (tool) {
      return await tool.execute(args || {}, { pluginId: plugin.id, pluginDir: plugin.dir, ...(plugin.id === "web-search" ? { dataDir: DATA_DIR } : {}), ...(signal ? { signal } : {}) });
    }
  }
  throw new Error(`未找到插件工具: ${fullName}`);
}
