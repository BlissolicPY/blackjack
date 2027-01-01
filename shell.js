// Everything around a game where all players bet at once: joining, seats, lobby, chips, bets, standings.
// A game page calls shell({...}) and draws only its own table. See GAMES.md for the contract.
import { chipSVG, stackEl } from './chips.js?v=a1e1151e44';
import { Net } from './net.js?v=a1e1151e44';
import { countPicker, people } from './count.js?v=a1e1151e44';
import { dealing, forgetOldRoom } from './discover.js?v=a1e1151e44';
import * as snd from './sound.js?v=a1e1151e44';

export const $ = (id) => document.getElementById(id);
export const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
export const setText = (n, t) => { t = String(t ?? ''); if (n.textContent !== t) n.textContent = t; };
export const setHidden = (n, h) => { if (n.hidden !== h) n.hidden = h; };
export const money = (n) => '$' + Math.abs(n).toLocaleString('en-US');
export const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + money(n);
export const brief = (n) => (Math.abs(n) < 1000 ? money(n) : '$' + Math.floor(Math.abs(n) / 10) / 100 + 'k');
export const tone = (n) => (n > 0 ? 'win-t' : n < 0 ? 'lose-t' : 'push-t');
export const list = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
const DOT = ' · ';
const still = matchMedia('(prefers-reduced-motion: reduce)');
export const canMove = () => !still.matches && !document.hidden && !!Element.prototype.animate;
export const EASE = 'cubic-bezier(.2,.7,.2,1)';
export const MS = { out: 120, fade: 200, slide: 300, chip: 420 };

export const fadeIn = (n, delay = 0) => { if (canMove()) n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MS.fade, delay, easing: 'ease-out', fill: 'backwards' }); };
/** Show or hide a layer with a fade. */
export function swap(n, on) {
  if (on) {
    if (!n.hidden && !n._out) return;
    n._out?.cancel();
    n._out = null; n.inert = false; n.hidden = false;
    return fadeIn(n, MS.out - 20);
  }
  if (n.hidden || n._out) return;
  if (!canMove()) { n.hidden = true; return; }
  n.inert = true;
  const a = n._out = n.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MS.out, fill: 'forwards' });
  const done = () => { if (n._out !== a) return; n._out = null; n.hidden = true; n.inert = false; a.cancel(); };
  a.onfinish = done;
  setTimeout(done, MS.out + 150);
}

const mem = {};
export const store = {
  get(k) { try { return localStorage.getItem('bj.' + k) ?? mem[k] ?? null; } catch { return mem[k] ?? null; } },
  set(k, v) { mem[k] = v; try { v == null ? localStorage.removeItem('bj.' + k) : localStorage.setItem('bj.' + k, v); } catch {} },
};

const PAGE = `<section id="boot" class="screen">
  <div class="center"><h1>@TITLE@</h1><p id="boot-msg" role="status">Getting your seat back</p>
  <button id="boot-btn" class="btn" hidden type="button">Play here</button></div>
</section>

<section id="enter" class="screen" hidden>
  <form id="enter-form" class="center" novalidate>
    <a class="home" href="./">All games</a>
    <h1>@TITLE@</h1>
    <label for="name">Your name</label>
    <input id="name" name="name" type="text" maxlength="16" autocomplete="nickname" autocapitalize="words" autocorrect="off" spellcheck="false" enterkeyhint="next">
    <label for="code">Room code</label>
    <div class="join">
      <input id="code" name="code" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" enterkeyhint="go" placeholder="0000">
      <button id="enter-btn" class="btn primary" type="submit">Join</button>
    </div>
    <p id="enter-err" class="err" role="alert"></p>
    <div class="or"><span>or</span></div>
    <p class="lbl" id="count-lbl">Players</p>
    <div id="count" class="count" role="radiogroup" aria-labelledby="count-lbl"></div>
    <p id="count-fmt" role="status" hidden></p>
    <button id="create-btn" class="btn" type="button">Create room</button>
    <button id="own-btn" class="btn quiet" type="button">Choose my own code</button>
    <input id="own" class="codebox" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" enterkeyhint="go" placeholder="0000" aria-label="Code for the new room" hidden>
    <p class="fine">Play chips only. No real money.</p>
  </form>
</section>

<section id="seats" class="screen" hidden>
  <div class="center">
    <h1>Pick a seat</h1>
    <p id="seats-as" class="muted"></p>
    <div id="seat-list" class="seat-list"></div>
    <p id="seats-err" class="err" role="alert"></p>
    <button id="seats-back" class="btn quiet" type="button">Change name or code</button>
  </div>
</section>

<section id="lobby" class="screen" hidden>
  <div class="center">
    <p class="muted">Room code</p>
    <div class="room"><h1 id="lobby-title"></h1><button id="lobby-share" class="btn" type="button">Share</button></div>
    <p id="lobby-sub" class="muted" role="status"></p>
    <div id="lobby-list" class="seat-list"></div>
    <p id="lobby-goal" class="muted"></p>
    <button id="start" class="btn primary" type="button">Start game</button>
    <button id="lobby-leave" class="btn quiet" type="button">Leave seat</button>
  </div>
</section>

<main id="game" hidden>
  <header class="top">
    <button id="b-leave" class="tbtn icon" type="button" aria-label="Leave game"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 4H5v16h5M9.5 12H20m-4-4 4 4-4 4"/></svg></button>
    <button id="b-sheet" class="tbtn" type="button">Standings</button>
    <div id="round"><b></b><small id="goal"></small></div>
    <button id="b-restart" class="tbtn" type="button" hidden>Restart</button>
    <button id="b-mute" class="tbtn icon" type="button" aria-label="Sound" aria-pressed="true"></button>
  </header>
  <section id="players" aria-label="Players"></section>
  <section id="stage"></section>
  <section id="ctl" aria-label="Your controls">
    <div id="status" class="status"><div class="st"><p id="st-title" role="status"></p><p id="st-sub"></p></div><div id="st-ring"></div></div>
    <div id="p-bet" class="pane" hidden>
      <div class="tray" id="tray" role="radiogroup" aria-label="Chip to place"></div>
      <div class="row three">
        <button id="b-undo" class="btn sm" type="button">Undo</button>
        <button id="b-clear" class="btn sm" type="button">Clear</button>
        <button id="b-repeat" class="btn sm" type="button">Repeat</button>
      </div>
      <div class="row deal">
        <button id="b-sit" class="btn" type="button">Sit out</button>
        <button id="b-lock" class="btn primary" type="button">Place bets</button>
      </div>
    </div>
    <div id="p-play" class="pane" hidden></div>
    <div id="p-locked" class="pane" hidden><button id="b-unlock" class="btn" type="button">Change bets</button></div>
    <div id="p-again" class="pane" hidden><button id="b-again" class="btn primary" type="button">Start game again</button></div>
    <div id="p-ask" class="pane" hidden>
      <button id="b-ask-no" class="btn" type="button">Cancel</button>
      <button id="b-ask-yes" class="btn primary" type="button">Start again</button>
    </div>
  </section>
</main>
<div id="fly" aria-hidden="true"></div>
<div id="toast" role="status"></div>
<div id="net" role="alert" hidden><b></b><p></p><button id="net-out" class="btn" type="button" hidden>Enter another code</button></div>

<div id="sheet" role="dialog" aria-modal="true" aria-label="Standings" hidden>
  <div class="scrim"></div>
  <div class="panel">
    <div class="sh"><h2>Chip standings</h2><button id="sh-close" class="tbtn" type="button">Close</button></div>
    <div class="scroll">
      <div class="room small"><span>Room code <b id="sh-code"></b></span><button id="sh-share" class="btn sm" type="button">Share</button></div>
      <ol id="board"></ol>
      <h2>Last 10 rounds</h2>
      <div id="hist"></div>
      <button id="sh-again" class="btn" type="button" hidden>Start game again</button>
      <button id="sh-leave" class="btn quiet" type="button">Leave table</button>
    </div>
  </div>
</div>

`;

/**
 * game: 'roulette' | 'krillion'. title: name on the first screen.
 * mount(stage, app): build the table once, inside #stage.
 * draw(S, app): make the table match the state; called on every change, so keep it cheap and idempotent.
 * events(list, prev, S, app): motion and sound for what just happened (after draw).
 * status(S, me, app): {title, sub, color} while playing or in results; return null for the default text.
 *   With pane: true the game's own buttons show under it; put them in app.playPane.
 * plate(p, S): {text, color} for a player's box while playing, or null for their bet.
 * direct(): for games with one bet, the key a tapped chip goes on straight away.
 * past(round, app): a node or text for one line of the last rounds.
 * format(n): what a room for n players is called (1v1v1), shown when creating one and in the lobby.
 * betName(key): what a bet is called, for messages.
 */
export function shell({ game, title, mount, draw, events: onEvents, status, past, plate, direct, format, betName = (k) => k }) {
  document.body.insertAdjacentHTML('afterbegin', PAGE.replaceAll('@TITLE@', title));
  document.body.classList.add('party', game);
  const net = new Net({ game });
  let S = null, screen = 'boot', joining = false, busy = null, busyTimer = 0, asking = false;
  let slip = null;                  // my bets while the server has not confirmed them: {bets, sent}
  let undo = [], chip = 100, flushTimer = 0, gestured = false;
  const params = new URLSearchParams(location.search);
  const me = () => (S?.you ? S.seats[S.you.seat] : null);
  const can = (a) => !!S?.you?.actions.includes(a) && net.status === 'online';
  const sum = (b) => Object.values(b).reduce((a, n) => a + n, 0);
  const total = () => { const p = me(); return p ? p.chips + p.bet : 0; };
  const bets = () => (S?.phase === 'betting' && slip ? slip.bets : me()?.bets || {});
  const free = () => (S?.phase === 'betting' ? total() - sum(bets()) : me()?.chips ?? 0);

  // ---------- sound ----------
  const unlock = () => { gestured = true; try { snd.unlock(); } catch {} };
  for (const g of ['pointerdown', 'touchend', 'click', 'keydown']) addEventListener(g, unlock, { capture: true, passive: true });
  const sound = (name, wait = 0) => { if (gestured && !document.hidden) try { snd.play(name, wait); } catch {} };
  function drawMute() {
    const m = snd.isMuted(), b = $('b-mute');
    b.setAttribute('aria-pressed', String(!m));
    b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5Z" fill="currentColor"/>'
      + (m ? '<path d="m16 9.5 5 5m0-5-5 5"/>' : '<path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.2 6.5a7.8 7.8 0 0 1 0 11"/>') + '</svg>';
  }
  $('b-mute').onclick = () => { snd.setMuted(!snd.isMuted()); drawMute(); if (!snd.isMuted()) sound('chip'); };

  // ---------- network ----------
  net.addEventListener('welcome', ({ detail: m }) => {
    joining = false;
    if (m.seat == null) {
      if (store.get('token')) { store.set('token', null); net.token = null; if (screen === 'in' || screen === 'boot') toast('Your seat was given up. Pick a seat to rejoin.'); }
      S = m.state;
      show('seats');
      if (S.seats.length === 1 && !S.seats[0]) sit(0);
    } else show('in');
  });
  net.addEventListener('joined', ({ detail: m }) => {
    joining = false;
    store.set('token', m.token); store.set('tokenCode', net.code); store.set('game', game);
    show('in');
  });
  net.addEventListener('state', ({ detail }) => onState(detail.state, detail.events));
  net.addEventListener('created', ({ detail: m }) => { store.set('code', m.code); store.set('token', null); $('code').value = m.code; });
  net.addEventListener('othergame', ({ detail: m }) => location.replace(m.game + '.html?room=' + m.code));
  function goHome() {
    for (const k of ['token', 'tokenCode', 'code']) store.set(k, null);
    $('code').value = '';
    setText($('enter-err'), '');
    asking = joining = false;
    const wait = dealing() ? 700 : 80;                       // a host first tells the others that the room is closed
    closeSheet(); clearBusy(); net.close();
    setText($('boot-msg'), 'Back to all games');
    show('boot');
    setTimeout(() => location.assign('./'), wait);
  }
  addEventListener('pageshow', (e) => { if (e.persisted && net.stopped) location.reload(); });
  net.addEventListener('left', goHome);
  net.addEventListener('error', ({ detail: m }) => {
    joining = false; slip = null; clearBusy();
    if (m.error === 'replaced') {
      setText($('boot-msg'), 'You opened the game somewhere else. Only one screen can hold your seat.');
      setHidden($('boot-btn'), false);
      closeSheet();
      return show('elsewhere');
    }
    const making = { code_taken: 'That code is in use. Pick another one.', slow_down: 'Could not find a free code. Try again.' };
    const lost = ['bad_code', 'locked_out', 'closed'].includes(m.error);
    if (screen === 'enter' && !lost) { setText($('enter-err'), making[m.error] || m.msg || 'That did not work.'); return render(); }
    if (lost) {
      show('enter');
      setText($('enter-err'), m.error === 'closed' ? 'The host closed the room.' : 'No open room with that code. Check it, and that the host has the game open.');
      store.set('token', null); store.set('code', null); $('code').value = '';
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
    if (soft === true && (box.hidden || box._out)) return;
    const off = s === 'laptop_offline', seated = screen === 'in';
    setText(box.firstChild, off ? 'Waiting for the host' : navigator.onLine === false ? 'No signal' : seated ? 'Reconnecting' : 'Connecting');
    setHidden($('net-out'), !off || dealing());
    setText(box.children[1], off ? 'Their game is closed or their phone is locked. You rejoin by yourself.' : seated ? 'Your seat and chips are safe.' : 'Hold on a moment.');
    swap(box, true);
  }

  // ---------- screens ----------
  function show(name) { screen = name; if (name === 'enter') { S = null; slip = null; undo = []; } render(); }
  function connect(token) { joining = true; net.connect(store.get('code'), token); render(); }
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
  if (format) {
    const say = () => setText($('count-fmt'), format(seatCount()));
    setHidden($('count-fmt'), false); say();
    $('count').addEventListener('click', say);
  }
  $('create-btn').onclick = () => enter(true);
  $('own-btn').onclick = () => { swap($('own'), true); setHidden($('own-btn'), true); $('own').focus(); };
  $('own').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); enter(true); } };
  $('enter-form').onsubmit = (e) => { e.preventDefault(); enter(false); };
  for (const c of [$('code'), $('own')]) c.oninput = () => {
    const v = c.value.replace(/\D/g, '').slice(0, 4);
    if (v !== c.value) c.value = v;
    setText($('enter-err'), '');
  };
  async function share(btn) {
    const text = 'Join my ' + title.toLowerCase() + ' game. Room code ' + net.code, url = location.origin + location.pathname + '?room=' + net.code;
    if (navigator.share) try { return await navigator.share({ title, text, url }); } catch (e) { if (e?.name === 'AbortError') return; }
    let ok = false;
    try { await navigator.clipboard.writeText(text + '\n' + url); ok = true; } catch {}
    setText(btn, ok ? 'Copied' : 'Code ' + net.code);
    setTimeout(() => setText(btn, 'Share'), 2000);
  }
  for (const id of ['lobby-share', 'sh-share']) $(id).onclick = () => share($(id));
  $('seats-back').onclick = $('net-out').onclick = () => { joining = false; net.close(); show('enter'); };
  $('boot-btn').onclick = () => { setHidden($('boot-btn'), true); setText($('boot-msg'), 'Getting your seat back'); show('boot'); connect(store.get('token')); };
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
    const same = S.seats.find((p) => p && nameKey(p.name) === nameKey(store.get('name')));
    $(id).classList.toggle('many', S.seats.length > 4);
    while (seatRows[id].length > S.seats.length) seatRows[id].pop().remove();
    for (let i = 0; i < S.seats.length; i++) {
      let r = seatRows[id][i];
      if (!r) {
        r = seatRows[id][i] = el(button ? 'button' : 'div', 'seat-row');
        if (button) { r.type = 'button'; r.onclick = () => sit(i); }
        const w = el('div', 'w');
        w.append(el('b'), el('span'));
        r.append(el('span', 'n', i + 1), w);
        if (!button) { const k = el('button', 'kick', 'Remove'); k.type = 'button'; k.onclick = () => net.send({ t: 'kick', seat: i }); r.append(k); }
        $(id).append(r);
      }
      const p = S.seats[i], w = r.children[1], isMe = !button && S.you?.seat === i, back = button && p && !p.connected && same === p;
      r.classList.toggle('open', !p);
      r.classList.toggle('mine', isMe);
      setText(w.children[0], p ? p.name : 'Open seat');
      setText(w.children[1], !p ? (button ? 'Tap to sit here' : 'Waiting for a player') : back ? 'This is you. Tap to rejoin'
        : [isMe && 'You', S.hostSeat === i && 'Host', !p.connected && 'Away'].filter(Boolean).join(DOT) || (button ? 'Taken' : 'Ready'));
      if (button) r.disabled = !!joining || (!!p && !back) || (!p && !!same && !same.connected);
      else setHidden(r.children[2], !(p && !p.connected && S.you?.isHost));
    }
  }

  // ---------- my bets ----------
  const VALUES = [50, 100, 500, 1000, 5000, 'all'];
  const tray = VALUES.map((v) => {
    const b = el('button', 'chipb');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', v === 'all' ? 'All your chips' : money(v) + ' chip');
    if (v === 'all') b.append(el('span', 'maxchip', 'ALL'));
    else { const c = el('span', 'chip'); c.innerHTML = chipSVG(v); b.append(c); }
    b.onclick = () => { chip = v; if (direct) place(direct()); else { sound('chip'); render(); } };
    $('tray').append(b);
    return { v, b };
  });
  /** Put the chosen chip on a bet. Returns the amount placed, 0 when it could not be. */
  function place(key) {
    if (!can('bet') || busy) return 0;
    const left = free(), n = chip === 'all' ? left : chip;
    if (left < 50) { toast('You have no chips left to bet'); return 0; }
    if (n > left) { toast('You have ' + money(left) + ' left. Pick a smaller chip'); return 0; }
    undo.push({ ...bets() });
    setSlip({ ...bets(), [key]: (bets()[key] || 0) + n });
    sound('chip');
    return n;
  }
  function setSlip(b) {
    slip = { bets: b, sent: 0 };
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, 120);
    render();
  }
  function flush() {
    clearTimeout(flushTimer);
    if (!slip || slip.sent) return true;
    if (!can('bet') || !net.send({ t: 'bets', bets: slip.bets })) { slip = null; render(); return false; }
    slip.sent = Date.now();
    const mine = slip;
    setTimeout(() => { if (slip === mine) { slip = null; render(); } }, 1500);
    return true;
  }
  const lock = () => { if (!busy && can('lock') && flush()) send({ t: 'lock' }, 'lock'); };
  $('b-undo').onclick = () => { if (can('bet') && undo.length) { setSlip(undo.pop()); sound('chip'); } };
  $('b-clear').onclick = () => { if (can('bet') && sum(bets())) { undo.push({ ...bets() }); setSlip({}); sound('chips'); } };
  $('b-repeat').onclick = () => {
    const last = me()?.lastBets;
    if (can('bet') && last && sum(last) <= total()) { undo.push({ ...bets() }); setSlip({ ...last }); sound('chips'); }
  };
  $('b-lock').onclick = lock;
  $('b-sit').onclick = () => { if (!busy && can('lock')) { if (sum(bets())) setSlip({}); lock(); } };
  $('b-unlock').onclick = () => send({ t: 'unlock' }, 'unlock');

  const ask = (on) => { asking = on; render(); };
  $('b-again').onclick = () => { if (can('restart')) send({ t: 'restart' }, 'restart'); };
  $('b-leave').onclick = () => ask(asking === 'leave' ? false : 'leave');
  $('b-restart').onclick = () => { if (can('restart')) ask(true); };
  $('sh-again').onclick = () => { if (can('restart')) { closeSheet(); ask(true); } };
  $('sh-leave').onclick = () => { closeSheet(); ask('leave'); };
  $('lobby-leave').onclick = () => { if (!net.send({ t: 'leave' })) goHome(); };
  $('b-ask-no').onclick = () => ask(false);
  $('b-ask-yes').onclick = () => {
    if (asking === 'leave') { if (!net.send({ t: 'leave' })) goHome(); return; }
    if (can('restart')) send({ t: 'restart' }, 'restart');
  };

  // ---------- players and controls ----------
  let ranks = [];
  const worth = (p) => p.chips + (S.phase === 'results' || (S.phase !== 'betting' && !p.inRound) ? 0 : p.bet);
  const setRank = (n, r) => { if (r == null) delete n.dataset.rank; else if (n.dataset.rank !== String(r)) n.dataset.rank = r; };
  const plates = [];
  const addPlate = () => {
    const r = el('div', 'plate'), top = el('div', 'pl1'), low = el('div', 'pl2');
    top.append(el('b')); low.append(el('span', 'c'), el('span', 'b'));
    r.append(top, low);
    $('players').append(r);
    plates.push(r);
  };
  function drawPlayers() {
    while (plates.length < S.seats.length) addPlate();
    while (plates.length > S.seats.length) plates.pop().remove();
    if (document.body.dataset.seats !== String(S.seats.length)) document.body.dataset.seats = S.seats.length;
    const tight = S.seats.length > 4;               // one line each: name, then chips or what the round brought
    const w = S.seats.filter(Boolean).map(worth), level = w.every((x) => x === w[0]);
    ranks = S.seats.map((p) => (!p ? null : p.out ? 'out' : level ? null : 1 + w.filter((x) => x > worth(p)).length));
    S.seats.forEach((p, i) => {
      const r = plates[i], mine = S.you?.seat === i;
      r.classList.toggle('empty', !p);
      r.classList.toggle('mine', mine);
      r.classList.toggle('ready', S.phase === 'betting' && !!p?.locked);
      r.classList.toggle('away', !!p && !p.connected);
      setRank(r, p && ranks[i]);
      setText(r.querySelector('b'), p ? p.name : 'Open seat');
      setText(r.querySelector('.c'), !p ? '' : tight ? (S.phase === 'results' && p.roundNet ? '' : brief(mine ? free() : p.chips)) : money(mine ? free() : p.chips));
      const b = r.querySelector('.b'), bet = !p ? 0 : mine ? sum(bets()) : p.bet, done = S.phase === 'results' && p?.roundNet != null;
      const own = p?.connected ? plate?.(p, S) : null;
      if (own) { setText(r.querySelector('.c'), tight ? '' : r.querySelector('.c').textContent); b.className = 'b ' + own.color; setText(b, own.text); return; }
      b.className = 'b ' + (done ? tone(p.roundNet) : '');
      setText(b, !p || (tight && !(done && p.roundNet)) ? '' : !p.connected ? 'Away' : done ? (p.roundNet ? (p.roundNet > 0 ? '+' : '−') + brief(p.roundNet) : 'Even') : bet ? '· ' + brief(bet)
        : S.phase === 'betting' ? (p.locked ? 'Sitting out' : 'Choosing') : 'Sitting out');
    });
  }
  function drawControls() {
    const p = me(), ph = S.phase, others = S.seats.filter((q) => q && q !== p);
    let pane = null, head = '', sub = '', color = '', top = false;
    if (!can('restart') && asking !== 'leave') asking = false;
    if (S.winners && asking !== 'leave') asking = false;
    setHidden($('b-restart'), !S.you.isHost);
    setText($('b-ask-yes'), asking === 'leave' ? 'Leave game' : 'Start again');
    if (asking === 'leave') {
      pane = 'ask'; top = true; head = 'Leave the game?';
      sub = dealing() ? 'You go back to the home screen. You are the host, so the room closes for everyone.' : 'You go back to the home screen. Your chips are kept if you come back with the same name.';
    } else if (asking) {
      pane = 'ask'; top = true; head = 'Start the game again?'; sub = 'Fresh game from round 1. Everyone goes back to ' + money(S.startChips || 10000) + '.';
    } else if (S.winners?.length) {
      const w = S.winners, names = w.map((q) => q.name);
      head = (w.length > 1 ? list(names) + ' share the win' : w[0].seat === p.seat ? 'You win the game' : names[0] + ' wins the game') + DOT + money(w[0].chips);
      sub = 'New game starting soon'; color = 'gold-t';
      if (can('restart')) { pane = 'again'; top = true; }
    } else if (ph === 'betting' && p.locked) {
      const w = others.filter((q) => q.connected && !q.locked).map((q) => q.name);
      pane = 'locked'; top = true;
      head = p.bet ? 'You are in for ' + money(p.bet) : 'Sitting out this round';
      sub = w.length ? 'Waiting for ' + people(w) : 'Here we go';
    } else if (ph === 'betting') {
      const bet = sum(bets()), left = free();
      pane = 'bet'; top = true;
      head = direct ? (bet ? 'Your bet ' + money(bet) : 'Place your bet') : bet ? 'Your bets ' + money(bet) : 'Place your bets';
      sub = direct ? 'Tap chips to build your bet' : 'Pick a chip, then tap your bets';
      if (chip !== 'all' && chip > left) chip = VALUES.filter((v) => v !== 'all' && v <= left).pop() ?? 50;
      for (const { v, b } of tray) {
        b.disabled = left < (v === 'all' ? 50 : v);
        b.classList.toggle('on', !direct && v === chip);
        b.setAttribute('aria-checked', String(v === chip));
      }
      $('b-undo').disabled = !undo.length;
      $('b-clear').disabled = !bet;
      const last = sum(p.lastBets || {});
      $('b-repeat').disabled = !last || last > total() || JSON.stringify(p.lastBets) === JSON.stringify(bets());
      $('b-lock').disabled = !bet || !!busy;
      $('b-sit').disabled = !!busy;
    } else {
      const own = status?.(S, p, app);
      if (own) { ({ title: head, sub = '', color = '' } = own); if (own.pane) { pane = 'play'; top = true; } }
      else if (ph === 'results') {
        const n = p.roundNet;
        head = n == null ? 'Round over' : n > 0 ? 'You won ' + money(n) : n < 0 ? 'You lost ' + money(n) : 'You broke even';
        color = n == null ? '' : tone(n);
      }
      if (ph === 'results' && p.out && p.back) sub = 'Out of chips. You are back next round with ' + money(p.back);
    }
    for (const k of ['bet', 'play', 'locked', 'again', 'ask']) swap($('p-' + k), k === pane);
    for (const b of ['b-unlock', 'b-again']) $(b).disabled = !!busy;
    $('b-ask-yes').disabled = !!busy && asking !== 'leave';   // leaving always works
    document.body.dataset.pane = pane || 'none';
    $('status').classList.toggle('mid', !top);
    const t = $('st-title');
    if (t.className !== color) t.className = color;
    setText(t, head);
    setText($('st-sub'), sub);
  }

  // ---------- countdown ----------
  const ring = el('div', 'ring');
  ring.setAttribute('aria-hidden', 'true');
  ring.innerHTML = '<svg viewBox="0 0 40 40"><circle class="bgc" cx="20" cy="20" r="17"/><circle class="fg" cx="20" cy="20" r="17" pathLength="100" stroke-dasharray="100 100"/></svg><span></span>';
  $('st-ring').append(ring);
  let lastTick = '';
  function drawRing() {
    if (!S || screen !== 'in') return;
    const on = S.deadline != null && S.deadlineTotal > 0, left = on ? Math.max(0, S.deadline - net.now()) : 0;
    const secs = Math.min(Math.ceil(left / 1000), Math.ceil((S.deadlineTotal || 0) / 1000));
    setHidden(ring, !on);
    if (!on) return;
    ring.querySelector('.fg').style.strokeDashoffset = String(100 - Math.min(100, (left / S.deadlineTotal) * 100));
    ring.classList.toggle('low', secs <= 5);
    setText(ring.lastChild, secs);
    const key = S.deadline + ':' + secs;
    if (can('lock') && secs <= 5 && secs > 0 && lastTick !== key) { lastTick = key; sound('tick'); }
    if (left < 700 && slip && !slip.sent) flush();          // last taps still count
  }
  setInterval(drawRing, 200);

  // ---------- render ----------
  function render() {
    let view = screen === 'elsewhere' ? 'boot' : screen;
    if (view === 'in') view = !S?.you ? 'boot' : S.phase === 'lobby' ? 'lobby' : 'game';
    if (view === 'seats' && !S) view = 'boot';
    const cur = document.body.dataset.screen;
    if (view === 'boot' && screen !== 'elsewhere' && (cur === 'enter' || (cur === 'seats' && S))) view = cur;
    if (cur !== view) document.body.dataset.screen = view;
    for (const v of ['boot', 'enter', 'seats', 'lobby', 'game']) swap($(v), v === view);
    if (view === 'enter') {
      $('enter-btn').disabled = $('create-btn').disabled = !!joining;
      setText($('enter-btn'), joining && joining !== 'create' ? 'Joining' : 'Join');
      setText($('create-btn'), joining === 'create' ? 'Creating' : 'Create room');
    }
    if (view === 'seats') { setText($('seats-as'), 'Playing as ' + (store.get('name') || '')); drawSeatRows('seat-list', true); }
    if (view === 'lobby') {
      const host = S.seats[S.hostSeat], n = S.seats.filter(Boolean).length;
      setText($('lobby-title'), net.code);
      setText($('lobby-sub'), S.you.isHost ? (n < S.seats.length ? n + ' of ' + S.seats.length + ' in. You can start any time' : 'Everyone is in') : 'Waiting for ' + (host ? host.name : 'the host') + ' to start');
      drawSeatRows('lobby-list', false);
      setHidden($('start'), !S.you.isHost);
      setText($('lobby-goal'), (format ? format(S.seats.length) + '. ' : '') + 'Everyone starts with ' + money(S.startChips || 10000) + '. ' + (S.target ? 'First to ' + money(S.target) + ' wins.' : 'Play as many rounds as you like.'));
      $('start').disabled = !!busy || !can('start');
    }
    if (view === 'game') {
      document.body.dataset.phase = S.phase;
      setText($('round').firstChild, S.round ? 'Round ' + S.round : '');
      setText($('goal'), S.target ? 'Goal ' + money(S.target) : 'Endless');
      drawControls(); drawPlayers(); drawRing();
      draw(S, app);
    }
    if (!$('sheet').hidden) S ? drawSheet() : closeSheet();
  }
  function onState(next, evs) {
    if (!next) return;
    const prev = S;
    if (!evs.length || evs.some((e) => e.e === 'restart') || next.phase !== prev?.phase || JSON.stringify(next.you?.actions) !== JSON.stringify(prev?.you?.actions)) clearBusy();
    if (evs.some((e) => e.e === 'betting')) { slip = null; undo = []; clearTimeout(flushTimer); }
    if (evs.some((e) => e.e === 'restart') && asking !== 'leave') asking = false;
    S = next;
    const p = me();
    const same = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);
    if (slip && (next.phase !== 'betting' || !p || p.locked || (slip.sent && same(p.bets, slip.bets)))) slip = null;
    if (screen === 'in' && !next.you) { store.set('token', null); net.token = null; screen = 'seats'; closeSheet(); }
    render();
    if (screen !== 'in' || S.phase === 'lobby' || !evs.length) return;
    for (const e of evs) {
      const name = S.seats[e.seat]?.name ?? prev?.seats[e.seat]?.name ?? e.name, other = e.seat !== S.you?.seat;
      if (e.e === 'bets' && other) sound('chip');
      else if (e.e === 'respawn') { sound('chips'); toast(other ? name + ' is back with ' + money(e.chips) : 'You are back with ' + money(e.chips)); }
      else if (e.e === 'restart') { sound('chips'); toast('New game. Everyone has ' + money(S.startChips || 10000)); }
      else if (e.e === 'offline' && other) toast(name + ' lost connection');
      else if (e.e === 'online' && other) toast(name + ' is back');
      else if (e.e === 'join' && other) toast(name + ' sat down');
      else if (e.e === 'left' && other) toast(name + ' left');
      else if (e.e === 'host' && !other && prev?.hostSeat != null) toast('You are the host now');
      else if (e.e === 'settle') { const n = me()?.roundNet; if (n != null) sound(S.winners ? 'blackjack' : n > 0 ? 'win' : n < 0 ? 'lose' : 'push', 250); }
    }
    onEvents?.(evs, prev, S, app);
  }

  let toastTimer = 0;
  function toast(msg) {
    $('toast').textContent = msg;
    $('toast').classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2400);
  }

  // ---------- standings ----------
  let sheetFrom = null;
  $('b-sheet').onclick = () => { sheetFrom = document.activeElement; drawSheet(); swap($('sheet'), true); $('sh-close').focus({ preventScroll: true, focusVisible: false }); };
  function closeSheet() {
    if ($('sheet').hidden || $('sheet')._out) return;
    swap($('sheet'), false);
    sheetFrom?.focus?.({ preventScroll: true, focusVisible: false });
  }
  $('sh-close').onclick = closeSheet;
  document.querySelector('.scrim').onclick = closeSheet;
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
  let histKey = '';
  function drawSheet() {
    setText($('sh-code'), net.code);
    setHidden($('sh-again'), !S.you?.isHost);
    $('sh-again').disabled = !can('restart');
    const rows = S.seats.filter(Boolean).sort((a, b) => worth(b) - worth(a) || a.seat - b.seat);
    $('board').replaceChildren(...rows.map((p, i) => {
      const li = el('li'), w = el('div', 'w');
      setRank(li, ranks[p.seat]);
      w.append(el('b', null, p.name + (p.seat === S.you?.seat ? ' (you)' : '')), el('span', null, p.connected ? '' : 'Away'));
      li.append(el('span', 'p', i + 1), w, el('span', 'm', money(worth(p))));
      if (S.you?.isHost && !p.connected) { const k = el('button', 'kick', 'Remove'); k.type = 'button'; k.onclick = () => net.send({ t: 'kick', seat: p.seat }); li.append(k); }
      return li;
    }));
    const key = S.history.map((h) => h.round).join() + S.round;
    if (key === histKey) return;
    histKey = key;
    $('hist').replaceChildren(...(S.history.length ? S.history.map((h) => {
      const d = el('div', 'rd'), hd = el('div', 'hd');
      hd.append(el('span', null, 'Round ' + h.round), past(h, app));
      d.append(hd, ...h.players.map((q) => {
        const r = el('div');
        r.append(el('span', 'nm', q.name), el('span', 'hs', 'Bet ' + money(q.bet)), el('span', 'nt ' + tone(q.net), q.net ? signed(q.net) : 'Even'));
        return r;
      }));
      return d;
    }) : [el('p', 'muted', 'No rounds yet')]));
  }

  // ---------- phone behaviour ----------
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());
  document.addEventListener('contextmenu', (e) => { if (e.target.tagName !== 'INPUT') e.preventDefault(); });
  let awake = null;
  async function keepAwake() {
    if (awake || document.hidden || screen !== 'in' || !navigator.wakeLock) return;
    try { awake = await navigator.wakeLock.request('screen'); awake.addEventListener('release', () => { awake = null; }); } catch { awake = null; }
  }
  addEventListener('click', keepAwake);
  document.addEventListener('visibilitychange', () => { keepAwake(); if (!document.hidden && S) render(); });
  let relayout = 0;
  addEventListener('resize', () => { cancelAnimationFrame(relayout); relayout = requestAnimationFrame(render); });

  const app = {
    net, sound, toast, place, bets, free, can, me, send, playPane: $('p-play'),
    render, setBets: (b) => { if (can('bet') && !busy) { undo.push({ ...bets() }); setSlip(b); } },
    busy: () => !!busy, refreshPlayers: () => { drawControls(); drawPlayers(); },
    now: () => net.now(),
    /** One stack of chips for an amount, sized with --chip-d. */
    stack: (n) => stackEl(n),
    betName,
    get state() { return S; },
  };
  mount($('stage'), app);
  if (direct) { setText($('b-lock'), 'Place bet'); setText($('b-unlock'), 'Change bet'); }

  // ---------- start ----------
  drawMute();
  const urlCode = params.get('room');
  if (/^\d{4}$/.test(urlCode || '')) { store.set('code', urlCode); try { history.replaceState(null, '', location.pathname); } catch {} }
  if (forgetOldRoom(store.get('code'))) for (const k of ['token', 'tokenCode', 'code']) store.set(k, null);
  $('name').value = store.get('name') || '';
  $('code').value = store.get('code') || '';
  const mine = store.get('game') === game && store.get('token') && store.get('tokenCode') === store.get('code');
  if (mine && store.get('name') && store.get('code')) connect(store.get('token'));
  else show('enter');
  return app;
}
