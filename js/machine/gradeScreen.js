// The cab's main display (it takes the place of the machine monitor), in the style of the 2D machine guidance
// screens real excavators carry: a cut/fill light bar, a plan view of the machine and its reach,
// the bucket seen from the front and from the side against the design level, and the cut/fill at
// the left end, the centre and the right end of the cutting edge, and under it all the machine
// status the monitor showed (clock, mode, fuel, oil temperature, rpm, hydraulic load, lamps, hours).
// The design is a level plane at the reference height (key G sets it at the edge).
import * as THREE from 'three';
import { describeLoadout } from './specs.js';

const DEG = 180 / Math.PI;
const TOL = 0.03; // on grade within ±3 cm
const COL = { above: '#e5484d', below: '#3b82f6', on: '#2fbf71', ink: '#e8eaed', muted: '#9aa3ad', panel: '#eef1f4', line: '#c9d0d7', design: '#22a35a' };
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _q = new THREE.Quaternion();

// convex outline of 2D points [x0, y0, x1, y1, ...] (monotone chain)
function hull(xy) {
  const n = xy.length / 2;
  if (n < 3) return [];
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => xy[2 * a] - xy[2 * b] || xy[2 * a + 1] - xy[2 * b + 1]);
  const cr = (o, a, b) => (xy[2 * a] - xy[2 * o]) * (xy[2 * b + 1] - xy[2 * o + 1]) - (xy[2 * a + 1] - xy[2 * o + 1]) * (xy[2 * b] - xy[2 * o]);
  const lo = [], up = [];
  for (const i of idx) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], i) <= 0) lo.pop(); lo.push(i); }
  for (let j = idx.length - 1; j >= 0; j--) { const i = idx[j]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], i) <= 0) up.pop(); up.push(i); }
  lo.pop(); up.pop();
  return lo.concat(up);
}

const state = (v) => (v > TOL ? 'above' : v < -TOL ? 'below' : 'on');
const fmt = (v) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(3);

export class GradeScreen {
  constructor(ex) {
    this.ex = ex;
    const cab = ex.rig.model.cab, b = cab.box, eye = cab.eye;
    const W = (this.W = 800), H = (this.H = 560);
    this.canvas = document.createElement('canvas');
    this.canvas.width = W; this.canvas.height = H;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    // a display 30 % wider than the stock monitor, in a rugged case, fitted over the monitor's mount
    const sw = 0.215 * 1.3, sh = sw * H / W;
    this.group = new THREE.Group();
    this.monitor = cab.screen || null;
    if (this.monitor) {
      this.group.position.copy(this.monitor.position);
      this.group.quaternion.copy(this.monitor.quaternion);
      this.group.translateZ(0.03);
    } else {
      const pos = new THREE.Vector3(b.x1 - 0.14, eye.y - 0.06, b.zf + 0.14);
      this.group.position.copy(pos);
      const d = _a.subVectors(eye, pos);
      this.group.rotation.set(-Math.atan2(d.y, Math.hypot(d.x, d.z)), Math.atan2(d.x, d.z), 0, 'YXZ');
    }
    const caseMat = new THREE.MeshStandardMaterial({ color: 0x1c1d1f, roughness: 0.8 });
    const shell = new THREE.Mesh(new THREE.BoxGeometry(sw + 0.03, sh + 0.03, 0.022), caseMat);
    shell.position.z = -0.012;
    const bumper = new THREE.Mesh(new THREE.BoxGeometry(sw + 0.04, sh + 0.04, 0.012), new THREE.MeshStandardMaterial({ color: 0xd8a514, roughness: 0.7 }));
    bumper.position.z = -0.02;
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.04, 8), caseMat);
    arm.rotation.x = Math.PI / 2;
    arm.position.z = -0.04;
    this.screen = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), new THREE.MeshBasicMaterial({ map: this.tex, toneMapped: false }));
    this.screen.position.z = 0.0001;
    this.group.add(shell, bumper, arm, this.screen);
    cab.group.add(this.group);
    this.t = 0;
    this.maxR = 0;
    this.visible = true;
    if (this.monitor) this.monitor.visible = false;
  }

  // off: the stock monitor comes back in its place
  setVisible(v) {
    if (v === this.visible) return;
    this.visible = v;
    this.group.visible = v;
    if (this.monitor) this.monitor.visible = !v;
  }

  update(dt, game, show) {
    this.setVisible(!!show);
    if (!this.visible || (this.t -= dt) > 0) return;
    this.t = 0.16;
    this._draw(this.canvas.getContext('2d'), game);
    this.tex.needsUpdate = true;
  }

  // ---------------------------------------------------------------- measurements
  _measure(game) {
    const ex = this.ex, m = ex.rig.model, w = ex.work;
    ex.root.updateMatrixWorld(true);
    const tip = ex.rig.toolTipWorld(new THREE.Vector3());
    const tp = m.toolPivot.getWorldPosition(new THREE.Vector3());
    const sp = m.stickPivot.getWorldPosition(new THREE.Vector3());
    const foot = m.boomPivot.getWorldPosition(new THREE.Vector3());
    const hq = ex.houseQuat(_q);
    const fw = new THREE.Vector3(0, 0, -1).applyQuaternion(hq); fw.y = 0; fw.normalize();
    const rt = new THREE.Vector3(1, 0, 0).applyQuaternion(hq); rt.y = 0; rt.normalize();
    const xa = new THREE.Vector3(1, 0, 0).transformDirection(ex.rig.tool.group.matrixWorld);
    const cut = w.cutters && w.cutters[0];
    const width = cut && cut.width ? cut.width : 0.8 * ex.spec.s;
    let L = tip.clone().addScaledVector(xa, -width / 2), R = tip.clone().addScaledVector(xa, width / 2);
    if (_d.subVectors(R, L).dot(rt) < 0) [L, R] = [R, L];
    const zero = game.hud.grade.zero;
    const cross = Math.asin(Math.max(-1, Math.min(1, (R.y - L.y) / Math.max(1e-3, L.distanceTo(R))))) * DEG;
    const reach = Math.hypot(tip.x - foot.x, tip.z - foot.z);
    this.maxR = Math.max(this.maxR, reach, 5 * ex.spec.s);
    return { tip, tp, sp, foot, fw, rt, L, R, width, zero, cross, reach,
      vC: tip.y - zero, vL: L.y - zero, vR: R.y - zero, sil: this._silhouette(), hTop: 0 };
  }

  // The real attachment, in world space: a sample of the vertices of the tool and of what carries
  // it on the stick (coupler, tiltrotator, gripper), so every view draws it at its true size and
  // where it really is, tilted and rotated as it is
  _silhouette() {
    const ex = this.ex, m = ex.rig.model, tool = ex.rig.tool.group;
    if (!this._sil || this._sil.tool !== tool) {
      let root = tool;
      while (root.parent && root.parent !== m.toolPivot) root = root.parent;
      if (!root.parent) root = tool;
      const inTool = (o) => { for (let p = o; p; p = p.parent) if (p === tool) return true; return false; };
      const sets = { tool, parts: [] };
      root.traverse((o) => {
        if (!o.isMesh || o.isInstancedMesh || !o.geometry || !o.geometry.attributes.position) return;
        const pos = o.geometry.attributes.position, step = Math.max(1, Math.floor(pos.count / 160));
        const a = [];
        for (let i = 0; i < pos.count; i += step) a.push(pos.getX(i), pos.getY(i), pos.getZ(i));
        sets.parts.push({ o, tool: inTool(o), pts: new Float32Array(a) });
      });
      this._sil = sets;
    }
    // world positions, grouped into the tool and its mount
    const out = { tool: [], mount: [] };
    for (const pt of this._sil.parts) {
      if (!pt.o.visible || !pt.o.parent) continue;
      const mw = pt.o.matrixWorld, a = pt.pts, dst = pt.tool ? out.tool : out.mount;
      for (let i = 0; i < a.length; i += 3) { _a.set(a[i], a[i + 1], a[i + 2]).applyMatrix4(mw); dst.push(_a.x, _a.y, _a.z); }
    }
    return out;
  }

  // draw the attachment outline in a view: map(x, y, z) -> [screen x, screen y]
  _drawSil(c, sil, map, lw = 2) {
    for (const [key, fill, stroke] of [['mount', '#e0a810', '#7a5a06'], ['tool', '#5d646b', '#2a2e33']]) {
      const w = sil[key];
      if (w.length < 9) continue;
      const xy = new Float32Array((w.length / 3) * 2);
      for (let i = 0, j = 0; i < w.length; i += 3, j += 2) { const p = map(w[i], w[i + 1], w[i + 2]); xy[j] = p[0]; xy[j + 1] = p[1]; }
      const h = hull(xy);
      if (h.length < 3) continue;
      c.fillStyle = fill; c.strokeStyle = stroke; c.lineWidth = lw; c.lineJoin = 'round';
      c.beginPath();
      h.forEach((i, n) => (n ? c.lineTo(xy[2 * i], xy[2 * i + 1]) : c.moveTo(xy[2 * i], xy[2 * i + 1])));
      c.closePath(); c.fill(); c.stroke();
    }
  }

  // ---------------------------------------------------------------- drawing
  _draw(c, game) {
    const W = this.W, H = this.H, ms = this._measure(game);
    // how far the tool stands above its tip: the views keep all of it in frame (its mount may run
    // off the top)
    { const a = ms.sil.tool; for (let i = 1; i < a.length; i += 3) ms.hTop = Math.max(ms.hTop, a[i] - ms.tip.y); }
    this._game = game;
    c.fillStyle = '#101418';
    c.fillRect(0, 0, W, H);
    c.textBaseline = 'middle';
    this._topBar(c, ms);
    this._lightBar(c, ms, 0, 52, 58, 372);
    this._plan(c, ms, 62, 52, 330, 372, game);
    this._front(c, ms, 396, 52, 400, 184);
    this._side(c, ms, 396, 240, 400, 184);
    this._bottom(c, ms, 0, 428, W, 72);
    this._status(c, game, 0, 500, W, 60);
  }

  // machine status strip (what the stock monitor shows)
  _status(c, game, x, y, w, h) {
    const ex = this.ex, e = ex.engine;
    c.fillStyle = '#0c1115';
    c.fillRect(x, y, w, h);
    c.fillStyle = '#26303a';
    c.fillRect(x, y, w, 2);
    const hbar = (bx, by, lab, f, col) => {
      c.fillStyle = COL.muted; c.font = 'bold 12px system-ui, sans-serif'; c.textAlign = 'left';
      c.fillText(lab, bx, by);
      c.fillStyle = '#25313c'; c.fillRect(bx + 50, by - 6, 90, 12);
      c.fillStyle = col; c.fillRect(bx + 50, by - 6, 90 * Math.max(0, Math.min(1, f)), 12);
    };
    const fuel = e.fuel ?? 1;
    hbar(x + 12, y + 18, 'FUEL', fuel, fuel < 0.15 ? COL.above : '#4fc16e');
    const tf = (ex.hydroTemp - 20) / 80;
    hbar(x + 12, y + 42, 'OIL', tf, tf > 0.85 ? COL.above : '#4aa3df');
    // engine speed and hydraulic load
    c.fillStyle = COL.ink; c.font = 'bold 30px system-ui, sans-serif'; c.textAlign = 'right';
    c.fillText(String(Math.round(e.rpm / 10) * 10), x + 240, y + 28);
    c.fillStyle = COL.muted; c.font = '13px system-ui, sans-serif'; c.textAlign = 'left';
    c.fillText('rpm', x + 246, y + 32);
    const ld = Math.max(0, Math.min(1, e.load || 0));
    c.fillStyle = '#25313c'; c.fillRect(x + 172, y + 44, 106, 8);
    c.fillStyle = ld > 0.85 ? COL.above : '#f2b705'; c.fillRect(x + 172, y + 44, 106 * ld, 8);
    c.fillStyle = COL.muted; c.font = 'bold 10px system-ui, sans-serif'; c.textAlign = 'right';
    c.fillText('LOAD', x + 166, y + 48);
    // status lamps
    const lamp = (lx, label, on, col) => {
      c.fillStyle = on ? col : '#25313c';
      c.beginPath(); c.arc(lx, y + 30, 13, 0, Math.PI * 2); c.fill();
      c.fillStyle = on ? '#111' : '#6d8292'; c.font = 'bold 11px system-ui, sans-serif'; c.textAlign = 'center';
      c.fillText(label, lx, y + 30.5);
    };
    const tiltDeg = Math.abs(ex.tilt || 0) * DEG;
    lamp(x + 318, 'LT', ex.lights, '#ffe9a8');
    lamp(x + 350, 'BC', ex.beacon, '#ffa320');
    lamp(x + 382, 'AI', e.autoIdle, '#4fc16e');
    lamp(x + 414, ex.speedHigh ? 'HI' : 'LO', true, ex.speedHigh ? '#f2b705' : '#9fb3c2');
    lamp(x + 446, '⚠', tiltDeg > 15, COL.above);
    // fitted tool and hour meter
    let tool = describeLoadout(ex.loadout);
    if (tool.length > 38) tool = tool.slice(0, 37) + '…';
    c.fillStyle = '#c8d6df'; c.font = 'bold 14px system-ui, sans-serif'; c.textAlign = 'right';
    c.fillText(tool, x + w - 12, y + 20);
    c.fillStyle = COL.muted; c.font = '13px system-ui, sans-serif';
    c.fillText(`${(e.hours || 0).toFixed(1)} h`, x + w - 12, y + 42);
  }

  _topBar(c, ms) {
    const W = this.W;
    c.fillStyle = '#1b2229';
    c.fillRect(0, 0, W, 48);
    const ex = this.ex, e = ex.engine, game = this._game;
    c.fillStyle = '#f2b705';
    c.font = 'bold 20px system-ui, sans-serif';
    c.textAlign = 'left';
    c.fillText('TERRAX', 14, 24);
    c.fillStyle = COL.muted;
    c.font = '14px system-ui, sans-serif';
    c.fillText('2D guidance · level 0 · ±3 cm', 104, 24);
    const hrs = game && game.sky ? game.sky.hours : 12;
    const hh = Math.floor(hrs), mm = Math.floor((hrs - hh) * 60);
    c.fillStyle = COL.ink;
    c.font = 'bold 20px system-ui, sans-serif';
    c.textAlign = 'center';
    c.fillText(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, 342, 24);
    c.fillStyle = '#f2b705';
    c.fillRect(392, 10, 28, 28);
    c.fillStyle = '#111';
    c.fillText(e.autoIdle && e.rpm < ex.rpmIdle + 60 ? 'E' : 'P', 406, 25);
    // big centre value
    const st = state(ms.vC);
    c.fillStyle = COL[st];
    c.fillRect(W - 330, 4, 200, 40);
    c.fillStyle = '#fff';
    c.font = 'bold 26px system-ui, sans-serif';
    c.textAlign = 'center';
    c.fillText(`${st === 'above' ? '▼' : st === 'below' ? '▲' : '◆'} ${fmt(ms.vC)}`, W - 230, 25);
    // cross slope
    const pct = Math.tan(ms.cross / DEG) * 100;
    c.fillStyle = Math.abs(pct) < 0.5 ? COL.on : '#2a3440';
    c.fillRect(W - 124, 4, 120, 40);
    c.fillStyle = '#fff';
    c.font = 'bold 20px system-ui, sans-serif';
    c.fillText(`${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(1)} %`, W - 64, 25);
  }

  // vertical cut/fill light bar: chevrons above and below a green on-grade band
  _lightBar(c, ms, x, y, w, h) {
    c.fillStyle = '#161c22';
    c.fillRect(x + 4, y + 4, w - 8, h - 8);
    const cy = y + h / 2, range = 0.3, k = (h / 2 - 20) / range;
    const v = Math.max(-range, Math.min(range, ms.vC));
    const st = state(ms.vC);
    // chevrons, lit on the side the edge is
    for (let i = 1; i <= 4; i++) {
      for (const sgn of [-1, 1]) {
        const lit = (sgn < 0 && st === 'above' && Math.abs(v) >= (i - 1) * range / 4) || (sgn > 0 && st === 'below' && Math.abs(v) >= (i - 1) * range / 4);
        const yy = cy + sgn * (14 + i * 30);
        c.fillStyle = lit ? (sgn < 0 ? COL.above : COL.below) : '#2a333c';
        c.beginPath();
        // pointing towards the band: down when above, up when below
        if (sgn < 0) { c.moveTo(x + 12, yy - 9); c.lineTo(x + w - 12, yy - 9); c.lineTo(x + w / 2, yy + 9); }
        else { c.moveTo(x + 12, yy + 9); c.lineTo(x + w - 12, yy + 9); c.lineTo(x + w / 2, yy - 9); }
        c.closePath();
        c.fill();
      }
    }
    c.fillStyle = st === 'on' ? COL.on : '#1f5136';
    c.fillRect(x + 10, cy - 10, w - 20, 20);
    // marker
    const my = cy - v * k;
    c.fillStyle = '#fff';
    c.beginPath(); c.moveTo(x + 4, my - 7); c.lineTo(x + 14, my); c.lineTo(x + 4, my + 7); c.fill();
  }

  _panel(c, x, y, w, h, title) {
    c.fillStyle = COL.panel;
    c.fillRect(x, y, w, h);
    c.fillStyle = '#5b6672';
    c.font = 'bold 13px system-ui, sans-serif';
    c.textAlign = 'left';
    c.fillText(title, x + 8, y + 12);
  }

  // plan view: north up, the machine at the centre, its reach and the bucket
  _plan(c, ms, x, y, w, h, game) {
    const ex = this.ex;
    this._panel(c, x, y, w, h, 'PLAN');
    c.save();
    c.beginPath(); c.rect(x, y, w, h); c.clip();
    const cx = x + w / 2, cy = y + h / 2 + 10, k = (Math.min(w, h) / 2 - 22) / (this.maxR * 1.05);
    const P = (v) => [cx + (v.x - ex.p.x) * k, cy + (v.z - ex.p.z) * k];
    // grid
    c.strokeStyle = '#dfe4e9'; c.lineWidth = 1;
    const step = this.maxR > 12 ? 5 : 2;
    for (let g = -Math.ceil(this.maxR / step) * step; g <= this.maxR * 1.2; g += step) {
      c.beginPath(); c.moveTo(cx + g * k, y); c.lineTo(cx + g * k, y + h); c.stroke();
      c.beginPath(); c.moveTo(x, cy + g * k); c.lineTo(x + w, cy + g * k); c.stroke();
    }
    // reach rings: now and the machine's furthest
    const [fx, fz] = P(ms.foot);
    c.setLineDash([6, 6]);
    c.strokeStyle = '#e5484d'; c.lineWidth = 1.5;
    c.beginPath(); c.arc(fx, fz, ms.reach * k, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = '#9aa3ad';
    c.beginPath(); c.arc(fx, fz, this.maxR * k, 0, Math.PI * 2); c.stroke();
    c.setLineDash([]);
    // undercarriage
    const T = ex.spec.track, yaw = ex.yaw;
    const len = T.length * k, gw = (T.gauge + T.shoe) * k;
    c.save(); c.translate(cx, cy); c.rotate(-yaw);
    c.fillStyle = '#3a3f45';
    const Wh = ex.spec.wheels;
    if (Wh) {
      // four twin tyres on the axles, the frame between them
      const tw = (2 * Wh.tw + Wh.gap) * k, tl = 2 * Wh.R * k;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) c.fillRect(sx * Wh.gauge / 2 * k - tw / 2, sz * Wh.wb / 2 * k - tl / 2, tw, tl);
      c.fillRect(-gw * 0.15, -len / 2, gw * 0.3, len);
    } else {
      c.fillRect(-gw / 2, -len / 2, gw * 0.3, len);
      c.fillRect(gw / 2 - gw * 0.3, -len / 2, gw * 0.3, len);
    }
    c.restore();
    // upper structure and arm, along the arm's direction
    const hd = Math.atan2(ms.fw.x, -ms.fw.z);
    c.save(); c.translate(cx, cy); c.rotate(hd);
    c.fillStyle = '#e0a810'; c.strokeStyle = '#7a5a06'; c.lineWidth = 1.5;
    const hw = gw * 0.92, hl = len * 0.85;
    c.fillRect(-hw / 2, -hl * 0.35, hw, hl); c.strokeRect(-hw / 2, -hl * 0.35, hw, hl);
    c.restore();
    const [sx, sz] = P(ms.sp), [tx, tz] = P(ms.tip);
    c.strokeStyle = '#c48f0a'; c.lineWidth = 6; c.lineCap = 'round';
    c.beginPath(); c.moveTo(fx, fz); c.lineTo(sx, sz); c.lineTo(tx, tz); c.stroke();
    // the attachment, seen from above
    this._drawSil(c, ms.sil, (wx, wy, wz) => [cx + (wx - ex.p.x) * k, cy + (wz - ex.p.z) * k], 1);
    // cutting edge
    const [lx, lz] = P(ms.L), [rx, rz] = P(ms.R);
    c.strokeStyle = COL[state(ms.vC)]; c.lineWidth = 5;
    c.beginPath(); c.moveTo(lx, lz); c.lineTo(rx, rz); c.stroke();
    // north
    c.fillStyle = '#5b6672'; c.font = 'bold 13px system-ui, sans-serif'; c.textAlign = 'center';
    c.fillText('N ↑', x + w - 22, y + 12);
    c.textAlign = 'left';
    c.fillText(`reach ${ms.reach.toFixed(2)} m`, x + 8, y + h - 12);
    c.restore();
  }

  // the bucket seen from the cab, against the design level
  _front(c, ms, x, y, w, h) {
    this._panel(c, x, y, w, h, 'FRONT');
    c.save();
    c.beginPath(); c.rect(x, y, w, h); c.clip();
    // a fixed scale for the machine (about 5 m across on a 20 t one): a narrow bucket looks narrow
    const k = w / (6.5 * this.ex.spec.s);
    const cx = x + w / 2, dy = y + h * 0.66;
    // design level
    c.fillStyle = '#d5dbe0';
    c.fillRect(x, dy, w, h);
    c.strokeStyle = COL.design; c.lineWidth = 3;
    c.beginPath(); c.moveTo(x, dy); c.lineTo(x + w, dy); c.stroke();
    // bucket: its edge at the measured heights (clamped into view)
    // the centre is clamped into view; the ends keep their real offset from it
    const cRaw = dy - ms.vC * k, cyc = Math.max(Math.min(y + h - 30, y + 24 + ms.hTop * k), Math.min(y + h - 30, cRaw));
    const ly = cyc - (ms.vL - ms.vC) * k, ry = cyc - (ms.vR - ms.vC) * k;
    if (cyc !== cRaw) {
      c.fillStyle = '#5b6672'; c.font = 'bold 13px system-ui, sans-serif'; c.textAlign = 'right';
      c.fillText(ms.vC > 0 ? 'off scale ▲' : 'off scale ▼', x + w - 8, y + 12);
    }
    // the attachment as it is, from the cab: across the machine and up, centred on the edge
    const T = ms.tip, rt = ms.rt;
    const F = (wx, wy, wz) => [cx + ((wx - T.x) * rt.x + (wz - T.z) * rt.z) * k, cyc - (wy - T.y) * k];
    this._drawSil(c, ms.sil, F);
    const [lx] = F(ms.L.x, ms.L.y, ms.L.z), [rx] = F(ms.R.x, ms.R.y, ms.R.z);
    c.strokeStyle = COL[state(ms.vC)]; c.lineWidth = 4;
    c.beginPath(); c.moveTo(lx, ly); c.lineTo(rx, ry); c.stroke();
    // end values
    const tag = (px, py, v, al) => {
      const st = state(v), t = fmt(v);
      c.font = 'bold 15px system-ui, sans-serif';
      const tw = c.measureText(t).width + 12;
      const bx = al === 'left' ? px - tw - 6 : px + 6;
      c.fillStyle = COL[st]; c.fillRect(bx, py - 11, tw, 22);
      c.fillStyle = '#fff'; c.textAlign = 'left'; c.fillText(t, bx + 6, py);
    };
    tag(lx, ly, ms.vL, 'left');
    tag(rx, ry, ms.vR, 'right');
    c.restore();
  }

  // the bucket from the side, against the design level
  _side(c, ms, x, y, w, h) {
    this._panel(c, x, y, w, h, 'SIDE');
    c.save();
    c.beginPath(); c.rect(x, y, w, h); c.clip();
    const P = (v) => [_c.subVectors(v, ms.tip).dot(ms.fw), v.y - ms.tip.y];
    const pT = P(ms.tp), pS = P(ms.sp);
    const k = w / (6.5 * this.ex.spec.s); // same scale as the front view
    const tx = x + w * 0.62, dy = y + h * 0.7;
    const tyRaw = dy - ms.vC * k, ty = Math.max(Math.min(y + h - 8, y + 24 + ms.hTop * k), Math.min(y + h - 8, tyRaw));
    c.fillStyle = '#d5dbe0';
    c.fillRect(x, dy, w, h);
    c.strokeStyle = COL.design; c.lineWidth = 3;
    c.beginPath(); c.moveTo(x, dy); c.lineTo(x + w, dy); c.stroke();
    const S = (p) => [tx + p[0] * k, ty - p[1] * k];
    const [px, py] = S(pT), [qx, qy] = S(pS);
    // stick
    c.strokeStyle = '#c48f0a'; c.lineWidth = 12; c.lineCap = 'round';
    c.beginPath(); c.moveTo(qx, qy); c.lineTo(px, py); c.stroke();
    // the attachment from the side, as it is
    const T = ms.tip, fw = ms.fw;
    this._drawSil(c, ms.sil, (wx, wy, wz) => [tx + ((wx - T.x) * fw.x + (wz - T.z) * fw.z) * k, ty - (wy - T.y) * k]);
    void px; void py;
    // tip
    c.fillStyle = COL[state(ms.vC)];
    c.beginPath(); c.arc(tx, ty, 7, 0, Math.PI * 2); c.fill();
    if (ty !== tyRaw) {
      c.fillStyle = '#5b6672'; c.font = 'bold 13px system-ui, sans-serif'; c.textAlign = 'center';
      c.fillText(ms.vC > 0 ? 'off scale ▲' : 'off scale ▼', tx, ms.vC > 0 ? y + 30 : y + h - 14);
    }
    c.restore();
  }

  _bottom(c, ms, x, y, w, h) {
    c.fillStyle = '#1b2229';
    c.fillRect(x, y, w, h);
    const cells = [['LEFT', ms.vL], ['CENTRE', ms.vC], ['RIGHT', ms.vR]];
    const cw = (w - 16) / 3;
    cells.forEach(([lab, v], i) => {
      const bx = x + 8 + i * cw, st = state(v);
      c.fillStyle = '#10161b';
      c.fillRect(bx + 4, y + 8, cw - 8, h - 16);
      c.fillStyle = COL.muted; c.font = 'bold 12px system-ui, sans-serif'; c.textAlign = 'left';
      c.fillText(lab, bx + 14, y + 22);
      c.fillStyle = COL[st]; c.font = 'bold 28px system-ui, sans-serif'; c.textAlign = 'right';
      c.fillText(`${fmt(v)} m`, bx + cw - 48, y + 44);
      c.font = 'bold 24px system-ui, sans-serif'; c.textAlign = 'center';
      c.fillText(st === 'above' ? '▼' : st === 'below' ? '▲' : '◆', bx + cw - 26, y + 42);
    });
  }

  dispose() {
    this.group.removeFromParent();
    this.tex.dispose();
    this.screen.geometry.dispose(); this.screen.material.dispose();
  }
}
