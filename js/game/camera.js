// Camera rig. The cab camera is rigidly attached to the swinging house (so the world turns
// around you when you swing) and automatically pitches/yaws towards the attachment, the way
// an operator follows the bucket with their eyes. Orbit and chase views for overview.
import * as THREE from 'three';
import { clamp, damp, wrapAngle } from '../core/util.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const _a = V(), _b = V(), _c = V(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');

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
      const tip = ex.rig.toolTipWorld(_b);
      const pin = ex.rig.model.toolPivot.getWorldPosition(_c);
      const tgt = tip.add(pin).multiplyScalar(0.5);
      const dl = tgt.sub(eye).applyQuaternion(_q2.copy(qh).invert());
      const hd = Math.hypot(dl.x, dl.z);
      const pitchT = clamp(Math.atan2(dl.y, Math.max(0.3, hd)) + 0.06, -1.05, 0.38);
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
      _e.set(pitch + Math.sin(this._time * 83) * vib, yaw + Math.sin(this._time * 61 + 1) * vib * 0.6, Math.sin(this._time * 47) * vib * 0.5, 'YXZ');
      cam.quaternion.copy(qh).multiply(_q2.setFromEuler(_e));
      cam.position.copy(eye);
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
