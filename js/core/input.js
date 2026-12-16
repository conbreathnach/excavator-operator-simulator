// Unified input: Xbox-style gamepad (sticks = the two joysticks, triggers = travel pedals),
// keyboard (digital keys ramped to feel analog), mouse and the on-screen touch controls.
// Produces raw lever positions; ExcavatorControls maps them to machine functions (ISO/SAE).
import { clamp, deadzone } from './util.js';

const GP = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9, L3: 10, R3: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15, HOME: 16 };

export const DEFAULT_SETTINGS = {
  pattern: 'ISO',      // ISO (left: stick/swing, right: boom/bucket) or SAE (left: boom/swing, right: stick/bucket)
  deadzone: 0.12,
  expo: 0.35,          // 0 linear .. 1 very soft centre
  sensitivity: 1.0,
  keyRamp: 3.2,        // keyboard lever ramp speed (1/s)
  invertLook: false,
  rumble: true,
  swapPedals: false,
};

export class Input {
  constructor(target) {
    this.settings = { ...DEFAULT_SETTINGS };
    this.keys = new Set();
    this.events = [];
    this.gpIndex = -1;
    this.gpName = '';
    this.prevButtons = [];
    this.lastDevice = 'keyboard';
    this.touch = null; // set by TouchControls
    this.mouse = { dx: 0, dy: 0, wheel: 0, buttons: 0, x: 0, y: 0, locked: false };
    this.kb = { lx: 0, ly: 0, rx: 0, ry: 0, tl: 0, tr: 0 };
    this.state = {
      leverL: { x: 0, y: 0 }, leverR: { x: 0, y: 0 },
      pedalL: 0, pedalR: 0,
      blade: 0, outrig: 0, tilt: 0, rotate: 0, offset: 0, side: 0,
      aux1: 0, aux2: 0, horn: false, coupler: false, fine: false,
      look: { x: 0, y: 0 },
    };
    this.enabled = true;
    this.menuMode = false;   // arrows / left stick navigate menus
    this._suppress = false;  // ignore gamepad buttons until all are released (after closing a menu)
    this._navRep = { dir: '', t: 0 };
    this._bind(target);
  }

  _bind(target) {
    addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
      const k = e.code;
      if (!this.keys.has(k)) this._keyEvent(k, e);
      this.keys.add(k);
      this.lastDevice = 'keyboard';
      if (['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'].includes(k) && this.enabled) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    target.addEventListener('mousedown', (e) => { this.mouse.buttons |= 1 << e.button; this.lastDevice = 'mouse'; });
    addEventListener('pointerdown', (e) => { this.lastDevice = e.pointerType === 'touch' ? 'touch' : 'mouse'; }, true);
    addEventListener('mouseup', (e) => { this.mouse.buttons &= ~(1 << e.button); });
    addEventListener('mousemove', (e) => {
      if (this.mouse.buttons || this.mouse.locked) { this.mouse.dx += e.movementX; this.mouse.dy += e.movementY; }
      this.mouse.x = e.clientX; this.mouse.y = e.clientY;
    });
    target.addEventListener('wheel', (e) => { this.mouse.wheel += Math.sign(e.deltaY); e.preventDefault(); }, { passive: false });
    target.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('gamepadconnected', (e) => { this.gpIndex = e.gamepad.index; this.gpName = e.gamepad.id; this.events.push('gamepad'); });
    addEventListener('gamepaddisconnected', (e) => { if (e.gamepad.index === this.gpIndex) { this.gpIndex = -1; this.events.push('gamepad-lost'); } });
  }

  _keyEvent(k, e) {
    if (this.menuMode) {
      const nav = { ArrowUp: 'nav-up', ArrowDown: 'nav-down', ArrowLeft: 'nav-left', ArrowRight: 'nav-right', Enter: 'confirm', Space: 'confirm', Escape: 'back', Backspace: 'back', KeyQ: 'tab-prev', KeyE: 'tab-next', PageUp: 'tab-prev', PageDown: 'tab-next' };
      if (nav[k]) { this.events.push(nav[k]); e.preventDefault(); return; }
    }
    const map = {
      Tab: 'camera', KeyV: 'camera', Escape: 'pause', KeyP: 'pause', KeyH: 'horn', F1: 'help', Slash: 'help',
      KeyX: 'coupler-down', Digit1: 'lights', Digit2: 'beacon', Digit3: 'speed', Digit4: 'idle', Digit5: 'grade', Digit6: 'hud', Digit8: 'guidance', Digit9: 'guide-screen',
      KeyM: 'map', F2: 'screenshot', Digit7: 'truck', KeyY: 'magnet', KeyG: 'grade-zero', Backquote: 'stats', Enter: 'confirm',
    };
    if (map[k]) this.events.push(map[k]);
    if (k === 'F1') e.preventDefault();
  }

  // Edge-triggered events since last call
  takeEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }

  _gamepad() {
    if (!navigator.getGamepads) return null;
    const pads = navigator.getGamepads();
    let gp = this.gpIndex >= 0 ? pads[this.gpIndex] : null;
    if (!gp) {
      for (const p of pads) if (p && p.connected && p.axes.length >= 4) { gp = p; this.gpIndex = p.index; this.gpName = p.id; break; }
    }
    return gp && gp.connected ? gp : null;
  }

  rumble(strong, weak, ms = 80) {
    if (!this.settings.rumble) return;
    const gp = this._gamepad();
    const act = gp && gp.vibrationActuator;
    if (act && act.playEffect) {
      try { act.playEffect('dual-rumble', { duration: ms, strongMagnitude: clamp(strong, 0, 1), weakMagnitude: clamp(weak, 0, 1) }); } catch (e) { /* ignore */ }
    } else if (this.lastDevice === 'touch' && strong > 0.25 && navigator.vibrate) {
      // a phone can only buzz: a short tap for a knock, longer for a heavy one, never a constant drone
      const now = performance.now();
      if (now - (this._buzzT || 0) < 140) return;
      this._buzzT = now;
      try { navigator.vibrate(Math.round(12 + clamp(strong, 0, 1) * Math.min(ms, 60) * 0.6)); } catch (e) { /* ignore */ }
    }
  }

  get hasGamepad() { return this._gamepad() !== null; }

  update(dt) {
    const S = this.state, set = this.settings, k = this.keys;
    const kbAxis = (pos, neg) => (k.has(pos) ? 1 : 0) - (k.has(neg) ? 1 : 0);
    const ramp = (cur, target) => {
      const rate = set.keyRamp * dt * (target === 0 ? 2.5 : 1);
      if (Math.abs(target - cur) <= rate) return target;
      // reversing passes through zero quickly
      if (Math.sign(target) !== Math.sign(cur) && cur !== 0) return cur + Math.sign(target - cur) * rate * 2.5;
      return cur + Math.sign(target - cur) * rate;
    };
    const fine = k.has('ShiftLeft') || k.has('ShiftRight');
    const kf = fine ? 0.45 : 1;
    const kb = this.kb;
    kb.lx = ramp(kb.lx, kbAxis('KeyD', 'KeyA') * kf);
    kb.ly = ramp(kb.ly, kbAxis('KeyW', 'KeyS') * kf);
    kb.rx = ramp(kb.rx, (kbAxis('KeyL', 'KeyJ') || kbAxis('ArrowRight', 'ArrowLeft')) * kf);
    kb.ry = ramp(kb.ry, (kbAxis('KeyI', 'KeyK') || kbAxis('ArrowUp', 'ArrowDown')) * kf);
    const both = kbAxis('KeyT', 'KeyB');
    kb.tl = ramp(kb.tl, clamp(kbAxis('KeyQ', 'KeyZ') + both, -1, 1) * (fine ? 0.5 : 1));
    kb.tr = ramp(kb.tr, clamp(kbAxis('KeyE', 'KeyC') + both, -1, 1) * (fine ? 0.5 : 1));

    let lx = kb.lx, ly = kb.ly, rx = kb.rx, ry = kb.ry, pl = kb.tl, pr = kb.tr;
    let blade = kbAxis('KeyR', 'KeyF');
    let outrig = kbAxis('PageUp', 'PageDown'); // a wheeled machine's outriggers: up / down
    let tilt = kbAxis('Period', 'Comma');
    let rotate = kbAxis('KeyO', 'KeyU');
    let offset = kbAxis('BracketRight', 'BracketLeft');
    let side = 0; // D-pad / touch: tiltrotator tilt, or boom offset on machines without one
    let aux1 = k.has('Space') ? 1 : 0, aux2 = k.has('KeyN') ? 1 : 0;
    let horn = k.has('KeyH');
    let coupler = k.has('KeyX');
    let lookX = 0, lookY = 0;

    // ---- gamepad
    const gp = this._gamepad();
    if (gp) {
      const ax = gp.axes, b = gp.buttons;
      const anyDown = b.some((x) => x && (x.pressed || x.value > 0.5));
      if (this._suppress && !anyDown) this._suppress = false;
      const btn = (i) => (!this._suppress && b[i] ? b[i].value > 0.5 || b[i].pressed : false);
      const val = (i) => (b[i] ? b[i].value : 0);
      const dz = set.deadzone;
      const shape = (v) => {
        v = deadzone(v, dz);
        const e = set.expo;
        return clamp((v * (1 - e) + v * v * v * e) * set.sensitivity, -1, 1);
      };
      // radial deadzone per stick
      const stick = (x, y) => {
        const m = Math.hypot(x, y);
        if (m < dz) return [0, 0];
        return [shape(x), shape(y)];
      };
      const [gLx, gLy] = stick(ax[0] || 0, ax[1] || 0);
      const [gRx, gRy] = stick(ax[2] || 0, ax[3] || 0);
      let lt = val(GP.LT), rt = val(GP.RT);
      if (set.swapPedals) [lt, rt] = [rt, lt];
      const lb = btn(GP.LB), rb = btn(GP.RB);
      const gTl = lb ? -(lt > 0.05 ? lt : 1) : lt;
      const gTr = rb ? -(rt > 0.05 ? rt : 1) : rt;
      const active = Math.abs(gLx) + Math.abs(gLy) + Math.abs(gRx) + Math.abs(gRy) + Math.abs(gTl) + Math.abs(gTr) > 0.05 || b.some((x) => x && x.pressed);
      if (active) this.lastDevice = 'gamepad';
      lx += gLx; ly += -gLy; rx += gRx; ry += -gRy;
      pl += gTl; pr += gTr;
      const dpadUp = btn(GP.UP), dpadDown = btn(GP.DOWN), dpadL = btn(GP.LEFT), dpadR = btn(GP.RIGHT);
      blade += (dpadUp ? 1 : 0) - (dpadDown ? 1 : 0);
      side += (dpadR ? 1 : 0) - (dpadL ? 1 : 0);
      rotate += (btn(GP.Y) ? 1 : 0) - (btn(GP.X) ? 1 : 0);
      aux1 = Math.max(aux1, btn(GP.A) ? 1 : 0);
      aux2 = Math.max(aux2, btn(GP.B) ? 1 : 0);
      horn = horn || btn(GP.L3);
      coupler = coupler || btn(GP.R3);
      // edge events
      const pressed = (i) => btn(i) && !this.prevButtons[i];
      // View: tap for the next camera, hold for the work lights
      if (btn(GP.VIEW)) {
        this._viewHold = (this._viewHold || 0) + dt;
        if (this._viewHold >= 0.5 && !this._viewFired) { this._viewFired = true; this.events.push('lights'); }
      } else {
        if (this._viewHold > 0 && !this._viewFired) this.events.push('camera');
        this._viewHold = 0;
        this._viewFired = false;
      }
      if (pressed(GP.MENU)) this.events.push('pause');
      if (pressed(GP.HOME)) this.events.push('pause');
      if (pressed(GP.R3)) this.events.push('coupler-down');
      if (pressed(GP.A)) this.events.push('confirm');
      if (pressed(GP.B)) this.events.push('back');
      if (pressed(GP.UP)) this.events.push('nav-up');
      if (pressed(GP.DOWN)) this.events.push('nav-down');
      if (pressed(GP.LEFT)) this.events.push('nav-left');
      if (pressed(GP.RIGHT)) this.events.push('nav-right');
      // left stick also navigates menus, with auto-repeat
      if (this.menuMode) {
        const sx = ax[0] || 0, sy = ax[1] || 0;
        const dir = Math.hypot(sx, sy) < 0.6 ? '' : Math.abs(sx) > Math.abs(sy) ? (sx > 0 ? 'nav-right' : 'nav-left') : (sy > 0 ? 'nav-down' : 'nav-up');
        const nr = this._navRep;
        if (dir !== nr.dir) { nr.dir = dir; nr.t = 0.38; if (dir) this.events.push(dir); }
        else if (dir) { nr.t -= dt; if (nr.t <= 0) { nr.t = 0.13; this.events.push(dir); } }
      }
      if (pressed(GP.LB)) this.events.push('tab-prev');
      if (pressed(GP.RB)) this.events.push('tab-next');
      this.prevButtons = b.map((x) => (x ? x.value > 0.5 || x.pressed : false));
    }

    // ---- touch
    const T = this.touch;
    if (T && T.active) {
      // a thumb is never quite square on the pad: each axis has a small dead band, so pushing the
      // boom up doesn't creep the swing, and the same soft centre as the gamepad for fine work
      const ts = (v) => {
        v = deadzone(v, 0.1);
        const e = set.expo;
        return clamp((v * (1 - e) + v * v * v * e) * set.sensitivity, -1, 1);
      };
      lx += ts(T.leverL.x); ly += ts(T.leverL.y); rx += ts(T.leverR.x); ry += ts(T.leverR.y);
      pl += T.pedalL; pr += T.pedalR;
      blade += T.blade; side += T.side; rotate += T.rotate;
      aux1 = Math.max(aux1, T.aux1); aux2 = Math.max(aux2, T.aux2);
      horn = horn || T.horn;
      coupler = coupler || T.coupler;
      lookX += T.look.x; lookY += T.look.y * (set.invertLook ? -1 : 1);
      T.look.x = 0; T.look.y = 0;
      if (T.used) { this.lastDevice = 'touch'; T.used = false; }
    }

    // ---- mouse look (right button drag or pointer lock)
    if (this.mouse.buttons & 4 || this.mouse.buttons & 2 || this.mouse.locked) {
      lookX += this.mouse.dx * 0.003;
      lookY += this.mouse.dy * 0.003 * (set.invertLook ? -1 : 1);
    }
    this.mouse.dx = 0; this.mouse.dy = 0;

    if (!this.enabled) { lx = ly = rx = ry = pl = pr = blade = outrig = tilt = rotate = offset = side = aux1 = aux2 = 0; horn = coupler = false; }
    S.leverL.x = clamp(lx, -1, 1); S.leverL.y = clamp(ly, -1, 1);
    S.leverR.x = clamp(rx, -1, 1); S.leverR.y = clamp(ry, -1, 1);
    S.pedalL = clamp(pl, -1, 1); S.pedalR = clamp(pr, -1, 1);
    S.blade = clamp(blade, -1, 1); S.outrig = clamp(outrig, -1, 1); S.tilt = clamp(tilt, -1, 1); S.rotate = clamp(rotate, -1, 1); S.offset = clamp(offset, -1, 1); S.side = clamp(side, -1, 1);
    S.aux1 = aux1; S.aux2 = aux2; S.horn = horn; S.coupler = coupler; S.fine = fine;
    S.look.x = lookX; S.look.y = lookY;
    return S;
  }

  consumeWheel() { const w = this.mouse.wheel; this.mouse.wheel = 0; return w; }

  applySettings(c) { Object.assign(this.settings, c); }

  // after a menu closes: held buttons (A used to pick "Resume") must not fire the hydraulics
  suppressUntilReleased() { this._suppress = true; this.keys.clear(); }

  // Map lever positions to machine functions. +swing = right, +boom = raise, +stick = out, +bucket = curl in.
  functions(out = {}) {
    const S = this.state;
    if (this.settings.pattern === 'SAE') {
      out.boom = -S.leverL.y; out.swing = S.leverL.x; out.stick = S.leverR.y; out.bucket = -S.leverR.x;
    } else {
      out.stick = S.leverL.y; out.swing = S.leverL.x; out.boom = -S.leverR.y; out.bucket = -S.leverR.x;
    }
    out.trackL = S.pedalL; out.trackR = S.pedalR;
    out.blade = S.blade; out.outrig = S.outrig; out.tilt = S.tilt; out.rotate = S.rotate; out.offset = S.offset; out.side = S.side;
    out.aux1 = S.aux1; out.aux2 = S.aux2;
    return out;
  }
}

// Human readable control descriptions for the help overlay
export function controlHelp(pattern) {
  const iso = pattern !== 'SAE';
  return {
    gamepad: [
      ['Left stick', iso ? 'Up/down: stick out/in · Left/right: swing' : 'Up/down: boom down/up · Left/right: swing'],
      ['Right stick', iso ? 'Up/down: boom down/up · Left/right: bucket curl/dump' : 'Up/down: stick out/in · Left/right: bucket curl/dump'],
      ['LT / RT', 'Left / right track forward (pedals)'],
      ['LB / RB', 'Reverse left / right track (hold with trigger for analog)'],
      ['D-pad ↑ ↓', 'Dozer blade up / down'],
      ['D-pad ← →', 'Tiltrotator tilt (boom offset on small machines without one)'],
      ['X / Y', 'Rotate tiltrotator / grapple'],
      ['A / B', 'Aux: close-fire / open (thumb, grapple, breaker, auger, magnet)'],
      ['R3 (hold)', 'Quick coupler: release / pick up tool'],
      ['L3', 'Horn'],
      ['View', 'Change camera (hold: work lights)'], ['Menu', 'Pause menu'],
    ],
    keyboard: [
      ['W A S D', iso ? 'Left joystick (stick / swing)' : 'Left joystick (boom / swing)'],
      ['I J K L / arrows', iso ? 'Right joystick (boom / bucket)' : 'Right joystick (stick / bucket)'],
      ['Q / Z', 'Left track forward / back'], ['E / C', 'Right track forward / back'],
      ['T / B', 'Both tracks forward / back'], ['R / F', 'Blade up / down'], ['Page Up / Page Down', 'Outriggers up / down (wheels)'],
      ['U / O', 'Rotate tiltrotator'], [', / .', 'Tilt left / right'], ['[ / ]', 'Boom offset (mini)'],
      ['Space / N', 'Aux close-fire / open'], ['X (hold)', 'Quick coupler'],
      ['Shift', 'Fine control'], ['Tab / V', 'Camera'], ['Right mouse', 'Look around'],
      ['H', 'Horn'], ['1 2 3 4', 'Lights · beacon · travel speed · auto-idle'], ['5 / G', 'Grade display / zero grade'], ['8', 'Guidance system (angles and levels)'], ['9', 'Cab guidance display'], ['M', 'Site map'], ['Esc', 'Pause'],
    ],
  };
}
