import fs from "node:fs";
import path from "node:path";
import { decodePng, encodePng, isPng } from "./png-codec.js";
import { encodeGif } from "./gif-codec.js";

export const CELL_W = 192;
export const CELL_H = 208;
export const COLUMNS = 8;

const rep = (n, v) => Array.from({ length: n }, () => v);
export const CODEX_STATES = [
  { id: "idle", label: "待机", frames: 6, durations: [280, 110, 110, 140, 140, 320], loop: true },
  { id: "running-right", label: "向右跑", frames: 8, durations: [...rep(7, 120), 220], loop: true },
  { id: "running-left", label: "向左跑", frames: 8, durations: [...rep(7, 120), 220], loop: true },
  { id: "waving", label: "挥手", frames: 4, durations: [...rep(3, 140), 280], loop: false },
  { id: "jumping", label: "跳跃", frames: 5, durations: [...rep(4, 140), 280], loop: false },
  { id: "failed", label: "失败", frames: 8, durations: [...rep(7, 140), 240], loop: false },
  { id: "waiting", label: "等待", frames: 6, durations: [...rep(5, 150), 260], loop: true },
  { id: "running", label: "工作中", frames: 6, durations: [...rep(5, 120), 220], loop: true },
  { id: "review", label: "思考", frames: 6, durations: [...rep(5, 150), 280], loop: true }
];
export const HOOD_STATES = [
  { id: "hood-down", label: "摘下帽子", frames: 4, durations: [160, 160, 160, 900], loop: false, hold: true },
  { id: "shy", label: "捂帽子", frames: 4, durations: [180, 180, 180, 600], loop: false },
  { id: "sleep", label: "睡觉", frames: 4, durations: [500, 500, 500, 500], loop: true },
  { id: "tilt", label: "歪头", frames: 4, durations: [200, 200, 400, 300], loop: false },
  { id: "heart", label: "比心", frames: 4, durations: [180, 180, 600, 300], loop: false }
];

export const STATE_PROMPTS = {
  "idle": "calm idle loop: standing, gentle breathing, one blink, subtle body bob",
  "running-right": "running toward the right side of the image, side view facing right, 8-frame run cycle with alternating legs and arms",
  "running-left": "running toward the left side of the image, side view facing left, 8-frame run cycle with alternating legs and arms",
  "waving": "greeting: raises one hand and waves hello, then lowers it",
  "jumping": "happy jump: crouch anticipation, lift off, peak in the air, descend, land",
  "failed": "sad disappointed reaction after a failure: shoulders drop, head lowers, small sigh",
  "waiting": "waiting patiently for the user: expectant look, small glance around, slight bounce",
  "running": "busy working in place, front-facing: focused effort, small determined motions, NOT running anywhere",
  "review": "thinking and reviewing: hand near chin, eyes looking up, focused inspecting",
  "hood-down": "pulls the black hood down off the head so the straight black hair is visible, ending with hood down",
  "shy": "shy: holds both sides of the hood near the cheeks with both hands, slight blush",
  "sleep": "sleeping: the hood is pulled down over the eyes, head nods gently, peaceful",
  "tilt": "curious: tilts the head to one side and back",
  "heart": "makes a heart shape with both hands in front of the chest"
};

// ---------- image loading ----------
let browserPromise = null;
async function browserDecode(buf, mime) {
  if (!browserPromise) {
    browserPromise = (async () => {
      const { chromium } = await import("playwright-core");
      const candidates = [
        process.env.BLUBBO_BROWSER_PATH,
        "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
      ].filter(Boolean);
      const exe = candidates.find((p) => { try { return fs.existsSync(p); } catch { return false; } });
      return chromium.launch({ executablePath: exe, args: ["--no-sandbox"] });
    })().catch((err) => { browserPromise = null; throw err; });
  }
  const browser = await browserPromise;
  const page = await browser.newPage();
  try {
    const dataUrl = "data:" + mime + ";base64," + Buffer.from(buf).toString("base64");
    const result = await page.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, c.width, c.height);
      let bin = "";
      const bytes = new Uint8Array(d.data.buffer);
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return { width: c.width, height: c.height, b64: btoa(bin) };
    }, dataUrl);
    return { width: result.width, height: result.height, data: new Uint8ClampedArray(Buffer.from(result.b64, "base64")) };
  } finally {
    await page.close().catch(() => {});
  }
}

export async function closeImageBrowser() {
  if (!browserPromise) return;
  const b = await browserPromise.catch(() => null);
  browserPromise = null;
  if (b) await b.close().catch(() => {});
}

export function sniffMime(buf) {
  const b = Buffer.from(buf);
  if (isPng(b)) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  if (b.toString("latin1", 0, 3) === "GIF") return "image/gif";
  return "application/octet-stream";
}

export async function decodeImage(buf) {
  const mime = sniffMime(buf);
  if (mime === "image/png") return decodePng(buf);
  if (mime === "application/octet-stream") throw new Error("无法识别的图片格式（支持 PNG、JPEG、WebP、GIF）");
  try {
    return await browserDecode(buf, mime);
  } catch (err) {
    throw new Error("无法解码 " + mime + " 图片，请改用 PNG 格式。" + (err.message ? "（" + err.message.slice(0, 120) + "）" : ""));
  }
}

// ---------- chroma key ----------
function dist(a, r, g, b) { return Math.sqrt((a[0] - r) ** 2 + (a[1] - g) ** 2 + (a[2] - b) ** 2); }

export function detectKeyColor(img) {
  const { width: w, height: h, data } = img;
  const pts = [[2, 2], [w - 3, 2], [2, h - 3], [w - 3, h - 3], [w >> 1, 2], [w >> 1, h - 3]];
  const cols = pts.map(([x, y]) => { const o = (y * w + x) * 4; return [data[o], data[o + 1], data[o + 2], data[o + 3]]; });
  if (cols.filter((c) => c[3] < 20).length >= 4) return null; // already transparent
  const opaque = cols.filter((c) => c[3] >= 20);
  const avg = [0, 1, 2].map((i) => Math.round(opaque.reduce((s, c) => s + c[i], 0) / opaque.length));
  return avg;
}

export function chromaKey(img, key, { inner = 60, outer = 150 } = {}) {
  const { width: w, height: h, data } = img;
  if (!key) return img;
  const out = new Uint8ClampedArray(data);
  const [kr, kg, kb] = key;
  // Which channels dominate the key decides despill.
  const magenta = kr > 140 && kb > 90 && kr - kg > 80 && kb - kg > 60;
  const green = kg > 140 && kg - kr > 60 && kg - kb > 60;
  for (let i = 0; i < out.length; i += 4) {
    if (out[i + 3] === 0) continue;
    const d = dist(key, out[i], out[i + 1], out[i + 2]);
    let a = 1;
    if (d <= inner) a = 0;
    else if (d < outer) a = (d - inner) / (outer - inner);
    if (a < 1) out[i + 3] = Math.round(out[i + 3] * a);
    if (a > 0 && (magenta || green)) {
      // Despill: pull the key's dominant channels down toward the other channel(s).
      if (magenta) {
        const limit = out[i + 1] + 40;
        if (out[i] > limit && out[i + 2] > limit) { out[i] = Math.min(out[i], limit + (a < 1 ? 0 : 30)); out[i + 2] = Math.min(out[i + 2], limit + (a < 1 ? 0 : 30)); }
      } else {
        const limit = Math.max(out[i], out[i + 2]) + 40;
        if (out[i + 1] > limit) out[i + 1] = limit;
      }
    }
  }
  // Remove isolated specks and fill tiny holes on alpha edges: simple 3x3 majority on near-transparent pixels.
  const alpha = new Uint8ClampedArray(w * h);
  for (let p = 0; p < w * h; p++) alpha[p] = out[p * 4 + 3];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      let solid = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (alpha[(y + dy) * w + x + dx] > 96) solid++;
      if (alpha[p] > 0 && alpha[p] < 200 && solid <= 1) out[p * 4 + 3] = 0;
    }
  }
  if (magenta || green) {
    // Edge despill: semi-transparent or boundary pixels take the colour of nearby solid interior pixels.
    const src = new Uint8ClampedArray(out);
    const isSpill = (o) => magenta ? (src[o] > src[o + 1] + 28 && src[o + 2] > src[o + 1] + 28) : (src[o + 1] > Math.max(src[o], src[o + 2]) + 28);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = y * w + x, o = p * 4;
      if (src[o + 3] === 0) continue;
      let boundary = src[o + 3] < 245;
      if (!boundary) {
        for (let dy = -1; dy <= 1 && !boundary; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h || src[(ny * w + nx) * 4 + 3] < 200) { boundary = true; break; }
        }
      }
      if (!boundary) continue;
      let r = 0, g = 0, b = 0, n = 0;
      for (let rad = 1; rad <= 4 && n < 3; rad++) {
        r = g = b = n = 0;
        for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const q = (ny * w + nx) * 4;
          if (src[q + 3] < 250 || isSpill(q)) continue;
          r += src[q]; g += src[q + 1]; b += src[q + 2]; n++;
        }
      }
      if (n >= 3) {
        if (isSpill(o) || src[o + 3] < 245) { out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; }
      } else if (isSpill(o)) {
        if (magenta) { out[o] = Math.min(out[o], out[o + 1] + 12); out[o + 2] = Math.min(out[o + 2], out[o + 1] + 12); }
        else out[o + 1] = Math.min(out[o + 1], Math.max(out[o], out[o + 2]) + 12);
      }
      if (src[o + 3] < 70) out[o + 3] = 0;
    }
  }
  return { width: w, height: h, data: out };
}

// ---------- components & frames ----------
function components(img, threshold = 40) {
  const { width: w, height: h, data } = img;
  const labels = new Int32Array(w * h).fill(-1);
  const comps = [];
  const stack = [];
  for (let start = 0; start < w * h; start++) {
    if (labels[start] !== -1 || data[start * 4 + 3] <= threshold) continue;
    const id = comps.length;
    const c = { id, area: 0, minX: w, minY: h, maxX: -1, maxY: -1, pixels: [] };
    labels[start] = id;
    stack.push(start);
    while (stack.length) {
      const p = stack.pop();
      const x = p % w, y = (p / w) | 0;
      c.area++;
      c.pixels.push(p);
      if (x < c.minX) c.minX = x; if (x > c.maxX) c.maxX = x;
      if (y < c.minY) c.minY = y; if (y > c.maxY) c.maxY = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (labels[q] === -1 && data[q * 4 + 3] > threshold) { labels[q] = id; stack.push(q); }
      }
    }
    comps.push(c);
  }
  return { comps, labels };
}

function projectionSplit(img, expected, threshold = 40) {
  const { width: w, height: h, data } = img;
  const cols = new Float64Array(w);
  for (let x = 0; x < w; x++) {
    let c = 0;
    for (let y = 0; y < h; y++) if (data[(y * w + x) * 4 + 3] > threshold) c++;
    cols[x] = c;
  }
  const smooth = new Float64Array(w);
  for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let k = -2; k <= 2; k++) if (x + k >= 0 && x + k < w) { s += cols[x + k]; n++; }
    smooth[x] = s / n;
  }
  const peak = Math.max(...smooth);
  if (!peak) return [];
  // Find runs above a low threshold, then split runs at deep valleys.
  const low = Math.max(1, peak * 0.015);
  const runs = [];
  let start = -1;
  for (let x = 0; x <= w; x++) {
    const on = x < w && smooth[x] > low;
    if (on && start < 0) start = x;
    if (!on && start >= 0) { runs.push([start, x - 1]); start = -1; }
  }
  const merged = [];
  for (const r of runs) {
    const prev = merged[merged.length - 1];
    if (prev && r[0] - prev[1] < Math.max(3, w * 0.004)) prev[1] = r[1];
    else merged.push([...r]);
  }
  const segments = [];
  const splitRun = (a, b, depth) => {
    const width = b - a + 1;
    if (depth > 6 || width < w / (expected * 2.2)) { segments.push([a, b]); return; }
    // look for the deepest valley in the middle 70% of the run
    let best = -1, bestVal = Infinity;
    const lo = a + Math.round(width * 0.15), hi = b - Math.round(width * 0.15);
    for (let x = lo; x <= hi; x++) if (smooth[x] < bestVal) { bestVal = smooth[x]; best = x; }
    let localPeak = 0;
    for (let x = a; x <= b; x++) localPeak = Math.max(localPeak, smooth[x]);
    const wide = width > (w / expected) * 1.45;
    if (best >= 0 && (wide || bestVal < localPeak * 0.08) && bestVal < localPeak * 0.35) {
      splitRun(a, best - 1, depth + 1);
      splitRun(best + 1, b, depth + 1);
    } else segments.push([a, b]);
  };
  for (const [a, b] of merged) splitRun(a, b, 0);
  return segments.filter(([a, b]) => b - a > 4);
}

export function splitFrames(img, expected) {
  const { width: w, height: h } = img;
  const segments = projectionSplit(img, expected);
  const { comps } = components(img);
  const minArea = Math.max(12, w * h * 0.00005);
  const usable = comps.filter((c) => c.area >= minArea);
  const framesFromSegments = (segs) => segs.map(([sa, sb]) => {
    // Expand each segment to the middle of the gap with its neighbours, then clip pixels to it.
    const idx = segs.findIndex((q) => q[0] === sa && q[1] === sb);
    const prev = segs[idx - 1], next = segs[idx + 1];
    const a = prev ? Math.floor((prev[1] + sa) / 2) + 1 : 0;
    const b = next ? Math.floor((sb + next[0]) / 2) : w - 1;
    const f = { comps: [], minX: w, maxX: -1, minY: h, maxY: -1, clip: [a, b + 1] };
    for (const c of usable) {
      if (c.maxX < a || c.minX > b) continue;
      f.comps.push(c);
      for (const px of c.pixels) {
        const x = px % w, y = (px / w) | 0;
        if (x < a || x > b) continue;
        f.minX = Math.min(f.minX, x); f.maxX = Math.max(f.maxX, x);
        f.minY = Math.min(f.minY, y); f.maxY = Math.max(f.maxY, y);
      }
    }
    return f;
  }).filter((f) => f.comps.length && f.maxX >= f.minX);

  if (segments.length === expected) return { frames: framesFromSegments(segments), method: "projection" };

  // Connected components grouped by horizontal overlap.
  const big = usable.filter((c) => c.area >= Math.max(30, w * h * 0.0008)).sort((a, b) => a.minX - b.minX);
  const groups = [];
  for (const c of big) {
    const g = groups.find((g) => {
      const overlap = Math.min(g.maxX, c.maxX) - Math.max(g.minX, c.minX);
      const smaller = Math.min(g.maxX - g.minX, c.maxX - c.minX) + 1;
      return overlap > smaller * 0.35;
    });
    if (g) {
      g.comps.push(c);
      g.minX = Math.min(g.minX, c.minX); g.maxX = Math.max(g.maxX, c.maxX);
      g.minY = Math.min(g.minY, c.minY); g.maxY = Math.max(g.maxY, c.maxY);
    } else groups.push({ comps: [c], minX: c.minX, maxX: c.maxX, minY: c.minY, maxY: c.maxY });
  }
  groups.sort((a, b) => a.minX - b.minX);
  if (groups.length === expected) return { frames: groups, method: "gaps" };
  if (segments.length > 1 && Math.abs(segments.length - expected) < Math.abs(groups.length - expected)) {
    return { frames: framesFromSegments(segments), method: "projection", detected: segments.length };
  }

  const slots = Array.from({ length: expected }, () => ({ comps: [], minX: w, maxX: -1, minY: h, maxY: -1 }));
  // Slice by pixels rather than whole components so touching frames still separate.
  for (const c of usable) {
    for (let i = 0; i < expected; i++) {
      const x0 = (w * i) / expected, x1 = (w * (i + 1)) / expected;
      if (c.maxX < x0 || c.minX >= x1) continue;
      slots[i].comps.push(c);
    }
  }
  for (let i = 0; i < expected; i++) {
    const x0 = (w * i) / expected, x1 = (w * (i + 1)) / expected;
    const s = slots[i];
    s.clip = [x0, x1];
    for (const c of s.comps) {
      for (const px of c.pixels) {
        const x = px % w, y = (px / w) | 0;
        if (x < x0 || x >= x1) continue;
        s.minX = Math.min(s.minX, x); s.maxX = Math.max(s.maxX, x);
        s.minY = Math.min(s.minY, y); s.maxY = Math.max(s.maxY, y);
      }
    }
  }
  return { frames: slots.filter((s) => s.comps.length && s.maxX >= s.minX), method: "equal", detected: segments.length };
}

function extractFrame(img, frame) {
  const { width: w } = img;
  const fw = frame.maxX - frame.minX + 1;
  const fh = frame.maxY - frame.minY + 1;
  const out = new Uint8ClampedArray(fw * fh * 4);
  for (const c of frame.comps) {
    for (const p of c.pixels) {
      const x = p % w, y = (p / w) | 0;
      if (frame.clip && (x < frame.clip[0] || x >= frame.clip[1])) continue;
      const so = p * 4;
      const o = ((y - frame.minY) * fw + (x - frame.minX)) * 4;
      out[o] = img.data[so]; out[o + 1] = img.data[so + 1]; out[o + 2] = img.data[so + 2]; out[o + 3] = img.data[so + 3];
    }
  }
  return { width: fw, height: fh, data: out };
}

export function scaleImage(src, dw, dh) {
  dw = Math.max(1, Math.round(dw)); dh = Math.max(1, Math.round(dh));
  const out = new Uint8ClampedArray(dw * dh * 4);
  const sx = src.width / dw, sy = src.height / dh;
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.min(src.height, Math.ceil((y + 1) * sy)));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.min(src.width, Math.ceil((x + 1) * sx)));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
        const o = (yy * src.width + xx) * 4;
        const al = src.data[o + 3] / 255;
        r += src.data[o] * al; g += src.data[o + 1] * al; b += src.data[o + 2] * al; a += al; n++;
      }
      const o = (y * dw + x) * 4;
      if (a > 0) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; }
      out[o + 3] = (a / n) * 255;
    }
  }
  return { width: dw, height: dh, data: out };
}

export function blit(dst, src, dx, dy, flip = false) {
  for (let y = 0; y < src.height; y++) {
    const ty = dy + y;
    if (ty < 0 || ty >= dst.height) continue;
    for (let x = 0; x < src.width; x++) {
      const tx = dx + (flip ? src.width - 1 - x : x);
      if (tx < 0 || tx >= dst.width) continue;
      const so = (y * src.width + x) * 4;
      const to = (ty * dst.width + tx) * 4;
      const a = src.data[so + 3] / 255;
      if (a <= 0) continue;
      const da = dst.data[to + 3] / 255;
      const oa = a + da * (1 - a);
      for (let k = 0; k < 3; k++) dst.data[to + k] = (src.data[so + k] * a + dst.data[to + k] * da * (1 - a)) / oa;
      dst.data[to + 3] = oa * 255;
    }
  }
}

export function blank(width, height) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

export function cropCell(sheet, col, row, cw = CELL_W, ch = CELL_H) {
  const out = blank(cw, ch);
  for (let y = 0; y < ch; y++) {
    const sy = row * ch + y;
    if (sy >= sheet.height) break;
    for (let x = 0; x < cw; x++) {
      const sx = col * cw + x;
      if (sx >= sheet.width) break;
      const so = (sy * sheet.width + sx) * 4;
      out.data.set(sheet.data.subarray(so, so + 4), (y * cw + x) * 4);
    }
  }
  return out;
}

/**
 * Process generated strips into a spritesheet.
 * strips: { [stateId]: Buffer }
 * states: list of state definitions (order = row order)
 */
export async function buildSheet(strips, states, { keyColor = null, margin = 6 } = {}) {
  const decoded = {};
  const report = {};
  for (const st of states) {
    const buf = strips[st.id];
    if (!buf) continue;
    let img = await decodeImage(buf);
    const key = keyColor || detectKeyColor(img);
    img = chromaKey(img, key);
    const split = splitFrames(img, st.frames);
    const extracted = split.frames.map((f) => extractFrame(img, f));
    const baseline = Math.max(...split.frames.map((f) => f.maxY));
    extracted.forEach((f, i) => { f.lift = Math.max(0, baseline - split.frames[i].maxY); });
    decoded[st.id] = extracted;
    report[st.id] = { method: split.method, frames: decoded[st.id].length, expected: st.frames, key: key ? "#" + key.map((v) => v.toString(16).padStart(2, "0")).join("") : "transparent" };
  }
  const ids = Object.keys(decoded);
  if (!ids.length) throw new Error("没有可处理的动作条带");

  // Consistent scale: the idle (or first) strip's median frame height maps to the cell height minus margins.
  const refId = decoded.idle ? "idle" : ids[0];
  const heights = decoded[refId].map((f) => f.height).sort((a, b) => a - b);
  const refH = heights[heights.length >> 1];
  let scale = (CELL_H - margin * 2) / refH;
  const all = ids.flatMap((id) => decoded[id]);
  const medW = all.map((f) => f.width).sort((a, b) => a - b)[all.length >> 1];
  const medH = all.map((f) => f.height).sort((a, b) => a - b)[all.length >> 1];
  for (const f of all) {
    // Ignore outlier frames (bad splits) so one merged strip cannot shrink the whole pet.
    if (f.width > medW * 1.8 || f.height > medH * 1.8) continue;
    scale = Math.min(scale, (CELL_W - margin * 2) / f.width, (CELL_H - margin * 2) / f.height);
  }

  const rows = states.length;
  const sheet = blank(CELL_W * COLUMNS, CELL_H * rows);
  const stateMeta = [];
  states.forEach((st, row) => {
    const frames = decoded[st.id] || [];
    frames.slice(0, COLUMNS).forEach((f, col) => {
      const scaled = scaleImage(f, f.width * scale, f.height * scale);
      const dx = col * CELL_W + Math.round((CELL_W - scaled.width) / 2);
      const lift = Math.round((f.lift || 0) * scale);
      const dy = row * CELL_H + (CELL_H - margin - scaled.height - lift);
      blit(sheet, scaled, dx, dy);
    });
    const n = Math.min(frames.length, COLUMNS);
    stateMeta.push({
      id: st.id, label: st.label, row,
      frames: n,
      durations: Array.from({ length: n }, (_, i) => st.durations[Math.min(i, st.durations.length - 1)] || 150),
      loop: st.loop !== false,
      ...(st.hold ? { hold: true } : {})
    });
  });
  return { sheet, states: stateMeta, report, scale };
}

export function mirrorSheet(sheet, states, fromId, toId) {
  const from = states.find((s) => s.id === fromId);
  const to = states.find((s) => s.id === toId);
  if (!from || !to) return false;
  for (let col = 0; col < from.frames; col++) {
    const cell = cropCell(sheet, col, from.row);
    blit(sheet, cell, col * CELL_W, to.row * CELL_H, true);
  }
  to.frames = from.frames;
  to.durations = [...from.durations];
  return true;
}

export function stateGif(sheet, st, scale = 1) {
  const frames = [];
  for (let col = 0; col < st.frames; col++) {
    let cell = cropCell(sheet, col, st.row);
    if (scale !== 1) cell = scaleImage(cell, CELL_W * scale, CELL_H * scale);
    frames.push({ ...cell, delayMs: st.durations[col] || 150 });
  }
  if (!frames.length) return null;
  return encodeGif(frames);
}

export function previewStrip(sheet, states, scale = 0.5) {
  const cw = Math.round(CELL_W * scale), ch = Math.round(CELL_H * scale);
  const out = blank(cw * COLUMNS, ch * states.length);
  states.forEach((st, row) => {
    for (let col = 0; col < st.frames; col++) {
      blit(out, scaleImage(cropCell(sheet, col, st.row), cw, ch), col * cw, row * ch);
    }
  });
  return out;
}

export { encodePng, decodePng };
