// Small math helpers shared by every module.
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => clamp((v - a) / (b - a), 0, 1);
export const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
// Frame-rate independent exponential smoothing toward a target.
export const damp = (cur, target, rate, dt) => target + (cur - target) * Math.exp(-rate * dt);
export const dampAngle = (cur, target, rate, dt) => cur + wrapAngle(target - cur) * (1 - Math.exp(-rate * dt));
export const wrapAngle = (a) => {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
};
// Move value toward target by at most maxDelta.
export const approach = (cur, target, maxDelta) =>
  cur < target ? Math.min(cur + maxDelta, target) : Math.max(cur - maxDelta, target);
export const deg = (d) => (d * Math.PI) / 180;
export const sign = (v) => (v > 0 ? 1 : v < 0 ? -1 : 0);
// Apply a deadzone and rescale so output still reaches 1.
export const deadzone = (v, dz) => {
  const a = Math.abs(v);
  if (a <= dz) return 0;
  return (sign(v) * (a - dz)) / (1 - dz);
};
// Response curve for joystick feel: mixes linear and cubic.
export const expo = (v, k) => v * (1 - k) + v * v * v * k;

// 2D helpers on plain arrays/objects for the arm linkage solver.
export function circleIntersect(ax, ay, ra, bx, by, rb, pickSide) {
  // Returns intersection point of circle A and circle B. pickSide = +1/-1 selects which of
  // the two solutions (left/right of A->B). Returns null if no intersection.
  const dx = bx - ax, dy = by - ay;
  const d2 = dx * dx + dy * dy;
  const d = Math.sqrt(d2);
  if (d < 1e-9) return null;
  const a = (ra * ra - rb * rb + d2) / (2 * d);
  let h2 = ra * ra - a * a;
  if (h2 < 0) {
    if (h2 < -1e-3) return null;
    h2 = 0;
  }
  const h = Math.sqrt(h2);
  const mx = ax + (a * dx) / d, my = ay + (a * dy) / d;
  return { x: mx - (pickSide * h * dy) / d, y: my + (pickSide * h * dx) / d };
}

export function formatTime(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export const isTouchDevice = () =>
  'ontouchstart' in window || navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches;
