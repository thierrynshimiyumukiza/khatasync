# 0005 — Compact wire format for operation batches

**Status:** accepted · **Requirements:** NFR04, NFR23, FR52, FR55 · **Motivated by:** decision 0004

## Context
The evaluation showed that CRDT bytes per synchronization grew with the number of devices
(2.3 KB at 2 devices, 9.4 KB at 8), because every operation carries a full vector clock (NFR23).
At 8 devices this was more than the stronger LWW baseline (7.1 KB). Data cost matters in the
target setting, so this was worth fixing.

## Alternatives considered
| Option | Saving | Cost |
|---|---|---|
| A. Plain JSON (before) | — | — |
| B. gzip / CompressionStream | large on big batches | CPU on low-end phones; byte estimate before sending becomes approximate |
| C. Drop clocks from operations, send one batch clock | very large | breaks causal delivery of individual operations (FR32) |
| **D. Structural encoding** | ~45–50% | small, deterministic code; exact byte estimate preserved |

## Decision
Option D (`core/src/wire.js`). Within a batch sorted by (device, seq):
- short field names and numeric type codes;
- the device's own clock entry is never sent (it equals `seq`);
- only clock entries that changed since the previous operation of the same device are sent;
- device time is sent as a difference from that previous operation.
Decoding restores operations identical to the originals (property test over random multi-device
histories, `core/test/wire.test.js`), so validation, identity and merge are unchanged. The HTTP API
accepts `enc: "w1"` batches and still accepts plain operations. Estimates (FR52) and reported usage
(FR55) are measured on the wire format.

## Result (`npm run eval`, mean bytes per synchronization)
| Devices | CRDT plain JSON | CRDT wire format | LWW, sale documents | LWW, sales list |
|---|---|---|---|---|
| 2 | 2,349 | **1,346** | 2,944 | 3,776 |
| 4 | 4,634 | **2,570** | 4,385 | 4,028 |
| 8 | 9,415 | **4,932** | 7,090 | 4,179 |

## Honest reading
About 29% of the saving comes from short field names, which the LWW designs could also use; the rest
comes from clock and time deltas, which only apply to operation logs. If LWW records were encoded with
short names too, `lww-doc` would be roughly 5 KB at 8 devices. The fair claim is therefore that
**KhataSync's data cost is comparable to LWW while losing no sales and keeping stock correct**, not
that it is categorically cheaper. The list-based LWW is smallest at 8 devices only because it discards
86% of the sales.
