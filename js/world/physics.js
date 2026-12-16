// Rigid-body physics for the loose things on site (pallets, pipes, logs, boulders, cones, drums...)
// using Rapier. The ground under each object is a heightfield chunk rebuilt when it is dug;
// buildings, trunks and boulders are fixed shapes; the machine's parts are kinematic bodies that
// follow the simulated excavator, and the contact forces on them go back into its base and
// hydraulics. Grapples and thumbs lock what they squeeze; things float in water if they are light.
import * as THREE from 'three';
import * as RAPIER from 'rapier';

const G_PROP = 0x0001, G_MACHINE = 0x0002, G_WORLD = 0x0004, G_GROUND = 0x0008;
const groups = (member, filter) => ((member & 0xffff) << 16) | (filter & 0xffff);
const GROUPS_PROP = groups(G_PROP, G_PROP | G_MACHINE | G_WORLD);
const GROUPS_HELD = groups(G_PROP, G_PROP | G_WORLD);
const GROUPS_MACHINE = groups(G_MACHINE, G_PROP);
const GROUPS_WORLD = groups(G_WORLD, G_PROP);
const GROUPS_TERRAIN = groups(G_WORLD | G_GROUND, G_PROP);
// soft parts (a tree's crown) rest on the ground but pass through the machine, buildings and other props
const GROUPS_SOFT = groups(G_PROP, G_GROUND);
// a query that meets every prop shape (soft ones too) and nothing else
const QUERY_PROPS = groups(G_MACHINE | G_GROUND, G_PROP);
// buried in the soil: out of the ground's (and lorries') reach, still met by the machine and props
const GROUPS_SUNK = groups(G_PROP, G_PROP | G_MACHINE);
const GROUPS_SUNK_SOFT = groups(G_PROP, 0);
const CHAIN = ['swing', 'boom', 'stick', 'bucket'];

const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _v = new THREE.Vector3(), _w = new THREE.Vector3();
const _qi = new THREE.Quaternion();

let rapierReady = null;
export function loadRapier() {
  if (!rapierReady) rapierReady = RAPIER.init().then(() => RAPIER);
  return rapierReady;
}

export class Physics {
  constructor(env) {
    this.env = env;
    this.t = env.terrain;
    const world = (this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 }));
    world.timestep = 1 / 60;
    world.integrationParameters.numSolverIterations = 6;
    this.events = new RAPIER.EventQueue(true);
    this.chunks = new Map(); // terrain chunk key -> { collider, t }
    this.dirty = this.t.subscribe();
    this.props = [];
    this.byCollider = new Map(); // collider handle -> prop or machine part
    this.parts = [];
    this.machineForces = [];
    this.holds = [];
    this.sunk = new Set(); // props buried in the soil
    this.toolLoad = { mass: 0, n: 0, label: '' }; // what the attachment carries (kg), for the HUD
    this.time = 0;
    this._chunkTimer = 0;
    this._dirtyTimer = 0;
    this.stats = { bodies: 0, awake: 0, chunks: 0, ms: 0 };
    if (env.statics) this._addStatics(env.statics);
  }

  // ------------------------------------------------------------------ fixed world
  _addStatics(st) {
    const body = (this._staticBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed()));
    for (const c of st.items) c._col = this.world.createCollider(staticDesc(c), body);
  }

  // a fixed shape that has changed size (a tree cut down to a stump)
  refreshStatic(it) {
    if (it._col) this.world.removeCollider(it._col, true);
    it._col = it.gone ? null : this.world.createCollider(staticDesc(it), this._staticBody);
    this.wakeNear(it.x, it.z, 3);
  }

  // a fixed shape that has gone (a felled tree): whatever leaned on it wakes up
  removeStatic(it) {
    if (!it._col) return;
    this.world.removeCollider(it._col, true);
    it._col = null;
    for (const pr of this.props) {
      if (pr.sunk) continue;
      const p = pr.body.translation();
      if (Math.abs(p.x - it.x) < pr.radius + 3 && Math.abs(p.z - it.z) < pr.radius + 3) pr.body.wakeUp();
    }
  }

  // demolition: the fixed boxes of a standing building element, turned any way
  // (list: [{x, y, z, hx, hy, hz, q}]); tag goes in byCollider for the contact events
  addFixedBoxes(list, tag) {
    if (!this._staticBody) this._staticBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    return list.map((b) => {
      const d = RAPIER.ColliderDesc.cuboid(b.hx, b.hy, b.hz).setTranslation(b.x, b.y, b.z)
        .setRotation({ x: b.q.x, y: b.q.y, z: b.q.z, w: b.q.w }).setCollisionGroups(GROUPS_WORLD).setFriction(0.7);
      const c = this.world.createCollider(d, this._staticBody);
      if (tag) this.byCollider.set(c.handle, tag);
      return c;
    });
  }

  removeFixed(c) {
    this.byCollider.delete(c.handle);
    this.world.removeCollider(c, false);
  }

  // report the forces on a prop's colliders over thr (N) as contact events (demolition pieces
  // landing on what still stands)
  forceEvents(prop, thr) {
    for (const c of prop.colliders) {
      c.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);
      c.setContactForceEventThreshold(thr);
    }
  }

  // wake whatever rests within r of a point (the machine was lifted away from it)
  wakeNear(x, z, r) {
    for (const pr of this.props) {
      if (pr.sunk) continue;
      const p = pr.body.translation();
      if (Math.abs(p.x - x) < r + pr.radius && Math.abs(p.z - z) < r + pr.radius) pr.body.wakeUp();
    }
  }

  // does a loose object (soft crowns included) overlap a box turned by yaw about Y? Used to find
  // room to set the machine down.
  propsInBox(x, y, z, hx, hy, hz, yaw) {
    let hit = false;
    this.world.intersectionsWithShape({ x, y, z }, { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, new RAPIER.Cuboid(hx, hy, hz),
      () => { hit = true; return false; }, undefined, QUERY_PROPS);
    return hit;
  }

  // the machine jumped (set down by the recovery crane): its kinematic bodies move straight there
  // instead of sweeping across the site and through everything in between
  // the machine jumped (recovery, loading): its kinematic bodies follow at once and nothing
  // they were touching before keeps pushing on it
  teleportMachine() {
    for (const p of this.parts) { p.last.set(1e9, 1e9, 1e9); p.fs.set(0, 0, 0); p.fRaw.set(0, 0, 0); }
    this.machineForces.length = 0;
  }

  _chunkCollider(key) {
    const t = this.t, n = t.chunksPerSide, c = t.chunk, W = t.N + 1;
    const ci = key % n, cj = (key / n) | 0, i0 = ci * c, j0 = cj * c;
    const heights = new Float32Array((c + 1) * (c + 1));
    for (let ix = 0; ix <= c; ix++) for (let iz = 0; iz <= c; iz++) heights[iz + ix * (c + 1)] = t.h[(j0 + iz) * W + i0 + ix];
    const size = c * t.cell;
    const d = RAPIER.ColliderDesc.heightfield(c, c, heights, { x: size, y: 1, z: size }, RAPIER.HeightFieldFlags.FIX_INTERNAL_EDGES)
      .setTranslation(t.wx(i0) + size / 2, 0, t.wz(j0) + size / 2)
      .setCollisionGroups(GROUPS_TERRAIN).setFriction(0.8);
    return this.world.createCollider(d);
  }

  _ensureChunk(key) {
    let ch = this.chunks.get(key);
    if (!ch) { ch = { collider: this._chunkCollider(key), t: this.time }; this.chunks.set(key, ch); }
    ch.t = this.time;
    return ch;
  }

  _chunkKeysAround(x, z, r, out) {
    const t = this.t, n = t.chunksPerSide, c = t.chunk;
    const ci0 = Math.max(0, Math.floor(t.gx(x - r) / c)), ci1 = Math.min(n - 1, Math.floor(t.gx(x + r) / c));
    const cj0 = Math.max(0, Math.floor(t.gz(z - r) / c)), cj1 = Math.min(n - 1, Math.floor(t.gz(z + r) / c));
    for (let cj = cj0; cj <= cj1; cj++) for (let ci = ci0; ci <= ci1; ci++) out.add(cj * n + ci);
  }

  _updateChunks(dt) {
    // rebuild dug chunks (throttled) and wake whatever rests on them
    this._dirtyTimer += dt;
    if (this.dirty.size && this._dirtyTimer > 0.15) {
      this._dirtyTimer = 0;
      const done = this._done || (this._done = []);
      done.length = 0;
      for (const key of this.dirty) {
        const ch = this.chunks.get(key);
        if (!ch) continue;
        this.world.removeCollider(ch.collider, false);
        ch.collider = this._chunkCollider(key);
        done.push(key);
      }
      this.dirty.clear();
      if (done.length) this._afterDig(done);
    }
    // keep ground under every object, drop chunks nothing has used for a while
    this._chunkTimer += dt;
    if (this._chunkTimer < 0.25) return;
    this._chunkTimer = 0;
    this._recordBeds();
    const need = this._need || (this._need = new Set());
    need.clear();
    for (const pr of this.props) {
      const p = pr.body.translation();
      this._chunkKeysAround(p.x, p.z, pr.radius + 1.5, need);
    }
    for (const key of need) this._ensureChunk(key);
    for (const [key, ch] of this.chunks) {
      if (!need.has(key) && this.time - ch.t > 5) { this.world.removeCollider(ch.collider, false); this.chunks.delete(key); }
    }
    this.stats.chunks = this.chunks.size;
  }

  // Every step, for moving props only: ground must exist under them (a dropped or flung prop can outrun
  // the 0.25 s refresh) and anything that still tunnelled below the surface is put back on top.
  _guardProps() {
    const t = this.t, n = t.chunksPerSide, c = t.chunk, half = (t.N / 2) * t.cell - 1;
    const keys = this._gKeys || (this._gKeys = new Set());
    for (const pr of this.props) {
      const b = pr.body;
      if (b.isSleeping() || pr.sunk) continue;
      const p = b.translation();
      const ci = Math.floor(t.gx(p.x) / c), cj = Math.floor(t.gz(p.z) / c);
      if (ci >= 0 && cj >= 0 && ci < n && cj < n && !this.chunks.has(cj * n + ci)) {
        keys.clear();
        this._chunkKeysAround(p.x, p.z, pr.radius + 1.5, keys);
        for (const k of keys) this._ensureChunk(k);
      }
      if (pr.held) continue;
      const x = Math.max(-half, Math.min(half, p.x)), z = Math.max(-half, Math.min(half, p.z));
      const gy = t.heightAt(x, z);
      if (p.y < gy - Math.max(0.6, pr.radius * 0.8) || x !== p.x || z !== p.z) {
        b.setTranslation({ x, y: gy + 0.3 + (pr.def.bbox ? -pr.def.bbox.min.y : pr.radius * 0.5), z }, true);
        b.setLinvel({ x: 0, y: 0, z: 0 }, true);
        b.setAngvel({ x: 0, y: 0, z: 0 }, true);
      }
    }
  }

  // The ground under some chunks has changed: wake whatever rests there. Something lying still that
  // soil was heaped against is buried where it lies instead (the new heightfield would otherwise
  // shove it up through the fill, so a pipe laid in a trench ended up on top of the backfill), and
  // something buried comes free once the soil is dug back down to where it lay, or from under it.
  _afterDig(keys) {
    const t = this.t, n = t.chunksPerSide, c = t.chunk * t.cell;
    for (const pr of this.props) {
      const p = pr.body.translation(), m = Math.max(2, pr.radius + 0.5);
      let near = false;
      for (const key of keys) {
        const x0 = t.wx((key % n) * t.chunk), z0 = t.wz(((key / n) | 0) * t.chunk);
        if (p.x > x0 - m && p.x < x0 + c + m && p.z > z0 - m && p.z < z0 + c + m) { near = true; break; }
      }
      if (!near) continue;
      if (pr.sunk) { if (this._dugFree(pr)) this.unsink(pr); }
      else if (this._buried(pr)) this.sink(pr, pr.bed);
      else pr.body.wakeUp();
    }
  }

  // ------------------------------------------------------------------ burying
  // Where a prop meets the ground: under its middle and under the four lowest corners of its bounds
  // (drawn in a little), as [x, z, underside y] x 5. Null for things without bounds (felled trees).
  _foot(pr) {
    const b = pr.def.bbox;
    if (!b) return null;
    const S = this._S || (this._S = new Float32Array(15));
    const cs = this._cs || (this._cs = Array.from({ length: 8 }, () => new THREE.Vector3()));
    const p = pr.body.translation(), r = pr.body.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    for (let i = 0; i < 8; i++) cs[i].set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyQuaternion(_q);
    cs.sort((u, v) => u.y - v.y);
    _v.set((b.min.x + b.max.x) / 2, 0, (b.min.z + b.max.z) / 2).applyQuaternion(_q);
    let yc = 0;
    for (let i = 0; i < 4; i++) {
      const k = (i + 1) * 3;
      S[k] = p.x + cs[i].x + (_v.x - cs[i].x) * 0.2;
      S[k + 1] = p.z + cs[i].z + (_v.z - cs[i].z) * 0.2;
      S[k + 2] = p.y + cs[i].y;
      yc += cs[i].y / 4;
    }
    S[0] = p.x + _v.x; S[1] = p.z + _v.z; S[2] = p.y + yc;
    return S;
  }

  // not held, not under the machine's hand just now, not a felled tree
  _canBury(pr) { return !pr.held && !!pr.def.bbox && !(pr.user && pr.user.tree) && !(this.time - (pr.touchT ?? -9) < 0.6); }

  // the ground under every resting prop, remembered while nothing is changing it, so that soil
  // heaped on later is measured from where the prop lay (rises add up; a lowered bed is followed)
  _recordBeds() {
    const t = this.t, n = t.chunksPerSide, c = t.chunk;
    for (const pr of this.props) {
      if (pr.sunk || !this._canBury(pr)) continue;
      const b = pr.body;
      if (!b.isSleeping()) {
        const v = b.linvel(), w = b.angvel();
        if (v.x * v.x + v.y * v.y + v.z * v.z > 0.0025 || w.x * w.x + w.y * w.y + w.z * w.z > 0.01) continue;
      }
      const S = this._foot(pr);
      let dirty = false;
      for (let i = 0; i < 5 && !dirty; i++) {
        const ci = Math.floor(t.gx(S[i * 3]) / c), cj = Math.floor(t.gz(S[i * 3 + 1]) / c);
        dirty = this.dirty.has(cj * n + ci);
      }
      if (dirty) continue; // the ground there has changed since its collider was built: keep the last bed
      const p = b.translation(), at = pr.bedAt;
      const fresh = !pr.bed || !at || (p.x - at.x) ** 2 + (p.z - at.z) ** 2 > 0.0064 || Math.abs(p.y - at.y) > 0.08;
      const bed = pr.bed || (pr.bed = new Float32Array(5));
      for (let i = 0; i < 5; i++) {
        const h = t.heightAt(S[i * 3], S[i * 3 + 1]);
        bed[i] = fresh ? h : Math.min(bed[i], h);
      }
      if (fresh) pr.bedAt = { x: p.x, y: p.y, z: p.z };
    }
  }

  // has soil been heaped against (or onto) this prop since it came to rest?
  _buried(pr) {
    const bed = pr.bed, at = pr.bedAt;
    if (!bed || !at || !this._canBury(pr)) return false;
    const b = pr.body, p = b.translation();
    if ((p.x - at.x) ** 2 + (p.z - at.z) ** 2 > 0.0064 || Math.abs(p.y - at.y) > 0.08) return false;
    if (!b.isSleeping()) {
      const v = b.linvel(), w = b.angvel();
      if (v.x * v.x + v.y * v.y + v.z * v.z > 0.04 || w.x * w.x + w.y * w.y + w.z * w.z > 0.25) return false;
    }
    const S = this._foot(pr);
    for (let i = 0; i < 5; i++) if (this.t.heightAt(S[i * 3], S[i * 3 + 1]) > bed[i] + 0.012) return true;
    return false;
  }

  // dug back down to where it lay, or undercut
  _dugFree(pr) {
    const S = this._foot(pr), bed = pr.sunk.bed;
    if (!S) return true;
    let covered = false;
    for (let i = 0; i < 5; i++) {
      const d = this.t.heightAt(S[i * 3], S[i * 3 + 1]) - bed[i];
      if (d < -0.03) return true;
      if (d > 0.005) covered = true;
    }
    return !covered;
  }

  // Buried: held by the soil where it lies, as a body that doesn't move by itself. It doesn't fall,
  // the ground doesn't push it, loose things can't shift it, lorries pass over it; the machine
  // touching it breaks it free (see _digOut). bed: the ground heights it lay on (by default its own
  // underside, for a buried thing from a saved game).
  sink(pr, bed) {
    if (pr.sunk || !this._canBury(pr)) return;
    const b = pr.body;
    if (!bed) {
      const S = this._foot(pr);
      bed = new Float32Array(5);
      for (let i = 0; i < 5; i++) bed[i] = S[i * 3 + 2];
    }
    pr.sunk = { bed: Float32Array.from(bed) };
    b.resetForces(false);
    b.resetTorques(false);
    b.setLinvel({ x: 0, y: 0, z: 0 }, false);
    b.setAngvel({ x: 0, y: 0, z: 0 }, false);
    b.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, false);
    for (const c of pr.colliders) {
      c.setCollisionGroups(c._soft ? GROUPS_SUNK_SOFT : GROUPS_SUNK);
      // (machine parts are kinematic too: let the pair be found, though never solved)
      c.setActiveCollisionTypes(RAPIER.ActiveCollisionTypes.DEFAULT | RAPIER.ActiveCollisionTypes.KINEMATIC_KINEMATIC);
    }
    this.sunk.add(pr);
  }

  unsink(pr) {
    if (!pr.sunk) return;
    pr.sunk = null;
    pr.bed = null;
    this.sunk.delete(pr);
    const b = pr.body;
    b.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    for (const c of pr.colliders) {
      c.setActiveCollisionTypes(RAPIER.ActiveCollisionTypes.DEFAULT);
      c.setCollisionGroups(c._soft ? GROUPS_SOFT : pr.held ? GROUPS_HELD : GROUPS_PROP);
    }
    b.wakeUp();
  }

  // a buried thing the machine has reached is broken free (it is dynamic again for the next step,
  // so the machine then pushes, lifts or grips it like anything else)
  _digOut() {
    const ex = this.ex;
    if (!this.sunk.size || !ex) return;
    const W = this.world, by = this.byCollider;
    // nothing of the machine can reach further from its base than this
    const E = ex.spec.ext;
    const reach = ex.arm ? ex.arm.Lb + ex.arm.Ls + 4 * (ex.spec.s || 1) : E ? Math.max(-E.z0, E.z1, E.x) + 4 * (ex.spec.s || 1) : 12;
    let free = null;
    for (const pr of this.sunk) {
      const p = pr.body.translation();
      if ((p.x - ex.p.x) ** 2 + (p.z - ex.p.z) ** 2 > (reach + pr.radius) ** 2) continue;
      let hit = false;
      for (const c of pr.colliders) {
        if (hit) break;
        W.contactPairsWith(c, (o) => {
          if (hit) return;
          const u = by.get(o.handle);
          if (!u || !u.part) return;
          W.contactPair(c, o, (man) => { for (let i = 0; i < man.numContacts() && !hit; i++) if (man.contactDist(i) < 0.005) hit = true; });
        });
      }
      if (hit) (free || (free = [])).push(pr);
    }
    if (free) for (const pr of free) { pr.touchT = this.time; this.unsink(pr); }
  }

  // ------------------------------------------------------------------ props
  // def: { mass, shapes: [{ type: 'box', half, pos?, rot? } | { type: 'cyl', r, hh, pos?, rot? } |
  //        { type: 'ball', r, pos? } | { type: 'hull', points: Float32Array } | { type: 'cone', r, hh, pos?, rot? }],
  //        friction?, restitution?, volume? (m3, for buoyancy), linDamp?, angDamp? }
  // A shape may carry massFrac (its share of the mass, instead of by volume) and soft (touches the
  // ground only).
  addProp(def, x, y, z, quat, user) {
    const bd = RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, z).setCanSleep(true)
      .setLinearDamping(def.linDamp ?? 0.05).setAngularDamping(def.angDamp ?? 0.15);
    if (quat) bd.setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w });
    const body = this.world.createRigidBody(bd);
    // distribute the mass by shape volume
    const vols = def.shapes.map(shapeVolume);
    const vTot = vols.reduce((a, b) => a + b, 0) || 1;
    let fixedFrac = 0, vRest = 0;
    def.shapes.forEach((sh, i) => { if (sh.massFrac != null) fixedFrac += sh.massFrac; else vRest += vols[i]; });
    const prop = { def, body, colliders: [], user, radius: def.radius || 1, mass: def.mass, volume: def.volume ?? vTot, held: false, wet: 0, box: def.bbox || solidBounds(def.shapes) };
    def.shapes.forEach((sh, i) => {
      const d = shapeDesc(sh);
      if (!d) return;
      const rho = sh.massFrac != null ? (def.mass * sh.massFrac) / (vols[i] || 1) : (def.mass * (1 - fixedFrac)) / (vRest || vTot);
      d.setDensity(rho).setFriction(def.friction ?? 0.6).setRestitution(def.restitution ?? 0.05).setCollisionGroups(sh.soft ? GROUPS_SOFT : GROUPS_PROP);
      const col = this.world.createCollider(d, body);
      col._soft = !!sh.soft;
      prop.colliders.push(col);
      this.byCollider.set(col.handle, { prop });
    });
    this.props.push(prop);
    const keys = new Set();
    this._chunkKeysAround(x, z, prop.radius + 1.5, keys);
    for (const k of keys) this._ensureChunk(k);
    return prop;
  }

  // let a prop pass through the machine for a while (or stop doing so)
  setPropMachineContact(prop, on) {
    if (prop.held || prop.sunk) return;
    for (const c of prop.colliders) if (!c._soft) c.setCollisionGroups(on ? GROUPS_PROP : GROUPS_HELD);
  }

  removeProp(prop) {
    for (const h of this.holds.slice()) if (h.prop === prop) this.release(h);
    this.sunk.delete(prop);
    for (const c of prop.colliders) this.byCollider.delete(c.handle);
    this.world.removeRigidBody(prop.body);
    this.props.splice(this.props.indexOf(prop), 1);
  }

  // ------------------------------------------------------------------ vehicles
  // A moving solid (a lorry) that pushes props and carries what is loaded on it: a kinematic body
  // with boxes in its own frame, [{x, y, z, hx, hy, hz}].
  addKinematic(boxes) {
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -200, 0));
    const colliders = boxes.map((b) => this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(b.hx, b.hy, b.hz).setTranslation(b.x, b.y, b.z).setCollisionGroups(GROUPS_WORLD).setFriction(0.8), body));
    return { body, colliders };
  }

  moveKinematic(k, p, q, teleport = false) {
    if (teleport) {
      k.body.setTranslation({ x: p.x, y: p.y, z: p.z }, true);
      k.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    }
    k.body.setNextKinematicTranslation({ x: p.x, y: p.y, z: p.z });
    k.body.setNextKinematicRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
  }

  removeKinematic(k) {
    this.world.removeRigidBody(k.body);
  }

  // ------------------------------------------------------------------ machine
  setMachine(ex) {
    this.releaseAll();
    for (const part of this.parts) {
      for (const c of part.colliders) this.byCollider.delete(c.handle);
      this.world.removeRigidBody(part.body);
    }
    this.parts = [];
    this.ex = ex;
    const byObj = new Map();
    const part = (obj, chain, role) => {
      let p = byObj.get(obj);
      if (!p) {
        obj.updateMatrixWorld(true);
        obj.matrixWorld.decompose(_p, _q, _s);
        const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(_p.x, _p.y, _p.z).setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }));
        p = { obj, body, chain, role, colliders: [], last: _p.clone(), fRaw: new THREE.Vector3(), pRaw: new THREE.Vector3(), wRaw: 0, fs: new THREE.Vector3(), ps: new THREE.Vector3(), fMax: 0 };
        byObj.set(obj, p);
        this.parts.push(p);
      }
      return p;
    };
    const attach = (p, desc) => {
      if (!desc) return;
      desc.setCollisionGroups(GROUPS_MACHINE).setFriction(0.7).setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(0);
      const col = this.world.createCollider(desc, p.body);
      p.colliders.push(col);
      this.byCollider.set(col.handle, { part: p });
    };
    const boxDesc = (b) => RAPIER.ColliderDesc.cuboid((b[1] - b[0]) / 2, (b[3] - b[2]) / 2, (b[5] - b[4]) / 2).setTranslation((b[0] + b[1]) / 2, (b[2] + b[3]) / 2, (b[4] + b[5]) / 2);
    if (ex.physicsParts) ex.physicsParts(part, attach, RAPIER);
    else this._excavatorParts(ex, part, attach, boxDesc, byObj);
    // grapple jaws are their own parts; remember them for gripping
    const tool = ex.rig.tool;
    this.jaws = tool.kind === 'grapple' ? [byObj.get(tool.jawA), byObj.get(tool.jawB)].filter(Boolean) : null;
    // the tiltrotator's gripper jaws, and the rotator they hold things to
    const tr = ex.rig && ex.rig.tilt;
    this.tjaws = tr && tr.jaws ? tr.jaws.map((o) => byObj.get(o)).filter(Boolean) : null;
    this.tjawHead = tr && tr.jaws ? byObj.get(tr.rotGroup) || null : null;
    // the most a prop can push on each part: the arm is limited by the hydraulics, the base by its weight
    const W = ex.mass * 9.81, digF = (ex.spec.maxDigForce || 100) * 1000;
    for (const p of this.parts) p.fMax = p.role === 'base' || p.role === 'blade' ? W * 0.8 : p.role === 'house' ? W * 0.5 : digF * 1.2;
    this.toolParts = this.parts.filter((p) => p.role === 'tool');
    this.thumbParts = this.parts.filter((p) => p.role === 'thumb');
  }

  _excavatorParts(ex, part, attach, boxDesc, byObj) {
    const m = ex.rig.model, s = ex.spec.s, arm = ex.arm;
    const boxes = ex._houseBox || (ex._houseBox = ex._computeBoxes());
    void byObj;
    // undercarriage (base frame) and house
    const base = part(ex.root, [], 'base');
    for (const b of boxes.under) attach(base, boxDesc(b));
    const house = part(m.house.group, ['swing'], 'house');
    for (const b of boxes.house) attach(house, boxDesc(b));
    // boom: two convex hulls along its banana profile
    const bt = m.boom.bot, tp = m.boom.top, N = bt.length - 1, hw = arm.boomW / 2;
    const boom = part(m.boom.group, ['swing', 'boom'], 'boom');
    for (const [a, b] of [[0, Math.round(N / 2)], [Math.round(N / 2), N]]) {
      const pts = [];
      for (let i = a; i <= b; i++) for (const P of [tp[i], bt[i]]) for (const x of [-hw, hw]) pts.push(x, P[1], -P[0]);
      attach(boom, RAPIER.ColliderDesc.convexHull(new Float32Array(pts)));
    }
    // stick
    const stick = part(m.stick.group, ['swing', 'boom', 'stick'], 'stick');
    const sw = arm.stickW / 2, hR = arm.stickH.root / 2, hT = arm.stickH.tip / 2;
    const spts = [];
    for (const x of [-sw, sw]) spts.push(x, hR, 0, x, -hR, 0, x, hT, -arm.Ls, x, -hT, -arm.Ls, x, arm.E.y, -arm.E.x);
    attach(stick, RAPIER.ColliderDesc.convexHull(new Float32Array(spts)));
    // dozer blade
    if (m.blade) {
      const B = m.blade, bl = part(B.pivot, ['blade'], 'blade');
      attach(bl, RAPIER.ColliderDesc.cuboid(B.width / 2, B.height / 2, 0.08 * s).setTranslation(0, -B.yPivot + B.height / 2, -B.reach + 0.08 * s));
    }
    // attachments: coupler, tiltrotator, tool, thumb
    const tchain = ex.rig.loadout.tilt ? [...CHAIN, 'tilt'] : CHAIN;
    for (const ap of ex.rig.attachmentParts()) {
      const isThumb = ap === ex.rig.thumb;
      for (const c of ap.colliders || []) {
        const p = part(c.obj, isThumb ? ['swing', 'boom', 'stick', 'thumb'] : tchain, isThumb ? 'thumb' : ap === ex.rig.tool ? 'tool' : 'coupler');
        attach(p, attachmentDesc(c));
      }
    }
  }

  _syncMachine() {
    for (const p of this.parts) {
      p.obj.matrixWorld.decompose(_p, _q, _s);
      const jump = _p.distanceToSquared(p.last) > 1;
      if (jump) {
        p.body.setTranslation({ x: _p.x, y: _p.y, z: _p.z }, true);
        p.body.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
      }
      p.body.setNextKinematicTranslation({ x: _p.x, y: _p.y, z: _p.z });
      p.body.setNextKinematicRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
      p.last.copy(_p);
    }
  }

  // forces of the last step on the machine, as external forces in its base frame
  applyMachineForces(ex) {
    if (!this.machineForces.length) return;
    _qi.copy(ex.R).invert();
    for (const f of this.machineForces) {
      ex.extForces.push({ pb: _v.copy(f.p).sub(ex.p).applyQuaternion(_qi).clone(), f: _w.copy(f.f).applyQuaternion(_qi).clone(), chain: f.chain, prop: true });
    }
  }

  // ------------------------------------------------------------------ gripping
  get held() { return this.holds[0] || null; }

  // the part a grapple's head (behind its own rotator) rides on: what the jaws hold is fixed to it
  toolHead() {
    const tool = this.ex && this.ex.rig.tool;
    return (tool && tool.rot && this.parts.find((p) => p.obj === tool.rot)) || (this.jaws && this.jaws[0]) || this.toolParts[0] || null;
  }

  grab(prop, part, kind, at = 0) {
    this.unsink(prop);
    const b = prop.body, kb = part.body;
    const pt = b.translation(), pr = b.rotation(), kt = kb.translation(), kr = kb.rotation();
    // the prop's pose in the part's frame, kept by a fixed joint
    _qi.set(kr.x, kr.y, kr.z, kr.w).invert();
    const lp = _v.set(pt.x - kt.x, pt.y - kt.y, pt.z - kt.z).applyQuaternion(_qi);
    const lq = _q.set(pr.x, pr.y, pr.z, pr.w).premultiply(_qi);
    const jd = RAPIER.JointData.fixed({ x: lp.x, y: lp.y, z: lp.z }, { x: lq.x, y: lq.y, z: lq.z, w: lq.w }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
    const joint = this.world.createImpulseJoint(jd, kb, b, true);
    for (const c of prop.colliders) if (!c._soft) c.setCollisionGroups(GROUPS_HELD);
    prop.held = true;
    const h = { prop, part, joint, kind, at };
    this.holds.push(h);
    return h;
  }

  // Slung on a hook (a crane's, or the excavator's lifting hook): a rope from the hook (anchorPart, in its frame) to each sling leg's lifting
  // point on the load (legs: [{ at, len }], in the load's frame). A leg only holds once taut, so
  // the load stays put until the slack is taken up, then hangs from its legs.
  ropeGrab(prop, part, anchorPart, legs) {
    this.unsink(prop);
    const joints = legs.map((l) => this.world.createImpulseJoint(RAPIER.JointData.rope(l.len, anchorPart, { x: l.at.x, y: l.at.y, z: l.at.z }), part.body, prop.body, true));
    prop.held = true;
    // a slung load hangs steady (the legs keep it level; this stops it twirling)
    prop.body.setAngularDamping(2);
    prop.body.setLinearDamping(0.25);
    prop.body.wakeUp();
    const h = { prop, part, joints, legs, kind: 'hook', at: 0, rope: true };
    this.holds.push(h);
    return h;
  }

  release(h) {
    const i = this.holds.indexOf(h);
    if (i < 0) return;
    this.holds.splice(i, 1);
    for (const j of h.joints || [h.joint]) this.world.removeImpulseJoint(j, true);
    if (h.rope) { h.prop.body.setAngularDamping(h.prop.def.angDamp ?? 0.15); h.prop.body.setLinearDamping(h.prop.def.linDamp ?? 0.05); }
    else for (const c of h.prop.colliders) if (!c._soft) c.setCollisionGroups(GROUPS_PROP);
    h.prop.held = false;
    h.prop.body.wakeUp();
  }

  releaseAll() {
    for (const h of this.holds.slice()) this.release(h);
    if (this.ex) this.ex.work.gripStop = null;
  }

  // Grapple: both jaws squeezing the same thing while closing. Bucket + thumb likewise.
  // The jaws then stop where they are (the hydraulics stall against the load) until opened.
  _gripLogic(contacts) {
    const ex = this.ex;
    if (!ex) return;
    const tool = ex.rig.tool, q = ex.q, work = ex.work;
    for (const h of this.holds.slice()) {
      if (h.kind === 'magnet' || h.kind === 'hook') continue;
      const open = h.kind === 'grip' ? q.grip > h.at + 0.05 : h.kind === 'tgrip' ? q.tgrip > h.at + 0.05 : q.thumb < h.at - 0.1;
      if (open) { this.release(h); work.gripStop = null; }
    }
    if (!this.holds.some((h) => h.kind !== 'magnet' && h.kind !== 'hook')) {
      if (tool.kind === 'grapple' && this.jaws && this.jaws.length === 2 && (this._gripPrev ?? q.grip) >= q.grip - 1e-6) {
        for (const [prop, set] of contacts) if (set.has(this.jaws[0]) && set.has(this.jaws[1]) && !prop.held) {
          const head = this.toolHead();
          this.grab(prop, head, 'grip', q.grip);
          work.gripStop = { joint: 'grip', min: q.grip };
          break;
        }
      } else if (this.tjaws && this.tjaws.length === 2 && this.tjawHead && (this._tgripPrev ?? q.tgrip) >= q.tgrip - 1e-6) {
        for (const [prop, set] of contacts) if (set.has(this.tjaws[0]) && set.has(this.tjaws[1]) && !prop.held) {
          this.grab(prop, this.tjawHead, 'tgrip', q.tgrip);
          work.gripStop = { joint: 'tgrip', min: q.tgrip };
          break;
        }
      } else if (ex.rig.thumb && this.thumbParts.length && this.toolParts.length && (this._thumbPrev ?? q.thumb) <= q.thumb + 1e-6) {
        for (const [prop, set] of contacts) {
          if (prop.held) continue;
          if (this.thumbParts.some((p) => set.has(p)) && this.toolParts.some((p) => set.has(p))) {
            this.grab(prop, this.toolParts[0], 'thumb', q.thumb);
            work.gripStop = { joint: 'thumb', max: q.thumb };
            break;
          }
        }
      }
    }
    this._gripPrev = q.grip;
    this._thumbPrev = q.thumb;
    this._tgripPrev = q.tgrip;
  }

  // Coulomb-like rolling resistance for round props resting on the terrain (Rapier has no rolling
  // friction, so a log dropped on a gentle slope would otherwise roll away for ever).
  _rolling(dt) {
    const t = this.t;
    for (const pr of this.props) {
      const rl = pr.def.roll;
      if (!rl || pr.held || pr.sunk) continue;
      const b = pr.body;
      if (b.isSleeping()) continue;
      const p = b.translation();
      const g = t.heightAt(p.x, p.z);
      if (p.y - rl.r > g + 0.07) continue;
      const r = b.rotation();
      _q.set(r.x, r.y, r.z, r.w);
      const ax = rl.axis === 'y' ? _v.set(0, 1, 0) : _v.set(1, 0, 0);
      ax.applyQuaternion(_q);
      if (Math.abs(ax.y) > 0.6) continue; // standing on its end: ordinary friction handles it
      const dv = rl.crr * 9.81 * dt;
      const v = b.linvel(), w = b.angvel();
      const sp = Math.hypot(v.x, v.z);
      if (sp > 1e-5) {
        const k = Math.max(0, sp - dv) / sp;
        b.setLinvel({ x: v.x * k, y: v.y, z: v.z * k }, false);
      }
      const wm = Math.hypot(w.x, w.y, w.z);
      if (wm > 1e-5) {
        const k = Math.max(0, wm - dv / rl.r) / wm;
        b.setAngvel({ x: w.x * k, y: w.y * k, z: w.z * k }, false);
      }
    }
  }

  // Lifting magnet: pulls steel things up to the plate and holds them while it is on.
  _magnet(contacts) {
    const ex = this.ex;
    if (!ex) return;
    const tool = ex.rig.tool, on = tool.kind === 'magnet' && ex.work.magnetOn, vac = tool.variant === 'vacuum';
    if (!on) {
      for (const h of this.holds.slice()) if (h.kind === 'magnet') this.release(h);
      return;
    }
    const part = this.toolParts.find((p) => p.obj === tool.hang) || this.toolParts[0];
    if (!part) return;
    const s = ex.spec.s, D = tool.meta.D || tool.width, cap = vac ? 2200 * s * s * s + 250 : 2600 * s * s * s + 300; // kg it can hold
    let load = 0;
    for (const h of this.holds) if (h.kind === 'magnet') load += h.prop.mass;
    // the face of the magnet (bottom of the disc) or of the vacuum pad
    const face = _w.copy(tool.meta.faceLocal).applyMatrix4(tool.hang.matrixWorld);
    const axis = _v.set(0, 0, -1).transformDirection(tool.hang.matrixWorld);
    for (const pr of this.props) {
      if (pr.held || pr.sunk || !(vac ? VACUUM.has(pr.def.type) : pr.def.steel)) continue;
      // the pad seals on one load at a time
      if (vac && load > 0) break;
      const p = pr.body.translation();
      const dx = p.x - face.x, dy = p.y - face.y, dz = p.z - face.z;
      const along = dx * axis.x + dy * axis.y + dz * axis.z;
      if (along < -0.3 || along > 1.2 + pr.radius * 0.3) continue;
      const lat2 = dx * dx + dy * dy + dz * dz - along * along;
      if (lat2 > (D * 0.5 + pr.radius * 0.6) ** 2) continue;
      const set = contacts.get(pr);
      if (set && set.has(part) && load + pr.mass <= cap) {
        this.grab(pr, part, 'magnet');
        load += pr.mass;
        continue;
      }
      if (vac) continue; // suction only holds what the pad is sealed on
      // attraction falls off with the gap; strong enough to lift what it can hold
      const gap = Math.max(0.05, along);
      const f = Math.min(pr.mass * 9.81 * 1.6, (cap * 9.81 * 0.5) / (1 + (gap / 0.25) ** 2));
      pr.body.wakeUp();
      pr.body.addForce({ x: -dx / (gap + 0.3) * f * 0.3 - axis.x * f, y: -axis.y * f, z: -dz / (gap + 0.3) * f * 0.3 - axis.z * f }, true);
      this._magForce.push(pr);
    }
  }

  // ------------------------------------------------------------------ step
  step(dt) {
    const t0 = performance.now();
    this.time += dt;
    this._updateChunks(dt);
    this._guardProps();
    if (this.ex) this._syncMachine();
    // user forces are reset every step (magnet pull, buoyancy and the water's drag; torques are kept
    // apart from forces, and a drag torque left standing builds up into a spin)
    const mf0 = this._magForce || (this._magForce = []);
    for (const pr of mf0) pr.body.resetForces(false);
    for (const pr of this._wetSet || []) { pr.body.resetForces(false); pr.body.resetTorques(false); }
    mf0.length = 0;
    this._wetSet = [];
    // buoyancy and drag in water
    const wl = this.t.waterLevel;
    if (wl > -50) {
      for (const pr of this.props) {
        const b = pr.body;
        if (b.isSleeping() || pr.sunk) continue;
        const p = b.translation();
        if (p.y - pr.radius > wl) { pr.wet = 0; continue; }
        // how much of it is under: by the height of its solid bounds as it lies now (a pallet floats
        // in the water, not on a cushion its own width above it)
        const r = b.rotation(), bb = pr.box;
        _q.set(r.x, r.y, r.z, r.w);
        let lo = 1e9, hi = -1e9;
        for (let i = 0; i < 8; i++) {
          const y = _v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).applyQuaternion(_q).y;
          if (y < lo) lo = y;
          if (y > hi) hi = y;
        }
        const span = Math.max(0.05, hi - lo);
        const sub = Math.min(1, Math.max(0, (wl - p.y - lo) / span));
        pr.wet = sub;
        if (sub <= 0) continue;
        this._wetSet.push(pr);
        const lift = 1000 * 9.81 * pr.volume * sub;
        const v = b.linvel(), w = b.angvel(), k = pr.mass * 1.2 * sub;
        // bobbing at the surface: the water it pushes about damps it out in a couple of bobs
        // (about 0.4 of critical damping on its buoyancy spring)
        const kv = sub < 1 ? Math.min(0.8 * Math.sqrt(((1000 * 9.81 * pr.volume) / span) * pr.mass), pr.mass * 30) : 0;
        b.addForce({ x: -v.x * k, y: lift - v.y * (k + kv), z: -v.z * k }, true);
        b.addTorque({ x: -w.x * k * 0.3, y: -w.y * k * 0.3, z: -w.z * k * 0.3 }, true);
      }
    }
    // rolling resistance on soil: logs, pipes, bales and tyres sink in a little and stop rolling
    this._rolling(dt);
    // the magnet pulls (and picks up what touched it last step) before the world moves
    this._magnet(this._contacts || new Map());
    this.world.step(this.events);
    this._digOut();
    // contact forces on the machine
    const mf = this.machineForces;
    mf.length = 0;
    const contacts = this._contacts || (this._contacts = new Map());
    contacts.clear();
    const carry = this._carry || (this._carry = new Map());
    carry.clear();
    for (const pt of this.parts) { pt.fRaw.set(0, 0, 0); pt.pRaw.set(0, 0, 0); pt.wRaw = 0; }
    this.events.drainContactForceEvents((e) => {
      const h1 = e.collider1(), h2 = e.collider2();
      const a = this.byCollider.get(h1), b = this.byCollider.get(h2);
      if (!a || !b) return;
      // a demolition piece knocking into a standing element
      if (a.demo || b.demo) {
        const pr = a.demo ? b.prop : a.prop;
        if (pr && this.demo) this.demo.contact(a.demo || b.demo, pr, e.totalForceMagnitude());
        return;
      }
      const mp = a.part || b.part, prop = a.prop || b.prop;
      if (!mp || !prop) return;
      // nothing the machine is pushing on gets buried
      prop.touchT = this.time;
      const tf = e.totalForce();
      // totalForce acts on collider2 (pushed away from collider1): flip it to get the push on the part
      const sg = a.part ? -1 : 1;
      _v.set(tf.x * sg, tf.y * sg, tf.z * sg);
      const fl = _v.length();
      // where: middle of the contact points
      let n = 0;
      _w.set(0, 0, 0);
      this.world.contactPair(this.world.getCollider(h1), this.world.getCollider(h2), (man) => {
        for (let i = 0; i < man.numSolverContacts(); i++) { const sp = man.solverContactPoint(i); _w.x += sp.x; _w.y += sp.y; _w.z += sp.z; n++; }
      });
      if (n) _w.multiplyScalar(1 / n); else { const tr = mp.body.translation(); _w.set(tr.x, tr.y, tr.z); }
      mp.fRaw.add(_v);
      mp.pRaw.addScaledVector(_w, fl + 1e-3);
      mp.wRaw += fl + 1e-3;
      // weight resting on the attachment (forks under a pallet, a log across the grapple)
      if ((mp.role === 'tool' || mp.role === 'thumb') && _v.y < 0) carry.set(prop, (carry.get(prop) || 0) - _v.y);
      let set = contacts.get(prop);
      if (!set) contacts.set(prop, (set = new Set()));
      set.add(mp);
      if (fl > 2000 && this.ex && prop.def.knock) this.ex.work.bump(Math.min(0.6, fl / (this.ex.mass * 9.81)));
    });
    // per part: cap at what the hydraulics / weight can resist and smooth out solver spikes (a prop
    // squeezed between kinematic parts and the ground reports huge, flickering forces)
    const kS = 1 - Math.exp(-dt / 0.06);
    for (const pt of this.parts) {
      const fl = pt.fRaw.length();
      if (fl > pt.fMax) pt.fRaw.multiplyScalar(pt.fMax / fl);
      if (pt.wRaw > 0) {
        pt.pRaw.multiplyScalar(1 / pt.wRaw);
        if (pt.fs.lengthSq() < 1) pt.ps.copy(pt.pRaw); else pt.ps.lerp(pt.pRaw, 0.5);
      }
      pt.fs.lerp(pt.fRaw, kS);
      if (pt.fs.lengthSq() > 25) mf.push({ p: pt.ps.clone(), f: pt.fs.clone(), chain: pt.chain });
      else pt.fs.set(0, 0, 0);
    }
    // sudden velocity changes = something landed or got hit: tell the sound engine
    if (this.onImpact) {
      for (const pr of this.props) {
        const b = pr.body;
        if (b.isSleeping()) { pr.pv = null; continue; }
        const v = b.linvel();
        const pv = pr.pv || (pr.pv = { x: v.x, y: v.y, z: v.z, cd: 0 });
        const dv = Math.hypot(v.x - pv.x, v.y - pv.y, v.z - pv.z);
        pv.cd -= dt;
        if (dv > 0.9 && pv.cd <= 0 && !pr.held) {
          pv.cd = 0.18;
          const p = b.translation();
          this.onImpact(pr.def, Math.min(1, (dv * Math.sqrt(pr.mass)) / 45), _p.set(p.x, p.y, p.z));
        }
        pv.x = v.x; pv.y = v.y; pv.z = v.z;
      }
    }
    // held loads hang on the tool through their joints (a slung load only once it is off the ground)
    for (const h of this.holds) {
      const p = h.prop.body.worldCom();
      if (h.rope && p.y - this.t.heightAt(p.x, p.z) < (h.prop.radius || 0.5) * 0.4 + 0.08) continue;
      mf.push({ p: new THREE.Vector3(p.x, p.y, p.z), f: new THREE.Vector3(0, -h.prop.mass * 9.81, 0), chain: h.part.chain });
    }
    // what the attachment is carrying, for the load readout: whatever it holds, and anything
    // resting on it with a good share of its own weight
    // (contact forces flicker from step to step: follow each prop's push smoothed over a few steps)
    const tl = this.toolLoad, sm = this._carryS || (this._carryS = new Map()), kc = 1 - Math.exp(-dt / 0.15);
    for (const [pr, fd] of carry) sm.set(pr, (sm.get(pr) || 0) + (fd - (sm.get(pr) || 0)) * kc);
    for (const [pr, fs] of sm) {
      if (carry.has(pr)) continue;
      const v = fs * (1 - kc);
      if (v < 50 || !this.props.includes(pr)) sm.delete(pr); else sm.set(pr, v);
    }
    let mass = 0, label = '', n = 0;
    for (const h of this.holds) { mass += h.prop.mass; n++; label = h.prop.def.label || label; }
    for (const [pr, fd] of sm) {
      if (pr.held || fd < pr.mass * 9.81 * 0.3) continue;
      mass += Math.min(pr.mass, fd / 9.81);
      n++;
      label = pr.def.label || label;
    }
    tl.mass = n ? (tl.n ? tl.mass + (mass - tl.mass) * Math.min(1, dt * 6) : mass) : 0;
    tl.n = n;
    tl.label = n > 1 ? `${n} loads` : label;
    this._gripLogic(contacts);
    // stats
    let awake = 0;
    for (const pr of this.props) if (!pr.body.isSleeping()) awake++;
    this.stats.bodies = this.props.length;
    this.stats.awake = awake;
    this.stats.ms = this.stats.ms * 0.9 + (performance.now() - t0) * 0.1;
  }

  dispose() {
    this.t.unsubscribe(this.dirty);
    this.world.free();
    this.events.free();
  }
}

// ------------------------------------------------------------------ shape helpers
// local bounds of the solid (not soft) shapes
function solidBounds(shapes) {
  const bb = new THREE.Box3(), q = new THREE.Quaternion(), P = new THREE.Vector3();
  const solid = shapes.some((s) => !s.soft) ? shapes.filter((s) => !s.soft) : shapes;
  for (const sh of solid) {
    if (sh.type === 'hull') { for (let i = 0; i < sh.points.length; i += 3) bb.expandByPoint(P.set(sh.points[i], sh.points[i + 1], sh.points[i + 2])); continue; }
    const h = sh.type === 'box' ? sh.half : sh.type === 'ball' ? [sh.r, sh.r, sh.r] : [sh.r, sh.hh, sh.r];
    if (sh.rot) q.setFromEuler(new THREE.Euler(sh.rot[0], sh.rot[1], sh.rot[2])); else q.identity();
    for (let i = 0; i < 8; i++) {
      P.set(i & 1 ? h[0] : -h[0], i & 2 ? h[1] : -h[1], i & 4 ? h[2] : -h[2]).applyQuaternion(q);
      if (sh.pos) P.x += sh.pos[0], P.y += sh.pos[1], P.z += sh.pos[2];
      bb.expandByPoint(P);
    }
  }
  return bb;
}

function staticDesc(c) {
  let d;
  if (c.box) {
    d = RAPIER.ColliderDesc.cuboid(c.hx, c.hy, c.hz).setTranslation(c.x, c.y, c.z);
    _q.setFromAxisAngle(_v.set(0, 1, 0), Math.atan2(c.s, c.c));
    d.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
  } else d = RAPIER.ColliderDesc.cylinder(c.h / 2, c.r).setTranslation(c.x, c.y + c.h / 2, c.z);
  return d.setCollisionGroups(GROUPS_WORLD).setFriction(0.6);
}

function shapeVolume(sh) {
  switch (sh.type) {
    case 'box': return 8 * sh.half[0] * sh.half[1] * sh.half[2];
    case 'cyl': return Math.PI * sh.r * sh.r * 2 * sh.hh;
    case 'cone': return (Math.PI * sh.r * sh.r * 2 * sh.hh) / 3;
    case 'ball': return (4 / 3) * Math.PI * sh.r ** 3;
    case 'hull': return sh.volume || 0.1;
    default: return 0.01;
  }
}

function shapeDesc(sh) {
  let d;
  if (sh.type === 'box') d = RAPIER.ColliderDesc.cuboid(sh.half[0], sh.half[1], sh.half[2]);
  else if (sh.type === 'cyl') d = RAPIER.ColliderDesc.cylinder(sh.hh, sh.r);
  else if (sh.type === 'cone') d = RAPIER.ColliderDesc.cone(sh.hh, sh.r);
  else if (sh.type === 'ball') d = RAPIER.ColliderDesc.ball(sh.r);
  else if (sh.type === 'hull') d = RAPIER.ColliderDesc.convexHull(sh.points);
  if (!d) return null;
  if (sh.pos) d.setTranslation(sh.pos[0], sh.pos[1], sh.pos[2]);
  if (sh.rot) {
    _q.setFromEuler(new THREE.Euler(sh.rot[0], sh.rot[1], sh.rot[2]));
    d.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
  }
  return d;
}

// what the vacuum lifter's pad can seal on: smooth pipes, plates, beams and concrete units
const VACUUM = new Set(['cpipe', 'ppipe', 'spipe', 'plate', 'beam', 'ring', 'lego', 'drum', 'jersey', 'dinert', 'dmetal']);

function attachmentDesc(c) {
  let d = null;
  if (c.type === 'box') {
    d = RAPIER.ColliderDesc.cuboid(c.half[0], c.half[1], c.half[2]).setTranslation(c.center[0], c.center[1], c.center[2]);
    if (c.rotX) { _q.setFromAxisAngle(_v.set(1, 0, 0), c.rotX); d.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }); }
  } else if (c.type === 'hull') {
    const pts = new Float32Array(c.points.length * 3);
    c.points.forEach((p, i) => { pts[i * 3] = p[0]; pts[i * 3 + 1] = p[1]; pts[i * 3 + 2] = p[2]; });
    d = RAPIER.ColliderDesc.convexHull(pts);
  } else if (c.type === 'capsule') {
    const a = _v.set(...c.a), b = _w.set(...c.b);
    const len = a.distanceTo(b);
    d = RAPIER.ColliderDesc.capsule(len / 2, c.r).setTranslation((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    _q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    d.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
  } else if (c.type === 'cylinder') {
    d = RAPIER.ColliderDesc.cylinder(c.h / 2, c.r).setTranslation(c.center[0], c.center[1], c.center[2]);
    _q.setFromAxisAngle(_v.set(1, 0, 0), Math.PI / 2);
    d.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
  }
  return d;
}
