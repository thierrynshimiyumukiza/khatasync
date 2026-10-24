// @vitest-environment happy-dom
// Money, payment method and the books, through the screens; and the one-time rebuild for older saved data.
import { describe, it, expect, beforeEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { OP, moneyBalances, trialBalance, fingerprint } from '@khatasync/core';
import { ShopStore } from '../src/shopStore.js';
import { openDb, transact } from '../src/idb.js';
import * as money from '../src/screens/money.js';
import * as books from '../src/screens/books.js';
import * as sell from '../src/screens/sell.js';
import * as home from '../src/screens/home.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(check, what) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await tick(10);
  }
  throw new Error(`timed out: ${what}`);
}

let store;
let root;
let idb;
let navigated = null;
function show(screen, query = '') {
  screen.leave?.();
  const ctx = { store, online: true, params: new URLSearchParams(query), navigate: (h) => (navigated = h), rerender: () => show(screen, query) };
  root.innerHTML = screen.render(ctx);
  screen.mount?.(root, ctx);
}
const submit = (sel) => root.querySelector(sel).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

beforeEach(async () => {
  document.body.innerHTML = '<main id="root"></main>';
  root = document.getElementById('root');
  idb = new IDBFactory();
  store = await ShopStore.open({ indexedDB: idb, baseUrl: 'http://127.0.0.1:1' });
  await store.record(OP.PRODUCT_CREATE, { productId: 'rice', name: 'Rice 1kg', unit: 'pack', pricePaisa: 9000, openingQty: 10, unitCostPaisa: 7500 });
});

describe('money screen', () => {
  it('records the opening cash and money moved; Home shows the cash in the drawer', async () => {
    show(money);
    expect(root.textContent).toContain('Start here');
    expect(root.querySelector('#mv-note').value).toBe('Opening cash');
    root.querySelector('#mv-amount').value = '5000';
    submit('#money-form');
    await until(() => moneyBalances(store.replica.ledger).cash === 500_000, 'opening cash');
    root.querySelector('#mv-kind').value = 'cash>petty';
    root.querySelector('#mv-amount').value = '300';
    submit('#money-form');
    await until(() => moneyBalances(store.replica.ledger).petty === 30_000, 'petty top-up');
    expect(moneyBalances(store.replica.ledger).cash).toBe(470_000);
    show(home);
    expect(root.textContent).toContain('Cash in drawer');
    expect(root.textContent).toContain('৳4,700');
  });
});

describe('payment method', () => {
  it('a sale paid by bKash goes to bKash / Nagad, not the cash drawer', async () => {
    show(sell);
    root.querySelector('[data-add="rice"]').click();
    root.querySelector('[data-pay="mobile"]').click();
    expect(root.querySelector('.sheet-sum').textContent).toContain('bKash/Nagad');
    root.querySelector('.sheet-confirm').click();
    await until(() => Object.keys(store.replica.ledger.sales).length === 1, 'sale');
    expect(Object.values(store.replica.ledger.sales)[0].payment).toBe('mobile');
    expect(moneyBalances(store.replica.ledger)).toMatchObject({ cash: 0, mobile: 9000 });
  });
});

describe('books screen', () => {
  beforeEach(async () => {
    await store.record(OP.MONEY_MOVE, { from: 'owner', to: 'cash', amountPaisa: 100_000 });
    await store.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 2, pricePaisa: 9000, costPaisa: 7500 }] });
    await store.record(OP.EXPENSE_RECORD, { amountPaisa: 1000, category: 'transport' });
  });

  it('shows profit & loss, a balanced balance sheet and trial balance, and the cash book', () => {
    show(books, 'view=income&period=all');
    expect(root.textContent).toContain('Net sales');
    expect(root.querySelector('table.books tr.total').textContent).toContain('৳20'); // 180 − 150 − 10
    show(books, 'view=balance&period=all');
    expect(root.textContent).toContain('the books balance');
    show(books, 'view=trial&period=all');
    expect(root.textContent).toContain('Debits equal credits');
    const tb = trialBalance(store.replica.ledger);
    expect(tb.debit).toBe(tb.credit);
    show(books, 'view=cash&period=all');
    const rows = [...root.querySelectorAll('table.books tbody tr')].map((r) => r.textContent);
    expect(rows.at(-1)).toContain('৳1,170'); // 1,000 + 180 − 10
  });

  it('the journal can be narrowed to the sales journal; tabs and period change the view', () => {
    show(books, 'view=journal&period=all&journal=sale');
    expect(root.textContent).toContain('Sale: 2 × Rice 1kg');
    expect(root.textContent).not.toContain('Transport');
    root.querySelector('[data-view="ledger"]').click();
    expect(navigated).toBe('#/books?view=ledger&period=all&journal=sale');
    const select = root.querySelector('#bk-period');
    select.value = 'today';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(navigated).toContain('period=today');
  });
});

describe('older saved data', () => {
  it('is rebuilt once from the whole log so the books cover everything recorded before the update', async () => {
    await store.record(OP.STOCK_LOSS, { productId: 'rice', qty: 1, reason: 'damaged' });
    // Pretend an older version saved the derived state: no loss records and an old format.
    const db = await openDb(idb);
    await transact(db, ['meta'], 'readwrite', (tx) => {
      tx.objectStore('meta').put({ id: 'derived', clock: { ...store.replica.clock } });
      tx.objectStore('meta').delete('set:losses');
      tx.objectStore('meta').delete('set:purchases');
    });
    const reopened = await ShopStore.open({ indexedDB: idb, baseUrl: 'http://127.0.0.1:1' });
    expect(Object.keys(reopened.replica.ledger.losses)).toHaveLength(1);
    expect(Object.keys(reopened.replica.ledger.purchases)).toHaveLength(1);
    expect(fingerprint(reopened.replica.ledger)).toBe(fingerprint(store.replica.ledger));
    expect(reopened.rebuiltOnLoad).toBeUndefined(); // an upgrade is not reported as an interrupted save
  });
});
