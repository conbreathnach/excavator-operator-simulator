// Every machine on site that isn't an excavator: loaders, dozers, haulers, rollers, graders,
// forklifts and cranes. Metres and tonnes; forward is -z, +x is right, y = 0 is the ground under
// the machine's reference point (between the axles, or the articulation hinge).
// `s` is a rough linear scale against the 22 t excavator (effects, sounds and recovery use it).

const D = Math.PI / 180;

// mirror a list of right-hand wheels to both sides
const pair = (list) => list.flatMap((w) => [{ ...w, x: -w.x, side: 0 }, { ...w, side: 1 }]);

// lengths scaled by k (the cab is given separately: operators don't scale)
function scaled(base, k, over) {
  const sc = (v) => (typeof v === 'number' ? v * k : Array.isArray(v) ? v.map(sc) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([a, b]) => [a, sc(b)])) : v);
  const keep = ['id', 'kind', 'arms', 'name', 'klass', 'model', 'icon', 'desc', 'tools', 'variant'];
  const out = {};
  for (const [a, b] of Object.entries(base)) {
    if (keep.includes(a)) out[a] = b;
    else if (a === 'drive') out[a] = { ...b };
    else if (a === 'impl') {
      const o = {};
      for (const [c, d] of Object.entries(b)) {
        if (['a', 'tilt', 'liftT', 'tiltT', 'shanks', 'u'].includes(c)) o[c] = d;
        else if (['cap', 'forkCap'].includes(c)) o[c] = d * k * k * k;
        else o[c] = sc(d);
      }
      out[a] = o;
    } else if (a === 'wheels') out[a] = b.map((w) => ({ ...w, x: w.x * k, z: w.z * k, R: w.R * k, W: w.W * k }));
    else if (a === 'artic') out[a] = { ...b, z: b.z * k };
    else if (a === 'trk') out[a] = { ...b, length: b.length * k, gauge: b.gauge * k, shoe: b.shoe * k, height: b.height * k };
    else if (a === 'mass' || a === 's') out[a] = b;
    else out[a] = sc(b);
  }
  const { impl, ...rest } = over;
  if (impl) out.impl = { ...out.impl, ...impl };
  return Object.assign(out, rest);
}

const WHEEL_LOADER = {
  id: 'wheelloader', kind: 'loader', arms: 'zbar', name: 'Wheel loader 19 t', klass: 'standard', model: 'WL950', icon: '🚜', mass: 19, s: 1.0,
  desc: 'Articulated wheel loader with Z-bar linkage. Fill from the pile, load the tippers, stockpile and carry pallets on forks.',
  drive: { type: 'wheels', steer: 'artic', vLow: 3.2, vHigh: 9.5, rev: 0.75 },
  artic: { z: 0, part: 'front', max: 38 * D },
  wheels: pair([{ x: 1.1, z: -1.675, R: 0.81, W: 0.6, drive: true, part: 'front' }, { x: 1.1, z: 1.675, R: 0.81, W: 0.6, drive: true, part: 'rear' }]),
  cab: { x0: -0.7, x1: 0.7, y0: 1.72, y1: 3.42, z0: 0.18, z1: 1.78 },
  hood: { z0: 1.78, z1: 4.4, y0: 1.05, y1: 2.6, w: 1.66 },
  frame: { y0: 0.62, y1: 1.45, w: 0.86, front: -2.35 },
  exhaust: [0.36, 3.3, 2.75],
  impl: { pivot: [0.66, 2.05, -1.0], len: 3.37, a: [-29 * D, 38 * D], tilt: [-0.95, 0.78], liftT: 5.6, tiltT: 1.8, bw: 3.1, bdepth: 1.42, bh: 1.3, drop: 0.4, cap: 3.3, forkLen: 1.6, forkCap: 6000 },
  tools: ['lbucket', 'forks'], com: [1.05, 0.55],
};

const DOZER = {
  id: 'dozer', kind: 'dozer', name: 'Dozer 21 t', klass: 'standard', model: 'DZ6', icon: '🚧', mass: 21, s: 1.0,
  desc: 'Crawler dozer with a semi-U blade (lift and tilt) and a three-shank ripper. Strip, push, spread and level.',
  drive: { type: 'tracks', steer: 'skid', vLow: 1.2, vHigh: 3.1, rev: 1.25 },
  trk: { length: 3.62, gauge: 1.88, shoe: 0.56, height: 0.95, rubber: false, rollers: 7, carriers: 1 },
  cab: { x0: -0.72, x1: 0.72, y0: 1.82, y1: 3.2, z0: 0.3, z1: 1.8 },
  hood: { z0: -2.35, z1: 0.3, y0: 0.95, y1: 2.28, w: 1.34 },
  exhaust: [0.32, 2.85, -1.55],
  impl: { bw: 3.42, bh: 1.36, bz: -2.95, arm: [1.18, 0.5, -0.4], lift: [-0.45, 1.1], tiltMax: 0.42, ripZ: 2.35, ripDepth: 0.65, shanks: 3 },
  tools: ['blade'], com: [0.95, -0.15],
};

const DUMP_ADT = {
  id: 'adt', kind: 'dump', variant: 'adt', name: 'Articulated dumper 30 t', klass: 'heavy', model: 'AD30', icon: '🚛', mass: 24, s: 1.1,
  desc: '6x6 articulated dump truck. Gets anywhere on a muddy site; tips its body out the back.',
  drive: { type: 'wheels', steer: 'artic', vLow: 5, vHigh: 13, rev: 0.45 },
  artic: { z: -1.3, part: 'rear', max: 44 * D },
  wheels: pair([{ x: 1.3, z: -2.9, R: 0.92, W: 0.72, drive: true, part: 'front' }, { x: 1.3, z: 1.5, R: 0.92, W: 0.72, drive: true, part: 'rear' }, { x: 1.3, z: 3.22, R: 0.92, W: 0.72, drive: true, part: 'rear' }]),
  cab: { x0: -0.8, x1: 0.8, y0: 2.0, y1: 3.62, z0: -3.6, z1: -2.05 },
  hood: { z0: -4.7, z1: -3.6, y0: 1.2, y1: 2.85, w: 1.95 },
  frame: { y0: 0.75, y1: 1.6, w: 1.0, front: -4.6 },
  exhaust: [0.78, 3.3, -4.45],
  impl: { z0: -0.95, z1: 4.75, w: 3.25, floor: 2.0, side: 1.7, head: 2.0, hinge: [1.75, 4.35], tipMax: 70 * D, tipT: 9, dir: 1, cap: 18 },
  tools: ['body'], com: [1.55, -0.6],
};

export const VEHICLES = [
  {
    id: 'skidsteer', kind: 'loader', arms: 'radial', name: 'Skid steer 3.9 t', klass: 'compact', model: 'SK65', icon: '🚜', mass: 3.9, s: 0.48,
    desc: 'Wheeled skid steer loader: turns on the spot, fills, grades and carries pallets into tight corners.',
    drive: { type: 'wheels', steer: 'skid', vLow: 2.0, vHigh: 3.4, rev: 0.9 },
    wheels: pair([{ x: 0.74, z: -0.58, R: 0.42, W: 0.31, drive: true }, { x: 0.74, z: 0.58, R: 0.42, W: 0.31, drive: true }]),
    cab: { x0: -0.47, x1: 0.47, y0: 0.6, y1: 1.98, z0: -0.74, z1: 0.42 },
    hood: { z0: 0.42, z1: 1.42, y0: 0.32, y1: 1.2, w: 1.14 },
    frame: { y0: 0.24, y1: 0.78, w: 1.12, front: -1.0 },
    exhaust: [0.34, 1.32, 1.12],
    impl: { pivot: [0.8, 1.66, 1.18], len: 2.74, a: [-31 * D, 33 * D], tilt: [-0.98, 0.62], liftT: 3.3, tiltT: 1.5, bw: 1.85, bdepth: 0.72, bh: 0.62, drop: 0.3, cap: 0.48, forkLen: 1.07, forkCap: 1400 },
    tools: ['lbucket', 'forks'], com: [0.62, 0.3],
  },
  {
    id: 'ctl', kind: 'loader', arms: 'radial', name: 'Compact track loader 5 t', klass: 'compact', model: 'TL75', icon: '🚜', mass: 5.0, s: 0.52,
    desc: 'Skid steer on rubber tracks: floats over soft ground and pushes harder than the wheeled one.',
    drive: { type: 'tracks', steer: 'skid', vLow: 2.2, vHigh: 3.6, rev: 0.9 },
    trk: { length: 2.08, gauge: 1.5, shoe: 0.45, height: 0.52, rubber: true, rollers: 4, carriers: 0 },
    cab: { x0: -0.47, x1: 0.47, y0: 0.66, y1: 2.06, z0: -0.76, z1: 0.42 },
    hood: { z0: 0.42, z1: 1.5, y0: 0.4, y1: 1.26, w: 1.1 },
    frame: { y0: 0.4, y1: 0.86, w: 1.0, front: -1.02 },
    exhaust: [0.34, 1.38, 1.18],
    impl: { pivot: [0.82, 1.74, 1.24], len: 2.88, a: [-31 * D, 33 * D], tilt: [-0.98, 0.62], liftT: 3.5, tiltT: 1.5, bw: 1.98, bdepth: 0.76, bh: 0.64, drop: 0.31, cap: 0.55, forkLen: 1.07, forkCap: 1800 },
    tools: ['lbucket', 'forks'], com: [0.66, 0.32],
  },
  scaled(WHEEL_LOADER, 0.58, {
    id: 'compactloader', name: 'Compact wheel loader 5.5 t', klass: 'compact', model: 'WL35', mass: 5.5, s: 0.6,
    desc: 'Small articulated loader for yards, farms and landscaping. Nimble, with a tall cab for its size.',
    drive: { type: 'wheels', steer: 'artic', vLow: 2.6, vHigh: 5.6, rev: 0.8 },
    cab: { x0: -0.5, x1: 0.5, y0: 1.0, y1: 2.5, z0: 0.06, z1: 1.08 },
    exhaust: [0.26, 2.0, 1.6],
  }),
  WHEEL_LOADER,
  scaled(WHEEL_LOADER, 2.05, {
    id: 'miningloader', name: 'Mining loader 195 t', klass: 'mass', model: 'WL994', mass: 195, s: 2.3,
    desc: 'A giant of the open-cut mines: a 19 m³ bucket fills a haul truck in a handful of passes.',
    drive: { type: 'wheels', steer: 'artic', vLow: 2.6, vHigh: 6.5, rev: 0.75 },
    cab: { x0: -1.05, x1: 1.05, y0: 4.6, y1: 6.75, z0: 0.6, z1: 2.7 },
    impl: { cap: 19, forkCap: 30000 },
    tools: ['lbucket'],
  }),
  {
    id: 'telehandler', kind: 'tele', name: 'Telehandler 4 t / 17 m', klass: 'midi', model: 'TH417', icon: '🏗️', mass: 11, s: 0.72,
    desc: 'Telescopic handler with four-wheel steer: pallets up onto scaffolds and roofs, or a bucket on the end.',
    drive: { type: 'wheels', steer: 'all', vLow: 2.6, vHigh: 8.5, rev: 0.8, maxSteer: 32 * D },
    wheels: pair([{ x: 0.98, z: -1.45, R: 0.62, W: 0.42, drive: true, steer: 1 }, { x: 0.98, z: 1.45, R: 0.62, W: 0.42, drive: true, steer: -1 }]),
    cab: { x0: -1.08, x1: -0.14, y0: 0.82, y1: 2.42, z0: -1.12, z1: 0.62 },
    hood: { z0: -0.4, z1: 2.25, y0: 0.62, y1: 1.62, w: 0.62, x: 0.66 },
    frame: { y0: 0.42, y1: 0.98, w: 0.9, front: -2.1 },
    exhaust: [0.88, 2.1, 1.35],
    impl: { pivot: [0.22, 1.72, 1.85], base: 5.9, ext: 11.0, a: [-4 * D, 70 * D], tilt: [-1.1, 0.75], liftT: 7, tiltT: 2.4, extT: 14, bw: 2.3, bdepth: 1.1, bh: 0.95, drop: 0.36, cap: 1.5, forkLen: 1.2, forkCap: 4000 },
    tools: ['forks', 'lbucket'], com: [0.92, 0.35],
  },
  {
    id: 'forklift', kind: 'forklift', name: 'Forklift 3 t', klass: 'mini', model: 'FD30', icon: '🍴', mass: 4.6, s: 0.42,
    desc: 'Diesel counterbalance forklift with side shift. Rear-wheel steer swings the tail: mind the corners.',
    drive: { type: 'wheels', steer: 'rear', vLow: 2.4, vHigh: 5.2, rev: 0.9, maxSteer: 72 * D },
    wheels: pair([{ x: 0.5, z: -0.48, R: 0.34, W: 0.24, drive: true }, { x: 0.45, z: 1.18, R: 0.28, W: 0.19, drive: false, steer: -1 }]),
    cab: { x0: -0.55, x1: 0.55, y0: 0.62, y1: 2.12, z0: -0.66, z1: 0.6, canopy: true },
    hood: { z0: -0.05, z1: 1.2, y0: 0.38, y1: 1.12, w: 1.1 },
    frame: { y0: 0.2, y1: 0.7, w: 1.12, front: -0.86 },
    exhaust: [0.42, 2.0, 0.5],
    impl: { mastZ: -0.98, mastH: 2.25, lift: 4.3, tilt: [-6 * D, 10 * D], liftT: 4.5, tiltT: 2, forkLen: 1.07, forkCap: 3000, shift: 0.1 },
    tools: ['forks'], com: [0.78, 0.48],
  },
  DOZER,
  scaled(DOZER, 1.78, {
    id: 'miningdozer', name: 'Mining dozer 105 t', klass: 'mass', model: 'DZ11', mass: 105, s: 1.9,
    desc: 'The biggest dozer on the mine: a 34 m³ U-blade and a single shank that tears through rock.',
    drive: { type: 'tracks', steer: 'skid', vLow: 1.1, vHigh: 3.0, rev: 1.25 },
    cab: { x0: -0.95, x1: 0.95, y0: 3.3, y1: 5.15, z0: 0.6, z1: 2.6 },
    impl: { bw: 6.4, bh: 2.55, bz: -5.25, arm: [2.1, 0.9, -0.7], lift: [-0.75, 1.9], tiltMax: 0.8, ripZ: 4.2, ripDepth: 1.3, shanks: 1, u: true },
  }),
  {
    id: 'sitedumper', kind: 'dump', variant: 'site', name: 'Site dumper 6 t', klass: 'compact', model: 'SD6', icon: '🛻', mass: 4.6, s: 0.58,
    desc: 'Front-tipping site dumper: the workhorse of every small job. Tips its skip forwards.',
    drive: { type: 'wheels', steer: 'artic', vLow: 2.6, vHigh: 7.5, rev: 0.8 },
    artic: { z: 0.05, part: 'front', max: 35 * D },
    wheels: pair([{ x: 0.78, z: -0.78, R: 0.6, W: 0.42, drive: true, part: 'front' }, { x: 0.78, z: 0.98, R: 0.6, W: 0.42, drive: true, part: 'rear' }]),
    cab: { x0: -0.5, x1: 0.5, y0: 1.08, y1: 2.6, z0: 0.3, z1: 1.32, canopy: true },
    hood: { z0: 0.22, z1: 1.7, y0: 0.5, y1: 1.12, w: 1.3 },
    frame: { y0: 0.4, y1: 0.85, w: 0.9, front: -1.2 },
    exhaust: [0.5, 1.6, 1.4],
    impl: { z0: -2.3, z1: -0.42, w: 1.95, floor: 0.82, side: 0.85, head: 0.86, hinge: [0.72, -1.95], tipMax: 85 * D, tipT: 4, dir: -1, cap: 3.5 },
    tools: ['body'], com: [0.85, 0.15],
  },
  DUMP_ADT,
  {
    id: 'haultruck', kind: 'dump', variant: 'rigid', name: 'Mining haul truck 230 t', klass: 'mass', model: 'HT793', icon: '🚚', mass: 165, s: 2.6,
    desc: 'Rigid-frame haul truck the size of a house: 230 t a load up the ramp out of the pit.',
    drive: { type: 'wheels', steer: 'front', vLow: 4, vHigh: 13, rev: 0.35, maxSteer: 36 * D },
    wheels: [
      ...pair([{ x: 2.75, z: -2.95, R: 1.8, W: 1.05, drive: false, steer: 1 }]),
      ...pair([{ x: 1.75, z: 2.95, R: 1.8, W: 1.05, drive: true }, { x: 2.9, z: 2.95, R: 1.8, W: 1.05, drive: true, dual: true }]),
    ],
    cab: { x0: -2.9, x1: -1.3, y0: 4.55, y1: 6.35, z0: -5.0, z1: -3.25 },
    hood: { z0: -5.7, z1: -1.2, y0: 1.9, y1: 4.5, w: 2.5 },
    frame: { y0: 1.4, y1: 2.6, w: 1.6, front: -5.6 },
    exhaust: [1.0, 5.2, -3.6],
    impl: { z0: -2.05, z1: 6.9, w: 7.3, floor: 3.4, side: 2.6, head: 3.7, hinge: [3.0, 5.15], tipMax: 58 * D, tipT: 18, dir: 1, cap: 130, canopy: 3.9 },
    tools: ['body'], com: [2.7, 0.2],
  },
  {
    id: 'roller', kind: 'roller', name: 'Soil roller 12 t', klass: 'midi', model: 'SR12', icon: '🛞', mass: 12, s: 0.8,
    desc: 'Single-drum vibratory roller: compacts and flattens fill. A to switch the vibration on.',
    drive: { type: 'wheels', steer: 'artic', vLow: 1.8, vHigh: 3.8, rev: 1 },
    artic: { z: -0.35, part: 'front', max: 36 * D },
    wheels: [{ x: 0, z: -1.6, R: 0.76, W: 2.13, drive: true, part: 'front', drum: true, side: 2 }, ...pair([{ x: 0.86, z: 1.48, R: 0.79, W: 0.62, drive: true, part: 'rear' }])],
    cab: { x0: -0.62, x1: 0.62, y0: 1.55, y1: 3.0, z0: -0.2, z1: 1.06 },
    hood: { z0: 1.06, z1: 2.66, y0: 0.9, y1: 2.0, w: 1.6 },
    frame: { y0: 0.7, y1: 1.4, w: 0.8, front: -2.6 },
    exhaust: [0.45, 2.45, 2.1],
    impl: {},
    tools: ['drum'], com: [1.0, 0.0],
  },
  {
    id: 'grader', kind: 'grader', name: 'Motor grader 18 t', klass: 'standard', model: 'MG140', icon: '📐', mass: 18, s: 1.0,
    desc: 'Articulated motor grader with a 3.7 m moldboard: cut, spread and finish to level. Y / X turn the blade.',
    drive: { type: 'wheels', steer: 'front', vLow: 2.8, vHigh: 10, rev: 0.8, maxSteer: 40 * D },
    artic: { z: 0.4, part: 'front', max: 22 * D, manual: true },
    wheels: pair([{ x: 1.05, z: -4.2, R: 0.66, W: 0.38, drive: false, steer: 1, part: 'front' }, { x: 1.05, z: 1.78, R: 0.66, W: 0.38, drive: true, part: 'rear' }, { x: 1.05, z: 3.28, R: 0.66, W: 0.38, drive: true, part: 'rear' }]),
    cab: { x0: -0.76, x1: 0.76, y0: 1.5, y1: 3.32, z0: 0.42, z1: 1.86 },
    hood: { z0: 1.86, z1: 4.2, y0: 0.95, y1: 2.3, w: 1.32 },
    frame: { y0: 1.3, y1: 1.85, w: 0.5, front: -4.7 },
    exhaust: [0.32, 2.75, 3.4],
    impl: { bz: -1.05, bw: 3.66, bh: 0.62, lift: [-0.25, 0.5], rot: 55 * D, shift: 0.65 },
    tools: ['moldboard'], com: [1.2, 0.6],
  },
  {
    id: 'mobilecrane', kind: 'crane', name: 'All-terrain crane 60 t', klass: 'heavy', model: 'AT60', icon: '🏗️', mass: 48, s: 1.2,
    desc: 'Four-axle mobile crane with a 44 m telescopic boom. D-pad ↓ sets the outriggers; then slew, luff, telescope and hoist.',
    drive: { type: 'wheels', steer: 'front', vLow: 4, vHigh: 12, rev: 0.5, maxSteer: 34 * D },
    wheels: pair([{ x: 1.07, z: -4.45, R: 0.72, W: 0.48, drive: true, steer: 1 }, { x: 1.07, z: -2.8, R: 0.72, W: 0.48, drive: true, steer: 0.7 }, { x: 1.07, z: 1.3, R: 0.72, W: 0.48, drive: true, steer: 0 }, { x: 1.07, z: 2.95, R: 0.72, W: 0.48, drive: true, steer: -0.45 }]),
    cab: { x0: -1.38, x1: -0.28, y0: 1.15, y1: 3.05, z0: -6.55, z1: -5.0 },
    hood: { z0: 2.2, z1: 4.3, y0: 1.2, y1: 2.0, w: 2.6 },
    frame: { y0: 0.75, y1: 1.6, w: 2.62, front: -6.6 },
    exhaust: [1.05, 2.4, 3.9],
    impl: { slewZ: 0.75, deckY: 1.62, foot: [2.45, 1.05], base: 10.8, ext: 33, a: [-1 * D, 82 * D], outZ: [-3.55, 3.75], outX: 3.6, jack: 0.36, capMax: 60000, capK: 280000, hookMass: 600 },
    tools: ['hook'], com: [1.45, 0.25],
  },
  {
    id: 'towercrane', kind: 'tower', name: 'Tower crane 8 t / 50 m', klass: 'heavy', model: 'TC50', icon: '🗼', mass: 60, s: 1.2,
    desc: 'Flat-top tower crane with the cab 42 m up. Slew, run the trolley out along the jib and hoist loads around the site.',
    drive: { type: 'none', steer: 'none', vLow: 0, vHigh: 0, rev: 0 },
    wheels: [],
    cab: { x0: -2.15, x1: -0.55, y0: 41.6, y1: 43.85, z0: -1.75, z1: 0.05 },
    hood: null,
    exhaust: null,
    impl: { mast: 42, sec: 2.0, jib: 50, counter: 14, tr: [3.2, 48], capMax: 8000, capR: 18, hookMass: 400 },
    tools: ['hook'], com: [8, 0],
  },
];

export const vehicleById = (id) => VEHICLES.find((v) => v.id === id) || null;

// Menu groups (excavators come first, from specs.js)
export const MACHINE_GROUPS = [
  { name: 'Loaders', ids: ['skidsteer', 'ctl', 'compactloader', 'wheelloader', 'miningloader'] },
  { name: 'Dozers, graders & rollers', ids: ['dozer', 'miningdozer', 'grader', 'roller'] },
  { name: 'Haulers', ids: ['sitedumper', 'adt', 'haultruck'] },
  { name: 'Lifting', ids: ['telehandler', 'forklift', 'mobilecrane', 'towercrane'] },
];

// Attachments that only these machines carry (the excavator ones are in specs.js)
export const VEHICLE_TOOLS = [
  { id: 'lbucket', name: 'Loader bucket', icon: '🪣', desc: 'General purpose bucket with a bolt-on edge: fill, carry and load.', veh: true },
  { id: 'blade', name: 'Blade & ripper', icon: '🚧', desc: 'Push blade with tilt, and a ripper at the back for rock and hardpan.', veh: true },
  { id: 'body', name: 'Dump body', icon: '🛻', desc: 'Tipping body: gets loaded, carries and tips.', veh: true },
  { id: 'hook', name: 'Hook block', icon: '🪝', desc: 'Hook on the hoist rope. A hooks the load nearest the hook, B lets it go.', veh: true },
  { id: 'drum', name: 'Smooth drum', icon: '🛞', desc: 'Vibratory steel drum for compacting soil and gravel.', veh: true },
  { id: 'moldboard', name: 'Moldboard', icon: '📐', desc: 'Long curved blade under the frame, turned and side-shifted to cut and spread.', veh: true },
];
