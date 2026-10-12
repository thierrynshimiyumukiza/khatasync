// Devices: how to add a phone, the phones in this shop, and removal by the owner.
import { esc, timeAgo, confirmDialog, toast, friendlyError } from '../ui.js';
import { joinLink, qrSvg } from '../qr.js';

export function render(ctx) {
  const d = ctx.store.device;
  return `
    <h1>Devices</h1>
    <div class="card">
      <div class="name">This phone: ${esc(d.label)}</div>
      <div class="small muted">${d.isOwner ? 'Owner phone' : 'Staff phone'}</div>
    </div>
    ${
      d.isOwner
        ? `<div class="card">
            <h2 style="margin-top:0">Add another phone</h2>
            <p class="small muted">On the new phone, scan this code with the camera. KhataSync opens with everything filled in.</p>
            <div class="qr-box" role="img" aria-label="QR code to join this shop">${qrSvg(joinLink(d))}</div>
            <p class="small muted center">Show it only to your own staff: anyone who scans it can add a phone to this shop.</p>
            <details>
              <summary class="small">Type it in instead</summary>
              <label>Shop ID</label><div class="mono card" style="margin:0">${esc(d.shopId)}</div>
              <label>Shop code</label><div class="mono card" style="margin:0;font-size:1.4rem;letter-spacing:4px">${esc(d.shopCode)}</div>
            </details>
          </div>`
        : '<div class="card"><p class="small muted">To add another phone, ask the shop owner. The shop code is shown only on the owner\'s phone.</p></div>'
    }
    <h2>Phones in this shop</h2>
    <div class="card" id="device-list"><p class="muted">${ctx.online ? 'Loading…' : 'Connect to the internet to see the list of phones.'}</p></div>`;
}

export function mount(root, ctx) {
  const box = root.querySelector('#device-list');
  async function load() {
    try {
      const devices = await ctx.store.listDevices();
      box.innerHTML = `<ul class="list">${devices
        .map(
          (dv) => `<li><div class="grow"><div class="name">${esc(dv.label)}${dv.deviceId === ctx.store.device.deviceId ? ' (this phone)' : ''}</div>
            <div class="small muted">${dv.owner ? 'Owner · ' : ''}last seen ${timeAgo(dv.lastSeenAt)}</div></div>
            ${ctx.store.device.isOwner && !dv.owner ? `<button type="button" class="ghost" data-remove="${esc(dv.deviceId)}" data-label="${esc(dv.label)}">Remove</button>` : ''}</li>`,
        )
        .join('')}</ul>`;
    } catch (error) {
      box.innerHTML = `<p class="muted">${esc(friendlyError(error))}</p>`;
    }
  }
  box.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-remove]');
    if (!t) return;
    const ok = await confirmDialog({
      title: `Remove ${t.dataset.label}?`,
      message: 'That phone will no longer be able to sync with this shop. Everything it already recorded stays in the records.',
      ok: 'Remove phone',
      danger: true,
    });
    if (!ok) return;
    try {
      await ctx.store.removeDevice(t.dataset.remove);
      toast('Phone removed');
      load();
    } catch (error) {
      toast(friendlyError(error), { error: true });
    }
  });
  if (ctx.online) load();
}
