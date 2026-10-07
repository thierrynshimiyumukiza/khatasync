import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { Replica, isDeliverable } from '../src/replica.js';
import { OP } from '../src/operation.js';
import { fingerprint } from '../src/ledger.js';
import { meet } from '../src/vectorClock.js';
import { actionArb, runHistory, allOps, permute, fakeNow } from './helpers.js';

const replica = (id) => new Replica({ deviceId: id, now: fakeNow() });

describe('causal delivery (FR32)', () => {
  it('holds an operation until its dependencies arrive', () => {
    const a = replica('A');
    const b = replica('B');
    const create = a.record(OP.PRODUCT_CREATE, { productId: 'p', name: 'Milk', unit: 'L', pricePaisa: 9000, openingQty: 5 });
    b.receive([create]);
    const sale = b.record(OP.SALE_RECORD, { lines: [{ productId: 'p', qty: 1, pricePaisa: 9000 }] });

    const c = replica('C');
    const first = c.receive([sale]); // depends on A#1, which C has not seen
    expect(first.applied).toBe(0);
    expect(first.pending).toBe(1);
    const second = c.receive([create]);
    expect(second.applied).toBe(2);
    expect(second.pending).toBe(0);
    expect(second.changedProducts).toEqual(['p']);
  });

  it('requires the next sequence number from the sending device', () => {
    expect(isDeliverable({ deviceId: 'A', seq: 2, clock: { A: 2 } }, { A: 1 })).toBe(true);
    expect(isDeliverable({ deviceId: 'A', seq: 3, clock: { A: 3 } }, { A: 1 })).toBe(false);
    expect(isDeliverable({ deviceId: 'A', seq: 2, clock: { A: 2, B: 4 } }, { A: 1, B: 3 })).toBe(false);
  });

  it('ignores duplicates and rejects malformed operations (FR35, NFR11)', () => {
    const a = replica('A');
    const op = a.record(OP.PRODUCT_CREATE, { productId: 'p', name: 'Salt', unit: 'kg', pricePaisa: 4000, openingQty: 1 });
    const b = replica('B');
    expect(b.receive([op, op]).duplicates).toBe(1);
    expect(b.receive([op]).duplicates).toBe(1);
    const report = b.receive([{ ...op, seq: 2 }, { garbage: true }, { ...op, v: 99, seq: 2, clock: { A: 2 } }]);
    expect(report.rejected).toHaveLength(3);
    expect(report.unsupported).toBe(1);
  });

  it('never orders by device time (FR33)', () => {
    // B's clock is set a year behind; its causally later write must still win.
    const a = new Replica({ deviceId: 'A', now: () => 2_000_000_000_000 });
    const b = new Replica({ deviceId: 'B', now: () => 1_000_000_000_000 });
    a.record(OP.PRODUCT_CREATE, { productId: 'p', name: 'Old', unit: 'pcs', pricePaisa: 100, openingQty: 0 });
    b.receive(a.opsMissingFrom(b.clock));
    b.record(OP.PRODUCT_UPDATE, { productId: 'p', changes: { name: 'New' } });
    a.receive(b.opsMissingFrom(a.clock));
    expect(a.ledger.products.p.fields.name.value).toBe('New');
  });
});

describe('rebuild and checkpoint (FR26, FR72, NFR19)', () => {
  it('rebuilding from the log reproduces the ledger exactly', () => {
    fc.assert(
      fc.property(fc.array(actionArb, { minLength: 1, maxLength: 60 }), (actions) => {
        for (const d of runHistory(actions)) {
          const before = fingerprint(d.ledger);
          d.ledger = { products: {}, stock: {}, sales: {} }; // simulate lost cache
          d.rebuild();
          expect(fingerprint(d.ledger)).toBe(before);
        }
      }),
      { numRuns: 150 },
    );
  });

  it('a rebuild that starts from a checkpoint matches a full replay, and keeps every operation', () => {
    fc.assert(
      fc.property(fc.array(actionArb, { minLength: 1, maxLength: 60 }), fc.array(fc.integer(), { minLength: 1 }), (actions, keys) => {
        const devices = runHistory(actions);
        const stable = meet(devices.map((d) => d.clock));
        const ops = allOps(devices);
        for (const d of devices) {
          const logSize = d.log.size;
          d.takeCheckpoint(stable);
          d.receive(permute(ops, keys));
          const full = fingerprint(d.ledger);
          d.rebuild();
          expect(fingerprint(d.ledger)).toBe(full);
          expect(d.log.size).toBeGreaterThanOrEqual(logSize); // NFR10: nothing deleted
        }
      }),
      { numRuns: 150 },
    );
  });
});
