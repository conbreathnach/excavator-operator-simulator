// The site's crew. A banksman waits at the gate, brings each tipper in, stops it beside the machine and
// watches it being loaded; an engineer checks levels on a tablet; labourers shovel, lean on the shovel,
// chat and watch. They keep outside the swing of whatever is working and out of the lorries' way, walk
// clear when it comes closer and run when it comes fast. Nobody can be hurt: they are quicker than any
// machine here. They carry no weight in the physics and are not saved: they are just about the place.
import * as THREE from 'three';
import * as W from './person.js';

const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rand = (a, b) => a + Math.random() * (b - a);
const TURN = [0, 0.45, -0.45, 0.9, -0.9, 1.4, -1.4, 1.95, -1.95, 2.6, -2.6];
const ORANGE = 0xff6a14, LIME = 0xd9f01e, WHITE = 0xf2f2ee;

export class People {
  constructor(game) {
    this.g = game;
    this.t = game.terrain;
    this.time = 0;
    this.list = [];
    this.group = new THREE.Group();
    game.scene.add(this.group);
    this.zones = []; // where not to stand: { x, z, r, vx, vz } refreshed as things move
    this._zoneT = 0;
    this._warnT = -1e9;
    this._o = { x: 0, z: 0, d: 0 };
    const R = game.trucks && game.trucks.route;
    this.gate = R ? R[R.length - 1] : { x: game.info.spawn.x + 14, z: game.info.spawn.z + 10, th: 0 };
    const crew = [
      { role: 'banksman', vest: ORANGE, hat: WHITE, seed: 5, legBands: true },
      { role: 'labourer', tool: 'shovel', vest: LIME, seed: 24 },
      { role: 'engineer', tool: 'tablet', vest: LIME, hat: WHITE, seed: 73, muffs: false },
      { role: 'labourer', vest: ORANGE, seed: 38 },
      { role: 'labourer', tool: 'shovel', vest: LIME, seed: 91 },
    ];
    const n = { low: 2, medium: 3, high: 4, ultra: 5 }[game.settings.quality] || 3;
    this._zonesNow();
    for (const c of crew.slice(0, n)) this._hire(c);
  }

  _hire(c) {
    const P = W.buildPerson(c);
    if (c.tool) W.giveTool(P, c.tool);
    this.group.add(P.mesh);
    const p = { P, role: c.role, tool: c.tool || null, x: 0, z: 0, y: 0, yaw: rand(-3, 3), v: 0, ph: 0, act: 'stand', t: rand(0, 4), dur: 4, to: null, run: 0, think: Math.random() * 0.1, side: 0, stuck: 0, wave: 0, slow: 0, home: null, gone: false, rate: 9 };
    const s = c.role === 'banksman' ? this._gateSpot() : this._spotNear(this.g.ex.p.x, this.g.ex.p.z, this._reach() + 2.5, this._reach() + 11);
    const at = s || this.gate;
    p.x = at.x; p.z = at.z; p.y = this.t.heightAt(p.x, p.z);
    this._face(p, this.g.ex.p.x, this.g.ex.p.z, 1);
    this.list.push(p);
    this._pose(p, 0);
    W.settle(P, 0);
    this._place(p);
    return p;
  }

  // ---------------------------------------------------------------- where it is safe to be
  _reach() {
    const ex = this.g.ex, sp = ex.spec;
    if (!ex.isVehicle) return (sp.boom.len + sp.stick.len + (sp.bucketR || 1)) * 1.0 + 1.6;
    return (sp.track.length || 4) * 0.5 + 3.4;
  }

  _zonesNow() {
    const g = this.g, ex = g.ex, Z = this.zones;
    Z.length = 0;
    const f = ex.v || { x: 0, z: 0 };
    const v = Math.hypot(f.x, f.z);
    // the machine, and where it will be in a moment
    Z.push({ x: ex.p.x + f.x * 0.9, z: ex.p.z + f.z * 0.9, r: this._reach() + v * 0.9, k: 'machine', v });
    const tool = ex.rig && ex.rig.tool && ex.rig.tool.group;
    if (tool && ex.isVehicle) {
      const e = tool.matrixWorld.elements;
      Z.push({ x: e[12] + f.x, z: e[14] + f.z, r: 3.2 + (tool ? (ex.rig.tool.width || 1) * 0.5 : 0) + v * 0.7, k: 'machine', v });
    }
    const T = g.trucks, tr = T && T.truck;
    if (tr && Number.isFinite(tr.x)) {
      const s = Math.sin(tr.th), c = Math.cos(tr.th), B = tr.T, z0 = B.bumperZ, z1 = B.body.z1, sv = (tr.v || 0) * (tr.dir || 1);
      for (let i = 0; i < 4; i++) {
        const l = z0 + ((z1 - z0) * (i + 0.5)) / 4;
        Z.push({ x: tr.x + l * s, z: tr.z + l * c, r: 2.15, k: 'lorry', v: Math.abs(sv) });
      }
      // a moving lorry sweeps the ground ahead of it
      if (Math.abs(sv) > 0.15) {
        const nose = sv > 0 ? z0 : z1, L = Math.min(9, 2 + Math.abs(sv) * 2.2);
        for (let d = 1.5; d <= L; d += 1.8) Z.push({ x: tr.x + (nose - Math.sign(sv) * d) * s, z: tr.z + (nose - Math.sign(sv) * d) * c, r: 1.9, k: 'lorry', v: Math.abs(sv) });
      }
    }
    // buildings coming down
    if (g.demo && g.demo.plots) for (const p of g.demo.plots) if (!p.done && !p.retired) Z.push({ x: p.x, z: p.z, r: Math.hypot(p.w || 10, p.d || 10) * 0.5 + 5, k: 'yard', v: 0 });
  }

  // how far into a danger zone a point is (0 clear), and the way out
  _danger(x, z, o = null) {
    let worst = 0;
    for (const q of this.zones) {
      const dx = x - q.x, dz = z - q.z, d = Math.hypot(dx, dz), in_ = q.r - d;
      if (in_ > worst) { worst = in_; if (o) { o.x = d > 0.01 ? dx / d : 1; o.z = d > 0.01 ? dz / d : 0; o.q = q; } }
    }
    return worst;
  }

  // can a person stand here (h0: the height stepped from, L: how far away)
  _free(x, z, h0 = null, L = 0.6, props = true) {
    const t = this.t, g = this.g;
    if (!t.inside(x, z, 4)) return false;
    const h = t.heightAt(x, z);
    if (h0 !== null && Math.abs(h - h0) > 0.22 + L * 0.55) return false;
    if (Math.abs(t.heightAt(x + 0.3, z) - t.heightAt(x - 0.3, z)) + Math.abs(t.heightAt(x, z + 0.3) - t.heightAt(x, z - 0.3)) > 0.62) return false;
    if (g.water && g.water.enabled && g.water.depthAt(x, z) > 0.12) return false;
    if (g.statics.inside(x, h + 0.95, z, 0.34) || g.statics.inside(x, h + 0.4, z, 0.3)) return false;
    if (props && g.physics && g.physics.propsInBox(x, h + 0.75, z, 0.3, 0.55, 0.3, 0)) return false;
    return true;
  }

  // a clear, safe place between r0 and r1 from a point, rather in front of the operator than behind him
  _spotNear(cx, cz, r0, r1, tries = 26) {
    const ex = this.g.ex, a0 = ex.yaw + (ex.q ? ex.q.swing || 0 : 0);
    for (let i = 0; i < tries; i++) {
      const a = a0 + rand(-1, 1) * (i < tries * 0.7 ? 1.25 : Math.PI), r = rand(r0, r1);
      const x = cx - Math.sin(a) * r, z = cz - Math.cos(a) * r;
      if (this._danger(x, z) > 0 || !this._free(x, z)) continue;
      let near = false;
      for (const q of this.list) if (Math.hypot(q.x - x, q.z - z) < 1.6) near = true;
      if (!near) return { x, z };
    }
    return null;
  }

  // beside the end of the site road, off the lorries' line
  _gateSpot() {
    const G = this.gate, rx = Math.cos(G.th), rz = -Math.sin(G.th);
    for (let i = 0; i < 24; i++) {
      const s = i % 2 ? 1 : -1, off = rand(3.6, 5.5 + i * 0.15), al = rand(-4, 3);
      const x = G.x + rx * off * s + Math.sin(G.th) * al, z = G.z + rz * off * s + Math.cos(G.th) * al;
      if (this._danger(x, z) <= 0 && this._free(x, z)) return { x, z };
    }
    return this._spotNear(G.x, G.z, 3, 12);
  }

  // ---------------------------------------------------------------- what to do next
  _go(p, x, z, run = 0, then = null) { p.to = { x, z }; p.run = run; p.then = then; p.stuck = 0; p.best = 1e9; }

  _do(p, act, dur) { p.act = act; p.t = 0; p.dur = dur; p.to = null; }

  _next(p) {
    const g = this.g, ex = g.ex, reach = this._reach();
    if (p.role === 'banksman') return this._banksman(p);
    const job = g.jobs && g.jobs.job, peg = job && job.x !== undefined && Math.hypot(job.x - ex.p.x, job.z - ex.p.z) < 60 ? job : null;
    const r = Math.random();
    if (p.role === 'engineer' && peg && r < 0.55) {
      const s = this._spotNear(peg.x, peg.z, 2, Math.max(peg.hx || 4, peg.hz || 4) + 5);
      if (s) return this._go(p, s.x, s.z, 0, ['tablet', rand(12, 22)]);
    }
    // a word with somebody standing about
    if (r > 0.8) {
      const o = this.list.find((q) => q !== p && !q.to && q.role !== 'banksman' && (q.act === 'stand' || q.act === 'watch' || q.act === 'lean' || q.act === 'hips'));
      if (o) {
        const a = Math.atan2(p.x - o.x, p.z - o.z), x = o.x + Math.sin(a) * 1.35, z = o.z + Math.cos(a) * 1.35;
        if (this._free(x, z)) { p.pal = o; return this._go(p, x, z, 0, ['talk', rand(8, 16)]); }
      }
    }
    // labourers find something loose to shovel, off the working area
    if (p.tool === 'shovel' && r < 0.55) {
      const s = this._loose(reach);
      if (s) return this._go(p, s.x, s.z, 0, ['dig', rand(14, 26)]);
    }
    const s = this._spotNear(ex.p.x, ex.p.z, reach + 1.2, reach + 9);
    const acts = p.tool === 'shovel' ? ['lean', 'lean', 'watch'] : p.role === 'engineer' ? ['tablet', 'watch', 'hips'] : ['watch', 'hips', 'stand'];
    const then = [acts[Math.floor(Math.random() * acts.length)], rand(14, 34)];
    if (s && Math.random() < 0.75) this._go(p, s.x, s.z, 0, then); else this._do(p, then[0], then[1]);
  }

  // the edge of a heap or some spill to tidy, clear of the machine
  _loose(reach) {
    const t = this.t, ex = this.g.ex;
    for (let i = 0; i < 30; i++) {
      const a = rand(0, Math.PI * 2), r = rand(reach + 1.5, reach + 16), x = ex.p.x + Math.sin(a) * r, z = ex.p.z + Math.cos(a) * r;
      if (!t.inside(x, z, 6)) continue;
      if (t.sample(t.loose, x, z) < 0.12) continue;
      // stand on firm ground beside it, facing it
      const h = t.heightAt(x, z), gx = t.heightAt(x + 0.8, z) - t.heightAt(x - 0.8, z), gz = t.heightAt(x, z + 0.8) - t.heightAt(x, z - 0.8), gl = Math.hypot(gx, gz);
      if (gl < 0.05) continue;
      for (let d = 0.6; d < 3; d += 0.4) {
        const px = x - (gx / gl) * d, pz = z - (gz / gl) * d;
        if (t.sample(t.loose, px, pz) < 0.05 && Math.abs(t.heightAt(px, pz) - h) < 0.9 && this._danger(px, pz) <= 0 && this._free(px, pz)) return { x: px, z: pz };
      }
    }
    return null;
  }

  // the banksman follows the lorries
  _banksman(p) {
    const T = this.g.trucks, tr = T && T.truck, st = T ? T.state : 'away';
    if (tr && (st === 'approach' || st === 'planning' || st === 'loading')) return this._do(p, 'watch', 1);
    if (Math.hypot(p.x - this.gate.x, p.z - this.gate.z) > 12) {
      const s = this._gateSpot();
      if (s) return this._go(p, s.x, s.z, 0, ['watch', rand(10, 20)]);
    }
    this._do(p, ['watch', 'stand', 'hips'][Math.floor(Math.random() * 3)], rand(10, 22));
  }

  // where he stands to bring a lorry to the end of its path: past the end it is heading for, to the
  // driver's side, facing it, and never inside the machine's swing
  _guideSpot(tr) {
    const path = tr.path;
    if (!path || !path.length) return null;
    const e = path[path.length - 1], dir = e.dir || 1, s = Math.sin(e.th), c = Math.cos(e.th), T = tr.T;
    const end = dir > 0 ? T.bumperZ - 4.2 : T.body.z1 + 4.2;
    let best = null;
    for (const side of [-1, 1]) for (const out of [2.1, 3.4, 5]) for (const more of [0, 2.5, 5]) {
      const lx = side * out, lz = end + Math.sign(end) * more;
      const x = e.x + lx * c + lz * s, z = e.z - lx * s + lz * c;
      if (this._dangerFixed(x, z) > 0 || !this._free(x, z)) continue;
      const cost = out + more * 0.8 + Math.hypot(x - this.gate.x, z - this.gate.z) * 0.04;
      if (!best || cost < best.cost) best = { x, z, cost };
    }
    return best || this._spotNear(e.x, e.z, 5, 14);
  }

  // the machine only: the lorry itself is expected
  _dangerFixed(x, z) {
    let w = 0;
    for (const q of this.zones) if (q.k !== 'lorry') w = Math.max(w, q.r - Math.hypot(x - q.x, z - q.z));
    return w;
  }

  _lorries(p) {
    const T = this.g.trucks, tr = T && T.truck, st = T ? T.state : 'away', was = p.seen;
    if (st === was) {
      if (st === 'approach' && tr && !p.to && p.act !== 'stop') {
        // signal it on, then stop it
        const left = this._pathLeft(tr);
        if (left < 1.6 || Math.abs(tr.v) < 0.05 && left < 3) this._do(p, 'stop', 2.6);
        else if (p.act !== 'beckon') this._do(p, 'beckon', 60);
      }
      return;
    }
    p.seen = st;
    if (!tr) { if (was) this._next(p); return; }
    if (st === 'arriving') { const s = this._gateSpot(); if (s) this._go(p, s.x, s.z, 0, ['watch', 40]); }
    else if (st === 'waiting') this._do(p, 'stop', 2.4);
    else if (st === 'approach') { const s = this._guideSpot(tr); if (s) this._go(p, s.x, s.z, 0.45, ['beckon', 60]); }
    else if (st === 'loading') this._do(p, 'stop', 2.4);
    else if (st === 'leaving') this._do(p, 'thumb', 3);
    else if (st === 'departing') this._next(p);
  }

  _pathLeft(tr) {
    const P = tr.path;
    if (!P || !P.length) return 0;
    const e = P[P.length - 1];
    return Math.hypot(tr.x - e.x, tr.z - e.z);
  }

  // ---------------------------------------------------------------- moving
  _face(p, x, z, k) { p.yaw += wrap(Math.atan2(-(x - p.x), -(z - p.z)) - p.yaw) * k; }

  // one stride towards (tx, tz) round whatever is in the way; false if hemmed in
  _step(p, tx, tz, speed, dt, inDanger) {
    const want = Math.atan2(-(tx - p.x), -(tz - p.z));
    p.think -= dt;
    if (p.think <= 0) {
      p.think = 0.12;
      const h = this.t.heightAt(p.x, p.z);
      p.dirOk = false;
      for (const d of TURN) {
        // carry on round the same side of an obstacle
        const a = want + (p.side && d ? Math.abs(d) * p.side * (TURN.indexOf(d) % 2 ? 1 : -1) : d);
        const sx = -Math.sin(a), sz = -Math.cos(a), L = 0.75;
        const x = p.x + sx * L, z = p.z + sz * L;
        if (!this._free(x, z, h, L)) continue;
        const dn = this._danger(x, z);
        if (dn > 0 && dn > inDanger - 0.02) continue;
        p.way = a; p.dirOk = true;
        if (d) p.side = p.side || Math.sign(d); else p.side = 0;
        break;
      }
    }
    if (!p.dirOk) { p.v *= Math.exp(-dt * 8); return false; }
    p.yaw += wrap(p.way - p.yaw) * (1 - Math.exp(-dt * (speed > 2.5 ? 12 : 6)));
    p.v += (speed - p.v) * (1 - Math.exp(-dt * 5));
    p.x += -Math.sin(p.yaw) * p.v * dt;
    p.z += -Math.cos(p.yaw) * p.v * dt;
    return true;
  }

  update(dt, cam) {
    const g = this.g;
    if (!(dt > 0)) dt = 0;
    dt = Math.min(dt, 0.05);
    this.time += dt;
    this._zoneT -= dt;
    if (this._zoneT <= 0) { this._zoneT = 0.1; this._zonesNow(); }
    const night = g.sky.night, ex = g.ex;
    W.bandGlow.value = night * (ex.lights ? 0.95 : 0.16);
    // a toot on the horn: the nearest looks up and waves
    const horn = !!g.input.state.horn;
    if (horn && !this._horn) {
      let n = null, nd = 45;
      for (const p of this.list) { const d = Math.hypot(p.x - ex.p.x, p.z - ex.p.z); if (d < nd && !p.to && p.act !== 'beckon') { nd = d; n = p; } }
      if (n) { n.wave = 2.4; }
    }
    this._horn = horn;
    this._f = (this._f || 0) + 1;
    for (let i = 0; i < this.list.length; i++) {
      const p = this.list[i];
      this._think(p, dt);
      const d = cam ? Math.hypot(p.x - cam.x, p.z - cam.z) : 0;
      p.P.mesh.visible = d < 150;
      if (!p.P.mesh.visible) continue;
      p.P.mesh.castShadow = d < 55;
      if (d < 55 || (this._f + i) % 3 === 0) {
        const pd = d < 55 ? dt : dt * 3;
        this._pose(p, pd);
        W.settle(p.P, pd, p.rate);
      }
      this._place(p);
    }
  }

  _think(p, dt) {
    const o = this._o, danger = this._danger(p.x, p.z, o), ex = this.g.ex;
    p.t += dt;
    p.wave = Math.max(0, p.wave - dt);
    if (p.role === 'banksman') this._lorries(p);
    if (danger > 0.05) {
      // clear out: at a walk from a machine that stands or creeps, at a run from one that comes on
      const q = o.q, fast = q.v > 0.7 || danger > 2.2, sp = fast ? 4.4 : 2.1;
      p.flee = 0.7; p.run = fast ? 1 : 0.3; p.fx = o.x; p.fz = o.z;
      if (!this._step(p, p.x + o.x * 4, p.z + o.z * 4, sp, dt, danger)) p.pinned = (p.pinned || 0) + dt; else p.pinned = 0;
      if (q.k === 'machine' && fast && danger > 1.2 && this.time - this._warnT > 45 && Math.hypot(ex.p.x - p.x, ex.p.z - p.z) < 30) {
        this._warnT = this.time;
        if (this.g.hud) this.g.hud.toast('🦺 Mind the crew: people nearby', 2200, 'warn');
      }
      // cornered between the machine and a wall: he is over the fence and gone
      if (p.pinned > 1.2 || danger > this._reach() - 1.5) this._elsewhere(p);
      return;
    }
    if (p.flee > 0) {
      p.flee -= dt;
      p.v *= Math.exp(-dt * 6);
      if (p.flee <= 0) { p.side = 0; if (p.to) return; this._do(p, p.role === 'banksman' && p.act === 'beckon' ? 'beckon' : 'watch', rand(6, 12)); }
      return;
    }
    if (p.to) {
      const d = Math.hypot(p.to.x - p.x, p.to.z - p.z);
      if (d < 0.35) {
        const th = p.then; p.to = null; p.side = 0;
        if (th) this._do(p, th[0], th[1]); else this._next(p);
        return;
      }
      const sp = 1.25 + p.run * 2.2;
      const ok = this._step(p, p.to.x, p.to.z, Math.min(sp, 0.5 + d * 1.4), dt, 0);
      // no nearer for a while: give it up
      if (d < p.best - 0.25) { p.best = d; p.stuck = 0; } else p.stuck += dt * (ok ? 1 : 1.5);
      if (p.stuck > 7) { p.to = null; p.side = 0; if (p.role === 'banksman') this._do(p, 'watch', 8); else this._next(p); }
      return;
    }
    p.v *= Math.exp(-dt * 7);
    // turn to what there is to look at
    let lx = ex.p.x, lz = ex.p.z;
    const tr = this.g.trucks && this.g.trucks.truck;
    if (tr && (p.role === 'banksman')) { lx = tr.x; lz = tr.z; }
    if (p.act === 'talk' && p.pal) { lx = p.pal.x; lz = p.pal.z; } else if (ex.rig && ex.rig.tool && !tr && !ex.isVehicle) { const e = ex.rig.tool.group.matrixWorld.elements; lx = e[12]; lz = e[14]; }
    p.lx = lx; p.lz = lz;
    const off = wrap(Math.atan2(-(lx - p.x), -(lz - p.z)) - p.yaw);
    p.look = clamp(off, -1.15, 1.15);
    const lim = p.act === 'dig' || p.act === 'tablet' ? 9 : p.act === 'beckon' || p.act === 'stop' || p.act === 'talk' ? 0.15 : 0.9;
    p.turning = Math.abs(off) > lim || (p.turning && Math.abs(off) > 0.2);
    if (p.turning) p.yaw += clamp(off, -1, 1) * Math.min(1, dt * 2.6);
    if (p.t > p.dur) this._next(p);
    if (p.act === 'talk' && p.pal && Math.hypot(p.pal.x - p.x, p.pal.z - p.z) > 2.6) this._next(p);
  }

  _elsewhere(p) {
    p.pinned = 0;
    const s = this._gateSpot() || this._spotNear(this.g.ex.p.x, this.g.ex.p.z, this._reach() + 8, this._reach() + 30, 60);
    if (s) { p.x = s.x; p.z = s.z; p.to = null; p.v = 0; this._do(p, 'watch', 10); }
  }

  _pose(p, dt) {
    const P = p.P, t = this.time + P.phase;
    p.rate = 9;
    if (p.v > 0.12) {
      const run = clamp((p.v - 2.0) / 1.8, 0, 1), stride = 1.42 * P.k + run * 1.1;
      p.ph += (p.v * dt * Math.PI * 2) / stride;
      p.rate = 26;
      W.poseWalk(P, p.ph, clamp(p.v / 1.05, 0.25, 1), run, p.tool);
      return;
    }
    if (p.turning) {
      p.ph += dt * 6;
      p.rate = 18;
      W.poseWalk(P, p.ph, 0.28, 0, p.tool);
      return;
    }
    const look = p.look || 0;
    if (p.wave > 0) { W.poseWave(P, t, look); return; }
    switch (p.act) {
      case 'watch': if (p.tool === 'shovel') W.poseLean(P, t, look); else if (p.tool === 'tablet') W.poseStand(P, t, look); else W.poseWatch(P, t, look); break;
      case 'hips': W.poseHips(P, t, look); break;
      case 'lean': W.poseLean(P, t, look); break;
      case 'dig': p.rate = 13; W.poseDig(P, t); break;
      // eyes down on the tablet, then up at the work
      case 'tablet': W.poseTablet(P, t, Math.sin(t * 0.42) > 0.35 ? look : look * 0.15); break;
      case 'beckon': p.rate = 14; W.poseBeckon(P, t, look); break;
      case 'stop': W.poseStop(P, t, look); break;
      case 'thumb': W.poseThumb(P, t, look); break;
      case 'talk': { const k = Math.sin(t * 0.9); if (k > 0.55) W.posePoint(P, t, 1, look); else if (k < -0.6) W.poseHips(P, t, look); else W.poseStand(P, t, look); break; }
      default: W.poseStand(P, t, look);
    }
  }

  _place(p) {
    const h = this.t.heightAt(p.x, p.z);
    p.y += (h - p.y) * (Math.abs(h - p.y) > 1.2 ? 1 : 0.3);
    p.P.mesh.position.set(p.x, p.y, p.z);
    p.P.mesh.rotation.y = p.yaw;
  }

  dispose() {
    for (const p of this.list) W.disposePerson(p.P);
    this.list.length = 0;
    this.group.removeFromParent();
  }
}
