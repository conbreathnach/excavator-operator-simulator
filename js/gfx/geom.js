// Geometry construction helpers: extrusions with bevels, lathes, tubes and
// vertex-colour painting so that many parts can be merged into few draw calls.
import * as THREE from 'three';
import { mergeGeometries } from '../lib/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from '../lib/RoundedBoxGeometry.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);

// Model detail: the graphics preset scales how finely every curve is cut (wheels, pins, hoses,
// rounded panels, tree trunks...). Set before a site's models are built.
export const DETAIL = { k: 1 };
export const sg = (n, min = 3) => Math.max(min, Math.round(n * DETAIL.k));

export function shape(pts) {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  return s;
}

// Smooth closed outline through points using centripetal Catmull-Rom; returns a Shape.
export function smoothShape(pts, segs = 6, closed = true) {
  const v = pts.map((p) => new THREE.Vector2(p[0], p[1]));
  const curve = new THREE.SplineCurve(closed ? [...v, v[0]] : v);
  const out = curve.getPoints(pts.length * sg(segs, 2));
  const s = new THREE.Shape(out);
  return s;
}

export function roundedRectShape(w, h, r, cx = 0, cy = 0) {
  r = Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4);
  const s = new THREE.Shape();
  const x0 = cx - w / 2, y0 = cy - h / 2, x1 = cx + w / 2, y1 = cy + h / 2;
  s.moveTo(x0 + r, y0);
  s.lineTo(x1 - r, y0);
  s.quadraticCurveTo(x1, y0, x1, y0 + r);
  s.lineTo(x1, y1 - r);
  s.quadraticCurveTo(x1, y1, x1 - r, y1);
  s.lineTo(x0 + r, y1);
  s.quadraticCurveTo(x0, y1, x0, y1 - r);
  s.lineTo(x0, y0 + r);
  s.quadraticCurveTo(x0, y0, x0 + r, y0);
  return s;
}

// Rounded polygon: each corner gets a fillet of radius r[i] (or single number)
export function filletShape(pts, r, segs = 4) {
  const n = pts.length;
  void segs;
  const s = new THREE.Shape();
  for (let i = 0; i < n; i++) {
    const p = pts[i], a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const rr = Array.isArray(r) ? r[i] : r;
    const da = new THREE.Vector2(a[0] - p[0], a[1] - p[1]);
    const db = new THREE.Vector2(b[0] - p[0], b[1] - p[1]);
    const la = da.length(), lb = db.length();
    const ra = Math.min(rr, la * 0.45, lb * 0.45);
    da.normalize(); db.normalize();
    const p0 = [p[0] + da.x * ra, p[1] + da.y * ra];
    const p1 = [p[0] + db.x * ra, p[1] + db.y * ra];
    if (i === 0) s.moveTo(p0[0], p0[1]); else s.lineTo(p0[0], p0[1]);
    if (ra > 1e-5) s.quadraticCurveTo(p[0], p[1], p1[0], p1[1]);
  }
  s.closePath();
  return s;
}

function extrudeBase(sh, depth, bevel, bevelSegs, curveSegs) {
  bevel = Math.min(bevel, depth * 0.45);
  const g = new THREE.ExtrudeGeometry(sh, {
    depth: Math.max(1e-4, depth - 2 * bevel),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: sg(bevelSegs, 1),
    curveSegments: sg(curveSegs, 2),
    steps: 1,
  });
  g.translate(0, 0, -(depth - 2 * bevel) / 2);
  return g;
}

// Side-profile shape in (u = forward along part, v = up) extruded across X (width).
export function extrudeSide(sh, width, bevel = 0.02, bevelSegs = 2, curveSegs = 8) {
  const g = extrudeBase(sh, width, bevel, bevelSegs, curveSegs);
  g.rotateY(Math.PI / 2); // shape x -> -Z, extrusion -> +X
  return g;
}
// Top-view shape in (x, z) (author z directly; we flip) extruded up along +Y from y0.
export function extrudeUp(pts, height, bevel = 0.02, y0 = 0, bevelSegs = 2, curveSegs = 8, rounded = 0) {
  const sh = rounded ? filletShape(pts.map((p) => [p[0], -p[1]]), rounded) : shape(pts.map((p) => [p[0], -p[1]]));
  const g = extrudeBase(sh, height, bevel, bevelSegs, curveSegs);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0 + height / 2, 0);
  return g;
}
export function extrudeUpShape(sh, height, bevel = 0.02, y0 = 0, bevelSegs = 2, curveSegs = 8) {
  const g = extrudeBase(sh, height, bevel, bevelSegs, curveSegs);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0 + height / 2, 0);
  return g;
}
// Front-view shape in (x, y) extruded along Z (depth), centred.
export function extrudeFront(sh, depth, bevel = 0.02, bevelSegs = 2, curveSegs = 8) {
  return extrudeBase(sh, depth, bevel, bevelSegs, curveSegs);
}

// Lathe around Y; profile = [[radius, y], ...]
export function lathe(profile, segs = 16) {
  return new THREE.LatheGeometry(profile.map((p) => new THREE.Vector2(Math.max(p[0], 1e-4), p[1])), sg(segs, 5));
}
export function latheX(profile, segs = 16) {
  const g = lathe(profile, segs);
  g.rotateZ(-Math.PI / 2);
  return g;
}
export function latheZ(profile, segs = 16) {
  const g = lathe(profile, segs);
  g.rotateX(Math.PI / 2);
  return g;
}

export function tube(points, radius, segs = 24, radial = 8, closed = false) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => (p.isVector3 ? p : new THREE.Vector3(p[0], p[1], p[2]))), closed, 'centripetal');
  return new THREE.TubeGeometry(curve, sg(segs, 4), radius, sg(radial, 4), closed);
}

export function box(w, h, d) { return new THREE.BoxGeometry(w, h, d); }
export function roundBox(w, h, d, r = 0.03, segs = 2) {
  r = Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4);
  return new RoundedBoxGeometry(w, h, d, sg(segs, 1), r);
}
export function cyl(r, h, segs = 16, r2 = r) { return new THREE.CylinderGeometry(r2, r, h, sg(segs, 5)); }
export function cylX(r, h, segs = 16) { const g = cyl(r, h, segs); g.rotateZ(Math.PI / 2); return g; }
export function cylZ(r, h, segs = 16) { const g = cyl(r, h, segs); g.rotateX(Math.PI / 2); return g; }
export function sphere(r, ws = 12, hs = 8) { return new THREE.SphereGeometry(r, sg(ws, 5), sg(hs, 3)); }
export function torus(R, r, rs = 8, ts = 20, arc = Math.PI * 2) { return new THREE.TorusGeometry(R, r, sg(rs, 3), sg(ts, 6), arc); }

// Cylinder from point a to b
export function cylBetween(a, b, r, segs = 10, r2 = r) {
  const A = a.isVector3 ? a : new THREE.Vector3(...a), B = b.isVector3 ? b : new THREE.Vector3(...b);
  const d = new THREE.Vector3().subVectors(B, A);
  const L = d.length();
  const g = new THREE.CylinderGeometry(r2, r, L, sg(segs, 5));
  _q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  _m.compose(_v.copy(A).add(B).multiplyScalar(0.5), _q, _s);
  g.applyMatrix4(_m);
  return g;
}

export function xf(g, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _q.setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));
  _m.compose(_v.set(x, y, z), _q, new THREE.Vector3(sx, sy, sz));
  g.applyMatrix4(_m);
  return g;
}

// Write vertex colours. color: hex or THREE.Color. opts.dirt (0..1) darkens/browns low areas,
// opts.dirtY: height below which dirt accumulates (in geometry space), opts.noise: random speckle.
const _c = new THREE.Color();
export function paint(g, color, opts = {}) {
  const pos = g.attributes.position;
  const n = pos.count;
  const col = new Float32Array(n * 3);
  _c.set(color);
  const base = [_c.r, _c.g, _c.b];
  const dirtC = opts.dirtColor || [0.33, 0.26, 0.18];
  const dirt = opts.dirt || 0, dirtY = opts.dirtY ?? 0, dirtRange = opts.dirtRange ?? 0.5;
  const noise = opts.noise ?? 0.04;
  const ax = opts.dirtAxis || null;
  for (let i = 0; i < n; i++) {
    let r = base[0], gg = base[1], b = base[2];
    if (dirt > 0) {
      const y = ax ? pos.getX(i) * ax[0] + pos.getY(i) * ax[1] + pos.getZ(i) * ax[2] : pos.getY(i);
      const t = Math.min(1, Math.max(0, (dirtY - y) / dirtRange)) * dirt;
      r += (dirtC[0] - r) * t; gg += (dirtC[1] - gg) * t; b += (dirtC[2] - b) * t;
    }
    if (noise > 0) {
      // deterministic hash noise from position
      const h = Math.sin(pos.getX(i) * 12.9898 + pos.getY(i) * 78.233 + pos.getZ(i) * 37.719) * 43758.5453;
      const k = 1 + ((h - Math.floor(h)) - 0.5) * noise;
      r *= k; gg *= k; b *= k;
    }
    col[i * 3] = r; col[i * 3 + 1] = gg; col[i * 3 + 2] = b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// Merge geometries that all have position/normal/uv/color. Non-indexed output.
export function merge(list) {
  const prepared = list.filter(Boolean).map((g) => {
    let geo = g.index ? g.toNonIndexed() : g;
    if (!geo.attributes.uv) {
      const n = geo.attributes.position.count;
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    }
    if (!geo.attributes.color) paint(geo, 0xffffff, { noise: 0 });
    if (!geo.attributes.normal) geo.computeVertexNormals();
    for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) geo.deleteAttribute(k);
    geo.morphAttributes = {};
    geo.clearGroups();
    return geo;
  });
  if (!prepared.length) return new THREE.BufferGeometry();
  const m = mergeGeometries(prepared, false);
  m.computeBoundingSphere();
  return m;
}

// Convenience builder collecting painted parts.
export class PartBuilder {
  constructor() { this.parts = []; }
  add(g, color, opts) { this.parts.push(paint(g, color, opts)); return g; }
  addRaw(g) { this.parts.push(g); return g; }
  build() { return merge(this.parts); }
  get empty() { return this.parts.length === 0; }
}

// Build a lofted solid between cross-section rectangles (used for teeth, adapters, tips).
// sections: [{z, w, h, dy}] along -Z (forward); returns closed geometry.
export function loft(sections, roundness = 0) {
  const ring = (s) => {
    const hw = s.w / 2, hh = s.h / 2, dy = s.dy || 0;
    const pts = [];
    const r = Math.min(hw, hh) * roundness;
    const corners = [[hw, hh], [-hw, hh], [-hw, -hh], [hw, -hh]];
    const steps = roundness > 0 ? 3 : 1;
    for (let c = 0; c < 4; c++) {
      const [cx, cy] = corners[c];
      if (steps === 1) { pts.push([cx, cy + dy]); continue; }
      const sx = Math.sign(cx), sy = Math.sign(cy);
      const ox = cx - sx * r, oy = cy - sy * r;
      const a0 = Math.atan2(sy, sx) - Math.PI / 4;
      for (let k = 0; k <= steps; k++) {
        const a = a0 + (k / steps) * (Math.PI / 2);
        pts.push([ox + Math.cos(a) * r, oy + Math.sin(a) * r + dy]);
      }
    }
    return pts;
  };
  const rings = sections.map(ring);
  const m = rings[0].length;
  const pos = [];
  const idx = [];
  sections.forEach((s, i) => rings[i].forEach((p) => pos.push(p[0], p[1], -s.z)));
  for (let i = 0; i < sections.length - 1; i++)
    for (let j = 0; j < m; j++) {
      const a = i * m + j, b = i * m + ((j + 1) % m), c = (i + 1) * m + j, d = (i + 1) * m + ((j + 1) % m);
      idx.push(a, c, b, b, c, d);
    }
  // caps
  const capStart = pos.length / 3;
  pos.push(0, sections[0].dy || 0, -sections[0].z);
  for (let j = 0; j < m; j++) idx.push(capStart, j, (j + 1) % m);
  const last = sections.length - 1;
  const capEnd = pos.length / 3;
  pos.push(0, sections[last].dy || 0, -sections[last].z);
  for (let j = 0; j < m; j++) idx.push(capEnd, last * m + ((j + 1) % m), last * m + j);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const ng = g.toNonIndexed();
  ng.computeVertexNormals();
  return ng;
}
