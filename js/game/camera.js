// Camera rig. The cab camera is rigidly attached to the swinging house (so the world turns
// around you when you swing) and automatically pitches/yaws towards the attachment, the way
// an operator follows the bucket with their eyes. Orbit and chase views for overview.
import * as THREE from 'three';
import { clamp, damp, wrapAngle } from '../core/util.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const _a = V(), _b = V(), _c = V(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _d = V(), _f = V(), _g = V(), _q3 = new THREE.Quaternion(), _q4 = new THREE.Quaternion(), _q5 = new THREE.Quaternion();

export const CAMERA_MODES = ['cab', 'chase', 'orbit'];

export class CameraRig {
  constructor(camera) {
    this.cam = camera;
    this.mode = 'cab';
    this.autoLook = true;
    this.fovCab = 70;
    this.fovOut = 55;
    // cab head angles
    this.autoPitch = -0.2;
    this.autoYaw = 0;
    this.manYaw = 0;
    this.manPitch = 0;
    this.idleLook = 99;
    // orbit
    this.orbit = { yaw: 2.4, pitch: 0.38, dist: 16, target: V() };
    this.chase = { pos: V(), init: false };
    this.shake = 0;
    this.sway = 1; // how much the operator's head moves with the cab's accelerations (settings)
    this._time = 0;
    this.statics = null; // set by the game: walls and cabins the outside cameras must not see through
    this._occ = { chase: 1, orbit: 1 };
  }

  // pull an outside camera in towards the machine when a wall, cabin, lorry or the rim of a hole
  // gets between them; ease back out once the view is clear
  _occlude(key, px, py, pz, terrain, dt) {
    const c = this.cam.position;
    const dx = c.x - px, dy = c.y - py, dz = c.z - pz;
    let f = 1;
    if (this.statics) f = this.statics.segment(px, py, pz, c.x, c.y, c.z, 0.35, 0.5); // tree trunks and posts don't count
    const n = 16;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      if (terrain.heightAt(px + dx * t, pz + dz * t) + 0.35 > py + dy * t) { f = Math.min(f, (i - 1) / n); break; }
    }
    f = Math.max(0.12, f);
    const cur = this._occ[key];
    const nf = f < cur ? f : damp(cur, f, 2.2, dt);
    this._occ[key] = nf;
    if (nf < 0.999) c.set(px + dx * nf, py + dy * nf, pz + dz * nf);
  }

  setMode(m) {
    this.mode = m;
    this.chase.init = false;
    // start the new view where it belongs, not sliding in from where it was last used
    this.orbit.init = false;
    if (this._occ[m] !== undefined) this._occ[m] = 1;
  }

  next() {
    const i = CAMERA_MODES.indexOf(this.mode);
    this.setMode(CAMERA_MODES[(i + 1) % CAMERA_MODES.length]);
    return this.mode;
  }

  update(dt, ex, look, wheel, terrain) {
    this._time += dt;
    const cam = this.cam, s = ex.spec.s;
    if (this.mode === 'cab') {
      const eye = ex.eyeWorld(_a);
      const qh = ex.houseQuat(_q);
      // where is the tool relative to the operator (house frame)?
      let tgt = ex.camTarget ? ex.camTarget(_b) : null;
      if (!tgt) {
        const tip = ex.rig.toolTipWorld(_b);
        const pin = ex.rig.model.toolPivot.getWorldPosition(_c);
        tgt = tip.add(pin).multiplyScalar(0.5);
      }
      const dl = tgt.sub(eye).applyQuaternion(_q2.copy(qh).invert());
      const hd = Math.hypot(dl.x, dl.z);
      // a bucket held up high (tipping, loading a lorry) is followed more slowly, so it rides in the
      // top of the view with the heap or the body it's tipping into still below it
      const el = Math.atan2(dl.y, Math.max(0.3, hd));
      const pitchT = clamp(el <= 0.32 ? el + 0.06 : 0.38 + (el - 0.32) * 0.6, -1.05, 0.62);
      const yawT = clamp(Math.atan2(-dl.x, -dl.z) * 0.55, -0.5, 0.5);
      if (this.autoLook) {
        this.autoPitch = damp(this.autoPitch, pitchT, 3.2, dt);
        this.autoYaw = damp(this.autoYaw, yawT, 2.4, dt);
      } else {
        this.autoPitch = damp(this.autoPitch, -0.16, 3, dt);
        this.autoYaw = damp(this.autoYaw, 0, 3, dt);
      }
      // manual look (mouse, touch, view + right stick); drifts back after a while
      if (look.x || look.y) {
        this.manYaw = clamp(this.manYaw - look.x, -2.4, 2.4);
        this.manPitch = clamp(this.manPitch - look.y, -1.2, 1.0);
        this.idleLook = 0;
      } else this.idleLook += dt;
      if (this.autoLook && this.idleLook > 2.5) {
        this.manYaw = damp(this.manYaw, 0, 1.8, dt);
        this.manPitch = damp(this.manPitch, 0, 1.8, dt);
      }
      const yaw = this.autoYaw * (1 - Math.min(1, Math.abs(this.manYaw) * 0.8)) + this.manYaw;
      const pitch = clamp(this.autoPitch + this.manPitch, -1.3, 1.0);
      // engine / hammer vibration
      const rpmK = ex.engine.rpm / 2000;
      const vib = (0.0006 + 0.0012 * ex.engine.load) * rpmK + this.shake * 0.006;
      this.shake = damp(this.shake, 0, 8, dt);
      const hm = this._head(dt, eye, qh);
      // trundling over the track links: a judder that quickens with the belt speed (steel
      // tracks clatter, rubber ones only hum)
      const bs = Math.max(Math.abs(ex.belt[0]), Math.abs(ex.belt[1]));
      let jud = 0;
      if (bs > 0.02 && this.sway > 0) {
        this._jud = ((this._jud || 0) + (bs / (0.19 * s + 0.03)) * dt * Math.PI * 2) % 1000;
        const amp = (ex.spec.track.rubber ? 0.0012 : 0.0032) * Math.min(1, bs / 0.8) * Math.min(1, this.sway);
        jud = (Math.sin(this._jud) + 0.4 * Math.sin(this._jud * 2.7 + 1.3)) * amp;
      }
      _e.set(pitch + hm.pitch + jud * 0.5 + Math.sin(this._time * 83) * vib, yaw + hm.yaw + Math.sin(this._time * 61 + 1) * vib * 0.6, hm.roll + Math.sin(this._time * 47) * vib * 0.5, 'YXZ');
      cam.quaternion.copy(qh).multiply(_q2.setFromEuler(_e));
      cam.position.copy(eye).add(hm.pos);
      cam.position.y += jud;
      this._fov(this.fovCab, 0.04);
      return;
    }
    if (this.mode === 'chase') {
      const qh = ex.houseQuat(_q);
      const back = _a.set(0, 0, 1).applyQuaternion(qh);
      back.y = 0;
      back.normalize();
      const base = ex.root.position;
      const want = _b.copy(base).addScaledVector(back, 9.5 * s + 3).add(_c.set(0, 4.2 * s + 1.6, 0));
      const gh = terrain.heightAt(want.x, want.z) + 1.2;
      if (want.y < gh) want.y = gh;
      if (!this.chase.init) { this.chase.pos.copy(want); this.chase.init = true; }
      this.chase.pos.x = damp(this.chase.pos.x, want.x, 3, dt);
      this.chase.pos.y = damp(this.chase.pos.y, want.y, 3, dt);
      this.chase.pos.z = damp(this.chase.pos.z, want.z, 3, dt);
      cam.position.copy(this.chase.pos);
      this._occlude('chase', base.x, base.y + 2.2 * s, base.z, terrain, dt);
      const tip = ex.rig.toolTipWorld(_c);
      const look = _a.copy(base).add(_b.set(0, 1.6 * s, 0)).lerp(tip, 0.45);
      cam.lookAt(look);
      this._fov(this.fovOut, 0.15);
      return;
    }
    // orbit
    const o = this.orbit;
    o.yaw -= look.x * 1.2;
    o.pitch = clamp(o.pitch + look.y * 1.2, -0.1, 1.45);
    if (wheel) o.dist = clamp(o.dist * (1 + wheel * 0.1), 3, 90);
    const target = _b.copy(ex.root.position).add(_c.set(0, 1.8 * s, 0));
    // a new machine is framed whole: a mining loader needs twice the room of a mini digger
    if (o.for !== ex) { o.for = ex; o.dist = clamp(7 + 9 * s, 9, 48); }
    if (!o.init) { o.target.copy(target); o.init = true; }
    o.target.lerp(target, 1 - Math.exp(-dt * 6));
    const cp = Math.cos(o.pitch);
    cam.position.set(o.target.x + Math.sin(o.yaw) * cp * o.dist, o.target.y + Math.sin(o.pitch) * o.dist, o.target.z + Math.cos(o.yaw) * cp * o.dist);
    const gh = terrain.heightAt(cam.position.x, cam.position.z) + 0.6;
    if (cam.position.y < gh) cam.position.y = gh;
    this._occlude('orbit', o.target.x, o.target.y, o.target.z, terrain, dt);
    cam.lookAt(o.target);
    this._fov(this.fovOut, 0.2);
    void wrapAngle;
  }

  // The operator's head on the seat. It lags the cab's accelerations a little and settles back:
  // pushed back as the machine pulls away, thrown forward when it stops, a bob over every bump, a
  // lurch when a loaded boom is stopped hard or the bucket lands. Rotations lag a touch too.
  // (sway: 0 = head bolted to the cab, 1 = as felt in a real seat)
  _head(dt, eye, qh) {
    const H = this.head || (this.head = {
      p1: V(), p2: V(), n: 0, d: V(), dv: V(), a: V(), q1: new THREE.Quaternion(), w1: V(), al: V(), r: V(), rv: V(),
      out: { pos: V(), pitch: 0, yaw: 0, roll: 0 },
    });
    const out = H.out, k = this.sway;
    if (!(dt > 0) || dt > 0.1 || k <= 0 || H.p1.distanceToSquared(eye) > 0.25) {
      // a jump (teleport, new machine) or a stall in the frame rate: start over
      H.n = 0; H.d.set(0, 0, 0); H.dv.set(0, 0, 0); H.a.set(0, 0, 0); H.r.set(0, 0, 0); H.rv.set(0, 0, 0); H.w1.set(0, 0, 0); H.al.set(0, 0, 0);
      H.p1.copy(eye); H.p2.copy(eye); H.q1.copy(qh);
      out.pos.set(0, 0, 0); out.pitch = out.yaw = out.roll = 0;
      return out;
    }
    const qi = _q3.copy(qh).invert();
    if (H.n >= 2) {
      // the eye's acceleration, in the cab's frame
      const acc = _d.copy(eye).addScaledVector(H.p1, -2).add(H.p2).multiplyScalar(1 / (dt * dt)).clampLength(0, 30).applyQuaternion(qi);
      H.a.lerp(acc, 0.5);
      // the cab's angular acceleration (cab frame)
      const dq = _q4.copy(qh).multiply(_q5.copy(H.q1).invert());
      if (dq.w < 0) { dq.x = -dq.x; dq.y = -dq.y; dq.z = -dq.z; dq.w = -dq.w; }
      const wv = _f.set(dq.x, dq.y, dq.z).multiplyScalar(2 / dt).applyQuaternion(qi);
      H.al.lerp(_g.subVectors(wv, H.w1).multiplyScalar(1 / dt).clampLength(0, 40), 0.5);
      H.w1.copy(wv);
    } else if (H.n === 1) {
      const dq = _q4.copy(qh).multiply(_q5.copy(H.q1).invert());
      if (dq.w < 0) { dq.x = -dq.x; dq.y = -dq.y; dq.z = -dq.z; dq.w = -dq.w; }
      H.w1.set(dq.x, dq.y, dq.z).multiplyScalar(2 / dt).applyQuaternion(qi);
    }
    H.p2.copy(H.p1); H.p1.copy(eye); H.q1.copy(qh);
    if (H.n < 2) H.n++;
    // head on the neck: a soft spring for moving, a stiffer one for turning
    const w = 2 * Math.PI * 1.6, z = 0.5, wr = 2 * Math.PI * 3, zr = 0.7, n = 3, h = dt / n;
    for (let i = 0; i < n; i++) {
      H.dv.x += (-w * w * H.d.x - 2 * z * w * H.dv.x - k * H.a.x) * h;
      H.dv.y += (-w * w * H.d.y - 2 * z * w * H.dv.y - k * H.a.y) * h;
      H.dv.z += (-w * w * H.d.z - 2 * z * w * H.dv.z - k * H.a.z) * h;
      H.d.addScaledVector(H.dv, h);
      H.rv.x += (-wr * wr * H.r.x - 2 * zr * wr * H.rv.x - 0.3 * k * H.al.x) * h;
      H.rv.y += (-wr * wr * H.r.y - 2 * zr * wr * H.rv.y - 0.3 * k * H.al.y) * h;
      H.rv.z += (-wr * wr * H.r.z - 2 * zr * wr * H.rv.z - 0.3 * k * H.al.z) * h;
      H.r.addScaledVector(H.rv, h);
    }
    const lim = 0.07;
    if (H.d.length() > lim) { H.d.setLength(lim); H.dv.multiplyScalar(0.5); }
    if (H.r.length() > 0.03) { H.r.setLength(0.03); H.rv.multiplyScalar(0.5); }
    out.pos.copy(H.d).applyQuaternion(qh);
    // the neck bends with the head: thrown forward it nods down, thrown sideways it tilts
    out.pitch = H.d.z * 0.45 + H.r.x;
    out.yaw = H.r.y;
    out.roll = -H.d.x * 0.35 + H.r.z;
    return out;
  }

  // f is the vertical field of view on a 16:9 screen; wider screens (phones in landscape) keep
  // the same horizontal view instead of showing more cab roof and floor
  _fov(f, near) {
    const cam = this.cam, ref = 16 / 9;
    if (cam.aspect > ref) f = (2 * Math.atan(Math.tan((f * Math.PI) / 360) * (ref / cam.aspect)) * 180) / Math.PI;
    if (Math.abs(cam.fov - f) > 1e-4 || cam.near !== near) {
      cam.fov = f;
      cam.near = near;
      cam.updateProjectionMatrix();
    }
  }
}
