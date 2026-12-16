// Machine guidance panel (2D, like the grade-control screens in real cabs): side view of the
// arm with the true angle of each part against the horizon, front view of the attachment with
// its cross slope and the tiltrotator's tilt and rotation, and the numbers for levelling:
// height of the edge against the reference (G sets it), depth under the ground, reach, height
// over the tracks, and the upper structure's pitch and roll.
import * as THREE from 'three';

const DEG = 180 / Math.PI;
const NS = 'http://www.w3.org/2000/svg';
const f1 = (v) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1);
const f2 = (v) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2);

function svg(tag, attrs = {}, parent = null) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}

export class Guidance {
  constructor(root) {
    this.el = document.createElement('div');
    this.el.className = 'hud-guide';
    this.el.style.display = 'none';
    root.appendChild(this.el);
    const head = document.createElement('div');
    head.className = 'gd-head';
    head.innerHTML = '<b>GUIDANCE</b><span>G sets level 0 · 8 hides</span>';
    this.el.appendChild(head);

    // ---- side view
    const W = 300, H = 170;
    this.side = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'gd-side' });
    this.el.appendChild(this.side);
    this.sGround = svg('line', { class: 'gd-ground' }, this.side);
    this.sZero = svg('line', { class: 'gd-zero' }, this.side);
    this.sZeroT = svg('text', { class: 'gd-small' }, this.side);
    this.sHouse = svg('path', { class: 'gd-house' }, this.side);
    this.sArm = svg('polyline', { class: 'gd-arm' }, this.side);
    this.sTool = svg('line', { class: 'gd-tool' }, this.side);
    this.sJoints = [0, 1, 2].map(() => svg('circle', { r: 3, class: 'gd-joint' }, this.side));
    this.sTip = svg('circle', { r: 4, class: 'gd-tip' }, this.side);
    this.sLab = ['boom', 'stick', 'tool'].map(() => svg('text', { class: 'gd-ang' }, this.side));
    this.W = W; this.H = H;

    // ---- front view + rotation dial
    const row = document.createElement('div');
    row.className = 'gd-row';
    this.el.appendChild(row);
    this.front = svg('svg', { viewBox: '0 0 150 96', class: 'gd-front' });
    row.appendChild(this.front);
    svg('line', { x1: 8, y1: 48, x2: 142, y2: 48, class: 'gd-horizon' }, this.front);
    this.fTool = svg('g', {}, this.front);
    svg('path', { d: 'M -38 -16 L 38 -16 L 32 14 L -32 14 Z', class: 'gd-bucket' }, this.fTool);
    svg('line', { x1: -32, y1: 14, x2: 32, y2: 14, class: 'gd-edge' }, this.fTool);
    this.fText = svg('text', { x: 75, y: 90, class: 'gd-ang', 'text-anchor': 'middle' }, this.front);
    this.dial = svg('svg', { viewBox: '0 0 96 96', class: 'gd-dial' });
    row.appendChild(this.dial);
    svg('circle', { cx: 48, cy: 44, r: 30, class: 'gd-ring' }, this.dial);
    for (let a = 0; a < 360; a += 45) {
      const r = a * Math.PI / 180;
      svg('line', { x1: 48 + Math.sin(r) * 26, y1: 44 - Math.cos(r) * 26, x2: 48 + Math.sin(r) * 30, y2: 44 - Math.cos(r) * 30, class: 'gd-tick' }, this.dial);
    }
    this.dNeedle = svg('line', { x1: 48, y1: 44, x2: 48, y2: 18, class: 'gd-needle' }, this.dial);
    this.dText = svg('text', { x: 48, y: 90, class: 'gd-ang', 'text-anchor': 'middle' }, this.dial);

    // ---- numbers
    this.grid = document.createElement('div');
    this.grid.className = 'gd-grid';
    this.el.appendChild(this.grid);
    this.cells = {};
    for (const [k, lab] of [['cota', 'LEVEL'], ['prof', 'DEPTH'], ['alc', 'REACH'], ['alt', 'HEIGHT'], ['cab', 'PITCH'], ['ala', 'ROLL']]) {
      const c = document.createElement('div');
      c.innerHTML = `<span>${lab}</span><b></b>`;
      this.grid.appendChild(c);
      this.cells[k] = c.querySelector('b');
      if (k === 'prof') this.profLab = c.querySelector('span');
    }

    this._v = [0, 1, 2, 3, 4].map(() => new THREE.Vector3());
    this._q = new THREE.Quaternion();
    this._fw = new THREE.Vector3();
    this._rt = new THREE.Vector3();
    this._x = new THREE.Vector3();
  }

  setVisible(v) { this.el.style.display = v ? '' : 'none'; }

  update(game, zero) {
    const ex = game.ex;
    if (!ex || ex.isVehicle) { this.el.style.display = 'none'; return; }
    const m = ex.rig.model, [foot, sp, tp, tip, tmp] = this._v;
    ex.root.updateMatrixWorld(true);
    m.boomPivot.getWorldPosition(foot);
    m.stickPivot.getWorldPosition(sp);
    m.toolPivot.getWorldPosition(tp);
    ex.rig.toolTipWorld(tip);
    // the arm's plane: the upper structure's forward direction, level
    const hq = ex.houseQuat(this._q);
    const fw = this._fw.set(0, 0, -1).applyQuaternion(hq);
    const rt = this._rt.set(1, 0, 0).applyQuaternion(hq);
    const pitch = Math.asin(Math.max(-1, Math.min(1, fw.y))) * DEG;
    const roll = Math.asin(Math.max(-1, Math.min(1, rt.y))) * DEG;
    fw.y = 0; fw.normalize();
    // 2D point in the side view (metres): along the forward direction, and up
    const P = (v) => [tmp.subVectors(v, foot).dot(fw), v.y - foot.y];
    const pF = [0, 0], pS = P(sp), pT = P(tp), pX = P(tip);
    const elev = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]) * DEG;
    const aBoom = elev(pF, pS), aStick = elev(pS, pT), aTool = elev(pT, pX);
    // scale fixed per machine (the arm's full length), so the picture doesn't breathe
    const L = Math.hypot(pS[0], pS[1]) + Math.hypot(pT[0] - pS[0], pT[1] - pS[1]) + Math.hypot(pX[0] - pT[0], pX[1] - pT[1]);
    if (!this._L || Math.abs(L - this._L) > 0.5) this._L = L;
    const k = 250 / this._L, ox = 50, oy = 62;
    const S = (p) => [(ox + p[0] * k).toFixed(1), (oy - p[1] * k).toFixed(1)];
    const sF = S(pF), sS = S(pS), sT = S(pT), sX = S(pX);
    this.sArm.setAttribute('points', `${sF} ${sS} ${sT}`);
    this.sTool.setAttribute('x1', sT[0]); this.sTool.setAttribute('y1', sT[1]);
    this.sTool.setAttribute('x2', sX[0]); this.sTool.setAttribute('y2', sX[1]);
    [sF, sS, sT].forEach((s, i) => { this.sJoints[i].setAttribute('cx', s[0]); this.sJoints[i].setAttribute('cy', s[1]); });
    this.sTip.setAttribute('cx', sX[0]); this.sTip.setAttribute('cy', sX[1]);
    const lab = (t, a, b, val, dy) => {
      t.setAttribute('x', ((+a[0] + +b[0]) / 2 + 4).toFixed(1));
      t.setAttribute('y', ((+a[1] + +b[1]) / 2 + dy).toFixed(1));
      t.textContent = `${val.toFixed(0)}°`;
    };
    lab(this.sLab[0], sF, sS, aBoom, -6);
    lab(this.sLab[1], sS, sT, aStick, 4);
    lab(this.sLab[2], sT, sX, aTool, 12);
    // the ground under the tracks and the upper structure behind the boom foot
    const base = ex.p.y - foot.y;
    const gy = (oy - base * k).toFixed(1);
    this.sGround.setAttribute('x1', 0); this.sGround.setAttribute('x2', this.W);
    this.sGround.setAttribute('y1', gy); this.sGround.setAttribute('y2', gy);
    const hy = +gy, hx = ox;
    this.sHouse.setAttribute('d', `M ${hx - 44} ${hy - 8} L ${hx - 44} ${hy - 30} L ${hx - 6} ${hy - 30} L ${hx + 4} ${hy - 8} Z M ${hx - 48} ${hy} L ${hx + 6} ${hy} L ${hx + 6} ${hy - 7} L ${hx - 48} ${hy - 7} Z`);
    // the reference level (cota 0)
    const zy = oy - (zero - foot.y) * k;
    const zIn = zy > 2 && zy < this.H - 2;
    this.sZero.style.display = zIn ? '' : 'none';
    this.sZeroT.style.display = zIn ? '' : 'none';
    if (zIn) {
      this.sZero.setAttribute('x1', 0); this.sZero.setAttribute('x2', this.W);
      this.sZero.setAttribute('y1', zy.toFixed(1)); this.sZero.setAttribute('y2', zy.toFixed(1));
      this.sZeroT.setAttribute('x', this.W - 4); this.sZeroT.setAttribute('y', (zy - 3).toFixed(1));
      this.sZeroT.setAttribute('text-anchor', 'end');
      this.sZeroT.textContent = 'level 0';
    }

    // ---- front view: the attachment's width axis against the horizon
    const xa = this._x.set(1, 0, 0).transformDirection(ex.rig.tool.group.matrixWorld);
    const cross = Math.asin(Math.max(-1, Math.min(1, xa.y))) * DEG;
    // seen from the cab: the right side down is a clockwise turn on screen
    this.fTool.setAttribute('transform', `translate(75 48) rotate(${(-cross).toFixed(1)})`);
    const pct = Math.tan(cross / DEG) * 100;
    this.fText.textContent = `cross ${f1(cross)}° · ${f1(pct)} %`;
    const tilt = (ex.q.tilt || 0) * DEG, rot = ((((ex.q.rotate || 0) * DEG) % 360) + 360) % 360;
    const hasTilt = !!ex.rig.tilt;
    this.dial.style.opacity = hasTilt ? 1 : 0.35;
    this.dNeedle.setAttribute('transform', `rotate(${rot.toFixed(1)} 48 44)`);
    this.dText.textContent = hasTilt ? `tilt ${f1(tilt)}° · rotate ${rot.toFixed(0)}°` : 'no tiltrotator';

    // ---- numbers
    const ground = game.terrain.heightAt(tip.x, tip.z);
    const overTracks = tmp.subVectors(tip, ex.p).applyQuaternion(this._q.copy(ex.R).invert()).y;
    const reach = Math.hypot(tip.x - foot.x, tip.z - foot.z);
    this.cells.cota.textContent = `${f2(tip.y - zero)} m`;
    const depth = ground - tip.y;
    this.profLab.textContent = depth >= 0 ? 'DEPTH' : 'ABOVE GROUND';
    this.cells.prof.textContent = `${Math.abs(depth).toFixed(2)} m`;
    this.cells.alc.textContent = `${reach.toFixed(2)} m`;
    this.cells.alt.textContent = `${f2(overTracks)} m`;
    this.cells.cab.textContent = `${f1(pitch)}°`;
    this.cells.ala.textContent = `${f1(roll)}°`;
  }

  dispose() { this.el.remove(); }
}
