// Vector clocks (Fidge 1988, Mattern 1989): a plain map from device identifier to the
// highest sequence number seen from that device. Missing entries mean 0.
// Clocks are treated as immutable values: every function returns a new object.
// No wall-clock time is used anywhere in this module.

/** @typedef {Record<string, number>} VectorClock */

export function emptyClock() {
  return {};
}

export function get(clock, deviceId) {
  return clock[deviceId] ?? 0;
}

/** Raise the local entry by one. */
export function increment(clock, deviceId) {
  return { ...clock, [deviceId]: get(clock, deviceId) + 1 };
}

/** Element-wise maximum. Commutative, associative and idempotent. */
export function merge(a, b) {
  const out = { ...a };
  for (const [deviceId, seq] of Object.entries(b)) {
    if (seq > get(out, deviceId)) out[deviceId] = seq;
  }
  return out;
}

/** a <= b: every entry of a is covered by b. */
export function lessOrEqual(a, b) {
  for (const [deviceId, seq] of Object.entries(a)) {
    if (seq > get(b, deviceId)) return false;
  }
  return true;
}

export function equal(a, b) {
  return lessOrEqual(a, b) && lessOrEqual(b, a);
}

/** a happened before b: a <= b and a != b. */
export function happenedBefore(a, b) {
  return lessOrEqual(a, b) && !lessOrEqual(b, a);
}

/** Neither clock is less than or equal to the other. */
export function concurrent(a, b) {
  return !lessOrEqual(a, b) && !lessOrEqual(b, a);
}

/**
 * Relation of a to b: 'before', 'after', 'equal' or 'concurrent'.
 */
export function compare(a, b) {
  const ab = lessOrEqual(a, b);
  const ba = lessOrEqual(b, a);
  if (ab && ba) return 'equal';
  if (ab) return 'before';
  if (ba) return 'after';
  return 'concurrent';
}

/**
 * Sum of all entries. If a happened before b then sum(a) < sum(b), so ordering by the sum
 * (with a tie-breaker) gives a total order that respects causality. Used for product field conflicts.
 */
export function sum(clock) {
  let s = 0;
  for (const n of Object.values(clock)) s += n;
  return s;
}

/** Element-wise minimum over a list of clocks (used for checkpoints). */
export function meet(clocks) {
  if (clocks.length === 0) return {};
  const devices = new Set(clocks.flatMap((c) => Object.keys(c)));
  const out = {};
  for (const deviceId of devices) {
    const min = Math.min(...clocks.map((c) => get(c, deviceId)));
    if (min > 0) out[deviceId] = min;
  }
  return out;
}

/**
 * Number of operations `have` is missing compared with `want`.
 * Sequence numbers from each device have no gaps, so the count follows from the clocks alone.
 */
export function missingCount(have, want) {
  let n = 0;
  for (const [deviceId, seq] of Object.entries(want)) {
    n += Math.max(0, seq - get(have, deviceId));
  }
  return n;
}
