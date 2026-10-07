# Benchmark results (`/bench.html`)

The benchmark page runs the real app code on the device that opens it, using a temporary database
that is deleted afterwards. Open `https://<tunnel>/bench.html` on each phone, wait for "Finished",
tap "Copy results" and paste the JSON below.

## Laptop baseline (2026-10-07)
Windows laptop, 8 CPU cores, 16 GB, Chromium 152.

| Test | Result |
|---|---|
| Save one sale (IndexedDB write, then figures) | 1.1 ms median, 95% under 2.4 ms |
| Open the app with 220 stored entries | 7.6 ms |
| Merge 1,000 entries arriving out of order | 5.2 ms |
| Rebuild figures from 1,000 entries | 4.0 ms |
| Encode 1,000 entries for sending | 122 KB (plain JSON 215 KB), 3.3 ms |
| Merge 5,000 entries arriving out of order | 27 ms |
| Rebuild figures from 5,000 entries | 23 ms |
| Encode 5,000 entries for sending | 614 KB (plain JSON 1,092 KB), 8.1 ms |

## Owner phone
_paste results here_

## Staff phone
_paste results here_
