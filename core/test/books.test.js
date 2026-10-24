// Books of account derived by double entry: they balance after any merge, and give the
// figures a shopkeeper and an accountant expect.
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  Replica, OP, journal, trialBalance, balanceSheet, incomeStatement, accountBook, moneyBalances, profitBetween, validateOperation,
} from '@khatasync/core';
import { actionArb, runHistory, allOps, permute } from './helpers.js';

function shop() {
  let t = 1000;
  const r = new Replica({ deviceId: 'A', now: () => (t += 1000) });
  r.record(OP.MONEY_MOVE, { from: 'owner', to: 'cash', amountPaisa: 500_000, note: 'Opening cash' }); // ৳5,000
  r.record(OP.PRODUCT_CREATE, { productId: 'rice', name: 'Rice 1kg', unit: 'pack', pricePaisa: 9000, openingQty: 10, unitCostPaisa: 7500 });
  return r;
}

describe('journal and books', () => {
  it('a day in the shop: every book agrees and the balance sheet balances', () => {
    const r = shop();
    r.record(OP.STOCK_RECEIPT, { productId: 'rice', qty: 10, costPaisa: 80_000, paidFrom: 'cash' }); // ৳800
    const sale = r.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 4, pricePaisa: 9000, costPaisa: 7750 }] }); // ৳360 cash
    r.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 2, pricePaisa: 9000, costPaisa: 7750 }], payment: 'mobile' }); // ৳180 bKash
    r.record(OP.SALE_REVERSE, { sale: { deviceId: 'A', seq: sale.seq } }); // customer returns the ৳360 sale
    r.record(OP.MONEY_MOVE, { from: 'cash', to: 'petty', amountPaisa: 20_000 });
    r.record(OP.EXPENSE_RECORD, { amountPaisa: 5000, category: 'transport', paidFrom: 'petty' });
    r.record(OP.STOCK_LOSS, { productId: 'rice', qty: 1, reason: 'damaged' });
    r.record(OP.MONEY_MOVE, { from: 'cash', to: 'owner', amountPaisa: 10_000, note: 'Lunch' });

    const tb = trialBalance(r.ledger);
    expect(tb.debit).toBe(tb.credit);

    expect(moneyBalances(r.ledger)).toEqual({
      cash: 500_000 - 80_000 + 36_000 - 36_000 - 20_000 - 10_000, // 3,900 taka
      mobile: 18_000,
      petty: 15_000,
    });

    const is = incomeStatement(r.ledger, 0, Infinity);
    expect(is).toMatchObject({ salesPaisa: 54_000, returnsPaisa: 36_000, netSalesPaisa: 18_000, cogsPaisa: 15_500, grossPaisa: 2_500, lossPaisa: 7_750 });
    expect(is.expenses).toEqual([{ category: 'transport', name: 'Transport', amountPaisa: 5000 }]);
    expect(is.netPaisa).toBe(2_500 - 5_000 - 7_750);
    expect(profitBetween(r.ledger, 0, Infinity).netPaisa).toBe(is.netPaisa);

    const bs = balanceSheet(r.ledger);
    expect(bs.balanced).toBe(true);
    expect(bs.capitalPaisa).toBe(500_000 + 75_000); // cash put in + opening stock
    expect(bs.drawingsPaisa).toBe(10_000);
    expect(bs.profitPaisa).toBe(is.netPaisa);

    const cash = accountBook(r.ledger, 'cash');
    expect(cash.rows.map((x) => x.kind)).toEqual(['money', 'purchase', 'sale', 'return', 'money', 'money']);
    expect(cash.closing).toBe(moneyBalances(r.ledger).cash);
    const petty = accountBook(r.ledger, 'petty');
    expect(petty.rows.map((x) => [x.debit, x.credit])).toEqual([[20_000, 0], [0, 5000]]);
  });

  it('a period starts from the balance carried forward', () => {
    const r = shop();
    const cut = 1_000_000;
    const book = accountBook(r.ledger, 'cash', cut);
    expect(book).toMatchObject({ opening: 500_000, closing: 500_000, rows: [] });
  });

  it('a removed expense and a duplicate order sale are not in the books', () => {
    const r = shop();
    const x = r.record(OP.EXPENSE_RECORD, { amountPaisa: 5000, category: 'rent' });
    r.record(OP.EXPENSE_REVERSE, { expense: { deviceId: 'A', seq: x.seq } });
    r.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 1, pricePaisa: 9000 }], orderId: 'ABCD12' });
    r.receive([{ v: 1, deviceId: '0', seq: 1, type: OP.SALE_RECORD, payload: { lines: [{ productId: 'rice', qty: 1, pricePaisa: 9000, lineTotalPaisa: 9000 }], totalPaisa: 9000, orderId: 'ABCD12' }, clock: { 0: 1 }, deviceTime: 5 }]);
    const kinds = journal(r.ledger).map((e) => e.kind);
    expect(kinds.filter((k) => k === 'sale')).toHaveLength(1);
    expect(kinds).not.toContain('expense');
  });

  it('validates payment methods and money moves', () => {
    const op = (type, payload) => ({ v: 1, deviceId: 'A', seq: 1, type, payload, clock: { A: 1 }, deviceTime: 1 });
    expect(validateOperation(op(OP.MONEY_MOVE, { from: 'cash', to: 'cash', amountPaisa: 100 })).error).toMatch(/to/);
    expect(validateOperation(op(OP.MONEY_MOVE, { from: 'bank', to: 'cash', amountPaisa: 100 })).error).toMatch(/from/);
    expect(validateOperation(op(OP.MONEY_MOVE, { from: 'owner', to: 'cash', amountPaisa: 0 })).error).toMatch(/amount/);
    const sale = { lines: [{ productId: 'p', qty: 1, pricePaisa: 100, lineTotalPaisa: 100 }], totalPaisa: 100 };
    expect(validateOperation(op(OP.SALE_RECORD, { ...sale, payment: 'card' })).error).toMatch(/payment/);
    expect(validateOperation(op(OP.EXPENSE_RECORD, { amountPaisa: 100, category: 'rent', paidFrom: 'bank' })).error).toMatch(/paidFrom/);
  });

  it('in random multi-phone histories the trial balance and balance sheet always balance, on every phone, in any arrival order', () => {
    fc.assert(
      fc.property(fc.array(actionArb, { maxLength: 100 }), fc.array(fc.integer(), { minLength: 1 }), (actions, keys) => {
        const devices = runHistory(actions, 3);
        const ops = allOps(devices);
        const prints = devices.map((d) => {
          d.receive(permute(ops, keys));
          const tb = trialBalance(d.ledger);
          expect(tb.debit).toBe(tb.credit);
          expect(balanceSheet(d.ledger).balanced).toBe(true);
          return JSON.stringify(journal(d.ledger));
        });
        expect(new Set(prints).size).toBe(1);
      }),
      { numRuns: 150 },
    );
  });
});
