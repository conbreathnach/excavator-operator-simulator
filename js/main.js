// Boot: renderer, input, settings and sound, then the main menu over the machine showroom.
// A site starts from the menu (new, quick start or a saved one). With ?map=… in the URL the
// game skips the menu and loads that site straight away (used for testing and shared links).
import * as THREE from 'three';
import { Input } from './core/input.js';
import { Game } from './game/game.js';
import { defaultLoadout, machineById, describeLoadout, LIVERIES } from './machine/specs.js';
import { MAPS, mapById } from './world/maps.js';
import { loadSettings, saveSettings, loadPref, savePref, DEFAULTS } from './core/settings.js';
import { putSave, getSave, listSaves, deleteSave } from './core/save.js';
import { Showroom } from './ui/showroom.js';
import { MenuUI, fixLoadout, randomSeed } from './ui/menu.js';
import { TouchControls } from './ui/touch.js';
import { Sound } from './audio/sound.js';
import { preset } from './core/gfx.js';
import { SiteMap } from './ui/sitemap.js';
import { machineThumb, toolThumb, siteThumb, releaseThumbs } from './ui/thumbs.js';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('game');
const ui = document.getElementById('ui');
const loading = document.getElementById('loading');
const loadFill = document.getElementById('load-fill');
const loadText = document.getElementById('load-text');
const coarse = matchMedia('(pointer: coarse)').matches;

function progress(f, text) {
  loadFill.style.width = `${Math.round(f * 100)}%`;
  if (text) loadText.textContent = text;
}

// ------------------------------------------------------------------ settings
let settings = loadSettings();
if (!loadPref('seen', false) || (settings.graphics.v || 0) < 3) {
  // first visit (or first since the presets changed): Medium everywhere, phones included (they draw
  // at their own, denser pixel ratio), with the automatic resolution on to keep the frame rate up
  const G = settings.graphics;
  G.quality = 'medium';
  G.shadows = preset(G.quality).shadows;
  G.renderScale = 1;
  G.dynRes = true;
  G.v = 3;
  savePref('seen', true);
  saveSettings(settings);
}

// anti-aliasing is fixed when the page loads: High and Ultra on a desktop
// phones and tablets resolve multisampling on the tile, so it costs them little: on from Medium up
const renderer = new THREE.WebGLRenderer({ canvas, antialias: coarse ? settings.graphics.quality !== 'low' : preset(settings.graphics.quality).msaa, powerPreference: 'high-performance' });
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

const input = new Input(canvas);
const touch = new TouchControls(ui, input, canvas);
input.touch = touch;
const sound = new Sound();

let game = null;
let showroom = null;
let sitemap = null;
let starting = false;
let menuRaf = 0;

// resolution: the chosen scale, times the automatic one that keeps the frame rate up
const dynRes = { scale: 1, t: 0, frames: 0 };
function applyPixelRatio() {
  const g = settings.graphics;
  const P = preset(g.quality);
  const pr = Math.min(devicePixelRatio, coarse ? P.prTouch : P.prMax) * P.pr * g.renderScale * (g.dynRes ? dynRes.scale : 1);
  if (Math.abs(renderer.getPixelRatio() - pr) > 1e-3) {
    renderer.setPixelRatio(pr);
    renderer.setSize(innerWidth, innerHeight);
    if (game) game.onResize();
  }
}

// every few seconds: drop the resolution a step while the frame rate is poor, raise it again
// while there is time to spare (a display capped at 30 Hz only ever costs the first steps)
function dynResUpdate(dt) {
  if (!settings.graphics.dynRes || !game || game.paused || document.hidden) { dynRes.t = 0; dynRes.frames = 0; return; }
  dynRes.t += dt;
  dynRes.frames++;
  if (dynRes.t < 4) return;
  const fps = dynRes.frames / dynRes.t;
  dynRes.t = 0;
  dynRes.frames = 0;
  let s = dynRes.scale;
  if (fps < 26 && s > 0.5) s = Math.max(0.5, s * 0.8);
  else if (fps < 45 && s > 0.62) s = Math.max(0.62, s * 0.9);
  else if (fps > 57 && s < 1) s = Math.min(1, s * 1.08);
  if (s !== dynRes.scale) { dynRes.scale = s; applyPixelRatio(); }
}

function applySettings() {
  const s = settings;
  input.applySettings(s.controls);
  touch.setPattern(s.controls.pattern);
  touch.setStyle(s.touch.size, s.touch.opacity);
  applyPixelRatio();
  sound.setVolumes(s.audio);
  if (game) game.applySettings(s);
  if (showroom) showroom.sky.setShadowQuality(s.graphics.shadows);
  updateTouch();
}

// ------------------------------------------------------------------ touch controls
function updateTouch() {
  const m = settings.touch.mode;
  let show = false;
  if (game && game.running && !menus.open && !(sitemap && sitemap.open)) {
    if (m === 'on') show = true;
    else if (m === 'auto') show = input.lastDevice === 'touch' || (coarse && input.lastDevice !== 'gamepad');
  }
  if (show !== touch.active) {
    touch.setVisible(show);
    document.body.classList.toggle('touch', show);
  }
}

// ------------------------------------------------------------------ site setup
function defaultSetup() {
  const map = mapById('countryside');
  const spec = machineById('standard');
  return { map: map.id, seed: 'groundwork', hours: map.sky.hours, overcast: map.sky.overcast, machine: spec.id, livery: 'yellow', loadout: defaultLoadout(spec) };
}

function lastSetup() {
  const d = defaultSetup();
  const s = loadPref('setup', null);
  if (!s || typeof s !== 'object') return d;
  const out = { ...d, ...s, loadout: { ...d.loadout, ...(s.loadout || {}) } };
  if (!MAPS.some((m) => m.id === out.map)) out.map = d.map;
  if (!LIVERIES.some((l) => l.id === out.livery)) out.livery = d.livery;
  out.machine = machineById(out.machine).id;
  fixLoadout(out);
  return out;
}

function currentSetup() {
  if (!game) return lastSetup();
  const ex = game.ex;
  return {
    map: game.mapDef.id, seed: game.seed, machine: ex.spec.id, livery: ex.livery.id, loadout: { ...ex.loadout },
    hours: game.sky.hours, overcast: game.overcast, timeFlow: game.timeFlow, rain: game.rainAmount, snow: !!game.mapDef.snow,
  };
}

// ------------------------------------------------------------------ menu loop (no site loaded)
let lastT = 0;
function menuFrame(t) {
  menuRaf = requestAnimationFrame(menuFrame);
  let dt = (t - lastT) / 1000;
  lastT = t;
  if (!(dt > 0)) dt = 1 / 60;
  dt = Math.min(dt, 0.1);
  input.update(dt);
  for (const ev of input.takeEvents()) menuEvent(ev);
  if (showroom) {
    showroom.active = menus.open;
    showroom.update(dt);
    showroom.render();
  }
}

function startMenuLoop() {
  cancelAnimationFrame(menuRaf);
  lastT = performance.now();
  menuRaf = requestAnimationFrame(menuFrame);
}

function stopMenuLoop() { cancelAnimationFrame(menuRaf); menuRaf = 0; }

function ensureShowroom(setup) {
  if (!showroom) {
    showroom = new Showroom(renderer, { shadows: settings.graphics.shadows, quality: settings.graphics.quality });
    window.__showroom = showroom;
    // while the site is being built for the menu, say so over the picture
    let busy = document.querySelector('.site-busy');
    if (!busy) {
      busy = document.createElement('div');
      busy.className = 'site-busy';
      busy.textContent = 'Preparing the site…';
      document.getElementById('ui').append(busy);
    }
    showroom.onBusy = (on) => busy.classList.toggle('on', on);
    renderer.setSize(innerWidth, innerHeight);
    showroom.resize();
  }
  const s = setup || lastSetup();
  showroom.setMachine(s.machine, s.livery, s.loadout);
}

function menuEvent(ev) {
  if (!menus.open) return false;
  menus.handle(ev);
  if (ev.startsWith('nav-')) sound.ui('move');
  else if (ev === 'back') sound.ui('back');
  return true;
}

// ------------------------------------------------------------------ game flow
async function startGame(opts, setup) {
  if (starting) return;
  starting = true;
  menus.closeAll();
  stopMenuLoop();
  sound.silence();
  if (showroom) { showroom.dispose(); showroom = null; }
  { const b = document.querySelector('.site-busy'); if (b) b.classList.remove('on'); }
  releaseThumbs();
  if (sitemap) { sitemap.dispose(); sitemap = null; }
  if (game) { game.dispose(); game = null; window.__game = null; }
  touch.setVisible(false);
  loading.classList.remove('hide');
  progress(0.02, 'Starting engine…');
  try {
    const g = new Game(renderer, input, {
      ...opts,
      settings: { quality: settings.graphics.quality, physics: settings.graphics.physics, shadows: settings.graphics.shadows, fov: settings.graphics.fov, autoLook: settings.graphics.autoLook, sway: settings.graphics.sway, hud: { ...settings.hud } },
    });
    await g.init(progress);
    game = g;
    window.__game = g;
    sitemap = new SiteMap(ui, g);
    g.applySettings(settings);
    g.on('event', gameEvent);
    g.on('frame', gameFrame);
    g.on('machine', (ex) => { sound.setMachine(ex); touch.configure(ex); });
    // the machine set down on its tracks: a heavy thump and the clank of the running gear
    g.on('recovered', () => { sound.impact('earth', 1); sound.impact('steel', 0.6); });
    // water in the engine: it stops dead with a clunk
    g.on('flooded', () => { sound.impact('steel', 0.45); sound.impact('soil', 0.8); });
    g.on('refuelled', () => sound.impact('steel', 0.35));
    g.on('started', () => sound.crank(0.9));
    g.on('weather', (r) => sound.setAmbient(g.mapDef.id, r));
    sound.bindPhysics(g.physics, g);
    sound.setMachine(g.ex);
    sound.setAmbient(g.mapDef.id, g.rainAmount);
    touch.configure(g.ex);
    if (setup) savePref('setup', { map: setup.map, seed: setup.seed, hours: setup.hours, overcast: setup.overcast, machine: setup.machine, livery: setup.livery, loadout: setup.loadout });
    loading.classList.add('hide');
    input.suppressUntilReleased();
    g.start();
    updateTouch();
    const where = opts.machineState ? 'Welcome back to' : 'Welcome to';
    g.hud.toast(`${where} ${g.mapDef.name} ${g.mapDef.icon}`, 2600);
    if (!opts.machineState && !loadPref('tipShown', false)) {
      const veh = g.ex.isVehicle, tower = g.ex.kind === 'tower';
      setTimeout(() => game === g && g.hud.toast(tower
        ? (input.hasGamepad ? 'Left stick slews and runs the trolley, the right stick hoists; A hooks a load on or lets it go.' : coarse ? 'The left pad slews and runs the trolley, the right pad hoists. Tap the hook camera to enlarge it.' : 'A/D slew, W/S run the trolley, I/K hoist, Space hooks a load on or lets it go. Esc pauses.')
        : veh
        ? (input.hasGamepad ? 'Left stick steers, the triggers drive, the right stick works the implement. Menu button pauses.' : coarse ? 'The left pad drives and steers, the right pad works the implement.' : 'WASD drives and steers, IJKL work the implement. Esc pauses.')
        : (input.hasGamepad ? 'Sticks are the levers, triggers are the pedals. Menu button pauses.' : coarse ? 'Left and right pads are the levers, the sliders between them drive the tracks.' : 'WASD and IJKL are the levers, Q/E drive the tracks. Esc pauses.'), 6000), 2800);
      savePref('tipShown', true);
    }
    window.__ready = true;
    return g;
  } catch (e) {
    console.error(e);
    loadText.textContent = 'Something went wrong: ' + e.message;
    const b = document.createElement('button');
    b.className = 'btn primary';
    b.textContent = 'Reload';
    b.onclick = () => location.reload();
    loadText.after(b);
    return null;
  } finally {
    starting = false;
  }
}

function gameEvent(ev) {
  if (menus.open) { menuEvent(ev); return; }
  if (sitemap && sitemap.open) {
    if (ev === 'map' || ev === 'pause' || ev === 'back') { sitemap.close(); sound.ui('back'); }
    return;
  }
  switch (ev) {
    case 'map': sitemap.show(); sound.ui('ok'); break;
    case 'pause': openPause(); break;
    case 'gamepad': game.hud.toast(`🎮 Controller connected`, 1800); break;
    case 'gamepad-lost': game.hud.toast('Controller disconnected', 2200, 'warn'); openPause(); break;
    case 'screenshot': screenshot(); break;
    default: break;
  }
}

function gameFrame(dt) {
  if (!game.paused) sound.update(dt, game);
  dynResUpdate(dt);
  if (sitemap) sitemap.update(dt);
  updateTouch();
  if (touch.active) touch.sync(game.ex);
}

function openPause() {
  if (!game || game.paused) return;
  game.setPaused(true);
  sound.silence();
  menus.showPause();
  updateTouch();
}

function resume() {
  if (!game) return;
  menus.closeAll();
  game.setPaused(false);
  input.suppressUntilReleased();
  updateTouch();
}

async function saveGame() {
  if (!game) return false;
  try {
    const data = game.serialize();
    const ex = game.ex;
    const meta = { map: data.map, seed: data.seed, machine: ex.spec.id, livery: ex.livery.id, loadout: { ...ex.loadout }, playTime: game.playTime };
    await putSave(`${data.map}:${data.seed}`, meta, data);
    game.hud.toast('💾 Site saved', 1600);
    return true;
  } catch (e) {
    console.error(e);
    game.hud.toast('Could not save: ' + (e && e.message ? e.message : 'storage unavailable'), 3200, 'warn');
    return false;
  }
}

async function quit(save) {
  if (save) await saveGame();
  if (sitemap) { sitemap.dispose(); sitemap = null; }
  if (game) { game.dispose(); game = null; window.__game = null; }
  sound.silence();
  sound.release();
  touch.setVisible(false);
  document.body.classList.remove('touch');
  ensureShowroom();
  startMenuLoop();
  await menus.showMain();
}

async function continueSave(slot) {
  let d = null;
  try { d = await getSave(slot); } catch (e) { console.error(e); }
  if (!d || !d.map) { sound.ui('back'); return; }
  const ms = d.machine || {};
  await startGame({
    map: d.map, seed: d.seed, machine: ms.machine, livery: ms.livery, loadout: ms.loadout,
    machineState: d.machine, terrainChunks: d.terrain, props: d.props, trucks: d.trucks, yard: d.yard, trees: d.trees, ice: d.ice, hours: d.hours, overcast: d.overcast, rain: d.rain, wet: d.wet, timeFlow: d.timeFlow, playTime: d.playTime,
    gen: d.gen ?? 1,
  });
}

function setupToOpts(setup) {
  return { map: setup.map, seed: setup.seed, machine: setup.machine, livery: setup.livery, loadout: { ...setup.loadout }, hours: setup.hours, overcast: setup.overcast };
}

function quickStart() {
  const base = lastSetup();
  const map = MAPS[Math.floor(Math.random() * MAPS.length)];
  const setup = { ...base, map: map.id, seed: randomSeed(), hours: map.sky.hours, overcast: map.sky.overcast };
  startGame(setupToOpts(setup), setup);
}

function screenshot() {
  if (!game) return;
  game.renderer.render(game.scene, game.camera);
  const a = document.createElement('a');
  a.download = `groundwork-${game.mapDef.id}-${Date.now()}.png`;
  a.href = renderer.domElement.toDataURL('image/png');
  a.click();
  game.hud.toast('📷 Screenshot saved', 1400);
}

// ------------------------------------------------------------------ menus
const menus = new MenuUI(ui, input, {
  listSaves,
  deleteSave,
  continueSave,
  quickStart,
  lastSetup,
  currentSetup,
  showroomOffset: (f, fy) => { if (showroom) showroom.setOffset(f, fy); },
  showroomGarage: (on) => { if (showroom) showroom.setGarage(on); },
  machineThumb,
  toolThumb,
  siteThumb,
  preview: (machine, livery, loadout) => { if (showroom) showroom.setMachine(machine, livery, loadout); },
  previewSite: (map, hours, overcast, seed) => { if (showroom) showroom.setSite(map, hours, overcast, seed); },
  showroomSite: (on) => { if (showroom) showroom.setSiteView(on); },
  startNew: (setup) => startGame(setupToOpts(setup), setup),
  gameInfo: () => {
    if (!game) return '';
    const ex = game.ex, min = Math.floor(game.playTime / 60);
    return `${game.mapDef.icon} ${game.mapDef.name} · seed “${game.seed}” · ${ex.spec.name} · ${describeLoadout(ex.loadout)} · ${min} min on site`;
  },
  resume,
  applyLoadout: (lo) => {
    game.setLoadout(lo);
    resume();
    game.hud.toast(`Coupled: ${describeLoadout(game.ex.loadout)}`, 2000);
  },
  applyMachine: (setup) => {
    game.swapMachine(setup);
    resume();
    game.hud.toast(`${game.ex.spec.name} delivered`, 2000);
  },
  overturned: () => !!game && game.ex.tilt > 0.87,
  drowned: () => !!game && !!game.ex.engine.drowned,
  recover: () => {
    resume();
    game.recoverMachine();
  },
  lowFuel: () => !!game && game.ex.engine.fuel < 0.9,
  dry: () => !!game && !game.ex.engine.running && !game.ex.engine.drowned,
  callBowser: () => {
    resume();
    game.callBowser();
  },
  truckLabel: () => (game && game.trucks ? game.trucks.actionLabel() : ''),
  callTruck: () => {
    if (!game || !game.trucks) return;
    resume();
    game.trucks.call();
  },
  showMap: () => {
    if (!sitemap) return;
    menus.closeAll();
    // opened from the pause menu: the game stays paused and the menu comes back on close
    sitemap.show(() => { if (game && game.paused) menus.showPause(); });
  },
  setTime: (h) => game && game.setTime(h),
  setTimeFlow: (v) => game && game.setTimeFlow(v),
  setSky: (v) => game && game.setSky(v),
  setRain: (v) => game && game.setRain(v),
  save: saveGame,
  quit,
  getSettings: () => JSON.parse(JSON.stringify(settings)),
  setSettings: (s) => { settings = s; saveSettings(settings); applySettings(); },
  resetSettings: () => { settings = JSON.parse(JSON.stringify(DEFAULTS)); saveSettings(settings); applySettings(); },
});

// clicks and taps on menu controls
menus.root.addEventListener('click', (e) => { if (e.target.closest('button, .card')) sound.ui('ok'); });

addEventListener('resize', () => {
  if (showroom) { renderer.setSize(innerWidth, innerHeight); showroom.resize(); }
});

// leaving the tab pauses the game
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game && !game.paused) openPause();
});

// ------------------------------------------------------------------ boot
applySettings();
if (params.get('map') || params.has('play')) {
  // direct start: ?map=quarry&seed=abc&machine=heavy&tool=breaker&tilt=1 ...
  const machine = params.get('machine') || 'standard';
  const spec = machineById(machine);
  const lo = defaultLoadout(spec);
  if (params.get('tool')) lo.tool = params.get('tool');
  if (params.get('size')) lo.size = +params.get('size');
  if (params.get('tilt')) lo.tilt = params.get('tilt') === '1';
  if (params.get('thumb')) lo.thumb = params.get('thumb') === '1';
  // a size the chosen attachment doesn't come in (?tool=grading keeps the bucket's) -> its usual one
  fixLoadout({ machine, loadout: lo });
  if (params.get('q')) { settings.graphics.quality = params.get('q'); settings.graphics.shadows = preset(params.get('q')).shadows; applyPixelRatio(); }
  startGame({
    map: params.get('map') || 'countryside', seed: params.get('seed') || 'groundwork', machine, livery: params.get('liv') || 'yellow', loadout: lo,
    hours: params.get('hours') ? +params.get('hours') : undefined, rain: params.get('rain') ? +params.get('rain') : 0,
  }).then((g) => {
    if (g && params.get('cam')) g.camRig.setMode(params.get('cam'));
  });
} else {
  ensureShowroom();
  loading.classList.add('hide');
  startMenuLoop();
  menus.showMain().then(() => { window.__menuReady = true; });
}

// installable and playable offline once loaded (only over https, i.e. on the published site)
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const reg = () => navigator.serviceWorker.register('sw.js').catch(() => {});
  if (document.readyState === 'complete') reg(); else window.addEventListener('load', reg);
}
