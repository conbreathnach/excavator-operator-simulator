// Boot: renderer, input, settings, then the menu or (with ?play) straight onto a site.
import * as THREE from 'three';
import { Input } from './core/input.js';
import { Game } from './game/game.js';
import { defaultLoadout, machineById } from './machine/specs.js';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('game');
const loading = document.getElementById('loading');
const loadFill = document.getElementById('load-fill');
const loadText = document.getElementById('load-text');

function progress(f, text) {
  loadFill.style.width = `${Math.round(f * 100)}%`;
  if (text) loadText.textContent = text;
}

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

const input = new Input(canvas);

async function play(opts) {
  loading.classList.remove('hide');
  progress(0.02, 'Starting engine…');
  const game = new Game(renderer, input, opts);
  await game.init(progress);
  loading.classList.add('hide');
  game.start();
  window.__game = game;
  return game;
}

const machine = params.get('machine') || 'standard';
const spec = machineById(machine);
const lo = defaultLoadout(spec);
if (params.get('tool')) lo.tool = params.get('tool');
if (params.get('size')) lo.size = +params.get('size');
if (params.get('tilt')) lo.tilt = params.get('tilt') === '1';
if (params.get('thumb')) lo.thumb = params.get('thumb') === '1';
play({
  map: params.get('map') || 'countryside', seed: params.get('seed') || 'groundwork', machine, livery: params.get('liv') || 'yellow', loadout: lo,
  hours: params.get('hours') ? +params.get('hours') : undefined, settings: { quality: params.get('q') || 'medium' },
}).then((g) => {
  window.__ready = true;
  if (params.get('cam')) g.camRig.setMode(params.get('cam'));
}).catch((e) => {
  console.error(e);
  loadText.textContent = 'Error: ' + e.message;
});
