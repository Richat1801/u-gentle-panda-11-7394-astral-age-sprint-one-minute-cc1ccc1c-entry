// generate-video.mjs — procedural pilot for "Astral Age Sprint: One Minute of Star Magic".
//
// Renders a 30-second vertical (360x640 source, upscaled by ffmpeg to 1080x1920)
// 80s New Age space-magic fantasy pilot: 8 shots of 3.75 s each, so each of the
// kit's 8 keyframe stills lands in the middle of a different shot. Every visual
// and every sound is generated here or by ffmpeg from first principles: original
// characters (one hooded traveller, who opens and closes the pilot), original
// nebulae, sigils, crystals and chrome geometry. Node standard library only.
//
// Usage: node generate-video.mjs [frames-dir]
//   Writes frame PNGs (frame-0000.png …) to frames-dir (default ./frames).
//   Then encode with ffmpeg (see README.md) and build keyframes.jpg with the
//   kit's exact commands.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const W = 360;
export const H = 640;
export const FPS = 12;
export const DUR = 30; // seconds, inside the 30–90 s window
export const SHOTS = 8;
export const FRAMES_PER_SHOT = (FPS * DUR) / SHOTS; // 45

// ---------------------------------------------------------------------------
// Deterministic randomness
// ---------------------------------------------------------------------------
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Float framebuffer (linear-ish 0..1 RGB) with additive drawing helpers
// ---------------------------------------------------------------------------
export class FB {
  constructor(w = W, h = H) {
    this.w = w;
    this.h = h;
    this.d = new Float32Array(w * h * 3);
  }
  clone() {
    const f = new FB(this.w, this.h);
    f.d.set(this.d);
    return f;
  }
  // set a pixel, clamped
  set(x, y, r, g, b) {
    x |= 0; y |= 0;
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    this.d[i] = r; this.d[i + 1] = g; this.d[i + 2] = b;
  }
  // additive blend, clamped to 1.2 so highlights can bloom a little
  add(x, y, r, g, b) {
    x |= 0; y |= 0;
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    this.d[i] = Math.min(1.25, this.d[i] + r);
    this.d[i + 1] = Math.min(1.25, this.d[i + 1] + g);
    this.d[i + 2] = Math.min(1.25, this.d[i + 2] + b);
  }
  // alpha-over blend of a colour onto the pixel
  over(x, y, r, g, b, a) {
    x |= 0; y |= 0;
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    const ia = 1 - a;
    this.d[i] = this.d[i] * ia + r * a;
    this.d[i + 1] = this.d[i + 1] * ia + g * a;
    this.d[i + 2] = this.d[i + 2] * ia + b * a;
  }
  // vertical gradient between three stops (top, mid at my, bottom)
  vgrad(top, mid, bot, my = 0.5) {
    for (let y = 0; y < this.h; y++) {
      const t = y / (this.h - 1);
      let c;
      if (t < my) {
        const u = t / my;
        c = [top[0] + (mid[0] - top[0]) * u, top[1] + (mid[1] - top[1]) * u, top[2] + (mid[2] - top[2]) * u];
      } else {
        const u = (t - my) / (1 - my);
        c = [mid[0] + (bot[0] - mid[0]) * u, mid[1] + (bot[1] - mid[1]) * u, mid[2] + (bot[2] - mid[2]) * u];
      }
      for (let x = 0; x < this.w; x++) this.set(x, y, c[0], c[1], c[2]);
    }
  }
  // soft radial glow, additive; falloff ~ 1/(1+(d/r)^2)
  glow(cx, cy, radius, col, strength) {
    const x0 = Math.max(0, Math.floor(cx - radius * 2));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + radius * 2));
    const y0 = Math.max(0, Math.floor(cy - radius * 2));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + radius * 2));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x - cx) / radius;
        const dy = (y - cy) / radius;
        const q = 1 / (1 + (dx * dx + dy * dy) * 2.2);
        const s = q * q * strength;
        if (s < 0.004) continue;
        this.add(x, y, col[0] * s, col[1] * s, col[2] * s);
      }
    }
  }
  // filled disc (alpha-over)
  disc(cx, cy, r, col, a = 1) {
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx, dy = y - cy;
        if (dx * dx + dy * dy <= r * r) this.over(x, y, col[0], col[1], col[2], a);
      }
    }
  }
  // filled ellipse (alpha-over)
  ellipse(cx, cy, rx, ry, col, a = 1) {
    const x0 = Math.max(0, Math.floor(cx - rx));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + rx));
    const y0 = Math.max(0, Math.floor(cy - ry));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + ry));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x - cx) / rx, dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.over(x, y, col[0], col[1], col[2], a);
      }
    }
  }
  // scanline-filled polygon, points [[x,y],...]
  poly(pts, col, a = 1) {
    let minY = Infinity, maxY = -Infinity;
    for (const p of pts) { minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
    const y0 = Math.max(0, Math.floor(minY));
    const y1 = Math.min(this.h - 1, Math.ceil(maxY));
    for (let y = y0; y <= y1; y++) {
      const xs = [];
      for (let i = 0; i < pts.length; i++) {
        const p1 = pts[i], p2 = pts[(i + 1) % pts.length];
        if ((p1[1] <= y && p2[1] > y) || (p2[1] <= y && p1[1] > y)) {
          xs.push(p1[0] + ((y - p1[1]) / (p2[1] - p1[1])) * (p2[0] - p1[0]));
        }
      }
      xs.sort((u, v) => u - v);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const xa = Math.max(0, Math.ceil(xs[k]));
        const xb = Math.min(this.w - 1, Math.floor(xs[k + 1]));
        for (let x = xa; x <= xb; x++) this.over(x, y, col[0], col[1], col[2], a);
      }
    }
  }
  // line segment, additive, with a soft 1–2 px core
  line(x0, y0, x1, y1, col, strength = 0.9, width = 1) {
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    const n = Math.max(1, Math.ceil(len * 1.5));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const x = x0 + dx * t, y = y0 + dy * t;
      this.add(x, y, col[0] * strength, col[1] * strength, col[2] * strength);
      if (width > 1) {
        this.add(x + 1, y, col[0] * strength * 0.5, col[1] * strength * 0.5, col[2] * strength * 0.5);
        this.add(x, y + 1, col[0] * strength * 0.5, col[1] * strength * 0.5, col[2] * strength * 0.5);
      }
    }
  }
  // four-point star sparkle, additive
  sparkle(x, y, r, col, strength) {
    this.glow(x, y, r * 1.6, col, strength * 0.55);
    this.line(x - r * 2.2, y, x + r * 2.2, y, col, strength, 1);
    this.line(x, y - r * 2.2, x, y + r * 2.2, col, strength, 1);
    this.line(x - r * 1.4, y - r * 1.4, x + r * 1.4, y + r * 1.4, col, strength * 0.6, 1);
    this.line(x - r * 1.4, y + r * 1.4, x + r * 1.4, y - r * 1.4, col, strength * 0.6, 1);
  }
  // dark vignette + subtle top light, keeps the frame finished
  vignette(amount = 0.28) {
    const cx = this.w / 2, cy = this.h / 2;
    const maxD = Math.hypot(cx, cy);
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const d = Math.hypot(x - cx, y - cy) / maxD;
        const f = 1 - amount * Math.pow(d, 2.4);
        const i = (y * this.w + x) * 3;
        this.d[i] *= f; this.d[i + 1] *= f; this.d[i + 2] *= f;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Value-noise nebula, precomputed at low resolution then upsampled
// ---------------------------------------------------------------------------
function makeNoiseField(seed, gw, gh, cell) {
  const rnd = mulberry32(seed);
  const cols = Math.ceil(gw / cell) + 2;
  const rows = Math.ceil(gh / cell) + 2;
  const grid = new Float32Array(cols * rows);
  for (let i = 0; i < grid.length; i++) grid[i] = rnd();
  const field = new Float32Array(gw * gh);
  const smooth = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const gx = x / cell, gy = y / cell;
      const x0 = Math.floor(gx), y0 = Math.floor(gy);
      const fx = smooth(gx - x0), fy = smooth(gy - y0);
      const v00 = grid[y0 * cols + x0], v10 = grid[y0 * cols + x0 + 1];
      const v01 = grid[(y0 + 1) * cols + x0], v11 = grid[(y0 + 1) * cols + x0 + 1];
      const top = v00 + (v10 - v00) * fx;
      const bot = v01 + (v11 - v01) * fx;
      field[y * gw + x] = top + (bot - top) * fy;
    }
  }
  return field;
}

// Paint a nebula onto fb: 3 octaves of value noise, two palette colours,
// brighter where the noise is high, with a soft dark floor.
export function nebula(fb, seed, colA, colB, strength = 0.55, floor = 0.02) {
  const gw = 45, gh = 80;
  const octaves = [
    { field: makeNoiseField(seed, gw, gh, 16), w: 0.55 },
    { field: makeNoiseField(seed + 7, gw, gh, 8), w: 0.3 },
    { field: makeNoiseField(seed + 13, gw, gh, 4), w: 0.15 },
  ];
  for (let y = 0; y < fb.h; y++) {
    const gy = Math.floor((y / fb.h) * gh);
    for (let x = 0; x < fb.w; x++) {
      const gx = Math.floor((x / fb.w) * gw);
      const idx = gy * gw + gx;
      let n = 0;
      for (const o of octaves) n += o.field[idx] * o.w;
      n = Math.pow(Math.max(0, n - 0.18) / 0.82, 1.4); // lift the clouds
      const t = Math.min(1, Math.max(0, n));
      const r = colA[0] + (colB[0] - colA[0]) * t;
      const g = colA[1] + (colB[1] - colA[1]) * t;
      const b = colA[2] + (colB[2] - colA[2]) * t;
      const s = floor + strength * t;
      fb.add(x, y, r * s, g * s, b * s);
    }
  }
}

// Star field: returns a list of {x,y,r,phase,speed,col} for twinkle animation.
export function starField(seed, count, yMax = H) {
  const rnd = mulberry32(seed);
  const stars = [];
  for (let i = 0; i < count; i++) {
    const bright = rnd();
    stars.push({
      x: rnd() * W,
      y: rnd() * yMax,
      r: 0.6 + rnd() * (bright > 0.92 ? 2.2 : 1.1),
      phase: rnd() * Math.PI * 2,
      speed: 0.6 + rnd() * 2.2,
      col: bright > 0.85 ? [1, 0.85, 0.6] : bright > 0.6 ? [0.75, 0.85, 1] : [0.9, 0.95, 1],
      base: 0.25 + bright * 0.75,
    });
  }
  return stars;
}

export function drawStars(fb, stars, t, gain = 1) {
  for (const s of stars) {
    const tw = 0.55 + 0.45 * Math.sin(s.phase + t * s.speed * Math.PI * 2);
    const a = s.base * tw * gain;
    fb.add(s.x, s.y, s.col[0] * a * 0.8, s.col[1] * a * 0.8, s.col[2] * a * 0.8);
    if (s.r > 1.6) fb.sparkle(s.x, s.y, s.r * 0.9, s.col, a * 0.5);
  }
}

// ---------------------------------------------------------------------------
// PNG encoding (own encoder: zlib deflate + CRC32, filter 0 per row)
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

export function encodePNG(fb) {
  const w = fb.w, h = fb.h;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0; // filter: none
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const o = y * (1 + w * 3) + 1 + x * 3;
      // gentle filmic-ish tone map: v / (1 + v) keeps the glow from clipping
      raw[o] = Math.max(0, Math.min(255, Math.round((fb.d[i] / (1 + fb.d[i] * 0.35)) * 255)));
      raw[o + 1] = Math.max(0, Math.min(255, Math.round((fb.d[i + 1] / (1 + fb.d[i + 1] * 0.35)) * 255)));
      raw[o + 2] = Math.max(0, Math.min(255, Math.round((fb.d[i + 2] / (1 + fb.d[i + 2] * 0.35)) * 255)));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// 5x7 bitmap font (letters needed for the on-screen titles), drawn additively
// ---------------------------------------------------------------------------
const GLYPHS = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

export function textWidth(text, scale) {
  return text.length * 6 * scale - scale;
}

// Draw text centred at (cx, y) with an additive glow halo; alpha 0..1.
export function drawText(fb, text, cx, y, scale, col, alpha = 1) {
  const w = textWidth(text, scale);
  let x = Math.round(cx - w / 2);
  const y0 = Math.round(y);
  // soft halo first (drawn as a blurred block behind the letters)
  if (alpha > 0.05) {
    fb.glow(cx, y0 + 3.5 * scale, w * 0.45, col, 0.10 * alpha);
  }
  for (const ch of text) {
    const g = GLYPHS[ch] || GLYPHS[' '];
    for (let row = 0; row < 7; row++) {
      for (let c = 0; c < 5; c++) {
        if (g[row][c] !== '1') continue;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            fb.add(x + c * scale + dx, y0 + row * scale + dy,
              col[0] * alpha, col[1] * alpha, col[2] * alpha);
          }
        }
      }
    }
    x += 6 * scale;
  }
}

// ---------------------------------------------------------------------------
// The hooded traveller — one original character, drawn as a dark silhouette
// with a coloured rim light and a glowing star pendant. (cx, baseY) = feet.
// s = height of the figure in px (hood top to feet ≈ 2.6 * s).
// ---------------------------------------------------------------------------
export const TRAVELLER_DARK = [0.03, 0.02, 0.07];

export function drawTraveller(fb, cx, baseY, s, rim, opts = {}) {
  const lean = opts.lean || 0;          // horizontal drift of the hood vs feet
  const armRaise = opts.armRaise || 0;  // 0 = arm down, 1 = arm raised high
  const staff = opts.staff !== false;
  // Rim pass: the same shapes, slightly larger, in rim colour.
  const R = 1.09;
  const hood = (scale, col, a) => {
    // hood: circle + pointed peak
    fb.disc(cx + lean * 0.35 * s, baseY - 2.18 * s, 0.46 * s * scale, col, a);
    fb.poly([
      [cx + lean * 0.35 * s - 0.42 * s * scale, baseY - 2.35 * s],
      [cx + lean * 0.35 * s + 0.42 * s * scale, baseY - 2.35 * s],
      [cx + lean * 0.35 * s + 0.12 * s * scale, baseY - 2.72 * s * scale],
    ], col, a);
    // cloak: shoulders flaring to a hem
    fb.poly([
      [cx - 0.52 * s * scale, baseY - 1.95 * s],
      [cx + 0.52 * s * scale, baseY - 1.95 * s],
      [cx + 0.92 * s * scale, baseY],
      [cx - 0.92 * s * scale, baseY],
    ], col, a);
  };
  hood(R, rim, 0.85);
  hood(1, TRAVELLER_DARK, 1);
  // face shadow: a darker hollow inside the hood, with two faint star eyes
  fb.ellipse(cx + lean * 0.35 * s, baseY - 2.18 * s, 0.30 * s, 0.30 * s, [0.005, 0.004, 0.02], 1);
  fb.add(cx + lean * 0.35 * s - 0.11 * s, baseY - 2.22 * s, 0.9, 0.95, 1);
  fb.add(cx + lean * 0.35 * s + 0.11 * s, baseY - 2.22 * s, 0.9, 0.95, 1);
  // glowing star pendant on the chest
  fb.sparkle(cx + lean * 0.15 * s, baseY - 1.55 * s, 2.4, [1, 0.85, 0.45], 0.9);
  // raised arm + staff with a glowing orb, or a resting arm
  if (staff) {
    const hx = cx + 0.62 * s; // hand
    const hy = baseY - (1.35 + 0.75 * armRaise) * s;
    fb.line(cx + 0.35 * s, baseY - 1.7 * s, hx, hy, TRAVELLER_DARK, 1, 2);
    fb.line(hx, hy + 1.1 * s, hx, hy - 1.15 * s, [0.16, 0.13, 0.22], 1, 2);
    fb.glow(hx, hy - 1.15 * s, 14, [0.65, 0.85, 1], 0.8);
    fb.disc(hx, hy - 1.15 * s, 5, [0.85, 0.95, 1], 1);
    fb.sparkle(hx, hy - 1.15 * s, 4, [0.8, 0.9, 1], 0.8);
  }
  // hem glow: a thin rim of starlight along the cloak's bottom edge
  fb.line(cx - 0.85 * s, baseY - 1, cx + 0.85 * s, baseY - 1, rim, 0.35, 1);
}

// ---------------------------------------------------------------------------
// Glowing sigil ring: concentric circles, tick marks and rune dots, rotating
// ---------------------------------------------------------------------------
export function drawSigil(fb, cx, cy, r, angle, col, strength = 0.9) {
  const steps = 90;
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2 + angle;
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    fb.add(x, y, col[0] * strength, col[1] * strength, col[2] * strength);
    fb.add(x, y, col[0] * strength * 0.4, col[1] * strength * 0.4, col[2] * strength * 0.4);
  }
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2 - angle * 0.6;
    const x = cx + Math.cos(a) * r * 0.72, y = cy + Math.sin(a) * r * 0.72;
    fb.add(x, y, col[0] * strength * 0.7, col[1] * strength * 0.7, col[2] * strength * 0.7);
  }
  // 12 tick marks + 12 rune dots on the outer ring
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2 + angle;
    const x1 = cx + Math.cos(a) * r * 0.94, y1 = cy + Math.sin(a) * r * 0.94;
    const x2 = cx + Math.cos(a) * r * 1.1, y2 = cy + Math.sin(a) * r * 1.1;
    fb.line(x1, y1, x2, y2, col, strength, 1);
    const rx = cx + Math.cos(a + 0.26) * r * 1.22, ry = cy + Math.sin(a + 0.26) * r * 1.22;
    fb.disc(rx, ry, 1.6, col, 0.9);
  }
  fb.glow(cx, cy, r * 0.9, col, 0.16 * strength);
}

// ---------------------------------------------------------------------------
// Crystal: elongated faceted polygon with a bright edge and inner glow
// ---------------------------------------------------------------------------
export function drawCrystal(fb, cx, cy, wdt, hgt, tilt, col, edge) {
  const pts = [
    [cx - wdt * 0.5, cy - hgt * 0.08 + tilt],
    [cx - wdt * 0.28, cy - hgt * 0.5],
    [cx + wdt * 0.28, cy - hgt * 0.5],
    [cx + wdt * 0.5, cy - hgt * 0.08 + tilt],
    [cx + wdt * 0.3, cy + hgt * 0.5],
    [cx - wdt * 0.3, cy + hgt * 0.5],
  ];
  fb.poly(pts, col, 0.92);
  // facet: a lighter left face
  fb.poly([
    [cx - wdt * 0.5, cy - hgt * 0.08 + tilt],
    [cx - wdt * 0.28, cy - hgt * 0.5],
    [cx, cy - hgt * 0.42],
    [cx, cy + hgt * 0.5],
    [cx - wdt * 0.3, cy + hgt * 0.5],
  ], [Math.min(1, col[0] * 1.5 + 0.15), Math.min(1, col[1] * 1.5 + 0.15), Math.min(1, col[2] * 1.5 + 0.15)], 0.55);
  for (let i = 0; i < pts.length; i++) {
    const p1 = pts[i], p2 = pts[(i + 1) % pts.length];
    fb.line(p1[0], p1[1], p2[0], p2[1], edge, 0.85, 1);
  }
  fb.glow(cx, cy - hgt * 0.3, wdt, edge, 0.18);
}

// ---------------------------------------------------------------------------
// Banded planet with atmosphere glow
// ---------------------------------------------------------------------------
export function drawPlanet(fb, cx, cy, r, base, bands, atmo) {
  fb.glow(cx, cy, r * 1.25, atmo, 0.5);
  fb.disc(cx, cy, r, base, 1);
  // horizontal bands, darker toward the bottom of the disc
  for (let k = 0; k < bands.length; k++) {
    const [dy, hgt, shade] = bands[k];
    const y0 = Math.max(0, Math.floor(cy + dy - hgt / 2));
    const y1 = Math.min(fb.h - 1, Math.ceil(cy + dy + hgt / 2));
    for (let y = y0; y <= y1; y++) {
      const half = Math.sqrt(Math.max(0, r * r - (y - cy) * (y - cy)));
      for (let x = Math.max(0, Math.floor(cx - half)); x <= Math.min(fb.w - 1, Math.ceil(cx + half)); x++) {
        fb.over(x, y, shade[0], shade[1], shade[2], 0.5);
      }
    }
  }
  // terminator shadow on the lower-right limb
  for (let y = 0; y < fb.h; y++) {
    for (let x = 0; x < fb.w; x++) {
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy <= r * r) {
        const lit = Math.max(0, 1 - (dx * 0.55 + dy * 0.75) / r);
        const i = (y * fb.w + x) * 3;
        const f = 0.45 + 0.55 * lit;
        fb.d[i] *= f; fb.d[i + 1] *= f; fb.d[i + 2] *= f;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// The 8 shots. Each has a static base (sky, nebula, ground) and a per-frame
// animation (t = seconds within the shot, 0..3.75). The traveller is drawn
// per frame so it can move; stars are drawn per frame so they can twinkle.
// ---------------------------------------------------------------------------
const PURPLE = [0.10, 0.04, 0.22];
const MAGENTA = [0.35, 0.08, 0.30];
const TEAL = [0.02, 0.16, 0.20];
const GOLD = [0.55, 0.35, 0.10];

function ridge(fb, yBase, amp, col) {
  const rnd = mulberry32(99);
  const pts = [[-10, H + 10]];
  for (let x = 0; x <= W; x += 30) {
    pts.push([x, yBase - rnd() * amp - Math.sin(x * 0.02) * amp * 0.4]);
  }
  pts.push([W + 10, H + 10]);
  fb.poly(pts, col, 1);
}

function motes(seed, count, y0, y1) {
  const rnd = mulberry32(seed);
  const list = [];
  for (let i = 0; i < count; i++) {
    list.push({
      x: rnd() * W, y: y0 + rnd() * (y1 - y0),
      speed: 0.25 + rnd() * 0.9, size: 0.8 + rnd() * 1.8,
      col: rnd() > 0.5 ? [0.8, 0.9, 1] : [1, 0.85, 0.6],
      phase: rnd() * Math.PI * 2,
    });
  }
  return list;
}

function drawMotes(fb, list, t, h = H) {
  for (const m of list) {
    let y = m.y - m.speed * t * 30;
    y = ((y % h) + h) % h;
    const a = 0.35 + 0.3 * Math.sin(m.phase + t * 2.5);
    fb.add(m.x, y, m.col[0] * a, m.col[1] * a, m.col[2] * a);
  }
}

function aurora(fb, yTop, yBot, t, col, strength = 0.16) {
  for (let y = yTop; y < yBot; y++) {
    const band = Math.sin((y - yTop) * 0.045 + t * 0.9);
    for (let x = 0; x < W; x++) {
      const wave = Math.sin(x * 0.018 + t * 0.7 + band * 1.3) * 0.5 + 0.5;
      const a = strength * wave * (0.5 + 0.5 * band);
      if (a > 0.02) fb.add(x, y, col[0] * a, col[1] * a, col[2] * a);
    }
  }
}

const SHOT_DEFS = [
  // 0 — OPENING: the traveller on a ridge under a rising banded planet.
  {
    base() {
      const fb = new FB();
      fb.vgrad([0.05, 0.02, 0.14], [0.16, 0.05, 0.30], [0.38, 0.10, 0.32], 0.55);
      nebula(fb, 11, [0.45, 0.12, 0.55], [0.95, 0.35, 0.65], 0.6);
      ridge(fb, 560, 26, [0.05, 0.02, 0.10]);
      fb.vignette();
      return fb;
    },
    animate(fb, f, t, sec) {
      const rise = Math.min(1, f / 44) * 26; // planet slowly rises
      drawPlanet(fb, 268, 470 - rise, 118, [0.72, 0.42, 0.55],
        [[-58, 14, [0.55, 0.28, 0.45]], [-18, 10, [0.85, 0.6, 0.66]], [34, 16, [0.5, 0.25, 0.42]], [72, 12, [0.8, 0.55, 0.6]]],
        [0.9, 0.5, 0.7]);
      drawTraveller(fb, 150, 556, 52, [0.95, 0.55, 0.85], { lean: 0.06, armRaise: 0.25, staff: true });
      const titleA = Math.min(1, f / 14);
      drawText(fb, 'ASTRAL AGE', 180, 92, 4, [1, 0.85, 0.6], titleA);
      drawText(fb, 'EPISODE ONE', 180, 128, 2, [0.85, 0.9, 1], titleA * 0.9);
      drawMotes(fb, this.motes, sec);
      fb.sparkle(96, 210, 3, [1, 0.9, 0.7], 0.5 + 0.3 * Math.sin(sec * 2));
    },
    stars: starField(101, 130, 520),
    motes: motes(201, 26, 120, 560),
  },
  // 1 — THE CHROME BRIDGE: a walkway of light over the void.
  {
    base() {
      const fb = new FB();
      fb.vgrad([0.01, 0.05, 0.12], [0.03, 0.16, 0.22], [0.06, 0.30, 0.34], 0.6);
      nebula(fb, 22, [0.05, 0.35, 0.55], [0.15, 0.75, 0.8], 0.5);
      // bridge deck: a long trapezoid vanishing toward the horizon
      fb.poly([[40, 640], [320, 640], [205, 300], [155, 300]], [0.10, 0.14, 0.20], 1);
      // chrome edge rails
      fb.line(40, 640, 155, 300, [0.5, 0.85, 0.95], 0.9, 2);
      fb.line(320, 640, 205, 300, [0.5, 0.85, 0.95], 0.9, 2);
      // cross ribs, closer together toward the horizon
      for (let k = 0; k < 9; k++) {
        const u = k / 8;
        const y = 640 - (640 - 300) * Math.pow(u, 1.6);
        const xl = 40 + (155 - 40) * Math.pow(u, 1.6);
        const xr = 320 + (205 - 320) * Math.pow(u, 1.6);
        fb.line(xl, y, xr, y, [0.35, 0.6, 0.7], 0.55, 1);
      }
      // chrome pillars rising on both sides
      for (const [px, ph] of [[66, 150], [118, 110], [300, 140], [248, 100]]) {
        fb.poly([[px - 7, 560], [px + 7, 560], [px + 4, 560 - ph], [px - 4, 560 - ph]], [0.35, 0.5, 0.6], 1);
        fb.glow(px, 560 - ph, 10, [0.5, 0.9, 1], 0.5);
        fb.disc(px, 560 - ph, 3, [0.8, 0.95, 1], 1);
      }
      fb.vignette();
      return fb;
    },
    animate(fb, f, t, sec) {
      const walk = 150 + Math.sin(sec * 0.9) * 14; // slow walk along the bridge
      const pulse = 0.5 + 0.5 * Math.sin(sec * 2.2);
      drawTraveller(fb, walk, 470, 46, [0.55, 0.9, 1], { lean: 0.14, armRaise: 0.1, staff: true });
      fb.glow(180, 300, 60 + pulse * 22, [0.4, 0.85, 1], 0.22);
      fb.sparkle(180, 300, 4, [0.7, 0.95, 1], 0.5 + 0.4 * pulse);
      drawMotes(fb, this.motes, sec);
    },
    stars: starField(102, 110, 300),
    motes: motes(202, 22, 300, 620),
  },
  // 2 — THE SIGIL: the traveller raises a glowing spell-ring.
  {
    base() {
      const fb = new FB();
      fb.vgrad([0.08, 0.02, 0.18], [0.24, 0.08, 0.34], [0.45, 0.20, 0.28], 0.55);
      nebula(fb, 33, [0.5, 0.2, 0.65], [1, 0.6, 0.3], 0.5);
      ridge(fb, 600, 18, [0.04, 0.02, 0.09]);
      fb.vignette();
      return fb;
    },
    animate(fb, f, t, sec) {
      const pulse = 0.75 + 0.25 * Math.sin(sec * 2.6);
      drawSigil(fb, 180, 300, 118 * pulse, sec * 0.35, [1, 0.8, 0.35], 0.95);
      drawSigil(fb, 180, 300, 78, -sec * 0.55, [0.85, 0.55, 1], 0.8);
      fb.glow(180, 300, 90, [1, 0.75, 0.3], 0.20 * pulse);
      drawTraveller(fb, 180, 590, 56, [1, 0.8, 0.4], { lean: 0, armRaise: 1, staff: true });
      fb.sparkle(180, 300, 5, [1, 0.9, 0.6], 0.7 * pulse);
      drawMotes(fb, this.motes, sec);
    },
    stars: starField(103, 120, 560),
    motes: motes(203, 30, 140, 580),
  },
  // 3 — THE CRYSTAL CAVERN: floating crystals under an aurora.
  {
    base() {
      const fb = new FB();
      fb.vgrad([0.01, 0.06, 0.10], [0.03, 0.18, 0.24], [0.05, 0.30, 0.26], 0.6);
      nebula(fb, 44, [0.05, 0.4, 0.5], [0.1, 0.85, 0.7], 0.35);
      drawCrystal(fb, 92, 470, 64, 210, 6, [0.10, 0.45, 0.5], [0.6, 1, 0.9]);
      drawCrystal(fb, 268, 500, 74, 250, -8, [0.12, 0.5, 0.45], [0.65, 1, 0.85]);
      drawCrystal(fb, 180, 560, 46, 130, 4, [0.08, 0.38, 0.48], [0.55, 0.95, 0.9]);
      drawCrystal(fb, 320, 420, 34, 110, -5, [0.14, 0.5, 0.42], [0.7, 1, 0.85]);
      drawCrystal(fb, 40, 400, 30, 96, 7, [0.10, 0.42, 0.5], [0.6, 1, 0.9]);
      ridge(fb, 620, 14, [0.02, 0.05, 0.07]);
      fb.vignette();
      return fb;
    },
    animate(fb, f, t, sec) {
      aurora(fb, 60, 220, sec, [0.3, 1, 0.75], 0.23);
      aurora(fb, 150, 260, sec + 2, [0.5, 0.7, 1], 0.15);
      const pulse = 0.6 + 0.4 * Math.sin(sec * 1.8);
      fb.glow(268, 400, 46, [0.4, 1, 0.85], 0.22 * pulse);
      fb.glow(92, 380, 38, [0.5, 1, 0.9], 0.18 * pulse);
      drawTraveller(fb, 180, 610, 44, [0.6, 1, 0.9], { lean: -0.08, armRaise: 0.4, staff: true });
      drawMotes(fb, this.motes, sec);
    },
    stars: starField(104, 90, 260),
    motes: motes(204, 24, 200, 600),
  },
  // 4 — THE STAR MAP: a spiral galaxy drawn in starlight.
  {
    base() {
      const fb = new FB();
      fb.vgrad([0.01, 0.02, 0.10], [0.04, 0.08, 0.26], [0.10, 0.16, 0.38], 0.55);
      nebula(fb, 55, [0.1, 0.2, 0.6], [0.4, 0.5, 1], 0.45);
      ridge(fb, 610, 20, [0.02, 0.02, 0.08]);
      fb.vignette();
      return fb;
    },
    animate(fb, f, t, sec) {
      const cx = 180, cy = 280;
      const rot = sec * 0.12;
      // two spiral arms of starlight
      for (let arm = 0; arm < 2; arm++) {
        for (let k = 0; k < 420; k++) {
          const th = (k / 420) * 13 + arm * Math.PI;
          const r = 13 * Math.exp(0.19 * th);
          if (r > 155) continue;
          const a = th + rot;
          const x = cx + Math.cos(a) * r + (Math.sin(k * 12.9898) * 4);
          const y = cy + Math.sin(a) * r * 0.72 + (Math.cos(k * 7.233) * 3);
          const bright = Math.max(0.10, 1.0 - r / 175);
          const warm = k % 9 === 0;
          fb.add(x, y, (warm ? 1 : 0.75) * bright, (warm ? 0.8 : 0.85) * bright, (warm ? 0.55 : 1) * bright);
        }
      }
      fb.glow(cx, cy, 46, [0.85, 0.9, 1], 0.55);
      fb.disc(cx, cy, 7, [1, 1, 1], 1);
      // constellation lines around the galaxy
      fb.line(60, 120, 120, 90, [0.7, 0.8, 1], 0.5, 1);
      fb.line(120, 90, 165, 130, [0.7, 0.8, 1], 0.5, 1);
      fb.line(300, 110, 250, 160, [0.7, 0.8, 1], 0.5, 1);
      fb.line(250, 160, 285, 210, [0.7, 0.8, 1], 0.5, 1);
      drawTraveller(fb, 180, 600, 50, [0.7, 0.8, 1], { lean: 0, armRaise: 0.6, staff: true });
      drawMotes(fb, this.motes, sec);
    },
    stars: starField(105, 150, 580),
    motes: motes(205, 18, 300, 600),
  },
  // 5 — THE PORTAL: a chrome ring opens between two worlds.
  {
    base() {
      const fb = new FB();
      fb.vgrad([0.10, 0.03, 0.14], [0.30, 0.08, 0.26], [0.48, 0.22, 0.16], 0.55);
      nebula(fb, 66, [0.6, 0.15, 0.5], [1, 0.55, 0.25], 0.5);
      // temple steps
      fb.poly([[0, 640], [360, 640], [360, 580], [0, 580]], [0.12, 0.06, 0.14], 1);
      fb.poly([[30, 580], [330, 580], [330, 545], [30, 545]], [0.16, 0.08, 0.18], 1);
      fb.poly([[70, 545], [290, 545], [290, 515], [70, 515]], [0.20, 0.10, 0.20], 1);
      fb.vignette();
      return fb;
    },
    animate(fb, f, t, sec) {
      const open = Math.min(1, f / 30); // the ring blooms open
      const pulse = 0.7 + 0.3 * Math.sin(sec * 2.0);
      fb.glow(180, 300, 130 * open, [1, 0.55, 0.35], 0.5 * open);
      drawSigil(fb, 180, 300, 132 * open, sec * 0.25, [1, 0.75, 0.45], 1);
      drawSigil(fb, 180, 300, 104 * open, -sec * 0.4, [1, 0.45, 0.6], 0.9);
      fb.disc(180, 300, 88 * open, [0.95, 0.55, 0.4], 0.22 * pulse);
      const stepX = 120 + Math.min(1, f / 44) * 42; // traveller steps toward the ring
      drawTraveller(fb, stepX, 580, 52, [1, 0.6, 0.5], { lean: 0.18, armRaise: 0.3, staff: true });
      drawMotes(fb, this.motes, sec);
    },
    stars: starField(106, 110, 500),
    motes: motes(206, 26, 160, 560),
  },
  // 6 — THE SUPERNOVA: light breaks open and the traveller answers it.
  {
    base() {
      const fb = new FB();
      fb.vgrad([0.02, 0.02, 0.10], [0.14, 0.10, 0.28], [0.42, 0.28, 0.20], 0.55);
      nebula(fb, 77, [0.4, 0.3, 0.7], [1, 0.8, 0.45], 0.45);
      ridge(fb, 590, 22, [0.03, 0.02, 0.08]);
      fb.vignette();
      return fb;
    },
    animate(fb, f, t, sec) {
      const burst = 0.65 + 0.35 * Math.sin(sec * 1.6);
      fb.glow(180, 250, 150 * burst, [1, 0.85, 0.55], 0.75);
      fb.glow(180, 250, 60, [1, 1, 0.95], 0.9);
      fb.disc(180, 250, 16 + 6 * burst, [1, 1, 1], 1);
      // rotating rays
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2 + sec * 0.2;
        const len = 90 + 70 * burst + (k % 2) * 40;
        fb.line(180, 250, 180 + Math.cos(a) * len, 250 + Math.sin(a) * len, [1, 0.9, 0.6], 0.35, 1);
      }
      fb.sparkle(180, 250, 8, [1, 1, 0.9], 0.9);
      drawTraveller(fb, 180, 580, 58, [1, 0.85, 0.55], { lean: 0, armRaise: 1, staff: true });
      drawMotes(fb, this.motes, sec);
    },
    stars: starField(107, 130, 540),
    motes: motes(207, 28, 120, 560),
  },
  // 7 — HOMECOMING: twin moons, the traveller home under the stars.
  {
    base() {
      const fb = new FB();
      fb.vgrad([0.03, 0.02, 0.12], [0.10, 0.06, 0.30], [0.30, 0.14, 0.38], 0.55);
      nebula(fb, 88, [0.25, 0.15, 0.6], [0.8, 0.5, 0.9], 0.5);
      ridge(fb, 570, 30, [0.03, 0.02, 0.09]);
      fb.vignette();
      return fb;
    },
    animate(fb, f, t, sec) {
      // twin moons
      fb.glow(108, 150, 52, [0.85, 0.9, 1], 0.5);
      fb.disc(108, 150, 34, [0.88, 0.9, 0.98], 1);
      fb.disc(100, 142, 8, [0.7, 0.73, 0.85], 0.9);
      fb.disc(116, 158, 5, [0.7, 0.73, 0.85], 0.9);
      fb.glow(308, 76, 34, [1, 0.8, 0.6], 0.45);
      fb.disc(308, 76, 21, [1, 0.85, 0.65], 1);
      drawTraveller(fb, 180, 566, 54, [0.8, 0.7, 1], { lean: -0.05, armRaise: 0.15, staff: true });
      const titleA = Math.min(1, f / 18);
      drawText(fb, 'ASTRAL AGE', 180, 96, 3, [1, 0.9, 0.7], titleA * 0.95);
      fb.sparkle(292, 210, 3, [1, 0.9, 0.7], 0.5 + 0.3 * Math.sin(sec * 2.4));
      drawMotes(fb, this.motes, sec);
    },
    stars: starField(108, 170, 540),
    motes: motes(208, 24, 120, 560),
  },
];

// ---------------------------------------------------------------------------
// Render loop
// ---------------------------------------------------------------------------
export function renderAll(framesDir) {
  fs.mkdirSync(framesDir, { recursive: true });
  const bases = SHOT_DEFS.map((s) => s.base());
  let n = 0;
  for (let shot = 0; shot < SHOTS; shot++) {
    const def = SHOT_DEFS[shot];
    const base = bases[shot];
    for (let f = 0; f < FRAMES_PER_SHOT; f++) {
      const sec = (shot * FRAMES_PER_SHOT + f) / FPS; // global seconds
      const fb = base.clone();
      drawStars(fb, def.stars, sec);
      def.animate(fb, f, f / FRAMES_PER_SHOT, sec);
      const png = encodePNG(fb);
      fs.writeFileSync(path.join(framesDir, `frame-${String(n).padStart(4, '0')}.png`), png);
      n++;
    }
    console.log(`shot ${shot + 1}/${SHOTS} done (${n} frames)`);
  }
  return n;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const framesDir = process.argv[2] || path.join(process.cwd(), 'frames');
  const t0 = Date.now();
  const n = renderAll(framesDir);
  console.log(`rendered ${n} frames (${W}x${H} @ ${FPS}fps, ${DUR}s) to ${framesDir} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
