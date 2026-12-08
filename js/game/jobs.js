// Site jobs: something to aim for, never something you have to do. The foreman offers one job at a
// time, one the machine in the seat can do on this site: dig out, tip spoil, load the tippers, fell
// trees, knock a building down, sort the waste. The HUD shows how far along it is and it pays into
// the site account when it's done. Settings → Gameplay switches them off for those who'd rather
// just dig.

const euro = (n) => '€' + Math.round(n).toLocaleString('en-IE');
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const step = (lo, hi, by) => lo + by * Math.floor(Math.random() * (Math.floor((hi - lo) / by) + 1));

// what the machine in the seat can do
const isEx = (g) => !g.ex.isVehicle;
const digs = (g) => isEx(g) || ['loader', 'tele', 'dozer', 'grader'].includes(g.ex.kind);
const loads = (g) => isEx(g) || g.ex.kind === 'loader' || g.ex.kind === 'tele';
const bucketish = (g) => isEx(g) ? !['breaker', 'grapple', 'magnet', 'auger', 'compactor', 'mulcher', 'drum', 'hook'].includes(g.ex.rig.tool.kind) : true;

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
};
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
    const got = j.k === 'demo' ? Math.round(j.got * 100) + ' %' : `${fmt(j.got, j.unit)} / ${j.n}${j.unit}`;
    return { title: j.title, got, f: Math.min(1, j.k === 'demo' ? j.got : j.got / j.n), pay: euro(j.pay), bank: euro(this.bank) };
  }

  update(dt) {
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
    if (!ks.length) { this.wait = 10; return; }
    // knocking a building down is the job on a demolition site, sorting its waste the other one
    const k = ks.includes('demo') && Math.random() < 0.6 ? 'demo' : pick(ks.filter((x) => x !== this._prev) .length ? ks.filter((x) => x !== this._prev) : ks);
    const K = KINDS[k];
    let job;
    if (k === 'demo') {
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
    if (g.hud) g.hud.toast(`✅ Job done: ${j.title} · +${euro(j.pay)} · account ${euro(this.bank)}`, 4500);
    this.audio.events.push('jobdone');
  }

  serialize() {
    return { bank: this.bank, done: this.done, job: this.job ? { ...this.job } : null };
  }
}

function fmt(v, unit) {
  if (unit === ' t' || unit === ' m³') return v < 10 ? v.toFixed(1) : Math.floor(v).toString();
  return Math.floor(v).toString();
}
