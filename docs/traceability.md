# Requirement traceability

Status: ✅ implemented and tested · 🟡 implemented, needs real-phone check (Step 10) · ⬜ not started
Browser test record: `docs/evidence/step8-browser/README.md`

| Requirement | Code | Verification | Status |
|---|---|---|---|
| FR01 Create shop, FR03 Join shop | relays, `server/src/app.js`, `client/src/screens/setup.js` | contract + HTTP + client tests; browser test 1, 6 | ✅ |
| FR02 Device identifier | `ShopStore.#load` (`randomId`, stored once) | `client/test/shopStore.test.js` | ✅ |
| FR04 List devices, FR05 Remove device | relay `listDevices`/`removeDevice`, `screens/devices.js` | contract tests; client test | ✅ |
| FR06–FR08 Add, edit, deactivate product | `operation.js`, `ledger.js`, `screens/products.js` | ledger tests; browser test 2 | ✅ |
| FR09, FR10 Stock receipt, loss | `ledger.js`, `screens/stock.js` | ledger tests | ✅ |
| FR11, FR59 Product list, stock report | `ledger.listProducts`, `screens/products.js`, `screens/reports.js` | ledger tests | ✅ |
| FR12 Derived stock | `ledger.stockOf` | property test vs independent oracle | ✅ |
| FR13, FR16 Record sale, price override | `screens/sell.js` | browser test 3 | ✅ |
| FR14, FR15 Offline sale, stored before confirmation | `ShopStore.record` (decision 0006) | client tests; browser test 9 | ✅ |
| FR17 Reverse sale | `ledger.js` (`ret` counter), `screens/sales.js` | concurrent-reversal property test | ✅ |
| FR18, FR58 Sales of the day, daily summary | `ledger.salesBetween`, `screens/sales.js`, `screens/reports.js` | ledger test | ✅ |
| FR19 Recording device | sale `deviceId`; labels cached by `ShopStore.listDevices` | browser test | ✅ |
| FR20 Offline application load | `client/src/sw-template.js`, `client/vite.config.js` | browser test 9 (server stopped) | ✅ 🟡 |
| FR21–FR23 Append-only log, structure, identity | `operation.js`, `replica.js`, IndexedDB `operations` | unit tests | ✅ |
| FR24, FR25 Unsynced count, online state | `ShopStore.unsyncedCount`, status bar in `main.js` | client test; browser tests 2, 9 | ✅ |
| FR26 Rebuild from log | `Replica.rebuild`, `ShopStore` load check, inspector button | property test; client crash test | ✅ |
| FR27–FR31, FR33 Vector clocks | `core/src/vectorClock.js` | lattice property tests | ✅ |
| FR32 Causal delivery | `Replica.receive` | shuffled-delivery property | ✅ |
| FR34–FR38, FR41 No loss, no duplicates, order independence, convergence | `ledger.js`, `replica.js` | property tests; harness; browser test 8 | ✅ |
| FR39 Product field conflicts | `ledger.writeWins` (decision 0003) | 3+ writer property test | ✅ |
| FR40 Merge outcome | merge report, `screens/sync.js` | browser test 7 | ✅ |
| FR42–FR48 Sync protocol | `syncEngine.js`, relays, HTTP API | sync, contract, HTTP, client tests | ✅ |
| FR49 Automatic sync (off by default) | `main.js` `autoSync`, `screens/usage.js` | browser test: toggle on, `online` event syncs without asking | ✅ |
| FR50 Sync history | `SyncEngine.history`, IndexedDB `syncHistory`, `screens/usage.js` | client test | ✅ |
| FR51–FR57 Cost reporting | `costEstimator.js`, `wire.js`, `screens/sync.js` | sync tests; browser tests 4, 10 | ✅ |
| FR60 Export | `screens/reports.js`, `ShopStore.exportData` | client test: exported log rebuilds to the same fingerprint | ✅ |
| FR61, FR62 LWW modes | `core/src/lww.js`, eval runner, `screens/lab.js` | LWW tests; harness; browser test 11 | ✅ |
| FR63–FR68 Evaluation | `eval/src/*` | `npm run eval` | ✅ |
| FR69 Oversell warning | `ledger.oversoldProducts`, home/stock/sync screens | Problem Statement test; browser test 7 | ✅ |
| FR70 BDT in paisa | `core/src/money.js` | unit tests | ✅ |
| FR71 Sync inspector | `screens/inspector.js` | browser test 8 | ✅ |
| FR72 Checkpoint | `Replica.takeCheckpoint`, relay `stableClock`, IndexedDB `checkpoint` | replica + contract tests | ✅ |
| NFR01 Local write completion | `ShopStore.record` (no network) | browser test 9 | ✅ |
| NFR02 Cached derived state | `Replica.restore`, IndexedDB derived stores | client test (no rebuild on reopen) | ✅ |
| NFR03, NFR04 Merge cost, selective transfer | `Replica.receive` (only received ops), `opsMissingFrom`, `wire.js` | sync + wire tests | ✅ |
| NFR05 Low-end devices | plain JS, no framework; `/bench.html` | laptop baseline in `docs/evidence/step10-phones/benchmark.md`; phones pending | 🟡 Step 10 |
| NFR06 Application size | 75 KB JS / 23 KB gzipped, 7 KB CSS | `npm run build` | ✅ |
| NFR07 HTTPS | — | — | ⬜ Step 10 (tunnel) |
| NFR08, NFR09 Shop scope, device auth | relays, `app.js` headers | contract + HTTP tests | ✅ |
| NFR10 Log immutability | no update/delete path in relay, replica or client | code review | ✅ |
| NFR11 Input validation | `validateOperation`, `app.js`, form checks | unit + HTTP tests | ✅ |
| NFR12 Local data visibility | relies on device lock (documented) | — | ✅ |
| NFR13 Sale without typing | product grid + keypad | browser test 3 | ✅ |
| NFR14, NFR15, NFR16 Visibility and plain wording | status bar, sync screen, English UI | browser tests | ✅ |
| NFR17 Confirm unusual actions | `confirmDialog` for reverse, remove, export, deactivate | — | ✅ |
| NFR18 No loss on power failure | decision 0006 | client crash test | ✅ |
| NFR19, NFR20 Recoverable state, interrupted sync | load check, single-transaction persist after sync | client tests | ✅ |
| NFR21 Repeated delivery | `Replica.receive` duplicate check | property tests | ✅ |
| NFR22 Server independence | browser test 9 | | ✅ |
| NFR23–NFR25 Scalability | wire format (decision 0005), storage info screen, shop separation | wire + contract tests | ✅ |
| NFR26–NFR28 Separation, single creation point, storage abstraction | `core/` (lint-enforced globals), `createOperation`, memory/IndexedDB adapters | lint; tests | ✅ |
| NFR29 Property-based merge tests | `core/test/*.test.js` | fast-check | ✅ |
| NFR30–NFR32 Browser features, installable, no store | manifest, icons, service worker | browser test | ✅ 🟡 install on phone |
| NFR33 Version field | `OPERATION_VERSION`, `validateOperation` | unit test | ✅ |
| NFR34 No paid dependency | Express, node:sqlite, Vite, Vitest, fast-check, ESLint, fake-indexeddb | — | ✅ |
| NFR35 Reproducible evaluation and CI | `npm run eval`, GitHub Actions | CI on every push | ✅ |
