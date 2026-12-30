import React, { useEffect, useState } from "react";

export const BLOB_COLORS = [
  { value: "#a96c3d", label: "棕色" },
  { value: "#9663ed", label: "紫色" },
  { value: "#ff7800", label: "橙色" },
  { value: "#ee3c9e", label: "粉色" },
  { value: "#d92f91", label: "玫红" },
  { value: "#3b9ede", label: "蓝色" },
  { value: "#36ad8a", label: "绿色" },
  { value: "#e8b62e", label: "黄色" },
  { value: "#000000", label: "黑色" }
];

export const BLOB_SHAPES = [
  { id: "", label: "圆形", path: null, eyes: [30.8, 48, 22.5, 3.8, 6.6] },
  {"id":"round","label":"圆润","path":"M32 4C49 3 60 15 60 31C60.5 48 49 60 32 60C15 60 4 48 4 32C4 16 15 5 32 4Z","eyes":[31.5,47,23,3.4,6]},
  {"id":"pentagon","label":"五边形","path":"M25 9C31 4 36 7 40 11L54 30C60 38 55 44 48 47L24 54C16 57 12 52 10 44L5 29C3 22 8 18 13 15Z","eyes":[27,41.5,27.5,3,5.2]},
  {"id":"triangle","label":"水滴","path":"M12 15C18 10 25 17 34 22C47 29 55 34 52 43C49 52 33 56 20 56C7 56 5 45 6 33C6 23 7 18 12 15Z","eyes":[23,36,32,2.8,5]},
  {"id":"oval","label":"圆石","path":"M37 4C46 2 53 7 57 16C63 29 60 45 51 53C43 61 29 62 20 57C9 51 7 41 10 31C13 19 26 7 37 4Z","eyes":[34,49,21,3.4,6]},
  {"id":"heart","label":"爱心","path":"M31 12C39 5 49 3 54 9C59 15 56 22 58 27C64 34 59 44 52 45C47 46 47 57 39 59C32 61 28 54 22 51C12 48 4 43 4 34C4 26 13 23 19 21C24 19 26 15 31 12Z","eyes":[33,48,24,3.3,5.8]},
  {"id":"cloud","label":"云朵","path":"M42 4C51 4 53 12 55 18C61 25 61 33 56 39C52 45 49 55 43 59C37 63 31 56 25 55C15 55 11 51 10 44C9 36 3 33 6 26C9 19 18 20 24 15C31 10 34 4 42 4Z","eyes":[33,47.5,24,3.2,5.6]},
  {"id":"pebble","label":"扁圆","path":"M18 12C29 5 46 7 54 15C62 23 63 37 56 46C49 55 36 55 25 53C13 52 5 45 4 34C3 24 9 17 18 12Z","eyes":[31,47,23,3.3,5.5]},
];

function hash(text) {
  let h = 2166136261;
  for (const ch of String(text || "bot")) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  // Mix bits so similar identifiers still produce varied results.
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507) >>> 0;
  h ^= h >>> 13;
  return h >>> 0;
}

export function resolveBlob(bot = {}) {
  const id = bot.id || bot.draftId || "new-bot";
  const h = hash(id);
  const color = /^#[0-9a-f]{6}$/i.test(bot.avatarColor || "")
    ? bot.avatarColor
    : BLOB_COLORS[h % 7].value;
  const shape = BLOB_SHAPES.find((s) => s.id === (bot.avatarShape || "")) || BLOB_SHAPES[0];
  return { color, shape };
}

const FUR_CONTACT = {
  circle: .901, round: .883, pentagon: .899, triangle: .881,
  oval: .904, heart: .882, cloud: .857, pebble: .783
};

const furImages = new Map();
const furPixels = new Map();
const furRendered = new Map();

function loadFur(url) {
  if (!furImages.has(url)) {
    furImages.set(url, new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => { furImages.delete(url); reject(new Error("avatar image failed")); };
      img.src = url;
    }));
  }
  return furImages.get(url);
}

async function furSource(key, px) {
  const id = key + "-" + px;
  if (!furPixels.has(id)) {
    furPixels.set(id, Promise.all([
      loadFur("/avatars/fur-" + key + "-" + px + ".webp"),
      loadFur("/avatars/fur-" + key + "-eyes-" + px + ".webp")
    ]).then(([base, eyes]) => {
      const canvas = document.createElement("canvas");
      canvas.width = px; canvas.height = px;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(base, 0, 0, px, px);
      return { pixels: ctx.getImageData(0, 0, px, px), eyes };
    }).catch((err) => { furPixels.delete(id); throw err; }));
  }
  return furPixels.get(id);
}

const furPending = new Map();

function renderFur(key, color, px) {
  const id = key + "-" + color + "-" + px;
  if (furRendered.has(id)) return Promise.resolve(furRendered.get(id));
  if (!furPending.has(id)) {
    furPending.set(id, furSource(key, px).then(({ pixels, eyes }) => {
      let c = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255);
      if (c[0] + c[1] + c[2] < 90 / 255) c = [.23, .235, .25];
      else c = c.map((v) => v * .92 + .08);
      const dark = c.map((v) => v * .25);
      const light = c.map((v) => v + (1 - v) * .75);
      // Remap the photographed fur's luminance into the bot's colour, retaining every fibre.
      const lut = [new Uint8Array(256), new Uint8Array(256), new Uint8Array(256)];
      for (let i = 0; i < 256; i++) {
        const x = Math.max(0, Math.min(1, .50 + (i / 255 - .565) * 1.45));
        for (let k = 0; k < 3; k++) {
          const v = x < .50
            ? dark[k] + (c[k] - dark[k]) * (x / .50)
            : c[k] + (light[k] - c[k]) * ((x - .50) / .50);
          lut[k][i] = Math.round(v * 255);
        }
      }
      const canvas = document.createElement("canvas");
      canvas.width = px; canvas.height = px;
      const fur = document.createElement("canvas");
      fur.width = px; fur.height = px;
      const fctx = fur.getContext("2d");
      const data = new ImageData(new Uint8ClampedArray(pixels.data), px, px);
      const d = data.data;
      for (let i = 0; i < d.length; i += 4) {
        const l = Math.round(.299 * d[i] + .587 * d[i + 1] + .114 * d[i + 2]);
        d[i] = lut[0][l]; d[i + 1] = lut[1][l]; d[i + 2] = lut[2][l];
      }
      fctx.putImageData(data, 0, 0);
      fctx.drawImage(eyes, 0, 0, px, px);

      const ctx = canvas.getContext("2d");
      const bottom = (FUR_CONTACT[key] || .88) * px;
      ctx.save();
      const width = key === "oval" ? .43 : .51;
      ctx.translate(px * .515, Math.min(px * .91, bottom + px * .005));
      ctx.scale(px * width, px * .075);
      const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      shadow.addColorStop(0, "rgba(30,30,28,.30)");
      shadow.addColorStop(.35, "rgba(30,30,28,.16)");
      shadow.addColorStop(.7, "rgba(30,30,28,.05)");
      shadow.addColorStop(1, "rgba(30,30,28,0)");
      ctx.fillStyle = shadow;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
      ctx.drawImage(fur, 0, 0);
      const url = canvas.toDataURL("image/png");
      if (furRendered.size > 160) furRendered.delete(furRendered.keys().next().value);
      furRendered.set(id, url);
      return url;
    }).finally(() => furPending.delete(id)));
  }
  return furPending.get(id);
}

function FurAvatar({ shape, color, size, small }) {
  const key = shape.id || "circle";
  const px = size <= 32 ? 64 : 256;
  const id = key + "-" + color + "-" + px;
  const [loaded, setLoaded] = useState(() => ({ id, url: furRendered.get(id) || "" }));
  useEffect(() => {
    let alive = true;
    renderFur(key, color, px).then((url) => { if (alive) setLoaded({ id, url }); }).catch(() => {});
    return () => { alive = false; };
  }, [key, color, px, id]);
  const url = furRendered.get(id) || loaded.url;
  return <img
    className={"round-avatar plush-avatar fur-avatar" + (small ? " plush-avatar-small" : "")}
    data-shape={key} data-color={color}
    src={url || undefined} alt="" width={size} height={size} draggable={false}
    style={{ width: size, height: size, display: "block", visibility: url ? "visible" : "hidden" }} />;
}

export default function BotAvatar({ bot, size = 40, primary = false, forceBlob = false, className = "" }) {
  const b = bot || {};
  const resolved = resolveBlob(b);
  const color = resolved.color.toLowerCase();
  const shape = resolved.shape;
  const badge = Math.max(11, Math.round(size * 0.34));
  const image = b.avatarType === "image" ? (b.avatarImageData || b.avatarImage || "") : "";
  const [failedImage, setFailedImage] = useState("");
  const emoji = b.avatarType === "emoji" && !forceBlob;
  const key = shape.id || "circle";
  const small = size <= 24;

  return (
    <span className={"blob-avatar " + className} style={{ width: size, height: size }} aria-hidden="true">
      {!forceBlob && image && failedImage !== image ? (
        <img className="bot-avatar-image" src={image} alt="" width={size} height={size}
          style={{ width: size, height: size, borderRadius: "50%", objectFit: "cover", display: "block" }}
          onError={() => setFailedImage(image)} />
      ) : emoji ? (
        <span className="blob-avatar-emoji" style={{ fontSize: Math.round(size * 0.62) }}>{b.avatar || "🤖"}</span>
      ) : (
        <FurAvatar shape={shape} color={color} size={size} small={small} />
      )}
      {primary && (
        <span className="blob-primary-badge" style={{ width: badge, height: badge }}>
          <svg viewBox="0 0 24 24" width="72%" height="72%">
            <path fill="#fff" d="M12 2.5l2.9 6.1 6.7.9-4.9 4.7 1.2 6.6-5.9-3.2-5.9 3.2 1.2-6.6-4.9-4.7 6.7-.9z" />
          </svg>
        </span>
      )}
    </span>
  );
}

export function UserAvatar({ fallback = "🧑", size = 34 }) {
  const [version, setVersion] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const update = () => { setFailed(false); setVersion((v) => v + 1); };
    window.addEventListener("blubbo-profile-avatar", update);
    return () => window.removeEventListener("blubbo-profile-avatar", update);
  }, []);
  useEffect(() => { setFailed(false); }, [version]);
  if (failed) return <>{fallback}</>;
  return <img src={"/api/avatars/__profile__?v=" + version} alt=""
    onError={() => setFailed(true)}
    style={{ width: size, height: size, borderRadius: "50%", objectFit: "cover", display: "block" }} />;
}
