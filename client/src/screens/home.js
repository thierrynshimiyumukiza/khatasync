// Home: today's sales, connection state, oversell warnings and the main "Record sale" action.
import { salesBetween, oversoldProducts } from '@khatasync/core';
import { esc, taka, timeAgo, todayString, dayRange, connectionState } from '../ui.js';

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
        <strong>Check stock: more was sold than recorded</strong>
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

export function render(ctx) {
  const { store } = ctx;
  const [from, to] = dayRange(todayString());
  const today = salesBetween(store.replica.ledger, from, to);
  const unsynced = store.unsyncedCount;
  const conn = connectionState(store, ctx.online);
  return `
    <h1>${esc(store.device.label || 'KhataSync')}</h1>
    ${oversoldBanner(store.replica.ledger)}
    <div class="card">
      <div class="stat"><span class="muted">Sales today</span><span class="value">${taka(today.totalPaisa)}</span></div>
      <div class="muted small">${
        today.count
          ? `${today.count} sale${today.count === 1 ? '' : 's'} from all phones that have synced`
          : 'No sales yet today. Tap Record sale to start.'
      }</div>
    </div>
    <a class="btn block big" href="#/sell">Record sale</a>
    <div class="card" style="margin-top:.75rem">
      <div class="row">
        <div class="grow">
          <div class="name">${esc(conn.label)}</div>
          <div class="muted small">Last synced ${timeAgo(store.lastSuccessfulSync)}</div>
        </div>
        <span class="tag ${unsynced ? 'warn' : ''}">${unsynced} not synced</span>
      </div>
      <p class="small muted">${
        unsynced
          ? 'Other phones will see these entries after you sync.'
          : conn.key === 'online'
            ? 'Everything recorded here has reached the server.'
            : 'Everything recorded here had reached the server at the last sync.'
      }</p>
      <a class="btn secondary block" href="#/sync">Sync</a>
    </div>`;
}

export function mount() {}
