// WebSocket client shared by the phone and the table view.
import { serverOrigin, openSocket, createRoom, closeRoom, needsCreate } from './discover.js?v=a1e1151e44';

const PING_MS = 3000, DEAD_MS = 8000, OPEN_MS = 8000;
const FATAL = new Set(['replaced', 'bad_code', 'locked_out', 'closed']);

/**
 * Events: 'state' {state,events}, 'welcome' {seat,state}, 'joined' {seat,token,state},
 * 'error' {error,msg}, 'created' {code}, 'left', 'status' 'connecting'|'online'|'offline'|'laptop_offline'.
 * 'welcome' and 'joined' are each followed by a 'state' with events: [] so one listener can render everything.
 */
export class Net extends EventTarget {
  constructor({ table = false, game = 'blackjack' } = {}) {
    super();
    this.table = table;
    this.game = game;           // which game this page plays; null: any, only to find out
    this.code = null;
    this.token = null;
    this.status = 'offline';
    this.offset = 0;            // server clock minus this device's clock, in ms
    this.stopped = true;        // true: do not reconnect
    this.ws = null;
    this.fails = 0;
    this.gen = 0;
    this.timer = 0;
    this.lastSeen = 0;
    this.rttOffset = false;
    const wake = () => this.#wake();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
    addEventListener('online', wake);
    addEventListener('pageshow', (e) => { if (e.persisted) wake(); });
    addEventListener('offline', () => { if (!this.stopped) this.#lost(); });
  }

  /** With create, a new room is made first (code '' means any) and then entered like any other. */
  connect(code, token, { create = false, seats = 3 } = {}) {
    this.seats = seats;                          // how many can play in a room made here
    this.creating = create ? 'ask' : null;       // null | 'ask' | 'asked'
    this.known = false;                          // has this room ever answered
    this.code = String(code || '');
    this.token = token || null;
    this.stopped = false;
    this.fails = 0;
    this.#open();
  }

  /** Returns false when it could not be sent; nothing is queued, since a late move would be stale. */
  send(obj) {
    if (this.status !== 'online' || this.ws?.readyState !== 1) return false;
    this.ws.send(JSON.stringify(obj));
    return true;
  }

  close() {
    this.stopped = true;
    this.gen++;
    this.#drop();
    closeRoom();                                 // the dealer leaving ends the room
    this.#status('offline');
  }

  now() { return Date.now() + this.offset; }

  #emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  #status(s) {
    if (this.status === s) return;
    this.status = s;
    this.#emit('status', s);
  }

  #drop() {
    clearTimeout(this.timer);
    clearInterval(this.beat);
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      try { ws.close(); } catch {}
    }
  }

  async #open() {
    const gen = ++this.gen;
    this.#drop();
    if (this.status === 'online' || (this.status === 'offline' && this.fails === 0)) this.#status('connecting');
    let origin = null;
    if (this.creating && needsCreate) {
      let r;
      try { r = await createRoom(this.code, this.game, this.seats); } catch { r = { error: 'create_lost', msg: 'Could not open a room. Try again.' }; }
      if (gen !== this.gen || this.stopped) return;
      if (r.error) return this.#fail(r);
      this.creating = null;
      this.known = true;
      this.code = r.code;
      this.#emit('created', { code: r.code });
    }
    try {
      origin = await Promise.race([
        serverOrigin(this.fails > 0, { code: this.code, token: this.token, table: this.table }),
        new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 12000)),
      ]);
    } catch {}
    if (gen !== this.gen || this.stopped) return;
    if (!origin && !this.known && !this.token && this.fails > 0 && navigator.onLine !== false) return this.#fail({ error: 'bad_code' });
    if (!origin) return this.#lost(navigator.onLine !== false);
    let ws;
    try { ws = openSocket(origin, { code: this.code, table: this.table }); } catch { return this.#lost(); }
    this.ws = ws;
    this.stranger = !!ws.stranger;               // not the dealer who gave us our seat
    this.timer = setTimeout(() => this.#lost(), OPEN_MS);     // covers connect + hello
    ws.onopen = () => {
      this.lastSeen = Date.now();
      if (this.creating) {
        this.creating = 'asked';
        return ws.send(JSON.stringify(this.code ? { t: 'create', code: this.code } : { t: 'create' }));
      }
      this.#hello();
    };
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m && typeof m === 'object') this.#message(m);
    };
    ws.onclose = ws.onerror = () => { if (this.ws === ws) this.#lost(); };
  }

  #hello() {
    const hello = { t: 'hello', code: this.code };
    if (this.token && !this.stranger) hello.token = this.token;
    if (this.table) hello.table = true;
    this.ws.send(JSON.stringify(hello));
  }

  /** Give up for good and say why. */
  #fail(m) {
    this.stopped = true;
    this.creating = null;
    this.gen++;
    this.#drop();
    this.#emit('error', m);
    this.#status('offline');
  }

  #message(m) {
    this.lastSeen = Date.now();
    if (m.state) m.state.history ? this.past = m.state.history : m.state.history = this.past || [];   // left out when unchanged
    if (m.state && typeof m.state.now === 'number') this.#clock(m.state.now, null);
    switch (m.t) {
      case 'created':
        if (!this.creating) break;
        this.creating = null;                    // from here on every reconnect says hello to this room
        this.code = String(m.code);
        this.#emit('created', { code: this.code });
        this.#hello();
        break;
      case 'welcome':
        if ((m.state.game || 'blackjack') !== this.game) {      // the room plays another game: that page takes over
          this.stopped = true;
          this.gen++;
          this.#drop();
          this.#emit('othergame', { game: m.state.game || 'blackjack', code: this.code });
          break;
        }
        clearTimeout(this.timer);
        this.known = true;
        this.fails = 0;
        this.#startBeat();
        this.#status('online');
        this.#emit('welcome', m);
        this.#emit('state', { state: m.state, events: [] });
        break;
      case 'joined':
        this.token = m.token;
        this.#emit('joined', m);
        this.#emit('state', { state: m.state, events: [] });
        break;
      case 'state':
        this.#emit('state', { state: m.state, events: Array.isArray(m.events) ? m.events : [] });
        break;
      case 'pong':
        if (typeof m.now === 'number') this.#clock(m.now, this.pingAt ? Date.now() - this.pingAt : null);
        this.pingAt = 0;
        break;
      case 'left':
        this.token = null;
        this.#emit('left', m);
        break;
      case 'error':
        if (this.creating || FATAL.has(m.error)) this.#fail(m);
        else this.#emit('error', m);
        break;
    }
  }

  #clock(serverNow, rtt) {
    const est = serverNow + (rtt || 0) / 2 - Date.now();
    // A ping round trip is the better estimate; a state message only sets a first guess or corrects a big jump.
    if (rtt !== null) { this.offset = est; this.rttOffset = true; }
    else if (!this.rttOffset || Math.abs(est - this.offset) > 3000) this.offset = est;
  }

  #ping() {
    if (this.ws?.readyState !== 1) return;
    if (!this.pingAt) this.pingAt = Date.now();
    try { this.ws.send('{"t":"ping"}'); } catch {}
  }

  #startBeat() {
    clearInterval(this.beat);
    this.pingAt = 0;
    this.#ping();
    this.beat = setInterval(() => {
      if (Date.now() - this.lastSeen > DEAD_MS) this.#lost();
      else this.#ping();
    }, PING_MS);
  }

  #lost(laptopOff = false) {
    if (this.stopped) return;
    // The room may or may not exist now. Asking again could make a second one, so the player decides.
    if (this.creating === 'asked') return this.#fail({ error: 'create_lost', msg: 'The connection dropped. Try again.' });
    this.gen++;
    this.#drop();
    this.fails++;
    // No address, or an address that keeps failing while this phone has signal, means the laptop is off.
    this.#status(laptopOff || (this.fails >= 5 && navigator.onLine !== false) ? 'laptop_offline' : 'offline');
    const wait = Math.min(8000, 250 * 2 ** Math.min(this.fails - 1, 6)) * (0.75 + Math.random() * 0.5);
    this.timer = setTimeout(() => this.#open(), this.fails === 1 ? 100 : wait);
  }

  #wake() {
    if (this.stopped) return;
    const ws = this.ws;
    if (ws && ws.readyState === 1 && this.status === 'online' && Date.now() - this.lastSeen < DEAD_MS) {
      // Looks alive, but a phone that slept may hold a dead socket: demand an answer quickly.
      const seen = this.lastSeen;
      this.#ping();
      setTimeout(() => { if (this.ws === ws && this.lastSeen === seen) this.#lost(); }, 2500);
      return;
    }
    if (ws && ws.readyState === 0 && this.fails === 0) return;    // first connect already under way
    this.fails = Math.min(this.fails, 1);
    this.#open();
  }
}
