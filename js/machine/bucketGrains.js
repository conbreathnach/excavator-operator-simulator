// What is in a bucket, as grains: no level is worked out for the load. Like the grains a bucket
// carries in Dirt Town, every grain rests on the bucket's shell and on the grains under it, and
// friction lets the load stand in a heap at its own slope. Grains that get out over the mouth spill,
// unless the ground is there (a bucket in the bank: the uncut soil in front holds them in).
// Kept cheap: the bucket is the same all across its width, so the grains live in its side profile
// (2D, a few hundred discs, position-based dynamics), and only the free surface is drawn.
//
// Coordinates are the bucket profile's (u, v): tool-local point = (x, v, -u).
import * as THREE from 'three';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const VMAX = 3.5; // m/s, a grain against the bucket

export class BucketGrains {
  // interior: the inside profile [[u, v], ...]; mouth: its two open corners; capacity: struck m3
  constructor(interior, mouth, capacity, grainMul = 1) {
    const poly = interior.map((p) => [p[0], p[1]]);
    const n = poly.length;
    let a2 = 0, cu = 0, cv = 0;
    for (let i = 0; i < n; i++) {
      const p = poly[i], q = poly[(i + 1) % n];
      a2 += p[0] * q[1] - q[0] * p[1];
      cu += p[0]; cv += p[1];
    }
    this.poly = poly;
    this.ctr = [cu / n, cv / n];
    const A = Math.abs(a2) / 2, ccw = a2 > 0;
    // grains enough to fill it struck: their size follows from that
    this.N = clamp(Math.round(140 * grainMul), 60, 600);
    this.r = Math.sqrt((0.8 * A) / (Math.PI * this.N));
    this.vg = capacity / this.N; // m3 of load each grain stands for
    // the open edge: the one joining the mouth corners (the last edge if they aren't found)
    const same = (p, m) => Math.hypot(p[0] - m[0], p[1] - m[1]) < 1e-4;
    let i0 = poly.findIndex((p) => same(p, mouth[0])), i1 = poly.findIndex((p) => same(p, mouth[1]));
    let open = n - 1; // edge index k joins k -> k+1
    if (i0 >= 0 && i1 >= 0) open = (i0 + 1) % n === i1 ? i0 : (i1 + 1) % n === i0 ? i1 : n - 1;
    this.walls = [];
    for (let k = 0; k < n; k++) {
      if (k === open) continue;
      const p = poly[k], q = poly[(k + 1) % n];
      const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy);
      if (L < 1e-6) continue;
      const nx = ccw ? -dy / L : dy / L, ny = ccw ? dx / L : -dx / L; // inward
      this.walls.push([p[0], p[1], q[0], q[1], nx, ny, dx / L, dy / L, L]);
    }
    // the mouth line and its outward normal
    const m0 = mouth[0], m1 = mouth[1];
    let mx = -(m1[1] - m0[1]), my = m1[0] - m0[0];
    const ml = Math.hypot(mx, my) || 1;
    mx /= ml; my /= ml;
    if ((m0[0] - this.ctr[0]) * mx + (m0[1] - this.ctr[1]) * my < 0) { mx = -mx; my = -my; }
    this.m0 = m0; this.m1 = m1; this.mn = [mx, my]; this.mouthW = ml;
    // where the grains may be (the bucket and a heap over its mouth), for the neighbour grid
    let u0 = 1e9, v0 = 1e9, u1 = -1e9, v1 = -1e9;
    for (const p of poly) { u0 = Math.min(u0, p[0]); v0 = Math.min(v0, p[1]); u1 = Math.max(u1, p[0]); v1 = Math.max(v1, p[1]); }
    const pad = 0.6 * ml;
    this.box = [u0 - pad, v0 - pad, u1 + pad, v1 + pad];
    this.hc = 2 * this.r;
    this.gw = Math.ceil((this.box[2] - this.box[0]) / this.hc) + 1;
    this.gh = Math.ceil((this.box[3] - this.box[1]) / this.hc) + 1;
    this.head = new Int32Array(this.gw * this.gh);
    // the shell doesn't move in its own frame: each cell keeps the walls near enough to touch a
    // grain in it, so a grain only looks at those
    const near = [];
    const reach = 0.71 * this.hc + 3 * this.r;
    for (let cj = 0; cj < this.gh; cj++)
      for (let ci = 0; ci < this.gw; ci++) {
        const cx = this.box[0] + (ci + 0.5) * this.hc, cy = this.box[1] + (cj + 0.5) * this.hc;
        const list = [];
        for (let w = 0; w < this.walls.length; w++) {
          const e = this.walls[w];
          const t = clamp((cx - e[0]) * e[6] + (cy - e[1]) * e[7], 0, e[8]);
          const dx = cx - e[0] - e[6] * t, dy = cy - e[1] - e[7] * t;
          if (dx * dx + dy * dy < reach * reach) list.push(w);
        }
        near.push(list);
      }
    this.wStart = new Int32Array(near.length + 1);
    let tot = 0;
    for (let c = 0; c < near.length; c++) { this.wStart[c] = tot; tot += near[c].length; }
    this.wStart[near.length] = tot;
    this.wIdx = new Int32Array(tot);
    tot = 0;
    for (const l of near) for (const w of l) this.wIdx[tot++] = w;
    this.wf = new Float64Array(this.walls.length * 9);
    this.walls.forEach((e, w) => { for (let k = 0; k < 9; k++) this.wf[w * 9 + k] = e[k]; });
    const M = Math.round(this.N * 1.8);
    this.max = M;
    this.next = new Int32Array(M);
    this.x = new Float32Array(M); this.y = new Float32Array(M);
    this.px = new Float32Array(M); this.py = new Float32Array(M);
    this.vx = new Float32Array(M); this.vy = new Float32Array(M);
    this.n = 0;
    this.exits = []; // [u, v, vu, vv] of grains that got out this step
  }

  // is (u, v) inside the bucket's profile?
  inside(u, v) {
    const p = this.poly;
    let c = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      if ((p[i][1] > v) !== (p[j][1] > v) && u < ((p[j][0] - p[i][0]) * (v - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
    }
    return c;
  }
  // signed distance past the mouth line (positive: outside, beyond the opening)
  past(u, v) { return (u - this.m0[0]) * this.mn[0] + (v - this.m0[1]) * this.mn[1]; }

  // new grains come in over the cutting edge (at `at`), heading in towards the back of the bucket
  spawn(k, at, speed = 0.8) {
    const r = this.r;
    let du = this.ctr[0] - at[0], dv = this.ctr[1] - at[1];
    const l = Math.hypot(du, dv) || 1;
    du /= l; dv /= l;
    // along the mouth, away from the edge they come in over
    const far = Math.hypot(this.m0[0] - at[0], this.m0[1] - at[1]) > Math.hypot(this.m1[0] - at[0], this.m1[1] - at[1]) ? this.m0 : this.m1;
    const au = (far[0] - at[0]) / this.mouthW, av = (far[1] - at[1]) / this.mouthW;
    for (let c = 0; c < k && this.n < this.max; c++) {
      // a few tries for a spot clear of the grains already there: dropped on top of each other they
      // would fly apart
      let bu = 0, bv = 0, bo = 1e9;
      for (let tr = 0; tr < 6; tr++) {
        const a = Math.random() * 0.45 * this.mouthW, d = r * (1.3 + 2.5 * Math.random());
        const u = at[0] + au * a + du * d, v = at[1] + av * a + dv * d;
        let ov = 0;
        for (let q = 0; q < this.n; q++) {
          const ex = this.x[q] - u, ey = this.y[q] - v, e2 = ex * ex + ey * ey;
          if (e2 < 4 * r * r) ov += 2 * r - Math.sqrt(e2);
        }
        if (ov < bo) { bo = ov; bu = u; bv = v; }
        if (ov === 0) break;
      }
      const i = this.n++;
      this.x[i] = this.px[i] = bu;
      this.y[i] = this.py[i] = bv;
      this.vx[i] = du * speed; this.vy[i] = dv * speed;
    }
  }

  // take k grains off the top (along `up`): the load went some other way (dumped in a truck, a sieve)
  removeTop(k, upu, upv) {
    for (let c = 0; c < k && this.n > 0; c++) {
      let best = 0, bh = -1e9;
      for (let i = 0; i < this.n; i++) { const h = this.x[i] * upu + this.y[i] * upv; if (h > bh) { bh = h; best = i; } }
      this._kill(best);
    }
  }

  clear() { this.n = 0; }

  _kill(i) {
    const l = --this.n;
    if (i === l) return;
    this.x[i] = this.x[l]; this.y[i] = this.y[l]; this.px[i] = this.px[l]; this.py[i] = this.py[l];
    this.vx[i] = this.vx[l]; this.vy[i] = this.vy[l];
  }

  // where along the mouth (0 at m0 .. 1 at m1) a point lies
  along(u, v) {
    const du = this.m1[0] - this.m0[0], dv = this.m1[1] - this.m0[1];
    return ((u - this.m0[0]) * du + (v - this.m0[1]) * dv) / (this.mouthW * this.mouthW);
  }

  // g: gravity (and the bucket's own acceleration, reversed) in the profile plane, m/s2
  // mu: friction (0.3 dry sand .. 0.9 sticky clay); shake 0..1
  // blk: samples along the mouth, m0 to m1: 1 where uncut ground stands just outside it
  step(dt, gu, gv, mu, shake, blk) {
    const n0 = this.n;
    this.exits.length = 0;
    if (!n0) return;
    const ns = 3, h = Math.min(dt, 1 / 30) / ns, r = this.r, d2 = 2 * r, dd = d2 * d2;
    const X = this.x, Y = this.y, PX = this.px, PY = this.py, VX = this.vx, VY = this.vy;
    const [bu0, bv0] = this.box, hc = this.hc, gw = this.gw, gh = this.gh, head = this.head, next = this.next;
    const mn0 = this.mn[0], mn1 = this.mn[1], m0u = this.m0[0], m0v = this.m0[1];
    const WF = this.wf, wS = this.wStart, wI = this.wIdx, nb = blk.length;
    let anyBlk = false;
    for (let k = 0; k < nb; k++) if (blk[k]) anyBlk = true;
    const tu = this.m1[0] - m0u, tv = this.m1[1] - m0v, iL2 = 1 / (this.mouthW * this.mouthW);
    const muS = mu * (1 - 0.85 * shake), muK = muS * 0.7;
    for (let s = 0; s < ns; s++) {
      const n = this.n;
      for (let i = 0; i < n; i++) {
        PX[i] = X[i]; PY[i] = Y[i];
        VX[i] += gu * h; VY[i] += gv * h;
        if (shake > 0.02) { VX[i] += (Math.random() - 0.5) * shake * 40 * h; VY[i] += (Math.random() - 0.5) * shake * 40 * h; }
        X[i] += VX[i] * h; Y[i] += VY[i] * h;
      }
      // neighbour grid
      head.fill(-1);
      for (let i = 0; i < n; i++) {
        const ci = clamp(((X[i] - bu0) / hc) | 0, 0, gw - 1), cj = clamp(((Y[i] - bv0) / hc) | 0, 0, gh - 1);
        const c = cj * gw + ci;
        next[i] = head[c]; head[c] = i;
      }
      for (let it = 0; it < 3; it++) {
        // grain on grain: push apart, and friction against sliding over each other
        for (let i = 0; i < n; i++) {
          const ci = clamp(((X[i] - bu0) / hc) | 0, 0, gw - 1), cj = clamp(((Y[i] - bv0) / hc) | 0, 0, gh - 1);
          for (let oj = -1; oj <= 1; oj++) {
            const jj = cj + oj;
            if (jj < 0 || jj >= gh) continue;
            for (let oi = -1; oi <= 1; oi++) {
              const ii = ci + oi;
              if (ii < 0 || ii >= gw) continue;
              for (let j = head[jj * gw + ii]; j >= 0; j = next[j]) {
                if (j <= i) continue;
                const dx = X[j] - X[i], dy = Y[j] - Y[i], q = dx * dx + dy * dy;
                if (q >= dd || q < 1e-12) continue;
                const d = Math.sqrt(q), nx = dx / d, ny = dy / d, pen = d2 - d;
                X[i] -= nx * pen * 0.5; Y[i] -= ny * pen * 0.5;
                X[j] += nx * pen * 0.5; Y[j] += ny * pen * 0.5;
                // relative slide this substep, along the contact
                const tx = -ny, ty = nx;
                const rel = (X[i] - PX[i] - (X[j] - PX[j])) * tx + (Y[i] - PY[i] - (Y[j] - PY[j])) * ty;
                const lim = muS * pen;
                const corr = Math.abs(rel) < lim ? rel : Math.sign(rel) * muK * pen;
                X[i] -= tx * corr * 0.5; Y[i] -= ty * corr * 0.5;
                X[j] += tx * corr * 0.5; Y[j] += ty * corr * 0.5;
              }
            }
          }
        }
        // the shell, and the ground across the mouth
        for (let i = 0; i < n; i++) {
          let x = X[i], y = Y[i];
          const cell = clamp(((y - bv0) / hc) | 0, 0, gh - 1) * gw + clamp(((x - bu0) / hc) | 0, 0, gw - 1);
          for (let q = wS[cell], qe = wS[cell + 1]; q < qe; q++) {
            const o = wI[q] * 9;
            const e0 = WF[o], e1 = WF[o + 1], tx0 = WF[o + 6], ty0 = WF[o + 7];
            let t = (x - e0) * tx0 + (y - e1) * ty0;
            t = t < 0 ? 0 : t > WF[o + 8] ? WF[o + 8] : t;
            const qx = x - e0 - tx0 * t, qy = y - e1 - ty0 * t, d = Math.sqrt(qx * qx + qy * qy);
            const side = qx * WF[o + 4] + qy * WF[o + 5];
            let pen = 0, nx = WF[o + 4], ny = WF[o + 5];
            if (side < 0 && d < 3 * r) pen = r + d; // got behind the plate: back in
            else if (d < r) { pen = r - d; if (d > 1e-6) { nx = qx / d; ny = qy / d; } }
            if (pen <= 0) continue;
            x += nx * pen; y += ny * pen;
            // friction on the steel
            const tx = -ny, ty = nx;
            const rel = (x - PX[i]) * tx + (y - PY[i]) * ty;
            const corr = Math.abs(rel) < muS * pen * 1.2 ? rel : Math.sign(rel) * muK * pen;
            x -= tx * corr; y -= ty * corr;
          }
          // out over the mouth into ground that hasn't been dug: the bank holds it
          const sp = (x - m0u) * mn0 + (y - m0v) * mn1;
          if (anyBlk && sp > -r && blk[clamp(Math.floor(((x - m0u) * tu + (y - m0v) * tv) * iL2 * nb), 0, nb - 1)]) {
            const pen = sp + r;
            x -= mn0 * pen; y -= mn1 * pen;
            const tx = -mn1, ty = mn0;
            const rel = (x - PX[i]) * tx + (y - PY[i]) * ty;
            const corr = Math.abs(rel) < muS * pen * 1.5 ? rel : Math.sign(rel) * muK * pen;
            x -= tx * corr; y -= ty * corr;
          }
          X[i] = x; Y[i] = y;
        }
      }
      const ih = 1 / h;
      for (let i = 0; i < n; i++) {
        VX[i] = (X[i] - PX[i]) * ih; VY[i] = (Y[i] - PY[i]) * ih;
        // a little damping so a heap comes to rest; and pushing overlapping grains apart must not
        // fling them (soil sliding out of a bucket doesn't go faster than this)
        VX[i] *= 0.995; VY[i] *= 0.995;
        const v2 = VX[i] * VX[i] + VY[i] * VY[i];
        if (v2 > VMAX * VMAX) { const k = VMAX / Math.sqrt(v2); VX[i] *= k; VY[i] *= k; }
      }
    }
    // grains that have rolled off the lip (past the mouth and beyond its ends) or got well clear of it
    // have left the bucket; a heap over the mouth stays as long as the grains under it hold it up.
    // Any that slipped through the shell go back in
    const ra = r / this.mouthW;
    for (let i = 0; i < this.n; i++) {
      const sp = this.past(X[i], Y[i]), a = this.along(X[i], Y[i]);
      const off = sp > r && (a < -ra || a > 1 + ra);
      if (off || sp > 0.7 * this.mouthW || X[i] < this.box[0] || X[i] > this.box[2] || Y[i] < this.box[1] || Y[i] > this.box[3]) {
        this.exits.push([X[i], Y[i], VX[i], VY[i]]);
        this._kill(i--);
      } else if (sp < -r && !this.inside(X[i], Y[i])) {
        X[i] = PX[i] = this.ctr[0]; Y[i] = PY[i] = this.ctr[1];
        VX[i] = VY[i] = 0;
      }
    }
  }
}

// The load's free surface, drawn from where the grains are: a density field over the profile,
// its contour (marching squares), stretched across the bucket's width with a little lumpiness.
// The shell hides the rest, so only the surface the eye can see is built.
export class GrainSurface {
  constructor(parent, material, grains, innerW, R) {
    this.g = grains;
    const r = grains.r;
    // the grid doesn't get finer than the bucket needs, however many grains there are
    this.hs = Math.max(r * 1.1, grains.mouthW / 26);
    const [u0, v0, u1, v1] = grains.box;
    this.u0 = u0; this.v0 = v0;
    this.nu = Math.ceil((u1 - u0) / this.hs) + 1;
    this.nv = Math.ceil((v1 - v0) / this.hs) + 1;
    const NN = this.nu * this.nv;
    this.d = new Float32Array(NN);
    // per node: 0 inside the bucket, 1 behind the shell (counts as full: no surface on the steel),
    // 2 out past the mouth (open air, or a heap)
    this.kind = new Uint8Array(NN);
    for (let j = 0; j < this.nv; j++)
      for (let i = 0; i < this.nu; i++) {
        const u = u0 + i * this.hs, v = v0 + j * this.hs;
        this.kind[j * this.nu + i] = grains.inside(u, v) ? 0 : grains.past(u, v) > 0 ? 2 : 1;
      }
    // a node behind the shell takes the density of the nearest open node, so no surface is ever
    // drawn along the steel: only where the grains' own top meets the air
    this.src = new Int32Array(NN).fill(-1);
    for (let j = 0; j < this.nv; j++)
      for (let i = 0; i < this.nu; i++) {
        const k = j * this.nu + i;
        if (this.kind[k] !== 1) continue;
        let best = -1, bd = 1e9;
        for (let oj = -2; oj <= 2; oj++)
          for (let oi = -2; oi <= 2; oi++) {
            const ii = i + oi, jj = j + oj;
            if (ii < 0 || jj < 0 || ii >= this.nu || jj >= this.nv) continue;
            const kk = jj * this.nu + ii, d = oi * oi + oj * oj;
            if (this.kind[kk] !== 1 && d < bd) { bd = d; best = kk; }
          }
        this.src[k] = best;
      }
    this.w = innerW / 2 - 0.006;
    this.R = R;
    this.max = 9000;
    this.pos = new Float32Array(this.max * 3);
    this.nor = new Float32Array(this.max * 3);
    this.col = new Float32Array(this.max * 3);
    this.uv = new Float32Array(this.max * 2);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('normal', new THREE.BufferAttribute(this.nor, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    geo.setDrawRange(0, 0);
    this.geo = geo;
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    parent.add(this.mesh);
    this.seed = Math.random() * 100;
    this.k = 0;
  }

  _vert(x, u, v, nu, nv, c, nx = 0) {
    const i = this.k++;
    if (i >= this.max) { this.k = this.max; return; }
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = v; this.pos[i * 3 + 2] = -u;
    this.nor[i * 3] = nx; this.nor[i * 3 + 1] = nv; this.nor[i * 3 + 2] = -nu;
    const k = 0.9 + 0.2 * Math.abs(Math.sin(x * 31.7 + u * 23.1 + v * 17.9 + this.seed));
    this.col[i * 3] = c[0] * k; this.col[i * 3 + 1] = c[1] * k; this.col[i * 3 + 2] = c[2] * k;
    this.uv[i * 2] = x * 1.6 + u * 0.3; this.uv[i * 2 + 1] = v * 1.6 + u * 1.3;
  }

  update(col) {
    const g = this.g, n = g.n;
    this.k = 0;
    if (n < 2) { this.mesh.visible = false; this.geo.setDrawRange(0, 0); this._sig = -1; return; }
    // a load at rest needn't be rebuilt: only when grains come, go or move
    let sig = n * 7919;
    for (let p = 0; p < n; p++) sig += Math.round(g.x[p] * 200) * 31 + Math.round(g.y[p] * 200) * 17 + (p & 7);
    const cc = col[0] * 1000 + col[1] * 100 + col[2] * 10;
    if (sig === this._sig && cc === this._cc && this.mesh.visible) return;
    // rebuilt at most 30 times a second: the eye doesn't need more, and it is the dearest part
    const now = performance.now();
    if (this.mesh.visible && now - (this._t || 0) < 32) return;
    this._t = now;
    this._sig = sig; this._cc = cc;
    const d = this.d, kind = this.kind, NU = this.nu, NV = this.nv, hs = this.hs, u0 = this.u0, v0 = this.v0;
    d.fill(0);
    // splat each grain, wide enough that the surface is the bed's and not each grain's
    const R = Math.max(g.r * 3.0, hs * 2.2), KR = R / g.r, R2 = R * R, ir = Math.ceil(R / hs);
    for (let p = 0; p < n; p++) {
      const gx = (g.x[p] - u0) / hs, gy = (g.y[p] - v0) / hs;
      const ci = Math.round(gx), cj = Math.round(gy);
      for (let j = Math.max(0, cj - ir); j <= Math.min(NV - 1, cj + ir); j++)
        for (let i = Math.max(0, ci - ir); i <= Math.min(NU - 1, ci + ir); i++) {
          const du = (i - gx) * hs, dv = (j - gy) * hs, q = (du * du + dv * dv) / R2;
          if (q < 1) { const w = 1 - q; d[j * NU + i] += w * w; }
        }
    }
    const src = this.src;
    for (let i = 0; i < d.length; i++) if (kind[i] === 1) d[i] = src[i] >= 0 ? d[src[i]] : 0;
    // half what a packed bed of grains (0.8 of the area) reads: the surface sits at its edge
    const T = 0.5 * (0.8 / 3) * KR * KR, w = this.w, KX = 8;
    // the normal at a point of the surface, down the density field (interpolated from the grid, so
    // neighbouring cells share it: smooth shading and no cracks between the strips)
    const gnode = (i, j, o) => {
      i = clamp(i, 1, NU - 2); j = clamp(j, 1, NV - 2);
      o[0] = d[j * NU + i + 1] - d[j * NU + i - 1]; o[1] = d[(j + 1) * NU + i] - d[(j - 1) * NU + i];
    };
    const ga = [0, 0], gb = [0, 0], gc = [0, 0], gd = [0, 0];
    const normalAt = (u, v) => {
      const fx = clamp((u - u0) / hs, 0, NU - 1.001), fy = clamp((v - v0) / hs, 0, NV - 1.001);
      const i = fx | 0, j = fy | 0, tx = fx - i, ty = fy - j;
      gnode(i, j, ga); gnode(i + 1, j, gb); gnode(i, j + 1, gc); gnode(i + 1, j + 1, gd);
      const gx = (ga[0] * (1 - tx) + gb[0] * tx) * (1 - ty) + (gc[0] * (1 - tx) + gd[0] * tx) * ty;
      const gy = (ga[1] * (1 - tx) + gb[1] * tx) * (1 - ty) + (gc[1] * (1 - tx) + gd[1] * tx) * ty;
      const l = Math.hypot(gx, gy) || 1;
      return [-gx / l, -gy / l];
    };
    // the load isn't the same all across the bucket: clods and hollows a hand or two across, in
    // the surface's own place in the bucket (so they ride with it), sized to the bucket
    const L = g.mouthW, bump = 0.035 * L, f = 6.2832 / L, sd = this.seed;
    const lump = (x, u, v) => bump * (
      0.55 * Math.sin(x * f * 2.7 + u * f * 1.9 + sd) * Math.sin(x * f * 1.3 - v * f * 2.3 + sd * 1.7)
      + 0.3 * Math.sin(x * f * 5.1 + v * f * 4.3 - u * f * 2.9 + sd * 0.6)
      + 0.15 * Math.sin(x * f * 9.7 - u * f * 8.3 + v * f * 6.1));
    const VA = this._va || (this._va = new Float32Array((KX + 1) * 6)), VB = this._vb || (this._vb = new Float32Array((KX + 1) * 6));
    const seg = (au, av, bu, bv) => {
      let na = normalAt(au, av), nb = normalAt(bu, bv);
      // wind every strip to face out along its normal (the shell's material is one-sided)
      if ((bu - au) * (na[1] + nb[1]) - (bv - av) * (na[0] + nb[0]) < 0) {
        let q = au; au = bu; bu = q; q = av; av = bv; bv = q; q = na; na = nb; nb = q;
      }
      // a strip across the width, bumped along its normal; the bumps tilt the normal so the light
      // picks them out
      const vx = (x, u, v, n, o, k) => {
        const l = lump(x, u, v), e = 0.01;
        const dx = (lump(x + e, u, v) - lump(x - e, u, v)) / (2 * e);
        const tu = -n[1], tv = n[0]; // along the surface, in the profile
        const ds = (lump(x, u + tu * e, v + tv * e) - lump(x, u - tu * e, v - tv * e)) / (2 * e);
        const mx = -dx, mu = n[0] - ds * tu, mv = n[1] - ds * tv;
        const ml = Math.hypot(mx, mu, mv) || 1;
        o[k] = x; o[k + 1] = u + n[0] * l; o[k + 2] = v + n[1] * l;
        o[k + 3] = mu / ml; o[k + 4] = mv / ml; o[k + 5] = mx / ml;
      };
      for (let s = 0; s <= KX; s++) {
        const x = -w + (2 * w * s) / KX;
        vx(x, au, av, na, VA, s * 6); vx(x, bu, bv, nb, VB, s * 6);
      }
      const put = (o, k) => this._vert(o[k], o[k + 1], o[k + 2], o[k + 3], o[k + 4], col, o[k + 5]);
      for (let s = 0; s < KX; s++) {
        const k0 = s * 6, k1 = k0 + 6;
        put(VA, k0); put(VA, k1); put(VB, k1);
        put(VA, k0); put(VB, k1); put(VB, k0);
      }
    };
    for (let j = 0; j < NV - 1; j++)
      for (let i = 0; i < NU - 1; i++) {
        const k0 = j * NU + i;
        const bl = d[k0], br = d[k0 + 1], tr = d[k0 + NU + 1], tl = d[k0 + NU];
        const idx = (bl >= T ? 1 : 0) | (br >= T ? 2 : 0) | (tr >= T ? 4 : 0) | (tl >= T ? 8 : 0);
        if (idx === 0 || idx === 15) continue;
        // all four corners behind the shell or in it: nothing to see
        if (kind[k0] === 1 && kind[k0 + 1] === 1 && kind[k0 + NU] === 1 && kind[k0 + NU + 1] === 1) continue;
        const ub = u0 + i * hs, vb = v0 + j * hs;
        const lerp = (a, b) => (T - a) / (b - a || 1e-6);
        const E = (e) => {
          if (e === 0) return [ub + lerp(bl, br) * hs, vb];
          if (e === 1) return [ub + hs, vb + lerp(br, tr) * hs];
          if (e === 2) return [ub + lerp(tl, tr) * hs, vb + hs];
          return [ub, vb + lerp(bl, tl) * hs];
        };
        const pairs = {
          1: [[3, 0]], 2: [[0, 1]], 3: [[3, 1]], 4: [[1, 2]], 5: [[3, 2], [0, 1]], 6: [[0, 2]], 7: [[3, 2]],
          8: [[2, 3]], 9: [[0, 2]], 10: [[0, 1], [2, 3]], 11: [[1, 2]], 12: [[1, 3]], 13: [[0, 1]], 14: [[0, 3]],
        }[idx];
        for (const [ea, eb] of pairs) { const A = E(ea), B = E(eb); seg(A[0], A[1], B[0], B[1]); }
      }
    this.geo.setDrawRange(0, this.k);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.normal.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
    this.geo.attributes.uv.needsUpdate = true;
    this.mesh.visible = this.k > 0;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.geo.dispose();
  }
}
