// Rain (or snowfall on the winter site): drops animated entirely in the vertex shader inside a
// box that follows the camera, so it costs one draw call and no per-frame CPU work.
// Rain is drawn as short streaks, snow as soft round flakes that drift and sway.
import * as THREE from 'three';

export class Rain {
  constructor(scene, opts = {}) {
    const count = opts.count || 2400;
    const snow = (this.snow = !!opts.snow);
    const per = snow ? 1 : 2;
    const pos = new Float32Array(count * per * 3);
    const seed = new Float32Array(count * per * 4);
    for (let i = 0; i < count; i++) {
      const x = Math.random(), y = Math.random(), z = Math.random(), s = Math.random();
      for (let k = 0; k < per; k++) {
        const o = i * per + k;
        pos[o * 3] = 0; pos[o * 3 + 1] = k; pos[o * 3 + 2] = 0;
        seed[o * 4] = x; seed[o * 4 + 1] = y; seed[o * 4 + 2] = z; seed[o * 4 + 3] = s;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
    const box = snow ? new THREE.Vector3(28, 16, 28) : new THREE.Vector3(36, 22, 36);
    this.uniforms = {
      uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uBox: { value: box },
      uWind: { value: new THREE.Vector2(1.2, 0.4) }, uAmount: { value: 0 }, uColor: { value: new THREE.Color(0.7, 0.75, 0.82) },
      uScale: { value: 600 },
    };
    const common = `
      attribute vec4 seed;
      uniform float uTime, uAmount, uScale;
      uniform vec3 uCam, uBox;
      uniform vec2 uWind;
      varying float vA;`;
    const wrap = `
      vec3 base = uCam - uBox * 0.5;
      p = mod(p - base, uBox) + base;`;
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: snow ? `${common}
        void main() {
          float speed = 0.9 + seed.w * 0.7;
          vec3 p = seed.xyz * uBox;
          p.y -= uTime * speed;
          p.xz += uWind * uTime * 0.6;
          // flakes flutter as they fall
          float ph = seed.w * 40.0;
          p.x += sin(uTime * (0.9 + seed.w) + ph) * 0.35;
          p.z += cos(uTime * (0.7 + seed.x) + ph * 1.3) * 0.35;
          ${wrap}
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(uScale * (0.035 + seed.x * 0.03) / max(0.3, -mv.z), 1.0, 14.0);
          vA = step(seed.w, uAmount) * 0.9;
        }` : `${common}
        void main() {
          float speed = 8.5 + seed.w * 3.0;
          vec3 p = seed.xyz * uBox;
          p.y -= uTime * speed;
          p.xz += uWind * uTime;
          ${wrap}
          vec3 dir = normalize(vec3(uWind.x, -speed, uWind.y));
          p += dir * position.y * 0.55;
          vA = step(seed.w, uAmount) * (0.25 + 0.35 * position.y);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: snow ? `
        uniform vec3 uColor;
        varying float vA;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          float a = vA * smoothstep(0.5, 0.15, length(d));
          if (a <= 0.01) discard;
          gl_FragColor = vec4(uColor, a);
        }` : `
        uniform vec3 uColor;
        varying float vA;
        void main() {
          if (vA <= 0.001) discard;
          gl_FragColor = vec4(uColor, vA);
        }`,
    });
    this.mesh = snow ? new THREE.Points(g, mat) : new THREE.LineSegments(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 5;
    scene.add(this.mesh);
    this.amount = 0;
  }

  setAmount(a) {
    this.amount = a;
    this.uniforms.uAmount.value = a;
    this.mesh.visible = a > 0.001;
  }

  // light: 0 (night) .. 1 (day); pixelHeight scales the snowflake size with the screen
  update(dt, camPos, light = 1, pixelHeight = 0) {
    if (!this.mesh.visible) return;
    this.uniforms.uTime.value += dt;
    this.uniforms.uCam.value.copy(camPos);
    if (pixelHeight) this.uniforms.uScale.value = pixelHeight * 0.9;
    const l = 0.35 + 0.55 * light;
    if (this.snow) this.uniforms.uColor.value.setRGB(0.95 * l, 0.96 * l, 1.0 * l);
    else this.uniforms.uColor.value.setRGB(0.7 * l, 0.75 * l, 0.82 * l);
  }

  dispose() {
    this.mesh.parent && this.mesh.parent.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
