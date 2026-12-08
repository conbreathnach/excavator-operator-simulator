// Site jobs: something to aim for, never something you have to do. The foreman offers one job at a
// time, one the machine in the seat can do on this site: dig out, tip spoil, load the tippers, fell
// trees, knock a building down, sort the waste, or dig a trench or a pad to the level the engineer
// has pegged out. The HUD shows how far along it is and it pays into the site account when it's
// done. Settings → Gameplay switches them off for those who'd rather just dig.
//
// A pegged-out job is sprayed on the ground (the terrain shader draws the lines, so they lie on
// every bump and vanish where they're dug away) with a wooden peg at each corner, and the HUD reads
// the bucket tip's height against the level like a machine-control screen.
import * as THREE from 'three';
import * as G from '../gfx/geom.js';
import { addPay } from './career.js';

const euro = (n) => '€' + Math.round(n).toLocaleString('en-IE');
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const step = (lo, hi, by) => lo + by * Math.floor(Math.random() * (Math.floor((hi - lo) / by) + 1));

// what the machine in the seat can do
const isEx = (g) => !g.ex.isVehicle;
const digs = (g) => isEx(g) || ['loader', 'tele', 'dozer', 'grader'].includes(g.ex.kind);
const loads = (g) => isEx(g) || g.ex.kind === 'loader' || g.ex.kind === 'tele';
// a tool that moves soil: any bucket (digging, trenching, grading, rock, riddle, high-capacity), a blade
const bucketish = (g) => ['bucket', 'blade', 'moldboard'].includes(g.ex.rig.tool.kind);

const KINDS = {
  dig: {
    can: (g) => digs(g) && bucketish(g) && !g.demo, n: (g) => step(20, isEx(g) && g.ex.spec.s < 0.5 ? 40 : 120, 5), rate: 9, unit: ' m³',
    title: (n) => `Dig out ${n} m³`, read: (g) => g.terrain.stats.dug,
  },
  tip: {
    can: (g) => (digs(g) && bucketish(g) || g.ex.kind === 'dump') && !g.demo, n: (g) => step(15, 80, 5), rate: 6, unit: ' m³',
    title: (n) => `Tip ${n} m³ of spoil`, read: (g) => g.terrain.stats.dumped,
  },
  load: {
    can: (g) => loads(g) && bucketish(g) && g.trucks && g.trucks.mode !== 'off' && !g.demo, n: () => step(2, 4, 1), rate: 160, unit: '',
    title: (n) => `Load ${n} tipper${n > 1 ? 's' : ''}`, read: (g) => g.trucks.loads || 0,
  },
  fell: {
    can: (g) => (isEx(g) || g.ex.kind === 'dozer') && !!g.trees && treesNear(g) > 6, n: () => step(2, 5, 1), rate: 90, unit: '',
    title: (n) => `Fell ${n} tree${n > 1 ? 's' : ''}`, read: (g) => g.trees.felled || 0,
  },
  sort: {
    can: (g) => !!g.demo && (isEx(g) || g.ex.kind === 'loader'), n: () => step(2, 6, 1), rate: 70 * 1000, unit: ' t',
    title: (n) => `Sort ${n} t of waste into the skips`, read: (g) => Object.values(g.demo.stats.kg).reduce((a, b) => a + b, 0) / 1000,
  },
  demo: {
    can: (g) => !!g.demo && isEx(g) && g.demo.plots.some((p) => !p.done && !p.retired && p.left > 0.5), rate: 0, unit: '',
  },
  grade: {
    can: (g) => !g.demo && bucketish(g) && (isEx(g) || ['dozer', 'grader', 'loader'].includes(g.ex.kind)), rate: 0, unit: '',
  },
};
const ON_GRADE = 0.85; // share of the floor within tolerance that signs the job off
const _v = new THREE.Vector3(), _q = new THREE.Quaternion();
function treesNear(g) {
  let n = 0;
  const p = g.ex.p;
  for (const c of g.scenery.colliders) if (c.tag === 'tree' && !c.gone && c.stump == null && Math.abs(c.x - p.x) < 90 && Math.abs(c.z - p.z) < 90) n++;
  return n;
}
const PAY_BUILDING = { brick: 3400, render: 3400, swedish: 2800, garage: 1200, office: 5200, shed: 2400 };

export class Jobs {
  constructor(game, saved) {
    this.g = game;
    this.audio = { events: [] };
    this.enabled = true;
    this.bank = saved ? saved.bank || 0 : 0;
    this.done = saved ? saved.done || 0 : 0;
    this.job = null;
    this.wait = saved && saved.job ? 0 : 8; // the first offer comes once the site has settled
    this.t = 0;
    this.last = null; // the reading the current job counts on from (re-read after a load)
    if (saved && saved.job) {
      const j = saved.job;
      if (KINDS[j.k]) this.job = { ...j };
    }
  }

  get text() {
    const j = this.job;
    if (!this.enabled || !j) return null;
    if (j.k === 'grade') {
      const r = this._readout(j);
      return { title: j.title, got: Math.round(j.got * 100) + (j.shape === 'backfill' ? ' % filled' : ' % on grade'), f: Math.min(1, j.got / ON_GRADE), pay: euro(j.pay), bank: euro(this.bank), grade: r[0], gradeK: r[1] };
    }
    const got = j.k === 'demo' ? Math.round(j.got * 100) + ' %' : `${fmt(j.got, j.unit)} / ${j.n}${j.unit}`;
    return { title: j.title, got, f: Math.min(1, j.k === 'demo' ? j.got : j.got / j.n), pay: euro(j.pay), bank: euro(this.bank) };
  }

  // machine control: the bucket tip against the pegged level when it's over the job, else how far
  _readout(j) {
    const ex = this.g.ex, tip = ex.rig.toolTipWorld(_v);
    const dx = tip.x - j.x, dz = tip.z - j.z, c = Math.cos(j.ry), s = Math.sin(j.ry);
    const lx = dx * c - dz * s, lz = dx * s + dz * c;
    if (Math.abs(lx) < j.hx + 1.5 && Math.abs(lz) < j.hz + 1.5) {
      const d = Math.round((tip.y - (j.shape === 'backfill' ? j.top : j.lvl)) / 0.02) * 0.02;
      if (Math.abs(d) <= j.tol) return ['● on grade', 'ok'];
      return d > 0 ? [`▼ ${d.toFixed(2)} m to grade`, 'hi'] : [`▲ ${(-d).toFixed(2)} m ${j.shape === 'backfill' ? 'below ground' : 'too deep'}`, 'lo'];
    }
    const m = Math.hypot(j.x - ex.p.x, j.z - ex.p.z);
    return [`📍 pegged out ${Math.round(m)} m away`, ''];
  }

  update(dt) {
    if (this._mk !== (this.enabled ? this.job : null)) { this._mk = this.enabled ? this.job : null; this._marks(this._mk); }
    if (!this.enabled) return;
    this.t += dt;
    if (this.t < 0.5) return;
    const g = this.g;
    dt = this.t; this.t = 0;
    if (!this.job) {
      this.wait -= dt;
      if (this.wait <= 0) this._offer();
      return;
    }
    const j = this.job, K = KINDS[j.k];
    // a job the machine in the seat can't do any more (changed machine or tool) is put back
    if (!K.can(g) && j.k !== 'demo') { this.job = null; this.wait = 4; return; }
    if (j.k === 'grade') {
      j.got = this._onGrade(j);
      this._marks(j);
      if (j.got >= ON_GRADE) this._complete();
      return;
    }
    if (j.k === 'demo') {
      const pl = g.demo.plots[j.plot];
      if (!pl || pl.retired || pl.gen !== j.gen) { this.job = null; this.wait = 4; return; }
      j.got = Math.min(1, (1 - pl.left) / 0.92);
      if (pl.done || pl.left < 0.08) this._complete();
      return;
    }
    const v = K.read(g) || 0;
    if (this.last === null) this.last = v;
    const d = v - this.last;
    this.last = v;
    if (d > 0 && d < j.n * 2) j.got += d;
    if (j.got >= j.n - 1e-6) this._complete();
  }

  _offer() {
    const g = this.g, ks = Object.keys(KINDS).filter((k) => KINDS[k].can(g));
    const fw = this.follow;
    this.follow = null;
    if (fw && ks.includes(fw.k)) {
      this.job = fw;
      this.last = null;
      if (g.hud) g.hud.toast(`📋 Drain's laid. ${fw.title} · pays ${euro(fw.pay)}`, 4200);
      return;
    }
    if (!ks.length) { this.wait = 10; return; }
    // knocking a building down is the job on a demolition site, sorting its waste the other one
    const k = ks.includes('demo') && Math.random() < 0.6 ? 'demo' : pick(ks.filter((x) => x !== this._prev) .length ? ks.filter((x) => x !== this._prev) : ks);
    const K = KINDS[k];
    let job;
    if (k === 'grade') {
      job = this._pegOut();
      if (!job) { this._prev = k; this.wait = 3; return; } // nowhere fit to peg out here: offer something else
    } else if (k === 'demo') {
      const ex = g.ex.p, cand = g.demo.plots.filter((p) => !p.done && !p.retired && p.left > 0.5).sort((a, b) => Math.hypot(a.d.x - ex.x, a.d.z - ex.z) - Math.hypot(b.d.x - ex.x, b.d.z - ex.z));
      const pl = cand[0];
      job = { k, plot: pl.i, gen: pl.gen, title: `Knock down the ${pl.name.toLowerCase()}`, got: 0, n: 1, unit: '', pay: PAY_BUILDING[pl.kind] || 2500 };
    } else {
      const n = K.n(g);
      job = { k, n, got: 0, unit: K.unit, title: K.title(n), pay: Math.round((n * K.rate) / (k === 'sort' ? 1000 : 1) / 10) * 10 };
    }
    this.job = job;
    this.last = null;
    this._prev = k;
    if (g.hud) g.hud.toast(`📋 New job: ${job.title} · pays ${euro(job.pay)}`, 4200);
  }

  _complete() {
    const g = this.g, j = this.job;
    this.bank += j.pay;
    this.done++;
    this.job = null;
    this.wait = 7;
    // the drain's in: a dug trench is backfilled next, with its own spoil
    if (j.k === 'grade' && j.shape === 'trench' && j.top !== undefined) {
      this.follow = { ...j, shape: 'backfill', floor: j.lvl, tol: 0.1, got: 0, title: 'Backfill the trench to ground level', pay: Math.round((j.pay * 0.5) / 10) * 10 };
    }
    if (g.hud) g.hud.toast(`✅ Job done: ${j.title} · +${euro(j.pay)} · account ${euro(this.bank)}`, 4500);
    this.audio.events.push('jobdone');
    // every site's pay counts towards the operator's rank
    const promo = addPay(j.pay);
    if (promo) {
      if (g.hud) g.hud.toast(`🏆 Promoted: ${promo}!`, 6500);
      this.audio.events.push('promote');
    }
  }

  // find a patch of open, even, diggable ground within reach (an excavator: round the house; a dozer,
  // grader or loader: ahead of it) and peg out a trench or a pad on it
  _pegOut() {
    const g = this.g, ex = g.ex, t = g.terrain, s = ex.spec.s, veh = !isEx(g);
    const q = ex.houseQuat ? ex.houseQuat(_q) : _q.copy(ex.R);
    const f = _v.set(0, 0, -1).applyQuaternion(q);
    const yaw0 = Math.atan2(f.x, f.z);
    let shape, hx, hz, depth, dist, tol, range;
    if (veh) {
      shape = 'pad'; hx = 4.5 * s + 1; hz = 3.5 * s + 1; depth = ex.kind === 'grader' ? 0.15 : 0.3; dist = 7 * s + 5; tol = 0.1; range = 0.7;
    } else {
      const R = (ex.spec.boom.len + ex.spec.stick.len + ex.spec.bucketR) * 0.88, w = (ex.rig.tool && ex.rig.tool.width) || 0.8 * s;
      if (Math.random() < 0.6) { shape = 'trench'; hx = w / 2 + 0.1; hz = 0.24 * R; depth = 0.9 * s + 0.25; dist = 0.62 * R; range = 0.8; }
      else { shape = 'pad'; hx = 0.22 * R + 0.2; hz = 0.16 * R + 0.2; depth = 0.35 * s + 0.15; dist = 0.55 * R; range = 0.5; }
      tol = 0.08;
    }
    const tries = veh ? [0, 0.35, -0.35, 0.7, -0.7, 1.57, -1.57, Math.PI] : [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, Math.PI];
    for (const da of tries) {
      const ry = yaw0 + da, x = ex.p.x + Math.sin(ry) * dist, z = ex.p.z + Math.cos(ry) * dist;
      const fit = this._fits(x, z, ry, hx, hz, depth, range, veh);
      if (!fit) continue;
      const { lvl, top } = fit;
      const L = Math.round(hz * 2 * 10) / 10, W = Math.round(hx * 2 * 10) / 10, D = Math.round(depth * 100) / 100;
      const area = hx * hz * 4, vol = area * depth;
      const pay = Math.round(((veh ? 40 : 70) * vol + (veh ? 12 : 25) * area + 200) / 10) * 10;
      const title = shape === 'trench' ? `Trench ${L} m long, ${D} m deep` : `Cut a ${W} × ${L} m pad, ${D} m down`;
      return { k: 'grade', shape, x, z, ry, hx, hz, lvl, top, d: depth, tol, n: 1, got: 0, unit: '', title, pay };
    }
    return null;
  }

  // the target level if this patch will take a job: open (no water, slab, road, rock or anything
  // standing on it), not too steep, and clear of the machine itself
  _fits(x, z, ry, hx, hz, depth, range, veh) {
    const g = this.g, t = g.terrain, c = Math.cos(ry), s = Math.sin(ry);
    if (!t.inside(x, z, 25)) return null;
    const ex = g.ex.p, T = g.ex.spec.track, mr = !veh && T ? T.length / 2 + 0.15 : 2.6 * g.ex.spec.s + 3;
    let lo = 1e9, hi = -1e9, sum = 0, n = 0;
    const W = t.N + 1;
    for (let a = -hx - 0.6; a <= hx + 0.6 + 1e-6; a += Math.max(0.3, (hx + 0.6) / 6)) {
      for (let b = -hz - 0.6; b <= hz + 0.6 + 1e-6; b += Math.max(0.3, (hz + 0.6) / 12)) {
        const px = x + a * c + b * s, pz = z - a * s + b * c;
        if (Math.abs(a) <= hx && Math.abs(b) <= hz && Math.hypot(px - ex.x, pz - ex.z) < mr) return null;
        const k = Math.round(t.gz(pz)) * W + Math.round(t.gx(px));
        if (t.crust[k] > 0.005 || t.loose[k] > 0.3) return null;
        const h = t.h[k];
        if (t.waterLevel > -50 && h < t.waterLevel + 0.4) return null;
        lo = Math.min(lo, h); hi = Math.max(hi, h);
        if (Math.abs(a) <= hx && Math.abs(b) <= hz) { sum += h; n++; }
      }
    }
    if (!n || hi - lo > range) return null;
    const top = sum / n, lvl = Math.min(top - depth, lo - 0.1);
    // rock under the floor: not for a bucket
    for (let a = -hx; a <= hx + 1e-6; a += Math.max(0.3, hx / 3)) for (let b = -hz; b <= hz + 1e-6; b += Math.max(0.3, hz / 6)) {
      const k = Math.round(t.gz(z - a * s + b * c)) * W + Math.round(t.gx(x + a * c + b * s));
      if (t.rock[k] > lvl - 0.2) return null;
    }
    // anything standing there (buildings, cabins, trees, stacked props)
    if (g.decor) {
      const R = Math.hypot(hx, hz) + 1;
      for (const b of g.decor.solids) if (Math.hypot(b.x - x, b.z - z) < R + b.R) return null;
    }
    return { lvl, top };
  }

  // share of the floor at the level, kept in a little from the sides (where the walls batter, and so
  // a trench needn't be dug wider than the bucket)
  _onGrade(j) {
    const t = this.g.terrain, c = Math.cos(j.ry), s = Math.sin(j.ry);
    const bat = 0.12 + (j.d || 0) * 0.15; // the walls settle to their angle of rest over the floor's edge
    const ix = Math.max(0.05, j.hx - bat), iz = Math.max(0.05, j.hz - bat);
    const sx = Math.max(t.cell * 0.9, (2 * ix) / 5), sz = Math.max(t.cell * 0.9, (2 * iz) / 40);
    const fill = j.shape === 'backfill';
    let n = 0, ok = 0;
    for (let a = -ix; a <= ix + 1e-6; a += sx) {
      for (let b = -iz; b <= iz + 1e-6; b += sz) {
        n++;
        const h = t.heightAt(j.x + a * c + b * s, j.z - a * s + b * c);
        if (fill ? h >= j.top - j.tol && h <= j.top + 0.35 : Math.abs(h - j.lvl) <= j.tol) ok++;
      }
    }
    return n ? ok / n : 0;
  }

  // the sprayed outline (terrain shader) and the corner pegs
  _marks(j) {
    const g = this.g, U = g.terrainMat && g.terrainMat.userData.uniforms;
    const on = !!(j && j.k === 'grade');
    if (U && U.uJobB) {
      if (on) { U.uJobA.value.set(j.x, j.z, Math.cos(j.ry), Math.sin(j.ry)); U.uJobB.value.set(j.hx, j.hz, j.floor ?? j.lvl, 1); }
      else U.uJobB.value.w = 0;
    }
    if (!on) {
      if (this.pegs) { g.scene.remove(this.pegs); for (const m of this.pegs.children) m.geometry.dispose(); this.pegs = null; }
      return;
    }
    if (!this.pegs || this.pegs.userData.j !== j) {
      if (this.pegs) { g.scene.remove(this.pegs); for (const m of this.pegs.children) m.geometry.dispose(); }
      this.pegs = new THREE.Group();
      this.pegs.userData.j = j;
      if (!Jobs.pegMat) Jobs.pegMat = new THREE.MeshLambertMaterial({ vertexColors: true });
      const peg = G.merge([G.paint(G.xf(G.box(0.05, 0.62, 0.05), 0, 0.31, 0), 0x9b7b4f), G.paint(G.xf(G.box(0.056, 0.13, 0.056), 0, 0.565, 0), 0xff4f1a)]);
      const c = Math.cos(j.ry), s = Math.sin(j.ry), ox = j.hx + 0.35, oz = j.hz + 0.35;
      const at = [[-ox, -oz], [ox, -oz], [ox, oz], [-ox, oz]];
      if (j.shape === 'trench') at.push([-ox, 0], [ox, 0]);
      at.forEach(([a, b], i) => {
        const m = new THREE.Mesh(i ? peg.clone() : peg, Jobs.pegMat);
        m.position.set(j.x + a * c + b * s, 0, j.z - a * s + b * c);
        m.rotation.set(0.05 * Math.sin(i * 2.3), i * 1.7, 0.05 * Math.cos(i * 1.9));
        m.castShadow = true;
        this.pegs.add(m);
      });
      g.scene.add(this.pegs);
    }
    // driven in where the ground is now (a peg dug round sinks with it)
    for (const m of this.pegs.children) m.position.y = g.terrain.heightAt(m.position.x, m.position.z) - 0.18;
  }

  dispose() { this._marks(null); }

  serialize() {
    return { bank: this.bank, done: this.done, job: this.job ? { ...this.job } : this.follow ? { ...this.follow } : null };
  }
}

function fmt(v, unit) {
  if (unit === ' t' || unit === ' m³') return v < 10 ? v.toFixed(1) : Math.floor(v).toString();
  return Math.floor(v).toString();
}
