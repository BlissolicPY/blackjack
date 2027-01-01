// Casino chips drawn as SVG. Change the look here and it changes everywhere.
// body: clay colour, edge: blocks on the rim, inlay: centre disc, text: value, rim: outline that reads on black.
export const CHIP_COLORS = {
  50:   { body: '#ee7a17', edge: '#ffffff', inlay: '#fbf8f1', text: '#17171a', rim: '#ffa95c' },
  100:  { body: '#222227', edge: '#f1f1f3', inlay: '#fbf8f1', text: '#17171a', rim: '#9a9aa3' },
  500:  { body: '#7a34cc', edge: '#ffffff', inlay: '#fbf8f1', text: '#17171a', rim: '#ac74ef' },
  1000: { body: '#f0b91f', edge: '#29231a', inlay: '#fbf8f1', text: '#17171a', rim: '#ffdc72' },
  5000: { body: '#a01631', edge: '#f5dcae', inlay: '#fbf8f1', text: '#17171a', rim: '#d9506a' },
  0:    { body: '#5d5d66', edge: '#86868f', inlay: '#d6d6da', text: '#17171a', rim: '#92929b' },   // odd change under $50
};
const VALUES = Object.keys(CHIP_COLORS).map(Number).filter(Boolean).sort((a, b) => b - a);
const EDGES = 8, R = 42.5, CIRC = 2 * Math.PI * R, BLOCK = CIRC / EDGES * 0.42;

function face(value) {
  const c = CHIP_COLORS[value] || CHIP_COLORS[0];
  const label = value ? String(value) : '';
  const size = label.length > 3 ? 19 : label.length > 2 ? 23 : 27;
  return `<circle cx="50" cy="50" r="49" fill="${c.body}"/>`
    + `<circle cx="50" cy="50" r="${R}" fill="none" stroke="${c.edge}" stroke-width="13" stroke-dasharray="${BLOCK.toFixed(3)} ${(CIRC / EDGES - BLOCK).toFixed(3)}" stroke-dashoffset="${(BLOCK / 2).toFixed(3)}"/>`
    + `<circle cx="50" cy="50" r="48.4" fill="none" stroke="${c.rim}" stroke-width="1.2"/>`
    + `<circle cx="50" cy="50" r="35.6" fill="none" stroke="#000" stroke-opacity=".22" stroke-width="1.4"/>`
    + `<circle cx="50" cy="50" r="31.5" fill="none" stroke="${c.edge}" stroke-opacity=".75" stroke-width="1.3"/>`
    + `<circle cx="50" cy="50" r="28" fill="${c.inlay}"/>`
    + `<circle cx="50" cy="50" r="28" fill="none" stroke="#000" stroke-opacity=".28" stroke-width="1"/>`
    + (label ? `<text x="50" y="50" dy=".355em" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif" font-weight="800" font-size="${size}" letter-spacing="-.6" fill="${c.text}">${label}</text>` : '');
}

export function chipSVG(value) {
  return `<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">${face(value)}</svg>`;
}

/** Chip values for an amount, largest first. A remainder under 50 is one odd chip (value 0). */
export function breakdown(amount) {
  let left = Math.max(0, Math.floor(Number(amount) || 0));
  const out = [];
  for (const v of VALUES) {
    const n = Math.floor(left / v);
    left -= n * v;
    for (let i = 0; i < n && out.length < 400; i++) out.push(v);
  }
  if (left > 0) out.push(0);
  return out;
}

const RX = 49, RY = 29, T = 12;          // ellipse radii and chip thickness, in chip units of 100
const px = (a) => (50 + RX * Math.cos(a)).toFixed(1);
const py = (a, y) => (y + RY * Math.sin(a)).toFixed(1);

function side(value, y, turn) {
  const c = CHIP_COLORS[value] || CHIP_COLORS[0];
  let s = `<path d="M1 ${y}A${RX} ${RY} 0 0 0 99 ${y}V${y + T}A${RX} ${RY} 0 0 1 1 ${y + T}Z" fill="${c.body}" stroke="#000" stroke-opacity=".6" stroke-width="1.2"/>`;
  const step = Math.PI / 4, w = 0.17;
  for (let k = 0; k < 5; k++) {
    const m = k * step + turn, a = Math.max(0, m - w), b = Math.min(Math.PI, m + w);
    if (b - a < 0.05) continue;
    s += `<path d="M${px(a)} ${py(a, y)}A${RX} ${RY} 0 0 1 ${px(b)} ${py(b, y)}V${py(b, y + T)}A${RX} ${RY} 0 0 0 ${px(a)} ${py(a, y + T)}Z" fill="${c.edge}"/>`;
  }
  return s + `<path d="M1 ${y + T}A${RX} ${RY} 0 0 0 99 ${y + T}" fill="none" stroke="#000" stroke-opacity=".45" stroke-width="1.6"/>`;
}

function column(values) {                // values bottom to top
  const n = values.length, top = RY + 1, h = 2 * RY + 2 + n * T;
  let s = '';
  values.forEach((v, i) => { s += side(v, top + (n - 1 - i) * T, ((i * 7) % 5) * 0.13 - 0.2); });
  s += `<g transform="translate(0 ${top - 50 * RY / 49}) scale(1 ${(RY / 49).toFixed(4)})">${face(values[n - 1])}</g>`;
  return `<svg viewBox="0 0 100 ${h}" aria-hidden="true" focusable="false">${s}</svg>`;
}

const COL = 8, MAX = 16;
/** A physical-looking stack, biggest chips at the bottom, never more than two columns of 8. */
export function stackEl(amount) {
  const el = document.createElement('div');
  el.className = 'stack';
  el.dataset.amount = String(amount);
  let chips = breakdown(amount);
  if (chips.length > MAX) chips = chips.slice(chips.length - MAX);
  if (chips.length) {
    el.innerHTML = chips.length > COL
      ? column(chips.slice(0, Math.ceil(chips.length / 2))) + column(chips.slice(Math.ceil(chips.length / 2)))
      : column(chips);
  }
  return el;
}
