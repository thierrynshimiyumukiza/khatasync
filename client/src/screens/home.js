// Home dashboard: how today is going, what needs attention, and what just happened.
import { oversoldProducts, shopProfile, isCounted, profitBetween, moneyBalances } from '@khatasync/core';
import { esc, taka, clockTime, deviceName, productBadge, icon, animateCounters, avatar, saleTags } from '../ui.js';
import { dayTotals, percentChange, lastDays, lowStock, recentSales, productRanking, greeting, LOW_STOCK_AT } from '../stats.js';
import { sparkline, rankBars } from '../charts.js';

let seenSales = null; // sale keys already shown, so new arrivals can slide in

/**
 * Warning for oversold products that are still on sale. Products no longer sold get a one-line
 * note instead, so an old product cannot crowd out the rest of the screen.
 */
export function oversoldBanner(ledger) {
  const active = new Set(Object.values(ledger.products).filter((p) => p.fields.active?.value !== false).map((p) => p.productId));
  const oversold = oversoldProducts(ledger);
  const selling = oversold.filter((p) => active.has(p.productId));
  const retired = oversold.filter((p) => !active.has(p.productId));
  let html = '';
  if (selling.length) {
    html += `
      <div class="banner warn" role="alert">
        <strong>${icon('alert')} Check stock: more was sold than recorded</strong>
        ${selling.map((p) => `${esc(p.name)} is short by ${p.oversoldBy}.`).join(' ')}
        Count the shelf and record a stock arrival or loss to correct it.
        <div class="actions"><a class="btn secondary" href="#/stock">Open stock</a></div>
      </div>`;
  }
  if (retired.length) {
    html += `<p class="note">${retired.length === 1 ? `${esc(retired[0].name)} (no longer sold) is` : `${retired.length} products no longer sold are`} below zero in stock.</p>`;
  }
  return html;
}

/** Greeting, shop logo and name. The owner's phone greets the owner by first name. */
function header(store) {
  const shop = shopProfile(store.replica.ledger);
  const first = store.device.isOwner && shop.ownerName ? `, ${esc(shop.ownerName.split(/\s+/)[0])}` : '';
  const nudge =
    store.device.isOwner && !shop.shopName
      ? `<a class="card attention" href="#/profile">
           <span class="attention-icon">${icon('store')}</span>
           <span class="grow"><span class="name">Add your shop details</span>
             <span class="small muted">Shop name, your name and a logo, shown on every phone.</span></span>
           ${icon('forward')}
         </a>`
      : '';
  return `
    <p class="eyebrow">${greeting()}${first}</p>
    <a class="shop-head" href="#/profile" aria-label="Shop profile">
      ${shop.logo ? avatar(shop.logo, 'store', { square: true }) : ''}
      <h1>${esc(shop.shopName || store.device.label || 'KhataSync')}</h1>
    </a>
    ${nudge}`;
}

/** Today's profit, once costs are known. Says so when some items sold had no cost recorded. */
function profitLine(ledger, from) {
  const p = profitBetween(ledger, from, from + 86_400_000);
  // Cash in the drawer, once the shop has recorded the money it started with.
  const cash = Object.keys(ledger.moves ?? {}).length
    ? `<a class="profit-line" href="#/money"><span class="muted small">Cash in drawer</span> <b class="${moneyBalances(ledger).cash < 0 ? 'negative' : ''}">${taka(moneyBalances(ledger).cash)}</b></a>`
    : '';
  if (p.revenuePaisa === 0 && p.expensesPaisa === 0) return cash;
  if (p.cogsPaisa === 0 && p.uncostedQty > 0) {
    return `<a class="small muted profit-line" href="#/stock">Add what you paid for stock to see your profit</a>${cash}`;
  }
  return `<a class="profit-line" href="#/reports"><span class="muted small">Profit today</span> <b class="${p.netPaisa < 0 ? 'negative' : ''}">${taka(p.netPaisa)}</b>${
    p.uncostedQty ? ' <span class="small muted">(some items have no cost)</span>' : ''
  }</a>${cash}`;
}

function changeChip(today, yesterday) {
  const pct = percentChange(yesterday, today);
  if (pct === null) return '<span class="chip neutral">Nothing yesterday to compare</span>';
  if (pct === 0) return '<span class="chip neutral">Same as yesterday</span>';
  const up = pct > 0;
  return `<span class="chip ${up ? 'up' : 'down'}">${up ? '▲' : '▼'} ${Math.abs(pct)}% vs yesterday</span>`;
}

export function render(ctx) {
  const { store } = ctx;
  const ledger = store.replica.ledger;
  const hasProducts = Object.keys(ledger.products).length > 0;
  const today = dayTotals(ledger, Date.now(), 0);
  const yesterday = dayTotals(ledger, Date.now(), -1);
  const week = lastDays(ledger, 7);
  const low = lowStock(ledger);
  const recent = recentSales(ledger, 5);
  const top = productRanking(ledger, today.from, today.from + 86_400_000).slice(0, 4);
  const names = Object.fromEntries(Object.values(ledger.products).map((p) => [p.productId, p.fields.name?.value ?? '?']));
  const firstVisit = seenSales === null;
  const fresh = new Set(firstVisit ? [] : recent.filter((s) => !seenSales.has(s.key)).map((s) => s.key));
  seenSales = new Set(Object.keys(ledger.sales));

  if (!hasProducts) {
    return `
      ${header(store)}
      <div class="card empty hero-empty">
        <div class="empty-icon">${icon('box')}</div>
        <div class="empty-title">Add your first product</div>
        Add the things you sell with their price and how many you have. Then tap Sell to record sales, even offline.
        <div class="actions"><a class="btn" href="#/products?add=1">Add a product</a></div>
      </div>`;
  }

  const attention = `${oversoldBanner(ledger)}${
    low.length
      ? `<a class="card attention" href="#/stock">
           <span class="attention-icon">${icon('box')}</span>
           <span class="grow"><span class="name">Running low</span>
             <span class="small muted">${low.slice(0, 3).map((p) => `${esc(p.name)}: ${p.qty} left`).join(' · ')}${low.length > 3 ? ` · +${low.length - 3} more` : ''}</span></span>
           ${icon('forward')}
         </a>`
      : ''
  }`;

  return `
    ${header(store)}
    <div class="dash">
      <div class="dash-main">
        <section class="card hero-card" aria-label="Sales today">
          <div class="hero-top">
            <div>
              <div class="muted small">Sales today</div>
              <div class="hero-value" data-countup="${today.totalPaisa}" data-format="taka">${taka(today.totalPaisa)}</div>
              ${changeChip(today.totalPaisa, yesterday.totalPaisa)}
              ${profitLine(ledger, today.from)}
            </div>
            <div class="hero-spark">${sparkline(week.map((d) => d.totalPaisa), { label: 'Sales over the last 7 days' })}<div class="small muted">Last 7 days</div></div>
          </div>
        </section>
        <div class="tiles">
          <a class="tile" href="#/sales"><span class="tile-value" data-countup="${today.count}">${today.count}</span><span class="tile-label">Sales</span></a>
          <a class="tile" href="#/reports"><span class="tile-value" data-countup="${today.items}">${today.items}</span><span class="tile-label">Items sold</span></a>
          <a class="tile ${low.length ? 'tile-warn' : ''}" href="#/stock"><span class="tile-value">${low.length}</span><span class="tile-label">Low stock</span></a>
        </div>
        ${attention ? `<h2>Needs attention</h2>${attention}` : ''}
      </div>
      <div class="dash-side">
        <h2>Recent sales</h2>
        <div class="card">
          ${
            recent.length
              ? `<ul class="list">${recent
                  .map((s) => {
                    const first = s.lines[0];
                    return `<li class="${fresh.has(s.key) ? 'slide-in' : ''}">
                      ${productBadge(names[first.productId] ?? '?', first.productId)}
                      <div class="grow"><div class="name">${s.lines.map((l) => `${l.qty} × ${esc(names[l.productId] ?? '?')}`).join(', ')}</div>
                        <div class="small muted">${clockTime(s.deviceTime)} · ${esc(deviceName(store, s.deviceId))}${saleTags(s)}</div></div>
                      <div class="right">${isCounted(s) ? `<b>${taka(s.totalPaisa)}</b>` : `<s class="muted">${taka(s.totalPaisa)}</s>`}</div>
                    </li>`;
                  })
                  .join('')}</ul>
                 <a class="see-all" href="#/sales">See all sales ${icon('forward')}</a>`
              : '<div class="empty small">No sales yet. Tap <b>Sell</b> below to record one.</div>'
          }
        </div>
        <h2>Top products today</h2>
        <div class="card">${rankBars(
          top.map((r) => ({ name: r.name, value: r.qty, display: `${r.qty} sold · ${taka(r.totalPaisa)}` })),
          { empty: 'No sales today yet.' },
        )}</div>
      </div>
    </div>
    <p class="small muted center">Low stock means ${LOW_STOCK_AT} or fewer left.</p>`;
}

export function mount(root) {
  animateCounters(root);
}
