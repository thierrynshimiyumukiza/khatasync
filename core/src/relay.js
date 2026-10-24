// Reference implementation of the synchronization server's behaviour, held in memory.
// The Express/SQLite server implements the same contract and is checked by the same tests.
// The relay stores and forwards operations; it never merges or reorders them.

import * as vc from './vectorClock.js';
import { validateOperation, opKey, PHOTO_ID_PATTERN } from './operation.js';
import { wireSize } from './wire.js';

export class RelayError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Random identifiers; crypto.getRandomValues exists in Node and browsers. */
export function randomId(length = 20) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export function randomShopCode() {
  const bytes = crypto.getRandomValues(new Uint32Array(1));
  return String(bytes[0] % 1_000_000).padStart(6, '0');
}

/** Largest photo the server keeps, as a data URL. Phones send 192 px thumbnails of about 15 KB. */
export const MAX_PHOTO_CHARS = 80_000;

/**
 * Check an uploaded photo. Photos live beside the operation log, never in it: an operation only
 * carries the photo's identifier, and the image itself is stored once and never changes.
 */
export function checkPhoto(photoId, data) {
  if (typeof photoId !== 'string' || !PHOTO_ID_PATTERN.test(photoId)) throw new RelayError(400, 'photo id is missing or invalid');
  if (typeof data !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data)) {
    throw new RelayError(400, 'photo must be a JPEG, PNG or WebP data URL');
  }
  if (data.length > MAX_PHOTO_CHARS) throw new RelayError(413, 'photo is too large');
}

/** Largest published catalogue, as JSON characters (photos included). */
export const MAX_CATALOGUE_CHARS = 4_000_000;

/**
 * Check a catalogue the owner publishes for customers: shop name, WhatsApp number, and products
 * with name, unit, price and an optional photo. It is public, so nothing else may be in it.
 */
export function checkCatalogue(c) {
  const bad = (msg) => new RelayError(400, `catalogue: ${msg}`);
  if (c === null || typeof c !== 'object' || Array.isArray(c)) throw bad('must be an object');
  const text = (v, max) => typeof v === 'string' && v.trim() !== '' && v.length <= max;
  const image = (v) => v === undefined || v === null || (typeof v === 'string' && v.length <= MAX_PHOTO_CHARS && /^data:image\/(jpeg|png|webp);base64,/.test(v));
  if (!text(c.shop, 60)) throw bad('shop name');
  if (!(typeof c.wa === 'string' && /^\d{8,15}$/.test(c.wa))) throw bad('WhatsApp number');
  if (!image(c.logo)) throw bad('logo');
  if (!Array.isArray(c.products) || c.products.length > 500) throw bad('products');
  for (const p of c.products) {
    if (!(typeof p?.i === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(p.i))) throw bad('product id');
    if (!text(p.n, 80) || !text(p.u, 30)) throw bad('product name or unit');
    if (!(Number.isSafeInteger(p.p) && p.p >= 0)) throw bad('product price');
    if (!image(p.img)) throw bad('product photo');
  }
  const allowed = new Set(['shop', 'wa', 'logo', 'products', 'note']);
  if (Object.keys(c).some((k) => !allowed.has(k))) throw bad('unknown field');
  if (c.note !== undefined && !(typeof c.note === 'string' && c.note.length <= 120)) throw bad('note');
  const json = JSON.stringify(c);
  if (json.length > MAX_CATALOGUE_CHARS) throw new RelayError(413, 'catalogue is too large');
  return json;
}

/**
 * Accept a pushed batch into a store, keeping each device's sequence gap-free.
 * Shared by the memory relay and the SQLite server so both behave identically.
 * @param {(deviceId:string) => number} highestSeq
 * @param {(op:object) => void} insert
 */
export function acceptBatch(ops, highestSeq, insert) {
  const result = { accepted: 0, duplicates: 0, rejected: [] };
  const sorted = [...ops].sort((a, b) =>
    a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : a.seq - b.seq,
  );
  const next = new Map();
  for (const op of sorted) {
    const check = validateOperation(op);
    if (!check.ok) {
      result.rejected.push({ key: op && op.deviceId ? opKey(op) : null, error: check.error });
      continue;
    }
    const top = next.get(op.deviceId) ?? highestSeq(op.deviceId);
    if (op.seq <= top) {
      result.duplicates += 1; // A repeated push is a no-op
    } else if (op.seq === top + 1) {
      insert(op);
      next.set(op.deviceId, op.seq);
      result.accepted += 1;
    } else {
      result.rejected.push({ key: opKey(op), error: 'gap in sequence numbers' });
    }
  }
  return result;
}

export class MemoryRelay {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.shops = new Map(); // shopId -> { shopCode, ownerDeviceId, devices: Map, ops: Map, clock }
    this.syncLog = [];
  }

  #auth({ shopId, shopCode, deviceId }) {
    const shop = this.shops.get(shopId);
    if (!shop || shop.shopCode !== shopCode) throw new RelayError(401, 'unknown shop or wrong shop code');
    const device = shop.devices.get(deviceId);
    if (!device || device.removed) throw new RelayError(403, 'device is not registered to this shop');
    device.lastSeenAt = this.now();
    return { shop, device };
  }

  /** Create a shop; the creating device becomes the owner device. */
  async createShop({ deviceId, label }) {
    const shopId = randomId();
    const shopCode = randomShopCode();
    this.shops.set(shopId, {
      shopCode,
      ownerDeviceId: deviceId,
      devices: new Map([[deviceId, { deviceId, label, joinedAt: this.now(), lastSeenAt: this.now(), knownClock: {}, removed: false }]]),
      ops: new Map(),
      clock: {},
      photos: new Map(),
    });
    return { shopId, shopCode, clock: {} };
  }

  /** Join an existing shop with its identifier and code. */
  async joinShop({ shopId, shopCode, deviceId, label }) {
    const shop = this.shops.get(shopId);
    if (!shop || shop.shopCode !== shopCode) throw new RelayError(401, 'unknown shop or wrong shop code');
    const existing = shop.devices.get(deviceId);
    if (existing?.removed) throw new RelayError(403, 'device was removed from this shop');
    if (!existing) {
      shop.devices.set(deviceId, { deviceId, label, joinedAt: this.now(), lastSeenAt: this.now(), knownClock: {}, removed: false });
    }
    return { clock: { ...shop.clock } };
  }

  /** The server clock, plus the stable clock every active device has reached. */
  async getClock(auth) {
    const { shop } = this.#auth(auth);
    return { clock: { ...shop.clock }, stableClock: stableClockOf(shop), avgOpBytes: averageWireSize([...shop.ops.values()]) };
  }

  /** Store operations the server does not have; ignore duplicates. */
  async push(auth, ops) {
    const { shop } = this.#auth(auth);
    const result = acceptBatch(
      ops,
      (d) => vc.get(shop.clock, d),
      (op) => {
        shop.ops.set(opKey(op), structuredClone(op));
        shop.clock = vc.merge(shop.clock, { [op.deviceId]: op.seq });
      },
    );
    return { ...result, clock: { ...shop.clock } };
  }

  /** Operations the device has not seen, in a stable order. */
  async pull(auth, clock) {
    const { shop, device } = this.#auth(auth);
    device.knownClock = vc.merge(device.knownClock, clock);
    const ops = [...shop.ops.values()]
      .filter((op) => op.seq > vc.get(clock, op.deviceId))
      .sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : a.seq - b.seq));
    return { ops: structuredClone(ops), clock: { ...shop.clock } };
  }

  /** Store a photo once. A photo never changes, so a second upload of the same id is ignored. */
  async putPhoto(auth, photoId, data) {
    const { shop } = this.#auth(auth);
    checkPhoto(photoId, data);
    const stored = !shop.photos.has(photoId);
    if (stored) shop.photos.set(photoId, data);
    return { photoId, stored };
  }

  async getPhoto(auth, photoId) {
    const { shop } = this.#auth(auth);
    const data = shop.photos.get(photoId);
    if (!data) throw new RelayError(404, 'no such photo');
    return { photoId, data };
  }

  /** The owner publishes the customer catalogue; it gets a public id that stays the same. */
  async putCatalogue(auth, catalogue) {
    const { shop } = this.#auth(auth);
    if (auth.deviceId !== shop.ownerDeviceId) throw new RelayError(403, 'only the owner device can publish the catalogue');
    const json = checkCatalogue(catalogue);
    shop.catalogue = { publicId: shop.catalogue?.publicId ?? randomId(16), json, updatedAt: this.now() };
    return { publicId: shop.catalogue.publicId, updatedAt: shop.catalogue.updatedAt };
  }

  /** Public: anyone with the link can read a published catalogue. */
  async getCatalogue(publicId) {
    for (const shop of this.shops.values()) {
      if (shop.catalogue?.publicId === publicId) return { ...JSON.parse(shop.catalogue.json), updatedAt: shop.catalogue.updatedAt };
    }
    throw new RelayError(404, 'no such catalogue');
  }

  async listDevices(auth) {
    const { shop } = this.#auth(auth);
    return [...shop.devices.values()]
      .filter((d) => !d.removed)
      .map(({ deviceId, label, joinedAt, lastSeenAt }) => ({ deviceId, label, joinedAt, lastSeenAt, owner: deviceId === shop.ownerDeviceId }));
  }

  /** Only the owner device may remove a device; its operations stay in the ledger. */
  async removeDevice(auth, deviceId) {
    const { shop } = this.#auth(auth);
    if (auth.deviceId !== shop.ownerDeviceId) throw new RelayError(403, 'only the owner device can remove devices');
    if (deviceId === shop.ownerDeviceId) throw new RelayError(400, 'the owner device cannot be removed');
    const device = shop.devices.get(deviceId);
    if (!device) throw new RelayError(404, 'no such device');
    device.removed = true;
    return { removed: deviceId };
  }
}

/** Average wire size per operation over the most recent operations (fallback estimate). */
export function averageWireSize(ops, sample = 200) {
  if (ops.length === 0) return null;
  const recent = ops.slice(-sample);
  return wireSize(recent) / recent.length;
}

function stableClockOf(shop) {
  const active = [...shop.devices.values()].filter((d) => !d.removed);
  return vc.meet(active.map((d) => d.knownClock));
}

/** Transport that a SyncEngine uses to talk to a MemoryRelay as one device. */
export function memoryTransport(relay, auth) {
  return {
    getClock: () => relay.getClock(auth),
    push: (ops) => relay.push(auth, ops),
    pull: (clock) => relay.pull(auth, clock),
    putPhoto: (photoId, data) => relay.putPhoto(auth, photoId, data),
    getPhoto: (photoId) => relay.getPhoto(auth, photoId),
    putCatalogue: (catalogue) => relay.putCatalogue(auth, catalogue),
  };
}
