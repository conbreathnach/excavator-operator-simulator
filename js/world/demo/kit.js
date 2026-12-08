// The parts buildings are made of in the demolition yard: every layer of a wall, floor, roof or
// frame (bricks and mortar, blocks, studs, insulation, cables, plasterboard, tiles, trusses, steel,
// concrete and its rebar) and the fittings inside, each a small piece of properly shaped geometry.
// A part is built once and drawn instanced, so a whole site of buildings costs one draw call per
// kind of part. Parts are named 'kind|arg|arg...' and built the first time they are asked for.
import * as THREE from 'three';
import { Pixmap, NoiseField } from '../../gfx/pixmap.js';
import { dataTex, woodTexture, steelTexture } from '../../gfx/textures.js';
import { roundBox, tube, lathe, extrudeSide, extrudeUp, extrudeFront, shape, xf, paint, merge } from '../../gfx/geom.js';
import { RNG } from '../../core/rng.js';

const TAU = Math.PI * 2;
const hash = (a, b = 0, c = 0) => { const h = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453; return h - Math.floor(h); };
const C = (r, g, b) => new THREE.Color(r, g, b);

// ------------------------------------------------------------------------- textures
function tex(size, fn) { const p = new Pixmap(size, size); fn(p); return dataTex(p, 1); }

function osbTex(size = 256) {
  return tex(size, (p) => {
    const rng = new RNG(71), F = new NoiseField(size, 71, 8, 3);
    p.shade((u, v, o, x, y) => { const k = 0.8 + F.at(x, y) * 0.1; o[0] = 0.8 * k; o[1] = 0.64 * k; o[2] = 0.4 * k; o[3] = 1; });
    for (let i = 0; i < 1500; i++) {
      const x = rng.range(0, size), y = rng.range(0, size), a = rng.range(-0.6, 0.6), L = rng.range(10, 32), k = rng.range(0.7, 1.22);
      p.line(x, y, x + Math.cos(a) * L, y + Math.sin(a) * L, rng.range(2.5, 6), 0.82 * k, 0.64 * k, 0.38 * k, 0.85);
    }
  });
}
function paperTex(size = 128, seed = 72) {
  return tex(size, (p) => {
    const F = new NoiseField(size, seed, 16, 3), G = new NoiseField(size, seed + 1, 64, 1);
    p.shade((u, v, o, x, y) => { const k = 0.93 + F.at(x, y) * 0.04 + G.at(x, y) * 0.03; o[0] = o[1] = o[2] = k; o[3] = 1; });
  });
}
function woolTex(size = 128) {
  return tex(size, (p) => {
    const rng = new RNG(74), F = new NoiseField(size, 74, 10, 4);
    p.shade((u, v, o, x, y) => { const k = 0.8 + F.at(x, y) * 0.22; o[0] = o[1] = o[2] = k; o[3] = 1; });
    for (let i = 0; i < 1000; i++) {
      const x = rng.range(0, size), y = rng.range(0, size), a = rng.range(0, TAU), L = rng.range(4, 16), k = rng.range(0.68, 1.15);
      p.line(x, y, x + Math.cos(a) * L, y + Math.sin(a) * L, 1, k, k, k, 0.5);
    }
  });
}
function grainTex(size = 128, seed = 75, amt = 0.16, specks = 2) {
  return tex(size, (p) => {
    const rng = new RNG(seed), F = new NoiseField(size, seed, 24, 3), G = new NoiseField(size, seed + 1, 96, 1);
    p.shade((u, v, o, x, y) => { const k = 0.9 + F.at(x, y) * amt + G.at(x, y) * amt * 0.6; o[0] = o[1] = o[2] = k; o[3] = 1; });
    for (let i = 0; i < size * specks; i++) { const k = rng.next() < 0.5 ? 0.62 : 1.18; p.plot(rng.range(0, size), rng.range(0, size), k, k, k, 0.5); }
  });
}
function concTex(size = 256) {
  return tex(size, (p) => {
    const rng = new RNG(78), F = new NoiseField(size, 78, 6, 4), G = new NoiseField(size, 79, 48, 2);
    p.shade((u, v, o, x, y) => {
      // the joints of the formwork boards, faintly
      const b = Math.abs(((v * 4) % 1) - 0.5) > 0.494 ? 0.9 : 1;
      const k = (0.88 + F.at(x, y) * 0.14 + G.at(x, y) * 0.06) * b;
      o[0] = o[1] = o[2] = k; o[3] = 1;
    });
    for (let i = 0; i < 300; i++) p.blob(rng.range(0, size), rng.range(0, size), rng.range(0.6, 1.7), [0.38, 0.38, 0.38], 0.7);
  });
}
// low-detail brickwork: 3 bricks x 6 courses to the tile (0.675 x 0.45 m), stretcher bond
function brickTileTex(S) {
  return tex(256, (p) => {
    const F = new NoiseField(256, 76, 24, 3);
    p.shade((u, v, o, x, y) => {
      const row = Math.floor(v * 6), bu = (u + (row % 2 ? 1 / 6 : 0)) * 3, bi = Math.floor(bu);
      const fu = bu - bi, fv = v * 6 - row;
      const n = F.at(x, y);
      if (fu < 0.045 || fv < 0.13) { const k = 0.86 + n * 0.1; o[0] = S.m[0] * k; o[1] = S.m[1] * k; o[2] = S.m[2] * k; }
      else {
        const id = row * 7 + (((bi % 3) + 3) % 3), c = S.c[id % S.c.length], k = 0.9 + hash(id, 3) * 0.18 + n * 0.12;
        o[0] = c[0] * k; o[1] = c[1] * k; o[2] = c[2] * k;
      }
      o[3] = 1;
    });
  });
}
function blockTileTex() {
  return tex(256, (p) => {
    const F = new NoiseField(256, 77, 32, 3), G = new NoiseField(256, 78, 120, 1);
    p.shade((u, v, o, x, y) => {
      const row = Math.floor(v * 2), bu = (u + (row % 2 ? 0.25 : 0)) * 2, fu = bu - Math.floor(bu), fv = v * 2 - row;
      const k = fu < 0.022 || fv < 0.044 ? 0.78 + F.at(x, y) * 0.08 : 0.92 + F.at(x, y) * 0.1 + G.at(x, y) * 0.08;
      o[0] = 0.66 * k; o[1] = 0.66 * k; o[2] = 0.64 * k; o[3] = 1;
    });
  });
}
// low-detail roof tiles: rows of rolled concrete tiles, shadow under each row's tail
function tileTex() {
  return tex(256, (p) => {
    const F = new NoiseField(256, 79, 16, 3);
    p.shade((u, v, o, x, y) => {
      const fv = (v * 4) % 1, roll = 0.5 + 0.5 * Math.cos(u * TAU * 4);
      const k = (0.75 + roll * 0.25) * (fv > 0.9 ? 0.55 : 1) * (0.9 + F.at(x, y) * 0.12);
      o[0] = o[1] = o[2] = k; o[3] = 1;
    });
  });
}
function chipTex(size = 128) {
  return tex(size, (p) => {
    const rng = new RNG(83), F = new NoiseField(size, 83, 20, 2);
    p.shade((u, v, o, x, y) => { const k = 0.85 + F.at(x, y) * 0.08; o[0] = 0.8 * k; o[1] = 0.68 * k; o[2] = 0.5 * k; o[3] = 1; });
    for (let i = 0; i < 2600; i++) { const k = rng.range(0.6, 1.25); p.plot(rng.range(0, size), rng.range(0, size), 0.78 * k, 0.64 * k, 0.45 * k, 0.8); }
  });
}
// pine floorboards, 4 to the tile
function floorTex() {
  const t = woodTexture(256, 84, [0.82, 0.62, 0.38]);
  const d = t.image.data, n = 256;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (x % 64 < 2) { const i = (y * n + x) * 4; d[i] *= 0.45; d[i + 1] *= 0.45; d[i + 2] *= 0.45; }
  t.needsUpdate = true;
  return t;
}
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}
// foil-faced PIR insulation board, printed
function foilTex() {
  return canvasTex(256, 256, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#d3d6d9'); g.addColorStop(0.45, '#f1f2f3'); g.addColorStop(1, '#c9cdd0');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.strokeStyle = 'rgba(0,0,0,0.06)';
    for (let i = 0; i < 40; i++) { x.beginPath(); x.moveTo(Math.random() * w, Math.random() * h); x.lineTo(Math.random() * w, Math.random() * h); x.stroke(); }
    x.fillStyle = 'rgba(30,70,150,0.6)'; x.font = 'bold 17px Arial';
    for (let r = 0; r < 4; r++) x.fillText('THERMAL PIR 60mm  λ0.022', (r % 2) * 40 + 6, 36 + r * 64);
  });
}
// breather membrane (house wrap) on timber frame
function wrapTex() {
  return canvasTex(256, 256, (x, w, h) => {
    x.fillStyle = '#eef0f0'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) { x.fillStyle = `rgba(0,0,0,${Math.random() * 0.05})`; x.fillRect(Math.random() * w, Math.random() * h, 3, 1); }
    x.fillStyle = 'rgba(40,90,170,0.55)'; x.font = 'bold 20px Arial';
    for (let r = 0; r < 4; r++) x.fillText('BREATHER MEMBRANE', (r % 2) * 50 + 4, 40 + r * 64);
  });
}

// ------------------------------------------------------------------------- materials
function makeMats(hq) {
  const L = (o) => new THREE.MeshLambertMaterial({ vertexColors: true, ...o });
  const Ph = (o) => new THREE.MeshPhongMaterial({ vertexColors: true, ...o });
  const m = {
    wood: L({ map: woodTexture(256, 44, [0.9, 0.78, 0.58]) }),
    pwood: L({ map: woodTexture(128, 45, [0.97, 0.97, 0.97]) }),
    osb: L({ map: osbTex() }),
    gypsum: L({ map: paperTex(128, 72) }),
    wool: L({ map: woolTex() }),
    grain: L({ map: grainTex(128, 75, 0.16) }),
    blockLo: L({ map: blockTileTex() }),
    conc: L({ map: concTex() }),
    render: L({ map: grainTex(128, 80, 0.32, 4) }),
    foil: L({ map: foilTex() }),
    wrap: L({ map: wrapTex() }),
    felt: L({ map: grainTex(64, 81, 0.25) }),
    tileLo: L({ map: tileTex() }),
    chip: L({ map: chipTex() }),
    fboard: L({ map: floorTex() }),
    carpet: L({ map: grainTex(64, 82, 0.4, 6) }),
    steel: L({ map: steelTexture(128, 9, [0.9, 0.9, 0.9]) }),
    pvc: Ph({ specular: 0x2a2a2a, shininess: 30 }),
    ceramic: Ph({ specular: 0x888888, shininess: 90 }),
    metal: Ph({ specular: 0x777777, shininess: 60 }),
    glass: Ph({ color: 0xa9bdc7, specular: 0xdddddd, shininess: 110, transparent: true, opacity: 0.3, depthWrite: false }),
    lite: Ph({ color: 0xd8e4e0, specular: 0x444444, shininess: 30, transparent: true, opacity: 0.6, depthWrite: false }),
    plain: L({}),
  };
  for (const k in BRICK) m['brickLo_' + k] = L({ map: brickTileTex(BRICK[k]) });
  void hq;
  return m;
}

// ------------------------------------------------------------------------- geometry helpers
function bx(w, h, d, x = 0, y = 0, z = 0) { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; }
function rb(w, h, d, r, x = 0, y = 0, z = 0) { const g = roundBox(w, h, d, r, 1); g.translate(x, y, z); return g; }
function col(g, c, noise = 0.04) { return paint(g, c, { noise }); }
// UVs in metres projected along each face; v runs along `grain` (0 x, 1 y, 2 z) wherever the face holds it
function uvs(g, s = 1, grain = 1) {
  const pos = g.attributes.position, nor = g.attributes.normal, n = pos.count, uv = new Float32Array(n * 2), c = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const ax = Math.abs(nor.getX(i)), ay = Math.abs(nor.getY(i)), az = Math.abs(nor.getZ(i));
    const d = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
    c[0] = pos.getX(i); c[1] = pos.getY(i); c[2] = pos.getZ(i);
    let a, b;
    if (d === 0) { a = 2; b = 1; } else if (d === 1) { a = 0; b = 2; } else { a = 0; b = 1; }
    if (grain !== d) { if (a === grain) { a = b; b = grain; } else b = grain; }
    uv[i * 2] = c[a] * s; uv[i * 2 + 1] = c[b] * s;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
function setUV(g, fn) {
  const pos = g.attributes.position, nor = g.attributes.normal, uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const r = fn(pos.getX(i), pos.getY(i), pos.getZ(i), nor.getX(i), nor.getY(i), nor.getZ(i));
    uv[i * 2] = r[0]; uv[i * 2 + 1] = r[1];
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
// vertex colour from the face normal (a board's paper faces and its gypsum edges)
function paintBy(g, fn) {
  const nor = g.attributes.normal, n = nor.count, c = new Float32Array(n * 3), cc = new THREE.Color();
  for (let i = 0; i < n; i++) {
    cc.set(fn(nor.getX(i), nor.getY(i), nor.getZ(i)));
    c[i * 3] = cc.r; c[i * 3 + 1] = cc.g; c[i * 3 + 2] = cc.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
// a closed band of thickness t along a polyline (profiles of sheets and cold-rolled sections)
function band(pts, t) {
  const n = pts.length, off = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    dx /= l; dy /= l;
    // miter: the offset of the corner along the bisector
    let k = 1;
    if (i > 0 && i < n - 1) {
      const ux = pts[i][0] - a[0], uy = pts[i][1] - a[1], ul = Math.hypot(ux, uy) || 1;
      const cs = (ux / ul) * dx + (uy / ul) * dy;
      k = 1 / Math.max(0.35, Math.sqrt((1 + cs) / 2));
    }
    off.push([pts[i][0] - dy * t * k, pts[i][1] + dx * t * k]);
  }
  return pts.concat(off.reverse());
}
// a straight member between two points in the y-z plane (truss chords and webs), wx thick in x
function bar(a, b, wx, hy) {
  const dy = b[1] - a[1], dz = b[0] - a[0], L = Math.hypot(dy, dz);
  const g = bx(wx, hy, L);
  g.rotateX(Math.atan2(-dy, dz));
  g.translate(0, (a[1] + b[1]) / 2, (a[0] + b[0]) / 2);
  return g;
}
// a strip of rolled tiles across x, from z0 (head, on its batten) to z1 (tail, lying on the row below)
function tileRow(w, z0, z1, prof, period, lift, t, rng, base) {
  const nx = Math.max(2, Math.round((w / period) * 8)), pos = [], col = [], idx = [];
  const xs = [];
  for (let i = 0; i <= nx; i++) xs.push(-w / 2 + (w * i) / nx);
  const shade = xs.map((x) => { const tile = Math.floor((x + w / 2 + 1e-4) / period); return 0.86 + hash(tile, z0 * 7, base.r) * 0.22 * (rng ? 1 : 0); });
  const P = (x, y, z, k) => { pos.push(x, y, z); col.push(base.r * k, base.g * k, base.b * k); return pos.length / 3 - 1; };
  const top = [], bot = [];
  for (let i = 0; i <= nx; i++) {
    const y = prof(xs[i]);
    top.push([P(xs[i], y + t, z0, shade[i]), P(xs[i], y + t + lift, z1, shade[i] * 0.97)]);
    bot.push([P(xs[i], y, z0, shade[i] * 0.6), P(xs[i], y + lift, z1, shade[i] * 0.6)]);
  }
  for (let i = 0; i < nx; i++) {
    const [a0, a1] = top[i], [b0, b1] = top[i + 1];
    idx.push(a0, a1, b0, b0, a1, b1);
    const [c0, c1] = bot[i], [d0, d1] = bot[i + 1];
    idx.push(c0, d0, c1, d0, d1, c1);
    // the tail (nose) of the row
    idx.push(a1, c1, b1, b1, c1, d1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  const ng = g.toNonIndexed();
  ng.computeVertexNormals();
  return ng;
}

// ------------------------------------------------------------------------- palettes
export const BRICK = {
  red: { c: [[0.56, 0.23, 0.15], [0.63, 0.28, 0.19], [0.5, 0.2, 0.15], [0.6, 0.31, 0.22], [0.45, 0.19, 0.15]], m: [0.68, 0.66, 0.62] },
  buff: { c: [[0.74, 0.58, 0.4], [0.7, 0.52, 0.36], [0.78, 0.63, 0.45], [0.66, 0.5, 0.36]], m: [0.72, 0.7, 0.66] },
  brown: { c: [[0.42, 0.26, 0.18], [0.48, 0.3, 0.2], [0.38, 0.22, 0.16], [0.52, 0.34, 0.24]], m: [0.62, 0.6, 0.56] },
};
const BOARD = {
  // material, waste category, uv scale, colour of the cut edges
  osb: ['osb', 'timber', 1.1, 0xa88552], gypsum: ['gypsum', 'gypsum', 1, 0xfbfbf6], plaster: ['render', 'gypsum', 2.2, 0xf0ece6],
  render: ['render', 'inert', 1.6, 0xb9b3a8], chip: ['chip', 'timber', 1, 0xb89f78], fboard: ['fboard', 'timber', 1, 0x9a7a52],
  ply: ['wood', 'timber', 1, 0xc9ad80], wrap: ['wrap', 'mixed', 1, 0xdedede], felt: ['felt', 'mixed', 2, 0x333333], carpet: ['carpet', 'mixed', 3, 0x888888],
  vinyl: ['grain', 'mixed', 2, 0xaaaaaa],
};

// ------------------------------------------------------------------------- the parts
const R = (geo, m, cat, o = {}) => ({ geo, m, cat, ...o });
const P = {};

// ---- timber framing (v of the wood texture runs along the grain)
P.stud = ([L, d]) => R(col(uvs(bx(0.045, L, d), 1.1, 1), 0xffffff, 0.05), 'wood', 'timber');
P.plate = ([L, d]) => R(col(uvs(bx(L, 0.045, d), 1.1, 0), 0xffffff, 0.05), 'wood', 'timber');
P.joist = ([L, d]) => R(col(uvs(bx(0.047, d, L), 1.1, 2), 0xffffff, 0.05), 'wood', 'timber');
P.batten = ([L]) => R(col(uvs(bx(L, 0.025, 0.05), 1.1, 0), 0xe0c79a, 0.05), 'wood', 'timber');
P.trim = ([L, w, t]) => R(col(uvs(bx(w, L, t), 1, 1), 0xffffff, 0.02), 'pwood', 'timber');

// a mineral wool batt squeezed between studs: it bulges out of the frame
P.batt = ([w, h, d]) => {
  const g = new THREE.BoxGeometry(w, h, d, Math.max(2, Math.round(w / 0.08)), Math.max(2, Math.round(h / 0.08)), 1);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (Math.abs(z) < d / 2 - 1e-5) continue;
    const fx = 1 - ((2 * x) / w) ** 2, fy = 1 - ((2 * y) / h) ** 6;
    pos.setZ(i, z + Math.sign(z) * (0.003 + 0.011 * fx * fy + (hash(x * 9, y * 9, Math.sign(z)) - 0.5) * 0.008));
  }
  g.computeVertexNormals();
  return R(col(uvs(g, 2.2, 1), 0xffffff, 0.12), 'wool', 'insul');
};
// loft insulation rolled out between the ceiling joists
P.quilt = ([w, d, th]) => {
  const g = new THREE.BoxGeometry(w, th, d, Math.max(2, Math.round(w / 0.1)), 1, Math.max(2, Math.round(d / 0.1)));
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (y < th / 2 - 1e-5) continue;
    pos.setY(i, y + 0.02 * (1 - ((2 * x) / w) ** 4) * (1 - ((2 * z) / d) ** 4) + (hash(x * 7, z * 7) - 0.5) * 0.025);
  }
  g.computeVertexNormals();
  return R(col(uvs(g, 1.8, 2), 0xffffff, 0.12), 'wool', 'insul');
};

// ---- services
P.cable = ([L, sag]) => {
  const pts = [];
  for (let k = 0; k <= 8; k++) { const u = k / 8; pts.push([(u - 0.5) * L, -sag * 4 * u * (1 - u), 0]); }
  return R(col(tube(pts, 0.0045, 12, 5), 0xffffff, 0), 'pvc', 'metal');
};
P.drop = ([L]) => R(col(tube([[0, L / 2, 0], [0.004, L / 6, 0.002], [-0.003, -L / 6, 0], [0, -L / 2, 0]], 0.0045, 10, 5), 0xffffff, 0), 'pvc', 'metal');
P.pipe = ([L, r]) => { const g = new THREE.CylinderGeometry(r, r, L, 8); g.rotateZ(Math.PI / 2); return R(col(g, 0xc87a48, 0.02), 'metal', 'metal'); };
P.vpipe = ([L, r]) => R(col(new THREE.CylinderGeometry(r, r, L, 8), 0xc87a48, 0.02), 'metal', 'metal');
P.sockbox = () => R(col(bx(0.072, 0.072, 0.035, 0, 0, 0.0175), 0xd9752b, 0.03), 'pvc', 'mixed');
P.socket = () => {
  const p = [col(rb(0.146, 0.086, 0.009, 0.003, 0, 0, 0.0045), 0xf4f4f0, 0.01)];
  for (const sx of [-0.036, 0.036]) {
    for (const dx of [-0.011, 0.011]) p.push(col(bx(0.0045, 0.008, 0.002, sx + dx, -0.004, 0.0095), 0x202020, 0));
    p.push(col(bx(0.004, 0.009, 0.002, sx, 0.014, 0.0095), 0x202020, 0));
    p.push(col(bx(0.011, 0.007, 0.004, sx + 0.025, 0.027, 0.01), 0xeeeeea, 0));
  }
  return R(merge(p), 'pvc', 'mixed');
};
P.switch = () => R(merge([col(rb(0.086, 0.086, 0.009, 0.003, 0, 0, 0.0045), 0xf4f4f0, 0.01), col(rb(0.024, 0.04, 0.006, 0.002, 0, 0, 0.011), 0xeeeeea, 0)]), 'pvc', 'mixed');
// the consumer unit (fuse board) with its breakers and the tails going up into the ceiling
P.cu = () => {
  const p = [col(rb(0.34, 0.26, 0.11, 0.01, 0, 0, 0.055), 0xf2f2ee, 0.01), col(bx(0.3, 0.07, 0.01, 0, 0.015, 0.105), 0x2a2a2a, 0)];
  for (let k = 0; k < 12; k++) p.push(col(bx(0.017, 0.04, 0.012, -0.121 + k * 0.022, 0.015, 0.112), k === 0 ? 0xd23b2b : k === 6 ? 0x2b6dd2 : 0xf5f5f5, 0));
  for (let k = 0; k < 6; k++) p.push(col(tube([[-0.1 + k * 0.04, 0.12, 0.04], [-0.1 + k * 0.04, 0.3, 0.035], [-0.12 + k * 0.05, 0.6, 0.02]], 0.006, 6, 5), [0xeeeeee, 0x8a8a8a, 0x8b5a2b, 0xeeeeee, 0x8a8a8a, 0x222222][k], 0));
  return R(merge(p), 'pvc', 'mixed');
};
// the meter box set into the outside wall
P.meter = () => R(merge([col(rb(0.42, 0.62, 0.2, 0.02, 0, 0, 0.1), 0xd8d0b8, 0.02), col(bx(0.36, 0.005, 0.01, 0, 0.0, 0.2), 0x9a9480, 0), col(bx(0.03, 0.03, 0.01, 0.15, 0, 0.2), 0x3a3a3a, 0)]), 'pvc', 'mixed');

// ---- sheet materials: kind is one of BOARD; axis 'y' lies flat (decks, ceilings, carpet)
P.board = ([w, h, t, kind, axis]) => {
  const [m, cat, s, edge] = BOARD[kind] || BOARD.ply;
  const flat = axis === 'y';
  const g = flat ? bx(w, t, h) : bx(w, h, t);
  uvs(g, s, flat ? (kind === 'fboard' ? 2 : 0) : 1);
  paintBy(g, (nx, ny, nz) => ((flat ? Math.abs(ny) : Math.abs(nz)) > 0.5 ? 0xffffff : edge));
  return R(g, m, cat, { shadow: t > 0.004 });
};
// horizontal lap siding (weatherboards): each board's thick lower edge overlaps the one below
P.cladH = ([w, h]) => {
  const n = Math.max(1, Math.round(h / 0.15)), e = h / n, pts = [[0, -h / 2], [-0.024, -h / 2]];
  for (let k = 0; k < n; k++) { const yt = -h / 2 + e * (k + 1); pts.push([-0.009, yt]); if (k < n - 1) pts.push([-0.024, yt]); }
  pts.push([0, h / 2]);
  const g = extrudeSide(shape(pts), w, 0, 1, 1);
  return R(col(uvs(g, 1.4, 0), 0xffffff, 0.04), 'pwood', 'timber');
};
// vertical board-on-batten (Scandinavian 'lockpanel'); each cell carries the batten on its left joint
P.cladV = ([w, h]) => {
  const p = [], pitch = 0.15, n = Math.max(1, Math.round(w / pitch)), pw = w / n;
  for (let k = 0; k < n; k++) p.push(bx(pw - 0.01, h, 0.022, -w / 2 + pw * (k + 0.5), 0, 0.011));
  for (let k = 0; k < n; k++) p.push(bx(0.045, h, 0.022, -w / 2 + pw * k, 0, 0.033));
  return R(col(uvs(merge(p), 1.2, 1), 0xffffff, 0.04), 'pwood', 'timber');
};
P.skirt = ([L]) => R(col(extrudeSide(shape([[0, 0], [-0.018, 0], [-0.018, 0.1], [-0.013, 0.114], [-0.005, 0.12], [0, 0.12]]), L, 0, 1, 1), 0xffffff, 0.01), 'pvc', 'timber');

// ---- masonry. A brick cell is 3 bricks by 6 courses (0.675 x 0.45 m) in stretcher bond; every
// other course is half a brick along, so cells tooth into each other the way brickwork does and a
// broken wall shows ragged, stepped edges. ph: where the cell's left edge falls in the bond (0 to
// 0.225); clip: cut the bricks square at the left (1) / right (2) edge (a wall end or a reveal);
// tri: a gable filler, stepped up to the verge (+1 rising to +x, -1 to -x)
P.brick = ([w, h, ph, clip, scheme, tri], kit) => {
  const sc = BRICK[scheme] ? scheme : 'red', S = BRICK[sc], bd = 0.1025;
  clip |= 0; tri |= 0;
  if (!kit.hq) {
    if (tri) return P.gtri([w, h, tri, bd, 'brick', sc], kit);
    const g = bx(w, h, bd);
    setUV(g, (x, y, z, nx) => (Math.abs(nx) > 0.5 ? [(z + bd / 2) / 0.675, (y + h / 2) / 0.45] : [(x + w / 2 + ph) / 0.675, (y + h / 2 + z) / 0.45]));
    return R(col(g, 0xffffff, 0.03), 'brickLo_' + sc, 'inert');
  }
  const p = [], rng = new RNG('br' + sc + w + h + ph + clip + tri), cour = 0.075, mod = 0.225, n = Math.max(1, Math.round(h / cour));
  const cL = !!(clip & 1) || tri !== 0, cR = !!(clip & 2) || tri !== 0;
  for (let r = 0; r < n; r++) {
    const ym = -h / 2 + cour * (r + 0.5), f = (ym + h / 2) / h;
    const lo = tri > 0 ? -w / 2 + w * f : -w / 2, hi = tri < 0 ? w / 2 - w * f : w / 2;
    if (hi - lo < 0.03) continue;
    const st = ((((r % 2 ? 0.1125 : 0) - ph) % mod) + mod) % mod, yc = ym + 0.005;
    let x0 = 1e9, x1 = -1e9;
    for (let s = -w / 2 + st - 2 * mod; s < w / 2 + mod; s += mod) {
      let a = s, b = s + 0.215;
      const m = (a + b) / 2;
      if ((!cL && m < -w / 2) || (!cR && m >= w / 2)) continue;
      if (cL) a = Math.max(a, lo);
      if (cR) b = Math.min(b, hi);
      if (b - a < 0.03) continue;
      const c = S.c[Math.floor(rng.next() * S.c.length)], k = 0.86 + rng.next() * 0.24;
      p.push(col(bx(b - a, 0.065, bd, (a + b) / 2, yc, (rng.next() - 0.5) * 0.003), C(c[0] * k, c[1] * k, c[2] * k), 0.05));
      x0 = Math.min(x0, a); x1 = Math.max(x1, b);
    }
    if (x1 > x0) p.push(col(bx(x1 - x0 + (cL && cR ? 0 : 0.01), cour, bd - 0.016, (x0 + x1) / 2, ym, 0), C(S.m[0], S.m[1], S.m[2]), 0.06));
  }
  if (!p.length) p.push(bx(0.01, 0.01, 0.01));
  return R(uvs(merge(p), 3.5, 0), 'grain', 'inert');
};
// concrete blockwork (440 x 215 blocks), th thick, cut square at the cell edges; ph as for bricks
// (0 to 0.45); gable fillers are textured
P.block = ([w, h, ph, th, tri], kit) => {
  th = th || 0.1; tri |= 0;
  if (tri) return P.gtri([w, h, tri, th, 'block'], kit);
  if (!kit.hq) {
    const g = bx(w, h, th);
    setUV(g, (x, y, z, nx) => (Math.abs(nx) > 0.5 ? [(z + th / 2) / 0.9, (y + h / 2) / 0.45] : [(x + w / 2 + ph) / 0.9, (y + h / 2 + z) / 0.45]));
    return R(col(g, 0xffffff, 0.03), 'blockLo', 'inert');
  }
  const p = [], rng = new RNG('bl' + w + h + ph + th), n = Math.max(1, Math.round(h / 0.225));
  for (let r = 0; r < n; r++) {
    const off = (((ph + (r % 2 ? 0.225 : 0)) % 0.45) + 0.45) % 0.45, yc = -h / 2 + 0.225 * r + 0.005 + 0.1075;
    for (let s = -w / 2 - off; s < w / 2; s += 0.45) {
      const a = Math.max(s, -w / 2), b = Math.min(s + 0.44, w / 2);
      if (b - a < 0.02) continue;
      const k = 0.88 + rng.next() * 0.2;
      p.push(col(bx(b - a, 0.215, th, (a + b) / 2, yc, (rng.next() - 0.5) * 0.002), C(0.64 * k, 0.64 * k, 0.62 * k), 0.06));
    }
  }
  p.push(col(bx(w, h, th - 0.014), C(0.56, 0.55, 0.52), 0.05));
  return R(uvs(merge(p), 2.6, 0), 'grain', 'inert');
};
// a right triangle (a gable filler, side +1 rising to +x) of any wall layer: brickwork, blockwork,
// render, insulation, cladding boards, gypsum
P.gtri = ([w, h, side, th, kind, scheme]) => {
  const pts = side > 0 ? [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2]] : [[-w / 2, -h / 2], [w / 2, -h / 2], [-w / 2, h / 2]];
  let g = extrudeFront(shape(pts), th, 0, 1, 1);
  const T = {
    brick: ['brickLo_' + (BRICK[scheme] ? scheme : 'red'), 'inert'], block: ['blockLo', 'inert'], render: ['render', 'inert'],
    wool: ['wool', 'insul'], clad: ['pwood', 'timber'], gypsum: ['gypsum', 'gypsum'],
  }[kind] || ['brickLo_red', 'inert'];
  if (kind === 'brick' || kind === 'block' || !T) {
    const pw = kind === 'block' ? 0.9 : 0.675;
    setUV(g, (x, y) => [(x + w / 2) / pw, (y + h / 2) / 0.45]);
  } else uvs(g, kind === 'render' ? 1.6 : kind === 'wool' ? 2.2 : 1.2, 1);
  g = col(g, 0xffffff, kind === 'wool' ? 0.1 : 0.03);
  if (kind === 'clad') {
    // the cover battens over the board joints, cut to the slope
    const p = [g];
    for (let x = -w / 2 + 0.15; x < w / 2 - 0.02; x += 0.15) {
      const f = (x + w / 2) / w, hh = h * (side > 0 ? f : 1 - f);
      if (hh < 0.05) continue;
      p.push(col(uvs(bx(0.045, hh, 0.022, x, -h / 2 + hh / 2, th / 2 + 0.011), 1.2, 1), 0xffffff, 0.04));
    }
    g = merge(p);
  }
  return R(g, T[0], T[1]);
};
// a chimney course: masonry all round, the flue liners showing on the top one
P.chim = ([w, h, d, top, mat]) => {
  const brick = mat !== 'render', g = bx(w, h, d);
  if (brick) setUV(g, (x, y, z, nx, ny, nz) => (Math.abs(nx) > 0.5 ? [(z + d / 2) / 0.675, (y + h / 2) / 0.45] : Math.abs(nz) > 0.5 ? [(x + w / 2) / 0.675, (y + h / 2) / 0.45] : [(x + w / 2) / 0.675, (z + d / 2) / 0.45]));
  else uvs(g, 1.6, 1);
  const p = [col(g, 0xffffff, 0.03)];
  if (top) for (const sx of [-1, 1]) {
    p.push(col(bx(0.22, 0.06, 0.22, sx * w / 4, h / 2 + 0.02, 0), 0xa8573a, 0.04), col(bx(0.17, 0.005, 0.17, sx * w / 4, h / 2 + 0.051, 0), 0x141210, 0));
  }
  return R(merge(p), brick ? 'brickLo_' + (BRICK[mat] ? mat : 'red') : 'render', 'inert');
};
// a fireplace: tiled hearth, cast iron insert with its grate, a painted timber surround and mantel
P.fire = () => {
  const p = [col(bx(1.3, 0.04, 0.45, 0, 0.02, 0.225), 0x3d2b24, 0.08), col(bx(0.76, 0.76, 0.04, 0, 0.42, 0.02), 0x1d1c1b, 0.06)];
  p.push(col(rb(0.46, 0.52, 0.02, 0.05, 0, 0.36, 0.045), 0x0c0b0a, 0));
  for (let i = 0; i < 5; i++) p.push(col(bx(0.38, 0.012, 0.012, 0, 0.16 + i * 0.03, 0.06), 0x262422, 0));
  for (const sx of [-1, 1]) p.push(col(rb(0.17, 1.1, 0.09, 0.01, sx * 0.555, 0.55, 0.045), 0xf2efe8, 0.02));
  p.push(col(rb(1.44, 0.05, 0.2, 0.01, 0, 1.135, 0.085), 0xf2efe8, 0.02), col(bx(1.1, 0.17, 0.05, 0, 1.025, 0.04), 0xf2efe8, 0.02));
  return R(merge(p), 'pvc', 'mixed');
};
// a pendant light off the ceiling: rose, flex, lampholder and bulb
P.pend = () => R(merge([
  col(new THREE.CylinderGeometry(0.045, 0.05, 0.03, 12).translate(0, -0.015, 0), 0xf4f4f0, 0),
  col(new THREE.CylinderGeometry(0.003, 0.003, 0.32, 5).translate(0, -0.19, 0), 0xf4f4f0, 0),
  col(new THREE.CylinderGeometry(0.018, 0.018, 0.05, 8).translate(0, -0.37, 0), 0xf4f4f0, 0),
  col(new THREE.SphereGeometry(0.03, 10, 8).translate(0, -0.42, 0), 0xfff7d6, 0),
]), 'pvc', 'mixed', { shadow: false });
// the cold water storage tank in the loft
P.ctank = () => R(merge([col(rb(1.1, 0.56, 0.8, 0.05, 0, 0.28, 0), 0x1f1f1f, 0.04), col(rb(1.14, 0.04, 0.84, 0.015, 0, 0.58, 0), 0x2a2a2a, 0.04), col(new THREE.CylinderGeometry(0.011, 0.011, 0.6, 6).rotateZ(Math.PI / 2).translate(0.6, 0.45, 0.2), 0xc87a48, 0)]), 'pvc', 'mixed');
// a Swedish tiled stove (kakelugn): white glazed tiles on a plinth, cornice and crown, brass doors
P.stove = () => {
  const p = [col(rb(0.84, 0.12, 0.64, 0.01, 0, 0.06, 0), 0xe8e4da, 0.02), col(rb(0.8, 1.7, 0.6, 0.03, 0, 0.97, 0), 0xf6f4ee, 0.02)];
  for (let i = 1; i < 8; i++) p.push(col(bx(0.81, 0.006, 0.61, 0, 0.12 + i * 0.212, 0), 0xd7d2c6, 0));
  for (const x of [-0.2, 0.2]) p.push(col(bx(0.006, 1.7, 0.61, x, 0.97, 0), 0xd7d2c6, 0));
  p.push(col(rb(0.9, 0.1, 0.7, 0.02, 0, 1.87, 0), 0xf0ede4, 0.02), col(rb(0.7, 0.24, 0.5, 0.06, 0, 2.04, 0), 0xf6f4ee, 0.02));
  for (const y of [0.45, 0.85]) p.push(col(rb(0.3, 0.22, 0.02, 0.01, 0, y, 0.305), 0xb08a3c, 0), col(bx(0.06, 0.02, 0.02, 0.1, y, 0.32), 0x8a6a2c, 0));
  return R(merge(p), 'ceramic', 'inert');
};
// foil-faced PIR board in the cavity; the foam shows on its cut edges
P.pir = ([w, h, t]) => { const g = bx(w, h, t); uvs(g, 1.3, 1); paintBy(g, (nx, ny, nz) => (Math.abs(nz) > 0.5 ? 0xffffff : 0xe8d27a)); return R(g, 'foil', 'insul'); };
// stainless wall tie bridging the cavity, with its drip twist
P.tie = ([L]) => R(merge([col(bx(L, 0.003, 0.02), 0xb8bcc0, 0), col(bx(0.006, 0.02, 0.02, 0, -0.008, 0), 0xb8bcc0, 0)]).rotateY(Math.PI / 2), 'metal', 'metal');
// galvanised steel cavity lintel over an opening (profile across the wall, along x)
P.lintel = ([L, t]) => {
  t = t || 0.31;
  const pts = [[t / 2, 0], [-t / 2, 0], [-t / 2, 0.012], [-0.06, 0.012], [0.05, 0.16], [0.12, 0.16], [0.12, 0.148], [0.06, 0.148], [-0.045, 0.003], [t / 2 - 0.005, 0.003]];
  const g = extrudeSide(shape(pts.map(([z, y]) => [-z, y - 0.08])), L, 0, 1, 1);
  return R(col(uvs(g, 1.5, 0), 0xb9bec2, 0.05), 'steel', 'metal');
};
// precast concrete sill: sloped top, throated underneath
P.sill = ([L, d]) => {
  d = d || 0.2;
  const g = extrudeSide(shape([[0, 0], [-d + 0.03, 0], [-d + 0.03, 0.012], [-d + 0.018, 0.012], [-d + 0.018, 0], [-d, 0], [-d, 0.05], [-0.02, 0.075], [0, 0.075]].map(([u, v]) => [u + d / 2, v - 0.04])), L, 0, 1, 1);
  return R(col(uvs(g, 1.2, 0), 0xd9d6cf, 0.04), 'conc', 'inert');
};

// ---- windows: the frame and its sashes are one part; each pane of glass is its own part, so the
// glass can break before the frame comes out
export function lightsOf(w, h, style) {
  const f = 0.06, mul = 0.07, sash = 0.05;
  const n = style === 'c3' ? 3 : style === 'c1' || style === 'top' ? 1 : 2;
  const iw = w - 2 * f, ih = h - 2 * f, lw = (iw - mul * (n - 1)) / n, out = [];
  for (let i = 0; i < n; i++) {
    const cx = -w / 2 + f + lw / 2 + i * (lw + mul);
    const pw = lw - 2 * sash, phh = ih - 2 * sash;
    if (style === 'sw') { const q = (phh - 0.03) / 2; out.push({ x: cx, y: -(q + 0.03) / 2, w: pw, h: q, lw, lh: ih }, { x: cx, y: (q + 0.03) / 2, w: pw, h: q, lw, lh: ih }); }
    else out.push({ x: cx, y: 0, w: pw, h: phh, lw, lh: ih });
  }
  return out;
}
P.win = ([w, h, style]) => {
  const f = 0.06, d = 0.07, sash = 0.05, mul = 0.07, p = [];
  p.push(rb(w, f, d, 0.006, 0, h / 2 - f / 2, 0), rb(w, f, d, 0.006, 0, -h / 2 + f / 2, 0));
  p.push(rb(f, h - 2 * f, d, 0.006, -w / 2 + f / 2, 0, 0), rb(f, h - 2 * f, d, 0.006, w / 2 - f / 2, 0, 0));
  const L = lightsOf(w, h, style), seen = new Set();
  for (const l of L) {
    if (seen.has(l.x)) continue;
    seen.add(l.x);
    // the sash round each light, a little proud of the frame, and its handle
    p.push(rb(l.lw, sash, 0.06, 0.008, l.x, l.lh / 2 - sash / 2, 0.012), rb(l.lw, sash, 0.06, 0.008, l.x, -l.lh / 2 + sash / 2, 0.012));
    p.push(rb(sash, l.lh - 2 * sash, 0.06, 0.008, l.x - l.lw / 2 + sash / 2, 0, 0.012), rb(sash, l.lh - 2 * sash, 0.06, 0.008, l.x + l.lw / 2 - sash / 2, 0, 0.012));
    if (style === 'sw') p.push(rb(l.lw - 2 * sash, 0.03, 0.045, 0.005, l.x, 0, 0.012));
    if (L.length > 1 || style === 'top') p.push(col(rb(0.022, 0.11, 0.03, 0.006, l.x + l.lw / 2 - 0.025, -0.02, 0.055), 0xe6e6e6, 0));
  }
  for (let i = 1; i < L.length; i++) {
    if (style === 'sw' && i % 2) continue;
    const a = L[i - 1], b = L[i];
    if (a.x === b.x) continue;
    p.push(rb(mul, h - 2 * f, d, 0.006, (a.x + a.lw / 2 + b.x - b.lw / 2) / 2, 0, 0));
  }
  // grey spacer bars round each pane, seen through the glass
  for (const l of L) {
    p.push(col(bx(l.w, 0.012, 0.02, l.x, l.y + l.h / 2 - 0.006, 0.012), 0x8a8e92, 0), col(bx(l.w, 0.012, 0.02, l.x, l.y - l.h / 2 + 0.006, 0.012), 0x8a8e92, 0));
  }
  const g = merge(p.map((q) => (q.attributes.color ? q : col(q, 0xffffff, 0.015))));
  return R(g, 'pvc', 'mixed');
};
P.glass = ([w, h]) => R(merge([col(bx(w, h, 0.004, 0, 0, 0.004), 0xffffff, 0), col(bx(w, h, 0.004, 0, 0, 0.022), 0xffffff, 0)]), 'glass', 'glass', { shadow: false });
P.wboard = ([L, d]) => R(col(rb(L, 0.022, d, 0.004), 0xf6f6f2, 0.01), 'pvc', 'timber');
// door leaves: front (composite, raised panels, glazed top), int (white moulded 4 panel), glaz (half-glazed)
P.dleaf = ([w, h, style]) => {
  const p = [bx(w, h, 0.044)];
  const pw = w * 0.32, gap = w * 0.12;
  const rows = style === 'glaz' ? [[0.3, 0.42]] : style === 'front' ? [[0.24, 0.32], [0.62, 0.3]] : [[0.25, 0.38], [0.7, 0.4]];
  for (const [fy, fh] of rows) for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.push(rb(pw, h * fh, 0.012, 0.004, sx * (gap / 2 + pw / 2), -h / 2 + h * fy, sz * 0.025));
  const g = merge(p.map((q) => col(q, 0xffffff, 0.02)));
  if (style !== 'int') {
    // the glazed panel
    const gl = style === 'glaz' ? [0, h * 0.18, w * 0.7, h * 0.45] : [0, h * 0.36, w * 0.5, h * 0.14];
    return R(merge([g, col(bx(gl[2], gl[3], 0.05, gl[0], gl[1], 0), 0x2b3a44, 0)]), 'pvc', 'mixed');
  }
  return R(g, 'pvc', 'timber');
};
// door hardware: handles both sides, the lock, a letter plate on a front door, three hinges
P.dhw = ([w, h, style]) => {
  const ch = style === 'front' ? 0xc9a24a : 0xd3d5d7, p = [];
  for (const z of [-1, 1]) p.push(col(rb(0.13, 0.02, 0.02, 0.006, w / 2 - 0.12, -0.05, z * 0.05), ch, 0), col(rb(0.04, 0.2, 0.008, 0.003, w / 2 - 0.07, -0.05, z * 0.026), ch, 0));
  if (style === 'front') p.push(col(rb(0.26, 0.06, 0.008, 0.004, 0, -h * 0.08, 0.026), ch, 0));
  for (const y of [-0.4, 0, 0.4]) p.push(col(bx(0.01, 0.1, 0.03, -w / 2, y * h, 0), 0x9a9a9a, 0));
  return R(merge(p), 'metal', 'metal');
};
P.dframe = ([w, h]) => R(merge([rb(0.06, h, 0.1, 0.006, -w / 2 - 0.03, 0, 0), rb(0.06, h, 0.1, 0.006, w / 2 + 0.03, 0, 0), rb(w + 0.12, 0.06, 0.1, 0.006, 0, h / 2 + 0.03, 0), col(bx(w + 0.12, 0.02, 0.14, 0, -h / 2 - 0.01, 0), 0x8a8a86, 0)].map((q) => (q.attributes.color ? q : col(q, 0xffffff, 0.015)))), 'pvc', 'mixed');

// ---- roofs. Roof cell frame: x along the eaves, y out of the roof, z down the slope.
// Fink truss in the y-z plane (x is its 35 mm thickness), feet at z = +-span/2, y = 0
function trussPts(span, rise) {
  const A = [-span / 2, 0], B = [span / 2, 0], T = [0, rise], P1 = [-span / 6, 0], P2 = [span / 6, 0], M1 = [-span / 4, rise / 2], M2 = [span / 4, rise / 2];
  return { A, B, T, P1, P2, M1, M2 };
}
P.truss = ([span, rise]) => {
  const { A, B, T, P1, P2, M1, M2 } = trussPts(span, rise), d = 0.097, t = 0.035, k = d / 2;
  const p = [bar([A[0], k], [B[0], k], t, d), bar([A[0], k * 0.4], [T[0], T[1] + k * 0.2], t, d), bar([B[0], k * 0.4], [T[0], T[1] + k * 0.2], t, d)];
  p.push(bar([P1[0], k], M1, t, 0.072), bar([P1[0], k], [T[0], T[1] - 0.03], t, 0.072), bar([P2[0], k], [T[0], T[1] - 0.03], t, 0.072), bar([P2[0], k], M2, t, 0.072));
  return R(col(uvs(merge(p), 1.1, 2), 0xffffff, 0.05), 'wood', 'timber');
};
// the galvanised nail plates at its joints, both faces
P.tplates = ([span, rise]) => {
  const q = trussPts(span, rise), p = [];
  for (const j of [q.A, q.B, q.T, q.P1, q.P2, q.M1, q.M2]) for (const sx of [-1, 1]) p.push(bx(0.002, 0.11, 0.13, sx * 0.0185, Math.max(0.055, j[1]), j[0]));
  return R(col(uvs(merge(p), 3, 2), 0xc4c8cc, 0.04), 'steel', 'metal');
};
// roof covering over a cell: concrete roman tiles, natural slate, or (low detail) a textured slab.
// y = 0 is the top of the battens.
P.tiles = ([w, l, kind, colour], kit) => {
  const base = new THREE.Color(colour || 0x6b6b6b);
  if (!kit.hq) {
    const g = bx(w, 0.035, l, 0, 0.0175, 0);
    setUV(g, (x, y, z) => [(x + w / 2) / 1.2, (z + l / 2) / 1.38]);
    return R(col(g, base, 0.04), 'tileLo', 'inert');
  }
  const p = [];
  if (kind === 'slate') {
    const rng = new RNG('sl' + w + l), G = 0.2, n = Math.max(1, Math.round(l / G)), gg = l / n;
    for (let r = 0; r < n; r++) {
      const z1 = -l / 2 + gg * (r + 1), z0 = z1 - 0.5, off = r % 2 ? 0.125 : 0;
      for (let s = -w / 2 - off; s < w / 2; s += 0.25) {
        const a = Math.max(s + 0.003, -w / 2), b = Math.min(s + 0.247, w / 2);
        if (b - a < 0.03) continue;
        const k = 0.8 + rng.next() * 0.35, g = bx(b - a, 0.006, z1 - Math.max(z0, -l / 2 - 0.3), (a + b) / 2, 0.006, (z1 + Math.max(z0, -l / 2 - 0.3)) / 2);
        g.rotateX(-0.035); p.push(col(g, C(base.r * k, base.g * k, base.b * k * 1.05), 0.05));
      }
    }
    return R(uvs(merge(p), 2.5, 2), 'grain', 'inert');
  }
  const G = 0.345, n = Math.max(1, Math.round(l / G)), gg = l / n;
  const prof = (x) => 0.022 * Math.pow(0.5 + 0.5 * Math.cos(((x + w / 2) / 0.3) * TAU), 1.6);
  for (let r = 0; r < n; r++) {
    const z0 = -l / 2 + gg * r - 0.07, z1 = -l / 2 + gg * (r + 1);
    p.push(tileRow(w, z0, z1, prof, 0.3, 0.014, 0.012, true, base));
  }
  return R(uvs(merge(p), 2.2, 2), 'grain', 'inert');
};
P.ridge = ([L, colour]) => {
  const pts = [];
  for (let i = 0; i <= 10; i++) { const a = (i / 10) * Math.PI; pts.push([0.12 * Math.cos(a), 0.11 * Math.sin(a)]); }
  for (let i = 10; i >= 0; i--) { const a = (i / 10) * Math.PI; pts.push([0.105 * Math.cos(a), 0.095 * Math.sin(a)]); }
  return R(col(uvs(extrudeSide(shape(pts), L, 0, 1, 1), 2, 0), colour || 0x6b6b6b, 0.06), 'grain', 'inert');
};
P.fascia = ([L, hh]) => R(col(rb(L, hh || 0.2, 0.022, 0.004), 0xffffff, 0.01), 'pvc', 'mixed');
P.soffit = ([L, d]) => R(col(bx(L, 0.01, d), 0xf2f2ee, 0.01), 'pvc', 'mixed');
// half-round PVC gutter along x with its bead, open to the sky
P.gutter = ([L, colour]) => {
  const pts = [];
  for (let i = 0; i <= 10; i++) { const a = Math.PI + (i / 10) * Math.PI; pts.push([0.058 * Math.cos(a), 0.058 * Math.sin(a)]); }
  pts.push([-0.066, 0.004], [-0.066, 0.012]);
  for (let i = 10; i >= 0; i--) { const a = Math.PI + (i / 10) * Math.PI; pts.push([0.055 * Math.cos(a) - 0.002, 0.055 * Math.sin(a) + 0.002]); }
  return R(col(extrudeSide(shape(pts), L, 0, 1, 1), colour || 0x2a2a2a, 0.02), 'pvc', 'mixed');
};
P.dpipe = ([L, colour]) => {
  const p = [new THREE.CylinderGeometry(0.034, 0.034, L, 10)];
  for (const y of [-L * 0.35, L * 0.35]) p.push(new THREE.CylinderGeometry(0.039, 0.039, 0.035, 10).translate(0, y, 0), bx(0.03, 0.035, 0.06, 0, y, -0.06));
  p.push(new THREE.CylinderGeometry(0.034, 0.034, 0.16, 10).rotateX(0.7).translate(0, -L / 2 - 0.04, 0.04));
  return R(col(merge(p), colour || 0x2a2a2a, 0.02), 'pvc', 'mixed');
};
P.barge = ([L]) => R(col(uvs(rb(0.025, 0.2, L, 0.004), 1, 2), 0xffffff, 0.02), 'pwood', 'timber');
P.pot = () => R(col(lathe([[0, 0], [0.13, 0], [0.14, 0.04], [0.105, 0.5], [0.12, 0.56], [0.12, 0.6], [0.09, 0.6], [0.08, 0.5], [0.1, 0.05], [0, 0.05]], 14), 0xa8573a, 0.06), 'grain', 'inert');
P.flaunch = ([w, d]) => R(col(uvs(extrudeUp([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]], 0.06, 0.03), 2), 0x9c9890, 0.05), 'render', 'inert');
P.flash = ([w, d]) => R(col(merge([bx(w + 0.04, 0.15, 0.004, 0, 0.05, d / 2 + 0.002), bx(w + 0.04, 0.15, 0.004, 0, 0.05, -d / 2 - 0.002), bx(0.004, 0.15, d, w / 2 + 0.002, 0.05, 0), bx(0.004, 0.15, d, -w / 2 - 0.002, 0.05, 0)]), 0x7d8388, 0.04), 'metal', 'metal');

// ---- reinforced concrete
P.col = ([h, s]) => {
  s = s || 0.4;
  const c = 0.02, a = s / 2;
  const g = extrudeUp([[-a + c, -a], [a - c, -a], [a, -a + c], [a, a - c], [a - c, a], [-a + c, a], [-a, a - c], [-a, -a + c]], h, 0, -h / 2, 1, 1);
  return R(col(uvs(g, 0.9, 1), 0xbab8b2, 0.04), 'conc', 'inert');
};
P.beam = ([L, b, d]) => {
  const c = 0.02, u = b / 2, v = d / 2;
  const g = extrudeSide(shape([[-u + c, -v], [u - c, -v], [u, -v + c], [u, v], [-u, v], [-u, -v + c]]), L, 0, 1, 1);
  return R(col(uvs(g, 0.9, 0), 0xbab8b2, 0.04), 'conc', 'inert');
};
P.slab = ([w, d, t]) => { const g = bx(w, t, d); uvs(g, 0.8, 0); paintBy(g, (nx, ny) => (ny > 0.5 ? 0xa9a59c : 0xc2c0ba)); return R(g, 'conc', 'inert'); };
P.cbox = ([w, h, d, c]) => R(col(uvs(bx(w, h, d), 0.9, 1), c || 0xbab8b2, 0.04), 'conc', 'inert');
// rebar left sticking out of a broken edge: along x, poking out towards +z
P.rebar = ([L, t]) => {
  const rng = new RNG('rb' + L + t), n = Math.max(2, Math.round(L / 0.2)), p = [];
  for (const y of [-t * 0.3, t * 0.3]) for (let i = 0; i < n; i++) {
    const x = -L / 2 + (L * (i + 0.5)) / n, len = 0.15 + rng.next() * 0.3, bend = (rng.next() - 0.5) * 0.25;
    p.push(tube([[x, y, -0.03], [x + bend * 0.2, y + bend * 0.1, len * 0.5], [x + bend, y - Math.abs(bend) * 0.6 - 0.04, len]], 0.008, 4, 4));
  }
  return R(col(merge(p), 0x6b4a32, 0.15), 'steel', 'metal');
};
// what is left of the reinforcement when the concrete round it has been crushed off
P.tangle = ([L]) => {
  const rng = new RNG('tg' + L), p = [];
  for (let i = 0; i < 7; i++) {
    const pts = [];
    for (let k = 0; k < 5; k++) pts.push([(k / 4 - 0.5) * L + (rng.next() - 0.5) * 0.2, (rng.next() - 0.5) * 0.3, (rng.next() - 0.5) * 0.3]);
    p.push(tube(pts, 0.009, 10, 4));
  }
  return R(col(merge(p), 0x6b4a32, 0.15), 'steel', 'metal');
};
// precast cladding panel with an exposed aggregate face
P.span = ([w, h, t]) => { const g = rb(w, h, t, 0.015); uvs(g, 1.6, 1); paintBy(g, (nx, ny, nz) => (nz > 0.5 ? 0xd6cfc2 : 0xbfbab0)); return R(g, 'render', 'inert'); };
// aluminium curtain walling: a mullion on the cell's left edge, transoms top and bottom, pressure caps
P.cw = ([w, h]) => R(col(merge([bx(0.05, h, 0.15, -w / 2, 0, 0), bx(w, 0.05, 0.12, 0, h / 2 - 0.025, 0), bx(w, 0.05, 0.12, 0, -h / 2 + 0.025, 0), bx(0.064, h, 0.022, -w / 2, 0, 0.085), bx(w, 0.064, 0.022, 0, h / 2 - 0.025, 0.07)]), 0x3a3e42, 0.02), 'pvc', 'metal');
// suspended ceiling: mineral tiles on a white T-bar grid, an LED panel in the middle
P.ctile = ([w, d]) => {
  const p = [col(bx(w, 0.015, d), 0xf3f3ef, 0.03)];
  for (let x = -w / 2; x <= w / 2 + 1e-6; x += 0.6) p.push(col(bx(0.024, 0.006, d, x, -0.009, 0), 0xe8e8e8, 0));
  for (let z = -d / 2; z <= d / 2 + 1e-6; z += 0.6) p.push(col(bx(w, 0.006, 0.024, 0, -0.009, z), 0xe8e8e8, 0));
  p.push(col(bx(0.58, 0.008, 0.58, 0, -0.012, 0), 0xffffff, 0));
  return R(uvs(merge(p), 3, 2), 'gypsum', 'gypsum');
};
P.tray = ([L]) => {
  const p = [col(bx(L, 0.002, 0.3, 0, -0.03, 0), 0xc5c9cc, 0.04), col(bx(L, 0.06, 0.002, 0, 0, -0.15), 0xc5c9cc, 0.04), col(bx(L, 0.06, 0.002, 0, 0, 0.15), 0xc5c9cc, 0.04)];
  const cs = [0x1a1a1a, 0x6d6d6d, 0xc0392b, 0x2a5fa8, 0xd98c1f, 0x1a1a1a, 0xe0e0e0];
  cs.forEach((c, i) => { const g = new THREE.CylinderGeometry(0.011, 0.011, L, 6); g.rotateZ(Math.PI / 2); g.translate(0, -0.016 + (i % 2) * 0.016, -0.11 + i * 0.035); p.push(col(g, c, 0)); });
  return R(merge(p), 'metal', 'metal');
};
P.duct = ([L, r]) => {
  const g = new THREE.CylinderGeometry(r, r, L, 16);
  g.rotateZ(Math.PI / 2);
  const p = [col(uvs(g, 2, 0), 0xc8ccce, 0.04)];
  for (const x of [-L * 0.3, L * 0.3]) p.push(col(bx(0.01, 0.5, 0.01, x, r + 0.25, 0), 0x9a9a9a, 0));
  return R(merge(p), 'steel', 'metal');
};
P.ac = () => {
  const p = [col(rb(1.0, 0.8, 0.42, 0.02), 0xe2e2de, 0.03), col(bx(1.04, 0.05, 0.46, 0, -0.42, 0), 0x55595c, 0)];
  const ring = new THREE.TorusGeometry(0.26, 0.012, 4, 20);
  for (const r of [0.08, 0.16, 0.26]) p.push(col(new THREE.TorusGeometry(r, 0.006, 4, 18).translate(0.18, 0, 0.215), 0x2a2a2a, 0));
  ring.dispose();
  p.push(col(bx(0.6, 0.008, 0.008, 0.18, 0, 0.215), 0x2a2a2a, 0), col(bx(0.008, 0.6, 0.008, 0.18, 0, 0.215), 0x2a2a2a, 0));
  return R(merge(p), 'steel', 'metal');
};

// ---- structural steel and cladding
// I section standing along y: flanges across x, web in the y-z plane
P.ibeam = ([L, hh, bb, tf, tw]) => {
  const a = bb / 2, b = hh / 2, w = tw / 2;
  const g = extrudeUp([[-a, -b], [a, -b], [a, -b + tf], [w, -b + tf], [w, b - tf], [a, b - tf], [a, b], [-a, b], [-a, b - tf], [-w, b - tf], [-w, -b + tf], [-a, -b + tf]], L, 0, -L / 2, 1, 1);
  return R(col(uvs(g, 1, 1), 0xffffff, 0.04), 'steel', 'metal');
};
// cold-rolled Z purlin along x
P.zp = ([L]) => {
  const pts = band([[0.065, -0.08], [0.065, -0.1], [0, -0.1], [0, 0.1], [-0.065, 0.1], [-0.065, 0.08]], 0.0025);
  return R(col(uvs(extrudeSide(shape(pts), L, 0, 1, 1), 1.5, 0), 0xc3c7ca, 0.04), 'steel', 'metal');
};
// trapezoidal profiled sheet, 1 m cover, standing along y; ribs out towards +z
function sheetProfile(w) {
  const pts = [], n = Math.round(w / 0.2);
  for (let k = 0; k < n; k++) { const x0 = -w / 2 + k * 0.2; pts.push([x0, 0], [x0 + 0.055, 0], [x0 + 0.072, 0.034], [x0 + 0.108, 0.034], [x0 + 0.125, 0]); }
  pts.push([w / 2 + 0.03, 0]);
  return band(pts, 0.0018);
}
P.sheet = ([w, L]) => R(col(uvs(extrudeUp(sheetProfile(w), L, 0, -L / 2, 1, 1), 1, 1), 0xffffff, 0.03), 'steel', 'metal');
P.rlight = ([w, L]) => R(col(extrudeUp(sheetProfile(w), L, 0, -L / 2, 1, 1), 0xffffff, 0.01), 'lite', 'mixed', { shadow: false });
// corrugated fibre cement (an old garage roof)
P.fcs = ([w, L]) => {
  const pts = [];
  for (let i = 0; i <= 48; i++) { const x = -w / 2 + (w * i) / 48; pts.push([x, 0.025 * Math.sin((x / 0.146) * TAU)]); }
  return R(col(uvs(extrudeUp(band(pts, 0.006), L, 0, -L / 2, 1, 1), 1.5, 1), 0xa9aaa4, 0.06), 'render', 'inert');
};
// roller shutter: curved slats, bottom rail, barrel box and guides; dh is the box drop
P.shutter = ([w, h]) => {
  const pts = [], n = Math.round(h / 0.075);
  for (let i = 0; i < n; i++) { const y = -h / 2 + (h * i) / n; pts.push([-0.004, y], [-0.014, y + h / n / 2]); }
  pts.push([-0.004, h / 2], [0, h / 2], [0, -h / 2]);
  const p = [col(extrudeSide(shape(pts.map(([u, v]) => [u, v])), w, 0, 1, 1), 0xffffff, 0.03)];
  p.push(col(bx(w, 0.06, 0.05, 0, -h / 2 + 0.03, 0.01), 0x55595c, 0), col(rb(w + 0.2, 0.45, 0.45, 0.02, 0, h / 2 + 0.22, -0.18), 0xd0d2d2, 0.03));
  for (const sx of [-1, 1]) p.push(col(bx(0.08, h, 0.07, sx * (w / 2 + 0.04), 0, 0), 0xb8bcbe, 0.03));
  return R(merge(p), 'steel', 'metal');
};
P.updoor = ([w, h]) => {
  const p = [col(bx(w, h, 0.03), 0xffffff, 0.02)];
  for (let i = 1; i < 10; i++) p.push(col(bx(0.012, h - 0.08, 0.008, -w / 2 + (w * i) / 10, 0, 0.018), 0xffffff, 0.02));
  p.push(col(rb(0.14, 0.05, 0.04, 0.01, 0, -h * 0.3, 0.035), 0x9a9a9a, 0));
  return R(merge(p), 'steel', 'metal');
};

// ---- fittings
P.rad = ([w, h]) => {
  const p = [col(bx(w, h, 0.012, 0, 0, -0.025), 0xf6f6f4, 0.01), col(bx(w, h, 0.012, 0, 0, 0.025), 0xf6f6f4, 0.01)];
  for (let x = -w / 2 + 0.02; x < w / 2; x += 0.034) p.push(col(bx(0.02, h - 0.05, 0.006, x, 0, 0.033), 0xf2f2f0, 0.01));
  p.push(col(bx(w, 0.012, 0.07, 0, h / 2 - 0.006, 0), 0xe4e4e2, 0.01));
  for (const sx of [-1, 1]) {
    p.push(col(bx(0.03, h, 0.07, sx * (w / 2 + 0.01), 0, 0), 0xf0f0ee, 0.01));
    p.push(col(new THREE.CylinderGeometry(0.014, 0.014, 0.12, 8).translate(sx * (w / 2 + 0.05), -h / 2 - 0.02, 0), 0xd8d8d8, 0));
    p.push(col(new THREE.CylinderGeometry(0.0075, 0.0075, 0.2, 6).translate(sx * (w / 2 + 0.05), -h / 2 - 0.17, 0), 0xc87a48, 0));
  }
  return R(merge(p), 'metal', 'metal');
};
// kitchen base unit with its door, bar handle, plinth and worktop; style picks the door colour
P.kunit = ([w, style, sink]) => {
  const door = [0xf2efe6, 0x6f7f86, 0x3e5e4a, 0xd9d2c0][style | 0], p = [];
  p.push(col(bx(w, 0.72, 0.56, 0, 0.47, -0.02), 0xf4f4f0, 0.01), col(rb(w - 0.006, 0.71, 0.019, 0.003, 0, 0.47, 0.268), door, 0.02));
  p.push(col(rb(0.012, 0.012, 0.16, 0.004, 0, 0.75, 0.29).rotateY(Math.PI / 2).translate(0, 0, 0), 0xb9bcbf, 0));
  p.push(col(bx(w, 0.1, 0.02, 0, 0.05, 0.22), 0x3a3a3a, 0));
  p.push(col(rb(w, 0.038, 0.62, 0.004, 0, 0.849, 0.01), sink ? 0x8e8a84 : 0xb08a5a, 0.06));
  if (sink) {
    p.push(col(bx(w * 0.6, 0.012, 0.42, 0, 0.872, 0.0), 0xc5c9cc, 0), col(bx(w * 0.5, 0.004, 0.34, 0, 0.879, 0.0), 0x6a6e70, 0));
    p.push(col(tube([[0, 0.87, -0.24], [0, 1.15, -0.23], [0, 1.18, -0.12], [0, 1.06, -0.05]], 0.012, 10, 6), 0xd3d5d7, 0));
  }
  return R(merge(p), 'pvc', 'mixed');
};
P.bath = () => {
  const p = [col(rb(1.7, 0.5, 0.05, 0.01, 0, 0.25, 0.325), 0xf7f7f5, 0.01)];
  p.push(col(rb(1.7, 0.05, 0.12, 0.02, 0, 0.53, 0.29), 0xffffff, 0.01), col(rb(1.7, 0.05, 0.12, 0.02, 0, 0.53, -0.29), 0xffffff, 0.01));
  p.push(col(rb(0.12, 0.05, 0.7, 0.02, 0.79, 0.53, 0), 0xffffff, 0.01), col(rb(0.12, 0.05, 0.7, 0.02, -0.79, 0.53, 0), 0xffffff, 0.01));
  const basin = new THREE.CylinderGeometry(0.72, 0.6, 0.44, 4, 1, true);
  basin.rotateY(Math.PI / 4); basin.scale(1.02, 1, 0.42); basin.scale(-1, 1, 1); basin.translate(0, 0.32, 0);
  basin.computeVertexNormals();
  p.push(col(basin, 0xf2f2f0, 0.01), col(bx(1.2, 0.02, 0.36, 0, 0.11, 0), 0xf0f0ee, 0.01));
  p.push(col(tube([[-0.76, 0.55, 0], [-0.76, 0.7, 0], [-0.66, 0.72, 0]], 0.012, 8, 6), 0xd3d5d7, 0));
  return R(merge(p), 'ceramic', 'mixed');
};
P.wc = () => {
  const pan = lathe([[0.12, 0], [0.13, 0.02], [0.11, 0.2], [0.17, 0.38], [0.19, 0.4], [0.16, 0.41], [0.12, 0.3], [0.03, 0.22], [0, 0.22]], 16);
  pan.scale(1, 1, 1.35); pan.translate(0, 0, 0.08);
  const p = [col(pan, 0xffffff, 0.01), col(rb(0.42, 0.36, 0.17, 0.03, 0, 0.6, -0.18), 0xffffff, 0.01), col(rb(0.36, 0.025, 0.44, 0.012, 0, 0.42, 0.08), 0xf4f4f2, 0.01)];
  p.push(col(rb(0.05, 0.02, 0.03, 0.008, 0.12, 0.8, -0.12), 0xd3d5d7, 0));
  return R(merge(p), 'ceramic', 'mixed');
};
P.basin = () => R(merge([col(lathe([[0.07, 0], [0.09, 0.02], [0.06, 0.4], [0.08, 0.66], [0, 0.66]], 12), 0xffffff, 0.01), col(lathe([[0.04, 0.66], [0.2, 0.72], [0.26, 0.84], [0.27, 0.86], [0.24, 0.86], [0.18, 0.76], [0, 0.72]], 16).scale(1.1, 1, 0.8), 0xffffff, 0.01), col(tube([[0, 0.86, -0.17], [0, 0.98, -0.16], [0, 0.98, -0.08]], 0.01, 8, 5), 0xd3d5d7, 0)]), 'ceramic', 'mixed');
P.boiler = () => {
  const p = [col(rb(0.45, 0.62, 0.32, 0.02, 0, 0, 0.16), 0xf2f2ef, 0.01), col(bx(0.4, 0.006, 0.01, 0, -0.2, 0.322), 0xb0b0ae, 0), col(bx(0.1, 0.04, 0.01, 0.1, -0.25, 0.322), 0x2a2a2a, 0)];
  p.push(col(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 10).rotateX(Math.PI / 2).translate(0, 0.36, -0.1), 0xe8e8e6, 0.01));
  for (let k = 0; k < 4; k++) p.push(col(new THREE.CylinderGeometry(0.0075, 0.0075, 0.5, 6).translate(-0.12 + k * 0.08, -0.55, 0.12), 0xc87a48, 0));
  return R(merge(p), 'metal', 'metal');
};
P.hwcyl = () => R(merge([col(lathe([[0, 0], [0.225, 0], [0.225, 0.8], [0.19, 0.92], [0.1, 0.98], [0, 0.99]], 16), 0x5f8a54, 0.08), col(new THREE.CylinderGeometry(0.011, 0.011, 0.35, 6).translate(0.08, 1.1, 0), 0xc87a48, 0), col(new THREE.CylinderGeometry(0.011, 0.011, 0.3, 6).rotateZ(Math.PI / 2).translate(0.32, 0.25, 0), 0xc87a48, 0)]), 'metal', 'metal');
P.oiltank = () => R(merge([col(rb(1.6, 1.25, 0.82, 0.12), 0x2f5a33, 0.04), col(new THREE.CylinderGeometry(0.16, 0.16, 0.06, 12).translate(-0.4, 0.65, 0), 0x2a4a2c, 0), col(rb(0.1, 0.16, 0.04, 0.01, 0.6, 0.66, 0.2), 0x2a2a2a, 0)]), 'pvc', 'mixed');
// a straight timber staircase climbing along +z: n treads, risers, two stringers, handrail on spindles
P.stairs = ([H, run, w, n]) => {
  n = n || Math.round(H / 0.2);
  const rise = H / n, go = run / n, p = [];
  for (let i = 0; i < n; i++) {
    const y = rise * (i + 1), z = -run / 2 + go * (i + 0.5);
    p.push(col(rb(w, 0.022, go + 0.03, 0.004, 0, y - 0.011, z + 0.005), 0xc9a676, 0.05));
    p.push(col(bx(w - 0.02, rise, 0.012, 0, y - rise / 2, z - go / 2 + 0.006), 0xf2f0ea, 0.02));
    p.push(col(bx(0.02, 0.8, 0.02, w / 2 - 0.02, y + 0.4, z), 0xf2f0ea, 0.02));
  }
  const L = Math.hypot(H, run), a = Math.atan2(H, run);
  for (const sx of [-1, 1]) { const g = bx(0.032, 0.26, L); g.rotateX(-a); g.translate(sx * (w / 2 + 0.016), H / 2 - 0.02, 0); p.push(col(g, 0xf2f0ea, 0.02)); }
  const rail = rb(0.06, 0.05, L + 0.1, 0.015); rail.rotateX(-a); rail.translate(w / 2 - 0.02, H / 2 + 0.82, 0);
  p.push(col(rail, 0xc9a676, 0.04), col(bx(0.09, 1.0, 0.09, w / 2 - 0.02, 0.5, -run / 2), 0xc9a676, 0.04));
  return R(uvs(merge(p), 1.2, 2), 'wood', 'timber');
};

// ------------------------------------------------------------------------- the kit
export class Kit {
  constructor(hq) {
    this.hq = !!hq;
    this.mats = makeMats(this.hq);
    this.parts = new Map();
  }

  get(key) {
    let p = this.parts.get(key);
    if (!p) {
      const [name, ...args] = key.split('|');
      const f = P[name];
      if (!f) throw new Error('No demolition part ' + name);
      const r = f(args.map((a) => (a === '' ? undefined : isNaN(+a) ? a : +a)), this);
      let g = r.geo.index ? r.geo.toNonIndexed() : r.geo;
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      if (!g.attributes.color) col(g, 0xffffff, 0);
      g.computeBoundingBox();
      g.computeBoundingSphere();
      p = { key, geo: g, mat: this.mats[r.m] || this.mats.plain, cat: r.cat || 'mixed', shadow: r.shadow !== false, bb: g.boundingBox, id: this.parts.size };
      this.parts.set(key, p);
    }
    return p;
  }

  dispose() {
    for (const p of this.parts.values()) p.geo.dispose();
    for (const k in this.mats) { const m = this.mats[k]; if (m.map) m.map.dispose(); m.dispose(); }
    this.parts.clear();
  }
}

export { xf };
