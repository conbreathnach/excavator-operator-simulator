// The demolition yard: buildings that stand until you take them down.
// Each building is a plan (demo/plans.js) of a few hundred to a couple of thousand elements - a cell
// of brickwork, a stud bay, a strip of joists, a truss, a bay of roof, a column, a slab panel, a
// window, a bath - each with its core, the skins on either face and what it rests on and is bonded
// to. Standing, a building is a handful of batched meshes (one per material: a few draw calls for
// thousands of parts) and its elements are fixed boxes for the props and the machine.
// Push on an element and the face you push takes the damage: the outermost skin goes first (render,
// plaster, plasterboard, cladding, tiles, glass...), then the core behind it. The breaker knocks it
// apart blow by blow, the crusher bites through, the grapple tears elements out and keeps hold of
// them. Whatever has lost what held it up comes down: elements still bonded together fall as one
// rigid piece, brick, block and concrete burst into rubble where they land (the reinforcing bar
// comes out of the concrete in a tangle), and timber, steel, sheets, glazing and fittings stay as
// pieces to sort into the skips or load on the lorry. Clear a plot and the next job is built on it.
import * as THREE from 'three';
import { DETAIL, roundBox, xf, paint, merge } from '../gfx/geom.js';
import { Kit } from './demo/kit.js';
import { makePlan, SIZES } from './demo/plans.js';
import { LOOSE_RUBBLE } from './terrain.js';
import { RNG } from '../core/rng.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const UP = new THREE.Vector3(0, 1, 0), ONE = new THREE.Vector3(1, 1, 1), IDENT = new THREE.Matrix4();
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3();
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _c = new THREE.Color(), _p = new THREE.Vector3();
const _c1 = new THREE.Vector3(), _c2 = new THREE.Vector3();
const _hit = { x: 0, y: 0, z: 0, item: null, box: null };
const MAX_PIECES = 320; // loose pieces on site before the oldest are cleared away
const CLUSTER = 16; // elements in one falling piece at most
const MIN_BOX = 0.03; // collision boxes smaller than this (half size) are left to the parts round them
export const NAMES = { brick: 'Irish brick house', render: 'Irish rendered house', swedish: 'Swedish timber house', garage: 'Block garage', office: 'Concrete-frame office', shed: 'Steel portal shed' };
export const WASTE = { inert: 'INERT', timber: 'TIMBER', metal: 'METAL', gypsum: 'GYPSUM', mixed: 'MIXED' };
const SKIP_COL = { inert: 0x7a7f84, timber: 0x9a5b22, metal: 0x2a5d8f, gypsum: 0xd8d6cc, mixed: 0xc9a227 };
const DENS = { inert: 1900, timber: 520, metal: 7800, gypsum: 950, mixed: 420, insul: 40 };
const binOf = (cat) => (cat === 'insul' ? 'mixed' : WASTE[cat] ? cat : 'mixed');

// the colour of what flies off it (linear, for the chips)
function chipOf(o) {
  const l = o.label || '';
  let c = [0.62, 0.61, 0.58];
  if (/Brick|Chimney|Garden/.test(l)) c = [0.56, 0.27, 0.19];
  else if (/Slate/.test(l)) c = [0.26, 0.27, 0.3];
  else if (/tile/i.test(l)) c = [0.52, 0.25, 0.17];
  else if (/Plaster|Ceiling|Wind board|Gypsum/.test(l)) c = [0.92, 0.9, 0.86];
  else if (/Render/.test(l)) c = [0.82, 0.8, 0.74];
  else if (/Glass|Window|Curtain/.test(l)) c = [0.72, 0.84, 0.86];
  else if (/insulation|Loft/i.test(l)) c = [0.93, 0.82, 0.42];
  else if (o.cat === 'timber') c = [0.64, 0.47, 0.29];
  else if (o.cat === 'metal') c = [0.46, 0.48, 0.5];
  return c.map((v) => v * v);
}

// the attributes every part shares in a batch: position, normal, uv, colour
function cleanGeo(g) {
  if (!g.attributes.normal) g.computeVertexNormals();
  const n = g.attributes.position.count, out = new THREE.BufferGeometry();
  const take = (name, size, fill) => {
    const a = g.attributes[name], arr = new Float32Array(n * size);
    if (!a) arr.fill(fill);
    else for (let i = 0; i < n; i++) {
      arr[i * size] = a.getX(i);
      if (size > 1) arr[i * size + 1] = a.itemSize > 1 ? a.getY(i) : fill;
      if (size > 2) arr[i * size + 2] = a.itemSize > 2 ? a.getZ(i) : fill;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  };
  take('position', 3, 0); take('normal', 3, 0); take('uv', 2, 0); take('color', 3, 1);
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

// ------------------------------------------------------------------ fine collision grid
// Oriented boxes of the standing elements in a 3D grid, for the machine's contact probes, the camera
// and the lorry's route finder (the coarse Statics only turn boxes about Y). Statics.sphere and
// Statics.inside ask it too.
class FineGrid {
  constructor(cell = 1.25) { this.inv = 1 / cell; this.map = new Map(); }
  _k(ix, iy, iz) { return ((ix + 600) * 1200 + (iz + 600)) * 96 + (iy + 16); }
  add(b) {
    const i = this.inv, m = 1.0;
    b.cells = [];
    const x0 = Math.floor((b.x - b.ex - m) * i), x1 = Math.floor((b.x + b.ex + m) * i);
    const y0 = Math.floor((b.y - b.ey - m) * i), y1 = Math.floor((b.y + b.ey + m) * i);
    const z0 = Math.floor((b.z - b.ez - m) * i), z1 = Math.floor((b.z + b.ez + m) * i);
    for (let ix = x0; ix <= x1; ix++) for (let iy = y0; iy <= y1; iy++) for (let iz = z0; iz <= z1; iz++) {
      const k = this._k(ix, iy, iz);
      let L = this.map.get(k);
      if (!L) this.map.set(k, (L = []));
      L.push(b);
      b.cells.push(k);
    }
  }
  remove(b) {
    for (const k of b.cells) {
      const L = this.map.get(k), j = L ? L.indexOf(b) : -1;
      if (j >= 0) { L[j] = L[L.length - 1]; L.pop(); }
    }
    b.cells = null;
  }
  _at(x, y, z) { const i = this.inv; return this.map.get(this._k(Math.floor(x * i), Math.floor(y * i), Math.floor(z * i))); }
  // deepest penetration of a sphere into a box; the push-out normal and the element into out
  sphere(x, y, z, r, out) {
    const L = this._at(x, y, z);
    if (!L) return 0;
    let best = 0;
    for (let n = 0; n < L.length; n++) {
      const b = L[n], dx = x - b.x, dy = y - b.y, dz = z - b.z;
      if (dx > b.ex + r || -dx > b.ex + r || dy > b.ey + r || -dy > b.ey + r || dz > b.ez + r || -dz > b.ez + r) continue;
      const lx = dx * b.ux + dy * b.uy + dz * b.uz, ly = dx * b.vx + dy * b.vy + dz * b.vz, lz = dx * b.wx + dy * b.wy + dz * b.wz;
      const qx = clamp(lx, -b.hx, b.hx), qy = clamp(ly, -b.hy, b.hy), qz = clamp(lz, -b.hz, b.hz);
      const ex = lx - qx, ey = ly - qy, ez = lz - qz, d2 = ex * ex + ey * ey + ez * ez;
      let pen, ax = 0, ay = 0, az = 0;
      if (d2 > 1e-10) {
        const d = Math.sqrt(d2);
        if (d >= r) continue;
        pen = r - d; ax = ex / d; ay = ey / d; az = ez / d;
      } else {
        const px = b.hx - Math.abs(lx), py = b.hy - Math.abs(ly), pz = b.hz - Math.abs(lz);
        if (px <= py && px <= pz) { ax = lx < 0 ? -1 : 1; pen = r + px; } else if (py <= pz) { ay = ly < 0 ? -1 : 1; pen = r + py; } else { az = lz < 0 ? -1 : 1; pen = r + pz; }
      }
      if (pen > best) {
        best = pen;
        out.x = ax * b.ux + ay * b.vx + az * b.wx; out.y = ax * b.uy + ay * b.vy + az * b.wy; out.z = ax * b.uz + ay * b.vz + az * b.wz;
        out.item = b.el; out.box = b;
      }
    }
    return best;
  }
  inside(x, y, z, m = 0, thin = 0) {
    const L = this._at(x, y, z);
    if (!L) return false;
    for (let n = 0; n < L.length; n++) {
      const b = L[n];
      if (thin && Math.max(b.hx, b.hy, b.hz) < thin) continue;
      const dx = x - b.x, dy = y - b.y, dz = z - b.z;
      if (Math.abs(dx * b.ux + dy * b.uy + dz * b.uz) < b.hx + m && Math.abs(dx * b.vx + dy * b.vy + dz * b.vz) < b.hy + m && Math.abs(dx * b.wx + dy * b.wy + dz * b.wz) < b.hz + m) return true;
    }
    return false;
  }
}

// ------------------------------------------------------------------ skips
// A roll-on roll-off skip: a tapered steel box with ribbed sides, a top rail, the hook frame at the
// front and the doors at the back, painted for what it takes
function skipGeometry(L, W, H, col) {
  const parts = [], t = 0.05, flare = 0.12;
  const steel = (g, c = col) => paint(g, c, { dirt: 0.25 });
  parts.push(steel(xf(roundBox(W - flare * 2, 0.12, L, 0.02), 0, 0.06, 0)));
  for (const s of [-1, 1]) {
    // sides lean out to the top
    const side = xf(roundBox(t, H, L, 0.015), s * (W / 2 - flare / 2), H / 2 + 0.06, 0, 0, 0, s * -Math.atan2(flare, H));
    parts.push(steel(side));
    for (let k = -3; k <= 3; k++) parts.push(steel(xf(roundBox(0.07, H * 0.94, 0.09, 0.012), s * (W / 2 - flare / 2 + 0.04), H / 2 + 0.06, (k * L) / 7.4, 0, 0, s * -Math.atan2(flare, H))));
    parts.push(steel(xf(roundBox(0.12, 0.12, L + 0.08, 0.03), s * (W / 2 + 0.01), H + 0.08, 0), 0x2a2c2e));
    // runners underneath
    parts.push(paint(xf(roundBox(0.14, 0.16, L - 0.2, 0.02), s * 0.55, -0.06, 0), 0x2a2c2e));
  }
  for (const s of [-1, 1]) parts.push(steel(xf(roundBox(W, H, t, 0.015), 0, H / 2 + 0.06, s * (L / 2 - t / 2))));
  // the hook frame at the front, the door hinges and locking bars at the back
  parts.push(paint(xf(roundBox(0.16, H + 0.5, 0.16, 0.03), 0, (H + 0.5) / 2, -L / 2 - 0.15), 0x2a2c2e));
  parts.push(paint(xf(roundBox(0.5, 0.12, 0.28, 0.03), 0, H + 0.45, -L / 2 - 0.2), 0x2a2c2e));
  for (const s of [-1, 1]) for (const y of [0.35, H - 0.25]) parts.push(paint(xf(roundBox(0.12, 0.14, 0.1, 0.02), s * (W / 2 - 0.12), y, L / 2 + 0.04), 0x303234));
  for (const x of [-0.35, 0.35]) parts.push(paint(xf(roundBox(0.05, H * 0.9, 0.05, 0.01), x, H / 2 + 0.05, L / 2 + 0.05), 0x444648));
  return merge(parts);
}

function skipLabel(text, col) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#' + new THREE.Color(col).getHexString();
  x.fillRect(0, 0, 512, 128);
  x.fillStyle = col === SKIP_COL.gypsum ? '#2a3a55' : '#f4f2ea';
  x.font = 'bold 74px sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(text, 256, 58);
  x.font = 'bold 22px sans-serif';
  x.fillText('RECYCLING · NO GENERAL WASTE', 256, 108);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ------------------------------------------------------------------ the yard
export class Demolition {
  constructor(game, saved) {
    this.g = game;
    this.t = game.terrain;
    this.st = game.statics;
    this.ph = game.physics;
    this.scene = game.scene;
    this.kit = new Kit(DETAIL.k >= 1);
    // without multi-draw a batch costs a draw call per part: draw only what is in view
    const ext = game.renderer && game.renderer.extensions;
    this.cullEach = !!(ext && !ext.has('WEBGL_multi_draw'));
    this.audio = { events: [] };
    this.version = 0;
    this.time = 0;
    this.pieces = [];
    this.retired = [];
    this.hot = [];
    this._wake = [];
    this.msg = ''; this.msgT = 0;
    this._skipT = 0.4; this._plotT = 1;
    this.stats = { kg: { inert: 0, timber: 0, metal: 0, gypsum: 0, mixed: 0 }, sorted: 0, wrong: 0, broken: 0, cleared: 0, swaps: 0, out: 0 };
    this.fine = new FineGrid();
    this.st.fine = this.fine;
    const info = game.info || {}, d = saved || {};
    this.plots = (info.plots || []).map((p, i) => {
      const s = d.plots && d.plots[i];
      return this._plot(i, p, s ? s.g : 0, s && s.k ? s.k : p.kind);
    });
    if (d.plots) d.plots.forEach((s, i) => this.plots[i] && this._restorePlot(this.plots[i], s));
    this.skips = [];
    this._skips(info.skips || [], d.skips || null);
    if (d.pieces) for (const r of d.pieces) this._restorePiece(r);
    if (d.stats) Object.assign(this.stats, d.stats, { kg: { ...this.stats.kg, ...(d.stats.kg || {}) } });
  }

  // ------------------------------------------------------------------ building a plot
  _plot(i, d, gen, kind) {
    const P = makePlan(kind, `${this.g.seed}:demo:${i}:${gen}`);
    const y = d.y ?? this.t.heightAt(d.x, d.z);
    const W = new THREE.Matrix4().compose(new THREE.Vector3(d.x, y, d.z), new THREE.Quaternion().setFromAxisAngle(UP, d.ry || 0), ONE);
    const plot = { i, d, gen, kind, P, W, y, els: P.els, name: NAMES[kind] || kind, batches: [], sphere: new THREE.Sphere(), dirty: false, settleT: 0, done: false, doneT: 0, mass0: 0, left: 1, top: y, retired: false };
    for (const e of P.els) {
      e.plot = plot; e.st = 0; e.skin = 0; e.dmg = 0; e.sdmg = 0; e.sk = -1; e.dep = []; e.tag = 'demo';
      e.acc = 0; e.nx = e.ny = e.nz = 0; e.px = e.py = e.pz = 0; e.hot = false; e.cr = 0;
      e.W = new THREE.Matrix4().multiplyMatrices(W, e.m);
      plot.mass0 += e.mass;
      this._obbs(e);
      for (const o of e.obb) plot.top = Math.max(plot.top, o.y + o.ey);
    }
    for (const e of P.els) for (const s of e.sup) s.dep.push(e);
    plot.sphere.center.set(d.x, (y + plot.top) / 2, d.z);
    plot.sphere.radius = Math.hypot(P.hx, P.hz, (plot.top - y) / 2) + 6;
    this._visuals(plot);
    for (const e of P.els) this._fix(e);
    return plot;
  }

  // world boxes of an element (its plan boxes through its frame)
  _obbs(e) {
    e.obb = [];
    for (const b of e.box) {
      _m.copy(e.W);
      if (b.c || b.r) {
        if (b.r) _q.setFromEuler(_e.set(b.r[0], b.r[1], b.r[2])); else _q.identity();
        _m2.compose(_v.set(b.c ? b.c[0] : 0, b.c ? b.c[1] : 0, b.c ? b.c[2] : 0), _q, ONE);
        _m.multiply(_m2);
      }
      const m = _m.elements, hx = Math.max(0.006, b.h[0]), hy = Math.max(0.006, b.h[1]), hz = Math.max(0.006, b.h[2]);
      const o = {
        el: e, x: m[12], y: m[13], z: m[14], ux: m[0], uy: m[1], uz: m[2], vx: m[4], vy: m[5], vz: m[6], wx: m[8], wy: m[9], wz: m[10],
        hx, hy, hz, R: Math.hypot(hx, hy, hz), tiny: Math.max(hx, hy, hz) < MIN_BOX, q: new THREE.Quaternion().setFromRotationMatrix(_m), cells: null, col: null,
      };
      o.ex = Math.abs(o.ux) * hx + Math.abs(o.vx) * hy + Math.abs(o.wx) * hz;
      o.ey = Math.abs(o.uy) * hx + Math.abs(o.vy) * hy + Math.abs(o.wy) * hz;
      o.ez = Math.abs(o.uz) * hx + Math.abs(o.vz) * hy + Math.abs(o.wz) * hz;
      e.obb.push(o);
    }
  }

  // one batched mesh per material: every part of the building in a few draw calls
  _visuals(plot) {
    const kit = this.kit, groups = new Map(), layers = [];
    for (const e of plot.els) {
      e.ci = [];
      e.si = e.skins.map(() => []);
      const add = (l, which) => {
        const part = kit.get(l.p);
        if (!part.cg) part.cg = cleanGeo(part.geo);
        const gk = part.mat.uuid + (part.shadow ? 's' : '');
        let g = groups.get(gk);
        if (!g) groups.set(gk, (g = { mat: part.mat, shadow: part.shadow, parts: new Map(), n: 0, verts: 0, mesh: null }));
        if (!g.parts.has(part.key)) { g.parts.set(part.key, -1); g.verts += part.cg.attributes.position.count; }
        g.n++;
        layers.push(e, which, l, part, g);
      };
      for (const l of e.core) add(l, -1);
      e.skins.forEach((s, k) => { for (const l of s.L) add(l, k); });
    }
    for (const g of groups.values()) {
      const mesh = new THREE.BatchedMesh(g.n, g.verts, 0, g.mat);
      mesh.perObjectFrustumCulled = this.cullEach;
      mesh.sortObjects = false;
      mesh.castShadow = g.shadow;
      mesh.receiveShadow = true;
      mesh.boundingSphere = plot.sphere;
      mesh.name = 'demo:' + plot.kind;
      this.scene.add(mesh);
      g.mesh = mesh;
      plot.batches.push(mesh);
    }
    for (let n = 0; n < layers.length; n += 5) {
      const e = layers[n], which = layers[n + 1], l = layers[n + 2], part = layers[n + 3], g = layers[n + 4];
      let gid = g.parts.get(part.key);
      if (gid < 0) { gid = g.mesh.addGeometry(part.cg); g.parts.set(part.key, gid); }
      const id = g.mesh.addInstance(gid);
      g.mesh.setMatrixAt(id, _m.multiplyMatrices(e.W, l.m || IDENT));
      if (l.c != null) g.mesh.setColorAt(id, _c.setHex(l.c));
      (which < 0 ? e.ci : e.si[which]).push(g.mesh, id);
    }
  }

  // into the collision world: the fine grid for the machine, fixed boxes for the props
  _fix(e) {
    const list = [];
    for (const o of e.obb) if (!o.tiny) { this.fine.add(o); list.push(o); }
    if (list.length) {
      const cols = this.ph.addFixedBoxes(list, { demo: e });
      for (let k = 0; k < list.length; k++) list[k].col = cols[k];
    }
  }

  _unfix(e) {
    let any = false;
    for (const o of e.obb) {
      if (o.cells) { this.fine.remove(o); any = true; }
      if (o.col) { this.ph.removeFixed(o.col); o.col = null; }
    }
    if (any) { const m = e.W.elements; this._wake.push(m[12], m[14], 1.5 + Math.max(e.h[0], e.h[1], e.h[2])); }
  }

  _show(list, on) { for (let k = 0; k < list.length; k += 2) list[k].setVisibleAt(list[k + 1], on); }

  // ------------------------------------------------------------------ contact and damage
  // the most the element pushes back on the machine before it gives way (the contact solver caps
  // the machine's push there, so a big machine goes through a stud wall instead of stopping at it)
  resist(e) { return e.st ? 0 : e.S * 1.2 * (1 - 0.35 * clamp(e.dmg, 0, 1)); }

  // the machine's contact solver: an impulse jn (N s) on element e, normal n (out of the element
  // towards the probe) at point p
  push(e, jn, nx, ny, nz, px, py, pz) {
    if (e.st || !(jn > 0)) return;
    e.acc += jn;
    e.nx += nx * jn; e.ny += ny * jn; e.nz += nz * jn;
    e.px += px * jn; e.py += py * jn; e.pz += pz * jn;
    if (!e.hot) { e.hot = true; this.hot.push(e); }
  }

  // a piece knocking into a standing element (physics contact force events, N over a step)
  contact(e, prop, F) {
    if (e.st || prop.held) return;
    const d = (Math.max(0, F - 0.5 * e.S) / 60) / (e.S * e.T);
    if (d <= 0) return;
    e.dmg += d;
    if (e.dmg >= 1) this._break(e, null, 'impact');
  }

  // which face of e the normal n is on, along its thickness axis
  _side(e, n) {
    const m = e.W.elements, a = e.ax * 4;
    return m[a] * n.x + m[a + 1] * n.y + m[a + 2] * n.z >= 0 ? 1 : -1;
  }

  // the outermost skin left on a face (glass is on both)
  _outer(e, side) {
    for (let k = 0; k < e.skins.length; k++) {
      if (e.skin & (1 << k)) continue;
      const s = e.skins[k].side;
      if (s === side || s === 0) return k;
    }
    return -1;
  }

  _load(e, F, n, p, dt) {
    const side = this._side(e, n), k = this._outer(e, side);
    if (k >= 0) {
      const s = e.skins[k], d = (Math.max(0, F - 0.4 * s.S) * dt) / (s.S * s.T);
      if (d > 0) {
        if (e.sk !== k) { e.sk = k; e.sdmg = 0; }
        e.sdmg += d;
        if (e.sdmg >= 1) { this._strip(e, k, n, p); e.sdmg = 0; }
      }
    }
    const d = (Math.max(0, F - 0.4 * e.S) * dt) / (e.S * e.T);
    if (d <= 0) return;
    const before = e.dmg;
    e.dmg += d;
    // it cracks and splinters as it goes
    if (Math.floor(e.dmg * 3) > Math.floor(before * 3) && e.dmg < 1) this._hurt(e, p, n);
    if (e.dmg >= 1) {
      // pushed out, it goes the way it was pushed
      _w.copy(n).multiplyScalar(-Math.min(1.4, 0.3 + F / (e.mass * 30 + 1)));
      this._break(e, _w, 'push');
    }
  }

  _hurt(e, p, n) {
    const pr = this.g.particles, col = chipOf(e), nx = n.x, nz = n.z;
    if (pr) for (let i = 0; i < 3; i++) pr.emit(_c1.copy(p), _c2.set(nx * 1.5 + (Math.random() - 0.5), 1 + Math.random(), nz * 1.5 + (Math.random() - 0.5)), 0, LOOSE_RUBBLE, 1, 0.05, { color: col, size: 0.035 + Math.random() * 0.03 });
    if (e.crumble && this.g.dust) this.g.dust.puff(p.x, p.y, p.z, 0.5, 0.25, 0.3);
    this._ev(e.cat === 'timber' ? 'creak' : 'crack', 0.4 + e.dmg * 0.4, p);
  }

  // ------------------------------------------------------------------ skins coming off
  _strip(e, k, n, p) {
    const s = e.skins[k];
    e.skin |= 1 << k;
    e.sk = -1;
    const big = s.kind === 'panel' && s.mass > 3 && this.pieces.length < MAX_PIECES;
    if (big) this._skinPiece(e, k, n);
    else {
      this._show(e.si[k], false);
      this._chips(s, e, p, n, s.mass);
    }
    this._msg(`${s.label} ${s.kind === 'glass' ? 'smashed' : 'stripped'} · ${Math.round(s.mass)} kg ${WASTE[binOf(s.cat)].toLowerCase()}`);
    this.stats.broken++;
    this.version++;
  }

  // crumbling render, plaster and tiles, splintering glass: chips, dust and a little rubble
  _chips(s, e, p, n, mass) {
    const pr = this.g.particles, col = chipOf(s), glass = s.kind === 'glass';
    const px = p.x, py = p.y, pz = p.z, nx = n ? n.x : 0, nz = n ? n.z : 0, cnt = clamp(Math.round(mass / 8), 3, 14);
    if (pr) for (let i = 0; i < cnt; i++) {
      _c1.set(px + (Math.random() - 0.5) * 0.6, py + (Math.random() - 0.5) * 0.6, pz + (Math.random() - 0.5) * 0.6);
      _c2.set(nx * 1.2 + (Math.random() - 0.5) * 1.6, 0.6 + Math.random() * 1.4, nz * 1.2 + (Math.random() - 0.5) * 1.6);
      pr.emit(_c1, _c2, 0, LOOSE_RUBBLE, 1, 0.05, { color: col, size: glass ? 0.025 + Math.random() * 0.03 : 0.03 + Math.random() * 0.05 });
    }
    if (!glass && this.g.dust) this.g.dust.puff(px, py, pz, 0.8 + mass / 120, 0.3, 0.3);
    // render and tiles end up on the ground
    if (s.cat === 'inert' && !glass && mass > 10 && this.t.inside(px, pz, 1)) {
      const gy = this.t.heightAt(px, pz);
      if (py - gy < 4) this.t.deposit(px + nx * 0.4, pz + nz * 0.4, (mass / 1700) * 1.4, LOOSE_RUBBLE, 0.5);
    }
    this._ev(glass ? 'glass' : s.kind === 'tiles' ? 'tiles' : s.cat === 'inert' ? 'crumble' : 'rip', glass ? 0.8 : clamp(mass / 60, 0.25, 0.8), _c1.set(px, py, pz));
  }

  // a panel skin (plasterboard, cladding, insulation, carpet...) torn off whole
  _skinPiece(e, k, n) {
    const s = e.skins[k], bb = new THREE.Box3();
    for (const l of s.L) {
      const part = this.kit.get(l.p);
      _m.copy(l.m || IDENT);
      bb.union(_box3.copy(part.bb).applyMatrix4(_m));
    }
    if (bb.isEmpty()) return;
    const c = bb.getCenter(new THREE.Vector3()), h = bb.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    _m.copy(e.W).multiply(_m2.makeTranslation(c.x, c.y, c.z));
    const box = { m: _m.clone(), h: [Math.max(0.01, h.x), Math.max(0.01, h.y), Math.max(0.01, h.z)] };
    const pc = this._makePiece(e.plot, [], [{ e, k }], [box], s.mass, s.cat, s.label);
    if (pc && n) pc.prop.body.setLinvel({ x: n.x * 0.8, y: 0.3, z: n.z * 0.8 }, true);
  }

  // ------------------------------------------------------------------ breaking
  // how: 'push' (pushed out, v its velocity), 'blow' and 'crush' (masonry and concrete burst in
  // place), 'impact' (something fell on it), 'tear' (the grapple has it)
  _break(e, v, how) {
    if (e.st) return null;
    this.stats.broken++;
    this.version++;
    const m = e.W.elements;
    _p.set(m[12], m[13], m[14]);
    // masonry shoved out low down crushes where it stands rather than leaving stiff blocks to climb
    const low = (how === 'push' || how === 'impact') && this.t.inside(_p.x, _p.z, 1) && _p.y - this.t.heightAt(_p.x, _p.z) < 1.3;
    if (e.crumble && (how === 'blow' || how === 'crush' || low)) {
      this._unfix(e);
      e.st = 2;
      this._show(e.ci, false);
      e.skins.forEach((s, k) => { if (!(e.skin & (1 << k))) this._show(e.si[k], false); });
      this._rubble(e, _p, 1);
      if (e.rebar && Math.random() < 0.35) this._tangle(_p.x, _p.y + 0.3, _p.z);
      this._msg(`${e.label} broken out · ${Math.round(e.mass)} kg`);
      this._dirty(e.plot);
      return null;
    }
    const pc = this._makePiece(e.plot, [e], null, null, 0, null, e.label);
    if (pc && v) pc.prop.body.setLinvel({ x: v.x, y: v.y + 0.2, z: v.z }, true);
    if (how !== 'tear') this._ev(e.cat === 'timber' ? 'snap' : e.cat === 'metal' ? 'metal' : 'crack', clamp(e.mass / 200, 0.3, 1), _p);
    this._dirty(e.plot);
    return pc;
  }

  _dirty(plot) {
    if (!plot.dirty) { plot.dirty = true; plot.settleT = 0.18; }
  }

  // brick, block or concrete gone to rubble at p: most of it straight onto the ground below, some
  // as lumps through the air, and dust
  _rubble(e, p, k) {
    const vol = (e.mass / DENS.inert) * 1.45 * k, t = this.t, pr = this.g.particles;
    if (!t.inside(p.x, p.z, 1)) return;
    const gy = t.heightAt(p.x, p.z), r = clamp(Math.sqrt(Math.max(e.h[0], e.h[2]) * 2 * 0.6), 0.35, 1.4);
    t.deposit(p.x, p.z, vol * 0.7, LOOSE_RUBBLE, r);
    if (pr) {
      const col = chipOf(e), n = clamp(Math.round(vol * 40), 2, 6);
      for (let i = 0; i < n; i++) {
        _u.set((Math.random() - 0.5) * 2.2, Math.random() * 1.6, (Math.random() - 0.5) * 2.2);
        pr.emit(_w.set(p.x, Math.max(p.y, gy + 0.2), p.z), _u, (vol * 0.3) / n, LOOSE_RUBBLE, 1, Math.min(0.5, r), { color: col });
      }
    }
    if (this.g.dust) this.g.dust.puff(p.x, Math.max(p.y, gy + 0.4), p.z, 1 + r, 0.4, 0.5, 3);
    this._ev('crumble', clamp(e.mass / 250, 0.3, 1), p);
  }

  // ------------------------------------------------------------------ pieces
  // A rigid piece: standing elements (their cores and skins left), skins torn off ({e, k}), or a
  // bare box (rebar). Its body's frame starts at the pieces' centre, unturned, so a part's place in
  // it is just its standing matrix moved by the centre.
  _makePiece(plot, els, skins, boxes, mass0, cat0, label) {
    if (this.pieces.length >= MAX_PIECES) this._clearOldest();
    let M = 0;
    _v.set(0, 0, 0);
    const cm = (x, y, z, w) => { M += w; _v.x += x * w; _v.y += y * w; _v.z += z * w; };
    for (const e of els) { const m = e.W.elements; cm(m[12], m[13], m[14], Math.max(1, e.mass)); }
    if (boxes) for (const b of boxes) { const m = b.m.elements; cm(m[12], m[13], m[14], Math.max(1, mass0 / boxes.length)); }
    if (!M) return null;
    const cx = _v.x / M, cy = _v.y / M, cz = _v.z / M;
    const shapes = [], insts = [], sinst = new Map();
    let catM = {}, skinM = 0, coreM = 0, R = 0.3;
    const addBox = (o, w) => {
      _e.setFromQuaternion(o.q, 'XYZ');
      const pos = [o.x - cx, o.y - cy, o.z - cz];
      shapes.push({ type: 'box', half: [Math.max(0.008, o.hx - 0.012), Math.max(0.008, o.hy - 0.012), Math.max(0.008, o.hz - 0.012)], pos, rot: [_e.x, _e.y, _e.z], w });
      R = Math.max(R, Math.hypot(pos[0], pos[1], pos[2]) + o.R);
    };
    const take = (list, key) => {
      for (let k = 0; k < list.length; k += 2) {
        const mesh = list[k], id = list[k + 1];
        mesh.getMatrixAt(id, _m);
        _m.elements[12] -= cx; _m.elements[13] -= cy; _m.elements[14] -= cz;
        const it = { m: mesh, id, L: _m.clone() };
        mesh.setVisibleAt(id, true);
        insts.push(it);
        if (key) { let a = sinst.get(key); if (!a) sinst.set(key, (a = [])); a.push(it); }
      }
    };
    for (const e of els) {
      this._unfix(e);
      e.st = 1;
      const nb = e.obb.length || 1;
      for (const o of e.obb) addBox(o, e.mass / nb);
      take(e.ci, null);
      coreM += e.mass;
      catM[e.cat] = (catM[e.cat] || 0) + e.mass;
      e.skins.forEach((s, k) => {
        if (e.skin & (1 << k)) return;
        take(e.si[k], e.id + ':' + k);
        skinM += s.mass;
        catM[s.cat] = (catM[s.cat] || 0) + s.mass * 0.3;
      });
    }
    if (skins) for (const { e, k } of skins) take(e.si[k], e.id + ':' + k);
    if (boxes) for (const b of boxes) {
      const o = { x: 0, y: 0, z: 0, hx: b.h[0], hy: b.h[1], hz: b.h[2], R: Math.hypot(...b.h), q: new THREE.Quaternion() };
      b.m.decompose(_p, o.q, _u);
      o.x = _p.x; o.y = _p.y; o.z = _p.z;
      addBox(o, mass0 / boxes.length);
    }
    const mass = Math.max(2, coreM + skinM + (boxes ? mass0 : 0));
    // what it counts as in the skips: a stud bay with its plasterboard still on is mixed waste
    let cat = cat0 || 'mixed', best = 0;
    if (!cat0) for (const c in catM) if (catM[c] > best) { best = catM[c]; cat = c; }
    if (!cat0 && skinM > 0.15 * mass) for (const e of els) e.skins.forEach((s, k) => { if (!(e.skin & (1 << k)) && binOf(s.cat) !== binOf(cat)) cat = 'mixed'; });
    const wsum = shapes.reduce((s, sh) => s + sh.w, 0) || 1;
    for (const sh of shapes) { sh.massFrac = sh.w / wsum; delete sh.w; }
    const lbl = els.length > 1 ? `${label} and ${els.length - 1} more` : label;
    const def = {
      key: 'demo', type: 'd' + binOf(cat), mass, shapes, radius: R, friction: 0.8, restitution: 0.02, linDamp: 0.06, angDamp: 0.3,
      volume: mass / (DENS[cat] || 600), label: lbl, steel: cat === 'metal', knock: true,
    };
    const prop = this.ph.addProp(def, cx, cy, cz, null, { demo: null });
    const pc = {
      plot, els, skins: skins || [], prop, insts, sinst, M: mass, cat: binOf(cat), label: lbl, R,
      crumble: els.length > 0 && els.every((e) => e.crumble), rebar: els.filter((e) => e.rebar).length,
      c0: new THREE.Vector3(cx, cy, cz), vx: 0, vy: 0, vz: 0, cracks: 0, synced: false, skip: null, born: this.time, tangle: false,
    };
    prop.user.demo = pc;
    // something big coming down on what still stands knocks it about (physics contact events)
    this.ph.forceEvents(prop, Math.max(3000, mass * 25));
    this.pieces.push(pc);
    return pc;
  }

  // too much lying about: the oldest piece at rest goes (the yard's labourers clear it)
  _clearOldest() {
    let best = null;
    for (const pc of this.pieces) if (!pc.prop.held && pc.prop.body.isSleeping() && (!best || pc.born < best.born)) best = pc;
    if (!best) best = this.pieces.find((pc) => !pc.prop.held);
    if (!best) return;
    const p = best.prop.body.translation();
    if (this.g.dust) this.g.dust.puff(p.x, p.y, p.z, 1.2, 0.3, 0.4);
    this._removePiece(best);
  }

  _removePiece(pc) {
    const i = this.pieces.indexOf(pc);
    if (i < 0) return;
    this.pieces.splice(i, 1);
    if (pc.prop.held) {
      const ex = this.g.ex;
      if (ex && ex.work) ex.work.gripStop = null;
    }
    this.ph.removeProp(pc.prop);
    if (pc.tangle) this._tangleSlot(pc, false);
    for (const it of pc.insts) it.m.setVisibleAt(it.id, false);
    for (const e of pc.els) e.st = 2;
    const pl = pc.plot;
    if (pl && pl.retired && !this.pieces.some((q) => q.plot === pl)) this._disposePlot(pl);
  }

  // a skin on a piece shatters (window glass when it lands)
  _dropSkin(pc, e, k) {
    const key = e.id + ':' + k, list = pc.sinst.get(key);
    if (!list) return;
    pc.sinst.delete(key);
    for (const it of list) { it.m.setVisibleAt(it.id, false); const j = pc.insts.indexOf(it); if (j >= 0) pc.insts.splice(j, 1); }
    e.skin |= 1 << k;
    const b = pc.prop.body.translation();
    this._chips(e.skins[k], e, _p.set(b.x, b.y, b.z), null, e.skins[k].mass);
  }

  // the piece's centre and its elements' centres in the world as it lies now
  _pose(pc) {
    const b = pc.prop.body, p = b.translation(), r = b.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    return p;
  }

  _nearGround(pc) {
    const p = pc.prop.body.translation();
    return p.y - pc.R * 0.7 < this.t.heightAt(p.x, p.z) + 0.6;
  }

  // masonry hitting the ground hard: the whole piece bursts into rubble
  _crumble(pc) {
    const p = this._pose(pc);
    let mass = 0;
    for (const e of pc.els) {
      _w.setFromMatrixPosition(e.W).sub(pc.c0).applyQuaternion(_q).add(_u.set(p.x, p.y, p.z));
      this._rubble(e, _w, 1);
      mass += e.mass;
    }
    for (let k = 0; k < Math.min(2, Math.ceil(pc.rebar / 3)); k++) this._tangle(p.x + (Math.random() - 0.5), p.y + 0.4, p.z + (Math.random() - 0.5));
    if (mass > 600) this._ev('crash', clamp(mass / 3000, 0.4, 1), p);
    this._removePiece(pc);
  }

  _impact(pc, dv) {
    const p = pc.prop.body.translation();
    const g = clamp(dv / 7, 0.15, 1) * clamp(Math.sqrt(pc.M / 300), 0.3, 1);
    // its glazing goes
    for (const e of pc.els) e.skins.forEach((s, k) => { if (s.kind === 'glass' && !(e.skin & (1 << k)) && dv > 1.8) this._dropSkin(pc, e, k); });
    if (pc.crumble) {
      pc.cracks += dv;
      if ((dv > 3.2 || pc.cracks > 9) && this._nearGround(pc)) { this._crumble(pc); return; }
      this._ev('thump', g, p);
      if (this.g.dust) this.g.dust.puff(p.x, p.y, p.z, 0.8 + pc.R * 0.5, 0.3 * g, 0.4);
      return;
    }
    this._ev(pc.cat === 'metal' ? 'metal' : pc.cat === 'timber' ? 'wood' : 'thump', g, p);
    if (pc.M > 150 && this.g.dust) this.g.dust.puff(p.x, this.t.heightAt(p.x, p.z) + 0.3, p.z, 0.8 + pc.R * 0.4, 0.22 * g, 0.4);
  }

  // ------------------------------------------------------------------ support
  // Elements on the ground stand; an element whose `need` supporters stand stands; an element bonded
  // to a standing neighbour hangs off it, as far as `span` steps along the bonds. Whatever is left
  // comes down, still bonded together, in pieces of up to CLUSTER elements.
  _settle(plot) {
    const els = plot.els, hang = plot.hang || (plot.hang = new Float32Array(els.length)), Q = [];
    hang.fill(1e9);
    for (const e of els) if (e.st === 0 && e.ground) { hang[e.id] = 0; Q.push(e); }
    const consider = (e) => {
      if (e.st !== 0 || e.ground) return;
      let h = 1e9;
      if (e.sup.length) {
        // masonry on masonry hangs as far out as the course it rests on; anything else on a
        // standing support is carried
        const mas = e.run && e.crumble;
        let ok = 0, a = 1e9, b = 1e9;
        for (const s of e.sup) {
          if (s.st !== 0 || !(hang[s.id] <= s.span)) continue;
          ok++;
          const v = mas && s.run && s.crumble ? hang[s.id] : 0;
          if (v < a) { b = a; a = v; } else if (v < b) b = v;
        }
        if (ok >= e.need) h = e.need >= 2 ? b : a;
      }
      if (h > 0) for (const t of e.tie) if (t.st === 0 && !t.weak && hang[t.id] <= t.span && hang[t.id] + 1 < h) h = hang[t.id] + 1;
      if (h < hang[e.id]) { hang[e.id] = h; Q.push(e); }
    };
    for (let qi = 0; qi < Q.length; qi++) {
      const a = Q[qi];
      for (const e of a.dep) consider(e);
      for (const e of a.tie) consider(e);
    }
    const un = els.filter((e) => e.st === 0 && !(hang[e.id] <= e.span));
    if (!un.length) return;
    const set = new Set(un), seen = new Set();
    let n = 0, M = 0;
    _p.set(0, 0, 0);
    for (const e0 of un) {
      if (seen.has(e0)) continue;
      // bonded together, in the order they connect, so each piece is one lump
      const comp = [e0];
      seen.add(e0);
      for (let i = 0; i < comp.length; i++) {
        const e = comp[i];
        for (const L of [e.tie, e.sup, e.dep]) for (const o of L) if (set.has(o) && !seen.has(o)) { seen.add(o); comp.push(o); }
      }
      for (let i = 0; i < comp.length; i += CLUSTER) {
        const chunk = comp.slice(i, i + CLUSTER);
        this._makePiece(plot, chunk, null, null, 0, null, chunk[0].label);
        n += chunk.length;
      }
      for (const e of comp) { const m = e.W.elements; _p.x += m[12] * e.mass; _p.y += m[13] * e.mass; _p.z += m[14] * e.mass; M += e.mass; }
    }
    if (M > 0) {
      _p.multiplyScalar(1 / M);
      this._ev('creak', clamp(M / 2000, 0.4, 1), _p);
      if (M > 1500) this._ev('rumble', clamp(M / 8000, 0.4, 1), _p);
    }
    if (n > 40 && this.g.hud && this.time - (plot.collapseT || -9) > 6) { plot.collapseT = this.time; this.g.hud.toast(`💥 ${n} elements of the ${plot.name.toLowerCase()} came down`, 2200); }
    this.version++;
  }

  // ------------------------------------------------------------------ tools
  // the breaker's chisel struck at tip (s: the machine's size)
  blow(tip, s) {
    const pen = this.fine.sphere(tip.x, tip.y, tip.z, 0.1 + 0.06 * s, _hit);
    if (pen <= 0 || !_hit.item) return false;
    const e = _hit.item, n = _w.set(_hit.x, _hit.y, _hit.z);
    const k = this._outer(e, this._side(e, n));
    _p.copy(tip);
    if (k >= 0) { this._strip(e, k, n, _p); return true; }
    const before = e.dmg;
    e.dmg += (0.34 * Math.pow(s, 1.5) * 30e3 / e.S) * (0.75 + Math.random() * 0.5) * (e.cat === 'timber' ? 1.6 : 1);
    if (e.dmg >= 1) this._break(e, _u.copy(n).multiplyScalar(-0.5), 'blow');
    else if (Math.floor(e.dmg * 4) > Math.floor(before * 4)) this._hurt(e, _p, n);
    else this._ev('crack', 0.35, _p);
    return true;
  }

  // the standing element between the jaws at P (within r)
  inJaws(P, r) {
    const pen = this.fine.sphere(P.x, P.y, P.z, r, _hit);
    return pen > 0 && _hit.item && !_hit.item.st ? _hit.item : null;
  }

  // the crusher's jaws closed through e
  crush(e, P, s) {
    if (e.st) return;
    // skins burst off as the jaws close
    for (let k = 0; k < e.skins.length; k++) if (!(e.skin & (1 << k))) { e.skin |= 1 << k; this._show(e.si[k], false); this._chips(e.skins[k], e, P, null, e.skins[k].mass); }
    e.dmg += (1.2 * Math.pow(s, 1.4) * 40e3) / e.S;
    if (e.dmg >= 1) this._break(e, null, 'crush');
    else this._hurt(e, P, UP);
  }

  // how long the grapple has to keep squeezing to tear e out (Infinity: it is too strong for it)
  tearTime(e, s) {
    if (e.S > 160e3 * s * s) return Infinity;
    return 0.35 + e.S / (55e3 * s * s);
  }

  // torn out by the grapple: the piece comes away in the jaws
  tear(e) {
    if (e.st) return null;
    const pc = this._break(e, null, 'tear');
    if (pc) this._ev(e.cat === 'timber' ? 'snap' : e.cat === 'metal' ? 'metal' : 'crumble', clamp(e.mass / 150, 0.4, 1), pc.c0);
    this._msg(`${e.label} torn out · ${Math.round(e.mass)} kg`);
    return pc;
  }

  // ------------------------------------------------------------------ rebar
  _tangle(x, y, z) {
    if (!this._tmesh) {
      const part = this.kit.get('tangle|1.2');
      this._tmesh = new THREE.InstancedMesh(part.geo, part.mat, 48);
      this._tmesh.count = 0;
      this._tmesh.castShadow = true;
      this._tmesh.frustumCulled = false;
      this._tmesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this._tfree = Array.from({ length: 48 }, (_, i) => 47 - i);
      this.scene.add(this._tmesh);
    }
    if (!this._tfree.length) { const old = this.pieces.find((p) => p.tangle && !p.prop.held); if (!old) return null; this._removePiece(old); }
    const def = { key: 'tangle', type: 'dmetal', mass: 40, shapes: [{ type: 'box', half: [0.55, 0.13, 0.42] }], radius: 0.8, friction: 0.8, restitution: 0.02, linDamp: 0.1, angDamp: 0.4, volume: 0.02, label: 'Rebar tangle', steel: true, knock: true };
    _q.setFromEuler(_e.set(Math.random() * 0.4, Math.random() * Math.PI * 2, Math.random() * 0.4));
    const prop = this.ph.addProp(def, x, y, z, _q, { demo: null });
    const pc = { plot: null, els: [], skins: [], prop, insts: [], sinst: new Map(), M: 40, cat: 'metal', label: 'Rebar tangle', R: 0.8, crumble: false, rebar: 0, c0: new THREE.Vector3(x, y, z), vx: 0, vy: 0, vz: 0, cracks: 0, synced: false, skip: null, born: this.time, tangle: true, slot: -1 };
    prop.user.demo = pc;
    this._tangleSlot(pc, true);
    this.pieces.push(pc);
    return pc;
  }

  _tangleSlot(pc, on) {
    const T = this._tmesh;
    if (on) {
      pc.slot = this._tfree.pop();
      T.count = Math.max(T.count, pc.slot + 1);
    } else if (pc.slot >= 0) {
      T.setMatrixAt(pc.slot, _m.makeScale(0, 0, 0));
      T.instanceMatrix.needsUpdate = true;
      this._tfree.push(pc.slot);
      pc.slot = -1;
    }
  }

  // ------------------------------------------------------------------ skips
  _skips(list, saved) {
    const L = 5.4, W = 2.3, H = 1.55;
    list.forEach((d, i) => {
      const col = SKIP_COL[d.cat] || SKIP_COL.mixed;
      const y = this.t.heightAt(d.x, d.z) + 0.14;
      const geo = skipGeometry(L, W, H, col);
      const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
      mesh.position.set(d.x, y, d.z);
      mesh.rotation.y = d.ry || 0;
      mesh.castShadow = mesh.receiveShadow = true;
      // the stencilled sign on both long sides
      const tex = skipLabel(WASTE[d.cat] || 'MIXED', col);
      const lm = new THREE.MeshLambertMaterial({ map: tex, transparent: false });
      for (const s of [-1, 1]) {
        const pl = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.65), lm);
        // on the panel, clear of the ribs, leaning out with the side
        pl.position.set(s * (W / 2 - 0.06 + 0.085), H * 0.58 + 0.06, 0);
        pl.rotation.set(0, (s * Math.PI) / 2, 0);
        pl.rotateX(Math.atan2(0.12, H));
        mesh.add(pl);
      }
      this.scene.add(mesh);
      // walls and floor for the machine and the props
      const c = Math.cos(d.ry || 0), sn = Math.sin(d.ry || 0), items = [];
      const box = (lx, ly, lz, hx, hy, hz) => {
        const it = this.st.add({ kind: 'box', x: d.x + lx * c + lz * sn, y: y + ly, z: d.z - lx * sn + lz * c, hx, hy, hz, ry: d.ry || 0, tag: 'skip' });
        this.ph.refreshStatic(it);
        items.push(it);
      };
      box(0, 0.06, 0, W / 2 - 0.1, 0.07, L / 2);
      for (const s of [-1, 1]) { box(s * (W / 2 - 0.03), H / 2 + 0.06, 0, 0.04, H / 2, L / 2); box(0, H / 2 + 0.06, s * (L / 2 - 0.03), W / 2, H / 2, 0.04); }
      const sv = saved && saved[i];
      this.skips.push({ d, cat: d.cat, col, mesh, items, x: d.x, y, z: d.z, c, s: sn, L, W, H, kg: sv ? sv[0] : 0, n: sv ? sv[1] : 0, cap: 7000, fullT: 0 });
    });
  }

  _inSkip(sk, p) {
    const dx = p.x - sk.x, dz = p.z - sk.z;
    const lx = dx * sk.c - dz * sk.s, lz = dx * sk.s + dz * sk.c;
    return Math.abs(lx) < sk.W / 2 && Math.abs(lz) < sk.L / 2 && p.y > sk.y && p.y < sk.y + sk.H + 1.2;
  }

  _skipCheck() {
    for (const pc of this.pieces) {
      if (pc.skip || pc.prop.held) continue;
      const b = pc.prop.body, v = b.linvel();
      if (v.x * v.x + v.y * v.y + v.z * v.z > 0.6) continue;
      const c = b.worldCom();
      for (const sk of this.skips) {
        if (!this._inSkip(sk, c)) continue;
        pc.skip = sk;
        sk.kg += pc.M; sk.n++;
        this.stats.kg[pc.cat] = (this.stats.kg[pc.cat] || 0) + pc.M;
        const ok = pc.cat === sk.cat;
        if (ok) this.stats.sorted++; else this.stats.wrong++;
        this._msg(ok ? `✔ ${pc.label} → ${WASTE[sk.cat]} skip · ${Math.round(pc.M)} kg` : `✘ ${pc.label} is ${WASTE[pc.cat].toLowerCase()} waste - that's the ${WASTE[sk.cat]} skip`, 3);
        break;
      }
    }
    for (const sk of this.skips) {
      if (sk.kg < sk.cap) { sk.fullT = 0; continue; }
      sk.fullT += 0.4;
      if (sk.fullT === 0.4 && this.g.hud) this.g.hud.toast(`🚛 The ${WASTE[sk.cat]} skip is full - the skip lorry is on its way`, 2600);
      if (sk.fullT > 8) this._swap(sk);
    }
  }

  // the skip lorry takes the full one away and leaves an empty one
  _swap(sk) {
    for (const pc of this.pieces.slice()) if (pc.skip === sk && !pc.prop.held) this._removePiece(pc);
    sk.kg = 0; sk.n = 0; sk.fullT = 0;
    this.stats.swaps++;
    if (this.g.hud) this.g.hud.toast(`🚛 Empty ${WASTE[sk.cat]} skip dropped off (${this.stats.swaps} swapped so far)`, 2600);
    this.version++;
  }

  // pieces loaded on the lorry go with it
  deliver(inBody) {
    let n = 0;
    for (const pc of this.pieces.slice()) {
      if (pc.prop.held) continue;
      const c = pc.prop.body.worldCom();
      if (!inBody(c.x, c.y, c.z)) continue;
      if (!pc.skip) this.stats.kg[pc.cat] = (this.stats.kg[pc.cat] || 0) + pc.M;
      this.stats.out += pc.M;
      this._removePiece(pc);
      n++;
    }
    if (n) this.version++;
    return n;
  }

  // ------------------------------------------------------------------ plots coming round again
  _plotCheck() {
    const ex = this.g.ex;
    for (const pl of this.plots) {
      let left = 0;
      for (const e of pl.els) if (e.st === 0) left += e.mass;
      pl.left = left / pl.mass0;
      if (!pl.done && pl.left < 0.03) {
        pl.done = true; pl.doneT = 0;
        this.stats.cleared++;
        if (this.g.hud) this.g.hud.toast(`🏁 Plot ${pl.i + 1} is down: the ${pl.name.toLowerCase()} is gone. A new job will be set out on it soon.`, 4000);
      }
      if (!pl.done) continue;
      pl.doneT += 1;
      const far = !ex || Math.hypot(ex.p.x - pl.d.x, ex.p.z - pl.d.z) > Math.hypot(pl.P.hx, pl.P.hz) + 8;
      if (pl.doneT > 40 && far) this._rebuild(pl);
    }
  }

  _rebuild(pl) {
    for (const e of pl.els) if (e.st === 0) { this._unfix(e); e.st = 2; }
    // debris lying on the plot is cleared away with it
    const c = Math.cos(pl.d.ry || 0), s = Math.sin(pl.d.ry || 0);
    for (const pc of this.pieces.slice()) {
      if (pc.prop.held) continue;
      const p = pc.prop.body.translation(), dx = p.x - pl.d.x, dz = p.z - pl.d.z;
      if (Math.abs(dx * c - dz * s) < pl.P.hx + 1 && Math.abs(dx * s + dz * c) < pl.P.hz + 1) this._removePiece(pc);
    }
    this._resetGround(pl);
    pl.retired = true;
    if (this.pieces.some((q) => q.plot === pl)) this.retired.push(pl); else this._disposePlot(pl);
    const list = SIZES[pl.d.size] || SIZES.house, rng = new RNG(`${this.g.seed}:demokind:${pl.i}:${pl.gen + 1}`);
    const np = this._plot(pl.i, pl.d, pl.gen + 1, rng.pick(list));
    this.plots[pl.i] = np;
    if (this.g.hud) this.g.hud.toast(`🏗️ New job on plot ${pl.i + 1}: ${np.name.toLowerCase()} to come down`, 3500);
    this.version++;
  }

  _disposePlot(pl) {
    for (const m of pl.batches) { this.scene.remove(m); m.dispose(); }
    pl.batches.length = 0;
    const i = this.retired.indexOf(pl);
    if (i >= 0) this.retired.splice(i, 1);
  }

  // the slab under the building as it was before: rubble off, the concrete back
  _resetGround(pl) {
    const t = this.t, c = Math.cos(pl.d.ry || 0), s = Math.sin(pl.d.ry || 0), hx = pl.P.hx, hz = pl.P.hz, R = Math.hypot(hx, hz);
    const i0 = Math.max(0, Math.floor((pl.d.x - R + t.half) / t.cell)), i1 = Math.min(t.N, Math.ceil((pl.d.x + R + t.half) / t.cell));
    const j0 = Math.max(0, Math.floor((pl.d.z - R + t.half) / t.cell)), j1 = Math.min(t.N, Math.ceil((pl.d.z + R + t.half) / t.cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dx = t.wx(i) - pl.d.x, dz = t.wz(j) - pl.d.z;
      if (Math.abs(dx * c - dz * s) > hx || Math.abs(dx * s + dz * c) > hz) continue;
      const k = t.idx(i, j);
      t.loose[k] = 0;
      t.h[k] = pl.y;
      t.crust[k] = 0.28;
    }
    t.markDirty(i0, j0, i1, j1);
  }

  // ------------------------------------------------------------------ the frame and the step
  step(dt) {
    this.time += dt;
    if (this.msgT > 0) this.msgT -= dt;
    for (const e of this.hot) {
      e.hot = false;
      if (e.st || e.acc <= 0) { e.acc = 0; continue; }
      const inv = 1 / e.acc, F = e.acc / dt;
      const n = _v.set(e.nx * inv, e.ny * inv, e.nz * inv), l = n.length();
      if (l > 1e-6) n.multiplyScalar(1 / l); else n.set(0, 1, 0);
      const p = _u.set(e.px * inv, e.py * inv, e.pz * inv);
      e.acc = e.nx = e.ny = e.nz = e.px = e.py = e.pz = 0;
      this._load(e, F, n.clone(), p.clone(), dt);
    }
    this.hot.length = 0;
    for (const pl of this.plots) if (pl.dirty && (pl.settleT -= dt) <= 0) { pl.dirty = false; this._settle(pl); }
    // pieces landing: a sudden change of velocity is a knock
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const pc = this.pieces[i];
      if (!pc) continue;
      const b = pc.prop.body;
      if (b.isSleeping()) { pc.vx = pc.vy = pc.vz = 0; continue; }
      const v = b.linvel(), dv = Math.hypot(v.x - pc.vx, v.y - pc.vy, v.z - pc.vz);
      pc.vx = v.x; pc.vy = v.y; pc.vz = v.z;
      if (dv > 2 && !pc.prop.held && this.time - pc.born > 0.05) this._impact(pc, dv);
    }
    if (this._wake.length) {
      const W = this._wake;
      for (const pr of this.ph.props) {
        if (pr.sunk || !pr.body.isSleeping()) continue;
        const p = pr.body.translation();
        for (let k = 0; k < W.length; k += 3) if (Math.abs(p.x - W[k]) < W[k + 2] + pr.radius && Math.abs(p.z - W[k + 1]) < W[k + 2] + pr.radius) { pr.body.wakeUp(); break; }
      }
      W.length = 0;
    }
    if ((this._skipT -= dt) <= 0) { this._skipT = 0.4; this._skipCheck(); }
    if ((this._plotT -= dt) <= 0) { this._plotT = 1; this._plotCheck(); }
  }

  update() {
    for (const pc of this.pieces) {
      const b = pc.prop.body, sleeping = b.isSleeping();
      if (sleeping && pc.synced) continue;
      const p = b.translation(), r = b.rotation();
      _m.compose(_v.set(p.x, p.y, p.z), _q.set(r.x, r.y, r.z, r.w), ONE);
      if (pc.tangle) {
        if (pc.slot >= 0) { this._tmesh.setMatrixAt(pc.slot, _m); this._tmesh.instanceMatrix.needsUpdate = true; }
      } else for (const it of pc.insts) it.m.setMatrixAt(it.id, _m2.multiplyMatrices(_m, it.L));
      pc.synced = sleeping;
      // the plot's bounds take in what has moved off it
      const S = pc.plot && pc.plot.sphere;
      if (S) { const d = Math.hypot(p.x - S.center.x, p.y - S.center.y, p.z - S.center.z) + pc.R; if (d > S.radius) S.radius = d; }
    }
  }

  // ------------------------------------------------------------------ for the HUD, the map, the sound
  _msg(text, t = 2.4) { this.msg = text; this.msgT = t; }
  get hint() {
    if (this.msgT > 0) return this.msg;
    return '';
  }

  _ev(type, g, p) {
    const A = this.audio.events;
    if (A.length < 24) A.push({ type, g, x: p.x, y: p.y, z: p.z });
  }

  // the plot nearest the machine, how far it is down
  nearest(x, z) {
    let best = null, bd = 1e9;
    for (const pl of this.plots) { const d = Math.hypot(pl.d.x - x, pl.d.z - z); if (d < bd) { bd = d; best = pl; } }
    return best ? { plot: best, d: bd, pct: Math.round((1 - best.left) * 100) } : null;
  }

  // footprints for the ground decoration and the site map
  footprints() {
    return this.plots.map((pl) => { const c = Math.cos(pl.d.ry || 0), s = Math.sin(pl.d.ry || 0); return { box: true, x: pl.d.x, z: pl.d.z, y0: pl.y - 1, hx: pl.P.hx, hz: pl.P.hz, c, s, R: Math.hypot(pl.P.hx, pl.P.hz) }; });
  }

  // ------------------------------------------------------------------ saves
  serialize() {
    const r3 = (v) => Math.round(v * 1000) / 1000, r5 = (v) => Math.round(v * 1e5) / 1e5;
    const plots = this.plots.map((pl) => {
      const gone = [], sk = [];
      let run = null;
      for (const e of pl.els) {
        if (e.st !== 0) { if (run && run[0] + run[1] === e.id) run[1]++; else gone.push((run = [e.id, 1])); } else if (e.skin) sk.push(e.id, e.skin);
      }
      return { g: pl.gen, k: pl.kind, gone: gone.flat(), sk };
    });
    const pieces = [];
    for (const pc of this.pieces) {
      if (pc.plot && pc.plot.retired) continue;
      const b = pc.prop.body, p = b.translation(), r = b.rotation();
      pieces.push({
        pl: pc.plot ? pc.plot.i : -1, e: pc.els.map((e) => e.id), m: pc.els.map((e) => e.skin), s: pc.skins.map((o) => [o.e.id, o.k]).flat(), t: pc.tangle ? 1 : 0,
        p: [r3(p.x), r3(p.y), r3(p.z)], q: [r5(r.x), r5(r.y), r5(r.z), r5(r.w)], k: pc.skip ? 1 : 0,
      });
    }
    return { v: 1, plots, pieces, stats: this.stats, skips: this.skips.map((s) => [Math.round(s.kg), s.n]) };
  }

  _restorePlot(pl, s) {
    const g = s.gone || [];
    for (let i = 0; i < g.length; i += 2) for (let id = g[i]; id < g[i] + g[i + 1]; id++) {
      const e = pl.els[id];
      if (!e) continue;
      this._unfix(e);
      e.st = 2;
      this._show(e.ci, false);
      for (const L of e.si) this._show(L, false);
    }
    const sk = s.sk || [];
    for (let i = 0; i < sk.length; i += 2) {
      const e = pl.els[sk[i]];
      if (!e) continue;
      e.skin = sk[i + 1];
      e.skins.forEach((_, k) => { if (e.skin & (1 << k)) this._show(e.si[k], false); });
    }
    this._wake.length = 0;
  }

  _restorePiece(r) {
    let pc = null;
    if (r.t) pc = this._tangle(r.p[0], r.p[1], r.p[2]);
    else {
      const pl = this.plots[r.pl];
      if (!pl) return;
      const els = r.e.map((id) => pl.els[id]).filter(Boolean);
      els.forEach((e, j) => { e.skin = r.m[j] || 0; });
      const skins = [];
      for (let i = 0; i < (r.s || []).length; i += 2) { const e = pl.els[r.s[i]]; if (e) skins.push({ e, k: r.s[i + 1] }); }
      if (skins.length) {
        const { e, k } = skins[0], s = e.skins[k];
        if (!s) return;
        this._skinPieceAt(e, k);
        pc = this.pieces[this.pieces.length - 1];
      } else if (els.length) pc = this._makePiece(pl, els, null, null, 0, null, els[0].label);
    }
    if (!pc) return;
    const b = pc.prop.body;
    b.setTranslation({ x: r.p[0], y: r.p[1], z: r.p[2] }, false);
    b.setRotation({ x: r.q[0], y: r.q[1], z: r.q[2], w: r.q[3] }, false);
    b.sleep();
    if (r.k) pc.skip = this.skips.find((sk) => this._inSkip(sk, b.translation())) || null;
    this._wake.length = 0;
  }

  _skinPieceAt(e, k) { this._skinPiece(e, k, null); }

  dispose() {
    for (const pl of [...this.plots, ...this.retired]) for (const m of pl.batches) { this.scene.remove(m); m.dispose(); }
    for (const sk of this.skips) { this.scene.remove(sk.mesh); sk.mesh.geometry.dispose(); }
    if (this._tmesh) { this.scene.remove(this._tmesh); this._tmesh.dispose(); }
    this.kit.dispose();
    if (this.st.fine === this.fine) this.st.fine = null;
  }
}

const _box3 = new THREE.Box3();
