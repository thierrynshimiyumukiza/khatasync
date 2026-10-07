# Step 10 — Test on two Android phones

Service workers need HTTPS on a real phone (NFR07). A free Cloudflare quick tunnel gives the laptop a
temporary HTTPS address; no Cloudflare account is needed.

## One-time setup (laptop)
```bash
winget install Cloudflare.cloudflared
```

## Each test session
1. `npm run build` then `npm start` (server + app on http://localhost:8787).
2. In a second terminal: `npm run tunnel`. It prints an address like `https://<random>.trycloudflare.com`.
   Anyone with that address can open the app while the tunnel runs; it stops when you close it.
3. On both phones open that address in Chrome. Menu → **Add to Home screen** (NFR31).

## Checklist (record a screenshot or a time for each row in `docs/evidence/step10-phones/`)
| # | Check | Requirement | Expected |
|---|---|---|---|
| 1 | Owner phone: create shop, add 2 products | FR01, FR06 | works |
| 2 | Staff phone: join with shop ID + code, sync | FR03 | products appear |
| 3 | Install both from the home screen | NFR31 | opens without browser bar |
| 4 | Airplane mode on both, close and reopen the app | FR20 | app opens |
| 5 | Offline: owner sells 7, staff sells 6 of a product with stock 12 | FR14 | both show "Sale recorded" |
| 6 | Force-close the app immediately after "Sale recorded", reopen | FR15, NFR18 | sale still there |
| 7 | Airplane mode off, sync both (staff, owner, staff) | FR42–FR48 | both show stock −1 and an oversold warning |
| 8 | Inspector on both phones | FR41, FR71 | same ledger fingerprint |
| 9 | Sync screen: estimate vs "Sync finished" bytes | FR52, FR55 | estimate close to actual |
| 10 | Time to record a one-item sale by hand (stopwatch, 5 tries, includes tapping) | NFR13 | note the median |
| 11 | Inspector → Rebuild with ~500 entries (use Merge lab or repeated sales) | FR26, NFR05 | note the time |
| 12 | Merge lab on a phone, step through | FR62 | KhataSync correct, LWW wrong |
| 13 | Owner removes staff phone; staff tries to sync | FR05 | staff is refused, data kept |
| 14 | Open `/bench.html` on each phone, wait for "Finished", copy results into `docs/evidence/step10-phones/benchmark.md` | NFR01, NFR02, NFR05 | timings recorded |

Phone model, Android version, Chrome version and free storage should be written at the top of the
evidence file.
