import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DATA_DIR, ensureDir } from "./store.js";

const DIR = path.join(DATA_DIR, "avatars");
const fileFor = (id) => {
  const s = String(id);
  const name = /^[a-zA-Z0-9_-]+$/.test(s) ? s : "id-" + crypto.createHash("sha256").update(s).digest("hex");
  return path.join(DIR, name + ".png");
};

export function decodeAvatar(data) {
  if (typeof data !== "string" || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(data)) {
    throw new Error("请上传有效的头像图片");
  }
  const buf = Buffer.from(data.slice(data.indexOf(",") + 1), "base64");
  if (buf.length > 2 * 1024 * 1024) throw new Error("头像图片不能超过 2MB");
  if (buf.length < 33 || !buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || buf.toString("ascii", 12, 16) !== "IHDR") {
    throw new Error("头像图片格式无效");
  }
  if (buf.readUInt32BE(16) !== 256 || buf.readUInt32BE(20) !== 256) throw new Error("头像图片必须裁剪为 256×256");
  return buf;
}

export function avatarChangeError(body) {
  if (!body || body.avatarImageData === undefined) return null;
  try { decodeAvatar(body.avatarImageData); return null; }
  catch (e) { return e.message; }
}

export function removeAvatar(id) {
  fs.rmSync(fileFor(id), { force: true });
}

function writeAvatar(id, data) {
  ensureDir(DIR);
  const buf = decodeAvatar(data);
  const file = fileFor(id);
  fs.writeFileSync(file + ".tmp", buf);
  fs.renameSync(file + ".tmp", file);
  return "/api/avatars/" + encodeURIComponent(id) + "?v=" + crypto.randomBytes(6).toString("hex");
}

export function applyAvatarChange(bot, body, previous = null) {
  const { avatarImageData, removeAvatarImage, ...rest } = body;
  bot.avatarImage = previous?.avatarImage || "";
  if (avatarImageData !== undefined) {
    bot.avatarImage = writeAvatar(bot.id, avatarImageData);
    bot.avatarType = "image";
  } else if (removeAvatarImage || bot.avatarType !== "image") {
    removeAvatar(bot.id);
    bot.avatarImage = "";
    if (bot.avatarType === "image") bot.avatarType = "blob";
  } else if (!bot.avatarImage) {
    bot.avatarType = "blob";
  }
  return bot;
}

export function registerAvatarRoutes(app) {
  app.get("/api/avatars/:id", (req, res) => {
    const file = fileFor(req.params.id);
    if (!fs.existsSync(file)) return res.status(404).end();
    res.set({ "Content-Type": "image/png", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    res.sendFile(file);
  });
  app.put("/api/profile/avatar", (req, res) => {
    try {
      const url = writeAvatar("__profile__", req.body?.avatarImageData);
      res.json({ url });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  app.delete("/api/profile/avatar", (_req, res) => {
    removeAvatar("__profile__");
    res.json({ ok: true });
  });
}
