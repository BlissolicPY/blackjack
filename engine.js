// Blackjack rules and table state. No I/O: the server feeds it actions and a clock.
export const randomInt = (n) => {
  const limit = 2 ** 32 - (2 ** 32 % n), box = new Uint32Array(1);
  do crypto.getRandomValues(box); while (box[0] >= limit); // no bias towards any card
  return box[0] % n;
};
const newToken = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\+/g, '-').replace(/\//g, '_');

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['S', 'H', 'D', 'C'];
export const START_CHIPS = 10000;
export const MIN_BET = 50;
export const CHIP_VALUES = [50, 100, 500, 1000, 5000];
const SEATS = 3; // unless the room is made for another number of players
export const MAX_SEATS = 8;
const MAX_HANDS = 4;
const MAX_NAME = 16;
const MAX_HISTORY = 10;
const RESHUFFLE_AT = 0.75;
const DEFAULT_GRACE = 8000;
const RESTORE_GRACE = 20000; // after a server restart phones also have to find the new address
const LATE = 5000; // waking up this late means the machine slept, not that people were slow
const MAX_RECORDS = 50;
const PHASES = ['lobby', 'betting', 'dealing', 'insurance', 'peek', 'playing', 'dealer', 'results'];
// Milliseconds at pace 1.
const T = { card: 420, handDone: 700, peek: 900, reveal: 900, draw: 800, results: 6500, win: 12000 };
const MIN_RESPAWN = 1000;
/** What a player gets back after going broke for the nth time: half as much each time, never under $1,000. */
export const respawnChips = (busts, start = START_CHIPS) => Math.max(MIN_RESPAWN, Math.floor(start / 2 ** busts));
export const TARGET = 30000; // the first player to reach this wins the game

export function buildShoe(decks = 6) {
  const shoe = [];
  for (let d = 0; d < decks; d++) for (const s of SUITS) for (const r of RANKS) shoe.push({ r, s });
  for (let i = shoe.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [shoe[i], shoe[j]] = [shoe[j], shoe[i]];
  }
  return shoe;
}

const cardValue = (c) => (c.r === 'A' ? 11 : c.r === 'J' || c.r === 'Q' || c.r === 'K' ? 10 : Number(c.r));

export function handValue(cards) {
  let total = 0, aces = 0;
  for (const c of cards) {
    total += cardValue(c);
    if (c.r === 'A') aces++;
  }
  while (total > 21 && aces > 0) { total -= 10; aces--; }
  return { total, soft: aces > 0 };
}

const isNatural = (cards) => cards.length === 2 && handValue(cards).total === 21;
export const fail = (error, msg) => ({ ok: false, error, msg });
const copyCard = (c) => ({ r: c.r, s: c.s });
const num = (v, dflt) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : dflt);
const nameKey = (n) => n.normalize('NFKC').toLowerCase();
const newHand = (bet, cards = [], fromSplit = false) =>
  ({ cards, bet, status: 'playing', doubled: false, fromSplit, result: null });

export class Game {
  constructor({ now = Date.now, shoeFactory = buildShoe, pace, betMs, turnMs, insuranceMs, graceMs, snapshot, seats } = {}) {
    this.clock = now;
    this.shoeFactory = shoeFactory;
    this.pace = num(pace, 1);
    this.betMs = num(betMs, 30000);
    this.turnMs = num(turnMs, 30000);
    this.insuranceMs = num(insuranceMs, this.turnMs);
    this.graceMs = num(graceMs, DEFAULT_GRACE);
    this.restoreGraceMs = Math.max(this.graceMs, Math.round(RESTORE_GRACE * Math.min(1, this.graceMs / DEFAULT_GRACE)));
    this.events = [];
    // After a restore every clock is held until the first player is back, so a
    // server restart cannot stand anybody's hand while they reconnect.
    this.frozen = false;
    if (snapshot) this._restore(snapshot);
    else {
      this.s = {
        v: 1, phase: 'lobby', round: 0, hostSeat: null, deadline: null, deadlineTotal: null,
        seats: Array(Number.isInteger(seats) && seats >= 1 && seats <= MAX_SEATS ? seats : SEATS).fill(null), dealer: { cards: [], revealed: false },
        turn: null, seq: 0, shoe: null, pos: 0, deal: [], step: null, history: [],
        records: [], // [name key, {chips, lastBet, firstCard}] of players who left
      };
    }
  }

  /** What everyone starts with, and what wins the game. Another game may set its own. */
  get startChips() { return START_CHIPS; }
  get target() { return TARGET; }

  // ---------- seats ----------

  join(name, seat) {
    if (typeof name !== 'string') return fail('bad_name', 'Enter a name.');
    const clean = [...name.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()]
      .slice(0, MAX_NAME).join('').trim();
    if (!clean) return fail('bad_name', 'Enter a name.');
    const same = this.s.seats.find((p) => p && nameKey(p.name) === nameKey(clean));
    if (same) {
      if (same.connected) return fail('name_taken', 'That name is already at the table.');
      if (!same.leaving && !this._pastGrace(same)) {
        return fail('name_taken', 'That player just lost connection. Wait a few seconds and try again.');
      }
      same.token = newToken();
      same.leaving = false;
      this._online(same);
      return { ok: true, token: same.token, seat: same.seat };
    }
    if (!Number.isInteger(seat) || seat < 0 || seat >= this.s.seats.length) return fail('bad_seat', 'Pick a seat.');
    if (this.s.seats[seat]) return fail('seat_taken', 'That seat is taken.');
    const p = {
      seat, name: clean, token: newToken(),
      connected: false, goneBy: null, gone: false, leaving: false,
      firstCard: null, chips: this.startChips, busts: 0, bet: 0, locked: false, lastBet: 0, inRound: false,
      insurance: 0, insuranceDecided: false, insuranceNet: 0, hands: [], roundNet: null,
    };
    const known = this.s.records.findIndex(([key]) => key === nameKey(clean));
    if (known >= 0) Object.assign(p, this.s.records.splice(known, 1)[0][1]);
    this.s.seats[seat] = p;
    this._emit({ e: 'join', seat, name: clean });
    this._online(p, true);
    return { ok: true, token: p.token, seat };
  }

  resume(token) {
    if (typeof token !== 'string' || !token) return fail('bad_token', 'Please join again.');
    const p = this.s.seats.find((q) => q && q.token === token);
    if (!p) return fail('bad_token', 'Please join again.');
    this._online(p);
    return { ok: true, seat: p.seat };
  }

  disconnect(seat) {
    const p = this._seat(seat);
    if (!p) return fail('not_seated', 'Nobody is in that seat.');
    if (p.connected) {
      p.connected = false;
      p.goneBy = this.clock() + this.graceMs;
      this._emit({ e: 'offline', seat });
      this._settleState();
    }
    return { ok: true };
  }

  leave(seat) {
    const p = this._seat(seat);
    if (!p || p.leaving) return fail('not_seated', 'You are not seated.');
    this._remove(p);
    return { ok: true };
  }

  kick(bySeat, seat) {
    const by = this._active(bySeat);
    if (!by.ok) return by;
    if (this.s.hostSeat !== bySeat) return fail('not_host', 'Only the host can do that.');
    const p = this._seat(seat);
    if (!p || p.leaving) return fail('not_seated', 'Nobody is in that seat.');
    if (p.connected) return fail('still_connected', 'That player is still connected.');
    if (!this._pastGrace(p)) return fail('still_connected', 'That player may be reconnecting. Wait a few seconds and try again.');
    this._remove(p);
    return { ok: true };
  }

  _remove(p) {
    this._emit({ e: 'left', seat: p.seat, name: p.name });
    if (p.inRound && this._midRound()) {
      Object.assign(p, { token: null, connected: false, gone: true, goneBy: null, leaving: true });
    } else {
      this._free(p);
    }
    this._settleState();
  }

  // Empties the seat but remembers the player, so leaving and rejoining does not refill their chips.
  _free(p) {
    const { records } = this.s, key = nameKey(p.name);
    const old = records.findIndex(([k]) => k === key);
    if (old >= 0) records.splice(old, 1);
    // In betting the stake has not been played yet; later on it is already part of the result.
    const chips = p.chips + (this.s.phase === 'betting' ? p.bet : 0);
    // The first card is remembered too, so leaving and rejoining cannot swap it.
    records.push([key, { chips, busts: p.busts ?? 0, lastBet: p.lastBet, firstCard: this.s.phase === 'betting' ? p.firstCard : null }]);
    if (records.length > MAX_RECORDS) records.shift();
    this.s.seats[p.seat] = null;
  }

  _pastGrace(p) { return !p.connected && (p.gone || this.clock() >= p.goneBy); }

  _online(p, silent = false) {
    const was = p.connected;
    Object.assign(p, { connected: true, gone: false, goneBy: null });
    if (this.frozen) this._thaw();
    if (!was && !silent) this._emit({ e: 'online', seat: p.seat });
    this._settleState();
  }

  _seat(seat) { return Number.isInteger(seat) ? this.s.seats[seat] ?? null : null; }

  _active(seat) {
    const p = this._seat(seat);
    if (!p) return fail('not_seated', 'Take a seat first.');
    if (!p.connected) return fail('not_connected', 'You are not connected.');
    return { ok: true, p };
  }

  _midRound() { return !['lobby', 'betting', 'results'].includes(this.s.phase); }

  // ---------- betting ----------

  start(seat) {
    const a = this._active(seat);
    if (!a.ok) return a;
    if (this.s.phase !== 'lobby') return fail('wrong_phase', 'The game has already started.');
    if (this.s.hostSeat !== seat) return fail('not_host', 'Only the host can start the game.');
    this._emit({ e: 'start' });
    this._startBetting();
    return { ok: true };
  }

  _betting(seat) {
    const a = this._active(seat);
    if (a.ok && this.s.phase !== 'betting') return fail('wrong_phase', 'Betting is closed.');
    return a;
  }

  bet(seat, amount) {
    const a = this._betting(seat);
    if (!a.ok) return a;
    const p = a.p;
    if (this._out(p)) return fail('out', 'You are out of chips.');
    if (p.locked) return fail('locked', 'Your bet is locked in.');
    if (!Number.isSafeInteger(amount) || amount < 0) return fail('bad_amount', 'That is not a valid bet.');
    if (amount > 0 && amount < MIN_BET) return fail('min_bet', 'The minimum bet is $' + MIN_BET + '.');
    if (amount > p.chips + p.bet) return fail('cant_afford', 'You do not have that many chips.');
    p.chips += p.bet - amount;
    p.bet = amount;
    this._emit({ e: 'bet', seat, amount });
    return { ok: true };
  }

  lock(seat) {
    const a = this._betting(seat);
    if (!a.ok) return a;
    if (this._out(a.p)) return fail('out', 'You are out of chips.');
    if (a.p.locked) return fail('locked', 'Your bet is already locked in.');
    a.p.locked = true;
    this._emit({ e: 'lock', seat, amount: a.p.bet });
    this._settleState();
    return { ok: true };
  }

  unlock(seat) {
    const a = this._betting(seat);
    if (!a.ok) return a;
    if (!a.p.locked) return fail('not_locked', 'Your bet is not locked.');
    a.p.locked = false;
    return { ok: true };
  }

  /** The host starts the whole game again: everyone back to the starting chips, new shoe, empty history. */
  restart(seat) {
    const a = this._active(seat);
    if (!a.ok) return a;
    const s = this.s;
    if (s.hostSeat !== seat) return fail('not_host', 'Only the host can start the game again.');
    if (s.phase === 'lobby') return fail('wrong_phase', 'The game has not started yet.');
    this._newGame();
    return { ok: true };
  }

  _newGame() {
    const s = this.s;
    for (const p of s.seats) if (p) Object.assign(p, { chips: this.startChips, busts: 0, bet: 0, lastBet: 0 });
    s.records = [];
    s.history = [];
    s.round = 0;
    s.shoe = null;
    this._emit({ e: 'restart' });
    this._startBetting();
  }

  /** A player who cannot cover the minimum bet is out until the next betting phase, which brings them back. */
  _out(p) {
    const { phase } = this.s;
    if (phase === 'betting') return p.chips + p.bet < MIN_BET;
    return (!p.inRound || phase === 'results') && p.chips < MIN_BET;
  }

  _startBetting() {
    const s = this.s;
    s.winners = null;
    for (let i = 0; i < s.seats.length; i++) {
      const p = s.seats[i];
      if (!p) continue;
      if (p.leaving) { this._free(p); continue; }
      Object.assign(p, {
        bet: 0, locked: false, inRound: false, insurance: 0, insuranceDecided: false,
        insuranceNet: 0, hands: [], roundNet: null, firstCard: null,
      });
    }
    for (const [, r] of s.records) r.firstCard = null;
    s.dealer = { cards: [], revealed: false };
    s.turn = null;
    s.step = null;
    this._setDeadline(null);
    if (s.seats.every((p) => !p)) { s.phase = 'lobby'; s.hostSeat = null; return; }
    s.phase = 'betting';
    s.round++;
    if (!s.shoe || s.pos >= s.shoe.length * RESHUFFLE_AT) this._newShoe();
    this._emit({ e: 'betting', round: s.round });
    this._settleState();
  }

  _revive(seated) {
    for (const p of seated) {
      if (!this._out(p)) continue;
      p.busts = (p.busts ?? 0) + 1;
      Object.assign(p, { chips: respawnChips(p.busts, this.startChips), bet: 0, lastBet: 0, locked: false });
      this._emit({ e: 'respawn', seat: p.seat, chips: p.chips });
    }
  }

  _checkBetting() {
    const s = this.s, now = this.clock();
    const seated = s.seats.filter(Boolean);
    if (!seated.length) { s.phase = 'lobby'; this._setDeadline(null); return; }
    this._revive(seated);
    const live = seated.filter((p) => !this._out(p)), present = live.filter((p) => !p.gone);
    if (!live.some((p) => p.connected)) { // everybody is away: wait for them
      if (!present.length || (s.deadline !== null && now >= s.deadline)) this._setDeadline(null);
      return;
    }
    // Everyone sees their first card before choosing a bet.
    for (const p of live) if (p.connected && !p.hands.length) this._firstCard(p);
    if (s.deadline === null) this._setDeadline(this.betMs);
    if (!present.every((p) => p.locked) && now < s.deadline) return;

    const inBet = seated.filter((p) => p.bet >= MIN_BET && (p.locked || p.connected));
    for (const p of seated) {
      if (!inBet.includes(p)) { p.chips += p.bet; p.bet = 0; }
    }
    if (!inBet.length) {
      // Everyone passed on their card: deal new ones. If nobody even answered, keep waiting.
      if (seated.some((p) => p.locked)) { this._startBetting(); return; }
      for (const p of seated) p.locked = false;
      this._setDeadline(this.betMs);
      return;
    }
    for (const p of seated) if (!inBet.includes(p)) p.hands = [];
    for (const p of inBet) {
      p.inRound = true;
      p.locked = true;
      p.lastBet = p.bet;
      if (!p.hands.length) this._firstCard(p);
      p.hands[0].bet = p.bet;
    }
    const order = inBet.map((p) => p.seat);
    s.deal = ['up', ...order, 'hole'];
    s.phase = 'dealing';
    this._wait('deal', T.card);
  }

  // ---------- dealing, insurance, peek ----------

  _newShoe() {
    this.s.shoe = this.shoeFactory().map(copyCard);
    this.s.pos = 0;
    this._emit({ e: 'shuffle' });
  }

  _firstCard(p) {
    if (!this.s.shoe) this._newShoe();
    p.hands = [newHand(0)];
    if (p.firstCard) {
      p.hands[0].cards.push(copyCard(p.firstCard));
      this._emit({ e: 'card', to: 'seat', seat: p.seat, hand: 0, card: copyCard(p.firstCard) });
    } else {
      this._cardTo(p, 0);
      p.firstCard = copyCard(p.hands[0].cards[0]);
    }
  }

  _draw() {
    const s = this.s;
    if (s.pos >= s.shoe.length) {
      // Practically unreachable with 6 decks: shuffle a new shoe without the cards on the table.
      const out = [...s.dealer.cards, ...s.seats.flatMap((p) => (p ? p.hands.flatMap((h) => h.cards) : []))];
      s.shoe = this.shoeFactory().map(copyCard);
      s.pos = 0;
      for (const c of out) {
        const i = s.shoe.findIndex((x) => x.r === c.r && x.s === c.s);
        if (i >= 0 && s.shoe.length > 1) s.shoe.splice(i, 1);
      }
      this._emit({ e: 'shuffle' });
    }
    return s.shoe[s.pos++];
  }

  _cardTo(p, h) {
    const hand = p.hands[h], card = this._draw();
    hand.cards.push(card);
    this._emit({ e: 'card', to: 'seat', seat: p.seat, hand: h, card: copyCard(card) });
    const { total } = handValue(hand.cards);
    if (!hand.fromSplit && isNatural(hand.cards)) hand.status = 'blackjack';
    else if (total > 21) {
      hand.status = 'bust';
      this._emit({ e: 'bust', seat: p.seat, hand: h });
    } else if (total === 21) hand.status = 'stood';
  }

  _stepDeal() {
    const s = this.s, to = s.deal.shift();
    if (to === 'up' || to === 'hole') {
      const card = this._draw();
      s.dealer.cards.push(card);
      this._emit({ e: 'card', to: 'dealer', seat: null, hand: null, card: to === 'up' ? copyCard(card) : { hidden: true } });
    } else this._cardTo(s.seats[to], 0);
    this._wait(s.deal.length ? 'deal' : 'dealt', T.card);
  }

  _insuranceCost(p) { return Math.floor(p.hands[0].bet / 2); }

  _stepDealt() {
    const s = this.s, up = cardValue(s.dealer.cards[0]);
    if (up === 11) {
      for (const p of this._players()) p.insuranceDecided = p.gone || p.chips < this._insuranceCost(p);
      if (this._players().some((p) => !p.insuranceDecided)) {
        s.phase = 'insurance';
        this._emit({ e: 'insurance_offer' });
        this._setDeadline(this.insuranceMs);
        return;
      }
    }
    if (up >= 10) this._startPeek();
    else this._nextTurn();
  }

  insurance(seat, take) {
    const a = this._active(seat);
    if (!a.ok) return a;
    const p = a.p;
    if (this.s.phase !== 'insurance') return fail('wrong_phase', 'Insurance is not on offer.');
    if (typeof take !== 'boolean') return fail('bad_request', 'Choose yes or no.');
    if (!p.inRound || p.insuranceDecided) return fail('not_allowed', 'You have no insurance decision to make.');
    this._decideInsurance(p, take);
    this._settleState();
    return { ok: true };
  }

  _decideInsurance(p, take) {
    const amount = take ? this._insuranceCost(p) : 0;
    p.insuranceDecided = true;
    p.insurance = amount;
    p.chips -= amount;
    this._emit({ e: 'insurance', seat: p.seat, take, amount });
  }

  _checkInsurance() {
    const late = this.clock() >= this.s.deadline;
    for (const p of this._players()) {
      if (!p.insuranceDecided && (late || p.gone)) this._decideInsurance(p, false);
    }
    if (this._players().every((p) => p.insuranceDecided)) this._startPeek();
  }

  _startPeek() {
    this.s.phase = 'peek';
    this._emit({ e: 'peek' });
    this._wait('peek', T.peek);
  }

  _stepPeek() {
    const s = this.s, bj = isNatural(s.dealer.cards);
    if (bj) {
      s.phase = 'dealer';
      this._reveal();
      this._emit({ e: 'dealer_blackjack' });
    } else this._emit({ e: 'no_blackjack' });
    for (const p of this._players()) {
      if (!p.insurance) continue;
      const stake = p.insurance;
      p.insuranceNet = bj ? stake * 2 : -stake;
      if (bj) p.chips += stake * 3;
      p.insurance = 0;
      this._emit({ e: 'insurance_result', seat: p.seat, won: bj, amount: Math.abs(p.insuranceNet) });
    }
    if (bj) this._wait('settle', T.reveal);
    else this._nextTurn();
  }

  // ---------- turns ----------

  _players() { return this.s.seats.filter((p) => p && p.inRound); }

  _nextTurn() {
    const s = this.s;
    for (const p of this._players()) {
      for (let h = 0; h < p.hands.length; h++) {
        if (p.hands[h].status !== 'playing') continue;
        if (p.gone) { this._stand(p, h, true); continue; }
        s.phase = 'playing';
        s.turn = { seat: p.seat, hand: h, seq: 0 };
        this._emit({ e: 'turn', seat: p.seat, hand: h });
        this._armTurn();
        return;
      }
    }
    s.turn = null;
    s.phase = 'dealer';
    this._reveal();
    this._wait('dealer', T.reveal);
  }

  _armTurn() {
    this.s.turn.seq = ++this.s.seq;
    this._setDeadline(this.turnMs);
  }

  _stand(p, h, auto) {
    p.hands[h].status = 'stood';
    this._emit({ e: 'act', seat: p.seat, hand: h, a: 'stand', auto });
  }

  _legal(p) {
    const s = this.s;
    if (s.phase !== 'playing' || s.step || !s.turn || s.turn.seat !== p.seat) return [];
    const hand = p.hands[s.turn.hand], out = ['hit', 'stand'];
    if (hand.cards.length === 2 && p.chips >= hand.bet) {
      out.push('double');
      if (p.hands.length < MAX_HANDS && cardValue(hand.cards[0]) === cardValue(hand.cards[1])) out.push('split');
    }
    return out;
  }

  act(seat, action, seq) {
    const a = this._active(seat);
    if (!a.ok) return a;
    const s = this.s, p = a.p;
    if (s.phase !== 'playing' || !s.turn) return fail('wrong_phase', 'There is nothing to play right now.');
    if (s.turn.seat !== seat) return fail('not_your_turn', 'It is not your turn.');
    if (seq !== s.turn.seq) return fail('stale', 'That move came too late.');
    if (s.step) return fail('wait', 'Wait for the cards.');
    if (!this._legal(p).includes(action)) return fail('not_allowed', 'You cannot do that with this hand.');
    const h = s.turn.hand, hand = p.hands[h];
    if (action === 'stand') this._stand(p, h, false);
    else {
      this._emit({ e: 'act', seat, hand: h, a: action, auto: false });
      if (action === 'split') { this._split(p, h); return { ok: true }; }
      if (action === 'double') {
        p.chips -= hand.bet;
        hand.bet *= 2;
        hand.doubled = true;
      }
      this._cardTo(p, h);
      if (action === 'double' && hand.status === 'playing') hand.status = 'stood';
    }
    this._afterMove(p, h);
    return { ok: true };
  }

  _afterMove(p, h) {
    this._armTurn();
    if (p.hands[h].status !== 'playing') this._wait('next', T.handDone);
  }

  _split(p, h) {
    const hand = p.hands[h];
    p.chips -= hand.bet;
    const moved = hand.cards.pop();
    hand.fromSplit = true;
    p.hands.splice(h + 1, 0, newHand(hand.bet, [moved], true));
    this._emit({ e: 'split', seat: p.seat, hand: h });
    this._armTurn();
    this._wait('split1', T.card);
  }

  _stepSplit(second) {
    const { seat, hand } = this.s.turn, p = this.s.seats[seat], h = hand + (second ? 1 : 0);
    this._cardTo(p, h);
    if (p.hands[h].cards[0].r === 'A') p.hands[h].status = 'stood';
    if (!second) this._wait('split2', T.card);
    else this._afterMove(p, hand);
  }

  _checkTurn() {
    const s = this.s, p = s.seats[s.turn.seat];
    if (!p.gone && this.clock() < s.deadline) return;
    this._stand(p, s.turn.hand, true);
    this._afterMove(p, s.turn.hand);
  }

  // ---------- dealer and settlement ----------

  _reveal() {
    const d = this.s.dealer;
    d.revealed = true;
    this._emit({ e: 'reveal', card: copyCard(d.cards[1]) });
  }

  _stepDealer() {
    const d = this.s.dealer;
    if (this._players().some((p) => p.hands.some((h) => h.status === 'stood'))) {
      const { total } = handValue(d.cards);
      if (total < 17) {
        const card = this._draw();
        d.cards.push(card);
        this._emit({ e: 'card', to: 'dealer', seat: null, hand: null, card: copyCard(card) });
        this._wait('dealer', T.draw);
        return;
      }
      this._emit({ e: 'dealer_done', total, bust: total > 21 });
    }
    this._settle();
  }

  _settle() {
    const s = this.s, dealer = handValue(s.dealer.cards).total, dealerBj = isNatural(s.dealer.cards);
    const results = [], players = [];
    for (const p of this._players()) {
      let net = p.insuranceNet;
      p.hands.forEach((h, i) => {
        const { total } = handValue(h.cards);
        let outcome = 'lose', payout = 0;
        if (h.status === 'bust') outcome = 'bust';
        else if (h.status === 'blackjack') {
          outcome = dealerBj ? 'push' : 'blackjack';
          payout = dealerBj ? h.bet : h.bet + Math.ceil(h.bet * 1.5);
        } else if (dealerBj) outcome = 'lose';
        else if (dealer > 21 || total > dealer) { outcome = 'win'; payout = h.bet * 2; }
        else if (total === dealer) { outcome = 'push'; payout = h.bet; }
        h.result = { outcome, payout, net: payout - h.bet };
        if (h.status === 'playing') h.status = 'stood';
        p.chips += payout;
        net += h.result.net;
        results.push({ seat: p.seat, hand: i, ...h.result });
      });
      p.roundNet = net;
      players.push({
        seat: p.seat, name: p.name, net, insuranceNet: p.insuranceNet,
        hands: p.hands.map((h) => ({
          cards: h.cards.map(copyCard), total: handValue(h.cards).total, bet: h.bet,
          outcome: h.result.outcome, net: h.result.net, doubled: h.doubled,
        })),
      });
    }
    s.history.unshift({
      round: s.round,
      dealer: { cards: s.dealer.cards.map(copyCard), total: dealer, blackjack: dealerBj },
      players,
    });
    s.history.length = Math.min(s.history.length, MAX_HISTORY);
    s.phase = 'results';
    s.turn = null;
    this._emit({ e: 'settle', results });
    const top = Math.max(0, ...players.map(({ seat }) => (s.seats[seat].leaving ? 0 : s.seats[seat].chips)));
    if (top >= this.target) {
      s.winners = this._players().filter((p) => !p.leaving && p.chips === top).map((p) => ({ seat: p.seat, name: p.name, chips: top }));
      this._emit({ e: 'win', winners: structuredClone(s.winners) });
      this._wait('newGame', T.win);
    } else this._wait('newRound', T.results);
  }

  // ---------- clock ----------

  _wait(kind, ms) {
    this._setDeadline(null);
    this.s.step = { kind, at: this.clock() + Math.round(ms * this.pace) };
  }

  _setDeadline(ms) {
    this.s.deadline = ms === null ? null : this.clock() + ms;
    this.s.deadlineTotal = ms;
  }

  // Applies everything that follows from the current time and who is connected.
  _settleState() {
    if (this.frozen) return;
    this._catchUp();
    const s = this.s, now = this.clock();
    for (const p of s.seats) {
      if (p && !p.connected && !p.gone && now >= p.goneBy) p.gone = true;
    }
    const host = this._seat(s.hostSeat);
    if (!host || host.gone) {
      const next = s.seats.find((p) => p && p.connected);
      if (next) {
        s.hostSeat = next.seat;
        this._emit({ e: 'host', seat: next.seat });
      } else if (!host) s.hostSeat = null;
    }
    if (s.step) return;
    if (s.phase === 'betting') this._checkBetting();
    else if (s.phase === 'insurance') this._checkInsurance();
    else if (s.phase === 'playing') this._checkTurn();
  }

  // After the host slept (or stalled) nobody had their time, so everybody gets it again in full.
  _catchUp() {
    const at = this.wakeAt, now = this.clock();
    if (at === null || now - at <= LATE) return;
    if (this.s.step) this.s.step.at = now;
    else if (this.s.deadline !== null) this._setDeadline(this.s.deadlineTotal);
    for (const p of this.s.seats) if (p && !p.connected && !p.gone) p.goneBy = now + this.graceMs;
  }

  // Runs at most one pacing step, so each card gets its own broadcast.
  tick() {
    if (this.frozen) return { ok: true };
    this._catchUp();
    const { step } = this.s;
    if (step && this.clock() >= step.at) {
      this.s.step = null;
      switch (step.kind) {
        case 'deal': this._stepDeal(); break;
        case 'dealt': this._stepDealt(); break;
        case 'peek': this._stepPeek(); break;
        case 'next': this._nextTurn(); break;
        case 'split1': this._stepSplit(false); break;
        case 'split2': this._stepSplit(true); break;
        case 'dealer': this._stepDealer(); break;
        case 'settle': this._settle(); break;
        case 'newRound': this._startBetting(); break;
        case 'newGame': this._newGame(); break;
      }
    }
    this._settleState();
    return { ok: true };
  }

  get wakeAt() {
    if (this.frozen) return null;
    const { step, deadline, seats } = this.s;
    const times = seats.filter((p) => p && !p.connected && !p.gone).map((p) => p.goneBy);
    if (step) times.push(step.at);
    else if (deadline !== null) times.push(deadline);
    return times.length ? Math.min(...times) : null;
  }

  _emit(ev) {
    this.events.push(ev);
    if (this.events.length > 1000) this.events.shift();
  }

  drainEvents() {
    const out = this.events;
    this.events = [];
    return out;
  }

  // ---------- views ----------

  _actions(p) {
    const s = this.s;
    if (!p.connected) return [];
    if (s.phase === 'lobby') return s.hostSeat === p.seat ? ['start'] : [];
    if (s.phase === 'betting') {
      const out = [];
      if (!this._out(p)) {
        if (!p.locked) out.push('bet');
        out.push(p.locked ? 'unlock' : 'lock');
      }
      if (s.hostSeat === p.seat) out.push('restart');
      return out;
    }
    if (s.phase === 'results') return s.hostSeat === p.seat ? ['restart'] : [];
    const again = s.hostSeat === p.seat ? ['restart'] : [];
    if (s.phase === 'insurance') return [...(p.inRound && !p.insuranceDecided ? ['insurance'] : []), ...again];
    return [...this._legal(p), ...again];
  }

  view(seat = null) {
    const s = this.s, d = s.dealer, me = this._seat(seat);
    const shown = d.revealed ? d.cards : d.cards.slice(0, 1);
    const dv = shown.length ? handValue(shown) : { total: null, soft: false };
    return {
      game: 'blackjack', phase: s.phase, round: s.round, hostSeat: s.hostSeat, now: this.clock(),
      deadline: this.frozen ? null : s.deadline, deadlineTotal: this.frozen ? null : s.deadlineTotal,
      target: this.target, startChips: this.startChips, winners: s.winners ? structuredClone(s.winners) : null,
      minBet: MIN_BET, chipValues: [...CHIP_VALUES],
      seats: s.seats.map((p) => p && {
        seat: p.seat, name: p.name, connected: p.connected, chips: p.chips, out: this._out(p), back: respawnChips((p.busts ?? 0) + 1, this.startChips),
        bet: p.bet, locked: p.locked, lastBet: p.lastBet, inRound: p.inRound,
        insurance: p.insurance, insuranceDecided: p.insuranceDecided,
        hands: p.hands.map((h) => ({
          cards: h.cards.map(copyCard), bet: s.phase === 'betting' ? p.bet : h.bet, ...handValue(h.cards), status: h.status,
          doubled: h.doubled, fromSplit: h.fromSplit, result: h.result && { ...h.result },
        })),
        roundNet: p.roundNet,
      }),
      dealer: {
        cards: d.cards.map((c, i) => (i === 1 && !d.revealed ? { hidden: true } : copyCard(c))),
        total: dv.total, soft: dv.soft, blackjack: d.revealed && isNatural(d.cards),
      },
      turn: s.turn && { ...s.turn },
      shoe: { remaining: s.shoe ? s.shoe.length - s.pos : 312, total: s.shoe ? s.shoe.length : 312 },
      history: structuredClone(s.history),
      you: me && !me.leaving ? { seat: me.seat, isHost: s.hostSeat === me.seat, actions: this._actions(me) } : null,
    };
  }

  // ---------- persistence ----------

  serialize() { return structuredClone(this.s); }

  _restore(snapshot) {
    const s = structuredClone(snapshot);
    if (!s || s.v !== 1 || !Array.isArray(s.seats) || s.seats.length < 1 || s.seats.length > MAX_SEATS || !Array.isArray(s.history)
      || !Array.isArray(s.dealer?.cards) || !PHASES.includes(s.phase)) throw new Error('Unusable snapshot');
    s.records ??= [];
    const player = (p) => typeof p.name === 'string' && Number.isSafeInteger(p.chips) && Number.isSafeInteger(p.bet)
      && Array.isArray(p.hands) && p.hands.every((h) => Array.isArray(h.cards) && Number.isSafeInteger(h.bet));
    const live = !['lobby', 'betting'].includes(s.phase);
    if (!Array.isArray(s.records) || !Array.isArray(s.deal) || !Number.isInteger(s.pos) || !Number.isInteger(s.seq)
      || !Number.isInteger(s.round) || !s.seats.every((p, i) => p === null || (p?.seat === i && player(p)))
      || (live && (!Array.isArray(s.shoe) || (!s.step && s.deadline === null)))
      || (s.phase === 'playing' && !s.seats[s.turn?.seat]?.hands[s.turn.hand])) throw new Error('Unusable snapshot');
    this.s = s;
    for (const p of s.seats) {
      if (!p) continue;
      p.connected = false;
      p.goneBy = this.clock() + this.restoreGraceMs;
    }
    this.frozen = true;
  }

  _thaw() {
    this.frozen = false;
    const now = this.clock();
    for (const p of this.s.seats) if (p && !p.connected && !p.gone) p.goneBy = now + this.restoreGraceMs;
    if (this.s.step) this.s.step.at = Math.max(now, this.s.step.at); // a spin or race still gets its full time
    if (this.s.deadline !== null) this._setDeadline(this.s.deadlineTotal);
  }
}
