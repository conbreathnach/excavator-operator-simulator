// Graphics presets. Everything that costs frame time scales with the preset: how many pixels are
// drawn, anti-aliasing, the sun's shadows, how far you can see, how finely the ground is meshed
// and shaded, how much grass, stone and how many trees there are, and how finely every model's
// curves are cut. Low is built to run on a phone or an old laptop; Ultra is for a gaming PC.
export const PRESETS = {
  low: {
    label: 'Low', pr: 0.8, prMax: 1, msaa: false, shadows: 'off', shadowEvery: 2,
    view: 420, fogNear: 60, terrLod: 0.5, terrLQ: true, terrShadow: false, decor: 'low', trees: 0.45,
    detail: 0.55, wetFx: false, glassRain: false, particles: 0.5, buildMs: 2, scenery: 'low',
  },
  medium: {
    label: 'Medium', pr: 1, prMax: 1, msaa: false, shadows: 'low', shadowEvery: 2,
    view: 800, fogNear: 100, terrLod: 0.8, terrLQ: false, terrShadow: false, decor: 'medium', trees: 0.8,
    detail: 0.8, wetFx: true, glassRain: true, particles: 0.8, buildMs: 3, scenery: 'medium',
  },
  high: {
    label: 'High', pr: 1, prMax: 1.5, msaa: true, shadows: 'high', shadowEvery: 1,
    view: 1400, fogNear: 140, terrLod: 1.25, terrLQ: false, terrShadow: true, decor: 'high', trees: 1,
    detail: 1, wetFx: true, glassRain: true, particles: 1, buildMs: 4, scenery: 'high',
  },
  ultra: {
    label: 'Ultra', pr: 1, prMax: 2, msaa: true, shadows: 'ultra', shadowEvery: 1,
    view: 2200, fogNear: 200, terrLod: 1.8, terrLQ: false, terrShadow: true, decor: 'ultra', trees: 1.35,
    detail: 1.5, wetFx: true, glassRain: true, particles: 1.2, buildMs: 5, scenery: 'ultra',
  },
};

export const PRESET_IDS = ['low', 'medium', 'high', 'ultra'];

export function preset(id) { return PRESETS[id] || PRESETS.medium; }
