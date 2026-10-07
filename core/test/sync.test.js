import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { Replica } from '../src/replica.js';
import { MemoryRelay, memoryTransport, RelayError } from '../src/relay.js';
import { SyncEngine } from '../src/syncEngine.js';
import { OP } from '../src/operation.js';
import { fingerprint, stockOf } from '../src/ledger.js';
import { estimateCost, measuredThroughput, usageTotals } from '../src/costEstimator.js';
import { fakeNow } from './helpers.js';

async function shopWith(deviceIds) {
  const relay = new MemoryRelay({ now: fakeNow() });
  const [owner, ...others] = deviceIds;
  const { shopId, shopCode } = await relay.createShop({ deviceId: owner, label: 'Owner phone' });
  for (const d of others) await relay.joinShop({ shopId, shopCode, deviceId: d, label: d });
  const devices = deviceIds.map((deviceId) => {
    const replica = new Replica({ deviceId, now: fakeNow() });
    const engine = new SyncEngine({ replica, transport: memoryTransport(relay, { shopId, shopCode, deviceId }), now: fakeNow() });
    return { replica, engine };
  });
  return { relay, shopId, shopCode, devices };
}

describe('synchronization protocol (FR42-FR48)', () => {
  it('converges devices that never connect to each other directly (FR48)', async () => {
    const { devices } = await shopWith(['A', 'B', 'C']);
    const [a, b, c] = devices;
    a.replica.record(OP.PRODUCT_CREATE, { productId: 'p', name: 'Biscuit', unit: 'pack', pricePaisa: 2000, openingQty: 30 });
    await a.engine.sync();
    await b.engine.sync();
    await c.engine.sync();
    b.replica.record(OP.SALE_RECORD, { lines: [{ productId: 'p', qty: 4, pricePaisa: 2000 }] });
    c.replica.record(OP.SALE_RECORD, { lines: [{ productId: 'p', qty: 5, pricePaisa: 2000 }] });
    for (const d of [c, a, b, c, a]) await d.engine.sync();
    expect(new Set(devices.map((d) => fingerprint(d.replica.ledger))).size).toBe(1);
    expect(stockOf(a.replica.ledger, 'p')).toBe(21);
  });

  it('transfers only the clocks when both sides are up to date (NFR04)', async () => {
    const { devices } = await shopWith(['A']);
    const [a] = devices;
    a.replica.record(OP.PRODUCT_CREATE, { productId: 'p', name: 'Pen', unit: 'pcs', pricePaisa: 1000, openingQty: 3 });
    await a.engine.sync();
    const again = await a.engine.sync();
    expect(again.opsSent).toBe(0);
    expect(again.opsReceived).toBe(0);
    expect(again.bytesSent + again.bytesReceived).toBe(0);
  });

  it('recovers from an interruption after the push (FR47, NFR20)', async () => {
    const { relay, shopId, shopCode, devices } = await shopWith(['A', 'B']);
    const [a, b] = devices;
    a.replica.record(OP.PRODUCT_CREATE, { productId: 'p', name: 'Ink', unit: 'pcs', pricePaisa: 500, openingQty: 2 });
    await a.engine.sync();
    b.replica.record(OP.STOCK_RECEIPT, { productId: 'p', qty: 1 }); // B has not seen p yet: op depends on nothing
    let failPull = true;
    const base = memoryTransport(relay, { shopId, shopCode, deviceId: 'B' });
    const flaky = new SyncEngine({
      replica: b.replica,
      transport: { ...base, pull: (clock) => (failPull ? Promise.reject(new Error('network lost')) : base.pull(clock)) },
    });
    await expect(flaky.sync()).rejects.toThrow('network lost');
    expect(flaky.history.at(-1).result).toBe('failed');
    failPull = false;
    const retry = await flaky.sync();
    expect(retry.result).toBe('ok');
    expect(retry.opsSent).toBe(0); // the server already had B's operation: nothing re-sent
    await a.engine.sync();
    expect(fingerprint(a.replica.ledger)).toBe(fingerprint(b.replica.ledger));
  });

  it('server ignores repeated pushes and rejects malformed or gapped batches (FR46, FR47, NFR11)', async () => {
    const relay = new MemoryRelay();
    const { shopId, shopCode } = await relay.createShop({ deviceId: 'A', label: 'A' });
    const auth = { shopId, shopCode, deviceId: 'A' };
    const r = new Replica({ deviceId: 'A' });
    const ops = [1, 2, 3].map((q) => r.record(OP.STOCK_RECEIPT, { productId: 'p', qty: q }));
    expect((await relay.push(auth, ops)).accepted).toBe(3);
    expect((await relay.push(auth, ops)).duplicates).toBe(3);
    const more = [4, 5].map((q) => r.record(OP.STOCK_RECEIPT, { productId: 'p', qty: q }));
    const gapped = await relay.push(auth, [more[1]]);
    expect(gapped.rejected[0].error).toMatch(/gap/);
    expect((await relay.push(auth, [{ junk: 1 }])).rejected).toHaveLength(1);
  });

  it('rejects requests with a wrong shop code or an unregistered device (NFR08, NFR09)', async () => {
    const relay = new MemoryRelay();
    const { shopId, shopCode } = await relay.createShop({ deviceId: 'A', label: 'A' });
    await expect(relay.getClock({ shopId, shopCode: '000000x', deviceId: 'A' })).rejects.toBeInstanceOf(RelayError);
    await expect(relay.getClock({ shopId, shopCode, deviceId: 'Z' })).rejects.toThrow(/not registered/);
    await relay.joinShop({ shopId, shopCode, deviceId: 'B', label: 'B' });
    await expect(relay.removeDevice({ shopId, shopCode, deviceId: 'B' }, 'A')).rejects.toThrow(/owner/);
    await relay.removeDevice({ shopId, shopCode, deviceId: 'A' }, 'B');
    await expect(relay.pull({ shopId, shopCode, deviceId: 'B' }, {})).rejects.toThrow(/not registered/);
    expect((await relay.listDevices({ shopId, shopCode, deviceId: 'A' })).map((d) => d.deviceId)).toEqual(['A']);
  });

  it('converges for random interleavings of local work and syncs (FR48, property)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({ device: fc.nat(2), sync: fc.boolean(), qty: fc.integer({ min: 1, max: 5 }) }), { maxLength: 40 }),
        async (steps) => {
          const { devices } = await shopWith(['A', 'B', 'C']);
          devices[0].replica.record(OP.PRODUCT_CREATE, { productId: 'p', name: 'X', unit: 'pcs', pricePaisa: 100, openingQty: 50 });
          let sold = 0;
          for (const s of steps) {
            const d = devices[s.device];
            if (s.sync) await d.engine.sync();
            else if (d.replica.ledger.products.p) {
              d.replica.record(OP.SALE_RECORD, { lines: [{ productId: 'p', qty: s.qty, pricePaisa: 100 }] });
              sold += s.qty;
            }
          }
          for (let round = 0; round < 2; round++) for (const d of devices) await d.engine.sync();
          expect(new Set(devices.map((d) => fingerprint(d.replica.ledger))).size).toBe(1);
          expect(stockOf(devices[0].replica.ledger, 'p')).toBe(50 - sold);
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe('cost estimate (FR51-FR57)', () => {
  it('reports counts and measured send size, but no time before any history (FR57)', async () => {
    const { devices } = await shopWith(['A', 'B']);
    const [a, b] = devices;
    for (let i = 0; i < 5; i++) a.replica.record(OP.STOCK_RECEIPT, { productId: 'p', qty: 1 });
    const plan = await a.engine.plan();
    expect(plan.cost.sendCount).toBe(5);
    expect(plan.cost.sendBytes).toBeGreaterThan(0);
    expect(plan.cost.timeMs).toBeNull();
    const done = await a.engine.sync(plan);
    expect(done.bytesSent).toBe(plan.cost.sendBytes); // estimate equals what was sent

    const bPlan = await b.engine.plan();
    expect(bPlan.cost.receiveCount).toBe(5);
    expect(bPlan.cost.receiveBytes).toBeGreaterThan(0);
  });

  it('estimates time from measured throughput', () => {
    const history = [{ result: 'ok', durationMs: 100, bytesSent: 500, bytesReceived: 500, opsReceived: 2, startedAt: 0 }];
    expect(measuredThroughput(history)).toBe(10);
    const cost = estimateCost({ toSend: [], receiveCount: 4, history });
    expect(cost.receiveBytes).toBe(1000);
    expect(cost.timeMs).toBe(100);
  });

  it('totals data used today and this month (FR56)', () => {
    const now = new Date(2026, 9, 7, 12).getTime();
    const history = [
      { startedAt: new Date(2026, 9, 7, 9).getTime(), bytesSent: 100, bytesReceived: 50 },
      { startedAt: new Date(2026, 9, 2).getTime(), bytesSent: 1000, bytesReceived: 0 },
      { startedAt: new Date(2026, 8, 30).getTime(), bytesSent: 5000, bytesReceived: 0 },
    ];
    expect(usageTotals(history, now)).toEqual({ todayBytes: 150, monthBytes: 1150 });
  });
});
