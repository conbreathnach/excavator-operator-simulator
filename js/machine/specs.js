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
export const MACHINES = [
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

export const excavatorById = (id) => MACHINES.find((m) => m.id === id) || MACHINES[3];
// any machine: the excavators here and the loaders, dozers, haulers and cranes (vehicleSpecs.js)
export const machineById = (id) => MACHINES.find((m) => m.id === id) || VEHICLES.find((m) => m.id === id) || MACHINES[3];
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
export const THUMB_CLASSES = ['mini', 'compact', 'midi', 'standard', 'heavy'];

export function defaultLoadout(machine) {
  if (machine.tools) return { tool: machine.tools[0], size: 1, tilt: false, thumb: false };
  const sizes = toolSizes('bucket', machine.klass);
  return { tool: 'bucket', size: sizes[Math.min(1, sizes.length - 1)], tilt: false, thumb: false };
}

export function describeLoadout(lo) {
  const vt = VEHICLE_TOOLS.find((t) => t.id === lo.tool);
  if (vt) return vt.name;
  if (lo.tool === 'none') return lo.tilt ? 'Tiltrotator, no attachment' : 'Quick coupler, no attachment';
  const t = toolTypeById(lo.tool);
  let s = t.name;
  if (['bucket', 'trench', 'grading', 'rock', 'sieve', 'auger'].includes(lo.tool)) s += ` ${Math.round(lo.size * 1000)} mm`;
  if (lo.tilt) s = 'Tiltrotator + ' + s;
  if (lo.thumb) s += ' + thumb';
  return s;
}
