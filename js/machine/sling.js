// The sling a load is hung by, for the crane hooks and the excavator's lifting hook: a painted
// master link sitting in the hook's saddle, and wire-rope legs down to the load's lifting points,
// each finished with a pressed ferrule, a thimble eye and a small latched hook. Four legs to the
// top corners of a compact load, two to a long one (a pipe, a beam, a log). Drawn while a load is
// on the hook; the legs are straight lines, slack or taut, which reads right from the cab.
import * as THREE from 'three';
import * as G from '../gfx/geom.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const DOWN = V(0, -1, 0);
const _q = new THREE.Quaternion(), _p = V(), _d = V(), _o = V(), _f = V();

// where the legs take hold of a load, in its own frame, and how far the hook's saddle sits above
// its top when they're taut at about 40 degrees off the vertical: two legs to a long load (a pipe,
// a beam, a log, a barrier) a little in from each end, four to the corners of anything squarer
// (inside the rim of a round one), and a concrete block straight on its cast-in lifting eye
const ROUND = new Set(['drum', 'ring', 'tyre', 'bale']);
export function slingPoints(pr) {
  const bb = pr.box, cx = (bb.min.x + bb.max.x) / 2, cz = (bb.min.z + bb.max.z) / 2;
  const wx = bb.max.x - bb.min.x, wz = bb.max.z - bb.min.z, y = bb.max.y, type = pr.def && pr.def.type;
  const pts = [];
  let half;
  if (type === 'lego') {
    pts.push(V(cx, y, cz));
    half = 0.25;
  } else if (wx > wz * 1.6 || wz > wx * 1.6) {
    const along = wx > wz, L = Math.max(wx, wz);
    half = L * 0.28;
    for (const f of [-half, half]) pts.push(along ? V(cx + f, y, cz) : V(cx, y, cz + f));
  } else {
    const k = ROUND.has(type) ? 0.3 : 0.42;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) pts.push(V(cx + a * wx * k, y, cz + b * wz * k));
    half = Math.hypot(wx, wz) * k;
  }
  return { pts, h: Math.min(2.8, Math.max(0.6, half * 1.2 + 0.2)), c: V(cx, y, cz) };
}

// a rope for each leg, from the hook's saddle (hookW, in the world) to its lifting point. The legs
// are all one length, as a real sling's are, so the load comes up level under the hook wherever it
// was hooked on: just taut with the saddle sl.h (or minH) over the middle of its top, and longer if
// need be so that none of them is shorter than it is now (none snatches the load as it's hooked on)
export function slingLegs(pr, sl, hookW, minH) {
  const b = pr.body.translation(), r = pr.body.rotation();
  _q.set(r.x, r.y, r.z, r.w);
  let H = Math.max(sl.h, minH);
  const ds = sl.pts.map((p) => {
    const d = Math.hypot(p.x - sl.c.x, p.z - sl.c.z);
    const w = _p.copy(p).applyQuaternion(_q);
    w.x += b.x; w.y += b.y; w.z += b.z;
    const now = w.distanceTo(hookW) + 0.05;
    H = Math.max(H, Math.sqrt(Math.max(0, now * now - d * d)));
    return d;
  });
  return sl.pts.map((p, i) => ({ at: p, len: Math.hypot(H, ds[i]) }));
}

// how far the legs are stretched past their length: > 0 for all of them means the load isn't
// coming with the hook (caught under something)
export function slingStretch(hold, hookW) {
  const pr = hold.prop, b = pr.body.translation(), r = pr.body.rotation();
  _q.set(r.x, r.y, r.z, r.w);
  let m = 1e9;
  for (const l of hold.legs) {
    const w = _p.copy(l.at).applyQuaternion(_q);
    w.x += b.x; w.y += b.y; w.z += b.z;
    m = Math.min(m, w.distanceTo(hookW) - l.len);
  }
  return m;
}

export class Sling {
  // k: size (1 for the cranes; smaller on a small excavator's hook)
  constructor(scene, k = 1) {
    this.scene = scene;
    const steel = new THREE.MeshLambertMaterial({ color: 0x6b6a66 });
    const paint = new THREE.MeshLambertMaterial({ color: 0xd2541e });
    const group = new THREE.Group();
    group.visible = false;
    // the master link: an oval ring hanging across the hook (in the hook's y-z plane)
    const mg = G.torus(0.07 * k, 0.017 * k, 6, 18);
    mg.scale(1, 1.55, 1);
    mg.rotateY(Math.PI / 2);
    this.master = new THREE.Mesh(mg, paint);
    group.add(this.master);
    // the legs: unit length down -y, stretched to fit
    const legGeo = G.cyl(0.012 * k, 1, 6);
    legGeo.translate(0, -0.5, 0);
    // the end of a leg, along +y back up the leg from the bowl of its hook (at the origin)
    const eb = new G.PartBuilder();
    eb.add(G.xf(G.cyl(0.02, 0.07, 8), 0, 0.075, 0), 0x8a8984);
    eb.add(G.xf(G.torus(0.028, 0.009, 5, 12), 0, 0.012, 0, 0, Math.PI / 2, 0), 0x6b6a66);
    const hk = [];
    for (let i = 0; i <= 10; i++) { const a = -0.4 + (i / 10) * 3.5; hk.push(V(Math.sin(a) * 0.035, -0.045 + Math.cos(a) * 0.035, 0)); }
    hk.unshift(V(0, -0.01, 0));
    eb.add(G.tube(hk, 0.011, 16, 6), 0xd2541e);
    eb.add(G.xf(G.box(0.006, 0.05, 0.016), 0.022, -0.03, 0, 0, 0, 0.55), 0xb8b8b0);
    const endGeo = eb.build();
    endGeo.translate(0, 0.08, 0);
    endGeo.scale(k, k, k);
    const endMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.legs = []; this.ends = [];
    for (let i = 0; i < 4; i++) {
      const l = new THREE.Mesh(legGeo, steel);
      l.castShadow = true;
      group.add(l); this.legs.push(l);
      const e = new THREE.Mesh(endGeo, endMat);
      group.add(e); this.ends.push(e);
    }
    this.k = k;
    this.group = group;
    scene.add(group);
  }

  hide() { this.group.visible = false; }

  // saddle: the bottom of the hook's bowl, in the world; quat: the hook's orientation (its bowl
  // in its x-y plane, hanging down -y); hold: the physics hold, with .sling from slingPoints()
  pose(saddle, quat, hold) {
    const g = this.group;
    g.visible = !!(hold && hold.sling);
    if (!g.visible) return;
    const k = this.k, pr = hold.prop;
    _o.set(0, -0.085 * k, 0).applyQuaternion(quat);
    this.master.position.copy(saddle).add(_o);
    this.master.quaternion.copy(quat);
    const foot = _f.set(0, -0.2 * k, 0).applyQuaternion(quat).add(saddle);
    const b = pr.body.translation(), r = pr.body.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    const pts = hold.sling.pts;
    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i], end = this.ends[i];
      leg.visible = end.visible = i < pts.length;
      if (!leg.visible) continue;
      const P = _p.copy(pts[i]).applyQuaternion(_q);
      P.x += b.x; P.y += b.y; P.z += b.z;
      const d = _d.subVectors(P, foot), len = d.length();
      if (len < 1e-4) { leg.visible = end.visible = false; continue; }
      d.multiplyScalar(1 / len);
      // the rope runs into the ferrule just above the little hook
      leg.position.copy(foot);
      leg.scale.set(1, Math.max(0.01, len - 0.16 * k), 1);
      leg.quaternion.setFromUnitVectors(DOWN, d);
      end.position.copy(P);
      end.quaternion.copy(leg.quaternion);
    }
    g.updateMatrixWorld(true);
  }

  dispose() {
    this.scene.remove(this.group);
    const seen = new Set();
    this.group.traverse((o) => {
      if (!o.isMesh) return;
      if (!seen.has(o.geometry)) { seen.add(o.geometry); o.geometry.dispose(); }
      if (!seen.has(o.material)) { seen.add(o.material); o.material.dispose(); }
    });
  }
}
