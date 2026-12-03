// Float RGBA pixel buffer with wrap-around drawing helpers, used to paint
// seamless procedural textures (ground, metal, wood, ...).
import { RNG, TileNoise } from '../core/rng.js';

export class Pixmap {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.data = new Float32Array(w * h * 4);
  }
  idx(x, y) {
    const w = this.w, h = this.h;
    x = ((x % w) + w) % w;
    y = ((y % h) + h) % h;
    return (y * w + x) * 4;
  }
  fill(r, g, b, a = 1) {
    const d = this.data;
    for (let i = 0; i < d.length; i += 4) { d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = a; }
    return this;
  }
  // Blend a colour into pixel x,y (wrapping) with coverage alpha. hgt optionally writes height (alpha channel)
  plot(x, y, r, g, b, a, hgt) {
    const i = this.idx(x | 0, y | 0), d = this.data;
    d[i] += (r - d[i]) * a;
    d[i + 1] += (g - d[i + 1]) * a;
    d[i + 2] += (b - d[i + 2]) * a;
    if (hgt !== undefined) d[i + 3] = Math.max(d[i + 3] * (1 - a), hgt * a + d[i + 3] * (1 - a));
  }
  set(x, y, r, g, b, a = 1) {
    const i = this.idx(x | 0, y | 0), d = this.data;
    d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = a;
  }
  mul(x, y, f) {
    const i = this.idx(x | 0, y | 0), d = this.data;
    d[i] *= f; d[i + 1] *= f; d[i + 2] *= f;
  }
  // Per pixel callback (u,v in [0,1)), fn returns nothing and edits via out array [r,g,b,a]
  shade(fn) {
    const { w, h, data } = this;
    const out = [0, 0, 0, 0];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        out[0] = data[i]; out[1] = data[i + 1]; out[2] = data[i + 2]; out[3] = data[i + 3];
        fn(x / w, y / h, out, x, y);
        data[i] = out[0]; data[i + 1] = out[1]; data[i + 2] = out[2]; data[i + 3] = out[3];
      }
    }
    return this;
  }
  // Antialiased-ish line (wrapping). width in px.
  line(x0, y0, x1, y1, width, r, g, b, a, hgt) {
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.max(Math.abs(dx), Math.abs(dy), 1);
    const steps = Math.ceil(len * 1.5);
    const hw = width * 0.5;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const cx = x0 + dx * t, cy = y0 + dy * t;
      if (hw <= 0.6) {
        this.plot(cx, cy, r, g, b, a, hgt);
      } else {
        const rr = Math.ceil(hw);
        for (let oy = -rr; oy <= rr; oy++)
          for (let ox = -rr; ox <= rr; ox++) {
            const d = Math.sqrt(ox * ox + oy * oy);
            if (d <= hw) this.plot(cx + ox, cy + oy, r, g, b, a * Math.min(1, hw - d + 0.5), hgt);
          }
      }
    }
  }
  // Irregular shaded stone/pebble. col = [r,g,b]. light from top-left.
  stone(rng, cx, cy, rx, ry, rot, col, opts = {}) {
    const harm = [];
    const nh = opts.angular ? 5 : 3;
    for (let k = 0; k < nh; k++) harm.push([rng.range(0, opts.angular ? 0.22 : 0.12) / (k + 1) * 1.6, rng.range(0, 6.283), k + 2]);
    const cr = Math.cos(rot), sr = Math.sin(rot);
    const R = Math.max(rx, ry) * 1.35 + 2;
    const shadow = opts.shadow ?? 0.45;
    const lx = -0.55, ly = -0.6, lz = 0.58;
    const hgt = opts.height ?? 1;
    const speck = opts.speck ?? 0.08;
    // contact shadow
    if (shadow > 0) {
      for (let oy = -R; oy <= R + 2; oy++)
        for (let ox = -R; ox <= R + 2; ox++) {
          const sx = ox - rx * 0.18, sy = oy - ry * 0.25;
          const lxr = (sx * cr + sy * sr) / (rx * 1.15), lyr = (-sx * sr + sy * cr) / (ry * 1.15);
          const d = lxr * lxr + lyr * lyr;
          if (d < 1) this.mul(cx + ox, cy + oy, 1 - shadow * (1 - d) * 0.9);
        }
    }
    for (let oy = -R; oy <= R; oy++) {
      for (let ox = -R; ox <= R; ox++) {
        const lxr = (ox * cr + oy * sr) / rx, lyr = (-ox * sr + oy * cr) / ry;
        const ang = Math.atan2(lyr, lxr);
        let rad = 1;
        for (const [amp, ph, f] of harm) rad += amp * Math.sin(ang * f + ph);
        const d = Math.sqrt(lxr * lxr + lyr * lyr) / rad;
        if (d >= 1) continue;
        // pseudo normal of a flattened ellipsoid
        let nx = lxr / rad, ny = lyr / rad;
        let nz = Math.sqrt(Math.max(0, 1 - d * d)) * (opts.flat ?? 1.2);
        if (opts.angular) {
          // facet the normal for angular crushed stone
          const fa = Math.round(ang / 1.0) * 1.0;
          nx = nx * 0.4 + Math.cos(fa) * d * 0.6;
          ny = ny * 0.4 + Math.sin(fa) * d * 0.6;
        }
        const nl = Math.hypot(nx, ny, nz) || 1;
        // rotate normal back to image space
        const wx = (nx * cr - ny * sr) / nl, wy = (nx * sr + ny * cr) / nl, wz = nz / nl;
        let li = 0.42 + 0.75 * Math.max(0, wx * lx + wy * ly + wz * lz);
        li *= 1 + (rng.next() - 0.5) * speck;
        const edge = Math.min(1, (1 - d) * Math.max(rx, ry) * 0.9);
        this.plot(cx + ox, cy + oy, col[0] * li, col[1] * li, col[2] * li, edge, hgt * Math.sqrt(1 - d * d));
      }
    }
  }
  blob(cx, cy, r, col, a, hgt) {
    const R = Math.ceil(r);
    for (let oy = -R; oy <= R; oy++)
      for (let ox = -R; ox <= R; ox++) {
        const d = Math.sqrt(ox * ox + oy * oy) / r;
        if (d < 1) this.plot(cx + ox, cy + oy, col[0], col[1], col[2], a * (1 - d * d), hgt);
      }
  }
  // Box blur (wrapping), radius r, applied to rgb or alpha
  blur(r = 1, channels = [0, 1, 2, 3]) {
    const { w, h, data } = this;
    const tmp = new Float32Array(data.length);
    const n = 2 * r + 1;
    for (const pass of [0, 1]) {
      const src = pass === 0 ? data : tmp, dst = pass === 0 ? tmp : data;
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          for (const c of channels) {
            let s = 0;
            for (let k = -r; k <= r; k++) {
              const xx = pass === 0 ? (((x + k) % w) + w) % w : x;
              const yy = pass === 1 ? (((y + k) % h) + h) % h : y;
              s += src[(yy * w + xx) * 4 + c];
            }
            dst[(y * w + x) * 4 + c] = s / n;
          }
          if (channels.length < 4) for (let c = 0; c < 4; c++) if (!channels.includes(c)) dst[(y * w + x) * 4 + c] = src[(y * w + x) * 4 + c];
        }
    }
    return this;
  }
  toUint8(out, offset = 0, srgbGamma = false) {
    const d = this.data;
    out = out || new Uint8Array(this.w * this.h * 4);
    for (let i = 0; i < d.length; i++) {
      let v = d[i];
      if (srgbGamma && (i & 3) !== 3) v = Math.pow(Math.max(0, v), 1 / 2.2);
      out[offset + i] = v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0;
    }
    return out;
  }
  toCanvas() {
    const c = document.createElement('canvas');
    c.width = this.w; c.height = this.h;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(this.w, this.h);
    this.toUint8(img.data);
    ctx.putImageData(img, 0, 0);
    return c;
  }
}

// Precomputed periodic fbm noise fields that can be sampled cheaply many times.
export class NoiseField {
  constructor(size, seed, freq, octaves = 4, gain = 0.5, warp = 0) {
    this.size = size;
    const n = new TileNoise(seed);
    const n2 = warp ? new TileNoise(seed + 77) : null;
    this.v = new Float32Array(size * size);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        let u = x / size, v = y / size;
        if (warp) {
          u += n2.fbm(u, v, 4, 2) * warp;
          v += n2.fbm(u + 0.5, v + 0.3, 4, 2) * warp;
          u -= Math.floor(u); v -= Math.floor(v);
        }
        this.v[y * size + x] = n.fbm(u, v, freq, octaves, gain);
      }
  }
  at(x, y) {
    const s = this.size;
    x = ((x % s) + s) % s;
    y = ((y % s) + s) % s;
    return this.v[(y | 0) * s + (x | 0)];
  }
}

export function makeRng(seed) { return new RNG(seed); }
