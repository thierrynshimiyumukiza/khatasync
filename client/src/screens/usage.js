// Data usage and storage.
import { usageTotals } from '@khatasync/core';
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
                    <div class="small muted">Sent ${entries(h.opsSent)} · received ${entries(h.opsReceived)}</div>
                  </div>
                  <div class="right">
                    <div><b>${bytes((h.bytesSent ?? 0) + (h.bytesReceived ?? 0))}</b></div>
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
  ctx.store.storageInfo().then((info) => {
    root.querySelector('#storage-info').innerHTML = `
      <div class="stat"><span class="muted">Entries stored</span><b>${info.operations}</b></div>
      <div class="stat"><span class="muted">Space used</span><b>${info.usageBytes === null ? 'unknown' : bytes(info.usageBytes)}</b></div>
      <p class="small muted">Entries are never deleted, so this grows slowly over time.</p>`;
  });
}
