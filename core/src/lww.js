// Last-write-wins synchronization: the baselines KhataSync is evaluated against (FR61).
//
// Two variants, both replicating whole records where the later device timestamp wins
// (ties broken by device identifier):
//
//  - 'list' (FR61 as specified): each product's details are one record, each product's stock
//    is one record holding an absolute quantity, and the shop's list of sales is one record.
//    This is how a naive sync tool treats an app's data.
//  - 'doc' (stronger baseline): as above, but every sale is its own record, the way a
//    document database stores it. Concurrent sales are no longer overwritten; stock, held as
//    an absolute number, still is.
//
// Local actions use the same operation format as the CRDT replica, so every mode receives
// identical inputs in the evaluation (FR62).

import { createOperation, opKey, refKey, OP } from './operation.js';

const newer = (a, b) => !b || a.ts > b.ts || (a.ts === b.ts && a.by > b.by);

const emptyRecords = () => ({ products: {}, stock: {}, sales: null, saleDocs: {} });

export class LwwReplica {
  /**
   * @param {object} opts
   * @param {string} opts.deviceId
   * @param {() => number} [opts.now]
   * @param {'list'|'doc'} [opts.variant]
   */
  constructor({ deviceId, now = () => Date.now(), variant = 'list' }) {
    this.deviceId = deviceId;
    this.now = now;
    this.variant = variant;
    this.clock = {}; // only used to number this device's own operations
    this.records = emptyRecords();
    this.dirty = new Set(); // records changed locally since the last push: 'kind/id'
    this.pulledVersion = 0; // server version already pulled (delta sync)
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
    this.dirty.add(`stock/${productId}`);
  }

  #sales() {
    if (this.variant === 'doc') return Object.values(this.records.saleDocs).map((d) => d.value);
    return this.records.sales?.value ?? [];
  }

  #putSale(sale) {
    if (this.variant === 'doc') {
      this.records.saleDocs[sale.key] = this.#stamp(sale);
      this.dirty.add(`saleDocs/${sale.key}`);
      return;
    }
    this.dirty.add('sales');
    const list = this.#sales();
    const exists = list.some((s) => s.key === sale.key);
    this.records.sales = this.#stamp(exists ? list.map((s) => (s.key === sale.key ? sale : s)) : [...list, sale]);
  }

  #applyLocal(op) {
    const p = op.payload;
    const r = this.records;
    switch (op.type) {
      case OP.PRODUCT_CREATE:
        r.products[p.productId] = this.#stamp({ name: p.name, unit: p.unit, pricePaisa: p.pricePaisa, active: true });
        this.dirty.add(`products/${p.productId}`);
        this.#setStock(p.productId, p.openingQty);
        break;
      case OP.PRODUCT_UPDATE: {
        const current = r.products[p.productId]?.value;
        if (current) r.products[p.productId] = this.#stamp({ ...current, ...p.changes });
        this.dirty.add(`products/${p.productId}`);
        break;
      }
      case OP.PRODUCT_DEACTIVATE: {
        const current = r.products[p.productId]?.value;
        if (current) r.products[p.productId] = this.#stamp({ ...current, active: false });
        this.dirty.add(`products/${p.productId}`);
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
        this.#putSale({ key: opKey(op), lines: p.lines, totalPaisa: p.totalPaisa, deviceTime: op.deviceTime, reversedBy: null });
        break;
      case OP.SALE_REVERSE: {
        const sale = this.#sales().find((s) => s.key === refKey(p.sale));
        if (!sale || sale.reversedBy) break;
        for (const l of sale.lines) this.#setStock(l.productId, this.#stockQty(l.productId) + l.qty);
        this.#putSale({ ...sale, reversedBy: opKey(op) });
        break;
      }
    }
  }

  /** All records (used to compare final states). */
  exportRecords() {
    return structuredClone(this.records);
  }

  /** Only the records changed since the last push (delta sync, like a real document store). */
  takeDirty() {
    const out = { products: {}, stock: {}, sales: null, saleDocs: {} };
    for (const key of this.dirty) {
      if (key === 'sales') out.sales = structuredClone(this.records.sales);
      else {
        const [kind, id] = key.split('/');
        out[kind][id] = structuredClone(this.records[kind][id]);
      }
    }
    this.dirty.clear();
    return out;
  }

  /** Merge remote records into this replica: for each record the later timestamp wins. */
  mergeRecords(remote) {
    this.records = mergeRecordSets(this.records, remote);
  }

  stockOf(productId) {
    return this.#stockQty(productId);
  }

  saleKeys() {
    return this.#sales().map((s) => s.key).sort();
  }
}

export function mergeRecordSets(local, remote) {
  const out = structuredClone(local);
  for (const kind of ['products', 'stock', 'saleDocs']) {
    for (const [id, rec] of Object.entries(remote[kind] ?? {})) {
      if (newer(rec, out[kind][id])) out[kind][id] = structuredClone(rec);
    }
  }
  if (remote.sales && newer(remote.sales, out.sales)) out.sales = structuredClone(remote.sales);
  return out;
}

/** In-memory LWW server: keeps the latest version of each record, with a change counter. */
export class LwwRelay {
  constructor() {
    this.records = emptyRecords();
    this.version = 0;
    this.versions = new Map(); // 'kind/id' -> version at which the record last changed
  }

  /**
   * Store records that are newer than the server's copy. For records that lose, the server's
   * winning copy is returned so the device can replace its own (as real document stores do).
   */
  push(records) {
    const conflicts = { products: {}, stock: {}, sales: null, saleDocs: {} };
    const accept = (key, rec, current, put) => {
      if (!rec) return;
      if (newer(rec, current)) {
        put(structuredClone(rec));
        this.versions.set(key, ++this.version);
      } else if (key === 'sales') conflicts.sales = structuredClone(current);
      else {
        const [kind, id] = key.split('/');
        conflicts[kind][id] = structuredClone(current);
      }
    };
    for (const kind of ['products', 'stock', 'saleDocs']) {
      for (const [id, rec] of Object.entries(records[kind] ?? {})) {
        accept(`${kind}/${id}`, rec, this.records[kind][id], (v) => (this.records[kind][id] = v));
      }
    }
    accept('sales', records.sales, this.records.sales, (v) => (this.records.sales = v));
    return { conflicts };
  }

  /** Records changed after `since`, and the current version. */
  pull(since = 0) {
    const out = { products: {}, stock: {}, sales: null, saleDocs: {} };
    for (const [key, v] of this.versions) {
      if (v <= since) continue;
      if (key === 'sales') out.sales = structuredClone(this.records.sales);
      else {
        const [kind, id] = key.split('/');
        out[kind][id] = structuredClone(this.records[kind][id]);
      }
    }
    return { records: out, version: this.version };
  }
}

/** One LWW synchronization: push changed records, then pull records changed since last time. */
export function syncLww(replica, relay) {
  const sent = replica.takeDirty();
  const { conflicts } = relay.push(sent);
  replica.mergeRecords(conflicts);
  const { records, version } = relay.pull(replica.pulledVersion);
  replica.mergeRecords(records);
  replica.pulledVersion = version;
  return { sent, received: mergeRecordSets(conflicts, records) };
}
