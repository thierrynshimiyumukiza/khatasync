// Compact wire format for batches of operations (decision 0005).
//
// Every operation carries a full vector clock, so a naive encoding grows with the number of
// devices. Within a batch, operations are sorted by (device, seq), and consecutive operations from
// one device usually have the same knowledge of other devices. The encoding therefore:
//  - uses short field names;
//  - never sends the device's own clock entry (it always equals seq);
//  - sends only the clock entries that changed since the previous operation from the same device
//    in the batch (entries never decrease along one device's operations);
//  - sends device time as a difference from that previous operation.
// Decoding restores operations that are identical to the originals, so validation, identity and
// merging are unaffected.

const TYPES = ['product.create', 'product.update', 'product.deactivate', 'stock.receipt', 'stock.loss', 'sale.record', 'sale.reverse', 'shop.update', 'expense.record', 'expense.reverse'];
// New types are only ever appended, so codes already on the wire keep their meaning.
const TYPE_CODE = Object.fromEntries(TYPES.map((t, i) => [t, i]));

const byDeviceSeq = (a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : a.seq - b.seq);

function otherEntries(clock, deviceId) {
  const out = {};
  for (const [d, n] of Object.entries(clock)) if (d !== deviceId) out[d] = n;
  return out;
}

/** Encode a batch. The result is plain JSON. */
export function encodeOps(ops) {
  const sorted = [...ops].sort(byDeviceSeq);
  const out = [];
  let prev = null;
  for (const op of sorted) {
    const chained = prev && prev.deviceId === op.deviceId && prev.seq === op.seq - 1;
    const others = otherEntries(op.clock, op.deviceId);
    const e = { s: op.seq, t: TYPE_CODE[op.type] ?? op.type, p: op.payload };
    if (op.v !== 1) e.v = op.v;
    if (!chained) {
      e.d = op.deviceId;
      e.c = others;
      e.m = op.deviceTime;
    } else {
      const before = otherEntries(prev.clock, prev.deviceId);
      const delta = {};
      let decreased = false;
      for (const [d, n] of Object.entries(others)) if (before[d] !== n) delta[d] = n;
      for (const d of Object.keys(before)) if (!(d in others)) decreased = true;
      if (decreased) e.c = others; // cannot happen for valid operations; fall back to full clock
      else if (Object.keys(delta).length > 0) e.cd = delta;
      e.dm = op.deviceTime - prev.deviceTime;
      if (op.seq !== prev.seq + 1) e.d = op.deviceId;
    }
    out.push(e);
    prev = op;
  }
  return out;
}

/** Decode a batch produced by encodeOps. */
export function decodeOps(encoded) {
  if (!Array.isArray(encoded)) throw new Error('encoded batch must be an array');
  const ops = [];
  let prev = null;
  for (const e of encoded) {
    const deviceId = e.d ?? prev?.deviceId;
    let others;
    if (e.c) others = { ...e.c };
    else {
      if (!prev || prev.deviceId !== deviceId) throw new Error('clock delta without a previous operation');
      others = { ...otherEntries(prev.clock, prev.deviceId), ...(e.cd ?? {}) };
    }
    const deviceTime = e.m ?? (prev ? prev.deviceTime + e.dm : undefined);
    const op = {
      v: e.v ?? 1,
      deviceId,
      seq: e.s,
      type: typeof e.t === 'number' ? TYPES[e.t] : e.t,
      payload: e.p,
      clock: { ...others, [deviceId]: e.s },
      deviceTime,
    };
    ops.push(op);
    prev = op;
  }
  return ops;
}

/** Bytes of a batch in the wire format. */
export function wireSize(ops) {
  return ops.length === 0 ? 0 : new TextEncoder().encode(JSON.stringify(encodeOps(ops))).length;
}
