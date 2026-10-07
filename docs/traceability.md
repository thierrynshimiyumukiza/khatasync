# Requirement traceability

Status: ✅ implemented and tested · 🟡 partly · ⬜ not started (client app, Step 8+)

| Requirement | Code | Tests | Status |
|---|---|---|---|
| FR01 Create shop, FR03 Join shop | `core/src/relay.js`, `server/src/sqliteRelay.js`, `server/src/app.js` | `server/test/*` | ✅ server · ⬜ UI |
| FR02 Device identifier | `core/src/operation.js` (format) | `core/test/operation.test.js` | 🟡 generation in client |
| FR04 List devices, FR05 Remove device | relay `listDevices`, `removeDevice` | `server/test/relayContract.test.js` | ✅ server · ⬜ UI |
| FR06–FR10 Product and stock operations | `core/src/operation.js`, `core/src/ledger.js` | `core/test/ledger.test.js` | ✅ core · ⬜ UI |
| FR11, FR59 Product list / stock report | `ledger.listProducts` | `ledger.test.js` | ✅ core · ⬜ UI |
| FR12 Derived stock | `ledger.stockOf` | property test vs oracle | ✅ |
| FR13, FR16, FR19 Record sale, price override, device id | `operation.js`, `ledger.js` | `operation.test.js`, `ledger.test.js` | ✅ core · ⬜ UI |
| FR14, FR15 Offline sale, persist before confirm | — | — | ⬜ client storage |
| FR17 Reverse sale | `ledger.js` (`ret` counter, smallest reversal key) | concurrent-reversal property test | ✅ |
| FR18, FR58 Daily sales / summary | `ledger.salesBetween` | `ledger.test.js` | ✅ core · ⬜ UI |
| FR20 Offline load | — | — | ⬜ service worker |
| FR21–FR23 Append-only log, structure, identity | `operation.js`, `replica.js` | `operation.test.js`, `replica.test.js` | ✅ |
| FR24, FR25 Pending count, offline status | — | — | ⬜ UI |
| FR26 Rebuild from log | `Replica.rebuild` | property test | ✅ |
| FR27–FR31, FR33 Vector clocks | `core/src/vectorClock.js` | `vectorClock.test.js` (lattice properties) | ✅ |
| FR32 Causal delivery | `Replica.receive`, `isDeliverable` | `replica.test.js`, shuffled-delivery property | ✅ |
| FR34–FR38, FR41 Merge without loss/duplication, order independence, convergence | `ledger.js`, `replica.js` | property tests (`ledger.test.js`) | ✅ |
| FR39 Product field conflicts | `ledger.writeWins` (clock sum, device id) | 3+ writer property test — see decision 0003 | ✅ |
| FR40 Merge outcome | `Replica.receive` report, `SyncEngine` entry | `sync.test.js`, `http.test.js` | ✅ core · ⬜ UI |
| FR42–FR48 Sync protocol | `core/src/syncEngine.js`, relays | `sync.test.js`, `relayContract.test.js`, `http.test.js` | ✅ |
| FR49 Automatic sync setting | — | — | ⬜ client |
| FR50 Sync history | `SyncEngine.history` | `sync.test.js` | ✅ core · ⬜ storage |
| FR51–FR57 Cost reporting | `core/src/costEstimator.js`, `SyncEngine.plan` | `sync.test.js` | ✅ core · ⬜ UI |
| FR60 Export ledger | — | — | ⬜ client |
| FR61, FR62 LWW modes | `core/src/lww.js`, `eval/src/runner.js` | `lww.test.js`, `runner.test.js` | ✅ harness · ⬜ app switch |
| FR63–FR68 Evaluation | `eval/src/*` | `eval/test/runner.test.js`; `npm run eval` | ✅ |
| FR69 Oversell warning | `ledger.oversoldProducts`, merge report | Problem Statement test, HTTP test | ✅ core · ⬜ UI |
| FR70 BDT in paisa | `core/src/money.js` | `operation.test.js` | ✅ |
| FR71 Sync inspector | — | — | ⬜ client |
| FR72 Checkpoint | `Replica.takeCheckpoint`, relay `stableClock` | `replica.test.js`, `relayContract.test.js` | ✅ |
| NFR04 Selective transfer | `opsMissingFrom`, relay `pull`, compact wire format `core/src/wire.js` | `sync.test.js`, `wire.test.js` | ✅ |
| NFR07 HTTPS | — | — | ⬜ deployment (Step 10) |
| NFR08, NFR09 Shop scope, device auth | relays, `app.js` headers | contract + HTTP tests | ✅ |
| NFR10 Log immutability | no update/delete path in relay or replica | code review | ✅ |
| NFR11 Input validation | `validateOperation`, `app.js` | `operation.test.js`, HTTP test | ✅ |
| NFR26–NFR28 Separation, single creation point, storage abstraction | `core/` has no browser code; `createOperation` | lint rule on `core/` globals | ✅ / 🟡 NFR28 in client |
| NFR29 Property-based merge tests | `core/test/*.test.js` | fast-check | ✅ |
| NFR33 Version field | `OPERATION_VERSION`, `validateOperation` | `operation.test.js` | ✅ |
| NFR34 No paid dependency | Express, node:sqlite, Vitest, fast-check, ESLint | — | ✅ |
| NFR35 Reproducible evaluation and CI | `npm run eval`, `.github/workflows/ci.yml` | CI on every push | ✅ |
