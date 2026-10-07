# Step 8–9 browser test (2026-10-07)

Built app served by the real server (`npm run build && npm start`), Chrome mobile viewport 375×812.
Two "phones" were simulated with two origins (`localhost:8787` and `127.0.0.1:8787`), which have
separate IndexedDB storage.

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Create shop on owner phone (FR01) | shop created, redirected to Add product | — |
| 2 | Add product Rice 1kg, ৳90, stock 12 (FR06) | listed; status bar shows "1 not synced" (FR24) | `product-added-unsynced.jpg` |
| 3 | Sale of 7 using only taps and keypad (FR13, NFR13) | "Sale recorded: ৳630.00" | — |
| 4 | Sync screen before sending (FR51–FR57, NFR15) | 2 entries, about 300 B, "no estimate yet" | `sync-cost-before-confirm.jpg` |
| 5 | Home after sync | ৳630 today, "synced just now", 0 not synced | `home-after-sync.jpg` |
| 6 | Staff phone joins with shop ID + code (FR03) | joined; sync plan shows 2 entries to receive | — |
| 7 | Concurrent offline sales: staff 4, owner 3 (stock 5) | staff sync shows "Rice 1kg is short by 2… No sale was lost" (FR69) | `staff-sync-oversold-warning.jpg` |
| 8 | Inspector on both phones (FR71) | identical ledger fingerprint `5ed939396bf3` (FR41) | — |
| 9 | Server stopped, page reloaded (FR20) | app loaded from service-worker cache; sale of 2 recorded offline (FR14) | — |
| 10 | Server restarted, sync | estimate "about 196 B", actual 196 B; time estimate now shown (FR53) | — |
| 11 | Merge lab, Problem Statement scenario (FR62) | KhataSync: stock −1, 2 sales, "Correct"; LWW: stock 6, 1 sale, "Wrong, and no error was shown" | `merge-lab-crdt-vs-lww.jpg` |

## Defects found and fixed during this test
1. Product and stock forms did not save: the click handler re-rendered the screen before the form's
   submit event, detaching the form. Fixed by ignoring submit buttons in the click handler.
2. Values in the cost card and product list were not right-aligned (`.grow` only applied inside `.row`).
3. The sticky total bar covered the bottom row of the keypad on short screens; made non-sticky.
4. The status bar said "Online" while the server was down (network up, server unreachable). The app now
   shows "Server not reachable" after a failed request.
