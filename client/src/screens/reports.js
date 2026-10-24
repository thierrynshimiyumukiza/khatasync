// Reports: daily summary, stock report and export.
import { salesBetween, listProducts, shopProfile, profitBetween } from '@khatasync/core';
import { esc, taka, dayRange, todayString, confirmDialog, toast, dayPicker, bindDayPicker, icon } from '../ui.js';
import { lastDays, byHour, productRanking, slowMovers } from '../stats.js';
import { barChart, rankBars } from '../charts.js';

let day = null;

function download(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function salesCsv(ledger, names) {
  const rows = [['sale', 'device', 'time', 'product', 'qty', 'unit_price_taka', 'line_total_taka', 'unit_cost_taka', 'order', 'reversed', 'duplicate']];
  for (const [key, s] of Object.entries(ledger.sales).sort((a, b) => a[1].deviceTime - b[1].deviceTime)) {
    for (const l of s.lines) {
      rows.push([key, s.deviceId, new Date(s.deviceTime).toISOString(), names[l.productId] ?? l.productId, l.qty, (l.pricePaisa / 100).toFixed(2), (l.lineTotalPaisa / 100).toFixed(2), l.costPaisa === undefined ? '' : (l.costPaisa / 100).toFixed(2), s.orderId ?? '', s.reversedBy ? 'yes' : 'no', s.duplicate ? 'yes' : 'no']);
    }
  }
  return rows.map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replaceAll('"', '""')}"` : c)).join(',')).join('\n');
}

export function render() {
  return '<div id="reports-root"></div>';
}

export function mount(root, ctx) {
  const el = root.querySelector('#reports-root');
  day ??= todayString();

  function draw() {
    const ledger = ctx.store.replica.ledger;
    const products = listProducts(ledger, { includeInactive: true });
    const names = Object.fromEntries(products.map((p) => [p.productId, p.name]));
    const [from, to] = dayRange(day);
    const summary = salesBetween(ledger, from, to);
    const profit = profitBetween(ledger, from, to);
    const sold = Object.entries(summary.qtyByProduct).sort((a, b) => b[1] - a[1]);
    const week = lastDays(ledger, 7, from + 12 * 3600_000);
    const hours = byHour(ledger, from, to);
    const best = productRanking(ledger, week[0].from, to).slice(0, 5);
    const slow = slowMovers(ledger, 14, from + 12 * 3600_000).slice(0, 5);
    const shop = shopProfile(ledger);
    const contact = [shop.address, shop.phone].filter(Boolean).map(esc).join(' · ');
    const short = (paisa) => (paisa >= 100_000 ? `৳${Math.round(paisa / 100_000)}k` : taka(paisa));
    el.innerHTML = `
      <h1>Reports</h1>
      ${shop.shopName ? `<p class="muted small" style="margin-top:-.5rem"><b>${esc(shop.shopName)}</b>${contact ? ` · ${contact}` : ''}</p>` : ''}
      ${dayPicker('rep-day', day)}
      <div class="report-grid">
        <section class="card">
          <h2 class="card-title">${icon('receipt')} Daily summary</h2>
          <div class="stat"><span class="muted">Total sales</span><span class="value">${taka(summary.totalPaisa)}</span></div>
          <div class="stat"><span class="muted">Number of sales</span><b>${summary.count}</b></div>
          ${
            sold.length
              ? `<table style="margin-top:.5rem"><thead><tr><th>Product</th><th class="num">Sold</th></tr></thead><tbody>
                 ${sold.map(([id, q]) => `<tr><td>${esc(names[id] ?? id)}</td><td class="num">${q}</td></tr>`).join('')}</tbody></table>`
              : '<div class="empty small">No sales on this day.</div>'
          }
        </section>
        <section class="card profit-card">
          <h2 class="card-title">${icon('wallet')} Profit</h2>
          <div class="stat"><span class="muted">Sales (less returns)</span><b>${taka(profit.revenuePaisa)}</b></div>
          <div class="stat"><span class="muted">− What the goods cost you</span><b>${taka(profit.cogsPaisa)}</b></div>
          <div class="stat"><span class="muted">= Gross profit</span><b>${taka(profit.grossPaisa)}</b></div>
          <div class="stat"><span class="muted">− Expenses and stock losses</span><b>${taka(profit.expensesPaisa)}</b></div>
          <div class="stat"><span class="muted"><b>= Profit</b></span><span class="value ${profit.netPaisa < 0 ? 'negative' : ''}">${taka(profit.netPaisa)}</span></div>
          ${
            profit.uncostedQty
              ? `<p class="small muted">${profit.uncostedQty} item${profit.uncostedQty === 1 ? '' : 's'} sold had no buying price, so their cost is not included. Add what you paid when stock arrives.</p>`
              : ''
          }
          <div class="actions"><a class="btn secondary" href="#/expenses">Expenses</a><a class="btn secondary" href="#/books">Books</a></div>
        </section>
        <section class="card">
          <h2 class="card-title">${icon('chart')} Last 7 days</h2>
          ${barChart(
            week.map((d) => ({ label: new Date(d.from).toLocaleDateString('en-GB', { weekday: 'narrow' }), value: d.totalPaisa, highlight: d.from === from })),
            { format: short, label: 'Sales for each of the last 7 days' },
          )}
          <p class="small muted">The highlighted bar is the chosen day.</p>
        </section>
        <section class="card">
          <h2 class="card-title">${icon('trend')} Busy hours</h2>
          ${
            summary.count
              ? barChart(
                  hours.slice(7, 23).map((v, i) => ({ label: (i + 7) % 3 === 0 ? String(i + 7) : '', value: v })),
                  { format: short, label: 'Sales by hour of the day, 7 to 22' },
                )
              : '<div class="empty small">No sales on this day.</div>'
          }
          <p class="small muted">Sales by hour, 7 am to 10 pm.</p>
        </section>
        <section class="card">
          <h2 class="card-title">${icon('sell')} Best sellers, 7 days</h2>
          ${rankBars(best.map((r) => ({ name: r.name, value: r.qty, display: `${r.qty} sold` })), { empty: 'No sales in the last 7 days.' })}
          ${slow.length ? `<p class="small muted" style="margin-top:.75rem">Not sold in 14 days: ${slow.map((p) => esc(p.name)).join(', ')}</p>` : ''}
        </section>
      </div>
      <h2>Stock report</h2>
      <div class="card">
        ${
          products.filter((p) => p.active).length
            ? `<table><thead><tr><th>Product</th><th class="num">In stock</th><th class="num">Price</th></tr></thead><tbody>
               ${products
                 .filter((p) => p.active)
                 .map((p) => `<tr><td>${esc(p.name)}</td><td class="num ${p.qty < 0 ? 'negative' : ''}">${p.qty} ${esc(p.unit)}</td><td class="num">${taka(p.pricePaisa)}</td></tr>`)
                 .join('')}</tbody></table>`
            : '<p class="muted">No products yet.</p>'
        }
      </div>
      <h2>Export</h2>
      <div class="card">
        <p class="small muted">Save a copy of all records on this phone: a sales spreadsheet (CSV) and the full record file.</p>
        <div class="actions"><button type="button" class="secondary" data-export>Export records</button></div>
      </div>`;
  }

  bindDayPicker(el, () => day, (d) => {
    day = d;
    draw();
  });

  el.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-export]')) return;
    const ok = await confirmDialog({
      title: 'Export records?',
      message: 'Two files will be saved to this phone: sales as a spreadsheet and all records as a file. Anyone with these files can read your sales.',
      ok: 'Export',
    });
    if (!ok) return;
    const ledger = ctx.store.replica.ledger;
    const names = Object.fromEntries(listProducts(ledger, { includeInactive: true }).map((p) => [p.productId, p.name]));
    const stamp = todayString();
    download(`khatasync-sales-${stamp}.csv`, salesCsv(ledger, names), 'text/csv');
    download(`khatasync-records-${stamp}.json`, JSON.stringify(ctx.store.exportData(), null, 2), 'application/json');
    toast('Files saved');
  });

  draw();
}
