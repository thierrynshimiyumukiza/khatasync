// Customer orders (one sale per order), purchase cost, profit and expenses.
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  Replica, OP, stockOf, fingerprint, isCounted, averageCost, profitBetween, expensesBetween, salesBetween, validateOperation,
} from '@khatasync/core';
import { actionArb, runHistory, allOps, permute, fakeNow } from './helpers.js';

const rice = { productId: 'rice', name: 'Rice 1kg', unit: 'pack', pricePaisa: 9000, openingQty: 10 };
const order = { lines: [{ productId: 'rice', qty: 3, pricePaisa: 9000 }], orderId: 'K7F3AB', customer: 'Karim' };

function phones(...ids) {
  const list = ids.map((id) => new Replica({ deviceId: id, now: fakeNow() }));
  const first = list[0].record(OP.PRODUCT_CREATE, rice);
  for (const r of list.slice(1)) r.receive([first]);
  return list;
}

const exchange = (list) => {
  for (const a of list) for (const b of list) if (a !== b) b.receive(a.opsMissingFrom(b.clock));
};

describe('one sale per customer order', () => {
  it('two phones that accept the same order offline end with one counted sale and stock taken once', () => {
    const [a, b] = phones('A', 'B');
    a.record(OP.SALE_RECORD, order);
    b.record(OP.SALE_RECORD, order);
    expect(stockOf(a.ledger, 'rice')).toBe(7); // each phone alone sees one sale
    exchange([a, b]);
    expect(fingerprint(a.ledger)).toBe(fingerprint(b.ledger));
    expect(stockOf(a.ledger, 'rice')).toBe(7);
    const sales = Object.values(a.ledger.sales);
    expect(sales.filter(isCounted)).toHaveLength(1);
    expect(sales.filter((s) => s.duplicate)).toHaveLength(1);
    expect(salesBetween(a.ledger, 0, Infinity)).toMatchObject({ count: 1, totalPaisa: 27000 });
    expect(a.ledger.orders.K7F3AB).toBe('A#2');
  });

  it('three phones, every arrival order: the same winner and stock taken once', () => {
    const [a, b, c] = phones('A', 'B', 'C');
    const ops = [a, b, c].map((r) => r.record(OP.SALE_RECORD, order));
    const base = a.log.get('A#1');
    fc.assert(
      fc.property(fc.array(fc.nat(100), { minLength: 3, maxLength: 3 }), (keys) => {
        const r = new Replica({ deviceId: 'Z' });
        r.receive([base]);
        for (const op of permute(ops, keys)) r.receive([op]);
        expect(stockOf(r.ledger, 'rice')).toBe(7);
        expect(Object.values(r.ledger.sales).filter(isCounted)).toHaveLength(1);
        expect(r.ledger.orders.K7F3AB).toBe('A#2');
      }),
    );
  });

  it('reversing a duplicate does not return its stock a second time; reversing the winner does', () => {
    const [a, b] = phones('A', 'B');
    a.record(OP.SALE_RECORD, order);
    const fromB = b.record(OP.SALE_RECORD, order);
    b.record(OP.SALE_REVERSE, { sale: { deviceId: 'B', seq: fromB.seq } }); // B undoes before it hears of A
    exchange([a, b]);
    expect(stockOf(a.ledger, 'rice')).toBe(7);
    a.record(OP.SALE_REVERSE, { sale: { deviceId: 'A', seq: 2 } });
    exchange([a, b]);
    expect(stockOf(b.ledger, 'rice')).toBe(10);
    expect(fingerprint(a.ledger)).toBe(fingerprint(b.ledger));
  });

  it('in random multi-phone histories, stock always equals stock in − losses − counted sales', () => {
    fc.assert(
      fc.property(fc.array(actionArb, { maxLength: 120 }), (actions) => {
        const devices = runHistory(actions, 3);
        const ops = allOps(devices);
        for (const d of devices) d.receive(ops);
        const ledger = devices[0].ledger;
        for (const productId of Object.keys(ledger.products)) {
          let expected = 0;
          for (const op of ops) {
            const p = op.payload;
            if (op.type === OP.PRODUCT_CREATE && p.productId === productId) expected += p.openingQty;
            if (op.type === OP.STOCK_RECEIPT && p.productId === productId) expected += p.qty;
            if (op.type === OP.STOCK_LOSS && p.productId === productId) expected -= p.qty;
          }
          for (const s of Object.values(ledger.sales)) {
            if (isCounted(s)) for (const l of s.lines) if (l.productId === productId) expected -= l.qty;
          }
          expect(stockOf(ledger, productId)).toBe(expected);
        }
        const perOrder = {};
        for (const s of Object.values(ledger.sales)) if (s.orderId && !s.duplicate) perOrder[s.orderId] = (perOrder[s.orderId] ?? 0) + 1;
        for (const n of Object.values(perOrder)) expect(n).toBe(1);
      }),
      { numRuns: 150 },
    );
  });

  it('validates order numbers and customer names', () => {
    const r = new Replica({ deviceId: 'A' });
    r.record(OP.PRODUCT_CREATE, rice);
    expect(() => r.record(OP.SALE_RECORD, { ...order, orderId: 'k7' })).toThrow(/orderId/);
    expect(() => r.record(OP.SALE_RECORD, { ...order, customer: ' ' })).toThrow(/customer/);
  });
});

describe('cost and profit', () => {
  it('average cost comes from all deliveries with a cost, whatever order they arrive in', () => {
    const [a, b] = phones('A', 'B');
    a.record(OP.STOCK_RECEIPT, { productId: 'rice', qty: 10, costPaisa: 70_000 }); // 70 taka each
    b.record(OP.STOCK_RECEIPT, { productId: 'rice', qty: 30, costPaisa: 240_000 }); // 80 taka each
    b.record(OP.STOCK_RECEIPT, { productId: 'rice', qty: 5 }); // no cost known: ignored for the average
    exchange([a, b]);
    expect(averageCost(a.ledger, 'rice')).toBe(7750); // (700 + 2400) / 40 taka
    expect(averageCost(b.ledger, 'rice')).toBe(7750);
    expect(fingerprint(a.ledger)).toBe(fingerprint(b.ledger));
  });

  it('opening stock may have a unit cost', () => {
    const r = new Replica({ deviceId: 'A' });
    r.record(OP.PRODUCT_CREATE, { ...rice, unitCostPaisa: 7500 });
    expect(averageCost(r.ledger, 'rice')).toBe(7500);
    r.record(OP.PRODUCT_CREATE, { ...rice, productId: 'tea', openingQty: 0, unitCostPaisa: 100 });
    expect(averageCost(r.ledger, 'tea')).toBeNull();
  });

  it('profit = sales − cost of goods sold − expenses; items sold without a cost are reported', () => {
    const r = new Replica({ deviceId: 'A', now: () => 1000 });
    r.record(OP.PRODUCT_CREATE, rice);
    r.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 2, pricePaisa: 9000, costPaisa: 7500 }] });
    r.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 1, pricePaisa: 9000 }] });
    const rent = r.record(OP.EXPENSE_RECORD, { amountPaisa: 5000, category: 'rent', note: 'Shop rent' });
    r.record(OP.EXPENSE_RECORD, { amountPaisa: 2000, category: 'transport' });
    expect(profitBetween(r.ledger, 0, 2000)).toEqual({
      revenuePaisa: 27000, cogsPaisa: 15000, grossPaisa: 12000, expensesPaisa: 7000, netPaisa: 5000, uncostedQty: 1,
    });
    r.record(OP.EXPENSE_REVERSE, { expense: { deviceId: 'A', seq: rent.seq } });
    expect(expensesBetween(r.ledger, 0, 2000)).toMatchObject({ totalPaisa: 2000, byCategory: { transport: 2000 } });
  });

  it('validates costs and expenses', () => {
    const op = (type, payload) => ({ v: 1, deviceId: 'A', seq: 1, type, payload, clock: { A: 1 }, deviceTime: 1 });
    expect(validateOperation(op(OP.STOCK_RECEIPT, { productId: 'p', qty: 1, costPaisa: -1 })).error).toMatch(/costPaisa/);
    expect(validateOperation(op(OP.EXPENSE_RECORD, { amountPaisa: 0, category: 'rent' })).error).toMatch(/amountPaisa/);
    expect(validateOperation(op(OP.EXPENSE_RECORD, { amountPaisa: 100, category: 'party' })).error).toMatch(/category/);
    expect(validateOperation(op(OP.EXPENSE_RECORD, { amountPaisa: 100, category: 'rent', note: '' })).ok).toBe(true);
  });
});
