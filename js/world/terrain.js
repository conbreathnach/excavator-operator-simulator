// Deformable layered terrain.
//
// Every grid vertex stores a column of material, from bottom to top:
//   bedrock (below `rock`)  ->  natural soil (strata by depth below original surface `h0`)
//   ->  loose spoil layer of thickness `loose`  -> surface height `h`.
// Digging removes material from the top of the column, dumping adds loose
// material, and loose material slumps until it rests at its angle of repose.
import { clamp } from '../core/util.js';

export const LOOSE_SOIL = 0, LOOSE_SUB = 1, LOOSE_RUBBLE = 2, LOOSE_GRAVEL = 3;

// The four kinds of spoil. Ground in place (bank) is compact; dug out it swells and stays loose
// until something presses it back down (tracks, tyres, a roller, the back of the bucket).
//   loose: kg per m3 of loose spoil · swell: loose volume per m3 of bank
// so a bank m3 weighs loose*swell, and 1 m3 dug out of the bank fills `swell` m3 of bucket.
export const SOIL = [
  { name: 'Soil', loose: 1450, swell: 1.25 },
  { name: 'Clay', loose: 1700, swell: 1.3 },
  { name: 'Rubble', loose: 1750, swell: 1.5 },
  { name: 'Gravel', loose: 1650, swell: 1.12 },
];
export const DENSITY = SOIL.map((s) => s.loose);
export const BANK_DENSITY = SOIL.map((s) => Math.round(s.loose * s.swell));

export class Terrain {
  constructor({ N = 1024, cell = 0.2, chunk = 64 } = {}) {
    this.N = N;
    this.cell = cell;
    this.chunk = chunk;
    this.size = N * cell;
    this.half = this.size / 2;
    const P = (N + 1) * (N + 1);
    this.h = new Float32Array(P);
    this.h0 = new Float32Array(P);
    this.rock = new Float32Array(P);
    this.loose = new Float32Array(P);
    this.crust = new Float32Array(P); // hard layer (concrete/asphalt) on top of natural ground, below loose
    this.dist = new Uint8Array(P); // 0 = pristine surface, 255 = disturbed
    this.ltype = new Uint8Array(P);
    // how hard the ground at the surface has been pressed by tracks, tyres, rollers and the bucket:
    // 0 never, 255 rolled solid. Pressed fill digs like firm ground, lightly pressed like soft
    this.pack = new Uint8Array(P);
    this.wetness = 0; // rain on the site (0..1): spoil slumps flatter
    this.chunksPerSide = N / chunk;
    this.dirty = new Set(); // chunk keys needing mesh rebuild
    this.physDirty = new Set();
    this.everModified = new Set();
    this.slumpTiles = new Set();
    this.slumpTile = 16;
    // strata & material properties (set by map generator)
    this.strata = {
      topsoil: 0.35, // m
      frost: 0, // frozen depth (winter)
      reposeLoose: 37, // deg
      reposeNatural: 78,
      reposeWet: 24,
      swell: 1.25,
      subHard: 1.0, // relative digging resistance of subsoil
      topHard: 0.6,
      sandy: false,
    };
    this.waterLevel = -1000;
    this.listeners = [];
    this.subs = []; // extra dirty-chunk sets for other consumers (water, decor, physics props)
    this.stats = { dug: 0, dumped: 0, compacted: 0 };
  }

  get P() { return (this.N + 1) * (this.N + 1); }
  idx(i, j) { return j * (this.N + 1) + i; }
  gx(x) { return x / this.cell + this.N / 2; }
  gz(z) { return z / this.cell + this.N / 2; }
  wx(i) { return (i - this.N / 2) * this.cell; }
  wz(j) { return (j - this.N / 2) * this.cell; }
  inside(x, z, margin = 0) { return Math.abs(x) < this.half - margin && Math.abs(z) < this.half - margin; }

  // Height with the same triangle split as the render mesh (diagonal from (i,j) to (i+1,j+1)).
  heightAt(x, z) {
    const N = this.N;
    let fx = x / this.cell + N / 2, fz = z / this.cell + N / 2;
    if (fx < 0) fx = 0; else if (fx > N - 1e-4) fx = N - 1e-4;
    if (fz < 0) fz = 0; else if (fz > N - 1e-4) fz = N - 1e-4;
    const i = fx | 0, j = fz | 0;
    const tx = fx - i, tz = fz - j;
    const W = N + 1, k = j * W + i, h = this.h;
    const h00 = h[k], h11 = h[k + W + 1];
    if (tx >= tz) {
      const h10 = h[k + 1];
      return h00 + (h10 - h00) * tx + (h11 - h10) * tz;
    }
    const h01 = h[k + W];
    return h00 + (h11 - h01) * tx + (h01 - h00) * tz;
  }

  // Generic bilinear sampler for any per-vertex array
  sample(arr, x, z) {
    const N = this.N;
    const fx = clamp(x / this.cell + N / 2, 0, N - 1e-4), fz = clamp(z / this.cell + N / 2, 0, N - 1e-4);
    const i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j, W = N + 1, k = j * W + i;
    const a = arr[k] + (arr[k + 1] - arr[k]) * tx;
    const b = arr[k + W] + (arr[k + W + 1] - arr[k + W]) * tx;
    return a + (b - a) * tz;
  }

  normalAt(x, z, out) {
    const e = this.cell;
    const hl = this.heightAt(x - e, z), hr = this.heightAt(x + e, z);
    const hd = this.heightAt(x, z - e), hu = this.heightAt(x, z + e);
    let nx = hl - hr, ny = 2 * e, nz = hd - hu;
    const l = Math.hypot(nx, ny, nz);
    out.x = nx / l; out.y = ny / l; out.z = nz / l;
    return out;
  }

  // Material at a point (x,z) at elevation y. Returns 'loose' | 'top' | 'sub' | 'rock' | 'air'
  materialAt(x, z, y) {
    const h = this.heightAt(x, z);
    if (y > h) return 'air';
    if (y < this.sample(this.rock, x, z)) return 'rock';
    const lo = this.sample(this.loose, x, z);
    if (y > h - lo) return 'loose';
    if (y > h - lo - this.sample(this.crust, x, z)) return 'rock';
    const d = this.sample(this.h0, x, z) - y;
    return d < this.strata.topsoil ? 'top' : 'sub';
  }

  // Relative digging resistance at a grid vertex for cutting down to depth y.
  hardnessAt(k, y) {
    const s = this.strata;
    const h = this.h[k];
    if (y >= h) return 0;
    const looseBottom = h - this.loose[k];
    // loose spoil: soft, a little firmer for the pressing it has had
    if (y >= looseBottom) return 0.28 + 0.3 * (this.pack[k] / 255);
    const depth = this.h0[k] - y, pk = this.pack[k] / 255;
    // fill built up above the original ground (loose spoil pressed back): as firm as it was pressed
    if (depth < -0.02) return 0.32 + 0.95 * pk;
    let hard = depth < s.topsoil ? s.topHard : s.subHard;
    if (s.frost > 0 && depth < s.frost && this.dist[k] < 200) hard *= 3.2;
    // a rolled surface stiffens the top of the natural ground under it too
    if (pk > 0 && h - this.loose[k] - y < 0.3) hard *= 1 + 0.35 * pk;
    return hard;
  }

  markDirty(i0, j0, i1, j1) {
    const c = this.chunk, n = this.chunksPerSide;
    // include neighbours because shared border vertices/normals change
    const ci0 = clamp(Math.floor((i0 - 2) / c), 0, n - 1), ci1 = clamp(Math.floor((i1 + 2) / c), 0, n - 1);
    const cj0 = clamp(Math.floor((j0 - 2) / c), 0, n - 1), cj1 = clamp(Math.floor((j1 + 2) / c), 0, n - 1);
    for (let cj = cj0; cj <= cj1; cj++)
      for (let ci = ci0; ci <= ci1; ci++) {
        const key = cj * n + ci;
        this.dirty.add(key);
        this.physDirty.add(key);
        this.everModified.add(key);
        for (const sub of this.subs) sub.add(key);
      }
  }

  // Returns a Set that receives the key of every chunk modified from now on.
  subscribe() {
    const s = new Set();
    this.subs.push(s);
    return s;
  }
  unsubscribe(s) { this.subs = this.subs.filter((x) => x !== s); }

  activateSlump(i0, j0, i1, j1) {
    const t = this.slumpTile, n = Math.ceil(this.N / t);
    for (let tj = Math.max(0, Math.floor((j0 - 1) / t)); tj <= Math.min(n - 1, Math.floor((j1 + 1) / t)); tj++)
      for (let ti = Math.max(0, Math.floor((i0 - 1) / t)); ti <= Math.min(n - 1, Math.floor((i1 + 1) / t)); ti++)
        this.slumpTiles.add(tj * n + ti);
  }

  // Lower vertex k down to targetH. Returns removed bank volume split into composition.
  // out = {soil, sub, loose, rubble, gravel, hitRock}
  cutVertex(k, targetH, out) {
    const h = this.h[k];
    if (targetH >= h) return 0;
    const rockTop = this.rock[k];
    if (targetH < rockTop) {
      targetH = rockTop;
      out.hitRock = true;
      if (targetH >= h) return 0;
    }
    const A = this.cell * this.cell;
    let top = h;
    let removed = 0;
    // loose layer first
    const lo = this.loose[k];
    if (lo > 0) {
      const take = Math.min(lo, top - targetH);
      const v = take * A;
      const t = this.ltype[k];
      if (t === LOOSE_RUBBLE) out.rubble += v;
      else if (t === LOOSE_GRAVEL) out.gravel += v;
      else if (t === LOOSE_SUB) out.sub += v;
      else out.soil += v;
      out.loose += v;
      this.loose[k] = lo - take;
      top -= take;
      removed += v;
    }
    if (top > targetH && this.crust[k] > 0.005) {
      // hard crust (slab / pavement) blocks the bucket until broken
      out.hitRock = true;
      out.hitCrust = true;
      this.h[k] = top;
      this.dist[k] = 255;
      return removed;
    }
    if (top > targetH) {
      // natural ground: split between topsoil and subsoil by depth below the original surface.
      // Bank volume swells when excavated.
      const ts = this.h0[k] - this.strata.topsoil;
      const total = (top - targetH) * A;
      const topVol = Math.max(0, top - Math.max(targetH, ts)) * A;
      // topsoil bulks as the map's soil does, the clay below it a little more
      const sw = this.strata.swell, swSub = this.strata.swellSub ?? sw * (SOIL[1].swell / SOIL[0].swell);
      out.soil += topVol * sw;
      out.sub += (total - topVol) * swSub;
      out.bank += total;
      removed += topVol * sw + (total - topVol) * swSub;
      // dug into the ground under any pressed fill: the new face is fresh
      if (targetH < this.h0[k] - 0.02) this.pack[k] = 0;
    }
    this.h[k] = targetH;
    this.dist[k] = 255;
    return removed;
  }

  // Press the surface at k a little harder (amount 0..1 of fully rolled).
  press(k, amount) { this.pack[k] = Math.min(255, this.pack[k] + Math.round(amount * 255)); }

  // How much a loose layer settles when pressed back to bank density (fraction of its thickness).
  shrink(k) { return 1 - 1 / SOIL[this.ltype[k]].swell; }

  // Add loose material (m^3 loose volume) at vertex k.
  addVertex(k, vol, type = LOOSE_SOIL) {
    const dh = vol / (this.cell * this.cell);
    this.h[k] += dh;
    const lo = this.loose[k];
    if (dh > lo * 0.5 || lo < 0.02) this.ltype[k] = type;
    this.loose[k] = lo + dh;
    this.dist[k] = 255;
  }

  // Deposit a volume around world point with a small gaussian footprint.
  deposit(x, z, vol, type = LOOSE_SOIL, radius = 0.25) {
    const N = this.N;
    const fi = this.gx(x), fj = this.gz(z);
    const r = Math.max(1, radius / this.cell);
    const i0 = Math.max(0, Math.floor(fi - r)), i1 = Math.min(N, Math.ceil(fi + r));
    const j0 = Math.max(0, Math.floor(fj - r)), j1 = Math.min(N, Math.ceil(fj + r));
    let wsum = 0;
    const ws = [];
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const d2 = ((i - fi) ** 2 + (j - fj) ** 2) / (r * r);
        const w = d2 < 1 ? 1 - d2 : 0;
        if (w > 0) { ws.push(this.idx(i, j), w); wsum += w; }
      }
    if (wsum <= 0) return;
    for (let n = 0; n < ws.length; n += 2) this.addVertex(ws[n], (vol * ws[n + 1]) / wsum, type);
    this.stats.dumped += vol;
    this.markDirty(i0, j0, i1, j1);
    this.activateSlump(i0, j0, i1, j1);
  }

  // Lower the terrain within a radius to at most targetH (used by auger, breaker craters etc.)
  excavateDisc(x, z, radius, targetH, out) {
    const N = this.N, fi = this.gx(x), fj = this.gz(z), r = radius / this.cell;
    const i0 = Math.max(0, Math.floor(fi - r)), i1 = Math.min(N, Math.ceil(fi + r));
    const j0 = Math.max(0, Math.floor(fj - r)), j1 = Math.min(N, Math.ceil(fj + r));
    let vol = 0;
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        if ((i - fi) ** 2 + (j - fj) ** 2 > r * r) continue;
        vol += this.cutVertex(this.idx(i, j), targetH, out);
      }
    if (vol > 0) {
      this.markDirty(i0, j0, i1, j1);
      this.activateSlump(i0, j0, i1, j1);
    }
    return vol;
  }

  // Break bedrock into rubble around a point (rock breaker / ripper).
  breakRock(x, z, radius, depth) {
    const N = this.N, fi = this.gx(x), fj = this.gz(z), r = Math.max(0.8, radius / this.cell);
    const i0 = Math.max(0, Math.floor(fi - r)), i1 = Math.min(N, Math.ceil(fi + r));
    const j0 = Math.max(0, Math.floor(fj - r)), j1 = Math.min(N, Math.ceil(fj + r));
    let broken = 0;
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const d2 = ((i - fi) ** 2 + (j - fj) ** 2) / (r * r);
        if (d2 > 1) continue;
        const k = this.idx(i, j);
        const d = depth * (1 - d2 * 0.7);
        if (this.crust[k] > 0.005 && this.loose[k] < 0.25) {
          const c = Math.min(this.crust[k], d);
          this.crust[k] -= c;
          this.loose[k] += c * 1.3;
          this.h[k] += c * 0.3;
          this.ltype[k] = LOOSE_RUBBLE;
          this.dist[k] = 255;
          broken += c * this.cell * this.cell;
          continue;
        }
        const exposed = this.h[k] - this.loose[k] - this.rock[k];
        if (exposed > 0.25) continue; // covered by soil
        this.rock[k] -= d;
        // broken rock swells into loose rubble, raising the surface a little
        this.loose[k] += d * 1.3;
        this.h[k] += d * 0.3;
        this.ltype[k] = LOOSE_RUBBLE;
        this.dist[k] = 255;
        broken += d * this.cell * this.cell;
      }
    if (broken > 0) {
      this.markDirty(i0, j0, i1, j1);
      this.activateSlump(i0, j0, i1, j1);
    }
    return broken;
  }

  // Compact loose material (compactor plate, tracks). factor 0..1 of loose thickness removed.
  compact(x, z, radius, factor, flatten = 0) {
    const N = this.N, fi = this.gx(x), fj = this.gz(z), r = radius / this.cell;
    const i0 = Math.max(0, Math.floor(fi - r)), i1 = Math.min(N, Math.ceil(fi + r));
    const j0 = Math.max(0, Math.floor(fj - r)), j1 = Math.min(N, Math.ceil(fj + r));
    let any = false;
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        if ((i - fi) ** 2 + (j - fj) ** 2 > r * r) continue;
        const k = this.idx(i, j);
        const lo = this.loose[k];
        if (lo > 0.002) {
          // a fraction of the loose layer becomes compacted fill, shrinking back to bank volume
          const c = lo * factor;
          this.loose[k] = lo - c;
          this.h[k] -= c * this.shrink(k);
          this.press(k, factor * 0.5);
          this.stats.compacted = (this.stats.compacted || 0) + c * this.cell * this.cell;
          any = true;
        }
        // rolled fill reads as worked ground; turf under a roller is only flattened (see the wear marks)
        if (flatten > 0 && lo > 0.002) this.dist[k] = 255;
      }
    if (any) this.markDirty(i0, j0, i1, j1);
    return any;
  }

  // --------------------------------------------------------------- slumping
  // Relax over-steep slopes. Called every frame with a budget of tiles.
  relax(maxTiles = 12) {
    if (this.slumpTiles.size === 0) return 0;
    const N = this.N, W = N + 1, t = this.slumpTile, nT = Math.ceil(N / t);
    const s = this.strata;
    // rain-soaked spoil stands flatter, part way to the slope it takes under water
    const repL = s.reposeLoose + (s.reposeWet - s.reposeLoose) * 0.7 * Math.min(1, this.wetness || 0);
    const tanL = Math.tan((repL * Math.PI) / 180) * this.cell;
    const tanN = Math.tan((s.reposeNatural * Math.PI) / 180) * this.cell;
    const tanW = Math.tan((s.reposeWet * Math.PI) / 180) * this.cell;
    const DIAG = Math.SQRT2;
    const h = this.h, loose = this.loose, rock = this.rock, lt = this.ltype, dist = this.dist;
    const water = this.waterLevel;
    let processed = 0;
    const tiles = [...this.slumpTiles];
    // process nearest-to-oldest first; cap work
    for (let n = 0; n < tiles.length && processed < maxTiles; n++) {
      const key = tiles[n];
      this.slumpTiles.delete(key);
      processed++;
      const ti = key % nT, tj = (key / nT) | 0;
      const i0 = ti * t, j0 = tj * t, i1 = Math.min(N, i0 + t), j1 = Math.min(N, j0 + t);
      let moved = 0;
      let bi0 = 1e9, bj0 = 1e9, bi1 = -1, bj1 = -1;
      for (let pass = 0; pass < 2; pass++) {
        for (let jj = j0; jj <= j1; jj++) {
          const j = pass ? j1 - (jj - j0) : jj;
          for (let ii = i0; ii <= i1; ii++) {
            const i = pass ? i1 - (ii - i0) : ii;
            const k = j * W + i;
            let hk = h[k];
            // check 8 neighbours, move to the steepest-descent neighbour
            let best = -1, bestExcess = 0;
            for (let d = 0; d < 8; d++) {
              const di = d === 0 ? 1 : d === 1 ? -1 : d === 2 ? 0 : d === 3 ? 0 : d === 4 ? 1 : d === 5 ? -1 : d === 6 ? 1 : -1;
              const dj = d === 0 ? 0 : d === 1 ? 0 : d === 2 ? 1 : d === 3 ? -1 : d === 4 ? 1 : d === 5 ? 1 : d === 6 ? -1 : -1;
              const ni = i + di, nj = j + dj;
              if (ni < 0 || nj < 0 || ni > N || nj > N) continue;
              const nk = nj * W + ni;
              const diff = hk - h[nk];
              if (diff <= 0) continue;
              const lenF = d < 4 ? 1 : DIAG;
              const lo = loose[k];
              const wet = hk < water;
              const allowLoose = (wet ? tanW : tanL) * lenF;
              const allowNat = (s.sandy ? tanL * 0.92 : tanN) * lenF;
              let excess = 0;
              if (lo > 0.001 && diff > allowLoose) excess = Math.min(diff - allowLoose, lo);
              if (diff > allowNat) excess = Math.max(excess, diff - allowNat);
              if (excess > bestExcess) { bestExcess = excess; best = nk; }
            }
            if (best >= 0 && bestExcess > 0.0015) {
              const avail = this.crust[k] > 0.005 ? loose[k] : hk - rock[k];
              let m = Math.min(bestExcess * 0.5, avail);
              if (m <= 0) continue;
              const fromLoose = Math.min(m, loose[k]);
              h[k] = hk - m;
              loose[k] -= fromLoose;
              h[best] += m;
              loose[best] += m;
              if (m > loose[best] * 0.3) lt[best] = fromLoose > 0 ? lt[k] : (this.h0[k] - hk < s.topsoil ? LOOSE_SOIL : LOOSE_SUB);
              dist[best] = 255;
              dist[k] = 255;
              moved += m;
              const bi = best % W, bj = (best / W) | 0;
              if (bi < bi0) bi0 = bi; if (bi > bi1) bi1 = bi; if (bj < bj0) bj0 = bj; if (bj > bj1) bj1 = bj;
              if (i < bi0) bi0 = i; if (i > bi1) bi1 = i; if (j < bj0) bj0 = j; if (j > bj1) bj1 = j;
            }
          }
        }
      }
      if (moved > 1e-5) {
        this.markDirty(bi0, bj0, bi1, bj1);
        // keep this tile and neighbours active until stable
        this.activateSlump(bi0, bj0, bi1, bj1);
      }
    }
    return processed;
  }

  // Volume below the original surface (cut) and above it (fill) - for stats/minimap.
  cutFillAt(k) { return this.h[k] - this.h0[k]; }

  // ------------------------------------------------------------- serialisation of modified chunks
  exportChunks() {
    const out = [];
    const c = this.chunk, W = this.N + 1;
    for (const key of this.everModified) {
      const ci = key % this.chunksPerSide, cj = (key / this.chunksPerSide) | 0;
      const i0 = ci * c, j0 = cj * c;
      const n = c + 1;
      const h = new Float32Array(n * n), rock = new Float32Array(n * n), loose = new Float32Array(n * n);
      const dist = new Uint8Array(n * n), lt = new Uint8Array(n * n), crust = new Float32Array(n * n), pack = new Uint8Array(n * n);
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const k = (j0 + j) * W + i0 + i, o = j * n + i;
          h[o] = this.h[k]; rock[o] = this.rock[k]; loose[o] = this.loose[k]; dist[o] = this.dist[k]; lt[o] = this.ltype[k]; crust[o] = this.crust[k]; pack[o] = this.pack[k];
        }
      out.push({ key, h, rock, loose, dist, lt, crust, pack });
    }
    return out;
  }

  importChunks(list) {
    const c = this.chunk, W = this.N + 1, n = c + 1;
    for (const ch of list) {
      const ci = ch.key % this.chunksPerSide, cj = (ch.key / this.chunksPerSide) | 0;
      const i0 = ci * c, j0 = cj * c;
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const k = (j0 + j) * W + i0 + i, o = j * n + i;
          this.h[k] = ch.h[o]; this.rock[k] = ch.rock[o]; this.loose[k] = ch.loose[o]; this.dist[k] = ch.dist[o]; this.ltype[k] = ch.lt[o];
          if (ch.crust) this.crust[k] = ch.crust[o];
          if (ch.pack) this.pack[k] = ch.pack[o];
        }
      this.everModified.add(ch.key);
      this.dirty.add(ch.key);
      this.physDirty.add(ch.key);
    }
  }
}
