// @vitest-environment happy-dom
// Tests for the design changes: undo, search order, status consistency, warnings, dates, QR join, settings.
import { describe, it, expect, beforeEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { OP, stockOf } from '@khatasync/core';
import { ShopStore } from '../src/shopStore.js';
import * as sell from '../src/screens/sell.js';
import * as home from '../src/screens/home.js';
import * as settings from '../src/screens/settings.js';
import * as setup from '../src/screens/setup.js';
import { taka, unitWord, dayLabel, shiftDay, todayString, connectionState } from '../src/ui.js';
import { joinLink, parseJoinLink, qrSvg } from '../src/qr.js';
import { getPrefs } from '../src/prefs.js';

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
function show(screen, query = '', online = true) {
  screen.leave?.();
  const ctx = { store, online, params: new URLSearchParams(query), navigate: () => {}, rerender: () => show(screen, query, online) };
  root.innerHTML = screen.render(ctx);
  screen.mount?.(root, ctx);
}
const product = (productId, name, pricePaisa = 1000, openingQty = 50) => ({ productId, name, unit: 'pcs', pricePaisa, openingQty });

beforeEach(async () => {
  document.body.innerHTML = '<main id="root"></main>';
  root = document.getElementById('root');
  store = await ShopStore.open({ indexedDB: new IDBFactory(), baseUrl: 'http://127.0.0.1:1' });
});

describe('formatting', () => {
  it('shows whole taka without decimals and "piece" for pcs', () => {
    expect(taka(9000)).toBe('৳90');
    expect(taka(9050)).toBe('৳90.50');
    expect(taka(-1200)).toBe('-৳12');
    expect(unitWord('pcs')).toBe('piece');
    expect(unitWord('pack')).toBe('pack');
  });

  it('labels days as Today, Yesterday, or day-month-year', () => {
    const today = todayString();
    expect(dayLabel(today)).toBe('Today');
    expect(dayLabel(shiftDay(today, -1))).toBe('Yesterday');
    expect(dayLabel('2026-10-10')).toMatch(/10 Oct 2026/);
  });
});

describe('connection state', () => {
  it('status bar and home card use the same state', async () => {
    store.serverReachable = false;
    expect(connectionState(store, true).label).toBe('Server not reachable');
    expect(connectionState(store, false).label).toBe('Offline');
    show(home);
    expect(root.textContent).toContain('Server not reachable');
    expect(root.textContent).not.toMatch(/\bOnline\b/);
  });
});

describe('oversell warnings', () => {
  it('a product no longer sold gets a short note, not the big warning', async () => {
    await store.record(OP.PRODUCT_CREATE, product('rice', 'Rice 20kg', 9000, 1));
    await store.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 4, pricePaisa: 9000 }] });
    await store.record(OP.PRODUCT_DEACTIVATE, { productId: 'rice' });
    show(home);
    expect(root.querySelector('.banner.warn')).toBeNull();
    expect(root.querySelector('.note').textContent).toContain('Rice 20kg (no longer sold)');
  });
});

describe('Record sale: search, order, undo', () => {
  it('puts the most-sold products first and filters by search', async () => {
    for (let i = 0; i < 8; i++) await store.record(OP.PRODUCT_CREATE, product(`p${i}`, `Item ${String.fromCharCode(65 + i)}`));
    await store.record(OP.SALE_RECORD, { lines: [{ productId: 'p7', qty: 1, pricePaisa: 1000 }] });
    await store.record(OP.SALE_RECORD, { lines: [{ productId: 'p7', qty: 1, pricePaisa: 1000 }] });
    await store.record(OP.SALE_RECORD, { lines: [{ productId: 'p3', qty: 1, pricePaisa: 1000 }] });
    show(sell);
    const order = [...root.querySelectorAll('[data-add]')].map((b) => b.dataset.add);
    expect(order.slice(0, 2)).toEqual(['p7', 'p3']);
    const search = root.querySelector('#sell-search');
    search.value = 'item c';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    expect([...root.querySelectorAll('[data-add]')].map((b) => b.dataset.add)).toEqual(['p2']);
    expect(document.activeElement === search || root.contains(search)).toBe(true); // search box kept
  });

  it('Undo in the toast reverses the sale and returns the stock', async () => {
    await store.record(OP.PRODUCT_CREATE, product('p1', 'Tea', 1000, 10));
    show(sell);
    root.querySelector('[data-add="p1"]').click();
    root.querySelector('[data-key="3"]').click();
    [...root.querySelectorAll('button')].find((b) => b.textContent.includes('Confirm sale')).click();
    await until(() => document.querySelector('.toast-action'), 'undo toast');
    expect(stockOf(store.replica.ledger, 'p1')).toBe(7);
    document.querySelector('.toast-action').click();
    await until(() => stockOf(store.replica.ledger, 'p1') === 10, 'stock returned');
    const sale = Object.values(store.replica.ledger.sales)[0];
    expect(sale.reversedBy).not.toBeNull();
  });
});

describe('QR join', () => {
  it('builds a join link that parses back to the shop ID and code', () => {
    const link = joinLink({ shopId: 'ABCdef123', shopCode: '123456' }, 'https://shop.example');
    expect(link).toBe('https://shop.example/app/#/setup?mode=join&shop=ABCdef123&code=123456');
    expect(parseJoinLink(link)).toEqual({ shopId: 'ABCdef123', shopCode: '123456', origin: 'https://shop.example' });
    expect(parseJoinLink('https://example.com')).toBeNull();
    expect(parseJoinLink('not a url')).toBeNull();
    expect(qrSvg(link)).toMatch(/^<svg/);
  });

  it('a scanned link opens setup with the shop already filled in', () => {
    show(setup, 'mode=join&shop=ABCdef123&code=123456');
    expect(root.textContent).toContain('Shop found');
    expect(root.querySelector('#shopId').value).toBe('ABCdef123');
    expect(root.querySelector('#shopCode').value).toBe('123456');
  });
});

describe('Settings', () => {
  it('switches theme and text size and remembers them', () => {
    show(settings);
    root.querySelector('[data-pref="theme"][data-value="dark"]').click();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    root.querySelector('[data-pref="text"][data-value="large"]').click();
    expect(document.documentElement.getAttribute('data-text')).toBe('large');
    expect(getPrefs()).toEqual({ theme: 'dark', text: 'large' });
    root.querySelector('[data-pref="theme"][data-value="auto"]').click();
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });
});
