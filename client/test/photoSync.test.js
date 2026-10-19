// Photos and the shop profile reaching other phones through the real HTTP server.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { MemoryRelay, OP, shopProfile } from '@khatasync/core';
import { createApp } from '../../server/src/app.js';
import { ShopStore } from '../src/shopStore.js';
import { openDb, transact } from '../src/idb.js';
import { storePhoto, photoPlan } from '../src/photos.js';

let server;
let baseUrl;
beforeAll(async () => {
  await new Promise((resolve) => {
    server = createApp(new MemoryRelay()).listen(0, resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => server?.close());

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
const LOGO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAg==';

async function twoPhones() {
  const owner = await ShopStore.open({ indexedDB: new IDBFactory(), baseUrl });
  await owner.createShop('Owner phone');
  const staffIdb = new IDBFactory();
  const staff = await ShopStore.open({ indexedDB: staffIdb, baseUrl });
  await staff.joinShop(owner.device.shopId, owner.device.shopCode, 'Staff phone');
  return { owner, staff, staffIdb };
}

describe('photo and shop profile sync', () => {
  it('a product photo and the shop profile added on one phone appear on the other after a sync', async () => {
    const { owner, staff, staffIdb } = await twoPhones();
    const photo = await storePhoto(owner, JPEG);
    const logo = await storePhoto(owner, LOGO);
    expect(photo).toMatch(/^[0-9a-f]{64}$/); // SHA-256 of the picture
    await owner.record(OP.PRODUCT_CREATE, { productId: 'rice', name: 'Rice', unit: 'kg', pricePaisa: 7000, openingQty: 5, photo });
    await owner.record(OP.SHOP_UPDATE, { changes: { shopName: 'Rahim Store', ownerName: 'Abdul Rahim', logo } });

    const plan = await owner.plan();
    expect(plan.photos).toMatchObject({ sendCount: 2, receiveCount: 0 });
    expect(plan.photos.sendBytes).toBeGreaterThan(0);
    const sent = await owner.sync(plan);
    expect(sent).toMatchObject({ photosSent: 2, photosReceived: 0 });

    expect((await staff.plan()).photos.receiveCount).toBe(0); // not known until the entries arrive
    const got = await staff.sync();
    expect(got).toMatchObject({ photosReceived: 2 });
    expect(got.photoBytesReceived).toBeGreaterThan(0);
    expect(staff.photos.get(photo)).toBe(JPEG);
    expect(shopProfile(staff.replica.ledger)).toMatchObject({ shopName: 'Rahim Store', ownerName: 'Abdul Rahim', logo });

    // Kept after a restart, and nothing is sent again.
    const again = await ShopStore.open({ indexedDB: staffIdb, baseUrl });
    expect(again.photos.get(logo)).toBe(LOGO);
    expect(shopProfile(again.replica.ledger).shopName).toBe('Rahim Store');
    expect(photoPlan(again)).toMatchObject({ sendCount: 0, receiveCount: 0 });
    expect((await owner.sync()).photosSent).toBe(0);
  });

  it('respects "Never" for downloads and fetches the photos once it is allowed again', async () => {
    const { owner, staff } = await twoPhones();
    const photo = await storePhoto(owner, JPEG);
    await owner.record(OP.PRODUCT_CREATE, { productId: 'tea', name: 'Tea', unit: 'pack', pricePaisa: 2000, openingQty: 1, photo });
    await owner.sync();
    await staff.setSetting('photoDownload', 'never');
    expect((await staff.sync()).photosReceived).toBe(0);
    expect(photoPlan(staff)).toMatchObject({ receiveCount: 0, skipped: 1 });
    await staff.setSetting('photoDownload', 'always');
    expect(photoPlan(staff).receiveCount).toBe(1);
    expect((await staff.sync()).photosReceived).toBe(1);
  });

  it('moves photos saved by the earlier this-phone-only version onto their products', async () => {
    const idb = new IDBFactory();
    const s = await ShopStore.open({ indexedDB: idb, baseUrl: 'http://127.0.0.1:1' });
    await s.record(OP.PRODUCT_CREATE, { productId: 'oil', name: 'Oil', unit: 'L', pricePaisa: 18000, openingQty: 2 });
    const db = await openDb(idb);
    await transact(db, ['photos'], 'readwrite', (tx) => tx.objectStore('photos').put({ productId: 'oil', dataUrl: JPEG, savedAt: 1 }));
    const reopened = await ShopStore.open({ indexedDB: idb, baseUrl: 'http://127.0.0.1:1' });
    const id = reopened.replica.ledger.products.oil.fields.photo.value;
    expect(reopened.photos.get(id)).toBe(JPEG);
    expect(photoPlan(reopened).sendCount).toBe(1); // will be uploaded at the next sync
  });
});
