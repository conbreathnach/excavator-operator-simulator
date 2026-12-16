// Tool <-> world interaction.
//  * Cutters: the bucket teeth / blade edge / ripper tip sweep through the heightfield and
//    cut every column they pass under. The cut material goes into the bucket (collect),
//    is pushed ahead (push) or is loosened in place (loosen). Cutting resistance comes
//    from the engaged section ahead of the edge and the soil hardness.
//  * Displacers: sample points on the bucket shell / blade face push loose material aside.
//  * Payload: what is in the bucket is grains (bucketGrains.js) that pile up on its shell
//    under gravity and friction; the uncut ground across the mouth holds them in. Those that get
//    out run over the lip as a falling curtain of soil (gfx/soilstream.js), rubble as lumps.
//  * Auxiliary hydraulics: thumb, grapple, hammer, auger, compaction plate, magnet, shake.
import * as THREE from 'three';
import { markShared } from '../gfx/dispose.js';
import { LOOSE_SOIL, LOOSE_SUB, LOOSE_RUBBLE, LOOSE_GRAVEL, DENSITY } from '../world/terrain.js';
import { clamp, damp, smoothstep } from '../core/util.js';
import { offsetPath } from './attachments.js';
import { soilMaterial } from '../gfx/textures.js';
import { clodGeometry } from '../gfx/particles.js';
import { BucketGrains, GrainSurface } from './bucketGrains.js';
import { createLoadMaterial } from '../world/terrainMesh.js';
import { Sling, slingPoints, slingLegs } from './sling.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const HEAP_K = 0.16; // heap over a level mouth, as a share of mouth width squared (a 1:2 heap is 0.125)
const K_CUT = 105000; // Pa: cutting resistance of an engaged section at hardness 1
export const TRACK_SINK = 0.015; // m: how far the tracks settle into firm ground (Excavator kn1)
// ground wear (0..255 in terrain.dist) each contact adds as it rolls over a spot: a track has a
// roller every half metre, a wheeled machine one contact per tyre
export const WEAR = { track: 6, tyre: 16 };
const _a = V(), _b = V(), _c = V(), _d = V(), _q = new THREE.Quaternion(), _qi = new THREE.Quaternion();
const _e = V(), _f = V(), _g = V();
const _s1 = V(), _s2 = V(), _s3 = V(); // effects only: _scoopFx runs in the middle of _cut
// _spill's own copies of where and how fast the soil leaves (the caller passes shared temporaries)
const _spAt = V(), _spVel = V(), _spT = V(), _rv = V();
const SAWDUST = { color: [0.74, 0.6, 0.42], size: 0.017 };
const _qh = new THREE.Quaternion();
const _pg0 = V(), _pg1 = V(), _pg2 = V(); // _payload: how the bucket moves
// what the concrete crusher reduces to rubble when it grips it
const CRUSHABLE = new Set(['lego', 'cpipe', 'ring', 'jersey', 'blocks', 'bricks']);

// ------------------------------------------------------------------ 2D helpers
function resample(path, step) {
  const out = [path[0]];
  let acc = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    let L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let t0 = 0;
    while (acc + L - t0 * 0 >= step && L > 1e-9) {
      const need = step - acc;
      if (need > L) break;
      t0 += need / Math.hypot(b[0] - a[0], b[1] - a[1]);
      out.push([a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0]);
      L -= need;
      acc = 0;
    }
    acc += L;
  }
  out.push(path[path.length - 1]);
  return out;
}

let fillMat = null;
function getFillMaterial() {
  if (!fillMat) fillMat = markShared(soilMaterial(128, 66, true));
  return fillMat;
}


// ------------------------------------------------------------------ soil rolling in over the teeth
// Lumps carried over the cutting edge as the bucket fills. They ride in the bucket's own frame,
// tumble in across the cut and sink into the load: only for show, the volume is already counted.
let clodMat = null;
class InflowClods {
  constructor(parent) {
    if (!clodMat) clodMat = markShared(soilMaterial(64, 67, false));
    this.max = 56;
    const m = new THREE.InstancedMesh(clodGeometry(), clodMat, this.max);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.max * 3), 3);
    m.count = 0;
    m.frustumCulled = false;
    m.castShadow = true;
    parent.add(m);
    this.mesh = m;
    this.list = [];
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._eu = new THREE.Euler();
    this._p = V();
    this._s = V();
  }
  // from, to: local points; up: local direction the lumps arc towards on the way in
  spawn(from, to, up, size, col, life) {
    if (this.list.length >= this.max) this.list.shift();
    this.list.push({ f: from.clone(), t: to.clone(), up: up.clone(), s: size, c: col, life, age: 0, rx: Math.random() * 6, ry: Math.random() * 6, w: 4 + Math.random() * 6 });
  }
  update(dt) {
    const L = this.list;
    for (let i = L.length - 1; i >= 0; i--) if ((L[i].age += dt) >= L[i].life) L.splice(i, 1);
    const m = this._m, q = this._q, e = this._eu, p = this._p, sc = this._s, ic = this.mesh.instanceColor;
    for (let i = 0; i < L.length; i++) {
      const o = L[i], k = o.age / o.life;
      const ease = 1 - (1 - k) * (1 - k);
      p.lerpVectors(o.f, o.t, ease).addScaledVector(o.up, Math.sin(k * Math.PI) * o.s * 1.6);
      e.set(o.rx + o.age * o.w, o.ry + o.age * o.w * 0.6, 0);
      q.setFromEuler(e);
      const r = o.s * (1 - k * k * 0.8);
      sc.set(r, r * 0.85, r);
      m.compose(p, q, sc);
      this.mesh.setMatrixAt(i, m);
      ic.setXYZ(i, o.c[0], o.c[1], o.c[2]);
    }
    this.mesh.count = L.length;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (L.length) ic.needsUpdate = true;
  }
  clear() { this.list.length = 0; this.mesh.count = 0; }
  dispose() { this.mesh.parent && this.mesh.parent.remove(this.mesh); this.mesh.dispose(); }
}

// ------------------------------------------------------------------ cutting edge
export class Cutter {
  constructor(obj, pts, dirLocal, opts) {
    this.obj = obj;
    this.pts = pts;
    this.dirLocal = dirLocal.clone().normalize();
    this.mode = opts.mode;
    this.chain = opts.chain;
    this.width = opts.width;
    this.hardMul = opts.hardMul ?? 1;
    this.E0 = pts.map(() => V());
    this.E1 = pts.map(() => V());
    this.B0 = V(); // centre in the machine frame (previous frame)
    this.fdir = V(); // smoothed direction of the resistance
    this.valid = false;
    this.force = V(); // world, resistance applied next frame
    this.at = V();
    this.dirW = V();
    this.motion = V();
    this.engaged = 0;
    this.cutting = false;
  }
}

class Displacer {
  constructor(obj, pts, area, chain) {
    this.obj = obj;
    this.pts = pts;
    this.area = area;
    this.chain = chain;
    this.cur = pts.map(() => V());
    this.prev = pts.map(() => V());
    this.valid = false;
    this.force = V();
    this.at = V();
    this.n = 0;
  }
}

// ------------------------------------------------------------------ main class
export class ToolWork {
  constructor(ex, env) {
    this.ex = ex;
    this.env = env;
    this.t = env.terrain;
    this.load = [0, 0, 0, 0]; // loose m^3 by type in the bucket
    this.flight = 0; // auger flights load
    this.hangSwing = V();
    this._hangVel = V();
    this._hangP = [V(), V()];
    this._hangInit = 0;
    this.fx = { cut: 0, scrape: 0, spill: 0, blows: 0, rock: 0, auger: 0, vibe: 0, scoop: 0, dozer: 0, magnet: 0, hit: 0, thud: 0, saw: 0, sawCut: 0 };
    // grapple saw: phase 0 stowed .. 1 through the cut; state idle / cut / back
    this.saw = { phase: 0, state: 'idle', t: 0, T: 1, hold: 0, latch: false, target: null, cuts: 0, msg: '', msgT: 0 };
    this.shake = 0; this.shakeOffset = 0; this._shakePh = 0;
    this.hammerPh = 0;
    this.augerSpin = 0;
    this.vibeOn = false;
    this.magnetOn = false;
    this.gripStop = null;
    this.capacity = 0;
    this.capHeap = 0;
    this.fill = 0;
    this.reach = 5;
    this.cutForce = 0;
    this.edit = { i0: 1e9, j0: 1e9, i1: -1, j1: -1 };
    this.out = { soil: 0, sub: 0, loose: 0, rubble: 0, gravel: 0, bank: 0, hitRock: false, hitCrust: false };
    this.bladeCutter = null;
    this.bladeSink = 0;
    this.bladeSweep = false;
    this.onToolChanged();
  }

  // ---------------------------------------------------------------- setup per tool
  onToolChanged() {
    const ex = this.ex, rig = ex.rig, tool = rig.tool, s = ex.spec.s;
    if (this.grainSurf) { this.grainSurf.dispose(); this.grainSurf = null; this.grains = null; }
    if (this.inflow) { this.inflow.dispose(); this.inflow = null; }
    this._inflowAcc = 0;
    this._dribble = 0;
    this.cutters = [];
    this.displacers = [];
    const tchain = rig.loadout.tilt ? ['swing', 'boom', 'stick', 'bucket', 'tilt'] : ['swing', 'boom', 'stick', 'bucket'];
    this.tchain = tchain;
    const m = tool.meta || {};
    this.capacity = 0;
    this.capHeap = 0;
    if (tool.kind === 'bucket') {
      const tip = m.tip, lip = m.lip;
      let du = tip[0] - lip[0], dv = tip[1] - lip[1];
      if (Math.hypot(du, dv) < 1e-4) { const p = m.path, a = p[p.length - 2], b = p[p.length - 1]; du = b[0] - a[0]; dv = b[1] - a[1]; }
      const dirLocal = V(0, dv, -du);
      this.cutters.push(new Cutter(tool.group, m.cutPts.map((p) => p.clone()), dirLocal, { mode: 'collect', chain: tchain, width: tool.width, hardMul: m.heavy ? 0.85 : m.smooth ? 1.1 : 1 }));
      // shell samples (slightly outside the outer surface), across the width
      const outer = offsetPath(m.path, -(m.shellT || 0.02) - 0.012);
      const rs = resample(outer, 0.13 * Math.max(0.7, s));
      const nx = Math.max(2, Math.ceil(tool.width / 0.17)) + 1;
      const pts = [];
      for (const p of rs) for (let i = 0; i < nx; i++) pts.push(V(-tool.width / 2 + 0.02 + (i / (nx - 1)) * (tool.width - 0.04), p[1], -p[0]));
      this.displacers.push(new Displacer(tool.group, pts, (0.13 * 0.17), tchain));
      this.capacity = m.capacity;
      this.innerW = m.innerW;
      this.interior = m.interior;
      this.mouth = m.mouth;
      // interior centroid and mouth width
      let cu = 0, cv = 0;
      for (const p of m.interior) { cu += p[0]; cv += p[1]; }
      this.centroid = [cu / m.interior.length, cv / m.interior.length];
      this.mouthW = Math.hypot(m.mouth[1][0] - m.mouth[0][0], m.mouth[1][1] - m.mouth[0][1]);
      // rated (heaped) capacity: struck full plus the heap a level mouth carries
      this.capHeap = this.capacity + HEAP_K * this.mouthW * this.mouthW * this.innerW;
      this._makeGrains();
      this.inflow = new InflowClods(tool.group);
    } else if (tool.kind === 'ripper') {
      // a root rake's tines loosen the whole width they are dragged through
      const rake = tool.variant === 'rake';
      this.cutters.push(new Cutter(tool.group, m.cutPts.map((p) => p.clone()), V(0, -0.9, -0.45), { mode: 'loosen', chain: tchain, width: rake ? tool.width : 0.12 * s + 0.05, hardMul: rake ? 0.6 : 0.35 }));
    } else if (tool.kind === 'forks' && m.tines && m.tines.length) {
      // tine tips push loose material
      const pts = [];
      for (const tn of m.tines) for (const f of [0, 0.5, 1]) pts.push(V(tn.x, tn.v0 + (tn.v1 - tn.v0) * f * 0.6, -(tn.top + m.tineT)));
      this.displacers.push(new Displacer(tool.group, pts, 0.03, tchain));
    } else if (tool.kind === 'compactor' && tool.variant === 'wheel') {
      // feet round the rims of the compaction wheel
      const pts = [], rw = m.wheelR;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        for (const f of [-0.33, 0, 0.33]) pts.push(V(f * m.plateW, Math.sin(a) * rw, -m.axleU - Math.cos(a) * rw));
      }
      this.displacers.push(new Displacer(tool.group, pts, (m.plateW / 3) * ((Math.PI * 2 * rw) / 12), tchain));
    } else if (tool.kind === 'compactor') {
      const pts = [];
      for (const a of [-0.45, -0.15, 0.15, 0.45]) for (const c of [-0.45, -0.15, 0.15, 0.45]) pts.push(V(a * m.plateW, c * m.plateL, -(m.plateU - (m.plateU - tool.R) - (tool.R - m.plateU)) - 0.02));
      // plate face is at -H in the vib frame; use the tool group: plate bottom at -R
      for (const p of pts) p.z = -tool.R + 0.01;
      this.displacers.push(new Displacer(tool.group, pts, (m.plateW * m.plateL) / 16, tchain));
    }
    // dozer blade
    const B = ex.rig.model.blade;
    if (B && !this.bladeCutter) {
      const edge = [], face = [];
      const n = Math.max(3, Math.ceil(B.width / 0.18)) + 1;
      for (let i = 0; i < n; i++) {
        const x = -B.width / 2 + 0.03 + (i / (n - 1)) * (B.width - 0.06);
        // right over the blade's contact probes (Excavator), as high above their bottom as the
        // contact solver lets them settle in (4 mm): driven forward below grade the blade slides
        // on the floor it has just cut instead of riding up out of the cut, and resting on the
        // ground it doesn't shave it. Both sit as far above the blade's bottom as the tracks sink
        // in, so that a blade set level with the tracks skims the ground instead of digging the
        // machine slowly down into it
        edge.push(V(x, -B.yPivot + TRACK_SINK + 0.004, -(B.reach + 0.05 * s)));
        for (const f of [0.25, 0.55, 0.85]) face.push(V(x, -B.yPivot + B.height * f, -(B.reach - 0.04 * s - Math.sin(f * 2) * B.height * 0.12)));
      }
      this.bladeCutter = new Cutter(B.pivot, edge, V(0, -0.15, -1), { mode: 'push', chain: ['blade'], width: B.width, hardMul: 1.2 });
      this.bladeDisp = new Displacer(B.pivot, face, 0.18 * B.height * 0.3, ['blade']);
    }
    if (this.bladeCutter) { this.cutters.push(this.bladeCutter); this.displacers.push(this.bladeDisp); this.bladeCutter.valid = false; this.bladeDisp.valid = false; }
    this.flight = 0;
    this.load = [0, 0, 0, 0];
    Object.assign(this.saw, { phase: 0, state: 'idle', t: 0, hold: 0, target: null, msgT: 0 });
    this.fx.saw = this.fx.sawCut = 0;
    this.fx.auger = this.fx.vibe = 0;
    this.rotorOn = false;
    this.rotorSpin = 0;
    this._crushT = 0;
    this._crushed = false;
    this.hookHold = null;
    this._wheelPrev = null;
    this._wheelMove = 0;
    this.toolMsg = '';
    this.toolMsgT = 0;
    this._hangInit = 0;
    this.hangSwing.set(0, 0, 0);
    this._hangVel.set(0, 0, 0);
  }

  // the machine was set down somewhere else (spawn, recovery, loading a save): the edges and
  // shell samples start afresh instead of 'cutting' all the way from where they were
  resetMotion() {
    this.bladeSink = 0;
    this.bladeSweep = false;
    for (const c of this.cutters) { c.valid = false; c.force.set(0, 0, 0); c.fdir.set(0, 0, 0); c.engaged = 0; c.cutting = false; }
    for (const d of this.displacers) { d.valid = false; d.force.set(0, 0, 0); d.n = 0; }
    this.cutForce = 0;
  }

  dropLoad() {
    // empty the bucket onto the ground below it (used when swapping tools)
    const v = this.loadVolume();
    if (v > 0.001 && this.ex.rig.tool.kind === 'bucket') {
      const p = this.ex.rig.tool.group.getWorldPosition(_a);
      const type = this.mainType();
      if (this.t.inside(p.x, p.z, 2)) this.t.deposit(p.x, p.z, v, type, 0.6);
    }
    this.load = [0, 0, 0, 0];
  }

  loadVolume() { return this.load[0] + this.load[1] + this.load[2] + this.load[3]; }
  loadMass() {
    let m = 0;
    for (let i = 0; i < 4; i++) m += this.load[i] * DENSITY[i];
    // rain-soaked soil and clay carry their water: up to about a tenth heavier
    m += (this.load[0] + this.load[1]) * 1500 * 0.1 * (this.env.wet || 0);
    return m + this.flight * 1600;
  }
  mainType() {
    let best = 0;
    for (let i = 1; i < 4; i++) if (this.load[i] > this.load[best]) best = i;
    return best;
  }
  toolMass() {
    const rig = this.ex.rig;
    let m = rig.tool.mass ?? 500;
    if (rig.coupler) m += rig.coupler.mass || 0;
    if (rig.tilt) m += rig.tilt.mass || 0;
    if (rig.thumb) m += (rig.tool.mass || 500) * 0.25;
    return m;
  }
  // position of the tool + payload centre of mass in the current matrix frame
  toolCOM(out) {
    const tool = this.ex.rig.tool;
    if (tool.kind === 'bucket' && this.centroid) out.set(0, this.centroid[1], -this.centroid[0]);
    else out.set(0, 0, -(tool.R || 1) * 0.45);
    return tool.group.localToWorld(out);
  }
  toolReach() { return this.reach; }

  auxFlow() {
    const tool0 = this.ex.rig.tool, k = tool0.kind;
    if (k === 'breaker') return this.hammering ? 0.85 : 0;
    if (k === 'auger') return Math.min(1, Math.abs(this.augerSpin) / 6) * 0.7;
    if (k === 'compactor') return this.vibeOn ? 0.5 : 0;
    if (k === 'mulcher') return this.rotorSpin > 1 ? 0.7 + (this._chewing ? 0.25 : 0) : 0;
    if (k === 'drum') return this.rotorSpin > 0.5 ? 0.75 + (this._milling ? 0.2 : 0) : 0;
    if (k === 'magnet' && tool0.variant === 'vacuum') return this.magnetOn ? 0.25 : 0;
    if (this.saw.state === 'cut') return 0.8;
    return this._auxMoving ? 0.35 : 0;
  }

  bump(v) { this.fx.hit = Math.max(this.fx.hit, v); }
  // the tool or the arm landing on the ground (a dull thump through the machine)
  thud(v) { this.fx.thud = Math.max(this.fx.thud, v); }

  // what each kind of probe collides with
  probeSurface(pr, x, z) {
    const t = this.t;
    const h = t.heightAt(x, z);
    if (pr.kind === 'edge') {
      const lo = t.sample(t.loose, x, z);
      if (t.sample(t.crust, x, z) > 0.005) return h - lo;
      return Math.min(h, t.sample(t.rock, x, z));
    }
    if (pr.kind === 'blade') {
      // the lowest of the grid corners around it: right at the edge the interpolated surface
      // still leans on the uncut ground just ahead
      const N = t.N, W = N + 1, i = Math.floor(t.gx(x)), j = Math.floor(t.gz(z));
      let firm = h - t.sample(t.loose, x, z);
      if (i >= 0 && j >= 0 && i < N && j < N) {
        const k = j * W + i, H = t.h, L = t.loose;
        firm = Math.min(firm, H[k] - L[k], H[k + 1] - L[k + 1], H[k + W] - L[k + W], H[k + W + 1] - L[k + W + 1]);
      }
      return firm;
    }
    if (pr.kind === 'tool' || pr.kind === 'thumb') {
      if (pr.drill && (this.augerSpin !== 0 || this.rotorSpin > 2)) return h - t.sample(t.loose, x, z) - 0.02;
      return h - t.sample(t.loose, x, z);
    }
    return h - 0.6 * t.sample(t.loose, x, z);
  }

  // tracks sink a little into loose material
  trackSurface(x, z) {
    const t = this.t;
    return t.heightAt(x, z) - Math.min(t.sample(t.loose, x, z) * 0.3, 0.1);
  }

  groundGrip(x, z) {
    const t = this.t;
    let g = 1;
    const h = t.heightAt(x, z);
    if (h < t.waterLevel + 0.1) g *= 0.62;
    const lo = t.sample(t.loose, x, z);
    if (lo > 0.04) g *= 0.86;
    if (this.env.snow) g *= 0.82;
    if (this.env.wet) g *= 1 - 0.3 * this.env.wet; // rain-soaked ground: the grousers slip
    return g;
  }

  // ---------------------------------------------------------------- auxiliary hydraulics
  updateAux(dt, c, fl) {
    const ex = this.ex, q = ex.q, qd = ex.qd, tool = ex.rig.tool, s = ex.spec.s;
    const a1 = c.aux1, a2 = c.aux2;
    this._auxMoving = false;
    this.hammering = false;
    // thumb: aux1 closes, aux2 opens (on machines with a thumb; otherwise aux on the tool)
    const thumbHere = !!ex.rig.thumb;
    const auxTool = tool.kind === 'grapple' || tool.kind === 'breaker' || tool.kind === 'auger' || tool.kind === 'compactor' || tool.kind === 'magnet' || tool.kind === 'mulcher' || tool.kind === 'drum' || tool.kind === 'hook';
    if (this.toolMsgT > 0) this.toolMsgT -= dt;
    if (thumbHere && !auxTool) {
      const cmd = (a1 - a2) * 0.9 * Math.min(1, fl * 1.2);
      qd.thumb += (cmd - qd.thumb) * Math.min(1, dt * 10);
      q.thumb = clamp(q.thumb + qd.thumb * dt, 0, 2.75);
      if (Math.abs(cmd) > 0.05) this._auxMoving = true;
    }
    // tiltrotator gripper (no thumb fitted): aux1 closes the jaws, aux2 opens them
    const jawsHere = !thumbHere && !auxTool && !!(ex.rig.tilt && ex.rig.tilt.jaws);
    if (jawsHere) {
      const cmd = (a2 - a1) * 1.1 * Math.min(1, fl * 1.2);
      q.tgrip = clamp(q.tgrip + cmd * dt, 0, 1);
      if (Math.abs(cmd) > 0.05) this._auxMoving = true;
    }
    // shake the bucket (aux on buckets): small fast curl oscillation to free sticky soil
    if (tool.kind === 'bucket' && !thumbHere && !jawsHere) this.shake = damp(this.shake, a1 > 0.3 ? 1 : 0, 14, dt);
    else if (tool.kind === 'bucket') this.shake = damp(this.shake, 0, 14, dt);
    else this.shake = 0;
    if (this.shake > 0.01) { this._shakePh += dt * 2 * Math.PI * 6.5; this.shakeOffset = Math.sin(this._shakePh) * 0.055 * this.shake; }
    else this.shakeOffset = 0;
    if (tool.kind === 'grapple') {
      const cmd = (a2 - a1) * 1.4 * Math.min(1, fl * 1.2), g0 = q.grip;
      q.grip = clamp(q.grip + cmd * dt, 0, 1);
      if (Math.abs(cmd) > 0.05) this._auxMoving = true;
      if (tool.variant === 'crusher') this._crush(dt, g0, cmd, fl);
      else { this._trunkStop(g0); this._demoGrip(dt, g0, cmd, fl); }
    }
    // a gripped load stops the jaws / thumb closing further (the cylinders stall against it)
    const gs = this.gripStop;
    if (gs) {
      if (gs.joint === 'grip' && tool.kind === 'grapple') { if (q.grip < gs.min) { q.grip = gs.min; this._auxMoving = false; } }
      else if (gs.joint === 'thumb' && thumbHere) { if (q.thumb > gs.max) { q.thumb = gs.max; qd.thumb = Math.min(qd.thumb, 0); this._auxMoving = false; } }
      else if (gs.joint === 'tgrip' && jawsHere) { if (q.tgrip < gs.min) { q.tgrip = gs.min; this._auxMoving = false; } }
      else this.gripStop = null;
    }
    if (tool.saw) this._sawUpdate(dt, a1, fl);
    if (tool.kind === 'breaker') {
      const on = a1 > 0.3 || a2 > 0.3;
      const tipPr = this._tipProbe;
      const loaded = tipPr && tipPr.on && tipPr.hit > ex.mass * 9.81 * 0.025;
      if (on) {
        this.hammering = true;
        // anti blank-firing: only strikes properly with down pressure
        const f = (loaded ? 10.5 : 3) / Math.max(0.8, Math.pow(s, 0.6));
        const prev = this.hammerPh;
        this.hammerPh += dt * f * Math.min(1, fl * 1.25);
        q.hammer = 0.5 - 0.5 * Math.cos((this.hammerPh % 1) * Math.PI * 2);
        if (Math.floor(this.hammerPh) !== Math.floor(prev)) this._blow(loaded);
      } else {
        q.hammer = damp(q.hammer, 0, 10, dt);
      }
    }
    if (tool.kind === 'auger') {
      const target = (a1 - a2) * 7.5 * Math.min(1, fl * 1.2);
      this.augerSpin = damp(this.augerSpin, target, 4, dt);
      if (Math.abs(this.augerSpin) < 0.05 && target === 0) this.augerSpin = 0;
      q.augerAngle += this.augerSpin * dt;
    }
    if (tool.kind === 'compactor') {
      this.vibeOn = a1 > 0.3 || a2 > 0.3;
      q.vibe = this.vibeOn ? Math.sin(performance.now() * 0.25) : 0;
    }
    // mulcher: A switches the rotor on and off (it runs on until switched off), B stops it.
    // drum cutter: runs while fire is held
    if (tool.kind === 'mulcher' || tool.kind === 'drum') {
      let on;
      if (tool.kind === 'mulcher') {
        if (a1 > 0.5 && !this._rotLatch) { this.rotorOn = !this.rotorOn; this._rotLatch = true; }
        if (a1 < 0.2) this._rotLatch = false;
        if (a2 > 0.5) this.rotorOn = false;
        on = this.rotorOn && fl > 0.05;
      } else on = (a1 > 0.3 || a2 > 0.3) && fl > 0.05;
      const top = tool.kind === 'mulcher' ? 42 : 9;
      // the drum spins up in a couple of seconds and runs down slowly on its own inertia
      this.rotorSpin = damp(this.rotorSpin, on ? top * Math.min(1, fl * 1.25) : 0, on ? 1.4 : 0.5, dt);
      if (!on && this.rotorSpin < 0.05) this.rotorSpin = 0;
      q.rotorAngle = (q.rotorAngle + this.rotorSpin * dt) % (Math.PI * 2);
    }
    // hook: A hooks the nearest load on (or lets the one on it go), B lets go
    if (tool.kind === 'hook') {
      const ph = this.env.physics;
      if (this.hookHold && ph && !ph.holds.includes(this.hookHold)) this.hookHold = null;
      if (a1 > 0.5 && !this._hookLatch) { this._hookLatch = true; this._hookToggle(); }
      if (a1 < 0.2) this._hookLatch = false;
      if (a2 > 0.5 && this.hookHold) this._hookRelease();
      this._slingPose();
    } else if (this.sling) this.sling.hide();
    if (tool.kind === 'magnet') {
      if (a1 > 0.5 && !this._magLatch) { this.magnetOn = !this.magnetOn; this._magLatch = true; }
      if (a1 < 0.2) this._magLatch = false;
      if (a2 > 0.5) this.magnetOn = false;
      if (tool.lamp) tool.lamp.material.emissive && tool.lamp.material.emissive.setRGB(this.magnetOn ? 1 : 0, this.magnetOn ? 0.45 : 0, 0);
    }
  }

  // ---------------------------------------------------------------- grapple: standing stems
  // Jaws closing round a standing stem stop on its bark (they are on the far side of the trunk
  // from nothing the machine could push). Cleared when they open again or the stem leaves them.
  _trunkStop(g0) {
    const ex = this.ex, q = ex.q, tool = ex.rig.tool, trees = this.env.trees, gs = this.gripStop, m = tool.meta;
    if (!trees || !tool.rot || !m || m.throatZ == null) return;
    if (gs && !gs.trunk) return;
    const mw = tool.rot.matrixWorld, jawL = m.jawL, s = ex.spec.s;
    const P = _e.set(0, 0, m.throatZ).applyMatrix4(mw), X = _f.set(1, 0, 0).transformDirection(mw);
    if (gs) {
      const tk = trees.trunkInJaws(P, X, 0.42 * jawL);
      if (!tk || tk.item !== gs.trunk || q.grip > gs.min + 0.05) this.gripStop = null;
      return;
    }
    if (q.grip >= g0) return; // only while closing
    const tk = trees.trunkInJaws(P, X, 0.32 * jawL);
    if (!tk) return;
    // where the inside of the jaws meets the bark
    const a = Math.asin(clamp((tk.r - 0.11 * s) / (0.55 * jawL), -1, 1));
    const open = clamp((a - 0.06) / 0.95, 0, 1);
    if (g0 >= open - 0.01 && q.grip < open) {
      this.gripStop = { joint: 'grip', min: open, trunk: tk.item };
      this.fx.hit = Math.max(this.fx.hit, 0.15);
    }
  }

  // ---------------------------------------------------------------- grapple: taking a building apart
  // Jaws closing on a standing element of a building stop on it; keep squeezing and it tears out and
  // stays in the jaws (demolition.js). Too strong for the machine (a concrete column) and the jaws
  // just stall: break it first.
  _demoGrip(dt, g0, cmd, fl) {
    const demo = this.env.demo, ex = this.ex, q = ex.q, tool = ex.rig.tool, m = tool.meta;
    if (!demo || !tool.rot || !m || m.throatZ == null) return;
    const gs = this.gripStop;
    if (gs && !gs.demo) { this._tearT = 0; return; }
    const s = ex.spec.s;
    if (gs) {
      if (q.grip > gs.min + 0.05 || gs.demo.st) { this.gripStop = null; this._tearT = 0; return; }
      if (cmd > -0.05) return;
      const T = demo.tearTime(gs.demo, s);
      if (T === Infinity) { demo._msg(`Too strong to tear out with this machine: break the ${gs.demo.label.toLowerCase()} first`, 2); return; }
      this._tearT = (this._tearT || 0) + dt * clamp(fl * 1.2, 0.3, 1);
      this.fx.scrape = Math.max(this.fx.scrape, 0.45);
      if (this._tearT < T) return;
      this._tearT = 0;
      this.gripStop = null;
      const pc = demo.tear(gs.demo), ph = this.env.physics, head = ph && ph.toolHead();
      if (pc && head) { ph.grab(pc.prop, head, 'grip', q.grip); this.gripStop = { joint: 'grip', min: q.grip }; }
      this.fx.hit = Math.max(this.fx.hit, 0.4);
      return;
    }
    if (q.grip >= g0 || this._heldGrip()) return; // only while closing, with nothing in the jaws
    const P = _e.set(0, 0, m.throatZ).applyMatrix4(tool.rot.matrixWorld);
    const el = demo.inJaws(P, 0.16 + 0.1 * s);
    if (!el) return;
    this.gripStop = { joint: 'grip', min: q.grip, demo: el };
    this._tearT = 0;
    this.fx.hit = Math.max(this.fx.hit, 0.2);
  }

  // ---------------------------------------------------------------- concrete crusher
  // Closing on concrete, paving or rock, the jaws stall against it while the pressure builds, then
  // it gives: the slab or rock between them breaks into rubble and the jaws close through. A
  // concrete block, ring or barrier held in them is crunched to rubble the same way.
  _crush(dt, g0, cmd, fl) {
    const ex = this.ex, q = ex.q, tool = ex.rig.tool, t = this.t, s = ex.spec.s, m = tool.meta;
    if (q.grip > 0.5) this._crushed = false;
    if (cmd > -0.05) { this._crushT = Math.max(0, this._crushT - dt * 2); return; }
    const P = _e.set(0, 0, m.throatZ).applyMatrix4(tool.rot.matrixWorld);
    const ph = this.env.physics, h0 = this._heldGrip();
    const conc = h0 && CRUSHABLE.has(h0.prop.def.type) ? h0 : null;
    let hard = false, del = null;
    if (!conc) {
      if (this._crushed) return;
      // a wall, a column, a slab of a building between the jaws (demolition.js)
      del = this.env.demo ? this.env.demo.inJaws(P, 0.18 + 0.12 * s) : null;
      if (!del) {
        const h = t.heightAt(P.x, P.z);
        if (P.y > h + 0.1) { this._crushT = 0; return; }
        hard = t.sample(t.crust, P.x, P.z) > 0.005 || P.y < t.sample(t.rock, P.x, P.z) + 0.15;
        if (!hard) return; // soil: the jaws just close through it
      }
    }
    // stalled on it: the jaws stop where they meet it until it gives
    const bite = conc ? Math.min(g0, conc.at) : del ? 0.34 : 0.28;
    if (q.grip < bite) q.grip = Math.min(g0, bite);
    this._auxMoving = false;
    this._crushT += dt * clamp(fl * 1.2, 0.3, 1);
    this.fx.scrape = Math.max(this.fx.scrape, 0.5);
    this.fx.rock = Math.max(this.fx.rock, 0.35);
    if (this._crushT < (conc ? 1.4 : 0.9) / Math.max(0.6, Math.pow(s, 0.4))) return;
    this._crushT = 0;
    this._crushed = true;
    this.fx.hit = Math.max(this.fx.hit, 0.45);
    this.fx.rock = 1;
    let vol = 0;
    if (conc) {
      // the held block goes to rubble on the ground under the jaws
      const pr = conc.prop, items = this.env.props && this.env.props.items;
      const it = items && items.find((i) => i.prop === pr);
      const bp = pr.body.translation();
      vol = Math.min(1.5, pr.volume || pr.mass / 2400);
      ph.release(conc);
      this.gripStop = null;
      if (it) this.env.props.deliver(it); else ph.removeProp(pr);
      if (t.inside(bp.x, bp.z, 2)) t.deposit(bp.x, bp.z, vol * 1.3, LOOSE_RUBBLE, 0.5);
    } else if (del) this.env.demo.crush(del, P, s);
    else vol = t.breakRock(P.x, P.z, 0.4 * s + 0.12, 0.14 * s + 0.04);
    const pr = this.env.particles;
    if (pr) for (let i = 0; i < 4; i++) {
      _b.set((Math.random() - 0.5) * 2.4, 1 + Math.random() * 1.5, (Math.random() - 0.5) * 2.4);
      pr.emit(_c.copy(P), _b, 0, LOOSE_RUBBLE, 1, 0.05);
    }
    if (this.env.dust) this.env.dust.puff(P.x, P.y, P.z, 0.7 + s * 0.5, 0.4, 0.6);
    void vol;
  }

  // ---------------------------------------------------------------- forestry mulcher
  _mulch(dt) {
    const ex = this.ex, tool = ex.rig.tool, t = this.t, m = tool.meta, s = ex.spec.s, fx = this.fx;
    const spin = this.rotorSpin;
    fx.saw = spin > 2 ? Math.min(1, spin / 42) : 0;
    fx.sawCut = 0;
    this._chewing = false;
    if (spin < 12) return;
    const mw = tool.group.matrixWorld;
    const C = _a.set(0, m.drumV, -m.drumU).applyMatrix4(mw);
    const X = _b.set(1, 0, 0).transformDirection(mw);
    const k = dt * (spin / 42) * (0.55 + 0.45 * s);
    const trees = this.env.trees;
    const at = trees && trees.mulch ? trees.mulch(C, X, m.W / 2, m.rd, k) : null;
    const P = this.env.particles;
    if (at) {
      this._chewing = true;
      fx.sawCut = 1;
      if (P) for (let i = 0; i < 3; i++) if (Math.random() < dt * 40) {
        _d.set((Math.random() - 0.5) * 4, 1.5 + Math.random() * 3, (Math.random() - 0.5) * 4);
        P.emit(at, _d, 0, LOOSE_SOIL, 2, 0.035, SAWDUST);
      }
    }
    // the teeth chew into the ground they are held against and throw it out loose
    let dug = 0;
    for (const f of [-0.35, 0, 0.35]) {
      const p = _c.copy(C).addScaledVector(X, f * m.W);
      const bot = p.y - m.rd, h = t.heightAt(p.x, p.z);
      if (bot > h - 0.01 || !t.inside(p.x, p.z, 1)) continue;
      const out = this._resetOut();
      const v = t.excavateDisc(p.x, p.z, m.W * 0.2, Math.max(bot, h - 0.2 * dt), out);
      if (v > 0) {
        t.deposit(p.x + (Math.random() - 0.5) * 0.6, p.z + (Math.random() - 0.5) * 0.6, v, LOOSE_SOIL, 0.5);
        dug += v;
        t.stats.dug += out.bank;
      }
      if (out.hitRock) fx.rock = Math.max(fx.rock, 0.8);
    }
    if (dug > 0) {
      fx.scrape = Math.max(fx.scrape, 0.5);
      if (P && Math.random() < dt * 25) P.emit(_c.set(C.x, C.y - m.rd * 0.5, C.z), _d.set((Math.random() - 0.5) * 3, 2 + Math.random() * 2, (Math.random() - 0.5) * 3), 0, LOOSE_SOIL, 2, 0.04);
      if (this.env.dust && Math.random() < dt * 4) this.env.dust.puff(C.x, C.y - m.rd, C.z, 0.8 + s * 0.4, 0.3, 0.4);
    }
  }

  // ---------------------------------------------------------------- drum cutter
  // The picks mill whatever the heads are pressed into, rock and concrete included, a few
  // centimetres a second, and leave it loose where it was cut.
  _mill(dt) {
    const ex = this.ex, tool = ex.rig.tool, t = this.t, m = tool.meta, s = ex.spec.s, fx = this.fx;
    const spin = this.rotorSpin;
    fx.auger = Math.min(1, spin / 9);
    this._milling = false;
    if (spin < 2.5) return;
    const mw = tool.group.matrixWorld;
    const thr = _f.set(0, -1, 0).transformDirection(mw);
    for (const hx of m.heads) {
      const p = _a.set(hx, m.drumV, -m.drumU).applyMatrix4(mw);
      const bot = p.y - m.rd, h = t.heightAt(p.x, p.z);
      if (bot > h - 0.005 || !t.inside(p.x, p.z, 1)) continue;
      this._milling = true;
      const kk = clamp(Math.round(t.gz(p.z)), 0, t.N) * (t.N + 1) + clamp(Math.round(t.gx(p.x)), 0, t.N);
      const hard = Math.max(0.4, t.hardnessAt(kk, bot));
      const rate = (0.16 * (spin / 9) * (0.6 + 0.4 * s)) / hard;
      const rockTop = t.sample(t.rock, p.x, p.z), crust = t.sample(t.crust, p.x, p.z);
      if (crust > 0.005 || bot < rockTop) {
        if (Math.random() < dt * 6) t.breakRock(p.x, p.z, m.headW * 0.6, Math.min(0.05, rate * 0.25));
        fx.rock = Math.max(fx.rock, 0.8);
      } else {
        // everything loose over the heads goes, and the bank under them a little at a time
        const out = this._resetOut();
        const firm = h - t.sample(t.loose, p.x, p.z);
        const v = t.excavateDisc(p.x, p.z, m.headW * 0.55, Math.max(bot, firm - rate * dt), out);
        if (v > 0) {
          // thrown clear of the cut on the side the picks come up
          const tl = Math.hypot(thr.x, thr.z) || 1, d = m.rd + 0.45 + 0.3 * s;
          const tx = p.x + (thr.x / tl) * d, tz = p.z + (thr.z / tl) * d;
          const ok = t.inside(tx, tz, 1);
          t.deposit(ok ? tx : p.x, ok ? tz : p.z, v, out.rubble > out.soil ? LOOSE_RUBBLE : LOOSE_SUB, 0.45);
          t.stats.dug += out.bank;
        }
        if (out.hitRock) fx.rock = Math.max(fx.rock, 0.8);
        fx.scrape = Math.max(fx.scrape, 0.4);
      }
      const P = this.env.particles;
      if (P && Math.random() < dt * 22) P.emit(_c.set(p.x, h + 0.05, p.z), _d.set(thr.x * 2 + (Math.random() - 0.5), 1 + Math.random() * 1.5, thr.z * 2 + (Math.random() - 0.5)), 0, LOOSE_RUBBLE, 1, 0.03);
      if (this.env.dust && Math.random() < dt * 5) this.env.dust.puff(p.x, h + 0.1, p.z, 0.6 + s * 0.4, 0.3, 0.5);
    }
  }

  // ---------------------------------------------------------------- compaction wheel
  // the wheel turns as it is rolled along the ground
  _roll() {
    const ex = this.ex, tool = ex.rig.tool, m = tool.meta, q = ex.q;
    const A = tool.group.localToWorld(_a.set(0, 0, -m.axleU));
    const prev = this._wheelPrev;
    this._wheelMove = 0;
    if (prev) {
      const pressed = ex.probes.some((p) => p.on && p.kind === 'tool');
      const dx = A.x - prev.x, dz = A.z - prev.z;
      if (pressed && dx * dx + dz * dz < 0.25) {
        const ax = _b.set(1, 0, 0).transformDirection(tool.group.matrixWorld);
        q.wheelAngle = (q.wheelAngle + (dz * ax.x - dx * ax.z) / m.wheelR) % (Math.PI * 2);
        this._wheelMove = Math.hypot(dx, dz);
      }
    } else this._wheelPrev = V();
    this._wheelPrev.copy(A);
  }

  // ---------------------------------------------------------------- lifting hook
  _hookToggle() {
    if (this.hookHold) { this._hookRelease(); return; }
    const ph = this.env.physics, tool = this.ex.rig.tool;
    if (!ph) return;
    const hp = tool.hang.localToWorld(_a.copy(tool.meta.hookLocal));
    let best = null, bd = 0.8 + 0.5 * this.ex.spec.s;
    for (const pr of ph.props) {
      if (pr.held || pr.sunk) continue;
      const b = pr.body.translation();
      if (Math.abs(b.x - hp.x) > pr.radius + bd || Math.abs(b.z - hp.z) > pr.radius + bd) continue;
      const r = pr.body.rotation(), box = pr.box;
      const anc = box && box.max ? _b.set((box.min.x + box.max.x) / 2, box.max.y, (box.min.z + box.max.z) / 2) : _b.set(0, pr.radius * 0.5, 0);
      _qh.set(r.x, r.y, r.z, r.w);
      const d = _c.copy(anc).applyQuaternion(_qh).add(_d.set(b.x, b.y, b.z)).distanceTo(hp);
      if (d < bd) { bd = d; best = { pr, anc: anc.clone() }; }
    }
    if (!best) { this.toolMsg = '🪝 Nothing to hook on: lower the hook onto the load first'; this.toolMsgT = 2.5; return; }
    const part = ph.toolParts.find((p) => p.obj === tool.hang) || ph.toolParts[0];
    if (!part) return;
    const hl = tool.meta.hookLocal;
    // slung by a sling long enough for its legs to hang at a safe angle: the load stays put until
    // the boom takes up the slack
    const sl = slingPoints(best.pr);
    sl.h *= this._slingK();
    this.hookHold = ph.ropeGrab(best.pr, part, { x: hl.x, y: hl.y, z: hl.z }, slingLegs(best.pr, sl, hp, bd + 0.15));
    this.hookHold.sling = sl;
    this.toolMsg = `🪝 Hooked on: ${best.pr.def.label || 'load'}`;
    this.toolMsgT = 1.5;
    this.fx.hit = Math.max(this.fx.hit, 0.12);
  }

  _hookRelease() {
    const ph = this.env.physics;
    if (ph && this.hookHold) ph.release(this.hookHold);
    this.hookHold = null;
    if (this.sling) this.sling.hide();
  }

  // the sling's size for this machine's hook
  _slingK() { return clamp(0.45 + 0.45 * this.ex.spec.s, 0.6, 1.1); }

  // the sling from the hook's saddle to the load: the hook's bowl lies in the y-z plane of the part
  // that hangs, hanging down its -z
  _slingPose() {
    if (!this.hookHold) { if (this.sling) this.sling.hide(); return; }
    const tool = this.ex.rig.tool;
    if (!this.sling) this.sling = new Sling(this.env.scene, this._slingK());
    const hang = tool.hang;
    hang.updateWorldMatrix(true, false);
    const saddle = hang.localToWorld(_a.copy(tool.meta.hookLocal));
    if (!this._qSl) {
      this._qSl = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(0, 1, 0), V(0, 0, 1), V(1, 0, 0)));
      this._qSw = new THREE.Quaternion();
    }
    hang.getWorldQuaternion(this._qSw).multiply(this._qSl);
    this.sling.pose(saddle, this._qSw, this.hookHold);
  }

  // what the HUD says about the tool fitted (hook, mulcher, crusher…)
  get toolHint() {
    if (this.toolMsgT > 0) return this.toolMsg;
    const tool = this.ex.rig.tool;
    if (tool.kind === 'mulcher' && !this.rotorOn && this.rotorSpin < 1) return '🌲 Press A to start the rotor';
    return '';
  }

  // ---------------------------------------------------------------- grapple saw
  // The bar's plane (just outside the jaws, square to their pins) in the world, as posed last
  // frame: P level with the middle of the throat, N along the pins towards the saw.
  sawPlane() {
    const tool = this.ex.rig.tool, S = tool.saw;
    if (!S) return null;
    const mw = tool.rot.matrixWorld;
    const pl = this._pl || (this._pl = { P: V(), N: V(), reach: 0, cap: 0 });
    pl.P.set(S.xs, 0, S.zc).applyMatrix4(mw);
    pl.N.set(1, 0, 0).transformDirection(mw);
    pl.reach = 0.5 * S.Lb;
    pl.cap = 0.36 * this.ex.spec.s + 0.02;
    return pl;
  }

  _heldGrip() {
    const ph = this.env.physics, h = ph && ph.held;
    return h && h.kind === 'grip' ? h : null;
  }

  // Hold 'close' with the jaws shut on something (or on nothing) and the saw runs: the bar swings
  // down through the throat and back, and what it crosses on the way is cut through.
  _sawUpdate(dt, a1, fl) {
    const ex = this.ex, q = ex.q, S = this.saw, trees = this.env.trees, fx = this.fx;
    const pl = this.sawPlane();
    if (S.msgT > 0) S.msgT -= dt;
    if (a1 < 0.2) S.latch = false;
    fx.saw = S.state === 'idle' ? 0 : 1;
    fx.sawCut = 0;
    if (S.state === 'idle') {
      const gs = this.gripStop, stalled = (gs && gs.joint === 'grip') || q.grip <= 0.002;
      S.hold = a1 > 0.5 && stalled && !S.latch ? S.hold + dt : 0;
      if (S.hold < 0.4) return;
      S.hold = 0;
      S.latch = true;
      const h = this._heldGrip(), tgt = trees ? trees.sawTarget(pl, h && h.prop) : null;
      if (tgt && tgt.kind === 'thick') {
        S.msg = `Too thick for this saw: ${Math.round(tgt.r * 200)} cm across, it takes ${Math.round(pl.cap * 200)} cm`;
        S.msgT = 3;
        return;
      }
      S.state = 'cut';
      S.t = 0;
      S.target = tgt;
      S.T = (tgt ? 0.6 + 3.2 * tgt.r : 0.8) / clamp(fl * 1.2, 0.3, 1);
      fx.saw = 1;
    } else if (S.state === 'cut') {
      S.t += dt;
      S.phase = Math.min(1, S.t / S.T);
      const tgt = S.target;
      if (tgt && S.phase > 0.42 && S.phase < 0.95) {
        fx.sawCut = 1;
        this._sawdust(tgt.X, dt);
      }
      if (S.phase < 1) return;
      // whatever is in the bar's way now is cut through
      const h = this._heldGrip(), now = trees ? trees.sawTarget(pl, h && h.prop) : null;
      if (now && now.kind !== 'thick') {
        const gs = this.gripStop, ph = this.env.physics;
        let grip = null;
        if (now.kind === 'piece' && h && now.f.prop === h.prop) grip = { part: h.part, at: h.at };
        else if (now.kind === 'log' && h && now.item.prop === h.prop) grip = { part: h.part, at: h.at };
        // a standing stem held in the jaws with the saw below them: the jaws keep the top
        else if (now.kind === 'tree' && gs && gs.trunk === now.item && pl.N.y < 0) grip = { part: ph.toolHead(), at: q.grip };
        if (trees.sawCut(pl, now, grip)) {
          S.cuts++;
          if (grip && now.kind === 'tree') this.gripStop = { joint: 'grip', min: q.grip };
          this.fx.hit = Math.max(this.fx.hit, 0.25);
        }
      }
      S.state = 'back';
      S.t = 0;
    } else {
      S.t += dt;
      S.phase = Math.max(0, 1 - S.t / 0.55);
      if (S.phase <= 0) { S.state = 'idle'; S.target = null; }
    }
  }

  // chips thrown out of the kerf along the chain
  _sawdust(X, dt) {
    const tool = this.ex.rig.tool, S = tool.saw, pr = this.env.particles;
    if (!pr || Math.random() > dt * 55) return;
    const phi = this.saw.phase * S.phiMax;
    const d = _g.set(0, -Math.sin(phi), Math.cos(phi)).transformDirection(tool.rot.matrixWorld);
    const v = _d.copy(d).multiplyScalar(-2.2);
    v.y += 0.6;
    pr.emit(X, v, 0, LOOSE_SOIL, 2, 0.04, SAWDUST);
  }

  // what the HUD says about the saw
  get sawHint() {
    const S = this.saw;
    if (S.msgT > 0) return S.msg;
    // until the knack is learnt: what to do once the jaws are on something
    if (S.cuts < 2 && S.state === 'idle' && !S.latch) {
      const gs = this.gripStop;
      if ((gs && gs.trunk) || this._heldGrip()) return '🪚 Keep closing the jaws to run the saw';
    }
    return '';
  }

  _blow(loaded) {
    const tool = this.ex.rig.tool, t = this.t, s = this.ex.spec.s;
    this.fx.blows++;
    if (!loaded) return;
    const tip = this.ex.rig.toolTipWorld(_a);
    // a building element under the chisel (demolition.js)
    const demo = this.env.demo;
    if (demo && demo.blow(tip, s)) {
      this.fx.rock = 1;
      if (this.env.dust) this.env.dust.puff(tip.x, tip.y, tip.z, 0.5 + s * 0.4, 0.3, 0.5);
      return;
    }
    const h = t.heightAt(tip.x, tip.z);
    if (tip.y > h + 0.08) return;
    const rock = t.sample(t.rock, tip.x, tip.z);
    const crust = t.sample(t.crust, tip.x, tip.z);
    const lo = t.sample(t.loose, tip.x, tip.z);
    let broke = 0;
    if (crust > 0.005 || tip.y < rock + 0.12) {
      broke = t.breakRock(tip.x, tip.z, 0.35 * s + 0.1, 0.07 * s + 0.02);
      this.fx.rock = 1;
    } else {
      // natural soil: the chisel punches in and loosens it
      const out = this._resetOut();
      const v = t.excavateDisc(tip.x, tip.z, 0.12 * s + 0.05, Math.max(tip.y - 0.06, h - lo - 0.08), out);
      if (v > 0) t.deposit(tip.x + 0.2, tip.z, v, LOOSE_SUB, 0.35);
      broke = v;
    }
    if (broke > 0 && this.env.particles) {
      const n = 2 + (Math.random() * 2) | 0;
      for (let i = 0; i < n; i++) {
        _b.set((Math.random() - 0.5) * 3, 2 + Math.random() * 2, (Math.random() - 0.5) * 3);
        this.env.particles.emit(_c.set(tip.x, h + 0.05, tip.z), _b, 0.0004, LOOSE_RUBBLE, 1, 0.05);
      }
    }
    if (this.env.dust) this.env.dust.puff(tip.x, h + 0.1, tip.z, 0.6 + s * 0.4, 0.35, 0.6);
    void tool;
  }

  // ---------------------------------------------------------------- before physics: forces
  preStep(dt) {
    const ex = this.ex;
    _qi.copy(ex.R).invert();
    const addForce = (at, f, chain) => {
      if (f.lengthSq() < 1) return;
      const pb = _a.copy(at).sub(ex.p).applyQuaternion(_qi);
      const fb = _b.copy(f).applyQuaternion(_qi);
      ex.extForces.push({ pb: pb.clone(), f: fb.clone(), chain });
    };
    for (const c of this.cutters) addForce(c.at, c.force, c.chain);
    for (const d of this.displacers) addForce(d.at, d.force, d.chain);
    // the tip probe of a breaker (for anti-blank-fire)
    if (ex.rig.tool.kind === 'breaker') this._tipProbe = ex.probes.find((p) => p.tip) || null;
    else this._tipProbe = null;
    void dt;
  }

  _resetOut() {
    const o = this.out;
    o.soil = o.sub = o.loose = o.rubble = o.gravel = o.bank = 0;
    o.hitRock = false; o.hitCrust = false;
    return o;
  }

  _touch(i, j) {
    const e = this.edit;
    if (i < e.i0) e.i0 = i; if (i > e.i1) e.i1 = i;
    if (j < e.j0) e.j0 = j; if (j > e.j1) e.j1 = j;
  }

  _flush() {
    const e = this.edit;
    if (e.i1 >= 0) {
      this.t.markDirty(e.i0, e.j0, e.i1, e.j1);
      this.t.activateSlump(e.i0, e.j0, e.i1, e.j1);
    }
    e.i0 = e.j0 = 1e9; e.i1 = e.j1 = -1;
  }

  // add loose material spread bilinearly over the 4 vertices around (x,z)
  _addLoose(x, z, vol, type) {
    const t = this.t, N = t.N, W = N + 1;
    const fx = clamp(t.gx(x), 0, N - 1e-3), fz = clamp(t.gz(z), 0, N - 1e-3);
    const i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j;
    const ws = [(1 - tx) * (1 - tz), tx * (1 - tz), (1 - tx) * tz, tx * tz];
    const ks = [j * W + i, j * W + i + 1, (j + 1) * W + i, (j + 1) * W + i + 1];
    for (let n = 0; n < 4; n++) if (ws[n] > 0.01) t.addVertex(ks[n], vol * ws[n], type);
    this._touch(i, j); this._touch(i + 1, j + 1);
  }

  // ---------------------------------------------------------------- after physics: terrain work
  postStep(dt) {
    const ex = this.ex, t = this.t, rig = ex.rig, tool = rig.tool;
    const fx = this.fx;
    fx.cut = damp(fx.cut, 0, 6, dt); fx.scrape = damp(fx.scrape, 0, 8, dt); fx.spill = damp(fx.spill, 0, 5, dt);
    fx.rock = damp(fx.rock, 0, 8, dt); fx.hit = damp(fx.hit, 0, 10, dt); fx.thud = damp(fx.thud, 0, 10, dt); fx.scoop = 0; fx.dozer = damp(fx.dozer, 0, 5, dt);
    // reach for swing inertia
    rig.tool.group.getWorldPosition(_a);
    rig.model.houseG.getWorldPosition(_b);
    this.reach = Math.hypot(_a.x - _b.x, _a.z - _b.z);
    for (const c of this.cutters) this._cut(c, dt);
    for (const d of this.displacers) this._displace(d, dt);
    if (tool.kind === 'bucket') {
      this._payload(dt);
      this._dribbleFx(dt);
      if (this.inflow) this.inflow.update(dt);
    }
    if (tool.kind === 'auger') this._drill(dt);
    if (tool.kind === 'mulcher') this._mulch(dt);
    if (tool.kind === 'drum') this._mill(dt);
    if (tool.variant === 'wheel') this._roll();
    if (tool.kind === 'compactor') this._compact(dt);
    if (tool.hangs) this._pendulum(dt);
    // rock contact on the teeth: scraping sound
    let scr = 0;
    for (const p of ex.probes) if (p.on && p.kind === 'edge') scr = Math.max(scr, Math.min(1, p.hit / (ex.mass * 9.81 * 0.15)));
    fx.scrape = Math.max(fx.scrape, scr);
    this._flush();
  }

  _cut(c, dt) {
    const t = this.t, ex = this.ex;
    const n = c.pts.length;
    for (let i = 0; i < n; i++) c.obj.localToWorld(c.E1[i].copy(c.pts[i]));
    c.dirW.copy(c.dirLocal).transformDirection(c.obj.matrixWorld);
    // centre in the machine frame: the arm-driven motion, free of the base rocking
    _qi.copy(ex.R).invert();
    const bc = _e.set(0, 0, 0);
    for (let i = 0; i < n; i++) bc.add(c.E1[i]);
    bc.multiplyScalar(1 / n).sub(ex.p).applyQuaternion(_qi);
    const edgeY = bc.y; // height above the bottom of the tracks
    if (!c.valid) {
      for (let i = 0; i < n; i++) c.E0[i].copy(c.E1[i]);
      c.B0.copy(bc);
      c.valid = true;
      c.force.set(0, 0, 0);
      c.fdir.set(0, 0, 0);
      return;
    }
    const armMot = _f.subVectors(bc, c.B0).applyQuaternion(ex.R);
    c.B0.copy(bc);
    // edge motion
    const mot = c.motion.set(0, 0, 0);
    for (let i = 0; i < n; i++) mot.add(_a.subVectors(c.E1[i], c.E0[i]));
    mot.multiplyScalar(1 / n);
    const ml = mot.length();
    const md = ml > 1e-6 ? _d.copy(mot).multiplyScalar(1 / ml) : _d.set(0, 0, 0);
    const leading = ml > 1e-5 && md.dot(c.dirW) > -0.25;
    // centre for force application
    c.at.set(0, 0, 0);
    for (let i = 0; i < n; i++) c.at.add(c.E1[i]);
    c.at.multiplyScalar(1 / n);
    // ---- engagement ahead of the edge (continuous, used for resistance)
    let eng = 0;
    const wEach = c.width / Math.max(1, n - 1);
    const ax = md.x + c.dirW.x * 0.3, az = md.z + c.dirW.z * 0.3;
    let al = Math.hypot(ax, az);
    let hx = 0, hz = 0;
    if (al > 0.08) { hx = ax / al; hz = az / al; } else { al = Math.hypot(c.dirW.x, c.dirW.z); if (al > 0.05) { hx = c.dirW.x / al; hz = c.dirW.z / al; } }
    const N = t.N, W = N + 1;
    for (let i = 0; i < n; i++) {
      const E = c.E1[i];
      const px = E.x + hx * 0.15, pz = E.z + hz * 0.15;
      const hA = t.heightAt(px, pz);
      const d = clamp(hA - E.y, 0, 1.5);
      if (d <= 0) continue;
      const k = clamp(Math.round(t.gz(pz)), 0, N) * W + clamp(Math.round(t.gx(px)), 0, N);
      eng += t.hardnessAt(k, E.y) * d * (i === 0 || i === n - 1 ? wEach / 2 : wEach);
    }
    c.engaged = eng;
    // ---- sweep: cut every column the edge passed under
    let removed = 0;
    let sweep = leading || c.mode === 'push';
    if (c === this.bladeCutter) {
      // a dozer blade only cuts what it is driven into: pressed straight down it bears on the
      // ground and lifts the front of the machine; driven forward it shaves whatever stands
      // above its edge and pushes it along
      const hl = Math.hypot(c.dirW.x, c.dirW.z) || 1;
      const fwd = (mot.x * c.dirW.x + mot.z * c.dirW.z) / hl;
      sweep = fwd > 0.02 * dt && fwd > 0.35 * ml;
      // Driven forward, set below the tracks: the edge cuts its way down as fast as the blade
      // is lowered (the soil gives to the cutting edge instead of lifting the machine on it),
      // and the floor under it yields only slowly to the machine's weight (a few cm/s, slower in
      // hard ground), so the machine settles back onto its tracks instead of riding on the blade
      // or dropping onto its nose. Standing still, or resting on the ground, the blade bears like
      // a foot: pressed down it lifts the front.
      let sink = 0;
      if (sweep && TRACK_SINK - edgeY > 0.01) {
        const E = c.E1[(n / 2) | 0];
        const k = clamp(Math.round(t.gz(E.z)), 0, t.N) * (t.N + 1) + clamp(Math.round(t.gx(E.x)), 0, t.N);
        sink = 0.03 / Math.max(0.5, t.hardnessAt(k, t.h[k] - t.loose[k] - 0.02));
      }
      this.bladeSink = sink;
      this.bladeSweep = sweep;
    }
    if (sweep) {
      const out = this._resetOut();
      const cell = t.cell;
      // first find every column the edge passed under and how deep it cuts it; then cut. A bucket
      // takes in only what still fits: once it is full the edge stops biting and the bank stays
      // where it is (you feel it push back instead), so no soil is made up or dumped elsewhere
      const cand = this._cand || (this._cand = { k: [], y: [], i: [], j: [], at: new Map() });
      cand.k.length = cand.y.length = cand.i.length = cand.j.length = 0;
      cand.at.clear();
      for (let s = 0; s < n - 1; s++) {
        const a0 = c.E0[s], b0 = c.E0[s + 1], a1 = c.E1[s], b1 = c.E1[s + 1];
        const minX = Math.min(a0.x, b0.x, a1.x, b1.x) - cell, maxX = Math.max(a0.x, b0.x, a1.x, b1.x) + cell;
        const minZ = Math.min(a0.z, b0.z, a1.z, b1.z) - cell, maxZ = Math.max(a0.z, b0.z, a1.z, b1.z) + cell;
        const i0 = Math.max(0, Math.ceil(t.gx(minX))), i1 = Math.min(N, Math.floor(t.gx(maxX)));
        const j0 = Math.max(0, Math.ceil(t.gz(minZ))), j1 = Math.min(N, Math.floor(t.gz(maxZ)));
        if (i1 - i0 > 40 || j1 - j0 > 40) continue; // teleport guard
        const minY = Math.min(a0.y, b0.y, a1.y, b1.y);
        for (let j = j0; j <= j1; j++) {
          const z = t.wz(j);
          for (let i = i0; i <= i1; i++) {
            const k = j * W + i;
            const h = t.h[k];
            if (h <= minY) continue;
            const x = t.wx(i);
            let y = triY(a0, b0, b1, x, z);
            const y2 = triY(a0, b1, a1, x, z);
            if (y2 < y) y = y2;
            const y3 = segY(a1, b1, x, z, cell * 0.6);
            if (y3 < y) y = y3;
            if (y >= h) continue;
            const at = cand.at.get(k);
            if (at === undefined) { cand.at.set(k, cand.k.length); cand.k.push(k); cand.y.push(y); cand.i.push(i); cand.j.push(j); }
            else if (y < cand.y[at]) cand.y[at] = y;
          }
        }
      }
      let f = 1;
      if (c.mode === 'collect' && cand.k.length) {
        const room = this._room();
        const A = cell * cell;
        let want = 0;
        for (let q = 0; q < cand.k.length; q++) {
          const k = cand.k[q];
          want += Math.max(0, t.h[k] - Math.max(cand.y[q], t.rock[k])) * A;
        }
        if (want > room) f = want > 1e-9 ? room / want : 0;
        c.starved = 1 - f;
      } else c.starved = 0;
      if (f > 1e-4) {
        for (let q = 0; q < cand.k.length; q++) {
          const k = cand.k[q], h = t.h[k];
          const y = f < 1 ? h - (h - cand.y[q]) * f : cand.y[q];
          const v = t.cutVertex(k, y, out);
          if (v > 0) { removed += v; this._touch(cand.i[q], cand.j[q]); }
        }
      }
      if (out.hitRock) { this.fx.rock = Math.max(this.fx.rock, 0.6); }
      if (removed > 0) {
        t.stats.dug += out.bank;
        this._takeCut(c, out, removed, md);
        // soil on the teeth and the outside of the bucket, shaken off once it comes out
        if (c.mode === 'collect') this._dribble = 1.6;
      }
    }
    // ---- resistance (world force for the next frame)
    // direction: mostly the arm-driven motion (stable), a little of the travel, low-passed
    const want = _g.copy(armMot).addScaledVector(mot, 0.35);
    // a dozer blade is held against the soil by the travel: the bank pushes back against that
    // (lowering the blade into it doesn't lever the machine up on the cut)
    if (c === this.bladeCutter) want.set(mot.x, 0, mot.z);
    if (want.lengthSq() > 1e-10) {
      want.normalize();
      if (c.fdir.lengthSq() < 0.5) c.fdir.copy(want);
      else c.fdir.lerp(want, 0.35).normalize();
    }
    // cutting along the edge is the hard way; slicing sideways or breaking out upwards is easier
    const along = clamp(c.fdir.dot(c.dirW), 0, 1);
    const ease = (0.4 + 0.6 * along) * (1 - 0.75 * clamp(c.fdir.y, 0, 1));
    let fill = 0;
    if (c.mode === 'collect') fill = this.capacity > 0 ? Math.min(1.2, this.loadVolume() / this.capacity) : 0;
    const over = c.mode === 'collect' && this.loadVolume() > this.capacity * 1.05 ? along : 0;
    // a full bucket is harder to drive on (the heap pushes back), but what doesn't fit spills off
    // the sides, so it never gets more than about twice as hard
    const F = (leading || c.mode === 'push') ? K_CUT * c.hardMul * eng * ease * (1 + 0.6 * fill * fill * along + 0.4 * over) : 0;
    const dir = c.fdir;
    const cur = c.force.length();
    // the soil can only push back as hard as the machine pushes: cap by the hydraulics / traction
    const cap = c.mode === 'push' ? ex.mass * 9.81 * 0.9 : ex.spec.maxDigForce * 1000 * (c.mode === 'loosen' ? 1.5 : 1.25);
    const target = Math.min(F, cap);
    const mag = damp(cur, target, target > cur ? 30 : 12, dt);
    c.force.copy(dir).multiplyScalar(-mag);
    c.cutting = mag > 50;
    if (c.mode === 'collect') this.cutForce = mag;
    if (c === this.bladeCutter) this.fx.dozer = Math.max(this.fx.dozer, Math.min(1, mag / (ex.mass * 9.81 * 0.3)));
    else this.fx.cut = Math.max(this.fx.cut, Math.min(1, mag / (ex.spec.maxDigForce * 1000)));
    for (let i = 0; i < n; i++) c.E0[i].copy(c.E1[i]);
  }

  _takeCut(c, out, removed, md) {
    const t = this.t;
    const parts = [out.soil, out.sub, out.rubble, out.gravel];
    if (c.mode === 'collect') {
      // while the edge is in the ground the cut is forced into the bucket up to its heaped
      // volume; gravity only decides what stays once the mouth comes out (see _payload)
      const room = this._room();
      const take = Math.min(removed, room);
      const f = take / removed;
      for (let i = 0; i < 4; i++) this.load[i] += parts[i] * f;
      this.fx.scoop += take;
      if (take > 0) this._scoopFx(take, parts, removed);
      let rest = removed - take;
      // rounding crumbs (the sweep cuts no more than fits) just go in with the rest of the load
      if (rest > 1e-5 && rest < 0.03 * this.capacity) {
        const g = rest / removed;
        for (let i = 0; i < 4; i++) this.load[i] += parts[i] * g;
        rest = 0;
      }
      if (rest > 1e-5) {
        // only crumbs get here now (the sweep cuts no more than fits): they fall off the side
        // plates, clear of the edge's path, so the next frame doesn't cut them again
        const type = parts.indexOf(Math.max(...parts));
        const n = c.E1.length, A = c.E1[0], B = c.E1[n - 1];
        let sx = B.x - A.x, sz = B.z - A.z;
        const sl = Math.hypot(sx, sz);
        if (sl > 1e-3) { sx /= sl; sz /= sl; }
        else { const l = Math.hypot(md.x, md.z) || 1; sx = -md.z / l; sz = md.x / l; }
        const off = 0.3 * this.ex.spec.s + 0.25 + t.cell;
        for (const [P, sgn] of [[A, -1], [B, 1]]) {
          const x = P.x + sx * sgn * off - md.x * 0.2, z = P.z + sz * sgn * off - md.z * 0.2;
          if (t.inside(x, z, 2)) this._addLoose(x, z, rest / 2, type);
        }
      }
    } else if (c.mode === 'push') {
      const type = parts.indexOf(Math.max(...parts));
      // the blade rolls material ahead of the moldboard
      const fwd = _c.copy(c.dirW);
      fwd.y = 0;
      if (fwd.lengthSq() < 1e-6) fwd.set(md.x, 0, md.z);
      fwd.normalize();
      const n = c.pts.length;
      for (let i = 0; i < n; i += 2) {
        const E = c.E1[i];
        const ax = E.x + fwd.x * 0.45, az = E.z + fwd.z * 0.45;
        if (t.inside(ax, az, 2)) this._addLoose(ax, az, removed / Math.ceil(n / 2), type);
      }
    } else {
      // loosen in place (ripper): swell the cut material back into the furrow sides
      const type = out.rubble > 0 ? LOOSE_RUBBLE : LOOSE_SUB;
      const side = _c.set(-md.z, 0, md.x).normalize();
      for (const sgn of [-1, 1]) {
        const x = c.at.x + side.x * 0.3 * sgn, z = c.at.z + side.z * 0.3 * sgn;
        if (t.inside(x, z, 2)) this._addLoose(x, z, removed / 2, type);
      }
    }
    // ripping through crust/rock (ripper or heavy push)
    if (out.hitRock && c.mode === 'loosen') {
      const E = c.E1[0];
      t.breakRock(E.x, E.z, 0.3 * this.ex.spec.s + 0.1, 0.12 * this.ex.spec.s + 0.03);
      this.fx.rock = 1;
    }
  }

  _displace(d, dt) {
    const t = this.t, N = t.N, W = N + 1, cell = t.cell;
    const n = d.pts.length;
    for (let i = 0; i < n; i++) d.obj.localToWorld(d.cur[i].copy(d.pts[i]));
    d.force.set(0, 0, 0);
    if (!d.valid) {
      for (let i = 0; i < n; i++) d.prev[i].copy(d.cur[i]);
      d.valid = true;
      return;
    }
    // tool centre for radial pushes
    const ctr = _c.set(0, 0, 0);
    for (let i = 0; i < n; i++) ctr.add(d.cur[i]);
    ctr.multiplyScalar(1 / n);
    let cnt = 0;
    d.at.set(0, 0, 0);
    for (let s = 0; s < n; s++) {
      const P = d.cur[s];
      const i = Math.round(t.gx(P.x)), j = Math.round(t.gz(P.z));
      if (i < 1 || j < 1 || i >= N || j >= N) continue;
      const k = j * W + i;
      const h = t.h[k];
      if (P.y >= h - 0.004) continue;
      const lo = t.loose[k];
      if (lo < 0.002) continue;
      const nat = h - lo;
      const vx = (P.x - d.prev[s].x) / dt, vz = (P.z - d.prev[s].z) / dt;
      const vy = (P.y - d.prev[s].y) / dt;
      // pressed straight down (the back of the bucket tamping, a plate) the loose layer doesn't
      // get out of the way: it is squeezed back towards bank density, as far as it will go
      if (vy < -0.03 && -vy > 1.2 * Math.hypot(vx, vz)) {
        const sh = t.shrink(k);
        const x = Math.min(lo, (h - P.y) / Math.max(0.05, sh));
        if (x > 0.001) {
          t.loose[k] = lo - x;
          t.h[k] = h - x * sh;
          t.dist[k] = 255;
          t.stats.compacted += x * cell * cell;
          t.press(k, Math.min(0.2, 0.05 + x * 2));
          this._touch(i, j);
          d.force.y += 60000 * x * sh * Math.sqrt(d.area);
          d.at.add(P);
          cnt++;
        }
        continue;
      }
      const newH = Math.max(P.y, nat);
      const dh = h - newH;
      if (dh < 0.002) continue;
      let sp = Math.hypot(vx, vz);
      let ux, uz;
      if (sp > 0.06) { ux = vx / sp; uz = vz / sp; }
      else {
        ux = P.x - ctr.x; uz = P.z - ctr.z;
        const l = Math.hypot(ux, uz);
        if (l < 1e-4) { ux = 1; uz = 0; } else { ux /= l; uz /= l; }
        sp = 0.06;
      }
      const vol = dh * cell * cell;
      const type = t.ltype[k];
      t.h[k] = newH;
      t.loose[k] = lo - dh;
      t.dist[k] = 255;
      this._touch(i, j);
      const push = 0.32 + Math.min(0.3, sp * 0.15);
      const tx = P.x + ux * push, tz = P.z + uz * push;
      if (t.inside(tx, tz, 2)) this._addLoose(tx, tz, vol, type);
      // resistance proportional to the displaced section
      const f = 35000 * dh * Math.sqrt(d.area);
      d.force.x -= ux * f; d.force.z -= uz * f;
      d.at.add(P);
      cnt++;
    }
    if (cnt) {
      d.at.multiplyScalar(1 / cnt);
      d.n = cnt;
      if (d === this.bladeDisp) this.fx.dozer = Math.max(this.fx.dozer, Math.min(1, cnt / 12));
    }
    for (let i = 0; i < n; i++) d.prev[i].copy(d.cur[i]);
  }

  // what the eye sees of the cut: lumps tumbling in over the teeth, a little dust off dry ground
  _scoopFx(take, parts, removed) {
    const m = this.ex.rig.tool.meta, R = this.ex.rig.tool.R, fl = this.inflow;
    if (fl) {
      this._inflowAcc += take * (260 / Math.max(0.6, R * R));
      const cols = this.env.soilColors;
      let n = 0;
      while (this._inflowAcc >= 1 && n++ < 4) {
        this._inflowAcc -= 1;
        // which kind of lump: by what the cut took
        let r = Math.random() * removed, ty = 0;
        for (let i = 0; i < 4; i++) { r -= parts[i]; if (r <= 0) { ty = i; break; } }
        const c = cols ? cols[ty] : [0.3, 0.22, 0.14], k = 0.75 + Math.random() * 0.45;
        const x = (Math.random() - 0.5) * this.innerW * 0.85;
        const tip = m.tip, lip = this.mouth[1], ctr = this.centroid;
        const from = _s1.set(x, tip[1] * 0.6 + lip[1] * 0.4, -(tip[0] * 0.6 + lip[0] * 0.4));
        const f = 0.45 + Math.random() * 0.5;
        const to = _s2.set(x * 0.8, lip[1] + (ctr[1] - lip[1]) * f, -(lip[0] + (ctr[0] - lip[0]) * f));
        // arc away from the bucket floor, towards the open mouth
        const up = _s3.set(0, this.mouth[0][1] - ctr[1], -(this.mouth[0][0] - ctr[0])).normalize();
        const sz = (0.028 + Math.random() * 0.045) * (0.6 + R * 0.4) * (ty === 2 ? 1.5 : 1);
        fl.spawn(from, to, up, sz, [c[0] * k, c[1] * k, c[2] * k], 0.22 + Math.random() * 0.22);
      }
      if (this._inflowAcc > 6) this._inflowAcc = 6;
    }
    // dust off dry cuts
    const D = this.env.dust, cu = this.cutters[0];
    if (D && cu && Math.random() < Math.min(0.5, take * 25)) D.puff(cu.at.x, cu.at.y + 0.25, cu.at.z, 0.45 + R * 0.25, 0.22, 0.45);
  }

  // after the bucket breaks out: bits stuck to the teeth and the outside drop off for a while
  _dribbleFx(dt) {
    if (this._dribble <= 0) return;
    this._dribble -= dt;
    const P = this.env.particles, cu = this.cutters[0];
    if (!P || !cu || cu.cutting || cu.engaged > 0.002) return;
    const tool = this.ex.rig.tool, m = tool.meta, R = tool.R;
    const g = this.t.heightAt(cu.at.x, cu.at.z);
    if (cu.at.y < g + 0.08) return;
    const rate = 14 * this._dribble * (0.5 + 0.5 * Math.min(1, this.fill));
    if (Math.random() > rate * dt) return;
    const lin = (c) => [Math.pow(c[0], 2.2) * 0.9, Math.pow(c[1], 2.2) * 0.9, Math.pow(c[2], 2.2) * 0.9];
    const col = lin(this._loadColor());
    // off the teeth, or down the side plates
    const onTeeth = Math.random() < 0.6;
    const x = onTeeth ? (Math.random() - 0.5) * tool.width : (Math.random() < 0.5 ? -1 : 1) * tool.width * 0.5;
    const pt = onTeeth ? m.tip : m.path[(Math.random() * m.path.length) | 0];
    const p = tool.group.localToWorld(_s1.set(x, pt[1], -pt[0]));
    const v = _s2.copy(cu.motion).multiplyScalar(0.6 / Math.max(dt, 1e-3));
    P.emit(p, v, 0, 0, 1, 0.02, { color: col, size: (0.012 + Math.random() * 0.022) * (0.7 + R * 0.3) });
  }

  // ---------------------------------------------------------------- bucket payload
  // what the bucket can still take in while the edge cuts: up to its rated heaped capacity, and
  // nothing while the load is already running out over the top (a full bucket doesn't keep
  // swallowing soil only to spill it again)
  _room() {
    if ((this._qS || 0) > 0.06 * this.capacity) return 0;
    return Math.max(0, (this.capHeap || this.capacity * 1.18) - this.loadVolume());
  }

  _payload(dt) {
    const ex = this.ex, tool = ex.rig.tool, t = this.t, m = tool.meta;
    const iw = this.innerW;
    if ((this.env.grainMul || 1) !== this._grainMul) this._makeGrains();
    const bg = this.grains;
    tool.group.getWorldQuaternion(_q);
    _qi.copy(_q).invert();
    const up = _a.set(0, 1, 0).applyQuaternion(_qi);
    let nu = -up.z, nv = up.y;
    const nl = Math.hypot(nu, nv) || 1;
    nu /= nl; nv /= nl;
    // what the grains feel: gravity, less the bucket's own acceleration (swing it round or jerk it
    // up and the load is thrown against the shell), in the bucket's own frame
    tool.group.getWorldPosition(_pg0);
    const pv = this._pvel || (this._pvel = { p: _pg0.clone(), v: V(), a: V(), ok: false });
    const idt = 1 / Math.max(dt, 1e-3);
    const vNow = _pg1.copy(_pg0).sub(pv.p).multiplyScalar(idt);
    if (vNow.lengthSq() > 400) { pv.ok = false; vNow.set(0, 0, 0); } // moved, not driven there
    if (pv.ok) pv.a.lerp(_pg2.copy(vNow).sub(pv.v).multiplyScalar(idt).clampLength(0, 15), Math.min(1, dt * 10));
    else pv.a.set(0, 0, 0);
    pv.p.copy(_pg0); pv.v.copy(vNow); pv.ok = true;
    const gL = _pg2.set(-pv.a.x, -9.81 - pv.a.y, -pv.a.z).applyQuaternion(_qi);
    // as many grains as there is load (what is waiting to pour out doesn't count): new ones come in
    // over the cutting edge, and what left some other way goes off the top
    const V0 = this.loadVolume();
    const want = Math.max(0, V0 - this._spBuf) / bg.vg;
    if (want > bg.n + 0.6) bg.spawn(Math.min(Math.ceil(want - bg.n - 0.4), Math.max(2, Math.round(bg.N * 0.05))), this._grainIn, 0.4);
    else if (want < bg.n - 0.6) bg.removeTop(Math.floor(bg.n - want + 0.4), nu, nv);
    // friction between grains: from how steep this ground stands, stickier with clay, looser with
    // gravel; wet clay and soil cling, wet sand and gravel run
    const Vt = V0 || 1;
    const soilR = this.load[0] / Vt, clayR = this.load[1] / Vt, rubR = this.load[2] / Vt, gravR = this.load[3] / Vt;
    const wet = this.env.wet || 0, fines = soilR + clayR;
    const mu0 = Math.tan(((t.strata.reposeLoose || 37) * Math.PI) / 180) * 0.8;
    const mu = clamp(mu0 * (1 + 0.5 * clayR + 0.2 * rubR - 0.2 * gravR) * (1 + wet * (0.5 * fines - 0.35 * (1 - fines))), 0.2, 1.1);
    // the uncut ground just outside the mouth: where it stands, nothing gets out past it
    const blk = this._blk || (this._blk = new Uint8Array(8));
    const r = bg.r, m0 = bg.m0, m1 = bg.m1, mn = bg.mn;
    for (let k = 0; k < blk.length; k++) {
      const f = (k + 0.5) / blk.length;
      const u = m0[0] + (m1[0] - m0[0]) * f + mn[0] * 1.5 * r, v = m0[1] + (m1[1] - m0[1]) * f + mn[1] * 1.5 * r;
      const w = tool.group.localToWorld(_b.set(0, v, -u));
      blk[k] = w.y < t.heightAt(w.x, w.z) - 0.01 ? 1 : 0;
    }
    // while soil is streaming in over the edge it packs the load against the shell: nothing gets
    // back out against the cut. Only while it really comes in: an edge resting on or scraping the
    // ground holds nothing in
    // The whole mouth only while the bucket is driven mouth-first into the soil (the cut is rammed
    // in against the load); otherwise the stream only plugs the part of the mouth at the teeth
    this._takeT = this.fx.scoop > 1e-5 ? 0.25 : Math.max(0, (this._takeT || 0) - dt);
    const cu = this.cutters[0];
    if (this._takeT > 0 && this.shake < 0.05 && cu) {
      const ml = cu.motion.length();
      const mL = ml > 1e-5 ? _e.copy(cu.motion).applyQuaternion(_qi) : null;
      const ram = mL ? (-mL.z * mn[0] + mL.y * mn[1]) / ml : 0; // motion along the mouth's outward normal
      if (ram < -0.35) blk.fill(1); // moving into the soil the mouth faces: the soil comes at it
      else {
        const nb = blk.length, atM0 = this._grainIn === this.mouth[0];
        for (let k = 0; k < nb; k++) if ((atM0 ? k : nb - 1 - k) < nb * 0.3) blk[k] = 1;
      }
    }
    bg.step(dt, -gL.z, gL.y, mu, this.shake, blk);
    // grains that got out: their share of the load leaves over the lip, eased into a steady stream
    const ne = bg.exits.length;
    if (ne) {
      const vol = Math.max(0, V0 - this._spBuf) * ne / (bg.n + ne);
      let su = 0, sv = 0, svu = 0, svv = 0;
      for (const e of bg.exits) { su += e[0]; sv += e[1]; svu += e[2]; svv += e[3]; }
      const sp = this._spAt2 || (this._spAt2 = [su / ne, sv / ne]);
      const kb = this._spBuf > 1e-6 ? 0.3 : 1;
      sp[0] += (su / ne - sp[0]) * kb; sp[1] += (sv / ne - sp[1]) * kb;
      const gvl = this._spGv || (this._spGv = [0, 0]);
      gvl[0] = svu / ne; gvl[1] = svv / ne;
      const gl = Math.hypot(gvl[0], gvl[1]);
      if (gl > 1.5) { gvl[0] *= 1.5 / gl; gvl[1] *= 1.5 / gl; }
      this._spBuf += vol;
      this._qS += (vol * idt - this._qS) * Math.min(1, dt * 6);
    } else this._qS *= Math.max(0, 1 - dt * 3);
    // what is left once nothing but a grain's worth is in it slides out when the mouth turns down
    if (bg.n === 0 && V0 - this._spBuf > 1e-6 && mn[0] * nu + mn[1] * nv < 0.1) {
      this._spBuf = V0;
      if (!this._spAt2) this._spAt2 = [(m0[0] + m1[0]) / 2, (m0[1] + m1[1]) / 2];
      this._spGv = [mn[0] * 0.5, mn[1] * 0.5];
    }
    this._spBuf = Math.min(this._spBuf, V0);
    const vel = _c.copy(pv.v);
    if (this._spBuf > 1e-6) {
      const rate = Math.min(this._spBuf, Math.max(this._qS * dt, this._spBuf * Math.min(1, dt * 8)));
      const sp = this._spAt2, gv = this._spGv || [0, 0];
      const spW = tool.group.localToWorld(_d.set(0, sp[1], -sp[0]));
      const sv = _e.set(0, gv[1], -gv[0]).applyQuaternion(_q);
      const svel = _f.copy(pv.v).clampLength(0, 4).add(sv);
      const clay = clayR;
      const cohesion = clamp(clay * 0.45 * (this.env.sticky ?? 1), 0, 0.6) * (1 - this.shake);
      const Q = this._qS;
      const head = Math.pow(Q / (1.94 * iw), 2 / 3);
      this._spill(rate, spW, svel, mn, { Q, head, upx: up.x, sp, clay, cohesion });
      this._spBuf = Math.max(0, this._spBuf - rate);
    } else this._pouring = false;
    // riddle bucket: fines fall through the ribs
    if (m.sieve) {
      const fines = this.load[0] + this.load[1];
      if (fines > 1e-4) {
        const agit = 0.1 + 2.2 * this.shake + Math.min(1.5, vel.length() * 0.4);
        const dv = Math.min(fines, fines * agit * dt);
        const low = this._lowestShell();
        if (low && low.y > t.heightAt(low.x, low.z) + 0.02) {
          const f0 = this.load[0] / fines;
          this.load[0] -= dv * f0; this.load[1] -= dv * (1 - f0);
          if (this.env.particles) this.env.particles.emit(low, _rv.set(vel.x * 0.5, -0.5, vel.z * 0.5), dv, f0 > 0.5 ? LOOSE_SOIL : LOOSE_SUB, Math.max(1, Math.min(4, Math.round(dv / 0.0008))), 0.25 * tool.width);
        }
      }
    }
    for (let i = 0; i < 4; i++) if (this.load[i] < 1e-6) this.load[i] = 0;
    if (this.loadVolume() < 1e-6) { bg.clear(); this._spBuf = 0; }
    const Vn = this.loadVolume();
    this.fill = this.capacity > 0 ? Vn / this.capacity : 0;
    if (this._loadMat && Vn > 0) {
      const mx = this._loadMat.userData.uniforms.uMix.value;
      mx.set(this.load[0] / Vn, this.load[1] / Vn, (this.load[2] + this.load[3]) / Vn);
    }
    this.grainSurf.update(this._loadColor());
  }

  _makeGrains() {
    const tool = this.ex.rig.tool, m = tool.meta;
    if (this.grainSurf) this.grainSurf.dispose();
    const gm = this.env.grainMul || 1;
    this._grainMul = gm;
    this.grains = new BucketGrains(this.interior, this.mouth, this.capacity, gm);
    // the load looks like the ground it came out of
    if (this.env.terrainMat && !this._loadMat) this._loadMat = markShared(createLoadMaterial(this.env.terrainMat));
    this.grainSurf = new GrainSurface(tool.group, this._loadMat || getFillMaterial(), this.grains, this.innerW, tool.R);
    // new grains come in over the cutting edge: the corner of the mouth at the teeth
    const tp = m.tip, a = this.mouth[0], b = this.mouth[1];
    this._grainIn = Math.hypot(a[0] - tp[0], a[1] - tp[1]) < Math.hypot(b[0] - tp[0], b[1] - tp[1]) ? a : b;
    this._spBuf = 0; this._qS = 0;
  }

  _loadColor() {
    const cols = this.env.soilColors;
    const out = [0, 0, 0];
    const V0 = this.loadVolume() || 1;
    for (let i = 0; i < 4; i++) {
      const w = this.load[i] / V0;
      const c = cols ? cols[i] : [0.3, 0.22, 0.14];
      out[0] += c[0] * w; out[1] += c[1] * w; out[2] += c[2] * w;
    }
    return out;
  }

  _lowestShell() {
    const d = this.displacers[0];
    if (!d || !d.valid) return null;
    let best = null;
    for (const p of d.cur) if (!best || p.y < best.y) best = p;
    return best ? _d.copy(best) : null;
  }

  // what runs out over the lip: a falling curtain of soil (rubble tumbles out as lumps)
  _spill(vol, at, vel, mouthN, o = null) {
    const V0 = this.loadVolume();
    if (V0 <= 0) return;
    at = _spAt.copy(at); vel = _spVel.copy(vel);
    vol = Math.min(vol, V0);
    const tool = this.ex.rig.tool;
    const f = 1 - vol / V0;
    // spill proportionally from every type
    const types = this._spillT || (this._spillT = [0, 0, 0, 0]);
    for (let i = 0; i < 4; i++) { types[i] = this.load[i] * (1 - f); this.load[i] *= f; }
    this.fx.spill = Math.max(this.fx.spill, Math.min(1, vol / Math.max(0.01, this.capacity) * 20));
    const P = this.env.particles, S = this.env.stream;
    if (!P && !S) {
      for (let i = 0; i < 4; i++) if (types[i] > 0) this.t.deposit(at.x, at.z, types[i], i, 0.4);
      return;
    }
    const M = tool.group.matrixWorld;
    // outward along the mouth normal, and across the lip (world)
    const n = _a.set(0, mouthN[1], -mouthN[0]).transformDirection(M);
    const R = tool.R, iw = this.innerW;
    // a curtain needs a steady lip: flung off a bucket that is being whipped round, or spilt
    // right at the ground, it comes off as lumps
    const lowLip = at.y - this.t.heightAt(at.x, at.z) < 0.3;
    const whipped = vel.lengthSq() > 3.2 * 3.2;
    // a curtain only for a real pour: a grain or two trickling off the lip drops as clods
    if (S && o && (o.Q > 0.03 || (this._pouring && o.Q > 0.01)) && !lowLip && !whipped) {
      this._pouring = o.Q > 0.003;
      // a trickle runs off the middle of the lip (or its low corner, tilted sideways); a full
      // pour spreads the whole width
      const fw = clamp(0.22 + 0.78 * Math.sqrt(o.Q / (1.3 * iw)), 0.22, 1);
      const sideT = smoothstep(0.04, 0.3, Math.abs(o.upx));
      const xc = -Math.sign(o.upx) * (iw / 2) * (1 - fw) * sideT;
      const w = Math.max(0.06, iw * fw * 0.94 * (1 - 0.35 * sideT));
      const vOut = 0.25 + 0.45 * Math.sqrt(9.81 * o.head);
      const thick = clamp(o.Q / Math.max(0.05, w * (vOut + 0.4)), 0.025, 0.55);
      const ax = _e.set(1, 0, 0).transformDirection(M);
      // from the lip, a little out over it
      const p0 = tool.group.localToWorld(_f.set(xc, o.sp[1], -o.sp[0])).addScaledVector(n, Math.min(0.06, thick * 0.5));
      // thrown with the lip (a bucket rolled out briskly flings it a little way)
      const v = _g.copy(vel).multiplyScalar(0.85).clampLength(0, 1.8).addScaledVector(n, vOut);
      const lump = clamp(0.15 + o.clay * 0.7 + o.cohesion, 0, 1);
      if (types[2] > 1e-6 && P) this._lumps(types[2], 2, p0, v, ax, w, R);
      const vs = this._pourV || (this._pourV = [0, 0, 0, 0]);
      vs[0] = types[0]; vs[1] = types[1]; vs[2] = 0; vs[3] = types[3];
      if (vs[0] + vs[1] + vs[3] > 1e-8) S.pour(this, p0.x, p0.y, p0.z, v.x, v.y, v.z, ax, w, thick, vs, lump);
      // a few clods ride the edges of the curtain; clay comes away in more and bigger lumps
      if (P && Math.random() < Math.min(0.95, (o.Q * 1.6 + lump * 0.25) * (this.env.grainMul || 1))) {
        const k = (Math.random() - 0.5) * w;
        const cp = _s1.copy(p0).addScaledVector(ax, k);
        const cv = _s2.copy(v).addScaledVector(ax, (Math.random() - 0.5) * 0.5).addScaledVector(n, Math.random() * 0.3);
        const col = this._loadColor();
        const sz = (0.012 + Math.random() * 0.022) * (0.75 + R * 0.25) * (1 + lump);
        P.emit(cp, cv, 0, 0, 1, 0.02, { color: [Math.pow(col[0], 2.2) * 0.85, Math.pow(col[1], 2.2) * 0.85, Math.pow(col[2], 2.2) * 0.85], size: sz });
      }
      return;
    }
    this._pouring = false;
    // more physics quality: the spill breaks into more, smaller grains
    const gm = this.env.grainMul || 1;
    const clod = (0.0035 * R * R * R + 0.0002) / gm;
    for (let i = 0; i < 4; i++) {
      const dv = types[i];
      if (dv < 1e-6) continue;
      const cnt = Math.max(1, Math.min(Math.round(3 * gm), Math.round(dv / clod)));
      for (let c = 0; c < cnt; c++) {
        const p = tool.group.localToWorld(_b.set((Math.random() - 0.5) * iw * 0.85, 0, 0)).sub(tool.group.getWorldPosition(_spT)).add(at);
        const v = _d.copy(vel).multiplyScalar(0.8).addScaledVector(n, 0.35 + Math.random() * 0.4);
        P.emit(p, v, dv / cnt, i, 1, 0.06 * R);
      }
    }
    if (this.env.dust && Math.random() < vol * 12) this.env.dust.puff(at.x, at.y - 0.5, at.z, 0.6 + R * 0.4, 0.22, -0.3);
  }

  // broken rock tumbles out as separate lumps carrying the volume
  _lumps(vol, type, p0, v, ax, w, R) {
    const P = this.env.particles;
    const gm = this.env.grainMul || 1;
    const clod = (0.0035 * R * R * R + 0.0002) / gm;
    const cnt = Math.max(1, Math.min(Math.round(5 * gm), Math.round(vol / clod)));
    for (let c = 0; c < cnt; c++) {
      const p = _b.copy(p0).addScaledVector(ax, (Math.random() - 0.5) * w);
      const vv = _d.copy(v).addScaledVector(ax, (Math.random() - 0.5) * 0.4);
      P.emit(p, vv, vol / cnt, type, 1, 0.04 * R);
    }
  }

  // ---------------------------------------------------------------- auger / compactor / pendulum
  _drill(dt) {
    const tool = this.ex.rig.tool, t = this.t, s = this.ex.spec.s;
    const m = tool.meta;
    const spin = Math.abs(this.augerSpin);
    this.fx.auger = Math.min(1, spin / 7);
    const tip = tool.spin.localToWorld(_a.copy(m.tipLocal));
    const h = t.heightAt(tip.x, tip.z);
    const r = m.diam / 2;
    const cap = Math.PI * r * r * m.flight * 0.55;
    if (spin > 0.8 && tip.y < h + 0.05) {
      const out = this._resetOut();
      // feed rate limited by spin and ground hardness
      const k = clamp(Math.round(t.gz(tip.z)), 0, t.N) * (t.N + 1) + clamp(Math.round(t.gx(tip.x)), 0, t.N);
      const hard = Math.max(0.3, t.hardnessAt(k, tip.y));
      const target = Math.max(tip.y - 0.03, h - (0.35 * (spin / 7)) / hard * dt);
      const v = t.excavateDisc(tip.x, tip.z, r, target, out);
      if (v > 0) {
        this.flight += v;
        t.stats.dug += out.bank;
        this.fx.cut = Math.max(this.fx.cut, 0.6);
      }
      if (out.hitRock) this.fx.rock = 1;
    }
    // spoil spins off the flights: when full, or when lifted out while spinning
    const above = tip.y > h + 0.1;
    if (this.flight > 0 && (this.flight > cap || (above && spin > 1.5))) {
      const dv = above ? Math.min(this.flight, this.flight * 3 * dt + 0.002) : this.flight - cap;
      this.flight -= dv;
      const P = this.env.particles;
      const ang = Math.random() * Math.PI * 2;
      const gy = t.heightAt(tip.x, tip.z);
      const p = _b.set(tip.x + Math.cos(ang) * r, Math.max(gy + 0.15, Math.min(tip.y + m.flight * 0.6, gy + 1.2)), tip.z + Math.sin(ang) * r);
      const v = _c.set(Math.cos(ang) * (1 + spin * 0.25), 0.4, Math.sin(ang) * (1 + spin * 0.25));
      if (P) P.emit(p, v, dv, LOOSE_SUB, Math.max(1, Math.min(4, Math.round(dv / 0.001))), 0.05);
      else t.deposit(p.x, p.z, dv, LOOSE_SUB, 0.4);
    }
    void s; void dt;
  }

  _compact(dt) {
    const tool = this.ex.rig.tool, t = this.t;
    if (tool.variant === 'wheel') {
      // the feet knead the fill under the machine's weight: pressed down, and more as it rolls
      this.fx.vibe = 0;
      const pressed = this.ex.probes.some((p) => p.kind === 'tool' && p.on);
      if (!pressed) return;
      const m = tool.meta, A = tool.group.localToWorld(_a.set(0, 0, -m.axleU));
      const roll = Math.min(1, this._wheelMove / Math.max(1e-4, dt) / 0.4);
      t.compact(A.x, A.z, m.plateW * 0.6, Math.min(1, dt * (0.35 + 1.2 * roll)), 0.6);
      if (this.env.dust && roll > 0.3 && Math.random() < dt * 3) this.env.dust.puff(A.x, A.y - m.wheelR, A.z, 0.4, 0.2, 0.3);
      return;
    }
    this.fx.vibe = this.vibeOn ? 1 : 0;
    if (!this.vibeOn) return;
    const d = this.displacers[0];
    if (!d || !d.valid) return;
    let pressed = 0;
    for (const p of this.ex.probes) if (p.kind === 'tool' && p.on) pressed++;
    if (!pressed) return;
    const m = tool.meta;
    const c = tool.group.localToWorld(_a.set(0, 0, -tool.R));
    t.compact(c.x, c.z, Math.max(m.plateW, m.plateL) * 0.55, Math.min(1, 1.4 * dt), 1);
    if (this.env.dust && Math.random() < dt * 6) this.env.dust.puff(c.x, c.y, c.z, 0.5, 0.25, 0.3);
  }

  _pendulum(dt) {
    // hanging tools swing when the arm accelerates
    const tool = this.ex.rig.tool;
    const pivot = tool.hang.parent.localToWorld(_a.copy(tool.hang.position));
    const [p1, p2] = this._hangP;
    if (this._hangInit < 2) { p2.copy(p1); p1.copy(pivot); this._hangInit++; return; }
    const ax = (pivot.x - 2 * p1.x + p2.x) / (dt * dt), az = (pivot.z - 2 * p1.z + p2.z) / (dt * dt);
    p2.copy(p1); p1.copy(pivot);
    const L = Math.max(0.6, (tool.R || 1) * 0.6);
    const w2 = 9.81 / L;
    const hs = this.hangSwing, hv = this._hangVel;
    const damping = tool.kind === 'auger' ? 3.5 : 1.2;
    hv.x += (-w2 * hs.x - damping * hv.x - clamp(ax, -30, 30) / L) * dt;
    hv.z += (-w2 * hs.z - damping * hv.z - clamp(az, -30, 30) / L) * dt;
    hs.x = clamp(hs.x + hv.x * dt, -0.6, 0.6);
    hs.z = clamp(hs.z + hv.z * dt, -0.6, 0.6);
    // touching the ground damps the swing hard
    if (this.ex.probes.some((p) => p.on && p.kind === 'tool')) { hv.multiplyScalar(0.8); hs.multiplyScalar(0.97); }
  }

  serialize() { return { load: this.load.slice(), flight: this.flight }; }
  restore(d) { if (d.load) this.load = d.load.slice(); this.flight = d.flight || 0; }
  dispose() {
    if (this.grainSurf) this.grainSurf.dispose();
    if (this._loadMat) this._loadMat.dispose();
    if (this.sling) { this.sling.dispose(); this.sling = null; }
  }
}

// barycentric height of triangle (a,b,c) at (x,z), +inf when outside
function triY(a, b, c, x, z) {
  const v0x = b.x - a.x, v0z = b.z - a.z, v1x = c.x - a.x, v1z = c.z - a.z;
  const den = v0x * v1z - v1x * v0z;
  if (Math.abs(den) < 1e-8) return Infinity;
  const px = x - a.x, pz = z - a.z;
  const u = (px * v1z - v1x * pz) / den;
  const v = (v0x * pz - px * v0z) / den;
  const e = -0.02;
  if (u < e || v < e || u + v > 1 - e) return Infinity;
  return a.y + (b.y - a.y) * u + (c.y - a.y) * v;
}
// height along segment a-b at (x,z) if within `rad` of the segment (XZ), else +inf
function segY(a, b, x, z, rad) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const L2 = dx * dx + dz * dz;
  let u = L2 > 1e-9 ? ((x - a.x) * dx + (z - a.z) * dz) / L2 : 0;
  u = clamp(u, 0, 1);
  const px = a.x + dx * u, pz = a.z + dz * u;
  if ((x - px) ** 2 + (z - pz) ** 2 > rad * rad) return Infinity;
  return a.y + (b.y - a.y) * u;
}
