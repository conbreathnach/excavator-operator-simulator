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
import { mapById } from '../world/maps.js';
import { SitePreview } from './sitePreview.js';

const UP = new THREE.Vector3(0, 1, 0), _pv = new THREE.Vector3();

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
    const yard = (this.yard = new THREE.Mesh(new THREE.CircleGeometry(700, 48), new THREE.MeshLambertMaterial({ map: gravel })));
    yard.rotation.x = -Math.PI / 2;
    yard.receiveShadow = true;
    scene.add(yard);
    const conc = groundTexture2D('concrete', PAL, 256, 12, 4);
    const pad = (this.pad = new THREE.Mesh(new THREE.BoxGeometry(16, 0.12, 16), new THREE.MeshLambertMaterial({ map: conc })));
    pad.position.y = 0.0;
    pad.receiveShadow = true;
    scene.add(pad);
    // expansion joints in the slab
    const jm = new THREE.MeshBasicMaterial({ color: 0x3a3936 });
    this.joints = [];
    for (const a of [-4, 0, 4]) {
      for (const rot of [0, Math.PI / 2]) {
        const j = new THREE.Mesh(new THREE.PlaneGeometry(16, 0.03), jm);
        j.rotation.set(-Math.PI / 2, 0, rot);
        j.position.set(rot ? a : 0, 0.062, rot ? 0 : a);
        scene.add(j);
        this.joints.push(j);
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
    this._lift = 0;
    this._box = new THREE.Box3();
    this.mapId = '';
    this._padOn = true;
    this.garageOn = false;
    this.hall = null;
    this._hallShown = false;
    this.offsetY = 0;
    // the site itself, when the menu asks for it: built from the map and seed, machine at the spawn
    this.quality = opts.quality || 'medium';
    this.siteOn = false;
    this.site = null;
    this._siteWant = null;
    this.place = { x: 0, y: 0, z: 0, yaw: 0 };
    this.onBusy = null;
    this._backdropKey = null;
    this._bindPointer();
  }

  // the backdrop follows the site picked in the menu: its ground, its light and its trees.
  // City and demolition sites keep the concrete pad; the rest park the machine on their own ground.
  setSite(mapId, hours, overcast, seed) {
    const map = mapById(mapId);
    this._siteWant = { mapId: map.id, seed: seed ?? (this._siteWant ? this._siteWant.seed : 'groundwork') };
    this._syncSite();
    // inside the garage the site's light waits until the machine is back outside
    if (this._skySave) { if (hours != null) this._skySave.hours = hours; if (overcast != null) this._skySave.overcast = overcast; }
    if (!this._hallShown) { if (hours != null) this.sky.hours = hours; if (overcast != null) this.sky.overcast = overcast; }
    if (map.id === this.mapId) return;
    this.mapId = map.id;
    const pal = { ...PAL, ...(map.palette || {}) };
    const surf = pal.yard ? 'gravel' : pal.surface || 'gravel';
    const tex = groundTexture2D(surf, pal, 256, 11, surf === 'gravel' ? 420 : 260);
    const mat = this.yard.material;
    if (mat.map) mat.map.dispose();
    mat.map = tex;
    mat.needsUpdate = true;
    const yardLike = !!pal.yard;
    this._padOn = yardLike;
    this.pad.visible = yardLike && !this._hallShown;
    for (const j of this.joints) j.visible = this.pad.visible;
    // the belt of broadleaf trees only where trees would grow
    const trees = !map.snow && (map.grass > 0 || pal.surface === 'forest');
    this.decor.group.traverse((o) => { if (o.isInstancedMesh) o.visible = trees; });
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
      this._placeRoot();
      return;
    }
    this.frame = null;
    this._boomUp = null;
    this._lift = 0;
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
    this._placeRoot();
  }

  // the machine on the yard slab, or on the site's ground where the work starts
  _placeRoot() {
    if (!this.rig) return;
    const p = this.place;
    this.rig.root.position.set(p.x, p.y + (this.site && p === this.site.spot ? 0.02 : 0.06), p.z);
    this.rig.root.rotation.y = p.yaw;
  }

  // lowest point of the attachment (and thumb), in world space
  _toolMinY() {
    const rig = this.rig, box = this._box;
    rig.root.updateMatrixWorld(true);
    box.setFromObject(rig.tool.group);
    if (rig.thumb) box.union(new THREE.Box3().setFromObject(rig.thumb.group));
    return box.isEmpty() ? 1e9 : box.min.y;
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

  // frac > 0 shifts the machine to the left part of the screen (dialog on the right);
  // fy > 0 lifts it, clear of a bar along the bottom
  setOffset(frac, fy = 0) { this.offsetFrac = frac; this.offsetY = fy; }

  // the garage: the machine parked inside a workshop hall instead of out on the yard.
  // Daylight goes soft and even while it is on; the site's own light comes back after.
  setGarage(on) {
    on = !!on;
    if (on === this.garageOn) return;
    this.garageOn = on;
    if (on) {
      this._skySave = { hours: this.sky.hours, overcast: this.sky.overcast };
      if (!this.hall) { this.hall = garageHall(); this.scene.add(this.hall); }
    }
    this._backdropKey = null;
    this._applyBackdrop();
  }

  // the site view (menu step "Obra"): the real site behind the machine once it is built
  setSiteView(on) {
    this.siteOn = !!on;
    this._backdropKey = null;
    this._syncSite();
  }

  _syncSite() {
    if (!this.siteOn || !this._siteWant || this._building) return;
    const w = this._siteWant;
    if (this.site && this.site.key === w.mapId + '|' + w.seed) return;
    this._buildSite();
  }

  // built a step per frame; a newer pick stops the build and starts the next
  async _buildSite() {
    this._building = true;
    if (this.onBusy) this.onBusy(true);
    try {
      while (this.siteOn && this._siteWant && !this._disposed) {
        const w = this._siteWant, key = w.mapId + '|' + w.seed;
        if (this.site && this.site.key === key) break;
        if (this.site) { this.site.dispose(); this.site = null; this._backdropKey = null; }
        const s = new SitePreview(this.scene, this.renderer, this.sky, w.mapId, w.seed, this.quality);
        const stale = () => this._disposed || !this.siteOn || this._siteWant.mapId + '|' + this._siteWant.seed !== key;
        if (!(await s.build(stale))) { s.dispose(); continue; }
        this.site = s;
        this._backdropKey = null;
      }
    } catch (e) { console.warn('site preview', e); }
    this._building = false;
    if (this.onBusy && !this._disposed) this.onBusy(false);
  }

  // which backdrop shows: the garage hall, the site, or the yard
  _applyBackdrop() {
    const F = this.frame;
    const hall = this.garageOn && !(F && F.h > 12); // a tower crane does not fit under a roof
    const site = !hall && this.siteOn && this.site && this.site.ready ? this.site : null;
    const key = (hall ? 'hall' : '') + '|' + (site ? site.key : '');
    if (key === this._backdropKey) return;
    this._backdropKey = key;
    this._hallShown = hall;
    this._siteShown = site;
    if (this.hall) this.hall.visible = hall;
    if (this.site) this.site.setVisible(!!site);
    const yard = !hall && !site;
    this.yard.visible = yard;
    this.decor.group.visible = yard;
    this.pad.visible = yard && this._padOn;
    for (const j of this.joints) j.visible = this.pad.visible;
    if (hall) { this.sky.hours = 12.5; this.sky.overcast = 0.75; }
    else if (this._skySave) { this.sky.hours = this._skySave.hours; this.sky.overcast = this._skySave.overcast; }
    this.place = site ? site.spot : { x: 0, y: 0, z: 0, yaw: 0 };
    this._lift = 0;
    this._placeRoot();
  }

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
      const fBoom = 0.32 + ph * 0.18;
      const stick = mid(a.stickMin, a.stickMax, 0.55 - ph * 0.15);
      const bucket = mid(a.bucketMin, a.bucketMax, kind === 'forks' ? 0.62 : 0.4 + Math.sin(t * 0.5) * 0.12);
      const st = {
        swing: Math.sin(t * 0.13) * 0.18, boom: 0, stick, bucket, offset: 0, blade: 0.25,
        tilt: rig.tilt ? Math.sin(t * 0.6) * 0.35 : 0, rotate: t * 0.4, thumb: 0.4 + ph * 0.6, grip: 0.5 + Math.sin(t * 0.7) * 0.45,
        hammer: 0, augerAngle: t * 2, vibe: 0, rotorAngle: t * 1.5, wheelAngle: t * 0.4, trackL: 0, trackR: 0,
      };
      // keep the attachment in sight, clear of the ground: raise the boom just as much as it takes
      const clear = 0.25 * s + 0.15;
      const lowAt = (lift) => {
        st.boom = mid(a.boomMin, a.boomMax, Math.min(1, Math.max(0, fBoom + this._boomUp * lift)));
        rig.pose(st);
        return this._toolMinY() - this.place.y - clear;
      };
      if (this._boomUp == null) { // which way of the boom range lifts the tool
        this._boomUp = 1;
        const lo = lowAt(-0.2), hi = lowAt(0.2);
        this._boomUp = hi >= lo ? 1 : -1;
      }
      let need = 0;
      if (lowAt(0) < 0) {
        let a0 = 0, a1 = 0.05;
        while (a1 < 0.68 && lowAt(a1) < 0) { a0 = a1; a1 += 0.05; }
        for (let i = 0; i < 6; i++) { const m = (a0 + a1) / 2; if (lowAt(m) < 0) a0 = m; else a1 = m; }
        need = a1;
      }
      // rise at once, settle back slowly
      this._lift = Math.max(need, this._lift - dt * 0.05);
      lowAt(this._lift);
    }
    const F = this.frame;
    this._applyBackdrop();
    if (F && F.h > 12) { // tall cranes: back off and look up at them
      const R = F.r * 1.15 + F.h * 0.55 + 10, H = F.h * 0.32 + 2;
      this._target.set(0, F.h * 0.42, F.cz);
      this.camera.position.set(Math.sin(this.orbit) * R, H, Math.cos(this.orbit) * R + F.cz);
    } else if (F) {
      const [R, H] = this._back(F.r * 1.55 + 4.2, F.h * 0.62 + 1.2, dt);
      this._target.set(0, F.h * 0.38, F.cz);
      this.camera.position.set(Math.sin(this.orbit) * R, H, Math.cos(this.orbit) * R + F.cz);
    } else {
      // far enough back that the raised arm and the attachment stay in the picture
      const [R, H] = this._back(9.6 * s + 5.2, 2.9 * s + 1.6, dt);
      const ty = 1.9 * s + 0.4;
      this._target.set(0, ty, -1.2 * s);
      this.camera.position.set(Math.sin(this.orbit) * R, H, Math.cos(this.orbit) * R - 1.2 * s);
    }
    // on the site: the same view, turned and carried to where the machine stands, above the ground
    const P = this.place;
    if (P.x || P.y || P.z || P.yaw) for (const v of [this._target, this.camera.position]) v.applyAxisAngle(UP, P.yaw).add(_pv.set(P.x, P.y, P.z));
    if (this._siteShown) {
      const cp = this.camera.position, gh = this._siteShown.terrain.heightAt(cp.x, cp.z);
      if (cp.y < gh + 1.5) cp.y = gh + 1.5;
      this._siteShown.update(dt, cp);
    }
    this.camera.lookAt(this._target);
    const w = innerWidth, h = innerHeight;
    if (this.offsetFrac > 0 && w > h) this.camera.setViewOffset(w, h, w * this.offsetFrac, h * this.offsetY, w, h);
    else this.camera.clearViewOffset();
    this.sky.update(dt, this._target);
  }

  // with the panel open only part of the screen shows the machine: step back to keep it whole,
  // easing there; inside the garage stay within its walls
  _back(R, H, dt) {
    const want = this.offsetFrac > 0 && innerWidth > innerHeight ? 1 + this.offsetFrac * 1.8 + this.offsetY * 1.5 : 1;
    this._k = this._k == null ? want : this._k + (want - this._k) * Math.min(1, dt * 3);
    let k = this._k;
    if (this._hallShown) k = Math.min(k, 29 / R);
    return [R * k, H * k];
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
    this._disposed = true;
    if (this.site) { this.site.dispose(); this.site = null; }
    this._disposeRig();
    this.decor.dispose();
    const c = this.renderer.domElement;
    c.removeEventListener('pointerdown', this._down);
    removeEventListener('pointermove', this._move);
    removeEventListener('pointerup', this._up);
    disposeTree(this.scene);
  }
}

// ---------------------------------------------------------------- garage hall
// A steel-framed workshop, 64 m square and 16 m to the roof: concrete floor with painted bays,
// block dado and corrugated cladding, roller doors at the back, roof lights between the trusses.
function stripeTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

function garageHall() {
  const g = new THREE.Group();
  g.name = 'garage';
  const L = 32, HT = 16, FY = 0.06;
  const add = (geo, mat, x, y, z, ry = 0, shadow = false) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.receiveShadow = true;
    m.castShadow = shadow;
    g.add(m);
    return m;
  };
  // floor: sealed concrete, a shade darker than the yard slab
  const ftex = groundTexture2D('concrete', { ...PAL, concrete: [0.5, 0.5, 0.49] }, 256, 31, 12);
  const floor = add(new THREE.PlaneGeometry(2 * L, 2 * L), new THREE.MeshLambertMaterial({ map: ftex }), 0, FY, 0);
  floor.rotation.x = -Math.PI / 2;
  // painted lines: the bay the machine stands in, hatched corners, walkways along the walls
  const yel = new THREE.MeshBasicMaterial({ color: 0xc9971a });
  const line = (x, z, w, d) => { const m = add(new THREE.PlaneGeometry(w, d), yel, x, FY + 0.004, z); m.rotation.x = -Math.PI / 2; m.receiveShadow = false; };
  const bw = 15, bd = 20;
  line(0, -bd / 2, bw, 0.18); line(0, bd / 2, bw, 0.18); line(-bw / 2, 0, 0.18, bd); line(bw / 2, 0, 0.18, bd);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (let i = 0; i < 4; i++) {
    const m = add(new THREE.PlaneGeometry(1.5, 0.14), yel, sx * (bw / 2 - 0.9), FY + 0.004, sz * (bd / 2 - 0.5 - i * 0.55));
    m.rotation.set(-Math.PI / 2, 0, sx * sz * 0.6);
    m.receiveShadow = false;
  }
  for (const s of [-1, 1]) { line(s * (L - 3), 0, 0.14, 2 * L - 6); line(0, s * (L - 3), 2 * L - 6, 0.14); }
  // walls: block dado to 2.4 m, ribbed cladding above
  const clad = stripeTex(256, 64, (x, w, h) => {
    for (let i = 0; i < w; i++) { const v = 0.5 + 0.5 * Math.cos((i / w) * Math.PI * 8); const c = Math.round(150 + v * 40); x.fillStyle = `rgb(${c},${c + 4},${c + 10})`; x.fillRect(i, 0, 1, h); }
  });
  clad.repeat.set(16, 1);
  const block = stripeTex(128, 128, (x, w, h) => {
    x.fillStyle = '#8d8a84'; x.fillRect(0, 0, w, h);
    x.fillStyle = '#6f6c67';
    for (let r = 0; r < 4; r++) { x.fillRect(0, r * 32, w, 2); for (let c = 0; c < 2; c++) x.fillRect(((c * 64 + (r & 1) * 32) % w), r * 32, 2, 32); }
  });
  block.repeat.set(32, 1.2);
  const cladM = new THREE.MeshLambertMaterial({ map: clad, side: THREE.DoubleSide });
  const blockM = new THREE.MeshLambertMaterial({ map: block });
  for (let k = 0; k < 4; k++) {
    const ry = (k * Math.PI) / 2, sx = Math.sin(ry), sz = Math.cos(ry);
    add(new THREE.PlaneGeometry(2 * L, HT - 2.4), cladM, -sx * L, 2.4 + (HT - 2.4) / 2, -sz * L, ry);
    add(new THREE.BoxGeometry(2 * L, 2.4, 0.3), blockM, -sx * (L - 0.15), 1.2, -sz * (L - 0.15), ry);
  }
  // steel frame: columns along every wall, trusses across under the roof
  const steel = new THREE.MeshLambertMaterial({ color: 0x2f4a66 });
  for (let k = 0; k < 4; k++) {
    const ry = (k * Math.PI) / 2, sx = Math.sin(ry), sz = Math.cos(ry);
    for (let a = -L + 8; a <= L - 8; a += 8) add(new THREE.BoxGeometry(0.45, HT, 0.45), steel, -sx * (L - 0.6) + sz * a, HT / 2, -sz * (L - 0.6) - sx * a);
  }
  for (let a = -L + 8; a <= L - 8; a += 8) {
    add(new THREE.BoxGeometry(2 * L, 0.5, 0.35), steel, 0, HT - 0.25, a);
    add(new THREE.BoxGeometry(2 * L, 0.25, 0.25), steel, 0, HT - 2.2, a);
    for (let x = -L + 2; x < L; x += 4) { const d = add(new THREE.BoxGeometry(0.12, 2.3, 0.12), steel, x, HT - 1.2, a); d.rotation.z = (x / 4) & 1 ? 0.5 : -0.5; }
  }
  // roof, with light strips between the trusses
  const roof = add(new THREE.PlaneGeometry(2 * L, 2 * L), new THREE.MeshLambertMaterial({ color: 0x55585c }), 0, HT, 0);
  roof.rotation.x = Math.PI / 2;
  const lamp = new THREE.MeshBasicMaterial({ color: 0xfff1d2 });
  for (let a = -L + 4; a < L; a += 8) for (const x of [-18, -6, 6, 18]) {
    const m = add(new THREE.PlaneGeometry(1.2, 5), lamp, x, HT - 0.55, a);
    m.rotation.x = Math.PI / 2;
  }
  // roller doors in the back wall, framed in hazard yellow
  const slats = stripeTex(64, 128, (x, w, h) => {
    for (let j = 0; j < h; j++) { const v = 0.5 + 0.5 * Math.sin((j / h) * Math.PI * 16); const c = Math.round(105 + v * 35); x.fillStyle = `rgb(${c},${c + 6},${c + 12})`; x.fillRect(0, j, w, 1); }
  });
  slats.repeat.set(1, 6);
  const doorM = new THREE.MeshLambertMaterial({ map: slats });
  const frameM = new THREE.MeshLambertMaterial({ color: 0xd8a218 });
  for (const x of [-12, 12]) {
    add(new THREE.PlaneGeometry(9, 8), doorM, x, 4 + FY, -L + 0.32);
    for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.4, 8.4, 0.4), frameM, x + s * 4.7, 4.2, -L + 0.4);
    add(new THREE.BoxGeometry(9.8, 0.4, 0.4), frameM, x, 8.4, -L + 0.4);
  }
  // workshop kit along the walls: shelving, drums, a tyre stack, pallets, a workbench
  const dark = new THREE.MeshLambertMaterial({ color: 0x3b3d40 });
  const orange = new THREE.MeshLambertMaterial({ color: 0xc8601e });
  const box = new THREE.MeshLambertMaterial({ color: 0x9a7b52 });
  for (const z of [-20, -6, 8]) { // pallet racking on the left wall
    for (const dz of [-2.6, 2.6]) add(new THREE.BoxGeometry(0.15, 6, 0.15), orange, -L + 1.4, 3 + FY, z + dz);
    for (const y of [0.2, 2.1, 4.0]) {
      add(new THREE.BoxGeometry(1.4, 0.12, 5.4), orange, -L + 1.4, y + FY, z);
      for (const dz of [-1.6, 0, 1.6]) if ((z + y * 3 + dz) % 2 !== 0) add(new THREE.BoxGeometry(1.1, 0.9, 1.2), box, -L + 1.4, y + 0.53 + FY, z + dz, 0, true);
    }
  }
  const drum = new THREE.CylinderGeometry(0.3, 0.3, 0.88, 14);
  const drumM = [new THREE.MeshLambertMaterial({ color: 0x2b5fa3 }), new THREE.MeshLambertMaterial({ color: 0xa3302b }), new THREE.MeshLambertMaterial({ color: 0x3c7a3a })];
  [[L - 2, -14], [L - 2.65, -14.2], [L - 2.2, -13.4], [L - 2.9, -13.5], [L - 2, -12.7]].forEach(([x, z], i) => add(drum, drumM[i % 3], x, 0.44 + FY, z, 0, true));
  const tyre = new THREE.TorusGeometry(0.75, 0.32, 10, 24);
  for (let i = 0; i < 4; i++) { const m = add(tyre, dark, L - 2.5, 0.32 + i * 0.62 + FY, 6, 0, true); m.rotation.x = Math.PI / 2; }
  add(new THREE.BoxGeometry(1, 0.9, 4), new THREE.MeshLambertMaterial({ color: 0x4f5a63 }), L - 1.3, 0.45 + FY, 16, 0, true);
  add(new THREE.BoxGeometry(0.9, 1.6, 0.9), new THREE.MeshLambertMaterial({ color: 0xa3302b }), L - 1.3, 0.8 + FY, 19.5, 0, true);
  for (const [x, z] of [[-8, -L + 3], [-6.6, -L + 3], [7, -L + 3.2]]) add(new THREE.BoxGeometry(1.2, 0.15, 1), box, x, 0.08 + FY, z, 0, true);
  return g;
}
