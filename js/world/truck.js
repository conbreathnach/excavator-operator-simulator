// Tipper lorries that come to site to be loaded. A detailed 3.5 t tipper, 7.5 t 4x2 or 8x4 tipper
// (matched to the size of the excavator) drives in along the site road and waits; two blasts of the
// horn call it alongside the machine, where it reverses or pulls in on a path planned around
// buildings, holes, water and piles. Soil that falls into the body builds a heap with a real angle of
// repose (and spills over the sides when overfilled); pallets and pipes dropped in ride along. When it
// is full, or after another double toot, it drives off, delivers its load and the next one comes.
import * as THREE from 'three';
import * as G from '../gfx/geom.js';
import { getMaterials } from '../machine/materials.js';
import { soilMaterial } from '../gfx/textures.js';
import { clamp, lerp, wrapAngle } from '../core/util.js';
import { mergeGeometries } from '../lib/BufferGeometryUtils.js';
import { glow } from '../machine/lamps.js';
import { DENSITY } from './terrain.js';

export { DENSITY }; // kg per loose m3, same as the bucket: soil, clay, rubble, gravel
const TAU = Math.PI * 2;

export const TRUCK_TYPES = {
  van: {
    id: 'van', name: '3.5 t tipper', capacity: 1100, R: 0.36, tyreW: 0.205, rimR: 0.205,
    axles: [{ z: -3.95, steer: 1 }, { z: 0, dual: true }],
    trackF: 1.74, dualX: [0.6, 0.82],
    cab: { kind: 'bonnet', z0: -4.98, z1: -2.62, y0: 0.62, y1: 2.42, w: 2.02, bonnetLen: 0.86, bonnetH: 1.2 },
    body: { z0: -2.47, z1: 0.9, floor: 0.98, side: 0.4, w: 2.04, head: 0.86 },
    rail: { y0: 0.48, y1: 0.68, x: 0.45, z0: -4.8, z1: 0.88 },
    bumper: [0.34, 0.68], bumperZ: -5.04, rearZ: 0.95, Rmin: 6.4, speed: 4.2, road: 7.5, rev: 1.5,
  },
  four: {
    id: 'four', name: '7.5 t tipper', capacity: 3500, R: 0.39, tyreW: 0.215, rimR: 0.222,
    axles: [{ z: -3.35, steer: 1 }, { z: 0, dual: true }],
    trackF: 1.72, dualX: [0.62, 0.85],
    cab: { kind: 'flat', z0: -4.46, z1: -2.74, y0: 0.86, y1: 2.62, w: 2.0 },
    body: { z0: -2.6, z1: 1.04, floor: 1.08, side: 0.58, w: 2.04, head: 1.0 },
    rail: { y0: 0.56, y1: 0.8, x: 0.4, z0: -4.3, z1: 1.02 },
    bumper: [0.4, 0.8], bumperZ: -4.53, rearZ: 1.09, Rmin: 7.2, speed: 4.0, road: 7.5, rev: 1.5,
  },
  eight: {
    id: 'eight', name: '8×4 tipper', capacity: 20000, R: 0.535, tyreW: 0.31, rimR: 0.29,
    axles: [{ z: -6.12, steer: 1 }, { z: -4.28, steer: 0.68 }, { z: -0.68, dual: true }, { z: 0.68, dual: true }],
    trackF: 2.06, dualX: [0.77, 1.08],
    cab: { kind: 'flat', z0: -7.06, z1: -4.86, y0: 1.2, y1: 3.4, w: 2.48 },
    body: { z0: -4.68, z1: 1.84, floor: 1.46, side: 1.12, w: 2.5, head: 1.52 },
    rail: { y0: 0.78, y1: 1.08, x: 0.43, z0: -6.95, z1: 1.95 },
    bumper: [0.55, 1.04], bumperZ: -7.14, rearZ: 2.0, Rmin: 9.5, speed: 3.6, road: 7, rev: 1.4,
  },
};

// widest part of the lorry (cab, body or rear tyres), for clearances
export function halfWidth(T) { return Math.max(T.cab.w, T.body.w, 2 * (T.dualX[1] + T.tyreW / 2)) / 2; }

// the lorry's plan outline as a row of circles along its centre line (radius r, offsets in z)
function footprint(T, margin = 0.3) {
  const hw = halfWidth(T), r = hw + margin;
  const half = Math.sqrt(r * r - hw * hw);
  const zF = T.bumperZ + half, zR = T.rearZ - half, n = Math.max(2, Math.ceil((zR - zF) / (half * 1.9)) + 1);
  const circ = [];
  for (let i = 0; i < n; i++) circ.push(zF + ((zR - zF) * i) / (n - 1));
  return { r, circ };
}

export function truckTypeFor(klass) {
  return klass === 'mini' ? TRUCK_TYPES.van : klass === 'compact' || klass === 'midi' ? TRUCK_TYPES.four : TRUCK_TYPES.eight;
}

const CAB_COLORS = [0xe9e9e5, 0xb3201a, 0x1f4f99, 0x2e6b35, 0xe0661a, 0xa9adb0, 0x26282a, 0xe8b40f, 0x6b1d2a];
const BODY_COLORS = [0x8e9295, 0xd9a514, 0xa62218, 0xb7bbbd, 0xe4e4df, 0x2f5f33, 0x3a3d40];

// rounded boxes: small radii get a single bevel step (cheap), larger ones two
const rbox = (w, h, d, r = 0.03) => G.roundBox(w, h, d, r, r > 0.045 ? 2 : 1);

// merge indexed geometries (keeps shared vertices: instanced wheels draw far fewer)
function mergeIndexed(list) {
  for (const g of list) {
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!g.index) {
      const idx = new Uint32Array(g.attributes.position.count);
      for (let i = 0; i < idx.length; i++) idx[i] = i;
      g.setIndex(new THREE.BufferAttribute(idx, 1));
    }
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
  }
  const m = mergeGeometries(list, false);
  m.computeBoundingSphere();
  return m;
}

let MATS = null;
export function truckMaterials() {
  if (MATS) return MATS;
  const base = getMaterials();
  MATS = {
    paint: base.paint, steel: base.steel, rubber: base.rubber, chrome: base.chrome,
    glass: new THREE.MeshPhongMaterial({ color: 0x141a1e, specular: 0x5c666c, shininess: 90, envMap: base.env, reflectivity: 0.13, combine: THREE.MixOperation, side: THREE.DoubleSide }),
    head: new THREE.MeshLambertMaterial({ color: 0xdfe3e6, emissive: 0x000000 }),
    tail: new THREE.MeshLambertMaterial({ color: 0x9a1612, emissive: 0x000000 }),
    amber: new THREE.MeshLambertMaterial({ color: 0xd8820f, emissive: 0x000000 }),
    soil: soilMaterial(128, 71, true),
  };
  MATS.soil.map.wrapS = MATS.soil.map.wrapT = THREE.RepeatWrapping;
  return MATS;
}

// ---------------------------------------------------------------------------------------- model
// Side profile of the cab in (u = forward = -z, v = up): a flat-fronted cab-over or a van cab with a
// bonnet, with a wheel-arch notch where the front wheel reaches into it.
function cabProfile(T) {
  const C = T.cab, u0 = -C.z1, u1 = -C.z0, y0 = C.y0, y1 = C.y1, H = y1 - y0;
  const pts = [], rad = [];
  const P = (u, v, r) => { pts.push([u, v]); rad.push(r); return pts.length - 1; };
  P(u0, y0, 0.03);
  const uW = -T.axles[0].z, Ra = T.R + 0.075;
  if (2 * T.R + 0.08 > y0 && uW - Ra > u0 && uW + Ra < u1) {
    const s0 = Math.asin(clamp((y0 - T.R) / Ra, -1, 1));
    for (let i = 0; i <= 10; i++) { const a = Math.PI - s0 - (i / 10) * (Math.PI - 2 * s0); P(uW + Math.cos(a) * Ra, T.R + Math.sin(a) * Ra, 0.012); }
  }
  let wsA, wsB;
  if (C.kind === 'bonnet') {
    P(u1 - 0.06, y0, 0.04);
    P(u1, y0 + 0.22, 0.06);
    P(u1 - 0.02, C.bonnetH - 0.09, 0.08);
    P(u1 - 0.17, C.bonnetH, 0.14);
    const wu = u1 - C.bonnetLen;
    wsA = P(wu, C.bonnetH + 0.07, 0.05);
    wsB = P(wu - 0.66, y1 - 0.06, 0.1);
    P(wu - 0.84, y1, 0.16);
  } else {
    const rake = 0.075 * H;
    P(u1 - 0.025, y0, 0.04);
    P(u1, y0 + 0.43 * H, 0.04);
    wsA = P(u1 - 0.02, y0 + 0.47 * H, 0.03);
    wsB = P(u1 - 0.02 - rake, y1 - 0.09, 0.07);
    P(u1 - 0.24 - rake, y1, 0.17);
  }
  P(u0 + 0.03, y1, 0.1);
  P(u0, y1 - 0.06, 0.03);
  return { pts, rad, wsA, wsB };
}

// a flat panel in the profile plane (u, v) placed on the right side at x (mirrored for the left)
function sidePanel(poly, r, x, mirror) {
  const g = new THREE.ShapeGeometry(G.filletShape(poly, r, 4));
  g.rotateY(Math.PI / 2);
  g.translate(x, 0, 0);
  if (mirror) g.scale(-1, 1, 1);
  return g;
}

// annular arc shell (wheel arch / mudguard) around a wheel at (x, y, z), angles in the (u, v) plane
function archShell(R0, R1, a0, a1, width, x, y, z, segs = 12) {
  const pts = [];
  for (let i = 0; i <= segs; i++) { const a = a0 + (a1 - a0) * (i / segs); pts.push([Math.cos(a) * R1, Math.sin(a) * R1]); }
  for (let i = segs; i >= 0; i--) { const a = a0 + (a1 - a0) * (i / segs); pts.push([Math.cos(a) * R0, Math.sin(a) * R0]); }
  return G.xf(G.extrudeSide(G.shape(pts), width, 0.012, 1, 4), x, y, z);
}

function tyreGeometry(R, w, rimR) {
  const hw = w / 2;
  const prof = [
    [rimR - 0.004, -hw * 0.8], [rimR + 0.03, -hw * 0.97], [R - 0.11, -hw * 1.03], [R - 0.045, -hw * 0.97], [R - 0.012, -hw * 0.85],
    [R, -hw * 0.7], [R, -hw * 0.4], [R - 0.016, -hw * 0.36], [R - 0.016, -hw * 0.24], [R, -hw * 0.2],
    [R, hw * 0.2], [R - 0.016, hw * 0.24], [R - 0.016, hw * 0.36], [R, hw * 0.4], [R, hw * 0.7],
    [R - 0.012, hw * 0.85], [R - 0.045, hw * 0.97], [R - 0.11, hw * 1.03], [rimR + 0.03, hw * 0.97], [rimR - 0.004, hw * 0.8],
  ];
  const parts = [G.paint(G.latheX(prof, 26), 0x232323, { noise: 0.05 })];
  // tread blocks in two staggered rows
  const n = Math.round((TAU * R) / 0.12);
  for (let row = 0; row < 2; row++) {
    const a0 = row ? Math.PI / n : 0, xc = (row ? 1 : -1) * hw * 0.55;
    for (let k = 0; k < n; k++) {
      const a = a0 + (k / n) * TAU;
      const g = G.box(hw * 0.28, 0.02, 0.062);
      G.xf(g, xc, 0, 0, 0, row ? 0.25 : -0.25, 0);
      g.translate(0, R + 0.004, 0);
      g.rotateX(a);
      parts.push(G.paint(g, 0x262626, { noise: 0.05 }));
    }
  }
  return mergeIndexed(parts);
}

function rimGeometry(T, color) {
  const hw = T.tyreW / 2, rr = T.rimR, k = rr / 0.29, af = hw * 0.62;
  const prof = [
    [rr - 0.012, -hw * 0.82], [rr - 0.012, af - 0.05], [rr + 0.012, af - 0.012], [rr + 0.007, af + 0.008], [rr - 0.02, af + 0.003],
    [rr * 0.78, af - 0.026], [rr * 0.63, af - 0.022], [rr * 0.56, af + 0.004], [rr * 0.5, af + 0.012], [0.11 * k, af + 0.012],
    [0.1 * k, af + 0.05 * k], [0.064 * k, af + 0.07 * k], [0.001, af + 0.076 * k],
  ];
  const parts = [G.paint(G.latheX(prof, 24), color, { noise: 0.03 })];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU;
    parts.push(G.paint(G.xf(G.cyl(0.017 * k, 0.04 * k, 6), af + 0.024, Math.cos(a) * 0.142 * k, Math.sin(a) * 0.142 * k, 0, 0, Math.PI / 2), 0x8a8c8e, { noise: 0 }));
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + 0.2;
    parts.push(G.paint(G.xf(G.cyl(0.026 * k, 0.006, 8), af - 0.019, Math.cos(a) * rr * 0.7, Math.sin(a) * rr * 0.7, 0, 0, Math.PI / 2), 0x151515, { noise: 0 }));
  }
  return mergeIndexed(parts);
}

export function buildTruckModel(T, rng = Math.random) {
  const M = truckMaterials();
  const pick = (a) => a[Math.floor(rng() * a.length) % a.length];
  const cabCol = pick(CAB_COLORS);
  let bodyCol = pick(BODY_COLORS);
  if (bodyCol === cabCol) bodyCol = BODY_COLORS[0];
  const C = T.cab, B = T.body, Rl = T.rail, R = T.R, w = C.w, H = C.y1 - C.y0;
  const root = new THREE.Group();
  root.name = 'truck';
  const pb = new G.PartBuilder(); // painted chassis/cab parts
  const sb = new G.PartBuilder(); // steel
  const rb = new G.PartBuilder(); // rubber / plastic
  const gb = []; // glass
  const lens = { head: [], tail: [], amber: [] };
  const lensAdd = (kind, g) => lens[kind].push(G.paint(g, 0xffffff, { noise: 0 }));
  const lamps = { head: [], beacon: [] }; // where the lens glows sit, in the cab's own frame
  const dark = 0x1d1e20, trim = 0x2c2e31;
  // ---- cab shell
  const cabG = new THREE.Group();
  cabG.name = 'cab';
  cabG.position.set(0, C.y0, C.z1);
  const cabIn = new THREE.Group();
  cabIn.position.set(0, -C.y0, -C.z1);
  cabG.add(cabIn);
  const cb = new G.PartBuilder();
  const prof = cabProfile(T);
  cb.add(G.extrudeSide(G.filletShape(prof.pts, prof.rad, 5), w, 0.07, 3, 10), cabCol, { dirt: 0.45, dirtY: C.y0 + 0.3, dirtRange: 0.5, noise: 0.03 });
  const A = prof.pts[prof.wsA], Bp = prof.pts[prof.wsB];
  const du = Bp[0] - A[0], dv = Bp[1] - A[1], L = Math.hypot(du, dv), tu = du / L, tv = dv / L, nu = tv, nv = -tu;
  {
    // windscreen: a rounded panel on the raked front
    const g = new THREE.ShapeGeometry(G.roundedRectShape(w - 0.2, L - 0.08, 0.07));
    const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, tv, -tu), new THREE.Vector3(0, nv, -nu));
    const cu = A[0] + du / 2 + nu * 0.012, cv = A[1] + dv / 2 + nv * 0.012;
    m.setPosition(0, cv, -cu);
    g.applyMatrix4(m);
    gb.push(G.paint(g, 0xffffff, { noise: 0 }));
    // wiper arms
    for (const x of [-w * 0.22, w * 0.18]) {
      const g2 = G.box(0.02, 0.012, L * 0.5);
      g2.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.atan2(-tu, tv) + Math.PI / 2));
      cb.add(G.xf(g2, x + 0.08, A[1] + tv * L * 0.25 + nv * 0.03, -(A[0] + tu * L * 0.25 + nu * 0.03), 0, 0, 0.5), dark, { noise: 0 });
    }
  }
  // side windows and doors
  const vb = A[1] + 0.03, vt = Bp[1] - 0.07;
  const uf = (v) => A[0] + ((v - A[1]) * du) / dv - 0.11;
  const ub = -C.z1 + (C.kind === 'bonnet' ? 0.5 : T.id === 'eight' ? 0.62 : 0.42);
  const win = [[ub, vb], [uf(vb), vb], [uf(vt), vt], [ub, vt]];
  for (const m of [false, true]) {
    gb.push(G.paint(sidePanel(win, 0.05, w / 2 + 0.004, m), 0xffffff, { noise: 0 }));
    const sx = m ? -1 : 1;
    // door shut lines and handle
    const dz0 = -(ub - 0.07), dz1 = -(uf(C.y0 + 0.14) - 0.06);
    cb.add(G.xf(G.box(0.006, vt - C.y0 - 0.06, 0.012), sx * (w / 2 + 0.002), (vt + C.y0 + 0.14) / 2, dz0), dark, { noise: 0 });
    cb.add(G.xf(G.box(0.006, 0.012, Math.abs(dz1 - dz0)), sx * (w / 2 + 0.002), C.y0 + 0.12, (dz0 + dz1) / 2), dark, { noise: 0 });
    sb.add(G.xf(rbox(0.03, 0.035, 0.17, 0.012), sx * (w / 2 + 0.014), vb - 0.13, dz0 - 0.16), 0xb8bcbf, { noise: 0 });
    // grab handle beside the door and steps below it (not on the low van)
    if (C.kind !== 'bonnet') {
      sb.add(G.cylBetween([sx * (w / 2 + 0.035), C.y0 + 0.25, dz0 + 0.06], [sx * (w / 2 + 0.035), vb + 0.35, dz0 + 0.06], 0.015, 8), 0xb8bcbf, { noise: 0 });
      const zc = (dz0 + dz1) / 2;
      for (let s = 0, y = C.y0 - 0.3; s < 2 && y > 0.32; s++, y -= 0.32) {
        rb.add(G.xf(rbox(0.22, 0.045, 0.44, 0.015), sx * (w / 2 - 0.13), y, zc), dark, { noise: 0.04 });
        rb.add(G.xf(G.box(0.012, 0.32, 0.4), sx * (w / 2 - 0.02), y + 0.15, zc), dark, { noise: 0.04 });
      }
    }
    // mirrors on arms
    const ma = C.kind === 'bonnet' ? [vb + 0.06, -(uf(vb) - 0.02)] : [vb + 0.3, -(uf(vb + 0.3) + 0.06)];
    const big = C.kind === 'bonnet' ? 0.22 : 0.38;
    const tipX = sx * (w / 2 + (C.kind === 'bonnet' ? 0.17 : 0.24));
    cb.add(G.tube([[sx * (w / 2 - 0.01), ma[0], ma[1]], [sx * (w / 2 + 0.12), ma[0] + 0.03, ma[1] - 0.04], [tipX, ma[0] - 0.02, ma[1] - 0.05]], 0.015, 8, 6), dark, { noise: 0 });
    cb.add(G.xf(rbox(0.08, big, 0.2, 0.03), tipX, ma[0] - big * 0.35, ma[1] - 0.05), dark, { noise: 0.03 });
    gb.push(G.paint(G.xf(G.box(0.06, big - 0.04, 0.01), tipX, ma[0] - big * 0.35, ma[1] + 0.052), 0xffffff, { noise: 0 }));
    if (C.kind !== 'bonnet') {
      cb.add(G.xf(rbox(0.08, 0.17, 0.18, 0.03), tipX, ma[0] - big - 0.06, ma[1] - 0.05), dark, { noise: 0.03 });
      gb.push(G.paint(G.xf(G.box(0.06, 0.14, 0.01), tipX, ma[0] - big - 0.06, ma[1] + 0.042), 0xffffff, { noise: 0 }));
    }
  }
  const u1 = -C.z0;
  if (C.kind === 'bonnet') {
    // grille, headlights and indicators on the bonnet front
    const gy = (C.y0 + 0.22 + C.bonnetH - 0.09) / 2;
    cb.add(G.xf(rbox(w * 0.42, 0.24, 0.04, 0.03), 0, gy, -(u1 + 0.004)), 0x18191a, { noise: 0.03 });
    for (let i = 0; i < 3; i++) cb.add(G.xf(rbox(w * 0.4, 0.02, 0.03, 0.008), 0, gy - 0.07 + i * 0.07, -(u1 + 0.018)), 0x55585b, { noise: 0 });
    for (const sx of [-1, 1]) {
      cb.add(G.xf(rbox(0.34, 0.2, 0.05, 0.04), sx * (w / 2 - 0.25), gy + 0.03, -(u1 - 0.005)), 0x111213, { noise: 0 });
      lensAdd('head', G.xf(rbox(0.24, 0.13, 0.04, 0.035), sx * (w / 2 - 0.28), gy + 0.03, -(u1 + 0.014)));
      lamps.head.push(new THREE.Vector3(sx * (w / 2 - 0.28), gy + 0.03, -(u1 + 0.06)));
      lensAdd('amber', G.xf(rbox(0.07, 0.12, 0.04, 0.02), sx * (w / 2 - 0.12), gy + 0.03, -(u1 + 0.012)));
    }
  } else {
    // grille with slats, headlights and indicators in the lower cab corners
    const g0 = C.y0 + 0.3, g1 = A[1] - 0.07;
    cb.add(G.xf(rbox(w - 0.56, g1 - g0, 0.04, 0.02), 0, (g0 + g1) / 2, -(u1 + 0.006)), 0x1c1d1f, { noise: 0.03 });
    const ns = Math.max(3, Math.round((g1 - g0) / 0.12));
    for (let i = 0; i < ns; i++) cb.add(G.xf(rbox(w - 0.62, 0.03, 0.035, 0.01), 0, g0 + 0.06 + (i * (g1 - g0 - 0.12)) / (ns - 1), -(u1 + 0.024)), i === ns - 1 ? 0xb8bcbf : cabCol, { noise: 0 });
    for (const sx of [-1, 1]) {
      cb.add(G.xf(rbox(0.46, 0.2, 0.05, 0.03), sx * (w / 2 - 0.3), C.y0 + 0.14, -(u1 - 0.004)), 0x111213, { noise: 0 });
      lensAdd('head', G.xf(rbox(0.3, 0.13, 0.04, 0.03), sx * (w / 2 - 0.34), C.y0 + 0.14, -(u1 + 0.016)));
      lamps.head.push(new THREE.Vector3(sx * (w / 2 - 0.34), C.y0 + 0.14, -(u1 + 0.06)));
      lensAdd('amber', G.xf(rbox(0.09, 0.13, 0.04, 0.02), sx * (w / 2 - 0.12), C.y0 + 0.14, -(u1 + 0.014)));
      // side repeater
      lensAdd('amber', G.xf(rbox(0.02, 0.04, 0.09, 0.008), sx * (w / 2 + 0.004), C.y0 + 0.22, -(u1 - 0.3)));
    }
    // sun visor with marker lamps
    const vu = Bp[0] + 0.1, vy = Bp[1] + 0.085;
    cb.add(G.xf(rbox(w - 0.12, 0.03, 0.34, 0.012), 0, vy, -vu, 0.14, 0, 0), cabCol, { noise: 0.03 });
    for (let i = 0; i < 4; i++) lensAdd('amber', G.xf(rbox(0.07, 0.03, 0.05, 0.01), (i - 1.5) * (w * 0.24), vy + 0.025, -vu - 0.08));
  }
  // roof beacon bar
  {
    const ry = C.y1 + 0.005, rz = C.kind === 'bonnet' ? -(Bp[0] - 0.35) : -(Bp[0] - 0.3);
    cb.add(G.xf(rbox(Math.min(1.0, w * 0.45), 0.05, 0.18, 0.02), 0, ry + 0.025, rz), dark, { noise: 0 });
    for (const sx of [-1, 1]) {
      lensAdd('amber', G.xf(G.lathe([[0.075, 0], [0.074, 0.05], [0.06, 0.1], [0.03, 0.125], [0.001, 0.13]], 12), sx * Math.min(0.4, w * 0.18), ry + 0.05, rz));
      lamps.beacon.push(new THREE.Vector3(sx * Math.min(0.4, w * 0.18), ry + 0.12, rz));
    }
  }
  // bumper, fog lights, number plate
  {
    const [b0, b1] = T.bumper, bz = T.bumperZ;
    rb.add(G.xf(rbox(w - 0.02, b1 - b0, 0.3, 0.07), 0, (b0 + b1) / 2, bz + 0.15), C.kind === 'bonnet' ? 0x2a2b2d : 0x3c3e41, { noise: 0.04, dirt: 0.5, dirtY: b0 + 0.15, dirtRange: 0.3 });
    if (T.id === 'eight') sb.add(G.xf(rbox(0.7, 0.03, 0.3, 0.01), 0, b1 + 0.012, bz + 0.16), 0x7d8083, { noise: 0.06 });
    pb.add(G.xf(G.box(0.52, 0.11, 0.01), 0, b0 + (b1 - b0) * 0.45, bz - 0.003), 0xe8e8e2, { noise: 0 });
    pb.add(G.xf(G.box(0.4, 0.05, 0.004), 0, b0 + (b1 - b0) * 0.45, bz - 0.009), 0x202020, { noise: 0 });
    for (const sx of [-1, 1]) lensAdd('head', G.xf(G.cylZ(0.05, 0.03, 12), sx * (w / 2 - 0.3), b0 + 0.11, bz - 0.004));
    sb.add(G.xf(G.cylX(0.03, 0.18, 8), 0, b0 + 0.05, bz + 0.05), 0x404244, { noise: 0 });
  }
  cabIn.add(new THREE.Mesh(cb.build(), M.paint));
  root.add(cabG);
  // ---- chassis
  const rl = Rl.z1 - Rl.z0, rzc = (Rl.z0 + Rl.z1) / 2, ryc = (Rl.y0 + Rl.y1) / 2, rh = Rl.y1 - Rl.y0;
  for (const sx of [-1, 1]) pb.add(G.xf(rbox(0.085, rh, rl, 0.012), sx * Rl.x, ryc, rzc), 0x1b1c1d, { noise: 0.05 });
  for (let z = Rl.z0 + 0.3; z < Rl.z1; z += 1.1) pb.add(G.xf(G.box(Rl.x * 2, rh * 0.5, 0.07), 0, ryc, z), 0x1b1c1d, { noise: 0.05 });
  // axles, springs and hubs (fixed; the wheels move on their own)
  for (const a of T.axles) {
    const tw = a.dual ? T.dualX[1] * 2 - 0.1 : T.trackF - 0.1;
    pb.add(G.xf(rbox(tw, 0.13 * (R / 0.5), 0.13 * (R / 0.5), 0.02), 0, R - 0.02, a.z), 0x232425, { noise: 0.05 });
    if (a.dual) pb.add(G.xf(G.sphere(0.2 * (R / 0.5), 12, 8), 0, R, a.z, 0, 0, 0, 1, 1, 1.2), 0x232425, { noise: 0.05 });
    for (const sx of [-1, 1]) {
      // leaf spring pack
      for (let l = 0; l < 3; l++) pb.add(G.xf(G.box(0.08, 0.026, (1.3 - l * 0.3) * (R / 0.5)), sx * Rl.x, R + 0.1 + l * 0.029, a.z), 0x2a2b2c, { noise: 0.04 });
    }
  }
  // fuel tank, battery box, air tanks between the axles
  {
    const fz = T.axles.length > 2 ? (T.axles[1].z + T.axles[2].z) / 2 : (T.axles[0].z + T.axles[1].z) / 2 + 0.1;
    const gap = T.axles.length > 2 ? T.axles[2].z - T.axles[1].z - 2 * R - 0.3 : T.axles[1].z - T.axles[0].z - 2 * R - 0.35;
    const big = T.id === 'eight', sc = big ? 1 : 0.72;
    const tl = clamp(gap * 0.8, 0.5, 1.4) * sc, th = (0.42 * (R / 0.5) + 0.12) * sc, tw = 0.52 * sc;
    const tx = -(Rl.x + 0.06 + tw / 2);
    if (T.id !== 'van') {
      sb.add(G.xf(rbox(tw, th, tl, 0.14 * sc), tx, Rl.y0 - 0.02, fz), 0xc2c6c8, { noise: 0.05 });
      for (const dz of [-tl * 0.3, tl * 0.3]) pb.add(G.xf(rbox(tw + 0.03, th + 0.02, 0.04, 0.012), tx, Rl.y0 - 0.02, fz + dz), 0x1b1c1d, { noise: 0 });
      sb.add(G.xf(G.cyl(0.05, 0.05, 12), tx + 0.1 * sc, Rl.y0 + th / 2 + 0.01, fz), 0x2a2a2a, { noise: 0 });
      const bx = Rl.x + 0.06 + 0.24 * sc;
      pb.add(G.xf(rbox(0.46 * sc, th * 0.9, Math.min(0.7, tl), 0.04), bx, Rl.y0 - 0.02, fz - tl * 0.15), 0x1f2022, { noise: 0.05 });
      if (big) sb.add(G.xf(G.cylZ(0.11 * (R / 0.5), Math.min(0.9, tl), 14), bx + 0.04, Rl.y0 - th * 0.6, fz + tl * 0.2), 0x8d9194, { noise: 0.05 });
    } else {
      // van: a small tank tucked under the floor
      sb.add(G.xf(rbox(0.5, 0.22, 0.6, 0.08), tx + 0.1, Rl.y0 - 0.08, fz), 0x2a2b2c, { noise: 0.05 });
    }
  }
  // wheel arches over the front wheels, mudguards and flaps over the rear
  for (const a of T.axles) {
    for (const sx of [-1, 1]) {
      if (!a.dual) {
        rb.add(archShell(R + 0.06, R + 0.095, 0.2, Math.PI - 0.2, T.tyreW + 0.12, sx * T.trackF / 2, R, a.z), dark, { noise: 0.04 });
      } else {
        const xm = (T.dualX[0] + T.dualX[1]) / 2, ww = T.dualX[1] - T.dualX[0] + T.tyreW + 0.08;
        rb.add(archShell(R + 0.07, R + 0.1, 0.35, Math.PI - 0.35, ww, sx * xm, R, a.z), dark, { noise: 0.04 });
      }
    }
  }
  {
    const rear = T.axles.filter((a) => a.dual), zA = rear[0].z, zB = rear[rear.length - 1].z;
    const xm = (T.dualX[0] + T.dualX[1]) / 2, ww = T.dualX[1] - T.dualX[0] + T.tyreW + 0.08;
    for (const sx of [-1, 1]) {
      if (rear.length > 1) rb.add(G.xf(rbox(ww, 0.03, zB - zA, 0.01), sx * xm, 2 * R + 0.085, (zA + zB) / 2), dark, { noise: 0.04 });
      rb.add(G.xf(rbox(ww - 0.04, 0.5 * (R / 0.5), 0.012, 0.004), sx * xm, 0.18 + 0.25 * (R / 0.5), zB + R + 0.16), 0x161616, { noise: 0.05 });
      // brackets to the chassis
      pb.add(G.xf(G.box(xm - Rl.x, 0.05, 0.05), sx * (Rl.x + xm) / 2, 2 * R + 0.06, zB + R * 0.6), 0x1b1c1d, { noise: 0 });
    }
  }
  // rear light bar, lenses and under-run bar
  {
    const ly = Rl.y0 - 0.06, lz = T.rearZ - 0.05;
    rb.add(G.xf(rbox(w - 0.16, 0.13, 0.09, 0.02), 0, ly, lz), 0x161718, { noise: 0 });
    for (const sx of [-1, 1]) {
      lensAdd('tail', G.xf(rbox(0.24, 0.09, 0.03, 0.012), sx * (w / 2 - 0.3), ly, lz + 0.045));
      lensAdd('amber', G.xf(rbox(0.1, 0.09, 0.03, 0.012), sx * (w / 2 - 0.13), ly, lz + 0.045));
      lensAdd('head', G.xf(rbox(0.08, 0.09, 0.03, 0.012), sx * (w / 2 - 0.5), ly, lz + 0.045));
      pb.add(G.xf(G.box(0.06, ly - 0.42 * (R / 0.5), 0.06), sx * Rl.x, (ly + 0.42 * (R / 0.5)) / 2, lz), 0x1b1c1d, { noise: 0 });
    }
    pb.add(G.xf(rbox(w - 0.36, 0.1, 0.1, 0.02), 0, 0.42 * (R / 0.5), T.rearZ - 0.03), 0x2d2f31, { noise: 0.04 });
    pb.add(G.xf(G.box(0.5, 0.1, 0.01), 0, ly - 0.14, lz + 0.05), 0xf2c418, { noise: 0 });
    pb.add(G.xf(G.box(0.4, 0.045, 0.004), 0, ly - 0.14, lz + 0.057), 0x202020, { noise: 0 });
  }
  // exhaust stack and air intake behind the big cab; a side exhaust on the small ones
  if (T.id === 'eight') {
    const ez = C.z1 + 0.085, ex = -(w / 2 - 0.16);
    root.add(new THREE.Mesh(G.xf(G.cyl(0.062, C.y1 + 0.2 - Rl.y1, 14), ex, (C.y1 + 0.2 + Rl.y1) / 2, ez), M.chrome));
    sb.add(G.xf(G.cyl(0.08, 0.9, 14), ex, C.y1 - 0.75, ez), 0x8c8f92, { noise: 0.08 });
    pb.add(G.xf(rbox(0.24, C.y1 + 0.1 - 1.15, 0.13, 0.05), w / 2 - 0.2, (C.y1 + 0.1 + 1.15) / 2, ez), cabCol, { noise: 0.03 });
    pb.add(G.xf(rbox(0.3, 0.1, 0.2, 0.04), w / 2 - 0.2, C.y1 + 0.12, ez), 0x1d1e20, { noise: 0 });
  } else {
    sb.add(G.xf(G.cylX(0.04, 0.5, 10), -(Rl.x + 0.3), Rl.y0 - 0.08, T.axles[1].z - R - 0.25), 0x707274, { noise: 0.05 });
  }
  // ---- tipper body, pivoting about the rear hinge
  const hinge = new THREE.Vector3(0, B.floor - 0.12, B.z1 - 0.22);
  const tip = new THREE.Group();
  tip.name = 'tipper';
  tip.position.copy(hinge);
  root.add(tip);
  const bb = new G.PartBuilder();
  const bl = B.z1 - B.z0, bzc = (B.z0 + B.z1) / 2, bw = B.w, F = B.floor, S = B.side;
  const T_ = (g, x, y, z) => G.xf(g, x - hinge.x, y - hinge.y, z - hinge.z);
  const bodyOpts = { dirt: 0.55, dirtY: F + 0.25, dirtRange: 0.35, noise: 0.05 };
  bb.add(T_(G.box(bw - 0.06, 0.06, bl), 0, F - 0.03, bzc), bodyCol, { dirt: 0.8, dirtY: F + 0.1, dirtRange: 0.1, noise: 0.06 });
  // subframe and cross bearers
  for (const sx of [-1, 1]) bb.add(T_(rbox(0.1, F - 0.06 - Rl.y1, bl - 0.2, 0.012), sx * Rl.x, (F - 0.06 + Rl.y1) / 2, bzc + 0.05), 0x1b1c1d, { noise: 0.04 });
  for (let z = B.z0 + 0.2; z < B.z1; z += 0.55) bb.add(T_(G.box(bw - 0.1, 0.08, 0.07), 0, F - 0.1, z), bodyCol, { noise: 0.05, dirt: 0.5, dirtY: F, dirtRange: 0.2 });
  // sides with pressed ribs, top and bottom rails
  const nRib = Math.max(3, Math.round(bl / 0.62));
  for (const sx of [-1, 1]) {
    bb.add(T_(G.box(0.04, S + 0.06, bl), sx * (bw / 2 - 0.02), F + S / 2 - 0.03, bzc), bodyCol, bodyOpts);
    bb.add(T_(rbox(0.1, 0.1, bl + 0.02, 0.03), sx * (bw / 2 - 0.03), F + S, bzc), bodyCol, { noise: 0.04 });
    bb.add(T_(rbox(0.07, 0.13, bl, 0.02), sx * (bw / 2 - 0.0), F - 0.02, bzc), bodyCol, bodyOpts);
    if (T.id === 'van') {
      for (const f of [0.35, 0.68]) bb.add(T_(rbox(0.03, 0.03, bl - 0.08, 0.01), sx * (bw / 2 + 0.005), F + S * f, bzc), bodyCol, { noise: 0.03 });
    } else {
      for (let i = 0; i < nRib; i++) {
        const z = B.z0 + 0.3 + (i * (bl - 0.6)) / (nRib - 1);
        bb.add(T_(rbox(0.05, S - 0.1, 0.08, 0.015), sx * (bw / 2 + 0.01), F + S / 2, z), bodyCol, bodyOpts);
      }
    }
  }
  // headboard with ribs and a canopy over the back of the cab
  const Hh = B.head;
  bb.add(T_(G.box(bw, Hh + 0.06, 0.05), 0, F + Hh / 2 - 0.03, B.z0 + 0.025), bodyCol, bodyOpts);
  bb.add(T_(rbox(bw + 0.02, 0.08, 0.1, 0.025), 0, F + Hh, B.z0 + 0.03), bodyCol, { noise: 0.04 });
  for (let i = 0; i < 4; i++) bb.add(T_(rbox(0.07, Hh - 0.12, 0.05, 0.015), (i - 1.5) * bw * 0.27, F + Hh / 2, B.z0 - 0.02), bodyCol, bodyOpts);
  if (T.id !== 'van') {
    const cl = T.id === 'eight' ? 0.5 : 0.32;
    bb.add(T_(rbox(bw - 0.72, 0.035, cl, 0.012), 0, F + Hh + 0.02, B.z0 - cl / 2 + 0.02), bodyCol, { noise: 0.04 });
  } else {
    // ladder-style cab guard above the low headboard
    for (let i = 0; i < 6; i++) bb.add(T_(G.cyl(0.015, 0.4, 6), (i - 2.5) * bw * 0.17, F + Hh + 0.2, B.z0 + 0.03), 0x2a2b2c, { noise: 0 });
    bb.add(T_(rbox(bw - 0.1, 0.04, 0.04, 0.012), 0, F + Hh + 0.4, B.z0 + 0.03), 0x2a2b2c, { noise: 0 });
  }
  // rear hinge brackets
  for (const sx of [-1, 1]) {
    bb.add(T_(G.box(0.08, 0.18, 0.24), sx * Rl.x, F - 0.14, B.z1 - 0.2), 0x1b1c1d, { noise: 0 });
    pb.add(G.xf(G.cylX(0.04, 0.14, 10), sx * Rl.x, hinge.y, hinge.z), 0x55585b, { noise: 0 });
  }
  // front ram (front-end tipping gear) between cab and headboard
  {
    const rz = (C.z1 + B.z0) / 2, r = Math.min(0.08, (B.z0 - C.z1) * 0.42);
    sb.add(G.xf(G.cyl(r, F - Rl.y1 + 0.2, 14), 0, Rl.y1 + (F - Rl.y1 + 0.2) / 2, rz), 0x404346, { noise: 0.04 });
    bb.add(T_(G.box(0.24, 0.16, 0.1), 0, F + 0.35, B.z0 - 0.04), 0x1b1c1d, { noise: 0 });
  }
  const bodyMesh = new THREE.Mesh(bb.build(), M.paint);
  tip.add(bodyMesh);
  // tailgate hinged at the top
  const gate = new THREE.Group();
  gate.position.set(0, F + S - hinge.y, B.z1 + 0.02 - hinge.z);
  tip.add(gate);
  {
    const tg = new G.PartBuilder();
    tg.add(G.xf(G.box(bw - 0.02, S + 0.04, 0.05), 0, -S / 2 - 0.02, 0), bodyCol, bodyOpts);
    for (const f of [0.3, 0.7]) tg.add(G.xf(rbox(bw - 0.12, 0.06, 0.05, 0.015), 0, -S * f, 0.03), bodyCol, { noise: 0.04 });
    for (const sx of [-1, 1]) {
      tg.add(G.xf(rbox(0.08, S + 0.06, 0.07, 0.02), sx * (bw / 2 - 0.04), -S / 2, 0.02), bodyCol, { noise: 0.04 });
      tg.add(G.xf(G.box(0.06, 0.08, 0.12), sx * (bw / 2 - 0.1), -S - 0.03, 0.03), 0x1b1c1d, { noise: 0 });
      tg.add(G.xf(G.cylX(0.03, 0.1, 8), sx * (bw / 2 - 0.08), 0, 0), 0x55585b, { noise: 0 });
    }
    gate.add(new THREE.Mesh(tg.build(), M.paint));
  }
  // load heap
  const heap = new HeapMesh(T, M.soil);
  heap.mesh.position.set(-hinge.x, -hinge.y, -hinge.z);
  tip.add(heap.mesh);
  // ---- merged meshes
  root.add(new THREE.Mesh(pb.build(), M.paint));
  root.add(new THREE.Mesh(sb.build(), M.steel));
  root.add(new THREE.Mesh(rb.build(), M.rubber));
  cabIn.add(new THREE.Mesh(G.merge(gb), M.glass));
  for (const k in lens) if (lens[k].length) cabIn.add(new THREE.Mesh(G.merge(lens[k]), M[k]));
  // ---- wheels (instanced: tyres and the visible rims)
  const wheels = [];
  for (const a of T.axles) {
    for (const sd of [-1, 1]) {
      if (a.dual) {
        wheels.push({ x: sd * T.dualX[0], z: a.z, side: sd, steer: 0, rim: false, off: 0 });
        wheels.push({ x: sd * T.dualX[1], z: a.z, side: sd, steer: 0, rim: true, off: 0 });
      } else wheels.push({ x: sd * T.trackF / 2, z: a.z, side: sd, steer: a.steer || 0, rim: true, off: 0 });
    }
  }
  const tyres = new THREE.InstancedMesh(tyreGeometry(R, T.tyreW, T.rimR), M.rubber, wheels.length);
  const rimCol = rng() < 0.5 ? 0xd4d6d6 : rng() < 0.5 ? 0xe9e9e4 : 0x8f9396;
  const rims = new THREE.InstancedMesh(rimGeometry(T, rimCol), M.paint, wheels.filter((w2) => w2.rim).length);
  for (const im of [tyres, rims]) { im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false; root.add(im); }
  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  heap.mesh.castShadow = false;
  // lens glows for the dark (shown by the lorry manager)
  const glows = { head: [], beacon: [] };
  for (const k of ['head', 'beacon']) {
    for (const p of lamps[k]) {
      const sp = glow(k === 'head' ? 0xfff2d8 : 0xff9a20, k === 'head' ? 0.95 : 0.75);
      sp.position.copy(p);
      cabIn.add(sp);
      glows[k].push(sp);
    }
  }
  return { root, cab: cabG, tip, gate, heap, wheels, tyres, rims, glows, colors: { cab: cabCol, body: bodyCol } };
}

// ---------------------------------------------------------------------------------------- heap
// Load in the body as a small heightfield over the floor: what lands is added where it lands, then
// slides until no slope is steeper than the angle of repose. What would rise above a wall spills.
export class HeapMesh {
  constructor(T, mat) {
    const B = T.body, e = 0.07;
    this.x0 = -B.w / 2 + e; this.x1 = B.w / 2 - e;
    this.z0 = B.z0 + e + 0.03; this.z1 = B.z1 - e;
    this.floor = B.floor;
    this.side = B.side;
    this.head = B.head;
    this.nx = Math.max(6, Math.round((this.x1 - this.x0) / 0.24));
    this.nz = Math.max(10, Math.round((this.z1 - this.z0) / 0.26));
    this.dx = (this.x1 - this.x0) / this.nx;
    this.dz = (this.z1 - this.z0) / this.nz;
    const n = this.nx * this.nz;
    this.h = new Float32Array(n);
    this.col = new Float32Array(n * 3);
    this.vol = [0, 0, 0, 0];
    this.maxDiff = Math.tan((34 * Math.PI) / 180) * Math.min(this.dx, this.dz);
    this.active = 0;
    this.dirty = false;
    const vx = this.nx + 1, vz = this.nz + 1;
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(vx * vz * 3), colA = new Float32Array(vx * vz * 3), uv = new Float32Array(vx * vz * 2);
    for (let j = 0; j < vz; j++) for (let i = 0; i < vx; i++) {
      const k = j * vx + i;
      pos[k * 3] = this.x0 + i * this.dx; pos[k * 3 + 1] = this.floor - 0.05; pos[k * 3 + 2] = this.z0 + j * this.dz;
      uv[k * 2] = pos[k * 3] * 0.9; uv[k * 2 + 1] = pos[k * 3 + 2] * 0.9;
    }
    const idx = [];
    for (let j = 0; j < this.nz; j++) for (let i = 0; i < this.nx; i++) {
      const a = j * vx + i, b = a + 1, c = a + vx, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    g.setIndex(idx);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(colA, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.computeVertexNormals();
    this.geo = g;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.visible = false;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  get volume() { return this.vol[0] + this.vol[1] + this.vol[2] + this.vol[3]; }
  get mass() { let m = 0; for (let i = 0; i < 4; i++) m += this.vol[i] * DENSITY[i]; return m; }

  cellAt(lx, lz) {
    const i = clamp(Math.floor((lx - this.x0) / this.dx), 0, this.nx - 1), j = clamp(Math.floor((lz - this.z0) / this.dz), 0, this.nz - 1);
    return j * this.nx + i;
  }

  heightAt(lx, lz) { return this.h[this.cellAt(lx, lz)]; }

  add(lx, lz, v, type, color) {
    const c = this.cellAt(lx, lz), a = this.dx * this.dz;
    const h0 = this.h[c], dh = v / a;
    const w = h0 + dh > 1e-6 ? dh / (h0 + dh) : 1;
    for (let k = 0; k < 3; k++) this.col[c * 3 + k] = this.col[c * 3 + k] * (1 - w) + color[k] * w;
    this.h[c] = h0 + dh;
    this.vol[type] += v;
    this.active = 2;
    this.dirty = true;
  }

  // slide material down slopes steeper than repose; returns spilt [{lx, lz, v}] where it went over a wall
  relax(iters = 4) {
    if (this.active <= 0) return null;
    const nx = this.nx, nz = this.nz, h = this.h, col = this.col, md = this.maxDiff;
    let moved = 0, spill = null;
    const move = (a, b, amt) => {
      const w = h[b] + amt > 1e-6 ? amt / (h[b] + amt) : 1;
      for (let k = 0; k < 3; k++) col[b * 3 + k] = col[b * 3 + k] * (1 - w) + col[a * 3 + k] * w;
      h[a] -= amt; h[b] += amt;
      moved += amt;
    };
    for (let it = 0; it < iters; it++) {
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const a = j * nx + i;
        if (i + 1 < nx) { const b = a + 1, d = h[a] - h[b]; if (d > md) move(a, b, (d - md) * 0.45); else if (-d > md) move(b, a, (-d - md) * 0.45); }
        if (j + 1 < nz) { const b = a + nx, d = h[a] - h[b]; if (d > md) move(a, b, (d - md) * 0.45); else if (-d > md) move(b, a, (-d - md) * 0.45); }
      }
    }
    // over the walls: the wall top acts as a neighbour that keeps nothing above it
    const area = this.dx * this.dz;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const edgeX = i === 0 || i === nx - 1, edgeZ = j === 0 || j === nz - 1;
      if (!edgeX && !edgeZ) continue;
      const a = j * nx + i, top = j === 0 ? this.head : this.side;
      const over = h[a] - top - md * 0.5;
      if (over <= 0.002) continue;
      const v = over * 0.5 * area;
      h[a] -= over * 0.5;
      // the volume leaves over the nearest wall: a side, the headboard or the tailgate
      const lx = i === 0 ? this.x0 - 0.15 : i === nx - 1 ? this.x1 + 0.15 : this.x0 + (i + 0.5) * this.dx;
      const lz = edgeX ? this.z0 + (j + 0.5) * this.dz : j === 0 ? this.z0 - 0.2 : this.z1 + 0.2;
      (spill || (spill = [])).push({ lx, lz, ly: this.floor + top + 0.05, v, c: [col[a * 3], col[a * 3 + 1], col[a * 3 + 2]] });
      moved += over;
    }
    if (spill) {
      // take the spilt volume off the totals in proportion
      let sv = 0;
      for (const s of spill) sv += s.v;
      const tot = this.volume;
      if (tot > 1e-9) { const f = Math.max(0, 1 - sv / tot); for (let k = 0; k < 4; k++) this.vol[k] *= f; }
    }
    if (moved < 1e-5) this.active--; else { this.active = 2; this.dirty = true; }
    return spill;
  }

  clear() {
    this.h.fill(0);
    this.vol = [0, 0, 0, 0];
    this.dirty = true;
    this.active = 0;
  }

  updateMesh() {
    if (!this.dirty) return;
    this.dirty = false;
    const nx = this.nx, nz = this.nz, vx = nx + 1, h = this.h, col = this.col;
    const pos = this.geo.attributes.position.array, ca = this.geo.attributes.color.array;
    let any = false;
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= vx - 1; i++) {
      let s = 0, n = 0, r = 0, gg = 0, b = 0, mx = 0;
      for (let dj = -1; dj <= 0; dj++) for (let di = -1; di <= 0; di++) {
        const ci = i + di, cj = j + dj;
        if (ci < 0 || cj < 0 || ci >= nx || cj >= nz) continue;
        const c = cj * nx + ci, hc = h[c];
        s += hc; n++;
        mx = Math.max(mx, hc);
        const wgt = hc + 0.001;
        r += col[c * 3] * wgt; gg += col[c * 3 + 1] * wgt; b += col[c * 3 + 2] * wgt;
      }
      const hv = s / n, k = j * vx + i, wsum = s + n * 0.001;
      // sunk slightly so the floor trims the thin edge of the pile into a smooth outline
      pos[k * 3 + 1] = this.floor - 0.015 + hv;
      if (mx >= 0.004) any = true;
      ca[k * 3] = r / wsum; ca[k * 3 + 1] = gg / wsum; ca[k * 3 + 2] = b / wsum;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
    this.geo.computeVertexNormals();
    this.mesh.visible = any;
  }

  serialize() {
    // an empty body has nothing worth keeping (restore leaves a fresh heap empty)
    if (!this.vol.some((v) => v > 1e-5) && !this.h.some((v) => v > 5e-4)) return null;
    return { h: Array.from(this.h, (v) => Math.round(v * 1000) / 1000), c: Array.from(this.col, (v) => Math.round(v * 1000) / 1000), v: this.vol.map((v) => Math.round(v * 10000) / 10000) };
  }

  restore(s) {
    if (!s || !s.h || s.h.length !== this.h.length) return;
    this.h.set(s.h);
    if (s.c && s.c.length === this.col.length) this.col.set(s.c);
    this.vol = (s.v || [0, 0, 0, 0]).slice(0, 4);
    this.dirty = true;
    this.active = 2;
  }
}

// ---------------------------------------------------------------------------------------- planner
// Hybrid A*: states are continuous poses filed in (cell, heading) bins; moves are short arcs at a
// few steering angles, forwards or in reverse. The truck's outline is a row of circles checked
// against a clearance map (distance to the nearest building, fence, hole, bank or water).
class Planner {
  constructor(game, T, start, goals, opts = {}) {
    this.game = game;
    this.T = T;
    this.goals = goals;
    this.start = start;
    const t = game.terrain, cell = (this.cell = 0.75);
    // footprint circles
    const fp = footprint(T);
    this.r = fp.r;
    this.circ = fp.circ;
    // region: around start and goals
    let x0 = start.x, x1 = start.x, z0 = start.z, z1 = start.z;
    for (const gl of goals) { x0 = Math.min(x0, gl.x); x1 = Math.max(x1, gl.x); z0 = Math.min(z0, gl.z); z1 = Math.max(z1, gl.z); }
    const pad = opts.pad ?? 26, lim = (t.N / 2) * t.cell - 4;
    this.x0 = Math.max(-lim, x0 - pad); this.z0 = Math.max(-lim, z0 - pad);
    const X1 = Math.min(lim, x1 + pad), Z1 = Math.min(lim, z1 + pad);
    this.nx = Math.ceil((X1 - this.x0) / cell) + 1;
    this.nz = Math.ceil((Z1 - this.z0) / cell) + 1;
    this.NH = 40;
    this.avoid = opts.avoid || []; // circles to keep clear of: [{x, z, r}]
    this.relaxed = !!opts.relaxed; // a lorry can drive over loose spoil and small banks if it must
    this._grid();
    this.kmax = 1 / T.Rmin;
    this.L = 1.35;
    this.open = new Heap();
    this.closed = new Uint8Array(this.nx * this.nz * this.NH);
    this.nodes = 0;
    this.result = null;
    this.status = 'running';
    const s = { x: start.x, z: start.z, th: start.th, g: 0, dir: start.dir || 1, k: 0, parent: null };
    s.f = this._h(s);
    this.open.push(s);
  }

  _grid() {
    const game = this.game, t = game.terrain, st = game.statics, nx = this.nx, nz = this.nz, cell = this.cell;
    const n = nx * nz, hs = new Float32Array(n), occ = new Uint8Array(n);
    const wl = t.waterLevel;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) hs[j * nx + i] = t.heightAt(this.x0 + i * cell, this.z0 + j * cell);
    const lim = (t.N / 2) * t.cell - 3;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i, x = this.x0 + i * cell, z = this.z0 + j * cell, h = hs[k];
      let b = Math.abs(x) > lim || Math.abs(z) > lim || h < wl + 0.12;
      if (!b) {
        let md = 0;
        if (i > 0) md = Math.max(md, Math.abs(h - hs[k - 1]));
        if (i < nx - 1) md = Math.max(md, Math.abs(h - hs[k + 1]));
        if (j > 0) md = Math.max(md, Math.abs(h - hs[k - nx]));
        if (j < nz - 1) md = Math.max(md, Math.abs(h - hs[k + nx]));
        b = md > (this.relaxed ? 0.75 : 0.36) * cell;
      }
      if (!b && st) b = st.inside(x, h + 0.45, z, cell * 0.5, false) || st.inside(x, h + 1.7, z, cell * 0.5, false);
      occ[k] = b ? 1 : 0;
    }
    // big loose things on the ground
    const props = this.relaxed ? null : game.props;
    const fps = props ? props.footprints() : [];
    if (game.yard) fps.push(...game.yard.footprints());
    for (const fp of fps) {
      if (fp.hx < 0.25 && fp.hz < 0.25) continue;
      const rr = Math.hypot(fp.hx, fp.hz) + 0.2;
      const i0 = Math.max(0, Math.floor((fp.x - rr - this.x0) / cell)), i1 = Math.min(nx - 1, Math.ceil((fp.x + rr - this.x0) / cell));
      const j0 = Math.max(0, Math.floor((fp.z - rr - this.z0) / cell)), j1 = Math.min(nz - 1, Math.ceil((fp.z + rr - this.z0) / cell));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const dx = this.x0 + i * cell - fp.x, dz = this.z0 + j * cell - fp.z;
        const lx = dx * fp.c - dz * fp.s, lz = dx * fp.s + dz * fp.c;
        if (Math.abs(lx) < fp.hx + 0.25 && Math.abs(lz) < fp.hz + 0.25) occ[j * nx + i] = 1;
      }
    }
    // clearance: chamfer distance (in cells) to the nearest blocked cell
    const d = new Float32Array(n);
    for (let k = 0; k < n; k++) d[k] = occ[k] ? 0 : 1e6;
    const D = 1.4142;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      let v = d[k];
      if (i > 0) v = Math.min(v, d[k - 1] + 1);
      if (j > 0) { v = Math.min(v, d[k - nx] + 1); if (i > 0) v = Math.min(v, d[k - nx - 1] + D); if (i < nx - 1) v = Math.min(v, d[k - nx + 1] + D); }
      d[k] = v;
    }
    for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) {
      const k = j * nx + i;
      let v = d[k];
      if (i < nx - 1) v = Math.min(v, d[k + 1] + 1);
      if (j < nz - 1) { v = Math.min(v, d[k + nx] + 1); if (i < nx - 1) v = Math.min(v, d[k + nx + 1] + D); if (i > 0) v = Math.min(v, d[k + nx - 1] + D); }
      d[k] = v;
    }
    for (let k = 0; k < n; k++) d[k] *= cell;
    this.dist = d;
    this.hs = hs;
  }

  // clearance of the truck at a pose: <0 means a collision
  clearance(x, z, th) {
    const s = Math.sin(th), c = Math.cos(th), nx = this.nx, cell = this.cell;
    // the first few metres from where it stands are drivable whatever is heaped around the wheels
    const st = this.start, near = (x - st.x) ** 2 + (z - st.z) ** 2 < 16;
    let worst = 1e9;
    for (const lz of this.circ) {
      const wx = x + lz * s, wz = z + lz * c;
      const i = Math.round((wx - this.x0) / cell), j = Math.round((wz - this.z0) / cell);
      if (i < 0 || j < 0 || i >= nx || j >= this.nz) return -1;
      if (!near) worst = Math.min(worst, this.dist[j * nx + i] - this.r - cell * 0.55);
      for (const a of this.avoid) {
        const dx = wx - a.x, dz = wz - a.z;
        worst = Math.min(worst, Math.sqrt(dx * dx + dz * dz) - a.r - this.r);
      }
    }
    return worst;
  }

  _h(s) {
    let best = 1e9;
    for (const g of this.goals) {
      const d = Math.hypot(s.x - g.x, s.z - g.z), da = Math.abs(wrapAngle(s.th - g.th));
      best = Math.min(best, d * 1.25 + da * this.T.Rmin * 0.35);
    }
    return best;
  }

  _goal(s) {
    for (const g of this.goals) if (Math.hypot(s.x - g.x, s.z - g.z) < 0.8 && Math.abs(wrapAngle(s.th - g.th)) < 0.2) return g;
    return null;
  }

  _key(x, z, th) {
    const i = Math.round((x - this.x0) / this.cell), j = Math.round((z - this.z0) / this.cell);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return -1;
    const hb = ((Math.round((th / TAU) * this.NH) % this.NH) + this.NH) % this.NH;
    return (j * this.nx + i) * this.NH + hb;
  }

  step(budget = 3000) {
    if (this.status !== 'running') return this.status;
    const open = this.open, L = this.L, kmax = this.kmax;
    const steers = [-1, -0.5, 0, 0.5, 1];
    while (budget-- > 0) {
      const n = open.pop();
      if (!n) { this.status = 'failed'; return this.status; }
      const key = this._key(n.x, n.z, n.th);
      if (key < 0 || this.closed[key]) continue;
      this.closed[key] = 1;
      this.nodes++;
      const g = this._goal(n);
      if (g) { this.result = n; this.goal = g; this.status = 'found'; return this.status; }
      if (this.nodes > 70000) { this.status = 'failed'; return this.status; }
      for (const dir of [1, -1]) {
        for (const sk of steers) {
          const k = sk * kmax;
          let x = n.x, z = n.z, th = n.th, ok = true, clr = 1e9;
          for (let sub = 0; sub < 3; sub++) {
            const ds = (L / 3) * dir, tm = th + k * ds * 0.5;
            x += -Math.sin(tm) * ds; z += -Math.cos(tm) * ds; th += k * ds;
            const c = this.clearance(x, z, th);
            if (c < 0) { ok = false; break; }
            clr = Math.min(clr, c);
          }
          if (!ok) continue;
          const kk = this._key(x, z, th);
          if (kk < 0 || this.closed[kk]) continue;
          let cost = L * (dir < 0 ? 1.7 : 1) + Math.abs(sk) * 0.08;
          if (dir !== n.dir) cost += 5;
          if (clr < 1.2) cost += (1.2 - clr) * 0.9;
          const s = { x, z, th, g: n.g + cost, dir, k, parent: n };
          s.f = s.g + this._h(s);
          open.push(s);
        }
      }
    }
    return this.status;
  }

  // dense list of poses from start to goal, with the driving direction and curvature of each
  path() {
    const chain = [];
    for (let n = this.result; n; n = n.parent) chain.push(n);
    chain.reverse();
    const out = [{ x: chain[0].x, z: chain[0].z, th: chain[0].th, dir: chain[1] ? chain[1].dir : 1, k: 0 }];
    for (let i = 1; i < chain.length; i++) {
      const p = chain[i - 1], n = chain[i];
      let x = p.x, z = p.z, th = p.th;
      for (let sub = 0; sub < 3; sub++) {
        const ds = (this.L / 3) * n.dir, tm = th + n.k * ds * 0.5;
        x += -Math.sin(tm) * ds; z += -Math.cos(tm) * ds; th += n.k * ds;
        out.push({ x, z, th, dir: n.dir, k: n.k });
      }
    }
    return out;
  }
}

class Heap {
  constructor() { this.a = []; }
  push(n) {
    const a = this.a;
    a.push(n);
    let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (a[p].f <= a[i].f) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop() {
    const a = this.a;
    if (!a.length) return null;
    const top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l].f < a[m].f) m = l;
        if (r < a.length && a[r].f < a[m].f) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

// smooth a polyline into dense poses (centripetal Catmull-Rom), spacing ~0.5 m
function routePoses(pts) {
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], 0, p[1])), false, 'centripetal');
  const len = curve.getLength(), n = Math.max(2, Math.ceil(len / 0.5));
  const out = [];
  const a = new THREE.Vector3(), tg = new THREE.Vector3();
  for (let i = 0; i <= n; i++) {
    curve.getPointAt(i / n, a);
    curve.getTangentAt(i / n, tg);
    out.push({ x: a.x, z: a.z, th: Math.atan2(-tg.x, -tg.z), dir: 1, k: 0 });
  }
  for (let i = 1; i < out.length - 1; i++) out[i].k = wrapAngle(out[i + 1].th - out[i - 1].th) / 1.0;
  return out;
}

// ---------------------------------------------------------------------------------------- truck
const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _m = new THREE.Matrix4(), _s1 = new THREE.Vector3(1, 1, 1);
const _mi = new THREE.Matrix4();

export class TruckSystem {
  constructor(game, saved = null) {
    this.game = game;
    this.scene = game.scene;
    this.t = game.terrain;
    this.state = 'away';
    this.timer = saved ? 6 : 22; // first lorry shows up soon after the start
    this.trips = saved?.trips || 0;
    this.tonnes = saved?.tonnes || 0;
    this.items = saved?.items || 0;
    this.truck = null;
    this.called = false;
    this.mode = 'auto'; // auto: the next tipper turns up on its own · call: only when sent for · off: none come
    this._hornPrev = false;
    this._lastHorn = -10;
    this.time = 0;
    this.audio = { on: false, x: 0, y: 0, z: 0, rpm: 0, load: 0, reversing: false, events: [], caught: 0, fill: 0 };
    const route = game.info.truckEntry;
    this.route = route && route.length > 1 ? routePoses(route) : null;
    if (saved && saved.state && this.route) this._restore(saved);
  }

  // ---------------------------------------------------------------- truck instance
  _spawn(type, pose, colorsSeed) {
    this._despawn();
    const T = type;
    const seed0 = colorsSeed ?? 1 + Math.floor(Math.random() * 1e6);
    let seed = seed0;
    const rng = () => { seed = (seed * 16807) % 2147483647; return (seed % 10000) / 10000; };
    const model = buildTruckModel(T, rng);
    this.scene.add(model.root);
    const B = T.body;
    const tr = {
      T, model, seed: seed0, x: pose.x, z: pose.z, th: pose.th, y: 0, pitch: 0, roll: 0,
      v: 0, dist: 0, steer: 0, k: 0, dir: 1, acc: 0, cabPitch: 0, cabRoll: 0,
      path: null, pi: 0, ps: 0, wait: 0, settled: false,
      boxes: [], kin: null,
    };
    tr.heap = model.heap;
    this.truck = tr;
    // collision boxes in truck coordinates (centre + half sizes)
    const C = T.cab, Rl = T.rail, w = B.w;
    const L = [
      { x: 0, y: (C.y0 + C.y1) / 2, z: (C.z0 + C.z1) / 2, hx: C.w / 2, hy: (C.y1 - C.y0) / 2, hz: (C.z1 - C.z0) / 2 }, // cab
      { x: 0, y: (T.bumper[0] + C.y0) / 2, z: T.bumperZ + 0.5, hx: C.w / 2, hy: (C.y0 - T.bumper[0]) / 2, hz: 0.5 }, // nose
      { x: 0, y: (Rl.y0 * 0.6 + B.floor) / 2, z: (B.z0 + B.z1) / 2, hx: w / 2, hy: (B.floor - Rl.y0 * 0.6) / 2, hz: (B.z1 - B.z0) / 2 }, // chassis + floor
      { x: -w / 2 + 0.05, y: B.floor + B.side / 2, z: (B.z0 + B.z1) / 2, hx: 0.05, hy: B.side / 2, hz: (B.z1 - B.z0) / 2 }, // left side
      { x: w / 2 - 0.05, y: B.floor + B.side / 2, z: (B.z0 + B.z1) / 2, hx: 0.05, hy: B.side / 2, hz: (B.z1 - B.z0) / 2 }, // right side
      { x: 0, y: B.floor + B.head / 2, z: B.z0 + 0.05, hx: w / 2, hy: B.head / 2, hz: 0.05 }, // headboard
      { x: 0, y: B.floor + B.side / 2, z: B.z1 - 0.03, hx: w / 2, hy: B.side / 2, hz: 0.05 }, // tailgate
      { x: 0, y: T.R, z: (T.axles[0].z + T.rearZ) / 2, hx: T.dualX[1] + T.tyreW / 2, hy: T.R, hz: (T.rearZ - T.axles[0].z) / 2 + T.R }, // wheels
    ];
    tr.local = L;
    const st = this.game.statics;
    if (st && st.addDynamic) for (const b of L) tr.boxes.push(st.addDynamic({ kind: 'box', x: 0, y: -100, z: 0, hx: b.hx, hy: b.hy, hz: b.hz, ry: 0, tag: 'truck' }));
    const ph = this.game.physics;
    if (ph && ph.addKinematic) tr.kin = ph.addKinematic(L.slice(0, 7));
    this._pose(true);
    this.audio.events.push('spawn');
    return tr;
  }

  _despawn() {
    const tr = this.truck;
    if (!tr) return;
    this.scene.remove(tr.model.root);
    tr.model.root.traverse((o) => { if (o.isSprite) o.material.dispose(); else if (o.geometry) o.geometry.dispose(); });
    this._lightPool(0);
    const st = this.game.statics;
    if (st && st.removeDynamic) for (const b of tr.boxes) st.removeDynamic(b);
    if (tr.kin) this.game.physics.removeKinematic(tr.kin);
    this.truck = null;
  }

  // fit the truck to the ground under its wheels and update everything that follows its pose
  _pose(snap = false, dt = 1 / 60) {
    const tr = this.truck, T = tr.T, t = this.t;
    const s = Math.sin(tr.th), c = Math.cos(tr.th);
    // ground height under each axle side
    let sz = 0, szz = 0, sh = 0, szh = 0, n = 0, hl = 0, hr = 0, nl = 0, nr = 0;
    const W = tr.model.wheels;
    for (const w of W) {
      const wx = tr.x + w.x * c + w.z * s, wz = tr.z - w.x * s + w.z * c;
      w.g = t.heightAt(wx, wz);
      sz += w.z; szz += w.z * w.z; sh += w.g; szh += w.z * w.g; n++;
      if (w.side < 0) { hl += w.g; nl++; } else { hr += w.g; nr++; }
    }
    const den = n * szz - sz * sz;
    const slopeZ = den > 1e-6 ? (n * szh - sz * sh) / den : 0;
    const h0 = (sh - slopeZ * sz) / n;
    const half = T.dualX[1] + T.trackF / 2;
    const slopeX = (hr / Math.max(1, nr) - hl / Math.max(1, nl)) / Math.max(1, half);
    const pitch = Math.atan(-slopeZ), roll = Math.atan(slopeX);
    if (snap) { tr.y = h0; tr.pitch = pitch; tr.roll = roll; } else {
      const k = 1 - Math.exp(-dt * 9), ka = 1 - Math.exp(-dt * 6);
      tr.y += (h0 - tr.y) * k; tr.pitch += (pitch - tr.pitch) * ka; tr.roll += (roll - tr.roll) * ka;
    }
    const root = tr.model.root;
    root.position.set(tr.x, tr.y, tr.z);
    root.rotation.set(tr.pitch, tr.th, tr.roll, 'YXZ');
    root.updateMatrixWorld(true);
    tr.inv = (tr.inv || new THREE.Matrix4()).copy(root.matrixWorld).invert();
    // wheels: suspension travel to the ground, steering and rolling
    for (const w of W) {
      const plane = tr.y + slopeZ * w.z + slopeX * w.x;
      w.off += (clamp(w.g - plane, -0.12, 0.1) - w.off) * (snap ? 1 : 1 - Math.exp(-dt * 20));
    }
    this._wheels();
    // cab sways a little on its suspension when braking and accelerating
    tr.cabPitch += (-tr.acc * 0.01 - tr.cabPitch) * (1 - Math.exp(-dt * 4));
    tr.model.cab.rotation.x = clamp(tr.cabPitch, -0.025, 0.025);
    // collision shapes follow
    const st = this.game.statics;
    if (st && st.setDynamicPose) {
      tr.local.forEach((b, i) => {
        _v.set(b.x, b.y, b.z).applyMatrix4(root.matrixWorld);
        st.setDynamicPose(tr.boxes[i], _v.x, _v.y, _v.z, tr.th);
      });
    }
    if (tr.kin) {
      root.getWorldQuaternion(_q);
      this.game.physics.moveKinematic(tr.kin, root.position, _q, snap);
    }
  }

  _wheels() {
    const tr = this.truck, T = tr.T, W = tr.model.wheels, R = T.R;
    const spin = -tr.dist / R;
    let ri = 0;
    W.forEach((w, i) => {
      // Ackermann-ish steering from the path curvature: each steered axle points at the turn centre
      const st = w.steer ? Math.atan(-w.z * tr.k) * (w.steer < 1 ? 0.92 : 1) : 0;
      _e.set(0, st, 0, 'YXZ');
      _q.setFromEuler(_e);
      if (w.side < 0) _q.multiply(_qFlip);
      _qs.setFromAxisAngle(_ax, w.side < 0 ? -spin : spin);
      _q.multiply(_qs);
      _m.compose(_v.set(w.x, R + w.off, w.z), _q, _s1);
      tr.model.tyres.setMatrixAt(i, _m);
      if (w.rim) tr.model.rims.setMatrixAt(ri++, _m);
    });
    tr.model.tyres.instanceMatrix.needsUpdate = true;
    tr.model.rims.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------------- loading
  // particles falling into the body join the heap
  catch(x, y, z, vol, type) {
    const tr = this.truck;
    if (!tr || this.state !== 'loading') return false;
    const dx = x - tr.x, dz = z - tr.z;
    if (dx * dx + dz * dz > 100) return false;
    _v.set(x, y, z).applyMatrix4(tr.inv);
    const H = tr.heap;
    if (_v.x < H.x0 || _v.x > H.x1 || _v.z < H.z0 || _v.z > H.z1) return false;
    const top = H.floor + H.heightAt(_v.x, _v.z);
    if (_v.y > top + 0.03 || _v.y < H.floor - 0.6) return false;
    // the heap is drawn with the soil texture over the palette colour, like the load in a bucket
    const cols = (this.game.env && this.game.env.soilColors) || this.game.particles.colors;
    H.add(_v.x, _v.z, vol, type, cols[type] || cols[0]);
    this.audio.caught += vol;
    this._lastLoad = this.time;
    return true;
  }

  // ---------------------------------------------------------------- control
  setMode(m) {
    if (m === this.mode) return;
    this.mode = m;
    // sent for in on-call mode: the lorry is already on its way, so it keeps coming
    if (m !== 'call' && this.state === 'away') this.called = false;
  }

  call() {
    const s = this.state;
    if (s === 'away' && !this._wanted()) { this._toast('🚚 Tipper lorries come to be loaded by an excavator or a loader.'); return; }
    if (s === 'waiting') return this._plan('in');
    if (s === 'loading') return this._leave(true);
    if (s === 'arriving') { this.called = true; this._toast('The tipper will come straight in when it gets here.'); return; }
    if (s === 'away') {
      if (!this.route) return;
      if (this.mode === 'off') { this._toast('Tipper lorries are switched off (Settings → Gameplay).'); return; }
      if (this.mode === 'call' && !this.called) {
        this.called = true;
        this.timer = Math.min(this.timer, 12);
        this._toast(`A tipper is on its way: about ${Math.max(1, Math.round(this.timer))} s.`);
        return;
      }
      this._toast(`Next tipper is ${Math.max(1, Math.round(this.timer))} s away.`);
      return;
    }
    if (s === 'approach' || s === 'planning') this._toast('The tipper is on its way in.');
  }

  _toast(msg, ms = 3200) { this.game.hud && this.game.hud.toast(msg, ms); }

  // a dozer, crane or dumper can't fill a lorry: none are sent for it
  _wanted() { return !this.game.canLoadLorries || this.game.canLoadLorries(); }

  _typeForMachine() { return truckTypeFor(this.game.ex.spec.klass); }

  _plan(why, relaxed = false) {
    const tr = this.truck;
    if (!tr) return;
    const ex = this.game.ex, T = tr.T, sp = ex.spec;
    // keep clear of the machine's tail swing, and of the attachment if it hangs low
    const rMachine = sp.house.tail + 0.35;
    const avoid = [{ x: ex.p.x, z: ex.p.z, r: rMachine }];
    const low = this._lowTool(T);
    for (let k = 0; k < low.length; k += 2) avoid.push({ x: low[k], z: low[k + 1], r: 0.7 });
    {
      // the machine may have crept up on the lorry (or the bucket be over it): where it stands now must count as clear
      const fp = footprint(T), s = Math.sin(tr.th), c = Math.cos(tr.th);
      for (const a of avoid) {
        let dmin = 1e9;
        for (const lz of fp.circ) dmin = Math.min(dmin, Math.hypot(tr.x + lz * s - a.x, tr.z + lz * c - a.z));
        a.r = Math.max(0, Math.min(a.r, dmin - fp.r - 0.1));
      }
    }
    let goals = [];
    if (why === 'in') {
      // spots alongside the machine, beyond the tail swing and within reach of the bucket
      const hw = halfWidth(T);
      const d = rMachine + hw + 0.3 + 0.25;
      const reach = (sp.boom.len + sp.stick.len) * 1.02 + (sp.bucketR || 1) * 0.6;
      const zb = (T.body.z0 + T.body.z1) / 2;
      const base = ex.yaw + ex.q.swing;
      const rels = [Math.PI / 2, -Math.PI / 2, (2 * Math.PI) / 3, (-2 * Math.PI) / 3, Math.PI / 3, -Math.PI / 3, (5 * Math.PI) / 6, (-5 * Math.PI) / 6, Math.PI];
      for (const rel of rels) {
        if (d + hw * 0.2 > reach) break;
        const a = base + rel;
        const cx = ex.p.x - Math.sin(a) * d, cz = ex.p.z - Math.cos(a) * d;
        for (const th of [a + Math.PI / 2, a - Math.PI / 2]) {
          const ox = cx + -Math.sin(th) * zb, oz = cz + -Math.cos(th) * zb;
          if (!this._flatEnough(T, ox, oz, th)) continue;
          goals.push({ x: ox, z: oz, th: wrapAngle(th), rel });
        }
      }
      if (!goals.length) { this._toast('No room for the tipper next to the machine. Find a flatter, clearer spot.', 4200); return; }
    } else {
      // back to the end of the site road, facing out
      const R = this.route;
      for (const back of [2, 12, 22, 34]) {
        const i = Math.max(1, R.length - 1 - Math.round(back / 0.5));
        const p = R[i];
        goals.push({ x: p.x, z: p.z, th: wrapAngle(p.th + Math.PI), ri: i });
      }
    }
    this.planner = new Planner(this.game, T, { x: tr.x, z: tr.z, th: tr.th, dir: tr.dir }, goals, { avoid, relaxed });
    this.planWhy = why;
    this.planRelaxed = relaxed;
    this.state = 'planning';
    this._planTime = 0;
  }

  // the four wheel groups must sit roughly level for loading
  _flatEnough(T, x, z, th) {
    const t = this.t, s = Math.sin(th), c = Math.cos(th);
    const zs = [T.axles[0].z, T.axles[T.axles.length - 1].z], xs = [-T.trackF / 2, T.trackF / 2];
    const hs = [];
    for (const lz of zs) for (const lx of xs) hs.push(t.heightAt(x + lx * c + lz * s, z - lx * s + lz * c));
    const roll = Math.max(Math.abs(hs[0] - hs[1]), Math.abs(hs[2] - hs[3])) / T.trackF;
    const pitch = Math.abs((hs[0] + hs[1]) / 2 - (hs[2] + hs[3]) / 2) / Math.abs(zs[1] - zs[0]);
    return roll < 0.12 && pitch < 0.16;
  }

  _leave(early) {
    const tr = this.truck;
    if (!tr) return;
    const m = tr.heap.mass;
    if (m > 500) this.loads = (this.loads || 0) + 1; // for the site jobs
    if (early) this._toast(m > 50 ? `Tipper sent off with ${(m / 1000).toFixed(1)} t.` : 'Empty tipper sent away.');
    this.audio.events.push('horn2');
    this._plan('out');
  }

  // ---------------------------------------------------------------- update
  step(dt) {
    this.time += dt;
    const game = this.game;
    const ev = this.audio.events;
    if (ev.length > 6) ev.splice(0, ev.length - 6);
    // double toot on the horn: call in / send off
    const horn = game.input.state.horn;
    if (horn && !this._hornPrev) {
      if (this.time - this._lastHorn < 1.1) { this._lastHorn = -10; this.call(); } else this._lastHorn = this.time;
    }
    this._hornPrev = horn;
    if (!this.route) return;
    const tr = this.truck;
    this.audio.reversing = false;
    switch (this.state) {
      case 'away': {
        if (this.mode === 'off' || (this.mode === 'call' && !this.called) || !this._wanted()) break;
        this.timer -= dt;
        if (this.timer <= 0) {
          this._spawn(this._typeForMachine(), this.route[0]);
          this.truck.path = this.route;
          this.truck.pi = 0; this.truck.ps = 0;
          this.state = 'arriving';
        }
        break;
      }
      case 'arriving': {
        if (this._drive(dt, tr.T.road)) {
          this.state = 'waiting';
          this.audio.events.push('brake', 'horn2');
          if (this.called) { this.called = false; this._plan('in'); }
          else this._toast(`${tr.T.name} waiting at the site entrance. Sound the horn twice (${this._hornKey()}) to call it in.`, 5200);
        }
        break;
      }
      case 'waiting': this._idle(dt); break;
      case 'planning': {
        this._idle(dt);
        const st = this.planner.step(2500);
        this._planTime += dt;
        if (st === 'found') {
          tr.path = this.planner.path();
          tr.pi = 0; tr.ps = 0;
          this.state = this.planWhy === 'in' ? 'approach' : 'leaving';
          this._outFails = 0;
          this._goalRi = this.planner.goal.ri;
          if (this.planWhy === 'in') this._toast('Tipper coming in.', 1800);
          this.planner = null;
        } else if (st === 'failed') {
          this.planner = null;
          if (!this.planRelaxed) this._plan(this.planWhy, true); // try again over spoil and small banks
          else if (this.planWhy === 'in') {
            this.state = 'waiting';
            this._toast("The driver can't find a way in to you. Clear a path, or move nearer the road.", 4500);
          } else {
            this.state = 'loading';
            this._outFails = (this._outFails || 0) + 1;
            if (this._outFails > 2) { this._outFails = 0; this._toast('The driver squeezed out somehow.', 2600); this._delivered(); break; }
            this._retryOut = 5;
            this._toast('The tipper is boxed in! Clear it a way out.', 4000);
          }
        }
        break;
      }
      case 'approach': {
        if (this._drive(dt, tr.T.speed)) {
          this.state = 'loading';
          this.audio.events.push('brake');
          this._toast(`Tipper in position. Load it up: ${(tr.T.capacity / 1000).toFixed(1)} t to go.`, 3000);
          this._full = 0;
        }
        break;
      }
      case 'loading': {
        this._idle(dt);
        const spill = tr.heap.relax(3);
        if (spill) this._spill(spill);
        const m = tr.heap.mass, cap = tr.T.capacity;
        if (m > cap * 0.97 || tr.heap.volume > this._volCap(tr.T)) {
          // the driver goes once the bucket stops dropping on him (or soon anyway)
          this._full += dt;
          if (this._full > 2.5 && (this.time - (this._lastLoad || 0) > 1.5 || this._full > 8)) {
            this._toast(m > cap * 1.1 ? `Overloaded: ${(m / 1000).toFixed(1)} t on a ${(cap / 1000).toFixed(1)} t lorry! Off it goes anyway…` : `Full: ${(m / 1000).toFixed(1)} t. Off it goes!`, 3200);
            this._leave(false);
          }
        } else this._full = 0;
        if (this._retryOut > 0) { this._retryOut -= dt; if (this._retryOut <= 0) this._plan('out'); }
        break;
      }
      case 'leaving': {
        const spill = tr.heap.relax(2);
        if (spill) this._spill(spill);
        if (this._drive(dt, tr.T.speed)) {
          // then out along the road
          const ri = this._goalRi ?? this.route.length - 1;
          const back = this.route.slice(0, ri + 1).reverse().map((p) => ({ x: p.x, z: p.z, th: wrapAngle(p.th + Math.PI), dir: 1, k: -p.k }));
          tr.path = back;
          tr.pi = 0; tr.ps = 0;
          this.state = 'departing';
        }
        break;
      }
      case 'departing': {
        if (this._drive(dt, tr.T.road)) this._delivered();
        break;
      }
    }
    if (this.truck) {
      const a = this.audio, r = this.truck.model.root.position;
      a.on = true; a.x = r.x; a.y = r.y + 1.2; a.z = r.z;
      a.rpm = clamp(0.25 + Math.abs(this.truck.v) * 0.12 + Math.max(0, this.truck.acc) * 0.25, 0, 1);
      a.load = clamp(Math.abs(this.truck.acc) * 0.5 + Math.abs(this.truck.v) * 0.05, 0, 1);
      a.fill = this.truck.heap.mass / this.truck.T.capacity;
    } else this.audio.on = false;
  }

  _hornKey() {
    const d = this.game.input.lastDevice;
    return d === 'gamepad' ? 'L3' : d === 'touch' ? '📯' : 'H';
  }

  _volCap(T) { return (T.body.w - 0.14) * (T.body.z1 - T.body.z0 - 0.17) * T.body.side * 1.15; }

  _idle(dt) {
    const tr = this.truck;
    if (!tr) return;
    tr.acc = (0 - tr.v) / Math.max(dt, 1e-3);
    tr.v = 0;
    this._pose(false, dt);
  }

  // follow tr.path; returns true at the end. Stops at each change of direction, slows for bends,
  // waits if the excavator is in the way.
  _drive(dt, vmax) {
    const tr = this.truck, P = tr.path;
    if (!P || P.length < 2) return true;
    if (tr.wait > 0) {
      tr.wait -= dt;
      tr.acc = -tr.v / dt; tr.v = 0;
      this.audio.reversing = P[Math.min(tr.pi + 1, P.length - 1)].dir < 0;
      this._pose(false, dt);
      return false;
    }
    let i = tr.pi;
    if (i >= P.length - 1) { tr.v = 0; return true; }
    // segment: run of poses driven in the same direction
    const dir = P[i + 1].dir;
    let end = i + 1;
    while (end < P.length - 1 && P[end + 1].dir === dir) end++;
    const segLen = (j) => Math.hypot(P[j + 1].x - P[j].x, P[j + 1].z - P[j].z);
    let left = segLen(i) * (1 - tr.ps);
    for (let j = i + 1; j < end; j++) left += segLen(j);
    // bends ahead
    let kAhead = 0;
    for (let j = i; j < Math.min(end, i + 14); j++) kAhead = Math.max(kAhead, Math.abs(P[j + 1].k));
    let target = dir < 0 ? tr.T.rev : vmax;
    target = Math.min(target, Math.sqrt(1.2 / Math.max(kAhead, 1e-3)));
    target = Math.min(target, Math.sqrt(2 * 1.1 * Math.max(0, left - 0.05)) + 0.12);
    // something in the way?
    const blk = this._blocked(dir);
    if (blk) {
      target = 0;
      tr.blockedT = (tr.blockedT || 0) + dt;
      if (tr.blockedT > 2.5 && !tr.tooted) {
        tr.tooted = true;
        this.audio.events.push('horn1');
        this._toast(blk === 'tool' ? 'The tipper driver is waiting for you to lift the bucket clear.' : 'The tipper is waiting for you to move out of the way.', 2600);
      }
      // the machine has moved into the way: find another way round it
      if (tr.blockedT > 9 && (this.state === 'approach' || this.state === 'leaving')) {
        tr.blockedT = 0; tr.tooted = false;
        this._plan(this.state === 'approach' ? 'in' : 'out');
        return false;
      }
    } else { tr.blockedT = 0; tr.tooted = false; }
    const v0 = Math.abs(tr.v);
    const v1 = target > v0 ? Math.min(target, v0 + 0.9 * dt) : Math.max(target, v0 - 2.2 * dt);
    tr.acc = ((v1 - v0) / dt) * dir;
    tr.v = v1 * dir;
    // advance along the polyline
    let ds = v1 * dt;
    while (ds > 0 && i < end) {
      const L = Math.max(1e-4, segLen(i)), rem = L * (1 - tr.ps);
      if (ds < rem) { tr.ps += ds / L; ds = 0; } else { ds -= rem; i++; tr.ps = 0; }
    }
    tr.pi = i;
    const a = P[i], b = P[Math.min(i + 1, P.length - 1)], f = i >= end ? 0 : tr.ps;
    tr.x = lerp(a.x, b.x, f); tr.z = lerp(a.z, b.z, f);
    tr.th = a.th + wrapAngle(b.th - a.th) * f;
    // steering follows the curvature of the path (the same lock forwards or in reverse)
    tr.k += ((i >= end ? a.k : b.k) - tr.k) * Math.min(1, dt * 5);
    tr.dist += v1 * dt * dir;
    tr.dir = dir;
    this.audio.reversing = dir < 0;
    this._pose(false, dt);
    if (i >= end) {
      if (end >= P.length - 1) { tr.v = 0; return true; }
      // change of direction: stop and select the other gear
      tr.wait = 0.9;
      tr.v = 0;
      if (P[end + 1].dir < 0) this.audio.events.push('brake');
    }
    return false;
  }

  // is the machine, or its attachment hanging low, in the way of the next few metres of the path?
  // returns false, 'machine' or 'tool'
  _blocked(dir) {
    const tr = this.truck, T = tr.T, P = tr.path, ex = this.game.ex;
    if (!tr.fp) tr.fp = footprint(T, 0.25);
    const { r, circ } = tr.fp;
    const rEx = ex.spec.house.tail + 0.05 + r;
    const low = this._lowTool(T);
    let run = 0;
    for (let j = tr.pi; j < P.length - 1 && run < 5; j++) {
      const p = P[j + 1];
      if (p.dir !== dir) break;
      run += Math.hypot(p.x - P[j].x, p.z - P[j].z);
      const s = Math.sin(p.th), c = Math.cos(p.th);
      for (const lz of circ) {
        const wx = p.x + lz * s, wz = p.z + lz * c;
        if ((wx - ex.p.x) ** 2 + (wz - ex.p.z) ** 2 < rEx * rEx) return 'machine';
        for (let k = 0; k < low.length; k += 2) if ((wx - low[k]) ** 2 + (wz - low[k + 1]) ** 2 < r * r) return 'tool';
      }
    }
    return false;
  }

  // tool pin and tip positions [x, z, ...] if they hang low enough to hit the cab or the body
  _lowTool(T) {
    const ex = this.game.ex, t = this.t;
    const low = this._low || (this._low = []);
    low.length = 0;
    const top = Math.max(T.cab.y1, T.body.floor + T.body.head) + 0.4;
    const tip = ex.rig.toolTipWorld(_v);
    if (tip.y - t.heightAt(tip.x, tip.z) < top) low.push(tip.x, tip.z);
    const pin = ex.rig.model.toolPivot.getWorldPosition(_v);
    if (pin.y - t.heightAt(pin.x, pin.z) < top) low.push(pin.x, pin.z);
    return low;
  }

  // what slid over a wall falls to the ground
  _spill(list) {
    const tr = this.truck, P = this.game.particles;
    const root = tr.model.root;
    for (const s of list) {
      _v.set(s.lx, s.ly, s.lz).applyMatrix4(root.matrixWorld);
      const dirX = s.lx < tr.heap.x0 ? -1 : s.lx > tr.heap.x1 ? 1 : 0;
      const vx = dirX * 0.6, vz = s.lz > tr.heap.z1 ? 0.6 : s.lz < tr.heap.z0 ? -0.6 : 0;
      const wv = new THREE.Vector3(vx, -0.2, vz).applyQuaternion(root.getWorldQuaternion(_q));
      P.emit(_v, wv, s.v, this._mainType(), 1, 0.08);
    }
  }

  _mainType() {
    const v = this.truck.heap.vol;
    let best = 0;
    for (let i = 1; i < 4; i++) if (v[i] > v[best]) best = i;
    return best;
  }

  _delivered() {
    const tr = this.truck;
    const m = tr.heap.mass;
    // loose things carried in the body are delivered with it
    let items = 0;
    const props = this.game.props;
    if (props && props.deliver) {
      const H = tr.heap;
      for (const it of props.items) {
        if (it.gone) continue;
        const p = it.prop.body.translation();
        _v.set(p.x, p.y, p.z).applyMatrix4(tr.inv);
        if (_v.x > H.x0 - 0.2 && _v.x < H.x1 + 0.2 && _v.z > H.z0 - 0.2 && _v.z < H.z1 + 0.2 && _v.y > H.floor - 0.3 && _v.y < H.floor + 3) { props.deliver(it); items++; }
      }
    }
    // logs and trees (by their centre of mass: a long stem may hang over the tailgate)
    const trees = this.game.trees;
    if (trees) {
      const H = tr.heap;
      items += trees.deliver((x, y, z) => {
        _v.set(x, y, z).applyMatrix4(tr.inv);
        return _v.x > H.x0 - 0.2 && _v.x < H.x1 + 0.2 && _v.z > H.z0 - 0.2 && _v.z < H.z1 + 0.2 && _v.y > H.floor - 0.3 && _v.y < H.floor + 3;
      });
    }
    // demolition pieces (timber, steel, sheets...) by their centre of mass
    const demo = this.game.demo;
    if (demo) {
      const H = tr.heap;
      items += demo.deliver((x, y, z) => {
        _v.set(x, y, z).applyMatrix4(tr.inv);
        return _v.x > H.x0 - 0.2 && _v.x < H.x1 + 0.2 && _v.z > H.z0 - 0.2 && _v.z < H.z1 + 0.2 && _v.y > H.floor - 0.3 && _v.y < H.floor + 3;
      });
    }
    if (m > 50 || items) {
      this.trips++;
      this.tonnes += m / 1000;
      this.items += items;
      this._toast(`Load delivered: ${(m / 1000).toFixed(1)} t${items ? ` + ${items} item${items > 1 ? 's' : ''}` : ''}. ${this.trips} load${this.trips > 1 ? 's' : ''} so far.`, 3600);
    }
    this._despawn();
    this.state = 'away';
    this.timer = 26 + Math.random() * 14;
  }

  // ---------------------------------------------------------------- per frame visuals
  frame(dt) {
    const tr = this.truck;
    if (!tr) return;
    tr.heap.updateMesh();
    // lights at dusk and in heavy rain, beacons flashing on site
    const M = truckMaterials(), night = this.game.sky.night || 0;
    const on = night > 0.3 || (this.game.rainAmount || 0) > 0.5;
    M.head.emissive.setRGB(on ? 0.9 : 0, on ? 0.88 : 0, on ? 0.8 : 0);
    const brake = tr.acc < -0.3 || Math.abs(tr.v) < 0.02;
    M.tail.emissive.setRGB(brake ? 0.8 : on ? 0.35 : 0, 0, 0);
    const flash = (this.time * 1.6) % 1 < 0.5;
    M.amber.emissive.setRGB(flash ? 0.85 : 0.05, flash ? 0.42 : 0.02, 0);
    const gh = on ? Math.min(1, 0.12 + night * 1.1) : 0, gb = flash ? Math.min(1, 0.08 + night * 1.2) : 0;
    for (const sp of tr.model.glows.head) { sp.visible = gh > 0.05; sp.material.opacity = gh; }
    for (const sp of tr.model.glows.beacon) { sp.visible = gb > 0.05; sp.material.opacity = gb; }
    this._lightPool(on ? Math.min(1, night * 1.25) : 0);
    void dt;
  }

  // the road the headlights light up: a beam the terrain shader adds to the ground ahead of the bumper
  _lightPool(k) {
    const U = this.game.terrainMat && this.game.terrainMat.userData.uniforms, tr = this.truck;
    if (!U || !U.uHead) return;
    if (k < 0.03 || !tr) { U.uHead.value.w = 0; return; }
    const s = Math.sin(tr.th), c = Math.cos(tr.th), bz = tr.T.bumperZ;
    U.uHead.value.set(tr.x + bz * s, tr.y, tr.z + bz * c, k);
    U.uHeadDir.value.set(-s, -c);
  }

  // what calling it would do now (for the pause menu)
  actionLabel() {
    if (!this.route || (this.state === 'away' && !this._wanted())) return '';
    return this.state === 'waiting' || this.state === 'arriving' ? 'Call the tipper in' : this.state === 'loading' ? 'Send the tipper off' : '';
  }

  // HUD line
  status() {
    const tr = this.truck;
    switch (this.state) {
      case 'away':
        if (!this.route || this.mode === 'off' || !this._wanted()) return '';
        if (this.mode === 'call' && !this.called) return `🚚 on call · ${this._hornKey()} ${this._hornKey()} to send for one`;
        return `🚚 next tipper ${Math.max(1, Math.round(this.timer))} s`;
      case 'arriving': return '🚚 tipper arriving';
      case 'waiting': return `🚚 waiting · ${this._hornKey()} ${this._hornKey()} to call in`;
      case 'planning': return this.planWhy === 'in' ? '🚚 coming in' : '🚚 leaving';
      case 'approach': return '🚚 coming in';
      case 'loading': return `🚚 ${(tr.heap.mass / 1000).toFixed(1)} / ${(tr.T.capacity / 1000).toFixed(1)} t`;
      case 'leaving': case 'departing': return '🚚 tipper leaving';
    }
    return '';
  }

  // ---------------------------------------------------------------- save / restore
  serialize() {
    const tr = this.truck;
    const o = { trips: this.trips, tonnes: +this.tonnes.toFixed(2), items: this.items, state: this.state };
    if (tr && (this.state === 'loading' || this.state === 'waiting')) {
      Object.assign(o, { type: tr.T.id, seed: tr.seed, x: +tr.x.toFixed(3), z: +tr.z.toFixed(3), th: +tr.th.toFixed(4), heap: tr.heap.serialize() });
    }
    return o;
  }

  _restore(s) {
    const T = TRUCK_TYPES[s.type];
    if ((s.state === 'loading' || s.state === 'waiting') && T && Number.isFinite(s.x)) {
      this._spawn(T, { x: s.x, z: s.z, th: s.th }, s.seed);
      this.truck.heap.restore(s.heap);
      this.state = s.state;
      this._full = 0;
    } else {
      this.state = 'away';
      this.timer = 6;
    }
  }

  dispose() {
    this._despawn();
  }
}

const _qFlip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const _qs = new THREE.Quaternion();
const _ax = new THREE.Vector3(1, 0, 0);
