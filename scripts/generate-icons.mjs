#!/usr/bin/env node
/**
 * Programmatically generates crisp, anti-aliased RGBA PNG icons for SiteTint.
 * Zero external dependencies — pure Node.js zlib + PNG encoder + SDF rasterizer.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../src/icons');
const APP_DIR = path.resolve(__dirname, '../safari/SiteTint/SiteTint');
const APP_ICONSET = path.join(APP_DIR, 'Assets.xcassets', 'AppIcon.appiconset');
const APP_ICON_POINTS = [16, 32, 128, 256, 512];
const SIZES = [16, 32, 48, 64, 96, 128, 256, 512, 1024];

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })), pngChunk('IEND', Buffer.alloc(0))]);
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;

function blendOver(dst, src) {
  const outA = src[3] + dst[3] * (1 - src[3]);
  if (outA <= 1e-6) return [0, 0, 0, 0];
  return [
    (src[0] * src[3] + dst[0] * dst[3] * (1 - src[3])) / outA,
    (src[1] * src[3] + dst[1] * dst[3] * (1 - src[3])) / outA,
    (src[2] * src[3] + dst[2] * dst[3] * (1 - src[3])) / outA,
    outA,
  ];
}

function sdSquircle(x, y, half, p = 4.6) {
  return (Math.pow(Math.pow(Math.abs(x) / half, p) + Math.pow(Math.abs(y) / half, p), 1 / p) - 1) * half;
}

function sdSpark(x, y, radius) {
  const p = 0.56;
  return (Math.pow(Math.pow(Math.abs(x) / radius, p) + Math.pow(Math.abs(y) / radius, p), 1 / p) - 1) * radius * 0.45;
}

function samplePixel(u, v, aa) {
  const x = u * 2 - 1;
  const y = v * 2 - 1;
  const dSq = sdSquircle(x, y, 0.88);
  const bgA = 1 - smoothstep(-aa, aa, dSq);
  if (bgA <= 0.001) return [0, 0, 0, 0];

  const diag = clamp((x + y + 2) / 4, 0, 1);
  let r = lerp(24, 15, diag);
  let g = lerp(28, 18, diag);
  let b = lerp(46, 32, diag);

  const g1 = Math.exp(-(Math.hypot(x + 0.35, y + 0.38) ** 2) * 2.2) * 0.55;
  r = lerp(r, 114, g1);
  g = lerp(g, 130, g1);
  b = lerp(b, 255, g1);

  const g2 = Math.exp(-(Math.hypot(x - 0.42, y - 0.42) ** 2) * 2.4) * 0.48;
  r = lerp(r, 248, g2);
  g = lerp(g, 168, g2);
  b = lerp(b, 56, g2);

  let col = [r, g, b, bgA];
  const rim = smoothstep(-0.06, -0.015, dSq) * (1 - smoothstep(-0.015, 0.005, dSq));
  if (rim > 0.001) col = blendOver(col, [255, 255, 255, rim * 0.28 * clamp(0.65 - y * 0.4, 0.15, 0.9)]);

  const ringDist = Math.abs(Math.hypot(x, y) - 0.53) - 0.032;
  const ringMask = (1 - smoothstep(-aa, aa, ringDist)) * bgA;
  if (ringMask > 0.001) {
    const t = (Math.atan2(y, x) + Math.PI) / (2 * Math.PI);
    col = blendOver(col, [
      clamp(145 + 100 * Math.cos(6.28318 * (t + 0.02)), 0, 255),
      clamp(155 + 90 * Math.cos(6.28318 * (t + 0.36)), 0, 255),
      clamp(185 + 70 * Math.cos(6.28318 * (t + 0.68)), 0, 255),
      ringMask * 0.72,
    ]);
  }

  const sparkMask = (1 - smoothstep(-aa, aa, sdSpark(x, y, 0.5))) * bgA;
  if (sparkMask > 0.001) {
    const sg = clamp(y + 0.5, 0, 1);
    col = blendOver(col, [255, lerp(252, 224, sg), lerp(255, 164, sg), sparkMask]);
  }

  const miniMask = (1 - smoothstep(-aa, aa, sdSpark(x - 0.36, y + 0.34, 0.16))) * bgA;
  if (miniMask > 0.001) col = blendOver(col, [255, 232, 165, miniMask * 0.95]);

  return col;
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const ss = size <= 64 ? 3 : 2;
  const inv = 1 / (ss * ss);
  const aa = 1 / size; // half a pixel in [-1, 1] icon space
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let rS = 0, gS = 0, bS = 0, aS = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const [r, g, b, a] = samplePixel((x + (sx + 0.5) / ss) / size, (y + (sy + 0.5) / ss) / size, aa);
          rS += r * a;
          gS += g * a;
          bS += b * a;
          aS += a;
        }
      }
      const outA = aS * inv;
      const i = (y * size + x) * 4;
      if (outA > 1e-5) {
        buf[i] = Math.round(clamp(rS / aS, 0, 255));
        buf[i + 1] = Math.round(clamp(gS / aS, 0, 255));
        buf[i + 2] = Math.round(clamp(bS / aS, 0, 255));
        buf[i + 3] = Math.round(clamp(outA * 255, 0, 255));
      }
    }
  }
  return encodePng(size, size, buf);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const icons = new Map(SIZES.map((size) => [size, renderIcon(size)]));
for (const [size, png] of icons) fs.writeFileSync(path.join(OUT_DIR, `icon-${size}.png`), png);
for (const points of APP_ICON_POINTS) {
  for (const scale of [1, 2]) {
    fs.writeFileSync(path.join(APP_ICONSET, `mac-icon-${points}@${scale}x.png`), icons.get(points * scale));
  }
}
fs.writeFileSync(path.join(APP_DIR, 'Resources', 'Icon.png'), icons.get(256));
console.log(`Generated ${SIZES.length} SiteTint icons and the macOS app icon set`);
