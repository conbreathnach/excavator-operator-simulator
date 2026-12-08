// Static scenery: distant backdrop ring, instanced trees with baked impostors, hedgerows, boulders
// and per-map structures (site compound, fences, farm, city blocks and tower crane, crusher plant,
// log stacks, pipeline, jetty...). Parts are merged per material or instanced so the whole site
// costs a few dozen draw calls. Every structure also records simple collision shapes
// (`colliders`) that the machine physics and the prop simulation use.
import * as THREE from 'three';
import { RoundedBoxGeometry } from '../lib/RoundedBoxGeometry.js';
import { merge, paint, cylBetween, lathe } from '../gfx/geom.js';
import { Pixmap, NoiseField } from '../gfx/pixmap.js';
import { dataTex, barkTexture, leafTexture, woodTexture, corrugatedTexture, asphaltTexture, brickTexture, facadeTexture, textTexture, logEndTexture, steelTexture, groundTexture2D } from '../gfx/textures.js';
import { RNG, Noise } from '../core/rng.js';
import { clamp, lerp, smoothstep } from '../core/util.js';
import { LOOSE_GRAVEL } from './terrain.js';
import { SPECIES, birchGeometry, pineGeometry, eucGeometry } from './trees.js';
import { irishSite, swedishSite, mineSite, cityExtras } from './sites.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;
const M4 = (x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = 1) =>
  new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), V(s, s, s));
const mul = (a, b) => new THREE.Matrix4().multiplyMatrices(a, b);
const rotYOf = (m) => Math.atan2(m.elements[8], m.elements[10]);

function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
  const u = clamp(((px - ax) * dx + (pz - az) * dz) / L2, 0, 1);
  return Math.hypot(px - ax - dx * u, pz - az - dz * u);
}
export function polyDist(px, pz, pts) {
  let d = 1e9;
  for (let i = 0; i < pts.length - 1; i++) d = Math.min(d, segDist(px, pz, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]));
  return d;
}

// --------------------------------------------------------------------------- textures
function wireMeshTexture(size = 128) {
  const p = new Pixmap(size, size);
  p.fill(0, 0, 0, 0);
  const n = 10, step = size / n;
  for (let k = 0; k < n; k++)
    for (let i = 0; i < size; i++) {
      p.set(Math.floor(k * step), i, 0.75, 0.77, 0.78, 1);
      p.set(i, Math.floor(k * step * 2) % size, 0.75, 0.77, 0.78, 1);
    }
  return dataTex(p, 1);
}

export function rockTexture(pal, seed) {
  const gen = pal.bedrock === 'sandstone' || pal.bedrock === 'limestone' ? pal.bedrock : 'granite';
  try { return groundTexture2D(gen, pal, 256, seed); } catch { return steelTexture(128, seed, pal.rock || [0.5, 0.5, 0.48]); }
}

export function strawTexture(size = 128) {
  const F = new NoiseField(size, 91, 24, 3);
  const rng = new RNG(92);
  const p = new Pixmap(size, size);
  p.shade((u, v, o, x, y) => { const k = 0.8 + F.at(x, y) * 0.25; o[0] = 0.78 * k; o[1] = 0.66 * k; o[2] = 0.38 * k; o[3] = 1; });
  for (let i = 0; i < 900; i++) {
    const x = rng.range(0, size), y = rng.range(0, size), a = rng.range(-0.5, 0.5), l = rng.range(4, 12), k = rng.range(0.7, 1.25);
    p.line(x, y, x + Math.cos(a) * l, y + Math.sin(a) * l, 0.7, 0.8 * k, 0.68 * k, 0.4 * k, 0.8);
  }
  return dataTex(p, 1);
}

// Conifer branch tier: u runs around the tier, v from the trunk (top) to the drooping rim.
// Dense needle mass with an alpha-tested ragged fringe along the rim and a few gaps.
function coniferTierTexture(size = 256, seed = 35) {
  const rng = new RNG(seed);
  const p = new Pixmap(size, size);
  const F = new NoiseField(size, seed, 10, 3);
  p.fill(0, 0, 0, 0);
  const base = [0.13, 0.25, 0.14];
  // fringe line per column
  const fr = new Float32Array(size);
  for (let x = 0; x < size; x++) fr[x] = size * (0.66 + 0.12 * Math.sin((x / size) * Math.PI * 2 * 7 + 1.3) * Math.sin((x / size) * Math.PI * 2 * 3) + 0.06 * F.at(x, 3));
  p.shade((u, v, o, x, y) => {
    if (y > fr[x]) return;
    const k = 0.75 + 0.35 * (y / size) + F.at(x, y) * 0.25;
    o[0] = base[0] * k; o[1] = base[1] * k; o[2] = base[2] * k; o[3] = 1;
  });
  // needle sprays: short strokes angled outward/down, many hanging past the fringe
  for (let i = 0; i < 5200; i++) {
    const x = rng.range(0, size), y = rng.range(size * 0.05, size * 0.95);
    if (y > fr[x | 0] + size * 0.22) continue;
    const a = Math.PI / 2 + rng.range(-0.75, 0.75), len = rng.range(5, 13);
    const k = rng.range(0.7, 1.45);
    const c = [base[0] * k * 1.1, base[1] * k * 1.05, base[2] * k];
    for (let t = 0; t < len; t++) {
      const xi = x + Math.cos(a) * t, yi = y + Math.sin(a) * t;
      if (yi >= size) break;
      p.set(xi, yi, c[0], c[1], c[2], 1);
    }
  }
  const t = dataTex(p, 1);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// Leaves let light through: the sun wraps round the crown and glows through it when the tree is
// backlit, and the sky lights the underside more than the ground darkens it. Without this a tree
// between you and the sun is a black blob next to its distant (impostor) neighbours.
const LEAF_DIRECT = THREE.ShaderChunk.lights_lambert_pars_fragment.replace(
  'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );',
  'float dotNL = saturate( ( dot( geometryNormal, directLight.direction ) + 0.6 ) / 1.6 ) + 0.4 * pow( saturate( dot( -geometryViewDir, directLight.direction ) ), 3.0 );');
const LEAF_SKY = THREE.ShaderChunk.lights_fragment_begin.replace(
  'irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );',
  'irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], normalize( geometryNormal + 0.9 * ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ) );');

// foliage materials: optional no-flip normals (soft card lighting) and snow from an attribute
export function foliageMaterial(map, { noFlip = false, snow = false, basic = false, alphaTest = 0.45 } = {}) {
  const M = basic ? THREE.MeshBasicMaterial : THREE.MeshLambertMaterial;
  const m = new M({ map, vertexColors: true, alphaTest, side: THREE.DoubleSide });
  if (noFlip || snow || !basic) {
    m.onBeforeCompile = (sh) => {
      if (!basic) sh.fragmentShader = sh.fragmentShader.replace('#include <lights_lambert_pars_fragment>', LEAF_DIRECT).replace('#include <lights_fragment_begin>', LEAF_SKY);
      if (noFlip) sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''));
      if (snow) {
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aSnow;\nvarying float vSnow;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSnow = aSnow;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vSnow;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.86, 0.9), vSnow);');
      }
    };
    m.customProgramCacheKey = () => `fol${+noFlip}${+snow}${+basic}`;
  }
  return m;
}

// --------------------------------------------------------------------------- batching
function projUV(g, scale = 1) {
  const pos = g.attributes.position, nor = g.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i)), nz = Math.abs(nor.getZ(i));
    let u, v;
    if (ny >= nx && ny >= nz) { u = pos.getX(i); v = pos.getZ(i); }
    else if (nx >= nz) { u = pos.getZ(i); v = pos.getY(i); }
    else { u = pos.getX(i); v = pos.getY(i); }
    uv[i * 2] = u * scale; uv[i * 2 + 1] = v * scale;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

class Batch {
  constructor(colliders) { this.lists = {}; this.colliders = colliders; }
  // opts.uv: undefined/true = box-projected world uv, false = none, 'keep' = geometry's own uv
  add(key, g, color, m4, opts = {}) {
    let geo = g.index ? g.toNonIndexed() : g;
    if (m4) geo.applyMatrix4(m4);
    if (!geo.attributes.normal) geo.computeVertexNormals();
    if (opts.uv === false) geo.deleteAttribute('uv');
    else if (opts.uv !== 'keep') projUV(geo, opts.uvScale ?? 1);
    paint(geo, color, { noise: opts.noise ?? 0.05, dirt: opts.dirt ?? 0.3, dirtY: (opts.dirtY ?? 0.5) + (m4 ? m4.elements[13] : 0), dirtRange: 0.6 });
    (this.lists[key] || (this.lists[key] = [])).push(geo);
    return geo;
  }
  // oriented box collider (local centre + size, transformed by T)
  solid(T, x, y, z, w, h, d) {
    const c = V(x, y, z).applyMatrix4(T);
    this.colliders.push({ kind: 'box', x: c.x, y: c.y, z: c.z, hx: w / 2, hy: h / 2, hz: d / 2, ry: rotYOf(T) });
  }
  // vertical cylinder collider, base at local (x, y0, z)
  cyl(T, x, y0, z, r, h) {
    const c = V(x, y0, z).applyMatrix4(T);
    this.colliders.push({ kind: 'cyl', x: c.x, y: c.y, z: c.z, r, h });
  }
  build(mats, parent, shadows) {
    for (const key in this.lists) {
      const geo = merge(this.lists[key]);
      const mesh = new THREE.Mesh(geo, mats[key]);
      mesh.castShadow = shadows && key !== 'glass' && key !== 'lamp';
      mesh.receiveShadow = true;
      mesh.name = 'scenery-' + key;
      parent.add(mesh);
    }
    this.lists = {};
  }
  // the merged geometry per material (for instancing elsewhere)
  geometries() {
    const out = {};
    for (const key in this.lists) out[key] = merge(this.lists[key]);
    this.lists = {};
    return out;
  }
}

// --------------------------------------------------------------------------- structures
function siteCabin(B, T, o = {}) {
  const w = o.w || 6.0, d = o.d || 2.45, h = o.h || 2.6, col = o.color ?? 0xdfe3e1;
  B.add('walls', new RoundedBoxGeometry(w, h, d, 2, 0.05), col, mul(T, M4(0, h / 2 + 0.22, 0)), { uvScale: 0.5 });
  B.add('metal', new THREE.BoxGeometry(w + 0.08, 0.14, d + 0.08), 0x3b3e40, mul(T, M4(0, 0.17, 0)));
  for (const sx of [-0.42, 0, 0.42]) for (const sz of [-0.38, 0.38]) B.add('metal', new THREE.BoxGeometry(0.44, 0.12, 0.22), 0x8e8b84, mul(T, M4(sx * w, 0.06, sz * d)), { uv: false });
  B.add('metal', new THREE.BoxGeometry(w + 0.1, 0.1, d + 0.1), 0x8a8f92, mul(T, M4(0, h + 0.27, 0)));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.add('metal', new THREE.BoxGeometry(0.16, 0.16, 0.16), 0x444749, mul(T, M4(sx * (w / 2 - 0.05), h + 0.27, sz * (d / 2 - 0.05))));
  const door = o.door !== false;
  const nWin = Math.max(1, Math.round(w / 2.2));
  for (let i = 0; i < nWin; i++) {
    if (door && i === nWin - 1) continue;
    const x = -w / 2 + (i + 0.5) * (w / nWin);
    B.add('glass', new THREE.BoxGeometry(1.15, 0.85, 0.02), 0x2a3640, mul(T, M4(x, 1.75, d / 2 + 0.01)), { uv: false, dirt: 0 });
    for (const [fw, fh, fx, fy] of [[1.27, 0.07, 0, 0.46], [1.27, 0.07, 0, -0.46], [0.07, 0.99, 0.6, 0], [0.07, 0.99, -0.6, 0], [0.04, 0.85, 0, 0]])
      B.add('plastic', new THREE.BoxGeometry(fw, fh, 0.05), 0xf2f2ee, mul(T, M4(x + fx, 1.75 + fy, d / 2 + 0.025)), { uv: false });
    for (let b = -2; b <= 2; b++) B.add('metal', new THREE.CylinderGeometry(0.012, 0.012, 0.85, 5), 0x55595c, mul(T, M4(x + b * 0.22, 1.75, d / 2 + 0.07)), { uv: false });
  }
  if (door) {
    const x = w / 2 - w / nWin / 2;
    B.add('metal', new RoundedBoxGeometry(0.92, 2.02, 0.06, 2, 0.02), o.doorColor ?? 0x2f5d8a, mul(T, M4(x, 1.23, d / 2 + 0.03)), { uv: false });
    B.add('metal', new THREE.CylinderGeometry(0.018, 0.018, 0.14, 6), 0xbfc3c4, mul(T, M4(x - 0.36, 1.22, d / 2 + 0.09, 0, 0, Math.PI / 2)), { uv: false });
    for (let s = 0; s < 3; s++) B.add('metal', new THREE.BoxGeometry(1.0, 0.04, 0.3), 0x5d6265, mul(T, M4(x, 0.2 + s * 0.2, d / 2 + 0.95 - s * 0.28)));
    for (const sx of [-1, 1]) {
      B.add('metal', cylBetween(V(x + sx * 0.5, 0, d / 2 + 1.12), V(x + sx * 0.5, 1.0, d / 2 + 0.12), 0.025, 6), 0xe0b000, T, { uv: false });
      B.add('metal', cylBetween(V(x + sx * 0.5, 1.0, d / 2 + 1.12), V(x + sx * 0.5, 1.6, d / 2 + 0.2), 0.02, 6), 0xe0b000, T, { uv: false });
    }
  }
  B.add('plastic', new THREE.CylinderGeometry(0.04, 0.04, h, 8), 0x2a2a2a, mul(T, M4(-w / 2 + 0.1, h / 2 + 0.25, d / 2 + 0.06)), { uv: false });
  B.add('metal', new THREE.CylinderGeometry(0.09, 0.09, 0.3, 10), 0x9a9fa2, mul(T, M4(w / 4, h + 0.45, 0)), { uv: false });
  B.add('plastic', new RoundedBoxGeometry(0.8, 0.55, 0.3, 2, 0.03), 0xe8e8e2, mul(T, M4(-w / 4, 1.9, -d / 2 - 0.15)), { uv: false });
  B.solid(T, 0, h / 2 + 0.2, 0, w, h + 0.4, d);
}

function container(B, T, col = 0x1f5f9e, len = 6.06) {
  const w = 2.44, h = 2.59;
  B.add('walls', new THREE.BoxGeometry(len - 0.16, h - 0.16, w - 0.06), col, mul(T, M4(0, h / 2, 0)), { uvScale: 0.5 });
  for (const y of [0.08, h - 0.08]) for (const z of [-1, 1]) B.add('metal', new THREE.BoxGeometry(len, 0.16, 0.12), col, mul(T, M4(0, y, z * (w / 2 - 0.06))), { noise: 0.1 });
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    B.add('metal', new THREE.BoxGeometry(0.16, h, 0.16), col, mul(T, M4(x * (len / 2 - 0.08), h / 2, z * (w / 2 - 0.08))));
    for (const y of [0.09, h - 0.09]) B.add('metal', new THREE.BoxGeometry(0.18, 0.12, 0.18), 0x3a3a3a, mul(T, M4(x * (len / 2 - 0.08), y, z * (w / 2 - 0.08))));
  }
  for (const z of [-0.85, -0.45, 0.45, 0.85]) {
    B.add('metal', new THREE.CylinderGeometry(0.022, 0.022, h - 0.3, 6), 0x8f9496, mul(T, M4(len / 2 + 0.02, h / 2, z)), { uv: false });
    B.add('metal', new THREE.BoxGeometry(0.05, 0.05, 0.22), 0x8f9496, mul(T, M4(len / 2 + 0.06, 1.05, z + 0.08 * Math.sign(z))), { uv: false });
  }
  B.solid(T, 0, h / 2, 0, len, h, w);
}

function portaloo(B, T, col = 0x2a62b8) {
  B.add('plastic', new RoundedBoxGeometry(1.12, 2.15, 1.12, 2, 0.06), col, mul(T, M4(0, 1.12, 0)), { uv: false });
  B.add('plastic', lathe([[0.001, 0.14], [0.5, 0.09], [0.62, 0]], 4), 0xf0f0ea, mul(T, M4(0, 2.18, 0, Math.PI / 4, 0, 0, 1.25)), { uv: false });
  B.add('plastic', new RoundedBoxGeometry(0.9, 1.85, 0.05, 2, 0.02), col, mul(T, M4(0, 1.06, 0.57)), { uv: false });
  B.add('plastic', new THREE.BoxGeometry(0.2, 0.06, 0.05), 0xd02020, mul(T, M4(0.25, 1.15, 0.6)), { uv: false });
  B.add('plastic', new THREE.CylinderGeometry(0.04, 0.04, 0.5, 8), 0x2a2a2a, mul(T, M4(-0.4, 2.35, -0.4)), { uv: false });
  B.solid(T, 0, 1.12, 0, 1.15, 2.25, 1.15);
}

function bowser(B, T) {
  B.add('paint', new RoundedBoxGeometry(2.4, 1.1, 1.3, 2, 0.25), 0x2b8a3e, mul(T, M4(0, 1.05, 0)), { uv: false });
  B.add('metal', new THREE.BoxGeometry(3.6, 0.12, 0.12), 0x333333, mul(T, M4(0.6, 0.45, 0)));
  B.add('metal', cylBetween(V(1.2, 0.45, 0.3), V(2.4, 0.45, 0), 0.04, 6), 0x333333, T, { uv: false });
  B.add('metal', cylBetween(V(1.2, 0.45, -0.3), V(2.4, 0.45, 0), 0.04, 6), 0x333333, T, { uv: false });
  B.add('metal', new THREE.CylinderGeometry(0.05, 0.05, 0.35, 8), 0x333333, mul(T, M4(2.4, 0.25, 0)), { uv: false });
  for (const s of [-1, 1]) {
    B.add('rubber', new THREE.CylinderGeometry(0.36, 0.36, 0.24, 16), 0x1c1c1c, mul(T, M4(0, 0.36, s * 0.78, 0, Math.PI / 2, 0)), { uv: false, dirt: 0.6, dirtY: 0.4 });
    B.add('metal', new THREE.CylinderGeometry(0.2, 0.2, 0.26, 10), 0x9a9a9a, mul(T, M4(0, 0.36, s * 0.78, 0, Math.PI / 2, 0)), { uv: false });
  }
  B.add('metal', new THREE.BoxGeometry(0.5, 0.45, 0.06), 0x333333, mul(T, M4(-0.6, 1.0, 0.68)));
  B.add('rubber', new THREE.TorusGeometry(0.16, 0.03, 6, 14), 0x111111, mul(T, M4(-0.6, 1.0, 0.74)), { uv: false });
  B.solid(T, 0.3, 0.8, 0, 3.4, 1.6, 1.6);
}

function herasRun(B, T, length) {
  const n = Math.max(1, Math.round(length / 3.45));
  const L = length / n;
  for (let i = 0; i < n; i++) {
    const x0 = -length / 2 + i * L;
    const P = mul(T, M4(x0 + L / 2, 0, 0));
    B.add('fence', new THREE.PlaneGeometry(L - 0.08, 1.85), 0xffffff, mul(P, M4(0, 1.1, 0)), { uvScale: 0.75, dirt: 0, noise: 0 });
    for (const y of [0.15, 2.04]) B.add('metal', new THREE.CylinderGeometry(0.02, 0.02, L - 0.06, 6), 0xb9bdbf, mul(P, M4(0, y, 0, 0, 0, Math.PI / 2)), { uv: false, dirt: 0.1 });
    for (const sx of [-1, 1]) B.add('metal', new THREE.CylinderGeometry(0.021, 0.021, 1.95, 6), 0xb9bdbf, mul(P, M4(sx * (L / 2 - 0.04), 1.1, 0)), { uv: false, dirt: 0.1 });
    B.add('plastic', new RoundedBoxGeometry(0.65, 0.14, 0.24, 1, 0.03), 0x2a2a2a, mul(T, M4(x0, 0.07, 0)), { uv: false });
  }
  B.add('plastic', new RoundedBoxGeometry(0.65, 0.14, 0.24, 1, 0.03), 0x2a2a2a, mul(T, M4(length / 2, 0.07, 0)), { uv: false });
  B.solid(T, 0, 1.0, 0, length, 2.0, 0.12);
}

function hoarding(B, T, length, col = 0x1c4f8f) {
  const n = Math.max(1, Math.round(length / 2.44));
  const L = length / n;
  for (let i = 0; i < n; i++) {
    const P = mul(T, M4(-length / 2 + (i + 0.5) * L, 0, 0));
    B.add('ply', new THREE.BoxGeometry(L - 0.01, 2.4, 0.03), col, mul(P, M4(0, 1.25, 0)), { uvScale: 0.6, dirt: 0.5, dirtY: 0.7 });
    B.add('wood', new THREE.BoxGeometry(0.09, 2.5, 0.09), 0x8f7a5a, mul(P, M4(L / 2, 1.25, -0.08)));
  }
  B.add('wood', new THREE.BoxGeometry(length, 0.09, 0.045), 0x8f7a5a, mul(T, M4(0, 0.5, -0.06)));
  B.add('wood', new THREE.BoxGeometry(length, 0.09, 0.045), 0x8f7a5a, mul(T, M4(0, 2.1, -0.06)));
  B.solid(T, 0, 1.25, 0, length, 2.5, 0.15);
}

function farmFence(B, T, length) {
  const n = Math.max(1, Math.round(length / 2.6));
  const L = length / n;
  for (let i = 0; i <= n; i++) B.add('wood', new THREE.CylinderGeometry(0.06, 0.07, 1.35, 7), 0x6b5639, mul(T, M4(-length / 2 + i * L, 0.6, 0, 0, Math.sin(i * 7.1) * 0.04, 0)), { uvScale: 2 });
  for (const y of [0.45, 0.8, 1.15]) B.add('wood', new THREE.BoxGeometry(length, 0.1, 0.035), 0x7b6545, mul(T, M4(0, y, 0.07)), { uvScale: 2 });
  B.solid(T, 0, 0.7, 0, length, 1.4, 0.16);
}

function gableRoof(B, key, T, w, d, rise, overhang, color, uvScale, thick = 0.12) {
  const hw = d / 2 + overhang;
  const top = rise + (overhang * rise) / (d / 2);
  const pr = new THREE.Shape();
  pr.moveTo(-hw, 0); pr.lineTo(0, top); pr.lineTo(hw, 0); pr.lineTo(hw, -thick); pr.lineTo(0, top - thick * 1.4); pr.lineTo(-hw, -thick);
  const roof = new THREE.ExtrudeGeometry(pr, { depth: w + overhang * 2, bevelEnabled: false });
  roof.translate(0, -(overhang * rise) / (d / 2), -(w + overhang * 2) / 2);
  roof.rotateY(Math.PI / 2);
  B.add(key, roof, color, T, { uvScale, dirt: 0 });
}

function gableEnds(B, key, T, w, d, rise, color, uvScale) {
  const gab = new THREE.Shape();
  gab.moveTo(-d / 2, 0); gab.lineTo(0, rise); gab.lineTo(d / 2, 0);
  for (const sx of [-1, 1]) {
    const g = new THREE.ShapeGeometry(gab);
    g.rotateY(sx * Math.PI / 2);
    B.add(key, g, color, mul(T, M4(sx * w / 2, 0, 0)), { uvScale });
  }
}

function barn(B, T, o = {}) {
  const w = o.w || 14, d = o.d || 9, h = o.h || 4.2, col = o.color ?? 0x8e2b20;
  B.add('wood', new THREE.BoxGeometry(w, h, d), col, mul(T, M4(0, h / 2, 0)), { uvScale: 0.7 });
  const hw = d / 2 + 0.35;
  const pr = new THREE.Shape();
  pr.moveTo(-hw, 0); pr.lineTo(-hw * 0.62, 1.9); pr.lineTo(0, 3.1); pr.lineTo(hw * 0.62, 1.9); pr.lineTo(hw, 0);
  pr.lineTo(hw - 0.12, 0); pr.lineTo(hw * 0.62 - 0.1, 1.8); pr.lineTo(0, 2.96); pr.lineTo(-hw * 0.62 + 0.1, 1.8); pr.lineTo(-hw + 0.12, 0);
  const roof = new THREE.ExtrudeGeometry(pr, { depth: w + 0.6, bevelEnabled: false });
  roof.translate(0, 0, -(w + 0.6) / 2);
  roof.rotateY(Math.PI / 2);
  B.add('roof', roof, 0x5b5f60, mul(T, M4(0, h, 0)), { uvScale: 0.5, dirt: 0 });
  const gab = new THREE.Shape();
  gab.moveTo(-d / 2, 0); gab.lineTo(-d / 2 * 0.62, 1.85); gab.lineTo(0, 2.95); gab.lineTo(d / 2 * 0.62, 1.85); gab.lineTo(d / 2, 0);
  for (const sx of [-1, 1]) {
    const g = new THREE.ShapeGeometry(gab);
    g.rotateY(sx * Math.PI / 2);
    B.add('wood', g, col, mul(T, M4(sx * w / 2, h, 0)), { uvScale: 0.7 });
  }
  const z = d / 2 + 0.03;
  for (const sx of [-1, 1]) {
    B.add('wood', new THREE.BoxGeometry(1.9, 3.2, 0.06), col, mul(T, M4(sx * 0.97, 1.6, z)), { uvScale: 0.7 });
    B.add('plastic', new THREE.BoxGeometry(1.9, 0.12, 0.08), 0xeeeeea, mul(T, M4(sx * 0.97, 3.16, z)), { uv: false });
    B.add('plastic', new THREE.BoxGeometry(0.12, 3.2, 0.08), 0xeeeeea, mul(T, M4(sx * 1.88, 1.6, z)), { uv: false });
    const diag = Math.atan2(3.0, 1.75);
    B.add('plastic', new THREE.BoxGeometry(0.1, 3.4, 0.08), 0xeeeeea, mul(T, M4(sx * 0.97, 1.6, z, 0, 0, sx * (Math.PI / 2 - diag))), { uv: false });
  }
  B.add('wood', new THREE.BoxGeometry(1.4, 1.2, 0.06), 0x6e2018, mul(T, M4(0, h + 1.0, z)), { uvScale: 0.7 });
  B.solid(T, 0, (h + 2.5) / 2, 0, w, h + 2.5, d);
}

function farmhouse(B, T) {
  const w = 9, d = 7, h = 5.4;
  B.add('brick', new THREE.BoxGeometry(w, h, d), 0xffffff, mul(T, M4(0, h / 2, 0)), { uvScale: 0.5, dirt: 0.2 });
  gableRoof(B, 'tiles', mul(T, M4(0, h, 0)), w, d, 3.0, 0.4, 0x8a4a32, 0.8);
  gableEnds(B, 'brick', mul(T, M4(0, h, 0)), w, d, 3.0, 0xffffff, 0.5);
  B.add('brick', new THREE.BoxGeometry(0.7, 2.4, 0.7), 0xd8d8d8, mul(T, M4(w / 2 - 1.2, h + 2.4, 0)), { uvScale: 0.5 });
  for (const [x, y] of [[-2.8, 1.3], [-0.9, 1.3], [2.8, 1.3], [-2.8, 3.9], [-0.9, 3.9], [0.9, 3.9], [2.8, 3.9]]) {
    B.add('glass', new THREE.BoxGeometry(1.0, 1.25, 0.04), 0x243038, mul(T, M4(x, y, d / 2 + 0.01)), { uv: false, dirt: 0 });
    B.add('plastic', new THREE.BoxGeometry(1.16, 0.08, 0.12), 0xf0efe8, mul(T, M4(x, y - 0.66, d / 2 + 0.04)), { uv: false });
    B.add('plastic', new THREE.BoxGeometry(0.06, 1.25, 0.06), 0xf0efe8, mul(T, M4(x, y, d / 2 + 0.03)), { uv: false });
    B.add('plastic', new THREE.BoxGeometry(1.08, 0.06, 0.06), 0xf0efe8, mul(T, M4(x, y + 0.2, d / 2 + 0.03)), { uv: false });
  }
  B.add('wood', new THREE.BoxGeometry(1.0, 2.1, 0.06), 0x2f4a2c, mul(T, M4(0.9, 1.05, d / 2 + 0.03)));
  B.add('tiles', new THREE.BoxGeometry(1.6, 0.08, 0.9), 0x8a4a32, mul(T, M4(0.9, 2.35, d / 2 + 0.45, 0, 0.25, 0)), { uv: false });
  B.solid(T, 0, (h + 3) / 2, 0, w, h + 3, d);
}

function baleStack(B, T, rng, wrapped) {
  const r = 0.75, L = 1.2;
  for (const [x, y] of [[-1.6, 0], [0, 0], [1.6, 0], [-0.8, 1.32], [0.8, 1.32]]) {
    if (rng.next() < 0.15) continue;
    const g = new THREE.CylinderGeometry(r, r, L, 18);
    if (wrapped) B.add('carpaint', g, rng.pick([0x1d1f1c, 0x232a20, 0x1d1f1c]), mul(T, M4(x, y + r, 0, 0, Math.PI / 2, 0)), { uv: false, dirt: 0.15, dirtY: 0.3, noise: 0.06 });
    else B.add('straw', g, 0xffffff, mul(T, M4(x, y + r, 0, 0, Math.PI / 2, 0)), { uvScale: 1.2, dirt: 0.1 });
  }
  B.solid(T, 0, 1.4, 0, 4.8, 2.8, L);
}

function tower(B, T, w, d, h, col) {
  B.add('facade', new THREE.BoxGeometry(w, h, d), col, mul(T, M4(0, h / 2, 0)), { uvScale: 1 / 12, dirt: 0.1, noise: 0.02 });
  B.add('metal', new THREE.BoxGeometry(w + 0.3, 0.6, d + 0.3), 0x6d7072, mul(T, M4(0, h + 0.3, 0)));
  B.add('metal', new THREE.BoxGeometry(w * 0.3, 2.2, d * 0.25), 0x8d9092, mul(T, M4(w * 0.15, h + 1.7, -d * 0.1)));
  B.add('metal', new THREE.CylinderGeometry(0.9, 0.9, 1.6, 12), 0x9a9da0, mul(T, M4(-w * 0.25, h + 1.4, d * 0.2)), { uv: false });
  B.add('glass', new THREE.BoxGeometry(w + 0.04, 3.2, d + 0.04), 0x1f2a33, mul(T, M4(0, 1.7, 0)), { uv: false, dirt: 0 });
  B.add('metal', new THREE.BoxGeometry(w + 0.5, 0.25, d + 0.5), 0x3a3d40, mul(T, M4(0, 3.4, 0)));
  B.solid(T, 0, h / 2, 0, w, h, d);
}

function streetLight(B, T) {
  B.add('metal', new THREE.CylinderGeometry(0.06, 0.1, 7, 10), 0x5c6064, mul(T, M4(0, 3.5, 0)), { uv: false });
  B.add('metal', cylBetween(V(0, 6.9, 0), V(0, 7.2, 1.3), 0.05, 8), 0x5c6064, T, { uv: false });
  B.add('metal', new RoundedBoxGeometry(0.32, 0.12, 0.7, 2, 0.04), 0x4a4d50, mul(T, M4(0, 7.15, 1.55)), { uv: false });
  B.add('lamp', new THREE.BoxGeometry(0.24, 0.02, 0.55), 0xffffff, mul(T, M4(0, 7.08, 1.55)), { uv: false, dirt: 0 });
  B.cyl(T, 0, 0, 0, 0.12, 7);
}

function car(B, T, col) {
  const s = new THREE.Shape();
  s.moveTo(-2.0, 0.32); s.lineTo(-2.05, 0.75); s.quadraticCurveTo(-1.9, 0.95, -1.2, 0.98); s.lineTo(-0.7, 1.42);
  s.quadraticCurveTo(0.4, 1.5, 1.35, 1.38); s.quadraticCurveTo(1.8, 1.2, 1.95, 0.95); s.lineTo(2.0, 0.32); s.closePath();
  const body = new THREE.ExtrudeGeometry(s, { depth: 1.62, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 2, curveSegments: 6 });
  body.translate(0, 0, -0.81);
  B.add('carpaint', body, col, T, { uv: false, dirt: 0.25, dirtY: 0.55, noise: 0.02 });
  const wsh = new THREE.Shape();
  wsh.moveTo(-1.12, 1.0); wsh.lineTo(-0.66, 1.38); wsh.quadraticCurveTo(0.4, 1.45, 1.28, 1.34); wsh.lineTo(1.5, 1.02); wsh.closePath();
  const win = new THREE.ExtrudeGeometry(wsh, { depth: 1.8, bevelEnabled: false });
  win.translate(0, 0, -0.9);
  B.add('glass', win, 0x1c252c, T, { uv: false, dirt: 0 });
  for (const x of [-1.3, 1.25]) for (const z of [-0.82, 0.82]) {
    B.add('rubber', new THREE.CylinderGeometry(0.33, 0.33, 0.22, 14), 0x1b1b1b, mul(T, M4(x, 0.33, z, 0, Math.PI / 2, 0)), { uv: false, dirt: 0 });
    B.add('metal', new THREE.CylinderGeometry(0.2, 0.2, 0.24, 10), 0xa8acaf, mul(T, M4(x, 0.33, z, 0, Math.PI / 2, 0)), { uv: false, dirt: 0 });
  }
  for (const z of [-0.6, 0.6]) {
    B.add('lamp', new THREE.BoxGeometry(0.05, 0.12, 0.3), 0xffffff, mul(T, M4(2.04, 0.78, z)), { uv: false, dirt: 0 });
    B.add('plastic', new THREE.BoxGeometry(0.05, 0.12, 0.3), 0xb01010, mul(T, M4(-2.09, 0.85, z)), { uv: false, dirt: 0 });
  }
  B.solid(T, 0, 0.75, 0, 4.1, 1.5, 1.8);
}

function crusher(B, T) {
  B.add('metal', new THREE.BoxGeometry(11, 0.9, 2.6), 0x2b2b2b, mul(T, M4(0, 0.45, 0)));
  for (const s of [-1, 1]) B.add('rubber', new RoundedBoxGeometry(6.5, 0.75, 0.5, 2, 0.3), 0x1e1e1e, mul(T, M4(0.5, 0.38, s * 1.1)), { uv: false });
  B.add('paint', new RoundedBoxGeometry(5.2, 2.6, 2.5, 2, 0.08), 0xe2a400, mul(T, M4(-1.2, 2.2, 0)), { uv: false });
  const hop = new THREE.CylinderGeometry(2.4, 1.1, 1.8, 4, 1, true);
  hop.rotateY(Math.PI / 4);
  B.add('paintds', hop, 0xe2a400, mul(T, M4(2.4, 3.9, 0)), { uv: false });
  B.add('metal', new THREE.BoxGeometry(2.2, 2.2, 1.6), 0x4a4d50, mul(T, M4(2.4, 2.1, 0)));
  B.add('paint', new RoundedBoxGeometry(1.4, 1.2, 2.2, 2, 0.06), 0xe2a400, mul(T, M4(-4.4, 1.5, 0)), { uv: false });
  const a = V(-3.5, 1.2, 0), b = V(-11.5, 5.5, 0);
  for (const z of [-0.45, 0.45]) B.add('metal', cylBetween(a.clone().setZ(z), b.clone().setZ(z), 0.05, 6), 0xe2a400, T, { uv: false });
  B.add('rubber', cylBetween(a.clone().setY(a.y + 0.12), b.clone().setY(b.y + 0.12), 0.32, 4), 0x222222, T, { uv: false });
  for (let i = 0; i <= 6; i++) {
    const p = a.clone().lerp(b, i / 6);
    B.add('metal', new THREE.BoxGeometry(0.06, 0.06, 0.95), 0x777b7e, mul(T, M4(p.x, p.y, 0)));
  }
  B.add('metal', cylBetween(V(-9, 0, 0), b.clone().setY(b.y - 0.1), 0.08, 6), 0x777b7e, T, { uv: false });
  B.solid(T, -0.5, 1.8, 0, 11, 3.6, 2.8);
  B.solid(T, -7.5, 1.7, 0, 7, 1.2, 1.1);
}

function fuelTank(B, T) {
  B.add('paint', new THREE.CylinderGeometry(1.1, 1.1, 4.5, 20), 0x2c6e3a, mul(T, M4(0, 1.6, 0, 0, 0, Math.PI / 2)), { uv: false });
  for (const sx of [-1, 1]) B.add('paint', lathe([[0.001, 0.3], [0.8, 0.22], [1.1, 0]], 20), 0x2c6e3a, mul(T, M4(sx * 2.25, 1.6, 0, 0, 0, -sx * Math.PI / 2)), { uv: false });
  for (const x of [-1.5, 1.5]) B.add('metal', new THREE.BoxGeometry(0.2, 0.9, 1.8), 0x555555, mul(T, M4(x, 0.45, 0)));
  B.add('metal', new THREE.BoxGeometry(0.5, 0.7, 0.4), 0xb03020, mul(T, M4(0, 0.6, 1.2)));
  B.add('metal', new THREE.BoxGeometry(5.2, 0.5, 0.06), 0x777777, mul(T, M4(0, 0.25, 1.35)));
  B.solid(T, 0, 1.4, 0, 5, 2.8, 2.3);
}

// concrete culvert pipe under a road embankment, running along local z, with rip-rap round each end
function culvert(B, T, len, rng) {
  const ro = 0.68, ri = 0.56, along = M4(0, 0, 0, 0, Math.PI / 2, 0);
  B.add('plastic', new THREE.CylinderGeometry(ro, ro, len, 24, 1, true), 0x9d9b93, mul(T, along), { uv: false, noise: 0.08, dirt: 0.6 });
  B.add('pipein', new THREE.CylinderGeometry(ri, ri, len, 24, 1, true), 0x44433e, mul(T, along), { uv: false, dirt: 0 });
  const stone = boulderGeometry(rng, 1);
  for (const sz of [-1, 1]) {
    B.add('plastic', new THREE.RingGeometry(ri, ro, 24, 1), 0xaaa79f, mul(T, M4(0, 0, (sz * len) / 2, sz > 0 ? 0 : Math.PI)), { uv: false, noise: 0.06 });
    for (let i = 0; i < 11; i++) {
      const a = rng.range(-1, 1), s = rng.range(0.22, 0.42);
      const x = Math.sign(a || 1) * (ro + 0.25 + Math.abs(a) * 1.4), z = sz * (len / 2 - rng.range(-0.2, 0.9));
      B.add('rock', stone.clone(), 0xc8c4bc, mul(T, M4(x, -ro + rng.range(0, 0.9), z, rng.range(0, TAU), rng.range(-0.4, 0.4), 0, s)), { uvScale: 0.6, dirt: 0.4 });
    }
    B.solid(T, 0, 0, sz * (len / 2 - 0.5), 1.5, 1.4, 1.0);
  }
}

function logStack(B, T, rng, n = 12, len = 5) {
  let row = 0, k = 0;
  while (k < n) {
    const inRow = Math.max(1, 5 - row);
    for (let i = 0; i < inRow && k < n; i++, k++) {
      const r = rng.range(0.16, 0.26);
      const x = (i - (inRow - 1) / 2) * 0.48, y = 0.24 + row * 0.42;
      const L = len * rng.range(0.85, 1.05);
      const off = rng.range(-0.2, 0.2);
      B.add('bark', new THREE.CylinderGeometry(r, r * 1.04, L, 12, 1, true), 0xffffff, mul(T, M4(x, y, off, 0, Math.PI / 2, 0)), { uvScale: 1.5, dirt: 0 });
      for (const sz of [-1, 1]) B.add('logend', new THREE.CircleGeometry(r, 12), 0xffffff, mul(T, M4(x, y, off + sz * L / 2, sz > 0 ? 0 : Math.PI)), { uv: 'keep', dirt: 0 });
    }
    row++;
  }
  B.solid(T, 0, 0.9, 0, 2.6, 1.8, len);
}

function stump(B, T, rng) {
  const r = rng.range(0.25, 0.45), h = rng.range(0.25, 0.6);
  B.add('bark', new THREE.CylinderGeometry(r, r * 1.25, h + 0.1, 12), 0xffffff, mul(T, M4(0, h / 2 - 0.05, 0)), { uvScale: 2, dirt: 0.3 });
  B.add('logend', new THREE.CircleGeometry(r, 12), 0xffffff, mul(T, M4(0, h, 0, 0, -Math.PI / 2, 0)), { uv: 'keep', dirt: 0 });
  for (let i = 0; i < 4; i++) {
    const a = rng.range(0, TAU);
    B.add('bark', cylBetween(V(Math.cos(a) * r * 0.7, 0.1, Math.sin(a) * r * 0.7), V(Math.cos(a) * r * 2.4, -0.15, Math.sin(a) * r * 2.4), 0.09, 6, 0.03), 0xffffff, T, { uvScale: 2 });
  }
  B.cyl(T, 0, 0, 0, r * 1.1, h);
}

function hut(B, T, snowy) {
  const w = 5, d = 4, h = 2.6;
  B.add('wood', new THREE.BoxGeometry(w, h, d), 0x7a5c3c, mul(T, M4(0, h / 2, 0)), { uvScale: 0.8 });
  gableRoof(B, 'roof', mul(T, M4(0, h, 0)), w, d, 1.6, 0.45, snowy ? 0xf4f7fa : 0x6a6250, 0.6);
  gableEnds(B, 'wood', mul(T, M4(0, h, 0)), w, d, 1.6, 0x7a5c3c, 0.8);
  B.add('glass', new THREE.BoxGeometry(0.9, 0.8, 0.04), 0x2a3640, mul(T, M4(-1.2, 1.5, d / 2 + 0.01)), { uv: false, dirt: 0 });
  B.add('wood', new THREE.BoxGeometry(0.9, 1.95, 0.06), 0x4f3a24, mul(T, M4(1.1, 0.98, d / 2 + 0.03)));
  B.add('metal', new THREE.CylinderGeometry(0.1, 0.1, 1.4, 8), 0x333333, mul(T, M4(-1.6, h + 1.3, -0.6)), { uv: false });
  for (let i = 0; i < 14; i++) B.add('bark', new THREE.CylinderGeometry(0.08, 0.08, 0.45, 7), 0xffffff, mul(T, M4(-w / 2 - 0.3, 0.1 + Math.floor(i / 5) * 0.15, -1 + (i % 5) * 0.18, 0, 0, Math.PI / 2)), { uvScale: 3 });
  B.solid(T, 0, 1.6, 0, w, 3.2, d);
}

function jetty(B, T, len) {
  const n = Math.round(len / 3);
  for (let i = 0; i <= n; i++) for (const sx of [-1, 1]) B.add('wood', new THREE.CylinderGeometry(0.16, 0.18, 6, 8), 0x5c4a36, mul(T, M4(sx * 1.4, -2, i * 3)), { uvScale: 2 });
  for (let i = 0; i < len / 0.25; i++) B.add('wood', new THREE.BoxGeometry(3.2, 0.06, 0.22), 0x8a6f4f, mul(T, M4(0, 1.02, i * 0.25 + 0.1)), { uvScale: 2, noise: 0.12 });
  for (const sx of [-1, 1]) B.add('wood', new THREE.BoxGeometry(0.2, 0.25, len), 0x5c4a36, mul(T, M4(sx * 1.4, 0.88, len / 2)));
  for (let i = 1; i < n; i += 2) B.add('metal', lathe([[0.001, 0.45], [0.12, 0.45], [0.14, 0.4], [0.1, 0.3], [0.11, 0]], 12), 0x2b2b2b, mul(T, M4(1.2, 1.05, i * 3)), { uv: false });
  B.solid(T, 0, 0.5, len / 2, 3.2, 1.1, len);
}

function boat(B, T, col) {
  // small fishing boat: lofted hull, deck, wheelhouse, mast
  const L = 8, Bm = 1.3, D = 1.4, S = 14, R = 7;
  const pos = [], idx = [];
  for (let i = 0; i <= S; i++) {
    const s = i / S, x = -L / 2 + s * L;
    const bow = Math.max(0, (s - 0.62) / 0.38);
    const half = Bm * Math.sqrt(Math.max(0.0001, 1 - Math.pow(bow, 1.6))) * (s < 0.06 ? 0.85 + s * 2.5 : 1);
    const sheer = 0.95 + bow * bow * 0.45;
    const keel = -D * (1 - bow * 0.65);
    for (let k = 0; k <= R; k++) {
      const a = (k / R) * Math.PI;
      const cy = Math.sin(a);
      pos.push(x, lerp(sheer, keel, Math.pow(cy, 0.7)), Math.cos(a) * half * (1 - 0.25 * cy * cy));
    }
  }
  for (let i = 0; i < S; i++) for (let k = 0; k < R; k++) {
    const a = i * (R + 1) + k, b = a + 1, c = a + R + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const hull = new THREE.BufferGeometry();
  hull.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  hull.setIndex(idx);
  hull.computeVertexNormals();
  B.add('carpaintds', hull, col, T, { uv: false, dirt: 0.35, dirtY: 0.1, noise: 0.04 });
  B.add('wood', new THREE.BoxGeometry(L - 0.6, 0.05, Bm * 1.85), 0x8a6f4f, mul(T, M4(-0.1, 0.85, 0)), { uvScale: 2 });
  B.add('plastic', new RoundedBoxGeometry(1.8, 1.4, 1.5, 2, 0.08), 0xf2f2ee, mul(T, M4(-1.2, 1.55, 0)), { uv: false });
  B.add('glass', new THREE.BoxGeometry(0.04, 0.5, 1.3), 0x1c252c, mul(T, M4(-0.29, 1.85, 0)), { uv: false, dirt: 0 });
  B.add('metal', new THREE.CylinderGeometry(0.05, 0.06, 4, 8), 0xdddddd, mul(T, M4(0.8, 2.8, 0)), { uv: false });
  B.add('metal', cylBetween(V(0.8, 4.4, 0), V(3.6, 1.0, 0), 0.015, 4), 0x333333, T, { uv: false });
  for (const sz of [-1, 1]) B.add('rubber', new THREE.CylinderGeometry(0.12, 0.12, 0.5, 10), 0x222222, mul(T, M4(0.5, 0.75, sz * Bm * 0.98, 0, 0, Math.PI / 2)), { uv: false });
}

function lighthouse(B, T) {
  B.add('plastic', lathe([[0.001, 0], [1.6, 0], [1.25, 9], [0.001, 9]], 20), 0xf2f2ee, T, { uv: false, dirt: 0.15, dirtY: 1 });
  for (const y of [2.2, 5.4]) {
    const r0 = 1.6 - 0.35 * (y / 9), r1 = 1.6 - 0.35 * ((y + 1.6) / 9);
    B.add('plastic', new THREE.CylinderGeometry(r1 + 0.01, r0 + 0.01, 1.6, 20, 1, true), 0xc4231a, mul(T, M4(0, y + 0.8, 0)), { uv: false, dirt: 0 });
  }
  B.add('metal', new THREE.CylinderGeometry(1.5, 1.5, 0.12, 20), 0x333333, mul(T, M4(0, 9.05, 0)), { uv: false });
  B.add('glass', new THREE.CylinderGeometry(0.75, 0.75, 1.1, 16), 0xbfe8ff, mul(T, M4(0, 9.7, 0)), { uv: false, dirt: 0 });
  B.add('plastic', new THREE.ConeGeometry(0.95, 0.8, 16), 0xc4231a, mul(T, M4(0, 10.65, 0)), { uv: false, dirt: 0 });
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU;
    B.add('metal', new THREE.CylinderGeometry(0.02, 0.02, 0.6, 4), 0x333333, mul(T, M4(Math.cos(a) * 1.45, 9.4, Math.sin(a) * 1.45)), { uv: false });
  }
  B.cyl(T, 0, 0, 0, 1.6, 11);
}

function beachHut(B, T, col) {
  B.add('wood', new THREE.BoxGeometry(2.2, 2.3, 2.2), col, mul(T, M4(0, 1.15 + 0.3, 0)), { uvScale: 1.2, dirt: 0.1 });
  for (const x of [-1, 1]) for (const z of [-1, 1]) B.add('wood', new THREE.BoxGeometry(0.12, 0.35, 0.12), 0x6b5639, mul(T, M4(x * 0.95, 0.17, z * 0.95)));
  gableRoof(B, 'roof', mul(T, M4(0, 2.6, 0)), 2.2, 2.2, 0.8, 0.15, 0xeeeeea, 1);
  B.add('wood', new THREE.BoxGeometry(1.0, 1.9, 0.05), 0xffffff, mul(T, M4(0, 1.3, 1.11)), { uvScale: 1.2, dirt: 0 });
  B.solid(T, 0, 1.6, 0, 2.3, 3.2, 2.3);
}

function pipeSection(B, T, r = 0.5, L = 12) {
  B.add('pipe', new THREE.CylinderGeometry(r, r, L, 20, 1, true), 0xffffff, mul(T, M4(0, r + 0.15, 0, 0, 0, Math.PI / 2)), { uvScale: 0.5, dirt: 0.1 });
  B.add('pipein', new THREE.CylinderGeometry(r * 0.94, r * 0.94, L, 20, 1, true), 0x2a2a2a, mul(T, M4(0, r + 0.15, 0, 0, 0, Math.PI / 2)), { uv: false, dirt: 0 });
  for (const sx of [-1, 1]) B.add('metal', new THREE.RingGeometry(r * 0.94, r, 20), 0x777777, mul(T, M4(sx * L / 2, r + 0.15, 0, sx * Math.PI / 2)), { uv: false, dirt: 0 });
  for (const x of [-L * 0.3, L * 0.3]) B.add('wood', new THREE.BoxGeometry(0.2, 0.15, r * 2.4), 0x8a6f4f, mul(T, M4(x, 0.07, 0)));
  B.solid(T, 0, r + 0.15, 0, L, r * 2, r * 2);
}

function snowPole(B, T) {
  for (let i = 0; i < 6; i++) B.add('plastic', new THREE.CylinderGeometry(0.025, 0.025, 0.3, 6), i % 2 ? 0x111111 : 0xff6a00, mul(T, M4(0, 0.15 + i * 0.3, 0)), { uv: false, dirt: 0 });
}

function deadTree(B, T, rng) {
  const H = rng.range(2.5, 4.5);
  const pts = [V(0, -0.2, 0)];
  let p = V(0, -0.2, 0);
  for (let i = 1; i <= 4; i++) { p = p.clone().add(V(rng.range(-0.3, 0.3), H / 4, rng.range(-0.3, 0.3))); pts.push(p); }
  for (let i = 0; i < pts.length - 1; i++) B.add('bark', cylBetween(pts[i], pts[i + 1], 0.16 * (1 - i * 0.2), 7, 0.16 * (1 - (i + 1) * 0.2)), 0xb8a890, T, { uvScale: 2, dirt: 0 });
  for (let b = 0; b < 5; b++) {
    const s = pts[rng.int(1, 3)], a = rng.range(0, TAU), l = rng.range(0.6, 1.4);
    B.add('bark', cylBetween(s, s.clone().add(V(Math.cos(a) * l, l * 0.6, Math.sin(a) * l)), 0.06, 5, 0.015), 0xb8a890, T, { uvScale: 2, dirt: 0 });
  }
  B.cyl(T, 0, 0, 0, 0.2, H);
}

function signBoard(B, T, text, mats, group) {
  B.add('metal', new THREE.BoxGeometry(2.5, 0.7, 0.05), 0xdddddd, mul(T, M4(0, 2.5, 0)));
  for (const sx of [-1, 1]) B.add('metal', new THREE.CylinderGeometry(0.04, 0.04, 2.9, 8), 0x888888, mul(T, M4(sx * 1.0, 1.45, -0.05)), { uv: false });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.6), mats.sign(text));
  m.applyMatrix4(mul(T, M4(0, 2.5, 0.03)));
  group.add(m);
}

// --------------------------------------------------------------------------- tower crane (city)
function latticeMast(B, key, T, w, h, sec, col) {
  const hw = w / 2;
  const corners = [[-hw, -hw], [hw, -hw], [hw, hw], [-hw, hw]];
  for (const [x, z] of corners) B.add(key, new THREE.CylinderGeometry(0.07, 0.07, h, 6), col, mul(T, M4(x, h / 2, z)), { uv: false, dirt: 0.2, dirtY: 1 });
  const n = Math.round(h / sec);
  for (let i = 0; i < n; i++) {
    const y0 = i * sec, y1 = y0 + sec;
    for (let f = 0; f < 4; f++) {
      const a = corners[f], b = corners[(f + 1) % 4];
      const flip = i % 2 === 0;
      B.add(key, cylBetween(V(a[0], flip ? y0 : y1, a[1]), V(b[0], flip ? y1 : y0, b[1]), 0.035, 4), col, T, { uv: false, dirt: 0 });
      B.add(key, cylBetween(V(a[0], y1, a[1]), V(b[0], y1, b[1]), 0.03, 4), col, T, { uv: false, dirt: 0 });
    }
  }
}

function buildTowerCrane(B, T, mats, rng) {
  const H = 38, w = 1.7;
  const col = 0xf2c200;
  B.add('metal', new THREE.BoxGeometry(5, 1.2, 5), 0x8f8f8a, mul(T, M4(0, 0.6, 0)), { uvScale: 0.5 });
  latticeMast(B, 'crane', mul(T, M4(0, 1.2, 0)), w, H, 2.4, col);
  B.solid(T, 0, H / 2, 0, w + 0.3, H + 1.2, w + 0.3);
  B.solid(T, 0, 0.6, 0, 5, 1.2, 5);
  const top = new THREE.Group();
  const TB = new Batch([]);
  const I = new THREE.Matrix4();
  TB.add('crane', new THREE.CylinderGeometry(1.2, 1.2, 0.8, 16), col, M4(0, 0.4, 0), { uv: false });
  TB.add('plastic', new RoundedBoxGeometry(1.7, 2.0, 1.6, 2, 0.12), 0xf4f4f0, M4(1.4, 1.6, -0.2), { uv: false });
  TB.add('glass', new THREE.BoxGeometry(1.72, 1.1, 1.3), 0x22303a, M4(1.42, 1.9, -0.25), { uv: false, dirt: 0 });
  for (const s of [-1, 1]) {
    TB.add('crane', cylBetween(V(s * 0.8, 0.8, -0.8), V(0, 7, 0), 0.09, 6), col, I, { uv: false });
    TB.add('crane', cylBetween(V(s * 0.8, 0.8, 0.8), V(0, 7, 0), 0.09, 6), col, I, { uv: false });
  }
  const J = 42, CJ = 13, jh = 1.4;
  const jib = (L, dir) => {
    const lo1 = (s) => V(-0.7, 0.9, dir * s), lo2 = (s) => V(0.7, 0.9, dir * s), hi = (s) => V(0, 0.9 + jh, dir * s);
    TB.add('crane', cylBetween(lo1(0), lo1(L), 0.07, 5), col, I, { uv: false });
    TB.add('crane', cylBetween(lo2(0), lo2(L), 0.07, 5), col, I, { uv: false });
    TB.add('crane', cylBetween(hi(0), hi(L * 0.98), 0.06, 5), col, I, { uv: false });
    const n = Math.round(L / 2);
    for (let i = 0; i < n; i++) {
      const s0 = (i / n) * L, s1 = ((i + 1) / n) * L;
      TB.add('crane', cylBetween(lo1(s0), hi(s1), 0.035, 4), col, I, { uv: false });
      TB.add('crane', cylBetween(lo2(s0), hi(s1), 0.035, 4), col, I, { uv: false });
      TB.add('crane', cylBetween(lo1(s1), lo2(s1), 0.03, 4), col, I, { uv: false });
    }
  };
  jib(J, -1);
  jib(CJ, 1);
  TB.add('metal', cylBetween(V(0, 7, 0), V(0, 0.9 + jh, -J * 0.62), 0.03, 4), 0x333333, I, { uv: false });
  TB.add('metal', cylBetween(V(0, 7, 0), V(0, 0.9 + jh, CJ * 0.95), 0.03, 4), 0x333333, I, { uv: false });
  for (let i = 0; i < 4; i++) TB.add('metal', new THREE.BoxGeometry(2.0, 1.6, 0.6), 0x9a9a94, M4(0, 0.4, CJ - 0.5 - i * 0.62), { uvScale: 0.6 });
  TB.add('metal', new RoundedBoxGeometry(1.6, 1.0, 2.2, 2, 0.06), 0x606468, M4(0, 1.4, CJ - 5), { uv: false });
  TB.build(mats, top, true);
  const trolley = new THREE.Group();
  const HB = new Batch([]);
  HB.add('crane', new THREE.BoxGeometry(1.6, 0.5, 1.4), col, M4(0, 0.7, 0), { uv: false });
  HB.build(mats, trolley, true);
  const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1, 4), mats.plastic);
  trolley.add(cable);
  const hookB = new Batch([]);
  hookB.add('paint', new RoundedBoxGeometry(0.6, 0.8, 0.4, 2, 0.08), 0xf2c200, M4(0, 0, 0), { uv: false });
  hookB.add('metal', new THREE.TorusGeometry(0.18, 0.05, 6, 12, Math.PI * 1.4), 0x333333, M4(0, -0.6, 0), { uv: false });
  const hook = new THREE.Group();
  hookB.build(mats, hook, true);
  trolley.add(hook);
  top.add(trolley);
  const base = V(0, H + 1.2, 0).applyMatrix4(T);
  top.position.copy(base);
  top.rotation.y = rng.range(0, TAU);
  return { top, trolley, hook, cable, J, H: H + 1.2, phase: rng.range(0, 100) };
}

// --------------------------------------------------------------------------- trees
function coniferGeometry(rng, snowy) {
  const trunk = new THREE.CylinderGeometry(0.006, 0.02, 0.75, 7);
  trunk.translate(0, 0.375, 0);
  paint(trunk, 0x6a5240, { noise: 0.1 });
  const foliage = [];
  const T = 6;
  for (let k = 0; k < T; k++) {
    const f = k / (T - 1);
    const y = 0.16 + f * 0.7;
    const r = 0.31 * Math.pow(1 - f, 0.85) + 0.045;
    // rim first so the lathe faces point outward/up
    const prof = [[r, y - 0.04], [r * 0.88, y + 0.0], [r * 0.5, y + 0.09], [0.001, y + 0.2]];
    const g = new THREE.LatheGeometry(prof.map((p) => new THREE.Vector2(p[0], p[1])), 9);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const rr = Math.hypot(x, z);
      if (rr < 1e-3) continue;
      const a = Math.atan2(z, x);
      const jag = 1 + 0.2 * Math.sin(a * 4 + k * 1.7) + 0.09 * Math.sin(a * 9 + k);
      const sc = 1 + (jag - 1) * (rr / r);
      pos.setX(i, x * sc); pos.setZ(i, z * sc);
      pos.setY(i, pos.getY(i) - (rr / r) * 0.035 * (jag - 0.85));
    }
    g.computeVertexNormals();
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 4, 0.02 + (1 - uv.getY(i)) * 0.96);
    const geo = g.toNonIndexed();
    const n = geo.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const sh = 0.78 + 0.3 * f + (rng.next() - 0.5) * 0.1;
      col[i * 3] = sh; col[i * 3 + 1] = sh; col[i * 3 + 2] = sh;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    foliage.push(geo);
  }
  const fol = merge(foliage);
  if (snowy) {
    const nor = fol.attributes.normal, pos = fol.attributes.position;
    const s = new Float32Array(nor.count);
    for (let i = 0; i < nor.count; i++) {
      const h = Math.sin(pos.getX(i) * 91.7 + pos.getZ(i) * 47.3) * 0.5 + 0.5;
      s[i] = smoothstep(0.4, 0.85, nor.getY(i)) * (0.45 + 0.45 * h);
    }
    fol.setAttribute('aSnow', new THREE.BufferAttribute(s, 1));
  }
  return { trunk: merge([trunk]), foliage: fol };
}

function broadleafGeometry(rng) {
  const parts = [];
  const curve = new THREE.CatmullRomCurve3([V(0, -0.02, 0), V(0.01, 0.22, 0.005), V(-0.01, 0.42, 0.01), V(0.0, 0.56, 0)]);
  const trunk = new THREE.TubeGeometry(curve, 5, 0.022, 7, false);
  const pos = trunk.attributes.position;
  for (let i = 0; i < pos.count; i++) { const y = pos.getY(i); const k = 1.4 - y * 1.0; pos.setX(i, pos.getX(i) * k); pos.setZ(i, pos.getZ(i) * k); }
  trunk.computeVertexNormals();
  paint(trunk, 0x6a5848, { noise: 0.1 });
  parts.push(trunk);
  for (let b = 0; b < 4; b++) {
    const a = (b / 4) * TAU + rng.range(-0.4, 0.4);
    const y0 = rng.range(0.36, 0.48);
    const br = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(0, y0, 0), V(Math.cos(a) * 0.1, y0 + 0.12, Math.sin(a) * 0.1), V(Math.cos(a) * 0.2, y0 + 0.25, Math.sin(a) * 0.2)]), 3, 0.01, 5, false);
    paint(br, 0x6a5848, { noise: 0.1 });
    parts.push(br);
  }
  const cards = [];
  const C = V(0, 0.73, 0);
  for (let i = 0; i < 36; i++) {
    const u = rng.range(-1, 1), th = rng.range(0, TAU), rr = Math.cbrt(rng.range(0.2, 1));
    const sx = Math.sqrt(1 - u * u);
    const p = V(sx * Math.cos(th) * 0.33 * rr, u * 0.25 * rr, sx * Math.sin(th) * 0.33 * rr).add(C);
    const s = rng.range(0.2, 0.3);
    const g = new THREE.PlaneGeometry(s, s);
    g.rotateX(rng.range(-1.2, 1.2)); g.rotateY(rng.range(0, TAU)); g.rotateZ(rng.range(-0.6, 0.6));
    g.translate(p.x, p.y, p.z);
    const gp = g.attributes.position, gn = g.attributes.normal;
    const n = gp.count, col = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) {
      const d = V(gp.getX(k), gp.getY(k) - 0.05, gp.getZ(k)).sub(C).normalize();
      gn.setXYZ(k, d.x, d.y, d.z);
      const sh = 0.72 + 0.32 * (d.y * 0.5 + 0.5) + Math.min(0, rr - 0.6) * 0.3;
      col[k * 3] = sh; col[k * 3 + 1] = sh; col[k * 3 + 2] = sh;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    cards.push(g);
  }
  // the first vertices of the merged trunk are the stem itself, the rest are the branches (felling.js)
  return { trunk: merge(parts), foliage: merge(cards), trunkVerts: trunk.index ? trunk.index.count : trunk.attributes.position.count };
}

function bushGeometry(rng) {
  const cards = [];
  const C = V(0, 0.45, 0);
  for (let i = 0; i < 16; i++) {
    const u = rng.range(-0.2, 1), th = rng.range(0, TAU), rr = Math.cbrt(rng.range(0.25, 1));
    const sx = Math.sqrt(1 - u * u);
    const p = V(sx * Math.cos(th) * 0.8 * rr, u * 0.45 * rr, sx * Math.sin(th) * 0.8 * rr).add(C);
    const s = rng.range(0.55, 0.8);
    const g = new THREE.PlaneGeometry(s, s);
    g.rotateX(rng.range(-1.2, 1.2)); g.rotateY(rng.range(0, TAU));
    g.translate(p.x, p.y, p.z);
    const gp = g.attributes.position, gn = g.attributes.normal;
    const col = new Float32Array(gp.count * 3);
    for (let k = 0; k < gp.count; k++) {
      const d = V(gp.getX(k), gp.getY(k), gp.getZ(k)).sub(C).normalize();
      gn.setXYZ(k, d.x, d.y, d.z);
      const sh = 0.7 + 0.35 * (d.y * 0.5 + 0.5);
      col[k * 3] = sh; col[k * 3 + 1] = sh; col[k * 3 + 2] = sh;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    cards.push(g);
  }
  return merge(cards);
}

export function boulderGeometry(rng, detail = 2) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const pos = g.attributes.position;
  const nz = new Noise(rng.int(1, 1e6));
  const sx = rng.range(0.8, 1.3), sy = rng.range(0.55, 0.85), sz = rng.range(0.8, 1.2);
  const cache = new Map();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const key = `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
    let s = cache.get(key);
    if (s === undefined) {
      s = 1 + nz.noise3(x * 1.3, y * 1.3, z * 1.3) * 0.22 + nz.noise3(x * 3.1, y * 3.1, z * 3.1) * 0.08;
      s = Math.min(s, 1.08 - Math.abs(nz.noise3(x * 0.7 + 4, y * 0.7, z * 0.7)) * 0.1);
      cache.set(key, s);
    }
    pos.setXYZ(i, x * s * sx, y * s * sy, z * s * sz);
  }
  g.computeVertexNormals();
  const uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) * 0.45 + pos.getZ(i) * 0.3, pos.getY(i) * 0.45 + pos.getZ(i) * 0.2);
  return g;
}

function impostorGeometry(bb) {
  const parts = [];
  for (const a of [0, Math.PI / 3, (2 * Math.PI) / 3]) {
    const g = new THREE.PlaneGeometry(bb.hw * 2, bb.y1 - bb.y0);
    g.translate(0, (bb.y0 + bb.y1) / 2, 0);
    g.rotateY(a);
    const nor = g.attributes.normal;
    for (let i = 0; i < nor.count; i++) nor.setXYZ(i, 0, 1, 0);
    parts.push(g);
  }
  return merge(parts);
}

// --------------------------------------------------------------------------- main class
export function sceneryMaterials(pal, snow = false) {
  const L = (o) => new THREE.MeshLambertMaterial({ vertexColors: true, ...o });
  const steel = steelTexture(128, 8, [0.85, 0.85, 0.85]);
  const corr = corrugatedTexture(128);
  const wood = woodTexture(128, 4, [0.85, 0.8, 0.72]);
  const bark = barkTexture(128, 6, [0.5, 0.42, 0.33]);
  const brick = brickTexture(256, 9, [0.62, 0.32, 0.22]);
  const tiles = corrugatedTexture(128, [0.8, 0.8, 0.8]);
  const ply = woodTexture(128, 21, [0.9, 0.9, 0.9]);
  const leafCols = [[0.29, 0.45, 0.15], [0.37, 0.53, 0.19], [0.24, 0.39, 0.12]];
  const leaf = leafTexture(256, 31, leafCols, false);
  const needle = coniferTierTexture(256, 35);
  const fence = wireMeshTexture(128);
  const mats = {
    walls: L({ map: corr }), metal: L({ map: steel }), plastic: L({}), paint: L({ map: steel }), crane: L({}),
    paintds: L({ map: steel, side: THREE.DoubleSide }),
    carpaint: new THREE.MeshPhongMaterial({ vertexColors: true, specular: 0x555555, shininess: 60 }),
    carpaintds: new THREE.MeshPhongMaterial({ vertexColors: true, specular: 0x555555, shininess: 60, side: THREE.DoubleSide }),
    glass: new THREE.MeshPhongMaterial({ vertexColors: true, specular: 0x888888, shininess: 90 }),
    fence: new THREE.MeshLambertMaterial({ map: fence, alphaTest: 0.5, side: THREE.DoubleSide, vertexColors: true }),
    wood: L({ map: wood }), bark: L({ map: bark }), logend: L({ map: logEndTexture(128, 7) }),
    brick: L({ map: brick }), roof: L({ map: corr }), tiles: L({ map: tiles }), ply: L({ map: ply }),
    facade: L({ map: facadeTexture(256, 41, [0.62, 0.6, 0.57], [0.22, 0.3, 0.38], 6, 8) }),
    rubber: L({}), pipe: L({ map: steel }), pipein: L({ side: THREE.BackSide }), asphalt: L({ map: asphaltTexture(256, 15) }),
    straw: L({ map: strawTexture(128) }),
    lamp: new THREE.MeshBasicMaterial({ vertexColors: true }),
    rock: L({ map: rockTexture(pal, 77) }),
    trunk: new THREE.MeshLambertMaterial({ map: bark, vertexColors: true }),
    leaf: foliageMaterial(leaf, { noFlip: true }),
    needle: foliageMaterial(needle, { snow }),
    sign: (text) => new THREE.MeshLambertMaterial({ map: textTexture(text, { color: '#1a1a1a', bg: '#f2c200', w: 512, h: 128, size: 40 }) }),
  };
  for (const k of ['walls', 'metal', 'paint', 'paintds', 'wood', 'bark', 'brick', 'roof', 'tiles', 'ply', 'facade', 'pipe', 'asphalt', 'straw', 'rock']) {
    const m = mats[k].map;
    if (m) m.wrapS = m.wrapT = THREE.RepeatWrapping;
  }
  fence.wrapS = fence.wrapT = THREE.RepeatWrapping;
  return mats;
}


// A tidy plant-hire yard for the menu backdrop: site offices, containers, fencing and trees.
export function yardDecor(parent) {
  const pal = { rock: [0.52, 0.5, 0.47], dirt: [0.36, 0.3, 0.22], dirtDark: [0.26, 0.21, 0.15] };
  const mats = sceneryMaterials(pal, false);
  const B = new Batch([]);
  const T = (x, z, ry = 0) => M4(x, 0.06, z, ry);
  siteCabin(B, T(-13, -15, 0.25), { w: 9, d: 3 });
  siteCabin(B, T(-2.2, -18.6, 0.25), { w: 6, door: false });
  container(B, T(13.5, -14.5, -0.45), 0x1f5f9e);
  container(B, T(16.2, -12.1, -0.4), 0x7d2b22);
  portaloo(B, T(-21, -9.5, 0.7));
  bowser(B, T(7.5, -11.5, 2.3));
  herasRun(B, T(0, -27, 0), 56);
  herasRun(B, T(-28, -8, Math.PI / 2), 38);
  herasRun(B, T(28, -8, Math.PI / 2), 38);
  const group = new THREE.Group();
  group.name = 'yard';
  B.build(mats, group, true);
  // a belt of trees behind the yard
  const rng = new RNG(1234);
  const tg = broadleafGeometry(rng);
  const pos = [];
  for (let i = 0; i < 46; i++) {
    const a = -Math.PI * 0.95 + (i / 45) * Math.PI * 1.9 + rng.range(-0.04, 0.04);
    const r = rng.range(44, 80);
    const x = Math.sin(a) * r, z = -Math.cos(a) * r;
    if (z > 30) continue;
    pos.push([x, z, rng.range(8, 14), rng.range(0, TAU), rng.range(0.85, 1.1)]);
  }
  const trunk = new THREE.InstancedMesh(tg.trunk, mats.trunk, pos.length);
  const fol = new THREE.InstancedMesh(tg.foliage, mats.leaf, pos.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  pos.forEach((p, i) => {
    m.compose(V(p[0], 0, p[1]), q.setFromAxisAngle(V(0, 1, 0), p[3]), V(p[2] * 0.9, p[2], p[2] * 0.9));
    trunk.setMatrixAt(i, m); fol.setMatrixAt(i, m);
    fol.setColorAt(i, c.setRGB(p[4] * 1.02, p[4], p[4] * 0.95));
  });
  for (const im of [trunk, fol]) { im.castShadow = true; im.receiveShadow = true; group.add(im); }
  parent.add(group);
  return {
    group,
    dispose() {
      parent.remove(group);
      group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      for (const k in mats) if (mats[k] && mats[k].dispose) { if (mats[k].map) mats[k].map.dispose(); mats[k].dispose(); }
    },
  };
}

// Which trees grow on each site. `legacy`: the first forests (spruce and broadleaf mixed by a noise
// field), laid out exactly as they always were, since saves name felled trees by index; `mix`: the
// species scattered (with their own random stream) at `mixDensity` trees per m2.
const TREES = {
  countryside: { legacy: true, broad: true, clearR: 50, density: 0.006, backdrop: 1300, mix: [['birch', 1]], mixDensity: 0.0009 },
  city: { legacy: true, broad: true, clearR: 1e9, density: 0.005 },
  quarry: { legacy: true, conifer: true, clearR: 88, density: 0.008, backdrop: 900, mix: [['birch', 0.6], ['pine', 0.4]], mixDensity: 0.0025 },
  forest: { legacy: true, conifer: true, broad: true, clearR: 24, density: 0.034, backdrop: 3200, mix: [['pine', 0.6], ['birch', 0.4]], mixDensity: 0.006 },
  desert: { desert: true },
  winter: { legacy: true, conifer: true, clearR: 46, density: 0.012, backdrop: 1400, mix: [['pine', 1]], mixDensity: 0.003 },
  coast: { legacy: true, conifer: true, clearR: 40, density: 0.006, backdrop: 600, keep: (x, z) => z <= -6, mix: [['pine', 1]], mixDensity: 0.0025 },
  ireland: { clearR: 50, backdrop: 1500, mix: [['broad', 0.5], ['birch', 0.18], ['conifer', 0.32]], mixDensity: 0.0045 },
  sweden: { clearR: 44, backdrop: 2600, mix: [['conifer', 0.42], ['pine', 0.3], ['birch', 0.28]], mixDensity: 0.016, keep: (x, z, info) => !info.lake || Math.hypot(x - info.lake.x, z - info.lake.z) > info.lake.r + 4 },
  mine: { clearR: 92, backdrop: 520, mix: [['euc', 1]], mixDensity: 0.0016, keep: (x, z) => Math.hypot(x, z) > 93 },
  demolition: { clearR: 70, backdrop: 900, mix: [['broad', 0.6], ['birch', 0.4]], mixDensity: 0.003, keep: (x, z) => Math.max(Math.abs(x), Math.abs(z)) > 70 },
};

export class Scenery {
  // Construct after the map generator and before the terrain mesh is built (pads are levelled).
  constructor(scene, terrain, mapDef, info, seed, opts = {}) {
    this.scene = scene;
    this.t = terrain;
    this.map = mapDef;
    this.info = info;
    this.quality = opts.quality || 'medium';
    this.renderer = opts.renderer || null;
    this.group = new THREE.Group();
    this.group.name = 'scenery';
    scene.add(this.group);
    this.seed = seed;
    this.rng = new RNG(seed + ':scenery:' + mapDef.id);
    this.noise = new Noise(this.rng.int(1, 1e9));
    this.time = 0;
    this.blockers = []; // [x, z, r] footprints that trees / props avoid
    this.fuelPoints = []; // fuel bowsers and tanks the machine can fill up beside: [{x, y, z}]
    this.colliders = [];
    this.route = info.truckEntry || [];
    this.cranes = [];
    this.treeGroups = [];
    this.backdropWater = mapDef.id === 'sweden' ? terrain.waterLevel : -1e9;
    this._materials();
    this._structures();
    this._backdrop();
    if (this._afterBackdrop) this._afterBackdrop();
    this._boulders();
    this._trees();
    this.group.updateMatrixWorld(true);
  }

  _materials() {
    this.mats = sceneryMaterials(this.map.palette, !!this.map.snow);
  }

  // ------------------------------------------------------------------ helpers
  _gh(x, z) { return this.t.heightAt(x, z); }
  _clearOf(x, z, r) {
    if (this.blockers.some((b) => Math.hypot(b[0] - x, b[1] - z) < b[2] + r)) return false;
    if (this.route.length > 1 && polyDist(x, z, this.route) < r + 5) return false;
    return true;
  }
  _block(x, z, r) { this.blockers.push([x, z, r]); }

  // Level a rectangular pad (w x d, rotated ry) with a gravel surface and smooth batters.
  // r: how far the bowser or tank reaches from that point (the hose reaches 3 m past it)
  _fuelAt(m, r = 1.6) {
    const p = new THREE.Vector3().setFromMatrixPosition(m);
    this.fuelPoints.push({ x: p.x, y: p.y, z: p.z, r });
  }

  // grass: leave the surface as it was (a house on its lawn)
  _pad(cx, cz, w, d, ry, gravel = true, margin = 3, grass = false) {
    const t = this.t, c = Math.cos(ry), s = Math.sin(ry);
    let sum = 0, n = 0;
    for (const [lx, lz] of [[0, 0], [-w / 2, -d / 2], [w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2]]) {
      sum += this._gh(cx + lx * c + lz * s, cz - lx * s + lz * c); n++;
    }
    const target = Math.max(sum / n, t.waterLevel + 0.6);
    const R = Math.hypot(w, d) / 2 + margin + 1;
    const i0 = Math.max(0, Math.floor(t.gx(cx - R))), i1 = Math.min(t.N, Math.ceil(t.gx(cx + R)));
    const j0 = Math.max(0, Math.floor(t.gz(cz - R))), j1 = Math.min(t.N, Math.ceil(t.gz(cz + R)));
    const W = t.N + 1;
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const x = t.wx(i) - cx, z = t.wz(j) - cz;
        const lx = x * c - z * s, lz = x * s + z * c;
        const ox = Math.max(0, Math.abs(lx) - w / 2), oz = Math.max(0, Math.abs(lz) - d / 2);
        const out = Math.hypot(ox, oz);
        if (out >= margin) continue;
        const f = smoothstep(margin, 0, out);
        const k = j * W + i;
        const nat = t.h[k] - t.loose[k];
        const hn = lerp(nat, target, f);
        const lo = out < 0.3 && gravel ? 0.07 : t.loose[k] * (1 - f);
        if (out < 0.3 && gravel) t.ltype[k] = LOOSE_GRAVEL;
        t.loose[k] = lo;
        t.h[k] = hn + lo;
        t.h0[k] = hn;
        t.rock[k] = Math.min(t.rock[k], hn - 0.8);
        if (f > 0.4 && !grass) t.dist[k] = Math.max(t.dist[k], gravel ? 255 : 160);
      }
    return target + (gravel ? 0.07 : 0);
  }

  _findSpot(minD, maxD, size, tries = 80, center = null, rngIn = null) {
    const sp = center || this.info.spawn || { x: 0, z: 0 };
    const rng = rngIn || this.rng;
    for (let i = 0; i < tries; i++) {
      const a = rng.range(0, TAU), d = rng.range(minD, maxD);
      const x = sp.x + Math.cos(a) * d, z = sp.z + Math.sin(a) * d;
      if (!this.t.inside(x, z, size + 4)) continue;
      if (this._gh(x, z) < this.t.waterLevel + 0.8) continue;
      const hs = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([dx, dz]) => this._gh(x + dx * size * 0.6, z + dz * size * 0.6));
      if (Math.max(...hs) - Math.min(...hs) > 2.2) continue;
      if (!this._clearOf(x, z, size)) continue;
      return [x, z];
    }
    return null;
  }

  // ------------------------------------------------------------------ structures per map
  _structures() {
    const B = new Batch(this.colliders), rng = this.rng, info = this.info, id = this.map.id;
    const sp = info.spawn || { x: 0, z: 0 };
    this._block(sp.x, sp.z, id === 'city' ? 14 : 18); // keep the starting work area open
    // the demolition yard's buildings and skips (demolition.js builds them)
    if (info.plots) for (const p of info.plots) this._block(p.x, p.z, Math.hypot(p.hx, p.hz) + 2);
    if (info.skips) for (const k of info.skips) this._block(k.x, k.z, 4.5);
    const faceSpawn = (x, z) => Math.atan2(sp.x - x, sp.z - z);
    const compound = (x, z) => {
      const ry = faceSpawn(x, z);
      const y = this._pad(x, z, 17, 11, ry, true, 3.5);
      const T = (lx, lz, lry = 0) => mul(M4(x, y, z, ry), M4(lx, 0, lz, lry));
      siteCabin(B, T(-3.6, -1.5), { color: 0xe4e6e2 });
      siteCabin(B, T(3.6, -1.5), { color: 0xe4e6e2, w: 7.3, doorColor: 0x8a2b1f });
      container(B, T(0, -4.6), rng.pick([0x1f5f9e, 0x8b2a1d, 0x2f6b3a, 0xc46a1b]));
      portaloo(B, T(-7.6, 1.8));
      portaloo(B, T(-6.3, 1.8), 0x2f8a3a);
      bowser(B, T(5.5, 3.6, 0.4));
      this._fuelAt(T(5.5, 3.6, 0.4));
      signBoard(B, T(-2.5, 4.6), 'SITE OFFICE · PPE REQUIRED', this.mats, this.group);
      this._block(x, z, 10);
    };
    if (id !== 'forest' && id !== 'mine') {
      const spot = this._findSpot(30, 46, 9);
      if (spot) compound(spot[0], spot[1]);
    }
    if (id === 'countryside' || id === 'desert' || id === 'winter' || id === 'coast') {
      const R = id === 'coast' ? 34 : 52, n = 44;
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * TAU, a1 = ((i + 1) / n) * TAU;
        const p0 = [sp.x + Math.cos(a0) * R, sp.z + Math.sin(a0) * R], p1 = [sp.x + Math.cos(a1) * R, sp.z + Math.sin(a1) * R];
        const mx = (p0[0] + p1[0]) / 2, mz = (p0[1] + p1[1]) / 2;
        if (!this.t.inside(mx, mz, 3)) continue;
        if (this.route.length > 1 && polyDist(mx, mz, this.route) < 7) continue;
        if (Math.min(this._gh(p0[0], p0[1]), this._gh(p1[0], p1[1])) < this.t.waterLevel + 0.3) continue;
        if (this.blockers.slice(1).some((b) => Math.hypot(b[0] - mx, b[1] - mz) < b[2] + 2)) continue;
        if (id === 'coast' && mz > sp.z + 8) continue;
        const L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        const ry = -Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
        const y = Math.min(this._gh(p0[0], p0[1]), this._gh(p1[0], p1[1]), this._gh(mx, mz)) - 0.04;
        if (id === 'countryside') farmFence(B, M4(mx, y, mz, ry), L);
        else herasRun(B, M4(mx, y, mz, ry), L);
      }
    }
    if (id === 'countryside') {
      const f = this._findSpot(62, 90, 16);
      if (f) {
        const ry = faceSpawn(f[0], f[1]);
        const y = this._pad(f[0], f[1], 30, 20, ry, true, 4);
        const T = (lx, lz, lry = 0) => mul(M4(f[0], y, f[1], ry), M4(lx, 0, lz, lry));
        barn(B, T(-6, -2));
        farmhouse(B, T(9, -3, -Math.PI / 2));
        baleStack(B, T(-6, 6.5), rng, true);
        baleStack(B, T(-12.5, 4, 0.6), rng, false);
        this._block(f[0], f[1], 17);
      }
      for (let i = 0; i < 2; i++) {
        const b = this._findSpot(26, 46, 3);
        if (b) { baleStack(B, M4(b[0], this._gh(b[0], b[1]) - 0.05, b[1], rng.range(0, TAU)), rng, rng.next() < 0.5); this._block(b[0], b[1], 3); }
      }
    } else if (id === 'city') {
      this._cityBlocks(B);
      const lot = info.lot || 58;
      const gate = [0, lot];
      for (const [x0, z0, x1, z1] of [[-lot, -lot, lot, -lot], [lot, -lot, lot, lot], [lot, lot, -lot, lot], [-lot, lot, -lot, -lot]]) {
        const segs = 16, L = Math.hypot(x1 - x0, z1 - z0), ry = -Math.atan2(z1 - z0, x1 - x0);
        for (let s = 0; s < segs; s++) {
          const mx = lerp(x0, x1, (s + 0.5) / segs), mz = lerp(z0, z1, (s + 0.5) / segs);
          if (Math.hypot(mx - gate[0], mz - gate[1]) < 7) continue;
          hoarding(B, M4(mx, 0.12, mz, ry), L / segs, 0x1c4f8f);
        }
      }
      const cx = rng.pick([-1, 1]) * rng.range(34, 44), cz = rng.pick([-1, 1]) * rng.range(30, 42);
      const crane = buildTowerCrane(B, M4(cx, this._gh(cx, cz), cz), this.mats, rng);
      this.group.add(crane.top);
      this.cranes.push(crane);
      this._block(cx, cz, 5);
      const c2 = this._findSpot(24, 40, 4);
      if (c2) { container(B, M4(c2[0], this._gh(c2[0], c2[1]), c2[1], rng.range(0, TAU)), 0x8b2a1d); this._block(c2[0], c2[1], 5); }
      cityExtras(this, B, SITE_HELPERS, { x: cx, z: cz });
    } else if (id === 'demolition') {
      // blue hoarding round the yard, the gate on the road, the warning signs on it
      const lot = info.lot || 66, gate = [0, lot];
      for (const [x0, z0, x1, z1] of [[-lot, -lot, lot, -lot], [lot, -lot, lot, lot], [lot, lot, -lot, lot], [-lot, lot, -lot, -lot]]) {
        const segs = 18, L = Math.hypot(x1 - x0, z1 - z0), ry = -Math.atan2(z1 - z0, x1 - x0);
        for (let s = 0; s < segs; s++) {
          const mx = lerp(x0, x1, (s + 0.5) / segs), mz = lerp(z0, z1, (s + 0.5) / segs);
          if (Math.hypot(mx - gate[0], mz - gate[1]) < 7) continue;
          hoarding(B, M4(mx, 0.12, mz, ry), L / segs, 0x1c4f8f);
        }
      }
      signBoard(B, M4(9, this._gh(9, lot - 1.5), lot - 1.5, Math.PI), 'DEMOLITION IN PROGRESS · KEEP OUT', this.mats, this.group);
      signBoard(B, M4(-9, this._gh(-9, lot - 1.5), lot - 1.5, Math.PI), 'HARD HATS · HI-VIS · SORT YOUR WASTE', this.mats, this.group);
    } else if (id === 'ireland') irishSite(this, B, SITE_HELPERS);
    else if (id === 'sweden') swedishSite(this, B, SITE_HELPERS);
    else if (id === 'mine') mineSite(this, B, SITE_HELPERS);
    else if (id === 'quarry') {
      const a = (info.ramp || 0) + 2.3;
      const cx = Math.cos(a) * 21, cz = Math.sin(a) * 21;
      const y = this._pad(cx, cz, 14, 6, -a, true, 3);
      crusher(B, M4(cx, y, cz, -a));
      this._block(cx, cz, 9);
      const f = this._findSpot(20, 30, 4);
      if (f) { const ry = rng.range(0, TAU); const yy = this._pad(f[0], f[1], 6, 3, ry, true, 2.5); fuelTank(B, M4(f[0], yy, f[1], ry)); this._fuelAt(M4(f[0], yy, f[1], ry), 2.6); this._block(f[0], f[1], 4); }
      const o = this._findSpot(22, 32, 4);
      if (o) { const ry = faceSpawn(o[0], o[1]); const yy = this._pad(o[0], o[1], 7, 3.5, ry, true, 2.5); siteCabin(B, M4(o[0], yy, o[1], ry), { color: 0xd8dad6 }); this._block(o[0], o[1], 5); }
    } else if (id === 'forest') {
      const cv = info.culvert;
      if (cv) culvert(B, M4(cv.x, cv.y, cv.z, cv.ry), cv.len, rng);
      for (let i = 0; i < 4; i++) {
        const p = this._findSpot(16, 30, 3.5);
        if (p) { logStack(B, M4(p[0], this._gh(p[0], p[1]) - 0.05, p[1], rng.range(0, TAU)), rng, rng.int(9, 14), rng.range(4, 6)); this._block(p[0], p[1], 4); }
      }
      for (let i = 0; i < 16; i++) {
        const p = this._findSpot(9, 32, 1.2);
        if (p) { stump(B, M4(p[0], this._gh(p[0], p[1]), p[1], rng.range(0, TAU)), rng); this._block(p[0], p[1], 1.4); }
      }
      const h = this._findSpot(28, 38, 4);
      if (h) {
        const ry = faceSpawn(h[0], h[1]); const y = this._pad(h[0], h[1], 6, 5, ry, false, 2.5); hut(B, M4(h[0], y, h[1], ry), false); this._block(h[0], h[1], 5);
        // the fuel bowser parked in front of the hut (inside its clearing, so nothing else moves)
        const c = Math.cos(ry), s = Math.sin(ry), lx = -1.3, lz = 3.7;
        const bx = h[0] + lx * c + lz * s, bz = h[1] - lx * s + lz * c;
        let by = 1e9;
        for (const [ax, az] of [[-1.4, -0.8], [2, -0.8], [-1.4, 0.8], [2, 0.8], [0.3, 0]]) by = Math.min(by, this._gh(bx + ax * c + az * s, bz - ax * s + az * c));
        bowser(B, M4(bx, by - 0.02, bz, ry));
        this._fuelAt(M4(bx, by - 0.02, bz, ry));
      }
    } else if (id === 'desert') {
      const a = info.pipeA || 0;
      const ox = Math.cos(a + Math.PI / 2) * 9, oz = Math.sin(a + Math.PI / 2) * 9;
      for (let i = -6; i <= 6; i++) {
        if (Math.abs(i) < 2) continue;
        const x = Math.cos(a) * i * 12.6 + ox, z = Math.sin(a) * i * 12.6 + oz;
        if (!this.t.inside(x, z, 8)) continue;
        if (this.route.length > 1 && polyDist(x, z, this.route) < 8) continue;
        pipeSection(B, M4(x, this._gh(x, z) - 0.08, z, -a), 0.55, 12);
        this._block(x, z, 6.5);
      }
      const f = this._findSpot(24, 36, 4);
      if (f) { const ry = rng.range(0, TAU); const y = this._pad(f[0], f[1], 6, 3, ry, true, 2.5); fuelTank(B, M4(f[0], y, f[1], ry)); this._fuelAt(M4(f[0], y, f[1], ry), 2.6); this._block(f[0], f[1], 4); }
      for (let i = 0; i < 7; i++) {
        const p = this._findSpot(40, 95, 1.5);
        if (p) { deadTree(B, M4(p[0], this._gh(p[0], p[1]), p[1], rng.range(0, TAU)), rng); this._block(p[0], p[1], 1.5); }
      }
    } else if (id === 'winter') {
      const h = this._findSpot(26, 38, 4);
      if (h) { const ry = faceSpawn(h[0], h[1]); const y = this._pad(h[0], h[1], 6, 5, ry, false, 2.5); hut(B, M4(h[0], y, h[1], ry), true); this._block(h[0], h[1], 5); }
      for (let i = 0; i < 30; i++) {
        const a = (i / 30) * TAU, x = sp.x + Math.cos(a) * 44, z = sp.z + Math.sin(a) * 44;
        if (this.t.inside(x, z, 6) && this._gh(x, z) > this.t.waterLevel + 0.2 && (this.route.length < 2 || polyDist(x, z, this.route) > 6)) snowPole(B, M4(x, this._gh(x, z) - 0.1, z));
      }
    } else if (id === 'coast') {
      const shore = info.shore || 40;
      const jx = rng.range(12, 40);
      jetty(B, M4(jx, 0, shore - 6), 42);
      boat(B, M4(jx + 4.2, 0.12, shore + 22, Math.PI / 2 + 0.08), rng.pick([0x2a5d8f, 0xb8322a, 0x2f7a4a]));
      this._block(jx, shore + 10, 6);
      const gx = info.groyne ?? -35;
      lighthouse(B, M4(gx + 4, this._gh(gx + 4, shore + 28) - 0.2, shore + 28));
      const hutCols = [0x2f7fc1, 0xe8c547, 0xd9534f, 0x5cb85c, 0xf0f0f0, 0x9b59b6, 0xf39c12];
      let x = -78;
      for (let i = 0; i < 7; i++, x += 4.2) {
        const z = shore - 16;
        if (!this.t.inside(x, z, 4) || !this._clearOf(x, z, 2)) continue;
        beachHut(B, M4(x, this._gh(x, z) - 0.05, z, 0), hutCols[i]);
        this._block(x, z, 2.5);
      }
    }
    B.build(this.mats, this.group, true);
  }

  _cityBlocks(B) {
    const rng = this.rng, lot = this.info.lot || 58;
    const cols = [0xc9c3b8, 0xa9b0b5, 0xd6cfc2, 0x8f979c, 0xbfae98, 0x9aa3a6, 0xb8b0a4];
    const road0 = lot + 2.6, road1 = lot + 12, m = (road0 + road1) / 2, far = 260, rw = road1 - road0;
    const quad = (cx, cz, w, d) => { const g = new THREE.PlaneGeometry(w, d); g.rotateX(-Math.PI / 2); B.add('asphalt', g, 0xffffff, M4(cx, 0.165, cz), { uvScale: 0.25, dirt: 0, noise: 0 }); };
    // ring road around the lot, avenues out to the horizon along both axes
    quad(0, -m, road1 * 2, rw); quad(0, m, road1 * 2, rw);
    quad(-m, 0, rw, road0 * 2); quad(m, 0, rw, road0 * 2);
    quad(0, -(road1 + far / 2), rw, far); quad(0, road1 + far / 2, rw, far);
    quad(-(road1 + far / 2), 0, far, rw); quad(road1 + far / 2, 0, far, rw);
    const dash = (x, z, ry) => { const g = new THREE.PlaneGeometry(3, 0.15); g.rotateX(-Math.PI / 2); B.add('lamp', g, 0xd8d8cc, M4(x, 0.172, z, ry), { uv: false, dirt: 0, noise: 0 }); };
    for (let s = -road1; s < road1; s += 6) { dash(s, -m, 0); dash(s, m, 0); dash(-m, s, Math.PI / 2); dash(m, s, Math.PI / 2); }
    for (let s = road1 + 2; s < road1 + far; s += 6) for (const sg of [-1, 1]) { dash(0, sg * s, Math.PI / 2); dash(sg * s, 0, 0); }
    for (const sg of [-1, 1]) for (const axis of [0, 1]) {
      const L = road0 * 2 + 0.2;
      const g = new THREE.BoxGeometry(axis ? 2.4 : L, 0.16, axis ? L : 2.4);
      B.add('metal', g, 0xb7b5ae, axis ? M4(sg * (road0 - 1.25), 0.1, 0) : M4(0, 0.1, sg * (road0 - 1.25)), { uvScale: 1, dirt: 0.1 });
    }
    const placeBlock = (x0, z0, x1, z1) => {
      let x = x0;
      while (x < x1 - 8) {
        const w = Math.min(rng.range(14, 24), x1 - x);
        let z = z0;
        while (z < z1 - 8) {
          const d = Math.min(rng.range(14, 22), z1 - z);
          const dist = Math.hypot(x + w / 2, z + d / 2);
          const h = rng.range(12, 30) + (dist < 170 ? rng.range(0, 42) : 0) * (rng.next() < 0.6 ? 1 : 0.3);
          tower(B, M4(x + w / 2, 0.1, z + d / 2, 0), w - 1.5, d - 1.5, h, rng.pick(cols));
          z += d + 0.5;
        }
        x += w + 0.5;
      }
    };
    const g0 = road1 + 3, g1 = road1 + 170;
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const xa = sx > 0 ? g0 + rw : -g1, xb = sx > 0 ? g1 : -g0 - rw, za = sz > 0 ? g0 + rw : -g1, zb = sz > 0 ? g1 : -g0 - rw;
      placeBlock(xa, za, xb, zb);
    }
    for (const side of [0, 1, 2, 3]) {
      for (let k = 0; k < 2; k++) {
        const along0 = k === 0 ? -road1 - rw : rw / 2 + 2, along1 = k === 0 ? -rw / 2 - 2 : road1 + rw;
        for (let s = along0; s < along1 - 6;) {
          const w = Math.min(rng.range(12, 20), along1 - s), d = rng.range(14, 20), h = rng.range(14, 55);
          const along = s + w / 2, out = road1 + 3 + d / 2;
          const [x, z, ry] = [[along, -out, 0], [out, along, Math.PI / 2], [along, out, Math.PI], [-out, along, -Math.PI / 2]][side];
          tower(B, M4(x, 0.1, z, ry), w - 1, d, h, rng.pick(cols));
          s += w + 0.5;
        }
      }
    }
    for (let k = -4; k <= 4; k++) {
      const s = k * 14;
      if (Math.abs(s) < rw) continue;
      for (const [x, z, ry] of [[s, -(road1 + 0.8), 0], [s, road1 + 0.8, Math.PI], [-(road1 + 0.8), s, Math.PI / 2], [road1 + 0.8, s, -Math.PI / 2]]) streetLight(B, M4(x, 0.15, z, ry));
    }
    const carCols = [0xb3261e, 0x2b4c7e, 0xd8d8d2, 0x1d1d1f, 0x6f7477, 0x2e5e3a, 0xc9a227, 0xe0e0e0];
    for (let i = 0; i < 22; i++) {
      const s = rng.range(-road1 + 4, road1 - 4), side = rng.int(0, 3);
      if (Math.abs(s) < rw) continue;
      const off = road1 - 1.4;
      const [x, z, ry] = [[s, -off, 0], [off, s, Math.PI / 2], [s, off, Math.PI], [-off, s, -Math.PI / 2]][side];
      car(B, M4(x, 0.17, z, ry + (rng.next() < 0.5 ? Math.PI : 0)), rng.pick(carCols));
    }
  }

  // ------------------------------------------------------------------ backdrop beyond the terrain
  _backdrop() {
    const t = this.t, map = this.map, nz = this.noise, id = map.id;
    const half = t.half - 0.1;
    const A = 256, rings = [0, 0.002, 0.007, 0.015, 0.026, 0.04, 0.058, 0.08, 0.106, 0.137, 0.173, 0.215, 0.265, 0.325, 0.395, 0.48, 0.58, 0.7, 0.84, 1];
    const Rfar = 1500;
    const pos = [], col = [], uv = [], idx = [];
    const pal = map.palette;
    const base = {
      countryside: [0.3, 0.43, 0.17], city: [0.52, 0.52, 0.5], quarry: [0.36, 0.44, 0.22], forest: [0.2, 0.29, 0.13],
      desert: pal.sand || [0.84, 0.69, 0.48], winter: [0.9, 0.92, 0.95], coast: [0.55, 0.58, 0.32],
      ireland: [0.07, 0.15, 0.03], sweden: [0.07, 0.11, 0.04], mine: [0.36, 0.1, 0.035], demolition: [0.27, 0.33, 0.17],
    }[id] || [0.3, 0.42, 0.18];
    const rockC = pal.rock || [0.5, 0.5, 0.48];
    const hbAt = (x, z, r) => {
      if (id === 'city') return 0.15;
      if (id === 'demolition') return 0.15 + smoothstep(140, 900, r) * 45 * (0.55 + 0.45 * nz.fbm2(x / 420 + 5, z / 420, 3));
      if (id === 'coast') return z < 30 ? 0.8 + Math.max(0, -z - 40) * 0.02 + nz.fbm2(x / 200, z / 200, 3) * 6 + smoothstep(-150, -700, z) * 50 + (z < -40 ? nz.ridged2(x / 40, z / 30, 3) * 4 : 0) : -4 - (z - 30) * 0.05;
      if (id === 'desert') return nz.ridged2(x / 160, z / 110, 4) * 24 + smoothstep(250, 1000, r) * 70 * (0.5 + 0.5 * nz.fbm2(x / 500, z / 500, 2));
      if (id === 'quarry') return 27 + nz.fbm2(x / 180, z / 180, 4) * 16 + smoothstep(300, 1100, r) * 70;
      if (id === 'mine') {
        // the red plain, flat-topped mesas with cliff edges, and the ranges far off
        const m = nz.fbm2(x / 330 + 3, z / 330 - 7, 3);
        return 32 + nz.fbm2(x / 260, z / 260, 3) * 2.5 + smoothstep(0.18, 0.24, m) * (34 + nz.fbm2(x / 90, z / 90, 2) * 4) * smoothstep(260, 420, r)
          + smoothstep(500, 1300, r) * 75 * Math.max(0, nz.ridged2(x / 300, z / 260, 3) - 0.2);
      }
      const far = { winter: 190, forest: 85, ireland: 150, sweden: 70 }[id] ?? 50;
      let hb = nz.fbm2(x / 220, z / 220, 4) * (id === 'ireland' ? 11 : 16) + smoothstep(160, 1000, r) * far * (0.55 + 0.45 * nz.fbm2(x / 420 + 5, z / 420, 3));
      // dry land off the lake (the water plane runs on under everything)
      if (id === 'sweden') hb = Math.max(hb, t.waterLevel + 1.2);
      // the lake runs on past the edge of the site
      const L = this.info.lake;
      if (L) { const d = Math.hypot(x - L.x, z - L.z) / L.r; if (d < 1.35) hb = lerp(hb, t.waterLevel - 2.5, smoothstep(1.35, 0.95, d)); }
      return hb;
    };
    const yAt = (x, z) => {
      const ang = Math.atan2(z, x), dx = Math.cos(ang), dz = Math.sin(ang);
      const rIn = half / Math.max(Math.abs(dx), Math.abs(dz)), r = Math.hypot(x, z);
      const h0 = t.heightAt(clamp(dx * rIn, -half, half), clamp(dz * rIn, -half, half));
      return lerp(h0, hbAt(x, z, r), smoothstep(0, 0.07, (r - rIn) / (Rfar - rIn)));
    };
    const road = this.roadExt ? this._roadProfile(yAt) : null;
    for (let a = 0; a <= A; a++) {
      const ang = (a / A) * TAU;
      const dx = Math.cos(ang), dz = Math.sin(ang);
      const rIn = half / Math.max(Math.abs(dx), Math.abs(dz));
      const ex = clamp(dx * rIn, -half, half), ez = clamp(dz * rIn, -half, half);
      const h0 = t.heightAt(ex, ez);
      for (let k = 0; k < rings.length; k++) {
        const f = rings[k];
        const r = lerp(rIn, Rfar, f);
        const x = dx * r, z = dz * r;
        const hb = hbAt(x, z, r);
        const w = smoothstep(0, 0.07, f);
        let y = lerp(h0, hb, w) - (k === 0 ? 0.3 : 0);
        // the road carries on out of the site: a level way through the hills for it
        if (road && k > 0) { const [d, py] = road.near(x, z); if (d < 26) y = lerp(y, py - 0.1, smoothstep(26, 11, d)); }
        pos.push(x, y, z);
        const shade = 0.85 + 0.18 * nz.fbm2(x / 70, z / 70, 2);
        col.push(base[0] * shade, base[1] * shade, base[2] * shade);
        uv.push(x / 14, z / 14);
      }
    }
    const R = rings.length;
    for (let a = 0; a < A; a++)
      for (let k = 0; k < R - 1; k++) {
        const i0 = a * R + k, i1 = (a + 1) * R + k;
        idx.push(i0, i1, i0 + 1, i1, i1 + 1, i0 + 1);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const nor = g.attributes.normal, c = g.attributes.color, p = g.attributes.position;
    for (let i = 0; i < nor.count; i++) {
      const steep = smoothstep(0.88, 0.7, nor.getY(i));
      let r = c.getX(i), gg = c.getY(i), b = c.getZ(i);
      if (id !== 'winter' && id !== 'city') { r = lerp(r, rockC[0], steep); gg = lerp(gg, rockC[1], steep); b = lerp(b, rockC[2], steep); }
      if (id === 'winter') { const k = steep * (1 - smoothstep(90, 140, p.getY(i))); r = lerp(r, rockC[0] * 0.8, k); gg = lerp(gg, rockC[1] * 0.8, k); b = lerp(b, rockC[2] * 0.8, k); }
      if (id === 'coast' && p.getY(i) < 2.2) { const s = pal.sand; const k = smoothstep(2.2, 1.0, p.getY(i)); r = lerp(r, s[0], k); gg = lerp(gg, s[1], k); b = lerp(b, s[2], k); }
      c.setXYZ(i, r, gg, b);
    }
    const tex = new NoiseField(128, 3, 8, 4, 0.55);
    const pm = new Pixmap(128, 128);
    pm.shade((u, v, o, x, y) => { const n = 0.86 + tex.at(x, y) * 0.3; o[0] = n; o[1] = n; o[2] = n; o[3] = 1; });
    const nt = dataTex(pm, 1, false);
    const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, map: nt }));
    mesh.name = 'backdrop';
    this.group.add(mesh);
    this.backdrop = mesh;
  }

  // the height of the road beyond the site: the backdrop smoothed along it, held to a gentle grade
  _roadProfile(yAt) {
    const t = this.t, P = this.roadExt, n = P.length;
    const S = new Float32Array(n), ins = new Uint8Array(n), raw = new Float32Array(n), prof = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (i) S[i] = S[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
      ins[i] = t.inside(P[i][0], P[i][1], 0.5) ? 1 : 0;
      raw[i] = ins[i] ? t.heightAt(P[i][0], P[i][1]) : yAt(P[i][0], P[i][1]);
    }
    for (let i = 0; i < n; i++) {
      if (ins[i]) { prof[i] = raw[i]; continue; }
      let sum = 0, ws = 0;
      for (let j = 0; j < n; j++) {
        if (ins[j]) continue;
        const d = Math.abs(S[j] - S[i]);
        if (d > 70) continue;
        const w = 1 - d / 71;
        sum += raw[j] * w; ws += w;
      }
      prof[i] = sum / ws;
    }
    let first = -1, last = -1;
    for (let i = 0; i < n; i++) if (ins[i]) { if (first < 0) first = i; last = i; }
    if (first >= 0) {
      for (let i = last + 1; i < n; i++) { const g = (S[i] - S[i - 1]) * 0.05; prof[i] = clamp(prof[i], prof[i - 1] - g, prof[i - 1] + g); }
      for (let i = first - 1; i >= 0; i--) { const g = (S[i + 1] - S[i]) * 0.05; prof[i] = clamp(prof[i], prof[i + 1] - g, prof[i + 1] + g); }
    }
    for (let i = 0; i < n; i++) if (!ins[i]) prof[i] = Math.max(prof[i], t.waterLevel + 0.8);
    const near = (x, z) => {
      let best = 1e18, py = 0;
      for (let i = 0; i < n - 1; i++) {
        const ax = P[i][0], az = P[i][1], bx = P[i + 1][0] - ax, bz = P[i + 1][1] - az;
        const u = clamp(((x - ax) * bx + (z - az) * bz) / (bx * bx + bz * bz || 1), 0, 1);
        const dx = x - ax - bx * u, dz = z - az - bz * u, d = dx * dx + dz * dz;
        if (d < best) { best = d; py = prof[i] + (prof[i + 1] - prof[i]) * u; }
      }
      return [Math.sqrt(best), py];
    };
    return (this.roadProf = { P, S, ins, prof, near });
  }

  // ------------------------------------------------------------------ boulders and outcrops
  _boulders() {
    const id = this.map.id, rng = this.rng;
    const count = { countryside: 10, city: 0, quarry: 34, forest: 26, desert: 18, winter: 30, coast: 16, ireland: 16, sweden: 36, mine: 22 }[id] || 0;
    if (!count) return;
    const geos = [boulderGeometry(rng, 2), boulderGeometry(rng, 2), boulderGeometry(rng, 1)];
    const lists = geos.map(() => []);
    let placed = 0;
    for (let i = 0; i < count * 3 && placed < count; i++) {
      const p = this._findSpot(id === 'quarry' ? 24 : 34, 110, 2, 4);
      if (!p) continue;
      const r = rng.range(0.6, id === 'quarry' || id === 'winter' ? 2.6 : 1.6);
      const y = this._gh(p[0], p[1]) - r * rng.range(0.15, 0.45);
      lists[rng.int(0, geos.length - 1)].push([p[0], y, p[1], r, rng.range(0, TAU)]);
      this._block(p[0], p[1], r + 0.5);
      this.colliders.push({ kind: 'cyl', x: p[0], y: y - r * 0.5, z: p[1], r: r * 0.9, h: r * 1.3 });
      placed++;
    }
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
    geos.forEach((g, gi) => {
      const L = lists[gi];
      if (!L.length) return;
      const nor = g.attributes.normal, n = nor.count, col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const up = nor.getY(i);
        let rc = [1, 1, 1];
        if (id === 'forest') rc = up > 0.4 ? [0.55, 0.75, 0.4] : [0.95, 0.95, 0.92];
        if (id === 'winter' && up > 0.45) { const s = smoothstep(0.45, 0.75, up); rc = [lerp(1, 2.1, s), lerp(1, 2.1, s), lerp(1, 2.2, s)]; }
        col[i * 3] = rc[0]; col[i * 3 + 1] = rc[1]; col[i * 3 + 2] = rc[2];
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const im = new THREE.InstancedMesh(g, this.mats.rock, L.length);
      L.forEach((b, i) => {
        q.setFromEuler(new THREE.Euler(rng.range(-0.2, 0.2), b[4], rng.range(-0.2, 0.2)));
        m.compose(V(b[0], b[1], b[2]), q, V(b[3], b[3], b[3]));
        im.setMatrixAt(i, m);
        const v = rng.range(0.85, 1.1);
        im.setColorAt(i, c.setRGB(v, v, v));
      });
      im.castShadow = true;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      im.name = 'boulders';
      this.group.add(im);
    });
  }

  // ------------------------------------------------------------------ trees
  _trees() {
    const id = this.map.id, t = this.t, nz = this.noise, q = this.quality;
    const cfg = TREES[id] || TREES.countryside;
    if (cfg.desert) return this._shrubs();
    const rng = this.rng;
    const geoms = {}, lists = {};
    const sp = this.info.spawn || { x: 0, z: 0 };
    const qMul = { low: 0.55, medium: 0.85, high: 1, ultra: 1.3 }[q] || 1;
    const nearR = { low: 30, medium: 48, high: 80, ultra: 130 }[q] || 48;
    this.nearR2 = nearR * nearR;
    const addTree = (kind, px, h, pz, H, ry, shade) => {
      const L = lists[kind] || (lists[kind] = []);
      L.push([px, h - 0.1, pz, H, ry, shade]);
      // tagged so a push on the trunk can find its tree (felling.js)
      const r = kind === 'conifer' ? H * 0.017 : kind === 'broad' ? H * 0.03 : 0.9 * H * SPECIES[kind].r[0] * 1.05;
      this.colliders.push({ kind: 'cyl', x: px, y: h - 0.5, z: pz, r, h: H * 0.5, tag: 'tree', ref: { kind, i: L.length - 1 } });
    };
    const spot = (px, pz, clearR) => {
      if (Math.hypot(px - sp.x, pz - sp.z) < clearR) return null;
      const h = t.heightAt(px, pz);
      if (h < t.waterLevel + 0.35) return null;
      if (!this._clearOf(px, pz, 2)) return null;
      // and a clear swathe either side of the road for the lorries
      if (this.route.length > 1 && polyDist(px, pz, this.route) < 9) return null;
      if (cfg.keep && !cfg.keep(px, pz, this.info)) return null;
      return h;
    };
    const step = 3.5;
    let legacyPick = null;
    if (cfg.legacy) {
      // the first forests, laid out exactly as they always were: saves name felled trees by index
      const conifer = !!cfg.conifer, broad = !!cfg.broad;
      if (conifer) geoms.conifer = coniferGeometry(rng, !!this.map.snow);
      if (broad) geoms.broad = broadleafGeometry(rng);
      legacyPick = (x, z) => (conifer && broad ? (nz.fbm2(x / 60 + 3, z / 60, 2) > -0.1 ? 'conifer' : 'broad') : conifer ? 'conifer' : 'broad');
      const density = cfg.density * qMul;
      for (let z = -t.half + 2; z < t.half - 2; z += step)
        for (let x = -t.half + 2; x < t.half - 2; x += step) {
          const px = x + rng.range(-1.4, 1.4), pz = z + rng.range(-1.4, 1.4);
          if (Math.hypot(px - sp.x, pz - sp.z) < cfg.clearR) continue;
          const clump = clamp(0.5 + 1.1 * nz.fbm2(px / 45, pz / 45, 3), 0, 1.6);
          if (rng.next() > density * step * step * clump) continue;
          const h = spot(px, pz, cfg.clearR);
          if (h === null) continue;
          const kind = legacyPick(px, pz);
          const H = kind === 'conifer' ? rng.range(10, 20) : rng.range(8, 14);
          addTree(kind, px, h, pz, H, rng.range(0, TAU), rng.range(0.85, 1.12));
        }
      if (id === 'city') {
        const lot = this.info.lot || 58, mm = lot + 12.6;
        lists.broad = lists.broad || [];
        for (let s = -lot + 4; s < lot - 2; s += 12) for (const [x, z] of [[s, -mm], [s, mm], [-mm, s], [mm, s]]) {
          if (Math.abs(s) < 6) continue;
          lists.broad.push([x, 0.15, z, rng.range(7, 10), rng.range(0, TAU), 1]);
        }
      }
    }
    // the other species: their own random stream, so the first forests stay as they were
    const rng2 = new RNG(this.seed + ':trees2:' + id);
    const mix = cfg.mix || [];
    const total = mix.reduce((s, m) => s + m[1], 0) || 1;
    const pick = (x, z) => {
      // species grow in patches: a slow noise field picks from the mix
      let v = clamp(0.5 + 0.9 * nz.fbm2(x / 70 + 11, z / 70 - 4, 2), 0, 0.999) * total;
      for (const [k, w] of mix) { if (v < w) return k; v -= w; }
      return mix.length ? mix[mix.length - 1][0] : null;
    };
    for (const [k] of mix) if (!geoms[k]) geoms[k] = this._speciesGeometry(k, rng2);
    if (mix.length && cfg.mixDensity) {
      const taken = new Set();
      for (const k in lists) for (const p of lists[k]) taken.add(Math.floor(p[0] / 3) + ',' + Math.floor(p[2] / 3));
      const near = (x, z) => { const i = Math.floor(x / 3), j = Math.floor(z / 3); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (taken.has(i + a + ',' + (j + b))) return true; return false; };
      const density = cfg.mixDensity * qMul;
      for (let z = -t.half + 2; z < t.half - 2; z += step)
        for (let x = -t.half + 2; x < t.half - 2; x += step) {
          const px = x + rng2.range(-1.4, 1.4), pz = z + rng2.range(-1.4, 1.4);
          const clump = clamp(0.5 + 1.1 * nz.fbm2(px / 45 + 7, pz / 45 - 2, 3), 0, 1.6);
          if (rng2.next() > density * step * step * clump) continue;
          if (near(px, pz)) continue;
          const h = spot(px, pz, cfg.mixClearR ?? cfg.clearR);
          if (h === null) continue;
          const kind = pick(px, pz);
          const S = SPECIES[kind];
          addTree(kind, px, h, pz, rng2.range(S.H[0], S.H[1]), rng2.range(0, TAU), rng2.range(0.85, 1.12));
          taken.add(Math.floor(px / 3) + ',' + Math.floor(pz / 3));
        }
    }
    // planted rows (Irish hedgerow ash, Swedish avenues...)
    if (this._rowTrees) for (const [kind, x, z, H] of this._rowTrees) {
      if (!geoms[kind]) geoms[kind] = this._speciesGeometry(kind, rng2);
      const h = t.heightAt(x, z);
      if (h < t.waterLevel + 0.2) continue;
      addTree(kind, x, h, z, H, rng2.range(0, TAU), rng2.range(0.88, 1.1));
    }
    for (const kind of Object.keys(geoms)) {
      const L = lists[kind] || [];
      const g = geoms[kind];
      g.foliage.computeBoundingBox(); g.trunk.computeBoundingBox();
      const bb = g.foliage.boundingBox.clone().union(g.trunk.boundingBox);
      const box = { hw: Math.max(-bb.min.x, bb.max.x, -bb.min.z, bb.max.z) * 0.92, y0: Math.min(0, bb.min.y), y1: bb.max.y };
      const fmat = this._folMat(kind);
      const impTex = this._bakeImpostor(g, fmat, box, SPECIES[kind].fol === 'needle' && !!this.map.snow);
      const impMat = foliageMaterial(impTex, { noFlip: true, alphaTest: 0.35 });
      impMat.vertexColors = false;
      const impGeo = impostorGeometry(box);
      if (L.length) {
        const grp = { kind, n: L.length, mats: new Float32Array(L.length * 16), cols: new Float32Array(L.length * 3), x: new Float32Array(L.length), z: new Float32Array(L.length),
          y: new Float32Array(L.length), h: new Float32Array(L.length), ry: new Float32Array(L.length), hidden: new Uint8Array(L.length), geo: g };
        const m = new THREE.Matrix4(), qq = new THREE.Quaternion();
        L.forEach((p, i) => {
          m.compose(V(p[0], p[1], p[2]), qq.setFromAxisAngle(V(0, 1, 0), p[4]), V(p[3] * 0.9, p[3], p[3] * 0.9));
          m.toArray(grp.mats, i * 16);
          const v = p[5];
          grp.cols[i * 3] = v * (kind === 'conifer' ? 0.96 : 1.02); grp.cols[i * 3 + 1] = v; grp.cols[i * 3 + 2] = v * 0.95;
          grp.x[i] = p[0]; grp.z[i] = p[2]; grp.y[i] = p[1]; grp.h[i] = p[3]; grp.ry[i] = p[4];
        });
        grp.trunk = new THREE.InstancedMesh(g.trunk, this.mats.trunk, L.length);
        grp.fol = new THREE.InstancedMesh(g.foliage, fmat, L.length);
        grp.imp = new THREE.InstancedMesh(impGeo, impMat, L.length);
        grp.fol.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(L.length * 3), 3);
        grp.imp.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(L.length * 3), 3);
        for (const im of [grp.trunk, grp.fol]) { im.castShadow = true; im.receiveShadow = true; }
        for (const im of [grp.trunk, grp.fol, grp.imp]) { im.name = 'trees-' + kind; this.group.add(im); }
        this.treeGroups.push(grp);
      }
      if (id === 'city') continue;
      if (cfg.legacy && (kind === 'conifer' || kind === 'broad')) this._backdropTrees(kind, impGeo, impMat, { pick: legacyPick, total: cfg.backdrop, rng, kind });
      else if (!cfg.legacy) this._backdropTrees(kind, impGeo, impMat, { pick, total: cfg.backdrop, rng: rng2, kind });
    }
    this._hedges();
    this._partition(sp.x, sp.z);
  }

  _speciesGeometry(kind, rng) {
    if (kind === 'conifer') return coniferGeometry(rng, !!this.map.snow);
    if (kind === 'broad') return broadleafGeometry(rng);
    if (kind === 'birch') return birchGeometry(rng);
    if (kind === 'pine') return pineGeometry(rng, !!this.map.snow);
    return eucGeometry(rng);
  }

  // the foliage material of a species (the extra leaf textures are only painted when a map has them)
  _folMat(kind) {
    const key = SPECIES[kind].fol, m = this.mats;
    if (!m[key]) {
      const cols = key === 'leafBirch' ? [[0.33, 0.47, 0.13], [0.42, 0.55, 0.18], [0.27, 0.41, 0.11]] : [[0.36, 0.43, 0.31], [0.44, 0.5, 0.37], [0.3, 0.36, 0.27]];
      m[key] = foliageMaterial(leafTexture(256, key === 'leafBirch' ? 43 : 47, cols, false), { noFlip: true });
    }
    return m[key];
  }

  _bakeImpostor(g, fmat, box, snow) {
    const renderer = this.renderer;
    const W = this.quality === 'low' ? 128 : this.quality === 'ultra' ? 512 : 256;
    const H = Math.max(16, Math.round((W * (box.y1 - box.y0)) / (box.hw * 2) / 16) * 16);
    const rt = new THREE.WebGLRenderTarget(W, H, { depthBuffer: true });
    rt.texture.colorSpace = THREE.SRGBColorSpace;
    rt.texture.generateMipmaps = true;
    rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
    rt.texture.magFilter = THREE.LinearFilter;
    this._rts = this._rts || [];
    this._rts.push(rt);
    if (!renderer) return rt.texture;
    const cam = new THREE.OrthographicCamera(-box.hw, box.hw, box.y1, box.y0, -10, 10);
    cam.position.set(0, 0, 5);
    cam.lookAt(0, 0, 0);
    const sc = new THREE.Scene();
    const bf = foliageMaterial(fmat.map, { basic: true, snow, alphaTest: 0.4 });
    const bt = new THREE.MeshBasicMaterial({ map: this.mats.trunk.map, vertexColors: true });
    bf.color.setScalar(0.92);
    sc.add(new THREE.Mesh(g.trunk, bt), new THREE.Mesh(g.foliage, bf));
    const prevT = renderer.getRenderTarget(), prevC = renderer.getClearColor(new THREE.Color()), prevA = renderer.getClearAlpha();
    const prevSh = renderer.shadowMap.enabled;
    renderer.shadowMap.enabled = false;
    renderer.setRenderTarget(rt);
    // clear to the foliage colour with zero alpha so mip-mapped edges do not halo
    renderer.setClearColor(fmat === this.mats.needle ? 0x1e3020 : 0x2f4a1c, 0);
    renderer.clear(true, true, true);
    renderer.render(sc, cam);
    renderer.setRenderTarget(prevT);
    renderer.setClearColor(prevC, prevA);
    renderer.shadowMap.enabled = prevSh;
    bf.dispose(); bt.dispose();
    return rt.texture;
  }

  _backdropTrees(kind, impGeo, impMat, o) {
    const id = this.map.id, rng = o.rng, nz = this.noise, t = this.t;
    const total = (o.total || 600) * ({ low: 0.45, medium: 0.8, high: 1, ultra: 1.4 }[this.quality] || 1);
    const ray = new THREE.Raycaster();
    const mesh = this.backdrop;
    mesh.updateMatrixWorld();
    const O = V(), dwn = V(0, -1, 0);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion();
    const list = [];
    const S = SPECIES[kind];
    for (let i = 0; i < total; i++) {
      const a = rng.range(0, TAU), r = t.half * 1.42 + Math.pow(rng.next(), 1.5) * 520;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (Math.max(Math.abs(x), Math.abs(z)) < t.half + 3) continue;
      if (id === 'coast' && z > -8) continue;
      const clump = nz.fbm2(x / 80, z / 80, 3);
      if (clump < (id === 'forest' ? -0.45 : id === 'winter' || id === 'sweden' ? -0.1 : id === 'mine' ? 0.35 : 0.05)) continue;
      if (o.pick(x, z) !== kind) continue;
      if (this._backdropKeep && !this._backdropKeep(x, z)) continue;
      ray.set(O.set(x, 800, z), dwn);
      const hit = ray.intersectObject(mesh, false)[0];
      if (!hit) continue;
      if (hit.face && hit.face.normal.y < 0.75) continue;
      if (id === 'winter' && hit.point.y > 110) continue;
      if (hit.point.y < (this.backdropWater ?? -1e9) + 0.5) continue;
      const H = kind === 'conifer' ? rng.range(11, 21) : kind === 'broad' ? rng.range(9, 15) : rng.range(S.H[0] + 1, S.H[1] + 1);
      m.compose(V(x, hit.point.y - 0.4, z), q.setFromAxisAngle(V(0, 1, 0), rng.range(0, TAU)), V(H * 0.9, H, H * 0.9));
      list.push(m.clone());
    }
    if (!list.length) return;
    const im = new THREE.InstancedMesh(impGeo, impMat, list.length);
    list.forEach((mm, i) => im.setMatrixAt(i, mm));
    const c = new THREE.Color();
    for (let i = 0; i < list.length; i++) { const v = rng.range(0.8, 1.05); im.setColorAt(i, c.setRGB(v, v, v * 0.96)); }
    im.computeBoundingSphere();
    im.name = 'backdrop-trees';
    this.group.add(im);
  }

  _hedges() {
    const id = this.map.id;
    if (id !== 'countryside' && id !== 'coast' && !this._hedgeList) return;
    const rng = this.rng, t = this.t, sp = this.info.spawn || { x: 0, z: 0 };
    const geo = bushGeometry(rng);
    const list = this._hedgeList || [];
    const lines = this._hedgeList ? 0 : id === 'countryside' ? 6 : 3;
    for (let l = 0; l < lines; l++) {
      const a = rng.range(0, TAU), d = rng.range(58, 92);
      const cx = sp.x + Math.cos(a) * d, cz = sp.z + Math.sin(a) * d;
      const dir = a + Math.PI / 2 + rng.range(-0.4, 0.4);
      const len = rng.range(30, 80);
      for (let s = -len / 2; s < len / 2; s += rng.range(1.3, 1.9)) {
        const x = cx + Math.cos(dir) * s + rng.range(-0.3, 0.3), z = cz + Math.sin(dir) * s + rng.range(-0.3, 0.3);
        if (!t.inside(x, z, 1)) continue;
        if (Math.hypot(x - sp.x, z - sp.z) < 54) continue;
        const h = t.heightAt(x, z);
        if (h < t.waterLevel + 0.3 || !this._clearOf(x, z, 1)) continue;
        if (id === 'coast' && z > -6) continue;
        list.push([x, h - 0.15, z, rng.range(1.6, 2.6), rng.range(0, TAU)]);
      }
    }
    if (!list.length) return;
    const im = new THREE.InstancedMesh(geo, this.mats.leaf, list.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
    list.forEach((b, i) => {
      m.compose(V(b[0], b[1], b[2]), q.setFromAxisAngle(V(0, 1, 0), b[4]), V(b[3] * 0.9, b[3], b[3] * 0.9));
      im.setMatrixAt(i, m);
      const v = rng.range(0.85, 1.1);
      im.setColorAt(i, c.setRGB(v * 0.95, v, v * 0.9));
      this.colliders.push({ kind: 'cyl', x: b[0], y: b[1], z: b[2], r: b[3] * 0.45, h: b[3] * 0.8 });
    });
    im.castShadow = true;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    im.name = 'hedges';
    this.group.add(im);
  }

  _shrubs() {
    const t = this.t, rng = this.rng, sp = this.info.spawn || { x: 0, z: 0 };
    const parts = [];
    for (let b = 0; b < 16; b++) {
      const a = rng.range(0, TAU), el = rng.range(0.2, 1.25);
      parts.push(paint(cylBetween(V(0, 0, 0), V(Math.cos(a) * Math.cos(el) * 0.5, Math.sin(el) * 0.5, Math.sin(a) * Math.cos(el) * 0.5), 0.014, 4, 0.004), 0x7a6448, { noise: 0.1 }));
    }
    const geo = merge(parts);
    const L = [];
    for (let i = 0; i < 320; i++) {
      const x = rng.range(-t.half + 4, t.half - 4), z = rng.range(-t.half + 4, t.half - 4);
      if (Math.hypot(x - sp.x, z - sp.z) < 28 || !this._clearOf(x, z, 1)) continue;
      L.push([x, t.heightAt(x, z) - 0.05, z, rng.range(0.6, 1.6)]);
    }
    const im = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }), L.length);
    const m = new THREE.Matrix4();
    L.forEach((p, i) => { m.compose(V(p[0], p[1], p[2]), new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), rng.range(0, TAU)), V(p[3], p[3], p[3])); im.setMatrixAt(i, m); });
    im.castShadow = true;
    im.name = 'shrubs';
    this.group.add(im);
  }

  // split trees into full-detail instances near the camera and impostors further out
  _partition(cx, cz) {
    this._lastPart = [cx, cz];
    const R2 = this.nearR2;
    for (const g of this.treeGroups) {
      const tA = g.trunk.instanceMatrix.array, fA = g.fol.instanceMatrix.array, iA = g.imp.instanceMatrix.array;
      const fC = g.fol.instanceColor.array, iC = g.imp.instanceColor.array;
      let a = 0, b = 0;
      for (let i = 0; i < g.n; i++) {
        if (g.hidden[i]) continue; // felled, or drawn on its own while it is being pushed
        const dx = g.x[i] - cx, dz = g.z[i] - cz;
        if (dx * dx + dz * dz < R2) {
          for (let k = 0; k < 16; k++) { const v = g.mats[i * 16 + k]; tA[a * 16 + k] = v; fA[a * 16 + k] = v; }
          fC[a * 3] = g.cols[i * 3]; fC[a * 3 + 1] = g.cols[i * 3 + 1]; fC[a * 3 + 2] = g.cols[i * 3 + 2];
          a++;
        } else {
          for (let k = 0; k < 16; k++) iA[b * 16 + k] = g.mats[i * 16 + k];
          iC[b * 3] = g.cols[i * 3]; iC[b * 3 + 1] = g.cols[i * 3 + 1]; iC[b * 3 + 2] = g.cols[i * 3 + 2];
          b++;
        }
      }
      g.trunk.count = a; g.fol.count = a; g.imp.count = b;
      for (const im of [g.trunk, g.fol, g.imp]) {
        im.instanceMatrix.needsUpdate = true;
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
        im.visible = im.count > 0;
        if (im.count) im.computeBoundingSphere();
      }
    }
  }

  // take one tree out of (or put it back into) the instanced forest
  setTreeHidden(kind, i, hidden) {
    const g = this.treeGroups.find((t) => t.kind === kind);
    if (!g || !!g.hidden[i] === !!hidden) return;
    g.hidden[i] = hidden ? 1 : 0;
    if (this._lastPart) this._partition(this._lastPart[0], this._lastPart[1]);
  }

  update(dt, camPos, obstacles) {
    this.time += dt;
    if (this.traffic) this.traffic.update(dt, obstacles);
    if (camPos && this._lastPart) {
      const dx = camPos.x - this._lastPart[0], dz = camPos.z - this._lastPart[1];
      if (dx * dx + dz * dz > 25) this._partition(camPos.x, camPos.z);
    }
    for (const c of this.cranes) {
      const ph = this.time * 0.05 + c.phase;
      c.top.rotation.y += Math.sin(ph) * 0.05 * dt;
      const tr = 10 + (Math.sin(ph * 1.3) * 0.5 + 0.5) * (c.J - 14);
      c.trolley.position.set(0, 0.2, -tr);
      const drop = 6 + (Math.sin(ph * 2.1 + 1) * 0.5 + 0.5) * (c.H - 12);
      c.hook.position.y = -drop;
      c.cable.scale.y = drop;
      c.cable.position.y = -drop / 2 + 0.5;
    }
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    for (const rt of this._rts || []) rt.dispose();
    if (this._spinMat) this._spinMat.dispose();
  }
}

// the Scenery module's own builders, lent to the per-site code in sites.js
const SITE_HELPERS = { polyDist, Batch, siteCabin, container, portaloo, bowser, crusher, fuelTank, jetty, boat, signBoard };
