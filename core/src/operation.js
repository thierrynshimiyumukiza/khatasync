// Operations: the only unit of change in KhataSync.
// createOperation() is the single place where operations are built, and
// validateOperation() checks anything received from elsewhere.

import * as vc from './vectorClock.js';
import { isPaisa } from './money.js';

/** Operations carry a format version so older builds can refuse what they cannot read. */
export const OPERATION_VERSION = 1;

export const OP = Object.freeze({
  PRODUCT_CREATE: 'product.create',
  PRODUCT_UPDATE: 'product.update',
  PRODUCT_DEACTIVATE: 'product.deactivate',
  STOCK_RECEIPT: 'stock.receipt',
  STOCK_LOSS: 'stock.loss',
  SALE_RECORD: 'sale.record',
  SALE_REVERSE: 'sale.reverse',
  SHOP_UPDATE: 'shop.update',
  EXPENSE_RECORD: 'expense.record',
  EXPENSE_REVERSE: 'expense.reverse',
  MONEY_MOVE: 'money.move',
});

export const EXPENSE_CATEGORIES = Object.freeze(['rent', 'electricity', 'transport', 'wages', 'supplies', 'other']);

/** How a customer paid: cash, or mobile money (bKash, Nagad...). */
export const PAYMENT_METHODS = Object.freeze(['cash', 'mobile']);

/**
 * Where the shop's money is. 'owner' is the owner's own pocket: money moved from it is capital
 * the owner puts in; money moved to it is the owner taking money out (drawings).
 */
export const MONEY_PLACES = Object.freeze(['owner', 'cash', 'mobile', 'petty']);

/** Order numbers come from the customer's order message (for example a WhatsApp order). */
export const ORDER_ID_PATTERN = /^[A-Z0-9]{4,12}$/;

/** Shop profile fields, edited from the owner's phone. Photos are references to stored images. */
export const SHOP_FIELDS = Object.freeze(['shopName', 'ownerName', 'phone', 'address', 'note', 'logo', 'ownerPhoto']);

export const LOSS_REASONS = Object.freeze(['damaged', 'expired', 'lost', 'other']);

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
// A photo is stored once on the server under this identifier (the hash of its content).
export const PHOTO_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/** An operation is identified by its device identifier and sequence number. */
export function opKey(op) {
  return `${op.deviceId}#${op.seq}`;
}

export function refKey(ref) {
  return `${ref.deviceId}#${ref.seq}`;
}

/**
 * Build the next operation for a device.
 * Increments the local clock entry and attaches a copy of the resulting clock.
 * Returns the operation and the device's new clock; callers persist both.
 */
export function createOperation({ deviceId, clock, type, payload, deviceTime }) {
  const nextClock = vc.increment(clock, deviceId);
  const op = {
    v: OPERATION_VERSION,
    deviceId,
    seq: vc.get(nextClock, deviceId),
    type,
    payload: normalizePayload(type, payload),
    clock: nextClock,
    deviceTime, // Stored and displayed, never used to order operations
  };
  const check = validateOperation(op);
  if (!check.ok) throw new Error(`Invalid operation: ${check.error}`);
  return { op, clock: nextClock };
}

// Computed fields (line and sale totals) are filled in here so callers cannot get them wrong.
// A line may carry the unit cost the selling phone knew, so the sale's profit never changes later.
function normalizePayload(type, payload) {
  if (type !== OP.SALE_RECORD || !Array.isArray(payload?.lines)) return payload;
  const lines = payload.lines.map((l) => ({
    productId: l.productId,
    qty: l.qty,
    pricePaisa: l.pricePaisa,
    lineTotalPaisa: l.qty * l.pricePaisa,
    ...(l.costPaisa !== undefined && l.costPaisa !== null ? { costPaisa: l.costPaisa } : {}),
  }));
  const out = { lines, totalPaisa: lines.reduce((sum, l) => sum + l.lineTotalPaisa, 0) };
  if (payload.orderId) out.orderId = payload.orderId;
  if (payload.customer) out.customer = payload.customer;
  if (payload.payment) out.payment = payload.payment;
  return out;
}

const isId = (v) => typeof v === 'string' && ID_PATTERN.test(v);
const isQty = (v) => Number.isSafeInteger(v) && v > 0;
const isText = (v, max = 200) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const isOptionalText = (v, max) => typeof v === 'string' && v.length <= max;
const isPhotoRef = (v) => v === null || (typeof v === 'string' && PHOTO_ID_PATTERN.test(v));

function shopFieldError(k, v) {
  switch (k) {
    case 'shopName':
    case 'ownerName':
      return isText(v, 60) ? null : k;
    case 'phone':
      return isOptionalText(v, 20) && /^[0-9+\-\s()]*$/.test(v) ? null : k;
    case 'address':
      return isOptionalText(v, 200) ? null : k;
    case 'note':
      return isOptionalText(v, 120) ? null : k;
    case 'logo':
    case 'ownerPhoto':
      return isPhotoRef(v) ? null : k;
    default:
      return `${k} is not editable`;
  }
}

function validatePayload(type, p) {
  if (p === null || typeof p !== 'object' || Array.isArray(p)) return 'payload must be an object';
  switch (type) {
    case OP.PRODUCT_CREATE:
      if (!isId(p.productId)) return 'productId';
      if (!isText(p.name)) return 'name';
      if (!isText(p.unit, 30)) return 'unit';
      if (!isPaisa(p.pricePaisa)) return 'pricePaisa';
      if (!(Number.isSafeInteger(p.openingQty) && p.openingQty >= 0)) return 'openingQty';
      if ('photo' in p && !isPhotoRef(p.photo)) return 'photo';
      if ('unitCostPaisa' in p && !isPaisa(p.unitCostPaisa)) return 'unitCostPaisa';
      return null;
    case OP.PRODUCT_UPDATE: {
      if (!isId(p.productId)) return 'productId';
      const c = p.changes;
      if (c === null || typeof c !== 'object') return 'changes';
      const keys = Object.keys(c);
      if (keys.length === 0) return 'changes must not be empty';
      for (const k of keys) {
        if (k === 'name' && !isText(c.name)) return 'changes.name';
        else if (k === 'unit' && !isText(c.unit, 30)) return 'changes.unit';
        else if (k === 'pricePaisa' && !isPaisa(c.pricePaisa)) return 'changes.pricePaisa';
        else if (k === 'active' && typeof c.active !== 'boolean') return 'changes.active';
        else if (k === 'photo' && !isPhotoRef(c.photo)) return 'changes.photo';
        else if (!['name', 'unit', 'pricePaisa', 'active', 'photo'].includes(k)) return `changes.${k} is not editable`;
      }
      return null;
    }
    case OP.PRODUCT_DEACTIVATE:
      return isId(p.productId) ? null : 'productId';
    case OP.STOCK_RECEIPT:
      if (!isId(p.productId)) return 'productId';
      if (!isQty(p.qty)) return 'qty';
      // Optional: what the whole delivery cost, for the average cost and profit, and how it was paid.
      if ('costPaisa' in p && !isPaisa(p.costPaisa)) return 'costPaisa';
      return 'paidFrom' in p && !['cash', 'mobile'].includes(p.paidFrom) ? 'paidFrom' : null;
    case OP.STOCK_LOSS:
      if (!isId(p.productId)) return 'productId';
      if (!isQty(p.qty)) return 'qty';
      return LOSS_REASONS.includes(p.reason) ? null : 'reason';
    case OP.SALE_RECORD: {
      if (!Array.isArray(p.lines) || p.lines.length === 0) return 'lines';
      let total = 0;
      for (const l of p.lines) {
        if (!isId(l?.productId)) return 'lines.productId';
        if (!isQty(l.qty)) return 'lines.qty';
        if (!isPaisa(l.pricePaisa)) return 'lines.pricePaisa';
        if (l.lineTotalPaisa !== l.qty * l.pricePaisa) return 'lines.lineTotalPaisa';
        if ('costPaisa' in l && !isPaisa(l.costPaisa)) return 'lines.costPaisa';
        total += l.lineTotalPaisa;
      }
      if ('orderId' in p && !(typeof p.orderId === 'string' && ORDER_ID_PATTERN.test(p.orderId))) return 'orderId';
      if ('customer' in p && !isText(p.customer, 60)) return 'customer';
      if ('payment' in p && !PAYMENT_METHODS.includes(p.payment)) return 'payment';
      return p.totalPaisa === total ? null : 'totalPaisa';
    }
    case OP.SALE_REVERSE:
      if (!isId(p.sale?.deviceId)) return 'sale.deviceId';
      return isQty(p.sale.seq) ? null : 'sale.seq';
    case OP.EXPENSE_RECORD:
      if (!(isPaisa(p.amountPaisa) && p.amountPaisa > 0)) return 'amountPaisa';
      if (!EXPENSE_CATEGORIES.includes(p.category)) return 'category';
      if ('paidFrom' in p && !['cash', 'mobile', 'petty'].includes(p.paidFrom)) return 'paidFrom';
      return 'note' in p && !isOptionalText(p.note, 120) ? 'note' : null;
    case OP.EXPENSE_REVERSE:
      if (!isId(p.expense?.deviceId)) return 'expense.deviceId';
      return isQty(p.expense.seq) ? null : 'expense.seq';
    case OP.MONEY_MOVE:
      if (!MONEY_PLACES.includes(p.from)) return 'from';
      if (!MONEY_PLACES.includes(p.to) || p.to === p.from) return 'to';
      if (!(isPaisa(p.amountPaisa) && p.amountPaisa > 0)) return 'amountPaisa';
      return 'note' in p && !isOptionalText(p.note, 120) ? 'note' : null;
    case OP.SHOP_UPDATE: {
      const c = p.changes;
      if (c === null || typeof c !== 'object' || Array.isArray(c)) return 'changes';
      const keys = Object.keys(c);
      if (keys.length === 0) return 'changes must not be empty';
      for (const k of keys) {
        const error = shopFieldError(k, c[k]);
        if (error) return `changes.${error}`;
      }
      return null;
    }
    default:
      return `unknown type ${type}`;
  }
}

/**
 * Check structure and field types of an operation.
 * Returns { ok: true } or { ok: false, error, unsupported? }.
 */
export function validateOperation(op) {
  if (op === null || typeof op !== 'object') return { ok: false, error: 'not an object' };
  if (!Number.isSafeInteger(op.v)) return { ok: false, error: 'version' };
  if (op.v > OPERATION_VERSION) {
    return { ok: false, unsupported: true, error: `version ${op.v} is newer than this build` };
  }
  if (!isId(op.deviceId)) return { ok: false, error: 'deviceId' };
  if (!isQty(op.seq)) return { ok: false, error: 'seq' };
  if (!Number.isFinite(op.deviceTime)) return { ok: false, error: 'deviceTime' };
  if (op.clock === null || typeof op.clock !== 'object') return { ok: false, error: 'clock' };
  for (const [id, n] of Object.entries(op.clock)) {
    if (!isId(id) || !isQty(n)) return { ok: false, error: 'clock entry' };
  }
  if (vc.get(op.clock, op.deviceId) !== op.seq) return { ok: false, error: 'clock does not match seq' };
  if (!Object.values(OP).includes(op.type)) return { ok: false, error: `unknown type ${op.type}` };
  const error = validatePayload(op.type, op.payload);
  return error ? { ok: false, error: `payload.${error}` } : { ok: true };
}

/** Bytes of an operation as sent on the wire. */
export function encodedSize(value) {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}
