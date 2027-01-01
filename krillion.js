// The Krillion table: question, answer box, everyone's points after each question, and the final table.
import { shell, el, money, brief, setText, setHidden, canMove, EASE, $ } from './shell.js?v=a1e1151e44';
import { TIERS, SOLO, QUESTIONS, score } from './krillion-rules.js?v=a1e1151e44';
import { define } from './sound.js?v=a1e1151e44';

define('locked', (t, { tone }) => { tone(t, 0.16, 660, 0.06); tone(t + 0.07, 0.26, 990, 0.06); });
define('nope', (t, { tone }) => { tone(t, 0.2, 200, 0.09, { f1: 140 }); });
define('ask', (t, { tone }) => { tone(t, 0.22, 523, 0.05); tone(t + 0.09, 0.3, 784, 0.045); });
define('points', (t, { tone }) => { [784, 988, 1175].forEach((f, i) => tone(t + i * 0.07, 0.3, f, 0.05)); });

export const versus = (n) => (n === 1 ? 'Solo, play for a multiplier' : n < 6 ? Array(n).fill('1').join('v') + ', winner takes the pot' : n + ' player free for all, winner takes the pot');
const pts = (n) => n.toLocaleString('en-US') + (n === 1 ? ' point' : ' points');
const place = (S, p) => 1 + S.seats.filter((q) => q?.inRound && q.points > p.points).length;
const wait = (S, p) => S.seats.filter((q) => q?.inRound && q !== p && !q.got[S.play.n]);

let app, ui = {}, rows = new Map(), order = '', barKey = '', bar = null, mail = null, mailTimer = 0, shownMiss = 0, askKey = '';

/** An answer is sent again until the host has judged it, so a dropped connection cannot swallow it. */
function post() {
  clearTimeout(mailTimer);
  if (!mail) return;
  if (app.can('answer')) app.net.send({ t: 'answer', text: mail });
  mailTimer = setTimeout(post, 1600);
}
function posted() { mail = null; clearTimeout(mailTimer); }

function mount(stage, a) {
  app = a;
  const intro = el('div', 'ls-intro'), odds = el('ol', 'ls-odds');
  intro.append(el('h2', null, QUESTIONS + ' questions, one answer each'), ui.lead = el('p', 'muted'), odds);
  TIERS.forEach((t, i) => { const li = el('li', 't' + i); li.append(el('b', null, t.name), el('span', null, t.odds), el('i', null, t.points)); odds.append(li); });
  intro.append(ui.solo = el('p', 'ls-solo', SOLO.slice().reverse().map((s) => s.from + ' pts pays ' + s.x + 'x').join('  ·  ')));

  const play = el('div', 'ls-play'), top = el('div', 'ls-top');
  top.append(ui.count = el('span'), ui.dots = el('span', 'ls-dots'));
  for (let i = 0; i < QUESTIONS; i++) ui.dots.append(el('i'));
  const form = ui.form = el('form', 'ls-form'), input = ui.input = el('input');
  Object.assign(input, { type: 'text', maxLength: 60, autocomplete: 'off', placeholder: 'Your answer', enterKeyHint: 'send', spellcheck: false });
  input.setAttribute('aria-label', 'Your answer'); input.setAttribute('autocorrect', 'off');
  ui.go = el('button', 'btn primary', 'Lock in'); ui.go.type = 'submit';
  form.append(input, ui.go);
  form.onsubmit = (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return input.focus();
    if (mail) return;
    mail = text;
    post();
  };
  const line = el('div', 'ls-bar'); line.append(ui.bar = el('i'));
  ui.near = el('div', 'ls-near'); ui.near.hidden = true;
  ui.note = el('p', 'ls-note'); ui.note.setAttribute('role', 'status');
  play.append(top, ui.q = el('h2', 'ls-q'), line, form, ui.note, ui.near, ui.rows = el('div', 'ls-rows'));

  const end = el('div', 'ls-end');
  end.append(ui.endTitle = el('h2'), ui.table = el('ol', 'ls-table'));
  stage.append(ui.intro = intro, ui.play = play, ui.end = end);
}

/** The time bar runs by itself; it is only set again when the clock changes. */
function drawBar(S) {
  const on = S.play?.stage === 'ask' && S.deadline != null, key = on ? S.play.n + ':' + S.deadline : '';
  if (key === barKey) return;
  barKey = key;
  bar?.cancel(); bar = null;
  if (!on || !ui.bar.animate) return;
  bar = ui.bar.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: S.deadlineTotal, fill: 'both' });
  bar.currentTime = Math.max(0, S.deadlineTotal - (S.deadline - app.now()));
}

function makeRow() {
  const r = el('div', 'ls-row');
  r.append(r.pos = el('span', 'pos'), r.name = el('b'), r.said = el('span', 'said'), r.plus = el('span', 'plus'), r.sum = el('span', 'sum'));
  return r;
}
function countTo(n, to) {
  const from = n.val ?? to;
  n.val = to;
  cancelAnimationFrame(n.raf);
  if (from === to || !canMove()) return setText(n, to);
  const t0 = performance.now(), step = (t) => {
    const k = Math.min(1, Math.max(0, (t - t0) / 700));
    setText(n, Math.round(from + (to - from) * (1 - (1 - k) ** 3)));
    if (k < 1) n.raf = requestAnimationFrame(step);
  };
  n.raf = requestAnimationFrame(step);
}
function drawRows(S) {
  const { n, stage } = S.play, open = stage === 'ask', me = S.you?.seat;
  const list = S.seats.filter((p) => p?.inRound).sort((a, b) => b.points - a.points || a.seat - b.seat);
  const key = list.map((p) => p.seat).join(), moved = order && key !== order;
  const was = moved && canMove() ? new Map([...rows].map(([s, r]) => [s, r.getBoundingClientRect().top])) : null;
  for (const [s, r] of rows) if (!list.some((p) => p.seat === s)) { r.remove(); rows.delete(s); }
  for (const p of list) if (!rows.has(p.seat)) { const r = makeRow(); rows.set(p.seat, r); ui.rows.append(r); }
  if (key !== order) { list.forEach((p, i) => { const r = rows.get(p.seat); if (ui.rows.children[i] !== r) ui.rows.insertBefore(r, ui.rows.children[i] || null); }); order = key; }
  ui.rows.classList.toggle('many', list.length > 4);
  for (const p of list) {
    const r = rows.get(p.seat), g = p.got[n];
    r.className = 'ls-row' + (p.seat === me ? ' me' : '') + (open ? (g ? ' in' : '') : ' shown' + (g ? ' t' + g.tier : ' none'));
    setText(r.pos, place(S, p));
    setText(r.name, p.name);
    setText(r.said, open ? (g ? 'Locked in' : p.connected ? 'Thinking' : 'Away') : g ? g.a + (g.shared ? ' (shared, half points)' : '') : 'No answer');
    setText(r.plus, open ? '' : '+' + (g?.pts || 0));
    countTo(r.sum, p.points);
  }
  if (was) for (const [s, r] of rows) {
    const d = (was.get(s) ?? 0) - r.getBoundingClientRect().top;
    if (was.has(s) && d) r.animate([{ transform: 'translateY(' + d + 'px)' }, { transform: 'none' }], { duration: 450, easing: EASE });
  }
}

function drawPlay(S) {
  const { play } = S, open = play.stage === 'ask', p = app.me(), mine = p.got?.[play.n], can = app.can('answer');
  setText(ui.count, 'Question ' + (play.n + 1) + ' of ' + play.count + '  ·  ' + play.topic);
  [...ui.dots.children].forEach((d, i) => { d.className = i < play.n || (i === play.n && !open) ? 'past' : i === play.n ? 'now' : ''; });
  setText(ui.q, play.q);
  const key = S.round + ':' + play.n + ':' + play.stage;
  if (key !== askKey) {
    askKey = key;
    posted(); shownMiss = 0;
    ui.input.value = '';
    if (open) { if (canMove()) ui.q.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: EASE }); }
    else ui.input.blur();
  }
  setHidden(ui.form, !open || !p.inRound || !!mine);
  if (can && !matchMedia('(pointer:coarse)').matches && $('sheet').hidden) focusSoon();
  if (mine) posted();
  ui.go.disabled = !can && !mail && app.net.status === 'online';
  const miss = S.you.miss;
  if (miss && miss.n !== shownMiss) {
    const fresh = !!mail;
    shownMiss = miss.n; posted();
    if (fresh) { ui.input.select(); if (canMove()) ui.form.animate([0, -7, 6, -4, 0].map((x) => ({ transform: 'translateX(' + x + 'px)' })), { duration: 280 }); }
  }
  let note = '', cls = '';
  if (open) {
    if (!p.inRound) note = 'You are watching this round';
    else if (mine) { note = 'Locked in: ' + S.you.answer; cls = 'win-t'; }
    else if (miss) { note = '"' + miss.text + '" is not on the list. ' + (miss.near?.length ? 'Did you mean' : 'Try another'); cls = miss.near?.length ? '' : 'lose-t'; }
    else note = 'Rarer answers have longer odds and more points';
  } else if (play.missed?.length) note = 'Also right: ' + play.missed.map((m) => m.a + ' (' + TIERS[m.tier].points + ')').join(', ');
  setText(ui.note, note);
  const near = can && miss?.near?.length ? miss.near : [], nearKey = near.join('|');
  setHidden(ui.near, !near.length);
  if (ui.near.key !== nearKey) {
    ui.near.key = nearKey;
    ui.near.replaceChildren(...near.map((name) => { const b = el('button', 'btn sm', name); b.type = 'button'; b.onclick = () => { if (!mail) { ui.input.value = name; mail = name; post(); } }; return b; }));
  }
  ui.note.className = 'ls-note ' + cls;
  drawRows(S);
}

/** After the draw, because the button that was just pressed still has the focus while it runs. */
function focusSoon() {
  requestAnimationFrame(() => {
    const at = document.activeElement;
    if (ui.input.offsetParent && app.can('answer') && (at === document.body || $('ctl').contains(at))) ui.input.focus({ preventScroll: true });
  });
}

let endKey = '';
function drawEnd(S) {
  const list = [...(S.play?.table || [])].sort((a, b) => b.points - a.points || a.seat - b.seat), spot = (p) => 1 + list.filter((q) => q.points > p.points).length;
  const key = S.round + ':' + list.map((p) => [p.seat, p.name, p.net, p.points]).join();
  if (key === endKey) return;
  const fresh = !endKey.startsWith(S.round + ':');
  endKey = key;
  const top = list.filter((p) => p.points === list[0]?.points);
  setText(ui.endTitle, !list.length ? 'Round over' : list.length === 1 ? pts(list[0].points) : top.length > 1 ? 'A tie at ' + pts(top[0].points) : top[0].name + ' wins with ' + pts(top[0].points));
  ui.table.classList.toggle('many', list.length > 4);
  ui.table.replaceChildren(...list.map((p, i) => {
    const li = el('li', (p.seat === S.you?.seat ? 'me' : '') + (list.length > 1 && spot(p) === 1 ? ' first' : '')), cells = el('span', 'cells');
    p.got.forEach((g, k) => { const c = el('i', g ? 't' + g.tier : 'none', g?.pts || 0); c.title = 'Question ' + (k + 1) + ': ' + (g ? g.a : 'no answer'); cells.append(c); });
    li.append(el('span', 'pos', spot(p)), el('b', null, p.name), cells, el('span', 'sum', p.points),
      el('span', 'net ' + (p.net > 0 ? 'win-t' : p.net < 0 ? 'lose-t' : ''), p.net ? (p.net > 0 ? '+' : '−') + brief(p.net) : 'Even'));
    if (fresh && canMove()) li.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: 90 * (list.length - 1 - i), easing: EASE, fill: 'backwards' });
    return li;
  }));
}

function draw(S) {
  if (!S || S.phase === 'lobby') return;
  const betting = S.phase === 'betting', done = S.phase === 'results';
  setHidden(ui.intro, !betting); setHidden(ui.play, betting || done); setHidden(ui.end, !done);
  const solo = S.seats.filter(Boolean).length === 1;
  if (betting) {
    setText(ui.lead, solo ? 'Harder answers score more. Your score sets the payout.' : 'Harder answers score more. The same answer as someone else scores half.');
    setHidden(ui.solo, !solo);
    order = askKey = endKey = ''; posted(); ui.input.value = ''; rows.forEach((r) => r.remove()); rows.clear();
  } else if (done) drawEnd(S);
  else drawPlay(S);
  drawBar(S);
}

shell({
  game: 'krillion', title: 'Krillion', mount, draw, format: versus, direct: () => 'stake', betName: () => 'your stake',
  events(list, prev, S) {
    for (const e of list) {
      const mine = e.seat === S.you?.seat;
      if (e.e === 'answer') { app.sound(mine ? 'locked' : 'chip'); }
      if (e.e === 'miss' && mine) app.sound('nope');
      if (e.e === 'asking' || e.e === 'question') app.sound('ask');
      if (e.e === 'reveal') app.sound(app.me()?.got?.[S.play?.n] ? 'points' : 'push');
    }
  },
  status(S, p) {
    if (S.phase === 'asking') {
      const pot = S.seats.reduce((n, q) => n + (q?.inRound ? q.bet : 0), 0), many = S.seats.filter((q) => q?.inRound).length > 1;
      const stake = many ? money(pot) + ' in the pot' : money(p.bet) + ' staked, 300 points breaks even';
      if (!p.inRound) return { title: 'Watching this round', sub: stake };
      const g = p.got[S.play.n];
      if (S.play.stage === 'ask') {
        const w = g ? wait(S, p) : [];
        return { title: pts(p.points), sub: g ? (w.length ? 'Waiting for ' + (w.length > 1 ? w.length + ' players' : w[0].name) : 'Here we go') : stake };
      }
      return { title: g ? TIERS[g.tier].name + ', +' + g.pts : 'No points this time', sub: pts(p.points) + ' so far', color: g ? 'win-t' : '' };
    }
    if (S.phase !== 'results') return null;
    const n = p.roundNet;
    if (n == null) return { title: 'Round over', sub: 'You sat this round out' };
    return { title: n > 0 ? 'You won ' + money(n) : n < 0 ? 'You lost ' + money(n) : 'You broke even', sub: 'You scored ' + pts(p.points), color: n > 0 ? 'win-t' : n < 0 ? 'lose-t' : '' };
  },
  plate: (p, S) => (S.phase === 'asking' && p.inRound ? { text: p.points + ' pts', color: '' } : null),
  past: (h) => el('span', 'win-t', h.best.names.join(', ') + ' ' + h.best.points + ' pts'),
});
