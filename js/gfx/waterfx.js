// Where soil, steel and water meet: the spray a pour or a bucket throws up, foam on the surface,
// water running off a bucket lifted out of a flooded hole, and the muddy cloud that soil makes in
// the water, spreading and slowly settling.
import * as THREE from 'three';
import { Dust } from './particles.js';

const G = 9.81;

function dropTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const x = c.getContext('2d');
  const gr = x.createRadialGradient(16, 16, 1, 16, 16, 15);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.35, 'rgba(255,255,255,0.7)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr;
  x.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}

// a blotchy cloud: soft blobs piled up, denser in the middle, ragged at the edge
function cloudTexture(seed = 7) {
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d');
  let s = seed;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  x.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 30; i++) {
    const a = r() * 6.2832, d = Math.pow(r(), 0.8) * S * 0.22;
    const cx = S / 2 + Math.cos(a) * d, cy = S / 2 + Math.sin(a) * d, rad = S * (0.08 + r() * 0.15);
    const gr = x.createRadialGradient(cx, cy, 0, cx, cy, rad);
    gr.addColorStop(0, 'rgba(255,255,255,0.2)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = gr;
    x.fillRect(0, 0, S, S);
  }
  return new THREE.CanvasTexture(c);
}

// Droplets on ballistic paths. They go back into the water, or soak into the ground, where they
// come down.
export class Spray {
  constructor(scene, max = 500) {
    this.max = max;
    this.n = 0;
    this.p = new Float32Array(max * 3);
    this.v = new Float32Array(max * 3);
    this.age = new Float32Array(max);
    this.life = new Float32Array(max);
    this.s = new Float32Array(max);
    this.a = new Float32Array(max);
    this.posA = new Float32Array(max * 3);
    this.sizeA = new Float32Array(max);
    this.alphaA = new Float32Array(max);
    const g = (this.geo = new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(this.posA, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.sizeA, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alphaA, 1).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    this.base = [0.84, 0.88, 0.9];
    this.light = 1;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: dropTexture() }, color: { value: new THREE.Color(...this.base) }, scale: { value: 600 } },
      vertexShader: `attribute float size; attribute float alpha; varying float vA; uniform float scale;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          float px = size * scale / max(0.3, -mv.z);
          // smaller than a pixel and a half: drawn that big, but fainter
          vA = alpha * min(1.0, px / 1.5);
          gl_PointSize = max(1.5, px);
        }`,
      fragmentShader: `uniform sampler2D map; uniform vec3 color; varying float vA;
        void main() {
          vec4 t = texture2D(map, gl_PointCoord);
          gl_FragColor = vec4(color, t.a * vA);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
    scene.add(this.points);
  }

  setLight(l) {
    if (Math.abs(l - this.light) < 0.005) return;
    this.light = l;
    const b = this.base;
    this.mat.uniforms.color.value.setRGB(b[0] * l, b[1] * l, b[2] * l);
  }

  setPixelScale(h) { this.mat.uniforms.scale.value = h * 0.6; }

  emit(x, y, z, vx, vy, vz, size = 0.05, life = 1.2, alpha = 0.75) {
    // full: write over one at random rather than drop the newest
    const i = this.n < this.max ? this.n++ : (Math.random() * this.max) | 0;
    const o = i * 3;
    this.p[o] = x; this.p[o + 1] = y; this.p[o + 2] = z;
    this.v[o] = vx; this.v[o + 1] = vy; this.v[o + 2] = vz;
    this.age[i] = 0;
    this.life[i] = life;
    this.s[i] = size;
    this.a[i] = alpha;
  }

  update(dt, wl, terrain) {
    let i = 0;
    while (i < this.n) {
      const o = i * 3;
      this.age[i] += dt;
      this.v[o + 1] -= G * dt;
      // fine spray soon loses its speed in the air
      const dr = 1 - Math.min(0.5, (0.25 + 0.02 / this.s[i]) * dt);
      this.v[o] *= dr; this.v[o + 2] *= dr;
      this.p[o] += this.v[o] * dt; this.p[o + 1] += this.v[o + 1] * dt; this.p[o + 2] += this.v[o + 2] * dt;
      const y = this.p[o + 1];
      const gone = this.age[i] > this.life[i] || (this.v[o + 1] < 0 && (y < wl || y < terrain.heightAt(this.p[o], this.p[o + 2])));
      if (gone) {
        const l = --this.n;
        if (i !== l) {
          const lo = l * 3;
          for (let k = 0; k < 3; k++) { this.p[o + k] = this.p[lo + k]; this.v[o + k] = this.v[lo + k]; }
          this.age[i] = this.age[l]; this.life[i] = this.life[l]; this.s[i] = this.s[l]; this.a[i] = this.a[l];
        }
        continue;
      }
      i++;
    }
    for (let k = 0; k < this.n; k++) {
      const o = k * 3;
      this.posA[o] = this.p[o]; this.posA[o + 1] = this.p[o + 1]; this.posA[o + 2] = this.p[o + 2];
      this.sizeA[k] = this.s[k];
      const f = this.age[k] / this.life[k];
      this.alphaA[k] = this.a[k] * Math.min(1, this.age[k] * 30) * (1 - f * f);
    }
    const g = this.geo;
    g.setDrawRange(0, this.n);
    if (!this.n) return;
    for (const name of ['position', 'size', 'alpha']) {
      const at = g.attributes[name];
      at.clearUpdateRanges();
      at.addUpdateRange(0, this.n * at.itemSize);
      at.needsUpdate = true;
    }
  }

  clear() { this.n = 0; this.geo.setDrawRange(0, 0); }
}

// Muddy water: flat clouds on the surface that spread out, drift and settle over a minute or so.
// They are drawn over the water and hidden by any ground that stands above it.
export class Silt {
  constructor(scene, max = 40) {
    this.max = max;
    this.list = [];
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    this.aAlpha = new THREE.InstancedBufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aAlpha', this.aAlpha);
    geo.setAttribute('aCol', this.aCol);
    const mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { map: { value: null }, uLight: { value: 1 } }]),
      vertexShader: /* glsl */ `
        #include <common>
        #include <fog_pars_vertex>
        attribute float aAlpha;
        attribute vec3 aCol;
        varying float vA;
        varying vec3 vC, vW;
        varying vec2 vUv;
        void main() {
          vUv = uv; vA = aAlpha; vC = aCol;
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vW = wp.xyz;
          vec4 mvPosition = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <fog_pars_fragment>
        uniform sampler2D map;
        uniform float uLight;
        varying float vA;
        varying vec3 vC, vW;
        varying vec2 vUv;
        void main() {
          float a = texture2D(map, vUv).a * smoothstep(0.5, 0.34, length(vUv - 0.5)) * vA;
          // at a glancing angle the surface shows the sky rather than what is in the water
          vec3 V = normalize(cameraPosition - vW);
          a *= clamp(V.y * 1.8, 0.15, 1.0);
          gl_FragColor = vec4(vC * uLight, min(a, 0.85));
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      fog: true,
    });
    mat.uniforms.map.value = cloudTexture();
    this.mat = mat;
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    // over the water (4), under the falling soil (4.5) and everything after it
    this.mesh.renderOrder = 4.2;
    scene.add(this.mesh);
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
  }

  // soil (m^3) going into the water at (x, z): feeds a young cloud nearby, or starts a new one
  feed(x, y, z, v, col) {
    let best = null, bd = 1e9;
    for (const c of this.list) {
      if (c.age > 4) continue;
      const d = Math.hypot(c.x - x, c.z - z);
      if (d < 0.6 + c.r * 0.35 && d < bd) { best = c; bd = d; }
    }
    if (!best) {
      if (this.list.length >= this.max) {
        // the faintest one makes room
        let k = 0;
        for (let i = 1; i < this.list.length; i++) if (this.list[i].a * (1 - this.list[i].age / this.list[i].life) < this.list[k].a * (1 - this.list[k].age / this.list[k].life)) k = i;
        this.list.splice(k, 1);
      }
      best = { x, y, z, vol: 0, r: 0.4, rMax: 1, a: 0, age: 0, life: 60 + Math.random() * 30, rot: Math.random() * 6.28, cr: col[0], cg: col[1], cb: col[2] };
      this.list.push(best);
    }
    // the cloud takes on the colour of what is going in
    const k = Math.min(1, v / Math.max(1e-4, best.vol + v));
    best.cr += (col[0] - best.cr) * k; best.cg += (col[1] - best.cg) * k; best.cb += (col[2] - best.cb) * k;
    best.vol += v;
    best.rMax = Math.min(7, 1.3 + 3.2 * Math.sqrt(best.vol));
    best.a = Math.min(0.9, 0.25 + best.vol * 1.8);
    // keep it fresh while the soil keeps coming
    best.age = Math.min(best.age, 1.5);
  }

  update(dt, drift) {
    const L = this.list;
    for (let i = L.length - 1; i >= 0; i--) {
      const c = L[i];
      c.age += dt;
      if (c.age > c.life) { L.splice(i, 1); continue; }
      // spreads quickly at first, then hardly at all
      c.r += (c.rMax - c.r) * Math.min(1, dt * 0.35);
      c.x += drift.x * dt; c.z += drift.z * dt;
      c.rot += dt * 0.01;
    }
    const n = L.length;
    this.mesh.count = n;
    if (!n) return;
    for (let i = 0; i < n; i++) {
      const c = L[i];
      this._q.setFromAxisAngle(this._up, c.rot);
      this._p.set(c.x, c.y, c.z);
      const d = c.r * 2;
      this._s.set(d, 1, d);
      this._m.compose(this._p, this._q, this._s);
      this.mesh.setMatrixAt(i, this._m);
      const f = c.age / c.life;
      this.aAlpha.setX(i, c.a * Math.min(1, c.age * 2.5) * (1 - f) * (1 - f));
      this.aCol.setXYZ(i, c.cr, c.cg, c.cb);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.aAlpha.needsUpdate = true;
    this.aCol.needsUpdate = true;
  }

  setLight(l) { this.mat.uniforms.uLight.value = l; }

  clear() { this.list.length = 0; this.mesh.count = 0; }
}

// Broken ice: flat, ragged floes riding in the hole, nudged about by the water.
export class Floes {
  constructor(scene, max = 120) {
    this.max = max;
    this.list = [];
    const shape = new THREE.Shape();
    const n = 9;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, r = 0.72 + 0.2 * Math.sin(i * 2.7 + 1.3) + 0.1 * Math.cos(i * 4.1);
      if (i) shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      else shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.04, bevelSegments: 1, steps: 1, curveSegments: 1 });
    geo.rotateX(-Math.PI / 2);
    // floating: most of it under the waterline
    geo.translate(0, -0.055, 0);
    this.mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0xd2e2ea }), max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    scene.add(this.mesh);
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this.time = 0;
  }

  add(x, z, size) {
    if (this.list.length >= this.max) this.list.shift();
    this.list.push({ x, z, s: size, rot: Math.random() * 6.28, ph: Math.random() * 6.28, vx: (Math.random() - 0.5) * 0.3, vz: (Math.random() - 0.5) * 0.3, sq: 0.6 + Math.random() * 0.5 });
  }

  update(dt, wl, water, drift) {
    this.time += dt;
    const L = this.list, n = L.length;
    this.mesh.count = n;
    if (!n) return;
    for (let i = 0; i < n; i++) {
      const f = L[i];
      // thrown apart at first, then they just drift; never onto the ice or the bank
      const nx = f.x + (f.vx + drift.x * 0.5) * dt, nz = f.z + (f.vz + drift.z * 0.5) * dt;
      if (water.depthAt(nx, nz) > 0.08 && !water.iceAt(nx, nz)) { f.x = nx; f.z = nz; } else { f.vx *= -0.3; f.vz *= -0.3; }
      f.vx *= 1 - Math.min(1, dt * 0.6); f.vz *= 1 - Math.min(1, dt * 0.6);
      f.rot += (f.vx - f.vz) * dt * 0.3;
      const bob = Math.sin(this.time * 1.3 + f.ph) * 0.012;
      this._e.set(Math.sin(this.time * 0.9 + f.ph) * 0.03, f.rot, Math.cos(this.time * 1.1 + f.ph) * 0.03);
      this._q.setFromEuler(this._e);
      this._p.set(f.x, wl + bob, f.z);
      this._s.set(f.s, 1, f.s * f.sq);
      this._m.compose(this._p, this._q, this._s);
      this.mesh.setMatrixAt(i, this._m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear() { this.list.length = 0; this.mesh.count = 0; }
}

const _v = new THREE.Vector3(), _u = new THREE.Vector3();

// Ties it together for the game: soil and clods going in, the bucket going in and coming out.
export class WaterFx {
  constructor(scene, terrain, water, foam, mapId = '') {
    this.t = terrain;
    this.water = water;
    this.foam = foam;
    this.on = !!(water && water.enabled);
    this.wl = this.on ? terrain.waterLevel : -1e9;
    this.spray = new Spray(scene, 500);
    this.silt = new Silt(scene, 40);
    // the white water of a splash: churned and a little dirty, not snow white
    this.mist = new Dust(scene, 140);
    this.mist.setColor(0.7, 0.72, 0.69);
    // a frozen pond: holes broken in it, and the bits floating in them
    this.ice = !!(water && water.ice);
    this.floes = this.ice ? new Floes(scene, 120) : null;
    this.chips = null; // SoilParticles: ice chips thrown up (set by the game)
    // the sea carries the mud along the shore; a pond barely moves
    this.drift = mapId === 'coast' ? { x: 0.07, z: 0.015 } : { x: 0.012, z: 0.008 };
    // the water's own colour, linear, for mixing into the mud
    const sh = water && water.uniforms ? water.uniforms.uShallow.value : new THREE.Color(0.35, 0.4, 0.3);
    this.waterCol = [sh.r, sh.g, sh.b];
    this.flow = 0; // m^3/s of soil going into the water just now (sound)
    this.drip = 0; // water running off a bucket (sound)
    this._in = 0;
    this._dripIn = 0;
    this.events = []; // one-off splashes for the sound: { x, y, z, s }
    this._col = [0, 0, 0];
  }

  // Something heavy coming down on the ice at (x, z) breaks a hole about r across: chips fly, the
  // broken bits float in the hole, and it cracks. Returns the area broken (m^2).
  breakIce(x, z, r, strength = 1) {
    if (!this.ice) return 0;
    const area = this.water.breakIce(x, z, r);
    if (area <= 0) return 0;
    const wl = this.wl;
    if (this.chips) {
      const n = Math.min(14, 3 + Math.round(area * 3));
      for (let k = 0; k < n; k++) {
        _v.set(x + (Math.random() - 0.5) * r, wl + 0.05, z + (Math.random() - 0.5) * r);
        _u.set((Math.random() - 0.5) * 2, 0.6 + Math.random() * 1.6 * strength, (Math.random() - 0.5) * 2);
        this.chips.emit(_v, _u, 0, 0, 1, 0.05, { color: [0.72, 0.8, 0.86], size: 0.025 + Math.random() * 0.05 });
      }
    }
    const nf = Math.min(7, 1 + Math.round(area * 0.7));
    for (let k = 0; k < nf; k++) {
      const a = Math.random() * 6.2832, d = Math.random() * r * 0.6;
      this.floes.add(x + Math.cos(a) * d, z + Math.sin(a) * d, 0.18 + Math.random() * Math.min(0.45, r * 0.35));
    }
    if (this.foam) this.foam.puff(x, wl + 0.05, z, 0.5 + r * 0.6, 0.4, 0.15, 20);
    if (this.events.length < 6) this.events.push({ x, y: wl, z, s: Math.min(1, 0.35 + area * 0.12) * Math.min(1.2, strength), type: 'ice' });
    return area;
  }

  // soil (m^3) going in at (x, z) at vertical speed vy; w: width of the stream; col: linear colour
  soil(x, z, v, vy, w, col) {
    if (!this.on || v <= 0) return;
    // a bucketful dropped on the ice goes through it
    if (this.ice && this.water.iceAt(x, z)) this.breakIce(x, z, 0.45 + w * 0.45 + Math.min(0.6, v * 8), 1);
    const wl = this.wl, sp = Math.abs(vy);
    this._in += v;
    const e = v * Math.min(9, sp);
    // a crown of spray thrown up and out
    let nd = e * 160;
    nd = Math.floor(nd) + (Math.random() < nd % 1 ? 1 : 0);
    nd = Math.min(9, nd);
    const up = Math.sqrt(sp) * 0.8;
    for (let k = 0; k < nd; k++) {
      const a = Math.random() * 6.2832, out = (0.35 + Math.random() * 0.9) * up * 0.6;
      const jx = (Math.random() - 0.5) * w * 0.7, jz = (Math.random() - 0.5) * w * 0.7;
      this.spray.emit(x + jx, wl + 0.03, z + jz, Math.cos(a) * out, up * (0.6 + Math.random() * 0.9), Math.sin(a) * out, 0.04 + Math.random() * 0.06, 1.4, 0.85);
    }
    // churned white water where it goes in, and a haze of spray over it
    if (Math.random() < Math.min(0.4, e * 8)) {
      const big = Math.min(0.7, e * 12);
      this.mist.puff(x + (Math.random() - 0.5) * w * 0.6, wl + 0.06, z + (Math.random() - 0.5) * w * 0.6, 0.45 + w * 0.4 + big, 0.42, 0.2, 20);
      if (Math.random() < 0.35) this.mist.puff(x, wl + 0.25, z, 0.35 + w * 0.25 + big * 0.5, 0.2, 0.6 + sp * 0.08, 12);
    }
    // the mud it stirs up: the soil's colour, through the water
    const wc = this.waterCol, c = this._col;
    for (let i = 0; i < 3; i++) c[i] = col[i] * 0.8 + wc[i] * 0.2;
    this.silt.feed(x, wl + 0.01, z, v, c);
  }

  // a clod or a stone going in; 'ice' when it lands on ice instead
  pebble(x, z, size, vy) {
    if (!this.on) return null;
    if (this.ice && this.water.iceAt(x, z)) return 'ice';
    const n = Math.min(4, 1 + Math.floor(size * 30 * Math.min(1, Math.abs(vy) / 4)));
    const up = Math.sqrt(Math.abs(vy)) * 0.55;
    for (let k = 0; k < n; k++) {
      const a = Math.random() * 6.2832, out = 0.25 + Math.random() * 0.5;
      this.spray.emit(x, this.wl + 0.02, z, Math.cos(a) * out, up * (0.5 + Math.random()), Math.sin(a) * out, 0.02 + Math.random() * 0.02, 0.9, 0.6);
    }
    return 'water';
  }

  // the bucket (or anything else steel) hitting the water at speed `sp`, `w` wide
  plunge(x, z, sp, w) {
    if (!this.on) return;
    const wl = this.wl;
    const n = Math.min(45, Math.floor((0.8 + sp) * w * 10));
    for (let k = 0; k < n; k++) {
      const a = Math.random() * 6.2832, out = (0.4 + Math.random() * 1.2) * Math.min(2.5, sp * 0.6);
      const jx = (Math.random() - 0.5) * w, jz = (Math.random() - 0.5) * w;
      // even lowered in gently, the water it pushes aside squirts up round it
      this.spray.emit(x + jx, wl + 0.03, z + jz, Math.cos(a) * out, Math.max(1.1, Math.min(5, sp * (0.6 + Math.random() * 0.8))) * (0.7 + Math.random() * 0.5), Math.sin(a) * out, 0.04 + Math.random() * 0.07, 1.5, 0.85);
    }
    for (let k = 0; k < 4; k++) this.mist.puff(x + (Math.random() - 0.5) * w, wl + 0.06, z + (Math.random() - 0.5) * w, 0.55 + w * 0.55, 0.5, 0.25, 25);
    this.mist.puff(x, wl + 0.3, z, 0.45 + w * 0.45, 0.25, Math.min(2, 0.4 + sp * 0.3), 15);
    // (the sound takes these each frame; a few at most if it isn't running)
    if (this.events.length < 6) this.events.push({ x, y: wl, z, s: Math.min(1, sp / 3) * Math.min(1.2, 0.5 + w * 0.4) });
  }

  // water running off the lip of a bucket just lifted out: `rate` 0..1
  dripFrom(x, y, z, ax, az, w, rate) {
    if (!this.on) return;
    this._dripIn = Math.max(this._dripIn, rate);
    // streams off the lip and between the teeth at first, then a few drips
    let n = rate * rate * 9 + rate * 1.5;
    n = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0);
    for (let k = 0; k < n; k++) {
      const o = (Math.random() - 0.5) * w;
      this.spray.emit(x + ax * o, y - Math.random() * 0.06, z + az * o, (Math.random() - 0.5) * 0.12, -0.2 - Math.random() * 0.5, (Math.random() - 0.5) * 0.12, 0.025 + Math.random() * 0.045 * (0.4 + rate), 2.5, 0.55 + rate * 0.35);
    }
  }

  update(dt) {
    this.flow += (this._in / Math.max(dt, 1e-3) - this.flow) * Math.min(1, dt * 6);
    this.drip += (this._dripIn - this.drip) * Math.min(1, dt * 5);
    this._in = 0;
    this._dripIn = 0;
    this.spray.update(dt, this.wl, this.t);
    this.silt.update(dt, this.drift);
    this.mist.update(dt);
    if (this.floes) this.floes.update(dt, this.wl, this.water, this.drift);
  }

  setLight(l) { this.spray.setLight(l); this.silt.setLight(l); this.mist.setLight(l); }

  setPixelScale(h) { this.spray.setPixelScale(h); this.mist.setPixelScale(h); }

  clear() { this.spray.clear(); this.silt.clear(); this.mist.list.length = 0; if (this.floes) this.floes.clear(); this.flow = 0; this.drip = 0; this.events.length = 0; }
}
