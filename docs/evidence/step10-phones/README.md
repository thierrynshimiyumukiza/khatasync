# Step 10 — Real phone test (2026-10-07)

**Setup.** Laptop runs the server (`npm start`) and a Cloudflare quick tunnel (HTTPS).
- **Owner device:** TECNO CK6n, Android 14 (mid-range: 8 cores, 8 GB), opened over the HTTPS tunnel.
- **Staff device:** laptop browser at `http://staff.localhost:8787` (separate origin, so separate
  IndexedDB storage). Only one physical phone was available for this session.

## Offline concurrent sales — the Problem Statement on real hardware
| # | Step | Device | Result |
|---|---|---|---|
| 1 | Create shop, add Rice 1kg (৳90, stock 5), sync | phone | done |
| 2 | Join shop with shop ID + code, sync | laptop | received Rice 1kg, stock 5 |
| 3 | Airplane mode on; close and reopen the app from the home screen | phone | app opened offline |
| 4 | Sell 3 while offline | phone | "Sale recorded: ৳270.00" |
| 5 | Force-close immediately after the sale, reopen, check Sales | phone | sale still present |
| 6 | Sell 4 (unaware of the phone's sale), sync | laptop | "Sale recorded: ৳360.00"; estimate about 196 B, actual 196 B |
| 7 | Airplane mode off, check cost, sync | phone | sent 1, received 1; 372 B on the wire (511 B as plain JSON) |
| 8 | Sync | laptop | received 1 entry (176 B); "Rice 1kg is short by 2… No sale was lost" |
| 9 | Stock screen | both | Rice 1kg **−2**, marked oversold |
| 10 | Sync inspector | both | ledger fingerprint **`a00a1ab92e7b` on both devices**; 3 entries, 0 waiting |

Phone inspector after step 7: vector clock phone 2 / laptop 1; server last seen phone 2 / laptop 1;
checkpoint phone 1 / laptop 0 (the product creation, known to both devices, is checkpointed).

**Conclusion.** Two devices recorded sales of the same product without contact, one of them with
the app killed straight after the sale. After syncing in either order, both hold an identical ledger
in which both sales are kept, stock is the correct −2, and the oversell is reported to the user.
Under last-write-wins the same steps would leave stock at 1 or 2 and lose one sale (see `eval/`).

## Performance
See `benchmark.md` (TECNO CK6n: a sale is stored in 4.4 ms median; merging 5,000 entries takes 55 ms).

## Still to do
- Install from the home screen in Chrome (the benchmark was run in Yandex Browser).
- Merge lab on the phone; owner removes the staff device and the staff sync is refused.
- Run `/bench.html` on an entry-level phone (2–3 GB RAM) to support the low-end-device claim.
