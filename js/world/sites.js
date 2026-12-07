// The lived-in parts of the newer sites, and the city's traffic: Irish fields walled with drystone
// and hedgerow, a farmyard, a thatched cottage, cattle and sheep; a Swedish lakeside road with its
// red houses, barn, boathouse, church, bus stop and traffic; the mine's compound, parked haul trucks,
// lighting plants, termite mounds and spinifex. Each builder takes the Scenery (S), its geometry
// batch (B) and a few of the Scenery module's own builders (H), so nothing here imports it back.
import * as THREE from 'three';
import { RNG } from '../core/rng.js';
import { clamp, smoothstep } from '../core/util.js';
import {
  M4, mul, addBuildingMaterials, signPost, stoneWall, fieldGate, cottage, farmhouseIE, bungalow, bales, hayShed, cattleShed,
  silagePit, telegraphPole, wires, cowGeometry, sheepGeometry, swedishHouse, swedishBarn, boathouse, church, roundpoleFence,
  flagpole, mailboxes, markerPost, busShelter, lightTower, giantTyre, termiteMound, spinifexGeometry, conveyor, frameBuilding,
  trafficLight, carModel, Traffic, parkedMachine, freezeModels, FALU,
} from './buildings.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;
// yaw that turns local +z from (x, z) towards (tx, tz)
const faceTo = (x, z, tx, tz) => Math.atan2(tx - x, tz - z);
// yaw that lays local +x along (dx, dz)
const alongYaw = (dx, dz) => Math.atan2(-dz, dx);

// --------------------------------------------------------------------------- path helpers
export function resample(pts, step) {
  const out = [pts[0].slice()];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1], [bx, bz] = pts[i];
    const L = Math.hypot(bx - ax, bz - az);
    if (L < 1e-6) continue;
    let s = step - carry;
    while (s <= L) { out.push([ax + ((bx - ax) * s) / L, az + ((bz - az) * s) / L]); s += step; }
    carry = L - (s - step);
  }
  const last = pts[pts.length - 1], o = out[out.length - 1];
  if (Math.hypot(last[0] - o[0], last[1] - o[1]) > step * 0.3) out.push(last.slice());
  return out;
}

// position, unit tangent and right-hand normal (of the direction of travel) at each point
export function frames(P) {
  return P.map((p, i) => {
    const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)];
    let dx = b[0] - a[0], dz = b[1] - a[1];
    const L = Math.hypot(dx, dz) || 1;
    dx /= L; dz /= L;
    return { x: p[0], z: p[1], dx, dz, nx: -dz, nz: dx };
  });
}

// the path carried straight on from both ends until it is R from the middle of the site
export function extendPath(P, R, step = 8) {
  const ext = (p, q) => {
    const out = [];
    let dx = p[0] - q[0], dz = p[1] - q[1];
    const L = Math.hypot(dx, dz) || 1;
    dx /= L; dz /= L;
    for (let k = 1; k < 200; k++) {
      const x = p[0] + dx * step * k, z = p[1] + dz * step * k;
      out.push([x, z]);
      if (Math.hypot(x, z) > R) break;
    }
    return out;
  };
  const n = P.length;
  return [...ext(P[0], P[Math.min(3, n - 1)]).reverse(), ...P.map((p) => p.slice()), ...ext(P[n - 1], P[Math.max(0, n - 4)])];
}

// rounded corners: every inner vertex becomes a short curve
function roundPath(pts, R, closed) {
  const P = closed ? pts.slice(0, -1) : pts, n = P.length, out = [];
  for (let i = 0; i < n; i++) {
    const p = P[i];
    if (!closed && (i === 0 || i === n - 1)) { out.push(p); continue; }
    const a = P[(i - 1 + n) % n], b = P[(i + 1) % n];
    const la = Math.hypot(p[0] - a[0], p[1] - a[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const r = Math.min(R, la * 0.45, lb * 0.45);
    const p0 = [p[0] + ((a[0] - p[0]) * r) / la, p[1] + ((a[1] - p[1]) * r) / la];
    const p1 = [p[0] + ((b[0] - p[0]) * r) / lb, p[1] + ((b[1] - p[1]) * r) / lb];
    for (let k = 0; k <= 6; k++) {
      const u = k / 6, w0 = (1 - u) * (1 - u), w1 = 2 * u * (1 - u), w2 = u * u;
      out.push([p0[0] * w0 + p[0] * w1 + p1[0] * w2, p0[1] * w0 + p[1] * w1 + p1[1] * w2]);
    }
  }
  if (closed) out.push(out[0].slice());
  return out;
}

// a flat strip draped along a run of frames: centred `off` to the right of travel, w wide
function strip(B, key, F, off, w, yFn, color, uScale = 0.25) {
  const pos = [], uv = [], idx = [];
  let s = 0;
  for (let i = 0; i < F.length; i++) {
    const f = F[i];
    if (i) s += Math.hypot(f.x - F[i - 1].x, f.z - F[i - 1].z);
    for (const e of [-0.5, 0.5]) {
      const x = f.x + f.nx * (off + e * w), z = f.z + f.nz * (off + e * w);
      pos.push(x, yFn(x, z, f), z);
      uv.push((e + 0.5) * w * uScale, s * uScale);
    }
    if (i) { const a = (i - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  if (F.length < 2) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  B.add(key, g, color, null, { uv: 'keep', dirt: 0, noise: 0.03 });
}

// a road along frames F (with arc lengths), asphalt with dashed centre and solid edge lines
function road(B, F, W, yFn, o = {}) {
  strip(B, 'road', F, 0, W - 0.4, yFn, 0xffffff, 0.22);
  const lift = (x, z, f) => yFn(x, z, f) + 0.012;
  const edge = W / 2 - 0.45;
  for (const side of [-1, 1]) {
    // the edge line, broken where a road joins
    let run = [];
    for (const f of F) {
      const gap = o.gaps && o.gaps.some((g) => g.side === side && Math.hypot(f.x - g.x, f.z - g.z) < g.r);
      if (gap) { if (run.length > 1) strip(B, 'marking', run, side * edge, 0.12, lift, 0xf2f2ea); run = []; }
      else run.push(f);
    }
    if (run.length > 1) strip(B, 'marking', run, side * edge, 0.12, lift, 0xf2f2ea);
  }
  // centre dashes: 3 m of line, 9 m gap
  let s = 0, run = [];
  for (let i = 0; i < F.length; i++) {
    if (i) s += Math.hypot(F[i].x - F[i - 1].x, F[i].z - F[i - 1].z);
    if (s % 12 < 3) run.push(F[i]);
    else { if (run.length > 1) strip(B, 'marking', run, 0, 0.12, lift, 0xf2f2ea); run = []; }
  }
  if (run.length > 1) strip(B, 'marking', run, 0, 0.12, lift, 0xf2f2ea);
}

// machines parked as scenery, frozen into a few merged meshes, with a box collider each
function parkMachines(S, B, list) {
  const models = [];
  for (const it of list) {
    const pm = parkedMachine(it.id, it.pose || {}, it.livery || 'yellow', it.tool || null, it.hookDrop ?? 6);
    if (!pm) continue;
    pm.root.updateMatrixWorld(true);
    const box = it.box || (() => { const b = new THREE.Box3().setFromObject(pm.root); return [(b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2, b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z, b.min.y]; })();
    const minY = box[6] ?? new THREE.Box3().setFromObject(pm.root).min.y;
    const c = Math.cos(it.ry), s = Math.sin(it.ry);
    let gy = 0, n = 0;
    for (const [lx, lz] of [[0, 0], [box[3] / 2, box[5] / 2], [-box[3] / 2, box[5] / 2], [box[3] / 2, -box[5] / 2], [-box[3] / 2, -box[5] / 2]]) {
      gy += S._gh(it.x + lx * c + lz * s, it.z - lx * s + lz * c); n++;
    }
    const matrix = M4(it.x, gy / n - minY - 0.03, it.z, it.ry);
    models.push({ root: pm.root, matrix, extra: pm.extra });
    B.solid(matrix, box[0], box[1], box[2], box[3], box[4], box[5]);
    S._block(it.x, it.z, Math.hypot(box[3], box[5]) / 2 + 1);
  }
  if (models.length) {
    const g = freezeModels(models, 'parked-machines');
    S.group.add(g);
    return g;
  }
  return null;
}

// instanced copies of one geometry: list of [x, y, z, yaw, scale]
function instances(S, geo, mat, list, name, shadows = true) {
  if (!list.length) return null;
  const im = new THREE.InstancedMesh(geo, mat, list.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion();
  list.forEach((p, i) => { m.compose(V(p[0], p[1], p[2]), q.setFromAxisAngle(V(0, 1, 0), p[3]), V(p[4], p[4], p[4])); im.setMatrixAt(i, m); });
  im.castShadow = shadows;
  im.receiveShadow = true;
  im.computeBoundingSphere();
  im.name = name;
  S.group.add(im);
  return im;
}

// a fence or wall laid in pieces along a straight line, each piece following the ground
function runPieces(S, x0, z0, x1, z1, piece, fn, skip) {
  const L = Math.hypot(x1 - x0, z1 - z0);
  if (L < 0.8) return;
  const n = Math.max(1, Math.round(L / piece)), dx = (x1 - x0) / L, dz = (z1 - z0) / L, step = L / n, ry = alongYaw(dx, dz);
  for (let k = 0; k < n; k++) {
    const ax = x0 + dx * step * k, az = z0 + dz * step * k, bx = ax + dx * step, bz = az + dz * step;
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    if (skip && skip(mx, mz)) continue;
    const ha = S._gh(ax, az), hb = S._gh(bx, bz), hm = S._gh(mx, mz);
    fn(M4(mx, Math.min(hm, (ha + hb) / 2) - 0.1, mz, ry, 0, Math.atan2(hb - ha, step)), step + 0.04, mx, mz);
  }
}

// =========================================================================== Ireland
export function irishSite(S, B, H) {
  const t = S.t, rng = S.rng, info = S.info, q = S.quality, wl = t.waterLevel;
  addBuildingMaterials(S.mats);
  const sp = info.spawn || { x: 0, z: 0 };
  const lane = info.lane || [];
  const laneD = (x, z) => (lane.length > 1 ? H.polyDist(x, z, lane) : 1e9);
  const copeR = { low: 0, medium: 45, high: 70, ultra: 110 }[q] ?? 45;
  const rows = S._rowTrees || (S._rowTrees = []);
  const hedge = S._hedgeList || (S._hedgeList = []);

  // ---- the farmyard: house, hay shed, cattle shed and silage clamp round a concrete yard
  const f = S._findSpot(58, 92, 20, 140);
  if (f) {
    const ry = faceTo(f[0], f[1], sp.x, sp.z);
    const y = S._pad(f[0], f[1], 40, 32, ry, true, 4);
    const T = (lx, lz, lry = 0) => mul(M4(f[0], y, f[1], ry), M4(lx, 0, lz, lry));
    farmhouseIE(B, T(12, -9));
    hayShed(B, T(-9, -10), rng, { bays: 4 });
    bales(B, T(-9, -11.5), rng, 12, false, 3);
    cattleShed(B, T(-10, 9.5, Math.PI));
    silagePit(B, T(10, 9.5, Math.PI), rng);
    bales(B, T(1.5, 3.5, 0.25), rng, 5, true, 1);
    carModel(B, T(4.5, -7, -Math.PI / 2), rng.pick([0x9a9ea2, 0x2a3d5c, 0x5c1f1f]), 'car');
    fieldGate(B, T(0, 16.4), 1);
    S._block(f[0], f[1], 24);
  }
  // ---- a thatched cottage, and a newer bungalow on the lane
  const c = S._findSpot(42, 86, 8, 100);
  if (c) {
    const ry = faceTo(c[0], c[1], sp.x, sp.z);
    const y = S._pad(c[0], c[1], 14, 11, ry, false, 3, true);
    const T = M4(c[0], y, c[1], ry);
    cottage(B, mul(T, M4(0, 0, -1.5)));
    // a little walled garden in front
    for (const [x0, z0, x1, z1] of [[-6.5, 2, -6.5, 5.4], [-6.5, 5.4, -1.2, 5.4], [1.2, 5.4, 6.5, 5.4], [6.5, 5.4, 6.5, 2]]) {
      const a = V(x0, 0, z0).applyMatrix4(T), b = V(x1, 0, z1).applyMatrix4(T);
      runPieces(S, a.x, a.z, b.x, b.z, 3, (TT, L) => stoneWall(B, TT, L, 0.9, rng, copeR > 0));
    }
    S._block(c[0], c[1], 9);
  }
  if (lane.length > 30) {
    const i = Math.floor(lane.length * 0.45), p = lane[i], pn = lane[i + 2];
    const dx = pn[0] - p[0], dz = pn[1] - p[1], L = Math.hypot(dx, dz) || 1;
    for (const side of [1, -1]) {
      const x = p[0] - (dz / L) * side * 17, z = p[1] + (dx / L) * side * 17;
      if (!t.inside(x, z, 10) || S._gh(x, z) < wl + 0.8 || !S._clearOf(x, z, 8)) continue;
      const ry = faceTo(x, z, p[0], p[1]);
      const y = S._pad(x, z, 18, 14, ry, true, 3);
      bungalow(B, mul(M4(x, y, z, ry), M4(0, 0, -2)), { wall: rng.pick([0xe8e4da, 0xf2ead2, 0xdfe3e0]) });
      carModel(B, mul(M4(x, y, z, ry), M4(-5.8, 0, 3.4, -Math.PI / 2)), rng.pick([0xb8b8b4, 0x1f2f4f, 0x7a1a1a]), 'car');
      // pillars and a gate at the road
      fieldGate(B, mul(M4(x, y, z, ry), M4(-5.8, 0, 7.2)), 1);
      S._block(x, z, 11);
      break;
    }
  }

  // ---- the fields: an irregular grid of drystone walls and hedgerows lying with the drumlins
  const fl = info.flow ?? 0, cu = Math.cos(fl), su = Math.sin(fl);
  const toW = (u, v) => [u * cu - v * su, u * su + v * cu];
  const Lu = 46, Lv = 34, nu = 4, nv = 5;
  const G = [];
  for (let i = 0; i <= nu * 2; i++) {
    G.push([]);
    for (let j = 0; j <= nv * 2; j++) G[i].push(toW((i - nu) * Lu + 13 + rng.range(-8, 8), (j - nv) * Lv + 8 + rng.range(-6, 6)));
  }
  const busy = (x, z, r) => S.blockers.some((b) => Math.hypot(b[0] - x, b[1] - z) < b[2] + r);
  const skipField = (mx, mz) => !t.inside(mx, mz, 1.5) || Math.hypot(mx - sp.x, mz - sp.z) < 36 || laneD(mx, mz) < 4.4 || S._gh(mx, mz) < wl + 0.3 || busy(mx, mz, 0.8);
  const edge = (a, b) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 4) return;
    const dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L;
    const type = rng.next() < 0.4 ? 'hedge' : 'wall', h = rng.range(1.05, 1.4);
    const g = rng.next() < 0.32 ? rng.range(0.22, 0.78) * L : -1;
    const spans = g > 0 ? [[0, g - 2.3], [g + 2.3, L]] : [[0, L]];
    if (g > 0) {
      const gx = a[0] + dx * g, gz = a[1] + dz * g;
      if (!skipField(gx, gz)) fieldGate(B, M4(gx, S._gh(gx, gz) - 0.05, gz, alongYaw(dx, dz)), rng.next() < 0.25 ? 1 : 0);
    }
    for (const [s0, s1] of spans) {
      if (s1 - s0 < 1) continue;
      const x0 = a[0] + dx * s0, z0 = a[1] + dz * s0, x1 = a[0] + dx * s1, z1 = a[1] + dz * s1;
      if (type === 'wall') {
        runPieces(S, x0, z0, x1, z1, 3, (T, Lp, mx, mz) => {
          const d = Math.hypot(mx - sp.x, mz - sp.z);
          stoneWall(B, T, Lp, h, rng, d < copeR ? (q === 'ultra' && d < 50 ? 2 : 1) : 0);
        }, skipField);
      } else {
        for (let s = s0 + 0.6; s < s1 - 0.4; s += rng.range(1.3, 1.8)) {
          const x = a[0] + dx * s + rng.range(-0.3, 0.3), z = a[1] + dz * s + rng.range(-0.3, 0.3);
          if (skipField(x, z)) continue;
          hedge.push([x, S._gh(x, z) - 0.15, z, rng.range(1.7, 2.7), rng.range(0, TAU)]);
          // an ash or oak standing out of the hedge now and then
          if (rng.next() < 0.045) rows.push(['broad', x + rng.range(-0.5, 0.5), z + rng.range(-0.5, 0.5), rng.range(10, 15)]);
        }
      }
    }
  };
  for (let i = 0; i <= nu * 2; i++) for (let j = 0; j <= nv * 2; j++) {
    if (i < nu * 2) edge(G[i][j], G[i + 1][j]);
    if (j < nv * 2) edge(G[i][j], G[i][j + 1]);
  }

  // ---- the boreen: walled both sides, poles and wires along it, signs at the bend
  if (lane.length > 20) {
    const P = resample(lane, 3), F = frames(P), n = F.length;
    let gateLeft = rng.int(8, Math.max(9, n - 20));
    for (const side of [-1, 1]) {
      for (let i = 0; i < n - 1; i++) {
        const a = F[i], b = F[i + 1];
        if (Math.hypot(b.x - sp.x, b.z - sp.z) < 30) continue;
        if (side === -1 && Math.abs(i - gateLeft) < 1) {
          const gx = (a.x + b.x) / 2 + a.nx * side * 3.4, gz = (a.z + b.z) / 2 + a.nz * side * 3.4;
          if (t.inside(gx, gz, 2)) fieldGate(B, M4(gx, S._gh(gx, gz) - 0.05, gz, alongYaw(a.dx, a.dz)), 0);
          continue;
        }
        const x0 = a.x + a.nx * side * 3.4, z0 = a.z + a.nz * side * 3.4, x1 = b.x + b.nx * side * 3.4, z1 = b.z + b.nz * side * 3.4;
        runPieces(S, x0, z0, x1, z1, 3.2, (T, Lp, mx, mz) => {
          const d = Math.hypot(mx - sp.x, mz - sp.z);
          stoneWall(B, T, Lp, 1.25, rng, d < copeR ? 1 : 0);
        }, (mx, mz) => !t.inside(mx, mz, 1) || S._gh(mx, mz) < wl + 0.2 || busy(mx, mz, 0.5));
      }
    }
    // the poles run along the far side of the wall
    let prev = null, pi = 0;
    for (let i = 2; i < n - 8; i += 14, pi++) {
      const f0 = F[i];
      if (Math.hypot(f0.x - sp.x, f0.z - sp.z) < 36) break;
      const x = f0.x + f0.nx * 5.2, z = f0.z + f0.nz * 5.2;
      if (!t.inside(x, z, 1)) { prev = null; continue; }
      const tops = telegraphPole(B, M4(x, S._gh(x, z) - 0.3, z, alongYaw(f0.dx, f0.dz) + Math.PI / 2));
      if (prev) wires(B, prev, tops, 0.45);
      prev = tops;
    }
    // where the lane comes in: a fingerpost and a warning for the cattle
    const k = Math.min(n - 1, 12), fk = F[k];
    const sx = fk.x + fk.nx * 2.9, sz = fk.z + fk.nz * 2.9;
    if (t.inside(sx, sz, 1)) {
      signPost(B, M4(sx, S._gh(sx, sz) - 0.05, sz, faceTo(0, 0, -fk.dx, -fk.dz)), S.group, 'finger', 'Baile an Róba|Ballinrobe 9', { w: 1.3, h: 0.32, y: 2.1 });
      const k2 = Math.min(n - 1, 22), f2 = F[k2], wx = f2.x + f2.nx * 2.9, wz = f2.z + f2.nz * 2.9;
      if (t.inside(wx, wz, 1)) signPost(B, M4(wx, S._gh(wx, wz) - 0.05, wz, faceTo(0, 0, -f2.dx, -f2.dz)), S.group, 'cattle', '', { w: 0.9, h: 0.8, y: 1.9 });
    }
  }

  // ---- cattle and sheep grazing out in the far fields
  const herds = [];
  for (let i = 0; i < nu * 2; i++) for (let j = 0; j < nv * 2; j++) {
    const a = G[i][j], b = G[i + 1][j], cc = G[i + 1][j + 1], d = G[i][j + 1];
    const cx = (a[0] + b[0] + cc[0] + d[0]) / 4, cz = (a[1] + b[1] + cc[1] + d[1]) / 4;
    const r = Math.hypot(cx - sp.x, cz - sp.z);
    if (r < 50 || !t.inside(cx, cz, 14)) continue;
    herds.push({ cell: [a, b, cc, d], r });
  }
  for (let k = herds.length - 1; k > 0; k--) { const j = rng.int(0, k); [herds[k], herds[j]] = [herds[j], herds[k]]; }
  const nHerds = { low: 1, medium: 2, high: 3, ultra: 4 }[q] ?? 2;
  const kinds = [['cow', 'friesian'], ['sheep', 0x2f5fb3], ['cow', 'hereford'], ['sheep', 0xb3261e]];
  const lists = {};
  herds.slice(0, nHerds).forEach((hd, hi) => {
    const [kind, v] = kinds[hi % kinds.length];
    const n = kind === 'cow' ? rng.int(7, 12) : rng.int(10, 18);
    const [a, b, cc, d] = hd.cell;
    const heading = rng.range(0, TAU);
    for (let k = 0; k < n; k++) {
      const u = rng.range(0.15, 0.85), w = rng.range(0.15, 0.85);
      const x = (a[0] * (1 - u) + b[0] * u) * (1 - w) + (d[0] * (1 - u) + cc[0] * u) * w;
      const z = (a[1] * (1 - u) + b[1] * u) * (1 - w) + (d[1] * (1 - u) + cc[1] * u) * w;
      if (!t.inside(x, z, 2) || S._gh(x, z) < wl + 0.3 || !S._clearOf(x, z, 1.2)) continue;
      const graze = rng.next() < 0.6;
      const key = kind + ':' + v + ':' + (graze ? 1 : 0);
      (lists[key] || (lists[key] = [])).push([x, S._gh(x, z) - 0.03, z, heading + rng.range(-1.2, 1.2), kind === 'cow' ? rng.range(0.92, 1.08) : rng.range(0.85, 1.1)]);
      S.colliders.push({ kind: 'cyl', x, y: S._gh(x, z), z, r: kind === 'cow' ? 0.7 : 0.45, h: kind === 'cow' ? 1.5 : 0.9 });
    }
  });
  for (const key in lists) {
    const [kind, v, g] = key.split(':');
    const geo = kind === 'cow' ? cowGeometry(v, g === '1') : sheepGeometry(Number(v), g === '1');
    instances(S, geo, S.mats.animal, lists[key], 'animals');
  }
}

// =========================================================================== Sweden
export function swedishSite(S, B, H) {
  const t = S.t, rng = S.rng, info = S.info, wl = t.waterLevel, q = S.quality;
  addBuildingMaterials(S.mats);
  const sp = info.spawn || { x: 0, z: 0 }, lake = info.lake, W = info.roadW || 7.6;
  const mainRoad = info.road && info.road.length > 1 ? info.road : null;
  const rows = S._rowTrees || (S._rowTrees = []);
  const lakeD = (x, z) => (lake ? Math.hypot(x - lake.x, z - lake.z) / lake.r : 9);

  let F = [], ji = 0, J = null;
  if (mainRoad) {
    F = frames(resample(mainRoad, 2));
    F.forEach((f, i) => { if (Math.hypot(f.x, f.z) < Math.hypot(F[ji].x, F[ji].z)) ji = i; });
    J = F[ji];
    // the road carried on past the edge of the site, out to the horizon
    S.roadExt = extendPath(mainRoad, 560);
    const ext = S.roadExt;
    S._backdropKeep = (x, z) => H.polyDist(x, z, ext) > 13 && (!S._churchAt || Math.hypot(x - S._churchAt[0], z - S._churchAt[1]) > 40);
  }
  const siteSide = J ? Math.sign(-J.x * J.nx - J.z * J.nz) || 1 : 1;

  // ---- houses along the main road, facing it, with a mailbox at the road and a car in the drive
  if (F.length) {
    const cols = [FALU, FALU, FALU, FALU, 0xd9a93a, 0xf0ece0, 0x6f8a96, 0xc9b48a];
    let last = -99;
    for (let i = 6; i < F.length - 6; i += rng.int(13, 18)) {
      if (Math.abs(i - ji) < 10) continue;
      const f = F[i];
      for (const side of rng.next() < 0.5 ? [1, -1] : [-1, 1]) {
        const back = rng.range(15, 19);
        const x = f.x + f.nx * side * back, z = f.z + f.nz * side * back;
        if (!t.inside(x, z, 9) || S._gh(x, z) < wl + 1.2 || lakeD(x, z) < 1.35 || Math.hypot(x - sp.x, z - sp.z) < 42) continue;
        if (!S._clearOf(x, z, 7)) continue;
        const ry = faceTo(x, z, f.x, f.z);
        const y = S._pad(x, z, 13, 16, ry, false, 3, true);
        const T = M4(x, y, z, ry);
        const col = rng.pick(cols);
        swedishHouse(B, mul(T, M4(0, 0, -3)), rng, { color: col, roof: col === FALU ? undefined : rng.pick([0x3a3b3e, 0xa84a34]) });
        if (rng.next() < 0.6) carModel(B, mul(T, M4(4.6, 0, 4.6, -Math.PI / 2)), rng.pick([0x9aa0a6, 0x1d1d1f, 0xe8e8e2, 0x2b4c7e, 0x7a1a1a]), rng.next() < 0.2 ? 'van' : 'car');
        if (rng.next() < 0.45) flagpole(B, mul(T, M4(-5.4, 0, 5.6)));
        if (rng.next() < 0.35) roundpoleFence(B, mul(T, M4(-6.9, 0, 1.5, Math.PI / 2)), 12, rng);
        const mx = f.x + f.nx * side * (W / 2 + 1.4), mz = f.z + f.nz * side * (W / 2 + 1.4);
        mailboxes(B, M4(mx, S._gh(mx, mz) - 0.05, mz, ry + Math.PI), rng, 1);
        S._block(x, z, 10);
        last = i;
        break;
      }
    }
    // marker posts along both verges, power poles behind the far verge
    for (let i = 0; i < F.length; i += 25) {
      const f = F[i];
      for (const side of [-1, 1]) {
        const x = f.x + f.nx * side * (W / 2 + 0.7), z = f.z + f.nz * side * (W / 2 + 0.7);
        if (!t.inside(x, z, 1) || Math.abs(i - ji) < 5 && side === siteSide) continue;
        markerPost(B, M4(x, S._gh(x, z) - 0.15, z, alongYaw(f.dx, f.dz)));
      }
    }
    let prev = null;
    for (let i = 0; i < F.length; i += 22) {
      const f = F[i], x = f.x - f.nx * siteSide * (W / 2 + 6), z = f.z - f.nz * siteSide * (W / 2 + 6);
      if (!t.inside(x, z, 1) || busyAt(S, x, z, 1.5)) { prev = null; continue; }
      const tops = telegraphPole(B, M4(x, S._gh(x, z) - 0.3, z, alongYaw(f.dx, f.dz) + Math.PI / 2));
      if (prev) wires(B, prev, tops, 0.6);
      prev = tops;
    }
    // at the junction: the row of mailboxes, a bus shelter across the road, the signs
    const along = (k, side, off) => { const f = F[clamp(k, 0, F.length - 1)]; return [f.x + f.nx * side * off, f.z + f.nz * side * off, f]; };
    {
      const [x, z, f] = along(ji + 5, siteSide, W / 2 + 1.6);
      if (t.inside(x, z, 2)) mailboxes(B, M4(x, S._gh(x, z) - 0.05, z, faceTo(x, z, f.x, f.z)), rng, 4);
      const [bx, bz, bf] = along(ji - 4, -siteSide, W / 2 + 2.4);
      if (t.inside(bx, bz, 3)) { busShelter(B, M4(bx, S._gh(bx, bz) - 0.05, bz, faceTo(bx, bz, bf.x, bf.z))); S._block(bx, bz, 3); }
      const [px, pz, pf] = along(ji - 8, -siteSide, W / 2 + 1.0);
      if (t.inside(px, pz, 2)) signPost(B, M4(px, S._gh(px, pz) - 0.05, pz, faceTo(px, pz, pf.x, pf.z)), S.group, 'blue', 'Busshållplats', { w: 0.9, h: 0.3, y: 2.3 });
    }
    // speed limit and town signs at either end of the houses, the moose warning further out
    for (const dir of [-1, 1]) {
      for (const [k, kind, text, o] of [[ji + dir * 55, 'blue', 'Björkvik', { w: 1.9, h: 0.5, y: 1.8, posts: 2 }], [ji + dir * 58, 'speed', '50', { w: 0.7, h: 0.7, y: 1.8 }], [ji + dir * 105, 'moose', '', { w: 1.0, h: 0.9, y: 1.9 }]]) {
        if (k < 0 || k >= F.length) continue;
        const f = F[k];
        // on the right-hand verge of traffic heading in towards the junction
        const tx = -dir * f.dx, tz = -dir * f.dz, nx = -tz, nz = tx;
        const x = f.x + nx * (W / 2 + 1.2), z = f.z + nz * (W / 2 + 1.2);
        if (!t.inside(x, z, 2)) continue;
        signPost(B, M4(x, S._gh(x, z) - 0.05, z, faceTo(0, 0, -tx, -tz)), S.group, kind, text, o);
      }
    }
    // a birch avenue up the site road
    const ent = info.truckEntry || [];
    if (ent.length > 10) {
      const E = frames(resample(ent, 9));
      for (let i = 1; i < E.length - 3; i++) {
        const e = E[i];
        if (H.polyDist(e.x, e.z, mainRoad) < 12 || Math.hypot(e.x - sp.x, e.z - sp.z) < 34) continue;
        for (const side of [-1, 1]) {
          const x = e.x + e.nx * side * 5.6, z = e.z + e.nz * side * 5.6;
          if (t.inside(x, z, 2) && !busyAt(S, x, z, 1.5) && S._gh(x, z) > wl + 0.5) rows.push(['birch', x, z, rng.range(11, 15)]);
        }
      }
    }
  }

  // ---- the barn with its roundpole paddock
  let b = null;
  for (let k = 0; k < 6 && !b; k++) { const p = S._findSpot(48, 92, 13, 40); if (p && lakeD(p[0], p[1]) > 1.75) b = p; }
  if (b) {
    const ry = faceTo(b[0], b[1], sp.x, sp.z);
    const y = S._pad(b[0], b[1], 20, 22, ry, false, 3, true);
    swedishBarn(B, mul(M4(b[0], y, b[1], ry), M4(0, 0, -3.5)));
    S._block(b[0], b[1], 14);
    const T = M4(b[0], y, b[1], ry);
    const P = [[12, -12], [36, -12], [36, 12], [12, 12]].map(([lx, lz]) => V(lx, 0, lz).applyMatrix4(T));
    for (let k = 0; k < 4; k++) {
      const a = P[k], c = P[(k + 1) % 4];
      runPieces(S, a.x, a.z, c.x, c.z, 4.4, (TT, L) => roundpoleFence(B, TT, L, rng),
        (mx, mz) => !t.inside(mx, mz, 1) || S._gh(mx, mz) < wl + 0.4 || (S.route.length > 1 && H.polyDist(mx, mz, S.route) < 6) || busyAt(S, mx, mz, 0.5, 14));
    }
  }

  // ---- the boathouse on the shore, a jetty and a boat
  if (lake) {
    const toSite = Math.atan2(-lake.z, -lake.x);
    for (const da of [0.42, -0.42, 0.75, -0.75]) {
      const a = toSite + da;
      let sh = null;
      for (let r = lake.r * 0.5; r < lake.r * 1.7; r += 0.5) {
        const x = lake.x + Math.cos(a) * r, z = lake.z + Math.sin(a) * r;
        if (S._gh(x, z) > wl + 0.15) { sh = [x, z]; break; }
      }
      if (!sh || !t.inside(sh[0], sh[1], 10) || busyAt(S, sh[0], sh[1], 6)) continue;
      const ux = -Math.cos(a), uz = -Math.sin(a); // towards the lake
      const ry = faceTo(0, 0, ux, uz);
      const bx = sh[0] + ux * 0.6, bz = sh[1] + uz * 0.6;
      boathouse(B, M4(bx, wl + 0.55, bz, ry));
      // the jetty alongside, starting on the bank
      const px = -uz, pz = ux, jx = bx + px * 4.2 - ux * 2.5, jz = bz + pz * 4.2 - uz * 2.5;
      H.jetty(B, M4(jx, wl - 0.35, jz, ry), 15);
      H.boat(B, M4(jx + px * 2.6 + ux * 11, wl + 0.08, jz + pz * 2.6 + uz * 11, ry + 0.06, 0, 0, 0.55), rng.pick([0xf0f0ea, 0x2a5d8f, 0xb8322a]));
      S._block(bx, bz, 7);
      break;
    }
  }

  // ---- beyond the lake: the church and a few houses round it on the far shore
  if (lake) {
    const a = Math.atan2(lake.z, lake.x) + rng.range(-0.3, 0.3);
    S._churchAt = [lake.x + Math.cos(a) * (lake.r * 1.35 + 58), lake.z + Math.sin(a) * (lake.r * 1.35 + 58)];
  }
  S._afterBackdrop = () => swedishAfterBackdrop(S, H, F, ji);
}

function busyAt(S, x, z, r, skipFirst = 0) {
  for (let i = skipFirst ? 1 : 0; i < S.blockers.length; i++) { const b = S.blockers[i]; if (Math.hypot(b[0] - x, b[1] - z) < b[2] + r) return true; }
  return false;
}

// what can only be placed once the backdrop exists: the road beyond the site edge, the traffic,
// the church and its village out on the far shore
function swedishAfterBackdrop(S, H, Fin, ji) {
  const t = S.t, wl = t.waterLevel, rng = new RNG(S.seed + ':sweden2');
  const R = S.roadProf, W = S.info.roadW || 7.6;
  const Bd = new H.Batch([]);
  if (R) {
    const F = frames(R.P);
    F.forEach((f, i) => { f.i = i; });
    const yFn = (x, z, f) => (R.ins[f.i] ? t.heightAt(x, z) + 0.05 : R.prof[f.i] + 0.04);
    // the junction leaves a gap in the edge line on the site's side
    const J = Fin[ji];
    const gaps = J ? [{ x: J.x, z: J.z, r: 6.5, side: Math.sign(-J.x * J.nx - J.z * J.nz) || 1 }] : [];
    road(Bd, F, W, yFn, { gaps });
    // the cars: one lane each way, keeping to the right
    const lane = (dir) => {
      const pts = [];
      const L = dir > 0 ? F : [...F].reverse();
      for (let k = 0; k < L.length; k += 2) {
        const f = L[k], nx = f.nx * dir, nz = f.nz * dir;
        const x = f.x + nx * 1.9, z = f.z + nz * 1.9;
        pts.push(V(x, yFn(x, z, f) - 0.02, z));
      }
      return { pts };
    };
    const n = { low: 4, medium: 6, high: 8, ultra: 10 }[S.quality] ?? 6;
    S.traffic = new Traffic(S.group, S.mats, () => new H.Batch([]), [lane(1), lane(-1)], rng, n, { cruise: [11, 15.5] });
  }
  Bd.build(S.mats, S.group, false);
  // the church and a hamlet of red houses on the far shore
  if (S._churchAt && S.backdrop) {
    const B2 = new H.Batch([]);
    const ray = new THREE.Raycaster(), dn = V(0, -1, 0);
    const hitY = (x, z) => { ray.set(V(x, 900, z), dn); const h = ray.intersectObject(S.backdrop, false)[0]; return h ? h.point.y : null; };
    const [cx, cz] = S._churchAt;
    const cy = hitY(cx, cz);
    if (cy !== null && cy > wl + 0.8) {
      church(B2, M4(cx, cy - 0.4, cz, faceTo(cx, cz, 0, 0) + Math.PI / 2));
      for (let k = 0; k < 7; k++) {
        const a = rng.range(0, TAU), d = rng.range(26, 58), x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
        const y = hitY(x, z);
        if (y === null || y < wl + 0.8) continue;
        swedishHouse(B2, M4(x, y - 0.5, z, faceTo(x, z, 0, 0) + rng.range(-0.5, 0.5)), rng, { color: rng.next() < 0.8 ? FALU : 0xf0ece0 });
      }
    }
    B2.build(S.mats, S.group, true);
  }
}

// =========================================================================== the mine
export function mineSite(S, B, H) {
  const t = S.t, rng = S.rng, info = S.info, q = S.quality;
  addBuildingMaterials(S.mats);
  const sp = info.spawn || { x: 0, z: 0 }, O = { x: 0, z: 0 };
  const plain = (x, z) => Math.hypot(x, z) > 99;

  // ---- on the pit floor: lighting plants round the dig and the service bowser
  for (let i = 0; i < 3; i++) {
    const p = S._findSpot(15, 28, 2.6);
    if (!p) continue;
    lightTower(B, M4(p[0], S._gh(p[0], p[1]) - 0.05, p[1], faceTo(p[0], p[1], sp.x, sp.z) + Math.PI / 2), rng);
    S._block(p[0], p[1], 3.2);
  }
  const bw = S._findSpot(12, 24, 3);
  if (bw) {
    const T = M4(bw[0], S._gh(bw[0], bw[1]) - 0.03, bw[1], rng.range(0, TAU));
    H.bowser(B, T);
    S._fuelAt(T);
    S._block(bw[0], bw[1], 3.5);
  }

  // ---- the compound up on the plain: crib room, office, containers, fuel farm, utes
  const c = S._findSpot(104, 140, 13, 260, O);
  if (c) {
    const ry = faceTo(c[0], c[1], 0, 0);
    const y = S._pad(c[0], c[1], 26, 15, ry, true, 3.5);
    const T = (lx, lz, lry = 0) => mul(M4(c[0], y, c[1], ry), M4(lx, 0, lz, lry));
    H.siteCabin(B, T(-4.2, -3), { color: 0xeeeeea, w: 9 });
    H.siteCabin(B, T(5.2, -3), { color: 0xeeeeea, w: 7.3, doorColor: 0x1f4f8f });
    H.container(B, T(-1, -6.4), 0xd8d8d2);
    H.portaloo(B, T(-9.3, 2.5), 0x2a62b8);
    H.fuelTank(B, T(7.2, 4.4, 0.0));
    S._fuelAt(T(7.2, 4.4), 2.6);
    for (let k = 0; k < 3; k++) carModel(B, T(-6 + k * 3.1, 3.8, Math.PI / 2), 0xf4f4f0, 'ute');
    H.signBoard(B, T(-1.5, 6.6), 'CRIB ROOM · HI-VIS + HARD HAT', S.mats, S.group);
    for (let k = 0; k < 3; k++) giantTyre(B, T(11, -4.4 + k * 2.2), true);
    lightTower(B, T(-11.5, -6, 0.4), rng);
    S._block(c[0], c[1], 13);
  }
  // ---- the go-line: haul trucks and a dozer parked up on the plain
  const g = S._findSpot(104, 140, 12, 220, O);
  if (g) {
    const ry = faceTo(g[0], g[1], 0, 0);
    S._pad(g[0], g[1], 30, 18, ry, true, 4);
    const lx = Math.cos(ry), lz = -Math.sin(ry);
    const list = q === 'low' ? [] : [{ id: 'haultruck', x: g[0] - lx * 6, z: g[1] - lz * 6, ry }];
    if (q === 'high' || q === 'ultra') {
      list.push({ id: 'haultruck', x: g[0] + lx * 6, z: g[1] + lz * 6, ry, livery: 'white' });
      const d = S._findSpot(104, 140, 6, 160, O);
      if (d) list.push({ id: 'miningdozer', x: d[0], z: d[1], ry: rng.range(0, TAU) });
    }
    const pm = parkMachines(S, B, list);
    if (pm && q !== 'ultra') pm.traverse((o) => { o.castShadow = false; });
    S._block(g[0], g[1], 15);
  }
  // ---- the crusher, its conveyor and a spare tyre lying flat
  const k = S._findSpot(104, 140, 8, 160, O);
  if (k) {
    const ry = faceTo(k[0], k[1], 0, 0) + Math.PI / 2;
    const y = S._pad(k[0], k[1], 16, 6, ry, true, 3);
    H.crusher(B, M4(k[0], y, k[1], ry));
    conveyor(B, mul(M4(k[0], y, k[1], ry), M4(5.5, 0, 0)), 18, 7);
    S._block(k[0], k[1], 12);
  }
  for (let i = 0; i < 2; i++) {
    const p = S._findSpot(100, 140, 3, 60, O);
    if (p) { giantTyre(B, M4(p[0], S._gh(p[0], p[1]) - 0.1, p[1], rng.range(0, TAU)), false); S._block(p[0], p[1], 3); }
  }
  // ---- at the top of the ramp: the road rules and a roo warning out on the access road
  const route = S.route;
  if (route.length > 4) {
    const P = frames(resample(route, 4));
    const top = P.find((f) => Math.hypot(f.x, f.z) < 97) || P[2];
    const sx = top.x + top.nx * 8.2, sz = top.z + top.nz * 8.2;
    if (t.inside(sx, sz, 2)) signPost(B, M4(sx, S._gh(sx, sz) - 0.05, sz, faceTo(0, 0, -top.dx, -top.dz)), S.group, 'board', 'HAUL ROAD|GIVE WAY TO TRUCKS · 40', { w: 2.4, h: 0.6, y: 2.1, posts: 2 });
    const f2 = P[1], rx = f2.x + f2.nx * 8.2, rz = f2.z + f2.nz * 8.2;
    if (t.inside(rx, rz, 1)) signPost(B, M4(rx, S._gh(rx, rz) - 0.05, rz, faceTo(0, 0, -f2.dx, -f2.dz)), S.group, 'roo', '', { w: 1.0, h: 0.9, y: 1.9 });
  }
  // ---- termite mounds and spinifex out on the plain
  for (let i = 0; i < 26; i++) {
    const p = S._findSpot(96, 145, 1.5, 12, O);
    if (!p || !plain(p[0], p[1])) continue;
    termiteMound(B, M4(p[0], S._gh(p[0], p[1]), p[1], rng.range(0, TAU)), rng, rng.range(1.0, 3.2));
    S._block(p[0], p[1], 1.5);
  }
  const spin = [], geo = spinifexGeometry(rng, q === 'ultra' ? 56 : 36), geoFar = spinifexGeometry(rng, 14);
  const nSp = { low: 150, medium: 300, high: 500, ultra: 800 }[q] ?? 300;
  for (let i = 0; i < nSp * 3 && spin.length < nSp; i++) {
    const x = rng.range(-t.half + 2, t.half - 2), z = rng.range(-t.half + 2, t.half - 2);
    if (!plain(x, z) || !S._clearOf(x, z, 0.8)) continue;
    spin.push([x, S._gh(x, z) - 0.06, z, rng.range(0, TAU), rng.range(0.7, 1.5)]);
  }
  S._spinMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  instances(S, geo, S._spinMat, spin, 'spinifex', false);
  // and more of it scattered over the plain beyond the site, once the backdrop exists
  S._afterBackdrop = () => {
    const ray = new THREE.Raycaster(), dn = V(0, -1, 0), list = [];
    const n = { low: 250, medium: 600, high: 1000, ultra: 1600 }[q] ?? 600;
    for (let i = 0; i < n; i++) {
      const a = rng.range(0, TAU), r = t.half * 1.45 + Math.pow(rng.next(), 1.6) * 240;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (Math.max(Math.abs(x), Math.abs(z)) < t.half + 2) continue;
      ray.set(V(x, 900, z), dn);
      const h = ray.intersectObject(S.backdrop, false)[0];
      if (!h || (h.face && h.face.normal.y < 0.85)) continue;
      list.push([x, h.point.y - 0.06, z, rng.range(0, TAU), rng.range(0.8, 1.7)]);
    }
    instances(S, geoFar, S._spinMat, list, 'spinifex-far', false);
  };
}

// =========================================================================== the city
export function cityExtras(S, B, H, crane) {
  const t = S.t, info = S.info, rng = new RNG(S.seed + ':city2');
  addBuildingMaterials(S.mats);
  const lot = info.lot || 58;
  const road0 = lot + 2.6, road1 = lot + 12, m = (road0 + road1) / 2, rw = road1 - road0, far = 260;
  // ---- a frame going up in the corner of the lot under the tower crane, a mobile crane parked up
  const sx = crane ? Math.sign(crane.x) || 1 : 1, sz = crane ? Math.sign(crane.z) || 1 : 1;
  const cands = [[sx * (lot - 13), sz * (lot - 10.5)], [sx * (lot - 13), sz * (lot - 31)], [sx * (lot - 36), sz * (lot - 10.5)]];
  for (const [x, z] of cands) {
    if (crane && Math.abs(x - crane.x) < 16 && Math.abs(z - crane.z) < 12) continue;
    if (!S._clearOf(x, z, 9)) continue;
    frameBuilding(B, M4(x, S._gh(x, z) - 0.02, z, sz > 0 ? Math.PI : 0), rng, 20, 13, 6, 3);
    S._block(x, z, 14);
    break;
  }
  const mc = [[-sx * (lot - 15), sz * (lot - 14)], [-sx * (lot - 15), -sz * (lot - 14)], [sx * (lot - 15), -sz * (lot - 14)]];
  for (const [x, z] of mc) {
    if (!S._clearOf(x, z, 8)) continue;
    const I = { outX: 2.0, jack: 0.55 };
    parkMachines(S, B, [{
      id: 'mobilecrane', x, z, ry: faceTo(x, z, 0, 0) + Math.PI / 2, livery: 'white', hookDrop: 9,
      pose: { outX: I.outX, jack: I.jack, luff: 0.98, tele: 15, slew: 2.4 }, box: [0, 1.6, 0, 7.8, 3.2, 14.5],
    }]);
    break;
  }
  // ---- traffic lights at the junctions and zebra crossings over the avenues
  for (const [ax, az] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
    // the avenue meets the ring at (ax, az) * road1; corners either side of it
    const px = -az, pz = ax; // across the avenue
    for (const s of [-1, 1]) {
      const x = ax * (road1 + 1.0) + px * s * (rw / 2 + 0.9), z = az * (road1 + 1.0) + pz * s * (rw / 2 + 0.9);
      trafficLight(B, M4(x, 0.15, z, faceTo(x, z, x + ax * 10, z + az * 10)), s > 0 ? 0 : 2);
    }
    for (let k = -4; k <= 4; k++) {
      const cx = ax * (road1 + 4.5) + px * k * 1.05, cz = az * (road1 + 4.5) + pz * k * 1.05;
      const g = new THREE.PlaneGeometry(0.55, 3.2);
      g.rotateX(-Math.PI / 2);
      B.add('marking', g, 0xf0f0ea, M4(cx, 0.176, cz, Math.atan2(ax, az)), { uv: false, dirt: 0, noise: 0.02 });
    }
  }
  // ---- traffic round the ring road and in and out along the avenues (keeping right)
  const o = 1.55, inner = m - o, outer = m + o, F = road1 + far - 12, y = 0.17;
  const lanes = [
    roundPath([[-inner, -inner], [inner, -inner], [inner, inner], [-inner, inner], [-inner, -inner]], 6, true),
    roundPath([[-outer, -outer], [-outer, outer], [outer, outer], [outer, -outer], [-outer, -outer]], 8, true),
    roundPath([[-o, -F], [-o, -inner], [inner, -inner], [inner, o], [F, o]], 6, false),
    roundPath([[F, -o], [inner, -o], [inner, inner], [-o, inner], [-o, F]], 6, false),
    roundPath([[-F, o], [-inner, o], [-inner, -inner], [o, -inner], [o, -F]], 6, false),
  ].map((P) => ({ pts: P.map(([x, z]) => V(x, y, z)) }));
  const n = { low: 6, medium: 10, high: 14, ultra: 20 }[S.quality] ?? 10;
  S.traffic = new Traffic(S.group, S.mats, () => new H.Batch([]), lanes, rng, n, { cruise: [8, 12.5] });
}
