// The site itself behind the menu: the ground, buildings, water and growth the game will build from
// this map and seed, with the machine parked where the work starts. No physics, props or effects:
// only what can be seen. It is built in steps, between frames, and stays hidden until it is whole.
import { Terrain } from '../world/terrain.js';
import { TerrainRenderer, createTerrainMaterial } from '../world/terrainMesh.js';
import { mapById, generateMap } from '../world/maps.js';
import { buildGroundTextures, buildMacroTexture } from '../gfx/textures.js';
import { Scenery } from '../world/scenery.js';
import { Water } from '../world/water.js';
import { Decor } from '../world/decor.js';
import { preset } from '../core/gfx.js';

const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

export class SitePreview {
  constructor(scene, renderer, sky, mapId, seed, quality = 'medium') {
    Object.assign(this, { scene, renderer, sky, mapId, seed, quality });
    this.key = mapId + '|' + seed;
    this.ready = false;
    this.objs = [];
    this._known = new Set(scene.children);
  }

  // what the last step added to the scene: kept, and hidden until the site is whole
  _adopt() {
    for (const o of this.scene.children) if (!this._known.has(o)) { this._known.add(o); this.objs.push(o); o.visible = false; }
  }

  // stale() tells when a newer site was asked for: then it stops and returns false
  async build(stale) {
    const { scene, renderer, sky, seed, quality } = this;
    const mapDef = (this.mapDef = mapById(this.mapId));
    const P = preset(quality);
    await frame();
    if (stale()) return false;
    const terrain = (this.terrain = new Terrain({ N: 1024, cell: 0.2, chunk: 64 }));
    const info = (this.info = generateMap(terrain, mapDef, seed));
    await frame();
    if (stale()) return false;
    this.scenery = new Scenery(scene, terrain, mapDef, info, seed, { quality, renderer });
    this._adopt();
    await frame();
    if (stale()) return false;
    // the ground material as the game makes it
    const ground = buildGroundTextures(mapDef.palette, quality === 'low' ? 256 : 512, 7);
    const macro = buildMacroTexture(256, 5);
    const surf = (mapDef.palette || {}).surface;
    const patch = surf === 'grass' ? [[0.86, 0.95, 0.8], [1.22, 1.16, 0.84], 0.8] : surf === 'gravel' ? [[0.8, 0.79, 0.77], [1.16, 1.14, 1.09], 0.75]
      : surf === 'forest' ? [[0.78, 1.0, 0.62], [1.32, 1.2, 1.02], 0.9] : null;
    const flat = { grass: [1.22, 1.16, 0.8], forest: [0.84, 0.8, 0.76], snow: [0.84, 0.88, 0.95], sand: [0.86, 0.84, 0.82], laterite: [0.86, 0.83, 0.82], gravel: [0.9, 0.9, 0.9] }[surf];
    const mat = (this.mat = createTerrainMaterial(ground, macro, { lq: P.terrLQ, patch, flat, gravelSurf: !!(mapDef.palette || {}).yard }));
    const TU = mat.userData.uniforms;
    TU.uStrata.value.set(terrain.strata.topsoil, terrain.waterLevel, 0, 0);
    TU.uSilt.value = mapDef.id === 'coast' || mapDef.id === 'desert' ? 0 : 1;
    TU.uSkyHor.value = sky.uniforms.uHorizon.value;
    TU.uSkyZen.value = sky.uniforms.uZenith.value;
    TU.uSunDir.value = sky.sunDir;
    const sp = info.spawn;
    this.terrainR = new TerrainRenderer(terrain, mat, scene, quality);
    this.terrainR.buildAll(sp.x, sp.z);
    this._adopt();
    await frame();
    if (stale()) return false;
    this.water = new Water(scene, terrain, mapDef, sky);
    this.decor = new Decor(scene, terrain, mapDef, seed, { quality, colliders: this.scenery.colliders, head: TU.uHead, headDir: TU.uHeadDir });
    this._adopt();
    // where the machine stands: the spawn point, on the ground, facing the work
    this.spot = { x: sp.x, z: sp.z, y: terrain.heightAt(sp.x, sp.z), yaw: sp.yaw || 0 };
    this.ready = true;
    return true;
  }

  setVisible(v) { for (const o of this.objs) o.visible = v; }

  update(dt, cam) {
    if (!this.ready) return;
    this.water.update(dt);
    this.scenery.update(dt, cam, null);
    this.decor.update(dt, cam);
  }

  dispose() {
    if (this.decor) this.decor.dispose();
    if (this.water) this.water.dispose();
    if (this.terrainR) this.terrainR.dispose();
    if (this.scenery) this.scenery.dispose();
    if (this.mat) {
      const TU = this.mat.userData.uniforms;
      for (const k in TU) { const v = TU[k] && TU[k].value; if (v && v.isTexture) v.dispose(); }
      this.mat.dispose();
    }
    for (const o of this.objs) if (o.parent) o.parent.remove(o);
    this.objs.length = 0;
  }
}
