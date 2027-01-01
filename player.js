// Phone client. The page is a pure function of the latest state; events only add motion and sound.
import { cardEl, flip, suitSVG, cardName } from './cards.js?v=a1e1151e44';
import { chipSVG, stackEl, breakdown } from './chips.js?v=a1e1151e44';
import { Net } from './net.js?v=a1e1151e44';
import { countPicker, people } from './count.js?v=a1e1151e44';
import { dealing, forgetOldRoom } from './discover.js?v=a1e1151e44';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const setText = (n, t) => { t = String(t ?? ''); if (n.textContent !== t) n.textContent = t; };
const setHidden = (n, h) => { if (n.hidden !== h) n.hidden = h; };
const money = (n) => '$' + Math.abs(n).toLocaleString('en-US');
const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + money(n);
const tone = (n) => (n > 0 ? 'win-t' : n < 0 ? 'lose-t' : 'push-t');
const list = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
const DOT = ' · ';
const still = matchMedia('(prefers-reduced-motion: reduce)');
const canMove = () => !still.matches && !document.hidden && !!Element.prototype.animate;

// ---------- one motion system: these times and this curve are the only ones used ----------
const MS = { out: 120, fade: 200, slide: 300, deal: 380, chip: 420 };
const ease = 'cubic-bezier(.2,.7,.2,1)';
const fadeIn = (n, delay = 0) => { if (canMove()) n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MS.fade, delay, easing: 'ease-out', fill: 'backwards' }); };
/** Show or hide a layer with a fade. Layers sit on top of each other, so nothing around them moves. */
function swap(n, on) {
  if (on) {
    if (!n.hidden && !n._out) return;
    n._out?.cancel();
    n._out = null;
    n.inert = false;
    n.hidden = false;
    return fadeIn(n, MS.out - 20);        // what was there leaves first
  }
  if (n.hidden || n._out) return;
  if (!canMove()) { n.hidden = true; return; }
  n.inert = true;
  const a = n._out = n.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MS.out, fill: 'forwards' });
  const done = () => { if (n._out !== a) return; n._out = null; n.hidden = true; n.inert = false; a.cancel(); };
  a.onfinish = done;
  setTimeout(done, MS.out + 150);
}
/** What must wait for something still in the air: 'seat:hand', 'D' for the dealer, 'b' + seat for a bet. */
const holds = new Map();
const hold = (k, ms) => holds.set(k, Math.max(holds.get(k) || 0, performance.now() + ms));
const held = (k) => (holds.get(k) || 0) > performance.now() && canMove();
let holdTimer = 0;
function wakeForHolds() {
  clearTimeout(holdTimer);
  const now = performance.now();
  let next = Infinity;
  for (const [k, t] of holds) { if (t <= now) holds.delete(k); else next = Math.min(next, t); }
  if (next < Infinity) holdTimer = setTimeout(render, next - now + 1);
}

// ---------- storage (may be blocked) ----------
const mem = {};
const store = {
  get(k) { try { return localStorage.getItem('bj.' + k) ?? mem[k] ?? null; } catch { return mem[k] ?? null; } },
  set(k, v) { mem[k] = v; try { v == null ? localStorage.removeItem('bj.' + k) : localStorage.setItem('bj.' + k, v); } catch {} },
};

// ---------- sound: optional, the game must work without it ----------
let snd = null;
let gestured = false;
import('./sound.js?v=a1e1151e44').then((m) => { snd = m; drawMute(); }).catch(() => {});
function unlock() { gestured = true; try { snd?.unlock(); } catch {} }
for (const g of ['pointerdown', 'touchend', 'click', 'keydown']) addEventListener(g, unlock, { capture: true, passive: true });
function sound(name, delay = 0) {
  if (!snd || !gestured || document.hidden) return;
  const go = () => { try { snd.play(name); } catch {} };
  delay ? setTimeout(go, delay) : go();
}
function drawMute() {
  const m = !!snd?.isMuted();
  const b = $('b-mute');
  b.setAttribute('aria-pressed', String(!m));
  b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5Z" fill="currentColor"/>'
    + (m ? '<path d="m16 9.5 5 5m0-5-5 5"/>' : '<path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.2 6.5a7.8 7.8 0 0 1 0 11"/>') + '</svg>';
}
$('b-mute').onclick = () => { if (!snd) return; snd.setMuted(!snd.isMuted()); drawMute(); if (!snd.isMuted()) sound('chip'); };

// ---------- app state ----------
const net = new Net();
let S = null;                 // latest server state
let screen = 'boot';          // boot | enter | seats | in | elsewhere
let joining = false;          // hello or join in flight
let local = null;             // optimistic bet {bet, at, dirty}
let busy = null;              // the move just sent, until the server answers
let busyTimer = 0;
const params = new URLSearchParams(location.search);
const me = () => (S?.you ? S.seats[S.you.seat] : null);
const can = (a) => !!S?.you?.actions.includes(a) && net.status === 'online';

// ---------- network ----------
net.addEventListener('welcome', ({ detail: m }) => {
  joining = false;
  if (m.seat == null) {
    if (store.get('token')) {
      store.set('token', null); net.token = null;
      if (screen === 'in' || screen === 'boot') toast('Your seat was given up. Pick a seat to rejoin.');
    }
    S = m.state;
    show('seats');
    if (S.seats.length === 1 && !S.seats[0]) sit(0);
  } else show('in');
});
net.addEventListener('joined', ({ detail: m }) => {
  joining = false;
  store.set('token', m.token);
  store.set('tokenCode', net.code);
  store.set('game', 'blackjack');
  show('in');
});
net.addEventListener('state', ({ detail }) => onState(detail.state, detail.events));
net.addEventListener('created', ({ detail: m }) => { store.set('code', m.code); store.set('token', null); $('code').value = m.code; });
/** Back to the first screen with an empty code box, ready for another room. */
function goHome() {
  for (const k of ['token', 'tokenCode', 'code']) store.set(k, null);
  $('code').value = '';
  setText($('enter-err'), '');
  asking = joining = false;
  const wait = dealing() ? 700 : 80;                         // a host first tells the others that the room is closed
  closeSheet(); clearBusy(); net.close();
  setText($('boot-msg'), 'Back to all games');
  screen = 'boot'; S = null;
  document.body.dataset.screen = 'boot';
  render();
  setTimeout(() => location.assign('./'), wait);
}
addEventListener('pageshow', (e) => { if (e.persisted && net.stopped) location.reload(); });
net.addEventListener('left', goHome);
net.addEventListener('othergame', ({ detail: m }) => location.replace(m.game + '.html?room=' + m.code));
net.addEventListener('error', ({ detail: m }) => {
  joining = false; local = null; clearBusy();
  if (m.error === 'replaced') {
    setText($('boot-msg'), 'You opened the game somewhere else. Only one screen can hold your seat.');
    setHidden($('boot-btn'), false);
    closeSheet();
    return show('elsewhere');
  }
  const making = { code_taken: 'That code is in use. Pick another one.', bad_code_format: 'A room code is 4 digits.', too_many_rooms: 'Too many rooms are open. Join one or try later.', slow_down: 'Too many new rooms at once. Wait a minute and try again.' };
  if (screen === 'enter' && !['bad_code', 'locked_out', 'closed'].includes(m.error)) return setText($('enter-err'), making[m.error] || m.msg || 'That did not work.'), render();
  if (m.error === 'bad_code' || m.error === 'locked_out' || m.error === 'closed') {
    show('enter');
    setText($('enter-err'), m.error === 'closed' ? 'The host closed the room.' : m.error === 'bad_code' ? 'No open room with that code. Check it, and that the host has the game open.' : 'Too many wrong codes. Wait a few minutes and try again.');
    if (m.error !== 'locked_out') { store.set('token', null); store.set('code', null); $('code').value = ''; }
    return;
  }
  if (screen === 'seats') setText($('seats-err'), m.msg || 'That did not work.');
  else if (!['stale', 'wait', 'locked', 'not_locked'].includes(m.error)) toast(m.msg || 'That did not work.');
  render();
});
let netTimer = 0;
net.addEventListener('status', () => {
  clearBusy();
  clearTimeout(netTimer);
  if (net.status !== 'online') netTimer = setTimeout(drawNet, 700);
  drawNet(true);
  render();
});
function drawNet(soft) {
  const s = net.status, box = $('net');
  if (s === 'online' || net.stopped) return swap(box, false);
  if (soft === true && (box.hidden || box._out)) return;      // short blips never show
  const off = s === 'laptop_offline', seated = screen === 'in';
  setText(box.firstChild, off ? 'Waiting for the host' : navigator.onLine === false ? 'No signal' : seated ? 'Reconnecting' : 'Connecting');
  setHidden($('net-out'), !off || dealing());
  setText(box.children[1], off ? 'Their game is closed or their phone is locked. You rejoin by yourself.' : seated ? 'Your seat and chips are safe.' : 'Hold on a moment.');
  swap(box, true);
}

// ---------- screens ----------
function show(name) {
  screen = name;
  if (name === 'enter') ranked = false;
  if (name === 'enter') S = null;
  render();
}
function connect(token) {
  joining = true;
  net.connect(store.get('code'), token);
  render();
}
function enter(create) {
  if (joining) return;
  const name = $('name').value.replace(/\s+/g, ' ').trim(), box = create ? $('own') : $('code'), code = create && box.hidden ? '' : box.value.trim();
  if (!name) { setText($('enter-err'), 'Enter your name.'); return $('name').focus(); }
  if (!/^\d{4}$/.test(code) && !(create && !code)) { setText($('enter-err'), 'The room code is 4 digits.'); return box.focus(); }
  setText($('enter-err'), ''); setText($('seats-err'), '');
  store.set('name', name);
  document.activeElement?.blur();
  if (create) { joining = 'create'; net.connect(code, null, { create: true, seats: seatCount() }); return render(); }
  store.set('code', code);
  connect(store.get('tokenCode') === code ? store.get('token') : null);
}
const seatCount = countPicker($('count'), store);
$('create-btn').onclick = () => enter(true);
$('own-btn').onclick = () => { swap($('own'), true); setHidden($('own-btn'), true); $('own').focus(); };
$('own').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); enter(true); } };

/** Send the code and a link to friends: the phone's share sheet, or else the clipboard. */
async function share(btn) {
  const text = `Join my blackjack table. Room code ${net.code}`, url = location.origin + location.pathname + '?room=' + net.code;
  if (navigator.share) try { return await navigator.share({ title: 'Blackjack', text, url }); } catch (e) { if (e?.name === 'AbortError') return; }
  let ok = false;
  try { await navigator.clipboard.writeText(text + '\n' + url); ok = true; } catch {}
  setText(btn, ok ? 'Copied' : 'Code ' + net.code);
  setTimeout(() => setText(btn, 'Share'), 2000);
}
for (const id of ['lobby-share', 'sh-share']) $(id).onclick = () => share($(id));
$('enter-form').onsubmit = (e) => { e.preventDefault(); enter(false); };
for (const c of [$('code'), $('own')]) c.oninput = () => {
  const v = c.value.replace(/\D/g, '').slice(0, 4);
  if (v !== c.value) c.value = v;
  setText($('enter-err'), '');
};
$('seats-back').onclick = () => { joining = false; net.close(); show('enter'); };
$('boot-btn').onclick = () => {
  setHidden($('boot-btn'), true);
  setText($('boot-msg'), 'Getting your seat back');
  show('boot');
  connect(store.get('token'));
};
$('net-out').onclick = () => { joining = false; net.close(); show('enter'); };
$('start').onclick = () => send({ t: 'start' }, 'start');

function sit(seat) {
  if (joining) return;
  setText($('seats-err'), '');
  if (!net.send({ t: 'join', name: store.get('name'), seat })) return;
  joining = true;
  render();
  setTimeout(() => { if (joining && screen === 'seats') { joining = false; render(); } }, 4000);
}

/** Send a move once. The buttons stay dead until the server answers. */
function send(msg, tag) {
  if (busy || !net.send(msg)) return false;
  busy = tag;
  clearTimeout(busyTimer);
  busyTimer = setTimeout(() => { busy = null; render(); }, 2000);
  render();
  return true;
}
function clearBusy() { busy = null; clearTimeout(busyTimer); }

const seatRows = { 'seat-list': [], 'lobby-list': [] };
const nameKey = (n) => (n || '').normalize('NFKC').toLowerCase();
function drawSeatRows(id, button) {
  const box = $(id), rows = seatRows[id];
  const same = S.seats.find((p) => p && nameKey(p.name) === nameKey(store.get('name')));
  box.classList.toggle('many', S.seats.length > 4);
  while (rows.length > S.seats.length) rows.pop().remove();
  for (let i = 0; i < S.seats.length; i++) {
    let r = rows[i];
    if (!r) {
      r = rows[i] = el(button ? 'button' : 'div', 'seat-row');
      if (button) { r.type = 'button'; r.onclick = () => sit(i); }
      const w = el('div', 'w');
      w.append(el('b'), el('span'));
      r.append(el('span', 'n', i + 1), w);
      if (!button) {
        const k = el('button', 'kick', 'Remove');
        k.type = 'button';
        k.onclick = () => net.send({ t: 'kick', seat: i });
        r.append(k);
      }
      box.append(r);
    }
    const p = S.seats[i], w = r.children[1], isMe = !button && S.you?.seat === i;
    const back = button && p && !p.connected && same === p;
    r.classList.toggle('open', !p);
    r.classList.toggle('mine', isMe);
    setText(w.children[0], p ? p.name : 'Open seat');
    setText(w.children[1], !p ? (button ? 'Tap to sit here' : 'Waiting for a player')
      : back ? 'This is you. Tap to rejoin'
      : [isMe && 'You', S.hostSeat === i && 'Host', !p.connected && 'Away'].filter(Boolean).join(DOT) || (button ? 'Taken' : 'Ready'));
    if (button) r.disabled = joining || (!!p && !back) || (!p && !!same && !same.connected);
    else setHidden(r.children[2], !(p && !p.connected && S.you?.isHost));
  }
}

// ---------- countdown rings ----------
const rings = new Set();
function makeRing() {
  const r = el('div', 'ring');
  r.setAttribute('aria-hidden', 'true');
  r.innerHTML = '<svg viewBox="0 0 40 40"><circle class="bgc" cx="20" cy="20" r="17"/><circle class="fg" cx="20" cy="20" r="17" pathLength="100" stroke-dasharray="100 100"/></svg><span></span>';
  rings.add(r);
  return r;
}
let lastTick = '';
function drawRings() {
  if (!S || screen !== 'in') return;
  const on = S.deadline != null && S.deadlineTotal > 0 && !S.seats.every((p) => !p || p.out);      // nobody to wait for: no clock
  const left = on ? Math.max(0, S.deadline - net.now()) : 0;
  const secs = Math.min(Math.ceil(left / 1000), Math.ceil((S.deadlineTotal || 0) / 1000));
  for (const r of rings) {
    r.classList.toggle('off', !on);
    if (!on) continue;
    r.querySelector('.fg').style.strokeDashoffset = String(100 - Math.min(100, (left / S.deadlineTotal) * 100));
    r.classList.toggle('low', secs <= 5);
    setText(r.lastChild, secs);
  }
  const mineNow = can('hit') || can('insurance') || can('lock');
  const key = S.deadline + ':' + secs;
  if (on && mineNow && secs <= 5 && secs > 0 && lastTick !== key) { lastTick = key; sound('tick'); }
}
setInterval(drawRings, 200);
$('st-ring').append(makeRing());

// ---------- hands ----------
/** A row of cards. Existing cards are kept; only what changed is touched. */
class CardRow {
  constructor(box) { this.box = box; this.items = []; this.fresh = []; }
  update(cards, { width, w, ratio = 0.58, left = false }) {
    const n = cards.length;
    this.fresh = [];
    this.box.style.setProperty('--card-w', w + 'px');
    const step = n > 1 ? Math.min(w * ratio, (width - w) / (n - 1)) : 0;
    const x0 = left ? 0 : Math.max(0, (width - (w + step * (n - 1))) / 2);
    cards.forEach((c, i) => {
      const id = c.hidden ? 'hidden' : c.r + c.s;
      const x = Math.round(x0 + i * step) + 'px';     // whole pixels, so a landed card stays sharp
      let it = this.items[i];
      if (it && it.id === 'hidden' && id !== 'hidden') { flip(it.card, c); it.id = id; }
      if (it && it.id !== id) { it.slot.remove(); it = null; }
      if (!it) {
        const slot = el('div', 'slot'), card = cardEl(c);
        slot.append(card);
        slot.style.left = x;
        slot.style.zIndex = i;
        this.box.append(slot);
        it = this.items[i] = { slot, card, id };
        this.fresh.push(it);
      } else if (it.slot.style.left !== x) it.slot.style.left = x;
    });
    while (this.items.length > n) this.items.pop().slot.remove();
  }
}

const RESULT = { win: 'WIN', lose: 'LOSE', push: 'PUSH', blackjack: 'BLACKJACK', bust: 'BUST' };
const tall = matchMedia('(min-height: 760px) and (orientation: portrait)');
const seatUI = [];      // the element group that shows each seat

function makeHand() {
  const root = el('div', 'hand'), cards = el('div', 'cards'), foot = el('div', 'foot');
  const tot = el('b', 'tot'), chips = el('span', 'chips'), amt = el('span', 'amt'), res = el('span', 'res');
  root.setAttribute('role', 'group');
  foot.append(tot, chips, amt, res);
  root.append(cards, foot);
  return { root, row: new CardRow(cards), foot, tot, chips, amt, res };
}
/** maxH keeps a tall stack inside its line instead of over the cards. */
function setStack(box, amount, maxH = 0, base = 0) {
  const key = amount + '/' + maxH;
  if (box.dataset.v === key) return;
  box.dataset.v = key;
  box.replaceChildren();
  if (!(amount > 0)) return;
  const s = stackEl(amount);
  if (maxH) s.style.setProperty('--chip-d', Math.min(base, Math.floor(maxH / (0.6 + 0.12 * columnSize(amount)))) + 'px');
  box.append(s);
}
/** Chips in the tallest column of the stack that stackEl draws. */
function columnSize(amount) {
  const n = Math.min(16, breakdown(amount).length);
  return n > 8 ? Math.ceil(n / 2) : n;
}
function totalText(h) {
  if (!h.cards.length) return '';
  return h.soft && h.status === 'playing' && h.total < 21 && h.total > 11 ? `${h.total - 10}/${h.total}` : String(h.total);
}

function drawHands(ui, p, big) {
  const hands = p.hands, n = hands.length, W = ui.area.clientWidth, H = ui.area.clientHeight, box = ui.box;
  box.classList.toggle('multi', n > 1);
  while (ui.hands.length > n) ui.hands.pop().root.remove();
  if (!n || !W) return;
  // One or two hands sit side by side, three or four go in a 2 by 2 grid. There the total goes
  // beside or under the cards, whichever leaves the cards bigger.
  // With many players a seat has room for one line: cards with the total beside or on top of them.
  const tiny = !big && S.seats.length > 3 && H < (n > 2 ? 100 : 62);
  ui.root.classList.toggle('tiny', tiny);
  box.classList.toggle('many', tiny && n > 2);              // three or four hands: only their totals fit
  const cols = n > 2 ? 2 : n, rows = n > 2 ? 2 : 1, gx = big ? 14 : tiny ? 4 : 8, gy = big ? 10 : tiny ? 2 : 4;
  box.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
  box.style.gridTemplateRows = `repeat(${rows}, minmax(0, 1fr))`;
  box.style.gap = `${gy}px ${gx}px`;
  const cw = (W - gx * (cols - 1)) / cols, ch = (H - gy * (rows - 1)) / rows;
  const footH = tall.matches ? (big ? 34 : 28) : big ? 28 : 24, beside = cw - (big ? 68 : 31);
  const fit = (h, room, k) => Math.floor(Math.max(16, Math.min(big ? 112 : 64, h / 1.4, room * k)));
  const wUnder = fit(ch - footH, cw, 0.56), wBeside = fit(ch, beside, big ? 0.5 : 0.56);
  const side = tiny || (n > 2 && wBeside >= wUnder), inner = tiny && n > 1 ? cw : side ? beside : cw;
  const w = tiny ? Math.floor(Math.max(12, Math.min((n > 1 ? ch - 16 : ch) / 1.4, inner * 0.62, 40))) : side ? wBeside : wUnder;
  const acting = S.phase === 'playing' && S.turn?.seat === p.seat, betting = S.phase === 'betting';
  const bet = betting ? (big ? myBet() : p.bet) : 0, passing = betting && p.locked && !bet;
  hands.forEach((h, i) => {
    let u = ui.hands[i];
    if (!u) { u = ui.hands[i] = makeHand(); box.append(u.root); }
    const on = acting && S.turn.hand === i;
    u.root.classList.toggle('side', side);
    u.root.classList.toggle('on', on);
    u.root.classList.toggle('idle', (n > 1 && acting && !on) || passing);
    u.root.classList.toggle('mini', w < 34);
    // A long hand gets smaller cards before it hides their ranks.
    const cw1 = Math.floor(Math.max(w * 0.62, Math.min(w, inner / (1 + (big ? 0.46 : 0.54) * (h.cards.length - 1)))));
    u.row.update(h.cards, { width: inner, w: cw1, left: side, ratio: big ? 0.58 : 0.66 });
    // The line under the cards changes when the card or the chips land, not before.
    if (held(p.seat + ':' + i)) return;
    if (!u.drawn) { u.drawn = true; fadeIn(u.foot); }
    setText(u.tot, tiny && h.cards.length ? String(h.total) : totalText(h));
    const out = h.result?.outcome ?? (h.status === 'bust' ? 'bust' : null);
    u.tot.className = 'tot' + (out ? ' r-' + out : '');
    // What is on the table: the bet, then the payout after a win and nothing after a loss.
    // While betting it is the bet so far, less any chips still in the air.
    if (big) inAir = canMove() ? inAir.filter((c) => c.until > performance.now()) : [];
    const laid = !betting ? h.bet : big ? Math.max(0, bet - inAir.reduce((t, c) => t + c.amount, 0)) : bet;
    if (big || !held('b' + p.seat)) setStack(u.chips, side ? 0 : h.result ? h.result.payout : laid, footH - 4, tall.matches ? (big ? 32 : 24) : big ? 26 : 20);
    setHidden(u.chips, side || h.result?.payout === 0 || (!big && (n > 1 || h.result?.outcome === 'blackjack')));
    u.chips.classList.toggle('open', betting && !u.chips.firstChild);
    const natural = h.status === 'blackjack' && !h.result, short = n > 1 && !big;
    const line = !h.result ? (natural ? 'BLACKJACK' : out === 'bust' ? 'BUST' : '')
      : out === 'push' ? 'PUSH' : (short || (side && ch < 60) ? '' : (!big && W < 140 && out === 'blackjack' ? 'BJ' : RESULT[out]) + (side ? '\n' : ' ')) + signed(h.result.net);
    // A paid blackjack is the longest line, so in a small panel it gets the row to itself.
    const alone = !big && n === 1 && out === 'blackjack';
    setHidden(u.tot, alone);
    if (line && u.line !== line) fadeIn(u.res);
    u.line = line;
    setText(u.res, line);
    u.res.className = 'res ' + (natural ? 'blackjack' : out || '');
    setHidden(u.res, !line);
    setText(u.amt, !betting ? money(h.bet) : bet ? money(bet) + (p.locked && !big ? ' locked' : '') : p.locked ? 'Sitting out' : big ? 'Your bet' : p.connected ? 'Choosing a bet' : 'Away');
    u.amt.classList.toggle('note', betting && (!bet || (!big && !p.locked)));
    setHidden(u.amt, !!line || (!side && cw < 66));
    if (!side) fitFoot(u, h.result?.net ? signed(h.result.net) : '');
    u.root.setAttribute('aria-label', `${n > 1 ? `Hand ${i + 1}: ` : ''}${h.cards.map(cardName).join(', ')}. Total ${h.total}. Bet ${money(betting ? bet : h.bet)}. ${line}`);
  });
}

/** Keep the line under the cards inside its column: drop the chip picture, then tighten, then drop the word. */
function fitFoot(u, amount) {
  const room = u.foot.clientWidth;
  if (!room) return;
  const need = () => { const v = [...u.foot.children].filter((c) => c.offsetWidth); return v.reduce((n, c) => n + c.offsetWidth, 0) + (v.length - 1) * parseFloat(getComputedStyle(u.foot).columnGap || 0); };
  u.foot.classList.remove('nochip', 'tight');
  if (need() <= room) return;
  u.foot.classList.add('nochip');
  if (need() <= room) return;
  u.foot.classList.add('tight');
  if (need() > room && amount && !u.res.hidden) setText(u.res, amount);
  if (need() > room) setHidden(u.tot, true);
}

const dealerRow = new CardRow($('d-cards'));
function drawDealer() {
  const d = S.dealer, sec = $('dealer'), n = d.cards.length;
  const W = sec.clientWidth - 104, H = sec.clientHeight - 50;      // clear of the shoe on both sides
  if (W > 0) {
    const w = Math.max(36, Math.min(96, H / 1.4, (sec.clientWidth - 104) / 2.07)), ratio = n > 3 ? 0.62 : 1.07;
    dealerRow.update(d.cards, { width: W, w: Math.floor(Math.max(36, Math.min(w, W / (1 + 0.5 * (n - 1))))), ratio });
  }
  if (!held('D')) setText($('d-tot'), n && d.total != null ? (d.blackjack ? 'Blackjack' : d.total) : '');
  $('d-cards').setAttribute('aria-label', 'Dealer: ' + (d.cards.map(cardName).join(', ') || 'no cards'));
}
$('d-cards').setAttribute('role', 'group');

// ---------- other players ----------
function makeSeat() {
  const root = el('div', 'seat'), h1 = el('div', 'sh1'), h2 = el('div', 'sh2');
  const name = el('b'), chips = el('span', 'c'), reb = el('span'), area = el('div', 'area'), box = el('div', 'hands'), spot = el('div', 'spot');
  const st = el('span', 'st-chips'), sm = el('small'), ring = makeRing(), empty = el('span', 'e', 'Open seat');
  const circle = el('div', 'circle');
  h1.append(name); h2.append(chips, reb); circle.append(st); spot.append(circle, sm); area.append(box, spot);
  root.append(h1, h2, area, ring, empty);
  $('others').append(root);
  return { root, h1, h2, name, chips, reb, area, box, spot, circle, st, sm, ring, empty, hands: [] };
}
const panels = [];
const mine = { root: $('me'), chips: $('m-chips'), area: $('m-area'), box: el('div', 'hands'), spot: el('div', 'spot'), circle: el('div', 'circle'), st: el('span', 'st-chips'), hint: el('span'), sm: el('span'), hands: [] };
mine.circle.append(mine.st, mine.hint);
mine.spot.append(mine.circle, mine.sm);
mine.area.append(mine.box, mine.spot);

function resetSeat(ui) {
  ui.hands.forEach((h) => h.root.remove());
  ui.hands.length = 0;
}
/** A finished round fades out while the next one is already drawn underneath. */
function leaveTable(node) {
  node.inert = true;
  node.setAttribute('aria-hidden', 'true');
  node.classList.add('old');
  const a = node.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-10px)' }], { duration: MS.slide, easing: ease, fill: 'forwards' });
  const done = () => node.remove();
  a.onfinish = done;
  setTimeout(done, MS.slide + 200);
}
function clearRound(next, all) {
  for (const ui of new Set(seatUI)) {
    if (!ui?.hands.length || (!all && next.seats[seatUI.indexOf(ui)]?.hands.length)) continue;
    const old = ui.box;
    ui.hands.forEach((h) => { h.chips.style.visibility = 'hidden'; });     // these slide away on their own
    ui.hands = [];
    ui.box = el('div', 'hands');
    old.after(ui.box);
    leaveTable(old);
  }
  if (all && dealerRow.items.length) {
    const box = $('d-cards'), old = box.cloneNode(true);
    old.removeAttribute('id');
    dealerRow.items.forEach((i) => i.slot.remove());
    dealerRow.items = [];
    old.style.cssText += `;position:absolute;left:${box.offsetLeft}px;top:${box.offsetTop}px;width:${box.offsetWidth}px`;
    box.after(old);
    leaveTable(old);
  }
}

// ---------- wealth colours ----------
let ranks = [], ranked = false;
/** Ties share the better place, nobody is coloured while all are equal, and only a settled round changes it. */
function drawRanks() {
  if ((!ranked || S.phase === 'betting' || S.phase === 'results') && !held('rank')) {
    const all = S.seats.filter(Boolean), w = all.map(worth), level = w.every((x) => x === w[0]);
    ranks = S.seats.map((p) => (!p ? null : p.out ? 'out' : level ? null : 1 + w.filter((x) => x > worth(p)).length));
    ranked = true;
  }
  S.seats.forEach((p, i) => { if (seatUI[i]) setRank(i === S.you?.seat ? $('me').firstElementChild : seatUI[i].root, p && ranks[i]); });
}
const setRank = (n, r) => { if (r == null) delete n.dataset.rank; else if (n.dataset.rank !== String(r)) n.dataset.rank = r; };
function drawOthers() {
  const ids = [...S.seats.keys()].filter((i) => i !== S.you?.seat), crowd = ids.length > 2;
  while (panels.length < ids.length) panels.push(makeSeat());
  while (panels.length > ids.length) panels.pop().root.remove();
  if (seatUI.length !== S.seats.length) { panels.forEach((ui) => { resetSeat(ui); ui.id = null; }); seatUI.length = S.seats.length; }
  document.body.dataset.phase = S.phase;
  if (document.body.dataset.seats !== String(S.seats.length)) document.body.dataset.seats = S.seats.length;
  ids.forEach((id, k) => {
    const ui = panels[k], p = S.seats[id], turn = !!p && S.phase === 'playing' && S.turn?.seat === id;
    if (ui.id !== id || ui.who !== p?.name) { resetSeat(ui); ui.id = id; ui.who = p?.name; }
    seatUI[id] = ui;
    ui.root.classList.toggle('empty', !p);
    ui.root.classList.toggle('turn', turn);
    ui.root.classList.toggle('ready', !!p?.locked && p.bet > 0);
    ui.root.classList.toggle('away', !!p && !p.connected);
    for (const x of [ui.h1, ui.h2, ui.area]) setHidden(x, !p);
    setHidden(ui.empty, !!p);
    if (!p) return;
    setText(ui.name, p.name);
    setText(ui.chips, money(p.chips));
    setText(ui.reb, p.connected ? '' : 'Away');
  });
  ids.forEach((id, k) => {
    const ui = panels[k], p = S.seats[id];
    if (!p) return;
    drawHands(ui, p, false);
    const bare = !p.hands.length, betting = S.phase === 'betting';
    swap(ui.spot, bare);
    setHidden(ui.st, !betting || !p.bet);
    if (!bare) return;
    if (!held('b' + id)) setStack(ui.st, betting ? p.bet : 0);
    setText(ui.sm, p.out ? 'Out' : !betting ? 'Sitting out' : p.locked ? (p.bet ? money(p.bet) + (crowd ? '' : ' locked') : 'Sitting out') : p.bet ? money(p.bet) : !p.connected ? 'Away' : crowd ? 'Choosing' : 'Choosing a bet');
  });
}

// ---------- my seat ----------
const total = (p) => p.chips + p.bet;
const myBet = () => local?.bet ?? me()?.bet ?? 0;
let inAir = [];                 // chips on their way to my spot: {amount, until}

function drawMe() {
  const p = me(), betting = S.phase === 'betting', bet = myBet();
  seatUI[p.seat] = mine;
  setText($('m-name'), p.name);
  setText(mine.chips, money(betting ? total(p) - bet : p.chips));
  drawHands(mine, p, true);
  const bare = !p.hands.length;
  swap(mine.spot, bare);
  setHidden(mine.st, !betting || !bet);
  if (!bare) return;
  inAir = canMove() ? inAir.filter((c) => c.until > performance.now()) : [];
  setStack(mine.st, betting ? Math.max(0, bet - inAir.reduce((n, c) => n + c.amount, 0)) : 0);
  setHidden(mine.hint, betting && bet > 0);
  setText(mine.hint, p.out ? 'Out' : betting && !p.locked ? 'Your bet' : 'Sitting out');
  setText(mine.sm, betting && bet ? money(bet) : '');
}

// ---------- betting ----------
const tray = [];
function buildTray() {
  if (tray.length === S.chipValues.length) return;
  $('tray').replaceChildren(); tray.length = 0;
  for (const v of S.chipValues) {
    const b = el('button', 'chipb'), c = el('span', 'chip');
    b.type = 'button';
    b.setAttribute('aria-label', `Add ${money(v)}`);
    c.innerHTML = chipSVG(v);
    b.append(c);
    b.onclick = () => {
      if (!can('bet') || total(me()) - myBet() < v) return;
      tossChip(c, v);
    };
    tray.push({ v, b });
    $('tray').append(b);
  }
}

/** Where the top chip of a stack with this amount lies on the spot. */
function topOfStack(ui, amount) {
  const pile = ui.hands[0]?.chips, at = pile && !pile.hidden && (pile._go?.to || place(pile));
  if (at) {                                  // beside the first card
    const d = tall.matches ? (ui === mine ? 32 : 24) : ui === mine ? 26 : 20;
    return { left: at.x - d / 2, top: at.y + pile.offsetHeight / 2 - d / 2, width: d, height: d };
  }
  if (ui.hands.length) { const f = rect(ui.hands[0].foot); return f && { left: f.left + f.width / 2 - 13, top: f.top + f.height / 2 - 13, width: 26, height: 26 }; }
  const c = rect(ui.circle), d = parseFloat(getComputedStyle(ui.st).getPropertyValue('--chip-d')) || 58;
  if (!c) return null;
  const all = Math.min(16, breakdown(amount).length), n = all > 8 ? Math.floor(all / 2) : all;
  const x = c.left + c.width / 2 + (all > 8 ? d * 0.44 : 0), base = c.top + c.height / 2 + d * 0.36;
  return { left: x - d / 2, top: base - d * (0.3 + 0.12 * n) - d / 2, width: d, height: d };
}
/** A tapped chip flies to the top of the stack, tips over, and only then becomes part of it. */
function tossChip(c, v) {
  const from = rect(c), next = myBet() + v;
  if (canMove()) { inAir.push({ amount: v, until: performance.now() + MS.slide - 10 }); hold('air' + (tosses++ % 8), MS.slide); }
  setBet(next);
  sound('chip');
  const to = topOfStack(mine, next);
  if (to) flyNode(c.cloneNode(true), from, to, { ms: MS.slide, end: to.width / from.width, flat: true, fade: 0 });
}
/** Repeat and all in: the stack slides from my balance. Clear: it slides back. */
function slideBet(v) {
  const had = myBet(), chips = rect(mine.chips), spot = topOfStack(mine, 0), d = spot?.width;
  if (canMove() && chips && spot) {
    if (v > had) {
      inAir = [{ amount: v - had, until: performance.now() + MS.slide - 10 }];
      hold('air', MS.slide);
      flyStack(v - had, chips, spot, { ms: MS.slide, d, start: 0.45, fade: 0 });
    } else { inAir = []; flyStack(had - v, spot, chips, { ms: MS.slide, d, end: 0.45 }); }
  }
  setBet(v);
  sound('chips');
}
let betTimer = 0, lastBetSent = 0, tosses = 0;
function setBet(v) {
  const p = me();
  if (!p || !can('bet')) return;
  local = { bet: Math.max(0, Math.min(total(p), v)), at: Date.now(), dirty: true };
  clearTimeout(betTimer);
  const wait = 120 - (Date.now() - lastBetSent);
  if (wait <= 0) flushBet(); else betTimer = setTimeout(flushBet, wait);
  render();
}
function flushBet() {
  clearTimeout(betTimer);
  if (!local?.dirty) return true;
  if (!net.send({ t: 'bet', amount: local.bet })) { local = null; render(); return false; }
  local.dirty = false;
  local.at = lastBetSent = Date.now();
  setTimeout(() => { if (local && !local.dirty && Date.now() - local.at > 1400) { local = null; render(); } }, 1500);
  return true;
}
function lock() { if (!busy && can('lock') && flushBet()) send({ t: 'lock' }, 'lock'); }
$('b-clear').onclick = () => { if (can('bet')) slideBet(0); };
$('b-repeat').onclick = () => { if (can('bet')) slideBet(me().lastBet); };
$('b-allin').onclick = () => { if (can('bet')) slideBet(total(me())); };
$('b-lock').onclick = lock;
$('b-sit').onclick = () => { if (!busy && can('lock')) { if (myBet()) slideBet(0); lock(); } };
$('b-unlock').onclick = () => send({ t: 'unlock' }, 'unlock');
// The host can send everyone back to $10,000. One confirm step, in the tray, wherever it was asked from.
let asking = false;
const ask = (on) => { asking = on; render(); };
$('b-again').onclick = $('st-again').onclick = () => { if (can('restart')) S.winners ? send({ t: 'restart' }, 'restart') : ask(true); };
$('b-leave').onclick = () => ask(asking === 'leave' ? false : 'leave');
$('b-restart').onclick = () => { if (can('restart')) ask(true); };
$('sh-again').onclick = () => { if (can('restart')) { closeSheet(); ask(true); } };
$('b-ask-no').onclick = () => ask(false);
$('b-ask-yes').onclick = () => { if (asking === 'leave') { if (!net.send({ t: 'leave' })) goHome(); return; } if (can('restart')) send({ t: 'restart' }, 'restart'); };
$('b-ins-yes').onclick = () => { if (can('insurance')) send({ t: 'insurance', take: true }, 'insurance'); };
$('b-ins-no').onclick = () => { if (can('insurance')) send({ t: 'insurance', take: false }, 'insurance'); };
for (const b of $('p-act').children) b.onclick = () => { if (S.turn && can(b.dataset.a)) send({ t: 'act', a: b.dataset.a, seq: S.turn.seq }, 'act'); };

// ---------- controls: what I can do, or who we are waiting for ----------
let drawnPhase = '';
/** Moves the status line between its two places by fading, never by jumping. */
function setCtl(cls) {
  const c = $('ctl');
  if (c.dataset.at === cls) return;
  if (c.dataset.at && canMove()) {
    const s = $('status'), old = s.cloneNode(true);
    for (const n of [old, ...old.querySelectorAll('[id],[role]')]) { n.removeAttribute('id'); n.removeAttribute('role'); }
    old.className = 'status ' + c.dataset.at;
    old.setAttribute('aria-hidden', 'true');
    old.inert = true;
    s.before(old);
    const a = old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MS.out, fill: 'forwards' }), done = () => old.remove();
    a.onfinish = done;
    setTimeout(done, MS.out + 150);
    fadeIn(s, MS.out - 20);
  }
  c.dataset.at = cls;
  $('status').className = 'status ' + cls;
}
function drawControls() {
  const p = me(), acts = S.you.actions, ph = S.phase, others = S.seats.filter((q) => q && q !== p);
  const waiting = (f) => others.filter((q) => q.connected && f(q)).map((q) => q.name);
  let pane = null, title = '', sub = '', cls = 'wait', color = '';
  // While a card is on its way to the hand being played, the words and buttons stay as they were.
  const flying = (ph === 'playing' && drawnPhase === ph && S.turn && held(S.turn.seat + ':' + S.turn.hand)) || (ph === 'dealer' && held('D'));
  $('ctl').classList.toggle('sent', !!busy || !!flying);
  if (flying && !asking) { for (const b of $('p-act').children) b.disabled = !!busy || !acts.includes(b.dataset.a); return; }
  drawnPhase = ph;
  const seated = S.seats.filter(Boolean), host = S.seats[S.hostSeat]?.name || 'the host';
  if (!acts.includes('restart') && asking !== 'leave') asking = false;
  setHidden($('b-restart'), !S.you.isHost);
  if (S.winners && asking !== 'leave') asking = false;
  setText($('b-ask-yes'), asking === 'leave' ? 'Leave game' : 'Start again');
  if (asking === 'leave') {
    pane = 'ask'; cls = 'top'; title = 'Leave the game?';
    sub = dealing() ? 'You go back to the home screen. You are the host, so the room closes for everyone.' : 'You go back to the home screen. Your chips are kept if you come back with the same name.';
  } else if (S.winners?.length && !held('win')) {
    const w = S.winners, names = w.map((q) => q.name), even = w.every((q) => q.chips === w[0].chips);
    title = (w.length > 1 ? `${list(names)} share the win` : w[0].seat === p.seat ? 'You win the game' : `${names[0]} wins the game`) + (even ? DOT + money(w[0].chips) : '');
    sub = 'New game starting soon'; color = 'gold-t';
    if (acts.includes('restart')) { pane = 'again'; cls = 'top'; }
  } else if (asking) {
    pane = 'ask'; cls = 'top'; title = 'Start the game again?'; sub = 'Fresh game from round 1. Everyone goes back to ' + money(S.startChips || 10000) + '.';
  } else if (p.out && !p.hands.length) {
    title = 'You are out of chips';
    sub = p.back ? `You are back next round with ${money(p.back)}` : 'You are back next round';
  } else if (ph === 'betting') {
    if (p.locked) {
      pane = 'locked';
      title = p.bet ? `You are in for ${money(p.bet)}` : 'Sitting out this round';
      const w = waiting((q) => !q.locked && !q.out);
      sub = w.length ? `Waiting for ${people(w)}` : 'Waiting for the next deal';
    } else {
      pane = 'bet'; cls = 'top';
      const bet = myBet(), free = total(p) - bet;
      title = 'Place your bet';
      sub = 'Tap chips to build your bet';
      buildTray();
      for (const { v, b } of tray) b.disabled = free < v;
      setText($('b-repeat'), p.lastBet ? `Repeat ${money(p.lastBet)}` : 'Repeat bet');
      $('b-clear').disabled = !bet;
      $('b-repeat').disabled = !p.lastBet || p.lastBet > total(p) || bet === p.lastBet;
      $('b-allin').disabled = free === 0;
      $('b-lock').disabled = bet < S.minBet || !!busy;
      $('b-sit').disabled = !!busy;
    }
  } else if (ph === 'dealing') {
    title = 'Dealing';
    if (!p.inRound) sub = 'You can bet in the next round';
  } else if (ph === 'insurance') {
    if (acts.includes('insurance')) {
      const cost = Math.floor((p.hands[0]?.bet || 0) / 2);
      pane = 'ins'; cls = 'top'; title = 'Insurance?';
      sub = `The dealer shows an ace. Costs ${money(cost)} and pays 2 to 1 if the dealer has blackjack.`;
      setText($('b-ins-yes').lastChild, money(cost));
    } else {
      const w = waiting((q) => q.inRound && !q.insuranceDecided);
      title = w.length ? `Waiting for ${people(w)}` : 'Insurance is closed';
      sub = p.insurance ? `You are insured for ${money(p.insurance)}` : 'Deciding on insurance';
    }
  } else if (ph === 'peek') {
    title = 'Checking for blackjack';
    if (p.insurance) sub = `You are insured for ${money(p.insurance)}`;
  } else if (ph === 'playing') {
    const t = S.turn, q = t && S.seats[t.seat], h = q?.hands[t.hand];
    const which = q?.hands.length > 1 ? `Hand ${t.hand + 1} of ${q.hands.length}` : '';
    if (!h) title = 'Next player';
    else if (q === p && acts.includes('hit')) {
      pane = 'act'; cls = 'top';
      title = 'Your turn' + (which && DOT + which.toLowerCase());
      sub = `You have ${totalText(h).replace('/', ' or ')}, dealer shows ${S.dealer.cards[0]?.r === 'A' ? 'an ace' : S.dealer.total}`;
      $('p-act').classList.toggle('pair', acts.includes('split'));
      for (const b of $('p-act').children) {
        setHidden(b, !acts.includes(b.dataset.a));
        b.disabled = !!busy;
        const s = b.querySelector('small');
        if (s) setText(s, '+' + money(h.bet));
      }
    } else if (q === p) {
      title = h.status === 'bust' ? 'Bust' : h.total === 21 ? '21' : h.status === 'stood' ? `You stand on ${h.total}` : 'Splitting';
      sub = which;
    } else {
      title = `Waiting for ${q.name}`;
      sub = [which, h.cards.length && (h.status === 'bust' ? `Bust with ${h.total}` : `Has ${totalText(h).replace('/', ' or ')}`)].filter(Boolean).join(DOT);
    }
  } else if (ph === 'dealer') {
    title = S.dealer.blackjack ? 'Dealer has blackjack' : 'Dealer plays';
    if (!S.dealer.blackjack) sub = 'Dealer stands on 17';
  } else if (ph === 'results') {
    const n = p.roundNet, ins = S.history[0]?.players.find((q) => q.seat === p.seat)?.insuranceNet || 0;
    const d = S.dealer.blackjack ? 'Dealer has blackjack' : S.dealer.total > 21 ? `Dealer busts with ${S.dealer.total}` : `Dealer has ${S.dealer.total}`;
    title = n == null ? 'Round over' : n > 0 ? `You won ${money(n)}` : n < 0 ? `You lost ${money(n)}` : 'You broke even';
    if (n != null) color = tone(n);
    sub = p.out && p.back ? `Out of chips. You are back next round with ${money(p.back)}` : d + (ins ? DOT + `Insurance ${signed(ins)}` : '');
  }
  for (const k of ['bet', 'locked', 'act', 'ins', 'again', 'ask']) swap($('p-' + k), k === pane);
  for (const b of ['b-unlock', 'b-again', 'b-ins-yes', 'b-ins-no']) $(b).disabled = !!busy;
  $('b-ask-yes').disabled = !!busy && asking !== 'leave';   // leaving always works
  setHidden($('st-again'), !(pane === 'bet' && acts.includes('restart') && others.length && others.every((q) => q.out)));
  const t = $('st-title'), said = t.textContent, moved = $('ctl').dataset.at !== cls;
  setCtl(cls);
  if (t.className !== color) t.className = color;
  setText(t, title);
  setText($('st-sub'), sub);
  if (!moved && said !== title) fadeIn(t.parentNode);
}

// ---------- render ----------
function render() {
  let view = screen === 'elsewhere' ? 'boot' : screen;
  if (view === 'in') view = !S?.you ? 'boot' : S.phase === 'lobby' ? 'lobby' : 'game';
  if (view === 'seats' && !S) view = 'boot';
  const cur = document.body.dataset.screen;       // no flash of the loading screen between two steps of joining
  if (view === 'boot' && screen !== 'elsewhere' && (cur === 'enter' || (cur === 'seats' && S))) view = cur;
  if (cur !== view) document.body.dataset.screen = view;
  for (const v of ['boot', 'enter', 'seats', 'lobby', 'game']) swap($(v), v === view);
  if (view === 'enter') { $('enter-btn').disabled = $('create-btn').disabled = !!joining; setText($('enter-btn'), joining && joining !== 'create' ? 'Joining' : 'Join'); setText($('create-btn'), joining === 'create' ? 'Creating' : 'Create room'); }
  if (view === 'seats') {
    setText($('seats-as'), `Playing as ${store.get('name') || ''}`);
    drawSeatRows('seat-list', true);
  }
  if (view === 'lobby') {
    const host = S.seats[S.hostSeat], n = S.seats.filter(Boolean).length;
    setText($('lobby-title'), net.code);
    setText($('lobby-sub'), S.you.isHost ? (n < S.seats.length ? n + ' of ' + S.seats.length + ' in. You can start any time' : 'Everyone is in') : `Waiting for ${host ? host.name : 'the host'} to start`);
    drawSeatRows('lobby-list', false);
    setHidden($('start'), !S.you.isHost);
    setText($('lobby-goal'), 'Everyone starts with ' + money(S.startChips || 10000) + '. First to ' + money(S.target) + ' wins.');
    $('start').disabled = !!busy || !can('start');
  }
  if (view === 'game') {
    setText($('round').firstChild, S.round ? `Round ${S.round}` : '');
    setText($('goal'), 'Goal ' + money(S.target));
    const was = splitFrom.size ? new Map([...places(), ...splitFrom]) : places();
    splitFrom.clear();
    drawDealer(); drawOthers(); drawMe(); drawRanks(); drawControls(); drawRings();
    glide(was);
  }
  if (!$('sheet').hidden) S ? drawSheet() : closeSheet();
  wakeForHolds();
}

function onState(next, events) {
  if (!next) return;
  const prev = S, pre = events.length && screen === 'in' ? capture(prev, events) : null;
  // Somebody else's bet must not wake a button I have just pressed.
  if (events.some((e) => e.e === 'restart') || !events.length || next.phase !== prev?.phase || next.turn?.seq !== prev?.turn?.seq
    || JSON.stringify(next.you?.actions) !== JSON.stringify(prev?.you?.actions)) clearBusy();
  if (pre && screen === 'in') prepare(prev, next, events);
  if (events.some((e) => e.e === 'betting')) { local = null; inAir = []; clearTimeout(betTimer); }
  if (events.some((e) => e.e === 'restart')) { if (asking !== 'leave') asking = false; histKey = null; }
  S = next;
  const p = me();
  if (local && (next.phase !== 'betting' || !p || p.locked || (!local.dirty && p.bet === local.bet))) local = null;
  if (screen === 'in' && !next.you) { store.set('token', null); net.token = null; screen = 'seats'; closeSheet(); }
  render();
  if (screen === 'in') play(prev, events, pre);
}

// ---------- motion ----------
const rect = (n) => { const r = n?.getBoundingClientRect(); return r && r.width ? r : null; };
const mid = (r) => [r.left + r.width / 2, r.top + r.height / 2];
const shift = (from, to) => {
  const [ax, ay] = mid(from), [bx, by] = mid(to);
  return `translate(${ax - bx}px,${ay - by}px) scale(${from.width / to.width})`;
};

/** Move a throwaway copy across the screen. It always removes itself. */
function flyNode(node, from, to, { ms = MS.chip, delay = 0, start = 1, end = 1, fade = 1, flat = false } = {}) {
  if (!canMove() || !from || !to) return;
  const layer = $('fly');
  if (layer.childElementCount > 24) layer.firstChild.remove();
  layer.append(node);
  const w = node.offsetWidth || from.width, h = node.offsetHeight || from.height;
  const [ax, ay] = mid(from), [bx, by] = mid(to);
  const at = (x, y, sx, sy) => `translate(${x - w / 2}px,${y - h / 2}px) scale(${sx},${sy})`;
  const a = node.animate([{ transform: at(ax, ay, start, start) }, { transform: at(bx, by, end, flat ? end * 0.59 : end) }], { duration: ms, delay, easing: ease, fill: 'both' });
  // In and out of nothing in a moment, so chips never pop. fade 0 means something drawn takes over on landing.
  node.animate([{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.55 }, { opacity: 1 - fade }], { duration: ms, delay, fill: 'both' });
  const done = () => node.remove();
  a.onfinish = a.oncancel = done;
  setTimeout(done, ms + delay + 400);
}
function flyStack(amount, from, to, { d = 30, ...opts } = {}) {
  if (!(amount > 0)) return;
  const s = stackEl(amount);
  s.style.setProperty('--chip-d', d + 'px');
  flyNode(s, from, to, opts);
}
const clearFly = () => $('fly').replaceChildren();
addEventListener('resize', clearFly);
document.addEventListener('visibilitychange', () => { clearFly(); holds.clear(); inAir = []; if (S) render(); });

let dealWait = 0;
const splitFrom = new Map();
/** Everything that may have to move when a hand grows, shrinks its cards or splits. */
function movers() {
  const out = dealerRow.items.map((i) => i.slot);
  for (const ui of new Set(seatUI)) for (const h of ui?.hands || []) { for (const i of h.row.items) out.push(i.slot); out.push(h.tot, h.chips, h.amt); }
  return out;
}
const place = (n) => { const r = n.getBoundingClientRect(); return r.width ? { x: n.className === 'slot' ? r.left : r.left + r.width / 2, y: r.top, w: r.width } : null; };
const near = (a, b) => Math.abs(a.x - b.x) < 0.75 && Math.abs(a.y - b.y) < 0.75 && Math.abs(a.w - b.w) < 0.75;
let snap = false;                 // true while the window itself changes size
function places() {
  const was = new Map();
  if (canMove() && !snap) for (const n of movers()) { const r = place(n); if (r) was.set(n, r); }
  return was;
}
/** Slide things from where they were seen to where they now belong. A slide already under way keeps going. */
function glide(was) {
  const all = movers(), on = new Map();
  for (const n of all) if (n._go) { on.set(n, { t: n._go.a.currentTime, ...n._go }); n._go.a.cancel(); n._go = null; }
  if (!was.size) return;
  const now = all.map((n) => (was.has(n) ? place(n) : null));
  all.forEach((n, i) => {
    const to = now[i], from = was.get(n), old = on.get(n);
    if (!to) return;
    const run = (keys, t) => {
      const a = n.animate(keys, { duration: MS.slide, easing: ease }), go = { a, to, keys };
      if (t) a.currentTime = t;
      n._go = go;
      a.onfinish = () => { if (n._go === go) n._go = null; };
    };
    const slot = n.className === 'slot';
    if (old && Math.abs(old.to.x - to.x) < 0.75 && Math.abs(old.to.y - to.y) < 0.75) return run(old.keys, old.t);
    if (slot ? near(from, to) : Math.abs(from.x - to.x) < 0.75 && Math.abs(from.y - to.y) < 0.75) return;
    run([{ transform: `translate(${from.x - to.x}px,${from.y - to.y}px)` + (slot ? ` scale(${from.w / to.w})` : '') }, { transform: 'none' }]);
  });
}

/** Where chips come from and go to on the dealer's side: opposite the shoe, clear of the cards. */
function bank() {
  const r = rect($('dealer'));
  return r && { left: r.left + 16, top: r.top + 8, width: 32, height: 32 };
}
const chipSize = (n) => (n && parseFloat(getComputedStyle(n).getPropertyValue('--chip-d'))) || 26;

/** Positions that are about to disappear with the next render. */
function capture(prev, events) {
  if (!prev || !canMove()) return null;
  const out = { hands: {}, bets: {} };
  if (prev.phase === 'results' || events.some((e) => e.e === 'settle')) {
    prev.seats.forEach((p, i) => p?.hands.forEach((h, k) => {
      const u = seatUI[i]?.hands[k], s = u?.chips.firstChild;
      if (u) out.hands[i + ':' + k] = { from: rect(s) || rect(u.amt) || rect(u.res) || rect(u.tot), stack: !!rect(s), d: chipSize(rect(s) && s) };
    }));
  }
  if (prev.phase === 'betting') prev.seats.forEach((p, i) => { const s = p?.bet && seatUI[i]?.st.firstChild; if (s) out.bets[i] = rect(s); });
  return out;
}

/** Before the new state is drawn: say what has to wait, and keep the same cards for the same places. */
function prepare(prev, next, events) {
  // First cards come in after the last round has faded out.
  const opening = events.some((e) => e.e === 'betting');
  dealWait = opening ? MS.slide : 0;
  let n = 0;
  for (const e of events) {
    if (e.e === 'card' && !e.card?.hidden) hold(e.to === 'dealer' ? 'D' : e.seat + ':' + e.hand, dealWait + n * 130 + MS.deal - 10);
    if (e.e === 'card') n++;
    if (e.e === 'reveal') hold('D', MS.slide);
    if (e.e === 'bet' && e.seat !== next.you?.seat && e.amount > (prev.seats[e.seat]?.bet || 0)) hold('b' + e.seat, MS.slide - 10);
    if (e.e === 'settle') { hold('rank', MS.chip + 40); hold('win', MS.chip + 40); }
    if (e.e === 'settle') for (const r of e.results) if (r.net > 0) hold(r.seat + ':' + r.hand, MS.chip - 10);
    if (e.e === 'split') {
      const ui = seatUI[e.seat], u = ui?.hands[e.hand];
      if (!u || next.seats[e.seat]?.hands.length <= ui.hands.length || u.row.items.length < 2) continue;
      const add = makeHand(), it = u.row.items.pop(), at = place(it.slot);
      if (at) splitFrom.set(it.slot, at);
      add.row.items.push(it);
      add.root.firstChild.append(it.slot);
      ui.hands.splice(e.hand + 1, 0, add);
      u.root.after(add.root);
    }
  }
  if (opening) clearRound(next, true);
  else if (prev.phase === 'betting' && next.phase !== 'betting') clearRound(next);     // whoever sits out hands the card back
}

function dealIn(it, delay, spin) {
  if (!it) return;
  if (!canMove()) { if (!document.hidden) it.card.animate?.([{ opacity: 0 }, { opacity: 1 }], 120); return; }
  const to = rect(it.card), from = rect($('shoe'));
  if (!to || !from) return;
  // Out of the shoe at the shoe's size, face down, turning over on the way, flat when it lands.
  it.card.animate([{ transform: shift(from, to) }, { transform: 'none' }], { duration: MS.deal, delay, easing: ease, fill: 'backwards' });
  it.card.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 60, delay, fill: 'backwards' });
  if (spin) it.card.firstChild.animate([{ transform: 'rotateY(180deg)' }, { transform: 'rotateY(180deg)', offset: 0.2 }, { transform: 'rotateY(0deg)' }], { duration: MS.deal, delay, easing: 'cubic-bezier(.35,.2,.4,1)', fill: 'backwards' });}

function play(prev, events, pre) {
  const my = S.you?.seat;
  let cards = 0;
  for (const e of events) {
    const ui = e.seat != null ? seatUI[e.seat] : null, other = e.seat !== my;
    const name = e.name || S.seats[e.seat]?.name || 'A player';
    switch (e.e) {
      case 'card': {
        const row = e.to === 'dealer' ? dealerRow : ui?.hands[e.hand]?.row, delay = dealWait + cards++ * 130;
        dealIn(row?.fresh.shift(), delay, !e.card?.hidden);
        // The hand being dealt to is on top, so its card never passes behind another panel.
        if (ui) { ui.root.style.zIndex = ++topmost; const h = ui.hands[e.hand]; if (h) h.root.style.zIndex = topmost; }
        sound('card', delay);
        break;
      }
      case 'reveal': sound('flip'); break;
      case 'shuffle': sound('shuffle'); toast('New shoe shuffled'); break;
      case 'split': sound('chips'); break;
      case 'act':
        if (e.a === 'double') { sound('chips'); const h = ui?.hands[e.hand]; if (h) flyStack(S.seats[e.seat].hands[e.hand]?.bet / 2, rect(ui.chips), rect(h.chips.firstChild) || rect(h.amt) || rect(h.foot), { ms: MS.slide, d: chipSize(h.chips.firstChild) }); }
        if (e.auto && !other) toast('Time ran out, so you stand');
        break;
      case 'bet':
        if (other && e.amount) {
          sound('chip');
          const c = el('div', 'chip');
          c.style.setProperty('--chip-d', '22px');
          c.innerHTML = chipSVG([...S.chipValues].reverse().find((v) => v <= e.amount) || 0);
          if (ui && e.amount > (prev?.seats[e.seat]?.bet || 0)) flyNode(c, rect(ui.chips), topOfStack(ui, e.amount), { ms: MS.slide, end: ui.hands.length ? 1 : 1.18, flat: true, fade: 0 });
        }
        break;
      case 'lock': if (e.amount) sound('chips'); break;
      case 'insurance': if (e.take) { sound('chips'); if (other) toast(`${name} takes insurance`); } break;
      case 'insurance_result': if (!other) setTimeout(toast, canMove() ? MS.slide : 0, e.won ? `Insurance pays ${money(e.amount)}` : 'Insurance lost'); break;
      case 'turn': if (!other) { sound('turn'); try { navigator.vibrate?.(60); } catch {} } break;
      case 'bust': if (!other) sound('bust', 250); break;
      case 'offline': if (other) toast(`${name} lost connection`); break;
      case 'online': if (other) toast(`${name} is back`); break;
      case 'join': if (other) toast(`${name} sat down`); break;
      case 'left': if (other) toast(`${name} left`); break;
      case 'respawn': sound('chips'); toast(other ? `${name} is back with ${money(e.chips)}` : `You are back with ${money(e.chips)}`); break;
      case 'restart': sound('chips'); toast('New game. Everyone has ' + money(S.startChips || 10000)); break;
      case 'host': if (!other && prev && prev.hostSeat != null) toast('You are the host now'); break;
      case 'settle': settle(e, my, pre, events.some((x) => x.e === 'win')); break;
      case 'win': sound('blackjack', MS.chip); break;
      case 'betting':
        // What came back slides from the hands to each player's balance.
        if (prev?.phase === 'results' && !events.some((x) => x.e === 'restart')) {
          let any = false;
          prev.seats.forEach((p, i) => p?.hands.forEach((h, k) => {
            const at = pre?.hands[i + ':' + k];
            if (!h.result?.payout) return;
            any = true;
            if (at) flyStack(h.result.payout, at.from, rect(seatUI[i]?.chips), { ms: MS.chip, d: at.d, end: 0.7 });
          }));
          if (any) sound('chips');
        }
        break;
    }
  }
  // Bets slide from the betting spot to beside the cards when the deal starts.
  if (prev?.phase === 'betting' && S.phase !== 'betting' && pre) {
    for (const [i, from] of Object.entries(pre.bets)) {
      const n = seatUI[i]?.hands[0]?.chips.firstChild, to = rect(n);
      if (from && to) n.animate([{ transform: shift(from, to) }, { transform: 'none' }], { duration: MS.slide, easing: ease });
    }
  }
}

function settle(e, my, pre, won) {
  for (const r of e.results) {
    const at = pre?.hands[r.seat + ':' + r.hand];
    if (!at?.from) continue;
    if (r.net < 0) flyStack(-r.net, at.from, bank(), { ms: MS.chip, d: at.d });
    else if (r.net > 0) flyStack(r.net, bank(), at.from, { ms: MS.chip, d: at.d, start: 1, fade: at.stack ? 0 : 1 });
  }
  sound('chips', 120);
  const own = e.results.filter((r) => r.seat === my);
  if (!own.length || won) return;
  const n = S.seats[my]?.roundNet ?? 0;
  sound(own.some((r) => r.outcome === 'blackjack') ? 'blackjack' : n > 0 ? 'win' : n < 0 ? 'lose' : 'push', 420);
}

let toastTimer = 0, topmost = 1;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}

// ---------- standings and last rounds ----------
let sheetFrom = null, leaveArmed = 0, histKey = null;
$('b-sheet').onclick = () => {
  sheetFrom = document.activeElement;
  drawSheet();
  swap($('sheet'), true);
  $('sh-close').focus({ preventScroll: true, focusVisible: false });
};
function closeSheet() {
  if ($('sheet').hidden || $('sheet')._out) return;
  swap($('sheet'), false);
  disarm();
  sheetFrom?.focus?.({ preventScroll: true, focusVisible: false });
}
$('sh-close').onclick = closeSheet;
document.querySelector('.scrim').onclick = closeSheet;
addEventListener('keydown', (e) => {
  if ($('sheet').hidden) return;
  if (e.key === 'Escape') closeSheet();
  if (e.key === 'Tab') {
    const f = [...$('sheet').querySelectorAll('button')].filter((b) => b.offsetWidth);
    const n = f.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1);
    if (n < 0 || n >= f.length) { e.preventDefault(); f[n < 0 ? f.length - 1 : 0].focus(); }
  }
});
function disarm() { clearTimeout(leaveArmed); leaveArmed = 0; setText($('sh-leave'), 'Leave table'); }
$('sh-leave').onclick = () => {
  if (!leaveArmed) { setText($('sh-leave'), dealing() ? 'Tap again to close the room for everyone' : 'Tap again to give up your chips'); leaveArmed = setTimeout(disarm, 4000); return; }
  disarm();
  net.send({ t: 'leave' });
};
$('lobby-leave').onclick = () => net.send({ t: 'leave' });

/** Chips including what is still on the table, so nobody drops down the board just for betting. */
const worth = (p) => p.chips + (S.phase === 'betting' ? p.bet : 0) + p.insurance + (S.phase === 'betting' ? 0 : p.hands.reduce((n, h) => n + (h.result ? 0 : h.bet), 0));
function drawSheet() {
  setText($('sh-code'), net.code);
  const again = $('sh-again');
  setHidden(again, !S.you?.isHost);
  again.disabled = !S.you?.actions.includes('restart');
  setText(again, again.disabled ? 'Start game again after this round' : 'Start game again');
  const rows = S.seats.filter(Boolean).sort((a, b) => worth(b) - worth(a) || a.seat - b.seat);
  const key = JSON.stringify([S.you?.isHost, rows.map((p) => [p.seat, p.name, worth(p), p.out, ranks[p.seat], p.connected])]);
  if ($('board').dataset.k !== key) {
    $('board').dataset.k = key;
    $('board').replaceChildren(...rows.map((p, i) => {
      const li = el('li'), w = el('div', 'w');
      setRank(li, ranks[p.seat]);
      w.append(el('b', null, p.name + (p.seat === S.you?.seat ? ' (you)' : '')),
        el('span', null, [p.out && 'Out', !p.connected && 'Away'].filter(Boolean).join(DOT)));
      li.append(el('span', 'p', i + 1), w);
      if (!p.connected && S.you?.isHost) {
        const k = el('button', 'kick', 'Remove');
        k.type = 'button';
        k.onclick = () => net.send({ t: 'kick', seat: p.seat });
        li.append(k);
      }
      li.append(el('span', 'm', money(worth(p))));
      return li;
    }));
  }
  const hk = S.history.map((r) => r.round).join();
  if (histKey === hk) return;
  histKey = hk;
  $('hist').replaceChildren(...(S.history.length ? S.history.map(roundRow) : [el('p', 'rd muted', 'No rounds played yet.')]));
}
function cardsText(cards) {
  const s = el('span', 'cs');
  for (const c of cards) {
    const n = el('span', 'sc' + (c.s === 'H' || c.s === 'D' ? ' r' : ''));
    n.innerHTML = '<span></span>' + suitSVG(c.s);
    n.firstChild.textContent = c.r;
    s.append(n);
  }
  return s;
}
function roundRow(r) {
  const d = el('div', 'rd'), hd = el('div', 'hd'), dl = el('span');
  dl.append(cardsText(r.dealer.cards), el('b', null, r.dealer.blackjack ? 'Dealer blackjack' : `Dealer ${r.dealer.total}`));
  hd.append(el('span', null, `Round ${r.round}`), dl);
  d.append(hd);
  for (const p of r.players) {
    const row = el('div'), hs = el('span', 'hs');
    for (const h of p.hands) {
      const line = el('div');
      line.append(cardsText(h.cards), el('b', null, (h.outcome === 'blackjack' ? 'Blackjack' : h.total) + (h.doubled ? ' doubled' : '')));
      hs.append(line);
    }
    if (p.insuranceNet) hs.append(el('div', null, `Insurance ${signed(p.insuranceNet)}`));
    row.append(el('span', 'nm', p.name), hs, el('span', 'nt ' + tone(p.net), p.net ? signed(p.net) : 'Even'));
    d.append(row);
  }
  return d;
}

// ---------- phone manners ----------
let relayout = 0;
const again = () => { cancelAnimationFrame(relayout); relayout = requestAnimationFrame(() => { snap = true; render(); snap = false; }); };
addEventListener('resize', again);
new ResizeObserver(again).observe($('m-area'));
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => { if (e.target.tagName !== 'INPUT') e.preventDefault(); });
let wake = null;
async function keepAwake() {
  if (wake || document.hidden || screen !== 'in' || !navigator.wakeLock) return;
  try { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } catch { wake = null; }
}
addEventListener('click', keepAwake);
document.addEventListener('visibilitychange', keepAwake);

// ---------- start ----------
drawMute();
const urlCode = params.get('room');
if (/^\d{4}$/.test(urlCode || '')) { store.set('code', urlCode); try { history.replaceState(null, '', location.pathname); } catch {} }   // so a refresh later keeps the room you are in
if (forgetOldRoom(store.get('code'))) for (const k of ['token', 'tokenCode', 'code']) store.set(k, null);
$('name').value = store.get('name') || '';
$('code').value = store.get('code') || '';
if ((store.get('game') || 'blackjack') === 'blackjack' && store.get('token') && store.get('name') && store.get('code') && store.get('tokenCode') === store.get('code')) connect(store.get('token'));
else show('enter');
