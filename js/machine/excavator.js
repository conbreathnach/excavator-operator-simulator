// Excavator simulation: hydraulics (flow sharing, cylinder speeds, cushioning, stall), swing
// with inertia, a rigid-body base resting on the deformable terrain through its two tracks
// (spring contacts + stick/slip friction against the belt speed, so the machine can be
// lifted, tipped and walked with the bucket), contact probes on the house, arm and tools,
// and the coupling between contact loads and the hydraulics (stall / relief).
import * as THREE from 'three';
import { disposeTree } from '../gfx/dispose.js';
import { ExcavatorRig } from './rig.js';
import { excavatorById, LIVERIES, defaultLoadout, configureSpec } from './specs.js';
import { clamp, damp } from '../core/util.js';
import { ToolWork, TRACK_SINK, WEAR } from './toolwork.js';
import { Lamps } from './lamps.js';
import { GradeScreen } from './gradeScreen.js';
import { CabRain } from './cabRain.js';

const GRAV = 9.81;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const _n = V(), _t = V(), _l = V(), _f = V(), _r = V(), _vp = V(), _arm = V(), _tmp = V(), _tmp2 = V();
const _F = V(), _T = V(), _com = V(), _fwd = V(), _vc = V();
const _pw = V(), _pv = V(), _pj = V(), _pt = V(), _po = V(), _pk = V(), _pk2 = V();
const _sn = { x: 0, y: 1, z: 0, item: null };
const _q1 = new THREE.Quaternion(), _qInv = new THREE.Quaternion();
const _m1 = new THREE.Matrix4();
const _m2 = new THREE.Matrix4(), _m3 = new THREE.Matrix4();
// height of a [u, v] profile (sorted by u) at u, or null outside it
function profAt(pr, u) {
  if (!pr || pr.length < 2) return null;
  for (let i = 1; i < pr.length; i++) {
    const a = pr[i - 1], c = pr[i];
    const lo = Math.min(a[0], c[0]), hi = Math.max(a[0], c[0]);
    if (u >= lo && u <= hi) return hi - lo < 1e-9 ? a[1] : a[1] + (c[1] - a[1]) * (u - a[0]) / (c[0] - a[0]);
  }
  return null;
}
const CHAIN = ['swing', 'boom', 'stick', 'bucket'];
// how strongly each joint's oil column lets the arm nod past a hard stop
const FLEX_GAIN = { boom: 0.9, stick: 0.5, swing: 0.35 };
// The ground springs under the tracks are several times softer than firm ground (so the contact
// solver stays stable), which would let the arm's reactions rock the machine several times too
// far; this brings a hard stop of a loaded boom back to the degree or two a real machine gives.
const REACT_GAIN = 0.5;
// how hard the end-of-stroke cushions slow each joint (rad/s², for the 22 t machine; smaller is quicker)
const CUSHION_DECEL = { boom: 1.3, stick: 2.0, bucket: 4.0 };

export class Excavator {
  constructor(env, opts) {
    this.env = env;
    const spec = (this.spec = configureSpec({ ...excavatorById(opts.machine) }, opts.loadout || {}));
    this.livery = LIVERIES.find((l) => l.id === opts.livery) || LIVERIES[0];
    const lo = opts.loadout || defaultLoadout(spec);
    this.rig = new ExcavatorRig(spec, this.livery, lo);
    this.arm = this.rig.arm;
    this.root = this.rig.root;
    env.scene.add(this.root);
    const arm = this.arm;
    this.q = { swing: 0, boom: 0.3, stick: -1.75, bucket: -0.9, offset: 0, blade: 0.3, outrig: 0, tgrip: 0, tilt: 0, rotate: 0, thumb: 0.1, grip: 0.7, hammer: 0, augerAngle: 0, vibe: 0, rotorAngle: 0, wheelAngle: 0 };
    this.qd = { swing: 0, boom: 0, stick: 0, bucket: 0, offset: 0, blade: 0, outrig: 0, tilt: 0, rotate: 0, thumb: 0, grip: 0 };
    this.cmdDir = { swing: 0, boom: 0, stick: 0, bucket: 0 };
    this.limits = {
      boom: [arm.boomMin, arm.boomMax], stick: [arm.stickMin, arm.stickMax], bucket: [arm.bucketMin, arm.bucketMax],
      offset: spec.boom.swing ? spec.boom.swing : [0, 0], blade: [-0.32, 0.5], tilt: [-0.7, 0.7], outrig: [0, 1],
    };
    // full-range cylinder times at full flow (s): [joint angle increasing, decreasing]
    const k = 1 / (spec.speed.cyl || 1);
    const times = { boom: [2.9 * k, 2.3 * k], stick: [2.7 * k, 3.0 * k], bucket: [1.8 * k, 2.5 * k] };
    const rng = { boom: arm.boomCylRange, stick: arm.stickCylRange, bucket: arm.bucketCylRange };
    this.cylSpeed = {};
    for (const j of ['boom', 'stick', 'bucket']) this.cylSpeed[j] = [(rng[j][1] - rng[j][0]) / times[j][0], (rng[j][1] - rng[j][0]) / times[j][1]];
    // ---- base rigid body (reference point: undercarriage centre at track-bottom level)
    this.mass = spec.mass * 1000;
    this.totalMass = this.mass;
    this.p = V(); this.R = new THREE.Quaternion(); this.v = V(); this.w = V();
    this.com = V();
    this.belt = [0, 0];
    this.steer = 0; // front axle (wheeled machines)
    this.trackOff = [0, 0];
    this.speedHigh = false;
    const T = spec.track, s = spec.s, M = this.mass;
    const L = T.length, Wd = T.gauge + T.shoe, H = 2.6 * s;
    this.Ib = V((M / 12) * (H * H + L * L) * 1.5, (M / 12) * (L * L + Wd * Wd) * 1.9, (M / 12) * (Wd * Wd + H * H) * 1.25);
    // track contact points (base frame), 7 per side; on wheels two under each twin tyre set
    // (the front ones steer) and one under each outrigger pad
    const fp = this.rig.model.track.footprint;
    this.contacts = [];
    const mk = (side, x, y, z, extra) => this.contacts.push({ side, pb: V(x, y, z), dt: 0, dl: 0, fn: 0, on: false, wx: 0, wz: 0, lastK: -1, ...extra });
    const Wl = spec.wheels;
    if (Wl) {
      for (const z of [-Wl.wb / 2, Wl.wb / 2])
        for (const side of [0, 1])
          for (const dz of [-0.12 * s, 0.12 * s]) mk(side, (side === 0 ? -1 : 1) * Wl.gauge / 2, 0, z + dz, { steer: z < 0 });
      for (const side of [0, 1]) mk(side, 0, 0, 0, { out: side === 0 ? -1 : 1 });
    } else {
      const nC = 7;
      for (const side of [0, 1]) {
        const x = (side === 0 ? -1 : 1) * T.gauge / 2;
        for (let i = 0; i < nC; i++) mk(side, x, 0, fp.zI + (fp.zS - fp.zI) * (i / (nC - 1)));
      }
    }
    const W = M * GRAV, nAll = Wl ? 8 : this.contacts.length;
    // nonlinear ground spring: ~1.5 cm static sink when all points carry the weight, and firm
    // beneath: once a few rollers carry the whole machine (a load out front, about to tip) the
    // ground under them packs hard instead of letting the machine lean on and tip early
    this.kn1 = 3.87 * W * (14 / nAll);
    this.kn2 = 59.6 * W * (14 / nAll);
    this.kn3 = 7000 * W * (14 / nAll);
    this.dHard = 0.03;
    this.cn = 2 * 0.75 * Math.sqrt(this.kn1 * 2.2 * (M / nAll));
    this.ks = (0.7 * W / nAll) / 0.008;
    this.cs = 2 * 0.6 * Math.sqrt(this.ks * (M / nAll));
    this.mu = { long: 0.75, lat: 0.62 };
    if (Wl) {
      // tyres: a softer, springier footing than steel tracks
      this.kn1 *= 0.45; this.kn2 *= 0.45;
      this.cn = 2 * 0.6 * Math.sqrt(this.kn1 * 2.2 * (M / nAll));
      this.mu = { long: 0.8, lat: 0.7 };
    }
    // probe contact: a single probe can carry the whole machine at ~5 cm
    this.kp = W / 0.05;
    this.cp = 2 * 0.6 * Math.sqrt(this.kp * M * 0.25);
    this.engine = { rpm: 900, target: 900, idleTimer: 0, load: 0, running: true, crank: 0, autoIdle: true, hours: 0, fuel: 1, sag: 0, smoke: 0 };
    // weight: the main spools lag the levers, the joints speed up and slow down only as fast as
    // the cylinders can move the arm's inertia, the arm flexes on its oil columns, and whatever
    // the arm and house do pushes back on the undercarriage
    this.spool = { boom: 0, stick: 0, bucket: 0 };
    this.flex = { boom: 0, stick: 0, swing: 0 };
    this.flexV = { boom: 0, stick: 0, swing: 0 };
    this._flexDrive = { boom: 0, stick: 0, swing: 0 };
    this._qdPrev = { boom: 0, stick: 0, swing: 0 };
    this.jointI = { boom: 1, stick: 1, bucket: 1 };
    this._accB = V(); this._angB = V(); this._vPrev = V(); this._wPrev = V();
    this._react = null;
    this._toolHeld = 0;
    this.rpmIdle = 950;
    this.rpmWork = spec.klass === 'mini' ? 2300 : spec.klass === 'mass' ? 1800 : 1950;
    this.engine.rpm = this.rpmIdle;
    this.press = { boom: 0, stick: 0, bucket: 0, swing: 0 };
    this.stall = { boom: 1, stick: 1, bucket: 1, swing: 1 };
    this.tauExt = { swing: 0, boom: 0, stick: 0, bucket: 0, blade: 0, tilt: 0, thumb: 0 };
    this.tauPush = 0; // boom torque from what the arm is pushing on (not its own weight)
    this.extForces = [];
    this._Rinv = new THREE.Quaternion();
    this._iScale = 1;
    this._pcList = [];
    this.lights = false; this.beacon = true; this.horn = false;
    this.travelAlarm = 0;
    this.stats = { dist: 0, maxTilt: 0, dug: 0 };
    this.tilt = 0;
    this.lifted = 0;
    this.loadMoment = 0; // overturning moment of the attachment and its load / what holds the machine down: 1 tips it
    this.overload = false;
    this.flow = 0;
    this.speed = 0;
    this.hydroTemp = 40;
    this._marks = { t: 0, i0: 1e9, j0: 1e9, i1: -1, j1: -1 };
    this.work = new ToolWork(this, env);
    this.lamps = new Lamps(this);
    this.gradeScreen = new GradeScreen(this);
    this.cabRain = new CabRain(this);
    this._buildProbes();
    this.place(opts.x || 0, opts.z || 0, opts.yaw || 0);
  }

  get loadout() { return this.rig.loadout; }
  get tool() { return this.rig.tool; }

  setLoadout(lo) {
    this.work.dropLoad();
    this.rig.setLoadout(lo);
    this._houseBox = null;
    this._buildProbes();
    this.work.onToolChanged();
    this._settleDynamics();
    this._poseLocal();
    this._finishPose();
    if (this.env.physics && this.env.physics.ex === this) this.env.physics.setMachine(this);
  }

  // ------------------------------------------------------------------ probes
  _buildProbes() {
    const m = this.rig.model, s = this.spec.s, arm = this.arm;
    const P = (this.probes = []);
    const add = (obj, p, r, chain, kind, extra) => P.push({ obj, p: p.clone(), r, chain, kind, pb: V(), pbPrev: V(), vRel: V(), init: false, fAcc: V(), d: 0, on: false, hit: 0, nW: V(), rW: V(), vrW: V(), jt: V(), jn: 0, mn: 0, ...extra });
    // house: counterweight arc & front corners
    const hg = m.house.group, R = m.house.R, Wh = m.house.Wh;
    for (const a of [-0.9, -0.45, 0, 0.45, 0.9]) {
      const x = Math.sin(a) * R * 0.97, z = Math.cos(a) * R * 0.97;
      if (Math.abs(x) <= Wh / 2) add(hg, V(x, 0.25 * s, z), 0.12 * s, ['swing'], 'house');
    }
    for (const sx of [-1, 1]) add(hg, V(sx * Wh * 0.5, 0.2 * s, m.house.zFront + 0.2 * s), 0.1 * s, ['swing'], 'house');
    // counterweight top and cab roof: only meet structures (walls, cabins) when slewing or reversing
    for (const a of [-0.55, 0, 0.55]) add(hg, V(Math.sin(a) * R * 0.93, Math.max(0.5 * s, m.house.hoodY - 0.18 * s), Math.cos(a) * R * 0.93), 0.16 * s, ['swing'], 'houseHi');
    const cb = m.cab.box;
    for (const x of [cb.x0 + 0.1 * s, cb.x1 - 0.1 * s]) add(hg, V(x, cb.yr - 0.08 * s, cb.zf + 0.12 * s), 0.1 * s, ['swing'], 'houseHi');
    // undercarriage sides and idler ends against structures (the track contacts handle the ground)
    const T = this.spec.track, ur = Math.max(T.shoe * 0.55, T.height * 0.42);
    for (const sx of [-1, 1])
      for (let i = 0; i < 5; i++) add(m.under, V(sx * T.gauge / 2, T.height * 0.5, -T.length / 2 + ur * 0.85 + (T.length - ur * 1.7) * (i / 4)), ur, [], 'under');
    // boom underside & top
    const bt = m.boom.bot, tp = m.boom.top, N = bt.length - 1;
    for (const f of [0.35, 0.55, 0.75, 0.92]) {
      const i = Math.round(f * N);
      add(m.boom.group, V(0, bt[i][1] + 0.05 * s, -bt[i][0]), 0.14 * s, ['swing', 'boom'], 'arm');
      add(m.boom.group, V(0, tp[i][1] - 0.05 * s, -tp[i][0]), 0.14 * s, ['swing', 'boom'], 'arm');
    }
    // stick
    const hT = arm.stickH.tip, hR = arm.stickH.root;
    for (const f of [0.25, 0.5, 0.75, 0.95]) add(m.stick.group, V(0, -hT * 0.45, -arm.Ls * f), 0.12 * s, ['swing', 'boom', 'stick'], 'arm');
    for (const f of [0.3, 0.7]) add(m.stick.group, V(0, hR * 0.4, -arm.Ls * f), 0.12 * s, ['swing', 'boom', 'stick'], 'arm');
    add(m.stick.group, V(0, arm.E.y, -arm.E.x + 0.1 * s), 0.15 * s, ['swing', 'boom', 'stick'], 'arm');
    // dozer blade edge (right under the cutting edge, see ToolWork: the blade bears on the
    // ground pressed straight down, and works its way into it driven forward)
    if (m.blade) {
      const B = m.blade;
      for (const f of [-0.48, 0, 0.48]) add(B.pivot, V(f * B.width, -B.yPivot + TRACK_SINK + 0.04 * s, -(B.reach + 0.05 * s)), 0.04 * s, ['blade'], 'blade');
    }
    // attachments
    const tchain = this.rig.loadout.tilt ? ['swing', 'boom', 'stick', 'bucket', 'tilt'] : CHAIN;
    const tool = this.rig.tool;
    for (const part of this.rig.attachmentParts()) {
      if (!part.probes) continue;
      const isThumb = part === this.rig.thumb;
      const chain = isThumb ? ['swing', 'boom', 'stick', 'thumb'] : tchain;
      // the tool's first probe is its working point (breaker chisel, auger tip...): marked so the tool
      // code finds it whatever the coupler and tiltrotator in front of it add
      part.probes.forEach((pr, i) => add(pr.obj, pr.p, pr.r, chain, isThumb ? 'thumb' : 'tool', part === tool ? { drill: tool.kind === 'auger' || tool.kind === 'drum' || tool.kind === 'mulcher', tip: i === 0 } : null));
    }
    // cutting edge / tooth tips: ride on rock & slabs, cut soil
    if (tool.meta && tool.meta.cutPts) for (const p of tool.meta.cutPts) add(tool.group, p, 0.02, tchain, 'edge');
    // points used to keep the attachments out of the cab, house and tracks
    this.selfPts = [];
    for (const part of this.rig.attachmentParts()) {
      for (const c of part.colliders || []) for (const p of colliderPoints(c)) this.selfPts.push({ obj: c.obj, p, w: V() });
    }
  }

  // ------------------------------------------------------------------ placement
  place(x, z, yaw = 0) {
    const t = this.env.terrain;
    this._settleDynamics();
    this.R.setFromAxisAngle(V(0, 1, 0), yaw);
    let hmax = -1e9;
    for (const c of this.contacts) {
      _tmp.copy(c.pb).applyQuaternion(this.R);
      hmax = Math.max(hmax, t.heightAt(x + _tmp.x, z + _tmp.z));
    }
    this.p.set(x, hmax + 0.05, z);
    this.v.set(0, 0, 0); this.w.set(0, 0, 0);
    for (const c of this.contacts) { c.dt = c.dl = 0; }
    this._poseLocal();
    for (let i = 0; i < 40; i++) this._stepBase(1 / 240, true);
    this._parkArm();
    this.v.set(0, 0, 0); this.w.set(0, 0, 0);
    for (const p of this.probes) p.init = false;
    this.work.resetMotion();
    this._settleDynamics();
    this._finishPose();
  }

  // forget the arm's motion history (after a teleport, a restore or a tool change), so nothing
  // reads a jump in the pose as a violent acceleration
  _settleDynamics() {
    for (const k in this.flex) { this.flex[k] = 0; this.flexV[k] = 0; this._flexDrive[k] = 0; this._qdPrev[k] = this.qd[k] || 0; }
    for (const k in this.spool) this.spool[k] = this.qd[k] || 0;
    this._react = null;
    this._accB.set(0, 0, 0); this._angB.set(0, 0, 0);
    this._vPrev.copy(this.v); this._wPrev.copy(this.w);
  }

  // the arm as an operator leaves it parked (spawning, recovery, a new machine): stick in, bucket
  // curled, boom lowered until the attachment hangs just clear of the ground in front, the site's
  // own ground under it or, with `level`, flat ground level with the tracks. Only the parts the
  // boom carries count: the tracks and the house sit on the ground whatever the arm does.
  _parkArm(level = false) {
    const q = this.q, t = this.env.terrain, L = this.limits, s = this.spec.s || 1;
    const clearance = () => {
      this._poseLocal();
      let worst = 1e9;
      for (const pr of this.probes) {
        if (!pr.chain.includes('boom')) continue;
        if (level) { worst = Math.min(worst, pr.pb.y - pr.r); continue; }
        _r.copy(pr.pb).applyQuaternion(this.R).add(this.p);
        worst = Math.min(worst, _r.y - pr.r - t.heightAt(_r.x, _r.z));
      }
      return worst;
    };
    for (const k in this.qd) this.qd[k] = 0;
    q.stick = clamp(-1.35, L.stick[0], L.stick[1]);
    q.bucket = clamp(-1.3, L.bucket[0], L.bucket[1]);
    const gap = Math.max(0.2, 0.3 * s);
    for (let b = L.boom[0]; b <= L.boom[1]; b += 0.01) {
      q.boom = b;
      if (clearance() > gap) return;
    }
    q.boom = L.boom[1];
    this._poseLocal();
  }

  // the pose a recovery crane sets a machine down in (house straight, arm parked as it will be
  // on level ground); leaves the rig posed in the base frame so planBounds() can be read
  tuck() {
    const q = this.q;
    for (const k in this.qd) this.qd[k] = 0;
    q.swing = 0; q.offset = 0; q.tilt = 0;
    this.v.set(0, 0, 0); this.w.set(0, 0, 0);
    this._settleDynamics();
    for (const c of this.contacts) { c.dt = c.dl = 0; c.on = false; c.fn = 0; }
    this._parkArm(true);
  }

  // the machine's plan in its own frame (x across, z along, forward is -z) after _poseLocal:
  // tracks, house and arm with their probe radii, plus the height of its top and the track span
  planBounds() {
    const T = this.spec.track, hw = (T.gauge + T.shoe) / 2, s = this.spec.s;
    const b = { x0: -hw, x1: hw, z0: Infinity, z1: -Infinity, y1: 2.4 * s, tz0: Infinity, tz1: -Infinity };
    for (const c of this.contacts) { b.tz0 = Math.min(b.tz0, c.pb.z); b.tz1 = Math.max(b.tz1, c.pb.z); }
    b.z0 = b.tz0 - 0.35 * s; b.z1 = b.tz1 + 0.35 * s;
    for (const p of this.probes) {
      b.x0 = Math.min(b.x0, p.pb.x - p.r); b.x1 = Math.max(b.x1, p.pb.x + p.r);
      b.z0 = Math.min(b.z0, p.pb.z - p.r); b.z1 = Math.max(b.z1, p.pb.z + p.r);
      b.y1 = Math.max(b.y1, p.pb.y + p.r);
    }
    return b;
  }

  get yaw() {
    _tmp.set(0, 0, -1).applyQuaternion(this.R);
    return Math.atan2(-_tmp.x, -_tmp.z);
  }

  // ------------------------------------------------------------------ main update
  update(dt, c) {
    const spec = this.spec, q = this.q, qd = this.qd, eng = this.engine, arm = this.arm;
    // ---- engine & pump flow
    const anyInput = Math.abs(c.boom) + Math.abs(c.stick) + Math.abs(c.bucket) + Math.abs(c.swing) + Math.abs(c.trackL) + Math.abs(c.trackR)
      + Math.abs(c.blade) + Math.abs(c.tilt) + Math.abs(c.rotate) + Math.abs(c.offset) + c.aux1 + c.aux2 > 0.04;
    if (anyInput) eng.idleTimer = 0; else eng.idleTimer += dt;
    // a starved engine dies within a second (the pumps drag it down); a restart cranks on the starter first
    if (eng.crank > 0) eng.crank = Math.max(0, eng.crank - dt);
    eng.target = !eng.running ? 0 : eng.crank > 0 ? 190 : (eng.autoIdle && eng.idleTimer > 4 ? this.rpmIdle : this.rpmWork);
    const tgt = Math.max(0, eng.target - eng.load * 140 - eng.sag);
    eng.rpm += clamp(tgt - eng.rpm, (eng.running ? -900 : -2400) * dt, 1400 * dt);
    const rpmF = clamp((eng.rpm - 500) / (this.rpmWork - 500), 0, 1.05);
    const dm = {
      boom: Math.abs(c.boom) * (c.boom > 0 ? 1.15 : 0.7), stick: Math.abs(c.stick), bucket: Math.abs(c.bucket) * 0.75,
      swing: Math.abs(c.swing) * 0.7, tilt: Math.abs(c.tilt) * 0.25, rotate: Math.abs(c.rotate) * 0.25, offset: Math.abs(c.offset) * 0.35,
      blade: Math.abs(c.blade) * 0.45, aux: this.work.auxFlow(), travel: (Math.abs(c.trackL) + Math.abs(c.trackR)) * 0.5,
    };
    let total = 0;
    for (const kk in dm) total += dm[kk];
    const cap = 2.3;
    const share = total > cap ? cap / total : 1;
    this.flow = Math.min(total, cap) / cap;
    const fl = share * rpmF;
    this.rpmF = rpmF;
    // ---- arm cylinders: joint rate = cylinder speed / (dL/dangle), spool lag, end cushioning.
    // The pilot pressure moves the main spools a beat behind the levers (longer on big machines)
    const lagK = 1 - Math.exp(-dt / (0.07 + 0.05 * spec.s));
    const jointRate = (name, cmd, dLdA) => {
      if (Math.abs(cmd) < 1e-3) return 0;
      const vmax = this.cylSpeed[name][cmd > 0 ? 0 : 1];
      return Math.sign(cmd) * (Math.abs(cmd) * vmax * fl) / Math.max(Math.abs(dLdA), 0.08 * spec.s);
    };
    const cmdBucket = -c.bucket; // curl in = bucket angle decreasing
    const tBoom = jointRate('boom', c.boom, arm.dBoom(q.boom));
    const tStick = jointRate('stick', c.stick, arm.dStick(q.stick));
    const tBucket = jointRate('bucket', cmdBucket, arm.dBucket(q.bucket));
    this.cmdDir.boom = Math.abs(c.boom) > 0.03 ? Math.sign(c.boom) : 0;
    this.cmdDir.stick = Math.abs(c.stick) > 0.03 ? Math.sign(c.stick) : 0;
    this.cmdDir.bucket = Math.abs(cmdBucket) > 0.03 ? Math.sign(cmdBucket) : 0;
    this.cmdDir.swing = Math.abs(c.swing) > 0.03 ? -Math.sign(c.swing) : 0;
    const cushion = (name, rate) => {
      const [lo, hi] = this.limits[name];
      const x = q[name], zone = 0.07;
      if (rate > 0 && hi - x < zone) return rate * clamp(0.2 + ((hi - x) / zone) * 0.8, 0, 1);
      if (rate < 0 && x - lo < zone) return rate * clamp(0.2 + ((x - lo) / zone) * 0.8, 0, 1);
      return rate;
    };
    const st = this.stall;
    // horsepower control: above ~45 % of relief pressure the pump trades flow for pressure
    const hp = (j) => clamp(0.45 / Math.max(0.45, this.press[j]), 0.35, 1);
    const want = this._want || (this._want = { boom: 0, stick: 0, bucket: 0 });
    // boom down in free air drops on its own weight (the regeneration valve recycles the oil);
    // pushed into the ground or jacking the machine up it only has one pump's flow into the
    // rod side, so it goes at about half the speed and the machine rises slowly and heavily
    const push = c.boom < 0 ? clamp(this.tauPush / (0.09 * this._tmax().boom), 0, 1) : 0;
    want.boom = cushion('boom', tBoom * st.boom * hp('boom') * (1 - 0.42 * push));
    want.stick = cushion('stick', tStick * st.stick * hp('stick'));
    want.bucket = cushion('bucket', tBucket * st.bucket * hp('bucket'));
    // then the arm only speeds up and slows down as fast as the cylinders can swing its inertia:
    // a full bucket out at full reach is slow to get going and carries on a little when you let
    // go; gravity helps one way and holds back the other. The port reliefs stop it harder than
    // the pump can start it, and the end-of-stroke cushions harder still.
    this._jointInertia();
    const tmax = this._tmax();
    for (const j of ['boom', 'stick', 'bucket']) {
      const sp = (this.spool[j] += (want[j] - this.spool[j]) * lagK);
      const d = sp - qd[j];
      if (d === 0) continue;
      const slowing = qd[j] !== 0 && (d > 0) !== (qd[j] > 0);
      const k = slowing ? 1.1 : 0.75;
      const tq = Math.max(0.15 * k * tmax[j], k * tmax[j] + Math.sign(d) * this.tauExt[j]);
      let a = tq / this.jointI[j];
      const [lo, hi] = this.limits[j];
      if ((qd[j] > 0 && hi - q[j] < 0.1) || (qd[j] < 0 && q[j] - lo < 0.1)) a *= 3;
      qd[j] += clamp(d, -a * dt, a * dt);
      // end-of-stroke cushion: the last few degrees throttle the oil out, so the joint eases into
      // its stop instead of slamming (a pallet on the forks stays on the forks)
      const room = qd[j] > 0 ? hi - q[j] : q[j] - lo;
      const rm = Math.max(0, room);
      const vEnd = Math.min(Math.sqrt(2 * (CUSHION_DECEL[j] / spec.s) * rm), 8 * rm) + 0.015;
      if (Math.abs(qd[j]) > vEnd) qd[j] = Math.sign(qd[j]) * vEnd;
    }
    // relief: huge external torques slowly back-drive a stalled joint
    for (const j of ['boom', 'stick', 'bucket']) {
      const over = this.press[j] - 1.3;
      if (over > 0) qd[j] += clamp(this.tauExt[j], -1, 1) * Math.min(0.12, over * 0.1);
    }
    // ---- swing with inertia
    const swingMax = spec.speed.swing * fl;
    const inertiaF = this._swingInertiaFactor();
    const wTarget = -c.swing * swingMax * st.swing;
    const accel = (swingMax / 1.25) / inertiaF + 0.05;
    const decel = (swingMax / 0.7) / inertiaF + 0.08;
    const dw = wTarget - qd.swing;
    const speeding = Math.abs(wTarget) > Math.abs(qd.swing) && (Math.sign(wTarget) === Math.sign(qd.swing) || Math.abs(qd.swing) < 1e-3);
    const lim = (speeding ? accel : decel) * dt;
    qd.swing += clamp(dw, -lim, lim);
    if (this.press.swing > 0.9 && qd.swing * this.tauExt.swing < 0) qd.swing *= 0.3;
    // ---- small functions
    const simple = (name, cmd, speed) => {
      const r = cmd * speed * Math.min(1, fl * 1.2);
      qd[name] += (r - qd[name]) * lagK;
    };
    simple('offset', c.offset, 0.55);
    simple('blade', c.blade, 0.55);
    if (spec.outriggers) simple('outrig', -(c.outrig || 0), 0.45);
    simple('tilt', this.rig.tilt ? c.tilt : 0, 0.9);
    simple('rotate', this.rig.tilt || this.rig.tool.kind === 'grapple' ? c.rotate : 0, 1.6);
    this._flexStep(dt);
    const prev = { boom: q.boom, stick: q.stick, bucket: q.bucket, offset: q.offset, tilt: q.tilt, swing: q.swing, rotate: q.rotate, blade: q.blade };
    for (const n of ['boom', 'stick', 'bucket', 'offset', 'blade', 'tilt', 'outrig']) {
      q[n] += qd[n] * dt;
      const L = this.limits[n];
      if (q[n] < L[0]) { q[n] = L[0]; if (qd[n] < 0) qd[n] = 0; }
      if (q[n] > L[1]) { q[n] = L[1]; if (qd[n] > 0) qd[n] = 0; }
    }
    q.swing += qd.swing * dt;
    q.rotate += qd.rotate * dt;
    this.work.updateAux(dt, c, fl);
    // ---- tracks (belt speeds)
    const vMax = spec.speed.track[1] * (this.speedHigh ? 1 : 0.56) * Math.min(1, rpmF * 1.1) * Math.min(1, share * 1.3);
    if (spec.wheels) {
      // the travel levers become a drive pedal (both forward) and the steering (one more than
      // the other): first gear or road gear with 3
      const vW = spec.speed.wheel[this.speedHigh ? 1 : 0] * Math.min(1, rpmF * 1.1);
      // it drives with the legs part way down; only pads bearing on the ground hold it (the
      // drive cuts out rather than drag them)
      let padLoad = 0;
      for (const ct of this.contacts) if (ct.out && ct.on) padLoad += ct.fn;
      const target = clamp((c.trackL + c.trackR) / 2, -1, 1) * vW * (padLoad > this.mass * 9.81 * 0.05 ? 0 : 1);
      const b = this.belt[0];
      const a = (Math.abs(target) > Math.abs(b) && Math.sign(target) === Math.sign(b || target) ? 1.1 : 3.0) * dt;
      this.belt[0] = this.belt[1] = b + clamp(target - b, -a, a);
      const sT = clamp((c.trackL - c.trackR) / 2, -1, 1) * spec.wheels.maxSteer;
      this.steer += clamp(sT - this.steer, -0.7 * dt, 0.7 * dt);
    } else for (const side of [0, 1]) {
      const cmd = side === 0 ? c.trackL : c.trackR;
      const target = cmd * vMax;
      const b = this.belt[side];
      const a = (Math.abs(target) > Math.abs(b) && Math.sign(target) === Math.sign(b || target) ? 0.9 : 2.4) * dt;
      this.belt[side] += clamp(target - b, -a, a);
    }
    this.travelAlarm = Math.abs(this.belt[0]) + Math.abs(this.belt[1]) > 0.05 ? 1 : 0;
    // ---- pose in the base frame, self collision guard
    this._poseLocal();
    let pen = this._selfCollision();
    const penLim = (this._lastPen || 0) + 0.0005;
    if (pen > 0.001 && pen > penLim) {
      // undo only the joints that drove the tool in (wrist first, then the stick), so the boom or
      // the swing keep answering while the curl is held against the machine
      for (const set of [['bucket', 'tilt', 'rotate', 'thumb'], ['bucket', 'tilt', 'rotate', 'thumb', 'stick']]) {
        const keep = {};
        for (const k of set) if (k in prev) { keep[k] = q[k]; q[k] = prev[k]; }
        this._poseLocal();
        const p2 = this._selfCollision();
        if (p2 <= Math.max(0.001, penLim)) {
          for (const k of set) if (k in qd) { qd[k] *= -0.1; if (k in this.spool) this.spool[k] = qd[k]; }
          this.work.bump(0.3);
          pen = -1;
          this._lastPen = p2;
          break;
        }
        Object.assign(q, keep);
      }
    }
    if (pen > 0.001 && pen > penLim) {
      Object.assign(q, prev);
      qd.boom *= -0.1; qd.stick *= -0.1; qd.bucket *= -0.1; qd.swing = 0; qd.offset = 0; qd.tilt = 0; qd.blade = 0;
      for (const k in this.spool) this.spool[k] = qd[k];
      for (const k in this.flex) { this.flex[k] = 0; this.flexV[k] = 0; }
      this._react = null;
      this._poseLocal();
      this._lastPen = this._selfCollision();
      this.work.bump(0.6);
    } else if (pen >= 0) this._lastPen = pen;
    // probe velocities relative to the base (joint motion)
    for (const p of this.probes) {
      if (p.init) p.vRel.subVectors(p.pb, p.pbPrev).multiplyScalar(1 / Math.max(dt, 1e-4));
      else { p.vRel.set(0, 0, 0); p.init = true; }
      if (p.vRel.lengthSq() > 400) p.vRel.setLength(20);
      p.pbPrev.copy(p.pb);
    }
    // tool work produces external forces (base frame)
    this.extForces.length = 0;
    this.work.preStep(dt);
    this._reactions(dt);
    // pushes from loose objects (pallets, boulders, logs...) and loads hanging on the tool
    if (this.env.physics) this.env.physics.applyMachineForces(this);
    // ---- base physics substeps
    const nsub = dt > 0.02 ? 12 : 8, h = dt / nsub;
    for (const p of this.probes) { p.fAcc.set(0, 0, 0); p.hit = 0; p.wall = false; }
    for (let i = 0; i < nsub; i++) this._stepBase(h, false);
    for (const p of this.probes) p.fAcc.multiplyScalar(1 / nsub);
    this._jointLoads(dt);
    this._baseAccel(dt);
    // ---- final world pose
    this._finishPose();
    this.work.postStep(dt);
    this._trackMarks(dt);
    for (const side of [0, 1]) this.trackOff[side] += this.belt[side] * dt;
    this.speed = Math.hypot(this.v.x, this.v.z);
    this.stats.dist += this.speed * dt;
    const load0 = eng.load;
    eng.load = clamp(this.flow * 0.5 + Math.max(this.press.boom, this.press.stick, this.press.bucket) * 0.5 + (Math.abs(this.belt[0]) + Math.abs(this.belt[1])) * 0.1, 0, 1.2);
    // a sudden heavy demand drags the revs down before the governor and the turbo catch up, and
    // the stack puffs dark smoke until the boost comes in
    const jump = eng.running && eng.crank <= 0 ? Math.max(0, eng.load - load0) : 0;
    eng.sag = clamp(eng.sag + jump * 420 - 380 * dt, 0, 230);
    eng.smoke = clamp(eng.smoke + jump * 2.2 + (Math.max(0, eng.target - eng.rpm) * 0.002 - 1.3) * dt, 0, 1);
    eng.hours += dt / 3600;
    // share of the tank burnt per second of real diesel use (about 12 L/h digging on a 20 t machine); the game scales it
    eng.burn = (0.000004 + eng.load * 0.000008) * (eng.rpm / 2000);
    this.hydroTemp = damp(this.hydroTemp, 45 + eng.load * 30, 0.01, dt);
    // overload warning device: the load moment is getting close to tipping the machine while
    // the attachment hangs free (resting on the ground or working in it, it props the machine)
    this.loadMoment = damp(this.loadMoment, this._stability(), 8, dt);
    let rests = false, held = false;
    for (const p of this.probes) {
      if (!p.on || p.kind === 'house' || p.kind === 'houseHi' || p.kind === 'under') continue;
      rests = true;
      if (p.kind !== 'blade') { held = true; break; }
    }
    if (!rests) for (const c of this.work.cutters) if (c.engaged > 0.02) { rests = true; held = true; break; }
    if (!held) for (const c of this.work.cutters) if (c.engaged > 0.02 || c.cutting) { held = true; break; }
    this._toolHeld = held ? 1 : 0;
    // (like the real devices it warns at about the rated load: 75-80 % of the tipping load)
    this.overload = eng.running && !rests && this.loadMoment > 0.8 && this.tilt < 0.6;
  }

  // Load moment about the worst edge of the track footprint (the tipping lines), along gravity
  // so a slope counts: the attachment + payload overturn, the rest of the machine holds it down.
  _stability() {
    if (!this.comBase || !this.massTool) return 0;
    const fp = this.rig.model.track.footprint;
    let xs = this.spec.track.gauge / 2;
    let zf = Math.min(fp.zI, fp.zS), zr = Math.max(fp.zI, fp.zS);
    // outrigger pads and the blade on the ground widen the base it stands on
    for (const c of this.contacts) if (c.out && c.on) { xs = Math.max(xs, Math.abs(c.pb.x)); zr = Math.max(zr, c.pb.z); }
    for (const p of this.probes) if (p.kind === 'blade' && p.on && !p.wall) { zf = Math.min(zf, p.pb.z); }
    const gb = _tmp.set(0, -1, 0).applyQuaternion(_qInv.copy(this.R).invert());
    if (gb.y > -0.3) return 0;
    const proj = (c, o) => { const k = c.y / -gb.y; o[0] = c.x + gb.x * k; o[1] = c.z + gb.z * k; return o; };
    const B = proj(this.comBase, this._pB || (this._pB = [0, 0])), T = proj(this.comTool, this._pT || (this._pT = [0, 0]));
    // loads the attachment carries or holds (pallets on the forks, a log in the grapple, steel on
    // the magnet) bear down on the arm through the physics: count each by the weight it puts on
    const hang = this._hang || (this._hang = []);
    hang.length = 0;
    for (const ef of this.extForces) {
      if (!ef.prop || !ef.chain || !ef.chain.length) continue;
      const down = ef.f.dot(gb) / 9.81;
      if (down > 1) hang.push(down, ...proj(ef.pb, [0, 0]));
    }
    let worst = 0;
    // outward normals (x, z) and offsets of the four edges
    for (const [nx, nz, d] of [[0, -1, -zf], [0, 1, zr], [1, 0, xs], [-1, 0, xs]]) {
      let over = this.massTool * (nx * T[0] + nz * T[1] - d);
      for (let i = 0; i < hang.length; i += 3) over += hang[i] * (nx * hang[i + 1] + nz * hang[i + 2] - d);
      if (over <= 0) continue;
      const hold = this.massBase * (d - (nx * B[0] + nz * B[1]));
      worst = Math.max(worst, hold > 1e-6 ? over / hold : 9);
    }
    return Math.min(worst, 9);
  }

  // the most torque the cylinders put on each joint at working pressure
  _tmax() {
    if (this.tmax) return this.tmax;
    const s = this.spec, M = this.mass, digF = s.maxDigForce * 1000;
    return (this.tmax = {
      boom: 1.7 * M * GRAV * this.arm.Lb * 0.5,
      stick: 0.8 * digF * (this.arm.Ls + s.bucketR),
      bucket: digF * s.bucketR,
      swing: 0.35 * M * GRAV * 1.2,
    });
  }

  // moments of inertia of the arm about each pin, from where its parts and the load are now
  _jointInertia() {
    const P = this._partP, piv = this.piv, I = this.jointI;
    if (!P || !piv || !piv.boom.ok) return;
    const B = P[1], S = P[2], T = P[3];
    const Lb = this.arm.Lb, Ls = this.arm.Ls, R2 = 0.1 * this.spec.bucketR * this.spec.bucketR;
    I.boom = B.m * (B.p.distanceToSquared(piv.boom.o) + Lb * Lb / 16) + S.m * (S.p.distanceToSquared(piv.boom.o) + Ls * Ls / 12) + T.m * (T.p.distanceToSquared(piv.boom.o) + R2) + 1;
    I.stick = S.m * (S.p.distanceToSquared(piv.stick.o) + Ls * Ls / 12) + T.m * (T.p.distanceToSquared(piv.stick.o) + R2) + 1;
    I.bucket = T.m * (T.p.distanceToSquared(piv.bucket.o) + R2) + 1;
  }

  // The arm on its oil columns: stop it hard and it nods on past and springs back; a jolt through
  // the tracks or the machine rocking makes it bob. Resting on or working in the ground, it can't.
  _flexStep(dt) {
    const fx = this.flex, fv = this.flexV, fd = this._flexDrive, qd = this.qd, piv = this.piv;
    const tmax = this._tmax(), I = this.jointI;
    // what the base's own motion does to the boom (about its pin): the arm's mass lags behind
    let cb = 0;
    if (piv && piv.boom.ok && this._partP) {
      const B = this._partP[1], S = this._partP[2], T = this._partP[3], m = B.m + S.m + T.m;
      const r = _tmp.set(0, 0, 0).addScaledVector(B.p, B.m).addScaledVector(S.p, S.m).addScaledVector(T.p, T.m).multiplyScalar(1 / m).sub(piv.boom.o);
      const r2 = Math.max(1, r.lengthSq());
      cb = -_tmp2.crossVectors(r, this._accB).dot(piv.boom.a) / r2 - this._angB.dot(piv.boom.a);
    }
    const held = this._toolHeld > 0;
    const om = this._flexW || (this._flexW = { boom: 0, stick: 0, swing: 0 });
    om.boom = Math.min(45, Math.sqrt((85 * tmax.boom) / I.boom));
    om.stick = Math.min(45, Math.sqrt((100 * tmax.stick) / I.stick));
    om.swing = (2 * Math.PI * 1.8) / Math.sqrt(this._swingInertiaFactor() * this.spec.s);
    const lp = 1 - Math.exp(-dt / 0.05);
    const n = 4, h = dt / n;
    for (const j of ['boom', 'stick', 'swing']) {
      const acc = clamp((qd[j] - this._qdPrev[j]) / Math.max(dt, 1e-4), -12, 12);
      this._qdPrev[j] = qd[j];
      fd[j] += (acc + (j === 'boom' ? clamp(cb, -12, 12) : 0) - fd[j]) * lp;
      const w = om[j], z = held ? 1.5 : j === 'swing' ? 0.3 : 0.18, g = (held ? 0.15 : 1) * FLEX_GAIN[j];
      for (let i = 0; i < n; i++) {
        fv[j] += (-w * w * fx[j] - 2 * z * w * fv[j] - g * fd[j]) * h;
        fx[j] += fv[j] * h;
      }
      if (Math.abs(fx[j]) > 0.03) { fx[j] = Math.sign(fx[j]) * 0.03; fv[j] *= 0.5; }
    }
  }

  // Whatever the arm and the house do pushes back on the undercarriage: swing a loaded bucket
  // round and the machine leans away from it, stop a loaded boom hard and the whole machine
  // nods, lift fast and it squats. (-m a of each moving part, applied where that part is.)
  _reactions(dt) {
    const P = this._partP;
    if (!P || dt < 1e-4) return;
    let H = this._react;
    if (!H) {
      this._react = P.map((pt) => ({ p1: pt.p.clone(), p2: pt.p.clone(), a: V(), n: 0, ef: { pb: V(), f: V(), chain: [] } }));
      return;
    }
    const k = 1 / (dt * dt);
    for (let i = 0; i < P.length; i++) {
      const h = H[i], p = P[i].p, m = P[i].m;
      if (h.n >= 1) {
        _tmp.copy(p).addScaledVector(h.p1, -2).add(h.p2).multiplyScalar(k);
        if (_tmp.lengthSq() > 1600) _tmp.setLength(40);
        h.a.lerp(_tmp, 0.5);
        if (m * h.a.length() > 20) {
          h.ef.pb.copy(p);
          h.ef.f.copy(h.a).multiplyScalar(-m * REACT_GAIN);
          this.extForces.push(h.ef);
        }
      }
      h.p2.copy(h.p1); h.p1.copy(p);
      if (h.n < 2) h.n++;
    }
  }

  // the base's own acceleration (base frame), felt by the arm through its pins
  _baseAccel(dt) {
    if (dt < 1e-4) return;
    _q1.copy(this.R).invert();
    _tmp.subVectors(this.v, this._vPrev).multiplyScalar(1 / dt).applyQuaternion(_q1).clampLength(0, 30);
    this._accB.lerp(_tmp, 0.5);
    _tmp.subVectors(this.w, this._wPrev).multiplyScalar(1 / dt).applyQuaternion(_q1).clampLength(0, 30);
    this._angB.lerp(_tmp, 0.5);
    this._vPrev.copy(this.v); this._wPrev.copy(this.w);
  }

  _swingInertiaFactor() {
    const reach = Math.max(1, this.work.toolReach());
    const load = this.work.loadMass() + this.work.toolMass();
    return 1 + (reach / (this.arm.Lb + this.arm.Ls)) * 0.6 + load / (this.mass * 0.3);
  }

  // Pose the rig with the root at identity so matrixWorld == base-frame transforms.
  _poseLocal() {
    const r = this.root;
    r.position.set(0, 0, 0);
    r.quaternion.identity();
    r.updateMatrix();
    const q = this.q, L = this._lev || {};
    _qInv.copy(this.R).invert();
    const hs = this.work.hangSwing;
    this._hangDir = (this._hangDir || V()).set(hs.x, -1, hs.z).normalize().applyQuaternion(_qInv);
    this.rig.pose({
      swing: q.swing + this.flex.swing, boom: q.boom + this.flex.boom, stick: q.stick + this.flex.stick, bucket: q.bucket + this.work.shakeOffset, offset: q.offset, blade: q.blade,
      tilt: q.tilt, rotate: q.rotate, thumb: q.thumb, grip: q.grip, tgrip: q.tgrip, hammer: q.hammer, augerAngle: q.augerAngle, vibe: q.vibe, rotorAngle: q.rotorAngle, wheelAngle: q.wheelAngle, saw: this.work.saw.phase,
      trackL: this.trackOff[0], trackR: this.trackOff[1], steer: this.steer, outrig: q.outrig, leverL: L.leverL, leverR: L.leverR, pedalL: L.pedalL, pedalR: L.pedalR,
      hangDir: this._hangDir,
    });
    for (const p of this.probes) p.pb.copy(p.p).applyMatrix4(p.obj.matrixWorld);
    const m = this.rig.model;
    if (!this.piv) {
      this.piv = {};
      for (const k of ['swing', 'boom', 'stick', 'bucket', 'tilt', 'thumb', 'blade']) this.piv[k] = { o: V(), a: V(), ok: false };
    }
    const setPiv = (pv, obj, ax, ay, az) => {
      pv.o.setFromMatrixPosition(obj.matrixWorld);
      pv.a.set(ax, ay, az).transformDirection(obj.matrixWorld);
      pv.ok = true;
    };
    setPiv(this.piv.swing, m.houseG, 0, 1, 0);
    setPiv(this.piv.boom, m.boomPivot, 1, 0, 0);
    setPiv(this.piv.stick, m.stickPivot, 1, 0, 0);
    setPiv(this.piv.bucket, m.toolPivot, 1, 0, 0);
    this.piv.tilt.ok = this.piv.thumb.ok = this.piv.blade.ok = false;
    if (this.rig.tilt) setPiv(this.piv.tilt, this.rig.tilt.tiltPivot, 0, 1, 0);
    if (this.rig.thumb) setPiv(this.piv.thumb, this.rig.thumb.pivot, 1, 0, 0);
    if (m.blade) setPiv(this.piv.blade, m.blade.pivot, 1, 0, 0);
    this._centerOfMass(this.com);
  }

  _centerOfMass(out) {
    const m = this.rig.model, s = this.spec.s, M = this.mass;
    if (!this._massParts) {
      this._massParts = [
        { w: 0.37, obj: m.under, p: V(0, this.spec.track.height * 0.4, 0) },
        // upper structure: the counterweight and the engine sit at the back, so its centre of
        // mass is well behind the slew ring (tipping loads then match real lift charts)
        { w: 0.475, obj: m.house.group, p: V(0, 0.55 * s, this.spec.house.tail * 0.42) },
        { w: 0.075, obj: m.boom.group, p: V(0, this.arm.kneeV * 0.9, -this.arm.Lb * 0.48) },
        { w: 0.04, obj: m.stick.group, p: V(0, 0, -this.arm.Ls * 0.42) },
      ];
    }
    out.set(0, 0, 0);
    let tot = 0;
    // the moving parts (house, boom, stick, tool + load) are kept for the arm's inertia and the
    // reactions on the undercarriage
    const P = this._partP || (this._partP = [0, 1, 2, 3].map(() => ({ p: V(), m: 0 })));
    for (let i = 0; i < this._massParts.length; i++) {
      const pt = this._massParts[i];
      _tmp.copy(pt.p).applyMatrix4(pt.obj.matrixWorld);
      out.addScaledVector(_tmp, pt.w * M);
      tot += pt.w * M;
      if (i > 0) { P[i - 1].p.copy(_tmp); P[i - 1].m = pt.w * M; }
    }
    // kept apart for the load moment: the machine itself, and what hangs on the coupler
    (this.comBase || (this.comBase = V())).copy(out).multiplyScalar(1 / tot);
    this.massBase = tot;
    const tm = this.work.toolMass() + this.work.loadMass();
    this.work.toolCOM(_tmp);
    (this.comTool || (this.comTool = V())).copy(_tmp);
    this.massTool = tm;
    P[3].p.copy(_tmp); P[3].m = tm;
    out.addScaledVector(_tmp, tm);
    tot += tm;
    this.totalMass = tot;
    return out.multiplyScalar(1 / tot);
  }

  // Attachments must not pass through the cab, house, tracks or blade. Returns penetration depth.
  _selfCollision() {
    const m = this.rig.model;
    const hb = this._houseBox || (this._houseBox = this._computeBoxes());
    const inv = _m1.copy(m.house.group.matrixWorld).invert();
    let worst = 0;
    const test = (p, b) => {
      if (p.x > b[0] && p.x < b[1] && p.y > b[2] && p.y < b[3] && p.z > b[4] && p.z < b[5]) {
        const d = Math.min(p.x - b[0], b[1] - p.x, p.y - b[2], b[3] - p.y, p.z - b[4], b[5] - p.z);
        if (d > worst) worst = d;
      }
    };
    // the boom and its lift cylinders: the tool curled in under the boom must stop against them
    const s = this.spec.s, arm = this.arm, bc = m.boomCyl, boom = m.boom;
    const invB = _m2.copy(boom.group.matrixWorld).invert();
    const invC = bc ? _m3.copy(bc.group.matrixWorld).invert() : null;
    const cL = bc ? -bc.rodGrp.position.z : 0, cR = bc ? bc.r + 0.03 * s : 0, cX = bc ? bc.halfX + bc.r + 0.03 * s : 0;
    const bot = boom.bot, top = boom.top, hw = arm.boomW / 2 + 0.02 * s;
    for (const sp of this.selfPts) {
      sp.w.copy(sp.p).applyMatrix4(sp.obj.matrixWorld);
      for (const b of hb.under) test(sp.w, b);
      _tmp.copy(sp.w).applyMatrix4(inv);
      for (const b of hb.house) test(_tmp, b);
      if (invC) {
        // cylinder pair as one slab across both barrels: axis along -Z of its group
        _tmp.copy(sp.w).applyMatrix4(invC);
        if (Math.abs(_tmp.x) < cX) {
          const ax = clamp(-_tmp.z, 0, cL);
          const d = Math.hypot(_tmp.y, _tmp.z + ax);
          const pen = Math.min(cR - d, cX - Math.abs(_tmp.x));
          if (pen > worst) worst = pen;
        }
      }
      // boom section between its underside and top profiles
      _tmp.copy(sp.w).applyMatrix4(invB);
      const ax = Math.abs(_tmp.x);
      if (ax < hw) {
        const u = -_tmp.z, v = _tmp.y;
        const vb = profAt(bot, u), vt = profAt(top, u);
        if (vb !== null && vt !== null && v > vb && v < vt) {
          const pen = Math.min(v - vb, vt - v, hw - ax);
          if (pen > worst) worst = pen;
        }
      }
    }
    return worst;
  }

  _computeBoxes() {
    const m = this.rig.model, sp = this.spec, s = sp.s, H = m.house, cb = m.cab.box;
    const zeroTail = !!sp.house.zeroTail;
    const hz0 = zeroTail ? -H.R * 0.05 : H.zCW - 1.3 * s;
    const rcX0 = zeroTail ? H.Wh * 0.12 : this.arm.boomW * 0.5 + 0.28 * s;
    const house = [
      [cb.x0 - 0.03, cb.x1 + 0.03, cb.yf - 0.05, cb.yr + 0.12, cb.zf - 0.04, cb.zr],
      [-H.Wh / 2, H.Wh / 2, -0.3, H.hoodY + 0.05, hz0, H.R + 0.05],
      [rcX0, H.Wh / 2, -0.3, H.rcTop + 0.05, H.zFront, hz0],
    ];
    const T = sp.track;
    const under = [];
    for (const sx of [-1, 1]) {
      const c = sx * T.gauge / 2;
      under.push([c - T.shoe / 2 - 0.02, c + T.shoe / 2 + 0.02, -0.05, T.height + 0.03, -T.length / 2 - 0.05, T.length / 2 + 0.05]);
    }
    under.push([-T.gauge / 2, T.gauge / 2, 0.15 * T.height, T.height, -T.length * 0.3, T.length * 0.3]); // car body
    return { house, under };
  }

  // ------------------------------------------------------------------ rigid body step
  _stepBase(h, settle) {
    const t = this.env.terrain, M = this.totalMass || this.mass;
    const p = this.p, R = this.R, v = this.v, w = this.w;
    const com = _com.copy(this.com).applyQuaternion(R).add(p);
    const F = _F.set(0, -M * GRAV, 0);
    const Tq = _T.set(0, 0, 0);
    const fwd = _fwd.set(0, 0, -1).applyQuaternion(R);
    const rw = _r, vp = _vp, f = _f, arm = _arm;
    let onCount = 0, nGround = 0;
    const ORm = this.rig.model.outriggers;
    // ---- tracks / tyres / outrigger pads
    for (const c of this.contacts) {
      if (c.out) {
        if (!ORm || this.q.outrig < 0.02) { c.on = false; c.fn = 0; c.dt = c.dl = 0; continue; }
        ORm.padAt(c.out, this.q.outrig, c.pb);
      } else nGround++;
      rw.copy(c.pb).applyQuaternion(R).add(p);
      const gh = this.work.trackSurface(rw.x, rw.z);
      const pen0 = gh - rw.y;
      if (pen0 <= 0) { c.on = false; c.fn = 0; c.dt *= 0.5; c.dl *= 0.5; continue; }
      t.normalAt(rw.x, rw.z, _n);
      const d = pen0 * _n.y;
      arm.subVectors(rw, p);
      vp.crossVectors(w, arm).add(v);
      const vn = vp.dot(_n);
      let fn = this.kn1 * d + this.kn2 * d * d - this.cn * vn;
      // the packed ground gives little back: on the way out (vn > 0) most of it stays put
      if (d > this.dHard) fn += this.kn3 * (d - this.dHard) * (d - this.dHard) * (1 - 0.8 * clamp(vn / 0.06, 0, 1));
      if (fn < 0) fn = 0;
      if (c.steer && this.steer) _t.set(Math.sin(this.steer), 0, -Math.cos(this.steer)).applyQuaternion(R);
      else _t.copy(fwd);
      _t.addScaledVector(_n, -_t.dot(_n)).normalize();
      _l.crossVectors(_t, _n);
      const belt = settle || c.out ? 0 : this.belt[c.side];
      const sT = vp.dot(_t) - belt;
      const sL = vp.dot(_l);
      c.dt += sT * h; c.dl += sL * h;
      let ft = -this.ks * c.dt - this.cs * sT;
      let fl = -this.ks * c.dl - this.cs * sL;
      const grip = this.work.groundGrip(rw.x, rw.z);
      const capT = this.mu.long * grip * fn, capL = this.mu.lat * grip * fn;
      if (Math.abs(ft) > capT) { ft = Math.sign(ft) * capT; c.dt = -ft / this.ks * 0.9; }
      if (Math.abs(fl) > capL) { fl = Math.sign(fl) * capL; c.dl = -fl / this.ks * 0.9; }
      f.copy(_n).multiplyScalar(fn).addScaledVector(_t, ft).addScaledVector(_l, fl);
      F.add(f);
      arm.subVectors(rw, com);
      Tq.add(_tmp.crossVectors(arm, f));
      c.on = true; c.fn = fn; c.wx = rw.x; c.wz = rw.z;
      if (this.debug) { c.dbg = `pen=${pen0.toFixed(4)} n=${_n.toArray().map((x) => x.toFixed(3))} fn=${(fn / 1000).toFixed(1)} ft=${(ft / 1000).toFixed(1)} fl=${(fl / 1000).toFixed(1)} sT=${sT.toFixed(3)} sL=${sL.toFixed(3)} dt=${c.dt.toFixed(4)} vn=${vn.toFixed(3)}`; }
      if (!c.out) onCount++;
    }
    this.lifted = 1 - onCount / Math.max(1, nGround);
    if (this.debug) { this.dbg = { trackF: F.clone(), trackT: Tq.clone() }; }
    if (!settle) {
      // ---- external forces (cutting resistance, pushed material, props) in the base frame
      for (const ef of this.extForces) {
        rw.copy(ef.pb).applyQuaternion(R).add(p);
        f.copy(ef.f).applyQuaternion(R);
        F.add(f);
        arm.subVectors(rw, com);
        Tq.add(_tmp.crossVectors(arm, f));
      }
    }
    if (this.debug) { this.dbg.allF = F.clone(); this.dbg.allT = Tq.clone(); this.dbg.com = com.clone(); }
    // ---- integrate velocities (force at the centre of mass, torque about it)
    this._Rinv.copy(R).invert();
    this._iScale = M / this.mass;
    arm.subVectors(com, p);
    const vc = _vc.crossVectors(w, arm).add(v);
    vc.addScaledVector(F, h / M);
    w.addScaledVector(this._iInv(_tmp, Tq), h);
    w.multiplyScalar(1 - 0.4 * h);
    // ---- probes (house, arm, tools, blade): rigid contacts solved as impulses on the base
    if (!settle) this._probeImpulses(h, com, vc, w, M);
    v.copy(vc).sub(_tmp2.crossVectors(w, arm));
    if (settle) { v.x = 0; v.z = 0; w.y = 0; w.x *= 0.5; w.z *= 0.5; }
    p.addScaledVector(v, h);
    const wq = _q1.set(w.x * h * 0.5, w.y * h * 0.5, w.z * h * 0.5, 0).multiply(R);
    R.x += wq.x; R.y += wq.y; R.z += wq.z; R.w += wq.w;
    R.normalize();
    // stay inside the world
    const lim = t.half - 6;
    if (Math.abs(p.x) > lim) { p.x = Math.sign(p.x) * lim; v.x = 0; }
    if (Math.abs(p.z) > lim) { p.z = Math.sign(p.z) * lim; v.z = 0; }
    const gh = t.heightAt(p.x, p.z);
    if (p.y < gh - 2.5) { p.y = gh; v.y = 0; }
  }

  // world-frame inverse inertia times a vector (uses the rotation cached for this substep)
  _iInv(out, vec) {
    const Ib = this.Ib, sc = this._iScale;
    out.copy(vec).applyQuaternion(this._Rinv);
    out.set(out.x / (Ib.x * sc), out.y / (Ib.y * sc), out.z / (Ib.z * sc));
    return out.applyQuaternion(this.R);
  }

  // 1 / effective mass of the base for an impulse along dir at r (relative to the centre of mass)
  _kEff(r, dir, M) {
    const rn = _pk.crossVectors(r, dir);
    return 1 / M + rn.dot(this._iInv(_pk2, rn));
  }

  _applyImpulse(vc, w, r, J, M) {
    vc.addScaledVector(J, 1 / M);
    w.add(this._iInv(_pk2, _pk.crossVectors(r, J)));
  }

  // Probe contacts as a few projected Gauss-Seidel passes: unconditionally stable however many
  // probes touch, and the arm (driven by the hydraulics) pushes the base exactly as much as needed
  // to stay out of the ground - the hydraulics stall when that needs more force than they have.
  // Structures (walls, cabins, trunks, boulders) are rigid contacts of the same kind.
  _probeImpulses(h, com, vc, w, M) {
    const t = this.env.terrain, R = this.R, p = this.p, st = this.env.statics;
    const list = this._pcList, pool = this._pcPool || (this._pcPool = []);
    let n = 0;
    const rec = (pr, wall, mu) => {
      let c = pool[n];
      if (!c) c = pool[n] = { pr: null, nW: V(), rW: V(), vrW: V(), d: 0, mn: 0, jn: 0, jt: V(), mu: 0.6, wall: false, sink: 0 };
      c.pr = pr; c.wall = wall; c.mu = mu; c.jn = 0; c.jt.set(0, 0, 0); c.item = null; c.tree = null; c.demo = null;
      list[n++] = c;
      return c;
    };
    // a bare coupler has to get right in among a parked tool's ears to pick it up
    const bare = this.rig.tool.kind === 'none';
    // a tree only pushes back as hard as its roots hold: past that it gives way (felling.js)
    const trees = this.env.trees, tb = this._treeBud || (this._treeBud = []);
    tb.length = 0;
    // a building element only pushes back as hard as it is strong: past that it gives (demolition.js)
    const demo = this.env.demo, db = this._demoBud || (this._demoBud = []);
    db.length = 0;
    for (const pr of this.probes) {
      pr.on = false;
      const rw = _pw.copy(pr.pb).applyQuaternion(R).add(p);
      if (pr.kind !== 'under' && pr.kind !== 'houseHi') {
        const surf = this.work.probeSurface(pr, rw.x, rw.z);
        const pen0 = surf - (rw.y - pr.r);
        // a heightfield has no overhangs: a tool deep under the surface is working inside the soil
        // (cutters and displacers handle that), unless it is sitting in rock
        if (pen0 > 0 && !(pen0 > 0.2 && (pr.kind === 'tool' || pr.kind === 'thumb') && rw.y - pr.r > t.sample(t.rock, rw.x, rw.z))) {
          const c = rec(pr, false, pr.kind === 'edge' ? 0.5 : 0.62);
          t.normalAt(rw.x, rw.z, c.nW);
          c.d = Math.min(pen0 * c.nW.y, 0.1);
        }
      }
      if (st) {
        const pen = st.sphere(rw.x, rw.y, rw.z, pr.r, _sn, bare && pr.kind !== 'house' && pr.kind !== 'houseHi' && pr.kind !== 'under' ? 'parked' : null);
        if (pen > 0) {
          const c = rec(pr, true, 0.45);
          c.nW.set(_sn.x, _sn.y, _sn.z);
          c.item = _sn.item;
          const hn = Math.hypot(_sn.x, _sn.z);
          if (trees && c.item && c.item.tag === 'tree' && hn > 0.25) {
            let b = null;
            for (const e of tb) if (e.item === c.item) { b = e; break; }
            if (!b) tb.push((b = { item: c.item, cap: trees.yieldMoment(c.item), sum: 0 }));
            c.tree = b;
            c.arm = Math.max(0.05, (rw.y - trees.groundOf(c.item)) * hn);
          }
          if (demo && c.item && c.item.tag === 'demo') {
            let b = null;
            for (const e of db) if (e.item === c.item) { b = e; break; }
            if (!b) db.push((b = { item: c.item, cap: demo.resist(c.item), sum: 0 }));
            c.demo = b;
          }
          c.d = Math.min(pen, 0.15);
        }
      }
    }
    if (!n) return;
    for (let k = 0; k < n; k++) {
      const c = list[k];
      c.rW.copy(c.pr.pb).applyQuaternion(R).add(p).sub(com);
      c.vrW.copy(c.pr.vRel).applyQuaternion(R);
      // a blade cutting its way forward (ToolWork): lowering it cuts deeper instead of lifting
      // the machine, and the floor it cuts gives slowly under its weight (the edge cuts at the
      // end of the frame, wherever the blade has got to)
      c.sink = 0;
      if (c.pr.kind === 'blade' && !c.wall && this.work.bladeSweep) {
        // driven forward it stands on the floor it cuts: the bank ahead pushes back through the
        // cutting edge (ToolWork), not through the slope of the ground being cut away
        c.nW.set(0, 1, 0);
        c.mn = 1 / this._kEff(c.rW, c.nW, M);
        if (this.work.bladeSink > 0) {
          c.sink = this.work.bladeSink;
          c.vrW.set(0, 0, 0);
        }
      }
      c.mn = 1 / this._kEff(c.rW, c.nW, M);
      if (c.wall) {
        // knocks for the camera and the sound
        const vn = _pv.crossVectors(w, c.rW).add(vc).add(c.vrW).dot(c.nW);
        if (vn < -0.25) this.work.bump(Math.min(1, -vn * 0.8));
      } else if (c.pr.kind !== 'blade') {
        // the bucket (or the arm) coming down on firm ground
        const vn = _pv.crossVectors(w, c.rW).add(vc).add(c.vrW).dot(c.nW);
        if (vn < -0.3) this.work.thud(Math.min(1, (-vn - 0.2) * 0.9) * (0.55 + 0.45 * Math.min(1.3, this.spec.s)));
      }
    }
    const capJ = 1.8 * M * GRAV * h, capW = 4 * M * GRAV * h;
    let sumJ = 0, sumW = 0;
    for (let it = 0; it < 4; it++) {
      for (let k = 0; k < n; k++) {
        const c = list[k], nn = c.nW, r = c.rW;
        const vp = _pv.crossVectors(w, r).add(vc).add(c.vrW);
        const vn = vp.dot(nn);
        // push out of the surface at a limited rate (no pop-up)
        const bias = c.sink ? -c.sink : Math.min(Math.max(0, c.d - 0.004) * 8, 0.2);
        let jNew = Math.max(0, c.jn + c.mn * (bias - vn));
        if (c.wall) {
          if (c.tree) {
            const B = c.tree, lim = B.cap * h, used = B.sum - c.jn * c.arm;
            if (used + jNew * c.arm > lim) jNew = Math.max(0, (lim - used) / c.arm);
            B.sum = used + jNew * c.arm;
          }
          if (c.demo) {
            const B = c.demo, lim = B.cap * h, used = B.sum - c.jn;
            if (used + jNew > lim) jNew = Math.max(0, lim - used);
            B.sum = used + jNew;
          }
          if (sumW - c.jn + jNew > capW) jNew = Math.max(0, capW - (sumW - c.jn));
          sumW += jNew - c.jn;
        } else {
          if (sumJ - c.jn + jNew > capJ) jNew = Math.max(0, capJ - (sumJ - c.jn));
          sumJ += jNew - c.jn;
        }
        const dj = jNew - c.jn;
        c.jn = jNew;
        if (dj !== 0) this._applyImpulse(vc, w, r, _pj.copy(nn).multiplyScalar(dj), M);
        // friction: stop the sliding, limited by the normal impulse
        vp.crossVectors(w, r).add(vc).add(c.vrW);
        const vt = _pt.copy(vp).addScaledVector(nn, -vp.dot(nn));
        const vtl = vt.length();
        if (vtl > 1e-6) {
          vt.multiplyScalar(1 / vtl);
          const mt = 1 / this._kEff(r, vt, M);
          const old = _po.copy(c.jt);
          c.jt.addScaledVector(vt, -mt * vtl);
          const lim = c.mu * c.jn, jl = c.jt.length();
          if (jl > lim) c.jt.multiplyScalar(lim / jl);
          this._applyImpulse(vc, w, r, old.subVectors(c.jt, old), M);
        }
      }
    }
    // contact forces for the hydraulics (base frame; averaged over the substeps in update)
    for (let k = 0; k < n; k++) {
      const c = list[k], pr = c.pr;
      const fn = c.jn / h;
      _pj.copy(c.nW).multiplyScalar(c.jn).add(c.jt).multiplyScalar(1 / h).applyQuaternion(this._Rinv);
      pr.fAcc.add(_pj);
      pr.on = true;
      if (c.wall) pr.wall = true;
      if (fn > pr.hit) pr.hit = fn;
      // a push on a tree trunk: the tree works out whether its roots hold (felling.js)
      if (c.item && c.item.tag === 'tree' && this.env.trees && c.jn > 0) this.env.trees.push(c.item, c.jn, c.nW.x, c.nW.z, com.y + c.rW.y);
      if (c.demo && c.jn > 0) this.env.demo.push(c.item, c.jn, c.nW.x, c.nW.y, c.nW.z, com.x + c.rW.x, com.y + c.rW.y, com.z + c.rW.z);
    }
  }

  // averaged probe forces + external forces + arm gravity -> joint torques -> pressure / stall
  _jointLoads(dt) {
    const tau = this.tauExt, piv = this.piv;
    for (const k in tau) tau[k] = 0;
    const addT = (joint, point, force) => {
      const pv = piv[joint];
      if (!pv || !pv.ok) return;
      _tmp.subVectors(point, pv.o);
      _tmp2.crossVectors(_tmp, force);
      tau[joint] += _tmp2.dot(pv.a);
    };
    for (const pr of this.probes) {
      if (pr.fAcc.lengthSq() < 1) continue;
      for (const j of pr.chain) addT(j, pr.pb, pr.fAcc);
    }
    for (const ef of this.extForces) for (const j of ef.chain || CHAIN) addT(j, ef.pb, ef.f);
    this.tauPush = tau.boom;
    // gravity of the arm parts and the payload (base frame)
    _q1.copy(this.R).invert();
    const g = V(0, -GRAV, 0).applyQuaternion(_q1);
    const m = this.rig.model, M = this.mass;
    const boomC = V(0, this.arm.kneeV * 0.9, -this.arm.Lb * 0.48).applyMatrix4(m.boom.group.matrixWorld);
    const stickC = V(0, 0, -this.arm.Ls * 0.42).applyMatrix4(m.stick.group.matrixWorld);
    const toolC = this.work.toolCOM(V());
    const tm = this.work.toolMass() + this.work.loadMass();
    addT('boom', boomC, g.clone().multiplyScalar(0.075 * M));
    const fS = g.clone().multiplyScalar(0.04 * M);
    addT('boom', stickC, fS); addT('stick', stickC, fS);
    const fT = g.clone().multiplyScalar(tm);
    addT('boom', toolC, fT); addT('stick', toolC, fT); addT('bucket', toolC, fT);
    const tmax = this._tmax();
    for (const j of ['boom', 'stick', 'bucket', 'swing']) {
      const dir = this.cmdDir[j];
      // boom-down pushes on the rod side of the cylinders (half the area) against a lowering
      // valve: about a third of the lifting torque. Like a real machine that is still enough to
      // jack the front of the tracks up, and a careless operator can stand it on its counterweight
      const load = Math.abs(tau[j]) / (j === 'boom' && dir < 0 ? tmax[j] * 0.36 : tmax[j]);
      const opposing = dir !== 0 && dir * tau[j] < 0;
      this.press[j] = damp(this.press[j], opposing ? load : load * 0.3, 12, dt);
      const target = opposing ? clamp((1 - load) / 0.3, 0, 1) : 1;
      this.stall[j] = damp(this.stall[j], target, target < this.stall[j] ? 25 : 8, dt);
    }
  }

  _finishPose() {
    const r = this.root;
    r.position.copy(this.p);
    r.quaternion.copy(this.R);
    r.updateMatrixWorld(true);
    if (this.rig.tool.hangs) {
      const hs = this.work.hangSwing;
      this.rig._hang(this.rig.tool.hang, { hangDir: _tmp.set(hs.x, -1, hs.z).normalize() });
    }
    this.rig._hoses();
    _tmp.set(0, 1, 0).applyQuaternion(this.R);
    this.tilt = Math.acos(clamp(_tmp.y, -1, 1));
    this.stats.maxTilt = Math.max(this.stats.maxTilt, this.tilt);
  }

  // tracks leave prints in grass/snow and compact loose soil
  _trackMarks(dt) {
    const t = this.env.terrain, mk = this._marks;
    mk.t += dt;
    const moving = this.speed > 0.05 || Math.abs(this.belt[0]) + Math.abs(this.belt[1]) > 0.1 || Math.abs(this.w.y) > 0.05;
    if (!moving) return;
    const T = this.spec.track, N = t.N, W = N + 1;
    const rt = _tmp.set(1, 0, 0).applyQuaternion(this.R);
    // each roller over a spot wears it a little more: one pass flattens the turf, a few tear it to
    // mud, and a skid turn grinds it up at once
    const inc = WEAR.track * (1 + Math.min(2, Math.abs(this.w.y) * 6));
    for (const c of this.contacts) {
      if (!c.on || c.fn < 1) continue;
      const k0 = Math.round(t.gz(c.wz)) * W + Math.round(t.gx(c.wx));
      if (k0 === c.lastK) continue;
      c.lastK = k0;
      const nS = Math.max(1, Math.round(T.shoe / t.cell));
      for (let a = 0; a <= nS; a++) {
        const off = (a / nS - 0.5) * T.shoe;
        const x = c.wx + rt.x * off, z = c.wz + rt.z * off;
        const i = Math.round(t.gx(x)), j = Math.round(t.gz(z));
        if (i < 1 || j < 1 || i >= N || j >= N) continue;
        const k = j * W + i;
        let changed = false;
        if (t.dist[k] < 250) { const d0 = t.dist[k]; t.dist[k] = Math.min(255, d0 + inc * (0.7 + Math.random() * 0.6)); if (d0 < 200) t.h[k] -= 0.003; changed = true; }
        const lo = t.loose[k];
        // loose spoil under a track or tyre is pressed back towards bank density, a bit each pass
        if (lo > 0.03) { const dc = lo * 0.12; t.loose[k] = lo - dc; t.h[k] -= dc * t.shrink(k); t.stats.compacted += dc * t.cell * t.cell; changed = true; }
        // and each pass presses the surface a little harder (a few passes roll it firm)
        t.press(k, 0.06);
        if (changed) {
          if (i < mk.i0) mk.i0 = i; if (i > mk.i1) mk.i1 = i;
          if (j < mk.j0) mk.j0 = j; if (j > mk.j1) mk.j1 = j;
        }
      }
    }
    if (mk.t > 0.3 && mk.i1 >= 0) {
      t.markDirty(mk.i0, mk.j0, mk.i1, mk.j1);
      mk.i0 = mk.j0 = 1e9; mk.i1 = mk.j1 = -1; mk.t = 0;
    }
  }

  setLevers(input) {
    this._lev = { leverL: input.leverL, leverR: input.leverR, pedalL: input.pedalL, pedalR: input.pedalR };
  }

  eyeWorld(out) { return this.rig.model.house.group.localToWorld(out.copy(this.rig.model.eye)); }
  houseQuat(out) { return this.rig.model.house.group.getWorldQuaternion(out); }

  serialize() {
    return {
      machine: this.spec.id, livery: this.livery.id, loadout: { ...this.rig.loadout },
      p: this.p.toArray(), R: this.R.toArray(), q: { ...this.q }, hours: this.engine.hours, fuel: this.engine.fuel, stats: { ...this.stats },
      work: this.work.serialize(),
    };
  }
  restore(d) {
    this.p.fromArray(d.p); this.R.fromArray(d.R);
    Object.assign(this.q, d.q);
    this.engine.hours = d.hours || 0; this.engine.fuel = d.fuel ?? 1;
    if (this.engine.fuel <= 0) { this.engine.running = false; this.engine.rpm = 0; }
    if (d.stats) Object.assign(this.stats, d.stats);
    if (d.work) this.work.restore(d.work);
    this.v.set(0, 0, 0); this.w.set(0, 0, 0);
    this._settleDynamics();
    this._poseLocal();
    for (let i = 0; i < 20; i++) this._stepBase(1 / 240, true);
    for (const p of this.probes) p.init = false;
    this.work.resetMotion();
    this._finishPose();
  }

  dispose() {
    this.env.scene.remove(this.root);
    this.work.dispose();
    disposeTree(this.root, true);
  }
}

// sample points (local to c.obj) covering an attachment collider
function colliderPoints(c) {
  const pts = [];
  if (c.type === 'box') {
    const [cx, cy, cz] = c.center, [hx, hy, hz] = c.half;
    const e = new THREE.Euler(c.rotX || 0, 0, 0);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 0, 1]) {
      pts.push(V(sx * hx, sy * hy, sz * hz).applyEuler(e).add(V(cx, cy, cz)));
    }
  } else if (c.type === 'hull') {
    const step = Math.max(1, Math.floor(c.points.length / 16));
    for (let i = 0; i < c.points.length; i += step) pts.push(V(...c.points[i]));
  } else if (c.type === 'capsule') {
    for (const p of [c.a, c.b]) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) pts.push(V(p[0] + dx * c.r, p[1] + dy * c.r, p[2]));
  } else if (c.type === 'cylinder') {
    const [cx, cy, cz] = c.center;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      for (const sz of [-0.5, 0.5]) pts.push(V(cx + Math.cos(a) * c.r, cy + Math.sin(a) * c.r, cz + sz * c.h));
    }
  }
  return pts;
}
