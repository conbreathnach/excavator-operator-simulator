// Attachment models: quick coupler, tiltrotator, thumb and every tool.
// Each tool is authored in its own "tool frame": origin = midpoint of its two coupler pins,
// local -Z = along the tool (u), +Y = towards the link-pin / back side (v), +X = width.
// 2D profiles are written as [u, v] and extruded across X with extrudeSide.
// Every model returns colliders/probes bound to the Object3D they move with, so the
// simulation can create physics proxies without knowing the geometry.
import * as THREE from 'three';
import * as G from '../gfx/geom.js';
import { getMaterials } from './materials.js';

const STEEL = 0x5c5b57, DSTEEL = 0x393937, BLACK = 0x1d1d1d, WORN = 0x8f8d86, PINC = 0x9b9b97, HOSE = 0x151515;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

function mesh(geo, mat, cast = true) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = true;
  return m;
}

export function toolDims(spec, arm) {
  const k = arm.lk;
  return {
    k, s: spec.s, ps: arm.ps, stickW: arm.stickW,
    plateX: arm.stickW / 2 + 0.07 * k + 0.02 * k, // coupler / bracket side plate centre
    earGap: arm.stickW + 0.26 * k,               // inner distance between tool ears
    cH: 0.3 * k,                                 // quick coupler: upper pins -> lower pins
    t1: 0.27 * k,                                // tiltrotator: upper pins -> tilt axle
    t2: 0.5 * k,                                 // tiltrotator: tilt axle -> tool pins
  };
}

// ------------------------------------------------------------------ 2D path helpers
function dedupe(pts, eps = 1e-6) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q[0] - p[0]) > eps || Math.abs(q[1] - p[1]) > eps) out.push(p);
  }
  return out;
}
export function filletPath(pts, radii, segs = 6) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i], a = pts[i - 1], b = pts[i + 1];
    const r = Array.isArray(radii) ? radii[i] : radii;
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const ra = Math.min(r, la * 0.48, lb * 0.48);
    if (ra < 1e-5) { out.push(p); continue; }
    const p0 = [p[0] + ((a[0] - p[0]) / la) * ra, p[1] + ((a[1] - p[1]) / la) * ra];
    const p1 = [p[0] + ((b[0] - p[0]) / lb) * ra, p[1] + ((b[1] - p[1]) / lb) * ra];
    for (let k = 0; k <= segs; k++) {
      const t = k / segs;
      out.push([
        (1 - t) * (1 - t) * p0[0] + 2 * (1 - t) * t * p[0] + t * t * p1[0],
        (1 - t) * (1 - t) * p0[1] + 2 * (1 - t) * t * p[1] + t * t * p1[1],
      ]);
    }
  }
  out.push(pts[pts.length - 1]);
  return dedupe(out);
}
// offset to the right of the travel direction (the interior of a clockwise outline); d is a
// distance, or a function of the point's index for an offset that varies along the path
export function offsetPath(path, d) {
  const n = path.length, out = [];
  for (let i = 0; i < n; i++) {
    const a = path[Math.max(0, i - 1)], b = path[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1];
    const l = Math.hypot(tx, ty) || 1;
    tx /= l; ty /= l;
    const di = typeof d === 'function' ? d(i) : d;
    out.push([path[i][0] + ty * di, path[i][1] - tx * di]);
  }
  return out;
}
export function polyArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}
const bandShape = (path, t) => G.shape(dedupe([...path, ...offsetPath(path, t).reverse()]));
const uv3 = (p, x = 0) => V(x, p[1], -p[0]);

// box collider/geometry spanning segment p->q in the (u,v) plane
function segBox(p, q, thick, width, inset = 0) {
  const du = q[0] - p[0], dv = q[1] - p[1];
  const len = Math.hypot(du, dv);
  const nu = dv / len, nv = -du / len; // right normal (interior)
  const cu = (p[0] + q[0]) / 2 + nu * inset, cv = (p[1] + q[1]) / 2 + nv * inset;
  return { type: 'box', center: [0, cv, -cu], half: [width / 2, thick / 2, len / 2], rotX: Math.atan2(dv, du) };
}

// ------------------------------------------------------------------ shared pieces
function addEars(b, d, color, u0, gap = d.earGap) {
  const { ps, k } = d;
  const r = 0.105 * k, t = 0.04 * k;
  const sh = G.filletShape([[u0 + 0.03 * k, -ps / 2 - 2.0 * r], [-r, -ps / 2 - 0.1 * r], [-r, ps / 2 + 0.1 * r], [u0 + 0.03 * k, ps / 2 + 2.0 * r]], [0.005, r * 0.97, r * 0.97, 0.005]);
  for (const sx of [-1, 1]) {
    const x = sx * (gap / 2 + t / 2);
    b.add(G.xf(G.extrudeSide(sh, t, 0.008 * k), x, 0, 0), color, { noise: 0.05 });
    for (const pv of [-ps / 2, ps / 2]) b.add(G.xf(G.cylX(0.083 * k, t + 0.03 * k, 16), x + sx * 0.01 * k, pv, 0), DSTEEL);
    // pin retainer bolts
    b.add(G.xf(G.cylX(0.022 * k, 0.02 * k, 6), x + sx * (t / 2 + 0.03 * k), ps / 2 + 0.06 * k, 0), 0x666666);
  }
  for (const pv of [-ps / 2, ps / 2]) b.add(G.xf(G.cylX(0.047 * k, gap + 2 * t + 0.07 * k, 12), 0, pv, 0), PINC);
}

function hoseTube(points, r, col = HOSE) {
  return G.paint(G.tube(points.map((p) => (p.isVector3 ? p : V(...p))), r, Math.max(8, points.length * 6), 6), col);
}

// ------------------------------------------------------------------ quick coupler
export function buildCoupler(d, livery) {
  const M = getMaterials();
  const { ps, k, cH } = d;
  const grp = new THREE.Group();
  grp.name = 'coupler';
  const b = new G.PartBuilder();
  const t = 0.04 * k, r = 0.1 * k;
  const col = 0x2c2c2c;
  const side = G.filletShape([[-r, -ps / 2 - 0.15 * r], [-r, ps / 2 + 0.15 * r], [cH + 0.07 * k, ps / 2 + 0.13 * k], [cH + 0.07 * k, -ps / 2 - 0.15 * k]], [r * 0.96, r * 0.96, 0.05 * k, 0.06 * k]);
  for (const sx of [-1, 1]) {
    const x = sx * d.plateX;
    b.add(G.xf(G.extrudeSide(side, t, 0.01 * k), x, 0, 0), col, { noise: 0.06 });
    for (const pv of [-ps / 2, ps / 2]) b.add(G.xf(G.cylX(0.085 * k, t + 0.04 * k, 16), x + sx * 0.012 * k, pv, 0), DSTEEL);
    // lightening hole rim + warning stripe
    b.add(G.xf(G.cylX(0.045 * k, t + 0.006 * k, 12), x, 0, -cH * 0.55), 0x181818);
    b.add(G.xf(G.box(0.006 * k, 0.05 * k, cH * 0.5), x + sx * (t / 2 + 0.002 * k), -ps / 2 - 0.02 * k, -cH * 0.6), 0xf2b705, { noise: 0 });
  }
  const inner = d.plateX * 2 - t;
  // cross body and hook block
  b.add(G.xf(G.roundBox(inner, ps * 0.9, cH * 0.55, 0.02 * k), 0, 0.02 * k, -(cH * 0.62)), col, { noise: 0.05 });
  // front (fixed) hook - C shape opening outward around the -v pin
  const hook = G.filletShape([[cH - 0.09 * k, -ps / 2 + 0.07 * k], [cH - 0.09 * k, -ps / 2 - 0.1 * k], [cH + 0.075 * k, -ps / 2 - 0.1 * k], [cH + 0.075 * k, -ps / 2 - 0.04 * k], [cH, -ps / 2 - 0.05 * k], [cH - 0.02 * k, -ps / 2 + 0.07 * k]], 0.02 * k);
  b.add(G.extrudeSide(hook, inner * 0.8, 0.01 * k), DSTEEL);
  // rear latch wedge
  b.add(G.xf(G.roundBox(inner * 0.7, 0.08 * k, 0.1 * k, 0.015 * k), 0, ps / 2 - 0.03 * k, -(cH + 0.02 * k)), 0x444444);
  // latch cylinder on top + safety pin (yellow)
  const cylG = G.cyl(0.035 * k, ps * 0.6, 12);
  b.add(G.xf(cylG, 0, 0.0, -cH * 0.3), 0x8a8a86);
  b.add(G.xf(G.cylX(0.014 * k, inner + 0.06 * k, 8), 0, ps / 2 - 0.08 * k, -cH * 0.45), 0xf2b705, { noise: 0 });
  // upper pins (machine pins)
  for (const pv of [-ps / 2, ps / 2]) b.add(G.xf(G.cylX(0.05 * k, d.plateX * 2 + t + 0.1 * k, 12), 0, pv, 0), PINC);
  // hoses to the latch
  const hoses = [hoseTube([[0.04 * k, ps / 2 + 0.05 * k, 0.05 * k], [0.06 * k, ps / 2 + 0.02 * k, -cH * 0.15], [0.03 * k, 0.03 * k, -cH * 0.3]], 0.012 * k)];
  grp.add(mesh(G.merge([b.build(), ...hoses]), M.paint));
  return {
    group: grp,
    colliders: [{ obj: grp, type: 'box', center: [0, 0, -cH * 0.45], half: [d.plateX + t / 2, ps / 2 + 0.08 * k, cH * 0.5] }],
    probes: [{ obj: grp, p: V(0, 0, -cH * 0.9), r: 0.06 * k }],
    mass: 280 * d.s ** 3,
  };
}

// ------------------------------------------------------------------ tiltrotator
function cyl3D(M, rB, Lmin, k, col) {
  // generic cylinder oriented each frame between two points (parent space)
  const grp = new THREE.Group();
  const barrelLen = Lmin * 0.82;
  const bb = new G.PartBuilder();
  const prof = [[0.001, 0], [rB * 0.8, 0], [rB, rB * 0.5], [rB, barrelLen - rB * 0.3], [rB * 1.1, barrelLen - rB * 0.25], [rB * 1.1, barrelLen], [0.001, barrelLen]];
  const lg = G.lathe(prof, 12);
  lg.rotateX(-Math.PI / 2);
  bb.add(lg, col);
  bb.add(G.cylX(rB * 1.05, rB * 1.6, 12), col);
  grp.add(mesh(bb.build(), M.paint));
  const rod = new THREE.Group();
  const rg = G.cyl(rB * 0.55, Lmin * 1.1, 10);
  rg.rotateX(Math.PI / 2);
  rg.translate(0, 0, Lmin * 0.55);
  rod.add(mesh(rg, M.chrome));
  rod.add(mesh(G.merge([G.paint(G.cylX(rB * 0.95, rB * 1.4, 12), DSTEEL)]), M.paint));
  grp.add(rod);
  const q = new THREE.Quaternion(), dir = V(), fwd = V(0, 0, -1);
  return {
    group: grp,
    set(a, bpt) {
      dir.subVectors(bpt, a);
      const L = dir.length();
      dir.divideScalar(L || 1);
      q.setFromUnitVectors(fwd, dir);
      grp.position.copy(a);
      grp.quaternion.copy(q);
      rod.position.set(0, 0, -L);
    },
  };
}

export function buildTiltrotator(d, livery, opts = {}) {
  const M = getMaterials();
  const { ps, k, t1, t2 } = d;
  const hw = d.plateX + 0.02 * k;
  // the two tilt cylinders stand up on either side of the bracket, one a little ahead of the other
  const cylX = hw + 0.085 * k, cylTop = 0.3 * k, cylY = 0.085 * k;
  const grp = new THREE.Group();
  grp.name = 'tiltrotator';
  const b = new G.PartBuilder();
  const t = 0.045 * k, r = 0.1 * k;
  const col = livery.paint, dark = 0x262626;
  // upper bracket plates: pins on top, tilt axle boss below
  const side = G.filletShape([[-r, -ps / 2 - 0.12 * r], [-r, ps / 2 + 0.12 * r], [t1 + 0.04 * k, 0.17 * k], [t1 + 0.13 * k, 0.07 * k], [t1 + 0.13 * k, -0.07 * k], [t1 + 0.04 * k, -0.17 * k]], [r * 0.96, r * 0.96, 0.08 * k, 0.05 * k, 0.05 * k, 0.08 * k]);
  for (const sx of [-1, 1]) {
    const x = sx * d.plateX;
    b.add(G.xf(G.extrudeSide(side, t, 0.012 * k), x, 0, 0), col, { noise: 0.05 });
    for (const pv of [-ps / 2, ps / 2]) b.add(G.xf(G.cylX(0.085 * k, t + 0.04 * k, 16), x + sx * 0.012 * k, pv, 0), DSTEEL);
  }
  b.add(G.xf(G.roundBox(d.plateX * 2 - t, 0.1 * k, t1 * 0.6, 0.02 * k), 0, 0, -t1 * 0.45), col);
  // tilt cylinder towers: a post up the outside of each bracket plate to the cylinder's top pin
  for (const sx of [-1, 1]) {
    const y = sx * cylY;
    b.add(G.xf(G.roundBox(0.07 * k, 0.12 * k, cylTop + 0.12 * k, 0.015 * k), sx * (hw + 0.035 * k), y, cylTop / 2 - 0.04 * k), 0x1d1d1d);
    b.add(G.xf(G.roundBox(0.13 * k, 0.15 * k, 0.1 * k, 0.02 * k), sx * cylX, y, cylTop + 0.02 * k), 0x1d1d1d);
    b.add(G.xf(G.cyl(0.03 * k, 0.17 * k, 8), sx * cylX, y, cylTop), DSTEEL);
  }
  for (const pv of [-ps / 2, ps / 2]) b.add(G.xf(G.cylX(0.05 * k, d.plateX * 2 + t + 0.1 * k, 12), 0, pv, 0), PINC);
  // tilt axle housing along v
  b.add(G.xf(G.cyl(0.1 * k, ps + 0.26 * k, 18), 0, 0, -t1), dark);
  for (const sy of [-1, 1]) b.add(G.xf(G.cyl(0.115 * k, 0.03 * k, 18), 0, sy * (ps / 2 + 0.13 * k), -t1), 0x3a3a3a);
  // brand badge plate
  const upper = mesh(b.build(), M.paint);
  grp.add(upper);

  // tilting body
  const tiltPivot = new THREE.Group();
  tiltPivot.position.set(0, 0, -t1);
  grp.add(tiltPivot);
  const tb = new G.PartBuilder();
  // yoke hanging below the axle
  for (const sy of [-1, 1]) {
    const yoke = G.filletShape([[-0.13 * k, -0.11 * k], [-0.13 * k, 0.11 * k], [0.2 * k, 0.22 * k], [0.2 * k, -0.22 * k]], [0.1 * k, 0.1 * k, 0.03 * k, 0.03 * k]);
    const g = G.extrudeSide(yoke, 0.05 * k, 0.012 * k);
    g.rotateZ(Math.PI / 2); // plate in the u-x plane
    tb.add(G.xf(g, 0, sy * (ps / 2 + 0.06 * k), 0), col);
  }
  tb.add(G.xf(G.roundBox(hw * 2, ps + 0.17 * k, 0.09 * k, 0.025 * k), 0, 0, -0.2 * k), col, { noise: 0.05 });
  // tilt cylinder ears on the tilting body
  for (const sx of [-1, 1]) {
    tb.add(G.xf(G.roundBox(cylX - hw + 0.06 * k, 0.13 * k, 0.12 * k, 0.02 * k), sx * (hw + (cylX - hw) / 2 - 0.02 * k), sx * cylY, -0.2 * k), col);
    tb.add(G.xf(G.cyl(0.03 * k, 0.17 * k, 8), sx * cylX, sx * cylY, -0.2 * k), DSTEEL);
  }
  // rotator housing (stationary part)
  tb.add(G.xf(G.lathe([[0.001, 0], [0.24 * k, 0], [0.26 * k, 0.02 * k], [0.26 * k, 0.1 * k], [0.24 * k, 0.12 * k], [0.001, 0.12 * k]], 28), 0, 0, -0.27 * k, -Math.PI / 2, 0, 0), dark);
  // rotation motor bump
  tb.add(G.xf(G.cyl(0.06 * k, 0.16 * k, 12), 0.2 * k, 0.12 * k, -0.25 * k, Math.PI / 2, 0, 0), 0x3d3d3d);
  const tiltMesh = mesh(tb.build(), M.paint);
  tiltPivot.add(tiltMesh);
  // tilt cylinders: barrel pinned at the top of the tower, rod on the tilting body's ear; tilting
  // one way pushes one rod out and draws the other in
  const tiltCyls = [];
  for (const sx of [-1, 1]) {
    const c = cyl3D(M, 0.058 * k, 0.6 * k, k, 0x1d1d1d);
    grp.add(c.group);
    tiltCyls.push({ c, base: V(sx * cylX, sx * cylY, cylTop), rodLocal: V(sx * cylX, sx * cylY, -0.2 * k) });
  }

  // rotating part + lower coupler
  const rotGroup = new THREE.Group();
  rotGroup.name = 'rotator';
  tiltPivot.add(rotGroup);
  const rb = new G.PartBuilder();
  rb.add(G.xf(G.lathe([[0.001, 0], [0.25 * k, 0], [0.25 * k, 0.07 * k], [0.001, 0.07 * k]], 28), 0, 0, -0.39 * k, -Math.PI / 2, 0, 0), 0x303030);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    rb.add(G.xf(G.cylZ(0.015 * k, 0.025 * k, 6), Math.cos(a) * 0.215 * k, Math.sin(a) * 0.215 * k, -0.465 * k), 0x707070);
  }
  // lower coupler (same family as the quick coupler)
  const lc = t2 - 0.03 * k;
  const lside = G.filletShape([[0.36 * k, -ps / 2 - 0.12 * k], [0.36 * k, ps / 2 + 0.12 * k], [t2 + 0.07 * k, ps / 2 + 0.13 * k], [t2 + 0.07 * k, -ps / 2 - 0.15 * k]], [0.04 * k, 0.04 * k, 0.05 * k, 0.06 * k]);
  for (const sx of [-1, 1]) rb.add(G.xf(G.extrudeSide(lside, t, 0.01 * k), sx * d.plateX, 0, 0), dark, { noise: 0.06 });
  rb.add(G.xf(G.roundBox(d.plateX * 2 - t, ps * 0.9, 0.1 * k, 0.02 * k), 0, 0.01 * k, -(lc - 0.02 * k)), dark);
  const hook = G.filletShape([[t2 - 0.09 * k, -ps / 2 + 0.07 * k], [t2 - 0.09 * k, -ps / 2 - 0.1 * k], [t2 + 0.075 * k, -ps / 2 - 0.1 * k], [t2 + 0.075 * k, -ps / 2 - 0.04 * k], [t2, -ps / 2 - 0.05 * k], [t2 - 0.02 * k, -ps / 2 + 0.07 * k]], 0.02 * k);
  rb.add(G.extrudeSide(hook, (d.plateX * 2 - t) * 0.8, 0.01 * k), DSTEEL);
  rb.add(G.xf(G.roundBox((d.plateX * 2 - t) * 0.7, 0.08 * k, 0.1 * k, 0.015 * k), 0, ps / 2 - 0.03 * k, -(t2 + 0.02 * k)), 0x444444);
  // grease/aux couplings + hoses
  const hoses = [
    hoseTube([[0.1 * k, ps / 2 + 0.02 * k, -0.33 * k], [0.16 * k, ps / 2 + 0.06 * k, -0.4 * k], [0.12 * k, ps / 2 - 0.02 * k, -0.46 * k]], 0.012 * k),
    hoseTube([[-0.1 * k, ps / 2 + 0.02 * k, -0.33 * k], [-0.16 * k, ps / 2 + 0.06 * k, -0.4 * k], [-0.12 * k, ps / 2 - 0.02 * k, -0.46 * k]], 0.012 * k),
  ];
  rotGroup.add(mesh(G.merge([rb.build(), ...hoses]), M.paint));
  const toolMount = new THREE.Group();
  toolMount.position.set(0, 0, -t2);
  rotGroup.add(toolMount);
  // gripper: curved jaws under the rotator, pivoting in the plane of the coupler like a pair of
  // pincers (they close on pipes, kerbs and stones with the bucket still on). Three fingers: two
  // on one side and one on the other that closes between them, so a held pipe or kerb sits on
  // three points and can't twist or fold over in the grip
  let jaws = null;
  const jawColliders = [];
  if (opts.gripper) {
    const zj = -(t2 - 0.09 * k), yj = ps / 2 + 0.1 * k, xj = 0.13 * k;
    const gb = new G.PartBuilder();
    gb.add(G.xf(G.roundBox(0.46 * k, 0.32 * k, 0.26 * k, 0.025 * k), 0, ps / 2 - 0.02 * k, zj + 0.01 * k), 0x1d1d1d);
    for (const sx of [-1, 1]) gb.add(G.xf(G.cylZ(0.055 * k, 0.28 * k, 12), sx * xj, yj, zj), DSTEEL);
    rotGroup.add(mesh(gb.build(), M.paint));
    const outer = [[0.03, -0.05], [0.13, 0.08], [0.16, 0.25], [0.09, 0.45], [-0.11, 0.6]];
    const inner = [[-0.15, 0.54], [0.02, 0.42], [0.07, 0.26], [0.05, 0.12], [-0.05, 0.02]];
    jaws = [];
    for (const sx of [-1, 1]) {
      const pts = [...outer, ...inner].map(([x, y]) => [sx * x * k, y * k]);
      if (sx < 0) pts.reverse();
      const jb = new G.PartBuilder();
      const zs = sx < 0 ? [-0.08 * k, 0.08 * k] : [0];
      for (const zf of zs) {
        jb.add(G.xf(G.extrudeFront(G.filletShape(pts, 0.025 * k), 0.055 * k, 0.008 * k), 0, 0, zf), livery.paint, { noise: 0.05, dirt: 0.4, dirtY: 0, dirtRange: 0.2 });
        jb.add(G.xf(G.cylZ(0.065 * k, 0.07 * k, 12), 0, 0, zf), 0x2a2a2a);
      }
      // the pair is tied together behind the tips so it closes as one
      if (zs.length > 1) jb.add(G.xf(G.roundBox(0.05 * k, 0.05 * k, 0.2 * k, 0.012 * k), sx * 0.12 * k, 0.16 * k, 0), livery.paint);
      const jaw = new THREE.Group();
      jaw.position.set(sx * xj, yj, zj);
      jaw.add(mesh(jb.build(), M.paint));
      rotGroup.add(jaw);
      jaws.push(jaw);
      jawColliders.push({ obj: jaw, type: 'box', center: [sx * 0.03 * k, 0.3 * k, 0], half: [0.1 * k, 0.3 * k, (zs.length > 1 ? 0.11 : 0.04) * k] });
    }
  }
  // decal on the yoke
  const decal = new THREE.Mesh(new THREE.PlaneGeometry(0.34 * k, 0.07 * k), M.decal('TILTMAX', '#f4f4f0', 512, 104, 78));
  decal.position.set(hw + 0.002 * k, 0, -0.2 * k);
  decal.rotation.y = Math.PI / 2;
  tiltPivot.add(decal);

  const _w = V();
  return {
    group: grp, tiltPivot, rotGroup, toolMount,
    height: t1 + t2,
    colliders: [
      { obj: grp, type: 'box', center: [0, 0, -t1 * 0.4], half: [d.plateX + t / 2, ps / 2 + 0.1 * k, t1 * 0.55] },
      { obj: rotGroup, type: 'box', center: [0, 0, -(0.25 * k + t2) / 2], half: [d.plateX + 0.03 * k, ps / 2 + 0.1 * k, (t2 - 0.18 * k) / 2] },
      ...jawColliders,
    ],
    probes: [{ obj: rotGroup, p: V(0, 0, -t2 * 0.85), r: 0.12 * k }],
    mass: (opts.gripper ? 1150 : 950) * d.s ** 3,
    jaws,
    // jaws: 0 shut (tips together), 1 wide open
    set(tilt, rot, grip = 0) {
      tiltPivot.rotation.set(0, tilt, 0);
      rotGroup.rotation.set(0, 0, rot);
      if (jaws) for (let i = 0; i < 2; i++) jaws[i].rotation.z = (i === 0 ? 1 : -1) * grip * 0.75;
      tiltPivot.updateMatrix();
      for (const tc of tiltCyls) {
        _w.copy(tc.rodLocal).applyMatrix4(tiltPivot.matrix);
        tc.c.set(tc.base, _w);
      }
    },
  };
}

// ------------------------------------------------------------------ thumb (on the stick)
export function buildThumb(spec, arm, d, livery, reach) {
  const M = getMaterials();
  const k = arm.lk, s = spec.s;
  const grp = new THREE.Group();
  grp.name = 'thumbMount';
  const Ls = arm.Ls, hT = arm.stickH.tip, hR = arm.stickH.root;
  const pivotUV = [Ls - 0.34 * k, -hT * 0.5 - 0.1 * k];
  const L = reach;
  // bracket on the stick underside
  const bb = new G.PartBuilder();
  for (const sx of [-1, 1]) {
    const br = G.filletShape([[pivotUV[0] - 0.32 * k, -hT * 0.42], [pivotUV[0] + 0.12 * k, -hT * 0.42], [pivotUV[0] + 0.1 * k, pivotUV[1] - 0.06 * k], [pivotUV[0] - 0.08 * k, pivotUV[1] - 0.08 * k]], 0.04 * k);
    bb.add(G.xf(G.extrudeSide(br, 0.035 * k, 0.008 * k), sx * (arm.stickW / 2 - 0.02 * k), 0, 0), livery.paint);
  }
  bb.add(G.xf(G.cylX(0.06 * k, arm.stickW + 0.04 * k, 14), 0, pivotUV[1], -pivotUV[0]), DSTEEL);
  const cylBaseUV = [Ls * 0.5, -hR * 0.45 - 0.06 * k];
  for (const sx of [-1, 1]) bb.add(G.xf(G.roundBox(0.03 * k, 0.16 * k, 0.2 * k, 0.012 * k), sx * 0.07 * k, cylBaseUV[1] + 0.04 * k, -cylBaseUV[0]), livery.paint);
  grp.add(mesh(bb.build(), M.paint));
  // thumb body (rotates about X at the pivot)
  const pivot = new THREE.Group();
  pivot.position.copy(uv3(pivotUV));
  grp.add(pivot);
  const tb = new G.PartBuilder();
  const tineW = 0.05 * k;
  const nT = 3;
  const span = Math.min(arm.stickW * 1.6, 0.7 * k + 0.1);
  const tine = [];
  const prof = [[-0.08 * k, -0.08 * k], [0.25 * L, -0.12 * k], [0.62 * L, -0.07 * k], [0.9 * L, 0.04 * k], [L, 0.16 * k], [0.94 * L, 0.18 * k], [0.8 * L, 0.11 * k], [0.55 * L, 0.06 * k], [0.25 * L, 0.06 * k], [-0.08 * k, 0.08 * k]];
  const tsh = G.filletShape(prof, [0.07 * k, 0.1 * L, 0.15 * L, 0.06 * L, 0.02 * k, 0.02 * k, 0.05 * L, 0.1 * L, 0.06 * L, 0.07 * k]);
  for (let i = 0; i < nT; i++) {
    const x = (i - (nT - 1) / 2) * (span / (nT - 1));
    tb.add(G.xf(G.extrudeSide(tsh, tineW, 0.01 * k), x, 0, 0), livery.paint, { noise: 0.05, dirt: 0.5, dirtAxis: [0, 0, 1], dirtY: -0.5 * L, dirtRange: 0.4 * L });
    tine.push(x);
  }
  // serrations on the gripping edge
  for (const x of tine) for (let j = 0; j < 4; j++) {
    const u = (0.45 + j * 0.12) * L;
    tb.add(G.xf(G.roundBox(tineW * 1.05, 0.05 * k, 0.045 * k, 0.01 * k), x, 0.1 * k - j * 0.005 * k, -u, 0.5), DSTEEL);
  }
  // cross tubes
  for (const u of [0.18, 0.5, 0.82]) tb.add(G.xf(G.cylX(0.035 * k, span + tineW, 12), 0, u === 0.82 ? 0.08 * k : 0, -u * L), livery.paint);
  tb.add(G.xf(G.cylX(0.075 * k, span + tineW + 0.02 * k, 16), 0, 0, 0), DSTEEL);
  // cylinder ear on thumb
  const earUV = [0.16 * L, -0.16 * k];
  for (const sx of [-1, 1]) {
    const e = G.filletShape([[0.05 * L, -0.06 * k], [0.3 * L, -0.06 * k], [earUV[0] + 0.03 * k, earUV[1] - 0.08 * k], [earUV[0] - 0.06 * k, earUV[1] - 0.06 * k]], 0.03 * k);
    tb.add(G.xf(G.extrudeSide(e, 0.03 * k, 0.006 * k), sx * 0.07 * k, 0, 0), livery.paint);
  }
  pivot.add(mesh(tb.build(), M.paint));
  // thumb cylinder
  const c = cyl3D(M, 0.05 * k, Math.hypot(pivotUV[0] - cylBaseUV[0], pivotUV[1] - cylBaseUV[1]) * 0.7, k, livery.paint);
  grp.add(c.group);
  const base = uv3(cylBaseUV), ear = uv3(earUV), _w = V();
  const colliders = tine.map((x) => ({ obj: pivot, type: 'box', center: [x, 0, -L * 0.5], half: [tineW / 2 + 0.01, 0.09 * k, L * 0.5] }));
  return {
    group: grp, pivot, length: L, pivotUV, colliders,
    probes: [{ obj: pivot, p: V(0, 0.1 * k, -L), r: 0.05 * k }],
    // phi: 0 = stowed against the stick, ~2.6 = fully closed
    set(phi) {
      pivot.rotation.x = Math.PI + phi;
      pivot.updateMatrix();
      _w.copy(ear).applyMatrix4(pivot.matrix);
      c.set(base, _w);
    },
  };
}

// ------------------------------------------------------------------ buckets
const PROFILES = {
  bucket: { pts: [[0.1, -0.3], [0.05, 0.04], [0.12, 0.42], [0.4, 0.53], [0.66, 0.43], [0.78, 0.14], [0.84, -0.2]], r: [0, 0.06, 0.12, 0.3, 0.22, 0.12, 0], tooth: [0.3, -0.95], rk: 1.0 },
  trench: { pts: [[0.1, -0.27], [0.05, 0.04], [0.12, 0.41], [0.43, 0.51], [0.7, 0.4], [0.81, 0.12], [0.86, -0.17]], r: [0, 0.06, 0.12, 0.3, 0.2, 0.1, 0], tooth: [0.32, -0.95], rk: 0.96 },
  grading: { pts: [[0.12, -0.5], [0.06, 0.02], [0.12, 0.36], [0.38, 0.43], [0.62, 0.33], [0.79, 0.06], [0.84, -0.5]], r: [0, 0.06, 0.12, 0.28, 0.2, 0.1, 0], tooth: null, rk: 0.86 },
  rock: { pts: [[0.1, -0.3], [0.05, 0.04], [0.12, 0.42], [0.4, 0.53], [0.66, 0.43], [0.78, 0.14], [0.84, -0.2]], r: [0, 0.06, 0.12, 0.3, 0.22, 0.12, 0], tooth: [0.36, -0.93], rk: 1.02 },
  sieve: { pts: [[0.1, -0.3], [0.05, 0.04], [0.12, 0.42], [0.4, 0.53], [0.66, 0.43], [0.78, 0.14], [0.84, -0.2]], r: [0, 0.06, 0.12, 0.3, 0.22, 0.12, 0], tooth: [0.3, -0.95], rk: 1.0 },
  // high-capacity: deeper and longer, the teeth set lighter
  hcb: { pts: [[0.1, -0.34], [0.05, 0.04], [0.12, 0.47], [0.42, 0.6], [0.7, 0.5], [0.83, 0.16], [0.88, -0.24]], r: [0, 0.06, 0.12, 0.34, 0.25, 0.12, 0], tooth: [0.28, -0.96], rk: 1.06 },
};

function buildBucket(type, d, spec, width, livery) {
  const M = getMaterials();
  const { ps, k } = d;
  const pr = PROFILES[type];
  const R = spec.bucketR * pr.rk;
  const W = width;
  const grp = new THREE.Group();
  grp.name = 'bucket';
  const b = new G.PartBuilder();
  const heavy = type === 'rock';
  const tShell = (heavy ? 0.034 : 0.024) * k + 0.004;
  const tSide = (heavy ? 0.04 : 0.03) * k + 0.004;
  const col = livery.bucket ?? livery.paint;
  const dirtOpts = { noise: 0.06, dirt: 0.85, dirtAxis: [0, 0, 1], dirtY: -0.35 * R, dirtRange: 0.5 * R, dirtColor: [0.3, 0.24, 0.17] };
  // profile in tool frame: shift so the pins are at v = +-ps/2
  const P = pr.pts.map((p) => [p[0] * R, p[1] * R - ps / 2]);
  const radii = pr.r.map((r) => r * R);
  const path = filletPath(P, radii, 7);
  const A = P[0], Gp = P[P.length - 1], F = P[P.length - 2];
  // side plates
  const sidePts = path.slice();
  const sideSh = G.shape(dedupe(sidePts));
  for (const sx of [-1, 1]) b.add(G.xf(G.extrudeSide(sideSh, tSide, 0.008 * k, 1, 2), sx * (W / 2 - tSide / 2), 0, 0), col, dirtOpts);
  const innerW = W - 2 * tSide + 0.002;
  // shell/wrapper band
  if (type !== 'sieve') {
    b.add(G.extrudeSide(bandShape(path, tShell), innerW, 0.004, 1, 2), col, dirtOpts);
  } else {
    // riddle (skeleton) bucket: solid top and side plates, the back and floor made of flat bars
    // on edge with round bars through them, so the soil falls out between the bars
    const iC = path.findIndex((p) => p[0] > P[2][0] - 1e-6 && p[1] > P[2][1] - 0.05 * R);
    const top = path.slice(0, Math.max(2, iC + 1));
    const ribs = path.slice(Math.max(0, iC));
    b.add(G.extrudeSide(bandShape(top, tShell), innerW, 0.004, 1, 2), col, dirtOpts);
    // each bar stands proud of the shell line, deepest across the back and flush with the top
    // plate and the cutting edge at its ends
    const nP = ribs.length, web = 0.055 * k, tIn = tShell * 1.2;
    const swell = (j) => web * Math.pow(Math.sin((Math.PI * j) / (nP - 1)), 0.5);
    const ribSh = G.shape(dedupe([...offsetPath(ribs, (j) => -swell(j)), ...offsetPath(ribs, tIn).reverse()]));
    const ribT = 0.024 * k;
    const nR = Math.max(3, Math.round(innerW / (0.09 * k + 0.02)));
    for (let i = 0; i < nR; i++) {
      const x = -innerW / 2 + ribT / 2 + 0.004 + (i / (nR - 1)) * (innerW - ribT - 0.008);
      b.add(G.xf(G.extrudeSide(ribSh, ribT, 0.004, 1, 2), x, 0, 0), col, dirtOpts);
    }
    // cross bars through the middle of the bars' depth, side plate to side plate
    const mid = offsetPath(ribs, (j) => (tIn - swell(j)) / 2);
    const nX = 4;
    for (let m = 1; m <= nX; m++) {
      const p = mid[Math.round((m / (nX + 1)) * (nP - 1))];
      b.add(G.xf(G.cylX(0.017 * k, innerW + 0.004, 10), 0, p[1], -p[0]), col, dirtOpts);
    }
  }
  // top front reinforcement bar (spill lip)
  b.add(G.xf(G.roundBox(W, 0.07 * k, 0.07 * k, 0.02 * k), 0, A[1] + 0.02 * k, -A[0]), col, dirtOpts);
  // top plate stiffener between ears
  b.add(G.xf(G.roundBox(d.earGap + 0.08 * k, 0.03 * k, 0.24 * k, 0.01 * k), 0, ps / 2 - 0.01 * k, -(P[1][0] + 0.02 * k), 0.15), col);
  addEars(b, d, col, P[1][0] + 0.02 * k);
  // floor direction and cutting edge
  const fdu = Gp[0] - F[0], fdv = Gp[1] - F[1], fl = Math.hypot(fdu, fdv);
  const fu = fdu / fl, fv = fdv / fl;
  const nIn = [fv, -fu]; // interior normal for the floor
  const edgeLen = (type === 'grading' ? 0.26 : 0.2) * R;
  const edgeT = tShell * (heavy ? 2.4 : 2.0);
  {
    const cu = Gp[0] - fu * edgeLen * 0.45 + nIn[0] * edgeT * 0.35, cv = Gp[1] - fv * edgeLen * 0.45 + nIn[1] * edgeT * 0.35;
    b.add(G.xf(G.roundBox(W, edgeT, edgeLen, 0.006 * k, 1), 0, cv, -cu, Math.atan2(fv, fu)), type === 'grading' ? WORN : 0x4a4946, { noise: 0.08 });
    // bolt heads on a grading blade
    if (type === 'grading') {
      const nb = Math.round(W / (0.15 * k));
      for (let i = 0; i < nb; i++) {
        const x = -W / 2 + ((i + 0.5) / nb) * W;
        b.add(G.xf(G.cyl(0.018 * k, 0.012 * k, 6), x, cv + nIn[1] * edgeT * 0.55, -(cu + nIn[0] * edgeT * 0.55), Math.atan2(fv, fu) + Math.PI / 2), 0x2a2a2a);
      }
    }
  }
  // teeth
  let tip = [Gp[0], Gp[1]];
  const teethX = [];
  if (pr.tooth) {
    const tl = Math.hypot(pr.tooth[0], pr.tooth[1]);
    const du = pr.tooth[0] / tl, dv = pr.tooth[1] / tl;
    // tooth length so the tips sit at radius R from the bucket pin (u=0, v=-ps/2)
    const gx = Gp[0] / R, gy = (Gp[1] + ps / 2) / R;
    const gd = gx * du + gy * dv;
    const Lt = (-gd + Math.sqrt(Math.max(0.01, gd * gd - (gx * gx + gy * gy) + 1))) * R;
    let n = Math.max(2, Math.min(9, Math.round(W / (0.24 * Math.sqrt(spec.s)))));
    if (W < 0.35) n = 2;
    const spacing = n > 1 ? (W - 0.11 * k) / (n - 1) : 0;
    const ang = Math.atan2(dv, du);
    const tw = Math.min(0.11 * k, spacing * 0.7 || 0.11 * k);
    const adapter = G.loft([
      { z: -0.07 * R, w: tw * 0.95, h: edgeT * 2.3 },
      { z: 0.02 * R, w: tw, h: edgeT * 2.0 },
      { z: Lt * 0.5, w: tw * 0.82, h: edgeT * 1.5 },
    ], 0.35);
    const tiger = heavy;
    const toothG = G.loft([
      { z: Lt * 0.42, w: tw * 0.98, h: edgeT * 1.75 },
      { z: Lt * 0.62, w: tw * (tiger ? 0.7 : 0.92), h: edgeT * 1.35, dy: -edgeT * 0.1 },
      { z: Lt * 0.85, w: tw * (tiger ? 0.4 : 0.78), h: edgeT * 0.8, dy: -edgeT * 0.2 },
      { z: Lt, w: tw * (tiger ? 0.12 : 0.62), h: edgeT * 0.2, dy: -edgeT * 0.3 },
    ], 0.3);
    for (let i = 0; i < n; i++) {
      const x = -W / 2 + 0.055 * k + i * spacing;
      const vOff = type === 'rock' ? (1 - Math.abs(x) / (W / 2)) * 0.06 * R : 0;
      teethX.push(x);
      b.add(G.xf(adapter.clone(), x, Gp[1] + dv * vOff + nIn[1] * edgeT * 0.2, -(Gp[0] + du * vOff + nIn[0] * edgeT * 0.2), ang), 0x3e3d3b, { noise: 0.08 });
      b.add(G.xf(toothG.clone(), x, Gp[1] + dv * vOff + nIn[1] * edgeT * 0.2, -(Gp[0] + du * vOff + nIn[0] * edgeT * 0.2), ang), 0x6f6d68, { noise: 0.12 });
      // retaining pin
      b.add(G.xf(G.cylX(0.012 * k, tw * 1.02, 6), x, Gp[1] + dv * Lt * 0.45 + nIn[1] * edgeT * 0.2, -(Gp[0] + du * Lt * 0.45 + nIn[0] * edgeT * 0.2)), 0x222222);
    }
    tip = [Gp[0] + du * Lt, Gp[1] + dv * Lt];
    // side cutters
    for (const sx of [-1, 1]) {
      b.add(G.xf(G.roundBox(tSide * 1.4, 0.12 * R, 0.07 * R, 0.01 * k), sx * (W / 2 - tSide * 0.6), Gp[1] + 0.05 * R, -(Gp[0] - 0.03 * R)), 0x444441);
    }
  }
  // wear strips on the heel and lifting eye on the back
  const outer = offsetPath(path, -0.004);
  const iF = path.length - 12;
  // (a riddle bucket has nothing under the heel to bolt them to)
  for (const x of type === 'sieve' ? [] : [-W * 0.3, 0, W * 0.3]) {
    for (let j = Math.max(1, iF - 16); j < iF; j += 6) {
      const p = outer[j], q = outer[j + 4];
      if (!q) continue;
      const bx = segBox(p, q, 0.022 * k, 0.07 * k, -0.01 * k);
      const g = G.box(0.07 * k, 0.022 * k, bx.half[2] * 2);
      b.add(G.xf(g, x, bx.center[1], bx.center[2], bx.rotX), 0x4b4a47, { noise: 0.1 });
    }
  }
  const iD = path.findIndex((p) => p[1] > P[3][1] - 0.02 * R);
  if (iD > 0 && type !== 'sieve') {
    const p = outer[iD];
    b.add(G.xf(G.torus(0.05 * k, 0.016 * k, 6, 12, Math.PI), 0, p[1] + 0.02 * k, -p[0], 0, Math.PI / 2, -Math.PI / 2), DSTEEL);
  }
  if (heavy) {
    // extra side wear plates & bottom wear bars
    for (const sx of [-1, 1]) {
      const wp = dedupe(path.slice(-18));
      wp.push([Gp[0] - 0.12 * R, Gp[1] + 0.25 * R]);
      b.add(G.xf(G.extrudeSide(G.shape(wp), 0.02 * k, 0.005, 1, 1), sx * (W / 2 + 0.01 * k), 0, 0), 0x47464a, { noise: 0.1 });
    }
  }
  grp.add(mesh(b.build(), M.paint));

  // ---- simulation metadata
  const inner = offsetPath(path, tShell);
  const interior = dedupe(inner);
  const capacity = polyArea(interior) * (W - 2 * tSide);
  const colliders = [];
  const nSeg = 6;
  const idx = (t) => Math.min(path.length - 1, Math.round(t * (path.length - 1)));
  for (let i = 0; i < nSeg; i++) {
    const p = path[idx(i / nSeg)], q = path[idx((i + 1) / nSeg)];
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.02) continue;
    colliders.push({ obj: grp, ...segBox(p, q, tShell * 2.5, W, tShell * 0.8) });
  }
  // side plates as convex hulls
  for (const sx of [-1, 1]) {
    const pts = [];
    for (let i = 0; i < path.length; i += 3) for (const dx of [-tSide / 2, tSide / 2]) pts.push([sx * (W / 2 - tSide / 2) + dx, path[i][1], -path[i][0]]);
    colliders.push({ obj: grp, type: 'hull', points: pts });
  }
  // probes: points along the outer shell for ground pressure, at both corners and centre
  const probes = [];
  for (let i = Math.floor(path.length * 0.25); i < path.length; i += Math.max(2, Math.floor(path.length / 10))) {
    const p = outer[i];
    for (const x of [-W / 2 + 0.05, 0, W / 2 - 0.05]) probes.push({ obj: grp, p: V(x, p[1], -p[0]), r: 0.03 });
  }
  const cutPts = [];
  const nc = Math.max(3, Math.round(W / 0.2) + 1);
  for (let i = 0; i < nc; i++) cutPts.push(V(-W / 2 + (i / (nc - 1)) * W, tip[1], -tip[0]));
  const mass = (type === 'rock' ? 1.35 : type === 'grading' ? 0.75 : type === 'sieve' ? 0.85 : type === 'hcb' ? 0.92 : 1.0) * 620 * W * R * R * (0.6 + 0.4 * d.s);
  return {
    group: grp, kind: 'bucket', type, width: W, R, colliders, probes,
    meta: {
      tip, lip: Gp, mouth: [inner[0], inner[inner.length - 1]], interior, capacity, innerW: W - 2 * tSide,
      teethX, cutPts, path, sieve: type === 'sieve', smooth: type === 'grading', heavy,
      shellT: tShell,
    },
    mass,
  };
}

// ------------------------------------------------------------------ hydraulic breaker
function buildBreaker(d, spec, livery) {
  const M = getMaterials();
  const { ps, k } = d;
  const s = spec.s;
  const grp = new THREE.Group();
  grp.name = 'breaker';
  const b = new G.PartBuilder();
  const hb = 0.3 * k, Lh = 1.45 * s, wH = 0.44 * s, dH = 0.4 * s;
  const col = 0x2b2b2b, acc = livery.paint;
  addEars(b, d, col, hb * 0.9, d.earGap);
  // top bracket box
  b.add(G.xf(G.roundBox(d.earGap + 0.1 * k, ps + 0.2 * k, hb * 0.6, 0.03 * k), 0, 0, -hb * 0.85), col, { noise: 0.05 });
  // housing (silenced box) with side windows
  const hz0 = hb * 1.1, hz1 = hz0 + Lh;
  b.add(G.xf(G.roundBox(wH, dH, Lh, 0.05 * s, 3), 0, 0, -(hz0 + Lh / 2)), acc, { noise: 0.05, dirt: 0.6, dirtAxis: [0, 0, 1], dirtY: -(hz1 - 0.3 * s), dirtRange: 0.6 * s });
  for (const sx of [-1, 1]) {
    b.add(G.xf(G.roundBox(0.012 * s, dH * 0.6, Lh * 0.3, 0.005 * s), sx * (wH / 2 + 0.004 * s), 0, -(hz0 + Lh * 0.3)), 0x1a1a1a);
    for (let i = 0; i < 4; i++) b.add(G.xf(G.cylX(0.02 * s, wH + 0.02 * s, 6), 0, dH * 0.33, -(hz0 + 0.1 * s + i * Lh * 0.26)), 0x555555);
  }
  // wear plate on the front & lifting eye
  b.add(G.xf(G.roundBox(wH * 0.8, 0.015 * s, Lh * 0.6, 0.005 * s), 0, -dH / 2 - 0.006 * s, -(hz0 + Lh * 0.55)), 0x3c3c3c);
  // front head / bushing
  b.add(G.xf(G.lathe([[0.001, 0], [0.16 * s, 0], [0.16 * s, 0.1 * s], [0.12 * s, 0.18 * s], [0.1 * s, 0.22 * s], [0.001, 0.22 * s]], 20), 0, 0, -hz1, -Math.PI / 2, 0, 0), 0x333333);
  // hoses
  const hoses = [
    hoseTube([[0.06 * k, ps / 2 + 0.06 * k, 0.05 * k], [0.1 * k, ps / 2 + 0.15 * k, -hb * 0.5], [0.12 * s, dH / 2 + 0.03 * s, -hz0 - 0.1 * s]], 0.02 * s),
    hoseTube([[-0.06 * k, ps / 2 + 0.06 * k, 0.05 * k], [-0.1 * k, ps / 2 + 0.15 * k, -hb * 0.5], [-0.12 * s, dH / 2 + 0.03 * s, -hz0 - 0.1 * s]], 0.02 * s),
  ];
  grp.add(mesh(G.merge([b.build(), ...hoses]), M.paint));
  // decal
  const dec = new THREE.Mesh(new THREE.PlaneGeometry(Lh * 0.55, Lh * 0.12), M.decal('TERRAX HB', '#151515', 512, 96, 70));
  for (const sx of [-1, 1]) {
    const m = dec.clone();
    m.position.set(sx * (wH / 2 + 0.003), 0, -(hz0 + Lh * 0.62));
    m.rotation.set(0, sx * Math.PI / 2, sx * Math.PI / 2);
    grp.add(m);
  }
  // chisel (moves)
  const chisel = new THREE.Group();
  chisel.position.z = -(hz1 + 0.2 * s);
  const cr = 0.07 * s, cl = 0.55 * s;
  const cg = G.merge([
    G.paint(G.xf(G.lathe([[cr, 0.2 * s], [cr, -cl + 0.12 * s], [cr * 0.35, -cl], [0.001, -cl - 0.005]], 16), 0, 0, 0, -Math.PI / 2, 0, 0), 0x8e8b84, { noise: 0.1 }),
  ]);
  // chisel tip is wedge-like: flatten one axis
  cg.scale(1, 0.8, 1);
  chisel.add(mesh(cg, M.steel));
  grp.add(chisel);
  const tipZ = -(hz1 + 0.2 * s + cl);
  return {
    group: grp, kind: 'breaker', width: wH, R: -tipZ, chisel,
    colliders: [
      { obj: grp, type: 'box', center: [0, 0, -(hz0 + Lh / 2)], half: [wH / 2, dH / 2, Lh / 2 + hb * 0.3] },
      { obj: chisel, type: 'capsule', a: [0, 0, 0], b: [0, 0, -cl + cr], r: cr },
    ],
    probes: [{ obj: grp, p: V(0, 0, tipZ + 0.02), r: 0.03 }, { obj: grp, p: V(0, 0, -hz1), r: 0.17 * s }],
    meta: { tip: [-tipZ, 0], chiselRest: -(hz1 + 0.2 * s), stroke: 0.05 * s },
    mass: 1700 * s ** 3,
  };
}

// ------------------------------------------------------------------ pallet forks
function buildForks(d, spec, livery) {
  const M = getMaterials();
  const { ps, k } = d;
  const s = spec.s;
  const grp = new THREE.Group();
  grp.name = 'forks';
  const b = new G.PartBuilder();
  const Hf = 0.72 * s + 0.16, Wf = 1.05 * s + 0.2, Lt = 1.0 * s + 0.25;
  const tw = 0.1 * s + 0.02, tt = 0.04 * s + 0.012;
  const col = 0x2c2c2c;
  const mount = 0.2 * k;
  addEars(b, d, col, mount);
  // frame: two uprights, top & bottom bars, carriage and backrest grid. Frame plane at v ~ fv;
  // the tines stand off the +v face, so with the frame hanging straight down they point away from the cab.
  const fv = 0.04 * k;
  b.add(G.xf(G.roundBox(d.earGap + 0.08 * k, ps + 0.2 * k, 0.12 * k, 0.02 * k), 0, 0, -mount * 1.05), col);
  for (const sx of [-1, 1]) b.add(G.xf(G.roundBox(0.07 * s + 0.02, 0.09 * s + 0.02, Hf, 0.012 * s), sx * (Wf / 2 - 0.05 * s), fv, -(mount + Hf / 2)), col, { noise: 0.05 });
  b.add(G.xf(G.roundBox(Wf, 0.1 * s + 0.03, 0.09 * s + 0.03, 0.015 * s), 0, fv, -(mount + 0.06 * s)), col);
  // fork carriage bar (tines hang on it) and the bottom bar the heels bear against
  b.add(G.xf(G.cylX(0.045 * s + 0.012, Wf + 0.04 * s, 14), 0, fv + 0.02 * s, -(mount + Hf * 0.32)), 0x3a3a3a);
  b.add(G.xf(G.roundBox(Wf, 0.08 * s + 0.02, 0.07 * s + 0.02, 0.015 * s), 0, fv, -(mount + Hf - 0.035 * s)), col);
  // load backrest: vertical flats on the tine side
  for (let i = 1; i < 5; i++) {
    const x = -Wf / 2 + (i / 5) * Wf;
    b.add(G.xf(G.roundBox(0.025 * s + 0.01, 0.025 * s + 0.01, Hf * 0.68, 0.006), x, fv + 0.045 * s + 0.01, -(mount + Hf * 0.62)), col);
  }
  // tines (L shape): vertical shank on the +v face, blade along +v at the bottom
  // set to suit standard 1200 x 1000 four-way pallets (and lifting pipes, blocks and bags)
  const tx = Math.min(Wf * 0.33, 0.24);
  const tineX = [-tx, tx];
  const tines = [];
  const v1 = fv + 0.06 * s + 0.01;
  for (const x of tineX) {
    const shankTop = mount + Hf * 0.26, bottom = mount + Hf + 0.02 * s;
    const prof = [[shankTop, v1], [shankTop, v1 + tt], [bottom - tt, v1 + tt], [bottom - tt, v1 + Lt * 0.85], [bottom - tt * 0.35, v1 + Lt], [bottom, v1 + Lt], [bottom, v1]];
    const sh = G.filletShape(prof, [0.01, 0.01, tt * 0.8, 0.02, 0.006, 0.004, tt * 1.2]);
    b.add(G.xf(G.extrudeSide(sh, tw, 0.006 * s), x, 0, 0), 0x3f3e3c, { noise: 0.08 });
    // hook over the carriage bar
    b.add(G.xf(G.roundBox(tw * 1.02, tt * 1.4, 0.1 * s, 0.01 * s), x, fv + 0.03 * s, -(mount + Hf * 0.3)), 0x3a3a3a);
    // locking pin on the hook
    b.add(G.xf(G.cylX(0.012 * s + 0.004, tw * 1.25, 8), x, fv + 0.05 * s, -(mount + Hf * 0.27)), 0x8a8a86);
    tines.push({ x, top: bottom - tt, v0: v1 + Lt, v1 });
  }
  grp.add(mesh(b.build(), M.paint));
  const colliders = tines.map((t) => ({ obj: grp, type: 'box', center: [t.x, (t.v0 + t.v1) / 2, -(t.top + tt / 2)], half: [tw / 2, Lt / 2, tt / 2] }));
  colliders.push({ obj: grp, type: 'box', center: [0, fv, -(mount + Hf / 2)], half: [Wf / 2, 0.06 * s, Hf / 2] });
  const probes = [];
  for (const t of tines) for (const f of [0.05, 0.5, 0.95]) probes.push({ obj: grp, p: V(t.x, t.v0 + (t.v1 - t.v0) * f, -(t.top + tt) + 0.02), r: 0.02 });
  probes.push({ obj: grp, p: V(0, fv, -(mount + Hf) + 0.06), r: 0.06 });
  return {
    group: grp, kind: 'forks', width: Wf, R: mount + Hf, colliders, probes,
    meta: { tip: [mount + Hf, v1 + Lt], tines, tineLen: Lt, tineT: tt, frameH: Hf, mount },
    mass: 420 * s ** 2 + 60,
  };
}

// ------------------------------------------------------------------ sorting grapple / grapple saw
// The grapple saw is a log grapple with a hydraulic chainsaw beside the jaws: the bar swings down
// through the throat, across whatever the jaws hold, in a plane just outside the jaw fingers.
function buildGrapple(d, spec, livery, saw = false) {
  const M = getMaterials();
  const { ps, k } = d;
  const s = spec.s;
  const grp = new THREE.Group();
  grp.name = saw ? 'grapple-saw' : 'grapple';
  const b = new G.PartBuilder();
  const col = livery.paint;
  const mount = 0.2 * k;
  addEars(b, d, 0x2c2c2c, mount);
  b.add(G.xf(G.roundBox(d.earGap + 0.08 * k, ps + 0.18 * k, 0.12 * k, 0.02 * k), 0, 0, -mount * 1.05), 0x2c2c2c);
  // own rotator
  const rot = new THREE.Group();
  rot.position.z = -(mount + 0.12 * k);
  grp.add(rot);
  b.add(G.xf(G.lathe([[0.001, 0], [0.2 * s, 0], [0.21 * s, 0.03 * s], [0.21 * s, 0.1 * s], [0.001, 0.1 * s]], 24), 0, 0, -(mount + 0.06 * k), -Math.PI / 2, 0, 0), 0x2a2a2a);
  grp.add(mesh(b.build(), M.paint));
  const hb = new G.PartBuilder();
  const headH = 0.32 * s, headW = 0.5 * s, headD = 0.36 * s;
  hb.add(G.xf(G.lathe([[0.001, 0], [0.19 * s, 0], [0.19 * s, 0.07 * s], [0.001, 0.07 * s]], 24), 0, 0, 0, -Math.PI / 2, 0, 0), 0x333333);
  hb.add(G.xf(G.roundBox(headW, headD, headH, 0.04 * s, 3), 0, 0, -(0.07 * s + headH / 2)), col, { noise: 0.05 });
  // jaw cylinders (visual, inside the head) and pivot bosses
  const pivZ = -(0.07 * s + headH * 0.8);
  for (const sy of [-1, 1]) hb.add(G.xf(G.cylX(0.06 * s, headW + 0.06 * s, 14), 0, sy * 0.1 * s, pivZ), DSTEEL);
  rot.add(mesh(hb.build(), M.paint));
  // jaws
  const jawL = 0.95 * s;
  const mkJaw = (fingers, side) => {
    const g = new THREE.Group();
    g.position.set(0, side * 0.1 * s, pivZ);
    const jb = new G.PartBuilder();
    const prof = [[-0.06 * s, 0], [0.12 * s, side * 0.12 * s], [0.5 * jawL, side * 0.2 * s], [0.85 * jawL, side * 0.1 * s], [jawL, -side * 0.06 * s], [0.9 * jawL, -side * 0.08 * s], [0.6 * jawL, side * 0.04 * s], [0.3 * jawL, side * 0.03 * s], [0.06 * s, -side * 0.04 * s]];
    const sh = G.filletShape(side > 0 ? prof : prof.slice().reverse(), 0.035 * s);
    const fw = 0.06 * s + 0.01;
    const span = headW * (saw ? 1.05 : 1.25);
    for (let i = 0; i < fingers; i++) {
      const x = fingers === 1 ? 0 : -span / 2 + (i / (fingers - 1)) * span;
      jb.add(G.xf(G.extrudeSide(sh, fw, 0.01 * s), x + (fingers === 2 ? 0 : 0), 0, 0), col, { noise: 0.05, dirt: 0.5, dirtAxis: [0, 0, 1], dirtY: -0.6 * jawL, dirtRange: 0.4 * jawL });
    }
    jb.add(G.xf(G.cylX(0.04 * s, span + fw, 12), 0, side * 0.14 * s, -0.45 * jawL), col);
    jb.add(G.xf(G.cylX(0.065 * s, headW * 0.9, 14), 0, 0, 0), DSTEEL);
    g.add(mesh(jb.build(), M.paint));
    rot.add(g);
    return g;
  };
  const jawA = mkJaw(saw ? 2 : 3, 1), jawB = mkJaw(2, -1);
  const spanC = headW * (saw ? 1.05 : 1.25) * 1.2;
  const jawCol = (jaw, side) => [-0.3, 0, 0.3].map((xf) => ({ obj: jaw, type: 'box', center: [xf * spanC, side * 0.08 * s, -jawL * 0.55], half: [0.04 * s + 0.01, 0.07 * s, jawL * 0.45] }));
  // the saw: motor housing on the +X side of the head, bar pivoting about X just outside the fingers
  let sawUnit = null;
  if (saw) {
    const xs = headW * 0.62 + 0.05 * s, yp = 0.3 * s, zp = pivZ - 0.12 * s, Lb = 0.92 * s + 0.04;
    const sb = new G.PartBuilder();
    // housing: from the head side down to the pivot, with a guard over the bar root
    sb.add(G.xf(G.roundBox(xs - headW / 2 + 0.05 * s, 0.46 * s, headH * 0.9, 0.03 * s, 3), (headW / 2 + xs) / 2 - 0.01 * s, 0.1 * s, -(0.07 * s + headH * 0.5)), col, { noise: 0.05, dirt: 0.3, dirtAxis: [0, 0, 1], dirtY: -0.3 * s, dirtRange: 0.2 * s });
    sb.add(G.xf(G.roundBox(0.1 * s, 0.22 * s, 0.28 * s, 0.025 * s, 2), xs + 0.03 * s, yp - 0.02 * s, zp + 0.13 * s), col, { noise: 0.05 });
    // hydraulic motor with its hoses
    sb.add(G.xf(G.cylX(0.065 * s, 0.12 * s, 16), xs + 0.11 * s, yp, zp), DSTEEL);
    sb.add(G.xf(G.cylX(0.04 * s, 0.05 * s, 12), xs + 0.19 * s, yp, zp), STEEL);
    for (const dz of [0.05, 0.12]) sb.add(G.cylBetween(V(xs + 0.16 * s, yp + 0.03 * s, zp + dz * s), V(headW / 2 + 0.06 * s, 0.05 * s, -(0.07 * s + headH * 0.2)), 0.016 * s, 6), HOSE);
    rot.add(mesh(sb.build(), M.paint));
    const pivot = new THREE.Group();
    pivot.position.set(xs, yp, zp);
    rot.add(pivot);
    // the bar points along +Z when stowed (up beside the head); +rotation.x swings it down through the throat
    const bb = new G.PartBuilder();
    const w0 = 0.12 * s, w1 = 0.075 * s;
    const barPts = [[0.07 * s, -w0 / 2], [-Lb + w1 / 2, -w1 / 2], [-Lb, 0], [-Lb + w1 / 2, w1 / 2], [0.07 * s, w0 / 2]];
    bb.add(G.extrudeSide(G.filletShape(barPts, [0.02 * s, w1 * 0.4, w1 * 0.5, w1 * 0.4, 0.02 * s]), 0.012 * s + 0.004, 0.002), 0xb8bcbf, { noise: 0.05 });
    // the chain round its edge: dark teeth on a slightly bigger outline
    const cw0 = w0 + 0.03 * s, cw1 = w1 + 0.03 * s;
    const chainPts = [[0.05 * s, -cw0 / 2], [-Lb - 0.015 * s + cw1 / 2, -cw1 / 2], [-Lb - 0.015 * s, 0], [-Lb - 0.015 * s + cw1 / 2, cw1 / 2], [0.05 * s, cw0 / 2]];
    bb.add(G.extrudeSide(G.filletShape(chainPts, [0.02 * s, cw1 * 0.4, cw1 * 0.5, cw1 * 0.4, 0.02 * s]), 0.007 * s + 0.003, 0.001), 0x2a2a2a, { noise: 0.25 });
    // sprocket cover at the root
    bb.add(G.xf(G.cylX(0.075 * s, 0.05 * s, 18), 0.02 * s, 0, 0), col);
    pivot.add(mesh(bb.build(), M.steel));
    // the cut: in the plane x = xs, swept from the pivot out to Lb; a log centred in the throat
    // is crossed between about 100 and 190 degrees
    sawUnit = { pivot, xs, yp, zp, Lb, phiMax: 3.55, zc: pivZ - jawL * 0.55 };
  }
  return {
    group: grp, kind: 'grapple', variant: saw ? 'saw' : null, width: headW * 1.4, R: mount + 0.12 * k + 0.07 * s + headH * 0.8 + jawL, rot, jawA, jawB, saw: sawUnit,
    colliders: [{ obj: rot, type: 'box', center: [0, 0, -(0.07 * s + headH / 2)], half: [headW / 2, headD / 2, headH / 2] }, ...jawCol(jawA, 1), ...jawCol(jawB, -1)],
    probes: [{ obj: jawA, p: V(0, -0.05 * s, -jawL + 0.04), r: 0.04 }, { obj: jawB, p: V(0, 0.05 * s, -jawL + 0.04), r: 0.04 }],
    meta: { jawL, open: 0, throatZ: pivZ - jawL * 0.55 },
    mass: 1100 * s ** 3 + 40 + (saw ? 260 * s ** 3 : 0),
    setSaw(phase) { if (sawUnit) sawUnit.pivot.rotation.x = phase * sawUnit.phiMax; },
    // open: 0 closed .. 1 fully open; rotation about the tool axis
    set(open, rotation) {
      const a = 0.06 + open * 0.95;
      jawA.rotation.x = a;
      jawB.rotation.x = -a;
      rot.rotation.z = rotation;
    },
  };
}

// ------------------------------------------------------------------ earth auger (hangs)
function buildAuger(d, spec, livery, diam) {
  const M = getMaterials();
  const { ps, k } = d;
  const s = spec.s;
  const grp = new THREE.Group();
  grp.name = 'auger';
  const b = new G.PartBuilder();
  const mount = 0.2 * k;
  addEars(b, d, 0x2c2c2c, mount);
  b.add(G.xf(G.roundBox(d.earGap + 0.08 * k, ps + 0.18 * k, 0.12 * k, 0.02 * k), 0, 0, -mount * 1.05), 0x2c2c2c);
  // hanger lugs
  for (const sx of [-1, 1]) b.add(G.xf(G.roundBox(0.03 * k, 0.12 * k, 0.16 * k, 0.012 * k), sx * 0.07 * k, 0, -(mount + 0.18 * k)), 0x2c2c2c);
  grp.add(mesh(b.build(), M.paint));
  // hanging assembly: pivot under the bracket (two axes)
  const hang = new THREE.Group();
  hang.position.z = -(mount + 0.22 * k);
  grp.add(hang);
  const hb = new G.PartBuilder();
  hb.add(G.cylX(0.05 * k, 0.16 * k, 12), DSTEEL);
  hb.add(G.xf(G.roundBox(0.1 * k, 0.1 * k, 0.16 * k, 0.02 * k), 0, 0, -0.08 * k), 0x2c2c2c);
  const dl = 0.55 * s + 0.1;
  hb.add(G.xf(G.lathe([[0.001, 0], [0.15 * s, 0], [0.16 * s, 0.03 * s], [0.16 * s, dl * 0.7], [0.12 * s, dl * 0.8], [0.12 * s, dl], [0.001, dl]], 20), 0, 0, -0.15 * k, -Math.PI / 2, 0, 0), livery.paint, { noise: 0.04 });
  hb.add(G.xf(G.roundBox(0.02 * s, 0.08 * s, dl * 0.5, 0.005 * s), 0.16 * s, 0, -(0.15 * k + dl * 0.35)), 0x1c1c1c);
  const hoses = [hoseTube([[0.03 * k, 0.05 * k, 0.05 * k], [0.12 * s, 0.1 * s, -0.12 * k], [0.15 * s, 0.05 * s, -(0.15 * k + 0.08 * s)]], 0.014 * s + 0.004)];
  hang.add(mesh(G.merge([hb.build(), ...hoses]), M.paint));
  // spinning auger
  const spin = new THREE.Group();
  spin.position.z = -(0.15 * k + dl);
  hang.add(spin);
  const fl = 1.5 * s + 0.4;
  const ab = new G.PartBuilder();
  ab.add(G.xf(G.cylZ(0.05 * s + 0.015, fl + 0.12 * s, 10), 0, 0, -(fl / 2 + 0.06 * s)), 0x3d3d3d);
  ab.add(G.xf(G.roundBox(0.09 * s + 0.02, 0.09 * s + 0.02, 0.12 * s, 0.01), 0, 0, -0.06 * s), 0x2e2e2e);
  // helical flight as a swept strip
  const turns = Math.max(3, Math.round(fl / (diam * 0.75)));
  const segs = turns * 24;
  const pos = [];
  const rIn = 0.05 * s + 0.015, rOut = diam / 2;
  const th = 0.012 * s + 0.006;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * turns * Math.PI * 2, a1 = ((i + 1) / segs) * turns * Math.PI * 2;
    const z0 = -0.15 * s - (i / segs) * (fl - 0.2 * s), z1 = -0.15 * s - ((i + 1) / segs) * (fl - 0.2 * s);
    for (const off of [0, th]) {
      const p = (r, a, z) => [Math.cos(a) * r, Math.sin(a) * r, z - off];
      const A = p(rIn, a0, z0), B = p(rOut, a0, z0), C = p(rOut, a1, z1), D = p(rIn, a1, z1);
      if (off === 0) pos.push(...A, ...B, ...C, ...A, ...C, ...D);
      else pos.push(...A, ...C, ...B, ...A, ...D, ...C);
    }
    const p = (r, a, z) => [Math.cos(a) * r, Math.sin(a) * r, z];
    const B0 = p(rOut, a0, z0), C0 = p(rOut, a1, z1), B1 = p(rOut, a0, z0 - th), C1 = p(rOut, a1, z1 - th);
    pos.push(...B0, ...B1, ...C1, ...B0, ...C1, ...C0);
  }
  const fg = new THREE.BufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  fg.computeVertexNormals();
  ab.add(fg, 0x6a6862, { noise: 0.08 });
  // pilot bit and cutting teeth
  ab.add(G.xf(G.lathe([[0.04 * s + 0.01, 0], [0.03 * s + 0.008, 0.08 * s], [0.001, 0.16 * s]], 8), 0, 0, -(fl + 0.02 * s), Math.PI / 2, 0, 0), 0x8c8a84);
  for (const sx of [-1, 1]) ab.add(G.xf(G.roundBox(rOut * 0.8, 0.03 * s + 0.01, 0.04 * s + 0.01, 0.006), sx * rOut * 0.5, 0, -(fl - 0.02 * s), 0, 0, sx * 0.3), 0x7d7b75);
  spin.add(mesh(ab.build(), M.steel));
  const tipLocal = V(0, 0, -(fl + 0.18 * s));
  return {
    group: grp, kind: 'auger', width: diam, R: mount + 0.22 * k + 0.15 * k + dl + fl, hang, spin,
    colliders: [{ obj: spin, type: 'capsule', a: [0, 0, -0.1 * s], b: [0, 0, -fl], r: diam / 2 }, { obj: hang, type: 'box', center: [0, 0, -(0.15 * k + dl / 2)], half: [0.16 * s, 0.16 * s, dl / 2] }],
    probes: [{ obj: spin, p: V(0, 0, tipLocal.z + diam / 2), r: diam / 2 }],
    meta: { flight: fl, diam, tipLocal },
    mass: 380 * s ** 2 + 90 * diam,
    hangs: true,
  };
}

// ------------------------------------------------------------------ ripper tooth
function buildRipper(d, spec, livery) {
  const M = getMaterials();
  const { ps, k } = d;
  const s = spec.s;
  const grp = new THREE.Group();
  grp.name = 'ripper';
  const b = new G.PartBuilder();
  const R = spec.bucketR * 1.05;
  const col = livery.bucket ?? livery.paint;
  const top = 0.08 * k;
  // single shank profile: wide at the pins, curving towards -v like a claw
  const prof = [
    [top, -ps / 2 - 0.18 * k], [top - 0.02 * k, ps / 2 + 0.18 * k], [0.35 * R, ps / 2 + 0.05 * k], [0.62 * R, 0.08 * R],
    [0.8 * R, -0.12 * R], [0.86 * R, -0.3 * R], [0.8 * R, -0.36 * R], [0.62 * R, -0.24 * R], [0.42 * R, -0.16 * R], [0.25 * R, -ps / 2 - 0.1 * k],
  ];
  const sh = G.filletShape(prof, [0.05 * k, 0.08 * k, 0.25 * R, 0.25 * R, 0.12 * R, 0.03 * R, 0.02 * R, 0.15 * R, 0.2 * R, 0.1 * R]);
  const sw = 0.09 * s + 0.02;
  b.add(G.extrudeSide(sh, sw, 0.012 * s), col, { noise: 0.05, dirt: 0.8, dirtAxis: [0, 0, 1], dirtY: -0.45 * R, dirtRange: 0.4 * R });
  // side cheek plates near the top
  for (const sx of [-1, 1]) {
    const cp = G.filletShape([[top + 0.02 * k, -ps / 2 - 0.15 * k], [top, ps / 2 + 0.15 * k], [0.3 * R, ps / 2], [0.32 * R, -ps / 2 - 0.05 * k]], 0.05 * k);
    b.add(G.xf(G.extrudeSide(cp, 0.03 * k, 0.006 * k), sx * (sw / 2 + 0.015 * k), 0, 0), col);
  }
  b.add(G.xf(G.roundBox(d.earGap + 0.08 * k, ps + 0.36 * k, 0.1 * k, 0.02 * k), 0, 0, -top * 1.1), col);
  addEars(b, d, col, top);
  // tooth tip
  const tipDir = [0.25, -0.97];
  const ang = Math.atan2(tipDir[1], tipDir[0]);
  const tooth = G.loft([{ z: -0.05 * R, w: sw * 1.15, h: 0.12 * s }, { z: 0.06 * R, w: sw * 1.05, h: 0.1 * s }, { z: 0.16 * R, w: sw * 0.7, h: 0.05 * s, dy: -0.01 * s }, { z: 0.22 * R, w: sw * 0.3, h: 0.012 * s, dy: -0.02 * s }], 0.3);
  const base = [0.84 * R, -0.3 * R];
  b.add(G.xf(tooth, 0, base[1], -base[0], ang), 0x6e6c67, { noise: 0.1 });
  // wear strips on the leading edge
  for (let i = 0; i < 3; i++) b.add(G.xf(G.roundBox(sw * 1.05, 0.02 * s, 0.12 * R, 0.005), 0, -0.12 * R - i * 0.06 * R, -(0.62 * R + i * 0.07 * R), -1.0 - i * 0.2), 0x4a4947);
  grp.add(mesh(b.build(), M.paint));
  const tip = [base[0] + tipDir[0] * 0.22 * R, base[1] + tipDir[1] * 0.22 * R];
  return {
    group: grp, kind: 'ripper', width: sw, R,
    colliders: [{ obj: grp, type: 'hull', points: prof.flatMap((p) => [[-sw / 2, p[1], -p[0]], [sw / 2, p[1], -p[0]]]) }],
    probes: [{ obj: grp, p: V(0, tip[1], -tip[0]), r: 0.03 }, { obj: grp, p: V(0, -0.1 * R, -0.7 * R), r: 0.06 }],
    meta: { tip, cutPts: [V(0, tip[1], -tip[0])] },
    mass: 900 * s ** 3 + 30,
  };
}

// ------------------------------------------------------------------ compaction plate
function buildCompactor(d, spec, livery) {
  const M = getMaterials();
  const { ps, k } = d;
  const s = spec.s;
  const grp = new THREE.Group();
  grp.name = 'compactor';
  const b = new G.PartBuilder();
  const mount = 0.2 * k, H = 0.62 * s + 0.12;
  const pw = 0.75 * s + 0.12, pl = 0.95 * s + 0.15;
  const col = livery.paint;
  addEars(b, d, 0x2c2c2c, mount);
  b.add(G.xf(G.roundBox(d.earGap + 0.1 * k, ps + 0.22 * k, 0.12 * k, 0.02 * k), 0, 0, -mount * 1.05), 0x2c2c2c);
  // upper frame
  b.add(G.xf(G.roundBox(pw * 0.8, pl * 0.7, 0.08 * s + 0.02, 0.02 * s), 0, 0, -(mount + 0.12 * k)), 0x2c2c2c);
  grp.add(mesh(b.build(), M.paint));
  // vibrating lower part
  const vib = new THREE.Group();
  vib.position.z = -(mount + 0.12 * k + 0.05 * s);
  grp.add(vib);
  const vb = new G.PartBuilder();
  // rubber mounts
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) vb.add(G.xf(G.cylZ(0.05 * s + 0.01, 0.12 * s + 0.02, 12), sx * pw * 0.3, sy * pl * 0.28, -(0.06 * s + 0.01)), 0x151515);
  const hz = 0.12 * s + 0.02;
  vb.add(G.xf(G.roundBox(pw * 0.78, pl * 0.66, 0.06 * s + 0.02, 0.015 * s), 0, 0, -(hz + 0.03 * s)), 0x2c2c2c);
  // vibrating frame side plates down to the base plate
  for (const sx of [-1, 1]) {
    const sp = G.filletShape([[hz, -pl * 0.3], [hz, pl * 0.3], [H - 0.05 * s, pl * 0.42], [H - 0.05 * s, -pl * 0.42]], 0.03 * s);
    vb.add(G.xf(G.extrudeSide(sp, 0.035 * s + 0.01, 0.008 * s), sx * pw * 0.36, 0, 0), col, { noise: 0.05 });
  }
  // vibrator motor housing
  vb.add(G.xf(G.latheX([[0.001, -pw * 0.3], [0.13 * s + 0.03, -pw * 0.3], [0.14 * s + 0.03, -pw * 0.25], [0.14 * s + 0.03, pw * 0.25], [0.13 * s + 0.03, pw * 0.3], [0.001, pw * 0.3]], 18), 0, 0, -(H - 0.22 * s)), col, { noise: 0.05 });
  // plate with upturned ends
  const plateProf = [[H - 0.06 * s, -pl / 2 - 0.02 * s], [H, -pl / 2 + 0.08 * s], [H, pl / 2 - 0.08 * s], [H - 0.06 * s, pl / 2 + 0.02 * s], [H - 0.08 * s, pl / 2], [H - 0.06 * s, -pl / 2]];
  vb.add(G.extrudeSide(G.filletShape(plateProf, 0.02 * s), pw, 0.01 * s), 0x3a3a38, { noise: 0.1, dirt: 0.7, dirtAxis: [0, 0, 1], dirtY: -(H - 0.04 * s), dirtRange: 0.06 * s });
  vb.add(G.xf(G.roundBox(pw * 0.9, pl * 0.85, 0.03 * s + 0.01, 0.01 * s), 0, 0, -(H - 0.08 * s)), col);
  vib.add(mesh(vb.build(), M.paint));
  return {
    group: grp, kind: 'compactor', width: pw, R: mount + 0.12 * k + 0.05 * s + H, vib,
    colliders: [{ obj: vib, type: 'box', center: [0, 0, -H / 2], half: [pw / 2, pl / 2, H / 2] }],
    probes: [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]].map(([a, c]) => ({ obj: vib, p: V(a * pw * 0.45, c * pl * 0.45, -H + 0.02), r: 0.02 })),
    meta: { plateW: pw, plateL: pl, plateU: mount + 0.12 * k + 0.05 * s + H },
    mass: 600 * s ** 2 + 50,
  };
}

// ------------------------------------------------------------------ lifting magnet (hangs on chains)
function buildMagnet(d, spec, livery) {
  const M = getMaterials();
  const { ps, k } = d;
  const s = spec.s;
  const grp = new THREE.Group();
  grp.name = 'magnet';
  const b = new G.PartBuilder();
  const mount = 0.2 * k;
  addEars(b, d, 0x2c2c2c, mount);
  b.add(G.xf(G.roundBox(d.earGap + 0.08 * k, ps + 0.18 * k, 0.12 * k, 0.02 * k), 0, 0, -mount * 1.05), 0x2c2c2c);
  b.add(G.xf(G.torus(0.06 * k, 0.02 * k, 6, 14), 0, 0, -(mount + 0.12 * k), 0, Math.PI / 2, 0), DSTEEL);
  grp.add(mesh(b.build(), M.paint));
  const hang = new THREE.Group();
  hang.position.z = -(mount + 0.16 * k);
  grp.add(hang);
  const D = 1.05 * s + 0.15, Hm = 0.26 * s + 0.06, chain = 0.5 * s + 0.15;
  const hb = new G.PartBuilder();
  // chains: three legs of links
  const link = G.torus(0.035 * s + 0.01, 0.009 * s + 0.003, 5, 10);
  for (let leg = 0; leg < 3; leg++) {
    const a = (leg / 3) * Math.PI * 2;
    const ex = Math.cos(a) * D * 0.32, ey = Math.sin(a) * D * 0.32;
    const n = Math.round(chain / (0.055 * s + 0.015));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      hb.add(G.xf(link.clone(), ex * t, ey * t, -chain * t, (i % 2) * Math.PI / 2, 0, Math.atan2(ey, ex)), 0x55534f);
    }
  }
  // magnet body
  hb.add(G.xf(G.lathe([[0.001, 0], [D * 0.18, 0], [D * 0.2, 0.04 * s], [D * 0.48, 0.07 * s], [D * 0.5, Hm * 0.7], [D * 0.5, Hm], [0.001, Hm]], 32), 0, 0, -chain, -Math.PI / 2, 0, 0), 0x2b2b2b, { noise: 0.06 });
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    hb.add(G.xf(G.roundBox(0.012 * s + 0.004, D * 0.24, Hm * 0.6, 0.003), Math.cos(a) * D * 0.36, Math.sin(a) * D * 0.36, -(chain + Hm * 0.45), 0, 0, a + Math.PI / 2), 0x333333);
  }
  hb.add(G.xf(G.lathe([[0.001, 0], [D * 0.5, 0], [D * 0.5, 0.02 * s], [0.001, 0.02 * s]], 32), 0, 0, -(chain + Hm), -Math.PI / 2, 0, 0), 0x6a6864);
  hb.add(G.xf(G.roundBox(0.18 * s, 0.12 * s, 0.1 * s, 0.02 * s), D * 0.2, 0, -(chain + 0.02 * s)), 0x1d1d1d);
  const cable = [hoseTube([[0.04 * k, 0, 0.05 * k], [0.15 * s, 0.05 * s, -chain * 0.5], [D * 0.2, 0, -chain]], 0.016 * s + 0.004)];
  hang.add(mesh(G.merge([hb.build(), ...cable]), M.paint));
  // warning light ring on top (emissive when active)
  const lamp = new THREE.Mesh(G.lathe([[D * 0.12, 0], [D * 0.12, 0.03 * s], [0.001, 0.035 * s]], 16), M.lensOrange.clone());
  lamp.geometry.rotateX(-Math.PI / 2);
  lamp.position.z = -(chain - 0.03 * s);
  lamp.position.x = -D * 0.2;
  hang.add(lamp);
  return {
    group: grp, kind: 'magnet', width: D, R: mount + 0.16 * k + chain + Hm, hang, lamp,
    colliders: [{ obj: hang, type: 'cylinder', center: [0, 0, -(chain + Hm / 2)], r: D / 2, h: Hm }],
    probes: [{ obj: hang, p: V(0, 0, -(chain + Hm) + D * 0.4), r: D * 0.4 }],
    meta: { faceLocal: V(0, 0, -(chain + Hm)), D },
    mass: 900 * s ** 2 + 60,
    hangs: true,
  };
}

// ------------------------------------------------------------------ demolition: concrete crusher
// A pulveriser on its own rotator: two heavy toothed jaws close on concrete, paving and rock and
// crunch them to rubble. It grips and turns like the sorting grapple (kind 'grapple').
function buildCrusher(d, spec, livery) {
  const M = getMaterials();
  const { ps, k } = d;
  const s = spec.s;
  const grp = new THREE.Group();
  grp.name = 'crusher';
  const b = new G.PartBuilder();
  const col = livery.paint, dark = 0x2c2c2c;
  const mount = 0.2 * k;
  addEars(b, d, dark, mount);
  b.add(G.xf(G.roundBox(d.earGap + 0.1 * k, ps + 0.22 * k, 0.12 * k, 0.02 * k), 0, 0, -mount * 1.05), dark);
  // slewing ring and its motor
  b.add(G.xf(G.lathe([[0.001, 0], [0.25 * s, 0], [0.26 * s, 0.03 * s], [0.26 * s, 0.1 * s], [0.001, 0.1 * s]], 28), 0, 0, -(mount + 0.06 * k), -Math.PI / 2, 0, 0), 0x2a2a2a);
  b.add(G.xf(G.cylZ(0.055 * s, 0.13 * s, 12), 0.19 * s, 0.13 * s, -(mount + 0.02 * k)), DSTEEL);
  const hoses = [
    hoseTube([[0.05 * k, ps / 2 + 0.06 * k, 0.04 * k], [0.12 * s, 0.2 * s, -mount * 0.6], [0.19 * s, 0.16 * s, -(mount - 0.04 * s)]], 0.016 * s + 0.004),
    hoseTube([[-0.05 * k, ps / 2 + 0.06 * k, 0.04 * k], [-0.1 * s, 0.22 * s, -mount * 0.7], [-0.04 * s, 0.24 * s, -(mount + 0.05 * k)]], 0.02 * s + 0.004),
  ];
  grp.add(mesh(G.merge([b.build(), ...hoses]), M.paint));
  const rot = new THREE.Group();
  rot.position.z = -(mount + 0.17 * k);
  grp.add(rot);
  // the body: tapers out to the jaw pivots, the jaw cylinder inside it
  const hb = new G.PartBuilder();
  const bodyH = 0.8 * s, bodyW = 0.44 * s, bodyD = 0.5 * s;
  hb.add(G.xf(G.lathe([[0.001, 0], [0.23 * s, 0], [0.23 * s, 0.06 * s], [0.001, 0.06 * s]], 24), 0, 0, 0, -Math.PI / 2, 0, 0), 0x333333);
  const prof = [[0.05 * s, -bodyD * 0.36], [0.05 * s, bodyD * 0.36], [bodyH * 0.5, bodyD * 0.44], [bodyH, bodyD * 0.5], [bodyH + 0.08 * s, bodyD * 0.3], [bodyH + 0.08 * s, -bodyD * 0.3], [bodyH, -bodyD * 0.5], [bodyH * 0.5, -bodyD * 0.44]];
  hb.add(G.extrudeSide(G.filletShape(prof, [0.04 * s, 0.04 * s, 0.1 * s, 0.06 * s, 0.03 * s, 0.03 * s, 0.06 * s, 0.1 * s]), bodyW, 0.025 * s), col, { noise: 0.05, dirt: 0.5, dirtAxis: [0, 0, 1], dirtY: -bodyH, dirtRange: 0.45 * s });
  for (const sx of [-1, 1]) {
    // inspection opening onto the cylinder, edged with a flat bar, and the jaw pivot bosses
    hb.add(G.xf(G.roundBox(0.014 * s, bodyD * 0.44, bodyH * 0.34, 0.01 * s), sx * (bodyW / 2 + 0.004 * s), 0, -bodyH * 0.42), 0x161616);
    for (const sy of [-1, 1]) hb.add(G.xf(G.cylX(0.085 * s, 0.05 * s, 16), sx * (bodyW / 2 + 0.02 * s), sy * 0.13 * s, -(bodyH - 0.02 * s)), DSTEEL);
    // wear plates on the faces that get pushed into the rubble
    hb.add(G.xf(G.roundBox(bodyW * 0.8, 0.015 * s, bodyH * 0.4, 0.005 * s), 0, sx * (bodyD * 0.44 + 0.02 * s), -bodyH * 0.62, sx * 0.08), 0x3c3c3a, { noise: 0.1 });
  }
  hb.add(G.xf(G.torus(0.05 * s, 0.014 * s, 6, 12), 0, bodyD * 0.4, -0.12 * s, 0, Math.PI / 2, 0), DSTEEL);
  rot.add(mesh(hb.build(), M.paint));
  const dec = new THREE.Mesh(new THREE.PlaneGeometry(bodyH * 0.5, bodyH * 0.1), M.decal('TERRAX CC', '#151515', 512, 96, 70));
  for (const sx of [-1, 1]) {
    const m = dec.clone();
    m.position.set(sx * (bodyW / 2 + 0.003), 0, -bodyH * 0.16);
    m.rotation.set(0, sx * Math.PI / 2, sx * Math.PI / 2);
    rot.add(m);
  }
  // jaws: heavy C-shaped castings with hardened teeth on the crushing faces and rebar cutters
  // near the pivots
  const jawL = 0.86 * s + 0.05, jw = 0.38 * s + 0.02, pivZ = -(bodyH - 0.02 * s);
  const mkJaw = (side) => {
    const g = new THREE.Group();
    g.position.set(0, side * 0.13 * s, pivZ);
    const jb = new G.PartBuilder();
    const P = [[-0.1 * s, -0.02 * s], [0.02 * s, 0.17 * s], [0.4 * jawL, 0.24 * s], [0.76 * jawL, 0.16 * s], [0.97 * jawL, 0.0], [jawL, -0.14 * s], [0.86 * jawL, -0.14 * s], [0.62 * jawL, -0.08 * s], [0.32 * jawL, -0.1 * s], [0.06 * s, -0.12 * s]].map(([u, v]) => [u, side * v]);
    jb.add(G.extrudeSide(G.filletShape(side > 0 ? P : P.slice().reverse(), 0.03 * s), jw, 0.02 * s), col, { noise: 0.06, dirt: 0.6, dirtAxis: [0, 0, 1], dirtY: -0.75 * jawL, dirtRange: 0.4 * jawL });
    const tooth = G.loft([{ z: 0, w: 0.075 * s, h: 0.075 * s }, { z: 0.035 * s, w: 0.05 * s, h: 0.05 * s }, { z: 0.065 * s, w: 0.012 * s, h: 0.012 * s }], 0.15);
    for (const f of [0.34, 0.55, 0.76]) for (const x of [-jw * 0.32, 0, jw * 0.32]) {
      const u = f * jawL + (x === 0 ? 0.04 * s : 0);
      jb.add(G.xf(tooth.clone(), x, side * -0.075 * s, -u, -side * Math.PI / 2), 0x5d5b56, { noise: 0.12 });
    }
    // the tip tooth across the jaw end
    jb.add(G.xf(G.roundBox(jw * 0.95, 0.07 * s, 0.09 * s, 0.015 * s), 0, side * -0.1 * s, -(jawL - 0.04 * s), side * 0.5), 0x4a4946, { noise: 0.1 });
    // rebar cutting blades by the pivot
    jb.add(G.xf(G.roundBox(jw * 0.7, 0.03 * s, 0.17 * s, 0.006 * s), 0, side * -0.1 * s, -(0.12 * s + 0.08 * s)), 0x3a3937);
    jb.add(G.xf(G.cylX(0.07 * s, jw + 0.06 * s, 16), 0, 0, 0), DSTEEL);
    // cylinder lug on the back
    jb.add(G.xf(G.roundBox(jw * 0.5, 0.08 * s, 0.14 * s, 0.02 * s), 0, side * 0.13 * s, 0.03 * s), col);
    g.add(mesh(jb.build(), M.paint));
    rot.add(g);
    return g;
  };
  const jawA = mkJaw(1), jawB = mkJaw(-1);
  const jawCol = (jaw, side) => ({ obj: jaw, type: 'box', center: [0, side * 0.05 * s, -jawL * 0.55], half: [jw / 2, 0.12 * s, jawL * 0.45] });
  return {
    group: grp, kind: 'grapple', variant: 'crusher', width: Math.max(jw, bodyW) * 1.2, R: mount + 0.17 * k + bodyH + jawL, rot, jawA, jawB, saw: null,
    colliders: [{ obj: rot, type: 'box', center: [0, 0, -bodyH / 2], half: [bodyW / 2, bodyD / 2, bodyH / 2] }, jawCol(jawA, 1), jawCol(jawB, -1)],
    probes: [{ obj: jawA, p: V(0, -0.1 * s, -jawL + 0.04), r: 0.05 }, { obj: jawB, p: V(0, 0.1 * s, -jawL + 0.04), r: 0.05 }],
    meta: { jawL, open: 0, throatZ: pivZ - jawL * 0.6 },
    mass: 1500 * s ** 3 + 60,
    setSaw() {},
    // open: 0 closed .. 1 fully open; rotation about the tool axis
    set(open, rotation) {
      const a = 0.02 + open * 0.6;
      jawA.rotation.x = a;
      jawB.rotation.x = -a;
      rot.rotation.z = rotation;
    },
  };
}

// ------------------------------------------------------------------ forestry mulcher
// A drum of carbide teeth across the width under a hood, a push bar over the front and a chain
// curtain at the back to stop the chips flying. The drum spins about X in 'rotor'.
function buildMulcher(d, spec, livery) {
  const M = getMaterials();
  const { ps, k } = d;
  const s = spec.s;
  const grp = new THREE.Group();
  grp.name = 'mulcher';
  const b = new G.PartBuilder();
  const col = livery.paint, dark = 0x2c2c2c;
  const mount = 0.2 * k;
  const W = 1.05 * s + 0.15, rd = 0.2 * s + 0.03, rh = rd + 0.09 * s, t = 0.03 * s + 0.006;
  const uD = mount + 0.42 * s + rh, vD = -0.04 * s; // drum axis (u down the tool, v back)
  addEars(b, d, dark, mount);
  b.add(G.xf(G.roundBox(d.earGap + 0.1 * k, ps + 0.22 * k, 0.12 * k, 0.02 * k), 0, 0, -mount * 1.05), dark);
  // mast from the bracket down onto the hood, with gussets
  const mH = uD - rh - mount;
  b.add(G.xf(G.roundBox(d.earGap + 0.06 * k, 0.32 * s, mH + 0.06 * s, 0.03 * s), 0, 0.02 * s, -(mount + mH / 2)), col, { noise: 0.05 });
  for (const sx of [-1, 1]) {
    const gp = G.filletShape([[sx * 0.04 * s, -(mount + 0.1 * s)], [sx * 0.04 * s, -(uD - rh + 0.02 * s)], [sx * 0.3 * W, -(uD - rh + 0.02 * s)]], 0.02 * s);
    b.add(G.xf(G.extrudeFront(gp, 0.025 * s, 0.006 * s), 0, 0.02 * s, 0, Math.PI / 2, 0, 0), col);
  }
  // hood: a shell round the drum, open at the front and underneath
  const arc = [];
  for (let i = 0; i <= 20; i++) {
    const ph = -1.25 + (i / 20) * 3.25;
    arc.push([uD - rh * Math.cos(ph), vD + rh * Math.sin(ph)]);
  }
  b.add(G.extrudeSide(bandShape(arc, -t), W + 0.04 * s, 0.006 * s, 1, 2), col, { noise: 0.06, dirt: 0.7, dirtAxis: [0, 0, 1], dirtY: -uD, dirtRange: 0.4 * s });
  // end plates carrying the drum bearings
  const endPts = arc.map(([u, v]) => [u + (u - uD) * 0.04, v + (v - vD) * 0.04]);
  endPts.push([uD + rd * 0.6, vD - rd * 0.2], [uD - rd * 0.2, vD - rh * 0.95]);
  for (const sx of [-1, 1]) {
    b.add(G.xf(G.extrudeSide(G.shape(dedupe(endPts)), 0.03 * s, 0.006 * s, 1, 1), sx * (W / 2 + 0.035 * s), 0, 0), col, { noise: 0.06 });
    b.add(G.xf(G.cylX(0.09 * s, 0.05 * s, 16), sx * (W / 2 + 0.07 * s), vD, -uD), DSTEEL);
  }
  // hydraulic motor and belt guard on the right-hand end, hoses up to the bracket
  b.add(G.xf(G.roundBox(0.09 * s, rh * 1.5, rh * 1.9, 0.03 * s), W / 2 + 0.1 * s, vD + 0.05 * s, -(uD - 0.08 * s)), col);
  b.add(G.xf(G.cylX(0.075 * s, 0.14 * s, 14), W / 2 + 0.2 * s, vD + 0.1 * s, -(uD - rh * 0.6)), DSTEEL);
  // push bar along the front edge of the hood
  b.add(G.xf(G.cylX(0.05 * s, W + 0.1 * s, 12), 0, vD - rh * 0.9, -(uD - rh * 0.45)), dark);
  // chain curtain hanging off the back lip
  const link = G.torus(0.025 * s + 0.006, 0.007 * s + 0.002, 4, 8);
  const nS = Math.round(W / (0.09 * s + 0.02));
  const lipU = uD - rh * Math.cos(2.0), lipV = vD + rh * Math.sin(2.0);
  for (let i = 0; i < nS; i++) {
    const x = -W / 2 + ((i + 0.5) / nS) * W;
    for (let j = 0; j < 3; j++) b.add(G.xf(link.clone(), x, lipV + 0.01 * s, -(lipU + 0.02 * s + j * 0.045 * s), j % 2 ? Math.PI / 2 : 0, j % 2 ? 0 : Math.PI / 2, 0), 0x3a3936);
  }
  const hoses = [-1, 1].map((sy) => hoseTube([[sy * 0.06 * k, ps / 2 + 0.06 * k, 0.04 * k], [W * 0.3, 0.22 * s, -mount - mH * 0.4], [W / 2 + 0.18 * s, vD + 0.12 * s + sy * 0.03 * s, -(uD - rh * 0.75)]], 0.018 * s + 0.004));
  grp.add(mesh(G.merge([b.build(), ...hoses]), M.paint));
  // the drum
  const rotor = new THREE.Group();
  rotor.position.set(0, vD, -uD);
  grp.add(rotor);
  const rb = new G.PartBuilder();
  rb.add(G.cylX(rd * 0.82, W - 0.02 * s, 20), 0x4a4a47, { noise: 0.08 });
  for (const sx of [-1, 1]) rb.add(G.xf(G.cylX(rd * 0.9, 0.03 * s, 20), sx * (W / 2 - 0.03 * s), 0, 0), 0x3a3a38);
  // fixed teeth in a double helix: holder blocks with carbide tips
  const nAround = 10, nAlong = Math.max(5, Math.round(W / (0.16 * s + 0.02)));
  const holder = G.roundBox(0.05 * s + 0.01, 0.06 * s + 0.01, 0.07 * s, 0.008 * s);
  const tip = G.loft([{ z: 0, w: 0.045 * s + 0.008, h: 0.03 * s + 0.006 }, { z: 0.045 * s, w: 0.03 * s + 0.006, h: 0.012 * s + 0.004 }], 0.2);
  for (let j = 0; j < nAlong; j++) {
    const x = -W / 2 + 0.06 * s + (j / (nAlong - 1)) * (W - 0.12 * s);
    for (let i = 0; i < nAround; i += 2) {
      const a = ((i + (j % 2)) / nAround) * Math.PI * 2 + j * 0.31;
      const ca = Math.cos(a), sa = Math.sin(a);
      rb.add(G.xf(holder.clone(), x, sa * rd * 0.9, -ca * rd * 0.9, a), 0x3d3c39, { noise: 0.1 });
      rb.add(G.xf(tip.clone(), x, sa * (rd * 0.9 + 0.03 * s), -ca * (rd * 0.9 + 0.03 * s), a + 0.25), 0x8b8a86, { noise: 0.1 });
    }
  }
  rotor.add(mesh(rb.build(), M.steel));
  return {
    group: grp, kind: 'mulcher', width: W, R: uD + rd + 0.06 * s, rotor,
    colliders: [
      { obj: grp, type: 'box', center: [0, vD + 0.04 * s, -uD + 0.03 * s], half: [W / 2 + 0.06 * s, rh, rh] },
      { obj: grp, type: 'box', center: [0, 0.02 * s, -(mount + mH / 2)], half: [d.earGap / 2 + 0.04 * k, 0.16 * s, mH / 2] },
    ],
    probes: [-0.42, 0, 0.42].flatMap((f) => [
      { obj: grp, p: V(f * W, vD, -(uD + rd + 0.03 * s)), r: 0.04 },
      { obj: grp, p: V(f * W, vD - rd - 0.03 * s, -uD), r: 0.04 },
      { obj: grp, p: V(f * W, vD - (rd + 0.03 * s) * 0.7, -(uD + (rd + 0.03 * s) * 0.7)), r: 0.04 },
    ]),
    meta: { tip: [uD + rd + 0.06 * s, vD], drumU: uD, drumV: vD, rd: rd + 0.06 * s, W },
    mass: 1150 * s ** 3 + 120,
  };
}

// ------------------------------------------------------------------ drum cutter
// A gearbox body with a cutter head either side of it, both studded with conical picks in a
// spiral. The heads turn about X in 'rotor'.
function buildDrumCutter(d, spec, livery) {
  const M = getMaterials();
  const { ps, k } = d;
  const s = spec.s;
  const grp = new THREE.Group();
  grp.name = 'drum-cutter';
  const b = new G.PartBuilder();
  const col = livery.paint, dark = 0x2c2c2c;
  const mount = 0.2 * k;
  const H = 0.72 * s + 0.08, bw = 0.3 * s + 0.04, bd = 0.42 * s + 0.05;
  const rd = 0.27 * s + 0.04, wd = 0.3 * s + 0.04, zA = mount + H;
  addEars(b, d, dark, mount);
  b.add(G.xf(G.roundBox(d.earGap + 0.1 * k, ps + 0.22 * k, 0.12 * k, 0.02 * k), 0, 0, -mount * 1.05), dark);
  // the gearbox: wide at the bracket, narrowing to the drive at the bottom
  const prof = [[mount + 0.04 * k, -bd / 2], [mount + 0.04 * k, bd / 2], [zA - rd * 0.6, bd * 0.42], [zA + rd * 0.35, bd * 0.3], [zA + rd * 0.55, 0], [zA + rd * 0.35, -bd * 0.3], [zA - rd * 0.6, -bd * 0.42]];
  b.add(G.extrudeSide(G.filletShape(prof, [0.03 * s, 0.03 * s, 0.12 * s, 0.1 * s, 0.1 * s, 0.1 * s, 0.12 * s]), bw, 0.02 * s), col, { noise: 0.05, dirt: 0.6, dirtAxis: [0, 0, 1], dirtY: -zA, dirtRange: 0.4 * s });
  // motor on the back, its hoses and the gearbox's breather
  b.add(G.xf(G.cylZ(0.085 * s, 0.22 * s, 16), 0, bd / 2 + 0.06 * s, -(mount + H * 0.35)), DSTEEL);
  b.add(G.xf(G.cylZ(0.1 * s, 0.04 * s, 16), 0, bd / 2 + 0.06 * s, -(mount + H * 0.35 - 0.12 * s)), 0x2d2d2d);
  for (const sx of [-1, 1]) {
    b.add(G.xf(G.cylX(rd * 0.55, 0.05 * s, 18), sx * (bw / 2 + 0.02 * s), 0, -zA), DSTEEL);
    b.add(G.xf(G.roundBox(0.012 * s, bd * 0.5, H * 0.3, 0.005 * s), sx * (bw / 2 + 0.003 * s), 0, -(mount + H * 0.45)), 0x1a1a1a);
  }
  const hoses = [-1, 1].map((sx) => hoseTube([[sx * 0.06 * k, ps / 2 + 0.06 * k, 0.04 * k], [sx * 0.08 * s, bd / 2 + 0.14 * s, -(mount + 0.1 * s)], [sx * 0.05 * s, bd / 2 + 0.08 * s, -(mount + H * 0.35 - 0.16 * s)]], 0.018 * s + 0.004));
  grp.add(mesh(G.merge([b.build(), ...hoses]), M.paint));
  const dec = new THREE.Mesh(new THREE.PlaneGeometry(H * 0.42, H * 0.09), M.decal('TERRAX DC', '#151515', 512, 96, 70));
  for (const sx of [-1, 1]) {
    const m = dec.clone();
    m.position.set(sx * (bw / 2 + 0.01), 0, -(mount + H * 0.2));
    m.rotation.set(0, sx * Math.PI / 2, sx * Math.PI / 2);
    grp.add(m);
  }
  // cutter heads with picks
  const rotor = new THREE.Group();
  rotor.position.z = -zA;
  grp.add(rotor);
  const rb = new G.PartBuilder();
  const pick = G.merge([G.paint(G.cyl(0.03 * s + 0.005, 0.05 * s, 8, 0.022 * s + 0.004), 0x45443f), G.paint(G.xf(G.cyl(0.016 * s + 0.003, 0.045 * s + 0.01, 8, 0.003), 0, 0.045 * s, 0), 0x9a9890)]);
  const xc = bw / 2 + 0.045 * s + wd / 2;
  for (const sx of [-1, 1]) {
    // the drum: a drum shell with a rounded outer end
    rb.add(G.xf(G.latheX([[0.001, -wd / 2], [rd * 0.8, -wd / 2], [rd * 0.84, -wd / 2 + 0.02 * s], [rd * 0.84, wd / 2 - 0.05 * s], [rd * 0.7, wd / 2], [0.001, wd / 2]], 22), sx * xc, 0, 0, 0, sx > 0 ? 0 : Math.PI, 0), 0x3d3d3a, { noise: 0.08 });
    const nRing = 4, nAround = 9;
    for (let j = 0; j < nRing; j++) {
      const x = sx * (xc - wd / 2 + 0.04 * s + (j / (nRing - 1)) * (wd - 0.1 * s));
      for (let i = 0; i < nAround; i++) {
        const a = (i / nAround) * Math.PI * 2 + j * 0.55 * sx;
        // picks lean forward in the cutting direction
        rb.addRaw(G.xf(pick.clone(), x, Math.sin(a) * rd * 0.83, -Math.cos(a) * rd * 0.83, a - Math.PI / 2 + 0.35, 0, 0));
      }
    }
  }
  rotor.add(mesh(rb.build(), M.steel));
  const R = zA + rd + 0.06 * s;
  return {
    group: grp, kind: 'drum', width: 2 * (xc + wd / 2), R, rotor,
    colliders: [
      { obj: grp, type: 'box', center: [0, 0, -(mount + H / 2)], half: [bw / 2, bd / 2, H / 2] },
      { obj: grp, type: 'capsule', a: [-(xc + wd / 2 - rd), 0, -zA], b: [xc + wd / 2 - rd, 0, -zA], r: rd + 0.04 * s },
    ],
    probes: [-1, 1].flatMap((sx) => [
      { obj: grp, p: V(sx * xc, 0, -(zA + rd + 0.04 * s)), r: 0.04 },
      { obj: grp, p: V(sx * xc, -(rd + 0.04 * s), -zA), r: 0.04 },
      { obj: grp, p: V(sx * xc, (rd + 0.04 * s), -zA), r: 0.04 },
      { obj: grp, p: V(sx * xc, -(rd + 0.04 * s) * 0.7, -(zA + (rd + 0.04 * s) * 0.7)), r: 0.04 },
    ]),
    meta: { tip: [R, 0], drumU: zA, drumV: 0, rd: rd + 0.06 * s, W: 2 * (xc + wd / 2), heads: [-xc, xc], headW: wd },
    mass: 1350 * s ** 3 + 90,
  };
}

// ------------------------------------------------------------------ root rake
// A heavy beam with curved tines like a row of ripper claws: tears out roots and brush and loosens
// the ground over its whole width.
function buildRake(d, spec, livery) {
  const M = getMaterials();
  const { ps, k } = d;
  const s = spec.s;
  const grp = new THREE.Group();
  grp.name = 'rake';
  const b = new G.PartBuilder();
  const col = livery.bucket ?? livery.paint;
  const R = spec.bucketR * 1.08;
  const W = 1.5 * s + 0.25, n = Math.max(4, Math.min(8, Math.round(W / (0.26 * s + 0.05))));
  const top = 0.1 * k;
  addEars(b, d, col, top);
  b.add(G.xf(G.roundBox(d.earGap + 0.08 * k, ps + 0.3 * k, 0.1 * k, 0.02 * k), 0, 0, -top * 1.1), col);
  // headstock between the ears and the beam
  const uB = 0.3 * R;
  const hs = G.filletShape([[top, -ps / 2 - 0.12 * k], [top, ps / 2 + 0.16 * k], [uB, 0.13 * R], [uB + 0.06 * R, -0.05 * R]], 0.04 * k);
  for (const sx of [-1, 1]) b.add(G.xf(G.extrudeSide(hs, 0.03 * k, 0.006 * k), sx * (d.earGap / 2 - 0.02 * k), 0, 0), col, { noise: 0.05 });
  // the beam: a box section across the width with end caps
  b.add(G.xf(G.roundBox(W, 0.16 * R, 0.14 * R, 0.02 * s), 0, 0.03 * R, -uB), col, { noise: 0.05, dirt: 0.4, dirtAxis: [0, 0, 1], dirtY: -uB, dirtRange: 0.2 * R });
  b.add(G.xf(G.roundBox(W * 0.9, 0.012 * s + 0.004, 0.1 * R, 0.004), 0, 0.03 * R + 0.08 * R, -uB), 0x3c3c3a);
  // tines: curved claws, thick at the beam and tapering to a hard-faced tip
  const path = filletPath([[uB - 0.05 * R, 0.08 * R], [0.55 * R, 0.08 * R], [0.82 * R, -0.06 * R], [0.95 * R, -0.3 * R]], [0, 0.25 * R, 0.25 * R, 0], 8);
  const nP = path.length;
  const tine = G.shape(dedupe([...path, ...offsetPath(path, (j) => -(0.12 * R - 0.075 * R * (j / (nP - 1)))).reverse()]));
  const tw = 0.06 * s + 0.02;
  const tipP = path[nP - 1], prev = path[nP - 2];
  const tdu = tipP[0] - prev[0], tdv = tipP[1] - prev[1], tl = Math.hypot(tdu, tdv);
  const tipLen = 0.1 * R;
  const tooth = G.loft([{ z: -0.03 * R, w: tw * 1.15, h: 0.06 * R }, { z: 0.04 * R, w: tw * 1.05, h: 0.05 * R }, { z: tipLen, w: tw * 0.35, h: 0.012 * R, dy: 0.01 * R }], 0.3);
  const tines = [], cutPts = [];
  for (let i = 0; i < n; i++) {
    const x = -W / 2 + tw / 2 + 0.02 * s + (i / (n - 1)) * (W - tw - 0.04 * s);
    b.add(G.xf(G.extrudeSide(tine, tw, 0.008 * s), x, 0, 0), col, { noise: 0.05, dirt: 0.8, dirtAxis: [0, 0, 1], dirtY: -0.7 * R, dirtRange: 0.35 * R });
    // gussets either side where the tine meets the beam
    for (const sx of [-1, 1]) b.add(G.xf(G.extrudeSide(G.filletShape([[uB, 0.1 * R], [uB + 0.22 * R, 0.08 * R], [uB, -0.04 * R]], 0.01 * s), 0.014 * s + 0.004, 0.003), x + sx * (tw / 2 + 0.008 * s), 0, 0), col);
    b.add(G.xf(tooth.clone(), x, tipP[1] - (tdv / tl) * 0.03 * R, -(tipP[0] - (tdu / tl) * 0.03 * R), Math.atan2(tdv / tl, tdu / tl)), 0x6e6c67, { noise: 0.1 });
    const tp = [tipP[0] + (tdu / tl) * tipLen, tipP[1] + (tdv / tl) * tipLen];
    tines.push({ x });
    cutPts.push(V(x, tp[1], -tp[0]));
  }
  grp.add(mesh(b.build(), M.paint));
  const tipE = [path[nP - 1][0] + (tdu / tl) * tipLen, path[nP - 1][1] + (tdv / tl) * tipLen];
  const colliders = [{ obj: grp, type: 'box', center: [0, 0.03 * R, -uB], half: [W / 2, 0.09 * R, 0.08 * R] }];
  const pts = path.filter((_, j) => j % 3 === 0 || j === nP - 1);
  for (const tn of tines) colliders.push({ obj: grp, type: 'hull', points: pts.flatMap((p) => [[tn.x - tw / 2, p[1], -p[0]], [tn.x + tw / 2, p[1], -p[0]], [tn.x - tw / 2, p[1] - 0.06 * R, -p[0]], [tn.x + tw / 2, p[1] - 0.06 * R, -p[0]]]) });
  const probes = [];
  for (const tn of [tines[0], tines[Math.floor(n / 2)], tines[n - 1]]) {
    probes.push({ obj: grp, p: V(tn.x, tipE[1], -tipE[0]), r: 0.03 });
    probes.push({ obj: grp, p: V(tn.x, path[Math.floor(nP * 0.7)][1] - 0.05 * R, -path[Math.floor(nP * 0.7)][0]), r: 0.05 });
  }
  return {
    group: grp, kind: 'ripper', variant: 'rake', width: W, R,
    colliders, probes,
    meta: { tip: tipE, cutPts },
    mass: 700 * s ** 3 + 180 * s * W,
  };
}

// ------------------------------------------------------------------ compaction wheel
// A sheepsfoot wheel (three rims of tapered feet on one axle) in a yoke: press down and roll it
// along a trench to pack the backfill. 'wheel' turns about X.
function buildWheel(d, spec, livery) {
  const M = getMaterials();
  const { ps, k } = d;
  const s = spec.s;
  const grp = new THREE.Group();
  grp.name = 'compaction-wheel';
  const b = new G.PartBuilder();
  const col = livery.paint, dark = 0x2c2c2c;
  const mount = 0.2 * k;
  const rw = 0.34 * s + 0.08, foot = 0.07 * s + 0.02, Ww = 0.5 * s + 0.16, zA = mount + 0.2 * s + rw + 0.04;
  addEars(b, d, dark, mount);
  b.add(G.xf(G.roundBox(d.earGap + 0.1 * k, ps + 0.22 * k, 0.12 * k, 0.02 * k), 0, 0, -mount * 1.05), dark);
  // yoke: a top plate across and two cheeks down to the axle
  b.add(G.xf(G.roundBox(Ww + 0.16 * s, 0.32 * s + 0.06, 0.07 * s + 0.02, 0.02 * s), 0, 0, -(mount + 0.1 * k)), col, { noise: 0.05 });
  const ck = G.filletShape([[mount + 0.08 * k, -0.17 * s - 0.03], [mount + 0.08 * k, 0.17 * s + 0.03], [zA, 0.12 * s + 0.03], [zA + 0.11 * s, 0], [zA, -0.12 * s - 0.03]], [0.02 * s, 0.02 * s, 0.1 * s, 0.1 * s, 0.1 * s]);
  for (const sx of [-1, 1]) {
    b.add(G.xf(G.extrudeSide(ck, 0.045 * s + 0.01, 0.008 * s), sx * (Ww / 2 + 0.05 * s), 0, 0), col, { noise: 0.05, dirt: 0.6, dirtAxis: [0, 0, 1], dirtY: -zA, dirtRange: 0.3 * s });
    b.add(G.xf(G.cylX(0.07 * s + 0.01, 0.04 * s, 14), sx * (Ww / 2 + 0.09 * s), 0, -zA), DSTEEL);
    // scraper bars that keep the rims clean
    b.add(G.xf(G.roundBox(0.02 * s + 0.01, 0.04 * s, rw * 0.9, 0.005), sx * (Ww / 2 + 0.01 * s), 0.12 * s + 0.03, -(zA - rw * 0.2)), 0x3c3c3a);
  }
  grp.add(mesh(b.build(), M.paint));
  const wheel = new THREE.Group();
  wheel.position.z = -zA;
  grp.add(wheel);
  const wb = new G.PartBuilder();
  wb.add(G.cylX(0.06 * s + 0.01, Ww + 0.12 * s, 14), DSTEEL);
  const nR = 3, rimW = (Ww - 0.04 * s) / nR - 0.02 * s, rr = rw - foot;
  const ft = G.loft([{ z: 0, w: rimW * 0.62, h: 0.11 * s + 0.02 }, { z: foot * 0.6, w: rimW * 0.5, h: 0.08 * s + 0.016 }, { z: foot, w: rimW * 0.44, h: 0.07 * s + 0.014 }], 0.25);
  for (let r = 0; r < nR; r++) {
    const x = -Ww / 2 + 0.02 * s + rimW / 2 + r * (rimW + 0.02 * s);
    wb.add(G.xf(G.latheX([[0.06 * s + 0.01, -rimW / 2], [rr - 0.02 * s, -rimW / 2], [rr, -rimW / 2 + 0.02 * s], [rr, rimW / 2 - 0.02 * s], [rr - 0.02 * s, rimW / 2], [0.06 * s + 0.01, rimW / 2]], 26), x, 0, 0), 0x3b3b39, { noise: 0.1, dirt: 0.8, dirtAxis: [0, 0, 1], dirtY: -rr, dirtRange: rr * 2 });
    const nF = 12;
    for (let i = 0; i < nF; i++) {
      const a = (i / nF) * Math.PI * 2 + r * (Math.PI / nF);
      wb.add(G.xf(ft.clone(), x, Math.sin(a) * (rr - 0.005), -Math.cos(a) * (rr - 0.005), a), 0x4c4b47, { noise: 0.12 });
    }
  }
  wheel.add(mesh(wb.build(), M.steel));
  const hull = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    for (const x of [-Ww / 2, Ww / 2]) hull.push([x, Math.sin(a) * (rw - 0.02 * s), -zA - Math.cos(a) * (rw - 0.02 * s)]);
  }
  const probes = [];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    for (const x of [-Ww * 0.35, Ww * 0.35]) probes.push({ obj: grp, p: V(x, Math.sin(a) * (rw - 0.03), -zA - Math.cos(a) * (rw - 0.03)), r: 0.03 });
  }
  return {
    group: grp, kind: 'compactor', variant: 'wheel', width: Ww, R: zA + rw, vib: wheel, wheel,
    colliders: [{ obj: grp, type: 'hull', points: hull }],
    probes,
    meta: { plateW: Ww, plateL: rw * 0.5, plateU: zA + rw, wheelR: rw, axleU: zA },
    mass: 520 * s ** 2 + 90,
  };
}

// ------------------------------------------------------------------ lifting hook (hangs)
// A lifting eye on the coupler, a short chain and a swivel hook with a safety latch. Loads are
// slung on it (a rope joint), so they hang and swing below it.
function buildHook(d, spec, livery) {
  const M = getMaterials();
  const { ps, k } = d;
  const s = spec.s;
  const grp = new THREE.Group();
  grp.name = 'hook';
  const b = new G.PartBuilder();
  const mount = 0.2 * k;
  addEars(b, d, 0x2c2c2c, mount);
  b.add(G.xf(G.roundBox(d.earGap + 0.08 * k, ps + 0.18 * k, 0.12 * k, 0.02 * k), 0, 0, -mount * 1.05), 0x2c2c2c);
  // a load-rating plate and the lifting eye
  b.add(G.xf(G.roundBox(d.earGap * 0.5, 0.012 * k, 0.08 * k, 0.004), 0, ps / 2 + 0.11 * k, -mount * 1.05), 0xd8b020);
  b.add(G.xf(G.extrudeSide(G.filletShape([[mount * 1.05, -0.07 * k], [mount * 1.05, 0.07 * k], [mount + 0.17 * k, 0.045 * k], [mount + 0.17 * k, -0.045 * k]], 0.02 * k), 0.04 * k, 0.008 * k), 0, 0, 0), 0x2c2c2c);
  grp.add(mesh(b.build(), M.paint));
  const hang = new THREE.Group();
  hang.position.z = -(mount + 0.14 * k);
  grp.add(hang);
  const hb = new G.PartBuilder();
  // shackle through the eye
  hb.add(G.xf(G.torus(0.045 * k, 0.014 * k, 6, 14, Math.PI), 0, 0, -0.02 * k, 0, Math.PI / 2, Math.PI / 2), 0xc23a18);
  hb.add(G.xf(G.cylX(0.016 * k, 0.11 * k, 8), 0, 0, 0.02 * k), 0x8a8a86);
  // short chain (grade 80, painted)
  const lk = 0.06 * s + 0.016, n = 5;
  const link = G.torus(lk * 0.6, lk * 0.2, 5, 10);
  for (let i = 0; i < n; i++) hb.add(G.xf(link.clone(), 0, 0, -(0.06 * k + (i + 0.5) * lk * 0.95), i % 2 ? Math.PI / 2 : 0, i % 2 ? 0 : Math.PI / 2, 0), 0xb8a020, { noise: 0.06 });
  const z0 = 0.06 * k + n * lk * 0.95;
  // swivel body
  hb.add(G.xf(G.lathe([[0.001, 0], [0.05 * s + 0.012, 0], [0.06 * s + 0.014, 0.04 * s], [0.045 * s + 0.012, 0.08 * s + 0.02], [0.001, 0.08 * s + 0.02]], 16), 0, 0, -z0, -Math.PI / 2, 0, 0), 0xd8b020, { noise: 0.05 });
  // hook: shank, bowl and tip as a swept bar; the latch spans the throat
  const zs = z0 + 0.08 * s + 0.02, rH = 0.12 * s + 0.04, th = 0.038 * s + 0.01;
  const yc = rH, zc = -(zs + 0.1 * s + 0.02);
  const pts = [V(0, 0, -zs + 0.01), V(0, 0, -(zs + 0.06 * s))];
  for (let i = 0; i <= 14; i++) {
    const a = Math.PI + (i / 14) * (Math.PI + 0.75);
    pts.push(V(0, yc + rH * Math.cos(a), zc + rH * Math.sin(a)));
  }
  hb.addRaw(G.paint(G.tube(pts, th, 40, 8), 0xd8b020, { noise: 0.05 }));
  const tipP = pts[pts.length - 1];
  hb.add(G.cylBetween(V(0, 0.01, -(zs + 0.05 * s)), V(0, tipP.y - 0.01, tipP.z - 0.005), 0.006 * s + 0.003, 6), 0x8a8a86);
  hang.add(mesh(hb.build(), M.paint));
  const hookLocal = V(0, yc, zc - rH + th * 0.8);
  return {
    group: grp, kind: 'hook', width: 0.2 * s, R: mount + 0.14 * k + -zc + rH, hang,
    colliders: [{ obj: hang, type: 'box', center: [0, yc * 0.5, zc], half: [th * 1.4, rH * 1.2 + th, rH + th] }],
    probes: [{ obj: hang, p: hookLocal.clone().add(V(0, 0, -th)), r: 0.03 }],
    meta: { faceLocal: V(0, yc, zc - rH - th), hookLocal },
    mass: 90 * s ** 2 + 25,
    hangs: true,
  };
}

// ------------------------------------------------------------------ vacuum lifter (hangs)
// A suction pad on a beam under a rotator, with the vacuum pump and its tank on top: sits on a
// pipe, slab or plate and lifts it from above. Works like the magnet (kind 'magnet').
function buildVacuum(d, spec, livery) {
  const M = getMaterials();
  const { ps, k } = d;
  const s = spec.s;
  const grp = new THREE.Group();
  grp.name = 'vacuum';
  const b = new G.PartBuilder();
  const mount = 0.2 * k;
  addEars(b, d, 0x2c2c2c, mount);
  b.add(G.xf(G.roundBox(d.earGap + 0.08 * k, ps + 0.18 * k, 0.12 * k, 0.02 * k), 0, 0, -mount * 1.05), 0x2c2c2c);
  b.add(G.xf(G.torus(0.06 * k, 0.02 * k, 6, 14), 0, 0, -(mount + 0.12 * k), 0, Math.PI / 2, 0), DSTEEL);
  grp.add(mesh(b.build(), M.paint));
  const hang = new THREE.Group();
  hang.position.z = -(mount + 0.16 * k);
  grp.add(hang);
  const col = livery.paint;
  const padL = 1.1 * s + 0.25, padW = 0.42 * s + 0.12, link = 0.22 * s + 0.08, beamH = 0.14 * s + 0.04;
  const hb = new G.PartBuilder();
  // swivel link and rotator
  hb.add(G.xf(G.torus(0.05 * s + 0.01, 0.016 * s + 0.004, 6, 12), 0, 0, -0.04 * s, 0, Math.PI / 2, 0), DSTEEL);
  hb.add(G.xf(G.lathe([[0.001, 0], [0.09 * s + 0.02, 0], [0.1 * s + 0.02, 0.03 * s], [0.1 * s + 0.02, link - 0.08 * s], [0.001, link - 0.08 * s]], 18), 0, 0, -0.08 * s, -Math.PI / 2, 0, 0), 0x2b2b2b);
  // spreader beam along the pad (y), the pump housing and vacuum tank on top of it
  hb.add(G.xf(G.roundBox(0.16 * s + 0.04, padL * 0.92, beamH, 0.02 * s), 0, 0, -(link + beamH / 2)), col, { noise: 0.05 });
  hb.add(G.xf(G.roundBox(0.34 * s + 0.06, 0.4 * s + 0.08, 0.2 * s + 0.04, 0.03 * s), 0, padL * 0.22, -(link - 0.1 * s - 0.02)), col, { noise: 0.05 });
  hb.add(G.xf(G.cylX(0.09 * s + 0.02, 0.36 * s + 0.08, 16), 0, -padL * 0.22, -(link - 0.06 * s)), 0x2d2d2d, { noise: 0.05 });
  hb.add(G.xf(G.cylX(0.03 * s + 0.01, 0.04 * s, 12), 0.2 * s + 0.05, -padL * 0.22, -(link - 0.06 * s)), 0xdedede);
  // guide handles at both ends, for the banksman
  for (const sy of [-1, 1]) {
    hb.add(G.cylBetween(V(0.05 * s, sy * padL * 0.44, -(link + beamH * 0.2)), V(0.05 * s, sy * (padL * 0.5 + 0.18 * s), -(link - 0.06 * s)), 0.014 * s + 0.005, 8), 0x2b2b2b);
    hb.add(G.cylBetween(V(-0.05 * s, sy * padL * 0.44, -(link + beamH * 0.2)), V(-0.05 * s, sy * (padL * 0.5 + 0.18 * s), -(link - 0.06 * s)), 0.014 * s + 0.005, 8), 0x2b2b2b);
    hb.add(G.xf(G.cylX(0.016 * s + 0.006, 0.12 * s, 8), 0, sy * (padL * 0.5 + 0.18 * s), -(link - 0.06 * s)), 0x151515);
  }
  // the pad: a curved steel plate with its rubber seal underneath
  const pz = link + beamH;
  hb.add(G.xf(G.roundBox(padW, padL, 0.04 * s + 0.01, 0.015 * s), 0, 0, -(pz + 0.02 * s)), 0x3a3a38);
  hb.add(G.xf(G.roundBox(padW * 1.02, padL * 1.01, 0.03 * s + 0.01, 0.012 * s), 0, 0, -(pz + 0.05 * s + 0.005)), 0x151515);
  const hoses = [hoseTube([[0.1 * s, padL * 0.22, -(link - 0.18 * s)], [0.14 * s, 0, -(link - 0.12 * s)], [0.1 * s, -padL * 0.2, -(link - 0.1 * s)]], 0.02 * s + 0.005)];
  hang.add(mesh(G.merge([hb.build(), ...hoses]), M.paint));
  // the vacuum gauge's lamp: lit while it holds
  const lamp = new THREE.Mesh(G.lathe([[0.04 * s + 0.01, 0], [0.04 * s + 0.01, 0.02 * s], [0.001, 0.03 * s]], 14), M.lensOrange.clone());
  lamp.geometry.rotateX(-Math.PI / 2);
  lamp.position.set(0, padL * 0.22, -(link - 0.21 * s - 0.04));
  lamp.rotation.x = Math.PI;
  hang.add(lamp);
  const H = pz + 0.065 * s + 0.01;
  return {
    group: grp, kind: 'magnet', variant: 'vacuum', width: padW, R: mount + 0.16 * k + H, hang, lamp,
    colliders: [{ obj: hang, type: 'box', center: [0, 0, -(pz + 0.035 * s)], half: [padW / 2, padL / 2, 0.035 * s + 0.01] }, { obj: hang, type: 'box', center: [0, 0, -(link + beamH / 2 - 0.05 * s)], half: [0.12 * s + 0.03, padL * 0.46, beamH / 2 + 0.05 * s] }],
    probes: [-0.4, 0, 0.4].map((f) => ({ obj: hang, p: V(0, f * padL, -H + 0.03), r: 0.03 })),
    meta: { faceLocal: V(0, 0, -H), D: padL, padW, padL },
    mass: 260 * s ** 2 + 120,
    hangs: true,
  };
}

// ------------------------------------------------------------------ factory
// nothing on the quick coupler (the tool has been set down): just its lower pins
function buildNone(d) {
  const grp = new THREE.Group();
  grp.name = 'no-tool';
  return { group: grp, kind: 'none', width: 0.1 * d.k, R: 0.12 * d.k, colliders: [], probes: [], meta: { tip: [0.06 * d.k, 0], cutPts: [] }, mass: 0 };
}

export function buildTool(loadout, spec, arm, livery) {
  const d = toolDims(spec, arm);
  const t = loadout.tool;
  let tool;
  if (PROFILES[t]) tool = buildBucket(t, d, spec, loadout.size, livery);
  else if (t === 'breaker') tool = buildBreaker(d, spec, livery);
  else if (t === 'forks') tool = buildForks(d, spec, livery);
  else if (t === 'grapple') tool = buildGrapple(d, spec, livery);
  else if (t === 'saw') tool = buildGrapple(d, spec, livery, true);
  else if (t === 'auger') tool = buildAuger(d, spec, livery, loadout.size);
  else if (t === 'ripper') tool = buildRipper(d, spec, livery);
  else if (t === 'compactor') tool = buildCompactor(d, spec, livery);
  else if (t === 'magnet') tool = buildMagnet(d, spec, livery);
  else if (t === 'crusher') tool = buildCrusher(d, spec, livery);
  else if (t === 'mulcher') tool = buildMulcher(d, spec, livery);
  else if (t === 'drum') tool = buildDrumCutter(d, spec, livery);
  else if (t === 'rake') tool = buildRake(d, spec, livery);
  else if (t === 'wheel') tool = buildWheel(d, spec, livery);
  else if (t === 'hook') tool = buildHook(d, spec, livery);
  else if (t === 'vacuum') tool = buildVacuum(d, spec, livery);
  else if (t === 'none') tool = buildNone(d);
  else tool = buildBucket('bucket', d, spec, loadout.size || 0.9, livery);
  tool.dims = d;
  return tool;
}
