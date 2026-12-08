// On-screen controls for phones and tablets: two joysticks (the levers), two spring-loaded
// travel pedals between them, buttons for blade / aux / tiltrotator, and drag-to-look on the
// open screen. Multi-touch through pointer events; each control captures its own pointer. Every
// label and button follows the machine in the seat: an excavator's levers, a loader's drive
// stick and Reverse / Drive pedals, a crane's slew and hoist once its outriggers are down.
import { h } from './menu.js';

const LABELS = {
  ISO: { L: ['stick out', 'stick in', 'swing', 'swing'], R: ['boom ↓', 'boom ↑', 'curl', 'dump'] },
  SAE: { L: ['boom ↓', 'boom ↑', 'swing', 'swing'], R: ['stick out', 'stick in', 'curl', 'dump'] },
};

export class TouchControls {
  constructor(root, input, canvas) {
    this.input = input;
    this.active = false;
    this.used = false;
    this.leverL = { x: 0, y: 0 };
    this.leverR = { x: 0, y: 0 };
    this.pedalL = 0; this.pedalR = 0;
    this.blade = 0; this.side = 0; this.rotate = 0;
    this.aux1 = 0; this.aux2 = 0; this.horn = false; this.coupler = false;
    this.look = { x: 0, y: 0 };
    this.layer = h('div', { class: 'touch-layer hidden' });
    root.appendChild(this.layer);
    this.sticks = {
      L: this._stick('left', this.leverL),
      R: this._stick('right', this.leverR),
    };
    const pedals = h('div', { class: 'pedals' });
    this.pedalEls = [this._pedal(pedals, 'L'), this._pedal(pedals, 'R')];
    this.layer.appendChild(pedals);
    // buttons
    const left = h('div', { class: 'tbtns lefty' });
    const right = h('div', { class: 'tbtns righty' });
    this.layer.append(left, right);
    this.btn(left, 'Blade ▲', (v) => { this.blade = v ? 1 : 0; }, 'blade');
    this.btn(left, 'Tilt ◀', (v) => { this.side = v ? -1 : 0; }, 'tilt');
    this.btn(left, 'Blade ▼', (v) => { this.blade = v ? -1 : 0; }, 'blade');
    this.btn(left, 'Tilt ▶', (v) => { this.side = v ? 1 : 0; }, 'tilt');
    this.btn(right, 'Close\nFire', (v) => { this.aux1 = v ? 1 : 0; }, 'aux');
    this.btn(right, 'Rotate ⟲', (v) => { this.rotate = v ? -1 : 0; }, 'rot');
    this.btn(right, 'Open', (v) => { this.aux2 = v ? 1 : 0; }, 'aux');
    this.btn(right, 'Rotate ⟳', (v) => { this.rotate = v ? 1 : 0; }, 'rot');
    // top right: camera and pause
    const top = h('div', { class: 'touch-top' });
    const cam = h('button', { class: 'hud-btn', title: 'Camera' }, '🎥');
    cam.addEventListener('pointerdown', (e) => { e.preventDefault(); this.used = true; input.events.push('camera'); });
    const horn = h('button', { class: 'hud-btn', title: 'Horn' }, '📯');
    horn.addEventListener('pointerdown', (e) => { e.preventDefault(); this.horn = true; this.used = true; });
    horn.addEventListener('pointerup', () => { this.horn = false; });
    horn.addEventListener('pointercancel', () => { this.horn = false; });
    const pause = h('button', { class: 'hud-btn', title: 'Pause' }, '⏸');
    pause.addEventListener('pointerdown', (e) => { e.preventDefault(); this.used = true; input.events.push('pause'); });
    const map = h('button', { class: 'hud-btn', title: 'Site map' }, '🗺');
    map.addEventListener('pointerdown', (e) => { e.preventDefault(); this.used = true; input.events.push('map'); });
    const coupler = h('button', { class: 'hud-btn', title: 'Quick coupler (hold)' }, '🔗');
    coupler.addEventListener('pointerdown', (e) => { e.preventDefault(); this.coupler = true; this.used = true; });
    coupler.addEventListener('pointerup', () => { this.coupler = false; });
    coupler.addEventListener('pointercancel', () => { this.coupler = false; });
    coupler.addEventListener('pointerleave', () => { this.coupler = false; });
    const truck = h('button', { class: 'hud-btn', title: 'Call or send off the tipper' }, '🚚');
    truck.addEventListener('pointerdown', (e) => { e.preventDefault(); this.used = true; input.events.push('truck'); });
    top.append(coupler, truck, horn, map, cam, pause);
    this.layer.appendChild(top);
    // drag to look on the open screen; two fingers pinch the outside views in and out
    this._lookId = null;
    const pins = new Map();
    const spread = () => { const [a, b] = [...pins.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' || !this.active) return;
      pins.set(e.pointerId, [e.clientX, e.clientY]);
      this.used = true;
      if (pins.size === 2) { this._pd = spread(); this._lookId = null; return; }
      if (this._lookId !== null || pins.size > 1) return;
      this._lookId = e.pointerId;
      this._lx = e.clientX; this._ly = e.clientY;
    });
    addEventListener('pointermove', (e) => {
      const p = pins.get(e.pointerId);
      if (p) { p[0] = e.clientX; p[1] = e.clientY; }
      if (p && pins.size === 2) {
        const d = spread();
        input.mouse.wheel += (this._pd - d) / 45;
        this._pd = d;
        return;
      }
      if (e.pointerId !== this._lookId) return;
      this.look.x += (e.clientX - this._lx) * 0.005;
      this.look.y += (e.clientY - this._ly) * 0.005;
      this._lx = e.clientX; this._ly = e.clientY;
    });
    const endLook = (e) => { pins.delete(e.pointerId); if (e.pointerId === this._lookId) this._lookId = null; };
    addEventListener('pointerup', endLook);
    addEventListener('pointercancel', endLook);
    this.setPattern('ISO');
  }

  _stick(side, out) {
    const knob = h('div', { class: 'knob' });
    const labs = ['t', 'b', 'l', 'r'].map((c) => h('span', { class: 'lab ' + c }));
    const el = h('div', { class: 'stick ' + side }, knob, ...labs);
    this.layer.appendChild(el);
    let id = null, cx = 0, cy = 0, R = 1;
    const set = (e) => {
      let dx = (e.clientX - cx) / R, dy = (e.clientY - cy) / R;
      const m = Math.hypot(dx, dy);
      if (m > 1) { dx /= m; dy /= m; }
      out.x = dx; out.y = -dy;
      knob.style.transform = `translate(${dx * R}px, ${dy * R}px)`;
    };
    el.addEventListener('pointerdown', (e) => {
      if (id !== null) return;
      e.preventDefault();
      id = e.pointerId;
      el.setPointerCapture(id);
      const r = el.getBoundingClientRect();
      cx = r.left + r.width / 2; cy = r.top + r.height / 2; R = r.width * 0.36;
      this.used = true;
      set(e);
    });
    el.addEventListener('pointermove', (e) => { if (e.pointerId === id) set(e); });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      out.x = 0; out.y = 0;
      knob.style.transform = '';
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    return { el, labs };
  }

  _pedal(parent, side) {
    const knob = h('div', { class: 'knob' });
    const el = h('div', { class: 'pedal' }, knob, h('span', { class: 'lab' }, side === 'L' ? 'L track' : 'R track'));
    parent.appendChild(el);
    let id = null, cy = 0, H = 1;
    const set = (e) => {
      const v = Math.max(-1, Math.min(1, -(e.clientY - cy) / H));
      if (side === 'L') this.pedalL = v; else this.pedalR = v;
      knob.style.transform = `translateY(${-v * H}px)`;
    };
    el.addEventListener('pointerdown', (e) => {
      if (id !== null) return;
      e.preventDefault();
      id = e.pointerId;
      el.setPointerCapture(id);
      const r = el.getBoundingClientRect();
      cy = r.top + r.height / 2; H = r.height * 0.38;
      this.used = true;
      set(e);
    });
    el.addEventListener('pointermove', (e) => { if (e.pointerId === id) set(e); });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      if (side === 'L') this.pedalL = 0; else this.pedalR = 0;
      knob.style.transform = '';
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    return el;
  }

  btn(parent, label, fn, kind) {
    const b = h('button', { class: 'tbtn', 'data-kind': kind || '' }, label);
    let id = null;
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (id !== null) return;
      id = e.pointerId;
      b.setPointerCapture(id);
      b.classList.add('on');
      this.used = true;
      fn(true);
    });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      b.classList.remove('on');
      fn(false);
    };
    b.addEventListener('pointerup', end);
    b.addEventListener('pointercancel', end);
    parent.appendChild(b);
    return b;
  }

  setPattern(p) {
    this.pattern = p;
    if (this.ex && this.ex.isVehicle) return;
    const L = LABELS[p] || LABELS.ISO;
    this._labels(L.L, L.R);
  }

  _labels(L, R) {
    this.sticks.L.labs.forEach((l, i) => { l.textContent = L[i] || ''; });
    this.sticks.R.labs.forEach((l, i) => { l.textContent = R[i] || ''; });
  }

  _pedals(mode) {
    // mode: 'track' (each pedal drives its side), 'drive' (left reverses, right drives on), 'off'
    const [a, b] = this.pedalEls;
    const T = { track: ['L track', 'R track'], drive: ['Reverse', 'Drive'], off: ['', ''] }[mode];
    a.querySelector('.lab').textContent = T[0];
    b.querySelector('.lab').textContent = T[1];
    // a wheeled machine drives on its left pad: the pedals would only hide the middle of the view
    for (const el of this.pedalEls) { el.dataset.mode = mode; el.classList.toggle('dis', mode !== 'track'); }
  }

  // a crane's sticks change job once its outriggers are down: keep the labels with it
  sync(ex) {
    if (ex && ex.isVehicle && ex.kind === 'crane' && !!ex.craneMode !== this._crane) this.configure(ex);
  }

  // which buttons make sense for the fitted tools
  configure(ex) {
    this.ex = ex;
    if (ex.isVehicle) { this._vehicle(ex); return; }
    this.setPattern(this.pattern || 'ISO');
    this._pedals('track');
    const kind = ex.rig.tool.kind, thumb = !!ex.rig.thumb;
    const hasTilt = !!ex.rig.tilt || !!ex.spec.boom.swing;
    const rot = !!ex.rig.tilt || kind === 'grapple';
    const AUX = {
      bucket: ['Shake', null], breaker: ['Hammer', null], compactor: ['Vibrate', null], grapple: ['Close', 'Open'],
      auger: ['Drill', 'Reverse'], magnet: ['Magnet\non/off', 'Release'],
      mulcher: ['Rotor\non/off', 'Stop'], drum: ['Cut', null], hook: ['Hook\non/off', 'Let go'],
    };
    const variant = ex.rig.tool.variant;
    if (variant === 'saw') AUX.grapple = ['Close\nhold: saw', 'Open'];
    if (variant === 'crusher') AUX.grapple = ['Crush', 'Open'];
    if (variant === 'vacuum') AUX.magnet = ['Vacuum\non/off', 'Release'];
    if (variant === 'wheel') AUX.compactor = [null, null];
    const names = thumb && !['grapple', 'breaker', 'auger', 'compactor', 'magnet', 'mulcher', 'drum', 'hook'].includes(kind) ? ['Thumb\nclose', 'Thumb\nopen'] : AUX[kind] || [null, null];
    const tiltLabels = ex.rig.tilt ? ['Tilt ◀', 'Tilt ▶'] : ['Offset ◀', 'Offset ▶'];
    let ia = 0, it = 0;
    for (const b of this.layer.querySelectorAll('.tbtn')) {
      const k = b.dataset.kind;
      let dis = false;
      if (k === 'tilt') { dis = !hasTilt; b.textContent = tiltLabels[it++ % 2]; }
      else if (k === 'rot') dis = !rot;
      else if (k === 'aux') { const n = names[ia++]; dis = !n; b.textContent = n || '—'; }
      else if (k === 'blade') dis = !ex.spec.blade;
      b.classList.toggle('dis', dis);
    }
  }

  // wheeled and tracked machines: what each stick, pedal and button does on this one
  _vehicle(ex) {
    const k = ex.kind, crane = !!ex.craneMode, tool = ex.rig && ex.rig.tool ? ex.rig.tool.kind : '';
    this._crane = k === 'crane' ? crane : undefined;
    const drive = ex.belts ? ['forward', 'back', 'turn', 'turn'] : ['drive', 'reverse', 'steer', 'steer'];
    let L = drive, R = ['', '', '', ''];
    // buttons by their slot: blade ▲ / ▼, tilt ◀ / ▶, aux 1 / 2, rotate ⟲ / ⟳
    let B = { blade: null, tilt: null, aux: null, rot: null };
    if (k === 'loader' || k === 'tele') {
      R = tool === 'forks' ? ['forks ↓', 'forks ↑', 'tilt back', 'tilt fwd'] : ['boom ↓', 'boom ↑', 'curl', 'dump'];
      if (k === 'tele') B.blade = ['Boom\nout', 'Boom\nin'];
      if (tool === 'bucket') B.aux = ['Shake', null];
    } else if (k === 'forklift') {
      R = ['forks ↓', 'forks ↑', 'tilt back', 'tilt fwd'];
      B.tilt = ['Shift ◀', 'Shift ▶'];
    } else if (k === 'dozer') {
      R = ['blade ↓', 'blade ↑', 'tilt', 'tilt'];
      B.blade = ['Ripper\nup', 'Ripper\ndown'];
    } else if (k === 'grader') {
      R = ['blade ↓', 'blade ↑', 'shift', 'shift'];
      B.tilt = ['Lean ◀', 'Lean ▶'];
      B.rot = ['Circle ⟲', 'Circle ⟳'];
    } else if (k === 'dump') {
      R = ['body ↓', 'body ↑', '', ''];
      B.aux = ['Fill', 'Stop\nfill'];
    } else if (k === 'roller') {
      B.aux = ['Vibe\non/off', 'Vibe\noff'];
    } else if (k === 'crane') {
      B.blade = ['Outriggers\nin', 'Outriggers\nout'];
      B.aux = ['Hook\non/off', 'Let go'];
      if (crane) { L = ['tele out', 'tele in', 'slew', 'slew']; R = ['hook ↓', 'hook ↑', 'boom ↑', 'boom ↓']; }
    } else if (k === 'tower') {
      L = ['trolley out', 'trolley in', 'slew', 'slew'];
      R = ['hook ↓', 'hook ↑', '', ''];
      B.aux = ['Hook\non/off', 'Let go'];
    }
    this._labels(L, R);
    this._pedals(ex.static || crane ? 'off' : ex.belts ? 'track' : 'drive');
    const n = { blade: 0, tilt: 0, aux: 0, rot: 0 };
    for (const b of this.layer.querySelectorAll('.tbtn')) {
      const slot = b.dataset.kind, names = B[slot], name = names ? names[n[slot]++ % 2] : null;
      if (name) b.textContent = name;
      b.classList.toggle('dis', !name);
    }
  }

  setVisible(v) {
    this.active = v;
    this.layer.classList.toggle('hidden', !v);
    if (!v) this.reset();
  }

  setStyle(size, opacity) {
    this.layer.style.setProperty('--tscale', size);
    this.layer.style.opacity = opacity;
  }

  reset() {
    this.leverL.x = this.leverL.y = this.leverR.x = this.leverR.y = 0;
    this.pedalL = this.pedalR = 0;
    this.blade = this.side = this.rotate = 0;
    this.aux1 = this.aux2 = 0;
    this.horn = false;
  }
}
