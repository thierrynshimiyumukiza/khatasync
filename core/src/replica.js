// A Replica is one device's copy of the shop: its operation log, its vector clock,
// the causal-delivery buffer and the derived ledger.
//
// It is pure and in-memory. Persistence is layered on top by the storage adapters (NFR28);
// the evaluation harness uses Replicas directly (NFR26).

import * as vc from './vectorClock.js';
import { createOperation, validateOperation, opKey } from './operation.js';
import { emptyLedger, applyOperation, cloneLedger, oversoldProducts } from './ledger.js';

/** FR32: can `op` be applied on top of `clock`? */
export function isDeliverable(op, clock) {
  if (op.seq !== vc.get(clock, op.deviceId) + 1) return false;
  for (const [deviceId, seq] of Object.entries(op.clock)) {
    if (deviceId !== op.deviceId && seq > vc.get(clock, deviceId)) return false;
  }
  return true;
}

export class Replica {
  /**
   * @param {object} opts
   * @param {string} opts.deviceId FR02: stable unique identifier of this replica
   * @param {() => number} [opts.now] device clock, injectable so simulations are deterministic (FR64)
   */
  constructor({ deviceId, now = () => Date.now() }) {
    this.deviceId = deviceId;
    this.now = now;
    this.clock = vc.emptyClock(); // what this replica has applied (FR27)
    this.log = new Map(); // opKey -> op, every applied operation (FR21)
    this.pending = new Map(); // opKey -> op, received but not yet deliverable (FR32)
    this.ledger = emptyLedger();
    this.checkpoint = null; // { clock, ledger } (FR72)
    this.applyCount = new Map(); // opKey -> times applied; must never exceed 1 (FR67 evidence)
  }

  /**
   * Restore a replica from persisted state without replaying the log (NFR02).
   * `ledger` must be the derived state for exactly `clock`; callers rebuild otherwise (NFR19).
   */
  static restore({ deviceId, now, clock, ops = [], pending = [], ledger, checkpoint = null }) {
    const r = new Replica({ deviceId, now });
    r.clock = { ...clock };
    for (const op of ops) r.log.set(opKey(op), op);
    for (const op of pending) r.pending.set(opKey(op), op);
    r.ledger = ledger ?? emptyLedger();
    r.checkpoint = checkpoint;
    return r;
  }

  /** Build the next local operation without applying it, so it can be persisted first (FR15). */
  prepare(type, payload) {
    return createOperation({ deviceId: this.deviceId, clock: this.clock, type, payload, deviceTime: this.now() }).op;
  }

  /** Record a local change (FR06-FR19). The operation is applied before it is returned. */
  record(type, payload) {
    const { op } = createOperation({
      deviceId: this.deviceId,
      clock: this.clock,
      type,
      payload,
      deviceTime: this.now(),
    });
    this.#apply(op);
    return op;
  }

  #apply(op) {
    const key = opKey(op);
    this.applyCount.set(key, (this.applyCount.get(key) ?? 0) + 1);
    const changed = applyOperation(this.ledger, op);
    this.log.set(key, op);
    this.clock = vc.merge(this.clock, { [op.deviceId]: op.seq }); // FR29
    return changed;
  }

  /**
   * Receive operations from another replica or the server (FR29, FR32, FR35).
   * Invalid operations are rejected (NFR11); duplicates are ignored (FR35); operations whose
   * dependencies are missing wait in the pending buffer until they arrive (FR32).
   * Returns a merge report (FR40).
   */
  receive(ops) {
    const report = { received: ops.length, applied: 0, duplicates: 0, rejected: [], unsupported: 0, changedProducts: [] };
    for (const op of ops) {
      const check = validateOperation(op);
      if (!check.ok) {
        if (check.unsupported) report.unsupported += 1;
        report.rejected.push({ op, error: check.error });
        continue;
      }
      const key = opKey(op);
      if (this.log.has(key) || this.pending.has(key)) {
        report.duplicates += 1;
        continue;
      }
      this.pending.set(key, op);
    }
    const changed = new Set();
    for (const op of this.#drainPending()) {
      for (const productId of this.#apply(op)) changed.add(productId);
      report.applied += 1;
    }
    report.changedProducts = [...changed].sort();
    report.pending = this.pending.size;
    report.oversold = oversoldProducts(this.ledger); // FR69
    return report;
  }

  /** Remove and return pending operations in a causal order that can be applied now. */
  *#drainPending() {
    // Index pending operations by device, sorted by sequence number; repeatedly try each head.
    const byDevice = new Map();
    for (const op of this.pending.values()) {
      if (!byDevice.has(op.deviceId)) byDevice.set(op.deviceId, []);
      byDevice.get(op.deviceId).push(op);
    }
    for (const list of byDevice.values()) list.sort((a, b) => a.seq - b.seq);
    // Deterministic device order so that replays are reproducible.
    const devices = [...byDevice.keys()].sort();
    let progress = true;
    while (progress) {
      progress = false;
      for (const deviceId of devices) {
        const list = byDevice.get(deviceId);
        while (list.length > 0 && isDeliverable(list[0], this.clock)) {
          const op = list.shift();
          this.pending.delete(opKey(op));
          yield op; // the caller applies it, advancing this.clock before the next check
          progress = true;
        }
      }
    }
  }

  /** FR30, FR44: operations in this log that a replica with `remoteClock` has not seen. */
  opsMissingFrom(remoteClock) {
    const out = [];
    for (const op of this.log.values()) {
      if (op.seq > vc.get(remoteClock, op.deviceId)) out.push(op);
    }
    return out.sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : a.seq - b.seq));
  }

  /**
   * FR26, NFR19: discard derived state and rebuild it from the log, starting from the
   * checkpoint when there is one (FR72).
   */
  rebuild() {
    const ops = [...this.log.values()];
    this.ledger = this.checkpoint ? cloneLedger(this.checkpoint.ledger) : emptyLedger();
    this.clock = this.checkpoint ? { ...this.checkpoint.clock } : vc.emptyClock();
    this.log = new Map();
    this.applyCount = new Map();
    const keep = new Map(this.pending);
    this.pending = new Map();
    for (const op of ops) {
      if (op.seq <= vc.get(this.clock, op.deviceId)) this.log.set(opKey(op), op); // covered by checkpoint
      else this.pending.set(opKey(op), op);
    }
    for (const op of this.#drainPending()) this.#apply(op);
    for (const [k, op] of keep) this.pending.set(k, op);
    return this.ledger;
  }

  /**
   * FR72: store the ledger as it was at `stableClock`, a clock every registered device has
   * reached. Operations are kept in the log; only the starting point of a rebuild changes.
   */
  takeCheckpoint(stableClock) {
    const target = vc.meet([stableClock, this.clock]);
    if (this.checkpoint && vc.lessOrEqual(target, this.checkpoint.clock)) return this.checkpoint;
    const replay = new Replica({ deviceId: this.deviceId });
    if (this.checkpoint) {
      replay.ledger = cloneLedger(this.checkpoint.ledger);
      replay.clock = { ...this.checkpoint.clock };
    }
    const covered = [...this.log.values()].filter(
      (op) => op.seq <= vc.get(target, op.deviceId) && op.seq > vc.get(replay.clock, op.deviceId),
    );
    replay.receive(covered);
    this.checkpoint = { clock: replay.clock, ledger: cloneLedger(replay.ledger) };
    return this.checkpoint;
  }
}
