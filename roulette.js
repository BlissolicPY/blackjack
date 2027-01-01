// The roulette table: the layout you bet on, the wheel, and paying out. Rules are in roulette-engine.js.
import { shell, el, money, setText, setHidden, swap, canMove, tone, list, EASE } from './shell.js?v=a1e1151e44';
import { WHEEL, BETS, colorOf } from './roulette-engine.js?v=a1e1151e44';
import { breakdown } from './chips.js?v=a1e1151e44';
import { define } from './sound.js?v=a1e1151e44';

const cap = (s) => s[0].toUpperCase() + s.slice(1);
const named = (n) => (n ? n + ' ' + colorOf(n) : 'Zero');
const brief = (n) => (n < 1000 ? n : +(n / 1000).toFixed(2) + 'k');
const short = (n) => '$' + brief(n);
const add = (to, cls, tag = 'div', text) => { const n = el(tag, cls, text); to.append(n); return n; };
const clamp = (a, x, b) => Math.max(a, Math.min(b, x));

// ---------- where every bet sits ----------
// u runs along the table: zero is 0 to 1, the twelve rows of three 1 to 13, the column bets 13 to 14.
// v runs across it: 0 to 1 is the column of 1, 4, 7. The outside bets are beyond v = 0.
const uOf = (n) => 1 + Math.floor((n - 1) / 3), vOf = (n) => (n - 1) % 3;
const KINDS = [['split', 'Splits', 17], ['corner', 'Corners', 8], ['street', 'Streets', 11], ['line', 'Six lines', 5]];
const SPOTS = [];
for (const [key, b] of BETS) {
  if (!b.numbers) continue;
  const s = b.numbers, a = s[0], n = s.length;
  const kind = b.pays === 17 ? 'split' : b.pays === 8 ? 'corner' : b.pays === 11 ? 'street' : 'line';
  let u, v;
  if (a === 0) { u = 1; v = n === 2 ? vOf(s[1]) + .5 : n === 4 ? 0 : s[1] === 1 ? 1 : 2; }
  else if (n === 2) { const across = s[1] - a === 1; u = uOf(a) + (across ? .5 : 1); v = vOf(a) + (across ? 1 : .5); }
  else { u = uOf(a) + (n === 3 ? .5 : 1); v = n === 4 ? vOf(a) + 1 : 0; }
  SPOTS.push({ key, kind, u, v });
}
const spotAt = new Map(SPOTS.map((s) => [s.u + ',' + s.v, s]));
const spotOf = new Map(SPOTS.map((s) => [s.key, s]));

// ---------- the wheel ----------
const STEP = 360 / 37, LAND = .82;            // the ball is at rest after this part of the spin
const at = (r, deg) => { const a = deg * Math.PI / 180; return [r * Math.sin(a), -r * Math.cos(a)]; };
const pt = (r, deg) => at(r, deg).map((x) => x.toFixed(2)).join(' ');
const INK = { red: '#b4202f', black: '#17171b', green: '#0f8a53' };
function rotorSVG() {
  let s = '<circle r="82" fill="#0b0b0d"/>';
  WHEEL.forEach((n, i) => {
    const a = i * STEP - STEP / 2, b = a + STEP, m = i * STEP;
    s += '<path d="M' + pt(82, a) + 'A82 82 0 0 1 ' + pt(82, b) + 'L' + pt(49, b) + 'A49 49 0 0 0 ' + pt(49, a) + 'Z" fill="' + INK[colorOf(n)] + '"/>'
      + '<text transform="rotate(' + m.toFixed(3) + ') translate(0 -73.5)" dy=".36em" text-anchor="middle" font-size="9" font-weight="700" fill="#fff">' + n + '</text>';
  });
  s += '<circle r="57.5" fill="none" stroke="#000" stroke-opacity=".3" stroke-width="17"/>';
  for (let i = 0; i < 37; i++) s += '<path d="M' + pt(66, (i + .5) * STEP) + 'L' + pt(49, (i + .5) * STEP) + '" stroke="#cfcfd6" stroke-opacity=".75" stroke-width=".7"/>';
  s += '<circle r="82" fill="none" stroke="#8b8b95" stroke-width=".8"/><circle r="66" fill="none" stroke="#8b8b95" stroke-width=".7"/>'
    + '<circle r="49" fill="#1a1a1e" stroke="#8b8b95" stroke-width="1"/>';
  for (let i = 0; i < 8; i++) s += '<path d="M' + pt(47, i * 45) + 'L' + pt(33, i * 45) + '" stroke="#34343b" stroke-width="1.2"/>';
  return '<svg viewBox="-100 -100 200 200" aria-hidden="true">' + s + '<circle r="33" fill="#0c0c0e" stroke="#4a4a53" stroke-width="1"/></svg>';
}
const rimSVG = () => {
  let s = '<circle r="99" fill="#1c1c21" stroke="#55555f" stroke-width="1"/><circle r="93" fill="#101013" stroke="#34343b" stroke-width="1"/>';
  for (let i = 0; i < 8; i++) s += '<path d="M0 -92.2 1.4 -88.6 0 -85 -1.4 -88.6Z" transform="rotate(' + (i * 45 + 11) + ')" fill="#5c5c66"/>';
  return '<svg viewBox="-100 -100 200 200" aria-hidden="true">' + s + '</svg>';
};
/** Everything about the spin at t (0 to 1): how far the wheel has turned, where the ball is. */
function pose(play, t) {
  const turn = (x) => (play.startAt % 360) + 520 * (1 - (1 - x) ** 2), pocket = WHEEL.indexOf(play.number) * STEP;
  if (t >= LAND) return { wheel: turn(t), ball: turn(t) + pocket, r: 57 };
  const x = t / LAND, ball = turn(LAND) + pocket + 2340 * (1 - x) ** 2.2;
  const hop = (a, b, h) => 57 + h * 4 * ((x - a) / (b - a)) * ((b - x) / (b - a));
  const r = x < .7 ? 88 : x < .83 ? 88 - 31 * ((x - .7) / .13) ** 2 : x < .91 ? hop(.83, .91, 12) : x < .965 ? hop(.91, .965, 5) : hop(.965, 1, 2);
  return { wheel: turn(t), ball, r };
}
const KNOCKS = [.83, .91, .965, 1].map((x) => x * LAND);

let rollGain = 1;
define('rl-roll', (t, s) => {
  s.noise(t, .5, { f0: 900 + 500 * rollGain, q: 1.6, gain: .035 + .05 * rollGain, attack: .16 });
  s.noise(t, .5, { type: 'lowpass', f0: 260, gain: .05 * rollGain, attack: .16 });
});
define('rl-knock', (t, s) => { s.tone(t, .035, s.rnd(1500, 1800), .09, { attack: .0008 }); s.noise(t, .02, { f0: 3000, q: .8, gain: .16, attack: .0008 }); });

// ---------- the page ----------
const ui = {};
const cells = new Map(), marks = new Map(), points = new Map();
let G = null, kind = null, flashTimer = 0, tipTimer = 0, pointer = 'mouse', loop = 0, landTimer = 0, beat = { roll: 0, knock: 0 }, lastPlay = null;

function mount(stage, app) {
  ui.stage = stage;
  // the wheel
  const w = ui.wheel = add(stage, 'rl-wheel');
  w.setAttribute('role', 'img');
  w.setAttribute('aria-label', 'Roulette wheel');
  add(w, 'rl-rim').innerHTML = rimSVG();
  ui.rotor = add(w, 'rl-rotor');
  ui.rotor.innerHTML = rotorSVG();
  ui.ball = add(w, 'rl-ball');
  ui.hub = add(w, 'rl-hub');
  ui.hub.append(el('b'), el('span'));
  ui.slip = add(stage, 'rl-slip');
  // the table
  const t = ui.table = add(stage, 'rl-table');
  ui.banner = add(t, 'rl-banner');
  ui.banner.append(el('b'), el('span'));
  ui.past = add(t, 'rl-past');
  ui.past.setAttribute('aria-label', 'Last numbers, newest first');
  ui.more = add(t, 'rl-more', 'button', 'Splits, corners');
  ui.more.type = 'button';
  ui.more.onclick = () => { kind = kind ? null : 'split'; app.sound('chip'); G = null; draw(app.state, app); };
  const b = ui.board = add(t, 'rl-board');
  for (const [key, bet] of BETS) {
    if (bet.numbers) continue;
    const c = add(b, 'rl-cell', 'button'), n = +key.slice(1);
    c.type = 'button';
    c.dataset.key = key;
    c.setAttribute('aria-label', bet.label + ', pays ' + bet.pays + ' to 1');
    c.classList.add(/^n/.test(key) ? colorOf(n) : key === 'red' || key === 'black' ? key : 'felt', /^[nc]\d/.test(key) ? 'num' : 'out');
    add(c, 'lb', 'span', /^c/.test(key) ? '2:1' : bet.label);
    cells.set(key, c);
  }
  ui.kinds = add(b, 'rl-kinds');
  for (const [k, name, pays] of KINDS) {
    const c = add(ui.kinds, 'rl-kind', 'button');
    c.type = 'button'; c.dataset.kind = k;
    c.append(el('b', null, name), el('span', null, pays + ' to 1'));
    c.onclick = (e) => { e.stopPropagation(); kind = k; app.sound('chip'); draw(app.state, app); };
  }
  const done = add(ui.kinds, 'rl-kind done', 'button', 'Done');
  done.type = 'button';
  done.onclick = (e) => { e.stopPropagation(); ui.more.onclick(); };
  for (const s of SPOTS) {
    const p = add(b, 'rl-pt', 'button');
    p.type = 'button'; p.dataset.key = s.key;
    p.setAttribute('aria-label', BETS.get(s.key).label + ', pays ' + BETS.get(s.key).pays + ' to 1');
    points.set(s.key, p);
  }
  ui.marks = add(b, 'rl-marks');
  ui.tip = add(t, 'rl-tip');

  b.addEventListener('pointerdown', (e) => { pointer = e.pointerType; }, true);
  b.addEventListener('click', (e) => {
    if (e.target.closest('.rl-kind')) return;
    const key = e.detail === 0 ? e.target.closest('[data-key]')?.dataset.key : hit(e);
    if (!key) return;
    if (app.state?.phase === 'betting') app.place(key);
    show(key, app);
    clearTimeout(flashTimer);
    if (pointer !== 'mouse' || e.detail === 0) flashTimer = setTimeout(() => show(null), 1300);
  });
  b.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { clearTimeout(flashTimer); show(e.target.closest('.rl-kind') ? null : hit(e), app, true); } });
  b.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') show(null); });
}

/** The bet under the pointer. Edges and corners only count for a mouse, or in the splits view. */
function hit(e) {
  const box = ui.board.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top;
  const u = G.up ? y / G.a : x / G.a, v = G.up ? (x - G.side) / G.b : 3 - y / G.b;
  if (kind && u < 13 && v > -.12) {
    const set = SPOTS.filter((s) => s.kind === kind), row = clamp(1, u, 12.99);
    if (kind === 'line') return set.reduce((a, s) => (Math.abs(s.u - u) < Math.abs(a.u - u) ? s : a)).key;
    if (kind === 'street') return u < 1.12 ? (v < 1.5 ? 'i0-1-2' : 'i0-2-3') : spotAt.get(Math.floor(row) + .5 + ',0').key;
    const far = (s) => Math.hypot((s.u - u) * G.a, (s.v - v) * G.b);
    return set.reduce((a, s) => (far(s) < far(a) ? s : a)).key;
  }
  if (pointer === 'mouse' && !kind) {
    const lu = Math.min(11, G.a * .24) / G.a, lv = Math.min(11, G.b * .24) / G.b, ru = Math.round(u), rv = Math.round(v);
    const onU = Math.abs(u - ru) < lu && ru >= 1 && ru <= 12, onV = Math.abs(v - rv) < lv && rv >= 0 && rv <= 2;
    if ((onU || onV) && v > -lv && v < 3 && u > 1 - lu && u < 13) {
      const s = spotAt.get((onU ? ru : Math.floor(u) + .5) + ',' + (onV ? rv : Math.floor(v) + .5));
      if (s) return s.key;
    }
  }
  if (v >= 0 && v <= 3) {
    if (u < 1) return 'n0';
    const c = clamp(0, Math.floor(v), 2);
    return u >= 13 ? 'c' + (c + 1) : 'n' + (3 * Math.floor(u - 1) + c + 1);
  }
  return e.target.closest('.rl-cell')?.dataset.key ?? null;
}

/** Light up what a bet covers and say what it pays. */
let shown = null;
function show(key, app, hover) {
  if (key === shown && hover) return;
  shown = key;
  const bet = BETS.get(key);
  // A tap on an outside bet lights only that spot, the mouse and inside bets show the numbers they cover.
  const wide = hover || bet?.numbers;
  for (const [k, c] of cells) c.classList.toggle('lit', !!bet && (k === key || (!!wide && k[0] === 'n' && bet.wins(+k.slice(1)))));
  for (const [k, p] of points) p.classList.toggle('lit', k === key);
  clearTimeout(tipTimer);
  if (!bet || app.state.phase !== 'betting') { ui.table.classList.remove('tipped'); return; }
  const S = app.state, others = S.seats.filter((p) => p && p.seat !== S.you?.seat && p.bets[key]).map((p) => p.name + ' ' + money(p.bets[key]));
  const name = (/^n/.test(key) ? 'Number ' : '') + bet.label;
  setText(ui.tip, G.up ? (bet.numbers ? name.replace(/ \d.*/, '') : name) + ' pays ' + bet.pays + ':1' : [name + ' pays ' + bet.pays + ' to 1', ...others].join(' · '));
  tipTimer = setTimeout(() => ui.table.classList.add('tipped'), hover && !ui.table.classList.contains('tipped') ? 200 : 0);
}

// ---------- sizes ----------
function rect(key) {
  const { a, b, up, side } = G, n = +key.slice(1);
  const box = (u, v, du, dv) => (up ? { x: side + v * b, y: u * a, w: dv * b, h: du * a } : { x: u * a, y: (3 - v - dv) * b, w: du * a, h: dv * b });
  const s = spotOf.get(key);
  if (s) { const p = box(s.u, s.v, 0, 0); return { x: p.x - 9, y: p.y - 9, w: 18, h: 18 }; }
  if (key === 'n0') return box(0, 0, 1, 3);
  if (key[0] === 'n') return box(uOf(n), vOf(n), 1, 1);
  if (/^c\d/.test(key)) return box(13, n - 1, 1, 1);
  const wide = up ? side * .45 : G.o;
  if (/^d\d/.test(key)) return up ? { x: side - wide, y: a * (1 + 4 * (n - 1)), w: wide, h: 4 * a } : { x: a * (1 + 4 * (n - 1)), y: 3 * b, w: 4 * a, h: G.o };
  const i = ['low', 'even', 'red', 'black', 'odd', 'high'].indexOf(key);
  return up ? { x: 0, y: a * (1 + 2 * i), w: side - wide, h: 2 * a } : { x: a * (1 + 2 * i), y: 3 * b + G.o, w: 2 * a, h: G.o };
}
const put = (n, r) => { n.style.left = r.x + 'px'; n.style.top = r.y + 'px'; n.style.width = r.w + 'px'; n.style.height = r.h + 'px'; };

function layout(S) {
  const w = ui.stage.clientWidth, h = ui.stage.clientHeight, results = S.phase === 'results', betting = S.phase === 'betting';
  const sig = [w, h, results, S.phase === 'spinning', !!kind].join();
  if (!w || !h || G?.sig === sig) return;
  const both = w >= 560 && h >= 560, up = !both && w < h * 1.15, g = G = { sig, w, h, up, both };
  const W = Math.min(w - 16, 1000);
  let wheel, cx, cy;
  if (up) {
    const head = results ? 70 : 0;
    g.a = Math.min(46, (h - head - 8) / 14);
    g.side = Math.round(W * .335);
    g.b = (W - g.side) / 3;
    g.x = (w - W) / 2;
    g.y = head + Math.max(2, (h - head - 14 * g.a) / 2);
    wheel = Math.min(w - 16, h - 104); cx = w / 2; cy = Math.max(wheel / 2 + 4, (h - 100) / 2);
  } else {
    const head = results && !both ? 62 : 40;
    g.a = W / 14;
    g.b = both ? clamp(42, h * .078, 72) : Math.min(96, (h - head - 8) / 5);
    g.o = both ? g.b * .82 : g.b;
    const tall = 3 * g.b + 2 * g.o;
    g.x = (w - W) / 2;
    g.y = both ? h - tall - 14 : head + (h - head - tall - 4) / 2;
    wheel = both ? Math.min(w - 32, g.y - head - 16) : Math.min(h - 12, w - 150);
    cx = both ? w / 2 : wheel / 2 + 6; cy = both ? (g.y - head) / 2 : h / 2;
  }
  g.tall = up ? 14 * g.a : 3 * g.b + 2 * g.o;
  g.wheel = wheel;
  ui.stage.classList.toggle('up', up);
  ui.stage.classList.toggle('both', both);
  put(ui.wheel, { x: cx - wheel / 2, y: cy - wheel / 2, w: wheel, h: wheel });
  ui.wheel.style.setProperty('--d', wheel + 'px');
  put(ui.slip, up ? { x: 8, y: cy + wheel / 2 + 8, w: w - 16, h: h - cy - wheel / 2 - 10 } : { x: wheel + 16, y: 6, w: Math.max(0, w - wheel - 22), h: h - 12 });
  put(ui.board, { x: g.x, y: g.y, w: W, h: g.tall });
  put(ui.banner, { x: g.x, y: up ? Math.max(2, g.y - 68) : 4, w: W, h: up ? 62 : 54 });
  // On a phone the two free corners of the table hold the last numbers and the splits button.
  put(ui.past, up ? { x: g.x, y: g.y, w: g.side - 6, h: g.a - 2 } : { x: g.x, y: g.y - 36, w: W - 170, h: 30 });
  put(ui.more, up ? { x: g.x, y: g.y + 13 * g.a + 3, w: g.side - 6, h: g.a - 3 } : { x: g.x + W - 160, y: g.y - 40, w: 160, h: 36 });
  // What a bet pays is said where the last numbers are, never over the table.
  put(ui.tip, up ? { x: g.x, y: g.y, w: g.side - 6, h: g.a - 2 } : both ? { x: g.x + 300, y: g.y - 36, w: W - 470, h: 30 } : { x: g.x, y: g.y - 36, w: W - 170, h: 30 });
  ui.stage.style.setProperty('--lab', (up ? (g.side < 122 ? 12 : 13) : g.a < 40 ? 13 : 14) + 'px');
  const free = up ? g.side - 6 : W - 170, tile = up ? clamp(18, g.a - 6, 24) : 26;
  g.fits = Math.min(10, Math.floor((free + 3) / (tile + 3)));
  ui.stage.style.setProperty('--tile', tile + 'px');
  put(ui.kinds, up ? { x: 0, y: g.a, w: g.side, h: 12 * g.a } : { x: g.a, y: 3 * g.b, w: 12 * g.a, h: 2 * g.o });
  for (const [k, c] of cells) put(c, rect(k));
  for (const [k, p] of points) { const r = rect(k); p.style.left = r.x + 9 + 'px'; p.style.top = r.y + 9 + 'px'; }
  g.chip = clamp(17, Math.min(g.a, g.b) * .56, 24);
  ui.board.style.setProperty('--chip-d', g.chip + 'px');
  ui.board.style.setProperty('--num', clamp(14, Math.min(g.a, g.b) * .46, 22) + 'px');
  for (const m of marks.values()) placeMark(m);
}

// ---------- chips on the table ----------
function placeMark(m) {
  const r = rect(m.key), s = m.node.style, inside = spotOf.has(m.key), num = /^[nc]\d/.test(m.key);
  m.node.classList.toggle('col', inside ? !G.up : num ? !G.up && !G.both : G.up && m.key[0] === 'd');
  m.node.classList.toggle('in', inside);
  if (inside) { s.left = r.x + 9 + 'px'; s.top = r.y + 9 + 'px'; s.width = s.height = ''; return; }
  // The name of the spot keeps its place, the chips take the rest of the cell.
  if (num && G.up) { const f = m.key === 'n0' ? .56 : .3; r.x += r.w * f; r.w *= 1 - f; }
  else if (!G.up && m.key[0] === 'd') { r.x += r.w * .55; r.w *= .45; }
  else { const top = num ? Math.min(26, r.h * .32) : Math.min(24, r.h * .42); r.y += top; r.h -= top; }
  put(m.node, r);
}
const few = (n) => breakdown(n).slice(0, 3).reduce((a, x) => a + x, 0) || n;   // a stack that fits its cell

function drawMarks(S, app) {
  const seat = S.you?.seat, over = S.phase === 'results', want = new Map();
  const put1 = (key, who, n, won) => {
    if (!n) return;
    if (!want.has(key)) want.set(key, { key, mine: 0, won: 0, others: [] });
    const m = want.get(key);
    if (who.seat === seat) { m.mine = n; m.won = won || 0; } else m.others.push({ seat: who.seat, name: who.name, won: !!won });
  };
  for (const p of S.seats) if (p) for (const [k, n] of Object.entries(p.seat === seat ? app.bets() : p.bets)) put1(k, p, n, over && p.wins?.[k]);
  for (const [k, m] of marks) if (!want.has(k)) { m.node.remove(); marks.delete(k); cells.get(k)?.classList.remove('has'); }
  for (const [key, d] of want) {
    const sig = JSON.stringify([d, over, G.both]);
    let m = marks.get(key);
    if (m?.sig === sig) continue;
    if (!m) { m = { key, node: add(ui.marks, 'rl-mark') }; marks.set(key, m); placeMark(m); }
    m.sig = sig;
    const parts = [];
    if (d.mine) {
      const c = el('div', 'me' + (over ? (d.won ? ' won' : ' lost') : ''));
      c.append(app.stack(few(d.won || d.mine)), el('span', 'amt', brief(d.won || d.mine)));
      parts.push(c);
    }
    if (d.others.length) {
      const o = el('div', 'ot');
      // Two discs fit on a spot: with more players there it is one disc and how many others.
      const shown = d.others.length > 2 ? d.others.slice(0, 1) : d.others, rest = d.others.slice(shown.length);
      if (rest.length) { const i = add(o, 'dot more', 'i', '+' + rest.length); i.title = rest.map((q) => q.name).join(', '); if (over && !rest.some((q) => q.won)) i.classList.add('lost'); }
      for (const q of shown) { const i = add(o, 'dot s' + q.seat, 'i', [...q.name][0].toUpperCase()); i.title = q.name; if (over && !q.won) i.classList.add('lost'); }
      parts.push(o);
    }
    m.node.replaceChildren(...parts);
    cells.get(key)?.classList.toggle('has', /^[nc]\d/.test(key) ? !!d.mine && (!over || !!d.won) : !over || !!d.won || d.others.some((q) => q.won));
  }
}

const tile = (n) => el('span', 'rl-tile ' + colorOf(n), n);

// ---------- the spin ----------
function setPose(p) {
  const r = G.wheel / 200;
  ui.rotor.style.transform = 'rotate(' + p.wheel.toFixed(3) + 'deg)';
  const [x, y] = at(p.r * r, p.ball);
  ui.ball.style.transform = 'translate(' + x.toFixed(2) + 'px,' + y.toFixed(2) + 'px)';
}
function hub(n) {
  setHidden(ui.hub, n == null);
  if (n == null) return;
  ui.hub.className = 'rl-hub ' + colorOf(n);
  setText(ui.hub.children[0], n);
  setText(ui.hub.children[1], cap(colorOf(n)));
}
function stop() { cancelAnimationFrame(loop); clearTimeout(landTimer); loop = 0; }
function frame(app) {
  loop = 0;
  const S = app.state;
  if (S?.phase !== 'spinning' || !G) return;
  const play = S.play, ms = app.now() - play.startAt, t = clamp(0, ms / play.duration, 1);
  if (!canMove()) {               // no motion: the ball simply appears once it would have landed
    const down = t >= LAND;
    setPose(pose(play, 1));
    ui.ball.hidden = !down;
    hub(down ? play.number : null);
    clearTimeout(landTimer);
    if (!down) landTimer = setTimeout(() => frame(app), LAND * play.duration - ms + 20);
    return;
  }
  ui.ball.hidden = false;
  setPose(pose(play, t));
  hub(t >= LAND ? play.number : null);
  if (beat.at !== play.startAt) beat = { at: play.startAt, roll: 0, knock: KNOCKS.filter((k) => k < t).length };
  if (t < LAND * .8 && ms - beat.roll > 300) { beat.roll = ms; rollGain = 1 - t / LAND; app.sound('rl-roll'); }
  while (beat.knock < KNOCKS.length && t >= KNOCKS[beat.knock]) { beat.knock++; app.sound('rl-knock'); }
  if (t < 1) loop = requestAnimationFrame(() => frame(app));
}

function draw(S, app) {
  const spinning = S.phase === 'spinning', over = S.phase === 'results' && !!S.play;
  if (S.phase !== 'betting') kind = null;
  layout(S);
  if (!G) return;
  swap(ui.wheel, spinning || G.both);
  swap(ui.table, !spinning || G.both);
  swap(ui.slip, spinning && !G.both);
  ui.stage.dataset.phase = S.phase;

  // wheel
  if (spinning) { lastPlay = S.play; if (!loop) frame(app); }
  else {
    stop();
    if (S.play) lastPlay = S.play;
    if (G.both) {
      const rest = lastPlay || { startAt: 0, number: S.history[0]?.number ?? 0 };
      setPose(pose(rest, 1));
      ui.ball.hidden = false;
      hub(over ? S.play.number : null);
    }
  }
  if (spinning && !G.both) {
    const mine = Object.entries(app.bets()).sort((a, b) => b[1] - a[1]), max = G.up ? 8 : Math.floor((G.h - 40) / 34), sig = JSON.stringify([mine, max]);
    if (ui.slip.sig !== sig) {
      ui.slip.sig = sig;
      ui.slip.replaceChildren(...mine.slice(0, max).map(([k, n]) => {
        const r = el('span', 'rl-bet');
        r.append(/^n/.test(k) ? tile(+k.slice(1)) : el('span', null, BETS.get(k).numbers?.length > 3 ? BETS.get(k).label.replace(/ (\d+),.*, (\d+)$/, ' $1 to $2') : BETS.get(k).label), el('b', null, short(n)));
        return r;
      }), ...(mine.length > max ? [el('span', 'rl-bet', '+' + (mine.length - max) + ' more')] : []));
    }
  }
  if (spinning && G.up) {            // wheel and bets sit in the middle as one group
    const list = ui.slip.childElementCount ? ui.slip.lastChild.offsetTop + ui.slip.lastChild.offsetHeight : 0;
    const top = Math.max(4, (G.h - G.wheel - (list && list + 18)) / 2);
    ui.wheel.style.top = top + 'px';
    ui.slip.style.top = top + G.wheel + 18 + 'px';
  }

  // table
  const n = over ? S.play.number : null;
  for (const [k, c] of cells) c.classList.toggle('hit', over && BETS.get(k).wins(n));
  ui.board.classList.toggle('over', over);
  setHidden(ui.banner, !over || G.both);
  if (over) {
    ui.banner.className = 'rl-banner ' + colorOf(n);
    setText(ui.banner.children[0], n);
    setText(ui.banner.children[1], n ? [cap(colorOf(n)), n % 2 ? 'odd' : 'even', n < 19 ? '1 to 18' : '19 to 36'].join(', ') : 'Zero, green');
  }
  const seen = S.history.slice(0, G.fits).map((q) => q.number), sig = seen.join();
  if (ui.past.sig !== sig) { ui.past.sig = sig; ui.past.replaceChildren(...seen.map(tile)); }
  setHidden(ui.past, over && !G.up && !G.both);
  setHidden(ui.more, S.phase !== 'betting' || !!kind);
  setHidden(ui.kinds, !kind);
  for (const c of ui.kinds.children) c.setAttribute('aria-pressed', String(c.dataset.kind === kind));
  for (const s of SPOTS) setHidden(points.get(s.key), s.kind !== kind);
  drawMarks(S, app);
}

function events(evs, prev, S) {
  if (evs.some((e) => e.e === 'betting' || e.e === 'spinning' || e.e === 'settle' || e.e === 'restart')) show(null);
  if (!evs.some((e) => e.e === 'settle') || !canMove()) return;
  // The house takes the losing chips, then pays the winning ones.
  for (const n of ui.marks.querySelectorAll('.lost')) n.animate([{ opacity: 1, transform: 'none' }, { opacity: 1, transform: 'none', offset: .45 }, { opacity: 0, transform: 'translateY(-46px)' }], { duration: 950, easing: 'ease-in' });
  for (const n of ui.marks.querySelectorAll('.won')) n.animate([{ opacity: 0, transform: 'translateY(-46px)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: 900, easing: EASE, fill: 'backwards' });
  if (!ui.banner.hidden) ui.banner.children[0].animate([{ transform: 'scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 300, easing: EASE });
}

shell({
  game: 'roulette', title: 'Roulette', mount, draw, events,
  betName: (k) => BETS.get(k)?.label ?? k,
  status(S, me) {
    if (S.phase === 'spinning') return { title: 'No more bets', sub: me.inRound ? 'You have ' + money(me.bet) + ' on the table' : 'You are sitting this one out' };
    if (S.phase !== 'results' || !S.play) return null;
    const n = me.roundNet, hits = Object.keys(me.wins || {}).map((k) => BETS.get(k).label);
    return {
      title: named(S.play.number) + (n == null ? '' : ' · ' + (n > 0 ? 'You won ' + money(n) : n < 0 ? 'You lost ' + money(n) : 'You broke even')),
      sub: n == null ? 'You sat this one out' : !hits.length ? 'None of your bets hit' : hits.length > 3 ? hits.length + ' of your bets hit' : list(hits) + ' paid',
      color: n == null ? '' : tone(n),
    };
  },
  past(h) { const s = el('span', 'rl-pastline'); s.append(tile(h.number), cap(colorOf(h.number))); return s; },
});
