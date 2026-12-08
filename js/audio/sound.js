// Procedural sound. Nothing is loaded from files: the diesel is a looping buffer of firing pulses
// whose playback rate follows the rpm, the hydraulics are oscillators and filtered noise steered by
// pump flow and pressure, the tracks trigger synthesized link clanks by distance travelled, and
// impacts, the breaker, alarms, the horn and the site ambience are generated on the fly.
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}

function noiseBuffer(ctx, sec = 2.5) {
  const n = Math.floor(ctx.sampleRate * sec);
  const b = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = b.getChannelData(0);
  const r = rng(77);
  for (let i = 0; i < n; i++) d[i] = r() * 2 - 1;
  return b;
}

// one seamless loop of a diesel at a nominal 1000 rpm: every cylinder fires once per two revs,
// each with its own strength (the uneven "lope"), with a sharp combustion knock, the block's ring
// and the exhaust's thump
function engineBuffer(ctx, cyl, size, seed) {
  const sr = ctx.sampleRate, cycles = 8, cycleT = 0.12;
  const len = Math.floor(cycleT * cycles * sr);
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const r = rng(seed);
  const amp = [];
  for (let c = 0; c < cyl; c++) amp.push(0.78 + r() * 0.44);
  const fBody = (150 + r() * 30) / Math.sqrt(size), fRing = (430 + r() * 90) / Math.sqrt(size), fEx = 70 / Math.sqrt(size);
  const n = cycles * cyl, span = Math.floor(0.05 * sr);
  for (let k = 0; k < n; k++) {
    const a = amp[k % cyl] * (0.92 + r() * 0.16);
    const i0 = Math.floor(((k / n) * cycleT * cycles + (r() - 0.5) * 0.0005) * sr);
    for (let j = 0; j < span; j++) {
      const t = j / sr;
      const knock = Math.exp(-t / 0.0006) * (r() * 2 - 1) * 0.55;
      const body = Math.exp(-t / 0.0065) * Math.sin(6.2832 * fBody * t);
      const ring = Math.exp(-t / 0.0028) * Math.sin(6.2832 * fRing * t) * 0.32;
      const ex = Math.exp(-t / 0.014) * Math.sin(6.2832 * fEx * t) * 0.7;
      d[(i0 + j) % len] += a * (knock + body + ring + ex);
    }
  }
  for (let i = 0; i < len; i++) d[i] += (r() * 2 - 1) * 0.025;
  let m = 0;
  for (let i = 0; i < len; i++) m = Math.max(m, Math.abs(d[i]));
  for (let i = 0; i < len; i++) d[i] /= m;
  return buf;
}

// short struck-metal sound: inharmonic partials with fast decay and a click
function metalBuffer(ctx, base, dur, seed, bright = 1) {
  const sr = ctx.sampleRate, len = Math.floor(dur * sr);
  const b = ctx.createBuffer(1, len, sr);
  const d = b.getChannelData(0);
  const r = rng(seed);
  const parts = [1, 2.31, 3.17, 4.52, 5.93, 7.4].map((m, i) => ({ f: base * m * (0.97 + r() * 0.06), a: 1 / (1 + i * (1.2 / bright)), tau: dur * (0.35 / (1 + i * 0.6)) }));
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let v = Math.exp(-t / 0.0012) * (r() * 2 - 1) * 0.8;
    for (const p of parts) v += p.a * Math.exp(-t / p.tau) * Math.sin(6.2832 * p.f * t);
    d[i] = v;
  }
  let m = 0;
  for (let i = 0; i < len; i++) m = Math.max(m, Math.abs(d[i]));
  for (let i = 0; i < len; i++) d[i] /= m;
  return b;
}

// dull impact (soil, wood, concrete): low thump plus a filtered noise burst
function thudBuffer(ctx, f, dur, seed, grit = 0.5) {
  const sr = ctx.sampleRate, len = Math.floor(dur * sr);
  const b = ctx.createBuffer(1, len, sr);
  const d = b.getChannelData(0);
  const r = rng(seed);
  let lp = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    lp += ((r() * 2 - 1) - lp) * 0.25;
    d[i] = Math.exp(-t / (dur * 0.25)) * Math.sin(6.2832 * f * t * (1 - t * 0.8)) + Math.exp(-t / (dur * 0.12)) * lp * grit * 2;
  }
  let m = 0;
  for (let i = 0; i < len; i++) m = Math.max(m, Math.abs(d[i]));
  for (let i = 0; i < len; i++) d[i] /= m;
  return b;
}

// wood under strain: a stick-slip train of small resonant clicks that speeds up and slows down
function creakBuffer(ctx, seed) {
  const sr = ctx.sampleRate, T = 0.8, len = Math.floor(T * sr);
  const b = ctx.createBuffer(1, len, sr);
  const d = b.getChannelData(0);
  const r = rng(seed);
  const f1 = 240 + r() * 140, f2 = f1 * (2.5 + r() * 0.6);
  let t = 0.02;
  while (t < T - 0.03) {
    const env = Math.sin((Math.PI * t) / T);
    const i0 = Math.floor(t * sr), a = (0.5 + r() * 0.5) * env;
    for (let j = 0; j < 0.014 * sr && i0 + j < len; j++) {
      const tt = j / sr;
      d[i0 + j] += a * (Math.sin(6.2832 * f1 * tt) * Math.exp(-tt / 0.0045) + 0.45 * Math.sin(6.2832 * f2 * tt) * Math.exp(-tt / 0.0016));
    }
    t += 1 / (18 + 75 * env + r() * 14);
  }
  return normalized(d, b);
}

// roots and fibres tearing: crackles that come thick and then die away, over a low rumble of soil
function rootsBuffer(ctx, seed) {
  const sr = ctx.sampleRate, T = 1.6, len = Math.floor(T * sr);
  const b = ctx.createBuffer(1, len, sr);
  const d = b.getChannelData(0);
  const r = rng(seed);
  let lp = 0, lp2 = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    lp += ((r() * 2 - 1) - lp) * 0.02;
    lp2 += (lp - lp2) * 0.05;
    d[i] = lp2 * 9 * Math.min(1, t / 0.06) * Math.exp(-t / 0.55);
  }
  for (let k = 0; k < 80; k++) {
    const t = Math.pow(r(), 1.7) * T * 0.92;
    const i0 = Math.floor(t * sr), a = (0.3 + r() * 0.7) * Math.exp(-t / 0.65), dur = 0.0015 + r() * 0.009, f = 500 + r() * 2400;
    let prev = 0;
    for (let j = 0; j < dur * sr * 3 && i0 + j < len; j++) {
      const tt = j / sr, n = r() * 2 - 1;
      d[i0 + j] += a * ((n - prev) * 0.6 + Math.sin(6.2832 * f * tt) * 0.5) * Math.exp(-tt / dur);
      prev = n;
    }
  }
  return normalized(d, b);
}

// a crown hitting the ground: a burst of rustling with twigs snapping in it
function rustleBuffer(ctx, seed) {
  const sr = ctx.sampleRate, T = 1.7, len = Math.floor(T * sr);
  const b = ctx.createBuffer(1, len, sr);
  const d = b.getChannelData(0);
  const r = rng(seed);
  let a1 = 0, a2 = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr, n = r() * 2 - 1;
    a1 += (n - a1) * 0.45;
    a2 += (n - a2) * 0.06;
    d[i] = (a1 - a2) * Math.min(1, t / 0.012) * Math.exp(-t / 0.38) * (0.75 + 0.25 * Math.sin(t * 37 + Math.sin(t * 11) * 3));
  }
  for (let k = 0; k < 40; k++) {
    const t = Math.pow(r(), 1.4) * T * 0.8, i0 = Math.floor(t * sr), a = (0.2 + r() * 0.6) * Math.exp(-t / 0.5), dur = 0.001 + r() * 0.004;
    for (let j = 0; j < dur * sr * 3 && i0 + j < len; j++) d[i0 + j] += a * (r() * 2 - 1) * Math.exp(-j / sr / dur);
  }
  return normalized(d, b);
}

// something going into water: a slap, a rush of spray, a bubble's note and droplets pattering back
function splashBuffer(ctx, seed) {
  const sr = ctx.sampleRate, T = 0.9, len = Math.floor(T * sr);
  const b = ctx.createBuffer(1, len, sr);
  const d = b.getChannelData(0);
  const r = rng(seed);
  let lp = 0, lp2 = 0;
  const f0 = 260 + r() * 240;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    lp += ((r() * 2 - 1) - lp) * 0.5;
    lp2 += (lp - lp2) * 0.08;
    d[i] = (lp - lp2) * Math.min(1, t / 0.006) * Math.exp(-t / 0.16) * 1.2
      + lp2 * 3 * Math.exp(-t / 0.035)
      + Math.sin(6.2832 * f0 * t * (1 + t * 3)) * Math.exp(-t / 0.045) * 0.35 * Math.min(1, t / 0.01);
  }
  for (let k = 0; k < 40; k++) {
    const t0 = 0.08 + Math.pow(r(), 0.8) * (T - 0.15);
    const i0 = Math.floor(t0 * sr), f = 900 + r() * 2600, a = (0.15 + r() * 0.35) * Math.exp(-(t0 - 0.08) / 0.35);
    for (let j = 0; j < 0.012 * sr && i0 + j < len; j++) {
      const tt = j / sr;
      d[i0 + j] += a * Math.sin(6.2832 * f * tt * (1 + tt * 40)) * Math.exp(-tt / 0.003);
    }
  }
  return normalized(d, b);
}

// ice giving way: sharp cracks, each followed by the falling twang that runs through a sheet of
// ice, over a slushy splash
function iceBuffer(ctx, seed) {
  const sr = ctx.sampleRate, T = 1.0, len = Math.floor(T * sr);
  const b = ctx.createBuffer(1, len, sr);
  const d = b.getChannelData(0);
  const r = rng(seed);
  for (let k = 0; k < 6; k++) {
    const t0 = k === 0 ? 0.002 : Math.pow(r(), 1.5) * 0.6;
    const i0 = Math.floor(t0 * sr), a = k === 0 ? 1 : 0.3 + r() * 0.5;
    const f0 = 2500 + r() * 2500, f1 = 250 + r() * 300, dur = 0.06 + r() * 0.08;
    let ph = 0;
    for (let j = 0; j < dur * 3 * sr && i0 + j < len; j++) {
      const tt = j / sr;
      const f = f1 + (f0 - f1) * Math.exp(-tt / (dur * 0.35));
      ph += (6.2832 * f) / sr;
      d[i0 + j] += a * Math.sin(ph) * Math.exp(-tt / dur) * 0.6 + (j < 0.002 * sr ? a * (r() * 2 - 1) : 0);
    }
  }
  let lp = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    lp += ((r() * 2 - 1) - lp) * 0.3;
    d[i] += lp * 0.5 * Math.min(1, t / 0.03) * Math.exp(-t / 0.25);
  }
  return normalized(d, b);
}

function normalized(d, b) {
  let m = 0;
  for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i]));
  if (m > 0) for (let i = 0; i < d.length; i++) d[i] /= m;
  return b;
}

export class Sound {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.vol = { master: 0.8, engine: 0.8, effects: 0.9, alarms: 0.6, muted: false };
    this.machineKey = '';
    this._clankAcc = [0, 0];
    this._alarmT = 0;
    this._lastBlows = 0;
    this._hitLatch = 0;
    this._thudLatch = 0;
    this._birdT = 3;
    this._ambient = null;
    this.inCab = true;
    const unlock = () => this.unlock();
    addEventListener('pointerdown', unlock, true);
    addEventListener('keydown', unlock, true);
    this._unlock = unlock;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { this.ctx = new AC({ latencyHint: 'interactive' }); } catch (e) { return; }
      this._build();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  _build() {
    const c = this.ctx;
    this.master = c.createGain();
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
    this.master.connect(comp).connect(c.destination);
    // exterior sounds go through the cab filter (closed cab: muffled)
    this.cabLP = c.createBiquadFilter();
    this.cabLP.type = 'lowpass'; this.cabLP.frequency.value = 2400; this.cabLP.Q.value = 0.5;
    this.cabLP.connect(this.master);
    this.distG = c.createGain();
    this.distG.connect(this.cabLP);
    const bus = (dest) => { const g = c.createGain(); g.connect(dest); return g; };
    this.engineBus = bus(this.distG);
    this.fxBus = bus(this.distG);
    this.alarmBus = bus(this.distG);
    this.cabBus = bus(this.master); // hydraulic whine and cab rattles: heard in the cab
    this.ambBus = bus(this.master);
    this.uiBus = bus(this.master);
    this.noise = noiseBuffer(c);
    this.bufs = {
      clank: [0, 1, 2, 3].map((i) => metalBuffer(c, 520 + i * 70, 0.16, 11 + i, 1.4)),
      clankLow: [0, 1, 2].map((i) => metalBuffer(c, 230 + i * 40, 0.22, 21 + i, 1)),
      blow: metalBuffer(c, 150, 0.45, 5, 0.8),
      clang: [0, 1, 2].map((i) => metalBuffer(c, 340 + i * 110, 0.6, 31 + i, 1)),
      thud: [0, 1, 2].map((i) => thudBuffer(c, 70 + i * 25, 0.3, 41 + i, 0.6)),
      knock: [0, 1].map((i) => thudBuffer(c, 180 + i * 60, 0.14, 51 + i, 0.3)),
      crack: thudBuffer(c, 900, 0.08, 61, 1.5),
      creak: [0, 1].map((i) => creakBuffer(c, 71 + i)),
      roots: rootsBuffer(c, 81),
      rustle: rustleBuffer(c, 91),
      boom: thudBuffer(c, 42, 0.9, 101, 0.8),
      splash: [0, 1, 2].map((i) => splashBuffer(c, 111 + i)),
      ice: [0, 1].map((i) => iceBuffer(c, 121 + i)),
    };
    // continuous noise voices: shared buffer, own start offset, own filter and gain
    this.n = {};
    const nv = (name, type, f, q, dest) => {
      const src = c.createBufferSource();
      src.buffer = this.noise; src.loop = true;
      const fl = c.createBiquadFilter();
      fl.type = type; fl.frequency.value = f; fl.Q.value = q;
      const g = c.createGain(); g.gain.value = 0;
      src.connect(fl).connect(g).connect(dest);
      src.start(0, Math.random() * 2);
      this.n[name] = { src, fl, g };
    };
    nv('fan', 'bandpass', 380, 0.6, this.engineBus);
    nv('hiss', 'bandpass', 1300, 0.9, this.cabBus);
    nv('relief', 'bandpass', 2900, 6, this.cabBus);
    nv('cut', 'bandpass', 520, 0.8, this.fxBus);
    nv('scrape', 'bandpass', 1700, 1.4, this.fxBus);
    nv('rock', 'bandpass', 2600, 2.2, this.fxBus);
    nv('spill', 'lowpass', 520, 0.7, this.fxBus);
    nv('rumble', 'lowpass', 140, 0.7, this.fxBus);
    nv('wind', 'lowpass', 420, 0.4, this.ambBus);
    nv('amb2', 'lowpass', 220, 0.5, this.ambBus);
    nv('rain', 'highpass', 2200, 0.3, this.ambBus);
    nv('chain', 'bandpass', 3400, 1.3, this.fxBus);
    nv('fuel', 'bandpass', 520, 2.2, this.fxBus);
    nv('wash', 'lowpass', 600, 0.6, this.fxBus);
    nv('splash', 'bandpass', 1300, 0.7, this.fxBus);
    // tonal voices
    const osc = (type, f, dest, g0 = 0) => {
      const o = c.createOscillator(); o.type = type; o.frequency.value = f;
      const g = c.createGain(); g.gain.value = g0;
      o.connect(g).connect(dest);
      o.start();
      return { o, g };
    };
    this.pump = osc('sawtooth', 300, this.cabBus);
    this.pumpBP = c.createBiquadFilter(); this.pumpBP.type = 'bandpass'; this.pumpBP.Q.value = 3;
    this.pump.o.disconnect(); this.pump.o.connect(this.pumpBP).connect(this.pump.g);
    this.whine = osc('sine', 1200, this.cabBus);
    this.turbo = osc('sine', 2200, this.engineBus);
    this.swingM = osc('triangle', 90, this.cabBus);
    this.auger = osc('sawtooth', 50, this.fxBus);
    this.vibe = osc('square', 62, this.fxBus);
    this.vibeLP = c.createBiquadFilter(); this.vibeLP.type = 'lowpass'; this.vibeLP.frequency.value = 220;
    this.vibe.o.disconnect(); this.vibe.o.connect(this.vibeLP).connect(this.vibe.g);
    // the grapple saw's hydraulic motor
    this.sawM = osc('sawtooth', 300, this.fxBus);
    this.sawBP = c.createBiquadFilter(); this.sawBP.type = 'bandpass'; this.sawBP.frequency.value = 950; this.sawBP.Q.value = 1.6;
    this.sawM.o.disconnect(); this.sawM.o.connect(this.sawBP).connect(this.sawM.g);
    this.hum = osc('sine', 100, this.fxBus);
    this.hum2 = osc('sine', 200, this.hum.g);
    this.hum2.g.gain.value = 0.4;
    this.beep = osc('square', 1080, this.alarmBus);
    this.beepBP = c.createBiquadFilter(); this.beepBP.type = 'bandpass'; this.beepBP.frequency.value = 1080; this.beepBP.Q.value = 4;
    this.beep.o.disconnect(); this.beep.o.connect(this.beepBP).connect(this.beep.g);
    // the cab monitor's overload buzzer (a piezo: thin and insistent)
    this.buzz = osc('square', 2350, this.cabBus);
    this.buzzBP = c.createBiquadFilter(); this.buzzBP.type = 'bandpass'; this.buzzBP.frequency.value = 2350; this.buzzBP.Q.value = 6;
    this.buzz.o.disconnect(); this.buzz.o.connect(this.buzzBP).connect(this.buzz.g);
    this._buzzT = 0;
    this.horn = [osc('sawtooth', 311, this.alarmBus), osc('sawtooth', 392, this.alarmBus)];
    this.hornLP = c.createBiquadFilter(); this.hornLP.type = 'lowpass'; this.hornLP.frequency.value = 1500;
    for (const v of this.horn) { v.o.disconnect(); v.o.connect(this.hornLP); }
    this.hornG = c.createGain(); this.hornG.gain.value = 0;
    this.hornLP.connect(this.hornG).connect(this.alarmBus);
    this.ready = true;
    this.applyVolumes();
    if (this._pendingMachine) this.setMachine(this._pendingMachine);
    if (this._ambient) this.setAmbient(this._ambient.map, this._ambient.rain);
  }

  setVolumes(v) {
    Object.assign(this.vol, v);
    this.applyVolumes();
  }

  applyVolumes() {
    if (!this.ready) return;
    const v = this.vol, t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(v.muted ? 0 : v.master, t, 0.05);
    this.engineBus.gain.setTargetAtTime(v.engine, t, 0.05);
    this.cabBus.gain.setTargetAtTime(v.engine * 0.8, t, 0.05);
    this.fxBus.gain.setTargetAtTime(v.effects, t, 0.05);
    this.alarmBus.gain.setTargetAtTime(v.alarms, t, 0.05);
    this.ambBus.gain.setTargetAtTime(v.effects * 0.7, t, 0.05);
    this.uiBus.gain.setTargetAtTime(v.effects * 0.6, t, 0.05);
  }

  // back to the menu: let go of the old site's machine (and with it the whole old site), the next
  // site sets its own
  release() { this.ex = null; this._pendingMachine = null; }

  // engine voice for this machine: cylinder count and resonances by size
  setMachine(ex) {
    if (!this.ready) { this._pendingMachine = ex; return; }
    const key = ex.spec.id;
    this.ex = ex;
    if (key === this.machineKey) return;
    this.machineKey = key;
    const c = this.ctx;
    if (this.eng) { this.eng.src.stop(); this.eng.src.disconnect(); }
    const cyl = { mini: 3, compact: 4, midi: 4, standard: 6, heavy: 6, mass: 6 }[ex.spec.klass] || 6;
    const src = c.createBufferSource();
    src.buffer = engineBuffer(c, cyl, ex.spec.s, 1234 + cyl);
    src.loop = true;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.8;
    const g = c.createGain(); g.gain.value = 0;
    src.connect(lp).connect(g).connect(this.engineBus);
    src.start();
    this.eng = { src, lp, g, cyl };
    this.sizeGain = clamp(0.75 + ex.spec.s * 0.3, 0.8, 1.25);
  }

  setAmbient(mapId, rain = 0) {
    this._ambient = { map: mapId, rain };
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const A = {
      countryside: { wind: 0.05, amb2: 0.0, birds: 1 }, demolition: { wind: 0.05, amb2: 0.12, birds: 0.5, traffic: true }, forest: { wind: 0.07, amb2: 0.0, birds: 1.4 }, city: { wind: 0.03, amb2: 0.22, birds: 0.2, traffic: true },
      quarry: { wind: 0.09, amb2: 0.04, birds: 0.2 }, desert: { wind: 0.14, amb2: 0.0, birds: 0 }, winter: { wind: 0.12, amb2: 0.0, birds: 0.15 },
      coast: { wind: 0.1, amb2: 0.0, birds: 0.6, waves: true },
      ireland: { wind: 0.09, amb2: 0.0, birds: 1.2 }, sweden: { wind: 0.05, amb2: 0.05, birds: 1.1 }, mine: { wind: 0.13, amb2: 0.09, birds: 0.1 },
    }[mapId] || { wind: 0.06, amb2: 0, birds: 0.5 };
    this.amb = A;
    this.n.wind.g.gain.setTargetAtTime(A.wind, t, 0.5);
    this.n.amb2.g.gain.setTargetAtTime(A.amb2, t, 0.5);
    this.n.rain.g.gain.setTargetAtTime(rain * 0.12, t, 0.5);
  }

  silence() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    if (this.eng) this.eng.g.gain.setTargetAtTime(0, t, 0.1);
    for (const k in this.n) this.n[k].g.gain.setTargetAtTime(0, t, 0.1);
    for (const v of [this.pump, this.whine, this.turbo, this.swingM, this.auger, this.vibe, this.hum, this.beep, this.sawM, this.buzz]) v.g.gain.setTargetAtTime(0, t, 0.05);
    this.hornG.gain.setTargetAtTime(0, t, 0.05);
    if (this.tk) { this.tk.g.gain.setTargetAtTime(0, t, 0.1); this.tk.beepG.gain.setTargetAtTime(0, t, 0.02); }
    if (this.cq) this.cq.g.gain.setTargetAtTime(0, t, 0.02);
  }

  _play(buf, gain, rate = 1, dest = this.fxBus, when = 0) {
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = buf;
    s.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.value = gain;
    s.connect(g).connect(dest);
    s.start(c.currentTime + when);
    s.onended = () => { s.disconnect(); g.disconnect(); };
  }

  // a prop or the machine hit something: material = steel | wood | concrete | rock | soil
  impact(material, strength, dist = 0) {
    if (!this.ready || this.ctx.state !== 'running') return;
    const g = clamp(strength, 0, 1) / (1 + dist / 12);
    if (g < 0.02) return;
    const B = this.bufs, pick = (a) => a[Math.floor(Math.random() * a.length)];
    if (material === 'steel') this._play(pick(B.clang), g * 0.7, 0.8 + Math.random() * 0.4);
    else if (material === 'wood') this._play(pick(B.knock), g * 0.8, 0.9 + Math.random() * 0.3);
    else if (material === 'rock' || material === 'concrete') { this._play(pick(B.thud), g * 0.8, 1.3 + Math.random() * 0.3); this._play(B.crack, g * 0.25, 0.7 + Math.random() * 0.5); }
    else this._play(pick(B.thud), g * 0.7, 0.8 + Math.random() * 0.4);
  }

  // the starter motor turning the engine over: a geared whine chopped by the compression strokes
  crank(dur = 0.9) {
    if (!this.ready || this.ctx.state !== 'running') return;
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(), lp = c.createBiquadFilter(), g = c.createGain(), lfo = c.createOscillator(), lg = c.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(120, t);
    o.frequency.linearRampToValueAtTime(175, t + dur);
    lp.type = 'lowpass'; lp.frequency.value = 1100; lp.Q.value = 2;
    lfo.type = 'square'; lfo.frequency.setValueAtTime(5.5, t); lfo.frequency.linearRampToValueAtTime(8, t + dur);
    lg.gain.setValueAtTime(0.045, t);
    lg.gain.linearRampToValueAtTime(0, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.07, t + 0.06);
    g.gain.setValueAtTime(0.07, t + dur - 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    lfo.connect(lg).connect(g.gain);
    o.connect(lp).connect(g).connect(this.cabBus || this.fxBus);
    o.start(t); lfo.start(t);
    o.stop(t + dur + 0.05); lfo.stop(t + dur + 0.05);
    o.onended = () => { o.disconnect(); lfo.disconnect(); lg.disconnect(); g.disconnect(); lp.disconnect(); };
  }

  ui(kind = 'move') {
    if (!this.ready || this.ctx.state !== 'running') return;
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(kind === 'ok' ? 660 : kind === 'back' ? 330 : 520, t);
    if (kind === 'ok') o.frequency.exponentialRampToValueAtTime(990, t + 0.06);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    o.connect(g).connect(this.uiBus);
    o.start(t); o.stop(t + 0.1);
  }

  _bird(t) {
    const c = this.ctx;
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'sine';
    const f0 = 2600 + Math.random() * 2200;
    const notes = 2 + Math.floor(Math.random() * 5);
    g.gain.setValueAtTime(0.0001, t);
    for (let i = 0; i < notes; i++) {
      const tt = t + i * (0.09 + Math.random() * 0.06);
      o.frequency.setValueAtTime(f0 * (0.85 + Math.random() * 0.3), tt);
      o.frequency.exponentialRampToValueAtTime(f0 * (1.1 + Math.random() * 0.5), tt + 0.05);
      g.gain.setValueAtTime(0.0001, tt);
      g.gain.exponentialRampToValueAtTime(0.02 + Math.random() * 0.02, tt + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, tt + 0.07);
    }
    const pan = c.createStereoPanner ? c.createStereoPanner() : null;
    if (pan) { pan.pan.value = Math.random() * 1.6 - 0.8; o.connect(g).connect(pan).connect(this.ambBus); } else o.connect(g).connect(this.ambBus);
    o.start(t); o.stop(t + notes * 0.16 + 0.1);
  }

  update(dt, game) {
    if (!this.ready || this.ctx.state !== 'running' || !game || !game.ex) return;
    const ex = game.ex, c = this.ctx, t = c.currentTime, w = ex.work, fx = w.fx;
    if (ex !== this.ex) this.setMachine(ex);
    const S = (p, v, k = 0.06) => p.setTargetAtTime(v, t, k);
    const eng = ex.engine, rpm = eng.rpm, load = clamp(eng.load, 0, 1.2);
    const rpmN = clamp(rpm / ex.rpmWork, 0, 1.1);
    // listener: in the cab the exterior is muffled; outside, distance attenuates
    const mode = game.camRig.mode;
    this.inCab = mode === 'cab';
    const dist = this.inCab ? 0 : game.camera.position.distanceTo(ex.root.position);
    S(this.cabLP.frequency, this.inCab ? 2300 : 14000, 0.15);
    S(this.distG.gain, this.inCab ? 1 : clamp(10 / Math.max(10, dist), 0.05, 1) * 1.15, 0.15);
    S(this.cabBus.gain, (this.inCab ? 1 : clamp(6 / Math.max(6, dist), 0.03, 1) * 0.6) * this.vol.engine * 0.8, 0.15);
    // wiper strokes
    const cr = ex.cabRain;
    if (cr && cr.strokes !== this._wipes) {
      if (this._wipes !== undefined && this.inCab) this._wipe(cr.T1);
      this._wipes = cr.strokes;
    }
    // diesel
    if (this.eng) {
      const idleRate = ex.spec.klass === 'mini' ? 1.15 : 1;
      S(this.eng.src.playbackRate, Math.max(0.05, (rpm / 1000) * idleRate), 0.05);
      S(this.eng.lp.frequency, 380 + rpm * 0.45 + load * 2400, 0.08);
      S(this.eng.g.gain, (rpm > 50 ? 0.32 + load * 0.5 : 0) * this.sizeGain, 0.08);
    }
    S(this.n.fan.g.gain, rpmN * 0.05, 0.2);
    S(this.n.fan.fl.frequency, 220 + rpmN * 260, 0.2);
    const boost = clamp(load * rpmN, 0, 1);
    S(this.turbo.o.frequency, 1500 + boost * 3200 + rpmN * 600, 0.3);
    S(this.turbo.g.gain, 0.004 + boost * 0.018, 0.3);
    // hydraulics: pump ripple follows engine speed, whine and hiss follow pressure and flow
    const press = Math.max(ex.press.boom, ex.press.stick, ex.press.bucket, ex.press.swing);
    const flow = clamp(ex.flow || 0, 0, 1);
    const fp = (rpm / 60) * 9;
    S(this.pump.o.frequency, Math.max(20, fp), 0.05);
    S(this.pumpBP.frequency, Math.max(40, fp * 2), 0.05);
    S(this.pump.g.gain, rpm > 50 ? (0.012 + flow * 0.03 + press * 0.05) : 0, 0.06);
    S(this.whine.o.frequency, Math.max(40, fp * 4.02), 0.05);
    S(this.whine.g.gain, rpm > 50 ? clamp(press * press * 0.02 + flow * 0.004, 0, 0.03) : 0, 0.08);
    const qd = ex.qd;
    const mv = Math.abs(qd.boom) + Math.abs(qd.stick) + Math.abs(qd.bucket) * 0.7 + Math.abs(qd.blade || 0) + Math.abs(qd.tilt || 0) * 0.5;
    S(this.n.hiss.g.gain, clamp(mv * 0.035, 0, 0.06), 0.06);
    S(this.n.relief.g.gain, clamp((press - 0.92) * 0.5, 0, 0.09), 0.04);
    // swing motor
    const sw = Math.abs(qd.swing);
    S(this.swingM.o.frequency, 70 + sw * 260, 0.08);
    S(this.swingM.g.gain, clamp(sw * 0.05, 0, 0.05), 0.08);
    // tracks: clank per link by distance, rumble by speed
    const pitch = 0.19 * ex.spec.s + 0.03;
    const rubber = !!ex.spec.track.rubber;
    let trackSp = 0;
    const links = !ex.isVehicle || !!ex.spec.trk; // tyres roll quietly: no link clank
    for (let i = 0; i < 2; i++) {
      const v = Math.abs(ex.belt[i]);
      trackSp += links ? v : v * 0.35;
      this._clankAcc[i] += v * dt;
      if (this._clankAcc[i] > pitch && !links) this._clankAcc[i] = 0;
      else if (this._clankAcc[i] > pitch) {
        this._clankAcc[i] -= pitch;
        if (this._clankAcc[i] > pitch) this._clankAcc[i] = 0;
        const B = rubber ? this.bufs.thud : (Math.random() < 0.7 ? this.bufs.clank : this.bufs.clankLow);
        this._play(B[Math.floor(Math.random() * B.length)], (rubber ? 0.05 : 0.09) * (0.6 + Math.random() * 0.5) * this.sizeGain, (rubber ? 1.6 : 0.85) + Math.random() * 0.3 - ex.spec.s * 0.12);
      }
    }
    S(this.n.rumble.g.gain, clamp(trackSp * 0.06 + Math.abs(ex.speed) * 0.05, 0, 0.12), 0.1);
    // wading: water washing round the tracks and slapping the house as it swings
    const wd = clamp((game.wadeDepth || 0) / ex.spec.track.height, 0, 1.5);
    const churn = trackSp * 0.5 + Math.abs(ex.speed) * 0.4 + Math.abs(qd.swing) * 0.3;
    S(this.n.wash.g.gain, wd > 0.02 ? clamp(wd * (0.012 + churn * 0.11) * (0.75 + 0.25 * Math.sin(t * 2.3) * Math.sin(t * 0.9)), 0, 0.2) : 0, 0.15);
    S(this.n.wash.fl.frequency, 380 + churn * 420, 0.2);
    // soil pouring into water: a churning rush; a bucket streaming water: a light patter
    const wf = game.waterFx;
    if (wf) {
      const sp = clamp(wf.flow * 1.8, 0, 1.2), dr = clamp(wf.drip, 0, 1);
      const wfd = this.inCab ? 1 : 1 / (1 + dist / 14);
      S(this.n.splash.g.gain, (sp * 0.14 + dr * 0.03) * wfd * (0.85 + 0.15 * Math.sin(t * 7.1) * Math.sin(t * 3.3)), 0.08);
      S(this.n.splash.fl.frequency, 700 + sp * 500 + dr * 1400 + Math.random() * 120, 0.05);
      if (wf.events.length) {
        const cam = game.camera.position;
        for (const e of wf.events) {
          const d = Math.hypot(e.x - cam.x, e.y - cam.y, e.z - cam.z);
          const g = clamp(e.s, 0, 1.2) / (1 + d / 18);
          if (g <= 0.02) continue;
          if (e.type === 'ice') this._play(this.bufs.ice[Math.floor(Math.random() * 2)], g * 0.9, 0.85 + Math.random() * 0.3);
          else this._play(this.bufs.splash[Math.floor(Math.random() * 3)], g * 0.8, 0.75 + Math.random() * 0.35);
        }
        wf.events.length = 0;
      }
    }
    // digging
    S(this.n.cut.g.gain, clamp(fx.cut * 0.22 + (fx.dozer || 0) * 0.15, 0, 0.3), 0.05);
    S(this.n.scrape.g.gain, clamp(fx.scrape * 0.14, 0, 0.16), 0.04);
    S(this.n.scrape.fl.frequency, 1300 + fx.scrape * 900 + Math.random() * 200, 0.03);
    S(this.n.rock.g.gain, clamp(fx.rock * 0.12, 0, 0.14), 0.03);
    if (fx.rock > 0.3 && Math.random() < fx.rock * dt * 14) this._play(this.bufs.crack, 0.12 * fx.rock, 0.6 + Math.random() * 0.8);
    S(this.n.spill.g.gain, clamp(fx.spill * 0.28, 0, 0.3), 0.08);
    // breaker blows
    if (fx.blows !== this._lastBlows) {
      const n = Math.min(3, fx.blows - this._lastBlows);
      this._lastBlows = fx.blows;
      if (n > 0) {
        this._play(this.bufs.blow, 0.55, 0.9 + Math.random() * 0.15);
        this._play(this.bufs.thud[0], 0.35, 0.8);
        if (game.input.rumble) game.input.rumble(0.55, 0.3, 60);
      }
    }
    // bumps (bucket hits rock / props)
    if (fx.hit > 0.12 && this._hitLatch <= 0) {
      this.impact(fx.rock > 0.2 ? 'rock' : 'steel', fx.hit, dist);
      this._hitLatch = 0.25;
      if (game.input.rumble) game.input.rumble(fx.hit * 0.8, fx.hit * 0.4, 90);
    }
    this._hitLatch -= dt;
    // the bucket landing on the ground: a dull thump, felt through the seat
    if (fx.thud > 0.1 && this._thudLatch <= 0) {
      this.impact('soil', fx.thud, dist);
      this._play(this.bufs.boom, 0.25 * fx.thud * this.sizeGain, 1.1 + Math.random() * 0.2);
      this._thudLatch = 0.3;
      if (game.input.rumble) game.input.rumble(fx.thud * 0.9, fx.thud * 0.5, 110);
    }
    this._thudLatch -= dt;
    S(this.auger.g.gain, clamp((fx.auger || 0) * 0.04, 0, 0.04), 0.1);
    S(this.auger.o.frequency, 30 + Math.abs(w.augerSpin || 0) * 9, 0.1);
    S(this.vibe.g.gain, (fx.vibe || 0) * 0.12, 0.05);
    S(this.hum.g.gain, w.magnetOn ? 0.035 : 0, 0.1);
    // diesel running into the tank at the bowser: a gurgling rush
    const fuelling = game.refuelling ? 1 : 0;
    S(this.n.fuel.g.gain, fuelling * (0.035 + 0.02 * Math.sin(this.ctx.currentTime * 9.3) * Math.sin(this.ctx.currentTime * 2.1)), 0.05);
    S(this.n.fuel.fl.frequency, 420 + 260 * game.ex.engine.fuel + Math.random() * 60, 0.05);
    // grapple saw: the motor screams up free and bogs down in the wood, the chain rasps
    const sawOn = fx.saw || 0, inWood = fx.sawCut || 0;
    S(this.sawM.g.gain, sawOn * (0.035 + inWood * 0.03), 0.04);
    S(this.sawM.o.frequency, sawOn ? (inWood ? 330 + Math.random() * 30 : 540) : 280, inWood ? 0.05 : 0.15);
    S(this.n.chain.g.gain, sawOn * (0.03 + inWood * 0.14), 0.03);
    S(this.n.chain.fl.frequency, inWood ? 2300 + Math.random() * 700 : 3600, 0.03);
    // travel alarm: beeps while the tracks move
    const travelling = trackSp > 0.06;
    this._alarmT = travelling ? this._alarmT + dt : 0;
    const beepOn = travelling && (this._alarmT % 0.9) < 0.45;
    S(this.beep.g.gain, beepOn ? 0.06 : 0, 0.008);
    // overload warning: rapid beeps from the monitor while the load moment is near tipping
    const ol = !!game.ex.overload;
    this._buzzT = ol ? this._buzzT + dt : 0;
    S(this.buzz.g.gain, ol && this._buzzT % 0.24 < 0.12 ? 0.045 : 0, 0.004);
    // horn
    S(this.hornG.gain, game.input.state.horn ? 0.11 : 0, 0.015);
    // the tipper lorry, and the quick coupler
    this._truck(dt, game);
    this._coupler(dt, game);
    this._trees(game);
    this._demo(game);
    this._jobs(game);
    // ambience
    if (this.amb) {
      const gust = 0.75 + 0.25 * Math.sin(t * 0.37) * Math.sin(t * 0.11 + 1);
      S(this.n.wind.g.gain, this.amb.wind * gust, 0.4);
      if (this.amb.waves) S(this.n.amb2.g.gain, 0.05 + 0.08 * Math.max(0, Math.sin(t * 0.7)) ** 3, 0.3);
      const night = game.sky ? game.sky.night : 0;
      this._birdT -= dt * this.amb.birds * (1 - night * 0.9);
      if (this._birdT < 0) { this._birdT = 1.5 + Math.random() * 6; this._bird(t + 0.05); }
    }
  }

  // ------------------------------------------------------------------ tipper lorry
  // its own diesel, reversing beeper, air brakes and air horn, placed in stereo and faded with distance
  _buildTruck() {
    const c = this.ctx;
    const dist = c.createGain(); dist.gain.value = 0;
    const pan = c.createStereoPanner ? c.createStereoPanner() : null;
    const out = c.createGain();
    if (pan) out.connect(pan).connect(dist); else out.connect(dist);
    dist.connect(this.cabLP);
    const src = c.createBufferSource();
    src.buffer = engineBuffer(c, 6, 1.3, 4321);
    src.loop = true;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.7; lp.frequency.value = 600;
    const g = c.createGain(); g.gain.value = 0;
    src.connect(lp).connect(g).connect(out);
    src.start();
    const beep = c.createOscillator(); beep.type = 'square'; beep.frequency.value = 1240;
    const bbp = c.createBiquadFilter(); bbp.type = 'bandpass'; bbp.frequency.value = 1240; bbp.Q.value = 5;
    const beepG = c.createGain(); beepG.gain.value = 0;
    beep.connect(bbp).connect(beepG).connect(out);
    beep.start();
    this.tk = { dist, pan, out, src, lp, g, beepG };
    this._tkBeep = 0;
    this._tkLatch = 0;
    this._tkAcc = 0;
  }

  // quick coupler: the unlock alarm while it is open, clunks as it latches and lets go
  _coupler(dt, game) {
    const a = game.yard && game.yard.audio;
    if (!a) return;
    const c = this.ctx, t = c.currentTime;
    if (!this.cq) {
      const o = c.createOscillator(); o.type = 'square'; o.frequency.value = 2350;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2350; bp.Q.value = 6;
      const g = c.createGain(); g.gain.value = 0;
      o.connect(bp).connect(g).connect(this.cabLP);
      o.start();
      this.cq = { g, t: 0 };
    }
    this.cq.t = a.unlock ? this.cq.t + dt : 0;
    const on = a.unlock && this.cq.t % 0.36 < 0.18;
    this.cq.g.gain.setTargetAtTime(on ? 0.05 * this.vol.alarms : 0, t, 0.004);
    const B = this.bufs;
    for (const ev of a.events) {
      if (ev === 'latch' || ev === 'unlatch') {
        this._play(B.clang[1], 0.5 * this.vol.effects, ev === 'latch' ? 0.75 : 0.6);
        this._play(B.thud[0], 0.6 * this.vol.effects, 1.2, this.fxBus, 0.05);
      } else if (ev === 'thud') this._play(B.thud[Math.floor(Math.random() * 3)], 0.7 * this.vol.effects, 0.8 + Math.random() * 0.2);
    }
    a.events.length = 0;
  }

  // trees: creaking under a push, the roots tearing, the crown rushing down, the crash
  _trees(game) {
    const a = game.trees && game.trees.audio;
    if (!a || !a.events.length) return;
    const B = this.bufs, cam = game.camera.position, fx = this.vol.effects;
    for (const e of a.events) {
      const dist = Math.hypot(e.x - cam.x, e.y - cam.y, e.z - cam.z);
      const g = (clamp(e.g, 0, 1) * fx) / (1 + dist / 30);
      if (g < 0.01) continue;
      if (e.type === 'creak') this._play(B.creak[Math.floor(Math.random() * 2)], g * 0.55, 0.8 + Math.random() * 0.4);
      else if (e.type === 'snap') { this._play(B.crack, g * 0.7, 0.45 + Math.random() * 0.25); this._play(B.knock[0], g * 0.4, 0.6); }
      else if (e.type === 'roots') {
        this._play(B.roots, g * 0.9, 0.85 + Math.random() * 0.2);
        this._play(B.boom, g * 0.5, 1.3);
      } else if (e.type === 'swish') this._swish(g, e.dur);
      else if (e.type === 'through') { this._play(B.crack, g * 0.55, 0.3 + Math.random() * 0.15); this._play(B.knock[1], g * 0.35, 0.7); }
      else if (e.type === 'rustle') { this._play(B.rustle, g * 0.6, 1.05 + Math.random() * 0.2); this._play(B.crack, g * 0.3, 0.5 + Math.random() * 0.3); }
      else if (e.type === 'thump') { this._play(B.thud[0], g * 0.8, 0.6 + Math.random() * 0.2); this._play(B.knock[0], g * 0.5, 0.5 + Math.random() * 0.2); }
      else if (e.type === 'crash') {
        this._play(B.boom, g, 0.9 + Math.random() * 0.15);
        this._play(B.thud[0], g * 0.7, 0.5, this.fxBus, 0.05);
        this._play(B.rustle, g * 0.75, 0.9 + Math.random() * 0.2);
        this._play(B.roots, g * 0.4, 1.5, this.fxBus, 0.08);
      }
    }
    a.events.length = 0;
  }

  // a site job done: a bright three-note chime on the cab speaker; a promotion runs on up the scale
  _jobs(game) {
    const a = game.jobs && game.jobs.audio, c = this.ctx;
    if (!a || !a.events.length) return;
    const promo = a.events.includes('promote');
    a.events.length = 0;
    if (!c || !this.alarmBus) return;
    const t0 = c.currentTime, v = 0.22 * (this.vol.alarms ?? 0.6);
    const notes = promo ? [[523, 0], [659, 0.13], [784, 0.26], [1047, 0.39], [1319, 0.55], [1568, 0.71]] : [[784, 0], [1175, 0.15], [1568, 0.3]];
    for (const [f, d] of notes) {
      const o = c.createOscillator(), g = c.createGain();
      o.type = 'triangle'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + d);
      g.gain.linearRampToValueAtTime(v, t0 + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.7);
      o.connect(g); g.connect(this.alarmBus);
      o.start(t0 + d); o.stop(t0 + d + 0.75);
    }
  }

  // the demolition yard: masonry cracking and bursting, glass going, tiles sliding off, timber
  // snapping, steel clanging down, the creak before a collapse and the rumble of it
  _demo(game) {
    const a = game.demo && game.demo.audio;
    if (!a || !a.events.length) return;
    const B = this.bufs, cam = game.camera.position, fx = this.vol.effects, R = Math.random;
    for (const e of a.events) {
      const dist = Math.hypot(e.x - cam.x, e.y - cam.y, e.z - cam.z);
      const g = (clamp(e.g, 0, 1) * fx) / (1 + dist / 30);
      if (g < 0.01) continue;
      if (e.type === 'crack') { this._play(B.crack, g * 0.6, 0.55 + R() * 0.5); this._play(B.knock[R() < 0.5 ? 0 : 1], g * 0.35, 0.8 + R() * 0.4); }
      else if (e.type === 'crumble') {
        this._play(B.roots, g * 0.7, 1.2 + R() * 0.4);
        this._play(B.thud[Math.floor(R() * 3)], g * 0.75, 0.7 + R() * 0.3);
        this._play(B.rustle, g * 0.45, 0.55 + R() * 0.2, this.fxBus, 0.03);
      } else if (e.type === 'glass') {
        for (let i = 0; i < 3; i++) this._play(B.ice[i & 1], g * (0.6 - i * 0.12), 1.6 + R() * 0.8, this.fxBus, i * 0.03 + R() * 0.02);
        this._play(B.crack, g * 0.4, 2.2 + R() * 0.5);
      } else if (e.type === 'tiles') {
        for (let i = 0; i < 4; i++) this._play(B.knock[i & 1], g * 0.4, 1.3 + R() * 0.7, this.fxBus, i * 0.045 + R() * 0.03);
        this._play(B.crack, g * 0.35, 1.4 + R() * 0.4, this.fxBus, 0.05);
      } else if (e.type === 'snap' || e.type === 'wood') {
        this._play(B.crack, g * (e.type === 'snap' ? 0.75 : 0.45), 0.4 + R() * 0.3);
        this._play(B.knock[0], g * 0.55, 0.45 + R() * 0.25);
      } else if (e.type === 'creak') this._play(B.creak[Math.floor(R() * 2)], g * 0.6, 0.6 + R() * 0.4);
      else if (e.type === 'rip') { this._play(B.rustle, g * 0.6, 1.3 + R() * 0.3); this._play(B.crack, g * 0.3, 1.1 + R() * 0.4); }
      else if (e.type === 'metal') { this._play(B.clang[Math.floor(R() * 3)], g * 0.6, 0.55 + R() * 0.35); this._play(B.clankLow[Math.floor(R() * 3)], g * 0.45, 0.8 + R() * 0.3); }
      else if (e.type === 'thump') { this._play(B.thud[Math.floor(R() * 3)], g * 0.8, 0.6 + R() * 0.25); this._play(B.knock[0], g * 0.35, 0.5 + R() * 0.2); }
      else if (e.type === 'rumble') { this._play(B.boom, g * 0.8, 0.7 + R() * 0.15); this._play(B.roots, g * 0.6, 0.8, this.fxBus, 0.1); }
      else if (e.type === 'crash') {
        this._play(B.boom, g, 0.85 + R() * 0.15);
        this._play(B.thud[0], g * 0.8, 0.5, this.fxBus, 0.04);
        this._play(B.roots, g * 0.7, 1.1, this.fxBus, 0.06);
        this._play(B.rustle, g * 0.5, 0.6, this.fxBus, 0.1);
      }
    }
    a.events.length = 0;
  }

  // a crown falling through the air: a rising rush of noise, cut off when it lands
  // one wiper stroke: the rubber swishing over the wet glass and the motor's soft whirr
  _wipe(dur) {
    const c = this.ctx, t = c.currentTime, out = this.cabBus || this.fxBus;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass'; bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(1200, t);
    bp.frequency.linearRampToValueAtTime(1800, t + dur * 0.5);
    bp.frequency.linearRampToValueAtTime(1300, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.03, t + dur * 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const o = c.createOscillator(), og = c.createGain();
    o.type = 'triangle'; o.frequency.value = 92;
    og.gain.setValueAtTime(0.0001, t);
    og.gain.exponentialRampToValueAtTime(0.012, t + 0.08);
    og.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(bp).connect(g).connect(out);
    o.connect(og).connect(out);
    s.start(t, Math.random() * 2); s.stop(t + dur + 0.05);
    o.start(t); o.stop(t + dur + 0.05);
    s.onended = () => { s.disconnect(); bp.disconnect(); g.disconnect(); o.disconnect(); og.disconnect(); };
  }

  _swish(g, dur) {
    const c = this.ctx, t = c.currentTime;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass'; bp.Q.value = 0.7;
    bp.frequency.setValueAtTime(450, t);
    bp.frequency.linearRampToValueAtTime(1400, t + dur);
    const gn = c.createGain();
    gn.gain.setValueAtTime(0.0001, t);
    gn.gain.exponentialRampToValueAtTime(Math.max(0.002, g * 0.25), t + dur);
    gn.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.3);
    s.connect(bp).connect(gn).connect(this.fxBus);
    s.start(t, Math.random() * 2);
    s.stop(t + dur + 0.35);
    s.onended = () => { s.disconnect(); bp.disconnect(); gn.disconnect(); };
  }

  _airBrake() {
    const c = this.ctx, t = c.currentTime;
    const s = c.createBufferSource(); s.buffer = this.noise;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2300;
    const g = c.createGain();
    const v = 0.16 * this.vol.effects;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(v, t + 0.015);
    g.gain.exponentialRampToValueAtTime(v * 0.35, t + 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.75);
    s.connect(hp).connect(g).connect(this.tk.out);
    s.start(t, Math.random()); s.stop(t + 0.8);
    s.onended = () => { s.disconnect(); g.disconnect(); };
  }

  _truckHorn(n) {
    const c = this.ctx, t0 = c.currentTime + 0.05;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
    const g = c.createGain(); g.gain.value = 0;
    lp.connect(g).connect(this.tk.out);
    const os = [196, 247, 294].map((f) => { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(lp); o.start(t0); return o; });
    const v = 0.1 * this.vol.alarms;
    let t = t0;
    for (let i = 0; i < n; i++) {
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(v, t + 0.03);
      g.gain.setValueAtTime(v, t + 0.26);
      g.gain.linearRampToValueAtTime(0, t + 0.3);
      t += 0.42;
    }
    for (const o of os) o.stop(t + 0.1);
    os[0].onended = () => { lp.disconnect(); g.disconnect(); };
  }

  _truck(dt, game) {
    const a = game.trucks && game.trucks.audio;
    if (!a) return;
    const c = this.ctx, t = c.currentTime;
    if (!this.tk) this._buildTruck();
    const tk = this.tk;
    const S = (p, v, k = 0.08) => p.setTargetAtTime(v, t, k);
    if (!a.on) {
      S(tk.g.gain, 0, 0.3);
      S(tk.beepG.gain, 0, 0.02);
      a.events.length = 0;
      return;
    }
    const cam = game.camera.position;
    const dx = a.x - cam.x, dy = a.y - cam.y, dz = a.z - cam.z, d = Math.hypot(dx, dy, dz);
    const att = clamp(9 / Math.max(9, d), 0.015, 1);
    S(tk.dist.gain, att, 0.1);
    if (tk.pan) {
      const e = game.camera.matrixWorld.elements;
      S(tk.pan.pan, clamp((dx * e[0] + dy * e[1] + dz * e[2]) / Math.max(1, d), -0.85, 0.85), 0.1);
    }
    S(tk.src.playbackRate, 0.55 + a.rpm * 0.85, 0.15);
    S(tk.lp.frequency, 420 + a.rpm * 1300 + a.load * 1600, 0.12);
    S(tk.g.gain, (0.2 + a.load * 0.28) * this.vol.engine, 0.15);
    // reversing beeper: half a second on, half off, while in reverse
    this._tkBeep = a.reversing ? this._tkBeep + dt : 0;
    S(tk.beepG.gain, a.reversing && this._tkBeep % 1 < 0.5 ? 0.075 * this.vol.alarms : 0, 0.006);
    for (const ev of a.events) {
      if (ev === 'brake') this._airBrake();
      else if (ev === 'horn1') this._truckHorn(1);
      else if (ev === 'horn2') this._truckHorn(2);
    }
    a.events.length = 0;
    // loads landing in the body: a ringing steel floor while it is empty, then thuds on the heap
    this._tkLatch -= dt;
    if (a.caught > 0) { this._tkAcc += a.caught; a.caught = 0; }
    if (this._tkAcc > 0.015 && this._tkLatch <= 0) {
      const k = clamp(this._tkAcc * 3, 0.15, 1) * att, B = this.bufs;
      if (a.fill < 0.06) this._play(B.clang[Math.floor(Math.random() * 3)], 0.5 * k, 0.55 + Math.random() * 0.2, tk.out);
      this._play(B.thud[Math.floor(Math.random() * 3)], 0.7 * k, 0.75 + Math.random() * 0.3, tk.out);
      this._tkAcc = 0;
      this._tkLatch = 0.14;
    }
  }

  // prop impacts from the physics world (pallet dropped, pipe rolled into a drum ...)
  bindPhysics(physics, game) {
    physics.onImpact = (def, strength, p) => {
      const d = game.camera.position.distanceTo(p);
      const k = def.key || '';
      const mat = def.steel ? 'steel' : def.rock ? 'rock'
        : /^(pallet|bricks|blocks|log|sleeper|bags|tree)/.test(k) ? 'wood'
          : /^(cpipe|lego|jersey|ring)/.test(k) ? 'concrete' : 'soil';
      this.impact(mat, strength, d);
    };
  }
}
