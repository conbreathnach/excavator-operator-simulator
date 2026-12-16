// Graphics presets. Everything that costs frame time scales with the preset: how many pixels are
// drawn, anti-aliasing, the sun's shadows, how far you can see, how finely the ground is meshed
// and shaded, how much grass, stone and how many trees there are, and how finely every model's
// curves are cut. Low is built to run on an old phone or laptop; Ultra is for a gaming PC. Phones and
// tablets draw more pixels per CSS pixel (prTouch): their screens are dense and small text and thin
// steel turn to mush at one pixel per point; the automatic resolution backs off if the frame rate drops.
export const PRESETS = {
  low: {
    label: 'Low', pr: 0.8, prMax: 1, prTouch: 1.35, msaa: false, shadows: 'off', shadowEvery: 2,
    view: 420, fogNear: 60, terrLod: 0.5, terrLQ: true, terrShadow: false, decor: 'low', trees: 0.45,
    detail: 0.55, wetFx: false, glassRain: false, particles: 0.5, buildMs: 2, scenery: 'low',
  },
  medium: {
    label: 'Medium', pr: 1, prMax: 1, prTouch: 1.75, msaa: false, shadows: 'low', shadowEvery: 2,
    view: 800, fogNear: 100, terrLod: 0.8, terrLQ: false, terrShadow: false, decor: 'medium', trees: 0.8,
    detail: 0.8, wetFx: true, glassRain: true, particles: 0.8, buildMs: 3, scenery: 'medium',
  },
  high: {
    label: 'High', pr: 1, prMax: 1.5, prTouch: 2.1, msaa: true, shadows: 'high', shadowEvery: 1,
    view: 1400, fogNear: 140, terrLod: 1.25, terrLQ: false, terrShadow: true, decor: 'high', trees: 1,
    detail: 1, wetFx: true, glassRain: true, particles: 1, buildMs: 4, scenery: 'high',
  },
  ultra: {
    label: 'Ultra', pr: 1, prMax: 2, prTouch: 2.6, msaa: true, shadows: 'ultra', shadowEvery: 1,
    view: 2200, fogNear: 200, terrLod: 1.8, terrLQ: false, terrShadow: true, decor: 'ultra', trees: 1.35,
    detail: 1.5, wetFx: true, glassRain: true, particles: 1.2, buildMs: 5, scenery: 'ultra',
  },
};

export const PRESET_IDS = ['low', 'medium', 'high', 'ultra'];

// Physics quality, apart from the graphics: how many soil grains can be in the air or rolling at
// once (every spill, lump and clod is one), how many grains a spill breaks into, and how much of the
// slumping of spoil heaps is worked through each frame. Each player finds where their machine tops out.
export const PHYS = {
  low: { label: 'Low', grains: 300, grainMul: 0.6, relax: 6 },
  medium: { label: 'Medium', grains: 800, grainMul: 1, relax: 10 },
  high: { label: 'High', grains: 1600, grainMul: 1.6, relax: 16 },
  ultra: { label: 'Ultra', grains: 3000, grainMul: 2.5, relax: 24 },
  extreme: { label: 'Extreme', grains: 6000, grainMul: 4, relax: 36 },
};
export const PHYS_IDS = ['low', 'medium', 'high', 'ultra', 'extreme'];
export function physPreset(id) { return PHYS[id] || PHYS.medium; }

export function preset(id) { return PRESETS[id] || PRESETS.medium; }
