// Sky dome, sun/ambient lights, fog and time of day.
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/util.js';
import { NoiseField, Pixmap } from './pixmap.js';
import { dataTex } from './textures.js';

// The sky's one texture. r: where the clouds are, spread evenly from 0 to 1 so that a cover of 0.4 hides
// four tenths of the sky; g: the crumbs that break up their edges.
function cloudTexture(size = 256) {
  const F = new NoiseField(size, 91, 3, 5, 0.52, 0.1), B = new NoiseField(size, 47, 9, 4, 0.55), N = size * size;
  const v = new Float32Array(N), order = new Uint32Array(N), rank = new Float32Array(N);
  for (let i = 0; i < N; i++) { v[i] = F.v[i] - Math.abs(B.v[i]) * 0.38; order[i] = i; }
  order.sort((a, b) => v[a] - v[b]);
  for (let i = 0; i < N; i++) rank[order[i]] = i / (N - 1);
  const p = new Pixmap(size, size);
  p.shade((u, w, o, x, y) => {
    const i = y * size + x;
    o[0] = rank[i]; o[1] = clamp(0.5 + B.v[i] * 0.8, 0, 1); o[2] = 0; o[3] = 1;
  });
  return dataTex(p, 1, false);
}

// Colours are linear, for the neutral tone curve at its exposure in main.js.
const KEYS = [
  // t (hours), sun colour and intensity, light from above and from the ground and their intensity, overhead, horizon
  { t: 0, sun: [0.3, 0.4, 0.7], si: 0.0, sky: [0.08, 0.1, 0.18], gnd: [0.03, 0.03, 0.04], hi: 0.75, zen: [0.008, 0.014, 0.036], hor: [0.03, 0.041, 0.074] },
  { t: 5.2, sun: [1.0, 0.5, 0.3], si: 0.0, sky: [0.17, 0.2, 0.32], gnd: [0.06, 0.05, 0.05], hi: 0.45, zen: [0.03, 0.047, 0.115], hor: [0.25, 0.19, 0.2] },
  { t: 6.5, sun: [1.0, 0.56, 0.3], si: 2.0, sky: [0.4, 0.49, 0.7], gnd: [0.22, 0.18, 0.14], hi: 0.92, zen: [0.072, 0.135, 0.31], hor: [0.62, 0.43, 0.31] },
  { t: 9, sun: [1.0, 0.89, 0.74], si: 3.4, sky: [0.5, 0.66, 0.94], gnd: [0.34, 0.29, 0.21], hi: 0.95, zen: [0.066, 0.158, 0.41], hor: [0.39, 0.48, 0.59] },
  { t: 13, sun: [1.0, 0.94, 0.83], si: 3.7, sky: [0.5, 0.67, 0.97], gnd: [0.36, 0.31, 0.23], hi: 1.0, zen: [0.058, 0.148, 0.41], hor: [0.35, 0.475, 0.615] },
  { t: 17, sun: [1.0, 0.79, 0.54], si: 3.1, sky: [0.49, 0.6, 0.86], gnd: [0.34, 0.27, 0.19], hi: 0.88, zen: [0.066, 0.145, 0.37], hor: [0.45, 0.46, 0.5] },
  { t: 19.3, sun: [1.0, 0.46, 0.19], si: 1.9, sky: [0.4, 0.4, 0.58], gnd: [0.2, 0.15, 0.12], hi: 0.88, zen: [0.058, 0.085, 0.2], hor: [0.55, 0.31, 0.2] },
  { t: 20.6, sun: [0.7, 0.3, 0.25], si: 0.0, sky: [0.16, 0.17, 0.29], gnd: [0.05, 0.05, 0.06], hi: 0.45, zen: [0.02, 0.031, 0.078], hor: [0.15, 0.1, 0.125] },
  { t: 24, sun: [0.3, 0.4, 0.7], si: 0.0, sky: [0.08, 0.1, 0.18], gnd: [0.03, 0.03, 0.04], hi: 0.75, zen: [0.008, 0.014, 0.036], hor: [0.03, 0.041, 0.074] },
];

// the air of a place: what it does to the colour overhead and at the horizon
const AIR = {
  desert: { zen: [1.02, 1, 0.93], hor: [1.2, 1.02, 0.8] },
  mine: { zen: [0.88, 0.94, 1.06], hor: [1.22, 0.97, 0.76] },
  coast: { zen: [0.92, 1.02, 1.06], hor: [0.95, 1.02, 1.05] },
  winter: { zen: [1.12, 1.06, 1.0], hor: [1.04, 1.02, 1.02] },
  city: { zen: [1.08, 1.02, 0.95], hor: [1.05, 1.0, 0.95] },
};
const MOON = new THREE.Vector3(-0.3, 0.7, 0.4).normalize();

function sampleKeys(h) {
  let a = KEYS[0], b = KEYS[KEYS.length - 1];
  for (let i = 0; i < KEYS.length - 1; i++) if (h >= KEYS[i].t && h <= KEYS[i + 1].t) { a = KEYS[i]; b = KEYS[i + 1]; break; }
  const f = smoothstep(0, 1, (h - a.t) / Math.max(1e-3, b.t - a.t));
  const m = (x, y) => [lerp(x[0], y[0], f), lerp(x[1], y[1], f), lerp(x[2], y[2], f)];
  return { sun: m(a.sun, b.sun), si: lerp(a.si, b.si, f), sky: m(a.sky, b.sky), gnd: m(a.gnd, b.gnd), hi: lerp(a.hi, b.hi, f), zen: m(a.zen, b.zen), hor: m(a.hor, b.hor) };
}

const _view = new THREE.Vector3(), _haze = new THREE.Color();

export class Sky {
  constructor(scene, renderer, opts = {}) {
    this.scene = scene;
    this.renderer = renderer;
    this.hours = opts.hours ?? 10.5;
    this.weather = 'clear';
    this.overcast = 0;
    this.fogBoost = 0;
    this.air = AIR[opts.place] || null;
    this.fogCol = new THREE.Color(); // the haze at the horizon, away from the sun
    this.sunDir = new THREE.Vector3(0.4, 0.8, 0.3).normalize();
    this.uniforms = {
      uZenith: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uSunDir: { value: this.sunDir },
      uSunCol: { value: new THREE.Color() },
      uClouds: { value: cloudTexture(256) },
      uCloudCover: { value: 0.45 },
      uTime: { value: 0 },
      uNight: { value: 0 },
      uGlow: { value: new THREE.Color() }, // what a low sun adds to the haze on its side
      uCloudLit: { value: new THREE.Color() },
      uCloudDark: { value: new THREE.Color() },
      uGrey: { value: 0 },
      uMoon: { value: MOON },
    };
    const geo = new THREE.SphereGeometry(1, 32, 16);
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*p; gl_Position.z = gl_Position.w*0.99999; }`,
      defines: opts.fine === false ? {} : { FINE: 1 },
      fragmentShader: `
        uniform vec3 uZenith, uHorizon, uSunDir, uSunCol, uGlow, uCloudLit, uCloudDark, uMoon; uniform sampler2D uClouds; uniform float uCloudCover, uTime, uNight, uGrey;
        varying vec3 vDir;
        float hash(vec3 p){ p = fract(p*0.3183099+0.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
        void main(){
          vec3 d = normalize(vDir);
          float up = max(d.y, 0.0), sd = max(dot(d, uSunDir), 0.0);
          // deep overhead, thinning into the haze over the last few degrees; a low sun lights the haze on its side
          float az = dot(normalize(d.xz + 1e-5), normalize(uSunDir.xz + 1e-5)) * 0.5 + 0.5;
          float band = exp(-up * 6.5);
          vec3 col = mix(uZenith, uHorizon, exp(-up * 3.6));
          col += uGlow * pow(az, 5.0) * band;
          if (d.y < 0.0) col *= mix(1.0, 0.72, clamp(-d.y * 4.0, 0.0, 1.0));
          float day = 1.0 - uNight, open = 1.0 - uGrey * 0.85;
          col += uSunCol * (pow(sd, 380.0) * 0.9 + pow(sd, 40.0) * 0.22 + pow(sd, 5.0) * 0.075) * day * open;
          col += uSunCol * smoothstep(0.99988, 0.99996, sd) * 9.0 * day * open;
          if (uNight > 0.01 && d.y > 0.0) {
            float s = hash(floor(d * 420.0)), md = max(dot(d, uMoon), 0.0);
            col += vec3(step(0.9975, s) * smoothstep(0.45, 1.0, uNight) * open * smoothstep(0.02, 0.3, d.y) * (0.4 + 0.4 * sin(uTime * 3.0 + s * 50.0)));
            col += vec3(0.8, 0.86, 1.0) * (smoothstep(0.99975, 0.99984, md) * 1.1 + pow(md, 260.0) * 0.08 + pow(md, 24.0) * 0.022) * uNight * open;
          }
          // clouds on a sheet overhead, lit from the side the sun is on, grey where they are thick
          if (d.y > 0.012) {
            vec2 uv = d.xz / (d.y + 0.17) * 0.135 + vec2(uTime * 0.0009, uTime * 0.00035);
            float n = texture2D(uClouds, uv).r;
            float toSun = n;
            #ifdef FINE
              n += (texture2D(uClouds, uv * 3.3 + 0.37).g - 0.5) * 0.34;
              toSun = texture2D(uClouds, uv + uSunDir.xz * 0.03).r;
            #endif
            float lo = 1.0 - uCloudCover;
            float c = smoothstep(lo - 0.02, lo + 0.27, n), thick = smoothstep(lo + 0.05, lo + 0.45, n);
            float lit = clamp(0.45 + (n - toSun) * 4.5, 0.0, 1.0);
            vec3 cc = mix(uCloudLit, uCloudDark, thick * (1.0 - lit * 0.75));
            cc += uSunCol * pow(sd, 9.0) * (1.0 - thick) * 0.35 * day * open;
            cc = mix(uHorizon + uGlow * pow(az, 5.0) * band, cc, smoothstep(0.0, 0.3, d.y) * 0.75 + 0.25);
            col = mix(col, cc, c * smoothstep(0.012, 0.12, d.y) * 0.94);
          }
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.dome = new THREE.Mesh(geo, mat);
    this.dome.scale.setScalar(3000);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    // the haze over the land takes the colour of the sky behind it, whichever way this camera looks
    this.dome.onBeforeRender = (rd, sc, cam) => {
      if (!sc.fog) return;
      cam.getWorldDirection(_view);
      const l = Math.hypot(_view.x, _view.z) || 1, m = Math.hypot(this.sunDir.x, this.sunDir.z) || 1;
      const az = ((_view.x * this.sunDir.x + _view.z * this.sunDir.z) / (l * m)) * 0.5 + 0.5;
      sc.fog.color.copy(this.fogCol).add(_haze.copy(this.uniforms.uGlow.value).multiplyScalar(az ** 5 * 0.8));
    };
    scene.add(this.dome);

    this.hemi = new THREE.HemisphereLight(0xbfd8ff, 0x564836, 1.0);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.5);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.shadowSize = 22;
    this.setShadowQuality(opts.shadows ?? 'medium');
    scene.add(this.sun);
    scene.add(this.sun.target);
    scene.fog = new THREE.Fog(0xb0c4d8, 120, 1400);
    this.fogNear = 120;
    this.fogFar = 1400;
    this.update(0, new THREE.Vector3());
  }

  // how far you can see: the fog closes in there and nothing beyond it is drawn
  setView(far, near, camera) {
    this.fogFar = far;
    this.fogNear = near;
    if (camera) { camera.far = far * 1.15 + 60; camera.updateProjectionMatrix(); }
    this.dome.scale.setScalar(Math.min(3000, far * 1.05 + 40));
  }

  setShadowQuality(q) {
    const s = this.sun.shadow;
    if (q === 'off') { this.sun.castShadow = false; return; }
    this.sun.castShadow = true;
    const size = { low: 1024, medium: 1024, high: 2048, ultra: 4096 }[q] || 1024;
    this.shadowSize = { low: 18, medium: 22, high: 30, ultra: 34 }[q] || 22;
    s.mapSize.set(size, size);
    if (s.map) { s.map.dispose(); s.map = null; }
    const c = s.camera;
    c.left = -this.shadowSize; c.right = this.shadowSize; c.top = this.shadowSize; c.bottom = -this.shadowSize;
    c.near = 1; c.far = 160;
    c.updateProjectionMatrix();
  }

  setWeather(w) {
    this.weather = w;
  }

  update(dt, focus) {
    this.uniforms.uTime.value += dt;
    const h = ((this.hours % 24) + 24) % 24;
    const k = sampleKeys(h);
    // sun path of a long summer day: up in the east (+x) at 5:36, high in the south (-z) at one, down at 20:12
    const ang = ((h < 1 ? h + 24 : h) - 5.6) / 14.6 * Math.PI;
    const elev = ang > 0 && ang < Math.PI ? Math.sin(ang) * 0.86 : -Math.min(0.9, Math.max(-ang, ang - Math.PI) * 0.8);
    this.sunDir.set(Math.cos(ang) * 0.8, elev, -0.45 - Math.sin(ang) * 0.3).normalize();
    const night = clamp(1 - (this.sunDir.y + 0.08) / 0.2, 0, 1);
    this.night = night;
    const oc = this.overcast;
    const toLin = (c) => new THREE.Color(c[0], c[1], c[2]);
    const grey = (c, f) => [lerp(c[0], (c[0] + c[1] + c[2]) / 3, f), lerp(c[1], (c[0] + c[1] + c[2]) / 3, f), lerp(c[2], (c[0] + c[1] + c[2]) / 3, f)];
    const U = this.uniforms, A = this.air;
    U.uZenith.value.copy(toLin(grey(k.zen, oc * 0.8))).multiplyScalar(1 + oc * 0.35);
    U.uHorizon.value.copy(toLin(grey(k.hor, oc * 0.75))).multiplyScalar(lerp(1, 0.94, oc));
    if (A) { U.uZenith.value.multiply(_haze.setRGB(...A.zen)); U.uHorizon.value.multiply(_haze.setRGB(...A.hor)); }
    U.uSunCol.value.copy(toLin(k.sun));
    U.uNight.value = night;
    U.uGrey.value = smoothstep(0.35, 0.95, oc);
    U.uCloudCover.value = lerp(0.3, 1.05, oc);
    // lights (moonlight keeps the world readable at night)
    const sunUp = this.sunDir.y > -0.02;
    const lightDir = sunUp ? this.sunDir : MOON;
    this.sun.color.copy(sunUp ? toLin(k.sun) : new THREE.Color(0.5, 0.64, 1.0));
    this.sun.intensity = sunUp ? k.si * (1 - oc * 0.78) * clamp(this.sunDir.y * 7, 0, 1) : 0.5;
    this.hemi.color.copy(toLin(grey(k.sky, oc * 0.6)));
    this.hemi.groundColor.copy(toLin(k.gnd));
    this.hemi.intensity = k.hi * (1 + oc * 0.5);
    // a low sun behind the haze; clouds take the sun's colour on top and the sky's underneath
    const low = clamp(1 - (this.sunDir.y - 0.05) / 0.5, 0, 1) * (1 - night) * (1 - U.uGrey.value * 0.85);
    U.uGlow.value.copy(U.uSunCol.value).multiplyScalar(low * 0.42);
    U.uCloudLit.value.copy(U.uSunCol.value).multiplyScalar(0.16 + this.sun.intensity * 0.13 * (sunUp ? 1 : 0.4)).add(_haze.copy(U.uHorizon.value).multiplyScalar(0.62));
    U.uCloudDark.value.copy(U.uHorizon.value).multiplyScalar(0.7).lerp(_haze.setRGB(0.36, 0.38, 0.41).multiplyScalar(1 - night * 0.93), oc * 0.35);
    // shadow camera follows focus point
    this.sun.position.copy(focus).addScaledVector(lightDir, 80);
    this.sun.target.position.copy(focus);
    // snap to texel grid to avoid shadow shimmering
    const s = this.sun.shadow;
    if (s.mapSize.x > 0) {
      const texel = (this.shadowSize * 2) / s.mapSize.x;
      this.sun.position.x = Math.round(this.sun.position.x / texel) * texel;
      this.sun.position.z = Math.round(this.sun.position.z / texel) * texel;
      this.sun.target.position.x = this.sun.position.x - lightDir.x * 80;
      this.sun.target.position.z = this.sun.position.z - lightDir.z * 80;
    }
    this.dome.position.copy(focus);
    // fog
    const f = this.scene.fog;
    this.fogCol.copy(this.uniforms.uHorizon.value);
    f.color.copy(this.fogCol);
    f.near = this.fogNear * (1 - this.fogBoost * 0.85);
    f.far = this.fogFar * (1 - oc * 0.45) * (1 - this.fogBoost * 0.88);
  }
}
