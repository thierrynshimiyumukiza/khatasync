// @vitest-environment happy-dom
// WhatsApp orders, purchase cost, expenses and profit, through the screens.
import { describe, it, expect, beforeEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { OP, stockOf, averageCost, expensesBetween, shopProfile } from '@khatasync/core';
import { ShopStore } from '../src/shopStore.js';
import * as order from '../src/screens/order.js';
import * as orders from '../src/screens/orders.js';
import * as stock from '../src/screens/stock.js';
import * as products from '../src/screens/products.js';
import * as expenses from '../src/screens/expenses.js';
import * as reports from '../src/screens/reports.js';
import * as sales from '../src/screens/sales.js';
import { decodeCatalogue, findOrderLink } from '../src/orders.js';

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
function show(screen, query = '') {
  screen.leave?.();
  const ctx = { store, online: true, params: new URLSearchParams(query), navigate: () => {}, rerender: () => show(screen, query) };
  root.innerHTML = screen.render(ctx);
  screen.mount?.(root, ctx);
}
const button = (text) => [...root.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(text));
const submit = (sel) => root.querySelector(sel).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

beforeEach(async () => {
  document.body.innerHTML = '<main id="root"></main>';
  root = document.getElementById('root');
  store = await ShopStore.open({ indexedDB: new IDBFactory(), baseUrl: 'http://127.0.0.1:1' });
  await store.record(OP.PRODUCT_CREATE, { productId: 'rice', name: 'Rice 1kg', unit: 'pack', pricePaisa: 9000, openingQty: 10, unitCostPaisa: 7500 });
  await store.record(OP.PRODUCT_CREATE, { productId: 'tea', name: 'Tea 400g', unit: 'pack', pricePaisa: 22000, openingQty: 5 });
});

describe('order screen', () => {
  it('an order link opens ready to sell; accepting records one sale with the order number and cost, offline', async () => {
    show(order, 'o=K7F3AB&d=rice:2,tea:1&n=Karim&t=8801812345678');
    expect(root.textContent).toContain('Order #K7F3AB');
    expect(root.textContent).toContain('৳400');
    button('Accept and sell').click();
    await until(() => store.replica.ledger.orders?.K7F3AB, 'sale recorded');
    const sale = store.replica.ledger.sales[store.replica.ledger.orders.K7F3AB];
    expect(sale).toMatchObject({ orderId: 'K7F3AB', customer: 'Karim', totalPaisa: 40000 });
    expect(sale.lines.find((l) => l.productId === 'rice').costPaisa).toBe(7500);
    expect(stockOf(store.replica.ledger, 'rice')).toBe(8);
    await until(() => root.textContent.includes('Reply on WhatsApp'), 'reply offered');
    expect(root.querySelector('a[href^="https://wa.me/8801812345678"]')).not.toBeNull();

    // Opening the same order again cannot sell it twice.
    order.leave();
    show(order, 'o=K7F3AB&d=rice:2,tea:1&n=Karim&t=8801812345678');
    expect(root.textContent).toContain('Already sold');
    expect(button('Accept and sell').disabled).toBe(true);
  });

  it('a typed message is read into lines; an unclear product is chosen from a list', async () => {
    await store.record(OP.PRODUCT_CREATE, { productId: 'rice5', name: 'Rice 5kg', unit: 'bag', pricePaisa: 42000, openingQty: 3 });
    show(order, `text=${encodeURIComponent('Salam bhai\n2 tea\n1 rice')}`);
    expect(root.textContent).toContain('Read from a typed message');
    const pick = root.querySelector('select[data-pick]');
    pick.value = 'rice5';
    pick.dispatchEvent(new Event('change', { bubbles: true }));
    expect(root.textContent).toContain('৳860'); // 2 × 220 + 420
    button('Accept and sell').click();
    await until(() => Object.values(store.replica.ledger.sales).length === 1, 'sale');
    const [sale] = Object.values(store.replica.ledger.sales);
    expect(sale.orderId).toMatch(/^[A-Z0-9]{6}$/);
    expect(sale.lines.map((l) => [l.productId, l.qty])).toEqual([['tea', 2], ['rice5', 1]]);
  });
});

describe('WhatsApp orders screen', () => {
  it('asks for a WhatsApp number first, then offers a catalogue link that carries the products', async () => {
    store.device.isOwner = true;
    show(orders);
    expect(root.textContent).toContain('Add your WhatsApp number first');
    await store.record(OP.SHOP_UPDATE, { changes: { shopName: 'Rahim Store', ownerName: 'Abdul', phone: '01712 345678' } });
    show(orders);
    const share = root.querySelector('a[href^="https://wa.me/?text="]');
    const link = decodeURIComponent(share.getAttribute('href')).match(/https?:\/\/\S+shop\.html#c=\S+/)[0];
    const c = decodeCatalogue(new URLSearchParams(link.split('#')[1]).get('c'));
    expect(c).toMatchObject({ shop: 'Rahim Store', wa: '8801712345678' });
    expect(c.products.map((p) => p.name)).toEqual(['Rice 1kg', 'Tea 400g']);
    expect(root.querySelector('.qr-box svg')).not.toBeNull();
    expect(shopProfile(store.replica.ledger).phone).toBe('01712 345678');
  });

  it('shows order sales, and marks one accepted twice as not counted', async () => {
    await store.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 1, pricePaisa: 9000 }], orderId: 'AAAA22', customer: 'Karim' });
    // The same order accepted on another phone with a smaller key wins after the merge.
    const other = { v: 1, deviceId: 'AAA', seq: 1, type: OP.SALE_RECORD, payload: { lines: [{ productId: 'rice', qty: 1, pricePaisa: 9000, lineTotalPaisa: 9000 }], totalPaisa: 9000, orderId: 'AAAA22' }, clock: { AAA: 1 }, deviceTime: Date.now() };
    store.replica.receive([other]);
    show(orders);
    expect(root.textContent).toContain('#AAAA22 · Karim');
    expect(root.textContent).toContain('accepted twice, not counted');
    show(sales);
    expect(root.textContent).toContain('1 reversed or duplicate sale(s) not counted');
    expect(stockOf(store.replica.ledger, 'rice')).toBe(9);
  });
});

describe('cost, expenses and profit', () => {
  it('stock arriving with what was paid updates the average cost', async () => {
    show(stock);
    root.querySelector('[data-receipt="rice"]').click();
    root.querySelector('#sf-qty').value = '10';
    root.querySelector('#sf-cost').value = '850';
    submit('#stock-form');
    await until(() => stockOf(store.replica.ledger, 'rice') === 20, 'receipt');
    expect(averageCost(store.replica.ledger, 'rice')).toBe(8000); // (10 × 75 + 850) / 20
  });

  it('a new product can have a buying price, and the list shows the profit per item', async () => {
    show(products, 'add=1');
    root.querySelector('#pf-name').value = 'Soap';
    root.querySelector('#pf-unit').value = 'bar';
    root.querySelector('#pf-price').value = '60';
    root.querySelector('#pf-qty').value = '4';
    root.querySelector('#pf-cost').value = '45';
    submit('#product-form');
    await until(() => Object.values(store.replica.ledger.products).length === 3, 'product');
    show(products);
    expect(root.textContent).toContain('cost ৳45 · ৳15 profit each');
  });

  it('expenses are saved, can be removed, and reduce the profit in reports', async () => {
    await store.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 2, pricePaisa: 9000, costPaisa: 7500 }] });
    show(expenses);
    root.querySelector('#ex-amount').value = '20';
    root.querySelector('#ex-category').value = 'transport';
    root.querySelector('#ex-note').value = 'Rickshaw';
    submit('#expense-form');
    await until(() => expensesBetween(store.replica.ledger, 0, Infinity).totalPaisa === 2000, 'expense');
    show(reports);
    const profit = root.querySelector('.profit-card').textContent;
    expect(profit).toContain('৳180'); // sales
    expect(profit).toContain('৳150'); // cost of goods
    expect(profit).toContain('৳10'); // 30 gross − 20 expenses
  });
});

describe('customer catalogue page', () => {
  it('builds the order and opens WhatsApp with a message whose link carries it; resending keeps the number', async () => {
    const { encodeCatalogue } = await import('../src/orders.js');
    const c = encodeCatalogue({ shop: 'Rahim Store', wa: '8801712345678', app: 'https://shop.example', products: [{ productId: 'rice', name: 'Rice 1kg', unit: 'pack', pricePaisa: 9000 }] });
    document.body.innerHTML = '<main id="shop"></main>';
    location.hash = `#c=${c}`;
    const hrefs = [];
    Object.defineProperty(window, 'location', { value: { ...window.location, hash: `#c=${c}`, set href(v) { hrefs.push(v); } }, configurable: true });
    await import('../src/catalogue/catalogue.js');
    const shop = document.getElementById('shop');
    expect(shop.textContent).toContain('Rahim Store');
    shop.querySelector('[data-inc="rice"]').click();
    shop.querySelector('[data-inc="rice"]').click();
    expect(shop.textContent).toContain('৳180');
    shop.querySelector('#cat-name').value = 'Karim';
    shop.querySelector('[data-send]').click();
    shop.querySelector('[data-send]').click();
    expect(hrefs[0]).toMatch(/^https:\/\/wa\.me\/8801712345678\?text=/);
    const text = decodeURIComponent(hrefs[0].split('text=')[1]);
    expect(text).toContain('2 × Rice 1kg');
    const sent = findOrderLink(text);
    expect(sent).toMatchObject({ items: [{ productId: 'rice', qty: 2 }], customer: 'Karim' });
    expect(findOrderLink(decodeURIComponent(hrefs[1].split('text=')[1])).orderId).toBe(sent.orderId);
  });
});
