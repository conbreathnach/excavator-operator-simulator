// Tree species: the shapes the instanced forest draws (unit height: an instance is scaled by
// (0.9 H, H, 0.9 H)) and the numbers the felling simulation needs to cut, drop and saw them the
// same shape. Every stem tapers linearly from radius r[0] at the ground to r[1] at `top` (both in
// unit height, before the 0.9 scale), which is what felling.js draws for a cut length of stem.
import * as THREE from 'three';
import { merge } from '../gfx/geom.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;

export const SPECIES = {
  // the two the first forests were made of keep their keys (saves refer to them)
  conifer: { name: 'Norway spruce', top: 0.75, crown: [0.12, 1.06], r: [0.02, 0.006], bark: 0x6a5240, log: 0x8a7a68, H: [10, 20], fol: 'needle', branches: false, cone: [0.18, 1.02, 0.09], seed: 1.7 },
  broad: { name: 'Oak', top: 0.56, crown: [0.48, 0.98], r: [0.0308, 0.01848], bark: 0x6a5848, log: 0x857e74, H: [8, 14], fol: 'leaf', branches: true, ball: [0.73, 0.11], seed: 4.2 },
  birch: { name: 'Silver birch', top: 0.82, crown: [0.3, 1.0], r: [0.017, 0.006], bark: 0xe2ded6, log: 0xd2ccc0, H: [9, 16], fol: 'leafBirch', branches: true, ball: [0.66, 0.12], seed: 2.3 },
  pine: { name: 'Scots pine', top: 0.86, crown: [0.55, 1.03], r: [0.022, 0.008], bark: 0x8a5a3c, log: 0x9a6a4a, H: [12, 22], fol: 'needle', branches: true, ball: [0.82, 0.12], seed: 3.1 },
  euc: { name: 'Ghost gum', top: 0.5, crown: [0.42, 1.0], r: [0.026, 0.017], bark: 0xe6e0d2, log: 0xd8cfbf, H: [8, 15], fol: 'leafEuc', branches: true, ball: [0.72, 0.15], seed: 5.3 },
};
// order matters: saves store the index
export const SPECIES_KEYS = ['conifer', 'broad', 'birch', 'pine', 'euc'];
export const speciesOf = (kind) => SPECIES[kind] || SPECIES.broad;

const hash = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };

// A stem as rings round a centre line: pts [Vector3] (unit height), radius r(y), colour col(y, a, ring, j)
function stemGeometry(pts, rOf, col, radial = 8) {
  const pos = [], cols = [], uv = [], idx = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const c = pts[i], r = rOf(c.y);
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * TAU, w = 1 + 0.05 * Math.sin(a * 3 + i * 0.7) + 0.025 * Math.sin(a * 7 + i * 2.1);
      pos.push(c.x + Math.cos(a) * r * w, c.y, c.z + Math.sin(a) * r * w);
      const k = col(c.y, a, i, j % radial);
      cols.push(k[0], k[1], k[2]);
      uv.push((j / radial) * 3, c.y * 9);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < radial; j++) {
    const a = i * (radial + 1) + j, b = a + radial + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g.toNonIndexed();
}

// a branch: a thin tube along a few points, tapering from r0 to r1
function branchGeometry(pts, r0, r1, color, radial = 5) {
  const curve = new THREE.CatmullRomCurve3(pts);
  const segs = Math.max(2, pts.length * 2);
  const P = curve.getPoints(segs);
  const per = radial + 1;
  // rings square to the branch, tapering along it
  const pos2 = [], cols = [], uv = [], idx = [];
  for (let i = 0; i < P.length; i++) {
    const f = i / (P.length - 1), r = r0 + (r1 - r0) * f, c = P[i];
    const tan = curve.getTangent(Math.min(0.999, f)).normalize();
    const side = Math.abs(tan.y) > 0.9 ? V(1, 0, 0) : V(0, 1, 0);
    const nx = V().crossVectors(tan, side).normalize(), ny = V().crossVectors(tan, nx).normalize();
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * TAU;
      pos2.push(c.x + (nx.x * Math.cos(a) + ny.x * Math.sin(a)) * r, c.y + (nx.y * Math.cos(a) + ny.y * Math.sin(a)) * r, c.z + (nx.z * Math.cos(a) + ny.z * Math.sin(a)) * r);
      cols.push(color[0], color[1], color[2]);
      uv.push((j / radial) * 2, f * 3);
    }
  }
  for (let i = 0; i < P.length - 1; i++) for (let j = 0; j < radial; j++) {
    const a = i * per + j, b = a + per;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos2, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(idx);
  out.computeVertexNormals();
  return out.toNonIndexed();
}

// leaf cards round an ellipsoid (centre C, radii rx, ry), normals pointing out from it for soft light
function leafCloud(rng, C, rx, ry, n, size, opts = {}) {
  const cards = [];
  const droop = opts.droop || 0;
  for (let i = 0; i < n; i++) {
    const u = rng.range(opts.uMin ?? -1, 1), th = rng.range(0, TAU), rr = Math.cbrt(rng.range(0.18, 1));
    const sx = Math.sqrt(1 - u * u);
    const p = V(sx * Math.cos(th) * rx * rr, u * ry * rr, sx * Math.sin(th) * rx * rr).add(C);
    const s = rng.range(size[0], size[1]);
    const g = new THREE.PlaneGeometry(s, s * (opts.tall || 1));
    if (droop) { g.rotateY(rng.range(0, TAU)); g.rotateX(rng.range(-0.35, 0.35)); }
    else { g.rotateX(rng.range(-1.2, 1.2)); g.rotateY(rng.range(0, TAU)); g.rotateZ(rng.range(-0.6, 0.6)); }
    g.translate(p.x, p.y - droop * s * 0.4, p.z);
    const gp = g.attributes.position, gn = g.attributes.normal;
    const col = new Float32Array(gp.count * 3);
    for (let k = 0; k < gp.count; k++) {
      const d = V((gp.getX(k) - C.x) / rx, (gp.getY(k) - C.y + 0.03) / ry, (gp.getZ(k) - C.z) / rx).normalize();
      gn.setXYZ(k, d.x, d.y, d.z);
      const sh = 0.72 + 0.32 * (d.y * 0.5 + 0.5) + Math.min(0, rr - 0.6) * 0.3;
      col[k * 3] = sh; col[k * 3 + 1] = sh; col[k * 3 + 2] = sh;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    cards.push(g);
  }
  return cards;
}

// a pad of needles (pine): a flattened jagged dome, the conifer tiers' uv layout
function needlePad(rng, c, r, h, k) {
  const prof = [[r, -h * 0.25], [r * 0.86, h * 0.15], [r * 0.5, h * 0.7], [0.001, h]];
  const g = new THREE.LatheGeometry(prof.map((p) => new THREE.Vector2(p[0], p[1])), 8);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), rr = Math.hypot(x, z);
    if (rr < 1e-4) continue;
    const a = Math.atan2(z, x);
    const jag = 1 + 0.22 * Math.sin(a * 3 + k * 1.9) + 0.1 * Math.sin(a * 7 + k);
    const sc = 1 + (jag - 1) * (rr / r);
    pos.setX(i, x * sc); pos.setZ(i, z * sc);
    pos.setY(i, pos.getY(i) - (rr / r) * h * 0.3 * (jag - 0.8));
  }
  g.translate(c.x, c.y, c.z);
  g.computeVertexNormals();
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 3, 0.02 + (1 - uv.getY(i)) * 0.96);
  const geo = g.toNonIndexed();
  const n = geo.attributes.position.count, col = new Float32Array(n * 3), P = geo.attributes.position;
  for (let i = 0; i < n; i++) {
    const up = (P.getY(i) - c.y) / h;
    const sh = 0.8 + 0.3 * up + (rng.next() - 0.5) * 0.08;
    col[i * 3] = sh * 0.94; col[i * 3 + 1] = sh; col[i * 3 + 2] = sh * 1.04;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

function addSnow(fol) {
  const nor = fol.attributes.normal, pos = fol.attributes.position;
  const s = new Float32Array(nor.count);
  for (let i = 0; i < nor.count; i++) {
    const h = Math.sin(pos.getX(i) * 91.7 + pos.getZ(i) * 47.3) * 0.5 + 0.5;
    s[i] = THREE.MathUtils.smoothstep(nor.getY(i), 0.4, 0.85) * (0.45 + 0.45 * h);
  }
  fol.setAttribute('aSnow', new THREE.BufferAttribute(s, 1));
}

const taper = (S) => (y) => S.r[0] + (S.r[1] - S.r[0]) * Math.min(1, Math.max(0, y) / S.top);

// Silver birch: a slim white stem with black lenticels right up into a narrow, airy, weeping crown
export function birchGeometry(rng) {
  const S = SPECIES.birch;
  const lx = rng.range(-0.012, 0.012), lz = rng.range(-0.012, 0.012);
  const pts = [];
  for (let i = 0; i <= 18; i++) { const f = i / 18, y = -0.02 + f * (S.top + 0.02); pts.push(V(lx * f * f, y, lz * f * f)); }
  const stem = stemGeometry(pts, taper(S), (y, a, i, j) => {
    const base = THREE.MathUtils.smoothstep(y, 0.02, 0.14);
    const dash = hash(i, j) > 0.78 && y > 0.06 ? 1 : 0;
    const w = [0.93, 0.91, 0.87], d = [0.33, 0.31, 0.29], b = [0.14, 0.13, 0.13];
    const c = [d[0] + (w[0] - d[0]) * base, d[1] + (w[1] - d[1]) * base, d[2] + (w[2] - d[2]) * base];
    return dash ? b : c;
  }, 8);
  const parts = [stem];
  const n0 = stem.attributes.position.count;
  const nb = 7;
  for (let b = 0; b < nb; b++) {
    const a = (b / nb) * TAU + rng.range(-0.4, 0.4), y0 = rng.range(0.32, 0.72);
    const L = rng.range(0.1, 0.17) * (1.1 - (y0 - 0.32));
    const P = [V(lx * 0.5, y0, lz * 0.5), V(Math.cos(a) * L * 0.5, y0 + L * 0.75, Math.sin(a) * L * 0.5), V(Math.cos(a) * L, y0 + L * 0.9, Math.sin(a) * L), V(Math.cos(a) * L * 1.25, y0 + L * 0.65, Math.sin(a) * L * 1.25)];
    parts.push(branchGeometry(P, 0.0065, 0.002, [0.78, 0.76, 0.72], 4));
  }
  const C = V(lx, 0.64, lz);
  const cards = [
    ...leafCloud(rng, C, 0.16, 0.33, 44, [0.11, 0.17]),
    // the weeping fringe: hanging cards round the lower outside of the crown
    ...leafCloud(rng, V(lx, 0.5, lz), 0.18, 0.12, 14, [0.1, 0.15], { droop: 1, tall: 1.6, uMin: -0.6 }),
    ...leafCloud(rng, V(lx * 1.2, 0.9, lz * 1.2), 0.08, 0.1, 8, [0.08, 0.13]),
  ];
  return { trunk: merge(parts), foliage: merge(cards), trunkVerts: n0 };
}

// Scots pine: a tall clean stem, grey and plated low down and orange higher up, with a flat-topped
// crown of needle pads on short branches
export function pineGeometry(rng, snowy = false) {
  const S = SPECIES.pine;
  const pts = [];
  const sw = rng.range(0, TAU), amp = rng.range(0.004, 0.012);
  for (let i = 0; i <= 16; i++) {
    const f = i / 16, y = -0.02 + f * (S.top + 0.04);
    pts.push(V(Math.sin(f * 5 + sw) * amp * f, y, Math.cos(f * 4 + sw) * amp * f));
  }
  const stem = stemGeometry(pts, taper(S), (y, a, i, j) => {
    const t = THREE.MathUtils.smoothstep(y, 0.34, 0.58), n = (hash(i, j) - 0.5) * 0.08;
    return [0.4 + (0.8 - 0.4) * t + n, 0.33 + (0.47 - 0.33) * t + n, 0.28 + (0.29 - 0.28) * t + n];
  }, 8);
  const parts = [stem];
  const n0 = stem.attributes.position.count;
  const pads = [];
  const top = pts[pts.length - 1];
  const nb = rng.int(7, 9);
  for (let b = 0; b < nb; b++) {
    const f = b / (nb - 1);
    const y0 = 0.58 + f * 0.32 + rng.range(-0.02, 0.02);
    const a = b * 2.4 + rng.range(-0.3, 0.3);
    const L = (0.16 - f * 0.08) * rng.range(0.8, 1.2);
    const up = rng.range(0.1, 0.4);
    const o = V(Math.sin(f * 5 + sw) * amp * f, y0, Math.cos(f * 4 + sw) * amp * f);
    const end = V(o.x + Math.cos(a) * L, y0 + L * up + 0.02, o.z + Math.sin(a) * L);
    parts.push(branchGeometry([o, V((o.x + end.x) / 2, (o.y + end.y) / 2 + 0.015, (o.z + end.z) / 2), end], 0.0055, 0.0025, [0.55, 0.38, 0.27], 4));
    pads.push(needlePad(rng, end, rng.range(0.075, 0.12) * (1.1 - f * 0.3), rng.range(0.05, 0.075), b));
    if (L > 0.11) pads.push(needlePad(rng, V((o.x + end.x * 2) / 3, (o.y + end.y * 2) / 3 - 0.02, (o.z + end.z * 2) / 3), rng.range(0.06, 0.08), 0.045, b + 11));
  }
  pads.push(needlePad(rng, V(top.x, top.y - 0.01, top.z), 0.1, 0.09, 31));
  pads.push(needlePad(rng, V(top.x + 0.03, top.y - 0.06, top.z - 0.02), 0.11, 0.07, 37));
  const fol = merge(pads);
  if (snowy) addSnow(fol);
  return { trunk: merge(parts), foliage: fol, trunkVerts: n0 };
}

// Ghost gum (eucalyptus): a smooth chalk-white stem that forks into a few leaning limbs, with
// open, drooping clumps of grey-green leaves at their ends
export function eucGeometry(rng) {
  const S = SPECIES.euc;
  const lean = V(rng.range(-0.03, 0.03), 0, rng.range(-0.03, 0.03));
  const pts = [];
  for (let i = 0; i <= 10; i++) { const f = i / 10, y = -0.02 + f * (S.top + 0.02); pts.push(V(lean.x * f, y, lean.z * f)); }
  const bark = (y, a, i, j) => {
    const base = THREE.MathUtils.smoothstep(y, 0.03, 0.16), patch = hash(i, j) > 0.85 ? 0.88 : 1;
    const w = [0.94 * patch, 0.91 * patch, 0.85 * patch], d = [0.56, 0.5, 0.45];
    return [d[0] + (w[0] - d[0]) * base, d[1] + (w[1] - d[1]) * base, d[2] + (w[2] - d[2]) * base];
  };
  const stem = stemGeometry(pts, taper(S), bark, 9);
  const parts = [stem];
  const n0 = stem.attributes.position.count;
  const cards = [];
  const fork = pts[pts.length - 1];
  const nl = rng.int(2, 3);
  const a0 = rng.range(0, TAU);
  for (let l = 0; l < nl; l++) {
    const a = a0 + (l / nl) * TAU + rng.range(-0.4, 0.4), out = rng.range(0.14, 0.24), y1 = rng.range(0.74, 0.86);
    const mid = V(fork.x + Math.cos(a) * out * 0.45, (fork.y + y1) / 2, fork.z + Math.sin(a) * out * 0.45);
    const end = V(fork.x + Math.cos(a) * out, y1, fork.z + Math.sin(a) * out);
    parts.push(branchGeometry([V(fork.x, fork.y - 0.04, fork.z), mid, end], 0.014, 0.005, [0.92, 0.89, 0.83], 6));
    // twigs out to the clumps
    for (let s = 0; s < 2; s++) {
      const b = a + rng.range(-0.9, 0.9), L = rng.range(0.06, 0.12);
      const st = s ? end : mid;
      const tip = V(st.x + Math.cos(b) * L, st.y + rng.range(0.02, 0.09), st.z + Math.sin(b) * L);
      parts.push(branchGeometry([st, tip], 0.005, 0.002, [0.85, 0.82, 0.76], 4));
      cards.push(...leafCloud(rng, tip, rng.range(0.08, 0.12), rng.range(0.06, 0.09), 11, [0.09, 0.14], { droop: 1, tall: 1.5 }));
    }
    cards.push(...leafCloud(rng, V(end.x, end.y + 0.04, end.z), 0.11, 0.08, 13, [0.1, 0.15], { droop: 1, tall: 1.4 }));
  }
  return { trunk: merge(parts), foliage: merge(cards), trunkVerts: n0 };
}
