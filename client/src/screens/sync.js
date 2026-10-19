// Synchronize. The cost is shown on the same screen as the button
// that spends it, in ordinary words, and nothing is sent until the user confirms.
import { esc, bytes, seconds, timeAgo, busy, friendlyError } from '../ui.js';
import { listProducts, syncBytes } from '@khatasync/core';

let plan = null;
let result = null;
let error = null;

const entries = (n) => `${n} entr${n === 1 ? 'y' : 'ies'}`;

export function render() {
  return '<div id="sync-root"></div>';
}

export function mount(root, ctx) {
  const el = root.querySelector('#sync-root');
  const { store } = ctx;

  function costCard() {
    if (!plan) return '';
    const c = plan.cost;
    const ph = plan.photos ?? { sendCount: 0, receiveCount: 0, sendBytes: 0, receiveBytes: 0, skipped: 0 };
    const photoCount = ph.sendCount + ph.receiveCount;
    const total = c.totalBytes === null ? null : c.totalBytes + ph.sendBytes + ph.receiveBytes;
    if (c.sendCount === 0 && c.receiveCount === 0 && photoCount === 0) {
      return '<div class="banner ok"><strong>Already up to date</strong>This phone and the server have the same entries. Nothing needs to be sent.</div>';
    }
    return `
      <div class="card">
        <h2 style="margin-top:0">Before you sync</h2>
        <ul class="list">
          <li><div class="grow">Send from this phone</div><div class="right"><b>${entries(c.sendCount)}</b></div></li>
          <li><div class="grow">Receive from other phones</div><div class="right"><b>${entries(c.receiveCount)}</b></div></li>
          ${photoCount ? `<li><div class="grow">Photos: ${[ph.sendCount && `send ${ph.sendCount}`, ph.receiveCount && `receive ${ph.receiveCount}`].filter(Boolean).join(', ')}</div><div class="right"><b>about ${bytes(ph.sendBytes + ph.receiveBytes)}</b></div></li>` : ''}
          <li><div class="grow">Mobile data</div><div class="right"><b>${total === null ? 'not known yet' : `about ${bytes(total)}`}</b></div></li>
          <li><div class="grow">Time</div><div class="right"><b>${c.timeMs === null ? 'no estimate yet' : seconds(c.timeMs)}</b></div></li>
        </ul>
        ${ph.skipped ? `<p class="small muted">${ph.skipped} photo${ph.skipped === 1 ? '' : 's'} from other phones will not be downloaded now (Data usage → Download photos).</p>` : ''}
        ${c.timeMs === null ? '<p class="small muted">A time estimate appears after the first sync, measured from this phone\'s connection.</p>' : ''}
        <div class="actions"><button type="button" data-confirm class="block">Sync now${total ? ` (about ${bytes(total)})` : ''}</button></div>
      </div>`;
  }

  function resultCard() {
    if (!result) return '';
    const names = Object.fromEntries(listProducts(store.replica.ledger, { includeInactive: true }).map((p) => [p.productId, p.name]));
    const m = result.merge ?? {};
    const changed = (m.changedProducts ?? []).map((id) => esc(names[id] ?? id));
    return `
      <div class="banner ok"><strong>Sync finished</strong>
        Sent ${entries(result.opsSent)}, received ${entries(result.opsReceived)}.
        ${result.photosSent || result.photosReceived ? `Photos: ${result.photosSent} sent, ${result.photosReceived} received.` : ''}
        Used ${bytes(syncBytes(result))} in ${seconds(result.durationMs)}.
      </div>
      ${result.photoError ? `<p class="small muted">Some photos could not be transferred (${esc(result.photoError)}). They will be tried again at the next sync.</p>` : ''}
      ${
        m.applied
          ? `<div class="card"><h2 style="margin-top:0">What changed</h2>
              <p>${entries(m.applied)} from other phones were added.</p>
              ${changed.length ? `<p>Stock changed for: ${changed.join(', ')}.</p>` : ''}
              ${m.pending ? `<p class="muted small">${entries(m.pending)} are waiting for earlier entries and will be added on the next sync.</p>` : ''}
            </div>`
          : ''
      }
      ${
        m.oversold?.length
          ? `<div class="banner warn" role="alert"><strong>Check stock: more was sold than recorded</strong>
              ${m.oversold.map((p) => `${esc(p.name)} is short by ${p.oversoldBy}.`).join(' ')}
              Phones sold the same items while offline. No sale was lost; please count the shelf.</div>`
          : ''
      }`;
  }

  function draw() {
    el.innerHTML = `
      <h1>Sync</h1>
      <div class="card">
        <div class="row"><div class="grow">
          <div class="name">${ctx.online ? 'Online' : 'Offline'}</div>
          <div class="small muted">Last synced ${timeAgo(store.lastSuccessfulSync)} · ${entries(store.unsyncedCount)} not synced</div>
        </div></div>
        ${
          ctx.online
            ? `<div class="actions"><button type="button" class="secondary block" data-check>${plan ? 'Check again' : 'Check what needs to be sent'}</button></div>`
            : '<p class="small muted">Sales are still saved on this phone. Sync when you have a connection.</p>'
        }
      </div>
      ${error ? `<div class="banner error"><strong>Sync did not finish</strong>${esc(error)} Nothing was lost; try again when the connection is better.</div>` : ''}
      ${costCard()}
      ${resultCard()}
      ${store.settings.autoSync ? '<p class="small muted">Automatic sync is on: this phone also syncs by itself when a connection returns. Change this in Data usage.</p>' : ''}`;
  }

  el.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-check')) {
      busy(t, async () => {
        error = null;
        result = null;
        try {
          plan = await store.plan();
        } catch (err) {
          plan = null;
          error = friendlyError(err);
        }
        draw();
      });
    }
    if (t.hasAttribute('data-confirm')) {
      busy(t, async () => {
        try {
          result = await store.sync(plan); // Only after confirmation
          plan = null;
          error = null;
          store.listDevices().catch(() => {}); // refresh phone names shown on sales
        } catch (err) {
          error = friendlyError(err);
        }
        draw();
      });
    }
  });

  // Coming from setup on a staff phone: check straight away.
  if (ctx.online && !plan && !result && store.history.length === 0 && store.registered) {
    store.plan().then((p) => {
      plan = p;
      draw();
    }, () => {});
  }
  draw();
}

export function leave() {
  plan = null;
  result = null;
  error = null;
}
