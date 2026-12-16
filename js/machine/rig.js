// Visual rig: assembles the machine model with its coupler / tiltrotator / tool / thumb and
// poses every part (cylinders, links, hoses, tracks) from the joint state.
import * as THREE from 'three';
import { disposeTree } from '../gfx/dispose.js';
import { ArmGeometry } from './linkage.js';
import { buildExcavatorModel } from './excavatorModel.js';
import { buildTool, buildCoupler, buildTiltrotator, buildThumb, toolDims } from './attachments.js';
import { THUMB_CLASSES, canTilt } from './specs.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const rot2 = (p, a) => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) });

export class ExcavatorRig {
  constructor(spec, livery, loadout) {
    this.spec = spec;
    this.livery = livery;
    this.arm = new ArmGeometry(spec);
    this.model = buildExcavatorModel(spec, livery, this.arm);
    this.root = this.model.root;
    this.couplerFrame = new THREE.Group();
    this.couplerFrame.name = 'couplerFrame';
    this.couplerFrame.position.y = this.arm.ps / 2;
    this.model.toolPivot.add(this.couplerFrame);
    this.dims = toolDims(spec, this.arm);
    this._v = [V(), V(), V(), V(), V()];
    this.setLoadout(loadout);
  }

  setLoadout(lo) {
    const spec = this.spec;
    const d = this.dims;
    // dispose previous
    for (const k of ['coupler', 'tilt', 'tool', 'thumb']) {
      const p = this[k];
      if (p && p.group) {
        p.group.parent && p.group.parent.remove(p.group);
        disposeTree(p.group, true);
      }
      this[k] = null;
    }
    this.loadout = { ...lo };
    if (lo.tilt && !canTilt(spec)) this.loadout.tilt = false;
    if (lo.thumb && !THUMB_CLASSES.includes(spec.klass)) this.loadout.thumb = false;
    let mount;
    if (this.loadout.tilt) {
      this.tilt = buildTiltrotator(d, this.livery, { gripper: !!lo.tiltGrip });
      this.couplerFrame.add(this.tilt.group);
      mount = this.tilt.toolMount;
      this.mountOffset = d.t1 + d.t2;
    } else {
      this.coupler = buildCoupler(d, this.livery);
      this.couplerFrame.add(this.coupler.group);
      mount = new THREE.Group();
      mount.position.z = -d.cH;
      this.coupler.group.add(mount);
      this.mountOffset = d.cH;
    }
    this.toolMount = mount;
    this.tool = buildTool(this.loadout, spec, this.arm, this.livery);
    mount.add(this.tool.group);
    if (this.loadout.thumb) {
      const reach = (this.mountOffset + Math.min(this.tool.R, spec.bucketR * 1.1)) * 0.78 + 0.1 * this.arm.lk;
      this.thumb = buildThumb(spec, this.arm, d, this.livery, reach);
      this.model.stick.group.add(this.thumb.group);
    }
    this.root.updateMatrixWorld(true);
  }

  // all colliders / probes from machine parts + attachments
  attachmentParts() {
    return [this.coupler, this.tilt, this.tool, this.thumb].filter(Boolean);
  }

  pose(st) {
    const m = this.model, arm = this.arm, s = this.spec.s;
    m.houseG.rotation.y = st.swing;
    if (this.spec.boom.swing) m.house.boomBase.rotation.y = st.offset || 0;
    m.boomPivot.rotation.x = st.boom;
    m.stickPivot.rotation.x = st.stick;
    m.toolPivot.rotation.x = st.bucket;
    // boom cylinder (in boomBase frame)
    const F = m.house.F;
    const F2 = { x: -F.z, y: F.y };
    const bc = arm.boomCyl(st.boom);
    const a2 = { x: F2.x + bc.base.x, y: F2.y + bc.base.y }, b2 = { x: F2.x + bc.rod.x, y: F2.y + bc.rod.y };
    m.boomCyl.set(a2, b2, bc.len);
    const sc = arm.stickCyl(st.stick);
    m.stickCyl.set(sc.base, sc.rod, sc.len);
    const bl = arm.bucketLink(st.bucket);
    if (bl.ok) {
      m.bucketCyl.set(arm.G, bl.J, bl.len);
      m.idler.position.set(0, arm.Q.y, -arm.Q.x);
      m.idler.rotation.x = Math.atan2(bl.J.y - arm.Q.y, bl.J.x - arm.Q.x);
      m.power.position.set(0, bl.J.y, -bl.J.x);
      m.power.rotation.x = Math.atan2(bl.K.y - bl.J.y, bl.K.x - bl.J.x);
    }
    // blade
    if (m.blade) {
      m.blade.pivot.rotation.x = st.blade || 0;
      m.blade.pivot.updateMatrix();
      const rodP = this._v[0].copy(m.blade.cylRodLocal).applyMatrix4(m.blade.pivot.matrix);
      const base = m.blade.cylBase;
      const a = { x: -base.z, y: base.y }, b = { x: -rodP.z, y: rodP.y };
      m.bladeCyl.set(a, b, Math.hypot(b.x - a.x, b.y - a.y));
    }
    // boom swing cylinder (offset booms): from the house side to the swing bracket
    if (m.swingCyl) {
      const bb = m.house.boomBase;
      const pivotLocal = this._v[1].set(0.18 * s, 0.25 * s, 0.05 * s);
      bb.updateMatrix();
      const end = pivotLocal.applyMatrix4(bb.matrix);
      const base = this._v[2].set(0.32 * s, 0.25 * s, bb.position.z + 0.75 * s);
      const g = m.swingCyl.group;
      g.position.copy(base);
      const dir = this._v[3].subVectors(end, base);
      const L = dir.length();
      g.quaternion.setFromUnitVectors(V(0, 0, -1), dir.normalize());
      m.swingCyl.rodGrp.position.z = -L;
    }
    // tiltrotator / tool animation
    if (this.tilt) this.tilt.set(st.tilt || 0, st.rotate || 0, st.tgrip || 0);
    const tool = this.tool;
    if (tool.kind === 'grapple') tool.set(st.grip ?? 0.6, this.tilt ? 0 : st.rotate || 0);
    if (tool.saw) tool.setSaw(st.saw || 0);
    if (tool.kind === 'breaker') tool.chisel.position.z = tool.meta.chiselRest + (st.hammer || 0) * tool.meta.stroke;
    if (tool.kind === 'auger') tool.spin.rotation.z = st.augerAngle || 0;
    if (tool.kind === 'compactor') tool.vib.position.x = (st.vibe || 0) * 0.004;
    if (tool.rotor) tool.rotor.rotation.x = st.rotorAngle || 0;
    if (tool.wheel) tool.wheel.rotation.x = st.wheelAngle || 0;
    if (this.thumb) this.thumb.set(st.thumb || 0);
    // tracks
    m.track.update(st.trackL || 0, st.trackR || 0);
    if (m.track.setSteer) m.track.setSteer(st.steer || 0);
    if (m.outriggers) m.outriggers.set(st.outrig || 0);
    // joysticks / levers / pedals in the cab
    const cab = m.cab;
    if (cab.joys) {
      cab.joys[0].rotation.set(-(st.leverL?.y || 0) * 0.3, 0, -(st.leverL?.x || 0) * 0.3);
      cab.joys[1].rotation.set(-(st.leverR?.y || 0) * 0.3, 0, -(st.leverR?.x || 0) * 0.3);
      cab.travel[0].rotation.x = -0.15 - (st.pedalL || 0) * 0.3;
      cab.travel[1].rotation.x = -0.15 - (st.pedalR || 0) * 0.3;
    }
    this.root.updateMatrixWorld(true);
    // hanging tools: keep the hang group pointing down (world)
    if (tool.hangs) this._hang(tool.hang, st);
    this._hoses();
  }

  _hang(hang, st) {
    // orient the hang group so its -Z axis points straight down in world space
    const parent = hang.parent;
    const inv = this._q || (this._q = new THREE.Quaternion());
    parent.getWorldQuaternion(inv).invert();
    const down = this._v[4];
    if (st.hangDir) down.copy(st.hangDir); else down.set(0, -1, 0);
    down.applyQuaternion(inv).normalize();
    hang.quaternion.setFromUnitVectors(V(0, 0, -1), down);
    hang.updateMatrixWorld(true);
  }

  _hoses() {
    const m = this.model, s = this.spec.s, arm = this.arm;
    const boomG = m.boom.group, stickG = m.stick.group, root = this.root;
    const u = arm.Lb - 0.45 * s;
    const top = m.boom.top;
    const iT = Math.min(top.length - 1, Math.round((u / arm.Lb) * (top.length - 1)));
    const a = this._v[0].set(arm.stickW / 2 + 0.03 * s, top[iT][1] + 0.03 * s, -top[iT][0]);
    boomG.localToWorld(a); root.worldToLocal(a);
    const ta = this._v[1].set(0, -0.15, -1).transformDirection(boomG.matrixWorld);
    root.worldToLocal(ta.add(root.getWorldPosition(this._v[4]))).normalize();
    const b = this._v[2].set(arm.stickW / 2 + 0.03 * s, 0.05 * s, 0.2 * s);
    stickG.localToWorld(b); root.worldToLocal(b);
    const tb = this._v[3].set(0, 0.2, 1).transformDirection(stickG.matrixWorld);
    root.worldToLocal(tb.add(root.getWorldPosition(this._v[4]))).normalize();
    const side = new THREE.Vector3(1, 0, 0).transformDirection(boomG.matrixWorld);
    root.worldToLocal(side.add(root.getWorldPosition(this._v[4]))).normalize();
    m.hose.update(a, ta, b, tb, side);
  }

  // world positions helpers
  toolTipWorld(out) {
    const t = this.tool;
    if (t.meta && t.meta.tip) out.set(0, t.meta.tip[1], -t.meta.tip[0]);
    else out.set(0, 0, -t.R);
    if (t.hangs && t.meta.tipLocal) return t.spin.localToWorld(out.copy(t.meta.tipLocal));
    if (t.hangs && t.meta.faceLocal) return t.hang.localToWorld(out.copy(t.meta.faceLocal));
    return t.group.localToWorld(out);
  }
}
