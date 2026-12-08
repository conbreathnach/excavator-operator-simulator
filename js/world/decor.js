// Ground decor: small stones, grass tufts, meadow flowers, reeds, ferns and twigs scattered around the
// camera. Placement is deterministic per 3.2 m cell, so a stone is always in the same spot; a cell is
// re-evaluated when its ground changes, and nothing grows on dug, dumped, paved or driven-over ground.
// Everything is instanced, casts no shadow and shrinks away with distance in the vertex shader, and
// whatever sits under the tracks or the bucket is pressed flat.
import * as THREE from 'three';
import { mergeVertices } from '../lib/BufferGeometryUtils.js';
import { RNG, Noise, hashString } from '../core/rng.js';
import { Pixmap, NoiseField } from '../gfx/pixmap.js';
import { dataTex } from '../gfx/textures.js';
import { clamp, lerp, smoothstep } from '../core/util.js';
import { LOOSE_GRAVEL, LOOSE_RUBBLE } from './terrain.js';

const CELL = 16; // grid vertices per decor cell side (3.2 m)
const TAU = Math.PI * 2;
const STONE_TEX_MEAN = 0.8;
const STONE_FADE_K = 520; // a stone of radius r fades out at r * K metres
const NK = 8; // kinds: 0-3 stone shapes, then grass, flower, fern, twig
const K_GRASS = 4, K_FLOWER = 5, K_FERN = 6, K_TWIG = 7;
const SQUASH = [[1, 0.68, 0.86], [1, 0.46, 0.8], [1, 0.62, 0.8], [1, 0.58, 0.64]];

// ground classes
const G_NAT = 0, G_GRAVEL = 1, G_RUBBLE = 2, G_ROCK = 3, G_SLAB = 4, G_DUG = 5;

const CFG = {
  countryside: {
    stones: 0.75, angular: 0.25, sizes: [0.03, 0.22],
    stoneCols: [[[0.56, 0.54, 0.51], 3], [[0.47, 0.46, 0.44], 2], [[0.67, 0.64, 0.58], 1.5], [[0.37, 0.36, 0.38], 0.5], [[0.62, 0.52, 0.4], 1]],
    grass: 1.9, grassH: [0.13, 0.32], grassW: [0.2, 0.4],
    grassCols: [[0.26, 0.4, 0.1], [0.33, 0.47, 0.13], [0.4, 0.5, 0.16]], dry: [0.58, 0.54, 0.3], dryness: 0.08,
    flowers: 0.2, reeds: 3.2, reedCols: [[0.36, 0.45, 0.17], [0.48, 0.5, 0.25]],
  },
  city: {
    stones: 0.65, angular: 0.85, sizes: [0.035, 0.22], bricks: 0.12, rubble: 1.2,
    stoneCols: [[[0.62, 0.61, 0.58], 3], [[0.52, 0.51, 0.48], 2], [[0.42, 0.41, 0.4], 1], [[0.7, 0.68, 0.64], 1]],
    grass: 0.07, grassH: [0.1, 0.26], grassW: [0.16, 0.32], grassCols: [[0.33, 0.43, 0.15], [0.45, 0.48, 0.22]], dry: [0.58, 0.54, 0.32], dryness: 0.4,
  },
  quarry: {
    stones: 1.9, angular: 0.92, sizes: [0.035, 0.32], rubble: 2.6,
    stoneCols: [[[0.56, 0.54, 0.52], 4], [[0.47, 0.46, 0.45], 2], [[0.7, 0.6, 0.55], 1], [[0.64, 0.62, 0.6], 2]],
    grass: 0.04, grassH: [0.1, 0.22], grassW: [0.16, 0.3], grassCols: [[0.42, 0.45, 0.22]], dry: [0.6, 0.56, 0.36], dryness: 0.7,
  },
  forest: {
    stones: 0.5, angular: 0.35, sizes: [0.03, 0.24], moss: true,
    stoneCols: [[[0.53, 0.53, 0.51], 3], [[0.45, 0.45, 0.44], 2], [[0.61, 0.6, 0.57], 1]],
    grass: 0.8, grassH: [0.14, 0.36], grassW: [0.2, 0.38], grassCols: [[0.22, 0.34, 0.09], [0.3, 0.41, 0.12]], dry: [0.5, 0.46, 0.26], dryness: 0.15,
    ferns: 0.07, twigs: 0.45, reeds: 2.4, reedCols: [[0.3, 0.4, 0.14], [0.42, 0.45, 0.2]],
  },
  desert: {
    stones: 0.35, angular: 0.6, sizes: [0.03, 0.18], rubble: 0.8,
    stoneCols: [[[0.74, 0.52, 0.34], 3], [[0.66, 0.42, 0.28], 2], [[0.8, 0.62, 0.43], 2], [[0.5, 0.36, 0.27], 0.5]],
    grass: 0.07, grassH: [0.16, 0.4], grassW: [0.26, 0.5], grassCols: [[0.62, 0.55, 0.34], [0.56, 0.5, 0.31]], dry: [0.7, 0.62, 0.42], dryness: 1,
  },
  winter: {
    stones: 0.55, angular: 0.5, sizes: [0.035, 0.24], snowCap: true, sink: 0.45,
    stoneCols: [[[0.51, 0.52, 0.53], 3], [[0.43, 0.44, 0.45], 2], [[0.6, 0.59, 0.57], 1]],
    grass: 0.4, grassH: [0.08, 0.22], grassW: [0.14, 0.28], grassCols: [[0.62, 0.56, 0.38], [0.54, 0.49, 0.33]], dry: [0.66, 0.6, 0.42], dryness: 1,
    reeds: 2, reedCols: [[0.6, 0.53, 0.34], [0.52, 0.45, 0.3]],
  },
  ireland: {
    stones: 0.6, angular: 0.4, sizes: [0.03, 0.22], moss: true,
    stoneCols: [[[0.62, 0.62, 0.6], 3], [[0.54, 0.54, 0.52], 2], [[0.7, 0.69, 0.66], 1.5], [[0.44, 0.44, 0.43], 0.6]],
    grass: 2.3, grassH: [0.14, 0.38], grassW: [0.2, 0.42],
    grassCols: [[0.19, 0.38, 0.07], [0.26, 0.46, 0.1], [0.33, 0.52, 0.13]], dry: [0.5, 0.5, 0.28], dryness: 0.04,
    flowers: 0.28, reeds: 3.8, reedCols: [[0.3, 0.42, 0.14], [0.4, 0.46, 0.2]],
  },
  sweden: {
    stones: 0.95, angular: 0.45, sizes: [0.03, 0.28], moss: true,
    stoneCols: [[[0.6, 0.55, 0.52], 3], [[0.5, 0.48, 0.47], 2], [[0.72, 0.6, 0.56], 1.5], [[0.4, 0.4, 0.41], 1]],
    grass: 1.5, grassH: [0.12, 0.34], grassW: [0.2, 0.4], grassCols: [[0.24, 0.37, 0.1], [0.32, 0.44, 0.14], [0.42, 0.48, 0.2]], dry: [0.6, 0.56, 0.32], dryness: 0.12,
    flowers: 0.32, ferns: 0.04, reeds: 2.8, reedCols: [[0.36, 0.45, 0.17], [0.46, 0.5, 0.24]],
  },
  demolition: {
    stones: 0.45, angular: 0.9, sizes: [0.03, 0.18], bricks: 0.06,
    stoneCols: [[[0.64, 0.63, 0.6], 3], [[0.55, 0.54, 0.51], 2], [[0.7, 0.68, 0.64], 1], [[0.47, 0.46, 0.45], 1]],
    grass: 0.05, grassH: [0.12, 0.3], grassW: [0.2, 0.36], grassCols: [[0.3, 0.4, 0.14], [0.38, 0.45, 0.18]], dry: [0.6, 0.56, 0.34], dryness: 0.4,
  },
  mine: {
    stones: 1.5, angular: 0.92, sizes: [0.035, 0.32], rubble: 2.3,
    stoneCols: [[[0.5, 0.27, 0.17], 3], [[0.36, 0.31, 0.31], 2], [[0.62, 0.35, 0.2], 2], [[0.3, 0.17, 0.11], 1], [[0.72, 0.62, 0.52], 0.4]],
    grass: 0.12, grassH: [0.22, 0.48], grassW: [0.34, 0.6], grassCols: [[0.64, 0.6, 0.32], [0.56, 0.54, 0.3], [0.48, 0.5, 0.28]], dry: [0.72, 0.62, 0.36], dryness: 0.8,
  },
  coast: {
    stones: 0.25, angular: 0.08, sizes: [0.03, 0.16], shingle: 2.6,
    stoneCols: [[[0.55, 0.54, 0.52], 3], [[0.7, 0.69, 0.66], 2], [[0.42, 0.4, 0.38], 2], [[0.6, 0.52, 0.44], 1], [[0.37, 0.37, 0.38], 0.6]],
    grass: 1.5, dunes: [0.9, 2.4], grassH: [0.35, 0.72], grassW: [0.26, 0.46], grassCols: [[0.62, 0.66, 0.44], [0.54, 0.6, 0.38], [0.7, 0.68, 0.5]], dry: [0.74, 0.7, 0.52], dryness: 0.3, bright: 1.25,
  },
};
const BRICK = [[0.6, 0.32, 0.22], [0.55, 0.27, 0.19], [0.66, 0.4, 0.3], [0.5, 0.3, 0.24]];

// ------------------------------------------------------------------ textures
// neutral speckled stone, linear, mean ~STONE_TEX_MEAN so instance colours give the real tint
function stoneTexture(size = 128, seed = 3) {
  const F = new NoiseField(size, seed, 6, 4, 0.55);
  const G = new NoiseField(size, seed + 1, 40, 2, 0.5);
  const rng = new RNG(seed);
  const p = new Pixmap(size, size);
  p.shade((u, v, o, x, y) => {
    const k = STONE_TEX_MEAN + F.at(x, y) * 0.16 + G.at(x, y) * 0.08;
    o[0] = k; o[1] = k; o[2] = k * 0.99; o[3] = 1;
  });
  for (let i = 0; i < size * size * 0.06; i++) {
    const x = rng.int(0, size - 1), y = rng.int(0, size - 1);
    const dark = rng.next() < 0.6;
    const k = dark ? rng.range(0.42, 0.62) : rng.range(0.92, 1);
    p.set(x, y, k, k, k * (dark ? 1.02 : 0.98), 1);
    if (rng.next() < 0.3) p.set(x + 1, y, k, k, k, 1);
  }
  return dataTex(p, 1, false);
}

// grass tuft: blades fanning out of a common base; neutral (tinted per instance) or in colour with flowers
function bladeTexture(seed, { size = 128, blades = 44, flowers = false } = {}) {
  const rng = new RNG(seed);
  const p = new Pixmap(size, size);
  if (flowers) p.fill(0.3, 0.4, 0.15, 0); else p.fill(0.62, 0.62, 0.6, 0); // bleed colour for mips
  const greens = [[0.2, 0.33, 0.09], [0.27, 0.41, 0.12], [0.35, 0.47, 0.15], [0.46, 0.5, 0.22]];
  const put = (x, y, r, g, b) => {
    if (x < 0 || x > size - 1 || y < 0 || y > size - 1) return;
    p.set(x, y, r, g, b, 1);
  };
  const blade = (bx, tipX, tipY, w0, col) => {
    const bend = rng.range(-0.25, 0.25) * size * 0.2;
    const cxp = (bx + tipX) / 2 + bend, cyp = tipY * rng.range(0.45, 0.65);
    const steps = Math.ceil(tipY * 1.5);
    for (let s = 0; s <= steps; s++) {
      const f = s / steps, g = 1 - f;
      const x = g * g * bx + 2 * g * f * cxp + f * f * tipX;
      const y = 2 * g * f * cyp + f * f * tipY;
      const w = Math.max(0.55, w0 * (1 - f * 0.85));
      const c = col(f);
      for (let ox = -Math.ceil(w); ox <= Math.ceil(w); ox++) if (Math.abs(ox) <= w) put(Math.round(x + ox), Math.round(y), c[0], c[1], c[2]);
    }
  };
  const sc = size / 128;
  for (let b = 0; b < blades; b++) {
    const off = rng.range(-1, 1);
    const bx = size * (0.5 + off * 0.15);
    const tipY = size * rng.range(0.42, 0.98);
    const tipX = clamp(bx + (off * 0.8 + rng.range(-0.55, 0.55)) * size * rng.range(0.12, 0.36), 2, size - 3);
    const k = rng.range(0.8, 1.08), warm = rng.range(-0.05, 0.12);
    const gc = rng.pick(greens);
    blade(bx, tipX, tipY, rng.range(1.5, 2.7) * sc, (f) => {
      const L = (0.34 + 0.66 * smoothstep(0, 0.8, f)) * k;
      if (flowers) return [gc[0] * L * 1.3, gc[1] * L * 1.3, gc[2] * L * 1.3];
      return [L * (1 + warm), L, L * (1 - warm * 0.6)];
    });
  }
  if (flowers) {
    const kinds = [
      { petals: [0.95, 0.95, 0.92], eye: [0.95, 0.75, 0.15], r: 3.2 }, // daisy
      { petals: [0.98, 0.85, 0.1], eye: [0.85, 0.65, 0.05], r: 2.6 }, // buttercup
      { petals: [0.88, 0.7, 0.85], eye: [0.75, 0.5, 0.7], r: 3.0 }, // clover
      { petals: [0.98, 0.78, 0.08], eye: [0.95, 0.6, 0.05], r: 3.6 }, // dandelion
    ];
    for (let f = 0; f < 9; f++) {
      const kd = kinds[f % kinds.length];
      const bx = size * rng.range(0.4, 0.6);
      const tipY = size * rng.range(0.5, 0.92);
      const tipX = clamp(bx + rng.range(-0.3, 0.3) * size, 6, size - 7);
      blade(bx, tipX, tipY, 1.1 * sc, (t) => [0.22 * (0.6 + 0.4 * t), 0.38 * (0.6 + 0.4 * t), 0.12]);
      const r = kd.r * sc;
      for (let oy = -Math.ceil(r); oy <= Math.ceil(r); oy++)
        for (let ox = -Math.ceil(r); ox <= Math.ceil(r); ox++) {
          const d = Math.hypot(ox, oy * 1.25);
          if (d > r) continue;
          const c = d < r * 0.38 ? kd.eye : kd.petals;
          const sh = 0.85 + 0.15 * (oy / r);
          put(Math.round(tipX + ox), Math.round(tipY + oy), c[0] * sh, c[1] * sh, c[2] * sh);
        }
    }
  }
  const tex = dataTex(p, 1, flowers);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// fern frond: u across the frond, v from the base (0) to the tip (1)
function frondTexture(w = 64, h = 256, seed = 17) {
  const rng = new RNG(seed);
  const p = new Pixmap(w, h);
  p.fill(0.22, 0.36, 0.1, 0);
  const put = (x, y, c) => { if (x >= 0 && x < w && y >= 0 && y < h) p.set(x, y, c[0], c[1], c[2], 1); };
  const cx = w / 2;
  // pinnae pairs
  for (let y = h * 0.1; y < h * 0.98; y += rng.range(5.5, 7.5)) {
    const t = y / h;
    const len = (w / 2 - 2) * Math.sin(Math.PI * Math.min(1, t * 1.05)) ** 0.7 * (t > 0.85 ? (1 - t) / 0.15 * 0.6 + 0.4 : 1);
    for (const side of [-1, 1]) {
      const k = rng.range(0.85, 1.12);
      const col = [0.2 * k, 0.37 * k, 0.1 * k];
      for (let s = 0; s <= len; s += 0.5) {
        const f = s / Math.max(len, 1);
        const px = cx + side * s, py = y + s * 0.55; // angled towards the tip
        const lw = Math.max(0.6, 2.4 * (1 - f) + 0.6 * Math.abs(Math.sin(f * 9)));
        const c = [col[0] * (0.85 + f * 0.35), col[1] * (0.85 + f * 0.3), col[2]];
        for (let o = -Math.ceil(lw); o <= Math.ceil(lw); o++) if (Math.abs(o) <= lw) put(Math.round(px), Math.round(py + o), c);
      }
    }
  }
  // rachis
  for (let y = 0; y < h * 0.99; y++) { put(cx, y, [0.24, 0.3, 0.1]); if (y < h * 0.6) put(cx - 1, y, [0.22, 0.28, 0.1]); }
  const tex = dataTex(p, 1, true);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// ------------------------------------------------------------------ geometry
// detail 1 for close stones, 0 for distant ones; the same seed gives the same silhouette
function stoneGeometry(type, detail, seed) {
  const rng = new RNG(seed), nz = new Noise(seed);
  let g;
  if (type === 3) {
    const s = detail ? 2 : 1;
    g = new THREE.BoxGeometry(2, 1.15, 1.3, s, s, s);
  } else g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const sq = SQUASH[type];
  const rough = [0.1, 0.08, 0.15, 0.05][type];
  const planes = [];
  const cuts = type === 2 ? 6 : type === 3 ? 2 : 0;
  for (let i = 0; i < cuts; i++) {
    const n = new THREE.Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize();
    planes.push([n, type === 3 ? rng.range(0.75, 0.95) : rng.range(0.55, 0.8)]);
  }
  const pos = g.attributes.position, p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    if (type === 3) p.set(p.x / 2, p.y / 1.15 * 0.58 / sq[1], p.z / 1.3 * 0.65 / sq[2]);
    const r = 1 + nz.noise3(p.x * 1.7, p.y * 1.7, p.z * 1.7) * rough + nz.noise3(p.x * 4.3 + 7, p.y * 4.3, p.z * 4.3) * rough * 0.35;
    p.multiplyScalar(r);
    for (const [n, d] of planes) { const e = p.dot(n) - d; if (e > 0) p.addScaledVector(n, -e); }
    pos.setXYZ(i, p.x * sq[0], p.y * sq[1], p.z * sq[2]);
  }
  if (type >= 2) g = g.toNonIndexed(); // crisp facets on broken stone
  g.computeVertexNormals();
  const n = g.attributes.position.count, P = g.attributes.position;
  const uv = new Float32Array(n * 2), col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    uv[i * 2] = x * 0.5 + z * 0.33 + 0.5;
    uv[i * 2 + 1] = y * 0.5 + z * 0.21 + 0.5;
    const ao = 0.5 + 0.5 * smoothstep(-0.75 * sq[1], 0.35 * sq[1], y);
    col[i * 3] = ao; col[i * 3 + 1] = ao; col[i * 3 + 2] = ao;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// crossed cards, widening towards the top, two rows so the wind can bend them; normals point up
function tuftGeometry(planes = 3, fan = 0.35) {
  const pos = [], uv = [], idx = [];
  for (let p = 0; p < planes; p++) {
    const a = (p / planes) * Math.PI + 0.3;
    const dx = Math.cos(a), dz = Math.sin(a);
    const base = pos.length / 3;
    for (let r = 0; r <= 2; r++) {
      const v = r / 2, w = 0.5 + fan * v * v;
      pos.push(-dx * w, v, -dz * w, dx * w, v, dz * w);
      uv.push(0, v, 1, v);
    }
    for (let r = 0; r < 2; r++) { const i = base + r * 2; idx.push(i, i + 1, i + 3, i, i + 3, i + 2); }
  }
  return cardGeometry(pos, uv, idx);
}

// fern rosette: arching fronds radiating from the crown, unit radius
function fernGeometry(fronds = 7, seed = 5) {
  const rng = new RNG(seed);
  const pos = [], uv = [], idx = [];
  for (let f = 0; f < fronds; f++) {
    const a = (f / fronds) * TAU + rng.range(-0.25, 0.25);
    const L = rng.range(0.75, 1);
    const dx = Math.cos(a), dz = Math.sin(a), sx = -dz, sz = dx;
    const base = pos.length / 3;
    let r = 0, y = 0, th = rng.range(0.95, 1.2);
    const segs = 4;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const w = L * 0.24 * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.95)) + 0.01;
      pos.push(dx * r - sx * w, y, dz * r - sz * w, dx * r + sx * w, y, dz * r + sz * w);
      uv.push(0, t, 1, t);
      const step = L / segs;
      r += Math.cos(th) * step; y += Math.sin(th) * step;
      th -= 0.42;
    }
    for (let s = 0; s < segs; s++) { const i = base + s * 2; idx.push(i, i + 1, i + 3, i, i + 3, i + 2); }
  }
  return cardGeometry(pos, uv, idx);
}

function cardGeometry(pos, uv, idx) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const nor = new Float32Array(pos.length);
  for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

// a fallen stick along X (length 1, radius 1 - scaled per instance), slightly bent, tapered ends
function twigGeometry() {
  const g = new THREE.CylinderGeometry(1, 1, 1, 5, 4, false);
  g.rotateZ(Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const taper = 1 - 0.45 * Math.abs(x * 2) ** 2;
    p.setXYZ(i, x, p.getY(i) * taper + Math.sin(x * 4.5) * 0.9, p.getZ(i) * taper + Math.sin(x * 7 + 1) * 1.6);
  }
  g.computeVertexNormals();
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) * 3, uv.getX(i) * 0.25);
  return g;
}

// ------------------------------------------------------------------ materials
function decorMaterial(mat, U, { fade, wind = false, noFlip = false, cap = null, alphaBoost = 0 }) {
  const fadeU = { value: new THREE.Vector3(fade[0], fade[1], fade[2]) };
  const capU = cap ? { value: new THREE.Vector4(cap[0], cap[1], cap[2], 0) } : null;
  const capCol = cap ? { value: new THREE.Color().setRGB(cap[3][0], cap[3][1], cap[3][2], THREE.SRGBColorSpace) } : null;
  mat.userData.fade = fadeU;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = U.time;
    sh.uniforms.uWind = U.wind;
    sh.uniforms.uFade = fadeU;
    sh.uniforms.uHideBox = U.hideBox;
    sh.uniforms.uHideExt = U.hideExt;
    sh.uniforms.uHideSph = U.hideSph;
    sh.uniforms.uHead = U.head;
    sh.uniforms.uHeadDir = U.headDir;
    if (cap) { sh.uniforms.uCap = capU; sh.uniforms.uCapCol = capCol; }
    let vs = sh.vertexShader, fs = sh.fragmentShader;
    vs = vs.replace('#include <common>', `#include <common>
      uniform float uTime, uWind;
      uniform vec3 uFade;
      uniform vec4 uHideBox, uHideSph;
      uniform vec2 uHideExt;
      uniform vec4 uHead;
      uniform vec2 uHeadDir;
      varying float vBeam;
      ${cap ? 'uniform vec4 uCap; varying float vCap;' : ''}`);
    vs = vs.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 dIp = instanceMatrix[3].xyz;
        float dFe = clamp(length(instanceMatrix[0].xyz) * uFade.z, uFade.x, uFade.y);
        float dK = smoothstep(dFe, dFe * 0.7, distance(cameraPosition.xz, dIp.xz));
        vec2 dL = dIp.xz - uHideBox.xy;
        vec2 dR = vec2(dL.x * uHideBox.z - dL.y * uHideBox.w, dL.x * uHideBox.w + dL.y * uHideBox.z);
        dK *= 1.0 - step(abs(dR.x), uHideExt.x) * step(abs(dR.y), uHideExt.y);
        dK *= step(uHideSph.w, distance(dIp, uHideSph.xyz));
        transformed *= dK;
        ${cap ? 'vCap = smoothstep(uCap.x, uCap.y, normalize(mat3(instanceMatrix) * objectNormal).y) * uCap.z;' : ''}
        // lit by a tipper's headlights like the ground it stands on
        vBeam = 0.0;
        if (uHead.w > 0.001) {
          vec2 hd = dIp.xz - uHead.xz;
          float along = dot(hd, uHeadDir), across = dot(hd, vec2(-uHeadDir.y, uHeadDir.x));
          if (along > 0.0 && along < 26.0) vBeam = smoothstep(0.0, 3.0, along) * pow(1.0 - along / 26.0, 1.7) * smoothstep(1.0, 0.35, abs(across) / (1.1 + along * 0.3)) * uHead.w;
        }
      #else
        vBeam = 0.0;
      #endif`);
    if (wind) {
      vs = vs.replace('#include <project_vertex>', THREE.ShaderChunk.project_vertex.replace('mvPosition = modelViewMatrix * mvPosition;', `
        #ifdef USE_INSTANCING
          float dPh = uTime * 1.9 + mvPosition.x * 0.31 + mvPosition.z * 0.17;
          float dSw = (sin(dPh) * 0.65 + sin(dPh * 2.7 + 1.3) * 0.35 + 0.35) * uWind * position.y * position.y * length(instanceMatrix[1].xyz) * 0.13;
          mvPosition.x += dSw * 0.8;
          mvPosition.z += dSw * 0.6;
        #endif
        mvPosition = modelViewMatrix * mvPosition;`));
    }
    fs = fs.replace('#include <common>', '#include <common>\nvarying float vBeam;')
      .replace('#include <opaque_fragment>', 'outgoingLight += diffuseColor.rgb * vec3(1.0, 0.94, 0.82) * vBeam * 1.9;\n#include <opaque_fragment>');
    if (cap) {
      fs = fs.replace('#include <common>', '#include <common>\nvarying float vCap;\nuniform vec3 uCapCol;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, uCapCol, vCap);');
    }
    if (noFlip) fs = fs.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''));
    if (alphaBoost) {
      // keep thin blades from dissolving in the smaller mip levels
      fs = fs.replace('#include <alphatest_fragment>', `
        #ifdef USE_MAP
          vec2 dTs = vMapUv * ${alphaBoost.toFixed(1)};
          float dLod = 0.5 * log2(max(dot(dFdx(dTs), dFdx(dTs)), dot(dFdy(dTs), dFdy(dTs))));
          diffuseColor.a *= 1.0 + max(dLod, 0.0) * 0.3;
        #endif
        #include <alphatest_fragment>`);
    }
    sh.vertexShader = vs;
    sh.fragmentShader = fs;
  };
  mat.customProgramCacheKey = () => `decor2${+wind}${+noFlip}${+!!cap}${alphaBoost}`;
  return mat;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _n = new THREE.Vector3(), _e = new THREE.Euler(), _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0), ID = new THREE.Quaternion();

function pickW(list, r) {
  let tot = 0;
  for (const it of list) tot += it[1];
  let a = r * tot;
  for (const it of list) { a -= it[1]; if (a <= 0) return it[0]; }
  return list[list.length - 1][0];
}

export class Decor {
  constructor(scene, terrain, mapDef, seed, opts = {}) {
    const { quality = 'medium', colliders = [] } = opts;
    this.t = terrain;
    this.scene = scene;
    this.map = mapDef;
    this.cfg = CFG[mapDef.id] || CFG.countryside;
    const q = { low: [16, 6, 0.35], medium: [26, 10, 0.8], high: [40, 16, 1.25], ultra: [58, 22, 1.7] }[quality] || [26, 10, 0.8];
    this.R = q[0];
    this.Rn = q[1];
    this.dq = q[2];
    this.seedHash = hashString(`${seed}/${mapDef.id}/decor`);
    this.noise = new Noise(this.seedHash & 0xffffff);
    // footprints of structures standing on the ground (boxes and cylinders from the scenery)
    this.solids = colliders.map((c) => (c.kind === 'box'
      ? { box: true, x: c.x, z: c.z, y0: c.y - c.hy, hx: c.hx, hz: c.hz, c: Math.cos(c.ry || 0), s: Math.sin(c.ry || 0), R: Math.hypot(c.hx, c.hz) }
      : { box: false, x: c.x, z: c.z, y0: c.y, r: c.r, R: c.r }));
    this.cache = new Map();
    this.dirty = terrain.subscribe();
    this.group = new THREE.Group();
    this.group.name = 'decor';
    scene.add(this.group);
    this.U = {
      time: { value: 0 }, wind: { value: 1 },
      hideBox: { value: new THREE.Vector4(0, 0, 1, 0) }, hideExt: { value: new THREE.Vector2(0, 0) },
      hideSph: { value: new THREE.Vector4(0, -1e4, 0, 0) },
      // a tipper's headlight beam (shared with the terrain shader, which the lorry sets)
      head: opts.head || { value: new THREE.Vector4(0, 0, 0, 0) }, headDir: opts.headDir || { value: new THREE.Vector2(0, -1) },
    };
    this.P = { k: 0, ground: 0, h: 0, nx: 0, ny: 1, nz: 0 };
    this._b = [];
    for (let i = 0; i < NK; i++) this._b.push({ s: [], m: [], c: [] });
    this._assets();
    const S = CELL * terrain.cell, rc = Math.ceil(this.R / S) + 1;
    this.offs = [];
    for (let dz = -rc; dz <= rc; dz++) for (let dx = -rc; dx <= rc; dx++) this.offs.push([dx, dz, Math.hypot(dx, dz)]);
    this.offs.sort((a, b) => a[2] - b[2]);
    this.last = null;
    this._acc = 0;
    this._needs = true;
    this.stats = { instances: 0, cells: 0, ms: 0 };
  }

  _assets() {
    const cfg = this.cfg, U = this.U, R = this.R;
    const stoneMap = stoneTexture(128, 3);
    const cap = cfg.snowCap ? [0.38, 0.72, 1, [0.9, 0.92, 0.95]] : null;
    const moss = cfg.moss ? [0.3, 0.75, 0.8, [0.32, 0.4, 0.15]] : null;
    const stoneMats = [0, 1, 2, 3].map((v) => decorMaterial(new THREE.MeshLambertMaterial({ map: stoneMap, vertexColors: true }), U, {
      fade: [2.5, R, STONE_FADE_K], cap: cap || (v < 2 ? moss : null),
    }));
    // outputs: 0-3 near stones, 4-7 far stones, 8 grass, 9 flowers, 10 ferns, 11 twigs
    this.out = [];
    const add = (geo, mat, cap0) => {
      const o = { geo, mat, mesh: null, cap: 0, n: 0, m: new Float32Array(cap0 * 16), c: new Float32Array(cap0 * 3) };
      this.out.push(o);
      return o;
    };
    for (let v = 0; v < 4; v++) add(stoneGeometry(v, 1, 100 + v), stoneMats[v], 256);
    for (let v = 0; v < 4; v++) add(stoneGeometry(v, 0, 100 + v), stoneMats[v], 256);
    const grassTex = bladeTexture(11, { size: 128, blades: 46 });
    add(tuftGeometry(3, 0.35), decorMaterial(new THREE.MeshLambertMaterial({ map: grassTex, alphaTest: 0.5, side: THREE.DoubleSide }), U, { fade: [R * 0.7, R, 1000], wind: true, noFlip: true, alphaBoost: 128 }), 512);
    const flowerTex = cfg.flowers ? bladeTexture(12, { size: 128, blades: 30, flowers: true }) : null;
    add(tuftGeometry(3, 0.25), decorMaterial(new THREE.MeshLambertMaterial({ map: flowerTex, alphaTest: 0.5, side: THREE.DoubleSide }), U, { fade: [R * 0.5, R * 0.8, 1000], wind: true, noFlip: true, alphaBoost: 128 }), 64);
    const fernTex = cfg.ferns ? frondTexture(64, 256, 17) : null;
    add(fernGeometry(7, 5), decorMaterial(new THREE.MeshLambertMaterial({ map: fernTex, alphaTest: 0.5, side: THREE.DoubleSide }), U, { fade: [R * 0.7, R, 1000], wind: true, noFlip: true, alphaBoost: 64 }), 64);
    add(twigGeometry(), decorMaterial(new THREE.MeshLambertMaterial({ map: stoneMap }), U, { fade: [3, R * 0.8, 60] }), 64);
    for (const o of this.out) this._alloc(o, o.m.length / 16);
  }

  _alloc(o, cap) {
    if (o.mesh) { this.group.remove(o.mesh); o.mesh.dispose(); }
    const mesh = new THREE.InstancedMesh(o.geo, o.mat, cap);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.count = 0;
    mesh.matrixAutoUpdate = false;
    mesh.name = 'decor';
    this.group.add(mesh);
    o.mesh = mesh;
    o.cap = cap;
  }

  // hide decor pressed under the undercarriage (box) and the bucket (sphere)
  setHide(x, z, yaw, hx, hz, tip, r) {
    this.U.hideBox.value.set(x, z, Math.cos(yaw), Math.sin(yaw));
    this.U.hideExt.value.set(hx, hz);
    if (tip) this.U.hideSph.value.set(tip.x, tip.y, tip.z, r);
  }

  // classify the ground at grid vertex k
  _ground(k) {
    const t = this.t;
    if (t.crust[k] > 0.004) return G_SLAB;
    const lo = t.loose[k];
    if (lo > 0.02) {
      const lt = t.ltype[k];
      return lt === LOOSE_GRAVEL ? G_GRAVEL : lt === LOOSE_RUBBLE ? G_RUBBLE : G_DUG;
    }
    if (t.dist[k] > 64) return G_DUG;
    if (t.h[k] < t.rock[k] + 0.02) return G_ROCK;
    if (Math.abs(t.h[k] - t.h0[k]) > 0.05) return G_DUG;
    return G_NAT;
  }

  _probe(x, z) {
    const t = this.t, N = t.N, W = N + 1, H = t.h;
    const i = Math.round(t.gx(x)), j = Math.round(t.gz(z));
    if (i < 1 || j < 1 || i >= N || j >= N) return false;
    const k = j * W + i, P = this.P;
    P.k = k;
    P.ground = this._ground(k);
    P.h = t.heightAt(x, z);
    const c2 = 2 * t.cell;
    const hx = (H[k + 1] - H[k - 1]) / c2, hz = (H[k + W] - H[k - W]) / c2;
    const l = 1 / Math.sqrt(hx * hx + hz * hz + 1);
    P.nx = -hx * l; P.ny = l; P.nz = -hz * l;
    return true;
  }

  _emit(kind, size, x, y, z, q, sx, sy, sz, col, br) {
    const B = this._b[kind];
    _m.compose(_p.set(x, y, z), q, _s.set(sx, sy, sz));
    B.s.push(size);
    const e = _m.elements;
    for (let i = 0; i < 16; i++) B.m.push(e[i]);
    B.c.push(col.r * br, col.g * br, col.b * br);
  }

  // generate the decor of one cell from its seed and the current ground
  _gen(ci, cj) {
    const t = this.t, cfg = this.cfg, P = this.P, nz = this.noise, dq = this.dq;
    const S = CELL * t.cell, x0 = t.wx(ci * CELL), z0 = t.wz(cj * CELL), A = S * S;
    const rng = new RNG((this.seedHash ^ Math.imul(ci + 7, 73856093) ^ Math.imul(cj + 13, 19349663)) >>> 0);
    const wl = t.waterLevel, wet = wl > -50;
    for (const b of this._b) { b.s.length = 0; b.m.length = 0; b.c.length = 0; }
    const blk = this.solids.filter((b) => Math.abs(b.x - x0 - S / 2) < b.R + S && Math.abs(b.z - z0 - S / 2) < b.R + S);
    const blocked = (x, z) => {
      for (const b of blk) {
        if (b.y0 > P.h + 0.3) continue; // overhead structure
        const dx = x - b.x, dz = z - b.z;
        if (b.box) { if (Math.abs(dx * b.c - dz * b.s) < b.hx + 0.05 && Math.abs(dx * b.s + dz * b.c) < b.hz + 0.05) return true; }
        else if (dx * dx + dz * dz < (b.r + 0.05) ** 2) return true;
      }
      return false;
    };

    // ---- stones
    const sMax = cfg.stones * 1.6 + (cfg.rubble || 0) + (cfg.shingle || 0) + (cfg.bricks || 0);
    let n = Math.floor(sMax * A * dq + rng.next());
    const sink = cfg.sink ?? 0.32;
    for (let i = 0; i < n; i++) {
      const x = x0 + rng.next() * S, z = z0 + rng.next() * S, u = rng.next() * sMax;
      const r1 = rng.next(), r2 = rng.next(), r3 = rng.next(), r4 = rng.next(), r5 = rng.next(), r6 = rng.next(), r7 = rng.next(), r8 = rng.next(), r9 = rng.next();
      if (!this._probe(x, z) || P.ny < 0.55) continue;
      const g = P.ground;
      let dens = 0, rubble = false, brick = false;
      if (g === G_NAT) dens = cfg.stones * (0.3 + 1.3 * smoothstep(-0.5, 0.7, nz.noise2(x * 0.11, z * 0.11)));
      else if (g === G_GRAVEL) dens = cfg.stones * 0.45;
      else if (g === G_RUBBLE) { dens = cfg.stones * 0.5 + (cfg.rubble || 0); rubble = true; }
      else if (g === G_ROCK) dens = cfg.stones * 0.7;
      else if (g === G_SLAB) dens = cfg.stones * 0.1;
      if (cfg.shingle && wet && g !== G_DUG) { const e = Math.abs(P.h - wl); if (e < 0.8) dens += cfg.shingle * (1 - e / 0.8) * (0.4 + 0.6 * smoothstep(-0.6, 0.4, nz.noise2(x * 0.3, z * 0.3 + 9))); }
      if (cfg.bricks && (g === G_GRAVEL || g === G_RUBBLE || g === G_SLAB)) { if (u >= dens && u < dens + cfg.bricks) brick = true; dens += cfg.bricks; }
      if (u >= dens || blocked(x, z)) continue;
      let lo = cfg.sizes[0], hi = cfg.sizes[1];
      if (rubble) { lo *= 2; hi *= 1.45; }
      let size = lo * Math.pow(hi / lo, Math.pow(r1, 1.6));
      let v = r2 < cfg.angular ? (r3 < 0.62 ? 2 : 3) : (r3 < 0.55 ? 0 : 1);
      let col;
      if (brick) { v = 3; size = 0.09 + r1 * 0.13; col = BRICK[(r4 * BRICK.length) | 0]; }
      else col = pickW(cfg.stoneCols, r4);
      _c.setRGB(col[0], col[1], col[2], THREE.SRGBColorSpace);
      const rad = size / 2;
      const sx = rad * (0.85 + 0.3 * r7), sy = rad * (0.8 + 0.4 * r8), sz = rad * (0.85 + 0.3 * r9);
      const off = SQUASH[v][1] * sy * (1 - 2 * (sink + r6 * 0.15));
      _q.setFromUnitVectors(UP, _n.set(P.nx, P.ny, P.nz));
      _q2.setFromEuler(_e.set((r5 - 0.5) * 0.5, r6 * TAU, (r8 - 0.5) * 0.4));
      _q.multiply(_q2);
      this._emit(v, rad * 1.0, x + P.nx * off, P.h + P.ny * off, z + P.nz * off, _q, sx, sy, sz, _c, (0.82 + r5 * 0.34) / STONE_TEX_MEAN);
    }

    // ---- grass, reeds, dune grass
    const gMax = (cfg.grass || 0) * 1.35 + (cfg.reeds || 0);
    n = gMax > 0 ? Math.floor(gMax * A * dq + rng.next()) : 0;
    for (let i = 0; i < n; i++) {
      const x = x0 + rng.next() * S, z = z0 + rng.next() * S, u = rng.next() * gMax;
      const r1 = rng.next(), r2 = rng.next(), r3 = rng.next(), r4 = rng.next(), r5 = rng.next();
      if (!this._probe(x, z) || P.ground !== G_NAT || P.ny < 0.68) continue;
      const above = wet ? P.h - wl : 99;
      let dens = 0, reed = false;
      if (above > 0.06) {
        dens = (cfg.grass || 0) * (0.2 + 1.15 * smoothstep(-0.55, 0.5, nz.noise2(x * 0.13 + 31, z * 0.13)));
        if (cfg.dunes) dens *= smoothstep(cfg.dunes[0], cfg.dunes[1], above);
      }
      if (cfg.reeds && wet && above > -0.4 && above < 0.3) {
        const rd = cfg.reeds * smoothstep(-0.4, -0.18, above) * smoothstep(0.3, 0.08, above) * (0.25 + 0.75 * smoothstep(-0.4, 0.35, nz.noise2(x * 0.21, z * 0.21 + 50)));
        if (u >= dens && u < dens + rd) reed = true;
        dens += rd;
      }
      if (u >= dens || blocked(x, z)) continue;
      let w, h, col;
      if (reed) {
        w = lerp(0.3, 0.5, r1); h = lerp(0.75, 1.5, r2);
        col = cfg.reedCols[(r3 * cfg.reedCols.length) | 0];
      } else {
        w = lerp(cfg.grassW[0], cfg.grassW[1], r1);
        h = lerp(cfg.grassH[0], cfg.grassH[1], r2 * r2 * 0.6 + r1 * 0.4);
        col = cfg.grassCols[(r3 * cfg.grassCols.length) | 0];
        const dry = clamp(cfg.dryness + nz.noise2(x * 0.05 + 70, z * 0.05) * 0.25, 0, 1) * r4;
        col = [lerp(col[0], cfg.dry[0], dry), lerp(col[1], cfg.dry[1], dry), lerp(col[2], cfg.dry[2], dry)];
      }
      _c.setRGB(col[0], col[1], col[2], THREE.SRGBColorSpace);
      _q.setFromUnitVectors(UP, _n.set(P.nx, P.ny, P.nz));
      _q.slerp(ID, 0.65);
      _q2.setFromEuler(_e.set((r4 - 0.5) * 0.25, r5 * TAU, (r1 - 0.5) * 0.25));
      _q.multiply(_q2);
      this._emit(K_GRASS, w, x, P.h - 0.03, z, _q, w, h, w, _c, (reed ? 0.75 + r5 * 0.2 : 0.6 + r5 * 0.28) * (cfg.bright || 1));
    }

    // ---- meadow flowers
    if (cfg.flowers) {
      n = Math.floor(cfg.flowers * 1.3 * A * dq + rng.next());
      for (let i = 0; i < n; i++) {
        const x = x0 + rng.next() * S, z = z0 + rng.next() * S, u = rng.next() * cfg.flowers * 1.3;
        const r1 = rng.next(), r2 = rng.next(), r3 = rng.next();
        if (!this._probe(x, z) || P.ground !== G_NAT || P.ny < 0.75 || (wet && P.h < wl + 0.15)) continue;
        const dens = cfg.flowers * 1.3 * smoothstep(0.05, 0.6, nz.noise2(x * 0.09 - 40, z * 0.09 + 12));
        if (u >= dens || blocked(x, z)) continue;
        const w = lerp(0.2, 0.34, r1), h = lerp(0.18, 0.34, r2);
        _q.setFromEuler(_e.set(0, r3 * TAU, 0));
        _c.setRGB(1, 1, 1);
        this._emit(K_FLOWER, w, x, P.h - 0.02, z, _q, w, h, w, _c, 0.9 + r1 * 0.15);
      }
    }

    // ---- ferns
    if (cfg.ferns) {
      n = Math.floor(cfg.ferns * 2 * A * dq + rng.next());
      for (let i = 0; i < n; i++) {
        const x = x0 + rng.next() * S, z = z0 + rng.next() * S, u = rng.next() * cfg.ferns * 2;
        const r1 = rng.next(), r2 = rng.next(), r3 = rng.next();
        if (!this._probe(x, z) || P.ground !== G_NAT || P.ny < 0.75 || (wet && P.h < wl + 0.3)) continue;
        const dens = cfg.ferns * 2 * smoothstep(0.0, 0.55, nz.noise2(x * 0.07 + 90, z * 0.07 - 30));
        if (u >= dens || blocked(x, z)) continue;
        const s = lerp(0.35, 0.8, r1);
        _q.setFromUnitVectors(UP, _n.set(P.nx, P.ny, P.nz));
        _q.slerp(ID, 0.5);
        _q2.setFromEuler(_e.set(0, r2 * TAU, 0));
        _q.multiply(_q2);
        _c.setRGB(1, 1, 1);
        this._emit(K_FERN, s, x, P.h - 0.02, z, _q, s, s * lerp(0.8, 1.1, r3), s, _c, 0.82 + r3 * 0.3);
      }
    }

    // ---- twigs
    if (cfg.twigs) {
      n = Math.floor(cfg.twigs * A * dq + rng.next());
      for (let i = 0; i < n; i++) {
        const x = x0 + rng.next() * S, z = z0 + rng.next() * S;
        const r1 = rng.next(), r2 = rng.next(), r3 = rng.next();
        if (!this._probe(x, z) || P.ground !== G_NAT || (wet && P.h < wl)) continue;
        if (blocked(x, z)) continue;
        const len = lerp(0.15, 0.65, r1 * r1), rad = lerp(0.006, 0.02, r2) * (0.6 + len);
        _q.setFromUnitVectors(UP, _n.set(P.nx, P.ny, P.nz));
        _q2.setFromEuler(_e.set(0, r3 * TAU, 0));
        _q.multiply(_q2);
        _c.setRGB(lerp(0.3, 0.45, r2), lerp(0.24, 0.36, r2), lerp(0.17, 0.26, r2), THREE.SRGBColorSpace);
        this._emit(K_TWIG, len, x, P.h + rad * 0.4, z, _q, len, rad, rad, _c, 1 / STONE_TEX_MEAN);
      }
    }

    // pack, stones sorted big to small so distant cells can take a prefix
    const cell = new Array(NK).fill(null);
    for (let k = 0; k < NK; k++) {
      const B = this._b[k], cnt = B.s.length;
      if (!cnt) continue;
      const order = [...Array(cnt).keys()];
      if (k < 4) order.sort((a, b) => B.s[b] - B.s[a]);
      const L = { n: cnt, s: new Float32Array(cnt), m: new Float32Array(cnt * 16), c: new Float32Array(cnt * 3) };
      order.forEach((o, i) => {
        L.s[i] = B.s[o];
        for (let e = 0; e < 16; e++) L.m[i * 16 + e] = B.m[o * 16 + e];
        L.c[i * 3] = B.c[o * 3]; L.c[i * 3 + 1] = B.c[o * 3 + 1]; L.c[i * 3 + 2] = B.c[o * 3 + 2];
      });
      cell[k] = L;
    }
    return cell;
  }

  _cell(ci, cj) {
    const key = cj * 4096 + ci;
    let c = this.cache.get(key);
    if (!c) { c = this._gen(ci, cj); this.cache.set(key, c); }
    return c;
  }

  _push(o, L, n) {
    if (n <= 0) return;
    const need = o.n + n;
    if (need * 16 > o.m.length) {
      const m = new Float32Array(Math.ceil(need * 1.5) * 16); m.set(o.m.subarray(0, o.n * 16)); o.m = m;
      const c = new Float32Array(Math.ceil(need * 1.5) * 3); c.set(o.c.subarray(0, o.n * 3)); o.c = c;
    }
    o.m.set(L.m.subarray(0, n * 16), o.n * 16);
    o.c.set(L.c.subarray(0, n * 3), o.n * 3);
    o.n = need;
  }

  _rebuild(cx, cz) {
    const t0 = performance.now();
    const t = this.t, M = t.N / CELL, S = CELL * t.cell;
    const cci = Math.floor(t.gx(cx) / CELL), ccj = Math.floor(t.gz(cz) / CELL);
    for (const o of this.out) o.n = 0;
    let cells = 0;
    const kindR = [0, 0, 0, 0, this.R, this.R * 0.8, this.R, this.R * 0.8];
    for (const off of this.offs) {
      const ci = cci + off[0], cj = ccj + off[1];
      if (ci < 0 || cj < 0 || ci >= M || cj >= M) continue;
      const x0 = t.wx(ci * CELL), z0 = t.wz(cj * CELL);
      const dx = Math.max(x0 - cx, 0, cx - x0 - S), dz = Math.max(z0 - cz, 0, cz - z0 - S);
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d > this.R) continue;
      const cell = this._cell(ci, cj);
      cells++;
      const near = d < this.Rn;
      for (let v = 0; v < 4; v++) {
        const L = cell[v];
        if (!L) continue;
        let n = L.n;
        if (!near) while (n > 0 && L.s[n - 1] * STONE_FADE_K < d) n--;
        this._push(this.out[near ? v : 4 + v], L, n);
      }
      for (let k = 4; k < NK; k++) if (cell[k] && d < kindR[k]) this._push(this.out[k + 4], cell[k], cell[k].n);
    }
    let total = 0;
    for (const o of this.out) {
      if (o.n > o.cap) this._alloc(o, Math.ceil(o.n * 1.3));
      const mesh = o.mesh;
      mesh.count = o.n;
      mesh.visible = o.n > 0;
      if (!o.n) continue;
      mesh.instanceMatrix.array.set(o.m.subarray(0, o.n * 16));
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, o.n * 16);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.array.set(o.c.subarray(0, o.n * 3));
      mesh.instanceColor.clearUpdateRanges();
      mesh.instanceColor.addUpdateRange(0, o.n * 3);
      mesh.instanceColor.needsUpdate = true;
      total += o.n;
    }
    // forget cells well outside the ring
    if (this.cache.size > cells * 1.6 + 64) {
      for (const key of this.cache.keys()) {
        const ci = key % 4096, cj = (key / 4096) | 0;
        if (Math.abs(ci - cci) * S > this.R + 3 * S || Math.abs(cj - ccj) * S > this.R + 3 * S) this.cache.delete(key);
      }
    }
    this.stats.instances = total;
    this.stats.cells = cells;
    this.stats.ms = performance.now() - t0;
  }

  // more footprints to keep clear (things placed after the decor was set up, e.g. props at rest)
  addSolids(list) {
    for (const b of list) this.solids.push(b);
    this.cache.clear();
    this._needs = true;
    this._acc = 1;
  }

  update(dt, cam) {
    this.U.time.value += dt;
    if (this.dirty.size) {
      const t = this.t, n = t.chunksPerSide, per = t.chunk / CELL;
      for (const key of this.dirty) {
        const ci0 = (key % n) * per, cj0 = ((key / n) | 0) * per;
        for (let b = 0; b < per; b++) for (let a = 0; a < per; a++) this.cache.delete((cj0 + b) * 4096 + ci0 + a);
      }
      this.dirty.clear();
      this._needs = true;
    }
    this._acc += dt;
    const moved = !this.last || Math.hypot(cam.x - this.last.x, cam.z - this.last.z) > 1.5;
    if (moved || (this._needs && this._acc > 0.25)) {
      this._rebuild(cam.x, cam.z);
      this._acc = 0;
      this._needs = false;
      this.last = { x: cam.x, z: cam.z };
    }
  }

  dispose() {
    this.t.unsubscribe(this.dirty);
    for (const o of this.out) {
      o.mesh.dispose();
      o.geo.dispose();
      if (o.mat.map) o.mat.map.dispose();
      o.mat.dispose();
    }
    this.scene.remove(this.group);
  }
}
