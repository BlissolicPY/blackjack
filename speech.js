// The dealer's voice. Short lines only; anything the game has moved past is dropped.
import { isMuted } from './sound.js?v=a1e1151e44';

const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;
const STALE_MS = 1600, MAX_WAITING = 2;
let queue = [], current = null, voice = null, watchdog = 0, held = [], lastDue = 0;

const PREFER = ['Ava', 'Zoe', 'Evan', 'Nathan', 'Jamie', 'Serena', 'Daniel', 'Samantha', 'Karen', 'Moira', 'Tessa',
  'Microsoft Guy', 'Microsoft Ryan', 'Microsoft Aria', 'Microsoft David', 'Google UK English Male', 'Google US English'];
const NOVELTY = /albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|kathy|ralph|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley|compact|espeak/i;

function pickVoice() {
  if (!synth) return;
  let best = -1e9;
  for (const v of synth.getVoices()) {
    if (!/^en[-_]/i.test(v.lang) && v.lang !== 'en') continue;
    let s = 0;
    const i = PREFER.findIndex(n => v.name.startsWith(n));
    if (i >= 0) s += 40 - i;
    if (/premium|natural|neural/i.test(v.name + v.voiceURI)) s += 60;
    else if (/enhanced/i.test(v.name + v.voiceURI)) s += 45;
    if (NOVELTY.test(v.name)) s -= 200;
    if (v.localService) s += 15; // network voices lag behind the cards
    if (/en[-_](US|GB)/i.test(v.lang)) s += 4;
    if (s > best) { best = s; voice = v; }
  }
}
if (synth) { pickVoice(); try { synth.addEventListener('voiceschanged', pickVoice); } catch { synth.onvoiceschanged = pickVoice; } }

function hush() { held.forEach(clearTimeout); held = []; lastDue = 0; stop(); }

function stop() {
  queue = [];
  clearTimeout(watchdog);
  current = null;
  if (synth && (synth.speaking || synth.pending)) synth.cancel();
}

function pump() {
  if (current || !synth) return;
  const now = performance.now();
  queue = queue.filter(l => now - l.at < STALE_MS);
  const line = queue.shift();
  if (!line) return;
  const u = new SpeechSynthesisUtterance(line.text);
  if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = 'en-US';
  u.rate = 1.08; u.pitch = 0.96; u.volume = 0.95;
  const done = () => { if (current !== u) return; clearTimeout(watchdog); current = null; pump(); };
  u.onend = done; u.onerror = done;
  current = u; // also keeps Chrome from collecting the utterance before onend
  // some engines never fire onend
  watchdog = setTimeout(() => { if (current === u) { synth.cancel(); done(); } }, 1800 + line.text.length * 110);
  try { synth.resume(); synth.speak(u); } catch { done(); }
}

// delay: ms to hold the line back, so it is said when the card it is about has landed. Lines keep their order.
export function say(text, { interrupt = false, delay = 0 } = {}) {
  if (interrupt) { held.forEach(clearTimeout); held = []; lastDue = 0; }
  const now = performance.now(), due = Math.max(now + delay, lastDue);
  if (due - now < 1) return speak(text, interrupt);
  lastDue = due;
  const id = setTimeout(() => { held = held.filter(x => x !== id); speak(text, interrupt); }, due - now);
  held.push(id);
}

function speak(text, interrupt) {
  if (!synth || isMuted() || document.hidden || !text) return;
  if (interrupt) stop();
  queue.push({ text: String(text), at: performance.now() });
  if (queue.length > MAX_WAITING) queue.splice(0, queue.length - MAX_WAITING);
  // Chrome drops a speak() issued in the same task as cancel()
  if (interrupt) setTimeout(pump, 40); else pump();
}

window.addEventListener('bj-mute', e => { if (e.detail) hush(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) hush(); });
window.addEventListener('pagehide', hush);
