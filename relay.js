// Phones cannot reach each other directly, so everyone dials out to public MQTT relays
// and meets on a topic derived from the room code. Every visit does an ECDH handshake with
// the browser that deals, then AES-GCM with counters, so a relay cannot read or alter a game.
const enc = new TextEncoder(), dec = new TextDecoder();

/** The dealing browser swaps these for timers that keep running in a background tab. */
export const timers = {
  set: (f, ms) => setTimeout(f, ms), clear: (t) => clearTimeout(t),
  every: (f, ms) => setInterval(f, ms), stop: (t) => clearInterval(t),
};

export const topicOf = async (code) =>
  'bj2/' + hex(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode('blackjack room ' + code)))).slice(0, 32);

// The first one is used whenever it answers. The second drops messages when many come at once, so
// it only steps in when the first is out of reach.
export const BROKERS = [
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://broker.emqx.io:8084/mqtt',
];
const SECOND_AFTER = 1500, SECOND_LATE = 4500;   // out of reach, or in reach but no dealer there

export const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
export const random = n => crypto.getRandomValues(new Uint8Array(n));
export const hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
export const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

/** Just enough MQTT 3.1.1 for QoS 0 publish and subscribe. */
export class Mqtt {
  constructor(url, { topics = [], onready, onmessage, onclose } = {}) {
    this.url = url; this.ready = false; this.closed = false; this.onclose = onclose; this.onmessage = onmessage;
    this.buf = new Uint8Array(0);
    this.limit = setTimeout(() => { if (!this.ready) this.close(); }, 10000);
    const ws = this.ws = new WebSocket(url, 'mqtt');
    ws.binaryType = 'arraybuffer';
    const str = s => { const b = enc.encode(s); return join([b.length >> 8, b.length & 255], b); };
    this.str = str;
    ws.onopen = () => this.#packet(0x10, str('MQTT'), [4, 2, 0, 30], str('bj' + hex(random(10))));
    ws.onclose = ws.onerror = () => this.close();
    ws.onmessage = ev => {
      this.last = Date.now();
      this.buf = join(this.buf, new Uint8Array(ev.data));
      for (;;) {
        let len = 0, mul = 1, i = 1, b;
        do { if (i >= this.buf.length) return; b = this.buf[i++]; len += (b & 127) * mul; mul *= 128; } while (b & 128 && i < 5);
        if (this.buf.length < i + len) return;
        const type = this.buf[0] >> 4, body = this.buf.slice(i, i + len);
        this.buf = this.buf.slice(i + len);
        if (type === 2) {
          if (body[1] !== 0) return this.close();
          this.#packet(0x82, [0, 1], ...topics.flatMap(t => [str(t), [0]]));
        } else if (type === 9 && this.ready) {
          this.onsubscribed?.();
        } else if (type === 9) {
          this.ready = true;
          this.beat = timers.every(() => {
            if (Date.now() - this.last > 12000) return this.close();
            this.#packet(0xc0);
          }, 5000);
          onready?.();
        } else if (type === 3) {
          const n = body[0] << 8 | body[1];
          this.onmessage?.(dec.decode(body.subarray(2, 2 + n)), body.slice(2 + n));
        }
      }
    };
  }
  #packet(head, ...parts) {
    if (this.ws.readyState !== 1) return;
    const body = join(...parts), len = [];
    let n = body.length;
    do { len.push((n % 128) | (n > 127 ? 128 : 0)); n = Math.floor(n / 128); } while (n);
    this.ws.send(join([head], len, body));
  }
  subscribe(topic) { this.#packet(0x82, [0, 2], this.str(topic), [0]); }
  publish(topic, payload) { this.#packet(0x30, this.str(topic), payload); }
  close() {
    if (this.closed) return;
    this.closed = true; this.ready = false;
    timers.stop(this.beat);
    clearTimeout(this.limit);
    try { this.ws.close(); } catch {}
    this.onclose?.();
  }
}

/** Encrypts one direction and opens the other; counters must always increase. */
export class Sealer {
  static async create(shared, salt, client) {
    const base = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
    const key = info => crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(info) },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const [up, down] = await Promise.all([key('up'), key('down')]);
    return Object.assign(new Sealer(), { out: client ? up : down, in: client ? down : up, sent: 0, seen: 0, tail: Promise.resolve() });
  }
  #iv(n) { const b = new Uint8Array(12); new DataView(b.buffer).setUint32(8, n); return b; }
  async seal(kind, text = '') {
    const n = ++this.sent, iv = this.#iv(n);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new Uint8Array([kind]) }, this.out, enc.encode(text));
    return join([kind], iv.subarray(8), new Uint8Array(ct));
  }
  /** Returns the text, or null when forged, replayed or damaged. */
  async open(frame) {
    if (frame.length < 21) return null;
    const n = new DataView(frame.buffer, frame.byteOffset).getUint32(1);
    if (n <= this.seen) return null;
    try {
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: this.#iv(n), additionalData: frame.subarray(0, 1) }, this.in, frame.subarray(5));
      if (n <= this.seen) return null;
      if (n !== this.seen + 1) this.gap = true; // a message was lost: the player asks for a fresh state
      this.seen = n;
      return dec.decode(pt);
    } catch { return null; }
  }
  /** Runs jobs strictly one after another, so frames keep their order. */
  queue(job) { return (this.tail = this.tail.then(job).catch(() => {})); }
}

// ALIVE is a plain nudge: the dealer's page went away or does not know this visit. Nobody has to believe
// it: the player asks the dealer, and only silence means a new visit.
export const OPEN = 1, DATA = 2, BYE = 3, ALIVE = 4;

// The relays can be slow to let somebody in, so when only the dealer's page went away the open line
// is kept for the next visit.
let kept = null;
function keep(m) {
  kept?.close();
  kept = m;
  m.onmessage = null;
  m.onclose = () => { if (kept === m) kept = null; };
  setTimeout(() => { if (kept === m) m.close(); }, 10000);
}

/** Browser side: looks and behaves like a WebSocket. */
export class RelaySocket {
  constructor() { this.readyState = 0; this.onopen = this.onmessage = this.onclose = this.onerror = null; }

  /**
   * Asks for a room through every relay at once; resolves with the first dealer that answers, or null.
   * With `pin` (the dealer's key from last time) that dealer is preferred; another one is returned
   * only after the wait, marked `stranger`, so a seat token is never shown to it.
   */
  static async find(code, { pin = null, ms = 6000 } = {}) {
    const topic = await topicOf(code);
    return new Promise(done => {
      let other = null, over = false;
      const finish = s => {
        over = true;
        clearTimeout(timer); clearTimeout(second); clearTimeout(late);
        for (const t of tries) if (t !== s) t.close();
        done(s);
      };
      const timer = setTimeout(() => finish(other), ms);
      const line = kept?.ready ? kept : null;
      kept = null;
      const tries = [], dial = url => tries.some((t) => t.url === url) || tries.push(new RelaySocket().#dial(url, line?.url === url ? line : null, topic, s => {
        if (over) return s.close();
        if (!pin || s.key === pin) return finish(s);
        s.stranger = true;
        other ??= s;
      }));
      if (line) dial(line.url);
      dial(BROKERS[0]);
      const others = () => { BROKERS.forEach(dial); };
      const second = setTimeout(() => { if (!tries.some((t) => t.mqtt?.ready)) others(); }, SECOND_AFTER), late = setTimeout(others, SECOND_LATE);
    });
  }

  #dial(url, line, topic, won) {
    this.url = url;
    const cid = random(16), up = topic + '/up';
    this.up = up; this.cid = cid;
    (async () => {
      const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
      const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
      if (this.readyState > 1) return line?.close();
      const hello = () => this.mqtt.publish(up, join([OPEN], cid, pub));
      let opening = null;
      const down = topic + '/d/' + hex(cid), use = {
        onready: () => { hello(); this.again = setInterval(hello, 700); },
        onclose: () => this.#end(),
        onmessage: (to, f) => {
          if (to !== down) return;
          if (f[0] === OPEN && !opening) {
            opening = (async () => {
              const theirs = f.slice(1, 66);
              const server = await crypto.subtle.importKey('raw', theirs, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
              const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: server }, pair.privateKey, 256);
              const sealer = await Sealer.create(shared, join(cid, f.subarray(66, 82)), true);
              if (await sealer.open(f.subarray(82)) !== 'ok') { opening = null; return; }
              this.key = hex(theirs);
              clearInterval(this.again);
              this.sealer = sealer;
              if (this.readyState > 1) return;
              won(this);
            })().catch(() => { opening = null; });
          } else if (f[0] === ALIVE) {
            if (this.readyState !== 1 || this.doubt) return;
            this.send('{"t":"ping"}');
            this.doubt = setTimeout(() => this.#lost(true), 1000);
          } else if (this.sealer && f[0] !== OPEN) {
            this.sealer.queue(async () => {
              const text = await this.sealer.open(f);
              if (text === null || this.readyState > 1) return;
              clearTimeout(this.doubt); this.doubt = 0;
              if (f[0] === BYE) this.#lost();
              else {
                this.onmessage?.({ data: text });
                if (this.sealer.gap && Date.now() - (this.asked || 0) > 500) { this.sealer.gap = false; this.asked = Date.now(); this.send('{"t":"sync"}'); }
              }
            });
          }
        },
      };
      if (line?.ready) {
        this.mqtt = line;
        line.onclose = use.onclose; line.onmessage = use.onmessage;
        line.onsubscribed = () => { line.onsubscribed = null; use.onready(); };
        line.subscribe(down);
      } else this.mqtt = new Mqtt(url, { topics: [down], ...use });
    })().catch(() => this.#end());
    return this;
  }

  /** Called once handlers are attached. */
  start() { queueMicrotask(() => { if (this.readyState === 0) { this.readyState = 1; this.onopen?.(); } }); return this; }

  #put(kind, text) {
    return this.sealer.queue(async () => this.mqtt.publish(this.up, join([kind], this.cid, await this.sealer.seal(kind, text))));
  }
  send(text) { if (this.readyState === 1) this.#put(DATA, text); }
  close() {
    if (this.readyState > 1) return;
    const m = this.mqtt;
    if (this.sealer && m?.ready) this.#put(BYE, '').then(() => setTimeout(() => m.close(), 50));
    else m?.close();
    this.#end();
  }
  #lost(again = false) { const m = this.mqtt; this.#end(); if (again && m.ready) keep(m); else m.close(); }
  #end() {
    clearInterval(this.again); clearTimeout(this.doubt);
    if (this.readyState === 3) return;
    const was = this.readyState;
    this.readyState = 3;
    if (was === 1) this.onclose?.();
  }
}
