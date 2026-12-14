// The wheeled and tracked machines that aren't excavators (vehicleSpecs.js, vehicleModel.js), with
// the same interface as Excavator so the game, camera, HUD, sound, lamps, lorries and physics take
// them as they are. A rigid body on tyre or track contacts (stick-slip springs like the excavator's
// tracks), steered by articulation, by its wheels or by skidding; a torque-limited drive on tyres
// or hydrostatic belts on tracks; and the implement: loader arms and bucket (cutting, carrying and
// pouring through ToolWork, like the excavator's bucket, so it fills the lorries), forks, the dozer
// blade and ripper, the grader's moldboard, a tipping body that catches what is poured into it,
// the roller's vibrating drum, and the cranes' hoist with a hook swinging on its rope.
import * as THREE from 'three';
import { disposeTree } from '../gfx/dispose.js';
import { buildVehicleModel } from './vehicleModel.js';
import { Sling, slingPoints, slingLegs, slingStretch } from './sling.js';
import { vehicleById } from './vehicleSpecs.js';
import { LIVERIES } from './specs.js';
import { clamp, damp } from '../core/util.js';
import { ToolWork, TRACK_SINK, Cutter, WEAR } from './toolwork.js';
import { Lamps } from './lamps.js';
import { CabRain } from './cabRain.js';
import { DENSITY } from '../world/truck.js';

const GRAV = 9.81;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const _n = V(), _t = V(), _l = V(), _f = V(), _r = V(), _vp = V(), _arm = V(), _tmp = V(), _tmp2 = V(), _hd = V();
const _F = V(), _T = V(), _com = V(), _fwd = V(), _vc = V(), _a = V(), _b = V(), _c = V();
const _ct = V(), _ct2 = V();
const _pw = V(), _pv = V(), _pj = V(), _pt = V(), _po = V(), _pk = V(), _pk2 = V();
const _sn = { x: 0, y: 1, z: 0, item: null };
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _m1 = new THREE.Matrix4();
const UP = V(0, 1, 0), DOWN = V(0, -1, 0);
const NOLEV = { leverL: { x: 0, y: 0 }, leverR: { x: 0, y: 0 }, pedalL: 0, pedalR: 0 };

// plan extents of the machine in its own frame (x across, z along, forward -z) and its height
function planExtents(spec) {
  let x = 0.5, z0 = 0, z1 = 0, y1 = 1.5;
  for (const w of spec.wheels || []) { x = Math.max(x, Math.abs(w.x) + w.W / 2); z0 = Math.min(z0, w.z - w.R); z1 = Math.max(z1, w.z + w.R); y1 = Math.max(y1, 2 * w.R); }
  if (spec.trk) { const T = spec.trk; x = Math.max(x, (T.gauge + T.shoe) / 2); z0 = Math.min(z0, -T.length / 2 - T.height * 0.3); z1 = Math.max(z1, T.length / 2 + T.height * 0.3); }
  if (spec.frame) { z0 = Math.min(z0, spec.frame.front); x = Math.max(x, spec.frame.w / 2); }
  if (spec.hood) { const H = spec.hood; z0 = Math.min(z0, H.z0); z1 = Math.max(z1, H.z1); x = Math.max(x, H.w / 2 + Math.abs(H.x || 0)); y1 = Math.max(y1, H.y1); }
  const c = spec.cab;
  if (c && spec.kind !== 'tower') { x = Math.max(x, Math.abs(c.x0), Math.abs(c.x1)); z0 = Math.min(z0, c.z0); z1 = Math.max(z1, c.z1); y1 = Math.max(y1, c.y1); }
  if (spec.kind === 'dump') { const I = spec.impl; z0 = Math.min(z0, I.z0); z1 = Math.max(z1, I.z1); x = Math.max(x, I.w / 2); y1 = Math.max(y1, I.floor + I.side); }
  return { x, z0, z1, y1 };
}

// what the game's other systems read from spec.track / house / boom on an excavator, made up for this machine
function synthSpec(base) {
  const spec = { ...base, isVehicle: true };
  const ext = planExtents(spec);
  spec.ext = ext;
  if (base.trk) spec.track = { length: base.trk.length, gauge: base.trk.gauge, shoe: base.trk.shoe, height: base.trk.height, rubber: !!base.trk.rubber };
  else if (base.wheels.length) {
    let zMin = Infinity, zMax = -Infinity, xMax = 0, W = 0, R = 0;
    for (const w of base.wheels) { zMin = Math.min(zMin, w.z - w.R * 0.5); zMax = Math.max(zMax, w.z + w.R * 0.5); xMax = Math.max(xMax, Math.abs(w.x) + w.W / 2); W = Math.max(W, w.W); R = Math.max(R, w.R); }
    spec.track = { length: zMax - zMin, gauge: Math.max(0.4, 2 * xMax - W), shoe: W, height: R * 1.1, rubber: true };
  } else spec.track = { length: 6, gauge: 5, shoe: 1, height: 0.5, rubber: true };
  const H = base.hood;
  const radius = Math.max(Math.abs(ext.z0), Math.abs(ext.z1), ext.x) * 0.92;
  // deck: how deep it may wade before the water reaches the engine bay
  spec.house = { deck: H ? Math.max(0.35, H.y0 * 0.9) : 2, hood: H ? H.y1 : 3, tail: radius };
  const reach = base.kind === 'loader' || (base.kind === 'tele' && base.tools.includes('lbucket')) ? radius + 6 * base.s : 0;
  spec.boom = { swing: null, len: reach };
  spec.stick = { len: 0 };
  spec.bucketR = 1;
  spec.blade = false;
  spec.speed = { track: [base.drive.vLow, base.drive.vHigh], swing: 0, cyl: 1 };
  const I = base.impl || {};
  spec.maxDigForce = Math.max(base.mass * (base.kind === 'dozer' ? 9 : 7.5), (I.forkCap || 0) * 0.016);
  return spec;
}

// the implement's travel ranges; sets the parked pose into q
function limitsFor(spec, q) {
  const I = spec.impl || {}, k = spec.kind;
  const L = {};
  if (k === 'loader') { L.lift = I.a; L.tilt = I.tilt; q.lift = I.a[0] + 0.12; q.tilt = 0.45; }
  else if (k === 'tele') { L.lift = I.a; L.tilt = I.tilt; L.ext = [0, I.ext]; q.lift = 0.02; q.ext = 0; q.tilt = 0.25; }
  else if (k === 'forklift') { L.lift = [0, I.lift]; L.tilt = I.tilt; L.shift = [-I.shift, I.shift]; q.lift = 0.12; q.tilt = 0.05; q.shift = 0; }
  else if (k === 'dozer') { L.blade = I.lift; L.btilt = [-I.tiltMax, I.tiltMax]; L.ripper = [0, 1]; q.blade = 0.35 * spec.s; q.btilt = 0; q.ripper = 0; }
  else if (k === 'grader') { L.blade = I.lift; L.brot = [-I.rot, I.rot]; L.bshift = [-I.shift, I.shift]; q.blade = 0.12; q.brot = 0.5; q.bshift = 0; }
  else if (k === 'dump') { L.tip = [0, I.tipMax]; q.tip = 0; }
  else if (k === 'crane') { L.luff = I.a; L.tele = [0, I.ext]; L.outX = [0, I.outX - 1.6]; L.jack = [0, 0.45 + I.jack + 0.2]; q.slew = 0; q.luff = 0; q.tele = 0; q.outX = 0; q.jack = 0; }
  else if (k === 'tower') { L.trolley = I.tr; q.slew = 0; q.trolley = 14; }
  L.art = spec.artic ? [-spec.artic.max, spec.artic.max] : [0, 0];
  return L;
}

export function vehicleQ(spec) {
  const q = {
    swing: 0, boom: 0, stick: 0, bucket: 0, offset: 0, blade: 0, tilt: 0, rotate: 0, thumb: 0, grip: 0, hammer: 0, augerAngle: 0, vibe: 0,
    lift: 0, ext: 0, shift: 0, btilt: 0, ripper: 0, brot: 0, bshift: 0, tip: 0, slew: 0, luff: 0, tele: 0, outX: 0, jack: 0, trolley: 0, rope: 0, art: 0, steer: 0,
  };
  const lim = limitsFor(spec, q);
  return { q, lim };
}

export class Vehicle {
  constructor(env, opts) {
    this.env = env;
    this.isVehicle = true;
    const spec = (this.spec = synthSpec(vehicleById(opts.machine)));
    this.livery = LIVERIES.find((l) => l.id === opts.livery) || LIVERIES[0];
    this.kind = spec.kind;
    this.static = spec.drive.type === 'none';
    // where the engine fan and intake are (water that reaches it stops the engine)
    const Hd = spec.hood;
    this.fanLocal = Hd ? V(0, Hd.y0 + (Hd.y1 - Hd.y0) * 0.45, (Hd.z0 + Hd.z1) / 2) : V(0, 2.5, 0);
    this.belts = spec.drive.steer === 'skid'; // tracks and skid steers drive each side like a belt
    this.mass = spec.mass * 1000;
    this.totalMass = this.mass;
    this.p = V(); this.R = new THREE.Quaternion(); this.v = V(); this.w = V();
    this.com = V(0, spec.com[0], spec.com[1]);
    this.com0 = this.com.clone();
    this.belt = [0, 0];
    this.trackOff = [0, 0];
    this.speedHigh = false;
    this.q = {
      // the excavator's (other systems read these)
      swing: 0, boom: 0, stick: 0, bucket: 0, offset: 0, blade: 0, tilt: 0, rotate: 0, thumb: 0, grip: 0, hammer: 0, augerAngle: 0, vibe: 0,
      // this machine's
      lift: 0, ext: 0, shift: 0, btilt: 0, ripper: 0, brot: 0, bshift: 0, tip: 0, slew: 0, luff: 0, tele: 0, outX: 0, jack: 0, trolley: 0, rope: 0, art: 0, steer: 0,
    };
    this.qd = { swing: 0, boom: 0, stick: 0, bucket: 0, offset: 0, blade: 0, tilt: 0, rotate: 0, thumb: 0, grip: 0 };
    this.engine = { rpm: 800, target: 800, idleTimer: 0, load: 0, running: true, crank: 0, autoIdle: true, hours: 0, fuel: 1, sag: 0, smoke: 0, burn: 0 };
    this.rpmIdle = 800;
    this.rpmWork = spec.klass === 'mini' || spec.klass === 'compact' ? 2300 : spec.klass === 'mass' ? 1800 : 2000;
    this.engine.rpm = this.rpmIdle;
    this.press = { boom: 0, stick: 0, bucket: 0, swing: 0 };
    this.extForces = [];
    this._Rinv = new THREE.Quaternion();
    this._iScale = 1;
    this._pcList = [];
    this.lights = false; this.beacon = true; this.horn = false;
    this.travelAlarm = 0;
    this.stats = { dist: 0, maxTilt: 0, dug: 0 };
    this.tilt = 0;
    this.lifted = 0;
    this.loadMoment = 0;
    this.overload = false;
    this.flow = 0;
    this.speed = 0;
    this.vF = 0; // signed speed along the machine
    this.hydroTemp = 40;
    this.vTarget = 0;
    this.vibeOn = false;
    this.craneMode = false;
    this.hookHold = null;
    this.fillT = 0; // the site loader filling the body
    this.msg = '';
    this.toasts = []; // short messages for the HUD
    this._marks = { t: 0, i0: 1e9, j0: 1e9, i1: -1, j1: -1 };
    const L = Math.max(2, spec.ext.z1 - spec.ext.z0), Wd = spec.ext.x * 2, H = spec.ext.y1, M = this.mass;
    this.Ib = V((M / 12) * (H * H + L * L) * 1.3, (M / 12) * (L * L + Wd * Wd) * 1.5, (M / 12) * (Wd * Wd + H * H) * 1.2);
    let lo = { tool: spec.tools[0], size: 1, tilt: false, thumb: false, ...(opts.loadout || {}) };
    if (!spec.tools.includes(lo.tool)) lo = { ...lo, tool: spec.tools[0] };
    this._assemble(lo);
    this.place(opts.x || 0, opts.z || 0, opts.yaw || 0);
  }

  get loadout() { return this.rig.loadout; }
  get tool() { return this.rig.tool; }
  get yaw() {
    _tmp.set(0, 0, -1).applyQuaternion(this.R);
    return Math.atan2(-_tmp.x, -_tmp.z);
  }

  // ------------------------------------------------------------------ model, rig, contacts
  _assemble(lo) {
    const spec = this.spec, env = this.env, I = spec.impl || {};
    if (this.root) this._teardown();
    const m = (this.model = buildVehicleModel(spec, this.livery, lo));
    this.root = m.root;
    env.scene.add(this.root);
    const impl = (this.impl = m.impl);
    // the engine bay is on whichever half carries the hood
    let engineG = m.root;
    if (spec.artic && spec.hood) engineG = (spec.hood.z0 + spec.hood.z1) / 2 < spec.artic.z ? m.front : m.rear;
    const cabG = m.cab.group.parent || m.root;
    const tg = impl.toolIn || impl.toolG;
    const tool = { group: tg, kind: impl.kind, type: lo.tool, width: I.bw || 1, R: I.bdepth || 1, variant: null, meta: {}, mass: 0, hangs: false };
    const ti = impl.toolInfo || {};
    if (impl.kind === 'bucket' && ti.path) {
      const inner = ti.inner || ti.path;
      tool.meta = {
        path: ti.path, shellT: ti.t, cutPts: ti.cut.map((p) => p.clone()), tip: ti.path[0], lip: ti.path[3],
        capacity: I.cap, innerW: I.bw - ti.t * 2.8, interior: inner.map((p) => [p[0], p[1]]), mouth: [inner[0], inner[inner.length - 1]],
      };
      tool.mass = I.cap * 380 + 120;
      if (impl.mound) impl.mound.visible = false;
    } else if (impl.kind === 'forks') {
      tool.meta = { tines: [] };
      tool.mass = (I.forkCap || 1000) * 0.08;
    }
    let blade = null;
    if (impl.kind === 'blade' || impl.kind === 'moldboard') {
      blade = { pivot: impl.toolIn, width: I.bw, yPivot: TRACK_SINK, reach: -0.05 * spec.s, height: I.bh };
      tool.width = I.bw;
    }
    this.rig = {
      model: {
        root: m.root, cab: m.cab, house: { group: engineG, exhaust: spec.exhaust || null }, boom: m.boomLight, toolPivot: impl.pivot,
        houseG: cabG, eye: m.cab.eye, track: m.track, blade, under: m.root,
      },
      tool, loadout: { ...lo }, tilt: null, thumb: null, coupler: null, livery: this.livery, arm: { lk: 1 },
      toolTipWorld: (out) => impl.tip(out),
      attachmentParts: () => [],
    };
    const reach = Math.max(spec.house.tail, (I.len || 0) + (I.ext || 0) + (I.base || 0) + (I.jib || 0) + (I.trolley || 0)) + 2 * spec.s;
    this.arm = { Lb: reach, Ls: 0, lk: 1 };
    this.maxSteer = spec.drive.maxSteer || 0.6;
    // crane: the hook hangs in the world, not on the machine
    if (impl.hook) {
      env.scene.add(impl.hook.group);
      impl.lines = impl.ropeLinesFn(env.scene, impl.ropeN, null);
      impl.sling = new Sling(env.scene, 1);
      this.hook = null; // set up in place()
    }
    this._limits();
    this._buildContacts();
    if (!this.work) this.work = new ToolWork(this, env);
    else { this.work.dropLoad(); this.work.onToolChanged(); }
    // the dozer's ripper: a loosening cutter dragged behind
    if (impl.kind === 'blade' && impl.rip && impl.ripTips) {
      this._rip = new Cutter(impl.rip, impl.ripTips.map((p) => p.clone()), V(0, -0.35, -1), { mode: 'loosen', chain: ['blade'], width: 0.14 * spec.s + 0.05, hardMul: 0.4 });
      this.work.cutters.push(this._rip);
    } else this._rip = null;
    this._buildProbes();
    this.lamps = new Lamps(this);
    this.cabRain = new CabRain(this);
    // a tipping body catches what is poured over it (particles and the soil stream)
    const rec = env.particles && env.particles.receivers;
    if (rec) {
      const i = rec.indexOf(this);
      if (impl.kind === 'body' && i < 0) rec.push(this);
      else if (impl.kind !== 'body' && i >= 0) rec.splice(i, 1);
    }
    if (impl.kind === 'body') { this._bodyInv = new THREE.Matrix4(); impl.heap.mesh.frustumCulled = false; }
  }

  _teardown() {
    const env = this.env;
    env.scene.remove(this.root);
    disposeTree(this.root, true);
    if (this.impl && this.impl.hook) {
      env.scene.remove(this.impl.hook.group);
      disposeTree(this.impl.hook.group, true);
      for (const l of this.impl.lines || []) env.scene.remove(l);
      if (this.impl.sling) this.impl.sling.dispose();
    }
    if (this.env.physics && this.hookHold) this.env.physics.release(this.hookHold);
    this.hookHold = null;
  }

  _limits() { this.lim = limitsFor(this.spec, this.q); }

  // tyre or track contacts (base frame); the crane's outrigger pads join them when they come down
  _buildContacts() {
    const spec = this.spec, m = this.model;
    const C = (this.contacts = []);
    const mk = (o) => C.push({ side: 0, pb: V(), hub: V(), hx: 0, hz: -1, R: 0, W: 0.5, drive: false, mode: 'track', dt: 0, dl: 0, fn: 0, on: false, wx: 0, wz: 0, lastK: -1, vT: 0, ...o });
    if (spec.trk) {
      const fp = m.track.footprint, nC = 7, T = spec.trk;
      for (const side of [0, 1]) for (let i = 0; i < nC; i++) {
        const z = fp.zI + (fp.zS - fp.zI) * (i / (nC - 1));
        mk({ side, pb: V((side ? 1 : -1) * T.gauge / 2, 0, z), W: T.shoe, drive: true, mode: 'track' });
      }
    } else {
      for (const wh of m.wheels) {
        const w = wh.w;
        // a drum is two contacts across its width, so the machine sits square on it
        const xs = w.drum ? [-w.W * 0.32, w.W * 0.32] : [w.x];
        for (const x of xs) mk({ side: x < 0 ? 0 : 1, wheel: wh, xOff: w.drum ? x : 0, R: w.R, W: w.drum ? w.W / 2 : w.W, drive: !!w.drive, drum: !!w.drum, mode: this.belts ? 'belt' : 'tyre', pb: V(x, 0, w.z), hub: V(x, w.R, w.z) });
      }
    }
    this.nWheel = C.length;
    if (this.kind === 'crane') for (const o of this.impl.outs) mk({ side: o.sx < 0 ? 0 : 1, pad: o, W: 0.6, mode: 'pad' });
    const W = this.mass * GRAV, n = Math.max(1, this.nWheel);
    const tyre = !spec.trk && !this.belts ? 0.3 : spec.trk ? 1 : 0.55;
    this.kn1 = 3.87 * W * (14 / n) * tyre;
    this.kn2 = 59.6 * W * (14 / n) * tyre;
    this.kn3 = 7000 * W * (14 / n);
    this.dHard = spec.trk ? 0.03 : 0.07 + 0.02 * spec.s;
    this.cn = 2 * (spec.trk ? 0.75 : 0.55) * Math.sqrt(this.kn1 * 2.2 * (this.mass / n));
    this.ks = (0.7 * W / n) / (spec.trk ? 0.008 : 0.02);
    this.cs = 2 * 0.6 * Math.sqrt(this.ks * (this.mass / n));
    this.mu = { long: 0.75, lat: spec.trk ? 0.62 : 0.68 };
    this.nDrive = C.filter((c) => c.drive && !c.pad).length || 1;
  }

  // ------------------------------------------------------------------ probes (body, implement)
  _buildProbes() {
    const spec = this.spec, m = this.model, impl = this.impl, s = spec.s, E = spec.ext;
    const P = (this.probes = []);
    const add = (obj, p, r, kind, extra) => P.push({ obj, p: p.clone(), r, chain: [], kind, pb: V(), pbPrev: V(), vRel: V(), init: false, fAcc: V(), d: 0, on: false, hit: 0, wall: false, nW: V(), ...extra });
    if (this.static) return;
    // the body: a ring round the plan for walls, cabins and trees, a belly and bumpers that meet the ground
    const half = (z) => (spec.artic ? (spec.artic.part === 'front' ? (z < spec.artic.z ? m.front : m.rear) : z > spec.artic.z ? m.rear : m.front) : m.root);
    const fr = spec.frame || { y0: 0.4, y1: 1 };
    const yLo = Math.max(0.35 * s, fr.y0 + 0.15), yHi = Math.max(yLo + 0.4, (spec.hood ? spec.hood.y1 : E.y1) - 0.25 * s);
    const r = Math.min(0.32 * s + 0.08, E.x * 0.45);
    const zA = E.z0 + r * 0.8, zB = E.z1 - r * 0.8, nz = Math.max(2, Math.ceil((zB - zA) / (1.1 * s + 0.4)));
    for (let i = 0; i <= nz; i++) {
      const z = zA + ((zB - zA) * i) / nz;
      for (const sx of [-1, 1]) for (const y of [yLo, yHi]) add(half(z), V(sx * (E.x - r * 0.8), y, z), r, 'under');
    }
    for (const z of [zA, zB]) for (const y of [yLo, yHi]) add(half(z), V(0, y, z), r, 'under');
    // bumpers and belly drag on the ground
    for (const z of [E.z0 + 0.15 * s, E.z1 - 0.15 * s]) for (const sx of [-0.6, 0, 0.6]) add(half(z), V(sx * E.x, Math.max(0.12, fr.y0 * 0.85), z), 0.12 * s + 0.04, 'house');
    for (const f of [0.3, 0.5, 0.7]) { const z = E.z0 + (E.z1 - E.z0) * f; add(half(z), V(0, Math.max(0.1, fr.y0 * 0.8), z), 0.1 * s + 0.03, 'house'); }
    // the implement
    const ti = impl.toolInfo || {}, tg = this.rig.tool.group;
    if (impl.kind === 'bucket') {
      for (const p of this.rig.tool.meta.cutPts) add(tg, p, 0.02, 'edge');
      for (const p of ti.heel) add(tg, V(p.x, p.y + 0.05 * s, p.z), 0.05 * s, 'tool');
      const I = spec.impl;
      for (const sx of [-0.48, 0.48]) add(tg, V(sx * I.bw, -I.drop + I.bh * 0.75, -I.bdepth * 0.25), 0.08 * s, 'houseHi');
    } else if (impl.kind === 'forks') {
      for (const p of ti.heel) add(tg, V(p.x, p.y + 0.035, p.z), 0.035, 'tool');
    } else if (impl.kind === 'blade' || impl.kind === 'moldboard') {
      const B = this.rig.model.blade;
      for (const f of [-0.48, 0, 0.48]) add(B.pivot, V(f * B.width, -B.yPivot + TRACK_SINK + 0.04 * s, -(B.reach + 0.05 * s)), 0.04 * s, 'blade');
      for (const f of [-0.48, 0.48]) add(B.pivot, V(f * B.width, B.height * 0.75, 0.15 * s), 0.12 * s, 'houseHi');
      if (impl.ripTips) for (const p of impl.ripTips) add(impl.rip, p, 0.03 * s, 'edge');
    } else if (impl.kind === 'body') {
      const I = spec.impl;
      for (const z of [I.z0 + 0.3, I.z1 - 0.3]) for (const sx of [-0.45, 0.45]) add(impl.toolIn, V(sx * I.w, I.floor + I.side * 0.6, z), 0.2 * s, 'houseHi');
    }
  }

  // ------------------------------------------------------------------ placement
  place(x, z, yaw = 0) {
    const t = this.env.terrain;
    this.R.setFromAxisAngle(UP, yaw);
    this.v.set(0, 0, 0); this.w.set(0, 0, 0);
    this._poseLocal();
    if (this.static) {
      // a tower crane stands on its footing: level, at the highest ground under it
      let h = -1e9;
      for (const dx of [-3, 0, 3]) for (const dz of [-3, 0, 3]) h = Math.max(h, t.heightAt(x + dx, z + dz));
      this.p.set(x, h + 0.15, z);
      this._finishPose();
      this._resetHook();
      return;
    }
    let hmax = -1e9;
    for (const c of this.contacts) {
      if (c.pad) continue;
      _tmp.copy(c.pb).applyQuaternion(this.R);
      hmax = Math.max(hmax, t.heightAt(x + _tmp.x, z + _tmp.z));
    }
    this.p.set(x, hmax + 0.05, z);
    for (const c of this.contacts) { c.dt = c.dl = 0; c.on = false; c.fn = 0; }
    for (let i = 0; i < 60; i++) this._stepBase(1 / 240, true);
    this.v.set(0, 0, 0); this.w.set(0, 0, 0);
    for (const p of this.probes) p.init = false;
    this.work.resetMotion();
    this._finishPose();
    this._resetHook();
  }

  tuck() {
    const q = this.q;
    for (const k in this.qd) this.qd[k] = 0;
    this._limits();
    q.art = 0; q.steer = 0;
    this.v.set(0, 0, 0); this.w.set(0, 0, 0);
    for (const c of this.contacts) { c.dt = c.dl = 0; c.on = false; c.fn = 0; }
    this.belt[0] = this.belt[1] = 0;
    this._poseLocal();
  }

  planBounds() {
    const E = this.spec.ext, s = this.spec.s;
    const b = { x0: -E.x, x1: E.x, z0: E.z0, z1: E.z1, y1: E.y1, tz0: Infinity, tz1: -Infinity };
    for (const c of this.contacts) { if (c.pad) continue; b.tz0 = Math.min(b.tz0, c.pb.z); b.tz1 = Math.max(b.tz1, c.pb.z); }
    if (!isFinite(b.tz0)) { b.tz0 = -1; b.tz1 = 1; }
    for (const p of this.probes) {
      b.x0 = Math.min(b.x0, p.pb.x - p.r); b.x1 = Math.max(b.x1, p.pb.x + p.r);
      b.z0 = Math.min(b.z0, p.pb.z - p.r); b.z1 = Math.max(b.z1, p.pb.z + p.r);
      b.y1 = Math.max(b.y1, p.pb.y + p.r);
    }
    b.z0 -= 0.1 * s; b.z1 += 0.1 * s;
    return b;
  }

  // ------------------------------------------------------------------ pose in the base frame
  _poseLocal() {
    const m = this.model, q = this.q, impl = this.impl;
    if (m.hinge) m.hinge.rotation.y = q.art;
    for (const wh of m.wheels) if (wh.w.steer) wh.node.rotation.y = -q.steer * this.maxSteer * wh.w.steer;
    impl.pose(q);
    const r = this.root;
    r.position.set(0, 0, 0);
    r.quaternion.identity();
    r.updateMatrixWorld(true);
    for (const pr of this.probes) pr.pb.copy(pr.p).applyMatrix4(pr.obj.matrixWorld);
    for (const c of this.contacts) {
      if (c.wheel) {
        const n = c.wheel.node;
        c.hub.set(c.xOff, 0, 0).applyMatrix4(n.matrixWorld);
        c.pb.set(c.hub.x, c.hub.y - c.R, c.hub.z);
        _hd.set(0, 0, -1).transformDirection(n.matrixWorld);
        c.hx = _hd.x; c.hz = _hd.z;
      } else if (c.pad) {
        const o = c.pad;
        // pad bottom: the beam's end, the jack pushed down
        c.pb.set(o.sx * (1.6 + q.outX * 0.95), 0.45 - q.jack, o.z);
      }
    }
  }

  _finishPose() {
    const r = this.root;
    r.position.copy(this.p);
    r.quaternion.copy(this.R);
    r.updateMatrixWorld(true);
    _tmp.set(0, 1, 0).applyQuaternion(this.R);
    this.tilt = Math.acos(clamp(_tmp.y, -1, 1));
    this.stats.maxTilt = Math.max(this.stats.maxTilt, this.tilt);
    if (this._bodyInv) this._bodyInv.copy(this.impl.toolIn.matrixWorld).invert();
  }

  eyeWorld(out) {
    const cab = this.craneMode && this.model.cab2 ? this.model.cab2 : this.model.cab;
    return cab.group.localToWorld(out.copy(cab.eye));
  }
  houseQuat(out) {
    const cab = this.craneMode && this.model.cab2 ? this.model.cab2 : this.model.cab;
    return cab.group.getWorldQuaternion(out);
  }

  // where the cab camera looks: down the road when driving a hauler, roller or crane carrier, at the hook
  // when lifting; null = the excavator's rule (between the tool and its pivot)
  camTarget(out) {
    const k = this.kind;
    if (k === 'tower' || this.craneMode) return this.rig.toolTipWorld(out);
    if (k === 'dump' || k === 'roller' || k === 'crane') {
      const e = this.eyeWorld(_ct);
      _ct2.set(0, 0, -1).applyQuaternion(this.R);
      _ct2.y = 0;
      _ct2.normalize();
      out.copy(e).addScaledVector(_ct2, 10 + 6 * this.spec.s);
      out.y = this.env.terrain.heightAt(out.x, out.z) + 0.4 * this.spec.s;
      return out;
    }
    return null;
  }

  setLevers(input) {
    this._lev = { leverL: { ...input.leverL }, leverR: { ...input.leverR }, pedalL: input.pedalL, pedalR: input.pedalR };
  }

  setLoadout(lo) {
    const keep = { p: this.p.clone(), R: this.R.clone() };
    this.work.dropLoad();
    const nl = { ...this.rig.loadout, ...lo };
    if (!this.spec.tools.includes(nl.tool)) nl.tool = this.spec.tools[0];
    this._assemble(nl);
    this.p.copy(keep.p); this.R.copy(keep.R);
    this._poseLocal();
    for (const p of this.probes) p.init = false;
    this.work.resetMotion();
    this._finishPose();
    this._resetHook();
    if (this.env.physics && this.env.physics.ex === this) this.env.physics.setMachine(this);
  }

  // ------------------------------------------------------------------ controls
  // Left stick drives and steers (the pedals too: right forward, left reverse; on tracks each
  // pedal drives its own side), the right stick works the implement.
  _commands(c, lev) {
    const k = this.kind, L = lev.leverL, Rr = lev.leverR;
    const cmd = this._cmd || (this._cmd = {});
    const pl = lev.pedalL, pr = lev.pedalR;
    cmd.drive = 0; cmd.steer = 0; cmd.left = 0; cmd.right = 0;
    cmd.a = 0; cmd.b = 0; cmd.c = 0; cmd.d = 0; cmd.e = 0;
    if (this.craneMode || this.static) {
      cmd.a = L.x; cmd.b = L.y; cmd.c = Rr.y; cmd.d = Rr.x;
    } else if (this.belts) {
      cmd.left = clamp(L.y + L.x * 0.8 + pl, -1, 1);
      cmd.right = clamp(L.y - L.x * 0.8 + pr, -1, 1);
      cmd.drive = (cmd.left + cmd.right) / 2;
    } else {
      // RT is the accelerator, LT drives backwards; a tap on LB / RB picks the low or high range
      cmd.drive = clamp(L.y + Math.max(0, pr) - Math.max(0, pl), -1, 1);
      cmd.steer = clamp(L.x, -1, 1);
      const lb = pl < -0.5, rb = pr < -0.5;
      if (lb && !this._lbP && this.speedHigh) { this.speedHigh = false; this.toasts.push('Travel speed: low 🐢'); }
      if (rb && !this._rbP && !this.speedHigh) { this.speedHigh = true; this.toasts.push('Travel speed: high 🐇'); }
      this._lbP = lb; this._rbP = rb;
    }
    if (!this.craneMode && !this.static) {
      cmd.a = -Rr.y; // lift / blade / body
      cmd.b = -Rr.x; // tilt (left curls back)
    }
    cmd.c2 = c.blade; cmd.side = c.side; cmd.rot = c.rotate;
    cmd.aux1 = c.aux1; cmd.aux2 = c.aux2;
    return cmd;
  }

  // ------------------------------------------------------------------ main update
  update(dt, c) {
    const spec = this.spec, q = this.q, eng = this.engine, I = spec.impl || {};
    const lev = this._lev || NOLEV;
    const cmd = this._commands(c, lev);
    // ---- engine
    const anyInput = Math.abs(cmd.drive) + Math.abs(cmd.steer) + Math.abs(cmd.left) + Math.abs(cmd.right) + Math.abs(cmd.a) + Math.abs(cmd.b) + Math.abs(cmd.c) + Math.abs(cmd.d)
      + Math.abs(cmd.c2) + Math.abs(cmd.side) + Math.abs(cmd.rot) + cmd.aux1 + cmd.aux2 > 0.04;
    if (anyInput) eng.idleTimer = 0; else eng.idleTimer += dt;
    if (eng.crank > 0) eng.crank = Math.max(0, eng.crank - dt);
    eng.target = !eng.running ? 0 : eng.crank > 0 ? 190 : eng.autoIdle && eng.idleTimer > 4 ? this.rpmIdle : this.rpmIdle + (this.rpmWork - this.rpmIdle) * (0.55 + 0.45 * Math.min(1, Math.abs(cmd.drive) + Math.abs(cmd.a) + Math.abs(cmd.b) + Math.abs(cmd.c) + Math.abs(cmd.d) + Math.abs(cmd.c2) * 0.7 + Math.abs(cmd.side) * 0.5));
    const tgt = Math.max(0, eng.target - eng.load * 120 - eng.sag);
    eng.rpm += clamp(tgt - eng.rpm, (eng.running ? -900 : -2400) * dt, 1400 * dt);
    const rpmF = clamp((eng.rpm - 500) / (this.rpmWork - 500), 0, 1.05);
    this.rpmF = rpmF;
    const fl = Math.min(1, rpmF * 1.15);
    // ---- implement and steering
    const prev = { ...q };
    this._implement(dt, cmd, fl);
    this._steering(dt, cmd, fl);
    // ---- drive targets
    const vMax = (this.speedHigh ? spec.drive.vHigh : spec.drive.vLow) * Math.min(1, rpmF * 1.1);
    if (this.belts) {
      for (const side of [0, 1]) {
        const target = (side ? cmd.right : cmd.left) * vMax * (this.craneMode ? 0 : 1);
        const b = this.belt[side];
        const a = (Math.abs(target) > Math.abs(b) && Math.sign(target) === Math.sign(b || target) ? 1.1 : 2.6) * dt;
        this.belt[side] += clamp(target - b, -a, a);
      }
    } else {
      const want = this.craneMode || this.static || (this.kind === 'crane' && q.jack > 0.05) ? 0 : cmd.drive * vMax * (cmd.drive < 0 ? (spec.drive.rev || 0.8) : 1);
      const a = (Math.abs(want) > Math.abs(this.vTarget) && Math.sign(want) === Math.sign(this.vTarget || want) ? 1.6 + 2 / (1 + spec.s) : 4) * dt;
      this.vTarget += clamp(want - this.vTarget, -a, a);
      this.belt[0] = this.belt[1] = this.vF;
    }
    this.travelAlarm = this.vF < -0.05 || (this.belts && this.belt[0] + this.belt[1] < -0.1) ? 1 : 0;
    // ---- pose in the base frame
    this._poseLocal();
    if (this._selfHit()) {
      // the bucket or forks can't come back through the cab
      Object.assign(q, prev);
      this._poseLocal();
      this.work.bump(0.5);
    }
    for (const p of this.probes) {
      if (p.init) p.vRel.subVectors(p.pb, p.pbPrev).multiplyScalar(1 / Math.max(dt, 1e-4));
      else { p.vRel.set(0, 0, 0); p.init = true; }
      if (p.vRel.lengthSq() > 400) p.vRel.setLength(20);
      p.pbPrev.copy(p.pb);
    }
    if (this.static) {
      this._finishPose();
      this.work.postStep(dt);
      this._hookStep(dt, cmd);
      this._after(dt);
      return;
    }
    // ---- forces from the implement, loose objects and the load
    this.extForces.length = 0;
    this.work.preStep(dt);
    if (this.env.physics) this.env.physics.applyMachineForces(this);
    this._hookForce();
    this._updateCOM();
    // ---- base physics substeps
    const nsub = dt > 0.02 ? 12 : 8, h = dt / nsub;
    for (const p of this.probes) { p.fAcc.set(0, 0, 0); p.hit = 0; p.wall = false; }
    for (let i = 0; i < nsub; i++) this._stepBase(h, false);
    for (const p of this.probes) p.fAcc.multiplyScalar(1 / nsub);
    this._finishPose();
    this.work.postStep(dt);
    this._hookStep(dt, cmd);
    this._after(dt);
  }

  // things done once the machine is where it is this frame
  _after(dt) {
    const spec = this.spec, eng = this.engine, q = this.q, impl = this.impl;
    if (impl.kind === 'body') this._bodyStep(dt);
    if (impl.kind === 'drum') this._drumStep(dt);
    this._wheelsAnim(dt);
    if (this.model.track) {
      for (const side of [0, 1]) this.trackOff[side] += this.belt[side] * dt;
      this.model.track.update(this.trackOff[0], this.trackOff[1]);
    }
    this._trackMarks(dt);
    _fwd.set(0, 0, -1).applyQuaternion(this.R);
    this.vF = this.v.dot(_fwd);
    this.speed = Math.hypot(this.v.x, this.v.z);
    this.stats.dist += this.speed * dt;
    // hydraulic pressures for the gauges and the sound: what the implement is pushing against
    let fT = 0, fE = 0;
    for (const p of this.probes) if (p.on && (p.kind === 'tool' || p.kind === 'edge' || p.kind === 'blade')) { const f = p.fAcc.length(); if (p.kind === 'edge') fE += f; else fT += f; }
    for (const cu of this.work.cutters) fE += cu.force.length();
    const Fd = spec.maxDigForce * 1000;
    this.press.boom = damp(this.press.boom, clamp((fT + fE * 0.5) / Fd + (this._liftLoad || 0), 0, 1.4), 10, dt);
    this.press.bucket = damp(this.press.bucket, clamp(fE / Fd, 0, 1.4), 10, dt);
    this.press.stick = damp(this.press.stick, clamp(this._tractionUse || 0, 0, 1.2), 6, dt);
    this.press.swing = damp(this.press.swing, Math.abs(this.qd.swing) * 0.5, 6, dt);
    const load0 = eng.load;
    eng.load = clamp(this.flow * 0.45 + Math.max(this.press.boom, this.press.bucket) * 0.35 + (this._tractionUse || 0) * 0.55, 0, 1.2);
    const jump = eng.running && eng.crank <= 0 ? Math.max(0, eng.load - load0) : 0;
    eng.sag = clamp(eng.sag + jump * 420 - 380 * dt, 0, 230);
    eng.smoke = clamp(eng.smoke + jump * 2.2 + (Math.max(0, eng.target - eng.rpm) * 0.002 - 1.3) * dt, 0, 1);
    eng.hours += dt / 3600;
    eng.burn = (0.000004 + eng.load * 0.000008) * (eng.rpm / 2000);
    this.hydroTemp = damp(this.hydroTemp, 45 + eng.load * 30, 0.01, dt);
    // load moment: crane LMI, forks and buckets against the rated load
    this.loadMoment = damp(this.loadMoment, this._loadRatio(), 6, dt);
    this.overload = eng.running && this.loadMoment > 1 && this.tilt < 0.6;
    this.q.swing = this.kind === 'crane' || this.kind === 'tower' ? q.slew : 0;
  }

  // ------------------------------------------------------------------ implement
  _implement(dt, cmd, fl) {
    const spec = this.spec, I = spec.impl || {}, q = this.q, L = this.lim, k = this.kind, qd = this.qd;
    const lagK = 1 - Math.exp(-dt / (0.09 + 0.05 * spec.s));
    // rate toward a target with a hydraulic lag; full range in T seconds
    const run = (name, c, T, Tdown = T) => {
      const rng = L[name];
      if (!rng) return 0;
      const span = rng[1] - rng[0];
      const want = (c > 0 ? c * span / T : c * span / Tdown) * fl;
      const key = '_r_' + name;
      const r0 = this[key] || 0;
      let r = r0 + (want - r0) * lagK;
      // cushion into the stops
      const room = r > 0 ? rng[1] - q[name] : q[name] - rng[0];
      if (room < span * 0.05) r *= clamp(0.25 + room / (span * 0.05) * 0.75, 0, 1);
      this[key] = r;
      q[name] = clamp(q[name] + r * dt, rng[0], rng[1]);
      return Math.abs(r) / (span / T);
    };
    let use = 0;
    const lmiStop = this.loadMoment > 1.0;
    if (k === 'loader' || k === 'tele') {
      // lift: up slowly (the full arm), down faster on its own weight
      const up = cmd.a > 0 && this._liftLoad > 1.15 ? 0 : cmd.a;
      use += run('lift', up, I.liftT, I.liftT * 0.62);
      use += run('tilt', cmd.b, I.tiltT * 1.25, I.tiltT * 0.85);
      if (k === 'tele') use += run('ext', lmiStop && cmd.c2 > 0 ? 0 : cmd.c2, I.extT * 0.5, I.extT * 0.4);
      qd.boom = this._r_lift || 0; qd.bucket = this._r_tilt || 0;
      if (this.rig.tool.kind === 'bucket') this.work.updateAux(dt, { aux1: cmd.aux1, aux2: cmd.aux2 }, fl);
    } else if (k === 'forklift') {
      const up = cmd.a > 0 && this._liftLoad > 1.15 ? 0 : cmd.a;
      use += run('lift', up, I.liftT, I.liftT * 0.75);
      use += run('tilt', cmd.b, I.tiltT, I.tiltT);
      use += run('shift', cmd.side, 1.4, 1.4);
      qd.boom = this._r_lift || 0;
    } else if (k === 'dozer') {
      use += run('blade', cmd.a, 2.6 * Math.sqrt(spec.s), 1.9 * Math.sqrt(spec.s));
      use += run('btilt', -cmd.b, 1.6, 1.6);
      use += run('ripper', cmd.c2 < 0 ? 1 : cmd.c2 > 0 ? -1 : 0, 2.2, 2.2);
      qd.blade = this._r_blade || 0;
    } else if (k === 'grader') {
      use += run('blade', cmd.a, 3.2, 3.2);
      use += run('bshift', -cmd.b, 3, 3);
      use += run('brot', cmd.rot, 4.5, 4.5);
      qd.blade = this._r_blade || 0;
    } else if (k === 'dump') {
      use += run('tip', cmd.a, I.tipT, I.tipT * 0.7);
      qd.boom = this._r_tip || 0;
      // A, parked: the site's loader fills the body (B stops it)
      if (cmd.aux1 > 0.5 && !this._aLatch && this.speed < 0.4 && q.tip < 0.05) {
        if (this.impl.heap.volume < I.cap * 0.95) { this.fillT = 7 + I.cap * 0.05; this.msg = 'The site loader is filling the body…'; }
      }
      if (cmd.aux2 > 0.5) this.fillT = 0;
    } else if (k === 'drum') {
      // (roller: kind 'roller'; see below)
    } else if (k === 'roller') {
      if (cmd.aux1 > 0.5 && !this._aLatch) this.vibeOn = !this.vibeOn;
      if (cmd.aux2 > 0.5) this.vibeOn = false;
    } else if (k === 'crane') {
      // D-pad down sets the outriggers (beams out, then the jacks down), up stows them
      const out = cmd.c2 < -0.3, stow = cmd.c2 > 0.3;
      if (out && this.speed < 0.3) {
        if (q.outX < L.outX[1] - 0.02) use += run('outX', 1, 6, 6);
        else { q.outX = L.outX[1]; this._r_outX = 0; use += run('jack', 1, 5, 5); }
      } else if (stow && q.luff < 0.03 && q.tele < 0.05 && Math.abs(q.slew) < 0.03) {
        if (q.jack > L.jack[0] + 0.02) use += run('jack', -1, 5, 5);
        else { q.jack = L.jack[0]; this._r_jack = 0; use += run('outX', -1, 6, 6); }
      } else if (stow && !this._stowMsgT) {
        this.toasts.push('Boom down, retracted and straight ahead first: then the outriggers come in.');
        this._stowMsgT = 4;
      } else { this._r_outX = 0; this._r_jack = 0; }
      if (this._stowMsgT) this._stowMsgT = Math.max(0, this._stowMsgT - dt);
      this.craneMode = q.jack > 0.55;
      if (this.craneMode) {
        const stop = lmiStop;
        // slew round, telescope, hoist, luff
        const wMax = 0.22 * fl;
        const wT = -cmd.a * wMax;
        qd.swing += clamp(wT - qd.swing, -0.12 * dt, 0.12 * dt);
        q.slew += qd.swing * dt;
        use += run('tele', stop && cmd.b > 0 ? 0 : cmd.b, 45, 35);
        use += run('luff', stop && cmd.d > 0 ? 0 : -cmd.d, 40, 30);
        this._hoistCmd = stop && cmd.c < 0 ? 0 : -cmd.c;
      } else {
        qd.swing = 0; this._hoistCmd = 0;
        if (stow || out) {
          // park the boom on its rest before driving
        }
      }
    } else if (k === 'tower') {
      const wMax = 0.12 * fl;
      const wT = -cmd.a * wMax;
      qd.swing += clamp(wT - qd.swing, -0.05 * dt, 0.05 * dt);
      q.slew += qd.swing * dt;
      const outCmd = lmiStop && cmd.b > 0 ? 0 : cmd.b;
      use += run('trolley', outCmd, 45, 45);
      this._hoistCmd = lmiStop && cmd.c < 0 ? 0 : -cmd.c;
    }
    if (cmd.aux1 > 0.5 && !this._aLatch && (k === 'crane' || k === 'tower')) this._hookToggle();
    if (cmd.aux2 > 0.5 && (k === 'crane' || k === 'tower') && this.hookHold) this._hookRelease();
    this._aLatch = cmd.aux1 > 0.5;
    this.flow = clamp(use * 0.6 + (Math.abs(this._hoistCmd || 0) * 0.5), 0, 1);
  }

  _steering(dt, cmd, fl) {
    const spec = this.spec, q = this.q;
    if (this.belts || this.static) return;
    const st = spec.drive.steer;
    if (spec.artic && !spec.artic.manual) {
      const sgn = spec.artic.part === 'front' ? -1 : 1;
      const want = sgn * cmd.steer * spec.artic.max;
      const rate = (spec.artic.max / (1.4 + 0.3 * spec.s)) * Math.max(0.35, fl) * dt;
      q.art += clamp(want - q.art, -rate, rate);
    } else if (spec.artic && spec.artic.manual) {
      // grader: D-pad left/right leans the frame on its hinge
      const rate = (spec.artic.max / 3) * dt;
      q.art = clamp(q.art + clamp(-cmd.side, -1, 1) * rate, -spec.artic.max, spec.artic.max);
    }
    if (st === 'front' || st === 'rear' || st === 'all') {
      const rate = dt / (0.9 + 0.15 * spec.s);
      q.steer += clamp(cmd.steer - q.steer, -rate, rate);
    }
  }

  // the forks and the bucket don't come back through the cab or the front of the machine
  _selfHit() {
    const k = this.kind;
    if (k !== 'loader' && k !== 'tele') return false;
    const cb = this.model.cab.box, s = this.spec.s;
    for (const p of this.probes) {
      if (p.kind !== 'edge' && p.kind !== 'tool' && p.kind !== 'houseHi') continue;
      if (p.obj === this.root) continue;
      // in front of the windscreen, above the hood line
      if (p.pb.z > cb.zf - 0.05 * s && p.pb.x > cb.x0 - 0.1 && p.pb.x < cb.x1 + 0.1 && p.pb.y > cb.yf) return true;
    }
    return false;
  }

  // centre of mass: the machine plus what it carries in the bucket or the body
  _updateCOM() {
    let m = 0;
    const c = _c.set(0, 0, 0);
    const kind = this.rig.tool.kind;
    if (kind === 'bucket') {
      const lm = this.work.loadMass();
      if (lm > 1) {
        this.work.toolCOM(_a); // the model is posed in the base frame here (root at the origin)
        c.addScaledVector(_a, lm); m += lm;
      }
    } else if (kind === 'body') {
      const lm = this.impl.heap.mass;
      if (lm > 1) {
        const I = this.spec.impl;
        _a.set(0, I.floor + 0.4 * I.side, (I.z0 + I.z1) / 2).applyMatrix4(this.impl.toolIn.matrixWorld);
        c.addScaledVector(_a, lm); m += lm;
      }
    }
    this.payload = m;
    this.totalMass = this.mass + m;
    this.com.copy(this.com0).multiplyScalar(this.mass).add(c).multiplyScalar(1 / this.totalMass);
  }

  // load against what the implement is rated for (1 = the limit)
  _loadRatio() {
    const k = this.kind, I = this.spec.impl || {}, ph = this.env.physics;
    if (k === 'crane' || k === 'tower') {
      const cap = this._craneCap();
      const m = (this.hookHold ? this.hookHold.prop.mass : 0) + (I.hookMass || 0) * 0.5;
      this._liftLoad = m / Math.max(1, cap);
      return this._liftLoad;
    }
    let load = 0;
    if (this.rig.tool.kind === 'bucket') load = this.work.loadMass();
    else if (this.rig.tool.kind === 'forks') {
      // what the props resting on the forks weigh (their push down on the tool, from the physics)
      for (const ef of this.extForces) if (ef.prop && ef.chain && ef.chain[0] === 'tool') load += Math.max(0, -ef.f.y) / GRAV;
      if (ph && ph.toolLoad) load = Math.max(load, ph.toolLoad.mass || 0);
    } else if (k === 'dump') load = this.impl.heap.mass;
    const rated = this.rig.tool.kind === 'forks' ? I.forkCap || 3000 : this.rig.tool.kind === 'bucket' ? (I.cap || 1) * 1800 * 1.3 : k === 'dump' ? (I.cap || 1) * 1800 * 1.15 : Infinity;
    this._liftLoad = load / rated;
    return isFinite(rated) ? this._liftLoad : 0;
  }

  // ------------------------------------------------------------------ rigid body substep
  _stepBase(h, settle) {
    const t = this.env.terrain, M = this.totalMass || this.mass;
    const p = this.p, R = this.R, v = this.v, w = this.w;
    const com = _com.copy(this.com).applyQuaternion(R).add(p);
    const F = _F.set(0, -M * GRAV, 0);
    const Tq = _T.set(0, 0, 0);
    const fwd = _fwd.set(0, 0, -1).applyQuaternion(R);
    const rw = _r, vp = _vp, f = _f, arm = _arm;
    let onCount = 0, onWheels = 0;
    // drive force for the tyre machines: what the engine and the brakes ask, shared by the wheels
    let Fdrive = 0, hold = false, braking = false, nShare = 1;
    if (!this.belts && !settle) {
      const vF = v.dot(fwd);
      const want = this.vTarget;
      hold = Math.abs(want) < 0.05 && Math.abs(vF) < 0.3;
      const aCmd = clamp((want - vF) * 2.4, -4.5, 2.2 / (0.6 + 0.4 * this.spec.s));
      Fdrive = aCmd * M;
      braking = Math.sign(aCmd) !== Math.sign(vF) && Math.abs(vF) > 0.15;
      const Fmax = M * GRAV * (braking ? 0.6 : 0.62);
      Fdrive = clamp(Fdrive, -Fmax, Fmax);
      // power limit (about 9 kW a tonne)
      const P = this.mass * 9 * (this.rpmF || 1);
      if (!braking && Math.abs(Fdrive * vF) > P) Fdrive = Math.sign(Fdrive) * P / Math.max(0.3, Math.abs(vF));
      if (!this.engine.running) { Fdrive = 0; hold = Math.abs(vF) < 0.3; braking = !hold; }
      let n = 0;
      for (const c of this.contacts) if (c.on && !c.pad && (braking || c.drive)) n++;
      nShare = Math.max(1, n);
      this._tractionUse = Math.abs(Fdrive) / (M * GRAV * 0.62);
    }
    for (const c of this.contacts) {
      let pen0, gh;
      if (c.wheel) {
        // the hub; the ground the tyre meets is the highest point under its rolling circle
        rw.copy(c.hub).applyQuaternion(R).add(p);
        _hd.set(c.hx, 0, c.hz).applyQuaternion(R);
        const hl = Math.hypot(_hd.x, _hd.z) || 1;
        const hx = _hd.x / hl, hz = _hd.z / hl, Rw = c.R;
        gh = this.work.trackSurface(rw.x, rw.z);
        for (const fct of [-0.55, 0.55]) {
          const d = fct * Rw;
          const g2 = t.heightAt(rw.x + hx * d, rw.z + hz * d) - (Rw - Math.sqrt(Rw * Rw - d * d));
          if (g2 > gh) gh = g2;
        }
        rw.y -= Rw;
        pen0 = gh - rw.y;
      } else {
        rw.copy(c.pb).applyQuaternion(R).add(p);
        gh = this.work.trackSurface(rw.x, rw.z);
        pen0 = gh - rw.y;
      }
      if (pen0 <= 0) { c.on = false; c.fn = 0; c.dt *= 0.5; c.dl *= 0.5; continue; }
      t.normalAt(rw.x, rw.z, _n);
      const d = pen0 * _n.y;
      arm.subVectors(rw, p);
      vp.crossVectors(w, arm).add(v);
      const vn = vp.dot(_n);
      const pad = !!c.pad;
      const k1 = pad ? this.kn1 * 2.5 : this.kn1, k2 = pad ? this.kn2 * 2.5 : this.kn2;
      let fn = k1 * d + k2 * d * d - this.cn * vn;
      if (d > this.dHard) fn += this.kn3 * (d - this.dHard) * (d - this.dHard) * (1 - 0.8 * clamp(vn / 0.06, 0, 1));
      if (fn < 0) fn = 0;
      // heading of the wheel (steered, or on the articulated half) or the track
      if (c.wheel) _hd.set(c.hx, 0, c.hz).applyQuaternion(R); else _hd.copy(fwd);
      _t.copy(_hd).addScaledVector(_n, -_hd.dot(_n)).normalize();
      _l.crossVectors(_t, _n);
      const sT = vp.dot(_t), sL = vp.dot(_l);
      c.vT = sT;
      const grip = this.work.groundGrip(rw.x, rw.z);
      const capT = this.mu.long * grip * fn, capL = this.mu.lat * grip * fn;
      let ft, fl;
      if (c.mode === 'tyre' && !settle && !hold) {
        // rolling: the drive (or the brakes) push along the tyre, it rolls freely otherwise
        c.dt = 0;
        ft = (braking || c.drive) ? Fdrive / nShare : 0;
        ft -= clamp(sT * 4, -1, 1) * 0.025 * fn; // rolling resistance
        if (Math.abs(ft) > capT) ft = Math.sign(ft) * capT;
      } else {
        // tracks and skid steers: the belt speed; parked tyres: the brakes hold
        const belt = settle || c.mode !== 'belt' && c.mode !== 'track' ? 0 : this.belt[c.side] || 0;
        const sB = sT - belt;
        c.dt += sB * h;
        ft = -this.ks * c.dt - this.cs * sB;
        if (Math.abs(ft) > capT) { ft = Math.sign(ft) * capT; c.dt = -ft / this.ks * 0.9; }
      }
      c.dl += sL * h;
      fl = -this.ks * c.dl - this.cs * sL;
      if (Math.abs(fl) > capL) { fl = Math.sign(fl) * capL; c.dl = -fl / this.ks * 0.9; }
      f.copy(_n).multiplyScalar(fn).addScaledVector(_t, ft).addScaledVector(_l, fl);
      F.add(f);
      arm.subVectors(rw, com);
      Tq.add(_tmp.crossVectors(arm, f));
      c.on = true; c.fn = fn; c.wx = rw.x; c.wz = rw.z;
      onCount++;
      if (!pad) onWheels++;
    }
    this.lifted = 1 - onWheels / Math.max(1, this.nWheel);
    if (!settle) {
      for (const ef of this.extForces) {
        rw.copy(ef.pb).applyQuaternion(R).add(p);
        f.copy(ef.f).applyQuaternion(R);
        F.add(f);
        arm.subVectors(rw, com);
        Tq.add(_tmp.crossVectors(arm, f));
      }
    }
    this._Rinv.copy(R).invert();
    this._iScale = M / this.mass;
    arm.subVectors(com, p);
    const vc = _vc.crossVectors(w, arm).add(v);
    vc.addScaledVector(F, h / M);
    w.addScaledVector(this._iInv(_tmp, Tq), h);
    w.multiplyScalar(1 - 0.4 * h);
    if (!settle && this.probes.length) this._probeImpulses(h, com, vc, w, M);
    v.copy(vc).sub(_tmp2.crossVectors(w, arm));
    if (settle) { v.x = 0; v.z = 0; w.y = 0; w.x *= 0.5; w.z *= 0.5; }
    p.addScaledVector(v, h);
    const wq = _q1.set(w.x * h * 0.5, w.y * h * 0.5, w.z * h * 0.5, 0).multiply(R);
    R.x += wq.x; R.y += wq.y; R.z += wq.z; R.w += wq.w;
    R.normalize();
    const lim = t.half - 6;
    if (Math.abs(p.x) > lim) { p.x = Math.sign(p.x) * lim; v.x = 0; }
    if (Math.abs(p.z) > lim) { p.z = Math.sign(p.z) * lim; v.z = 0; }
    const g0 = t.heightAt(p.x, p.z);
    if (p.y < g0 - 2.5) { p.y = g0; v.y = 0; }
    void onCount;
  }

  _iInv(out, vec) {
    const Ib = this.Ib, sc = this._iScale;
    out.copy(vec).applyQuaternion(this._Rinv);
    out.set(out.x / (Ib.x * sc), out.y / (Ib.y * sc), out.z / (Ib.z * sc));
    return out.applyQuaternion(this.R);
  }
  _kEff(r, dir, M) {
    const rn = _pk.crossVectors(r, dir);
    return 1 / M + rn.dot(this._iInv(_pk2, rn));
  }
  _applyImpulse(vc, w, r, J, M) {
    vc.addScaledVector(J, 1 / M);
    w.add(this._iInv(_pk2, _pk.crossVectors(r, J)));
  }

  // body, bucket, forks and blade against the ground and the site's structures: projected
  // Gauss-Seidel impulses on the base, as for the excavator (see Excavator._probeImpulses)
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
        if (pen0 > 0 && !(pen0 > 0.2 && pr.kind === 'tool' && rw.y - pr.r > t.sample(t.rock, rw.x, rw.z))) {
          const c = rec(pr, false, pr.kind === 'edge' ? 0.5 : 0.62);
          t.normalAt(rw.x, rw.z, c.nW);
          c.d = Math.min(pen0 * c.nW.y, 0.1);
        }
      }
      if (st) {
        const pen = st.sphere(rw.x, rw.y, rw.z, pr.r, _sn, null);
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
      c.sink = 0;
      if (c.pr.kind === 'blade' && !c.wall && this.work.bladeSweep) {
        c.nW.set(0, 1, 0);
        if (this.work.bladeSink > 0) { c.sink = this.work.bladeSink; c.vrW.set(0, 0, 0); }
      }
      c.mn = 1 / this._kEff(c.rW, c.nW, M);
      const vn = _pv.crossVectors(w, c.rW).add(vc).add(c.vrW).dot(c.nW);
      if (c.wall) { if (vn < -0.25) this.work.bump(Math.min(1, -vn * 0.8)); }
      else if (c.pr.kind !== 'blade' && vn < -0.3) this.work.thud(Math.min(1, (-vn - 0.2) * 0.9) * (0.55 + 0.45 * Math.min(1.3, this.spec.s)));
    }
    const capJ = 1.8 * M * GRAV * h, capW = 4 * M * GRAV * h;
    let sumJ = 0, sumW = 0;
    for (let it = 0; it < 4; it++) {
      for (let k = 0; k < n; k++) {
        const c = list[k], nn = c.nW, r = c.rW;
        const vp = _pv.crossVectors(w, r).add(vc).add(c.vrW);
        const vn = vp.dot(nn);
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
    for (let k = 0; k < n; k++) {
      const c = list[k], pr = c.pr;
      const fn = c.jn / h;
      _pj.copy(c.nW).multiplyScalar(c.jn).add(c.jt).multiplyScalar(1 / h).applyQuaternion(this._Rinv);
      pr.fAcc.add(_pj);
      pr.on = true;
      if (c.wall) pr.wall = true;
      if (fn > pr.hit) pr.hit = fn;
      if (c.item && c.item.tag === 'tree' && this.env.trees && c.jn > 0) this.env.trees.push(c.item, c.jn, c.nW.x, c.nW.z, com.y + c.rW.y);
      if (c.demo && c.jn > 0) this.env.demo.push(c.item, c.jn, c.nW.x, c.nW.y, c.nW.z, com.x + c.rW.x, com.y + c.rW.y, com.z + c.rW.z);
    }
  }

  // ------------------------------------------------------------------ wheels, tracks, marks
  _wheelsAnim(dt) {
    const m = this.model;
    for (const c of this.contacts) {
      if (!c.wheel || (c.drum && c.xOff > 0)) continue;
      const wh = c.wheel;
      // a wheel in the air keeps turning with the drive and slows down
      let vs = c.on ? c.vT : (c.drive ? (this.belts ? this.belt[c.side] : this.vTarget) : wh.vs || 0) * 0.98;
      if (c.on && c.mode === 'belt') vs = this.belt[c.side];
      wh.vs = vs;
      wh.angle -= (vs / c.R) * dt;
      wh.spin.rotation.x = wh.angle;
    }
    void m;
  }

  _trackMarks(dt) {
    const t = this.env.terrain, mk = this._marks;
    mk.t += dt;
    if (this.static) return;
    const moving = this.speed > 0.05 || Math.abs(this.belt[0]) + Math.abs(this.belt[1]) > 0.1 || Math.abs(this.w.y) > 0.05;
    if (!moving) return;
    const N = t.N, W = N + 1;
    const rt = _tmp.set(1, 0, 0).applyQuaternion(this.R);
    const heavy = this.mass / 20000;
    // wear builds up pass by pass (see the excavator); tracks and spinning or skidding tyres tear more
    const spin = this.belts ? Math.min(2, Math.abs(this.w.y) * 6) : Math.min(1.5, Math.abs(this.w.y) * 2);
    const inc = (this.belts ? WEAR.track : WEAR.tyre * Math.min(2, Math.max(0.6, heavy))) * (1 + spin);
    for (const c of this.contacts) {
      if (!c.on || c.fn < 1 || c.pad) continue;
      const k0 = Math.round(t.gz(c.wz)) * W + Math.round(t.gx(c.wx));
      if (k0 === c.lastK) continue;
      c.lastK = k0;
      const nS = Math.max(1, Math.round(c.W / t.cell));
      for (let a = 0; a <= nS; a++) {
        const off = (a / nS - 0.5) * c.W;
        const x = c.wx + rt.x * off, z = c.wz + rt.z * off;
        const i = Math.round(t.gx(x)), j = Math.round(t.gz(z));
        if (i < 1 || j < 1 || i >= N || j >= N) continue;
        const k = j * W + i;
        let changed = false;
        // a smooth drum flattens turf and never tears it
        const top = c.drum ? 60 : 250;
        if (t.dist[k] < top) { const d0 = t.dist[k]; t.dist[k] = Math.min(top + 5, d0 + inc * (0.7 + Math.random() * 0.6)); if (d0 < 200) t.h[k] -= 0.0025 * heavy; changed = true; }
        const lo = t.loose[k];
        if (lo > 0.03) { const dc = lo * Math.min(0.25, 0.08 * heavy + 0.04); t.loose[k] = lo - dc; t.h[k] -= dc * 0.25; changed = true; }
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

  // ------------------------------------------------------------------ roller
  _drumStep(dt) {
    const t = this.env.terrain;
    this.work.fx.vibe = this.vibeOn && this.engine.running ? 1 : 0;
    if (!this.engine.running) return;
    const k = Math.min(1, dt * (this.vibeOn ? 2.2 : 0.5) * (0.3 + Math.min(1, this.speed)));
    for (const c of this.contacts) {
      if (!c.drum || !c.on) continue;
      t.compact(c.wx, c.wz, c.W * 0.55, k, this.vibeOn ? 1 : 0.5);
    }
    if (this.vibeOn && this.env.dust && Math.random() < dt * 3 * (this.env.wet ? 0.3 : 1)) {
      const c = this.contacts.find((x) => x.drum && x.on);
      if (c) this.env.dust.puff(c.wx, t.heightAt(c.wx, c.wz) + 0.2, c.wz, 0.6, 0.18, 0.3);
    }
  }

  // ------------------------------------------------------------------ dump body
  // a receiver for the particles and the soil stream: true when it lands in the body
  catch(x, y, z, vol, type) {
    if (this.impl.kind !== 'body' || !this._bodyInv) return false;
    const H = this.impl.heap;
    if ((x - this.p.x) ** 2 + (z - this.p.z) ** 2 > 400) return false;
    _b.set(x, y, z).applyMatrix4(this._bodyInv);
    if (_b.x < H.x0 || _b.x > H.x1 || _b.z < H.z0 || _b.z > H.z1) return false;
    const top = H.floor + H.heightAt(_b.x, _b.z);
    if (_b.y > top + 0.05 || _b.y < H.floor - 0.6) return false;
    const cols = this.env.soilColors || [[0.3, 0.22, 0.14], [0.35, 0.27, 0.18], [0.4, 0.38, 0.36], [0.45, 0.42, 0.38]];
    H.add(_b.x, _b.z, vol, type, cols[type] || cols[0]);
    return true;
  }

  _bodyStep(dt) {
    const H = this.impl.heap, I = this.spec.impl, q = this.q, t = this.env.terrain, S = this.env.stream;
    const bodyIn = this.impl.toolIn;
    // the site loader: buckets of soil poured in from above while parked
    if (this.fillT > 0) {
      this.fillT -= dt;
      if (this.speed > 0.8 || q.tip > 0.05 || H.volume > I.cap * 1.02) this.fillT = 0;
      const rate = (I.cap * 1.05) / (7 + I.cap * 0.05);
      this._fillClock = (this._fillClock || 0) + dt;
      const ph = this._fillClock % 3.2;
      if (ph < 1.6 && S) {
        // one bucket after another, dropped from just above the sides
        const u = Math.sin(ph * 2.1) * 0.25;
        const pw = bodyIn.localToWorld(_a.set(u * I.w, I.floor + I.side + 1.2 + 0.3 * this.spec.s, (I.z0 + I.z1) / 2 + u * (I.z1 - I.z0) * 0.6));
        const ax = _b.set(1, 0, 0).transformDirection(bodyIn.matrixWorld);
        const vs = this._fillV || (this._fillV = [0, 0, 0, 0]);
        const dv = rate * 2 * dt;
        const mainT = this.env.map === 'quarry' ? 3 : 0;
        vs[0] = vs[1] = vs[2] = vs[3] = 0;
        vs[mainT] = dv * 0.8; vs[1] += dv * 0.2;
        S.pour(H, pw.x, pw.y, pw.z, this.v.x, -0.8, this.v.z, ax, I.w * 0.55, clamp(dv * 4, 0.05, 0.4), vs, 0.3);
      }
      if (this.fillT <= 0) this.msg = '';
    }
    // the load slides out once the body is tipped far enough, faster the steeper it goes
    const vol = H.volume;
    const start = 0.32;
    if (vol > 1e-3 && q.tip > start) {
      const out = Math.min(vol, (vol * clamp((q.tip - start) * 1.7, 0, 2.5) + 0.04) * dt);
      const f = 1 - out / vol;
      const types = this._tipT || (this._tipT = [0, 0, 0, 0]);
      for (let i = 0; i < 4; i++) { types[i] = H.vol[i] * (1 - f); H.vol[i] *= f; }
      for (let i = 0; i < H.h.length; i++) H.h[i] *= f;
      H.dirty = true; H.active = 2;
      const zt = I.dir > 0 ? I.z1 + 0.05 : I.z0 - 0.05;
      const pw = bodyIn.localToWorld(_a.set(0, I.floor + 0.1, zt));
      const dirW = _b.set(0, -0.3, I.dir > 0 ? 1 : -1).transformDirection(bodyIn.matrixWorld);
      const ax = _c.set(1, 0, 0).transformDirection(bodyIn.matrixWorld);
      const vOut = 0.6 + Math.min(2.2, out / dt / Math.max(0.5, I.w) * 0.8);
      if (S && pw.y - t.heightAt(pw.x, pw.z) > 0.25) {
        S.pour(H, pw.x, pw.y, pw.z, this.v.x + dirW.x * vOut, this.v.y + dirW.y * vOut, this.v.z + dirW.z * vOut, ax, I.w * 0.85, clamp(out / dt / (I.w * 2.5), 0.04, 0.6), types, 0.25);
      } else {
        for (let i = 0; i < 4; i++) if (types[i] > 1e-6 && t.inside(pw.x, pw.z, 2)) t.deposit(pw.x, pw.z, types[i], i, 0.5 + 0.2 * I.w);
      }
      this.work.fx.spill = Math.max(this.work.fx.spill, Math.min(1, out / dt / 2));
    }
    // what slides over the sides as it is filled falls to the ground
    const spill = H.relax(2);
    if (spill) for (const sp of spill) {
      const pw = bodyIn.localToWorld(_a.set(sp.lx, sp.ly, sp.lz));
      if (this.env.particles) this.env.particles.emit(pw, _b.set(this.v.x, -0.4, this.v.z), sp.v, 0, 2, 0.15);
      else if (t.inside(pw.x, pw.z, 2)) t.deposit(pw.x, pw.z, sp.v, 0, 0.4);
    }
    H.updateMesh();
  }

  // ------------------------------------------------------------------ cranes: hook and load
  _craneCap() {
    const I = this.spec.impl, impl = this.impl;
    const S = impl.sheave(_a);
    let r;
    if (this.kind === 'crane') {
      const c = impl.sup.getWorldPosition(_b);
      r = Math.hypot(S.x - c.x, S.z - c.z);
      const cap = Math.min(I.capMax, I.capK / Math.pow(Math.max(r, 3), 1.25));
      return this.q.jack > 0.6 ? cap : cap * 0.2;
    }
    r = this.q.trolley;
    return Math.min(I.capMax, (I.capMax * I.capR) / Math.max(r, 1));
  }

  _resetHook() {
    const impl = this.impl;
    if (!impl.hook) return;
    const S = impl.sheave(_a);
    const g = this.env.terrain.heightAt(S.x, S.z);
    const L = this.kind === 'tower' ? Math.max(4, (S.y - g) * 0.45) : Math.min(2.5, Math.max(1.2, (S.y - g) * 0.5));
    this.hook = { p: V(S.x, S.y - L, S.z), pp: V(S.x, S.y - L, S.z), L, Lmax: S.y - g + 3, ground: false };
    this.q.rope = L;
    this._placeHook();
  }

  _hookStep(dt, cmd) {
    const impl = this.impl, H = this.hook;
    if (!impl.hook || !H) return;
    const t = this.env.terrain, I = this.spec.impl;
    const S = impl.sheave(_a);
    // hoist: pay out or haul in the rope (slow with a load)
    let hc = this._hoistCmd || 0;
    // a slung load that won't come up (caught under another, wedged) holds the hook down: the winch
    // stalls rather than the sling stretching, and the operator is told why
    const hold = this.hookHold;
    if (hold && hold.legs && hc > 0) {
      if (slingStretch(hold, impl.tip(_c)) > 0.3) {
        hc = 0;
        if (!this._snagT) this.toasts.push("The load won't come up: it's caught under something. Let the hook down and let it go.");
        this._snagT = 4;
      }
    }
    if (this._snagT) this._snagT = Math.max(0, this._snagT - dt);
    const vh = (this.kind === 'tower' ? 1.1 : 0.85) * (this.hookHold ? 0.6 : 1) * (this.rpmF || 1);
    const gS = t.heightAt(S.x, S.z);
    H.Lmax = Math.max(2, S.y - gS + 2);
    H.L = clamp(H.L - hc * vh * dt, 1.0, H.Lmax);
    this.q.rope = H.L;
    // the hook as a pendulum on its rope (verlet in a few substeps); it rests on what is under it:
    // the ground, a load (it lands on top of a pallet rather than sinking through it), a cabin roof
    const n = 4, hh = dt / n;
    const hookY = impl.hook.hookY || -0.6;
    const under = this._hookUnder(H.p);
    for (let i = 0; i < n; i++) {
      const p = H.p, pp = H.pp;
      const vx = (p.x - pp.x) * 0.996, vy = (p.y - pp.y) * 0.996, vz = (p.z - pp.z) * 0.996;
      pp.copy(p);
      p.x += vx; p.y += vy - GRAV * hh * hh; p.z += vz;
      const dx = p.x - S.x, dy = p.y - S.y, dz = p.z - S.z, dl = Math.hypot(dx, dy, dz);
      if (dl > H.L) { const k = H.L / dl; p.set(S.x + dx * k, S.y + dy * k, S.z + dz * k); }
      let g = t.heightAt(p.x, p.z);
      if (under.length) g = Math.max(g, this._hookFloor(under, p.x, p.y + hookY, p.z));
      g += -hookY + 0.02;
      if (p.y < g) { p.y = g; pp.x += (p.x - pp.x) * 0.5; pp.z += (p.z - pp.z) * 0.5; pp.y = p.y; }
    }
    this._placeHook();
    this._slingPose();
    // rope falls: from the sheaves to the top of the block
    const top = impl.hook.group.localToWorld(_b.set(0, impl.hook.h * 0.5, 0));
    const lines = impl.lines || [];
    for (let i = 0; i < lines.length; i++) {
      const off = (i - (lines.length - 1) / 2) * 0.09 * this.spec.s;
      const a = _c.copy(S).add(_tmp.set(off, 0, 0));
      const b = _tmp2.copy(top).add(_tmp.set(off * 0.6, 0, 0));
      const d = _r.subVectors(b, a);
      const len = d.length();
      const ln = lines[i];
      ln.position.copy(a);
      ln.scale.set(1, Math.max(0.01, len), 1);
      ln.quaternion.setFromUnitVectors(DOWN, d.multiplyScalar(1 / Math.max(1e-6, len)));
      ln.updateMatrixWorld();
    }
    void I; void cmd;
  }

  _placeHook() {
    const impl = this.impl, H = this.hook, g = impl.hook.group;
    const S = impl.sheave(_a);
    g.position.copy(H.p);
    // the block hangs along its rope
    const d = _b.subVectors(H.p, S);
    if (d.lengthSq() > 1e-6) g.quaternion.setFromUnitVectors(DOWN, d.normalize());
    g.updateMatrixWorld(true);
  }

  // A: hook the nearest load, or let go of the one on the hook
  _hookToggle() {
    if (this.hookHold) { this._hookRelease(); return; }
    const ph = this.env.physics, impl = this.impl;
    if (!ph || !this.hook) return;
    const hp = impl.tip(_a);
    let best = null, bd = 2.6;
    for (const pr of ph.props) {
      if (pr.held || pr.sunk) continue;
      const b = pr.body.translation();
      const r = pr.body.rotation();
      const box = pr.box;
      const anc = box && box.max ? _b.set((box.min.x + box.max.x) / 2, box.max.y, (box.min.z + box.max.z) / 2) : _b.set(0, pr.radius * 0.5, 0);
      _q1.set(r.x, r.y, r.z, r.w);
      const aw = _c.copy(anc).applyQuaternion(_q1).add(_tmp.set(b.x, b.y, b.z));
      const d = aw.distanceTo(hp);
      if (d < bd) { bd = d; best = { pr, anc: anc.clone() }; }
    }
    if (!best) { this.toasts.push('Nothing close enough to hook: lower the hook onto the load.'); return; }
    const part = ph.parts.find((p) => p.role === 'hook');
    if (!part) return;
    // the sling: legs to the lifting points, long enough to hang at a safe angle (so the load
    // stays put until the slack is taken up, then comes up level)
    const sl = slingPoints(best.pr);
    this.hookHold = ph.ropeGrab(best.pr, part, { x: 0, y: impl.hook.hookY, z: 0 }, slingLegs(best.pr, sl, hp, bd + 0.1));
    this.hookHold.sling = sl;
    this.msg = '';
  }

  _hookRelease() {
    const ph = this.env.physics;
    if (ph && this.hookHold) ph.release(this.hookHold);
    this.hookHold = null;
    if (this.impl.sling) this.impl.sling.hide();
  }

  // what the hook could come down on this frame: loads near it, and the roofs of cabins,
  // containers and the like (as boxes; trunks and poles are left out)
  _hookUnder(p) {
    const out = this._under || (this._under = []), pool = this._underPool || (this._underPool = []);
    out.length = 0;
    const ph = this.env.physics, st = this.env.statics;
    if (ph) for (const pr of ph.props) {
      if (pr.sunk || !pr.box) continue;
      const b = pr.body.translation(), r = (pr.radius || 1) + 1.2;
      if (Math.abs(b.x - p.x) > r || Math.abs(b.z - p.z) > r || b.y > p.y + 1) continue;
      const k = out.length, o = pool[k] || (pool[k] = { b: V(), q: new THREE.Quaternion(), qi: new THREE.Quaternion(), bb: null, st: null });
      const q = pr.body.rotation();
      o.b.set(b.x, b.y, b.z); o.q.set(q.x, q.y, q.z, q.w); o.qi.copy(o.q).invert(); o.bb = pr.box; o.st = null;
      out.push(o);
    }
    const L = st && st.near(p.x, p.z);
    if (L) for (const i of L) {
      const c = st.items[i];
      if (!c.box || c.gone || c.y1 > p.y + 1) continue;
      const k = out.length, o = pool[k] || (pool[k] = { b: V(), q: new THREE.Quaternion(), qi: new THREE.Quaternion(), bb: null, st: null });
      o.st = c; o.bb = null;
      out.push(o);
    }
    return out;
  }

  // the highest top under the hook's point (x, y, z), of the things it overlaps in plan; -inf if none
  _hookFloor(under, x, y, z) {
    let top = -1e9;
    for (const o of under) {
      if (o.st) {
        const c = o.st, dx = x - c.x, dz = z - c.z;
        if (y < c.y0 - 0.3 || Math.abs(dx * c.c - dz * c.s) > c.hx + 0.06 || Math.abs(dx * c.s + dz * c.c) > c.hz + 0.06) continue;
        if (c.y1 > top) top = c.y1;
        continue;
      }
      const bb = o.bb, l = _tmp.set(x - o.b.x, y - o.b.y, z - o.b.z).applyQuaternion(o.qi);
      if (l.x < bb.min.x - 0.06 || l.x > bb.max.x + 0.06 || l.z < bb.min.z - 0.06 || l.z > bb.max.z + 0.06 || l.y < bb.min.y - 0.3) continue;
      // the top face under that point, as the load lies
      const w = _tmp.set(l.x, bb.max.y, l.z).applyQuaternion(o.q);
      const ty = w.y + o.b.y;
      if (ty > top) top = ty;
    }
    return top;
  }

  // The hook camera, as fitted to cranes: under the trolley, or on the boom head, looking straight
  // down the rope with the top of the picture out along the jib; zoomed so the ground around the
  // hook fills it. false when there's nothing to show (a mobile crane still on its wheels).
  hookCam(cam) {
    const impl = this.impl, H = this.hook;
    if (!impl.hook || !H || (this.kind === 'crane' && !this.craneMode)) return false;
    const S = impl.sheave(_a);
    const c = this.kind === 'crane' ? impl.sup.getWorldPosition(_b) : _b.copy(this.p);
    const out = _c.set(S.x - c.x, 0, S.z - c.z);
    if (out.lengthSq() < 1e-4) out.set(0, 0, -1);
    out.normalize();
    // a little in from the sheaves (the camera hangs beside them), clear of the trolley's frame
    cam.position.set(S.x - out.x * 0.45, S.y - 0.5, S.z - out.z * 0.45);
    cam.up.copy(out);
    cam.lookAt(cam.position.x, cam.position.y - 10, cam.position.z);
    const g = this.env.terrain.heightAt(H.p.x, H.p.z);
    const depth = Math.max(3, cam.position.y - Math.min(H.p.y, g + 2));
    cam.fov = clamp((2 * Math.atan(7 / depth) * 180) / Math.PI, 14, 80);
    cam.near = 0.3;
    return true;
  }

  // what the hook camera's caption reads: the hook above the ground, and its radius
  hookCamInfo() {
    const impl = this.impl, H = this.hook;
    if (!impl.hook || !H) return null;
    const hp = impl.tip(_a), g = this.env.terrain.heightAt(hp.x, hp.z);
    const c = this.kind === 'crane' ? impl.sup.getWorldPosition(_b) : _b.copy(this.p);
    return { up: Math.max(0, hp.y - g), r: Math.hypot(hp.x - c.x, hp.z - c.z), load: this.hookHold ? this.hookHold.prop : null };
  }

  // the sling from the saddle of the hook to the load's lifting points
  _slingPose() {
    const sl = this.impl.sling;
    if (!sl) return;
    const hk = this.impl.hook;
    sl.pose(_c.set(0, hk.hookY, 0).applyMatrix4(hk.group.matrixWorld), hk.group.quaternion, this.hookHold);
  }

  // the load pulls the boom down at the sheave (a crane on its outriggers can tip if overloaded)
  _hookForce() {
    const hold = this.hookHold, impl = this.impl;
    if (!impl.hook) return;
    const I = this.spec.impl;
    let m = (I.hookMass || 300);
    if (hold) {
      const pr = hold.prop, b = pr.body.translation();
      const hp = impl.tip(_a);
      // taut sling: the load hangs on the hook (not resting on the ground)
      const lv = pr.body.linvel();
      const taut = hp.y - b.y > 0.2 && Math.abs(lv.y) < 3;
      if (taut) {
        const g = this.env.terrain.heightAt(b.x, b.z);
        if (b.y - g > (pr.radius || 0.5) * 0.4 + 0.08) m += pr.mass;
      }
    }
    // the model is posed in the base frame here (root at the origin): the sheave is already in it
    const S = impl.sheave(_a);
    _qi.copy(this.R).invert();
    this.extForces.push({ pb: S.clone(), f: V(0, -m * GRAV, 0).applyQuaternion(_qi), chain: ['hook'] });
  }

  // ------------------------------------------------------------------ physics parts (Rapier)
  physicsParts(part, attach, RAPIER) {
    const spec = this.spec, m = this.model, impl = this.impl, s = spec.s, E = spec.ext, I = spec.impl || {};
    const box = (p, x0, x1, y0, y1, z0, z1) => attach(p, RAPIER.ColliderDesc.cuboid(Math.max(0.02, (x1 - x0) / 2), Math.max(0.02, (y1 - y0) / 2), Math.max(0.02, (z1 - z0) / 2)).setTranslation((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2));
    const fr = spec.frame || { y0: 0.4, y1: 1.2 };
    if (this.kind === 'tower') {
      const b = part(m.root, [], 'base');
      const a = I.sec / 2 + 0.1;
      box(b, -a, a, 0, I.mast, -a, a);
      part(impl.hook.group, [], 'hook');
      return;
    }
    // the body halves
    const y0 = Math.max(0.25, fr.y0), y1 = spec.hood ? spec.hood.y1 : E.y1 * 0.7;
    if (spec.artic) {
      const za = spec.artic.z, front = m.front === m.root ? m.root : m.front, rear = m.rear === m.root ? m.root : m.rear;
      const pf = part(front, [], front === m.root ? 'base' : 'house');
      const pr = part(rear, [], rear === m.root ? 'base' : 'house');
      box(pf, -E.x * 0.85, E.x * 0.85, y0, Math.max(y0 + 0.3, fr.y1), E.z0 + 0.1, za - 0.2);
      box(pr, -E.x * 0.85, E.x * 0.85, y0, y1, za + 0.2, E.z1 - 0.1);
    } else {
      const pb = part(m.root, [], 'base');
      box(pb, -E.x * 0.9, E.x * 0.9, y0, Math.max(y0 + 0.4, Math.min(y1, E.y1 * 0.8)), E.z0 + 0.1, E.z1 - 0.1);
    }
    const cb = m.cab.box, cg = m.cab.group.parent || m.root;
    box(part(cg, [], cg === m.root ? 'base' : 'house'), cb.x0, cb.x1, cb.yf, cb.yr, cb.zf, cb.zr);
    // the implement
    const tg = this.rig.tool.group;
    if (impl.kind === 'bucket') {
      const pt = part(tg, ['tool'], 'tool');
      const hw = I.bw / 2, pts = [];
      for (const q of this.rig.tool.meta.path) for (const x of [-hw, hw]) pts.push(x, q[1], -q[0]);
      attach(pt, RAPIER.ColliderDesc.convexHull(new Float32Array(pts)));
    } else if (impl.kind === 'forks') {
      const pt = part(tg, ['tool'], 'tool');
      const ti = impl.toolInfo.tines;
      for (const x of ti.tines) box(pt, x - ti.w / 2, x + ti.w / 2, 0, ti.t, -(I.forkLen || 1.1), 0);
      box(pt, -0.55 * (I.bw || 1.2), 0.55 * (I.bw || 1.2), 0.08, 0.9 * Math.max(0.8, s), 0.02, 0.1);
    } else if (impl.kind === 'blade' || impl.kind === 'moldboard') {
      box(part(impl.toolIn, [], 'blade'), -I.bw / 2, I.bw / 2, 0.02, I.bh, 0.0, 0.3 * s + 0.05);
    } else if (impl.kind === 'body') {
      const pt = part(impl.toolIn, ['tool'], 'tool');
      const th = 0.06 * s + 0.03;
      box(pt, -I.w / 2, I.w / 2, I.floor - th, I.floor, I.z0, I.z1);
      for (const sx of [-1, 1]) box(pt, sx * I.w / 2 - th / 2, sx * I.w / 2 + th / 2, I.floor, I.floor + I.side, I.z0, I.z1);
      box(pt, -I.w / 2, I.w / 2, I.floor, I.floor + I.head, I.dir > 0 ? I.z0 - th : I.z1, I.dir > 0 ? I.z0 : I.z1 + th);
    } else if (impl.kind === 'hook') {
      part(impl.hook.group, [], 'hook');
    }
    if (impl.arms) {
      const pa = part(impl.arms, [], 'boom');
      for (const sx of [-1, 1]) box(pa, sx * I.pivot[0] - 0.08 * s - 0.03, sx * I.pivot[0] + 0.08 * s + 0.03, -0.18 * s, 0.22 * s, -I.len, 0);
    }
  }

  // ------------------------------------------------------------------ save / restore
  serialize() {
    const d = {
      machine: this.spec.id, livery: this.livery.id, loadout: { ...this.rig.loadout }, vehicle: true,
      p: this.p.toArray(), R: this.R.toArray(), q: { ...this.q }, hours: this.engine.hours, fuel: this.engine.fuel, stats: { ...this.stats },
      work: this.work.serialize(),
    };
    if (this.impl.heap) d.heap = this.impl.heap.serialize();
    return d;
  }

  restore(d) {
    this.p.fromArray(d.p); this.R.fromArray(d.R);
    if (d.q) for (const k in this.q) if (typeof d.q[k] === 'number' && isFinite(d.q[k])) this.q[k] = d.q[k];
    for (const k in this.lim) { const L = this.lim[k]; if (L && typeof this.q[k] === 'number') this.q[k] = clamp(this.q[k], L[0], L[1]); }
    this.engine.hours = d.hours || 0; this.engine.fuel = d.fuel ?? 1;
    if (this.engine.fuel <= 0) { this.engine.running = false; this.engine.rpm = 0; }
    if (d.stats) Object.assign(this.stats, d.stats);
    if (d.work) this.work.restore(d.work);
    if (d.heap && this.impl.heap && this.impl.heap.restore) this.impl.heap.restore(d.heap);
    this.v.set(0, 0, 0); this.w.set(0, 0, 0);
    this.craneMode = this.kind === 'crane' && this.q.jack > 0.55;
    this._poseLocal();
    if (!this.static) for (let i = 0; i < 20; i++) this._stepBase(1 / 240, true);
    for (const p of this.probes) p.init = false;
    this.work.resetMotion();
    this._finishPose();
    this._resetHook();
  }

  dispose() {
    const rec = this.env.particles && this.env.particles.receivers;
    if (rec) { const i = rec.indexOf(this); if (i >= 0) rec.splice(i, 1); }
    this._teardown();
    this.work.dispose();
  }
}

const _qi = new THREE.Quaternion();
void DENSITY; void _m1; void _q2; void _l;

// the excavators or one of these, by the machine's id
export function createMachine(env, opts, Excavator) {
  return vehicleById(opts.machine) ? new Vehicle(env, opts) : new Excavator(env, opts);
}
