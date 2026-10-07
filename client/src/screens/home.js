// Home: today's sales, sync state, oversell warnings and the main "Record sale" action.
import { salesBetween, oversoldProducts } from '@khatasync/core';
import { esc, taka, timeAgo, todayString, dayRange } from '../ui.js';

export function oversoldBanner(ledger) {
  const oversold = oversoldProducts(ledger); // FR69
  if (oversold.length === 0) return '';
  return `
    <div class="banner warn" role="alert">
      <strong>Check stock: more was sold than recorded</strong>
      ${oversold.map((p) => `${esc(p.name)} is short by ${p.oversoldBy}.`).join(' ')}
      Count the shelf and record a stock arrival or loss to correct it.
      <div class="actions"><a class="btn secondary" href="#/stock">Open stock</a></div>
    </div>`;
}

export function render(ctx) {
  const { store } = ctx;
  const [from, to] = dayRange(todayString());
  const today = salesBetween(store.replica.ledger, from, to);
  const unsynced = store.unsyncedCount;
  return `
    <h1>${esc(store.device.label || 'KhataSync')}</h1>
    ${oversoldBanner(store.replica.ledger)}
    <div class="card">
      <div class="stat"><span class="muted">Sales today</span><span class="value">${taka(today.totalPaisa)}</span></div>
      <div class="muted small">${today.count} sale${today.count === 1 ? '' : 's'} on all phones that have synced</div>
    </div>
    <a class="btn block big" href="#/sell">Record sale</a>
    <div class="card" style="margin-top:12px">
      <div class="row">
        <div class="grow">
          <div class="name">${ctx.online ? 'Online' : 'Offline'}</div>
          <div class="muted small">Last synced ${timeAgo(store.lastSuccessfulSync)}</div>
        </div>
        <span class="tag ${unsynced ? 'warn' : ''}">${unsynced} not synced</span>
      </div>
      <p class="small muted">${
        unsynced
          ? 'Other phones will see these entries after you sync.'
          : 'Everything recorded here has reached the server.'
      }</p>
      <a class="btn secondary block" href="#/sync">Sync</a>
    </div>`;
}

export function mount() {}
