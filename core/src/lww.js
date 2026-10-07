// Naive last-write-wins synchronization: the baseline KhataSync is evaluated against (FR61).
//
// As specified in FR61, records are replicated as whole values:
//  - each product's details are one record,
//  - each product's stock is one record holding an absolute quantity,
//  - the shop's list of sales is one record.
// When two versions of a record meet, the one with the later device timestamp replaces the
// other (ties broken by device identifier). This is how many simple sync tools behave, and it
// silently discards concurrent changes.
//
// Local actions use the same operation format as the CRDT replica, so both modes receive
// identical inputs in the evaluation (FR62).

import { createOperation, opKey, refKey, OP } from './operation.js';

const newer = (a, b) => !b || a.ts > b.ts || (a.ts === b.ts && a.by > b.by);

export class LwwReplica {
  constructor({ deviceId, now = () => Date.now() }) {
    this.deviceId = deviceId;
    this.now = now;
    this.clock = {}; // only used to number this device's own operations
    this.records = { products: {}, stock: {}, sales: null };
  }

  record(type, payload) {
    const { op, clock } = createOperation({
      deviceId: this.deviceId,
      clock: this.clock,
      type,
      payload,
      deviceTime: this.now(),
    });
    this.clock = clock;
    this.#applyLocal(op);
    return op;
  }

  #stamp(value) {
    return { value, ts: this.now(), by: this.deviceId };
  }

  #stockQty(productId) {
    return this.records.stock[productId]?.value ?? 0;
  }

  #setStock(productId, qty) {
    this.records.stock[productId] = this.#stamp(qty);
  }

  #salesList() {
    return this.records.sales?.value ?? [];
  }

  #applyLocal(op) {
    const p = op.payload;
    const r = this.records;
    switch (op.type) {
      case OP.PRODUCT_CREATE:
        r.products[p.productId] = this.#stamp({ name: p.name, unit: p.unit, pricePaisa: p.pricePaisa, active: true });
        this.#setStock(p.productId, p.openingQty);
        break;
      case OP.PRODUCT_UPDATE: {
        const current = r.products[p.productId]?.value;
        if (current) r.products[p.productId] = this.#stamp({ ...current, ...p.changes });
        break;
      }
      case OP.PRODUCT_DEACTIVATE: {
        const current = r.products[p.productId]?.value;
        if (current) r.products[p.productId] = this.#stamp({ ...current, active: false });
        break;
      }
      case OP.STOCK_RECEIPT:
        this.#setStock(p.productId, this.#stockQty(p.productId) + p.qty);
        break;
      case OP.STOCK_LOSS:
        this.#setStock(p.productId, this.#stockQty(p.productId) - p.qty);
        break;
      case OP.SALE_RECORD:
        for (const l of p.lines) this.#setStock(l.productId, this.#stockQty(l.productId) - l.qty);
        r.sales = this.#stamp([
          ...this.#salesList(),
          { key: opKey(op), lines: p.lines, totalPaisa: p.totalPaisa, deviceTime: op.deviceTime, reversedBy: null },
        ]);
        break;
      case OP.SALE_REVERSE: {
        const key = refKey(p.sale);
        const list = this.#salesList();
        const sale = list.find((s) => s.key === key);
        if (!sale || sale.reversedBy) break;
        for (const l of sale.lines) this.#setStock(l.productId, this.#stockQty(l.productId) + l.qty);
        r.sales = this.#stamp(list.map((s) => (s.key === key ? { ...s, reversedBy: opKey(op) } : s)));
        break;
      }
    }
  }

  /** Records as sent to the server (whole values). */
  exportRecords() {
    return structuredClone(this.records);
  }

  /** Merge remote records into this replica: for each record the later timestamp wins. */
  mergeRecords(remote) {
    this.records = mergeRecordSets(this.records, remote);
  }

  stockOf(productId) {
    return this.#stockQty(productId);
  }

  saleKeys() {
    return this.#salesList().map((s) => s.key);
  }
}

export function mergeRecordSets(local, remote) {
  const out = structuredClone(local);
  for (const kind of ['products', 'stock']) {
    for (const [id, rec] of Object.entries(remote[kind])) {
      if (newer(rec, out[kind][id])) out[kind][id] = structuredClone(rec);
    }
  }
  if (remote.sales && newer(remote.sales, out.sales)) out.sales = structuredClone(remote.sales);
  return out;
}

/** In-memory LWW server: keeps the latest version of each record. */
export class LwwRelay {
  constructor() {
    this.records = { products: {}, stock: {}, sales: null };
  }
  push(records) {
    this.records = mergeRecordSets(this.records, records);
  }
  pull() {
    return structuredClone(this.records);
  }
}

/** One LWW synchronization: push local records, then take the server's newer records. */
export function syncLww(replica, relay) {
  relay.push(replica.exportRecords());
  replica.mergeRecords(relay.pull());
}
