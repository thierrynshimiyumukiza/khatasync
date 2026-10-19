// @vitest-environment happy-dom
// Tests for the redesigned screens: dashboard, sell sheet, reports charts, tour.
import { describe, it, expect, beforeEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { OP, stockOf } from '@khatasync/core';
import { ShopStore } from '../src/shopStore.js';
import * as home from '../src/screens/home.js';
import * as sell from '../src/screens/sell.js';
import * as reports from '../src/screens/reports.js';
import * as tour from '../src/screens/tour.js';
import * as stockScreen from '../src/screens/stock.js';
import * as salesScreen from '../src/screens/sales.js';
import * as profile from '../src/screens/profile.js';
import * as setup from '../src/screens/setup.js';
import { storePhoto } from '../src/photos.js';
import { shopProfile } from '@khatasync/core';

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
let navigatedTo = null;
function show(screen, query = '') {
  screen.leave?.();
  const ctx = { store, online: true, params: new URLSearchParams(query), navigate: (h) => (navigatedTo = h), rerender: () => show(screen, query) };
  root.innerHTML = screen.render(ctx);
  screen.mount?.(root, ctx);
}

beforeEach(async () => {
  document.body.innerHTML = '<main id="root"></main>';
  root = document.getElementById('root');
  navigatedTo = null;
  store = await ShopStore.open({ indexedDB: new IDBFactory(), baseUrl: 'http://127.0.0.1:1' });
});

const rice = { productId: 'rice', name: 'Rice 1kg', unit: 'pack', pricePaisa: 9000, openingQty: 12 };
const tea = { productId: 'tea', name: 'Tea 400g', unit: 'pack', pricePaisa: 22000, openingQty: 3 };

describe('Home dashboard', () => {
  it('guides a new shop to add its first product', () => {
    show(home);
    expect(root.textContent).toContain('Add your first product');
  });

  it("shows today's total, tiles, low stock, recent sales and top products", async () => {
    await store.record(OP.PRODUCT_CREATE, rice);
    await store.record(OP.PRODUCT_CREATE, tea);
    await store.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 2, pricePaisa: 9000 }] });
    await store.record(OP.SALE_RECORD, { lines: [{ productId: 'tea', qty: 1, pricePaisa: 22000 }] });
    show(home);
    expect(root.querySelector('.hero-value').textContent).toBe('৳400');
    expect([...root.querySelectorAll('.tile-value')].map((t) => t.textContent)).toEqual(['2', '3', '1']);
    expect(root.textContent).toContain('Running low');
    expect(root.textContent).toContain('Tea 400g: 2 left');
    expect(root.querySelectorAll('.dash-side .list li')).toHaveLength(2);
    expect(root.querySelector('.rank').textContent).toContain('Rice 1kg');
    expect(root.querySelector('.spark')).not.toBeNull();
  });
});

describe('Sell sheet', () => {
  it('one tap on a product and one on Confirm records a sale', async () => {
    await store.record(OP.PRODUCT_CREATE, rice);
    show(sell);
    root.querySelector('[data-add="rice"]').click();
    expect(root.querySelector('.sheet-sum b').textContent).toBe('৳90');
    root.querySelector('.sheet-confirm').click();
    await until(() => Object.keys(store.replica.ledger.sales).length === 1, 'sale');
    expect(stockOf(store.replica.ledger, 'rice')).toBe(11);
  });

  it('plus, minus and quick chips change the quantity; minus to zero removes the line', async () => {
    await store.record(OP.PRODUCT_CREATE, rice);
    show(sell);
    root.querySelector('[data-add="rice"]').click();
    root.querySelector('[data-sheet]').click();
    expect(root.querySelector('.sheet').classList.contains('open')).toBe(true);
    root.querySelector('[data-inc="0"]').click();
    root.querySelector('[data-inc="0"]').click();
    expect(root.querySelector('.step-qty').textContent).toBe('3');
    root.querySelector('[data-chip="10"]').click();
    expect(root.querySelector('.step-qty').textContent).toBe('10');
    expect(root.querySelector('.sheet-sum b').textContent).toBe('৳900');
    root.querySelector('[data-chip="1"]').click();
    root.querySelector('[data-dec="0"]').click();
    expect(root.querySelector('.cart-line')).toBeNull();
    expect(root.querySelector('.pb-count')).toBeNull();
  });
});

describe('Reports charts', () => {
  it('draws the 7-day chart, busy hours and best sellers', async () => {
    await store.record(OP.PRODUCT_CREATE, rice);
    await store.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 2, pricePaisa: 9000 }] });
    show(reports);
    expect(root.querySelectorAll('.bars')).toHaveLength(2);
    expect(root.querySelectorAll('.bars')[0].querySelectorAll('rect')).toHaveLength(7);
    expect(root.textContent).toContain('Best sellers');
    expect(root.querySelector('.rank').textContent).toContain('2 sold');
  });
});

describe('First-run tour', () => {
  it('shows three cards and Skip goes to setup', () => {
    show(tour);
    expect(root.querySelectorAll('.tour-card')).toHaveLength(3);
    root.querySelector('[data-done]').click();
    expect(navigatedTo).toBe('#/setup');
    expect(tour.tourDone()).toBe(true);
  });
});

describe('Product photo pickers', () => {
  it('offers the camera and the gallery; the gallery picker must not force the camera', async () => {
    const products = await import('../src/screens/products.js');
    show(products, 'add=1');
    const camera = root.querySelector('#pf-photo-camera');
    const gallery = root.querySelector('#pf-photo-gallery');
    expect(camera.getAttribute('capture')).toBe('environment');
    expect(gallery.hasAttribute('capture')).toBe(false);
    expect(gallery.getAttribute('accept')).toBe('image/*');
  });
});

describe('Photos on every screen', () => {
  it('a product photo shows on home, stock, sales and sell, not just on products', async () => {
    const photo = await storePhoto(store, 'data:image/jpeg;base64,/9j/4AAQ');
    await store.record(OP.PRODUCT_CREATE, { ...rice, photo });
    await store.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 1, pricePaisa: 9000 }] });
    for (const screen of [home, stockScreen, salesScreen, sell]) {
      show(screen);
      expect(root.querySelector('img.badge.photo')?.getAttribute('src'), screen === home ? 'home' : 'screen').toBe('data:image/jpeg;base64,/9j/4AAQ');
    }
  });
});

describe('Shop profile', () => {
  it('the owner saves the shop and owner details; home greets the owner and shows the shop name', async () => {
    store.device.isOwner = true;
    show(home);
    expect(root.textContent).toContain('Add your shop details');
    show(profile);
    root.querySelector('#sp-shop').value = 'Rahim Store';
    root.querySelector('#sp-owner-name').value = 'Abdul Rahim';
    root.querySelector('#sp-phone').value = '01712 345678';
    root.querySelector('#profile-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await until(() => shopProfile(store.replica.ledger).shopName === 'Rahim Store', 'profile saved');
    expect(shopProfile(store.replica.ledger)).toEqual({ shopName: 'Rahim Store', ownerName: 'Abdul Rahim', phone: '01712 345678' });
    show(home);
    expect(root.querySelector('.shop-head h1').textContent).toBe('Rahim Store');
    expect(root.querySelector('.eyebrow').textContent).toMatch(/, Abdul$/);
    expect(root.textContent).not.toContain('Add your shop details');
  });

  it('staff phones see the profile but cannot change it', async () => {
    await store.record(OP.SHOP_UPDATE, { changes: { shopName: 'Rahim Store', ownerName: 'Abdul Rahim' } });
    store.device.isOwner = false;
    show(profile);
    expect(root.querySelector('#profile-form')).toBeNull();
    expect(root.textContent).toContain('Rahim Store');
    expect(root.textContent).toContain('Only the owner');
  });

  it('a bad phone number is refused instead of saved', async () => {
    store.device.isOwner = true;
    show(profile);
    root.querySelector('#sp-shop').value = 'Rahim Store';
    root.querySelector('#sp-owner-name').value = 'Abdul';
    root.querySelector('#sp-phone').value = 'call me';
    root.querySelector('#profile-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await until(() => !root.querySelector('#sp-error').hidden, 'error');
    expect(shopProfile(store.replica.ledger)).toEqual({});
  });

  it('creating a shop asks for the shop name and the owner name and records them', async () => {
    store.createShop = async (label) => Object.assign(store.device, { label, shopId: 'shop1', shopCode: '123456', isOwner: true });
    show(setup);
    root.querySelector('#shopName').value = 'Rahim Store';
    root.querySelector('#ownerName').value = 'Abdul Rahim';
    root.querySelector('#label').value = 'Owner phone';
    root.querySelector('#setup-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await until(() => shopProfile(store.replica.ledger).shopName, 'shop recorded');
    expect(shopProfile(store.replica.ledger)).toEqual({ shopName: 'Rahim Store', ownerName: 'Abdul Rahim' });
  });
});
