// The app's data layer: a Replica persisted in IndexedDB, plus registration and synchronization.
//
// Write order for a local change:
//   1. build the operation;  2. commit it and the clock to IndexedDB;  3. apply it in memory;
//   4. commit the changed derived records.  Only then is "recorded" shown to the user.
// If the app stops between 2 and 4, the derived state is older than the log; on the next start
// this is detected and the derived state is rebuilt from the log.

import {
  Replica, SyncEngine, OP, opKey, httpTransport, httpRegistration, randomId,
  vectorClock as vc, fingerprint, shopProfile, LEDGER_FORMAT,
} from '@khatasync/core';
import { openDb, transact, getAll, get } from './idb.js';
import { initPhotos, photoPlan, transferPhotos } from './photos.js';

const SELF = 'self';

/** Smaller parts of the ledger, each saved as one record in 'meta' under `set:<name>`. */
const RECORD_SETS = ['orders', 'expenses', 'purchases', 'losses', 'moves'];

/** Which record sets an operation can change. */
function setsOf(op) {
  const p = op.payload;
  if (op.type === OP.SALE_RECORD && p.orderId) return ['orders'];
  if (op.type === OP.EXPENSE_RECORD || op.type === OP.EXPENSE_REVERSE) return ['expenses'];
  if ((op.type === OP.STOCK_RECEIPT && p.costPaisa !== undefined) || (op.type === OP.PRODUCT_CREATE && p.unitCostPaisa !== undefined)) return ['purchases'];
  if (op.type === OP.STOCK_LOSS) return ['losses'];
  if (op.type === OP.MONEY_MOVE) return ['moves'];
  return [];
}

/**
 * Product, stock and sale keys touched by a set of operations, whether the shop profile changed,
 * and which record sets changed.
 */
function touchedKeys(ops, ledger) {
  const products = new Set();
  const sales = new Set();
  const sets = new Set();
  let shop = false;
  for (const op of ops) {
    if (op.type === OP.SHOP_UPDATE) shop = true;
    for (const s of setsOf(op)) sets.add(s);
    const p = op.payload;
    if (p.productId) products.add(p.productId);
    if (op.type === OP.SALE_RECORD) {
      sales.add(opKey(op));
      for (const l of p.lines) products.add(l.productId);
    }
    if (op.type === OP.SALE_RECORD && p.orderId) {
      // Another sale of the same order may have just become a duplicate and given its stock back.
      for (const [key, s] of Object.entries(ledger.sales)) {
        if (s.orderId !== p.orderId) continue;
        sales.add(key);
        for (const l of s.lines) products.add(l.productId);
      }
    }
    if (op.type === OP.SALE_REVERSE) {
      const key = `${p.sale.deviceId}#${p.sale.seq}`;
      sales.add(key);
      for (const l of ledger.sales[key]?.lines ?? []) products.add(l.productId);
    }
  }
  return { products, sales, shop, sets };
}

function clockOfOps(ops) {
  const clock = {};
  for (const op of ops) if (op.seq > vc.get(clock, op.deviceId)) clock[op.deviceId] = op.seq;
  return clock;
}

export class ShopStore {
  constructor({ db, baseUrl, now }) {
    this.db = db;
    this.baseUrl = baseUrl;
    this.now = now;
    this.device = null;
    this.replica = null;
    this.engine = null;
    this.history = [];
    this.serverClock = {};
    this.persisted = new Set(); // keys of operations already in IndexedDB
    this.listeners = new Set();
    this.lastMerge = null;
    this.syncing = false;
    this.serverReachable = null; // result of the last request to the server: true, false or unknown
    this.deviceLabels = {}; // deviceId -> label, cached from the server's device list
  }

  /** Open the database and load everything (works with no network). */
  static async open({ indexedDB = globalThis.indexedDB, dbName, baseUrl = '', now = () => Date.now() } = {}) {
    const db = await openDb(indexedDB, dbName);
    const store = new ShopStore({ db, baseUrl, now });
    await store.#load();
    await initPhotos(store);
    return store;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  #emit() {
    for (const fn of this.listeners) fn(this);
  }

  get registered() {
    return Boolean(this.device?.shopId);
  }

  get settings() {
    return this.device?.settings ?? { autoSync: false };
  }

  async #load() {
    this.device = (await get(this.db, 'device', SELF)) ?? null;
    if (!this.device) {
      // A stable unique identifier, created once at first launch.
      this.device = { id: SELF, deviceId: randomId(16), label: '', shopId: null, shopCode: null, isOwner: false, createdAt: this.now(), settings: { autoSync: false } };
      await transact(this.db, ['device'], 'readwrite', (tx) => tx.objectStore('device').put(this.device));
    }
    const [ops, pending, products, stock, sales, history, checkpoint, derivedMeta, serverMeta, shopMeta] = await Promise.all([
      getAll(this.db, 'operations'),
      getAll(this.db, 'pending'),
      getAll(this.db, 'products'),
      getAll(this.db, 'stock'),
      getAll(this.db, 'sales'),
      getAll(this.db, 'syncHistory'),
      get(this.db, 'checkpoint', SELF),
      get(this.db, 'meta', 'derived'),
      get(this.db, 'meta', 'server'),
      get(this.db, 'meta', 'shop'),
    ]);
    const setRecords = await Promise.all(RECORD_SETS.map((name) => get(this.db, 'meta', `set:${name}`)));
    this.deviceLabels = (await get(this.db, 'meta', 'devices'))?.labels ?? {};
    const clock = clockOfOps(ops); // the log is the source of truth (SRS 6.2.1)
    const strip = (rec, key) => {
      const { [key]: _drop, ...rest } = rec;
      return rest;
    };
    const ledger = {
      products: Object.fromEntries(products.map((p) => [p.productId, p])),
      stock: Object.fromEntries(stock.map((s) => [s.productId, strip(s, 'productId')])),
      sales: Object.fromEntries(sales.map((s) => [s.key, strip(s, 'key')])),
      shop: shopMeta?.shop ?? { fields: {} },
      ...Object.fromEntries(RECORD_SETS.map((name, i) => [name, setRecords[i]?.records ?? {}])),
    };
    this.replica = Replica.restore({
      deviceId: this.device.deviceId,
      now: this.now,
      clock,
      ops,
      pending,
      ledger,
      checkpoint: checkpoint ? { clock: checkpoint.clock, ledger: checkpoint.ledger } : null,
    });
    for (const op of ops) this.persisted.add(opKey(op));
    this.history = history.sort((a, b) => a.startedAt - b.startedAt);
    this.serverClock = serverMeta?.clock ?? {};

    // Derived state older than the log (interrupted write) → rebuild from the log.
    // Derived state saved by an older version of the app → rebuild from the whole log, so the new
    // parts (for example the records the books need) cover everything ever recorded.
    const olderFormat = (derivedMeta?.format ?? 1) !== LEDGER_FORMAT;
    if (!derivedMeta || !vc.equal(derivedMeta.clock, clock) || olderFormat) {
      if (olderFormat && derivedMeta) {
        this.replica.checkpoint = null; // made by the older version; the next sync makes a new one
        await transact(this.db, ['checkpoint'], 'readwrite', (tx) => tx.objectStore('checkpoint').clear());
      }
      this.replica.rebuild();
      await this.#persistAllDerived();
      if (!olderFormat || !derivedMeta || !vc.equal(derivedMeta.clock, clock)) this.rebuiltOnLoad = true;
    }
    this.#makeEngine();
  }

  #makeEngine() {
    if (!this.registered) return;
    const auth = { shopId: this.device.shopId, shopCode: this.device.shopCode, deviceId: this.device.deviceId };
    this.transport = httpTransport(this.baseUrl, auth);
    this.engine = new SyncEngine({ replica: this.replica, transport: this.transport, history: this.history, now: this.now });
  }

  async #saveDevice() {
    await transact(this.db, ['device'], 'readwrite', (tx) => tx.objectStore('device').put(this.device));
  }

  // ------------------------------------------------------------- registration

  async createShop(label) {
    const { shopId, shopCode } = await httpRegistration(this.baseUrl).createShop({ deviceId: this.device.deviceId, label });
    Object.assign(this.device, { label, shopId, shopCode, isOwner: true });
    await this.#saveDevice();
    this.#makeEngine();
    this.#emit();
  }

  async joinShop(shopId, shopCode, label) {
    await httpRegistration(this.baseUrl).joinShop({ shopId, shopCode, deviceId: this.device.deviceId, label });
    Object.assign(this.device, { label, shopId, shopCode, isOwner: false });
    await this.#saveDevice();
    this.#makeEngine();
    this.#emit();
  }

  async setSetting(name, value) {
    this.device.settings = { ...this.settings, [name]: value };
    await this.#saveDevice();
    this.#emit();
  }

  // ------------------------------------------------------------- local changes

  /**
   * Record a change. Resolves only after it is safely stored.
   * Changes are queued and saved one at a time: two quick taps must not both take the same
   * sequence number, or the second would overwrite the first in storage.
   */
  record(type, payload) {
    const run = this.#writeQueue.then(() => this.#recordNow(type, payload));
    this.#writeQueue = run.catch(() => {}); // a failed save must not block the next one
    return run;
  }

  #writeQueue = Promise.resolve();

  async #recordNow(type, payload) {
    const op = this.replica.prepare(type, payload);
    await transact(this.db, ['operations', 'clock'], 'readwrite', (tx) => {
      tx.objectStore('operations').put(op);
      tx.objectStore('clock').put({ id: SELF, entries: vc.merge(this.replica.clock, { [op.deviceId]: op.seq }), updatedAt: this.now() });
    });
    this.persisted.add(opKey(op));
    const report = this.replica.receive([op]);
    if (report.applied !== 1) throw new Error('local operation could not be applied');
    await this.#persistDerived([op]);
    this.#emit();
    return op;
  }

  async #persistDerived(ops) {
    const ledger = this.replica.ledger;
    const { products, sales, shop, sets } = touchedKeys(ops, ledger);
    await transact(this.db, ['products', 'stock', 'sales', 'meta'], 'readwrite', (tx) => {
      if (shop) tx.objectStore('meta').put({ id: 'shop', shop: ledger.shop });
      for (const name of sets) tx.objectStore('meta').put({ id: `set:${name}`, records: ledger[name] ?? {} });
      for (const id of products) {
        if (ledger.products[id]) tx.objectStore('products').put(ledger.products[id]);
        if (ledger.stock[id]) tx.objectStore('stock').put({ productId: id, ...ledger.stock[id] });
      }
      for (const key of sales) if (ledger.sales[key]) tx.objectStore('sales').put({ key, ...ledger.sales[key] });
      tx.objectStore('meta').put({ id: 'derived', clock: { ...this.replica.clock }, format: LEDGER_FORMAT });
    });
  }

  async #persistAllDerived() {
    const ledger = this.replica.ledger;
    await transact(this.db, ['products', 'stock', 'sales', 'meta'], 'readwrite', (tx) => {
      for (const s of ['products', 'stock', 'sales']) tx.objectStore(s).clear();
      for (const p of Object.values(ledger.products)) tx.objectStore('products').put(p);
      for (const [productId, s] of Object.entries(ledger.stock)) tx.objectStore('stock').put({ productId, ...s });
      for (const [key, s] of Object.entries(ledger.sales)) tx.objectStore('sales').put({ key, ...s });
      tx.objectStore('meta').put({ id: 'shop', shop: ledger.shop });
      for (const name of RECORD_SETS) tx.objectStore('meta').put({ id: `set:${name}`, records: ledger[name] ?? {} });
      tx.objectStore('meta').put({ id: 'derived', clock: { ...this.replica.clock }, format: LEDGER_FORMAT });
    });
  }

  // ------------------------------------------------------------- synchronization

  /** What a synchronization would cost. Requires a connection. */
  async plan() {
    if (!this.engine) throw new Error('This device is not registered to a shop yet.');
    const plan = await this.#reach(() => this.engine.plan());
    return { ...plan, photos: photoPlan(this) };
  }

  /** Whether photos from other phones may be downloaded now (setting: always, Wi-Fi only, never). */
  get canDownloadPhotos() {
    const mode = this.settings.photoDownload ?? 'always';
    if (mode === 'never') return false;
    if (mode === 'always') return true;
    // Wi-Fi only. Browsers that do not report the connection type (most computers) count as Wi-Fi.
    const type = globalThis.navigator?.connection?.type;
    return !type || type === 'wifi' || type === 'ethernet';
  }

  /** Ask the server if it is reachable (a few bytes). Never throws. */
  async checkServer() {
    try {
      const res = await fetch(`${this.baseUrl}/api/health`, { cache: 'no-store', headers: { 'ngrok-skip-browser-warning': '1' } });
      this.serverReachable = res.ok;
    } catch {
      this.serverReachable = false;
    }
    this.#emit();
    return this.serverReachable;
  }

  /** Remember whether the server answered, so the UI does not claim it is reachable when it is not. */
  async #reach(fn) {
    try {
      const result = await fn();
      this.serverReachable = true;
      return result;
    } catch (error) {
      if (!error?.status) this.serverReachable = false; // network failure, not an HTTP error
      this.#emit();
      throw error;
    }
  }

  /** Run a synchronization the user confirmed (or an automatic sync). */
  async sync(plan) {
    if (!this.engine) throw new Error('This device is not registered to a shop yet.');
    if (this.syncing) throw new Error('A synchronization is already running.');
    this.syncing = true;
    this.#emit();
    let entry;
    try {
      entry = await this.#reach(() => this.engine.sync(plan));
      // Photos travel after the entries, so a slow photo never holds up a sale.
      try {
        Object.assign(entry, await transferPhotos(this));
      } catch (error) {
        entry.photoError = String(error?.message ?? error);
      }
      this.serverClock = vc.merge(plan?.serverClock ?? {}, vc.merge(this.serverClock, this.replica.clock));
      this.lastMerge = entry.merge;
    } catch (error) {
      entry = error.syncEntry;
      throw error;
    } finally {
      this.syncing = false;
      await this.#persistAfterSync(entry);
      this.#emit();
    }
    return entry;
  }

  // Received operations are written in one transaction, after they were fully received,
  // validated and applied in memory.
  async #persistAfterSync(entry) {
    const newOps = [...this.replica.log.values()].filter((op) => !this.persisted.has(opKey(op)));
    await transact(
      this.db,
      ['operations', 'clock', 'pending', 'syncHistory', 'checkpoint', 'meta'],
      'readwrite',
      (tx) => {
        for (const op of newOps) tx.objectStore('operations').put(op);
        tx.objectStore('clock').put({ id: SELF, entries: { ...this.replica.clock }, updatedAt: this.now() });
        tx.objectStore('pending').clear();
        for (const op of this.replica.pending.values()) tx.objectStore('pending').put(op);
        if (entry) tx.objectStore('syncHistory').put(entry);
        if (this.replica.checkpoint) tx.objectStore('checkpoint').put({ id: SELF, ...this.replica.checkpoint, createdAt: this.now() });
        tx.objectStore('meta').put({ id: 'server', clock: this.serverClock });
      },
    );
    for (const op of newOps) this.persisted.add(opKey(op));
    if (newOps.length > 0) await this.#persistDerived(newOps);
  }

  // ------------------------------------------------------------- views used by the UI

  /** Operations recorded here that the server has not accepted yet. */
  get unsyncedCount() {
    const self = this.device.deviceId;
    return Math.max(0, vc.get(this.replica.clock, self) - vc.get(this.serverClock, self));
  }

  /** Time of the last successful synchronization. */
  get lastSuccessfulSync() {
    return [...this.history].reverse().find((h) => h.result === 'ok')?.startedAt ?? null;
  }

  /** List the shop's phones. Also caches device labels so sales can show which phone recorded them offline. */
  async listDevices() {
    const devices = await this.transport.listDevices();
    for (const d of devices) this.deviceLabels[d.deviceId] = d.label;
    await transact(this.db, ['meta'], 'readwrite', (tx) => tx.objectStore('meta').put({ id: 'devices', labels: this.deviceLabels }));
    return devices;
  }

  async removeDevice(deviceId) {
    return this.transport.removeDevice(deviceId);
  }

  /** Put the customer catalogue (with photos) online; owner phone only. Remembers its public id. */
  async publishCatalogue(catalogue) {
    if (!this.transport) throw new Error('This device is not registered to a shop yet.');
    const result = await this.#reach(() => this.transport.putCatalogue(catalogue));
    await this.setSetting('catalogueId', result.publicId);
    return result;
  }

  /** Rebuild derived state from the log on request. */
  async rebuild() {
    this.replica.rebuild();
    await this.#persistAllDerived();
    this.#emit();
  }

  /** The operation log and derived summaries as a file. */
  exportData() {
    return {
      exportedAt: new Date(this.now()).toISOString(),
      device: { deviceId: this.device.deviceId, label: this.device.label, shopId: this.device.shopId },
      shop: shopProfile(this.replica.ledger),
      clock: this.replica.clock,
      ledgerFingerprint: fingerprint(this.replica.ledger),
      operations: [...this.replica.log.values()],
    };
  }

  /** Stored operations and storage used. */
  async storageInfo() {
    const estimate = (await globalThis.navigator?.storage?.estimate?.()) ?? {};
    return { operations: this.replica.log.size, usageBytes: estimate.usage ?? null, quotaBytes: estimate.quota ?? null };
  }
}
