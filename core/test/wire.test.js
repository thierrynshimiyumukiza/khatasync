import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { encodeOps, decodeOps, wireSize } from '../src/wire.js';
import { encodedSize, validateOperation } from '../src/operation.js';
import { actionArb, runHistory, allOps, permute } from './helpers.js';

const canonical = (ops) =>
  [...ops].sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : a.seq - b.seq));

describe('compact wire format (decision 0005)', () => {
  it('decodes to exactly the original operations, for any batch and order (property)', () => {
    fc.assert(
      fc.property(
        fc.array(actionArb, { minLength: 1, maxLength: 80 }),
        fc.array(fc.integer(), { minLength: 1 }),
        fc.nat(),
        (actions, keys, cut) => {
          const ops = permute(allOps(runHistory(actions, 4)), keys);
          // Any sub-batch, including ones with gaps in a device's sequence, must round-trip.
          const batch = ops.filter((_, i) => (i + cut) % 3 !== 0 || ops.length < 3);
          const decoded = decodeOps(JSON.parse(JSON.stringify(encodeOps(batch))));
          expect(decoded).toEqual(canonical(batch));
          for (const op of decoded) expect(validateOperation(op).ok).toBe(true);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('is smaller than plain JSON, and the saving grows with the number of devices', () => {
    const ratio = (devices) => {
      const actions = Array.from({ length: 400 }, (_, i) => ({ device: i % devices, kind: i % 9 === 8 ? 7 : 3, a: i * 7, b: i * 13 }));
      const ops = allOps(runHistory(actions, devices));
      return wireSize(ops) / encodedSize(ops);
    };
    const r2 = ratio(2);
    const r4 = ratio(4);
    expect(r2).toBeLessThan(0.8);
    expect(r4).toBeLessThan(r2);
  });

  it('rejects malformed batches', () => {
    expect(() => decodeOps('nope')).toThrow();
    expect(() => decodeOps([{ s: 2, t: 3, p: {}, cd: {}, dm: 1 }])).toThrow(/previous/);
  });
});
