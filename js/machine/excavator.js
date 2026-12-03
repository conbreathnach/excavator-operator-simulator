// Excavator simulation: hydraulics (flow sharing, cylinder speeds, cushioning, stall), swing
// with inertia, two-track rigid-body base resting on the deformable terrain (spring contacts +
// stick/slip track friction, so the machine can be lifted, tipped and walked with the bucket),
// arm/tool contact probes and the coupling between contact loads and the hydraulics.
import * as THREE from 'three';
import { ExcavatorRig } from './rig.js';
import { machineById, LIVERIES, defaultLoadout } from './specs.js';
import { clamp, damp } from '../core/util.js';
import { ToolWork } from './toolwork.js';

const GRAV = 9.81;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const _v1 = V(), _v2 = V(), _v3 = V(), _v4 = V(), _v5 = V(), _n = V(), _t = V(), _l = V();
const _q1 = new THREE.Quaternion(), _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4();

// joints that can carry load from contacts, in kinematic order
const CHAIN = ['swing', 'boom', 'stick', 'bucket'];

export class Excavator {
  constructor(env, opts) {
    this.env = env;
    const spec = (this.spec = { ...machineById(opts.machine) });
    this.livery = LIVERIES.find((l) => l.id === opts.livery) || LIVERIES[0];
    const lo = opts.loadout || defaultLoadout(spec);
    this.rig = new ExcavatorRig(spec, this.livery, lo);
    this.arm = this.rig.arm;
    this.root = this.rig.root;
    env.scene.add(this.root);
    const s = spec.s;
    const arm = this.arm;
    this.q = { swing: 0, boom: 0.25, stick: -1.85, bucket: -1.5, offset: 0, blade: 0.3, tilt: 0, rotate: 0, thumb: 0.15, grip: 0.7, hammer: 0, augerAngle: 0, vibe: 0 };
    this.qd = { swing: 0, boom: 0, stick: 0, bucket: 0, offset: 0, blade: 0, tilt: 0, rotate: 0, thumb: 0, grip: 0 };
    this.limits = {
      boom: [arm.boomMin, arm.boomMax], stick: [arm.stickMin, arm.stickMax], bucket: [arm.bucketMin, arm.bucketMax],
      offset: spec.boom.swing ? spec.boom.swing : [0, 0], blade: [-0.32, 0.5], tilt: [-0.7, 0.7], thumb: [0, 2.75], grip: [0, 1],
    };
    // full-range times at full flow (s): [positive direction, negative direction]
    const k = 1 / (spec.speed.cyl || 1);
    this.times = { boom: [2.9 * k, 2.3 * k], stick: [2.7 * k, 3.0 * k], bucket: [1.8 * k, 2.5 * k] };
    this.cylSpeed = {
      boom: [(arm.boomCylRange[1] - arm.boomCylRange[0]) / this.times.boom[0], (arm.boomCylRange[1] - arm.boomCylRange[0]) / this.times.boom[1]],
      stick: [(arm.stickCylRange[1] - arm.stickCylRange[0]) / this.times.stick[0], (arm.stickCylRange[1] - arm.stickCylRange[0]) / this.times.stick[1]],
      bucket: [(arm.bucketCylRange[1] - arm.bucketCylRange[0]) / this.times.bucket[0], (arm.bucketCylRange[1] - arm.bucketCylRange[0]) / this.times.bucket[1]],
    };
    // --- base rigid body
    this.mass = spec.mass * 1000;
    this.p = V(); this.R = new THREE.Quaternion(); this.v = V(); this.w = V();
    this.belt = [0, 0];
    this.trackOff = [0, 0];
    this.speedHigh = false;
    const T = spec.track;
    const L = T.length, Wd = T.gauge + T.shoe, H = 2.6 * s;
    const M = this.mass;
    this.Ib = V((M / 12) * (H * H + L * L) * 1.5, (M / 12) * (L * L + Wd * Wd) * 1.9, (M / 12) * (Wd * Wd + H * H) * 1.25);
    // track contact points (base frame), 7 per side
    const fp = this.rig.model.track.footprint;
    this.contacts = [];
    const nC = 7;
    for (const side of [0, 1]) {
      const x = (side === 0 ? -1 : 1) * T.gauge / 2;
      for (let i = 0; i < nC; i++) {
        const z = fp.zI + (fp.zS - fp.zI) * (i / (nC - 1));
        this.contacts.push({ side, pb: V(x, 0, z), dt: 0, dl: 0, fn: 0, on: false, wx: 0, wz: 0 });
      }
    }
    const W = M * GRAV;
    const nAll = this.contacts.length;
    // nonlinear ground spring: ~1.5 cm static sink on all points, stiffer when fewer points carry the load
    this.kn1 = (3.87 * W) / (nAll / 14) / 14 * 14 / nAll * (nAll / 14);
    this.kn1 = 3.87 * W * (14 / nAll);
    this.kn2 = 59.6 * W * (14 / nAll);
    this.cn = 2 * 0.75 * Math.sqrt(this.kn1 * 2.2 * (M / nAll));
    this.ks = (0.7 * W / nAll) / 0.008;
    this.cs = 2 * 0.6 * Math.sqrt(this.ks * (M / nAll));
    this.mu = { long: 0.75, lat: 0.62 };
    // probe contact stiffness: a single probe can carry the machine at ~5 cm
    this.kp = W / 0.05;
    this.cp = 2 * 0.6 * Math.sqrt(this.kp * M * 0.25);
    this.engine = { rpm: 900, target: 900, idleTimer: 0, load: 0, running: true, autoIdle: true, hours: 0, fuel: 1 };
    this.rpmIdle = 950; this.rpmWork = spec.klass === 'mini' ? 2300 : spec.klass === 'mass' ? 1800 : 1950;
    this.press = { boom: 0, stick: 0, bucket: 0, swing: 0 }; // load ratio 0..1+
    this.stall = { boom: 1, stick: 1, bucket: 1, swing: 1 };
    this.tauExt = { swing: 0, boom: 0, stick: 0, bucket: 0, blade: 0 };
    this.extForces = []; // {pb: base-frame point, f: base-frame force} applied during substeps (cutting, props)
    this.lights = false; this.beacon = true;
    this.horn = false;
    this.travelAlarm = 0;
    this.stats = { dist: 0, swings: 0, maxTilt: 0 };
    this.tilt = 0; // machine inclination (rad)
    this.lifted = 0; // fraction of track points off the ground
    this.flow = 0;
    this.hydroTemp = 40;
    this.work = new ToolWork(this, env);
    this._buildProbes();
    this.place(opts.x || 0, opts.z || 0, opts.yaw || 0);
  }

  get loadout() { return this.rig.loadout; }
  get tool() { return this.rig.tool; }

  setLoadout(lo) {
    this.work.dropLoad();
    this.rig.setLoadout(lo);
    this._buildProbes();
    this.work.onToolChanged();
  }

  // -------------------------------------------------------------------------------- probes
  _buildProbes() {
    const m = this.rig.model, s = this.spec.s, arm = this.arm, H = this.spec.house;
    const P = (this.probes = []);
    const add = (obj, p, r, chain, kind) => P.push({ obj, p: p.clone(), r, chain, kind, pb: V(), fAcc: V(), d: 0, on: false, dt: V(), hit: 0 });
    // house: counterweight & sides
    const hg = m.house.group;
    const R = m.house.R, Wh = m.house.Wh;
    for (const a of [-0.9, -0.45, 0, 0.45, 0.9]) {
      const x = Math.sin(a) * R * 0.97, z = Math.cos(a) * R * 0.97;
      if (Math.abs(x) <= Wh / 2) add(hg, V(x, 0.25 * s, z), 0.12 * s, ['swing'], 'house');
    }
    for (const sx of [-1, 1]) add(hg, V(sx * Wh * 0.5, 0.2 * s, m.house.zFront + 0.2 * s), 0.1 * s, ['swing'], 'house');
    // boom underside & top
    const bt = m.boom.bot, tp = m.boom.top, N = bt.length - 1;
    for (const f of [0.35, 0.55, 0.75, 0.92]) {
      const i = Math.round(f * N);
      add(m.boom.group, V(0, bt[i][1] + 0.05 * s, -bt[i][0]), 0.14 * s, ['swing', 'boom'], 'arm');
      add(m.boom.group, V(0, tp[i][1] - 0.05 * s, -tp[i][0]), 0.14 * s, ['swing', 'boom'], 'arm');
    }
    // stick underside, back & nose
    const hT = arm.stickH.tip, hR = arm.stickH.root;
    for (const f of [0.25, 0.5, 0.75, 0.95]) add(m.stick.group, V(0, -hT * 0.45, -arm.Ls * f), 0.12 * s, ['swing', 'boom', 'stick'], 'arm');
    for (const f of [0.3, 0.7]) add(m.stick.group, V(0, hR * 0.4, -arm.Ls * f), 0.12 * s, ['swing', 'boom', 'stick'], 'arm');
    add(m.stick.group, V(0, arm.E.y, -arm.E.x + 0.1 * s), 0.15 * s, ['swing', 'boom', 'stick'], 'arm');
    // blade
    if (m.blade) {
      const B = m.blade;
      for (const f of [-0.48, 0, 0.48]) add(B.pivot, V(f * B.width, -B.yPivot + 0.04 * s, -B.reach), 0.04 * s, ['blade'], 'blade');
    }
    // attachments
    const tchain = this.rig.loadout.tilt ? ['swing', 'boom', 'stick', 'bucket', 'tilt'] : ['swing', 'boom', 'stick', 'bucket'];
    for (const part of this.rig.attachmentParts()) {
      if (!part.probes) continue;
      const chain = part === this.rig.thumb ? ['swing', 'boom', 'stick', 'thumb'] : tchain;
      for (const pr of part.probes) add(pr.obj, pr.p, pr.r, chain, part === this.rig.thumb ? 'thumb' : 'tool');
    }
  }

  // -------------------------------------------------------------------------------- placement
  place(x, z, yaw = 0) {
    const t = this.env.terrain;
    this.R.setFromAxisAngle(V(0, 1, 0), yaw);
    // find resting height: highest ground under the footprint
    let hmax = -1e9;
    for (const c of this.contacts) {
      _v1.copy(c.pb).applyQuaternion(this.R);
      hmax = Math.max(hmax, t.heightAt(x + _v1.x, z + _v1.z));
    }
    this.p.set(x, hmax + 0.05, z);
    this.v.set(0, 0, 0); this.w.set(0, 0, 0);
    for (const c of this.contacts) { c.dt = c.dl = 0; }
    this._poseLocal();
    for (let i = 0; i < 30; i++) this._stepBase(1 / 240, true);
    this._finishPose();
  }

  get yaw() {
    _v1.set(0, 0, -1).applyQuaternion(this.R);
    return Math.atan2(-_v1.x, -_v1.z);
  }

  // -------------------------------------------------------------------------------- main update
  update(dt, c) {
    const spec = this.spec, q = this.q, qd = this.qd, eng = this.engine;
    // ---- engine & flow
    const anyInput = Math.abs(c.boom) + Math.abs(c.stick) + Math.abs(c.bucket) + Math.abs(c.swing) + Math.abs(c.trackL) + Math.abs(c.trackR)
      + Math.abs(c.blade) + Math.abs(c.tilt) + Math.abs(c.rotate) + Math.abs(c.offset) + c.aux1 + c.aux2 > 0.04;
    if (anyInput) eng.idleTimer = 0; else eng.idleTimer += dt;
    eng.target = !eng.running ? 0 : (eng.autoIdle && eng.idleTimer > 4 ? this.rpmIdle : this.rpmWork);
    const droop = eng.load * 140;
    const tgt = Math.max(0, eng.target - droop);
    eng.rpm += clamp(tgt - eng.rpm, -900 * dt, 1400 * dt);
    const rpmF = clamp((eng.rpm - 500) / (this.rpmWork - 500), 0, 1.05);
    // demands
    const dm = {
      boom: Math.abs(c.boom) * (c.boom > 0 ? 1.15 : 0.7), stick: Math.abs(c.stick), bucket: Math.abs(c.bucket) * 0.75,
      swing: Math.abs(c.swing) * 0.7, tilt: Math.abs(c.tilt) * 0.25, rotate: Math.abs(c.rotate) * 0.25, offset: Math.abs(c.offset) * 0.35,
      blade: Math.abs(c.blade) * 0.45, aux: Math.max(c.aux1, c.aux2) * this.work.auxFlow(),
    };
    let total = 0;
    for (const kk in dm) total += dm[kk];
    const cap = 2.15;
    const share = total > cap ? cap / total : 1;
    this.flow = Math.min(total, cap) / cap;
    const fl = share * rpmF;
    // ---- arm cylinders (rate from cylinder speed / lever arm), with spool lag and end cushioning
    const lagK = 1 - Math.exp(-dt / 0.09);
    const jointRate = (name, cmd, dLdA, dirSign) => {
      // dirSign: +1 when increasing angle extends the cylinder
      if (Math.abs(cmd) < 1e-3) return 0;
      const extend = cmd * dirSign > 0;
      const vmax = this.cylSpeed[name][cmd > 0 ? 0 : 1];
      const v = Math.abs(cmd) * vmax * fl;
      const r = v / Math.max(Math.abs(dLdA), 0.08 * this.spec.s);
      void extend;
      return Math.sign(cmd) * r;
    };
    const arm = this.arm;
    const tBoom = jointRate('boom', c.boom, arm.dBoom(q.boom), 1);
    const tStick = jointRate('stick', c.stick, arm.dStick(q.stick), -1);
    const tBucket = jointRate('bucket', -c.bucket, arm.dBucket(q.bucket), -1);
    const cushion = (name, rate) => {
      const [lo, hi] = this.limits[name];
      const x = q[name];
      const zone = 0.07;
      if (rate > 0 && hi - x < zone) return rate * clamp(0.2 + (hi - x) / zone * 0.8, 0, 1);
      if (rate < 0 && x - lo < zone) return rate * clamp(0.2 + (x - lo) / zone * 0.8, 0, 1);
      return rate;
    };
    const st = this.stall;
    qd.boom += (cushion('boom', tBoom * st.boom) - qd.boom) * lagK;
    qd.stick += (cushion('stick', tStick * st.stick) - qd.stick) * lagK;
    qd.bucket += (cushion('bucket', tBucket * st.bucket) - qd.bucket) * lagK;
    // overload relief: very large external torques back-drive a joint slowly
    for (const j of ['boom', 'stick', 'bucket']) {
      const over = this.press[j] - 1.25;
      if (over > 0 && Math.abs(qd[j]) < 0.05) qd[j] += Math.sign(this.tauExt[j]) * Math.min(0.15, over * 0.12) * 0.2;
    }
    // ---- swing with inertia
    const swingMax = spec.speed.swing * fl;
    const inertiaF = this._swingInertiaFactor();
    const wTarget = -c.swing * swingMax * st.swing;
    const accel = (swingMax / 1.25) / inertiaF;
    const decel = (swingMax / 0.7) / inertiaF;
    const dw = wTarget - qd.swing;
    const lim = (Math.sign(dw) === Math.sign(qd.swing) || Math.abs(qd.swing) < 1e-3 ? accel : decel) * dt;
    qd.swing += clamp(dw, -lim, lim);
    // swing hitting something: torque from contacts stops it
    if (this.press.swing > 0.85 && qd.swing * this.tauExt.swing < 0) qd.swing *= 0.4;
    // ---- small functions
    const simple = (name, cmd, speed) => {
      const r = cmd * speed * Math.min(1, fl * 1.2);
      qd[name] += (r - qd[name]) * lagK;
    };
    simple('offset', c.offset, 0.55);
    simple('blade', c.blade, 0.55);
    simple('tilt', c.tilt, 0.9);
    simple('rotate', c.rotate, 1.6);
    // integrate & clamp
    const integ = (name) => {
      q[name] += qd[name] * dt;
      const L = this.limits[name];
      if (L) {
        if (q[name] < L[0]) { q[name] = L[0]; if (qd[name] < 0) qd[name] = 0; }
        if (q[name] > L[1]) { q[name] = L[1]; if (qd[name] > 0) qd[name] = 0; }
      }
    };
    const prev = { boom: q.boom, stick: q.stick, bucket: q.bucket, swing: q.swing, offset: q.offset, tilt: q.tilt };
    for (const n of ['boom', 'stick', 'bucket', 'offset', 'blade', 'tilt']) integ(n);
    q.swing += qd.swing * dt;
    q.rotate += qd.rotate * dt;
    // ---- tool functions (thumb, grip, hammer...)
    this.work.updateAux(dt, c, fl);
    // ---- tracks
    const vMax = spec.speed.track[1] * (this.speedHigh ? 1 : 0.56) * Math.min(1, rpmF * 1.1);
    for (const side of [0, 1]) {
      const cmd = side === 0 ? c.trackL : c.trackR;
      const target = cmd * vMax;
      const b = this.belt[side];
      const a = (Math.abs(target) > Math.abs(b) && Math.sign(target) === Math.sign(b || target) ? 0.9 : 2.2) * dt;
      this.belt[side] += clamp(target - b, -a, a);
    }
    this.travelAlarm = Math.abs(this.belt[0]) + Math.abs(this.belt[1]) > 0.05 ? 1 : 0;

    // ---- pose in base frame, self-collision guard, probes & torques
    this._poseLocal();
    if (this._selfCollision()) {
      // revert the arm motion that caused the collision
      q.boom = prev.boom; q.stick = prev.stick; q.bucket = prev.bucket; q.offset = prev.offset; q.tilt = prev.tilt;
      qd.boom *= -0.1; qd.stick *= -0.1; qd.bucket *= -0.1;
      this._poseLocal();
      this.work.bump(0.5);
    }
    // tool work (cutting, dumping...) produces external forces in base frame
    this.extForces.length = 0;
    this.work.preStep(dt);
    // ---- base physics substeps
    const nsub = 8, h = dt / nsub;
    for (const p of this.probes) { p.fAcc.set(0, 0, 0); p.hit = 0; }
    for (let i = 0; i < nsub; i++) this._stepBase(h, false);
    for (const p of this.probes) p.fAcc.multiplyScalar(1 / nsub);
    this._jointLoads(dt);
    // ---- final world pose
    this._finishPose();
    this.work.postStep(dt);
    // track animation & stats
    for (const side of [0, 1]) this.trackOff[side] += this.belt[side] * dt;
    this.stats.dist += this.v.length() * dt;
    eng.load = clamp(this.flow * 0.5 + Math.max(this.press.boom, this.press.stick, this.press.bucket) * 0.5 + (Math.abs(this.belt[0]) + Math.abs(this.belt[1])) * 0.1, 0, 1.2);
    eng.hours += dt / 3600;
    eng.fuel = Math.max(0, eng.fuel - dt * (0.000004 + eng.load * 0.00001) * (eng.rpm / 2000));
    this.hydroTemp = damp(this.hydroTemp, 45 + eng.load * 30, 0.01, dt);
  }

  _swingInertiaFactor() {
    // how much heavier the swinging mass is than the empty, tucked machine
    const reach = Math.max(1, this.work.toolReach());
    const load = this.work.loadMass();
    return 1 + (reach / (this.arm.Lb + this.arm.Ls)) * 0.6 + load / (this.mass * 0.25);
  }

  // Pose the rig with the root at identity so matrixWorld == base-frame transforms.
  _poseLocal() {
    const r = this.root;
    r.position.set(0, 0, 0);
    r.quaternion.identity();
    r.updateMatrix();
    const q = this.q;
    const L = this._lev || {};
    this.rig.pose({
      swing: q.swing, boom: q.boom, stick: q.stick, bucket: q.bucket, offset: q.offset, blade: q.blade,
      tilt: q.tilt, rotate: q.rotate, thumb: q.thumb, grip: q.grip, hammer: q.hammer, augerAngle: q.augerAngle, vibe: q.vibe,
      trackL: this.trackOff[0], trackR: this.trackOff[1], leverL: L.leverL, leverR: L.leverR, pedalL: L.pedalL, pedalR: L.pedalR,
      hangSwing: this.work.hangSwing,
    });
    for (const p of this.probes) p.pb.copy(p.p).applyMatrix4(p.obj.matrixWorld);
    // joint pivots & axes in base frame
    const m = this.rig.model;
    this.piv = this.piv || { swing: { o: V(), a: V() }, boom: { o: V(), a: V() }, stick: { o: V(), a: V() }, bucket: { o: V(), a: V() }, tilt: { o: V(), a: V() }, thumb: { o: V(), a: V() }, blade: { o: V(), a: V() } };
    const setPiv = (pv, obj, axis) => {
      pv.o.setFromMatrixPosition(obj.matrixWorld);
      pv.a.copy(axis).transformDirection(obj.matrixWorld);
    };
    setPiv(this.piv.swing, m.houseG, V(0, 1, 0));
    setPiv(this.piv.boom, m.boomPivot, V(1, 0, 0));
    setPiv(this.piv.stick, m.stickPivot, V(1, 0, 0));
    setPiv(this.piv.bucket, m.toolPivot, V(1, 0, 0));
    if (this.rig.tilt) setPiv(this.piv.tilt, this.rig.tilt.tiltPivot, V(0, 1, 0));
    if (this.rig.thumb) setPiv(this.piv.thumb, this.rig.thumb.pivot, V(1, 0, 0));
    if (m.blade) setPiv(this.piv.blade, m.blade.pivot, V(1, 0, 0));
    this.com = this._centerOfMass(this.com || V());
  }

  _centerOfMass(out) {
    const m = this.rig.model, s = this.spec.s, M = this.mass;
    const parts = this._massParts || (this._massParts = [
      { w: 0.37, obj: m.under, p: V(0, this.spec.track.height * 0.4, 0) },
      { w: 0.47, obj: m.house.group, p: V(0, 0.55 * s, this.spec.house.tail * 0.33) },
      { w: 0.075, obj: m.boom.group, p: V(0, this.arm.kneeV * 0.9, -this.arm.Lb * 0.48) },
      { w: 0.04, obj: m.stick.group, p: V(0, 0, -this.arm.Ls * 0.42) },
    ]);
    out.set(0, 0, 0);
    let tot = 0;
    for (const pt of parts) {
      _v1.copy(pt.p).applyMatrix4(pt.obj.matrixWorld);
      out.addScaledVector(_v1, pt.w * M);
      tot += pt.w * M;
    }
    // tool + payload
    const tm = this.work.toolMass(), lm = this.work.loadMass();
    this.work.toolCOM(_v2);
    out.addScaledVector(_v2, tm + lm);
    tot += tm + lm;
    this.totalMass = tot;
    return out.multiplyScalar(1 / tot);
  }

  // Bucket/arm must not pass through the cab, tracks or blade
  _selfCollision() {
    const m = this.rig.model;
    const hb = this._houseBox || (this._houseBox = this._computeHouseBoxes());
    const inv = _m1.copy(m.house.group.matrixWorld).invert();
    for (const p of this.probes) {
      if (p.kind !== 'tool' && p.kind !== 'thumb') continue;
      // against the cab & house (house frame)
      _v1.copy(p.pb).applyMatrix4(inv);
      for (const b of hb.house) {
        if (_v1.x > b[0] - p.r && _v1.x < b[1] + p.r && _v1.y > b[2] - p.r && _v1.y < b[3] + p.r && _v1.z > b[4] - p.r && _v1.z < b[5] + p.r) return true;
      }
      // against undercarriage boxes (base frame)
      for (const b of hb.under) {
        if (p.pb.x > b[0] - p.r && p.pb.x < b[1] + p.r && p.pb.y > b[2] - p.r && p.pb.y < b[3] + p.r && p.pb.z > b[4] - p.r && p.pb.z < b[5] + p.r) return true;
      }
    }
    return false;
  }

  _computeHouseBoxes() {
    const m = this.rig.model, sp = this.spec, s = sp.s;
    const cb = m.cab.box;
    const H = m.house;
    const house = [
      [cb.x0 - 0.02, cb.x1 + 0.02, cb.yf, cb.yr + 0.1, cb.zf - 0.02, cb.zr], // cab
      [-H.Wh / 2, H.Wh / 2, -0.1, H.hoodY, H.zCW - 0.4 * s, H.R], // engine & counterweight
    ];
    const T = sp.track;
    const under = [];
    for (const sx of [-1, 1]) under.push([sx * T.gauge / 2 - T.shoe / 2, sx * T.gauge / 2 + T.shoe / 2, 0, T.height, -T.length / 2, T.length / 2].sort ? [Math.min(sx * T.gauge / 2 - T.shoe / 2, sx * T.gauge / 2 + T.shoe / 2), Math.max(sx * T.gauge / 2 - T.shoe / 2, sx * T.gauge / 2 + T.shoe / 2), 0, T.height, -T.length / 2, T.length / 2] : null);
    if (m.blade) {
      const B = m.blade;
      under.push([-B.width / 2, B.width / 2, 0, B.height + 0.05, -B.reach - 0.08 * s + (this.q.blade > 0.3 ? 0 : 0), -B.reach + 0.25 * s]);
    }
    return { house, under };
  }

  // -------------------------------------------------------------------------------- rigid body step
  _stepBase(h, settle) {
    const t = this.env.terrain, M = this.totalMass || this.mass;
    const p = this.p, R = this.R, v = this.v, w = this.w;
    const com = _v5.copy(this.com).applyQuaternion(R).add(p); // world CoM
    const F = _v3.set(0, -M * GRAV, 0);
    const Tq = _v4.set(0, 0, 0);
    const fwd = _v1.set(0, 0, -1).applyQuaternion(R);
    const right = _v2.set(1, 0, 0).applyQuaternion(R);
    const rw = this._rw || (this._rw = V()), vp = this._vp || (this._vp = V()), f = this._f || (this._f = V()), arm = this._arm || (this._arm = V());
    // ---- tracks
    let onCount = 0;
    for (const c of this.contacts) {
      rw.copy(c.pb).applyQuaternion(R).add(p);
      const gh = t.heightAt(rw.x, rw.z);
      const pen0 = gh - rw.y;
      if (pen0 <= 0) { c.on = false; c.fn = 0; c.dt *= 0.5; c.dl *= 0.5; continue; }
      t.normalAt(rw.x, rw.z, _n);
      const d = pen0 * _n.y;
      arm.subVectors(rw, p);
      vp.crossVectors(w, arm).add(v);
      const vn = vp.dot(_n);
      let fn = this.kn1 * d + this.kn2 * d * d - this.cn * vn;
      if (fn < 0) fn = 0;
      // tangent frame on the ground
      _t.copy(fwd).addScaledVector(_n, -fwd.dot(_n)).normalize();
      _l.crossVectors(_t, _n); // points to the machine's right
      const belt = settle ? 0 : this.belt[c.side];
      const sT = vp.dot(_t) - belt;
      const sL = vp.dot(_l);
      c.dt += sT * h; c.dl += sL * h;
      let ft = -this.ks * c.dt - this.cs * sT;
      let fl = -this.ks * c.dl - this.cs * sL;
      const ground = this.work.groundGrip(rw.x, rw.z);
      const capT = this.mu.long * ground * fn, capL = this.mu.lat * ground * fn;
      if (Math.abs(ft) > capT) { ft = Math.sign(ft) * capT; c.dt = -(ft) / this.ks * 0.9; }
      if (Math.abs(fl) > capL) { fl = Math.sign(fl) * capL; c.dl = -(fl) / this.ks * 0.9; }
      f.copy(_n).multiplyScalar(fn).addScaledVector(_t, ft).addScaledVector(_l, fl);
      F.add(f);
      arm.subVectors(rw, com);
      Tq.add(_v1.crossVectors(arm, f));
      fwd.set(0, 0, -1).applyQuaternion(R); // restore (clobbered by _v1 use)
      c.on = true; c.fn = fn; c.wx = rw.x; c.wz = rw.z;
      onCount++;
    }
    this.lifted = 1 - onCount / this.contacts.length;
    // ---- probes (arm, tool, house, blade)
    if (!settle) {
      for (const pr of this.probes) {
        rw.copy(pr.pb).applyQuaternion(R).add(p);
        const surf = this.work.probeSurface(pr, rw.x, rw.z);
        const pen0 = surf - (rw.y - pr.r);
        if (pen0 <= 0) { pr.on = false; pr.dt.multiplyScalar(0.5); continue; }
        t.normalAt(rw.x, rw.z, _n);
        const d = Math.min(pen0 * _n.y, 0.25);
        arm.subVectors(rw, p);
        vp.crossVectors(w, arm).add(v);
        // include the motion of the probe due to joint movement (approx. from last frame)
        const vn = vp.dot(_n);
        let fn = this.kp * d - this.cp * vn;
        if (fn < 0) fn = 0;
        // friction (stick-slip) in the ground plane
        _t.copy(vp).addScaledVector(_n, -vn);
        pr.dt.addScaledVector(_t, h);
        pr.dt.addScaledVector(_n, -pr.dt.dot(_n));
        f.copy(pr.dt).multiplyScalar(-this.ks * 2).addScaledVector(_t, -this.cs * 0.5);
        const cap = 0.65 * fn;
        const fl2 = f.length();
        if (fl2 > cap) { f.multiplyScalar(cap / fl2); pr.dt.copy(f).multiplyScalar(-0.9 / (this.ks * 2)); }
        f.addScaledVector(_n, fn);
        F.add(f);
        arm.subVectors(rw, com);
        Tq.add(_v1.crossVectors(arm, f));
        pr.on = true; pr.d = d; pr.hit = Math.max(pr.hit, fn);
        // accumulate in base frame for joint loads
        _q1.copy(R).invert();
        pr.fAcc.add(_v1.copy(f).applyQuaternion(_q1));
      }
      // ---- external forces (cutting resistance, props, obstacles) given in base frame
      for (const ef of this.extForces) {
        rw.copy(ef.pb).applyQuaternion(R).add(p);
        f.copy(ef.f).applyQuaternion(R);
        F.add(f);
        arm.subVectors(rw, com);
        Tq.add(_v1.crossVectors(arm, f));
      }
    }
    // ---- integrate (forces at CoM, torque about CoM)
    arm.subVectors(com, p);
    const vc = vp.crossVectors(w, arm).add(v);
    vc.addScaledVector(F, h / M);
    // world inverse inertia
    _q1.copy(R).invert();
    const tb = _v1.copy(Tq).applyQuaternion(_q1);
    const scale = M / this.mass;
    tb.set(tb.x / (this.Ib.x * scale), tb.y / (this.Ib.y * scale), tb.z / (this.Ib.z * scale));
    tb.applyQuaternion(R);
    w.addScaledVector(tb, h);
    // mild angular damping (air/soil)
    w.multiplyScalar(1 - 0.4 * h);
    v.copy(vc).sub(_v2.crossVectors(w, arm));
    if (settle) { v.x = 0; v.z = 0; w.x *= 0.5; w.y = 0; w.z *= 0.5; }
    p.addScaledVector(v, h);
    // quaternion integration
    const wq = _q1.set(w.x * h * 0.5, w.y * h * 0.5, w.z * h * 0.5, 0).multiply(R);
    R.x += wq.x; R.y += wq.y; R.z += wq.z; R.w += wq.w;
    R.normalize();
    // keep inside the world
    const lim = t.half - 6;
    if (Math.abs(p.x) > lim) { p.x = Math.sign(p.x) * lim; v.x = 0; }
    if (Math.abs(p.z) > lim) { p.z = Math.sign(p.z) * lim; v.z = 0; }
    // never sink through the ground completely (safety)
    const gh = t.heightAt(p.x, p.z);
    if (p.y < gh - 1.5) { p.y = gh; v.y = 0; }
  }

  // Convert averaged probe forces + external forces + gravity into joint torques -> pressures/stall
  _jointLoads(dt) {
    const tau = this.tauExt;
    for (const k in tau) tau[k] = 0;
    const piv = this.piv;
    const addT = (joint, point, force) => {
      const pv = piv[joint];
      if (!pv) return;
      _v1.subVectors(point, pv.o);
      _v2.crossVectors(_v1, force);
      tau[joint] += _v2.dot(pv.a);
    };
    for (const pr of this.probes) {
      if (pr.fAcc.lengthSq() < 1) continue;
      for (const j of pr.chain) addT(j, pr.pb, pr.fAcc);
    }
    for (const ef of this.extForces) for (const j of ef.chain || CHAIN) addT(j, ef.pb, ef.f);
    // gravity of arm parts in base frame
    _q1.copy(this.R).invert();
    const g = _v3.set(0, -GRAV, 0).applyQuaternion(_q1);
    const m = this.rig.model, M = this.mass;
    const boomC = _v4.set(0, this.arm.kneeV * 0.9, -this.arm.Lb * 0.48).applyMatrix4(m.boom.group.matrixWorld);
    const stickC = _v5.set(0, 0, -this.arm.Ls * 0.42).applyMatrix4(m.stick.group.matrixWorld);
    const toolC = this.work.toolCOM(V());
    const tm = this.work.toolMass() + this.work.loadMass();
    const fB = g.clone().multiplyScalar(0.075 * M), fS = g.clone().multiplyScalar(0.04 * M), fT = g.clone().multiplyScalar(tm);
    for (const j of ['boom']) addT(j, boomC, fB);
    for (const j of ['boom', 'stick']) addT(j, stickC, fS);
    for (const j of ['boom', 'stick', 'bucket']) addT(j, toolC, fT);
    // max torques
    const s = this.spec;
    const digF = s.maxDigForce * 1000;
    const tmax = {
      boom: 1.7 * M * GRAV * this.arm.Lb * 0.5,
      stick: 0.8 * digF * (this.arm.Ls + s.bucketR),
      bucket: digF * s.bucketR,
      swing: 0.35 * M * GRAV * 1.2,
    };
    const cmdSign = { boom: Math.sign(this.qd.boom), stick: Math.sign(this.qd.stick), bucket: Math.sign(this.qd.bucket), swing: Math.sign(this.qd.swing) };
    for (const j of ['boom', 'stick', 'bucket', 'swing']) {
      const load = Math.abs(tau[j]) / tmax[j];
      const opposing = cmdSign[j] !== 0 && cmdSign[j] * tau[j] < 0;
      this.press[j] = damp(this.press[j], opposing ? load : load * 0.35, 12, dt);
      const target = opposing ? clamp((1 - load) / 0.3, 0, 1) : 1;
      this.stall[j] = damp(this.stall[j], target, 18, dt);
    }
  }

  _finishPose() {
    const r = this.root;
    r.position.copy(this.p);
    r.quaternion.copy(this.R);
    r.updateMatrixWorld(true);
    this.rig._hoses();
    if (this.rig.tool.hangs) this.rig._hang(this.rig.tool.hang, { hangSwing: this.work.hangSwing });
    _v1.set(0, 1, 0).applyQuaternion(this.R);
    this.tilt = Math.acos(clamp(_v1.y, -1, 1));
    this.stats.maxTilt = Math.max(this.stats.maxTilt, this.tilt);
  }

  setLevers(input) {
    this._lev = { leverL: input.leverL, leverR: input.leverR, pedalL: input.pedalL, pedalR: input.pedalR };
  }

  // eye position & house orientation in world
  eyeWorld(out) { return this.rig.model.house.group.localToWorld(out.copy(this.rig.model.eye)); }
  houseQuat(out) { return this.rig.model.house.group.getWorldQuaternion(out); }

  serialize() {
    return {
      machine: this.spec.id, livery: this.livery.id, loadout: this.rig.loadout,
      p: this.p.toArray(), R: this.R.toArray(), q: { ...this.q }, hours: this.engine.hours, fuel: this.engine.fuel, stats: this.stats,
      load: this.work.serialize(),
    };
  }
  restore(d) {
    this.p.fromArray(d.p); this.R.fromArray(d.R);
    Object.assign(this.q, d.q);
    this.engine.hours = d.hours || 0; this.engine.fuel = d.fuel ?? 1;
    if (d.stats) Object.assign(this.stats, d.stats);
    if (d.load) this.work.restore(d.load);
    this.v.set(0, 0, 0); this.w.set(0, 0, 0);
    this._poseLocal();
    this._finishPose();
  }

  dispose() {
    this.env.scene.remove(this.root);
    this.work.dispose();
    this.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  }
}
