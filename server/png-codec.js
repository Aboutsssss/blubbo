import zlib from "node:zlib";

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (~c) >>> 0;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function isPng(buf) {
  return buf.length > 8 && Buffer.from(buf.subarray(0, 8)).equals(SIG);
}

export function decodePng(input) {
  const buf = Buffer.from(input);
  if (!isPng(buf)) throw new Error("不是 PNG 图片");
  let off = 8;
  let ihdr = null;
  let palette = null;
  let trns = null;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("latin1", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      ihdr = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        depth: data[8],
        color: data[9],
        interlace: data[12]
      };
    } else if (type === "PLTE") palette = Buffer.from(data);
    else if (type === "tRNS") trns = Buffer.from(data);
    else if (type === "IDAT") idat.push(Buffer.from(data));
    else if (type === "IEND") break;
    off += 12 + len;
  }
  if (!ihdr) throw new Error("PNG 缺少 IHDR");
  const { width, height, depth, color, interlace } = ihdr;
  if (width <= 0 || height <= 0 || width * height > 40_000_000) throw new Error("PNG 尺寸无效");
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color];
  if (!channels) throw new Error("不支持的 PNG 颜色类型 " + color);
  if (![1, 2, 4, 8, 16].includes(depth)) throw new Error("不支持的 PNG 位深 " + depth);
  if (depth === 16 && color === 3) throw new Error("不支持的 PNG 位深");
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = Math.max(1, Math.ceil((channels * depth) / 8));

  const unfilter = (src, w, h, start) => {
    const stride = Math.ceil((w * channels * depth) / 8);
    const out = Buffer.alloc(stride * h);
    let p = start;
    for (let y = 0; y < h; y++) {
      const filter = src[p++];
      const row = y * stride;
      const prev = (y - 1) * stride;
      for (let x = 0; x < stride; x++) {
        const v = src[p++];
        const a = x >= bpp ? out[row + x - bpp] : 0;
        const b = y > 0 ? out[prev + x] : 0;
        const c = y > 0 && x >= bpp ? out[prev + x - bpp] : 0;
        let r;
        if (filter === 0) r = v;
        else if (filter === 1) r = v + a;
        else if (filter === 2) r = v + b;
        else if (filter === 3) r = v + ((a + b) >> 1);
        else if (filter === 4) r = v + paeth(a, b, c);
        else throw new Error("PNG 过滤器无效");
        out[row + x] = r & 255;
      }
    }
    return { data: out, next: p, stride };
  };

  const passes = interlace === 1
    ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]
    : [[0, 0, 1, 1]];
  const planes = [];
  let cursor = 0;
  for (const [x0, y0, dx, dy] of passes) {
    const w = Math.ceil((width - x0) / dx);
    const h = Math.ceil((height - y0) / dy);
    if (w <= 0 || h <= 0) { planes.push(null); continue; }
    const r = unfilter(raw, w, h, cursor);
    cursor = r.next;
    planes.push({ ...r, w, h, x0, y0, dx, dy });
  }

  const sample = (plane, x, y, ch) => {
    const bitIndex = (x * channels + ch) * depth;
    if (depth === 8) return plane.data[y * plane.stride + (bitIndex >> 3)];
    if (depth === 16) return plane.data[y * plane.stride + (bitIndex >> 3)];
    const byte = plane.data[y * plane.stride + (bitIndex >> 3)];
    const shift = 8 - depth - (bitIndex & 7);
    return (byte >> shift) & ((1 << depth) - 1);
  };
  const maxv = (1 << Math.min(depth, 8)) - 1;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (const plane of planes) {
    if (!plane) continue;
    for (let y = 0; y < plane.h; y++) {
      for (let x = 0; x < plane.w; x++) {
        const gx = plane.x0 + x * plane.dx;
        const gy = plane.y0 + y * plane.dy;
        const o = (gy * width + gx) * 4;
        const s = (ch) => sample(plane, x, y, ch);
        if (color === 0 || color === 4) {
          const g = Math.round((s(0) * 255) / maxv);
          rgba[o] = rgba[o + 1] = rgba[o + 2] = g;
          rgba[o + 3] = color === 4 ? Math.round((s(1) * 255) / maxv) : 255;
          if (color === 0 && trns && trns.length >= 2) {
            const key = depth === 16 ? trns.readUInt16BE(0) >> 8 : trns.readUInt16BE(0);
            if (s(0) === key) rgba[o + 3] = 0;
          }
        } else if (color === 2 || color === 6) {
          rgba[o] = Math.round((s(0) * 255) / maxv);
          rgba[o + 1] = Math.round((s(1) * 255) / maxv);
          rgba[o + 2] = Math.round((s(2) * 255) / maxv);
          rgba[o + 3] = color === 6 ? Math.round((s(3) * 255) / maxv) : 255;
          if (color === 2 && trns && trns.length >= 6) {
            const k = [0, 1, 2].map((i) => depth === 16 ? trns.readUInt16BE(i * 2) >> 8 : trns.readUInt16BE(i * 2));
            if (s(0) === k[0] && s(1) === k[1] && s(2) === k[2]) rgba[o + 3] = 0;
          }
        } else if (color === 3) {
          const idx = s(0);
          if (!palette) throw new Error("PNG 缺少调色板");
          rgba[o] = palette[idx * 3] ?? 0;
          rgba[o + 1] = palette[idx * 3 + 1] ?? 0;
          rgba[o + 2] = palette[idx * 3 + 2] ?? 0;
          rgba[o + 3] = trns && idx < trns.length ? trns[idx] : 255;
        }
      }
    }
  }
  return { width, height, data: rgba };
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

export function encodePng({ width, height, data }) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  const src = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    src.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    SIG,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0))
  ]);
}
