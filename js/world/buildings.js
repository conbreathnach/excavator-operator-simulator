// Buildings and street furniture for the Irish, Swedish and mining sites and the city's extra life:
// drystone walls, a thatched cottage, farmhouses, hay and cattle sheds, a silage pit under tyres,
// falu-red houses and a church, road signs, light towers, giant tyres, termite mounds, cows and
// sheep, moving traffic and parked machines. Builders add painted geometry to a Batch (merged per
// material by scenery.js) and record simple colliders, like the rest of the scenery.
import * as THREE from 'three';
import { RoundedBoxGeometry } from '../lib/RoundedBoxGeometry.js';
import { cylBetween, merge, paint } from '../gfx/geom.js';
import { Pixmap, NoiseField } from '../gfx/pixmap.js';
import { dataTex } from '../gfx/textures.js';
import { RNG } from '../core/rng.js';
import { buildVehicleModel } from '../machine/vehicleModel.js';
import { vehicleById } from '../machine/vehicleSpecs.js';
import { LIVERIES } from '../machine/specs.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;
export const M4 = (x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = 1) =>
  new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), V(s, s, s));
export const mul = (a, b) => new THREE.Matrix4().multiplyMatrices(a, b);

// --------------------------------------------------------------------------- textures
function drystoneTexture(size = 256, seed = 5) {
  const rng = new RNG(seed);
  const p = new Pixmap(size, size);
  p.fill(0.11, 0.11, 0.1, 1); // the dark gaps between the stones
  const s = size / 256;
  let y = 0;
  while (y < size - 6 * s) {
    const hRow = Math.min(size - y, rng.range(15, 28) * s);
    let x = rng.range(-24, 0) * s;
    while (x < size) {
      const w = rng.range(20, 50) * s;
      const gr = rng.range(0.5, 0.72);
      const col = [gr * rng.range(0.96, 1.04), gr * rng.range(0.96, 1.03), gr * rng.range(0.93, 1.01)];
      p.stone(rng, x + w / 2, y + hRow / 2 + rng.range(-2, 2) * s, w / 2 - 1.2 * s, hRow / 2 - 1.2 * s, rng.range(-0.18, 0.18), col, { shadow: 0.55, flat: 0.55, speck: 0.25, height: 0.8 });
      x += w + rng.range(0.5, 3.5) * s;
    }
    y += hRow + rng.range(0.5, 2.5) * s;
  }
  // lichens (yellow, grey-white) and moss
  for (let i = 0; i < 80 * s * s; i++) p.blob(rng.range(0, size), rng.range(0, size), rng.range(1.5, 5.5) * s, rng.pick([[0.8, 0.74, 0.42], [0.86, 0.86, 0.8], [0.36, 0.46, 0.2]]), 0.45);
  return dataTex(p, 1);
}

// wet-dash render: near white, the pebbles showing through
function renderTexture(size = 128, seed = 6) {
  const rng = new RNG(seed), F = new NoiseField(size, seed, 6, 4, 0.5);
  const p = new Pixmap(size, size);
  p.shade((u, v, o, x, y) => { const k = 0.9 + F.at(x, y) * 0.07; o[0] = k; o[1] = k; o[2] = k * 0.98; o[3] = 1; });
  for (let i = 0; i < size * size * 0.35; i++) {
    const k = rng.next() < 0.5 ? rng.range(0.72, 0.84) : rng.range(0.95, 1.0);
    p.plot(rng.range(0, size), rng.range(0, size), k, k * 0.99, k * 0.96, 1);
  }
  // rain streaks under the sills
  for (let i = 0; i < 10; i++) { const x = rng.range(0, size); p.line(x, rng.range(0, size), x + rng.range(-1, 1), rng.range(0, size), rng.range(1, 3), 0.78, 0.78, 0.76, 0.25); }
  return dataTex(p, 1);
}

// board-and-batten cladding (lockpanel): wide boards, narrow battens over the joints
function boardTexture(size = 128, seed = 7) {
  const rng = new RNG(seed), F = new NoiseField(size, seed, 3, 3, 0.5);
  const p = new Pixmap(size, size);
  const n = 6, bw = size / n;
  p.shade((u, v, o, x, y) => {
    const f = (x % bw) / bw;
    let k = 0.86 + F.at(x * 0.2, y * 3) * 0.06;
    if (f < 0.24) k = 0.95 - f * 0.1; // batten
    else if (f < 0.3) k = 0.58; // its shadow on the board
    k += Math.sin(x * 1.7 + F.at(x, y) * 4) * 0.012; // grain
    o[0] = k; o[1] = k; o[2] = k; o[3] = 1;
  });
  for (let i = 0; i < 40; i++) { const x = rng.range(0, size); p.line(x, rng.range(0, size), x, rng.range(0, size), 0.6, 0.78, 0.78, 0.78, 0.35); }
  return dataTex(p, 1);
}

// natural slate: rows of slates, staggered joints, a lighter lower edge
function slateTexture(size = 128, seed = 8) {
  const rng = new RNG(seed);
  const p = new Pixmap(size, size);
  p.fill(0.2, 0.21, 0.23, 1);
  const rows = 8, rh = size / rows;
  for (let r = 0; r < rows; r++) {
    let x = (r % 2) * rng.range(8, 14);
    x -= 30;
    while (x < size) {
      const w = rng.range(18, 28), k = rng.range(0.82, 1.12);
      for (let yy = 1; yy < rh - 1; yy++) {
        const lip = yy > rh - 4 ? 1.12 : 1;
        p.line(x + 1, r * rh + yy, x + w - 1, r * rh + yy, 1, 0.34 * k * lip, 0.36 * k * lip, 0.4 * k * lip, 1);
      }
      x += w;
    }
  }
  for (let i = 0; i < 60; i++) p.blob(rng.range(0, size), rng.range(0, size), rng.range(1, 3), [0.55, 0.6, 0.42], 0.35);
  return dataTex(p, 1);
}

// thatch: long reed strands combed downslope, in courses
function thatchTexture(size = 128, seed = 9) {
  const rng = new RNG(seed), F = new NoiseField(size, seed, 4, 3, 0.5);
  const p = new Pixmap(size, size);
  p.shade((u, v, o, x, y) => { const k = 0.62 + F.at(x, y) * 0.12; o[0] = 0.7 * k; o[1] = 0.56 * k; o[2] = 0.33 * k; o[3] = 1; });
  for (let i = 0; i < 1400; i++) {
    const x = rng.range(0, size), y = rng.range(0, size), l = rng.range(6, 16), a = Math.PI / 2 + rng.range(-0.12, 0.12), k = rng.range(0.6, 1.25);
    p.line(x, y, x + Math.cos(a) * l, y + Math.sin(a) * l, 0.8, 0.74 * k, 0.6 * k, 0.36 * k, 0.85);
  }
  for (let c = 0; c < 4; c++) { const y = (c + 0.5) * (size / 4); p.line(0, y, size, y + 2, 1.6, 0.3, 0.24, 0.15, 0.4); }
  return dataTex(p, 1);
}

// the extra materials these buildings use (scenery.js mats gets them)
export function addBuildingMaterials(mats) {
  if (mats.stonewall) return mats;
  const L = (o) => new THREE.MeshLambertMaterial({ vertexColors: true, ...o });
  const wrap = (t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };
  mats.stonewall = L({ map: wrap(drystoneTexture(256, 5)) });
  mats.render = L({ map: wrap(renderTexture(128, 6)) });
  mats.boards = L({ map: wrap(boardTexture(128, 7)) });
  mats.slate = L({ map: wrap(slateTexture(128, 8)) });
  mats.thatch = L({ map: wrap(thatchTexture(128, 9)) });
  mats.roofds = L({ map: mats.roof.map, side: THREE.DoubleSide });
  mats.road = L({ map: mats.asphalt.map, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  mats.marking = L({ polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -8 });
  mats.animal = L({});
  return mats;
}

// a painted sign face (canvas), its own little material
const _signs = new Map();
export function signTexture(kind, text = '') {
  const key = kind + ':' + text;
  if (_signs.has(key)) return _signs.get(key);
  const c = document.createElement('canvas');
  const W = kind === 'board' || kind === 'blue' || kind === 'finger' ? 512 : 256, H = kind === 'board' || kind === 'blue' || kind === 'finger' ? 128 : 256;
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.clearRect(0, 0, W, H);
  if (kind === 'speed') {
    x.fillStyle = '#c8102e'; x.beginPath(); x.arc(128, 128, 124, 0, TAU); x.fill();
    x.fillStyle = '#f6c800'; x.beginPath(); x.arc(128, 128, 96, 0, TAU); x.fill();
    x.fillStyle = '#111'; x.font = 'bold 110px Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text || '50', 128, 136);
  } else if (kind === 'moose' || kind === 'cattle' || kind === 'roo') {
    x.fillStyle = '#c8102e'; x.beginPath(); x.moveTo(128, 8); x.lineTo(250, 236); x.lineTo(6, 236); x.closePath(); x.fill();
    x.fillStyle = kind === 'cattle' ? '#ffffff' : '#f6c800'; x.beginPath(); x.moveTo(128, 46); x.lineTo(218, 214); x.lineTo(38, 214); x.closePath(); x.fill();
    x.fillStyle = '#111';
    x.save(); x.translate(128, 160);
    if (kind === 'moose') {
      x.fillRect(-36, -18, 62, 26); x.fillRect(-32, 6, 7, 30); x.fillRect(-20, 6, 7, 30); x.fillRect(10, 6, 7, 30); x.fillRect(20, 6, 7, 30);
      x.beginPath(); x.moveTo(24, -16); x.lineTo(44, -34); x.lineTo(58, -26); x.lineTo(52, -14); x.lineTo(30, -4); x.fill();
      x.fillRect(38, -48, 4, 16); x.fillRect(30, -50, 18, 5); x.fillRect(46, -46, 14, 4);
    } else if (kind === 'cattle') {
      x.fillRect(-40, -16, 64, 30); x.fillRect(-36, 12, 8, 26); x.fillRect(-22, 12, 8, 26); x.fillRect(8, 12, 8, 26); x.fillRect(18, 12, 8, 26);
      x.fillRect(22, -24, 22, 20); x.fillRect(-48, -12, 8, 4);
    } else {
      x.beginPath(); x.ellipse(-6, -2, 30, 20, -0.5, 0, TAU); x.fill();
      x.beginPath(); x.moveTo(-30, 12); x.quadraticCurveTo(-70, 30, -60, 36); x.lineTo(-26, 20); x.fill();
      x.fillRect(18, -40, 14, 22); x.fillRect(22, -52, 5, 14); x.fillRect(4, 14, 28, 8); x.fillRect(-4, 12, 8, 26);
    }
    x.restore();
  } else if (kind === 'finger') {
    x.fillStyle = '#f2f2ec'; x.beginPath(); x.moveTo(0, 10); x.lineTo(440, 10); x.lineTo(506, 64); x.lineTo(440, 118); x.lineTo(0, 118); x.closePath(); x.fill();
    x.strokeStyle = '#111'; x.lineWidth = 6; x.stroke();
    x.fillStyle = '#111'; x.textBaseline = 'middle';
    const [a, b] = text.split('|');
    x.font = 'italic 34px Georgia, serif'; x.fillText(a || '', 22, 44);
    x.font = 'bold 34px Arial, sans-serif'; x.fillText(b || '', 22, 88);
  } else {
    const blue = kind === 'blue';
    x.fillStyle = blue ? '#0a5aa8' : '#f2c200'; x.fillRect(0, 0, W, H);
    x.strokeStyle = blue ? '#ffffff' : '#111111'; x.lineWidth = 8; x.strokeRect(8, 8, W - 16, H - 16);
    x.fillStyle = blue ? '#ffffff' : '#111111'; x.textAlign = 'center'; x.textBaseline = 'middle';
    const lines = text.split('|');
    const fs = lines.length > 1 ? 34 : 52;
    x.font = `bold ${fs}px Arial, sans-serif`;
    lines.forEach((l, i) => x.fillText(l, W / 2, H / 2 + (i - (lines.length - 1) / 2) * (fs + 6)));
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  _signs.set(key, tex);
  return tex;
}

// a sign on a post (or two): face w x h at height y, facing +z
export function signPost(B, T, group, kind, text, o = {}) {
  const w = o.w ?? 0.9, h = o.h ?? 0.9, y = o.y ?? 1.9, posts = o.posts ?? 1;
  const xs = posts === 2 ? [-w * 0.32, w * 0.32] : [0];
  for (const px of xs) B.add('metal', new THREE.CylinderGeometry(0.04, 0.04, y + h / 2, 8), o.post ?? 0x8d9194, mul(T, M4(px, (y + h / 2) / 2, -0.04)), { uv: false });
  const tex = signTexture(kind, text);
  const g = new THREE.PlaneGeometry(w, h);
  const front = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex, transparent: kind !== 'board' && kind !== 'blue', alphaTest: 0.5, side: THREE.FrontSide }));
  front.matrixAutoUpdate = false;
  front.matrix.copy(mul(T, M4(0, y, 0.005)));
  front.castShadow = true;
  group.add(front);
  // the grey back of the plate
  const back = new THREE.PlaneGeometry(w * 0.98, h * 0.98);
  back.rotateY(Math.PI);
  if (kind === 'speed') { const c = new THREE.CircleGeometry(w / 2, 24); c.rotateY(Math.PI); B.add('metal', c, 0x9a9da0, mul(T, M4(0, y, -0.004)), { uv: false }); }
  else if (kind === 'moose' || kind === 'cattle' || kind === 'roo') {
    const s = new THREE.Shape(); s.moveTo(0, h / 2); s.lineTo(w / 2, -h * 0.42); s.lineTo(-w / 2, -h * 0.42); s.closePath();
    const c = new THREE.ShapeGeometry(s); c.rotateY(Math.PI); B.add('metal', c, 0x9a9da0, mul(T, M4(0, y, -0.004)), { uv: false });
  } else B.add('metal', back, 0x9a9da0, mul(T, M4(0, y, -0.004)), { uv: false });
}

// --------------------------------------------------------------------------- roofs
// a pitched roof over a w (x) by d (z) footprint, ridge along x, `rise` above the eaves
export function pitchedRoof(B, key, T, w, d, rise, overhang, color, uvScale, thick = 0.12) {
  const hw = d / 2 + overhang;
  const top = rise + (overhang * rise) / (d / 2);
  const pr = new THREE.Shape();
  pr.moveTo(-hw, 0); pr.lineTo(0, top); pr.lineTo(hw, 0); pr.lineTo(hw, -thick); pr.lineTo(0, top - thick * 1.4); pr.lineTo(-hw, -thick);
  const roof = new THREE.ExtrudeGeometry(pr, { depth: w + overhang * 2, bevelEnabled: false });
  roof.translate(0, -(overhang * rise) / (d / 2), -(w + overhang * 2) / 2);
  roof.rotateY(Math.PI / 2);
  B.add(key, roof, color, T, { uvScale, dirt: 0 });
}

export function gables(B, key, T, w, d, rise, color, uvScale) {
  const gab = new THREE.Shape();
  gab.moveTo(-d / 2, 0); gab.lineTo(0, rise); gab.lineTo(d / 2, 0);
  for (const sx of [-1, 1]) {
    const g = new THREE.ShapeGeometry(gab);
    g.rotateY(sx * Math.PI / 2);
    B.add(key, g, color, mul(T, M4(sx * w / 2, 0, 0)), { uvScale });
  }
}

// a thick thatched roof, rounded at the eaves and over the ridge
function thatchRoof(B, T, w, d, rise, overhang, th) {
  const hw = d / 2 + overhang, drop = (overhang * rise) / (d / 2);
  const s = new THREE.Shape();
  s.moveTo(-hw, -drop - 0.05);
  s.quadraticCurveTo(-hw - 0.12, -drop + th * 0.5, -hw + 0.1, -drop + th);
  s.lineTo(-0.35, rise + th * 0.85);
  s.quadraticCurveTo(0, rise + th * 1.15, 0.35, rise + th * 0.85);
  s.lineTo(hw - 0.1, -drop + th);
  s.quadraticCurveTo(hw + 0.12, -drop + th * 0.5, hw, -drop - 0.05);
  s.lineTo(0, rise - th * 0.2);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: true, bevelThickness: 0.14, bevelSize: 0.12, bevelSegments: 2, curveSegments: 6 });
  g.translate(0, 0, -w / 2);
  g.rotateY(Math.PI / 2);
  B.add('thatch', g, 0xffffff, T, { uvScale: 0.9, dirt: 0.15, dirtY: 0.2 });
  // the ridge: a twisted straw roll held down by hazel scollops
  const ridge = new THREE.CylinderGeometry(0.2, 0.2, w + 0.2, 10);
  ridge.rotateZ(Math.PI / 2);
  B.add('thatch', ridge, 0xc8b68a, mul(T, M4(0, rise + th * 0.95, 0)), { uvScale: 1.4, dirt: 0 });
  for (let x = -w / 2 + 0.3; x < w / 2; x += 0.45) for (const sz of [-1, 1]) {
    B.add('wood', cylBetween(V(x, rise + th * 0.95, sz * 0.18), V(x + 0.22, rise + th * 0.7, sz * 0.42), 0.012, 4), 0x8a7458, T, { uv: false });
  }
}

// a window: glass, frame and glazing bars (cols x rows panes), a sill; facing +z at (x, y)
function window4(B, T, x, y, z, w, h, frame, cols = 2, rows = 2, sill = true) {
  B.add('glass', new THREE.BoxGeometry(w, h, 0.03), 0x222c33, mul(T, M4(x, y, z)), { uv: false, dirt: 0 });
  const f = 0.06;
  for (const [fw, fh, fx, fy] of [[w + f * 2, f, 0, h / 2 + f / 2], [w + f * 2, f, 0, -h / 2 - f / 2], [f, h, w / 2 + f / 2, 0], [f, h, -w / 2 - f / 2, 0]])
    B.add('plastic', new THREE.BoxGeometry(fw, fh, 0.07), frame, mul(T, M4(x + fx, y + fy, z + 0.02)), { uv: false });
  for (let c = 1; c < cols; c++) B.add('plastic', new THREE.BoxGeometry(0.035, h, 0.05), frame, mul(T, M4(x - w / 2 + (c * w) / cols, y, z + 0.025)), { uv: false });
  for (let r = 1; r < rows; r++) B.add('plastic', new THREE.BoxGeometry(w, 0.035, 0.05), frame, mul(T, M4(x, y - h / 2 + (r * h) / rows, z + 0.025)), { uv: false });
  if (sill) B.add('render', new THREE.BoxGeometry(w + 0.2, 0.07, 0.16), 0xd8d8d2, mul(T, M4(x, y - h / 2 - f - 0.035, z + 0.07)), { uv: false });
}

// --------------------------------------------------------------------------- Ireland
// a drystone wall piece L long (along local x), h high, tapering, with a cope of stones on edge
export function stoneWall(B, T, L, h, rng, cope = true) {
  const g = new THREE.BoxGeometry(L, h, 0.7, Math.max(1, Math.round(L / 0.7)), 2, 1);
  const pos = g.attributes.position;
  const ph = rng.range(0, 10);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i) + h / 2, z = pos.getZ(i);
    const k = 1.15 - 0.45 * (y / h); // a batter on both faces
    const bump = 0.035 * Math.sin(x * 4.1 + ph + y * 3) + 0.025 * Math.sin(x * 9.7 + ph * 2);
    pos.setZ(i, z * k + Math.sign(z) * bump);
    pos.setY(i, y - h / 2 + (y > h * 0.9 ? 0.05 * Math.sin(x * 3.3 + ph) : 0));
  }
  g.computeVertexNormals();
  B.add('stonewall', g, 0xffffff, mul(T, M4(0, h / 2, 0)), { uvScale: 0.9, dirt: 0.25, dirtY: 0.3 });
  if (cope) {
    for (let x = -L / 2 + 0.14; x < L / 2 - 0.1; x += rng.range(0.22, 0.34)) {
      const sw = rng.range(0.42, 0.56), sh = rng.range(0.22, 0.34), st = rng.range(0.1, 0.16);
      const gr = rng.range(0.58, 0.74);
      const c = new THREE.Color(gr, gr, gr * 0.97).getHex();
      B.add('rock', cope === 2 ? new RoundedBoxGeometry(st, sh, sw, 1, 0.03) : new THREE.BoxGeometry(st, sh, sw), c, mul(T, M4(x, h + sh / 2 - 0.04, rng.range(-0.04, 0.04), rng.range(-0.15, 0.15), 0, rng.range(-0.18, 0.18))), { uvScale: 2.2, dirt: 0 });
    }
  }
  B.solid(T, 0, h / 2, 0, L, h + 0.2, 0.8);
}

// a galvanised five-bar gate (3.6 m) between two whitewashed concrete pillars, `open` 0..1
export function fieldGate(B, T, open = 0) {
  const W = 3.6;
  for (const sx of [-1, 1]) {
    B.add('render', new THREE.BoxGeometry(0.36, 1.45, 0.36), 0xf0efe8, mul(T, M4(sx * (W / 2 + 0.2), 0.72, 0)), { uvScale: 1.2 });
    B.add('render', new THREE.ConeGeometry(0.29, 0.22, 4), 0xf0efe8, mul(T, M4(sx * (W / 2 + 0.2), 1.56, 0, Math.PI / 4)), { uv: false });
    B.solid(T, sx * (W / 2 + 0.2), 0.8, 0, 0.4, 1.6, 0.4);
  }
  const hinge = M4(-W / 2, 0, 0, -open * 1.3);
  const G = mul(T, hinge);
  const gal = 0xa6aaa8;
  for (let i = 0; i < 5; i++) B.add('metal', cylBetween(V(0.02, 0.22 + i * 0.25, 0), V(W - 0.05, 0.22 + i * 0.25, 0), 0.022, 6), gal, G, { uv: false, dirt: 0.2 });
  for (const x of [0.02, W * 0.5, W - 0.05]) B.add('metal', cylBetween(V(x, 0.15, 0), V(x, 1.25, 0), 0.03, 6), gal, G, { uv: false, dirt: 0.2 });
  B.add('metal', cylBetween(V(0.05, 0.22, 0), V(W * 0.5, 1.2, 0), 0.02, 6), gal, G, { uv: false });
  B.add('metal', cylBetween(V(W * 0.5, 0.22, 0), V(W - 0.07, 1.2, 0), 0.02, 6), gal, G, { uv: false });
  if (open < 0.2) B.solid(T, 0, 0.7, 0, W, 1.4, 0.15);
}

// the old thatched cottage: long and low, whitewashed, small deep windows, a half door
export function cottage(B, T, o = {}) {
  const w = o.w ?? 11, d = o.d ?? 5.4, h = 2.6, rise = 2.9, wall = 0xf5f3ec;
  const trim = o.trim ?? 0xb3261e;
  B.add('render', new RoundedBoxGeometry(w, h, d, 2, 0.1), wall, mul(T, M4(0, h / 2, 0)), { uvScale: 0.6, dirt: 0.4, dirtY: 0.35 });
  gables(B, 'render', mul(T, M4(0, h, 0)), w, d, rise, wall, 0.6);
  thatchRoof(B, mul(T, M4(0, h, 0)), w - 0.2, d, rise, 0.5, 0.45);
  // a black-tarred plinth, the chimneys on both gables
  B.add('render', new THREE.BoxGeometry(w + 0.02, 0.32, d + 0.02), 0x2a2a28, mul(T, M4(0, 0.16, 0)), { uvScale: 0.6 });
  for (const sx of [-1, 1]) {
    B.add('render', new THREE.BoxGeometry(0.8, 1.7, 0.95), wall, mul(T, M4(sx * (w / 2 - 0.4), h + rise - 0.2, 0)), { uvScale: 0.6 });
    B.add('render', new THREE.BoxGeometry(0.9, 0.1, 1.05), 0xd8d6cf, mul(T, M4(sx * (w / 2 - 0.4), h + rise + 0.67, 0)), { uv: false });
    B.add('brick', new THREE.CylinderGeometry(0.1, 0.12, 0.34, 8), 0xa9573a, mul(T, M4(sx * (w / 2 - 0.4), h + rise + 0.88, 0)), { uv: false });
  }
  const z = d / 2 + 0.01;
  // the half door: two leaves, the top one open
  B.add('wood', new THREE.BoxGeometry(0.95, 1.0, 0.07), trim, mul(T, M4(0.6, 0.62, z + 0.03)), { uvScale: 2 });
  B.add('glass', new THREE.BoxGeometry(0.95, 0.95, 0.02), 0x0e0e0e, mul(T, M4(0.6, 1.62, z)), { uv: false, dirt: 0 });
  B.add('wood', new THREE.BoxGeometry(0.07, 0.95, 0.95), trim, mul(T, M4(0.6 - 0.48, 1.62, z + 0.5)), { uvScale: 2 });
  B.add('render', new THREE.BoxGeometry(1.3, 0.16, 0.6), 0x8d8c86, mul(T, M4(0.6, 0.08, z + 0.3)), { uvScale: 1 });
  for (const x of [-3.6, -1.4, 2.6, 4.2]) window4(B, T, x, 1.45, z, 0.78, 0.92, trim, 2, 3);
  for (const x of [-2.6, 2.2]) window4(B, mul(T, M4(0, 0, 0, Math.PI)), x, 1.45, z, 0.7, 0.85, trim, 2, 3);
  // a rain barrel at the corner
  B.add('wood', new THREE.CylinderGeometry(0.32, 0.28, 0.9, 12), 0x6b5236, mul(T, M4(w / 2 - 0.4, 0.45, d / 2 + 0.5)), { uvScale: 2 });
  B.solid(T, 0, (h + rise) / 2, 0, w, h + rise, d);
}

// a two-storey farmhouse: rendered, slate roof, chimneys on the gables, a porch
export function farmhouseIE(B, T, o = {}) {
  const w = o.w ?? 10, d = o.d ?? 6.4, h = 5.6, rise = 2.6, wall = o.wall ?? 0xf0e9d6, trim = o.trim ?? 0xf6f6f2;
  B.add('render', new THREE.BoxGeometry(w, h, d), wall, mul(T, M4(0, h / 2, 0)), { uvScale: 0.6, dirt: 0.3, dirtY: 0.4 });
  B.add('render', new THREE.BoxGeometry(w + 0.04, 0.45, d + 0.04), 0x8f8e88, mul(T, M4(0, 0.22, 0)), { uvScale: 0.6 });
  pitchedRoof(B, 'slate', mul(T, M4(0, h, 0)), w, d, rise, 0.3, 0xffffff, 1.0, 0.1);
  gables(B, 'render', mul(T, M4(0, h, 0)), w, d, rise, wall, 0.6);
  for (const sx of [-1, 1]) {
    B.add('render', new THREE.BoxGeometry(0.7, 1.6, 1.0), wall, mul(T, M4(sx * (w / 2 - 0.35), h + rise - 0.1, 0)), { uvScale: 0.6 });
    for (const pz of [-0.25, 0.25]) B.add('brick', new THREE.CylinderGeometry(0.09, 0.11, 0.3, 8), 0xa9573a, mul(T, M4(sx * (w / 2 - 0.35), h + rise + 0.85, pz)), { uv: false });
  }
  // TV aerial on the chimney
  const ax = w / 2 - 0.35;
  B.add('metal', new THREE.CylinderGeometry(0.02, 0.02, 1.6, 5), 0x9a9da0, mul(T, M4(ax, h + rise + 1.4, 0)), { uv: false });
  B.add('metal', new THREE.BoxGeometry(0.03, 0.03, 1.1), 0x9a9da0, mul(T, M4(ax, h + rise + 2.05, 0)), { uv: false });
  for (let i = 0; i < 5; i++) B.add('metal', new THREE.BoxGeometry(0.5 - i * 0.05, 0.02, 0.02), 0x9a9da0, mul(T, M4(ax, h + rise + 2.05, -0.45 + i * 0.22)), { uv: false });
  const z = d / 2 + 0.01;
  for (const x of [-3.1, 0, 3.1]) window4(B, T, x, 4.1, z, 1.0, 1.35, trim, 2, 2);
  for (const x of [-3.1, 3.1]) window4(B, T, x, 1.55, z, 1.0, 1.35, trim, 2, 2);
  for (const x of [-3.1, 3.1]) window4(B, mul(T, M4(0, 0, 0, Math.PI)), x, 4.1, z, 0.9, 1.2, trim, 2, 2);
  // the porch, with the door inside it
  B.add('render', new THREE.BoxGeometry(2.0, 2.5, 1.4), wall, mul(T, M4(0, 1.25, z + 0.7)), { uvScale: 0.6 });
  pitchedRoof(B, 'slate', mul(T, M4(0, 2.5, z + 0.7, Math.PI / 2)), 1.4, 2.0, 0.6, 0.15, 0xffffff, 1.0, 0.08);
  B.add('wood', new RoundedBoxGeometry(0.95, 2.05, 0.06, 2, 0.02), o.door ?? 0x2b4d7a, mul(T, M4(0, 1.08, z + 1.42)), { uv: false });
  B.add('glass', new THREE.BoxGeometry(0.8, 0.3, 0.02), 0x222c33, mul(T, M4(0, 2.25, z + 1.42)), { uv: false, dirt: 0 });
  // gutters and downpipes
  for (const sz of [-1, 1]) {
    const g = new THREE.CylinderGeometry(0.06, 0.06, w + 0.5, 8); g.rotateZ(Math.PI / 2);
    B.add('plastic', g, 0x1d1d1d, mul(T, M4(0, h - 0.05, sz * (d / 2 + 0.38))), { uv: false });
    B.add('plastic', new THREE.CylinderGeometry(0.04, 0.04, h, 6), 0x1d1d1d, mul(T, M4(-w / 2 + 0.25, h / 2, sz * (d / 2 + 0.06))), { uv: false });
  }
  B.solid(T, 0, (h + rise) / 2, 0, w, h + rise, d);
  B.solid(T, 0, 1.25, z + 0.7, 2.0, 2.5, 1.4);
}

// a 1970s bungalow: wide and low, pebble-dashed, picture windows, a dish on the gable
export function bungalow(B, T, o = {}) {
  const w = o.w ?? 14, d = o.d ?? 8, h = 2.8, rise = 2.1, wall = o.wall ?? 0xe8e4da;
  B.add('render', new THREE.BoxGeometry(w, h, d), wall, mul(T, M4(0, h / 2, 0)), { uvScale: 0.9, dirt: 0.3 });
  B.add('render', new THREE.BoxGeometry(w + 0.04, 0.4, d + 0.04), 0x7d7c78, mul(T, M4(0, 0.2, 0)), { uvScale: 0.6 });
  pitchedRoof(B, 'slate', mul(T, M4(0, h, 0)), w, d, rise, 0.45, o.roof ?? 0x8a5a48, 0.9, 0.1);
  gables(B, 'render', mul(T, M4(0, h, 0)), w, d, rise, wall, 0.9);
  B.add('brick', new THREE.BoxGeometry(0.6, 1.4, 0.6), 0xffffff, mul(T, M4(w / 4, h + rise - 0.2, 0)), { uvScale: 0.6 });
  const z = d / 2 + 0.01;
  for (const x of [-4.6, -1.8, 3.6]) window4(B, T, x, 1.5, z, x === -4.6 ? 2.4 : 1.4, 1.3, 0xf6f6f2, x === -4.6 ? 3 : 2, 1);
  B.add('plastic', new RoundedBoxGeometry(1.0, 2.1, 0.07, 2, 0.02), o.door ?? 0x7a1f1f, mul(T, M4(1.0, 1.06, z + 0.03)), { uv: false });
  // porch canopy on two posts
  B.add('slate', new THREE.BoxGeometry(2.2, 0.1, 1.3), o.roof ?? 0x8a5a48, mul(T, M4(1.0, 2.45, z + 0.65, 0, 0.12, 0)), { uv: false });
  for (const sx of [-1, 1]) B.add('plastic', new THREE.CylinderGeometry(0.05, 0.05, 2.4, 8), 0xf2f2ee, mul(T, M4(1.0 + sx * 1.0, 1.2, z + 1.2)), { uv: false });
  // satellite dish on the gable
  const dish = new THREE.SphereGeometry(0.4, 12, 6, 0, TAU, 0, 0.7);
  dish.rotateX(-Math.PI / 2 + 0.5);
  B.add('plastic', dish, 0xe8e8e4, mul(T, M4(w / 2 + 0.25, h + 0.4, 1.2, Math.PI / 2)), { uv: false });
  B.add('metal', new THREE.CylinderGeometry(0.03, 0.03, 0.5, 5), 0x8d9194, mul(T, M4(w / 2 + 0.12, h + 0.25, 1.2, 0, 0, Math.PI / 2)), { uv: false });
  B.solid(T, 0, (h + rise) / 2, 0, w, h + rise, d);
}

// round bales: straw, or wrapped silage (black)
export function bales(B, T, rng, n, wrapped, rows = 2) {
  const r = 0.75, L = 1.2;
  let k = 0;
  for (let j = 0; j < rows && k < n; j++)
    for (let i = 0; i < Math.ceil(n / rows) && k < n; i++, k++) {
      const x = (i - (Math.ceil(n / rows) - 1) / 2) * (r * 2 + 0.06) + (j % 2) * r, y = j * r * 1.75;
      const g = new THREE.CylinderGeometry(r, r, L, 18);
      if (wrapped) B.add('carpaint', g, rng.pick([0x161816, 0x1d211b, 0x262a24]), mul(T, M4(x, y + r, 0, 0, Math.PI / 2, 0)), { uv: false, dirt: 0.12, dirtY: 0.3, noise: 0.05 });
      else B.add('straw', g, 0xffffff, mul(T, M4(x, y + r, 0, 0, Math.PI / 2, 0)), { uvScale: 1.2, dirt: 0.1 });
    }
}

// the hay shed: a barrel roof of red-oxide sheeting on steel columns, open sides, bales inside
export function hayShed(B, T, rng, o = {}) {
  const bays = o.bays ?? 4, bay = 4.6, L = bays * bay, W = 9.2, H = 5.4, rise = 2.3;
  const col = o.color ?? 0x2f5a38, sheet = o.sheet ?? 0x8b3a24;
  const R = (W * W / 4 + rise * rise) / (2 * rise), cy = H + rise - R, phi = Math.asin(W / 2 / R);
  for (let i = 0; i <= bays; i++) {
    const x = -L / 2 + i * bay;
    for (const sz of [-1, 1]) {
      const z = sz * W / 2;
      B.add('metal', new THREE.BoxGeometry(0.06, H, 0.24), col, mul(T, M4(x, H / 2, z)), { uv: false, dirt: 0.3, dirtY: 0.4 });
      for (const fx of [-0.1, 0.1]) B.add('metal', new THREE.BoxGeometry(0.02, H, 0.22), col, mul(T, M4(x + fx, H / 2, z)), { uv: false, dirt: 0.3, dirtY: 0.4 });
      B.add('render', new THREE.BoxGeometry(0.5, 0.25, 0.5), 0x9a9a94, mul(T, M4(x, 0.08, z)), { uv: false });
    }
    // the arched truss: top chord on the curve, bottom chord a flatter curve, zig-zag web
    const n = 10, top = [], bot = [];
    for (let k = 0; k <= n; k++) {
      const a = -phi + (2 * phi * k) / n;
      top.push(V(x, cy + Math.cos(a) * R - 0.04, Math.sin(a) * R));
      bot.push(V(x, cy + Math.cos(a) * (R - 0.55) - 0.04 + 0.4 * (1 - Math.abs(a / phi)), Math.sin(a) * (R - 0.55)));
    }
    for (let k = 0; k < n; k++) {
      B.add('metal', cylBetween(top[k], top[k + 1], 0.045, 5), col, T, { uv: false });
      B.add('metal', cylBetween(bot[k], bot[k + 1], 0.04, 5), col, T, { uv: false });
      B.add('metal', cylBetween(top[k], bot[k + 1], 0.022, 4), col, T, { uv: false });
    }
  }
  // purlins along the bays
  for (let k = 0; k <= 6; k++) {
    const a = -phi + (2 * phi * k) / 6;
    B.add('metal', cylBetween(V(-L / 2, cy + Math.cos(a) * R - 0.1, Math.sin(a) * R), V(L / 2, cy + Math.cos(a) * R - 0.1, Math.sin(a) * R), 0.035, 4), col, T, { uv: false });
  }
  const roof = new THREE.CylinderGeometry(R, R, L + 0.5, 28, 1, true, Math.PI / 2 - phi - 0.04, 2 * phi + 0.08);
  roof.rotateZ(Math.PI / 2);
  roof.translate(0, cy, 0);
  B.add('roofds', roof, sheet, T, { uvScale: 0.5, dirt: 0.35, dirtY: 6 });
  // the back is clad, sheeting down to 1 m above the ground
  B.add('roofds', new THREE.BoxGeometry(L, H - 1.0, 0.03), sheet, mul(T, M4(0, 1.0 + (H - 1.0) / 2, -W / 2 - 0.13)), { uvScale: 0.5 });
  bales(B, mul(T, M4(-L / 4, 0, -1.4)), rng, 10, false, 2);
  bales(B, mul(T, M4(L / 4, 0, -1.4)), rng, 9, rng.next() < 0.5, 2);
  for (let i = 0; i <= bays; i++) for (const sz of [-1, 1]) B.solid(T, -L / 2 + i * bay, H / 2, sz * W / 2, 0.3, H, 0.3);
  B.solid(T, 0, 1.5, -1.4, L * 0.9, 3, 1.4);
  B.solid(T, 0, H + rise / 2, 0, L + 0.5, rise, W);
}

// a slatted cattle shed: block walls, Yorkshire boarding above, a fibre-cement roof, sliding door
export function cattleShed(B, T, o = {}) {
  const L = o.L ?? 18, W = o.W ?? 12, H = 4.6, rise = 2.0;
  B.add('render', new THREE.BoxGeometry(L, 2.0, W), 0xa8a8a0, mul(T, M4(0, 1.0, 0)), { uvScale: 0.5, dirt: 0.5, dirtY: 0.3 });
  B.add('boards', new THREE.BoxGeometry(L - 0.06, H - 2.0, W - 0.06), 0x7a6650, mul(T, M4(0, 2 + (H - 2) / 2, 0)), { uvScale: 0.9 });
  pitchedRoof(B, 'roof', mul(T, M4(0, H, 0)), L, W, rise, 0.3, 0xa3a49f, 0.6, 0.08);
  gables(B, 'boards', mul(T, M4(0, H, 0)), L, W, rise, 0x7a6650, 0.9);
  // the ridge vent
  B.add('metal', new THREE.BoxGeometry(L, 0.2, 0.5), 0x8d8e8a, mul(T, M4(0, H + rise + 0.18, 0)), { uv: false });
  // a green sliding door on the gable and its rail
  B.add('metal', new THREE.BoxGeometry(0.08, 3.6, 4.2), o.door ?? 0x2f5d3a, mul(T, M4(L / 2 + 0.06, 1.8, 1.2)), { uvScale: 0.6 });
  B.add('metal', new THREE.BoxGeometry(0.1, 0.1, 8.8), 0x55595c, mul(T, M4(L / 2 + 0.1, 3.7, 1.2)), { uv: false });
  // feed barrier along the open side
  for (let x = -L / 2 + 0.6; x < L / 2; x += 0.6) B.add('metal', cylBetween(V(x, 0.3, W / 2 + 0.02), V(x, 1.4, W / 2 + 0.02), 0.025, 5), 0xc4c8c6, T, { uv: false });
  B.solid(T, 0, (H + rise) / 2, 0, L, H + rise, W);
}

// a walled silage clamp under black plastic, held down with old tyres
export function silagePit(B, T, rng) {
  const L = 16, W = 9, h = 2.2;
  for (const sz of [-1, 1]) B.add('render', new THREE.BoxGeometry(L, h, 0.3), 0xa3a39c, mul(T, M4(0, h / 2, sz * (W / 2 + 0.15))), { uvScale: 0.5, dirt: 0.4 });
  B.add('render', new THREE.BoxGeometry(0.3, h, W + 0.6), 0xa3a39c, mul(T, M4(-L / 2 - 0.15, h / 2, 0)), { uvScale: 0.5 });
  const top = (x, z) => {
    const across = 1 - Math.pow((2 * z) / W, 2);
    const face = Math.min(1, (L / 2 - x) / 3.2);
    return Math.max(0.1, (h - 0.1 + 0.7 * across) * Math.max(0.15, face));
  };
  const g = new THREE.BoxGeometry(L, 1, W, 24, 1, 10);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    pos.setY(i, y > 0 ? top(x, z) + 0.03 * Math.sin(x * 2.3 + z * 1.7) : 0.02);
  }
  g.computeVertexNormals();
  B.add('carpaint', g, 0x141516, T, { uv: false, dirt: 0.12, dirtY: 0.2, noise: 0.04 });
  for (let i = 0; i < 7; i++) for (let j = 0; j < 4; j++) {
    const x = -L / 2 + 1.2 + i * 2.0 + rng.range(-0.25, 0.25), z = -W / 2 + 1.3 + j * 2.1 + rng.range(-0.25, 0.25);
    if (x > L / 2 - 2.6) continue;
    B.add('rubber', new THREE.TorusGeometry(0.36, 0.13, 6, 12), 0x1b1b1b, mul(T, M4(x, top(x, z) + 0.06, z, 0, Math.PI / 2 + rng.range(-0.15, 0.15), 0)), { uv: false, dirt: 0 });
  }
  B.solid(T, 0, h / 2, 0, L, h + 0.6, W + 0.6);
}

// a wooden telegraph pole with a cross-arm; returns the wire points at its top
export function telegraphPole(B, T) {
  B.add('wood', new THREE.CylinderGeometry(0.11, 0.15, 8.5, 8), 0x5a4a38, mul(T, M4(0, 4.25, 0)), { uvScale: 2, dirt: 0.2 });
  B.add('wood', new THREE.BoxGeometry(1.5, 0.12, 0.12), 0x5a4a38, mul(T, M4(0, 7.9, 0)), { uv: false });
  const tops = [];
  for (const x of [-0.6, 0, 0.6]) {
    B.add('plastic', new THREE.CylinderGeometry(0.035, 0.045, 0.14, 6), 0x2f5a3a, mul(T, M4(x, 8.03, 0)), { uv: false });
    tops.push(V(x, 8.1, 0).applyMatrix4(T));
  }
  B.cyl(T, 0, 0, 0, 0.16, 8.5);
  return tops;
}

// sagging wires between two sets of pole tops
export function wires(B, a, b, sag = 0.5) {
  for (let w = 0; w < Math.min(a.length, b.length); w++) {
    const n = 8;
    let prev = a[w];
    for (let i = 1; i <= n; i++) {
      const u = i / n, p = a[w].clone().lerp(b[w], u);
      p.y -= sag * 4 * u * (1 - u);
      B.add('metal', cylBetween(prev, p, 0.012, 3), 0x1a1a1a, null, { uv: false, dirt: 0 });
      prev = p;
    }
  }
}

// --------------------------------------------------------------------------- animals
function colourBy(g, fn) {
  const pos = g.attributes.position, col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) { const c = fn(pos.getX(i), pos.getY(i), pos.getZ(i)); col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2]; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// a cow facing +x; breed 'friesian' (black and white) or 'hereford' (red with a white face)
export function cowGeometry(breed = 'friesian', grazing = false) {
  const parts = [];
  const patch = (x, y, z) => Math.sin(x * 3.1 + 1.3) * Math.sin(y * 4.4 + z * 2.6) + Math.sin(z * 3.7 - x * 1.9) * 0.7;
  const coat = (x, y, z) => {
    if (breed === 'hereford') return [0.48, 0.21, 0.1];
    return patch(x, y, z) > 0.15 ? [0.07, 0.07, 0.07] : [0.93, 0.92, 0.89];
  };
  const body = new THREE.CapsuleGeometry(0.42, 1.15, 4, 12).toNonIndexed();
  body.rotateZ(Math.PI / 2); body.scale(1, 1.08, 0.82); body.translate(0, 1.0, 0);
  parts.push(colourBy(body, (x, y, z) => (breed === 'hereford' && y < 0.75 ? [0.9, 0.88, 0.84] : coat(x, y, z))));
  const hx = 1.02, hy = grazing ? 0.45 : 1.1, tilt = grazing ? -1.1 : -0.35;
  const neck = cylBetween(V(0.65, 1.12, 0), V(hx, hy + 0.08, 0), 0.24, 8).toNonIndexed();
  parts.push(colourBy(neck, (x, y, z) => coat(x, y, z)));
  const head = new RoundedBoxGeometry(0.52, 0.3, 0.3, 2, 0.08).toNonIndexed();
  head.rotateZ(tilt); head.translate(hx + 0.2, hy, 0);
  parts.push(colourBy(head, (x, y, z) => (breed === 'hereford' ? [0.92, 0.9, 0.86] : x > hx + 0.32 ? [0.12, 0.1, 0.1] : coat(x, y + 1, z))));
  const muzzle = new RoundedBoxGeometry(0.16, 0.2, 0.26, 2, 0.06).toNonIndexed();
  muzzle.rotateZ(tilt); muzzle.translate(hx + 0.2 + Math.cos(tilt) * 0.3, hy + Math.sin(tilt) * 0.3, 0);
  parts.push(colourBy(muzzle, () => [0.72, 0.5, 0.48]));
  for (const sz of [-1, 1]) {
    const ear = new THREE.SphereGeometry(0.09, 6, 4).toNonIndexed();
    ear.scale(0.5, 1, 1.6); ear.translate(hx + 0.08, hy + 0.13, sz * 0.2);
    parts.push(colourBy(ear, () => (breed === 'hereford' ? [0.48, 0.21, 0.1] : [0.08, 0.08, 0.08])));
  }
  for (const [lx, lz] of [[0.52, 0.2], [0.52, -0.2], [-0.55, 0.2], [-0.55, -0.2]]) {
    const leg = new THREE.CylinderGeometry(0.075, 0.09, 0.72, 7).toNonIndexed();
    leg.translate(lx, 0.36, lz);
    parts.push(colourBy(leg, (x, y, z) => (y < 0.08 ? [0.1, 0.09, 0.08] : breed === 'hereford' ? (y < 0.35 ? [0.9, 0.88, 0.84] : [0.48, 0.21, 0.1]) : coat(x * 2, y, z))));
  }
  const udder = new THREE.SphereGeometry(0.16, 8, 6).toNonIndexed();
  udder.scale(1.2, 0.8, 1); udder.translate(-0.3, 0.62, 0);
  parts.push(colourBy(udder, () => [0.86, 0.66, 0.62]));
  const tail = cylBetween(V(-0.98, 1.22, 0), V(-1.06, 0.55, 0.04), 0.025, 4).toNonIndexed();
  parts.push(colourBy(tail, () => (breed === 'hereford' ? [0.48, 0.21, 0.1] : [0.1, 0.1, 0.1])));
  const g = merge(parts);
  g.computeVertexNormals();
  return g;
}

// a sheep facing +x: a fleece of lumpy wool, a black face and legs, a paint mark on the back
export function sheepGeometry(mark = 0x2f5fb3, grazing = false) {
  const parts = [];
  const body = new THREE.IcosahedronGeometry(0.42, 2).toNonIndexed();
  const pos = body.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const k = 1 + 0.08 * Math.sin(x * 23 + y * 17) * Math.sin(z * 19 + x * 7);
    pos.setXYZ(i, x * k * 1.42, y * k * 0.95, z * k * 1.0);
  }
  body.translate(0, 0.72, 0);
  const mc = new THREE.Color(mark);
  parts.push(colourBy(body, (x, y, z) => (y > 1.0 && Math.abs(x + 0.1) < 0.18 && Math.abs(z) < 0.15 ? [mc.r, mc.g, mc.b] : [0.88, 0.86, 0.79])));
  const hx = 0.62, hy = grazing ? 0.42 : 0.9;
  const head = new RoundedBoxGeometry(0.3, 0.2, 0.18, 2, 0.06).toNonIndexed();
  head.rotateZ(grazing ? -1.0 : -0.4); head.translate(hx, hy, 0);
  parts.push(colourBy(head, () => [0.1, 0.09, 0.09]));
  for (const sz of [-1, 1]) {
    const ear = new THREE.SphereGeometry(0.06, 5, 3).toNonIndexed();
    ear.scale(0.6, 0.5, 1.8); ear.translate(hx - 0.06, hy + 0.06, sz * 0.13);
    parts.push(colourBy(ear, () => [0.1, 0.09, 0.09]));
  }
  for (const [lx, lz] of [[0.32, 0.14], [0.32, -0.14], [-0.34, 0.14], [-0.34, -0.14]]) {
    const leg = new THREE.CylinderGeometry(0.035, 0.04, 0.48, 6).toNonIndexed();
    leg.translate(lx, 0.24, lz);
    parts.push(colourBy(leg, () => [0.12, 0.11, 0.1]));
  }
  const g = merge(parts);
  g.computeVertexNormals();
  return g;
}

// --------------------------------------------------------------------------- Sweden
export const FALU = 0x8e2a1e;

// a storey-and-a-half wooden house: board-and-batten in falu red (or ochre, or white), white
// corner boards and windows with glazing bars, a black tile roof, a cross gable over the door
export function swedishHouse(B, T, rng, o = {}) {
  const w = o.w ?? 10, d = o.d ?? 7.4, h = 4.3, rise = 3.3, col = o.color ?? FALU, white = 0xf3f3ee;
  const roofCol = o.roof ?? (rng.next() < 0.6 ? 0x3a3b3e : 0xa84a34);
  B.add('render', new THREE.BoxGeometry(w + 0.1, 0.55, d + 0.1), 0x8d8883, mul(T, M4(0, 0.27, 0)), { uvScale: 0.7 });
  B.add('boards', new THREE.BoxGeometry(w, h - 0.5, d), col, mul(T, M4(0, 0.5 + (h - 0.5) / 2, 0)), { uvScale: 0.85, dirt: 0.15 });
  gables(B, 'boards', mul(T, M4(0, h, 0)), w, d, rise, col, 0.85);
  pitchedRoof(B, 'slate', mul(T, M4(0, h, 0)), w, d, rise, 0.45, roofCol, 1.1, 0.1);
  // corner boards, the frieze under the eaves, barge boards up the gables
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    B.add('plastic', new THREE.BoxGeometry(0.17, h - 0.5, 0.05), white, mul(T, M4(sx * (w / 2 - 0.06), 0.5 + (h - 0.5) / 2, sz * (d / 2 + 0.02))), { uv: false });
    B.add('plastic', new THREE.BoxGeometry(0.05, h - 0.5, 0.17), white, mul(T, M4(sx * (w / 2 + 0.02), 0.5 + (h - 0.5) / 2, sz * (d / 2 - 0.06))), { uv: false });
  }
  for (const sz of [-1, 1]) B.add('plastic', new THREE.BoxGeometry(w + 0.1, 0.2, 0.05), white, mul(T, M4(0, h - 0.12, sz * (d / 2 + 0.03))), { uv: false });
  const slope = Math.atan2(rise, d / 2), bl = Math.hypot(rise, d / 2) + 0.55;
  for (const sx of [-1, 1]) for (const sz of [-1, 1])
    B.add('plastic', new THREE.BoxGeometry(0.05, 0.22, bl), white, mul(T, M4(sx * (w / 2 + 0.47), h + rise / 2 - 0.02, sz * (d / 4 + 0.1), 0, sz * slope, 0)), { uv: false });
  const z = d / 2 + 0.01;
  for (const x of [-3.4, -1.6, 1.8, 3.6]) if (Math.abs(x) > 1 || !o.door) window4(B, T, x, 1.75, z, 0.85, 1.15, white, 2, 2, false);
  for (const x of [-2.6, 0, 2.6]) window4(B, mul(T, M4(0, 0, 0, Math.PI)), x, 1.75, z, 0.85, 1.15, white, 2, 2, false);
  for (const sx of [-1, 1]) for (const dz of [-1.1, 1.1]) window4(B, mul(T, M4(0, 0, 0, sx * Math.PI / 2)), dz, h + 0.9, w / 2 + 0.01, 0.7, 0.95, white, 2, 2, false);
  // the cross gable (frontespis) over the door, with its own window
  const cw = 3.2, cd = 2.6, ch = 1.6;
  B.add('boards', new THREE.BoxGeometry(cw, ch + 0.3, cd), col, mul(T, M4(0, h + ch / 2 - 0.15, d / 2 - cd / 2 + 0.02)), { uvScale: 0.85 });
  gables(B, 'boards', mul(T, M4(0, h + ch, d / 2 - cd / 2 + 0.02, Math.PI / 2)), cd, cw, 1.3, col, 0.85);
  pitchedRoof(B, 'slate', mul(T, M4(0, h + ch, d / 2 - cd / 2 + 0.25, Math.PI / 2)), cd + 0.3, cw, 1.3, 0.3, roofCol, 1.1, 0.09);
  window4(B, T, 0, h + 0.75, d / 2 + 0.03, 0.9, 1.0, white, 2, 2, false);
  // the door with a little gabled porch on white posts, granite steps
  B.add('wood', new RoundedBoxGeometry(1.0, 2.1, 0.07, 2, 0.02), o.door ?? rng.pick([0x2f5d3a, 0x2b4d7a, 0x6a4a2a, 0xf3f3ee]), mul(T, M4(0, 1.6, z + 0.03)), { uv: false });
  for (const sx of [-1, 1]) B.add('plastic', new THREE.CylinderGeometry(0.06, 0.06, 2.4, 8), white, mul(T, M4(sx * 0.85, 1.75, z + 1.2)), { uv: false });
  pitchedRoof(B, 'slate', mul(T, M4(0, 2.95, z + 0.6, Math.PI / 2)), 1.3, 2.0, 0.55, 0.15, roofCol, 1.1, 0.07);
  for (let i = 0; i < 3; i++) B.add('render', new THREE.BoxGeometry(1.6 - i * 0.2, 0.17, 0.42), 0x9a948e, mul(T, M4(0, 0.08 + i * 0.17, z + 1.0 - i * 0.3)), { uvScale: 1 });
  // white chimney with a black cap, black gutters
  B.add('render', new THREE.BoxGeometry(0.6, 1.4, 0.6), white, mul(T, M4(-w / 4, h + rise - 0.1, 0)), { uvScale: 0.6 });
  B.add('metal', new THREE.BoxGeometry(0.75, 0.08, 0.75), 0x222222, mul(T, M4(-w / 4, h + rise + 0.62, 0)), { uv: false });
  for (const sz of [-1, 1]) { const g = new THREE.CylinderGeometry(0.055, 0.055, w + 0.9, 8); g.rotateZ(Math.PI / 2); B.add('plastic', g, 0x1d1d1d, mul(T, M4(0, h - 0.04, sz * (d / 2 + 0.47))), { uv: false }); }
  B.solid(T, 0, (h + rise) / 2, 0, w, h + rise, d);
  B.solid(T, 0, 1.2, z + 0.8, 2.0, 2.4, 1.6);
}

// a big red barn with white trim on a fieldstone foundation, with an earth ramp to the loft doors
export function swedishBarn(B, T, o = {}) {
  const w = o.w ?? 16, d = o.d ?? 9, h = 5.2, rise = 3.6, col = o.color ?? FALU, white = 0xf3f3ee;
  B.add('stonewall', new THREE.BoxGeometry(w + 0.2, 1.4, d + 0.2), 0xd8d0c8, mul(T, M4(0, 0.7, 0)), { uvScale: 0.8 });
  B.add('boards', new THREE.BoxGeometry(w, h - 1.4, d), col, mul(T, M4(0, 1.4 + (h - 1.4) / 2, 0)), { uvScale: 0.85, dirt: 0.2 });
  gables(B, 'boards', mul(T, M4(0, h, 0)), w, d, rise, col, 0.85);
  pitchedRoof(B, 'roof', mul(T, M4(0, h, 0)), w, d, rise, 0.5, 0x3d3f41, 0.6, 0.08);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.add('plastic', new THREE.BoxGeometry(0.2, h - 1.4, 0.06), white, mul(T, M4(sx * (w / 2 - 0.08), 1.4 + (h - 1.4) / 2, sz * (d / 2 + 0.02))), { uv: false });
  // the big double doors, white framed with a cross
  const z = d / 2 + 0.04;
  for (const sx of [-1, 1]) {
    B.add('boards', new THREE.BoxGeometry(1.8, 3.4, 0.08), col, mul(T, M4(sx * 0.92, 1.4 + 1.7, z)), { uvScale: 0.85 });
    for (const [fw, fh, fx, fy] of [[1.8, 0.12, 0, 1.64], [1.8, 0.12, 0, -1.64], [0.12, 3.4, 0.84, 0], [0.12, 3.4, -0.84, 0]])
      B.add('plastic', new THREE.BoxGeometry(fw, fh, 0.1), white, mul(T, M4(sx * 0.92 + fx, 3.1 + fy, z + 0.03)), { uv: false });
    for (const r of [1, -1]) B.add('plastic', new THREE.BoxGeometry(0.1, 3.7, 0.1), white, mul(T, M4(sx * 0.92, 3.1, z + 0.04, 0, 0, r * 0.49)), { uv: false });
  }
  // the earth ramp up to the doors, faced with stone
  const ramp = new THREE.BoxGeometry(4.6, 1.4, 4.5, 1, 1, 4);
  const p = ramp.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setY(i, 0.7 - 1.4 * ((p.getZ(i) + 2.25) / 4.5));
  ramp.computeVertexNormals();
  B.add('stonewall', ramp, 0xc8c0b8, mul(T, M4(0, 0.7, z + 2.25)), { uvScale: 0.8 });
  B.solid(T, 0, (h + rise) / 2, 0, w, h + rise, d);
}

// a little red boathouse (sjöbod) on posts at the water's edge, its doors to the lake (+z)
export function boathouse(B, T, o = {}) {
  const w = 4.2, d = 6, h = 2.6, rise = 1.9, col = o.color ?? FALU, white = 0xf3f3ee;
  for (const sx of [-1, 1]) for (const zz of [-2.6, 0, 2.6]) B.add('wood', new THREE.CylinderGeometry(0.12, 0.12, 3, 6), 0x4a3c2e, mul(T, M4(sx * 1.8, -1.0, zz)), { uv: false });
  B.add('boards', new THREE.BoxGeometry(w, h, d), col, mul(T, M4(0, 0.4 + h / 2, 0)), { uvScale: 0.85 });
  gables(B, 'boards', mul(T, M4(0, 0.4 + h, 0, Math.PI / 2)), d, w, rise, col, 0.85);
  pitchedRoof(B, 'roof', mul(T, M4(0, 0.4 + h, 0, Math.PI / 2)), d, w, rise, 0.35, 0x3d3f41, 0.6, 0.07);
  B.add('boards', new THREE.BoxGeometry(2.2, 2.0, 0.06), 0x6e2018, mul(T, M4(0, 1.4, d / 2 + 0.04)), { uvScale: 0.85 });
  for (const [fw, fh, fx, fy] of [[2.3, 0.1, 0, 1.0], [0.1, 2.0, 1.1, 0], [0.1, 2.0, -1.1, 0], [0.06, 2.0, 0, 0]])
    B.add('plastic', new THREE.BoxGeometry(fw, fh, 0.08), white, mul(T, M4(fx, 1.4 + fy, d / 2 + 0.06)), { uv: false });
  B.solid(T, 0, 0.4 + (h + rise) / 2, 0, w, h + rise, d);
}

// a white country church with a black-spired tower
export function church(B, T) {
  const w = 22, d = 10, h = 7.5, rise = 5.0, white = 0xf4f3ee, black = 0x2b2c2e;
  B.add('render', new THREE.BoxGeometry(w, h, d), white, mul(T, M4(0, h / 2, 0)), { uvScale: 0.4, dirt: 0.2 });
  gables(B, 'render', mul(T, M4(0, h, 0)), w, d, rise, white, 0.4);
  pitchedRoof(B, 'slate', mul(T, M4(0, h, 0)), w, d, rise, 0.4, black, 1.2, 0.12);
  // the apse at the east end
  const apse = new THREE.CylinderGeometry(3.4, 3.4, h - 1.5, 16, 1, false, 0, Math.PI);
  B.add('render', apse, white, mul(T, M4(w / 2, (h - 1.5) / 2, 0, Math.PI / 2)), { uvScale: 0.4 });
  const ad = new THREE.SphereGeometry(3.5, 14, 6, 0, Math.PI, 0, Math.PI / 2);
  B.add('slate', ad, black, mul(T, M4(w / 2, h - 1.5, 0, Math.PI / 2)), { uvScale: 1.2 });
  for (const x of [-7, -2.5, 2, 6.5]) for (const sz of [-1, 1]) {
    B.add('glass', new THREE.BoxGeometry(1.1, 2.8, 0.04), 0x2a3440, mul(T, M4(x, 3.6, sz * (d / 2 + 0.01))), { uv: false, dirt: 0 });
    const arch = new THREE.CylinderGeometry(0.55, 0.55, 0.04, 12, 1, false, 0, Math.PI);
    arch.rotateX(Math.PI / 2); arch.rotateZ(-Math.PI / 2);
    B.add('glass', arch, 0x2a3440, mul(T, M4(x, 5.0, sz * (d / 2 + 0.01), 0, 0, Math.PI / 2)), { uv: false, dirt: 0 });
  }
  // the west tower: white shaft, black belfry louvres, a tall black spire with a gilt cross
  const tw = 5.6, th = 16, tx = -w / 2 - tw / 2 + 0.2;
  B.add('render', new THREE.BoxGeometry(tw, th, tw), white, mul(T, M4(tx, th / 2, 0)), { uvScale: 0.4 });
  for (const r of [0, 1, 2, 3]) B.add('metal', new THREE.BoxGeometry(1.2, 1.8, 0.05), black, mul(T, mul(M4(tx, th - 2, 0, (r * Math.PI) / 2), M4(0, 0, tw / 2 + 0.03))), { uv: false });
  const spire = new THREE.ConeGeometry(tw * 0.72, 13, 8);
  B.add('slate', spire, black, mul(T, M4(tx, th + 6.5, 0, Math.PI / 8)), { uvScale: 1.2 });
  B.add('paint', new THREE.SphereGeometry(0.3, 10, 8), 0xd8a92a, mul(T, M4(tx, th + 13.1, 0)), { uv: false });
  B.add('paint', new THREE.BoxGeometry(0.12, 1.6, 0.12), 0xd8a92a, mul(T, M4(tx, th + 14.1, 0)), { uv: false });
  B.add('paint', new THREE.BoxGeometry(0.9, 0.12, 0.12), 0xd8a92a, mul(T, M4(tx, th + 14.4, 0)), { uv: false });
  B.add('wood', new RoundedBoxGeometry(1.6, 2.8, 0.1, 2, 0.04), 0x5a3a22, mul(T, M4(tx - tw / 2 - 0.03, 1.4, 0, Math.PI / 2)), { uv: false });
  B.solid(T, 0, (h + rise) / 2, 0, w, h + rise, d);
  B.solid(T, tx, th / 2, 0, tw, th, tw);
}

// gärdesgård: the old roundpole fence, diagonal poles laid between paired stakes
export function roundpoleFence(B, T, L, rng) {
  const grey = 0x8f8b82;
  for (let x = -L / 2; x <= L / 2 + 0.01; x += 1.1) {
    for (const sz of [-0.07, 0.07]) B.add('wood', cylBetween(V(x, -0.25, sz), V(x + 0.03, 1.4, sz), 0.035, 5), grey, T, { uv: false, dirt: 0.2 });
    B.add('wood', new THREE.TorusGeometry(0.1, 0.02, 4, 8), 0x6a5a44, mul(T, M4(x + 0.02, 1.15, 0, 0, Math.PI / 2, 0)), { uv: false });
  }
  for (let x = -L / 2; x < L / 2 - 0.5; x += 0.42) {
    const x1 = Math.min(L / 2 + 0.1, x + 2.3);
    B.add('wood', cylBetween(V(x, 0.05, rng.range(-0.03, 0.03)), V(x1, 1.2, rng.range(-0.03, 0.03)), 0.04, 5), grey, T, { uv: false, dirt: 0.2 });
  }
  B.solid(T, 0, 0.6, 0, L, 1.2, 0.3);
}

// a flagpole with the Swedish flag (blue with a yellow Nordic cross) hanging out in the breeze
export function flagpole(B, T) {
  B.add('plastic', new THREE.CylinderGeometry(0.045, 0.07, 10, 8), 0xf3f3ee, mul(T, M4(0, 5, 0)), { uv: false });
  B.add('paint', new THREE.SphereGeometry(0.09, 8, 6), 0xd8a92a, mul(T, M4(0, 10.05, 0)), { uv: false });
  const u = 0.11, y0 = 9.6 - 10 * u;
  const rect = (a, b, c, e, col) => B.add('plastic', new THREE.BoxGeometry((b - a) * u, (e - c) * u, 0.012), col, mul(T, M4(0.06 + ((a + b) / 2) * u, y0 + ((c + e) / 2) * u, 0, 0, 0, 0)), { uv: false, dirt: 0 });
  const blue = 0x1f5aa6, yel = 0xf2c200;
  rect(0, 5, 0, 4, blue); rect(7, 16, 0, 4, blue); rect(0, 5, 6, 10, blue); rect(7, 16, 6, 10, blue);
  rect(5, 7, 0, 10, yel); rect(0, 5, 4, 6, yel); rect(7, 16, 4, 6, yel);
  B.cyl(T, 0, 0, 0, 0.08, 10);
}

// the row of rural mailboxes on a plank by the road
export function mailboxes(B, T, rng, n = 4) {
  const W = n * 0.42 + 0.2;
  for (const sx of [-1, 1]) B.add('wood', new THREE.BoxGeometry(0.09, 1.0, 0.09), 0x6a5a44, mul(T, M4(sx * (W / 2 - 0.1), 0.5, 0)), { uv: false });
  B.add('wood', new THREE.BoxGeometry(W, 0.05, 0.42), 0x6a5a44, mul(T, M4(0, 1.0, 0)), { uv: false });
  for (let i = 0; i < n; i++) {
    const x = -W / 2 + 0.31 + i * 0.42, c = rng.pick([0x2f6b3a, 0x1f4f99, 0xb3261e, 0xe8e8e2, 0x2a2a2a]);
    B.add('metal', new THREE.BoxGeometry(0.3, 0.24, 0.42), c, mul(T, M4(x, 1.15, 0)), { uv: false });
    const top = new THREE.CylinderGeometry(0.15, 0.15, 0.42, 10, 1, false, 0, Math.PI);
    top.rotateX(Math.PI / 2); top.rotateZ(Math.PI / 2);
    B.add('metal', top, c, mul(T, M4(x, 1.27, 0, 0, 0, -Math.PI / 2)), { uv: false });
  }
}

// black-and-white roadside marker post
export function markerPost(B, T) {
  B.add('plastic', new THREE.BoxGeometry(0.1, 1.0, 0.1), 0xf0f0ea, mul(T, M4(0, 0.5, 0)), { uv: false, dirt: 0.3, dirtY: 0.2 });
  B.add('plastic', new THREE.BoxGeometry(0.105, 0.22, 0.105), 0x181818, mul(T, M4(0, 0.86, 0)), { uv: false });
  B.add('lamp', new THREE.BoxGeometry(0.05, 0.08, 0.11), 0xd8d8c8, mul(T, M4(0, 0.86, 0)), { uv: false, dirt: 0 });
}

// a bus shelter: glass sides, a bench, a flat roof
export function busShelter(B, T) {
  B.add('metal', new THREE.BoxGeometry(3.2, 0.1, 1.6), 0x3a3d40, mul(T, M4(0, 2.45, 0)), { uv: false });
  for (const [x, z] of [[-1.55, -0.75], [1.55, -0.75], [-1.55, 0.75], [1.55, 0.75]]) B.add('metal', new THREE.BoxGeometry(0.06, 2.4, 0.06), 0x3a3d40, mul(T, M4(x, 1.2, z)), { uv: false });
  B.add('glass', new THREE.BoxGeometry(3.1, 2.0, 0.02), 0x8aa0a8, mul(T, M4(0, 1.25, -0.76)), { uv: false, dirt: 0 });
  for (const sx of [-1, 1]) B.add('glass', new THREE.BoxGeometry(0.02, 2.0, 1.4), 0x8aa0a8, mul(T, M4(sx * 1.56, 1.25, 0)), { uv: false, dirt: 0 });
  B.add('wood', new THREE.BoxGeometry(2.4, 0.06, 0.4), 0x8a6a48, mul(T, M4(0, 0.48, -0.5)), { uv: false });
  B.solid(T, 0, 1.25, 0, 3.2, 2.5, 1.6);
}

// --------------------------------------------------------------------------- the mine
// a mobile lighting plant: trailer, outriggers, a telescopic mast with four floodlights
export function lightTower(B, T, rng) {
  const y = 'paint';
  B.add(y, new RoundedBoxGeometry(2.6, 1.3, 1.4, 2, 0.08), 0xf2b200, mul(T, M4(0, 1.15, 0)), { uv: false, dirt: 0.5, dirtY: 0.7 });
  for (const sx of [-1, 1]) {
    B.add('rubber', new THREE.CylinderGeometry(0.34, 0.34, 0.22, 14), 0x1b1b1b, mul(T, M4(0, 0.34, sx * 0.82, 0, Math.PI / 2, 0)), { uv: false });
    B.add('metal', cylBetween(V(-1.1, 0.5, sx * 0.6), V(-1.6, 0.08, sx * 1.4), 0.05, 5), 0x3a3a3a, T, { uv: false });
    B.add('metal', cylBetween(V(1.1, 0.5, sx * 0.6), V(1.6, 0.08, sx * 1.4), 0.05, 5), 0x3a3a3a, T, { uv: false });
  }
  B.add('metal', cylBetween(V(1.3, 0.7, 0), V(2.6, 0.45, 0), 0.05, 6), 0x3a3a3a, T, { uv: false });
  const H = rng.range(7.5, 9);
  for (let i = 0; i < 3; i++) B.add('metal', new THREE.CylinderGeometry(0.11 - i * 0.025, 0.11 - i * 0.025, H / 3 + 0.3, 8), 0xc8ccce, mul(T, M4(-0.8, 1.8 + (i + 0.5) * (H / 3), 0)), { uv: false });
  const top = 1.8 + H;
  B.add('metal', new THREE.BoxGeometry(1.8, 0.08, 0.08), 0x3a3a3a, mul(T, M4(-0.8, top, 0)), { uv: false });
  for (const [lx, ly] of [[-0.55, 0.1], [0.55, 0.1], [-0.55, -0.4], [0.55, -0.4]]) {
    B.add('metal', new RoundedBoxGeometry(0.5, 0.42, 0.18, 2, 0.03), 0x2a2a2a, mul(T, M4(-0.8 + lx, top + ly, 0.05, 0, -0.35, 0)), { uv: false });
    B.add('lamp', new THREE.BoxGeometry(0.42, 0.34, 0.02), 0xfff2d0, mul(T, M4(-0.8 + lx, top + ly - 0.03, 0.15, 0, -0.35, 0)), { uv: false, dirt: 0 });
  }
  B.solid(T, 0, 0.9, 0, 2.8, 1.8, 1.6);
  B.cyl(T, -0.8, 1.8, 0, 0.15, H);
}

// a mining tyre (about 4 m): standing on edge (stand) or lying flat
export function giantTyre(B, T, stand = true) {
  const R = 1.95, tube = 0.62;
  const g = new THREE.TorusGeometry(R - tube, tube, 10, 26);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(y, x), rr = Math.hypot(x, y);
    // chunky tread lugs on the crown, squared-off shoulders
    const crown = rr > R - 0.25 ? 1 + 0.06 * (Math.sin(a * 36) > 0 ? 1 : 0) : 1;
    p.setXYZ(i, x * crown, y * crown, z * 1.25);
  }
  g.computeVertexNormals();
  B.add('rubber', g, 0x1d1d1d, mul(T, stand ? M4(0, R, 0) : M4(0, tube * 1.25, 0, 0, Math.PI / 2, 0)), { uv: false, dirt: 0.5, dirtY: 0.5 });
  B.add('metal', new THREE.CylinderGeometry(R - tube * 1.9, R - tube * 1.9, 1.1, 16, 1, true), 0x8a8e90, mul(T, stand ? M4(0, R, 0, 0, Math.PI / 2, 0) : M4(0, tube * 1.25, 0)), { uv: false });
  if (stand) B.solid(T, 0, R, 0, R * 2, R * 2, tube * 2.4);
  else B.cyl(T, 0, 0, 0, R, tube * 2.5);
}

// a termite mound: a lumpy clay spire, several fused columns
export function termiteMound(B, T, rng, H = 2.5) {
  const cols = rng.int(1, 3);
  for (let c = 0; c < cols; c++) {
    const h = H * (c === 0 ? 1 : rng.range(0.5, 0.8)), r = h * rng.range(0.22, 0.3);
    const pts = [];
    for (let i = 0; i <= 8; i++) { const f = i / 8; pts.push(new THREE.Vector2(r * (1 - f * 0.85) * (1 + 0.1 * Math.sin(i * 2.7 + c)), f * h)); }
    pts.push(new THREE.Vector2(0.001, h + r * 0.15));
    const g = new THREE.LatheGeometry(pts, 10);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); const k = 1 + 0.16 * Math.sin(y * 5 + Math.atan2(z, x) * 3 + c) * Math.sin(y * 3.1 + c); p.setXYZ(i, x * k, y, z * k); }
    g.computeVertexNormals();
    const ox = c ? rng.range(-r, r) : 0, oz = c ? rng.range(-r, r) : 0;
    B.add('render', g, 0xb4643c, mul(T, M4(ox, -0.1, oz)), { uvScale: 1.5, dirt: 0 });
  }
  B.cyl(T, 0, 0, 0, H * 0.28, H);
}

// a spinifex hummock (for instancing): a dome of stiff spiky blades
export function spinifexGeometry(rng, blades = 40) {
  const pos = [], col = [];
  for (let i = 0; i < blades; i++) {
    const a = rng.range(0, TAU), el = rng.range(0.15, 1.45), L = rng.range(0.45, 0.75);
    const dx = Math.cos(a) * Math.cos(el), dy = Math.sin(el), dz = Math.sin(a) * Math.cos(el);
    const bx = dx * 0.12, bz = dz * 0.12, w = 0.025;
    const px = -dz * w, pz = dx * w;
    const tip = [bx + dx * L, dy * L * 0.8, bz + dz * L];
    pos.push(bx + px, 0, bz + pz, bx - px, 0, bz - pz, ...tip);
    const g = rng.range(0.85, 1.1);
    const base = [0.46 * g, 0.48 * g, 0.26 * g], top = [0.72 * g, 0.66 * g, 0.38 * g];
    col.push(...base, ...base, ...top);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return g;
}

// an inclined belt conveyor on a lattice truss, legs to the ground; T at the tail, rising along +x
export function conveyor(B, T, L, rise) {
  const a = Math.atan2(rise, L), len = Math.hypot(L, rise);
  const C = mul(T, M4(0, 1.2, 0, 0, 0, a));
  for (const sz of [-0.55, 0.55]) {
    B.add('metal', cylBetween(V(0, 0, sz), V(len, 0, sz), 0.06, 6), 0x9a9c9e, C, { uv: false });
    B.add('metal', cylBetween(V(0, -0.8, sz), V(len, -0.8, sz), 0.05, 6), 0x9a9c9e, C, { uv: false });
    for (let x = 0; x < len; x += 1.6) B.add('metal', cylBetween(V(x, 0, sz), V(x + 1.6, -0.8, sz), 0.03, 4), 0x9a9c9e, C, { uv: false });
  }
  B.add('rubber', new THREE.BoxGeometry(len, 0.05, 0.9), 0x1b1b1b, mul(C, M4(len / 2, 0.12, 0)), { uv: false });
  for (let x = 0.5; x < len; x += 1.2) { const g = new THREE.CylinderGeometry(0.07, 0.07, 1.0, 8); g.rotateX(Math.PI / 2); B.add('metal', g, 0x55595c, mul(C, M4(x, 0.05, 0)), { uv: false }); }
  B.add('paint', new RoundedBoxGeometry(1.4, 1.1, 1.5, 2, 0.08), 0xe2a400, mul(C, M4(len, 0.2, 0)), { uv: false });
  for (let x = 4; x < L - 1; x += 7) {
    const top = 1.2 + (x / L) * rise - 0.8;
    for (const sz of [-0.6, 0.6]) B.add('metal', cylBetween(V(x, 0, sz), V(x, top, sz), 0.07, 6), 0x6d7072, T, { uv: false });
    B.cyl(T, x, 0, 0, 0.6, top);
  }
}

// --------------------------------------------------------------------------- the city
// a building going up: a concrete frame, the floors stripped back towards the top, edge barriers,
// scaffold on one face and a material hoist
export function frameBuilding(B, T, rng, w, d, floors, built) {
  const fh = 3.4, cols = Math.round(w / 6), rows = Math.round(d / 6);
  for (let f = 0; f <= floors; f++) {
    const y = f * fh;
    B.add('render', new THREE.BoxGeometry(w, 0.3, d), 0xa9a8a2, mul(T, M4(0, y + 0.15, 0)), { uvScale: 0.3, dirt: 0.3 });
    if (f === floors) continue;
    for (let i = 0; i <= cols; i++) for (let j = 0; j <= rows; j++)
      B.add('render', new THREE.BoxGeometry(0.45, fh - 0.3, 0.45), 0xb3b1aa, mul(T, M4(-w / 2 + (i * w) / cols, y + 0.3 + (fh - 0.3) / 2, -d / 2 + (j * d) / rows)), { uv: false });
    if (f < built) {
      B.add('glass', new THREE.BoxGeometry(w - 0.3, fh - 0.5, d - 0.3), 0x2a3a48, mul(T, M4(0, y + 0.3 + (fh - 0.3) / 2, 0)), { uv: false, dirt: 0 });
      for (let i = 0; i <= cols * 2; i++) for (const sz of [-1, 1]) B.add('metal', new THREE.BoxGeometry(0.08, fh - 0.4, 0.12), 0x5a5e62, mul(T, M4(-w / 2 + 0.15 + (i * (w - 0.3)) / (cols * 2), y + 0.3 + (fh - 0.3) / 2, sz * (d / 2 - 0.1))), { uv: false });
    } else if (f >= built) {
      // edge protection on the open floors
      for (const sz of [-1, 1]) {
        B.add('paint', new THREE.BoxGeometry(w, 0.08, 0.05), 0xf2c200, mul(T, M4(0, y + 1.3, sz * (d / 2 + 0.05))), { uv: false });
        B.add('paint', new THREE.BoxGeometry(w, 0.08, 0.05), 0xf2c200, mul(T, M4(0, y + 0.75, sz * (d / 2 + 0.05))), { uv: false });
      }
    }
  }
  // scaffold up the front face with brick-guard boards
  const sh = floors * fh + 1;
  for (let x = -w / 2; x <= w / 2 + 0.01; x += 2.5) for (const dz of [0.4, 1.6]) B.add('metal', new THREE.CylinderGeometry(0.03, 0.03, sh, 5), 0x9fa3a6, mul(T, M4(x, sh / 2, d / 2 + dz)), { uv: false });
  for (let y = 2; y < sh; y += 2) {
    for (const dz of [0.4, 1.6]) { const g = new THREE.CylinderGeometry(0.03, 0.03, w, 5); g.rotateZ(Math.PI / 2); B.add('metal', g, 0x9fa3a6, mul(T, M4(0, y, d / 2 + dz)), { uv: false }); }
    B.add('wood', new THREE.BoxGeometry(w, 0.05, 1.2), 0xb08a58, mul(T, M4(0, y - 0.05, d / 2 + 1.0)), { uv: false });
  }
  B.add('fence', new THREE.PlaneGeometry(w, sh), 0x3a7a3a, mul(T, M4(0, sh / 2, d / 2 + 1.65)), { uv: 'keep', dirt: 0 });
  // material hoist on the side
  const hx = w / 2 + 1.4;
  for (const [x, z] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) B.add('metal', new THREE.CylinderGeometry(0.05, 0.05, sh + 2, 5), 0xd8a92a, mul(T, M4(hx + x, (sh + 2) / 2, z)), { uv: false });
  B.add('paint', new THREE.BoxGeometry(1.4, 2.2, 1.6), 0xd8a92a, mul(T, M4(hx + 1.2, rng.range(3, sh - 3), 0)), { uv: false });
  B.solid(T, 0, sh / 2, 0, w, sh, d);
}

// a set of traffic lights on a post: `lit` 0 red, 1 amber, 2 green
export function trafficLight(B, T, lit = 0) {
  B.add('metal', new THREE.CylinderGeometry(0.07, 0.09, 3.6, 8), 0x2e3134, mul(T, M4(0, 1.8, 0)), { uv: false });
  B.add('metal', new RoundedBoxGeometry(0.36, 1.0, 0.26, 2, 0.04), 0x1d1f21, mul(T, M4(0, 3.1, 0.12)), { uv: false });
  const cols = [0xff2a1a, 0xffb000, 0x22ff66];
  for (let i = 0; i < 3; i++) {
    B.add(i === lit ? 'lamp' : 'plastic', new THREE.CircleGeometry(0.11, 12), i === lit ? cols[i] : 0x262626, mul(T, M4(0, 3.42 - i * 0.32, 0.26)), { uv: false, dirt: 0 });
    B.add('metal', new THREE.CylinderGeometry(0.14, 0.14, 0.12, 10, 1, true, -Math.PI / 2, Math.PI), 0x1d1f21, mul(T, M4(0, 3.48 - i * 0.32, 0.3, 0, Math.PI / 2, 0)), { uv: false });
  }
  B.cyl(T, 0, 0, 0, 0.1, 3.6);
}

// --------------------------------------------------------------------------- vehicles
// a family car or a van, facing +x (T at the road surface)
export function carModel(B, T, col, kind = 'car') {
  if (kind === 'ute') return uteModel(B, T, col);
  const van = kind === 'van';
  const s = new THREE.Shape();
  if (van) {
    s.moveTo(-2.45, 0.3); s.lineTo(-2.45, 2.15); s.quadraticCurveTo(-2.4, 2.3, -2.2, 2.3); s.lineTo(1.25, 2.3); s.quadraticCurveTo(1.55, 2.28, 1.75, 1.6);
    s.lineTo(2.25, 1.05); s.quadraticCurveTo(2.42, 0.95, 2.42, 0.7); s.lineTo(2.42, 0.3); s.closePath();
  } else {
    s.moveTo(-2.15, 0.32); s.lineTo(-2.2, 0.78); s.quadraticCurveTo(-2.1, 1.0, -1.55, 1.04); s.lineTo(-1.0, 1.44);
    s.quadraticCurveTo(0.3, 1.52, 0.95, 1.42); s.lineTo(1.5, 1.0); s.quadraticCurveTo(2.15, 0.94, 2.2, 0.7); s.lineTo(2.22, 0.32); s.closePath();
  }
  const W = van ? 1.98 : 1.74;
  const body = new THREE.ExtrudeGeometry(s, { depth: W - 0.16, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 2, curveSegments: 6 });
  body.translate(0, 0, -(W - 0.16) / 2);
  B.add('carpaint', body, col, T, { uv: false, dirt: 0.25, dirtY: 0.55, noise: 0.02 });
  const w = new THREE.Shape();
  if (van) { w.moveTo(1.05, 1.45); w.lineTo(1.3, 2.12); w.lineTo(1.6, 2.1); w.lineTo(1.82, 1.5); w.closePath(); }
  else { w.moveTo(-1.45, 1.06); w.lineTo(-0.95, 1.4); w.quadraticCurveTo(0.3, 1.47, 0.9, 1.38); w.lineTo(1.38, 1.04); w.closePath(); }
  const win = new THREE.ExtrudeGeometry(w, { depth: W + 0.02, bevelEnabled: false });
  win.translate(0, 0, -(W + 0.02) / 2);
  B.add('glass', win, 0x1c252c, T, { uv: false, dirt: 0 });
  if (van) B.add('glass', new THREE.BoxGeometry(0.02, 0.6, W - 0.3), 0x1c252c, mul(T, M4(-2.47, 1.7, 0)), { uv: false, dirt: 0 });
  // bumpers, lights, plates, mirrors, wheels in their arches
  const L = van ? 2.42 : 2.2;
  for (const sx of [-1, 1]) {
    B.add('plastic', new RoundedBoxGeometry(0.16, 0.24, W + 0.04, 2, 0.05), 0x2a2a2a, mul(T, M4(sx * (L + 0.04), 0.45, 0)), { uv: false });
    B.add('plastic', new THREE.BoxGeometry(0.03, 0.12, 0.5), 0xf2f2f2, mul(T, M4(sx * (L + 0.13), 0.48, 0)), { uv: false, dirt: 0 });
  }
  for (const z of [-0.62, 0.62]) {
    B.add('lamp', new THREE.BoxGeometry(0.06, 0.13, 0.34), 0xffffff, mul(T, M4(L + 0.02, 0.8, z * (W / 1.74))), { uv: false, dirt: 0 });
    B.add('plastic', new THREE.BoxGeometry(0.06, 0.16, 0.3), 0xb01010, mul(T, M4(-(L + 0.04), van ? 1.0 : 0.86, z * (W / 1.74))), { uv: false, dirt: 0 });
  }
  for (const sz of [-1, 1]) B.add('plastic', new RoundedBoxGeometry(0.16, 0.12, 0.2, 2, 0.03), 0x222222, mul(T, M4(van ? 1.5 : 0.95, van ? 1.75 : 1.06, sz * (W / 2 + 0.12))), { uv: false });
  const ax = van ? [-1.55, 1.55] : [-1.32, 1.3];
  for (const x of ax) for (const z of [-1, 1]) {
    B.add('rubber', new THREE.CylinderGeometry(0.33, 0.33, 0.22, 14), 0x1b1b1b, mul(T, M4(x, 0.33, z * (W / 2 - 0.06), 0, Math.PI / 2, 0)), { uv: false, dirt: 0 });
    B.add('metal', new THREE.CylinderGeometry(0.21, 0.21, 0.235, 10), 0xa8acaf, mul(T, M4(x, 0.33, z * (W / 2 - 0.06), 0, Math.PI / 2, 0)), { uv: false, dirt: 0 });
  }
}

// a mine-site ute: four-door cab, steel tray, bull bar, amber beacon, a whip flag on the tray
function uteModel(B, T, col) {
  const s = new THREE.Shape();
  s.moveTo(-2.6, 0.42); s.lineTo(-2.6, 1.0); s.lineTo(-0.62, 1.0); s.lineTo(-0.62, 1.86); s.quadraticCurveTo(-0.58, 1.95, -0.38, 1.95);
  s.lineTo(0.55, 1.93); s.lineTo(1.25, 1.32); s.quadraticCurveTo(2.3, 1.22, 2.42, 0.92); s.lineTo(2.44, 0.42); s.closePath();
  const W = 1.86;
  const body = new THREE.ExtrudeGeometry(s, { depth: W - 0.12, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 2, curveSegments: 5 });
  body.translate(0, 0, -(W - 0.12) / 2);
  B.add('carpaint', body, col, T, { uv: false, dirt: 0.55, dirtY: 0.8, noise: 0.02 });
  const w = new THREE.Shape();
  w.moveTo(-0.5, 1.3); w.lineTo(-0.5, 1.84); w.lineTo(0.5, 1.86); w.lineTo(1.12, 1.33); w.closePath();
  const win = new THREE.ExtrudeGeometry(w, { depth: W + 0.02, bevelEnabled: false });
  win.translate(0, 0, -(W + 0.02) / 2);
  B.add('glass', win, 0x1c252c, T, { uv: false, dirt: 0 });
  // tray sides and headboard, the bull bar, the light bar, the flag
  for (const sz of [-1, 1]) B.add('metal', new THREE.BoxGeometry(1.95, 0.32, 0.05), 0xb8bcbf, mul(T, M4(-1.6, 1.16, sz * (W / 2 + 0.03))), { uv: false });
  B.add('metal', new THREE.BoxGeometry(0.05, 0.32, W + 0.06), 0xb8bcbf, mul(T, M4(-2.58, 1.16, 0)), { uv: false });
  B.add('metal', new THREE.BoxGeometry(0.08, 0.9, W + 0.06), 0x2a2a2a, mul(T, M4(-0.66, 1.45, 0)), { uv: false });
  B.add('metal', new RoundedBoxGeometry(0.22, 0.62, W + 0.1, 2, 0.06), 0x2a2a2a, mul(T, M4(2.52, 0.78, 0)), { uv: false });
  for (const sz of [-0.55, 0.55]) B.add('lamp', new THREE.CylinderGeometry(0.1, 0.1, 0.06, 10), 0xffffff, mul(T, M4(2.66, 0.9, sz, 0, 0, Math.PI / 2)), { uv: false, dirt: 0 });
  B.add('plastic', new THREE.BoxGeometry(0.25, 0.1, 1.3), 0x222222, mul(T, M4(0.1, 2.0, 0)), { uv: false });
  B.add('lamp', new THREE.CylinderGeometry(0.08, 0.09, 0.14, 10), 0xffa500, mul(T, M4(0.1, 2.12, 0)), { uv: false, dirt: 0 });
  B.add('plastic', new THREE.CylinderGeometry(0.012, 0.02, 3.6, 5), 0xd8d8d0, mul(T, M4(-2.45, 2.85, 0.78)), { uv: false, dirt: 0 });
  B.add('plastic', new THREE.BoxGeometry(0.02, 0.3, 0.45), 0xff5a00, mul(T, M4(-2.45, 4.45, 0.55)), { uv: false, dirt: 0 });
  for (const x of [-1.62, 1.52]) for (const z of [-1, 1]) {
    B.add('rubber', new THREE.CylinderGeometry(0.38, 0.38, 0.26, 14), 0x1b1b1b, mul(T, M4(x, 0.38, z * (W / 2 - 0.08), 0, Math.PI / 2, 0)), { uv: false, dirt: 0.4 });
    B.add('metal', new THREE.CylinderGeometry(0.22, 0.22, 0.275, 10), 0xd8d8d2, mul(T, M4(x, 0.38, z * (W / 2 - 0.08), 0, Math.PI / 2, 0)), { uv: false, dirt: 0.4 });
  }
}

// cars driving round a set of lanes. lanes: [{ pts: [Vector3 on the road] }]; drawn instanced, one
// mesh per variant and material, moved each frame
export class Traffic {
  constructor(parent, mats, makeBatch, lanes, rng, n, o = {}) {
    const cr = o.cruise || [8, 13.5];
    this.lanes = lanes.map((l) => {
      const P = l.pts, S = [0];
      for (let i = 1; i < P.length; i++) S.push(S[i - 1] + P[i].distanceTo(P[i - 1]));
      return { P, S, L: S[S.length - 1] };
    }).filter((l) => l.L > 20);
    this.cars = [];
    this.meshes = [];
    if (!this.lanes.length) return;
    const variants = ['car', 'car', 'van'];
    const tpl = variants.map((v) => { const B = makeBatch(); carModel(B, new THREE.Matrix4(), 0xffffff, v); return B.geometries(); });
    const carCols = [0xb3261e, 0x2b4c7e, 0xd8d8d2, 0x1d1d1f, 0x6f7477, 0x2e5e3a, 0xc9a227, 0xe0e0e0, 0x8a8f94, 0x5a2a2a];
    const counts = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      const lane = this.lanes[i % this.lanes.length], v = rng.int(0, variants.length - 1);
      const cruise = rng.range(cr[0], cr[1]);
      this.cars.push({ lane, s: (rng.range(0, 1) + i / n) * lane.L % lane.L, v: cruise, cruise, vi: v, k: counts[v]++, x: 0, z: 0, dx: 1, dz: 0, col: new THREE.Color(v === 2 && rng.next() < 0.6 ? 0xe8e8e2 : rng.pick(carCols)) });
    }
    tpl.forEach((geos, vi) => {
      if (!counts[vi]) return;
      for (const key in geos) {
        const im = new THREE.InstancedMesh(geos[key], mats[key], counts[vi]);
        im.name = 'traffic-' + key;
        im.castShadow = key !== 'glass' && key !== 'lamp';
        im.receiveShadow = true;
        im.frustumCulled = false;
        if (key === 'carpaint') for (const c of this.cars) if (c.vi === vi) im.setColorAt(c.k, c.col);
        im.userData.vi = vi;
        parent.add(im);
        this.meshes.push(im);
      }
    });
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._p = V(); this._d = V(); this._e = new THREE.Euler(0, 0, 0, 'YZX');
    this.update(0);
  }

  // obstacles: [{x, z, r}] (the machine, a lorry): cars stop short of them rather than drive through
  update(dt, obstacles) {
    if (!this.cars.length) return;
    const m = this._m, p = this._p, d = this._d;
    if (dt > 0) for (const c of this.cars) {
      let target = c.cruise;
      for (const o of this.cars) {
        if (o === c || o.lane !== c.lane) continue;
        let gap = o.s - c.s;
        if (gap < 0) gap += c.lane.L;
        if (gap < 18) target = Math.min(target, Math.max(0, (gap - 7.5) * 1.1));
      }
      if (obstacles) for (const ob of obstacles) {
        const rx = ob.x - c.x, rz = ob.z - c.z, along = rx * c.dx + rz * c.dz;
        if (along < -2 || along > 24 + c.v) continue;
        if (Math.abs(rx * c.dz - rz * c.dx) < (ob.w ?? ob.r) + 1.1) target = Math.min(target, Math.max(0, (along - ob.r - 3.5) * 0.9));
      }
      c.v = Math.max(0, c.v + Math.max(-7 * dt, Math.min(2.2 * dt, target - c.v)));
    }
    for (const c of this.cars) {
      const ln = c.lane;
      c.s = (c.s + c.v * dt) % ln.L;
      // find the segment (lanes are short lists: a linear walk from the last one)
      let i = c.i || 0;
      while (i < ln.S.length - 2 && ln.S[i + 1] < c.s) i++;
      while (i > 0 && ln.S[i] > c.s) i--;
      c.i = i;
      const a = ln.P[i], b = ln.P[i + 1], f = (c.s - ln.S[i]) / Math.max(1e-6, ln.S[i + 1] - ln.S[i]);
      p.copy(a).lerp(b, f);
      d.subVectors(b, a);
      const hl = Math.hypot(d.x, d.z) || 1;
      c.x = p.x; c.z = p.z; c.dx = d.x / hl; c.dz = d.z / hl;
      this._e.set(0, Math.atan2(-d.z, d.x), Math.atan2(d.y, hl));
      this._q.setFromEuler(this._e);
      m.compose(p, this._q, _one);
      for (const im of this.meshes) if (im.userData.vi === c.vi) im.setMatrixAt(c.k, m);
    }
    for (const im of this.meshes) im.instanceMatrix.needsUpdate = true;
  }
}
const _one = new THREE.Vector3(1, 1, 1);

// a machine parked as scenery: the real model, posed, then baked into a few merged meshes
const QZERO = {
  swing: 0, boom: 0, stick: 0, bucket: 0, offset: 0, blade: 0, tilt: 0, rotate: 0, thumb: 0, grip: 0, hammer: 0, augerAngle: 0, vibe: 0,
  lift: 0, ext: 0, shift: 0, btilt: 0, ripper: 0, brot: 0, bshift: 0, tip: 0, slew: 0, luff: 0, tele: 0, outX: 0, jack: 0, trolley: 0, rope: 0, art: 0, steer: 0,
};
export function parkedMachine(id, pose = {}, liveryId = 'yellow', tool = null, hookDrop = 6) {
  const spec = vehicleById(id);
  if (!spec) return null;
  const liv = LIVERIES.find((l) => l.id === liveryId) || LIVERIES[0];
  const m = buildVehicleModel(spec, liv, { tool: tool || (spec.tools ? spec.tools[0] : null) });
  const q = { ...QZERO, ...pose };
  if (m.impl && m.impl.pose) m.impl.pose(q);
  m.root.updateMatrixWorld(true);
  const extra = [];
  if (m.impl && m.impl.hook && m.impl.sheave) {
    // hang the hook block under the head and draw the falls
    const S = m.impl.sheave(V());
    const hb = m.impl.hook.group;
    hb.position.set(S.x, S.y - hookDrop, S.z);
    m.root.add(hb);
    hb.updateMatrixWorld(true);
    const top = hb.localToWorld(V(0, m.impl.hook.h * 0.5, 0));
    for (const off of [-0.08, 0.08]) extra.push(cylBetween(V(S.x + off, S.y, S.z), V(top.x + off * 0.6, top.y, top.z), 0.016, 4));
  }
  return { root: m.root, extra, spec };
}

// bake a set of posed models (each at its own matrix) into one merged mesh per material
export function freezeModels(list, name = 'parked') {
  const byMat = new Map();
  const tmp = new THREE.Matrix4();
  const push = (mat, geo) => { if (!byMat.has(mat)) byMat.set(mat, []); byMat.get(mat).push(geo); };
  for (const { root, matrix, extra } of list) {
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!o.isMesh || !o.visible || !o.geometry || !o.geometry.attributes.position) return;
      let vis = true;
      for (let p = o.parent; p; p = p.parent) if (p.visible === false) { vis = false; break; }
      if (!vis) return;
      const mat = Array.isArray(o.material) ? o.material[0] : o.material;
      if (!mat || mat.transparent && mat.opacity < 0.05) return;
      const n = o.isInstancedMesh ? o.count : 1;
      for (let k = 0; k < n; k++) {
        const g = o.geometry.clone();
        for (const a of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(a)) g.deleteAttribute(a);
        tmp.copy(o.matrixWorld);
        if (o.isInstancedMesh) { const im = new THREE.Matrix4(); o.getMatrixAt(k, im); tmp.multiply(im); }
        g.applyMatrix4(mul(matrix, tmp));
        push(mat, g);
      }
    });
    for (const g of extra || []) { g.applyMatrix4(matrix); push(_ropeMat, g); }
  }
  const group = new THREE.Group();
  group.name = name;
  for (const [mat, geos] of byMat) {
    const g = merge(geos);
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
const _ropeMat = new THREE.MeshLambertMaterial({ color: 0x2c2c2c, vertexColors: true });
