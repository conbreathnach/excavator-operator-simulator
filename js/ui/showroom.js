// Menu backdrop: the selected machine parked on a dealer's yard, slowly orbited by the camera.
// Doubles as the live preview while choosing machine, livery and attachments.
import * as THREE from 'three';
import { disposeTree } from '../gfx/dispose.js';
import { Sky } from '../gfx/sky.js';
import { groundTexture2D } from '../gfx/textures.js';
import { ExcavatorRig } from '../machine/rig.js';
import { buildVehicleModel } from '../machine/vehicleModel.js';
import { vehicleQ } from '../machine/vehicle.js';
import { machineById, LIVERIES, configureSpec } from '../machine/specs.js';
import { yardDecor } from '../world/scenery.js';

const PAL = {
  rock: [0.52, 0.5, 0.47], dirt: [0.36, 0.3, 0.22], dirtDark: [0.26, 0.21, 0.15], fines: [0.5, 0.47, 0.42],
  concrete: [0.62, 0.61, 0.58],
};

export class Showroom {
  constructor(renderer, opts = {}) {
    this.renderer = renderer;
    const scene = (this.scene = new THREE.Scene());
    this.camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 0.1, 2000);
    this.sky = new Sky(scene, renderer, { hours: opts.hours ?? 15.6, shadows: opts.shadows || 'medium' });
    this.sky.overcast = 0.12;
    this.sky.fogNear = 50;
    this.sky.fogFar = 330;
    // yard: concrete pad in a gravel yard, offices and containers behind
    const gravel = groundTexture2D('gravel', PAL, 256, 11, 420);
    const yard = new THREE.Mesh(new THREE.CircleGeometry(700, 48), new THREE.MeshLambertMaterial({ map: gravel }));
    yard.rotation.x = -Math.PI / 2;
    yard.receiveShadow = true;
    scene.add(yard);
    const conc = groundTexture2D('concrete', PAL, 256, 12, 4);
    const pad = new THREE.Mesh(new THREE.BoxGeometry(16, 0.12, 16), new THREE.MeshLambertMaterial({ map: conc }));
    pad.position.y = 0.0;
    pad.receiveShadow = true;
    scene.add(pad);
    // expansion joints in the slab
    const jm = new THREE.MeshBasicMaterial({ color: 0x3a3936 });
    for (const a of [-4, 0, 4]) {
      for (const rot of [0, Math.PI / 2]) {
        const j = new THREE.Mesh(new THREE.PlaneGeometry(16, 0.03), jm);
        j.rotation.set(-Math.PI / 2, 0, rot);
        j.position.set(rot ? a : 0, 0.062, rot ? 0 : a);
        scene.add(j);
      }
    }
    this.decor = yardDecor(scene);
    this.rig = null;
    this.key = '';
    this.t = 0;
    this.orbit = 0.65;
    this.drag = null;
    this.offsetFrac = 0;
    this._target = new THREE.Vector3();
    this._bindPointer();
  }

  _bindPointer() {
    const c = this.renderer.domElement;
    this._down = (e) => { if (this.active) this.drag = { x: e.clientX, o: this.orbit }; };
    this._move = (e) => { if (this.drag) { this.orbit = this.drag.o - (e.clientX - this.drag.x) * 0.006; this._idle = 0; } };
    this._up = () => { this.drag = null; };
    c.addEventListener('pointerdown', this._down);
    addEventListener('pointermove', this._move);
    addEventListener('pointerup', this._up);
  }

  setMachine(machineId, liveryId, loadout) {
    const key = JSON.stringify([machineId, liveryId, loadout]);
    if (key === this.key) return;
    this.key = key;
    const spec = configureSpec(machineById(machineId), loadout);
    const liv = LIVERIES.find((l) => l.id === liveryId) || LIVERIES[0];
    const prevSpec = this.spec;
    if (spec.tools) { // loaders, dozers, haulers, cranes: their own model, no excavator rig
      this._disposeRig();
      const m = buildVehicleModel(spec, liv, loadout);
      const { q, lim } = vehicleQ(spec);
      m.root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      if (m.impl && m.impl.pose) m.impl.pose(q);
      m.root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(m.root), size = box.getSize(new THREE.Vector3());
      this.rig = { root: m.root, veh: m, q, lim, q0: { ...q } };
      // frame the whole machine: a tower crane needs the camera well back
      this.frame = { r: Math.max(size.x, size.z) * 0.5, h: size.y, cz: (box.min.z + box.max.z) / 2 };
      this.scene.add(m.root);
      this.spec = spec;
      this.liv = liv;
      m.root.position.set(0, 0.06, 0);
      return;
    }
    this.frame = null;
    if (this.rig && this.rig.veh) this._disposeRig();
    if (this.rig && prevSpec && prevSpec.id === spec.id && this.liv === liv && JSON.stringify(prevSpec.config) === JSON.stringify(spec.config)) {
      this.rig.setLoadout(loadout);
    } else {
      this._disposeRig();
      this.rig = new ExcavatorRig(spec, liv, loadout);
      this.rig.root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      this.scene.add(this.rig.root);
    }
    this.rig.tool.group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    if (this.rig.thumb) this.rig.thumb.group.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    this.spec = spec;
    this.liv = liv;
    this.rig.root.position.set(0, 0.06, 0);
  }

  _disposeRig() {
    if (!this.rig) return;
    this.scene.remove(this.rig.root);
    disposeTree(this.rig.root, true);
    this.rig = null;
  }

  resize() {
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
  }

  // frac > 0 shifts the machine to the left part of the screen (dialog on the right)
  setOffset(frac) { this.offsetFrac = frac; }

  update(dt) {
    this.t += dt;
    const rig = this.rig, s = this.spec ? this.spec.s : 1;
    this._idle = (this._idle || 0) + dt;
    if (!this.drag && this._idle > 2) this.orbit += dt * 0.09;
    if (rig && rig.veh) this._poseVehicle(rig, this.t);
    else if (rig) {
      const a = rig.arm, t = this.t;
      const mid = (lo, hi, f) => lo + (hi - lo) * f;
      const kind = rig.tool.kind;
      // slow "showing off" cycle: boom up, stick in, curl
      const ph = Math.sin(t * 0.35) * 0.5 + 0.5;
      const boom = mid(a.boomMin, a.boomMax, 0.32 + ph * 0.18);
      const stick = mid(a.stickMin, a.stickMax, 0.55 - ph * 0.15);
      const bucket = mid(a.bucketMin, a.bucketMax, kind === 'forks' ? 0.62 : 0.4 + Math.sin(t * 0.5) * 0.12);
      rig.pose({
        swing: Math.sin(t * 0.13) * 0.18, boom, stick, bucket, offset: 0, blade: 0.25,
        tilt: rig.tilt ? Math.sin(t * 0.6) * 0.35 : 0, rotate: t * 0.4, thumb: 0.4 + ph * 0.6, grip: 0.5 + Math.sin(t * 0.7) * 0.45,
        hammer: 0, augerAngle: t * 2, vibe: 0, rotorAngle: t * 1.5, wheelAngle: t * 0.4, trackL: 0, trackR: 0,
      });
    }
    const F = this.frame;
    if (F && F.h > 12) { // tall cranes: back off and look up at them
      const R = F.r * 1.15 + F.h * 0.55 + 10, H = F.h * 0.32 + 2;
      this._target.set(0, F.h * 0.42, F.cz);
      this.camera.position.set(Math.sin(this.orbit) * R, H, Math.cos(this.orbit) * R + F.cz);
    } else if (F) {
      const R = F.r * 1.55 + 4.2, H = F.h * 0.62 + 1.2;
      this._target.set(0, F.h * 0.38, F.cz);
      this.camera.position.set(Math.sin(this.orbit) * R, H, Math.cos(this.orbit) * R + F.cz);
    } else {
      const R = 7.5 * s + 4.2, H = 2.4 * s + 1.4;
      const ty = 1.35 * s + 0.3;
      this._target.set(0, ty, -1.2 * s);
      this.camera.position.set(Math.sin(this.orbit) * R, H, Math.cos(this.orbit) * R - 1.2 * s);
    }
    this.camera.lookAt(this._target);
    const w = innerWidth, h = innerHeight;
    if (this.offsetFrac > 0 && w > h) this.camera.setViewOffset(w, h, w * this.offsetFrac, 0, w, h);
    else this.camera.clearViewOffset();
    this.sky.update(dt, this._target);
  }

  // a slow showing-off cycle for the other machines: arms up and down, blades, bodies and booms
  _poseVehicle(rig, t) {
    const { q, lim, q0 } = rig, m = rig.veh, k = this.spec.kind;
    const ph = Math.sin(t * 0.35) * 0.5 + 0.5;
    const mid = (r, f) => r[0] + (r[1] - r[0]) * f;
    Object.assign(q, q0);
    if (k === 'loader' || k === 'tele') { q.lift = mid(lim.lift, 0.05 + ph * 0.45); q.tilt = mid(lim.tilt, 0.55 + Math.sin(t * 0.5) * 0.12); if (lim.ext) q.ext = mid(lim.ext, ph * 0.35); }
    else if (k === 'forklift') { q.lift = mid(lim.lift, ph * 0.4); q.tilt = mid(lim.tilt, 0.6); }
    else if (k === 'dozer') { q.blade = mid(lim.blade, 0.45 + ph * 0.2); q.btilt = Math.sin(t * 0.3) * lim.btilt[1] * 0.4; q.ripper = ph * 0.4; }
    else if (k === 'grader') { q.brot = Math.sin(t * 0.25) * lim.brot[1] * 0.7; q.bshift = Math.sin(t * 0.4) * lim.bshift[1] * 0.6; }
    else if (k === 'dump') q.tip = mid(lim.tip, Math.max(0, Math.sin(t * 0.3)) * 0.7);
    else if (k === 'crane') { q.luff = mid(lim.luff, 0.1 + ph * 0.25); q.slew = Math.sin(t * 0.13) * 0.3; }
    else if (k === 'tower') { q.slew = t * 0.05; q.trolley = mid(lim.trolley, 0.3 + ph * 0.4); }
    if (m.impl && m.impl.pose) m.impl.pose(q);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this._disposeRig();
    this.decor.dispose();
    const c = this.renderer.domElement;
    c.removeEventListener('pointerdown', this._down);
    removeEventListener('pointermove', this._move);
    removeEventListener('pointerup', this._up);
    disposeTree(this.scene);
  }
}
