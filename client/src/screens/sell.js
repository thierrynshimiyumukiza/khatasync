// Record sale. Tap products to add them; a bottom sheet shows the total with a one-tap Confirm.
// Open the sheet to change quantities (− / + / quick chips / keypad) or the price for this sale.
// The sale is shown as recorded only after it is stored on the phone; it can be undone for a few seconds.
import { listProducts, OP, parseTaka, isCounted, averageCost } from '@khatasync/core';
import { esc, taka, toast, inputDialog, productBadge, haptic, icon, unitWord, clockTime } from '../ui.js';
import { dayTotals } from '../stats.js';

const state = { lines: [], active: -1, keypadFresh: true, query: '', open: false, payment: 'cash' };

function reset() {
  state.lines = [];
  state.active = -1;
  state.keypadFresh = true;
  state.open = false;
  state.payment = 'cash';
}

/** How many times each product has been sold, so the most-sold appear first. */
function popularity(ledger) {
  const count = {};
  for (const sale of Object.values(ledger.sales)) {
    if (!isCounted(sale)) continue;
    for (const l of sale.lines) count[l.productId] = (count[l.productId] ?? 0) + 1;
  }
  return count;
}

export function render() {
  return '<div id="sell-root" class="sell-layout"></div>';
}

export function mount(root, ctx) {
  const el = root.querySelector('#sell-root');
  const products = () => listProducts(ctx.store.replica.ledger);
  const byId = () => Object.fromEntries(products().map((p) => [p.productId, p]));
  const lineTotal = (l) => l.qty * l.pricePaisa;
  const total = () => state.lines.reduce((a, l) => a + lineTotal(l), 0);
  const items = () => state.lines.reduce((a, l) => a + l.qty, 0);
  const canConfirm = () => total() > 0 && state.lines.every((l) => l.qty > 0);

  const showSearch = products().length > 6;
  el.innerHTML = `
    <div class="sell-products">
      <h1>Sell</h1>
      ${
        showSearch
          ? `<div class="search">${icon('search')}<input type="search" id="sell-search" placeholder="Search products" autocomplete="off" value="${esc(state.query)}" aria-label="Search products" /></div>`
          : ''
      }
      <div id="sell-grid"></div>
    </div>
    <aside class="sheet" id="sell-sheet" aria-label="This sale"></aside>`;
  const gridEl = el.querySelector('#sell-grid');
  const sheetEl = el.querySelector('#sell-sheet');

  function drawGrid() {
    const all = products();
    if (all.length === 0) {
      gridEl.innerHTML = `<div class="card empty"><div class="empty-icon">${icon('box')}</div><div class="empty-title">No products yet</div>Add the things you sell, then come back here.<div class="actions"><a class="btn" href="#/products?add=1">Add a product</a></div></div>`;
      return;
    }
    const pop = popularity(ctx.store.replica.ledger);
    const q = state.query.trim().toLowerCase();
    const list = all
      .filter((p) => !q || p.name.toLowerCase().includes(q))
      .sort((a, b) => (pop[b.productId] ?? 0) - (pop[a.productId] ?? 0) || a.name.localeCompare(b.name));
    gridEl.innerHTML = list.length
      ? `<div class="grid">${list
          .map((p) => {
            const inCart = state.lines.find((l) => l.productId === p.productId);
            return `<button type="button" class="product-btn ${inCart ? 'selected' : ''}" data-add="${esc(p.productId)}" aria-label="Add ${esc(p.name)}, ${taka(p.pricePaisa)}, ${p.qty} left">
              ${productBadge(p.name, p.productId)}
              <span class="pb-text"><span class="pb-name">${esc(p.name)}</span>
              <span class="small">${taka(p.pricePaisa)} · ${p.qty < 0 ? `<span class="negative">${p.qty}</span>` : p.qty} left</span></span>
              ${inCart ? `<span class="pb-count" aria-hidden="true">${inCart.qty}</span>` : ''}
            </button>`;
          })
          .join('')}</div>
         <p class="small muted center hint-hold">Tip: press and hold a product to see its details.</p>`
      : `<div class="card empty">No product matches "${esc(state.query)}".</div>`;
  }

  function drawSheet() {
    const known = byId();
    state.lines = state.lines.filter((l) => known[l.productId]);
    if (state.active >= state.lines.length) state.active = state.lines.length - 1;
    const active = state.lines[state.active];
    el.classList.toggle('has-cart', state.lines.length > 0);
    if (!state.lines.length) {
      sheetEl.className = 'sheet empty-sheet';
      sheetEl.innerHTML = products().length ? `<div class="sheet-empty">${icon('sell')}<span>Tap a product to start a sale</span></div>` : '';
      return;
    }
    sheetEl.className = `sheet ${state.open ? 'open' : ''}`;
    sheetEl.innerHTML = `
      <div class="sheet-peek">
        <button type="button" class="sheet-toggle" data-sheet aria-expanded="${state.open}" aria-label="${state.open ? 'Hide' : 'Show'} sale details">
          <span class="sheet-handle" aria-hidden="true"></span>
          <span class="sheet-sum"><b>${taka(total())}</b><span class="small muted">${items()} item${items() === 1 ? '' : 's'}${state.payment === 'mobile' ? ' · bKash/Nagad' : ''} · ${state.open ? 'hide details' : 'change quantities'}</span></span>
        </button>
        <button type="button" class="sheet-confirm" data-confirm ${canConfirm() ? '' : 'disabled'}>Confirm</button>
      </div>
      <div class="sheet-body">
        <div class="cart">
          ${state.lines
            .map((l, i) => {
              const p = known[l.productId];
              const overridden = l.pricePaisa !== p.pricePaisa;
              return `<div class="cart-line ${i === state.active ? 'active' : ''}" data-line="${i}">
                <div class="grow"><div class="name">${esc(p.name)}</div>
                  <div class="small muted">${taka(l.pricePaisa)} each${overridden ? ' <span class="tag warn">price changed</span>' : ''}</div></div>
                <div class="stepper" role="group" aria-label="Quantity of ${esc(p.name)}">
                  <button type="button" class="icon-btn" data-dec="${i}" aria-label="One less">${icon('minus')}</button>
                  <span class="step-qty" aria-live="polite">${l.qty}</span>
                  <button type="button" class="icon-btn" data-inc="${i}" aria-label="One more">${icon('plus')}</button>
                </div>
                <div class="right line-total"><b>${taka(lineTotal(l))}</b></div>
                <button type="button" class="ghost icon-only" data-remove="${i}" aria-label="Remove ${esc(p.name)}">${icon('close')}</button>
              </div>`;
            })
            .join('')}
        </div>
        ${
          active
            ? `<div class="qty-panel">
                 <div class="row"><div class="grow muted small">Quantity of ${esc(known[active.productId].name)}</div>
                   <button type="button" class="ghost" data-price>Change price</button></div>
                 <div class="chips" role="group" aria-label="Quick quantity">${[1, 2, 5, 10].map((n) => `<button type="button" class="chip-btn ${active.qty === n ? 'on' : ''}" data-chip="${n}">${n}</button>`).join('')}</div>
                 <div class="qty-display" aria-live="polite">${active.qty}</div>
                 <div class="keypad">
                   ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button" data-key="${n}">${n}</button>`).join('')}
                   <button type="button" data-key="clear" aria-label="Clear">C</button><button type="button" data-key="0">0</button><button type="button" data-key="back" aria-label="Delete last digit">${icon('backspace')}</button>
                 </div>
               </div>`
            : ''
        }
        <div class="segmented pay-choice" role="radiogroup" aria-label="Paid with">${[['cash', 'Cash'], ['mobile', 'bKash / Nagad']]
          .map(([v, label]) => `<button type="button" role="radio" aria-checked="${state.payment === v}" class="${state.payment === v ? 'on' : ''}" data-pay="${v}">${label}</button>`)
          .join('')}</div>
        <div class="actions"><button type="button" class="secondary" data-cancel>Clear</button><button type="button" data-confirm ${canConfirm() ? '' : 'disabled'}>Confirm sale · ${taka(total())}</button></div>
      </div>`;
  }

  function draw() {
    drawGrid();
    drawSheet();
  }

  function addProduct(id) {
    const i = state.lines.findIndex((l) => l.productId === id);
    if (i >= 0) {
      state.lines[i].qty += 1;
      state.active = i;
    } else {
      state.lines.push({ productId: id, qty: 1, pricePaisa: byId()[id].pricePaisa });
      state.active = state.lines.length - 1;
    }
    state.keypadFresh = true;
    haptic(8);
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

  /** Details for a product, opened by pressing and holding it. */
  function showDetails(id) {
    const ledger = ctx.store.replica.ledger;
    const p = byId()[id];
    if (!p) return;
    const today = dayTotals(ledger);
    const last = Object.values(ledger.sales)
      .filter((s) => isCounted(s) && s.lines.some((l) => l.productId === id))
      .sort((a, b) => b.deviceTime - a.deviceTime)[0];
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.innerHTML = `
      <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="pd-title">
        <div class="row">${productBadge(p.name, id, { big: true })}<h2 id="pd-title" class="grow" style="margin:0">${esc(p.name)}</h2></div>
        <div class="kv"><span>Price</span><b>${taka(p.pricePaisa)} per ${esc(unitWord(p.unit))}</b></div>
        <div class="kv"><span>In stock</span><b class="${p.qty < 0 ? 'negative' : ''}">${p.qty}</b></div>
        <div class="kv"><span>Sold today</span><b>${today.qtyByProduct[id] ?? 0}</b></div>
        <div class="kv"><span>Last sold</span><b>${last ? clockTime(last.deviceTime) : 'not yet'}</b></div>
        <div class="actions"><button type="button" class="secondary" data-act="close">Close</button><button type="button" data-act="add">Add to sale</button></div>
      </div>`;
    overlay.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (e.target === overlay || act === 'close') overlay.remove();
      if (act === 'add') {
        overlay.remove();
        addProduct(id);
        draw();
      }
    });
    document.body.append(overlay);
    overlay.querySelector('[data-act="add"]').focus();
  }

  // Press and hold a product for details; a normal tap adds it.
  let holdTimer = null;
  let held = false;
  el.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-add]');
    if (!b) return;
    held = false;
    holdTimer = setTimeout(() => {
      held = true;
      haptic(20);
      showDetails(b.dataset.add);
    }, 550);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel', 'scroll']) el.addEventListener(ev, () => clearTimeout(holdTimer), true);
  el.addEventListener('contextmenu', (e) => {
    if (e.target.closest('[data-add]')) e.preventDefault(); // long-press menu on Android
  });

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
      drawSheet();
      return;
    }
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.add) {
      if (held) {
        held = false;
        return;
      }
      addProduct(t.dataset.add);
    }
    if (t.hasAttribute('data-sheet')) state.open = !state.open;
    if (t.dataset.inc !== undefined) {
      state.active = Number(t.dataset.inc);
      state.lines[state.active].qty += 1;
      state.keypadFresh = true;
    }
    if (t.dataset.dec !== undefined) {
      state.active = Number(t.dataset.dec);
      const line = state.lines[state.active];
      line.qty = Math.max(0, line.qty - 1);
      if (line.qty === 0) {
        state.lines.splice(state.active, 1);
        state.active = state.lines.length - 1;
      }
      state.keypadFresh = true;
    }
    if (t.dataset.pay) state.payment = t.dataset.pay;
    if (t.dataset.chip) {
      state.lines[state.active].qty = Number(t.dataset.chip);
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
      for (const b of el.querySelectorAll('[data-confirm]')) b.disabled = true;
      try {
        const op = await ctx.store.record(OP.SALE_RECORD, {
          lines: state.lines.map((l) => ({ productId: l.productId, qty: l.qty, pricePaisa: l.pricePaisa, costPaisa: averageCost(ctx.store.replica.ledger, l.productId) })),
          payment: state.payment,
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
  state.open = false;
}
