// Trees that give way, and trees cut up.
// Push a standing tree hard enough and high enough and its root plate fails: it leans and creaks
// while you push, then the roots tear out of the ground and it goes over the way you pushed it,
// slowly at first. Digging round a tree cuts its roots, so it takes less to push over, and once it
// is undermined it falls by itself towards the hole.
// The grapple saw cuts stems. A standing tree cut through leaves a stump (dig round it and push it
// out like a tree) and the top either goes over or stays in the jaws; a tree on the ground is cut
// into lengths. Every piece - a whole tree, a top with its crown, a log, a stump on its root plate -
// is a length of stem [a, b] (metres up from the root collar) with or without the crown and the
// root plate, and on the ground a rigid body like the logs: push it about, roll it, pick it up
// with a grapple or a thumb, load it on a lorry.
import * as THREE from 'three';
import { lathe, merge, cylBetween, paint } from '../gfx/geom.js';
import { LOOSE_SOIL } from './terrain.js';
import { SPECIES_KEYS, speciesOf } from './trees.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _ax = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

// how firmly roots are anchored on each site: frozen ground holds, sand and thin soil let go
const ANCHOR = { forest: 1, countryside: 0.85, winter: 1.6, quarry: 0.8, coast: 0.65, city: 1, ireland: 0.75, sweden: 0.95, mine: 0.7 };
// critical turning moment of a root plate, from tree-pulling trials: about this much per kg of stem
const NM_PER_KG = 110;
// the forest geometry (trees.js): where the stem ends, the span of the crown, the stem's taper
const SP = (T) => speciesOf(T.kind);
const WOOD = 800; // kg/m3, green timber
const MIN_LEN = 0.35; // the shortest length the saw will take off

// stem radius (m) at height y (m) up a stem: a tree as the forest draws it, or one of the site's
// logs (kind 'log': H is its length, r0 / r1 the radius at the butt / the top end)
function trunkR(T, y) {
  if (T.kind === 'log') return T.r0 + (T.r1 - T.r0) * clamp(y / T.H, 0, 1);
  const S = SP(T), H = T.H, u = clamp(y / H, 0, S.top);
  return 0.9 * H * (S.r[0] + ((S.r[1] - S.r[0]) * u) / S.top);
}
// volume of stem between two heights, and the height of its centroid
function stemVol(T, a, b) {
  const n = 10;
  let v = 0, m = 0;
  for (let i = 0; i < n; i++) {
    const y = a + ((i + 0.5) / n) * (b - a), r = trunkR(T, y), dv = Math.PI * r * r;
    v += dv; m += dv * y;
  }
  return { v: (v * (b - a)) / n, y: v > 0 ? m / v : (a + b) / 2 };
}
const stemTop = (T) => SP(T).top * T.H;
const fullSeg = (T) => ({ a: 0, b: T.H, plate: true, crown: true });

// bark a little out of round, the same at a cut end as on the stem
const RADIAL = 12;
const wob = (a, y, seed) => 1 + 0.045 * Math.sin(a * 3 + seed + y * 0.7) + 0.025 * Math.sin(a * 7 + y * 2.3 + seed * 2);

// a length of stem from y0 to y1 (m, tree frame): a bark tube with the forest's taper
function trunkSegment(T, y0, y1, color) {
  const seed = T.seed;
  const n = Math.max(2, Math.min(24, Math.ceil((y1 - y0) / 0.6) + 1));
  const pos = [], uv = [], idx = [];
  for (let i = 0; i < n; i++) {
    const y = y0 + ((y1 - y0) * i) / (n - 1), r = trunkR(T, y);
    for (let j = 0; j <= RADIAL; j++) {
      const a = (j / RADIAL) * TAU, w = wob(a, y, seed);
      pos.push(Math.cos(a) * r * w, y, Math.sin(a) * r * w);
      uv.push((j / RADIAL) * 3, y / 1.6);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < RADIAL; j++) {
    const a = i * (RADIAL + 1) + j, b = a + RADIAL + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return paint(g, color ?? SP(T).bark, { noise: 0.1 });
}

// the sawn ends: discs of end grain at each cut ([height, +1 up / -1 down]), following the bark
function endDiscs(T, ends) {
  const pos = [], uv = [], seed = T.seed;
  for (const [y, dir] of ends) {
    const r = trunkR(T, y);
    for (let j = 0; j < RADIAL; j++) {
      const a0 = (j / RADIAL) * TAU, a1 = ((j + 1) / RADIAL) * TAU;
      const p0 = [Math.cos(a0) * r * wob(a0, y, seed), y, Math.sin(a0) * r * wob(a0, y, seed)];
      const p1 = [Math.cos(a1) * r * wob(a1, y, seed), y, Math.sin(a1) * r * wob(a1, y, seed)];
      const t0 = [0.5 + 0.47 * Math.cos(a0), 0.5 + 0.47 * Math.sin(a0)], t1 = [0.5 + 0.47 * Math.cos(a1), 0.5 + 0.47 * Math.sin(a1)];
      // counter-clockwise seen from the side it faces
      const [pa, ta, pb, tb] = dir > 0 ? [p1, t1, p0, t0] : [p0, t0, p1, t1];
      pos.push(0, y, 0, ...pa, ...pb);
      uv.push(0.5, 0.5, ...ta, ...tb);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return paint(g, 0xffffff, { noise: 0.05 });
}

// the triangles of a (non-indexed) geometry that pass a test, with all their attributes
function keepTris(geo, keep) {
  const pos = geo.attributes.position, kept = [];
  for (let k = 0; k < pos.count; k += 3) if (keep(pos, k)) kept.push(k);
  const out = new THREE.BufferGeometry();
  for (const name of Object.keys(geo.attributes)) {
    const src = geo.attributes[name], n = src.itemSize * 3, arr = new Float32Array(kept.length * n);
    kept.forEach((k, i) => arr.set(src.array.subarray(k * src.itemSize, k * src.itemSize + n), i * n));
    out.setAttribute(name, new THREE.BufferAttribute(arr, src.itemSize));
  }
  return out;
}

// a torn-out root plate (unit radius): a lumpy disc of soil, the old ground surface on top, roots
// sticking out of the rim and the underside
function rootPlateGeometry(top, soil) {
  const prof = [[0.001, -0.62], [0.4, -0.56], [0.76, -0.38], [0.98, -0.16], [1.03, -0.03], [0.92, 0.04], [0.5, 0.075], [0.001, 0.085]];
  const g = lathe(prof, 14).toNonIndexed();
  const pos = g.attributes.position, n = pos.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), z = pos.getZ(i), r = Math.hypot(x, z), y = pos.getY(i);
    const a = Math.atan2(z, x);
    if (r > 1e-3) {
      const k = 1 + 0.13 * Math.sin(a * 3 + 1.3) + 0.08 * Math.sin(a * 7 + 0.4);
      pos.setX(i, x * k); pos.setZ(i, z * k);
      pos.setY(i, y + 0.05 * Math.sin(a * 5) * r);
    }
    // the old surface on top, then the soil profile, with root streaks
    const h = Math.sin(x * 37.1 + z * 21.7 + y * 13.3) * 0.5 + 0.5;
    const c = y > 0.03 ? top : soil;
    const kk = (y > 0.03 ? 0.9 : 0.72 + 0.2 * smooth(-0.6, 0, y)) * (0.86 + 0.28 * h);
    col[i * 3] = c[0] * kk; col[i * 3 + 1] = c[1] * kk; col[i * 3 + 2] = c[2] * kk;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  const parts = [g];
  // roots: tapering stubs out of the rim and the underside
  let s = 7;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let k = 0; k < 13; k++) {
    const a = (k / 13) * TAU + rnd() * 0.4, under = k % 3 === 0;
    const r0 = under ? 0.45 + rnd() * 0.3 : 0.92, y0 = under ? -0.5 - rnd() * 0.08 : -0.12 - rnd() * 0.18;
    const len = 0.3 + rnd() * 0.45;
    const A = new THREE.Vector3(Math.cos(a) * r0, y0, Math.sin(a) * r0);
    const B = A.clone().add(new THREE.Vector3(Math.cos(a) * len * (under ? 0.5 : 0.9), -len * (under ? 0.9 : 0.35), Math.sin(a) * len * (under ? 0.5 : 0.9)));
    const root = cylBetween(A, B, 0.05 + rnd() * 0.03, 5, 0.012);
    const rp = root.attributes.position, rc = new Float32Array(rp.count * 3);
    for (let i = 0; i < rp.count; i++) { rc[i * 3] = 0.78; rc[i * 3 + 1] = 0.66; rc[i * 3 + 2] = 0.52; }
    root.setAttribute('color', new THREE.BufferAttribute(rc, 3));
    parts.push(root);
  }
  return merge(parts);
}

export class TreeFelling {
  constructor(game, saved) {
    this.g = game;
    this.sc = game.scenery;
    this.st = game.statics;
    this.ph = game.physics;
    this.t = game.terrain;
    this.anchor = ANCHOR[game.mapDef.id] ?? 1;
    this.live = new Map(); // statics item -> a standing tree being pushed
    this.fallen = []; // pieces on the ground or in the jaws
    this.stumps = []; // trees cut down to a stump (their T)
    this.audio = { events: [] };
    this.version = 0; // bumped when a tree goes, for the site map
    this._scanT = 0.3;
    this._plateGeo = null;
    this._geo = new Map(); // trimmed crowns and branches, shared between pieces
    if (saved) this._restore(saved);
  }

  // ------------------------------------------------------------------ tree data
  _tree(item) {
    if (item._T !== undefined) return item._T;
    const ref = item.ref, grp = ref && this.sc.treeGroups.find((g) => g.kind === ref.kind);
    if (!grp || ref.i >= grp.n) return (item._T = null);
    const i = ref.i, H = grp.h[i], r = item.r;
    const stem = 800 * 0.4 * Math.PI * r * r * H; // green wood, a tapering stem
    const T = {
      item, grp, i, kind: ref.kind, H, r, x: grp.x[i], z: grp.z[i], y: grp.y[i], ground: grp.y[i] + 0.1, yaw: grp.ry[i],
      rr: clamp(r * 4.4, 0.7, 1.6), stem, Mreq: NM_PER_KG * stem * this.anchor, hold: 1, cut: [0, 0],
      seed: (i * 7.31 + speciesOf(ref.kind).seed) % TAU,
      top: null, // cut down to a stump this high
      stumpVis: null,
    };
    return (item._T = T);
  }

  // what is left of the root hold once the ground round the tree has been dug away
  _hold(T) {
    const t = this.t, R = T.rr;
    let cut = 0, cx = 0, cz = 0;
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * TAU, ca = Math.cos(a), sa = Math.sin(a);
      for (const f of [0.5, 0.95]) {
        const d = clamp(T.ground - t.heightAt(T.x + ca * R * f, T.z + sa * R * f), 0, 1.2);
        cut += d; cx += ca * d; cz += sa * d;
      }
    }
    cut /= 24;
    T.cut[0] = cx; T.cut[1] = cz;
    return (T.hold = clamp(1 - cut / 0.8, 0.1, 1));
  }

  _state(item) {
    const T = this._tree(item);
    if (!T) return null;
    const s = { T, M: 0, accM: 0, accX: 0, accZ: 0, accA: 0, accW: 0, arm: 3, dx: 0, dz: 0, lean: 0, fail: 0, snaps: 0, idle: 0, creakT: 0.3, vis: null };
    this.live.set(item, s);
    return s;
  }

  // standing trees (and stumps) whose statics are filed near a point
  _forTrees(x, z, R, fn) {
    const st = this.st, cs = st.cell, seen = this._seen2 || (this._seen2 = new Set());
    seen.clear();
    for (let ix = Math.floor((x - R) / cs); ix <= Math.floor((x + R) / cs); ix++)
      for (let iz = Math.floor((z - R) / cs); iz <= Math.floor((z + R) / cs); iz++) {
        const L = st.grid.get(st._key(ix, iz));
        if (!L) continue;
        for (const idx of L) {
          const it = st.items[idx];
          if (it.tag !== 'tree' || it.gone || seen.has(it)) continue;
          seen.add(it);
          if ((it.x - x) ** 2 + (it.z - z) ** 2 > R * R) continue;
          const T = this._tree(it);
          if (T) fn(it, T);
        }
      }
  }

  // ------------------------------------------------------------------ pushing
  // the most turning moment a trunk resists before it simply gives (the machine's contact solver
  // caps its push there): about twice what starts the roots going, less as they break
  yieldMoment(item) {
    const T = this._tree(item);
    if (!T) return Infinity;
    const s = this.live.get(item);
    return T.Mreq * T.hold * (2 - 0.6 * (s ? s.fail : 0));
  }

  groundOf(item) {
    const T = this._tree(item);
    return T ? T.ground : item.y0 + 0.5;
  }

  // called by the machine's contact solver for every impulse a probe puts on a trunk
  push(item, jn, nx, nz, y) {
    if (item.gone) return;
    const s = this.live.get(item) || this._state(item);
    if (!s) return;
    const hn = Math.hypot(nx, nz);
    if (hn < 0.25) return; // pressing on top of a stump does not turn it
    const arm = y - s.T.ground;
    if (arm <= 0) return;
    s.accM += jn * hn * arm;
    s.accX -= nx * jn;
    s.accZ -= nz * jn;
    s.accA += jn * hn * arm;
    s.accW += jn * hn;
  }

  step(dt) {
    if ((this._scanT -= dt) <= 0) { this._scanT = 0.5; this._scan(); }
    for (const [item, s] of this.live) {
      const T = s.T, M = s.accM / dt;
      const k = 1 - Math.exp(-dt / 0.2);
      if (s.accM > 0) { s.dx += (s.accX - s.dx) * k; s.dz += (s.accZ - s.dz) * k; }
      if (s.accW > 0) s.arm += (s.accA / s.accW - s.arm) * k;
      s.M += (M - s.M) * k;
      s.accM = s.accX = s.accZ = s.accA = s.accW = 0;
      const req = T.Mreq * T.hold, ratio = s.M / req;
      // past what the roots hold they give progressively: the harder the push the quicker, roots
      // snapping as they go, and a tree left half pushed stays leaning
      if (ratio > 0.85) s.fail += (dt * (ratio - 0.85)) / 0.8;
      if (s.fail >= 1) { this._fell(s, false); continue; }
      if (s.fail > (s.snaps + 1) * 0.22) {
        s.snaps++;
        this.audio.events.push({ type: 'snap', g: 0.5 + s.fail * 0.5, x: T.x, y: T.ground, z: T.z });
      }
      // elastic sway (a couple of degrees) on top of what has given way
      const lean = Math.min(1.1, ratio) * 0.035 + s.fail * 0.075;
      s.lean += (lean - s.lean) * (1 - Math.exp(-dt / 0.14));
      if (ratio > 0.55 && (s.creakT -= dt) <= 0) {
        s.creakT = 0.45 + Math.random() * 0.7;
        this.audio.events.push({ type: 'creak', g: Math.min(1, (ratio - 0.45) * 1.5), x: T.x, y: T.ground + 2, z: T.z });
      }
      if (!s.vis && (ratio > 0.25 || s.fail > 0)) this._show(s);
      // the trunk where it is being pushed moves with the lean, so the bucket stays on it
      const l = Math.hypot(s.dx, s.dz);
      if (l > 1e-9) {
        const sh = Math.tan(s.lean) * s.arm;
        item.x = T.x + (s.dx / l) * sh;
        item.z = T.z + (s.dz / l) * sh;
      }
      if (ratio < 0.02 && s.fail === 0 && s.lean < 0.002) {
        if ((s.idle += dt) > 1.5) this._forget(item, s);
      } else s.idle = 0;
    }
    for (const f of this.fallen) {
      if (f.phase === 'fall') this._falling(f, dt);
      else if (f.seg.crown && !f.prop.held) this._upright(f);
    }
  }

  // a top stood on its cut end never stays up (the crown is never quite over the stem): set down
  // upright, it goes over, away from the machine
  _upright(f) {
    const b = f.prop.body;
    if (b.isSleeping()) return;
    const r = b.rotation();
    if (1 - 2 * (r.x * r.x + r.z * r.z) < 0.88) return;
    const ex = this.g.ex, p = b.translation();
    let dx = p.x - (ex ? ex.p.x : p.x - 1), dz = p.z - (ex ? ex.p.z : p.z);
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    const w = _ax.set(dz, 0, -dx).multiplyScalar(0.12), c = b.worldCom();
    _v.set(c.x - p.x, c.y - p.y, c.z - p.z);
    _w.crossVectors(w, _v);
    b.setAngvel({ x: w.x, y: w.y, z: w.z }, true);
    b.setLinvel({ x: _w.x, y: _w.y, z: _w.z }, true);
    b.setLinearDamping(0.02);
    b.setAngularDamping(0.02);
    f.phase = 'fall';
    f.t = 0;
    f.wPeak = 0;
    const L = f.T.H - f.seg.a;
    if (L > 4) this.audio.events.push({ type: 'swish', g: clamp(L / 16, 0.3, 1), dur: clamp(Math.sqrt(L) * 0.55, 1.2, 3), x: p.x, y: p.y + L * 0.5, z: p.z });
  }

  // trees near the machine whose roots have been dug out from under them
  _scan() {
    const ex = this.g.ex;
    if (!ex) return;
    const spec = ex.spec, R = (spec.boom.len + spec.stick.len) * 1.1 + 4;
    const under = [];
    this._forTrees(ex.p.x, ex.p.z, R, (it, T) => { if (this._hold(T) <= 0.2) under.push(it); });
    for (const it of under) {
      const T = this._tree(it);
      const s = this.live.get(it) || this._state(it);
      s.dx = T.cut[0]; s.dz = T.cut[1];
      this._fell(s, true);
    }
  }

  // ------------------------------------------------------------------ visuals
  _plate() {
    if (!this._plateGeo) {
      const sc = this.g.env && this.g.env.soilColors;
      const topsoil = sc ? sc[0] : [0.36, 0.27, 0.19];
      const snow = this.g.mapDef.snow;
      const top = snow ? [1.4, 1.45, 1.5] : [topsoil[0] * 1.5 + 0.12, topsoil[1] * 1.6 + 0.2, topsoil[2] * 1.2 + 0.04];
      const soil = [topsoil[0] * 1.9 + 0.1, topsoil[1] * 1.8 + 0.08, topsoil[2] * 1.7 + 0.05];
      this._plateGeo = rootPlateGeometry(top, soil);
    }
    return this._plateGeo;
  }

  // the end grain and bark of the logs on site (same materials, so no new shaders)
  _endMat(grp) {
    const m = this.g.props && this.g.props.mats && this.g.props.mats.logend;
    return m || grp.trunk.material;
  }

  _logMat(grp) {
    const m = this.g.props && this.g.props.mats && this.g.props.mats.bark;
    return m || grp.trunk.material;
  }

  // the crown of a top cut off above where the crown starts: what is above the cut
  _crown(T, a) {
    const u = a / T.H;
    if (u <= SP(T).crown[0] + 0.01) return T.grp.geo.foliage;
    const key = `fol:${T.kind}:${Math.round(u * 100)}`;
    let g = this._geo.get(key);
    if (!g) {
      const cut = Math.round(u * 100) / 100 + 0.01;
      g = keepTris(T.grp.geo.foliage, (p, k) => p.getY(k) + p.getY(k + 1) + p.getY(k + 2) >= cut * 3);
      this._geo.set(key, g);
    }
    return g;
  }

  // a broadleaf's limbs above a cut (the stem itself is drawn on its own)
  _branches(T, a) {
    const u = a / T.H, key = `br:${T.kind}:${Math.round(u * 100)}`;
    let g = this._geo.get(key);
    if (!g) {
      const n0 = T.grp.geo.trunkVerts || 0, cut = u - 0.005;
      g = keepTris(T.grp.geo.trunk, (p, k) => k >= n0 && Math.min(p.getY(k), p.getY(k + 1), p.getY(k + 2)) >= cut);
      this._geo.set(key, g);
    }
    return g;
  }

  // One piece drawn on its own, in the frame of its body (origin on the stem at height a). The
  // whole tree uses the forest's own geometry; cut pieces get their own stem and end grain. All of
  // it with the forest's and the logs' materials, so no new shaders.
  _vis(T, seg, standing = false) {
    const grp = T.grp, H = T.H, i = T.i;
    const group = new THREE.Group(), inner = new THREE.Group();
    group.name = 'tree-piece';
    inner.position.y = -seg.a;
    group.add(inner);
    const V = { group, inner, trunk: null, fol: null, br: null, caps: null, plate: null, own: [] };
    const mk = (geo, mat, unit, col) => {
      const im = new THREE.InstancedMesh(geo, mat, 1);
      if (col) im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(col), 3);
      im.castShadow = true;
      im.receiveShadow = true;
      if (unit) im.scale.set(H * 0.9, H, H * 0.9);
      inner.add(im);
      return im;
    };
    if (seg.a === 0 && seg.crown) V.trunk = mk(grp.geo.trunk, grp.trunk.material, true);
    else {
      // a bare log looks like the logs stacked on site; a top or a stump like the standing trees
      const top = seg.crown ? stemTop(T) : seg.b, log = !seg.crown && !seg.plate;
      const g = trunkSegment(T, seg.a, top, log ? (T.kind === 'log' ? 0x8a7a68 : SP(T).log) : null);
      V.own.push(g);
      V.trunk = mk(g, log ? this._logMat(grp) : grp.trunk.material, false);
      const ends = [];
      if (seg.a > 0) ends.push([seg.a, -1]);
      if (!seg.crown) ends.push([seg.b, 1]);
      if (ends.length) {
        const c = endDiscs(T, ends);
        V.own.push(c);
        V.caps = mk(c, this._endMat(grp), false);
      }
      if (seg.crown && T.kind !== 'log' && SP(T).branches) V.br = mk(this._branches(T, seg.a), grp.trunk.material, true);
    }
    if (seg.crown) V.fol = mk(this._crown(T, seg.a), grp.fol.material, true, [grp.cols[i * 3], grp.cols[i * 3 + 1], grp.cols[i * 3 + 2]]);
    if (seg.plate) {
      V.plate = mk(this._plate(), grp.trunk.material, false);
      V.plate.scale.set(T.rr, clamp(T.rr * 0.55, 0.45, 0.8), T.rr);
      V.plate.position.y = 0.1;
      V.plate.visible = !standing;
    }
    this.g.scene.add(group);
    return V;
  }

  // a standing tree (or stump) drawn on its own, in place of its forest instance
  _makeVisual(T) {
    const V = this._vis(T, T.top == null ? fullSeg(T) : { a: 0, b: T.top, plate: true, crown: false }, true);
    V.group.position.set(T.x, T.y, T.z);
    V.group.quaternion.setFromAxisAngle(UP, T.yaw);
    this.sc.setTreeHidden(T.kind, T.i, true);
    return V;
  }

  _show(s) {
    s.vis = s.T.stumpVis || this._makeVisual(s.T);
    this._poseStanding(s);
  }

  _poseStanding(s) {
    const T = s.T, V = s.vis;
    let dx = s.dx, dz = s.dz;
    const l = Math.hypot(dx, dz);
    if (l < 1e-9) { dx = 1; dz = 0; } else { dx /= l; dz /= l; }
    _q.setFromAxisAngle(_ax.set(dz, 0, -dx), s.lean);
    V.group.quaternion.multiplyQuaternions(_q, _q2.setFromAxisAngle(UP, T.yaw));
    V.group.position.set(T.x, T.y, T.z);
  }

  _dropVisual(V) {
    this.g.scene.remove(V.group);
    V.group.traverse((o) => { if (o.isInstancedMesh) o.dispose(); });
    for (const g of V.own) g.dispose();
  }

  // stopped pushing: back into the forest (a stump just stands up straight again)
  _forget(item, s) {
    this.live.delete(item);
    item.x = s.T.x;
    item.z = s.T.z;
    if (!s.vis) return;
    if (s.vis === s.T.stumpVis) { s.lean = 0; this._poseStanding(s); return; }
    this._dropVisual(s.vis);
    this.sc.setTreeHidden(s.T.kind, s.T.i, false);
  }

  // ------------------------------------------------------------------ bodies
  // collision shapes and masses of a piece, in its body frame (origin on the stem at height a)
  _shapes(T, seg) {
    const H = T.H, S = SP(T), a = seg.a, top = seg.crown ? stemTop(T) : seg.b;
    const parts = [];
    // the stem: a tapering hull
    const ra = trunkR(T, a), rb = trunkR(T, top), pts = [];
    for (const [y, r] of [[0, ra], [top - a, rb]]) for (let k = 0; k < 8; k++) pts.push(Math.cos((k / 8) * TAU) * r, y, Math.sin((k / 8) * TAU) * r);
    const sv = stemVol(T, a, top);
    parts.push([{ type: 'hull', points: new Float32Array(pts), volume: sv.v }, WOOD * sv.v, sv.y - a]);
    // the crown (what is above the cut of it): the branches bend, so it props the top up a little
    // and only touches the ground
    if (seg.crown) {
      const [c0, c1] = S.crown, lo = Math.max(a / H + 0.02, c0);
      const mC = 0.4 * T.stem * clamp((c1 - lo) / (c1 - c0), 0.05, 1);
      if (S.cone) {
        const [f0, f1, rc] = S.cone, y0 = Math.max(a + 0.1, f0 * H), y1 = f1 * H;
        parts.push([{ type: 'cone', r: (rc * H * (y1 - y0)) / ((f1 - f0) * H), hh: (y1 - y0) / 2, pos: [0, (y0 + y1) / 2 - a, 0], soft: true }, mC, y0 + (y1 - y0) / 4 - a]);
      } else parts.push([{ type: 'ball', r: S.ball[1] * H, pos: [0, S.ball[0] * H - a, 0], soft: true }, mC, S.ball[0] * H - a]);
    }
    // the root plate, soil and all
    if (seg.plate) parts.push([{ type: 'cyl', r: T.rr * 0.7, hh: 0.2, pos: [0, -0.15, 0] }, 0.6 * T.stem, -0.15]);
    const mass = parts.reduce((s, p) => s + p[1], 0);
    let com = 0;
    for (const p of parts) { p[0].massFrac = p[1] / mass; com += p[1] * p[2]; }
    // a bare log rolls, and stops rolling the way the scattered logs do
    const roll = !seg.crown && !seg.plate ? { r: trunkR(T, (a + top) / 2), crr: 0.16, axis: 'y' } : null;
    return { shapes: parts.map((p) => p[0]), mass, comY: com / mass, roll };
  }

  _body(T, seg, x, y, z, q) {
    const sh = this._shapes(T, seg);
    const len = (seg.crown ? T.H : seg.b) - seg.a;
    const def = {
      key: 'tree', mass: sh.mass, shapes: sh.shapes, radius: len + 1, friction: 0.85, restitution: 0.02,
      linDamp: 0.02, angDamp: 0.02, volume: sh.mass / 650, roll: sh.roll, label: seg.crown ? 'Tree' : seg.plate ? 'Stump' : 'Log',
    };
    const prop = this.ph.addProp(def, x, y, z, q, { tree: T, piece: null });
    prop.comY = sh.comY;
    return prop;
  }

  // a piece on the ground (or in the jaws) from now on; pos and q are its body's pose
  _addPiece(T, seg, pos, q, lv, av, phase = 'down') {
    const prop = this._body(T, seg, pos.x, pos.y, pos.z, q);
    const b = prop.body;
    if (lv) b.setLinvel({ x: lv.x, y: lv.y, z: lv.z }, true);
    if (av) b.setAngvel({ x: av.x, y: av.y, z: av.z }, true);
    const V = this._vis(T, seg, false);
    V.group.position.copy(pos);
    V.group.quaternion.copy(q);
    const f = { T, seg, prop, vis: V, phase, t: 0, wPeak: 0, vol: 0, nearEdge: null, shed: 0, grace: 0, synced: false };
    prop.user.piece = f;
    if (phase === 'down') this._settleDamping(f);
    this.fallen.push(f);
    return f;
  }

  _settleDamping(f) {
    const b = f.prop.body;
    // a crown drags on the ground; a bare log rolls a little
    if (f.seg.crown) { b.setLinearDamping(0.35); b.setAngularDamping(0.9); } else { b.setLinearDamping(0.08); b.setAngularDamping(0.5); }
  }

  _removePiece(f) {
    this.ph.removeProp(f.prop);
    this._dropVisual(f.vis);
    const i = this.fallen.indexOf(f);
    if (i >= 0) this.fallen.splice(i, 1);
  }

  // ------------------------------------------------------------------ falling
  _fell(s, self) {
    this.felled = (this.felled || 0) + 1; // for the site jobs
    const T = s.T, item = T.item;
    this.live.delete(item);
    let dx = s.dx, dz = s.dz, l = Math.hypot(dx, dz);
    if (l < 1e-6) { const a = Math.random() * TAU; dx = Math.cos(a); dz = Math.sin(a); l = 1; }
    dx /= l; dz /= l;
    s.dx = dx; s.dz = dz;
    if (!s.vis) this._show(s);
    this._poseStanding(s);
    // the trunk no longer stops anything
    this.st.disable(item);
    this.ph.removeStatic(item);
    this.version++;
    const seg = T.top == null ? fullSeg(T) : { a: 0, b: T.top, plate: true, crown: false };
    if (T.stumpVis) {
      // the stump's own visual goes over with it
      T.stumpVis = null;
      const k = this.stumps.indexOf(T);
      if (k >= 0) this.stumps.splice(k, 1);
    }
    // the root plate tears out of the ground, taking its soil
    const t = this.t, out = { soil: 0, sub: 0, rubble: 0, gravel: 0, loose: 0, bank: 0, hitRock: false, hitCrust: false };
    let vol = t.excavateDisc(T.x, T.z, T.rr, T.ground - 0.5, out);
    if (out.hitCrust) { t.breakRock(T.x, T.z, T.rr, 0.6); vol += t.excavateDisc(T.x, T.z, T.rr, T.ground - 0.5, out); }
    // shallow rock: the plate sits on it
    let top = -1e9;
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * TAU, f = k ? 0.7 * T.rr : 0;
      top = Math.max(top, t.heightAt(T.x + Math.cos(a) * f, T.z + Math.sin(a) * f));
    }
    const lift = Math.max(0, top + 0.03 - (T.y - 0.35));
    const V = s.vis, gq = V.group.quaternion;
    const prop = this._body(T, seg, T.x, T.y + lift, T.z, gq);
    const b = prop.body;
    // over it goes, about the far edge of the root plate
    const w0 = self ? 0.07 : 0.12;
    _ax.set(dz, 0, -dx).multiplyScalar(w0);
    // centre of mass from the shapes (Rapier only updates its own on the next step)
    const com = _w.set(0, prop.comY, 0).applyQuaternion(gq).add(_v.set(T.x, T.y + lift, T.z));
    _v.set(com.x - (T.x + dx * 0.7 * T.rr), com.y - (T.y + lift - 0.35), com.z - (T.z + dz * 0.7 * T.rr));
    _w.crossVectors(_ax, _v);
    b.setAngvel({ x: _ax.x, y: _ax.y, z: _ax.z }, true);
    b.setLinvel({ x: _w.x, y: _w.y, z: _w.z }, true);
    V.plate.visible = true;
    // for a moment it ignores the machine: the bucket that pushed it is still touching the trunk,
    // and an overlap at birth would kick it away
    this.ph.setPropMachineContact(prop, false);
    // the near edge of the plate, where it lifts and sheds soil (in the tree's frame)
    _q.copy(gq).invert();
    const nearEdge = new THREE.Vector3(-dx * 0.85 * T.rr, 0.05, -dz * 0.85 * T.rr).applyQuaternion(_q);
    const f = { T, seg, prop, vis: V, phase: 'fall', t: 0, wPeak: 0, vol, nearEdge, shed: vol * 0.18, grace: 0.3, synced: false };
    prop.user.piece = f;
    this.fallen.push(f);
    const L = seg.crown ? T.H : seg.b;
    const g = clamp(L / 16, 0.3, 1);
    this.audio.events.push({ type: 'roots', g, x: T.x, y: T.ground, z: T.z });
    if (seg.crown) this.audio.events.push({ type: 'swish', g, dur: clamp(Math.sqrt(T.H) * 0.55, 1.4, 3), x: T.x, y: T.ground + T.H * 0.5, z: T.z });
    this.g.dust.puff(T.x - dx * T.rr, T.ground + 0.3, T.z - dz * T.rr, 1.6, 0.35, 0.5);
    if (this.g.hud && seg.crown && T.H > 9) this.g.hud.toast('🌲 Timber!', 1500);
    this.g.emit && this.g.emit('tree', T);
  }

  // on its way down: soil off the rising edge of the plate, then the landing
  _falling(f, dt) {
    const b = f.prop.body, T = f.T;
    f.t += dt;
    if (f.grace > 0 && (f.grace -= dt) <= 0) this.ph.setPropMachineContact(f.prop, true);
    const r = b.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    const tilt = Math.acos(clamp(_v.copy(UP).applyQuaternion(_q).y, -1, 1));
    const w = b.angvel(), wm = Math.hypot(w.x, w.y, w.z);
    f.wPeak = Math.max(f.wPeak, wm);
    if (f.t < 1.4 && f.shed > 0 && f.nearEdge && Math.random() < 0.5) {
      const p = b.translation();
      _w.copy(f.nearEdge).applyQuaternion(_q).add(_v.set(p.x, p.y, p.z));
      const v = f.vol * 0.025;
      f.shed -= v;
      this.g.particles.emit(_w, _v.set((Math.random() - 0.5) * 0.6, 0.2, (Math.random() - 0.5) * 0.6), v, LOOSE_SOIL, 3, 0.3 * T.rr);
    }
    // down when the crown reaches the ground (or it stops)
    const p = b.translation(), ax = _w.copy(UP).applyQuaternion(_q);
    let down = false;
    if (f.seg.crown) {
      const d = T.H * 0.62 - f.seg.a;
      const cx = p.x + ax.x * d, cy = p.y + ax.y * d, cz = p.z + ax.z * d;
      down = tilt > 0.8 && cy - this.t.heightAt(cx, cz) < T.H * 0.11;
    } else down = tilt > 1.25;
    if (down || tilt > 1.5 || f.t > 10 || b.isSleeping()) this._landed(f);
  }

  _landed(f) {
    f.phase = 'down';
    if (f.grace > 0) { f.grace = 0; this.ph.setPropMachineContact(f.prop, true); }
    const b = f.prop.body, T = f.T, g = this.g;
    this._settleDamping(f);
    const L = (f.seg.crown ? T.H : f.seg.b) - f.seg.a;
    // the crown crushes and soaks up most of the fall (otherwise the butt kicks up off the plate)
    const w = b.angvel(), v = b.linvel();
    const kw = f.seg.crown ? 0.3 : 0.6, kv = f.seg.crown ? 0.45 : 0.7;
    b.setAngvel({ x: w.x * kw, y: w.y * kw, z: w.z * kw }, true);
    b.setLinvel({ x: v.x * kv, y: v.y * kv, z: v.z * kv }, true);
    const p = b.translation(), r = b.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    const ax = _v.copy(UP).applyQuaternion(_q);
    const strength = clamp((f.wPeak * L) / 12, 0.25, 1);
    const mid = _w.set(p.x, p.y, p.z).addScaledVector(ax, L * 0.55);
    this.audio.events.push({ type: f.seg.crown ? 'crash' : 'thump', g: strength, x: mid.x, y: mid.y, z: mid.z });
    // dust and needles along where it hit
    const n = f.seg.crown ? 5 : 2;
    for (let k = 1; k <= n; k++) {
      const q = _w.set(p.x, p.y, p.z).addScaledVector(ax, (L * k) / (n + 1));
      g.dust.puff(q.x, this.t.heightAt(q.x, q.z) + 0.5, q.z, 1.4 + L * 0.08, 0.32 * strength, 0.7);
    }
    // the machine feels it through the ground
    const ex = g.ex;
    if (ex) {
      const d = Math.hypot(p.x + ax.x * L * 0.55 - ex.p.x, p.z + ax.z * L * 0.55 - ex.p.z);
      const k = strength * clamp(1 - d / (L + 14), 0, 1) * clamp((f.prop.mass / ex.mass) * 6, 0.15, 1);
      if (k > 0.03) ex.work.bump(Math.min(0.7, k));
    }
    // soil falls back off the plate round the hole
    if (f.shed > 0) this.t.deposit(T.x, T.z, f.shed, LOOSE_SOIL, T.rr * 1.1);
    f.shed = 0;
  }

  // ------------------------------------------------------------------ the grapple saw
  // the standing stem between the jaws, when the tool is turned so the jaws close round it
  // (P: middle of the throat, X: the jaws' pin axis, both in the world)
  trunkInJaws(P, X, reach) {
    if (Math.abs(X.y) < 0.7) return null;
    let best = null, bd = reach;
    this._forTrees(P.x, P.z, reach + 1, (it, T) => {
      const h = P.y - T.y, top = T.top ?? stemTop(T);
      if (h < 0.15 || h > top - 0.1) return;
      const d = Math.hypot(it.x - P.x, it.z - P.z);
      if (d < bd) { bd = d; best = { item: it, T, h, r: trunkR(T, h) }; }
    });
    return best;
  }

  // what a sweep of the bar would cut. pl: { P (middle of the throat on the bar's plane), N (the
  // plane's normal), reach (how far from P the bar cuts), cap (thickest radius it takes) }; held:
  // the prop in the jaws, if any
  sawTarget(pl, held) {
    // what the jaws hold first, then whatever else lies across the bar
    const hp = held && held.user && held.user.piece;
    const list = hp ? [hp] : [];
    for (const f of this.fallen) if (f !== hp && !f.prop.held) list.push(f);
    for (const f of list) {
      const y = this._across(f, pl);
      if (y == null) continue;
      const r = trunkR(f.T, y);
      return { kind: r <= pl.cap ? 'piece' : 'thick', f, y, r, X: this._X.clone() };
    }
    // the site's own logs (lying about and stacked)
    const props = this.g.props;
    if (props) {
      let first = null;
      for (const it of props.items) {
        if (it.gone || !it.def.log || (it.prop.held && it.prop !== held)) continue;
        const y = this._acrossLog(it, pl);
        if (y == null) continue;
        const Lg = it.def.log, r = Lg.r0 + (Lg.r1 - Lg.r0) * (y / Lg.L);
        const t = { kind: r <= pl.cap ? 'log' : 'thick', item: it, y, r, X: this._X.clone() };
        if (it.prop === held) return t;
        first = first || t;
      }
      if (first) return first;
    }
    // a standing stem, the bar cutting level through it
    if (Math.abs(pl.N.y) > 0.6) {
      let best = null, bd = Infinity;
      this._forTrees(pl.P.x, pl.P.z, pl.reach + 1, (it, T) => {
        const yc = pl.P.y - ((it.x - pl.P.x) * pl.N.x + (it.z - pl.P.z) * pl.N.z) / pl.N.y;
        const h = yc - T.y, top = T.top ?? stemTop(T);
        if (h < 0.12 || h > top - MIN_LEN) return;
        const r = trunkR(T, h), d = Math.hypot(it.x - pl.P.x, yc - pl.P.y, it.z - pl.P.z);
        if (d > pl.reach + r || d >= bd) return;
        bd = d;
        best = { kind: r <= pl.cap ? 'tree' : 'thick', item: it, T, h, r, X: new THREE.Vector3(it.x, yc, it.z) };
      });
      if (best) return best;
    }
    return null;
  }

  // where one of the site's logs crosses the saw's plane (distance from its butt end)
  _acrossLog(it, pl) {
    const b = it.prop.body, p = b.translation(), Lg = it.def.log;
    if (Math.abs(p.x - pl.P.x) > Lg.L / 2 + pl.reach + 1 || Math.abs(p.z - pl.P.z) > Lg.L / 2 + pl.reach + 1 || Math.abs(p.y - pl.P.y) > Lg.L / 2 + pl.reach + 1) return null;
    const r = b.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    const A = _ax.set(1, 0, 0).applyQuaternion(_q), an = A.dot(pl.N);
    if (Math.abs(an) < 0.5) return null;
    const t = ((pl.P.x - p.x) * pl.N.x + (pl.P.y - p.y) * pl.N.y + (pl.P.z - p.z) * pl.N.z) / an;
    const y = t + Lg.L / 2;
    if (y < MIN_LEN || y > Lg.L - MIN_LEN) return null;
    const X = (this._X || (this._X = new THREE.Vector3())).set(p.x + A.x * t, p.y + A.y * t, p.z + A.z * t);
    if (X.distanceTo(pl.P) > pl.reach + Lg.r0) return null;
    return y;
  }

  // one of the site's logs as a stem the saw can work on (its butt end is at the log's -X end)
  _logT(Lg) {
    return { kind: 'log', H: Lg.L, r0: Lg.r0, r1: Lg.r1, r: (Lg.r0 + Lg.r1) / 2, rr: 0.5, i: -1, seed: Lg.seed ?? 1, stem: 0, grp: this.sc.treeGroups[0], log: Lg };
  }

  // where a piece's stem crosses the saw's plane (height up the stem), if it does within reach
  _across(f, pl) {
    const b = f.prop.body, p = b.translation(), r = b.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    const A = _ax.copy(UP).applyQuaternion(_q), an = A.dot(pl.N);
    if (Math.abs(an) < 0.5) return null;
    const t = ((pl.P.x - p.x) * pl.N.x + (pl.P.y - p.y) * pl.N.y + (pl.P.z - p.z) * pl.N.z) / an;
    const y = f.seg.a + t, top = f.seg.crown ? stemTop(f.T) : f.seg.b;
    if (y < f.seg.a + MIN_LEN || y > top - MIN_LEN) return null;
    const X = (this._X || (this._X = new THREE.Vector3())).set(p.x + A.x * t, p.y + A.y * t, p.z + A.z * t);
    if (X.distanceTo(pl.P) > pl.reach + trunkR(f.T, y)) return null;
    return y;
  }

  // the bar has gone through. grip: { part, at } when the jaws hold what is being cut
  sawCut(pl, tgt, grip) {
    if (tgt.kind === 'piece' && this.fallen.includes(tgt.f)) this._cutPiece(tgt.f, tgt.y, pl, grip);
    else if (tgt.kind === 'log' && !tgt.item.gone) this._cutLog(tgt.item, tgt.y, pl, grip);
    else if (tgt.kind === 'tree' && !tgt.item.gone) this._cutStanding(tgt.item, tgt.h, grip);
    else return false;
    this.audio.events.push({ type: 'through', g: clamp(tgt.r * 3, 0.3, 1), x: tgt.X.x, y: tgt.X.y, z: tgt.X.z });
    this.version++;
    return true;
  }

  // a length off a piece: two pieces where there was one, the jaws keeping the one between them
  _cutPiece(f, y, pl, grip) {
    const T = f.T, b = f.prop.body, p = b.translation(), r = b.rotation(), lv = b.linvel(), av = b.angvel();
    const q = new THREE.Quaternion(r.x, r.y, r.z, r.w), A = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const O = new THREE.Vector3(p.x, p.y, p.z).addScaledVector(A, -f.seg.a); // the root collar
    const held = f.prop.held;
    const segs = [{ a: f.seg.a, b: y, plate: f.seg.plate, crown: false }, { a: y, b: f.seg.b, plate: false, crown: f.seg.crown }];
    // the branches on the length that loses its crown snap off as it is cut
    if (f.seg.crown && T.kind !== 'log') {
      const c0 = Math.max(f.seg.a, SP(T).crown[0] * T.H);
      if (y > c0 + 0.3) {
        for (let k = 0; k < 3; k++) {
          const m = c0 + ((k + 0.5) / 3) * (y - c0);
          this.g.dust.puff(O.x + A.x * m, O.y + A.y * m + 0.3, O.z + A.z * m, 1.2 + T.H * 0.05, 0.3, 0.8);
        }
        const m = (c0 + y) / 2;
        this.audio.events.push({ type: 'rustle', g: clamp((y - c0) / 6, 0.3, 1), x: O.x + A.x * m, y: O.y + A.y * m, z: O.z + A.z * m });
      }
    }
    this._removePiece(f);
    const made = segs.map((sg) => this._addPiece(T, sg, O.clone().addScaledVector(A, sg.a), q.clone(), lv, av, 'down'));
    if (grip && held) this._regrip(T, O, A, segs, made, pl, grip);
  }

  // after a cut the jaws keep the length on their side of the bar
  _regrip(T, O, A, segs, made, pl, grip) {
    const side = (sg) => {
      const m = (sg.a + (sg.crown ? stemTop(T) : sg.b)) / 2;
      return (O.x + A.x * m - pl.P.x) * pl.N.x + (O.y + A.y * m - pl.P.y) * pl.N.y + (O.z + A.z * m - pl.P.z) * pl.N.z;
    };
    this.ph.grab(made[side(segs[0]) < side(segs[1]) ? 0 : 1].prop, grip.part, 'grip', grip.at);
  }

  // one of the site's logs cut in two: it becomes two lengths like any other
  _cutLog(it, y, pl, grip) {
    const Lg = it.def.log, b = it.prop.body, p = b.translation(), r = b.rotation(), lv = b.linvel(), av = b.angvel();
    const qp = new THREE.Quaternion(r.x, r.y, r.z, r.w);
    // a stem's frame has its axis along Y; the log's is along X
    const q = qp.clone().multiply(_q2.setFromAxisAngle(_ax.set(0, 0, 1), -Math.PI / 2));
    const A = new THREE.Vector3(1, 0, 0).applyQuaternion(qp);
    const O = new THREE.Vector3(p.x, p.y, p.z).addScaledVector(A, -Lg.L / 2);
    const held = it.prop.held;
    this.g.props.deliver(it); // out of the world and out of sight
    const T = this._logT(Lg);
    const segs = [{ a: 0, b: y, plate: false, crown: false }, { a: y, b: Lg.L, plate: false, crown: false }];
    const made = segs.map((sg) => this._addPiece(T, sg, O.clone().addScaledVector(A, sg.a), q.clone(), lv, av, 'down'));
    if (grip && held) this._regrip(T, O, A, segs, made, pl, grip);
  }

  // a standing stem cut through: the stump stays, the top goes over (or stays in the jaws)
  _cutStanding(item, h, grip) {
    const T = this._tree(item), s = this.live.get(item);
    let dx = 0, dz = 0;
    const q = new THREE.Quaternion().setFromAxisAngle(UP, T.yaw);
    if (s) {
      dx = s.dx; dz = s.dz;
      if (s.vis) q.copy(s.vis.group.quaternion);
      if (s.vis && s.vis !== T.stumpVis) this._dropVisual(s.vis);
      this.live.delete(item);
      item.x = T.x; item.z = T.z;
    }
    const top0 = T.top ?? T.H, crown = T.top == null;
    this._makeStump(T, h);
    const A = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const pos = new THREE.Vector3(T.x, T.y, T.z).addScaledVector(A, h + 0.02);
    const seg = { a: h, b: top0, plate: false, crown };
    if (grip) {
      const f = this._addPiece(T, seg, pos, q, null, null, 'down');
      this.ph.grab(f.prop, grip.part, 'grip', grip.at);
      return;
    }
    // over it goes, the way it was pushed or else away from the machine, hinging on the stump
    const f = this._addPiece(T, seg, pos, q, null, null, 'fall');
    let l = Math.hypot(dx, dz);
    if (l < 1e-6) { const ex = this.g.ex; dx = T.x - ex.p.x; dz = T.z - ex.p.z; l = Math.hypot(dx, dz) || 1; }
    dx /= l; dz /= l;
    const b = f.prop.body, w = _ax.set(dz, 0, -dx).multiplyScalar(0.18);
    const R = trunkR(T, h);
    const com = _w.set(0, f.prop.comY, 0).applyQuaternion(q).add(pos);
    _v.set(com.x - (pos.x + dx * R), com.y - pos.y, com.z - (pos.z + dz * R));
    const vel = new THREE.Vector3().crossVectors(w, _v);
    b.setAngvel({ x: w.x, y: w.y, z: w.z }, true);
    b.setLinvel({ x: vel.x, y: vel.y, z: vel.z }, true);
    f.grace = 0.8;
    this.ph.setPropMachineContact(f.prop, false);
    if (crown) {
      this.audio.events.push({ type: 'swish', g: clamp(T.H / 16, 0.3, 1), dur: clamp(Math.sqrt(T.H - h) * 0.6, 1.4, 3), x: T.x, y: T.ground + T.H * 0.5, z: T.z });
      if (this.g.hud && T.H - h > 9) this.g.hud.toast('🌲 Timber!', 1500);
    }
  }

  // cut down to a stump h high: a short stem with a sawn top, still rooted (dig round it and push)
  _makeStump(T, h) {
    const it = T.item;
    if (T.stumpVis) {
      this._dropVisual(T.stumpVis);
      T.stumpVis = null;
      const i = this.stumps.indexOf(T);
      if (i >= 0) this.stumps.splice(i, 1);
    }
    T.top = h;
    it.h = T.y + h - it.y;
    it.y1 = it.y + it.h;
    if (it.src) { it.src.h = it.h; it.src.stump = h; }
    this.ph.refreshStatic(it);
    T.stumpVis = this._makeVisual(T);
    this.stumps.push(T);
  }

  // ------------------------------------------------------------------ the forestry mulcher
  // The drum (centre C, axis X, half-length half, radius r: in the world) chews whatever it is held
  // against: a standing tree goes down to a ragged stump, a stump is ground out, pieces on the
  // ground and the site's logs go to chips. k: seconds of full-speed work this step. Returns the
  // point the chips fly from this step, or null when it touches nothing.
  mulch(C, X, half, r, k) {
    const P = this._mP || (this._mP = [0, 1, 2, 3, 4].map(() => new THREE.Vector3()));
    for (let i = 0; i < 5; i++) P[i].copy(C).addScaledVector(X, ((i - 2) / 2) * half);
    const prog = this._mulchP || (this._mulchP = new Map());
    const work = (key, need) => {
      const v = (prog.get(key) || 0) + k / need;
      prog.set(key, v);
      return v >= 1;
    };
    const at = this._mAt || (this._mAt = new THREE.Vector3());
    let hit = false;
    // distance from a point to the drum's axis segment
    const dSeg = (x, y, z) => {
      const u = clamp((x - C.x) * X.x + (y - C.y) * X.y + (z - C.z) * X.z, -half, half);
      return Math.hypot(x - C.x - X.x * u, y - C.y - X.y * u, z - C.z - X.z * u);
    };
    // standing stems and stumps
    this._forTrees(C.x, C.z, half + r + 1, (it, T) => {
      if (hit && prog.size > 8) return;
      const top = T.top ?? stemTop(T);
      for (const p of P) {
        const h = p.y - T.y;
        if (h < -r || h > top + r) continue;
        const rr = trunkR(T, clamp(h, 0, top));
        if (Math.hypot(it.x - p.x, it.z - p.z) > r + rr + 0.05) continue;
        hit = true;
        at.set(it.x, clamp(p.y, T.y + 0.1, T.y + top), it.z);
        if (T.top == null) {
          if (work(it, 0.8 + 6 * T.r * Math.sqrt(T.H / 12))) { prog.delete(it); this._shred(it, T); }
        } else if (work(it, 0.6 + 4 * T.r)) { prog.delete(it); this._grindStump(it, T); }
        break;
      }
    });
    // pieces lying about: anywhere along their stem
    for (const f of this.fallen.slice()) {
      if (f.prop.held) continue;
      const b = f.prop.body, tp = b.translation();
      const len = (f.seg.crown ? stemTop(f.T) : f.seg.b) - f.seg.a;
      if ((tp.x - C.x) ** 2 + (tp.z - C.z) ** 2 > (half + len + r + 1) ** 2) continue;
      const rq = b.rotation();
      _q.set(rq.x, rq.y, rq.z, rq.w);
      const A = _ax.set(0, 1, 0).applyQuaternion(_q);
      const rr = trunkR(f.T, f.seg.a);
      let near = Infinity, jn = 0;
      for (let j = 0; j <= 6; j++) {
        const y = (len * j) / 6, d = dSeg(tp.x + A.x * y, tp.y + A.y * y, tp.z + A.z * y);
        if (d < near) { near = d; jn = y; }
      }
      if (near > r + rr + 0.05) continue;
      hit = true;
      at.set(tp.x + A.x * jn, tp.y + A.y * jn, tp.z + A.z * jn);
      b.wakeUp();
      if (work(f, 0.5 + 3 * rr * Math.sqrt(len / 6))) { prog.delete(f); this._removePiece(f); this.version++; }
    }
    // the site's own logs
    const props = this.g.props;
    if (props) for (const it of props.items) {
      if (it.gone || !it.def.log || it.prop.held) continue;
      const b = it.prop.body, tp = b.translation(), Lg = it.def.log;
      if ((tp.x - C.x) ** 2 + (tp.z - C.z) ** 2 > (half + Lg.L + r + 1) ** 2) continue;
      const rq = b.rotation();
      _q.set(rq.x, rq.y, rq.z, rq.w);
      const A = _ax.set(1, 0, 0).applyQuaternion(_q);
      let near = Infinity, jn = 0;
      for (let j = 0; j <= 6; j++) {
        const y = Lg.L * (j / 6 - 0.5), d = dSeg(tp.x + A.x * y, tp.y + A.y * y, tp.z + A.z * y);
        if (d < near) { near = d; jn = y; }
      }
      if (near > r + Lg.r0 + 0.05) continue;
      hit = true;
      at.set(tp.x + A.x * jn, tp.y + A.y * jn, tp.z + A.z * jn);
      if (work(it, 0.5 + 3 * Lg.r0 * Math.sqrt(Lg.L / 4))) { prog.delete(it); props.deliver(it); }
    }
    // forget what it has stopped touching
    if (!hit && prog.size) prog.clear();
    return hit ? at : null;
  }

  // a standing tree mulched away: a ragged stump is all that is left
  _shred(item, T) {
    const s = this.live.get(item);
    if (s) {
      if (s.vis && s.vis !== T.stumpVis) this._dropVisual(s.vis);
      this.live.delete(item);
      item.x = T.x; item.z = T.z;
    }
    this._makeStump(T, 0.2);
    this.version++;
    this.audio.events.push({ type: 'roots', g: clamp(T.H / 20, 0.2, 0.6), x: T.x, y: T.ground, z: T.z });
  }

  // a stump ground out below the surface: gone for good
  _grindStump(item, T) {
    const s = this.live.get(item);
    if (s) { this.live.delete(item); item.x = T.x; item.z = T.z; }
    if (T.stumpVis) { this._dropVisual(T.stumpVis); T.stumpVis = null; }
    const i = this.stumps.indexOf(T);
    if (i >= 0) this.stumps.splice(i, 1);
    this.st.disable(item);
    this.ph.removeStatic(item);
    this.version++;
  }

  // ------------------------------------------------------------------ lorries
  // pieces carried off in a lorry's body: gone from the site; returns how many
  deliver(inBody) {
    let n = 0;
    for (const f of this.fallen.slice()) {
      if (f.prop.held) continue;
      const c = f.prop.body.worldCom();
      if (inBody(c.x, c.y, c.z)) { this._removePiece(f); n++; }
    }
    if (n) this.version++;
    return n;
  }

  // ------------------------------------------------------------------ frame
  update() {
    for (const s of this.live.values()) if (s.vis) this._poseStanding(s);
    for (const f of this.fallen) {
      const b = f.prop.body;
      const sleeping = b.isSleeping();
      if (sleeping && f.synced) continue;
      const p = b.translation(), r = b.rotation(), V = f.vis;
      V.group.position.set(p.x, p.y, p.z);
      V.group.quaternion.set(r.x, r.y, r.z, r.w);
      if (V.fol) this._squash(f);
      f.synced = sleeping;
    }
  }

  // a crown lying on the ground is flattened by its own weight (and the branches underneath go
  // into the grass): squash the foliage towards the ground
  _squash(f) {
    const V = f.vis, H = f.T.H;
    _q.copy(V.group.quaternion).invert();
    _v.set(0, -1, 0).applyQuaternion(_q);
    const lying = smooth(0.8, 0.25, Math.abs(_v.y));
    const k = 1 - 0.66 * lying;
    V.fol.rotation.y = Math.atan2(-_v.z, _v.x);
    V.fol.scale.set(H * 0.9 * k, H, H * 0.9);
  }

  // ------------------------------------------------------------------ saves
  serialize() {
    const r3 = (v) => Math.round(v * 1000) / 1000, r5 = (v) => Math.round(v * 1e5) / 1e5;
    const gone = [];
    for (const it of this.st.items) if (it.tag === 'tree' && it.gone && it.ref) gone.push([Math.max(0, SPECIES_KEYS.indexOf(it.ref.kind)), it.ref.i]);
    return {
      v: 2,
      gone, // uprooted, whether or not anything of them is left on site
      stumps: this.stumps.map((T) => ({ k: T.kind, i: T.i, top: r3(T.top) })),
      pieces: this.fallen.map((f) => {
        const b = f.prop.body, p = b.translation(), q = b.rotation(), T = f.T;
        const e = T.kind === 'log' ? { log: [r3(T.H), r3(T.r0), r3(T.r1), r3(T.seed)] } : { k: T.kind, i: T.i };
        return { ...e, a: r3(f.seg.a), b: r3(f.seg.b), pl: f.seg.plate ? 1 : 0, cr: f.seg.crown ? 1 : 0, p: [r3(p.x), r3(p.y), r3(p.z)], q: [r5(q.x), r5(q.y), r5(q.z), r5(q.w)] };
      }),
    };
  }

  _restore(d) {
    const byRef = new Map();
    for (const it of this.st.items) if (it.tag === 'tree' && it.ref) byRef.set(it.ref.kind + ':' + it.ref.i, it);
    // the first saves kept whole felled trees only
    const v1 = Array.isArray(d);
    for (const [k, i] of v1 ? [] : d.gone || []) {
      const kind = SPECIES_KEYS[k] || 'broad', it = byRef.get(kind + ':' + i);
      if (!it || it.gone) continue;
      this.st.disable(it);
      this.ph.removeStatic(it);
      this.sc.setTreeHidden(kind, i, true);
    }
    const stumps = v1 ? [] : d.stumps || [];
    const pieces = v1 ? d.map((e) => ({ ...e, a: 0, b: null, pl: 1, cr: 1 })) : d.pieces || [];
    for (const e of stumps) {
      const it = byRef.get(e.k + ':' + e.i), T = it && this._tree(it);
      if (T && !it.gone) this._makeStump(T, e.top);
    }
    for (const e of pieces) {
      if (e.log) {
        const T = this._logT({ L: e.log[0], r0: e.log[1], r1: e.log[2], seed: e.log[3] });
        const q = new THREE.Quaternion(e.q[0], e.q[1], e.q[2], e.q[3]).normalize();
        const f = this._addPiece(T, { a: e.a, b: e.b, plate: false, crown: false }, new THREE.Vector3(e.p[0], e.p[1], e.p[2]), q, null, null, 'down');
        f.prop.body.sleep();
        continue;
      }
      const it = byRef.get(e.k + ':' + e.i), T = it && this._tree(it);
      if (!T) continue;
      const seg = { a: e.a || 0, b: e.b ?? T.H, plate: !!e.pl, crown: !!e.cr };
      // uprooted: the stem's static shape has gone
      if (seg.plate && !it.gone) { this.st.disable(it); this.ph.removeStatic(it); }
      this.sc.setTreeHidden(T.kind, T.i, true);
      const q = new THREE.Quaternion(e.q[0], e.q[1], e.q[2], e.q[3]).normalize();
      const f = this._addPiece(T, seg, new THREE.Vector3(e.p[0], e.p[1], e.p[2]), q, null, null, 'down');
      f.prop.body.sleep();
    }
    this.version++;
    this.update();
  }

  // how many pieces lie about (for the HUD and the site map)
  get count() { return this.fallen.length; }

  dispose() {
    for (const s of this.live.values()) if (s.vis && s.vis !== s.T.stumpVis) this._dropVisual(s.vis);
    for (const f of this.fallen) this._dropVisual(f.vis);
    for (const T of this.stumps) if (T.stumpVis) this._dropVisual(T.stumpVis);
    this.live.clear();
    this.fallen.length = 0;
    this.stumps.length = 0;
    for (const g of this._geo.values()) g.dispose();
    this._geo.clear();
    if (this._plateGeo) this._plateGeo.dispose();
  }
}
