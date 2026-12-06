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

export function buildTiltrotator(d, livery) {
  const M = getMaterials();
  const { ps, k, t1, t2 } = d;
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
  const hw = d.plateX + 0.02 * k;
  // yoke hanging below the axle
  for (const sy of [-1, 1]) {
    const yoke = G.filletShape([[-0.13 * k, -0.11 * k], [-0.13 * k, 0.11 * k], [0.2 * k, 0.22 * k], [0.2 * k, -0.22 * k]], [0.1 * k, 0.1 * k, 0.03 * k, 0.03 * k]);
    const g = G.extrudeSide(yoke, 0.05 * k, 0.012 * k);
    g.rotateZ(Math.PI / 2); // plate in the u-x plane
    tb.add(G.xf(g, 0, sy * (ps / 2 + 0.06 * k), 0), col);
  }
  tb.add(G.xf(G.roundBox(hw * 2, ps + 0.17 * k, 0.09 * k, 0.025 * k), 0, 0, -0.2 * k), col, { noise: 0.05 });
  // tilt cylinder anchors on the tilting body
  for (const sx of [-1, 1]) tb.add(G.xf(G.cyl(0.04 * k, 0.12 * k, 10), sx * hw * 0.92, 0, -0.17 * k), DSTEEL);
  // rotator housing (stationary part)
  tb.add(G.xf(G.lathe([[0.001, 0], [0.24 * k, 0], [0.26 * k, 0.02 * k], [0.26 * k, 0.1 * k], [0.24 * k, 0.12 * k], [0.001, 0.12 * k]], 28), 0, 0, -0.27 * k, -Math.PI / 2, 0, 0), dark);
  // rotation motor bump
  tb.add(G.xf(G.cyl(0.06 * k, 0.16 * k, 12), 0.2 * k, 0.12 * k, -0.25 * k, Math.PI / 2, 0, 0), 0x3d3d3d);
  const tiltMesh = mesh(tb.build(), M.paint);
  tiltPivot.add(tiltMesh);
  // tilt cylinders: base on the upper bracket, rod on the tilting body
  const tiltCyls = [];
  for (const sx of [-1, 1]) {
    const c = cyl3D(M, 0.04 * k, 0.3 * k, k, col);
    grp.add(c.group);
    tiltCyls.push({ c, base: V(-sx * (hw + 0.02 * k), 0, -t1 + 0.16 * k), rodLocal: V(sx * hw * 0.92, 0, -0.17 * k) });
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
    ],
    probes: [{ obj: rotGroup, p: V(0, 0, -t2 * 0.85), r: 0.12 * k }],
    mass: 950 * d.s ** 3,
    set(tilt, rot) {
      tiltPivot.rotation.set(0, tilt, 0);
      rotGroup.rotation.set(0, 0, rot);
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
  const mass = (type === 'rock' ? 1.35 : type === 'grading' ? 0.75 : type === 'sieve' ? 0.85 : 1.0) * 620 * W * R * R * (0.6 + 0.4 * d.s);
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
  else if (t === 'none') tool = buildNone(d);
  else tool = buildBucket('bucket', d, spec, loadout.size || 0.9, livery);
  tool.dims = d;
  return tool;
}
