import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { Replica } from '../src/replica.js';
import { OP, opKey } from '../src/operation.js';
import { fingerprint, stockOf, listProducts, oversoldProducts, salesBetween } from '../src/ledger.js';
import { actionArb, runHistory, allOps, permute, expectedStock, fakeNow } from './helpers.js';

const replica = (id) => new Replica({ deviceId: id, now: fakeNow() });
const exchange = (a, b) => {
  b.receive(a.opsMissingFrom(b.clock));
  a.receive(b.opsMissingFrom(a.clock));
};

describe('Problem Statement example (Table 2.1)', () => {
  it('keeps both offline sales and flags the oversell (FR34, FR69)', () => {
    const owner = replica('A');
    const staff = replica('B');
    owner.record(OP.PRODUCT_CREATE, { productId: 'rice', name: 'Rice 1kg', unit: 'pack', pricePaisa: 9000, openingQty: 12 });
    exchange(owner, staff);

    // Both devices go offline and sell concurrently.
    owner.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 7, pricePaisa: 9000 }] });
    staff.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty: 6, pricePaisa: 9000 }] });
    expect(stockOf(owner.ledger, 'rice')).toBe(5);
    expect(stockOf(staff.ledger, 'rice')).toBe(6);

    exchange(owner, staff);
    for (const r of [owner, staff]) {
      expect(stockOf(r.ledger, 'rice')).toBe(-1);
      expect(Object.keys(r.ledger.sales)).toHaveLength(2);
      expect(oversoldProducts(r.ledger)).toEqual([{ productId: 'rice', name: 'Rice 1kg', qty: -1, oversoldBy: 1 }]);
    }
    expect(fingerprint(owner.ledger)).toBe(fingerprint(staff.ledger));

    // The warning clears once a receipt brings stock back to zero or above (FR69).
    owner.record(OP.STOCK_RECEIPT, { productId: 'rice', qty: 10 });
    expect(oversoldProducts(owner.ledger)).toEqual([]);
    expect(stockOf(owner.ledger, 'rice')).toBe(9);
  });
});

describe('ledger rules', () => {
  it('derives stock from opening, receipts, losses and sales (FR12)', () => {
    const r = replica('A');
    r.record(OP.PRODUCT_CREATE, { productId: 'p', name: 'Tea', unit: 'cup', pricePaisa: 1000, openingQty: 20 });
    r.record(OP.STOCK_RECEIPT, { productId: 'p', qty: 5 });
    r.record(OP.STOCK_LOSS, { productId: 'p', qty: 2, reason: 'damaged' });
    r.record(OP.SALE_RECORD, { lines: [{ productId: 'p', qty: 4, pricePaisa: 1000 }] });
    expect(stockOf(r.ledger, 'p')).toBe(19);
  });

  it('reverses a sale without deleting it, and only once under concurrent reversals (FR17)', () => {
    const a = replica('A');
    const b = replica('B');
    a.record(OP.PRODUCT_CREATE, { productId: 'p', name: 'Soap', unit: 'bar', pricePaisa: 4500, openingQty: 10 });
    const sale = a.record(OP.SALE_RECORD, { lines: [{ productId: 'p', qty: 3, pricePaisa: 4500 }] });
    exchange(a, b);
    const ref = { sale: { deviceId: sale.deviceId, seq: sale.seq } };
    a.record(OP.SALE_REVERSE, ref);
    b.record(OP.SALE_REVERSE, ref);
    exchange(a, b);
    for (const r of [a, b]) {
      expect(stockOf(r.ledger, 'p')).toBe(10);
      expect(r.ledger.sales[opKey(sale)].reversedBy).toBe('A#3');
    }
    expect(fingerprint(a.ledger)).toBe(fingerprint(b.ledger));
  });

  it('resolves concurrent price edits deterministically, later causal edit wins (FR39)', () => {
    const a = replica('A');
    const b = replica('B');
    a.record(OP.PRODUCT_CREATE, { productId: 'p', name: 'Egg', unit: 'pcs', pricePaisa: 1200, openingQty: 0 });
    exchange(a, b);
    a.record(OP.PRODUCT_UPDATE, { productId: 'p', changes: { pricePaisa: 1300 } });
    b.record(OP.PRODUCT_UPDATE, { productId: 'p', changes: { pricePaisa: 1400 } });
    exchange(a, b);
    // Concurrent: device "B" > "A", so B's value wins on both devices.
    expect(listProducts(a.ledger)[0].pricePaisa).toBe(1400);
    expect(listProducts(b.ledger)[0].pricePaisa).toBe(1400);
    // A causally later edit by A wins over B's.
    a.record(OP.PRODUCT_UPDATE, { productId: 'p', changes: { pricePaisa: 1250 } });
    exchange(a, b);
    expect(listProducts(b.ledger)[0].pricePaisa).toBe(1250);
  });

  it('hides deactivated products from the sale list but keeps them in the ledger (FR08)', () => {
    const r = replica('A');
    r.record(OP.PRODUCT_CREATE, { productId: 'p', name: 'Pen', unit: 'pcs', pricePaisa: 1000, openingQty: 1 });
    r.record(OP.PRODUCT_DEACTIVATE, { productId: 'p' });
    expect(listProducts(r.ledger)).toEqual([]);
    expect(listProducts(r.ledger, { includeInactive: true })).toHaveLength(1);
  });

  it('summarises sales for a day, excluding reversed sales from totals (FR18, FR58)', () => {
    let t = 1000;
    const r = new Replica({ deviceId: 'A', now: () => (t += 10) });
    r.record(OP.PRODUCT_CREATE, { productId: 'p', name: 'Pen', unit: 'pcs', pricePaisa: 1000, openingQty: 9 });
    const s1 = r.record(OP.SALE_RECORD, { lines: [{ productId: 'p', qty: 2, pricePaisa: 1000 }] });
    r.record(OP.SALE_RECORD, { lines: [{ productId: 'p', qty: 1, pricePaisa: 1500 }] });
    r.record(OP.SALE_REVERSE, { sale: { deviceId: 'A', seq: s1.seq } });
    const day = salesBetween(r.ledger, 0, 10_000);
    expect(day.sales).toHaveLength(2);
    expect(day.count).toBe(1);
    expect(day.totalPaisa).toBe(1500);
    expect(day.qtyByProduct).toEqual({ p: 1 });
  });
});

describe('CRDT properties over random multi-device histories (NFR29)', () => {
  const histories = fc.array(actionArb, { minLength: 1, maxLength: 60 });

  it('converges whatever the delivery order, with duplicates (FR35, FR36, FR41)', () => {
    fc.assert(
      fc.property(histories, fc.array(fc.integer(), { minLength: 1, maxLength: 50 }), fc.nat(9), (actions, keys, chunk) => {
        const devices = runHistory(actions);
        const ops = allOps(devices);
        const reference = new Replica({ deviceId: 'ref' });
        reference.receive(ops);
        expect(reference.pending.size).toBe(0);

        // Fresh replica: shuffled order, delivered in chunks, every operation sent twice.
        const shuffled = permute([...ops, ...ops], keys);
        const other = new Replica({ deviceId: 'other' });
        const size = chunk + 1;
        for (let i = 0; i < shuffled.length; i += size) other.receive(shuffled.slice(i, i + size));
        expect(other.pending.size).toBe(0);
        expect(fingerprint(other.ledger)).toBe(fingerprint(reference.ledger));

        // The original devices converge too once everything is exchanged.
        for (const d of devices) d.receive(ops);
        for (const d of devices) expect(fingerprint(d.ledger)).toBe(fingerprint(reference.ledger));
        for (const d of [...devices, other]) for (const n of d.applyCount.values()) expect(n).toBe(1);
      }),
      { numRuns: 300 },
    );
  });

  it('loses no operation and derives the correct stock (FR12, FR34, FR37)', () => {
    fc.assert(
      fc.property(histories, (actions) => {
        const devices = runHistory(actions);
        const ops = allOps(devices);
        const r = new Replica({ deviceId: 'ref' });
        r.receive(ops);
        expect(r.log.size).toBe(ops.length);
        for (const op of ops.filter((o) => o.type === OP.SALE_RECORD)) expect(r.ledger.sales[opKey(op)]).toBeDefined();
        const expected = expectedStock(ops);
        for (const [productId, qty] of Object.entries(expected)) expect(stockOf(r.ledger, productId)).toBe(qty);
      }),
      { numRuns: 300 },
    );
  });

  it('converges when several devices reverse the same sales concurrently (FR17, FR41)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.nat(2), fc.nat(4)), { minLength: 1, maxLength: 12 }),
        fc.array(fc.integer(), { minLength: 1 }),
        (reversals, keys) => {
          const devices = ['A', 'B', 'C'].map((id) => replica(id));
          const [a] = devices;
          a.record(OP.PRODUCT_CREATE, { productId: 'p', name: 'Oil', unit: 'L', pricePaisa: 18000, openingQty: 50 });
          const sales = [1, 2, 3, 4, 5].map((q) => a.record(OP.SALE_RECORD, { lines: [{ productId: 'p', qty: q, pricePaisa: 18000 }] }));
          for (const d of devices.slice(1)) d.receive(a.opsMissingFrom(d.clock));
          for (const [device, sale] of reversals) {
            devices[device].record(OP.SALE_REVERSE, { sale: { deviceId: 'A', seq: sales[sale].seq } });
          }
          const ops = allOps(devices);
          const prints = devices.map((d) => {
            d.receive(permute(ops, keys));
            return fingerprint(d.ledger);
          });
          expect(new Set(prints).size).toBe(1);
          const reversedQty = [...new Set(reversals.map(([, s]) => s))].reduce((acc, s) => acc + s + 1, 0);
          expect(stockOf(devices[0].ledger, 'p')).toBe(50 - 15 + reversedQty);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('converges with three or more devices editing the same field concurrently (FR39)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ device: fc.nat(3), exchange: fc.boolean(), to: fc.nat(3), price: fc.integer({ min: 1, max: 99 }) }), {
          minLength: 3,
          maxLength: 40,
        }),
        fc.array(fc.integer(), { minLength: 1 }),
        (steps, keys) => {
          const devices = ['A', 'B', 'C', 'D'].map((id) => replica(id));
          devices[0].record(OP.PRODUCT_CREATE, { productId: 'p', name: 'X', unit: 'pcs', pricePaisa: 100, openingQty: 0 });
          for (const d of devices.slice(1)) d.receive(devices[0].opsMissingFrom(d.clock));
          for (const s of steps) {
            const d = devices[s.device];
            if (s.exchange) devices[s.to].receive(d.opsMissingFrom(devices[s.to].clock));
            else d.record(OP.PRODUCT_UPDATE, { productId: 'p', changes: { pricePaisa: s.price * 100 } });
          }
          const ops = allOps(devices);
          const prints = devices.map((d, i) => {
            d.receive(permute(ops, keys.map((k) => k * (i + 1))));
            return fingerprint(d.ledger);
          });
          expect(new Set(prints).size).toBe(1);
        },
      ),
      { numRuns: 500 },
    );
  });

  it('merging is commutative and associative over batches (FR36)', () => {
    fc.assert(
      fc.property(histories, fc.array(fc.integer(), { minLength: 1 }), (actions, keys) => {
        const ops = allOps(runHistory(actions));
        const third = Math.ceil(ops.length / 3);
        const [x, y, z] = [ops.slice(0, third), ops.slice(third, 2 * third), ops.slice(2 * third)];
        const run = (...batches) => {
          const r = new Replica({ deviceId: 'r' });
          for (const batch of batches) r.receive(permute(batch, keys));
          return fingerprint(r.ledger);
        };
        const base = run(x, y, z);
        expect(run(z, y, x)).toBe(base);
        expect(run(y, x, z)).toBe(base);
        expect(run([...x, ...y], z)).toBe(base);
        expect(run(x, [...y, ...z])).toBe(base);
      }),
      { numRuns: 200 },
    );
  });
});
