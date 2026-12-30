import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, ensureDir } from "./store.js";

export const SKILLS_DIR = path.join(DATA_DIR, "skills");

function slugify(text) {
  const cleaned = String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || `skill-${Date.now().toString(36)}`;
}

export function parseSkillMarkdown(raw, fallbackId = "") {
  const text = String(raw || "").replace(/\r\n/g, "\n");
  const fmMatch = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  let meta = {};
  let body = text;
  if (fmMatch) {
    const fmLines = fmMatch[1].split("\n");
    for (const line of fmLines) {
      const idx = line.indexOf(":");
      if (idx > 0) {
        const key = line.slice(0, idx).trim();
        let val = line.slice(idx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        meta[key] = val;
      }
    }
    body = fmMatch[2].trim();
  }
  const name = meta.name || fallbackId || "未命名技能";
  const description = meta.description || "";
  const tags = meta.tags
    ? meta.tags.split(/[,，]/).map((s) => s.trim()).filter(Boolean)
    : [];
  return { name, description, tags, instructions: body };
}

export function serializeSkillMarkdown({ name, description, tags = [], instructions = "" }) {
  const safeName = String(name || "").replace(/\n/g, " ").trim();
  const safeDesc = String(description || "").replace(/\n/g, " ").trim();
  const safeTags = Array.isArray(tags) ? tags.join(", ") : String(tags || "");
  const lines = [
    "---",
    `name: ${safeName}`,
    `description: ${safeDesc}`
  ];
  if (safeTags) lines.push(`tags: ${safeTags}`);
  lines.push("---", "", String(instructions || "").trim(), "");
  return lines.join("\n");
}

const DEFAULT_SKILLS = [
  {
    id: "structured-writing",
    name: "structured-writing",
    description: "当用户要求撰写方案、报告、总结或清晰的结构化中文文档时使用此技能。",
    tags: ["写作", "效率"],
    instructions: `# 结构化写作规范

在输出方案、报告或总结时，请遵循以下结构：
1. **核心结论先行**：开头用 2-3 句话概括结论与关键数字。
2. **分模块展开**：使用清晰的二级标题，每段不超过 4 行，优先使用要点列表或对比表格。
3. **可执行行动项**：结尾列出下一步行动建议（负责人/优先级/时间节点）。
4. 避免空洞套话，语言克制、专业、易读。`
  },
  {
    id: "ecommerce-listing",
    name: "ecommerce-listing",
    description: "当用户需要撰写或优化 Amazon、Temu、独立站的商品标题、五点卖点或详情文案时使用此技能。",
    tags: ["电商", "Listing", "跨境"],
    instructions: `# 跨境电商 Listing 优化指南

为商品撰写英文或双语 Listing 时，请按以下流程：
1. **标题（Title）**：核心关键词前置，包含品牌/品类 + 核心功能 + 规格/数量 + 适用场景，控制在平台字符限制内。
2. **五点卖点（Bullet Points）**：每条以【核心卖点大写短语】开头，采用「特性 -> 使用场景 -> 用户收益」结构。
3. **合规检查**：避免绝对化医疗宣称与侵权词，突出材质、尺寸表、包装清单与售后安心点。
4. 如用户提供了商品图片，优先结合图片中的真实细节撰写，不编造不存在的参数。`
  }
];

export function seedDefaultSkills() {
  ensureDir(SKILLS_DIR);
  const existing = fs.readdirSync(SKILLS_DIR).filter((d) => {
    const p = path.join(SKILLS_DIR, d, "SKILL.md");
    return fs.existsSync(p);
  });
  const builderDir = path.join(SKILLS_DIR, "plugin-builder");
  if (!fs.existsSync(path.join(builderDir, "SKILL.md"))) {
    saveSkill({
      id: "plugin-builder",
      name: "plugin-builder",
      description: "创建 Blubbo 本地插件，生成 manifest.json 和 index.js 并放到 data/plugins。",
      instructions: "# 创建插件\n\n1. 确认插件要提供的工具、名称和插件 ID。ID 只能包含字母、数字、下划线和短横线。\n2. 在 Blubbo 的 data/plugins/<插件ID>/ 目录创建 manifest.json 和 index.js。manifest.json 包含 id、name、version、description 和 entry。index.js 导出 register()，返回 tools 数组，每个工具包含 name、description、parameters 和 execute。\n3. 不要把密钥写进插件代码。\n4. 写好后提醒用户在插件页重新扫描。"
    });
  }
  if (existing.length === 0) {
    for (const sk of DEFAULT_SKILLS) {
      saveSkill(sk);
    }
  }
}

export function listSkills() {
  seedDefaultSkills();
  const entries = fs.readdirSync(SKILLS_DIR, { withFileTypes: true });
  const skills = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillFile = path.join(SKILLS_DIR, entry.name, "SKILL.md");
    if (!fs.existsSync(skillFile)) continue;
    const stat = fs.statSync(skillFile);
    const raw = fs.readFileSync(skillFile, "utf8");
    const parsed = parseSkillMarkdown(raw, entry.name);
    skills.push({
      id: entry.name,
      ...parsed,
      rawMarkdown: raw,
      filePath: skillFile,
      updatedAt: stat.mtime.toISOString()
    });
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

export function getSkill(id) {
  const safeId = path.basename(String(id || ""));
  const skillFile = path.join(SKILLS_DIR, safeId, "SKILL.md");
  if (!fs.existsSync(skillFile)) return null;
  const stat = fs.statSync(skillFile);
  const raw = fs.readFileSync(skillFile, "utf8");
  return {
    id: safeId,
    ...parseSkillMarkdown(raw, safeId),
    rawMarkdown: raw,
    filePath: skillFile,
    updatedAt: stat.mtime.toISOString()
  };
}

export function getSkillByName(name) {
  const all = listSkills();
  const target = String(name || "").trim().toLowerCase();
  return all.find((s) => s.name.toLowerCase() === target || s.id.toLowerCase() === target) || null;
}

export function saveSkill({ id, name, description, tags, instructions }) {
  ensureDir(SKILLS_DIR);
  const skillId = path.basename(id ? String(id) : slugify(name));
  const dir = path.join(SKILLS_DIR, skillId);
  ensureDir(dir);
  const skillFile = path.join(dir, "SKILL.md");
  const md = serializeSkillMarkdown({ name: name || skillId, description, tags, instructions });
  fs.writeFileSync(skillFile, md, "utf8");
  return getSkill(skillId);
}

export function importSkillMarkdown(rawMarkdown, fallbackName = "") {
  const parsed = parseSkillMarkdown(rawMarkdown, fallbackName);
  const id = slugify(parsed.name || fallbackName);
  return saveSkill({ id, ...parsed });
}

export function deleteSkill(id) {
  const safeId = path.basename(String(id || ""));
  const dir = path.join(SKILLS_DIR, safeId);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
    return true;
  }
  return false;
}
