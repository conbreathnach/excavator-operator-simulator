// Site definitions: texture palettes, soil strata and procedural terrain for each map type.
import { Noise, RNG } from '../core/rng.js';
import { clamp, smoothstep, lerp } from '../core/util.js';
import { LOOSE_SOIL, LOOSE_SUB, LOOSE_RUBBLE, LOOSE_GRAVEL } from './terrain.js';

const TAU = Math.PI * 2;

// Version of the site generators. Bump it whenever a generator lays out a different site for the
// same seed: a save keeps only the ground that was dug, and regenerates the rest from the seed.
export const GEN_VERSION = 1;

export const MAPS = [
  {
    id: 'countryside', name: 'Countryside Farm', icon: '🌾',
    desc: 'Green fields, a farm pond and soft topsoil over clay. A good place to learn.',
    palette: {
      surface: 'grass', topsoil: 'dirt', subsoil: 'clay', bedrock: 'granite',
      dirt: [0.33, 0.24, 0.15], dirtDark: [0.24, 0.17, 0.1], clay: [0.6, 0.44, 0.27], clay2: [0.5, 0.4, 0.31],
      rock: [0.5, 0.49, 0.47], mud: [0.27, 0.2, 0.13], mudGrass: true,
    },
    strata: { topsoil: 0.3, subHard: 1.0, topHard: 0.55, reposeLoose: 37, reposeNatural: 76 },
    sky: { hours: 10.5, overcast: 0.15 }, grass: 1, stoneDensity: 0.6,
  },
  {
    id: 'city', name: 'City Centre Lot', icon: '🏙️',
    desc: 'A tight downtown plot between towers. Break up the old slab, dig the basement, mind the buried services.',
    palette: {
      surface: 'gravel', topsoil: 'dirt', subsoil: 'clay', bedrock: 'concrete', rubbleGen: 'rubble', yard: true,
      dirt: [0.3, 0.25, 0.19], dirtDark: [0.22, 0.18, 0.14], clay: [0.55, 0.48, 0.38], clay2: [0.45, 0.42, 0.38],
      fines: [0.55, 0.53, 0.5], rock: [0.62, 0.61, 0.58], concrete: [0.62, 0.61, 0.58], mud: [0.25, 0.22, 0.18],
      gravelStones: [[0.64, 0.63, 0.6], [0.57, 0.56, 0.53], [0.69, 0.67, 0.63], [0.5, 0.49, 0.47], [0.6, 0.53, 0.47]],
      rubbleStones: [[0.62, 0.61, 0.58], [0.55, 0.54, 0.5], [0.56, 0.38, 0.3], [0.45, 0.44, 0.42]], rubbleGap: [0.33, 0.32, 0.3],
    },
    strata: { topsoil: 0.6, subHard: 1.1, topHard: 0.7, reposeLoose: 36, reposeNatural: 80 },
    sky: { hours: 14, overcast: 0.35 }, grass: 0, stoneDensity: 0.9,
  },
  {
    id: 'quarry', name: 'Granite Quarry', icon: '⛰️',
    desc: 'A terraced pit with shallow bedrock, boulders and stockpiles. Bring the rock breaker.',
    palette: {
      surface: 'gravel', topsoil: 'dirt', subsoil: 'clay', bedrock: 'granite', rubbleGen: 'rubble',
      dirt: [0.4, 0.34, 0.27], dirtDark: [0.3, 0.26, 0.21], clay: [0.62, 0.52, 0.4], clay2: [0.55, 0.5, 0.45],
      fines: [0.5, 0.48, 0.45], rock: [0.56, 0.54, 0.52], rockFeldspar: [0.75, 0.62, 0.56], mud: [0.33, 0.3, 0.26],
    },
    strata: { topsoil: 0.25, subHard: 1.3, topHard: 0.8, reposeLoose: 38, reposeNatural: 80 },
    sky: { hours: 11.5, overcast: 0.1 }, grass: 0, stoneDensity: 1.6,
  },
  {
    id: 'forest', name: 'Logging Forest', icon: '🌲',
    desc: 'A clearing deep in the woods with stumps, logs and a creek. Try the grapple.',
    palette: {
      surface: 'forest', topsoil: 'dirt', subsoil: 'clay', bedrock: 'granite',
      dirt: [0.22, 0.16, 0.1], dirtDark: [0.15, 0.11, 0.07], clay: [0.55, 0.45, 0.32], clay2: [0.48, 0.42, 0.34],
      rock: [0.47, 0.47, 0.45], mud: [0.2, 0.15, 0.1], mudGrass: false,
    },
    strata: { topsoil: 0.45, subHard: 1.0, topHard: 0.6, reposeLoose: 36, reposeNatural: 75 },
    sky: { hours: 9.5, overcast: 0.3 }, grass: 0.5, stoneDensity: 0.8,
  },
  {
    id: 'desert', name: 'Desert Pipeline', icon: '🏜️',
    desc: 'Hot sand dunes over sandstone. Sand flows - trench walls will not stand steep.',
    palette: {
      surface: 'sand', topsoil: 'sand', subsoil: 'clay', bedrock: 'sandstone', rubbleGen: 'rubble',
      sand: [0.84, 0.69, 0.48], clay: [0.72, 0.45, 0.3], clay2: [0.66, 0.4, 0.27], dirt: [0.7, 0.55, 0.38],
      rock: [0.72, 0.5, 0.34], mud: [0.6, 0.45, 0.32], rubbleGap: [0.35, 0.22, 0.15],
      rubbleStones: [[0.74, 0.52, 0.34], [0.66, 0.42, 0.28], [0.8, 0.62, 0.43]],
    },
    strata: { topsoil: 1.2, subHard: 1.2, topHard: 0.4, reposeLoose: 33, reposeNatural: 36, sandy: true, swell: 1.12 },
    sky: { hours: 13, overcast: 0.0 }, grass: 0, stoneDensity: 0.35,
  },
  {
    id: 'winter', name: 'Frozen Highlands', icon: '❄️',
    desc: 'Snow over frost-hard ground and a frozen tarn. The first half metre fights back.',
    palette: {
      surface: 'snow', topsoil: 'dirt', subsoil: 'clay', bedrock: 'granite',
      dirt: [0.27, 0.22, 0.17], dirtDark: [0.2, 0.16, 0.12], clay: [0.52, 0.45, 0.38], clay2: [0.46, 0.43, 0.4],
      rock: [0.46, 0.47, 0.48], mud: [0.3, 0.27, 0.25],
    },
    strata: { topsoil: 0.35, frost: 0.5, subHard: 1.1, topHard: 0.6, reposeLoose: 38, reposeNatural: 80 },
    sky: { hours: 11, overcast: 0.55 }, grass: 0, stoneDensity: 0.7, snow: true,
  },
  {
    id: 'coast', name: 'Harbour Coast', icon: '⚓',
    desc: 'A beach between dunes and the sea. Dig close to the water and the hole floods.',
    palette: {
      surface: 'sand', topsoil: 'sand', subsoil: 'clay', bedrock: 'granite',
      sand: [0.86, 0.79, 0.62], clay: [0.5, 0.47, 0.42], clay2: [0.44, 0.43, 0.41], dirt: [0.62, 0.55, 0.42],
      rock: [0.42, 0.42, 0.41], mud: [0.45, 0.4, 0.33],
    },
    strata: { topsoil: 1.6, subHard: 1.0, topHard: 0.35, reposeLoose: 32, reposeNatural: 34, reposeWet: 20, sandy: true, swell: 1.1 },
    sky: { hours: 15.5, overcast: 0.2 }, grass: 0.35, stoneDensity: 0.4,
  },
  {
    id: 'ireland', name: 'Irish Countryside', icon: '☘️',
    desc: 'Drumlin fields of the west: drystone walls, hawthorn hedges, a farmyard and a boreen. Wet peat over boulder clay and limestone.',
    palette: {
      surface: 'grass', topsoil: 'peat', subsoil: 'clay', bedrock: 'limestone',
      grassDark: [0.09, 0.23, 0.05], grassLight: [0.34, 0.58, 0.15], grassDry: [0.5, 0.53, 0.25], soil: [0.15, 0.11, 0.07],
      peat: [0.17, 0.12, 0.08], peatDark: [0.09, 0.065, 0.045], dirt: [0.17, 0.12, 0.08], dirtDark: [0.1, 0.07, 0.05],
      clay: [0.52, 0.48, 0.42], clay2: [0.44, 0.42, 0.39], rock: [0.63, 0.63, 0.61], mud: [0.19, 0.14, 0.09], mudGrass: true,
      stones: [[0.62, 0.62, 0.6], [0.55, 0.55, 0.53], [0.7, 0.69, 0.65], [0.45, 0.44, 0.43]],
      rubbleStones: [[0.64, 0.64, 0.62], [0.56, 0.56, 0.54], [0.7, 0.7, 0.67]], fines: [0.5, 0.49, 0.46],
    },
    strata: { topsoil: 0.45, subHard: 1.15, topHard: 0.4, reposeLoose: 36, reposeNatural: 70 },
    sky: { hours: 12.5, overcast: 0.6 }, grass: 1.4, stoneDensity: 0.75,
  },
  {
    id: 'sweden', name: 'Swedish Lakeside Town', icon: '🏡',
    desc: 'Falu-red wooden houses on a main road, birch, pine and spruce, a lake and smooth granite slabs. Thin till over hard bedrock.',
    palette: {
      surface: 'grass', topsoil: 'dirt', subsoil: 'clay', bedrock: 'granite',
      grassDark: [0.11, 0.21, 0.07], grassLight: [0.36, 0.5, 0.19], grassDry: [0.6, 0.56, 0.32], soil: [0.2, 0.16, 0.11],
      dirt: [0.26, 0.2, 0.14], dirtDark: [0.18, 0.14, 0.1], clay: [0.5, 0.5, 0.48], clay2: [0.42, 0.43, 0.42],
      rock: [0.55, 0.5, 0.48], rockFeldspar: [0.8, 0.56, 0.5], mud: [0.25, 0.21, 0.16], mudGrass: true,
      stones: [[0.6, 0.55, 0.52], [0.5, 0.48, 0.47], [0.72, 0.6, 0.56], [0.4, 0.4, 0.41]],
      rubbleStones: [[0.6, 0.54, 0.51], [0.7, 0.58, 0.54], [0.46, 0.45, 0.45]],
    },
    strata: { topsoil: 0.3, subHard: 1.25, topHard: 0.6, reposeLoose: 37, reposeNatural: 78 },
    sky: { hours: 14.5, overcast: 0.25 }, grass: 1.1, stoneDensity: 1.1,
  },
  {
    id: 'mine', name: 'Pilbara Iron Ore Mine', icon: '⛏️',
    desc: 'A deep open pit in red Australian dirt: benches of banded iron, a wide haul road, a blasted muckpile and giant trucks. Bring the biggest machine.',
    palette: {
      surface: 'laterite', topsoil: 'laterite', subsoil: 'clay', bedrock: 'sandstone', rubbleGen: 'rubble',
      laterite: [0.6, 0.29, 0.15], lateriteDark: [0.45, 0.2, 0.11], dirt: [0.6, 0.3, 0.16], dirtDark: [0.45, 0.21, 0.12],
      clay: [0.74, 0.46, 0.26], clay2: [0.64, 0.38, 0.22], rock: [0.5, 0.27, 0.18], mud: [0.5, 0.26, 0.15],
      bands: [[0.52, 0.22, 0.14], [0.3, 0.26, 0.27], [0.62, 0.32, 0.18], [0.42, 0.37, 0.38], [0.7, 0.42, 0.22], [0.36, 0.18, 0.12]],
      rubbleGap: [0.36, 0.17, 0.1], rubbleStones: [[0.52, 0.26, 0.17], [0.34, 0.3, 0.31], [0.62, 0.34, 0.2], [0.44, 0.22, 0.15]],
      fines: [0.62, 0.36, 0.22], gravelStones: [[0.55, 0.3, 0.2], [0.4, 0.34, 0.33], [0.66, 0.4, 0.25], [0.46, 0.24, 0.15]],
      stones: [[0.36, 0.2, 0.13], [0.5, 0.28, 0.18], [0.4, 0.35, 0.34]],
    },
    strata: { topsoil: 0.5, subHard: 1.35, topHard: 0.75, reposeLoose: 37, reposeNatural: 82, swell: 1.3 },
    sky: { hours: 12, overcast: 0.0 }, grass: 0.12, stoneDensity: 1.4,
  },
  {
    id: 'demolition', name: 'Demolition Yard', icon: '🏚️', demo: true,
    desc: 'Houses, a garage, an office block and a steel shed to take down, built bit by bit: studs, insulation, cables, pipes, plasterboard, trusses and tiles. Strip them, pull them apart and sort the waste into the skips.',
    palette: {
      surface: 'gravel', topsoil: 'dirt', subsoil: 'clay', bedrock: 'concrete', rubbleGen: 'rubble', yard: true,
      dirt: [0.31, 0.26, 0.2], dirtDark: [0.22, 0.18, 0.14], clay: [0.55, 0.48, 0.38], clay2: [0.45, 0.42, 0.38],
      fines: [0.56, 0.54, 0.5], rock: [0.62, 0.61, 0.58], concrete: [0.64, 0.63, 0.6], mud: [0.25, 0.22, 0.18],
      gravelStones: [[0.64, 0.63, 0.6], [0.57, 0.56, 0.53], [0.69, 0.67, 0.63], [0.5, 0.49, 0.47], [0.58, 0.46, 0.4]],
      // compacted hardcore: crushed concrete and stone with some brick in it, dusty between
      rubbleStones: [[0.6, 0.59, 0.56], [0.5, 0.33, 0.26], [0.55, 0.54, 0.51], [0.45, 0.32, 0.26], [0.45, 0.44, 0.42], [0.65, 0.63, 0.59]], rubbleGap: [0.36, 0.34, 0.31],
    },
    strata: { topsoil: 0.6, subHard: 1.1, topHard: 0.7, reposeLoose: 36, reposeNatural: 80 },
    sky: { hours: 11, overcast: 0.3 }, grass: 0, stoneDensity: 0.7,
  },
];

// the demolition yard's plots: footprints of each kind of building (half sizes, as demo/plans.js
// lays them out with their paths and yards), and the kinds that fit each size of plot
const DEMO_FOOT = { brick: [5.925, 6.45], render: [5.925, 6.45], swedish: [6.4, 5.2], garage: [3.2, 4.55], office: [7.5, 7.5], shed: [9.1, 14] };
const DEMO_KINDS = { house: ['brick', 'render', 'swedish', 'brick'], small: ['garage'], big: ['office', 'shed'] };

export const mapById = (id) => MAPS.find((m) => m.id === id) || MAPS[0];

// --------------------------------------------------------------------------- helpers
function each(t, fn) {
  const N = t.N, W = N + 1;
  for (let j = 0; j <= N; j++) {
    const z = t.wz(j);
    for (let i = 0; i <= N; i++) fn(j * W + i, t.wx(i), z, i, j);
  }
}

function addPile(t, x, z, radius, height, type = LOOSE_SOIL, rng = null) {
  const r = radius / t.cell;
  const fi = t.gx(x), fj = t.gz(z);
  const i0 = Math.max(0, Math.floor(fi - r)), i1 = Math.min(t.N, Math.ceil(fi + r));
  const j0 = Math.max(0, Math.floor(fj - r)), j1 = Math.min(t.N, Math.ceil(fj + r));
  const ph = rng ? rng.range(0, 6.28) : 0;
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const dx = i - fi, dz = j - fj;
      const ang = Math.atan2(dz, dx);
      const rr = r * (1 + 0.12 * Math.sin(ang * 3 + ph) + 0.06 * Math.sin(ang * 5 + ph * 2));
      const d = Math.sqrt(dx * dx + dz * dz) / rr;
      if (d >= 1) continue;
      // conical heap with a rounded top
      const hh = height * Math.min(1, (1 - d) * 1.25) * (1 - 0.15 * Math.max(0, 0.25 - (1 - d)) * 4);
      const k = j * (t.N + 1) + i;
      t.h[k] += hh;
      t.loose[k] += hh;
      t.ltype[k] = type;
      t.dist[k] = 255;
    }
}

function roadStrip(t, pts, width, fn) {
  // fn(k, d, s) for vertices within width/2 of polyline
  const hw = width / 2;
  for (let s = 0; s < pts.length - 1; s++) {
    const [ax, az] = pts[s], [bx, bz] = pts[s + 1];
    const minX = Math.min(ax, bx) - hw - 1, maxX = Math.max(ax, bx) + hw + 1;
    const minZ = Math.min(az, bz) - hw - 1, maxZ = Math.max(az, bz) + hw + 1;
    const i0 = Math.max(0, Math.floor(t.gx(minX))), i1 = Math.min(t.N, Math.ceil(t.gx(maxX)));
    const j0 = Math.max(0, Math.floor(t.gz(minZ))), j1 = Math.min(t.N, Math.ceil(t.gz(maxZ)));
    const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const x = t.wx(i), z = t.wz(j);
        const u = clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1);
        const px = ax + dx * u, pz = az + dz * u;
        const d = Math.hypot(x - px, z - pz);
        if (d < hw + 1) fn(j * (t.N + 1) + i, d, u);
      }
  }
}

// centripetal Catmull-Rom through [[x, z], ...] (the curve the lorries follow), resampled about every `step` m
function densify(ctrl, step = 1) {
  const P = ctrl.map(([x, z]) => ({ x, z })), n = P.length;
  if (n < 2) return ctrl.slice();
  const ext = (a, b) => ({ x: 2 * a.x - b.x, z: 2 * a.z - b.z });
  const out = [];
  out.at = [];
  for (let s = 0; s < n - 1; s++) {
    out.at.push(out.length);
    const p0 = s > 0 ? P[s - 1] : ext(P[0], P[1]), p1 = P[s], p2 = P[s + 1];
    const p3 = s + 2 < n ? P[s + 2] : ext(P[n - 1], P[n - 2]);
    let d0 = Math.hypot(p1.x - p0.x, p1.z - p0.z) ** 0.5, d1 = Math.hypot(p2.x - p1.x, p2.z - p1.z) ** 0.5, d2 = Math.hypot(p3.x - p2.x, p3.z - p2.z) ** 0.5;
    if (d1 < 1e-4) d1 = 1;
    if (d0 < 1e-4) d0 = d1;
    if (d2 < 1e-4) d2 = d1;
    const tan = (a0, a1, a2, a3) => [
      ((a1 - a0) / d0 - (a2 - a0) / (d0 + d1) + (a2 - a1) / d1) * d1,
      ((a2 - a1) / d1 - (a3 - a1) / (d1 + d2) + (a3 - a2) / d2) * d1,
    ];
    const [tx1, tx2] = tan(p0.x, p1.x, p2.x, p3.x), [tz1, tz2] = tan(p0.z, p1.z, p2.z, p3.z);
    const m = Math.max(1, Math.ceil(Math.hypot(p2.x - p1.x, p2.z - p1.z) / step));
    for (let i = 0; i < m; i++) {
      const u = i / m, u2 = u * u, u3 = u2 * u;
      const a = 2 * u3 - 3 * u2 + 1, b = u3 - 2 * u2 + u, c = -2 * u3 + 3 * u2, d = u3 - u2;
      out.push([a * p1.x + b * tx1 + c * p2.x + d * tx2, a * p1.z + b * tz1 + c * p2.z + d * tz2]);
    }
  }
  out.at.push(out.length);
  out.push([P[n - 1].x, P[n - 1].z]);
  return out;
}

// A graded site road along a route: a smooth long section (gradient at most `grade`), level across,
// cut and fill batters at about 1 in 1.5 and a gravel running surface. Returns the dense centre line.
// o.profile(i, S, at) can set the design level instead (S: chainage of each point, at: index of each
// control point); o.berm(x, z, px, pz, level) picks the side(s) that get a safety berm.
function haulRoad(t, ctrl, o = {}) {
  const width = o.width ?? 5.4, grade = o.grade ?? 0.085, win = o.window ?? 16;
  const minH = o.minH ?? -1e9, gravel = o.gravel ?? 0.1, ltype = o.ltype ?? LOOSE_GRAVEL, rockDepth = o.rockDepth ?? 0.6;
  const pts = densify(ctrl, 1), n = pts.length;
  const S = new Float32Array(n), nat = new Float32Array(n), des = new Float32Array(n);
  for (let i = 1; i < n; i++) S[i] = S[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let dx = b[0] - a[0], dz = b[1] - a[1];
    const L = Math.hypot(dx, dz) || 1;
    dx /= L; dz /= L;
    let sum = 0;
    for (const f of [-0.4, 0, 0.4]) sum += t.heightAt(pts[i][0] - dz * f * width, pts[i][1] + dx * f * width);
    nat[i] = sum / 3;
  }
  // a rolling average of the ground, then held to the gradient; it meets the site at ground level
  for (let i = 0; i < n; i++) {
    let sum = 0, ws = 0;
    for (let j = i; j >= 0 && S[i] - S[j] <= win; j--) { const w = 1 - (S[i] - S[j]) / (win + 1); sum += nat[j] * w; ws += w; }
    for (let j = i + 1; j < n && S[j] - S[i] <= win; j++) { const w = 1 - (S[j] - S[i]) / (win + 1); sum += nat[j] * w; ws += w; }
    des[i] = Math.max(minH, sum / ws);
  }
  if (o.profile) for (let i = 0; i < n; i++) des[i] = o.profile(i, S, pts.at);
  else {
    for (let i = 1; i < n; i++) { const d = (S[i] - S[i - 1]) * grade; des[i] = clamp(des[i], des[i - 1] - d, des[i - 1] + d); }
    des[n - 1] = Math.max(minH, nat[n - 1]);
    for (let i = n - 2; i >= 0; i--) { const d = (S[i + 1] - S[i]) * grade; des[i] = clamp(des[i], des[i + 1] - d, des[i + 1] + d); }
  }
  // nearest point of the centre line for every vertex nearby
  const hw = width / 2, R = hw + 10;
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const i0 = Math.max(0, Math.floor(t.gx(x0 - R))), i1 = Math.min(t.N, Math.ceil(t.gx(x1 + R)));
  const j0 = Math.max(0, Math.floor(t.gz(z0 - R))), j1 = Math.min(t.N, Math.ceil(t.gz(z1 + R)));
  if (i1 < i0 || j1 < j0) return pts;
  const bw = i1 - i0 + 1, best = new Float32Array(bw * (j1 - j0 + 1)).fill(1e9), hd = new Float32Array(best.length);
  const seg = o.berm ? new Int32Array(best.length) : null, segU = o.berm ? new Float32Array(best.length) : null;
  for (let s = 0; s < n - 1; s++) {
    const [ax, az] = pts[s], [bx, bz] = pts[s + 1];
    const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-6;
    const ii0 = Math.max(i0, Math.floor(t.gx(Math.min(ax, bx) - R))), ii1 = Math.min(i1, Math.ceil(t.gx(Math.max(ax, bx) + R)));
    const jj0 = Math.max(j0, Math.floor(t.gz(Math.min(az, bz) - R))), jj1 = Math.min(j1, Math.ceil(t.gz(Math.max(az, bz) + R)));
    for (let j = jj0; j <= jj1; j++)
      for (let i = ii0; i <= ii1; i++) {
        const x = t.wx(i), z = t.wz(j);
        const u = clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1);
        const d = Math.hypot(x - ax - dx * u, z - az - dz * u), q = (j - j0) * bw + (i - i0);
        if (d < best[q]) {
          best[q] = d; hd[q] = des[s] + (des[s + 1] - des[s]) * u;
          if (seg) { seg[q] = s; segU[q] = u; }
        }
      }
  }
  const W = t.N + 1;
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const q = (j - j0) * bw + (i - i0), d = best[q];
      if (d > R) continue;
      const k = j * W + i, nat0 = t.h[k] - t.loose[k], target = hd[q];
      // a berm on the drop side: the flat formation runs on under it
      let edge = hw, berm = 0;
      if (seg) {
        const sg = seg[q], u = segU[q], a = pts[sg], b = pts[sg + 1];
        const px = a[0] + (b[0] - a[0]) * u, pz = a[1] + (b[1] - a[1]) * u;
        if (o.berm(t.wx(i), t.wz(j), px, pz, target)) {
          edge = hw + 1.6;
          const bo = (d - hw - 0.8) / 0.75;
          if (Math.abs(bo) < 1) berm = 0.85 * Math.cos(bo * Math.PI * 0.5) ** 2;
        }
      }
      const batter = Math.min(9.5, 1.2 + Math.abs(target - nat0) * 1.5);
      if (d > edge + batter) continue;
      const f = d <= edge ? 1 : smoothstep(edge + batter, edge, d);
      const hn = lerp(nat0, target, f) + berm;
      let lo = t.loose[k] * (1 - f);
      if (gravel > 0 && d < hw) {
        const th = gravel * smoothstep(hw, hw - 0.7, d);
        if (th > lo) { lo = th; t.ltype[k] = ltype; }
      }
      t.loose[k] = lo;
      t.h[k] = hn + lo;
      t.rock[k] = Math.min(t.rock[k], hn - rockDepth);
      // bare ground on the formation, fading out down the batters
      t.dist[k] = Math.max(t.dist[k], d < edge ? 255 : Math.round(215 * f));
    }
  return pts;
}

// somewhere for a stockpile that keeps off the road
function pileSpot(rng, route, minD, maxD, r) {
  for (let i = 0; i < 24; i++) {
    const a = rng.range(0, 6.28), d = rng.range(minD, maxD), x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (!route || routeDist(x, z, route) > r + 4) return [x, z];
  }
  return null;
}

export function routeDist(px, pz, pts) {
  let best = 1e9;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1], dx = bx - ax, dz = bz - az;
    const u = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1e-6), 0, 1);
    best = Math.min(best, Math.hypot(px - ax - dx * u, pz - az - dz * u));
  }
  return best;
}

function finalize(t) {
  t.h0.set(t.h);
  // natural ground under loose piles: original surface is below the pile
  for (let k = 0; k < t.h.length; k++) t.h0[k] = t.h[k] - t.loose[k];
}

// --------------------------------------------------------------------------- generators
const GENS = {
  // the demolition yard: a hoarded lot of hardcore with the buildings to come down on their slabs,
  // three houses on the street ahead of the machine, a garage and the big one
  demolition(t, rng, nz) {
    const lot = 66, slab = 0.1;
    const spots = [
      { x: 0, z: -13, ry: 0, size: 'house' }, { x: -25, z: -12, ry: 0, size: 'house' }, { x: 25, z: -12, ry: 0, size: 'house' },
      { x: -30, z: 18, ry: Math.PI / 2, size: 'small' }, { x: 34, z: 24, ry: -Math.PI / 2, size: 'big' },
    ];
    const plots = spots.map((p, i) => {
      const kind = i === 0 ? rng.pick(['brick', 'render']) : i === 2 ? 'swedish' : rng.pick(DEMO_KINDS[p.size]);
      const [hx, hz] = DEMO_FOOT[kind];
      return { ...p, kind, hx, hz, y: slab };
    });
    const skips = ['inert', 'timber', 'metal', 'gypsum', 'mixed'].map((cat, i) => ({ cat, x: [-22, -15.5, -9, 9, 15.5][i], z: 33, ry: 0 }));
    each(t, (k, x, z) => {
      const inLot = Math.max(Math.abs(x), Math.abs(z)) < lot;
      let h = 0.03 * nz.fbm2(x / 9, z / 9, 2);
      if (!inLot) h = 0.15; // pavements and the road
      t.h[k] = h;
      t.rock[k] = h - 9;
      if (!inLot) { t.crust[k] = 2.0; return; }
      for (const p of plots) {
        const dx = x - p.x, dz = z - p.z, c = Math.cos(p.ry), s = Math.sin(p.ry);
        if (Math.abs(dx * c - dz * s) <= p.hx && Math.abs(dx * s + dz * c) <= p.hz) { t.h[k] = slab; t.crust[k] = 0.28; return; }
      }
      // crushed stone over the rest of the yard
      t.loose[k] = 0.08; t.h[k] += 0.08; t.ltype[k] = LOOSE_GRAVEL;
    });
    // crushed rubble from the last job, waiting to go
    addPile(t, -40, 42, 4.5, 1.8, LOOSE_RUBBLE, rng);
    t.waterLevel = -4.5;
    finalize(t);
    return { lot, plots, skips, spawn: { x: 0, z: 9, yaw: 0 }, truckEntry: [[0, 100], [0, lot + 6], [0, lot - 10]] };
  },

  countryside(t, rng, nz) {
    const pond = { x: rng.range(-70, -45) * rng.pick([1, -1]), z: rng.range(45, 70) * rng.pick([1, -1]), r: rng.range(14, 20) };
    // water table 1.6 m under the site: deep trenches seep, the pond holds water
    const wl = -1.6;
    each(t, (k, x, z) => {
      const r = Math.hypot(x, z);
      let h = nz.fbm2(x / 140, z / 140, 4) * 7 + nz.fbm2(x / 45 + 9, z / 45, 3) * 1.4;
      const flat = 0.35 * nz.fbm2(x / 30, z / 30, 2);
      h = lerp(flat, h, smoothstep(28, 85, r));
      // valleys level out into damp meadow above the water table
      const fl = wl + 0.75;
      if (h < fl) h = Math.max(wl + 0.3, fl - (fl - h) * 0.1);
      const pa = Math.atan2(z - pond.z, x - pond.x);
      const pd = (Math.hypot(x - pond.x, z - pond.z) / pond.r) * (1 + 0.14 * Math.sin(pa * 3 + pond.r) + 0.07 * Math.sin(pa * 5));
      if (pd < 1.8) h = lerp(h, wl + 0.25 - 2.1 * Math.max(0, 1 - pd * pd), smoothstep(1.8, 1.0, pd));
      t.h[k] = h;
      t.rock[k] = h - (3.2 + nz.fbm2(x / 35 + 40, z / 35, 3) * 1.6) - smoothstep(0, 1, 1 - Math.min(1, pd)) * 2;
    });
    // farm track (gravel) from the edge to the site
    const ctrl = [[-101, rng.range(-20, 20)], [-60, rng.range(-12, 12)], [-30, rng.range(-6, 6)], [-12, 0]];
    const pts = haulRoad(t, ctrl, { width: 5, minH: wl + 0.55, gravel: 0.12 });
    // topsoil and clay stockpiles
    for (let i = 0; i < 3; i++) {
      const r = rng.range(3.5, 5.5), p = pileSpot(rng, pts, 16, 30, r);
      if (p) addPile(t, p[0], p[1], r, rng.range(1.4, 2.4), i === 2 ? LOOSE_SUB : LOOSE_SOIL, rng);
    }
    t.waterLevel = wl;
    finalize(t);
    return { pond, track: pts, spawn: { x: 4, z: 6, yaw: rng.range(-0.6, 0.6) }, truckEntry: pts };
  },

  city(t, rng, nz) {
    const lot = 58; // half size of the hoarded lot
    const slabs = [];
    for (let i = 0; i < 4; i++) slabs.push({ x: rng.range(-35, 35), z: rng.range(-35, 35), w: rng.range(8, 16), d: rng.range(8, 16) });
    each(t, (k, x, z) => {
      const inLot = Math.max(Math.abs(x), Math.abs(z)) < lot;
      let h = 0.04 * nz.fbm2(x / 8, z / 8, 2);
      if (!inLot) h = 0.15; // pavements and roads
      t.h[k] = h;
      t.rock[k] = h - 9;
      if (!inLot) t.crust[k] = 2.0;
      else {
        // hardcore layer of crushed stone on the lot
        const th = 0.08;
        t.loose[k] = th; t.h[k] += th; t.ltype[k] = LOOSE_GRAVEL;
        for (const s of slabs) if (Math.abs(x - s.x) < s.w / 2 && Math.abs(z - s.z) < s.d / 2) { t.crust[k] = 0.28; t.loose[k] = 0; t.h[k] = h + 0.05; }
      }
    });
    // spoil from earlier works
    addPile(t, rng.range(-30, 30), rng.range(25, 45), 5, 2, LOOSE_SOIL, rng);
    addPile(t, rng.range(-45, -25), rng.range(-40, 10), 4, 1.6, LOOSE_RUBBLE, rng);
    t.waterLevel = -4.5;
    finalize(t);
    return { lot, slabs, spawn: { x: 0, z: 10, yaw: 0 }, truckEntry: [[0, 100], [0, lot + 6], [0, lot - 10]] };
  },

  quarry(t, rng, nz) {
    const benches = [34, 50, 66, 82];
    const bh = 6.5, depth = bh * benches.length;
    // haul road: spirals up the pit wall at about 1 in 8, from the floor (radius R0) to the top (R1)
    const SPAN = 3.4, R0 = 29, R1 = 87;
    const wob = (ang) => 1 + nz.noise2(Math.cos(ang) * 1.4 + 3, Math.sin(ang) * 1.4) * 0.12;
    // start it where the pit wall bulges least at the top, so the road meets the rim well inside the site
    let ramp = 0, best = -1;
    for (let i = 0; i < 10; i++) { const a = rng.range(0, TAU), w = wob(a + SPAN); if (w > best) { best = w; ramp = a; } }
    const sump = { x: Math.cos(ramp + Math.PI) * 25, z: Math.sin(ramp + Math.PI) * 25, r: 6.5 };
    each(t, (k, x, z) => {
      const ang = Math.atan2(z, x);
      const r = Math.hypot(x, z) * wob(ang);
      let h = 0;
      for (const b of benches) h += bh * smoothstep(b - 2.2, b + 0.9, r);
      h += nz.fbm2(x / 20, z / 20, 3) * 0.6 * smoothstep(20, 40, r) + nz.fbm2(x / 6, z / 6, 2) * 0.12;
      // drainage sump against the pit wall, opposite the ramp
      const sd = Math.hypot(x - sump.x, z - sump.z) / sump.r;
      if (sd < 1.6) h = lerp(h, -2.4 - 1.3 * Math.max(0, 1 - sd * sd), smoothstep(1.6, 0.9, sd));
      t.h[k] = h;
      const over = Math.max(0.15, 1.1 + nz.fbm2(x / 15 + 7, z / 15, 3) * 1.2) * (r < 36 ? 1 : 0.25);
      t.rock[k] = h - over;
    });
    // the lorries' road: in from the edge of the site, round and down the pit wall to the floor
    // (it follows the benches' general line, not every wiggle, so a lorry can take it in its stride)
    const ctrl = [];
    const wobS = (a) => { let s = 0; for (let k = -4; k <= 4; k++) s += wob(a + k * 0.08); return s / 9; };
    const at = (a, rr, max = 1e9) => { const R = Math.min(max, rr / wobS(a)); ctrl.push([Math.cos(a) * R, Math.sin(a) * R]); };
    const aTop = ramp + SPAN, NS = 40;
    at(aTop + 0.3, 104, 98); at(aTop + 0.18, 96, 94);
    for (let i = NS; i >= 0; i--) { const u = i / NS; at(ramp + SPAN * u, R0 + (R1 - R0) * u); }
    at(ramp - 0.2, R0 - (0.2 * (R1 - R0)) / SPAN);
    const truckEntry = haulRoad(t, ctrl, {
      width: 8.4, gravel: 0.08, rockDepth: 0.25,
      // level along the top, an even gradient down the wall (easing off at each end), level on the floor
      profile: (i, S, at) => {
        const sTop = S[at[2]], sBot = S[at[2 + NS]], s = S[i];
        if (s <= sTop) return depth;
        if (s >= sBot) return 0;
        const x = (s - sTop) / (sBot - sTop);
        return depth * (1 - (x * 0.8 + smoothstep(0, 1, x) * 0.2));
      },
      // berm along the drop (pit) side of the ramp, wherever there is a real drop
      berm: (x, z, px, pz, level) => level > 1.8 && level < depth - 0.8 && Math.hypot(x, z) < Math.hypot(px, pz) - 0.5,
    });
    // stockpiles of crushed stone and overburden
    for (let i = 0; i < 4; i++) {
      const r = rng.range(4, 6.5), p = pileSpot(rng, truckEntry, 12, 26, r);
      if (p) addPile(t, p[0], p[1], r, rng.range(2, 3.4), i % 2 ? LOOSE_GRAVEL : LOOSE_RUBBLE, rng);
    }
    t.waterLevel = -2.2;
    finalize(t);
    return { benches, ramp, sump, spawn: { x: 0, z: 0, yaw: rng.range(0, 6.28) }, truckEntry };
  },

  forest(t, rng, nz) {
    const creekA = rng.range(0, 3.14);
    const cdir = [Math.cos(creekA), Math.sin(creekA)];
    const coff = rng.range(30, 45) * rng.pick([1, -1]);
    const wl = -1.5;
    each(t, (k, x, z) => {
      const r = Math.hypot(x, z);
      let h = nz.fbm2(x / 90, z / 90, 4) * 9 + nz.fbm2(x / 25, z / 25, 3) * 1.2;
      h = lerp(nz.fbm2(x / 30, z / 30, 2) * 0.5, h, smoothstep(22, 70, r));
      // creek: a level channel in a shallow valley (the water table is level)
      const d = Math.abs(-cdir[1] * x + cdir[0] * z - coff + nz.noise2(x / 40, z / 40) * 8);
      h = lerp(h, Math.min(h, wl + 0.8 + d * 0.07 + nz.fbm2(x / 12, z / 12, 2) * 0.25), smoothstep(28, 9, d));
      h = lerp(h, wl - 0.7 + nz.fbm2(x / 9, z / 9, 2) * 0.15, smoothstep(6.5, 2.2, d));
      if (d > 7 && h < wl + 0.4) h = wl + 0.4 - (wl + 0.4 - h) * 0.1;
      t.h[k] = h;
      t.rock[k] = h - (2.6 + nz.fbm2(x / 25 + 30, z / 25, 3) * 1.4);
    });
    // logging road in through the trees, on an embankment with a culvert where it crosses the creek
    const route = haulRoad(t, [[rng.range(-12, 12), -101], [rng.range(-8, 8), -70], [rng.range(-5, 5), -40], [0, -14]], { width: 5, minH: wl + 1.1, gravel: 0.1 });
    let culvert = null, cbest = 7;
    route.forEach(([x, z], i) => {
      const d = Math.abs(-cdir[1] * x + cdir[0] * z - coff + nz.noise2(x / 40, z / 40) * 8);
      if (d >= cbest || Math.abs(x) > 88 || Math.abs(z) > 88) return;
      cbest = d;
      // the pipe runs with the creek, long enough to come out of both sides of the embankment
      const a = route[Math.max(0, i - 2)], b = route[Math.min(route.length - 1, i + 2)];
      const rx = b[0] - a[0], rz = b[1] - a[1], skew = Math.abs(rx * cdir[1] - rz * cdir[0]) / (Math.hypot(rx, rz) || 1);
      culvert = { x, z, y: wl - 0.42, ry: Math.atan2(cdir[0], cdir[1]), len: Math.min(15, 9.2 / Math.max(0.55, skew)) };
    });
    addPile(t, rng.range(-25, -15), rng.range(10, 20), 4, 1.6, LOOSE_SOIL, rng);
    t.waterLevel = wl;
    finalize(t);
    return { creek: { dir: cdir, off: coff }, culvert, spawn: { x: 0, z: 0, yaw: rng.range(0, 6.28) }, truckEntry: route };
  },

  desert(t, rng, nz) {
    const pipeA = rng.range(0, 3.14);
    each(t, (k, x, z) => {
      const r = Math.hypot(x, z);
      const dune = nz.ridged2(x / 70 + 3, z / 45, 4) * 9 + nz.fbm2(x / 30, z / 30, 3) * 1.5;
      let h = lerp(nz.fbm2(x / 40, z / 40, 3) * 0.6, dune, smoothstep(30, 90, r));
      t.h[k] = h;
      t.rock[k] = h - (2.2 + nz.fbm2(x / 30 + 11, z / 30, 3) * 1.4);
    });
    // a graded track in through the dunes
    const route = haulRoad(t, [[101, rng.range(-15, 15)], [70, rng.range(-10, 10)], [40, rng.range(0, 10)], [14, 6]], { width: 5.6, grade: 0.08, gravel: 0.08 });
    addPile(t, rng.range(-30, -20), rng.range(-30, 30), 5, 2, LOOSE_SUB, rng);
    t.waterLevel = -12;
    finalize(t);
    return { pipeA, spawn: { x: 0, z: 0, yaw: pipeA + Math.PI / 2 }, truckEntry: route };
  },

  winter(t, rng, nz) {
    const tarn = { x: rng.range(45, 65) * rng.pick([1, -1]), z: rng.range(-60, 60), r: rng.range(16, 22) };
    const wl = -1.8;
    each(t, (k, x, z) => {
      const r = Math.hypot(x, z);
      let h = nz.fbm2(x / 120, z / 120, 5) * 11 + nz.ridged2(x / 50, z / 50, 3) * 3;
      h = lerp(nz.fbm2(x / 30, z / 30, 2) * 0.4, h, smoothstep(26, 85, r));
      const fl = wl + 0.8;
      if (h < fl) h = Math.max(wl + 0.3, fl - (fl - h) * 0.1);
      const pa = Math.atan2(z - tarn.z, x - tarn.x);
      const pd = (Math.hypot(x - tarn.x, z - tarn.z) / tarn.r) * (1 + 0.16 * Math.sin(pa * 2 + tarn.r) + 0.08 * Math.sin(pa * 5));
      if (pd < 1.7) h = lerp(h, wl + 0.2 - 2.4 * Math.max(0, 1 - pd * pd), smoothstep(1.7, 0.95, pd));
      t.h[k] = h;
      t.rock[k] = h - (2.4 + nz.fbm2(x / 28 + 5, z / 28, 3) * 1.4);
    });
    const route = haulRoad(t, [[-101, rng.range(-5, 25)], [-70, rng.range(0, 14)], [-40, rng.range(2, 10)], [-14, 4]], { width: 5.2, minH: wl + 0.6, gravel: 0.1 });
    addPile(t, rng.range(10, 25), rng.range(-25, -10), 4, 1.8, LOOSE_SOIL, rng);
    t.waterLevel = wl;
    finalize(t);
    return { tarn, spawn: { x: 0, z: 0, yaw: rng.range(0, 6.28) }, truckEntry: route };
  },

  coast(t, rng, nz) {
    // land to the north (-z), sea to the south (+z)
    const shore = rng.range(38, 48);
    each(t, (k, x, z) => {
      const s = z - shore - nz.fbm2(x / 60, 0.5, 3) * 10;
      let h = -s * 0.07 + 0.6;
      if (s > 0) h = 0.6 - s * 0.16 - Math.max(0, s - 25) * 0.1; // seabed slope
      h += nz.fbm2(x / 25, z / 25, 3) * 0.35;
      // dunes inland
      if (z < -40) h += nz.ridged2(x / 30, z / 22, 3) * 3.5 * smoothstep(-40, -70, z);
      // flatten work area
      h = lerp(0.9 + nz.fbm2(x / 20, z / 20, 2) * 0.2, h, smoothstep(18, 40, Math.hypot(x, z * 1.3)));
      t.h[k] = h;
      t.rock[k] = h - (4.5 + nz.fbm2(x / 20 + 9, z / 20, 3) * 2);
    });
    // rocky groyne into the sea
    const gx = rng.range(-50, -25);
    roadStrip(t, [[gx, shore - 10], [gx + 4, shore + 30]], 6, (k, d) => {
      const th = 1.6 * smoothstep(3, 0, d);
      if (th > 0) { t.h[k] = Math.max(t.h[k], 0.8) + th * 0.6; t.rock[k] = t.h[k] - 0.1; }
    });
    const route = haulRoad(t, [[-101, rng.range(-30, -16)], [-70, rng.range(-22, -12)], [-40, -14], [-14, -10]], { width: 5.2, minH: 0.7, gravel: 0.1 });
    t.waterLevel = 0;
    finalize(t);
    return { shore, groyne: gx, spawn: { x: 0, z: -4, yaw: Math.PI }, truckEntry: route };
  },

  // Drumlin country: low egg-shaped hills the ice left, all lying the same way, small fields between
  // them, a wet hollow with a lough, and a boreen (a narrow lane with grass up the middle)
  ireland(t, rng, nz) {
    const flow = rng.range(0, Math.PI), fx = Math.cos(flow), fz = Math.sin(flow);
    const drums = [];
    for (let i = 0; i < 16; i++) {
      const a = rng.range(0, TAU), d = rng.range(48, 160);
      drums.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, L: rng.range(30, 52), W: rng.range(13, 21), A: rng.range(3.5, 8.5) });
    }
    const la = rng.range(0, TAU);
    const lough = { x: Math.cos(la) * rng.range(62, 76), z: Math.sin(la) * rng.range(62, 76), r: rng.range(12, 17) };
    const wl = -1.1; // a high water table: deep holes seep fast
    each(t, (k, x, z) => {
      const r = Math.hypot(x, z);
      let h = nz.fbm2(x / 120, z / 120, 3) * 2.2 + nz.fbm2(x / 30 + 9, z / 30, 3) * 0.55;
      for (const d of drums) {
        const dx = x - d.x, dz = z - d.z;
        const u = (dx * fx + dz * fz) / d.L, v = (-dx * fz + dz * fx) / d.W;
        // a blunt end up-ice, a long tapering tail down-ice
        const uu = u > 0 ? u * 0.75 : u * 1.3, q = uu * uu + v * v;
        if (q < 5) h += d.A * Math.exp(-q * 1.5);
      }
      h = lerp(0.3 * nz.fbm2(x / 25, z / 25, 2), h, smoothstep(26, 78, r));
      // the hollows between the drumlins stay wet: rushes and a lough
      const fl = wl + 0.6;
      if (h < fl) h = Math.max(wl + 0.25, fl - (fl - h) * 0.15);
      const pa = Math.atan2(z - lough.z, x - lough.x);
      const pd = (Math.hypot(x - lough.x, z - lough.z) / lough.r) * (1 + 0.16 * Math.sin(pa * 3 + lough.r) + 0.08 * Math.sin(pa * 5));
      if (pd < 1.9) h = lerp(h, wl + 0.2 - 2.4 * Math.max(0, 1 - pd * pd), smoothstep(1.9, 1.0, pd));
      t.h[k] = h;
      // boulder clay (till) over limestone, thicker under the drumlins
      t.rock[k] = h - (2.4 + Math.max(0, h) * 0.5 + nz.fbm2(x / 40 + 40, z / 40, 3) * 1.2);
    });
    // the boreen: in from the edge along the low ground
    const side = rng.pick([-1, 1]);
    const ctrl = [[side * 101, rng.range(-25, 25)], [side * 72, rng.range(-18, 18)], [side * 44, rng.range(-12, 12)], [side * 20, rng.range(-5, 5)], [side * 9, 0]];
    const pts = haulRoad(t, ctrl, { width: 4.4, minH: wl + 0.5, gravel: 0.1 });
    // grass up the middle where the wheels never run
    roadStrip(t, pts.slice(0, Math.max(2, pts.length - 14)), 1.6, (k, d) => {
      if (d < 0.5 && t.loose[k] > 0) { t.h[k] -= t.loose[k]; t.loose[k] = 0; t.dist[k] = 0; }
    });
    // spoil heaps: peat sods and clearance stones from an earlier field drain
    for (let i = 0; i < 3; i++) {
      const r = rng.range(3.5, 5), p = pileSpot(rng, pts, 15, 28, r);
      if (p) addPile(t, p[0], p[1], r, rng.range(1.2, 2.2), i === 2 ? LOOSE_RUBBLE : LOOSE_SOIL, rng);
    }
    t.waterLevel = wl;
    finalize(t);
    return { lough, flow, drums, lane: pts, spawn: { x: -side * 3, z: 5, yaw: rng.range(-0.6, 0.6) }, truckEntry: pts };
  },

  // A lake, rolling till with whalebacks of glacier-polished granite breaking through, and a main
  // road past the town on the far side
  sweden(t, rng, nz) {
    // the lake lies square off one side, so it runs on cleanly past the edge of the site
    const la = rng.int(0, 3) * (Math.PI / 2) + rng.range(-0.2, 0.2);
    const lake = { x: Math.cos(la) * 90, z: Math.sin(la) * 90, r: rng.range(34, 42) };
    const wl = -0.9;
    // the main road: across the site on the side away from the lake
    const ra = la + Math.PI + rng.range(-0.35, 0.35), off = rng.range(64, 72);
    const nx = Math.cos(ra), nzr = Math.sin(ra), dx = -nzr, dz = nx;
    const road = [];
    for (let s = -150; s <= 150; s += 25) {
      const w = nz.noise2(s / 90, 3.3) * 7;
      road.push([nx * (off + w) + dx * s, nzr * (off + w) + dz * s]);
    }
    const flow = la + rng.range(-0.5, 0.5), fx = Math.cos(flow), fz = Math.sin(flow);
    const slabs = [];
    for (let i = 0; i < 11; i++) {
      const a = rng.range(0, TAU), d = rng.range(26, 100);
      slabs.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, L: rng.range(7, 15), W: rng.range(4.5, 9), A: rng.range(0.8, 2.6) });
    }
    each(t, (k, x, z) => {
      const r = Math.hypot(x, z);
      let h = nz.fbm2(x / 110, z / 110, 4) * 6 + nz.fbm2(x / 28 + 5, z / 28, 3) * 0.9;
      h = lerp(0.25 * nz.fbm2(x / 22, z / 22, 2), h, smoothstep(24, 75, r));
      // the lake basin
      const pa = Math.atan2(z - lake.z, x - lake.x);
      const pd = (Math.hypot(x - lake.x, z - lake.z) / lake.r) * (1 + 0.12 * Math.sin(pa * 3 + lake.r) + 0.06 * Math.sin(pa * 7));
      if (pd < 1.6) h = lerp(h, wl - 0.1 - 4.5 * Math.max(0, 1 - pd * pd), smoothstep(1.6, 0.95, pd));
      // thin till over granite
      let soil = 1.5 + nz.fbm2(x / 30 + 17, z / 30, 3) * 1.3;
      let rockTop = -1e9;
      for (const o of slabs) {
        const ox = x - o.x, oz = z - o.z;
        const u = (ox * fx + oz * fz) / o.L, v = (-ox * fz + oz * fx) / o.W;
        // a whaleback: smooth up-ice, plucked a little steeper down-ice
        const uu = u > 0 ? u * 1.25 : u, q = uu * uu + v * v;
        if (q < 1) {
          const dome = Math.sqrt(1 - q);
          rockTop = Math.max(rockTop, h + o.A * dome - 0.25);
        }
      }
      if (rockTop > h - 0.05) {
        // bare rock: it stands proud of the till around it
        h = Math.max(h, rockTop);
        t.rock[k] = h + 0.03;
      } else t.rock[k] = Math.max(h - Math.max(0.3, soil), rockTop); // the slab's flanks under thin till
      if (pd < 1.2) t.rock[k] = Math.min(t.rock[k], h - 1.5);
      t.h[k] = h;
    });
    // the main road: graded, with an asphalt crust the bucket cannot dig without breaking it
    const main = haulRoad(t, road, { width: 7.6, gravel: 0, rockDepth: 1.0, grade: 0.06, window: 30, minH: wl + 0.6 });
    roadStrip(t, main, 7.6, (k, d) => { if (d < 3.6) t.crust[k] = Math.max(t.crust[k], 0.22); });
    // the site road off it
    let best = null;
    for (let i = 0; i < main.length; i++) { const d = Math.hypot(main[i][0], main[i][1]); if (!best || d < best.d) best = { d, i }; }
    const j = main[best.i];
    // it stops well short of the machine (whose boom points down it): the lorries back in from there
    const ctrl = [[j[0], j[1]], [j[0] * 0.74, j[1] * 0.74], [j[0] * 0.52, j[1] * 0.52], [j[0] * 0.33, j[1] * 0.33]];
    const entry = haulRoad(t, ctrl, { width: 5, gravel: 0.1, minH: wl + 0.5 });
    // the lorries come along the main road, then turn in
    const k0 = best.i > main.length / 2 ? 0 : main.length - 1, from = [];
    const stp = k0 === 0 ? 1 : -1;
    for (let i = k0; i !== best.i; i += stp) {
      if (!t.inside(main[i][0], main[i][1], 0)) continue;
      // in the right-hand lane, so the traffic coming the other way can pass
      const a = main[i], b = main[i + stp];
      const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
      from.push([a[0] - (dz / L) * 1.9, a[1] + (dx / L) * 1.9]);
    }
    const truckEntry = from.length > 1 ? densify([...from.filter((_, i) => i % 6 === 0), ...ctrl.slice(1)], 1) : entry;
    for (let i = 0; i < 3; i++) {
      const r = rng.range(3.5, 5), p = pileSpot(rng, entry, 14, 26, r);
      if (p) addPile(t, p[0], p[1], r, rng.range(1.3, 2.3), i === 2 ? LOOSE_GRAVEL : LOOSE_SOIL, rng);
    }
    t.waterLevel = wl;
    finalize(t);
    return { lake, road: main, roadW: 7.6, slabs, flow, spawn: { x: 0, z: 0, yaw: Math.atan2(-j[0], -j[1]) }, truckEntry };
  },

  // An open-cut iron ore pit: benches of banded iron stepping down to the floor, a wide haul ramp
  // spiralling down the wall with windrows on the drop side, a blasted muckpile on the floor
  mine(t, rng, nz) {
    const benches = [34, 50, 66, 82], bh = 8, depth = bh * benches.length;
    const SPAN = 4.1, R0 = 29, R1 = 92;
    const wob = (ang) => 1 + nz.noise2(Math.cos(ang) * 1.3 + 7, Math.sin(ang) * 1.3) * 0.09;
    let ramp = 0, best = -1;
    for (let i = 0; i < 10; i++) { const a = rng.range(0, TAU), w = wob(a + SPAN); if (w > best) { best = w; ramp = a; } }
    const sump = { x: Math.cos(ramp - 1.6) * 22, z: Math.sin(ramp - 1.6) * 22, r: 5.5 };
    const muck = { a: ramp + Math.PI + rng.range(-0.4, 0.4) };
    muck.x = Math.cos(muck.a) * 24; muck.z = Math.sin(muck.a) * 24;
    each(t, (k, x, z) => {
      const ang = Math.atan2(z, x);
      const r = Math.hypot(x, z) * wob(ang);
      let h = 0;
      // steep bench faces (blasted to about 70 degrees), level berms
      for (const b of benches) h += bh * smoothstep(b - 1.7, b + 1.1, r);
      h += nz.fbm2(x / 18, z / 18, 3) * 0.45 * smoothstep(22, 40, r) + nz.fbm2(x / 5, z / 5, 2) * 0.1;
      // the plain outside the pit: red dirt, gently rolling
      if (r > 92) h += nz.fbm2(x / 60, z / 60, 3) * 1.2 * smoothstep(92, 110, r);
      const sd = Math.hypot(x - sump.x, z - sump.z) / sump.r;
      if (sd < 1.6) h = lerp(h, -2.2 - 1.4 * Math.max(0, 1 - sd * sd), smoothstep(1.6, 0.9, sd));
      t.h[k] = h;
      // the walls are bare rock; the floor is broken ore; laterite and clay over the plain
      const over = r < 31 ? 1.6 : r > 90 ? 2.8 + nz.fbm2(x / 25, z / 25, 2) : Math.max(0.12, 0.45 + nz.fbm2(x / 12 + 7, z / 12, 3) * 0.5);
      t.rock[k] = h - over;
    });
    const ctrl = [];
    const wobS = (a) => { let s = 0; for (let k = -4; k <= 4; k++) s += wob(a + k * 0.08); return s / 9; };
    const at = (a, rr, max = 1e9) => { const R = Math.min(max, rr / wobS(a)); ctrl.push([Math.cos(a) * R, Math.sin(a) * R]); };
    const aTop = ramp + SPAN, NS = 46;
    // in from the edge of the site across the plain
    const ae = aTop + 0.34, ce = Math.cos(ae), se = Math.sin(ae), re = 100.5 / Math.max(Math.abs(ce), Math.abs(se));
    ctrl.push([ce * re, se * re]); at(aTop + 0.16, 100, 97);
    for (let i = NS; i >= 0; i--) { const u = i / NS; at(ramp + SPAN * u, R0 + (R1 - R0) * u); }
    at(ramp - 0.22, R0 - (0.22 * (R1 - R0)) / SPAN);
    const truckEntry = haulRoad(t, ctrl, {
      width: 12.5, gravel: 0.1, rockDepth: 0.3,
      profile: (i, S, at) => {
        const sTop = S[at[2]], sBot = S[at[2 + NS]], s = S[i];
        if (s <= sTop) return depth;
        if (s >= sBot) return 0;
        const x = (s - sTop) / (sBot - sTop);
        return depth * (1 - (x * 0.8 + smoothstep(0, 1, x) * 0.2));
      },
      // windrows along the drop side, wherever there is a real drop
      berm: (x, z, px, pz, level) => level > 1.8 && level < depth - 0.8 && Math.hypot(x, z) < Math.hypot(px, pz) - 0.5,
    });
    // the blasted muckpile against the floor's wall: broken ore to dig and load
    addPile(t, muck.x, muck.z, 12, 4.2, LOOSE_RUBBLE, rng);
    addPile(t, muck.x * 1.15, muck.z * 1.15, 8, 3, LOOSE_RUBBLE, rng);
    // ore and waste stockpiles on the plain
    for (let i = 0; i < 4; i++) {
      const a = rng.range(0, TAU), d = rng.range(100, 120), x = Math.cos(a) * d, z = Math.sin(a) * d;
      if (Math.max(Math.abs(x), Math.abs(z)) > 94 || routeDist(x, z, truckEntry) < 14) continue;
      addPile(t, x, z, rng.range(5, 8), rng.range(2.5, 4), i % 2 ? LOOSE_GRAVEL : LOOSE_RUBBLE, rng);
    }
    t.waterLevel = -2.4;
    finalize(t);
    const sp = { x: muck.x * 0.25, z: muck.z * 0.25 };
    return { benches, depth, ramp, sump, muck, spawn: { x: sp.x, z: sp.z, yaw: Math.atan2(-(muck.x - sp.x), -(muck.z - sp.z)) }, truckEntry };
  },
};

export function generateMap(t, mapDef, seed) {
  const rng = new RNG(seed + ':' + mapDef.id);
  const nz = new Noise(rng.int(1, 1e9));
  Object.assign(t.strata, { topsoil: 0.35, frost: 0, reposeLoose: 37, reposeNatural: 78, reposeWet: 24, swell: 1.25, subHard: 1, topHard: 0.6, sandy: false }, mapDef.strata);
  const info = GENS[mapDef.id](t, rng, nz);
  info.rng = rng;
  info.noise = nz;
  return info;
}
