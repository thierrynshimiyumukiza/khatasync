// Shop profile operations and photo references.
import { describe, it, expect } from 'vitest';
import { Replica, OP, validateOperation, createOperation, shopProfile, photoRefs, fingerprint, encodeOps, decodeOps, emptyLedger } from '@khatasync/core';

const PHOTO_A = 'a'.repeat(64);
const PHOTO_B = 'b'.repeat(64);

function shopOp(changes) {
  return { v: 1, deviceId: 'A', seq: 1, type: OP.SHOP_UPDATE, payload: { changes }, clock: { A: 1 }, deviceTime: 1 };
}

describe('shop profile', () => {
  it('validates the profile fields', () => {
    expect(validateOperation(shopOp({ shopName: 'Rahim Store', ownerName: 'Abdul Rahim', phone: '+880 1712-345678' })).ok).toBe(true);
    expect(validateOperation(shopOp({ address: '', note: '' })).ok).toBe(true); // optional text may be cleared
    expect(validateOperation(shopOp({ logo: PHOTO_A, ownerPhoto: null })).ok).toBe(true);
    expect(validateOperation(shopOp({ shopName: '  ' })).error).toMatch(/shopName/);
    expect(validateOperation(shopOp({ phone: 'call me' })).error).toMatch(/phone/);
    expect(validateOperation(shopOp({ logo: 'x' })).error).toMatch(/logo/);
    expect(validateOperation(shopOp({ password: 'x' })).error).toMatch(/not editable/);
    expect(validateOperation(shopOp({})).ok).toBe(false);
  });

  it('keeps both edits when two phones change different fields at the same time', () => {
    const a = new Replica({ deviceId: 'A' });
    const b = new Replica({ deviceId: 'B' });
    const first = a.record(OP.SHOP_UPDATE, { changes: { shopName: 'Rahim Store', ownerName: 'Abdul' } });
    b.receive([first]);
    const fromA = a.record(OP.SHOP_UPDATE, { changes: { address: 'Mirpur, Dhaka' } });
    const fromB = b.record(OP.SHOP_UPDATE, { changes: { phone: '01712345678' } });
    a.receive([fromB]);
    b.receive([fromA]);
    expect(shopProfile(a.ledger)).toEqual({ shopName: 'Rahim Store', ownerName: 'Abdul', address: 'Mirpur, Dhaka', phone: '01712345678' });
    expect(fingerprint(a.ledger)).toBe(fingerprint(b.ledger));
  });

  it('settles concurrent edits of the same field the same way on every phone', () => {
    const a = new Replica({ deviceId: 'A' });
    const b = new Replica({ deviceId: 'B' });
    const fromA = a.record(OP.SHOP_UPDATE, { changes: { shopName: 'Rahim Store' } });
    const fromB = b.record(OP.SHOP_UPDATE, { changes: { shopName: 'Rahim General Store' } });
    a.receive([fromB]);
    b.receive([fromA]);
    expect(shopProfile(a.ledger).shopName).toBe(shopProfile(b.ledger).shopName);
  });

  it('travels in the compact wire format', () => {
    const { op } = createOperation({ deviceId: 'A', clock: {}, type: OP.SHOP_UPDATE, payload: { changes: { shopName: 'Rahim Store' } }, deviceTime: 5 });
    expect(decodeOps(encodeOps([op]))).toEqual([op]);
  });

  it('reads ledgers saved before shop profiles existed', () => {
    const { shop: _none, ...old } = emptyLedger();
    expect(shopProfile(old)).toEqual({});
    expect(photoRefs(old).size).toBe(0);
  });
});

describe('photo references', () => {
  it('products carry a photo id; photoRefs lists product photos, the logo and the owner photo', () => {
    const r = new Replica({ deviceId: 'A' });
    r.record(OP.PRODUCT_CREATE, { productId: 'rice', name: 'Rice', unit: 'kg', pricePaisa: 7000, openingQty: 1, photo: PHOTO_A });
    r.record(OP.PRODUCT_CREATE, { productId: 'tea', name: 'Tea', unit: 'pack', pricePaisa: 2000, openingQty: 1 });
    r.record(OP.SHOP_UPDATE, { changes: { shopName: 'Rahim Store', logo: PHOTO_B } });
    expect([...photoRefs(r.ledger)].sort()).toEqual([PHOTO_A, PHOTO_B]);
    r.record(OP.PRODUCT_UPDATE, { productId: 'rice', changes: { photo: null } });
    expect([...photoRefs(r.ledger)]).toEqual([PHOTO_B]);
  });

  it('rejects a malformed photo id', () => {
    const r = new Replica({ deviceId: 'A' });
    expect(() => r.record(OP.PRODUCT_CREATE, { productId: 'p', name: 'P', unit: 'pcs', pricePaisa: 100, openingQty: 0, photo: 'short' })).toThrow(/photo/);
  });
});
