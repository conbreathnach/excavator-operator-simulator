// Loose things on site that the machine can push, scoop, fork, grab with the grapple or the
// thumb, or pick up with the magnet: pallets of bricks, blocks and cement, bulk bags, IBCs, drums,
// cones, water barriers, concrete blocks, pipes and manhole rings, logs, boulders, bales, tyres,
// road plates, steel beams and sleepers. Each type is a detailed mesh merged per material; all
// props on the site are drawn with one BatchedMesh per material, and each has a compound
// collision shape simulated by Rapier (see physics.js).
import * as THREE from 'three';
import * as G from '../gfx/geom.js';
import { Pixmap, NoiseField } from '../gfx/pixmap.js';
import { dataTex, woodTexture, steelTexture, barkTexture, logEndTexture, treadPlate } from '../gfx/textures.js';
import { RNG, Noise } from '../core/rng.js';
import { boulderGeometry, rockTexture, strawTexture } from './scenery.js';

const TAU = Math.PI * 2;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
const _e = new THREE.Euler(), _v = new THREE.Vector3();

// ------------------------------------------------------------------ textures
function concreteTexture(size = 256, seed = 51, base = [0.62, 0.61, 0.58]) {
  const rng = new RNG(seed);
  const F = new NoiseField(size, seed, 5, 4), H = new NoiseField(size, seed + 1, 48, 2);
  const p = new Pixmap(size, size);
  p.shade((u, v, o, x, y) => {
    const k = 1 + F.at(x, y) * 0.12 + H.at(x, y) * 0.07 + (rng.next() - 0.5) * 0.07;
    o[0] = base[0] * k; o[1] = base[1] * k; o[2] = base[2] * k; o[3] = 1;
  });
  for (let i = 0; i < 260; i++) { const k = rng.range(0.75, 1.15); p.blob(rng.range(0, size), rng.range(0, size), rng.range(0.7, 1.7), [base[0] * k, base[1] * k * 0.98, base[2] * k * 0.95], 0.5); }
  for (let i = 0; i < 420; i++) p.blob(rng.range(0, size), rng.range(0, size), rng.range(0.4, 1.2), [0.27, 0.27, 0.26], 0.6);
  return dataTex(p, 1);
}

function brickPackTexture(size = 256, seed = 19, base = [0.62, 0.3, 0.2]) {
  const rng = new RNG(seed);
  const H = new NoiseField(size, seed, 32, 3);
  const p = new Pixmap(size, size);
  const rows = 8, cols = 4, bh = size / rows, bw = size / cols;
  p.shade((u, v, o, x, y) => {
    const row = Math.floor(y / bh), col = Math.floor(x / bw), cx = x % bw, cy = y % bh;
    if (cx < 2 || cy < 2) { o[0] = 0.13; o[1] = 0.1; o[2] = 0.09; }
    else {
      const id = row * 31 + col;
      const k = 0.8 + ((id * 2654435761) % 1000) / 1000 * 0.34 + H.at(x, y) * 0.12;
      const edge = Math.min(cx - 2, bw - 1 - cx, cy - 2, bh - 1 - cy) < 2 ? 0.86 : 1;
      o[0] = base[0] * k * edge; o[1] = base[1] * k * edge; o[2] = base[2] * k * edge;
    }
    o[3] = 1;
  });
  for (let i = 0; i < 500; i++) p.plot(rng.range(0, size), rng.range(0, size), 0.3, 0.18, 0.12, 0.5);
  return dataTex(p, 1);
}

function wovenTexture(size = 64, seed = 61) {
  const rng = new RNG(seed);
  const p = new Pixmap(size, size);
  p.shade((u, v, o, x, y) => {
    const a = (x >> 1) & 1, b = (y >> 1) & 1;
    const k = 0.84 + (a ^ b ? 0.07 : -0.03) + (rng.next() - 0.5) * 0.06;
    o[0] = k; o[1] = k; o[2] = k * 0.98; o[3] = 1;
  });
  return dataTex(p, 1);
}

function makeMaterials(pal) {
  const L = (o) => new THREE.MeshLambertMaterial({ vertexColors: true, ...o });
  return {
    wood: L({ map: woodTexture(128, 14, [0.92, 0.88, 0.82]) }),
    concrete: L({ map: concreteTexture(256, 51) }),
    steel: L({ map: steelTexture(128, 18, [0.92, 0.92, 0.92]) }),
    plate: L({ map: treadPlate(128, 1.7) }),
    plastic: new THREE.MeshPhongMaterial({ vertexColors: true, specular: 0x262626, shininess: 28 }),
    rubber: L({}),
    bark: L({ map: barkTexture(128, 26, [0.66, 0.58, 0.5]) }),
    logend: L({ map: logEndTexture(128, 27) }),
    rock: L({ map: rockTexture(pal, 78) }),
    straw: L({ map: strawTexture(128) }),
    bag: L({ map: wovenTexture(64) }),
    brick: L({ map: brickPackTexture(256, 19) }),
  };
}

// ------------------------------------------------------------------ geometry helpers
function boxUV(g, su = 1, sv = su, grain = null) {
  const pos = g.attributes.position, nor = g.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  const gi = grain === 'x' ? 0 : grain === 'y' ? 1 : grain === 'z' ? 2 : -1;
  const P = [0, 0, 0];
  for (let i = 0; i < pos.count; i++) {
    const ax = Math.abs(nor.getX(i)), ay = Math.abs(nor.getY(i)), az = Math.abs(nor.getZ(i));
    P[0] = pos.getX(i); P[1] = pos.getY(i); P[2] = pos.getZ(i);
    let A, B;
    if (ay >= ax && ay >= az) { A = 0; B = 2; } else if (ax >= az) { A = 2; B = 1; } else { A = 0; B = 1; }
    let u = P[A], v = P[B];
    if (gi === A) { u = P[B]; v = P[A]; }
    uv[i * 2] = u * su; uv[i * 2 + 1] = v * sv;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

// Lathe with crisp corners (points duplicated where the profile turns sharply), uv in metres
// (u around the circumference at radius rUV, v along the profile) and an optional radial wobble.
function lathe2(prof, segs, o = {}) {
  const cosT = Math.cos(((o.sharp ?? 40) * Math.PI) / 180);
  const pts = [prof[0]];
  for (let i = 1; i < prof.length - 1; i++) {
    const a = prof[i - 1], b = prof[i], c = prof[i + 1];
    const d1x = b[0] - a[0], d1y = b[1] - a[1], d2x = c[0] - b[0], d2y = c[1] - b[1];
    const l1 = Math.hypot(d1x, d1y), l2 = Math.hypot(d2x, d2y);
    pts.push(b);
    if (l1 > 1e-9 && l2 > 1e-9 && (d1x * d2x + d1y * d2y) / (l1 * l2) < cosT) pts.push(b);
  }
  pts.push(prof[prof.length - 1]);
  const g = new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(Math.max(p[0], 1e-4), p[1])), segs);
  const np = pts.length, arc = [0];
  for (let j = 1; j < np; j++) arc.push(arc[j - 1] + Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]));
  const uv = g.attributes.uv, rr = o.rUV ?? Math.max(...pts.map((p) => p[0]));
  const su = o.uS ?? 1, sv = o.vS ?? 1;
  for (let i = 0; i <= segs; i++) for (let j = 0; j < np; j++) uv.setXY(i * np + j, (i / segs) * TAU * rr * su, arc[j] * sv);
  if (o.wobble) {
    const pos = g.attributes.position;
    for (let i = 0; i <= segs; i++) {
      const ang = (i % segs) / segs * TAU;
      for (let j = 0; j < np; j++) {
        const k = o.wobble(pts[j][1], ang, pts[j][0]);
        const n = i * np + j;
        pos.setX(n, pos.getX(n) * k);
        pos.setZ(n, pos.getZ(n) * k);
      }
    }
    g.computeVertexNormals();
  }
  if (o.axis === 'x') g.rotateZ(-Math.PI / 2);
  else if (o.axis === 'z') g.rotateX(Math.PI / 2);
  return g;
}

class Parts {
  constructor() { this.m = {}; }
  add(mat, g, color, o = {}) {
    let geo = g.index ? g.toNonIndexed() : g;
    if (!geo.attributes.normal) geo.computeVertexNormals();
    if (o.uv === 'box') boxUV(geo, o.su ?? 1, o.sv ?? o.su ?? 1, o.grain);
    G.paint(geo, color, { noise: o.noise ?? 0.05, dirt: o.dirt ?? 0, dirtY: o.dirtY ?? 0.15, dirtRange: o.dirtRange ?? 0.3, dirtColor: o.dirtColor });
    (this.m[mat] || (this.m[mat] = [])).push(geo);
    return geo;
  }
  build() {
    const out = {};
    for (const k in this.m) out[k] = G.merge(this.m[k]);
    return out;
  }
}

const B = (hx, hy, hz, x = 0, y = 0, z = 0, rot) => ({ type: 'box', half: [hx, hy, hz], pos: [x, y, z], rot });
const tint = (hex, rng, a = 0.1) => { const c = new THREE.Color(hex); const k = 1 + rng.range(-a, a); return c.setRGB(c.r * k, c.g * k * rng.range(0.98, 1.02), c.b * k); };
// hollow cylinder as a ring of boxes around the x axis (pipes) or the y axis (rings)
function staves(n, R, t, len, axis = 'x', x0 = 0) {
  const out = [], c = R * Math.tan(Math.PI / n) + t * 0.2;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    if (axis === 'x') out.push(B(len / 2, t / 2, c, x0, Math.cos(a) * R, Math.sin(a) * R, [a, 0, 0]));
    else out.push(B(c, len / 2, t / 2, Math.sin(a) * R, x0 + len / 2, Math.cos(a) * R, [0, a, 0]));
  }
  return out;
}
const cylX = (r, len, x = 0, y = 0, z = 0) => ({ type: 'cyl', r, hh: len / 2, pos: [x, y, z], rot: [0, 0, Math.PI / 2] });

// local bounding box of a list of collision shapes
function shapesBox(shapes) {
  const bb = new THREE.Box3(), q = new THREE.Quaternion(), pts = [];
  for (const sh of shapes) {
    pts.length = 0;
    if (sh.type === 'hull') { for (let i = 0; i < sh.points.length; i += 3) pts.push(new THREE.Vector3(sh.points[i], sh.points[i + 1], sh.points[i + 2])); }
    else {
      const h = sh.type === 'box' ? sh.half : sh.type === 'ball' ? [sh.r, sh.r, sh.r] : [sh.r, sh.hh, sh.r];
      for (let i = 0; i < 8; i++) pts.push(new THREE.Vector3(i & 1 ? h[0] : -h[0], i & 2 ? h[1] : -h[1], i & 4 ? h[2] : -h[2]));
      if (sh.rot) q.setFromEuler(new THREE.Euler(sh.rot[0], sh.rot[1], sh.rot[2])); else q.identity();
      for (const p of pts) { p.applyQuaternion(q); if (sh.pos) p.add(new THREE.Vector3(sh.pos[0], sh.pos[1], sh.pos[2])); }
    }
    for (const p of pts) bb.expandByPoint(p);
  }
  return bb;
}

// smooth normals for a non-indexed mesh by averaging face normals over coincident positions
function smoothNormals(g) {
  if (g.index) g = g.toNonIndexed();
  const p = g.attributes.position, n = p.count;
  const acc = new Map(), keys = new Array(n);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), fn = new THREE.Vector3();
  for (let i = 0; i < n; i++) keys[i] = `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
  for (let i = 0; i < n; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    fn.subVectors(c, b).cross(a.sub(b));
    for (let k = 0; k < 3; k++) {
      const v = acc.get(keys[i + k]);
      if (v) v.add(fn); else acc.set(keys[i + k], fn.clone());
    }
  }
  const nor = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const v = acc.get(keys[i]).normalize(); nor[i * 3] = v.x; nor[i * 3 + 1] = v.y; nor[i * 3 + 2] = v.z; }
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return g;
}

function meshVolume(g) {
  const p = g.attributes.position, idx = g.index;
  const n = idx ? idx.count : p.count;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let v = 0;
  for (let i = 0; i < n; i += 3) {
    const i0 = idx ? idx.getX(i) : i, i1 = idx ? idx.getX(i + 1) : i + 1, i2 = idx ? idx.getX(i + 2) : i + 2;
    a.fromBufferAttribute(p, i0); b.fromBufferAttribute(p, i1); c.fromBufferAttribute(p, i2);
    v += a.dot(b.cross(c)) / 6;
  }
  return Math.abs(v);
}

// ------------------------------------------------------------------ prop catalogue
// Pallet: 1200 x 1000 four-way block pallet. Bottom boards, 9 blocks, 3 stringer boards, 7 deck boards.
const PX = [-0.525, 0, 0.525], PZ = [-0.425, 0, 0.425], PH = 0.166;
function palletInto(P, rng, col = 0xc6a77c) {
  const bd = (w, h, d, x, y, z, grain, c = col) => P.add('wood', G.xf(new THREE.BoxGeometry(w, h, d), x, y, z), tint(c, rng, 0.1), { uv: 'box', su: 1.4, grain, noise: 0.07 });
  for (const z of PZ) bd(1.2, 0.022, 0.15, 0, 0.011, z, 'x');
  for (const x of PX) for (const z of PZ) bd(0.15, 0.1, 0.15, x, 0.072, z, 'y', 0xb39367);
  for (const x of PX) bd(0.15, 0.022, 1.0, x, 0.133, 0, 'z');
  for (const [z, w] of [[-0.43, 0.14], [-0.285, 0.1], [-0.145, 0.1], [0, 0.14], [0.145, 0.1], [0.285, 0.1], [0.43, 0.14]]) bd(1.2, 0.022, w, 0, 0.155, z, 'x');
}
function palletShapes() {
  const s = [B(0.6, 0.022, 0.5, 0, 0.144, 0)];
  for (const x of PX) for (const z of PZ) s.push(B(0.075, 0.05, 0.075, x, 0.072, z));
  for (const z of PZ) s.push(B(0.6, 0.011, 0.075, 0, 0.011, z));
  return s;
}
// plastic strapping round a load (w x h x d box whose base is at y0)
function straps(P, w, h, d, y0, xs, col = 0x1b1b1b) {
  for (const x of xs) {
    P.add('plastic', G.xf(new THREE.BoxGeometry(0.016, 0.004, d + 0.008), x, y0 + h + 0.002, 0), col, { noise: 0 });
    for (const sz of [-1, 1]) P.add('plastic', G.xf(new THREE.BoxGeometry(0.016, h, 0.004), x, y0 + h / 2, sz * (d / 2 + 0.002)), col, { noise: 0 });
  }
}

function pillow(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d, 4, 1, 3);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) / (w / 2), y = pos.getY(i) / (h / 2), z = pos.getZ(i) / (d / 2);
    const bul = Math.max(0, (1 - x * x * x * x) * (1 - z * z * z * z));
    pos.setXYZ(i, x * (w / 2) * (1 - 0.05 * Math.abs(y)), y * (h / 2) * (0.3 + 0.7 * Math.sqrt(bul)), z * (d / 2) * (1 - 0.06 * Math.abs(y)));
  }
  g.computeVertexNormals();
  return g;
}

const BUILD = {
  pallet(rng) {
    const P = new Parts();
    palletInto(P, rng);
    return { parts: P.build(), shapes: palletShapes(), mass: 25, radius: 0.8, knock: true, label: 'Pallet' };
  },

  bricks(rng) {
    const P = new Parts();
    palletInto(P, rng);
    const W = 1.04, H = 0.72, D = 0.9;
    P.add('brick', G.xf(new THREE.BoxGeometry(W, H, D), 0, PH + H / 2, 0), 0xffffff, { uv: 'box', su: 1 / 0.88, sv: 1 / 0.56, grain: 'y', noise: 0 });
    straps(P, W, H, D, PH, [-0.3, 0.3]);
    // corner boards under the straps
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) P.add('wood', G.xf(new THREE.BoxGeometry(0.05, 0.06, 0.05), sx * (W / 2 - 0.02), PH + H - 0.02, sz * (D / 2 - 0.02)), 0x9b8a6a, { uv: 'box' });
    return { parts: P.build(), shapes: [...palletShapes(), B(W / 2, H / 2, D / 2, 0, PH + H / 2, 0)], mass: 1100, radius: 0.9, label: 'Pallet of bricks' };
  },

  blocks(rng) {
    const P = new Parts();
    palletInto(P, rng);
    const bl = 0.44, bh = 0.215, bt = 0.1, gap = 0.007;
    for (let l = 0; l < 4; l++)
      for (let i = 0; i < 11; i++)
        for (const z of [-(bl + gap) / 2, (bl + gap) / 2]) {
          const x = -0.55 + i * (bt + gap);
          P.add('concrete', G.xf(new THREE.BoxGeometry(bt, bh, bl), x + rng.range(-0.003, 0.003), PH + l * (bh + 0.004) + bh / 2, z + rng.range(-0.004, 0.004)), tint(0xf0ede6, rng, 0.07), { uv: 'box', su: 1.3, noise: 0.03 });
        }
    const H = 4 * (bh + 0.004);
    straps(P, 1.17, H, 0.9, PH, [-0.35, 0.35]);
    return { parts: P.build(), shapes: [...palletShapes(), B(0.585, H / 2, 0.445, 0, PH + H / 2, 0)], mass: 1700, radius: 0.9, label: 'Pallet of blocks' };
  },

  bags(rng, v) {
    const P = new Parts();
    palletInto(P, rng);
    const cols = [[0xb9b1a0, 0x2f63a8], [0xc4bcab, 0xc23b22], [0xa9a397, 0x2f7a3a]][v % 3];
    const bw = 0.58, bd = 0.4, bh = 0.115, layers = 6;
    for (let l = 0; l < layers; l++)
      for (const x of [-0.295, 0.295])
        for (const z of [-0.205, 0.205]) {
          const g = G.xf(pillow(bw, bh, bd), x + rng.range(-0.012, 0.012), PH + bh / 2 + l * bh * 0.94, z + rng.range(-0.012, 0.012), 0, rng.range(-0.03, 0.03), 0);
          P.add('bag', g, tint(cols[0], rng, 0.05), { noise: 0.03 });
          // printed band on the top of the bag
          const band = G.xf(new THREE.PlaneGeometry(bw * 0.5, bd * 0.86), x, PH + l * bh * 0.94 + bh * 0.99, z, -Math.PI / 2, 0, 0);
          if (l === layers - 1) P.add('plastic', band, cols[1], { noise: 0 });
        }
    const H = layers * bh * 0.94 + 0.01;
    return { parts: P.build(), shapes: [...palletShapes(), B(0.59, H / 2, 0.41, 0, PH + H / 2, 0)], mass: 625, radius: 0.85, label: 'Pallet of cement' };
  },

  bulkbag(rng, v) {
    const P = new Parts();
    const S = 0.9, H = 0.86;
    const fill = [0xc9a86b, 0x8e8a82, 0x4a3a2c][v % 3];
    const g = new THREE.BoxGeometry(S, H, S, 6, 5, 6);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const ty = (y + H / 2) / H, ax = Math.abs(x) / (S / 2), az = Math.abs(z) / (S / 2);
      const bul = 0.075 * Math.sin(Math.PI * Math.min(1, 0.15 + ty * 0.95));
      x *= 1 + bul * (1 - az * az); z *= 1 + bul * (1 - ax * ax);
      if (ty > 0.99) y += 0.05 * (1 - ax * ax) * (1 - az * az) - 0.03;
      if (ty < 0.01) { x *= 0.94; z *= 0.94; }
      pos.setXYZ(i, x, y + H / 2, z);
    }
    g.computeVertexNormals();
    const geo = P.add('bag', g, 0xe9e7e0, { noise: 0.04, dirt: 0.5, dirtY: 0.12, dirtRange: 0.2 });
    // the fill shows at the open top
    const col = geo.attributes.color, nor = geo.attributes.normal, gp = geo.attributes.position, fc = new THREE.Color(fill);
    for (let i = 0; i < gp.count; i++) if (nor.getY(i) > 0.6 && gp.getY(i) > H - 0.06) col.setXYZ(i, fc.r * rng.range(0.9, 1.1), fc.g * rng.range(0.9, 1.1), fc.b * rng.range(0.9, 1.1));
    // rim of the bag above the fill, lifting loops and corner seams
    for (const [sx, sz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const w = sx ? 0.012 : S * 1.02, d = sz ? 0.012 : S * 1.02;
      P.add('bag', G.xf(new THREE.BoxGeometry(w, 0.07, d), sx * S * 0.51, H + 0.0, sz * S * 0.51), 0xe9e7e0, { noise: 0.03 });
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      P.add('bag', G.xf(G.torus(0.1, 0.018, 5, 10, Math.PI), sx * S * 0.47, H + 0.02, sz * S * 0.47, 0, Math.atan2(sx, sz) + Math.PI / 4, 0), 0x2f5fa8, { noise: 0 });
      P.add('bag', G.xf(new THREE.BoxGeometry(0.05, H * 0.9, 0.012), sx * S * 0.5, H * 0.5, sz * S * 0.5, 0, Math.atan2(sx, sz) + Math.PI / 4, 0), 0x2f5fa8, { noise: 0 });
    }
    return { parts: P.build(), shapes: [B(0.47, 0.44, 0.47, 0, 0.44, 0)], mass: 900, radius: 0.7, label: ['Bulk bag of sand', 'Bulk bag of gravel', 'Bulk bag of topsoil'][v % 3] };
  },

  ibc(rng) {
    const P = new Parts();
    const st = { uv: 'box', su: 2, noise: 0.05 };
    for (const z of [-0.45, 0, 0.45]) P.add('steel', G.xf(G.roundBox(1.2, 0.1, 0.1, 0.012, 1), 0, 0.05, z), 0x5a5c5d, st);
    P.add('steel', G.xf(G.roundBox(1.2, 0.035, 1.0, 0.01, 1), 0, 0.118, 0), 0x6b6d6e, st);
    P.add('plastic', G.xf(G.roundBox(1.12, 0.96, 0.94, 0.09, 3), 0, 0.135 + 0.48, 0), 0xe8e7de, { noise: 0.02 });
    P.add('plastic', G.xf(G.cyl(0.09, 0.05, 18), 0, 1.115, 0), 0x2c2c2c, { noise: 0 });
    P.add('plastic', G.xf(G.cyl(0.03, 0.03, 10), 0.32, 1.105, 0.25), 0x2c2c2c, { noise: 0 });
    // valve and outlet at the front bottom
    P.add('steel', G.xf(G.cylZ(0.05, 0.12, 12), 0, 0.22, 0.52), 0x3a3a3a, { noise: 0 });
    P.add('plastic', G.xf(G.roundBox(0.12, 0.03, 0.03, 0.01, 1), 0.04, 0.27, 0.56), 0xd42a1e, { noise: 0 });
    // galvanised cage
    const y0 = 0.13, y1 = 1.16, cx = 0.6, cz = 0.5, r = 0.011, cage = 0xb8bab6;
    for (let i = 0; i <= 6; i++) for (const sz of [-1, 1]) P.add('steel', G.xf(G.cyl(r, y1 - y0, 6), -cx + (i / 6) * 2 * cx, (y0 + y1) / 2, sz * cz), cage, { noise: 0.04 });
    for (let i = 1; i < 5; i++) for (const sx of [-1, 1]) P.add('steel', G.xf(G.cyl(r, y1 - y0, 6), sx * cx, (y0 + y1) / 2, -cz + (i / 5) * 2 * cz), cage, { noise: 0.04 });
    for (const y of [0.42, 0.79, y1]) {
      for (const sz of [-1, 1]) P.add('steel', G.xf(G.cylX(r * 1.3, 2 * cx, 6), 0, y, sz * cz), cage, { noise: 0.04 });
      for (const sx of [-1, 1]) P.add('steel', G.xf(G.cylZ(r * 1.3, 2 * cz, 6), sx * cx, y, 0), cage, { noise: 0.04 });
    }
    for (const x of [-0.3, 0.3]) P.add('steel', G.xf(G.cylZ(r * 1.3, 2 * cz, 6), x, y1, 0), cage, { noise: 0.04 });
    return { parts: P.build(), shapes: [B(0.61, 0.58, 0.51, 0, 0.58, 0)], mass: 420, radius: 0.85, volume: 1.1, label: 'IBC tank' };
  },

  drum(rng, v) {
    const cols = [0x1f4fa0, 0xb3261e, 0x2e6b30, 0x1d1d1d, 0xd8a31a, 0xd5d5cf];
    const col = cols[v % cols.length], full = v < 6;
    const P = new Parts();
    const prof = [[0.001, -0.42], [0.262, -0.42], [0.262, -0.44], [0.272, -0.44], [0.285, -0.436], [0.292, -0.424], [0.292, -0.41], [0.284, -0.4],
      [0.284, -0.17], [0.292, -0.16], [0.296, -0.15], [0.292, -0.14], [0.284, -0.13], [0.284, 0.13], [0.292, 0.14], [0.296, 0.15], [0.292, 0.16], [0.284, 0.17],
      [0.284, 0.4], [0.292, 0.41], [0.292, 0.424], [0.285, 0.436], [0.272, 0.44], [0.262, 0.44], [0.262, 0.42], [0.001, 0.42]];
    P.add('steel', lathe2(prof, 22, { sharp: 50, uS: 1.2, vS: 1.2 }), col, { noise: 0.03, dirt: 0.45, dirtY: -0.25, dirtRange: 0.2, dirtColor: [0.36, 0.22, 0.12] });
    P.add('steel', G.xf(G.cyl(0.035, 0.016, 12), 0.17, 0.428, 0), 0x8b8b88, { noise: 0 });
    P.add('steel', G.xf(G.cyl(0.022, 0.014, 10), -0.18, 0.427, 0.05), 0x8b8b88, { noise: 0 });
    // label panel
    P.add('plastic', G.xf(new THREE.CylinderGeometry(0.2865, 0.2865, 0.18, 8, 1, true, -0.5, 1.0), 0, 0.27, 0), 0xf0eee6, { noise: 0 });
    return { parts: P.build(), shapes: [{ type: 'cyl', r: 0.29, hh: 0.44 }], mass: full ? 185 : 22, radius: 0.55, steel: true, knock: !full, label: full ? 'Oil drum' : 'Empty drum', angDamp: 0.4, roundY: true, roll: { r: 0.29, axis: 'y', crr: 0.07 } };
  },

  cone(rng) {
    const P = new Parts();
    P.add('rubber', G.xf(G.roundBox(0.39, 0.035, 0.39, 0.03, 2), 0, 0.0175, 0), 0x1c1c1c, { noise: 0.03 });
    const r = (y) => 0.17 - (y - 0.035) * (0.135 / 0.715);
    const band = (y0, y1, c) => P.add('plastic', lathe2([[r(y0), y0], [r(y1), y1]], 18), c, { noise: 0.02 });
    P.add('plastic', lathe2([[0.19, 0.035], [0.18, 0.05], [r(0.07), 0.07]], 18), 0xf0561a, { noise: 0.02 });
    band(0.07, 0.36, 0xf0561a); band(0.36, 0.47, 0xf2f2ec); band(0.47, 0.53, 0xf0561a); band(0.53, 0.61, 0xf2f2ec); band(0.61, 0.73, 0xf0561a);
    P.add('plastic', lathe2([[r(0.73), 0.73], [0.03, 0.75], [0.001, 0.752]], 18), 0xf0561a, { noise: 0.02 });
    return { parts: P.build(), shapes: [B(0.195, 0.0175, 0.195, 0, 0.0175, 0), { type: 'cone', r: 0.16, hh: 0.36, pos: [0, 0.395, 0] }], mass: 4.5, radius: 0.4, knock: true, label: 'Traffic cone', linDamp: 0.2, angDamp: 0.5, roundY: true };
  },

  barrier(rng, v) {
    const P = new Parts();
    const col = v % 2 ? 0xe9e6dc : 0xc82a21;
    const sh = G.filletShape([[-0.25, 0], [0.25, 0], [0.13, 0.8], [-0.13, 0.8]], 0.05);
    const g = G.extrudeSide(sh, 1.42, 0.03, 2, 4);
    P.add('plastic', g, col, { noise: 0.03, dirt: 0.4, dirtY: 0.12, dirtRange: 0.15 });
    // moulded lugs (hinge knuckles) at each end and the filler cap on top
    for (const [x, ys] of [[0.74, [0.12, 0.52]], [-0.74, [0.32, 0.66]]]) for (const y of ys) P.add('plastic', G.xf(G.cyl(0.055, 0.12, 12), x, y, 0), col, { noise: 0.02 });
    P.add('plastic', G.xf(G.cyl(0.07, 0.035, 14), 0.35, 0.81, 0), 0x2a2a2a, { noise: 0 });
    for (const x of [-0.42, 0, 0.42]) P.add('plastic', G.xf(new THREE.BoxGeometry(0.22, 0.05, 0.512), x, 0.03, 0), col, { noise: 0.02 });
    const pts = [];
    for (const x of [-0.75, 0.75]) pts.push(x, 0, -0.25, x, 0, 0.25, x, 0.81, -0.13, x, 0.81, 0.13);
    return { parts: P.build(), shapes: [{ type: 'hull', points: new Float32Array(pts), volume: 0.45 }], mass: 110, radius: 0.85, knock: true, label: 'Water barrier' };
  },

  lego(rng, v) {
    const P = new Parts();
    const L = v % 2 ? 0.8 : 1.6, S = 0.8, c = 0.035;
    const sh = G.shape([[-S / 2, c], [-S / 2 + c, 0], [S / 2 - c, 0], [S / 2, c], [S / 2, S - c], [S / 2 - c, S], [-S / 2 + c, S], [-S / 2, S - c]]);
    const g = G.extrudeSide(sh, L - 0.04, 0.02, 1, 1);
    P.add('concrete', g, tint(0xeae7df, rng, 0.05), { noise: 0.03, dirt: 0.35, dirtY: 0.15, dirtRange: 0.2 });
    const studs = v % 2 ? [0] : [-0.4, 0.4];
    for (const x of studs) P.add('concrete', G.xf(lathe2([[0.15, -0.01], [0.145, 0.07], [0.13, 0.095], [0.001, 0.1]], 18, { sharp: 30 }), x, S, 0), tint(0xeae7df, rng, 0.04), { noise: 0.03 });
    P.add('steel', G.xf(G.torus(0.075, 0.014, 6, 12, Math.PI), 0, S - 0.01, 0), 0x6e4e38, { noise: 0.1 });
    return { parts: P.build(), shapes: [B(L / 2, S / 2, S / 2, 0, S / 2, 0)], mass: v % 2 ? 1200 : 2400, radius: L / 2 + 0.3, label: 'Concrete block' };
  },

  cpipe(rng) {
    const P = new Parts();
    const ri = 0.35, ro = 0.45, x0 = -1.2, x1 = 1.2;
    const prof = [[ri, x0], [ro - 0.012, x0], [ro, x0 + 0.012], [ro, 0.94], [0.52, 1.02], [0.52, x1], [0.466, x1], [0.466, 1.0], [ri, 0.975], [ri, x0]];
    P.add('concrete', lathe2(prof, 22, { axis: 'x', sharp: 35, uS: 0.9, vS: 0.9 }), tint(0xe6e2d8, rng, 0.04), { noise: 0.03 });
    const shapes = [...staves(10, 0.4, 0.1, 2.15, 'x', -0.12), ...staves(10, 0.49, 0.06, 0.24, 'x', 1.08)];
    return { parts: P.build(), shapes, mass: 1500, radius: 1.3, label: 'Concrete pipe', angDamp: 0.6, volume: 0.65, roll: { r: 0.45, crr: 0.1 } };
  },

  ppipe(rng, v) {
    const P = new Parts();
    const col = [0x252525, 0xd9661c, 0x2f6e3a][v % 3];
    const L = 3, ri = 0.19, n = 30;
    const prof = [[ri, -L / 2], [0.215, -L / 2]];
    for (let k = 0; k < n; k++) {
      const x = -L / 2 + (k / n) * L;
      prof.push([0.207, x + 0.006], [0.222, x + 0.03], [0.225, x + 0.05], [0.222, x + 0.07]);
    }
    prof.push([0.207, L / 2 - 0.006], [0.215, L / 2], [ri, L / 2], [ri, -L / 2]);
    P.add('plastic', lathe2(prof, 14, { axis: 'x', sharp: 60 }), col, { noise: 0.02 });
    return { parts: P.build(), shapes: staves(8, 0.205, 0.035, L, 'x'), mass: 26, radius: 1.6, knock: true, label: 'Twin-wall pipe', angDamp: 0.5, volume: 0.12, roll: { r: 0.225, crr: 0.08 } };
  },

  spipe(rng, v) {
    const P = new Parts();
    const coat = [0x232323, 0x3d6b55, 0x4b4f4a][v % 3];
    const ro = 0.305, ri = 0.293, L = 6, e = L / 2;
    P.add('steel', lathe2([[ro, -e + 0.15], [ro, -2.75]], 20, { axis: 'x', uS: 0.5, vS: 0.5 }), coat, { noise: 0.04 });
    P.add('steel', lathe2([[ro, -2.75], [ro, -2.62]], 20, { axis: 'x' }), 0xe8e6de, { noise: 0.03 });
    P.add('steel', lathe2([[ro, -2.62], [ro, e - 0.15]], 20, { axis: 'x', uS: 0.5, vS: 0.5 }), coat, { noise: 0.04 });
    for (const s of [-1, 1]) {
      const a = s * e, b = s * (e - 0.15);
      P.add('steel', lathe2(s < 0 ? [[ri, a], [ro - 0.006, a], [ro, a + 0.01], [ro, b]] : [[ro, b], [ro, a - 0.01], [ro - 0.006, a], [ri, a]], 20, { axis: 'x', sharp: 30 }), 0x8d8a84, { noise: 0.05 });
    }
    P.add('steel', lathe2([[ri, e], [ri, -e]], 20, { axis: 'x', uS: 0.5, vS: 0.5 }), 0x5a4436, { noise: 0.05 });
    return { parts: P.build(), shapes: staves(10, 0.299, 0.03, L, 'x'), mass: 1060, radius: 3.1, steel: true, label: 'Steel pipe', angDamp: 0.6, volume: 0.15, roll: { r: 0.305, crr: 0.06 } };
  },

  log(rng, v) {
    const P = new Parts();
    const L = [3, 3.6, 4.2, 4.8, 5.4, 6][v % 6], r0 = rng.range(0.17, 0.3), taper = rng.range(0.7, 0.85);
    const nz = new Noise(rng.int(1, 1e6));
    const n = Math.round(L / 0.3), prof = [[0.001, -L / 2]];
    const rAt = (t) => r0 * (1 - (1 - taper) * t) * (1 + 0.04 * nz.noise2(t * 6, 0.5)) * (t < 0.06 ? 1 + (0.06 - t) * 1.2 : 1);
    for (let i = 0; i <= n; i++) { const t = i / n; prof.push([rAt(t), -L / 2 + t * L]); }
    prof.push([0.001, L / 2]);
    // bark: the end discs are separate (log end texture), so the lathe is open at both ends
    const bark = prof.slice(1, -1);
    const wob = (y, ang) => 1 + 0.035 * nz.noise2(Math.cos(ang) * 1.3 + y * 0.5, Math.sin(ang) * 1.3 + 7) + 0.02 * Math.sin(ang * 3 + v);
    P.add('bark', lathe2(bark, 14, { axis: 'x', rUV: r0, uS: 1.6, vS: 0.7, wobble: wob }), tint(0x8a7a68, rng, 0.08), { noise: 0.06 });
    for (const s of [-1, 1]) {
      const rr = (s < 0 ? rAt(0) : rAt(1)) * 1.04;
      const disc = new THREE.CircleGeometry(rr, 14);
      const uv = disc.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5 + (uv.getX(i) - 0.5) * 0.98, 0.5 + (uv.getY(i) - 0.5) * 0.98);
      P.add('logend', G.xf(disc, s * L / 2, 0, 0, 0, s * Math.PI / 2 + rng.range(-0.08, 0.08), 0), 0xffffff, { noise: 0.04 });
    }
    // knots and a couple of broken branch stubs
    for (let i = 0; i < 3; i++) {
      const t = rng.range(0.25, 0.9), a = rng.range(0, TAU), rr = rAt(t);
      const stub = G.xf(G.cyl(0.035, 0.12, 6, 0.045), 0, rr + 0.03, 0);
      stub.rotateX(a);
      stub.translate(-L / 2 + t * L, 0, 0);
      P.add('bark', stub, 0x7a6a58, { noise: 0.05 });
    }
    const rm = rAt(0.5);
    // log: its profile for the grapple saw (felling.js), butt at -X
    return { parts: P.build(), shapes: [cylX(rm, L)], mass: Math.round(820 * Math.PI * rm * rm * L), radius: L / 2 + 0.2, label: 'Log', angDamp: 0.5, roll: { r: rm, crr: 0.16 }, log: { L, r0: rAt(0.1), r1: rAt(1), seed: v * 1.7 + r0 * 10 } };
  },

  boulder(rng, v, ctx) {
    const P = new Parts();
    const r = [0.32, 0.42, 0.52, 0.62, 0.75, 0.95][v % 6];
    const g = boulderGeometry(rng, r > 0.5 ? 3 : 2);
    g.scale(r, r, r);
    smoothNormals(g);
    const vol = meshVolume(g);
    const geo = P.add('rock', g, new THREE.Color(1, 1, 1).multiplyScalar(rng.range(0.88, 1.08)), { noise: 0.1 });
    // moss on top in the forest, snow caps in winter (like the scenery boulders)
    const col = geo.attributes.color, nor = geo.attributes.normal;
    for (let i = 0; i < col.count; i++) {
      const up = nor.getY(i);
      if (ctx.map === 'forest' && up > 0.4) col.setXYZ(i, col.getX(i) * 0.55, col.getY(i) * 0.75, col.getZ(i) * 0.4);
      if (ctx.map === 'winter' && up > 0.5) { const k = 1 + 1.1 * Math.min(1, (up - 0.5) / 0.3); col.setXYZ(i, col.getX(i) * k, col.getY(i) * k, col.getZ(i) * k * 1.05); }
    }
    const p = g.attributes.position, seen = new Set(), pts = [];
    for (let i = 0; i < p.count; i++) {
      const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pts.push(p.getX(i), p.getY(i), p.getZ(i));
    }
    return { parts: P.build(), shapes: [{ type: 'hull', points: new Float32Array(pts), volume: vol }], mass: Math.round(2600 * vol), radius: r * 1.4, volume: vol, label: 'Boulder', rock: true };
  },

  bale(rng, v) {
    const P = new Parts();
    const R = 0.75, W = 0.6;
    const prof = [[0.001, -W], [0.62, -W], [0.7, -W + 0.012], [0.735, -W + 0.04], [R, -W + 0.09], [R, W - 0.09], [0.735, W - 0.04], [0.7, W - 0.012], [0.62, W], [0.001, W]];
    const nz = new Noise(rng.int(1, 1e6));
    const straw = v === 0;
    const wob = (y, ang, r) => 1 + (r > 0.5 ? (straw ? 0.025 : 0.012) * nz.noise2(Math.cos(ang) * 2 + y, Math.sin(ang) * 2) : 0);
    const col = [0xd8c48a, 0x1e1e1e, 0x4d7a3a, 0xe8e8e2][v % 4];
    P.add(straw ? 'straw' : 'plastic', lathe2(prof, 26, { axis: 'x', sharp: 60, uS: 0.8, vS: 0.8, wobble: wob }), col, { noise: straw ? 0.06 : 0.03 });
    if (straw) for (const x of [-0.42, -0.14, 0.14, 0.42]) P.add('plastic', G.xf(lathe2([[R * 1.012, x - 0.006], [R * 1.012, x + 0.006]], 26, { axis: 'x' }), 0, 0, 0), 0xe8e8e8, { noise: 0 });
    return { parts: P.build(), shapes: [cylX(R, 2 * W)], mass: straw ? 280 : 650, radius: 0.95, label: straw ? 'Straw bale' : 'Silage bale', angDamp: 0.6, roll: { r: R, crr: 0.25 } };
  },

  tyre(rng, v) {
    const P = new Parts();
    const big = v % 2 === 1;
    const R = big ? 0.95 : 0.52, W = big ? 0.62 : 0.3, rb = R * 0.56;
    const h = W / 2;
    const prof = [[rb, h * 0.75], [rb, -h * 0.75], [rb + 0.03 * R, -h * 0.82], [R * 0.72, -h * 1.0], [R * 0.9, -h * 0.98], [R * 0.97, -h * 0.9], [R, -h * 0.75], [R, h * 0.75], [R * 0.97, h * 0.9], [R * 0.9, h * 0.98], [R * 0.72, h * 1.0], [rb + 0.03 * R, h * 0.82], [rb, h * 0.75]];
    P.add('rubber', lathe2(prof, big ? 36 : 28, { axis: 'x', sharp: 50 }), 0x202020, { noise: 0.05, dirt: 0.25, dirtY: -R * 0.6, dirtRange: R * 0.5 });
    // tread lugs
    const n = big ? 26 : 34;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      for (const s of [-1, 1]) {
        const lug = new THREE.BoxGeometry(W * 0.38, (big ? 0.06 : 0.018), R * (big ? 0.12 : 0.06));
        lug.rotateY(s * (big ? 0.5 : 0.2));
        lug.translate(s * W * 0.2, R + (big ? 0.02 : 0.006), 0);
        lug.rotateX(a + (s > 0 ? Math.PI / n : 0));
        P.add('rubber', lug, 0x1c1c1c, { noise: 0.04 });
      }
    }
    return { parts: P.build(), shapes: [cylX(R + (big ? 0.04 : 0.01), W)], mass: big ? 480 : 70, radius: R + 0.1, knock: !big, label: big ? 'Dumper tyre' : 'Truck tyre', angDamp: 0.4, roll: { r: R, crr: 0.05 } };
  },

  plate(rng) {
    const P = new Parts();
    P.add('plate', G.roundBox(2.4, 0.025, 1.2, 0.008, 1), tint(0x9d9a94, rng, 0.05), { uv: 'box', su: 1 / 0.24, noise: 0.03, dirt: 0.3, dirtY: 0.0, dirtRange: 0.02, dirtColor: [0.42, 0.28, 0.17] });
    for (const z of [-0.35, 0.35]) P.add('rubber', G.xf(G.cyl(0.045, 0.027, 14), 1.05, 0, z), 0x151515, { noise: 0 });
    return { parts: P.build(), shapes: [B(1.2, 0.0125, 0.6)], mass: 565, radius: 1.4, steel: true, label: 'Road plate' };
  },

  beam(rng, v) {
    const P = new Parts();
    const L = v % 2 ? 6 : 4, Hb = 0.3, Bf = 0.15, tf = 0.012, tw = 0.008;
    const sh = G.shape([[-Bf / 2, -Hb / 2], [Bf / 2, -Hb / 2], [Bf / 2, -Hb / 2 + tf], [tw / 2, -Hb / 2 + tf], [tw / 2, Hb / 2 - tf], [Bf / 2, Hb / 2 - tf], [Bf / 2, Hb / 2], [-Bf / 2, Hb / 2], [-Bf / 2, Hb / 2 - tf], [-tw / 2, Hb / 2 - tf], [-tw / 2, -Hb / 2 + tf], [-Bf / 2, -Hb / 2 + tf]]);
    const g = G.extrudeSide(sh, L, 0.002, 1, 1);
    const col = [0x8a3b25, 0x6d7174][v % 2];
    P.add('steel', g, col, { noise: 0.06, dirt: 0.25, dirtY: -0.1, dirtRange: 0.2, dirtColor: [0.4, 0.24, 0.13] });
    const area = 2 * Bf * tf + (Hb - 2 * tf) * tw;
    return {
      parts: P.build(),
      shapes: [B(L / 2, tf / 2, Bf / 2, 0, -Hb / 2 + tf / 2, 0), B(L / 2, tf / 2, Bf / 2, 0, Hb / 2 - tf / 2, 0), B(L / 2, Hb / 2 - tf, Math.max(tw, 0.02) / 2)],
      mass: Math.round(area * L * 7850), radius: L / 2 + 0.2, steel: true, label: 'Steel beam', volume: area * L,
    };
  },

  sleeper(rng) {
    const P = new Parts();
    P.add('wood', G.roundBox(2.6, 0.13, 0.25, 0.012, 1), tint(0x4a3a2c, rng, 0.1), { uv: 'box', su: 1.2, grain: 'x', noise: 0.08 });
    return { parts: P.build(), shapes: [B(1.3, 0.065, 0.125)], mass: 80, radius: 1.4, label: 'Sleeper' };
  },

  ring(rng) {
    const P = new Parts();
    const prof = [[0.525, 0], [0.6, 0], [0.6, 0.5], [0.565, 0.5], [0.565, 0.47], [0.525, 0.47], [0.525, 0]];
    P.add('concrete', lathe2(prof, 28, { sharp: 35, uS: 0.9, vS: 0.9 }), tint(0xe6e2d8, rng, 0.04), { noise: 0.03 });
    // step irons
    for (const y of [0.16, 0.36]) {
      const g = G.torus(0.09, 0.012, 5, 10, Math.PI);
      g.rotateX(-Math.PI / 2);
      g.translate(0, y, 0.525);
      P.add('steel', g, 0x3a3836, { noise: 0 });
    }
    return { parts: P.build(), shapes: staves(12, 0.5625, 0.075, 0.5, 'y'), mass: 320, radius: 0.75, label: 'Manhole ring', roundY: true };
  },

  jersey(rng) {
    const P = new Parts();
    const sh = G.filletShape([[-0.3, 0], [0.3, 0], [0.3, 0.075], [0.2, 0.33], [0.08, 0.81], [-0.08, 0.81], [-0.2, 0.33], [-0.3, 0.075]], 0.012);
    P.add('concrete', G.extrudeSide(sh, 2.96, 0.02, 1, 1), tint(0xeeebe3, rng, 0.04), { noise: 0.03, dirt: 0.4, dirtY: 0.12, dirtRange: 0.15 });
    for (const x of [-1.5, 1.5]) P.add('steel', G.xf(G.torus(0.05, 0.012, 5, 10, Math.PI), x, 0.55, 0, 0, Math.PI / 2, Math.PI / 2), 0x5c4434, { noise: 0 });
    const pts = [];
    for (const x of [-1.5, 1.5]) for (const [z, y] of [[-0.3, 0], [0.3, 0], [0.3, 0.075], [0.2, 0.33], [0.08, 0.81], [-0.08, 0.81], [-0.2, 0.33], [-0.3, 0.075]]) pts.push(x, y, z);
    return { parts: P.build(), shapes: [{ type: 'hull', points: new Float32Array(pts), volume: 0.75 }], mass: 1800, radius: 1.6, label: 'Concrete barrier' };
  },
};

const VARIANTS = { bags: 3, bulkbag: 3, drum: 8, barrier: 2, lego: 2, ppipe: 3, spipe: 3, log: 6, boulder: 6, bale: 4, tyre: 2, beam: 2 };

// ------------------------------------------------------------------ placement plans per map
// Each group is laid out in its own frame (x right, z forward) and dropped somewhere free.
const ROT = (a) => new THREE.Quaternion().setFromAxisAngle(_v.set(0, 1, 0), a);

function groupItems(kind, rng, mapId) {
  const out = []; // [key, lx, lz, yaw, stackLevel/y offset, extra quaternion]
  const add = (key, x, z, yaw = 0, y = 0, q = null) => out.push({ key, x, z, yaw, y, q });
  switch (kind) {
    case 'yard': {
      const loads = ['bricks', 'bricks', 'blocks', 'blocks', 'bags:0', 'bags:1'];
      for (let i = 0; i < 6; i++) add(loads[(i + rng.int(0, 5)) % 6], -3.2 + (i % 3) * 1.6, i < 3 ? -1.2 : 0.4, rng.range(-0.05, 0.05));
      const n = rng.int(3, 6);
      for (let k = 0; k < n; k++) add('pallet', 2.4, -0.4, rng.range(-0.04, 0.04), k * 0.168);
      for (let i = 0; i < 3; i++) add(`bulkbag:${i}`, -3.2 + i * 1.3, 2.2, rng.range(-0.15, 0.15));
      if (rng.next() < 0.6) add('ibc', 2.4, 1.7, rng.range(-0.2, 0.2));
      break;
    }
    case 'pipes': {
      for (let i = 0; i < 3; i++) add('cpipe', 0, -1.5 + i * 1.08, rng.next() < 0.5 ? 0 : Math.PI);
      for (let i = 0; i < 2; i++) add('cpipe', 0, -0.96 + i * 1.08, 0, 0.88);
      for (let i = 0; i < 3; i++) add('ring', 3.0, -1.4, 0, i * 0.505);
      for (let i = 0; i < 2; i++) add('ring', 3.0, 0.0, 0, i * 0.505);
      for (let i = 0; i < 3; i++) add(`ppipe:${(i + rng.int(0, 2)) % 3}`, -0.2 + rng.range(-0.1, 0.1), 2.0 + i * 0.5, rng.range(-0.02, 0.02));
      break;
    }
    case 'cones': {
      const n = rng.int(6, 10);
      for (let i = 0; i < n; i++) add('cone', -n * 0.9 + i * 1.8, rng.range(-0.1, 0.1), rng.range(0, TAU));
      break;
    }
    case 'drums': {
      for (let i = 0; i < 5; i++) add(`drum:${rng.int(0, 7)}`, (i % 3) * 0.62, Math.floor(i / 3) * 0.62, rng.range(0, TAU));
      add(`drum:${rng.int(0, 7)}`, 2.2, 0.8, 0, 0, new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, rng.range(0, TAU))));
      add('ibc', -1.5, 0.3, rng.range(-0.2, 0.2));
      break;
    }
    case 'lego': {
      for (let i = 0; i < 4; i++) add('lego:0', -2.4 + i * 1.62, 0, 0);
      for (let i = 0; i < 3; i++) add('lego:0', -1.59 + i * 1.62, 0, 0, 0.82);
      add('lego:1', rng.range(-1, 1), 1.7, rng.range(-0.3, 0.3));
      break;
    }
    case 'logs': {
      const n = rng.int(5, 7);
      for (let i = 0; i < n; i++) add(`log:${rng.int(0, 5)}`, rng.range(-0.3, 0.3), -n * 0.33 + i * 0.66, rng.range(-0.03, 0.03));
      for (let i = 1; i < n - 2; i++) add(`log:${rng.int(0, 5)}`, rng.range(-0.3, 0.3), -n * 0.33 + 0.33 + i * 0.66, rng.range(-0.03, 0.03), 0.5);
      break;
    }
    case 'rocks': {
      const n = rng.int(4, 7);
      for (let i = 0; i < n; i++) add(`boulder:${rng.int(0, 5)}`, rng.range(-5, 5), rng.range(-5, 5), rng.range(0, TAU), 0, new THREE.Quaternion().setFromEuler(new THREE.Euler(rng.range(0, TAU), rng.range(0, TAU), 0)));
      break;
    }
    case 'bales': {
      const v = mapId === 'winter' ? 1 : rng.int(0, 3);
      for (let i = 0; i < 3; i++) add(`bale:${v}`, -1.55 + i * 1.55, 0, Math.PI / 2);
      for (let i = 0; i < 2; i++) add(`bale:${v}`, -0.78 + i * 1.55, 0, Math.PI / 2, 1.3);
      break;
    }
    case 'tyres': {
      const big = mapId === 'quarry' ? 1 : 0;
      const lay = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2));
      const n = big ? 3 : 5;
      for (let i = 0; i < n; i++) add(`tyre:${big}`, 0, 0, rng.range(0, TAU), i * (big ? 0.66 : 0.32), lay);
      if (!big) add('tyre:0', 1.6, 0.4, rng.range(0, TAU));
      break;
    }
    case 'plates': {
      for (let i = 0; i < 3; i++) add('plate', rng.range(-0.05, 0.05), rng.range(-0.05, 0.05), rng.range(-0.05, 0.05), 0.15 + i * 0.03);
      for (const z of [-0.4, 0.4]) add('sleeper', 0, z, Math.PI / 2 * 0 + 0, 0);
      break;
    }
    case 'beams': {
      for (const x of [-1.4, 1.4]) add('sleeper', x, 0, Math.PI / 2);
      for (let i = 0; i < 4; i++) add(`beam:${i % 2}`, 0, -0.5 + i * 0.33, 0, 0.14);
      break;
    }
    case 'barriers': {
      const n = rng.int(5, 8);
      for (let i = 0; i < n; i++) add(`barrier:${i % 2}`, -n * 0.78 + i * 1.56, 0, 0);
      break;
    }
    case 'jersey': {
      for (let i = 0; i < 3; i++) add('jersey', -3.05 + i * 3.05, 0, 0);
      break;
    }
    case 'spipes': {
      for (const x of [-2.2, 0, 2.2]) add('sleeper', x, 0, Math.PI / 2);
      const v = rng.int(0, 2);
      for (let i = 0; i < 4; i++) add(`spipe:${v}`, 0, -0.93 + i * 0.62, 0, 0.13);
      for (let i = 0; i < 3; i++) add(`spipe:${v}`, 0, -0.62 + i * 0.62, 0, 0.13 + 0.54);
      break;
    }
    case 'bags': {
      for (let i = 0; i < 6; i++) add(`bulkbag:${i % 3}`, (i % 3) * 1.15, Math.floor(i / 3) * 1.15, rng.range(-0.12, 0.12));
      break;
    }
    case 'driftwood': {
      for (let i = 0; i < 4; i++) add(`log:${rng.int(0, 3)}`, rng.range(-6, 6), rng.range(-3, 3), rng.range(0, TAU));
      break;
    }
  }
  return out;
}

const RECIPES = {
  countryside: ['yard', 'pipes', 'cones', 'drums', 'bales', 'tyres', 'rocks', 'lego'],
  city: ['yard', 'yard', 'lego', 'plates', 'cones', 'barriers', 'barriers', 'jersey', 'beams', 'pipes', 'drums'],
  quarry: ['rocks', 'rocks', 'rocks', 'tyres', 'lego', 'drums', 'plates', 'cones'],
  forest: ['logs', 'logs', 'logs', 'rocks', 'drums', 'yard'],
  desert: ['spipes', 'spipes', 'drums', 'drums', 'tyres', 'rocks', 'cones', 'beams'],
  winter: ['yard', 'logs', 'drums', 'pipes', 'lego', 'cones', 'rocks'],
  coast: ['bags', 'pipes', 'drums', 'tyres', 'driftwood', 'rocks', 'rocks', 'lego', 'cones'],
  ireland: ['yard', 'pipes', 'bales', 'tyres', 'rocks', 'drums', 'cones', 'lego'],
  sweden: ['yard', 'pipes', 'logs', 'lego', 'cones', 'drums', 'rocks', 'plates'],
  mine: ['rocks', 'rocks', 'rocks', 'tyres', 'drums', 'drums', 'plates', 'cones', 'beams'],
  demolition: ['jersey', 'barriers', 'cones', 'drums', 'lego', 'tyres', 'barriers'],
};

// separating-axis test of two ground footprints
function overlap2(a, b) {
  const axes = [[a.c, -a.s], [a.s, a.c], [b.c, -b.s], [b.s, b.c]];
  const dx = b.x - a.x, dz = b.z - a.z;
  for (const [ux, uz] of axes) {
    const ra = a.hx * Math.abs(a.c * ux - a.s * uz) + a.hz * Math.abs(a.s * ux + a.c * uz);
    const rb = b.hx * Math.abs(b.c * ux - b.s * uz) + b.hz * Math.abs(b.s * ux + b.c * uz);
    if (Math.abs(dx * ux + dz * uz) > ra + rb) return false;
  }
  return true;
}

// ------------------------------------------------------------------ the props on site
export class Props {
  constructor(scene, physics, terrain, mapDef, seed, { scenery = null, statics = null } = {}) {
    this.scene = scene;
    this.ph = physics;
    this.t = terrain;
    this.map = mapDef;
    this.scenery = scenery;
    this.statics = statics;
    this.seed = seed;
    this.rng = new RNG(seed + ':props:' + mapDef.id);
    this.mats = makeMaterials(mapDef.palette);
    const pal = mapDef.palette || {};
    this.ctx = { rockColor: pal.rock || [0.55, 0.53, 0.5], map: mapDef.id };
    this.defs = new Map();
    this.items = [];
    this.group = new THREE.Group();
    this.group.name = 'props';
    scene.add(this.group);
    this._build(this._plan());
  }

  def(key) {
    let d = this.defs.get(key);
    if (d) return d;
    const [type, vs] = key.split(':');
    const v = +(vs || 0);
    const rng = new RNG(`${this.seed}:${key}`);
    d = BUILD[type](rng, v, this.ctx);
    d.key = key;
    d.type = type;
    // local bounds of the collision shapes, for placement
    d.bbox = shapesBox(d.shapes);
    this.defs.set(key, d);
    return d;
  }

  // lowest point of the def when rotated by q (relative to the body origin)
  _bottom(d, q) {
    const b = d.bbox;
    let lo = 1e9;
    for (let i = 0; i < 8; i++) {
      _v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyQuaternion(q);
      lo = Math.min(lo, _v.y);
    }
    return lo;
  }

  _free(x, z, r) {
    const t = this.t;
    if (!t.inside(x, z, r + 2)) return false;
    if (t.heightAt(x, z) < t.waterLevel + 0.4) return false;
    const st = this.statics;
    if (st) for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) if (st.inside(x + dx, t.heightAt(x + dx, z + dz) + 0.5, z + dz, 0.4)) return false;
    return true;
  }

  _plan() {
    const rng = this.rng, id = this.map.id, sc = this.scenery;
    const recipe = RECIPES[id] || RECIPES.countryside;
    const sp = (sc && sc.info.spawn) || { x: 0, z: 0 };
    const plan = [];
    this.skipped = [];
    for (const kind of recipe) {
      const items = groupItems(kind, rng, id);
      if (!items.length) continue;
      // footprint of the group
      let ext = 1;
      for (const it of items) ext = Math.max(ext, Math.hypot(it.x, it.z) + this.def(it.key).radius);
      const scattered = kind === 'rocks' || kind === 'driftwood';
      // try a few spots and keep the one where most of the group fits
      let best = null;
      for (let tries = 0; tries < 40 && !(best && best.placed.length === items.length); tries++) {
        let p = null;
        if (scattered && tries < 20) {
          const a = rng.range(0, TAU), d = rng.range(id === 'quarry' ? 9 : 12, 34);
          p = [sp.x + Math.cos(a) * d, sp.z + Math.sin(a) * d];
          if (sc && sc.route.length > 1 && !sc._clearOf(p[0], p[1], 2)) p = null;
        } else if (sc) p = sc._findSpot(scattered ? 14 : 20, scattered ? 44 : 50, ext, 6);
        if (!p || !this._free(p[0], p[1], Math.min(ext, 4))) continue;
        const yaw = rng.range(0, TAU), c = Math.cos(yaw), s = Math.sin(yaw);
        const placed = [], log = [];
        for (const it of items) {
          const x = p[0] + it.x * c + it.z * s, z = p[1] - it.x * s + it.z * c;
          if (Math.hypot(x - sp.x, z - sp.z) < 7 || !this._free(x, z, 0.5)) { log.push(`${kind}/${it.key} blocked`); continue; }
          const q = ROT(yaw + it.yaw);
          if (it.q) q.multiply(it.q);
          const fp = this._footprint(this.def(it.key), x, z, q);
          // things on the ground must not overlap anything already placed there
          if (!it.y && (plan.some((o) => !o.yLocal && overlap2(o.fp, fp)) || placed.some((o) => !o.yLocal && overlap2(o.fp, fp)))) { log.push(`${kind}/${it.key} overlap`); continue; }
          placed.push({ key: it.key, x, z, yLocal: it.y, q, fp });
        }
        if (!best || placed.length > best.placed.length) best = { p, placed, log };
        if (tries > 12 && best.placed.length >= items.length * 0.85) break;
      }
      if (!best || !best.placed.length) { this.skipped.push(`${kind} no spot`); continue; }
      if (sc && !scattered) sc._block(best.p[0], best.p[1], ext + 1);
      plan.push(...best.placed);
      this.skipped.push(...best.log);
    }
    return plan;
  }

  // ground footprint as an oriented rectangle {x, z, c, s (yaw), hx, hz}
  _footprint(d, x, z, q) {
    _v.set(1, 0, 0).applyQuaternion(q);
    let yaw = Math.atan2(-_v.z, _v.x);
    // things that are round about their vertical axis (standing drums, flat tyres, cones, rings)
    const b = d.bbox;
    if (d.roundY && Math.abs(_v.set(0, 1, 0).applyQuaternion(q).y) > 0.98) {
      const r = Math.max(-b.min.x, b.max.x, -b.min.z, b.max.z);
      return { x, z, c: 1, s: 0, hx: r - 0.015, hz: r - 0.015 };
    }
    const c = Math.cos(yaw), s = Math.sin(yaw);
    let hx = 0, hz = 0;
    for (let i = 0; i < 8; i++) {
      _v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyQuaternion(q);
      hx = Math.max(hx, Math.abs(_v.x * c - _v.z * s));
      hz = Math.max(hz, Math.abs(_v.x * s + _v.z * c));
    }
    return { x, z, c, s, hx: hx - 0.015, hz: hz - 0.015 };
  }

  _build(plan) {
    const t = this.t;
    // physics bodies (dropped from just above the ground; stacks keep their relative heights)
    const groundAt = (d, x, z, q) => {
      const b = d.bbox, r = Math.max(0.2, Math.min(1.5, Math.max(b.max.x - b.min.x, b.max.z - b.min.z) * 0.45));
      let h = -1e9;
      for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r], [r * 0.7, r * 0.7], [-r * 0.7, -r * 0.7], [r * 0.7, -r * 0.7], [-r * 0.7, r * 0.7]]) h = Math.max(h, t.heightAt(x + dx, z + dz));
      return h - this._bottom(d, q) + 0.015;
    };
    for (const pl of plan) {
      const d = this.def(pl.key);
      const y = groundAt(d, pl.x, pl.z, pl.q) + (pl.yLocal > 0 ? pl.yLocal + 0.01 : 0);
      const prop = this.ph.addProp(d, pl.x, y, pl.z, pl.q, null);
      prop.home = { x: pl.x, y, z: pl.z, q: pl.q.clone() };
      this.items.push({ def: d, prop, inst: [], synced: false });
    }
    // batched meshes, one per material
    const need = {};
    for (const it of this.items) for (const m in it.def.parts) {
      const n = need[m] || (need[m] = { inst: 0, verts: 0, geos: new Map() });
      n.inst++;
      if (!n.geos.has(it.def.key)) { n.geos.set(it.def.key, -1); n.verts += it.def.parts[m].attributes.position.count; }
    }
    this.batches = {};
    for (const m in need) {
      const n = need[m];
      const bm = new THREE.BatchedMesh(n.inst + 8, n.verts + 64, 0, this.mats[m]);
      bm.castShadow = true;
      bm.receiveShadow = true;
      // each load is culled on its own (perObjectFrustumCulled): the batch's bounds are worked out
      // once, round where everything first lay, so a pallet carried away from its pile would vanish
      // whenever the pile was out of view
      bm.frustumCulled = false;
      bm.name = 'props-' + m;
      for (const key of n.geos.keys()) n.geos.set(key, bm.addGeometry(this.defs.get(key).parts[m]));
      this.batches[m] = { bm, geos: n.geos };
      this.group.add(bm);
    }
    for (const it of this.items) for (const m in it.def.parts) {
      const b = this.batches[m];
      it.inst.push([b.bm, b.bm.addInstance(b.geos.get(it.def.key))]);
    }
    this.update(true);
  }

  // let everything drop and come to rest before the player arrives
  settle(steps = 150) {
    // at least `steps`, then on until everything sleeps (boulders on a bench take a while to stop
    // rolling), within a time budget; the last slow movers are put to sleep where they are
    const t0 = performance.now();
    const awake = () => this.items.filter((it) => !it.gone && !it.prop.body.isSleeping());
    for (let i = 0; i < steps; i++) this.ph.step(1 / 60);
    for (let i = steps; steps > 30 && i < 900 && performance.now() - t0 < 2500; i += 30) {
      if (!awake().length) break;
      for (let k = 0; k < 30; k++) this.ph.step(1 / 60);
    }
    for (const it of awake()) {
      const v = it.prop.body.linvel();
      if (Math.hypot(v.x, v.y, v.z) < 0.35) it.prop.body.sleep();
    }
    for (const it of this.items) {
      const p = it.prop.body.translation(), r = it.prop.body.rotation();
      it.prop.home = { x: p.x, y: p.y, z: p.z, q: new THREE.Quaternion(r.x, r.y, r.z, r.w) };
    }
    this.update(true);
  }

  update(all = false) {
    for (const it of this.items) {
      if (it.gone) continue;
      const b = it.prop.body;
      if (!all && it.synced && b.isSleeping()) continue;
      const p = b.translation(), r = b.rotation();
      if (p.y < -200 || !Number.isFinite(p.y)) { this.reset(it); continue; }
      _m.compose(_p.set(p.x, p.y, p.z), _q.set(r.x, r.y, r.z, r.w), _s);
      for (const [bm, id] of it.inst) bm.setMatrixAt(id, _m);
      it.synced = b.isSleeping();
    }
  }

  // taken away on a lorry: out of the physics world and out of sight
  deliver(it) {
    if (it.gone) return;
    it.gone = true;
    this.ph.removeProp(it.prop);
    for (const [bm, id] of it.inst) bm.setVisibleAt(id, false);
  }

  reset(it) {
    const h = it.prop.home, b = it.prop.body;
    b.setTranslation({ x: h.x, y: h.y + 0.2, z: h.z }, true);
    b.setRotation({ x: h.q.x, y: h.q.y, z: h.q.z, w: h.q.w }, true);
    b.setLinvel({ x: 0, y: 0, z: 0 }, true);
    b.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  // nearest prop to a point (for HUD hints)
  nearest(x, y, z, maxD = 3) {
    let best = null, bd = maxD * maxD;
    for (const it of this.items) {
      if (it.gone) continue;
      const p = it.prop.body.translation();
      const d = (p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2;
      if (d < bd) { bd = d; best = it; }
    }
    return best;
  }

  serialize() {
    return this.items.map((it) => {
      if (it.gone) return [it.def.key, 0, 0, 0, 0, 0, 0, 1, 1];
      const p = it.prop.body.translation(), r = it.prop.body.rotation();
      const s = [it.def.key, +p.x.toFixed(3), +p.y.toFixed(3), +p.z.toFixed(3), +r.x.toFixed(4), +r.y.toFixed(4), +r.z.toFixed(4), +r.w.toFixed(4)];
      // buried: [..., 0, 1, bed heights]
      if (it.prop.sunk) s.push(0, 1, Array.from(it.prop.sunk.bed, (h) => +h.toFixed(3)));
      return s;
    });
  }

  restore(list) {
    if (!Array.isArray(list) || list.length !== this.items.length) return;
    list.forEach((s, i) => {
      const it = this.items[i];
      if (!it || it.def.key !== s[0]) return;
      if (s[8]) { this.deliver(it); return; }
      const b = it.prop.body;
      b.setTranslation({ x: s[1], y: s[2], z: s[3] }, false);
      b.setRotation({ x: s[4], y: s[5], z: s[6], w: s[7] }, false);
      b.sleep();
      if (s[9]) this.ph.sink(it.prop, Array.isArray(s[10]) && s[10].length === 5 ? s[10] : null);
    });
    this.update(true);
  }

  // ground footprints of the props where they rest now (for keeping grass out from under them)
  footprints() {
    const out = [];
    for (const it of this.items) {
      if (it.gone) continue;
      const p = it.prop.body.translation(), r = it.prop.body.rotation();
      // mostly under the soil: driven and grown over
      if (it.prop.sunk && this.t.heightAt(p.x, p.z) > p.y) continue;
      _q.set(r.x, r.y, r.z, r.w);
      const fp = this._footprint(it.def, p.x, p.z, _q);
      if (fp.hx < 0.15 && fp.hz < 0.15) continue;
      const y0 = p.y + this._bottom(it.def, _q);
      out.push({ box: true, x: p.x, z: p.z, y0, hx: fp.hx * 0.92, hz: fp.hz * 0.92, c: fp.c, s: fp.s, R: Math.hypot(fp.hx, fp.hz) });
    }
    return out;
  }

  get stats() { return { count: this.items.length, batches: Object.keys(this.batches).length }; }

  dispose() {
    this.scene.remove(this.group);
    for (const m in this.batches) this.batches[m].bm.dispose();
    for (const d of this.defs.values()) for (const m in d.parts) d.parts[m].dispose();
    for (const m in this.mats) { this.mats[m].map?.dispose(); this.mats[m].dispose(); }
  }
}
