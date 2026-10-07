import { describe, it, expect } from 'vitest';
import { LwwReplica, LwwRelay, syncLww } from '../src/lww.js';
import { OP } from '../src/operation.js';

describe('last-write-wins baseline (FR61)', () => {
  it('reproduces the Problem Statement failure: concurrent sales are silently lost', () => {
    let t = 1_000;
    const tick = () => (t += 1000);
    const relay = new LwwRelay();
    const a = new LwwReplica({ deviceId: 'A', now: tick });
    const b = new LwwReplica({ deviceId: 'B', now: tick });
    a.record(OP.PRODUCT_CREATE, { productId: 'rice', name: 'Rice 1kg', unit: 'pack', pricePaisa: 9000, openingQty: 12 });
    syncLww(a, relay);
    syncLww(b, relay);
    expect(b.stockOf('rice')).toBe(12);

    a.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 7, pricePaisa: 9000 }] });
    b.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 6, pricePaisa: 9000 }] }); // later timestamp
    syncLww(a, relay);
    syncLww(b, relay);
    syncLww(a, relay);

    // B's records are newer, so A's sale disappears and stock is 6 instead of -1.
    for (const r of [a, b]) {
      expect(r.stockOf('rice')).toBe(6);
      expect(r.saleKeys()).toEqual(['B#1']);
    }
  });

  it("stronger 'doc' variant keeps both sales but still gets stock wrong", () => {
    let t = 1_000;
    const tick = () => (t += 1000);
    const relay = new LwwRelay();
    const a = new LwwReplica({ deviceId: 'A', now: tick, variant: 'doc' });
    const b = new LwwReplica({ deviceId: 'B', now: tick, variant: 'doc' });
    a.record(OP.PRODUCT_CREATE, { productId: 'rice', name: 'Rice 1kg', unit: 'pack', pricePaisa: 9000, openingQty: 12 });
    syncLww(a, relay);
    syncLww(b, relay);
    a.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 7, pricePaisa: 9000 }] });
    b.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 6, pricePaisa: 9000 }] });
    for (const r of [a, b, a]) syncLww(r, relay);
    for (const r of [a, b]) {
      expect(r.saleKeys()).toEqual(['A#2', 'B#1']);
      expect(r.stockOf('rice')).toBe(6); // should be -1
    }
  });

  it('lets a device with a fast clock overwrite everyone (clock skew)', () => {
    const relay = new LwwRelay();
    let t = 1_000;
    const a = new LwwReplica({ deviceId: 'A', now: () => (t += 1000) });
    const skewed = new LwwReplica({ deviceId: 'B', now: () => (t += 1000) + 3_600_000 }); // one hour fast
    a.record(OP.PRODUCT_CREATE, { productId: 'p', name: 'Tea', unit: 'cup', pricePaisa: 1000, openingQty: 0 });
    syncLww(a, relay);
    syncLww(skewed, relay);
    skewed.record(OP.STOCK_RECEIPT, { productId: 'p', qty: 5 });
    syncLww(skewed, relay);
    syncLww(a, relay);
    a.record(OP.STOCK_RECEIPT, { productId: 'p', qty: 100 }); // made later in real time
    syncLww(a, relay);
    syncLww(a, relay);
    expect(a.stockOf('p')).toBe(5); // A's later receipt of 100 is lost
  });
});
