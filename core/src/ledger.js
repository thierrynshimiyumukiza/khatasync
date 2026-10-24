// The ledger: derived state built by applying operations.
//
// Design (see docs/decisions/0002-op-based-crdt.md):
//  - Sales are a grow-only set keyed by operation identity. A sale is never removed;
//    a reversal only marks it.
//  - Stock is never stored as one replicated number. Per product we keep monotone
//    counters keyed by device: `inc` (opening stock, receipts), `dec` (sales, losses) and
//    `ret` (quantities returned by reversals, keyed by the device of the reversed sale).
//    quantity = sum(inc) - sum(dec) + sum(ret).
//  - Purchase cost is two more monotone counters per product (units bought with a known cost,
//    and what they cost), so the average cost is the same whatever order deliveries arrive in.
//    A sale line stores the cost its phone knew, so the sale's profit never changes later.
//  - A sale made from a customer order carries the order number. If two phones turn the same
//    order into a sale while offline, the sale with the smallest key counts; the others are
//    marked duplicate and their stock is returned, the same on every phone (decision 0008).
//  - Expenses are a grow-only set like sales; a reversal only marks one.
//  - Editable product fields and shop profile fields are registers holding (value, clock,
//    deviceId). A causally later write wins; concurrent writes are ordered by device identifier.
//
// Every operation's effect is deterministic and commutes with the effect of any concurrent
// operation, and the Replica applies each operation exactly once in causal order.
// Therefore every replica that has applied the same set of operations holds an identical
// ledger, whatever order the operations arrived in.
//
// The state is a plain JSON-serializable object so it can be checkpointed.

import * as vc from './vectorClock.js';
import { OP, opKey, refKey } from './operation.js';

/**
 * Shape of the derived state. Phones compare it with the version they saved; a newer shape means
 * the derived state is rebuilt from the operation log on start (the log never changes).
 */
export const LEDGER_FORMAT = 2;

export function emptyLedger() {
  return { products: {}, stock: {}, sales: {}, shop: { fields: {} }, orders: {}, expenses: {}, purchases: {}, losses: {}, moves: {} };
}

/** Grow-only record sets, kept for the books: deliveries with a cost, stock losses, money moved. */
function recordIn(ledger, set, op, record) {
  (ledger[set] ??= {})[opKey(op)] = { deviceId: op.deviceId, deviceTime: op.deviceTime, ...record };
}

/** A sale counts in totals and stock unless it was reversed or duplicates another sale of its order. */
export function isCounted(sale) {
  return sale.reversedBy === null && !sale.duplicate;
}

const sum = (counter = {}) => Object.values(counter).reduce((a, b) => a + b, 0);

function addTo(counter, deviceId, n) {
  counter[deviceId] = (counter[deviceId] ?? 0) + n;
}

function stockEntry(ledger, productId) {
  return (ledger.stock[productId] ??= { inc: {}, dec: {}, ret: {} });
}

// Cost counters are added only when a cost is known, so ledgers without costs are unchanged.
function addCost(ledger, productId, deviceId, qty, paisa) {
  const s = stockEntry(ledger, productId);
  addTo((s.costQty ??= {}), deviceId, qty);
  addTo((s.costPaisa ??= {}), deviceId, paisa);
}

/** Return a counted sale's stock (it was just reversed or found to duplicate its order). */
function returnStock(ledger, sale) {
  for (const line of sale.lines) addTo(stockEntry(ledger, line.productId).ret, sale.deviceId, line.qty);
  return [...new Set(sale.lines.map((l) => l.productId))];
}

/**
 * One sale per order. The sale with the smallest key wins and every other sale of the order is
 * marked duplicate. The winner depends only on the set of sales, never on arrival order, and a
 * sale that loses never wins again (the set only grows), so its stock is returned exactly once.
 */
function settleOrder(ledger, orderId, key) {
  const orders = (ledger.orders ??= {});
  const current = orders[orderId];
  if (current === undefined) {
    orders[orderId] = key;
    return [];
  }
  const [winner, loser] = key < current ? [key, current] : [current, key];
  orders[orderId] = winner;
  const sale = ledger.sales[loser];
  if (sale.duplicate) return [];
  const wasCounted = isCounted(sale);
  sale.duplicate = true;
  return wasCounted ? returnStock(ledger, sale) : [];
}

/**
 * Does a write by `op` replace the register `current`?
 *
 * Writes are ordered by (sum of vector clock entries, device identifier). If a happened before
 * b then sum(a) < sum(b), so a causally later write always wins. Unlike "causal order, else
 * device id", this is a total order, so the result does not depend on arrival order even with
 * three or more concurrent writers (see docs/decisions/0003-register-total-order.md).
 */
export function writeWins(op, current) {
  if (!current) return true;
  const a = vc.sum(op.clock);
  const b = vc.sum(current.clock);
  if (a !== b) return a > b;
  return op.deviceId > current.deviceId;
}

function setField(product, field, value, op) {
  const current = product.fields[field];
  if (writeWins(op, current)) {
    product.fields[field] = { value, clock: op.clock, deviceId: op.deviceId };
  }
}

/**
 * Apply one operation to the ledger in place.
 * Returns the identifiers of products whose stock changed (shown in the merge report).
 */
export function applyOperation(ledger, op) {
  const p = op.payload;
  switch (op.type) {
    case OP.PRODUCT_CREATE: {
      const product = (ledger.products[p.productId] ??= {
        productId: p.productId,
        createdBy: opKey(op),
        fields: {},
      });
      setField(product, 'name', p.name, op);
      setField(product, 'unit', p.unit, op);
      setField(product, 'pricePaisa', p.pricePaisa, op);
      setField(product, 'active', true, op);
      if (p.photo) setField(product, 'photo', p.photo, op);
      if (p.openingQty > 0) {
        addTo(stockEntry(ledger, p.productId).inc, op.deviceId, p.openingQty);
        if (p.unitCostPaisa !== undefined) {
          addCost(ledger, p.productId, op.deviceId, p.openingQty, p.openingQty * p.unitCostPaisa);
          // Goods the shop already had: the owner's capital, not a purchase paid today.
          recordIn(ledger, 'purchases', op, { productId: p.productId, qty: p.openingQty, costPaisa: p.openingQty * p.unitCostPaisa, paidFrom: 'owner' });
        }
        return [p.productId];
      }
      stockEntry(ledger, p.productId);
      return [];
    }
    case OP.PRODUCT_UPDATE: {
      const product = ledger.products[p.productId];
      if (!product) return []; // cannot happen under causal delivery; ignored the same way everywhere
      for (const [field, value] of Object.entries(p.changes)) setField(product, field, value, op);
      return [];
    }
    case OP.PRODUCT_DEACTIVATE: {
      const product = ledger.products[p.productId];
      if (product) setField(product, 'active', false, op);
      return [];
    }
    case OP.STOCK_RECEIPT:
      addTo(stockEntry(ledger, p.productId).inc, op.deviceId, p.qty);
      if (p.costPaisa !== undefined) {
        addCost(ledger, p.productId, op.deviceId, p.qty, p.costPaisa);
        recordIn(ledger, 'purchases', op, { productId: p.productId, qty: p.qty, costPaisa: p.costPaisa, paidFrom: p.paidFrom ?? 'cash' });
      }
      return [p.productId];
    case OP.STOCK_LOSS:
      addTo(stockEntry(ledger, p.productId).dec, op.deviceId, p.qty);
      recordIn(ledger, 'losses', op, { productId: p.productId, qty: p.qty, reason: p.reason });
      return [p.productId];
    case OP.SALE_RECORD: {
      const key = opKey(op);
      ledger.sales[key] = {
        deviceId: op.deviceId,
        seq: op.seq,
        lines: p.lines,
        totalPaisa: p.totalPaisa,
        deviceTime: op.deviceTime,
        reversedBy: null,
        ...(p.orderId ? { orderId: p.orderId, customer: p.customer ?? null, duplicate: false } : {}),
        ...(p.payment ? { payment: p.payment } : {}),
      };
      for (const line of p.lines) addTo(stockEntry(ledger, line.productId).dec, op.deviceId, line.qty);
      const returned = p.orderId ? settleOrder(ledger, p.orderId, key) : [];
      return [...new Set([...p.lines.map((l) => l.productId), ...returned])];
    }
    case OP.SALE_REVERSE: {
      const sale = ledger.sales[refKey(p.sale)];
      if (!sale) return []; // reference to something that is not a sale: ignored everywhere
      const key = opKey(op);
      if (sale.reversedBy !== null) {
        // Concurrent reversals of the same sale: keep the smallest key (and its time), return stock only once.
        if (key < sale.reversedBy) Object.assign(sale, { reversedBy: key, reversedAt: op.deviceTime });
        return [];
      }
      Object.assign(sale, { reversedBy: key, reversedAt: op.deviceTime });
      return sale.duplicate ? [] : returnStock(ledger, sale); // a duplicate's stock was already returned
    }
    case OP.EXPENSE_RECORD:
      (ledger.expenses ??= {})[opKey(op)] = {
        deviceId: op.deviceId,
        seq: op.seq,
        amountPaisa: p.amountPaisa,
        category: p.category,
        note: p.note ?? '',
        deviceTime: op.deviceTime,
        reversedBy: null,
        paidFrom: p.paidFrom ?? 'cash',
      };
      return [];
    case OP.MONEY_MOVE:
      recordIn(ledger, 'moves', op, { from: p.from, to: p.to, amountPaisa: p.amountPaisa, note: p.note ?? '' });
      return [];
    case OP.EXPENSE_REVERSE: {
      const expense = ledger.expenses?.[refKey(p.expense)];
      if (!expense) return [];
      const key = opKey(op);
      if (expense.reversedBy === null || key < expense.reversedBy) expense.reversedBy = key;
      return [];
    }
    case OP.SHOP_UPDATE: {
      const shop = (ledger.shop ??= { fields: {} }); // ledgers saved before profiles existed have none
      for (const [field, value] of Object.entries(p.changes)) setField(shop, field, value, op);
      return [];
    }
    default:
      throw new Error(`Unknown operation type ${op.type}`);
  }
}

// ---------------------------------------------------------------- views

/** Derived stock quantity. */
export function stockOf(ledger, productId) {
  const s = ledger.stock[productId];
  if (!s) return 0;
  return sum(s.inc) - sum(s.dec) + sum(s.ret);
}

function fieldValues(product) {
  const out = {};
  for (const [k, reg] of Object.entries(product.fields)) out[k] = reg.value;
  return out;
}

/** Products with their current derived stock. */
export function listProducts(ledger, { includeInactive = false } = {}) {
  return Object.values(ledger.products)
    .map((product) => {
      const qty = stockOf(ledger, product.productId);
      return { productId: product.productId, ...fieldValues(product), qty, oversold: qty < 0 };
    })
    .filter((p) => includeInactive || p.active)
    .sort((a, b) => a.name.localeCompare(b.name) || a.productId.localeCompare(b.productId));
}

/** The shop profile: shop name, owner, contact details, logo and owner photo. */
export function shopProfile(ledger) {
  return ledger.shop ? fieldValues(ledger.shop) : {};
}

/** Identifiers of every photo the ledger refers to (product photos, logo, owner photo). */
export function photoRefs(ledger) {
  const refs = new Set();
  for (const product of Object.values(ledger.products)) if (product.fields.photo?.value) refs.add(product.fields.photo.value);
  const shop = shopProfile(ledger);
  if (shop.logo) refs.add(shop.logo);
  if (shop.ownerPhoto) refs.add(shop.ownerPhoto);
  return refs;
}

/** Products whose derived stock is below zero. */
export function oversoldProducts(ledger) {
  return listProducts(ledger, { includeInactive: true })
    .filter((p) => p.qty < 0)
    .map((p) => ({ productId: p.productId, name: p.name, qty: p.qty, oversoldBy: -p.qty }));
}

/** Average purchase cost of one unit, in paisa, or null when no cost was recorded. */
export function averageCost(ledger, productId) {
  const s = ledger.stock[productId];
  const qty = sum(s?.costQty);
  return qty > 0 ? Math.round(sum(s.costPaisa) / qty) : null;
}

/** Expenses whose device time falls in [from, to). Reversed expenses are excluded from totals. */
export function expensesBetween(ledger, from, to) {
  const expenses = Object.entries(ledger.expenses ?? {})
    .filter(([, e]) => e.deviceTime >= from && e.deviceTime < to)
    .map(([key, e]) => ({ key, ...e }))
    .sort((a, b) => a.deviceTime - b.deviceTime || a.key.localeCompare(b.key));
  const counted = expenses.filter((e) => e.reversedBy === null);
  const byCategory = {};
  for (const e of counted) byCategory[e.category] = (byCategory[e.category] ?? 0) + e.amountPaisa;
  return { expenses, totalPaisa: counted.reduce((a, e) => a + e.amountPaisa, 0), byCategory };
}

/** Sales whose device time falls in [from, to). Reversed and duplicate sales are excluded from totals. */
export function salesBetween(ledger, from, to) {
  const sales = Object.entries(ledger.sales)
    .filter(([, s]) => s.deviceTime >= from && s.deviceTime < to)
    .map(([key, s]) => ({ key, ...s }))
    .sort((a, b) => a.deviceTime - b.deviceTime || a.key.localeCompare(b.key));
  const counted = sales.filter(isCounted);
  const qtyByProduct = {};
  for (const s of counted) for (const l of s.lines) qtyByProduct[l.productId] = (qtyByProduct[l.productId] ?? 0) + l.qty;
  return {
    sales,
    count: counted.length,
    totalPaisa: counted.reduce((a, s) => a + s.totalPaisa, 0),
    qtyByProduct,
  };
}

/**
 * Canonical JSON of the whole ledger with sorted keys. Two replicas have converged
 * exactly when their fingerprints are equal.
 */
export function fingerprint(ledger) {
  return JSON.stringify(ledger, (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : value,
  );
}

export function cloneLedger(ledger) {
  return structuredClone(ledger);
}
