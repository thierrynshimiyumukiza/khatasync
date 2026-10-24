# KhataSync

Offline-first inventory and bookkeeping for informal micro enterprises. Several staff members
record sales on their own phones without a connection; when they reconnect, every device merges
into the same correct ledger: **no sale lost, none counted twice**. Before any sync, the app shows
how much mobile data and time it will cost.

BracU CSE400 thesis project — Nshimiyumukiza Thierry (23301701), supervised by Rafeed Rahman.

## Layout
| Folder | What it is |
|---|---|
| `core/` | Platform-independent logic: operations, vector clocks, CRDT ledger, causal delivery, sync engine, cost estimator, LWW baselines |
| `server/` | Synchronization relay: Express + built-in `node:sqlite`; stores and forwards operations, never merges |
| `client/` | Landing page (`/`), the Progressive Web App (`/app/`), the customer catalogue for WhatsApp orders (`/shop.html`) and an on-device benchmark (`/bench.html`) |
| `eval/` | Evaluation harness: scenarios, CRDT vs LWW experiments, charts |
| `docs/decisions/` | Design decisions and alternatives considered |
| `docs/traceability.md` | Requirement → code → test map |

## Commands
```bash
npm install          # once
npm test             # all unit, property-based, contract and HTTP tests
npm run lint
npm run eval         # regenerate eval/results (CSV, summary.md, SVG charts) from fixed seeds
npm run build        # build the app into client/dist
npm start            # server + landing page + app on http://localhost:8787 (app at /app/)
npm run dev:client   # app with hot reload on :5173 (start the server too)
```
Requires Node.js 22.13 or newer. No database server, account or paid service is needed.

## WhatsApp orders
In the app: **More → WhatsApp orders**. The shop's WhatsApp number is the phone number in the
shop profile. Share the catalogue link; customers pick products and send the order on WhatsApp;
tapping the link in their message opens the order in KhataSync, ready to sell, even offline.
How it works and why: `docs/decisions/0008-orders-cost-and-expenses.md`.

The catalogue page needs no server once the link is opened. To let customers open it while the
laptop is off, put the built files on any free static host and set that address in
**WhatsApp orders → Where customers open the catalogue**:
```bash
npm run build
```
then upload the contents of `client/dist` to the host (for example Cloudflare Pages, Netlify or
GitHub Pages). Only the catalogue page is opened from there; the shop's app and syncing stay on
the KhataSync server.
