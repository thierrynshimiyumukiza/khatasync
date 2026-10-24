// Customer catalogue (shop.html): pick products and send the order to the shop on WhatsApp.
//
// The catalogue arrives inside the link (after '#'), so the page works without any server and,
// once opened, offline. If the shop put its catalogue online, fresh prices and photos are fetched
// when there is a connection. The order itself travels as a WhatsApp message whose link opens
// the shop's KhataSync app; nothing here talks to the shop's records.
import '../style.css';
import './catalogue.css';
import { keepNgrokUpdatesWorking } from '../ngrok.js';
import { decodeCatalogue, newOrderId, orderMessage, whatsappLink, takaText, waNumber } from '../orders.js';

const root = document.getElementById('shop');
const STORE_KEY = 'khatasync-catalogue';
const ME_KEY = 'khatasync-customer';

const state = { catalogue: null, photos: {}, logo: null, cart: new Map(), query: '', orderId: null };

const esc = (v) =>
  String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

function load(key) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage blocked: the page still works, it just forgets
  }
}

function badge(p) {
  const img = state.photos[p.productId];
  if (img) return `<img class="badge photo" src="${img}" alt="" />`;
  const letters = (p.name.match(/\p{L}+/gu) ?? [p.name]).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  let h = 0;
  for (const c of p.productId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `<span class="badge" style="--hue:${h % 360}" aria-hidden="true">${esc(letters)}</span>`;
}

function items() {
  return [...state.cart].filter(([, q]) => q > 0).map(([productId, qty]) => ({ productId, qty }));
}

function total() {
  const byId = Object.fromEntries(state.catalogue.products.map((p) => [p.productId, p]));
  return items().reduce((a, i) => a + i.qty * (byId[i.productId]?.pricePaisa ?? 0), 0);
}

function draw() {
  const c = state.catalogue;
  if (!c) {
    root.innerHTML = `<div class="card empty"><h1>Link incomplete</h1><p class="muted">Ask the shop to send the catalogue link again.</p></div>`;
    return;
  }
  const q = state.query.trim().toLowerCase();
  const list = c.products.filter((p) => !q || p.name.toLowerCase().includes(q));
  const count = items().reduce((a, i) => a + i.qty, 0);
  const me = load(ME_KEY) ?? {};
  root.innerHTML = `
    <header class="cat-head">
      ${state.logo ? `<img class="cat-logo" src="${state.logo}" alt="" />` : ''}
      <div><h1>${esc(c.shop)}</h1><p class="muted small">Pick what you need, then send the order on WhatsApp.</p></div>
    </header>
    ${c.products.length > 8 ? `<input type="search" class="cat-search" id="cat-search" placeholder="Search" value="${esc(state.query)}" aria-label="Search products" />` : ''}
    <ul class="cat-list">
      ${list
        .map((p) => {
          const n = state.cart.get(p.productId) ?? 0;
          return `<li class="${n ? 'in' : ''}">
            ${badge(p)}
            <div class="grow"><div class="name">${esc(p.name)}</div><div class="small muted">${takaText(p.pricePaisa)} per ${esc(p.unit)}</div></div>
            ${
              n
                ? `<div class="stepper"><button type="button" class="icon-btn" data-dec="${esc(p.productId)}" aria-label="One less ${esc(p.name)}">−</button><span class="step-qty">${n}</span><button type="button" class="icon-btn" data-inc="${esc(p.productId)}" aria-label="One more ${esc(p.name)}">+</button></div>`
                : `<button type="button" class="secondary" data-inc="${esc(p.productId)}" aria-label="Add ${esc(p.name)}">Add</button>`
            }
          </li>`;
        })
        .join('')}
    </ul>
    ${list.length ? '' : '<p class="muted center">Nothing matches.</p>'}
    <section class="card cat-me">
      <label for="cat-name">Your name <span class="muted small">(optional)</span></label>
      <input id="cat-name" maxlength="60" value="${esc(me.name ?? '')}" autocomplete="name" />
      <label for="cat-phone">Your WhatsApp number <span class="muted small">(optional, so the shop can reply)</span></label>
      <input id="cat-phone" type="tel" inputmode="tel" maxlength="20" value="${esc(me.phone ?? '')}" autocomplete="tel" />
      ${c.note ? `<p class="small muted">${esc(c.note)}</p>` : ''}
      <p class="small muted">Prices may change; the shop confirms your total. Nothing is paid here.</p>
    </section>
    <div class="cat-bar">
      <div class="grow"><b>${takaText(total())}</b><div class="small muted">${count} item${count === 1 ? '' : 's'}</div></div>
      <button type="button" data-send ${count ? '' : 'disabled'}>Order on WhatsApp</button>
    </div>`;
}

function change(productId, delta) {
  const n = Math.max(0, (state.cart.get(productId) ?? 0) + delta);
  if (n) state.cart.set(productId, n);
  else state.cart.delete(productId);
  state.orderId = null; // a changed cart is a new order; sending the same cart again keeps its number
  draw();
}

root.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.inc) change(b.dataset.inc, 1);
  if (b.dataset.dec) change(b.dataset.dec, -1);
  if (b.hasAttribute('data-send')) {
    const c = state.catalogue;
    const name = root.querySelector('#cat-name').value.trim();
    const phone = root.querySelector('#cat-phone').value.trim();
    save(ME_KEY, { name, phone });
    state.orderId ??= newOrderId();
    const order = { orderId: state.orderId, items: items(), customer: name || null, phone: waNumber(phone) };
    const text = orderMessage({ shop: c.shop, order, products: c.products, app: c.app });
    // WhatsApp keeps the message until the phone has signal, so this works offline too.
    location.href = whatsappLink(c.wa, text);
  }
});

root.addEventListener('input', (e) => {
  if (e.target.id !== 'cat-search') return;
  state.query = e.target.value;
  draw();
  const input = root.querySelector('#cat-search');
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
});

/** Fresh prices, photos and the logo, when the shop put its catalogue online and we have a connection. */
async function refresh() {
  const c = state.catalogue;
  if (!c?.publicId || !c.server) return;
  try {
    const res = await fetch(`${c.server}/api/catalogue/${encodeURIComponent(c.publicId)}`, { headers: { 'ngrok-skip-browser-warning': '1' } });
    if (!res.ok) return;
    const online = await res.json();
    state.catalogue = {
      ...c,
      shop: online.shop,
      wa: online.wa,
      note: online.note ?? '',
      products: online.products.map((p) => ({ productId: p.i, name: p.n, unit: p.u, pricePaisa: p.p })),
    };
    state.photos = Object.fromEntries(online.products.filter((p) => p.img).map((p) => [p.i, p.img]));
    state.logo = online.logo ?? null;
    save(STORE_KEY, { catalogue: state.catalogue, photos: state.photos, logo: state.logo });
    draw();
  } catch {
    // offline or the shop's server is off: the link's own catalogue is used
  }
}

function start() {
  keepNgrokUpdatesWorking();
  const encoded = new URLSearchParams(location.hash.slice(1)).get('c');
  const saved = load(STORE_KEY);
  try {
    state.catalogue = encoded ? decodeCatalogue(encoded) : (saved?.catalogue ?? null);
  } catch {
    state.catalogue = saved?.catalogue ?? null;
  }
  // Photos saved from an earlier visit to the same shop.
  if (saved && state.catalogue && saved.catalogue?.shop === state.catalogue.shop) {
    state.photos = saved.photos ?? {};
    state.logo = saved.logo ?? null;
  }
  if (state.catalogue && encoded) save(STORE_KEY, { catalogue: state.catalogue, photos: state.photos, logo: state.logo });
  document.title = state.catalogue ? `${state.catalogue.shop} · Order on WhatsApp` : 'Order on WhatsApp';
  draw();
  refresh();
  if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
}

start();
