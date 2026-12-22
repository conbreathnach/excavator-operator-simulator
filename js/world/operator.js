// The operator of the machine being driven: seated where its cab camera sits, hands on the levers or the
// wheel, eyes on the work. Seen whole from outside; from the seat, looking down, only the arms, lap and boots.
import * as THREE from 'three';
import * as W from './person.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();

export class Operator {
  constructor(game) {
    this.g = game;
    this.time = 0;
    this.P = W.buildPerson({ seed: 12, vest: 0xd9f01e, hat: 0xf2f2ee, muffs: false, dirty: 0.3 });
    this.P.mesh.castShadow = false; // the cab's own shadow covers it
    // the cab's frame, followed from outside it: machines come and go
    this.seat = new THREE.Group();
    this.seat.matrixAutoUpdate = false;
    this.seat.add(this.P.mesh);
    game.scene.add(this.seat);
    this.lev = { R: new THREE.Vector3(), L: new THREE.Vector3() };
    this.rim = [0, 0, 0, 0.17];
    this.cab = null;
  }

  // the cab in use, and the frame its seat is drawn in
  _cab() {
    const ex = this.g.ex;
    if (!ex.isVehicle) { const m = ex.rig.model; return { cab: m.cab, eye: m.eye, frame: m.house.group }; }
    const c = ex.craneMode && ex.model.cab2 ? ex.model.cab2 : ex.model.cab;
    return c ? { cab: c, eye: c.eye, frame: c.group } : null;
  }

  update(dt) {
    const g = this.g, ex = g.ex, P = this.P, C = this._cab();
    this.time += dt;
    if (!C || !C.cab || !C.eye || !C.cab.box) { this.seat.visible = false; return; }
    const inside = g.camRig.mode === 'cab', cam = g.camera;
    // from the seat only a look down shows any of it; from far away none
    if (inside) this.seat.visible = g.settings.quality !== 'low' && _a.set(0, 0, -1).applyQuaternion(_q.copy(C.frame.getWorldQuaternion(_q).invert()).multiply(cam.quaternion)).y < -Math.sin(Math.max(0.1, 0.96 - (cam.fov * Math.PI) / 360));
    else this.seat.visible = cam.position.distanceToSquared(ex.p) < 90 * 90;
    if (!this.seat.visible) { this.cab = null; return; }
    this.seat.matrix.copy(C.frame.matrixWorld);
    const fresh = this.cab !== C.cab, m = P.mesh, floor = C.cab.box.yf;
    this.cab = C.cab;
    const sit = (C.eye.y - 0.665 - floor) / m.scale.y;
    m.position.set(C.eye.x, floor, C.eye.z + 0.115);
    // the hands go where the levers are, leaning with them
    const J = C.cab.joys || [], two = J.length > 1, steer = C.cab.rim && !two;
    const grip = (j, out, side) => {
      out.set(-side * 0.024, 0.115, 0.014).applyQuaternion(j.quaternion).add(j.position).sub(m.position);
      return out.set(out.x / m.scale.x, out.y / m.scale.y, out.z / m.scale.z);
    };
    let wheel = null;
    const L = { R: null, L: null };
    if (two) { L.L = grip(J[0], this.lev.L, -1); L.R = grip(J[1], this.lev.R, 1); } else if (steer) {
      const r = C.cab.rim, k = ex.kind;
      wheel = this.rim;
      wheel[0] = (r.x - m.position.x) / m.scale.x; wheel[1] = (r.y + 0.015 - floor) / m.scale.y; wheel[2] = (r.z - m.position.z) / m.scale.z;
      if (J[0] && k !== 'dump' && k !== 'roller' && !(k === 'crane' && !ex.craneMode)) L.R = grip(J[0], this.lev.R, 1);
    } else if (J[0]) L.R = grip(J[0], this.lev.R, 1);
    W.poseSeated(P, this.time, sit, wheel, steer ? clamp((ex.q && ex.q.steer) || 0, -1, 1) * 0.9 : 0, L);
    // eyes on the tool, or down the road
    const t = ex.camTarget ? ex.camTarget(_b) : null;
    if (t) _b.copy(t); else ex.rig.toolTipWorld(_b);
    _b.applyMatrix4(_m.copy(C.frame.matrixWorld).invert()).sub(C.eye);
    const T = P.T, d = Math.hypot(_b.x, _b.z);
    T.head.y = clamp(Math.atan2(-_b.x, -_b.z), -1.1, 1.1) * 0.8 + Math.sin(this.time * 0.6) * 0.03;
    T.head.x = clamp(-Math.atan2(_b.y, d), -0.35, 0.75) * 0.75;
    T.spine.x += 0.05 + T.head.x * 0.08;
    // feet work the pedals
    const s = ex.st || {};
    T.anL.x = clamp(s.pedalL || 0, -1, 1) * 0.16; T.anR.x = clamp(s.pedalR || 0, -1, 1) * 0.16;
    W.settle(P, fresh ? 0 : dt || 1e-4, 16);
    P.B.head.scale.setScalar(inside ? 1e-3 : 1);
  }

  dispose() {
    W.disposePerson(this.P);
    this.seat.removeFromParent();
  }
}
