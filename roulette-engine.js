// European roulette: one zero, so every bet has the same 2.7% house edge.
import { Party } from './party.js?v=a1e1151e44';
import { randomInt } from './engine.js?v=a1e1151e44';

/** The pockets in the order they sit on the wheel, clockwise. */
export const WHEEL = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
export const colorOf = (n) => (n === 0 ? 'green' : RED.has(n) ? 'red' : 'black');

/** Bet key: what it is called, what it pays to 1, and which numbers win. */
export const BETS = new Map([
  ...Array.from({ length: 37 }, (_, n) => ['n' + n, { label: String(n), pays: 35, wins: (x) => x === n }]),
  ['red', { label: 'Red', pays: 1, wins: (x) => colorOf(x) === 'red' }],
  ['black', { label: 'Black', pays: 1, wins: (x) => colorOf(x) === 'black' }],
  ['odd', { label: 'Odd', pays: 1, wins: (x) => x % 2 === 1 }],
  ['even', { label: 'Even', pays: 1, wins: (x) => x > 0 && x % 2 === 0 }],
  ['low', { label: '1 to 18', pays: 1, wins: (x) => x >= 1 && x <= 18 }],
  ['high', { label: '19 to 36', pays: 1, wins: (x) => x >= 19 }],
  ...[1, 2, 3].map((d) => ['d' + d, { label: ['1st', '2nd', '3rd'][d - 1] + ' 12', pays: 2, wins: (x) => x > 0 && Math.ceil(x / 12) === d }]),
  // c1 is 1, 4, 7 and so on, c2 is 2, 5, 8, c3 is 3, 6, 9.
  ...[1, 2, 3].map((c) => ['c' + c, { label: 'Column ' + c, pays: 2, wins: (x) => x > 0 && (x - 1) % 3 === c - 1 }]),
]);

// Inside bets on neighbouring numbers. The key is 'i' and the numbers from low to high: i1-2, i1-2-4-5.
const inside = (nums, name, pays) => {
  const set = [...nums].sort((a, b) => a - b);
  BETS.set('i' + set.join('-'), { label: name + ' ' + set.join(', '), pays, wins: (x) => set.includes(x), numbers: set });
};
for (let n = 1; n <= 36; n++) {
  const right = n % 3 !== 0, down = n <= 33; // the layout has 12 rows of 3
  if (right) inside([n, n + 1], 'Split', 17);
  if (down) inside([n, n + 3], 'Split', 17);
  if (right && down) inside([n, n + 1, n + 3, n + 4], 'Corner', 8);
  if (n % 3 === 1) inside([n, n + 1, n + 2], 'Street', 11);
  if (n % 3 === 1 && down) inside([n, n + 1, n + 2, n + 3, n + 4, n + 5], 'Six line', 5);
}
for (const n of [1, 2, 3]) inside([0, n], 'Split', 17);
inside([0, 1, 2], 'Trio', 11);
inside([0, 2, 3], 'Trio', 11);
inside([0, 1, 2, 3], 'First four', 8);

export class Game extends Party {
  get type() { return 'roulette'; }
  get playPhase() { return 'spinning'; }
  get playMs() { return 9000; }
  _valid(key) { return BETS.has(key); }
  _sane(s, live) { return !live || (Number.isInteger(s.play.number) && s.play.number >= 0 && s.play.number <= 36); }
  _roll() { return { number: randomInt(37) }; }
  _pays(key, amount) { const b = BETS.get(key); return b.wins(this.s.play.number) ? amount * (b.pays + 1) : 0; }
  _summary() { return { number: this.s.play.number }; }
}
