// Record sale: tap products, set quantities on the keypad, confirm.
// The sale is shown as recorded only after it is stored on the phone; it can be undone for a few seconds.
import { listProducts, OP, parseTaka } from '@khatasync/core';
import { esc, taka, toast, inputDialog, productBadge, haptic, icon, unitWord } from '../ui.js';

const state = { lines: [], active: -1, keypadFresh: true, query: '' };

function reset() {
  state.lines = [];
  state.active = -1;
  state.keypadFresh = true;
}

/** How many times each product has been sold, so the most-sold appear first. */
function popularity(ledger) {
  const count = {};
  for (const sale of Object.values(ledger.sales)) {
    if (sale.reversedBy) continue;
    for (const l of sale.lines) count[l.productId] = (count[l.productId] ?? 0) + 1;
  }
  return count;
}

export function render() {
  return '<div id="sell-root"></div>';
}

export function mount(root, ctx) {
  const el = root.querySelector('#sell-root');
  const products = () => listProducts(ctx.store.replica.ledger);
  const byId = () => Object.fromEntries(products().map((p) => [p.productId, p]));
  const lineTotal = (l) => l.qty * l.pricePaisa;
  const total = () => state.lines.reduce((a, l) => a + lineTotal(l), 0);

  const showSearch = products().length > 6;
  el.innerHTML = `
    <h1>Record sale</h1>
    ${
      showSearch
        ? `<div class="search">${icon('search')}<input type="search" id="sell-search" placeholder="Search products" autocomplete="off" value="${esc(state.query)}" aria-label="Search products" /></div>`
        : ''
    }
    <div id="sell-grid"></div>
    <div id="sell-cart"></div>`;
  const gridEl = el.querySelector('#sell-grid');
  const cartEl = el.querySelector('#sell-cart');

  function drawGrid() {
    const all = products();
    if (all.length === 0) {
      gridEl.innerHTML = `<div class="card empty"><div class="empty-title">No products yet</div>Add the things you sell, then come back here.<div class="actions"><a class="btn" href="#/products?add=1">Add a product</a></div></div>`;
      return;
    }
    const pop = popularity(ctx.store.replica.ledger);
    const q = state.query.trim().toLowerCase();
    const list = all
      .filter((p) => !q || p.name.toLowerCase().includes(q))
      .sort((a, b) => (pop[b.productId] ?? 0) - (pop[a.productId] ?? 0) || a.name.localeCompare(b.name));
    gridEl.innerHTML = list.length
      ? `<div class="grid">${list
          .map(
            (p) => `<button type="button" class="product-btn ${state.lines.some((l) => l.productId === p.productId) ? 'selected' : ''}" data-add="${esc(p.productId)}">
              ${productBadge(p.name, p.productId)}
              <span class="pb-text"><span class="pb-name">${esc(p.name)}</span>
              <span class="small">${taka(p.pricePaisa)} · ${p.qty < 0 ? `<span class="negative">${p.qty}</span>` : p.qty} left</span></span>
            </button>`,
          )
          .join('')}</div>`
      : `<div class="card empty">No product matches "${esc(state.query)}".</div>`;
  }

  function drawCart() {
    const known = byId();
    state.lines = state.lines.filter((l) => known[l.productId]);
    if (state.active >= state.lines.length) state.active = state.lines.length - 1;
    const active = state.lines[state.active];
    if (!state.lines.length) {
      cartEl.innerHTML = products().length ? '<p class="muted center" style="margin-top:1rem">Tap a product to add it to the sale.</p>' : '';
      return;
    }
    cartEl.innerHTML = `
      <h2>This sale</h2>
      <div class="card">
        ${state.lines
          .map((l, i) => {
            const p = known[l.productId];
            const overridden = l.pricePaisa !== p.pricePaisa;
            return `<div class="cart-line ${i === state.active ? 'active' : ''}" data-line="${i}">
              ${productBadge(p.name, p.productId)}
              <div class="grow"><div class="name">${esc(p.name)}</div>
                <div class="small muted">${l.qty} × ${taka(l.pricePaisa)}${overridden ? ' <span class="tag warn">price changed</span>' : ''}</div></div>
              <div class="right"><b>${taka(lineTotal(l))}</b></div>
              <button type="button" class="ghost" data-remove="${i}" aria-label="Remove ${esc(p.name)}">✕</button>
            </div>`;
          })
          .join('')}
      </div>
      ${
        active
          ? `<div class="card">
               <div class="row"><div class="grow muted">How many ${esc(unitWord(known[active.productId].unit))} of ${esc(known[active.productId].name)}?</div>
                 <button type="button" class="ghost" data-price>Change price</button></div>
               <div class="qty-display" aria-live="polite">${active.qty}</div>
               <div class="keypad">
                 ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button" data-key="${n}">${n}</button>`).join('')}
                 <button type="button" data-key="clear" aria-label="Clear">C</button><button type="button" data-key="0">0</button><button type="button" data-key="back" aria-label="Delete last digit">⌫</button>
               </div>
             </div>`
          : ''
      }
      <div class="total-bar">
        <div class="stat"><span>Total</span><span class="value">${taka(total())}</span></div>
        <div class="actions"><button type="button" class="secondary" data-cancel>Clear</button><button type="button" data-confirm ${total() > 0 && state.lines.every((l) => l.qty > 0) ? '' : 'disabled'}>Confirm sale</button></div>
      </div>`;
  }

  function draw() {
    drawGrid();
    drawCart();
  }

  async function undo(op) {
    try {
      await ctx.store.record(OP.SALE_REVERSE, { sale: { deviceId: op.deviceId, seq: op.seq } });
      haptic(15);
      toast('Sale undone. Items are back in stock.');
    } catch (error) {
      toast(`Could not undo: ${error.message}`, { error: true });
    }
    draw();
  }

  el.addEventListener('input', (e) => {
    if (e.target.id !== 'sell-search') return;
    state.query = e.target.value;
    drawGrid();
  });

  el.addEventListener('click', async (e) => {
    const row = e.target.closest('[data-line]');
    if (row && !e.target.closest('button')) {
      state.active = Number(row.dataset.line);
      state.keypadFresh = true;
      drawCart();
      return;
    }
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.add) {
      const id = t.dataset.add;
      const i = state.lines.findIndex((l) => l.productId === id);
      if (i >= 0) {
        state.lines[i].qty += 1;
        state.active = i;
      } else {
        state.lines.push({ productId: id, qty: 1, pricePaisa: byId()[id].pricePaisa });
        state.active = state.lines.length - 1;
      }
      state.keypadFresh = true;
    }
    if (t.dataset.remove !== undefined) {
      state.lines.splice(Number(t.dataset.remove), 1);
      state.active = state.lines.length - 1;
    }
    if (t.dataset.key) {
      const line = state.lines[state.active];
      const k = t.dataset.key;
      let s = state.keypadFresh ? '' : String(line.qty);
      if (k === 'clear') s = '';
      else if (k === 'back') s = String(line.qty).slice(0, -1);
      else s = (s + k).replace(/^0+/, '').slice(0, 5);
      line.qty = Number(s || 0);
      state.keypadFresh = false;
    }
    if (t.hasAttribute('data-price')) {
      const line = state.lines[state.active];
      const input = await inputDialog({
        title: 'Price for this sale',
        label: 'Price per unit (taka)',
        value: (line.pricePaisa / 100).toFixed(2),
        hint: `Normal price is ${taka(byId()[line.productId].pricePaisa)}. The product's price is not changed.`,
        inputmode: 'decimal',
      });
      if (input !== null) {
        const paisa = parseTaka(input);
        if (paisa === null) toast('Enter a price like 45 or 45.50', { error: true });
        else line.pricePaisa = paisa; // Recorded with this sale only
      }
    }
    if (t.hasAttribute('data-cancel')) reset();
    if (t.hasAttribute('data-confirm')) {
      t.disabled = true;
      try {
        const op = await ctx.store.record(OP.SALE_RECORD, {
          lines: state.lines.map((l) => ({ productId: l.productId, qty: l.qty, pricePaisa: l.pricePaisa })),
        });
        reset();
        haptic(30);
        toast(`Sale recorded · ${taka(op.payload.totalPaisa)}`, { success: true, ms: 6000, action: { label: 'Undo', onClick: () => undo(op) } });
      } catch (error) {
        toast(`Could not save the sale: ${error.message}`, { error: true, ms: 5000 });
      }
    }
    draw();
  });

  draw();
}

/** Leaving the screen clears the search, so the next visit shows every product. The cart is kept. */
export function leave() {
  state.query = '';
}
