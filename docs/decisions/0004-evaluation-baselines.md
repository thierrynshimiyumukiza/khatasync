# 0004 — Evaluation baselines and fairness

**Status:** accepted · **Requirements:** FR61–FR68, NFR35

## Context
The evaluation must convince a reader that KhataSync is better than what a shop would
otherwise use, without comparing it against a straw man.

## Alternatives evaluated (three designs, identical inputs)
| Mode | What is replicated | Conflict rule |
|---|---|---|
| `crdt` — KhataSync | operations, exactly once, in causal order | CRDT rules (decisions 0002, 0003) |
| `lww` — FR61 baseline | product records, absolute stock, **one shop-wide sales list** | later device timestamp wins |
| `lww-doc` — stronger baseline | product records, absolute stock, **each sale its own record** | later device timestamp wins |

`lww-doc` was added because FR61's list-based baseline loses about 60% of sales even when devices
synchronize after almost every action; a reviewer could fairly say real apps store each sale as a
separate document. `lww-doc` answers that: it keeps every sale, and the evaluation shows its stock
is still wrong in every run, because stock is replicated as an absolute number.

## Fairness rules
1. **Identical inputs:** every mode runs the same scenario definition (FR62). Varying only the clock
   skew must not change the workload: the generator always draws the skew values (test in
   `eval/test/runner.test.js`).
2. **Delta sync for LWW:** LWW modes send only records changed since the last push and pull only
   records changed since the last pull (server version counter). The server returns its winning copy
   for any record it rejects. Sending full state every time would have inflated LWW byte counts.
3. **Order-independent comparison:** final states are compared with a sorted-key fingerprint, so key
   insertion order cannot make equal states look different.
4. **Reproducibility:** fixed seeds 1–30 per point; `npm run eval` regenerates all CSVs, the summary
   and the SVG charts (NFR35).

## Measurement bugs found and fixed while building the harness
| Bug | Effect before the fix | Fix |
|---|---|---|
| Skew drawn only when max skew > 0 | skew = 0 point used a different workload | always draw |
| LWW states compared with plain `JSON.stringify` | `lww-doc` reported "not converged" in 100% of runs | sorted-key fingerprint |
| LWW sent full state every sync | LWW bytes/sync inflated (e.g. 17.7 KB instead of 3.9 KB) | delta sync |
| Delta-LWW device kept a rejected local value | device and server silently disagreed | server returns winning copy |

## Result highlights (`eval/results/summary.md`)
- KhataSync: correct and converged in 100% of 1,911 executions; 0 sales lost; 0 duplicate applications.
- `lww`: 50% (2 devices) to 86% (8 devices) of sales lost; never correct.
- `lww-doc`: no sales lost, but stock wrong in 100% of random runs (mean error grows with devices and history).
- Both LWW modes report "converged": every device agrees on a wrong ledger, which is the silent failure
  described in the Problem Statement.
- **Cost (before decision 0005):** CRDT bytes per sync grew with the number of devices (2.3 KB at 2 devices,
  9.4 KB at 8), because every operation carries a vector clock (NFR23). At 8 devices that is more than
  `lww-doc` (7.1 KB). Fixed by the compact wire format: 4.9 KB at 8 devices (decision 0005).
