// Minimal animated GIF89a encoder (pure JS). Frames are RGBA; alpha < 128 becomes the transparent index.

function buildPalette(frames) {
  // 255 opaque colors via median cut on sampled pixels, index 255 reserved for transparency.
  const samples = [];
  for (const f of frames) {
    const d = f.data;
    const step = Math.max(1, Math.floor(d.length / 4 / 6000)) * 4;
    for (let i = 0; i < d.length; i += step) {
      if (d[i + 3] >= 128) samples.push([d[i], d[i + 1], d[i + 2]]);
    }
  }
  if (!samples.length) samples.push([0, 0, 0]);
  let boxes = [samples];
  while (boxes.length < 255) {
    let best = -1, bestRange = -1, bestCh = 0;
    boxes.forEach((box, i) => {
      if (box.length < 2) return;
      for (let ch = 0; ch < 3; ch++) {
        let lo = 255, hi = 0;
        for (const p of box) { if (p[ch] < lo) lo = p[ch]; if (p[ch] > hi) hi = p[ch]; }
        if (hi - lo > bestRange) { bestRange = hi - lo; best = i; bestCh = ch; }
      }
    });
    if (best < 0 || bestRange <= 0) break;
    const box = boxes[best].slice().sort((a, b) => a[bestCh] - b[bestCh]);
    const mid = box.length >> 1;
    boxes.splice(best, 1, box.slice(0, mid), box.slice(mid));
  }
  const palette = boxes.map((box) => {
    const sum = [0, 0, 0];
    for (const p of box) { sum[0] += p[0]; sum[1] += p[1]; sum[2] += p[2]; }
    return sum.map((v) => Math.round(v / box.length));
  });
  while (palette.length < 255) palette.push([0, 0, 0]);
  palette.push([0, 0, 0]);
  return palette;
}

function nearest(palette, cache, r, g, b) {
  const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let best = 0, bestD = Infinity;
  for (let i = 0; i < 255; i++) {
    const p = palette[i];
    const d = (p[0] - r) ** 2 * 0.3 + (p[1] - g) ** 2 * 0.59 + (p[2] - b) ** 2 * 0.11;
    if (d < bestD) { bestD = d; best = i; }
  }
  cache.set(key, best);
  return best;
}

function lzwEncode(indices, minCodeSize) {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  const out = [];
  let cur = 0, bits = 0;
  let codeSize = minCodeSize + 1;
  const write = (code) => {
    cur |= code << bits;
    bits += codeSize;
    while (bits >= 8) { out.push(cur & 255); cur >>= 8; bits -= 8; }
  };
  let dict = new Map();
  let next = eoi + 1;
  write(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = prefix * 4096 + k;
    const found = dict.get(key);
    if (found !== undefined) { prefix = found; continue; }
    write(prefix);
    if (next < 4096) {
      dict.set(key, next++);
      if (next > (1 << codeSize) && codeSize < 12) codeSize++;
    } else {
      write(clear);
      dict = new Map();
      next = eoi + 1;
      codeSize = minCodeSize + 1;
    }
    prefix = k;
  }
  write(prefix);
  write(eoi);
  if (bits > 0) out.push(cur & 255);
  return out;
}

export function encodeGif(frames, { loop = 0 } = {}) {
  if (!frames.length) throw new Error("没有帧");
  const { width, height } = frames[0];
  const palette = buildPalette(frames);
  const cache = new Map();
  const bytes = [];
  const push = (...b) => bytes.push(...b);
  const str = (s) => { for (const c of s) bytes.push(c.charCodeAt(0)); };
  const u16 = (v) => push(v & 255, (v >> 8) & 255);
  str("GIF89a");
  u16(width); u16(height);
  push(0xf7, 0, 0);
  for (const p of palette) push(p[0], p[1], p[2]);
  push(0x21, 0xff, 0x0b); str("NETSCAPE2.0"); push(0x03, 0x01); u16(loop); push(0);
  for (const f of frames) {
    const idx = new Uint8Array(width * height);
    for (let i = 0, p = 0; i < idx.length; i++, p += 4) {
      idx[i] = f.data[p + 3] < 128 ? 255 : nearest(palette, cache, f.data[p], f.data[p + 1], f.data[p + 2]);
    }
    const delay = Math.max(2, Math.round((f.delayMs || 100) / 10));
    push(0x21, 0xf9, 0x04, 0x09, delay & 255, delay >> 8, 255, 0);
    push(0x2c); u16(0); u16(0); u16(width); u16(height); push(0);
    push(8);
    const data = lzwEncode(idx, 8);
    for (let i = 0; i < data.length; i += 255) {
      const part = data.slice(i, i + 255);
      push(part.length, ...part);
    }
    push(0);
  }
  push(0x3b);
  return Buffer.from(bytes);
}
