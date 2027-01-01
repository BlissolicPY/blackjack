// Krillion: everyone answers the same questions, and the less obvious a right answer is, the longer its
// odds and the more points it earns. The best score of the round takes the pot.
import { Party } from './party.js?v=a1e1151e44';
import { fail, randomInt } from './engine.js?v=a1e1151e44';
import a from './krillion-bank-a.js?v=a1e1151e44';
import b from './krillion-bank-b.js?v=a1e1151e44';
import c from './krillion-bank-c.js?v=a1e1151e44';
import d from './krillion-bank-d.js?v=a1e1151e44';
import big from './krillion-big.js?v=a1e1151e44';
import { QUESTIONS, ASK_MS, REVEAL_MS, FINAL_MS, ALL_IN_MS, TIERS, SOLO, score } from './krillion-rules.js?v=a1e1151e44';
import { plain, typos } from './krillion-match.js?v=a1e1151e44';
export * from './krillion-rules.js?v=a1e1151e44';
export { plain, typos };

/** The least time left on an open question after the host was away, and how late a clock may be before that counts. */
const AGAIN_MS = 15000, LATE_MS = 3000;
/** Closed sets, written and checked by hand, and open ones with thousands of answers. */
export const BANK = [...a, ...b, ...c, ...d], BIG = big;
const OPEN = 2;                                                   // open questions in every round

const byId = new Map([...BANK, ...BIG].map((q) => [q.id, q])), indexes = new Map();
function indexOf(q) {
  let m = indexes.get(q.id);
  if (!m) {
    m = new Map();
    q.a.forEach((tier, t) => tier.forEach((s) => { const all = s.split('|'); for (const n of all) { const k = plain(n); if (!m.has(k)) m.set(k, { a: all[0], tier: t }); } }));
    indexes.set(q.id, m);
  }
  return m;
}
const numeric = (q) => { const all = q.a.flat(); return all.filter((s) => /^\d+$/.test(s.split('|')[0])).length * 2 > all.length; };
/** The answer a text stands for, {a, tier}, or null. Small typos in longer words are forgiven. */
export function judge(q, text) {
  const m = indexOf(q), t = plain(text);
  if (!t) return null;
  if (m.has(t)) return m.get(t);
  // Another number, or a real thing the question names as a near miss, is a wrong answer and not a typo.
  if (t.length < 5 || /\d/.test(t) || numeric(q) || q.not?.some((n) => plain(n) === t)) return null;
  let near = new Map(), least = 9;
  for (const [n, hit] of m) {
    const most = n.length >= 10 ? 2 : n.length >= 5 ? 1 : 0;
    if (!most || n[0] !== t[0] || /\d/.test(n) || Math.abs(n.length - t.length) > most) continue;
    const d = typos(t, n);
    if (d > most || d > least) continue;
    if (d < least) near = new Map();
    least = d;
    near.set(hit.a, hit);
  }
  return near.size === 1 ? [...near.values()][0] : null;      // could be two answers: neither
}

/** Up to two answers a text that was not accepted may have meant, for the player to confirm. */
export function suggest(q, text) {
  const t = plain(text);
  if (t.length < 4 || /\d/.test(t) || numeric(q) || q.not?.some((n) => plain(n) === t)) return [];
  const most = Math.min(3, Math.floor(t.length / 3)), near = new Map();
  for (const [n, hit] of indexOf(q)) {
    if (/\d/.test(n) || Math.abs(n.length - t.length) > most) continue;
    const d = typos(t, n);
    if (d <= most && d < (near.get(hit.a) ?? 9)) near.set(hit.a, d);
  }
  const least = Math.min(...near.values());                        // the list runs from well known to obscure, so ties go to the known one
  return [...near].filter(([, d]) => d === least).slice(0, 2).map(([name]) => name);
}

export const soloRate = (points) => SOLO.find((s) => points >= s.from)?.x ?? 0;
/**
 * Who gets what: [{seat, bet, points}] to {seat: amount}. Nobody can win more from another player than
 * they staked themselves, so different stakes stay fair; equal best scores share.
 */
export function split(players) {
  const out = Object.fromEntries(players.map((p) => [p.seat, 0]));
  if (players.length === 1) { const [p] = players; out[p.seat] = Math.floor(p.bet * soloRate(p.points)); return out; }
  let below = 0;
  for (const level of [...new Set(players.map((p) => p.bet))].sort((x, y) => x - y)) {
    const inIt = players.filter((p) => p.bet >= level), pot = (level - below) * inIt.length, top = Math.max(...inIt.map((p) => p.points));
    const won = inIt.filter((p) => p.points === top), share = Math.floor(pot / won.length);
    won.forEach((p, i) => { out[p.seat] += share + (i < pot - share * won.length ? 1 : 0); });
    below = level;
  }
  return out;
}

export class Game extends Party {
  get type() { return 'krillion'; }
  get startChips() { return 5000; }
  /** No finish line: rounds go on for as long as people want to play. */
  get target() { return Infinity; }
  get playPhase() { return 'asking'; }
  get playMs() { return ASK_MS; }
  _valid(key) { return key === 'stake'; }
  _prepare() { for (const p of this.s.seats) if (p) Object.assign(p, { got: [], miss: null }); }

  _roll() {
    const s = this.s, ids = [...this._draw(BIG, OPEN), ...this._draw(BANK, QUESTIONS - OPEN)];
    for (let i = ids.length - 1; i > 0; i--) { const j = randomInt(i + 1); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    for (const p of s.seats) if (p?.inRound) Object.assign(p, { got: Array(QUESTIONS).fill(null), miss: null });
    return { ids, n: 0, stage: 'ask' };
  }
  /** Questions that were not asked yet; once a pile runs out it is shuffled again, without the latest ones. */
  _draw(pile, n) {
    const s = this.s, mine = new Set(pile.map((q) => q.id));
    s.used ??= [];
    if (pile.length - s.used.filter((id) => mine.has(id)).length < n) { const late = s.used.filter((id) => mine.has(id)).slice(-n * 2); s.used = s.used.filter((id) => !mine.has(id) || late.includes(id)); }
    const free = [...mine].filter((id) => !s.used.includes(id)), out = [];
    while (out.length < n) out.push(...free.splice(randomInt(free.length), 1));
    s.used.push(...out);
    return out;
  }
  _wait(kind, ms) { super._wait(kind, kind === 'newRound' ? FINAL_MS : ms); }

  /** Everyone still here has answered: no need to sit out the clock. */
  _settleState() {
    super._settleState();                                         // first: this is what notices who is gone
    const { play, step, seats } = this.s;
    if (!this.frozen && this._open() && step) {
      const here = seats.filter((p) => p?.inRound && !p.leaving && !p.gone);
      if (here.length && here.every((p) => p.got[play.n])) step.at = Math.min(step.at, this.clock() + Math.round(ALL_IN_MS * this.pace));
    }
  }
  _open() { return this.s.phase === 'asking' && this.s.play.stage === 'ask'; }
  _again() { const { step } = this.s; step.at = Math.max(step.at, this.clock() + Math.round(AGAIN_MS * this.pace)); }
  /** The host is back after a refresh. The others still have to reconnect, so an open question stays open. */
  _thaw() {
    super._thaw();
    if (this._open() && this.s.step) this._again();
  }
  /** The host's device slept. Other games jump to the result; here people were still answering. */
  _catchUp() {
    if (!this._open() || !this.s.step) return super._catchUp();
    const at = this.wakeAt, now = this.clock();
    if (at === null || now - at <= LATE_MS) return;
    if (now - this.s.step.at > LATE_MS) this._again();
    for (const p of this.s.seats) if (p && !p.connected && !p.gone) p.goneBy = now + this.graceMs;
  }

  answer(seat, text) {
    const x = this._active(seat);
    if (!x.ok) return x;
    const { phase, play } = this.s, p = x.p;
    if (phase !== 'asking' || play.stage !== 'ask' || !p.inRound || p.got[play.n]) return fail('stale', 'Answers are closed.');
    if (typeof text !== 'string' || !text.trim() || text.length > 60) return fail('bad_request', 'Type an answer first.');
    const q = byId.get(play.ids[play.n]), hit = judge(q, text);
    if (!hit) {
      p.miss = { text: text.trim(), n: (p.miss?.n || 0) + 1, near: suggest(q, text) };
      this._emit({ e: 'miss', seat });
      return { ok: true };
    }
    p.got[play.n] = { a: hit.a, tier: hit.tier, pts: 0, shared: false };
    p.miss = null;
    this._emit({ e: 'answer', seat });
    this._settleState();
    return { ok: true };
  }

  /** One clock for the round: question, reveal, next question, and after the last reveal the pay-out. */
  _settle() {
    const { play, seats } = this.s, going = seats.filter((p) => p?.inRound);
    if (play.stage === 'ask') {
      const same = {};
      for (const p of going) { const g = p.got[play.n]; if (g) same[g.a] = (same[g.a] || 0) + 1; }
      for (const p of going) {
        const g = p.got[play.n];
        if (g) { g.shared = same[g.a] > 1; g.pts = TIERS[g.tier].points / (g.shared ? 2 : 1); }
        p.miss = null;
      }
      play.stage = 'reveal';
      this._emit({ e: 'reveal' });
      return this._wait('settle', REVEAL_MS);
    }
    if (play.n + 1 < play.ids.length) {
      play.n++;
      play.stage = 'ask';
      this._emit({ e: 'question' });
      return this._wait('settle', ASK_MS);
    }
    super._settle();
    // The final table is kept apart from the seats, so it stays right when somebody leaves.
    play.table = going.map((p) => ({ seat: p.seat, name: p.name, points: score(p.got), net: p.roundNet, got: p.got.map((g) => g && { ...g }) }));
  }
  _split() { return split(this.s.seats.filter((p) => p?.inRound).map((p) => ({ seat: p.seat, bet: p.bet, points: score(p.got) }))); }
  _pays(key, amount, p) { return this._split()[p.seat]; }
  _summary() {
    const going = this.s.seats.filter((p) => p?.inRound), top = Math.max(...going.map((p) => score(p.got)));
    return { best: { names: going.filter((p) => score(p.got) === top).map((p) => p.name), points: top } };
  }

  _actions(p) {
    const out = super._actions(p), { phase, play } = this.s;
    return p.connected && phase === 'asking' && play.stage === 'ask' && p.inRound && !p.got[play.n] ? ['answer', ...out] : out;
  }
  _seatExtra(p) {
    const { phase, play } = this.s, got = p.got || [];
    // Until the reveal the others only learn that an answer is in.
    return { got: got.map((g, i) => (g && phase === 'asking' && play.stage === 'ask' && i === play.n ? { in: true } : g && { ...g })), points: score(got) };
  }
  view(seat = null) {
    const v = super.view(seat), { play, step, phase } = this.s, p = this._seat(seat);
    if (!play) return v;
    const q = byId.get(play.ids[play.n]), open = play.stage === 'ask';
    v.play = { startAt: play.startAt, n: play.n, count: play.ids.length, stage: phase === 'results' ? 'done' : play.stage, topic: q.topic, q: q.q };
    if (play.table) v.play.table = structuredClone(play.table);
    if (!open) {
      const said = new Set(this.s.seats.map((x) => x?.got?.[play.n]?.a)), left = [];
      for (let t = 4; t >= 0 && left.length < 3; t--) { const name = q.a[t].map((x) => x.split('|')[0]).find((x) => !said.has(x)); if (name) left.push({ a: name, tier: t }); }
      v.play.missed = left;
    }
    if (phase === 'asking' && !this.frozen && step) {
      v.deadline = step.at;
      v.deadlineTotal = Math.round((open ? ASK_MS : REVEAL_MS) * this.pace);
    }
    if (v.you && open && phase === 'asking') { v.you.answer = p.got?.[play.n]?.a ?? null; v.you.miss = p.miss ? { ...p.miss } : null; }
    return v;
  }
  _sane(s, live) {
    if (s.used !== undefined && !(Array.isArray(s.used) && s.used.every((id) => typeof id === 'string'))) return false;
    if (!live) return true;
    const { ids, n, stage } = s.play;
    if (!Array.isArray(ids) || ids.length !== QUESTIONS || !ids.every((id) => byId.has(id)) || !Number.isInteger(n) || n < 0 || n >= QUESTIONS || !['ask', 'reveal'].includes(stage)) return false;
    const good = (g) => g === null || (typeof g?.a === 'string' && Object.hasOwn(TIERS, g.tier) && [0, 1, 2].some((k) => g.pts === (k ? TIERS[g.tier].points / k : 0)));
    return s.seats.every((p) => !p?.inRound || (Array.isArray(p.got) && p.got.length === QUESTIONS && p.got.every(good)));
  }
}
