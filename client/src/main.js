// KhataSync app shell: status bar, sync strip, navigation (bottom bar on phones, side menu on wide
// screens), hash router, pull-to-sync and screen transitions.
import './style.css';
import './layout.css';
import { ShopStore } from './shopStore.js';
import { esc, icon, timeAgo, toast, connectionState, haptic, friendlyError } from './ui.js';
import { applyPrefs } from './prefs.js';
import { keepNgrokUpdatesWorking } from './ngrok.js';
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
import * as tour from './screens/tour.js';
import * as profile from './screens/profile.js';
import * as order from './screens/order.js';
import * as orders from './screens/orders.js';
import * as expenses from './screens/expenses.js';
import * as money from './screens/money.js';
import * as books from './screens/books.js';

const SCREENS = { setup, home, sell, products, stock, sales, sync, usage, devices, reports, more, inspector, lab, settings, tour, profile, order, orders, expenses, money, books };
// Bottom bar: Sell sits in the middle as a raised button.
const TABS = [
  ['home', 'Home', 'home'],
  ['products', 'Products', 'products'],
  ['sell', 'Sell', 'sell'],
  ['sync', 'Sync', 'sync'],
  ['more', 'More', 'more'],
];
// Extra entries shown only in the side menu on wide screens.
const SIDE_EXTRA = [
  ['stock', 'Stock', 'box'],
  ['sales', 'Sales', 'receipt'],
  ['reports', 'Reports', 'chart'],
];
const UNDER_MORE = new Set(['stock', 'sales', 'usage', 'devices', 'reports', 'inspector', 'lab', 'settings', 'profile', 'order', 'orders', 'expenses', 'money', 'books']);
// Screens with no unsaved input, safe to redraw whenever the shop data or connection changes.
const LIVE = new Set([home]);
// Screens where pulling down starts a sync.
const PULL_TO_SYNC = new Set([home, sales, stock, products, sync]);

const app = document.getElementById('app');
let store;
let current = null;
let currentName = null;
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
  const conn = connectionState(store, online);
  return `<div class="status ${conn.key === 'online' ? '' : 'offline'}" role="status" aria-live="polite">
    <span class="dot" aria-hidden="true"></span>
    <span class="grow">${esc(conn.label)} · synced ${esc(timeAgo(store.lastSuccessfulSync))}</span>
    ${store.syncing ? '<span class="pill">Syncing…</span>' : ''}
  </div>`;
}

/** Shown only when something is waiting to be sent; replaces the old duplicate status card. */
function syncStrip() {
  const n = store.unsyncedCount;
  if (!n || currentName === 'sync') return '';
  return `<a class="sync-strip" href="#/sync">${icon('sync')}<span class="grow">${n} ${n === 1 ? 'entry' : 'entries'} waiting to sync</span><b>Sync</b></a>`;
}

function navBar(active) {
  const tab = UNDER_MORE.has(active) && !SIDE_EXTRA.some(([n]) => n === active) ? 'more' : active;
  const item = ([name, label, ic]) =>
    `<a href="#/${name}" class="${name === 'sell' ? 'nav-sell' : ''} ${tab === name ? 'active' : ''}" ${tab === name ? 'aria-current="page"' : ''}>${
      name === 'sell' ? `<span class="sell-fab">${icon(ic)}</span>` : icon(ic)
    }<span>${label}</span></a>`;
  return `<nav class="tabs" aria-label="Main">
    <div class="side-brand"><img src="/icons/icon-192.png" alt="" width="28" height="28" /><span>KhataSync</span></div>
    <div class="inner">
      ${TABS.map(item).join('')}
      <div class="side-only">${SIDE_EXTRA.map(item).join('')}</div>
    </div>
  </nav>`;
}

function updateChrome() {
  const bar = app.querySelector('.status');
  if (bar) bar.outerHTML = statusBar();
  const strip = app.querySelector('.strip-slot');
  if (strip) strip.innerHTML = syncStrip();
  // Keep live screens in step with the status bar (for example after a sync in the background).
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
  if (!store.registered && name !== 'setup' && name !== 'lab' && name !== 'tour') name = tour.tourDone() ? 'setup' : 'tour';
  if (store.registered && (name === 'setup' || name === 'tour')) name = 'home';
  const screen = SCREENS[name] ?? home;
  if (current && current !== screen) current.leave?.();
  current = screen;
  currentName = name;
  const ctx = context(params);
  const shell = store.registered;
  app.classList.toggle('with-nav', shell);
  app.innerHTML = `
    ${shell ? navBar(name) : ''}
    <div class="content">
      ${shell ? statusBar() : ''}
      ${shell ? `<div class="strip-slot">${syncStrip()}</div>` : ''}
      <div class="pull-indicator" aria-hidden="true">${icon('sync')}</div>
      <main id="main" tabindex="-1" class="screen-in">${screen.render(ctx)}</main>
    </div>`;
  screen.mount?.(app.querySelector('main'), ctx);
  if (updateReady) showUpdateBanner();
  window.scrollTo(0, 0);
  document.title = name === 'home' ? 'KhataSync' : `${name[0].toUpperCase()}${name.slice(1)} · KhataSync`;
}

async function syncNow({ quiet = false } = {}) {
  if (!store.registered || store.syncing) return;
  try {
    const entry = await store.sync();
    // Warn only when this sync changed the stock of an oversold product, not on every sync.
    const changed = new Set(entry.merge?.changedProducts ?? []);
    const newlyOversold = (entry.merge?.oversold ?? []).filter((p) => changed.has(p.productId));
    if (newlyOversold.length) toast(`Check stock: ${newlyOversold.map((p) => p.name).join(', ')} oversold`, { error: true, ms: 5000 });
    else if (!quiet || entry.opsReceived || entry.opsSent) toast(`Synced: ${entry.opsSent} sent, ${entry.opsReceived} received`, { success: true });
  } catch (error) {
    if (!quiet) toast(friendlyError(error), { error: true, ms: 4000 });
  }
}

async function autoSync() {
  // Only when the user turned it on; then no confirmation is asked.
  if (!store.registered || !store.settings.autoSync) return;
  await syncNow({ quiet: true });
}

/** Pull down at the top of a list screen to sync (the user started it, so no extra confirmation). */
function setupPullToSync() {
  let startY = null;
  let pulled = 0;
  const THRESHOLD = 80;
  const indicator = () => app.querySelector('.pull-indicator');
  addEventListener('touchstart', (e) => {
    startY = window.scrollY <= 0 && PULL_TO_SYNC.has(current) && store.registered && !document.querySelector('.overlay') ? e.touches[0].clientY : null;
    pulled = 0;
  }, { passive: true });
  addEventListener('touchmove', (e) => {
    if (startY === null) return;
    pulled = Math.max(0, e.touches[0].clientY - startY);
    const el = indicator();
    if (!el) return;
    el.style.transform = `translateY(${Math.min(pulled, 110) * 0.6}px) rotate(${pulled * 2}deg)`;
    el.style.opacity = String(Math.min(1, pulled / THRESHOLD));
    el.classList.toggle('ready', pulled >= THRESHOLD);
  }, { passive: true });
  addEventListener('touchend', async () => {
    if (startY === null) return;
    const el = indicator();
    const go = pulled >= THRESHOLD;
    startY = null;
    if (!el) return;
    if (!go) {
      el.style.transform = '';
      el.style.opacity = '0';
      return;
    }
    haptic(15);
    el.classList.add('spinning');
    if (!online) toast('You are offline. Sync when a connection is back.', { error: true });
    else await syncNow();
    el.classList.remove('spinning', 'ready');
    el.style.transform = '';
    el.style.opacity = '0';
  });
}

async function start() {
  keepNgrokUpdatesWorking();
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
  setInterval(() => {
    const bar = app.querySelector('.status');
    if (bar) bar.outerHTML = statusBar(); // keeps "synced N min ago" current without redrawing screens
  }, 30_000);
  setupPullToSync();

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
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        // An installed app is often resumed, not reopened, so the browser would rarely look for a
        // new version. Look when the app comes back to the screen (at most every 10 minutes).
        let lastCheck = Date.now();
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState !== 'visible' || !navigator.onLine || Date.now() - lastCheck < 600_000) return;
          lastCheck = Date.now();
          reg.update().catch(() => {});
        });
      })
      .catch(() => {});
  }
  openSharedText();
  route();
  if (online) {
    await store.checkServer(); // one small request, so the status bar is accurate from the start
    autoSync();
  }
}

/**
 * "Share to KhataSync" from WhatsApp: Android opens /app/?text=…&url=… (manifest share_target).
 * The shared message is moved into the order screen and removed from the address bar.
 */
function openSharedText() {
  const q = new URLSearchParams(location.search);
  const text = [q.get('title'), q.get('text'), q.get('url')].filter(Boolean).join('\n').trim();
  if (!text) return;
  history.replaceState(null, '', `/app/#/order?${new URLSearchParams({ text })}`);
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
