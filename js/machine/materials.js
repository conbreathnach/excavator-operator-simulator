// Shared materials for machines and props.
import * as THREE from 'three';
import { markShared } from '../gfx/dispose.js';
import { paintGrime, steelTexture, rubberTexture, treadPlate, textTexture } from '../gfx/textures.js';
import { mirrorMaterial } from '../gfx/mirror.js';

let cache = null;

// Cab glass: clear when looked straight through, a mirror at a slant. glassFrom() clears it for the
// operator's own view: from the seat a pane is something you forget about.
function glassMaterial(env) {
  const m = new THREE.MeshPhongMaterial({
    color: 0x6d8794, specular: 0x777777, shininess: 120, transparent: true, opacity: 0.2,
    envMap: env, reflectivity: 0.3, combine: THREE.MixOperation, side: THREE.DoubleSide, depthWrite: false,
  });
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>',
      'diffuseColor.a = mix( diffuseColor.a, min( 0.8, diffuseColor.a * 3.5 ), pow( 1.0 - abs( dot( normalize( vViewPosition ), normal ) ), 3.0 ) );\n#include <opaque_fragment>');
  };
  m.customProgramCacheKey = () => 'cabglass';
  return m;
}
export function glassFrom(inside) { if (_glass) _glass.opacity = inside ? 0.035 : 0.2; }
let _glass = null;

function envTexture() {
  // simple equirectangular sky/ground gradient used for chrome & glass reflections
  const w = 128, h = 64;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1); // 0 top (sky) .. 1 bottom
    let c;
    if (v < 0.5) {
      const t = v / 0.5;
      c = [0.45 + t * 0.4, 0.62 + t * 0.28, 0.9 + t * 0.05];
    } else {
      const t = (v - 0.5) / 0.5;
      c = [0.55 - t * 0.25, 0.5 - t * 0.25, 0.42 - t * 0.22];
    }
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const sun = v < 0.4 && Math.abs(x / w - 0.3) < 0.05 && Math.abs(v - 0.25) < 0.08 ? 0.5 : 0;
      data[i] = Math.min(255, (c[0] + sun) * 255);
      data[i + 1] = Math.min(255, (c[1] + sun) * 255);
      data[i + 2] = Math.min(255, (c[2] + sun * 0.8) * 255);
      data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, w, h);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// Daylight bounces all round a cab with glass on every side, far more than the sky light that
// reaches the inside of a roofed box: lift the dark plastics by a share of their own colour.
// The game scales it with the daylight (uBounce).
export const interiorBounce = { value: 0.6 };
function bounceLit(m) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uBounce = interiorBounce;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uBounce;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += diffuseColor.rgb * uBounce;');
  };
  m.customProgramCacheKey = () => 'bounce';
  return m;
}

export function getMaterials() {
  if (cache) return cache;
  const env = envTexture();
  const grime = paintGrime(256, 3);
  const steel = steelTexture(256, 8, [0.9, 0.9, 0.9]);
  const rub = rubberTexture(128, 12, 0.9);
  const tread = treadPlate(128, 1.7);
  cache = {
    env,
    paint: new THREE.MeshLambertMaterial({ vertexColors: true, map: grime }),
    steel: new THREE.MeshLambertMaterial({ vertexColors: true, map: steel }),
    rubber: new THREE.MeshLambertMaterial({ vertexColors: true, map: rub }),
    tread: new THREE.MeshLambertMaterial({ vertexColors: true, map: tread }),
    chrome: new THREE.MeshPhongMaterial({ color: 0xc9cfd4, specular: 0xffffff, shininess: 120, envMap: env, reflectivity: 0.55, combine: THREE.MixOperation }),
    pin: new THREE.MeshPhongMaterial({ color: 0x8d9296, specular: 0x999999, shininess: 60, envMap: env, reflectivity: 0.25, combine: THREE.MixOperation }),
    glass: (_glass = glassMaterial(env)),
    mirror: mirrorMaterial(),
    lens: new THREE.MeshBasicMaterial({ color: 0xfff4dc }),
    lensOrange: new THREE.MeshBasicMaterial({ color: 0xff8a10 }),
    lensRed: new THREE.MeshBasicMaterial({ color: 0xc01010 }),
    interior: bounceLit(new THREE.MeshLambertMaterial({ vertexColors: true })),
    decal: (text, color = '#111', w = 512, h = 128, size = 84) => new THREE.MeshLambertMaterial({ map: textTexture(text, { color, w, h, size, italic: true }), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
  };
  // every machine uses these: a machine or tool going away leaves them be (decals are its own)
  markShared(env);
  for (const k in cache) if (cache[k] && cache[k].isMaterial) markShared(cache[k]);
  return cache;
}
