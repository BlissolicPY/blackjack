import { Net } from './net.js?v=a1e1151e44';
import { cardEl, flip } from './cards.js?v=a1e1151e44';
import { stackEl } from './chips.js?v=a1e1151e44';
import { play, unlock, isMuted, setMuted } from './sound.js?v=a1e1151e44';
import { say } from './speech.js?v=a1e1151e44';

const $ = s => document.querySelector(s);
const el = (cls, tag = 'div') => { const e = document.createElement(tag); if (cls) e.className = cls; return e; };
const text = (e, t) => { if (e.textContent !== t) e.textContent = t; };
const money = n => '$' + Math.abs(n).toLocaleString('en-US');
const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + money(n);
const sum = a => a.reduce((x, y) => x + y, 0);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const still = () => reduced.matches || document.hidden;

const board = $('#board'), fx = $('#fx');
let net = null, S = null, link = 'connecting', opened = false;

/* ---------- one timing system ---------- */
const EASE = 'cubic-bezier(.25,.7,.25,1)';   // --ease in table.css
const FADE = 180, MOVE = 400, PAY = 560;      // words, cards and bets, chips to and from the dealer
const LAND = 350;                            // totals change when the card has arrived

/* ---------- static parts built once ---------- */
const seatUI = [0, 1, 2].map(i => {
  const root = el('seat'); root.dataset.i = i;
  const hands = el('hands');
  const plate = el('plate'), name = el('name'), chips = el('chips'), sub = el('sub'), reb = el('reb'), track = el('track'), bar = el('bar');
  track.append(bar); plate.append(name, chips, sub, reb, track);
  root.append(hands, plate);
  $('#seats').append(root);
  return { root, hands, plate, name, chips, sub, reb, bar, list: [] };
});
const dealerUI = { box: $('#dealer'), cards: $('#dealer .cards'), tag: $('#dealer .tag') };
const deck = $('#deck');
for (let i = 0; i < 2; i++) { const c = cardEl({ hidden: true }, { faceDown: true }); c.removeAttribute('role'); c.removeAttribute('aria-label'); deck.append(c); }
for (const t of [dealerUI.tag]) t.append(el('v', 'span'), el('w', 'span'));

function makeHand() {
  const root = el('hand'), box = el('box'), cards = el('cards'), tag = el('tag none'), spot = el('spot'), bets = el('bets'), pay = el('pay'), amt = el('amt');
  tag.append(el('v', 'span'), el('w', 'span'));
  box.append(cards); spot.append(bets, pay, amt); root.append(box, tag, spot);
  return { root, box, cards, tag, spot, bets, pay, amt, main: 0, won: 0, flying: 0, ins: null, insAmt: 0 };
}

/* ---------- motion ---------- */
let lag = [0, 0, 0];  // first cards go out one by one, after the old round has been cleared
let motion = false;   // whether the state being drawn is animated
const rectOf = e => e.getBoundingClientRect();
const mid = r => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
const U = () => board.clientWidth / 160;
const at = (x, y) => { const b = rectOf(board), u = U(); return { left: b.left + x * u, top: b.top + y * u, width: 0, height: 0 }; };
const trayRect = () => at(80, 3);
const fade = (e, { ms = FADE, delay = 0 } = {}) => e.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, delay, easing: EASE, fill: 'backwards' });
const fadeText = (e, t) => { if (e.textContent === t) return; e.textContent = t; if (motion && t) fade(e); };

function homeOf(e) { // where an element belongs, whatever animation is running on it
  const an = e._a;
  if (!an) return rectOf(e);
  const t = an.currentTime; an.cancel();
  const r = rectOf(e);
  an.play(); an.currentTime = t;
  return r;
}

// Slide an element from where it was to where it now belongs. It always ends at rest in its own place.
function glide(e, from, { ms = MOVE, delay = 0, appear = false, scale = true } = {}) {
  if (!from) return;
  const to = homeOf(e); if (!to.width) return;
  const h = e._home;
  if (e._a && h && Math.abs(h.left - to.left) + Math.abs(h.top - to.top) + Math.abs(h.width - to.width) < 0.5) return; // already on its way there
  e._home = to;
  e._a?.cancel(); e._a = null;
  const a = mid(from), b = mid(to), s = scale && from.width ? from.width / to.width : 1;
  if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < 0.5 && Math.abs(s - 1) < 0.005) return;
  const an = e._a = e.animate([
    { transform: `translate(${a.x - b.x}px,${a.y - b.y}px) scale(${s})`, opacity: appear ? 0 : 1 },
    ...(appear ? [{ opacity: 1, offset: 0.25 }] : []),
    { transform: 'none', opacity: 1 },
  ], { duration: ms, delay, easing: EASE, fill: 'backwards' });
  an.onfinish = () => { if (e._a === an) e._a = null; };
}

function away(node, r, to, { ms = MOVE, delay = 0, end = 0, shrink = 0.8, hold = false, appear = false } = {}) { // a stray that always removes itself
  node.style.left = r.left + 'px'; node.style.top = r.top + 'px';
  fx.append(node);
  const a = mid(r), b = mid(to);
  const an = node.animate([
    { transform: 'none', opacity: appear ? 0 : 1 }, ...(appear ? [{ opacity: 1, offset: 0.2 }] : []), { opacity: 1, offset: 0.6 },
    { transform: `translate(${b.x - a.x}px,${b.y - a.y}px) scale(${shrink})`, opacity: end },
  ], { duration: ms, delay, easing: EASE, fill: 'both' });
  if (hold) return;                       // whoever launched it takes it away
  const kill = () => node.remove();
  an.onfinish = kill; setTimeout(kill, ms + delay + 250);
}

function ghost(e, r = rectOf(e), font) { // fades out a copy, so nothing blinks off
  if (!r.width) return;
  const c = e.cloneNode(true), cs = getComputedStyle(e);
  Object.assign(c.style, { left: r.left + 'px', top: r.top + 'px', right: 'auto', bottom: 'auto', width: r.width + 'px', height: r.height + 'px', margin: 0, transform: 'none', color: cs.color, fontSize: font || cs.fontSize, lineHeight: cs.lineHeight });
  fx.append(c);
  const kill = () => c.remove();
  c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE, easing: EASE, fill: 'both' }).onfinish = kill;
  setTimeout(kill, FADE + 250);
}

const chipSize = stack => stack?.querySelector('svg')?.getBoundingClientRect().width || U() * 4.8;
function sendStack(stack, r, d, to, opts) { stack.style.setProperty('--chip-d', d + 'px'); away(stack, r, to, opts); }
function flyChips(amount, from, to, d, opts = {}) { // new chips, centred on from
  const s = stackEl(amount);
  s.style.setProperty('--chip-d', d + 'px'); fx.append(s);
  const w = s.offsetWidth, h = s.offsetHeight, m = mid(from);
  away(s, { left: m.x - w / 2, top: m.y - h / 2, width: w, height: h }, to, opts);
  return s;
}

// Draw something now, or when the card it depends on lands. A newer value replaces a waiting one.
function due(o, want, wait, draw) {
  if (o._want === want) {
    if (o._due && !motion) { clearTimeout(o._due); o._due = 0; o._draw(); }
    return;
  }
  o._want = want; o._draw = draw; clearTimeout(o._due); o._due = 0;
  if (wait) o._due = setTimeout(() => { o._due = 0; motion = !still(); draw(); }, wait); else draw();
}

/* ---------- card reconcile ---------- */
const cardId = c => c.hidden ? '?' : c.r + c.s;

function rest(c, ms) { // a settled card needs no 3D layers, which keeps many cards cheap to paint
  clearTimeout(c._r);
  if (ms) c._r = setTimeout(() => c.classList.add('flat'), ms); else c.classList.add('flat');
}

function setFace(c, card) { // bring an existing element to the wanted face
  if (c._id === cardId(card)) return;
  clearTimeout(c._t);
  flip(c, card); c._id = cardId(card); rest(c, 520);
}

function newCard(card, wait) {
  const hide = !!card.hidden;
  const c = cardEl(card, { faceDown: hide || motion });
  c._id = cardId(card);
  if (!hide && motion) { c._lag = wait; c._t = setTimeout(() => flip(c, card), 40 + wait); rest(c, 560 + wait); }
  else if (!hide) rest(c, 0);
  c._new = motion;
  return c;
}

// groups: [{box, cards, width, cw, tight}] sharing one pool of existing elements
function syncCards(groups, pool) {
  const used = new Set(), plan = groups.map(g => g.cards.map(() => null));
  groups.forEach((g, gi) => g.cards.forEach((card, i) => {   // same place, same card
    const c = g.box._els?.[i];
    if (c && !used.has(c) && (c._id === cardId(card) || c._id === '?')) { plan[gi][i] = c; used.add(c); }
  }));
  groups.forEach((g, gi) => g.cards.forEach((card, i) => {   // moved by a split
    if (plan[gi][i]) return;
    const c = pool.find(p => !used.has(p) && p._id === cardId(card));
    if (c) { plan[gi][i] = c; used.add(c); }
  }));
  const gone = pool.filter(c => !used.has(c)), all = [];
  groups.forEach((g, gi) => {
    const n = g.cards.length, room = g.width / g.cw - 1;
    let perRow = n, off = n > 1 ? Math.min(0.62, room / (n - 1)) : 0;
    if (n > 3 && off < g.tight) { perRow = Math.ceil(n / 2); off = Math.min(0.62, room / (perRow - 1)); } // two overlapping rows keep every index readable
    const inset = (2 * perRow - n) * off / 2; // a shorter front row sits centred
    const els = g.cards.map((card, i) => {
      const c = plan[gi][i] || newCard(card, g.lag || 0);
      setFace(c, card);
      const two = perRow < n, back = two && i < perRow, x = two && !back ? (i - perRow) * off + inset : i * off;
      c.style.left = `calc(var(--cw) * ${x.toFixed(4)})`;
      c.style.top = back ? 'calc(var(--cw) * -0.72)' : '0';
      c.style.zIndex = i + 1;
      if (c.parentNode !== g.box) g.box.append(c);
      return c;
    });
    g.box._els = els; all.push(...els);
    g.box.style.width = n ? `calc(var(--cw) * ${(1 + off * (perRow - 1)).toFixed(4)})` : '0px';
  });
  return { all, gone };
}

/* ---------- view: a pure function of the state ---------- */
const IN_ROUND = new Set(['dealing', 'insurance', 'peek', 'playing', 'dealer', 'results']);

function handsOf(seat, st) { // what stands on the felt for a seat
  if (!seat) return [{ cards: [], stakes: [], label: '' }];
  if (!IN_ROUND.has(st.phase) || !seat.inRound || !seat.hands?.length) { // betting: the first card is out, the bet is still open
    const h = st.phase === 'betting' ? seat.hands?.[0] : null;
    return [{ cards: h ? h.cards : [], h, stakes: seat.bet > 0 ? [seat.bet] : [], label: seat.bet > 0 ? money(seat.bet) : '' }];
  }
  return seat.hands.map(h => {
    const o = h.result ? h.result.outcome : null;
    const v = { cards: h.cards, h, outcome: o, stakes: h.status === 'bust' ? [] : [h.bet], label: h.status === 'bust' ? signed(-h.bet) : money(h.bet) };
    if (o) {
      const { net: n, payout } = h.result;
      v.stakes = payout > 0 ? (n > 0 ? [h.bet, n] : [h.bet]) : [];
      if (o !== 'push') v.label = signed(n);
    }
    return v;
  });
}

const WORD = { win: 'Win', lose: 'Lose', push: 'Push', blackjack: 'Blackjack', bust: 'Bust' };

function setTag(tag, value, word, cls, wait) {
  due(tag, value + '|' + word + '|' + cls, wait, () => {
    let [v, w] = tag.children;
    const had = !!v.textContent, r = motion && had && rectOf(v);
    if (motion && had) { const n = v.cloneNode(true); v.replaceWith(n); v = n; } // a fresh node: Chrome can keep the old colour on one that is moving
    const empty = !value && !word;
    if (motion && empty && tag.textContent) ghost(tag, tag._was?.r, tag._was?.font);
    tag.className = 'tag' + (empty ? ' none' : '') + (cls ? ' is-' + cls : '');
    text(v, value);
    if (motion && !had && value) fade(v);
    if (w.textContent !== word) { text(w, word); if (motion && word) fade(w); }
    if (r && value) glide(v, r, { ms: FADE, scale: false });   // the number makes room for its word
  });
}

function handTag(ui, v, wait) {
  const h = v.h;
  if (!h || !h.cards.length) return setTag(ui.tag, '', '', '', 0);
  if (h.status === 'blackjack') {
    const flat = v.outcome === 'push';
    return setTag(ui.tag, '', flat ? 'Blackjack, push' : 'Blackjack', flat ? 'push' : 'blackjack', wait);
  }
  if (h.status === 'bust') return setTag(ui.tag, String(h.total), 'Bust', 'bust', wait);
  if (v.outcome) return setTag(ui.tag, String(h.total), WORD[v.outcome] || '', v.outcome, wait);
  setTag(ui.tag, (h.soft && h.total < 21 && h.cards.length > 1 ? 'Soft ' : '') + h.total, '', '', wait);
}

// Out of chips and not playing this round. Only the host starting again brings them back.
const isOut = (s, st) => !!s && st.phase !== 'lobby' && !s.inRound && (s.out || s.chips + s.bet < st.minBet);

function insuranceShown(seat, st) {
  if (!seat || !(seat.insurance > 0)) return 0;
  return ['insurance', 'peek'].includes(st.phase) ? seat.insurance : 0;
}

/* ---------- chips ---------- */
function setLabel(h, label, cls, wait) {
  const c = 'amt' + (cls ? ' is-' + cls : '');
  due(h.amt, label + '|' + c, wait, () => {
    const old = h.amt.textContent, recolour = h.amt.className !== c;
    if (motion && old && !label) ghost(h.amt, h.was?.amt);
    h.amt.className = c; text(h.amt, label);
    if (motion && label && (!old || recolour)) fade(h.amt);
  });
}

function putStack(box, amount) { box.replaceChildren(...(amount ? [stackEl(amount)] : [])); return box.firstChild; }

function setBets(ui, h, v, wait) {
  const [stake = 0, won = 0] = v.stakes, lost = !!v.h && (v.h.status === 'bust' || !!v.outcome);
  due(h, stake + ',' + won, wait, () => {
    const was = h.was || { main: h.main && rectOf(h.bets.firstChild), pay: h.won && rectOf(h.pay.firstChild) };
    const plate = motion && rectOf(ui.plate), tray = motion && trayRect();
    const home = lost ? tray : plate, go = lost ? { ms: PAY } : {};
    const old = h.main, node = h.bets.firstChild, d = h.was?.chip || chipSize(node);
    if (h.won !== won) {
      const p = h.pay.firstChild;
      if (motion && p && !won) sendStack(p, was.pay, h.was?.payChip || chipSize(p), plate, {});
      const pile = putStack(h.pay, won);
      clearTimeout(h.paying); h.pay.style.opacity = '';
      if (motion && won) {                   // losing bets go first, then the dealer pays, over the top of any cards
        const to = rectOf(pile), s = flyChips(won, tray, to, chipSize(pile), { ms: PAY, delay: 240, end: 1, shrink: 1, hold: true, appear: true });
        h.pay.style.opacity = 0;
        h.paying = setTimeout(() => { s.remove(); h.pay.style.opacity = ''; }, PAY + 240);
      }
      h.won = won;
    }
    if (motion && old && stake > old) {      // more chips slide in and then join the stack
      const more = stake - h.flying;
      if (more > 0) (h.strays ??= []).push(flyChips(more, plate, rectOf(node), d, { end: 1, shrink: 1, hold: true }));
      h.flying = stake;
      h._due = setTimeout(() => { h._due = 0; place(h, stake); }, MOVE);
      h._draw = () => place(h, stake);
      return;
    }
    if (motion && old && !stake) sendStack(node, was.main, d, home, go);
    else if (motion && old > stake) flyChips(old - stake, was.main, plate, d);
    place(h, stake);
    if (motion && !old && stake) glide(h.bets, plate, { appear: true, scale: false, delay: v.late || 0 });
  });
}
function place(h, stake) { h.strays?.forEach(s => s.remove()); h.strays = null; h.main = h.flying = stake; putStack(h.bets, stake); }

function setInsurance(ui, h, amount, result) {
  if (h.insAmt === amount) return;
  const old = h.insAmt, node = h.ins; h.insAmt = amount; h.ins = null;
  if (node) {
    const s = node.querySelector('.stack');
    if (motion) {
      ghost(node.firstChild);
      sendStack(s, rectOf(s), chipSize(s), result?.won ? rectOf(ui.plate) : trayRect(), result?.won ? { delay: 300 } : { ms: PAY });
      if (result?.won) flyChips(old * 2, trayRect(), rectOf(ui.plate), U() * 3.6, { ms: PAY, delay: 100 });
    }
    node.remove();
  }
  if (!amount) return;
  h.ins = el('ins');
  const t = el(); t.append('Insurance', el('', 'br'), money(amount));
  const box = el('bets'); box.append(stackEl(amount));
  h.ins.append(t, box); h.spot.append(h.ins);
  if (motion) { fade(t); glide(box, rectOf(ui.plate), { appear: true, scale: false }); }
}

/* ---------- render ---------- */
function renderSeat(i, st, events) {
  const ui = seatUI[i], seat = st.seats[i], views = handsOf(seat, st), n = views.length;
  const pool = ui.list.flatMap(h => h.cards._els || []);
  for (const e of events) if (e.e === 'split' && e.seat === i && ui.list.length < n) { // the new hand opens beside the one it came from
    const h = makeHand(), src = ui.list[e.hand];
    if (!src) break;
    h.from = src.was; h.box.animate([{ opacity: 1 }, {}], { duration: FADE * 2, easing: EASE }); ui.list.splice(e.hand + 1, 0, h); src.root.after(h.root);
    if (views[e.hand + 1]) views[e.hand + 1].late = 200;
  }
  while (ui.list.length < n) { const h = makeHand(); ui.list.push(h); ui.hands.append(h.root); }
  const extra = ui.list.splice(n);
  const cw = [8.4, 7.4, 6.7, 6][n - 1] || 6, width = [34, 21, 14.4, 10.8][n - 1] || 10.8;
  const active = st.phase === 'playing' && st.turn?.seat === i;
  ui.hands.dataset.n = n;
  ui.hands.className = 'hands' + (n > 1 ? ' split' : '') + (active ? '' : ' done');
  ui.root.className = 'seat' + (active ? ' on' : '') + (seat ? '' : ' empty') + (seat && !seat.connected ? ' off' : '') + (isOut(seat, st) ? ' out' : '');
  const landing = k => motion && events.some(e => e.e === 'card' && e.to === 'seat' && e.seat === i && (k == null || e.hand === k)) ? LAND + lag[i] : 0;
  const result = events.find(e => e.e === 'insurance_result' && e.seat === i);

  extra.forEach(h => {                                       // split hands close up
    [h, h.tag, h.amt].forEach(o => clearTimeout(o._due)); clearTimeout(h.paying);
    h.strays?.forEach(s => s.remove());
    if (motion) {
      if (h.main) sendStack(h.bets.firstChild, h.was.main, h.was.chip, rectOf(ui.plate), {});
      if (h.won) sendStack(h.pay.firstChild, h.was.pay, h.was.payChip, rectOf(ui.plate), {});
      ghost(h.amt, h.was.amt); h.spot.replaceChildren(); ghost(h.spot, h.was.spot);
      if (h.tag.textContent) ghost(h.tag, h.was.tag);
    }
  });
  const res = syncCards(views.map((v, k) => ({ box: ui.list[k].cards, cards: v.cards, width, cw, tight: n > 2 ? 0.36 : 0.27, lag: lag[i] })), pool);
  extra.forEach(h => h.root.remove());

  views.forEach((v, k) => {
    const h = ui.list[k];
    h.root.classList.toggle('on', active && st.turn.hand === k);
    h.root.style.zIndex = landing(k) ? 1 : '';               // an arriving card passes over its neighbours
    if (motion && lag[i]) setTag(h.tag, '', '', '', 0);       // last round's total goes before the new card comes
    handTag(h, v, landing(k));
    const bust = v.h?.status === 'bust';
    setLabel(h, v.label, v.outcome || (bust ? 'bust' : ''), st.phase === 'betting' ? 0 : landing(k));
    setBets(ui, h, v, bust ? landing(k) && LAND + FADE : 0);
    setInsurance(ui, h, k === 0 ? insuranceShown(seat, st) : 0, result);
  });

  const isNew = motion && ui.name.textContent !== (seat ? seat.name : 'Open seat');
  text(ui.name, seat ? seat.name : 'Open seat');
  text(ui.chips, seat ? money(seat.chips) : '');
  if (isNew) { fade(ui.name); fade(ui.chips); }
  const last = st.phase === 'results' && st.history?.[0]?.round === st.round ? st.history[0] : null;
  const insNet = last?.players.find(p => p.seat === i)?.insuranceNet;
  fadeText(ui.reb, insNet ? 'Insurance ' + signed(insNet) : '');
  const [sub, cls] = subLine(seat, i, st, active);
  due(ui.sub, sub + '|' + cls, st.phase === 'betting' ? 0 : landing(), () => { ui.sub.className = 'sub' + (cls ? ' is-' + cls : ''); fadeText(ui.sub, sub); });
  return res;
}

function subLine(s, i, st, active) {
  if (!s) return ['', ''];
  if (st.phase === 'results' && s.inRound && s.roundNet != null) {
    const n = s.roundNet;
    return [n ? signed(n) : 'Even', n > 0 ? 'win' : n < 0 ? 'lose' : 'push'];
  }
  if (isOut(s, st)) return ['Out', ''];
  if (!s.connected) return ['Disconnected', ''];
  if (st.phase === 'lobby') return [st.hostSeat === i ? 'Host' : 'Ready', ''];
  if (st.phase === 'betting') return [s.locked ? (s.bet > 0 ? 'Locked in' : 'Sitting out') : 'Choosing a bet', ''];
  if (!s.inRound) return ['Sitting out', ''];
  if (st.phase === 'insurance') return [s.insurance > 0 ? 'Insured' : s.insuranceDecided ? 'No insurance' : 'Deciding', ''];
  if (active) return ['Playing', ''];
  if (['playing', 'dealer', 'results'].includes(st.phase)) {
    if (s.hands.some(h => h.status === 'playing')) return ['Waiting', ''];
    if (s.hands.every(h => h.status === 'bust')) return ['Bust', ''];
    return [s.hands.every(h => h.status === 'blackjack') ? 'Blackjack' : 'Standing', ''];
  }
  return ['Locked in', ''];
}

function renderDealer(st, events) {
  const d = st.dealer || { cards: [] };
  const res = syncCards([{ box: dealerUI.cards, cards: d.cards, width: 34, cw: 9, tight: 0.27 }], dealerUI.cards._els || []);
  const hole = d.cards.some(c => c.hidden);
  const wait = motion && events.some(e => e.e === 'reveal' || (e.e === 'card' && e.to === 'dealer' && !e.card?.hidden)) ? LAND : 0;
  if (!d.cards.length || d.total == null) setTag(dealerUI.tag, '', '', '', 0);
  else if (d.blackjack && !hole) setTag(dealerUI.tag, '', 'Blackjack', 'blackjack', wait);
  else if (d.total > 21) setTag(dealerUI.tag, String(d.total), 'Bust', 'bust', wait);
  else setTag(dealerUI.tag, (d.soft && d.total < 17 && !hole && d.cards.length > 1 ? 'Soft ' : '') + d.total, '', '', wait);
  dealerUI.box.style.setProperty('--w', dealerUI.cards.style.width);
  return res;
}

let winAt = 0;
const won = st => !!st.winners?.length && Date.now() >= winAt;
const winLine = st => st.winners.length > 1 ? list(st.winners.map(w => w.name)) + ' share the win' : st.winners[0].name + ' wins the game';
const allOut = st => st.phase === 'betting' && st.seats.some(Boolean) && st.seats.every(s => !s || isOut(s, st));

function statusText(st) {
  if (link === 'laptop_offline') return 'Waiting for the host';
  if (link !== 'online') return 'Reconnecting';
  const seated = st.seats.filter(Boolean);
  switch (st.phase) {
    case 'lobby': {
      if (!seated.length) return 'Waiting for players';
      const host = st.seats[st.hostSeat];
      return host ? host.name + ' can start the game from their phone' : 'Waiting for the host';
    }
    case 'betting': return allOut(st) ? 'Everyone is out' : seated.some(s => s.connected) ? 'Place your bets' : 'Waiting for players to return';
    case 'dealing': return 'No more bets';
    case 'insurance': return 'Insurance?';
    case 'peek': return 'Checking for blackjack';
    case 'playing': {
      const s = st.turn && st.seats[st.turn.seat];
      return !s ? '' : s.hands.length > 1 ? s.name + ', hand ' + (st.turn.hand + 1) : s.name + ' to act';
    }
    case 'dealer': return 'Dealer plays';
    case 'results': return won(st) ? winLine(st) : resultLine(st);
  }
  return '';
}

function resultLine(st) {
  const d = st.dealer;
  if (d.blackjack) return 'Dealer has blackjack';
  if (d.total > 21) return 'Dealer busts';
  const inn = st.seats.filter(s => s?.inRound && s.hands.length);
  if (inn.length && inn.every(s => s.hands.every(h => h.status === 'bust'))) return 'Dealer wins';
  return d.total ? 'Dealer has ' + d.total : 'Round over';
}

// Chips in hand plus chips riding on the table, so nobody drops in the standings just for betting.
const worth = (s, st) => s.chips + (st.phase === 'betting' ? s.bet : 0) + (s.insurance || 0) + (st.phase === 'betting' ? 0 : sum((s.hands || []).map(h => h.result ? 0 : h.bet)));

// First, second and third by wealth. Ties share the better colour; nobody has one while everyone is level.
function rankOf(s, st) {
  const all = st.seats.filter(Boolean).map(p => worth(p, st)), w = s && worth(s, st);
  return !s || s.out || isOut(s, st) || all.every(x => x === w) ? 0 : 1 + all.filter(x => x > w).length;
}
function renderRanks(st, fresh) {
  if (motion && !fresh && !['betting', 'results', 'lobby'].includes(st.phase)) return; // colours only move between rounds
  const wait = motion && st.phase === 'results' ? PAY + 260 : 0;                        // once the winnings have landed
  seatUI.forEach((ui, i) => {
    const rank = rankOf(st.seats[i], st), row = $('#leaders .lead[data-k="' + i + '"]');
    if (row && row._rank == null) { row._rank = ui.rank || 0; row.dataset.rank = row._rank; }
    due(ui.plate, String(rank), wait, () => {
      ui.rank = rank; ui.plate.dataset.rank = rank;
      const r = $('#leaders .lead[data-k="' + i + '"]'); if (r) { r._rank = rank; r.dataset.rank = rank; }
    });
  });
}

function renderBoards(st) {
  const rows = $('#leaders .rows');
  const order = st.seats.filter(Boolean).sort((a, b) => worth(b, st) - worth(a, st) || a.seat - b.seat);
  const have = new Map([...rows.children].map(r => [r.dataset.k, r])), from = motion && new Map([...rows.children].map(r => [r, rectOf(r)]));
  order.forEach((s, k) => {
    const key = String(s.seat);
    let r = have.get(key); have.delete(key);
    if (!r) { r = el('lead'); r.dataset.k = key; r.append(el('rk'), el('nm'), el('rb'), el('ch')); if (motion) fade(r); }
    r.style.setProperty('--row', k);
    if (rows.children[k] !== r) rows.insertBefore(r, rows.children[k] || null);
    text(r.children[0], String(k + 1)); text(r.children[1], s.name);
    text(r.children[2], isOut(s, st) || s.out ? 'Out' : ''); r.classList.toggle('out', isOut(s, st) || !!s.out); text(r.children[3], money(worth(s, st)));
  });
  have.forEach(r => { if (motion) ghost(r); r.remove(); });
  if (motion) for (const r of rows.children) if (from.has(r)) glide(r, from.get(r));

  const g = $('#history .grid'), hist = (st.history || []).slice(0, 10);
  const key = JSON.stringify([hist, st.seats.map(s => s?.name)]);
  if (g._k === key) return;
  const newest = hist[0]?.round, slide = motion && g._round && newest > g._round, first = motion && !g._round !== !newest;
  g._k = key; g._round = newest;
  const cells = [];
  const cell = (t, cls = '', col = -1) => { const c = el(cls); c.textContent = t; c._col = col; cells.push(c); };
  if (hist.length) {
    cell('Round', 'h m');
    for (let k = 0; k < 10; k++) cell(hist[k] ? String(hist[k].round) : '', 'm', k);
    cell('Dealer', 'h');
    for (let k = 0; k < 10; k++) { const d = hist[k]?.dealer; cell(!d ? '' : d.blackjack ? 'BJ' : d.total > 21 ? 'Bust' : String(d.total), '', k); }
    for (let i = 0; i < 3; i++) {
      const nm = st.seats[i]?.name || hist.map(h => h.players.find(p => p.seat === i)?.name).find(Boolean);
      if (!nm) continue;
      cell(nm, 'h');
      for (let k = 0; k < 10; k++) {
        const p = hist[k]?.players.find(q => q.seat === i);
        if (!p) { cell(hist[k] ? '–' : '', 'm', k); continue; }
        cell(p.net ? signed(p.net).replace('$', '') : 'Even', p.net > 0 ? 'is-win' : p.net < 0 ? 'is-lose' : 'is-push', k);
      }
    }
  } else { const c = el('h m'); c.style.gridColumn = '1 / -1'; c.textContent = 'Results appear here after the first round.'; cells.push(c); }
  g.replaceChildren(...cells);
  if (first) fade(g);
  if (slide) {                                               // older rounds move along, the new one fades in
    const w = cells[1].offsetWidth;
    for (const c of cells) {
      if (!c.textContent) continue;
      if (c._col === 0) fade(c, { delay: 200 });
      else if (c._col > 0) c.animate([{ transform: `translateX(${-w}px)` }, { transform: 'none' }], { duration: MOVE, easing: EASE });
    }
  }
}

function shuffleDeck() {
  [...deck.children].forEach((c, i) => c.animate(
    [0, 1, 0, 1, 0].map(x => ({ transform: `translateX(${x * (i ? 28 : -28)}%)`, easing: EASE })), { duration: MOVE * 3 }));
}

function apply(st, events = []) {
  if (!st || !opened) return;
  const prev = S; S = st;
  if (!st.winners?.length) winAt = 0;
  else if (!prev?.winners?.length) winAt = Date.now() + (prev && events.length && !still() ? PAY + 260 : 0); // said once the chips have landed
  const closing = prev?.phase === 'betting' && st.phase === 'dealing'; // time running out closes the bets without an event
  motion = !!prev && (events.length > 0 || closing) && !still();
  if (!motion) {
    fx.replaceChildren();
    for (const ui of seatUI) for (const h of ui.list) { clearTimeout(h.paying); h.pay.style.opacity = ''; }
    for (const e of board.querySelectorAll('.card,.spot,.bets,.pay,.tag .v,.lead')) { e._a?.cancel(); e._a = null; }
  }

  // A new round never keeps an old card, even an identical one.
  lag = [0, 0, 0];
  if (prev && (prev.round !== st.round || events.some(e => e.e === 'betting'))) for (const c of board.querySelectorAll('.cards > .card')) c._id = null;
  if (motion && events.some(e => e.e === 'betting')) {
    let at = board.querySelector('.cards > .card') ? MOVE : 0;
    for (const e of events) if (e.e === 'card' && e.to === 'seat') { lag[e.seat] = at; at += 140; }
  }

  // where everything is right now, before the DOM changes
  const first = new Map(), tagWas = motion && rectOf(dealerUI.tag);
  for (const ui of seatUI) for (const h of ui.list) {
    const s = h.bets.firstChild, p = h.pay.firstChild;
    h.tag._was = motion ? { r: rectOf(h.tag), font: getComputedStyle(h.tag).fontSize } : null;
    h.was = motion ? { spot: rectOf(h.spot), tag: rectOf(h.tag), amt: rectOf(h.amt), main: s && rectOf(s), chip: s && chipSize(s), pay: p && rectOf(p), payChip: p && chipSize(p) } : null;
  }
  if (motion) for (const c of board.querySelectorAll('.cards > .card')) first.set(c, rectOf(c));

  const parts = [renderDealer(st, events), ...seatUI.map((_, i) => renderSeat(i, st, events))];
  for (const { gone } of parts) for (const c of gone) {
    clearTimeout(c._t);
    const r = first.get(c);
    if (motion && r) { c._a?.cancel(); c.style.setProperty('--card-w', r.width + 'px'); away(c, r, at(56, 5), { shrink: 0.5 }); }
    else c.remove();
  }
  board.classList.toggle('focus', st.phase === 'playing' && !!st.turn);
  text($('#round'), st.round ? 'Round ' + st.round : '');
  text($('#goal'), st.target ? 'First to ' + money(st.target) + ' wins' : '');
  text($('#shoe-count'), st.shoe ? st.shoe.remaining + ' cards left' : '');
  renderBoards(st);
  renderRanks(st, !prev);
  clock();

  if (motion) {
    if (events.some(e => e.e === 'shuffle')) shuffleDeck();
    const from = rectOf(deck);
    for (const { all } of parts) for (const c of all) c._new ? glide(c, from, { delay: c._lag || 0 }) : glide(c, first.get(c));
    if (tagWas.width && dealerUI.tag.textContent) { // the total keeps its distance as the cards spread
      const now = homeOf(dealerUI.tag);
      glide(dealerUI.tag, { left: tagWas.left, top: now.top, width: now.width, height: now.height });
    }
    for (const ui of seatUI) for (const h of ui.list) {
      const o = h.was || h.from; h.from = null;
      if (o) { glide(h.spot, o.spot); if (h.was) glide(h.tag, o.tag, { scale: false }); else fade(h.tag, { delay: FADE }); }
    }
  }
  for (const { all } of parts) for (const c of all) c._new = false;
  for (const ui of seatUI) for (const h of ui.list) h.was = h.tag._was = null; // later draws measure for themselves
}

/* ---------- countdown ---------- */
let lastTick = '';
function clock() {
  if (!S || !opened) return;
  fadeText($('#st-text'), statusText(S));
  const over = link === 'online' && allOut(S), host = S.seats[S.hostSeat];
  $('#status').classList.toggle('two', over);
  const win = link === 'online' && won(S);
  board.classList.toggle('won', win);
  seatUI.forEach((ui, i) => ui.root.classList.toggle('winner', win && S.winners.some(w => w.seat === i)));
  fadeText($('#st-note'), win ? 'New game starting soon' : !over ? '' : host ? host.name + ' can start again from their phone' : 'Waiting for the host');
  const live = link === 'online' && !!S.deadline && ['betting', 'insurance', 'playing'].includes(S.phase);
  const left = live ? Math.max(0, S.deadline - (Date.now() + (net?.offset || 0))) : 0;
  const secs = Math.ceil(left / 1000), part = live ? Math.min(1, left / (S.deadlineTotal || 30000)) : 0;
  if (live) text($('#st-count'), String(secs));
  $('#st-count').classList.toggle('live', live);
  seatUI.forEach((ui, i) => {
    const s = S.seats[i];
    const on = live && s && (S.phase === 'playing' ? S.turn?.seat === i : S.phase === 'betting' ? !s.locked && s.connected : s.inRound && !s.insuranceDecided);
    ui.bar.style.transform = `scaleX(${on ? part.toFixed(4) : 0})`;
  });
  if (live && secs > 0 && secs <= 5) {
    const k = S.deadline + ':' + secs;
    if (k !== lastTick) { lastTick = k; play('tick'); }
  }
}
setInterval(() => { motion = !still(); clock(); }, 100);

/* ---------- sound and speech ---------- */
const HAND_NO = ['first', 'second', 'third', 'fourth'];
const list = a => a.length < 3 ? a.join(' and ') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
let spokenDealer = null;

function voice(st, events, prev) {
  const name = i => st.seats[i]?.name || prev.seats[i]?.name || 'Seat ' + (i + 1);
  const total = (i, h) => { const x = st.seats[i]?.hands?.[h]; return x ? (x.soft && x.total < 21 ? 'soft ' : '') + x.total : ''; };
  let insPaid = false;
  const land = motion ? LAND - 80 : 0; // the voice takes a moment to start, so it meets the card as it lands
  const slap = motion ? 170 : 0;
  const has = t => events.some(e => e.e === t);
  if (prev.phase === 'betting' && !['betting', 'lobby'].includes(st.phase)) { spokenDealer = null; say('No more bets.', { interrupt: true }); }

  for (const e of events) {
    switch (e.e) {
      case 'shuffle': play('shuffle'); if (!has('restart')) say('Reshuffling.'); break;
      case 'betting': if (!allOut(st)) say('Place your bets.', { interrupt: !has('shuffle') && !has('restart'), delay: land + Math.max(...lag) }); break;
      case 'bet': play('chip', slap); break;
      case 'lock': play('chips'); break;
      case 'restart': play('chips'); say('New game. Everyone is back to ten thousand.', { interrupt: true }); break;
      case 'card': {
        if (lag[e.seat]) setTimeout(() => play('card', slap), lag[e.seat]); else play('card', slap);
        const h = e.to === 'seat' && st.seats[e.seat]?.hands?.[e.hand];
        if (!h || has('bust')) break;
        if (h.status === 'blackjack') say('Blackjack for ' + name(e.seat) + '.', { delay: land });
        else if (st.phase === 'playing' && h.cards.length > 2) say(total(e.seat, e.hand) + '.', { interrupt: !h.doubled, delay: land });
        break;
      }
      case 'insurance_offer': say('Insurance?', { interrupt: true }); break;
      case 'insurance': if (e.take) play('chips'); break;
      case 'peek': say('Checking for blackjack.', { interrupt: true }); break;
      case 'no_blackjack': say('No blackjack.'); break;
      case 'dealer_blackjack': spokenDealer = 21; say('Dealer has blackjack.', { interrupt: true, delay: land }); break;
      case 'insurance_result': if (e.won && !insPaid) { insPaid = true; say('Insurance pays.'); } break;
      case 'turn': {
        play('turn');
        const many = st.seats[e.seat]?.hands.length > 1;
        say(name(e.seat) + ', ' + (many ? HAND_NO[e.hand] + ' hand, ' : '') + total(e.seat, e.hand) + '.');
        break;
      }
      case 'split': play('chips'); say(name(e.seat) + ' splits.', { interrupt: true }); break;
      case 'act': if (e.a === 'double') { play('chips'); say('Double.', { interrupt: true }); } break;
      case 'bust': play('bust', land); say(name(e.seat) + ' busts.', { interrupt: true, delay: land }); break;
      case 'reveal':
        play('flip', slap / 2);
        if (!st.dealer.blackjack && !has('dealer_done')) { spokenDealer = st.dealer.total; say('Dealer has ' + spokenDealer + '.', { interrupt: true, delay: land }); }
        break;
      case 'dealer_done':
        if (e.bust) say('Dealer busts.', { interrupt: true });
        else if (e.total !== spokenDealer) say('Dealer has ' + e.total + '.', { interrupt: true });
        spokenDealer = e.total; break;
      case 'settle': settleVoice(e.results || [], name, st.dealer.blackjack, i => !!st.seats[i]?.out); break;
    }
  }
}

function settleVoice(results, name, dealerBj, broke) {
  const by = new Map();
  for (const r of results) {
    const p = by.get(r.seat) || { net: 0, bj: false, live: false };
    p.net += r.net; p.bj ||= r.outcome === 'blackjack'; p.live ||= r.outcome !== 'bust';
    by.set(r.seat, p);
  }
  if (!by.size) return;
  const all = [...by], pick = f => all.filter(([, p]) => f(p)).map(([s]) => name(s));
  const bj = pick(p => p.bj && p.net > 0), win = pick(p => !p.bj && p.net > 0), push = pick(p => p.net === 0);
  play(bj.length ? 'blackjack' : win.length ? 'win' : push.length ? 'push' : 'lose');
  const out = [];
  if (bj.length) out.push('Blackjack pays ' + list(bj) + '.');
  if (win.length) out.push(list(win) + (win.length > 1 ? ' win.' : ' wins.'));
  if (push.length) out.push(push.length === 1 ? 'Push for ' + push[0] + '.' : list(push) + ' push.');
  if (!out.length && !dealerBj && all.some(([, p]) => p.live)) out.push('Dealer wins.');
  if (S.winners?.length) return say(winLine(S) + '.', { delay: Math.max(0, winAt - Date.now()) });
  for (const [i] of all) if (broke(i)) out.push(name(i) + ' is out of chips and comes back with ' + S.seats[i].back + '.');
  if (out.length) say(out.join(' '));
}

/* ---------- connection and controls ---------- */
function gate(msg) {
  const n = net; net = null; opened = false; S = null; n?.close();
  $('#gate').hidden = false; $('#stage').hidden = true; fx.replaceChildren();
  $('#open').disabled = false; text($('#open'), 'Open table'); text($('#gate-msg'), msg || '');
  $('#code').focus();
}

const FATAL = { bad_code: 'That room code is not right.', locked_out: 'Too many wrong codes. Try again in a few minutes.', replaced: 'This table was opened somewhere else.' };

const remember = code => { try { code ? sessionStorage.setItem('bj.table', code) : sessionStorage.removeItem('bj.table'); } catch {} };
let kept = '';
try { kept = sessionStorage.getItem('bj.table') || ''; } catch {}

function openTable(code) {
  $('#open').disabled = true; text($('#open'), 'Connecting'); text($('#gate-msg'), '');
  const n = net = new Net({ table: true });
  const on = (type, fn) => n.addEventListener(type, e => { if (net === n) fn(e.detail); });
  on('state', d => { // the first one after every (re)connect carries no events
    if (!d?.state) return;
    link = 'online';
    if (!opened) { opened = true; remember(code); $('#gate').hidden = true; $('#stage').hidden = false; keepAwake(); }
    const prev = S, events = d.events || [];
    apply(d.state, events);
    if (prev) voice(d.state, events, prev);
  });
  on('error', d => { if (d?.error === 'bad_code') remember(''); if (FATAL[d?.error]) gate(FATAL[d.error]); });
  on('status', s => {
    link = s;
    if (!opened) text($('#gate-msg'), s === 'laptop_offline' ? 'No answer from that room yet. Still trying.' : '');
    clock();
  });
  n.connect(code, null);
}

$('#gate-form').addEventListener('submit', e => {
  e.preventDefault();
  const code = $('#code').value.trim();
  if (!/^\d{4}$/.test(code)) { text($('#gate-msg'), 'The room code is 4 digits.'); return; }
  unlock(); say('Table open.');
  openTable(code);
});
$('#code').addEventListener('input', e => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4); });

const WAVES = { on: 'M15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11', off: 'M16 9.5l5 5M21 9.5l-5 5' };
function drawMute() {
  const m = isMuted(), b = $('#mute');
  b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z' + WAVES[m ? 'off' : 'on'] + '"/></svg><span></span>';
  b.lastChild.textContent = m ? 'Unmute' : 'Mute';
}
const toggleMute = () => { unlock(); setMuted(!isMuted()); drawMute(); };
const isFull = () => document.fullscreenElement || document.webkitFullscreenElement;
function toggleFull() {
  if (isFull()) return void (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  const r = document.documentElement;
  (r.requestFullscreen || r.webkitRequestFullscreen)?.call(r)?.catch?.(() => {});
}
$('#mute').addEventListener('click', toggleMute);
$('#full').addEventListener('click', toggleFull);
for (const t of ['fullscreenchange', 'webkitfullscreenchange'])
  document.addEventListener(t, () => text($('#full span'), isFull() ? 'Exit fullscreen' : 'Fullscreen'));
window.addEventListener('keydown', e => {
  if (!opened || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  if (e.key === 'm') toggleMute();
  if (e.key === 'f') toggleFull();
});

let lock = null;
async function keepAwake() { try { if (!lock || lock.released) lock = await navigator.wakeLock?.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !opened) return;
  keepAwake(); if (S) apply(S, []);
});

drawMute();
const preset = new URLSearchParams(location.search).get('room') || kept;
if (/^\d{4}$/.test(preset || '')) $('#code').value = preset;
($('#code').value ? $('#open') : $('#code')).focus();
