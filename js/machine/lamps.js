// Lamps and the cab monitor: roof and boom work lights that really light the dig at night, the
// rotating beacon, lens glows, and the machine display on the right-hand pillar.
import * as THREE from 'three';
import { markShared } from '../gfx/dispose.js';
import { getMaterials } from './materials.js';
import { describeLoadout } from './specs.js';

const _v = new THREE.Vector3(), _w = new THREE.Vector3();
const LENS_ON = new THREE.Color(0xfffaf0), LENS_OFF = new THREE.Color(0x8e8f8a);
const BEACON_ON = new THREE.Color(0xffa320), BEACON_DIM = new THREE.Color(0x6a3a0c);

let glowTex = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.16, 'rgba(255,250,236,0.8)');
  g.addColorStop(0.45, 'rgba(255,240,214,0.16)');
  g.addColorStop(1, 'rgba(255,240,214,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  markShared(glowTex);
  return glowTex;
}

export function glow(color, size) {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
  sp.scale.setScalar(size);
  sp.visible = false;
  sp.renderOrder = 6;
  return sp;
}

export class Lamps {
  constructor(ex) {
    this.ex = ex;
    const m = ex.rig.model, s = ex.spec.s, cab = m.cab, cb = cab.box;
    const cx = (cb.x0 + cb.x1) / 2;
    // roof flood: the ground ahead of the tracks
    this.roof = new THREE.SpotLight(0xfff0d4, 70 * s ** 1.5, 60 * s, 0.85, 0.7, 1.5);
    this.roof.position.set(cx, cb.yr + 0.07, cb.zf + 0.04);
    this.roof.target.position.set(cx, cb.yr - 3.3 * s, cb.zf - 9 * s);
    cab.group.add(this.roof, this.roof.target);
    // boom light: kept on the bucket and the ground under it
    this.boom = new THREE.SpotLight(0xfff5e2, 22 * s ** 1.5, 38 * s, 0.5, 0.6, 1.5);
    this.boom.position.copy(m.boom.lightPos);
    m.boom.group.add(this.boom);
    m.root.add(this.boom.target);
    this.spots = [this.roof, this.boom];
    for (const l of this.spots) { l.castShadow = false; l.visible = false; }
    // glows on the lenses
    this.glows = [];
    for (const lx of [cb.x0 + 0.15, cb.x1 - 0.15]) {
      const g = glow(0xfff2d8, 0.75 * s);
      g.position.set(lx, cb.yr + 0.07, cb.zf + 0.05);
      cab.group.add(g);
      this.glows.push(g);
    }
    const gb = glow(0xfff2d8, 0.8 * s);
    gb.position.copy(m.boom.lightPos).add(_v.set(0, 0, -0.05 * s));
    m.boom.group.add(gb);
    this.glows.push(gb);
    this.beaconGlow = glow(0xff9a20, 0.9);
    this.beaconGlow.position.copy(cab.beacon.position).add(_v.set(0, 0.1, 0));
    cab.group.add(this.beaconGlow);
    this.phase = Math.random() * 6;
    this.on = null;
    // monitor
    this.screen = { canvas: cab.screenCanvas, tex: cab.screenTex, t: 0 };
  }

  // the lights-on variant of every material is compiled ahead, so switching the lamps on never stalls
  prewarm(renderer, scene, camera) {
    if (this._warm || !renderer.compileAsync) return;
    this._warm = true;
    for (const l of this.spots) l.visible = true;
    try {
      const par = renderer.extensions && renderer.extensions.has('KHR_parallel_shader_compile');
      if (par) renderer.compileAsync(scene, camera).catch(() => {});
      else renderer.compile(scene, camera);
    } catch (e) { /* nothing to warm */ }
    for (const l of this.spots) l.visible = !!this.on;
  }

  update(dt, sky, game) {
    const ex = this.ex, M = getMaterials(), night = sky ? sky.night : 0;
    const on = !!ex.lights;
    if (on !== this.on) {
      this.on = on;
      for (const l of this.spots) l.visible = on;
      M.lens.color.copy(on ? LENS_ON : LENS_OFF);
    }
    if (on) {
      // aim the boom light just below the coupler, at the bucket and the ground it is working
      const tool = ex.rig.tool.group;
      tool.getWorldPosition(_v);
      _v.y -= 0.8 * ex.spec.s;
      ex.rig.model.root.worldToLocal(_w.copy(_v));
      this.boom.target.position.copy(_w);
      const a = Math.min(1, 0.06 + night * 1.1);
      for (const g of this.glows) { g.visible = a > 0.07; g.material.opacity = a; }
    } else for (const g of this.glows) g.visible = false;
    // beacon: a reflector turning round a bulb, about 80 turns a minute
    if (ex.beacon) {
      this.phase += dt * 8.4;
      const f = Math.pow(Math.max(0, Math.cos(this.phase)), 3);
      M.lensOrange.color.copy(BEACON_DIM).lerp(BEACON_ON, 0.25 + 0.75 * f);
      const a = f * Math.min(1, 0.1 + night * 1.2);
      this.beaconGlow.visible = a > 0.04;
      this.beaconGlow.material.opacity = a;
    } else {
      M.lensOrange.color.copy(BEACON_DIM);
      this.beaconGlow.visible = false;
    }
    // the machine display: redrawn twice a second
    const sc = this.screen;
    // (not while the guidance display is fitted over it)
    const gs = this.ex.gradeScreen;
    if ((sc.t -= dt) <= 0 && sc.canvas && !(gs && gs.visible)) {
      sc.t = 0.5;
      this._drawScreen(sc.canvas.getContext('2d'), sc.canvas.width, sc.canvas.height, game);
      sc.tex.needsUpdate = true;
    }
  }

  _drawScreen(c, W, H, game) {
    const ex = this.ex, e = ex.engine;
    const bg = c.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#13232f');
    bg.addColorStop(1, '#0a131a');
    c.fillStyle = bg;
    c.fillRect(0, 0, W, H);
    // top bar: clock, mode
    c.fillStyle = '#1d3444';
    c.fillRect(0, 0, W, 26);
    c.font = 'bold 15px system-ui, sans-serif';
    c.textBaseline = 'middle';
    c.fillStyle = '#f2b705';
    c.textAlign = 'left';
    c.fillText('TERRAX', 8, 13);
    const hrs = game && game.sky ? game.sky.hours : 12;
    const hh = Math.floor(hrs), mm = Math.floor((hrs - hh) * 60);
    c.fillStyle = '#e8eef2';
    c.textAlign = 'center';
    c.fillText(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, W / 2, 13);
    c.fillStyle = '#f2b705';
    c.fillRect(W - 30, 4, 22, 18);
    c.fillStyle = '#111';
    c.fillText(e.autoIdle && e.rpm < ex.rpmIdle + 60 ? 'E' : 'P', W - 19, 13.5);
    // vertical gauges: fuel and hydraulic oil temperature
    const vbar = (x, f, col, top, bot) => {
      c.fillStyle = '#25394a';
      c.fillRect(x, 36, 14, 92);
      c.fillStyle = col;
      const hgt = Math.max(0, Math.min(1, f)) * 88;
      c.fillRect(x + 2, 126 - hgt, 10, hgt);
      c.fillStyle = '#9fb3c2';
      c.font = 'bold 10px system-ui, sans-serif';
      c.fillText(top, x + 7, 31);
      c.fillText(bot, x + 7, 135);
    };
    const fuel = e.fuel ?? 1;
    vbar(12, fuel, fuel < 0.15 ? '#e0452f' : '#4fc16e', 'F', 'E');
    const tf = (ex.hydroTemp - 20) / 80;
    vbar(36, tf, tf > 0.85 ? '#e0452f' : '#4aa3df', 'H', 'C');
    // engine speed
    c.textAlign = 'center';
    c.fillStyle = '#e8eef2';
    c.font = 'bold 40px system-ui, sans-serif';
    c.fillText(String(Math.round(e.rpm / 10) * 10), 150, 66);
    c.font = '12px system-ui, sans-serif';
    c.fillStyle = '#9fb3c2';
    c.fillText('rpm', 150, 92);
    // hydraulic load
    c.fillStyle = '#25394a';
    c.fillRect(72, 104, 160, 10);
    c.fillStyle = e.load > 0.85 ? '#e0452f' : '#f2b705';
    c.fillRect(72, 104, 160 * Math.max(0, Math.min(1, e.load || 0)), 10);
    c.fillStyle = '#9fb3c2';
    c.font = '10px system-ui, sans-serif';
    c.fillText('HYD LOAD', 152, 124);
    // status lamps
    const lamp = (x, label, on, col) => {
      c.fillStyle = on ? col : '#25394a';
      c.beginPath();
      c.arc(x, 146, 9, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = on ? '#111' : '#6d8292';
      c.font = 'bold 9px system-ui, sans-serif';
      c.fillText(label, x, 146.5);
    };
    lamp(80, 'LT', ex.lights, '#ffe9a8');
    lamp(104, 'BC', ex.beacon, '#ffa320');
    lamp(128, 'AI', e.autoIdle, '#4fc16e');
    lamp(152, ex.speedHigh ? 'HI' : 'LO', true, ex.speedHigh ? '#f2b705' : '#9fb3c2');
    const tiltDeg = Math.abs(ex.tilt || 0) * (180 / Math.PI);
    lamp(176, '⚠', tiltDeg > 15, '#e0452f');
    // hour meter and fitted tool
    c.textAlign = 'left';
    c.fillStyle = '#9fb3c2';
    c.font = '10px system-ui, sans-serif';
    c.fillText(`${(e.hours || 0).toFixed(1)} h`, 196, 142);
    c.textAlign = 'center';
    c.fillStyle = '#c8d6df';
    c.font = 'bold 11px system-ui, sans-serif';
    let tool = describeLoadout(ex.loadout);
    if (tool.length > 34) tool = tool.slice(0, 33) + '…';
    c.fillText(tool, W / 2, 166);
  }
}
