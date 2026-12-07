// Rain on the cab glass: drops (snowflakes on the winter site) build up on every pane while it
// rains, and the wiper sweeps the upper windscreen clear, continuously in heavy rain and every few
// seconds in light rain. Once it stops the glass dries off over a minute or so and the wiper parks.
//
// One transparent overlay just outside the glass draws the drops from a tiled texture: R is the
// drop's shading (a little lens: dark rim, the bright sky refracted into its lower half, a glint;
// the shader keeps its body clear, so a drop only darkens or lightens what is behind it),
// G its coverage and B a random phase. A drop shows once the share of drops back on the glass
// passes its phase, so after each wipe they come back one by one, in a different order each time.
import * as THREE from 'three';
import { markShared } from '../gfx/dispose.js';

const TILE = 0.3; // m of glass per texture tile

function rng(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

let dropTex = null;
function dropTexture(size = 256, n = 110) {
  if (dropTex) return dropTex;
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) data[i * 4 + 3] = 255;
  const rnd = rng(9137);
  for (let k = 0; k < n; k++) {
    const cx = rnd() * size, cy = rnd() * size;
    const big = rnd() < 0.12;
    const r = big ? 4.5 + rnd() * 3.5 : 1.4 + rnd() * 3;
    const ry = r * (1 + rnd() * 0.35); // drawn out a little down the glass
    const ph = 0.03 + rnd() * 0.95;
    for (let y = Math.floor(cy - ry - 2); y <= Math.ceil(cy + ry + 2); y++) {
      for (let x = Math.floor(cx - r - 2); x <= Math.ceil(cx + r + 2); x++) {
        const dx = (x + 0.5 - cx) / r, dy = (y + 0.5 - cy) / ry; // rows run up the glass
        const d = Math.hypot(dx, dy);
        const cov = Math.min(1, Math.max(0, (1 - d) * r * 0.9 + 0.5));
        if (cov <= 0) continue;
        let lum = 0.5 - 0.28 * dy - Math.max(0, d - 0.68) * 1.2;
        lum += Math.max(0, 1 - Math.hypot(dx + 0.3, dy - 0.36) / 0.26) * 0.75;
        const o = ((((y % size) + size) % size) * size + (((x % size) + size) % size)) * 4;
        if (cov * 255 <= data[o + 1]) continue; // the stronger drop wins where two touch
        data[o] = Math.round(Math.min(1, Math.max(0, lum)) * 255);
        data[o + 1] = Math.round(cov * 255);
        data[o + 2] = Math.round(ph * 255);
      }
    }
  }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  dropTex = markShared(t);
  return t;
}

const VERT = `
  attribute vec2 aP;
  attribute float aWiped;
  varying vec2 vP;
  varying float vW;
  void main() {
    vP = aP; vW = aWiped;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const FRAG = `
  uniform sampler2D uTex;
  uniform float uDens, uRate, uTc, uT1, uCycle, uRun, uFirst, uLight, uSnow;
  uniform vec2 uPivot;
  uniform vec4 uArc; // blade from radius x to y, parked at angle z, far end of the sweep at w
  varying vec2 vP;
  varying float vW;
  void main() {
    vec4 d = texture2D(uTex, vP * ${(1 / TILE).toFixed(4)});
    float f = uDens;
    if (vW > 0.5 && uRun > 0.5) {
      vec2 r = vP - uPivot;
      float rl = length(r);
      if (rl > uArc.x && rl < uArc.y) {
        // when did the blade last cross this point? out and back strokes ease in and out
        float a = clamp((uArc.z - atan(r.y, r.x)) / (uArc.z - uArc.w), 0.0, 1.0);
        float tOut = uT1 * acos(1.0 - 2.0 * a) / 3.14159265;
        float tBack = 2.0 * uT1 - tOut;
        float since = uTc >= tBack ? uTc - tBack : uTc >= tOut ? uTc - tOut : (uFirst > 0.5 ? 1e3 : uTc + uCycle - tBack);
        f *= clamp(since * uRate, 0.0, 1.0);
      }
    }
    float vis = smoothstep(d.b - 0.03, d.b + 0.03, f) * d.g;
    if (vis < 0.02) discard;
    // a drop is a clear little lens: its body shows what is behind it; only the rim and the
    // (upside-down) dark ground in its upper half darken the view, and the sky refracted into its
    // lower half and the glint lighten it. Snowflakes are white.
    float l = d.r;
    float dk = clamp((0.5 - l) * 2.2, 0.0, 1.0), lt = clamp((l - 0.5) * 2.0, 0.0, 1.0);
    vec3 c = l < 0.5 ? vec3(0.04, 0.05, 0.06) : vec3(0.86, 0.9, 0.96) * uLight;
    float a = l < 0.5 ? 0.07 + dk * 0.5 : 0.07 + lt * 0.75;
    c = mix(c, vec3(0.93, 0.95, 0.98) * uLight, uSnow);
    a = mix(a, 0.9, uSnow);
    gl_FragColor = vec4(c, vis * a);
  }`;

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), _u = new THREE.Vector3(), _v = new THREE.Vector3(), _n = new THREE.Vector3(), _c = new THREE.Vector3();

export class CabRain {
  constructor(ex) {
    const cab = ex.rig.model.cab;
    this.wiper = cab.wiper || null;
    this.dens = 0;
    this.rate = 0.3;
    this.tc = 0;
    this.T1 = 0.62;
    this.cyc = 2 * this.T1;
    this.running = false;
    this.first = true;
    this.strokes = 0; // counts wiper strokes, for the sound
    this.mesh = null;
    if (!cab.panes || !cab.panes.length) return;
    // overlay: every pane, 3 mm out from the glass
    const b = cab.box, centre = _c.set((b.x0 + b.x1) / 2, (b.yf + b.yr) / 2, (b.zf + b.zr) / 2).clone();
    const pos = [], uv = [], wiped = [];
    cab.panes.forEach((q, qi) => {
      _a.fromArray(q[0]);
      _u.fromArray(q[1]).sub(_a).normalize();
      _v.fromArray(q[3]).sub(_a);
      _v.addScaledVector(_u, -_v.dot(_u)).normalize();
      _n.crossVectors(_u, _v);
      _d.set(0, 0, 0);
      for (const p of q) _d.add(_b.fromArray(p));
      if (_n.dot(_d.multiplyScalar(0.25).sub(centre)) < 0) _n.negate();
      const corners = q.map((p) => {
        _b.fromArray(p);
        const P = _b.clone().addScaledVector(_n, 0.003);
        _b.sub(_a);
        return { P, uv: [_b.dot(_u), _b.dot(_v)] };
      });
      for (const i of [0, 1, 2, 0, 2, 3]) {
        pos.push(corners[i].P.x, corners[i].P.y, corners[i].P.z);
        uv.push(corners[i].uv[0], corners[i].uv[1]);
        wiped.push(qi === 0 && this.wiper ? 1 : 0);
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aP', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('aWiped', new THREE.Float32BufferAttribute(wiped, 1));
    const w = this.wiper;
    this.uniforms = {
      uTex: { value: dropTexture() },
      uDens: { value: 0 }, uRate: { value: 0.3 }, uTc: { value: 0 }, uT1: { value: this.T1 }, uCycle: { value: this.cyc },
      uRun: { value: 0 }, uFirst: { value: 1 }, uLight: { value: 1 }, uSnow: { value: 0 },
      uPivot: { value: new THREE.Vector2(w ? w.pivot[0] : 0, w ? w.pivot[1] : 0) },
      uArc: { value: new THREE.Vector4(w ? w.r0 : 0, w ? w.r1 : 0, w ? w.a0 : 0, w ? w.a1 : -1) },
    };
    const mat = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    cab.group.add(this.mesh);
  }

  // sweep position 0 (parked) .. 1 (far end) at time tc into the cycle
  _sweep(tc) {
    const T1 = this.T1;
    if (tc < T1) return (1 - Math.cos((Math.PI * tc) / T1)) / 2;
    if (tc < 2 * T1) return (1 + Math.cos((Math.PI * (tc - T1)) / T1)) / 2;
    return 0;
  }

  update(dt, game) {
    const r = game.rainAmount || 0, snow = !!(game.mapDef && game.mapDef.snow);
    // the glass wets in a few seconds and dries off slowly once it stops (snow lingers longer)
    if (r > 0.02) {
      this.dens = Math.min(0.4 + 0.6 * r, this.dens + dt * 0.3);
      this.rate = (snow ? 0.06 : 0.1) + 0.3 * r;
    } else this.dens = Math.max(0, this.dens - dt / (snow ? 100 : 55));
    // the wiper runs while the glass is wet: back to back in heavy rain, every few seconds in light
    const want = !!this.wiper && this.dens > 0.06;
    if (this.running || want) {
      if (!this.running) { this.running = true; this.first = true; this.tc = 0; this.cyc = 2 * this.T1 + this._pause(r); this.strokes++; }
      const prev = this.tc;
      this.tc += dt;
      if (prev < this.T1 && this.tc >= this.T1) this.strokes++;
      if (this.tc >= this.cyc) {
        this.first = false;
        if (want) { this.tc = Math.min(this.tc - this.cyc, this.T1 * 0.5); this.cyc = 2 * this.T1 + this._pause(r); this.strokes++; }
        else { this.running = false; this.tc = 0; }
      }
    }
    if (this.wiper) {
      const W = this.wiper;
      W.arm.rotation.z = W.a0 + (W.a1 - W.a0) * (this.running ? this._sweep(this.tc) : 0);
    }
    if (!this.mesh) return;
    this.mesh.visible = this.dens > 0.004;
    const U = this.uniforms;
    U.uDens.value = this.dens;
    U.uRate.value = this.rate;
    U.uTc.value = this.tc;
    U.uCycle.value = this.cyc;
    U.uRun.value = this.running ? 1 : 0;
    U.uFirst.value = this.first ? 1 : 0;
    U.uSnow.value = snow ? 1 : 0;
    U.uLight.value = game.sky ? 1 - game.sky.night * 0.82 : 1;
  }

  _pause(r) { return r > 0.55 ? 0.12 : 0.12 + 4.5 * (1 - r / 0.55); }
}
