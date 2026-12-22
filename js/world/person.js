// A site worker: hard hat, safety glasses, hi-vis vest with reflective bands, work trousers, gloves and
// boots. The body is lofted from rings (no boxes) and smoothly skinned, so shoulders, elbows and knees
// bend like cloth over limbs, and one person is one draw call. Everybody shares one set of vertices;
// a person is a palette, a height and a build. Colours go on by face, so the edge of a band is crisp.
// Faces -z, feet at y = 0, about 1.8 m tall. Right hand is +x.
import * as THREE from 'three';
import * as G from '../gfx/geom.js';

const TAU = Math.PI * 2;
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const noise = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };

// what a face is made of; a person's palette gives each a colour
const REG = ['SKIN', 'LIP', 'HAIR', 'BEARD', 'GLASS', 'DARK', 'HAT', 'TOP', 'SLEEVE', 'VEST', 'BAND', 'TRIM', 'BELT', 'LEG', 'KNEE', 'LBAND', 'BOOT', 'SOLE', 'GLOVE', 'MUFF'];
const R = Object.fromEntries(REG.map((n, i) => [n, i]));

const SKIN = [0xe2b496, 0xc98f6c, 0x9c6a48, 0xecc3a4, 0x6e4a33, 0xd9a684];
const HAIR = [0x2a2019, 0x4a3524, 0x1a1715, 0x7a5a36, 0x8a8580, 0x5a2f1c];
const VEST = [0xd9f01e, 0xff6a14, 0xd9f01e];
const HAT = [0xf2f2ee, 0xf4c410, 0x2a66c8, 0xf2f2ee];
const TOP = [0x39404b, 0x46546a, 0x33373d, 0x66573f, 0x4a5a48, 0x7a2f2a];
const LEG = [0x3a4252, 0x50555d, 0x41463a, 0x2f343c, 0x6d6049];
const GLASS = [0x15181b, 0x3a2a12, 0x24303a];
const MUD = new THREE.Color(0x5b4632);

// bone, parent, joint in the rest pose
const BONES = [
  ['root', -1, 0, 0, 0], ['pelvis', 0, 0, 0.95, 0], ['spine', 1, 0, 1.07, 0], ['head', 2, 0, 1.535, 0.005],
  ['shR', 2, 0.192, 1.42, 0], ['elR', 4, 0.21, 1.13, 0], ['shL', 2, -0.192, 1.42, 0], ['elL', 6, -0.21, 1.13, 0],
  ['hipR', 1, 0.092, 0.92, 0], ['knR', 8, 0.096, 0.49, 0], ['anR', 9, 0.1, 0.085, 0.01],
  ['hipL', 1, -0.092, 0.92, 0], ['knL', 11, -0.096, 0.49, 0], ['anL', 12, -0.1, 0.085, 0.01],
];
const BI = Object.fromEntries(BONES.map((b, i) => [b[0], i]));

// ------------------------------------------------------------------------------------- the body
// a stack of rings up the y axis: [y, half width, depth to the front, depth to the back, x, z, squareness].
// ang: angles from the front (-z) round towards +x, or a function of y that gives them.
function rings(list, ang, { closed = true, lo = false, hi = false, fold = 0 } = {}) {
  const at = typeof ang === 'function' ? ang : () => ang;
  const m = at(0).length, pos = [], idx = [], cell = [];
  for (const [y, rx, f, b = f, cx = 0, cz = 0, n = 2] of list) {
    const e = 2 / n;
    for (const a of at(y)) {
      const s = Math.sin(a), c = -Math.cos(a);
      // folds in the cloth: shallow creases that wander round the limb
      const w = fold ? 1 + fold * Math.sin(y * 95 + Math.sin(a * 2 + y * 20) * 1.7) : 1;
      pos.push(cx + rx * w * Math.sign(s) * Math.abs(s) ** e, y, cz + (c < 0 ? f : b) * w * Math.sign(c) * Math.abs(c) ** e);
    }
  }
  const q = closed ? m : m - 1;
  for (let j = 0; j < list.length - 1; j++)
    for (let i = 0; i < q; i++) {
      const a = j * m + i, b = j * m + ((i + 1) % m), c = a + m, d = b + m;
      idx.push(a, c, b, b, c, d);
      cell.push([j, i], [j, i]);
    }
  const cap = (j, up) => {
    const r = list[j], k = pos.length / 3;
    pos.push(r[4] || 0, r[0], r[5] || 0);
    for (let i = 0; i < m; i++) {
      const a = j * m + i, b = j * m + ((i + 1) % m);
      if (up) idx.push(a, k, b); else idx.push(a, b, k);
      cell.push([j, i]);
    }
  };
  if (lo) cap(0, false);
  if (hi) cap(list.length - 1, true);
  return { pos, idx, cell };
}

const circle = (n, off = 0) => Array.from({ length: n }, (_, i) => ((i + off) / n) * TAU);

function fromGeo(g) {
  const p = Array.from(g.attributes.position.array), idx = g.index ? Array.from(g.index.array) : p.slice(0, p.length / 3).map((_, i) => i);
  return { pos: p, idx, cell: [] };
}

class Body {
  constructor() { this.p = []; this.n = []; this.si = []; this.sw = []; this.reg = []; this.shade = []; this.mud = []; }

  // region(x, y, z of the face, its ring, its column) and weight(x, y, z of a vertex) -> [bone, bone2, share of bone2]
  add(part, region, weight, shade = null) {
    const { pos, idx, cell } = part;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const nr = g.attributes.normal.array;
    for (let f = 0; f < idx.length; f += 3) {
      const [a, b, c] = [idx[f] * 3, idx[f + 1] * 3, idx[f + 2] * 3];
      const x = (pos[a] + pos[b] + pos[c]) / 3, y = (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3, z = (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3;
      const ce = cell[f / 3] || [0, 0];
      this.reg.push(typeof region === 'function' ? region(x, y, z, ce[0], ce[1]) : region);
      this.shade.push(shade ? shade(x, y, z) : 1);
      // mud creeps up the boots and the lower legs
      this.mud.push(Math.max(0, 0.9 - y / 0.42) * (0.45 + 0.55 * noise(Math.round(x * 30), Math.round(y * 26), Math.round(z * 30))));
      for (const k of [a, b, c]) {
        this.p.push(pos[k], pos[k + 1], pos[k + 2]);
        this.n.push(nr[k], nr[k + 1], nr[k + 2]);
        const w = typeof weight === 'function' ? weight(pos[k], pos[k + 1], pos[k + 2]) : [weight, 0, 0];
        this.si.push(w[0], w[1], 0, 0);
        this.sw.push(Math.round((1 - w[2]) * 255), Math.round(w[2] * 255), 0, 0);
      }
    }
  }
}

const bases = new Map();
function base() {
  const key = Math.round(G.DETAIL.k * 100);
  if (bases.has(key)) return bases.get(key);
  const S = (n) => G.sg(n, 6), B = new Body();
  // hips in work trousers, and the belt
  B.add(rings([[0.79, 0.05, 0.05, 0.055], [0.825, 0.105, 0.076, 0.088], [0.865, 0.145, 0.088, 0.108], [0.905, 0.166, 0.102, 0.126], [0.95, 0.17, 0.112, 0.13], [1.0, 0.163, 0.11, 0.12], [1.055, 0.16, 0.108, 0.114]], circle(S(18)), { lo: true }),
    (x, y) => (y > 1.0 ? R.BELT : R.LEG), BI.pelvis, (x, y) => 0.7 + 0.3 * smooth(0.95, 0.88, y));
  // the vest hangs outside: zip, V neck, two bands round it and two over the shoulders
  const vee = (y) => {
    const v = smooth(1.3, 1.5, y), h = [0.045 + v * 0.42, 0.3 + v * 0.42, 0.52 + v * 0.42, 0.88 + v * 0.22, 1.2 + v * 0.08, 1.57, 1.95, 2.3, 2.6, 2.84];
    return [...h, Math.PI, ...h.slice().reverse().map((q) => TAU - q)];
  };
  const nv = 21, col = (i) => (i === nv - 1 ? -1 : Math.min(i, nv - 2 - i)); // the same number on both sides; -1 is the zip
  B.add(rings([[0.925, 0.181, 0.137, 0.152], [0.938, 0.182, 0.138, 0.153], [0.98, 0.18, 0.137, 0.148], [1.04, 0.176, 0.133, 0.139], [1.09, 0.174, 0.131, 0.134], [1.14, 0.176, 0.133, 0.133], [1.19, 0.18, 0.136, 0.133],
    [1.235, 0.184, 0.139, 0.134], [1.285, 0.189, 0.14, 0.135], [1.32, 0.192, 0.139, 0.135], [1.36, 0.193, 0.136, 0.133], [1.395, 0.19, 0.129, 0.13], [1.43, 0.176, 0.115, 0.121, 0, 0.003], [1.46, 0.148, 0.097, 0.108, 0, 0.006], [1.485, 0.112, 0.08, 0.093, 0, 0.009], [1.5, 0.084, 0.07, 0.08, 0, 0.01]], vee),
    (x, y, z, j, i) => {
      const c = col(i);
      if (y < 0.936) return R.TRIM;
      if (c === -1) return y > 1.3 ? R.TOP : R.TRIM;
      if ((y > 1.09 && y < 1.14) || (y > 1.235 && y < 1.285)) return R.BAND;
      if (y > 1.14 && (c === 1 || c === 8)) return R.BAND;
      return y > 1.488 ? R.TRIM : R.VEST;
    },
    (x, y) => [BI.pelvis, BI.spine, smooth(0.96, 1.13, y)],
    (x, y) => 1 - 0.22 * smooth(0.14, 0.185, Math.abs(x)) * smooth(1.12, 1.25, y) * smooth(1.42, 1.36, y));
  // collar and neck
  B.add(rings([[1.47, 0.08, 0.072, 0.08, 0, 0.012], [1.505, 0.07, 0.066, 0.072, 0, 0.01], [1.532, 0.063, 0.06, 0.066, 0, 0.008], [1.532, 0.058, 0.055, 0.061, 0, 0.008], [1.565, 0.057, 0.055, 0.063, 0, 0.01], [1.62, 0.057, 0.052, 0.068, 0, 0.014]], circle(S(12))),
    (x, y, z, j) => (j < 3 ? R.TOP : R.SKIN), (x, y) => [BI.spine, BI.head, smooth(1.52, 1.59, y)], (x, y) => (y > 1.535 ? 0.72 : 0.9));
  // the head: jaw, cheeks, brow and the back of the skull; hair shows under the hat, a beard on the jaw
  const hw = () => BI.head;
  const head = [[1.548, 0.022, 0.034, 0.03, 0, -0.026], [1.557, 0.042, 0.06, 0.046, 0, -0.014], [1.575, 0.054, 0.082, 0.062, 0, -0.002], [1.6, 0.062, 0.088, 0.078], [1.625, 0.068, 0.091, 0.09, 0, 0.002], [1.65, 0.0715, 0.092, 0.097, 0, 0.004],
    [1.675, 0.073, 0.088, 0.101, 0, 0.005], [1.702, 0.0745, 0.092, 0.102, 0, 0.005], [1.735, 0.074, 0.09, 0.1, 0, 0.005], [1.77, 0.06, 0.072, 0.082, 0, 0.005]];
  B.add(rings(head.map((r) => [...r, 2.25].length === 7 ? [...r, 2.25] : [r[0], r[1], r[2], r[3], r[4] || 0, r[5] || 0, 2.25]), circle(S(18)), { lo: true, hi: true }),
    (x, y, z) => {
      const a = Math.atan2(Math.abs(x), -z);
      if (y > 1.605 && a > 1.95) return R.HAIR;
      if (y > 1.65 && a > 1.5) return R.HAIR;
      if (y < 1.612 && y > 1.553 && a < 1.7) return R.BEARD;
      if (y < 1.645 && a > 0.95 && a < 1.7) return R.BEARD;
      return R.SKIN;
    }, BI.head, (x, y) => 1 - 0.28 * smooth(1.69, 1.73, y));
  // nose and mouth
  B.add({ pos: [0, 1.692, -0.09, -0.013, 1.648, -0.086, 0.013, 1.648, -0.086, 0, 1.652, -0.113, 0, 1.64, -0.094], idx: [0, 3, 1, 0, 2, 3, 1, 3, 4, 3, 2, 4], cell: [] }, R.SKIN, BI.head, () => 1.04);
  B.add(rings([[1.602, 0.016, 0.004, 0, 0, -0.087], [1.606, 0.024, 0.0065, 0, 0, -0.0865], [1.611, 0.02, 0.004, 0, 0, -0.087]], [-1.4, -0.7, 0, 0.7, 1.4], { closed: false }), R.LIP, BI.head);
  for (const sx of [-1, 1]) B.add(fromGeo(G.xf(new THREE.SphereGeometry(0.03, 7, 6), sx * 0.075, 1.667, 0.012, 0, sx * 0.35, 0, 0.3, 1, 0.62)), R.SKIN, BI.head, (x, y, z) => (z < 0.006 ? 0.8 : 1));
  // wraparound safety glasses, and their arms back over the ears
  const ga = [-1.28, -1.0, -0.7, -0.4, -0.13, 0.13, 0.4, 0.7, 1.0, 1.28];
  B.add(rings([[1.663, 0.077, 0.099, 0.099, 0, 0.004, 2.3], [1.668, 0.079, 0.103, 0.103, 0, 0.004, 2.3], [1.694, 0.0805, 0.104, 0.104, 0, 0.004, 2.3], [1.701, 0.08, 0.101, 0.101, 0, 0.004, 2.3]], ga, { closed: false }),
    (x, y, z, j, i) => (j === 2 || (i === 4 && j === 0) ? R.DARK : R.GLASS), BI.head);
  for (const s of [-1, 1]) B.add(rings([[1.688, 0.0795, 0.1, 0.1, 0, 0.004, 2.3], [1.699, 0.0795, 0.1, 0.1, 0, 0.004, 2.3]], s > 0 ? [1.28, 1.5, 1.75] : [-1.75, -1.5, -1.28], { closed: false }), R.DARK, BI.head);
  // hard hat: brim with a peak, the shell and three ridges over the crown
  B.add(rings([[1.726, 0.076, 0.092, 0.102, 0, 0.004], [1.716, 0.111, 0.158, 0.131, 0, 0.004, 1.95], [1.722, 0.1125, 0.16, 0.1325, 0, 0.004, 1.95], [1.735, 0.103, 0.122, 0.122, 0, 0.004], [1.765, 0.1005, 0.115, 0.119, 0, 0.004], [1.8, 0.092, 0.104, 0.11, 0, 0.004], [1.829, 0.075, 0.084, 0.091, 0, 0.004], [1.848, 0.05, 0.056, 0.062, 0, 0.004], [1.856, 0.02, 0.022, 0.025, 0, 0.004]], circle(S(20)), { hi: true }),
    (x, y, z, j) => (j === 0 ? R.DARK : R.HAT), BI.head, (x, y) => (y < 1.722 ? 0.8 : 1));
  for (const rx of [-0.036, 0, 0.036]) {
    const pts = [];
    for (let i = 0; i <= 8; i++) { const a = -1.25 + (i / 8) * 2.5; pts.push(new THREE.Vector3(rx * (0.8 + 0.2 * Math.cos(a)), 1.737 + Math.cos(a) * (0.119 - Math.abs(rx) * 0.28), 0.004 + Math.sin(a) * 0.112)); }
    B.add(fromGeo(G.tube(pts, rx ? 0.0055 : 0.0075, 10, 6)), R.HAT, BI.head);
  }
  for (const s of [1, -1]) {
    const sh = s > 0 ? BI.shR : BI.shL, el = s > 0 ? BI.elR : BI.elL, hp = s > 0 ? BI.hipR : BI.hipL, kn = s > 0 ? BI.knR : BI.knL, an = s > 0 ? BI.anR : BI.anL;
    // the sleeve, shoulder to cuff
    const X = (y) => s * (0.21 + 0.004 * (1.13 - y));
    B.add(rings([[0.895, 0.03, 0.033, 0.033, X(0.895)], [0.93, 0.034, 0.036, 0.036, X(0.93)], [0.965, 0.037, 0.039, 0.039, X(0.965)], [1.0, 0.04, 0.042, 0.042, X(1)], [1.035, 0.043, 0.045, 0.044, X(1.035)], [1.07, 0.044, 0.046, 0.045, X(1.07)], [1.1, 0.044, 0.045, 0.046, X(1.1)], [1.13, 0.045, 0.045, 0.048, X(1.13)],
      [1.16, 0.045, 0.046, 0.047, X(1.16)], [1.2, 0.047, 0.05, 0.049, X(1.2)], [1.25, 0.05, 0.054, 0.053, X(1.25)], [1.31, 0.053, 0.058, 0.058, s * 0.21], [1.365, 0.055, 0.062, 0.063, s * 0.208], [1.41, 0.053, 0.06, 0.063, s * 0.203], [1.44, 0.045, 0.053, 0.056, s * 0.193], [1.464, 0.029, 0.036, 0.04, s * 0.178]], circle(S(10)), { hi: true, fold: 0.03 }),
      R.SLEEVE, (x, y) => (y > 1.4 ? [sh, BI.spine, smooth(1.4, 1.475, y) * 0.75] : [sh, el, smooth(1.175, 1.085, y)]), (x, y) => (s * x < 0.2 && y > 1.12 ? 0.82 : 1));
    // the glove: cuff, palm and curled fingers, and the thumb
    const gx = X(0.86);
    B.add(rings([[0.716, 0.01, 0.014, 0.012, gx - s * 0.012, -0.03], [0.728, 0.016, 0.024, 0.02, gx - s * 0.01, -0.028], [0.758, 0.019, 0.034, 0.03, gx - s * 0.005, -0.021], [0.795, 0.021, 0.04, 0.036, gx, -0.012], [0.832, 0.022, 0.04, 0.037, gx, -0.006], [0.866, 0.025, 0.033, 0.034, gx, -0.001], [0.885, 0.034, 0.037, 0.037, gx, 0], [0.915, 0.037, 0.04, 0.04, gx, 0], [0.915, 0.03, 0.033, 0.033, gx, 0]], circle(S(10)), { lo: true }),
      R.GLOVE, el);
    B.add(rings([[0.772, 0.006, 0.006, 0.006, gx - s * 0.014, -0.064], [0.782, 0.011, 0.012, 0.011, gx - s * 0.013, -0.062], [0.81, 0.0125, 0.013, 0.013, gx - s * 0.01, -0.052], [0.842, 0.0125, 0.013, 0.014, gx - s * 0.006, -0.036], [0.866, 0.008, 0.008, 0.01, gx, -0.022]], circle(6), { lo: true }), R.GLOVE, el);
    // the leg: thigh, knee pad, calf, and the hem over the boot
    const L = (y) => s * (0.1 - 0.0085 * (y / 0.92));
    const leg = [[0.068, 0.056, 0.064, 0.058], [0.09, 0.059, 0.066, 0.061], [0.125, 0.056, 0.061, 0.06], [0.165, 0.054, 0.057, 0.06], [0.215, 0.0535, 0.056, 0.063], [0.265, 0.0545, 0.056, 0.067], [0.315, 0.055, 0.057, 0.069], [0.37, 0.0555, 0.058, 0.066], [0.42, 0.057, 0.061, 0.061], [0.455, 0.059, 0.066, 0.059], [0.49, 0.06, 0.068, 0.059], [0.525, 0.061, 0.068, 0.061], [0.57, 0.063, 0.068, 0.066], [0.63, 0.069, 0.074, 0.073], [0.7, 0.076, 0.082, 0.082], [0.78, 0.083, 0.09, 0.094], [0.85, 0.086, 0.094, 0.104], [0.905, 0.08, 0.09, 0.104], [0.945, 0.055, 0.065, 0.08]];
    B.add(rings(leg.map(([y, rx, f, b]) => [y, rx, f, b, L(y), y > 0.5 ? 0 : 0.004, 2.1]), circle(S(12), 0.5), { hi: true, fold: 0.022 }),
      (x, y, z) => (y > 0.215 && y < 0.265 ? R.LBAND : y > 0.42 && y < 0.57 && z < -0.03 ? R.KNEE : R.LEG),
      (x, y) => (y > 0.8 ? [hp, BI.pelvis, smooth(0.82, 0.95, y) * 0.65] : [hp, kn, smooth(0.555, 0.425, y)]),
      (x, y) => (s * x < 0.075 && y > 0.6 ? 0.74 : 1) * (0.72 + 0.28 * smooth(0.95, 0.86, y)));
    // the boot: shaft, and the foot turned on its side to run heel to toe
    const fx = s * 0.1, tr = S(10);
    B.add(rings([[0.06, 0.047, 0.05, 0.05, fx, 0.01], [0.12, 0.05, 0.053, 0.052, fx, 0.01], [0.15, 0.05, 0.052, 0.052, fx, 0.01]], circle(tr)), R.BOOT, an);
    const foot = rings([[-0.092, 0.026, 0.03, 0.028], [-0.08, 0.041, 0.055, 0.05], [-0.05, 0.047, 0.085, 0.052], [-0.005, 0.048, 0.088, 0.052], [0.045, 0.047, 0.066, 0.052], [0.095, 0.051, 0.04, 0.052], [0.14, 0.053, 0.03, 0.052], [0.172, 0.045, 0.024, 0.05], [0.19, 0.026, 0.012, 0.036]].map(([l, rx, up, dn]) => [l, rx, up, dn, 0, 0, l < 0 ? 2.6 : 3]), circle(tr), { lo: true, hi: true });
    for (let i = 0; i < foot.pos.length; i += 3) { const [px, l, pz] = [foot.pos[i], foot.pos[i + 1], foot.pos[i + 2]]; foot.pos[i] = fx + px; foot.pos[i + 1] = 0.052 - pz; foot.pos[i + 2] = -l; }
    B.add(foot, (x, y) => (y < 0.022 ? R.SOLE : R.BOOT), an);
  }
  const core = B.reg.length;
  // ear defenders on the hat (some wear them): last, so they can be left off
  for (const sx of [-1, 1]) {
    B.add(fromGeo(G.xf(G.latheX([[0.001, -0.018], [0.03, -0.018], [0.036, -0.008], [0.036, 0.006], [0.028, 0.016], [0.001, 0.018]], 12), sx * 0.097, 1.668, 0.012, 0, 0, 0, sx, 1.18, 0.9)), R.MUFF, BI.head);
    B.add(fromGeo(G.tube([new THREE.Vector3(sx * 0.104, 1.74, 0.012), new THREE.Vector3(sx * 0.116, 1.71, 0.012), new THREE.Vector3(sx * 0.112, 1.672, 0.012)], 0.004, 5, 5)), R.DARK, BI.head);
  }
  const at = (T, a, n, norm = false) => new THREE.BufferAttribute(new T(a), n, norm);
  const out = {
    position: at(Float32Array, B.p, 3), normal: at(Float32Array, B.n, 3), skinIndex: at(Uint8Array, B.si, 4), skinWeight: at(Uint8Array, B.sw, 4, true),
    reg: B.reg, shade: B.shade, mud: B.mud, core: core * 3, all: B.reg.length * 3,
  };
  const glow = new Uint8Array(B.reg.length * 3);
  B.reg.forEach((r, f) => { if (r === R.BAND || r === R.LBAND) glow.fill(255, f * 3, f * 3 + 3); });
  out.glow = new THREE.BufferAttribute(glow, 1, true);
  bases.set(key, out);
  return out;
}

// the reflective bands throw the work lights back at night: uGlow is set by the crowd's update
export const bandGlow = { value: 0 };
let _mat = null;
function material() {
  if (_mat) return _mat;
  _mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  _mat.onBeforeCompile = (sh) => {
    sh.uniforms.uGlow = bandGlow;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGlow;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uGlow;\nvarying float vGlow;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(0.8, 0.86, 0.9) * (vGlow * uGlow);');
  };
  return _mat;
}

// opts: { seed, vest, hat, top, muffs, legBands, dirty }
export function buildPerson(opts = {}) {
  let s = (((opts.seed || 1) * 48271) % 2147483646) + 1;
  const rnd = () => { s = (s * 16807) % 2147483647; return (s % 100000) / 100000; };
  for (let i = 0; i < 4; i++) rnd();
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const D = base();
  const skin = new THREE.Color(pick(SKIN)), hair = new THREE.Color(pick(HAIR));
  const vest = opts.vest ?? pick(VEST), leg = pick(LEG), top = opts.top ?? pick(TOP);
  const shave = rnd(); // clean, stubble or a full beard
  const pal = {
    SKIN: skin, LIP: skin.clone().multiplyScalar(0.72), HAIR: hair, BEARD: skin.clone().lerp(hair, shave < 0.45 ? 0.05 : shave < 0.75 ? 0.22 : 0.58), GLASS: pick(GLASS), DARK: 0x1b1c1e,
    HAT: opts.hat ?? pick(HAT), TOP: top, SLEEVE: rnd() < 0.35 ? vest : top, VEST: vest, BAND: 0xc6cbce, TRIM: vest === 0xff6a14 ? 0xc9e01c : 0x1d2126, BELT: 0x241f1a,
    LEG: leg, KNEE: new THREE.Color(leg).multiplyScalar(0.6), LBAND: (opts.legBands ?? rnd() < 0.5) ? 0xb4b9bc : leg, BOOT: pick([0x6b4a2c, 0x2a2420, 0x7d5a33]), SOLE: 0x161412, GLOVE: pick([0xc08a3e, 0x3b4045, 0x8f9498]), MUFF: pick([0xe0352b, 0x1d1f22, 0xf0b400]),
  };
  const cols = REG.map((n) => new THREE.Color(pal[n]));
  cols[R.VEST].multiplyScalar(1.18); // fluorescent: gives back more than falls on it
  const dirty = opts.dirty ?? 0.35 + rnd() * 0.6;
  const col = new Float32Array(D.all * 3), c = new THREE.Color();
  for (let f = 0; f < D.reg.length; f++) {
    c.copy(cols[D.reg[f]]).multiplyScalar(D.shade[f]).lerp(MUD, Math.min(0.85, D.mud[f] * dirty));
    for (let v = 0; v < 3; v++) { const o = (f * 3 + v) * 3; col[o] = c.r; col[o + 1] = c.g; col[o + 2] = c.b; }
  }
  const geo = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'skinIndex', 'skinWeight']) geo.setAttribute(k, D[k]);
  geo.setAttribute('aGlow', D.glow);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setDrawRange(0, (opts.muffs ?? rnd() < 0.4) ? D.all : D.core);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.6);
  const mesh = new THREE.SkinnedMesh(geo, material());
  const bones = BONES.map(([name]) => { const b = new THREE.Bone(); b.name = name; return b; });
  BONES.forEach(([, par, x, y, z], i) => {
    if (par < 0) { bones[i].position.set(x, y, z); return; }
    const q = BONES[par];
    bones[i].position.set(x - q[2], y - q[3], z - q[4]);
    bones[par].add(bones[i]);
  });
  for (const n of ['shR', 'shL', 'hipR', 'hipL']) bones[BI[n]].rotation.order = 'XZY';
  mesh.add(bones[0]);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.6);
  mesh.castShadow = true;
  const k = 0.95 + rnd() * 0.08, wide = 0.95 + rnd() * 0.13;
  mesh.scale.set(k * wide, k, k * wide);
  const B = {}, T = {};
  BONES.forEach(([name], i) => { B[name] = bones[i]; T[name] = { x: 0, y: 0, z: 0 }; });
  const hand = (sx) => ({ sx, on: false, w: 0, spine: false, p: new THREE.Vector3(), h: new THREE.Vector3(), cur: null, at: new THREE.Vector3() });
  return { mesh, B, T, k, wide, py: 0, lift: 0, sit: null, seed: opts.seed || 1, phase: rnd() * 10, H: { R: hand(1), L: hand(-1) }, tool: null, hold: null };
}

export function disposePerson(P) {
  // the vertices are everybody's; only the colours and the bones are this one's
  P.mesh.removeFromParent();
  P.mesh.geometry.deleteAttribute('position');
  P.mesh.geometry.dispose();
  P.mesh.skeleton.dispose();
}

// a hand tool on a bone: { mesh } hung where the right glove closes
const _toolGeo = {};
export function buildTool(kind) {
  if (!_toolGeo[kind]) {
    const L = [], P = (g, c) => L.push(G.paint(g, c));
    if (kind === 'shovel') {
      P(G.xf(G.cyl(0.0165, 0.86, 8), 0, 0.2, 0), 0xa87d4c);
      P(G.xf(G.torus(0.044, 0.012, 6, 12, Math.PI), 0, 0.66, 0), 0x222426);
      P(G.xf(G.cylX(0.014, 0.088, 8), 0, 0.66, 0), 0x222426);
      const sh = new THREE.Shape(); // a round-mouth blade, dished
      sh.moveTo(-0.115, 0); sh.lineTo(0.115, 0); sh.lineTo(0.118, -0.18); sh.quadraticCurveTo(0.1, -0.3, 0, -0.33); sh.quadraticCurveTo(-0.1, -0.3, -0.118, -0.18); sh.closePath();
      const b = new THREE.ExtrudeGeometry(sh, { depth: 0.004, bevelEnabled: false, curveSegments: 6 }), p = b.attributes.position;
      for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) - (1 - (p.getX(i) / 0.12) ** 2) * 0.022);
      b.computeVertexNormals();
      P(G.xf(b, 0, -0.27, 0.004), 0x767a7c);
      P(G.xf(G.cyl(0.021, 0.17, 8, 0.017), 0, -0.21, 0), 0x55595c);
    } else if (kind === 'tablet') {
      P(G.xf(G.roundBox(0.2, 0.014, 0.28, 0.006, 2), 0, 0, 0), 0x1d2023);
      P(G.xf(G.box(0.174, 0.002, 0.245), 0, 0.0076, 0), 0x9fc4d8);
      P(G.xf(G.box(0.12, 0.002, 0.1), -0.01, 0.0086, -0.05), 0x4d7f3a);
    }
    const g = G.merge(L);
    _toolGeo[kind] = g;
  }
  const m = new THREE.Mesh(_toolGeo[kind], _toolMat || (_toolMat = new THREE.MeshLambertMaterial({ vertexColors: true })));
  m.castShadow = true;
  return m;
}
let _toolMat = null;

// ------------------------------------------------------------------------------------------ poses
// A pose sets the target angles in P.T, and may give a hand a point to reach (hand()). settle() eases the
// bones towards them, so one pose runs into the next. Hip, shoulder and elbow +x swing forwards, the
// knee bends with -x; +z lifts the right arm away from the body, +y turns its forearm in across the chest,
// and the left arm mirrors it.
const set = (o, x, y = 0, z = 0) => { o.x = x; o.y = y; o.z = z; };
const UP = 0.29, FORE = 0.3; // shoulder to elbow, elbow to the middle of the grip

function rest(P) { for (const n in P.T) set(P.T[n], 0); P.lift = 0; P.sit = null; P.hold = null; P.aim = null; P.H.R.on = P.H.L.on = false; }

// put a hand at a point: from the feet (x right, y up, z back), or from the small of the back with spine.
// hx, hy, hz: which way the elbow points
function hand(P, side, x, y, z, spine = false, hx = 0.55, hy = -1, hz = 0.35) {
  const h = P.H[side];
  h.on = true; h.spine = spine;
  h.p.set(x, y, z);
  h.h.set(hx * h.sx, hy, hz);
}

const _v = new THREE.Vector3(), _u0 = new THREE.Vector3(), _w0 = new THREE.Vector3(), _n = new THREE.Vector3(), _d = new THREE.Vector3();
const _m0 = new THREE.Matrix4(), _m1 = new THREE.Matrix4(), _torso = new THREE.Matrix4(), _inv = new THREE.Matrix4(), _q = new THREE.Quaternion();

function solveArm(P, side, k) {
  const h = P.H[side], sh = P.B['sh' + side], el = P.B['el' + side];
  h.w += ((h.on ? 1 : 0) - h.w) * k;
  if (h.on) { if (!h.cur || h.w < 0.05) (h.cur || (h.cur = new THREE.Vector3())).copy(h.p); else h.cur.lerp(h.p, Math.min(1, k * 1.5)); }
  if (h.w > 0.02 && h.cur) {
    // the target from the shoulder, in the chest's frame
    _v.copy(h.cur);
    if (!h.spine) _v.applyMatrix4(_inv);
    _v.sub(sh.position);
    const d = Math.max(0.12, Math.min(UP + FORE - 0.008, _v.length()));
    const e = Math.PI - Math.acos(Math.max(-1, Math.min(1, (UP * UP + FORE * FORE - d * d) / (2 * UP * FORE))));
    // turn the bent arm so that the hand is on the line to the target and the elbow points as asked
    _u0.set(0, -UP - FORE * Math.cos(e), -FORE * Math.sin(e)).normalize();
    _w0.set(0, -1, 0).addScaledVector(_u0, _u0.y).normalize();
    _m0.makeBasis(_u0, _w0, _n.crossVectors(_u0, _w0));
    _v.normalize();
    _w0.copy(h.h).addScaledVector(_v, -h.h.dot(_v)).normalize();
    _m1.makeBasis(_v, _w0, _n.crossVectors(_v, _w0));
    _q.setFromRotationMatrix(_m1.multiply(_m0.transpose()));
    const w = smooth(0, 1, h.w);
    sh.quaternion.slerp(_q, w);
    el.rotation.set(el.rotation.x + (e - el.rotation.x) * w, el.rotation.y * (1 - w), el.rotation.z * (1 - w));
  }
  // where the grip is now, from the feet
  h.at.set(0, -FORE, -0.012).applyQuaternion(el.quaternion);
  h.at.y -= UP;
  h.at.applyQuaternion(sh.quaternion).add(sh.position).applyMatrix4(_torso);
}

export function settle(P, dt, rate = 9) {
  const k = dt <= 0 ? 1 : 1 - Math.exp(-dt * rate), B = P.B;
  for (const n in P.T) {
    const b = B[n].rotation, t = P.T[n], a = P.E ? P.E[n] : null;
    if (a) { a.x += (t.x - a.x) * k; a.y += (t.y - a.y) * k; a.z += (t.z - a.z) * k; b.set(a.x, a.y, a.z); } else b.set(t.x, t.y, t.z);
  }
  if (!P.E) { P.E = {}; for (const n in P.T) P.E[n] = { ...P.T[n] }; }
  // the hips ride at the height that puts the lower foot on the ground (unless sitting)
  const E = P.E, leg = (h, n) => 0.43 * Math.cos(h.x) * Math.cos(h.z) + 0.405 * Math.cos(h.x + n.x) + 0.085;
  const want = P.sit != null ? P.sit : Math.max(leg(E.hipR, E.knR), leg(E.hipL, E.knL)) + 0.03 + P.lift;
  P.py = P.py ? P.py + (want - P.py) * Math.min(1, k * 1.6) : want;
  B.pelvis.position.y = P.py;
  B.pelvis.updateMatrix(); B.spine.updateMatrix();
  _torso.multiplyMatrices(B.pelvis.matrix, B.spine.matrix);
  _inv.copy(_torso).invert();
  solveArm(P, 'R', k); solveArm(P, 'L', k);
  if (P.aim) { if (P.aimAt) P.aimAt.lerp(P.aim, Math.min(1, k * 1.5)); else P.aimAt = P.aim.clone(); } else P.aimAt = null;
  if (P.tool) _holdTool(P);
}

// the shovel or the tablet, where the hands have it
export function giveTool(P, kind) {
  if (P.tool) P.tool.mesh.removeFromParent();
  P.tool = kind ? { kind, mesh: buildTool(kind) } : null;
  if (P.tool) P.mesh.add(P.tool.mesh);
}

const _dn = new THREE.Vector3(0, -1, 0);
function _holdTool(P) {
  const m = P.tool.mesh, R0 = P.H.R.at, L0 = P.H.L.at;
  if (P.tool.kind === 'tablet') {
    m.rotation.set(P.hold === 'tablet' ? 0.62 : -1.35, P.hold === 'tablet' ? 0 : 0.2, 0);
    m.position.copy(L0);
    if (P.hold === 'tablet') { m.position.x += 0.07; m.position.y += 0.035; m.position.z -= 0.03; } else m.position.y -= 0.08;
    return;
  }
  if (P.hold === 'two') {
    // grip in the right hand, the shaft running through the left towards where the blade is wanted
    _d.subVectors(P.aimAt || L0, R0).normalize();
    m.position.copy(R0).addScaledVector(_d, 0.66);
  } else if (P.hold === 'lean') {
    _d.set(0, -1, 0.04).normalize();
    m.position.set(0.02, 0.6, -0.36);
  } else {
    // carried at the point of balance, blade ahead and down
    _d.set(0, -0.34, -1).normalize();
    m.position.copy(R0).addScaledVector(_d, 0.05);
  }
  m.quaternion.setFromUnitVectors(_dn, _d);
}

// standing at ease: weight shifting from leg to leg, breathing, arms loose; look = head turn (+ is left)
export function poseStand(P, t, look = 0, down = 0) {
  rest(P);
  const T = P.T, w = Math.sin(t * 0.37 + P.phase);
  set(T.pelvis, 0, 0, w * 0.04);
  set(T.hipR, 0.02 + Math.max(0, w) * 0.12, -0.12, -w * 0.04 + 0.05); set(T.hipL, 0.02 + Math.max(0, -w) * 0.12, 0.12, -w * 0.04 - 0.05);
  set(T.knR, -Math.max(0, w) * 0.24); set(T.knL, -Math.max(0, -w) * 0.24);
  set(T.anR, Math.max(0, w) * 0.12); set(T.anL, Math.max(0, -w) * 0.12);
  set(T.spine, 0.02 + Math.sin(t * 1.5 + P.phase) * 0.012 + down * 0.25, look * 0.25, -w * 0.035);
  set(T.head, 0.03 + down * 0.45, look * 0.75);
  set(T.shR, 0.05, 0.12, 0.09); set(T.shL, 0.05, -0.12, -0.09);
  set(T.elR, 0.2); set(T.elL, 0.2);
}

// arms folded, watching the work
export function poseWatch(P, t, look = 0) {
  poseStand(P, t, look);
  const T = P.T;
  set(T.shR, 0.52, 1.12, 0.1); set(T.elR, 1.72);
  set(T.shL, 0.66, -1.05, -0.1); set(T.elL, 1.62);
}

// hands on hips
export function poseHips(P, t, look = 0) {
  poseStand(P, t, look);
  hand(P, 'R', 0.05 + 0.165, -0.02, -0.02, true, 1, -0.25, 0.75);
  hand(P, 'L', -0.05 - 0.165, -0.02, -0.02, true, 1, -0.25, 0.75);
}

// walking: ph in radians (a full turn is two steps), amt stride 0..1, run 0..1; hold: arms busy with 'shovel' or 'tablet'
export function poseWalk(P, ph, amt = 1, run = 0, hold = null) {
  rest(P);
  const T = P.T, A = (0.43 + 0.22 * run) * amt;
  const leg = (h, n, a, p) => {
    const s = Math.sin(p), c = Math.cos(p);
    // the leg swings through bent, lands nearly straight and gives a little as it takes the weight
    const bend = 0.06 + Math.max(0, c) ** 1.5 * (0.95 + 0.55 * run) * amt + Math.max(0, Math.sin(p + 2.3)) * 0.14 * amt;
    set(h, s * A + 0.05 * amt + 0.18 * run * Math.max(0, c)); set(n, -bend);
    set(a, Math.max(-0.35, Math.min(0.5, bend - s * A - 0.05)) * 0.55 - Math.max(0, -s) * Math.max(0, c) * 0.5);
  };
  leg(T.hipR, T.knR, T.anR, ph);
  leg(T.hipL, T.knL, T.anL, ph + Math.PI);
  const s = Math.sin(ph);
  P.lift = Math.abs(Math.cos(ph)) * 0.05 * run;
  set(T.pelvis, 0.02 + 0.1 * run, s * 0.1 * amt, Math.cos(ph) * 0.03 * amt);
  set(T.spine, 0.04 * amt + 0.1 * run, -s * 0.17 * amt, -Math.cos(ph) * 0.03 * amt);
  set(T.head, -0.04 - 0.1 * run, s * 0.06 * amt);
  const arm = (sh, el, q, sx) => { set(sh, -q * (0.42 + 0.3 * run) * amt + 0.03, sx * 0.1, sx * 0.09); set(el, 0.24 + Math.max(0, -q) * 0.4 * amt + 1.15 * run); };
  arm(T.shR, T.elR, s, 1); arm(T.shL, T.elL, -s, -1);
  if (hold === 'shovel') { set(T.shR, 0.06 - s * 0.08, 0, 0.13); set(T.elR, 0.3); }
  if (hold === 'tablet') { set(T.shL, 0.05 + s * 0.06, -0.2, -0.1); set(T.elL, 0.35); }
}

// the banksman bringing a lorry back: both arms out in front, forearms waving it on together
export function poseBeckon(P, t, look = 0) {
  poseStand(P, t, look);
  const T = P.T, w = 0.5 + 0.5 * Math.sin(t * 5.2);
  set(T.shR, 1.15 - w * 0.12, 0.12, 0.28); set(T.shL, 1.15 - w * 0.12, -0.12, -0.28);
  set(T.elR, 0.35 + w * 1.35); set(T.elL, 0.35 + w * 1.35);
}

// one arm out to the side pointing the way (side +1: his right), the other loose
export function posePoint(P, t, side = 1, look = 0) {
  poseStand(P, t, look + -side * 0.5);
  const T = P.T, w = Math.sin(t * 4) * 0.06;
  if (side > 0) { set(T.shR, 0.15, 0, 1.45 + w); set(T.elR, 0.12); } else { set(T.shL, 0.15, 0, -1.45 - w); set(T.elL, 0.12); }
}

// stop: one arm straight up, palm out
export function poseStop(P, t, look = 0) {
  poseStand(P, t, look);
  set(P.T.shR, 2.75, 0, 0.12); set(P.T.elR, 0.22);
}

// a wave, or a thumbs-up at chest height
export function poseWave(P, t, look = 0) {
  poseStand(P, t, look);
  set(P.T.shR, 2.35, 0, 0.35); set(P.T.elR, 0.55 + Math.sin(t * 8) * 0.12, 0, Math.sin(t * 8) * 0.38);
}
export function poseThumb(P, t, look = 0) {
  poseStand(P, t, look);
  hand(P, 'R', 0.4, 1.5 + Math.sin(t * 5) * 0.015, -0.36, false, 0.75, -1, 0.1);
}

// leaning on a shovel stood in front, both hands on the grip
export function poseLean(P, t, look = 0) {
  poseStand(P, t, look);
  P.hold = 'lean';
  P.T.spine.x += 0.12; P.T.pelvis.x += 0.03;
  hand(P, 'R', 0.05, 1.27, -0.35, false, 0.9, -0.8, 0.2);
  hand(P, 'L', -0.02, 1.23, -0.36, false, 0.9, -0.8, 0.2);
}

// shovelling: [grip, blade] at the start, pushed in, lifted, thrown to the left, and back
const DIG = [[0, 0.2, 0.96, -0.2, -0.1, 0.12, -1.0], [0.2, 0.2, 0.78, -0.4, -0.12, -0.03, -1.22], [0.3, 0.2, 0.74, -0.46, -0.12, -0.05, -1.3], [0.45, 0.24, 0.84, -0.2, -0.1, 0.4, -1.12], [0.62, 0.08, 1.0, -0.3, -0.95, 0.66, -0.68], [0.7, 0.06, 1.02, -0.3, -1.02, 0.52, -0.6], [1, 0.2, 0.96, -0.2, -0.1, 0.12, -1.0]];
const _aim = new THREE.Vector3();
export function poseDig(P, t) {
  rest(P);
  const T = P.T, u = (t * 0.36) % 1;
  let i = 0;
  while (i < DIG.length - 2 && u > DIG[i + 1][0]) i++;
  const a = DIG[i], b = DIG[i + 1], f = smooth(0, 1, (u - a[0]) / (b[0] - a[0])), q = (n) => a[n] + (b[n] - a[n]) * f;
  const low = smooth(0.0, 0.22, u) * (1 - smooth(0.32, 0.5, u)), sw = smooth(0.45, 0.62, u) * (1 - smooth(0.72, 0.95, u));
  // left foot ahead, knees giving as the blade goes in
  set(T.hipL, 0.5 + low * 0.35, 0.1, -0.08); set(T.knL, -0.45 - low * 0.55); set(T.anL, 0.05 + low * 0.15);
  set(T.hipR, -0.12 + low * 0.12, -0.25, 0.1); set(T.knR, -0.28 - low * 0.35); set(T.anR, 0.3 + low * 0.2);
  set(T.pelvis, 0.16 + low * 0.2, 0.1 + sw * 0.35);
  set(T.spine, 0.3 + low * 0.5 - sw * 0.12, sw * 0.4);
  set(T.head, -0.05, -sw * 0.25 + 0.05);
  P.hold = 'two';
  _d.set(q(4) - q(1), q(5) - q(2), q(6) - q(3)).normalize();
  P.aim = _aim.set(q(4), q(5), q(6));
  // the left hand slides down the shaft for the lift and the throw, and up it as the blade goes in
  const l = 0.42 - low * 0.14;
  hand(P, 'R', q(1), q(2), q(3), false, 0.8, -0.3, 0.8);
  hand(P, 'L', q(1) + _d.x * l, q(2) + _d.y * l, q(3) + _d.z * l, false, 0.8, -0.6, 0.3);
}

// reading a tablet held in the left hand, tapping it with the right
export function poseTablet(P, t, look = 0) {
  const down = Math.max(0, 0.85 - Math.abs(look));
  poseStand(P, t, look, down);
  P.hold = 'tablet';
  const tap = Math.max(0, Math.sin(t * 3.1)) * Math.max(0, Math.sin(t * 0.7));
  hand(P, 'L', -0.09, 1.14, -0.3, false, 0.6, -1, 0.2);
  hand(P, 'R', 0.07, 1.2 + (1 - tap) * 0.03, -0.3 + (1 - tap) * 0.02, false, 0.7, -1, 0.2);
}

// at a wheel: thighs forward, shins down, hands on the rim. sit: height of the hips over the floor;
// wheel: [x, y, z, radius] of the rim from the feet (turn: how far it is turned)
export function poseSeated(P, t = 0, sit = 0.5, wheel = null, turn = 0, levers = null) {
  rest(P);
  const T = P.T;
  P.sit = sit;
  set(T.hipR, 1.42, -0.05, 0.08); set(T.hipL, 1.42, 0.05, -0.08); set(T.knR, -1.2); set(T.knL, -1.3);
  set(T.pelvis, -0.1); set(T.spine, 0.02);
  set(T.shR, 0.92, 0.1, 0.1); set(T.elR, 0.62); set(T.shL, 0.92, -0.1, -0.1); set(T.elL, 0.62);
  set(T.head, 0.05, Math.sin(t * 0.31 + P.phase) * 0.35);
  if (wheel) for (const [s, a0] of [['R', 0.35], ['L', Math.PI - 0.35]]) {
    if (levers && levers[s]) continue;
    const a = a0 + turn;
    hand(P, s, wheel[0] + Math.cos(a) * wheel[3], wheel[1] + Math.sin(a) * wheel[3] * 0.5, wheel[2] - Math.sin(a) * wheel[3] * 0.86);
  }
  if (levers) for (const s of ['R', 'L']) if (levers[s]) hand(P, s, levers[s].x, levers[s].y, levers[s].z, false, 0.5, -1, 0.75);
}
