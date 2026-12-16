// One running site: world, machine, camera, HUD and the fixed-step simulation loop.
import * as THREE from 'three';
import { disposeTree } from '../gfx/dispose.js';
import { Terrain } from '../world/terrain.js';
import { TerrainRenderer, createTerrainMaterial } from '../world/terrainMesh.js';
import { mapById, generateMap, GEN_VERSION } from '../world/maps.js';
import { buildGroundTextures, buildMacroTexture } from '../gfx/textures.js';
import { Sky } from '../gfx/sky.js';
import { Scenery } from '../world/scenery.js';
import { Water } from '../world/water.js';
import { Decor } from '../world/decor.js';
import { Statics } from '../world/statics.js';
import { Physics, loadRapier } from '../world/physics.js';
import { Props } from '../world/props.js';
import { SoilParticles, Dust } from '../gfx/particles.js';
import { SoilStream } from '../gfx/soilstream.js';
import { WaterFx } from '../gfx/waterfx.js';
import { Excavator } from '../machine/excavator.js';
import { createMachine } from '../machine/vehicle.js';
import { CameraRig } from './camera.js';
import { Hud } from '../ui/hud.js';
import { Rain } from '../gfx/rain.js';
import { TruckSystem } from '../world/truck.js';
import { ToolYard } from '../world/toolyard.js';
import { TreeFelling } from '../world/felling.js';
import { Demolition } from '../world/demolition.js';
import { Jobs } from './jobs.js';
import { interiorBounce } from '../machine/materials.js';
import { setMirrorGround, updateMirror } from '../gfx/mirror.js';
import { preset, physPreset } from '../core/gfx.js';
import { DETAIL } from '../gfx/geom.js';

// how high the surroundings stand, seen from the site (the sine of the angle): what puddles mirror near the horizon
const SURROUND = { city: 0.32, quarry: 0.28, forest: 0.26, countryside: 0.09, winter: 0.1, desert: 0.04, coast: 0.05, ireland: 0.1, sweden: 0.16, mine: 0.3 };
const STEP = 1 / 60;

function soilColors(pal) {
  const dirt = pal.topsoil === 'sand' ? pal.sand : pal.dirt;
  const sub = pal.clay || dirt;
  const rock = pal.rubbleStones ? pal.rubbleStones[0] : pal.rock;
  const gravel = pal.fines || [(rock[0] + dirt[0]) / 2, (rock[1] + dirt[1]) / 2, (rock[2] + dirt[2]) / 2];
  return [dirt, sub, rock, gravel];
}

export class Game {
  constructor(renderer, input, opts) {
    this.renderer = renderer;
    this.input = input;
    this.opts = opts;
    this.settings = opts.settings || {};
    this.running = false;
    this.paused = false;
    this.acc = 0;
    this.time = 0;
    this.fps = 60;
    this.simMs = 0;
    this.listeners = {};
    this.ctrl = { boom: 0, stick: 0, bucket: 0, swing: 0, trackL: 0, trackR: 0, blade: 0, tilt: 0, rotate: 0, offset: 0, aux1: 0, aux2: 0 };
  }

  on(ev, fn) { (this.listeners[ev] || (this.listeners[ev] = [])).push(fn); }
  emit(ev, ...a) { for (const fn of this.listeners[ev] || []) fn(...a); }

  async init(progress = () => {}) {
    const o = this.opts;
    const tick = () => new Promise((r) => setTimeout(r, 0));
    this.mapDef = mapById(o.map);
    this.seed = o.seed || 'groundwork';
    // the graphics preset: model detail is set before anything is built
    const P = (this.gfx = preset(this.settings.quality));
    DETAIL.k = P.detail;
    const scene = (this.scene = new THREE.Scene());
    this.camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, P.view * 1.15 + 60);
    progress(0.08, 'Surveying the site…');
    await tick();
    const terrain = (this.terrain = new Terrain({ N: 1024, cell: 0.2, chunk: 64 }));
    this.info = generateMap(terrain, this.mapDef, this.seed);
    const q = this.settings.quality || 'medium';
    progress(0.22, 'Setting up the site…');
    await tick();
    // scenery levels its building pads, so it goes before saved edits and the terrain mesh
    this.scenery = new Scenery(scene, terrain, this.mapDef, this.info, this.seed, { quality: q, renderer: this.renderer });
    if (o.terrainChunks) terrain.importChunks(o.terrainChunks);
    progress(0.35, 'Mixing soils…');
    await tick();
    const ground = buildGroundTextures(this.mapDef.palette, q === 'low' ? 256 : q === 'ultra' ? 1024 : 512, 7);
    const macro = buildMacroTexture(256, 5);
    const surf = (this.mapDef.palette || {}).surface;
    // big patches across the natural ground: sunny and lush on turf, worn pale and damp dark on a
    // stone yard, green moss and dry pale needles on a forest floor
    const patch = surf === 'grass' ? [[0.86, 0.95, 0.8], [1.22, 1.16, 0.84], 0.8] : surf === 'gravel' ? [[0.8, 0.79, 0.77], [1.16, 1.14, 1.09], 0.75]
      : surf === 'forest' ? [[0.78, 1.0, 0.62], [1.32, 1.2, 1.02], 0.9] : null;
    const flat = { grass: [1.22, 1.16, 0.8], forest: [0.84, 0.8, 0.76], snow: [0.84, 0.88, 0.95], sand: [0.86, 0.84, 0.82], laterite: [0.86, 0.83, 0.82], gravel: [0.9, 0.9, 0.9] }[surf];
    this.terrainMat = createTerrainMaterial(ground, macro, { lq: P.terrLQ, patch, flat, gravelSurf: !!(this.mapDef.palette || {}).yard });
    setMirrorGround(ground, flat, this.mapDef.id);
    this.terrainMat.userData.uniforms.uStrata.value.set(terrain.strata.topsoil, terrain.waterLevel, 0, 0);
    this.terrainMat.userData.uniforms.uSilt.value = this.mapDef.id === 'coast' || this.mapDef.id === 'desert' ? 0 : 1;
    progress(0.55, 'Building the ground…');
    await tick();
    const spawn = this.info.spawn;
    this.terrainR = new TerrainRenderer(terrain, this.terrainMat, scene, q);
    this.terrainR.buildAll(spawn.x, spawn.z);
    progress(0.7, 'Lighting…');
    await tick();
    this.sky = new Sky(scene, this.renderer, { hours: o.hours ?? this.mapDef.sky.hours, shadows: this.settings.shadows || 'medium' });
    this.sky.setView(P.view, P.fogNear, this.camera);
    this.overcast = o.overcast ?? this.mapDef.sky.overcast;
    this.sky.overcast = this.overcast;
    this.timeFlow = !!o.timeFlow;
    this.fuelScale = 24; // diesel burns 24 times faster than real (Settings → Gameplay → Fuel use)
    this.playTime = o.playTime || 0;
    // rain, or snowfall on the winter site
    this.rain = new Rain(scene, { count: { low: 1200, medium: 2400, high: 3600, ultra: 5200 }[q] || 2400, snow: !!this.mapDef.snow });
    this.rainAmount = 0;
    this.setRain(o.rain || 0);
    // how soaked the ground is, and how far the puddles have spread (a site that starts in rain is already wet)
    const wt = Array.isArray(o.wet) ? o.wet : this.mapDef.snow ? [0, 0] : [(o.rain || 0) * 0.85, (o.rain || 0) * 0.55];
    this.wetness = +wt[0] || 0;
    this.puddles = +wt[1] || 0;
    const TU = this.terrainMat.userData.uniforms;
    TU.uSkyHor.value = this.sky.uniforms.uHorizon.value;
    TU.uSkyZen.value = this.sky.uniforms.uZenith.value;
    TU.uSunDir.value = this.sky.sunDir;
    this.water = new Water(scene, terrain, this.mapDef, this.sky);
    this.decor = new Decor(scene, terrain, this.mapDef, this.seed, { quality: q, colliders: this.scenery.colliders, head: this.terrainMat.userData.uniforms.uHead, headDir: this.terrainMat.userData.uniforms.uHeadDir });
    // effects
    // grains: as many as the physics quality allows
    this.phys = physPreset(this.settings.physics);
    this.particles = new SoilParticles(scene, terrain, this.phys.grains);
    this.particlesMs = 0;
    this.dust = new Dust(scene, 160);
    this.particles.dust = this.dust;
    // diesel exhaust from the stack
    this.smoke = new Dust(scene, 90);
    this.smoke.setColor(0.05, 0.048, 0.045);
    // white water churned up by a machine wading
    this.foam = new Dust(scene, 120);
    this.foam.setColor(0.8, 0.84, 0.84);
    const cols = soilColors(this.mapDef.palette);
    // the palette is in sRGB (the ground textures are painted from it); the clods and the
    // falling soil are lit as they are, so they get the linear colour. A clod is one flat colour with
    // half its faces in its own shade, where the ground's texture has pale grains lifting its average:
    // lifted to match, they don't fall as black lumps out of a brown bucket
    this.particles.setColors(cols.map((c) => c.map((v) => Math.min(1, Math.pow(v, 2.2) * 1.6))));
    this.stream = new SoilStream(scene, terrain, this.particles, this.dust);
    // spray, foam and mud where soil and steel go into the water
    this.waterFx = new WaterFx(scene, terrain, this.water, this.foam, this.mapDef.id);
    this.stream.setWater(this.waterFx);
    this.particles.setWater(this.waterFx);
    this.waterFx.chips = this.particles;
    // holes already broken in a frozen pond (saved game), with a few floes still in them
    if (o.ice && this.water.ice) for (const [x, z] of this.water.restoreIce(o.ice)) this.waterFx.floes.add(x, z, 0.2 + Math.random() * 0.3);
    this._mudOpts = { color: cols[0].map((c) => c * 0.62), size: 0.032 };
    const dc = cols[0];
    this.dust.setColor(Math.min(1, dc[0] * 1.6 + 0.12), Math.min(1, dc[1] * 1.6 + 0.12), Math.min(1, dc[2] * 1.6 + 0.12));
    progress(0.8, 'Fuelling the machine…');
    await tick();
    this.statics = new Statics(this.scenery.colliders);
    // loose objects simulated with Rapier
    await loadRapier();
    this.physics = new Physics({ terrain, statics: this.statics });
    // the demolition yard's buildings (before the props settle: they rest on what stands)
    this.demo = this.mapDef.demo ? new Demolition(this, o.demo || null) : null;
    this.physics.demo = this.demo;
    this.props = new Props(scene, this.physics, terrain, this.mapDef, this.seed, { scenery: this.scenery, statics: this.statics });
    this.props.settle(o.props ? 2 : 150);
    if (o.props) this.props.restore(o.props);
    this.decor.addSolids(this.props.footprints());
    if (this.demo) this.decor.addSolids(this.demo.footprints());
    // tipper lorries coming and going to be loaded
    this.trucks = new TruckSystem(this, o.trucks || null);
    this.particles.receivers.push(this.trucks);
    this.stickyBase = { countryside: 1.3, ireland: 1.45, desert: 0.2, coast: 0.2, mine: 0.8 }[this.mapDef.id] ?? 1;
    this.env = { scene, terrain, colliders: this.scenery.colliders, statics: this.statics, physics: this.physics, water: this.water, particles: this.particles, stream: this.stream, dust: this.dust, soilColors: cols, terrainMat: this.terrainMat, map: this.mapDef.id, snow: !!this.mapDef.snow, sticky: this.stickyBase, wet: this.wetness, grainMul: this.phys.grainMul };
    // trees that can be pushed over
    this.trees = new TreeFelling(this, o.trees || null);
    // a job at a time from the foreman, with pay (none required)
    this.jobs = new Jobs(this, o.jobs || null);
    this.env.trees = this.trees;
    this.env.demo = this.demo;
    this.env.props = this.props;
    const ms = o.machineState;
    this.ex = createMachine(this.env, {
      machine: o.machine || 'standard', livery: o.livery || 'yellow', loadout: o.loadout,
      x: ms ? ms.p[0] : spawn.x, z: ms ? ms.p[2] : spawn.z, yaw: spawn.yaw || 0,
    }, Excavator);
    if (ms) this.ex.restore(ms);
    this.physics.setMachine(this.ex);
    // spare attachments on site and the quick coupler that swaps them
    this.yard = new ToolYard(this, o.yard || null);
    this.camRig = new CameraRig(this.camera);
    this.camRig.statics = this.statics;
    if (this.settings.fov) this.camRig.fovCab = this.settings.fov;
    if (this.settings.autoLook === false) this.camRig.autoLook = false;
    if (typeof this.settings.sway === 'number') this.camRig.sway = this.settings.sway;
    this.hud = new Hud(document.getElementById('ui'));
    this.hud.grade.zero = terrain.heightAt(spawn.x, spawn.z);
    this.hud.onAction = (ev) => { if (!this.paused) this.handleEvent(ev); };
    if (this.settings.hud) { this.hud.showLevers = this.settings.hud.levers !== false; this.hud.showHelp = this.settings.hud.help !== false; this.hud.showGuide = !!this.settings.hud.guidance; this.hud.showScreen = this.settings.hud.guideScreen !== false; }
    // a site saved by another version of the generators: what was dug comes back, the rest is new
    if (o.machineState && (o.gen ?? 1) !== GEN_VERSION) this.hud.toast('This site was saved by an older version of the game: ground you hadn\'t dug may look a little different.', 6500);
    progress(0.95, 'Warming up hydraulics…');
    await tick();
    this.onResize();
    this._resize = () => this.onResize();
    addEventListener('resize', this._resize);
    // compile shaders up front to avoid hitches
    this.renderer.compile(scene, this.camera);
    progress(1, 'Ready');
  }

  onResize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dust.setPixelScale(h * this.renderer.getPixelRatio());
    this.smoke.setPixelScale(h * this.renderer.getPixelRatio());
    this.foam.setPixelScale(h * this.renderer.getPixelRatio());
    this.waterFx.setPixelScale(h * this.renderer.getPixelRatio());
    this._pxH = h * this.renderer.getPixelRatio();
  }

  start() {
    this.running = true;
    this._last = performance.now();
    const loop = (t) => {
      if (!this.running) return;
      this._raf = requestAnimationFrame(loop);
      this.frame(t);
    };
    this._raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this._raf);
  }

  setPaused(p) {
    this.paused = p;
    this.input.enabled = !p;
  }

  frame(t) {
    let dt = (t - this._last) / 1000;
    this._last = t;
    if (!(dt > 0)) dt = STEP;
    dt = Math.min(dt, 0.1);
    this.fps = this.fps * 0.95 + (1 / dt) * 0.05;
    const input = this.input;
    input.update(dt);
    for (const ev of input.takeEvents()) this.handleEvent(ev);
    const wheel = input.consumeWheel();
    if (!this.paused) {
      this.acc += dt;
      let n = 0;
      const t0 = performance.now();
      // behind (a slow frame): one double-length step rather than two, so a device that can't keep
      // up doesn't spend even longer catching up and fall further behind
      while (this.acc >= STEP && n < 3) {
        const h = this.acc >= 2 * STEP ? 2 * STEP : STEP;
        this.step(h);
        this.acc -= h;
        n++;
      }
      if (n === 3) this.acc = 0;
      this.simMs = this.simMs * 0.9 + (performance.now() - t0) * 0.1;
    }
    const ex = this.ex;
    if (!this.paused) {
      this.playTime += dt;
      // one game hour every two real minutes
      if (this.timeFlow) this.sky.hours = (this.sky.hours + dt / 120) % 24;
    }
    this.camRig.update(dt, ex, input.state.look, wheel, this.terrain);
    this.sky.update(dt, ex.root.position);
    updateMirror(this.sky, dt);
    this._underwater();
    interiorBounce.value = 0.6 * (1 - this.sky.night) * (1 - 0.3 * this.sky.overcast);
    ex.lamps.update(this.paused ? 0 : dt, this.sky, this);
    if (ex.gradeScreen) ex.gradeScreen.update(this.paused ? 0 : dt, this, this.hud.showScreen);
    if (this.gfx.glassRain) ex.cabRain.update(this.paused ? 0 : dt, this);
    else if (ex.cabRain.mesh) ex.cabRain.mesh.visible = false;
    if ((this._frames = (this._frames || 0) + 1) === 4) ex.lamps.prewarm(this.renderer, this.scene, this.camera);
    if (!this._lampHint && this.sky.night > 0.6 && !ex.lights && !this.paused) {
      this._lampHint = true;
      const key = input.lastDevice === 'gamepad' ? 'hold View' : input.lastDevice === 'touch' ? 'tap 💡' : 'press 1';
      this.hud.toast(`It's getting dark: ${key} for the work lights.`, 4200);
    }
    this.rain.update(this.paused ? 0 : dt, this.camera.position, 1 - this.sky.night * 0.85, this._pxH);
    {
      const TU = this.terrainMat.userData.uniforms, sun = this.sky.sun;
      TU.uStrata.value.z = this.wetness;
      TU.uStrata.value.w = this.puddles;
      TU.uWet.value.set(this.mapDef.snow ? 0 : this.rainAmount, this.time % 1000);
      TU.uSunGlint.value.copy(sun.color).multiplyScalar(sun.intensity * (this.sky.night > 0.5 ? 0.6 : 1));
      if (this.puddles > 0.002) {
        // the site's surroundings as a puddle sees them: dark, in the colour of the haze
        const f = this.scene.fog.color, su = TU.uSurround.value;
        su.set(f.r * 0.32, f.g * 0.32, f.b * 0.3, SURROUND[this.mapDef.id] ?? 0.12);
      }
    }
    // the site's traffic stops for the machine and the lorry rather than driving through them
    const mp = this.ex.root.position, lorry = this.trucks.truck;
    const o = this._trafficObs || (this._trafficObs = { m: { x: 0, z: 0, r: 4, w: 2.6 }, l: { x: 0, z: 0, r: 5, w: 1.4 }, list: [] });
    o.m.x = mp.x; o.m.z = mp.z;
    o.list.length = 0;
    o.list.push(o.m);
    if (lorry && Number.isFinite(lorry.x)) { o.l.x = lorry.x; o.l.z = lorry.z; o.list.push(o.l); }
    this.scenery.update(dt, this.camera.position, o.list);
    this.props.update();
    this.trees.update();
    if (this.demo) this.demo.update();
    this.trucks.frame(dt);
    this.water.setRain(this.mapDef.snow ? 0 : this.rainAmount);
    this.water.update(dt);
    this._pressDecor();
    this.decor.update(dt, this.camera.position);
    this.terrainR.update(this.camera.position.x, this.camera.position.z, this.gfx.buildMs);
    // daylight on the unlit puffs (dust, exhaust, spray)
    const sky = this.sky, lit = Math.min(1, 0.05 + (sky.sun.intensity / 2.6) * Math.max(0, sky.sunDir.y) * 1.4 + sky.hemi.intensity * 0.35);
    this.dust.setLight(lit);
    this.smoke.setLight(lit);
    this.foam.setLight(lit);
    this.waterFx.setLight(lit);
    this.dust.update(dt);
    this._exhaust(dt);
    this.smoke.update(dt);
    this.foam.update(dt);
    this.waterFx.update(dt);
    this.stream.sync(this.camera, this.sky.sunDir);
    if (this.ex.toasts && this.ex.toasts.length) for (const t of this.ex.toasts.splice(0)) this.hud.toast(t, 2400);
    this.hud.update(dt, this);
    this.emit('frame', dt);
    // medium and low redraw the sun's shadows every other frame
    const sh = this.sky.sun.shadow;
    if (this.gfx.shadowEvery > 1) {
      sh.autoUpdate = false;
      if ((this._shF = (this._shF || 0) + 1) % this.gfx.shadowEvery === 0) sh.needsUpdate = true;
    } else sh.autoUpdate = true;
    this.renderer.render(this.scene, this.camera);
    this._renderHookCam();
  }

  // The crane's hook camera, on the monitor in the cab: drawn into the monitor's frame on the HUD
  // (a second, small view of the scene, with the sun's shadows as they were just drawn)
  _renderHookCam() {
    const el = this.hud.hookCam, ex = this.ex;
    const cam = this._hcCam || (this._hcCam = new THREE.PerspectiveCamera(40, 1.5, 0.3, 900));
    const on = this.camRig.mode === 'cab' && this.hud.visible && !this.paused && typeof ex.hookCam === 'function' && ex.hookCam(cam);
    if (el.classList.contains('on') !== !!on) { el.classList.toggle('on', !!on); el._dirty = true; }
    if (!on) return;
    // where its picture is on the page: read back now and then (it moves when resized or enlarged)
    const pic = el.firstChild;
    if (el._dirty || !this._hcRect || (this._hcF = (this._hcF || 0) + 1) % 45 === 0) {
      el._dirty = false;
      const r = pic.getBoundingClientRect(), cr = this.renderer.domElement.getBoundingClientRect();
      this._hcRect = { x: r.left + pic.clientLeft - cr.left, y: cr.bottom - (r.top + pic.clientTop + pic.clientHeight), w: pic.clientWidth, h: pic.clientHeight };
    }
    const r = this._hcRect, R = this.renderer;
    if (r.w < 8 || r.h < 8) return;
    cam.aspect = r.w / r.h;
    cam.updateProjectionMatrix();
    const sh = this.sky.sun.shadow, au = sh.autoUpdate, nu = sh.needsUpdate;
    sh.autoUpdate = false; sh.needsUpdate = false;
    const vp = R.getViewport(this._hcVp || (this._hcVp = new THREE.Vector4()));
    R.setScissorTest(true);
    R.setScissor(r.x, r.y, r.w, r.h);
    R.setViewport(r.x, r.y, r.w, r.h);
    R.render(this.scene, cam);
    R.setScissorTest(false);
    R.setViewport(vp);
    sh.autoUpdate = au; sh.needsUpdate = nu;
  }

  // The exhaust: a faint plume at idle, grey while it works, and a dark puff when a heavy demand
  // hits the engine before the turbo has spooled up (slam a lever after idling and it coughs).
  _exhaust(dt) {
    const ex = this.ex, eng = ex.engine, e = ex.rig.model.house.exhaust;
    if (this.paused || !e || !eng.running || eng.rpm < 300) return;
    this._smokeAcc = (this._smokeAcc || 0) + (1.2 + eng.load * 6 + eng.smoke * 24) * dt;
    if (this._smokeAcc < 1) return;
    const p = ex.rig.model.house.group.localToWorld((this._ev || (this._ev = new THREE.Vector3())).set(e[0], e[1], e[2]));
    const s = ex.spec.s;
    while (this._smokeAcc >= 1) {
      this._smokeAcc -= 1;
      this.smoke.puff(p.x, p.y + 0.04 * s, p.z, (0.22 + eng.smoke * 0.3) * (0.5 + 0.5 * s), Math.min(0.75, 0.05 + eng.load * 0.1 + eng.smoke * 0.55), 1.1 + eng.load * 0.8);
    }
  }

  // grass and stones under the tracks and the bucket are pressed flat
  _pressDecor() {
    const ex = this.ex, T = ex.spec.track, p = ex.root.position, tool = ex.rig.tool;
    const v = this._dv || (this._dv = [new THREE.Vector3(), new THREE.Vector3()]);
    const tip = ex.rig.toolTipWorld(v[0]);
    const piv = tool.group.getWorldPosition(v[1]);
    const r = Math.max((tool.width || 1) * 0.6, tip.distanceTo(piv) * 0.6);
    this.decor.setHide(p.x, p.z, ex.yaw, (T.gauge + T.shoe) / 2 + 0.08, T.length / 2 + 0.15, piv.add(tip).multiplyScalar(0.5), r);
  }

  step(dt) {
    this.time += dt;
    const c = this.input.functions(this.ctrl);
    // D-pad / touch side buttons: tilt the tiltrotator, or swing the offset boom without one
    if (c.side) {
      if (this.ex.rig.tilt) c.tilt = Math.max(-1, Math.min(1, c.tilt + c.side));
      // a wheeled machine without either: the outriggers (right lowers them)
      else if (this.ex.spec.outriggers && !this.ex.spec.boom.swing) c.outrig = Math.max(-1, Math.min(1, (c.outrig || 0) - c.side));
      else c.offset = Math.max(-1, Math.min(1, c.offset + c.side));
    }
    if (this.autopilot) this.autopilot(this.time, c);
    this.ex.setLevers(this.input.state);
    this.ex.update(dt, c);
    this.trees.step(dt);
    if (this.demo) this.demo.step(dt);
    this.jobs.update(dt);
    this.yard.step(dt);
    this.trucks.step(dt);
    this.physics.step(dt);
    const pt0 = performance.now();
    this.particles.update(dt);
    this.particlesMs += (performance.now() - pt0 - this.particlesMs) * 0.1;
    this.stream.update(dt);
    this.terrain.relax(this.phys.relax);
    // on its side or roof for a while: the HUD offers the recovery crane
    this.overturnT = this.ex.tilt > 0.87 ? (this.overturnT || 0) + dt : 0;
    this._fuel(dt);
    this._wade(dt);
    this._toolWater(dt);
    this._soak(dt);
    this.emit('step', dt);
  }

  // ---------------------------------------------------------------- the tool in the water
  // A bucket dropped into a flooded hole throws up spray and white water; lifted out, it runs
  // with water off its lip for a few seconds.
  _toolWater(dt) {
    const fx = this.waterFx, ex = this.ex, tool = ex.rig.tool;
    if (!fx.on || !tool || tool.kind === 'none') { this._toolWet = false; this._dripT = 0; return; }
    const wl = fx.wl, v = this._tw || (this._tw = [new THREE.Vector3(), new THREE.Vector3()]);
    const tip = ex.rig.toolTipWorld(v[0]);
    const ok = this._tipP !== undefined;
    const P = this._tipP || (this._tipP = new THREE.Vector3());
    const vy = ok ? (tip.y - P.y) / Math.max(dt, 1e-3) : 0;
    const hs = ok ? Math.hypot(tip.x - P.x, tip.z - P.z) / Math.max(dt, 1e-3) : 0;
    P.copy(tip);
    const wide = Math.max(0.3, tool.width || 1);
    // on a frozen pond the tool goes through the ice
    if (this.water.ice && tip.y < wl + 0.05 && this.water.iceAt(tip.x, tip.z)) fx.breakIce(tip.x, tip.z, wide * 0.55 + 0.3, Math.min(1.5, Math.max(0.3, -vy * 0.6)));
    const inWater = tip.y < wl - 0.03 && this.water.depthAt(tip.x, tip.z) > 0.05;
    if (inWater && !this._toolWet) {
      if (vy < -0.35 && vy > -15) fx.plunge(tip.x, tip.z, -vy, wide);
      this._subT = 0;
    }
    if (inWater) {
      this._subT = (this._subT || 0) + dt;
      this._dripT = 0;
      // dragged along just under the surface: a bow wave of white water
      if (tip.y > wl - 0.9 && hs > 0.5 && hs < 15 && Math.random() < dt * hs * 5) this.foam.puff(tip.x, wl + 0.05, tip.z, 0.4 + wide * 0.4, 0.45, 0.15);
    } else if (this._toolWet && (this._subT || 0) > 0.25) this._dripT = 2.6;
    this._toolWet = inWater;
    if (this._dripT > 0 && !inWater) {
      this._dripT -= dt;
      const k = Math.max(0, this._dripT / 2.6);
      // all along the lip (the tool's own x axis); a bucket holds water, a breaker only runs wet
      const ax = v[1].set(1, 0, 0).transformDirection(tool.group.matrixWorld);
      const holds = tool.kind === 'bucket' ? (tool.type === 'riddle' ? 0.5 : 1) : 0.35;
      fx.dripFrom(tip.x, tip.y - 0.02, tip.z, ax.x, ax.z, wide * 0.9, k * k * holds);
    }
  }

  // ---------------------------------------------------------------- wet weather
  // Rain soaks the ground in a minute or two (darker, slicker, sticky in the bucket) and puddles
  // spread over flat, worked ground in heavy rain; once it stops the site dries out over a few minutes.
  _soak(dt) {
    const r = this.mapDef.snow ? 0 : this.rainAmount, dry = this.mapDef.id === 'desert' ? 2.5 : 1;
    if (r > 0) {
      this.wetness = Math.min(1, this.wetness + (dt * r) / 50);
      this.puddles = r > 0.3 ? Math.min(r, this.puddles + (dt * (r - 0.3)) / 70) : Math.max(0, this.puddles - dt / 600);
    } else {
      this.wetness = Math.max(0, this.wetness - (dt * dry) / 240);
      this.puddles = Math.max(0, this.puddles - (dt * dry) / 300);
    }
    this.env.wet = this.wetness;
    this.terrain.wetness = this.wetness;
    this.env.sticky = this.stickyBase * (1 + this.wetness * 0.6);
    this.dust.damp = 1 - this.wetness * 0.8; // wet spoil doesn't raise dust
    // mud flicked up where the tracks turn round the sprocket and idler
    if (this.wetness > 0.3) {
      const ex = this.ex, Tr = ex.spec.track, acc = this._mudAcc || (this._mudAcc = [0, 0]);
      const v = this._mudV || (this._mudV = [new THREE.Vector3(), new THREE.Vector3()]);
      for (let side = 0; side < 2; side++) {
        const b = ex.belt[side];
        if (Math.abs(b) < 0.35 || ex.lifted > 0.6) { acc[side] = 0; continue; }
        acc[side] += dt * (Math.abs(b) - 0.25) * (this.wetness - 0.2) * (Tr.rubber ? 9 : 14);
        while (acc[side] >= 1) {
          acc[side] -= 1;
          // forward (b > 0) the belt leaves the ground at the back and throws mud back and up
          const back = b > 0 ? 1 : -1;
          const p = v[0].set((side ? 0.5 : -0.5) * Tr.gauge + (Math.random() - 0.5) * Tr.shoe * 0.7, Tr.height * (0.55 + Math.random() * 0.3), back * Tr.length * 0.5).applyQuaternion(ex.R).add(ex.p);
          const u = v[1].set((Math.random() - 0.5) * 0.6, 1.2 + Math.random() * 1.6, back * (0.6 + Math.abs(b) * 0.9)).applyQuaternion(ex.R).add(ex.v);
          this.particles.emit(p, u, 0, 0, 1, 0.05, this._mudOpts);
        }
      }
    }
  }

  // ---------------------------------------------------------------- fuel
  // Park beside a fuel bowser or tank and the tank fills (about half a minute from empty). Run it
  // dry and the engine stalls until the bowser comes out to you.
  _fuel(dt) {
    const ex = this.ex, eng = ex.engine, Tr = ex.spec.track;
    eng.fuel = Math.max(0, eng.fuel - dt * (eng.burn || 0) * this.fuelScale);
    if (eng.fuel < 0.15 && eng.fuel > 0.01 && eng.running && !this._fuelWarned) {
      this._fuelWarned = true;
      this.hud.toast('⛽ Fuel is getting low: park beside the fuel bowser to fill up (it is marked ⛽ on the site map).', 5200);
    } else if (eng.fuel > 0.3) this._fuelWarned = false;
    // the gap between the tracks' footprint and the bowser, in the undercarriage's frame
    const hw = (Tr.gauge + Tr.shoe) / 2, hl = Tr.length / 2, c = Math.cos(ex.yaw), s = Math.sin(ex.yaw);
    const near = (this.scenery.fuelPoints || []).some((p) => {
      const dx = p.x - ex.p.x, dz = p.z - ex.p.z;
      const gx = Math.max(0, Math.abs(dx * c - dz * s) - hw), gz = Math.max(0, Math.abs(dx * s + dz * c) - hl);
      return Math.hypot(gx, gz) < p.r + 3;
    });
    this.refuelling = near && Math.abs(ex.speed) < 0.25 && eng.fuel < 0.999;
    if (this.refuelling) {
      eng.fuel = Math.min(1, eng.fuel + dt / 30);
      if (eng.fuel >= 1) { this.refuelling = false; this.hud.toast('⛽ Tank full', 2000); }
    }
    if (eng.fuel <= 0 && eng.running) {
      eng.running = false;
      this.hud.toast('⛽ Out of fuel: the engine has stalled', 3000);
      this.emit('stalled');
    } else if (!eng.running && eng.fuel > 0.005 && !eng.drowned) {
      eng.running = true;
      eng.crank = 0.9;
      this.emit('started');
    }
  }

  // the fuel bowser drives out and fills the machine where it stands
  get tankLitres() { return Math.round(18 * this.ex.mass / 1000); }

  callBowser() {
    const eng = this.ex.engine, add = (1 - eng.fuel) * this.tankLitres;
    eng.fuel = 1;
    this.hud.toast(add >= 1 ? `⛽ The fuel bowser came out and put in ${Math.round(add)} litres` : '⛽ The tank is already full', 3000);
    this.emit('refuelled');
  }

  // ---------------------------------------------------------------- water
  // A machine wades happily to the top of its tracks. Deeper and the swing bearing, the slew motor
  // and the cab floor go under; once the water reaches the engine bay the fan throws it over the
  // engine, the intake swallows it and the engine stops dead: it needs the recovery crane.
  _wade(dt) {
    const ex = this.ex, eng = ex.engine, w = this.water;
    this.wadeDepth = 0;
    if (!w || !w.enabled) return;
    const wl = this.terrain.waterLevel, T = ex.spec.track, H = ex.spec.house;
    const hm = ex.rig.model.house, v = this._wv || (this._wv = new THREE.Vector3());
    // a frozen pond won't carry the machine: the tracks break through wherever they bear on the ice
    if (w.ice) {
      let broke = 0;
      for (const sx of [-1, 1]) for (const sz of [-0.5, 0, 0.5]) {
        v.set((sx * T.gauge) / 2, 0, sz * T.length).applyQuaternion(ex.R).add(ex.p);
        if (v.y < wl + 0.12 && w.iceAt(v.x, v.z)) broke += this.waterFx.breakIce(v.x, v.z, T.shoe * 0.9 + 0.45 * ex.spec.s, 0.8);
      }
      if (broke > 0 && this.time - (this._iceWarnT ?? -1e9) > 30) {
        this._iceWarnT = this.time;
        this.hud.toast("🧊 The ice is breaking up under the tracks! It won't carry the machine: back out.", 4200, 'warn');
      }
    }
    // the engine fan, a little over half way up the engine bay, ahead of the counterweight
    if (ex.fanLocal) hm.group.localToWorld(v.copy(ex.fanLocal));
    else hm.group.localToWorld(v.set(0, (H.hood - H.deck) * 0.5, H.tail * 0.3));
    const atFan = w.depthAt(v.x, v.z) > 0 && wl > v.y;
    this._floodT = atFan ? (this._floodT || 0) + dt : 0;
    if (this._floodT > 0.4 && eng.running && !eng.drowned) {
      eng.drowned = true;
      eng.running = false;
      this.hud.toast('🌊 The engine has swallowed water and stopped dead. Call the recovery crane to pull the machine out.', 5200, 'warn');
      this.emit('flooded');
      return;
    }
    // how far the water stands over the bottom of the tracks, and over the deck (swing bearing)
    const deep = w.depthAt(ex.p.x, ex.p.z) > 0 ? Math.max(0, wl - ex.p.y) : 0;
    this.wadeDepth = deep;
    // white water where the leading idlers and the track sides break the surface
    const churn = Math.abs(ex.speed) + Math.abs(ex.belt[0] - ex.belt[1]) * 0.35;
    if (deep > 0.08 && churn > 0.08) {
      this._foamAcc = (this._foamAcc || 0) + dt * churn * (5 + 9 * Math.min(1, deep / T.height));
      const s = ex.spec.s, hw = (T.gauge + T.shoe) / 2, hl = T.length / 2;
      const dir = Math.sign(ex.belt[0] + ex.belt[1]) || 1, spin = Math.abs(ex.belt[0] - ex.belt[1]) > Math.abs(ex.belt[0] + ex.belt[1]);
      while (this._foamAcc >= 1) {
        this._foamAcc -= 1;
        const lead = Math.random() < (spin ? 0.3 : 0.6);
        const lx = lead ? (Math.random() * 2 - 1) * hw : (Math.random() < 0.5 ? -1 : 1) * (hw + 0.08 * s);
        const lz = lead ? -dir * (hl + 0.12 * s) : (Math.random() * 2 - 1) * hl;
        v.set(lx, 0, lz).applyQuaternion(ex.R).add(ex.p);
        if (w.depthAt(v.x, v.z) > 0.03) this.foam.puff(v.x, wl + 0.03, v.z, (0.35 + Math.random() * 0.35) * s, 0.55, 0.05);
      }
    }
    if (eng.drowned) return;
    const warn = deep > H.deck * 0.98 ? 2 : deep > T.height * 0.98 ? 1 : 0;
    if (warn > (this._wadeWarn || 0)) {
      const veh = ex.isVehicle, tr = !veh || ex.spec.trk;
      this.hud.toast(warn === 2
        ? (veh ? '🌊 Water up to the engine bay! Back out before the intake swallows it.' : '🌊 Water at the swing bearing! Back out before it reaches the engine.')
        : (veh ? `🌊 Water over the ${tr ? 'tracks' : 'wheels'}: keep it below the engine bay or the machine will drown.` : '🌊 Water over the tracks: keep it below the house deck or the machine will drown.'), warn === 2 ? 4200 : 3600, warn === 2 ? 'warn' : '');
      this._wadeWarn = warn;
    } else if (deep < T.height * 0.7) this._wadeWarn = 0;
    else if (warn < this._wadeWarn && deep < H.deck * 0.85) this._wadeWarn = warn;
  }

  // Under the surface the camera sees murky water: thick fog in the water's colour and no sky (the
  // water surface is only drawn from above, so this is all that marks it).
  _underwater() {
    const w = this.water, cam = this.camera, f = this.scene.fog;
    const under = !!(w && w.enabled) && cam.position.y < this.terrain.waterLevel - 0.02 && w.depthAt(cam.position.x, cam.position.z) > 0.02;
    if (under) {
      const light = Math.min(1, w.uniforms.uLight.value);
      const c = this._uwCol || (this._uwCol = new THREE.Color());
      c.copy(w.uniforms.uDeep.value).lerp(w.uniforms.uShallow.value, 0.35).multiplyScalar(0.25 + 0.75 * light);
      f.color.copy(c);
      f.near = 0.1;
      f.far = 4 + 6 * light;
      this.scene.background = c;
      this.rain.mesh.visible = false;
    }
    if (under !== !!this._under) {
      this._under = under;
      this.sky.dome.visible = !under;
      if (!under) this.scene.background = null;
      this.rain.mesh.visible = !under && this.rain.amount > 0.001;
    }
  }

  // ---------------------------------------------------------------- recovery
  // A recovery crane lifts the machine and sets it back on its tracks on firm, level, open
  // ground nearby, house straight and arm parked. Whatever was in the bucket spills first.
  recoverMachine() {
    const ex = this.ex, from = ex.p.clone();
    this.physics.releaseAll();
    ex.work.dropLoad();
    ex.tuck();
    const spot = this._recoverySpot(ex.planBounds());
    ex.place(spot.x, spot.z, spot.yaw);
    this.physics.teleportMachine();
    this.physics.wakeNear(from.x, from.z, 8 * ex.spec.s + 4);
    this.overturnT = 0;
    const drowned = ex.engine.drowned;
    if (drowned) {
      // the fitter drains the oil and the intake and turns it over until it fires
      ex.engine.drowned = false;
      this._floodT = 0;
      this._wadeWarn = 0;
    }
    this.hud.toast(drowned ? '🏗 The recovery crane pulled the machine out of the water and the fitter got the engine going again' : '🏗 The recovery crane set the machine back on its tracks', 3400);
    this.emit('recovered', spot);
    return spot;
  }

  _recoverySpot(b) {
    const ex = this.ex, t = this.terrain, st = this.statics, s = ex.spec.s;
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(ex.R);
    const yaw0 = Math.hypot(f.x, f.z) > 0.25 ? Math.atan2(-f.x, -f.z) : 0;
    const m = 0.35, x0 = b.x0 - m, x1 = b.x1 + m, z0 = b.z0 - m, z1 = b.z1 + m;
    const R = Math.hypot(Math.max(-x0, x1), Math.max(-z0, z1));
    const maxSpread = 0.09 * (b.tz1 - b.tz0) + 0.06; // about 5 degrees along the tracks
    const nx = Math.ceil((x1 - x0) / 0.9), nz = Math.ceil((z1 - z0) / 0.9);
    const wet = this.water && this.water.enabled;
    const test = (cx, cz, yaw) => {
      if (!t.inside(cx, cz, R + 3)) return -1;
      const c = Math.cos(yaw), sn = Math.sin(yaw);
      let lo = Infinity, hi = -Infinity;
      for (const k of ex.contacts) {
        const h = t.heightAt(cx + k.pb.x * c + k.pb.z * sn, cz - k.pb.x * sn + k.pb.z * c);
        if (h < lo) lo = h;
        if (h > hi) hi = h;
      }
      if (hi - lo > maxSpread) return -1;
      if (wet && lo < t.waterLevel + 0.15) return -1;
      // nothing built, standing or parked in the way, and no bank for the house or arm to sit in
      for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
        const lx = x0 + ((x1 - x0) * i) / nx, lz = z0 + ((z1 - z0) * j) / nz;
        const px = cx + lx * c + lz * sn, pz = cz - lx * sn + lz * c;
        if (t.heightAt(px, pz) > hi + 0.75 * s) return -1;
        if (st.inside(px, hi + 0.4 * s, pz, 0.15) || st.inside(px, hi + b.y1 * 0.5, pz, 0.15) || st.inside(px, hi + b.y1 * 0.9, pz, 0.15)) return -1;
      }
      // and no loose objects
      const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
      if (this.physics.propsInBox(cx + mx * c + mz * sn, hi + b.y1 / 2 + 0.15, cz - mx * sn + mz * c, (x1 - x0) / 2, b.y1 / 2, (z1 - z0) / 2, yaw)) return -1;
      return hi - lo;
    };
    const yaws = [yaw0, yaw0 + Math.PI, yaw0 + Math.PI / 2, yaw0 - Math.PI / 2];
    for (const r of [0, 1.5, 3, 4.5, 6, 8, 10, 13, 16, 20, 25, 30, 36, 44, 52, 62, 75]) {
      const n = r === 0 ? 1 : Math.max(8, Math.ceil((2 * Math.PI * r) / 2.2));
      let best = null;
      for (let a = 0; a < n; a++) {
        const ang = yaw0 + (a / n) * 2 * Math.PI, cx = ex.p.x + Math.sin(ang) * r, cz = ex.p.z + Math.cos(ang) * r;
        for (const yaw of yaws) {
          const sc = test(cx, cz, yaw);
          if (sc >= 0 && (!best || sc < best.sc)) best = { x: cx, z: cz, yaw, sc };
        }
      }
      if (best) return best;
    }
    // nowhere near: back to where the machine was delivered
    const sp = this.info.spawn;
    return { x: sp.x, z: sp.z, yaw: sp.yaw || 0, sc: 0 };
  }

  handleEvent(ev) {
    const ex = this.ex, hud = this.hud;
    switch (ev) {
      case 'camera': hud.toast(`Camera: ${this.camRig.next()}`, 1200); break;
      case 'lights': ex.lights = !ex.lights; hud.toast(`Work lights ${ex.lights ? 'on' : 'off'}`, 1200); break;
      case 'beacon': ex.beacon = !ex.beacon; break;
      case 'speed': ex.speedHigh = !ex.speedHigh; hud.toast(`Travel speed: ${ex.speedHigh ? 'high 🐇' : 'low 🐢'}`, 1200); break;
      case 'idle': ex.engine.autoIdle = !ex.engine.autoIdle; hud.toast(`Auto-idle ${ex.engine.autoIdle ? 'on' : 'off'}`, 1200); break;
      case 'grade': hud.grade.on = !hud.grade.on; break;
      case 'grade-zero': {
        hud.grade.on = true;
        hud.grade.zero = ex.rig.toolTipWorld(new THREE.Vector3()).y;
        hud.toast('Grade reference set at the cutting edge', 1600);
        break;
      }
      case 'hud': hud.showLevers = !hud.showLevers; break;
      case 'guide-screen':
        hud.showScreen = !hud.showScreen;
        hud.toast(`Cab guidance display ${hud.showScreen ? 'on' : 'off'}`, 1200);
        break;
      case 'guidance':
        hud.showGuide = !hud.showGuide;
        hud.toast(`Guidance system ${hud.showGuide ? 'on' : 'off'}`, 1200);
        break;
      case 'help': hud.showHelp = !hud.showHelp; break;
      case 'truck': this.trucks.call(); break;
      case 'recover': this.recoverMachine(); break;
      case 'bowser': this.callBowser(); break;
      case 'stats': hud.showStats = !hud.showStats; break;
      default: this.emit('event', ev);
    }
  }

  // ---------------------------------------------------------------- live changes from the menus
  applySettings(s) {
    const g = s.graphics;
    this.settings = { ...this.settings, quality: g.quality, physics: g.physics, shadows: g.shadows, fov: g.fov, autoLook: g.autoLook, sway: g.sway, hud: { ...s.hud } };
    // what can change on a running site: view distance, ground detail, shadow rate (trees, grass
    // and model detail follow when a site is next loaded)
    const P = (this.gfx = preset(g.quality));
    // physics quality changes at once: the grain pool is rebuilt (grains in flight land first)
    const ph = physPreset(g.physics);
    if (ph !== this.phys) {
      this.phys = ph;
      this.particles.resize(ph.grains);
      this.env.grainMul = ph.grainMul;
    }
    this.terrainR.setQuality(g.quality);
    this.sky.setView(P.view, P.fogNear, this.camera);
    this.camRig.fovCab = g.fov;
    this.camRig.autoLook = g.autoLook;
    this.camRig.sway = g.sway ?? 1;
    this.sky.setShadowQuality(g.shadows);
    this.hud.showLevers = s.hud.levers;
    this.hud.showHelp = s.hud.help;
    this.hud.showGuide = !!s.hud.guidance;
    this.hud.showScreen = s.hud.guideScreen !== false;
    const gm = s.game || {};
    this.fuelScale = { off: 0, normal: 24, real: 1 }[gm.fuel] ?? 24;
    this.trucks.setMode(gm.lorries || 'auto');
    if (this.jobs) this.jobs.enabled = gm.jobs !== false;
  }

  setTime(h) { this.sky.hours = ((h % 24) + 24) % 24; }
  setTimeFlow(v) { this.timeFlow = !!v; }

  setSky(oc) {
    this.overcast = oc;
    this._applyWeather();
  }

  setRain(r) {
    this.rainAmount = r;
    this.rain.setAmount(r);
    this._applyWeather();
    this.emit('weather', r);
  }

  _applyWeather() {
    const r = this.rainAmount;
    // rain needs a grey sky; light rain or snow cuts visibility a little
    this.sky.overcast = r > 0 ? Math.max(this.overcast, 0.62 + r * 0.3) : this.overcast;
    this.sky.fogBoost = r * (this.mapDef.snow ? 0.55 : 0.35);
  }

  // tipper lorries only come for machines that can fill them
  canLoadLorries() {
    const ex = this.ex;
    if (!ex.isVehicle) return true;
    return (ex.kind === 'loader' || ex.kind === 'tele') && ex.loadout.tool === 'lbucket';
  }

  setLoadout(lo) {
    this.physics.releaseAll();
    this.ex.setLoadout(lo);
    this.emit('machine', this.ex);
  }

  // a different machine is delivered where the current one is parked
  swapMachine(setup) {
    const old = this.ex;
    const x = old.p.x, z = old.p.z, yaw = old.yaw;
    const engine = { hours: old.engine.hours };
    // the old one on its side or drowned: the low-loader drops the new one off on firm, dry ground nearby
    const stranded = !!old.engine.drowned || old.tilt > 0.87;
    this.physics.releaseAll();
    old.dispose();
    this.ex = createMachine(this.env, { machine: setup.machine, livery: setup.livery, loadout: setup.loadout, x, z, yaw }, Excavator);
    this.ex.engine.hours = engine.hours;
    if (stranded) {
      const spot = this._recoverySpot(this.ex.planBounds());
      this.ex.place(spot.x, spot.z, spot.yaw);
      this.overturnT = 0;
      this._floodT = 0;
      this._wadeWarn = 0;
    }
    this.physics.setMachine(this.ex);
    this.yard.onMachine();
    // a new tool somewhere else: no splash or dripping carried over from the old one
    this._tipP = undefined;
    this._toolWet = false;
    this._dripT = 0;
    this.emit('machine', this.ex);
  }

  serialize() {
    return {
      v: 1, gen: GEN_VERSION, map: this.mapDef.id, seed: this.seed, time: this.time, hours: this.sky.hours,
      overcast: this.overcast, rain: this.rainAmount, wet: [+this.wetness.toFixed(3), +this.puddles.toFixed(3)], timeFlow: this.timeFlow, playTime: this.playTime,
      machine: this.ex.serialize(), terrain: this.terrain.exportChunks(), props: this.props.serialize(), trucks: this.trucks.serialize(), yard: this.yard.serialize(), trees: this.trees.serialize(), demo: this.demo ? this.demo.serialize() : undefined, jobs: this.jobs.serialize(),
      ice: (this.water && this.water.iceState && this.water.iceState()) || undefined,
    };
  }

  dispose() {
    this.stop();
    removeEventListener('resize', this._resize);
    // everything on the GPU goes with it, textures too (the procedural ground, scenery, water,
    // decals, particle sprites...), swept while it is all still in the scene: the parts below take
    // their own groups out as they go. Shared ones the menu uses again are simply uploaded again
    disposeTree(this.scene);
    this.hud.dispose();
    this.ex.dispose();
    this.terrainR.dispose();
    this.scenery.dispose();
    this.water.dispose();
    this.decor.dispose();
    this.trucks.dispose();
    this.yard.dispose();
    this.trees.dispose();
    if (this.demo) this.demo.dispose();
    if (this.jobs) this.jobs.dispose();
    this.props.dispose();
    this.physics.dispose();
    this.rain.dispose();
    this.renderer.renderLists.dispose();
  }
}
