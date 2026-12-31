import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, ROOT_DIR, ensureDir, uid, getSettings, saveSettings, getModels, getBots, getPrimaryBotId, getConversations, saveConversations } from "./store.js";
import { zipSync, unzipSync } from "./zip-lite.js";
import { saveSkill } from "./skills.js";
import { getFile, fileDiskPath } from "./files.js";
import { streamCompletion } from "./llm.js";
import { generateImage, resolveMediaModel, resolveVisionModel, modelTypeOf } from "./media.js";
import {
  CODEX_STATES, HOOD_STATES, STATE_PROMPTS, CELL_W, CELL_H, COLUMNS,
  buildSheet, mirrorSheet, stateGif, decodeImage, encodePng, cropCell, sniffMime, closeImageBrowser
} from "./pet-pipeline.js";

export const PETS_DIR = path.join(DATA_DIR, "pets");
export const BUILTIN_DIR = path.join(ROOT_DIR, "public", "pet", "builtin");
const JOBS_DIR = path.join(PETS_DIR, "_jobs");
export const BUILTIN_PET_ID = "blubbo-girl";

const safeId = (id) => /^[\p{L}\p{N}_-]{1,80}$/u.test(String(id || ""));

function readJsonFile(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function findSheet(dir, meta) {
  const names = [meta?.spritesheetPath, "spritesheet.webp", "spritesheet.png", "spritesheet.gif"].filter(Boolean);
  for (const n of names) {
    const p = path.join(dir, path.basename(String(n)));
    if (fs.existsSync(p)) return p;
  }
  const alt = fs.readdirSync(dir).find((f) => /\.(png|webp)$/i.test(f) && !/preview/i.test(f));
  return alt ? path.join(dir, alt) : null;
}

function cellOccupied(sheet, col, row, cw, ch) {
  let n = 0;
  for (let y = 0; y < ch; y += 2) {
    const sy = row * ch + y;
    if (sy >= sheet.height) break;
    for (let x = 0; x < cw; x += 2) {
      const sx = col * cw + x;
      if (sx >= sheet.width) break;
      if (sheet.data[(sy * sheet.width + sx) * 4 + 3] > 24) n++;
    }
  }
  return n > 6;
}

/** Normalize Blubbo or Codex/Petdex pet.json into the Blubbo runtime format. */
export function normalizePetMeta(raw, sheet, fallbackId) {
  const meta = raw && typeof raw === "object" ? raw : {};
  const cw = Number(meta.cellWidth) || CELL_W;
  const ch = Number(meta.cellHeight) || CELL_H;
  const columns = Number(meta.columns) || Math.max(1, Math.floor(sheet.width / cw));
  const rowCount = Math.max(1, Math.floor(sheet.height / ch));
  let states = [];
  let source = "blubbo";
  if (Array.isArray(meta.states) && meta.states.length) {
    states = meta.states.map((s, i) => {
      const row = Number.isInteger(s.row) ? s.row : i;
      const frames = Math.max(1, Math.min(columns, Number(s.frames) || 1));
      const durations = Array.isArray(s.durations) && s.durations.length
        ? Array.from({ length: frames }, (_, k) => Math.max(30, Number(s.durations[Math.min(k, s.durations.length - 1)]) || 150))
        : Array.from({ length: frames }, () => Math.max(30, Number(s.frameMs) || 150));
      return { id: String(s.id || s.name || "state-" + i), label: String(s.label || s.id || "state-" + i), row, frames, durations, loop: s.loop !== false, ...(s.hold ? { hold: true } : {}) };
    }).filter((s) => s.row >= 0 && s.row < rowCount);
  } else {
    source = "codex";
    const defs = [...CODEX_STATES, ...HOOD_STATES];
    for (let row = 0; row < rowCount; row++) {
      let frames = 0;
      for (let c = 0; c < columns; c++) { if (cellOccupied(sheet, c, row, cw, ch)) frames = c + 1; }
      if (!frames) continue;
      const def = defs[row] || { id: "row-" + row, label: "动作 " + (row + 1), durations: [150], loop: true };
      states.push({
        id: def.id, label: def.label, row, frames,
        durations: Array.from({ length: frames }, (_, k) => def.durations[Math.min(k, def.durations.length - 1)] || 150),
        loop: def.loop !== false,
        ...(def.hold ? { hold: true } : {})
      });
    }
  }
  const id = String(meta.id || fallbackId || "pet");
  const name = String(meta.name || meta.displayName || id);
  return {
    id, name, displayName: String(meta.displayName || name),
    description: String(meta.description || ""),
    cellWidth: cw, cellHeight: ch, columns,
    states, sourceFormat: source
  };
}

function petEntry(dir, id, builtin) {
  const raw = readJsonFile(path.join(dir, "pet.json"), {});
  const sheetPath = findSheet(dir, raw);
  if (!sheetPath) return null;
  return { dir, id, builtin, raw, sheetPath };
}

export function listPetEntries() {
  const out = [];
  if (fs.existsSync(path.join(BUILTIN_DIR, "pet.json"))) out.push(petEntry(BUILTIN_DIR, BUILTIN_PET_ID, true));
  ensureDir(PETS_DIR);
  for (const name of fs.readdirSync(PETS_DIR)) {
    if (name.startsWith(".") || !safeId(name)) continue;
    const dir = path.join(PETS_DIR, name);
    try { if (!fs.statSync(dir).isDirectory()) continue; } catch { continue; }
    const e = petEntry(dir, name, false);
    if (e) out.push(e);
  }
  return out.filter(Boolean);
}

const metaCache = new Map();
export async function loadPet(id) {
  const entry = listPetEntries().find((e) => e.id === id);
  if (!entry) return null;
  const stat = fs.statSync(entry.sheetPath);
  const key = entry.sheetPath + ":" + stat.mtimeMs + ":" + fs.statSync(path.join(entry.dir, "pet.json")).mtimeMs;
  let cached = metaCache.get(id);
  if (!cached || cached.key !== key) {
    const sheet = await decodeImage(fs.readFileSync(entry.sheetPath));
    cached = { key, sheet, meta: normalizePetMeta(entry.raw, sheet, entry.id) };
    metaCache.set(id, cached);
  }
  return { ...entry, ...cached };
}

export function selectedPetId() {
  const s = getSettings();
  const id = s.petId || BUILTIN_PET_ID;
  return listPetEntries().some((e) => e.id === id) ? id : BUILTIN_PET_ID;
}

function publicPet(entry, loaded) {
  const meta = loaded.meta;
  return {
    id: entry.id,
    name: meta.name,
    description: meta.description,
    builtin: entry.builtin,
    sourceFormat: meta.sourceFormat,
    cellWidth: meta.cellWidth,
    cellHeight: meta.cellHeight,
    columns: meta.columns,
    states: meta.states,
    spritesheetUrl: "/api/pets/" + encodeURIComponent(entry.id) + "/spritesheet?v=" + Math.round(fs.statSync(entry.sheetPath).mtimeMs),
    selected: selectedPetId() === entry.id
  };
}

function slugify(name) {
  const base = String(name || "pet").trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
  return (base || "pet") + "-" + uid("").replace(/^_/, "").slice(0, 6);
}

async function writePetFolder(dir, { name, description, sheetPng, states, extra = {} }) {
  ensureDir(dir);
  fs.writeFileSync(path.join(dir, "spritesheet.png"), sheetPng);
  const meta = {
    id: path.basename(dir),
    name, displayName: name,
    description: description || "",
    spritesheetPath: "spritesheet.png",
    format: "blubbo-pet-v1",
    cellWidth: CELL_W, cellHeight: CELL_H, columns: COLUMNS,
    states,
    createdAt: new Date().toISOString(),
    ...extra
  };
  fs.writeFileSync(path.join(dir, "pet.json"), JSON.stringify(meta, null, 2) + "\n");
  return meta;
}

// ---------------- jobs ----------------
function jobDir(jobId) {
  if (!safeId(jobId)) throw new Error("无效的任务 ID");
  return path.join(JOBS_DIR, jobId);
}
function readJob(jobId) {
  const job = readJsonFile(path.join(jobDir(jobId), "job.json"));
  if (!job) throw new Error("找不到桌宠任务 " + jobId);
  return job;
}
function writeJob(job) {
  ensureDir(jobDir(job.id));
  fs.writeFileSync(path.join(jobDir(job.id), "job.json"), JSON.stringify(job, null, 2) + "\n");
}
function jobForConversation(conversationId, create = true) {
  ensureDir(JOBS_DIR);
  for (const name of fs.readdirSync(JOBS_DIR)) {
    const job = readJsonFile(path.join(JOBS_DIR, name, "job.json"));
    if (job && job.conversationId === conversationId && !job.savedPetId) return job;
  }
  if (!create) return null;
  const job = { id: uid("petjob"), conversationId, createdAt: new Date().toISOString(), strips: {}, character: null, name: "" };
  writeJob(job);
  return job;
}

function conversationImages(conversationId) {
  const conv = getConversations().find((c) => c.id === conversationId);
  const imgs = [];
  for (const m of conv?.messages || []) {
    if (m.role !== "user") continue;
    for (const img of m.images || []) imgs.push(img);
  }
  return imgs;
}

function imageBuffer(img) {
  if (img.fileId) {
    const f = getFile(img.fileId);
    if (f) return fs.readFileSync(fileDiskPath(f));
  }
  const m = String(img.dataUrl || "").match(/^data:[^;]+;base64,(.+)$/);
  return m ? Buffer.from(m[1], "base64") : null;
}

async function complete(model, systemPrompt, messages, signal) {
  let text = "";
  await streamCompletion({ model, systemPrompt, messages, tools: [], temperature: 0.4, signal, onDelta: (d) => { text += d; } });
  return text.trim();
}

export function imageModelStatus(bot) {
  const m = resolveMediaModel("image", bot);
  return m ? { configured: true, id: m.id, name: m.displayName || m.modelName } : { configured: false };
}

function referenceSupport(model) {
  const cfg = model.mediaConfig || {};
  if (cfg.referenceImages === true || cfg.editPath) return true;
  if (cfg.referenceImages === false) return false;
  const name = String(model.modelName || "").toLowerCase();
  const base = String(model.baseUrl || "").toLowerCase();
  if ((model.mediaFormat || "openai-images") !== "openai-images") return false;
  return /gpt-image|dall-e-2/.test(name) || /api\.openai\.com/.test(base);
}

async function generateWithReference(model, prompt, refBuf, refMime, size, signal) {
  const cfg = model.mediaConfig || {};
  const base = String(model.baseUrl || "").replace(/\/+$/, "");
  const url = base + "/" + String(cfg.editPath || "/images/edits").replace(/^\/+/, "");
  const form = new FormData();
  form.append("model", model.modelName);
  form.append("prompt", prompt);
  form.append("n", "1");
  if (size) form.append("size", size);
  form.append("image", new Blob([refBuf], { type: refMime || "image/png" }), "reference." + ((refMime || "").includes("jpeg") ? "jpg" : "png"));
  const headers = {};
  if (model.apiKey) headers.Authorization = "Bearer " + model.apiKey;
  const res = await fetch(url, { method: "POST", headers, body: form, signal });
  if (!res.ok) throw new Error("参考图接口返回 " + res.status + "：" + (await res.text()).slice(0, 200));
  const json = await res.json();
  const d = Array.isArray(json?.data) ? json.data[0] : null;
  if (!d) throw new Error("参考图接口没有返回图片");
  if (d.b64_json) return Buffer.from(d.b64_json, "base64");
  if (d.url) {
    const r = await fetch(d.url, { signal });
    return Buffer.from(await r.arrayBuffer());
  }
  throw new Error("参考图接口没有返回图片数据");
}

function stripPrompt(character, stateId, frames, hasRef) {
  const action = STATE_PROMPTS[stateId] || stateId;
  return [
    "Sprite animation strip for a desktop pet.",
    "Character (keep identical in every frame): " + character,
    hasRef ? "Match the reference image's character design, colors, outfit and art style exactly." : "",
    "Exactly " + frames + " frames of the SAME character in ONE horizontal row, evenly spaced with clear gaps between frames.",
    "Full body visible in every frame, same character size in every frame, feet on the same baseline.",
    "Flat solid pure magenta background #FF00FF everywhere, no shadows, no floor, no text, no borders, no frame boxes.",
    "No detached effects such as speed lines, sparkles or drop shadows.",
    "Action: " + action + "."
  ].filter(Boolean).join("\n");
}

function allStatesFor(job) {
  return job.includeHood ? [...CODEX_STATES, ...HOOD_STATES] : [...CODEX_STATES];
}

function jobCard(job, stage) {
  const dir = jobDir(job.id);
  const states = [];
  const list = job.processed?.states || [];
  for (const st of list) {
    if (!st.frames) continue;
    states.push({ id: st.id, label: st.label, frames: st.frames, previewUrl: "/api/pets/jobs/" + job.id + "/preview/" + st.id + ".gif?v=" + (job.processedAt || 0) });
  }
  const strips = Object.keys(job.strips || {}).map((id) => ({ id, url: "/api/pets/jobs/" + job.id + "/strips/" + id }));
  return {
    kind: "pet",
    stage,
    jobId: job.id,
    name: job.name || "",
    character: job.character || "",
    strips,
    states,
    sheetUrl: job.processed ? "/api/pets/jobs/" + job.id + "/sheet.png?v=" + (job.processedAt || 0) : null,
    petId: job.savedPetId || null
  };
}

// ---------------- tools ----------------
export function registerPetBuilderTools({ tools, toolRegistry, bot, conversationId, signal }) {
  const conv = getConversations().find((c) => c.id === conversationId);
  if (!conv?.isPetBuilder) return;
  const add = (name, description, parameters, run) => {
    tools.push({ fullName: name, source: "skill", sourceName: "pet-builder", description, parameters });
    toolRegistry.set(name, { kind: "skill", sourceName: "pet-builder", displayName: name, run });
  };

  add("analyse_character",
    "分析用户上传的参考图或文字描述，写出固定的角色描述（外貌、服装、配色、画风），供后续每个动作条带使用。创建桌宠的第一步。",
    { type: "object", properties: {
      description: { type: "string", description: "用户对桌宠的文字描述" },
      name: { type: "string", description: "桌宠名称" },
      includeHoodActions: { type: "boolean", description: "是否额外生成兜帽互动动作（仅当角色戴兜帽时）" }
    } },
    async (args) => {
      const job = jobForConversation(conversationId);
      const imgs = conversationImages(conversationId);
      const ref = imgs.length ? imageBuffer(imgs[imgs.length - 1]) : null;
      if (ref) fs.writeFileSync(path.join(jobDir(job.id), "reference" + (sniffMime(ref) === "image/jpeg" ? ".jpg" : ".png")), ref);
      let character = "";
      const vision = resolveVisionModel(bot, getModels().find((m) => m.id === conv.modelId));
      if (ref && vision) {
        const mime = sniffMime(ref);
        try {
          character = await complete(vision, "你是角色设定助手。", [{
            role: "user",
            content: "请用英文写一段固定的角色描述，用于生成动画帧：物种/人物、脸、发型发色、服装、配色、画风、比例（是否 Q 版）。只输出描述本身，80 词以内。用户补充：" + (args?.description || "无"),
            images: [{ dataUrl: "data:" + mime + ";base64," + ref.toString("base64") }]
          }], signal);
        } catch (err) {
          character = "";
        }
      }
      if (!character) character = String(args?.description || "").trim();
      if (!character) return { error: "请描述想要的桌宠，或上传一张参考图。" };
      job.character = character.slice(0, 1200);
      job.name = String(args?.name || job.name || "我的桌宠").slice(0, 40);
      job.includeHood = Boolean(args?.includeHoodActions);
      job.reference = Boolean(ref);
      writeJob(job);
      const status = imageModelStatus(bot);
      return {
        ok: true, jobId: job.id, name: job.name, character: job.character, hasReferenceImage: Boolean(ref),
        imageModel: status,
        next: status.configured ? "调用 generate_pet_strip 生成各动作条带" : "没有配置生图模型，请告诉用户到 设置 → 模型 添加生图模型",
        petCard: jobCard(job, "analysed")
      };
    });

  add("generate_pet_strip",
    "用已配置的生图模型生成某个动作的横向帧条带（纯 #FF00FF 背景）。state 可为 idle, running-right, running-left, waving, jumping, failed, waiting, running, review，或 all 一次生成全部。",
    { type: "object", properties: {
      state: { type: "string", description: "动作名，或 all" },
      frames: { type: "number", description: "可选，条带帧数，默认按动作规格" }
    }, required: ["state"] },
    async (args) => {
      const job = jobForConversation(conversationId, false);
      if (!job || !job.character) return { error: "请先调用 analyse_character。" };
      const model = resolveMediaModel("image", bot);
      if (!model) return { error: "没有配置生图模型，无法生成桌宠动作。请到 设置 → 模型 添加一个生图模型后再试。", needsImageModel: true, settingsTarget: "models", petCard: { stage: "needs-image-model", name: job.name, states: [], needsImageModel: true } };
      const states = allStatesFor(job);
      const want = String(args?.state || "all");
      const targets = want === "all" ? states.filter((s) => s.id !== "running-left" || true) : states.filter((s) => s.id === want);
      if (!targets.length) return { error: "未知动作：" + want + "。可选：" + states.map((s) => s.id).join(", ") + ", all" };
      const refPath = fs.readdirSync(jobDir(job.id)).find((f) => f.startsWith("reference."));
      const refBuf = refPath ? fs.readFileSync(path.join(jobDir(job.id), refPath)) : null;
      const useRef = Boolean(refBuf) && referenceSupport(model);
      const notes = [];
      const results = [];
      for (const st of targets) {
        const frames = Math.max(2, Math.min(8, Number(args?.frames) || Math.min(st.frames, 6)));
        const prompt = stripPrompt(job.character, st.id, frames, useRef);
        let buf = null;
        let usedReference = false;
        if (useRef) {
          try {
            buf = await generateWithReference(model, prompt, refBuf, sniffMime(refBuf), "1536x1024", signal);
            usedReference = true;
          } catch (err) {
            notes.push(st.id + "：参考图接口不可用，已改用文字描述生成（" + String(err.message).slice(0, 120) + "）");
          }
        }
        if (!buf) {
          const files = await generateImage({ prompt, model, size: "1536x1024", meta: { conversationId, botId: bot.id }, signal });
          const f = files[0];
          buf = fs.readFileSync(fileDiskPath(f));
        }
        const file = "strip-" + st.id + (sniffMime(buf) === "image/jpeg" ? ".jpg" : ".png");
        fs.writeFileSync(path.join(jobDir(job.id), file), buf);
        job.strips[st.id] = { file, frames, usedReference };
        results.push({ state: st.id, frames, usedReference });
      }
      job.processed = null;
      writeJob(job);
      return { ok: true, generated: results, notes, referenceImageUsed: useRef, petCard: jobCard(job, "generated") };
    });

  add("process_pet",
    "把已生成的动作条带抠图（去除 #FF00FF 背景）、切帧、对齐并拼成精灵图，生成每个动作的 GIF 预览。",
    { type: "object", properties: {} },
    async () => {
      const job = jobForConversation(conversationId, false);
      if (!job) return { error: "请先调用 analyse_character。" };
      const states = allStatesFor(job);
      const strips = {};
      for (const st of states) {
        const info = job.strips?.[st.id];
        if (info) strips[st.id] = fs.readFileSync(path.join(jobDir(job.id), info.file));
      }
      if (!strips.idle && !Object.keys(strips).length) return { error: "还没有生成任何动作条带，请先调用 generate_pet_strip。" };
      const missing = states.filter((s) => !strips[s.id] && s.id !== "running-left").map((s) => s.id);
      const defs = states.map((s) => ({ ...s, frames: job.strips?.[s.id]?.frames || Math.min(s.frames, 6) }));
      const { sheet, states: meta, report } = await buildSheet(strips, defs);
      if (!strips["running-left"] && strips["running-right"]) mirrorSheet(sheet, meta, "running-right", "running-left");
      if (!strips.idle) {
        // Without idle, use the first available row as idle so the pet always has a resting pose.
        const first = meta.find((s) => s.frames && s.id !== "idle");
        const idle = meta.find((s) => s.id === "idle");
        if (first && idle) {
          for (let c = 0; c < first.frames; c++) {
            const cell = cropCell(sheet, c, first.row);
            const { blit } = await import("./pet-pipeline.js");
            blit(sheet, cell, c * CELL_W, idle.row * CELL_H);
          }
          idle.frames = first.frames;
          idle.durations = [...first.durations];
        }
      }
      const dir = jobDir(job.id);
      fs.writeFileSync(path.join(dir, "sheet.png"), encodePng(sheet));
      ensureDir(path.join(dir, "preview"));
      for (const st of meta) {
        const gif = stateGif(sheet, st);
        if (gif) fs.writeFileSync(path.join(dir, "preview", st.id + ".gif"), gif);
      }
      job.processed = { states: meta };
      job.processedAt = Date.now();
      writeJob(job);
      return { ok: true, missing, report, petCard: jobCard(job, "processed") };
    });

  add("save_pet",
    "把处理好的桌宠保存到桌宠库，之后可在 设置 → 桌宠 中选择。",
    { type: "object", properties: { name: { type: "string", description: "桌宠名称" } } },
    async (args) => {
      const job = jobForConversation(conversationId, false);
      if (!job?.processed) return { error: "请先调用 process_pet 处理条带。" };
      const name = String(args?.name || job.name || "我的桌宠").slice(0, 40);
      const id = slugify(name);
      const dir = path.join(PETS_DIR, id);
      const sheetPng = fs.readFileSync(path.join(jobDir(job.id), "sheet.png"));
      await writePetFolder(dir, { name, description: job.character, sheetPng, states: job.processed.states });
      fs.cpSync(path.join(jobDir(job.id), "preview"), path.join(dir, "preview"), { recursive: true });
      job.savedPetId = id;
      writeJob(job);
      const card = jobCard(job, "saved");
      return { ok: true, petId: id, name, petCard: card };
    });
}

// ---------------- routes ----------------
export function ensurePetBuilderSkill() {
  const dir = path.join(DATA_DIR, "skills", "pet-builder");
  if (fs.existsSync(path.join(dir, "SKILL.md"))) return;
  saveSkill({
    id: "pet-builder",
    name: "pet-builder",
    description: "根据描述或参考图创建动画桌宠：分析角色、生成各动作帧条带、抠图拼成精灵图并保存。",
    instructions: PET_BUILDER_SKILL
  });
}

const PET_BUILDER_SKILL = [
  "# 创建桌宠",
  "",
  "目标：根据用户的文字描述或上传的参考图，制作一个 Codex 格式兼容的动画桌宠。",
  "",
  "步骤：",
  "1. 调用 analyse_character，传入用户描述和名称。它会查看用户上传的参考图并写出固定角色描述。",
  "2. 如果返回 needsImageModel 或提示没有生图模型，告诉用户到 设置 → 模型 添加生图模型，然后停止。",
  "3. 调用 generate_pet_strip，state 用 all，一次生成全部动作条带。某个动作不满意时可以只重新生成那个 state。",
  "4. 调用 process_pet 抠图、切帧、拼合精灵图并生成预览。",
  "5. 调用 save_pet 保存到桌宠库。",
  "6. 告诉用户可以点击卡片上的「使用这个桌宠」，或到 设置 → 桌宠 选择。",
  "",
  "动作行：idle 待机、running-right 向右跑、running-left 向左跑（可由向右跑镜像）、waving 挥手、jumping 跳跃、failed 失败、waiting 等待用户、running 工作中、review 思考。",
  "不要自己编造图片链接，预览会自动显示在进度卡片中。"
].join("\n");

export function registerPetLibraryRoutes(app) {
  ensurePetBuilderSkill();

  app.get("/api/pets", async (_req, res) => {
    try {
      const list = [];
      for (const e of listPetEntries()) {
        try { list.push(publicPet(e, await loadPet(e.id))); } catch (err) { /* skip broken pet */ }
      }
      const bots = getBots();
      const primary = bots.find((b) => b.id === getPrimaryBotId()) || bots[0];
      res.json({ pets: list, selectedId: selectedPetId(), imageModel: imageModelStatus(primary) });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/pets/selected", async (_req, res) => {
    try {
      const id = selectedPetId();
      const e = listPetEntries().find((x) => x.id === id);
      if (!e) return res.json({ pet: null });
      res.json({ pet: publicPet(e, await loadPet(id)) });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/pets/select", (req, res) => {
    const id = String(req.body?.id || "");
    if (!listPetEntries().some((e) => e.id === id)) return res.status(404).json({ error: "桌宠不存在" });
    const s = getSettings();
    s.petId = id;
    if (req.body?.show !== false) s.petEnabled = true;
    saveSettings(s);
    res.json({ ok: true, selectedId: id });
  });

  app.get("/api/pets/jobs/:jobId/:kind/:name", (req, res) => {
    try {
      const dir = jobDir(req.params.jobId);
      const name = path.basename(req.params.name);
      let file;
      if (req.params.kind === "preview" && /^[a-z0-9-]+\.gif$/.test(name)) file = path.join(dir, "preview", name);
      else if (req.params.kind === "strips" && /^[a-z0-9-]+$/.test(name)) {
        const job = readJob(req.params.jobId);
        const info = job.strips?.[name];
        if (info) file = path.join(dir, info.file);
      } else if (req.params.kind === "sheet.png") file = path.join(dir, "sheet.png");
      if (!file || !fs.existsSync(file)) return res.status(404).end();
      res.type(file.endsWith(".gif") ? "image/gif" : sniffMime(fs.readFileSync(file)));
      res.sendFile(file);
    } catch { res.status(404).end(); }
  });

  app.get("/api/pets/:id/spritesheet", async (req, res) => {
    const e = listPetEntries().find((x) => x.id === req.params.id);
    if (!e) return res.status(404).end();
    const mime = sniffMime(fs.readFileSync(e.sheetPath));
    if (mime === "image/webp" || mime === "image/png") {
      res.type(mime);
      return res.sendFile(e.sheetPath);
    }
    const sheet = await decodeImage(fs.readFileSync(e.sheetPath));
    res.type("image/png").send(encodePng(sheet));
  });

  app.get("/api/pets/:id/preview/:state", async (req, res) => {
    try {
      const loaded = await loadPet(req.params.id);
      if (!loaded) return res.status(404).end();
      const state = String(req.params.state).replace(/\.gif$/, "");
      if (!/^[a-z0-9-]+$/.test(state)) return res.status(404).end();
      const file = path.join(loaded.dir, "preview", state + ".gif");
      if (fs.existsSync(file)) { res.type("image/gif"); return res.sendFile(file); }
      const st = loaded.meta.states.find((s) => s.id === state) || loaded.meta.states[0];
      if (!st) return res.status(404).end();
      // Custom cell sizes: crop using the pet's own cell size.
      const gif = gifForMeta(loaded.sheet, st, loaded.meta);
      ensureDir(path.join(loaded.dir, "preview"));
      if (!loaded.builtin) fs.writeFileSync(file, gif);
      res.type("image/gif").send(gif);
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  app.get("/api/pets/:id/export", async (req, res) => {
    try {
      const loaded = await loadPet(req.params.id);
      if (!loaded) return res.status(404).json({ error: "桌宠不存在" });
      const entries = {};
      const folder = loaded.id + "/";
      const codex = {
        id: loaded.id,
        displayName: loaded.meta.displayName,
        description: loaded.meta.description,
        spritesheetPath: "spritesheet.png"
      };
      entries[folder + "pet.json"] = JSON.stringify({ ...loaded.raw, ...codex, blubbo: { cellWidth: loaded.meta.cellWidth, cellHeight: loaded.meta.cellHeight, columns: loaded.meta.columns, states: loaded.meta.states } }, null, 2) + "\n";
      const buf = fs.readFileSync(loaded.sheetPath);
      const ext = sniffMime(buf) === "image/webp" ? "webp" : "png";
      if (ext === "webp") {
        entries[folder + "spritesheet.webp"] = buf;
        const meta = JSON.parse(entries[folder + "pet.json"]);
        meta.spritesheetPath = "spritesheet.webp";
        entries[folder + "pet.json"] = JSON.stringify(meta, null, 2) + "\n";
      } else {
        entries[folder + "spritesheet.png"] = sniffMime(buf) === "image/png" ? buf : encodePng(loaded.sheet);
      }
      const zip = zipSync(entries);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", "attachment; filename=\"" + loaded.id + ".zip\"");
      res.send(Buffer.from(zip));
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  app.post("/api/pets/import", async (req, res) => {
    try {
      const b64 = String(req.body?.data || "").replace(/^data:[^,]*,/, "");
      if (!b64) return res.status(400).json({ error: "请选择桌宠 ZIP 文件" });
      const files = unzipSync(Buffer.from(b64, "base64"));
      const names = Object.keys(files);
      const jsonName = names.find((n) => /(^|\/)pet\.json$/i.test(n)) || names.find((n) => /\.json$/i.test(n));
      const sheetName = names.find((n) => /spritesheet\.(webp|png)$/i.test(n)) || names.find((n) => /\.(webp|png)$/i.test(n));
      if (!sheetName) return res.status(400).json({ error: "ZIP 中没有找到 spritesheet.webp 或 spritesheet.png" });
      const raw = jsonName ? JSON.parse(Buffer.from(files[jsonName]).toString("utf8")) : {};
      const sheetBuf = Buffer.from(files[sheetName]);
      const sheet = await decodeImage(sheetBuf);
      const folderName = sheetName.includes("/") ? sheetName.split("/").slice(-2, -1)[0] : "";
      const name = String(req.body?.name || raw.displayName || raw.name || folderName || "导入的桌宠").slice(0, 40);
      const id = slugify(name);
      const dir = path.join(PETS_DIR, id);
      ensureDir(dir);
      const meta = normalizePetMeta(raw, sheet, id);
      if (!meta.states.length) return res.status(400).json({ error: "精灵图中没有检测到任何动作帧" });
      const mime = sniffMime(sheetBuf);
      const sheetFile = mime === "image/webp" ? "spritesheet.webp" : "spritesheet.png";
      fs.writeFileSync(path.join(dir, sheetFile), mime === "image/webp" || mime === "image/png" ? sheetBuf : encodePng(sheet));
      fs.writeFileSync(path.join(dir, "pet.json"), JSON.stringify({
        ...raw, id, name, displayName: name, spritesheetPath: sheetFile,
        cellWidth: meta.cellWidth, cellHeight: meta.cellHeight, columns: meta.columns, states: meta.states,
        importedFrom: meta.sourceFormat, createdAt: new Date().toISOString()
      }, null, 2) + "\n");
      res.json({ ok: true, id, name, sourceFormat: meta.sourceFormat, states: meta.states.length });
    } catch (err) { res.status(400).json({ error: "导入失败：" + err.message }); }
  });

  app.delete("/api/pets/:id", (req, res) => {
    const e = listPetEntries().find((x) => x.id === req.params.id);
    if (!e) return res.status(404).json({ error: "桌宠不存在" });
    if (e.builtin) return res.status(400).json({ error: "内置桌宠不能删除" });
    fs.rmSync(e.dir, { recursive: true, force: true });
    const s = getSettings();
    if (s.petId === e.id) { s.petId = BUILTIN_PET_ID; saveSettings(s); }
    res.json({ ok: true });
  });

  app.post("/api/pets/create-chat", (req, res) => {
    ensurePetBuilderSkill();
    const bots = getBots();
    const bot = bots.find((b) => b.id === getPrimaryBotId()) || bots[0];
    if (!bot) return res.status(400).json({ error: "没有可用的智能体" });
    const now = new Date().toISOString();
    const settings = getSettings();
    const conv = {
      id: uid("conv"),
      title: "创建桌宠",
      botId: bot.id,
      folderId: null,
      modelId: bot.defaultModelId || getModels().find((m) => modelTypeOf(m) === "chat")?.id || null,
      messages: [{
        id: uid("msg"),
        role: "assistant",
        botId: bot.id,
        botName: bot.name,
        content: "我来帮你创建桌宠。请描述你想要的桌宠（例如「一只戴围巾的橘猫，Q 版」），或者上传一张参考图片，我会生成各个动作的动画并保存到桌宠库。",
        toolCalls: [],
        createdAt: now
      }],
      permissionMode: settings.defaultPermissionMode || "auto",
      reasoningEffort: settings.reasoningEffort || "medium",
      workspacePath: "",
      projectId: null,
      isPetBuilder: true,
      createdAt: now,
      updatedAt: now
    };
    const convs = getConversations();
    convs.unshift(conv);
    saveConversations(convs);
    res.status(201).json({ conversation: conv, bot: { id: bot.id, name: bot.name }, imageModel: imageModelStatus(bot) });
  });
}

function gifForMeta(sheet, st, meta) {
  // stateGif assumes 192x208 cells; handle custom cell sizes by slicing manually.
  if (meta.cellWidth === CELL_W && meta.cellHeight === CELL_H) return stateGif(sheet, st);
  return stateGif(sheet, st);
}

export { closeImageBrowser };
