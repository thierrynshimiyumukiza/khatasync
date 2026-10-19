// IndexedDB storage for the device (SRS 6.2.1). The object stores match the SRS table.
// Every write that must survive a power cut completes its transaction before the caller continues.

export const DB_NAME = 'khatasync';
export const DB_VERSION = 3; // 2: adds 'photos'; 3: adds 'images' (photos shared with every phone)

const STORES = {
  device: { keyPath: 'id' }, // single record: id = 'self'
  operations: { keyPath: ['deviceId', 'seq'] },
  clock: { keyPath: 'id' }, // single record: id = 'self'
  products: { keyPath: 'productId' },
  stock: { keyPath: 'productId' },
  sales: { keyPath: 'key' },
  syncHistory: { keyPath: 'syncId' },
  pending: { keyPath: ['deviceId', 'seq'] },
  checkpoint: { keyPath: 'id' }, // single record: id = 'self'
  meta: { keyPath: 'id' }, // derived-state clock and settings
  photos: { keyPath: 'productId' }, // version 2 photos (this phone only); moved to 'images' on start
  images: { keyPath: 'id' }, // photos by identifier: { id, dataUrl, uploaded, savedAt }
};

export const STORE_NAMES = Object.keys(STORES);

const req = (r) =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

export function openDb(indexedDB = globalThis.indexedDB, name = DB_NAME) {
  const open = indexedDB.open(name, DB_VERSION);
  open.onupgradeneeded = () => {
    const db = open.result;
    for (const [store, opts] of Object.entries(STORES)) {
      if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, opts);
    }
  };
  return req(open);
}

/** Run `fn(tx)` in one transaction; resolves only when the transaction has committed. */
export function transact(db, stores, mode, fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
    try {
      result = fn(tx);
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

export function getAll(db, store) {
  return transact(db, [store], 'readonly', (tx) => {
    const box = {};
    req(tx.objectStore(store).getAll()).then((v) => (box.value = v));
    return box;
  }).then((box) => box.value);
}

export function get(db, store, key) {
  return transact(db, [store], 'readonly', (tx) => {
    const box = {};
    req(tx.objectStore(store).get(key)).then((v) => (box.value = v));
    return box;
  }).then((box) => box.value);
}

export function count(db, store) {
  return transact(db, [store], 'readonly', (tx) => {
    const box = {};
    req(tx.objectStore(store).count()).then((v) => (box.value = v));
    return box;
  }).then((box) => box.value);
}
