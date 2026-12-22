// Procedural models of the wheeled and tracked machines in vehicleSpecs.js: tyres with real tread,
// rims, cabs with glass, seat, wheel, display and lights, engine hoods with grilles and stacks,
// frames, fenders, steps and rails, and the moving implements: loader arms with Z-bar or radial
// linkage, buckets and forks, the telehandler boom, the forklift mast, dozer blade and ripper, dump
// bodies, the mobile crane's superstructure and telescopic boom, and the tower crane.
// Every builder returns the same shape: the root (the machine's body frame), the articulated half,
// the wheels or tracks, the cab, and an `impl` that poses the moving parts from the machine's state.
import * as THREE from 'three';
import * as G from '../gfx/geom.js';
import { getMaterials } from './materials.js';
import { buildUndercarriage } from './excavatorModel.js';
import { offsetPath } from './attachments.js';
import { HeapMesh, truckMaterials } from '../world/truck.js';
import { circleIntersect } from '../core/util.js';
import { mirrorGlass } from '../gfx/mirror.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;
const DARK = 0x2b2c2d, BLACK = 0x151515, STEEL = 0x6f6e6a, TYRE = 0x1e1e1e, GREY = 0x55585a, EDGE = 0x4a4844;
const _a = V(), _b = V(), _d = V(), _Z = V(0, 0, 1), _X = V(1, 0, 0), _m4 = new THREE.Matrix4();

const cylY = (r, h, segs = 12) => G.cyl(r, h, segs);

function mesh(geo, mat, cast = true, recv = false) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = recv;
  return m;
}

// one PartBuilder per (group, material): a handful of draw calls per machine
class Parts {
  constructor() { this.map = new Map(); }
  pb(group, mat) {
    const k = group.uuid + '|' + mat.uuid;
    let e = this.map.get(k);
    if (!e) this.map.set(k, (e = { group, mat, pb: new G.PartBuilder() }));
    return e.pb;
  }
  add(group, mat, geo, color, opts) { this.pb(group, mat).add(geo, color, opts); return geo; }
  finish() {
    for (const e of this.map.values()) if (!e.pb.empty) e.group.add(mesh(e.pb.build(), e.mat, e.mat.transparent !== true, true));
    this.map.clear();
  }
}

// ------------------------------------------------------------------------------------- tyres
const tyreCache = new Map();
// Earthmover tyre: carcass from a lathe profile, tread lugs as a chevron (L3), or road blocks,
// or the plain industrial tyre of a forklift
export function tyreGeometry(R, W, rimR, style = 'otr') {
  const key = [R, W, rimR, style, G.DETAIL.k].join();
  if (tyreCache.has(key)) return tyreCache.get(key);
  const hw = W / 2, lugH = style === 'ind' ? 0 : style === 'road' ? 0.035 * R : 0.075 * R;
  const Rc = R - lugH * 0.85, sh = Math.min(0.16 * Rc, hw * 0.42);
  const prof = [
    [rimR - 0.01 * R, -hw * 0.8], [rimR + 0.05 * R, -hw * 0.97], [Rc - sh * 1.7, -hw * 1.03], [Rc - sh * 0.7, -hw * 0.98],
    [Rc - sh * 0.15, -hw * 0.84], [Rc, -hw * 0.62], [Rc, hw * 0.62], [Rc - sh * 0.15, hw * 0.84], [Rc - sh * 0.7, hw * 0.98],
    [Rc - sh * 1.7, hw * 1.03], [rimR + 0.05 * R, hw * 0.97], [rimR - 0.01 * R, hw * 0.8],
  ];
  const parts = [G.paint(G.latheX(prof, 30), TYRE, { noise: 0.05 })];
  if (style === 'ind') {
    // circumferential grooves on a smooth crown
    for (const x of [-0.25, 0.25]) parts.push(G.paint(G.xf(G.torus(Rc - 0.004, 0.006 * R / 0.35, 4, 28), x * W, 0, 0, 0, Math.PI / 2, 0), 0x121212, { noise: 0 }));
  } else {
    const n = Math.round(TAU * Rc / (style === 'road' ? 0.16 * Math.max(0.6, R) : 0.34 * Math.pow(R, 0.75)));
    for (let k = 0; k < n; k++) {
      for (const sx of [-1, 1]) {
        const a = (k + (sx > 0 ? 0.5 : 0)) / n * TAU;
        let g;
        if (style === 'road') g = G.box(hw * 0.5, lugH * 2, (TAU * Rc / n) * 0.55);
        else {
          // a lug that runs in from the shoulder and leans back: the chevron
          g = G.roundBox(hw * 0.95, lugH * 2, (TAU * Rc / n) * 0.36, lugH * 0.4, 1);
          g.rotateY(sx * 0.55);
        }
        g.translate(sx * hw * (style === 'road' ? 0.48 : 0.5), Rc, 0);
        g.rotateX(a);
        parts.push(G.paint(g, 0x222222, { noise: 0.06 }));
      }
    }
  }
  const geo = G.merge(parts);
  tyreCache.set(key, geo);
  return geo;
}

// rim with its disc on the +x side (mirrored for the left wheels)
function rimGeometry(rimR, W, color, R) {
  const hw = W / 2, k = R;
  const prof = [
    [rimR * 0.97, -hw * 0.78], [rimR * 0.97, hw * 0.6], [rimR * 1.05, hw * 0.66], [rimR * 1.05, hw * 0.76], [rimR * 0.94, hw * 0.74],
    [rimR * 0.9, hw * 0.4], [rimR * 0.55, hw * 0.35], [rimR * 0.42, hw * 0.48], [rimR * 0.3, hw * 0.5], [0.001, hw * 0.52],
  ];
  const parts = [G.paint(G.latheX(prof, 24), color, { noise: 0.04 })];
  // hub, wheel nuts and the dark holes in the disc
  parts.push(G.paint(G.xf(G.cylX(rimR * 0.26, hw * 0.4, 14), hw * 0.62, 0, 0), 0x3c3c3a));
  const nb = R > 1 ? 16 : 10;
  for (let i = 0; i < nb; i++) {
    const a = (i / nb) * TAU;
    parts.push(G.paint(G.xf(G.cylX(0.018 * k + 0.008, 0.035 * k + 0.01, 6), hw * 0.55, Math.cos(a) * rimR * 0.36, Math.sin(a) * rimR * 0.36), 0x8a8c8e, { noise: 0 }));
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + 0.3;
    parts.push(G.paint(G.xf(G.cylX(rimR * 0.1, 0.01, 10), hw * 0.4, Math.cos(a) * rimR * 0.7, Math.sin(a) * rimR * 0.7), 0x141414, { noise: 0 }));
  }
  return G.merge(parts);
}

// a roller's steel drum: a plain shell with stiffening end rings
function drumGeometry(R, W) {
  const hw = W / 2;
  const prof = [[R * 0.2, -hw], [R * 0.96, -hw], [R, -hw + 0.03], [R, hw - 0.03], [R * 0.96, hw], [R * 0.2, hw]];
  const parts = [G.paint(G.latheX(prof, 40), 0x7a7874, { noise: 0.05 })];
  for (const x of [-hw * 0.98, hw * 0.98]) parts.push(G.paint(G.xf(G.cylX(R * 0.6, 0.05, 20), x, 0, 0), 0x3a3a38));
  return G.merge(parts);
}

// ------------------------------------------------------------------------------------- cylinders
// A hydraulic ram between two pins: the barrel hangs off one, the chrome rod off the other
export class Ram {
  // fit: the barrel and rod shorten to the span between the pins (a telescopic hoist closing down),
  // so neither pokes out past a pin when the ram is shut
  constructor(parent, rB, Lb, Lr, col, M, fit = false) {
    const rR = rB * 0.56;
    this.fit = fit; this.Lb = Lb + rB * 0.6; this.Lr = Lr + rB * 0.5;
    const bb = new G.PartBuilder();
    bb.add(G.xf(G.cylZ(rB, Lb, 16), 0, 0, Lb / 2 + rB * 0.5), col, { noise: 0.04 });
    bb.add(G.xf(G.cylZ(rB * 1.14, rB * 0.55, 16), 0, 0, Lb + rB * 0.3), col);
    bb.add(G.xf(G.cylZ(rB * 1.1, rB * 0.4, 16), 0, 0, rB * 0.6), col);
    bb.add(G.cylX(rB * 0.7, rB * 1.5, 12), col);
    bb.add(G.xf(G.cylX(rB * 0.32, rB * 1.9, 8), 0, 0, 0), 0x888a8c);
    // hose fitting on the barrel
    bb.add(G.xf(cylY(rB * 0.22, rB * 0.7, 8), 0, rB * 1.1, Lb * 0.85), 0x1a1a1a);
    this.barrel = mesh(bb.build(), M.paint);
    const rb = new G.PartBuilder();
    rb.add(G.xf(G.cylZ(rR, Lr, 12), 0, 0, Lr / 2 + rB * 0.5), 0xdfe2e4, { noise: 0 });
    this.rod = mesh(rb.build(), M.chrome);
    const eb = new G.PartBuilder();
    eb.add(G.cylX(rB * 0.62, rB * 1.3, 12), col);
    eb.add(G.xf(G.cylZ(rR * 1.3, rB * 0.7, 10), 0, 0, rB * 0.5), col);
    this.eye = mesh(eb.build(), M.paint);
    parent.add(this.barrel, this.rod, this.eye);
  }
  set(a, b) {
    if (this.fit) {
      const D = a.distanceTo(b) * 0.97;
      this.barrel.scale.z = Math.min(1, D / this.Lb);
      this.rod.scale.z = Math.min(1, D / this.Lr);
    }
    _d.subVectors(b, a).normalize();
    this.barrel.position.copy(a);
    this.barrel.quaternion.setFromUnitVectors(_Z, _d);
    this.rod.position.copy(b);
    this.eye.position.copy(b);
    _d.negate();
    this.rod.quaternion.setFromUnitVectors(_Z, _d);
    this.eye.quaternion.copy(this.rod.quaternion);
  }
}

// a straight link (plates or a strut) between two pins, re-aimed every pose
class Link {
  constructor(parent, w, t, L, col, M) {
    const b = new G.PartBuilder();
    b.add(G.xf(G.roundBox(w, t, L, Math.min(w, t) * 0.3, 1), 0, 0, L / 2), col);
    b.add(G.cylX(t * 0.75, w * 1.3, 10), col);
    this.m = mesh(b.build(), M.paint);
    this.L = L;
    parent.add(this.m);
  }
  set(a, b) {
    _d.subVectors(b, a);
    const L = _d.length();
    this.m.position.copy(a);
    this.m.quaternion.setFromUnitVectors(_Z, _d.normalize());
    this.m.scale.set(1, 1, L / this.L);
  }
}

// ------------------------------------------------------------------------------------- shared parts
function lamp(P, g, M, x, y, z, s, back = false) {
  P.add(g, M.paint, G.xf(G.roundBox(0.16 * s, 0.11 * s, 0.08 * s, 0.02 * s, 1), x, y, z), 0x1d1d1d);
  P.add(g, M.lens, G.xf(G.roundBox(0.13 * s, 0.08 * s, 0.01, 0.004, 1), x, y, z + (back ? 0.045 : -0.045) * s), 0xffffff);
}

function rail(P, g, M, pts, r, col = 0xe8c21a) {
  P.add(g, M.paint, G.tube(pts.map((p) => V(...p)), r, Math.max(6, pts.length * 4), 6), col);
}

// steps: a ladder of tread-plate rungs between two stringers
function ladder(P, g, M, x, z, yTop, n, w, col) {
  const dy = yTop / (n + 0.6);
  for (const sx of [-0.5, 0.5]) P.add(g, M.paint, G.xf(G.box(0.03, yTop, 0.05), x + sx * w, yTop / 2, z), col);
  for (let i = 0; i < n; i++) P.add(g, M.tread, G.xf(G.box(w, 0.025, 0.16), x, dy * (i + 0.6), z - 0.04), 0xb8b8b4);
}

// a steep stair (a ship's ladder): tread-plate steps between stringers, handrails on posts, from
// (x, y0, z0) up to (x, y1, z1)
function stairs(P, g, M, x, y0, z0, y1, z1, w, col) {
  const n = Math.max(4, Math.round((y1 - y0) / 0.26));
  for (const sx of [-0.5, 0.5]) {
    P.add(g, M.paint, G.cylBetween(V(x + sx * w, y0 - 0.12, z0 - 0.02), V(x + sx * w, y1, z1), 0.04, 6), col);
    rail(P, g, M, [[x + sx * w, y0 + 0.95, z0], [x + sx * w, y1 + 1.0, z1]], 0.022, 0xf0c000);
    for (const f of [0, 0.5, 1]) {
      const y = y0 + (y1 - y0) * f, z = z0 + (z1 - z0) * f;
      P.add(g, M.paint, G.cylBetween(V(x + sx * w, y, z), V(x + sx * w, y + 0.96 + 0.04 * f, z), 0.018, 6), 0xf0c000);
    }
  }
  for (let i = 0; i < n; i++) { const f = (i + 0.5) / n; P.add(g, M.tread, G.xf(G.box(w, 0.03, 0.24), x, y0 + (y1 - y0) * f, z0 + (z1 - z0) * f), 0xb0b0ac); }
}

function fender(P, g, M, x, y, z, R, W, col, a0 = 0.2, a1 = Math.PI - 0.2) {
  const pts = [], R0 = R + 0.05 + 0.04 * R, R1 = R0 + 0.03 + 0.012 * R;
  for (let i = 0; i <= 14; i++) { const a = a0 + ((a1 - a0) * i) / 14; pts.push([Math.cos(a) * R1, Math.sin(a) * R1]); }
  for (let i = 14; i >= 0; i--) { const a = a0 + ((a1 - a0) * i) / 14; pts.push([Math.cos(a) * R0, Math.sin(a) * R0]); }
  P.add(g, M.paint, G.xf(G.extrudeSide(G.shape(pts), W, 0.01, 1, 4), x, y, z), col, { dirt: 0.5, dirtY: y, dirtRange: R });
  // rubber flap at the trailing end
  P.add(g, M.rubber, G.xf(G.box(W * 0.95, R * 0.35, 0.015), x, y - R * 0.05, z + R0 * Math.cos(a0) + 0.01), 0x141414);
}

// Engine hood: a rounded side profile with the rear chamfer, a grille with slats, louvres, tail
// lights and a handrail; the counterweight casting below it on loaders
function engineHood(P, g, M, H, livery, s, opts = {}) {
  const x = H.x || 0, w = H.w, L = H.z1 - H.z0, hh = H.y1 - H.y0;
  const r = Math.min(0.14 * s + 0.02, hh * 0.22, w * 0.16);
  const ch = Math.min(L * 0.16, hh * 0.32);
  const fr = opts.frontTaper ? Math.min(L * 0.12, hh * 0.3) : 0;
  const prof = [[-H.z0, H.y0], [-H.z0, H.y1 - fr], [-(H.z0 + fr), H.y1], [-(H.z1 - ch), H.y1], [-H.z1, H.y1 - ch], [-H.z1, H.y0]];
  P.add(g, M.paint, G.xf(G.extrudeSide(G.filletShape(prof, r), w, r * 0.5, 2, 6), x, 0, 0), opts.col ?? livery.paint, { dirt: 0.3, dirtY: H.y0 + hh * 0.3, dirtRange: hh * 0.5 });
  // grille at the back
  const gw = w * 0.76, gh = (hh - ch) * 0.62, gy = H.y0 + (hh - ch) * 0.5, gz = H.z1;
  P.add(g, M.paint, G.xf(G.roundBox(gw, gh, 0.04, 0.012), x, gy, gz), 0x18191a);
  const nSl = Math.max(4, Math.round(gh / (0.055 * Math.max(0.6, s))));
  for (let i = 0; i < nSl; i++) P.add(g, M.paint, G.xf(G.box(gw * 0.97, gh / nSl * 0.42, 0.035), x, gy - gh / 2 + ((i + 0.5) * gh) / nSl, gz + 0.02, 0.6, 0, 0), 0x303132);
  // louvres down both sides
  for (const sx of [-1, 1]) for (let k = 0; k < 4; k++) {
    P.add(g, M.paint, G.xf(G.box(0.014, hh * 0.035, L * 0.32), x + sx * (w / 2 + 0.003), H.y0 + hh * (0.5 + k * 0.09), H.z0 + L * 0.42), 0x1d1e1f);
  }
  // tail and indicator lights
  for (const sx of [-1, 1]) {
    P.add(g, M.lensRed, G.xf(G.roundBox(0.07 * s + 0.04, 0.1 * s + 0.04, 0.03, 0.01, 1), x + sx * (w / 2 - 0.07 * s - 0.04), H.y0 + hh * 0.22, gz + 0.02), 0xffffff);
    P.add(g, M.lensOrange, G.xf(G.roundBox(0.06 * s + 0.03, 0.05 * s + 0.02, 0.03, 0.008, 1), x + sx * (w / 2 - 0.07 * s - 0.04), H.y0 + hh * 0.22 + 0.1 * s + 0.06, gz + 0.02), 0xffffff);
  }
  // handrail along the top and lifting eyes
  if (!opts.noRail && hh > 0.6) for (const sx of [-1, 1]) {
    const xr = x + sx * (w / 2 - 0.06);
    rail(P, g, M, [[xr, H.y1, H.z0 + L * 0.2], [xr, H.y1 + 0.18 * s + 0.08, H.z0 + L * 0.22], [xr, H.y1 + 0.18 * s + 0.08, H.z1 - ch - L * 0.1], [xr, H.y1, H.z1 - ch - L * 0.08]], 0.016 + 0.006 * s, opts.railCol ?? 0x2a2a2a);
  }
  // engine access panel lines and the fuel filler cap
  for (const sx of [-1, 1]) P.add(g, M.paint, G.xf(G.box(0.006, hh * 0.55, 0.012), x + sx * (w / 2 + 0.002), H.y0 + hh * 0.45, H.z0 + L * 0.72), 0x202020);
  P.add(g, M.paint, G.xf(G.cyl(0.05 * s + 0.02, 0.04, 14), x - w * 0.3, H.y1 + 0.02, H.z1 - ch - L * 0.18), 0x1b1b1b);
}

function exhaustStack(P, g, M, e, yBase, s) {
  if (!e) return;
  const r = 0.045 * s + 0.025, h = e[1] - yBase;
  P.add(g, M.paint, G.xf(G.lathe([[r * 1.7, 0], [r * 1.7, 0.03], [r, 0.07], [r, h - 0.04], [r * 1.12, h - 0.02], [r * 1.12, h], [r * 0.9, h]], 16), e[0], yBase, e[2]), 0x262626);
  // rain flap
  P.add(g, M.paint, G.xf(G.cyl(r * 1.18, 0.008, 14), e[0], e[1] + 0.01, e[2] - r * 0.2, 0.35, 0, 0), 0x3a3a3a);
  // air pre-cleaner bowl beside it
  P.add(g, M.paint, G.xf(G.lathe([[0.001, 0], [r * 1.5, 0], [r * 1.9, h * 0.25], [r * 1.9, h * 0.48], [r * 1.6, h * 0.55], [0.001, h * 0.56]], 16), e[0] - r * 5, yBase, e[2] + r * 2), 0x2d2d2d);
}

// ------------------------------------------------------------------------------------- cab
// A ROPS cab with glass all round (or an open canopy): pillars, roof with lights and beacon,
// mirrors, door handle and steps, and inside a suspension seat, wheel or joysticks, dash and display
function buildCabin(c, livery, M, s, opts = {}) {
  const grp = new THREE.Group();
  grp.name = 'cab';
  const P = new Parts();
  const { x0, x1, y0, y1, z0, z1 } = c;
  const w = x1 - x0, d = z1 - z0, h = y1 - y0, cx = (x0 + x1) / 2;
  const pr = 0.032 + 0.008 * Math.min(1.5, s);
  const frameCol = 0x232425;
  const tf = opts.rakeF ?? Math.min(0.12, d * 0.08); // the windscreen leans out at the top
  const ins = Math.min(0.05, w * 0.04);
  const B = { fl: [x0 + pr, y0, z0 + 0.02], fr: [x1 - pr, y0, z0 + 0.02], rl: [x0 + pr, y0, z1 - pr], rr: [x1 - pr, y0, z1 - pr] };
  const T = { fl: [x0 + pr + ins, y1 - 0.06, z0 - tf], fr: [x1 - pr - ins, y1 - 0.06, z0 - tf], rl: [x0 + pr + ins, y1 - 0.06, z1 - pr - 0.04], rr: [x1 - pr - ins, y1 - 0.06, z1 - pr - 0.04] };
  const mid = (a, b, out = 0.018) => [(a[0] + b[0]) / 2 + Math.sign(a[0] - cx) * out, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const panes = [];
  // floor
  P.add(grp, M.paint, G.xf(G.roundBox(w, 0.07, d, 0.02), cx, y0 - 0.035, (z0 + z1) / 2), DARK);
  if (c.canopy && !opts.bare) {
    // open ROPS: four posts and a roof
    for (const k of ['fl', 'fr', 'rl', 'rr']) rail(P, grp, M, [B[k], mid(B[k], T[k], 0.01), T[k]], pr * 1.2, opts.ropsCol ?? livery.paint);
  } else {
    for (const k of ['fl', 'fr', 'rl', 'rr']) P.add(grp, M.paint, G.tube([V(...B[k]), V(...mid(B[k], T[k])), V(...T[k])], pr, 8, 8), frameCol);
    // door pillar on the left, waist rails, roof ring
    const zd = z0 + d * 0.58;
    P.add(grp, M.paint, G.tube([V(x0 + pr, y0, zd), V(x0 + pr - 0.01, (y0 + y1) / 2, zd), V(x0 + pr + ins, y1 - 0.06, zd)], pr * 0.8, 6, 6), frameCol);
    for (const k of [['fl', 'fr'], ['rl', 'rr'], ['fl', 'rl'], ['fr', 'rr']]) P.add(grp, M.paint, G.tube([V(...T[k[0]]), V(...T[k[1]])], pr * 0.9, 2, 6), frameCol);
    P.add(grp, M.paint, G.tube([V(B.fl[0], y0 + 0.04, B.fl[2]), V(B.fr[0], y0 + 0.04, B.fr[2])], pr * 0.9, 2, 6), frameCol);
    const yw = y0 + h * 0.42;
    P.add(grp, M.paint, G.tube([V(B.rl[0], yw, B.rl[2]), V(B.rr[0], yw, B.rr[2])], pr * 0.6, 2, 6), frameCol);
    // glass: front (the wiper sweeps pane 0), left (door), left rear, right, rear
    const at = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    const lift = (p, dy) => [p[0], p[1] + dy, p[2]];
    panes.push([lift(B.fl, 0.08), lift(B.fr, 0.08), T.fr, T.fl]);
    const dB = [x0 + pr, y0, zd], dT = [x0 + pr + ins, y1 - 0.06, zd];
    panes.push([lift(B.fl, 0.08), lift(dB, 0.08), dT, T.fl]);
    panes.push([lift(dB, 0.08), lift(B.rl, 0.08), T.rl, dT]);
    panes.push([lift(B.fr, 0.08), lift(B.rr, 0.08), T.rr, T.fr]);
    panes.push([at(B.rl, T.rl, 0.4), at(B.rr, T.rr, 0.4), T.rr, T.rl]);
    for (const q of panes) for (const p of q) { p[0] += (p[0] < cx ? -1 : 1) * 0.004; }
    // door handle and hinges
    P.add(grp, M.chrome, G.xf(G.roundBox(0.02, 0.025, 0.14, 0.008, 1), x0 - 0.012, y0 + h * 0.48, zd - 0.12), 0xffffff);
    for (const yy of [0.25, 0.75]) P.add(grp, M.paint, G.xf(cylY(0.014, 0.08, 6), x0 - 0.006, y0 + h * yy, z0 + 0.04), 0x111111);
  }
  // roof: overhanging slab with a raised cap and rain gutter
  const ov = 0.06 + 0.02 * s;
  const roofY = y1 - 0.05;
  if (!opts.bare && opts.glassRoof && panes.length) {
    // glass roof under a guard grille, to watch the forks go up
    const zc = (z0 + z1 - tf) / 2, dd = d + tf, col = opts.roofCol ?? livery.paint;
    for (const sx of [-1, 1]) P.add(grp, M.paint, G.xf(G.roundBox(0.07, 0.07, dd + ov * 2, 0.02, 1), cx + sx * (w / 2 + ov - 0.035), roofY, zc), col);
    for (const sz of [-1, 1]) P.add(grp, M.paint, G.xf(G.roundBox(w + ov * 2, 0.07, 0.07, 0.02, 1), cx, roofY, zc + sz * (dd / 2 + ov - 0.035)), col);
    for (let i = 1; i < 5; i++) P.add(grp, M.paint, G.xf(G.box(0.022, 0.022, dd + ov * 2 - 0.04), cx - w / 2 + (i * w) / 5, roofY + 0.045, zc), 0x1e1e1e);
    panes.push([[x0 + pr, roofY - 0.02, z1 - pr], [x1 - pr, roofY - 0.02, z1 - pr], [x1 - pr, roofY - 0.02, z0 - tf + pr], [x0 + pr, roofY - 0.02, z0 - tf + pr]]);
  } else if (!opts.bare) {
    P.add(grp, M.paint, G.xf(G.roundBox(w + ov * 2, 0.08, d + ov * 2 + tf, 0.035, 2), cx, roofY, (z0 + z1 - tf) / 2), opts.roofCol ?? livery.paint);
    P.add(grp, M.paint, G.xf(G.roundBox(w * 0.84, 0.05, d * 0.8, 0.025, 2), cx, roofY + 0.06, (z0 + z1 - tf) / 2), opts.roofCol ?? livery.paint);
  }
  // work lights front and back on the roof, beacon at the back left
  const lightsB = new G.PartBuilder();
  for (const sx of [-1, 1]) {
    for (const back of [false, true]) {
      const lx = cx + sx * (w / 2 - 0.12), lz = back ? z1 + ov - 0.02 : z0 - tf - ov + 0.02;
      P.add(grp, M.paint, G.xf(G.roundBox(0.15, 0.1, 0.07, 0.02, 1), lx, roofY + 0.09, lz), 0x1c1c1c);
      lightsB.add(G.xf(G.roundBox(0.12, 0.07, 0.01, 0.004, 1), lx, roofY + 0.09, lz + (back ? 0.04 : -0.04)), 0xffffff);
    }
  }
  const lightLens = mesh(lightsB.build(), M.lens, false);
  grp.add(lightLens);
  const beacon = new THREE.Group();
  beacon.position.set(x0 + 0.14, roofY + 0.09, z1 - 0.05);
  beacon.add(mesh(G.merge([G.paint(G.cyl(0.07, 0.05, 14), BLACK)]), M.paint, false));
  const dome = mesh(G.lathe([[0.062, 0], [0.062, 0.08], [0.045, 0.12], [0.001, 0.13]], 14), M.lensOrange, false);
  dome.position.y = 0.025;
  beacon.add(dome);
  grp.add(beacon);
  // mirrors on arms off the front pillars, the glass turned in to the driver
  const mirrors = [];
  for (const sx of [-1, 1]) {
    const px = sx < 0 ? x0 : x1, py = y0 + h * 0.62, mx = px + sx * 0.27 * Math.max(1, s), a = -sx * 0.35;
    rail(P, grp, M, [[px, py, z0 + 0.05], [px + sx * 0.16 * Math.max(1, s), py + 0.05, z0], [px + sx * 0.24 * Math.max(1, s), py + 0.04, z0 - 0.02]], 0.011, 0x1c1c1c);
    P.add(grp, M.paint, G.xf(G.roundBox(0.12, 0.2, 0.035, 0.015, 1), mx, py, z0 - 0.02, 0, a, 0), 0x1b1b1b);
    mirrors.push(G.xf(mirrorGlass(0.1, 0.175, 0.012, sx > 0), mx + Math.sin(a) * 0.0185, py, z0 - 0.02 + Math.cos(a) * 0.0185, 0, a, 0));
  }
  grp.add(mesh(G.merge(mirrors), M.mirror, false));
  // interior: seat, column and wheel (or joysticks), dash with a display, pedals
  const I = new G.PartBuilder();
  // headliner: grey trim lit by the daylight through the glass (a plain paint underside reads as a black
  // hole across the top of the view); a canopy shows its paint
  if (panes.length && !opts.bare && !opts.glassRoof) I.add(G.xf(G.roundBox(w - 0.02, 0.018, d + tf - 0.02, 0.008, 1), cx, roofY - 0.045, (z0 + z1 - tf) / 2), 0x7a7770);
  const seatX = cx + (opts.seatX || 0), zs = z0 + d * (opts.seatZ ?? 0.6), ys = y0 + Math.min(0.46, h * 0.33);
  I.add(G.xf(G.roundBox(0.44, 0.24, 0.4, 0.05, 2), seatX, ys - 0.2, zs), 0x2a2a2a);
  I.add(G.xf(G.roundBox(0.5, 0.12, 0.48, 0.05, 2), seatX, ys, zs), 0x262626);
  I.add(G.xf(G.roundBox(0.5, 0.62, 0.13, 0.05, 2), seatX, ys + 0.34, zs + 0.24, -0.14, 0, 0), 0x262626);
  I.add(G.xf(G.roundBox(0.3, 0.18, 0.1, 0.04, 2), seatX, ys + 0.74, zs + 0.31, -0.14, 0, 0), 0x232323);
  for (const sx of [-1, 1]) I.add(G.xf(G.roundBox(0.07, 0.06, 0.34, 0.02, 1), seatX + sx * 0.3, ys + 0.2, zs + 0.04), 0x2c2c2c);
  const joys = [];
  let rim = null; // the steering wheel's middle, for the operator's hands
  if (opts.wheel !== false) {
    const cb = V(seatX, y0 + 0.12, z0 + Math.min(0.28, d * 0.18)), ct = V(seatX, y0 + Math.min(0.88, h * 0.56), zs - 0.42);
    rim = ct;
    I.add(G.cylBetween(cb, ct, 0.035, 10), 0x1c1c1c);
    const wheel = G.merge([G.paint(G.torus(0.17, 0.018, 8, 26), 0x161616), G.paint(G.xf(G.cyl(0.04, 0.05, 10), 0, 0, 0, Math.PI / 2, 0, 0), 0x202020),
      ...[0, 2.1, 4.2].map((a) => G.paint(G.cylBetween(V(0, 0, 0), V(Math.cos(a) * 0.16, Math.sin(a) * 0.16, 0), 0.012, 6), 0x1a1a1a))]);
    G.xf(wheel, ct.x, ct.y, ct.z, -0.6, 0, 0);
    I.addRaw(wheel);
    // dash pod round the column
    I.add(G.xf(G.roundBox(0.42, 0.16, 0.2, 0.05, 2), ct.x, ct.y - 0.1, ct.z - 0.1, -0.5, 0, 0), 0x1f1f1f);
  }
  // right console with the joystick
  const jx = seatX + 0.33, jz = zs - 0.12;
  I.add(G.xf(G.roundBox(0.16, 0.5, 0.5, 0.04, 2), jx + 0.02, ys - 0.02, zs - 0.06), 0x2b2b2b);
  const joyGeo = G.merge([G.paint(G.lathe([[0.04, 0], [0.035, 0.02], [0.02, 0.05], [0.012, 0.07]], 10), BLACK, { noise: 0 }),
    G.paint(G.xf(G.lathe([[0.001, 0.06], [0.018, 0.065], [0.024, 0.09], [0.025, 0.13], [0.02, 0.16], [0.001, 0.165]], 12), 0, 0, 0, -0.15, 0, 0), 0x1b1b1b)]);
  const joy = mesh(joyGeo, M.interior, false);
  joy.position.set(jx, ys + 0.24, jz);
  grp.add(joy);
  joys.push(joy);
  if (opts.twoSticks) {
    I.add(G.xf(G.roundBox(0.16, 0.5, 0.5, 0.04, 2), seatX - 0.35, ys - 0.02, zs - 0.06), 0x2b2b2b);
    const j2 = mesh(joyGeo, M.interior, false);
    j2.position.set(seatX - 0.33, ys + 0.24, jz);
    grp.add(j2);
    joys.unshift(j2);
  }
  // pedals and floor mat
  for (const sx of [-0.12, 0.12]) I.add(G.xf(G.roundBox(0.09, 0.02, 0.2, 0.008), seatX + sx, y0 + 0.1, z0 + 0.22, 0.6, 0, 0), 0x333333);
  I.add(G.xf(G.box(w * 0.86, 0.01, d * 0.8), cx, y0 + 0.006, (z0 + z1) / 2), 0x1a1a1a);
  // display where the operator glances down and right, ~23 deg under the line of sight: on the right
  // front pillar in a deep cab, on a post from the floor in a short one (a roller, a site dumper)
  const eye = V(seatX, ys + 0.8, zs - 0.06);
  const dzm = Math.min(0.62, Math.max(0.3, eye.z - (z0 + 0.16)));
  const km = Math.min(1, Math.max(0.62, dzm / 0.55)); // a display that close is a smaller one
  const monPos = V(seatX + Math.min(0.36, dzm * 0.6, x1 - 0.13 - seatX), eye.y - dzm * 0.42, eye.z - dzm);
  I.add(G.xf(G.roundBox(0.24 * km, 0.17 * km, 0.05, 0.015), monPos.x, monPos.y, monPos.z, -0.2, -0.45, 0), 0x18191a);
  if (monPos.z - z0 > 0.3) {
    I.add(G.cylBetween(V(monPos.x, y0 + 0.02, monPos.z + 0.05), V(monPos.x, monPos.y - 0.05, monPos.z + 0.03), 0.018, 8), 0x1c1c1c);
    I.add(G.xf(G.roundBox(0.1, 0.02, 0.1, 0.008), monPos.x, y0 + 0.01, monPos.z + 0.05), 0x222222);
  } else I.add(G.cylBetween(V(monPos.x + 0.06, monPos.y, monPos.z + 0.02), V(x1 - pr, monPos.y + 0.02, z0 + 0.04), 0.016, 6), 0x1c1c1c);
  grp.add(mesh(I.build(), M.interior, true, true));
  const screenCanvas = document.createElement('canvas');
  screenCanvas.width = 256; screenCanvas.height = 176;
  const screenTex = new THREE.CanvasTexture(screenCanvas);
  screenTex.colorSpace = THREE.SRGBColorSpace;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.205 * km, 0.14 * km), new THREE.MeshBasicMaterial({ map: screenTex, toneMapped: false }));
  screen.position.copy(monPos);
  screen.rotation.set(-0.2, -0.45, 0, 'XYZ');
  screen.translateZ(0.026);
  grp.add(screen);
  // glass
  if (panes.length) {
    const pos = [];
    for (const [a, b, cc, dd] of panes) pos.push(...a, ...b, ...cc, ...a, ...cc, ...dd);
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    gg.computeVertexNormals();
    const gm = new THREE.Mesh(gg, M.glass);
    gm.renderOrder = 5;
    grp.add(gm);
  }
  // wiper on the windscreen: pivots at the bottom middle and sweeps an arc
  let wiper = null;
  if (panes.length) {
    const q = panes[0];
    const A = V(...q[0]), u = V(...q[1]).sub(A), L0 = u.length();
    u.normalize();
    const v = V(...q[3]).sub(A);
    v.addScaledVector(u, -v.dot(u));
    const H0 = v.length();
    v.normalize();
    const n = V().crossVectors(u, v);
    if (n.z > 0) n.negate();
    const piv = [L0 * 0.5, 0.04];
    const L = Math.min(H0 * 0.92, L0 * 0.48);
    const arm = new THREE.Group();
    arm.position.copy(A).addScaledVector(u, piv[0]).addScaledVector(v, piv[1]).addScaledVector(n, 0.02);
    arm.quaternion.setFromRotationMatrix(_m4.makeBasis(u, v, V().crossVectors(u, v)));
    const ab = new G.PartBuilder();
    ab.add(G.xf(G.box(L * 0.95, 0.012, 0.01), L * 0.47, 0, 0), 0x111111);
    ab.add(G.xf(G.box(0.02, L * 0.5, 0.012), L * 0.95, 0, 0.008), 0x0c0c0c);
    ab.add(G.cylZ(0.018, 0.03, 8), 0x1a1a1a);
    arm.add(mesh(ab.build(), M.paint, false));
    grp.add(arm);
    wiper = { arm, pivot: piv, r0: L * 0.3, r1: L * 1.05, a0: Math.PI - 0.12, a1: 0.12 };
    arm.rotation.z = wiper.a0;
  }
  P.finish();
  return { group: grp, joys, rim, travel: [], screen, screenCanvas, screenTex, beacon, eye, lights: lightLens, box: { x0, x1, yf: y0, yr: y1, zf: z0 - tf, zr: z1 }, panes, wiper };
}

// ------------------------------------------------------------------------------------- body frames
// The machine's groups: root is the body frame; an articulated machine has its other half on a
// hinge group, with an inner group that takes body coordinates (so everything is authored in one frame)
function frames(spec) {
  const root = new THREE.Group();
  root.name = spec.id;
  let hinge = null, inner = root;
  if (spec.artic) {
    hinge = new THREE.Group();
    hinge.position.set(0, 0, spec.artic.z);
    inner = new THREE.Group();
    inner.position.set(0, 0, -spec.artic.z);
    hinge.add(inner);
    root.add(hinge);
  }
  const front = spec.artic && spec.artic.part === 'front' ? inner : root;
  const rear = spec.artic && spec.artic.part === 'rear' ? inner : root;
  return { root, hinge, front, rear };
}

function buildWheels(spec, F, M, livery, style = 'otr') {
  const wheels = [];
  const geos = new Map();
  for (const w of spec.wheels) {
    const grp = w.part === 'front' ? F.front : w.part === 'rear' ? F.rear : F.root;
    const node = new THREE.Group();
    node.position.set(w.x, w.R, w.z);
    grp.add(node);
    const spin = new THREE.Group();
    node.add(spin);
    const flip = new THREE.Group();
    if (w.x < 0) flip.rotation.y = Math.PI;
    spin.add(flip);
    if (w.drum) {
      flip.add(mesh(drumGeometry(w.R, w.W), M.steel, true, true));
    } else {
      const key = `${w.R}|${w.W}`;
      let gg = geos.get(key);
      if (!gg) {
        const rimR = w.R * (style === 'ind' ? 0.55 : 0.62);
        gg = { t: tyreGeometry(w.R, w.W, rimR, style), r: rimGeometry(rimR, w.W, style === 'ind' ? 0x2a2a2a : spec.rimCol ?? livery.paint, w.R) };
        geos.set(key, gg);
      }
      flip.add(mesh(gg.t, M.rubber, true, true));
      flip.add(mesh(gg.r, M.paint, true, true));
      // a dual's inner wheel faces the same way, so it reads as a pair
      if (w.dual) flip.rotation.y = w.x < 0 ? 0 : Math.PI;
    }
    wheels.push({ node, spin, w, angle: 0 });
  }
  return wheels;
}

function articJoint(P, F, M, spec, s, y0, y1) {
  if (!F.hinge) return;
  const z = spec.artic.z;
  for (const dy of [y0, y1]) {
    P.add(F.root, M.paint, G.xf(G.roundBox(0.5 * s, 0.07 * s, 0.5 * s, 0.03 * s), 0, dy, z), DARK);
    P.add(F.root, M.paint, G.xf(G.cyl(0.09 * s, 0.12 * s, 14), 0, dy, z), 0x3a3a3a);
  }
  // steering cylinders across the hinge
  return null;
}

// ------------------------------------------------------------------------------------- buckets & forks
// Loader bucket in the tool frame: pin at the origin, floor level, cutting edge forward (-z). A Z-bar
// bucket's bowl sits ahead of its hinge pins, which run in clevis brackets welded to the back plate;
// a mining bucket (opts.teeth) carries cast adapters and tips with wear segments between them.
function loaderBucket(P, g, M, I, livery, s, radial, opts = {}) {
  const bd = I.bdepth, bh = I.bh, dr = I.drop, bw = I.bw;
  const t = 0.025 * Math.max(0.6, s) + 0.008;
  const o = radial ? 0 : 0.1 * bh;
  // wrapper (u forward, v up): edge, floor, heel, back, top lip
  const curve = [[bd, -dr], [bd * 0.6, -dr - 0.012 * bh], [bd * 0.28, -dr + 0.01 * bh], [bd * 0.08, -dr + 0.14 * bh], [-bd * 0.02, -dr + 0.42 * bh], [0, -dr + 0.75 * bh], [bd * 0.14, -dr + 0.96 * bh], [bd * 0.46, -dr + bh]].map(([u, v]) => [u + o, v]);
  const smooth = [];
  for (let i = 0; i < curve.length - 1; i++) for (let k = 0; k < 4; k++) {
    const a = curve[Math.max(0, i - 1)], b = curve[i], c = curve[i + 1], d = curve[Math.min(curve.length - 1, i + 2)], tt = k / 4;
    const t2 = tt * tt, t3 = t2 * tt;
    smooth.push([0.5 * (2 * b[0] + (-a[0] + c[0]) * tt + (2 * a[0] - 5 * b[0] + 4 * c[0] - d[0]) * t2 + (-a[0] + 3 * b[0] - 3 * c[0] + d[0]) * t3),
      0.5 * (2 * b[1] + (-a[1] + c[1]) * tt + (2 * a[1] - 5 * b[1] + 4 * c[1] - d[1]) * t2 + (-a[1] + 3 * b[1] - 3 * c[1] + d[1]) * t3)]);
  }
  smooth.push(curve[curve.length - 1]);
  const inner = offsetPath(smooth, -t); // (the shell's outside face)
  const wrap = [...smooth, ...inner.slice().reverse()];
  P.add(g, M.paint, G.extrudeSide(G.shape(wrap), bw - 0.04, 0.004, 1, 2), livery.paint, { dirt: 0.55, dirtY: -dr + bh * 0.3, dirtRange: bh * 0.6 });
  // side plates follow the wrapper and slope from the top lip down to the edge
  for (const sx of [-1, 1]) P.add(g, M.paint, G.xf(G.extrudeSide(G.shape(smooth), t * 1.4, 0.005, 1, 2), sx * (bw / 2 - t * 0.7), 0, 0), livery.paint, { dirt: 0.5, dirtY: -dr + bh * 0.3, dirtRange: bh });
  const uE = bd + o;
  // the outside of the back at height v: the mounts are welded on to it
  const backU = (v) => {
    let u = Infinity;
    for (let i = 0; i < inner.length - 1; i++) {
      const a = inner[i], b = inner[i + 1];
      if ((a[1] - v) * (b[1] - v) <= 0 && a[1] !== b[1]) u = Math.min(u, a[0] + ((b[0] - a[0]) * (v - a[1])) / (b[1] - a[1]));
    }
    return u === Infinity ? o : u;
  };
  let reach = 0;
  if (opts.teeth) {
    // cast adapters welded over the edge, hammerless tips on them, and bolted segments in between
    const eT = t * 1.7, n = Math.max(5, Math.round(bw / (0.42 * Math.sqrt(s)))), m = 0.08 * bw / n + t * 2;
    const sp = (bw - 2 * m) / (n - 1), tw = Math.min(0.12 * s, sp * 0.52), Lt = 0.15 * bd;
    reach = Lt * 0.92;
    const adapter = G.loft([{ z: -0.55 * Lt, w: tw * 0.9, h: eT * 0.6, dy: eT * 0.7 }, { z: -0.25 * Lt, w: tw, h: eT * 1.8, dy: eT * 0.3 }, { z: 0.1 * Lt, w: tw * 1.02, h: eT * 2.1 }, { z: 0.5 * Lt, w: tw * 0.86, h: eT * 1.6 }], 0.3);
    const tip = G.loft([{ z: 0.42 * Lt, w: tw * 0.96, h: eT * 1.9 }, { z: 0.7 * Lt, w: tw * 0.88, h: eT * 1.35, dy: -eT * 0.12 }, { z: Lt, w: tw * 0.7, h: eT * 0.35, dy: -eT * 0.35 }], 0.3);
    for (let i = 0; i < n; i++) {
      const x = -bw / 2 + m + i * sp;
      P.add(g, M.steel, G.xf(adapter.clone(), x, -dr + eT * 0.35, -uE), 0x4a4843, { noise: 0.1 });
      P.add(g, M.steel, G.xf(tip.clone(), x, -dr + eT * 0.35, -uE), 0x76736c, { noise: 0.14 });
      P.add(g, M.steel, G.xf(G.cylX(0.016 * s + 0.01, tw * 1.04, 6), x, -dr + eT * 0.5, -(uE + Lt * 0.46)), 0x222222);
      if (i < n - 1) P.add(g, M.steel, G.xf(G.box(sp - tw * 1.06, eT * 1.1, bd * 0.1), x + sp / 2, -dr + eT * 0.25, -(uE + bd * 0.01)), 0x5e5b55, { noise: 0.12 });
    }
    // a heavy base edge under it all, and wear bars along the floor
    P.add(g, M.steel, G.xf(G.box(bw - 0.02, t * 1.6, bd * 0.2), 0, -dr + t * 0.3, -(uE - bd * 0.09)), 0x56534e);
    for (let i = 0; i < 6; i++) P.add(g, M.steel, G.xf(G.box(0.06 * s, t * 0.9, bd * 0.4), (-0.42 + i * 0.168) * bw, -dr - t * 1.2, -(o + bd * 0.5)), 0x4e4b46);
  } else {
    // bolt-on cutting edge (worn bright along its front) with its plough bolts
    P.add(g, M.steel, G.xf(G.box(bw - 0.02, t * 1.5, bd * 0.16), 0, -dr + t * 0.4, -(uE - bd * 0.07)), 0x6e6b65, { noise: 0.1 });
    P.add(g, M.steel, G.xf(G.box(bw - 0.03, t * 1.2, bd * 0.025), 0, -dr + t * 0.35, -(uE + bd * 0.002)), 0x9a978f);
    const nb = Math.max(4, Math.round(bw / 0.3));
    for (let i = 0; i < nb; i++) P.add(g, M.steel, G.xf(cylY(0.014 * s + 0.008, t * 2, 6), -bw / 2 + ((i + 0.5) * bw) / nb, -dr + t * 1.2, -(uE - bd * 0.1)), 0x2a2a2a);
    for (const x of [-0.3, 0, 0.3]) P.add(g, M.steel, G.xf(G.box(0.06 * s + 0.03, t, bd * 0.45), x * bw, -dr - t * 1.4, -(o + bd * 0.45)), 0x57544f);
  }
  // spill guard along the top
  P.add(g, M.paint, G.xf(G.roundBox(bw * 0.98, t * 1.4, bd * 0.12, t * 0.5), 0, -dr + bh + t * 0.2, -(o + bd * 0.42)), livery.paint);
  // side cutters: wear plates bolted flush along the leading edge of each side plate
  {
    const du = -0.54 * bd, dv = bh, dl = Math.hypot(du, dv), L = dl * 0.42, wc = Math.min(bd * 0.14, 0.12 * s + 0.05);
    const th = Math.atan2(0.54 * bd, bh), cu = uE + (du / dl) * L * 0.5 - (dv / dl) * wc * 0.45, cv = -dr + (dv / dl) * L * 0.5 + (du / dl) * wc * 0.45;
    for (const sx of [-1, 1]) {
      P.add(g, M.steel, G.xf(G.box(t * 1.6, L, wc), sx * (bw / 2 + t * 0.25), cv, -cu, th, 0, 0), 0x5b5852, { noise: 0.1 });
      for (const f of [-0.28, 0.12]) P.add(g, M.steel, G.xf(G.cylX(0.012 * s + 0.008, t * 2.4, 6), sx * (bw / 2 + t * 0.25), cv + (dv / dl) * L * f, -(cu + (du / dl) * L * f)), 0x262626);
    }
  }
  let linkPin;
  if (radial) {
    // a skid steer's bucket hangs on a quick-attach plate instead
    P.add(g, M.paint, G.xf(G.roundBox(bw * 0.72, bh * 0.85, 0.05, 0.02), 0, -dr + bh * 0.48, 0.03), DARK);
    for (const sx of [-1, 1]) P.add(g, M.paint, G.xf(G.box(0.05, bh * 0.75, 0.14), sx * bw * 0.3, -dr + bh * 0.48, 0.07), DARK);
    linkPin = V(0, 0.62 * bh - dr * 0.2, 0.1 * bh);
  } else {
    // a clevis bracket: two gusset plates from the back of the shell round to a boss on the pin
    const clevis = (x, gap, pt, uP, vP, Rb, v0, v1) => {
      const pts = [];
      for (let i = 0; i <= 5; i++) { const v = v0 + ((v1 - v0) * i) / 5; pts.push([backU(v) + t * 0.3, v]); }
      pts.push([uP - Rb * 0.35, vP + Rb * 0.95], [uP - Rb, vP + Rb * 0.3], [uP - Rb, vP - Rb * 0.3], [uP - Rb * 0.35, vP - Rb * 0.95]);
      const plate = G.extrudeSide(G.filletShape(pts, Rb * 0.3), pt, 0.008 * s);
      for (const sx of [-1, 1]) P.add(g, M.paint, G.xf(plate.clone(), x + sx * (gap / 2 + pt / 2), 0, 0), livery.paint, { dirt: 0.5, dirtY: -dr, dirtRange: bh * 0.5 });
      P.add(g, M.steel, G.xf(G.cylX(Rb * 0.55, gap + pt * 2 + 0.02 * s, 12), x, vP, -uP), 0x3a3a3a);
      P.add(g, M.steel, G.xf(G.cylX(Rb * 0.3, gap + pt * 2 + 0.06 * s, 8), x, vP, -uP), 0x8a8780);
    };
    const aw = 0.16 * Math.max(0.6, s) + 0.02, Rb = 0.12 * s + 0.04;
    for (const sx of [-1, 1]) clevis(sx * I.pivot[0], aw + 0.01, 0.045 * s + 0.02, 0, 0, Rb, -dr + 0.06 * bh, Math.max(0.3 * bh, Rb * 1.4));
    const vL = 0.5 * bh - dr * 0.2, uL = -0.1 * bh + o * 0.6;
    clevis(0, 0.2 * s, 0.04 * s + 0.02, uL, vL, 0.1 * s + 0.03, vL - 0.24 * bh, Math.min(-dr + bh * 0.95, vL + 0.18 * bh));
    linkPin = V(0, vL, -uL);
  }
  const zc = -(uE + reach);
  return { path: smooth, inner, t, o, cut: [-0.46, -0.23, 0, 0.23, 0.46].map((f) => V(f * bw, -dr + 0.01, zc)), heel: [-0.4, 0, 0.4].map((f) => V(f * bw, -dr + 0.01, -(o + bd * 0.25))), lip: V(0, -dr + 0.02, -uE), linkPin };
}

// Pallet forks on a carriage with a load backrest, in the tool frame (heel of the tines at the origin)
function forkCarriage(P, g, M, wC, hC, forkLen, s, col, spread = 0.62) {
  const t = 0.045 * Math.max(0.7, s);
  // carriage plates and backrest grid
  for (const y of [0.06, hC * 0.55]) P.add(g, M.paint, G.xf(G.roundBox(wC, 0.11 * s + 0.04, 0.06, 0.01), 0, y, 0.06), col);
  for (const sx of [-1, 1]) P.add(g, M.paint, G.xf(G.box(0.06, hC * 1.25, 0.06), sx * (wC / 2 - 0.03), hC * 0.6, 0.06), col);
  P.add(g, M.paint, G.xf(G.box(wC, 0.05, 0.05), 0, hC * 1.22, 0.06), col);
  for (let i = 1; i < 6; i++) P.add(g, M.paint, G.xf(G.box(0.025, hC * 0.6, 0.025), -wC / 2 + (i * wC) / 6, hC * 0.92, 0.06), col);
  const tines = [], tw = 0.1 * s + 0.04;
  for (const sx of [-1, 1]) {
    const x = sx * wC * spread * 0.5;
    P.add(g, M.steel, G.xf(G.box(tw, hC * 0.62, t), x, hC * 0.31, 0.0), 0x262626);
    const blade = G.loft([{ z: 0, w: tw, h: t, dy: t / 2 }, { z: forkLen * 0.85, w: tw, h: t, dy: t / 2 }, { z: forkLen, w: tw * 0.9, h: t * 0.25, dy: t * 0.15 }]);
    blade.translate(x, 0, 0);
    P.add(g, M.steel, blade, 0x2b2b2b);
    tines.push(x);
  }
  return { tines, t, w: 0.1 * s + 0.04 };
}

// ------------------------------------------------------------------------------------- loader
function buildLoader(spec, livery, lo, M) {
  const s = spec.s, I = spec.impl, F = frames(spec), P = new Parts();
  const radial = spec.arms === 'radial', tracked = !!spec.trk;
  const front = F.front, rear = F.rear;
  // ---- running gear
  let wheels = [], track = null;
  if (tracked) {
    const uc = buildUndercarriage({ s, track: spec.trk, house: { deck: 0 } }, livery, M, false);
    F.root.add(uc.group);
    track = uc.track;
  } else wheels = buildWheels(spec, F, M, livery, radial ? 'road' : 'otr');
  const fr = spec.frame || { y0: 0.4, y1: 0.9, w: 1, front: -1 };
  if (radial) {
    // skid steer tub: side walls round the chain cases, belly pan, front cross member, rear towers
    const zf = fr.front, zr = spec.hood.z1;
    const side = [[-zf, fr.y0], [-zf, fr.y1], [-(zf + 0.25), fr.y1 + 0.08], [-(zr - 0.2), fr.y1 + 0.08], [-zr, fr.y1 - 0.05], [-zr, fr.y0 + 0.08], [-(zr - 0.15), fr.y0]];
    for (const sx of [-1, 1]) P.add(F.root, M.paint, G.xf(G.extrudeSide(G.filletShape(side, 0.05), 0.08, 0.02), sx * (fr.w / 2 - 0.04), 0, 0), livery.paint, { dirt: 0.5, dirtY: fr.y1, dirtRange: 0.4 });
    P.add(F.root, M.paint, G.xf(G.roundBox(fr.w - 0.1, 0.06, zr - zf - 0.2, 0.02), 0, fr.y0 + 0.03, (zf + zr) / 2), DARK);
    P.add(F.root, M.paint, G.xf(G.roundBox(fr.w, 0.18, 0.12, 0.03), 0, fr.y0 + 0.2, zf + 0.04), DARK);
    // towers carrying the arm pivots
    for (const sx of [-1, 1]) {
      const tx = sx * (I.pivot[0] - 0.13);
      P.add(F.root, M.paint, G.xf(G.extrudeSide(G.filletShape([[-(I.pivot[2] - 0.35), fr.y1], [-(I.pivot[2] - 0.12), I.pivot[1] + 0.12], [-(I.pivot[2] + 0.12), I.pivot[1] + 0.12], [-(zr - 0.05), fr.y1]], 0.06), 0.1, 0.02), tx, 0, 0), livery.paint);
      P.add(F.root, M.paint, G.xf(G.cylX(0.07, 0.3, 12), sx * (I.pivot[0] - 0.05), I.pivot[1], I.pivot[2]), 0x3a3a3a);
    }
    // grab handles and the step on the front
    for (const sx of [-1, 1]) rail(P, F.root, M, [[sx * 0.36, spec.cab.y0 + 0.3, spec.cab.z0 - 0.02], [sx * 0.42, spec.cab.y0 + 0.75, spec.cab.z0 - 0.04], [sx * 0.42, spec.cab.y0 + 1.1, spec.cab.z0 - 0.02]], 0.014, 0xf0c000);
    P.add(F.root, M.tread, G.xf(G.box(0.62, 0.025, 0.22), 0, spec.cab.y0 - 0.08, spec.cab.z0 - 0.1), 0xb0b0ac);
  } else {
    // articulated loader: rear frame rails, counterweight, hinge, front frame and tower
    const zh = spec.artic.z;
    for (const sx of [-1, 1]) {
      P.add(rear, M.paint, G.xf(G.roundBox(0.12 * s, fr.y1 - fr.y0, spec.hood.z1 - zh - 0.3 * s, 0.03 * s), sx * fr.w / 2, (fr.y0 + fr.y1) / 2, (spec.hood.z1 + zh) / 2), DARK, { dirt: 0.5, dirtY: fr.y1, dirtRange: 0.6 * s });
      P.add(front, M.paint, G.xf(G.roundBox(0.14 * s, fr.y1 - fr.y0 + 0.15 * s, zh - fr.front, 0.03 * s), sx * fr.w * 0.55, (fr.y0 + fr.y1) / 2, (zh + fr.front) / 2), livery.paint, { dirt: 0.5, dirtY: fr.y1, dirtRange: 0.6 * s });
    }
    // counterweight: a heavy curved casting below the grille
    const H = spec.hood, cw = H.w + 0.2 * s;
    const cprof = [[-(H.z1 - 0.55 * s), 0.55 * s], [-(H.z1 - 0.55 * s), H.y0 + 0.25 * s], [-(H.z1 + 0.12 * s), H.y0 + 0.25 * s], [-(H.z1 + 0.32 * s), H.y0 - 0.05 * s], [-(H.z1 + 0.25 * s), 0.6 * s]];
    P.add(rear, M.paint, G.xf(G.extrudeSide(G.filletShape(cprof, 0.12 * s), cw, 0.05 * s, 2, 6), 0, 0, 0), livery.paint, { dirt: 0.4, dirtY: 0.9 * s, dirtRange: 0.5 * s });
    P.add(rear, M.paint, G.xf(G.roundBox(cw * 0.5, 0.16 * s, 0.1 * s, 0.03 * s), 0, H.y0 - 0.15 * s, H.z1 + 0.28 * s), 0x1a1a1a);
    articJoint(P, F, M, spec, s, fr.y0 + 0.1 * s, fr.y1 - 0.05 * s);
    // front tower: two thick side plates up to the arm pivots, the tilt cylinder mount between them
    const pz = I.pivot[2], py = I.pivot[1];
    for (const sx of [-1, 1]) {
      const tprof = [[-(zh - 0.25 * s), fr.y0], [-(zh - 0.25 * s), fr.y1 + 0.1 * s], [-(pz + 0.32 * s), py + 0.05 * s], [-(pz - 0.22 * s), py + 0.12 * s], [-(pz - 0.42 * s), fr.y1], [-(fr.front + 0.2 * s), fr.y0]];
      P.add(front, M.paint, G.xf(G.extrudeSide(G.filletShape(tprof, 0.1 * s), 0.1 * s, 0.025 * s), sx * (I.pivot[0] - 0.12 * s), 0, 0), livery.paint, { dirt: 0.4, dirtY: fr.y1, dirtRange: 0.8 * s });
      P.add(front, M.paint, G.xf(G.cylX(0.1 * s, 0.2 * s, 14), sx * I.pivot[0], py, pz), 0x3a3a3a);
    }
    P.add(front, M.paint, G.xf(G.roundBox(I.pivot[0] * 2 - 0.2 * s, 0.35 * s, 0.4 * s, 0.06 * s), 0, py - 0.2 * s, pz + 0.12 * s), livery.paint);
    P.add(front, M.paint, G.xf(G.roundBox(0.5 * s, 0.25 * s, 0.35 * s, 0.05 * s), 0, py + 0.45 * s, pz + 0.3 * s), livery.paint);
    // front and rear fenders, steps and handrails
    for (const w of spec.wheels) fender(P, w.part === 'front' ? front : rear, M, w.x, w.R, w.z, w.R, w.W * 1.08, livery.paint);
    const C = spec.cab, rise = C.y0 - fr.y1;
    if (rise > 0.5 * s) {
      // a mining loader's cab stands on a raised deck: a pedestal and the hydraulic tank under it, a
      // tread-plate walkway with railings round the front and right, and a steep stair up the left
      const H = spec.hood, hw = H.w / 2, yd = C.y0 - 0.02, dz0 = C.z0 - 0.95, dz1 = H.z0 + 0.15;
      P.add(rear, M.tread, G.xf(G.box(H.w, 0.08, dz1 - dz0), 0, yd - 0.04, (dz0 + dz1) / 2), 0xa8a8a2);
      P.add(rear, M.paint, G.xf(G.box(H.w + 0.03, 0.14, 0.05), 0, yd - 0.08, dz0), DARK);
      P.add(rear, M.paint, G.xf(G.roundBox((C.x1 - C.x0) * 0.8, rise - 0.1, C.z1 - C.z0 - 0.2, 0.08), (C.x0 + C.x1) / 2, fr.y1 + (rise - 0.1) / 2, (C.z0 + C.z1) / 2), DARK);
      const tx0 = C.x1 - 0.05, tx1 = hw - 0.12, tz0 = C.z0 - 0.2, tz1 = C.z1 + 0.05, ty0 = fr.y1 + 0.06, ty1 = yd - 0.12;
      P.add(rear, M.paint, G.xf(G.roundBox(tx1 - tx0, ty1 - ty0, tz1 - tz0, 0.1), (tx0 + tx1) / 2, (ty0 + ty1) / 2, (tz0 + tz1) / 2), livery.paint, { dirt: 0.35, dirtY: ty0, dirtRange: 0.8 });
      for (const f of [0.3, 0.62]) P.add(rear, M.paint, G.xf(G.box(0.03, 0.06, tz1 - tz0 - 0.16), tx1 + 0.012, ty0 + (ty1 - ty0) * f, (tz0 + tz1) / 2), livery.paint);
      P.add(rear, M.paint, G.xf(G.roundBox(0.03, 0.4, 0.09, 0.01), tx1 + 0.016, (ty0 + ty1) / 2 + 0.1, tz0 + 0.35), 0x1c2a30);
      stairs(P, rear, M, C.x0 - 0.4, 0.75, 0.4, yd, C.z1 - 0.15, 0.62, DARK);
      const yr = yd + 1.05, ym = yd + 0.55, xa = -hw + 0.05, xb = hw - 0.05, za = dz0 + 0.05, zb = dz1 - 0.1;
      // (the front's knee rail stops short of the cab: from the seat it would run across the bucket)
      rail(P, rear, M, [[xa, yr, za], [xb, yr, za]], 0.025, 0xf0c000);
      rail(P, rear, M, [[xa, ym, za], [C.x0 - 0.2, ym, za]], 0.025, 0xf0c000);
      rail(P, rear, M, [[C.x1 + 0.2, ym, za], [xb, ym, za]], 0.025, 0xf0c000);
      for (const y of [yr, ym]) rail(P, rear, M, [[xb, y, za], [xb, y, zb]], 0.025, 0xf0c000);
      for (const [x, z] of [[xa, za], [C.x0 - 0.2, za], [C.x1 + 0.2, za], [xb, za], [xb, (za + zb) / 2], [xb, zb]]) rail(P, rear, M, [[x, yd, z], [x, yr, z]], 0.022, 0xf0c000);
    } else ladder(P, rear, M, spec.cab.x0 - 0.12 * s, spec.cab.z0 + 0.25 * s, spec.cab.y0, Math.max(3, Math.round(spec.cab.y0 / 0.38)), 0.42, DARK);
    rail(P, rear, M, [[spec.cab.x0 - 0.06, spec.cab.y0 + 0.1, spec.cab.z0 + 0.05], [spec.cab.x0 - 0.06, spec.cab.y0 + 0.9, spec.cab.z0 + 0.1]], 0.02, 0xf0c000);
    // headlights on the front of the cab roof are on the cab; road lights on the tower
    for (const sx of [-1, 1]) lamp(P, front, M, sx * (I.pivot[0] - 0.3 * s), py + 0.35 * s, pz - 0.1 * s, s);
  }
  engineHood(P, rear, M, spec.hood, livery, s);
  exhaustStack(P, rear, M, spec.exhaust, spec.hood.y1, s);
  const cab = buildCabin(spec.cab, livery, M, s, { wheel: !radial && !tracked, twoSticks: radial, seatZ: radial ? 0.66 : 0.58, glassRoof: radial });
  rear.add(cab.group);
  // ---- arms
  const arms = new THREE.Group();
  arms.position.set(0, I.pivot[1], I.pivot[2]);
  front.add(arms);
  const L = I.len, aw = (radial ? 0.11 : 0.16) * Math.max(0.6, s) + 0.02;
  let armProf;
  if (radial) {
    armProf = [[-0.08, -0.06], [L * 0.2, 0.2], [L * 0.62, 0.3], [L * 0.85, 0.2], [L + 0.06, -0.05], [L + 0.04, -0.2], [L * 0.82, 0.02], [L * 0.6, 0.1], [L * 0.22, 0.0], [0.05, -0.17]];
  } else {
    const k = s;
    armProf = [[-0.15 * k, -0.18 * k], [-0.12 * k, 0.16 * k], [L * 0.45, 0.26 * k], [L * 0.62, 0.24 * k], [L + 0.12 * k, 0.08 * k], [L + 0.12 * k, -0.16 * k], [L * 0.62, -0.2 * k], [L * 0.4, -0.22 * k]];
  }
  for (const sx of [-1, 1]) P.add(arms, M.paint, G.xf(G.extrudeSide(G.filletShape(armProf, (radial ? 0.06 : 0.1) * s), aw, 0.02 * s), sx * I.pivot[0], 0, 0), livery.paint, { dirt: 0.3, dirtY: -0.1, dirtRange: 0.3 * s });
  // cross tube between the arms
  const ctu = radial ? 0.9 : 0.52;
  P.add(arms, M.paint, G.xf(G.roundBox(I.pivot[0] * 2, 0.2 * s + 0.05, 0.24 * s + 0.06, 0.05 * s), 0, radial ? -0.02 : 0.02 * s, -L * ctu), livery.paint);
  for (const sx of [-1, 1]) P.add(arms, M.paint, G.xf(G.cylX(0.075 * s + 0.02, aw + 0.06, 12), sx * I.pivot[0], 0, -L), 0x3a3a3a);
  // ---- tool
  const toolG = new THREE.Group();
  front.add(toolG);
  const toolIn = new THREE.Group();
  toolG.add(toolIn);
  let toolInfo, kind;
  if (lo.tool === 'forks') {
    kind = 'forks';
    // the carriage hangs off the pins with the heel of the tines at ground level when lowered
    toolIn.position.set(0, -I.drop + 0.03 * s, -0.22 * s);
    const ti = forkCarriage(P, toolIn, M, I.bw * 0.9, 0.75 * s + 0.15, I.forkLen, s, radial ? DARK : livery.paint);
    toolInfo = { cut: [], heel: [V(ti.tines[0], 0.02, -I.forkLen * 0.95), V(ti.tines[1], 0.02, -I.forkLen * 0.95), V(0, 0.02, 0.02)], lip: V(0, 0.05, -I.forkLen), tines: ti };
  } else {
    kind = 'bucket';
    toolInfo = loaderBucket(P, toolIn, M, I, livery, s, radial, { teeth: spec.klass === 'mass' });
  }
  if (radial) {
    // quick-attach plate with its two tilt cylinders
    P.add(toolG, M.paint, G.xf(G.roundBox(I.bw * 0.72, I.bh * 0.85, 0.06, 0.02), 0, -I.drop + I.bh * 0.48, 0.09), DARK);
    for (const sx of [-1, 1]) P.add(toolG, M.paint, G.xf(G.box(0.06, 0.12, 0.12), sx * I.pivot[0], 0, 0.02), DARK);
  }
  // ---- cylinders and the Z-bar linkage
  const rams = [], links = [];
  const liftR = (radial ? 0.055 : 0.085) * s + 0.02;
  for (const sx of [-1, 1]) rams.push(new Ram(front, liftR, L * 0.36, L * 0.36, livery.paint, M));
  let bell = null, link = null, tiltRam = null, tiltRams = null;
  if (radial) {
    tiltRams = [-1, 1].map(() => new Ram(front, liftR * 0.85, L * 0.15, L * 0.15, livery.paint, M));
  } else {
    // bellcrank on the cross tube, link to the bucket, tilt cylinder from the tower. The link's length
    // and the bellcrank's lower arm come from the whole range of lift and tilt, so that at every pose
    // the bellcrank can reach round to the bucket's link pin and the linkage closes
    const bc = new THREE.Group();
    front.add(bc);
    const lp0 = toolInfo.linkPin || V(0, I.bh * 0.5, 0.1);
    let dmin = Infinity, dmax = 0;
    for (let i = 0; i <= 24; i++) for (let j = 0; j <= 24; j++) {
      const a = I.a[0] + ((I.a[1] - I.a[0]) * i) / 24, tl = I.tilt[0] + ((I.tilt[1] - I.tilt[0]) * j) / 24;
      _a.set(0, 0.34 * s, -L * 0.52).applyAxisAngle(_X, a);
      _b.copy(lp0).applyAxisAngle(_X, tl);
      const d = Math.hypot(-Math.cos(a) * L + _b.z - _a.z, Math.sin(a) * L + _b.y - _a.y);
      dmin = Math.min(dmin, d); dmax = Math.max(dmax, d);
    }
    const rl = Math.max(0.4 * s, (dmax - dmin) / 2 + 0.08 * s), ru = 0.55 * s;
    const plate = [[0, -rl - 0.06 * s], [0.1 * s, -rl * 0.95], [0.15 * s, 0], [0.12 * s, ru], [-0.12 * s, ru], [-0.15 * s, 0], [-0.1 * s, -rl * 0.95]];
    for (const sx of [-1, 1]) P.add(bc, M.paint, G.xf(G.extrudeSide(G.filletShape(plate, 0.06 * s), 0.07 * s, 0.015 * s), sx * 0.11 * s, 0, 0), livery.paint);
    P.add(bc, M.paint, G.cylX(0.09 * s, 0.34 * s, 12), 0x3a3a3a);
    for (const y of [-rl, ru]) P.add(bc, M.paint, G.xf(G.cylX(0.06 * s, 0.3 * s, 10), 0, y, 0), 0x3a3a3a);
    bell = { g: bc, rl, ru, K: null, Ll: (dmax + dmin) / 2, side: 0 };
    link = new Link(front, 0.2 * s, 0.14 * s, 1, livery.paint, M);
    tiltRam = new Ram(front, 0.1 * s + 0.02, L * 0.3, L * 0.3, livery.paint, M);
  }
  // boom light for the lamps
  const boomLight = { group: arms, lightPos: V(0, 0.3 * s, -L * 0.45) };
  P.finish();
  const loadMound = buildMound(toolIn, I, s, kind === 'bucket', toolInfo.o || 0);
  const st = { a: 0, tilt: 0 };
  const tw = V(), A = V(), Bp = V(), Up = V();
  const impl = {
    kind, toolG, toolIn, toolInfo, arms, mound: loadMound,
    pose(q) {
      const a = q.lift;
      arms.rotation.x = a;
      const pz = I.pivot[2] - Math.cos(a) * L, py = I.pivot[1] + Math.sin(a) * L;
      toolG.position.set(0, py, pz);
      toolG.rotation.x = q.tilt;
      st.a = a; st.tilt = q.tilt;
      // lift cylinders: from low on the frame to under the arms
      for (let i = 0; i < 2; i++) {
        const sx = i ? 1 : -1;
        const x = sx * (I.pivot[0] - (radial ? 0.1 : 0.22) * s);
        A.set(x, radial ? fr.y1 + 0.02 : I.pivot[1] - 0.95 * s, radial ? I.pivot[2] - 0.2 : I.pivot[2] - 0.45 * s);
        _a.set(0, radial ? -0.1 : -0.2 * s, -L * (radial ? 0.32 : 0.34)).applyAxisAngle(V(1, 0, 0), a);
        Bp.set(x, I.pivot[1] + _a.y, I.pivot[2] + _a.z);
        rams[i].set(A, Bp);
      }
      if (radial) {
        for (let i = 0; i < 2; i++) {
          const sx = i ? 1 : -1, x = sx * (I.pivot[0] - 0.12);
          _a.set(0, 0.22, -L * 0.62).applyAxisAngle(V(1, 0, 0), a);
          A.set(x, I.pivot[1] + _a.y, I.pivot[2] + _a.z);
          _b.set(0, I.bh * 0.72 - I.drop, 0.1).applyAxisAngle(V(1, 0, 0), q.tilt);
          Bp.set(x, py + _b.y, pz + _b.z);
          tiltRams[i].set(A, Bp);
        }
      } else {
        // bellcrank pivot on the cross tube
        _a.set(0, 0.34 * s, -L * 0.52).applyAxisAngle(V(1, 0, 0), a);
        const bz = I.pivot[2] + _a.z, by = I.pivot[1] + _a.y;
        bell.g.position.set(0, by, bz);
        // the bucket's link pin
        const lp = toolInfo.linkPin || V(0, I.bh * 0.5, 0.1);
        _b.copy(lp).applyAxisAngle(V(1, 0, 0), q.tilt);
        const uz = pz + _b.z, uy = py + _b.y;
        if (!bell.side) {
          // which of the two ways the linkage can close: the one with the bellcrank's lower arm
          // nearer down-and-forward at the first pose, kept from then on
          const kz = bz - Math.sin(0.35) * bell.rl, ky = by - Math.cos(0.35) * bell.rl;
          const A1 = circleIntersect(bz, by, bell.rl, uz, uy, bell.Ll, 1), A2 = circleIntersect(bz, by, bell.rl, uz, uy, bell.Ll, -1);
          bell.side = A1 && A2 && Math.hypot(A2.x - kz, A2.y - ky) < Math.hypot(A1.x - kz, A1.y - ky) ? -1 : 1;
          bell.K = [kz, ky];
        }
        let K = circleIntersect(bz, by, bell.rl, uz, uy, bell.Ll, bell.side);
        if (!K) {
          // (never past the sampled range; if it is, point the bellcrank at the pin)
          const d = Math.hypot(uz - bz, uy - by) || 1;
          K = { x: bz + ((uz - bz) / d) * bell.rl, y: by + ((uy - by) / d) * bell.rl };
        }
        bell.K = [K.x, K.y];
        // bellcrank angle: its lower arm points at K
        const ang = Math.atan2(K.x - bz, -(K.y - by));
        bell.g.rotation.x = -ang;
        const cz = bz - (K.x - bz) / bell.rl * bell.ru, cy = by - (K.y - by) / bell.rl * bell.ru;
        link.set(A.set(0, K.y, K.x), Bp.set(0, uy, uz));
        tiltRam.set(Up.set(0, I.pivot[1] + 0.5 * s, I.pivot[2] + 0.35 * s), tw.set(0, cy, cz));
      }
    },
    tip(out) { return toolIn.localToWorld(out.copy(toolInfo.lip)); },
    pivot: toolG,
  };
  return { ...F, wheels, track, cab, boomLight, impl, parts: P };
}

// load in a loader bucket or on a dumper: a mound that swells with the volume
function buildMound(parent, I, s, on, dz = 0) {
  if (!on) return null;
  const M = truckMaterials();
  const g = G.sphere(1, 16, 8);
  // flat-bottomed dome, a little lumpy
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let y = pos.getY(i);
    if (y < 0) y *= 0.05;
    const x = pos.getX(i), z = pos.getZ(i);
    pos.setY(i, y * (1 + 0.12 * Math.sin(x * 9 + z * 7)));
  }
  g.computeVertexNormals();
  G.paint(g, 0x6b5236, { noise: 0.25 });
  const m = new THREE.Mesh(g, M.soil);
  m.castShadow = true;
  m.visible = false;
  m.userData.dims = [I.bw * 0.46, I.bh * 0.55, I.bdepth * 0.42];
  m.position.set(0, -I.drop + 0.02, -I.bdepth * 0.48 - dz);
  parent.add(m);
  return m;
}

// ------------------------------------------------------------------------------------- telehandler
function buildTele(spec, livery, lo, M) {
  const s = spec.s, I = spec.impl, F = frames(spec), P = new Parts(), g = F.root;
  const wheels = buildWheels(spec, F, M, livery, 'otr');
  const fr = spec.frame;
  // chassis spine and the two axles with their diff housings
  P.add(g, M.paint, G.xf(G.roundBox(fr.w, fr.y1 - fr.y0, 3.6, 0.05), 0, (fr.y0 + fr.y1) / 2, 0), DARK, { dirt: 0.5, dirtY: fr.y1, dirtRange: 0.4 });
  for (const z of [-1.45, 1.45]) {
    P.add(g, M.paint, G.xf(G.cylX(0.11, 1.55, 12), 0, 0.62, z), 0x2e2e2e);
    P.add(g, M.paint, G.xf(G.sphere(0.24, 12, 8), 0, 0.62, z, 0, 0, 0, 1, 0.85, 1.1), 0x2e2e2e);
    for (const sx of [-1, 1]) P.add(g, M.paint, G.xf(G.latheX([[0.001, -0.1], [0.2, -0.1], [0.22, 0.05], [0.12, 0.12], [0.001, 0.12]], 14), sx * 0.7, 0.62, z), 0x2e2e2e);
  }
  // body sides: the cab side and the engine side, fenders over all four wheels
  engineHood(P, g, M, spec.hood, livery, s, { noRail: true });
  exhaustStack(P, g, M, spec.exhaust, spec.hood.y1, s);
  for (const w of spec.wheels) fender(P, g, M, w.x, w.R, w.z, w.R, w.W * 1.05, livery.paint, 0.35, Math.PI - 0.35);
  P.add(g, M.paint, G.xf(G.roundBox(0.95, 0.4, 1.9, 0.06), -0.62, 0.62, -0.2), livery.paint);
  // rear counterweight with the tow hitch, front tool carriage stops
  P.add(g, M.paint, G.xf(G.roundBox(1.9, 0.55, 0.42, 0.12), 0, 0.82, 2.15), livery.paint, { dirt: 0.3, dirtY: 0.6, dirtRange: 0.4 });
  P.add(g, M.paint, G.xf(G.roundBox(0.3, 0.12, 0.25, 0.03), 0, 0.62, 2.42), 0x1a1a1a);
  for (const sx of [-1, 1]) lamp(P, g, M, sx * 0.82, 1.08, 2.36, s, true);
  ladder(P, g, M, -1.12, -0.15, 0.8, 2, 0.34, DARK);
  const cab = buildCabin(spec.cab, livery, M, s, { wheel: true, seatZ: 0.6, glassRoof: true });
  g.add(cab.group);
  // ---- boom: base section with three telescopic stages, pivoting at the back
  const boom = new THREE.Group();
  boom.position.set(I.pivot[0], I.pivot[1], I.pivot[2]);
  g.add(boom);
  const secs = [];
  const bw0 = 0.46, bh0 = 0.56, Ls = I.base;
  const sect = (grp, w, h, L, col) => {
    P.add(grp, M.paint, G.xf(G.roundBox(w, h, L, Math.min(w, h) * 0.18, 2), 0, 0, -L / 2), col, { noise: 0.03 });
    P.add(grp, M.paint, G.xf(G.roundBox(w * 1.04, h * 1.06, 0.08, 0.02, 1), 0, 0, -L + 0.04), col);
  };
  // base section: fat at the back round the pivot, a decal stripe down the side
  P.add(boom, M.paint, G.xf(G.extrudeSide(G.filletShape([[-0.25, -0.32], [-0.25, 0.3], [0.6, bh0 / 2], [Ls, bh0 / 2], [Ls, -bh0 / 2], [0.6, -0.36]], 0.08), bw0, 0.03), 0, 0, 0), livery.paint, { noise: 0.03 });
  P.add(boom, M.paint, G.cylX(0.12, bw0 + 0.12, 14), 0x3a3a3a);
  for (const sx of [-1, 1]) P.add(boom, M.paint, G.xf(G.box(0.004, 0.06, Ls * 0.7), sx * (bw0 / 2 + 0.002), 0.1, -Ls * 0.55), 0x1a1a1a);
  let parent = boom, w = bw0, h = bh0;
  for (let i = 0; i < 3; i++) {
    w -= 0.07; h -= 0.08;
    const sg = new THREE.Group();
    sg.position.z = i === 0 ? -(Ls * 0.05 + 0.18) : -0.18;
    parent.add(sg);
    sect(sg, w, h, Ls * 0.95, i % 2 ? livery.paint : livery.paint);
    secs.push(sg);
    parent = sg;
  }
  // head: the carriage pivot and its tilt cylinder
  const head = new THREE.Group();
  head.position.z = -(Ls * 0.95);
  parent.add(head);
  P.add(head, M.paint, G.xf(G.roundBox(w + 0.05, h + 0.15, 0.4, 0.06), 0, -0.05, -0.1), livery.paint);
  const toolG = new THREE.Group();
  toolG.position.set(0, -0.15, -0.3);
  head.add(toolG);
  const toolIn = new THREE.Group();
  toolG.add(toolIn);
  let toolInfo, kind;
  if (lo.tool === 'lbucket') {
    kind = 'bucket';
    toolIn.position.set(0, 0, -0.1);
    toolInfo = loaderBucket(P, toolIn, M, { ...I, pivot: [0.35] }, livery, s, true);
  } else {
    kind = 'forks';
    toolIn.position.set(0, -0.45, -0.12);
    const ti = forkCarriage(P, toolIn, M, 1.28, 0.95, I.forkLen, s, DARK, 0.66);
    toolInfo = { cut: [], heel: [V(ti.tines[0], 0.02, -I.forkLen * 0.95), V(ti.tines[1], 0.02, -I.forkLen * 0.95), V(0, 0.02, 0.02)], lip: V(0, 0.05, -I.forkLen), tines: ti };
  }
  const liftRam = new Ram(g, 0.1, 1.2, 1.2, livery.paint, M);
  P.finish();
  const mound = buildMound(toolIn, { ...I }, s, kind === 'bucket');
  const A = V(), B = V();
  const impl = {
    kind, toolG, toolIn, toolInfo, boom, mound,
    pose(q) {
      boom.rotation.x = q.lift;
      const e = q.ext / 3;
      // retracted, each stage sits inside the one behind it with its nose just showing
      for (const sg of secs) sg.position.z = (sg === secs[0] ? -(Ls * 0.05 + 0.18) : -0.18) - e;
      toolG.rotation.x = q.tilt - q.lift;
      A.set(I.pivot[0], 0.7, -0.15);
      _a.set(0, -0.3, -Ls * 0.42).applyAxisAngle(V(1, 0, 0), q.lift);
      B.set(I.pivot[0], I.pivot[1] + _a.y, I.pivot[2] + _a.z);
      liftRam.set(A, B);
    },
    tip(out) { return toolIn.localToWorld(out.copy(toolInfo.lip)); },
    pivot: toolG,
  };
  return { ...F, wheels, track: null, cab, boomLight: { group: boom, lightPos: V(0, 0.4, -1.2) }, impl };
}

// ------------------------------------------------------------------------------------- forklift
function buildForklift(spec, livery, lo, M) {
  const s = spec.s, I = spec.impl, F = frames(spec), P = new Parts(), g = F.root;
  const wheels = buildWheels(spec, F, M, livery, 'ind');
  const fr = spec.frame;
  // chassis, step plates, engine cover under the seat
  P.add(g, M.paint, G.xf(G.roundBox(fr.w, fr.y1 - fr.y0, 1.75, 0.06), 0, (fr.y0 + fr.y1) / 2, 0.1), DARK);
  engineHood(P, g, M, spec.hood, livery, s, { noRail: true });
  P.add(g, M.tread, G.xf(G.box(fr.w - 0.1, 0.02, 0.55), 0, fr.y1 + 0.01, -0.45), 0x9c9c98);
  // big rounded counterweight at the back
  const cw = [];
  for (let i = 0; i <= 12; i++) { const a = -Math.PI / 2 + (i / 12) * Math.PI; cw.push([Math.sin(a) * 0.56, 1.15 + Math.cos(a) * 0.42]); }
  cw.push([0.56, 0.9], [-0.56, 0.9]);
  P.add(g, M.paint, G.extrudeUp(cw.map(([x, z]) => [x, z]), 0.95, 0.08, 0.18, 2, 8), livery.paint, { dirt: 0.3, dirtY: 0.5, dirtRange: 0.4 });
  P.add(g, M.paint, G.xf(G.roundBox(0.25, 0.1, 0.08, 0.03), 0, 0.5, 1.6), 0x1a1a1a);
  for (const sx of [-1, 1]) lamp(P, g, M, sx * 0.38, 1.0, 1.58, s, true);
  // wheel arches
  for (const w of spec.wheels) if (w.z < 0) fender(P, g, M, w.x, w.R, w.z, w.R, w.W * 1.1, livery.paint, 0.4, Math.PI - 0.3);
  // overhead guard: four posts and a slatted roof
  const c = spec.cab;
  for (const [x, z] of [[c.x0 + 0.04, c.z0], [c.x1 - 0.04, c.z0], [c.x0 + 0.04, c.z1], [c.x1 - 0.04, c.z1]]) {
    rail(P, g, M, [[x, z < 0 ? 0.62 : 1.1, z], [x, c.y1 - 0.1, z + (z < 0 ? 0.1 : -0.02)], [x, c.y1, z + (z < 0 ? 0.16 : -0.04)]], 0.035, 0x232323);
  }
  P.add(g, M.paint, G.xf(G.roundBox(c.x1 - c.x0 + 0.04, 0.05, c.z1 - c.z0 + 0.1, 0.02), 0, c.y1, (c.z0 + c.z1) / 2 + 0.06), 0x232323);
  for (let i = 0; i < 7; i++) P.add(g, M.paint, G.xf(G.box(0.03, 0.04, c.z1 - c.z0), -0.45 + i * 0.15, c.y1 + 0.03, (c.z0 + c.z1) / 2 + 0.06), 0x1c1c1c);
  rail(P, g, M, [[c.x1 - 0.05, 1.3, c.z1 - 0.02], [c.x1 - 0.05, c.y1 + 0.25, c.z1 - 0.02]], 0.03, 0x2a2a2a);
  // the overhead guard above is the cab: take only the interior (seat, wheel, display) and the lights
  const cab = buildCabin({ ...c, canopy: true }, livery, M, s, { wheel: true, seatZ: 0.62, bare: true });
  g.add(cab.group);
  // ---- mast: outer channels tilt about their foot, the inner ones and the carriage ride up
  const mast = new THREE.Group();
  mast.position.set(0, 0.32, I.mastZ);
  g.add(mast);
  const inner = new THREE.Group();
  mast.add(inner);
  const carriage = new THREE.Group();
  mast.add(carriage);
  const ch = (grp, x, h, w, d) => {
    P.add(grp, M.paint, G.xf(G.box(w, h, 0.012), x, h / 2, 0), 0x2a2a2a);
    for (const dz of [-d / 2, d / 2]) P.add(grp, M.paint, G.xf(G.box(w + 0.06, h, 0.014), x, h / 2, dz), 0x2a2a2a);
  };
  for (const sx of [-1, 1]) { ch(mast, sx * 0.36, I.mastH, 0.012, 0.1); ch(inner, sx * 0.29, I.mastH - 0.05, 0.012, 0.085); }
  for (const y of [0.05, I.mastH - 0.08]) P.add(mast, M.paint, G.xf(G.box(0.8, 0.08, 0.1), 0, y, 0), 0x2a2a2a);
  P.add(inner, M.paint, G.xf(G.box(0.66, 0.1, 0.08), 0, I.mastH - 0.1, 0), 0x2a2a2a);
  // chain sheaves and the central lift cylinder
  for (const sx of [-1, 1]) P.add(inner, M.steel, G.xf(G.cylX(0.07, 0.04, 14), sx * 0.12, I.mastH - 0.05, 0.03), 0x666666);
  P.add(mast, M.paint, G.xf(G.cyl(0.06, I.mastH * 0.9, 14), 0, I.mastH * 0.45, 0.06), 0x2a2a2a);
  P.add(inner, M.chrome, G.xf(G.cyl(0.035, I.mastH * 0.9, 10), 0, I.mastH * 0.5, 0.06), 0xffffff);
  const toolIn = new THREE.Group();
  toolIn.position.set(0, 0, -0.12);
  carriage.add(toolIn);
  const ti = forkCarriage(P, toolIn, M, 1.1, 0.7, I.forkLen, s, 0x2a2a2a, 0.7);
  const toolInfo = { cut: [], heel: [V(ti.tines[0], 0.02, -I.forkLen * 0.95), V(ti.tines[1], 0.02, -I.forkLen * 0.95)], lip: V(0, 0.05, -I.forkLen), tines: ti };
  const tilts = [-1, 1].map(() => new Ram(g, 0.045, 0.32, 0.32, 0x2a2a2a, M));
  P.finish();
  const A = V(), B = V();
  const impl = {
    kind: 'forks', toolG: carriage, toolIn, toolInfo, mast,
    pose(q) {
      mast.rotation.x = -q.tilt;
      carriage.position.y = q.lift;
      inner.position.y = Math.max(0, q.lift - 0.15) * 0.52;
      toolIn.position.x = q.shift || 0;
      for (let i = 0; i < 2; i++) {
        const sx = i ? 1 : -1;
        A.set(sx * 0.36, 0.95, I.mastZ + 0.55);
        _a.set(0, 0.85, 0.1).applyAxisAngle(V(1, 0, 0), -q.tilt);
        B.set(sx * 0.36, 0.32 + _a.y, I.mastZ + _a.z);
        tilts[i].set(A, B);
      }
    },
    tip(out) { return toolIn.localToWorld(out.copy(toolInfo.lip)); },
    pivot: carriage,
  };
  return { ...F, wheels, track: null, cab, boomLight: { group: mast, lightPos: V(0, I.mastH, -0.05) }, impl };
}

// ------------------------------------------------------------------------------------- dozer
function moldboardGeo(bw, bh, s, u, wing) {
  // concave face (u forward, v up): the edge at the origin, the middle curling back, the top lip forward
  const t = 0.05 * s + 0.02;
  const face = [];
  for (let i = 0; i <= 10; i++) { const f = i / 10; face.push([-bh * 0.26 * Math.sin(Math.PI * f) - bh * 0.06 * f + bh * 0.1 * f * f * f, f * bh]); }
  const back = offsetPath(face, -t);
  const shapePts = [...face, ...back.reverse()];
  const geos = [];
  const mid = wing ? bw * 0.72 : bw;
  geos.push(G.extrudeSide(G.shape(shapePts), mid, 0.01, 1, 2));
  if (wing) {
    for (const sx of [-1, 1]) {
      const wg = G.extrudeSide(G.shape(shapePts), bw * 0.15, 0.01, 1, 2);
      wg.translate(sx * bw * 0.075, 0, 0);
      wg.rotateY(sx * (u ? 0.45 : 0.28));
      wg.translate(sx * mid / 2, 0, 0);
      geos.push(wg);
    }
  }
  return { geos, face };
}

function buildDozer(spec, livery, lo, M) {
  const s = spec.s, I = spec.impl, F = frames(spec), P = new Parts(), g = F.root, T = spec.trk;
  const uc = buildUndercarriage({ s, track: T, house: { deck: 0 } }, livery, M, false);
  g.add(uc.group);
  const track = uc.track;
  // main frame between the tracks and the equaliser bar across the front
  P.add(g, M.paint, G.xf(G.roundBox(T.gauge - T.shoe * 0.6, 0.5 * s, T.length * 0.9, 0.08 * s), 0, T.height * 0.7, 0), DARK, { dirt: 0.6, dirtY: T.height, dirtRange: 0.5 * s });
  P.add(g, M.paint, G.xf(G.roundBox(T.gauge + T.shoe * 0.4, 0.16 * s, 0.22 * s, 0.05 * s), 0, T.height * 0.82, -T.length * 0.22), DARK);
  // long engine hood ending in the radiator guard, cab and fuel tank behind, rear lights
  const H = spec.hood;
  engineHood(P, g, M, { ...H, z0: H.z0 + 0.25 * s }, livery, s, { frontTaper: true });
  const rg = [H.w + 0.12 * s, H.y1 - H.y0 + 0.1 * s];
  P.add(g, M.paint, G.xf(G.roundBox(rg[0], rg[1], 0.3 * s, 0.06 * s), 0, (H.y0 + H.y1) / 2, H.z0 + 0.12 * s), livery.paint);
  P.add(g, M.paint, G.xf(G.roundBox(rg[0] * 0.78, rg[1] * 0.7, 0.04, 0.02), 0, (H.y0 + H.y1) / 2 + 0.05 * s, H.z0 - 0.04 * s), 0x18191a);
  for (let i = 0; i < 7; i++) P.add(g, M.paint, G.xf(G.box(0.05 * s, rg[1] * 0.72, 0.06 * s), (i - 3) * rg[0] * 0.11, (H.y0 + H.y1) / 2 + 0.05 * s, H.z0 - 0.06 * s), livery.paint);
  // the cylinders' mounts on the radiator guard sides
  for (const sx of [-1, 1]) P.add(g, M.paint, G.xf(G.cylX(0.1 * s, 0.25 * s, 12), sx * (H.w / 2 + 0.18 * s), H.y1 - 0.25 * s, H.z0 + 0.15 * s), 0x3a3a3a);
  for (const sx of [-1, 1]) lamp(P, g, M, sx * (H.w / 2 - 0.1 * s), H.y1 + 0.08 * s, H.z0 + 0.1 * s, s);
  exhaustStack(P, g, M, spec.exhaust, H.y1, s);
  // fenders over the tracks and the rear fuel tank
  for (const sx of [-1, 1]) P.add(g, M.paint, G.xf(G.roundBox(T.shoe + 0.12 * s, 0.05 * s, T.length * 0.55, 0.02 * s), sx * T.gauge / 2, T.height + 0.06 * s, 0.55 * s), livery.paint, { dirt: 0.5, dirtY: T.height + 0.1, dirtRange: 0.2 });
  P.add(g, M.paint, G.xf(G.roundBox(T.gauge * 0.9, 0.8 * s, 0.5 * s, 0.1 * s), 0, T.height + 0.55 * s, spec.cab.z1 + 0.28 * s), livery.paint);
  for (const sx of [-1, 1]) lamp(P, g, M, sx * T.gauge * 0.35, T.height + 0.85 * s, spec.cab.z1 + 0.55 * s, s, true);
  P.add(g, M.paint, G.xf(G.roundBox(T.gauge - T.shoe * 0.6, spec.cab.y0 - T.height, spec.cab.z1 - spec.cab.z0 + 0.1, 0.05 * s), 0, (spec.cab.y0 + T.height) / 2, (spec.cab.z0 + spec.cab.z1) / 2), DARK);
  ladder(P, g, M, spec.cab.x0 - 0.3 * s, spec.cab.z0 + 0.4 * s, spec.cab.y0, Math.max(2, Math.round(spec.cab.y0 / 0.45)), 0.4, DARK);
  const cab = buildCabin(spec.cab, livery, M, s, { wheel: false, twoSticks: true, seatZ: 0.55 });
  g.add(cab.group);
  // ---- blade on the push arms
  const armG = new THREE.Group();
  const ax = I.arm[0], ay = I.arm[1], az = I.arm[2];
  armG.position.set(0, ay, az);
  g.add(armG);
  const bladeZ = I.bz - az; // from the trunnions to the blade face along -z
  const armLen = -bladeZ - 0.3 * s;
  for (const sx of [-1, 1]) {
    const prof = [[-0.15 * s, -0.12 * s], [-0.15 * s, 0.14 * s], [armLen * 0.6, 0.18 * s], [armLen, 0.1 * s + 0.1 * s], [armLen + 0.05 * s, -0.12 * s], [armLen * 0.6, -0.16 * s]];
    P.add(armG, M.paint, G.xf(G.extrudeSide(G.filletShape(prof, 0.06 * s), 0.16 * s, 0.03 * s), sx * ax, 0, 0), livery.paint, { dirt: 0.5, dirtY: 0, dirtRange: 0.4 * s });
    P.add(armG, M.paint, G.xf(G.cylX(0.12 * s, 0.24 * s, 12), sx * ax, 0, 0), 0x3a3a3a);
  }
  const blade = new THREE.Group();
  blade.position.set(0, -ay, -armLen - 0.3 * s);
  armG.add(blade);
  const bladeIn = new THREE.Group();
  blade.add(bladeIn);
  const mb = moldboardGeo(I.bw, I.bh, s, !!I.u, true);
  for (const gg of mb.geos) P.add(bladeIn, M.paint, gg, livery.paint, { dirt: 0.55, dirtY: I.bh * 0.35, dirtRange: I.bh * 0.5 });
  // cutting edge, end bits, back bracing and the trunnion brackets
  P.add(bladeIn, M.steel, G.xf(G.box(I.bw * 0.72, 0.05 * s, 0.24 * s), 0, 0.03 * s, -0.02 * s), EDGE);
  for (const sx of [-1, 1]) P.add(bladeIn, M.steel, G.xf(G.box(I.bw * 0.15, 0.05 * s, 0.24 * s), sx * I.bw * 0.43, 0.03 * s, -0.1 * s, 0, sx * 0.35, 0), EDGE);
  for (const y of [0.25, 0.65]) P.add(bladeIn, M.paint, G.xf(G.roundBox(I.bw * 0.7, 0.14 * s, 0.2 * s, 0.04 * s), 0, I.bh * y, mb.face[Math.round(y * 10)][0] * -1 + 0.2 * s), livery.paint);
  for (const sx of [-1, 1]) {
    P.add(bladeIn, M.paint, G.xf(G.extrudeSide(G.filletShape([[0.05, 0.05 * s], [-0.45 * s, 0.1 * s], [-0.45 * s, 0.35 * s], [0.0, I.bh * 0.9]], 0.05 * s), 0.08 * s, 0.01), sx * ax, 0, 0.1 * s), DARK);
    P.add(bladeIn, M.paint, G.xf(G.cylX(0.1 * s, 0.22 * s, 12), sx * I.bw * 0.22, I.bh * 0.88, 0.32 * s), 0x3a3a3a);
  }
  // ---- ripper at the back
  const rip = new THREE.Group();
  rip.position.set(0, T.height * 0.9, I.ripZ);
  g.add(rip);
  P.add(g, M.paint, G.xf(G.roundBox(T.gauge * 0.8, 0.5 * s, 0.3 * s, 0.06 * s), 0, T.height * 0.85, I.ripZ - 0.35 * s), DARK);
  const ripBeam = new THREE.Group();
  rip.add(ripBeam);
  const ripW = I.shanks > 1 ? T.gauge * 0.95 : 0.5 * s;
  P.add(ripBeam, M.paint, G.xf(G.roundBox(ripW, 0.3 * s, 0.32 * s, 0.05 * s), 0, 0.15 * s, 0.35 * s), livery.paint);
  const shankX = I.shanks > 1 ? [-0.4, 0, 0.4].map((f) => f * ripW) : [0];
  for (const x of shankX) {
    const sh = [[-0.1 * s, 0.35 * s], [0.12 * s, 0.35 * s], [0.14 * s, -I.ripDepth * 0.6], [0.05 * s, -I.ripDepth - 0.2 * s], [-0.12 * s, -I.ripDepth - 0.12 * s], [-0.1 * s, -I.ripDepth * 0.5]];
    P.add(ripBeam, M.paint, G.xf(G.extrudeSide(G.filletShape(sh, 0.04 * s), 0.09 * s, 0.01), x, 0, 0.35 * s), DARK);
    P.add(ripBeam, M.steel, G.xf(G.loft([{ z: 0, w: 0.1 * s, h: 0.12 * s }, { z: 0.25 * s, w: 0.07 * s, h: 0.05 * s }]), x, -I.ripDepth - 0.18 * s, 0.32 * s, -0.5, 0, 0), EDGE);
  }
  const liftRams = [-1, 1].map(() => new Ram(g, 0.08 * s, 0.9 * s, 0.9 * s, livery.paint, M));
  const ripRam = new Ram(g, 0.08 * s, 0.6 * s, 0.6 * s, livery.paint, M);
  const tiltRam = new Ram(g, 0.06 * s, 0.6 * s, 0.6 * s, livery.paint, M);
  P.finish();
  const A = V(), B = V();
  const edgePts = [-0.48, -0.32, -0.16, 0, 0.16, 0.32, 0.48].map((f) => V(f * I.bw, 0.01, 0.02 * s));
  const impl = {
    kind: 'blade', toolG: blade, toolIn: bladeIn, armG, rip: ripBeam,
    toolInfo: { cut: edgePts, heel: [], lip: V(0, 0.02, 0) },
    pose(q) {
      // the push arms rotate about the trunnions to put the edge at q.blade (m above the track bottom)
      const sinA = Math.max(-0.8, Math.min(0.8, (q.blade) / armLen));
      const a = Math.asin(sinA);
      armG.rotation.x = a;
      blade.rotation.x = -a * 0.85;
      bladeIn.rotation.z = q.btilt / I.bw * 1.8;
      ripBeam.position.y = -q.ripper * I.ripDepth;
      ripBeam.rotation.x = q.ripper * 0.15;
      for (let i = 0; i < 2; i++) {
        const sx = i ? 1 : -1;
        A.set(sx * (H.w / 2 + 0.18 * s), H.y1 - 0.25 * s, H.z0 + 0.15 * s);
        blade.updateMatrix(); armG.updateMatrix(); bladeIn.updateMatrix();
        _a.set(sx * I.bw * 0.22, I.bh * 0.88, 0.32 * s).applyMatrix4(bladeIn.matrix).applyMatrix4(blade.matrix).applyMatrix4(armG.matrix);
        liftRams[i].set(A, B.copy(_a));
      }
      A.set(0, T.height * 0.9 + 0.5 * s, I.ripZ - 0.3 * s);
      B.set(0, T.height * 0.9 + 0.3 * s - q.ripper * I.ripDepth, I.ripZ + 0.35 * s);
      ripRam.set(A, B);
      _a.set(ax, 0.1 * s, -armLen * 0.55).applyMatrix4(armG.matrix);
      _b.set(I.bw * 0.3, I.bh * 0.7, 0.3 * s).applyMatrix4(bladeIn.matrix).applyMatrix4(blade.matrix).applyMatrix4(armG.matrix);
      tiltRam.set(_a, _b);
    },
    tip(out) { return bladeIn.localToWorld(out.set(0, 0.02, 0)); },
    pivot: blade,
    ripTips: shankX.map((x) => V(x, -I.ripDepth - 0.18 * s, 0.4 * s)),
  };
  return { ...F, wheels: [], track, cab, boomLight: { group: g, lightPos: V(0, H.y1 + 0.3 * s, H.z0) }, impl };
}

// ------------------------------------------------------------------------------------- dump bodies
function dumpBody(P, g, M, I, livery, s, variant) {
  // side profile of the body (u forward, v up), floor rising into a tail chute at the back
  const L = I.z1 - I.z0, f = I.floor, sd = I.side, hd = I.head, w = I.w;
  const t = 0.04 * Math.max(0.6, s);
  const tail = variant === 'site' ? 0 : 0.25 * s;
  const sideProf = [[-I.z0, f], [-I.z0, f + hd], [-(I.z0 + L * 0.12), f + sd + (hd - sd) * 0.5], [-(I.z1 - 0.1), f + sd * 0.92], [-I.z1, f + tail + 0.1 * s], [-I.z1, f + tail], [-(I.z1 - L * 0.25), f]];
  if (variant === 'site') {
    // front-tipping skip: low lip at the front (z0), high back
    sideProf.length = 0;
    sideProf.push([-I.z0, f + 0.05], [-I.z0 - 0.05, f + sd * 0.55], [-(I.z0 + L * 0.35), f + sd], [-I.z1, f + hd], [-I.z1, f], [-(I.z0 + L * 0.2), f - 0.15]);
  }
  // a hauler's sides lean out from the floor, the way the real bodies flare (the load slides out
  // clean and the body takes a bucket's width more at the top); the site skip's are straight
  const flare = variant === 'site' ? 0 : 0.14, fs = Math.sin(flare), fc = Math.cos(flare);
  const out = (h) => h * fs; // how far a side has leant out at height h above the floor
  for (const sx of [-1, 1]) {
    const sg = G.extrudeSide(G.filletShape(sideProf, 0.08 * s), t * 1.5, 0.008);
    sg.translate(0, -f, 0);
    P.add(g, M.paint, G.xf(sg, sx * (w / 2 - t), f, 0, 0, 0, -sx * flare), livery.paint, { dirt: 0.35, dirtY: f + sd * 0.3, dirtRange: sd * 0.5 });
  }
  // floor and headboard plates
  P.add(g, M.paint, G.xf(G.box(w - t * 2, t * 1.5, L * 0.78), 0, f, I.z0 + L * 0.39), livery.paint);
  P.add(g, M.paint, G.xf(G.box(w - t * 2, t * 1.5, L * 0.27), 0, f + tail * 0.5, I.z1 - L * 0.13, variant === 'site' ? 0 : -Math.atan2(tail, L * 0.25), 0, 0), livery.paint);
  if (variant !== 'site') {
    // the headboard spans the flare: a plate narrow at the floor and wide at the top
    const hw0 = w / 2 - t, hw1 = hw0 + out(hd) / fc;
    const hb = G.extrudeFront(G.shape([[-hw0, 0], [hw0, 0], [hw1, hd], [-hw1, hd]]), t * 1.5, 0.006);
    P.add(g, M.paint, G.xf(hb, 0, f, I.z0), livery.paint);
  } else {
    P.add(g, M.paint, G.xf(G.box(w - t * 2, hd, t * 1.5), 0, f + hd / 2, I.z1), livery.paint);
    P.add(g, M.paint, G.xf(G.box(w - t * 2, sd * 0.6, t * 1.5), 0, f + sd * 0.25, I.z0 + 0.25, -0.75, 0, 0), livery.paint);
  }
  // stiffening ribs down the outside, top rails
  const nr = Math.max(3, Math.round(L / (0.9 * Math.max(0.7, s))));
  for (const sx of [-1, 1]) {
    for (let i = 1; i < nr; i++) P.add(g, M.paint, G.xf(G.box(0.05 * s + 0.02, sd * 0.9, 0.09 * s + 0.03), sx * (w / 2 + 0.01 + out(sd * 0.45)), f + sd * 0.45 * fc, I.z0 + (i * L) / nr, 0, 0, -sx * flare), livery.paint);
    P.add(g, M.paint, G.xf(G.roundBox(0.1 * s + 0.04, 0.1 * s + 0.04, L * 0.92, 0.03), sx * (w / 2 - 0.02 + out(sd * 0.94)), f + sd * 0.94 * fc, I.z0 + L * 0.48), livery.paint);
  }
  // under-body longitudinals and the hinge brackets
  for (const sx of [-1, 1]) {
    P.add(g, M.paint, G.xf(G.box(0.14 * s + 0.04, 0.22 * s, L * 0.9), sx * w * 0.22, f - 0.12 * s, I.z0 + L * 0.48), DARK);
    P.add(g, M.paint, G.xf(G.cylX(0.1 * s + 0.03, 0.2 * s + 0.08, 12), sx * w * 0.22, I.hinge[0], I.hinge[1]), 0x3a3a3a);
  }
  if (I.canopy) {
    // the haul truck's canopy reaches forward over the cab and deck
    const cl = typeof I.canopy === 'number' ? I.canopy : 2.0;
    P.add(g, M.paint, G.xf(G.roundBox(w + 2 * out(hd), 0.12 * s, cl, 0.05), 0, f + hd + 0.05, I.z0 - cl / 2 + 0.1), livery.paint);
    for (let i = 0; i < 4; i++) P.add(g, M.paint, G.xf(G.box(0.08 * s, 0.4 * s, cl), -w * 0.36 + (i * w * 0.72) / 3, f + hd - 0.15 * s, I.z0 - cl / 2 + 0.1), livery.paint);
    // gussets down the headboard carry the canopy
    for (const sx of [-1, 1]) P.add(g, M.paint, G.xf(G.box(0.1 * s, hd * 0.6, cl * 0.5), sx * w * 0.3, f + hd * 0.7, I.z0 - cl * 0.25, 0.5, 0, 0), livery.paint);
  }
}

function buildDump(spec, livery, lo, M) {
  const s = spec.s, I = spec.impl, F = frames(spec), P = new Parts(), v = spec.variant;
  const wheels = buildWheels(spec, F, M, livery, v === 'site' ? 'otr' : v === 'rigid' ? 'otr' : 'otr');
  const fr = spec.frame, root = F.root;
  const carrier = v === 'site' ? F.front : v === 'adt' ? F.rear : root; // the half the body sits on
  const cabHalf = v === 'adt' ? F.front : F.rear;
  if (v === 'adt') {
    // front tractor: frame, engine hood with a big grille, bumper, fenders; rear frame with bogies
    P.add(root, M.paint, G.xf(G.roundBox(fr.w, fr.y1 - fr.y0, spec.artic.z - fr.front, 0.06 * s), 0, (fr.y0 + fr.y1) / 2, (spec.artic.z + fr.front) / 2), DARK);
    engineHood(P, root, M, { ...spec.hood, z0: spec.hood.z1, z1: spec.hood.z0 }, livery, s, { noRail: true });
    P.add(root, M.paint, G.xf(G.roundBox(spec.hood.w + 0.3, 0.35 * s, 0.3 * s, 0.08 * s), 0, 1.0 * s, spec.hood.z0 - 0.1), DARK);
    for (const sx of [-1, 1]) lamp(P, root, M, sx * (spec.hood.w / 2 - 0.15), spec.hood.y0 + 0.35, spec.hood.z0 - 0.04, s);
    for (const w of spec.wheels) fender(P, w.part === 'front' ? root : F.rear, M, w.x, w.R, w.z, w.R, w.W * 1.08, livery.paint, 0.25, Math.PI - 0.25);
    for (const sx of [-1, 1]) {
      P.add(F.rear, M.paint, G.xf(G.roundBox(0.3 * s, 0.42 * s, 2.3, 0.08 * s), sx * 1.3, 0.95, 2.36), DARK);
      P.add(F.rear, M.paint, G.xf(G.roundBox(0.22 * s, 0.45 * s, 5.4, 0.08 * s), sx * 0.55, 1.35, 2.0), DARK);
    }
    articJoint(P, F, M, spec, s, 0.95, 1.45);
    ladder(P, root, M, spec.cab.x0 - 0.18, spec.cab.z0 + 0.5, spec.cab.y0, 4, 0.4, DARK);
  } else if (v === 'rigid') {
    // haul truck: main rails, upper deck with rails, the radiator grille, the stairway, axles
    for (const sx of [-1, 1]) P.add(root, M.paint, G.xf(G.roundBox(0.5, fr.y1 - fr.y0, 11.5, 0.1), sx * fr.w / 2, (fr.y0 + fr.y1) / 2, 0.3), DARK);
    engineHood(P, root, M, { ...spec.hood, z0: spec.hood.z1, z1: spec.hood.z0 }, livery, s, { noRail: true });
    P.add(root, M.paint, G.xf(G.roundBox(7.2, 0.25, 3.0, 0.06), 0, 4.4, -4.55), livery.paint);
    // deck railings: straight rails on posts across the front (open at the head of the stair) and
    // down both sides of the deck
    const yD = 4.52, xL = -3.5, xR = 3.5, zF = -5.98, zB = -3.2, yel = 0xf0c000;
    for (const y of [yD + 1.0, yD + 0.52]) {
      rail(P, root, M, [[xL, y, zF], [-0.45, y, zF]], 0.045, yel);
      rail(P, root, M, [[0.6, y, zF], [xR, y, zF]], 0.045, yel);
      rail(P, root, M, [[xR, y, zF], [xR, y, zB]], 0.045, yel);
      rail(P, root, M, [[xL, y, zF], [xL, y, -5.1]], 0.045, yel);
    }
    for (const [x, z] of [[xL, zF], [-1.9, zF], [-0.45, zF], [0.6, zF], [2.05, zF], [xR, zF], [xR, -4.6], [xR, zB], [xL, -5.1]]) rail(P, root, M, [[x, yD, z], [x, yD + 1.0, z]], 0.04, yel);
    // the stair across the front of the grille, with a handrail each side
    for (let i = 0; i < 9; i++) P.add(root, M.tread, G.xf(G.box(0.95, 0.05, 0.32), 2.3 - i * 0.28, 0.6 + i * 0.42, -6.15 + i * 0.05), 0xb0b0ac);
    for (const dz of [-0.2, 0.22]) rail(P, root, M, [[2.8, 1.5, -6.25 + dz], [0.4, 5.1, -6.0 + dz]], 0.04, yel);
    for (const dz of [-0.2, 0.22]) P.add(root, M.paint, G.cylBetween(V(2.75, 0.45, -6.25 + dz), V(0.1, 4.45, -5.95 + dz), 0.05, 6), DARK);
    // radiator: a big framed grille of vertical bars filling the front of the hood
    const gy0 = 2.15, gy1 = 4.2, gw = 2.3, gz = -5.74;
    P.add(root, M.paint, G.xf(G.roundBox(gw + 0.2, gy1 - gy0 + 0.2, 0.08, 0.05), 0, (gy0 + gy1) / 2, gz), 0x8d8c88);
    P.add(root, M.paint, G.xf(G.box(gw, gy1 - gy0, 0.06), 0, (gy0 + gy1) / 2, gz - 0.02), 0x111213);
    for (let i = 0; i < 15; i++) P.add(root, M.paint, G.xf(G.box(0.05, gy1 - gy0, 0.08), -gw / 2 + ((i + 0.5) * gw) / 15, (gy0 + gy1) / 2, gz - 0.05), 0x2c2d2e);
    P.add(root, M.paint, G.xf(G.box(gw, 0.06, 0.1), 0, (gy0 + gy1) / 2, gz - 0.07), 0x2c2d2e);
    // twin air cleaners standing on the right of the deck
    for (const x of [1.75, 2.85]) {
      P.add(root, M.paint, G.xf(G.cyl(0.36, 0.95, 16), x, yD + 0.5, -5.35), 0x2a2b2c);
      P.add(root, M.paint, G.xf(G.cyl(0.38, 0.08, 16), x, yD + 0.99, -5.35), 0x3a3b3c);
      P.add(root, M.paint, G.xf(G.cylZ(0.16, 0.5, 10), x, yD + 0.35, -4.95), 0x2a2b2c);
    }
    P.add(root, M.paint, G.xf(G.roundBox(6.4, 1.0, 0.7, 0.1), 0, 1.4, -5.9), DARK);
    for (const sx of [-1, 1]) for (const k of [0, 1]) lamp(P, root, M, sx * (1.6 + k * 0.4), 4.25, -6.02, 2);
    P.add(root, M.paint, G.xf(G.cylX(0.55, 4.6, 16), 0, 1.8, 2.95), 0x2e2e2e);
    P.add(root, M.paint, G.xf(G.sphere(1.0, 14, 10), 0, 1.8, 2.95, 0, 0, 0, 1.1, 0.9, 1.1), 0x2e2e2e);
    for (const w of spec.wheels) if (w.z < 0) fender(P, root, M, w.x, w.R, w.z, w.R, w.W * 1.1, livery.paint, 0.5, Math.PI - 0.3);
  } else {
    // site dumper: rear frame with the engine, front frame carrying the skip
    P.add(F.rear, M.paint, G.xf(G.roundBox(fr.w, fr.y1 - fr.y0, spec.hood.z1 - spec.artic.z, 0.05), 0, (fr.y0 + fr.y1) / 2, (spec.hood.z1 + spec.artic.z) / 2), DARK);
    P.add(F.front, M.paint, G.xf(G.roundBox(fr.w, fr.y1 - fr.y0, spec.artic.z - fr.front, 0.05), 0, (fr.y0 + fr.y1) / 2, (spec.artic.z + fr.front) / 2), DARK);
    engineHood(P, F.rear, M, spec.hood, livery, s, { noRail: true });
    for (const w of spec.wheels) fender(P, w.part === 'front' ? F.front : F.rear, M, w.x, w.R, w.z, w.R, w.W * 1.08, livery.paint, 0.3, Math.PI - 0.3);
    articJoint(P, F, M, spec, s, 0.45, 0.8);
    // fold-down roll bar
    const c = spec.cab;
    rail(P, F.rear, M, [[c.x0, spec.hood.y1, c.z1 - 0.1], [c.x0, c.y1, c.z1 - 0.15], [c.x1, c.y1, c.z1 - 0.15], [c.x1, spec.hood.y1, c.z1 - 0.1]], 0.04, 0xf0c000);
    lamp(P, F.rear, M, 0, c.y1 + 0.06, c.z1 - 0.15, s);
  }
  if (spec.exhaust) exhaustStack(P, cabHalf, M, spec.exhaust, (spec.hood || { y1: 1 }).y1, s);
  const cab = buildCabin(v === 'site' ? { ...spec.cab } : spec.cab, livery, M, s, { wheel: true, seatZ: v === 'site' ? 0.45 : 0.55, ropsCol: 0xf0c000 });
  cabHalf.add(cab.group);
  // ---- the tipping body on its rear hinge (the site dumper's skip on its front one)
  const body = new THREE.Group();
  body.position.set(0, I.hinge[0], I.hinge[1]);
  carrier.add(body);
  const bodyIn = new THREE.Group();
  bodyIn.position.set(0, -I.hinge[0], -I.hinge[1]);
  body.add(bodyIn);
  dumpBody(P, bodyIn, M, I, livery, s, v);
  const nH = v === 'rigid' ? 2 : v === 'adt' ? 2 : 1;
  // the hoists run from low on the front of the frame back to the body's underside, so one stage
  // spans the gap with the body down and still reaches at full tip
  const Lz = I.z1 - I.z0, hX = nH > 1 ? I.w * (v === 'adt' ? 0.12 : 0.2) : 0;
  const aY = v === 'site' ? (fr.y0 + fr.y1) / 2 : fr.y0 + 0.1 * s, aZ = I.dir > 0 ? I.z0 + Lz * (v === 'adt' ? 0.05 : 0.02) : I.z1 - 0.1;
  const bY = I.floor - 0.24 * s, bZ = I.dir > 0 ? I.z0 + Lz * (v === 'adt' ? 0.55 : 0.45) : I.z1 - 0.3;
  const ta = I.tipMax * I.dir, hy = bY - I.hinge[0], hz = bZ - I.hinge[1];
  const close = Math.hypot(bY - aY, bZ - aZ);
  const ext = Math.hypot(I.hinge[0] + hy * Math.cos(ta) - hz * Math.sin(ta) - aY, I.hinge[1] + hy * Math.sin(ta) + hz * Math.cos(ta) - aZ);
  const rH = 0.1 * s + 0.04, Lh = Math.max(0.2, Math.min(close * 0.95 - rH, ext * 0.54));
  const hoist = [];
  for (let i = 0; i < nH; i++) hoist.push(new Ram(carrier, rH, Lh, Lh, livery.paint, M, true));
  P.finish();
  const heap = new HeapMesh({ body: { w: I.w, z0: I.z0, z1: I.z1, floor: I.floor + 0.04 * s, side: I.side * 0.92, head: v === 'site' ? I.side : I.head } }, truckMaterials().soil);
  bodyIn.add(heap.mesh);
  const A = V(), B = V();
  const impl = {
    kind: 'body', toolG: body, toolIn: bodyIn, heap, carrier,
    toolInfo: { cut: [], heel: [], lip: V(0, I.floor, I.dir > 0 ? I.z1 : I.z0) },
    pose(q) {
      body.rotation.x = q.tip * I.dir;
      body.updateMatrix(); bodyIn.updateMatrix();
      for (let i = 0; i < nH; i++) {
        const x = (i ? 1 : -1) * hX;
        A.set(x, aY, aZ);
        _a.set(x, bY, bZ).applyMatrix4(bodyIn.matrix).applyMatrix4(body.matrix);
        hoist[i].set(A, B.copy(_a));
      }
    },
    // the camera keeps looking ahead of a hauler
    tip(out) { return cab.group.localToWorld(out.set((spec.cab.x0 + spec.cab.x1) / 2, 0, spec.cab.z0 - 12 * s)).setY(out.y - spec.cab.y0 * 0.7); },
    pivot: cab.group,
  };
  return { ...F, wheels, track: null, cab, boomLight: { group: cabHalf, lightPos: V(0, spec.cab.y1, spec.cab.z0) }, impl };
}

// ------------------------------------------------------------------------------------- roller & grader
function buildRoller(spec, livery, lo, M) {
  const s = spec.s, F = frames(spec), P = new Parts();
  const wheels = buildWheels(spec, F, M, livery, 'otr');
  const fr = spec.frame, drum = spec.wheels.find((w) => w.drum);
  // front yoke round the drum
  for (const sx of [-1, 1]) {
    const x = sx * (drum.W / 2 + 0.1);
    P.add(F.front, M.paint, G.xf(G.extrudeSide(G.filletShape([[-(spec.artic.z), 0.8], [-(spec.artic.z), 1.45], [-(drum.z + 0.4), 1.55], [-(drum.z - 0.55), 1.2], [-(drum.z - 0.5), 0.45], [-(drum.z + 0.5), 0.45]], 0.12), 0.12, 0.03), x, 0, 0), livery.paint, { dirt: 0.4, dirtY: 0.9, dirtRange: 0.6 });
    P.add(F.front, M.paint, G.xf(G.latheX([[0.001, -0.1], [0.3, -0.1], [0.32, 0.1], [0.001, 0.12]], 16), x - sx * 0.12, drum.R, drum.z), 0x333333);
  }
  P.add(F.front, M.paint, G.xf(G.roundBox(drum.W + 0.3, 0.2, 0.4, 0.06), 0, 1.45, spec.artic.z - 0.2), livery.paint);
  P.add(F.front, M.paint, G.xf(G.roundBox(drum.W + 0.3, 0.15, 0.25, 0.05), 0, 1.2, drum.z - 0.65), livery.paint);
  for (const sx of [-1, 1]) lamp(P, F.front, M, sx * (drum.W / 2 - 0.1), 1.35, drum.z - 0.78, s);
  // scraper bars and the rear frame with engine and ROPS cab
  P.add(F.front, M.steel, G.xf(G.box(drum.W, 0.03, 0.1), 0, drum.R * 0.45, drum.z - drum.R - 0.02), EDGE);
  P.add(F.rear, M.paint, G.xf(G.roundBox(fr.w * 1.8, fr.y1 - fr.y0, spec.hood.z1 - spec.artic.z, 0.06), 0, (fr.y0 + fr.y1) / 2, (spec.hood.z1 + spec.artic.z) / 2), DARK);
  engineHood(P, F.rear, M, spec.hood, livery, s);
  exhaustStack(P, F.rear, M, spec.exhaust, spec.hood.y1, s);
  for (const w of spec.wheels) if (!w.drum) fender(P, F.rear, M, w.x, w.R, w.z, w.R, w.W * 1.08, livery.paint, 0.3, Math.PI - 0.2);
  articJoint(P, F, M, spec, s, 0.8, 1.3);
  ladder(P, F.rear, M, spec.cab.x0 - 0.15, spec.cab.z0 + 0.3, spec.cab.y0, 3, 0.36, DARK);
  const cab = buildCabin(spec.cab, livery, M, s, { wheel: true, seatZ: 0.5 });
  F.rear.add(cab.group);
  P.finish();
  const impl = {
    kind: 'drum', toolG: wheels.find((w) => w.w.drum).node, toolInfo: { cut: [], heel: [], lip: V() },
    pose() {},
    tip(out) { return this.toolG.localToWorld(out.set(0, -drum.R, -drum.R * 0.6)); },
    pivot: wheels.find((w) => w.w.drum).node,
  };
  return { ...F, wheels, track: null, cab, boomLight: { group: F.front, lightPos: V(0, 1.4, drum.z - 0.7) }, impl };
}

function buildGrader(spec, livery, lo, M) {
  const s = spec.s, I = spec.impl, F = frames(spec), P = new Parts();
  const wheels = buildWheels(spec, F, M, livery, 'otr');
  const fz = spec.wheels[0].z, hz = spec.artic.z;
  // the front frame: a box beam from the hinge out over the blade, arching over the front axle
  const beam = [[-hz, 1.35], [-hz, 1.95], [-(fz + 0.3), 1.95], [-(fz - 0.25), 1.6], [-(fz - 0.25), 1.05], [-(fz + 0.4), 1.15], [-(fz + 1.4), 1.6], [-(hz - 0.6), 1.35]];
  P.add(F.front, M.paint, G.xf(G.extrudeSide(G.filletShape(beam, 0.15), 0.46, 0.04), 0, 0, 0), livery.paint, { dirt: 0.3, dirtY: 1.3, dirtRange: 0.5 });
  P.add(F.front, M.paint, G.xf(G.cylX(0.12, 2.0, 14), 0, spec.wheels[0].R, fz), 0x2e2e2e);
  P.add(F.front, M.paint, G.xf(G.roundBox(0.9, 0.3, 0.3, 0.06), 0, 1.25, fz - 0.2), DARK);
  for (const sx of [-1, 1]) lamp(P, F.front, M, sx * 0.3, 1.65, fz - 0.36, s);
  // the saddle and lift cylinder mounts over the blade
  P.add(F.front, M.paint, G.xf(G.roundBox(1.0, 0.25, 0.4, 0.06), 0, 2.0, I.bz - 0.3), DARK);
  // rear: tandem drive housings, engine hood, the cab just behind the hinge
  for (const sx of [-1, 1]) P.add(F.rear, M.paint, G.xf(G.roundBox(0.3, 0.55, 2.0, 0.1), sx * 0.75, spec.wheels[2].R, (spec.wheels[2].z + spec.wheels[4].z) / 2), DARK);
  P.add(F.rear, M.paint, G.xf(G.roundBox(1.2, 0.6, spec.hood.z1 - hz, 0.08), 0, 1.15, (spec.hood.z1 + hz) / 2), DARK);
  engineHood(P, F.rear, M, spec.hood, livery, s);
  exhaustStack(P, F.rear, M, spec.exhaust, spec.hood.y1, s);
  for (const w of spec.wheels) if (w.part === 'rear') fender(P, F.rear, M, w.x, w.R, w.z, w.R, w.W * 1.1, livery.paint, 0.4, Math.PI - 0.4);
  articJoint(P, F, M, spec, s, 1.2, 1.7);
  ladder(P, F.rear, M, spec.cab.x0 - 0.12, spec.cab.z0 + 0.4, spec.cab.y0, 3, 0.34, DARK);
  const cab = buildCabin(spec.cab, livery, M, s, { wheel: true, seatZ: 0.55, rakeF: 0.2 });
  F.rear.add(cab.group);
  // ---- drawbar, circle and moldboard
  const draw = new THREE.Group();
  draw.position.set(0, 1.2, fz + 0.4);
  F.front.add(draw);
  const dl = I.bz - (fz + 0.4);
  P.add(draw, M.paint, G.xf(G.extrudeUp([[-0.15, 0], [0.15, 0], [0.75, dl], [-0.75, dl]], 0.18, 0.03, -0.09), 0, 0, 0), DARK);
  const circle = new THREE.Group();
  circle.position.set(0, -0.15, dl);
  draw.add(circle);
  P.add(circle, M.paint, G.xf(G.torus(0.8, 0.07, 6, 30), 0, 0, 0, Math.PI / 2, 0, 0), 0x2e2e2e);
  const mold = new THREE.Group();
  mold.position.set(0, -0.55, -0.1);
  circle.add(mold);
  const mb = moldboardGeo(I.bw, I.bh, 0.8, false, false);
  for (const gg of mb.geos) P.add(mold, M.paint, gg, livery.paint, { dirt: 0.6, dirtY: I.bh * 0.4, dirtRange: I.bh * 0.6 });
  P.add(mold, M.steel, G.xf(G.box(I.bw, 0.04, 0.15), 0, 0.02, -0.02), EDGE);
  for (const sx of [-1, 1]) P.add(mold, M.paint, G.xf(G.box(0.08, 0.45, 0.25), sx * 0.75, 0.45, 0.2), DARK);
  const lifts = [-1, 1].map(() => new Ram(F.front, 0.07, 0.6, 0.6, livery.paint, M));
  P.finish();
  const A = V(), B = V();
  const impl = {
    kind: 'moldboard', toolG: mold, toolIn: mold, draw, circle,
    toolInfo: { cut: [-0.48, -0.32, -0.16, 0, 0.16, 0.32, 0.48].map((f) => V(f * I.bw, 0.01, 0)), heel: [], lip: V(0, 0.02, 0) },
    pose(q) {
      draw.position.y = 1.2 + q.blade;
      draw.rotation.x = -q.blade * 0.08;
      circle.rotation.y = q.brot;
      mold.position.x = q.bshift;
      for (let i = 0; i < 2; i++) {
        const sx = i ? 1 : -1;
        A.set(sx * 0.4, 2.05, I.bz - 0.3);
        draw.updateMatrix(); circle.updateMatrix();
        _a.set(sx * 0.78, 0.1, 0).applyMatrix4(circle.matrix).applyMatrix4(draw.matrix);
        lifts[i].set(A, B.copy(_a));
      }
    },
    tip(out) { return mold.localToWorld(out.set(0, 0.02, 0)); },
    pivot: circle,
  };
  return { ...F, wheels, track: null, cab, boomLight: { group: F.front, lightPos: V(0, 2.1, I.bz) }, impl };
}

// ------------------------------------------------------------------------------------- cranes
// lattice of round tubes between node points, merged: masts and jibs
function lattice(P, g, M, members, r, col) {
  for (const [a, b, rr] of members) P.add(g, M.paint, G.cylBetween(a, b, rr || r, 6), col, { noise: 0.03 });
}

function hookBlock(M, s, sheaves, col) {
  const g = new THREE.Group();
  const b = new G.PartBuilder();
  const w = 0.32 * s + 0.12 * sheaves, h = 0.55 * s + 0.2;
  b.add(G.xf(G.roundBox(w, h, 0.32 * s + 0.1, 0.06), 0, 0, 0), col);
  for (const sx of [-1, 1]) b.add(G.xf(G.box(0.02, h * 0.95, 0.36 * s + 0.12), sx * (w / 2 + 0.01), 0, 0), 0x222222);
  b.add(G.xf(cylY(0.07 * s + 0.03, 0.25 * s, 10), 0, -h / 2 - 0.12 * s, 0), 0x2a2a2a);
  // the hook: a fat curve with a safety latch
  const hk = [];
  for (let i = 0; i <= 14; i++) { const a = -0.3 + (i / 14) * 3.6; hk.push(V(Math.sin(a) * 0.16 * s, -h / 2 - 0.45 * s + Math.cos(a) * 0.16 * s - 0.05, 0)); }
  hk.unshift(V(0, -h / 2 - 0.22 * s, 0));
  b.add(G.tube(hk, 0.045 * s + 0.01, 24, 8), 0x2b2b2b);
  b.add(G.xf(G.box(0.012, 0.2 * s, 0.03), 0.1 * s, -h / 2 - 0.33 * s, 0, 0, 0, 0.5), 0xd8c020);
  // warning stripes
  for (let i = 0; i < 3; i++) b.add(G.xf(G.box(w * 1.01, h * 0.08, 0.33 * s + 0.11), 0, -h * 0.3 + i * h * 0.25, 0), i % 2 ? 0x111111 : 0xf0c000);
  g.add(mesh(b.build(), M.paint));
  return { group: g, h, hookY: -h / 2 - 0.62 * s };
}

function ropeLines(parent, n, M) {
  const geo = cylY(0.014, 1, 5);
  geo.translate(0, -0.5, 0);
  const mat = new THREE.MeshLambertMaterial({ color: 0x2c2c2c });
  const lines = [];
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    parent.add(m);
    lines.push(m);
  }
  void M;
  return lines;
}

function buildCrane(spec, livery, lo, M) {
  const s = spec.s, I = spec.impl, F = frames(spec), P = new Parts(), g = F.root;
  const wheels = buildWheels(spec, F, M, livery, 'road');
  const fr = spec.frame;
  // carrier: chassis sides with lockers between the axles, deck, front cab, engine at the back
  P.add(g, M.paint, G.xf(G.roundBox(fr.w, fr.y1 - fr.y0, 10.6, 0.08), 0, (fr.y0 + fr.y1) / 2, -1.1), livery.paint, { dirt: 0.4, dirtY: fr.y0 + 0.3, dirtRange: 0.5 });
  P.add(g, M.paint, G.xf(G.box(fr.w * 0.98, 0.04, 10.4), 0, fr.y1 + 0.02, -1.1), 0x2e2e2e);
  for (const w of spec.wheels) P.add(g, M.paint, G.xf(G.cylX(0.1, 1.8, 10), 0, w.R, w.z), 0x2e2e2e);
  for (const w of spec.wheels) fender(P, g, M, w.x, w.R, w.z, w.R, w.W * 1.1, livery.paint, 0.25, Math.PI - 0.25);
  for (const sx of [-1, 1]) for (const z of [-0.6, 0.0]) P.add(g, M.paint, G.xf(G.box(0.02, 0.45, 0.9), sx * (fr.w / 2 + 0.01), 1.05, z * 2), 0x232323);
  engineHood(P, g, M, spec.hood, livery, s, { noRail: true });
  exhaustStack(P, g, M, spec.exhaust, spec.hood.y1, s);
  P.add(g, M.paint, G.xf(G.roundBox(2.6, 0.45, 0.3, 0.08), 0, 0.95, -6.55), DARK);
  for (const sx of [-1, 1]) lamp(P, g, M, sx * 1.0, 1.05, -6.72, s);
  for (const sx of [-1, 1]) lamp(P, g, M, sx * 1.1, 1.1, 4.38, s, true);
  // the boom rest at the front
  P.add(g, M.paint, G.xf(G.roundBox(0.6, 1.2, 0.2, 0.04), 0, 2.2, -4.3), DARK);
  const cab = buildCabin(spec.cab, livery, M, s, { wheel: true, seatZ: 0.55 });
  g.add(cab.group);
  // outriggers: beams slide out sideways, jacks push down onto pads
  const outs = [];
  for (const z of I.outZ) for (const sx of [-1, 1]) {
    P.add(g, M.paint, G.xf(G.roundBox(fr.w, 0.38, 0.42, 0.04), 0, 0.95, z), DARK);
    const beam = new THREE.Group();
    beam.position.set(0, 0.95, z);
    g.add(beam);
    const bm = new G.PartBuilder();
    bm.add(G.xf(G.roundBox(2.2, 0.3, 0.34, 0.04), sx * 0.55, 0, 0), livery.paint);
    bm.add(G.xf(G.roundBox(0.34, 0.5, 0.4, 0.05), sx * 1.6, 0.05, 0), livery.paint);
    // the jack's barrel stands through the beam's end; its rod and foot slide down out of it
    bm.add(G.xf(G.cyl(0.17, 1.02, 16), sx * 1.6, 0.11, 0), livery.paint);
    bm.add(G.xf(G.cyl(0.2, 0.08, 16), sx * 1.6, 0.64, 0), DARK);
    bm.add(G.xf(G.cyl(0.19, 0.05, 16), sx * 1.6, -0.39, 0), DARK);
    beam.add(mesh(bm.build(), M.paint));
    const jack = new THREE.Group();
    jack.position.set(sx * 1.6, -0.15, 0);
    beam.add(jack);
    const jb = new G.PartBuilder();
    jb.add(G.xf(G.cyl(0.1, 1.05, 12), 0, -0.255, 0), 0xa3a8ad);
    jb.add(G.xf(G.cyl(0.32, 0.08, 18), 0, -0.78, 0), 0x2a2a2a);
    jb.add(G.xf(G.cyl(0.14, 0.1, 12), 0, -0.7, 0), 0x2a2a2a);
    jack.add(mesh(jb.build(), M.pin));
    outs.push({ beam, jack, sx, z });
  }
  // ---- superstructure
  const sup = new THREE.Group();
  sup.position.set(0, I.deckY, I.slewZ);
  g.add(sup);
  P.add(sup, M.paint, G.lathe([[1.0, 0], [1.05, 0.05], [1.05, 0.2], [0.95, 0.25]], 32), 0x2e2e2e);
  P.add(sup, M.paint, G.xf(G.roundBox(2.4, 0.55, 3.6, 0.08), 0, 0.5, 0.9), livery.paint);
  // counterweight: cast slabs stacked on the tail, the top one smaller, with lifting lugs
  for (let i = 0; i < 4; i++) {
    const top = i === 3;
    P.add(sup, M.paint, G.xf(G.roundBox(top ? 2.05 : 2.45, 0.25, top ? 1.05 : 1.3, 0.05, 2), 0, 0.585 + i * 0.27, 2.75 + (top ? 0.08 : 0)), i % 2 ? 0x5d6062 : 0x575a5c);
  }
  for (const sx of [-1, 1]) {
    P.add(sup, M.paint, G.xf(G.torus(0.075, 0.024, 6, 14), sx * 0.65, 1.58, 2.83), 0x3a3a3a);
    P.add(sup, M.paint, G.xf(G.roundBox(0.1, 0.06, 0.2, 0.02), sx * 0.65, 1.52, 2.83), 0x3a3a3a);
  }
  // hoist winch with rope wraps, and the A-frame for the luffing cylinder
  P.add(sup, M.paint, G.xf(G.cylX(0.38, 1.1, 18), 0, 1.25, 1.75), 0x2a2a2a);
  for (let i = 0; i < 9; i++) P.add(sup, M.paint, G.xf(G.torus(0.4, 0.025, 4, 18), -0.45 + i * 0.11, 1.25, 1.75, 0, Math.PI / 2, 0), 0x4a4a4a);
  P.add(sup, M.paint, G.xf(G.roundBox(0.9, 0.6, 0.8, 0.06), 0.55, 0.9, -1.0), livery.paint);
  const ccab = buildCabin({ x0: -1.22, x1: -0.38, y0: 0.42, y1: 1.98, z0: -1.75, z1: -0.25 }, livery, M, s, { wheel: false, twoSticks: true, seatZ: 0.6, rakeF: 0.22 });
  sup.add(ccab.group);
  // ---- telescopic boom
  const boom = new THREE.Group();
  boom.position.set(0, I.foot[0] - I.deckY, I.foot[1]);
  sup.add(boom);
  const n = 5, secs = [], Lb = I.base;
  let w = 0.92, h = 1.2;
  const secGeo = (grp, w, h, L, first) => {
    const prof = first ? [[-0.6, -h / 2 - 0.1], [-0.6, h / 2], [L, h / 2], [L, -h / 2 + 0.1], [L * 0.9, -h / 2], [0.4, -h / 2 - 0.15]] : [[0, -h / 2 + 0.05], [0, h / 2], [L, h / 2], [L, -h / 2 + 0.05], [L - 0.15, -h / 2], [0.15, -h / 2]];
    P.add(grp, M.paint, G.xf(G.extrudeSide(G.filletShape(prof, Math.min(w, h) * 0.22), w, 0.03), 0, 0, 0), livery.paint, { noise: 0.03 });
    P.add(grp, M.paint, G.xf(G.box(0.006, 0.07, L * 0.8), w / 2 + 0.002, h * 0.2, -L * 0.5), 0x1d1d1d);
  };
  secGeo(boom, w, h, Lb, true);
  P.add(boom, M.paint, G.cylX(0.18, w + 0.2, 14), 0x3a3a3a);
  let parent = boom;
  for (let i = 1; i < n; i++) {
    w *= 0.86; h *= 0.86;
    const sg = new THREE.Group();
    sg.position.z = i === 1 ? -0.45 : -0.15;
    parent.add(sg);
    secGeo(sg, w, h, Lb - 0.3, false);
    secs.push(sg);
    parent = sg;
  }
  const head = new THREE.Group();
  head.position.z = -(Lb - 0.3);
  parent.add(head);
  P.add(head, M.paint, G.xf(G.roundBox(w + 0.06, h + 0.2, 0.7, 0.08), 0, 0.05, -0.2), livery.paint);
  for (let i = 0; i < 3; i++) P.add(head, M.steel, G.xf(G.cylX(0.32, 0.08, 18), -0.15 + i * 0.15, 0.0, -0.55), 0x707070);
  const luff = new Ram(sup, 0.22, Lb * 0.36, Lb * 0.36, livery.paint, M);
  P.finish();
  const hb = hookBlock(M, s, 4, 0xf0c000);
  const lines = [];
  return {
    ...F, wheels, track: null, cab, cab2: ccab, boomLight: { group: boom, lightPos: V(0, 0.75, -2.5) },
    impl: {
      kind: 'hook', toolG: hb.group, hook: hb, sup, boom, head, outs, lines, ropeN: 4, ropeLinesFn: ropeLines,
      toolInfo: { cut: [], heel: [], lip: V(0, hb.hookY, 0) },
      pose(q) {
        sup.rotation.y = q.slew;
        boom.rotation.x = q.luff;
        const e = q.tele / (n - 1);
        for (const sg of secs) sg.position.z = (sg === secs[0] ? -0.45 : -0.15) - e;
        for (const o of outs) {
          o.beam.position.x = o.sx * q.outX * 0.95;
          o.jack.position.y = 0.32 - q.jack;
        }
        const A = V(0, 0.4, -1.0), B = V();
        _a.set(0, -h * 0.4 - 0.2, -Lb * 0.42).applyAxisAngle(V(1, 0, 0), q.luff);
        B.set(0, I.foot[0] - I.deckY + _a.y, I.foot[1] + _a.z);
        luff.set(A, B);
      },
      sheave(out) { return head.localToWorld(out.set(0, -0.2, -0.55)); },
      tip(out) { return hb.group.localToWorld(out.set(0, hb.hookY, 0)); },
      pivot: hb.group,
    },
  };
}

function buildTower(spec, livery, lo, M) {
  const s = spec.s, I = spec.impl, F = frames(spec), P = new Parts(), g = F.root;
  const H = I.mast, a = I.sec / 2, col = livery.paint;
  // footing, mast lattice in 2.5 m panels
  P.add(g, M.paint, G.xf(G.box(6.5, 1.4, 6.5), 0, -0.55, 0), 0x9a9890, { noise: 0.08 });
  for (const [x, z] of [[-a, -a], [a, -a], [a, a], [-a, a]]) P.add(g, M.paint, G.xf(G.roundBox(0.6, 0.35, 0.6, 0.04), x, 0.18, z), 0x3a3a3a);
  const mem = [], ch = 0.075, br = 0.035;
  const cor = [[-a, -a], [a, -a], [a, a], [-a, a]];
  for (const [x, z] of cor) mem.push([V(x, 0.3, z), V(x, H, z), ch]);
  const nP = Math.round((H - 0.3) / 2.5);
  for (let i = 0; i < nP; i++) {
    const y0 = 0.3 + i * ((H - 0.3) / nP), y1 = y0 + (H - 0.3) / nP;
    for (let k = 0; k < 4; k++) {
      const [x0, z0] = cor[k], [x1, z1] = cor[(k + 1) % 4];
      mem.push([V(x0, y0, z0), V(x1, y0, z1)]);
      if ((i + k) % 2) mem.push([V(x0, y0, z0), V(x1, y1, z1)]); else mem.push([V(x1, y0, z1), V(x0, y1, z0)]);
    }
  }
  lattice(P, g, M, mem, br, col);
  // the climbing ladder inside the mast with its hoops
  for (let y = 1; y < H - 1; y += 0.3) P.add(g, M.paint, G.xf(G.box(0.4, 0.025, 0.025), 0, y, a - 0.25), 0x777777);
  // ---- slewing part: turntable, cab, jib, counter-jib, the peak-less flat top
  const slew = new THREE.Group();
  slew.position.y = H;
  g.add(slew);
  P.add(slew, M.paint, G.lathe([[1.3, 0], [1.35, 0.1], [1.35, 0.45], [1.2, 0.5]], 32), 0x3a3a3a);
  P.add(slew, M.paint, G.xf(G.roundBox(2.4, 0.6, 2.6, 0.06), 0, 0.8, 0), col);
  const jm = [], hb = 1.0, ht = 1.75, J = I.jib, C = I.counter;
  // jib: two bottom chords and a top chord, in triangular panels
  const zJ0 = -1.3, np = Math.round(J / 2.5);
  for (const sx of [-1, 1]) jm.push([V(sx * hb, 1.1, zJ0), V(sx * hb * 0.75, 1.1, -J), 0.07]);
  jm.push([V(0, 1.1 + ht, zJ0), V(0, 1.1 + ht * 0.6, -J), 0.07]);
  for (let i = 0; i < np; i++) {
    const z0 = zJ0 - (i * (J + zJ0)) / np, z1 = zJ0 - ((i + 1) * (J + zJ0)) / np;
    const f0 = 1 - (0.25 * i) / np, f1 = 1 - (0.25 * (i + 1)) / np, t0 = 1 - (0.4 * i) / np, t1 = 1 - (0.4 * (i + 1)) / np;
    jm.push([V(-hb * f0, 1.1, z0), V(hb * f0, 1.1, z0)]);
    for (const sx of [-1, 1]) jm.push([V(sx * hb * f0, 1.1, z0), V(0, 1.1 + ht * t1, z1)], [V(0, 1.1 + ht * t1, z1), V(sx * hb * f1, 1.1, z1)]);
  }
  lattice(P, slew, M, jm, 0.035, col);
  // counter-jib: walkway, rails, ballast slabs and the hoist winch
  P.add(slew, M.paint, G.xf(G.roundBox(2.2, 0.3, C, 0.05), 0, 1.0, C / 2 + 1.2), col);
  P.add(slew, M.tread, G.xf(G.box(2.0, 0.03, C), 0, 1.17, C / 2 + 1.2), 0x9a9a96);
  for (const sx of [-1, 1]) rail(P, slew, M, [[sx * 1.05, 1.2, 1.3], [sx * 1.05, 2.2, 1.3], [sx * 1.05, 2.2, C + 1.0], [sx * 1.05, 1.2, C + 1.0]], 0.03, col);
  for (let i = 0; i < 4; i++) P.add(slew, M.paint, G.xf(G.box(2.1, 1.8, 0.48), 0, 0.15 - 0.2, C - 0.3 - i * 0.52), 0xa8a59c, { noise: 0.1 });
  P.add(slew, M.paint, G.xf(G.cylX(0.45, 1.3, 18), 0, 1.65, C * 0.45), 0x2a2a2a);
  P.add(slew, M.paint, G.xf(G.roundBox(0.7, 0.6, 0.8, 0.06), 0.9, 1.6, C * 0.45), 0x2c4f9a);
  // a red light at each jib tip and the company board
  P.add(slew, M.lensRed, G.xf(G.sphere(0.12, 8, 6), 0, 1.1 + ht * 0.6 + 0.12, -J), 0xffffff);
  P.add(slew, M.lensRed, G.xf(G.sphere(0.12, 8, 6), 0, 1.4, C + 1.1), 0xffffff);
  P.add(slew, M.paint, G.xf(G.box(0.06, 1.3, 5.5), 1.08, 1.95, C / 2 + 1.5), 0xf4f2ea);
  const cab = buildCabin({ ...spec.cab, y0: spec.cab.y0 - H, y1: spec.cab.y1 - H }, livery, M, s, { wheel: false, twoSticks: true, seatZ: 0.28, rakeF: 0.3 });
  slew.add(cab.group);
  // ---- trolley on the jib
  const trolley = new THREE.Group();
  trolley.position.set(0, 1.0, -10);
  slew.add(trolley);
  P.add(trolley, M.paint, G.xf(G.roundBox(2.1, 0.3, 1.6, 0.05), 0, -0.1, 0), col);
  for (const sx of [-1, 1]) for (const z of [-0.6, 0.6]) P.add(trolley, M.steel, G.xf(G.cylX(0.12, 0.08, 12), sx * 0.92, 0.18, z), 0x555555);
  for (const z of [-0.3, 0.3]) P.add(trolley, M.steel, G.xf(G.cylX(0.22, 0.1, 14), 0, -0.25, z), 0x6a6a6a);
  P.finish();
  const hb2 = hookBlock(M, 0.8, 2, 0xf0c000);
  return {
    ...F, wheels: [], track: null, cab, boomLight: { group: trolley, lightPos: V(0, -0.3, 0) },
    impl: {
      kind: 'hook', toolG: hb2.group, hook: hb2, slew, trolley, lines: [], ropeN: 2, ropeLinesFn: ropeLines,
      toolInfo: { cut: [], heel: [], lip: V(0, hb2.hookY, 0) },
      pose(q) {
        slew.rotation.y = q.slew;
        trolley.position.z = -q.trolley;
      },
      sheave(out) { return trolley.localToWorld(out.set(0, -0.35, 0)); },
      tip(out) { return hb2.group.localToWorld(out.set(0, hb2.hookY, 0)); },
      pivot: hb2.group,
    },
  };
}

// ------------------------------------------------------------------------------------- entry
const BUILDERS = { loader: buildLoader, tele: buildTele, forklift: buildForklift, dozer: buildDozer, dump: buildDump, roller: buildRoller, grader: buildGrader, crane: buildCrane, tower: buildTower };

export function buildVehicleModel(spec, livery, lo) {
  const M = getMaterials();
  const m = BUILDERS[spec.kind](spec, livery, lo, M);
  m.root.traverse((o) => { if (o.isMesh && o.castShadow === undefined) o.castShadow = true; });
  return m;
}
