import { describe, it, expect } from 'vitest';
import { Replica, OP } from '@khatasync/core';
import { dayTotals, percentChange, lastDays, byHour, productRanking, lowStock, recentSales, slowMovers, greeting } from '../src/stats.js';

const NOW = new Date(2026, 9, 17, 18, 0).getTime();
const at = (daysAgo, hour) => new Date(2026, 9, 17 - daysAgo, hour, 0).getTime();

function shop() {
  let t = 0;
  const r = new Replica({ deviceId: 'A', now: () => t });
  const set = (ts) => (t = ts);
  set(at(10, 8));
  r.record(OP.PRODUCT_CREATE, { productId: 'rice', name: 'Rice', unit: 'pack', pricePaisa: 9000, openingQty: 20 });
  r.record(OP.PRODUCT_CREATE, { productId: 'tea', name: 'Tea', unit: 'pack', pricePaisa: 22000, openingQty: 4 });
  r.record(OP.PRODUCT_CREATE, { productId: 'salt', name: 'Salt', unit: 'pack', pricePaisa: 4000, openingQty: 30 });
  const sell = (ts, productId, qty, price) => {
    set(ts);
    return r.record(OP.SALE_RECORD, { lines: [{ productId, qty, pricePaisa: price }] });
  };
  sell(at(1, 10), 'rice', 2, 9000); // yesterday 18,000
  sell(at(0, 9), 'rice', 3, 9000); // today 27,000
  sell(at(0, 15), 'tea', 1, 22000); // today 22,000
  const reversed = sell(at(0, 16), 'rice', 1, 9000);
  set(at(0, 16));
  r.record(OP.SALE_REVERSE, { sale: { deviceId: 'A', seq: reversed.seq } });
  return r.ledger;
}

describe('dashboard figures', () => {
  it('totals today and yesterday, ignoring reversed sales', () => {
    const ledger = shop();
    const today = dayTotals(ledger, NOW, 0);
    expect(today).toMatchObject({ totalPaisa: 49000, count: 2, items: 4 });
    expect(dayTotals(ledger, NOW, -1)).toMatchObject({ totalPaisa: 18000, count: 1 });
    expect(percentChange(18000, 49000)).toBe(172);
    expect(percentChange(0, 49000)).toBeNull();
  });

  it('gives seven days oldest first, ending today', () => {
    const days = lastDays(shop(), 7, NOW);
    expect(days).toHaveLength(7);
    expect(days.at(-1).totalPaisa).toBe(49000);
    expect(days.at(-2).totalPaisa).toBe(18000);
  });

  it('spreads sales over hours and ranks products', () => {
    const ledger = shop();
    const today = dayTotals(ledger, NOW, 0);
    const hours = byHour(ledger, today.from, today.from + 86_400_000);
    expect(hours[9]).toBe(27000);
    expect(hours[15]).toBe(22000);
    expect(hours[16]).toBe(0); // reversed
    expect(productRanking(ledger, today.from, today.from + 86_400_000).map((r) => [r.productId, r.qty])).toEqual([['rice', 3], ['tea', 1]]);
  });

  it('finds low stock, recent sales and slow movers', () => {
    const ledger = shop();
    expect(lowStock(ledger).map((p) => [p.productId, p.qty])).toEqual([['tea', 3]]);
    expect(recentSales(ledger, 2).map((s) => s.totalPaisa)).toEqual([9000, 22000]);
    expect(slowMovers(ledger, 14, NOW).map((p) => p.productId)).toEqual(['salt']);
    expect(greeting(NOW)).toBe('Good evening');
  });
});
