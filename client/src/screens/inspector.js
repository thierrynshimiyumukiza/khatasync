// Sync inspector (FR71): evaluator-only technical view. Distributed-systems terms are allowed
// here and nowhere else (NFR16). Two phones that have exchanged everything show the same
// ledger fingerprint, which makes convergence visible during a demonstration (FR41).
import { fingerprint, vectorClock as vc } from '@khatasync/core';
import { esc, deviceName, dateTime, confirmDialog, toast } from '../ui.js';

async function shortHash(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest).slice(0, 6), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function render(ctx) {
  const { store } = ctx;
  const r = store.replica;
  const devices = [...new Set([...Object.keys(r.clock), ...Object.keys(store.serverClock)])].sort();
  const last = [...store.history].reverse().find((h) => h.result === 'ok');
  const keyList = (keys) => (keys?.length ? keys.map((k) => `<div>${esc(k)}</div>`).join('') : '<div class="muted">none</div>');
  return `
    <h1>Sync inspector</h1>
    <p class="small muted">Technical view for evaluation (FR71). Shop owners and staff do not need this screen.</p>
    <div class="card">
      <div class="stat"><span class="muted">Merge mode</span><b>CRDT (KhataSync)</b></div>
      <div class="stat"><span class="muted">Device</span><span class="mono">${esc(store.device.deviceId)}</span></div>
      <div class="stat"><span class="muted">Ledger fingerprint</span><span class="mono" id="fp">…</span></div>
      <div class="stat"><span class="muted">Operations in log</span><b>${r.log.size}</b></div>
      <div class="stat"><span class="muted">Waiting for dependencies</span><b>${r.pending.size}</b></div>
    </div>
    <h2>Vector clocks</h2>
    <div class="card scroll-x">
      <table><thead><tr><th>Device</th><th class="num">This device</th><th class="num">Server (last seen)</th><th class="num">Checkpoint</th></tr></thead><tbody>
      ${devices
        .map(
          (d) => `<tr><td>${esc(deviceName(store, d))}<div class="mono small muted">${esc(d)}</div></td>
            <td class="num">${vc.get(r.clock, d)}</td><td class="num">${vc.get(store.serverClock, d)}</td>
            <td class="num">${r.checkpoint ? vc.get(r.checkpoint.clock, d) : '—'}</td></tr>`,
        )
        .join('') || '<tr><td colspan="4" class="muted">No operations yet.</td></tr>'}
      </tbody></table>
    </div>
    <h2>Last successful synchronization</h2>
    <div class="card">
      ${
        last
          ? `<div class="small muted">${dateTime(last.startedAt)} · ${last.bytesSent + last.bytesReceived} B on the wire (${(last.rawBytesSent ?? 0) + (last.rawBytesReceived ?? 0)} B as plain JSON)</div>
             <div class="lab" style="margin-top:8px">
               <div><b>Sent (${last.opsSent})</b><div class="log mono">${keyList(last.sentKeys)}</div></div>
               <div><b>Received (${last.opsReceived})</b><div class="log mono">${keyList(last.receivedKeys)}</div></div>
             </div>
             <p class="small">Applied ${last.merge?.applied ?? 0}, duplicates ignored ${last.merge?.duplicates ?? 0}, rejected ${last.merge?.rejected ?? 0}, waiting ${last.merge?.pending ?? 0}.</p>`
          : '<p class="muted">No synchronization yet.</p>'
      }
    </div>
    <div class="actions"><button class="secondary" data-rebuild>Rebuild ledger from log (FR26)</button></div>`;
}

export function mount(root, ctx) {
  shortHash(fingerprint(ctx.store.replica.ledger)).then((h) => {
    const el = root.querySelector('#fp');
    if (el) el.textContent = h;
  });
  root.querySelector('[data-rebuild]').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Rebuild the ledger?',
      message: 'Stock and sales figures are discarded and recalculated by replaying every stored entry. No entry is changed.',
      ok: 'Rebuild',
    });
    if (!ok) return;
    const before = fingerprint(ctx.store.replica.ledger);
    await ctx.store.rebuild();
    toast(before === fingerprint(ctx.store.replica.ledger) ? 'Rebuilt: identical to before' : 'Rebuilt: figures changed', { ms: 3500 });
    ctx.rerender();
  });
}
