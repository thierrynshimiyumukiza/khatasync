// ScenarioRunner (FR63-FR67): executes one scenario definition under one merge mode.
//
// A scenario is plain data:
//   {
//     name, devices: ['A', 'B'],
//     clockSkewMs?: { B: -60000 },      // device clocks may be wrong; matters only for LWW
//     steps: [
//       { at: 0, device: 'A', op: 'product.create', payload: {...} },
//       { at: 5, device: 'B', sync: true },
//       ...
//     ]
//   }
// `at` is simulated time in seconds. No real network and no real clock are used, so a
// scenario always produces the same result (FR64). At the end every device synchronizes
// twice so that all of them have had the chance to see everything.

import {
  Replica, SyncEngine, MemoryRelay, memoryTransport,
  LwwReplica, LwwRelay, syncLww,
  OP, opKey, fingerprint, stockOf, encodedSize,
} from '@khatasync/core';

const BASE_TIME = Date.UTC(2026, 0, 1);
export const MODES = ['crdt', 'lww', 'lww-doc'];

/** Independent oracle: what stock and sales should be, from the operations created. */
export function expectedState(ops) {
  const stock = {};
  const add = (p, n) => (stock[p] = (stock[p] ?? 0) + n);
  const sales = new Map();
  const reversed = new Set();
  for (const op of ops) {
    const p = op.payload;
    if (op.type === OP.PRODUCT_CREATE) add(p.productId, p.openingQty);
    else if (op.type === OP.STOCK_RECEIPT) add(p.productId, p.qty);
    else if (op.type === OP.STOCK_LOSS) add(p.productId, -p.qty);
    else if (op.type === OP.SALE_RECORD) {
      sales.set(opKey(op), op);
      for (const l of p.lines) add(l.productId, -l.qty);
    } else if (op.type === OP.SALE_REVERSE) reversed.add(`${p.sale.deviceId}#${p.sale.seq}`);
  }
  for (const key of reversed) for (const l of sales.get(key)?.payload.lines ?? []) add(l.productId, l.qty);
  return { stock, saleKeys: [...sales.keys()] };
}

async function setupCrdt(scenario, clockFor) {
  const relay = new MemoryRelay({ now: clockFor('server') });
  const [owner, ...rest] = scenario.devices;
  const { shopId, shopCode } = await relay.createShop({ deviceId: owner, label: owner });
  for (const d of rest) await relay.joinShop({ shopId, shopCode, deviceId: d, label: d });
  const devices = new Map();
  for (const deviceId of scenario.devices) {
    const replica = new Replica({ deviceId, now: clockFor(deviceId) });
    const engine = new SyncEngine({ replica, transport: memoryTransport(relay, { shopId, shopCode, deviceId }), now: clockFor(deviceId) });
    devices.set(deviceId, {
      replica,
      sync: () => engine.sync(),
      history: engine.history,
    });
  }
  return {
    devices,
    view: (d) => ({
      fingerprint: fingerprint(d.replica.ledger),
      saleKeys: Object.keys(d.replica.ledger.sales),
      stockOf: (p) => stockOf(d.replica.ledger, p),
    }),
    duplicateApplications: () =>
      [...devices.values()].reduce((n, d) => n + [...d.replica.applyCount.values()].filter((c) => c > 1).length, 0),
  };
}

async function setupLww(scenario, clockFor, variant) {
  const relay = new LwwRelay();
  const devices = new Map();
  for (const deviceId of scenario.devices) {
    const replica = new LwwReplica({ deviceId, now: clockFor(deviceId), variant });
    const history = [];
    devices.set(deviceId, {
      replica,
      history,
      sync: async () => {
        // Delta sync: only changed records travel, so byte counts are comparable with CRDT mode.
        const { sent, received } = syncLww(replica, relay);
        history.push({ result: 'ok', bytesSent: encodedSize(sent), bytesReceived: encodedSize(received) });
      },
    });
  }
  return {
    devices,
    view: (d) => {
      const records = d.replica.exportRecords();
      return {
        fingerprint: fingerprint(records), // sorted keys: insertion order must not matter
        saleKeys: d.replica.saleKeys(),
        stockOf: (p) => d.replica.stockOf(p),
      };
    },
    duplicateApplications: () =>
      [...devices.values()].reduce((n, d) => {
        const keys = d.replica.saleKeys();
        return n + (keys.length - new Set(keys).size);
      }, 0),
  };
}

/**
 * Run `scenario` in `mode` and return the measurements of FR65-FR67.
 * Modes: 'crdt' (KhataSync), 'lww' (FR61: whole sales list is one record), 'lww-doc' (each sale is its own record).
 */
export async function runScenario(scenario, mode) {
  let simSeconds = 0;
  const skew = scenario.clockSkewMs ?? {};
  // Each device reads simulated time plus its own skew; a tiny per-call increment keeps
  // timestamps strictly increasing on one device, as a real clock would.
  const ticks = new Map();
  const clockFor = (deviceId) => () => {
    const n = (ticks.get(deviceId) ?? 0) + 1;
    ticks.set(deviceId, n);
    return BASE_TIME + simSeconds * 1000 + (skew[deviceId] ?? 0) + n;
  };

  if (!MODES.includes(mode)) throw new Error(`unknown mode ${mode}`);
  const sim = mode === 'crdt' ? await setupCrdt(scenario, clockFor) : await setupLww(scenario, clockFor, mode === 'lww-doc' ? 'doc' : 'list');
  const created = [];
  const steps = [...scenario.steps].sort((a, b) => a.at - b.at);
  let rejectedActions = 0;

  for (const step of steps) {
    simSeconds = step.at;
    const device = sim.devices.get(step.device);
    if (step.sync) {
      await device.sync();
    } else {
      try {
        created.push(device.replica.record(step.op, step.payload));
      } catch {
        rejectedActions += 1; // invalid action in a generated scenario; not counted as created
      }
    }
  }
  simSeconds = (steps.at(-1)?.at ?? 0) + 1;
  for (let round = 0; round < 2; round++) for (const d of sim.devices.values()) await d.sync();

  // ---- measurements
  const expected = expectedState(created);
  const views = [...sim.devices.values()].map((d) => sim.view(d));
  const converged = new Set(views.map((v) => v.fingerprint)).size === 1;
  const finalView = views[0];

  const presentSales = new Set(finalView.saleKeys);
  const salesCreated = expected.saleKeys.length;
  const salesLost = expected.saleKeys.filter((k) => !presentSales.has(k)).length;

  const products = Object.keys(expected.stock);
  const stockErrors = products.filter((p) => finalView.stockOf(p) !== expected.stock[p]);
  const stockAbsError = products.reduce((a, p) => a + Math.abs(finalView.stockOf(p) - expected.stock[p]), 0);

  const histories = [...sim.devices.values()].flatMap((d) => d.history);
  return {
    scenario: scenario.name,
    mode,
    devices: scenario.devices.length,
    opsCreated: created.length,
    rejectedActions,
    converged, // FR65: identical final state on every device
    correct: converged && salesLost === 0 && stockErrors.length === 0, // FR65: matches expected totals
    salesCreated,
    salesLost, // FR66
    dataLossRate: salesCreated === 0 ? 0 : salesLost / salesCreated,
    productsWithWrongStock: stockErrors.length,
    stockAbsError,
    duplicateApplications: sim.duplicateApplications(), // FR67
    syncs: histories.length,
    bytesTransferred: histories.reduce((a, h) => a + (h.bytesSent ?? 0) + (h.bytesReceived ?? 0), 0),
    // Same operations as plain JSON, without the compact wire format (decision 0005).
    rawBytesTransferred: histories.reduce((a, h) => a + (h.rawBytesSent ?? h.bytesSent ?? 0) + (h.rawBytesReceived ?? h.bytesReceived ?? 0), 0),
  };
}

/** Run a scenario under every mode on identical inputs (FR62). */
export async function compareModes(scenario) {
  const out = [];
  for (const mode of MODES) out.push(await runScenario(scenario, mode));
  return out;
}
