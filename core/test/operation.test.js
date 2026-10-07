import { describe, it, expect } from 'vitest';
import { createOperation, validateOperation, opKey, OP, OPERATION_VERSION } from '../src/operation.js';
import { parseTaka, formatTaka } from '../src/money.js';

const base = { deviceId: 'devA', clock: {}, deviceTime: 1_700_000_000_000 };

describe('createOperation (FR22, FR28, NFR27)', () => {
  it('assigns the next sequence number and attaches the incremented clock', () => {
    const { op, clock } = createOperation({
      ...base,
      clock: { devA: 4, devB: 2 },
      type: OP.STOCK_RECEIPT,
      payload: { productId: 'p1', qty: 10 },
    });
    expect(op.seq).toBe(5);
    expect(op.clock).toEqual({ devA: 5, devB: 2 });
    expect(clock).toEqual(op.clock);
    expect(op.v).toBe(OPERATION_VERSION);
    expect(opKey(op)).toBe('devA#5');
  });

  it('computes line and sale totals itself (FR13)', () => {
    const { op } = createOperation({
      ...base,
      type: OP.SALE_RECORD,
      payload: { lines: [{ productId: 'p1', qty: 3, pricePaisa: 2550 }, { productId: 'p2', qty: 1, pricePaisa: 1000 }] },
    });
    expect(op.payload.lines[0].lineTotalPaisa).toBe(7650);
    expect(op.payload.totalPaisa).toBe(8650);
  });

  it('rejects invalid input instead of creating a bad operation (NFR11)', () => {
    const bad = (type, payload) => () => createOperation({ ...base, type, payload });
    expect(bad(OP.STOCK_RECEIPT, { productId: 'p1', qty: -1 })).toThrow(/qty/);
    expect(bad(OP.STOCK_RECEIPT, { productId: 'p1', qty: 1.5 })).toThrow(/qty/);
    expect(bad(OP.PRODUCT_CREATE, { productId: 'p1', name: 'Rice', unit: 'kg', pricePaisa: 10.5, openingQty: 0 })).toThrow(/pricePaisa/);
    expect(bad(OP.STOCK_LOSS, { productId: 'p1', qty: 1, reason: 'stolen?' })).toThrow(/reason/);
    expect(bad(OP.PRODUCT_UPDATE, { productId: 'p1', changes: { openingQty: 5 } })).toThrow(/not editable/);
    expect(bad('product.delete', { productId: 'p1' })).toThrow(/unknown type/);
  });
});

describe('validateOperation (FR22, NFR11, NFR33)', () => {
  const valid = () =>
    createOperation({ ...base, type: OP.PRODUCT_DEACTIVATE, payload: { productId: 'p1' } }).op;

  it('accepts a well-formed operation', () => {
    expect(validateOperation(valid())).toEqual({ ok: true });
  });

  it('flags operations from a newer format version as unsupported', () => {
    const r = validateOperation({ ...valid(), v: OPERATION_VERSION + 1 });
    expect(r.ok).toBe(false);
    expect(r.unsupported).toBe(true);
  });

  it('rejects a clock that does not match the sequence number', () => {
    expect(validateOperation({ ...valid(), clock: { devA: 9 } }).ok).toBe(false);
  });

  it('rejects malformed values received from the network', () => {
    expect(validateOperation(null).ok).toBe(false);
    expect(validateOperation({ ...valid(), deviceId: 'a#b' }).ok).toBe(false);
    expect(validateOperation({ ...valid(), payload: { productId: 7 } }).ok).toBe(false);
    const sale = createOperation({ ...base, type: OP.SALE_RECORD, payload: { lines: [{ productId: 'p', qty: 2, pricePaisa: 100 }] } }).op;
    expect(validateOperation({ ...sale, payload: { ...sale.payload, totalPaisa: 1 } }).ok).toBe(false);
  });
});

describe('money (FR70)', () => {
  it('parses taka input into whole paisa', () => {
    expect(parseTaka('12')).toBe(1200);
    expect(parseTaka('12.5')).toBe(1250);
    expect(parseTaka(' 0.05 ')).toBe(5);
    expect(parseTaka('1.234')).toBeNull();
    expect(parseTaka('-3')).toBeNull();
    expect(parseTaka('abc')).toBeNull();
  });
  it('formats paisa as taka', () => {
    expect(formatTaka(125050)).toBe('৳1,250.50');
    expect(formatTaka(5)).toBe('৳0.05');
    expect(formatTaka(-1200)).toBe('-৳12.00');
  });
});
