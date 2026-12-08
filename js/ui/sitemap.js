// Site map: a top-down plan of the whole site drawn from the live heightfield. Hill shading and
// 1 m contours, water, exposed rock, dug and dumped ground, buildings, trees, loose objects and
// the machine with its reach. A cut & fill view colours every point by how far it has been dug
// down or built up from the original ground, like a machine-control screen.
import { h } from './menu.js';
import { speciesOf } from '../world/trees.js';

const RES = 512; // map pixels per side (2 terrain cells per pixel)

const SURFACE = {
  grass: [0.36, 0.47, 0.22], gravel: [0.56, 0.54, 0.5], forest: [0.26, 0.33, 0.18],
  snow: [0.92, 0.93, 0.96], sand: [0.84, 0.69, 0.48],
};

export class SiteMap {
  constructor(root, game) {
    this.game = game;
    this.mode = 'terrain';
    this.isOpen = false;
    this.rendered = false;
    this._t = 0;
    const mk = () => { const c = document.createElement('canvas'); c.width = RES; c.height = RES; return c; };
    this.base = mk();
    this.stat = mk();
    this.dyn = mk();
    this.bctx = this.base.getContext('2d');
    this.img = this.bctx.createImageData(RES, RES);
    const modeSeg = h('div', { class: 'seg' });
    const mb = [['Terrain', 'terrain'], ['Cut & fill', 'cutfill']].map(([label, v]) => {
      const b = h('button', { class: v === this.mode ? 'on' : '' }, label);
      b.addEventListener('click', () => {
        this.mode = v;
        for (const x of mb) x.classList.toggle('on', x === b);
        this.legend.innerHTML = this._legendHtml();
        this.renderAll();
      });
      return b;
    });
    modeSeg.append(...mb);
    this.closeBtn = h('button', { class: 'btn small', onclick: () => this.close() }, 'Close ✕');
    this.info = h('div', { class: 'map-info' });
    this.legend = h('div', { class: 'map-legend' });
    this.legend.innerHTML = this._legendHtml();
    const stack = h('div', { class: 'map-stack' }, this.base, this.stat, this.dyn);
    this.el = h('div', { class: 'sitemap hidden' },
      h('div', { class: 'map-panel panel' },
        h('div', { class: 'map-head' }, h('b', null, `${game.mapDef.icon} ${game.mapDef.name}`), modeSeg, this.closeBtn),
        stack,
        h('div', { class: 'map-foot' }, this.legend, this.info)));
    root.appendChild(this.el);
    this.dirty = game.terrain.subscribe();
    this.onClose = null;
  }

  get open() { return this.isOpen; }

  toggle() { if (this.isOpen) this.close(); else this.show(); }

  show(onClose = null) {
    this.onClose = onClose;
    this.isOpen = true;
    this.el.classList.remove('hidden');
    if (!this.rendered) { this.renderAll(); this._drawStatic(); }
    else if (this.game.trees && this._treesV !== this.game.trees.version) this._drawStatic();
    if (this.game.trees) this._treesV = this.game.trees.version;
    else this._renderDirty();
    this._drawDynamic();
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.el.classList.add('hidden');
    const cb = this.onClose;
    this.onClose = null;
    if (cb) cb();
  }

  update(dt) {
    if (!this.isOpen) return;
    this._t += dt;
    if (this._t > 0.4) { this._t = 0; this._renderDirty(); }
    this._drawDynamic();
  }

  // ------------------------------------------------------------------ terrain layer
  renderAll() {
    this.dirty.clear();
    this._renderRect(0, 0, RES, RES);
    this.rendered = true;
  }

  _renderDirty() {
    if (!this.dirty.size) return;
    const T = this.game.terrain, n = T.chunksPerSide, cpx = T.chunk / 2;
    for (const key of this.dirty) {
      const ci = key % n, cj = (key / n) | 0;
      this._renderRect(ci * cpx, cj * cpx, ci * cpx + cpx, cj * cpx + cpx);
    }
    this.dirty.clear();
  }

  _renderRect(px0, py0, px1, py1) {
    const T = this.game.terrain, N = T.N, W = N + 1, H = T.h, H0 = T.h0, R = T.rock, L = T.loose, C = T.crust, D = T.dist;
    const pal = this.game.mapDef.palette, wl = T.waterLevel, top = T.strata.topsoil;
    const surf = SURFACE[pal.surface] || pal[pal.surface] || SURFACE.grass;
    const dirt = pal.topsoil === 'sand' ? pal.sand : pal.dirt, clay = pal.clay || dirt, rock = pal.rock, dark = pal.dirtDark || dirt;
    const conc = pal.concrete || [0.6, 0.6, 0.58];
    const d = this.img.data, cut = this.mode === 'cutfill';
    const step = N / RES, inv = 1 / (2 * step * T.cell);
    // light from the north-west
    const lx = -0.55, ly = 0.75, lz = -0.55, ll = Math.hypot(lx, ly, lz);
    for (let py = py0; py < py1; py++) {
      const j = Math.min(N, py * step);
      const jm = Math.max(0, j - step), jp = Math.min(N, j + step);
      for (let px = px0; px < px1; px++) {
        const i = Math.min(N, px * step);
        const k = j * W + i;
        const hh = H[k];
        const im = Math.max(0, i - step), ip = Math.min(N, i + step);
        const dx = (H[j * W + ip] - H[j * W + im]) * inv, dz = (H[jp * W + i] - H[jm * W + i]) * inv;
        const nl = Math.hypot(dx, 1, dz);
        let shade = 0.38 + 0.8 * ((-dx * lx + ly - dz * lz) / (nl * ll));
        shade = Math.max(0.3, Math.min(1.25, shade));
        let r, g, b;
        const dd = hh - H0[k];
        if (cut) {
          const grey = 0.55;
          if (dd < -0.04) { const f = Math.min(1, -dd / 2.5); r = grey + (0.86 - grey) * f; g = grey * (1 - f * 0.65); b = grey * (1 - f * 0.7); }
          else if (dd > 0.04) { const f = Math.min(1, dd / 2.5); r = grey * (1 - f * 0.7); g = grey + (0.62 - grey) * f; b = grey + (0.95 - grey) * f; }
          else { r = g = b = grey; }
        } else if (hh < wl) {
          const f = Math.min(1, (wl - hh) / 2.5);
          r = 0.2 - f * 0.08; g = 0.36 - f * 0.12; b = 0.44 - f * 0.08;
          shade = 0.85 + shade * 0.15;
        } else {
          [r, g, b] = surf;
          const dist = D[k] / 255;
          if (C[k] > 0.02 && dist < 0.3) { [r, g, b] = conc; }
          if (dist > 0.1) {
            const src = H0[k] - hh > top ? clay : dirt;
            const f = Math.min(1, dist * 1.4);
            r += (src[0] - r) * f; g += (src[1] - g) * f; b += (src[2] - b) * f;
          }
          if (L[k] > 0.05) {
            const f = Math.min(1, L[k] / 0.4) * 0.8;
            r += (dark[0] - r) * f; g += (dark[1] - g) * f; b += (dark[2] - b) * f;
          }
          if (hh - R[k] < 0.08) { [r, g, b] = rock; }
        }
        // contours: thin every metre, darker every five
        const c0 = Math.floor(hh);
        const hr = H[j * W + ip], hd = H[jp * W + i];
        if (Math.floor(hr) !== c0 || Math.floor(hd) !== c0) {
          const five = Math.floor(hh / 5) !== Math.floor(hr / 5) || Math.floor(hh / 5) !== Math.floor(hd / 5);
          shade *= five ? 0.58 : 0.8;
        }
        const o = (py * RES + px) * 4;
        d[o] = Math.min(255, r * shade * 255);
        d[o + 1] = Math.min(255, g * shade * 255);
        d[o + 2] = Math.min(255, b * shade * 255);
        d[o + 3] = 255;
      }
    }
    this.bctx.putImageData(this.img, 0, 0, px0, py0, px1 - px0, py1 - py0);
  }

  // world (x, z) -> map pixels
  _m(x, z) {
    const T = this.game.terrain, s = RES / T.size;
    return [(x + T.half) * s, (z + T.half) * s];
  }

  // ------------------------------------------------------------------ buildings and trees (drawn once)
  _drawStatic() {
    const ctx = this.stat.getContext('2d'), T = this.game.terrain, s = RES / T.size;
    ctx.clearRect(0, 0, RES, RES);
    for (const c of this.game.scenery.colliders) {
      if (c.gone || !T.inside(c.x, c.z)) continue;
      const [x, y] = this._m(c.x, c.z);
      if (c.kind === 'box') {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(-(c.ry || 0));
        ctx.fillStyle = c.hy * 2 > 3 ? 'rgba(52, 54, 58, 0.92)' : 'rgba(70, 72, 76, 0.85)';
        const w = Math.max(1.2, c.hx * 2 * s), hgt = Math.max(1.2, c.hz * 2 * s);
        ctx.fillRect(-w / 2, -hgt / 2, w, hgt);
        ctx.strokeStyle = 'rgba(255,255,255,0.25)';
        ctx.lineWidth = 0.6;
        ctx.strokeRect(-w / 2, -hgt / 2, w, hgt);
        ctx.restore();
      } else if (c.stump != null) {
        // a tree cut down to its stump
        ctx.fillStyle = 'rgba(122, 90, 56, 0.95)';
        ctx.beginPath(); ctx.arc(x, y, Math.max(1.2, c.r * 1.2 * s), 0, Math.PI * 2); ctx.fill();
      } else if (c.tag === 'tree' || c.r < 0.5) {
        // tree
        ctx.fillStyle = 'rgba(30, 62, 26, 0.75)';
        ctx.beginPath(); ctx.arc(x, y, Math.max(1.6, 2.2 * s), 0, Math.PI * 2); ctx.fill();
      } else {
        ctx.fillStyle = 'rgba(90, 88, 84, 0.9)';
        ctx.beginPath(); ctx.arc(x, y, Math.max(1.2, c.r * s), 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  // ------------------------------------------------------------------ objects and machine (every frame while open)
  _drawDynamic() {
    const g = this.game, ctx = this.dyn.getContext('2d'), T = g.terrain, s = RES / T.size;
    ctx.clearRect(0, 0, RES, RES);
    // site road and the tipper
    const tsys = g.trucks;
    if (tsys && tsys.route) {
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.setLineDash([2, 5]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      tsys.route.forEach((p, i) => { const [x, y] = this._m(p.x, p.z); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // a pegged-out job: its outline in marking orange
    const jb = g.jobs && g.jobs.enabled && g.jobs.job;
    if (jb && jb.k === 'grade') {
      const c = Math.cos(jb.ry), sn = Math.sin(jb.ry);
      ctx.strokeStyle = '#ff5a1f';
      ctx.lineWidth = 2;
      ctx.beginPath();
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b], i) => {
        const [px, py] = this._m(jb.x + a * jb.hx * c + b * jb.hz * sn, jb.z - a * jb.hx * sn + b * jb.hz * c);
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      });
      ctx.closePath();
      ctx.stroke();
    }
    const trk = tsys && tsys.truck;
    if (trk) {
      const Tt = trk.T, [tx0, ty0] = this._m(trk.x, trk.z);
      ctx.save();
      ctx.translate(tx0, ty0);
      ctx.rotate(-trk.th);
      const hw = (Tt.body.w / 2) * s;
      ctx.fillStyle = '#d8dde2';
      ctx.strokeStyle = '#111';
      ctx.lineWidth = 1;
      ctx.fillRect(-hw, Tt.bumperZ * s, hw * 2, (Tt.rearZ - Tt.bumperZ) * s);
      ctx.strokeRect(-hw, Tt.bumperZ * s, hw * 2, (Tt.rearZ - Tt.bumperZ) * s);
      ctx.fillStyle = '#4b6a8a';
      ctx.fillRect(-hw, Tt.bumperZ * s, hw * 2, (Tt.cab.z1 - Tt.bumperZ) * s);
      ctx.restore();
    }
    for (const it of g.props.items) {
      if (it.gone) continue;
      const p = it.prop.body.translation(), def = it.def, k = def.key || '';
      const [x, y] = this._m(p.x, p.z);
      ctx.fillStyle = def.steel ? '#9fb4c8' : def.rock ? '#b9b2a6' : /^(pallet|log|sleeper)/.test(k) ? '#c9a26b' : /^(cone|barrier|jersey)/.test(k) ? '#ff7a2f' : '#e8d27a';
      ctx.fillRect(x - 1.3, y - 1.3, 2.6, 2.6);
    }
    // felled trees and cut lengths: the stem end to end, the crown, the root plate
    if (g.trees) {
      ctx.lineCap = 'round';
      for (const f of g.trees.fallen) {
        const b = f.prop.body, p = b.translation(), q = b.rotation(), T = f.T, sg = f.seg;
        // the stem's axis: the body's local Y in the world (the body sits on the stem at height a)
        const ax = 2 * (q.x * q.y - q.w * q.z), az = 2 * (q.y * q.z + q.w * q.x);
        const L = (sg.crown ? T.H * 0.85 : sg.b) - sg.a;
        const [x0, y0] = this._m(p.x, p.z), [x1, y1] = this._m(p.x + ax * L, p.z + az * L);
        if (sg.crown) {
          const c0 = Math.max(0, T.H * (T.kind === 'log' ? 1 : speciesOf(T.kind).crown[0] + 0.05) - sg.a) / L;
          ctx.strokeStyle = 'rgba(46, 84, 38, 0.9)';
          ctx.lineWidth = Math.max(2.5, T.H * 0.16 * s);
          ctx.beginPath(); ctx.moveTo(x0 + (x1 - x0) * c0, y0 + (y1 - y0) * c0); ctx.lineTo(x1, y1); ctx.stroke();
        }
        ctx.strokeStyle = '#a07a4c';
        ctx.lineWidth = Math.max(1.5, f.prop.def.roll ? f.prop.def.roll.r * 2 * s : T.r * 2 * s);
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        if (sg.plate) {
          ctx.fillStyle = '#5a4630';
          ctx.beginPath(); ctx.arc(x0, y0, Math.max(1.5, T.rr * 0.7 * s), 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.lineCap = 'butt';
    }
    // spare attachments lying about, for the quick coupler
    if (g.yard) {
      ctx.fillStyle = '#f08a24';
      ctx.strokeStyle = '#111';
      ctx.lineWidth = 1;
      for (const it of g.yard.items) {
        const b = it.box, [x, y] = this._m(b ? b.x : it.pos.x, b ? b.z : it.pos.z);
        const hx = Math.max(1.8, (b ? b.hx : 0.5) * s), hz = Math.max(1.8, (b ? b.hz : 0.5) * s);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(-(b ? b.ry : 0));
        ctx.fillRect(-hx, -hz, hx * 2, hz * 2);
        ctx.strokeRect(-hx, -hz, hx * 2, hz * 2);
        ctx.restore();
      }
    }
    // fuel bowsers and tanks
    ctx.font = `${Math.round(Math.max(12, Math.min(18, s * 3.2)))}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const f of g.scenery.fuelPoints || []) {
      const [x, y] = this._m(f.x, f.z), r = Math.max(8.5, (f.r + 3) * s * 0.5);
      ctx.fillStyle = 'rgba(40, 140, 70, 0.85)';
      ctx.strokeStyle = '#111';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.fillText('⛽', x, y + 1);
    }
    // demolition: each building's footprint, filled by how much of it still stands, and the skips
    // filled by how much is in them
    const D = g.demo;
    if (D) {
      ctx.font = '11px system-ui, sans-serif';
      for (const pl of D.plots) {
        if (pl.retired) continue;
        const d = pl.d, [x, y] = this._m(d.x, d.z), hx = pl.P.hx * s, hz = pl.P.hz * s, f = Math.max(0, Math.min(1, pl.left));
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(-(d.ry || 0));
        ctx.fillStyle = 'rgba(58, 60, 64, 0.6)';
        ctx.fillRect(-hx, -hz, hx * 2, hz * 2);
        ctx.fillStyle = pl.done ? 'rgba(80, 160, 90, 0.85)' : 'rgba(178, 94, 62, 0.9)';
        ctx.fillRect(-hx, hz - hz * 2 * (pl.done ? 1 : f), hx * 2, hz * 2 * (pl.done ? 1 : f));
        ctx.strokeStyle = '#111';
        ctx.lineWidth = 1;
        ctx.strokeRect(-hx, -hz, hx * 2, hz * 2);
        ctx.restore();
        ctx.fillStyle = '#fff';
        ctx.fillText(pl.done ? '✓' : `${Math.round(f * 100)}%`, x, y);
      }
      for (const sk of D.skips) {
        const [x, y] = this._m(sk.x, sk.z), hw = Math.max(2.5, (sk.W / 2) * s), hl = Math.max(4, (sk.L / 2) * s), f = Math.min(1, sk.kg / sk.cap);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(-(sk.d.ry || 0));
        ctx.fillStyle = 'rgba(20, 20, 20, 0.7)';
        ctx.fillRect(-hw, -hl, hw * 2, hl * 2);
        ctx.fillStyle = '#' + sk.col.toString(16).padStart(6, '0');
        ctx.fillRect(-hw, hl - hl * 2 * f, hw * 2, hl * 2 * f);
        ctx.strokeStyle = '#' + sk.col.toString(16).padStart(6, '0');
        ctx.strokeRect(-hw, -hl, hw * 2, hl * 2);
        ctx.restore();
        ctx.fillStyle = '#fff';
        ctx.fillText(sk.cat[0].toUpperCase(), x, y - hl - 7);
      }
    }
    const ex = g.ex, P = ex.p, yaw = ex.yaw, sw = ex.q.swing;
    const [mx, my] = this._m(P.x, P.z);
    const spec = ex.spec, Tr = spec.track;
    // reach circle
    const reach = (spec.boom.len + spec.stick.len) * 1.05 + 0.6 * spec.s;
    ctx.strokeStyle = 'rgba(242, 183, 5, 0.55)';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(mx, my, reach * s, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.save();
    ctx.translate(mx, my);
    // yaw: machine forward is -Z (map up) at yaw 0, positive yaw turns to the left (counter-clockwise from above)
    ctx.rotate(-yaw);
    ctx.fillStyle = '#222';
    const tw = Math.max(2, Tr.shoe * s), tl = Math.max(5, Tr.length * s), gx = (Tr.gauge / 2) * s;
    ctx.fillRect(-gx - tw / 2, -tl / 2, tw, tl);
    ctx.fillRect(gx - tw / 2, -tl / 2, tw, tl);
    ctx.rotate(-sw);
    const hr = Math.max(3.5, 1.4 * spec.s * s);
    ctx.fillStyle = '#f2b705';
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(0, 0, hr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // boom towards the tool
    const tip = ex.rig.toolTipWorld(this._v || (this._v = ex.p.clone()));
    ctx.restore();
    const [tx, ty] = this._m(tip.x, tip.z);
    ctx.strokeStyle = '#f2b705';
    ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(mx, my); ctx.lineTo(tx, ty); ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(tx, ty, 2.2, 0, Math.PI * 2); ctx.fill();
    // compass
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.beginPath(); ctx.arc(RES - 22, 22, 15, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('N', RES - 22, 23);
    // scale bar: 20 m
    const bar = 20 * s;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(10, RES - 26, bar + 46, 18);
    ctx.fillStyle = '#fff';
    ctx.fillRect(16, RES - 19, bar, 4);
    ctx.textAlign = 'left';
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText('20 m', 20 + bar, RES - 17);
    // info line
    const st = T.stats, gh = T.heightAt(P.x, P.z);
    let txt = `Machine at ${P.x.toFixed(0)}, ${P.z.toFixed(0)} · ground ${gh.toFixed(1)} m · dug ${st.dug.toFixed(1)} m³ · placed ${st.dumped.toFixed(1)} m³`;
    if (D) { const tot = Object.values(D.stats.kg).reduce((a, b) => a + b, 0); txt += ` · skipped ${(tot / 1000).toFixed(1)} t (${D.stats.sorted} sorted, ${D.stats.wrong} wrong) · ${D.stats.cleared} cleared`; }
    if (this.info.textContent !== txt) this.info.textContent = txt;
  }

  _legendHtml() {
    if (this.mode === 'cutfill') return '<span class="lg-cf"><i></i></span><small>cut 2.5 m</small><small>0</small><small>fill 2.5 m</small>';
    return '<span><i style="background:#f2b705"></i>machine</span><span><i style="background:#d8dde2"></i>tipper</span><span><i style="background:#e8d27a"></i>objects</span><span><i style="background:#f08a24"></i>spare tools</span><span><i style="background:#288c46"></i>fuel</span><span><i style="background:#3a3c40"></i>buildings</span>' + (this.game.demo ? '<span><i style="background:#b25e3e"></i>to demolish</span><span><i style="background:#c9a227"></i>skips</span>' : '') + '<span><i style="background:#2d4a28"></i>trees</span><span><i class="dash"></i>reach</span>';
  }

  dispose() {
    this.game.terrain.unsubscribe(this.dirty);
    this.el.remove();
  }
}
