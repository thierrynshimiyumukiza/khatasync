// The same contract tests run against the in-memory reference relay and the SQLite server,
// so the evaluation harness and the deployed server are known to behave identically.
import { describe, it, expect } from 'vitest';
import { MemoryRelay, Replica, SyncEngine, memoryTransport, OP, fingerprint, stockOf, RelayError } from '@khatasync/core';
import { openDatabase } from '../src/db.js';
import { SqliteRelay } from '../src/sqliteRelay.js';

const relays = {
  memory: () => new MemoryRelay(),
  sqlite: () => new SqliteRelay(openDatabase(':memory:')),
};

describe.each(Object.keys(relays))('relay contract: %s', (kind) => {
  async function shop(ids) {
    const relay = relays[kind]();
    const { shopId, shopCode } = await relay.createShop({ deviceId: ids[0], label: 'Owner' });
    for (const d of ids.slice(1)) await relay.joinShop({ shopId, shopCode, deviceId: d, label: d });
    const auth = (deviceId) => ({ shopId, shopCode, deviceId });
    const device = (deviceId) => {
      const replica = new Replica({ deviceId });
      return { replica, engine: new SyncEngine({ replica, transport: memoryTransport(relay, auth(deviceId)) }) };
    };
    return { relay, shopId, shopCode, auth, device };
  }

  it('relays operations between devices that are never online together', async () => {
    const { device } = await shop(['A', 'B', 'C']);
    const [a, b, c] = ['A', 'B', 'C'].map(device);
    a.replica.record(OP.PRODUCT_CREATE, { productId: 'p', name: 'Rice', unit: 'kg', pricePaisa: 7000, openingQty: 12 });
    await a.engine.sync();
    await b.engine.sync();
    await c.engine.sync();
    b.replica.record(OP.SALE_RECORD, { lines: [{ productId: 'p', qty: 7, pricePaisa: 7000 }] });
    c.replica.record(OP.SALE_RECORD, { lines: [{ productId: 'p', qty: 6, pricePaisa: 7000 }] });
    for (const d of [b, c, a, b]) await d.engine.sync();
    expect(new Set([a, b, c].map((d) => fingerprint(d.replica.ledger))).size).toBe(1);
    expect(stockOf(a.replica.ledger, 'p')).toBe(-1);
  });

  it('ignores repeated pushes and rejects gaps and malformed operations', async () => {
    const { relay, auth } = await shop(['A']);
    const r = new Replica({ deviceId: 'A' });
    const ops = [1, 2, 3].map((q) => r.record(OP.STOCK_RECEIPT, { productId: 'p', qty: q }));
    expect((await relay.push(auth('A'), ops)).accepted).toBe(3);
    expect((await relay.push(auth('A'), ops)).duplicates).toBe(3);
    const later = [4, 5].map((q) => r.record(OP.STOCK_RECEIPT, { productId: 'p', qty: q }));
    expect((await relay.push(auth('A'), [later[1]])).rejected[0].error).toMatch(/gap/);
    expect((await relay.push(auth('A'), [{ v: 1, junk: true }])).rejected).toHaveLength(1);
    const pulled = await relay.pull(auth('A'), {});
    expect(pulled.ops).toEqual(ops);
    expect(pulled.clock).toEqual({ A: 3 });
  });

  it('enforces shop scope, device registration and owner-only removal', async () => {
    const { relay, shopId, shopCode, auth } = await shop(['A', 'B']);
    const other = await relay.createShop({ deviceId: 'X', label: 'Other shop' });
    await expect(relay.getClock({ shopId, shopCode: 'wrong', deviceId: 'A' })).rejects.toBeInstanceOf(RelayError);
    await expect(relay.getClock({ shopId: other.shopId, shopCode, deviceId: 'A' })).rejects.toThrow(/shop code/);
    await expect(relay.getClock({ shopId, shopCode, deviceId: 'Z' })).rejects.toThrow(/not registered/);
    await expect(relay.removeDevice(auth('B'), 'A')).rejects.toThrow(/owner/);
    await relay.removeDevice(auth('A'), 'B');
    await expect(relay.pull(auth('B'), {})).rejects.toThrow(/not registered/);
    await expect(relay.joinShop({ shopId, shopCode, deviceId: 'B', label: 'B' })).rejects.toThrow(/removed/);
    expect((await relay.listDevices(auth('A'))).map((d) => [d.deviceId, d.owner])).toEqual([['A', true]]);
  });

  it('reports a stable clock once every active device has pulled', async () => {
    const { relay, auth, device } = await shop(['A', 'B']);
    const a = device('A');
    const b = device('B');
    a.replica.record(OP.STOCK_RECEIPT, { productId: 'p', qty: 1 });
    await a.engine.sync();
    expect((await relay.getClock(auth('A'))).stableClock).toEqual({});
    await b.engine.sync(); // B receives A#1 but reported its clock before pulling
    expect((await relay.getClock(auth('A'))).stableClock).toEqual({});
    await b.engine.sync(); // now B reports a clock that covers A#1
    expect((await relay.getClock(auth('A'))).stableClock).toEqual({ A: 1 });
    expect((await relay.getClock(auth('A'))).avgOpBytes).toBeGreaterThan(0);
  });

  it('stores a photo once and serves it only to devices of the same shop', async () => {
    const { relay, auth } = await shop(['A', 'B']);
    const id = 'f'.repeat(64);
    const data = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    expect(await relay.putPhoto(auth('A'), id, data)).toEqual({ photoId: id, stored: true });
    expect(await relay.putPhoto(auth('A'), id, 'data:image/jpeg;base64,AAAA')).toEqual({ photoId: id, stored: false }); // never replaced
    expect((await relay.getPhoto(auth('B'), id)).data).toBe(data);
    await expect(relay.getPhoto(auth('B'), 'e'.repeat(64))).rejects.toMatchObject({ status: 404 });
    await expect(relay.putPhoto(auth('A'), 'bad', data)).rejects.toMatchObject({ status: 400 });
    await expect(relay.putPhoto(auth('A'), id, '<svg onload=alert(1)>')).rejects.toMatchObject({ status: 400 });
    await expect(relay.putPhoto(auth('A'), 'g'.repeat(64), `data:image/jpeg;base64,${'A'.repeat(90_000)}`)).rejects.toMatchObject({ status: 413 });
    const other = await relay.createShop({ deviceId: 'Z', label: 'Other shop' });
    await expect(relay.getPhoto({ ...other, deviceId: 'Z' }, id)).rejects.toMatchObject({ status: 404 });
  });

  it('publishes the customer catalogue from the owner phone under a stable public id', async () => {
    const { relay, auth } = await shop(['A', 'B']);
    const catalogue = { shop: 'Rahim Store', wa: '8801712345678', products: [{ i: 'rice', n: 'Rice 1kg', u: 'pack', p: 9000 }] };
    await expect(relay.putCatalogue(auth('B'), catalogue)).rejects.toMatchObject({ status: 403 }); // staff phone
    const { publicId } = await relay.putCatalogue(auth('A'), catalogue);
    expect(await relay.getCatalogue(publicId)).toMatchObject(catalogue); // public: no credentials
    const again = await relay.putCatalogue(auth('A'), { ...catalogue, products: [] });
    expect(again.publicId).toBe(publicId);
    expect((await relay.getCatalogue(publicId)).products).toEqual([]);
    await expect(relay.getCatalogue('nope')).rejects.toMatchObject({ status: 404 });
    await expect(relay.putCatalogue(auth('A'), { ...catalogue, wa: '017' })).rejects.toMatchObject({ status: 400 });
    await expect(relay.putCatalogue(auth('A'), { ...catalogue, sales: [] })).rejects.toMatchObject({ status: 400 }); // only public fields
  });
});
