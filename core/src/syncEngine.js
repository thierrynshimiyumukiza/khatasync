// Synchronization of one replica with the server (FR42-FR50, FR51-FR57, FR72).
// Protocol: exchange clocks first, then push what the server is missing, then pull what the
// device is missing. Push and pull are separate requests, so an interruption leaves a valid
// state and the next attempt continues from what was already exchanged (FR47).

import * as vc from './vectorClock.js';
import { encodedSize, opKey } from './operation.js';
import { wireSize } from './wire.js';
import { estimateCost } from './costEstimator.js';

export class SyncEngine {
  /**
   * @param {object} opts
   * @param {import('./replica.js').Replica} opts.replica
   * @param {{getClock:Function, push:Function, pull:Function}} opts.transport
   * @param {object[]} [opts.history] synchronization history, appended to (FR50)
   * @param {() => number} [opts.now]
   */
  constructor({ replica, transport, history = [], now = () => Date.now() }) {
    this.replica = replica;
    this.transport = transport;
    this.history = history;
    this.now = now;
  }

  /** FR43, FR51-FR53, FR57: what a synchronization would cost, before any operations move. */
  async plan() {
    const server = await this.transport.getClock();
    const toSend = this.replica.opsMissingFrom(server.clock);
    const receiveCount = vc.missingCount(this.replica.clock, server.clock);
    const sampleOps = [...this.replica.log.values()].slice(-50);
    return {
      serverClock: server.clock,
      stableClock: server.stableClock,
      toSend,
      cost: estimateCost({ toSend, receiveCount, history: this.history, sampleOps, serverAvgOpBytes: server.avgOpBytes ?? null }),
    };
  }

  /** Run a synchronization. Pass the plan the user confirmed (FR54), or let it plan itself. */
  async sync(plan) {
    const startedAt = this.now();
    const entry = {
      syncId: `${this.replica.deviceId}-${startedAt}-${this.history.length + 1}`,
      startedAt,
      opsSent: 0,
      opsReceived: 0,
      bytesSent: 0,
      bytesReceived: 0,
      durationMs: 0,
      estimate: null,
      result: 'failed',
    };
    try {
      plan ??= await this.plan();
      entry.estimate = plan.cost;

      // FR44: push only what the server lacks (recomputed in case the plan is stale).
      const toSend = this.replica.opsMissingFrom(plan.serverClock);
      if (toSend.length > 0) {
        entry.bytesSent = wireSize(toSend); // bytes in the compact wire format (decision 0005)
        entry.rawBytesSent = encodedSize(toSend);
        entry.sentKeys = toSend.slice(0, 200).map(opKey); // shown by the inspector (FR71)
        const pushed = await this.transport.push(toSend);
        entry.opsSent = pushed.accepted;
        entry.pushRejected = pushed.rejected?.length ?? 0;
      }

      // FR45: pull only what this device lacks.
      const pulled = await this.transport.pull(this.replica.clock);
      entry.bytesReceived = wireSize(pulled.ops);
      entry.rawBytesReceived = pulled.ops.length > 0 ? encodedSize(pulled.ops) : 0;
      entry.opsReceived = pulled.ops.length;
      entry.receivedKeys = pulled.ops.slice(0, 200).map(opKey);
      const merge = this.replica.receive(pulled.ops);

      // FR72: checkpoint at the clock every registered device is known to have reached.
      if (plan.stableClock && Object.keys(plan.stableClock).length > 0) {
        this.replica.takeCheckpoint(plan.stableClock);
      }

      entry.result = 'ok';
      entry.merge = {
        received: merge.received,
        applied: merge.applied,
        duplicates: merge.duplicates,
        rejected: merge.rejected.length,
        pending: merge.pending,
        changedProducts: merge.changedProducts,
        oversold: merge.oversold,
      };
      return entry;
    } catch (error) {
      entry.error = String(error?.message ?? error);
      throw Object.assign(error instanceof Error ? error : new Error(entry.error), { syncEntry: entry });
    } finally {
      entry.durationMs = this.now() - startedAt;
      this.history.push(entry);
    }
  }
}
