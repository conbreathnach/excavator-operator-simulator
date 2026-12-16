// Garage thumbnails: machines in their paint, attachments on their own and each site as a little
// block of its ground, on a transparent background. A small renderer of its own (alpha, same tone
// mapping as the game) draws them one at a time, so the menu never stalls a frame; the pictures
// stay cached as data URLs.
import * as THREE from 'three';
import { disposeTree } from '../gfx/dispose.js';
import { ExcavatorRig } from '../machine/rig.js';
import { buildVehicleModel } from '../machine/vehicleModel.js';
import { vehicleQ } from '../machine/vehicle.js';
import { machineById, LIVERIES, configureSpec } from '../machine/specs.js';
import { Terrain } from '../world/terrain.js';
import { mapById, generateMap } from '../world/maps.js';

const W = 384, H = 240;
const cache = new Map(); // key -> Promise<dataURL>
const queue = [];
let renderer = null, scene = null, camera = null, busy = false;

function setup() {
  if (renderer) return;
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xe8eef8, 0x4a4136, 1.5));
  const sun = new THREE.DirectionalLight(0xfff4e2, 2.4);
  sun.position.set(6, 10, 8);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0xcfe0ff, 0.9);
  rim.position.set(-8, 5, -6);
  scene.add(rim);
  camera = new THREE.PerspectiveCamera(28, W / H, 0.1, 2000);
}

// the machine posed as in the showroom, at rest in the middle of its range
function build(machineId, liveryId, loadout) {
  const spec = configureSpec(machineById(machineId), loadout);
  const liv = LIVERIES.find((l) => l.id === liveryId) || LIVERIES[0];
  if (spec.tools) {
    const m = buildVehicleModel(spec, liv, loadout);
    const { q, lim } = vehicleQ(spec);
    const mid = (r, f) => r[0] + (r[1] - r[0]) * f;
    if (spec.kind === 'loader' || spec.kind === 'tele') q.lift = mid(lim.lift, 0.12);
    if (spec.kind === 'dozer') q.blade = mid(lim.blade, 0.5);
    if (m.impl && m.impl.pose) m.impl.pose(q);
    return { root: m.root };
  }
  const rig = new ExcavatorRig(spec, liv, loadout);
  const a = rig.arm, mid = (lo, hi, f) => lo + (hi - lo) * f;
  rig.pose({
    swing: 0, boom: mid(a.boomMin, a.boomMax, 0.42), stick: mid(a.stickMin, a.stickMax, 0.5), bucket: mid(a.bucketMin, a.bucketMax, 0.45),
    offset: 0, blade: 0.25, tilt: 0, rotate: 0, thumb: 0.6, grip: 0.5, hammer: 0, augerAngle: 0, vibe: 0, rotorAngle: 0, wheelAngle: 0, trackL: 0, trackR: 0,
  });
  return { root: rig.root, tool: rig.tool.group };
}

// ---------------------------------------------------------------- sites
// The site's own ground, generated at a quarter of the game's resolution: a block of terrain with
// its strata down the sides, its water, and the trees, towers or houses that say what it is.
const lin = (c) => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
const mixc = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
const hash = (i, j) => { const x = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return x - Math.floor(x); };

function buildSite(mapId, seed) {
  const map = mapById(mapId), pal = map.palette || {};
  const t = new Terrain({ N: 256, cell: 0.8, chunk: 64 });
  const info = generateMap(t, map, seed);
  const S = 2, n = t.N / S, half = t.half;
  const surf = {
    grass: pal.grassLight ? mixc(pal.grassLight, pal.grassDark, 0.45) : [0.33, 0.46, 0.2],
    gravel: pal.fines || [0.55, 0.53, 0.5], sand: pal.sand || [0.84, 0.69, 0.48], snow: [0.9, 0.92, 0.95],
    forest: [0.23, 0.29, 0.15], laterite: pal.laterite || [0.6, 0.29, 0.15],
  }[pal.surface] || [0.5, 0.48, 0.44];
  const dirt = pal.dirt || [0.33, 0.26, 0.18], clay = pal.clay || [0.55, 0.45, 0.33], rock = pal.rock || [0.5, 0.49, 0.47];
  const conc = pal.concrete || [0.6, 0.6, 0.58], mud = pal.mud || [0.3, 0.25, 0.2];
  const water = t.waterLevel;
  const at = (i, j) => t.idx(Math.min(t.N, i * S), Math.min(t.N, j * S));
  let minH = Infinity;
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) minH = Math.min(minH, t.h[at(i, j)]);
  const base = minH - 6;
  const g = new THREE.Group();
  // top surface, coloured by what lies there
  const pos = [], col = [], idx = [];
  const c = new THREE.Color();
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const k = at(i, j), hk = t.h[k];
      pos.push(t.wx(i * S), hk, t.wz(j * S));
      const dx = t.h[at(Math.min(n, i + 1), j)] - t.h[at(Math.max(0, i - 1), j)];
      const dz = t.h[at(i, Math.min(n, j + 1))] - t.h[at(i, Math.max(0, j - 1))];
      const slope = Math.hypot(dx, dz) / (4 * t.cell);
      let cc = surf;
      if (hk < water - 0.2) cc = mud;
      else if (hk - t.loose[k] - t.rock[k] < 0.05) cc = pal.bands ? pal.bands[Math.abs(Math.floor(hk / 2.5)) % pal.bands.length] : rock;
      else if (t.crust[k] > 0.005) cc = conc;
      else if (slope > 0.85) cc = mixc(dirt, clay, 0.35);
      else if (slope > 0.5) cc = mixc(surf, dirt, 0.5);
      const v = 0.92 + hash(i, j) * 0.16;
      c.copy(lin(cc)).multiplyScalar(v);
      col.push(c.r, c.g, c.b);
    }
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = j * (n + 1) + i, b = a + 1, d = a + n + 1, e = d + 1;
    idx.push(a, d, b, b, d, e);
  }
  const top = new THREE.BufferGeometry();
  top.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  top.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  top.setIndex(idx);
  top.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  g.add(new THREE.Mesh(top, mat));
  // the four sides: topsoil, subsoil, then rock to the foot of the block
  const sp = [], sc = [], sn = [], si = [];
  const cTop = lin(dirt), cMid = lin(clay), cBot = lin(rock).multiplyScalar(0.75);
  const side = (pts, nx, nz) => {
    for (let q = 0; q < pts.length; q++) {
      const [x, z, hh] = pts[q], o = sp.length / 3;
      const mid = Math.max(base + 0.5, hh - 1.2);
      for (const [y, cl] of [[hh, cTop], [mid, cMid], [base, cBot]]) { sp.push(x, y, z); sc.push(cl.r, cl.g, cl.b); sn.push(nx, 0, nz); }
      if (q > 0) for (let r = 0; r < 2; r++) { const a = o - 3 + r, b = o + r; si.push(a, a + 1, b, b, a + 1, b + 1); }
    }
  };
  const edge = (f) => { const out = []; for (let q = 0; q <= n; q++) out.push(f(q)); return out; };
  side(edge((q) => [t.wx(q * S), half, t.h[at(q, n)]]), 0, 1);
  side(edge((q) => [t.wx((n - q) * S), -half, t.h[at(n - q, 0)]]), 0, -1);
  side(edge((q) => [half, t.wz((n - q) * S), t.h[at(n, n - q)]]), 1, 0);
  side(edge((q) => [-half, t.wz(q * S), t.h[at(0, q)]]), -1, 0);
  const sides = new THREE.BufferGeometry();
  sides.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  sides.setAttribute('color', new THREE.Float32BufferAttribute(sc, 3));
  sides.setAttribute('normal', new THREE.Float32BufferAttribute(sn, 3));
  sides.setIndex(si);
  g.add(new THREE.Mesh(sides, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })));
  // water: a block up to the water line (ice in the highlands)
  if (water > minH + 0.05) {
    const wm = new THREE.MeshLambertMaterial(map.snow ? { color: lin([0.78, 0.86, 0.92]) } : { color: lin([0.16, 0.36, 0.45]), transparent: true, opacity: 0.88 });
    const wb = new THREE.Mesh(new THREE.BoxGeometry(2 * half - 0.1, water - base, 2 * half - 0.1), wm);
    wb.position.y = (water + base) / 2;
    g.add(wb);
  }
  // what stands on it
  const grow = (k) => { const hk = t.h[k]; return hk > water + 0.3 && t.crust[k] < 0.005 && hk - t.loose[k] - t.rock[k] > 0.3; };
  const trees = { forest: 420, sweden: 150, ireland: 50, countryside: 45, coast: 14 }[map.id] || 0;
  if (trees) {
    const conifer = map.id === 'forest' || map.id === 'sweden';
    const geo = conifer ? new THREE.ConeGeometry(2.1, 9, 7) : new THREE.SphereGeometry(3, 8, 6);
    const tm = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: lin(conifer ? [0.14, 0.24, 0.12] : [0.2, 0.33, 0.13]) }), trees);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc3 = new THREE.Vector3();
    let placed = 0;
    for (let tries = 0; tries < trees * 8 && placed < trees; tries++) {
      const u = hash(tries, 7.3), w = hash(3.1, tries);
      const x = (u * 2 - 1) * (half - 4), z = (w * 2 - 1) * (half - 4);
      if (Math.hypot(x, z) < 34) continue; // the clearing where the work is
      const k = t.idx(Math.round(t.gx(x)), Math.round(t.gz(z)));
      if (!grow(k)) continue;
      const s = 0.75 + hash(tries, 1.7) * 0.5;
      m4.compose(new THREE.Vector3(x, t.h[k] + (conifer ? 4.5 : 3) * s, z), q, sc3.set(s, s, s));
      tm.setMatrixAt(placed++, m4);
    }
    tm.count = placed;
    g.add(tm);
  }
  const boxes = [];
  if (map.id === 'city') { // towers round the lot
    for (let a = -half + 12; a < half; a += 26) for (const s of [-1, 1]) {
      boxes.push([a, s * (half - 14), 18, 18, 14 + hash(a, s) * 26]);
      if (Math.abs(a) < half - 20) boxes.push([s * (half - 14), a, 18, 18, 14 + hash(s, a) * 26]);
    }
  }
  if (info.plots) for (const p of info.plots) boxes.push([p.x, p.z, p.hx * 2, p.hz * 2, p.size === 'big' ? 9 : 5.5, p.ry]);
  if (boxes.length) {
    const bm = new THREE.MeshLambertMaterial({ color: lin([0.66, 0.64, 0.6]) });
    const roof = new THREE.MeshLambertMaterial({ color: lin([0.42, 0.24, 0.2]) });
    for (const [x, z, w, d, hh, ry = 0] of boxes) {
      const k = t.idx(Math.round(t.gx(x)), Math.round(t.gz(z)));
      const y0 = t.h[k];
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), bm);
      b.position.set(x, y0 + hh / 2, z);
      b.rotation.y = ry;
      g.add(b);
      if (map.id === 'demolition') { const r = new THREE.Mesh(new THREE.BoxGeometry(w + 0.6, 0.6, d + 0.6), roof); r.position.set(x, y0 + hh + 0.3, z); r.rotation.y = ry; g.add(r); }
    }
  }
  return { root: g, dir: [Math.sin(0.8), 0.82, Math.cos(0.8)] };
}

function shoot(make) {
  setup();
  const { root, tool, dir: d = [Math.sin(0.72), 0.36, Math.cos(0.72)] } = make();
  scene.add(root);
  root.updateMatrixWorld(true);
  // an attachment on its own: everything else of the machine is left out of the picture
  if (tool) {
    const keep = new Set();
    tool.traverse((o) => { if (o.name !== 'coupler') keep.add(o); else o.visible = false; }); // the quick coupler stays on the machine
    root.traverse((o) => { if (o.isMesh && !keep.has(o)) o.visible = false; });
  }
  // only what shows: hidden parts (spare tools, helpers) would push the subject off centre.
  // Each part keeps its own box (hoses and rams are rebuilt by the pose, so it is recomputed)
  const parts = [], box = new THREE.Box3();
  root.traverseVisible((o) => {
    if (!o.isMesh || !o.geometry || (o.material && o.material.visible === false)) return;
    if (o.isInstancedMesh) { o.computeBoundingBox(); parts.push([o, o.boundingBox]); box.union(new THREE.Box3().copy(o.boundingBox).applyMatrix4(o.matrixWorld)); return; }
    o.geometry.computeBoundingBox();
    parts.push([o, o.geometry.boundingBox]);
    box.union(new THREE.Box3().copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld));
  });
  const c = box.getCenter(new THREE.Vector3()), r = Math.max(0.5, box.getSize(new THREE.Vector3()).length() / 2);
  // a three-quarter view from the front left and above, well back
  const dir = new THREE.Vector3(...d).normalize();
  camera.clearViewOffset();
  camera.position.copy(c).addScaledVector(dir, (r / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.1);
  camera.lookAt(c);
  camera.updateMatrixWorld(true);
  // then crop the picture to the parts' corners as they land on screen
  let x0 = 1, x1 = -1, y0 = 1, y1 = -1;
  const p = new THREE.Vector3();
  for (const [o, b] of parts) {
    for (let i = 0; i < 8; i++) {
      p.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(o.matrixWorld).project(camera);
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
  }
  let w = ((x1 - x0) / 2) * W * 1.1, h = ((y1 - y0) / 2) * H * 1.1;
  if (w / h < W / H) w = (h * W) / H; else h = (w * H) / W;
  const cx = ((x0 + x1) / 4 + 0.5) * W, cy = (0.5 - (y0 + y1) / 4) * H;
  camera.setViewOffset(W, H, cx - w / 2, cy - h / 2, w, h);
  renderer.render(scene, camera);
  const url = renderer.domElement.toDataURL('image/png');
  scene.remove(root);
  disposeTree(root, true);
  return url;
}

// the pictures asked for last are drawn first (they are the ones in sight), in the order asked
let batch = 0, open = false;
function pump() {
  if (busy || !queue.length) return;
  busy = true;
  setTimeout(() => {
    let bi = -1;
    for (let i = 0; i < queue.length; i++) if (bi < 0 || queue[i].batch > queue[bi].batch) bi = i;
    const job = bi < 0 ? null : queue.splice(bi, 1)[0];
    if (!job) { busy = false; return; } // released while waiting
    try { job.resolve(shoot(job.make)); } catch (e) { console.warn('thumb', job.key, e); cache.delete(job.key); job.resolve(''); }
    busy = false;
    pump();
  }, 16);
}

function request(key, make) {
  let pr = cache.get(key);
  if (pr) return pr;
  if (!open) { open = true; batch++; queueMicrotask(() => { open = false; }); }
  pr = new Promise((resolve) => queue.push({ key, make, batch, resolve }));
  cache.set(key, pr);
  pump();
  return pr;
}

// a picture of the machine in that paint; loadout is the one it is shown with
export const machineThumb = (id, livery, loadout) => request(`m|${id}|${livery}`, () => ({ root: build(id, livery, loadout).root })); // the whole machine

// the attachment of that loadout on its own (on wheel loaders, dozers… the machine carrying it)
export const toolThumb = (id, livery, loadout) => request(`t|${id}|${loadout.tool}|${loadout.size}|${livery}`, () => {
  const b = build(id, livery, { ...loadout, tilt: false, thumb: false, tiltGrip: false });
  return b.tool ? { ...b, dir: [Math.sin(1.1), 0.3, Math.cos(1.1)] } : b;
});

// the site generated from that seed, as a block of ground
export const siteThumb = (mapId, seed) => request(`s|${mapId}|${seed}`, () => buildSite(mapId, seed));

// the game starts: give the extra context back, keep the pictures
export function releaseThumbs() {
  for (const job of queue.splice(0)) { cache.delete(job.key); job.resolve(''); }
  if (!renderer) return;
  renderer.dispose();
  renderer.forceContextLoss();
  renderer = scene = camera = null;
}
