// Playing cards. Size is driven by the CSS variable --card-w.
const SUITS = {
  H: ['hearts', 'M50 91C22 66 7 51 7 31 7 17 17 8 29 8c9 0 17 5 21 14C54 13 62 8 71 8c12 0 22 9 22 23 0 20-15 35-43 60Z'],
  D: ['diamonds', 'M50 5 86 50 50 95 14 50Z'],
  S: ['spades', 'M50 6C24 31 8 43 8 60c0 12 9 20 20 20 7 0 13-3 17-8-1 10-5 17-12 22h34c-7-5-11-12-12-22 4 5 10 8 17 8 11 0 20-8 20-20C92 43 76 31 50 6Z'],
  C: ['clubs', 'M50 6c-12 0-21 9-21 20 0 6 2 11 6 15-3-2-6-2-9-2C14 39 5 48 5 59s9 20 21 20c8 0 15-4 19-11-1 11-5 20-12 26h34c-7-6-11-15-12-26 4 7 11 11 19 11 12 0 21-9 21-20s-9-20-21-20c-3 0-6 0-9 2 4-4 6-9 6-15C71 15 62 6 50 6Z'],
};
const RANKS = { A: 'ace', J: 'jack', Q: 'queen', K: 'king' };

export function suitSVG(s) {
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><path fill="currentColor" d="${(SUITS[s] || SUITS.S)[1]}"/></svg>`;
}

export function cardName(card) {
  if (!card || card.hidden || !SUITS[card.s]) return 'face-down card';
  return `${RANKS[card.r] || card.r} of ${SUITS[card.s][0]}`;
}

function paint(el, card) {
  const face = el.querySelector('.card-face');
  const known = card && !card.hidden && SUITS[card.s];
  face.classList.toggle('red', !!known && (card.s === 'H' || card.s === 'D'));
  face.replaceChildren();
  if (known) {
    const idx = document.createElement('div');
    idx.className = 'card-idx';
    idx.innerHTML = '<span></span>' + suitSVG(card.s);
    idx.firstChild.textContent = card.r;
    if (card.r === '10') idx.firstChild.className = 'ten';
    const pip = document.createElement('div');
    pip.className = 'card-pip';
    pip.innerHTML = suitSVG(card.s);
    face.append(idx, pip);
  }
  el.dataset.card = known ? card.r + card.s : 'hidden';
}

/** A hidden card ({hidden:true}) is always face down, and holds no identity. */
export function cardEl(card, { faceDown = false } = {}) {
  const el = document.createElement('div');
  el.className = 'card';
  el.setAttribute('role', 'img');
  const down = faceDown || !card || !!card.hidden;
  el.innerHTML = '<div class="card-inner"><div class="card-face"></div><div class="card-back"></div></div>';
  el.firstChild.classList.toggle('down', down);
  paint(el, card);
  el.setAttribute('aria-label', down ? 'face-down card' : cardName(card));
  return el;
}

/** Turn a hidden card face up. */
export function flip(el, card) {
  if (card) paint(el, card);
  el.setAttribute('aria-label', cardName(card));
  void el.offsetWidth;            // make sure the turned-down state was painted, so the flip animates
  el.querySelector('.card-inner').classList.remove('down');
}
