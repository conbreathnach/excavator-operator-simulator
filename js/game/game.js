// One running site: world, machine, camera, HUD and the fixed-step simulation loop.
import * as THREE from 'three';
import { Terrain } from '../world/terrain.js';
import { TerrainRenderer, createTerrainMaterial } from '../world/terrainMesh.js';
import { mapById, generateMap } from '../world/maps.js';
import { buildGroundTextures, buildMacroTexture } from '../gfx/textures.js';
import { Sky } from '../gfx/sky.js';
import { Scenery } from '../world/scenery.js';
import { Water } from '../world/water.js';
import { Decor } from '../world/decor.js';
import { Statics } from '../world/statics.js';
import { Physics, loadRapier } from '../world/physics.js';
import { Props } from '../world/props.js';
import { SoilParticles, Dust } from '../gfx/particles.js';
import { Excavator } from '../machine/excavator.js';
import { CameraRig } from './camera.js';
import { Hud } from '../ui/hud.js';
import { Rain } from '../gfx/rain.js';
import { TruckSystem } from '../world/truck.js';
import { ToolYard } from '../world/toolyard.js';
import { TreeFelling } from '../world/felling.js';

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
    const scene = (this.scene = new THREE.Scene());
    this.camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 3000);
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
    const ground = buildGroundTextures(this.mapDef.palette, q === 'low' ? 256 : 512, 7);
    const macro = buildMacroTexture(256, 5);
    this.terrainMat = createTerrainMaterial(ground, macro);
    this.terrainMat.userData.uniforms.uStrata.value.set(terrain.strata.topsoil, terrain.waterLevel, 0, 0);
    progress(0.55, 'Building the ground…');
    await tick();
    const spawn = this.info.spawn;
    this.terrainR = new TerrainRenderer(terrain, this.terrainMat, scene, q);
    this.terrainR.buildAll(spawn.x, spawn.z);
    progress(0.7, 'Lighting…');
    await tick();
    this.sky = new Sky(scene, this.renderer, { hours: o.hours ?? this.mapDef.sky.hours, shadows: this.settings.shadows || 'medium' });
    this.overcast = o.overcast ?? this.mapDef.sky.overcast;
    this.sky.overcast = this.overcast;
    this.timeFlow = !!o.timeFlow;
    this.playTime = o.playTime || 0;
    // rain, or snowfall on the winter site
    this.rain = new Rain(scene, { count: q === 'low' ? 1500 : q === 'high' ? 3600 : 2600, snow: !!this.mapDef.snow });
    this.rainAmount = 0;
    this.setRain(o.rain || 0);
    this.water = new Water(scene, terrain, this.mapDef, this.sky);
    this.decor = new Decor(scene, terrain, this.mapDef, this.seed, { quality: q, colliders: this.scenery.colliders });
    // effects
    this.particles = new SoilParticles(scene, terrain, 700);
    this.dust = new Dust(scene, 160);
    this.particles.dust = this.dust;
    const cols = soilColors(this.mapDef.palette);
    this.particles.setColors(cols);
    const dc = cols[0];
    this.dust.setColor(Math.min(1, dc[0] * 1.6 + 0.12), Math.min(1, dc[1] * 1.6 + 0.12), Math.min(1, dc[2] * 1.6 + 0.12));
    progress(0.8, 'Fuelling the machine…');
    await tick();
    this.statics = new Statics(this.scenery.colliders);
    // loose objects simulated with Rapier
    await loadRapier();
    this.physics = new Physics({ terrain, statics: this.statics });
    this.props = new Props(scene, this.physics, terrain, this.mapDef, this.seed, { scenery: this.scenery, statics: this.statics });
    this.props.settle(o.props ? 2 : 150);
    if (o.props) this.props.restore(o.props);
    this.decor.addSolids(this.props.footprints());
    // tipper lorries coming and going to be loaded
    this.trucks = new TruckSystem(this, o.trucks || null);
    this.particles.receivers.push(this.trucks);
    this.env = { scene, terrain, colliders: this.scenery.colliders, statics: this.statics, physics: this.physics, water: this.water, particles: this.particles, dust: this.dust, soilColors: cols, snow: !!this.mapDef.snow, sticky: this.mapDef.id === 'countryside' ? 1.3 : this.mapDef.id === 'desert' || this.mapDef.id === 'coast' ? 0.2 : 1 };
    // trees that can be pushed over
    this.trees = new TreeFelling(this, o.trees || null);
    this.env.trees = this.trees;
    const ms = o.machineState;
    this.ex = new Excavator(this.env, {
      machine: o.machine || 'standard', livery: o.livery || 'yellow', loadout: o.loadout,
      x: ms ? ms.p[0] : spawn.x, z: ms ? ms.p[2] : spawn.z, yaw: spawn.yaw || 0,
    });
    if (ms) this.ex.restore(ms);
    this.physics.setMachine(this.ex);
    // spare attachments on site and the quick coupler that swaps them
    this.yard = new ToolYard(this, o.yard || null);
    this.camRig = new CameraRig(this.camera);
    this.camRig.statics = this.statics;
    if (this.settings.fov) this.camRig.fovCab = this.settings.fov;
    if (this.settings.autoLook === false) this.camRig.autoLook = false;
    this.hud = new Hud(document.getElementById('ui'));
    this.hud.grade.zero = terrain.heightAt(spawn.x, spawn.z);
    this.hud.onAction = (ev) => { if (!this.paused) this.handleEvent(ev); };
    if (this.settings.hud) { this.hud.showLevers = this.settings.hud.levers !== false; this.hud.showHelp = this.settings.hud.help !== false; }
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
      while (this.acc >= STEP && n < 4) {
        this.step(STEP);
        this.acc -= STEP;
        n++;
      }
      if (n === 4) this.acc = 0;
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
    ex.lamps.update(this.paused ? 0 : dt, this.sky, this);
    if ((this._frames = (this._frames || 0) + 1) === 4) ex.lamps.prewarm(this.renderer, this.scene, this.camera);
    if (!this._lampHint && this.sky.night > 0.6 && !ex.lights && !this.paused) {
      this._lampHint = true;
      const key = input.lastDevice === 'gamepad' ? 'hold View' : input.lastDevice === 'touch' ? 'tap 💡' : 'press 1';
      this.hud.toast(`It's getting dark: ${key} for the work lights.`, 4200);
    }
    this.rain.update(this.paused ? 0 : dt, this.camera.position, 1 - this.sky.night * 0.85, this._pxH);
    this.scenery.update(dt, this.camera.position);
    this.props.update();
    this.trees.update();
    this.trucks.frame(dt);
    this.water.update(dt);
    this._pressDecor();
    this.decor.update(dt, this.camera.position);
    this.terrainR.update(this.camera.position.x, this.camera.position.z, 4);
    this.dust.update(dt);
    this.hud.update(dt, this);
    this.emit('frame', dt);
    this.renderer.render(this.scene, this.camera);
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
      else c.offset = Math.max(-1, Math.min(1, c.offset + c.side));
    }
    if (this.autopilot) this.autopilot(this.time, c);
    this.ex.setLevers(this.input.state);
    this.ex.update(dt, c);
    this.trees.step(dt);
    this.yard.step(dt);
    this.trucks.step(dt);
    this.physics.step(dt);
    this.particles.update(dt);
    this.terrain.relax(10);
    this.emit('step', dt);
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
      case 'help': hud.showHelp = !hud.showHelp; break;
      case 'truck': this.trucks.call(); break;
      case 'stats': hud.showStats = !hud.showStats; break;
      default: this.emit('event', ev);
    }
  }

  // ---------------------------------------------------------------- live changes from the menus
  applySettings(s) {
    const g = s.graphics;
    this.settings = { ...this.settings, quality: this.settings.quality, shadows: g.shadows, fov: g.fov, autoLook: g.autoLook, hud: { ...s.hud } };
    this.camRig.fovCab = g.fov;
    this.camRig.autoLook = g.autoLook;
    this.sky.setShadowQuality(g.shadows);
    this.hud.showLevers = s.hud.levers;
    this.hud.showHelp = s.hud.help;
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
    this.physics.releaseAll();
    old.dispose();
    this.ex = new Excavator(this.env, { machine: setup.machine, livery: setup.livery, loadout: setup.loadout, x, z, yaw });
    this.ex.engine.hours = engine.hours;
    this.physics.setMachine(this.ex);
    this.yard.onMachine();
    this.emit('machine', this.ex);
  }

  serialize() {
    return {
      v: 1, map: this.mapDef.id, seed: this.seed, time: this.time, hours: this.sky.hours,
      overcast: this.overcast, rain: this.rainAmount, timeFlow: this.timeFlow, playTime: this.playTime,
      machine: this.ex.serialize(), terrain: this.terrain.exportChunks(), props: this.props.serialize(), trucks: this.trucks.serialize(), yard: this.yard.serialize(), trees: this.trees.serialize(),
    };
  }

  dispose() {
    this.stop();
    removeEventListener('resize', this._resize);
    this.hud.dispose();
    this.ex.dispose();
    this.terrainR.dispose();
    this.scenery.dispose();
    this.water.dispose();
    this.decor.dispose();
    this.trucks.dispose();
    this.yard.dispose();
    this.trees.dispose();
    this.props.dispose();
    this.physics.dispose();
    this.rain.dispose();
    this.scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
    });
    this.renderer.renderLists.dispose();
  }
}
