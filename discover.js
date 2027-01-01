// Finds the dealer for a room: this browser when it created the room, otherwise the host's
// browser through the encrypted relays. A page served by the local Node server uses that instead.
import { RelaySocket } from './relay.js?v=a1e1151e44';

const online = location.hostname.endsWith('.github.io') || location.port === '4399';
let found = null, turn = 0, host = null, opening = null, release = null, awake = null;

const get = (k) => { try { return localStorage.getItem('bj.' + k); } catch { return null; } };
const set = (k, v) => { try { v === null ? localStorage.removeItem('bj.' + k) : localStorage.setItem('bj.' + k, v); } catch {} };

/** Only one tab may deal. Resolves false when another tab already does. */
function claim(ms) {
  if (release || !navigator.locks) return Promise.resolve(true);
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), ms);
  return new Promise((ok) => {
    navigator.locks.request('bj-dealer', { signal: stop.signal }, () => {
      clearTimeout(t);
      ok(true);
      return new Promise((done) => { release = done; });
    }).catch(() => ok(false));
  });
}

async function stayAwake() {
  if (document.hidden || awake || !navigator.wakeLock) return;
  try { awake = await navigator.wakeLock.request('screen'); awake.addEventListener('release', () => { awake = null; }); } catch {}
}
document.addEventListener('visibilitychange', () => { if (host || found === false) stayAwake(); });

export const dealing = () => !!host;

/** True when this phone remembers a seat from before players hosted rooms; nobody deals there any more. */
export function forgetOldRoom(code) {
  if (!online || !get('token') || get('tokenCode') !== code || get('pinCode') === code) return false;
  try { return JSON.parse(localStorage.getItem('bj.host'))?.code !== code; } catch { return true; }
}
export const needsCreate = online;

/** Opens a room with this browser as the dealer. Returns {code} or {error}. */
export async function createRoom(wanted, game, seats) {
  const { Host } = await import('./host.js?v=a1e1151e44');
  closeRoom();
  if (!await claim(1500)) return { error: 'elsewhere', msg: 'You already host a room in another tab.' };
  for (let i = 0; i < 4; i++) {
    const code = wanted || String(1000 + crypto.getRandomValues(new Uint32Array(1))[0] % 9000);
    const taken = await RelaySocket.find(code, { ms: 2500 });
    if (taken) {
      taken.close();
      if (wanted) return { error: 'code_taken' };
      continue;
    }
    host = await Host.open(code, null, game, { seats });
    return { code };
  }
  return { error: 'slow_down' };
}

export function closeRoom() {
  if (!host) return;
  host.close();
  host = null;
  release?.();
  release = null;
}

/** After a refresh of the dealer's page: carry on with the saved room. */
async function reopen(code) {
  const { Host, savedRoom } = await import('./host.js?v=a1e1151e44');
  const saved = savedRoom();
  if (saved?.code !== code || !saved.jwk || !await claim(1500)) return false;
  host ??= await Host.open(code, saved);
  return host.code === code;
}

export async function serverOrigin(force, { code, token, table } = {}) {
  if (!online) return location.origin;
  if (found) found.close();
  found = null;
  if (!table && host?.code === code) return 'local:';
  if (!table && !host) {
    // One attempt at a time: a second one would wait for the lock the first one holds.
    opening ??= reopen(code).finally(() => { opening = null; });
    if (await opening) return 'local:';
  }
  const mine = ++turn, pin = token && get('pinCode') === code ? get('pin') : null;
  const s = await RelaySocket.find(code, { pin });
  if (mine !== turn) { s?.close(); return null; } // a newer attempt took over
  found = s;
  return s && 'relay:';
}

export function openSocket(origin, { code, table } = {}) {
  stayAwake();
  if (origin === 'local:') return host.local();
  if (origin !== 'relay:') return new WebSocket(origin.replace(/^http/, 'ws').replace(/\/$/, '') + '/ws');
  const s = found;
  found = null;
  if (!table) { set('pin', s.key); set('pinCode', code); }
  return s.start();
}
