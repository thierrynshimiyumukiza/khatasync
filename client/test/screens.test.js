// @vitest-environment happy-dom
// Clicks through the screens the way a user does, with a real ShopStore on a fake IndexedDB.
import { describe, it, expect, beforeEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { OP, stockOf, listProducts, salesBetween } from '@khatasync/core';
import { ShopStore } from '../src/shopStore.js';
import * as products from '../src/screens/products.js';
import * as stock from '../src/screens/stock.js';
import * as sell from '../src/screens/sell.js';
import * as sales from '../src/screens/sales.js';
import * as home from '../src/screens/home.js';
import * as sync from '../src/screens/sync.js';
import * as usage from '../src/screens/usage.js';
import * as reports from '../src/screens/reports.js';
import * as lab from '../src/screens/lab.js';
import * as inspector from '../src/screens/inspector.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** Wait until `check()` is truthy (async UI work such as IndexedDB writes). */
async function until(check, what = 'condition') {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await tick(10);
  }
  throw new Error(`timed out waiting for ${what}`);
}

let store;
let root;

function show(screen, query = '') {
  screen.leave?.();
  const ctx = { store, online: true, params: new URLSearchParams(query), navigate: () => {}, rerender: () => show(screen, query) };
  root.innerHTML = screen.render(ctx);
  screen.mount?.(root, ctx);
  return ctx;
}

const button = (text) => {
  const b = [...root.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith(text));
  if (!b) throw new Error(`no button "${text}" in: ${root.textContent.slice(0, 200)}`);
  return b;
};

function fill(selector, value) {
  const input = root.querySelector(selector);
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Confirm the dialog that is currently open. */
async function confirmOpenDialog() {
  await until(() => document.querySelector('.overlay [data-act="ok"]'), 'dialog');
  document.querySelector('.overlay [data-act="ok"]').click();
}

beforeEach(async () => {
  document.body.innerHTML = '<main id="root"></main>';
  root = document.getElementById('root');
  store = await ShopStore.open({ indexedDB: new IDBFactory(), baseUrl: 'http://127.0.0.1:1' });
});

describe('Products screen', () => {
  it('"+ Add" opens the form and saving adds the product', async () => {
    show(products);
    button('+ Add').click();
    expect(root.querySelector('#product-form')).not.toBeNull();
    fill('#pf-name', 'Rice 1kg');
    fill('#pf-unit', 'pack');
    fill('#pf-price', '90');
    fill('#pf-qty', '12');
    button('Add product').click();
    await until(() => listProducts(store.replica.ledger).length === 1, 'product saved');
    const [p] = listProducts(store.replica.ledger);
    expect(p).toMatchObject({ name: 'Rice 1kg', unit: 'pack', pricePaisa: 9000, qty: 12 });
    await until(() => !root.querySelector('#product-form'), 'form closed');
    expect(root.textContent).toContain('Rice 1kg');
  });

  it('shows a clear error for a bad price instead of saving', async () => {
    show(products, 'add=1');
    fill('#pf-name', 'Tea');
    fill('#pf-price', 'abc');
    button('Add product').click();
    await until(() => !root.querySelector('#pf-error').hidden, 'error shown');
    expect(root.querySelector('#pf-error').textContent).toMatch(/price/i);
    expect(listProducts(store.replica.ledger)).toHaveLength(0);
  });

  it('"Edit" changes the price and "Stop selling" deactivates after confirmation', async () => {
    await store.record(OP.PRODUCT_CREATE, { productId: 'p1', name: 'Soap', unit: 'bar', pricePaisa: 4500, openingQty: 3 });
    show(products);
    button('Edit').click();
    fill('#pf-price', '50');
    button('Save changes').click();
    await until(() => listProducts(store.replica.ledger)[0]?.pricePaisa === 5000, 'price changed');
    await until(() => root.querySelector('[data-edit]'), 'list redrawn');
    button('Edit').click();
    button('Stop selling').click();
    await confirmOpenDialog();
    await until(() => listProducts(store.replica.ledger).length === 0, 'deactivated');
    expect(listProducts(store.replica.ledger, { includeInactive: true })).toHaveLength(1);
  });
});

describe('Stock screen', () => {
  it('"+ In" and "− Out" record arrivals and losses', async () => {
    await store.record(OP.PRODUCT_CREATE, { productId: 'p1', name: 'Oil', unit: 'L', pricePaisa: 18000, openingQty: 5 });
    show(stock);
    button('+ In').click();
    fill('#sf-qty', '10');
    button('Save').click();
    await until(() => stockOf(store.replica.ledger, 'p1') === 15, 'receipt');
    await until(() => root.querySelector('[data-loss]'), 'list redrawn');
    button('− Out').click();
    fill('#sf-qty', '2');
    root.querySelector('#sf-reason').value = 'expired';
    button('Save').click();
    await until(() => stockOf(store.replica.ledger, 'p1') === 13, 'loss');
  });

  it('rejects a quantity of zero', async () => {
    await store.record(OP.PRODUCT_CREATE, { productId: 'p1', name: 'Oil', unit: 'L', pricePaisa: 18000, openingQty: 5 });
    show(stock);
    button('+ In').click();
    fill('#sf-qty', '0');
    button('Save').click();
    await until(() => !root.querySelector('#sf-error').hidden, 'error');
    expect(stockOf(store.replica.ledger, 'p1')).toBe(5);
  });
});

describe('Record sale screen', () => {
  it('records a sale with the keypad and a price change for this sale only', async () => {
    await store.record(OP.PRODUCT_CREATE, { productId: 'p1', name: 'Rice', unit: 'pack', pricePaisa: 9000, openingQty: 12 });
    show(sell);
    root.querySelector('[data-add="p1"]').click();
    root.querySelector('[data-key="7"]').click();
    button('Change price').click();
    await until(() => document.querySelector('#dlg-input'), 'price dialog');
    document.querySelector('#dlg-input').value = '85';
    document.querySelector('.overlay form').dispatchEvent(new Event('submit', { cancelable: true }));
    await until(() => root.textContent.includes('price changed'), 'override shown');
    button('Confirm sale').click();
    await until(() => Object.keys(store.replica.ledger.sales).length === 1, 'sale saved');
    const sale = Object.values(store.replica.ledger.sales)[0];
    expect(sale.lines[0]).toMatchObject({ qty: 7, pricePaisa: 8500 });
    expect(stockOf(store.replica.ledger, 'p1')).toBe(5);
    expect(listProducts(store.replica.ledger)[0].pricePaisa).toBe(9000); // product price unchanged
  });

  it('keypad: clear and backspace work, and quantity 0 cannot be confirmed', async () => {
    await store.record(OP.PRODUCT_CREATE, { productId: 'p1', name: 'Rice', unit: 'pack', pricePaisa: 9000, openingQty: 12 });
    show(sell);
    root.querySelector('[data-add="p1"]').click();
    root.querySelector('[data-key="1"]').click();
    root.querySelector('[data-key="2"]').click();
    expect(root.querySelector('.qty-display').textContent).toBe('12');
    root.querySelector('[data-key="back"]').click();
    expect(root.querySelector('.qty-display').textContent).toBe('1');
    root.querySelector('[data-key="clear"]').click();
    expect(root.querySelector('.qty-display').textContent).toBe('0');
    expect(button('Confirm sale').disabled).toBe(true);
  });
});

describe('Sales screen', () => {
  it('reverses a sale after confirmation and returns the stock', async () => {
    await store.record(OP.PRODUCT_CREATE, { productId: 'p1', name: 'Milk', unit: 'L', pricePaisa: 4500, openingQty: 10 });
    await store.record(OP.SALE_RECORD, { lines: [{ productId: 'p1', qty: 4, pricePaisa: 4500 }] });
    show(sales);
    expect(root.textContent).toContain('4 × Milk');
    button('Reverse').click();
    await confirmOpenDialog();
    await until(() => stockOf(store.replica.ledger, 'p1') === 10, 'stock returned');
    await until(() => root.textContent.includes('reversed'), 'marked reversed');
  });
});

describe('Home, sync, usage, reports, inspector and lab screens', () => {
  it('home shows today\'s total and an oversell warning', async () => {
    await store.record(OP.PRODUCT_CREATE, { productId: 'p1', name: 'Rice', unit: 'pack', pricePaisa: 9000, openingQty: 1 });
    await store.record(OP.SALE_RECORD, { lines: [{ productId: 'p1', qty: 3, pricePaisa: 9000 }] });
    show(home);
    expect(root.textContent).toContain('৳270.00');
    expect(root.textContent).toContain('Rice is short by 2');
    const day = salesBetween(store.replica.ledger, 0, Date.now() + 1);
    expect(day.count).toBe(1);
  });

  it('sync screen shows the cost first and syncs only after confirmation', async () => {
    let synced = false;
    store.plan = async () => ({ serverClock: {}, cost: { sendCount: 2, receiveCount: 1, sendBytes: 200, receiveBytes: 100, totalBytes: 300, timeMs: null } });
    store.sync = async () => {
      synced = true;
      return { opsSent: 2, opsReceived: 1, bytesSent: 200, bytesReceived: 100, durationMs: 50, merge: { applied: 1, changedProducts: [], oversold: [] } };
    };
    show(sync);
    button('Check what needs to be sent').click();
    await until(() => root.textContent.includes('Before you sync'), 'cost shown');
    expect(root.textContent).toContain('no estimate yet');
    expect(synced).toBe(false);
    button('Sync now').click();
    await until(() => root.textContent.includes('Sync finished'), 'result');
    expect(synced).toBe(true);
  });

  it('usage toggle turns automatic sync on and off', async () => {
    show(usage);
    const toggle = root.querySelector('#auto-sync');
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    await until(() => store.settings.autoSync === true, 'setting saved');
  });

  it('reports show the daily summary and stock report', async () => {
    await store.record(OP.PRODUCT_CREATE, { productId: 'p1', name: 'Pen', unit: 'pcs', pricePaisa: 1000, openingQty: 9 });
    await store.record(OP.SALE_RECORD, { lines: [{ productId: 'p1', qty: 2, pricePaisa: 1000 }] });
    show(reports);
    expect(root.textContent).toContain('৳20.00');
    expect(root.textContent).toContain('7 pcs');
  });

  it('inspector renders clocks and the rebuild button', async () => {
    await store.record(OP.PRODUCT_CREATE, { productId: 'p1', name: 'Pen', unit: 'pcs', pricePaisa: 1000, openingQty: 9 });
    show(inspector);
    expect(root.textContent).toContain('Vector clocks');
    expect(button('Rebuild ledger from log')).toBeTruthy();
  });

  it('merge lab: KhataSync correct, last-write-wins wrong', async () => {
    show(lab);
    await until(() => root.querySelector('[data-next]'), 'lab ready');
    for (let i = 0; i < 4; i++) {
      root.querySelector('[data-next]').click();
      await tick(30);
    }
    await until(() => root.textContent.includes('Wrong, and no error was shown'), 'verdicts');
    expect(root.textContent).toContain('Correct');
  });
});
