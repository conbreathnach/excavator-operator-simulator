// Procedural texture library. Everything is painted at load time into typed
// arrays: no image files are downloaded.
import * as THREE from 'three';
import { Pixmap, NoiseField } from './pixmap.js';
import { RNG, TileWorley } from '../core/rng.js';
import { clamp, smoothstep } from '../core/util.js';

const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scale3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const jitter3 = (rng, c, amt) => {
  const k = 1 + (rng.next() - 0.5) * amt;
  return [c[0] * k * (1 + (rng.next() - 0.5) * amt * 0.3), c[1] * k, c[2] * k * (1 + (rng.next() - 0.5) * amt * 0.3)];
};

let fieldCache = new Map();
function fields(size) {
  if (!fieldCache.has(size)) {
    fieldCache.set(size, {
      low: new NoiseField(size, 11, 4, 5, 0.55),
      high: new NoiseField(size, 23, 24, 3, 0.5),
      warp: new NoiseField(size, 37, 6, 4, 0.5, 0.25),
      mid: new NoiseField(size, 51, 10, 4, 0.5),
    });
  }
  return fieldCache.get(size);
}

// ----------------------------------------------------------------- ground layers
function baseNoise(p, F, col, a = 0.25, b = 0.12, ox = 0) {
  return p.shade((u, v, o, x, y) => {
    const n = F.low.at(x + ox, y) * a + F.high.at(x + ox * 3, y + 7) * b;
    const k = 1 + n;
    o[0] = col[0] * k; o[1] = col[1] * k; o[2] = col[2] * k; o[3] = 0.35 + n * 0.5;
  });
}

function sprinkleStones(p, rng, count, rmin, rmax, palette, opts = {}) {
  const s = p.w / 512;
  for (let i = 0; i < count; i++) {
    const r = rng.range(rmin, rmax) * s;
    const col = jitter3(rng, rng.pick(palette), 0.25);
    p.stone(rng, rng.range(0, p.w), rng.range(0, p.h), r, r * rng.range(0.55, 1), rng.range(0, 6.28), col, opts);
  }
}

const GEN = {
  grass(size, rng, pal) {
    const F = fields(size), p = new Pixmap(size, size);
    const soil = pal.soil || [0.22, 0.17, 0.11];
    const dark = pal.grassDark || [0.17, 0.3, 0.08];
    const light = pal.grassLight || [0.5, 0.64, 0.21];
    const dry = pal.grassDry || [0.66, 0.61, 0.31];
    p.shade((u, v, o, x, y) => {
      const n = F.low.at(x, y), h = F.high.at(x, y);
      const c = mix3(soil, dark, clamp(0.75 + n * 0.6, 0, 1));
      const k = 1 + h * 0.2;
      o[0] = c[0] * k; o[1] = c[1] * k; o[2] = c[2] * k; o[3] = 0.25;
    });
    const s = size / 512;
    // grass blades seen from above: short strokes with lighter tips
    const blades = Math.floor(size * size * 0.05);
    for (let i = 0; i < blades; i++) {
      const x = rng.range(0, size), y = rng.range(0, size);
      const dryness = clamp(F.low.at(x + 90, y + 40) * 1.6 + 0.1, 0, 1);
      let col = mix3(dark, light, rng.next());
      if (rng.next() < 0.06 + dryness * 0.35) col = mix3(col, dry, rng.range(0.4, 1));
      const a = rng.range(0, 6.283);
      const len = rng.range(3, 10) * s;
      const x1 = x + Math.cos(a) * len, y1 = y + Math.sin(a) * len;
      p.line(x, y, (x + x1) / 2, (y + y1) / 2, 1.1 * s, col[0] * 0.8, col[1] * 0.8, col[2] * 0.8, 0.9, 0.55);
      p.line((x + x1) / 2, (y + y1) / 2, x1, y1, 0.9 * s, col[0] * 1.15, col[1] * 1.15, col[2] * 1.1, 0.85, 0.9);
    }
    // clover / weeds
    for (let i = 0; i < 120 * s * s; i++) {
      const cx = rng.range(0, size), cy = rng.range(0, size);
      const col = jitter3(rng, [0.2, 0.38, 0.12], 0.3);
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * 6.283 + rng.next();
        p.blob(cx + Math.cos(a) * 2.2 * s, cy + Math.sin(a) * 2.2 * s, 2.3 * s, col, 0.9, 0.7);
      }
    }
    // a few tiny flowers
    for (let i = 0; i < 60 * s * s; i++) {
      const col = rng.pick([[0.95, 0.93, 0.85], [0.95, 0.85, 0.2], [0.75, 0.6, 0.85]]);
      p.blob(rng.range(0, size), rng.range(0, size), 1.4 * s, col, 0.9, 0.95);
    }
    sprinkleStones(p, rng, 40 * s * s, 1.5, 3, [[0.5, 0.48, 0.44]], { shadow: 0.3 });
    return p;
  },

  dirt(size, rng, pal) {
    const F = fields(size), p = new Pixmap(size, size);
    const c0 = pal.dirt || [0.36, 0.26, 0.17];
    const c1 = pal.dirtDark || scale3(c0, 0.7);
    p.shade((u, v, o, x, y) => {
      const n = F.low.at(x + 33, y + 71), w = F.warp.at(x, y), h = F.high.at(x + 5, y + 9);
      const c = mix3(c0, c1, smoothstep(-0.2, 0.5, w));
      const k = 1 + n * 0.22 + h * 0.14 + (rng.next() - 0.5) * 0.07;
      o[0] = c[0] * k; o[1] = c[1] * k; o[2] = c[2] * k; o[3] = 0.3 + n * 0.3;
    });
    const s = size / 512;
    // clods: lumps of soil with soft shading
    for (let i = 0; i < 260 * s * s; i++) {
      const r = rng.range(3, 9) * s;
      const col = jitter3(rng, mix3(c0, c1, rng.next()), 0.25);
      p.stone(rng, rng.range(0, size), rng.range(0, size), r, r * rng.range(0.6, 1), rng.range(0, 6.3), col, { shadow: 0.35, flat: 0.8, speck: 0.25, height: 0.7 });
    }
    // organic specks
    for (let i = 0; i < 5000 * s * s; i++) {
      const dark = rng.next() < 0.6;
      const col = dark ? scale3(c1, 0.55) : scale3(c0, 1.35);
      p.plot(rng.range(0, size), rng.range(0, size), col[0], col[1], col[2], 0.7);
    }
    // roots and fibres
    for (let i = 0; i < 30 * s * s; i++) {
      let x = rng.range(0, size), y = rng.range(0, size), a = rng.range(0, 6.3);
      const col = rng.next() < 0.5 ? [0.18, 0.12, 0.07] : [0.45, 0.36, 0.24];
      for (let k = 0; k < 8; k++) {
        const nx = x + Math.cos(a) * 4 * s, ny = y + Math.sin(a) * 4 * s;
        p.line(x, y, nx, ny, 0.9 * s, col[0], col[1], col[2], 0.6, 0.5);
        x = nx; y = ny; a += rng.range(-0.6, 0.6);
      }
    }
    // pebbles and small stones
    const stones = pal.stones || [[0.55, 0.52, 0.48], [0.62, 0.58, 0.5], [0.42, 0.4, 0.38], [0.6, 0.5, 0.38]];
    sprinkleStones(p, rng, 700 * s * s, 1.3, 3.5, stones);
    sprinkleStones(p, rng, 90 * s * s, 4, 8, stones);
    sprinkleStones(p, rng, 10 * s * s, 9, 14, stones);
    return p;
  },

  clay(size, rng, pal) {
    const F = fields(size), p = new Pixmap(size, size);
    const a = pal.clay || [0.62, 0.45, 0.26];
    const b = pal.clay2 || [0.52, 0.42, 0.33];
    p.shade((u, v, o, x, y) => {
      const w = F.warp.at(x + 100, y + 50), n = F.low.at(x + 7, y + 3), h = F.high.at(x, y + 31);
      const t = 0.5 + 0.5 * Math.sin(w * 9 + n * 3);
      const c = mix3(a, b, t);
      const k = 1 + n * 0.12 + h * 0.06;
      o[0] = c[0] * k; o[1] = c[1] * k; o[2] = c[2] * k; o[3] = 0.4 + n * 0.2;
    });
    const s = size / 512;
    // bucket-tooth smears: gentle streaks, short and curving, any which way
    for (let i = 0; i < 30 * s; i++) {
      let x = rng.range(0, size), y = rng.range(0, size), a = rng.range(0, 6.3);
      const len = rng.range(40, 120) * s, k = rng.range(0.9, 1.1), bend = rng.range(-0.012, 0.012) / s;
      for (let t = 0; t < len; t += 1) {
        a += bend;
        x += Math.cos(a); y += Math.sin(a);
        const fade = Math.sin((t / len) * Math.PI);
        p.mul(x, y, 1 + (k - 1) * fade);
        p.mul(x - Math.sin(a), y + Math.cos(a), 1 + (k - 1) * 0.5 * fade);
      }
    }
    // fine shrinkage cracks, only where the clay has dried out (patches), never a tiled floor
    const wr = new TileWorley(rng.int(1, 9999), 9);
    const tmp = { f1: 0, f2: 0, id: 0 };
    p.shade((u, v, o, x, y) => {
      const dry = smoothstep(0.05, 0.3, F.mid.at(x + 61, y + 17));
      if (dry <= 0) return;
      wr.eval(u, v, tmp);
      const e = tmp.f2 - tmp.f1 + F.high.at(x + 5, y + 77) * 0.012;
      if (e < 0.025) { const k = 1 - (0.16 - e * 4) * dry; o[0] *= k; o[1] *= k; o[2] *= k; o[3] *= 1 - 0.35 * dry; }
    });
    sprinkleStones(p, rng, 120 * s * s, 1.3, 4, pal.stones || [[0.55, 0.52, 0.48], [0.45, 0.42, 0.4]], { shadow: 0.3 });
    return p;
  },

  granite(size, rng, pal) {
    const F = fields(size), p = new Pixmap(size, size);
    const base = pal.rock || [0.5, 0.49, 0.47];
    const wr = new TileWorley(rng.int(1, 9999), 6);
    const wr2 = new TileWorley(rng.int(1, 9999), 17);
    const tmp = { f1: 0, f2: 0, id: 0 };
    const cellK = new Float32Array(6 * 6);
    for (let i = 0; i < cellK.length; i++) cellK[i] = rng.range(0.8, 1.12);
    const cellK2 = new Float32Array(17 * 17);
    for (let i = 0; i < cellK2.length; i++) cellK2[i] = rng.range(0.9, 1.08);
    p.shade((u, v, o, x, y) => {
      wr.eval(u, v, tmp);
      const e1 = tmp.f2 - tmp.f1, k1 = cellK[tmp.id];
      wr2.eval(u, v, tmp);
      const e2 = tmp.f2 - tmp.f1, k2 = cellK2[tmp.id];
      const n = F.low.at(x + 200, y + 10);
      let c = scale3(base, k1 * k2 * (1 + n * 0.18));
      const r = rng.next();
      if (r < 0.07) c = scale3(c, 0.35); // mica
      else if (r < 0.16) c = mix3(c, pal.rockFeldspar || [0.72, 0.6, 0.55], 0.6);
      else if (r < 0.3) c = scale3(c, 1.18);
      else c = scale3(c, 0.95 + F.high.at(x, y) * 0.1);
      // joints: they open and close along their length, so the blocks never read as paving
      const open = smoothstep(-0.25, 0.35, F.mid.at(x + 13, y + 150));
      const ej = e1 + F.high.at(x + 70, y + 3) * 0.01;
      if (ej < 0.03) { const k = 0.5 + ej * 14; c = scale3(c, 1 - (1 - k) * open); }
      else if (ej < 0.05) c = scale3(c, 1 + 0.08 * open); // edge highlight
      if (e2 < 0.015) c = scale3(c, 0.88 + e2 * 8);
      o[0] = c[0]; o[1] = c[1]; o[2] = c[2]; o[3] = clamp(0.45 + (1 - Math.min(e1, 0.2) * 5) * -0.4 + n * 0.3 + 0.4, 0, 1);
    });
    return p;
  },

  concrete(size, rng, pal) {
    const F = fields(size), p = new Pixmap(size, size);
    const base = pal.concrete || [0.6, 0.59, 0.56];
    p.shade((u, v, o, x, y) => {
      const n = F.low.at(x + 3, y + 300), h = F.high.at(x + 40, y);
      const k = 1 + n * 0.12 + h * 0.06 + (rng.next() - 0.5) * 0.08;
      o[0] = base[0] * k; o[1] = base[1] * k; o[2] = base[2] * k; o[3] = 0.5;
    });
    const s = size / 512;
    sprinkleStones(p, rng, 500 * s * s, 1.2, 3.2, [[0.5, 0.48, 0.45], [0.65, 0.62, 0.58], [0.45, 0.42, 0.4]], { shadow: 0.15, flat: 0.5, height: 0.6 });
    for (let i = 0; i < 2500 * s * s; i++) p.blob(rng.range(0, size), rng.range(0, size), rng.range(0.6, 1.4) * s, [0.25, 0.25, 0.25], 0.7, 0.1);
    // stains
    for (let i = 0; i < 8; i++) p.blob(rng.range(0, size), rng.range(0, size), rng.range(20, 70) * s, [0.42, 0.4, 0.36], 0.18);
    // hairline cracks: jagged, but they hold a heading (a random walk reads as hairs on the slab)
    const crack = (x, y, a0, n, depth) => {
      let a = a0;
      for (let k = 0; k < n; k++) {
        a = a0 + (a - a0) * 0.6 + rng.range(-0.45, 0.45);
        const nx = x + Math.cos(a) * 4 * s, ny = y + Math.sin(a) * 4 * s;
        p.line(x, y, nx, ny, 0.9 * s, base[0] * 0.55, base[1] * 0.55, base[2] * 0.55, 0.55 - (k / n) * 0.25, 0.1);
        x = nx; y = ny;
        if (depth < 1 && rng.next() < 0.05) crack(x, y, a0 + rng.range(0.5, 1.1) * (rng.next() < 0.5 ? -1 : 1), (n - k) >> 1, depth + 1);
      }
    };
    for (let i = 0; i < 3; i++) crack(rng.range(0, size), rng.range(0, size), rng.range(0, 6.3), (rng.range(20, 45) * s) | 0, 0);
    return p;
  },

  sandstone(size, rng, pal) {
    const F = fields(size), p = new Pixmap(size, size);
    const bands = pal.bands || [[0.74, 0.52, 0.34], [0.66, 0.42, 0.28], [0.8, 0.62, 0.43], [0.6, 0.36, 0.24]];
    p.shade((u, v, o, x, y) => {
      const w = F.warp.at(x, y) * 3 + F.low.at(x, y) * 1.5;
      const t = (v * 9 + w) * bands.length;
      const i0 = Math.floor(t), f = t - i0;
      const c0 = bands[((i0 % bands.length) + bands.length) % bands.length];
      const c1 = bands[(((i0 + 1) % bands.length) + bands.length) % bands.length];
      const c = mix3(c0, c1, smoothstep(0.7, 1, f));
      const k = 1 + F.high.at(x, y) * 0.1 + (rng.next() - 0.5) * 0.1;
      o[0] = c[0] * k; o[1] = c[1] * k; o[2] = c[2] * k; o[3] = 0.5 + F.low.at(x, y) * 0.4;
    });
    return p;
  },

  rubble(size, rng, pal) {
    const F = fields(size), p = new Pixmap(size, size);
    const gap = pal.rubbleGap || [0.16, 0.14, 0.12];
    baseNoise(p, F, gap, 0.3, 0.1);
    const s = size / 512;
    const cols = pal.rubbleStones || [pal.rock || [0.5, 0.49, 0.47], [0.58, 0.56, 0.52], [0.44, 0.43, 0.42]];
    sprinkleStones(p, rng, 420 * s * s, 6, 16, cols, { angular: true, shadow: 0.6, speck: 0.15 });
    sprinkleStones(p, rng, 1300 * s * s, 2, 5, cols, { angular: true, shadow: 0.5 });
    // dust between stones
    for (let i = 0; i < 3000 * s * s; i++) p.plot(rng.range(0, size), rng.range(0, size), gap[0] * 2.2, gap[1] * 2.2, gap[2] * 2.2, 0.35);
    return p;
  },

  gravel(size, rng, pal) {
    const F = fields(size), p = new Pixmap(size, size);
    const fines = pal.fines || [0.47, 0.44, 0.39];
    baseNoise(p, F, fines, 0.18, 0.1, 50);
    const s = size / 512;
    const cols = pal.gravelStones || [[0.58, 0.56, 0.52], [0.5, 0.48, 0.45], [0.66, 0.62, 0.55], [0.43, 0.41, 0.4], [0.6, 0.52, 0.42]];
    sprinkleStones(p, rng, 2600 * s * s, 2, 6.5, cols, { angular: true, shadow: 0.5 });
    sprinkleStones(p, rng, 120 * s * s, 7, 10, cols, { angular: true, shadow: 0.55 });
    return p;
  },

  sand(size, rng, pal) {
    const F = fields(size), p = new Pixmap(size, size);
    const c = pal.sand || [0.82, 0.71, 0.52];
    p.shade((u, v, o, x, y) => {
      const n = F.low.at(x + 13, y + 99), w = F.warp.at(x + 50, y + 20);
      const rip = Math.sin((v + w * 0.15) * 6.283 * 18 + n * 4) * 0.05;
      const k = 1 + n * 0.1 + rip + (rng.next() - 0.5) * 0.14;
      o[0] = c[0] * k; o[1] = c[1] * k; o[2] = c[2] * k; o[3] = 0.4 + rip * 3;
    });
    const s = size / 512;
    for (let i = 0; i < 9000 * s * s; i++) {
      const k = rng.next() < 0.5 ? 0.6 : 1.25;
      p.plot(rng.range(0, size), rng.range(0, size), c[0] * k, c[1] * k, c[2] * k, 0.6);
    }
    sprinkleStones(p, rng, 50 * s * s, 1.3, 3, [[0.9, 0.88, 0.82], [0.55, 0.5, 0.45]], { shadow: 0.25 });
    return p;
  },

  snow(size, rng, pal) {
    const F = fields(size), p = new Pixmap(size, size);
    p.shade((u, v, o, x, y) => {
      const n = F.low.at(x + 21, y + 4), w = F.warp.at(x + 7, y + 80);
      const k = 0.9 + n * 0.06 + w * 0.04;
      o[0] = 0.9 * k; o[1] = 0.93 * k; o[2] = 0.98 * k; o[3] = 0.5 + n * 0.4;
    });
    const s = size / 512;
    for (let i = 0; i < 2500 * s * s; i++) p.plot(rng.range(0, size), rng.range(0, size), 1, 1, 1, 1);
    for (let i = 0; i < 1500 * s * s; i++) p.plot(rng.range(0, size), rng.range(0, size), 0.72, 0.78, 0.9, 0.5);
    return p;
  },

  // Bog peat: near-black fibrous turf, wet sheen, sphagnum fibres and bleached roots, no stones
  peat(size, rng, pal) {
    const F = fields(size), p = new Pixmap(size, size);
    const c0 = pal.peat || [0.17, 0.12, 0.08], c1 = pal.peatDark || [0.09, 0.065, 0.045];
    p.shade((u, v, o, x, y) => {
      const n = F.low.at(x + 41, y + 13), w = F.warp.at(x + 9, y + 66), h = F.high.at(x + 3, y + 5);
      const c = mix3(c0, c1, smoothstep(-0.25, 0.45, w));
      const k = 1 + n * 0.2 + h * 0.1;
      o[0] = c[0] * k; o[1] = c[1] * k; o[2] = c[2] * k; o[3] = 0.55 + n * 0.3; // a soft, wet sheen
    });
    const s = size / 512;
    // cut-turf lamination: faint horizontal layering
    p.shade((u, v, o, x, y) => {
      const l = Math.sin((v + F.warp.at(x, y) * 0.04) * 6.283 * 22);
      const k = 1 + l * 0.05;
      o[0] *= k; o[1] *= k; o[2] *= k;
    });
    // fibres: thin pale-brown strands, mostly lying flat one way
    for (let i = 0; i < 2600 * s * s; i++) {
      const x = rng.range(0, size), y = rng.range(0, size), a = rng.range(-0.5, 0.5) + (rng.next() < 0.3 ? 1.57 : 0), len = rng.range(3, 10) * s;
      const col = rng.next() < 0.7 ? scale3(c0, rng.range(1.4, 2.0)) : [0.42, 0.33, 0.2];
      p.line(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, 0.7 * s, col[0], col[1], col[2], 0.55, 0.3);
    }
    // bog-oak and heather roots: bleached, twisting
    for (let i = 0; i < 26 * s * s; i++) {
      let x = rng.range(0, size), y = rng.range(0, size), a = rng.range(0, 6.3);
      const col = rng.next() < 0.5 ? [0.5, 0.42, 0.3] : [0.3, 0.2, 0.12];
      for (let k = 0; k < 10; k++) {
        const nx = x + Math.cos(a) * 4 * s, ny = y + Math.sin(a) * 4 * s;
        p.line(x, y, nx, ny, 1.2 * s, col[0], col[1], col[2], 0.8, 0.6);
        x = nx; y = ny; a += rng.range(-0.5, 0.5);
      }
    }
    // the odd glint of water in a hollow
    for (let i = 0; i < 6; i++) p.blob(rng.range(0, size), rng.range(0, size), rng.range(6, 16) * s, scale3(c1, 0.8), 0.35);
    return p;
  },

  // Pilbara laterite: red-brown fines with ironstone pisolites (dark, round, shiny pebbles),
  // chips of banded iron and caked tyre dust
  laterite(size, rng, pal) {
    const F = fields(size), p = new Pixmap(size, size);
    const c0 = pal.laterite || [0.62, 0.3, 0.16], c1 = pal.lateriteDark || [0.46, 0.2, 0.11];
    p.shade((u, v, o, x, y) => {
      const n = F.low.at(x + 77, y + 5), w = F.warp.at(x + 3, y + 40), h = F.high.at(x + 19, y + 2);
      const c = mix3(c0, c1, smoothstep(-0.3, 0.5, w + n * 0.4));
      const k = 1 + n * 0.16 + h * 0.12 + (rng.next() - 0.5) * 0.08;
      o[0] = c[0] * k; o[1] = c[1] * k; o[2] = c[2] * k; o[3] = 0.3 + n * 0.2;
    });
    const s = size / 512;
    // dust: paler ochre specks
    for (let i = 0; i < 6000 * s * s; i++) {
      const col = rng.next() < 0.6 ? scale3(c0, 1.35) : [0.78, 0.55, 0.36];
      p.plot(rng.range(0, size), rng.range(0, size), col[0], col[1], col[2], 0.6);
    }
    // pisolites: small round ironstone pebbles with a dark glossy skin
    sprinkleStones(p, rng, 1800 * s * s, 1.2, 3.2, [[0.3, 0.16, 0.1], [0.38, 0.2, 0.12], [0.24, 0.13, 0.09], [0.45, 0.24, 0.14]], { shadow: 0.45, speck: 0.3 });
    // angular chips of banded iron and quartz
    sprinkleStones(p, rng, 260 * s * s, 3, 8, [[0.48, 0.26, 0.18], [0.36, 0.32, 0.33], [0.62, 0.36, 0.2], [0.8, 0.74, 0.66]], { angular: true, shadow: 0.55 });
    sprinkleStones(p, rng, 20 * s * s, 9, 15, [[0.5, 0.28, 0.18], [0.4, 0.34, 0.34]], { angular: true, shadow: 0.6 });
    return p;
  },

  // Carboniferous limestone: pale blue-grey, fine grained, with calcite veins and shell fossils
  limestone(size, rng, pal) {
    const F = fields(size), p = new Pixmap(size, size);
    const base = pal.rock || [0.62, 0.62, 0.6];
    const wr = new TileWorley(rng.int(1, 9999), 5);
    const tmp = { f1: 0, f2: 0, id: 0 };
    const cellK = new Float32Array(25);
    for (let i = 0; i < 25; i++) cellK[i] = rng.range(0.9, 1.08);
    p.shade((u, v, o, x, y) => {
      wr.eval(u, v, tmp);
      const e = tmp.f2 - tmp.f1, n = F.low.at(x + 5, y + 222), h = F.high.at(x + 1, y + 9);
      let c = scale3(base, cellK[tmp.id] * (1 + n * 0.1 + h * 0.05 + (rng.next() - 0.5) * 0.05));
      // bedding planes run level; joints (grikes) cut them square
      const bed = Math.abs(Math.sin((v + F.warp.at(x, y) * 0.02) * 6.283 * 4));
      if (bed < 0.05) c = scale3(c, 0.72 + bed * 4);
      if (e < 0.02) c = scale3(c, 0.6 + e * 15);
      o[0] = c[0]; o[1] = c[1]; o[2] = c[2] * 1.02; o[3] = 0.55 + n * 0.25;
    });
    const s = size / 512;
    // calcite veins
    for (let i = 0; i < 9 * s; i++) {
      let x = rng.range(0, size), y = rng.range(0, size), a = rng.range(0, 6.3);
      for (let k = 0; k < 30; k++) {
        const nx = x + Math.cos(a) * 3 * s, ny = y + Math.sin(a) * 3 * s;
        p.line(x, y, nx, ny, 0.8 * s, 0.86, 0.86, 0.84, 0.7, 0.3);
        x = nx; y = ny; a += rng.range(-0.25, 0.25);
      }
    }
    // fossils: crinoid ossicles (little rings) and shell fragments
    for (let i = 0; i < 200 * s * s; i++) {
      const x = rng.range(0, size), y = rng.range(0, size), r = rng.range(1.2, 3) * s;
      p.blob(x, y, r, [0.8, 0.79, 0.76], 0.6, 0.4);
      p.blob(x, y, r * 0.45, scale3(base, 0.85), 0.6, 0.3);
    }
    // lichen
    for (let i = 0; i < 30 * s * s; i++) p.blob(rng.range(0, size), rng.range(0, size), rng.range(3, 9) * s, rng.next() < 0.5 ? [0.72, 0.7, 0.55] : [0.4, 0.42, 0.36], 0.25);
    return p;
  },

  forest(size, rng, pal) {
    const F = fields(size), p = new Pixmap(size, size);
    const soil = [0.27, 0.19, 0.12];
    baseNoise(p, F, soil, 0.3, 0.15, 90);
    const s = size / 512;
    // moss patches
    p.shade((u, v, o, x, y) => {
      const m = smoothstep(0.15, 0.35, F.warp.at(x + 31, y + 17));
      if (m > 0) {
        const c = [0.26 * (1 + F.high.at(x, y) * 0.3), 0.37, 0.13];
        o[0] += (c[0] - o[0]) * m; o[1] += (c[1] - o[1]) * m; o[2] += (c[2] - o[2]) * m; o[3] = 0.5;
      }
    });
    for (let i = 0; i < 12000 * s * s; i++) {
      const x = rng.range(0, size), y = rng.range(0, size), a = rng.range(0, 6.3), len = rng.range(4, 9) * s;
      const col = jitter3(rng, rng.pick([[0.55, 0.36, 0.18], [0.42, 0.3, 0.18], [0.35, 0.3, 0.22], [0.6, 0.45, 0.25]]), 0.3);
      p.line(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, 0.9 * s, col[0], col[1], col[2], 0.9, 0.7);
    }
    for (let i = 0; i < 350 * s * s; i++) {
      const col = jitter3(rng, rng.pick([[0.5, 0.3, 0.12], [0.62, 0.45, 0.16], [0.4, 0.22, 0.1]]), 0.3);
      p.stone(rng, rng.range(0, size), rng.range(0, size), rng.range(3, 6) * s, rng.range(1.5, 3) * s, rng.range(0, 6.3), col, { flat: 0.4, shadow: 0.3, height: 0.8 });
    }
    for (let i = 0; i < 40 * s * s; i++) {
      const x = rng.range(0, size), y = rng.range(0, size), a = rng.range(0, 6.3), len = rng.range(15, 40) * s;
      p.line(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, 2 * s, 0.3, 0.22, 0.15, 0.95, 0.9);
    }
    return p;
  },

  mud(size, rng, pal) {
    // Ground churned by tracks and tools. It is drawn whichever way the machine went, so it has no
    // direction of its own (no tread stripes): clods, smears and wet hollows.
    const F = fields(size), p = new Pixmap(size, size);
    const c0 = pal.mud || [0.25, 0.19, 0.13];
    p.shade((u, v, o, x, y) => {
      const n = F.low.at(x + 70, y + 7), m = F.mid.at(x + 31, y + 90), h = F.high.at(x + 9, y + 1);
      // clods: the bright tops of lumps, dark creases between them
      const lump = Math.abs(m);
      let k = 1 + n * 0.22 + (0.16 - lump) * 0.6 + h * 0.14;
      // wet sheen in low spots
      const wet = smoothstep(0.1, 0.35, -n);
      k = k * (1 - wet * 0.25) + wet * 0.15;
      o[0] = c0[0] * k; o[1] = c0[1] * k; o[2] = c0[2] * k; o[3] = clamp(0.5 - lump * 1.2 + h * 0.15, 0, 1);
    });
    const s = size / 512;
    // smears where a shoe or the bucket slid through, in every direction
    for (let i = 0; i < 40 * s * s; i++) {
      let x = rng.range(0, size), y = rng.range(0, size), a = rng.range(0, 6.3);
      const len = rng.range(14, 40) * s, k = rng.range(0.82, 1.14), wd = rng.range(1.5, 3.5) * s;
      const col = scale3(c0, k);
      for (let t = 0; t < len; t += 2 * s) {
        a += rng.range(-0.12, 0.12);
        const x1 = x + Math.cos(a) * 2 * s, y1 = y + Math.sin(a) * 2 * s;
        p.line(x, y, x1, y1, wd, col[0], col[1], col[2], 0.35, 0.4);
        x = x1; y = y1;
      }
    }
    for (let i = 0; i < 320 * s * s; i++) {
      const r = rng.range(2, 7) * s;
      p.stone(rng, rng.range(0, size), rng.range(0, size), r, r * 0.7, rng.range(0, 6.3), jitter3(rng, scale3(c0, 1.3), 0.3), { flat: 0.6, shadow: 0.4 });
    }
    if (pal.mudGrass) {
      for (let i = 0; i < 1600 * s * s; i++) {
        const x = rng.range(0, size), y = rng.range(0, size), a = rng.range(0, 6.3), len = rng.range(3, 7) * s;
        const col = jitter3(rng, [0.4, 0.42, 0.2], 0.4);
        p.line(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, 1 * s, col[0], col[1], col[2], 0.7, 0.5);
      }
    }
    sprinkleStones(p, rng, 160 * s * s, 1.5, 3.5, pal.stones || [[0.5, 0.48, 0.44]], { shadow: 0.35 });
    return p;
  },
};

// Builds the 6-layer ground texture array for a map palette.
// Layers: 0 surface, 1 dirt/topsoil, 2 subsoil, 3 bedrock, 4 rubble/gravel, 5 mud/tracked
export function buildGroundTextures(pal, size, seed) {
  const rng = new RNG(seed);
  const layers = [pal.surface, pal.topsoil || 'dirt', pal.subsoil || 'clay', pal.bedrock || 'granite', pal.rubbleGen || 'rubble', pal.mudGen || 'mud'];
  const data = new Uint8Array(size * size * 4 * layers.length);
  layers.forEach((g, i) => {
    const pm = GEN[g](size, rng.fork(i), pal);
    pm.toUint8(data, i * size * size * 4);
  });
  const tex = new THREE.DataArrayTexture(data, size, size, layers.length);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Standalone 2D texture from one of the ground generators (for props, piles etc.)
export function groundTexture2D(gen, pal, size, seed, repeat = 1) {
  const pm = GEN[gen](size, new RNG(seed), pal);
  return dataTex(pm, repeat);
}

export function dataTex(pm, repeat = 1, srgb = true) {
  const tex = new THREE.DataTexture(pm.toUint8(), pm.w, pm.h, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Macro variation texture (breaks up tiling), linear data.
export function buildMacroTexture(size = 256, seed = 5) {
  const F1 = new NoiseField(size, seed, 3, 5, 0.6);
  const F2 = new NoiseField(size, seed + 1, 7, 4, 0.5, 0.2);
  const F3 = new NoiseField(size, seed + 2, 16, 3, 0.5);
  const pm = new Pixmap(size, size);
  pm.shade((u, v, o, x, y) => {
    o[0] = 0.5 + F1.at(x, y) * 0.5;
    o[1] = 0.5 + F2.at(x, y) * 0.5;
    o[2] = 0.5 + F3.at(x, y) * 0.5;
    o[3] = 1;
  });
  return dataTex(pm, 1, false);
}

// ----------------------------------------------------------------- machine & prop textures
export function paintGrime(size = 256, seed = 3) {
  const rng = new RNG(seed);
  const F = { low: new NoiseField(size, seed, 4, 4), high: new NoiseField(size, seed + 9, 32, 2) };
  const p = new Pixmap(size, size);
  p.shade((u, v, o, x, y) => {
    const k = 0.96 + F.low.at(x, y) * 0.05 + F.high.at(x, y) * 0.03;
    o[0] = o[1] = o[2] = k; o[3] = 1;
  });
  const s = size / 256;
  // vertical dirt streaks
  for (let i = 0; i < 40 * s; i++) {
    const x = rng.range(0, size), y = rng.range(0, size), len = rng.range(10, 60) * s, k = rng.range(0.82, 0.94);
    for (let t = 0; t < len; t++) {
      const a = 1 - t / len;
      const i0 = p.idx(x | 0, (y + t) | 0);
      p.data[i0] *= 1 - (1 - k) * a; p.data[i0 + 1] *= 1 - (1 - k) * a * 1.05; p.data[i0 + 2] *= 1 - (1 - k) * a * 1.2;
    }
  }
  // scratches: a few fine ones, mostly bright where the paint is rubbed thin (dark lines in the
  // tiling read as cracks across every panel)
  for (let i = 0; i < 30 * s; i++) {
    const x = rng.range(0, size), y = rng.range(0, size), a = rng.range(0, 6.3), len = rng.range(3, 14) * s;
    const bright = rng.next() < 0.6;
    p.line(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, 0.6, bright ? 1.06 : 0.86, bright ? 1.06 : 0.85, bright ? 1.05 : 0.83, 0.45);
  }
  // spots
  for (let i = 0; i < 25 * s; i++) p.blob(rng.range(0, size), rng.range(0, size), rng.range(1, 4) * s, [0.86, 0.83, 0.78], 0.4);
  return dataTex(p, 1);
}

export function steelTexture(size = 256, seed = 8, base = [0.42, 0.42, 0.42]) {
  const rng = new RNG(seed);
  const F = { low: new NoiseField(size, seed, 4, 4), high: new NoiseField(size, seed + 1, 40, 2) };
  const p = new Pixmap(size, size);
  p.shade((u, v, o, x, y) => {
    const k = 1 + F.low.at(x, y) * 0.15 + F.high.at(x, y) * 0.08;
    o[0] = base[0] * k; o[1] = base[1] * k; o[2] = base[2] * k; o[3] = 1;
  });
  for (let i = 0; i < 120; i++) {
    const x = rng.range(0, size), y = rng.range(0, size), a = rng.range(0, 6.3), len = rng.range(4, 20);
    const k = rng.next() < 0.5 ? 1.35 : 0.7;
    p.line(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, 0.8, base[0] * k, base[1] * k, base[2] * k, 0.6);
  }
  // rust spots
  for (let i = 0; i < 18; i++) p.blob(rng.range(0, size), rng.range(0, size), rng.range(2, 8), [0.36, 0.2, 0.1], 0.35);
  return dataTex(p, 1);
}

export function rubberTexture(size = 128, seed = 12, level = 0.12) {
  const rng = new RNG(seed);
  const F = new NoiseField(size, seed, 16, 3);
  const p = new Pixmap(size, size);
  p.shade((u, v, o, x, y) => {
    const k = level * (1 + F.at(x, y) * 0.17 + (rng.next() - 0.5) * 0.17);
    o[0] = o[1] = o[2] = k; o[3] = 1;
  });
  return dataTex(p, 1);
}

export function treadPlate(size = 128, gain = 1) {
  const p = new Pixmap(size, size);
  const G = gain;
  p.fill(0.36 * G, 0.36 * G, 0.35 * G);
  const n = 8, cell = size / n;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const cx = (i + 0.5) * cell + (j % 2) * cell * 0.5, cy = (j + 0.5) * cell;
      const a = (i + j) % 2 ? 0.7 : -0.7;
      const dx = Math.cos(a) * cell * 0.32, dy = Math.sin(a) * cell * 0.32;
      p.line(cx - dx, cy - dy, cx + dx, cy + dy, cell * 0.16, 0.55 * G, 0.55 * G, 0.53 * G, 1);
      p.line(cx - dx + 1, cy - dy + 1, cx + dx + 1, cy + dy + 1, cell * 0.08, 0.22 * G, 0.22 * G, 0.22 * G, 0.6);
    }
  return dataTex(p, 1);
}

export function woodTexture(size = 256, seed = 4, base = [0.62, 0.48, 0.3]) {
  const rng = new RNG(seed);
  const F = new NoiseField(size, seed, 4, 4, 0.5, 0.08);
  const H = new NoiseField(size, seed + 3, 32, 2);
  const p = new Pixmap(size, size);
  p.shade((u, v, o, x, y) => {
    const g = Math.sin((u * 40 + F.at(x, y) * 6) * 3.1);
    const k = 0.85 + g * 0.08 + H.at(x, y) * 0.1;
    o[0] = base[0] * k; o[1] = base[1] * k; o[2] = base[2] * k; o[3] = 1;
  });
  for (let i = 0; i < 6; i++) {
    const cx = rng.range(0, size), cy = rng.range(0, size);
    p.blob(cx, cy, rng.range(3, 6), scale3(base, 0.45), 0.8);
  }
  return dataTex(p, 1);
}

export function barkTexture(size = 256, seed = 6, base = [0.33, 0.27, 0.21]) {
  const F = new NoiseField(size, seed, 6, 4, 0.5, 0.15);
  const H = new NoiseField(size, seed + 1, 24, 3);
  const p = new Pixmap(size, size);
  p.shade((u, v, o, x, y) => {
    const ridge = Math.abs(Math.sin((u * 14 + F.at(x, y) * 2.2) * Math.PI));
    const k = 0.55 + ridge * 0.6 + H.at(x, y) * 0.15;
    o[0] = base[0] * k; o[1] = base[1] * k; o[2] = base[2] * k; o[3] = 1;
  });
  return dataTex(p, 1);
}

export function logEndTexture(size = 128, seed = 7) {
  const F = new NoiseField(size, seed, 4, 3);
  const p = new Pixmap(size, size);
  p.shade((u, v, o, x, y) => {
    const dx = u - 0.5, dy = v - 0.5;
    const r = Math.sqrt(dx * dx + dy * dy) * 2 + F.at(x, y) * 0.05;
    const ring = 0.5 + 0.5 * Math.sin(r * 60);
    let c = [0.78 - ring * 0.08, 0.62 - ring * 0.08, 0.4 - ring * 0.06];
    if (r > 0.93) c = [0.3, 0.23, 0.17];
    else if (r > 0.86) c = [0.6, 0.45, 0.3];
    o[0] = c[0]; o[1] = c[1]; o[2] = c[2]; o[3] = 1;
  });
  const t = dataTex(p, 1);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

export function brickTexture(size = 256, seed = 9, base = [0.62, 0.3, 0.2]) {
  const rng = new RNG(seed);
  const H = new NoiseField(size, seed, 32, 3);
  const p = new Pixmap(size, size);
  const rows = 8, cols = 4;
  const bh = size / rows, bw = size / cols;
  p.shade((u, v, o, x, y) => {
    const row = Math.floor(y / bh);
    const off = (row % 2) * bw * 0.5;
    const cx = ((x + off) % bw), cy = y % bh;
    const mortar = cx < 3 || cy < 3;
    if (mortar) { o[0] = 0.62; o[1] = 0.6; o[2] = 0.56; }
    else {
      const id = row * 31 + Math.floor((x + off) / bw);
      const k = 0.85 + ((id * 2654435761) % 1000) / 1000 * 0.3 + H.at(x, y) * 0.12;
      o[0] = base[0] * k; o[1] = base[1] * k; o[2] = base[2] * k;
    }
    o[3] = 1;
  });
  for (let i = 0; i < 400; i++) p.plot(rng.range(0, size), rng.range(0, size), 0.25, 0.15, 0.1, 0.6);
  return dataTex(p, 1);
}

export function corrugatedTexture(size = 256, base = [0.75, 0.76, 0.74]) {
  const H = new NoiseField(size, 33, 8, 3);
  const p = new Pixmap(size, size);
  p.shade((u, v, o, x, y) => {
    const k = 0.78 + 0.22 * Math.sin(u * Math.PI * 2 * 16) + H.at(x, y) * 0.06;
    o[0] = base[0] * k; o[1] = base[1] * k; o[2] = base[2] * k; o[3] = 1;
  });
  return dataTex(p, 1);
}

export function asphaltTexture(size = 256, seed = 15) {
  const rng = new RNG(seed);
  const F = new NoiseField(size, seed, 5, 4);
  const p = new Pixmap(size, size);
  p.shade((u, v, o, x, y) => {
    const k = 0.2 + F.at(x, y) * 0.03 + (rng.next() - 0.5) * 0.06;
    o[0] = k; o[1] = k; o[2] = k * 1.03; o[3] = 1;
  });
  for (let i = 0; i < 3000; i++) {
    const k = rng.range(0.3, 0.5);
    p.plot(rng.range(0, size), rng.range(0, size), k, k, k, 0.7);
  }
  return dataTex(p, 1);
}

export function plywoodTexture(size = 256, seed = 21) {
  return woodTexture(size, seed, [0.72, 0.6, 0.42]);
}

// Leaves on transparent background for tree foliage cards.
export function leafTexture(size = 256, seed = 31, colors = [[0.22, 0.36, 0.12], [0.3, 0.45, 0.16], [0.18, 0.3, 0.1]], needle = false) {
  const rng = new RNG(seed);
  const p = new Pixmap(size, size);
  p.fill(0.2, 0.3, 0.12, 0);
  const n = needle ? 2200 : 900;
  for (let i = 0; i < n; i++) {
    const x = rng.range(size * 0.08, size * 0.92), y = rng.range(size * 0.08, size * 0.92);
    const dx = (x - size / 2) / (size / 2), dy = (y - size / 2) / (size / 2);
    if (dx * dx + dy * dy > 0.95) continue;
    const col = jitter3(rng, rng.pick(colors), 0.35);
    if (needle) {
      const a = rng.range(0, 6.3), len = rng.range(6, 14);
      for (let t = 0; t < len; t++) {
        const xi = x + Math.cos(a) * t, yi = y + Math.sin(a) * t;
        const i0 = ((yi | 0) * size + (xi | 0)) * 4;
        if (xi < 0 || yi < 0 || xi >= size || yi >= size) continue;
        p.data[i0] = col[0]; p.data[i0 + 1] = col[1]; p.data[i0 + 2] = col[2]; p.data[i0 + 3] = 1;
      }
    } else {
      const r = rng.range(5, 10), a = rng.range(0, 6.3);
      const ca = Math.cos(a), sa = Math.sin(a);
      for (let oy = -r; oy <= r; oy++)
        for (let ox = -r; ox <= r; ox++) {
          const lx = (ox * ca + oy * sa) / r, ly = (-ox * sa + oy * ca) / (r * 0.5);
          if (lx * lx + ly * ly > 1) continue;
          const xi = (x + ox) | 0, yi = (y + oy) | 0;
          if (xi < 0 || yi < 0 || xi >= size || yi >= size) continue;
          const i0 = (yi * size + xi) * 4;
          const sh = 0.75 + 0.35 * (lx * 0.5 + 0.5) - Math.abs(ly) * 0.1;
          p.data[i0] = col[0] * sh; p.data[i0 + 1] = col[1] * sh; p.data[i0 + 2] = col[2] * sh; p.data[i0 + 3] = 1;
        }
    }
  }
  const t = dataTex(p, 1);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// Building facade with windows (for city backdrop).
export function facadeTexture(size = 256, seed = 41, wall = [0.6, 0.58, 0.55], glass = [0.25, 0.32, 0.4], cols = 6, rows = 8) {
  const rng = new RNG(seed);
  const H = new NoiseField(size, seed, 8, 3);
  const p = new Pixmap(size, size);
  const cw = size / cols, rh = size / rows;
  p.shade((u, v, o, x, y) => {
    const cx = x % cw, cy = y % rh;
    const win = cx > cw * 0.18 && cx < cw * 0.82 && cy > rh * 0.22 && cy < rh * 0.8;
    const k = 1 + H.at(x, y) * 0.08;
    if (win) {
      const id = Math.floor(x / cw) * 17 + Math.floor(y / rh) * 131;
      const lit = ((id * 2654435761) >>> 0) % 7 === 0;
      const refl = 0.75 + 0.5 * (1 - cy / rh);
      o[0] = lit ? 0.95 : glass[0] * refl; o[1] = lit ? 0.85 : glass[1] * refl; o[2] = lit ? 0.6 : glass[2] * refl;
      if (Math.abs(cx - cw * 0.5) < 1.2) { o[0] = o[1] = o[2] = 0.3; }
    } else {
      o[0] = wall[0] * k; o[1] = wall[1] * k; o[2] = wall[2] * k;
      if (cy > rh * 0.8 && cy < rh * 0.86 && cx > cw * 0.14 && cx < cw * 0.86) { o[0] *= 0.7; o[1] *= 0.7; o[2] *= 0.7; }
    }
    o[3] = 1;
  });
  return dataTex(p, 1);
}

// Canvas text decal (brand names, plates)
export function textTexture(text, opts = {}) {
  const w = opts.w || 512, h = opts.h || 128;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  if (opts.bg) { ctx.fillStyle = opts.bg; ctx.fillRect(0, 0, w, h); }
  ctx.fillStyle = opts.color || '#111';
  ctx.font = `${opts.weight || 900} ${opts.size || 84}px ${opts.font || 'Arial Black, Arial, sans-serif'}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (opts.italic) ctx.setTransform(1, 0, -0.18, 1, h * 0.09, 0);
  ctx.fillText(text, w / 2, h / 2 + (opts.dy || 0));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function soilClumpTexture(size = 128, seed = 66) {
  return groundTexture2D('dirt', { dirt: [0.4, 0.3, 0.2] }, size, seed);
}

// Loose soil in a bucket, a lorry body or tumbling about: the dirt pattern in grey, coloured by
// the site's palette colour (given in sRGB like the palette, as vertex or instance colours, and
// turned linear in the shader so it comes out the same shade as the ground it was dug from).
export function soilMaterial(size = 128, seed = 66, vertexColors = true) {
  const map = groundTexture2D('dirt', { dirt: [1, 1, 1], dirtDark: [0.74, 0.74, 0.74] }, size, seed);
  const m = new THREE.MeshLambertMaterial({ map, vertexColors });
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `
      #if defined( USE_COLOR )
        diffuseColor.rgb *= pow( max( vColor.rgb, vec3( 0.0 ) ), vec3( 2.2 ) ) * 1.3;
      #endif`);
  };
  m.customProgramCacheKey = () => 'soil-srgb';
  return m;
}
