// The quick coupler and the attachments lying about the site. Hold the coupler button (R3 / X / 🔗)
// to set the fitted attachment down where it rests on the ground, or, with the bare coupler lined
// up on a parked attachment's pins, to lock onto it. A few spares for the machine wait in a row on
// timber sleepers near the start.
import * as THREE from 'three';
import { disposeTree } from '../gfx/dispose.js';
import { buildTool } from '../machine/attachments.js';
import { toolSizes, toolTypeById, describeLoadout } from '../machine/specs.js';
import { RNG } from '../core/rng.js';
import { polyDist } from './scenery.js';

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0), AX = new THREE.Vector3(1, 0, 0);
const HOLD = 0.8; // seconds on the coupler button before it acts
const SPARES = {
  countryside: ['grading', 'trench', 'wheel', 'saw', 'forks', 'auger'],
  city: ['crusher', 'vacuum', 'breaker', 'forks', 'grading', 'sieve'],
  quarry: ['drum', 'breaker', 'rock', 'ripper', 'grapple'],
  forest: ['mulcher', 'saw', 'rake', 'grapple', 'grading', 'forks'],
  desert: ['trench', 'grading', 'forks', 'compactor'],
  winter: ['ripper', 'breaker', 'grading', 'forks'],
  coast: ['rock', 'grapple', 'grading', 'sieve'],
  ireland: ['trench', 'grading', 'breaker', 'forks', 'sieve'],
  sweden: ['mulcher', 'breaker', 'grading', 'ripper', 'forks', 'saw'],
  mine: ['hcb', 'rock', 'breaker', 'ripper', 'grading'],
  demolition: ['grapple', 'crusher', 'breaker', 'saw', 'forks', 'sieve'],
};

// a cloud of points over the attachment's surfaces, in its own (pin) frame
function shapePoints(group, max = 900) {
  group.updateMatrixWorld(true);
  const inv = _m.copy(group.matrixWorld).invert();
  const meshes = [];
  group.traverse((o) => { if (o.isMesh && o.geometry && o.geometry.attributes.position) meshes.push(o); });
  let total = 0;
  for (const o of meshes) total += o.geometry.attributes.position.count;
  const step = Math.max(1, Math.floor(total / max));
  const pts = [];
  for (const o of meshes) {
    _m2.multiplyMatrices(inv, o.matrixWorld);
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i += step) pts.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(_m2));
  }
  return pts;
}

// the angle about the pin axis that an attachment settles at on flat ground: the lowest centre of
// mass that still leaves the pins on top, where a coupler can reach them
function restPitch(pts) {
  let cy = 0, cz = 0;
  for (const p of pts) { cy += p.y; cz += p.z; }
  cy /= pts.length; cz /= pts.length;
  let best = 0, bestCost = Infinity;
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    let lo = Infinity, hi = -Infinity;
    for (const p of pts) {
      const y = p.y * c - p.z * s;
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    }
    const com = cy * c - cz * s - lo, pin = -lo / Math.max(1e-3, hi - lo);
    const cost = com + (pin < 0.45 ? 100 : 0);
    if (cost < bestCost) { bestCost = cost; best = a; }
  }
  return best;
}

const toolName = (lo) => (lo.tool === 'none' ? 'attachment' : describeLoadout({ tool: lo.tool, size: lo.size }).toLowerCase());

export class ToolYard {
  constructor(game, saved = null) {
    this.game = game;
    this.t = game.terrain;
    this.items = [];
    this.sleepers = [];
    this.hold = 0;
    this.fired = false;
    this.hint = '';
    this.audio = { unlock: false, events: [] };
    this.time = 0;
    this._pendingSpares = !!(saved && saved.pending);
    if (saved && Array.isArray(saved.items)) for (const s of saved.items) this._restoreItem(s);
    else if (!saved) this._spares();
    if (saved && Array.isArray(saved.sleepers)) for (const s of saved.sleepers) this._sleeper(s[0], s[1], s[2]);
  }

  // ---------------------------------------------------------------- items
  _make(lo, klass) {
    const ex = this.game.ex, rig = ex.rig;
    const tool = buildTool(lo, ex.spec, rig.arm, rig.livery);
    tool.group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    const it = {
      lo: { tool: lo.tool, size: lo.size }, klass, tool, group: tool.group,
      pts: shapePoints(tool.group), pos: new THREE.Vector3(), q: new THREE.Quaternion(),
      vy: 0, anim: null, low: null, st: null, kin: null, box: null, sleep: 0,
    };
    it.pitch = restPitch(it.pts);
    this.game.scene.add(tool.group);
    this.items.push(it);
    return it;
  }

  _remove(it) {
    const i = this.items.indexOf(it);
    if (i >= 0) this.items.splice(i, 1);
    it.group.parent && it.group.parent.remove(it.group);
    disposeTree(it.group, true);
    this._unbox(it);
  }

  // resting pose at (x, z), pins across the heading psi, lifted clear of the ground
  _restPose(it, x, z, psi) {
    it.q.setFromAxisAngle(UP, psi).multiply(_q2.setFromAxisAngle(AX, it.pitch));
    it.pos.set(x, this._support(it, x, z, it.q, it.pts), z);
  }

  // height for the pins so no point of the attachment is under the ground
  _support(it, x, z, q, pts) {
    let y = -Infinity;
    for (const p of pts) {
      _v.copy(p).applyQuaternion(q);
      const g = this.groundAt(x + _v.x, z + _v.z) - _v.y;
      if (g > y) y = g;
    }
    return y;
  }

  // the lowest few points in the current orientation: enough to feel the ground with
  _lowPoints(it) {
    const arr = it.pts.map((p) => ({ p, y: _v.copy(p).applyQuaternion(it.q).y }));
    arr.sort((a, b) => a.y - b.y);
    const n = Math.min(arr.length, 60), lo = arr[0].y;
    const out = [];
    for (let i = 0; i < n && arr[i].y < lo + 0.6; i++) out.push(arr[i].p);
    it.low = out;
  }

  _heading(q) {
    _v.set(1, 0, 0).applyQuaternion(q);
    return Math.atan2(-_v.z, _v.x);
  }

  // collision: a box about the attachment, turned to its heading, for the machine and lorries,
  // and a kinematic body for loose props
  _boxIt(it) {
    this._unbox(it);
    const psi = this._heading(it.q);
    _q.setFromAxisAngle(UP, -psi).multiply(it.q);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of it.pts) {
      _v.copy(p).applyQuaternion(_q);
      x0 = Math.min(x0, _v.x); x1 = Math.max(x1, _v.x); y0 = Math.min(y0, _v.y); y1 = Math.max(y1, _v.y); z0 = Math.min(z0, _v.z); z1 = Math.max(z1, _v.z);
    }
    const hx = Math.max(0.05, (x1 - x0) * 0.45), hy = Math.max(0.05, (y1 - y0) * 0.47), hz = Math.max(0.05, (z1 - z0) * 0.45);
    _v.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2).applyAxisAngle(UP, psi).add(it.pos);
    it.box = { x: _v.x, y: _v.y, z: _v.z, hx, hy, hz, ry: psi };
    const st = this.game.statics;
    if (st && st.addDynamic) it.st = st.addDynamic({ kind: 'box', ...it.box, tag: 'parked' });
    const ph = this.game.physics;
    if (ph && ph.addKinematic) {
      it.kin = ph.addKinematic([{ x: 0, y: 0, z: 0, hx, hy, hz }]);
      ph.moveKinematic(it.kin, _v, _q.setFromAxisAngle(UP, psi), true);
    }
  }

  _unbox(it) {
    if (it.st) { this.game.statics.removeDynamic(it.st); it.st = null; }
    if (it.kin) { this.game.physics.removeKinematic(it.kin); it.kin = null; }
    it.box = null;
  }

  _show(it) {
    it.group.position.copy(it.pos);
    it.group.quaternion.copy(it.q);
    it.group.updateMatrixWorld(true);
  }

  // ---------------------------------------------------------------- spares on site at the start
  _spares() {
    const game = this.game, ex = game.ex, klass = ex.spec.klass, id = game.mapDef.id;
    // the site started with a loader, dozer or crane: the rack is laid out when an excavator arrives
    if (ex.isVehicle) { this._pendingSpares = true; return; }
    this._pendingSpares = false;
    const cur = ex.loadout.tool;
    const want = (SPARES[id] || []).concat(['grading', 'forks', 'breaker', 'trench', 'bucket']);
    const picks = [];
    for (const t of want) {
      if (picks.some((p) => p.tool === t) || t === cur) continue;
      const sizes = toolSizes(t, klass);
      if (!sizes) continue;
      picks.push({ tool: t, size: sizes[Math.min(1, sizes.length - 1)] });
      if (picks.length === 3) break;
    }
    const items = picks.map((lo) => this._make(lo, klass));
    if (!items.length) return;
    // widths across the pins decide the spacing of the row
    const widths = items.map((it) => {
      let a = Infinity, b = -Infinity;
      for (const p of it.pts) { a = Math.min(a, p.x); b = Math.max(b, p.x); }
      return b - a;
    });
    const gap = 0.9 + ex.spec.s * 0.4;
    const len = widths.reduce((s, w) => s + w, 0) + gap * (items.length - 1);
    const spot = this._yardSpot(len, Math.max(...items.map((it) => this._depth(it))));
    if (!spot) { for (const it of items.slice()) this._remove(it); return; }
    let along = -len / 2;
    items.forEach((it, i) => {
      along += widths[i] / 2;
      const x = spot.x + spot.ax * along, z = spot.z + spot.az * along;
      // turned so the machine coming from the start meets the pins square on
      const fx = x - spot.sx, fz = z - spot.sz, psi = Math.atan2(-fx, -fz);
      this._restPose(it, x, z, psi);
      // a pair of sleepers under it keeps the pins out of the mud
      this._sleepersFor(it, x, z, psi, widths[i]);
      this._restPose(it, x, z, psi);
      this._lowPoints(it);
      this._show(it);
      this._boxIt(it);
      along += widths[i] / 2 + gap;
    });
  }

  _depth(it) {
    _q.setFromAxisAngle(AX, it.pitch);
    let a = Infinity, b = -Infinity;
    for (const p of it.pts) { const z = _v.copy(p).applyQuaternion(_q).z; a = Math.min(a, z); b = Math.max(b, z); }
    return b - a;
  }

  // a level, clear strip near the start for a row of attachments
  _yardSpot(len, depth) {
    const game = this.game, t = this.t, sp = game.info.spawn || { x: 0, z: 0 };
    const rng = new RNG(game.seed + ':yard');
    const route = game.info.truckEntry || [];
    const st = game.statics, props = game.props ? game.props.footprints() : [];
    const s = game.ex.spec.s;
    for (let tries = 0; tries < 160; tries++) {
      const a = rng.range(0, Math.PI * 2), d = rng.range(9, 17) * Math.max(0.8, s) + tries * 0.04;
      const x = sp.x + Math.cos(a) * d, z = sp.z + Math.sin(a) * d;
      // the row runs across the line from the start
      const ax = -Math.sin(a), az = Math.cos(a);
      if (!t.inside(x, z, len / 2 + 6)) continue;
      let ok = true, hmin = Infinity, hmax = -Infinity;
      for (let u = -len / 2 - 0.6; u <= len / 2 + 0.6 && ok; u += 0.6)
        for (let w = -depth / 2 - 0.8; w <= depth / 2 + 0.8; w += 0.6) {
          const px = x + ax * u + Math.cos(a) * w, pz = z + az * u + Math.sin(a) * w;
          const h = t.heightAt(px, pz);
          hmin = Math.min(hmin, h); hmax = Math.max(hmax, h);
          if (h < t.waterLevel + 0.3 || (st && st.inside(px, h + 0.6, pz, 0.6))) { ok = false; break; }
          if (route.length > 1 && polyDist(px, pz, route) < 6.5) { ok = false; break; }
          for (const fp of props) if (Math.hypot(fp.x - px, fp.z - pz) < Math.max(fp.hx, fp.hz) + 1.2) { ok = false; break; }
          if (!ok) break;
        }
      if (!ok || hmax - hmin > 0.45) continue;
      return { x, z, ax, az, sx: sp.x, sz: sp.z };
    }
    return null;
  }

  _sleepersFor(it, x, z, psi, width) {
    const c = Math.cos(psi), sn = Math.sin(psi);
    for (const f of [-0.3, 0.3]) {
      const lx = f * width;
      this._sleeper(x + lx * c, z - lx * sn, psi);
    }
  }

  // a timber sleeper lying across the heading (2.6 m railway sleeper)
  _sleeper(x, z, psi) {
    if (!this._sleeperGeo) {
      const g = new THREE.BoxGeometry(0.25, 0.14, 2.4, 1, 1, 4);
      const tex = this.game.scenery && this.game.scenery.mats && this.game.scenery.mats.wood ? this.game.scenery.mats.wood : null;
      this._sleeperGeo = g;
      this._sleeperMat = tex ? tex.clone() : new THREE.MeshLambertMaterial({ color: 0x5a4632 });
      if (this._sleeperMat.vertexColors) this._sleeperMat.vertexColors = false;
      this._sleeperMat.color = new THREE.Color(0x6b5640);
    }
    const m = new THREE.Mesh(this._sleeperGeo, this._sleeperMat);
    const h = Math.min(this.t.heightAt(x, z), this.t.heightAt(x + Math.sin(psi) * 1.1, z + Math.cos(psi) * 1.1), this.t.heightAt(x - Math.sin(psi) * 1.1, z - Math.cos(psi) * 1.1));
    m.position.set(x, h + 0.05, z);
    m.rotation.y = psi;
    m.castShadow = true; m.receiveShadow = true;
    this.game.scene.add(m);
    // part of the ground for anything resting on it: raise the support under it
    m.updateMatrixWorld(true);
    this.sleepers.push({ mesh: m, x, z, psi, top: h + 0.12 });
  }

  // ground height including the sleepers
  groundAt(x, z) {
    let h = this.t.heightAt(x, z);
    for (const s of this.sleepers) {
      const dx = x - s.x, dz = z - s.z, c = Math.cos(s.psi), sn = Math.sin(s.psi);
      const lx = dx * c - dz * sn, lz = dx * sn + dz * c;
      if (Math.abs(lx) < 0.13 && Math.abs(lz) < 1.2 && s.top > h) h = s.top;
    }
    return h;
  }

  // ---------------------------------------------------------------- per step
  step(dt) {
    this.time += dt;
    const game = this.game, ex = game.ex;
    const ev = this.audio.events;
    if (ev.length > 6) ev.splice(0, ev.length - 6);
    // wheel loaders, dozers, cranes…: their implements are pinned on; the coupler does nothing
    if (ex.isVehicle) {
      this.hold = 0; this.fired = false; this.audio.unlock = false; this.hint = '';
      for (const it of this.items.slice()) if (!it.anim) this._update(it, dt);
      return;
    }
    const held = !!game.input.state.coupler;
    if (held && !this.busy) {
      this.hold += dt;
      this.audio.unlock = true;
      if (this.hold >= HOLD && !this.fired) {
        this.fired = true;
        if (ex.rig.tool.kind === 'none') this._couple(); else this._release();
      }
    } else {
      if (!held) { this.hold = 0; this.fired = false; }
      this.audio.unlock = !!this.busy;
    }
    for (const it of this.items.slice()) this._update(it, dt);
    this._hint();
  }

  _update(it, dt) {
    const a = it.anim;
    if (a) {
      a.t += dt;
      const f = Math.min(1, a.t / a.T), e = f * f * (3 - 2 * f);
      if (a.mode === 'couple') {
        // drawn onto the coupler as it closes
        const tg = this.game.ex.rig.tool.group;
        tg.getWorldPosition(_v); tg.getWorldQuaternion(_q);
        it.pos.lerpVectors(a.p0, _v, e);
        it.q.slerpQuaternions(a.q0, _q, e);
        this._show(it);
        if (f >= 1) this._attach(it);
        return;
      }
      // set down: settles onto its resting side
      it.pos.lerpVectors(a.p0, a.p1, e);
      it.q.slerpQuaternions(a.q0, a.q1, e);
      this._show(it);
      if (f >= 1) {
        it.anim = null;
        this._lowPoints(it);
        this._boxIt(it);
        this.audio.events.push('thud');
      }
      return;
    }
    // resting: drop if the ground goes from under it, ride up on anything dumped on it
    if ((it.sleep -= dt) > 0) return;
    it.sleep = it.vy < 0 ? 0 : 0.25;
    if (!it.low) this._lowPoints(it);
    let sup = -Infinity;
    for (const p of it.low) {
      _v.copy(p).applyQuaternion(it.q);
      const g = this.groundAt(it.pos.x + _v.x, it.pos.z + _v.z) - _v.y;
      if (g > sup) sup = g;
    }
    if (it.pos.y > sup + 0.02 || it.vy < 0) {
      it.vy -= 9.81 * Math.max(dt, 1 / 60);
      it.pos.y += it.vy * Math.max(dt, 1 / 60);
      if (it.pos.y <= sup) {
        it.pos.y = sup;
        if (it.vy < -1.2) this.audio.events.push('thud');
        it.vy = 0;
        this._boxIt(it);
      }
      this._show(it);
    } else if (it.pos.y < sup - 0.02) {
      it.pos.y = sup;
      this._show(it);
      this._boxIt(it);
    }
  }

  // ---------------------------------------------------------------- coupler
  _release() {
    const game = this.game, ex = game.ex, rig = ex.rig, tool = rig.tool;
    if (ex.work.loadVolume() > 0.03) { game.hud.toast('Tip the bucket out before you unhook it.', 2600); return; }
    // only when it sits on (or just above) the ground
    const pts = shapePoints(tool.group, 260);
    tool.group.updateMatrixWorld(true);
    let gap = Infinity;
    for (const p of pts) {
      _v.copy(p).applyMatrix4(tool.group.matrixWorld);
      gap = Math.min(gap, _v.y - this.groundAt(_v.x, _v.z));
    }
    if (gap > 0.25 + 0.2 * ex.spec.s) { game.hud.toast('Lower the attachment onto the ground before you release it.', 2800); return; }
    const lo = { tool: rig.loadout.tool, size: rig.loadout.size };
    const it = this._make(lo, ex.spec.klass);
    tool.group.getWorldPosition(it.pos);
    tool.group.getWorldQuaternion(it.q);
    if (tool.hang && it.tool.hang) it.tool.hang.quaternion.copy(tool.hang.quaternion);
    this._show(it);
    // where it ends up: tipped onto its resting side, on the ground
    const psi = this._heading(it.q);
    const p0 = it.pos.clone(), q0 = it.q.clone();
    this._restPose(it, p0.x, p0.z, psi);
    const p1 = it.pos.clone(), q1 = it.q.clone();
    it.pos.copy(p0); it.q.copy(q0);
    it.anim = { mode: 'set', t: 0, T: 0.6, p0, q0, p1, q1 };
    game.setLoadout({ ...rig.loadout, tool: 'none' });
    this.audio.events.push('unlatch');
    game.hud.toast(`${describeLoadout(lo)} unhooked.`, 2200);
  }

  // the parked attachment best lined up with the coupler, with how far off it is
  _candidate() {
    const ex = this.game.ex, rig = ex.rig, tg = rig.tool.group;
    tg.getWorldPosition(_v2); tg.getWorldQuaternion(_q2);
    const k = rig.arm.lk;
    let best = null;
    for (const it of this.items) {
      if (it.anim) continue;
      const d = _v2.distanceTo(it.pos);
      if (d > 3 * k + 1.5) continue;
      const ang = 2 * Math.acos(Math.min(1, Math.abs(_q2.dot(it.q))));
      const score = d + ang * k * 0.6;
      if (!best || score < best.score) best = { it, d, ang, score, ok: d < 0.17 * k + 0.06 && ang < 0.45 && it.klass === ex.spec.klass };
    }
    return best;
  }

  _couple() {
    const game = this.game;
    const c = this._candidate();
    if (!c) { game.hud.toast('No attachment within reach of the coupler.', 2200); return; }
    if (c.it.klass !== game.ex.spec.klass) { game.hud.toast(`That ${toolName(c.it.lo)} is made for a different size of machine.`, 2800); return; }
    if (!c.ok) {
      game.hud.toast(`Line the coupler up on the pins of the ${toolName(c.it.lo)}: ${c.d.toFixed(2)} m and ${Math.round((c.ang * 180) / Math.PI)}° out.`, 3000);
      return;
    }
    const it = c.it;
    this._unbox(it);
    it.anim = { mode: 'couple', t: 0, T: 0.35, p0: it.pos.clone(), q0: it.q.clone() };
    this.busy = it;
  }

  _attach(it) {
    const game = this.game, ex = game.ex;
    this.busy = null;
    this._remove(it);
    game.setLoadout({ ...ex.loadout, tool: it.lo.tool, size: it.lo.size });
    this.audio.events.push('latch');
    game.hud.toast(`Coupled: ${describeLoadout(game.ex.loadout)}`, 2200);
  }

  _hint() {
    const game = this.game, ex = game.ex;
    const key = game.input.lastDevice === 'gamepad' ? 'R3' : game.input.lastDevice === 'touch' ? '🔗' : 'X';
    let s = '';
    const pct = Math.min(100, Math.round((this.hold / HOLD) * 100));
    if (this.busy) s = '🔗 Locking on…';
    else if (ex.rig.tool.kind === 'none') {
      const c = this._candidate();
      if (this.hold > 0 && !this.fired) s = `🔗 Coupling… ${pct}%`;
      else if (c && c.d < 2.5 * ex.rig.arm.lk + 1) {
        const name = toolTypeById(c.it.lo.tool).name;
        s = c.ok ? `🔗 ${name}: lined up, hold ${key} to lock on` : `🔗 ${name}: ${c.d.toFixed(2)} m · ${Math.round((c.ang * 180) / Math.PI)}° out`;
      } else s = this._pointer() || `🔗 No attachment: fit one from the pause menu`;
    } else if (this.hold > 0 && !this.fired) s = `🔗 Releasing… ${pct}%`;
    this.hint = s;
  }

  // where the nearest spare lies, seen from the seat
  _pointer() {
    const ex = this.game.ex, P = ex.p;
    let best = null, bd = Infinity;
    for (const it of this.items) {
      if (it.anim || it.klass !== ex.spec.klass) continue;
      const d = Math.hypot(it.pos.x - P.x, it.pos.z - P.z);
      if (d < bd) { bd = d; best = it; }
    }
    if (!best) return '';
    // bearing in the machine's yaw convention (forward = -sin, -cos), relative to where the cab faces
    let rel = Math.atan2(-(best.pos.x - P.x), -(best.pos.z - P.z)) - (ex.yaw + ex.q.swing);
    rel = Math.atan2(Math.sin(rel), Math.cos(rel));
    const a = Math.abs(rel) * (180 / Math.PI);
    const dir = a < 25 ? 'ahead' : a > 155 ? 'behind you' : rel > 0 ? (a < 65 ? 'ahead, left' : a > 115 ? 'behind, left' : 'to your left') : a < 65 ? 'ahead, right' : a > 115 ? 'behind, right' : 'to your right';
    return `🔗 No attachment · ${toolTypeById(best.lo.tool).name} ${Math.round(bd)} m ${dir}`;
  }

  // ---------------------------------------------------------------- map, lorries, machine swaps
  footprints() {
    const out = [];
    for (const it of this.items) {
      const b = it.box;
      if (b) out.push({ x: b.x, z: b.z, hx: b.hx, hz: b.hz, c: Math.cos(b.ry), s: Math.sin(b.ry) });
    }
    return out;
  }

  // a different machine was delivered: the attachments are swapped for ones that fit it
  onMachine() {
    const ex = this.game.ex, klass = ex.spec.klass;
    if (ex.isVehicle) { this.busy = null; return; } // the spares wait for the next excavator
    if (this._pendingSpares && !this.items.length) { this._spares(); this.busy = null; return; }
    for (const it of this.items.slice()) {
      if (it.anim) { this._remove(it); continue; }
      const sizes = toolSizes(it.lo.tool, klass);
      const x = it.pos.x, z = it.pos.z, psi = this._heading(it.q);
      this._remove(it);
      if (!sizes) continue;
      let size = sizes[0];
      for (const sz of sizes) if (Math.abs(sz - it.lo.size) < Math.abs(size - it.lo.size)) size = sz;
      const n = this._make({ tool: it.lo.tool, size }, klass);
      this._restPose(n, x, z, psi);
      this._lowPoints(n);
      this._show(n);
      this._boxIt(n);
    }
    this.busy = null;
  }

  serialize() {
    const r = (v, n = 3) => +v.toFixed(n);
    return {
      items: this.items.filter((it) => !it.anim || it.anim.mode !== 'couple').map((it) => {
        const a = it.anim;
        const p = a ? a.p1 : it.pos, q = a ? a.q1 : it.q;
        return { t: it.lo.tool, s: it.lo.size, k: it.klass, p: [r(p.x), r(p.y), r(p.z)], q: [r(q.x, 4), r(q.y, 4), r(q.z, 4), r(q.w, 4)] };
      }),
      sleepers: this.sleepers.map((s) => [r(s.x), r(s.z), r(s.psi, 3)]),
      pending: this._pendingSpares || undefined,
    };
  }

  _restoreItem(s) {
    const it = this._make({ tool: s.t, size: s.s }, s.k);
    it.pos.fromArray(s.p);
    it.q.fromArray(s.q).normalize();
    this._lowPoints(it);
    this._show(it);
    this._boxIt(it);
  }

  dispose() {
    for (const it of this.items.slice()) this._remove(it);
    for (const s of this.sleepers) s.mesh.parent && s.mesh.parent.remove(s.mesh);
    if (this._sleeperGeo) this._sleeperGeo.dispose();
    this.sleepers = [];
  }
}
