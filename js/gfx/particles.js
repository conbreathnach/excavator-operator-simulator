// Falling soil clods (carry real volume that is deposited where they land) and dust puffs.
import * as THREE from 'three';
import { mergeVertices } from '../lib/BufferGeometryUtils.js';
import { LOOSE_SOIL, LOOSE_SUB, LOOSE_RUBBLE, LOOSE_GRAVEL } from '../world/terrain.js';

const TYPE_COLORS = {
  [LOOSE_SOIL]: [0.30, 0.22, 0.14],
  [LOOSE_SUB]: [0.50, 0.38, 0.25],
  [LOOSE_RUBBLE]: [0.52, 0.5, 0.47],
  [LOOSE_GRAVEL]: [0.55, 0.52, 0.47],
};

// A lumpy, rounded clod. The corners the faces share move together (welded first), so it stays a
// closed lump with soft shading instead of a crumple of loose triangles.
export function clodGeometry() {
  let g = new THREE.IcosahedronGeometry(1, 1);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const h = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
    const k = 0.8 + (h - Math.floor(h)) * 0.36;
    p.setXYZ(i, x * k, y * k * 0.8, z * k);
  }
  // a seamless projection for the soil texture (noise, so the stretch on the sides doesn't show)
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    uv[i * 2] = (p.getX(i) + p.getZ(i) * 0.5) * 0.5 + 0.5;
    uv[i * 2 + 1] = (p.getY(i) + p.getZ(i) * 0.3) * 0.5 + 0.5;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

export class SoilParticles {
  constructor(scene, terrain, max = 700) {
    this.terrain = terrain;
    this.max = max;
    this.n = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.vol = new Float32Array(max);
    this.size = new Float32Array(max);
    this.type = new Uint8Array(max);
    this.rot = new Float32Array(max * 2);
    this.roll = new Float32Array(max); // seconds spent bouncing and rolling on the ground
    this._n = new THREE.Vector3();
    this.receivers = []; // objects with catch(x,y,z,vol,type) -> true if consumed (truck beds etc.)
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.mesh = new THREE.InstancedMesh(clodGeometry(), mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    scene.add(this.mesh);
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._s = new THREE.Vector3();
    this._p = new THREE.Vector3();
    this._c = new THREE.Color();
    this.landed = 0; // volume landed this frame (for sound)
    this.dust = null;
    this.colors = { ...TYPE_COLORS };
    // water (setWater): clods splash going in and sink slowly
    this.fx = null;
    this.wl = -1e9;
  }

  setWater(fx) {
    this.fx = fx && fx.on ? fx : null;
    this.wl = this.fx ? fx.wl : -1e9;
  }

  setColors(list) {
    list.forEach((c, i) => { this.colors[i] = c; });
  }

  // emit total volume `vol` spread over `count` clods around point p with velocity v and jitter.
  // opts: { color: [r, g, b], size } for chips that are only for show (sawdust: vol 0)
  emit(p, v, vol, type = LOOSE_SOIL, count = 3, spread = 0.15, opts = null) {
    if (vol <= 0 && !opts) return;
    count = Math.max(1, count);
    const each = Math.max(0, vol) / count;
    for (let c = 0; c < count; c++) {
      if (this.n >= this.max) {
        // pool exhausted: deposit directly
        if (each > 0) this.terrain.deposit(p.x, p.z, each, type, 0.3);
        continue;
      }
      const i = this.n++;
      this.pos[i * 3] = p.x + (Math.random() - 0.5) * spread * 2;
      this.pos[i * 3 + 1] = p.y + (Math.random() - 0.5) * spread;
      this.pos[i * 3 + 2] = p.z + (Math.random() - 0.5) * spread * 2;
      this.vel[i * 3] = v.x + (Math.random() - 0.5) * 0.6;
      this.vel[i * 3 + 1] = v.y + (Math.random() - 0.5) * 0.3;
      this.vel[i * 3 + 2] = v.z + (Math.random() - 0.5) * 0.6;
      this.vol[i] = each;
      // visual size: clods look like ~1/4 of the cube root of their volume, clamped
      this.size[i] = (opts && opts.size ? opts.size : Math.min(0.16, Math.max(0.035, Math.cbrt(each) * 0.55))) * (0.7 + Math.random() * 0.6);
      this.type[i] = type;
      this.roll[i] = 0;
      this.rot[i * 2] = Math.random() * 6.3;
      this.rot[i * 2 + 1] = Math.random() * 6.3;
      const col = (opts && opts.color) || this.colors[type] || this.colors[0];
      const k = 0.8 + Math.random() * 0.35;
      this.mesh.instanceColor.setXYZ(i, col[0] * k, col[1] * k, col[2] * k);
    }
  }

  update(dt) {
    const T = this.terrain;
    this.landed = 0;
    let i = 0;
    const g = 9.81;
    while (i < this.n) {
      const o = i * 3;
      const y0 = this.pos[o + 1], wl = this.wl;
      if (y0 < wl) {
        // sinking through the water
        const k = Math.min(1, dt * 4);
        this.vel[o] -= this.vel[o] * k; this.vel[o + 2] -= this.vel[o + 2] * k;
        this.vel[o + 1] += (-0.9 - this.vel[o + 1]) * k;
      } else {
        this.vel[o + 1] -= g * dt;
        // light air drag
        this.vel[o] *= 1 - 0.3 * dt; this.vel[o + 2] *= 1 - 0.3 * dt;
      }
      this.pos[o] += this.vel[o] * dt;
      this.pos[o + 1] += this.vel[o + 1] * dt;
      this.pos[o + 2] += this.vel[o + 2] * dt;
      const x = this.pos[o], y = this.pos[o + 1], z = this.pos[o + 2];
      let consumed = false;
      if (y0 >= wl && y < wl && this.fx && T.inside(x, z, 1) && this.fx.pebble(x, z, this.size[i], this.vel[o + 1]) === 'ice') {
        // landed on the ice and stays there (under it, as far as the ground is concerned)
        if (this.vol[i] > 0) T.deposit(x, z, this.vol[i], this.type[i], 0.22);
        this.landed += this.vol[i];
        consumed = true;
      }
      if (!consumed) for (const r of this.receivers) if (r.catch(x, y, z, this.vol[i], this.type[i])) { consumed = true; break; }
      if (!consumed) {
        const h = T.heightAt(x, z);
        const touch = y <= h + this.size[i] * 0.3;
        // grains (gravel, broken rock, dry sand) don't stop where they land: they bounce and roll
        // down the slope until they come to rest; soil and clay clods stick where they hit
        let rolling = false;
        if (touch && T.inside(x, z, 1) && this.vol[i] > 0) {
          const ty = this.type[i], sandy = T.strata.sandy && ty <= 1;
          const granular = (ty >= 2 || sandy) * (1 - 0.8 * Math.min(1, T.wetness || 0));
          const vx = this.vel[o], vy = this.vel[o + 1], vz = this.vel[o + 2];
          const sp = Math.hypot(vx, vy, vz);
          if (granular > 0.2 && this.roll[i] < 2.5 && sp > 0.35) {
            const n = T.normalAt(x, z, this._n);
            const vn = vx * n.x + vy * n.y + vz * n.z;
            if (vn < 0) {
              // a little bounce, most of the normal speed lost; rolling friction on the rest,
              // less on a steep face so it runs on down (gravity does the pulling)
              const e = 0.18, fr = 1 - (0.35 + 0.4 * n.y) * Math.min(1, dt * 8) / granular;
              this.vel[o] = (vx - (1 + e) * vn * n.x) * fr;
              this.vel[o + 1] = (vy - (1 + e) * vn * n.y) * fr;
              this.vel[o + 2] = (vz - (1 + e) * vn * n.z) * fr;
            }
            this.pos[o + 1] = h + this.size[i] * 0.3;
            this.roll[i] += dt;
            rolling = true;
          }
        }
        if (!rolling && (touch || !T.inside(x, z, 1))) {
          const v = this.vol[i];
          if (v > 0 && T.inside(x, z, 1)) T.deposit(x, z, v, this.type[i], 0.22 + Math.min(0.3, v * 4));
          consumed = true;
          this.landed += v;
          if (v > 0 && this.dust && h > wl - 0.03 && Math.random() < 0.25) this.dust.puff(x, h, z, 0.5, 0.6);
        }
      }
      if (consumed) {
        // swap-remove
        const last = --this.n;
        if (i !== last) {
          const l = last * 3;
          for (let a = 0; a < 3; a++) { this.pos[o + a] = this.pos[l + a]; this.vel[o + a] = this.vel[l + a]; }
          this.vol[i] = this.vol[last]; this.size[i] = this.size[last]; this.type[i] = this.type[last]; this.roll[i] = this.roll[last];
          this.rot[i * 2] = this.rot[last * 2]; this.rot[i * 2 + 1] = this.rot[last * 2 + 1];
          const c = this.mesh.instanceColor;
          c.setXYZ(i, c.getX(last), c.getY(last), c.getZ(last));
        }
        continue;
      }
      // tumbling: faster while it rolls along the ground
      const tr = this.roll[i] > 0 ? 3 + Math.hypot(this.vel[o], this.vel[o + 2]) / Math.max(0.02, this.size[i]) : 3;
      this.rot[i * 2] += dt * tr; this.rot[i * 2 + 1] += dt * 2;
      i++;
    }
    // write instances
    const m = this._m, q = this._q, e = this._e, s = this._s, p = this._p;
    for (let k = 0; k < this.n; k++) {
      e.set(this.rot[k * 2], this.rot[k * 2 + 1], 0);
      q.setFromEuler(e);
      const sz = this.size[k];
      s.set(sz, sz, sz);
      p.set(this.pos[k * 3], this.pos[k * 3 + 1], this.pos[k * 3 + 2]);
      m.compose(p, q, s);
      this.mesh.setMatrixAt(k, m);
    }
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.n) this.mesh.instanceColor.needsUpdate = true;
  }

  clear() { this.n = 0; this.mesh.count = 0; }

  // a new pool size (physics quality): what is in flight now lands where it is
  resize(max) {
    if (max === this.max) return;
    for (let i = 0; i < this.n; i++) {
      const x = this.pos[i * 3], z = this.pos[i * 3 + 2];
      if (this.vol[i] > 0 && this.terrain.inside(x, z, 1)) this.terrain.deposit(x, z, this.vol[i], this.type[i], 0.22);
    }
    this.n = 0;
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.vol = new Float32Array(max);
    this.size = new Float32Array(max);
    this.type = new Uint8Array(max);
    this.rot = new Float32Array(max * 2);
    this.roll = new Float32Array(max);
    const old = this.mesh, parent = old.parent;
    const mesh = new THREE.InstancedMesh(old.geometry, old.material, max);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    if (parent) { parent.remove(old); parent.add(mesh); }
    old.dispose();
    this.mesh = mesh;
  }
}

// Soft dust puffs: camera-facing sprites with additive-free alpha blending
export class Dust {
  constructor(scene, max = 160) {
    this.max = max;
    this.list = [];
    this.damp = 1; // less dust off wet ground
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const x = c.getContext('2d');
    const gr = x.createRadialGradient(32, 32, 2, 32, 32, 31);
    gr.addColorStop(0, 'rgba(255,255,255,0.9)');
    gr.addColorStop(0.5, 'rgba(255,255,255,0.35)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = gr;
    x.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    this.geo = new THREE.BufferGeometry();
    this.posA = new Float32Array(max * 3);
    this.sizeA = new Float32Array(max);
    this.alphaA = new Float32Array(max);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.posA, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('size', new THREE.BufferAttribute(this.sizeA, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('alpha', new THREE.BufferAttribute(this.alphaA, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, color: { value: new THREE.Color(0.62, 0.55, 0.45) }, scale: { value: 600 } },
      vertexShader: `attribute float size; attribute float alpha; varying float vA;
        uniform float scale;
        void main(){ vA = alpha; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * mv; gl_PointSize = size * scale / max(0.5, -mv.z); }`,
      fragmentShader: `uniform sampler2D map; uniform vec3 color; varying float vA;
        void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(color, t.a * vA);
        #include <colorspace_fragment>
        }`,
      transparent: true, depthWrite: false,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
    scene.add(this.points);
  }

  setColor(r, g, b) { this.base = [r, g, b]; this._tint(); }

  // the puffs are unlit: dim them with the daylight so dust and exhaust don't glow at night
  setLight(l) {
    if (Math.abs(l - (this.light ?? 1)) < 0.005) return;
    this.light = l;
    this._tint();
  }

  _tint() {
    const b = this.base || [0.62, 0.55, 0.45], l = this.light ?? 1;
    this.mat.uniforms.color.value.setRGB(b[0] * l, b[1] * l, b[2] * l);
  }

  // fadeIn: how fast it appears (1/fraction of its life); a splash is there at once, dust builds up
  puff(x, y, z, size = 1, alpha = 0.5, vy = 0.4, fadeIn = 6) {
    alpha *= this.damp;
    if (alpha < 0.02) return;
    if (this.list.length >= this.max) this.list.shift();
    this.list.push({ x, y, z, vx: (Math.random() - 0.5) * 0.5, vy: vy * (0.6 + Math.random() * 0.8), vz: (Math.random() - 0.5) * 0.5, s: size * (0.6 + Math.random() * 0.5), a: alpha, age: 0, life: 1.6 + Math.random() * 1.4, fi: fadeIn });
  }

  update(dt, wind) {
    const L = this.list;
    for (let i = L.length - 1; i >= 0; i--) {
      const p = L[i];
      p.age += dt;
      if (p.age > p.life) { L.splice(i, 1); continue; }
      p.x += (p.vx + (wind ? wind.x : 0.3)) * dt;
      p.y += p.vy * dt;
      p.z += (p.vz + (wind ? wind.z : 0.1)) * dt;
      p.vy *= 1 - 0.8 * dt;
      p.s += dt * 0.9;
    }
    for (let i = 0; i < L.length; i++) {
      const p = L[i];
      this.posA[i * 3] = p.x; this.posA[i * 3 + 1] = p.y; this.posA[i * 3 + 2] = p.z;
      this.sizeA[i] = p.s;
      const t = p.age / p.life;
      this.alphaA[i] = p.a * Math.min(1, t * p.fi) * (1 - t);
    }
    this.geo.setDrawRange(0, L.length);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.size.needsUpdate = true;
    this.geo.attributes.alpha.needsUpdate = true;
  }

  setPixelScale(h) { this.mat.uniforms.scale.value = h * 0.6; }
}
