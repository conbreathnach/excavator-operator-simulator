// Machine and attachment catalogue. Dimensions in metres, mass in tonnes.
// Arm pin geometry is generated from these numbers in linkage.js.

import { VEHICLES, MACHINE_GROUPS, VEHICLE_TOOLS } from './vehicleSpecs.js';

const D = Math.PI / 180;

export const LIVERIES = [
  { id: 'yellow', name: 'Construction Yellow', paint: 0xf2b200, trim: 0x2b2b2b, accent: 0x1a1a1a },
  { id: 'orange', name: 'Earthmover Orange', paint: 0xe96f12, trim: 0x2a2a2a, accent: 0x1c1c1c },
  { id: 'lime', name: 'Lime & Grey', paint: 0x8cbf26, trim: 0x55585a, accent: 0x202020 },
  { id: 'blue', name: 'Steel Blue', paint: 0x2d6fb3, trim: 0xd8d8d0, accent: 0x1d1d1d },
  { id: 'red', name: 'Fire Red', paint: 0xc4241d, trim: 0x2c2c2c, accent: 0x161616 },
  { id: 'white', name: 'Rental White', paint: 0xe9e8e2, trim: 0xc23a18, accent: 0x222222 },
  { id: 'green', name: 'Forest Green', paint: 0x2f6b34, trim: 0xf0c419, accent: 0x1c1c1c },
];

// s = linear scale relative to the 22 t reference machine.
const EXCAVATORS = [
  {
    id: 'micro', name: 'Micro 1 t', klass: 'mini', mass: 1.0, s: 0.38, coupler: 'S30',
    desc: 'Micro digger with a narrow undercarriage: fits through a garden gate and digs where nothing else will.',
    track: { length: 1.32, gauge: 0.6, shoe: 0.18, height: 0.36, rubber: true, rollers: 3, carriers: 0 },
    house: { tail: 0.6, width: 0.76, deck: 0.33, hood: 0.8, zeroTail: true },
    cab: { canopy: true, width: 0.7, len: 0.9, floor: 0.42, roof: 2.2, x: -0.04 },
    boom: { len: 1.55, swing: [-60 * D, 55 * D], angles: [-53 * D, 73 * D] },
    stick: { len: 0.86, angles: [-160 * D, -33 * D] },
    bucketR: 0.52, blade: { width: 0.78, height: 0.22, reach: 0.8 },
    speed: { track: [0.75, 0.9], swing: 9 * D * 6, cyl: 1.05 }, power: 7.4, maxDigForce: 8,
  },
  {
    id: 'mini3', name: 'Mini 3 t', klass: 'mini', mass: 3.0, s: 0.53, coupler: 'S40',
    desc: 'Three-tonne zero-tail mini with a full cab. The most common hire machine there is: drains, footings and gardens.',
    track: { length: 1.95, gauge: 1.24, shoe: 0.3, height: 0.5, rubber: true, rollers: 4, carriers: 0 },
    house: { tail: 0.86, width: 1.46, deck: 0.47, hood: 1.18, zeroTail: true },
    cab: { width: 0.84, len: 1.2, floor: 0.6, roof: 2.48, x: -0.24 },
    boom: { len: 2.35, swing: [-70 * D, 55 * D], angles: [-51 * D, 70 * D] },
    stick: { len: 1.3, angles: [-159 * D, -31 * D] },
    bucketR: 0.74, blade: { width: 1.54, height: 0.32, reach: 1.18 },
    speed: { track: [1.15, 1.35], swing: 9.5 * D * 6, cyl: 1.0 }, power: 18, maxDigForce: 25,
  },
  {
    id: 'mini', name: 'Mini 1.8 t', klass: 'mini', mass: 1.8, s: 0.45, coupler: 'S30',
    desc: 'Zero-tail-swing mini with canopy, blade, boom offset and rubber tracks. Squeezes in anywhere.',
    track: { length: 1.58, gauge: 1.0, shoe: 0.23, height: 0.42, rubber: true, rollers: 3, carriers: 0 },
    house: { tail: 0.78, width: 1.0, deck: 0.38, hood: 0.95, zeroTail: true },
    cab: { canopy: true, width: 0.82, len: 1.0, floor: 0.5, roof: 2.32, x: -0.06 },
    boom: { len: 1.9, swing: [-70 * D, 55 * D], angles: [-52 * D, 72 * D] },
    stick: { len: 1.02, angles: [-160 * D, -32 * D] },
    bucketR: 0.62, blade: { width: 1.0, height: 0.26, reach: 0.95 },
    speed: { track: [1.0, 1.25], swing: 9.5 * D * 6, cyl: 1.0 }, power: 11, maxDigForce: 15,
  },
  {
    id: 'compact', name: 'Compact 5.5 t', klass: 'compact', mass: 5.5, s: 0.63, coupler: 'S45',
    desc: 'Short-tail compact with cab, blade, boom offset and rubber tracks. The utility workhorse.',
    track: { length: 2.18, gauge: 1.6, shoe: 0.4, height: 0.58, rubber: true, rollers: 4, carriers: 1 },
    house: { tail: 1.08, width: 1.9, deck: 0.58, hood: 1.5, zeroTail: true },
    cab: { width: 0.86, len: 1.28, floor: 0.72, roof: 2.55, x: -0.42 },
    boom: { len: 2.85, swing: [-75 * D, 50 * D], angles: [-50 * D, 68 * D] },
    stick: { len: 1.55, angles: [-158 * D, -30 * D] },
    bucketR: 0.88, blade: { width: 1.9, height: 0.38, reach: 1.45 },
    speed: { track: [1.25, 1.4], swing: 9.5 * D * 6, cyl: 1.0 }, power: 30, maxDigForce: 38,
  },
  {
    id: 'midi', name: 'Midi 8.5 t', klass: 'midi', mass: 8.5, s: 0.74, coupler: 'S60',
    desc: 'Midi with steel tracks, blade and swing boom. Big enough for real work, small enough for the street.',
    track: { length: 2.75, gauge: 1.95, shoe: 0.45, height: 0.66, rubber: false, rollers: 5, carriers: 1 },
    house: { tail: 1.32, width: 2.28, deck: 0.72, hood: 1.75, zeroTail: true },
    cab: { width: 0.95, len: 1.45, floor: 0.85, roof: 2.65, x: -0.62 },
    boom: { len: 3.7, swing: [-60 * D, 55 * D], angles: [-48 * D, 64 * D] },
    stick: { len: 1.95, angles: [-157 * D, -30 * D] },
    bucketR: 1.05, blade: { width: 2.3, height: 0.45, reach: 1.75 },
    speed: { track: [1.4, 1.45], swing: 10 * D * 6, cyl: 1.0 }, power: 48, maxDigForce: 55,
  },
  {
    id: 'short14', name: 'Short Radius 14 t', klass: 'midi', mass: 14.5, s: 0.86, coupler: 'S60',
    desc: 'Short-tail 14 t with a dozer blade: the tail stays inside the tracks, so it works in one lane of a road.',
    track: { length: 3.55, gauge: 1.99, shoe: 0.5, height: 0.78, rubber: false, rollers: 6, carriers: 1 },
    house: { tail: 1.5, width: 2.48, deck: 0.9, hood: 2.0, zeroTail: true },
    cab: { width: 1.0, len: 1.6, floor: 1.05, roof: 2.85, x: -0.7 },
    boom: { len: 4.6, angles: [-47 * D, 62 * D] },
    stick: { len: 2.45, angles: [-157 * D, -29 * D] },
    bucketR: 1.25, blade: { width: 2.49, height: 0.55, reach: 2.05 },
    speed: { track: [1.45, 1.5], swing: 10.5 * D * 6, cyl: 1.0 }, power: 75, maxDigForce: 95,
  },
  {
    id: 'standard', name: 'Standard 22 t', klass: 'standard', mass: 22, s: 1, coupler: 'S70',
    desc: 'The classic 20-tonne crawler excavator. Fast, strong and comfortable - the site favourite.',
    track: { length: 4.45, gauge: 2.38, shoe: 0.6, height: 0.92, rubber: false, rollers: 7, carriers: 2 },
    house: { tail: 2.75, width: 2.54, deck: 1.05, hood: 2.32 },
    cab: { width: 1.0, len: 1.68, floor: 1.32, roof: 2.98, x: -0.77 },
    boom: { len: 5.7, angles: [-46 * D, 61 * D] },
    stick: { len: 2.9, angles: [-156 * D, -28 * D] },
    bucketR: 1.48,
    speed: { track: [1.5, 1.55], swing: 11 * D * 6, cyl: 1.0 }, power: 110, maxDigForce: 150,
  },
  {
    id: 'heavy', name: 'Heavy 36 t', klass: 'heavy', mass: 36, s: 1.17, coupler: 'S80',
    desc: 'Heavy production excavator with a big bucket. Loads a truck in four passes.',
    track: { length: 5.0, gauge: 2.75, shoe: 0.8, height: 1.05, rubber: false, rollers: 8, carriers: 2 },
    house: { tail: 3.2, width: 2.98, deck: 1.2, hood: 2.62 },
    cab: { width: 1.02, len: 1.72, floor: 1.55, roof: 3.22, x: -0.98 },
    boom: { len: 6.5, angles: [-45 * D, 60 * D] },
    stick: { len: 3.2, angles: [-155 * D, -28 * D] },
    bucketR: 1.75,
    speed: { track: [1.45, 1.5], swing: 9.5 * D * 6, cyl: 0.95 }, power: 200, maxDigForce: 230,
  },
  {
    id: 'heavy50', name: 'Heavy 50 t', klass: 'mass', mass: 50, s: 1.3, coupler: 'S90',
    desc: 'Fifty-tonne production machine for bulk earthworks and big rock. Fills an articulated hauler in three passes.',
    track: { length: 5.5, gauge: 3.0, shoe: 0.75, height: 1.15, rubber: false, rollers: 9, carriers: 2 },
    house: { tail: 3.6, width: 3.25, deck: 1.35, hood: 2.9 },
    cab: { width: 1.03, len: 1.75, floor: 1.8, roof: 3.5, x: -1.1 },
    boom: { len: 7.0, angles: [-44.5 * D, 59 * D] },
    stick: { len: 3.4, angles: [-152 * D, -29 * D] },
    bucketR: 1.95,
    speed: { track: [1.3, 1.4], swing: 8.5 * D * 6, cyl: 0.9 }, power: 300, maxDigForce: 300,
  },
  {
    id: 'mass', name: 'Mass 75 t', klass: 'mass', mass: 75, s: 1.48, coupler: 'S90',
    desc: 'Mass excavation monster for quarries. Rock bucket, huge breakout force, slow but unstoppable.',
    track: { length: 6.0, gauge: 3.3, shoe: 0.75, height: 1.3, rubber: false, rollers: 9, carriers: 3 },
    house: { tail: 3.9, width: 3.6, deck: 1.55, hood: 3.2 },
    cab: { width: 1.05, len: 1.78, floor: 2.05, roof: 3.75, x: -1.25 },
    boom: { len: 7.4, angles: [-44 * D, 58 * D] },
    stick: { len: 3.7, angles: [-150 * D, -30 * D] },
    bucketR: 2.1,
    speed: { track: [1.2, 1.3], swing: 7.5 * D * 6, cyl: 0.85 }, power: 380, maxDigForce: 400,
  },
  {
    id: 'longreach', name: 'Long Reach 24 t', klass: 'standard', mass: 24, s: 1, coupler: 'S70',
    desc: '16 m reach front for ditches, rivers and slopes. Small bucket, enormous reach, gentle hydraulics.',
    track: { length: 4.65, gauge: 2.5, shoe: 0.7, height: 0.92, rubber: false, rollers: 7, carriers: 2 },
    house: { tail: 2.75, width: 2.54, deck: 1.05, hood: 2.32 },
    cab: { width: 1.0, len: 1.68, floor: 1.32, roof: 2.98, x: -0.77 },
    boom: { len: 9.4, angles: [-50 * D, 66 * D] },
    stick: { len: 7.0, angles: [-158 * D, -24 * D] },
    bucketR: 1.12, maxBucketWidth: 1.0,
    speed: { track: [1.4, 1.5], swing: 8 * D * 6, cyl: 0.6 }, power: 110, maxDigForce: 70,
  },
];
// smallest first, as they are listed
export const MACHINES = EXCAVATORS.slice().sort((a, b) => a.mass - b.mass);
const STANDARD = MACHINES.find((m) => m.id === 'standard');

export const excavatorById = (id) => MACHINES.find((m) => m.id === id) || STANDARD;
// any machine: the excavators here and the loaders, dozers, haulers and cranes (vehicleSpecs.js)
export const machineById = (id) => MACHINES.find((m) => m.id === id) || VEHICLES.find((m) => m.id === id) || STANDARD;
export const isVehicleId = (id) => VEHICLES.some((m) => m.id === id);
export { VEHICLES, MACHINE_GROUPS, VEHICLE_TOOLS };

// Attachment types. size options are widths (m) per machine class; 'auto' types use machine scale.
export const TOOL_TYPES = [
  { id: 'bucket', name: 'Digging bucket', icon: '🪣', desc: 'General purpose bucket with teeth.', sizes: { mini: [0.3, 0.45, 0.6], compact: [0.4, 0.6, 0.8], midi: [0.45, 0.6, 0.9], standard: [0.6, 0.9, 1.2], heavy: [0.9, 1.3, 1.55], mass: [1.8, 2.2] } },
  { id: 'trench', name: 'Trenching bucket', icon: '⛏️', desc: 'Narrow deep bucket for service trenches.', sizes: { mini: [0.2, 0.25], compact: [0.25, 0.3], midi: [0.3, 0.4], standard: [0.45, 0.6], heavy: [0.6, 0.75], mass: [0.9] } },
  { id: 'grading', name: 'Grading bucket', icon: '📏', desc: 'Wide smooth-lip ditching bucket for finishing slopes and levels.', sizes: { mini: [0.9, 1.0], compact: [1.2, 1.4], midi: [1.5, 1.7], standard: [1.8, 2.1], heavy: [2.2, 2.5], mass: [2.8] } },
  { id: 'rock', name: 'Rock bucket', icon: '🪨', desc: 'Heavy-duty V-lip bucket with tiger teeth for rock and rubble.', sizes: { midi: [0.75], standard: [1.0, 1.2], heavy: [1.35, 1.6], mass: [2.0, 2.4] } },
  { id: 'sieve', name: 'Riddle bucket', icon: '🧺', desc: 'Skeleton bucket: soil falls through, stones stay in.', sizes: { compact: [0.8], midi: [1.0], standard: [1.3], heavy: [1.6] } },
  { id: 'breaker', name: 'Rock breaker', icon: '🔨', desc: 'Hydraulic hammer for rock, concrete and boulders. Press and hold fire.', sizes: { auto: [1] } },
  { id: 'forks', name: 'Pallet forks', icon: '🍴', desc: 'Floating pallet forks. Lift pallets of bricks, blocks and pipes.', sizes: { auto: [1] } },
  { id: 'grapple', name: 'Sorting grapple', icon: '🦀', desc: 'Rotating demolition & sorting grapple. Grab logs, rocks and debris.', sizes: { midi: [1], standard: [1], heavy: [1], mass: [1] } },
  { id: 'saw', name: 'Grapple saw', icon: '🪚', desc: 'Log grapple with a chainsaw beside the jaws. Grip a trunk and keep closing to cut it.', sizes: { compact: [1], midi: [1], standard: [1], heavy: [1] } },
  { id: 'auger', name: 'Earth auger', icon: '🌀', desc: 'Drill post holes and piles. Spin it and push down.', sizes: { mini: [0.2, 0.3], compact: [0.3, 0.45], midi: [0.45, 0.6], standard: [0.6, 0.9] } },
  { id: 'ripper', name: 'Ripper tooth', icon: '🦷', desc: 'Single shank that tears up rock, frost and pavement.', sizes: { midi: [1], standard: [1], heavy: [1], mass: [1] } },
  { id: 'compactor', name: 'Compaction plate', icon: '🧱', desc: 'Vibrating plate to compact and flatten loose fill.', sizes: { compact: [1], midi: [1], standard: [1] } },
  { id: 'magnet', name: 'Lifting magnet', icon: '🧲', desc: 'Electro-magnet: picks up steel plates, pipes and scrap.', sizes: { midi: [1], standard: [1], heavy: [1] } },
  { id: 'hcb', name: 'High-capacity bucket', icon: '🥣', desc: 'Wide, deep loading bucket for loose soil, gravel and stockpiles. Big bites, light teeth: not for rock.', sizes: { mini: [0.6], compact: [0.9], midi: [1.1], standard: [1.4, 1.6], heavy: [1.8], mass: [2.4, 2.8] } },
  { id: 'crusher', name: 'Concrete crusher', icon: '🗜️', desc: 'Demolition pulveriser on a rotator: close the jaws on concrete, paving or rock to crunch it into rubble. Grips debris too.', sizes: { compact: [1], midi: [1], standard: [1], heavy: [1], mass: [1] } },
  { id: 'mulcher', name: 'Forestry mulcher', icon: '🌲', desc: 'A drum of carbide teeth spinning at 2000 rpm: chews standing trees, logs and stumps into chips. Switch on and lower it in.', sizes: { compact: [1], midi: [1], standard: [1], heavy: [1] } },
  { id: 'drum', name: 'Drum cutter', icon: '⚙️', desc: 'Twin rotating cutter heads that mill rock, frozen ground and concrete away smoothly, without the hammering. Hold fire and press in.', sizes: { compact: [1], midi: [1], standard: [1], heavy: [1], mass: [1] } },
  { id: 'rake', name: 'Root rake', icon: '🔱', desc: 'Curved tines that tear out roots and brush, loosen the ground and comb out the stones.', sizes: { compact: [1], midi: [1], standard: [1], heavy: [1], mass: [1] } },
  { id: 'wheel', name: 'Compaction wheel', icon: '🛞', desc: 'Sheepsfoot wheel for trench backfill: press down and roll it along to pack the fill hard.', sizes: { mini: [1], compact: [1], midi: [1], standard: [1], heavy: [1] } },
  { id: 'hook', name: 'Lifting hook', icon: '🪝', desc: 'Swivel hook on a short chain off the coupler. Lower it onto a load, hook on and lift it on its sling.', sizes: { auto: [1] } },
  { id: 'vacuum', name: 'Vacuum lifter', icon: '💨', desc: 'Suction pad for laying pipes, kerbs, plates and blocks without slings. Set it on top, switch on and lift.', sizes: { compact: [1], midi: [1], standard: [1], heavy: [1] } },
];
export const toolTypeById = (id) => TOOL_TYPES.find((t) => t.id === id) || VEHICLE_TOOLS.find((t) => t.id === id) || TOOL_TYPES[0];

export function toolSizes(typeId, klass) {
  const t = toolTypeById(typeId);
  if (!t || !t.sizes) return null; // 'none': the bare coupler
  if (t.sizes.auto) return t.sizes.auto;
  return t.sizes[klass] || null;
}

// Which machine classes can carry a tiltrotator / thumb
export const TILTROTATOR_CLASSES = ['compact', 'midi', 'standard', 'heavy'];
// a 3 t mini can carry a small tiltrotator too
export const canTilt = (m) => TILTROTATOR_CLASSES.includes(m.klass) || m.id === 'mini3';
export const THUMB_CLASSES = ['mini', 'compact', 'midi', 'standard', 'heavy'];

export function defaultLoadout(machine) {
  if (machine.tools) return { tool: machine.tools[0], size: 1, tilt: false, thumb: false, tiltGrip: false };
  const sizes = toolSizes('bucket', machine.klass);
  return { tool: 'bucket', size: sizes[Math.min(1, sizes.length - 1)], tilt: false, thumb: false, tiltGrip: false };
}

// Machine options, chosen when the machine is ordered (kept with the loadout): stick length,
// a dozer blade on the bigger machines, and the track shoes
export const STICKS = { short: { name: 'Short', len: 0.8, force: 1.15 }, std: { name: 'Standard', len: 1, force: 1 }, long: { name: 'Long', len: 1.28, force: 0.84 } };
export const SHOES = { std: 'Standard', wide: 'Wide (LGP)', rubber: 'Rubber pads' };
// undercarriage: the mid-size machines also come on wheels (front axle steers, a support blade in
// front and a pair of outriggers behind)
export const UNDERS = { tracks: 'Tracks', wheels: 'Wheels' };
const WHEELED = ['midi', 'short14', 'standard'];
export function machineOptions(m) {
  if (!m || m.tools) return { stick: false, blade: false, shoes: false, under: false };
  return {
    stick: m.id !== 'longreach' && m.id !== 'micro',
    blade: !m.blade && (m.id === 'standard' || m.id === 'heavy'),
    shoes: !m.track.rubber,
    under: WHEELED.includes(m.id),
  };
}
// a wheeled undercarriage in place of the tracks: the house rides higher on the axles
function wheeledSpec(sp, base) {
  const s = base.s, T = base.track, H = base.house, C = base.cab;
  // road tyres hardly shrink with the machine: 10.00-20 twins (about 1.1 m) on a 20 t one
  const R = 0.56 * Math.pow(s, 0.4), tw = 0.3 * Math.sqrt(s), gap = 0.05 * s;
  const wb = Math.round(Math.max(2.0 * s, T.length * 0.6) * 100) / 100;
  const gauge = Math.round(Math.min(T.gauge, 1.95 * s) * 100) / 100;
  const set = 2 * tw + gap; // twin tyres
  const lift = Math.max(0.24 * s, 2 * R + 0.16 * s - H.deck); // the house clears the tyres
  sp.wheels = { R, tw, gap, wb, gauge, maxSteer: 30 * Math.PI / 180 };
  sp.track = { ...T, length: wb + 2 * R, gauge, shoe: set, height: H.deck + lift - 0.14 * s, rubber: true, wheels: true };
  sp.house = { ...H, deck: H.deck + lift, hood: H.hood + lift };
  sp.cab = { ...C, floor: C.floor + lift, roof: C.roof + lift };
  sp.blade = { width: Math.round((gauge + set) * 100) / 100, height: 0.52 * s, reach: wb / 2 + R + 0.42 * s };
  // outriggers: hinged low on the back box; stowed they fold up beside it, under the counterweight
  // (the tail swings over them), and down they stand the pads a little below the tyres
  const oy = R, oL = 1.05 * s, ox = gauge / 2 - set * 0.75;
  const stow = Math.acos(Math.max(-1, -(H.deck + lift - 0.12 * s - oy) / oL));
  const down = Math.acos(Math.min(1, (oy + 0.06 * s) / oL));
  sp.outriggers = { x: ox, z: wb / 2 + R + 0.18 * s, y: oy, L: oL, pad: 0.3 * s, stow, down };
  sp.speed = { ...base.speed, wheel: [2.8, 8.3] };
  sp.mass = Math.round((sp.mass + 1.6 * s * s * s) * 10) / 10;
}
// the spec of the machine as ordered: a copy of the catalogue entry with the options applied
export function configureSpec(base, lo) {
  if (!base || base.tools || !lo) return base;
  const o = machineOptions(base), sp = { ...base };
  const st = o.stick && STICKS[lo.stick];
  if (st && lo.stick !== 'std') {
    sp.stick = { ...base.stick, len: Math.round(base.stick.len * st.len * 100) / 100 };
    sp.maxDigForce = Math.round(base.maxDigForce * st.force);
  }
  if (o.shoes && lo.shoes === 'wide') sp.track = { ...base.track, shoe: Math.round(base.track.shoe * 1.45 * 100) / 100, wide: true };
  else if (o.shoes && lo.shoes === 'rubber') sp.track = { ...base.track, rubber: true, pads: true };
  const wheels = o.under && lo.under === 'wheels';
  if (o.blade && lo.blade && !wheels) {
    const T = sp.track, s = base.s;
    sp.blade = { width: Math.round((T.gauge + T.shoe) * 100) / 100, height: 0.62 * s, reach: T.length / 2 + 0.5 * s };
    sp.mass = Math.round((base.mass + 1.4 * s * s * s) * 10) / 10;
  }
  if (wheels) wheeledSpec(sp, base);
  sp.config = { stick: st ? lo.stick : 'std', blade: !!(o.blade && lo.blade) && !wheels, shoes: o.shoes && !wheels ? lo.shoes || 'std' : 'std', under: wheels ? 'wheels' : 'tracks' };
  return sp;
}
export function describeConfig(sp) {
  const c = sp && sp.config;
  if (!c) return '';
  const out = [];
  if (c.stick !== 'std') out.push(`${STICKS[c.stick].name.toLowerCase()} stick`);
  if (c.blade) out.push('dozer blade');
  if (c.shoes !== 'std') out.push(SHOES[c.shoes].toLowerCase() + (c.shoes === 'wide' ? ' shoes' : ''));
  if (c.under === 'wheels') out.push('wheels with outriggers');
  return out.join(' · ');
}

export function describeLoadout(lo) {
  const vt = VEHICLE_TOOLS.find((t) => t.id === lo.tool);
  if (vt) return vt.name;
  const tr = lo.tiltGrip ? 'Tiltrotator with gripper' : 'Tiltrotator';
  if (lo.tool === 'none') return lo.tilt ? `${tr}, no attachment` : 'Quick coupler, no attachment';
  const t = toolTypeById(lo.tool);
  let s = t.name;
  if (['bucket', 'trench', 'grading', 'rock', 'sieve', 'auger', 'hcb'].includes(lo.tool)) s += ` ${Math.round(lo.size * 1000)} mm`;
  if (lo.tilt) s = `${tr} + ${s}`;
  if (lo.thumb) s += ' + thumb';
  return s;
}
