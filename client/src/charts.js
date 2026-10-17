// Small SVG charts drawn with theme colours (CSS variables), so they work in light and dark mode.
import { esc } from './ui.js';

/** A smooth line for the last few days, with the final point highlighted. */
export function sparkline(values, { width = 120, height = 36, label = '' } = {}) {
  const max = Math.max(...values, 1);
  const step = values.length > 1 ? width / (values.length - 1) : width;
  const pts = values.map((v, i) => [i * step, height - 4 - (v / max) * (height - 8)]);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${width},${height} L0,${height} Z`;
  const [lx, ly] = pts.at(-1);
  return `<svg class="spark" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(label)}">
    <path d="${area}" class="spark-area"/>
    <path d="${line}" class="spark-line"/>
    <circle cx="${lx}" cy="${ly}" r="3.2" class="spark-dot"/>
  </svg>`;
}

/**
 * Vertical bars with labels under them. `items` = [{ label, value, highlight? }].
 * `format` turns a value into the text shown above the tallest and highlighted bars.
 */
export function barChart(items, { height = 150, format = (v) => String(v), label = '' } = {}) {
  const max = Math.max(...items.map((i) => i.value), 1);
  const n = items.length;
  const W = 320;
  const gap = n > 12 ? 2 : 6;
  const bw = (W - gap * (n - 1)) / n;
  const top = 18;
  const ph = height - top - 18;
  const peak = items.reduce((best, it, i) => (it.value > items[best].value ? i : best), 0);
  const bars = items
    .map((it, i) => {
      const h = Math.max(it.value > 0 ? 3 : 1, (it.value / max) * ph);
      const x = i * (bw + gap);
      const y = top + ph - h;
      const showValue = it.value > 0 && (i === peak || it.highlight);
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(4, bw / 3).toFixed(1)}" class="bar${it.highlight ? ' hl' : ''}"><title>${esc(it.label)}: ${esc(format(it.value))}</title></rect>
        ${showValue ? `<text x="${(x + bw / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" class="bar-val">${esc(format(it.value))}</text>` : ''}
        ${it.label !== '' ? `<text x="${(x + bw / 2).toFixed(1)}" y="${height - 4}" class="bar-lab">${esc(it.label)}</text>` : ''}`;
    })
    .join('');
  return `<svg class="bars" viewBox="0 0 ${W} ${height}" role="img" aria-label="${esc(label)}">${bars}</svg>`;
}

/** Horizontal ranked bars: [{ name, value, display }]. */
export function rankBars(rows, { empty = 'Nothing yet.' } = {}) {
  if (!rows.length) return `<div class="empty small">${esc(empty)}</div>`;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return `<ul class="rank">${rows
    .map(
      (r) => `<li>
        <div class="rank-top"><span class="rank-name">${esc(r.name)}</span><span class="rank-val">${esc(r.display)}</span></div>
        <div class="rank-track"><div class="rank-fill" style="width:${Math.max(4, (r.value / max) * 100).toFixed(1)}%"></div></div>
      </li>`,
    )
    .join('')}</ul>`;
}
