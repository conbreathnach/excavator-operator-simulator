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
import { routeDist } from '../world/maps.js';

const euro = (n) => '€' + Math.round(n).toLocaleString('en-IE');
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const step = (lo, hi, by) => lo + by * Math.floor(Math.random() * (Math.floor((hi - lo) / by) + 1));

// what the machine in the seat can do
const isEx = (g) => !g.ex.isVehicle;
const digs = (g) => isEx(g) || ['loader', 'tele', 'dozer', 'grader'].includes(g.ex.kind);
const loads = (g) => isEx(g) || g.ex.kind === 'loader' || g.ex.kind === 'tele';
// a tool that moves soil: any bucket (digging, trenching, grading, rock, riddle, high-capacity), a blade
const bucketish = (g) => ['bucket', 'blade', 'moldboard'].includes(g.ex.rig.tool.kind);
// what the tool fitted can pick up and carry: forks take palleted loads, a hook anything with a sling
// point, a grapple logs, pipes and timber, a magnet steel, a vacuum lifter flat-topped things
const CARRY = {
  forks: ['pallet', 'bricks', 'blocks', 'bags', 'ibc'],
  hook: ['pallet', 'bricks', 'blocks', 'bags', 'bulkbag', 'ibc', 'cpipe', 'ppipe', 'spipe', 'beam', 'plate', 'ring', 'lego', 'jersey', 'barrier', 'drum', 'log', 'sleeper'],
  grapple: ['log', 'cpipe', 'ppipe', 'spipe', 'beam', 'sleeper', 'boulder', 'tyre', 'bale', 'ring', 'drum', 'lego', 'jersey'],
  magnet: ['spipe', 'beam', 'plate', 'drum'],
  vacuum: ['plate', 'cpipe', 'ppipe', 'spipe', 'lego', 'jersey', 'barrier', 'blocks'],
};
const carryTypes = (g) => {
  const tl = g.ex.rig.tool;
  if (!tl) return null;
  if (tl.kind === 'magnet') return tl.variant === 'vacuum' ? CARRY.vacuum : CARRY.magnet;
  if (tl.kind === 'grapple') return tl.variant === 'crusher' ? null : CARRY.grapple;
  return CARRY[tl.kind] || null;
};
// what the machine will lift (kg), roughly: the rated fork load, the crane's chart, or a share of an
// excavator's own weight
const liftCap = (g) => {
  const I = g.ex.spec.impl || {};
  if (!isEx(g)) return I.forkCap || I.capMax || 3000;
  return g.ex.spec.mass * 1000 * (g.ex.rig.tool.kind === 'hook' ? 0.15 : 0.1);
};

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
  // carry the site's loads to a bay sprayed out on the ground: forklifts, cranes, a digger on forks
  move: { can: (g) => !g.demo && !!g.physics && !!carryTypes(g), rate: 0, unit: '' },
  // the roller: two passes with the vibration on over every part of a pad sprayed out on the ground
  roll: { can: (g) => !g.demo && g.ex.kind === 'roller', rate: 0, unit: '' },
};
const ON_GRADE = 0.85; // share of the floor within tolerance that signs the job off
const ON_ROLL = 0.9; // share of a pad rolled twice with the vibration on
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
    if (j.k === 'roll') {
      const ex = this.g.ex, m = Math.hypot(j.x - ex.p.x, j.z - ex.p.z);
      const vib = ex.vibeOn ? null : '〰 vibration off: A to start it';
      return { title: j.title, got: Math.round(j.got * 100) + ' % rolled twice', f: Math.min(1, j.got / ON_ROLL), pay: euro(j.pay), bank: euro(this.bank), grade: m > Math.max(j.hx, j.hz) + 8 ? `📍 pad ${Math.round(m)} m away` : vib, gradeK: '' };
    }
    if (j.k === 'move') {
      const ex = this.g.ex, m = Math.hypot(j.x - ex.p.x, j.z - ex.p.z);
      return { title: j.title, got: `${j.got} / ${j.n} in the bay`, f: Math.min(1, j.got / j.n), pay: euro(j.pay), bank: euro(this.bank), grade: m > 22 ? `📍 bay ${Math.round(m)} m away` : null, gradeK: '' };
    }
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
    if (this.job && this.job.k === 'roll') this._rolled(this.job, dt);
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
    if (j.k === 'move') {
      j.got = this._inBay(j);
      if (j.got >= j.n) this._complete();
      return;
    }
    if (j.k === 'roll') {
      if (j.got >= ON_ROLL) this._complete();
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
    if (k === 'grade' || k === 'move' || k === 'roll') {
      job = k === 'grade' ? this._pegOut() : k === 'move' ? this._bay() : this._rollPad();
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

  // a delivery: two to four of the site's loads the tool can take, and a bay for them sprayed out on
  // open, even ground a good few metres from the machine and from where they lie now
  _bay() {
    const g = this.g, ex = g.ex, ph = g.physics, ok = carryTypes(g);
    if (!ph || !ok) return null;
    const cap = liftCap(g), I = ex.spec.impl || {}, P = ex.p;
    const tower = ex.kind === 'tower', crane = tower || ex.kind === 'crane';
    // a crane works from where it stands: loads and bay within its radius
    const reach = tower ? (I.jib || 40) * 0.92 : crane ? ((I.base || 10) + (I.ext || 20)) * 0.72 : 70;
    const at = (pr) => pr.body.translation();
    const cands = ph.props.filter((pr) => { const b = at(pr); return !pr.held && !pr.sunk && ok.includes(pr.def.type) && (pr.mass || 0) <= cap && Math.hypot(b.x - P.x, b.z - P.z) < reach; });
    if (cands.length < 2) return null;
    const hx = 2.2, hz = Math.min(4, Math.max(2.2, Math.max(...cands.map((p) => p.radius)) * 0.75));
    for (let i = 0; i < 30; i++) {
      const a = Math.random() * Math.PI * 2, d = crane ? 9 + Math.random() * Math.min(14, reach * 0.45) : 12 + Math.random() * 12;
      const x = P.x + Math.sin(a) * d, z = P.z + Math.cos(a) * d, ry = Math.random() * Math.PI;
      if (ph.props.some((pr) => { const b = at(pr); return Math.hypot(b.x - x, b.z - z) < Math.hypot(hx, hz) + pr.radius + 1; })) continue;
      const fit = this._fits(x, z, ry, hx, hz, 0, 0.9, true);
      if (!fit) continue;
      const far = cands.filter((pr) => { const b = at(pr); return Math.hypot(b.x - x, b.z - z) > 8; });
      if (far.length < 2) continue;
      const n = Math.min(far.length, 2 + Math.floor(Math.random() * 3));
      const avg = far.reduce((sum, pr) => { const b = at(pr); return sum + Math.hypot(b.x - x, b.z - z); }, 0) / far.length;
      const forks = ex.rig.tool.kind === 'forks';
      return {
        k: 'move', x, z, ry, hx, hz, lvl: fit.top - 1, n, got: 0, unit: '', types: ok.slice(), forks,
        title: `Move ${n} ${forks ? 'pallets' : 'loads'} to the marked bay`, pay: Math.round((n * (90 + 4 * Math.min(avg, 50))) / 10) * 10,
      };
    }
    return null;
  }

  // a pad for the roller: open, even ground ahead, a drum width or three across and a good length
  _rollPad() {
    const g = this.g, ex = g.ex;
    const f = _v.set(0, 0, -1).applyQuaternion(ex.R), yaw0 = Math.atan2(f.x, f.z);
    for (const da of [0, 0.4, -0.4, 0.8, -0.8, 1.57, -1.57, Math.PI]) {
      const hx = 2.6 + Math.floor(Math.random() * 3) * 0.9, hz = 6 + Math.floor(Math.random() * 4);
      const ry = yaw0 + da, d = hz + 6, x = ex.p.x + Math.sin(ry) * d, z = ex.p.z + Math.cos(ry) * d;
      const fit = this._fits(x, z, ry, hx, hz, 0, 0.8, true);
      if (!fit) continue;
      const W = Math.round(hx * 2 * 10) / 10, L = Math.round(hz * 2);
      return { k: 'roll', x, z, ry, hx, hz, lvl: fit.top - 1, n: 1, got: 0, unit: '', title: `Roll the marked pad, ${W} × ${L} m`, pay: Math.round((hx * hz * 4 * 3.2 + 150) / 10) * 10 };
    }
    return null;
  }

  // the drum over the pad: a cell counts a pass each time the drum comes back onto it, vibrating
  _rolled(j, dt) {
    const g = this.g, ex = g.ex, cs = 0.5;
    const nx = Math.ceil((2 * j.hx) / cs), nz = Math.ceil((2 * j.hz) / cs);
    // (a pad half rolled when the site was saved carries on from its share; the cells start afresh)
    if (!this._roll || this._roll.j !== j) this._roll = { j, pass: new Uint8Array(nx * nz), last: new Float32Array(nx * nz).fill(-10), t: 0, base: j.got || 0 };
    const R = this._roll;
    R.t += dt;
    if (!ex.vibeOn || !ex.contacts || ex.speed < 0.15) return;
    const c = Math.cos(j.ry), s = Math.sin(j.ry);
    const rt = _v.set(1, 0, 0).applyQuaternion(ex.R);
    let changed = false;
    for (const ct of ex.contacts) {
      if (!ct.drum || !ct.on) continue;
      for (let a = -0.5; a <= 0.5 + 1e-6; a += 0.125) {
        const px = ct.wx + rt.x * a * ct.W, pz = ct.wz + rt.z * a * ct.W;
        const dx = px - j.x, dz = pz - j.z, lx = dx * c - dz * s, lz = dx * s + dz * c;
        const i = Math.floor((lx + j.hx) / cs), k = Math.floor((lz + j.hz) / cs);
        if (i < 0 || k < 0 || i >= nx || k >= nz) continue;
        const o = k * nx + i;
        if (R.t - R.last[o] > 1.2 && R.pass[o] < 9) { R.pass[o]++; changed = true; }
        R.last[o] = R.t;
      }
    }
    if (changed) { let n2 = 0; for (let o = 0; o < R.pass.length; o++) if (R.pass[o] >= 2) n2++; j.got = R.base + (1 - R.base) * (n2 / R.pass.length); }
  }

  // loads set down in the bay: let go of, at rest, on the ground (or on another load), and for forks
  // with the forks drawn out from under them
  _inBay(j) {
    const g = this.g, ph = g.physics, t = g.terrain, c = Math.cos(j.ry), s = Math.sin(j.ry);
    if (!ph) return 0;
    const tip = j.forks ? g.ex.rig.toolTipWorld(_v) : null;
    let n = 0;
    for (const pr of ph.props) {
      if (pr.held || pr.sunk || !j.types.includes(pr.def.type)) continue;
      const b = pr.body.translation(), dx = b.x - j.x, dz = b.z - j.z;
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      if (Math.abs(lx) > j.hx + 0.3 || Math.abs(lz) > j.hz + 0.3) continue;
      const v = pr.body.linvel();
      if (v.x * v.x + v.y * v.y + v.z * v.z > 0.05) continue;
      if (b.y - t.heightAt(b.x, b.z) > 2.2) continue;
      if (tip && Math.hypot(tip.x - b.x, tip.z - b.z) < pr.radius * 0.6 + 0.4 && Math.abs(tip.y - b.y) < 1.2) continue;
      n++;
    }
    return n;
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
    // rock under the floor: not for a bucket (a delivery bay or a pad to roll only sits on top)
    if (depth > 0) for (let a = -hx; a <= hx + 1e-6; a += Math.max(0.3, hx / 3)) for (let b = -hz; b <= hz + 1e-6; b += Math.max(0.3, hz / 6)) {
      const k = Math.round(t.gz(z - a * s + b * c)) * W + Math.round(t.gx(x + a * c + b * s));
      if (t.rock[k] > lvl - 0.2) return null;
    }
    // anything standing there (buildings, cabins, trees, stacked props)
    if (g.decor) {
      const R = Math.hypot(hx, hz) + 1;
      for (const b of g.decor.solids) if (Math.hypot(b.x - x, b.z - z) < R + b.R) return null;
    }
    // nothing loose lying on it either (a pallet in the middle of a pad, a pipe across a trench)
    if (g.physics) for (const pr of g.physics.props) {
      if (pr.sunk) continue;
      const b = pr.body.translation(), dx = b.x - x, dz = b.z - z, m = (pr.radius || 0.5) + 0.3;
      if (Math.abs(dx * c - dz * s) < hx + m && Math.abs(dx * s + dz * c) < hz + m) return null;
    }
    // or built or parked on it, a metre round: cabins, fuel tanks, tool racks, fences, trunks
    const S = g.statics;
    if (S) {
      const ex2 = hx + 1, ez2 = hz + 1, nx = Math.ceil(ex2 / 0.8), nz = Math.ceil(ez2 / 0.8);
      for (let a = -nx; a <= nx; a++) for (let b = -nz; b <= nz; b++) {
        const la = (a / nx) * ex2, lb = (b / nz) * ez2, px = x + la * c + lb * s, pz = z - la * s + lb * c;
        if (S.inside(px, t.heightAt(px, pz) + 0.8, pz, 0.3, false)) return null;
      }
    }
    // and off the haul road the lorries use (and the town's main road)
    const info = g.info || {};
    for (const [route, hw] of [[info.truckEntry, { quarry: 4.2, mine: 6.3 }[g.mapDef && g.mapDef.id] ?? 2.8], [info.road, (info.roadW || 0) / 2]]) {
      if (!route || route.length < 2) continue;
      const rw = hw + 1;
      if (routeDist(x, z, route) > rw + Math.hypot(hx, hz) + 0.6) continue;
      for (let a = -2; a <= 2; a++) for (let b = -4; b <= 4; b++) {
        const la = (a / 2) * (hx + 0.6), lb = (b / 4) * (hz + 0.6);
        if (routeDist(x + la * c + lb * s, z - la * s + lb * c, route) < rw) return null;
      }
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
    const on = !!(j && (j.k === 'grade' || j.k === 'move' || j.k === 'roll'));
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
