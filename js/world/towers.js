// City buildings: brick and render flats, offices in bands of glass, and curtain-wall towers. Each stands on
// a storey of shops, in whole bays and storeys of 3.2 m, with a parapet and plant on the roof; the ones
// facing the site also get balconies, fins and awnings. Windows light up at night (setCityNight).
import * as THREE from 'three';
import { NoiseField, Pixmap } from '../gfx/pixmap.js';
import { dataTex } from '../gfx/textures.js';
import { clamp, lerp } from '../core/util.js';

const BAY = 3.2, ST = 3.2, N = 8; // the facade textures are N bays by N storeys
const uNight = { value: 0 };
export function setCityNight(n) { uNight.value = n; }

const hash = (a, b, c) => { let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const mix3 = (a, b, f) => [lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)];

// 0: windows in a wall, 1: bands of glass, 2: all glass. Alpha marks the windows lit at night.
function facadeTex(style, size) {
  const c = size / N, H = new NoiseField(size, 41 + style * 7, 5, 4, 0.55), p = new Pixmap(size, size), px = 1 / c;
  p.shade((u, v, o, x, y) => {
    const ci = (x / c) | 0, ri = (y / c) | 0, fx = (x % c) / c, fy = (y % c) / c, k = 1 + H.at(x, y) * 0.09;
    const cell = style === 0 ? ci : ci * 2 + (fx >= 0.5 ? 1 : 0), r = hash(cell, ri, style + 1), r2 = hash(cell, ri, style + 11), r3 = hash(cell, ri, style + 23);
    let q = [0.86 * k, 0.85 * k, 0.83 * k], lit = 0;
    // a pane: dark rooms, sky in the upper part, a blind drawn in some
    const pane = (t) => {
      let g = mix3([0.12, 0.16, 0.2], [0.44, 0.55, 0.66], clamp(0.08 + t * 0.42 + (r - 0.5) * 0.3 + H.at(x + 40, y * 1.7) * 0.35, 0, 1));
      if (r2 < 0.38 && t > 1 - r3 * 0.95) { const s = 0.9 + 0.1 * Math.sin(y * 2.2); g = [0.7 * s, 0.67 * s, 0.6 * s]; }
      if (hash(cell, ri, style + 37) < 0.34) lit = 0.45 + 0.55 * r3;
      return g;
    };
    if (style === 0) {
      if (fy < 0.035) q = q.map((e) => e * 0.8); // the floor slab
      const x0 = 0.24, x1 = 0.76, y0 = 0.27, y1 = 0.81;
      if (fx > x0 - 0.03 && fx < x1 + 0.03 && fy > y0 - 0.045 && fy <= y0) q = [0.93, 0.92, 0.89]; // sill
      else if (fx > x0 && fx < x1 && fy > y0 && fy < y1) {
        const e = Math.min(fx - x0, x1 - fx, fy - y0, y1 - fy), fr = Math.max(0.026, px * 1.2);
        if (y1 - fy < 0.05) q = [0.2, 0.19, 0.18]; // the reveal's shadow
        else if (e < fr || Math.abs(fx - 0.5) < fr * 0.55 || Math.abs(fy - 0.62) < fr * 0.45) q = [0.88, 0.88, 0.86];
        else q = pane((fy - y0) / (y1 - y0));
      } else if (fy < y0 && fx > x0 && fx < x1) q = q.map((e) => e * (0.95 - 0.04 * r)); // weathering under the sill
    } else if (style === 1) {
      const y0 = 0.33, y1 = 0.9;
      if (fy > y0 && fy < y1) {
        const m = Math.min(fx % 0.25, 0.25 - (fx % 0.25));
        if (y1 - fy < 0.05) q = [0.16, 0.16, 0.17]; else if (m < Math.max(0.012, px * 0.7) || fy - y0 < 0.03) q = [0.62, 0.64, 0.65]; else q = pane((fy - y0) / (y1 - y0));
      } else if (Math.min(fx % 0.5, 0.5 - (fx % 0.5)) < px * 0.7) q = q.map((e) => e * 0.72);
    } else {
      const m = Math.min(fx % 0.5, 0.5 - (fx % 0.5));
      if (m < Math.max(0.014, px * 0.7) || fy < Math.max(0.02, px)) q = [0.36, 0.39, 0.41];
      else if (fy < 0.24) { const s = 0.92 + 0.12 * r; q = [0.36 * s, 0.44 * s, 0.5 * s]; } // panel over the floor edge
      else { q = pane((fy - 0.24) / 0.76); if (!lit) q = mix3(q, [0.6, 0.7, 0.8], 0.24); }
    }
    o[0] = q[0]; o[1] = q[1]; o[2] = q[2]; o[3] = 1 - lit;
  });
  const t = dataTex(p, 1);
  t.anisotropy = 8;
  return t;
}

// the three facade materials (made only for a map that has towers)
export function facadeMaterials(quality) {
  const out = {};
  for (let s = 0; s < 3; s++) {
    const m = new THREE.MeshLambertMaterial({ map: facadeTex(s, quality === 'low' ? 256 : 512), vertexColors: true });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uNight = uNight;
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vec3( 1.0, 0.7, 0.36 ) * ( 1.0 - sampledDiffuseColor.a ) * uNight * 0.85;');
    };
    m.customProgramCacheKey = () => 'facade';
    out['facade' + s] = m;
  }
  return out;
}

// four walls in whole bays and storeys, y0 up; u0, v0 shift the pattern so that no two buildings match
function walls(w, h, d, y0, u0, v0) {
  const P = [], M = [], U = [], vb = v0 + Math.round(h / ST) / N;
  const side = (xa, za, xb, zb, nx, nz) => {
    const L = Math.hypot(xb - xa, zb - za), ub = u0 + Math.max(1, Math.round(L / BAY)) / N;
    const V4 = [[xa, y0, za, u0, v0], [xb, y0, zb, ub, v0], [xb, y0 + h, zb, ub, vb], [xa, y0 + h, za, u0, vb]];
    for (const i of [0, 1, 2, 0, 2, 3]) { const q = V4[i]; P.push(q[0], q[1], q[2]); M.push(nx, 0, nz); U.push(q[3], q[4]); }
  };
  const a = w / 2, b = d / 2;
  side(-a, b, a, b, 0, 1); side(a, b, a, -b, 1, 0); side(a, -b, -a, -b, 0, -1); side(-a, -b, -a, b, -1, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(M, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  return g;
}

const WALL = [0xa06a58, 0xc9a67e, 0xe4ddcf, 0xb9b4aa, 0x8a5a4a, 0xd2bd98, 0xcfd3d2, 0x9d8f80];
const GLASS = [0xb9d2de, 0xa9cfc6, 0xd8c8ac, 0x9fb7cf, 0xc4ccd2];
const SHOP = [0x27455f, 0x6d2a2a, 0x2f5540, 0x3a3a3f, 0x8a6a22, 0x5b3a5e];

// A building on (w x d), about h high, its street front towards +z of T. near: facing the site, with the
// detail that shows from there. Everything varies with its size, so the caller's random numbers stay as they were.
export function cityBuilding(B, T, w, d, h, near, mul, M4) {
  const id = Math.round(w * 97 + d * 41 + h * 13), r = (n) => hash(id, n, 5), pick = (a, n) => a[Math.floor(r(n) * a.length)];
  const style = h > 46 ? (r(1) < 0.65 ? 2 : 1) : r(1) < 0.62 ? 0 : r(1) < 0.86 ? 1 : 2, key = 'facade' + style;
  const col = style === 2 ? pick(GLASS, 2) : style === 1 ? pick([0xd6d3cc, 0xbdb8ae, 0xe2ddd2, 0xa9acac], 2) : pick(WALL, 2);
  const box = (k, bw, bh, bd, x, y, z, c, o = {}) => B.add(k, new THREE.BoxGeometry(bw, bh, bd), c, mul(T, M4(x, y, z)), { dirt: 0, noise: 0.02, ...o });
  const n = Math.max(3, Math.round(h / ST)), base = ST * 1.25, u0 = Math.floor(r(3) * N) / N, v0 = Math.floor(r(4) * N) / N;
  // a tall one steps in towards the top
  const step = n > 12 && r(5) < 0.6 ? Math.round(n * (0.6 + r(6) * 0.2)) : 0, h1 = (step || n) * ST, k2 = 0.72 + r(7) * 0.1;
  B.add(key, walls(w, h1, d, base, u0, v0), col, T, { uv: 'keep', dirt: 0, noise: 0.01 });
  let top = base + h1, tw = w, td = d;
  const trim = style === 2 ? 0x59626a : style === 1 ? 0xc9c5bc : 0xd9d3c6;
  if (step) {
    box('metal', w + 0.3, 0.7, d + 0.3, 0, top + 0.2, 0, trim);
    tw = Math.round((w * k2) / BAY) * BAY; td = Math.round((d * k2) / BAY) * BAY;
    B.add(key, walls(tw, (n - step) * ST, td, top, u0 + 0.25, v0 + 0.5), col, T, { uv: 'keep', dirt: 0, noise: 0.01 });
    top += (n - step) * ST;
  }
  // roof: slab, parapet, plant room, air handlers, a mast on the tall ones
  box('metal', tw, 0.3, td, 0, top - 0.05, 0, 0x77797a);
  for (const s of [-1, 1]) { box('metal', tw + 0.36, 1.1, 0.3, 0, top + 0.45, s * (td / 2 + 0.02), trim); box('metal', 0.3, 1.1, td + 0.36, s * (tw / 2 + 0.02), top + 0.45, 0, trim); }
  const pw = tw * (0.28 + r(8) * 0.18), px = (r(9) - 0.5) * tw * 0.35, pz = (r(10) - 0.5) * td * 0.35;
  box('metal', pw, 3, td * 0.34, px, top + 1.5, pz, 0x9a9b98);
  for (let i = 0; i < 2 + r(11) * 3; i++) box('metal', 1.6, 1.2, 1.2, (r(12 + i) - 0.5) * tw * 0.75, top + 0.7, (r(17 + i) - 0.5) * td * 0.7, 0xb4b7b6);
  if (n > 15 && r(23) < 0.6) B.add('metal', new THREE.CylinderGeometry(0.06, 0.16, 11, 6), 0xc9c9c6, mul(T, M4(px, top + 8, pz)), { uv: false, dirt: 0 });
  // the shops at street level: glass between piers, a band over them
  box('glass', w - 0.3, base - 0.5, d - 0.3, 0, (base - 0.5) / 2, 0, 0x26343d, { uv: false });
  box('metal', w + 0.12, 0.62, d + 0.12, 0, base - 0.29, 0, trim);
  const nb = Math.max(1, Math.round(w / BAY)), bw = w / nb, md = Math.max(1, Math.round(d / BAY)), bd = d / md;
  if (near) {
    const pier = style === 0 ? col : 0x8d9092;
    for (let i = 0; i <= nb; i++) for (const s of [-1, 1]) box(style === 0 ? 'brick' : 'metal', 0.55, base - 0.5, 0.5, clamp(-w / 2 + i * bw, -w / 2 + 0.26, w / 2 - 0.26), (base - 0.5) / 2, s * (d / 2 - 0.2), pier);
    for (let i = 1; i < md; i++) for (const s of [-1, 1]) box(style === 0 ? 'brick' : 'metal', 0.5, base - 0.5, 0.55, s * (w / 2 - 0.2), (base - 0.5) / 2, -d / 2 + i * bd, pier);
    // signs, and an awning here and there
    for (let i = 0; i < nb; i += 2) {
      const x = -w / 2 + (i + 1) * bw, c = SHOP[Math.floor(hash(id, i, 9) * SHOP.length)];
      if (x + bw > w / 2 + 0.1) break;
      box('plastic', bw * 1.7, 0.5, 0.08, x, base - 0.78, d / 2 + 0.1, c, { uv: false });
      if (hash(id, i, 13) < 0.5) B.add('plastic', new THREE.BoxGeometry(bw * 1.6, 0.05, 1.3), c, mul(T, M4(x, base - 1.35, d / 2 + 0.66, 0, 0.32, 0)), { uv: false, dirt: 0 });
    }
    if (style === 0) {
      // balconies in one or two stacks up the front
      const stacks = nb > 4 ? [1, nb - 2] : [Math.floor(nb / 2)];
      for (const i of stacks) for (let f = 1; f < (step || n); f++) {
        const x = -w / 2 + (i + 0.5) * bw, y = base + f * ST;
        box('metal', bw * 0.92, 0.16, 1.25, x, y + 0.06, d / 2 + 0.62, 0xc9c5bc);
        box('metal', bw * 0.92, 0.06, 0.05, x, y + 1.12, d / 2 + 1.22, 0x33373a);
        box('glass', bw * 0.9, 0.86, 0.03, x, y + 0.62, d / 2 + 1.22, 0x5d7480, { uv: false });
      }
    } else {
      // fins up a glass front, or piers between the bands
      for (let i = 0; i <= nb; i += style === 2 ? 1 : 2) for (const s of [-1, 1]) box('metal', style === 2 ? 0.1 : 0.42, h1, style === 2 ? 0.34 : 0.3, clamp(-w / 2 + i * bw, -w / 2 + 0.1, w / 2 - 0.1), base + h1 / 2, s * (d / 2 + 0.1), style === 2 ? 0x8c979e : trim);
    }
  }
  B.solid(T, 0, (base + h1) / 2, 0, w, base + h1, d);
}
