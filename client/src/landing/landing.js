// Landing page: hero animation, live merge demo and results chart.
// The hero and the demo run the real KhataSync code (@khatasync/core) in the browser, so every
// number and fingerprint on this page comes from the same merge the app uses.
import './landing.css';
import {
  Replica, SyncEngine, MemoryRelay, memoryTransport, LwwReplica, LwwRelay, syncLww,
  OP, stockOf, oversoldProducts, fingerprint, formatTaka,
} from '@khatasync/core';

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, reduceMotion ? 0 : ms));
const $ = (sel, root = document) => root.querySelector(sel);
const RICE = { productId: 'rice', name: 'Rice 1kg', unit: 'pack', pricePaisa: 9000, openingQty: 12 };

async function shortHash(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest).slice(0, 3), (b) => b.toString(16).padStart(2, '0')).join('');
}

const takaShort = (paisa) => formatTaka(paisa).replace('.00', '');

// ============================================================== hero animation

const scene = $('#scene');
const wires = $('#wires');
const SVG = 'http://www.w3.org/2000/svg';

function center(el, edge) {
  const s = scene.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const x = r.left - s.left + r.width / 2;
  if (edge === 'top') return { x, y: r.top - s.top };
  if (edge === 'bottom') return { x, y: r.bottom - s.top };
  return { x, y: r.top - s.top + r.height / 2 };
}

function curve(a, b) {
  const midY = (a.y + b.y) / 2;
  return `M${a.x},${a.y} C${a.x},${midY} ${b.x},${midY} ${b.x},${b.y}`;
}

let paths = {};
function drawWires() {
  wires.innerHTML = '';
  const server = $('#server');
  const ledger = $('#ledger');
  const defs = {
    aToServer: [center($('#dev-a'), 'bottom'), center(server)],
    bToServer: [center($('#dev-b'), 'bottom'), center(server)],
    serverToLedger: [center(server, 'bottom'), center(ledger, 'top')],
  };
  // On a narrow screen the server sits under the phones; curves still read correctly.
  paths = {};
  for (const [name, [a, b]] of Object.entries(defs)) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', curve(a, b));
    wires.append(p);
    paths[name] = p;
  }
}

function setWiresLive(on) {
  for (const p of Object.values(paths)) p.classList.toggle('live', on);
}

/** Move a labelled packet along a path (optionally in reverse). */
function sendPacket(pathName, label, { reverse = false, duration = 900 } = {}) {
  const path = paths[pathName];
  if (!path || reduceMotion) return Promise.resolve();
  const g = document.createElementNS(SVG, 'g');
  g.setAttribute('class', 'packet');
  const c = document.createElementNS(SVG, 'circle');
  c.setAttribute('r', '11');
  const t = document.createElementNS(SVG, 'text');
  t.textContent = label;
  g.append(c, t);
  wires.append(g);
  const length = path.getTotalLength();
  return new Promise((resolve) => {
    const start = performance.now();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      g.remove();
      resolve();
    };
    // Animation frames pause in background tabs; the timer keeps the story moving anyway.
    setTimeout(finish, duration + 150);
    const step = (now) => {
      if (done) return;
      const k = Math.min(1, (now - start) / duration);
      const eased = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      const pt = path.getPointAtLength((reverse ? 1 - eased : eased) * length);
      g.setAttribute('transform', `translate(${pt.x},${pt.y})`);
      if (k < 1) requestAnimationFrame(step);
      else finish();
    };
    requestAnimationFrame(step);
  });
}

function countTo(el, from, to, { ms = 900, format = (v) => String(v) } = {}) {
  if (reduceMotion) {
    el.textContent = format(to);
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const start = performance.now();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      el.textContent = format(to);
      resolve();
    };
    setTimeout(finish, ms + 150); // same background-tab safeguard as sendPacket
    const step = (now) => {
      if (done) return;
      const k = Math.min(1, (now - start) / ms);
      el.textContent = format(Math.round(from + (to - from) * (1 - (1 - k) ** 3)));
      if (k < 1) requestAnimationFrame(step);
      else finish();
    };
    requestAnimationFrame(step);
  });
}

/** Run the Problem Statement with the real engine once, to drive the animation. */
async function heroScript() {
  const relay = new MemoryRelay();
  const { shopId, shopCode } = await relay.createShop({ deviceId: 'A', label: 'Owner phone' });
  await relay.joinShop({ shopId, shopCode, deviceId: 'B', label: 'Staff phone' });
  let t = Date.UTC(2026, 9, 7, 9);
  const now = () => (t += 60_000);
  const mk = (id) => {
    const replica = new Replica({ deviceId: id, now });
    return { replica, engine: new SyncEngine({ replica, transport: memoryTransport(relay, { shopId, shopCode, deviceId: id }), now }) };
  };
  const a = mk('A');
  const b = mk('B');
  a.replica.record(OP.PRODUCT_CREATE, RICE);
  await a.engine.sync();
  await b.engine.sync();
  const sales = [
    ['A', 3],
    ['B', 4],
    ['A', 4],
    ['B', 2],
  ];
  const steps = [];
  const count = { A: 0, B: 0 };
  for (const [who, qty] of sales) {
    const d = who === 'A' ? a : b;
    const op = d.replica.record(OP.SALE_RECORD, { lines: [{ productId: 'rice', qty, pricePaisa: 9000 }] });
    steps.push({ who, qty, label: `${who}${++count[who]}`, totalPaisa: op.payload.totalPaisa, stock: stockOf(d.replica.ledger, 'rice') });
  }
  for (const d of [a, b, a]) await d.engine.sync();
  const fp = await shortHash(fingerprint(a.replica.ledger));
  const same = fp === (await shortHash(fingerprint(b.replica.ledger)));
  return {
    steps,
    finalStock: stockOf(a.replica.ledger, 'rice'),
    oversoldBy: oversoldProducts(a.replica.ledger)[0]?.oversoldBy ?? 0,
    total: Object.values(a.replica.ledger.sales).reduce((s, x) => s + x.totalPaisa, 0),
    fp,
    same,
  };
}

async function runHero() {
  if (!scene) return;
  const script = await heroScript();
  const dev = { A: $('#dev-a'), B: $('#dev-b') };
  const caption = $('#scene-caption');
  const ledgerRows = $('#ledger-rows');
  const ledgerStock = $('#ledger-stock');
  const ledgerTotal = $('#ledger-total');
  const chip = $('#ledger-chip');
  chip.textContent = `Oversold by ${script.oversoldBy} · no sale lost`;

  drawWires();
  addEventListener('resize', drawWires);

  const row = (text, value, cls = '') => {
    const li = document.createElement('li');
    if (cls) li.className = cls;
    li.innerHTML = `<span>${text}</span><span>${value}</span>`;
    return li;
  };
  const say = (text) => {
    caption.textContent = text;
  };

  for (;;) {
    // Reset
    for (const d of Object.values(dev)) {
      $('[data-rows]', d).innerHTML = '';
      $('[data-stock]', d).textContent = '12';
      $('[data-stock]', d).classList.remove('neg');
      $('[data-net]', d).textContent = 'Offline';
      $('[data-net]', d).classList.remove('on');
      $('[data-fp]', d).textContent = 'ledger ······';
      $('[data-fp]', d).classList.remove('match');
    }
    ledgerRows.innerHTML = '';
    ledgerStock.textContent = '12';
    ledgerStock.classList.remove('neg');
    ledgerTotal.textContent = '৳0';
    chip.hidden = true;
    setWiresLive(false);
    say('Both phones are offline. Each keeps selling.');
    await sleep(1200);

    // 1. Offline sales on both phones
    for (const s of script.steps) {
      const d = dev[s.who];
      $('[data-rows]', d).append(row(`Rice × ${s.qty}`, takaShort(s.totalPaisa)));
      $('[data-stock]', d).textContent = String(s.stock);
      await sleep(900);
    }
    say('Each phone thinks stock is fine. Neither knows about the other.');
    await sleep(1800);

    // 2. Reconnect and send entries to the server
    say('Connection is back. Only the missing entries travel.');
    for (const d of Object.values(dev)) {
      $('[data-net]', d).textContent = 'Online';
      $('[data-net]', d).classList.add('on');
    }
    setWiresLive(true);
    await sleep(400);
    const fromA = script.steps.filter((s) => s.who === 'A');
    const fromB = script.steps.filter((s) => s.who === 'B');
    await Promise.all([
      ...fromA.map((s, i) => sleep(i * 250).then(() => sendPacket('aToServer', s.label))),
      ...fromB.map((s, i) => sleep(i * 250 + 120).then(() => sendPacket('bToServer', s.label))),
    ]);
    $('#server').classList.remove('pulse');
    void $('#server').offsetWidth;
    $('#server').classList.add('pulse');

    // 3. Each phone receives the other's entries
    await Promise.all([
      ...fromB.map((s, i) => sleep(i * 250).then(() => sendPacket('aToServer', s.label, { reverse: true }))),
      ...fromA.map((s, i) => sleep(i * 250 + 120).then(() => sendPacket('bToServer', s.label, { reverse: true }))),
    ]);
    for (const [who, other] of [['A', fromB], ['B', fromA]]) {
      for (const s of other) $('[data-rows]', dev[who]).append(row(`Rice × ${s.qty}`, takaShort(s.totalPaisa), 'remote'));
      const stockEl = $('[data-stock]', dev[who]);
      countTo(stockEl, Number(stockEl.textContent), script.finalStock, { ms: 700 }).then(() => stockEl.classList.toggle('neg', script.finalStock < 0));
    }
    say('Entries merge. Nothing is overwritten, nothing is counted twice.');

    // 4. The merged ledger
    await Promise.all(script.steps.map((s, i) => sleep(i * 180).then(() => sendPacket('serverToLedger', s.label, { duration: 700 }))));
    let running = 0;
    for (const s of script.steps) {
      running += s.totalPaisa;
      ledgerRows.append(row(`Rice × ${s.qty} <small>${s.who === 'A' ? 'Owner' : 'Staff'}</small>`, takaShort(s.totalPaisa)));
      ledgerTotal.textContent = takaShort(running);
      await sleep(220);
    }
    await countTo(ledgerStock, 12, script.finalStock, { ms: 1000 });
    ledgerStock.classList.toggle('neg', script.finalStock < 0);
    chip.hidden = false;
    for (const d of Object.values(dev)) {
      $('[data-fp]', d).textContent = `ledger ${script.fp}${script.same ? ' ✓ match' : ''}`;
      $('[data-fp]', d).classList.toggle('match', script.same);
    }
    setWiresLive(false);
    say(`Both phones agree: stock ${script.finalStock}, every sale kept, oversell flagged.`);
    if (reduceMotion) return; // show the final state only
    await sleep(5200);
  }
}

// ============================================================== vector clock bumper

function runClockDemo() {
  const a = $('#vc-a');
  const b = $('#vc-b');
  if (!a || reduceMotion) return;
  let va = 3;
  let vb = 2;
  setInterval(() => {
    const el = Math.random() < 0.5 ? a : b;
    if (el === a) a.textContent = String(++va);
    else b.textContent = String(++vb);
    el.classList.add('bump');
    setTimeout(() => el.classList.remove('bump'), 250);
    if (va + vb > 40) {
      va = 3;
      vb = 2;
      a.textContent = '3';
      b.textContent = '2';
    }
  }, 1400);
}

// ============================================================== live demo

const demoRoot = $('#live-demo');
const NAMES = { A: 'Owner phone', B: 'Staff phone' };

function cloneLww(replica) {
  const copy = new LwwReplica({ deviceId: replica.deviceId, now: replica.now, variant: replica.variant });
  copy.records = structuredClone(replica.records);
  copy.dirty = new Set(replica.dirty);
  copy.pulledVersion = replica.pulledVersion;
  copy.clock = { ...replica.clock };
  return copy;
}

function cloneLwwRelay(relay) {
  const copy = new LwwRelay();
  copy.records = structuredClone(relay.records);
  copy.version = relay.version;
  copy.versions = new Map(relay.versions);
  return copy;
}

async function newDemo() {
  let t = Date.UTC(2026, 9, 7, 9);
  const now = () => (t += 30_000);
  const relay = new MemoryRelay({ now });
  const { shopId, shopCode } = await relay.createShop({ deviceId: 'A', label: NAMES.A });
  await relay.joinShop({ shopId, shopCode, deviceId: 'B', label: NAMES.B });
  const lwwRelay = new LwwRelay();
  const phones = {};
  for (const id of ['A', 'B']) {
    const replica = new Replica({ deviceId: id, now });
    phones[id] = {
      id,
      online: true,
      replica,
      engine: new SyncEngine({ replica, transport: memoryTransport(relay, { shopId, shopCode, deviceId: id }), now }),
      lww: new LwwReplica({ deviceId: id, now }),
      syncedSeq: 0,
      lastBytes: null,
    };
  }
  phones.A.replica.record(OP.PRODUCT_CREATE, RICE);
  phones.A.lww.record(OP.PRODUCT_CREATE, RICE);
  for (const id of ['A', 'B', 'A']) {
    await phones[id].engine.sync();
    syncLww(phones[id].lww, lwwRelay);
  }
  for (const p of Object.values(phones)) p.syncedSeq = p.replica.clock[p.id] ?? 0;
  return { phones, lwwRelay, log: [], sold: 0 };
}

let demo = null;

function phoneHtml(p) {
  const stock = stockOf(p.replica.ledger, 'rice');
  const sales = Object.entries(p.replica.ledger.sales).slice(-5).reverse();
  const unsynced = (p.replica.clock[p.id] ?? 0) - p.syncedSeq;
  return `
    <header>
      <h3>${NAMES[p.id]}</h3>
      <label class="switch"><input type="checkbox" data-online="${p.id}" ${p.online ? 'checked' : ''} aria-label="${NAMES[p.id]} online" />${p.online ? 'Online' : 'Offline'}</label>
    </header>
    <div class="demo-stock"><span>Rice 1kg in stock</span><b class="${stock < 0 ? 'neg' : ''}">${stock}</b></div>
    <div class="demo-buttons">
      ${[1, 2, 3].map((q) => `<button type="button" data-sell="${p.id}" data-qty="${q}">Sell ${q}</button>`).join('')}
    </div>
    <button type="button" class="demo-sync" data-sync="${p.id}" ${p.online ? '' : 'disabled'}>${p.online ? `Sync${unsynced ? ` (${unsynced} to send)` : ''}` : 'Offline: cannot sync'}</button>
    <ul class="demo-sales">${
      sales.length
        ? sales.map(([, s]) => `<li class="${s.deviceId === p.id ? '' : 'remote'}"><span>Rice × ${s.lines[0].qty} <small>${s.deviceId === p.id ? 'here' : 'from ' + NAMES[s.deviceId].split(' ')[0].toLowerCase()}</small></span><span>${takaShort(s.totalPaisa)}</span></li>`).join('')
        : '<li><span><small>No sales yet</small></span><span></span></li>'
    }</ul>
    <div class="demo-meta">
      <span>vector clock ${JSON.stringify(p.replica.clock)}</span>
      <span>${p.lastBytes === null ? 'not synced since start' : `last sync used ${p.lastBytes} B`}</span>
    </div>`;
}

async function renderDemo() {
  const { phones, lwwRelay } = demo;
  for (const el of demoRoot.querySelectorAll('[data-phone]')) el.innerHTML = phoneHtml(phones[el.dataset.phone]);

  // What KhataSync converges to once both phones have synced: the union of all entries.
  const union = new Replica({ deviceId: 'view' });
  union.receive([...phones.A.replica.log.values(), ...phones.B.replica.log.values()]);
  const truthStock = 12 - demo.sold;
  $('[data-crdt-stock]', demoRoot).textContent = String(stockOf(union.ledger, 'rice'));
  $('[data-crdt-sales]', demoRoot).textContent = `${Object.keys(union.ledger.sales).length} of ${demo.salesCount ?? 0}`;

  const fa = fingerprint(phones.A.replica.ledger);
  const fb = fingerprint(phones.B.replica.ledger);
  const agree = $('[data-agree]', demoRoot);
  if (fa === fb) {
    agree.className = 'demo-agree ok';
    agree.textContent = `Both phones agree · ledger ${await shortHash(fa)}`;
  } else {
    agree.className = 'demo-agree wait';
    agree.textContent = 'Phones differ until both have synced.';
  }

  // What a last-write-wins tool would report after both phones sync (run on copies).
  const r = cloneLwwRelay(lwwRelay);
  const la = cloneLww(phones.A.lww);
  const lb = cloneLww(phones.B.lww);
  for (const x of [la, lb, la]) syncLww(x, r);
  const lwwStock = la.stockOf('rice');
  const lwwSales = la.saleKeys().length;
  $('[data-lww-stock]', demoRoot).textContent = String(lwwStock);
  $('[data-lww-sales]', demoRoot).textContent = `${lwwSales} of ${demo.salesCount ?? 0}`;
  const lost = (demo.salesCount ?? 0) - lwwSales;
  const note = [];
  if (lost > 0) note.push(`${lost} sale${lost === 1 ? '' : 's'} silently lost`);
  if (lwwStock !== truthStock) note.push(`stock wrong by ${Math.abs(lwwStock - truthStock)}`);
  $('[data-lww-note]', demoRoot).textContent = note.length ? note.join(' · ') : (demo.salesCount ? 'Correct this time: try selling on both phones while offline.' : '');

  const logEl = $('[data-log]', demoRoot);
  logEl.innerHTML = demo.log.map((l) => `<li>${l}</li>`).join('');
  logEl.scrollTop = logEl.scrollHeight;
}

async function setupDemo() {
  if (!demoRoot) return;
  demo = await newDemo();
  await renderDemo();
  demoRoot.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.sell) {
      const p = demo.phones[t.dataset.sell];
      const qty = Number(t.dataset.qty);
      const payload = { lines: [{ productId: 'rice', qty, pricePaisa: 9000 }] };
      p.replica.record(OP.SALE_RECORD, payload);
      p.lww.record(OP.SALE_RECORD, payload);
      demo.sold += qty;
      demo.salesCount = (demo.salesCount ?? 0) + 1;
      demo.log.push(`${NAMES[p.id]} sold ${qty}${p.online ? '' : ' (offline)'}`);
    } else if (t.dataset.sync) {
      const p = demo.phones[t.dataset.sync];
      const entry = await p.engine.sync();
      syncLww(p.lww, demo.lwwRelay);
      p.syncedSeq = p.replica.clock[p.id] ?? 0;
      p.lastBytes = entry.bytesSent + entry.bytesReceived;
      const warn = entry.merge?.oversold?.length ? ' · oversold warning' : '';
      demo.log.push(`${NAMES[p.id]} synced: sent ${entry.opsSent}, received ${entry.opsReceived}, ${p.lastBytes} B${warn}`);
    } else if (t.hasAttribute('data-reset')) {
      demo = await newDemo();
    }
    await renderDemo();
  });
  demoRoot.addEventListener('change', async (e) => {
    const id = e.target.dataset.online;
    if (!id) return;
    demo.phones[id].online = e.target.checked;
    demo.log.push(`${NAMES[id]} is ${e.target.checked ? 'back online' : 'offline'}`);
    await renderDemo();
  });
}

// ============================================================== results

function drawChart() {
  const el = $('#loss-chart');
  if (!el) return;
  const data = [
    { devices: 2, crdt: 0, lww: 50 },
    { devices: 3, crdt: 0, lww: 66 },
    { devices: 4, crdt: 0, lww: 74 },
    { devices: 6, crdt: 0, lww: 83 },
    { devices: 8, crdt: 0, lww: 86 },
  ];
  const W = 640;
  const H = 260;
  const L = 40;
  const B = 34;
  const top = 16;
  const ph = H - B - top;
  const group = (W - L) / data.length;
  const bw = Math.min(34, group / 3.2);
  const y = (v) => top + ph - (v / 100) * ph;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sales lost: KhataSync 0% at every phone count; last write wins 50% with 2 phones rising to 86% with 8.">`;
  for (const v of [0, 25, 50, 75, 100]) {
    svg += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="#e1e7e3"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v}%</text>`;
  }
  data.forEach((d, i) => {
    const cx = L + group * i + group / 2;
    const crdtH = Math.max(3, (d.crdt / 100) * ph);
    svg += `<rect class="bar" x="${cx - bw - 3}" y="${top + ph - crdtH}" width="${bw}" height="${crdtH}" rx="4" fill="#2fbf87"/>`;
    svg += `<text class="val" x="${cx - bw / 2 - 3}" y="${top + ph - crdtH - 6}" text-anchor="middle">0%</text>`;
    svg += `<rect class="bar" x="${cx + 3}" y="${y(d.lww)}" width="${bw}" height="${(d.lww / 100) * ph}" rx="4" fill="#c2410c"/>`;
    svg += `<text class="val" x="${cx + 3 + bw / 2}" y="${y(d.lww) - 6}" text-anchor="middle">${d.lww}%</text>`;
    svg += `<text x="${cx}" y="${H - 12}" text-anchor="middle">${d.devices} phones</text>`;
  });
  el.innerHTML = `${svg}</svg>`;
}

function countUp(el) {
  const target = Number(el.dataset.count);
  const suffix = el.dataset.suffix ?? '%';
  const decimals = String(target).includes('.') ? 1 : 0;
  if (reduceMotion || target === 0) {
    el.textContent = `${target}${suffix}`;
    return;
  }
  const final = `${target}${suffix}`;
  const start = performance.now();
  let done = false;
  // The real number must always end up on screen, even if animation frames are paused.
  setTimeout(() => {
    done = true;
    el.textContent = final;
  }, 1350);
  const step = (now) => {
    if (done) return;
    const k = Math.min(1, (now - start) / 1200);
    el.textContent = k < 1 ? `${(target * (1 - (1 - k) ** 3)).toFixed(decimals)}${suffix}` : final;
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/**
 * Fade sections in as they come into view. Anything at or above the bottom of the screen is
 * revealed, so jumping down with a nav link never leaves skipped sections hidden.
 */
function setupReveal() {
  const targets = [...document.querySelectorAll('.compare-card, .step, .stat, .chart-card, .feature, .demo-phone, .demo-panel')];
  const show = (t) => {
    t.classList.add('in');
    if (t.classList.contains('stat')) countUp($('.stat-num', t));
    if (t.classList.contains('chart-card')) $('#loss-chart').classList.add('in');
  };
  if (reduceMotion) {
    targets.forEach(show);
    return;
  }
  let pending = targets.filter((t) => t.getBoundingClientRect().top > innerHeight); // below the fold at load
  targets.filter((t) => !pending.includes(t)).forEach(show);
  pending.forEach((t, i) => {
    t.classList.add('reveal');
    t.style.transitionDelay = `${(i % 4) * 70}ms`;
  });
  const check = () => {
    const line = innerHeight * 0.88;
    pending = pending.filter((t) => {
      if (t.getBoundingClientRect().top < line) {
        show(t);
        return false;
      }
      return true;
    });
    if (pending.length === 0) {
      removeEventListener('scroll', onScroll);
      clearInterval(poll);
    }
  };
  // Scroll events are tied to painting; a slow timer also catches cases where they do not fire.
  const poll = setInterval(check, 500);
  let queued = false;
  const onScroll = () => {
    if (queued) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      check();
    }, 60);
  };
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll);
  check();
}

// ============================================================== start

const yearEl = document.getElementById('year');
if (yearEl) yearEl.textContent = String(new Date().getFullYear());

drawChart();
setupReveal();
runClockDemo();
setupDemo();
runHero();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
}
