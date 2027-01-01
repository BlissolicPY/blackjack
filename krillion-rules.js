// The numbers of Krillion, shared by the dealer and the page. No answers in here.
export const QUESTIONS = 5, ASK_MS = 25000, REVEAL_MS = 7000, FINAL_MS = 12000, ALL_IN_MS = 700;
export const TIERS = [
  { name: 'Favourite', odds: 'Evens', points: 20 },
  { name: 'Contender', odds: '3/1', points: 50 },
  { name: 'Outsider', odds: '10/1', points: 90 },
  { name: 'Dark horse', odds: '33/1', points: 140 },
  { name: 'Krillion', odds: '100/1', points: 200 },
];
/** Playing alone there is no pot, so the score sets what the stake is worth. */
export const SOLO = [{ from: 800, x: 3 }, { from: 600, x: 2 }, { from: 450, x: 1.5 }, { from: 300, x: 1 }, { from: 200, x: 0.5 }];
export const score = (got) => (got || []).reduce((n, g) => n + (g?.pts || 0), 0);
