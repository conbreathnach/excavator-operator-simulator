// Chunked level-of-detail mesh for the deformable terrain plus its splat shader.
import * as THREE from 'three';
import { clamp } from '../core/util.js';
import { preset } from '../core/gfx.js';

const LOD_STEPS = [1, 2, 4, 8];

function buildIndex(n) {
  // main grid (n+1)^2 verts, then 4 skirts of (n+1) verts each.
  const W = n + 1;
  const idx = [];
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
      idx.push(a, c, d, a, d, b);
    }
  const base = W * W;
  const north = base, south = base + W, west = base + 2 * W, east = base + 3 * W;
  for (let i = 0; i < n; i++) {
    // north edge j=0 (faces -Z)
    let a = i, b = i + 1, as = north + i, bs = north + i + 1;
    idx.push(a, b, as, b, bs, as);
    // south edge j=n (faces +Z)
    a = n * W + i; b = a + 1; as = south + i; bs = south + i + 1;
    idx.push(a, as, b, b, as, bs);
  }
  for (let j = 0; j < n; j++) {
    // west edge i=0 (faces -X)
    let a = j * W, b = (j + 1) * W, as = west + j, bs = west + j + 1;
    idx.push(a, as, b, b, as, bs);
    // east edge i=n (faces +X)
    a = j * W + n; b = (j + 1) * W + n; as = east + j; bs = east + j + 1;
    idx.push(a, b, as, b, bs, as);
  }
  const arr = (W * W + 4 * W) > 65535 ? new Uint32Array(idx) : new Uint16Array(idx);
  return new THREE.BufferAttribute(arr, 1);
}

export function createTerrainMaterial(groundTex, macroTex, opts = {}) {
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  // low graphics: one texture sample per layer (no side-on sampling of steep faces) and no wet
  // sheen or puddle reflections
  if (opts.lq) mat.defines = { TERRAIN_LQ: '' };
  mat.userData.uniforms = {
    uGround: { value: groundTex },
    uMacro: { value: macroTex },
    uTexScale: { value: opts.texScale ?? 0.45 },
    uStrata: { value: new THREE.Vector4(0.35, -1000, 0, 0) },
    // 1: the natural surface turns to silt under water (turf, leaf litter); 0: it doesn't (a sandy beach)
    uSilt: { value: 1 },
    // large patches across the natural surface, tints mixed by a macro noise: on turf sunnier, yellower
    // fields and lusher hollows; on a hardcore yard dusty pale stretches and darker, damp, oily ones
    uPatchA: { value: new THREE.Vector3(...(opts.patch?.[0] || [1, 1, 1])) },
    uPatchB: { value: new THREE.Vector3(...(opts.patch?.[1] || [1, 1, 1])) },
    uPatchK: { value: opts.patch ? opts.patch[2] : 0 },
    // a pass or two of wheels or tracks flattens the surface before it tears up: paler bent grass,
    // darker packed sand or snow
    uFlat: { value: new THREE.Vector3(...(opts.flat || [1, 1, 1])) },
    // 1 where the natural surface is itself crushed stone: spread or tipped gravel looks like it
    uGravelSurf: { value: opts.gravelSurf ? 1 : 0 },
    // a pegged-out job sprayed on the ground: centre and axis (x, z, cos, sin), half sizes, level, on
    uJobA: { value: new THREE.Vector4(0, 0, 1, 0) },
    uJobB: { value: new THREE.Vector4(1, 1, 0, 0) },
    uTint: { value: new THREE.Vector3(1, 1, 1) },
    // wet weather: x rain falling (0..1), y time; the sky and sun the wet ground and puddles reflect
    uWet: { value: new THREE.Vector2(0, 0) },
    uSkyHor: { value: new THREE.Color(0.6, 0.65, 0.7) },
    uSkyZen: { value: new THREE.Color(0.3, 0.4, 0.6) },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunGlint: { value: new THREE.Color(0, 0, 0) },
    uSurround: { value: new THREE.Vector4(0.1, 0.1, 0.1, 0.1) }, // what puddles mirror near the horizon: colour, height
    // a tipper's headlights: the bumper's ground point and brightness (w), and the way it faces
    uHead: { value: new THREE.Vector4(0, 0, 0, 0) },
    uHeadDir: { value: new THREE.Vector2(0, -1) },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, mat.userData.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 aTerr;
        attribute vec3 aMat;
        varying vec3 vWPos;
        varying vec3 vWN;
        varying vec4 vTerr;
        varying vec3 vMat;`
      )
      .replace(
        '#include <fog_vertex>',
        `#include <fog_vertex>
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWN = normalize(mat3(modelMatrix) * objectNormal);
        vTerr = aTerr;
        vMat = aMat;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform highp sampler2DArray uGround;
        uniform sampler2D uMacro;
        uniform float uTexScale;
        uniform vec4 uStrata;
        uniform float uSilt;
        uniform vec3 uPatchA;
        uniform vec3 uPatchB;
        uniform float uPatchK;
        uniform vec3 uFlat;
        uniform float uGravelSurf;
        uniform vec4 uJobA;
        uniform vec4 uJobB;
        uniform vec3 uTint;
        uniform vec2 uWet;
        uniform vec3 uSkyHor;
        uniform vec3 uSkyZen;
        uniform vec3 uSunDir;
        uniform vec3 uSunGlint;
        uniform vec4 uSurround;
        uniform vec4 uHead;
        uniform vec2 uHeadDir;
        varying vec3 vWPos;
        varying vec3 vWN;
        varying vec4 vTerr;
        varying vec3 vMat;
        vec4 layerSample(float layer, vec2 uvT, vec2 uvS, float steep) {
          vec4 c = texture(uGround, vec3(uvT, layer));
          #ifndef TERRAIN_LQ
          if (steep > 0.02) c = mix(c, texture(uGround, vec3(uvS, layer)), steep);
          #endif
          return c;
        }`
      )
      .replace(
        '#include <map_fragment>',
        `
        vec3 tn = normalize(vWN);
        float steep = smoothstep(0.42, 0.8, 1.0 - tn.y);
        vec2 sd = normalize(vec2(-tn.z, tn.x) + vec2(1e-4, 0.0));
        vec2 uvT = vWPos.xz * uTexScale;
        vec2 uvS = vec2(dot(vWPos.xz, sd), -vWPos.y * 1.3) * uTexScale;
        // the open ground is the bulk of the screen: a second, rotated and larger tiling of its texture,
        // faded in and out in patches, so it never repeats in rows
        vec2 uvT2 = mat2(0.8, 0.6, -0.6, 0.8) * uvT * 0.57 + vec2(0.31, 0.67);
        vec4 mac = texture2D(uMacro, vWPos.xz * 0.012);
        vec4 mac2 = texture2D(uMacro, vWPos.xz * 0.09 + vec2(0.37, 0.11));
        float nz = mac2.b - 0.5;
        float depth = vTerr.x - vWPos.y;
        float rockTop = vTerr.y;
        float loose = vTerr.z;
        float ao = vTerr.w;
        float dist = vMat.x;
        float ltype = vMat.y;
        float wl = smoothstep(0.006, 0.05, loose + nz * 0.02);
        float natural = 1.0 - wl;
        float wRock = max(smoothstep(-0.03, 0.03, rockTop - vWPos.y + nz * 0.12), step(0.004, vMat.z)) * natural;
        float soilW = natural - wRock;
        float atSurf = 1.0 - smoothstep(0.03, 0.14, abs(depth + nz * 0.04));
        float disturbed = smoothstep(0.3, 0.7, dist + nz * 0.6);
        // under the water the turf gives way to silt
        float sunk = smoothstep(uStrata.y + 0.02, uStrata.y - 0.2, vWPos.y + nz * 0.1) * uSilt;
        float mudK = disturbed + (1.0 - disturbed) * sunk;
        float surfW = soilW * atSurf * (1.0 - mudK);
        float mudW = soilW * atSurf * mudK;
        float baseW = max(soilW - surfW - mudW, 0.0);
        float wSub = smoothstep(-0.06, 0.06, depth - uStrata.x + nz * 0.3);
        float w[6];
        // hardcore spread over a yard of the same stone shows the yard's own texture, not rubble
        float hardW = wl * uGravelSurf * step(2.5, ltype);
        // the kind of spoil is a per-vertex value: a hard step on it cut straight-edged triangles of
        // topsoil through a clay heap. A noisy soft threshold mixes them in clumps, as dug soil lies.
        float lj = (mac2.g - 0.5) * 0.5 + (mac2.r - 0.5) * 0.2;
        float isClay = smoothstep(0.3, 0.7, ltype + lj), isRub = smoothstep(1.3, 1.7, ltype + lj);
        w[0] = surfW + hardW;
        w[1] = baseW * (1.0 - wSub) + wl * (1.0 - isClay);
        w[2] = baseW * wSub + wl * isClay * (1.0 - isRub);
        w[3] = wRock;
        w[4] = max(wl * isRub - hardW, 0.0);
        w[5] = mudW;
        float hb[6];
        vec3 cols[6];
        float maxH = -1.0;
        for (int i = 0; i < 6; i++) {
          hb[i] = -1.0;
          cols[i] = vec3(0.0);
          if (w[i] > 0.003) {
            vec4 c = layerSample(float(i), uvT, uvS, steep);
            #ifndef TERRAIN_LQ
            if (i == 0) c = mix(c, texture(uGround, vec3(uvT2, 0.0)), smoothstep(0.32, 0.68, mac2.r) * (1.0 - steep));
            #endif
            cols[i] = c.rgb;
            hb[i] = c.a * 0.6 + w[i];
            maxH = max(maxH, hb[i]);
          }
        }
        vec3 acc = vec3(0.0);
        float wsum = 0.0;
        for (int i = 0; i < 6; i++) {
          float b = max(hb[i] - maxH + 0.22, 0.0);
          acc += cols[i] * b;
          wsum += b;
        }
        vec3 gcol = acc / max(wsum, 1e-4);
        // break up tiling with large-scale tone variation
        gcol *= mix(0.84, 1.14, mac.r) * mix(vec3(1.04, 0.98, 0.94), vec3(0.95, 1.0, 1.05), mac.g);
        // big patches, metres across, so a field reads as a field and a yard as a worn yard
        gcol = mix(gcol, gcol * mix(uPatchA, uPatchB, smoothstep(0.25, 0.75, mac.b)), (surfW + hardW) * uPatchK);
        gcol = mix(gcol, gcol * uFlat, smoothstep(0.02, 0.13, dist) * surfW);
        // the engineer's spray line just outside a pegged-out job, gone where the ground is dug away
        if (uJobB.w > 0.5) {
          vec2 dj = vWPos.xz - uJobA.xy;
          vec2 lj = vec2(dj.x * uJobA.z - dj.y * uJobA.w, dj.x * uJobA.w + dj.y * uJobA.z);
          float o = max(abs(lj.x) - uJobB.x, abs(lj.y) - uJobB.y) + (mac2.g - 0.5) * 0.03;
          float paint = smoothstep(0.0, 0.025, o) * (1.0 - smoothstep(0.075, 0.11, o)) * smoothstep(uJobB.z + 0.06, uJobB.z + 0.2, vWPos.y);
          gcol = mix(gcol, vec3(0.98, 0.3, 0.1), paint * (0.8 + 0.2 * mac2.b));
        }
        // wet ground below the water table and in rain (uStrata.z); puddles on flat, worked ground (uStrata.w)
        float wet = max(smoothstep(uStrata.y + 0.15, uStrata.y - 0.05, vWPos.y), uStrata.z * (1.0 - steep * 0.5));
        float puddle = 0.0;
        float bare = 1.0 - surfW; // worked or dug ground: grass and leaf litter soak it up instead
        #ifndef TERRAIN_LQ
        if (uStrata.w > 0.002 && bare > 0.05) {
          // water gathers in hollows first (ruts, scrapes, the floor of a dig), then in dips on churned mud
          vec4 mac3 = texture2D(uMacro, vWPos.xz * 0.19 + vec2(0.71, 0.29));
          float hollow = smoothstep(0.03, 0.12, 1.0 - ao);
          float n = smoothstep(0.32, 0.68, mac3.r * 0.6 + mac2.g * 0.4);
          float field = (hollow * 0.7 + mudW * 0.4) * (0.2 + 1.5 * n) - wRock * 0.6;
          float th = mix(1.0, 0.5, uStrata.w);
          puddle = smoothstep(th, th + 0.035, field) * smoothstep(0.972, 0.993, tn.y) * smoothstep(0.35, 0.8, bare);
        }
        #endif
        gcol *= 1.0 - wet * mix(0.4, 0.2, surfW);
        gcol = mix(gcol, gcol * 0.4 + vec3(0.012, 0.011, 0.008), puddle);
        gcol *= uTint;
        diffuseColor.rgb *= gcol * mix(0.45, 1.0, ao);
        `
      )
      .replace(
        '#include <opaque_fragment>',
        `
        if (uHead.w > 0.001) {
          // dipped headlights: a beam widening ahead of the bumper, brightest a few metres out
          vec2 hd = vWPos.xz - uHead.xz;
          float along = dot(hd, uHeadDir), across = dot(hd, vec2(-uHeadDir.y, uHeadDir.x));
          if (along > 0.0 && along < 26.0 && abs(vWPos.y - uHead.y) < 6.0) {
            float hw = 1.1 + along * 0.3;
            float beam = smoothstep(0.0, 3.0, along) * pow(1.0 - along / 26.0, 1.7) * smoothstep(1.0, 0.35, abs(across) / hw);
            beam *= 0.5 + 0.5 * max(dot(tn, normalize(vec3(-uHeadDir.x, 0.6, -uHeadDir.y))), 0.0);
            outgoingLight += diffuseColor.rgb * vec3(1.0, 0.94, 0.82) * beam * uHead.w * 2.4;
          }
        }
        // wet soil has a dull sheen at grazing angles; puddles mirror the sky and glint in the sun
        float wetRefl = wet * mix(0.24, 0.07, surfW) + puddle * 0.8;
        #ifdef TERRAIN_LQ
        wetRefl = 0.0;
        #endif
        if (wetRefl > 0.003) {
          vec3 V = normalize(cameraPosition - vWPos);
          vec3 N = normalize(mix(tn, vec3(0.0, 1.0, 0.0), puddle));
          if (uWet.x > 0.01 && puddle > 0.01) {
            // raindrops ruffle the puddles
            vec2 rip = texture2D(uMacro, vWPos.xz * 1.9 + vec2(uWet.y * 0.37, -uWet.y * 0.29)).rg
              - texture2D(uMacro, vWPos.xz * 2.7 + vec2(-uWet.y * 0.31, uWet.y * 0.41)).gr;
            N = normalize(N + vec3(rip.x, 0.0, rip.y) * 0.09 * uWet.x * puddle);
          }
          float ndv = max(dot(N, V), 0.0);
          float fres = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
          vec3 R = reflect(-V, N);
          // low in the reflection: the trees, walls and buildings round the site; higher up, the sky
          vec3 skyR = mix(uSurround.rgb, mix(uSkyHor, uSkyZen, smoothstep(0.0, 0.7, R.y)), smoothstep(uSurround.w * 0.6, uSurround.w * 1.25 + 0.02, R.y));
          outgoingLight = mix(outgoingLight, skyR, clamp(fres * wetRefl * mix(0.45, 1.0, puddle), 0.0, 0.75));
          float gl = pow(max(dot(R, uSunDir), 0.0), mix(28.0, 700.0, puddle));
          outgoingLight += uSunGlint * gl * wetRefl * mix(0.12, 2.5, puddle);
        }
        #include <opaque_fragment>`
      );
  };
  mat.customProgramCacheKey = () => (opts.lq ? 'terrainSplat2lq' : 'terrainSplat2');
  return mat;
}

class Chunk {
  constructor(ci, cj) {
    this.ci = ci;
    this.cj = cj;
    this.lod = -1;
    this.mesh = null;
    this.wantLod = 0;
    this.minY = 0;
    this.maxY = 0;
  }
}

export class TerrainRenderer {
  constructor(terrain, material, scene, quality) {
    this.t = terrain;
    this.material = material;
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'terrain';
    scene.add(this.group);
    this.indexByLod = LOD_STEPS.map((s) => buildIndex(terrain.chunk / s));
    this.chunks = [];
    const n = terrain.chunksPerSide;
    for (let cj = 0; cj < n; cj++) for (let ci = 0; ci < n; ci++) this.chunks.push(new Chunk(ci, cj));
    this.setQuality(quality);
  }

  setQuality(q) {
    // distance thresholds for LOD0..2 (beyond -> LOD3)
    const P = preset(q), k = P.terrLod;
    this.lodDist = [16 * k, 36 * k, 74 * k];
    this.shadowDist = 30;
    this.castShadow = P.terrShadow;
  }

  chooseLod(ch, cx, cz) {
    const t = this.t, c = t.chunk * t.cell;
    const x0 = t.wx(ch.ci * t.chunk), z0 = t.wz(ch.cj * t.chunk);
    const dx = Math.max(x0 - cx, 0, cx - (x0 + c));
    const dz = Math.max(z0 - cz, 0, cz - (z0 + c));
    const d = Math.sqrt(dx * dx + dz * dz);
    let lod = 3;
    for (let i = 0; i < 3; i++) if (d < this.lodDist[i]) { lod = i; break; }
    // hysteresis: keep finer LOD a little longer
    if (ch.lod >= 0 && lod === ch.lod + 1 && d < this.lodDist[ch.lod] * 1.12) lod = ch.lod;
    return { lod, d };
  }

  // Build or refresh a chunk's geometry.
  build(ch, lod) {
    const t = this.t, s = LOD_STEPS[lod], n = t.chunk / s, W = n + 1, NW = t.N + 1;
    const vcount = W * W + 4 * W;
    let geo = ch.mesh && ch.lod === lod ? ch.mesh.geometry : null;
    if (!geo) {
      geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vcount * 3), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(vcount * 3), 3));
      geo.setAttribute('aTerr', new THREE.BufferAttribute(new Float32Array(vcount * 4), 4));
      geo.setAttribute('aMat', new THREE.BufferAttribute(new Float32Array(vcount * 3), 3));
      geo.setIndex(this.indexByLod[lod]);
    }
    const pos = geo.attributes.position.array, nor = geo.attributes.normal.array;
    const ter = geo.attributes.aTerr.array, mat = geo.attributes.aMat.array;
    const H = t.h, H0 = t.h0, R = t.rock, L = t.loose, D = t.dist, LT = t.ltype, CR = t.crust;
    const i0 = ch.ci * t.chunk, j0 = ch.cj * t.chunk;
    const cell = t.cell, N = t.N;
    let minY = 1e9, maxY = -1e9;
    const aoR1 = 2 * s, aoR2 = 7 * s;
    const hAt = (i, j) => H[clamp(j, 0, N) * NW + clamp(i, 0, N)];
    for (let vj = 0; vj < W; vj++) {
      const j = j0 + vj * s;
      for (let vi = 0; vi < W; vi++) {
        const i = i0 + vi * s;
        const k = j * NW + i;
        const v = vj * W + vi;
        const h = H[k];
        pos[v * 3] = (i - N / 2) * cell;
        pos[v * 3 + 1] = h;
        pos[v * 3 + 2] = (j - N / 2) * cell;
        if (h < minY) minY = h;
        if (h > maxY) maxY = h;
        // normal from central differences at the LOD spacing
        const hl = hAt(i - s, j), hr = hAt(i + s, j), hd = hAt(i, j - s), hu = hAt(i, j + s);
        let nx = hl - hr, ny = 2 * s * cell, nz = hd - hu;
        const nl = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
        nor[v * 3] = nx * nl; nor[v * 3 + 1] = ny * nl; nor[v * 3 + 2] = nz * nl;
        // cheap ambient occlusion from surrounding heights
        let occ = 0;
        const a1 = hAt(i + aoR1, j) + hAt(i - aoR1, j) + hAt(i, j + aoR1) + hAt(i, j - aoR1);
        const a2 = hAt(i + aoR2, j + aoR2) + hAt(i - aoR2, j - aoR2) + hAt(i - aoR2, j + aoR2) + hAt(i + aoR2, j - aoR2);
        occ += Math.max(0, a1 * 0.25 - h) / (aoR1 * cell);
        occ += Math.max(0, a2 * 0.25 - h) / (aoR2 * cell * 1.41) * 0.8;
        const ao = 1 / (1 + occ * 0.9);
        ter[v * 4] = H0[k]; ter[v * 4 + 1] = R[k]; ter[v * 4 + 2] = L[k]; ter[v * 4 + 3] = ao;
        mat[v * 3] = D[k] / 255; mat[v * 3 + 1] = LT[k]; mat[v * 3 + 2] = CR[k];
      }
    }
    // skirts
    const skirt = 0.6 + s * 0.35;
    const copy = (dst, src, drop) => {
      pos[dst * 3] = pos[src * 3]; pos[dst * 3 + 1] = pos[src * 3 + 1] - drop; pos[dst * 3 + 2] = pos[src * 3 + 2];
      nor[dst * 3] = nor[src * 3]; nor[dst * 3 + 1] = nor[src * 3 + 1]; nor[dst * 3 + 2] = nor[src * 3 + 2];
      for (let c = 0; c < 4; c++) ter[dst * 4 + c] = ter[src * 4 + c];
      mat[dst * 3] = mat[src * 3]; mat[dst * 3 + 1] = mat[src * 3 + 1]; mat[dst * 3 + 2] = mat[src * 3 + 2];
    };
    const base = W * W;
    for (let q = 0; q < W; q++) {
      copy(base + q, q, skirt);
      copy(base + W + q, n * W + q, skirt);
      copy(base + 2 * W + q, q * W, skirt);
      copy(base + 3 * W + q, q * W + n, skirt);
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.normal.needsUpdate = true;
    geo.attributes.aTerr.needsUpdate = true;
    geo.attributes.aMat.needsUpdate = true;
    const cx = (i0 + t.chunk / 2 - N / 2) * cell, cz = (j0 + t.chunk / 2 - N / 2) * cell;
    const half = (t.chunk * cell) / 2;
    const cy = (minY + maxY) / 2;
    if (!geo.boundingSphere) geo.boundingSphere = new THREE.Sphere();
    geo.boundingSphere.center.set(cx, cy - skirt / 2, cz);
    geo.boundingSphere.radius = Math.sqrt(2 * half * half + ((maxY - minY + skirt) / 2) ** 2);
    if (!geo.boundingBox) geo.boundingBox = new THREE.Box3();
    geo.boundingBox.min.set(cx - half, minY - skirt, cz - half);
    geo.boundingBox.max.set(cx + half, maxY, cz + half);
    ch.minY = minY;
    ch.maxY = maxY;
    if (!ch.mesh) {
      ch.mesh = new THREE.Mesh(geo, this.material);
      ch.mesh.matrixAutoUpdate = false;
      ch.mesh.receiveShadow = true;
      ch.mesh.frustumCulled = true;
      this.group.add(ch.mesh);
    } else if (ch.mesh.geometry !== geo) {
      ch.mesh.geometry.dispose();
      ch.mesh.geometry = geo;
    }
    ch.lod = lod;
  }

  // Called every frame: handles LOD changes and dirty chunk rebuilds with a time budget.
  update(camX, camZ, budgetMs = 3) {
    const t = this.t, n = t.chunksPerSide;
    const start = performance.now();
    const pending = [];
    for (const ch of this.chunks) {
      const { lod, d } = this.chooseLod(ch, camX, camZ);
      ch.wantLod = lod;
      ch.dist = d;
      const key = ch.cj * n + ch.ci;
      if (ch.lod !== lod || t.dirty.has(key)) pending.push(ch);
      if (ch.mesh) ch.mesh.castShadow = this.castShadow && d < this.shadowDist;
    }
    if (!pending.length) return;
    pending.sort((a, b) => a.dist - b.dist);
    let built = 0;
    for (const ch of pending) {
      const key = ch.cj * n + ch.ci;
      // chunks without a mesh must be built immediately
      if (built > 0 && ch.mesh && performance.now() - start > budgetMs) break;
      this.build(ch, ch.wantLod);
      t.dirty.delete(key);
      built++;
    }
  }

  buildAll(camX = 0, camZ = 0) {
    const n = this.t.chunksPerSide;
    for (const ch of this.chunks) {
      const { lod } = this.chooseLod(ch, camX, camZ);
      this.build(ch, lod);
      this.t.dirty.delete(ch.cj * n + ch.ci);
    }
  }

  dispose() {
    for (const ch of this.chunks) if (ch.mesh) ch.mesh.geometry.dispose();
    this.scene.remove(this.group);
  }
}

// What a bucket carries: the same ground textures as the terrain (the loose soil, clay and stone
// layers, mixed by what is in the load), mapped in the bucket's own frame so the texture rides with
// the load. It shares the terrain's uniforms, so rain darkens both alike.
export function createLoadMaterial(terrainMat) {
  const TU = terrainMat.userData.uniforms;
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  mat.userData.uniforms = {
    uGround: TU.uGround, uMacro: TU.uMacro, uTexScale: TU.uTexScale, uStrata: TU.uStrata, uTint: TU.uTint,
    uMix: { value: new THREE.Vector3(1, 0, 0) }, // soil, clay, stone (rubble and gravel)
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, mat.userData.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vLPos;
        varying vec3 vLN;`)
      .replace('#include <fog_vertex>', `#include <fog_vertex>
        vLPos = position;
        vLN = normal;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform highp sampler2DArray uGround;
        uniform sampler2D uMacro;
        uniform float uTexScale;
        uniform vec4 uStrata;
        uniform vec3 uTint;
        uniform vec3 uMix;
        varying vec3 vLPos;
        varying vec3 vLN;
        vec3 tri(float layer, vec3 bw) {
          vec3 p = vLPos * uTexScale;
          return texture(uGround, vec3(p.zy, layer)).rgb * bw.x
               + texture(uGround, vec3(p.xz, layer)).rgb * bw.y
               + texture(uGround, vec3(p.xy, layer)).rgb * bw.z;
        }`)
      .replace('#include <map_fragment>', `
        vec3 bw = pow(abs(normalize(vLN)), vec3(4.0));
        bw /= max(bw.x + bw.y + bw.z, 1e-4);
        vec3 lc = vec3(0.0);
        if (uMix.x > 0.01) lc += tri(1.0, bw) * uMix.x;
        if (uMix.y > 0.01) lc += tri(2.0, bw) * uMix.y;
        if (uMix.z > 0.01) lc += tri(4.0, bw) * uMix.z;
        lc /= max(uMix.x + uMix.y + uMix.z, 1e-4);
        lc *= mix(0.88, 1.1, texture2D(uMacro, vLPos.xz * 0.35 + vLPos.y * 0.2).r);
        lc *= 1.0 - uStrata.z * 0.4;
        diffuseColor.rgb *= lc * uTint;`);
  };
  mat.customProgramCacheKey = () => 'bucket-load';
  return mat;
}
