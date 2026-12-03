// Water at the site's water table. One flat surface; a half-float texture of (waterLevel - ground)
// decides where it shows, how deep it looks and where the shoreline foam is. Holes dug below the
// water table fill automatically because the texture follows terrain edits.
import * as THREE from 'three';
import { Pixmap, NoiseField } from '../gfx/pixmap.js';
import { dataTex } from '../gfx/textures.js';

function waterNormalTexture(size = 256) {
  const F = new NoiseField(size, 77, 6, 4, 0.5);
  const G = new NoiseField(size, 78, 14, 3, 0.5);
  const hgt = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) hgt[y * size + x] = F.at(x, y) + G.at(x, y) * 0.35;
  const p = new Pixmap(size, size);
  p.shade((u, v, o, x, y) => {
    const xl = (x - 1 + size) % size, xr = (x + 1) % size, yu = (y - 1 + size) % size, yd = (y + 1) % size;
    const dx = (hgt[y * size + xr] - hgt[y * size + xl]) * 4, dy = (hgt[yd * size + x] - hgt[yu * size + x]) * 4;
    const l = Math.hypot(dx, dy, 1);
    o[0] = (-dx / l) * 0.5 + 0.5; o[1] = (-dy / l) * 0.5 + 0.5; o[2] = (1 / l) * 0.5 + 0.5; o[3] = 1;
  });
  return dataTex(p, 1, false);
}

const VERT = /* glsl */ `
  #include <common>
  #include <fog_pars_vertex>
  varying vec3 vW;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vW = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const FRAG = /* glsl */ `
  #include <common>
  #include <fog_pars_fragment>
  uniform sampler2D uHeight, uNormal;
  uniform vec3 uHMap; // half size, texel size (m), texels per side
  uniform float uTime, uIce, uNight, uLight, uChop;
  uniform vec3 uZenith, uHorizon, uSunDir, uSunCol, uDeep, uShallow;
  varying vec3 vW;
  void main() {
    vec2 huv = ((vW.xz + uHMap.x) / uHMap.y + 0.5) / uHMap.z;
    vec2 hv = texture2D(uHeight, huv).rg;
    float depth = hv.r;
    if (depth < 0.0) discard;
    vec3 V = normalize(cameraPosition - vW);
    float dist = length(cameraPosition - vW);
    vec2 uv1 = vW.xz * 0.09 + vec2(uTime * 0.018, uTime * 0.011);
    vec2 uv2 = vW.xz * 0.031 - vec2(uTime * 0.008, -uTime * 0.013);
    vec2 uv3 = vW.xz * 0.37 + vec2(-uTime * 0.04, uTime * 0.03);
    vec3 n1 = texture2D(uNormal, uv1).xyz * 2.0 - 1.0;
    vec3 n2 = texture2D(uNormal, uv2).xyz * 2.0 - 1.0;
    vec3 n3 = texture2D(uNormal, uv3).xyz * 2.0 - 1.0;
    float ice = uIce * step(0.5, hv.g);
    float chop = uChop * (1.0 - ice) / (1.0 + dist * 0.012);
    vec3 N = normalize(vec3((n1.x + n2.x * 1.4 + n3.x * 0.5) * chop, 1.0, (n1.y + n2.y * 1.4 + n3.y * 0.5) * chop));
    N = normalize(mix(N, vec3(0.0, 1.0, 0.0), ice * 0.85));
    vec3 R = reflect(-V, N);
    R.y = abs(R.y);
    vec3 sky = mix(uHorizon, uZenith, pow(clamp(R.y, 0.0, 1.0), 0.45));
    float fres = 0.03 + 0.97 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
    float sd = max(dot(R, uSunDir), 0.0);
    vec3 spec = uSunCol * (pow(sd, 600.0) * 5.0 + pow(sd, 60.0) * 0.12) * (1.0 - uNight) * (1.0 - ice * 0.7);
    float dep = clamp(depth / 3.0, 0.0, 1.0);
    vec3 body = mix(uShallow, uDeep, sqrt(dep)) * uLight;
    vec3 col = mix(body, sky, fres * (1.0 - ice * 0.6)) + spec;
    float alpha = mix(0.18, 0.93, smoothstep(0.0, 1.4, depth));
    alpha = max(alpha, fres * 0.9);
    // lapping foam along the shoreline
    float wave = 0.5 + 0.5 * sin(uTime * 1.6 + vW.x * 0.8 + vW.z * 0.55 + n2.x * 3.0);
    float foam = (1.0 - smoothstep(0.0, 0.06 + 0.05 * wave, depth)) * (1.0 - ice);
    col = mix(col, vec3(0.85, 0.87, 0.86) * uLight, foam * 0.55);
    alpha = max(alpha, foam * 0.6);
    // ice: milky blue with frosted streaks
    vec3 iceCol = mix(vec3(0.74, 0.83, 0.9), vec3(0.88, 0.92, 0.95), smoothstep(-0.3, 0.6, n2.x + n1.y * 0.5)) * uLight;
    col = mix(col, iceCol + spec * 0.4, ice);
    alpha = mix(alpha, 0.97, ice);
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

export class Water {
  constructor(scene, terrain, mapDef, sky) {
    this.t = terrain;
    this.sky = sky;
    this.scene = scene;
    this.enabled = terrain.waterLevel > -50;
    this.time = 0;
    this._acc = 0;
    if (!this.enabled) return;
    const t = terrain;
    this.step = 2; // one texel every 2 grid vertices (0.4 m)
    this.M = t.N / this.step + 1;
    this.data = new Uint16Array(this.M * this.M * 2);
    this.tex = new THREE.DataTexture(this.data, this.M, this.M, THREE.RGFormat, THREE.HalfFloatType);
    this.tex.magFilter = THREE.LinearFilter;
    this.tex.minFilter = THREE.LinearFilter;
    this.tex.wrapS = this.tex.wrapT = THREE.ClampToEdgeWrapping;
    this.tex.generateMipmaps = false;
    this._fill(0, 0, this.M - 1, this.M - 1);
    this.tex.needsUpdate = true;
    this.dirty = terrain.subscribe();
    const nrm = waterNormalTexture(256);
    const coast = mapDef.id === 'coast';
    const u = sky.uniforms;
    this.uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uHeight: { value: null }, uNormal: { value: null },
      uHMap: { value: new THREE.Vector3(t.half, t.cell * this.step, this.M) },
      uTime: { value: 0 }, uIce: { value: mapDef.snow ? 1 : 0 }, uNight: { value: 0 }, uLight: { value: 1 }, uChop: { value: coast ? 0.55 : 0.32 },
      uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uSunDir: { value: new THREE.Vector3() }, uSunCol: { value: new THREE.Color() },
      uDeep: { value: new THREE.Color(coast ? 0x0d3a48 : mapDef.id === 'quarry' ? 0x1d4a4a : 0x1c3326) },
      uShallow: { value: new THREE.Color(coast ? 0x4f8f86 : mapDef.id === 'quarry' ? 0x6a9a92 : 0x5a6a48) },
    }]);
    this.uniforms.uHeight.value = this.tex;
    this.uniforms.uNormal.value = nrm;
    // share the sky's colour objects so reflections follow the time of day
    this.uniforms.uZenith.value = u.uZenith.value;
    this.uniforms.uHorizon.value = u.uHorizon.value;
    this.uniforms.uSunDir.value = u.uSunDir.value;
    this.uniforms.uSunCol.value = u.uSunCol.value;
    const mat = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, fog: true, depthWrite: false });
    const size = coast ? 5000 : t.size;
    const g = new THREE.PlaneGeometry(size, size, 1, 1);
    g.rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.position.y = t.waterLevel;
    this.mesh.renderOrder = 5;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  // recompute texels [a0..a1] x [b0..b1] (texel coordinates) from the terrain
  _fill(a0, b0, a1, b1) {
    const t = this.t, s = this.step, W = t.N + 1, wl = t.waterLevel, d = this.data, M = this.M;
    const toH = THREE.DataUtils.toHalfFloat;
    for (let b = b0; b <= b1; b++)
      for (let a = a0; a <= a1; a++) {
        const k = b * s * W + a * s;
        const o = (b * M + a) * 2;
        d[o] = toH(Math.max(-8, Math.min(60, wl - t.h[k])));
        d[o + 1] = toH(t.h0[k] < wl - 0.05 ? 1 : 0);
      }
  }

  update(dt) {
    if (!this.enabled) return;
    this.time += dt;
    const u = this.uniforms;
    u.uTime.value = this.time;
    const sky = this.sky;
    u.uNight.value = sky.night || 0;
    u.uLight.value = Math.min(1.15, 0.1 + sky.sun.intensity / 2.6 * Math.max(0, sky.sunDir.y) * 1.4 + sky.hemi.intensity * 0.35);
    this._acc += dt;
    if (this.dirty.size && this._acc > 0.2) {
      this._acc = 0;
      const t = this.t, c = t.chunk, n = t.chunksPerSide, s = this.step;
      for (const key of this.dirty) {
        const ci = key % n, cj = (key / n) | 0;
        this._fill((ci * c) / s, (cj * c) / s, Math.min(this.M - 1, ((ci + 1) * c) / s), Math.min(this.M - 1, ((cj + 1) * c) / s));
      }
      this.dirty.clear();
      this.tex.needsUpdate = true;
    }
  }

  // depth of water at a point (0 when dry)
  depthAt(x, z) {
    if (!this.enabled) return 0;
    return Math.max(0, this.t.waterLevel - this.t.heightAt(x, z));
  }

  dispose() {
    if (!this.enabled) return;
    this.t.unsubscribe(this.dirty);
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.tex.dispose();
  }
}
