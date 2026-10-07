import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import * as vc from '../src/vectorClock.js';

const clockArb = fc.dictionary(fc.constantFrom('A', 'B', 'C', 'D'), fc.integer({ min: 1, max: 20 }));

describe('vector clock (FR27-FR31)', () => {
  it('increments only the local entry (FR28)', () => {
    const c = vc.increment(vc.increment({}, 'A'), 'B');
    expect(vc.increment(c, 'A')).toEqual({ A: 2, B: 1 });
    expect(c).toEqual({ A: 1, B: 1 }); // immutable
  });

  it('merges with the element-wise maximum (FR29)', () => {
    expect(vc.merge({ A: 3, B: 1 }, { B: 4, C: 2 })).toEqual({ A: 3, B: 4, C: 2 });
  });

  it('classifies causal order and concurrency (FR31)', () => {
    expect(vc.compare({ A: 1 }, { A: 2 })).toBe('before');
    expect(vc.compare({ A: 2, B: 1 }, { A: 2 })).toBe('after');
    expect(vc.compare({ A: 1, B: 1 }, { B: 1, A: 1 })).toBe('equal');
    expect(vc.compare({ A: 2 }, { B: 1 })).toBe('concurrent');
    expect(vc.concurrent({ A: 2, B: 1 }, { A: 1, B: 2 })).toBe(true);
  });

  it('counts missing operations from clocks alone (FR51, SRS 8.1.6)', () => {
    expect(vc.missingCount({ A: 3, B: 1 }, { A: 5, B: 1, C: 2 })).toBe(4);
    expect(vc.missingCount({ A: 5 }, { A: 3 })).toBe(0);
  });

  it('computes the element-wise minimum for checkpoints (FR72)', () => {
    expect(vc.meet([{ A: 3, B: 2 }, { A: 1, B: 5, C: 1 }])).toEqual({ A: 1, B: 2 });
  });

  describe('merge is a join semilattice (properties)', () => {
    it('commutative', () => {
      fc.assert(fc.property(clockArb, clockArb, (a, b) => vc.equal(vc.merge(a, b), vc.merge(b, a))));
    });
    it('associative', () => {
      fc.assert(
        fc.property(clockArb, clockArb, clockArb, (a, b, c) =>
          vc.equal(vc.merge(vc.merge(a, b), c), vc.merge(a, vc.merge(b, c))),
        ),
      );
    });
    it('idempotent', () => {
      fc.assert(fc.property(clockArb, (a) => vc.equal(vc.merge(a, a), a)));
    });
    it('result is an upper bound of both inputs', () => {
      fc.assert(
        fc.property(clockArb, clockArb, (a, b) => {
          const m = vc.merge(a, b);
          return vc.lessOrEqual(a, m) && vc.lessOrEqual(b, m);
        }),
      );
    });
    it('exactly one relation holds for any pair', () => {
      fc.assert(
        fc.property(clockArb, clockArb, (a, b) => {
          const r = [vc.equal(a, b), vc.happenedBefore(a, b), vc.happenedBefore(b, a), vc.concurrent(a, b)];
          return r.filter(Boolean).length === 1;
        }),
      );
    });
  });
});
