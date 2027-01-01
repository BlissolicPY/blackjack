// Table sounds, all synthesised with WebAudio. No files, nothing plays until unlock().
const KEY = 'bj.muted';
let ctx = null, master = null, noiseBuf = null, primed = false;
let muted = false;
const LEVEL = 1.2;
try { muted = localStorage.getItem(KEY) === '1'; } catch {}

export function isMuted() { return muted; }

export function setMuted(v) {
  muted = !!v;
  try { localStorage.setItem(KEY, muted ? '1' : '0'); } catch {}
  if (master) master.gain.setTargetAtTime(muted ? 0 : LEVEL, ctx.currentTime, 0.015);
  window.dispatchEvent(new CustomEvent('bj-mute', { detail: muted }));
}

function build() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch {}
  try { ctx = new AC({ latencyHint: 'interactive' }); } catch { return false; }
  master = ctx.createGain();
  master.gain.value = muted ? 0 : LEVEL;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -12; comp.knee.value = 8; comp.ratio.value = 5; comp.attack.value = 0.002; comp.release.value = 0.12;
  master.connect(comp); comp.connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return true;
}

function resume() {
  // iOS reports 'interrupted' after a call or a trip to the background
  if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') {
    try { const p = ctx.resume(); if (p) p.catch(() => {}); } catch {}
  }
}

export function unlock() {
  if (!ctx || ctx.state === 'closed') { primed = false; if (!build()) return; }
  resume();
  if (!primed) {
    // iOS only opens the output once a source has started inside a gesture
    const s = ctx.createBufferSource();
    s.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    s.connect(ctx.destination); s.start(0);
    primed = true;
  }
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) resume(); });
window.addEventListener('pageshow', resume);
for (const g of ['pointerdown', 'touchend', 'keydown']) {
  window.addEventListener(g, () => { if (ctx) resume(); }, { passive: true, capture: true });
}

const rnd = (a, b) => a + Math.random() * (b - a);

function env(t, dur, gain, attack) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  g.connect(master);
  return g;
}

function noise(t, dur, { type = 'bandpass', f0 = 2000, f1 = f0, q = 0.8, gain = 0.2, attack = 0.002 } = {}) {
  const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
  const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = env(t, dur, gain, attack);
  s.connect(f); f.connect(g);
  s.start(t, Math.random() * 0.8); s.stop(t + dur + 0.02);
  s.onended = () => g.disconnect();
}

function tone(t, dur, freq, gain, { attack = 0.002, f1 = freq } = {}) {
  const o = ctx.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(freq, t);
  if (f1 !== freq) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = env(t, dur, gain, attack);
  o.connect(g); o.start(t); o.stop(t + dur + 0.02);
  o.onended = () => g.disconnect();
}

// clay on clay: a few inharmonic partials that die within 40 ms, plus a dull knock
function clack(t, v = 1) {
  const b = rnd(1750, 2250);
  tone(t, 0.045, b, 0.10 * v, { attack: 0.0008 });
  tone(t, 0.03, b * 1.53, 0.07 * v, { attack: 0.0008 });
  tone(t, 0.022, b * 2.37, 0.045 * v, { attack: 0.0008 });
  noise(t, 0.016, { f0: 3800, q: 0.7, gain: 0.14 * v, attack: 0.0008 });
  tone(t, 0.05, 310, 0.05 * v, { f1: 190 });
}

// felt mallet: low fundamental with a quickly fading fourth partial
function mallet(t, freq, v = 1, dur = 0.9) {
  tone(t, dur, freq, 0.13 * v, { attack: 0.006 });
  tone(t, dur * 0.25, freq * 3.93, 0.022 * v, { attack: 0.003 });
  noise(t, 0.02, { type: 'lowpass', f0: 700, gain: 0.05 * v });
}

const spill = (t, n, gap, v = 0.8) => { for (let i = 0; i < n; i++) { clack(t, v * rnd(0.6, 1)); t += gap * rnd(0.6, 1.4); } };

const SOUNDS = {
  card(t) {
    noise(t, 0.13, { f0: rnd(1500, 1900), f1: 3600, q: 0.6, gain: 0.13, attack: 0.05 });
    noise(t + 0.115, 0.035, { f0: 2400, f1: 1100, q: 0.7, gain: 0.26, attack: 0.001 });
  },
  flip(t) {
    noise(t, 0.05, { f0: 1300, f1: 3000, q: 0.8, gain: 0.12, attack: 0.02 });
    noise(t + 0.06, 0.04, { f0: 2900, f1: 1300, q: 0.7, gain: 0.32, attack: 0.001 });
    tone(t + 0.06, 0.05, 220, 0.06, { f1: 130 });
  },
  chip(t) { clack(t); if (Math.random() < 0.5) clack(t + rnd(0.035, 0.05), 0.35); },
  chips(t) { spill(t, 5, 0.045); },
  win(t) { spill(t, 7, 0.05, 0.7); mallet(t + 0.05, 293.7, 0.8); mallet(t + 0.2, 440, 0.8, 1.1); },
  lose(t) { noise(t, 0.28, { f0: 900, f1: 420, q: 0.5, gain: 0.10, attack: 0.08 }); mallet(t + 0.05, 146.8, 0.8, 0.6); },
  push(t) { clack(t, 0.6); clack(t + 0.11, 0.5); mallet(t, 220, 0.45, 0.5); },
  blackjack(t) {
    spill(t + 0.1, 10, 0.05, 0.6);
    mallet(t, 220, 0.8, 1.4); mallet(t + 0.1, 329.6, 0.75, 1.4); mallet(t + 0.2, 440, 0.75, 1.5); mallet(t + 0.34, 554.4, 0.6, 1.7);
  },
  bust(t) { noise(t, 0.05, { type: 'lowpass', f0: 1200, f1: 300, gain: 0.3 }); tone(t, 0.22, 130, 0.24, { f1: 58 }); },
  turn(t) { // two knuckles on the rail
    for (const [d, v] of [[0, 1], [0.12, 0.75]]) {
      tone(t + d, 0.08, 330, 0.16 * v, { f1: 215, attack: 0.001 });
      noise(t + d, 0.03, { type: 'lowpass', f0: 1100, gain: 0.14 * v });
    }
  },
  tick(t) { noise(t, 0.018, { f0: 2600, q: 1.4, gain: 0.3, attack: 0.0008 }); tone(t, 0.03, 780, 0.06, { f1: 520 }); },
  shuffle(t) {
    for (let r = 0; r < 2; r++) {
      let u = t + r * 0.72;
      for (let i = 0; i < 24; i++) {
        noise(u, 0.018, { f0: rnd(2000, 3400), q: 1, gain: 0.05 + 0.08 * Math.sin(Math.PI * i / 24), attack: 0.001 });
        u += 0.024 - 0.0105 * Math.sin(Math.PI * i / 24);
      }
      noise(u + 0.02, 0.16, { f0: 1100, f1: 2600, q: 0.6, gain: 0.09, attack: 0.06 });
    }
  },
};

/** Another game's own sound: fn(startTime, tools). Play it with play(name). */
export function define(name, fn) { SOUNDS[name] = (t) => fn(t, { tone, noise, mallet, clack, spill, rnd }); }

const last = {};
// wait: ms until it is heard, so a sound can meet the thing it belongs to
export function play(name, wait = 0) {
  if (muted || !ctx || !SOUNDS[name] || document.hidden) return;
  if (ctx.state !== 'running') { resume(); return; } // never queue sounds up for later
  const now = performance.now();
  if (now - (last[name] || -1e9) < 35) return;
  last[name] = now;
  try { SOUNDS[name](ctx.currentTime + 0.005 + wait / 1000); } catch {}
}
