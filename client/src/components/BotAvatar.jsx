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

const FACE = {
  circle:   { x: 32, y: 29.5, scale: 1,    cx: 32, cy: 32 },
  round:    { x: 32, y: 29.5, scale: .96,  cx: 32, cy: 32 },
  pentagon: { x: 28.8, y: 29.5, scale: .80, cx: 30, cy: 31 },
  triangle: { x: 24.5, y: 34.5, scale: .72, cx: 28, cy: 36 },
  oval:     { x: 35, y: 31, scale: .86,    cx: 34.5, cy: 32 },
  heart:    { x: 34, y: 30.5, scale: .84,  cx: 33.5, cy: 32 },
  cloud:    { x: 33.5, y: 30, scale: .86,  cx: 33, cy: 32 },
  pebble:   { x: 33, y: 28.5, scale: .84,  cx: 33, cy: 31 }
};

function mix(hex, target, amount) {
  const a = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const b = [1, 3, 5].map((i) => parseInt(target.slice(i, i + 2), 16));
  return "#" + a.map((v, i) => Math.round(v + (b[i] - v) * amount).toString(16).padStart(2, "0")).join("");
}

function shapeMarkup(shape, attrs) {
  return shape.path
    ? '<path d="' + shape.path + '" ' + attrs + '/>'
    : '<circle cx="32" cy="32" r="31" ' + attrs + '/>';
}

let plushDefs = null;
const plushColors = new Set();

function plushGradient(id, color) {
  const rgb = [1, 3, 5].reduce((sum, i) => sum + parseInt(color.slice(i, i + 2), 16), 0);
  const dark = rgb < 90;
  const base = dark ? mix(color, "#3c3f44", .55) : mix(color, "#ffffff", .10);
  const light = mix(base, "#ffffff", dark ? .28 : .38);
  const mid = mix(base, "#ffffff", dark ? .06 : .06);
  const low = mix(base, "#000000", dark ? .18 : .10);
  const edge = mix(base, "#000000", dark ? .38 : .26);
  return '<radialGradient id="' + id + '" cx=".42" cy=".34" r=".78" fx=".40" fy=".28">' +
      '<stop offset="0" stop-color="' + light + '"/>' +
      '<stop offset=".45" stop-color="' + mid + '"/>' +
      '<stop offset=".82" stop-color="' + low + '"/>' +
      '<stop offset="1" stop-color="' + edge + '"/>' +
    '</radialGradient>';
}

function ensurePlushDefs(color) {
  if (typeof document === "undefined") return;
  if (!plushDefs) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.id = "blubbo-plush-defs";
    svg.setAttribute("aria-hidden", "true");
    svg.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none";
    let html = "";
    for (const shape of BLOB_SHAPES) {
      const key = shape.id || "circle";
      html += '<clipPath id="blubbo-plush-clip-' + key + '" clipPathUnits="userSpaceOnUse">' + shapeMarkup(shape, "") + "</clipPath>";
    }
    html +=
      // Soft felt silhouette: tiny fringe, not coarse noise.
      '<filter id="blubbo-plush-fuzz" x="-18%" y="-18%" width="136%" height="136%" color-interpolation-filters="sRGB">' +
        '<feTurbulence type="fractalNoise" baseFrequency="1.6" numOctaves="2" seed="4" result="fringe"/>' +
        '<feDisplacementMap in="SourceGraphic" in2="fringe" scale="1.1" xChannelSelector="R" yChannelSelector="G" result="fuzzed"/>' +
        '<feGaussianBlur in="fuzzed" stdDeviation="0.25"/>' +
      '</filter>' +
      '<filter id="blubbo-plush-fuzz-small" x="-18%" y="-18%" width="136%" height="136%" color-interpolation-filters="sRGB">' +
        '<feTurbulence type="fractalNoise" baseFrequency="1.2" numOctaves="1" seed="4" result="fringe"/>' +
        '<feDisplacementMap in="SourceGraphic" in2="fringe" scale="1.4" xChannelSelector="R" yChannelSelector="G"/>' +
      '</filter>' +
      '<filter id="blubbo-plush-halo" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">' +
        '<feTurbulence type="fractalNoise" baseFrequency="1.4" numOctaves="2" seed="6" result="n"/>' +
        '<feDisplacementMap in="SourceGraphic" in2="n" scale="2.4" xChannelSelector="R" yChannelSelector="G" result="d"/>' +
        '<feGaussianBlur in="d" stdDeviation="0.45"/>' +
      '</filter>' +
      '<filter id="blubbo-plush-fibers" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">' +
        '<feTurbulence type="fractalNoise" baseFrequency="3.2 0.7" numOctaves="2" seed="11" result="n"/>' +
        '<feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.55 -0.20" result="light"/>' +
        '<feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -0.45 0.26" result="dark"/>' +
        '<feMerge><feMergeNode in="dark"/><feMergeNode in="light"/></feMerge>' +
      '</filter>' +
      '<filter id="blubbo-plush-fibers-small" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">' +
        '<feTurbulence type="fractalNoise" baseFrequency="1.8 0.7" numOctaves="2" seed="11" result="n"/>' +
        '<feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.8 -0.28"/>' +
      '</filter>' +
'<radialGradient id="blubbo-plush-shade" cx=".5" cy=".42" r=".62">' +
        '<stop offset=".55" stop-color="#000" stop-opacity="0"/>' +
        '<stop offset="1" stop-color="#000" stop-opacity=".22"/>' +
      '</radialGradient>' +
      '<radialGradient id="blubbo-plush-top" cx=".38" cy=".22" r=".55">' +
        '<stop offset="0" stop-color="#fff" stop-opacity=".26"/>' +
        '<stop offset="1" stop-color="#fff" stop-opacity="0"/>' +
      '</radialGradient>' +
      '<radialGradient id="blubbo-plush-ground" cx=".5" cy=".5" r=".5">' +
        '<stop offset="0" stop-color="#1d2a24" stop-opacity=".28"/>' +
        '<stop offset=".7" stop-color="#1d2a24" stop-opacity=".10"/>' +
        '<stop offset="1" stop-color="#1d2a24" stop-opacity="0"/>' +
      '</radialGradient>' +
      '<linearGradient id="blubbo-plush-eye" x1=".2" y1="0" x2=".8" y2="1">' +
        '<stop offset="0" stop-color="#ffffff"/>' +
        '<stop offset=".7" stop-color="#f7f8f6"/>' +
        '<stop offset="1" stop-color="#d9dfdb"/>' +
      '</linearGradient>' +
      '<filter id="blubbo-plush-eye-shadow" x="-80%" y="-40%" width="260%" height="200%">' +
        '<feDropShadow dx="0" dy=".7" stdDeviation=".55" flood-color="#1b3a2c" flood-opacity=".35"/>' +
      '</filter>' +
      '<filter id="blubbo-plush-shadow-blur" x="-30%" y="-80%" width="160%" height="260%"><feGaussianBlur stdDeviation="1.6"/></filter>';
    plushDefs = document.createElementNS(ns, "defs");
    plushDefs.innerHTML = html;
    svg.appendChild(plushDefs);
    document.body.appendChild(svg);
  }
  const id = "blubbo-plush-c-" + color.slice(1);
  if (!plushColors.has(id)) {
    plushColors.add(id);
    plushDefs.insertAdjacentHTML("beforeend", plushGradient(id, color));
  }
}

function Shape({ shape, ...props }) {
  return shape.path ? <path d={shape.path} {...props} /> : <circle cx="32" cy="32" r="31" {...props} />;
}

function around(face, scale, dx = 0, dy = 0) {
  return "translate(" + (face.cx + dx) + " " + (face.cy + dy) + ") scale(" + scale + ") translate(" + (-face.cx) + " " + (-face.cy) + ")";
}

export default function BotAvatar({ bot, size = 40, primary = false, forceBlob = false, className = "" }) {
  const b = bot || {};
  const resolved = resolveBlob(b);
  const color = resolved.color.toLowerCase();
  const shape = resolved.shape;
  const badge = Math.max(11, Math.round(size * 0.34));
  const dark = parseInt(color.slice(1, 3), 16) + parseInt(color.slice(3, 5), 16) + parseInt(color.slice(5, 7), 16) < 90;
  const image = b.avatarType === "image" ? (b.avatarImageData || b.avatarImage || "") : "";
  const [failedImage, setFailedImage] = useState("");
  const emoji = b.avatarType === "emoji" && !forceBlob;
  const key = shape.id || "circle";
  const face = FACE[key] || FACE.circle;
  const small = size <= 24;

  // Definitions are shared by every avatar using the same color or shape.
  ensurePlushDefs(color);

  const eyeW = 5.4 * face.scale;
  const eyeH = 11.2 * face.scale;
  const gap = 7.2 * face.scale;
  const fill = "url(#blubbo-plush-c-" + color.slice(1) + ")";
  const fuzz = small ? "url(#blubbo-plush-fuzz-small)" : "url(#blubbo-plush-fuzz)";
  const fibers = small ? "url(#blubbo-plush-fibers-small)" : "url(#blubbo-plush-fibers)";

  return (
    <span className={"blob-avatar " + className} style={{ width: size, height: size }} aria-hidden="true">
      {!forceBlob && image && failedImage !== image ? (
        <img className="bot-avatar-image" src={image} alt="" width={size} height={size}
          style={{ width: size, height: size, borderRadius: "50%", objectFit: "cover", display: "block" }}
          onError={() => setFailedImage(image)} />
      ) : emoji ? (
        <span className="blob-avatar-emoji" style={{ fontSize: Math.round(size * 0.62) }}>{b.avatar || "🤖"}</span>
      ) : (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none"
          className={"round-avatar plush-avatar" + (small ? " plush-avatar-small" : "")}
          data-shape={key} style={{ overflow: "visible" }}>
          {!small && <ellipse cx="32" cy="60.5" rx="24" ry="3.6" fill="url(#blubbo-plush-ground)" />}
          <g transform="translate(32 32) scale(.92) translate(-32 -32)">
            <g filter={fuzz}>
              <Shape shape={shape} fill={fill} />
            </g>
            <g clipPath={"url(#blubbo-plush-clip-" + key + ")"}>
              <rect x="-4" y="-4" width="72" height="72" filter={fibers} opacity={small ? ".55" : ".72"} style={{ mixBlendMode: "soft-light" }} />
              <Shape shape={shape} fill="url(#blubbo-plush-top)" />
              <Shape shape={shape} fill="url(#blubbo-plush-shade)" />
            </g>
            <g filter={small ? fuzz : "url(#blubbo-plush-halo)"} opacity=".55">
              <Shape shape={shape} fill="none" stroke={fill} strokeWidth="2.2" />
            </g>
          </g>
          <g className="plush-eyes" filter={small ? undefined : "url(#blubbo-plush-eye-shadow)"}>
            {[-1, 1].map((side) => (
              <rect key={side}
                x={face.x + side * gap - eyeW / 2} y={face.y - eyeH / 2}
                width={eyeW} height={eyeH} rx={eyeW / 2}
                fill={small ? "#fff" : "url(#blubbo-plush-eye)"} />
            ))}
          </g>
        </svg>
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
