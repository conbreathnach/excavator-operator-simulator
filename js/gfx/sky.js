// Sky dome, sun/ambient lights, fog and time of day.
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/util.js';
import { NoiseField, Pixmap } from './pixmap.js';
import { dataTex } from './textures.js';

function cloudTexture(size = 256) {
  const F = new NoiseField(size, 91, 4, 6, 0.55, 0.15);
  const p = new Pixmap(size, size);
  p.shade((u, v, o, x, y) => {
    const n = F.at(x, y);
    o[0] = o[1] = o[2] = clamp(n * 1.8 + 0.25, 0, 1);
    o[3] = 1;
  });
  return dataTex(p, 1, false);
}

const KEYS = [
  // t (hours), sun color, sun intensity, hemi sky, hemi ground, hemi int, zenith, horizon, fog
  { t: 0, sun: [0.3, 0.4, 0.7], si: 0.0, sky: [0.08, 0.1, 0.18], gnd: [0.03, 0.03, 0.04], hi: 0.25, zen: [0.01, 0.015, 0.04], hor: [0.04, 0.05, 0.09] },
  { t: 5.2, sun: [0.9, 0.5, 0.3], si: 0.0, sky: [0.16, 0.18, 0.28], gnd: [0.06, 0.05, 0.05], hi: 0.35, zen: [0.06, 0.08, 0.18], hor: [0.4, 0.3, 0.3] },
  { t: 6.5, sun: [1.0, 0.62, 0.38], si: 1.4, sky: [0.45, 0.5, 0.62], gnd: [0.22, 0.18, 0.14], hi: 0.7, zen: [0.22, 0.36, 0.62], hor: [0.95, 0.68, 0.5] },
  { t: 9, sun: [1.0, 0.92, 0.82], si: 2.6, sky: [0.6, 0.72, 0.92], gnd: [0.32, 0.28, 0.22], hi: 1.0, zen: [0.24, 0.45, 0.82], hor: [0.7, 0.8, 0.92] },
  { t: 13, sun: [1.0, 0.97, 0.92], si: 2.9, sky: [0.62, 0.75, 0.95], gnd: [0.34, 0.3, 0.24], hi: 1.05, zen: [0.2, 0.42, 0.85], hor: [0.68, 0.8, 0.94] },
  { t: 17, sun: [1.0, 0.85, 0.65], si: 2.3, sky: [0.58, 0.66, 0.85], gnd: [0.32, 0.26, 0.2], hi: 0.9, zen: [0.24, 0.42, 0.78], hor: [0.8, 0.78, 0.8] },
  { t: 19.3, sun: [1.0, 0.5, 0.25], si: 1.2, sky: [0.45, 0.42, 0.55], gnd: [0.2, 0.15, 0.12], hi: 0.6, zen: [0.18, 0.25, 0.5], hor: [0.98, 0.55, 0.35] },
  { t: 20.6, sun: [0.6, 0.3, 0.3], si: 0.0, sky: [0.15, 0.16, 0.26], gnd: [0.05, 0.05, 0.06], hi: 0.35, zen: [0.05, 0.07, 0.16], hor: [0.25, 0.18, 0.22] },
  { t: 24, sun: [0.3, 0.4, 0.7], si: 0.0, sky: [0.08, 0.1, 0.18], gnd: [0.03, 0.03, 0.04], hi: 0.25, zen: [0.01, 0.015, 0.04], hor: [0.04, 0.05, 0.09] },
];

function sampleKeys(h) {
  let a = KEYS[0], b = KEYS[KEYS.length - 1];
  for (let i = 0; i < KEYS.length - 1; i++) if (h >= KEYS[i].t && h <= KEYS[i + 1].t) { a = KEYS[i]; b = KEYS[i + 1]; break; }
  const f = smoothstep(0, 1, (h - a.t) / Math.max(1e-3, b.t - a.t));
  const m = (x, y) => [lerp(x[0], y[0], f), lerp(x[1], y[1], f), lerp(x[2], y[2], f)];
  return { sun: m(a.sun, b.sun), si: lerp(a.si, b.si, f), sky: m(a.sky, b.sky), gnd: m(a.gnd, b.gnd), hi: lerp(a.hi, b.hi, f), zen: m(a.zen, b.zen), hor: m(a.hor, b.hor) };
}

export class Sky {
  constructor(scene, renderer, opts = {}) {
    this.scene = scene;
    this.renderer = renderer;
    this.hours = opts.hours ?? 10.5;
    this.weather = 'clear';
    this.overcast = 0;
    this.fogBoost = 0;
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
    };
    const geo = new THREE.SphereGeometry(1, 32, 16);
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*p; gl_Position.z = gl_Position.w*0.99999; }`,
      fragmentShader: `
        uniform vec3 uZenith, uHorizon, uSunDir, uSunCol; uniform sampler2D uClouds; uniform float uCloudCover, uTime, uNight;
        varying vec3 vDir;
        float hash(vec3 p){ p = fract(p*0.3183099+0.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
        void main(){
          vec3 d = normalize(vDir);
          float h = clamp(d.y, -0.2, 1.0);
          vec3 col = mix(uHorizon, uZenith, pow(smoothstep(0.0, 0.65, max(h, 0.0)), 0.75));
          if (d.y < 0.0) col = mix(uHorizon*0.85, uHorizon*0.6, clamp(-d.y*4.0,0.0,1.0));
          float sd = max(dot(d, uSunDir), 0.0);
          col += uSunCol * (pow(sd, 900.0)*6.0 + pow(sd, 12.0)*0.25 + pow(sd,3.0)*0.08) * (1.0 - uNight*0.9);
          // stars at night
          if (uNight > 0.01 && d.y > 0.0) { float s = hash(floor(d*420.0)); col += vec3(step(0.9975, s) * uNight * (0.5+0.5*sin(uTime*3.0+s*50.0))); }
          // clouds on a plane projected onto the dome
          if (d.y > 0.01) {
            vec2 uv = d.xz / (d.y + 0.12) * 0.22 + vec2(uTime*0.002, uTime*0.0007);
            float c = texture2D(uClouds, uv).r;
            c = smoothstep(1.0 - uCloudCover, 1.0 - uCloudCover + 0.35, c);
            float lit = 0.75 + 0.25*pow(sd, 4.0);
            vec3 ccol = mix(uHorizon*1.1, vec3(1.0), 0.55) * lit * (1.0 - uNight*0.85);
            col = mix(col, ccol, c * smoothstep(0.01, 0.15, d.y) * 0.92);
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
    // sun path: rises in the east (+x), noon high in the south (-z)
    const ang = ((h - 6) / 12) * Math.PI;
    const elev = Math.sin(ang) * 0.95;
    this.sunDir.set(Math.cos(ang) * 0.8, elev, -0.45 - Math.sin(ang) * 0.3).normalize();
    const night = clamp(1 - (this.sunDir.y + 0.08) / 0.2, 0, 1);
    this.night = night;
    const oc = this.overcast;
    const dim = 1 - oc * 0.55;
    const toLin = (c) => new THREE.Color(c[0], c[1], c[2]);
    const grey = (c, f) => [lerp(c[0], (c[0] + c[1] + c[2]) / 3, f), lerp(c[1], (c[0] + c[1] + c[2]) / 3, f), lerp(c[2], (c[0] + c[1] + c[2]) / 3, f)];
    this.uniforms.uZenith.value.copy(toLin(grey(k.zen, oc * 0.7))).multiplyScalar(dim);
    this.uniforms.uHorizon.value.copy(toLin(grey(k.hor, oc * 0.7))).multiplyScalar(lerp(1, 0.85, oc));
    this.uniforms.uSunCol.value.copy(toLin(k.sun));
    this.uniforms.uNight.value = night;
    this.uniforms.uCloudCover.value = lerp(0.42, 0.95, oc);
    // lights (moonlight keeps the world readable at night)
    const sunUp = this.sunDir.y > -0.02;
    const lightDir = sunUp ? this.sunDir : new THREE.Vector3(-0.3, 0.7, 0.4).normalize();
    this.sun.color.copy(sunUp ? toLin(k.sun) : new THREE.Color(0.55, 0.65, 0.95));
    this.sun.intensity = sunUp ? k.si * (1 - oc * 0.75) * clamp(this.sunDir.y * 6, 0, 1) : 0.18;
    this.hemi.color.copy(toLin(grey(k.sky, oc * 0.5)));
    this.hemi.groundColor.copy(toLin(k.gnd));
    this.hemi.intensity = k.hi * (1 + oc * 0.15);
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
    f.color.copy(this.uniforms.uHorizon.value).lerp(new THREE.Color(0.6, 0.62, 0.65), oc * 0.4);
    f.near = this.fogNear * (1 - this.fogBoost * 0.85);
    f.far = this.fogFar * (1 - oc * 0.45) * (1 - this.fogBoost * 0.88);
  }
}
