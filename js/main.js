// Temporary bootstrap for terrain testing (replaced by the full game loop).
import * as THREE from 'three';
import { Terrain } from './world/terrain.js';
import { TerrainRenderer, createTerrainMaterial } from './world/terrainMesh.js';
import { MAPS, mapById, generateMap } from './world/maps.js';
import { buildGroundTextures, buildMacroTexture } from './gfx/textures.js';
import { Sky } from './gfx/sky.js';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 3000);

const mapDef = mapById(params.get('map') || 'countryside');
const t0 = performance.now();
const terrain = new Terrain({ N: 1024, cell: 0.2, chunk: 64 });
const info = generateMap(terrain, mapDef, params.get('seed') || 'test');
const t1 = performance.now();
const ground = buildGroundTextures(mapDef.palette, 512, 7);
const macro = buildMacroTexture(256, 5);
const t2 = performance.now();
const mat = createTerrainMaterial(ground, macro);
mat.userData.uniforms.uStrata.value.set(terrain.strata.topsoil, terrain.waterLevel, 0, 0);
const tr = new TerrainRenderer(terrain, mat, scene, 'medium');
const sky = new Sky(scene, renderer, { hours: mapDef.sky.hours, shadows: 'medium' });
sky.overcast = mapDef.sky.overcast;
const cx = +(params.get('cx') || info.spawn.x), cz = +(params.get('cz') || info.spawn.z);
tr.buildAll(cx, cz);
const t3 = performance.now();
console.log(`gen ${(t1 - t0).toFixed(0)}ms tex ${(t2 - t1).toFixed(0)}ms mesh ${(t3 - t2).toFixed(0)}ms`);

// test dig: a trench and a pile
if (params.get('dig')) {
  const out = { soil: 0, sub: 0, loose: 0, rubble: 0, gravel: 0, bank: 0, hitRock: false };
  for (let x = -6; x <= 6; x += 0.1) terrain.excavateDisc(cx + x, cz - 6, 0.8, terrain.heightAt(cx + x, cz - 6) - 2.2, out);
  for (let i = 0; i < 200; i++) terrain.deposit(cx + 4 + Math.random(), cz - 10 + Math.random(), 0.05);
  for (let i = 0; i < 400; i++) terrain.relax(50);
  tr.update(cx, cz, 1000);
}

let ang = +(params.get('ang') || 0.6), dist = +(params.get('dist') || 14), hgt = +(params.get('h') || 6);
function frame() {
  const tx = cx, tz = cz - 6;
  const px = tx + Math.sin(ang) * dist, pz = tz + Math.cos(ang) * dist;
  camera.position.set(px, terrain.heightAt(px, pz) + hgt, pz);
  camera.lookAt(tx, terrain.heightAt(tx, tz) - 0.5, tz);
  sky.update(1 / 60, new THREE.Vector3(tx, 0, tz));
  tr.update(camera.position.x, camera.position.z);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
document.getElementById('loading').classList.add('hide');
frame();
window.__ready = true;
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
