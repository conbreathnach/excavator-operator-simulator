// Menus: main menu, new site setup, pause, attachment / machine swap, time & weather, settings,
// controls and saves. DOM based; works with mouse/touch, keyboard (arrows, Enter, Esc) and the
// gamepad (D-pad or left stick to move, A select, B back, LB/RB switch tabs).
import { MAPS, mapById } from '../world/maps.js';
import {
  MACHINES, LIVERIES, TOOL_TYPES, toolSizes, toolTypeById, canTilt, THUMB_CLASSES, describeLoadout, machineById, machineOptions, STICKS, SHOES, UNDERS,
  VEHICLES, MACHINE_GROUPS,
} from '../machine/specs.js';
import { controlHelp } from '../core/input.js';
import { timeAgo } from '../core/save.js';
import { careerInfo, euro } from '../game/career.js';

// the operator's rank, what the jobs have paid in all and the way to the next rank
function careerCard(where = 'main') {
  const c = careerInfo();
  const line = c.jobs ? `${euro(c.earned)} earned · ${c.jobs} job${c.jobs > 1 ? 's' : ''}` : 'Finish site jobs to earn your next rank';
  return h('div', { class: 'career ' + where },
    h('div', { class: 'career-rank' }, '🏅 ', h('b', null, c.name)),
    h('div', { class: 'career-line' }, line),
    c.next ? h('div', { class: 'career-bar', title: `${euro(c.toNext)} to ${c.next}` }, h('i', { style: `width:${Math.max(2, Math.round(c.f * 100))}%` })) : null,
    c.next ? h('div', { class: 'career-next' }, `${euro(c.toNext)} to ${c.next}`) : h('div', { class: 'career-next' }, 'Top of the trade'));
}
import { PRESETS, PRESET_IDS, PHYS, PHYS_IDS } from '../core/gfx.js';

export const TIMES = [['Dawn', 6.4], ['Morning', 9], ['Midday', 12.5], ['Afternoon', 15.5], ['Sunset', 19.1], ['Night', 22.5]];
export const SKIES = [['Clear', 0.04], ['Cloudy', 0.4], ['Overcast', 0.8]];
const THUMB_TOOLS = ['bucket', 'trench', 'rock', 'sieve', 'grading'];
const SIZED = ['bucket', 'trench', 'grading', 'rock', 'sieve', 'auger', 'hcb'];

export function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}

const btn = (label, cls, onclick, extra = {}) => h('button', { class: 'btn ' + (cls || ''), 'data-f': '', onclick, ...extra }, label);
const hex = (n) => '#' + n.toString(16).padStart(6, '0');
const clampI = (i, n) => ((i % n) + n) % n;

// segmented control: [[label, value]...]
function seg(options, value, onchange, cls = '') {
  const wrap = h('div', { class: 'seg ' + cls });
  const bs = options.map(([label, v]) => {
    const b = h('button', { 'data-f': '', 'data-v': String(v), class: v === value ? 'on' : '' }, label);
    b.addEventListener('click', () => {
      for (const x of bs) x.classList.remove('on');
      b.classList.add('on');
      onchange(v);
    });
    return b;
  });
  wrap.append(...bs);
  return wrap;
}

function toggle(label, on, onchange, desc) {
  const b = h('button', { class: 'tog' + (on ? ' on' : ''), 'data-f': '' }, h('i'), h('span', null, label, desc ? h('small', null, desc) : null));
  b.addEventListener('click', () => {
    on = !on;
    b.classList.toggle('on', on);
    onchange(on);
  });
  return b;
}

function range(label, value, min, max, step, onchange, fmt = (v) => v.toFixed(2)) {
  const val = h('span', { class: 'val' }, fmt(value));
  const inp = h('input', { type: 'range', min, max, step, value, 'data-f': '' });
  inp.addEventListener('input', () => { const v = +inp.value; val.textContent = fmt(v); onchange(v); });
  return h('div', { class: 'field' }, h('label', null, label), h('div', { class: 'range' }, inp, val));
}

function field(label, ...kids) { return h('div', { class: 'field' }, h('label', null, label), ...kids); }

// tabbed dialog body
function tabbed(names, render, onSwitch) {
  const bar = h('div', { class: 'tabs' });
  const body = h('div', { class: 'dialog-body' });
  let cur = 0;
  const btns = names.map((n, i) => h('button', { onclick: () => set(i) }, n));
  bar.append(...btns);
  function set(i) {
    cur = clampI(i, names.length);
    btns.forEach((b, j) => b.classList.toggle('on', j === cur));
    body.innerHTML = '';
    body.append(render(cur));
    body.scrollTop = 0;
    // bring the current choice into view (the 22 t sits well down the machine list)
    requestAnimationFrame(() => {
      const sel = body.querySelector('.card.sel');
      if (!sel) return;
      const r = sel.getBoundingClientRect(), b = body.getBoundingClientRect();
      if (b.height > 0 && r.bottom > b.bottom - 4) body.scrollTop += r.top - b.top - 10;
    });
    if (onSwitch) onSwitch(cur);
  }
  return { bar, body, set, step: (d) => set(cur + d), get index() { return cur; } };
}

function dialog(title, { side = false, cls = '' } = {}) {
  const head = h('div', { class: 'dialog-head' }, h('h2', null, title));
  const foot = h('div', { class: 'dialog-foot' });
  const box = h('div', { class: `dialog panel ${side ? 'side' : ''} ${cls}` }, head);
  const el = h('div', { class: 'screen' + (side ? ' side' : ' dim') }, box);
  return { el, box, head, foot };
}

export function machineFacts(m) {
  if (m.tools) return vehicleFacts(m);
  const reach = m.boom.len + m.stick.len + m.bucketR * 0.9 + 0.35 * m.s;
  const facts = [`${m.mass} t`, `${m.power} kW`, `reach ≈ ${reach.toFixed(1)} m`, `breakout ${m.maxDigForce} kN`];
  const feat = [];
  if (m.blade) feat.push('dozer blade');
  if (m.boom.swing) feat.push('offset boom');
  if (m.cab.canopy) feat.push('canopy');
  if (m.track.rubber) feat.push('rubber tracks');
  if (m.house.zeroTail) feat.push('zero tail swing');
  return { facts, feat };
}

function vehicleFacts(m) {
  const I = m.impl || {}, d = m.drive || {};
  const n = (v) => (v >= 20 ? Math.round(v) : v >= 2 ? Math.round(v * 10) / 10 : Math.round(v * 100) / 100);
  const facts = [`${m.mass} t`];
  if (d.vHigh) facts.push(`${Math.round(d.vHigh * 3.6)} km/h`);
  if (m.kind === 'loader' || (m.kind === 'tele' && I.cap)) facts.push(`bucket ${n(I.cap)} m³`);
  if (m.kind === 'tele') facts.push(`lift ${(I.base + I.ext * 0.55).toFixed(0)} m`);
  if (I.forkCap) facts.push(`forks ${I.forkCap >= 10000 ? (I.forkCap / 1000).toFixed(0) + ' t' : Math.round(I.forkCap / 50) * 50 + ' kg'}`);
  if (m.kind === 'dump') facts.push(`body ${n(I.cap)} m³`);
  if (m.kind === 'dozer') facts.push(`blade ${n(I.bw)} m`);
  if (m.kind === 'grader') facts.push(`moldboard ${n(I.bw)} m`);
  if (m.kind === 'crane') facts.push(`${I.capMax / 1000} t max`, `boom ${(I.base + I.ext).toFixed(0)} m`);
  if (m.kind === 'tower') facts.push(`${I.capMax / 1000} t max`, `jib ${I.jib} m`, `${I.mast} m high`);
  const feat = [];
  const steer = { skid: 'skid steer', artic: 'articulated', all: 'four-wheel steer', rear: 'rear-wheel steer', front: 'front steer' }[d.steer];
  if (d.type === 'tracks') feat.push(m.trk && m.trk.rubber ? 'rubber tracks' : 'steel tracks');
  else if (steer && d.type === 'wheels') feat.push(steer);
  if (m.kind === 'dozer') feat.push(I.shanks > 1 ? `${I.shanks}-shank ripper` : 'single-shank ripper');
  if (m.kind === 'crane') feat.push('outriggers');
  if (m.kind === 'tower') feat.push('fixed on site');
  if (m.cab && m.cab.canopy) feat.push('canopy');
  return { facts, feat };
}

// every machine, excavators first, then the other machines in their groups
function machineCards(selected, onpick) {
  const wrap = h('div');
  const cards = [];
  const section = (title, list) => {
    const grid = h('div', { class: 'grid machines' });
    for (const m of list) {
      if (!m) continue;
      const { facts, feat } = machineFacts(m);
      const card = h('div', { class: 'card' + (m.id === selected ? ' sel' : ''), 'data-f': '' },
        h('h3', null, (m.icon ? m.icon + ' ' : '') + m.name), h('p', null, m.desc),
        h('div', { class: 'stats' }, ...facts.map((f) => h('span', { class: 'tag y' }, f)), ...feat.map((f) => h('span', { class: 'tag' }, f))));
      card.addEventListener('click', () => {
        for (const c of cards) c.classList.remove('sel');
        card.classList.add('sel');
        onpick(m);
      });
      cards.push(card);
      grid.append(card);
    }
    wrap.append(h('div', { class: 'section-title' }, title), grid);
  };
  section('Excavators', MACHINES);
  for (const g of MACHINE_GROUPS) section(g.name, g.ids.map((id) => VEHICLES.find((v) => v.id === id)));
  return wrap;
}

// ---------------------------------------------------------------- garage
// A new site is set up as in a garage: the machine, then its equipment, then the site, each picked
// from a row of pictures along the bottom, by type. The panel keeps what was picked and its settings.
const GARAGE_TYPES = [
  { name: 'Excavators', ids: MACHINES.map((m) => m.id) },
  ...MACHINE_GROUPS.map((g) => ({ name: { 'Dozers, graders & rollers': 'Dozers & rollers' }[g.name] || g.name, ids: g.ids })),
];
const TOOL_GROUPS = [
  { name: 'Buckets', ids: ['bucket', 'trench', 'grading', 'rock', 'hcb', 'sieve'] },
  { name: 'Demolition & rock', ids: ['breaker', 'crusher', 'drum', 'ripper'] },
  { name: 'Grab & lift', ids: ['grapple', 'saw', 'magnet', 'forks', 'hook', 'vacuum'] },
  { name: 'Ground & forestry', ids: ['auger', 'compactor', 'wheel', 'rake', 'mulcher'] },
];
const SITE_GROUPS = [
  { name: 'Countryside', ids: ['countryside', 'forest', 'ireland', 'sweden'] },
  { name: 'City', ids: ['city', 'demolition'] },
  { name: 'Rock & mining', ids: ['quarry', 'mine'] },
  { name: 'Sand, snow & coast', ids: ['desert', 'winter', 'coast'] },
];
const NARROW = '(max-width: 760px), (max-height: 480px)';

// how a machine is shown in its picture: the plain bucket, or its own first implement
function thumbLoadout(id) {
  const s = { machine: id, loadout: { tool: 'bucket', size: 1, tilt: false, thumb: false, tiltGrip: false, stick: 'std', shoes: 'std', under: 'tracks', blade: true } };
  fixLoadout(s);
  return s.loadout;
}

// the row of pictures: type tabs over numbered slots. groups [{ name, ids }], item(id) -> { name, sub, desc },
// thumb(id) -> Promise<url>; sel() is the id picked now
function pickerBar(groups, sel, item, thumb, onpick) {
  const el = h('div', { class: 'garage' });
  const row = h('div', { class: 'garage-row' });
  let cat = Math.max(0, groups.findIndex((t) => t.ids.includes(sel())));
  const tabBtns = groups.map((t, i) => h('button', { 'data-f': '', onclick: () => { cat = i; render(); } }, t.name, h('span', { class: 'n' }, String(t.ids.length))));
  const render = () => {
    tabBtns.forEach((b, i) => b.classList.toggle('on', i === cat));
    row.innerHTML = '';
    row.scrollLeft = 0;
    const slots = groups[cat].ids.map((id, i) => {
      const it = item(id);
      const img = h('img', { alt: '', draggable: 'false' });
      const slot = h('div', { class: 'slot' + (id === sel() ? ' sel' : ''), 'data-f': '', title: it.desc || '' },
        h('span', { class: 'num' }, String(i + 1)), h('div', { class: 'pic' }, img), h('b', null, it.name), h('small', null, it.sub || ''));
      thumb(id).then((u) => { if (u) { img.src = u; slot.classList.add('ready'); } });
      slot.addEventListener('click', () => {
        for (const x of slots) x.classList.remove('sel');
        slot.classList.add('sel');
        onpick(id);
      });
      return slot;
    });
    row.append(...slots);
    const on = slots.find((x) => x.classList.contains('sel'));
    if (on) requestAnimationFrame(() => { row.scrollLeft = Math.max(0, on.offsetLeft - row.clientWidth / 2 + on.offsetWidth / 2); });
  };
  // the mouse wheel runs along the row
  row.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { row.scrollLeft += e.deltaY; e.preventDefault(); }
  }, { passive: false });
  if (groups.length > 1) el.append(h('div', { class: 'garage-tabs' }, ...tabBtns));
  el.append(row);
  render();
  el.render = render;
  return el;
}

// the attachments a machine can carry, by type
function toolGroups(m) {
  if (m.tools) return [{ name: 'Attachments', ids: [...m.tools] }];
  return TOOL_GROUPS.map((g) => ({ name: g.name, ids: g.ids.filter((id) => toolSizes(id, m.klass)) })).filter((g) => g.ids.length);
}

// the sheet of what was picked: icon and name, what it is for, its figures
function sheet(icon, name, desc, facts = [], feat = []) {
  return h('div', { class: 'machine-sheet' },
    h('h3', null, (icon ? icon + ' ' : '') + name), h('p', null, desc),
    (facts.length || feat.length) ? h('div', { class: 'stats' }, ...facts.map((f) => h('span', { class: 'tag y' }, f)), ...feat.map((f) => h('span', { class: 'tag' }, f))) : null);
}

// the attachment's own settings in the equipment step: width, tiltrotator, thumb
function toolSettings(setup, onchange) {
  const box = h('div');
  const render = () => {
    box.innerHTML = '';
    const m = machineById(setup.machine), lo = setup.loadout, t = toolTypeById(lo.tool);
    const desc = lo.tool === 'forks' && m.tools ? 'Pallet forks on the quick coupler: lift pallets of bricks, blocks and pipes. Mind the load chart.' : t.desc;
    box.append(sheet(t.icon, t.name, desc));
    if (!m.tools) {
      const sizes = toolSizes(lo.tool, m.klass);
      if (SIZED.includes(lo.tool) && sizes && sizes.length > 1) {
        const lab = lo.tool === 'auger' ? 'Diameter' : 'Width';
        box.append(field(lab, seg(sizes.map((v) => [`${Math.round(v * 1000)} mm`, v]), lo.size, (v) => { lo.size = v; render(); onchange(); })));
      }
      const opts = h('div', { class: 'tog-list' });
      if (canTilt(m)) {
        opts.append(toggle('Tiltrotator', lo.tilt, (v) => { lo.tilt = v; if (!v) lo.tiltGrip = false; render(); onchange(); }, 'Tilts the tool ±40° and rotates it all the way round. Works with every attachment.'));
        if (lo.tilt) opts.append(toggle('Tiltrotator gripper', !!lo.tiltGrip, (v) => { lo.tiltGrip = v; if (v) lo.thumb = false; render(); onchange(); }, 'Jaws under the rotator: pick up pipes, kerbs and stones without taking the bucket off. Space closes, N opens.'));
      }
      if (THUMB_CLASSES.includes(m.klass) && THUMB_TOOLS.includes(lo.tool)) {
        opts.append(toggle('Hydraulic thumb', lo.thumb, (v) => { lo.thumb = v; if (v) lo.tiltGrip = false; render(); onchange(); }, 'Pinch rocks, logs and pipes against the bucket.'));
      }
      if (opts.children.length) box.append(opts);
    }
    box.append(h('div', { class: 'loadout-sum' }, h('span', { class: 'note' }, 'Fitted: '), h('b', null, describeLoadout(lo))));
  };
  render();
  box.render = render;
  return box;
}

export class MenuUI {
  constructor(root, input, ctx) {
    this.root = h('div', { class: 'menus' });
    root.appendChild(this.root);
    this.input = input;
    this.ctx = ctx;
    this.stack = [];
    this.focused = null;
    this.inGame = false;
  }

  get open() { return this.stack.length > 0; }
  get top() { return this.stack[this.stack.length - 1]; }

  push(screen) {
    if (this.top) this.top.el.classList.add('hidden');
    this.stack.push(screen);
    this.root.appendChild(screen.el);
    this.input.menuMode = true;
    if (screen.onShow) screen.onShow();
    this._autoFocus();
  }

  pop() {
    const s = this.stack.pop();
    if (s) { s.el.remove(); if (s.onClose) s.onClose(); }
    if (this.top) {
      this.top.el.classList.remove('hidden');
      if (this.top.onShow) this.top.onShow();
      this._autoFocus();
    } else {
      this.focused = null;
      this.input.menuMode = false;
    }
  }

  closeAll() { while (this.stack.length) this.pop(); }

  back() {
    const t = this.top;
    if (!t) return;
    if (t.onBack) t.onBack(); else this.pop();
  }

  // ---------------------------------------------------------------- focus / navigation
  _focusables() {
    const t = this.top;
    if (!t) return [];
    return [...t.el.querySelectorAll('[data-f]')].filter((e) => e.offsetParent !== null && !e.disabled);
  }

  setFocus(el) {
    if (this.focused) this.focused.classList.remove('focus');
    this.focused = el;
    if (!el) return;
    el.classList.add('focus');
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  _autoFocus() {
    if (this.input.lastDevice === 'touch' || this.input.lastDevice === 'mouse') { this.setFocus(null); return; }
    const t = this.top;
    const list = this._focusables();
    const pref = t && t.el.querySelector('[data-first]');
    this.setFocus(pref && list.includes(pref) ? pref : list[0] || null);
  }

  refocus() {
    if (this.focused && this.focused.isConnected && this.focused.offsetParent !== null) return;
    this._autoFocus();
  }

  move(dir) {
    const list = this._focusables();
    if (!list.length) return;
    const cur = this.focused;
    if (!cur || !list.includes(cur)) { this.setFocus(list[0]); return; }
    if (cur.type === 'range' && (dir === 'left' || dir === 'right')) {
      if (dir === 'left') cur.stepDown(); else cur.stepUp();
      cur.dispatchEvent(new Event('input'));
      return;
    }
    const r0 = cur.getBoundingClientRect();
    const cx = r0.left + r0.width / 2, cy = r0.top + r0.height / 2;
    let best = null, bs = Infinity;
    for (const el of list) {
      if (el === cur) continue;
      const r = el.getBoundingClientRect();
      let along, across;
      if (dir === 'up') { along = r0.top - r.bottom + 1; across = Math.max(0, Math.max(r.left - r0.right, r0.left - r.right)); }
      else if (dir === 'down') { along = r.top - r0.bottom + 1; across = Math.max(0, Math.max(r.left - r0.right, r0.left - r.right)); }
      else if (dir === 'left') { along = r0.left - r.right + 1; across = Math.max(0, Math.max(r.top - r0.bottom, r0.top - r.bottom)); }
      else { along = r.left - r0.right + 1; across = Math.max(0, Math.max(r.top - r0.bottom, r0.top - r.bottom)); }
      if (along < -2) {
        // overlapping boxes (e.g. stacked grid rows): fall back to centre distance
        const ex = r.left + r.width / 2 - cx, ey = r.top + r.height / 2 - cy;
        const ok = dir === 'up' ? ey < -4 : dir === 'down' ? ey > 4 : dir === 'left' ? ex < -4 : ex > 4;
        if (!ok) continue;
        along = Math.abs(dir === 'up' || dir === 'down' ? ey : ex);
        across = Math.abs(dir === 'up' || dir === 'down' ? ex : ey);
      }
      const score = Math.max(0, along) + across * 2.5;
      if (score < bs) { bs = score; best = el; }
    }
    if (best) this.setFocus(best);
  }

  handle(ev) {
    if (!this.open) return false;
    switch (ev) {
      case 'nav-up': case 'nav-down': case 'nav-left': case 'nav-right':
        this.move(ev.slice(4));
        break;
      case 'confirm':
        if (this.focused && this.focused.isConnected) this.focused.click();
        else this._autoFocus();
        break;
      case 'back': this.back(); break;
      case 'pause':
        if (this.inGame) this.ctx.resume(); else this.back();
        break;
      case 'tab-prev': case 'tab-next':
        if (this.top && this.top.tabs) { this.top.tabs.step(ev === 'tab-next' ? 1 : -1); this.refocus(); }
        break;
      default: break;
    }
    return true;
  }

  // ---------------------------------------------------------------- main menu
  async showMain() {
    this.inGame = false;
    this.closeAll();
    const saves = await this.ctx.listSaves();
    const last = saves[0];
    const items = [];
    if (last) {
      const m = mapById(last.map), mc = machineById(last.machine);
      items.push(btn(h('span', { class: 'mm-lab' }, 'Continue', h('small', null, `${m.name} · ${mc.name} · ${timeAgo(last.savedAt)}`)), 'primary', () => this.ctx.continueSave(last.slot), { 'data-first': '' }));
    }
    items.push(btn('New site', last ? '' : 'primary', () => this.showNewSite(), last ? {} : { 'data-first': '' }));
    items.push(btn('Quick start', '', () => this.ctx.quickStart()));
    if (saves.length) items.push(btn(`Saved sites (${saves.length})`, '', () => this.showSaves()));
    items.push(btn('Settings', '', () => this.showSettings()));
    items.push(btn('Controls', '', () => this.showControls()));
    items.push(btn('About', '', () => this.showAbout()));
    const pad = this.input.hasGamepad ? '🎮 Controller connected — D-pad to move, A to select' : 'Plug in an Xbox controller for real lever-and-pedal controls';
    const el = h('div', { class: 'screen main-screen' }, careerCard(),
      h('div', { class: 'menu-main' },
        h('div', { class: 'logo' }, 'GROUND', h('span', null, 'WORK')),
        h('div', { class: 'sub' }, 'Excavator Operator Simulator'),
        ...items,
        h('div', { class: 'foot' }, pad)));
    this.ctx.showroomOffset(0);
    this.push({ el, onBack: () => {} });
  }

  showAbout() {
    const d = dialog('About GROUNDWORK');
    const body = h('div', { class: 'dialog-body note' },
      h('p', null, 'An endless excavator sandbox. There are no levels and no timer: pick a site, pick a machine and dig.'),
      h('p', null, 'Every site is generated from its seed: soil layers, rock, water table, scenery and the things lying around. The ground keeps every bucket you take out of it, and loose material slumps to its natural angle.'),
      h('p', null, 'Excavators from a 1 t micro to a 75 t mass excavator, each with its own reach, power and hydraulics, ordered with a short, standard or long stick, wide or rubber-padded shoes and a dozer blade on the big ones. Attachments include buckets in several widths, high-capacity and riddle buckets, rock breaker, concrete crusher, drum cutter, forestry mulcher, forks, grapple and grapple saw, auger, ripper, root rake, compaction plate and wheel, lifting hook, magnet and vacuum lifter, all of which can go on a tiltrotator. Thumbs fit the buckets.'),
      h('p', null, 'Built with three.js and Rapier. Runs in any modern browser on PC or mobile.'));
    d.foot.append(btn('Back', 'primary', () => this.pop(), { 'data-first': '' }));
    d.box.append(body, d.foot);
    this.push({ el: d.el });
  }

  // ---------------------------------------------------------------- saves list
  async showSaves() {
    const d = dialog('Saved sites');
    const body = h('div', { class: 'dialog-body' });
    const render = async () => {
      const saves = await this.ctx.listSaves();
      body.innerHTML = '';
      if (!saves.length) { body.append(h('p', { class: 'note' }, 'No saved sites yet. Use “Save site” from the pause menu.')); return; }
      const grid = h('div', { class: 'save-list' });
      for (const s of saves) {
        const m = mapById(s.map), mc = machineById(s.machine);
        const card = h('div', { class: 'card save-card', 'data-f': '', onclick: () => this.ctx.continueSave(s.slot) },
          h('div', { class: 'ico' }, m.icon),
          h('div', { class: 'save-txt' }, h('h3', null, `${m.name}`), h('p', null, `${mc.name} · ${describeLoadout(s.loadout || { tool: 'bucket', size: 0.9 })}`), h('p', null, `Seed “${s.seed}” · ${timeAgo(s.savedAt)}${s.playTime ? ` · played ${Math.round(s.playTime / 60)} min` : ''}`)));
        const del = h('button', { class: 'btn small danger', 'data-f': '' }, 'Delete');
        del.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (del.dataset.armed) { await this.ctx.deleteSave(s.slot); render().then(() => this.refocus()); }
          else { del.dataset.armed = '1'; del.textContent = 'Really delete?'; }
        });
        grid.append(h('div', { class: 'save-row' }, card, del));
      }
      body.append(grid);
    };
    await render();
    d.foot.append(btn('Back', '', () => this.pop()));
    d.box.append(body, d.foot);
    this.push({ el: d.el });
  }

  // ---------------------------------------------------------------- new site
  showNewSite() {
    const st = this.ctx.lastSetup();
    const setup = { ...st, loadout: { ...st.loadout } };
    const d = dialog('New site', { side: true });
    const ctx = this.ctx;
    let bar = null;
    const dropBar = () => { if (bar) { bar.remove(); bar = null; } };
    // wide screens: the row runs along the bottom, left of the panel; narrow ones keep it in the panel
    const placeBar = (b, wrap) => {
      dropBar();
      bar = b;
      const wide = !matchMedia(NARROW).matches;
      if (wide) d.el.append(b); else wrap.prepend(b);
      ctx.showroomOffset(0.22, wide ? 0.11 : 0);
    };
    // 1 · the machine, picked in the garage
    const renderMachine = () => {
      const wrap = h('div');
      const box = h('div');
      const show = () => { const m = machineById(setup.machine), f = machineFacts(m); box.innerHTML = ''; box.append(sheet(m.icon, m.name, m.desc, f.facts, f.feat)); };
      show();
      placeBar(pickerBar(GARAGE_TYPES, () => setup.machine, (id) => {
        const m = machineById(id);
        return { name: m.name, sub: machineFacts(m).facts.slice(0, 2).join(' · '), desc: m.desc };
      }, (id) => ctx.machineThumb(id, setup.livery, thumbLoadout(id)), (id) => {
        setup.machine = id;
        fixLoadout(setup);
        show();
        preview();
      }), wrap);
      wrap.append(h('div', { class: 'section-title' }, 'Machine'), box,
        h('p', { class: 'note' }, 'The next step picks its options, the attachment and the paint.'));
      return wrap;
    };
    // 2 · its equipment: the machine's own options, the attachment, the paint
    const renderKit = () => {
      fixLoadout(setup);
      const wrap = h('div');
      const m = machineById(setup.machine), lo = setup.loadout;
      const tool = toolSettings(setup, preview);
      placeBar(pickerBar(toolGroups(m), () => lo.tool, (id) => {
        const t = toolTypeById(id);
        return { name: t.name, sub: t.desc, desc: t.desc };
      }, (id) => {
        const sizes = toolSizes(id, m.klass) || [1];
        return ctx.toolThumb(setup.machine, setup.livery, { ...lo, tool: id, size: sizes[Math.min(1, sizes.length - 1)] });
      }, (id) => {
        if (id !== lo.tool) {
          const sizes = toolSizes(id, m.klass) || [1];
          lo.tool = id;
          lo.size = sizes[Math.min(1, sizes.length - 1)];
          if (!THUMB_TOOLS.includes(id)) lo.thumb = false;
          fixLoadout(setup);
        }
        tool.render();
        preview();
      }), wrap);
      const opts = machineOptionsBox(setup, () => preview());
      wrap.append(h('div', { class: 'section-title' }, 'Attachment'), tool, opts);
      wrap.append(h('div', { class: 'section-title' }, 'Paint'));
      wrap.append(liveryPicker(setup.livery, (id) => { setup.livery = id; preview(); if (bar) bar.render(); }));
      return wrap;
    };
    // 3 · the site, with its seed and its weather
    const renderSite = () => {
      previewSite();
      const wrap = h('div');
      const box = h('div');
      const show = () => { const m = mapById(setup.map); box.innerHTML = ''; box.append(sheet(m.icon, m.name, m.desc)); };
      show();
      placeBar(pickerBar(SITE_GROUPS, () => setup.map, (id) => {
        const m = mapById(id);
        return { name: m.name, sub: m.desc, desc: m.desc };
      }, (id) => ctx.siteThumb(id, setup.seed), (id) => {
        const m = mapById(id);
        setup.map = m.id;
        setup.hours = m.sky.hours;
        setup.overcast = m.sky.overcast;
        show();
        refreshSky();
        previewSite();
      }), wrap);
      wrap.append(h('div', { class: 'section-title' }, 'Site'), box);
      // the pictures follow the seed: redrawn once it is settled, not on every key
      const seedIn = h('input', { type: 'text', value: setup.seed, maxlength: 24, spellcheck: 'false' });
      seedIn.addEventListener('input', () => { setup.seed = seedIn.value.trim() || 'groundwork'; });
      seedIn.addEventListener('change', () => { if (bar) bar.render(); previewSite(); });
      const dice = btn('🎲 Random', 'small', () => { setup.seed = randomSeed(); seedIn.value = setup.seed; if (bar) bar.render(); previewSite(); });
      wrap.append(h('div', { class: 'section-title' }, 'Seed'), h('div', { class: 'row' }, seedIn, dice),
        h('p', { class: 'note' }, 'The same seed always builds the same site.'));
      const skyBox = h('div');
      const refreshSky = () => {
        skyBox.innerHTML = '';
        const near = (list, v) => list.reduce((a, b) => (Math.abs(b[1] - v) < Math.abs(a[1] - v) ? b : a))[1];
        setup.hours = near(TIMES, setup.hours);
        setup.overcast = near(SKIES, setup.overcast);
        skyBox.append(field('Time of day', seg(TIMES, setup.hours, (v) => { setup.hours = v; previewSite(); }, 'wrap')),
          field('Sky', seg(SKIES, setup.overcast, (v) => { setup.overcast = v; previewSite(); })));
      };
      refreshSky();
      wrap.append(h('div', { class: 'section-title' }, 'Conditions'), skyBox);
      return wrap;
    };
    const preview = () => ctx.preview(setup.machine, setup.livery, setup.loadout);
    const previewSite = () => { if (ctx.previewSite) ctx.previewSite(setup.map, setup.hours, setup.overcast, setup.seed); };
    // machine and equipment are chosen in the garage, the site out on its own ground
    const onStep = (i) => {
      if (ctx.showroomGarage) ctx.showroomGarage(i < 2);
      if (ctx.showroomSite) ctx.showroomSite(i === 2); // the site step shows the site itself
    };
    const nextBtn = btn('Next ›', '', () => { tabs.step(1); this.refocus(); });
    // the last tab has nothing after it: Start digging is the way on
    const tabs = tabbed(['1 · Machine', '2 · Equipment', '3 · Site'], (i) => (i === 0 ? renderMachine() : i === 1 ? renderKit() : renderSite()),
      (i) => { onStep(i); nextBtn.style.display = i === 2 ? 'none' : ''; });
    // crossing between wide and narrow layouts moves the row of pictures: lay the step out again
    const relayout = () => { if (bar && matchMedia(NARROW).matches === (bar.parentNode === d.el)) tabs.set(tabs.index); };
    addEventListener('resize', relayout);
    const go = btn('Start digging ▶', 'primary', () => ctx.startNew(setup), { 'data-first': '' });
    d.foot.append(btn('Back', '', () => this.pop()), nextBtn, go);
    d.box.append(tabs.bar, tabs.body, d.foot);
    previewSite();
    tabs.set(0);
    preview();
    this.push({ el: d.el, tabs, onClose: () => {
      removeEventListener('resize', relayout);
      dropBar();
      ctx.showroomOffset(0);
      if (ctx.showroomGarage) ctx.showroomGarage(false);
      if (ctx.showroomSite) ctx.showroomSite(false);
    } });
  }

  // ---------------------------------------------------------------- in game
  showPause() {
    this.inGame = true;
    this.closeAll();
    const info = this.ctx.gameInfo();
    // on its side, on its roof or stuck: a recovery crane sets it back on its tracks nearby
    const drowned = !!(this.ctx.drowned && this.ctx.drowned());
    const over = drowned || !!(this.ctx.overturned && this.ctx.overturned());
    // out of fuel: the bowser comes first (after the crane, if it is on its side as well)
    const dry = !over && !!(this.ctx.dry && this.ctx.dry());
    const urgent = over || dry;
    const recover = btn('Recover machine', over ? 'primary' : '', () => this.ctx.recover(), over ? { 'data-first': '' } : {});
    const fuel = this.ctx.lowFuel && this.ctx.lowFuel() ? btn('Call the fuel bowser', dry ? 'primary' : '', () => this.ctx.callBowser(), dry ? { 'data-first': '' } : {}) : null;
    const el = h('div', { class: 'screen dim pause-screen' },
      h('div', { class: 'menu-main pause' },
        h('div', { class: 'pause-title' }, drowned ? 'Engine flooded' : over ? 'Machine overturned' : dry ? 'Out of fuel' : 'Paused'),
        h('div', { class: 'pause-info' }, info),
        careerCard('pause'),
        ...(over ? [recover] : []),
        ...(dry && fuel ? [fuel] : []),
        btn('Resume', urgent ? '' : 'primary', () => this.ctx.resume(), urgent ? {} : { 'data-first': '' }),
        btn('Change attachment', '', () => this.showToolSwap()),
        btn('Change machine', '', () => this.showMachineSwap()),
        ...(over ? [] : [recover]),
        ...(!dry && fuel ? [fuel] : []),
        btn('Site map', '', () => this.ctx.showMap()),
        ...(this.ctx.truckLabel && this.ctx.truckLabel() ? [btn(this.ctx.truckLabel(), '', () => this.ctx.callTruck())] : []),
        btn('Time & weather', '', () => this.showTime()),
        btn('Save site', '', async (e) => {
          const b = e.currentTarget;
          b.disabled = true; b.textContent = 'Saving…';
          const ok = await this.ctx.save();
          b.textContent = ok ? 'Saved ✓' : 'Could not save';
          setTimeout(() => { b.disabled = false; b.textContent = 'Save site'; }, 1600);
        }),
        btn('Settings', '', () => this.showSettings()),
        btn('Controls', '', () => this.showControls()),
        btn('Quit to main menu', 'danger', () => this.showQuit())));
    this.push({ el, onBack: () => this.ctx.resume() });
  }

  showToolSwap() {
    const cur = this.ctx.currentSetup();
    const setup = { ...cur, loadout: { ...cur.loadout } };
    const d = dialog('Change attachment', { side: true });
    const body = h('div', { class: 'dialog-body' });
    body.append(h('p', { class: 'note' }, 'The hydraulic quick coupler unlocks the current tool and locks on the new one. Whatever is in the bucket is dropped first.'), attachmentPicker(setup, () => {}));
    d.foot.append(btn('Cancel', '', () => this.pop()), btn('Fit attachment', 'primary', () => { this.ctx.applyLoadout(setup.loadout); }, { 'data-first': '' }));
    d.box.append(body, d.foot);
    this.push({ el: d.el });
  }

  showMachineSwap() {
    const cur = this.ctx.currentSetup();
    const setup = { ...cur, loadout: { ...cur.loadout } };
    const d = dialog('Change machine', { side: true });
    const body = h('div', { class: 'dialog-body' });
    fixLoadout(setup);
    const opts = machineOptionsBox(setup, () => {});
    const grid = machineCards(setup.machine, (m) => { setup.machine = m.id; fixLoadout(setup); opts.render(); });
    body.append(h('p', { class: 'note' }, 'The new machine is delivered where you are parked. Dug ground and everything on site stays as it is.'),
      grid, opts, h('div', { class: 'section-title' }, 'Paint'), liveryPicker(setup.livery, (id) => { setup.livery = id; }));
    d.foot.append(btn('Cancel', '', () => this.pop()), btn('Swap machine', 'primary', () => this.ctx.applyMachine(setup), { 'data-first': '' }));
    d.box.append(body, d.foot);
    this.push({ el: d.el });
  }

  showTime() {
    const cur = this.ctx.currentSetup();
    const d = dialog('Time & weather');
    const near = (list, v) => list.reduce((a, b) => (Math.abs(b[1] - v) < Math.abs(a[1] - v) ? b : a))[1];
    const body = h('div', { class: 'dialog-body' },
      field('Time of day', seg(TIMES, near(TIMES, cur.hours), (v) => this.ctx.setTime(v), 'wrap')),
      range('Fine time (hours)', cur.hours, 0, 24, 0.25, (v) => this.ctx.setTime(v), (v) => `${Math.floor(v)}:${String(Math.round((v % 1) * 60)).padStart(2, '0')}`),
      toggle('Let time pass', cur.timeFlow, (v) => this.ctx.setTimeFlow(v), 'One game hour every two real minutes'),
      field('Sky', seg(SKIES, near(SKIES, cur.overcast), (v) => this.ctx.setSky(v))),
      field(cur.snow ? 'Snowfall' : 'Rain', seg([['None', 0], ['Light', 0.4], ['Heavy', 1]], cur.rain || 0, (v) => this.ctx.setRain(v))));
    d.foot.append(btn('Done', 'primary', () => this.pop(), { 'data-first': '' }));
    d.box.append(body, d.foot);
    this.push({ el: d.el });
  }

  showQuit() {
    const d = dialog('Quit to main menu?');
    d.box.append(h('div', { class: 'dialog-body note' }, 'Save the site so you can carry on later? Dug ground, moved objects and the machine are all kept.'));
    d.foot.append(btn('Cancel', '', () => this.pop()), btn('Quit without saving', 'danger', () => this.ctx.quit(false)), btn('Save & quit', 'primary', () => this.ctx.quit(true), { 'data-first': '' }));
    d.box.append(d.foot);
    this.push({ el: d.el });
  }

  // ---------------------------------------------------------------- settings
  showSettings() {
    const s = this.ctx.getSettings();
    const set = () => this.ctx.setSettings(s);
    const pct = (v) => `${Math.round(v * 100)}%`;
    const d = dialog('Settings');
    const renders = [
      () => h('div', null,
        field('Lever pattern', seg([['ISO (Europe)', 'ISO'], ['SAE (North America)', 'SAE']], s.controls.pattern, (v) => { s.controls.pattern = v; set(); })),
        h('p', { class: 'note' }, 'ISO: left lever = stick & swing, right lever = boom & bucket. SAE swaps boom and stick between the hands.'),
        range('Stick deadzone', s.controls.deadzone, 0, 0.35, 0.01, (v) => { s.controls.deadzone = v; set(); }, pct),
        range('Response curve (soft centre)', s.controls.expo, 0, 0.9, 0.05, (v) => { s.controls.expo = v; set(); }, pct),
        range('Lever sensitivity', s.controls.sensitivity, 0.5, 1.5, 0.05, (v) => { s.controls.sensitivity = v; set(); }, pct),
        range('Keyboard lever speed', s.controls.keyRamp, 1, 8, 0.2, (v) => { s.controls.keyRamp = v; set(); }, (v) => v.toFixed(1)),
        h('div', { class: 'tog-list' },
          toggle('Swap pedals', s.controls.swapPedals, (v) => { s.controls.swapPedals = v; set(); }, 'LT drives the right track, RT the left'),
          toggle('Invert look', s.controls.invertLook, (v) => { s.controls.invertLook = v; set(); }),
          toggle('Rumble', s.controls.rumble, (v) => { s.controls.rumble = v; set(); }, 'Feel the bucket hit rock and the breaker hammer, through the gamepad or a phone that can buzz'))),
      () => h('div', null,
        field('Graphics preset', seg(PRESET_IDS.map((id) => [PRESETS[id].label, id]), s.graphics.quality, (v) => {
          s.graphics.quality = v;
          s.graphics.shadows = PRESETS[v].shadows;
          for (const b of this._shadowSeg.children) b.classList.toggle('on', b.dataset.v === s.graphics.shadows);
          set();
        })),
        h('p', { class: 'note' }, 'Low is for phones and older laptops: no shadows, a shorter view, sparse grass and simpler ground. Ultra is for gaming PCs: sharp shadows, a far view, dense grass and trees and finer models. View distance, ground detail and shadows change at once; trees, grass and model detail when a site is next loaded; anti-aliasing (High and Ultra) when the game is reloaded.'),
        field('Physics quality', seg(PHYS_IDS.map((id) => [PHYS[id].label, id]), s.graphics.physics || 'medium', (v) => { s.graphics.physics = v; set(); })),
        h('p', { class: 'note' }, 'How many soil grains can be falling or rolling at once (300 on Low, 800 on Medium, 1600 on High, 3000 on Ultra and 6000 on Extreme), how finely what spills from the bucket breaks up and how much heaps slump per frame. Changes at once: raise it until the frame rate drops (the º key shows the grains and what they cost).'),
        field('Shadows', (this._shadowSeg = seg([['Off', 'off'], ['Low', 'low'], ['Medium', 'medium'], ['High', 'high'], ['Ultra', 'ultra']], s.graphics.shadows, (v) => { s.graphics.shadows = v; set(); }))),
        range('Resolution scale', s.graphics.renderScale, 0.5, 1.5, 0.05, (v) => { s.graphics.renderScale = v; set(); }, pct),
        h('div', { class: 'tog-list' }, toggle('Automatic resolution', s.graphics.dynRes, (v) => { s.graphics.dynRes = v; set(); }, 'Lowers the resolution a little while the frame rate drops, and brings it back when it recovers')),
        range('Cab field of view', s.graphics.fov, 50, 100, 1, (v) => { s.graphics.fov = v; set(); }, (v) => `${Math.round(v)}°`),
        range('Head movement in the cab', s.graphics.sway, 0, 1.5, 0.05, (v) => { s.graphics.sway = v; set(); }, pct),
        h('p', { class: 'note' }, 'How much your head sways as the machine starts, stops, rocks and bumps. Turn it down if it makes you queasy.'),
        h('div', { class: 'tog-list' },
          toggle('Look at the attachment', s.graphics.autoLook, (v) => { s.graphics.autoLook = v; set(); }, 'The cab view follows the height of the tool'),
          toggle('Lever & pedal display', s.hud.levers, (v) => { s.hud.levers = v; set(); }),
          toggle('Control hints', s.hud.help, (v) => { s.hud.help = v; set(); }, 'Short reminder of the controls in the corner'),
          toggle('Guidance system', s.hud.guidance, (v) => { s.hud.guidance = v; set(); }, 'Panel with the boom, stick and bucket angles, the side slope, the tiltrotator and the levels for grading. Key 8; G sets level 0'),
          toggle('Cab guidance display', s.hud.guideScreen !== false, (v) => { s.hud.guideScreen = v; set(); }, 'Tablet on the right-hand pillar: level bar, plan view, front and side views of the bucket and left, centre and right levels. Key 9'))),
      () => h('div', null,
        range('Master volume', s.audio.master, 0, 1, 0.05, (v) => { s.audio.master = v; set(); }, pct),
        range('Engine & hydraulics', s.audio.engine, 0, 1, 0.05, (v) => { s.audio.engine = v; set(); }, pct),
        range('Digging & effects', s.audio.effects, 0, 1, 0.05, (v) => { s.audio.effects = v; set(); }, pct),
        range('Alarms & horn', s.audio.alarms, 0, 1, 0.05, (v) => { s.audio.alarms = v; set(); }, pct),
        h('div', { class: 'tog-list' }, toggle('Mute', s.audio.muted, (v) => { s.audio.muted = v; set(); }))),
      () => h('div', null,
        field('Fuel use', seg([['Off', 'off'], ['Normal', 'normal'], ['Real time', 'real']], s.game.fuel, (v) => { s.game.fuel = v; set(); })),
        h('p', { class: 'note' }, 'Normal: a full tank lasts an hour or two of digging. Real time: real diesel use, so a tank lasts a working day. Fill up beside the fuel bowser, marked ⛽ on the site map.'),
        field('Tipper lorries', seg([['Automatic', 'auto'], ['On call', 'call'], ['Off', 'off']], s.game.lorries, (v) => { s.game.lorries = v; set(); })),
        h('p', { class: 'note' }, 'Automatic: the next lorry turns up on its own. On call: one comes only when you sound the horn twice. Off: no lorries come to the site.'),
        h('div', { class: 'tog-list' }, toggle('Site jobs', s.game.jobs !== false, (v) => { s.game.jobs = v; set(); }, 'The foreman offers a job at a time, with pay: dig, load the tippers, fell trees, knock a building down'))),
      () => h('div', null,
        field('On-screen controls', seg([['Automatic', 'auto'], ['Always', 'on'], ['Never', 'off']], s.touch.mode, (v) => { s.touch.mode = v; set(); })),
        h('p', { class: 'note' }, 'Automatic shows the touch levers and pedals on phones and tablets and hides them when a controller is used.'),
        range('Control size', s.touch.size, 0.7, 1.4, 0.05, (v) => { s.touch.size = v; set(); }, pct),
        range('Control opacity', s.touch.opacity, 0.3, 1, 0.05, (v) => { s.touch.opacity = v; set(); }, pct)),
    ];
    const tabs = tabbed(['Controls', 'Display', 'Audio', 'Gameplay', 'Touch'], (i) => renders[i]());
    d.foot.append(btn('Reset to defaults', 'small', () => { this.ctx.resetSettings(); this.pop(); this.showSettings(); }), btn('Done', 'primary', () => this.pop(), { 'data-first': '' }));
    d.box.append(tabs.bar, tabs.body, d.foot);
    tabs.set(0);
    this.push({ el: d.el, tabs });
  }

  // ---------------------------------------------------------------- controls help
  showControls() {
    const s = this.ctx.getSettings();
    const d = dialog('Controls');
    const table = (rows) => h('table', { class: 'keys' }, ...rows.map(([k, v]) => h('tr', null, h('td', null, k), h('td', null, v))));
    const renders = [
      () => h('div', null, padDiagram(s.controls.pattern), table(controlHelp(s.controls.pattern).gamepad)),
      () => table(controlHelp(s.controls.pattern).keyboard),
      () => h('div', { class: 'note' },
        h('p', null, 'The two round pads are the joysticks and the two tall sliders between them are the travel pedals. Push a pedal up to drive that track forward, pull it down to reverse. Push both together to drive straight, or push one up and one down to spin on the spot.'),
        h('p', null, 'The small buttons work the dozer blade, the auxiliary hydraulics (thumb, grapple, breaker, auger, magnet), the tiltrotator and the camera. Drag anywhere on the screen to look around the cab.'),
        h('p', null, 'Turn the phone sideways to play.')),
    ];
    const tabs = tabbed(['Gamepad', 'Keyboard & mouse', 'Touch'], (i) => renders[i]());
    const pat = seg([['ISO', 'ISO'], ['SAE', 'SAE']], s.controls.pattern, (v) => { s.controls.pattern = v; this.ctx.setSettings(s); tabs.set(tabs.index); });
    d.head.append(h('div', { class: 'row' }, h('span', { class: 'note' }, 'Pattern'), pat));
    d.foot.append(btn('Done', 'primary', () => this.pop(), { 'data-first': '' }));
    d.box.append(tabs.bar, tabs.body, d.foot);
    tabs.set(this.input.lastDevice === 'touch' ? 2 : this.input.hasGamepad ? 0 : 1);
    this.push({ el: d.el, tabs });
  }
}

// ---------------------------------------------------------------- shared pickers
function liveryPicker(value, onchange) {
  const wrap = h('div', { class: 'swatches' });
  const bs = LIVERIES.map((l) => {
    const b = h('button', { class: 'swatch-btn' + (l.id === value ? ' on' : ''), 'data-f': '', title: l.name },
      h('i', { style: { background: `linear-gradient(135deg, ${hex(l.paint)} 0 62%, ${hex(l.trim)} 62%)` } }), h('span', null, l.name));
    b.addEventListener('click', () => { for (const x of bs) x.classList.remove('on'); b.classList.add('on'); onchange(l.id); });
    return b;
  });
  wrap.append(...bs);
  return wrap;
}

export function fixLoadout(setup) {
  const m = machineById(setup.machine);
  const lo = setup.loadout;
  const o = machineOptions(m);
  if (!o.stick || !STICKS[lo.stick]) lo.stick = 'std';
  if (!o.blade) lo.blade = false;
  if (!o.shoes || !SHOES[lo.shoes]) lo.shoes = 'std';
  if (!o.under || !UNDERS[lo.under]) lo.under = 'tracks';
  if (m.tools) { // wheel loaders, dozers, cranes…: their own implements, no sizes or options
    if (!m.tools.includes(lo.tool)) lo.tool = m.tools[0];
    lo.size = 1; lo.tilt = false; lo.thumb = false;
    return;
  }
  if (lo.tool === 'none') { // the attachment was set down on site: the bare coupler stays bare
    lo.thumb = false;
    if (lo.tilt && !canTilt(m)) lo.tilt = false;
    return;
  }
  if (!toolSizes(lo.tool, m.klass) || !TOOL_TYPES.some((t) => t.id === lo.tool)) { lo.tool = 'bucket'; }
  const sizes = toolSizes(lo.tool, m.klass);
  if (!sizes.includes(lo.size)) lo.size = sizes[Math.min(1, sizes.length - 1)];
  if (lo.tilt && !canTilt(m)) lo.tilt = false;
  if (lo.thumb && (!THUMB_CLASSES.includes(m.klass) || !THUMB_TOOLS.includes(lo.tool))) lo.thumb = false;
  if (!lo.tilt) lo.tiltGrip = false;
  if (lo.tiltGrip) lo.thumb = false;
}

// the options a machine is ordered with (stick, blade, shoes): rebuilt when the machine changes
function machineOptionsBox(setup, onchange) {
  const box = h('div');
  const render = () => {
    box.innerHTML = '';
    const m = machineById(setup.machine), lo = setup.loadout, o = machineOptions(m);
    if (!o.stick && !o.blade && !o.shoes && !o.under) return;
    const opts = h('div', { class: 'tog-list' });
    const wheels = o.under && lo.under === 'wheels';
    if (o.under) opts.append(field('Undercarriage', seg(Object.entries(UNDERS).map(([k, v]) => [v, k]), lo.under || 'tracks', (v) => { lo.under = v; render(); onchange(); })));
    if (o.stick) opts.append(field('Stick', seg(Object.entries(STICKS).map(([k, v]) => [v.name, k]), lo.stick || 'std', (v) => { lo.stick = v; onchange(); })));
    if (o.shoes && !wheels) opts.append(field('Track shoes', seg(Object.entries(SHOES).map(([k, v]) => [v, k]), lo.shoes || 'std', (v) => { lo.shoes = v; onchange(); })));
    if (o.blade && !wheels) opts.append(toggle('Dozer blade', !!lo.blade, (v) => { lo.blade = v; onchange(); }, 'Backfill, level and steady the machine when digging over the blade.'));
    box.append(h('div', { class: 'section-title' }, 'Machine options'), opts,
      h('p', { class: 'note' }, wheels
        ? 'On wheels it runs quickly about the site and on tarmac (3 changes gear). Before digging, lower the blade and the outriggers (R / F): the legs spread and the machine stands firm.'
        : 'A short stick breaks out harder, a long one reaches further. Wide shoes float on soft ground; rubber pads spare the tarmac.'));
  };
  render();
  box.render = render;
  return box;
}

function attachmentPicker(setup, onchange) {
  const wrap = h('div');
  const m = machineById(setup.machine);
  const lo = setup.loadout;
  fixLoadout(setup);
  if (m.tools) {
    const grid = h('div', { class: 'grid tools' });
    const sum = h('div', { class: 'loadout-sum' });
    const cards = m.tools.map((id) => {
      const t = toolTypeById(id);
      const desc = id === 'forks' ? 'Pallet forks on the quick coupler: lift pallets of bricks, blocks and pipes. Mind the load chart.' : t.desc;
      const card = h('div', { class: 'card' + (id === lo.tool ? ' sel' : ''), 'data-f': '' }, h('div', { class: 'ico' }, t.icon), h('h3', null, t.name), h('p', null, desc));
      card.addEventListener('click', () => {
        lo.tool = id;
        for (const c of cards) c.classList.remove('sel');
        card.classList.add('sel');
        sum.innerHTML = '';
        sum.append(h('span', { class: 'note' }, 'Fitted: '), h('b', null, describeLoadout(lo)));
        onchange();
      });
      return card;
    });
    grid.append(...cards);
    sum.append(h('span', { class: 'note' }, 'Fitted: '), h('b', null, describeLoadout(lo)));
    wrap.append(h('div', { class: 'section-title' }, `Implements for the ${m.name}`), grid, sum);
    return wrap;
  }
  const sizeBox = h('div');
  const optBox = h('div', { class: 'tog-list' });
  const sum = h('div', { class: 'loadout-sum' });
  const refresh = () => {
    sizeBox.innerHTML = '';
    const sizes = toolSizes(lo.tool, m.klass);
    if (SIZED.includes(lo.tool) && sizes.length > 1) {
      const lab = lo.tool === 'auger' ? 'Diameter' : 'Width';
      sizeBox.append(field(lab, seg(sizes.map((s) => [`${Math.round(s * 1000)} mm`, s]), lo.size, (v) => { lo.size = v; refresh(); onchange(); })));
    }
    optBox.innerHTML = '';
    if (canTilt(m)) {
      optBox.append(toggle('Tiltrotator', lo.tilt, (v) => { lo.tilt = v; if (!v) lo.tiltGrip = false; refresh(); onchange(); }, 'Tilts the tool ±40° and rotates it all the way round. Works with every attachment.'));
      if (lo.tilt) optBox.append(toggle('Tiltrotator gripper', !!lo.tiltGrip, (v) => { lo.tiltGrip = v; if (v) lo.thumb = false; refresh(); onchange(); }, 'Jaws under the rotator: pick up pipes, kerbs and stones without taking the bucket off. Space closes, N opens.'));
    }
    if (THUMB_CLASSES.includes(m.klass) && THUMB_TOOLS.includes(lo.tool)) {
      optBox.append(toggle('Hydraulic thumb', lo.thumb, (v) => { lo.thumb = v; if (v) lo.tiltGrip = false; refresh(); onchange(); }, 'Pinch rocks, logs and pipes against the bucket.'));
    }
    sum.innerHTML = '';
    sum.append(h('span', { class: 'note' }, 'Fitted: '), h('b', null, describeLoadout(lo)));
  };
  const grid = h('div', { class: 'grid tools' });
  for (const t of TOOL_TYPES) {
    const sizes = toolSizes(t.id, m.klass);
    if (!sizes) continue;
    const card = h('div', { class: 'card' + (t.id === lo.tool ? ' sel' : ''), 'data-f': '' }, h('div', { class: 'ico' }, t.icon), h('h3', null, t.name), h('p', null, t.desc));
    card.addEventListener('click', () => {
      lo.tool = t.id;
      lo.size = sizes[Math.min(1, sizes.length - 1)];
      if (!THUMB_TOOLS.includes(t.id)) lo.thumb = false;
      for (const c of grid.children) c.classList.remove('sel');
      card.classList.add('sel');
      refresh();
      onchange();
    });
    grid.append(card);
  }
  wrap.append(h('div', { class: 'section-title' }, `Attachments for the ${m.name}`), grid, sizeBox, h('div', { class: 'section-title' }, 'Options'), optBox, sum);
  refresh();
  return wrap;
}

export function randomSeed() {
  const a = ['red', 'old', 'deep', 'north', 'stony', 'wet', 'high', 'long', 'broad', 'iron', 'clay', 'mill', 'oak', 'ash', 'fox'];
  const b = ['field', 'ridge', 'lane', 'hollow', 'yard', 'bank', 'moor', 'cross', 'pit', 'brook', 'gate', 'wood', 'hill', 'farm', 'quay'];
  const r = (l) => l[Math.floor(Math.random() * l.length)];
  return `${r(a)}${r(b)}-${Math.floor(Math.random() * 900 + 100)}`;
}

// Xbox-style controller diagram with the excavator functions
function padDiagram(pattern) {
  const iso = pattern !== 'SAE';
  const L = iso ? ['Stick out', 'Stick in', 'Swing left', 'Swing right'] : ['Boom down', 'Boom up', 'Swing left', 'Swing right'];
  const R = iso ? ['Boom down', 'Boom up', 'Curl', 'Dump'] : ['Stick out', 'Stick in', 'Curl', 'Dump'];
  const svg = `
  <svg viewBox="0 0 640 300" class="pad-svg" role="img" aria-label="Controller layout">
    <defs><linearGradient id="pg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a3d40"/><stop offset="1" stop-color="#202224"/></linearGradient></defs>
    <path d="M206 92 C238 80 402 80 434 92 C470 96 494 110 508 150 C526 200 548 248 520 262 C496 274 470 252 446 222 C432 204 414 196 392 196 L248 196 C226 196 208 204 194 222 C170 252 144 274 120 262 C92 248 114 200 132 150 C146 110 170 96 206 92 Z" fill="url(#pg)" stroke="#5c6064" stroke-width="2"/>
    <rect x="186" y="66" width="70" height="16" rx="8" fill="#2a2c2e" stroke="#5c6064"/><rect x="384" y="66" width="70" height="16" rx="8" fill="#2a2c2e" stroke="#5c6064"/>
    <rect x="196" y="44" width="50" height="22" rx="9" fill="#2a2c2e" stroke="#5c6064"/><rect x="394" y="44" width="50" height="22" rx="9" fill="#2a2c2e" stroke="#5c6064"/>
    <circle cx="214" cy="128" r="24" fill="#1a1b1c" stroke="#f2b705" stroke-width="2.5"/><circle cx="214" cy="128" r="12" fill="#4a4d50"/>
    <circle cx="382" cy="176" r="24" fill="#1a1b1c" stroke="#f2b705" stroke-width="2.5"/><circle cx="382" cy="176" r="12" fill="#4a4d50"/>
    <path d="M262 164 h10 v-10 h10 v10 h10 v10 h-10 v10 h-10 v-10 h-10 z" fill="#4a4d50"/>
    <circle cx="430" cy="146" r="9" fill="#3f8f3f"/><circle cx="450" cy="126" r="9" fill="#a23a32"/><circle cx="410" cy="126" r="9" fill="#33609e"/><circle cx="430" cy="106" r="9" fill="#b79a2a"/>
    <circle cx="300" cy="124" r="6" fill="#4a4d50"/><circle cx="340" cy="124" r="6" fill="#4a4d50"/>
    <g font-size="12.5" fill="#eceae4" font-family="system-ui, sans-serif">
      <text x="221" y="38" text-anchor="end">LT · left track fwd</text><text x="419" y="38">RT · right track fwd</text>
      <text x="180" y="78" text-anchor="end">LB · left track rev</text><text x="460" y="78">RB · right track rev</text>
      <text x="16" y="112">Left lever</text><text x="16" y="128" fill="#ffd84a">↑ ${L[0]} · ↓ ${L[1]}</text><text x="16" y="144" fill="#ffd84a">← ${L[2]} · → ${L[3]}</text>
      <line x1="150" y1="128" x2="188" y2="128" stroke="#888"/>
      <text x="470" y="200">Right lever</text><text x="470" y="216" fill="#ffd84a">↑ ${R[0]} · ↓ ${R[1]}</text><text x="470" y="232" fill="#ffd84a">← ${R[2]} · → ${R[3]}</text>
      <line x1="408" y1="186" x2="466" y2="206" stroke="#888"/>
      <text x="236" y="230" text-anchor="middle">D-pad: blade ↑↓ · tilt / offset ←→</text>
      <text x="470" y="100">A close · B open</text><text x="470" y="116">X / Y rotate</text>
      <line x1="458" y1="104" x2="466" y2="102" stroke="#888"/>
      <text x="320" y="282" text-anchor="middle" fill="#a7a49c">View: camera · Menu: pause · L3: horn · R3: coupler</text>
    </g>
  </svg>`;
  return h('div', { class: 'pad-wrap', html: svg });
}
