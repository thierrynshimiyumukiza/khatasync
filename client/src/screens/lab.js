// Merge lab: two virtual phones in the browser running the Problem Statement
// scenario under KhataSync (CRDT) and under last-write-wins, side by side, with no network.
// It uses the same core code as the real app and the evaluation harness.
import {
  Replica, SyncEngine, MemoryRelay, memoryTransport, LwwReplica, LwwRelay, syncLww,
  OP, stockOf, oversoldProducts,
} from '@khatasync/core';
import { esc } from '../ui.js';

const OPENING = 12;
let lab = null;

async function newLab() {
  let t = Date.UTC(2026, 0, 1, 9);
  const now = () => (t += 60_000);
  const relay = new MemoryRelay({ now });
  const { shopId, shopCode } = await relay.createShop({ deviceId: 'A', label: 'Phone A' });
  await relay.joinShop({ shopId, shopCode, deviceId: 'B', label: 'Phone B' });
  const crdt = {};
  for (const id of ['A', 'B']) {
    const replica = new Replica({ deviceId: id, now });
    crdt[id] = { replica, engine: new SyncEngine({ replica, transport: memoryTransport(relay, { shopId, shopCode, deviceId: id }), now }) };
  }
  const lwwRelay = new LwwRelay();
  const lww = { A: new LwwReplica({ deviceId: 'A', now }), B: new LwwReplica({ deviceId: 'B', now }) };
  return { crdt, lww, lwwRelay, sold: { A: 0, B: 0 }, log: [], step: 0, salesCount: 0 };
}

async function act(kind, device, qty) {
  const { crdt, lww, lwwRelay } = lab;
  if (kind === 'setup') {
    const product = { productId: 'rice', name: 'Rice 1kg', unit: 'pack', pricePaisa: 9000, openingQty: OPENING };
    crdt.A.replica.record(OP.PRODUCT_CREATE, product);
    lww.A.record(OP.PRODUCT_CREATE, product);
    for (const id of ['A', 'B']) await crdt[id].engine.sync();
    for (const id of ['A', 'B', 'A']) syncLww(lww[id], lwwRelay);
    lab.log.push(`Phone A added Rice (stock ${OPENING}); both phones synced.`);
  } else if (kind === 'sell') {
    const payload = { lines: [{ productId: 'rice', qty, pricePaisa: 9000 }] };
    crdt[device].replica.record(OP.SALE_RECORD, payload);
    lww[device].record(OP.SALE_RECORD, payload);
    lab.sold[device] += qty;
    lab.log.push(`Phone ${device} sold ${qty} while offline.`);
  } else if (kind === 'sync') {
    await crdt[device].engine.sync();
    syncLww(lww[device], lwwRelay);
    lab.log.push(`Phone ${device} synced.`);
  }
}

function phoneCard(mode, id) {
  const isCrdt = mode === 'crdt';
  const r = isCrdt ? lab.crdt[id].replica : lab.lww[id];
  const stock = isCrdt ? stockOf(r.ledger, 'rice') : r.stockOf('rice');
  const sales = isCrdt ? Object.keys(r.ledger.sales).length : r.saleKeys().length;
  const oversold = isCrdt && oversoldProducts(r.ledger).length > 0;
  return `<div class="card">
    <div class="name">Phone ${id}</div>
    <div class="stat"><span class="muted small">Stock</span><b class="${stock < 0 ? 'negative' : ''}">${stock}</b></div>
    <div class="stat"><span class="muted small">Sales kept</span><b>${sales}</b></div>
    ${isCrdt ? `<div class="mono small muted">clock ${esc(JSON.stringify(r.clock))}</div>` : ''}
    ${oversold ? '<span class="tag warn">oversold warning</span>' : ''}
  </div>`;
}

function verdict(mode) {
  const totalSold = lab.sold.A + lab.sold.B;
  const expectedStock = OPENING - totalSold;
  const r = mode === 'crdt' ? lab.crdt.A.replica : lab.lww.A;
  const stock = mode === 'crdt' ? stockOf(r.ledger, 'rice') : r.stockOf('rice');
  const sales = mode === 'crdt' ? Object.keys(r.ledger.sales).length : r.saleKeys().length;
  const ok = stock === expectedStock && sales === lab.salesCount;
  if (lab.step < 4) return '';
  return `<div class="banner ${ok ? 'ok' : 'error'}"><strong>${ok ? 'Correct' : 'Wrong, and no error was shown'}</strong>
    Expected stock ${expectedStock} and ${lab.salesCount} sales. Got stock ${stock} and ${sales} sales.</div>`;
}

const STEPS = [
  ['setup', null, 0, 'Add Rice (12) and sync both phones'],
  ['sell', 'A', 7, 'Phone A sells 7 (offline)'],
  ['sell', 'B', 6, 'Phone B sells 6 (offline)'],
  ['syncAll', null, 0, 'Both phones reconnect and sync'],
];

export function render() {
  return '<div id="lab-root"><p class="muted">Preparing…</p></div>';
}

export function mount(root) {
  const el = root.querySelector('#lab-root');

  function draw() {
    const next = STEPS[lab.step];
    el.innerHTML = `
      <h1>Merge lab</h1>
      <p class="small muted">The Problem Statement example, run on two virtual phones with the real merge code. Left: KhataSync. Right: last-write-wins.</p>
      <div class="actions">
        ${next ? `<button type="button" data-next>${lab.step + 1}. ${esc(next[3])}</button>` : '<button type="button" class="secondary" data-reset>Start again</button>'}
      </div>
      <div class="lab" style="margin-top:12px">
        <div><h2 style="margin-top:0">KhataSync</h2>${phoneCard('crdt', 'A')}${phoneCard('crdt', 'B')}${verdict('crdt')}</div>
        <div><h2 style="margin-top:0">Last-write-wins</h2>${phoneCard('lww', 'A')}${phoneCard('lww', 'B')}${verdict('lww')}</div>
      </div>
      <h2>What happened</h2>
      <div class="card log">${lab.log.map((l) => `<div>${esc(l)}</div>`).join('') || '<div class="muted">Nothing yet.</div>'}</div>
      <div class="actions"><button type="button" class="secondary" data-reset>Reset</button></div>`;
  }

  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-reset')) {
      lab = await newLab();
    }
    if (t.hasAttribute('data-next')) {
      const [kind, device, qty] = STEPS[lab.step];
      if (kind === 'syncAll') {
        for (const id of ['A', 'B', 'A']) await act('sync', id);
      } else {
        await act(kind, device, qty);
        if (kind === 'sell') lab.salesCount += 1;
      }
      lab.step += 1;
    }
    draw();
  });

  (async () => {
    lab = await newLab();
    draw();
  })();
}
