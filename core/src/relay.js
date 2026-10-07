// Reference implementation of the synchronization server's behaviour, held in memory.
// The Express/SQLite server implements the same contract and is checked by the same tests.
// The relay stores and forwards operations; it never merges or reorders them (FR46).

import * as vc from './vectorClock.js';
import { validateOperation, opKey } from './operation.js';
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
      result.duplicates += 1; // FR35/FR47: a repeated push is a no-op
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
    if (!shop || shop.shopCode !== shopCode) throw new RelayError(401, 'unknown shop or wrong shop code'); // NFR08, NFR09
    const device = shop.devices.get(deviceId);
    if (!device || device.removed) throw new RelayError(403, 'device is not registered to this shop');
    device.lastSeenAt = this.now();
    return { shop, device };
  }

  /** FR01: create a shop; the creating device becomes the owner device. */
  async createShop({ deviceId, label }) {
    const shopId = randomId();
    const shopCode = randomShopCode();
    this.shops.set(shopId, {
      shopCode,
      ownerDeviceId: deviceId,
      devices: new Map([[deviceId, { deviceId, label, joinedAt: this.now(), lastSeenAt: this.now(), knownClock: {}, removed: false }]]),
      ops: new Map(),
      clock: {},
    });
    return { shopId, shopCode, clock: {} };
  }

  /** FR03: join an existing shop with its identifier and code. */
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

  /** FR43: the server clock, plus the stable clock every active device has reached (FR72). */
  async getClock(auth) {
    const { shop } = this.#auth(auth);
    return { clock: { ...shop.clock }, stableClock: stableClockOf(shop), avgOpBytes: averageWireSize([...shop.ops.values()]) };
  }

  /** FR44, FR46: store operations the server does not have; ignore duplicates. */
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

  /** FR45: operations the device has not seen, in a stable order. */
  async pull(auth, clock) {
    const { shop, device } = this.#auth(auth);
    device.knownClock = vc.merge(device.knownClock, clock);
    const ops = [...shop.ops.values()]
      .filter((op) => op.seq > vc.get(clock, op.deviceId))
      .sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : a.seq - b.seq));
    return { ops: structuredClone(ops), clock: { ...shop.clock } };
  }

  /** FR04 */
  async listDevices(auth) {
    const { shop } = this.#auth(auth);
    return [...shop.devices.values()]
      .filter((d) => !d.removed)
      .map(({ deviceId, label, joinedAt, lastSeenAt }) => ({ deviceId, label, joinedAt, lastSeenAt, owner: deviceId === shop.ownerDeviceId }));
  }

  /** FR05: only the owner device may remove a device; its operations stay in the ledger. */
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

/** Average wire size per operation over the most recent operations (fallback estimate, FR52). */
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
  };
}
