// The first page: pick a game, join a room by its code, or go back to a seat.
// Nothing here may deal: a code this phone hosts is opened by its own game page, never by Net.
import { cardEl } from './cards.js?v=a1e1151e44';
import { Net } from './net.js?v=a1e1151e44';
import { savedRoom } from './host.js?v=a1e1151e44';

const NAMES = { blackjack: 'Blackjack', roulette: 'Roulette', krillion: 'Krillion' };
const NO_ROOM = 'No open room with that code. Check it, and that the host has the game open.';
const OFFLINE = 'You are offline. Connect to the internet and try again.';
const GIVE_UP_MS = 40000;

const $ = (id) => document.getElementById(id);
const get = (k) => { try { return localStorage.getItem('bj.' + k); } catch { return null; } };
// Krillion was called Longshot until January 2027: a seat from then still works.
try { if (get('game') === 'longshot') localStorage.setItem('bj.game', 'krillion'); } catch {}
const gameOf = (g) => { const v = g || 'blackjack'; return Object.hasOwn(NAMES, v) ? v : null; };
const hosted = (code) => { const s = savedRoom(); return s && String(s.code) === code ? s : null; };

/** The seat this phone can still go back to: {game, code, host} or null. */
function seat() {
  const code = get('code'), game = gameOf(get('game'));
  if (!game || !get('token') || !/^\d{4}$/.test(code || '') || get('tokenCode') !== code) return null;
  const host = !!hosted(code);
  return host || get('pinCode') === code ? { game, code, host } : null;
}

/* pictures */
function wheelSVG() {
  const order = [0,32,15,19,4,21,2,25,17,34,6,27,13,36,11,30,8,23,10,5,24,16,33,1,20,14,31,9,22,18,29,7,28,12,35,3,26];
  const at = (r, a) => (100 + r * Math.sin(a)).toFixed(2) + ' ' + (100 - r * Math.cos(a)).toFixed(2);
  const step = 2 * Math.PI / 37;
  let s = '<circle cx="100" cy="100" r="98" fill="#4a2a17"/><circle cx="100" cy="100" r="98" fill="none" stroke="#7a4a2a" stroke-width="2"/><circle cx="100" cy="100" r="87" fill="#d8d6d0"/>';
  order.forEach((n, i) => {
    const a = (i - .5) * step, b = a + step, fill = n === 0 ? '#1f8a4c' : i % 2 ? '#c4202f' : '#17171a';
    s += '<path d="M' + at(85, a) + 'A85 85 0 0 1 ' + at(85, b) + 'L' + at(50, b) + 'A50 50 0 0 0 ' + at(50, a) + 'Z" fill="' + fill + '" stroke="#d8d6d0" stroke-width=".9"/>'
      + '<text transform="rotate(' + (i * 360 / 37).toFixed(2) + ' 100 100)" x="100" y="26.500" text-anchor="middle" font-family="-apple-system,Arial,sans-serif" font-size="9" font-weight="700" fill="#fff">' + n + '</text>';
  });
  s += '<circle cx="100" cy="100" r="68" fill="none" stroke="#d8d6d0" stroke-width=".9"/><circle cx="100" cy="100" r="50" fill="#5b341d" stroke="#d8d6d0" stroke-width="1.5"/>';
  for (let k = 0; k < 4; k++) s += '<g transform="rotate(' + (k * 90 + 45) + ' 100 100)"><path d="M97.500 100V70h5v30Z" fill="#d8d6d0"/><circle cx="100" cy="68" r="5" fill="#eceae4"/></g>';
  const ball = at(59, 7 * step).split(' ');
  s += '<circle cx="100" cy="100" r="13" fill="#eceae4"/><circle cx="100" cy="100" r="6" fill="#8b8b93"/>'
    + '<circle cx="' + ball[0] + '" cy="' + ball[1] + '" r="6.500" fill="#fff" stroke="#000" stroke-opacity=".5"/>';
  return '<svg viewBox="0 0 200 200" aria-hidden="true" focusable="false">' + s + '</svg>';
}
const fan = document.createElement('span');
fan.className = 'fan';
fan.append(cardEl({ r: 'A', s: 'S' }), cardEl({ r: 'K', s: 'H' }));
$('art-blackjack').append(fan);
$('art-roulette').innerHTML = wheelSVG();

/* going to a game */
function go(url) {
  try { history.replaceState(null, '', location.pathname); } catch {}   // coming back must not search again
  location.assign(url);
}

function drawBack() {
  const s = seat();
  $('back').hidden = !s;
  if (!s) return;
  $('back-btn').href = s.game + '.html';
  $('back-btn').textContent = 'Back to ' + NAMES[s.game] + ', room ' + s.code;
  $('back-note').hidden = !s.host;
}

/* joining */
const net = new Net({ game: null });
let looking = false, giveUp = 0;

function say(text, bad = false) { $('msg').textContent = text; $('msg').classList.toggle('bad', bad); }

function stop(text = '', bad = false) {
  clearTimeout(giveUp);
  const was = looking;
  looking = false;
  if (was) net.close();
  $('join-btn').disabled = false;
  say(text, bad);
}

function join(code) {
  if (looking) return;
  if (!/^\d{4}$/.test(code)) { say('Enter the 4 digit code.', true); $('code').focus(); return; }
  const own = hosted(code);
  if (own) {
    const game = gameOf(own.type);
    return game ? go(game + '.html?room=' + code) : say(NO_ROOM, true);
  }
  const mine = seat();
  if (mine?.code === code) return go(mine.game + '.html');
  if (navigator.onLine === false) return say(OFFLINE, true);
  looking = true;
  $('join-btn').disabled = true;
  $('code').blur();
  say('Looking for the room');
  giveUp = setTimeout(() => stop('The room is not answering. Try again.', true), GIVE_UP_MS);
  net.connect(code);
}

net.addEventListener('othergame', ({ detail: m }) => {
  if (!looking) return;
  const game = gameOf(m.game);
  if (!game) return stop('That room plays a game this page does not know. Refresh and try again.', true);
  stop('Opening ' + NAMES[game]);
  go(game + '.html?room=' + m.code);
});
net.addEventListener('error', ({ detail: m }) => {
  if (looking) stop(m.error === 'bad_code' ? NO_ROOM : m.msg || 'Could not join. Try again.', true);
});
addEventListener('offline', () => { if (looking) stop(OFFLINE, true); });
addEventListener('online', () => { if ($('msg').textContent === OFFLINE) say(''); });

$('join').onsubmit = (e) => { e.preventDefault(); join($('code').value); };
$('code').oninput = () => {
  const v = $('code').value.replace(/\D/g, '').slice(0, 4);
  if (v !== $('code').value) $('code').value = v;
  stop();
};

drawBack();
addEventListener('pageshow', (e) => { if (e.persisted) { stop(); drawBack(); } });
addEventListener('storage', drawBack);

const shared = new URLSearchParams(location.search).get('room');
if (/^\d{4}$/.test(shared || '')) { $('code').value = shared; join(shared); }
