// The dealer. Runs in the browser of whoever created the room: shuffles, deals, pays, and
// sends every player only what they are allowed to see. Friends reach it through the relays.
import { BROKERS, Mqtt, Sealer, join, random, hex, timers, topicOf, OPEN, DATA, BYE, ALIVE } from './relay.js?v=a1e1151e44';

const EC = { name: 'ECDH', namedCurve: 'P-256' };
const MAX = 40, QUIET_MS = 13000, SAVE_MS = 200, RATE = 20;
export const SAVE_KEY = 'bj.host';
const ENGINES = { blackjack: () => import('./engine.js?v=a1e1151e44'), roulette: () => import('./roulette-engine.js?v=a1e1151e44'), krillion: () => import('./krillion-engine.js?v=a1e1151e44') };

/** The room this browser deals, or null. Rooms of games that are gone are ignored; Krillion used to be called Longshot. */
export const savedRoom = () => {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (s?.type === 'longshot') s.type = 'krillion';
    return s && Object.hasOwn(ENGINES, s.type || 'blackjack') ? s : null;
  } catch { return null; }
};

// Browsers slow down timers in a background tab, but not in a worker.
function steadyTimers() {
  try {
    const src = 'const t={};onmessage=({data:[k,id,ms]})=>{if(k==="c"){clearTimeout(t[id]);clearInterval(t[id]);delete t[id]}else t[id]=(k==="e"?setInterval:setTimeout)(()=>postMessage(id),ms)}';
    const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    const jobs = new Map(); let n = 0;
    w.onmessage = ({ data }) => { const j = jobs.get(data); if (!j) return; if (!j.every) jobs.delete(data); j.f(); };
    const add = (k, f, ms) => { jobs.set(++n, { f, every: k === 'e' }); w.postMessage([k, n, ms]); return n; };
    const drop = (id) => { if (jobs.delete(id)) w.postMessage(['c', id]); };
    Object.assign(timers, { set: (f, ms) => add('s', f, ms), every: (f, ms) => add('e', f, ms), clear: drop, stop: drop });
  } catch {}
}

export class Host {
  /** A new room, or the saved one when `saved` is given. */
  static async open(code, saved = null, type = 'blackjack', options = {}) {
    const h = new Host();
    h.type = saved ? saved.type || 'blackjack' : type;
    const { Game } = await ENGINES[h.type]();
    h.code = code;
    if (saved) h.jwk = saved.jwk;
    else {
      const pair = await crypto.subtle.generateKey(EC, true, ['deriveBits']);
      h.jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    }
    const { d, key_ops, ext, ...pub } = h.jwk;
    h.priv = await crypto.subtle.importKey('jwk', h.jwk, EC, false, ['deriveBits']);
    h.pub = new Uint8Array(await crypto.subtle.exportKey('raw', await crypto.subtle.importKey('jwk', { ...pub, key_ops: [] }, EC, true, [])));
    h.topic = await topicOf(code);
    try {
      h.game = new Game({ ...options, snapshot: saved?.game });
      for (const s of [null, ...h.game.s.seats.keys()]) h.game.view(s);
    } catch { h.game = new Game({ ...options, seats: saved ? saved.seats : options.seats }); }
    steadyTimers();
    h.run();
    return h;
  }

  run() {
    this.socks = new Set(); this.bySeat = new Map(); this.visits = new Map();
    this.links = BROKERS.map((url) => { const l = { url, wait: 1000 }; this.dial(l); return l; });
    let last = Date.now();
    this.sweeper = timers.every(() => {
      const now = Date.now(), slept = now - last > 7000;
      last = now;
      for (const v of [...this.visits.values()]) {
        if (slept) v.at = now;           // the silence was ours
        else if (now - v.at > QUIET_MS) this.end(v);
      }
    }, 2000);
    this.onwake = () => { if (!document.hidden) this.wake(); };
    document.addEventListener('visibilitychange', this.onwake);
    addEventListener('pageshow', this.onwake);
    addEventListener('online', this.onwake);
    this.onhide = () => {
      this.save();
      if (!this.over) for (const v of this.visits.values()) try { v.m.publish(v.down, new Uint8Array([ALIVE])); } catch {}
    };
    addEventListener('pagehide', this.onhide);
    this.save();
    this.schedule();
  }

  // ---------- relays ----------
  dial(l) {
    timers.clear(l.timer);
    if (this.over) return;
    const m = l.mqtt = new Mqtt(l.url, {
      topics: [this.topic + '/up'],
      onready: () => { l.wait = 1000; },
      onmessage: (_, f) => this.receive(l, m, f).catch(() => {}),
      onclose: () => {
        for (const v of [...this.visits.values()]) if (v.m === m) this.end(v);
        if (l.mqtt !== m || this.over) return;
        l.timer = timers.set(() => this.dial(l), l.wait);
        l.wait = Math.min(l.wait * 2, 15000);
      },
    });
  }
  /** Back from a locked phone or a lost signal: do not wait for a dead connection to be noticed. */
  wake() {
    for (const l of this.links) {
      l.wait = 1000;
      if (l.mqtt.closed) this.dial(l);
      else if (l.mqtt.ready && Date.now() - l.mqtt.last > 8000) l.mqtt.close();
    }
    this.schedule();
  }

  async receive(l, m, f) {
    if (f.length < 17 || f.length > 4096) return;
    const cid = hex(f.subarray(1, 17)), rest = f.subarray(17);
    let v = this.visits.get(cid);
    if (f[0] === OPEN) {
      if (v) { if (v.hello && v.m === m) m.publish(v.down, v.hello); return; }
      if (rest.length !== 65) return;
      if (this.visits.size >= MAX) {
        const idle = [...this.visits.values()].find((x) => x.sock.seat === null && !x.sock.in);
        if (!idle) return;
        this.end(idle);
      }
      v = { cid, m, down: this.topic + '/d/' + cid, at: Date.now() };
      v.sock = this.socket((text) => v.sealer.queue(async () => m.publish(v.down, await v.sealer.seal(DATA, text))), () => this.end(v, true));
      this.visits.set(cid, v);
      try {
        const theirs = await crypto.subtle.importKey('raw', rest, EC, false, []);
        const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, this.priv, 256), salt = random(16);
        v.sealer = await Sealer.create(shared, join(f.subarray(1, 17), salt), false);
        v.hello = join([OPEN], this.pub, salt, await v.sealer.seal(OPEN, 'ok'));
        m.publish(v.down, v.hello);
      } catch { this.end(v); }
      return;
    }
    if (!v && f[0] === DATA) return m.publish(this.topic + '/d/' + cid, new Uint8Array([ALIVE]));   // from before this page was opened
    if (!v?.sealer || v.m !== m) return;
    v.sealer.queue(async () => {
      const text = await v.sealer.open(join([f[0]], rest.subarray(1)));
      if (text === null || v.over) return;
      v.at = Date.now();
      if (f[0] === BYE) return this.end(v);
      this.message(v.sock, text);
    });
  }
  end(v, tell = false) {
    if (v.over) return;
    v.over = true;
    this.visits.delete(v.cid);
    if (tell && v.sealer) v.sealer.queue(async () => v.m.publish(v.down, await v.sealer.seal(BYE)));
    this.detach(v.sock);
  }

  /** The dealer's own seat talks to the game without leaving the page. */
  local() {
    const ws = { readyState: 0, onopen: null, onmessage: null, onclose: null, onerror: null };
    const sock = this.socket((text) => queueMicrotask(() => { if (ws.readyState === 1) ws.onmessage?.({ data: text }); }), () => {
      if (ws.readyState === 3) return;
      queueMicrotask(() => { ws.readyState = 3; ws.onclose?.(); });
    });
    ws.send = (text) => { if (ws.readyState === 1) queueMicrotask(() => this.message(sock, text)); };
    ws.close = () => { if (ws.readyState === 3) return; ws.readyState = 3; this.detach(sock); };
    setTimeout(() => { if (ws.readyState === 0) { ws.readyState = 1; ws.onopen?.(); } }, 0);
    return ws;
  }

  // ---------- room ----------
  socket(put, shut) { return { seat: null, in: false, table: false, put, shut, allow: RATE * 2, at: Date.now() }; }
  tell(sock, msg) { sock.put(JSON.stringify(msg)); }
  error(sock, error, msg) { this.tell(sock, { t: 'error', error, msg }); }

  message(sock, text) {
    const now = Date.now();
    sock.allow = Math.min(RATE * 2, sock.allow + (now - sock.at) / 1000 * RATE);
    sock.at = now;
    if (sock.allow < 1 || this.over) return;
    sock.allow--;
    let m;
    try { m = JSON.parse(text); } catch {}
    if (!m || typeof m !== 'object' || Array.isArray(m)) return this.error(sock, 'bad_request', 'Bad message.');
    try { this.handle(sock, m); } catch (e) { console.error(e); this.error(sock, 'server_error', 'Something went wrong.'); }
  }

  handle(sock, m) {
    const g = this.game, { seat } = sock;
    if (m.t === 'ping') return this.tell(sock, { t: 'pong', now: Date.now() });
    if (m.t === 'hello') {
      if (sock.in) return this.error(sock, 'bad_request', 'Already in a room.');
      if (m.code !== this.code) return this.error(sock, 'bad_code', 'That room code is not right.');
      sock.in = true;
      sock.table = m.table === true;
      this.socks.add(sock);
      const r = !sock.table && m.token ? g.resume(m.token) : null;
      if (r?.ok) this.attach(sock, r.seat);
      this.tell(sock, { t: 'welcome', seat: sock.seat, state: g.view(sock.seat) });
      if (r?.ok) this.publish(sock);
      return;
    }
    if (m.t === 'sync') {                    // this player missed something: all of it again
      if (!sock.in) return;
      return this.tell(sock, seat === null ? { t: 'welcome', seat, state: g.view(null) } : { t: 'joined', seat, token: g.s.seats[seat].token, state: g.view(seat) });
    }
    if (!sock.in) return this.error(sock, 'no_room', 'Enter the room code first.');
    if (sock.table) return this.error(sock, 'read_only', 'The table view cannot play.');
    let r;
    switch (m.t) {
      case 'join':
        if (seat !== null) return this.error(sock, 'already_seated', 'You already have a seat.');
        r = g.join(m.name, m.seat);
        if (r.ok) {
          this.attach(sock, r.seat);
          this.tell(sock, { t: 'joined', seat: r.seat, token: r.token, state: g.view(r.seat) });
          return this.publish(sock);
        }
        break;
      case 'leave':
        r = g.leave(seat);
        if (r.ok) { this.bySeat.delete(seat); sock.seat = null; this.tell(sock, { t: 'left' }); }
        break;
      case 'start': r = g.start(seat); break;
      case 'bet': r = g.bet(seat, m.amount); break;
      case 'bets': r = g.bets ? g.bets(seat, m.bets) : { error: 'bad_request', msg: 'Unknown message.' }; break;
      case 'answer': r = g.answer ? g.answer(seat, m.text) : { error: 'bad_request', msg: 'Unknown message.' }; break;
      case 'lock': r = g.lock(seat); break;
      case 'unlock': r = g.unlock(seat); break;
      case 'restart': r = g.restart(seat); break;
      case 'insurance': r = g.insurance(seat, m.take); break;
      case 'act': r = g.act(seat, m.a, m.seq); break;
      case 'kick': r = g.kick(seat, m.seat); break;
      default: return this.error(sock, 'bad_request', 'Unknown message.');
    }
    if (r.ok) this.publish(); else this.error(sock, r.error, r.msg);
  }

  attach(sock, seat) {
    const old = this.bySeat.get(seat);
    if (old && old !== sock) {
      old.seat = null;
      this.socks.delete(old);
      this.error(old, 'replaced', 'You opened the game somewhere else.');
      old.shut();
    }
    sock.seat = seat;
    this.bySeat.set(seat, sock);
  }
  detach(sock) {
    this.socks.delete(sock);
    if (sock.seat === null || this.bySeat.get(sock.seat) !== sock) return;
    this.bySeat.delete(sock.seat);
    this.game.disconnect(sock.seat);
    sock.seat = null;
    if (!this.over) this.publish();
  }
  publish(except = null) {
    // A full room is many messages for the relays, so quick changes there go out together.
    const wait = this.socks.size > 4 ? 120 - (Date.now() - (this.sentAt || 0)) : 0;
    if (wait > 0 && wait <= 120) {
      this.soon ??= timers.set(() => { this.soon = null; if (!this.over) this.publish(); }, wait);
      return this.schedule();
    }
    this.sentAt = Date.now();
    const events = this.game.drainEvents();
    // The last rounds are most of a message, so they are only sent when they changed.
    const past = this.game.s.history.length + ':' + this.game.s.history[0]?.round;
    for (const s of this.socks) {
      if (s === except) continue;
      const state = this.game.view(s.seat);
      if (s.past === past) delete state.history;
      s.past = past;
      this.tell(s, { t: 'state', state, events });
    }
    this.schedule();
    this.saving ??= setTimeout(() => this.save(), SAVE_MS);
  }
  schedule() {
    timers.clear(this.timer);
    const at = this.game.wakeAt;
    if (at === null || this.over) return;
    this.timer = timers.set(() => { this.game.tick(); this.publish(); }, Math.max(0, at - Date.now()) + 1);
  }
  save() {
    clearTimeout(this.saving);
    this.saving = null;
    if (this.over) return;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify({ type: this.type, code: this.code, seats: this.game.s.seats.length, jwk: this.jwk, game: this.game.serialize() })); } catch {}
  }
  /** Ends the room for everyone. */
  close() {
    if (this.over) return;
    for (const s of [...this.socks]) this.error(s, 'closed', 'The host closed the room.');
    this.over = true;
    timers.clear(this.timer); timers.stop(this.sweeper); clearTimeout(this.saving); timers.clear(this.soon);
    document.removeEventListener('visibilitychange', this.onwake);
    for (const [e, f] of [['pageshow', this.onwake], ['online', this.onwake], ['pagehide', this.onhide]]) removeEventListener(e, f);
    try { localStorage.removeItem(SAVE_KEY); } catch {}
    setTimeout(() => { for (const l of this.links) { timers.clear(l.timer); l.mqtt.close(); } }, 600);
  }
}
