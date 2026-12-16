// Player settings, persisted in localStorage (falls back to defaults when storage is blocked).
const KEY = 'groundwork.settings.v1';

export const DEFAULTS = {
  controls: {
    pattern: 'ISO', // ISO: left = stick/swing, right = boom/bucket · SAE: left = boom/swing, right = stick/bucket
    deadzone: 0.12,
    expo: 0.35,
    sensitivity: 1.0,
    keyRamp: 3.2,
    invertLook: false,
    rumble: true,
    swapPedals: false,
  },
  touch: { mode: 'auto', size: 1.0, opacity: 0.85 },
  // v: settings from before the graphics presets are moved onto them once
  graphics: { quality: 'medium', physics: 'medium', shadows: 'low', fov: 70, renderScale: 1.0, autoLook: true, dynRes: true, sway: 1.0, v: 0 },
  audio: { master: 0.8, engine: 0.8, effects: 0.9, alarms: 0.6, muted: false },
  hud: { levers: true, help: true, guidance: false, guideScreen: true },
  // fuel: off | normal (a tank lasts an hour or two of play) | real (real diesel use, a tank lasts a working day)
  // lorries: auto (the next tipper turns up on its own) | call (only when you sound the horn twice) | off
  game: { fuel: 'normal', lorries: 'auto', jobs: true },
};

function merge(base, over) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  if (!over || typeof over !== 'object') return out;
  for (const k of Object.keys(base)) {
    const b = base[k], o = over[k];
    if (o === undefined) continue;
    if (b && typeof b === 'object' && !Array.isArray(b)) out[k] = merge(b, o);
    else if (typeof o === typeof b) out[k] = o;
  }
  return out;
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return merge(DEFAULTS, JSON.parse(raw));
  } catch (e) { /* storage blocked or corrupt */ }
  return merge(DEFAULTS, null);
}

export function saveSettings(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* ignore */ }
}

// Small per-viewer conveniences (last site setup etc.)
export function loadPref(name, fallback) {
  try {
    const raw = localStorage.getItem('groundwork.' + name);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) { return fallback; }
}

export function savePref(name, value) {
  try { localStorage.setItem('groundwork.' + name, JSON.stringify(value)); } catch (e) { /* ignore */ }
}
