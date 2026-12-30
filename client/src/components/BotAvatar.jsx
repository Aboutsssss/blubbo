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

let glossyDefs = null;
const definedGradients = new Set();

function gradientMarkup(id, color, dark = false) {
  const base = dark ? mix(color, "#303034", .85) : color;
  const light = mix(base, "#ffffff", dark ? .20 : .34);
  const middle = mix(base, "#ffffff", dark ? .04 : .10);
  const low = mix(base, "#000000", dark ? .30 : .10);
  const edge = mix(base, "#000000", dark ? .55 : .25);
  const side = mix(base, "#000000", dark ? .48 : .20);
  const sideLight = mix(base, "#ffffff", dark ? .08 : .18);
  return '<radialGradient id="' + id + '" cx=".32" cy=".25" r=".85" fx=".28" fy=".20">' +
      '<stop offset="0" stop-color="' + light + '"/>' +
      '<stop offset=".38" stop-color="' + middle + '"/>' +
      '<stop offset=".76" stop-color="' + low + '"/>' +
      '<stop offset="1" stop-color="' + edge + '"/>' +
    '</radialGradient>' +
    '<linearGradient id="' + id + '-side" x1="0" y1="0" x2=".8" y2="1">' +
      '<stop offset="0" stop-color="' + sideLight + '"/>' +
      '<stop offset=".45" stop-color="' + base + '"/>' +
      '<stop offset="1" stop-color="' + side + '"/>' +
    '</linearGradient>';
}

function ensureGlossyDefs(color) {
  if (typeof document === "undefined") return;
  if (!glossyDefs) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.id = "blubbo-glossy-defs";
    svg.setAttribute("aria-hidden", "true");
    svg.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none";
    let html = "";
    for (const shape of BLOB_SHAPES) {
      const key = shape.id || "circle";
      html += '<clipPath id="blubbo-glossy-clip-' + key + '" clipPathUnits="userSpaceOnUse">' + shapeMarkup(shape, "") + "</clipPath>";
    }
    html +=
      '<linearGradient id="blubbo-glossy-shine" x1="0" y1="0" x2=".85" y2="1">' +
        '<stop offset="0" stop-color="#fff" stop-opacity=".88"/>' +
        '<stop offset=".25" stop-color="#fff" stop-opacity=".72"/>' +
        '<stop offset=".5" stop-color="#fff" stop-opacity="0"/>' +
        '<stop offset="1" stop-color="#fff" stop-opacity="0"/>' +
      '</linearGradient>' +
      '<linearGradient id="blubbo-glossy-rim" x1="0" y1="0" x2=".8" y2="1">' +
        '<stop offset="0" stop-color="#000" stop-opacity="0"/>' +
        '<stop offset=".4" stop-color="#000" stop-opacity=".02"/>' +
        '<stop offset="1" stop-color="#000" stop-opacity=".28"/>' +
      '</linearGradient>' +
      '<linearGradient id="blubbo-glossy-bounce" x1="0" y1="0" x2="1" y2="0">' +
        '<stop offset="0" stop-color="#fff" stop-opacity="0"/>' +
        '<stop offset=".65" stop-color="#fff" stop-opacity=".08"/>' +
        '<stop offset="1" stop-color="#fff" stop-opacity=".30"/>' +
      '</linearGradient>' +
      '<radialGradient id="blubbo-glossy-soft" cx=".27" cy=".18" r=".65">' +
        '<stop offset="0" stop-color="#fff" stop-opacity=".32"/>' +
        '<stop offset=".55" stop-color="#fff" stop-opacity=".08"/>' +
        '<stop offset="1" stop-color="#fff" stop-opacity="0"/>' +
      '</radialGradient>' +
      '<linearGradient id="blubbo-glossy-eye" x1=".15" y1="0" x2=".8" y2="1">' +
        '<stop offset="0" stop-color="#ffffff"/>' +
        '<stop offset=".62" stop-color="#fcfdfb"/>' +
        '<stop offset="1" stop-color="#dce6df"/>' +
      '</linearGradient>' +
      '<filter id="blubbo-glossy-blur" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.15"/></filter>' +
      '<filter id="blubbo-glossy-rim-blur" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.5"/></filter>' +
      '<filter id="blubbo-glossy-eye-shadow" x="-60%" y="-40%" width="220%" height="200%">' +
        '<feDropShadow dx=".25" dy=".85" stdDeviation=".55" flood-color="#103d32" flood-opacity=".28"/>' +
      '</filter>' +
      gradientMarkup("blubbo-glossy-darktheme", "#000000", true);
    glossyDefs = document.createElementNS(ns, "defs");
    glossyDefs.innerHTML = html;
    svg.appendChild(glossyDefs);
    document.body.appendChild(svg);
  }
  const id = "blubbo-glossy-c-" + color.slice(1);
  if (!definedGradients.has(id)) {
    definedGradients.add(id);
    const rgb = [1, 3, 5].reduce((sum, i) => sum + parseInt(color.slice(i, i + 2), 16), 0);
    glossyDefs.insertAdjacentHTML("beforeend", gradientMarkup(id, color, rgb < 90));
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
  const gradient = "blubbo-glossy-c-" + color.slice(1);

  // Definitions are shared by every avatar using the same color or shape.
  ensureGlossyDefs(color);

  const eyeW = 9.6 * face.scale;
  const eyeH = 21.2 * face.scale;
  const gap = 9.2 * face.scale;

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
          className={"round-avatar glossy-avatar" + (small ? " glossy-avatar-small" : "")}
          data-shape={key}>
          <Shape shape={shape}
            fill={"url(#" + gradient + (small ? "" : "-side") + ")"}
            className={dark ? (small ? "blob-dark glossy-dark-fill" : "blob-dark glossy-dark-side") : undefined} />
          {!small && (
            <g clipPath={"url(#blubbo-glossy-clip-" + key + ")"}>
              <g transform={around(face, .84, 0, 0)}>
                <Shape shape={shape} fill={"url(#" + gradient + ")"}
                  className={dark ? "blob-dark glossy-dark-fill" : undefined} />
              </g>
              <g transform={around(face, .84, 0, 0)}>
                <Shape shape={shape} fill="none" stroke={"url(#" + gradient + ")"} strokeWidth="4.2"
                  filter="url(#blubbo-glossy-blur)"
                  className={dark ? "glossy-dark-stroke" : undefined} />
              </g>
              <Shape shape={shape} fill="url(#blubbo-glossy-soft)" />
              <Shape shape={shape} fill="none" stroke="url(#blubbo-glossy-rim)" strokeWidth="5"
                filter="url(#blubbo-glossy-rim-blur)" />
              <g transform={around(face, .86, 0, 0)}>
                <Shape shape={shape} fill="none" stroke="url(#blubbo-glossy-shine)" strokeWidth="4.6"
                  strokeLinecap="round" strokeLinejoin="round" filter="url(#blubbo-glossy-blur)" />
              </g>
              <g transform={around(face, .86, 0, 0)}>
                <Shape shape={shape} fill="none" stroke="url(#blubbo-glossy-shine)" strokeWidth="1.5"
                  strokeLinecap="round" strokeLinejoin="round" opacity=".38" />
              </g>
              <Shape shape={shape} fill="none" stroke="url(#blubbo-glossy-bounce)" strokeWidth="1.3" />
            </g>
          )}
          <g className="glossy-eyes" filter={small ? undefined : "url(#blubbo-glossy-eye-shadow)"}>
            {[-1, 1].map((side) => (
              <rect key={side}
                x={face.x + side * gap - eyeW / 2} y={face.y - eyeH / 2}
                width={eyeW} height={eyeH} rx={eyeW / 2}
                fill={small ? "#fff" : "url(#blubbo-glossy-eye)"}
                stroke={small ? "none" : "rgba(20,60,55,.22)"} strokeWidth={small ? 0 : 0.7} />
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
