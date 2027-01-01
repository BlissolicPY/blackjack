// Comparing what somebody typed with the names on a list.
const ODD = { ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ß: 'ss', æ: 'ae', œ: 'oe', ı: 'i' };
/** What is compared: no case, accents, punctuation, spaces or leading article. */
export const plain = (text) => String(text).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[øłđðþßæœı]/g, (x) => ODD[x])
  .replace(/&/g, ' and ').replace(/\+/g, ' plus ').replace(/#/g, ' sharp ').replace(/['’`.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().replace(/^(the|an|a) (?=.)/, '').replace(/ /g, '');

/** Letters to add, drop, change or swap to get from one word to the other. */
export function typos(x, y) {
  let old = [], row = [...Array(y.length + 1).keys()];
  for (let i = 1; i <= x.length; i++) {
    const next = [i];
    for (let j = 1; j <= y.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) next[j] = Math.min(next[j], old[j - 2] + 1);
    }
    old = row; row = next;
  }
  return row[y.length];
}
