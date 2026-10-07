// KhataSync app shell: status bar, bottom navigation, hash router.
import './style.css';
import { ShopStore } from './shopStore.js';
import { esc, icon, timeAgo, toast } from './ui.js';
import * as setup from './screens/setup.js';
import * as home from './screens/home.js';
import * as sell from './screens/sell.js';
import * as products from './screens/products.js';
import * as stock from './screens/stock.js';
import * as sales from './screens/sales.js';
import * as sync from './screens/sync.js';
import * as usage from './screens/usage.js';
import * as devices from './screens/devices.js';
import * as reports from './screens/reports.js';
import * as more from './screens/more.js';
import * as inspector from './screens/inspector.js';
import * as lab from './screens/lab.js';

const SCREENS = { setup, home, sell, products, stock, sales, sync, usage, devices, reports, more, inspector, lab };
const TABS = [
  ['home', 'Home', 'home'],
  ['sell', 'Sell', 'sell'],
  ['products', 'Products', 'products'],
  ['sync', 'Sync', 'sync'],
  ['more', 'More', 'more'],
];
const UNDER_MORE = new Set(['stock', 'sales', 'usage', 'devices', 'reports', 'inspector', 'lab']);

const app = document.getElementById('app');
let store;
let current = null;
let online = navigator.onLine;

function parseRoute() {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  return { name: path || 'home', params: new URLSearchParams(query) };
}

function navigate(hash, { replace = false } = {}) {
  if (replace) history.replaceState(null, '', hash);
  else location.hash = hash;
  if (replace) route();
}

function statusBar() {
  const unsynced = store.unsyncedCount;
  const reachable = online && store.serverReachable !== false;
  return `<div class="status ${reachable ? '' : 'offline'}" role="status" aria-live="polite">
    <span class="dot" aria-hidden="true"></span>
    <span class="grow">${online ? (store.serverReachable === false ? 'Server not reachable' : 'Online') : 'Offline'} · synced ${esc(timeAgo(store.lastSuccessfulSync))}</span>
    ${store.syncing ? '<span class="pill">Syncing…</span>' : unsynced ? `<span class="pill">${unsynced} not synced</span>` : ''}
  </div>`;
}

function tabs(active) {
  const tab = UNDER_MORE.has(active) ? 'more' : active;
  return `<nav class="tabs" aria-label="Main"><div class="inner">${TABS.map(
    ([name, label, ic]) => `<a href="#/${name}" class="${tab === name ? 'active' : ''}" ${tab === name ? 'aria-current="page"' : ''}>${icon(ic)}<span>${label}</span></a>`,
  ).join('')}</div></nav>`;
}

function updateChrome() {
  const bar = app.querySelector('.status');
  if (bar) bar.outerHTML = statusBar();
}

function context(params) {
  return { store, online, params, navigate, rerender: route };
}

function route() {
  let { name, params } = parseRoute();
  if (!store.registered && name !== 'setup' && name !== 'lab') name = 'setup';
  if (store.registered && name === 'setup') name = 'home';
  const screen = SCREENS[name] ?? home;
  if (current && current !== screen) current.leave?.();
  current = screen;
  const ctx = context(params);
  app.innerHTML = `
    ${store.registered ? statusBar() : ''}
    <main id="main" tabindex="-1">${screen.render(ctx)}</main>
    ${store.registered ? tabs(name) : ''}`;
  screen.mount?.(app.querySelector('main'), ctx);
  window.scrollTo(0, 0);
}

async function autoSync() {
  // FR49: only when the user turned it on; FR54 allows syncing without confirmation then.
  if (!store.registered || !store.settings.autoSync || store.syncing) return;
  try {
    const entry = await store.sync();
    if (entry.opsReceived || entry.opsSent) toast(`Synced automatically: ${entry.opsSent} sent, ${entry.opsReceived} received`);
    if (entry.merge?.oversold?.length) toast('Check stock: some products were oversold', { error: true, ms: 5000 });
  } catch {
    // Stay quiet: the status bar still shows the time of the last successful sync.
  }
}

async function start() {
  try {
    store = await ShopStore.open({ baseUrl: '' });
  } catch (error) {
    app.innerHTML = `<main><h1>KhataSync could not start</h1><p>${esc(error.message)}</p><p class="muted">Storage may be blocked in this browser (for example in a private window).</p></main>`;
    return;
  }
  store.subscribe(updateChrome);
  if (store.rebuiltOnLoad) toast('Figures were recalculated from your records after an interrupted save.');

  addEventListener('hashchange', route);
  addEventListener('online', () => {
    online = true;
    updateChrome();
    autoSync();
  });
  addEventListener('offline', () => {
    online = false;
    updateChrome();
  });
  setInterval(updateChrome, 30_000); // keeps "synced N min ago" current

  // Ask the browser not to evict our data on low storage (supports NFR18).
  navigator.storage?.persist?.().catch(() => {});

  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  route();
  if (online) autoSync();
}

start();
