// What the mirrors show. Flat glass reflects one direction only, so a chrome material came out as a
// plain grey slab. Each glass carries a small picture of what lies behind the machine instead: sky, a
// far treeline or ridge, the site's own ground with a pair of ruts, and the machine's flank along the
// inner edge. It is lit by the same sun and sky as the world, tone mapped with it, and redrawn as the
// light changes (dawn, dusk, overcast, night). Right-hand glasses flip it so the flank stays inboard.
import * as THREE from 'three';

const W = 64, H = 96;
let canvas = null, c2 = null, tex = null, mat = null, key = '', wait = 0;
const albedo = new THREE.Color(0.09, 0.15, 0.04); // linear: the site's surface, set per map
// what stands along the far skyline, by site: its albedo and its shape
const FAR = {
  city: [[0.07, 0.07, 0.08], 'blocks'], demolition: [[0.08, 0.075, 0.07], 'blocks'],
  desert: [[0.3, 0.17, 0.08], 'ridge'], mine: [[0.28, 0.11, 0.05], 'ridge'], quarry: [[0.2, 0.19, 0.18], 'ridge'],
};
let far = [[0.022, 0.058, 0.014], 'trees'];
// fixed scatter for the skyline shapes (0..1)
const RND = [0.42, 0.91, 0.13, 0.67, 0.3, 0.84, 0.05, 0.58, 0.77, 0.21, 0.96, 0.36, 0.61, 0.08, 0.49, 0.88, 0.27, 0.72, 0.15, 0.53, 0.99, 0.33, 0.64, 0.02, 0.81, 0.45, 0.18, 0.7, 0.39, 0.93];

const lin2s = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const s2lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const q8 = (v) => Math.round(255 * Math.min(1, Math.max(0, lin2s(v))));
const css = (c, k = 1) => `rgb(${q8(c[0] * k)},${q8(c[1] * k)},${q8(c[2] * k)})`;
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export function mirrorMaterial() {
  if (!mat) {
    canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    c2 = canvas.getContext('2d');
    tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    mat = new THREE.MeshBasicMaterial({ map: tex });
    draw([0.24, 0.45, 0.82], [0.7, 0.8, 0.92], [0.06, 0.1, 0.03], [0.05, 0.07, 0.04], [0.02, 0.02, 0.02], [0.06, 0.06, 0.05], 0);
  }
  return mat;
}

// A flat glass w x h with rounded corners facing +z, u running to the right as the driver sees it
// (flip for a right-hand mirror, whose inner edge is on its left).
export function mirrorGlass(w, h, r, flip = false) {
  const s = new THREE.Shape(), x0 = -w / 2, y0 = -h / 2, x1 = w / 2, y1 = h / 2;
  s.moveTo(x0 + r, y0); s.lineTo(x1 - r, y0); s.quadraticCurveTo(x1, y0, x1, y0 + r);
  s.lineTo(x1, y1 - r); s.quadraticCurveTo(x1, y1, x1 - r, y1);
  s.lineTo(x0 + r, y1); s.quadraticCurveTo(x0, y1, x0, y1 - r);
  s.lineTo(x0, y0 + r); s.quadraticCurveTo(x0, y0, x0 + r, y0);
  const g = new THREE.ShapeGeometry(s, 3);
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const u = (p.getX(i) - x0) / w;
    uv.setXY(i, flip ? 1 - u : u, (p.getY(i) - y0) / h);
  }
  return g;
}

// The site's ground colour: the mean of the surface layer of the ground textures (sRGB bytes), times
// the lift the terrain gives its untouched natural surface.
export function setMirrorGround(groundTex, mul = [1, 1, 1], mapId = '') {
  far = FAR[mapId] || [[0.022, 0.058, 0.014], 'trees'];
  const im = groundTex && groundTex.image;
  if (!im || !im.data) return;
  const d = im.data, n = im.width * im.height;
  let r = 0, g = 0, b = 0, c = 0;
  for (let i = 0; i < n; i += 61) { r += s2lin(d[i * 4] / 255); g += s2lin(d[i * 4 + 1] / 255); b += s2lin(d[i * 4 + 2] / 255); c++; }
  if (c) albedo.setRGB(r / c * mul[0], g / c * mul[1], b / c * mul[2]);
  key = '';
}

// Follow the light: called every frame, works twice a second and redraws only when the light changed.
export function updateMirror(sky, dt) {
  if (!mat || (wait -= dt) > 0) return;
  wait = 0.5;
  const U = sky.uniforms, zen = U.uZenith.value, hor = U.uHorizon.value;
  // light on level ground: the sun (or moon) on its slope plus the whole sky dome, as Lambert has it
  const up = Math.max(0, (sky.sun.position.y - sky.sun.target.position.y) / 80);
  const sc = sky.sun.color, si = sky.sun.intensity * up, hc = sky.hemi.color, hi = sky.hemi.intensity;
  const E = [(sc.r * si + hc.r * hi) / Math.PI, (sc.g * si + hc.g * hi) / Math.PI, (sc.b * si + hc.b * hi) / Math.PI];
  const Es = [hc.r * hi / Math.PI, hc.g * hi / Math.PI, hc.b * hi / Math.PI]; // shade: sky light only
  const Z = [zen.r, zen.g, zen.b], Hr = [hor.r, hor.g, hor.b];
  const gnd = [albedo.r * E[0], albedo.g * E[1], albedo.b * E[2]];
  // the far line: trees, buildings or a ridge, lit mostly from the side and hazed toward the horizon
  const fa = far[0], fl = [(fa[0] * (E[0] * 0.55 + Es[0] * 0.45)), (fa[1] * (E[1] * 0.55 + Es[1] * 0.45)), (fa[2] * (E[2] * 0.55 + Es[2] * 0.45))];
  const farC = mix(fl, Hr, 0.07);
  // the machine's flank: tracks or tyres and a shaded side
  const flank = [0.045 * Es[0] * 1.6, 0.045 * Es[1] * 1.6, 0.045 * Es[2] * 1.6];
  const edge = [0.16 * E[0], 0.16 * E[1], 0.16 * E[2]];
  const k = [...Z, ...Hr, ...gnd, ...farC, ...edge].map((v) => Math.round(v * 300)).join(',');
  if (k === key) return;
  key = k;
  draw(Z, Hr, gnd, farC, flank, edge, sky.night || 0);
}

function draw(zen, hor, gnd, farC, flank, edge, night) {
  const g = c2, hy = Math.round(H * 0.42);
  // sky: the glass is convex, so the horizon sits a little above the middle
  let gr = g.createLinearGradient(0, 0, 0, hy);
  gr.addColorStop(0, css(zen));
  gr.addColorStop(1, css(hor));
  g.fillStyle = gr;
  g.fillRect(0, 0, W, hy + 1);
  // ground: hazy at the horizon, the site's own colour nearer the machine
  gr = g.createLinearGradient(0, hy, 0, H);
  gr.addColorStop(0, css(mix(gnd, hor, 0.3)));
  gr.addColorStop(0.14, css(gnd));
  gr.addColorStop(1, css(gnd, 0.82));
  g.fillStyle = gr;
  g.fillRect(0, hy, W, H - hy);
  // the skyline: rounded crowns in clumps, blocks of buildings, or a long low ridge
  g.fillStyle = css(farC);
  const shape = far[1];
  if (shape === 'trees') {
    g.fillRect(0, hy - 1, W, 3);
    for (let i = 0, x = -2; x < W + 3; i++) {
      const r = 1.6 + RND[i % RND.length] * 2.6, gap = RND[(i + 7) % RND.length] < 0.2 ? 5 : 0;
      g.beginPath();
      g.arc(x, hy - r * 0.55, r, 0, Math.PI * 2);
      g.fill();
      x += r * 1.15 + gap;
    }
  } else if (shape === 'blocks') {
    for (let i = 0, x = 0; x < W; i++) {
      const w = 4 + RND[i % RND.length] * 7, hh = 2 + RND[(i + 11) % RND.length] * 9;
      g.fillRect(Math.round(x), Math.round(hy + 1 - hh), Math.ceil(w), Math.ceil(hh) + 1);
      x += w + (RND[(i + 3) % RND.length] < 0.3 ? 2 : 0);
    }
  } else {
    g.beginPath();
    g.moveTo(0, hy + 2);
    for (let x = 0; x <= W; x += 4) g.lineTo(x, hy + 1 - 2.5 - 2.2 * Math.sin(x * 0.09 + 1) - RND[(x >> 2) % RND.length] * 1.4);
    g.lineTo(W, hy + 2);
    g.closePath();
    g.fill();
  }
  // two ruts running away behind the machine
  g.strokeStyle = css(gnd, 0.62);
  g.lineWidth = 2.2;
  g.beginPath();
  g.moveTo(W * 0.08, H); g.lineTo(W * 0.42, hy + 3);
  g.moveTo(W * 0.42, H); g.lineTo(W * 0.52, hy + 3);
  g.stroke();
  // the machine's own flank along the inner edge, its top catching the light
  g.fillStyle = css(flank);
  g.beginPath();
  g.moveTo(W, hy - 7); g.lineTo(W * 0.88, hy + 1); g.lineTo(W * 0.6, H); g.lineTo(W, H);
  g.closePath();
  g.fill();
  g.strokeStyle = css(edge);
  g.lineWidth = 1.6;
  g.beginPath();
  g.moveTo(W, hy - 7); g.lineTo(W * 0.88, hy + 1); g.lineTo(W * 0.6, H);
  g.stroke();
  // the glass itself: a soft sheen across it, and the edges darker where the convex glass bends away
  const a = 0.12 * (1 - night * 0.85);
  const sh = g.createLinearGradient(0, 0, W, H * 0.8);
  sh.addColorStop(0.18, 'rgba(255,255,255,0)');
  sh.addColorStop(0.3, `rgba(255,255,255,${a.toFixed(3)})`);
  sh.addColorStop(0.4, 'rgba(255,255,255,0)');
  g.fillStyle = sh;
  g.fillRect(0, 0, W, H);
  const v = g.createRadialGradient(W / 2, H / 2, W * 0.3, W / 2, H / 2, H * 0.62);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(0,0,0,0.38)');
  g.fillStyle = v;
  g.fillRect(0, 0, W, H);
  tex.needsUpdate = true;
}
