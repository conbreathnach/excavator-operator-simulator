// Trees that give way. Push a standing tree hard enough and high enough and its root plate fails:
// it leans and creaks while you push, then the roots tear out of the ground and it goes over the way
// you pushed it, slowly at first. Digging round a tree cuts its roots, so it takes less to push over,
// and once it is undermined it falls by itself towards the hole. On the ground it is a rigid body
// like the logs: push it about, roll it, or pick it up with a grapple or a thumb.
import * as THREE from 'three';
import { lathe, merge, cylBetween } from '../gfx/geom.js';
import { LOOSE_SOIL } from './terrain.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _ax = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

// how firmly roots are anchored on each site: frozen ground holds, sand and thin soil let go
const ANCHOR = { forest: 1, countryside: 0.85, winter: 1.6, quarry: 0.8, coast: 0.65, city: 1 };
// critical turning moment of a root plate, from tree-pulling trials: about this much per kg of stem
const NM_PER_KG = 110;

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
    this.fallen = [];
    this.audio = { events: [] };
    this.version = 0; // bumped when a tree goes, for the site map
    this._scanT = 0.3;
    this._plateGeo = null;
    if (saved && saved.length) this._restore(saved);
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
    for (const f of this.fallen) if (f.phase === 'fall') this._falling(f, dt);
  }

  // trees near the machine whose roots have been dug out from under them
  _scan() {
    const ex = this.g.ex;
    if (!ex) return;
    const st = this.st, P = ex.p, spec = ex.spec;
    const R = (spec.boom.len + spec.stick.len) * 1.1 + 4, cs = st.cell;
    const seen = this._seen || (this._seen = new Set());
    seen.clear();
    for (let ix = Math.floor((P.x - R) / cs); ix <= Math.floor((P.x + R) / cs); ix++)
      for (let iz = Math.floor((P.z - R) / cs); iz <= Math.floor((P.z + R) / cs); iz++) {
        const L = st.grid.get(st._key(ix, iz));
        if (!L) continue;
        for (const idx of L) {
          const it = st.items[idx];
          if (it.tag !== 'tree' || it.gone || seen.has(it)) continue;
          seen.add(it);
          if ((it.x - P.x) ** 2 + (it.z - P.z) ** 2 > R * R) continue;
          const T = this._tree(it);
          if (!T) continue;
          this._hold(T);
          if (T.hold <= 0.2) {
            const s = this.live.get(it) || this._state(it);
            s.dx = T.cut[0]; s.dz = T.cut[1];
            this._fell(s, true);
          }
        }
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

  // one tree drawn on its own (same geometry and materials as the forest, so no new shaders)
  _makeVisual(T) {
    const grp = T.grp, i = T.i, H = T.H;
    const group = new THREE.Group();
    group.name = 'tree-felled';
    const mk = (geo, mat, col) => {
      const im = new THREE.InstancedMesh(geo, mat, 1);
      if (col) im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(col), 3);
      im.castShadow = true;
      im.receiveShadow = true;
      group.add(im);
      return im;
    };
    const trunk = mk(grp.geo.trunk, grp.trunk.material);
    const fol = mk(grp.geo.foliage, grp.fol.material, [grp.cols[i * 3], grp.cols[i * 3 + 1], grp.cols[i * 3 + 2]]);
    trunk.scale.set(H * 0.9, H, H * 0.9);
    fol.scale.set(H * 0.9, H, H * 0.9);
    const plate = mk(this._plate(), grp.trunk.material);
    plate.scale.set(T.rr, clamp(T.rr * 0.55, 0.45, 0.8), T.rr);
    plate.position.y = 0.1;
    plate.visible = false;
    group.position.set(T.x, T.y, T.z);
    group.quaternion.setFromAxisAngle(UP, T.yaw);
    this.g.scene.add(group);
    this.sc.setTreeHidden(T.kind, T.i, true);
    return { group, trunk, fol, plate };
  }

  _show(s) {
    s.vis = this._makeVisual(s.T);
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
    for (const im of V.group.children) im.dispose();
  }

  // stopped pushing: back into the forest
  _forget(item, s) {
    this.live.delete(item);
    item.x = s.T.x;
    item.z = s.T.z;
    if (s.vis) {
      this._dropVisual(s.vis);
      this.sc.setTreeHidden(s.T.kind, s.T.i, false);
    }
  }

  // ------------------------------------------------------------------ falling
  _shapes(T) {
    const H = T.H, r = T.r, rr = T.rr, con = T.kind === 'conifer';
    return [
      con
        ? { type: 'cone', r: r * 0.95, hh: 0.45 * H, pos: [0, 0.45 * H, 0], massFrac: 0.5 }
        : { type: 'cyl', r: r * 0.8, hh: 0.3 * H, pos: [0, 0.3 * H, 0], massFrac: 0.5 },
      // branches bend: the crown props the top end up a little, and only touches the ground
      con
        ? { type: 'cone', r: 0.09 * H, hh: 0.42 * H, pos: [0, 0.6 * H, 0], massFrac: 0.2, soft: true }
        : { type: 'ball', r: 0.11 * H, pos: [0, 0.73 * H, 0], massFrac: 0.2, soft: true },
      // the root plate, soil and all
      { type: 'cyl', r: rr * 0.7, hh: 0.2, pos: [0, -0.15, 0], massFrac: 0.3 },
    ];
  }

  _body(T, x, y, z, q) {
    const mass = T.stem / 0.5;
    const def = { key: 'tree', mass, shapes: this._shapes(T), radius: T.H, friction: 0.85, restitution: 0.02, linDamp: 0.02, angDamp: 0.02, volume: mass / 650 };
    return this.ph.addProp(def, x, y, z, q, { tree: T });
  }

  _fell(s, self) {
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
    const prop = this._body(T, T.x, T.y + lift, T.z, gq);
    const b = prop.body;
    // over it goes, about the far edge of the root plate
    const w0 = self ? 0.07 : 0.12;
    _ax.set(dz, 0, -dx).multiplyScalar(w0);
    // centre of mass from the shares in _shapes (Rapier only updates its own on the next step)
    const comY = (T.kind === 'conifer' ? 0.19 : 0.3) * T.H - 0.045;
    const com = _w.set(0, comY, 0).applyQuaternion(gq).add(_v.set(T.x, T.y + lift, T.z));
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
    const f = { T, prop, vis: V, phase: 'fall', t: 0, wPeak: 0, vol, nearEdge, shed: vol * 0.18, grace: 0.3 };
    this.fallen.push(f);
    const g = clamp(T.H / 16, 0.4, 1);
    this.audio.events.push({ type: 'roots', g, x: T.x, y: T.ground, z: T.z });
    this.audio.events.push({ type: 'swish', g, dur: clamp(Math.sqrt(T.H) * 0.55, 1.4, 3), x: T.x, y: T.ground + T.H * 0.5, z: T.z });
    this.g.dust.puff(T.x - dx * T.rr, T.ground + 0.3, T.z - dz * T.rr, 1.6, 0.35, 0.5);
    if (this.g.hud && T.H > 9) this.g.hud.toast('🌲 Timber!', 1500);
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
    if (f.t < 1.4 && f.shed > 0 && Math.random() < 0.5) {
      const p = b.translation();
      _w.copy(f.nearEdge).applyQuaternion(_q).add(_v.set(p.x, p.y, p.z));
      const v = f.vol * 0.025;
      f.shed -= v;
      this.g.particles.emit(_w, _v.set((Math.random() - 0.5) * 0.6, 0.2, (Math.random() - 0.5) * 0.6), v, LOOSE_SOIL, 3, 0.3 * T.rr);
    }
    // down when the crown reaches the ground (or it stops)
    const p = b.translation(), ax = _w.copy(UP).applyQuaternion(_q);
    const cx = p.x + ax.x * T.H * 0.62, cy = p.y + ax.y * T.H * 0.62, cz = p.z + ax.z * T.H * 0.62;
    const crownDown = tilt > 0.8 && cy - this.t.heightAt(cx, cz) < T.H * 0.11;
    if (crownDown || tilt > 1.5 || f.t > 10 || b.isSleeping()) this._landed(f);
  }

  _landed(f) {
    f.phase = 'down';
    if (f.grace > 0) { f.grace = 0; this.ph.setPropMachineContact(f.prop, true); }
    const b = f.prop.body, T = f.T, g = this.g;
    b.setLinearDamping(0.35);
    b.setAngularDamping(0.9);
    // the crown crushes and soaks up most of the fall (otherwise the butt kicks up off the plate)
    const w = b.angvel(), v = b.linvel();
    b.setAngvel({ x: w.x * 0.3, y: w.y * 0.3, z: w.z * 0.3 }, true);
    b.setLinvel({ x: v.x * 0.45, y: v.y * 0.45, z: v.z * 0.45 }, true);
    const p = b.translation(), r = b.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    const ax = _v.copy(UP).applyQuaternion(_q);
    const strength = clamp((f.wPeak * T.H) / 12, 0.25, 1);
    const mid = _w.set(p.x, p.y, p.z).addScaledVector(ax, T.H * 0.55);
    this.audio.events.push({ type: 'crash', g: strength, x: mid.x, y: mid.y, z: mid.z });
    // dust and needles along where it hit
    for (let k = 1; k <= 5; k++) {
      const q = _w.set(p.x, p.y, p.z).addScaledVector(ax, T.H * k * 0.17);
      g.dust.puff(q.x, this.t.heightAt(q.x, q.z) + 0.5, q.z, 1.4 + T.H * 0.08, 0.32 * strength, 0.7);
    }
    // the machine feels it through the ground
    const ex = g.ex;
    if (ex) {
      const d = Math.hypot(mid.x - ex.p.x, mid.z - ex.p.z);
      const k = strength * clamp(1 - d / (T.H + 14), 0, 1) * clamp((f.prop.mass / ex.mass) * 6, 0.15, 1);
      if (k > 0.03) ex.work.bump(Math.min(0.7, k));
    }
    // soil falls back off the plate round the hole
    if (f.shed > 0) this.t.deposit(T.x, T.z, f.shed, LOOSE_SOIL, T.rr * 1.1);
    f.shed = 0;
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
      this._squash(f);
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
    return this.fallen.map((f) => {
      const b = f.prop.body, p = b.translation(), q = b.rotation();
      return { k: f.T.kind, i: f.T.i, p: [r3(p.x), r3(p.y), r3(p.z)], q: [r5(q.x), r5(q.y), r5(q.z), r5(q.w)] };
    });
  }

  _restore(list) {
    const byRef = new Map();
    for (const it of this.st.items) if (it.tag === 'tree' && it.ref) byRef.set(it.ref.kind + ':' + it.ref.i, it);
    for (const e of list) {
      const item = byRef.get(e.k + ':' + e.i);
      const T = item && this._tree(item);
      if (!T || item.gone) continue;
      this.st.disable(item);
      this.ph.removeStatic(item);
      const V = this._makeVisual(T);
      V.plate.visible = true;
      _q.set(e.q[0], e.q[1], e.q[2], e.q[3]).normalize();
      const prop = this._body(T, e.p[0], e.p[1], e.p[2], _q);
      prop.body.setLinearDamping(0.35);
      prop.body.setAngularDamping(0.9);
      prop.body.sleep();
      const f = { T, prop, vis: V, phase: 'down', t: 0, wPeak: 0, vol: 0, shed: 0, synced: false };
      this.fallen.push(f);
    }
    this.version++;
    this.update();
  }

  // how many have gone over (for the HUD and the site map)
  get count() { return this.fallen.length; }

  dispose() {
    for (const s of this.live.values()) if (s.vis) this._dropVisual(s.vis);
    for (const f of this.fallen) this._dropVisual(f.vis);
    this.live.clear();
    this.fallen.length = 0;
    if (this._plateGeo) this._plateGeo.dispose();
  }
}
