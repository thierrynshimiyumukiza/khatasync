// Minimal dependency-free SVG line chart for the evaluation figures.

const COLORS = { crdt: '#1b7f5b', lww: '#c2410c', 'lww-doc': '#7c3aed' };
const LABELS = { crdt: 'KhataSync (CRDT)', lww: 'LWW, sales list', 'lww-doc': 'LWW, sale documents' };

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/**
 * @param {object} o
 * @param {string} o.title
 * @param {string} o.xLabel
 * @param {string} o.yLabel
 * @param {Array<string|number>} o.x category labels
 * @param {Record<string, number[]>} o.series values per mode, same length as x
 * @param {(v:number)=>string} [o.format]
 */
export function lineChart({ title, xLabel, yLabel, x, series, format = (v) => String(v), yMax }) {
  const W = 640, H = 380, L = 70, R = 20, T = 50, B = 70;
  const pw = W - L - R, ph = H - T - B;
  const all = Object.values(series).flat();
  const max = yMax ?? niceMax(Math.max(...all));
  const xs = (i) => L + (x.length === 1 ? pw / 2 : (i * pw) / (x.length - 1));
  const ys = (v) => T + ph - (v / max) * ph;
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="Helvetica, Arial, sans-serif" font-size="12">`);
  out.push(`<rect width="${W}" height="${H}" fill="#ffffff"/>`);
  out.push(`<text x="${W / 2}" y="24" text-anchor="middle" font-size="15" font-weight="bold">${esc(title)}</text>`);
  for (let k = 0; k <= 5; k++) {
    const v = (max * k) / 5;
    const y = ys(v);
    out.push(`<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" stroke="#e5e7eb"/>`);
    out.push(`<text x="${L - 8}" y="${y + 4}" text-anchor="end" fill="#374151">${esc(format(v))}</text>`);
  }
  out.push(`<line x1="${L}" x2="${L}" y1="${T}" y2="${T + ph}" stroke="#6b7280"/>`);
  out.push(`<line x1="${L}" x2="${W - R}" y1="${T + ph}" y2="${T + ph}" stroke="#6b7280"/>`);
  x.forEach((label, i) => out.push(`<text x="${xs(i)}" y="${T + ph + 18}" text-anchor="middle" fill="#374151">${esc(label)}</text>`));
  out.push(`<text x="${L + pw / 2}" y="${H - 28}" text-anchor="middle" fill="#111827">${esc(xLabel)}</text>`);
  out.push(`<text transform="translate(18 ${T + ph / 2}) rotate(-90)" text-anchor="middle" fill="#111827">${esc(yLabel)}</text>`);
  let legendX = L;
  for (const [mode, values] of Object.entries(series)) {
    const color = COLORS[mode] ?? '#2563eb';
    const pts = values.map((v, i) => `${xs(i)},${ys(v)}`).join(' ');
    out.push(`<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2.5"/>`);
    values.forEach((v, i) => out.push(`<circle cx="${xs(i)}" cy="${ys(v)}" r="3.5" fill="${color}"><title>${esc(LABELS[mode] ?? mode)}: ${esc(format(v))}</title></circle>`));
    out.push(`<rect x="${legendX}" y="${H - 14}" width="14" height="4" fill="${color}"/>`);
    out.push(`<text x="${legendX + 20}" y="${H - 9}" fill="#111827">${esc(LABELS[mode] ?? mode)}</text>`);
    legendX += 190;
  }
  out.push('</svg>');
  return out.join('\n');
}
