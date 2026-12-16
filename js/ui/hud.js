// Heads-up display: machine gauges, payload, lever positions, inclinometer, grade readout,
// toasts. DOM based, refreshed at ~15 Hz.
import { describeLoadout } from '../machine/specs.js';
import { Guidance } from './guidance.js';

const el = (tag, cls, html) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
};

export class Hud {
  constructor(root) {
    this.root = el('div', 'hud passthru');
    root.appendChild(this.root);
    this.visible = true;
    this.showLevers = true;
    this.showStats = false;
    this.grade = { on: false, zero: 0 };
    // top-left: site & machine
    this.info = el('div', 'hud-info');
    this.root.appendChild(this.info);
    // toasts
    this.toastBox = el('div', 'hud-toasts');
    this.root.appendChild(this.toastBox);
    // bottom-left gauges
    this.gauges = el('div', 'hud-gauges');
    this.gauges.innerHTML = `
      <div class="g-row"><span class="g-lab">RPM</span><div class="g-bar"><i class="g-rpm"></i></div><span class="g-val g-rpmv"></span></div>
      <div class="g-row"><span class="g-lab">FUEL</span><div class="g-bar"><i class="g-fuel"></i></div><span class="g-val g-fuelv"></span></div>
      <div class="g-row"><span class="g-lab">LOAD</span><div class="g-bar"><i class="g-load"></i></div><span class="g-val g-loadv"></span></div>
      <div class="g-icons"><span class="ic ic-speed" title="Travel speed">🐢</span><span class="ic ic-idle" title="Auto idle">A</span><span class="ic ic-light" title="Work lights">💡</span><span class="ic ic-cam"></span></div>`;
    this.root.appendChild(this.gauges);
    this.onAction = null;
    for (const [cls, ev] of [['ic-speed', 'speed'], ['ic-idle', 'idle'], ['ic-light', 'lights'], ['ic-cam', 'camera']]) {
      this.gauges.querySelector('.' + cls).addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); if (this.onAction) this.onAction(ev); });
    }
    // payload
    this.payload = el('div', 'hud-payload');
    this.payload.innerHTML = `<div class="p-title">BUCKET</div><div class="p-fill"><i></i></div><div class="p-text"></div>`;
    this.root.appendChild(this.payload);
    // the cranes' hook camera: a monitor whose picture the game draws into .hc-pic; tap to enlarge
    this.hookCam = el('div', 'hud-hookcam');
    this.hookCam.innerHTML = '<div class="hc-pic"><i class="hc-x"></i></div><div class="hc-cap"><b>HOOK CAM</b><span class="hc-txt"></span></div>';
    this.hookCam.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.hookCam.classList.toggle('big'); this.hookCam._dirty = true; });
    this.hookCamTxt = this.hookCam.querySelector('.hc-txt');
    this.root.appendChild(this.hookCam);
    // grade readout
    this.gradeBox = el('div', 'hud-grade');
    this.root.appendChild(this.gradeBox);
    // machine guidance panel (its own setting, key 8)
    this.showGuide = false;
    this.showScreen = true;
    this.guide = new Guidance(this.root);
    // inclinometer
    this.incl = el('div', 'hud-incl');
    this.incl.innerHTML = '<div class="incl-dial"><i class="incl-bub"></i></div><div class="incl-txt"></div>';
    this.root.appendChild(this.incl);
    // levers
    this.levers = el('div', 'hud-levers');
    this.levers.innerHTML = `
      <div class="lv"><div class="lv-pad"><i class="lv-dot l"></i></div><div class="lv-lab lv-labL"></div></div>
      <div class="pd"><div class="pd-bar"><i class="pd-l"></i></div><div class="pd-bar"><i class="pd-r"></i></div><div class="lv-lab">tracks</div></div>
      <div class="lv"><div class="lv-pad"><i class="lv-dot r"></i></div><div class="lv-lab lv-labR"></div></div>`;
    this.root.appendChild(this.levers);
    this.stats = el('div', 'hud-stats');
    this.root.appendChild(this.stats);
    this.warn = el('div', 'hud-warn');
    this.root.appendChild(this.warn);
    // overturned: call the recovery crane
    this.recover = el('div', 'hud-recover');
    this.recover.innerHTML = '<b>Machine overturned</b><button class="btn primary">🏗 Call the recovery crane</button><small></small>';
    this.recover.style.display = 'none';
    this.recover.querySelector('button').addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); if (this.onAction) this.onAction('recover'); });
    this.root.appendChild(this.recover);
    // out of fuel: call the fuel bowser (same banner style)
    this.dry = el('div', 'hud-recover');
    this.dry.innerHTML = '<b>Out of fuel</b><button class="btn primary">⛽ Call the fuel bowser</button><small></small>';
    this.dry.style.display = 'none';
    this.dry.querySelector('button').addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); if (this.onAction) this.onAction('bowser'); });
    this.root.appendChild(this.dry);
    this._recKey = '';
    // control hints for the device in use
    this.help = el('div', 'hud-help');
    this.root.appendChild(this.help);
    this.showHelp = true;
    this._helpKey = '';
    // clock
    this.clock = el('div', 'hud-clock');
    this.root.appendChild(this.clock);
    // tipper lorry status
    this.truck = el('div', 'hud-truck');
    this.root.appendChild(this.truck);
    // the foreman's job: what it is, how far along, what it pays, and the site account
    this.job = el('div', 'hud-job');
    this.job.innerHTML = '<div class="jt"><span></span><span></span></div><div class="jb"><i></i></div><div class="js"><span></span><span></span></div>';
    this.job.style.display = 'none';
    this.root.appendChild(this.job);
    this._jobK = '';
    this.hint = el('div', 'hud-hint');
    this.hint.style.display = 'none';
    this.root.appendChild(this.hint);
    this.q = (sel) => this.root.querySelector(sel);
    this._t = 0;
    this._lastInfo = '';
  }

  toast(text, ms = 2600, cls = '') {
    // the same message again while it is still up: keep that one up longer instead of stacking a copy
    for (const c of this.toastBox.children) {
      if (c._text === text && !c._leaving) { clearTimeout(c._timer); c._timer = setTimeout(() => this._dropToast(c), ms); return; }
    }
    const t = el('div', 'toast ' + cls, text);
    t._text = text;
    this.toastBox.appendChild(t);
    requestAnimationFrame(() => t.classList.add('show'));
    t._timer = setTimeout(() => this._dropToast(t), ms);
    while (this.toastBox.children.length > 4) this.toastBox.firstChild.remove();
  }

  _dropToast(t) {
    t._leaving = true;
    t.classList.remove('show');
    setTimeout(() => t.remove(), 400);
  }

  setVisible(v) {
    this.visible = v;
    this.root.style.display = v ? '' : 'none';
  }

  update(dt, game) {
    this._t += dt;
    if (this._t < 1 / 15) return;
    const tdt = this._t;
    this._t = 0;
    if (!this.visible) return;
    const ex = game.ex, w = ex.work, input = game.input;
    const info = ex.isVehicle
      ? `<b>${game.mapDef.name}</b> · ${ex.spec.model} ${ex.spec.name}${ex.spec.tools.length > 1 ? ' · ' + describeLoadout(ex.loadout) : ''}`
      : `<b>${game.mapDef.name}</b> · ${ex.spec.model} ${ex.spec.name.replace(/^.*? /, '')} · ${describeLoadout(ex.loadout)}`;
    // (on a phone the title steps aside once it's been read; it comes back when the machine or tool changes)
    if (info !== this._lastInfo) { this.info.innerHTML = info; this._lastInfo = info; this._infoT = 0; this.info.classList.remove('quiet'); }
    else if ((this._infoT = (this._infoT || 0) + tdt) > 8) this.info.classList.add('quiet');
    const rpm = ex.engine.rpm;
    this.q('.g-rpm').style.width = `${Math.min(100, (rpm / 2400) * 100)}%`;
    this.q('.g-rpmv').textContent = Math.round(rpm / 10) * 10;
    this.q('.g-fuel').style.width = `${ex.engine.fuel * 100}%`;
    this.q('.g-fuelv').textContent = `${Math.round(ex.engine.fuel * 100)}%`;
    const ld = Math.max(ex.press.boom, ex.press.stick, ex.press.bucket, ex.engine.load * 0.8);
    const lb = this.q('.g-load');
    lb.style.width = `${Math.min(100, ld * 100)}%`;
    lb.classList.toggle('hot', ld > 0.85);
    this.q('.g-loadv').textContent = `${Math.round(ld * 100)}%`;
    this.q('.ic-speed').textContent = ex.speedHigh ? '🐇' : '🐢';
    this.q('.ic-idle').classList.toggle('on', ex.engine.autoIdle);
    this.q('.ic-light').classList.toggle('on', ex.lights);
    this.q('.ic-cam').textContent = { cab: '🎥 cab', chase: '🎥 chase', orbit: '🎥 orbit' }[game.camRig.mode];
    // the hook camera's caption: hook height and radius
    if (this.hookCam.classList.contains('on') && ex.hookCamInfo) {
      const hi = ex.hookCamInfo();
      const t = hi ? `↕ ${hi.up.toFixed(1)} m · ↔ ${hi.r.toFixed(1)} m${hi.load ? ' · ' + (hi.load.mass / 1000).toFixed(2) + ' t' : ''}` : '';
      if (t !== this._hcT) { this._hcT = t; this.hookCamTxt.textContent = t; }
    }
    // payload
    const tool = ex.rig.tool;
    if (tool.kind === 'bucket') {
      this.payload.style.display = '';
      // loose volume in the bucket against its rated heaped capacity, and what that weighs at the
      // density of what is in it; the bar turns to heap once it stands above the struck level
      const vol = w.loadVolume(), mass = w.loadMass(), cap = w.capHeap || w.capacity || 1;
      const fi = this.q('.p-fill i');
      fi.style.width = `${Math.min(100, (vol / cap) * 100)}%`;
      fi.classList.toggle('heap', vol > w.capacity);
      this.q('.p-text').textContent = `${vol.toFixed(2)} / ${cap.toFixed(2)} m³ · ${Math.round((vol / cap) * 100)} % · ${(mass / 1000).toFixed(2)} t`;
    } else if (tool.kind === 'auger') {
      this.payload.style.display = '';
      this.q('.p-title').textContent = 'AUGER';
      this.q('.p-fill i').style.width = `${Math.min(100, Math.abs(w.augerSpin) / 7.5 * 100)}%`;
      this.q('.p-text').textContent = `${w.augerSpin >= 0 ? 'drill' : 'reverse'} · depth ${Math.max(0, game.terrain.heightAt(...this._xz(ex)) - ex.rig.toolTipWorld(this._v || (this._v = ex.p.clone())).y).toFixed(2)} m`;
    } else if (tool.kind === 'mulcher' || tool.kind === 'drum') {
      // the rotor: how fast it is turning
      this.payload.style.display = '';
      const top = tool.kind === 'mulcher' ? 42 : 9, f = Math.min(1, w.rotorSpin / top);
      this.q('.p-title').textContent = tool.kind === 'mulcher' ? `MULCHER · ${w.rotorOn ? 'ON' : 'OFF'}` : 'DRUM CUTTER';
      const fi = this.q('.p-fill i');
      fi.style.width = `${Math.round(f * 100)}%`;
      fi.classList.remove('heap');
      this.q('.p-text').textContent = `rotor ${Math.round(f * (tool.kind === 'mulcher' ? 2200 : 110))} rpm${w._chewing || w._milling ? ' · cutting' : ''}`;
    } else if (tool.kind === 'forks' || tool.kind === 'grapple' || tool.kind === 'magnet' || (tool.kind === 'hook' && !ex._craneCap)) {
      // lifting: what hangs on the tool, and a load-moment bar like the machine's own indicator
      // (how much of the tipping load the attachment and its load use; it warns at 80 %)
      this.payload.style.display = '';
      const L = (game.physics && game.physics.toolLoad) || { mass: 0, n: 0, label: '' };
      this.q('.p-title').textContent = tool.kind === 'magnet' ? `${tool.variant === 'vacuum' ? 'VACUUM' : 'MAGNET'} · ${w.magnetOn ? 'ON' : 'OFF'}` : tool.saw ? 'GRAPPLE SAW' : tool.variant === 'crusher' ? 'CRUSHER' : tool.kind === 'forks' ? 'FORKS' : tool.kind === 'hook' ? 'HOOK' : 'GRAPPLE';
      const lm = Math.max(0, ex.loadMoment || 0);
      const fi = this.q('.p-fill i');
      fi.style.width = `${Math.min(100, lm * 100)}%`;
      fi.classList.add('lift');
      fi.classList.toggle('over', lm > 0.8);
      this.q('.p-text').textContent = `${L.n ? `${L.label} · ${(L.mass / 1000).toFixed(2)} t` : 'No load'} · ${Math.round(Math.min(lm, 9.99) * 100)} %`;
    } else if (tool.kind === 'body' && ex.impl && ex.impl.heap) {
      // the dump body: what is in it against its heaped capacity
      this.payload.style.display = '';
      const hp = ex.impl.heap, cap = ex.spec.impl.cap || 1;
      this.q('.p-title').textContent = ex.q.tip > 0.05 ? 'BODY · TIPPING' : 'BODY';
      const fi = this.q('.p-fill i');
      fi.style.width = `${Math.min(100, (hp.volume / cap) * 100)}%`;
      fi.classList.toggle('heap', hp.volume > cap);
      this.q('.p-text').textContent = `${hp.volume.toFixed(1)} m³ · ${(hp.mass / 1000).toFixed(1)} t`;
    } else if (tool.kind === 'hook' && ex._craneCap) {
      // crane load moment indicator: hook load against the rated load at this radius
      this.payload.style.display = '';
      const lm = Math.max(0, ex._liftLoad || 0), cap = ex._craneCap();
      const held = ex.hookHold ? ex.hookHold.prop.mass : 0;
      this.q('.p-title').textContent = ex.kind === 'crane' && ex.q.jack < 0.6 ? 'LMI · ON WHEELS' : 'LMI';
      const fi = this.q('.p-fill i');
      fi.style.width = `${Math.min(100, lm * 100)}%`;
      fi.classList.add('lift');
      fi.classList.toggle('over', lm > 0.9);
      this.q('.p-text').textContent = `${held ? (held / 1000).toFixed(2) + ' t' : 'No load'} · rated ${(cap / 1000).toFixed(1)} t · ${Math.round(Math.min(lm, 9.99) * 100)} %`;
    } else this.payload.style.display = 'none';
    if (tool.kind !== 'forks' && tool.kind !== 'grapple' && tool.kind !== 'magnet' && tool.kind !== 'hook') this.q('.p-fill i').classList.remove('lift', 'over');
    if (tool.kind === 'bucket') this.q('.p-title').textContent = 'BUCKET';
    // grade: tool tip height relative to the zero reference
    if (this.grade.on) {
      const tip = ex.rig.toolTipWorld(this._v || (this._v = ex.p.clone()));
      const rel = tip.y - this.grade.zero;
      this.gradeBox.style.display = '';
      this.gradeBox.innerHTML = `<span>GRADE</span><b>${rel >= 0 ? '+' : ''}${rel.toFixed(2)} m</b><small>reach ${w.reach.toFixed(1)} m</small>`;
    } else this.gradeBox.style.display = 'none';
    // guidance panel: angles, cross slope, tiltrotator, heights
    if (this.showGuide && !ex.isVehicle) { this.guide.setVisible(true); this.guide.update(game, this.grade.zero); }
    else this.guide.setVisible(false);
    // inclinometer: a bubble in a dish on the dashboard, so it reads in the cab's own frame
    // (whichever way the house is slewed) and runs to the high side: nose up, it goes forward.
    // Green inside about 8 degrees, amber to about 21, red beyond
    const deg = (ex.tilt * 180) / Math.PI;
    if (deg > 6) {
      this.incl.style.display = '';
      const hq = ex.houseQuat(this._hq || (this._hq = ex.R.clone())).invert();
      const up = (this._up || (this._up = ex.root.up.clone())).set(0, 1, 0).applyQuaternion(hq);
      let bx = up.x * 70, by = up.z * 70;
      const bl = Math.hypot(bx, by);
      if (bl > 26) { bx *= 26 / bl; by *= 26 / bl; }
      const bub = this.q('.incl-bub');
      bub.style.transform = `translate(${bx.toFixed(1)}px, ${by.toFixed(1)}px)`;
      this.q('.incl-txt').textContent = `${deg.toFixed(0)}°`;
      this.incl.classList.toggle('danger', deg > 20);
    } else this.incl.style.display = 'none';
    // warnings
    // on its side or roof, or drowned in deep water: either way the recovery crane
    const drowned = !!ex.engine.drowned;
    const over = drowned || (game.overturnT || 0) > 2;
    const rdev = input.lastDevice || 'keyboard';
    const rk = over ? (drowned ? 'w ' : 'o ') + rdev : '';
    if (rk !== this._recKey) {
      this._recKey = rk;
      this.recover.style.display = over ? '' : 'none';
      this.recover.querySelector('b').textContent = drowned ? 'Engine flooded' : 'Machine overturned';
      this.recover.querySelector('small').textContent = rdev === 'gamepad' ? 'or press ☰ and pick Recover machine' : rdev === 'touch' ? '' : 'or press Esc and pick Recover machine';
    }
    const dry = !over && !ex.engine.running && ex.engine.fuel <= 0.005;
    const dk = dry ? input.lastDevice || 'keyboard' : '';
    if (dk !== this._dryKey) {
      this._dryKey = dk;
      this.dry.style.display = dry ? '' : 'none';
      this.dry.querySelector('small').textContent = dk === 'gamepad' ? 'or press ☰ and pick Call the fuel bowser' : dk === 'touch' ? '' : 'or press Esc and pick Call the fuel bowser';
    }
    let warn = '';
    if (over || dry) warn = '';
    else if (deg > 24) warn = '⚠ TIP-OVER RISK';
    else if (ex.overload) warn = '⚠ OVERLOAD';
    else if (ex.engine.fuel < 0.08 && !game.refuelling) warn = '⛽ LOW FUEL';
    else if (Math.max(ex.press.boom, ex.press.stick, ex.press.bucket) > 1) warn = 'RELIEF';
    if (this.warn.textContent !== warn) this.warn.textContent = warn;
    this.warn.style.display = warn ? '' : 'none';
    // levers
    this.levers.style.display = this.showLevers ? '' : 'none';
    if (this.showLevers) {
      const S = input.state;
      const set = (sel, x, y) => { this.q(sel).style.transform = `translate(${(x * 22).toFixed(1)}px, ${(-y * 22).toFixed(1)}px)`; };
      set('.lv-dot.l', S.leverL.x, S.leverL.y);
      set('.lv-dot.r', S.leverR.x, S.leverR.y);
      const pd = (sel, v) => { const e = this.q(sel); e.style.height = `${Math.abs(v) * 50}%`; e.style.bottom = v >= 0 ? '50%' : `${50 - Math.abs(v) * 50}%`; e.classList.toggle('rev', v < 0); };
      pd('.pd-l', S.pedalL); pd('.pd-r', S.pedalR);
      const iso = input.settings.pattern !== 'SAE';
      const vl = ex.isVehicle ? leverLabels(ex) : null;
      this.q('.lv-labL').textContent = vl ? vl[0] : iso ? 'stick · swing' : 'boom · swing';
      this.q('.lv-labR').textContent = vl ? vl[1] : iso ? 'boom · bucket' : 'stick · bucket';
    }
    // clock and weather
    const hrs = game.sky.hours, hh = Math.floor(hrs), mm = Math.floor((hrs - hh) * 60);
    const wx = game.rainAmount > 0 ? (game.mapDef.snow ? '🌨' : game.rainAmount > 0.6 ? '🌧' : '🌦') : game.sky.night > 0.5 ? '🌙' : game.overcast > 0.6 ? '☁' : game.overcast > 0.25 ? '⛅' : '☀';
    const ct = `${wx} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    if (this.clock.textContent !== ct) this.clock.textContent = ct;
    const jt = game.jobs ? game.jobs.text : null, jk = jt ? `${jt.title}|${jt.got}|${jt.pay}|${jt.bank}|${jt.grade}` : '';
    if (jk !== this._jobK) {
      this._jobK = jk;
      this.job.style.display = jt ? '' : 'none';
      document.body.classList.toggle('has-job', !!jt);
      if (jt) {
        const s = this.job.querySelectorAll('span');
        s[0].textContent = '📋 ' + jt.title; s[1].textContent = jt.pay;
        s[2].textContent = jt.got; s[3].textContent = jt.grade || 'account ' + jt.bank;
        s[3].className = jt.gradeK ? 'gr-' + jt.gradeK : '';
        this.job.querySelector('.jb i').style.width = `${Math.round(jt.f * 100)}%`;
      }
    }
    const tt = game.trucks ? game.trucks.status() : '';
    if (this.truck.textContent !== tt) { this.truck.textContent = tt; this.truck.style.display = tt ? '' : 'none'; }
    const ht = (game.yard && game.yard.hint) || (game.refuelling ? `⛽ Refuelling… ${Math.floor(ex.engine.fuel * 100)} %` : '') || (tool.saw && w.sawHint) || (!ex.isVehicle && w.toolHint) || (ex.isVehicle && ex.msg) || (game.demo && game.demo.hint) || '';
    if (this.hint.textContent !== ht) { this.hint.textContent = ht; this.hint.style.display = ht ? '' : 'none'; }
    // control hints
    const dev = input.lastDevice === 'gamepad' ? 'gamepad' : input.lastDevice === 'touch' ? 'touch' : 'keyboard';
    const hk = `${this.showHelp}|${dev}|${input.settings.pattern}|${ex.spec.id}|${tool.kind}|${tool.variant}|${!!ex.rig.thumb}|${!!ex.rig.tilt}|${!!(ex.rig.tilt && ex.rig.tilt.jaws)}|${!!ex.spec.wheels}|${!!ex.spec.blade}|${!!ex.spec.boom.swing}|${!!ex.craneMode}`;
    if (hk !== this._helpKey) {
      this._helpKey = hk;
      const rows = this.showHelp && dev !== 'touch' ? (ex.isVehicle ? vehicleHelpRows(dev, ex) : helpRows(dev, input.settings.pattern, ex)) : [];
      this.help.innerHTML = rows.map(([k, v]) => `<div><b>${k}</b><span>${v}</span></div>`).join('');
      this.help.style.display = rows.length ? '' : 'none';
    }
    if (this.showStats) {
      this.stats.style.display = '';
      const r = game.renderer.info.render;
      this.stats.textContent = `${game.fps.toFixed(0)} fps · ${r.calls} calls · ${(r.triangles / 1000).toFixed(0)}k tris · sim ${game.simMs.toFixed(2)} ms · contacts ${ex.contacts.filter((c) => c.on).length}/${ex.contacts.length} · v ${ex.speed.toFixed(2)} m/s · cut ${(w.cutForce / 1000).toFixed(1)} kN · grains ${game.particles.n}/${game.particles.max} (${(game.particlesMs || 0).toFixed(2)} ms)`;
    } else this.stats.style.display = 'none';
    void tdt;
  }

  _xz(ex) {
    const t = ex.rig.toolTipWorld(this._v || (this._v = ex.p.clone()));
    return [t.x, t.z];
  }

  dispose() { this.root.remove(); }
}

// what the two levers do on the other machines
function leverLabels(ex) {
  const k = ex.kind, belts = ex.belts;
  const drive = belts ? 'drive · steer' : ex.static ? '—' : 'drive · steer';
  if (k === 'tower') return ['slew · trolley', 'hoist'];
  if (ex.craneMode) return ['slew · telescope', 'hoist · luff'];
  if (k === 'loader' || k === 'tele') return [drive, 'lift · bucket'];
  if (k === 'forklift') return [drive, 'lift · tilt'];
  if (k === 'dozer' || k === 'grader') return [drive, 'blade · tilt'];
  if (k === 'dump') return [drive, 'tip body'];
  return [drive, '—'];
}

// the controls of the other machine types
function vehicleHelpRows(dev, ex) {
  const k = ex.kind, gp = dev === 'gamepad', crane = k === 'tower' || ex.craneMode;
  const rows = [];
  const add = (g, kb, what) => rows.push([gp ? g : kb, what]);
  if (crane) {
    add('L stick', 'W A S D', k === 'tower' ? 'trolley ↕ · slew ↔' : 'telescope ↕ · slew ↔');
    add('R stick', 'I J K L', k === 'tower' ? 'hoist ↕' : 'hoist ↕ · luff ↔');
    add('A · B', 'Space · N', 'hook the nearest load · let it go');
    if (k === 'crane') add('D-pad ↑', 'R', 'stow the outriggers (to drive)');
  } else {
    if (ex.belts) add('L stick', 'W A S D', 'drive ↕ · turn ↔ (or the pedals)');
    else add('L stick · RT LT', 'W A S D', 'steer ↔ · drive ↕ (RT forward, LT back)');
    if (k === 'loader' || k === 'tele') {
      add('R stick', 'I J K L', 'lift arms ↕ · crowd / dump ↔');
      if (k === 'tele') add('D-pad ↕', 'R · F', 'telescope out · in');
      if (ex.rig.tool.kind === 'bucket') add('A (hold)', 'Space', 'shake the bucket out');
    } else if (k === 'forklift') {
      add('R stick', 'I J K L', 'lift ↕ · tilt the mast ↔');
      add('D-pad ↔', '[ · ]', 'side shift');
    } else if (k === 'dozer') {
      add('R stick', 'I J K L', 'blade lift ↕ · tilt ↔');
      add('D-pad ↕', 'R · F', 'ripper down · up');
    } else if (k === 'grader') {
      add('R stick', 'I J K L', 'blade lift ↕ · side shift ↔');
      add('X · Y', 'U · O', 'turn the moldboard');
      add('D-pad ↔', '[ · ]', 'articulate the frame');
    } else if (k === 'dump') {
      add('R stick ↕', 'I · K', 'tip · lower the body');
      add('A · B', 'Space · N', 'site loader fills the body · stop');
    } else if (k === 'roller') add('A', 'Space', 'vibration on · off');
    else if (k === 'crane') add('D-pad ↓', 'F', 'set the outriggers to lift');
  }
  if (!ex.static) add(ex.belts ? 'LT · RT' : 'LB · RB', ex.belts ? 'Q Z · E C' : '3', ex.belts ? 'left · right side (LB · RB reverse)' : 'travel speed 🐢 · 🐇');
  if (gp) { rows.push(['View · Menu', 'camera (hold: lights) · pause']); }
  else { rows.push(['Tab · Esc', 'camera · pause']); rows.push(['F1', 'hide hints']); }
  return rows;
}

// a compact reminder of the controls that matter for the fitted tools
function helpRows(dev, pattern, ex) {
  const iso = pattern !== 'SAE', kind = ex.rig.tool.kind, thumb = !!ex.rig.thumb, tilt = !!ex.rig.tilt;
  const saw = ex.rig.tool.variant === 'saw', variant = ex.rig.tool.variant;
  const jaws = !thumb && !!(ex.rig.tilt && ex.rig.tilt.jaws);
  const own = { mulcher: ['rotor on / off', 'stop rotor'], drum: ['cut', ''], hook: ['hook on / let go', 'let go'] }[kind];
  const aux = thumb && !own ? ['close thumb', 'open thumb'] : own ? own : saw ? ['close (hold: saw)', 'open'] : variant === 'crusher' ? ['crush', 'open jaws'] : kind === 'grapple' ? ['close grab', 'open grab'] : kind === 'breaker' ? ['hammer', ''] : kind === 'auger' ? ['drill', 'reverse'] : kind === 'magnet' ? (variant === 'vacuum' ? ['vacuum on', 'vacuum off'] : ['magnet on', 'magnet off']) : kind === 'compactor' && variant !== 'wheel' ? ['vibrate', ''] : jaws ? ['close gripper', 'open gripper'] : null;
  const rows = [];
  if (dev === 'gamepad') {
    rows.push(['L stick', iso ? 'stick ↕ · swing ↔' : 'boom ↕ · swing ↔']);
    rows.push(['R stick', iso ? 'boom ↕ · bucket ↔' : 'stick ↕ · bucket ↔']);
    rows.push(['LT · RT', ex.spec.wheels ? 'drive and steer (LB · RB reverse)' : 'tracks (LB · RB reverse)']);
    if (ex.spec.blade) rows.push(['D-pad ↕', 'dozer blade']);
    if (ex.spec.outriggers && !tilt && !ex.spec.boom.swing) rows.push(['D-pad ↔', 'outriggers (→ down)']);
    if (tilt || ex.spec.boom.swing) rows.push(['D-pad ↔', tilt ? 'tilt' : 'boom offset']);
    if (tilt || kind === 'grapple') rows.push(['X · Y', 'rotate']);
    if (aux) rows.push([aux[1] ? 'A · B' : 'A', aux[1] ? `${aux[0]} · ${aux[1]}` : aux[0]]);
    rows.push(['R3 (hold)', kind === 'none' ? 'pick up a tool' : 'set the tool down']);
    rows.push(['L3 L3', 'call · send off the tipper']);
    rows.push(['View · Menu', 'camera (hold: lights) · pause']);
  } else {
    rows.push(['W A S D', iso ? 'stick ↕ · swing ↔' : 'boom ↕ · swing ↔']);
    rows.push(['I J K L', iso ? 'boom ↕ · bucket ↔' : 'stick ↕ · bucket ↔']);
    if (ex.spec.wheels) {
      rows.push(['T · B', 'drive forward · back']);
      rows.push(['Q · E', 'steer right · left']);
    } else {
      rows.push(['Q Z · E C', 'left · right track']);
      rows.push(['T · B', 'both tracks']);
    }
    if (ex.spec.blade) rows.push(['R · F', 'dozer blade']);
    if (ex.spec.outriggers) rows.push(['Page Up · Page Down', 'outriggers up · down']);
    if (tilt) rows.push([', · .  U · O', 'tilt · rotate']);
    else if (kind === 'grapple') rows.push(['U · O', 'rotate']);
    if (ex.spec.boom.swing) rows.push(['[ · ]', 'boom offset']);
    if (aux) rows.push([aux[1] ? 'Space · N' : 'Space', aux[1] ? `${aux[0]} · ${aux[1]}` : aux[0]]);
    rows.push(['Shift', 'fine control']);
    rows.push(['X (hold)', kind === 'none' ? 'pick up a tool' : 'set the tool down']);
    rows.push(['H H · 7', 'call · send off the tipper']);
    rows.push(['Tab · Esc', 'camera · pause']);
    rows.push(['F1', 'hide hints']);
  }
  return rows;
}
