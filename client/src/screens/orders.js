// WhatsApp orders: share the customer catalogue, read an order message, and see order sales.
import { listProducts, shopProfile } from '@khatasync/core';
import { esc, taka, toast, icon, clockTime, deviceName, busy, friendlyError, inputDialog } from '../ui.js';
import { qrSvg } from '../qr.js';
import { photoById, productPhoto } from '../photos.js';
import { catalogueLink, waNumber, whatsappLink } from '../orders.js';

export function render() {
  return '<div id="orders-root"></div>';
}

/** Where the catalogue page is opened from: this server, or a static host the owner set. */
function catalogueBase(store) {
  return store.settings.catalogueBase || location.origin;
}

/** The small catalogue that travels inside the link (no photos, so the link stays short). */
export function linkCatalogue(store) {
  const shop = shopProfile(store.replica.ledger);
  return {
    shop: shop.shopName || 'Our shop',
    wa: waNumber(shop.phone),
    app: location.origin,
    note: shop.note,
    publicId: store.settings.catalogueId ?? null,
    server: store.settings.catalogueId ? location.origin : null,
    products: listProducts(store.replica.ledger),
  };
}

/** The full catalogue published on the server, with photos and the logo. */
export function publishedCatalogue(store) {
  const shop = shopProfile(store.replica.ledger);
  const c = {
    shop: shop.shopName || 'Our shop',
    wa: waNumber(shop.phone),
    products: listProducts(store.replica.ledger).map((p) => ({
      i: p.productId, n: p.name, u: p.unit, p: p.pricePaisa, ...(productPhoto(p.productId) ? { img: productPhoto(p.productId) } : {}),
    })),
  };
  if (photoById(shop.logo)) c.logo = photoById(shop.logo);
  if (shop.note) c.note = shop.note;
  return c;
}

export function mount(root, ctx) {
  const el = root.querySelector('#orders-root');
  const { store } = ctx;

  function draw() {
    const shop = shopProfile(store.replica.ledger);
    const wa = waNumber(shop.phone);
    const owner = store.device.isOwner;
    const link = wa ? catalogueLink(catalogueBase(store), linkCatalogue(store)) : null;
    const orderSales = Object.entries(store.replica.ledger.sales)
      .filter(([, s]) => s.orderId)
      .map(([key, s]) => ({ key, ...s }))
      .sort((a, b) => b.deviceTime - a.deviceTime)
      .slice(0, 20);

    el.innerHTML = `
      <h1>WhatsApp orders</h1>
      <p class="muted">Customers pick products from your catalogue and send the order on WhatsApp. Tap the link in their message and the order opens here, ready to sell, even offline.</p>

      <h2>1. Share your catalogue</h2>
      <div class="card">
        ${
          !wa
            ? `<div class="banner warn" style="margin:0"><strong>Add your WhatsApp number first</strong>Customers send orders to the phone number in the shop profile.
                 ${owner ? '<div class="actions"><a class="btn secondary" href="#/profile">Open shop profile</a></div>' : 'Ask the owner to add it.'}</div>`
            : `<p class="small muted" style="margin-top:0">Orders go to WhatsApp +${esc(wa)}. Share the link in your WhatsApp Status, groups or chats, or print the QR code for the counter.</p>
               <div class="actions">
                 <a class="btn" href="${esc(whatsappLink(null, `Order from ${shop.shopName || 'our shop'} on WhatsApp: ${link}`))}" target="_blank" rel="noopener">${icon('share')} Share on WhatsApp</a>
                 <button type="button" class="secondary" data-copy>${icon('copy')} Copy link</button>
               </div>
               <details><summary class="small">Show QR code</summary><div class="qr-box" role="img" aria-label="QR code of the catalogue">${qrSvg(link)}</div></details>
               ${
                 owner
                   ? `<div class="row" style="margin-top:.75rem"><div class="grow small muted">${
                       store.settings.catalogueId
                         ? 'Photos and today\'s prices are online. Update after changing products or prices.'
                         : 'Optional: put photos and up-to-date prices online (needs a connection once).'
                     }</div><button type="button" class="secondary" data-publish>${store.settings.catalogueId ? 'Update online' : 'Put online'}</button></div>`
                   : ''
               }
               <details><summary class="small">Where customers open the catalogue</summary>
                 <p class="small muted">Now: ${esc(catalogueBase(store))}. The catalogue page can also be put on free static hosting so it opens even when this server is off.</p>
                 <button type="button" class="ghost" data-base>Change address</button></details>`
        }
      </div>

      <h2>2. Read an order</h2>
      <div class="card">
        <p class="small muted" style="margin-top:0">Tap the link in the customer's message. Or press and hold the message in WhatsApp, tap Share, then KhataSync. If the customer just typed what they want, paste it here:</p>
        <textarea id="od-paste" rows="4" placeholder="e.g. 2 rice, 1 tea and soap"></textarea>
        <div class="actions"><button type="button" data-read>Read order</button></div>
      </div>

      <h2>Order sales</h2>
      <div class="card">
        ${
          orderSales.length
            ? `<ul class="list">${orderSales
                .map(
                  (s) => `<li><div class="grow"><div class="name">#${esc(s.orderId)}${s.customer ? ` · ${esc(s.customer)}` : ''}</div>
                    <div class="small muted">${clockTime(s.deviceTime)} · ${esc(deviceName(store, s.deviceId))}${
                      s.duplicate ? ' · <span class="tag warn">accepted twice, not counted</span>' : s.reversedBy ? ' · <span class="tag grey">reversed</span>' : ''
                    }</div></div>
                    <div class="right">${s.duplicate || s.reversedBy ? `<s class="muted">${taka(s.totalPaisa)}</s>` : `<b>${taka(s.totalPaisa)}</b>`}</div></li>`,
                )
                .join('')}</ul>
               <p class="small muted">If two phones accept the same order while offline, it is counted once after they sync.</p>`
            : '<div class="empty small">No orders sold yet.</div>'
        }
      </div>`;
  }

  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-copy')) {
      const link = catalogueLink(catalogueBase(store), linkCatalogue(store));
      try {
        await navigator.clipboard.writeText(link);
        toast('Link copied', { success: true });
      } catch {
        await inputDialog({ title: 'Catalogue link', label: 'Copy this link', value: link, ok: 'Done' });
      }
    }
    if (t.hasAttribute('data-read')) {
      const text = el.querySelector('#od-paste').value.trim();
      if (!text) return toast('Paste the customer\'s message first.', { error: true });
      ctx.navigate(`#/order?${new URLSearchParams({ text })}`);
    }
    if (t.hasAttribute('data-publish')) {
      busy(t, async () => {
        try {
          await store.publishCatalogue(publishedCatalogue(store));
          toast('Catalogue is online with photos', { success: true });
          draw();
        } catch (error) {
          toast(friendlyError(error), { error: true, ms: 4000 });
        }
      });
    }
    if (t.hasAttribute('data-base')) {
      const value = await inputDialog({
        title: 'Catalogue address',
        label: 'Web address where shop.html is hosted',
        value: catalogueBase(store),
        hint: 'Leave as it is unless you put the catalogue page on other hosting.',
        ok: 'Save',
      });
      if (value === null || value === undefined) return;
      const clean = value.trim().replace(/\/$/, '');
      if (clean && !/^https?:\/\/[^\s/]+/.test(clean)) return toast('Enter a web address starting with https://', { error: true });
      await store.setSetting('catalogueBase', clean === location.origin ? '' : clean);
      draw();
    }
  });

  draw();
}
