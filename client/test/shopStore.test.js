import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { MemoryRelay, OP, fingerprint, stockOf } from '@khatasync/core';
import { createApp } from '../../server/src/app.js';
import { ShopStore } from '../src/shopStore.js';
import { openDb, transact } from '../src/idb.js';

let server;
let baseUrl;

beforeAll(async () => {
  await new Promise((resolve) => {
    server = createApp(new MemoryRelay()).listen(0, resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => server?.close());

const rice = { productId: 'rice', name: 'Rice 1kg', unit: 'pack', pricePaisa: 9000, openingQty: 12 };

describe('ShopStore (client data layer)', () => {
  it('creates a stable device identifier on first launch', async () => {
    const idb = new IDBFactory();
    const a = await ShopStore.open({ indexedDB: idb, baseUrl });
    const again = await ShopStore.open({ indexedDB: idb, baseUrl });
    expect(again.device.deviceId).toBe(a.device.deviceId);
    expect(a.registered).toBe(false);
  });

  it('works offline and keeps data across restarts without replaying the log', async () => {
    const idb = new IDBFactory();
    const s = await ShopStore.open({ indexedDB: idb, baseUrl: 'http://127.0.0.1:1' }); // no server reachable
    await s.record(OP.PRODUCT_CREATE, rice);
    await s.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 3, pricePaisa: 9000 }] });
    const reopened = await ShopStore.open({ indexedDB: idb, baseUrl });
    expect(reopened.rebuiltOnLoad).toBeUndefined();
    expect(stockOf(reopened.replica.ledger, 'rice')).toBe(9);
    expect(fingerprint(reopened.replica.ledger)).toBe(fingerprint(s.replica.ledger));
  });

  it('rebuilds the derived state when a write was interrupted', async () => {
    const idb = new IDBFactory();
    const s = await ShopStore.open({ indexedDB: idb, baseUrl });
    await s.record(OP.PRODUCT_CREATE, rice);
    // Simulate a power cut after step 2: the operation is stored but the derived state is not.
    const op = s.replica.prepare(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 5, pricePaisa: 9000 }] });
    const db = await openDb(idb);
    await transact(db, ['operations'], 'readwrite', (tx) => tx.objectStore('operations').put(op));
    const reopened = await ShopStore.open({ indexedDB: idb, baseUrl });
    expect(reopened.rebuiltOnLoad).toBe(true);
    expect(stockOf(reopened.replica.ledger, 'rice')).toBe(7);
  });

  it('registers two devices, synchronizes them and persists what was received', async () => {
    const ownerIdb = new IDBFactory();
    const staffIdb = new IDBFactory();
    const owner = await ShopStore.open({ indexedDB: ownerIdb, baseUrl });
    await owner.createShop('Owner phone');
    const staff = await ShopStore.open({ indexedDB: staffIdb, baseUrl });
    await staff.joinShop(owner.device.shopId, owner.device.shopCode, 'Staff phone');

    await owner.record(OP.PRODUCT_CREATE, rice);
    expect(owner.unsyncedCount).toBe(1);
    await owner.sync();
    expect(owner.unsyncedCount).toBe(0);
    await staff.sync();

    await owner.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 7, pricePaisa: 9000 }] });
    await staff.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 6, pricePaisa: 9000 }] });
    const plan = await staff.plan();
    expect(plan.cost.sendCount).toBe(1);
    const entry = await staff.sync(plan);
    expect(entry.sentKeys).toEqual([`${staff.device.deviceId}#1`]);
    await owner.sync();
    expect(owner.lastMerge.oversold).toEqual([{ productId: 'rice', name: 'Rice 1kg', qty: -1, oversoldBy: 1 }]);
    await staff.sync();
    expect(fingerprint(owner.replica.ledger)).toBe(fingerprint(staff.replica.ledger));
    expect(owner.lastSuccessfulSync).not.toBeNull();

    // After a restart, the received operations and the history are still there.
    const staffAgain = await ShopStore.open({ indexedDB: staffIdb, baseUrl });
    expect(fingerprint(staffAgain.replica.ledger)).toBe(fingerprint(owner.replica.ledger));
    expect(staffAgain.rebuiltOnLoad).toBeUndefined();
    expect(staffAgain.history.length).toBe(staff.history.length);
    expect((await owner.listDevices()).map((d) => d.label)).toEqual(['Owner phone', 'Staff phone']);
  });

  it('keeps every sale when several are saved at the same moment (double tap)', async () => {
    const idb = new IDBFactory();
    const s = await ShopStore.open({ indexedDB: idb, baseUrl });
    await s.record(OP.PRODUCT_CREATE, rice);
    const sale = { lines: [{ productId: 'rice', qty: 1, pricePaisa: 9000 }] };
    const ops = await Promise.all([s.record(OP.SALE_RECORD, sale), s.record(OP.SALE_RECORD, sale), s.record(OP.SALE_RECORD, sale)]);
    expect(new Set(ops.map((o) => o.seq)).size).toBe(3);
    expect(stockOf(s.replica.ledger, 'rice')).toBe(9);
    const reopened = await ShopStore.open({ indexedDB: idb, baseUrl });
    expect(Object.keys(reopened.replica.ledger.sales)).toHaveLength(3);
    expect(stockOf(reopened.replica.ledger, 'rice')).toBe(9);
  });

  it('exports the full operation log that rebuilds to the same ledger', async () => {
    const s = await ShopStore.open({ indexedDB: new IDBFactory(), baseUrl });
    await s.record(OP.PRODUCT_CREATE, rice);
    await s.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 2, pricePaisa: 9000 }] });
    const exported = JSON.parse(JSON.stringify(s.exportData()));
    expect(exported.operations).toHaveLength(2);
    const { Replica } = await import('@khatasync/core');
    const r = new Replica({ deviceId: 'check' });
    r.receive(exported.operations);
    expect(fingerprint(r.ledger)).toBe(exported.ledgerFingerprint);
  });

  it('records a failed synchronization and keeps local data intact', async () => {
    const idb = new IDBFactory();
    const s = await ShopStore.open({ indexedDB: idb, baseUrl });
    await s.createShop('Owner');
    await s.record(OP.PRODUCT_CREATE, rice);
    s.transport.getClock = () => Promise.reject(new Error('offline'));
    s.engine.transport = s.transport;
    await expect(s.sync()).rejects.toThrow('offline');
    expect(s.history.at(-1).result).toBe('failed');
    expect(stockOf(s.replica.ledger, 'rice')).toBe(12);
  });
});
