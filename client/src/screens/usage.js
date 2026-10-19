// Data usage and storage.
import { usageTotals, syncBytes } from '@khatasync/core';
import { bytes, dateTime, shortDuration } from '../ui.js';

const entries = (n) => `${n} entr${n === 1 ? 'y' : 'ies'}`;

export function render(ctx) {
  const { store } = ctx;
  const totals = usageTotals(store.history);
  const rows = [...store.history].reverse().slice(0, 50);
  return `
    <h1>Data usage</h1>
    <div class="card">
      <div class="stat"><span class="muted">Today</span><span class="value">${bytes(totals.todayBytes)}</span></div>
      <div class="stat"><span class="muted">This month</span><span class="value">${bytes(totals.monthBytes)}</span></div>
    </div>
    <div class="card switch">
      <div><div class="name">Sync automatically</div><div class="small muted">When a connection returns, sync without asking. Off by default to save data.</div></div>
      <input type="checkbox" role="switch" id="auto-sync" ${store.settings.autoSync ? 'checked' : ''} aria-label="Sync automatically" />
    </div>
    <div class="card">
      <div class="name">Download photos from other phones</div>
      <div class="segmented" role="radiogroup" aria-label="Download photos" style="margin:.5rem 0">
        ${[['always', 'Always'], ['wifi', 'Only on Wi-Fi'], ['never', 'Never']]
          .map(([v, label]) => {
            const on = (store.settings.photoDownload ?? 'always') === v;
            return `<button type="button" role="radio" aria-checked="${on}" class="${on ? 'on' : ''}" data-photo-dl="${v}">${label}</button>`;
          })
          .join('')}
      </div>
      <p class="small muted" style="margin:0">Each photo is small, about 15 KB, and is downloaded only once. Photos added on this phone are always sent so the other phones can see them.</p>
    </div>
    <h2>Past syncs</h2>
    <div class="card">
      ${
        rows.length === 0
          ? '<div class="empty">No syncs yet.</div>'
          : rows
              .map(
                (h) => `<div class="usage-row">
                  <div>
                    <div class="name">${dateTime(h.startedAt)}${h.result === 'ok' ? '' : ' <span class="tag warn">failed</span>'}</div>
                    <div class="small muted">Sent ${entries(h.opsSent)} · received ${entries(h.opsReceived)}${h.photosSent || h.photosReceived ? ` · ${(h.photosSent ?? 0) + (h.photosReceived ?? 0)} photos` : ''}</div>
                  </div>
                  <div class="right">
                    <div><b>${bytes(syncBytes(h))}</b></div>
                    <div class="small muted">${shortDuration(h.durationMs)}</div>
                  </div>
                </div>`,
              )
              .join('')
      }
    </div>
    <h2>Storage on this phone</h2>
    <div class="card" id="storage-info"><p class="muted">Checking…</p></div>`;
}

export function mount(root, ctx) {
  root.querySelector('#auto-sync').addEventListener('change', (e) => ctx.store.setSetting('autoSync', e.target.checked));
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-photo-dl]');
    if (!b) return;
    await ctx.store.setSetting('photoDownload', b.dataset.photoDl);
    ctx.rerender();
  });
  ctx.store.storageInfo().then((info) => {
    root.querySelector('#storage-info').innerHTML = `
      <div class="stat"><span class="muted">Entries stored</span><b>${info.operations}</b></div>
      <div class="stat"><span class="muted">Space used</span><b>${info.usageBytes === null ? 'unknown' : bytes(info.usageBytes)}</b></div>
      <p class="small muted">Entries are never deleted, so this grows slowly over time.</p>`;
  });
}
