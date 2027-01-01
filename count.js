// The row of buttons that picks how many can play in a new room.
export function countPicker(box, store) {
  let n = Number(store.get('seats'));
  if (!(n >= 1 && n <= 8)) n = 3;
  const all = [1, 2, 3, 4, 5, 6, 7, 8].map((v) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = v;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', v === 1 ? '1 player' : v + ' players');
    b.onclick = () => { n = v; store.set('seats', String(v)); draw(); };
    box.append(b);
    return b;
  });
  const draw = () => all.forEach((b, i) => b.setAttribute('aria-checked', String(i + 1 === n)));
  draw();
  return () => n;
}
/** 'Ana', 'Ana and Ben', or '4 players' once names would not fit. */
export const people = (names) => (names.length < 3 ? names.join(' and ') : names.length + ' players');
