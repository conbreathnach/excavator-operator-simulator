// Detailed procedural excavator model. Built per machine spec; all moving bodies are
// separate groups so the simulation can pose them. Static detail of each rigid body
// is merged per material to keep draw calls low.
import * as THREE from 'three';
import * as G from '../gfx/geom.js';
import { getMaterials } from './materials.js';
import { mirrorGlass } from '../gfx/mirror.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const P3 = (p, x = 0) => new THREE.Vector3(x, p.y, -p.x);
const DARK = 0x2b2c2d, BLACK = 0x151515, STEEL = 0x6c6b68, RUBBER = 0x1a1a1a, HOSE = 0x161616;

function mesh(geo, mat, cast = true, receive = false) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}


// Painted pin boss with a dark retainer plate and bolt on each end (axis X).
function bossParts(r, len, col, x = 0, y = 0, z = 0) {
  const out = [G.paint(G.xf(G.cylX(r, len, 18), x, y, z), col, { noise: 0.05 })];
  for (const sx of [-1, 1]) {
    out.push(G.paint(G.xf(G.cylX(r * 0.66, 0.016 + r * 0.06, 14), x + sx * (len / 2 + 0.006), y, z), 0x2f2f2e));
    out.push(G.paint(G.xf(G.cylX(r * 0.2, 0.02 + r * 0.1, 6), x + sx * (len / 2 + 0.014 + r * 0.03), y, z), 0x8a8a86));
  }
  return out;
}
function boss(b, r, len, col, x, y, z) { for (const g of bossParts(r, len, col, x, y, z)) b.addRaw(g); }

// --------------------------------------------------------------------------- convex hull (2D)
function hull(points) {
  const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of pts) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  upper.pop(); lower.pop();
  return lower.concat(upper); // CCW
}

// Closed polyline with arc-length lookup
class Loop {
  constructor(pts) {
    this.pts = pts;
    this.cum = [0];
    for (let i = 1; i <= pts.length; i++) {
      const a = pts[i - 1], b = pts[i % pts.length];
      this.cum.push(this.cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    this.len = this.cum[pts.length];
  }
  at(s, out) {
    s = ((s % this.len) + this.len) % this.len;
    let lo = 0, hi = this.pts.length;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.cum[m] <= s) lo = m; else hi = m; }
    const a = this.pts[lo], b = this.pts[(lo + 1) % this.pts.length];
    const seg = this.cum[lo + 1] - this.cum[lo];
    const t = seg > 0 ? (s - this.cum[lo]) / seg : 0;
    out.z = a[0] + (b[0] - a[0]) * t;
    out.y = a[1] + (b[1] - a[1]) * t;
    out.tz = (b[0] - a[0]) / (seg || 1);
    out.ty = (b[1] - a[1]) / (seg || 1);
    return out;
  }
}

// --------------------------------------------------------------------------- track shoes
function shoeGeometry(spec, pitch, width) {
  // low-poly but shaped: one extruded side profile per shoe (plate + grousers), boxes for links
  const s = spec.s, b = new G.PartBuilder();
  if (spec.track.rubber) {
    const t = 0.05 * s;
    b.add(G.box(width, t, pitch * 1.02), RUBBER, { noise: 0.06 });
    const lug = G.box(width * 0.42, 0.026 * s, pitch * 0.42);
    b.add(G.xf(lug.clone(), -width * 0.26, t / 2 + 0.013 * s, 0, 0, 0.35), RUBBER);
    b.add(G.xf(lug, width * 0.26, t / 2 + 0.013 * s, 0, 0, -0.35), RUBBER);
    b.add(G.xf(G.box(0.06 * s, 0.05 * s, pitch * 0.4), 0, -t / 2 - 0.02 * s, 0), RUBBER);
    return b.build();
  }
  const tp = 0.03 * s, gh = 0.028 * s, hl = 0.09 * s, gw = 0.012 * s;
  const L = pitch * 0.485;
  const prof = [[-L, -tp / 2], [L, -tp / 2], [L, tp / 2 - 0.004 * s], [L - 0.006 * s, tp / 2]];
  for (const [uf, hf] of [[0.36, 0.55], [0.05, 0.78], [-0.3, 1]]) {
    const u = uf * pitch, h = tp / 2 + gh * hf;
    prof.push([u + gw, tp / 2], [u + gw * 0.55, h], [u - gw * 0.55, h], [u - gw, tp / 2]);
  }
  prof.push([-L + 0.006 * s, tp / 2], [-L, tp / 2 - 0.004 * s]);
  b.add(G.extrudeSide(G.shape(prof), width, 0), STEEL, { noise: 0.12 });
  // chain links: tapered side plates
  const lw = 0.055 * s, lsp = 0.17 * s;
  const link = G.shape([[-pitch * 0.5, -tp / 2], [pitch * 0.5, -tp / 2], [pitch * 0.55, -tp / 2 - hl * 0.55], [pitch * 0.42, -tp / 2 - hl], [-pitch * 0.42, -tp / 2 - hl], [-pitch * 0.55, -tp / 2 - hl * 0.55]]);
  for (const sx of [-1, 1]) b.add(G.xf(G.extrudeSide(link, lw, 0), sx * lsp, 0, 0), 0x4a4946, { noise: 0.1 });
  b.add(G.xf(G.cylX(0.03 * s, lsp * 2 + lw * 1.3, 6), 0, -tp / 2 - hl * 0.5, -pitch * 0.5), 0x3c3b39);
  return b.build();
}

function sprocketGeometry(r, teeth, width, s) {
  const pts = [];
  const rr = r * 0.86, rt = r * 1.04;
  for (let i = 0; i < teeth; i++) {
    const a0 = (i / teeth) * Math.PI * 2, da = (Math.PI * 2) / teeth;
    pts.push([Math.cos(a0) * rr, Math.sin(a0) * rr]);
    pts.push([Math.cos(a0 + da * 0.3) * rt, Math.sin(a0 + da * 0.3) * rt]);
    pts.push([Math.cos(a0 + da * 0.55) * rt, Math.sin(a0 + da * 0.55) * rt]);
    pts.push([Math.cos(a0 + da * 0.82) * rr, Math.sin(a0 + da * 0.82) * rr]);
  }
  const sh = G.shape(pts);
  const hole = new THREE.Path();
  hole.absarc(0, 0, r * 0.35, 0, Math.PI * 2, true);
  sh.holes.push(hole);
  const g = G.extrudeFront(sh, width, 0.008 * s, 1, 4);
  g.rotateY(Math.PI / 2); // disc in YZ plane, axis X
  return g;
}

// --------------------------------------------------------------------------- undercarriage
// --------------------------------------------------------------------------- wheeled chassis
// Two axles with twin tyres (the front one steers), a box frame between them, the swing bearing on
// top and, at the back, two outrigger legs that swing out and down onto their pads.
function buildWheelChassis(spec, livery, M) {
  const s = spec.s, T = spec.track, Wh = spec.wheels, O = spec.outriggers;
  const grp = new THREE.Group();
  grp.name = 'undercarriage';
  const { R, tw, gap, wb, gauge } = Wh;
  const set = 2 * tw + gap;
  const frameCol = livery.trim === 0xd8d8d0 ? 0x3a3a3a : DARK;
  const fb = new G.PartBuilder();
  const top = T.height;
  // main frame: a box girder from the blade mount to the outrigger box
  const fw = gauge - set - 0.14 * s;
  const z0 = -(wb / 2 + R * 0.75), z1 = O.z + 0.12 * s;
  fb.add(G.xf(G.roundBox(fw, top - R * 0.7, z1 - z0, 0.05 * s), 0, (top + R * 0.7) / 2, (z0 + z1) / 2), frameCol, { noise: 0.05, dirt: 0.6, dirtY: top, dirtRange: 0.6 });
  // axles and their housings, the steering cylinder on the front one
  for (const z of [-wb / 2, wb / 2]) {
    fb.add(G.xf(G.cylX(0.11 * s, gauge - set * 0.6, 14), 0, R, z), 0x303030, { dirt: 0.7, dirtY: R, dirtRange: 0.3 });
    fb.add(G.xf(G.roundBox(0.5 * s, 0.26 * s, 0.34 * s, 0.04 * s), 0, R + 0.05 * s, z), 0x3a3a3a, { dirt: 0.6, dirtY: R, dirtRange: 0.3 });
  }
  fb.add(G.xf(G.cylX(0.04 * s, gauge * 0.6, 8), 0, R + 0.02 * s, -wb / 2 - 0.2 * s), 0xbdbdbd);
  // outrigger box at the back, toolbox and steps on the sides
  fb.add(G.xf(G.roundBox(2 * O.x + 0.2 * s, 0.42 * s, 0.38 * s, 0.04 * s), 0, O.y, O.z), frameCol, { dirt: 0.6, dirtY: O.y, dirtRange: 0.5 });
  for (const sx of [-1, 1]) fb.add(G.xf(G.roundBox(0.06 * s, 0.22 * s, 0.7 * s, 0.02 * s), sx * (fw / 2 + 0.03 * s), top - 0.25 * s, 0), 0x3a3a3a);
  // swing bearing
  const deck = spec.house.deck, ringR = 0.62 * s;
  fb.add(G.lathe([[ringR * 0.8, top - 0.01], [ringR, top - 0.01], [ringR, deck - 0.06 * s], [ringR * 1.04, deck - 0.05 * s], [ringR * 1.04, deck], [ringR * 0.8, deck]], 28), 0x333333);
  grp.add(mesh(fb.build(), M.paint, true, true));

  // tyres: twin sets, the tread lugs show them turning
  const tyre = [[R * 0.58, -tw / 2], [R * 0.9, -tw / 2], [R * 0.985, -tw * 0.4], [R, -tw * 0.3], [R, tw * 0.3], [R * 0.985, tw * 0.4], [R * 0.9, tw / 2], [R * 0.58, tw / 2]];
  const tb = new G.PartBuilder();
  for (const dx of [-(tw + gap) / 2, (tw + gap) / 2]) {
    tb.add(G.xf(G.latheX(tyre, 26), dx, 0, 0), RUBBER, { noise: 0.1 });
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      tb.add(G.xf(G.box(tw * 0.42, 0.035 * s, 0.07 * s), dx + (i % 2 ? 0.25 : -0.25) * tw, Math.cos(a) * R, Math.sin(a) * R, a, 0, 0), RUBBER);
    }
  }
  const rb = new G.PartBuilder();
  for (const dx of [-(tw + gap) / 2, (tw + gap) / 2]) {
    rb.add(G.xf(G.latheX([[0.001, -tw * 0.46], [R * 0.6, -tw * 0.46], [R * 0.6, tw * 0.46], [0.001, tw * 0.46]], 20), dx, 0, 0), 0x8c8c86, { noise: 0.06 });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      rb.add(G.xf(G.cylX(0.022 * s, tw * 0.98, 6), dx, Math.cos(a) * R * 0.3, Math.sin(a) * R * 0.3), 0x555555);
    }
  }
  rb.add(G.xf(G.cylX(0.12 * s, set * 0.95, 14), 0, 0, 0), 0x6a6a64);
  const tyreGeo = tb.build(), rimGeo = rb.build();
  const spins = [], steers = [];
  const xs = [-gauge / 2, gauge / 2];
  for (const z of [-wb / 2, wb / 2]) {
    for (const x of xs) {
      const hub = new THREE.Group();
      hub.position.set(x, R, z);
      const spin = new THREE.Group();
      spin.add(mesh(tyreGeo, M.rubber), mesh(rimGeo, M.steel));
      hub.add(spin);
      grp.add(hub);
      spins.push({ spin, side: x < 0 ? 0 : 1 });
      if (z < 0) steers.push(hub);
    }
  }
  // outriggers: legs hinged on the back box, swung down onto pads that stay level
  const legs = [];
  const lb = new G.PartBuilder();
  lb.add(G.xf(G.roundBox(0.2 * s, O.L, 0.26 * s, 0.03 * s), 0, -O.L / 2, 0), livery.paint, { dirt: 0.7, dirtY: -O.L, dirtRange: O.L });
  lb.add(G.xf(G.cylZ(0.09 * s, 0.32 * s, 12), 0, 0, 0), 0x3a3a3a);
  lb.add(G.xf(G.cylX(0.05 * s, 0.3 * s, 10), 0, -O.L * 0.55, 0), 0xbdbdbd);
  const legGeo = lb.build();
  const pb = new G.PartBuilder();
  pb.add(G.xf(G.roundBox(O.pad * 1.6, 0.06 * s, O.pad * 1.6, 0.015 * s), 0, -0.03 * s, 0), 0x2e2e2e, { dirt: 0.8, dirtY: -0.06 * s, dirtRange: 0.1 });
  pb.add(G.xf(G.cylZ(0.05 * s, 0.14 * s, 10), 0, 0.03 * s, 0), 0x3a3a3a);
  const padGeo = pb.build();
  for (const sx of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(sx * O.x, O.y, O.z);
    const leg = mesh(legGeo, M.paint);
    pivot.add(leg);
    const pad = mesh(padGeo, M.paint);
    pad.position.y = -O.L;
    pivot.add(pad);
    grp.add(pivot);
    legs.push({ pivot, pad, sx });
  }
  const STOW = O.stow ?? 2.85, DOWN = O.down ?? 0.72;
  const outriggers = {
    legs, STOW, DOWN,
    angle: (f) => STOW + (DOWN - STOW) * f,
    // pad sole (undercarriage frame) for a deployment 0..1
    padAt(sx, f, out) {
      const a = this.angle(f);
      return out.set(sx * (O.x + Math.sin(a) * O.L), O.y - Math.cos(a) * O.L - 0.06 * s, O.z);
    },
    set(f) {
      const a = this.angle(f);
      for (const L of legs) { L.pivot.rotation.z = L.sx * a; L.pad.rotation.z = -L.sx * a; }
    },
  };
  outriggers.set(0);
  const track = {
    xs, rW: R, wheels: spins, offset: [0, 0], wheeled: true,
    footprint: { length: wb, width: set, gauge, zS: wb / 2, zI: -wb / 2 },
    update(offL, offR) {
      this.offset[0] = offL; this.offset[1] = offR;
      for (const w of spins) w.spin.rotation.x = -this.offset[w.side] / R;
    },
    setSteer(a) { for (const h of steers) h.rotation.y = -a; },
  };
  return { group: grp, track, outriggers };
}

export function buildUndercarriage(spec, livery, M, centre = true) {
  if (spec.wheels) return buildWheelChassis(spec, livery, M);
  const s = spec.s, T = spec.track;
  const grp = new THREE.Group();
  grp.name = 'undercarriage';
  const rubber = !!T.rubber;
  const tPlate = rubber ? 0.05 * s : 0.03 * s;
  const gh = rubber ? 0.03 * s : 0.028 * s;
  const ext = (rubber ? 0.0 : 0.09 * s) + tPlate / 2;
  const Ht = T.height, Lt = T.length;
  const yW = Ht / 2 + 0.01 * s;
  const rW = Ht - yW - ext - tPlate / 2 - gh;
  const zS = Lt / 2 - (rW + ext + tPlate / 2 + gh);
  const zI = -zS;
  const rR = (rubber ? 0.075 : 0.1) * s;
  const yR = gh + tPlate / 2 + ext + rR;
  const rC = 0.07 * s;
  const yC = yW + rW - rC;
  const nR = T.rollers, nC = T.carriers;
  const rollersZ = [];
  for (let i = 0; i < nR; i++) rollersZ.push(zI + rW * 0.95 + ((zS - rW * 0.95) - (zI + rW * 0.95)) * (nR === 1 ? 0.5 : i / (nR - 1)));
  const carriersZ = [];
  for (let i = 0; i < nC; i++) carriersZ.push(zI * 0.5 + (zS * 0.5 - zI * 0.5) * (nC === 1 ? 0.5 : i / (nC - 1)));
  // loop path in (z, y)
  const pts = [];
  const circ = (cz, cy, r, n) => { for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; pts.push([cz + Math.cos(a) * r, cy + Math.sin(a) * r]); } };
  circ(zS, yW, rW + ext, 40);
  circ(zI, yW, rW + ext, 40);
  for (const z of rollersZ) circ(z, yR, rR + ext, 16);
  for (const z of carriersZ) circ(z, yC, rC + ext, 12);
  const loop = new Loop(hull(pts));
  // slight sag on the top run between carriers is ignored (hull is taut)
  const pitchTarget = rubber ? 0.11 * s : 0.19 * s;
  const nShoes = Math.round(loop.len / pitchTarget);
  const pitch = loop.len / nShoes;
  const shoeW = T.shoe;
  const shoeGeo = shoeGeometry(spec, pitch, shoeW);
  const shoes = new THREE.InstancedMesh(shoeGeo, rubber ? M.rubber : M.steel, nShoes * 2);
  shoes.castShadow = true;
  shoes.receiveShadow = true;
  shoes.frustumCulled = false;
  grp.add(shoes);

  const xs = [-T.gauge / 2, T.gauge / 2];
  // static frame parts
  const fb = new G.PartBuilder(); // painted dark frame
  const frameCol = livery.trim === 0xd8d8d0 ? 0x3a3a3a : DARK;
  for (const x of xs) {
    // track frame side beam with chamfered ends (side profile in u=-z, v=y)
    const yb = yR + rR * 0.15, yt = yC - rC * 0.2 - 0.02 * s;
    const zf = zI + rW * 0.35, zr = zS - rW * 0.4;
    const prof = [[-zf, yb + (yt - yb) * 0.45], [-(zf + 0.25 * s), yb], [-(zr - 0.3 * s), yb], [-zr, yb + (yt - yb) * 0.4], [-(zr - 0.12 * s), yt], [-(zf + 0.2 * s), yt]];
    const beam = G.extrudeSide(G.filletShape(prof, 0.05 * s), shoeW * 0.52, 0.02 * s);
    fb.add(G.xf(beam, x, 0, 0), frameCol, { noise: 0.05, dirt: 0.6, dirtY: yt, dirtRange: (yt - yb) * 1.4 });
    // track guard plates along the bottom
    const guard = G.roundBox(0.025 * s, rR * 1.2, (zS - zI) * 0.62, 0.008 * s);
    for (const gx of [-1, 1]) fb.add(G.xf(guard.clone(), x + gx * (shoeW * 0.24), yR + rR * 0.3, (zS + zI) / 2), frameCol, { dirt: 0.7, dirtY: yR + rR, dirtRange: rR * 2 });
    // idler recoil housing
    fb.add(G.xf(G.roundBox(shoeW * 0.3, rW * 0.6, rW * 1.4, 0.03 * s), x, yW, zI + rW * 1.3), frameCol, { dirt: 0.4, dirtY: yW, dirtRange: 0.4 });
    // travel motor housing (inner side of sprocket)
    const motorX = x - Math.sign(x) * (shoeW * 0.32);
    fb.add(G.xf(G.latheX([[0.001, -0.1 * s], [rW * 0.62, -0.1 * s], [rW * 0.66, -0.06 * s], [rW * 0.66, 0.06 * s], [rW * 0.5, 0.12 * s], [0.001, 0.12 * s]], 20), motorX, yW, zS), 0x3d3d3c, { dirt: 0.3, dirtY: yW, dirtRange: 0.3 });
    // bolt ring on motor
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      fb.add(G.xf(G.cylX(0.016 * s, 0.03 * s, 6), motorX - Math.sign(x) * 0.12 * s, yW + Math.cos(a) * rW * 0.48, zS + Math.sin(a) * rW * 0.48), 0x555555);
    }
  }
  if (centre) {
    // car body (centre frame) between tracks
    const cbW = T.gauge - shoeW * 0.5;
    const cbY0 = yR + rR * 0.6, cbY1 = Math.max(cbY0 + 0.25 * s, Ht * 0.92);
    const cbL = Math.min(Lt * 0.42, 1.9 * s);
    const cbProf = [[cbL / 2 + 0.25 * s, cbY0 + 0.05 * s], [cbL / 2, cbY1], [-cbL / 2, cbY1], [-cbL / 2 - 0.25 * s, cbY0 + 0.05 * s], [-cbL / 2 + 0.1 * s, cbY0], [cbL / 2 - 0.1 * s, cbY0]];
    fb.add(G.extrudeSide(G.filletShape(cbProf, 0.04 * s), cbW, 0.03 * s), frameCol, { dirt: 0.5, dirtY: cbY1, dirtRange: 0.5 });
    // swing bearing ring
    const deck = spec.house.deck;
    const ringR = 0.62 * s;
    fb.add(G.lathe([[ringR * 0.8, cbY1 - 0.01], [ringR, cbY1 - 0.01], [ringR, deck - 0.06 * s], [ringR * 1.04, deck - 0.05 * s], [ringR * 1.04, deck], [ringR * 0.8, deck]], 28), 0x333333);
  }
  // grease/swing gear cover detail
  grp.add(mesh(fb.build(), M.paint, true, true));

  // wheels: sprockets & idlers (rotating), rollers (instanced, rotating)
  const wheels = [];
  const sprGeo = G.merge([G.paint(sprocketGeometry(rW * 1.0, rubber ? 14 : 21, 0.07 * s, s), 0x3a3a38, { noise: 0.1 })]);
  const idlerGeo = G.merge([G.paint(G.latheX([[0.001, -shoeW * 0.2], [rW * 0.5, -shoeW * 0.2], [rW * 0.96, -shoeW * 0.18], [rW * 0.96, -0.03 * s], [rW + ext * 0.7, -0.02 * s], [rW + ext * 0.7, 0.02 * s], [rW * 0.96, 0.03 * s], [rW * 0.96, shoeW * 0.18], [rW * 0.5, shoeW * 0.2], [0.001, shoeW * 0.2]], 28), 0x3f3e3c, { noise: 0.08 })]);
  for (const x of xs) {
    const spr = mesh(sprGeo, M.steel);
    spr.position.set(x, yW, zS);
    grp.add(spr);
    const idl = mesh(idlerGeo, M.steel);
    idl.position.set(x, yW, zI);
    grp.add(idl);
    wheels.push(spr, idl);
  }
  const rollerGeo = G.merge([G.paint(G.latheX([[0.001, -shoeW * 0.3], [rR * 0.6, -shoeW * 0.3], [rR * 1.05, -0.16 * s], [rR * 1.05, -0.12 * s], [rR * 0.85, -0.1 * s], [rR * 0.85, 0.1 * s], [rR * 1.05, 0.12 * s], [rR * 1.05, 0.16 * s], [rR * 0.6, shoeW * 0.3], [0.001, shoeW * 0.3]], 14), 0x3c3b39, { noise: 0.1 })]);
  const nRollInst = xs.length * (nR + nC);
  const rollers = new THREE.InstancedMesh(rollerGeo, M.steel, nRollInst);
  rollers.castShadow = true;
  rollers.frustumCulled = false;
  grp.add(rollers);
  const rollerPos = [];
  for (const x of xs) {
    for (const z of rollersZ) rollerPos.push([x, yR, z, rR]);
    for (const z of carriersZ) rollerPos.push([x, yC, z, rC]);
  }

  const track = {
    loop, nShoes, pitch, shoes, xs, wheels, rollers, rollerPos, rW: rW + ext,
    offset: [0, 0],
    footprint: { length: (zS - zI) + rW * 0.6, width: shoeW, gauge: T.gauge, zS, zI },
    update(offL, offR) {
      this.offset[0] = offL; this.offset[1] = offR;
      const o = {}, m = new THREE.Matrix4(), X = V(1, 0, 0), Y = V(), Z = V();
      for (let side = 0; side < 2; side++) {
        const off = this.offset[side];
        for (let i = 0; i < nShoes; i++) {
          loop.at(i * pitch + off, o);
          // outward normal for CCW loop in (z,y): (ty, -tz)
          const nz = o.ty, ny = -o.tz;
          Y.set(0, ny, nz);
          Z.set(0, -nz, ny);
          m.makeBasis(X, Y, Z);
          m.setPosition(xs[side], o.y, o.z);
          shoes.setMatrixAt(side * nShoes + i, m);
        }
      }
      shoes.instanceMatrix.needsUpdate = true;
      for (let w = 0; w < wheels.length; w++) wheels[w].rotation.x = -this.offset[w < 2 ? 0 : 1] / this.rW;
      const q = new THREE.Quaternion(), e = new THREE.Euler(), sc = V(1, 1, 1);
      for (let i = 0; i < rollerPos.length; i++) {
        const [x, y, z, r] = rollerPos[i];
        e.set(-this.offset[x < 0 ? 0 : 1] / r, 0, 0);
        q.setFromEuler(e);
        m.compose(V(x, y, z), q, sc);
        rollers.setMatrixAt(i, m);
      }
      rollers.instanceMatrix.needsUpdate = true;
    },
  };
  // fix wheel/side mapping for rotation (wheels pushed as [sprL, idlL, sprR, idlR])
  track.update = track.update.bind(track);
  track.update(0, 0);
  return { group: grp, track };
}

// --------------------------------------------------------------------------- dozer blade
function buildBlade(spec, livery, M, under) {
  const s = spec.s, B = spec.blade, T = spec.track;
  const pivot = new THREE.Group();
  pivot.name = 'bladePivot';
  const Wl = spec.wheels;
  const zPivot = Wl ? -(Wl.wb / 2 + Wl.R * 0.72) : -T.length * 0.22;
  const yPivot = Wl ? Wl.R * 1.05 : T.height * 0.45;
  pivot.position.set(0, yPivot, zPivot);
  const reach = B.reach + zPivot;
  const b = new G.PartBuilder();
  const W = Math.max(B.width, T.gauge + T.shoe), H = B.height;
  // curved (concave) moldboard: the cutting edge leads, the face curls back and over the top
  const prof = [];
  const yb = -yPivot + 0.03 * s;
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const a = -1.05 + t * 1.9;
    const u = reach - 0.03 * s - (1 - Math.cos(a)) * H * 0.32 + (t < 0.2 ? 0 : 0) ;
    prof.push([u, yb + (Math.sin(a) - Math.sin(-1.05)) / (Math.sin(0.85) - Math.sin(-1.05)) * (H - 0.03 * s)]);
  }
  const back = prof.map((p, i) => [p[0] - 0.06 * s - (i === 0 || i === prof.length - 1 ? 0 : 0.03 * s), p[1]]);
  const board = G.shape([...prof, ...back.reverse()]);
  b.add(G.extrudeSide(board, W, 0.012 * s, 1, 2), livery.paint, { dirt: 0.8, dirtY: -yPivot + H * 0.6, dirtRange: H });
  // end plates
  for (const sx of [-1, 1]) {
    const ep = G.filletShape([[reach - 0.12 * s, -yPivot + 0.02 * s], [reach + 0.06 * s, -yPivot + 0.02 * s], [reach + 0.06 * s, -yPivot + H], [reach - 0.18 * s, -yPivot + H * 0.9]], 0.02 * s);
    b.add(G.xf(G.extrudeSide(ep, 0.025 * s, 0.006 * s), sx * (W / 2 - 0.012 * s), 0, 0), livery.paint, { dirt: 0.8, dirtY: -yPivot + H * 0.5, dirtRange: H });
  }
  // cutting edge
  b.add(G.xf(G.roundBox(W, 0.05 * s, 0.05 * s, 0.01 * s), 0, -yPivot + 0.03 * s, -reach - 0.02 * s), 0x3a3a3a, { dirt: 0.5, dirtY: -yPivot + 0.1, dirtRange: 0.1 });
  // push arms
  for (const sx of [-1, 1]) {
    const armX = sx * (Wl ? Math.min(T.gauge / 2 - T.shoe * 0.5 - 0.2 * s, W * 0.3) : T.gauge / 2 - T.shoe * 0.5 - 0.04 * s);
    b.add(G.xf(G.roundBox(0.09 * s, 0.14 * s, reach, 0.02 * s), armX, -0.02 * s, -reach / 2 + 0.05 * s, 0.12), livery.paint, { dirt: 0.5, dirtY: 0, dirtRange: 0.3 });
    b.add(G.xf(G.cylX(0.06 * s, 0.14 * s, 12), armX, 0, 0), 0x4a4a4a);
  }
  // cross brace
  b.add(G.xf(G.roundBox(T.gauge - T.shoe, 0.1 * s, 0.1 * s, 0.02 * s), 0, H * 0.2 - yPivot * 0.3, -reach * 0.7), livery.paint);
  const m = mesh(b.build(), M.paint);
  pivot.add(m);
  // lift cylinder: base on car body (fixed), rod on blade frame
  under.add(pivot);
  const cylBase = Wl ? V(0, T.height * 0.85, zPivot + 0.25 * s) : V(0, T.height * 0.82, -T.length * 0.28);
  const cylRodLocal = V(0, H * 0.35 - yPivot * 0.2, -reach * 0.72); // in pivot frame
  return { pivot, cylBase, cylRodLocal, width: W, height: H, reach, yPivot, zPivot };
}

// --------------------------------------------------------------------------- hydraulic cylinder
function buildCylinder(M, rB, Lmin, Lmax, s, paintCol, twin = 0) {
  // Group at base pin, local -Z points at rod pin. Call set(L).
  const grp = new THREE.Group();
  const eye = rB * 1.05;
  const barrelEnd = Math.max(Lmin - eye * 1.6, eye * 2.5);
  const rodLen = Math.max(Lmin - eye * 1.2, Lmax - barrelEnd + eye * 0.6);
  const rR = rB * 0.58;
  const bb = new G.PartBuilder();
  const xs = twin ? [-twin, twin] : [0];
  for (const x of xs) {
    // base eye boss + barrel + gland, lathed along u
    const prof = [[0.001, eye * 0.4], [rB * 0.75, eye * 0.4], [rB * 0.92, eye * 0.9], [rB, eye * 1.2], [rB, barrelEnd - rB * 0.5], [rB * 1.12, barrelEnd - rB * 0.45], [rB * 1.12, barrelEnd - 0.01], [rR * 1.25, barrelEnd], [0.001, barrelEnd]];
    const lg = G.lathe(prof, 18);
    lg.rotateX(-Math.PI / 2);
    bb.add(G.xf(lg, x, 0, 0), paintCol, { noise: 0.05 });
    bb.add(G.xf(G.cylX(eye, rB * 1.5, 16), x, 0, 0), paintCol);
    // hydraulic ports
    bb.add(G.xf(G.cyl(rB * 0.22, rB * 0.5, 8), x, rB * 1.05, -eye * 1.4), 0x444444);
    bb.add(G.xf(G.cyl(rB * 0.22, rB * 0.5, 8), x, rB * 1.05, -(barrelEnd - rB * 0.9)), 0x444444);
  }
  const barrel = mesh(bb.build(), M.paint);
  grp.add(barrel);
  const rb = new G.PartBuilder();
  for (const x of xs) {
    const rodG = G.cyl(rR, rodLen - eye * 0.6, 14);
    rodG.rotateX(Math.PI / 2);
    rb.add(G.xf(rodG, x, 0, (rodLen + eye * 0.6) / 2), 0xffffff);
  }
  const rod = mesh(rb.build(), M.chrome);
  const eb = new G.PartBuilder();
  for (const x of xs) {
    eb.add(G.xf(G.cylX(eye * 0.95, rB * 1.2, 14), x, 0, 0), 0x3a3a3a);
    eb.add(G.xf(G.cylZ(rR * 1.15, eye * 0.9, 12), x, 0, eye * 0.6), 0x3a3a3a);
  }
  const rodEnd = mesh(eb.build(), M.paint);
  const rodGrp = new THREE.Group();
  rodGrp.add(rod, rodEnd);
  grp.add(rodGrp);
  return {
    group: grp, rodGrp, Lmin, Lmax,
    set(a2, b2, len) {
      // a2,b2: base/rod pins in the parent's arm-plane coordinates
      grp.position.set(grp.position.x, a2.y, -a2.x);
      grp.rotation.x = Math.atan2(b2.y - a2.y, b2.x - a2.x);
      rodGrp.position.z = -len;
    },
  };
}

// --------------------------------------------------------------------------- house
function buildHouse(spec, livery, M, arm) {
  const s = spec.s, H = spec.house, C = spec.cab;
  const grp = new THREE.Group();
  grp.name = 'house';
  const Wh = H.width, R = H.tail, deck = H.deck;
  const hoodY = H.hood - deck;
  const floorY = C.floor - deck, roofY = C.roof - deck;
  const zFront = -Math.max(C.len * 0.92, 0.6 * R);
  const zArc = Math.sqrt(Math.max(0.01, R * R - (Wh / 2) * (Wh / 2)));
  const outline = [];
  outline.push([-Wh / 2, zFront], [Wh / 2, zFront], [Wh / 2, zArc]);
  const a0 = Math.atan2(zArc, Wh / 2), a1 = Math.PI - a0;
  for (let i = 1; i < 16; i++) { const a = a0 + ((a1 - a0) * i) / 16; outline.push([Math.cos(a) * R, Math.sin(a) * R]); }
  outline.push([-Wh / 2, zArc]);
  const pb = new G.PartBuilder();
  const deckT = 0.22 * s;
  // deck / main frame
  pb.add(G.extrudeUp(outline, deckT, 0.03 * s, 0, 2, 8, 0.05 * s), DARK, { noise: 0.05 });
  // counterweight: rear part of outline
  const zCW = H.zeroTail ? R * 0.15 : R * 0.56;
  const cwOutline = outline.filter((p) => p[1] > zCW + 0.05);
  const xAtCW = Math.min(Wh / 2, Math.sqrt(Math.max(0, R * R - zCW * zCW)));
  cwOutline.unshift([xAtCW, zCW]);
  cwOutline.push([-xAtCW, zCW]);
  const cwTop = hoodY - (H.zeroTail ? 0.06 : 0.05) * s;
  pb.add(G.extrudeUp(cwOutline.map((p) => [p[0], p[1]]), cwTop - deckT * 0.6, 0.12 * s, deckT * 0.6, 3, 10), livery.paint, { noise: 0.04, dirt: 0.25, dirtY: deckT + 0.3 * s, dirtRange: 0.4 });
  // engine hood
  const hz0 = H.zeroTail ? -R * 0.05 : zCW - 1.3 * s, hz1 = zCW + 0.15 * s;
  pb.add(G.extrudeUp([[-Wh / 2 + 0.03 * s, hz0], [Wh / 2 - 0.03 * s, hz0], [Wh / 2 - 0.03 * s, hz1], [-Wh / 2 + 0.03 * s, hz1]], hoodY - deckT, 0.09 * s, deckT, 3, 8, 0.05 * s), livery.paint, { noise: 0.04 });
  // hood louvres (right side panel and top)
  for (let i = 0; i < 9; i++) {
    const z = hz0 + 0.15 * s + i * ((hz1 - hz0 - 0.3 * s) / 8);
    pb.add(G.xf(G.roundBox(0.02 * s, (hoodY - deckT) * 0.45, 0.035 * s, 0.006 * s), Wh / 2 - 0.02 * s, deckT + (hoodY - deckT) * 0.48, z), 0x1d1d1d);
    pb.add(G.xf(G.roundBox(Wh * 0.32, 0.015 * s, 0.035 * s, 0.006 * s), Wh * 0.12, hoodY + 0.004 * s, z), 0x1d1d1d);
  }
  // right side compartments (fuel/hydraulic tanks, toolbox)
  const rcX0 = H.zeroTail ? Wh * 0.12 : arm.boomW * 0.5 + 0.28 * s, rcX1 = Wh / 2 - 0.02 * s;
  const rcTop = H.zeroTail ? floorY + 0.25 * s : floorY + 0.62 * s;
  pb.add(G.extrudeUp([[rcX0, zFront + 0.04 * s], [rcX1, zFront + 0.04 * s], [rcX1, hz0 + 0.02 * s], [rcX0, hz0 + 0.02 * s]], rcTop - deckT, 0.06 * s, deckT, 2, 6, 0.04 * s), livery.paint, { noise: 0.04 });
  // panel seams and handles
  const segs = 3;
  for (let i = 1; i < segs; i++) {
    const z = zFront + ((hz0 - zFront) * i) / segs;
    pb.add(G.xf(G.box(0.012 * s, (rcTop - deckT) * 0.86, 0.01 * s), rcX1 + 0.003 * s, deckT + (rcTop - deckT) * 0.5, z), 0x202020);
  }
  for (let i = 0; i < segs; i++) {
    const z = zFront + ((hz0 - zFront) * (i + 0.5)) / segs;
    pb.add(G.xf(G.roundBox(0.03 * s, 0.03 * s, 0.14 * s, 0.01 * s), rcX1 + 0.012 * s, deckT + (rcTop - deckT) * 0.72, z), 0x222222);
  }
  // fuel cap & tank top detail
  pb.add(G.xf(G.cyl(0.07 * s, 0.05 * s, 14), (rcX0 + rcX1) / 2, rcTop + 0.02 * s, (zFront + hz0) / 2 + 0.2 * s), 0x2a2a2a);
  // steps (tread plate)
  const tb = new G.PartBuilder();
  if (!H.zeroTail) {
    tb.add(G.xf(G.box(0.45 * s, 0.03 * s, 0.3 * s), Wh / 2 - 0.25 * s, deckT * 0.9, zFront - 0.12 * s), 0xb0b0aa);
    tb.add(G.xf(G.box(Wh / 2 - rcX0 - 0.08 * s, 0.02 * s, (hz0 - zFront) * 0.95), (rcX0 + rcX1) / 2, rcTop + 0.012 * s, (zFront + hz0) / 2), 0xa8a8a2);
  }
  // boom foot brackets / swing post
  const boomBase = new THREE.Group();
  boomBase.name = 'boomBase';
  let F;
  if (spec.boom.swing) {
    const post = V(0, 0.35 * s, zFront - 0.14 * s);
    boomBase.position.copy(post);
    F = V(0, 0.55 * s, -0.3 * s); // relative to boomBase
    // swing post knuckle on the house
    pb.add(G.xf(G.cyl(0.13 * s, 0.6 * s, 16), 0, post.y, post.z), DARK);
    pb.add(G.xf(G.roundBox(0.4 * s, 0.18 * s, 0.35 * s, 0.04 * s), 0, post.y - 0.18 * s, post.z + 0.12 * s), DARK);
  } else {
    F = V(arm.boomX, 0.92 * s, -0.62 * s);
    boomBase.position.set(0, 0, 0);
  }
  grp.add(boomBase);
  // brackets drawn on the boom base so they swing with it
  const bb = new G.PartBuilder();
  const lugW = 0.06 * s;
  const footR = arm.boomH.foot * 0.55;
  for (const sx of [-1, 1]) {
    const x = F.x + sx * (arm.boomW / 2 + lugW / 2 + 0.01 * s);
    const lug = G.filletShape([[-(0.35 * s), -F.y + (spec.boom.swing ? -0.15 * s : deckT)], [0.55 * s, -F.y + (spec.boom.swing ? -0.15 * s : deckT)], [0.2 * s, 0], [0, footR], [-footR * 1.2, 0.05 * s]], 0.05 * s);
    const g = G.extrudeSide(lug, lugW, 0.012 * s);
    bb.add(G.xf(g, x, F.y, F.z), livery.paint, { noise: 0.04 });
    boss(bb, footR * 0.62, lugW * 1.3, livery.paint, x + sx * 0.01 * s, F.y, F.z);
  }
  // boom cylinder base brackets
  const Bp = V(F.x, F.y + arm.B.y, F.z - arm.B.x);
  const twin = !spec.boom.swing;
  const bcylR = (twin ? 0.075 : 0.085) * s;
  const bcylX = twin ? arm.boomW / 2 + bcylR + 0.03 * s : 0;
  for (const sx of twin ? [-1, 1] : [0]) {
    for (const lx of [-1, 1]) {
      const x = F.x + sx * bcylX + lx * (bcylR + 0.03 * s);
      bb.add(G.xf(G.roundBox(0.035 * s, 0.22 * s, 0.25 * s, 0.015 * s), x, Bp.y - 0.04 * s, Bp.z + 0.02 * s), DARK);
    }
  }
  if (spec.boom.swing) {
    // swing bracket body
    bb.add(G.xf(G.roundBox(0.36 * s, 0.8 * s, 0.32 * s, 0.05 * s), 0, 0.2 * s, -0.12 * s), livery.paint);
    bb.add(G.xf(G.cyl(0.11 * s, 0.75 * s, 16), 0, 0.02 * s, 0), DARK);
  }
  const boomBaseMesh = mesh(bb.build(), M.paint);
  boomBase.add(boomBaseMesh);

  // exhaust stack & air cleaner
  const exhaust = H.zeroTail ? [Wh * 0.32, hoodY + 0.18 * s, zCW + 0.2 * s] : [Wh * 0.3, hoodY + 0.36 * s, zCW - 0.25 * s];
  if (!H.zeroTail) {
    pb.add(G.xf(G.lathe([[0.065 * s, 0], [0.065 * s, 0.32 * s], [0.07 * s, 0.34 * s], [0.07 * s, 0.38 * s]], 14), Wh * 0.3, hoodY - 0.02 * s, zCW - 0.25 * s), 0x2a2a2a);
    pb.add(G.xf(G.lathe([[0.09 * s, 0], [0.1 * s, 0.05 * s], [0.1 * s, 0.25 * s], [0.08 * s, 0.3 * s], [0.03 * s, 0.32 * s]], 14), -Wh * 0.05, hoodY - 0.02 * s, zCW - 0.55 * s), 0x2c2c2c);
  } else {
    pb.add(G.xf(G.lathe([[0.035 * s, 0], [0.035 * s, 0.18 * s], [0.04 * s, 0.2 * s]], 10), Wh * 0.32, hoodY - 0.02 * s, zCW + 0.2 * s), 0x2a2a2a);
  }
  // counterweight lifting eyes
  if (!H.zeroTail) for (const sx of [-1, 1]) pb.add(G.xf(G.torus(0.06 * s, 0.018 * s, 6, 12, Math.PI), sx * Wh * 0.25, cwTop + 0.02 * s, R * 0.8, 0, Math.PI / 2, 0), 0x333333);
  // rear lights recesses
  const lights = new G.PartBuilder();
  for (const sx of [-1, 1]) lights.add(G.xf(G.roundBox(0.12 * s, 0.06 * s, 0.02 * s, 0.01 * s), sx * Wh * 0.3, cwTop * 0.62, Math.sqrt(Math.max(0, R * R - (Wh * 0.3) ** 2)) - 0.005 * s), 0xffffff);

  // handrails (right side, top)
  const rails = new G.PartBuilder();
  if (!H.zeroTail) {
    const ry = rcTop + 0.55 * s;
    rails.add(G.tube([[Wh / 2 - 0.05 * s, rcTop, zFront + 0.1 * s], [Wh / 2 - 0.05 * s, ry, zFront + 0.12 * s], [Wh / 2 - 0.05 * s, ry, hz0 - 0.1 * s], [Wh / 2 - 0.05 * s, rcTop, hz0 - 0.05 * s]], 0.018 * s, 24, 6), livery.paint);
    rails.add(G.tube([[Wh * 0.38, hoodY, hz0 + 0.1 * s], [Wh * 0.38, hoodY + 0.35 * s, hz0 + 0.15 * s], [Wh * 0.38, hoodY + 0.35 * s, hz1 - 0.4 * s], [Wh * 0.38, hoodY, hz1 - 0.35 * s]], 0.017 * s, 24, 6), livery.paint);
    // mirror on handrail
    rails.add(G.tube([[Wh / 2 - 0.05 * s, ry, zFront + 0.12 * s], [Wh / 2 + 0.05 * s, ry + 0.2 * s, zFront + 0.05 * s], [Wh / 2 + 0.1 * s, ry + 0.4 * s, zFront]], 0.012 * s, 10, 5), DARK);
    rails.add(G.xf(G.roundBox(0.03 * s, 0.32 * s, 0.22 * s, 0.02 * s), Wh / 2 + 0.11 * s, ry + 0.55 * s, zFront, 0, 0.5, 0), BLACK);
  }
  const houseMesh = mesh(G.merge([pb.build(), rails.empty ? null : rails.build()].filter(Boolean)), M.paint, true, true);
  grp.add(houseMesh);
  if (!H.zeroTail) {
    // the mirror's glass, turned to the cab
    const ry = rcTop + 0.55 * s;
    const mg = G.xf(mirrorGlass(0.19 * s, 0.29 * s, 0.02 * s, true), Wh / 2 + 0.11 * s - Math.cos(0.5) * 0.0165 * s, ry + 0.55 * s, zFront + Math.sin(0.5) * 0.0165 * s, 0, 0.5 - Math.PI / 2, 0);
    grp.add(mesh(mg, M.mirror, false));
  }
  if (!tb.empty) grp.add(mesh(tb.build(), M.tread, false, true));
  const lightMesh = mesh(lights.build(), M.lensRed, false);
  grp.add(lightMesh);

  // brand decal on counterweight
  const brand = spec.brand || 'TERRAX';
  const decal = new THREE.Mesh(new THREE.PlaneGeometry(Wh * 0.5, Wh * 0.125), M.decal(brand, '#151515'));
  decal.position.set(0, cwTop * 0.82, R + 0.006 * s);
  if (!H.zeroTail) grp.add(decal);

  return { group: grp, boomBase, F, zFront, floorY, roofY, hoodY, rcTop, deckT, zCW, R, Wh, exhaust };
}

// --------------------------------------------------------------------------- cab / canopy
function buildCab(spec, livery, M, house) {
  const s = spec.s, C = spec.cab;
  const grp = new THREE.Group();
  grp.name = 'cab';
  const cw = C.width, cl = C.len;
  const x0 = C.x - cw / 2, x1 = C.x + cw / 2;
  const yf = house.floorY, yr = house.roofY;
  const zf = house.zFront + (spec.cab.canopy ? 0.12 : 0.0);
  const zr = zf + cl;
  const ch = yr - yf;
  const fr = new G.PartBuilder();
  const glass = [];
  const pr = 0.03 * Math.min(1, 0.6 + s * 0.4); // pillar radius
  const frameCol = livery.trim === 0xd8d8d0 ? 0x2b2b2b : 0x262626;
  // floor / cab base
  fr.add(G.xf(G.roundBox(cw, 0.08, cl, 0.02), C.x, yf - 0.04, (zf + zr) / 2), DARK);
  const interior = new G.PartBuilder();
  const zSeat = zf + cl * 0.6;
  let wiper = null;
  if (C.canopy) {
    // ROPS canopy: 4 posts + roof
    const posts = [[x0 + 0.04, zr - 0.06], [x1 - 0.04, zr - 0.06], [x0 + 0.05, zf + 0.1], [x1 - 0.05, zf + 0.1]];
    for (const [x, z] of posts) fr.add(G.tube([[x, yf + 0.05, z], [x, yr - 0.15, z + (z < zSeat ? 0.06 : -0.02)], [x, yr - 0.04, z + (z < zSeat ? 0.1 : -0.05)]], 0.032, 8, 8), livery.trim === 0xd8d8d0 ? 0x2b2b2b : 0x2a2a2a);
    fr.add(G.xf(G.roundBox(cw + 0.06, 0.06, cl + 0.02, 0.025, 2), C.x, yr, (zf + zr) / 2), livery.paint);
  } else {
    // frame members
    const fp = (x, a, b) => fr.add(G.tube([[x, a[1], a[0]], [x, (a[1] + b[1]) / 2, (a[0] + b[0]) / 2], [x, b[1], b[0]]], pr, 6, 8), frameCol);
    const yWin = yf + ch * 0.46; // waist line for lower front glass
    const zfTop = zf + 0.1 * cl / 1.68 + 0.04;
    for (const x of [x0 + pr, x1 - pr]) {
      fp(x, [zf + 0.02, yf + 0.04], [zfTop, yr - 0.05]); // A pillar
      fp(x, [zr - pr, yf + 0.04], [zr - pr, yr - 0.07]); // rear pillar
    }
    // door pillar (left) and right side waist rail
    fp(x0 + pr, [zf + cl * 0.55, yf + 0.04], [zf + cl * 0.55, yr - 0.07]);
    fr.add(G.tube([[x1 - pr, yf + ch * 0.33, zf + 0.04], [x1 - pr, yf + ch * 0.33, zr - pr]], pr * 0.8, 2, 6), frameCol);
    // horizontal bar between upper and lower windscreen
    fr.add(G.tube([[x0 + pr, yWin, zf + 0.06], [x1 - pr, yWin, zf + 0.06]], pr * 0.8, 2, 6), frameCol);
    // roof frame ring; the front header sits up in the roof line so it hides as little as it can of a
    // bucket held high (the band between the windscreen and the roof window is only this member)
    fr.add(G.tube([[x0 + pr, yr - 0.05, zfTop], [x1 - pr, yr - 0.05, zfTop]], pr, 2, 6), frameCol);
    fr.add(G.tube([[x0 + pr, yr - 0.07, zr - pr], [x1 - pr, yr - 0.07, zr - pr]], pr, 2, 6), frameCol);
    for (const x of [x0 + pr, x1 - pr]) fr.add(G.tube([[x, yr - 0.07, zfTop], [x, yr - 0.07, zr - pr]], pr, 2, 6), frameCol);
    // floor frame
    fr.add(G.tube([[x0 + pr, yf + 0.04, zf + 0.02], [x1 - pr, yf + 0.04, zf + 0.02]], pr, 2, 6), frameCol);
    // roof with rounded edges, framing a tinted roof window that starts right behind the front
    // header: the operator watches the bucket through it when it is up high, loading a lorry. A short
    // lip over the windscreen carries the rain visor; two guard bars run over the glass
    const zRoofF = zfTop - 0.065, zRoofB = (zfTop + zr) / 2 + 0.02 + (cl - 0.05) / 2;
    const rw0 = x0 + 0.13, rw1 = x1 - 0.13, rz0 = zfTop, rz1 = Math.min(zr - 0.35, zfTop + 0.1 + cl * 0.42);
    const roofSh = G.roundedRectShape(cw + 0.05, zRoofB - zRoofF, 0.07, C.x, -(zRoofF + zRoofB) / 2);
    roofSh.holes.push(G.roundedRectShape(rw1 - rw0, rz1 - rz0, 0.04, (rw0 + rw1) / 2, -(rz0 + rz1) / 2));
    fr.add(G.extrudeUpShape(roofSh, 0.08, 0.03, yr - 0.05, 2, 6), livery.paint);
    // black liner over the opening's walls
    const seal = G.roundedRectShape(rw1 - rw0 + 0.004, rz1 - rz0 + 0.004, 0.042, (rw0 + rw1) / 2, -(rz0 + rz1) / 2);
    seal.holes.push(G.roundedRectShape(rw1 - rw0 - 0.006, rz1 - rz0 - 0.006, 0.037, (rw0 + rw1) / 2, -(rz0 + rz1) / 2));
    fr.add(G.extrudeUpShape(seal, 0.082, 0.002, yr - 0.051, 1, 6), 0x161616);
    fr.add(G.xf(G.roundBox(cw * 0.62, 0.03, 0.1, 0.012, 2), C.x, yr + 0.03, zfTop - 0.085), BLACK);
    for (const f of [-1, 1]) {
      const gx = (rw0 + rw1) / 2 + (f * (rw1 - rw0)) / 6;
      fr.add(G.tube([[gx, yr + 0.02, rz0 - 0.05], [gx, yr + 0.055, rz0 - 0.01], [gx, yr + 0.055, rz1 + 0.03], [gx, yr + 0.02, rz1 + 0.08]], 0.013, 14, 6), frameCol);
    }
    // rear wall lower panel & right lower panel
    fr.add(G.xf(G.roundBox(cw - 0.04, ch * 0.45, 0.04, 0.015), C.x, yf + ch * 0.235, zr - 0.02), livery.paint);
    fr.add(G.xf(G.roundBox(0.04, ch * 0.3, cl - 0.1, 0.015), x1 - 0.02, yf + ch * 0.16, (zf + zr) / 2), livery.paint);
    // door: handle and hinges
    fr.add(G.xf(G.roundBox(0.03, 0.025, 0.16, 0.01), x0 - 0.01, yf + ch * 0.5, zf + cl * 0.48), 0x888888);
    for (const hy of [0.25, 0.75]) fr.add(G.xf(G.cyl(0.015, 0.06, 8), x0 - 0.005, yf + ch * hy, zf + 0.09), 0x333333);
    // glass panes: front upper, front lower, left door upper/lower, left rear, right, rear, roof hatch
    const gq = (pts) => glass.push(pts);
    const ins = 0.006;
    gq([[x0 + pr, yWin + pr, zf + 0.06 + (zfTop - zf) * ((yWin - yf) / ch)], [x1 - pr, yWin + pr, zf + 0.06 + (zfTop - zf) * ((yWin - yf) / ch)], [x1 - pr, yr - 0.06, zfTop], [x0 + pr, yr - 0.06, zfTop]]);
    gq([[x0 + pr, yf + 0.08, zf + 0.03], [x1 - pr, yf + 0.08, zf + 0.03], [x1 - pr, yWin - pr, zf + 0.06], [x0 + pr, yWin - pr, zf + 0.06]]);
    gq([[x0 + ins, yf + 0.1, zf + 0.06], [x0 + ins, yf + 0.1, zf + cl * 0.55], [x0 + ins, yr - 0.1, zf + cl * 0.55], [x0 + ins, yr - 0.1, zfTop + 0.02]]);
    gq([[x0 + ins, yf + ch * 0.42, zf + cl * 0.55], [x0 + ins, yf + ch * 0.42, zr - 0.04], [x0 + ins, yr - 0.1, zr - 0.04], [x0 + ins, yr - 0.1, zf + cl * 0.55]]);
    gq([[x1 - ins, yf + ch * 0.34, zf + 0.05], [x1 - ins, yf + ch * 0.34, zr - 0.04], [x1 - ins, yr - 0.1, zr - 0.04], [x1 - ins, yr - 0.1, zfTop + 0.02]]);
    gq([[x0 + 0.03, yf + ch * 0.47, zr - 0.03], [x1 - 0.03, yf + ch * 0.47, zr - 0.03], [x1 - 0.03, yr - 0.1, zr - 0.03], [x0 + 0.03, yr - 0.1, zr - 0.03]]);
    gq([[rw0 - 0.01, yr - 0.01, rz1 + 0.01], [rw1 + 0.01, yr - 0.01, rz1 + 0.01], [rw1 + 0.01, yr - 0.01, rz0 - 0.01], [rw0 - 0.01, yr - 0.01, rz0 - 0.01]]);
    // wiper: pivots at the bottom left of the upper windscreen, parks up the left pillar and sweeps
    // a quarter circle across the glass (CabRain runs it in the rain)
    {
      const [A, B, , D] = glass[0];
      const u = V(B[0] - A[0], B[1] - A[1], B[2] - A[2]), pw = u.length();
      u.normalize();
      const v = V(D[0] - A[0], D[1] - A[1], D[2] - A[2]);
      v.addScaledVector(u, -v.dot(u));
      const ph = v.length();
      v.normalize();
      const n = V().crossVectors(u, v); // into the cab: the wiper sits outside, at local z < 0
      const piv = [0.055, 0.05], L = Math.min(pw - 0.12, ph - 0.08);
      const wg = new THREE.Group();
      wg.position.set(A[0], A[1], A[2]).addScaledVector(u, piv[0]).addScaledVector(v, piv[1]).addScaledVector(n, -0.024);
      wg.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(u, v, n));
      const wb = new G.PartBuilder();
      wb.add(G.cylZ(0.017, 0.034, 12), BLACK);
      wb.add(G.xf(G.cylZ(0.008, 0.012, 8), 0, 0, -0.022), 0x555555);
      wb.add(G.xf(G.roundBox(L * 0.98, 0.012, 0.008, 0.003), L * 0.49, 0, -0.004), BLACK);
      wb.add(G.xf(G.roundBox(L * 0.7, 0.01, 0.01, 0.003), L * 0.63, 0, 0.009), 0x1c1c1c);
      wb.add(G.xf(G.box(L * 0.7, 0.004, 0.012), L * 0.63, 0, 0.018), 0x0d0d0d);
      const arm = mesh(wb.build(), M.paint, false);
      arm.rotation.z = Math.PI / 2;
      wg.add(arm);
      grp.add(wg);
      wiper = { arm, pivot: piv, r0: L * 0.27, r1: L + 0.005, a0: Math.PI / 2, a1: Math.PI / 2 - 1.5 };
    }
    // mirror arm on left pillar
    fr.add(G.tube([[x0, yr - 0.25, zf + 0.12], [x0 - 0.18, yr - 0.15, zf + 0.06], [x0 - 0.25, yr - 0.12, zf + 0.02]], 0.01, 8, 5), DARK);
    fr.add(G.xf(G.roundBox(0.03, 0.2, 0.15, 0.015), x0 - 0.27, yr - 0.12, zf + 0.02, 0, -0.35, 0), BLACK);
    grp.add(mesh(G.xf(mirrorGlass(0.13, 0.175, 0.012), x0 - 0.27 + Math.cos(0.35) * 0.0165, yr - 0.12, zf + 0.02 + Math.sin(0.35) * 0.0165, 0, Math.PI / 2 - 0.35, 0), M.mirror, false));
    // interior trim: headliner beside and behind the roof window (lapping just inside the opening, so
    // no bare roof shows round it), rear trim
    const hy = yr - 0.07, hz0 = zfTop + 0.03, hz1 = zr - 0.075;
    for (const sx of [-1, 1]) {
      const xa = sx < 0 ? x0 + 0.03 : rw1 - 0.005, xb = sx < 0 ? rw0 + 0.005 : x1 - 0.03;
      interior.add(G.xf(G.roundBox(xb - xa, 0.02, rz1 - hz0, 0.006, 1), (xa + xb) / 2, hy, (hz0 + rz1) / 2), 0x8c8a84);
    }
    interior.add(G.xf(G.roundBox(cw - 0.06, 0.02, hz1 - rz1 + 0.005, 0.006, 1), C.x, hy, (rz1 - 0.005 + hz1) / 2), 0x8c8a84);
    interior.add(G.xf(G.box(cw - 0.06, ch * 0.44, 0.02), C.x, yf + ch * 0.23, zr - 0.05), 0x45484b);
    // the roof window's roller blind, wound up in its housing at the back of the glass
    interior.add(G.xf(G.cylX(0.024, rw1 - rw0 + 0.04, 10), (rw0 + rw1) / 2, yr - 0.085, rz1 + 0.035), 0x2b2c2d);
    for (const sx of [-1, 1]) interior.add(G.xf(G.roundBox(0.03, 0.06, 0.05, 0.01), (rw0 + rw1) / 2 + sx * ((rw1 - rw0) / 2 + 0.035), yr - 0.085, rz1 + 0.035), 0x2b2c2d);
    // dome light over the seat, speaker grilles in the rear corners of the headliner
    interior.add(G.xf(G.roundBox(0.15, 0.022, 0.075, 0.01, 2), C.x, yr - 0.09, rz1 + 0.14), 0xd9d5c9);
    for (const sx of [-1, 1]) interior.add(G.xf(G.cyl(0.05, 0.012, 14), C.x + sx * (cw / 2 - 0.13), yr - 0.088, zr - 0.2), 0x26272a);
    // grab handle just behind the door pillar
    const zd = zf + cl * 0.55 + 0.05;
    interior.add(G.tube([[x0 + pr + 0.005, yf + ch * 0.42, zd], [x0 + pr + 0.045, yf + ch * 0.45, zd], [x0 + pr + 0.045, yf + ch * 0.72, zd], [x0 + pr + 0.005, yf + ch * 0.75, zd]], 0.013, 14, 6), 0x2c2c2c);
    // fire extinguisher and radio
    interior.add(G.xf(G.lathe([[0.04, 0], [0.045, 0.02], [0.045, 0.28], [0.03, 0.31], [0.012, 0.34]], 12), x1 - 0.09, yf + 0.3, zr - 0.1), 0xb01818);
    interior.add(G.xf(G.roundBox(0.24, 0.08, 0.1, 0.015), C.x + 0.1, yr - 0.15, zr - 0.09), 0x1c1c1c);
  }
  // roof work lights & beacon
  const lights = new G.PartBuilder();
  const lb = new G.PartBuilder();
  // (on the roof's front corners, beside the roof window rather than over it)
  const lz = C.canopy ? zf + 0.12 : house.zFront + 0.1 * cl / 1.68 + 0.01;
  for (const lx of C.canopy ? [x0 + 0.15, x1 - 0.15] : [x0 + 0.06, x1 - 0.06]) {
    lb.add(G.xf(G.roundBox(0.11, 0.08, 0.07, 0.02), lx, yr + 0.07, lz), DARK);
    lights.add(G.xf(G.roundBox(0.085, 0.058, 0.01, 0.01), lx, yr + 0.07, lz - 0.04), 0xffffff);
  }
  fr.addRaw(lb.build());
  const beacon = new THREE.Group();
  beacon.position.set(x0 + 0.12, yr + 0.04, zr - 0.15);
  const beaconBase = mesh(G.merge([G.paint(G.cyl(0.06, 0.04, 14), BLACK)]), M.paint, false);
  const beaconDome = mesh(G.lathe([[0.055, 0], [0.055, 0.07], [0.04, 0.1], [0.001, 0.115]], 14), M.lensOrange, false);
  beaconDome.position.y = 0.02;
  beacon.add(beaconBase, beaconDome);
  grp.add(beacon);

  // ----- interior: seat, consoles, joysticks, travel levers, monitor
  const seatX = C.x;
  const seatY = yf + 0.42;
  // suspension seat: cushion and back with raised side bolsters and a cloth centre panel, the
  // lap belt lying loose on either side
  const SEAT = 0x33373c, CLOTH = 0x43484f;
  interior.add(G.xf(G.roundBox(0.5, 0.1, 0.48, 0.045, 3), seatX, seatY, zSeat), SEAT);
  interior.add(G.xf(G.roundBox(0.3, 0.03, 0.4, 0.014, 2), seatX, seatY + 0.045, zSeat - 0.01), CLOTH);
  for (const sx of [-1, 1]) interior.add(G.xf(G.roundBox(0.09, 0.06, 0.44, 0.03, 3), seatX + sx * 0.2, seatY + 0.045, zSeat), SEAT);
  interior.add(G.xf(G.roundBox(0.48, 0.62, 0.12, 0.05, 3), seatX, seatY + 0.36, zSeat + 0.25, -0.12, 0, 0), SEAT);
  interior.add(G.xf(G.roundBox(0.3, 0.5, 0.03, 0.014, 2), seatX, seatY + 0.36, zSeat + 0.19, -0.12, 0, 0), CLOTH);
  for (const sx of [-1, 1]) interior.add(G.xf(G.roundBox(0.08, 0.56, 0.1, 0.035, 3), seatX + sx * 0.2, seatY + 0.35, zSeat + 0.21, -0.12, sx * 0.25, 0), SEAT);
  interior.add(G.xf(G.roundBox(0.28, 0.17, 0.1, 0.04, 3), seatX, seatY + 0.78, zSeat + 0.31, -0.12, 0, 0), SEAT);
  for (const sx of [-1, 1]) {
    interior.add(G.tube([[seatX + sx * 0.25, seatY + 0.02, zSeat + 0.17], [seatX + sx * 0.255, seatY - 0.06, zSeat + 0.08], [seatX + sx * 0.24, seatY - 0.13, zSeat + 0.02]], 0.012, 6, 4), 0xc55a12);
    interior.add(G.xf(G.roundBox(0.012, 0.06, 0.03, 0.005), seatX + sx * 0.245, seatY - 0.16, zSeat + 0.01), sx < 0 ? 0x9a9a9a : 0x222222);
  }
  interior.add(G.xf(G.roundBox(0.22, 0.32, 0.22, 0.03), seatX, seatY - 0.22, zSeat + 0.02), 0x1e1e1e);
  // floor mat
  interior.add(G.xf(G.box(cw - 0.06, 0.01, cl - 0.08), C.x, yf + 0.005, (zf + zr) / 2), 0x2a2a2a);
  // auxiliary pedals either side of the travel pedals (boom offset / hammer)
  for (const sx of [-1, 1]) {
    const px = seatX + sx * Math.min(0.3, cw / 2 - 0.1), pz = zf + 0.3;
    interior.add(G.xf(G.roundBox(0.1, 0.05, 0.07, 0.015), px, yf + 0.03, pz + 0.04), 0x2a2a2a);
    interior.add(G.xf(G.roundBox(0.085, 0.02, 0.19, 0.008), px, yf + 0.085, pz - 0.03, 0.42, 0, 0), 0x3d3d3d, { noise: 0.1 });
  }
  // consoles
  const consZ = zSeat - 0.02;
  const consoles = [];
  for (const sx of [-1, 1]) {
    const cx = seatX + sx * 0.34;
    interior.add(G.xf(G.roundBox(0.18, 0.2, 0.62, 0.04, 2), cx, yf + 0.5, consZ + 0.02), 0x3a3d40);
    if (sx < 0) interior.add(G.xf(G.roundBox(0.16, 0.06, 0.32, 0.03, 2), cx, yf + 0.63, consZ + 0.14), 0x2a2c2f); // armrest
    else {
      // right console: a narrower armrest beside a sloping switch strip with the engine speed
      // dial, the key and a row of switches
      interior.add(G.xf(G.roundBox(0.11, 0.06, 0.32, 0.03, 2), cx - 0.03, yf + 0.63, consZ + 0.14), 0x2a2c2f);
      interior.add(G.xf(G.roundBox(0.07, 0.03, 0.34, 0.01, 2), cx + 0.052, yf + 0.612, consZ + 0.12, 0, 0, -0.25), 0x1f2022);
      const top = (z) => [cx + 0.05, yf + 0.632, z];
      const [dx, dy, dz] = top(consZ + 0.0);
      interior.add(G.xf(G.lathe([[0.001, 0], [0.026, 0], [0.026, 0.012], [0.022, 0.024], [0.001, 0.026]], 16), dx, dy - 0.006, dz, 0, 0, -0.25), 0x2e2f31);
      interior.add(G.xf(G.roundBox(0.004, 0.004, 0.018, 0.0015), dx - 0.006, dy + 0.02, dz - 0.01, 0, 0, -0.25), 0xe0e0e0);
      for (let i = 0; i < 6; i++) {
        const [bx, by, bz] = top(consZ + 0.07 + i * 0.03);
        interior.add(G.xf(G.roundBox(0.03, 0.01, 0.022, 0.004), bx, by, bz, 0, 0, -0.25), i === 1 ? 0xd07a10 : i === 4 ? 0x2e8a3a : 0x3c3e41);
      }
      const [kx, ky, kz] = top(consZ + 0.27);
      interior.add(G.xf(G.cyl(0.013, 0.012, 10), kx, ky, kz, 0, 0, -0.25), 0x8a8a8a);
      interior.add(G.xf(G.roundBox(0.006, 0.03, 0.022, 0.003), kx - 0.004, ky + 0.02, kz, 0, 0, -0.25), 0x1a1a1a);
    }
    consoles.push(V(cx, yf + 0.62, consZ - 0.2));
  }
  // safety lock lever
  interior.add(G.xf(G.roundBox(0.03, 0.03, 0.2, 0.01), seatX - 0.44, yf + 0.66, consZ - 0.2, 0.4, 0, 0), 0xc01818);
  // monitor on right front
  const monPos = V(Math.min(x1 - 0.14, seatX + 0.4), yf + 0.92, zf + 0.32);
  interior.add(G.xf(G.roundBox(0.25, 0.18, 0.05, 0.015), monPos.x, monPos.y, monPos.z, -0.25, -0.5, 0), 0x18191a);
  interior.add(G.xf(G.cyl(0.015, 0.4, 6), monPos.x + 0.02, monPos.y - 0.25, monPos.z + 0.04), 0x222222);
  const interiorMesh = mesh(interior.build(), M.interior, true, true);
  grp.add(interiorMesh);
  // monitor screen (canvas texture)
  const screenCanvas = document.createElement('canvas');
  screenCanvas.width = 256; screenCanvas.height = 176;
  const screenTex = new THREE.CanvasTexture(screenCanvas);
  screenTex.colorSpace = THREE.SRGBColorSpace;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.215, 0.148), new THREE.MeshBasicMaterial({ map: screenTex, toneMapped: false }));
  screen.position.copy(monPos);
  screen.rotation.set(-0.25, -0.5, 0, 'XYZ');
  screen.translateZ(0.0265);
  grp.add(screen);

  // joysticks
  const joyGeo = G.merge([
    G.paint(G.lathe([[0.045, 0], [0.04, 0.02], [0.025, 0.05], [0.014, 0.07]], 10), BLACK, { noise: 0 }),
    G.paint(G.cyl(0.009, 0.08, 8), 0x333333),
    G.paint(G.xf(G.lathe([[0.001, 0.06], [0.018, 0.065], [0.024, 0.09], [0.026, 0.12], [0.023, 0.15], [0.026, 0.17], [0.018, 0.19], [0.001, 0.195]], 12), 0, 0, 0, -0.15, 0, 0), 0x1b1b1b),
    G.paint(G.xf(G.cyl(0.008, 0.01, 8), 0, 0.19, -0.012), 0xd01010),
    G.paint(G.xf(G.cyl(0.006, 0.01, 6), 0.012, 0.175, -0.02, 1.2, 0, 0), 0x777777),
  ]);
  const joys = consoles.map((p) => {
    const j = mesh(joyGeo, M.interior, false);
    j.position.copy(p);
    grp.add(j);
    return j;
  });
  // travel levers + pedals
  const travel = [];
  const leverGeo = G.merge([
    G.paint(G.xf(G.cyl(0.012, 0.55, 8), 0, 0.27, 0), 0x2a2a2a),
    G.paint(G.xf(G.lathe([[0.001, 0], [0.022, 0.01], [0.024, 0.09], [0.001, 0.1]], 10), 0, 0.53, 0), BLACK),
    G.paint(G.xf(G.roundBox(0.11, 0.025, 0.24, 0.01), 0.0, 0.03, -0.08, 0.35, 0, 0), 0x3a3a3a),
  ]);
  for (const sx of [-1, 1]) {
    const l = mesh(leverGeo, M.interior, false);
    l.position.set(seatX + sx * 0.12, yf + 0.04, zf + 0.3);
    l.rotation.x = -0.15;
    grp.add(l);
    travel.push(l);
  }
  // cab frame mesh
  const frameMesh = mesh(fr.build(), M.paint, true, true);
  grp.add(frameMesh);
  const lightLens = mesh(lights.build(), M.lens, false);
  grp.add(lightLens);
  // glass panes
  if (glass.length) {
    const pos = [];
    for (const q of glass) {
      const [a, b, c, d] = q;
      pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    gg.computeVertexNormals();
    const gm = new THREE.Mesh(gg, M.glass);
    gm.renderOrder = 5;
    grp.add(gm);
  }
  const eye = V(seatX, seatY + 0.75, zSeat - 0.1);
  return { group: grp, joys, travel, screen, screenCanvas, screenTex, beacon, beaconDome, eye, lights: lightLens, box: { x0, x1, yf, yr, zf, zr }, panes: glass, wiper };
}

// --------------------------------------------------------------------------- boom
function buildBoom(spec, livery, M, arm) {
  const s = spec.s;
  const grp = new THREE.Group();
  grp.name = 'boom';
  const Lb = arm.Lb;
  const N = 28;
  const top = [], bot = [];
  const depthAt = (t) => {
    const k = arm.kneeU / Lb;
    if (t < k) return arm.boomH.foot + (arm.boomH.knee - arm.boomH.foot) * Math.sin((t / k) * Math.PI / 2);
    return arm.boomH.knee + (arm.boomH.tip - arm.boomH.knee) * ((t - k) / (1 - k));
  };
  const cen = (t) => {
    const cu = arm.kneeU, cv = arm.kneeV * 2;
    return { x: 2 * (1 - t) * t * cu + t * t * Lb, y: 2 * (1 - t) * t * cv };
  };
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const c = cen(t), c2 = cen(Math.min(1, t + 0.01)), c1 = cen(Math.max(0, t - 0.01));
    let dx = c2.x - c1.x, dy = c2.y - c1.y;
    const l = Math.hypot(dx, dy); dx /= l; dy /= l;
    const h = depthAt(t) / 2;
    top.push([c.x - dy * h, c.y + dx * h]);
    bot.push([c.x + dy * h, c.y - dx * h]);
  }
  const outline = [];
  // semicircular caps around the foot pin F and the nose pin S, tangent to the flanges
  const capAngle = (i) => Math.atan2(top[i][1] - bot[i][1], top[i][0] - bot[i][0]);
  const rf = arm.boomH.foot / 2, aF = capAngle(0);
  for (let i = 0; i <= N; i++) outline.push(bot[i]);
  const rt = arm.boomH.tip / 2, aT = capAngle(N);
  for (let i = 1; i < 10; i++) { const a = aT - Math.PI + (i / 10) * Math.PI; outline.push([Lb + Math.cos(a) * rt, Math.sin(a) * rt]); }
  for (let i = N; i >= 0; i--) outline.push(top[i]);
  for (let i = 1; i < 10; i++) { const a = aF + (i / 10) * Math.PI; outline.push([Math.cos(a) * rf, Math.sin(a) * rf]); }
  const sh = G.shape(outline);
  const b = new G.PartBuilder();
  const W = arm.boomW;
  b.add(G.extrudeSide(sh, W, 0.03 * s, 2, 2), livery.paint, { noise: 0.04 });
  // reinforcement plates around the knee
  const kk = Math.round((arm.kneeU / Lb) * N);
  const plate = [];
  for (let i = Math.max(1, kk - 6); i <= Math.min(N - 1, kk + 7); i++) plate.push(top[i]);
  for (let i = Math.min(N - 1, kk + 7); i >= Math.max(1, kk - 6); i--) plate.push(bot[i]);
  const ps = G.shape(plate.map((p, i) => [p[0], p[1] + (i < plate.length / 2 ? -0.03 * s : 0.03 * s)]));
  b.add(G.extrudeSide(ps, W + 0.024 * s, 0.01 * s, 1, 2), livery.paint, { noise: 0.04 });
  // pin bosses
  boss(b, arm.boomH.foot * 0.42, W + 0.06 * s, livery.paint, 0, 0, 0);
  boss(b, arm.boomH.tip * 0.46, W + 0.08 * s, livery.paint, 0, 0, -Lb);
  // boom cylinder rod brackets (C) and stick cylinder base bracket (D)
  const twin = !spec.boom.swing;
  const C3 = P3(arm.C), D3 = P3(arm.D);
  const cR = (twin ? 0.075 : 0.085) * s;
  if (twin) {
    for (const sx of [-1, 1]) {
      const lug = G.filletShape([[arm.C.x - 0.28 * s, bot[Math.round((arm.C.x / Lb) * N)][1] + 0.12 * s], [arm.C.x + 0.3 * s, bot[Math.round((arm.C.x / Lb) * N)][1] + 0.12 * s], [arm.C.x + 0.1 * s, arm.C.y - 0.05 * s], [arm.C.x - 0.1 * s, arm.C.y - 0.06 * s]], 0.04 * s);
      b.add(G.xf(G.extrudeSide(lug, 0.05 * s, 0.01 * s), sx * (W / 2 + 0.025 * s), 0, 0), livery.paint);
      boss(b, 0.07 * s, 0.1 * s, livery.paint, sx * (W / 2 + 0.05 * s), C3.y, C3.z);
    }
  } else {
    for (const sx of [-1, 1]) {
      const bi = Math.round((arm.C.x / Lb) * N);
      const lug = G.filletShape([[arm.C.x - 0.3 * s, bot[bi][1] + 0.1 * s], [arm.C.x + 0.3 * s, bot[bi][1] + 0.1 * s], [arm.C.x + 0.1 * s, arm.C.y - 0.06 * s], [arm.C.x - 0.12 * s, arm.C.y - 0.06 * s]], 0.04 * s);
      b.add(G.xf(G.extrudeSide(lug, 0.04 * s, 0.008 * s), sx * (cR + 0.04 * s), 0, 0), livery.paint);
    }
    boss(b, 0.06 * s, cR * 2 + 0.12 * s, livery.paint, 0, C3.y, C3.z);
  }
  const di = Math.round((arm.D.x / Lb) * N);
  for (const sx of [-1, 1]) {
    const tv = top[Math.min(N, Math.max(0, di))][1];
    const lug = G.filletShape([[arm.D.x - 0.4 * s, tv - 0.1 * s], [arm.D.x + 0.35 * s, tv - 0.1 * s], [arm.D.x + 0.12 * s, arm.D.y + 0.08 * s], [arm.D.x - 0.12 * s, arm.D.y + 0.09 * s]], 0.05 * s);
    b.add(G.xf(G.extrudeSide(lug, 0.05 * s, 0.01 * s), sx * 0.12 * s, 0, 0), livery.paint);
  }
  boss(b, 0.07 * s, 0.32 * s, livery.paint, 0, D3.y, D3.z);
  // hydraulic lines along the top of the boom (4 steel pipes) + clamps
  const lines = [];
  for (let k = 0; k < 4; k++) {
    const off = (k - 1.5) * 0.045 * s;
    const path = [];
    for (let i = 2; i <= N - 1; i += 2) {
      const p = top[i];
      path.push(V(off + 0.0, p[1] + 0.035 * s, -p[0]));
    }
    lines.push(G.paint(G.tube(path, 0.014 * s, 40, 6), k < 2 ? 0x2a2a2a : 0x3a3a3a));
  }
  for (let i = 4; i < N - 2; i += 5) {
    const p = top[i];
    b.add(G.xf(G.roundBox(0.22 * s, 0.035 * s, 0.05 * s, 0.01 * s), 0, p[1] + 0.03 * s, -p[0]), 0x333333);
  }
  // boom work light (left side) with guard
  const lightPos = V(-W / 2 - 0.06 * s, top[Math.round(N * 0.3)][1] - 0.05 * s, -top[Math.round(N * 0.3)][0]);
  b.add(G.xf(G.roundBox(0.12 * s, 0.1 * s, 0.07 * s, 0.02 * s), lightPos.x, lightPos.y, lightPos.z), DARK);
  const lensB = new G.PartBuilder();
  lensB.add(G.xf(G.roundBox(0.09 * s, 0.07 * s, 0.01 * s, 0.01 * s), lightPos.x, lightPos.y, lightPos.z - 0.04 * s), 0xffffff);
  const m = mesh(G.merge([b.build(), ...lines]), M.paint, true, true);
  grp.add(m);
  grp.add(mesh(lensB.build(), M.lens, false));
  // decal (model number) on both sides
  const decalMat = M.decal(spec.model || 'TX', '#111', 512, 128, 90);
  for (const sx of [-1, 1]) {
    const k = Math.round(N * 0.62);
    const p = top[k], q = bot[k];
    const d = new THREE.Mesh(new THREE.PlaneGeometry(Lb * 0.18, Lb * 0.045), decalMat);
    d.position.set(sx * (W / 2 + 0.002), (p[1] + q[1]) / 2, -(p[0] + q[0]) / 2);
    d.rotation.y = sx * Math.PI / 2;
    const ang = Math.atan2(top[k + 1][1] - top[k - 1][1], top[k + 1][0] - top[k - 1][0]);
    d.rotateX(0);
    d.rotateZ(sx * ang);
    grp.add(d);
  }
  return { group: grp, top, bot, lightPos };
}

// --------------------------------------------------------------------------- stick
function buildStick(spec, livery, M, arm) {
  const s = spec.s;
  const grp = new THREE.Group();
  grp.name = 'stick';
  const Ls = arm.Ls;
  const hR = arm.stickH.root, hT = arm.stickH.tip;
  const E = arm.E;
  // side profile outline (u along stick, v up/outer)
  const prof = [
    [E.x - 0.14 * s, E.y - 0.05 * s],
    [E.x - 0.02 * s, E.y + 0.13 * s],
    [E.x + 0.25 * s, E.y + 0.12 * s],
    [0.25 * s, hR * 0.55],
    [Ls * 0.55, hR * 0.42],
    [Ls - 0.35 * s, hT * 0.55],
    [Ls + 0.05 * s, hT * 0.42],
    [Ls + 0.16 * s, 0],
    [Ls + 0.05 * s, -hT * 0.5],
    [Ls - 0.4 * s, -hT * 0.55],
    [Ls * 0.45, -hR * 0.48],
    [0.15 * s, -hR * 0.52],
    [-0.22 * s, -hR * 0.32],
    [E.x - 0.08 * s, E.y - 0.32 * s],
  ];
  const sh = G.filletShape(prof, [0.06, 0.07, 0.05, 0.25, 0.4, 0.3, 0.08, 0.08, 0.08, 0.3, 0.4, 0.2, 0.12, 0.06].map((r) => r * s));
  const b = new G.PartBuilder();
  const W = arm.stickW;
  b.add(G.extrudeSide(sh, W, 0.028 * s, 2, 4), livery.paint, { noise: 0.04 });
  // root lugs that straddle the boom nose
  for (const sx of [-1, 1]) {
    const lug = G.filletShape([[-0.32 * s, -0.25 * s], [0.4 * s, -0.25 * s], [0.4 * s, 0.25 * s], [-0.3 * s, 0.3 * s]], 0.1 * s);
    b.add(G.xf(G.extrudeSide(lug, 0.05 * s, 0.012 * s), sx * (W / 2 + 0.015 * s), 0, 0), livery.paint);
  }
  boss(b, hR * 0.34, W + 0.16 * s, livery.paint, 0, 0, 0);
  // stick cylinder rod-eye bracket at E
  boss(b, 0.07 * s, 0.28 * s, livery.paint, 0, E.y, -E.x);
  // bucket cylinder base bracket at G
  for (const sx of [-1, 1]) {
    const lug = G.filletShape([[arm.G.x - 0.3 * s, arm.G.y - 0.32 * s], [arm.G.x + 0.3 * s, arm.G.y - 0.32 * s], [arm.G.x + 0.1 * s, arm.G.y + 0.08 * s], [arm.G.x - 0.12 * s, arm.G.y + 0.08 * s]], 0.04 * s);
    b.add(G.xf(G.extrudeSide(lug, 0.045 * s, 0.01 * s), sx * 0.1 * s, 0, 0), livery.paint);
  }
  boss(b, 0.065 * s, 0.28 * s, livery.paint, 0, arm.G.y, -arm.G.x);
  // tip: bucket pin boss P and link pin boss Q
  boss(b, hT * 0.38, W + 0.12 * s, livery.paint, 0, 0, -Ls);
  boss(b, 0.07 * arm.lk, W + 0.06 * s, livery.paint, 0, arm.Q.y, -arm.Q.x);
  // wear strips on the bottom near the tip
  for (const sx of [-1, 1]) b.add(G.xf(G.roundBox(0.025 * s, 0.03 * s, Ls * 0.35, 0.008 * s), sx * (W / 2 - 0.04 * s), -hT * 0.6, -(Ls * 0.75)), 0x2a2a2a);
  // hydraulic lines along the side to the bucket cylinder
  const lines = [];
  for (const k of [0, 1]) {
    const x = W / 2 + 0.02 * s + k * 0.03 * s;
    lines.push(G.paint(G.tube([V(x, 0.05 * s, 0.2 * s), V(x, hR * 0.3, -0.4 * s), V(x, hR * 0.34, -arm.G.x - 0.2 * s), V(0.12 * s + k * 0.03 * s, arm.G.y + 0.1 * s, -arm.G.x - 0.35 * s)], 0.012 * s, 24, 6), 0x1a1a1a));
  }
  const m = mesh(G.merge([b.build(), ...lines]), M.paint, true, true);
  grp.add(m);
  return { group: grp };
}

function linkPlate(len, w, r, thick, col, s) {
  const sh = G.filletShape([[-r, -w / 2], [len + r, -w / 2], [len + r, w / 2], [-r, w / 2]], r * 0.98);
  return G.paint(G.extrudeSide(sh, thick, 0.008 * s, 1, 4), col);
}

// --------------------------------------------------------------------------- assemble
export function buildExcavatorModel(spec, livery, arm) {
  const M = getMaterials();
  const s = spec.s;
  const root = new THREE.Group();
  root.name = 'excavator';
  spec.model = spec.model || { mini: 'TX18', compact: 'TX55', midi: 'TX85', standard: 'TX220', heavy: 'TX360', mass: 'TX750', longreach: 'TX240 LR' }[spec.id];
  arm.boomX = spec.boom.swing ? 0 : 0.1 * s;
  const under = buildUndercarriage(spec, livery, M);
  root.add(under.group);
  let blade = null;
  if (spec.blade) blade = buildBlade(spec, livery, M, under.group);
  const houseG = new THREE.Group();
  houseG.position.y = spec.house.deck;
  root.add(houseG);
  const house = buildHouse(spec, livery, M, arm);
  houseG.add(house.group);
  const cab = buildCab(spec, livery, M, house);
  house.group.add(cab.group);
  // boom
  const boomPivot = new THREE.Group();
  boomPivot.position.copy(house.F);
  house.boomBase.add(boomPivot);
  const boom = buildBoom(spec, livery, M, arm);
  boomPivot.add(boom.group);
  // stick at boom tip
  const stickPivot = new THREE.Group();
  stickPivot.position.set(0, 0, -arm.Lb);
  boom.group.add(stickPivot);
  const stick = buildStick(spec, livery, M, arm);
  stickPivot.add(stick.group);
  // bucket/tool mount at stick tip
  const toolPivot = new THREE.Group();
  toolPivot.position.set(0, 0, -arm.Ls);
  stick.group.add(toolPivot);
  // cylinders
  const twin = !spec.boom.swing;
  const boomCylR = (twin ? 0.075 : 0.085) * s;
  const boomCyl = buildCylinder(M, boomCylR, arm.boomCylRange[0], arm.boomCylRange[1], s, livery.paint, twin ? arm.boomW / 2 + boomCylR + 0.03 * s : 0);
  boomCyl.group.position.x = house.F.x;
  boomCyl.r = boomCylR; boomCyl.halfX = twin ? arm.boomW / 2 + boomCylR + 0.03 * s : 0;
  house.boomBase.add(boomCyl.group);
  const stickCyl = buildCylinder(M, 0.085 * s, arm.stickCylRange[0], arm.stickCylRange[1], s, livery.paint);
  boom.group.add(stickCyl.group);
  const bucketCyl = buildCylinder(M, 0.075 * arm.lk, arm.bucketCylRange[0], arm.bucketCylRange[1], s, livery.paint);
  stick.group.add(bucketCyl.group);
  // linkage plates
  const lk = arm.lk;
  const idlerGeo = G.merge([
    ...[-1, 1].map((sx) => G.xf(linkPlate(arm.a, 0.13 * lk, 0.075 * lk, 0.035 * lk, 0x2e2e2e, s), sx * (arm.stickW * 0.5 + 0.035 * lk), 0, 0)),
  ]);
  const idler = mesh(idlerGeo, M.paint);
  stick.group.add(idler);
  const powerGeo = G.merge([
    ...[-1, 1].map((sx) => G.xf(linkPlate(arm.b, 0.15 * lk, 0.08 * lk, 0.04 * lk, livery.paint, s), sx * (arm.stickW * 0.5 - 0.02 * lk), 0, 0)),
    G.paint(G.xf(G.cylX(0.05 * lk, arm.stickW, 10), 0, 0, -arm.b * 0.5), livery.paint),
    ...bossParts(0.062 * lk, arm.stickW + 0.12 * lk, livery.paint, 0, 0, 0),
    ...bossParts(0.058 * lk, arm.stickW + 0.1 * lk, livery.paint, 0, 0, -arm.b),
  ]);
  const power = mesh(powerGeo, M.paint);
  stick.group.add(power);
  // dynamic hoses from boom nose to stick (pair)
  const hose = makeDynamicHose(M, 0.02 * s, 2, 0.05 * s);
  root.add(hose.mesh);

  // blade cylinder
  let bladeCyl = null;
  if (blade) {
    const L0 = 0.45 * s, L1 = 0.75 * s;
    bladeCyl = buildCylinder(M, 0.06 * s, L0, L1, s, livery.paint);
    under.group.add(bladeCyl.group);
  }
  // boom swing cylinder (mini machines)
  let swingCyl = null;
  if (spec.boom.swing) {
    swingCyl = buildCylinder(M, 0.05 * s, 0.5 * s, 0.85 * s, s, livery.paint);
    house.group.add(swingCyl.group);
  }

  return {
    root, under: under.group, track: under.track, outriggers: under.outriggers || null, houseG, house, cab, boomPivot, boom, stickPivot, stick, toolPivot,
    boomCyl, stickCyl, bucketCyl, idler, power, blade, bladeCyl, swingCyl, hose,
    eye: cab.eye,
  };
}

// Flexible hose pair rebuilt every frame between two world points
export function makeDynamicHose(M, r, count, spacing) {
  const segs = 14, radial = 6;
  const verts = (segs + 1) * (radial + 1) * count;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
  const idx = [];
  for (let c = 0; c < count; c++) {
    const base = c * (segs + 1) * (radial + 1);
    for (let i = 0; i < segs; i++)
      for (let j = 0; j < radial; j++) {
        const a = base + i * (radial + 1) + j, b = a + radial + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
  }
  geo.setIndex(idx);
  const mat = new THREE.MeshLambertMaterial({ color: 0x151515 });
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false;
  m.castShadow = true;
  const curve = new THREE.CubicBezierCurve3(V(), V(), V(), V());
  const T = V(), N = V(), B = V(), P = V(), tmp = V(), side = V();
  return {
    mesh: m,
    // a: start, ta: start tangent dir, b: end, tb: end tangent dir (pointing out of the end), sideDir: offset dir between the pair
    update(a, ta, b, tb, sideDir) {
      const pos = geo.attributes.position.array, nor = geo.attributes.normal.array;
      const d = a.distanceTo(b);
      let o = 0;
      for (let c = 0; c < count; c++) {
        side.copy(sideDir).multiplyScalar((c - (count - 1) / 2) * spacing);
        curve.v0.copy(a).add(side);
        curve.v1.copy(a).addScaledVector(ta, d * 0.55).add(side);
        curve.v2.copy(b).addScaledVector(tb, d * 0.55).add(side);
        curve.v3.copy(b).add(side);
        for (let i = 0; i <= segs; i++) {
          const t = i / segs;
          curve.getPoint(t, P);
          curve.getTangent(t, T);
          N.copy(sideDir).cross(T).normalize();
          if (N.lengthSq() < 1e-6) N.set(0, 1, 0);
          B.copy(T).cross(N).normalize();
          for (let j = 0; j <= radial; j++) {
            const ang = (j / radial) * Math.PI * 2;
            const cs = Math.cos(ang), sn = Math.sin(ang);
            tmp.copy(N).multiplyScalar(cs).addScaledVector(B, sn);
            pos[o] = P.x + tmp.x * r; pos[o + 1] = P.y + tmp.y * r; pos[o + 2] = P.z + tmp.z * r;
            nor[o] = tmp.x; nor[o + 1] = tmp.y; nor[o + 2] = tmp.z;
            o += 3;
          }
        }
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.normal.needsUpdate = true;
    },
  };
}
