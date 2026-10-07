// Sales of a day (FR18) with the phone that recorded each one (FR19), and reversal (FR17).
import { salesBetween, OP } from '@khatasync/core';
import { esc, taka, clockTime, dayRange, todayString, deviceName, confirmDialog, toast } from '../ui.js';

let selectedDay = null;

export function render() {
  return '<div id="sales-root"></div>';
}

export function mount(root, ctx) {
  const el = root.querySelector('#sales-root');
  selectedDay ??= todayString();

  function draw() {
    const ledger = ctx.store.replica.ledger;
    const names = Object.fromEntries(Object.values(ledger.products).map((p) => [p.productId, p.fields.name?.value ?? '?']));
    const day = salesBetween(ledger, ...dayRange(selectedDay));
    el.innerHTML = `
      <h1>Sales</h1>
      <label for="sales-day">Day</label>
      <input type="date" id="sales-day" value="${esc(selectedDay)}" max="${todayString()}" />
      <div class="card" style="margin-top:12px">
        <div class="stat"><span class="muted">${day.count} sale${day.count === 1 ? '' : 's'}</span><span class="value">${taka(day.totalPaisa)}</span></div>
        ${day.sales.length > day.count ? `<div class="small muted">${day.sales.length - day.count} reversed sale(s) not counted</div>` : ''}
      </div>
      <div class="card">
        ${
          day.sales.length === 0
            ? '<p class="muted">No sales on this day.</p>'
            : `<ul class="list">${[...day.sales]
                .reverse()
                .map(
                  (s) => `<li>
                    <div class="grow">
                      <div class="name">${s.lines.map((l) => `${l.qty} × ${esc(names[l.productId])}`).join(', ')}</div>
                      <div class="small muted">${clockTime(s.deviceTime)} · ${esc(deviceName(ctx.store, s.deviceId))}
                        ${s.reversedBy ? ' · <span class="tag grey">reversed</span>' : ''}</div>
                    </div>
                    <div class="right">${s.reversedBy ? `<s class="muted">${taka(s.totalPaisa)}</s>` : `<b>${taka(s.totalPaisa)}</b>`}</div>
                    ${s.reversedBy ? '' : `<button class="ghost" data-reverse="${esc(s.key)}">Reverse</button>`}
                  </li>`,
                )
                .join('')}</ul>`
        }
      </div>`;
  }

  el.addEventListener('change', (e) => {
    if (e.target.id === 'sales-day' && e.target.value) {
      selectedDay = e.target.value;
      draw();
    }
  });

  el.addEventListener('click', async (e) => {
    const key = e.target.closest('[data-reverse]')?.dataset.reverse;
    if (!key) return;
    const sale = ctx.store.replica.ledger.sales[key];
    const ok = await confirmDialog({
      title: 'Reverse this sale?',
      message: `The sale of ${taka(sale.totalPaisa)} will no longer count in totals and its items go back into stock. The original sale stays in the records, marked as reversed.`,
      ok: 'Reverse sale',
      danger: true,
    });
    if (!ok) return;
    const [deviceId, seq] = key.split('#');
    await ctx.store.record(OP.SALE_REVERSE, { sale: { deviceId, seq: Number(seq) } });
    toast('Sale reversed');
    draw();
  });

  draw();
}
