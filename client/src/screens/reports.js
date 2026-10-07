// Reports: daily summary, stock report and export.
import { salesBetween, listProducts, formatTaka } from '@khatasync/core';
import { esc, taka, dayRange, todayString, confirmDialog, toast } from '../ui.js';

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
  const rows = [['sale', 'device', 'time', 'product', 'qty', 'unit_price_taka', 'line_total_taka', 'reversed']];
  for (const [key, s] of Object.entries(ledger.sales).sort((a, b) => a[1].deviceTime - b[1].deviceTime)) {
    for (const l of s.lines) {
      rows.push([key, s.deviceId, new Date(s.deviceTime).toISOString(), names[l.productId] ?? l.productId, l.qty, (l.pricePaisa / 100).toFixed(2), (l.lineTotalPaisa / 100).toFixed(2), s.reversedBy ? 'yes' : 'no']);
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
    const summary = salesBetween(ledger, ...dayRange(day));
    const sold = Object.entries(summary.qtyByProduct).sort((a, b) => b[1] - a[1]);
    el.innerHTML = `
      <h1>Reports</h1>
      <h2>Daily summary</h2>
      <input type="date" id="rep-day" value="${esc(day)}" max="${todayString()}" aria-label="Day" />
      <div class="card" style="margin-top:10px">
        <div class="stat"><span class="muted">Total sales</span><span class="value">${taka(summary.totalPaisa)}</span></div>
        <div class="stat"><span class="muted">Number of sales</span><b>${summary.count}</b></div>
        ${
          sold.length
            ? `<table style="margin-top:8px"><thead><tr><th>Product</th><th class="num">Sold</th></tr></thead><tbody>
               ${sold.map(([id, q]) => `<tr><td>${esc(names[id] ?? id)}</td><td class="num">${q}</td></tr>`).join('')}</tbody></table>`
            : '<p class="muted small">No sales on this day.</p>'
        }
      </div>
      <h2>Stock report</h2>
      <div class="card">
        ${
          products.filter((p) => p.active).length
            ? `<table><thead><tr><th>Product</th><th class="num">In stock</th><th class="num">Price</th></tr></thead><tbody>
               ${products
                 .filter((p) => p.active)
                 .map((p) => `<tr><td>${esc(p.name)}</td><td class="num ${p.qty < 0 ? 'negative' : ''}">${p.qty} ${esc(p.unit)}</td><td class="num">${formatTaka(p.pricePaisa)}</td></tr>`)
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

  el.addEventListener('change', (e) => {
    if (e.target.id === 'rep-day' && e.target.value) {
      day = e.target.value;
      draw();
    }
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
