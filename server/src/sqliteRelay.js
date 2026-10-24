// The relay contract (core/src/relay.js) backed by SQLite. Stores and forwards operations;
// never modifies, reorders or merges them.

import { RelayError, checkPhoto, checkCatalogue, acceptBatch, randomId, randomShopCode, vectorClock as vc, encodedSize, averageWireSize } from '@khatasync/core';
import { transaction } from './db.js';

const rowToOp = (r) => ({
  v: r.version,
  deviceId: r.device_id,
  seq: r.seq,
  type: r.type,
  payload: JSON.parse(r.payload),
  clock: JSON.parse(r.clock),
  deviceTime: r.device_time,
});

export class SqliteRelay {
  constructor(db, { now = () => Date.now() } = {}) {
    this.db = db;
    this.now = now;
    const q = (sql) => db.prepare(sql);
    this.sql = {
      shop: q('SELECT shop_id, shop_code, owner_device_id FROM shops WHERE shop_id = ?'),
      insertShop: q('INSERT INTO shops (shop_id, shop_code, owner_device_id, created_at) VALUES (?, ?, ?, ?)'),
      device: q('SELECT * FROM devices WHERE shop_id = ? AND device_id = ?'),
      insertDevice: q('INSERT INTO devices (device_id, shop_id, label, joined_at, last_seen_at) VALUES (?, ?, ?, ?, ?)'),
      touchDevice: q('UPDATE devices SET last_seen_at = ? WHERE shop_id = ? AND device_id = ?'),
      setKnownClock: q('UPDATE devices SET known_clock = ? WHERE shop_id = ? AND device_id = ?'),
      removeDevice: q('UPDATE devices SET removed = 1 WHERE shop_id = ? AND device_id = ?'),
      activeDevices: q('SELECT device_id, label, joined_at, last_seen_at, known_clock FROM devices WHERE shop_id = ? AND removed = 0 ORDER BY joined_at, device_id'),
      clock: q('SELECT device_id, MAX(seq) AS seq FROM operations WHERE shop_id = ? GROUP BY device_id'),
      recentOps: q('SELECT * FROM operations WHERE shop_id = ? ORDER BY received_at DESC, device_id, seq DESC LIMIT 200'),
      insertOp: q(`INSERT OR IGNORE INTO operations
        (shop_id, device_id, seq, type, payload, clock, device_time, version, size, received_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
      opsAfter: q('SELECT * FROM operations WHERE shop_id = ? AND device_id = ? AND seq > ? ORDER BY seq'),
      insertPhoto: q('INSERT OR IGNORE INTO photos (shop_id, photo_id, data, size, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?)'),
      photo: q('SELECT data FROM photos WHERE shop_id = ? AND photo_id = ?'),
      catalogueOf: q('SELECT public_id FROM catalogues WHERE shop_id = ?'),
      putCatalogue: q(`INSERT INTO catalogues (shop_id, public_id, data, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (shop_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`),
      catalogue: q('SELECT data, updated_at FROM catalogues WHERE public_id = ?'),
      log: q('INSERT INTO sync_log (shop_id, device_id, kind, ops_pushed, ops_pulled, bytes_in, bytes_out, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    };
  }

  #auth({ shopId, shopCode, deviceId }) {
    const shop = shopId && this.sql.shop.get(shopId);
    if (!shop || shop.shop_code !== shopCode) throw new RelayError(401, 'unknown shop or wrong shop code');
    const device = this.sql.device.get(shopId, deviceId ?? '');
    if (!device || device.removed) throw new RelayError(403, 'device is not registered to this shop');
    this.sql.touchDevice.run(this.now(), shopId, deviceId);
    return shop;
  }

  #clock(shopId) {
    const clock = {};
    for (const r of this.sql.clock.all(shopId)) clock[r.device_id] = r.seq;
    return clock;
  }

  async createShop({ deviceId, label }) {
    const shopId = randomId();
    const shopCode = randomShopCode();
    transaction(this.db, () => {
      this.sql.insertShop.run(shopId, shopCode, deviceId, this.now());
      this.sql.insertDevice.run(deviceId, shopId, label, this.now(), this.now());
    });
    return { shopId, shopCode, clock: {} };
  }

  async joinShop({ shopId, shopCode, deviceId, label }) {
    const shop = this.sql.shop.get(shopId ?? '');
    if (!shop || shop.shop_code !== shopCode) throw new RelayError(401, 'unknown shop or wrong shop code');
    const existing = this.sql.device.get(shopId, deviceId);
    if (existing?.removed) throw new RelayError(403, 'device was removed from this shop');
    if (!existing) this.sql.insertDevice.run(deviceId, shopId, label, this.now(), this.now());
    return { clock: this.#clock(shopId) };
  }

  async getClock(auth) {
    this.#auth(auth);
    const devices = this.sql.activeDevices.all(auth.shopId);
    const recent = this.sql.recentOps.all(auth.shopId).map(rowToOp);
    return {
      clock: this.#clock(auth.shopId),
      stableClock: vc.meet(devices.map((d) => JSON.parse(d.known_clock))),
      avgOpBytes: averageWireSize(recent),
    };
  }

  async push(auth, ops, { bytesIn = 0 } = {}) {
    this.#auth(auth);
    if (!Array.isArray(ops)) throw new RelayError(400, 'ops must be an array');
    return transaction(this.db, () => {
      const clock = this.#clock(auth.shopId);
      const result = acceptBatch(
        ops,
        (d) => vc.get(clock, d),
        (op) => {
          this.sql.insertOp.run(
            auth.shopId, op.deviceId, op.seq, op.type, JSON.stringify(op.payload), JSON.stringify(op.clock),
            op.deviceTime, op.v, encodedSize(op), this.now(),
          );
        },
      );
      this.sql.log.run(auth.shopId, auth.deviceId, 'push', result.accepted, 0, bytesIn, 0, this.now());
      return { ...result, clock: this.#clock(auth.shopId) };
    });
  }

  async pull(auth, clock) {
    this.#auth(auth);
    if (clock === null || typeof clock !== 'object') throw new RelayError(400, 'clock must be an object');
    const known = JSON.parse(this.sql.device.get(auth.shopId, auth.deviceId).known_clock);
    this.sql.setKnownClock.run(JSON.stringify(vc.merge(known, clock)), auth.shopId, auth.deviceId);
    const serverClock = this.#clock(auth.shopId);
    const ops = [];
    for (const deviceId of Object.keys(serverClock).sort()) {
      for (const row of this.sql.opsAfter.all(auth.shopId, deviceId, vc.get(clock, deviceId))) ops.push(rowToOp(row));
    }
    this.sql.log.run(auth.shopId, auth.deviceId, 'pull', 0, ops.length, 0, ops.length ? encodedSize(ops) : 0, this.now());
    return { ops, clock: serverClock };
  }

  /** Store a photo once. A photo never changes, so a second upload of the same id is ignored. */
  async putPhoto(auth, photoId, data) {
    this.#auth(auth);
    checkPhoto(photoId, data);
    const { changes } = this.sql.insertPhoto.run(auth.shopId, photoId, data, data.length, auth.deviceId, this.now());
    this.sql.log.run(auth.shopId, auth.deviceId, 'photo-in', 0, 0, data.length, 0, this.now());
    return { photoId, stored: changes > 0 };
  }

  async getPhoto(auth, photoId) {
    this.#auth(auth);
    const row = this.sql.photo.get(auth.shopId, photoId ?? '');
    if (!row) throw new RelayError(404, 'no such photo');
    this.sql.log.run(auth.shopId, auth.deviceId, 'photo-out', 0, 0, 0, row.data.length, this.now());
    return { photoId, data: row.data };
  }

  /** The owner publishes the customer catalogue; it gets a public id that stays the same. */
  async putCatalogue(auth, catalogue) {
    const shop = this.#auth(auth);
    if (auth.deviceId !== shop.owner_device_id) throw new RelayError(403, 'only the owner device can publish the catalogue');
    const json = checkCatalogue(catalogue);
    const publicId = this.sql.catalogueOf.get(auth.shopId)?.public_id ?? randomId(16);
    const updatedAt = this.now();
    this.sql.putCatalogue.run(auth.shopId, publicId, json, updatedAt);
    return { publicId, updatedAt };
  }

  /** Public: anyone with the link can read a published catalogue. */
  async getCatalogue(publicId) {
    const row = this.sql.catalogue.get(String(publicId ?? ''));
    if (!row) throw new RelayError(404, 'no such catalogue');
    return { ...JSON.parse(row.data), updatedAt: row.updated_at };
  }

  async listDevices(auth) {
    const shop = this.#auth(auth);
    return this.sql.activeDevices.all(auth.shopId).map((d) => ({
      deviceId: d.device_id,
      label: d.label,
      joinedAt: d.joined_at,
      lastSeenAt: d.last_seen_at,
      owner: d.device_id === shop.owner_device_id,
    }));
  }

  async removeDevice(auth, deviceId) {
    const shop = this.#auth(auth);
    if (auth.deviceId !== shop.owner_device_id) throw new RelayError(403, 'only the owner device can remove devices');
    if (deviceId === shop.owner_device_id) throw new RelayError(400, 'the owner device cannot be removed');
    if (!this.sql.device.get(auth.shopId, deviceId)) throw new RelayError(404, 'no such device');
    this.sql.removeDevice.run(auth.shopId, deviceId);
    return { removed: deviceId };
  }
}
