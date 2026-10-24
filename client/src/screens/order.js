// A customer order, opened from a WhatsApp order link, shared to the app, or pasted.
// Accepting it records an ordinary sale on this phone, offline, with the order number. If another
// phone accepts the same order while offline, the merge keeps one sale (see core/src/ledger.js).
import { OP, listProducts, shopProfile, averageCost } from '@khatasync/core';
import { esc, taka, toast, productBadge, icon, clockTime, deviceName, haptic } from '../ui.js';
import { parseOrderQuery, parseOrderText, newOrderId, whatsappLink, takaText } from '../orders.js';

// The order being looked at. Kept while the screen is open so the quantities can be changed.
let draft = null;

export function render() {
  return '<div id="order-root"></div>';
}

/** Build the draft from the route: an order link (o, d, n, t) or shared/pasted text. */
function draftFrom(params, products) {
  const linked = params.get('o') ? parseOrderQuery(params) : null;
  const parsed = linked
    ? { ...linked, fromLink: true, lines: linked.items.map((i) => ({ ...i, text: '', candidates: [] })) }
    : parseOrderText(params.get('text') ?? '', products);
  const known = new Set(products.map((p) => p.productId));
  return {
    orderId: parsed.orderId ?? newOrderId(),
    customer: parsed.customer ?? '',
    phone: parsed.phone ?? null,
    fromLink: parsed.fromLink,
    lines: parsed.lines.map((l) => ({
      productId: l.productId && known.has(l.productId) ? l.productId : null,
      qty: l.qty,
      text: l.text,
      candidates: l.candidates,
      missing: Boolean(l.productId && !known.has(l.productId)),
    })),
    done: null, // the sale op once accepted
    payment: 'cash',
  };
}

export function mount(root, ctx) {
  const el = root.querySelector('#order-root');
  const { store } = ctx;
  const products = () => listProducts(store.replica.ledger, { includeInactive: true });
  const byId = () => Object.fromEntries(products().map((p) => [p.productId, p]));

  const key = ctx.params.toString();
  if (!draft || draft.key !== key) draft = { ...draftFrom(ctx.params, products()), key };

  const chosen = () => draft.lines.filter((l) => l.productId && l.qty > 0);
  const total = () => chosen().reduce((a, l) => a + l.qty * byId()[l.productId].pricePaisa, 0);

  function alreadySold() {
    const winner = store.replica.ledger.orders?.[draft.orderId];
    return winner ? { key: winner, ...store.replica.ledger.sales[winner] } : null;
  }

  function replyText(sale) {
    const shop = shopProfile(store.replica.ledger).shopName || 'our shop';
    const hello = draft.customer ? `Hello ${draft.customer}, your` : 'Your';
    return `${hello} order #${draft.orderId} from ${shop} is confirmed. Total ${takaText(sale.totalPaisa)}. Thank you!`;
  }

  function draw() {
    const known = byId();
    const sold = alreadySold();
    if (!draft.lines.length) {
      el.innerHTML = `<h1>Customer order</h1>
        <div class="card empty"><div class="empty-icon">${icon('receipt')}</div><div class="empty-title">No order found</div>
        Paste the customer's WhatsApp message in <a href="#/orders">WhatsApp orders</a> and the app will read it.</div>`;
      return;
    }
    if (draft.done) {
      const s = draft.done.payload;
      el.innerHTML = `<h1>Order #${esc(draft.orderId)}</h1>
        <div class="banner ok"><strong>${icon('check')} Sold · ${taka(s.totalPaisa)}</strong>Recorded on this phone${ctx.online ? '' : ' while offline'}. It syncs with the other phones like any sale.</div>
        <div class="card">
          <p class="small muted" style="margin-top:0">Let the customer know on WhatsApp:</p>
          <p>${esc(replyText(s))}</p>
          <div class="actions"><a class="btn" href="${esc(whatsappLink(draft.phone, replyText(s)))}" target="_blank" rel="noopener">${icon('chat')} Reply on WhatsApp</a></div>
          ${draft.phone ? '' : '<p class="small muted">The customer\'s number was not in the order, so WhatsApp will ask which chat to send it to.</p>'}
        </div>
        <div class="actions"><a class="btn secondary" href="#/orders">Back to orders</a></div>`;
      return;
    }
    const unread = draft.lines.filter((l) => !l.productId && !l.candidates?.length);
    el.innerHTML = `
      <h1>Order #${esc(draft.orderId)}</h1>
      ${
        sold
          ? `<div class="banner warn" role="alert"><strong>Already sold</strong>This order was sold at ${clockTime(sold.deviceTime)} on ${esc(deviceName(store, sold.deviceId))} (${taka(sold.totalPaisa)}). It cannot be sold twice.</div>`
          : ''
      }
      <div class="card">
        <label for="od-customer">Customer <span class="muted small">(optional)</span></label>
        <input id="od-customer" maxlength="60" value="${esc(draft.customer)}" placeholder="Name" />
        ${draft.phone ? `<div class="small muted">WhatsApp: +${esc(draft.phone)}</div>` : ''}
        ${draft.fromLink ? '' : '<p class="small muted">Read from a typed message: check each line before selling.</p>'}
      </div>
      <div class="card">
        <ul class="list">${draft.lines
          .map((l, i) => {
            if (l.missing) return `<li><div class="grow"><div class="name">Unknown product</div><div class="small muted">This product is not in this phone's list. Sync, then open the order again.</div></div></li>`;
            if (!l.productId && l.candidates?.length) {
              return `<li><div class="grow"><div class="small muted">"${esc(l.text)}": which one?</div>
                <select data-pick="${i}" aria-label="Choose the product for ${esc(l.text)}"><option value="">Choose…</option>${l.candidates
                  .map((id) => `<option value="${esc(id)}">${esc(known[id].name)} · ${taka(known[id].pricePaisa)}</option>`)
                  .join('')}</select></div></li>`;
            }
            if (!l.productId) return '';
            const p = known[l.productId];
            const short = p.qty < l.qty;
            return `<li>
              ${productBadge(p.name, p.productId)}
              <div class="grow"><div class="name">${esc(p.name)}${p.active ? '' : ' <span class="tag grey">not sold</span>'}</div>
                <div class="small ${short ? 'negative' : 'muted'}">${taka(p.pricePaisa)} each · ${p.qty} left${short ? ' · not enough in stock' : ''}</div>
                ${l.text ? `<div class="small muted">from "${esc(l.text)}"</div>` : ''}</div>
              <div class="stepper" role="group" aria-label="Quantity of ${esc(p.name)}">
                <button type="button" class="icon-btn" data-dec="${i}" aria-label="One less">${icon('minus')}</button>
                <span class="step-qty">${l.qty}</span>
                <button type="button" class="icon-btn" data-inc="${i}" aria-label="One more">${icon('plus')}</button>
              </div>
            </li>`;
          })
          .join('')}</ul>
        ${unread.length ? `<p class="small muted">Not understood: ${unread.map((l) => `"${esc(l.text)}"`).join(', ')}. Add these by hand on the Sell screen if needed.</p>` : ''}
        <div class="stat"><span class="muted">Total at today's prices</span><span class="value">${taka(total())}</span></div>
        <p class="small muted">The shop's own prices are used, whatever the message says.</p>
      </div>
      <div class="segmented" role="radiogroup" aria-label="Paid with">${[['cash', 'Cash'], ['mobile', 'bKash / Nagad']]
        .map(([v, label]) => `<button type="button" role="radio" aria-checked="${draft.payment === v}" class="${draft.payment === v ? 'on' : ''}" data-pay="${v}">${label}</button>`)
        .join('')}</div>
      <div class="actions">
        <a class="btn secondary" href="#/orders">Cancel</a>
        <button type="button" data-accept ${sold || !chosen().length ? 'disabled' : ''}>Accept and sell · ${taka(total())}</button>
      </div>`;
  }

  el.addEventListener('input', (e) => {
    if (e.target.id === 'od-customer') draft.customer = e.target.value;
  });

  el.addEventListener('change', (e) => {
    const i = e.target.dataset.pick;
    if (i === undefined || !e.target.value) return;
    Object.assign(draft.lines[Number(i)], { productId: e.target.value, candidates: [] });
    draw();
  });

  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.pay) draft.payment = t.dataset.pay;
    if (t.dataset.inc) draft.lines[Number(t.dataset.inc)].qty += 1;
    if (t.dataset.dec) {
      const l = draft.lines[Number(t.dataset.dec)];
      l.qty = Math.max(0, l.qty - 1);
    }
    if (t.hasAttribute('data-accept')) {
      t.disabled = true;
      const known = byId();
      // One line per product, at the shop's current price, with the cost this phone knows.
      const merged = new Map();
      for (const l of chosen()) merged.set(l.productId, (merged.get(l.productId) ?? 0) + l.qty);
      const lines = [...merged].map(([productId, qty]) => ({
        productId,
        qty,
        pricePaisa: known[productId].pricePaisa,
        costPaisa: averageCost(store.replica.ledger, productId),
      }));
      try {
        const customer = draft.customer.trim().slice(0, 60);
        draft.done = await store.record(OP.SALE_RECORD, { lines, orderId: draft.orderId, payment: draft.payment, ...(customer ? { customer } : {}) });
        haptic(30);
        toast(`Order #${draft.orderId} sold`, { success: true });
      } catch (error) {
        toast(`Could not save the sale: ${error.message}`, { error: true, ms: 5000 });
      }
    }
    draw();
  });

  draw();
}

export function leave() {
  draft = null;
}
