// The shared round for games where everyone bets at once: betting, then one result for all, then pay.
// Seats, reconnecting, restarting and coming back after going broke are the blackjack engine's own.
import { Game, fail, MIN_BET, CHIP_VALUES, respawnChips, MAX_SEATS } from './engine.js?v=a1e1151e44';

const RESULTS_MS = 6500, WIN_MS = 12000, MAX_BETS = 60, MAX_HISTORY = 10;

/**
 * A game extends this with: get type, get playPhase, get playMs, _valid(key), _roll() (decides and
 * describes the result), _pays(key, amount, player) (what comes back, stake included), _summary() (for the
 * history) and optionally _prepare() (set up before betting) and _extra() (more fields for the view).
 */
export class Party extends Game {
  _prepare() {}
  _extra() { return {}; }
  _seatExtra() { return {}; }
  /** Whether the game's own part of a saved room can be played on. */
  _sane() { return true; }

  bet() { return fail('bad_request', 'Unknown message.'); }

  /** Replaces the player's whole slip: { key: amount }. */
  bets(seat, slip) {
    const a = this._betting(seat);
    if (!a.ok) return a;
    const p = a.p;
    if (p.locked) return fail('locked', 'Your bets are locked in.');
    if (!slip || typeof slip !== 'object' || Array.isArray(slip)) return fail('bad_amount', 'That is not a valid bet.');
    const keys = Object.keys(slip), clean = {};
    if (keys.length > MAX_BETS) return fail('bad_amount', 'Too many bets.');
    let sum = 0;
    for (const k of keys) {
      const n = slip[k];
      if (!this._valid(k) || !Number.isSafeInteger(n) || n < 0) return fail('bad_amount', 'That is not a valid bet.');
      if (n === 0) continue;
      if (n < MIN_BET) return fail('min_bet', 'The minimum bet is $' + MIN_BET + '.');
      clean[k] = n;
      sum += n;
    }
    if (sum > p.chips + p.bet) return fail('cant_afford', 'You do not have that many chips.');
    p.chips += p.bet - sum;
    p.bet = sum;
    p.bets = clean;
    this._emit({ e: 'bets', seat, amount: sum });
    return { ok: true };
  }

  _newGame() {
    for (const p of this.s.seats) if (p) p.lastBets = {};
    super._newGame();
  }

  _startBetting() {
    const s = this.s;
    s.winners = null;
    for (let i = 0; i < s.seats.length; i++) {
      const p = s.seats[i];
      if (!p) continue;
      if (p.leaving) { this._free(p); continue; }
      Object.assign(p, { bet: 0, bets: {}, wins: null, locked: false, inRound: false, roundNet: null });
    }
    s.play = null;
    s.step = null;
    this._setDeadline(null);
    if (s.seats.every((p) => !p)) { s.phase = 'lobby'; s.hostSeat = null; return; }
    s.phase = 'betting';
    s.round++;
    this._prepare();
    this._emit({ e: 'betting', round: s.round });
    this._settleState();
  }

  _checkBetting() {
    const s = this.s, now = this.clock(), seated = s.seats.filter(Boolean);
    if (!seated.length) { s.phase = 'lobby'; this._setDeadline(null); return; }
    this._revive(seated);
    const present = seated.filter((p) => !p.gone);
    if (!seated.some((p) => p.connected)) {
      if (!present.length || (s.deadline !== null && now >= s.deadline)) this._setDeadline(null);
      return;
    }
    if (s.deadline === null) this._setDeadline(this.betMs);
    if (!present.every((p) => p.locked) && now < s.deadline) return;

    const inBet = seated.filter((p) => p.bet > 0 && (p.locked || p.connected));
    for (const p of seated) if (!inBet.includes(p)) { p.chips += p.bet; p.bet = 0; p.bets = {}; }
    if (!inBet.length) {
      if (seated.some((p) => p.locked)) { this._startBetting(); return; }
      this._setDeadline(this.betMs); // nobody answered: keep waiting
      return;
    }
    for (const p of inBet) Object.assign(p, { inRound: true, locked: true, lastBet: p.bet, lastBets: { ...p.bets } });
    s.phase = this.playPhase;
    s.play = { ...this._roll(), startAt: now, duration: Math.round(this.playMs * this.pace) };
    this._emit({ e: this.playPhase });
    this._wait('settle', this.playMs);
  }

  _settle() {
    const s = this.s, results = [];
    for (const p of s.seats) {
      if (!p?.inRound) continue;
      let back = 0;
      p.wins = {};
      for (const [k, n] of Object.entries(p.bets)) {
        const pay = this._pays(k, n, p);
        if (pay > 0) p.wins[k] = pay;
        back += pay;
      }
      p.chips += back;
      p.roundNet = back - p.bet;
      results.push({ seat: p.seat, name: p.name, bet: p.bet, net: p.roundNet, chips: p.chips });
    }
    s.phase = 'results';
    s.history.unshift({ round: s.round, ...this._summary(), players: results });
    s.history.length = Math.min(s.history.length, MAX_HISTORY);
    this._emit({ e: 'settle', results: results.map(({ seat, net }) => ({ seat, net })) });
    const top = Math.max(...s.seats.map((p) => (p && !p.leaving ? p.chips : 0)));
    if (top >= this.target) {
      s.winners = s.seats.filter((p) => p && !p.leaving && p.chips === top).map((p) => ({ seat: p.seat, name: p.name, chips: p.chips }));
      this._emit({ e: 'win', winners: structuredClone(s.winners) });
      this._wait('newGame', WIN_MS);
    } else this._wait('newRound', RESULTS_MS);
  }

  _actions(p) {
    const s = this.s, host = s.hostSeat === p.seat;
    if (!p.connected) return [];
    if (s.phase === 'lobby') return host ? ['start'] : [];
    const out = s.phase === 'betting' ? (p.locked ? ['unlock'] : ['bet', 'lock']) : [];
    return host ? [...out, 'restart'] : out;
  }

  view(seat = null) {
    const s = this.s, me = this._seat(seat);
    return {
      game: this.type, phase: s.phase, round: s.round, hostSeat: s.hostSeat, now: this.clock(),
      deadline: this.frozen ? null : s.deadline, deadlineTotal: this.frozen ? null : s.deadlineTotal,
      target: this.target, startChips: this.startChips, winners: s.winners ? structuredClone(s.winners) : null,
      minBet: MIN_BET, chipValues: [...CHIP_VALUES],
      seats: s.seats.map((p) => p && {
        seat: p.seat, name: p.name, connected: p.connected, chips: p.chips, out: this._out(p),
        back: respawnChips((p.busts ?? 0) + 1, this.startChips), bet: p.bet, bets: { ...p.bets }, lastBets: { ...p.lastBets },
        wins: p.wins ? { ...p.wins } : null, locked: p.locked, inRound: p.inRound, roundNet: p.roundNet, ...this._seatExtra(p),
      }),
      play: s.play ? structuredClone(s.play) : null,
      history: structuredClone(s.history),
      ...this._extra(),
      you: me && !me.leaving ? { seat: me.seat, isHost: s.hostSeat === me.seat, actions: this._actions(me) } : null,
    };
  }

  _restore(snapshot) {
    const s = structuredClone(snapshot);
    const amount = (n) => Number.isSafeInteger(n) && n >= 0;
    const live = [this.playPhase, 'results'].includes(s?.phase);
    const slip = (p) => {
      const bets = Object.entries(p.bets ?? {});
      return bets.every(([k, n]) => this._valid(k) && amount(n)) && bets.reduce((sum, [, n]) => sum + n, 0) === p.bet;
    };
    const steps = s?.phase === 'results' ? ['newRound', 'newGame'] : ['settle'];
    if (!s || !Array.isArray(s.seats) || s.seats.length < 1 || s.seats.length > MAX_SEATS || !Array.isArray(s.history) || !Array.isArray(s.records)
      || !amount(s.round) || !['lobby', 'betting', this.playPhase, 'results'].includes(s.phase)
      || !s.seats.every((p, i) => p === null || (p?.seat === i && typeof p.name === 'string' && amount(p.chips) && amount(p.bet) && slip(p)))
      || !s.records.every((r) => Array.isArray(r) && typeof r[0] === 'string' && amount(r[1]?.chips))
      || (live ? !s.play || !amount(s.play.startAt) || !steps.includes(s.step?.kind) || !amount(s.step.at) : s.step)
      || !this._sane(s, live)) throw new Error('Unusable snapshot');
    this.s = s;
    for (const p of s.seats) if (p) { p.connected = false; p.goneBy = this.clock() + this.restoreGraceMs; }
    this.frozen = true;
  }
}
