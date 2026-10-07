# KhataSync

Offline-first inventory and bookkeeping for informal micro enterprises. Several staff members
record sales on their own phones without a connection; when they reconnect, every device merges
into the same correct ledger: **no sale lost, none counted twice**. Before any sync, the app shows
how much mobile data and time it will cost.

BracU CSE400 thesis project — Nshimiyumukiza Thierry (23301701), supervised by Rafeed Rahman.

## Layout
| Folder | What it is |
|---|---|
| `core/` | Platform-independent logic: operations, vector clocks, CRDT ledger, causal delivery, sync engine, cost estimator, LWW baselines (NFR26) |
| `server/` | Synchronization relay: Express + built-in `node:sqlite`; stores and forwards operations, never merges (FR46) |
| `client/` | Progressive Web App: IndexedDB storage, service worker, 12 screens incl. Sync inspector and Merge lab |
| `eval/` | Evaluation harness: scenarios, CRDT vs LWW experiments, charts (FR63–FR68) |
| `docs/decisions/` | Design decisions and alternatives considered |
| `docs/traceability.md` | Requirement → code → test map |

## Commands
```bash
npm install          # once
npm test             # all unit, property-based, contract and HTTP tests
npm run lint
npm run eval         # regenerate eval/results (CSV, summary.md, SVG charts) from fixed seeds
npm run build        # build the app into client/dist
npm start            # server + built app on http://localhost:8787
npm run dev:client   # app with hot reload on :5173 (start the server too)
```
Requires Node.js 22.13 or newer. No database server, account or paid service is needed (NFR34).
