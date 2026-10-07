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

## Owner phone — TECNO CK6n (2026-10-07)
Android 14, 8 CPU cores, 8 GB reported memory, 360×800 screen. Browser: Yandex Browser 26.8
(Chromium 150), opened over the HTTPS tunnel. Note: this is a mid-range phone, not an entry-level one,
so it does not by itself show behaviour on low-end hardware.

| Test | Phone | Laptop | Phone ÷ laptop |
|---|---|---|---|
| Save one sale (IndexedDB write, then figures) | 4.4 ms median, 95% under 6.9 ms | 1.1 ms | 4.0× |
| Open the app with 220 stored entries (no rebuild) | 17 ms | 7.6 ms | 2.3× |
| Merge 1,000 entries arriving out of order | 9.3 ms | 5.2 ms | 1.8× |
| Rebuild figures from 1,000 entries (result identical) | 6.6 ms | 4.0 ms | 1.7× |
| Encode 1,000 entries for sending | 122 KB (plain 215 KB), 8.9 ms | 3.3 ms | 2.7× |
| Merge 5,000 entries arriving out of order | 55 ms | 27 ms | 2.0× |
| Rebuild figures from 5,000 entries (result identical) | 34 ms | 23 ms | 1.5× |
| Encode 5,000 entries for sending | 614 KB (plain 1,092 KB), 24 ms | 8.1 ms | 2.9× |

Raw results: `bench-owner-tecno-ck6n.json`.

## Staff phone
_paste results here_
