// Static collision shapes of the site - buildings, cabins, containers, fences, tree trunks and
// boulders - as oriented boxes (rotated about Y) and vertical cylinders in a uniform grid.
// The machine's contact probes query it as spheres; the camera uses the segment test.
const MARGIN = 0.8; // largest probe radius we expect; shapes are filed into every cell they could touch

export class Statics {
  constructor(list = [], cell = 8) {
    this.cell = cell;
    this.items = [];
    this.grid = new Map();
    this.dyn = []; // moving shapes (lorries), checked by every query
    for (const c of list) this.add(c);
  }

  _make(c) {
    const box = c.kind === 'box';
    return box
      ? { box, x: c.x, y: c.y, z: c.z, hx: c.hx, hy: c.hy, hz: c.hz, c: Math.cos(c.ry || 0), s: Math.sin(c.ry || 0), y0: c.y - c.hy, y1: c.y + c.hy, R: Math.hypot(c.hx, c.hz), tag: c.tag || null, ref: c.ref || null, src: c }
      : { box, x: c.x, y: c.y, z: c.z, r: c.r, h: c.h, y0: c.y, y1: c.y + c.h, R: c.r, tag: c.tag || null, ref: c.ref || null, src: c };
  }

  // a shape that is no longer there (a felled tree): it stays filed in the grid but never matches
  disable(it) {
    it.gone = true;
    it.y0 = 1e9; it.y1 = -1e9;
    if (it.src) it.src.gone = true;
  }

  addDynamic(c) {
    const it = this._make(c);
    it.dyn = true;
    this.dyn.push(it);
    return it;
  }

  setDynamicPose(it, x, y, z, ry) {
    it.x = x; it.y = y; it.z = z;
    it.c = Math.cos(ry); it.s = Math.sin(ry);
    if (it.box) { it.y0 = y - it.hy; it.y1 = y + it.hy; } else { it.y0 = y; it.y1 = y + it.h; }
  }

  removeDynamic(it) {
    const i = this.dyn.indexOf(it);
    if (i >= 0) this.dyn.splice(i, 1);
  }

  _key(ix, iz) { return (ix + 32768) * 65536 + (iz + 32768); }

  add(c) {
    const it = this._make(c);
    const idx = this.items.length;
    this.items.push(it);
    const e = it.R + MARGIN, s = this.cell;
    for (let ix = Math.floor((it.x - e) / s); ix <= Math.floor((it.x + e) / s); ix++)
      for (let iz = Math.floor((it.z - e) / s); iz <= Math.floor((it.z + e) / s); iz++) {
        const k = this._key(ix, iz);
        let L = this.grid.get(k);
        if (!L) this.grid.set(k, (L = []));
        L.push(idx);
      }
    return it;
  }

  near(x, z) { return this.grid.get(this._key(Math.floor(x / this.cell), Math.floor(z / this.cell))); }

  // Deepest penetration of a sphere into any shape. Returns the depth (0 = free) and writes the
  // push-out normal (pointing from the shape towards the sphere centre) into `out`. Shapes tagged
  // `skip` are ignored.
  sphere(x, y, z, r, out, skip = null) {
    const L = this.near(x, z), nL = L ? L.length : 0, D = this.dyn;
    // the standing elements of the demolition yard's buildings (turned any way: demolition.js)
    let best = this.fine ? this.fine.sphere(x, y, z, r, out) : 0;
    if (!nL && !D.length) return best;
    for (let n = 0; n < nL + D.length; n++) {
      const c = n < nL ? this.items[L[n]] : D[n - nL];
      if (y + r < c.y0 || y - r > c.y1 || (skip && c.tag === skip)) continue;
      const dx = x - c.x, dz = z - c.z;
      if (dx * dx + dz * dz > (c.R + r) * (c.R + r)) continue;
      let pen = 0, nx = 0, ny = 0, nz = 0;
      if (c.box) {
        // into the box frame
        const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c, ly = y - c.y;
        const qx = lx < -c.hx ? -c.hx : lx > c.hx ? c.hx : lx;
        const qy = ly < -c.hy ? -c.hy : ly > c.hy ? c.hy : ly;
        const qz = lz < -c.hz ? -c.hz : lz > c.hz ? c.hz : lz;
        const ex = lx - qx, ey = ly - qy, ez = lz - qz, d2 = ex * ex + ey * ey + ez * ez;
        let ax, ay, az;
        if (d2 > 1e-10) {
          const d = Math.sqrt(d2);
          if (d >= r) continue;
          pen = r - d;
          ax = ex / d; ay = ey / d; az = ez / d;
        } else {
          // centre inside: leave through the nearest face
          const px = c.hx - Math.abs(lx), py = c.hy - Math.abs(ly), pz = c.hz - Math.abs(lz);
          ax = ay = az = 0;
          if (px <= py && px <= pz) { ax = lx < 0 ? -1 : 1; pen = r + px; }
          else if (py <= pz) { ay = ly < 0 ? -1 : 1; pen = r + py; }
          else { az = lz < 0 ? -1 : 1; pen = r + pz; }
        }
        // back to world
        nx = ax * c.c + az * c.s; ny = ay; nz = -ax * c.s + az * c.c;
      } else {
        const dr = Math.sqrt(dx * dx + dz * dz);
        const rx = dr > 1e-6 ? dx / dr : 1, rz = dr > 1e-6 ? dz / dr : 0;
        if (y > c.y1 || y < c.y0) {
          // above the top / below the bottom: nearest point on the cap disc
          const cr = Math.min(dr, c.r), cy = y > c.y1 ? c.y1 : c.y0;
          const ex = dx - rx * cr, ey = y - cy, ez = dz - rz * cr;
          const d = Math.sqrt(ex * ex + ey * ey + ez * ez);
          if (d >= r || d < 1e-6) continue;
          pen = r - d; nx = ex / d; ny = ey / d; nz = ez / d;
        } else {
          if (dr >= c.r + r) continue;
          pen = c.r + r - dr;
          // deep inside near the top: push up instead
          const up = c.y1 - y;
          if (dr < c.r && up < pen) { pen = up + r; nx = 0; ny = 1; nz = 0; } else { nx = rx; ny = 0; nz = rz; }
        }
      }
      if (pen > best) { best = pen; out.x = nx; out.y = ny; out.z = nz; out.item = c; }
    }
    return best;
  }

  // Is a point inside any shape (with a margin)? Used for keeping things like the free camera out.
  inside(x, y, z, m = 0, dyn = true, thin = 0) {
    if (this.fine && this.fine.inside(x, y, z, m, thin)) return true;
    const L = this.near(x, z), nL = L ? L.length : 0, D = dyn ? this.dyn : [];
    for (let n = 0; n < nL + D.length; n++) {
      const c = n < nL ? this.items[L[n]] : D[n - nL];
      if (y < c.y0 - m || y > c.y1 + m) continue;
      if (thin && (c.box ? Math.max(c.hx, c.hz) : c.r) < thin) continue;
      const dx = x - c.x, dz = z - c.z;
      if (c.box) {
        if (Math.abs(dx * c.c - dz * c.s) < c.hx + m && Math.abs(dx * c.s + dz * c.c) < c.hz + m) return true;
      } else if (dx * dx + dz * dz < (c.r + m) * (c.r + m)) return true;
    }
    return false;
  }

  // Fraction [0..1] along the segment a->b before it enters a shape (1 = clear). Marched in steps.
  segment(ax, ay, az, bx, by, bz, m = 0.25, thin = 0) {
    const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const n = Math.max(2, Math.ceil(len / 0.25));
    for (let i = 1; i <= n; i++) {
      const f = i / n;
      if (this.inside(ax + dx * f, ay + dy * f, az + dz * f, m, true, thin)) return (i - 1) / n;
    }
    return 1;
  }
}
