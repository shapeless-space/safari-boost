#!/usr/bin/env node
/**
 * Programmatically generates crisp, anti-aliased RGBA PNG icons for Safari Boost
 * (macOS squircle + deep obsidian-to-indigo gradient + luminous Arc-style 4-point spark + palette ring).
 * Zero external dependencies — pure Node.js zlib + PNG encoder.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../src/icons');
const SIZES = [16, 32, 48, 64, 96, 128, 256, 512, 1024];

// Precompute CRC32 table for PNG chunks
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function blendOver(dst, src) {
  const sa = src[3];
  const da = dst[3];
  const outA = sa + da * (1 - sa);
  if (outA <= 1e-6) return [0, 0, 0, 0];
  return [
    (src[0] * sa + dst[0] * da * (1 - sa)) / outA,
    (src[1] * sa + dst[1] * da * (1 - sa)) / outA,
    (src[2] * sa + dst[2] * da * (1 - sa)) / outA,
    outA,
  ];
}

// Signed distance to a macOS-style superellipse squircle centered at (0,0)
function sdSquircle(x, y, halfSize, power = 4.6) {
  const ax = Math.abs(x) / halfSize;
  const ay = Math.abs(y) / halfSize;
  const norm = Math.pow(Math.pow(ax, power) + Math.pow(ay, power), 1 / power);
  return (norm - 1) * halfSize;
}

// Signed distance to a crisp 4-point star / Arc Boost spark
function sdSpark(x, y, radius) {
  const ax = Math.abs(x) / radius;
  const ay = Math.abs(y) / radius;
  // Astroid-inspired concave 4-point star (p = 0.56)
  const p = 0.56;
  const norm = Math.pow(Math.pow(ax, p) + Math.pow(ay, p), 1 / p);
  return (norm - 1) * radius * 0.45;
}

function sampleIconPixel(u, v) {
  // Normalized coords in [-1, 1]
  const x = u * 2 - 1;
  const y = v * 2 - 1;
  const aa = 0.018;

  // 1. Outer macOS squircle container
  const dSquircle = sdSquircle(x, y, 0.88, 4.6);
  const bgAlpha = 1 - smoothstep(-aa, aa, dSquircle);
  if (bgAlpha <= 0.001) return [0, 0, 0, 0];

  // Rich obsidian-indigo-violet diagonal backdrop with subtle warm amber bloom
  const diag = clamp((x + y + 2) / 4, 0, 1);
  let r = lerp(24, 15, diag);
  let g = lerp(28, 18, diag);
  let b = lerp(46, 32, diag);

  // Indigo glow top-left
  const dGlow1 = Math.hypot(x + 0.35, y + 0.38);
  const glow1 = Math.exp(-dGlow1 * dGlow1 * 2.2) * 0.55;
  r = lerp(r, 114, glow1);
  g = lerp(g, 130, glow1);
  b = lerp(b, 255, glow1);

  // Warm Amazon-gold / Arc sunset bloom bottom-right
  const dGlow2 = Math.hypot(x - 0.42, y - 0.42);
  const glow2 = Math.exp(-dGlow2 * dGlow2 * 2.4) * 0.48;
  r = lerp(r, 248, glow2);
  g = lerp(g, 168, glow2);
  b = lerp(b, 56, glow2);

  let col = [r, g, b, bgAlpha];

  // Subtle specular inner rim on squircle
  const rim = smoothstep(-0.06, -0.015, dSquircle) * (1 - smoothstep(-0.015, 0.005, dSquircle));
  if (rim > 0.001) {
    const topBias = clamp(0.65 - y * 0.4, 0.15, 0.9);
    col = blendOver(col, [255, 255, 255, rim * 0.28 * topBias]);
  }

  // 2. Subtle chromatic palette ring around the central spark
  const distCenter = Math.hypot(x, y);
  const ringDist = Math.abs(distCenter - 0.53) - 0.032;
  const ringMask = (1 - smoothstep(-aa, aa, ringDist)) * bgAlpha;
  if (ringMask > 0.001) {
    const angle = Math.atan2(y, x); // -pi..pi
    const t = (angle + Math.PI) / (2 * Math.PI);
    // Smooth indigo -> cyan -> emerald -> amber -> violet ring
    const rr = 145 + 100 * Math.cos(6.28318 * (t + 0.02));
    const gg = 155 + 90 * Math.cos(6.28318 * (t + 0.36));
    const bb = 185 + 70 * Math.cos(6.28318 * (t + 0.68));
    col = blendOver(col, [clamp(rr, 0, 255), clamp(gg, 0, 255), clamp(bb, 0, 255), ringMask * 0.72]);
  }

  // 3. Crisp luminous 4-point Boost Spark in center
  const dSpark = sdSpark(x, y, 0.50);
  const sparkMask = (1 - smoothstep(-aa, aa, dSpark)) * bgAlpha;
  if (sparkMask > 0.001) {
    const sparkGrad = clamp((y + 0.5) / 1.0, 0, 1);
    const sr = lerp(255, 255, sparkGrad);
    const sg = lerp(252, 224, sparkGrad);
    const sb = lerp(255, 164, sparkGrad);
    col = blendOver(col, [sr, sg, sb, sparkMask]);
  }

  // 4. Tiny secondary accent spark in upper-right quadrant
  const dMini = sdSpark(x - 0.36, y + 0.34, 0.16);
  const miniMask = (1 - smoothstep(-aa, aa, dMini)) * bgAlpha;
  if (miniMask > 0.001) {
    col = blendOver(col, [255, 232, 165, miniMask * 0.95]);
  }

  return col;
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  // 2x2 supersampling for crisp edges at every icon size
  const ss = size <= 64 ? 3 : 2;
  const invTotal = 1 / (ss * ss);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;

      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const [r, g, b, a] = sampleIconPixel(u, v);
          rSum += r * a;
          gSum += g * a;
          bSum += b * a;
          aSum += a;
        }
      }

      const outA = aSum * invTotal;
      const idx = (y * size + x) * 4;
      if (outA > 1e-5) {
        buf[idx] = Math.round(clamp(rSum / aSum, 0, 255));
        buf[idx + 1] = Math.round(clamp(gSum / aSum, 0, 255));
        buf[idx + 2] = Math.round(clamp(bSum / aSum, 0, 255));
        buf[idx + 3] = Math.round(clamp(outA * 255, 0, 255));
      } else {
        buf[idx] = 0;
        buf[idx + 1] = 0;
        buf[idx + 2] = 0;
        buf[idx + 3] = 0;
      }
    }
  }

  return encodePng(size, size, buf);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const size of SIZES) {
  const png = renderIcon(size);
  const outPath = path.join(OUT_DIR, `icon-${size}.png`);
  fs.writeFileSync(outPath, png);
}
console.log(`Generated ${SIZES.length} Safari Boost icons in ${OUT_DIR}`);
