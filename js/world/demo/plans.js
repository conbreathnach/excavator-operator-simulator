// The buildings of the demolition yard, element by element. A building is a list of elements: a
// cell of brickwork, a stud bay, a joist strip, a truss, a roof bay, a column, a slab panel, a window,
// a bath... Each element has a frame (in the building's space), a collision box, the parts it is
// made of (its core and the skins on either face, stripped outermost first), how strong it is, and
// what holds it up: `sup` (what it rests on or hangs from; `need` of them must stand) and `tie`
// (neighbours it is bonded to, which can carry it across a gap of up to `span` elements). Masonry
// resting on masonry that is itself hanging hangs as far out as what it rests on.
// Everything is laid out from the seed, so a save only has to say which elements are gone.
import * as THREE from 'three';
import { RNG } from '../../core/rng.js';
import { lightsOf } from './kit.js';

const ONE = new THREE.Vector3(1, 1, 1);
const _e = new THREE.Euler(), _q = new THREE.Quaternion(), _p = new THREE.Vector3();
const f4 = (v) => (typeof v === 'number' ? String(+v.toFixed(4)) : v);
export const key = (...a) => a.map(f4).join('|');
const mod = (a, m) => ((a % m) + m) % m;

export function frame(x, y, z, ry = 0, rx = 0, rz = 0) {
  _e.set(rx, ry, rz, 'YXZ');
  return new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromEuler(_e), ONE);
}
// a part placed in an element's frame, painted c (an instance colour)
const L = (p, pos = null, c = null, rot = null) => ({ p, m: pos || rot ? frame(pos ? pos[0] : 0, pos ? pos[1] : 0, pos ? pos[2] : 0, rot ? rot[1] : 0, rot ? rot[0] : 0, rot ? rot[2] : 0) : null, c });
// a building-space frame on one side of a rectangular plan: u along the side (local x), y up,
// n out from the centre of the plan (local z points outwards)
function sideFrame(ry, u, y, n, rx = 0) {
  const c = Math.cos(ry), s = Math.sin(ry);
  return frame(u * c + n * s, y, -u * s + n * c, ry, rx);
}
const SIDE = { front: 0, right: Math.PI / 2, back: Math.PI, left: -Math.PI / 2 };

export class Plan {
  constructor(kind, seed) {
    this.kind = kind;
    this.rng = new RNG(seed + ':' + kind);
    this.els = [];
    this.hx = 5; this.hz = 5; // footprint half extents (the slab)
    this.name = kind;
  }
  add(o) {
    const e = Object.assign({
      id: this.els.length, type: 'wall', label: 'Wall', mat: 'masonry', S: 30e3, T: 0.6, mass: 50, cat: 'inert',
      ax: 2, core: [], skins: [], sup: [], need: 1, tie: [], span: 0, ground: false, weak: false, crumble: false,
    }, o);
    if (!e.box) e.box = [{ c: e.bc || [0, 0, 0], h: e.h, r: null }];
    this.els.push(e);
    return e;
  }
  tie(a, b) { if (a && b && a !== b && !a.tie.includes(b)) { a.tie.push(b); b.tie.push(a); } }
}

// ------------------------------------------------------------------------- wall runs
// rows of cells along a run from a to b on a grid of pitch g (lines at A + k g), with holes cut out
function cellsOf(a, b, A, g, rows, holes) {
  return rows.map(([y0, y1]) => {
    let iv = [[a, b]];
    for (const h of holes) {
      if (h.y1 <= y0 + 1e-6 || h.y0 >= y1 - 1e-6) continue;
      const nx = [];
      for (const [p, q] of iv) {
        if (h.u1 <= p + 1e-6 || h.u0 >= q - 1e-6) { nx.push([p, q]); continue; }
        if (h.u0 > p + 0.02) nx.push([p, h.u0]);
        if (h.u1 < q - 0.02) nx.push([h.u1, q]);
      }
      iv = nx;
    }
    const row = [];
    for (const [p, q] of iv) {
      for (let k = Math.floor((p - A) / g + 1e-6); A + k * g < q - 1e-6; k++) {
        const u0 = Math.max(p, A + k * g), u1 = Math.min(q, A + (k + 1) * g);
        if (u1 - u0 < 0.03) continue;
        row.push({ u0, u1, y0, y1, tri: 0, cl: Math.abs(u0 - p) < 1e-6, cr: Math.abs(u1 - q) < 1e-6 });
      }
    }
    return row;
  });
}
// the stepped triangle of a gable: full cells, with a right-angled filler at each end of a row
function gableCells(A, B, g, ye, rh, K, holes) {
  const out = [];
  for (let k = 0; k < K; k++) {
    const y0 = ye + k * rh, y1 = y0 + rh, fa = A + (k + 1) * g, fb = B - (k + 1) * g, row = [];
    row.push({ u0: A + k * g, u1: fa, y0, y1, tri: 1, cl: true, cr: true });
    if (fb > fa + 0.02) row.push(...cellsOf(fa, fb, A, g, [[y0, y1]], holes)[0]);
    row.push({ u0: fb, u1: B - k * g, y0, y1, tri: -1, cl: true, cr: true });
    out.push(row);
  }
  return out;
}
// build a run: o = { ry, n, t, a, b, A, g, rows, holes, gable: {A, B, ye, rh, K}, cell(c) -> props, span, base }
function run(P, o) {
  const R = { ry: o.ry, n: o.n, rows: [], all: [], carriers: [] };
  const rows = cellsOf(o.a, o.b, o.A, o.g, o.rows, o.holes || []);
  if (o.gable) rows.push(...gableCells(o.gable.A, o.gable.B, o.g, o.gable.ye, o.gable.rh, o.gable.K, o.holes || []));
  for (const row of rows) {
    const out = [];
    for (const c of row) {
      const pr = o.cell(c);
      if (!pr) continue;
      const w = c.u1 - c.u0, h = c.y1 - c.y0;
      const e = P.add({ m: sideFrame(o.ry, (c.u0 + c.u1) / 2, (c.y0 + c.y1) / 2, o.n), h: [w / 2, h / 2, o.t / 2], span: o.span ?? (pr.crumble ? 1 : 2), ...pr });
      Object.assign(e, { u0: c.u0, u1: c.u1, y0: c.y0, y1: c.y1, tri: c.tri, run: R });
      if (c.tri) e.mass *= 0.5;
      if (c.y0 < (o.groundY ?? 0) + 0.01) { if (o.base) e.sup.push(...o.base(e)); else e.ground = true; }
      out.push(e);
    }
    R.rows.push(out);
    R.all.push(...out);
  }
  return R;
}
// rest each cell on the cells below it (or on a lintel / door head over a hole) and bond it to the
// cells either side
function link(P, R) {
  const rows = R.rows;
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    row.sort((a, b) => a.u0 - b.u0);
    for (let i = 0; i < row.length; i++) {
      const e = row[i];
      if (i > 0 && Math.abs(row[i - 1].u1 - e.u0) < 0.01) P.tie(row[i - 1], e);
      if (e.ground || e.y0 < 0.01) continue;
      for (let s = r - 1; s >= 0; s--) {
        const below = rows[s].filter((b) => Math.abs(b.y1 - e.y0) < 0.01 && Math.min(b.u1, e.u1) - Math.max(b.u0, e.u0) > 0.01);
        if (below.length) { e.sup.push(...below); break; }
      }
      for (const cr of R.carriers) if (Math.abs(cr.ytop - e.y0) < 0.01 && Math.min(cr.u1, e.u1) - Math.max(cr.u0, e.u0) > 0.01) e.sup.push(cr.el);
    }
  }
}
const at = (R, u, y) => R.all.filter((e) => u >= e.u0 - 1e-3 && u <= e.u1 + 1e-3 && y >= e.y0 - 1e-3 && y <= e.y1 + 1e-3);
const along = (R, u0, u1, y) => R.all.filter((e) => Math.min(u1, e.u1) - Math.max(u0, e.u0) > 0.01 && y >= e.y0 - 1e-3 && y <= e.y1 + 1e-3);
const pos = (e) => new THREE.Vector3().setFromMatrixPosition(e.m);

// ------------------------------------------------------------------------- shared pieces
const PAINT = [0xf3ecd8, 0xeee7d2, 0xe4ead9, 0xdfe7ec, 0xf1e1d6, 0xe9e2c8, 0xd8e3d5, 0xe8e8e4, 0xd7dde6, 0xf2e6c4, 0xece3ea, 0xffffff];
const CARPET = [0x6b5a4c, 0x7d7468, 0x4f5a63, 0x8a6f5a, 0x5f6b55, 0x9a8f80, 0x6e4e4a];

// a window in its hole: the frame and sashes (core), the panes (a glass skin), sill board inside
function windowEl(P, ry, n, hl, o) {
  const w = hl.u1 - hl.u0, top = hl.y1, bot = hl.y0 + (o.sill ? 0.075 : 0), h = top - bot;
  const lights = lightsOf(w, h, hl.style);
  const e = P.add({
    type: 'window', label: 'Window', mat: 'fit', S: 7e3, T: 0.3, mass: w * h * 22, cat: 'mixed', weak: true,
    m: sideFrame(ry, (hl.u0 + hl.u1) / 2, (bot + top) / 2, n), h: [w / 2, h / 2, 0.04],
    core: [L(key('win', w, h, hl.style), null, o.frameC)],
    skins: [{ side: 0, kind: 'glass', S: 1.1e3, T: 0.1, cat: 'inert', mass: w * h * 20, label: 'Glass', L: lights.map((l) => L(key('glass', l.w, l.h), [l.x, l.y, 0])) }],
  });
  if (o.board) e.core.push(L(key('wboard', w + 0.1, o.board), [0, -h / 2 + 0.011 - (o.sill ? 0.075 : 0), -0.04 - o.board / 2 + 0.03]));
  for (const t of o.trim || []) e.core.push(t(w, h));
  return e;
}
// a door set: frame, leaf and its furniture, with a glazed sidelight beside it when there is room
function doorEl(P, ry, n, hl, o) {
  const w = hl.u1 - hl.u0, h = hl.y1 - hl.y0, lw = Math.min(0.82, w - 0.12), fw = lw + 0.12, side = w - fw;
  const dx = -w / 2 + fw / 2;
  const core = [L(key('dframe', lw, h - 0.06), [dx, -0.03, 0], o.frameC), L(key('dleaf', lw, h - 0.07, o.style), [dx, -0.035, 0.01], o.leafC), L(key('dhw', lw, h - 0.07, o.style), [dx, -0.035, 0.01])];
  const skins = [];
  if (side > 0.2) {
    core.push(L(key('win', side, h, 'c1'), [w / 2 - side / 2, 0, 0], o.frameC));
    const l = lightsOf(side, h, 'c1')[0];
    skins.push({ side: 0, kind: 'glass', S: 1.1e3, T: 0.1, cat: 'inert', mass: side * h * 20, label: 'Glass', L: [L(key('glass', l.w, l.h), [w / 2 - side / 2 + l.x, l.y, 0])] });
  }
  return P.add({
    type: 'door', label: o.label || 'Door', mat: 'fit', S: 8e3, T: 0.4, mass: 45 + side * 30, cat: o.style === 'int' ? 'timber' : 'mixed', weak: true,
    m: sideFrame(ry, (hl.u0 + hl.u1) / 2, (hl.y0 + hl.y1) / 2, n), h: [w / 2, h / 2, 0.05], core, skins, ground: hl.y0 < 0.01,
  });
}
// a chimney: a column of masonry from the ground up through the roof, plastered where it passes
// through rooms, with its flaunching and pots on top
function chimney(P, x, z, w, d, top, o) {
  const n = Math.ceil(top / 0.45), out = [];
  for (let r = 0; r < n; r++) {
    const y0 = r * 0.45, last = r === n - 1;
    const skins = [];
    if (y0 + 0.45 <= o.plasterTo + 1e-3) for (const s of [1, -1]) skins.push({ side: s, kind: 'crumble', S: 4e3, T: 0.3, cat: 'gypsum', mass: w * 0.45 * 0.013 * 1200, label: 'Plaster', L: [L(key('board', w, 0.45, 0.013, 'plaster'), [0, 0, s * (d / 2 + 0.0065)], o.paint(y0, s))] });
    const core = [L(key('chim', w, 0.45, d, last ? 1 : 0, o.mat), null, o.col)];
    if (last) {
      core.push(L(key('flaunch', w + 0.04, d + 0.04), [0, 0.225, 0]));
      core.push(L('pot', [-w / 4, 0.27, 0]), L('pot', [w / 4, 0.27, 0]));
    }
    const e = P.add({ type: 'chimney', label: 'Chimney', mat: 'masonry', S: 40e3, T: 0.7, mass: w * d * 0.45 * 1300, cat: 'inert', crumble: true, m: frame(x, y0 + 0.225, z), h: [w / 2, 0.225, d / 2], core, skins, span: 0 });
    if (r === 0) e.ground = true; else e.sup.push(out[r - 1]);
    e.y0 = y0; e.y1 = y0 + 0.45;
    out.push(e);
  }
  return out;
}

// ------------------------------------------------------------------------- an Irish two-storey house
// 9.45 x 8.1 m, cavity walls (brick or rendered block outside, block inside, PIR in the cavity),
// block spine wall, timber first floor, stud partitions, trussed roof in concrete tiles or slate,
// a chimney up through the middle, and everything inside: wiring, sockets, radiators, the
// kitchen, the bathroom, the hot press, the boiler, the stairs
function irish(P, rng, o) {
  const g = 0.675, rh = 0.45, W = 14 * g, D = 12 * g, hw = W / 2, hd = D / 2, TAN = rh / g, TH = Math.atan(TAN);
  const render = !!o.render, scheme = rng.pick(['red', 'buff', 'brown', 'red']);
  const rcol = rng.pick([0xf1ead8, 0xe8e2d0, 0xdcd8cc, 0xf0e2b8, 0xe9d6c0, 0xd9dde0, 0xefe9e1]);
  const winC = rng.pick([0xffffff, 0xffffff, 0xffffff, 0x5a3a24, 0x3a3d40]);
  const doorC = rng.pick([0x8a1f1f, 0x1f3d6b, 0x2f5a35, 0x222222, 0xc9a227, 0xf4f4f0, 0x6b2c5a]);
  const roof = rng.pick(['tile', 'tile', 'slate']), roofC = roof === 'slate' ? 0x4a4f55 : rng.pick([0x5c5c5c, 0x4a3b34, 0x6e4a3a, 0x3f4245]);
  const gutC = rng.pick([0x222222, 0x222222, 0xf2f2f0, 0x6b4a36]);
  P.hx = hw + 1.2; P.hz = hd + 2.4;
  P.name = render ? 'Rendered two-storey house' : 'Brick two-storey house';
  const room = {}, pick = (a) => a[Math.floor(rng.next() * a.length)];
  for (const k of ['living', 'sitting', 'kitchen', 'utility', 'hall', 'bed1', 'bed2', 'bed3', 'bath', 'landing']) room[k] = pick(PAINT);
  room.bath = 0xf4f4f2;
  const roomAt = (x, z, y) => {
    if (y < 2.6) {
      if (z > 0) return x < -0.75 ? room.living : x > 1.45 ? room.sitting : room.hall;
      return x < -2 ? room.utility : room.kitchen;
    }
    if (z > 0) return x < -0.75 ? room.bed1 : x > 1.45 ? room.bed2 : room.landing;
    return x < -1.4 ? room.bath : room.bed3;
  };
  const wxz = (ry, u, n) => [u * Math.cos(ry) + n * Math.sin(ry), -u * Math.sin(ry) + n * Math.cos(ry)];

  // --- openings, in each side's own u (front: x, back: -x, right: -z, left: z)
  const H = { front: [], back: [], left: [], right: [] };
  const hole = (side, u0, u1, y0, y1, kind, style) => H[side].push({ u0, u1, y0, y1, kind, style });
  hole('front', -g, g, 0, 2.1, 'door', 'front');
  hole('front', -5 * g, -3 * g, 0.9, 2.1, 'win', 'c2'); hole('front', 3 * g, 5 * g, 0.9, 2.1, 'win', 'c2');
  hole('front', -5 * g, -3 * g, 3.6, 4.8, 'win', 'c2'); hole('front', 3 * g, 5 * g, 3.6, 4.8, 'win', 'c2');
  hole('front', -g / 2, g / 2, 3.6, 4.8, 'win', 'c1');
  hole('back', -4 * g, -2 * g, 0.9, 2.1, 'win', 'c2');
  hole('back', -g, g, 0, 2.1, 'door', 'glaz');
  hole('back', 4 * g, 5 * g, 1.35, 2.1, 'win', 'c1');
  hole('back', 4 * g, 5 * g, 4.05, 4.8, 'win', 'top');
  hole('back', -4 * g, -2 * g, 3.6, 4.8, 'win', 'c2');
  hole('right', 3 * g, 4 * g, 0.9, 2.1, 'win', 'c1');
  const rows = [];
  for (let r = 0; r < 12; r++) rows.push([r * rh, (r + 1) * rh]);

  // --- the two leaves of each wall
  const half = { front: hd, back: hd, left: hw, right: hw };
  const leaves = {};
  for (const sk of ['front', 'back', 'left', 'right']) {
    const ry = SIDE[sk], hf = half[sk], long = sk === 'front' || sk === 'back';
    const A = long ? -hw : -hd, gable = long ? null : { A: -hd, B: hd, ye: 12 * rh, rh, K: 6 };
    const nO = hf - 0.05125, nI = hf - 0.2525;
    const outer = run(P, {
      ry, n: nO, t: render ? 0.12 : 0.1025, a: long ? -hw : -hd + 0.1025, b: long ? hw : hd - 0.1025, A, g, rows, holes: H[sk], gable,
      cell: (c) => {
        const w = c.u1 - c.u0, h = c.y1 - c.y0, clip = (c.cl ? 1 : 0) | (c.cr ? 2 : 0);
        if (render) {
          const ph = mod(c.u0 - A, 0.45);
          return {
            type: 'block', label: 'Rendered blockwork', mat: 'masonry', S: 32e3, T: 0.6, cat: 'inert', crumble: true, mass: w * h * 0.1 * 2000,
            core: [L(key('block', w, h, ph, 0.1, c.tri))],
            skins: [{ side: 1, kind: 'crumble', S: 9e3, T: 0.3, cat: 'inert', mass: w * h * 0.02 * 1800 * (c.tri ? 0.5 : 1), label: 'Render', L: [L(c.tri ? key('gtri', w, h, c.tri, 0.02, 'render') : key('board', w, h, 0.02, 'render'), [0, 0, 0.06], rcol)] }],
          };
        }
        return {
          type: 'brick', label: 'Brickwork', mat: 'masonry', S: 28e3, T: 0.6, cat: 'inert', crumble: true, mass: w * h * 0.1025 * 1900,
          core: [L(key('brick', w, h, mod(c.u0 - A, 0.225), clip, scheme, c.tri))],
        };
      },
    });
    const inner = run(P, {
      ry, n: nI, t: 0.1, a: long ? -(hw - 0.2025) : -(hd - 0.3025), b: long ? hw - 0.2025 : hd - 0.3025, A, g, rows, holes: H[sk], gable,
      cell: (c) => {
        const w = c.u1 - c.u0, h = c.y1 - c.y0, ph = mod(c.u0 - A, 0.45);
        const core = [L(key('block', w, h, ph, 0.1, c.tri))];
        if (!c.tri) for (const tx of w > 0.4 ? [-w / 4, w / 4] : [0]) core.push(L(key('tie', 0.2), [tx, h / 2 - 0.08, 0.1]));
        const skins = [];
        const [x, z] = wxz(ry, (c.u0 + c.u1) / 2, nI);
        if (c.y1 <= 5.4 + 1e-3) {
          const pl = [L(key('board', w, h, 0.013, 'plaster'), [0, 0, -0.0565], roomAt(x * 0.97, z * 0.97, c.y0))];
          skins.push({ side: -1, kind: 'crumble', S: 4e3, T: 0.3, cat: 'gypsum', mass: w * h * 0.013 * 1200, label: 'Plaster', L: pl });
        }
        if (!c.tri && c.y1 <= 5.4 + 1e-3) skins.push({ side: 1, kind: 'panel', S: 1.5e3, T: 0.2, cat: 'mixed', mass: w * h * 0.06 * 32, label: 'PIR insulation', L: [L(key('pir', w, h, 0.06), [0, 0, 0.08])] });
        if (Math.abs(c.y1 - 5.4) < 1e-3) core.push(L(key('plate', w, 0.1), [0, h / 2 + 0.0225, 0]));
        return { type: 'block', label: 'Blockwork', mat: 'masonry', S: 35e3, T: 0.6, cat: 'inert', crumble: true, mass: w * h * 0.1 * 2000, core, skins };
      },
    });
    leaves[sk] = { outer, inner, ry, hf, A, long };
    // lintels over the openings (both leaves), sills, windows and doors
    for (const hl of H[sk]) {
      const w = hl.u1 - hl.u0;
      const lin = P.add({
        type: 'lintel', label: 'Steel lintel', mat: 'steel', S: 60e3, T: 0.6, mass: (w + 0.3) * 14, cat: 'metal', span: 0,
        m: sideFrame(ry, (hl.u0 + hl.u1) / 2, hl.y1 + 0.075, hf - 0.15125), h: [w / 2 + 0.15, 0.075, 0.151],
        core: [L(key('lintel', w + 0.3, 0.3025), [0, 0, 0])],
      });
      lin.sup.push(...along(outer, hl.u0 - 0.15, hl.u0, hl.y1 + 0.05), ...along(outer, hl.u1, hl.u1 + 0.15, hl.y1 + 0.05), ...along(inner, hl.u0 - 0.15, hl.u0, hl.y1 + 0.05), ...along(inner, hl.u1, hl.u1 + 0.15, hl.y1 + 0.05));
      lin.need = 2;
      outer.carriers.push({ el: lin, u0: hl.u0, u1: hl.u1, ytop: hl.y1 + 0.15 });
      inner.carriers.push({ el: lin, u0: hl.u0, u1: hl.u1, ytop: hl.y1 + 0.15 });
      if (hl.kind === 'win') {
        const sill = P.add({
          type: 'sill', label: 'Concrete sill', mat: 'conc', S: 40e3, T: 0.5, mass: (w + 0.1) * 0.2 * 0.075 * 2300, cat: 'inert', crumble: true,
          m: sideFrame(ry, (hl.u0 + hl.u1) / 2, hl.y0 + 0.0375, hf + 0.045 - 0.1), h: [w / 2 + 0.05, 0.0375, 0.1],
          core: [L(key('sill', w + 0.1, 0.2))],
        });
        sill.sup.push(...along(outer, hl.u0, hl.u1, hl.y0 - 0.05));
        const win = windowEl(P, ry, hf - 0.09, hl, { sill: true, frameC: winC, board: 0.2 });
        win.sup.push(sill, ...along(inner, hl.u0, hl.u1, hl.y0 - 0.05));
        win.tie.push(...along(outer, hl.u0 - 0.1, hl.u0, hl.y0 + 0.3), ...along(outer, hl.u1, hl.u1 + 0.1, hl.y0 + 0.3));
      } else {
        const d = doorEl(P, ry, hf - 0.12, hl, { style: hl.style, frameC: winC, leafC: hl.style === 'front' ? doorC : 0xffffff, label: hl.style === 'front' ? 'Front door' : 'Back door' });
        d.tie.push(...along(outer, hl.u0 - 0.1, hl.u0, 1.0), ...along(outer, hl.u1, hl.u1 + 0.1, 1.0));
      }
    }
    link(P, outer);
    link(P, inner);
    // wall ties: each leaf can lean on the other
    for (const e of outer.all) for (const f of inner.all) if (Math.abs(e.y0 - f.y0) < 0.01 && Math.min(e.u1, f.u1) - Math.max(e.u0, f.u0) > 0.2) P.tie(e, f);
  }

  // --- services on the inside of the walls: sockets with their cables chased up to the ceiling,
  // the consumer unit by the front door, the meter box outside
  for (const sk of ['front', 'back', 'left', 'right']) {
    const { inner } = leaves[sk];
    for (const e of inner.all) {
      const sk1 = e.skins.find((s) => s.label === 'Plaster');
      if (!sk1) continue;
      const w = e.u1 - e.u0, col = Math.round((e.u0 + 50) / g);
      const lvl = e.y0 >= 2.7 ? 2.7 : 0;
      if (col % 3 === 1 && w > 0.4) {
        if (Math.abs(e.y0 - lvl) < 0.01) sk1.L.push(L('socket', [0.05, 0.3 - 0.225, -0.063], null, [0, Math.PI, 0]), L('sockbox', [0.05, 0.075, -0.06], null, [0, Math.PI, 0]), L(key('drop', 0.15), [0.05, 0.15, -0.058]));
        else if (e.y1 <= lvl + 2.7 && e.y1 > lvl + 0.01) sk1.L.push(L(key('drop', 0.45), [0.05, 0, -0.058]));
      }
    }
  }
  {
    const fr = leaves.front;
    const cu = at(fr.inner, -g - 0.3, 2.0)[0];
    const sk1 = cu && cu.skins.find((s) => s.label === 'Plaster');
    if (sk1) sk1.L.push(L('cu', [0, -0.02, -0.063], null, [0, Math.PI, 0]));
    const mb = at(fr.outer, g + 0.35, 1.1);
    if (mb.length) {
      const e = P.add({ type: 'fit', label: 'Meter box', mat: 'fit', S: 4e3, T: 0.2, mass: 8, cat: 'mixed', m: sideFrame(0, g + 0.4, 1.0, hd + 0.0), h: [0.21, 0.31, 0.1], bc: [0, 0, 0.1], core: [L('meter')] });
      e.sup.push(...mb);
    }
  }

  // --- the spine wall down the middle (block, ground floor), with the chimney breast in it
  const CX = -2.4, CW = 1.1, CD = 0.6;
  const spineHoles = [{ u0: -0.6, u1: 0.3, y0: 0, y1: 2.1 }, { u0: CX - CW / 2, u1: CX + CW / 2, y0: 0, y1: 9 }];
  const spine = run(P, {
    ry: 0, n: 0, t: 0.1, a: -(hw - 0.3025), b: hw - 0.3025, A: -hw, g, rows: rows.slice(0, 6), holes: spineHoles,
    cell: (c) => {
      const w = c.u1 - c.u0, h = c.y1 - c.y0, x = (c.u0 + c.u1) / 2;
      const skins = [-1, 1].map((s) => ({ side: s, kind: 'crumble', S: 4e3, T: 0.3, cat: 'gypsum', mass: w * h * 0.013 * 1200, label: 'Plaster', L: [L(key('board', w, h, 0.013, 'plaster'), [0, 0, s * 0.0565], roomAt(x, s * 0.5, 0))] }));
      return { type: 'block', label: 'Blockwork', mat: 'masonry', S: 35e3, T: 0.6, cat: 'inert', crumble: true, mass: w * h * 0.1 * 2000, core: [L(key('block', w, h, mod(c.u0 + hw, 0.45), 0.1, 0))], skins };
    },
  });
  const sdoor = P.add({ type: 'door', label: 'Door', mat: 'fit', S: 6e3, T: 0.3, mass: 30, cat: 'timber', weak: true, ground: true, m: frame(-0.15, 1.05, 0), h: [0.45, 1.05, 0.05], core: [L(key('dframe', 0.78, 2.04)), L(key('dleaf', 0.76, 2.0, 'int'), [0, -0.01, 0.0]), L(key('dhw', 0.76, 2.0, 'int'), [0, -0.01, 0])] });
  spine.carriers.push({ el: sdoor, u0: -0.6, u1: 0.3, ytop: 2.25 });
  link(P, spine);
  for (const e of spine.all) {
    const sk = Math.abs(e.u0 + (hw - 0.3025)) < 0.01 ? 'left' : Math.abs(e.u1 - (hw - 0.3025)) < 0.01 ? 'right' : null;
    if (sk) for (const f of at(leaves[sk].inner, 0, (e.y0 + e.y1) / 2)) P.tie(e, f);
  }
  const breast = chimney(P, CX, 0, CW, CD, 9.45, {
    plasterTo: 5.4, mat: render ? 'render' : scheme, col: render ? rcol : null,
    paint: (y0, s) => roomAt(CX, s, y0),
  });
  for (const e of breast) for (const f of spine.all) if (Math.abs(f.y0 - e.y0) < 0.01 && (Math.abs(f.u1 - (CX - CW / 2)) < 0.01 || Math.abs(f.u0 - (CX + CW / 2)) < 0.01)) P.tie(e, f);
  {
    const fp = P.add({ type: 'fit', label: 'Fireplace', mat: 'fit', S: 6e3, T: 0.3, mass: 90, cat: 'mixed', m: frame(CX, 0, CD / 2 + 0.013), h: [0.7, 0.6, 0.09], bc: [0, 0.6, 0.09], core: [L('fire')] });
    fp.sup.push(breast[0], breast[1]);
  }

  // --- first floor: joist strips from the outer walls to the spine, chipboard deck, carpet, the
  // ceiling under; the stairwell left open over the hall
  const floorAt = 2.7, jd = 0.22, strips = [];
  const xs = cellsOf(-(hw - 0.3025), hw - 0.3025, -hw, g, [[0, 1]], [])[0];
  const stairs = { x0: 0.4, x1: 1.3, z0: 0.15, z1: 3.4 };
  for (const half2 of [1, -1]) {
    const zInner = hd - 0.3025 - 0.013, z0 = 0.05 + 0.013;
    for (const c of xs) {
      const w = c.u1 - c.u0, x = (c.u0 + c.u1) / 2, inBreast = c.u1 > CX - CW / 2 && c.u0 < CX + CW / 2;
      const za = inBreast ? CD / 2 : z0, L2 = zInner - za, zc = half2 * (za + zInner) / 2;
      if (half2 > 0 && c.u1 > stairs.x0 + 0.05 && c.u0 < stairs.x1 - 0.05) continue;
      const core = [];
      const nj = w > 0.4 ? 2 : 1;
      for (let j = 0; j < nj; j++) core.push(L(key('joist', L2, jd), [-w / 2 + (w / nj) * (j + 0.5), -0.011 - jd / 2, 0]));
      core.push(L(key('board', w, L2, 0.022, 'chip', 'y'), [0, 0, 0]));
      if (Math.round(x * 3) % 4 === 0) core.push(L(key('cable', w, 0.02), [0, -0.12, 0]));
      if (Math.round(x * 2) % 3 === 0) core.push(L(key('pipe', w, 0.0075), [0, -0.05, half2 * 0.4]));
      const up = roomAt(x, zc, 3);
      const skins = [
        { side: 1, kind: 'panel', S: 1.5e3, T: 0.2, cat: 'mixed', mass: w * L2 * 2.5, label: up === room.bath ? 'Vinyl' : 'Carpet', L: [L(key('board', w, L2, 0.012, up === room.bath ? 'vinyl' : 'carpet', 'y'), [0, 0.017, 0], up === room.bath ? 0xbfc3c0 : pick(CARPET))] },
        { side: -1, kind: 'panel', S: 2.5e3, T: 0.25, cat: 'gypsum', mass: w * L2 * 9, label: 'Ceiling', L: [L(key('board', w, L2, 0.0125, 'gypsum', 'y'), [0, -0.011 - jd - 0.00625, 0], roomAt(x, zc, 0))] },
      ];
      if (Math.abs(x - 2.7) < 0.35 || Math.abs(x + 2.7) < 0.35) skins[1].L.push(L('pend', [0, -0.011 - jd - 0.0125, 0]));
      const e = P.add({
        type: 'floor', label: 'Floor joists', mat: 'timber', S: 20e3, T: 0.6, mass: w * L2 * 30, cat: 'timber', ax: 1, span: 1,
        m: frame(x, floorAt - 0.011, zc, half2 > 0 ? 0 : Math.PI), h: [w / 2, (jd + 0.034) / 2, L2 / 2], bc: [0, -(jd - 0.012) / 2 + 0.006, 0], core, skins, need: 2,
      });
      e.x0 = c.u0; e.x1 = c.u1; e.z = zc;
      const outerSk = half2 > 0 ? 'front' : 'back', uu = half2 > 0 ? x : -x;
      e.sup.push(...at(leaves[outerSk].inner, uu, 2.5));
      if (inBreast) e.sup.push(breast[5]); else e.sup.push(...at(spine, x, 2.5));
      strips.push(e);
    }
  }
  for (const a of strips) for (const b of strips) if (a.id < b.id && Math.sign(a.z) === Math.sign(b.z) && Math.abs(a.x1 - b.x0) < 0.01) P.tie(a, b);
  const stairsEl = P.add({
    type: 'stairs', label: 'Stairs', mat: 'timber', S: 10e3, T: 0.4, mass: 160, cat: 'timber', ground: true,
    m: frame((stairs.x0 + stairs.x1) / 2, 0, (stairs.z0 + stairs.z1) / 2, Math.PI), h: [0.45, 1.35, 1.62], bc: [0, 1.35, 0],
    core: [L(key('stairs', 2.7, 3.25, 0.86, 13))],
  });
  void stairsEl;

  // --- stud partitions, plasterboard both sides, wiring, switches and doors
  const studWall = (axis, at0, a, b, y0, y1, doors, baseFn, extra = []) => {
    const ry = axis === 'z' ? -Math.PI / 2 : 0;
    const holes = [...doors.map((d) => ({ u0: d, u1: d + 0.9, y0, y1: y0 + 2.05 })), ...extra];
    const R = run(P, {
      ry, n: axis === 'z' ? -at0 : at0, t: 0.115, a, b, A: a, g: 0.6, rows: [[y0, y0 + 2.05], [y0 + 2.05, y1]], holes, groundY: y0, base: baseFn,
      cell: (c) => {
        const w = c.u1 - c.u0, h = c.y1 - c.y0, row0 = Math.abs(c.y0 - y0) < 0.01;
        const core = [L(key('stud', h, 0.089), [-w / 2 + 0.0225, 0, 0]), L(key('batt', Math.max(0.05, w - 0.05), h - 0.06, 0.08), [0.0225, 0, 0])];
        core.push(L(key('plate', w, 0.089), [0, row0 ? -h / 2 + 0.0225 : h / 2 - 0.0225, 0]));
        if (row0) core.push(L(key('plate', w - 0.045, 0.089), [0.0225, 0.1, 0]));
        const xw = axis === 'z' ? at0 : (c.u0 + c.u1) / 2, zw = axis === 'z' ? (c.u0 + c.u1) / 2 : at0;
        const skins = [1, -1].map((s) => {
          const Ls = [L(key('board', w, h, 0.0125, 'gypsum'), [0, 0, s * 0.0508], roomAt(xw + (axis === 'z' ? -s : 0) * 0.3, zw + (axis === 'z' ? 0 : s) * 0.3, y0))];
          return { side: s, kind: 'panel', S: 2.5e3, T: 0.25, cat: 'gypsum', mass: w * h * 9, label: 'Plasterboard', L: Ls };
        });
        if (row0 && w > 0.5 && Math.round(c.u0 * 5) % 3 === 0) skins[0].L.push(L('socket', [0, 0.3 - h / 2, 0.058]), L(key('drop', 1.5), [0, 0.3 - h / 2 + 0.8, 0.03]));
        return { type: 'stud', label: 'Stud partition', mat: 'timber', S: 10e3, T: 0.5, mass: w * h * 22, cat: 'timber', core, skins, span: 1 };
      },
    });
    for (const d of doors) {
      const de = P.add({
        type: 'door', label: 'Door', mat: 'fit', S: 6e3, T: 0.3, mass: 28, cat: 'timber', weak: true,
        m: sideFrame(ry, d + 0.45, y0 + 1.025, axis === 'z' ? -at0 : at0), h: [0.45, 1.025, 0.05],
        core: [L(key('dframe', 0.78, 1.99)), L(key('dleaf', 0.76, 1.95, 'int'), [0, -0.01, 0.0]), L(key('dhw', 0.76, 1.95, 'int'), [0, -0.01, 0])],
      });
      if (y0 < 0.01) de.ground = true; else de.sup.push(...(baseFn ? baseFn({ m: de.m }) : []));
      R.carriers.push({ el: de, u0: d, u1: d + 0.9, ytop: y0 + 2.05 });
      // the light switch by the door
      let su = d - 0.2, sw = at(R, su, y0 + 1.2)[0];
      if (!sw) { su = d + 1.1; sw = at(R, su, y0 + 1.2)[0]; }
      if (sw) sw.skins[0].L.push(L('switch', [su - (sw.u0 + sw.u1) / 2, y0 + 1.2 - (sw.y0 + sw.y1) / 2, 0.058]));
    }
    link(P, R);
    return R;
  };
  const onFloor = (e) => {
    const p = pos(e);
    return strips.filter((s) => p.x >= s.x0 - 0.06 && p.x <= s.x1 + 0.06 && Math.abs(p.z - s.z) < 2.1);
  };
  studWall('z', -0.75, 0.063, hd - 0.3155, 0, 2.455, [2.55], null);
  studWall('z', 1.45, 0.063, hd - 0.3155, 0, 2.455, [], null);
  studWall('z', -2.0, -(hd - 0.3155), -0.063, 0, 2.455, [-1.2], null);
  studWall('x', 0, -(hw - 0.3155), hw - 0.3155, floorAt, 5.4, [-4.2, -1.05, 1.7], onFloor, [{ u0: CX - CW / 2, u1: CX + CW / 2, y0: 0, y1: 9 }]);
  studWall('z', -0.75, 0.063, hd - 0.3155, floorAt, 5.4, [0.4], onFloor);
  studWall('z', 1.45, 0.063, hd - 0.3155, floorAt, 5.4, [0.4], onFloor);
  studWall('z', -1.4, -(hd - 0.3155), -0.063, floorAt, 5.4, [-1.2], onFloor);

  // --- the roof: Fink trusses at 600 centres, battens, felt and tiles (or slates), ridge, fascia,
  // soffit, gutters; the ceiling hung off the trusses with the loft insulation on it
  const Y0 = 5.48, YR = Y0 + hd * TAN, span = D - 0.205, rise = (span / 2) * TAN + 0.0097, yFoot = 5.445;
  const trusses = [];
  for (let i = 0; ; i++) {
    const x = -4.2 + 0.6 * i;
    if (x > 4.21) break;
    if (Math.abs(x - CX) < CW / 2 + 0.05) continue;
    const t = P.add({
      type: 'truss', label: 'Roof truss', mat: 'timber', S: 15e3, T: 0.6, mass: 55, cat: 'timber', ax: 0, span: 2, need: 2,
      m: frame(x, yFoot, 0), h: [0.02, rise / 2, span / 2],
      box: [
        { c: [0, 0.05, 0], h: [0.02, 0.05, span / 2], r: null },
        { c: [0, rise / 2, span / 4], h: [0.02, 0.06, Math.hypot(span / 2, rise) / 2], r: [Math.atan2(rise, span / 2), 0, 0] },
        { c: [0, rise / 2, -span / 4], h: [0.02, 0.06, Math.hypot(span / 2, rise) / 2], r: [-Math.atan2(rise, span / 2), 0, 0] },
      ],
      core: [L(key('truss', span, rise)), L(key('tplates', span, rise))],
    });
    t.x = x;
    t.sup.push(...at(leaves.front.inner, x, 5.3), ...at(leaves.back.inner, -x, 5.3));
    if (trusses.length) P.tie(trusses[trusses.length - 1], t);
    trusses.push(t);
  }
  // the cold water tank in the loft, across three trusses
  {
    const tk = P.add({ type: 'fit', label: 'Water tank', mat: 'fit', S: 3e3, T: 0.2, mass: 30, cat: 'mixed', m: frame(1.5, yFoot + 0.1, -1.6), h: [0.55, 0.3, 0.4], bc: [0, 0.3, 0], core: [L('ctank')] });
    tk.sup.push(...trusses.filter((t) => Math.abs(t.x - 1.5) < 0.7));
  }
  const tile = roof === 'slate' ? 'slate' : 'roman', sMax = (hd + 0.25) / Math.cos(TH), nRow = 4, lRow = sMax / nRow;
  const colsX = [-hw - 0.05, ...trusses.map((t) => t.x), hw + 0.05];
  // the stack takes the place of a truss: the roof bays either side of it close over the gap
  for (let i = 0; i < colsX.length - 1; i++) if (colsX[i + 1] - colsX[i] > 0.9) colsX.splice(i + 1, 0, (colsX[i] + colsX[i + 1]) / 2);
  const rc = [[], []];
  const lc = (dy, dz) => [0, Math.cos(TH) * dy + Math.sin(TH) * dz, -Math.sin(TH) * dy + Math.cos(TH) * dz];
  for (const [si, ry] of [[0, 0], [1, Math.PI]]) {
    for (let r = 0; r < nRow; r++) {
      const s0 = r * lRow, s1 = s0 + lRow, sc = (s0 + s1) / 2;
      const row = [];
      for (let ci = 0; ci < colsX.length - 1; ci++) {
        const xa = colsX[ci], xb = colsX[ci + 1], w = xb - xa, xc = (xa + xb) / 2;
        const X = xc;
        const yc = YR - sc * Math.sin(TH), zc = (si === 0 ? 1 : -1) * sc * Math.cos(TH);
        const core = [L(key('board', w, lRow, 0.001, 'felt', 'y'), [0, -0.0255, 0])];
        const gg = lRow / Math.max(1, Math.round(lRow / (tile === 'slate' ? 0.2 : 0.345)));
        for (let z = -lRow / 2 + gg * 0.5; z < lRow / 2; z += gg) core.push(L(key('batten', w), [0, -0.0125, z]));
        const skins = [{ side: 1, kind: 'tiles', S: 4e3, T: 0.25, cat: 'inert', mass: w * lRow * 48, label: tile === 'slate' ? 'Slates' : 'Roof tiles', L: [L(key('tiles', w, lRow, tile, roofC))] }];
        if (r === 0 && si === 0) skins[0].L.push(L(key('ridge', w + 0.01, roofC), lc(0.03, 0).map((v, k) => (k === 2 ? v - lRow / 2 : v)), null, [-TH, 0, 0]));
        if (r === nRow - 1) {
          const e0 = lRow / 2;
          core.push(L(key('fascia', w, 0.2), (() => { const q = lc(-0.12, -0.01); return [0, q[1], q[2] + e0]; })(), 0xffffff, [-TH, 0, 0]));
          core.push(L(key('soffit', w, 0.26), (() => { const q = lc(-0.215, -0.14); return [0, q[1], q[2] + e0]; })(), 0xffffff, [-TH, 0, 0]));
          core.push(L(key('gutter', w, gutC), (() => { const q = lc(-0.1, 0.06); return [0, q[1], q[2] + e0]; })(), null, [-TH, 0, 0]));
        }
        const e = P.add({
          type: 'roof', label: 'Roof', mat: 'timber', S: 10e3, T: 0.4, mass: w * lRow * 6, cat: 'mixed', ax: 1, span: 2,
          m: frame(X, yc, zc, ry, TH), h: [w / 2, 0.035, lRow / 2], bc: [0, 0.008, 0], core, skins,
        });
        e.sup.push(...trusses.filter((t) => t.x > Math.min(xa, xb) - 0.05 && t.x < Math.max(xa, xb) + 0.05));
        if (ci > 0) P.tie(row[ci - 1], e);
        if (r > 0) P.tie(rc[si][r - 1][ci], e);
        row.push(e);
      }
      rc[si].push(row);
    }
  }
  for (let ci = 0; ci < rc[0][0].length; ci++) P.tie(rc[0][0][ci], rc[1][0][ci]);
  // the gable ends of the roof rest on the gable walls
  for (const list of rc) for (const row of list) {
    for (const [e, sk] of [[row[0], 'left'], [row[row.length - 1], 'right']]) {
      const p = pos(e), u = sk === 'left' ? p.z : -p.z;
      e.sup.push(...leaves[sk].outer.all.filter((c) => c.y0 >= 5.39 && Math.abs((c.u0 + c.u1) / 2 - u) < 0.7 && c.y1 > p.y - 0.9));
    }
  }
  // the ceiling under the loft, with the insulation laid over it
  const cz = [];
  const zz = hd - 0.3155, nz = 6;
  for (let k = 0; k < nz; k++) cz.push(-zz + (2 * zz * (k + 0.5)) / nz);
  const ceilX = [-(hw - 0.3155), ...trusses.map((t) => t.x), hw - 0.3155];
  const ceil = [];
  for (let i = 0; i < ceilX.length - 1; i++) {
    const xa = ceilX[i], xb = ceilX[i + 1], w = xb - xa, x = (xa + xb) / 2, d = (2 * zz) / nz;
    const col = [];
    for (const z of cz) {
      if (x > CX - CW / 2 - 0.3 && x < CX + CW / 2 + 0.3 && Math.abs(z) < CD) { col.push(null); continue; }
      const core = [L(key('board', w, d, 0.0125, 'gypsum', 'y'), null, roomAt(x, z, 3))];
      if (i % 4 === 2) core.push(L(key('cable', w, 0.01), [0, 0.012, 0]));
      if (i % 5 === 2 && Math.abs(z) > 1) core.push(L('pend', [0, -0.006, 0]));
      const e = P.add({
        type: 'ceiling', label: 'Ceiling', mat: 'board', S: 2.5e3, T: 0.25, mass: w * d * 9, cat: 'gypsum', ax: 1, span: 1,
        m: frame(x, yFoot - 0.00625, z), h: [w / 2, 0.05, d / 2], bc: [0, 0.05, 0], core,
        skins: [{ side: 1, kind: 'panel', S: 1e3, T: 0.2, cat: 'mixed', mass: w * d * 3, label: 'Loft insulation', L: [L(key('quilt', w - 0.04, d - 0.02, 0.15), [0, 0.085, 0])] }],
      });
      e.sup.push(...trusses.filter((t) => Math.abs(t.x - xa) < 0.05 || Math.abs(t.x - xb) < 0.05));
      if (!e.sup.length) e.sup.push(...trusses.filter((t) => Math.abs(t.x - x) < 0.75));
      col.push(e);
    }
    ceil.push(col);
  }
  for (let i = 0; i < ceil.length; i++) for (let k = 0; k < nz; k++) {
    if (!ceil[i][k]) continue;
    if (i > 0 && ceil[i - 1][k]) P.tie(ceil[i - 1][k], ceil[i][k]);
    if (k > 0 && ceil[i][k - 1]) P.tie(ceil[i][k - 1], ceil[i][k]);
  }
  // downpipes at two corners
  for (const [sk, u] of [['front', -hw + 0.25], ['back', -hw + 0.25]]) {
    const e = P.add({ type: 'fit', label: 'Downpipe', mat: 'fit', S: 2e3, T: 0.2, mass: 6, cat: 'mixed', m: sideFrame(SIDE[sk], u, 2.75, half[sk] + 0.09), h: [0.04, 2.7, 0.04], core: [L(key('dpipe', 5.4, gutC))] });
    e.sup.push(...at(leaves[sk].outer, u, 5.2), ...at(leaves[sk].outer, u, 0.4));
  }

  // --- inside: kitchen, bathroom, hot press, boiler, radiators; the oil tank out the back
  const ground = (o2) => P.add({ ...o2, ground: true });
  const style = rng.int(0, 3);
  for (let i = 0; i < 6; i++) {
    const x = 0.75 + 0.6 * i + 0.3, sink = i === 2;
    ground({ type: 'fit', label: 'Kitchen unit', mat: 'fit', S: 5e3, T: 0.3, mass: 35, cat: 'mixed', m: frame(x, 0, -(hd - 0.3155) + 0.3, 0), h: [0.3, 0.44, 0.31], bc: [0, 0.44, 0], core: [L(key('kunit', 0.6, style, sink ? 1 : 0))] });
  }
  const onStrip = (x, z) => strips.filter((s) => x >= s.x0 - 0.05 && x <= s.x1 + 0.05 && Math.sign(z) === Math.sign(s.z) && Math.abs(z - s.z) < 2.2);
  const upFit = (label, part, x, z, ry, hh, mass, by = 0) => {
    const e = P.add({ type: 'fit', label, mat: 'fit', S: 5e3, T: 0.3, mass, cat: 'mixed', m: frame(x, floorAt + 0.012 + by, z, ry), h: hh, bc: [0, hh[1], 0], core: [L(part)] });
    e.sup.push(...onStrip(x, z));
    if (!e.sup.length) e.ground = true;
    return e;
  };
  upFit('Bath', 'bath', -(hw - 0.3155) + 0.37, -2.55, Math.PI / 2, [0.86, 0.29, 0.36], 45);
  upFit('Toilet', 'wc', -2.4, -(hd - 0.3155) + 0.36, 0, [0.2, 0.42, 0.35], 25);
  upFit('Basin', 'basin', -3.3, -(hd - 0.3155) + 0.3, 0, [0.28, 0.45, 0.25], 15);
  upFit('Hot water cylinder', 'hwcyl', -0.95, -0.4, 0, [0.24, 0.6, 0.24], 45);
  {
    const wl = leaves.left.inner, b = P.add({ type: 'fit', label: 'Boiler', mat: 'fit', S: 5e3, T: 0.3, mass: 40, cat: 'metal', m: frame(-(hw - 0.3155), 1.25, -1.5, Math.PI / 2), h: [0.23, 0.32, 0.17], bc: [0, 0, 0.17], core: [L('boiler')] });
    b.sup.push(...at(wl, -1.5, 1.2), ...at(wl, -1.5, 1.4));
  }
  for (const sk of ['front', 'back']) for (const hl of H[sk]) {
    if (hl.kind !== 'win' || hl.u1 - hl.u0 < 1) continue;
    const yb = hl.y0 < 2 ? 0 : 2.7, u = (hl.u0 + hl.u1) / 2, n = half[sk] - 0.3155 - 0.06;
    const r = P.add({ type: 'fit', label: 'Radiator', mat: 'fit', S: 4e3, T: 0.3, mass: 25, cat: 'metal', m: sideFrame(SIDE[sk], u, yb + 0.48, n), h: [0.5, 0.3, 0.05], core: [L(key('rad', 1.0, 0.55))] });
    r.sup.push(...at(leaves[sk].inner, u, yb + 0.6), ...at(leaves[sk].inner, u, yb + 0.3));
  }
  ground({ type: 'fit', label: 'Oil tank', mat: 'fit', S: 6e3, T: 0.3, mass: 60, cat: 'mixed', m: frame(-hw + 1.3, 0, -hd - 1.3, 0), h: [0.8, 0.63, 0.41], bc: [0, 0.63, 0], core: [L('oiltank', [0, 0.63, 0])] });
  return P;
}

// ------------------------------------------------------------------------- a Swedish 1½-storey house
// Timber frame: studs with mineral wool between, a gypsum wind board and falu red board-on-batten
// outside, gypsum inside; rafters with the upstairs rooms in the roof; black concrete tiles
function swedish(P, rng) {
  const g = 0.6, W = 18 * g, D = 12 * g, hw = W / 2, hd = D / 2;
  const cladC = rng.pick([0x8f2a1f, 0x8f2a1f, 0x7a2219, 0xd9c27a, 0xe9e4d6, 0x6d7f8c]);
  const trimC = 0xf4f4f0, roofC = rng.pick([0x2b2b2b, 0x3a3a3a, 0x7a3a2a]);
  P.hx = hw + 1.0; P.hz = hd + 1.6;
  P.name = cladC === 0x8f2a1f || cladC === 0x7a2219 ? 'Falu red timber house' : 'Painted timber house';
  const rows = [[0, 0.9], [0.9, 2.1], [2.1, 2.4], [2.4, 2.7], [2.7, 3.6]];
  const H = { front: [], back: [], left: [], right: [] };
  const hole = (side, u0, u1, y0, y1, kind, style) => H[side].push({ u0, u1, y0, y1, kind, style });
  hole('front', -g, g, 0, 2.1, 'door', 'front');
  for (const u of [-6 * g, -4 * g, 3 * g, 5 * g]) hole('front', u, u + 2 * g, 0.9, 2.1, 'win', 'sw');
  for (const u of [-6 * g, 3 * g]) hole('back', u, u + 2 * g, 0.9, 2.1, 'win', 'sw');
  hole('back', -g, g, 0, 2.1, 'door', 'glaz');
  hole('left', -g, g, 0.9, 2.1, 'win', 'sw'); hole('right', -g, g, 0.9, 2.1, 'win', 'sw');
  hole('left', -g, g, 4.2, 5.4, 'win', 'sw'); hole('right', -g, g, 4.2, 5.4, 'win', 'sw');
  const pick = (a) => a[Math.floor(rng.next() * a.length)];
  const paintIn = [pick(PAINT), pick(PAINT), pick(PAINT)];
  const half = { front: hd, back: hd, left: hw, right: hw };
  const walls = {};
  for (const sk of ['front', 'back', 'left', 'right']) {
    const ry = SIDE[sk], hf = half[sk], long = sk === 'front' || sk === 'back';
    const A = long ? -hw : -hd, n = hf - 0.163;
    const R = run(P, {
      ry, n, t: 0.26, a: long ? -hw : -hd + 0.26, b: long ? hw : hd - 0.26, A, g, rows, holes: H[sk],
      gable: long ? null : { A: -hd, B: hd, ye: 3.6, rh: 0.6, K: 6 }, span: 2,
      cell: (c) => {
        const w = c.u1 - c.u0, h = c.y1 - c.y0, tri = c.tri;
        const core = [], skins = [];
        if (tri) core.push(L(key('gtri', w, h, tri, 0.15, 'wool'), [0, 0, 0]));
        else {
          core.push(L(key('stud', h, 0.17), [-w / 2 + 0.0225, 0, 0]), L(key('batt', Math.max(0.05, w - 0.05), h - 0.02, 0.15), [0.0225, 0, 0]));
          if (c.y0 < 0.01 || Math.abs(c.y0 - 2.7) < 0.01) core.push(L(key('plate', w, 0.17), [0, -h / 2 + 0.0225, 0]));
          if (Math.abs(c.y1 - 2.4) < 0.01 || Math.abs(c.y1 - 3.6) < 0.01) core.push(L(key('plate', w, 0.17), [0, h / 2 - 0.0225, 0]), L(key('plate', w, 0.17), [0, h / 2 - 0.0675, 0]));
          if (h > 1) core.push(L(key('plate', w - 0.045, 0.17), [0.0225, 0, 0]));
          if (Math.abs(c.y0 - 2.4) < 0.01) core.push(L(key('board', w, 0.28, 0.045, 'ply'), [0, 0, 0]));
        }
        // outside: board-on-batten cladding on its spacer battens, the gypsum wind board under it
        const cl = tri ? [L(key('gtri', w, h, tri, 0.044, 'clad'), [0, 0, 0.141], cladC)] : [L(key('cladV', w, h), [0, 0, 0.119], cladC), L(key('batten', h), [-w / 2 + 0.05, 0, 0.1065], null, [0, Math.PI / 2, Math.PI / 2])];
        skins.push({ side: 1, kind: 'panel', S: 6e3, T: 0.35, cat: 'timber', mass: w * h * 14 * (tri ? 0.5 : 1), label: 'Cladding', L: cl });
        skins.push({ side: 1, kind: 'panel', S: 3e3, T: 0.25, cat: 'gypsum', mass: w * h * 7 * (tri ? 0.5 : 1), label: 'Wind board', L: [L(tri ? key('gtri', w, h, tri, 0.009, 'gypsum') : key('board', w, h, 0.009, 'gypsum'), [0, 0, 0.0895])] });
        skins.push({ side: -1, kind: 'panel', S: 2.5e3, T: 0.25, cat: 'gypsum', mass: w * h * 9 * (tri ? 0.5 : 1), label: 'Plasterboard', L: [L(tri ? key('gtri', w, h, tri, 0.013, 'gypsum') : key('board', w, h, 0.013, 'gypsum'), [0, 0, -0.0915], paintIn[c.y0 > 2.6 ? 1 : 0])] });
        return { type: 'stud', label: 'Timber frame wall', mat: 'timber', S: 14e3, T: 0.5, mass: w * h * 25, cat: 'timber', core, skins, bc: [0, 0, 0.03] };
      },
    });
    walls[sk] = { R, ry, hf, long };
    // headers over the openings: the cells above span the gap off their neighbours (span 2)
    for (const hl of H[sk]) {
      if (hl.kind === 'win') {
        const win = windowEl(P, ry, hf - 0.07, hl, {
          frameC: trimC, board: 0.2,
          trim: [(w, h) => L(key('trim', h + 0.2, 0.12, 0.022), [-w / 2 - 0.05, 0, 0.06], trimC), (w, h) => L(key('trim', h + 0.2, 0.12, 0.022), [w / 2 + 0.05, 0, 0.06], trimC), (w, h) => L(key('trim', w + 0.26, 0.16, 0.03), [0, h / 2 + 0.07, 0.065], trimC, [0, 0, Math.PI / 2]), (w, h) => L(key('trim', w + 0.22, 0.1, 0.03), [0, -h / 2 - 0.04, 0.07], trimC, [0, 0, Math.PI / 2])],
        });
        win.sup.push(...along(R, hl.u0, hl.u1, hl.y0 - 0.05));
        win.tie.push(...along(R, hl.u0 - 0.1, hl.u0, hl.y0 + 0.3), ...along(R, hl.u1, hl.u1 + 0.1, hl.y0 + 0.3));
      } else {
        const d = doorEl(P, ry, hf - 0.1, hl, { style: hl.style, frameC: trimC, leafC: hl.style === 'front' ? rng.pick([0x2f4f3a, 0x1f3550, 0xf4f4f0, 0x6b2a1f]) : 0xffffff, label: hl.style === 'front' ? 'Front door' : 'Back door' });
        d.tie.push(...along(R, hl.u0 - 0.1, hl.u0, 1.0), ...along(R, hl.u1, hl.u1 + 0.1, 1.0));
      }
    }
    link(P, R);
    // white corner boards
    for (const e of R.all) if (!e.tri && (Math.abs(e.u0 - (long ? -hw : -hd + 0.26)) < 0.01 || Math.abs(e.u1 - (long ? hw : hd - 0.26)) < 0.01) && long) {
      const left = Math.abs(e.u0 + hw) < 0.01, w = e.u1 - e.u0, h = e.y1 - e.y0;
      e.skins[0].L.push(L(key('trim', h, 0.15, 0.028), [(left ? -1 : 1) * (w / 2 - 0.06), 0, 0.155], trimC));
    }
    // sockets on the inside
    for (const e of R.all) {
      if (e.tri || Math.abs(e.y0) > 0.01 && Math.abs(e.y0 - 2.7) > 0.01) continue;
      const sk1 = e.skins.find((s) => s.label === 'Plasterboard');
      if (sk1 && Math.round((e.u0 + 50) / g) % 3 === 1) sk1.L.push(L('socket', [0, 0.3 - (e.y1 - e.y0) / 2, -0.1], null, [0, Math.PI, 0]), L(key('drop', 0.5), [0, 0.6 - (e.y1 - e.y0) / 2, -0.08]));
    }
  }
  // the wall frames are nailed together at the corners
  for (const sk of ['left', 'right']) for (const e of walls[sk].R.all) {
    if (e.tri) continue;
    const ends = [walls.front.R, walls.back.R];
    for (const f of ends) for (const c of f.all) if (Math.abs(c.y0 - e.y0) < 0.01 && (Math.abs(c.u0 + hw) < 0.01 || Math.abs(c.u1 - hw) < 0.01)) {
      const pc = pos(c), pe = pos(e);
      if (Math.hypot(pc.x - pe.x, pc.z - pe.z) < 0.7) P.tie(c, e);
    }
  }
  // a bearing stud wall down the middle, the upper floor on joists, stairs, the chimney
  const mid = run(P, {
    ry: 0, n: 0, t: 0.12, a: -(hw - 0.29), b: hw - 0.29, A: -hw, g, rows: [[0, 2.05], [2.05, 2.4]], holes: [{ u0: -3.3, u1: -2.4, y0: 0, y1: 2.05 }, { u0: 1.5, u1: 2.4, y0: 0, y1: 2.05 }, { u0: -0.375, u1: 0.375, y0: 0, y1: 3 }],
    cell: (c) => {
      const w = c.u1 - c.u0, h = c.y1 - c.y0;
      const core = [L(key('stud', h, 0.095), [-w / 2 + 0.0225, 0, 0]), L(key('plate', w, 0.095), [0, h / 2 - 0.0225, 0])];
      const skins = [1, -1].map((s) => ({ side: s, kind: 'panel', S: 2.5e3, T: 0.25, cat: 'gypsum', mass: w * h * 9, label: 'Plasterboard', L: [L(key('board', w, h, 0.013, 'gypsum'), [0, 0, s * 0.054], paintIn[s > 0 ? 0 : 2])] }));
      return { type: 'stud', label: 'Stud wall', mat: 'timber', S: 10e3, T: 0.5, mass: w * h * 20, cat: 'timber', core, skins, span: 1 };
    },
  });
  for (const u of [-3.3, 1.5]) {
    const de = P.add({ type: 'door', label: 'Door', mat: 'fit', S: 6e3, T: 0.3, mass: 28, cat: 'timber', weak: true, ground: true, m: frame(u + 0.45, 1.025, 0), h: [0.45, 1.025, 0.05], core: [L(key('dframe', 0.78, 1.99)), L(key('dleaf', 0.76, 1.95, 'int'), [0, -0.01, 0]), L(key('dhw', 0.76, 1.95, 'int'), [0, -0.01, 0])] });
    mid.carriers.push({ el: de, u0: u, u1: u + 0.9, ytop: 2.05 });
  }
  link(P, mid);
  const stack = chimney(P, 0, 0, 0.75, 0.6, 8.55, { plasterTo: 6.3, mat: 'render', col: 0xe9e6df, paint: (y0) => paintIn[y0 > 2.6 ? 1 : 0] });
  for (const e of stack) for (const f of mid.all) if (Math.abs(f.y0 - e.y0) < 0.3 && (Math.abs(f.u1 + 0.375) < 0.01 || Math.abs(f.u0 - 0.375) < 0.01)) P.tie(e, f);
  {
    const k = P.add({ type: 'fit', label: 'Tiled stove', mat: 'fit', S: 12e3, T: 0.4, mass: 600, cat: 'inert', crumble: true, ground: true, m: frame(0, 0, 0.62, 0), h: [0.4, 1.1, 0.3], bc: [0, 1.1, 0], core: [L('stove')] });
    P.tie(k, stack[0]);
  }
  const strips = [], floorAt = 2.7, jd = 0.22;
  const xs = cellsOf(-(hw - 0.29), hw - 0.29, -hw, g, [[0, 1]], [])[0];
  for (const s of [1, -1]) for (const c of xs) {
    const w = c.u1 - c.u0, x = (c.u0 + c.u1) / 2, inStack = c.u1 > -0.4 && c.u0 < 0.4;
    if (s > 0 && x > 2.6 && x < 3.8) continue; // the stairwell
    const za = inStack ? 0.3 : 0.06, zb = hd - 0.293, L2 = zb - za, zc = s * (za + zb) / 2;
    const core = [L(key('board', w, L2, 0.022, 'fboard', 'y'), [0, 0, 0])];
    for (let j = 0; j < (w > 0.4 ? 2 : 1); j++) core.push(L(key('joist', L2, jd), [-w / 2 + (w / (w > 0.4 ? 2 : 1)) * (j + 0.5), -0.011 - jd / 2, 0]));
    if (Math.round(x * 3) % 4 === 0) core.push(L(key('cable', w, 0.02), [0, -0.12, 0]));
    const skins = [{ side: -1, kind: 'panel', S: 2.5e3, T: 0.25, cat: 'gypsum', mass: w * L2 * 9, label: 'Ceiling', L: [L(key('board', w, L2, 0.0125, 'gypsum', 'y'), [0, -0.011 - jd - 0.00625, 0], 0xf6f6f2)] }];
    if (Math.abs(x + 2.7) < 0.35 || Math.abs(x - 3) < 0.35) skins[0].L.push(L('pend', [0, -0.011 - jd - 0.0125, 0]));
    const e = P.add({ type: 'floor', label: 'Floor joists', mat: 'timber', S: 20e3, T: 0.6, mass: w * L2 * 28, cat: 'timber', ax: 1, span: 1, need: 2, m: frame(x, floorAt - 0.011, zc, s > 0 ? 0 : Math.PI), h: [w / 2, (jd + 0.022) / 2, L2 / 2], bc: [0, -jd / 2, 0], core, skins });
    e.x0 = c.u0; e.x1 = c.u1; e.z = zc;
    e.sup.push(...at(walls[s > 0 ? 'front' : 'back'].R, s > 0 ? x : -x, 2.55));
    if (inStack) e.sup.push(stack[5]); else e.sup.push(...at(mid, x, 2.3));
    strips.push(e);
  }
  for (const a of strips) for (const b of strips) if (a.id < b.id && Math.sign(a.z) === Math.sign(b.z) && Math.abs(a.x1 - b.x0) < 0.01) P.tie(a, b);
  P.add({ type: 'stairs', label: 'Stairs', mat: 'timber', S: 10e3, T: 0.4, mass: 150, cat: 'timber', ground: true, m: frame(3.0, 0, 1.75, Math.PI), h: [0.45, 1.35, 1.6], bc: [0, 1.35, 0], core: [L(key('stairs', 2.7, 3.2, 0.86, 14))] });
  // the roof: rafters at 600 with insulation between, boarding, felt, battens and tiles; gypsum
  // underneath (the rooms upstairs are in the roof)
  const TH = Math.PI / 4, YB = 3.85, YR = YB + hd, sMax = (hd + 0.45) / Math.cos(TH), nRow = 4, lRow = sMax / nRow;
  const lc = (dy, dz) => [0, Math.cos(TH) * dy + Math.sin(TH) * dz, -Math.sin(TH) * dy + Math.cos(TH) * dz];
  const colsX = [-hw - 0.4];
  for (let x = -hw; x <= hw + 1e-6; x += g) colsX.push(x);
  colsX.push(hw + 0.4);
  const rc = [[], []];
  for (const [si, ry] of [[0, 0], [1, Math.PI]]) {
    for (let r = 0; r < nRow; r++) {
      const s0 = r * lRow, sc = s0 + lRow / 2, row = [];
      for (let ci = 0; ci < colsX.length - 1; ci++) {
        const xa = colsX[ci], xb = colsX[ci + 1], w = xb - xa, xc = (xa + xb) / 2, X = xc;
        const verge = ci === 0 || ci === colsX.length - 2;
        const yc = YR - sc * Math.sin(TH), zc = (si === 0 ? 1 : -1) * sc * Math.cos(TH);
        const core = [L(key('board', w, lRow, 0.022, 'ply', 'y'), [0, -0.011, 0])];
        if (!verge) core.push(L(key('joist', lRow, 0.22), [-w / 2 + 0.0235, -0.022 - 0.11, 0]));
        const skins = [];
        const gg = lRow / Math.round(lRow / 0.345), bat = [];
        for (let z = -lRow / 2 + gg * 0.5; z < lRow / 2; z += gg) bat.push(L(key('batten', w), [0, 0.0125 + 0.025, z]));
        skins.push({ side: 1, kind: 'tiles', S: 4e3, T: 0.25, cat: 'inert', mass: w * lRow * 45, label: 'Roof tiles', L: [L(key('tiles', w, lRow, 'roman', roofC), [0, 0.05, 0]), ...bat] });
        skins.push({ side: 1, kind: 'panel', S: 2e3, T: 0.2, cat: 'mixed', mass: w * lRow * 1.5, label: 'Underlay', L: [L(key('board', w, lRow, 0.002, 'felt', 'y'), [0, 0.001, 0])] });
        if (!verge && r < nRow - 1) {
          core.push(L(key('batt', Math.max(0.05, w - 0.06), lRow - 0.02, 0.2), [0.02, -0.13, 0], null, [Math.PI / 2, 0, 0]));
          skins.push({ side: -1, kind: 'panel', S: 2.5e3, T: 0.25, cat: 'gypsum', mass: w * lRow * 9, label: 'Plasterboard', L: [L(key('board', w, lRow, 0.013, 'gypsum', 'y'), [0, -0.022 - 0.22 - 0.0065, 0], paintIn[1])] });
        }
        if (r === 0 && si === 0) skins[0].L.push(L(key('ridge', w + 0.01, roofC), (() => { const q = lc(0.08, 0); return [0, q[1], q[2] - lRow / 2]; })(), null, [-TH, 0, 0]));
        if (r === nRow - 1) {
          const e0 = lRow / 2;
          core.push(L(key('fascia', w, 0.18), (() => { const q = lc(-0.1, 0.0); return [0, q[1], q[2] + e0]; })(), trimC, [-TH, 0, 0]));
          core.push(L(key('gutter', w, 0x2a2a2a), (() => { const q = lc(-0.05, 0.08); return [0, q[1], q[2] + e0]; })(), null, [-TH, 0, 0]));
        }
        if (verge) core.push(L(key('barge', lRow + 0.01), [ci === 0 ? -w / 2 : w / 2, -0.06, 0], trimC));
        const e = P.add({ type: 'roof', label: 'Roof', mat: 'timber', S: 12e3, T: 0.45, mass: w * lRow * 22, cat: 'mixed', ax: 1, span: 2, m: frame(X, yc, zc, ry, TH), h: [w / 2, 0.15, lRow / 2], bc: [0, -0.08, 0], core, skins });
        if (r === nRow - 1 || r === nRow - 2) {
          const wall = walls[si === 0 ? 'front' : 'back'].R, u = si === 0 ? xc : -xc;
          e.sup.push(...wall.all.filter((c) => Math.abs(c.y1 - 3.6) < 0.01 && u >= c.u0 - 0.05 && u <= c.u1 + 0.05));
        }
        if (ci > 0) P.tie(row[ci - 1], e);
        if (r > 0) P.tie(rc[si][r - 1][ci], e);
        row.push(e);
      }
      rc[si].push(row);
    }
  }
  // rafters bear on each other at the ridge, and the gable frames carry the verges
  for (let ci = 0; ci < rc[0][0].length; ci++) P.tie(rc[0][0][ci], rc[1][0][ci]);
  for (const si of [0, 1]) for (let r = 0; r < nRow; r++) {
    const row = rc[si][r];
    for (const [ci, sk] of [[1, 'left'], [row.length - 2, 'right']]) {
      const e = row[ci], p = pos(e), u = sk === 'left' ? p.z : -p.z;
      e.sup.push(...walls[sk].R.all.filter((c) => c.y0 >= 3.59 && Math.abs((c.u0 + c.u1) / 2 - u) < 0.65 && c.y1 > p.y - 0.8));
    }
  }
  // the roof bays carry each other down the slope: the top row hangs off the ridge, so the
  // bottom ones carry the rest (the eaves bays rest on the walls)
  for (const si of [0, 1]) for (let r = 0; r < nRow - 1; r++) for (let ci = 0; ci < colsX.length - 1; ci++) rc[si][r][ci].sup.push(rc[si][r + 1][ci]);
  // inside
  const style = rng.int(0, 3);
  for (let i = 0; i < 5; i++) P.add({ type: 'fit', label: 'Kitchen unit', mat: 'fit', S: 5e3, T: 0.3, mass: 35, cat: 'mixed', ground: true, m: frame(-4.8 + 0.6 * i + 0.3, 0, -(hd - 0.29) + 0.3, 0), h: [0.3, 0.44, 0.31], bc: [0, 0.44, 0], core: [L(key('kunit', 0.6, style, i === 2 ? 1 : 0))] });
  const onStrip = (x, z) => strips.filter((s) => x >= s.x0 - 0.05 && x <= s.x1 + 0.05 && Math.sign(z) === Math.sign(s.z));
  for (const [label, part, x, z, ry, hh, m] of [['Bath', 'bath', 4.2, -2.2, Math.PI / 2, [0.86, 0.29, 0.36], 45], ['Toilet', 'wc', 3.0, -(hd - 0.29) + 0.36, 0, [0.2, 0.42, 0.35], 25], ['Basin', 'basin', 2.2, -(hd - 0.29) + 0.3, 0, [0.28, 0.45, 0.25], 15]]) {
    const e = P.add({ type: 'fit', label, mat: 'fit', S: 5e3, T: 0.3, mass: m, cat: 'mixed', m: frame(x, floorAt + 0.012, z, ry), h: hh, bc: [0, hh[1], 0], core: [L(part)] });
    e.sup.push(...onStrip(x, z));
  }
  for (const sk of ['front', 'back']) for (const hl of H[sk]) {
    if (hl.kind !== 'win') continue;
    const u = (hl.u0 + hl.u1) / 2, n = half[sk] - 0.29 - 0.06;
    const r = P.add({ type: 'fit', label: 'Radiator', mat: 'fit', S: 4e3, T: 0.3, mass: 22, cat: 'metal', m: sideFrame(SIDE[sk], u, 0.48, n), h: [0.45, 0.3, 0.05], core: [L(key('rad', 0.9, 0.55))] });
    r.sup.push(...at(walls[sk].R, u, 0.6), ...at(walls[sk].R, u, 0.3));
  }
  return P;
}

// ------------------------------------------------------------------------- a block garage
function garage(P, rng) {
  const W = 3.6, D = 6.3, hw = W / 2, hd = D / 2, g = 0.9, rows = [];
  for (let r = 0; r < 5; r++) rows.push([r * 0.45, (r + 1) * 0.45]);
  const rcol = rng.pick([0xd9d6cf, 0xe6e0d2, 0xc9c6bf, 0xb9b5ad]), doorC = rng.pick([0xf4f4f0, 0x3b5f8a, 0x6b6e70, 0x8a2b1f]);
  P.hx = hw + 1.4; P.hz = hd + 1.4;
  P.name = 'Block garage';
  const H = { front: [{ u0: -1.2, u1: 1.2, y0: 0, y1: 2.1, kind: 'up' }], back: [{ u0: -0.45, u1: 0.45, y0: 0.9, y1: 1.8, kind: 'win', style: 'c1' }], left: [], right: [{ u0: 1.0, u1: 1.9, y0: 0, y1: 2.0, kind: 'door', style: 'glaz' }] };
  const half = { front: hd, back: hd, left: hw, right: hw };
  const walls = {};
  for (const sk of ['front', 'back', 'left', 'right']) {
    const ry = SIDE[sk], hf = half[sk], long = sk === 'front' || sk === 'back', A = long ? -hw : -hd;
    const R = run(P, {
      ry, n: hf - 0.1075, t: 0.215, a: long ? -hw : -hd + 0.215, b: long ? hw : hd - 0.215, A, g, rows, holes: H[sk], span: 1,
      cell: (c) => {
        const w = c.u1 - c.u0, h = c.y1 - c.y0;
        return {
          type: 'block', label: 'Blockwork', mat: 'masonry', S: 45e3, T: 0.6, cat: 'inert', crumble: true, mass: w * h * 0.215 * 1900,
          core: [L(key('block', w, h, mod(c.u0 - A, 0.45), 0.215, 0))],
          skins: [{ side: 1, kind: 'crumble', S: 9e3, T: 0.3, cat: 'inert', mass: w * h * 0.02 * 1800, label: 'Render', L: [L(key('board', w, h, 0.02, 'render'), [0, 0, 0.1175], rcol)] }],
        };
      },
    });
    for (const hl of H[sk]) {
      const w = hl.u1 - hl.u0;
      const lin = P.add({ type: 'lintel', label: 'Concrete lintel', mat: 'conc', S: 80e3, T: 0.7, mass: (w + 0.3) * 0.215 * 0.15 * 2400, cat: 'inert', crumble: true, m: sideFrame(ry, (hl.u0 + hl.u1) / 2, hl.y1 + 0.075, hf - 0.1075), h: [w / 2 + 0.15, 0.075, 0.1075], core: [L(key('cbox', w + 0.3, 0.15, 0.215, 0xb9b6ae))] });
      lin.sup.push(...along(R, hl.u0 - 0.15, hl.u0, hl.y1 + 0.05), ...along(R, hl.u1, hl.u1 + 0.15, hl.y1 + 0.05));
      R.carriers.push({ el: lin, u0: hl.u0, u1: hl.u1, ytop: hl.y1 + 0.15 });
      if (hl.kind === 'up') P.add({ type: 'door', label: 'Garage door', mat: 'steel', S: 9e3, T: 0.4, mass: 70, cat: 'metal', weak: true, ground: true, m: sideFrame(ry, 0, 1.05, hf - 0.16), h: [1.2, 1.05, 0.03], core: [L(key('updoor', 2.38, 2.08), null, doorC)] });
      else if (hl.kind === 'win') windowEl(P, ry, hf - 0.05, hl, { frameC: 0xffffff }).sup.push(...along(R, hl.u0, hl.u1, hl.y0 - 0.05));
      else doorEl(P, ry, hf - 0.08, hl, { style: 'glaz', frameC: 0xffffff, leafC: 0xffffff, label: 'Side door' });
    }
    link(P, R);
    walls[sk] = R;
  }
  for (const sk of ['left', 'right']) for (const e of walls[sk].all) for (const f of [...walls.front.all, ...walls.back.all]) {
    if (Math.abs(f.y0 - e.y0) > 0.01) continue;
    const pe = pos(e), pf = pos(f);
    if (Math.hypot(pe.x - pf.x, pe.z - pf.z) < 0.75) P.tie(e, f);
  }
  // timber purlins across the side walls, fibre cement sheets over them falling to the back
  const purl = [];
  for (const z of [-2.6, -0.85, 0.85, 2.6]) {
    const y = 2.25 + 0.11 + (z + hd) * 0.04;
    const e = P.add({ type: 'purlin', label: 'Purlin', mat: 'timber', S: 14e3, T: 0.5, mass: 25, cat: 'timber', span: 0, m: frame(0, y, z), h: [hw, 0.11, 0.0375], core: [L(key('joist', W, 0.22), null, null, [0, Math.PI / 2, 0])] });
    e.sup.push(...walls.left.all.filter((c) => c.y1 > 2.2 && Math.abs(c.u0 + c.u1 - 2 * z) / 2 < 0.6), ...walls.right.all.filter((c) => c.y1 > 2.2 && Math.abs(c.u0 + c.u1 + 2 * z) / 2 < 0.6));
    purl.push(e);
  }
  const fall = Math.atan(0.04), sheets = [];
  for (let i = 0; i < 4; i++) {
    const x = -hw - 0.1 + 0.95 * (i + 0.5);
    for (const [z0, z1] of [[-hd - 0.15, 0.1], [-0.1, hd + 0.15]]) {
      const zc = (z0 + z1) / 2, Ls = z1 - z0;
      const e = P.add({
        type: 'roof', label: 'Fibre cement roof', mat: 'board', S: 5e3, T: 0.25, mass: 0.95 * Ls * 15, cat: 'inert', crumble: true, ax: 2, span: 1,
        m: frame(x, 2.25 + 0.22 + 0.025 + (zc + hd) * 0.04, zc, 0, -Math.PI / 2 - fall), h: [0.5, Ls / 2, 0.03],
        core: [L(key('fcs', 1.0, Ls))],
      });
      e.sup.push(...purl.filter((p) => { const pz = pos(p).z; return pz > z0 && pz < z1; }));
      sheets.push(e);
    }
  }
  for (const a of sheets) for (const b of sheets) if (a.id < b.id && pos(a).distanceTo(pos(b)) < 1.0) P.tie(a, b);
  // a garden wall of fair-faced block along one side with its coping
  const wallZ = hd + 0.9;
  const GW = run(P, {
    ry: 0, n: wallZ, t: 0.215, a: -hw - 4.5, b: -hw - 0.3, A: -hw - 4.5, g, rows: [[0, 0.45], [0.45, 0.9], [0.9, 1.35]], holes: [], span: 1,
    cell: (c) => {
      const w = c.u1 - c.u0, h = c.y1 - c.y0, core = [L(key('block', w, h, mod(c.u0 + 6.3, 0.45), 0.215, 0))];
      if (c.y1 > 1.3) core.push(L(key('cbox', w, 0.06, 0.3, 0xc9c6bf), [0, h / 2 + 0.03, 0]));
      return { type: 'block', label: 'Garden wall', mat: 'masonry', S: 40e3, T: 0.6, cat: 'inert', crumble: true, mass: w * h * 0.215 * 1900, core };
    },
  });
  link(P, GW);
  return P;
}

// ------------------------------------------------------------------------- a concrete-framed office
// Flat slabs on columns (a 6 m grid, 2 x 2 bays, three storeys), precast spandrel panels and ribbon
// glazing, suspended ceilings, cable trays and ductwork, a parapet and the plant on the roof
function office(P, rng) {
  const S = 6, NB = 2, H = 3.6, T = 0.25, NS = 3, cs = 1.5, half = (S * NB) / 2;
  P.hx = half + 1.5; P.hz = half + 1.5;
  P.name = 'Concrete-framed office';
  const glassC = rng.pick([0x9fb3bf, 0x8aa0a8, 0xa9b8b0]), spanC = rng.pick([0xd6cfc2, 0xc8c4bc, 0xb9a48a]);
  const cols = [], slabs = [];
  for (let s = 0; s < NS; s++) {
    const layer = new Map();
    for (let i = 0; i <= NB; i++) for (let j = 0; j <= NB; j++) {
      const x = -half + i * S, z = -half + j * S, h = H - T, y0 = s * H;
      const e = P.add({ type: 'column', label: 'Concrete column', mat: 'conc', S: 600e3, T: 1.0, mass: 0.4 * 0.4 * h * 2400, cat: 'inert', crumble: true, rebar: true, ax: 0, m: frame(x, y0 + h / 2, z), h: [0.2, h / 2, 0.2], core: [L(key('col', h, 0.4))] });
      if (s === 0) e.ground = true; else e.sup.push(cols[s - 1].get(i + ',' + j));
      layer.set(i + ',' + j, e);
    }
    cols.push(layer);
  }
  const n = Math.round((S * NB) / cs);
  for (let s = 1; s <= NS; s++) {
    const grid = [];
    for (let i = 0; i < n; i++) {
      const row = [];
      for (let j = 0; j < n; j++) {
        const x = -half + cs * (i + 0.5), z = -half + cs * (j + 0.5), y = s * H - T / 2;
        const roofS = s === NS;
        const skins = roofS ? [{ side: 1, kind: 'panel', S: 2e3, T: 0.2, cat: 'mixed', mass: cs * cs * 8, label: 'Roof membrane', L: [L(key('board', cs, cs, 0.006, 'felt', 'y'), [0, T / 2 + 0.003, 0], 0x555555)] }]
          : [{ side: 1, kind: 'panel', S: 1.5e3, T: 0.2, cat: 'mixed', mass: cs * cs * 4, label: 'Carpet tiles', L: [L(key('board', cs, cs, 0.008, 'carpet', 'y'), [0, T / 2 + 0.004, 0], 0x4f5a63)] }];
        const e = P.add({ type: 'slab', label: 'Concrete slab', mat: 'conc', S: 250e3, T: 1.0, mass: cs * cs * T * 2400, cat: 'inert', crumble: true, rebar: true, ax: 1, span: 2, m: frame(x, y, z), h: [cs / 2, T / 2, cs / 2], core: [L(key('slab', cs, cs, T))], skins });
        // the four panels round a column sit on it
        for (const [di, dj] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const ci = (i + di) / (S / cs), cj = (j + dj) / (S / cs);
          if (Number.isInteger(ci) && Number.isInteger(cj)) { const c = cols[s - 1].get(ci + ',' + cj); if (c) e.sup.push(c); }
        }
        if (i > 0) P.tie(grid[i - 1][j], e);
        if (j > 0) P.tie(row[j - 1], e);
        row.push(e);
      }
      grid.push(row);
    }
    slabs.push(grid);
  }
  // facade: spandrel panels at each floor edge and the ribbon glazing over them
  const sides = [['front', 0], ['right', Math.PI / 2], ['back', Math.PI], ['left', -Math.PI / 2]];
  for (const [, ry] of sides) {
    for (let s = 0; s < NS; s++) {
      let prevG = null;
      for (let k = 0; k < n; k++) {
        const u = -half + cs * (k + 0.5), y0 = s * H, nn = half + 0.1;
        // the slab panel at this edge (or the ground)
        const c = Math.cos(ry), sn = Math.sin(ry), wx = u * c + (half - 0.5) * sn, wz = -u * sn + (half - 0.5) * c;
        const ii = Math.min(n - 1, Math.max(0, Math.floor((wx + half) / cs))), jj = Math.min(n - 1, Math.max(0, Math.floor((wz + half) / cs)));
        let base = null, gy0 = 0;
        if (s > 0) {
          base = P.add({ type: 'spandrel', label: 'Precast panel', mat: 'conc', S: 80e3, T: 0.7, mass: cs * 1.0 * 0.15 * 2400, cat: 'inert', crumble: true, m: sideFrame(ry, u, y0 + 0.25, nn), h: [cs / 2 - 0.01, 0.5, 0.075], core: [L(key('span', cs - 0.02, 1.0, 0.15), null, spanC)] });
          base.sup.push(slabs[s - 1][ii][jj]);
          gy0 = y0 + 0.75;
        }
        const gh = (s + 1) * H - T - gy0 - (s === NS - 1 ? 0 : 0);
        const ge = P.add({
          type: 'window', label: 'Curtain walling', mat: 'fit', S: 9e3, T: 0.35, mass: cs * gh * 25, cat: 'metal', weak: true, m: sideFrame(ry, u, gy0 + gh / 2, nn - 0.05), h: [cs / 2, gh / 2, 0.075],
          core: [L(key('cw', cs, gh))],
          skins: [{ side: 0, kind: 'glass', S: 1.2e3, T: 0.1, cat: 'inert', mass: cs * gh * 25, label: 'Glass', L: [L(key('glass', cs - 0.06, gh - 0.1), [0.0, 0, 0.02], glassC)] }],
        });
        if (base) ge.sup.push(base); else ge.ground = true;
        ge.sup.push(slabs[s][ii][jj]);
        if (prevG) P.tie(prevG, ge);
        prevG = ge;
      }
    }
    // the parapet round the roof
    for (let k = 0; k < n; k++) {
      const u = -half + cs * (k + 0.5), c = Math.cos(ry), sn = Math.sin(ry);
      const wx = u * c + (half - 0.5) * sn, wz = -u * sn + (half - 0.5) * c;
      const ii = Math.min(n - 1, Math.max(0, Math.floor((wx + half) / cs))), jj = Math.min(n - 1, Math.max(0, Math.floor((wz + half) / cs)));
      const e = P.add({ type: 'parapet', label: 'Parapet', mat: 'conc', S: 120e3, T: 0.8, mass: cs * 0.9 * 0.2 * 2400, cat: 'inert', crumble: true, rebar: true, m: sideFrame(ry, u, NS * H + 0.45, half - 0.1), h: [cs / 2, 0.45, 0.1], core: [L(key('cbox', cs, 0.9, 0.2, 0xb9b6ae)), L(key('cbox', cs, 0.04, 0.28, 0x8f9396), [0, 0.47, 0])] });
      e.sup.push(slabs[NS - 1][ii][jj]);
    }
  }
  // suspended ceilings, cable trays and ductwork hung off the slab above
  const cc = 3;
  for (let s = 0; s < NS; s++) {
    const y = (s + 1) * H - T - 0.62;
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      const x = -half + cc * (i + 0.5), z = -half + cc * (j + 0.5);
      const e = P.add({ type: 'ceiling', label: 'Suspended ceiling', mat: 'board', S: 2e3, T: 0.2, mass: cc * cc * 6, cat: 'gypsum', ax: 1, span: 1, m: frame(x, y, z), h: [cc / 2, 0.03, cc / 2], core: [L(key('ctile', cc, cc))] });
      e.sup.push(...slabs[s].flat().filter((sl) => { const p = pos(sl); return Math.abs(p.x - x) < cc / 2 && Math.abs(p.z - z) < cc / 2; }));
    }
    for (const [part, z, hh] of [[key('tray', 11.4), -0.6, 0.05], [key('duct', 11.4, 0.2), 0.8, 0.22]]) {
      const e = P.add({ type: 'fit', label: part.startsWith('duct') ? 'Ductwork' : 'Cable tray', mat: 'steel', S: 6e3, T: 0.3, mass: 60, cat: 'metal', ax: 1, m: frame(0, (s + 1) * H - T - 0.35, z), h: [5.7, hh, 0.2], core: [L(part)] });
      e.sup.push(...slabs[s].flat().filter((sl) => { const p = pos(sl); return Math.abs(p.z - z) < 0.8; }).slice(0, 8));
    }
  }
  for (const [x, z] of [[-2.5, -2], [2.5, 1.5]]) {
    const e = P.add({ type: 'fit', label: 'Air conditioning unit', mat: 'steel', S: 8e3, T: 0.3, mass: 180, cat: 'metal', m: frame(x, NS * H + 0.4 + 0.006, z), h: [0.52, 0.42, 0.23], core: [L('ac')] });
    e.sup.push(...slabs[NS - 1].flat().filter((sl) => { const p = pos(sl); return Math.abs(p.x - x) < 1 && Math.abs(p.z - z) < 1; }));
  }
  return P;
}

// ------------------------------------------------------------------------- a steel portal shed
// Universal beam columns and rafters, Z purlins and side rails, profiled sheeting with rooflights,
// a blockwork dwarf wall inside, a roller shutter door, gutters
function steelShed(P, rng) {
  const SPAN = 15, BAY = 6, NB = 4, EAV = 5.5, PITCH = (10 * Math.PI) / 180, hs = SPAN / 2, hl = (BAY * NB) / 2;
  const sheetC = rng.pick([0x7d8b74, 0x5b6e7d, 0x9aa1a4, 0x8a3a2e, 0x4d6a54]), steelC = rng.pick([0x3a5f8f, 0xb0b4b8, 0x8f2f25, 0x4a4f55]);
  P.hx = hs + 1.6; P.hz = hl + 2;
  P.name = 'Steel portal frame shed';
  const ridgeY = EAV + hs * Math.tan(PITCH);
  const cols = [], rafters = [];
  const basis = (ax, ay, az, p) => new THREE.Matrix4().makeBasis(ax, ay, az).setPosition(p);
  for (let f = 0; f <= NB; f++) {
    const z = -hl + f * BAY;
    const pair = [];
    for (const sx of [-1, 1]) {
      const c = P.add({ type: 'column', label: 'Steel column', mat: 'steel', S: 450e3, T: 1.2, mass: 5.5 * 54, cat: 'metal', ground: true, ax: 0, m: frame(sx * (hs - 0.2), EAV / 2, z, Math.PI / 2), h: [0.09, EAV / 2, 0.2], core: [L(key('ibeam', EAV, 0.4, 0.18, 0.013, 0.008), null, steelC)] });
      pair.push(c);
    }
    cols.push(pair);
    const L2 = hs / Math.cos(PITCH), rr = [];
    for (const sx of [-1, 1]) {
      const ax = new THREE.Vector3(0, 0, 1), ay = new THREE.Vector3(sx * Math.cos(PITCH), Math.sin(PITCH), 0).normalize().multiplyScalar(-1);
      const az = new THREE.Vector3().crossVectors(ax, ay);
      const mid = new THREE.Vector3(sx * hs / 2, EAV + (hs / 2) * Math.tan(PITCH) + 0.18, z);
      const e = P.add({ type: 'rafter', label: 'Steel rafter', mat: 'steel', S: 250e3, T: 1.0, mass: L2 * 45, cat: 'metal', ax: 0, span: 1, m: basis(ax, ay, az, mid), h: [0.09, L2 / 2, 0.18], core: [L(key('ibeam', L2, 0.36, 0.17, 0.0115, 0.008), null, steelC)] });
      e.sup.push(pair[sx < 0 ? 0 : 1]);
      rr.push(e);
    }
    P.tie(rr[0], rr[1]);
    rafters.push(rr);
  }
  // purlins (6 a slope) and the sheets on them, rooflights every few bays
  const nP = 6, purl = [];
  for (let b = 0; b < NB; b++) {
    const z = -hl + (b + 0.5) * BAY;
    for (const sx of [-1, 1]) {
      for (let k = 0; k < nP; k++) {
        const t = (k + 0.3) / nP, x = sx * hs * (1 - t), y = EAV + hs * t * Math.tan(PITCH) + 0.38;
        const e = P.add({ type: 'purlin', label: 'Z purlin', mat: 'steel', S: 18e3, T: 0.5, mass: BAY * 9, cat: 'metal', m: frame(x, y, z, Math.PI / 2, sx * PITCH, 0), h: [BAY / 2, 0.1, 0.07], core: [L(key('zp', BAY - 0.02))] });
        e.sup.push(rafters[b][sx < 0 ? 0 : 1], rafters[b + 1][sx < 0 ? 0 : 1]);
        e.bay = b; e.sx = sx; e.k = k;
        purl.push(e);
      }
    }
  }
  const sheets = [];
  const SL = hs / Math.cos(PITCH) + 0.25, nd = 2, ls = SL / nd;
  for (let b = 0; b < NB; b++) for (const sx of [-1, 1]) for (let k = 0; k < 3; k++) for (let d = 0; d < nd; d++) {
    const zc = -hl + b * BAY + 1 + 2 * k, sc = ls * (d + 0.5);
    const x = sx * (sc * Math.cos(PITCH)), y = ridgeY + 0.5 - sc * Math.sin(PITCH);
    const light = (b + k + d) % 5 === 2;
    // x along the shed (flipped on the left slope so the basis stays right-handed), y down the
    // slope, z out of the roof
    const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, sx), new THREE.Vector3(sx * Math.cos(PITCH), -Math.sin(PITCH), 0), new THREE.Vector3(sx * Math.sin(PITCH), Math.cos(PITCH), 0)).setPosition(x, y, zc);
    const core = [L(key(light ? 'rlight' : 'sheet', 2, ls), null, light ? null : sheetC)];
    if (d === nd - 1) core.push(L(key('gutter', 2.0, 0x8a9094), [0, ls / 2 + 0.05, -0.06], null, [0, 0, 0]));
    const e = P.add({ type: 'roof', label: light ? 'Rooflight' : 'Roof sheet', mat: 'board', S: light ? 2e3 : 5e3, T: 0.3, mass: 2 * ls * 7, cat: light ? 'mixed' : 'metal', ax: 2, span: 1, m, h: [1, ls / 2, 0.025], bc: [0, 0, 0.02], core });
    e.sup.push(...purl.filter((p) => p.bay === b && p.sx === sx));
    sheets.push(e);
  }
  for (const a of sheets) for (const b of sheets) if (a.id < b.id && pos(a).distanceTo(pos(b)) < 2.3) P.tie(a, b);
  // dwarf wall of blockwork, sheeted above on side rails
  const half = { front: hl, back: hl, left: hs, right: hs };
  for (const sk of ['front', 'back', 'left', 'right']) {
    const ry = SIDE[sk], long = sk === 'left' || sk === 'right', len = long ? hl : hs, hf = half[sk];
    const holes = sk === 'front' ? [{ u0: -2.2, u1: 2.2, y0: 0, y1: 4.5 }] : [];
    const blk = run(P, {
      ry, n: hf - 0.1075 - 0.45, t: 0.215, a: -len + 0.45, b: len - 0.45, A: -len, g: 1.8, rows: [[0, 0.45], [0.45, 0.9], [0.9, 1.35]], holes, span: 1,
      cell: (c) => {
        const w = c.u1 - c.u0, h = c.y1 - c.y0;
        return { type: 'block', label: 'Blockwork', mat: 'masonry', S: 45e3, T: 0.6, cat: 'inert', crumble: true, mass: w * h * 0.215 * 1900, core: [L(key('block', w, h, mod(c.u0 + len, 0.45), 0.215, 0))] };
      },
    });
    link(P, blk);
    // sheets above the blockwork: 2 m wide, up to the eaves (stepped under the verge on the gables)
    const nC = Math.round((2 * len) / 2);
    let prev = null;
    for (let k = 0; k < nC; k++) {
      const u0 = -len + k * 2, u1 = u0 + 2, uc = (u0 + u1) / 2;
      const overDoor = sk === 'front' && u1 > -2.2 && u0 < 2.2, base = overDoor ? 4.6 : 1.35;
      let top = EAV;
      if (!long) top = EAV + Math.max(0, hs - Math.abs(uc) - 0.2) * Math.tan(PITCH);
      const h = top - base;
      const e = P.add({ type: 'cladding', label: 'Wall sheet', mat: 'board', S: 5e3, T: 0.3, mass: 2 * h * 7, cat: 'metal', ax: 2, span: 1, m: sideFrame(ry, uc, base + h / 2, hf), h: [1, h / 2, 0.03], core: [L(key('sheet', 2, h), [0, 0, -0.035], sheetC)] });
      e.sup.push(...blk.all.filter((c) => c.y1 > 1.3 && Math.min(c.u1, u1) - Math.max(c.u0, u0) > 0.1));
      if (!e.sup.length) e.ground = true;
      if (prev) P.tie(prev, e);
      prev = e;
    }
  }
  P.add({ type: 'door', label: 'Roller shutter', mat: 'steel', S: 9e3, T: 0.4, mass: 220, cat: 'metal', weak: true, ground: true, m: sideFrame(0, 0, 2.25, hl - 0.2), h: [2.2, 2.25, 0.1], core: [L(key('shutter', 4.4, 4.3), [0, -0.1, 0])] });
  return P;
}

// ------------------------------------------------------------------------- catalogue
export const KINDS = {
  brick: { size: 'house', make: (P, rng) => irish(P, rng, { render: false }) },
  render: { size: 'house', make: (P, rng) => irish(P, rng, { render: true }) },
  swedish: { size: 'house', make: (P, rng) => swedish(P, rng) },
  garage: { size: 'small', make: (P, rng) => garage(P, rng) },
  office: { size: 'big', make: (P, rng) => office(P, rng) },
  shed: { size: 'big', make: (P, rng) => steelShed(P, rng) },
};
export const SIZES = { house: ['brick', 'render', 'swedish', 'brick'], small: ['garage'], big: ['office', 'shed'] };

// the plan of a building of `kind` laid out from `seed`; resolves references to element ids
export function makePlan(kind, seed) {
  const P = new Plan(kind, seed);
  KINDS[kind].make(P, P.rng);
  for (const e of P.els) {
    e.sup = [...new Set(e.sup.filter(Boolean))].filter((s) => s !== e);
    e.tie = [...new Set(e.tie.filter(Boolean))].filter((s) => s !== e);
    if (!e.sup.length && !e.ground && !e.tie.length) e.ground = true;
    e.need = Math.min(e.need, Math.max(1, e.sup.length));
  }
  return P;
}
