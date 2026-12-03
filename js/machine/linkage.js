// Excavator front-end geometry: pin positions, hydraulic cylinder lengths and the
// four-bar bucket linkage. Everything is 2D in the arm plane: u = forward along the
// part, v = up / outer side. A 3D point is (x, v, -u) in the part's local frame.
import { circleIntersect, clamp } from '../core/util.js';

const D2R = Math.PI / 180;
export const rot2 = (p, a) => {
  const c = Math.cos(a), s = Math.sin(a);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
};
const add2 = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
const sub2 = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const len2 = (a) => Math.hypot(a.x, a.y);

export class ArmGeometry {
  constructor(spec) {
    const s = spec.s;
    this.s = s;
    this.Lb = spec.boom.len;
    this.Ls = spec.stick.len;
    const lr = spec.id === 'longreach';
    // ---- boom (frame origin at foot pin F)
    this.kneeU = this.Lb * (lr ? 0.3 : 0.455);
    this.kneeV = (lr ? 0.55 : 0.78) * s;
    this.boomH = { foot: 0.5 * s, knee: 0.74 * s, tip: 0.42 * s }; // section depth
    this.boomW = 0.56 * s;
    this.C = { x: (lr ? 3.2 : 3.0) * s, y: 0.1 * s };   // boom cylinder rod pin (on boom)
    this.B = { x: 0.5 * s, y: -0.87 * s };              // boom cylinder base pin (on house, relative to F)
    this.D = { x: this.Lb - (lr ? 3.4 : 2.8) * s, y: (lr ? 1.15 : 1.35) * s }; // stick cyl base on boom
    // ---- stick (frame origin at boom tip pin S)
    this.E = { x: -0.62 * s, y: 0.36 * s };            // stick cylinder rod pin (rear top of stick)
    this.stickH = { root: 0.56 * s, tip: 0.32 * s };
    this.stickW = 0.42 * s;
    // ---- bucket linkage (scaled by bucket size)
    const k = clamp(spec.bucketR / (1.48 * s), 0.7, 1.3) * s;
    this.lk = k;
    // bucket cylinder base: near the stick root on normal sticks, near the tip on long sticks
    this.G = { x: Math.max(0.32 * s, this.Ls - 2.58 * k), y: 0.5 * k };
    this.Q = { x: this.Ls - 0.42 * k, y: 0.13 * k };   // idler link pivot on stick
    this.a = 0.56 * k;                                   // idler (side) link length Q-J
    this.b = 0.62 * k;                                   // power (H) link length J-K
    this.ps = 0.46 * k;                                  // pin spacing P-K on the coupler/bucket
    this.Kb = { x: 0, y: this.ps };                      // K in bucket frame
    this.P = { x: this.Ls, y: 0 };
    // joint limits
    this.boomMin = spec.boom.angles[0];
    this.boomMax = spec.boom.angles[1];
    this.stickMin = spec.stick.angles[0];
    this.stickMax = spec.stick.angles[1];
    this._findBucketRange();
    this._cylRanges();
  }

  // --------------------------------------------------------- boom cylinder
  boomCyl(theta) {
    const c = rot2(this.C, theta);
    return { base: this.B, rod: c, len: len2(sub2(c, this.B)) };
  }
  // --------------------------------------------------------- stick cylinder (in boom frame)
  stickCyl(alpha) {
    const S = { x: this.Lb, y: 0 };
    const e = add2(S, rot2(this.E, alpha));
    return { base: this.D, rod: e, len: len2(sub2(e, this.D)) };
  }
  // --------------------------------------------------------- bucket 4-bar (in stick frame)
  bucketLink(beta, out = {}) {
    const K = add2(this.P, rot2(this.Kb, beta));
    let J = null;
    const j1 = circleIntersect(this.Q.x, this.Q.y, this.a, K.x, K.y, this.b, 1);
    const j2 = circleIntersect(this.Q.x, this.Q.y, this.a, K.x, K.y, this.b, -1);
    if (j1 && j2) J = j1.y > j2.y ? j1 : j2;
    else J = j1 || j2;
    out.K = K;
    out.J = J;
    out.ok = !!J;
    out.len = J ? len2(sub2(J, this.G)) : 0;
    return out;
  }

  _findBucketRange() {
    // sweep for a contiguous solvable range around 0 with monotonic cylinder length
    const step = 1 * D2R;
    let lo = 0, hi = 0;
    const tmp = {};
    let prev = this.bucketLink(0, tmp).len;
    for (let b = -step; b > -170 * D2R; b -= step) {
      const r = this.bucketLink(b, tmp);
      if (!r.ok || r.len <= prev + 1e-5) break; // curling must extend the cylinder
      prev = r.len; lo = b;
    }
    prev = this.bucketLink(0, tmp).len;
    for (let b = step; b < 150 * D2R; b += step) {
      const r = this.bucketLink(b, tmp);
      if (!r.ok || r.len >= prev - 1e-5) break;
      prev = r.len; hi = b;
    }
    this.bucketMin = Math.max(lo + 3 * D2R, -118 * D2R);
    this.bucketMax = Math.min(hi - 3 * D2R, 72 * D2R);
  }

  _cylRanges() {
    const range = (fn, a0, a1) => {
      let mn = 1e9, mx = -1e9;
      for (let i = 0; i <= 60; i++) {
        const l = fn(a0 + ((a1 - a0) * i) / 60);
        mn = Math.min(mn, l); mx = Math.max(mx, l);
      }
      return [mn, mx];
    };
    this.boomCylRange = range((a) => this.boomCyl(a).len, this.boomMin, this.boomMax);
    this.stickCylRange = range((a) => this.stickCyl(a).len, this.stickMin, this.stickMax);
    this.bucketCylRange = range((a) => this.bucketLink(a).len, this.bucketMin, this.bucketMax);
  }

  // derivative of cylinder length with respect to joint angle
  dBoom(theta) { const e = 1e-3; return (this.boomCyl(theta + e).len - this.boomCyl(theta - e).len) / (2 * e); }
  dStick(alpha) { const e = 1e-3; return (this.stickCyl(alpha + e).len - this.stickCyl(alpha - e).len) / (2 * e); }
  dBucket(beta) {
    const e = 1e-3;
    const a = this.bucketLink(beta + e).len, b = this.bucketLink(beta - e).len;
    return (a - b) / (2 * e);
  }

  // Boom profile (centre line + depth) used by the model and collision proxies.
  boomCentre(u) {
    // quadratic bezier F(0,0) -> knee control -> S(Lb,0), parametrised approx by u
    const t = clamp(u / this.Lb, 0, 1);
    const cu = this.kneeU, cv = this.kneeV * 2; // control point so the curve passes near the knee
    const x = 2 * (1 - t) * t * cu + t * t * this.Lb;
    const y = 2 * (1 - t) * t * cv;
    return { x, y };
  }
}
