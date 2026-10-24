// Figures for the dashboard and reports, computed from the ledger. Pure functions, easy to test.
import { salesBetween, listProducts, isCounted } from '@khatasync/core';

export const LOW_STOCK_AT = 5; // a product with this many or fewer left counts as running low

const DAY = 86_400_000;

function startOfDay(ts) {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function dayStart(now, offset) {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset).getTime();
}

/** Totals for one day (offset 0 = today, -1 = yesterday). */
export function dayTotals(ledger, now = Date.now(), offset = 0) {
  const from = dayStart(now, offset);
  const to = dayStart(now, offset + 1);
  const day = salesBetween(ledger, from, to);
  const items = Object.values(day.qtyByProduct).reduce((a, b) => a + b, 0);
  return { from, totalPaisa: day.totalPaisa, count: day.count, items, qtyByProduct: day.qtyByProduct, sales: day.sales };
}

/** Change in percent from `before` to `now`; null when there is nothing to compare with. */
export function percentChange(before, after) {
  if (!before) return null;
  return Math.round(((after - before) / before) * 100);
}

/** Sales total for each of the last `days` days, oldest first. */
export function lastDays(ledger, days = 7, now = Date.now()) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const t = dayTotals(ledger, now, -i);
    out.push({ from: t.from, totalPaisa: t.totalPaisa, count: t.count });
  }
  return out;
}

/** Sales total per hour of the day (0-23) over the given range. */
export function byHour(ledger, from, to) {
  const hours = Array(24).fill(0);
  for (const s of salesBetween(ledger, from, to).sales) {
    if (!isCounted(s)) continue;
    hours[new Date(s.deviceTime).getHours()] += s.totalPaisa;
  }
  return hours;
}

/** Products ranked by quantity sold in the range: [{ productId, name, qty, totalPaisa }]. */
export function productRanking(ledger, from, to) {
  const names = Object.fromEntries(listProducts(ledger, { includeInactive: true }).map((p) => [p.productId, p.name]));
  const rank = {};
  for (const s of salesBetween(ledger, from, to).sales) {
    if (!isCounted(s)) continue;
    for (const l of s.lines) {
      const r = (rank[l.productId] ??= { productId: l.productId, name: names[l.productId] ?? '?', qty: 0, totalPaisa: 0 });
      r.qty += l.qty;
      r.totalPaisa += l.lineTotalPaisa;
    }
  }
  return Object.values(rank).sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));
}

/** Active products with stock at or below the low-stock level, lowest first. */
export function lowStock(ledger, threshold = LOW_STOCK_AT) {
  return listProducts(ledger)
    .filter((p) => p.qty <= threshold)
    .sort((a, b) => a.qty - b.qty || a.name.localeCompare(b.name));
}

/** The most recent sales across all phones, newest first. */
export function recentSales(ledger, limit = 5) {
  return Object.entries(ledger.sales)
    .map(([key, s]) => ({ key, ...s }))
    .sort((a, b) => b.deviceTime - a.deviceTime || (a.key < b.key ? 1 : -1))
    .slice(0, limit);
}

/** Active products sold within the last `days` days but not at all in the range: slow movers. */
export function slowMovers(ledger, days = 14, now = Date.now()) {
  const sold = new Set(productRanking(ledger, dayStart(now, -(days - 1)), dayStart(now, 1)).map((r) => r.productId));
  return listProducts(ledger).filter((p) => !sold.has(p.productId));
}

export function greeting(now = Date.now()) {
  const h = new Date(now).getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

export { startOfDay, DAY };
