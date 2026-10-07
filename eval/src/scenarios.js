// Scenario definitions (FR63): hand-written cases from the SRS plus a seeded generator.
import { OP } from '@khatasync/core';
import { rng } from './random.js';

const product = (productId, name, openingQty, pricePaisa = 1000) => ({
  op: OP.PRODUCT_CREATE,
  payload: { productId, name, unit: 'pcs', pricePaisa, openingQty },
});
const sale = (productId, qty, pricePaisa = 1000) => ({
  op: OP.SALE_RECORD,
  payload: { lines: [{ productId, qty, pricePaisa }] },
});

/** Owner creates the products, then every device synchronizes once (devices are set up). */
function setup(devices, products) {
  return [
    ...products.map((p) => ({ at: 0, device: devices[0], ...p })),
    ...devices.map((d) => ({ at: 1, device: d, sync: true })),
  ];
}

export const handWritten = [
  {
    name: 'problem-statement',
    description: 'Table 2.1: opening stock 12, A sells 7 and B sells 6 while both are offline.',
    devices: ['A', 'B'],
    steps: [
      ...setup(['A', 'B'], [product('rice', 'Rice 1kg', 12, 9000)]),
      { at: 10, device: 'A', ...sale('rice', 7, 9000) },
      { at: 20, device: 'B', ...sale('rice', 6, 9000) },
    ],
  },
  {
    name: 'concurrent-receipts',
    description: 'Two devices record stock arrivals for the same product while offline.',
    devices: ['A', 'B'],
    steps: [
      ...setup(['A', 'B'], [product('oil', 'Soybean oil 1L', 5, 18000)]),
      { at: 10, device: 'A', op: OP.STOCK_RECEIPT, payload: { productId: 'oil', qty: 10 } },
      { at: 12, device: 'B', op: OP.STOCK_RECEIPT, payload: { productId: 'oil', qty: 4 } },
      { at: 15, device: 'B', ...sale('oil', 2, 18000) },
    ],
  },
  {
    name: 'concurrent-price-edit',
    description: 'Both devices change the same price offline, then each records a sale.',
    devices: ['A', 'B'],
    steps: [
      ...setup(['A', 'B'], [product('egg', 'Egg', 60, 1200)]),
      { at: 10, device: 'A', op: OP.PRODUCT_UPDATE, payload: { productId: 'egg', changes: { pricePaisa: 1300 } } },
      { at: 11, device: 'B', op: OP.PRODUCT_UPDATE, payload: { productId: 'egg', changes: { pricePaisa: 1400 } } },
      { at: 20, device: 'A', ...sale('egg', 12, 1300) },
      { at: 21, device: 'B', ...sale('egg', 6, 1400) },
    ],
  },
  {
    name: 'clock-skew',
    description: "B's clock is one hour fast. A records later sales in real time, which LWW discards.",
    devices: ['A', 'B'],
    clockSkewMs: { B: 3_600_000 },
    steps: [
      ...setup(['A', 'B'], [product('tea', 'Tea', 100, 1000)]),
      { at: 10, device: 'B', ...sale('tea', 3) },
      { at: 11, device: 'B', sync: true },
      { at: 20, device: 'A', ...sale('tea', 5) },
      { at: 21, device: 'A', ...sale('tea', 2) },
      { at: 22, device: 'A', sync: true },
    ],
  },
  {
    name: 'three-devices-never-meet',
    description: 'A, B and C are never online at the same time; the server relays everything (FR48).',
    devices: ['A', 'B', 'C'],
    steps: [
      ...setup(['A', 'B', 'C'], [product('soap', 'Soap', 40, 4500), product('pen', 'Pen', 20, 1000)]),
      { at: 10, device: 'A', ...sale('soap', 3, 4500) },
      { at: 11, device: 'B', ...sale('soap', 4, 4500) },
      { at: 12, device: 'C', ...sale('pen', 5) },
      { at: 20, device: 'A', sync: true },
      { at: 30, device: 'B', ...sale('pen', 2) },
      { at: 40, device: 'B', sync: true },
      { at: 50, device: 'C', op: OP.STOCK_LOSS, payload: { productId: 'soap', qty: 1, reason: 'damaged' } },
      { at: 60, device: 'C', sync: true },
    ],
  },
  {
    name: 'concurrent-reversal',
    description: 'Owner and staff both reverse the same sale while offline: stock must return once.',
    devices: ['A', 'B'],
    steps: [
      ...setup(['A', 'B'], [product('milk', 'Milk 500ml', 10, 4500)]),
      { at: 5, device: 'A', ...sale('milk', 4, 4500) }, // A#2
      { at: 6, device: 'A', sync: true },
      { at: 7, device: 'B', sync: true },
      { at: 10, device: 'A', op: OP.SALE_REVERSE, payload: { sale: { deviceId: 'A', seq: 2 } } },
      { at: 11, device: 'B', op: OP.SALE_REVERSE, payload: { sale: { deviceId: 'A', seq: 2 } } },
    ],
  },
  {
    name: 'long-offline-day',
    description: 'Staff phone is offline for a whole day selling, while the owner keeps selling and syncing.',
    devices: ['A', 'B'],
    steps: [
      ...setup(['A', 'B'], [product('biscuit', 'Biscuit', 200, 2000), product('chips', 'Chips', 150, 2500)]),
      ...Array.from({ length: 40 }, (_, i) => ({ at: 100 + i * 600, device: 'B', ...sale(i % 2 ? 'biscuit' : 'chips', 1 + (i % 3)) })),
      ...Array.from({ length: 30 }, (_, i) => ({ at: 120 + i * 800, device: 'A', ...sale(i % 3 ? 'biscuit' : 'chips', 1 + (i % 2)) })),
      ...Array.from({ length: 30 }, (_, i) => ({ at: 130 + i * 800, device: 'A', sync: true })),
    ],
  },
];

/**
 * Seeded random workload (FR63, FR64).
 * @param {object} o
 * @param {number} o.seed
 * @param {number} [o.devices] number of devices
 * @param {number} [o.products]
 * @param {number} [o.actions] total local actions across all devices
 * @param {number} [o.syncProbability] chance that a device syncs after each of its actions
 * @param {number} [o.maxSkewMs] each non-owner device gets a clock skew in [-max, +max]
 */
export function generateScenario({ seed, devices = 3, products = 5, actions = 120, syncProbability = 0.1, maxSkewMs = 0 }) {
  const r = rng(seed);
  const ids = Array.from({ length: devices }, (_, i) => String.fromCharCode(65 + i));
  const productIds = Array.from({ length: products }, (_, i) => `p${i}`);
  const clockSkewMs = {};
  // Always draw the skew, so the workload is identical whatever maxSkewMs is.
  for (const d of ids.slice(1)) clockSkewMs[d] = Math.round((2 * r.next() - 1) * maxSkewMs);

  const steps = setup(ids, productIds.map((p, i) => product(p, `Product ${i}`, r.int(20, 80), 500 + 100 * i)));
  // Per-device sequence numbers, so reversals can refer to a device's own earlier sales.
  const seq = Object.fromEntries(ids.map((d) => [d, d === ids[0] ? products : 0]));
  const ownSales = Object.fromEntries(ids.map((d) => [d, []]));
  let t = 10;
  for (let i = 0; i < actions; i++) {
    t += r.int(1, 120);
    const device = r.pick(ids);
    const roll = r.next();
    const productId = r.pick(productIds);
    let step;
    if (roll < 0.6) step = sale(productId, r.int(1, 4), 500);
    else if (roll < 0.75) step = { op: OP.STOCK_RECEIPT, payload: { productId, qty: r.int(5, 30) } };
    else if (roll < 0.82) step = { op: OP.STOCK_LOSS, payload: { productId, qty: r.int(1, 3), reason: 'damaged' } };
    else if (roll < 0.9) step = { op: OP.PRODUCT_UPDATE, payload: { productId, changes: { pricePaisa: 100 * r.int(5, 30) } } };
    else if (ownSales[device].length > 0) {
      const target = r.pick(ownSales[device]);
      step = { op: OP.SALE_REVERSE, payload: { sale: { deviceId: device, seq: target } } };
    } else step = sale(productId, 1, 500);
    seq[device] += 1;
    if (step.op === OP.SALE_RECORD) ownSales[device].push(seq[device]);
    steps.push({ at: t, device, ...step });
    if (r.chance(syncProbability)) steps.push({ at: t + 1, device, sync: true });
  }
  return { name: `random-s${seed}-d${devices}`, devices: ids, clockSkewMs, steps };
}
