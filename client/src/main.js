// KhataSync app shell: status bar, bottom navigation, hash router.
import './style.css';
import { ShopStore } from './shopStore.js';
import { esc, icon, timeAgo, toast, connectionState } from './ui.js';
import { applyPrefs } from './prefs.js';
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
import * as settings from './screens/settings.js';

const SCREENS = { setup, home, sell, products, stock, sales, sync, usage, devices, reports, more, inspector, lab, settings };
const TABS = [
  ['home', 'Home', 'home'],
  ['sell', 'Sell', 'sell'],
  ['products', 'Products', 'products'],
  ['sync', 'Sync', 'sync'],
  ['more', 'More', 'more'],
];
const UNDER_MORE = new Set(['stock', 'sales', 'usage', 'devices', 'reports', 'inspector', 'lab', 'settings']);
// Screens with no unsaved input, safe to redraw whenever the shop data or connection changes.
const LIVE = new Set([home]);

const app = document.getElementById('app');
let store;
let current = null;
let online = navigator.onLine;
let updateReady = false;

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
  const conn = connectionState(store, online);
  return `<div class="status ${conn.key === 'online' ? '' : 'offline'}" role="status" aria-live="polite">
    <span class="dot" aria-hidden="true"></span>
    <span class="grow">${esc(conn.label)} · synced ${esc(timeAgo(store.lastSuccessfulSync))}</span>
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
  // Keep live screens in step with the status bar (for example after the first server check).
  if (current && LIVE.has(current)) {
    const main = app.querySelector('main');
    const ctx = context(parseRoute().params);
    main.innerHTML = current.render(ctx);
    current.mount?.(main, ctx);
    if (updateReady) showUpdateBanner();
  }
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
  if (updateReady) showUpdateBanner();
  window.scrollTo(0, 0);
}

async function autoSync() {
  // Only when the user turned it on; then no confirmation is asked.
  if (!store.registered || !store.settings.autoSync || store.syncing) return;
  try {
    const entry = await store.sync();
    // Warn only when this sync changed the stock of an oversold product, not on every sync.
    const changed = new Set(entry.merge?.changedProducts ?? []);
    const newlyOversold = (entry.merge?.oversold ?? []).filter((p) => changed.has(p.productId));
    if (newlyOversold.length) toast(`Check stock: ${newlyOversold.map((p) => p.name).join(', ')} oversold`, { error: true, ms: 5000 });
    else if (entry.opsReceived || entry.opsSent) toast(`Synced automatically: ${entry.opsSent} sent, ${entry.opsReceived} received`);
  } catch {
    // Stay quiet: the status bar still shows the time of the last successful sync.
  }
}

async function start() {
  applyPrefs();
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyPrefs());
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

  // Ask the browser not to evict our data on low storage.
  navigator.storage?.persist?.().catch(() => {});

  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    // A new version takes over in the background; offer a reload instead of interrupting a sale.
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return;
      updateReady = true;
      showUpdateBanner();
    });
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  }
  route();
  if (online) {
    await store.checkServer(); // one small request, so the status bar is accurate from the start
    updateChrome();
    autoSync();
  }
}

function showUpdateBanner() {
  if (document.querySelector('.update-banner')) return;
  const bar = document.createElement('div');
  bar.className = 'banner ok update-banner';
  bar.setAttribute('role', 'status');
  bar.innerHTML = '<div class="row"><div class="grow">A new version of KhataSync is ready.</div><button type="button" class="secondary">Reload</button></div>';
  bar.querySelector('button').addEventListener('click', () => location.reload());
  app.querySelector('main')?.prepend(bar);
}

start();
