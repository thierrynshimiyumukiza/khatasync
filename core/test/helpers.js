// Shared test helpers: interpret a random list of actions as a multi-device history.
import fc from 'fast-check';
import { Replica } from '../src/replica.js';
import { OP, opKey } from '../src/operation.js';

export const actionArb = fc.record({
  device: fc.nat(3),
  kind: fc.nat(7),
  a: fc.nat(1000),
  b: fc.nat(1000),
});

/** Deterministic device clock so histories are reproducible (FR64). */
export function fakeNow(start = 1_700_000_000_000) {
  let t = start;
  return () => (t += 1000);
}

/**
 * Run a random history over `deviceCount` replicas. Devices act on what they know, and from
 * time to time two devices exchange operations directly (in random amounts), creating
 * concurrency, partial knowledge and causal dependencies across devices.
 */
export function runHistory(actions, deviceCount = 3) {
  const devices = Array.from({ length: deviceCount }, (_, i) => new Replica({ deviceId: `dev${i}`, now: fakeNow() }));
  let productCounter = 0;
  for (const { device, kind, a, b } of actions) {
    const r = devices[device % deviceCount];
    const products = Object.keys(r.ledger.products);
    const pick = (list, n) => list[n % list.length];
    if (kind === 0 || products.length === 0) {
      r.record(OP.PRODUCT_CREATE, {
        productId: `p${productCounter++}`,
        name: `Product ${a % 7}`,
        unit: 'pcs',
        pricePaisa: 100 + (a % 50) * 10,
        openingQty: b % 15,
      });
    } else if (kind === 1) {
      r.record(OP.STOCK_RECEIPT, { productId: pick(products, a), qty: 1 + (b % 10) });
    } else if (kind === 2) {
      r.record(OP.STOCK_LOSS, { productId: pick(products, a), qty: 1 + (b % 3), reason: 'damaged' });
    } else if (kind === 3) {
      r.record(OP.SALE_RECORD, {
        lines: [{ productId: pick(products, a), qty: 1 + (b % 8), pricePaisa: 100 + (b % 20) * 5 }],
      });
    } else if (kind === 4) {
      r.record(OP.PRODUCT_UPDATE, { productId: pick(products, a), changes: { pricePaisa: 100 + (b % 90) * 10 } });
    } else if (kind === 5) {
      const sales = Object.keys(r.ledger.sales);
      if (sales.length > 0) {
        const [deviceId, seq] = pick(sales, a).split('#');
        r.record(OP.SALE_REVERSE, { sale: { deviceId, seq: Number(seq) } });
      }
    } else if (kind === 6) {
      r.record(OP.PRODUCT_DEACTIVATE, { productId: pick(products, a) });
    } else {
      // Direct exchange of a random prefix of what the other side is missing.
      const other = devices[(device + 1 + (a % (deviceCount - 1))) % deviceCount];
      const missing = r.opsMissingFrom(other.clock);
      other.receive(missing.slice(0, b % (missing.length + 1)));
    }
  }
  return devices;
}

export function allOps(devices) {
  const map = new Map();
  for (const d of devices) for (const [k, op] of d.log) map.set(k, op);
  return [...map.values()];
}

/** Permute with a list of random sort keys. */
export function permute(list, keys) {
  return list
    .map((item, i) => ({ item, k: keys[i % keys.length] ?? 0, i }))
    .sort((x, y) => x.k - y.k || x.i - y.i)
    .map((x) => x.item);
}

/** Independent oracle for FR12: stock computed directly from the set of operations. */
export function expectedStock(ops) {
  const stock = {};
  const add = (p, n) => (stock[p] = (stock[p] ?? 0) + n);
  const sales = new Map(ops.filter((o) => o.type === OP.SALE_RECORD).map((o) => [opKey(o), o]));
  const reversed = new Set();
  for (const op of ops) {
    const p = op.payload;
    if (op.type === OP.PRODUCT_CREATE) add(p.productId, p.openingQty);
    if (op.type === OP.STOCK_RECEIPT) add(p.productId, p.qty);
    if (op.type === OP.STOCK_LOSS) add(p.productId, -p.qty);
    if (op.type === OP.SALE_RECORD) for (const l of p.lines) add(l.productId, -l.qty);
    if (op.type === OP.SALE_REVERSE) reversed.add(`${p.sale.deviceId}#${p.sale.seq}`);
  }
  for (const key of reversed) {
    const sale = sales.get(key);
    if (sale) for (const l of sale.payload.lines) add(l.productId, l.qty);
  }
  return stock;
}
