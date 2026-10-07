// Performance check that runs the real app code on the device that opens it, so results come
// from the actual phone rather than a laptop. Uses its own temporary database and deletes it after.
import './style.css';
import { Replica, OP, encodeOps, encodedSize, fingerprint } from '@khatasync/core';
import { ShopStore } from './shopStore.js';
import { esc } from './ui.js';

const root = document.getElementById('bench');
const results = { startedAt: new Date().toISOString(), device: deviceInfo(), tests: [] };

function deviceInfo() {
  return {
    userAgent: navigator.userAgent,
    cpuCores: navigator.hardwareConcurrency ?? null,
    memoryGb: navigator.deviceMemory ?? null,
    screen: `${screen.width}x${screen.height} @${devicePixelRatio}x`,
  };
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : null;
};
const ms = (v) => (v === null ? '—' : `${v.toFixed(v < 10 ? 1 : 0)} ms`);

function render(status) {
  root.innerHTML = `
    <h1>KhataSync benchmark</h1>
    <p class="small muted">Runs the real app code on this device with a temporary database, then deletes it.
      Keep the screen on until it finishes.</p>
    <div class="card small">
      <div>CPU cores: <b>${esc(results.device.cpuCores ?? 'unknown')}</b> · Memory: <b>${esc(results.device.memoryGb ?? 'unknown')} GB</b> · Screen: ${esc(results.device.screen)}</div>
      <div class="muted mono">${esc(results.device.userAgent)}</div>
    </div>
    <div class="card scroll-x">
      <table><thead><tr><th>Test</th><th class="num">Result</th></tr></thead><tbody>
      ${results.tests.map((t) => `<tr><td>${esc(t.name)}<div class="small muted">${esc(t.detail ?? '')}</div></td><td class="num"><b>${esc(t.display)}</b></td></tr>`).join('')}
      </tbody></table>
    </div>
    <p>${esc(status)}</p>
    ${results.finishedAt ? '<div class="actions"><button type="button" id="copy">Copy results</button><button type="button" class="secondary" id="again">Run again</button></div>' : ''}`;
  root.querySelector('#copy')?.addEventListener('click', async () => {
    const text = JSON.stringify(results, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      root.querySelector('#copy').textContent = 'Copied';
    } catch {
      const pre = document.createElement('pre');
      pre.className = 'card mono small';
      pre.textContent = text;
      root.append(pre);
    }
  });
  root.querySelector('#again')?.addEventListener('click', () => location.reload());
}

function add(name, display, values, detail) {
  results.tests.push({ name, display, detail, ...values });
}

const nextFrame = () => new Promise((r) => setTimeout(r, 0));

/** A shop history from three devices that exchange operations now and then. */
function buildHistory(totalOps) {
  const devices = ['A', 'B', 'C'].map((id) => new Replica({ deviceId: id }));
  const [a] = devices;
  for (let i = 0; i < 20; i++) {
    a.record(OP.PRODUCT_CREATE, { productId: `p${i}`, name: `Product ${i}`, unit: 'pcs', pricePaisa: 1000 + i * 50, openingQty: 500 });
  }
  for (const d of devices.slice(1)) d.receive(a.opsMissingFrom(d.clock));
  let n = 20;
  while (n < totalOps) {
    const d = devices[n % 3];
    d.record(OP.SALE_RECORD, { lines: [{ productId: `p${n % 20}`, qty: 1 + (n % 3), pricePaisa: 1000 }] });
    n++;
    if (n % 25 === 0) {
      const other = devices[(n / 25) % 3];
      other.receive(d.opsMissingFrom(other.clock));
    }
  }
  const all = new Map();
  for (const d of devices) for (const [k, op] of d.log) all.set(k, op);
  return [...all.values()];
}

async function run() {
  const dbName = `khatasync-bench-${Date.now()}`;
  try {
    // 1. Recording a sale: write to IndexedDB, then update figures (what the user waits for).
    render('Recording 200 sales…');
    const store = await ShopStore.open({ dbName, baseUrl: '' });
    for (let i = 0; i < 20; i++) {
      await store.record(OP.PRODUCT_CREATE, { productId: `p${i}`, name: `Product ${i}`, unit: 'pcs', pricePaisa: 1000, openingQty: 1000 });
    }
    const saleTimes = [];
    for (let i = 0; i < 200; i++) {
      const t0 = performance.now();
      await store.record(OP.SALE_RECORD, { lines: [{ productId: `p${i % 20}`, qty: 1, pricePaisa: 1000 }] });
      saleTimes.push(performance.now() - t0);
      if (i % 20 === 0) await nextFrame();
    }
    add('Save one sale (stored on the phone)', `${ms(median(saleTimes))} median`, { medianMs: median(saleTimes), p95Ms: pct(saleTimes, 0.95) }, `95% of sales under ${ms(pct(saleTimes, 0.95))}`);
    render('Measuring app start…');

    // 2. Opening the app with 220 entries already stored (no replay of the log).
    const t1 = performance.now();
    const reopened = await ShopStore.open({ dbName, baseUrl: '' });
    const openMs = performance.now() - t1;
    add('Open the app with 220 stored entries', ms(openMs), { openMs, rebuilt: Boolean(reopened.rebuiltOnLoad) });
    reopened.db.close();
    store.db.close();

    // 3. Merge, rebuild and encoding with larger histories (in memory, same code as the app).
    for (const size of [1000, 5000]) {
      render(`Building a history of ${size} entries…`);
      await nextFrame();
      const ops = buildHistory(size);
      const shuffled = [...ops].sort((x, y) => ((x.seq * 7919 + x.deviceId.charCodeAt(0)) % 101) - ((y.seq * 7919 + y.deviceId.charCodeAt(0)) % 101));

      const r = new Replica({ deviceId: 'bench' });
      let t = performance.now();
      r.receive(shuffled);
      const mergeMs = performance.now() - t;
      add(`Merge ${size} entries arriving out of order`, ms(mergeMs), { size, mergeMs }, `${r.log.size} applied, ${r.pending.size} waiting`);

      const before = fingerprint(r.ledger);
      t = performance.now();
      r.rebuild();
      const rebuildMs = performance.now() - t;
      add(`Rebuild figures from ${size} entries`, ms(rebuildMs), { size, rebuildMs, identical: before === fingerprint(r.ledger) });

      t = performance.now();
      const wire = JSON.stringify(encodeOps(ops));
      const encodeMs = performance.now() - t;
      add(`Encode ${size} entries for sending`, `${(wire.length / 1024).toFixed(0)} KB`, { size, encodeMs, wireBytes: wire.length, plainBytes: encodedSize(ops) }, `${ms(encodeMs)}; plain JSON would be ${(encodedSize(ops) / 1024).toFixed(0)} KB`);
      render('Running…');
      await nextFrame();
    }
    results.finishedAt = new Date().toISOString();
    render('Finished. Tap "Copy results" and paste them into the evidence file.');
  } catch (error) {
    results.error = String(error?.message ?? error);
    results.finishedAt = new Date().toISOString();
    render(`Stopped: ${results.error}`);
  } finally {
    indexedDB.deleteDatabase(dbName);
  }
}

run();
