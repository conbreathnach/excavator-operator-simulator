// Pouring soil. Material that runs over a bucket lip is followed as a chain of small parcels, each
// thrown off the lip with the lip's own velocity and falling under gravity. A ribbon drawn through
// each chain makes the falling curtain: its texture travels with the soil, so the streaks run
// downwards, and it tears into clumps and strings the further it falls. Every parcel drops its
// share of the volume where it lands (a lorry body takes it first), so the heap grows under the
// stream, with a puff of dust and a few clods kicked out where it hits.
import * as THREE from 'three';
import { TileNoise } from '../core/rng.js';

const MAXP = 420; // parcels in flight, all streams together
const G = 9.81;
const VSCALE = 2.6; // texture repeats per second of flow
const _UP = new THREE.Vector3(0, 1, 0);
const _ca = [0, 0, 0];
// the parcel's soil colour (it is lifted to match the heap's texture: take that back off)
const _colArr = (p) => { _ca[0] = p.r / 1.3; _ca[1] = p.g / 1.3; _ca[2] = p.b / 1.3; return _ca; };
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _e = new THREE.Vector3(), _n = new THREE.Vector3(), _t = new THREE.Vector3();

// streaky, clumpy curtain texture: rgb grain around 0.9 (linear, so the soil colour comes
// through as it is), alpha = how dense the soil is there
function streamTexture() {
  const W = 128, H = 512;
  const n1 = new TileNoise(71), n2 = new TileNoise(72), n3 = new TileNoise(73), n4 = new TileNoise(74);
  const data = new Uint8Array(W * H * 4);
  const fbm = (n, u, v, fx, fy, oct) => {
    let s = 0, a = 1, nn = 0;
    for (let o = 0; o < oct; o++) { s += n.noise(u * fx, v * fy, fx, fy) * a; nn += a; a *= 0.5; fx *= 2; fy *= 2; }
    return s / nn;
  };
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const u = x / W, v = y / H;
      // clumps a little longer than wide, strings running down the curtain, a crumbly fringe
      const clump = fbm(n1, u, v, 6, 10, 4);
      const string = fbm(n2, u, v, 18, 4, 3);
      const crumb = fbm(n4, u, v, 40, 80, 2);
      const dens = 0.5 + clump * 0.6 + string * 0.3 + crumb * 0.18;
      const grain = fbm(n3, u, v, 32, 128, 2);
      const streak = fbm(n3, u + 0.37, v, 24, 2, 2);
      // lumps catch the light on top and shade underneath; dark streaks of damper soil
      let c = 0.86 + grain * 0.4 + streak * 0.25 - (dens - 0.5) * 0.35 + clump * 0.2;
      const o = (y * W + x) * 4;
      if (rnd() < 0.012) c = 1.25 + rnd() * 0.35; // grit and small stones catching the light
      else if (rnd() < 0.02) c *= 0.6;
      data[o] = data[o + 1] = data[o + 2] = Math.max(0, Math.min(255, c * 0.8 * 255));
      data[o + 3] = Math.max(0, Math.min(255, dens * 255));
    }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// aBrk.x: density the soil must have to show (rises as the curtain tears up), aBrk.y: opacity
// Under the water it can't be seen (the water is drawn first): cut off at the surface.
function patch(sh, uWater) {
  sh.uniforms.uWaterY = uWater;
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec2 aBrk;\nvarying vec2 vBrk;\nvarying float vWY;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBrk = aBrk;\nvWY = (modelMatrix * vec4(transformed, 1.0)).y;');
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vBrk;\nvarying float vWY;\nuniform float uWaterY;')
    .replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
      if (vWY < uWaterY) discard;
      {
        float ed = smoothstep(0.0, 0.22, vMapUv.x) * smoothstep(1.0, 0.78, vMapUv.x);
        float dens = sampledDiffuseColor.a - (1.0 - ed) * 0.45;
        diffuseColor.a = smoothstep(vBrk.x - 0.025, vBrk.x + 0.025, dens) * vBrk.y;
      }`);
}

export class SoilStream {
  constructor(scene, terrain, particles, dust) {
    this.t = terrain;
    this.P = particles; // clods kicked out (and rubble, which falls as lumps rather than a curtain)
    this.dust = dust;
    this.receivers = particles ? particles.receivers : [];
    this.colors = particles ? particles.colors : null;
    this.pool = [];
    for (let i = 0; i < MAXP; i++) this.pool.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ax: 1, ay: 0, az: 0, w: 1, d: 0.1, vol: [0, 0, 0, 0], age: 0, vc: 0, r: 0, g: 0, b: 0, lump: 0, landed: false });
    this.strands = [];
    this.bySrc = new Map();
    this.step = 1;
    this.time = 0;
    this.inFlight = 0; // m^3
    this.flow = 0; // m^3/s landing just now (sound)
    this._landed = 0;
    this.dry = 1; // less dust off wet soil
    // water (setWater): soil going in splashes, sinks slowly and stirs up mud
    this.fx = null;
    this.wl = -1e9;
    this._uWater = { value: -1e9 };
    // ribbon buffers: 2 layers of 2 vertices per parcel
    const NV = MAXP * 4;
    this.pos = new Float32Array(NV * 3);
    this.nor = new Float32Array(NV * 3);
    this.col = new Float32Array(NV * 3);
    this.uv = new Float32Array(NV * 2);
    this.brk = new Float32Array(NV * 2);
    this.idx = new Uint16Array(MAXP * 12);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aBrk', new THREE.BufferAttribute(this.brk, 2).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(this.idx, 1).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    this.geo = g;
    const tex = streamTexture();
    const mat = new THREE.MeshLambertMaterial({ map: tex, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, alphaTest: 0.02 });
    mat.onBeforeCompile = (sh) => patch(sh, this._uWater);
    mat.customProgramCacheKey = () => 'soilstream';
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    // drawn after the water (4) but before the cab glass and the rain on it
    this.mesh.renderOrder = 4.5;
    this.mesh.castShadow = true;
    this.mesh.visible = false;
    // its shadow: the texture's clumps without the tearing up (close enough, and cheap)
    this.mesh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: tex, alphaTest: 0.55 });
    scene.add(this.mesh);
  }

  // Pour `vols` (m^3 by type) this step from the lip centre (x, y, z) with velocity v; the curtain is
  // `width` wide along the lip axis `ax` and `thick` deep. `src` keeps a continuous pour in one curtain.
  pour(src, x, y, z, vx, vy, vz, axis, width, thick, vols, lump = 0) {
    let s = this.bySrc.get(src);
    if (!s || s.last < this.step - 1 || !this.strands.includes(s)) {
      s = { src, last: 0, ps: [], fed: true };
      this.strands.push(s);
      this.bySrc.set(src, s);
    }
    s.last = this.step;
    let vtot = 0;
    for (let i = 0; i < 4; i++) vtot += vols[i];
    const p = this.pool.pop();
    if (!p) {
      // everything in flight already: straight onto the ground below
      for (let i = 0; i < 4; i++) if (vols[i] > 0 && this.t.inside(x, z, 1)) this.t.deposit(x, z, vols[i], i, 0.3);
      return;
    }
    p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz;
    p.ax = axis.x; p.ay = axis.y; p.az = axis.z;
    p.w = width; p.d = thick;
    for (let i = 0; i < 4; i++) p.vol[i] = vols[i];
    p.age = 0; p.vc = this.time * VSCALE; p.lump = lump; p.landed = false;
    const cols = this.colors;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < 4; i++) {
      const c = cols ? cols[i] || cols[0] : [0.3, 0.22, 0.14], k = vtot > 0 ? vols[i] / vtot : i === 0 ? 1 : 0;
      r += c[0] * k; g += c[1] * k; b += c[2] * k;
    }
    // the texture is a grain pattern averaging 0.72: lift the (linear) soil colour to match the heap
    p.r = r * 1.3; p.g = g * 1.3; p.b = b * 1.3;
    s.ps.push(p);
    this.inFlight += vtot;
  }

  _release(p) { this.pool.push(p); }

  // fx: WaterFx (gfx/waterfx.js), or null for a site without water
  setWater(fx) {
    this.fx = fx && fx.on ? fx : null;
    this.wl = this.fx ? fx.wl : -1e9;
    this._uWater.value = this.wl;
  }

  // caught: a receiver (lorry body) has already taken the volume
  _land(p, h, caught) {
    const t = this.t;
    let v = 0;
    for (let i = 0; i < 4; i++) v += p.vol[i];
    p.landed = true;
    p.y = h;
    p.vx = p.vy = p.vz = 0;
    if (v <= 0) return;
    this.inFlight -= v;
    this._landed += v;
    if (!caught && t.inside(p.x, p.z, 1)) {
      // spread along the curtain: a wide pour lays a long heap, a trickle a small cone
      const n = p.w > 0.45 ? 3 : 1, rad = Math.max(0.22, Math.min(0.42, p.w * 0.28));
      for (let k = 0; k < n; k++) {
        const o = n === 1 ? 0 : (k - 1) * p.w * 0.3;
        const x = p.x + p.ax * o, z = p.z + p.az * o;
        if (!t.inside(x, z, 1)) continue;
        for (let i = 0; i < 4; i++) if (p.vol[i] > 0) t.deposit(x, z, p.vol[i] / n, i, rad);
      }
    }
    for (let i = 0; i < 4; i++) p.vol[i] = 0;
    // on the bed of a pond it just settles (it splashed going in)
    if (h < this.wl - 0.03) return;
    // where it hits: dust off dry soil, a few clods thrown out
    const D = this.dust;
    if (D && Math.random() < Math.min(0.6, v * 9) * this.dry) D.puff(p.x + (Math.random() - 0.5) * p.w * 0.6, h + 0.1, p.z + (Math.random() - 0.5) * p.w * 0.6, 0.5 + p.w * 0.5 + Math.min(1, v * 20), 0.32, 0.5);
    const P = this.P;
    if (P && Math.random() < Math.min(0.9, v * 30)) {
      const o = (Math.random() - 0.5) * p.w;
      const a = Math.random() * Math.PI * 2, sp = 0.6 + Math.random() * 1.2;
      _c.set(p.x + p.ax * o, h + 0.05, p.z + p.az * o);
      _e.set(Math.cos(a) * sp, 0.8 + Math.random() * 1.4, Math.sin(a) * sp);
      P.emit(_c, _e, 0, 0, 1, 0.04, { color: [p.r * 0.7, p.g * 0.7, p.b * 0.7], size: 0.014 + Math.random() * 0.022 });
    }
  }

  update(dt) {
    const t = this.t, R = this.receivers;
    this.time += dt;
    this._landed = 0;
    const keep = [];
    for (const s of this.strands) {
      s.fed = s.last === this.step;
      const ps = s.ps;
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i];
        if (p.landed) continue;
        p.age += dt;
        const wet = p.y < this.wl;
        if (wet) {
          // in the water it soon slows to a sinking cloud
          const k = Math.min(1, dt * 5);
          p.vx -= p.vx * k; p.vz -= p.vz * k;
          p.vy += (-1.1 - p.vy) * k;
        } else {
          p.vy -= G * dt;
          const dr = 1 - 0.12 * dt;
          p.vx *= dr; p.vz *= dr;
        }
        const y0 = p.y;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        if (!wet && p.y < this.wl && y0 >= this.wl && this.fx && t.inside(p.x, p.z, 1)) {
          let v = 0;
          for (let k = 0; k < 4; k++) v += p.vol[k];
          this.fx.soil(p.x, p.z, v, p.vy, p.w, _colArr(p));
        }
        // the curtain thins as it speeds up and spreads a little sideways
        p.d = Math.max(0.03, p.d * (1 - 0.35 * dt));
        p.w *= 1 + 0.06 * dt;
        // a lorry body takes it as it drops below the top of the heap in it
        let caught = false;
        for (const r of R) {
          for (let k = 0; k < 4; k++) {
            if (p.vol[k] <= 0) continue;
            if (!r.catch(p.x, p.y, p.z, p.vol[k], k)) break;
            caught = true;
          }
          if (caught) break;
        }
        if (caught) { this._land(p, p.y, true); continue; }
        if (!t.inside(p.x, p.z, 1)) { this._land(p, p.y, true); continue; }
        const h = t.heightAt(p.x, p.z);
        if (p.y <= h) this._land(p, h, false);
      }
      // a parcel that has landed is only kept as the foot of its curtain
      while (ps.length >= 2 && ps[0].landed && ps[1].landed) this._release(ps.shift());
      // one that came down before an older one (thrown further out): split the curtain there
      for (let i = 1; i < ps.length; i++) {
        if (!ps[i].landed) continue;
        const older = ps.splice(0, i);
        keep.push({ src: null, last: 0, ps: older, fed: false });
        i = 0;
      }
      const airborne = ps.some((p) => !p.landed);
      if (!airborne && !s.fed) { for (const p of ps) this._release(p); ps.length = 0; if (this.bySrc.get(s.src) === s) this.bySrc.delete(s.src); continue; }
      keep.push(s);
    }
    // detached pieces with nothing left in the air go too
    this.strands = keep.filter((s) => {
      if (s.fed || s.ps.some((p) => !p.landed)) return true;
      for (const p of s.ps) this._release(p);
      if (s.src && this.bySrc.get(s.src) === s) this.bySrc.delete(s.src);
      return false;
    });
    this.flow += (this._landed / Math.max(dt, 1e-3) - this.flow) * Math.min(1, dt * 8);
    this.step++;
  }

  // drop everything in the air where it is (machine moved, game saved)
  settle() {
    for (const s of this.strands) for (const p of s.ps) {
      if (!p.landed) this._land(p, this.t.heightAt(p.x, p.z), null);
      this._release(p);
    }
    this.strands = [];
    this.bySrc.clear();
    this.inFlight = 0;
  }

  // Build the ribbons. Right at the lip a curtain is the sheet sliding off it, lying along the lip;
  // further down each ribbon turns to face the camera about the line of the stream, as wide as the
  // falling soil looks from there. Two layers, a little apart and with their clumps out of step,
  // give it some depth.
  sync(camera, sunDir = null) {
    const cp = camera.position;
    const sun = sunDir || _UP;
    let v = 0, ii = 0;
    const pos = this.pos, nor = this.nor, col = this.col, uv = this.uv, brk = this.brk, idx = this.idx;
    for (const s of this.strands) {
      const ps = s.ps, n = ps.length;
      if (n < 2) continue;
      for (let layer = 0; layer < 2; layer++) {
        const v0 = v;
        for (let i = 0; i < n; i++) {
          const p = ps[i];
          // tangent from the neighbours (the velocity is zero once landed)
          const pa = ps[Math.max(0, i - 1)], pb = ps[Math.min(n - 1, i + 1)];
          _t.set(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
          if (_t.lengthSq() < 1e-10) _t.set(0, 1, 0);
          _t.normalize();
          _e.set(p.x - cp.x, p.y - cp.y, p.z - cp.z).normalize();
          _a.set(p.ax, p.ay, p.az);
          _b.crossVectors(_t, _e);
          if (_b.lengthSq() < 1e-8) _b.copy(_a);
          _b.normalize();
          // the texture runs the same way across the curtain whichever side it is seen from
          const flip = _b.dot(_a) < 0;
          // the sheet's normal, and the half-width the soil shows from here
          _n.crossVectors(_a, _t);
          if (_n.lengthSq() < 1e-8) _n.copy(_e).negate();
          _n.normalize();
          let hw = 0.5 * (p.w * Math.abs(_b.dot(_a)) + p.d * Math.abs(_b.dot(_n)) + 0.02);
          // fresh off the lip: lie along the lip itself
          const k = Math.min(1, p.age / 0.18);
          if (k < 1 && s.fed) {
            const sg = flip ? -1 : 1;
            _b.multiplyScalar(k).addScaledVector(_a, sg * (1 - k)).normalize();
            hw = hw * k + p.w * 0.5 * (1 - k);
          }
          if (layer) hw *= 0.82;
          // a porous curtain lets the light through: light it from whichever side the sun is on
          if (_n.dot(sun) < 0) _n.negate();
          // the second layer sits a little behind the first, as seen from the camera
          const off = layer ? Math.min(0.25, p.d * 0.35 + 0.02) : 0;
          // and soften it upwards: a rough, crumbling surface that catches the sky as well
          _c.copy(_n).multiplyScalar(0.7).addScaledVector(_UP, 0.3).normalize();
          // tearing up: thick, fresh soil holds together; a thin or old curtain falls into strings
          const thin = Math.min(1, 0.06 / Math.max(0.01, p.d));
          const th = Math.min(0.9, 0.05 + 0.2 * thin + p.age * (0.35 + 0.8 * p.lump) + 0.2 * p.lump + layer * 0.06);
          let al = 1;
          if (!s.fed && i >= n - 3) al *= (n - i) / 4; // the tail of a pour that has stopped
          if (i === 0 && !p.landed) al *= 0.5; // the leading edge
          for (let side = -1; side <= 1; side += 2) {
            const o = v * 3;
            pos[o] = p.x + _b.x * hw * side + _e.x * off; pos[o + 1] = p.y + _b.y * hw * side + _e.y * off; pos[o + 2] = p.z + _b.z * hw * side + _e.z * off;
            nor[o] = _c.x; nor[o + 1] = _c.y; nor[o + 2] = _c.z;
            const sh = layer ? 0.88 : 1;
            col[o] = p.r * sh; col[o + 1] = p.g * sh; col[o + 2] = p.b * sh;
            uv[v * 2] = (side < 0) !== flip ? 0 : 1; uv[v * 2 + 1] = p.vc + layer * 0.43;
            brk[v * 2] = th; brk[v * 2 + 1] = al;
            v++;
          }
        }
        for (let i = 0; i < n - 1; i++) {
          const a = v0 + i * 2;
          // wound to face the camera (b x t points away from it)
          idx[ii++] = a; idx[ii++] = a + 2; idx[ii++] = a + 1;
          idx[ii++] = a + 1; idx[ii++] = a + 2; idx[ii++] = a + 3;
        }
      }
    }
    const g = this.geo;
    g.setDrawRange(0, ii);
    this.mesh.visible = ii > 0;
    if (!ii) return;
    for (const k of ['position', 'normal', 'color', 'uv', 'aBrk']) {
      const at = g.attributes[k];
      at.clearUpdateRanges();
      at.addUpdateRange(0, v * at.itemSize);
      at.needsUpdate = true;
    }
    g.index.clearUpdateRanges();
    g.index.addUpdateRange(0, ii);
    g.index.needsUpdate = true;
  }

  get active() { return this.strands.length > 0; }
}

