# 0006 — Client persistence: log first, derived state second, detect and rebuild

**Status:** accepted · **Requirements:** FR14, FR15, FR20, FR26, NFR01, NFR02, NFR18, NFR19, NFR20, NFR28

## Context
A sale shown as "recorded" must survive the phone switching off at any moment (FR15, NFR18), and
opening the app must not replay the whole log (NFR02). IndexedDB transactions are atomic per
transaction, but the operation log and the derived stores are written at different moments.

## Alternatives considered
| Option | Survives power cut | Fast start | Complexity |
|---|---|---|---|
| A. Keep everything in memory, save periodically | no | yes | low |
| B. One transaction for log + all derived stores per sale | yes | yes | derived writes depend on in-memory state computed before commit |
| **C. Log first; derived state second; a stored "derived clock" detects a gap and triggers rebuild** | yes | yes | small |
| D. Store only the log; replay on every start | yes | no (violates NFR02) | lowest |

## Decision
Option C (`client/src/shopStore.js`):
1. build the operation; 2. commit it with the clock (one transaction); 3. apply it in memory;
4. commit the changed product/stock/sale records and `meta.derived.clock` (one transaction);
5. only then show "recorded".

On start the clock is recomputed from the log itself. If `meta.derived.clock` differs, the derived
state is older than the log and is rebuilt from it (FR26, NFR19). Received operations are written in
one transaction after they were fully received, validated and applied (NFR20). The app also asks the
browser for persistent storage, so the data is less likely to be evicted on low storage.

## Verification
`client/test/shopStore.test.js` (fake-indexeddb): reopen without rebuild; simulated power cut between
steps 2 and 4 triggers a rebuild with the correct stock; two devices sync over real HTTP and keep the
received operations and history after a restart; a failed sync leaves local data intact.
