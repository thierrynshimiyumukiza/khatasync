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

/** Deterministic device clock so histories are reproducible. */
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
      // Half of the deliveries have a known cost.
      r.record(OP.STOCK_RECEIPT, {
        productId: pick(products, a),
        qty: 1 + (b % 10),
        ...(a % 2 ? {} : { costPaisa: (b % 50) * 100, paidFrom: b % 3 ? 'cash' : 'mobile' }),
      });
    } else if (kind === 2) {
      r.record(OP.STOCK_LOSS, { productId: pick(products, a), qty: 1 + (b % 3), reason: 'damaged' });
    } else if (kind === 3) {
      // Some sales come from customer orders drawn from a small pool, so phones often turn the
      // same order into a sale concurrently.
      r.record(OP.SALE_RECORD, {
        lines: [{ productId: pick(products, a), qty: 1 + (b % 8), pricePaisa: 100 + (b % 20) * 5, costPaisa: (a % 30) * 5 }],
        ...(b % 3 === 0 ? { orderId: `ORD${a % 3}` } : {}),
        ...(a % 4 === 1 ? { payment: 'mobile' } : {}),
      });
    } else if (kind === 4) {
      r.record(OP.PRODUCT_UPDATE, { productId: pick(products, a), changes: { pricePaisa: 100 + (b % 90) * 10 } });
    } else if (kind === 5) {
      const expenses = Object.keys(r.ledger.expenses ?? {});
      const sales = Object.keys(r.ledger.sales);
      if (b % 4 === 0 && expenses.length > 0) {
        const [deviceId, seq] = pick(expenses, a).split('#');
        r.record(OP.EXPENSE_REVERSE, { expense: { deviceId, seq: Number(seq) } });
      } else if (sales.length > 0) {
        const [deviceId, seq] = pick(sales, a).split('#');
        r.record(OP.SALE_REVERSE, { sale: { deviceId, seq: Number(seq) } });
      }
    } else if (kind === 6) {
      const places = ['owner', 'cash', 'mobile', 'petty'];
      if (b % 3 === 1) r.record(OP.EXPENSE_RECORD, { amountPaisa: 100 + (a % 40) * 50, category: 'transport', paidFrom: ['cash', 'mobile', 'petty'][a % 3] });
      else if (b % 3 === 2 && places[a % 4] !== places[(a + 1 + (b % 3)) % 4]) {
        r.record(OP.MONEY_MOVE, { from: places[a % 4], to: places[(a + 1 + (b % 3)) % 4], amountPaisa: 100 + (b % 30) * 100 });
      } else r.record(OP.PRODUCT_DEACTIVATE, { productId: pick(products, a) });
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

/** Independent oracle for stock computed directly from the set of operations. */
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
  // One sale per order: the smallest key of each order counts; the others give their stock back.
  const winners = new Map();
  for (const [key, op] of sales) {
    const id = op.payload.orderId;
    if (id && (!winners.has(id) || key < winners.get(id))) winners.set(id, key);
  }
  for (const [key, op] of sales) {
    const duplicate = op.payload.orderId && winners.get(op.payload.orderId) !== key;
    if (reversed.has(key) || duplicate) for (const l of op.payload.lines) add(l.productId, l.qty);
  }
  return stock;
}
