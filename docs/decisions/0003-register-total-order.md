# 0003 — Product field conflicts need a total order (design flaw found by simulation)

**Status:** accepted · **Requirements:** FR39, FR36, FR41 · **Found by:** evaluation harness, seed 6

## Context
FR39 as first designed (SRS 8.1.3): a causally later write to a product field wins; if two
writes are concurrent, the one from the larger device identifier wins.

## What the simulation found
`random-s6-d3` (3 devices, 100 actions) did not converge under CRDT mode: devices A and B held
different prices for product p1. A targeted property test (`core/test/ledger.test.js`,
"three or more devices editing the same field") then shrank the failure to four steps:

1. B sets the price → w1, clock {A:1, B:1}
2. D sets the price → w2, clock {A:1, D:1}
3. D sends its operations to A
4. A sets the price → w3, clock {A:2, D:1} (after w2, concurrent with w1)

The original rule gives: w2 beats w1 (concurrent, D > B); w3 beats w2 (causally later);
w1 beats w3 (concurrent, B > A). **The "wins" relation has a cycle**, so it is not an order,
and the final value depends on the order in which the writes arrive. With two devices this
cannot happen, which is why the two-device examples in the SRS never showed it.

## Alternatives considered
| Option | Converges | Keeps causal "later wins" | Shows conflicts to the user |
|---|---|---|---|
| A. Causal order, else device id (original) | **no** (cycle above) | yes | no |
| B. Device timestamp, else device id (LWW) | yes | no: depends on wall clocks (violates FR33) | no |
| **C. (sum of vector clock, device id)** | yes: total order | yes: a→b implies sum(a) < sum(b) | no |
| D. Multi-value register: keep all concurrent values | yes | yes | yes, needs extra UI |

## Decision
Option C. Writes are compared by the sum of their vector-clock entries, then by device
identifier. Because a happened-before b implies sum(a) < sum(b), a causally later write still
always wins, and because the comparison is a total order, every replica picks the same value
regardless of arrival order. It stays within the wording of FR39 ("a deterministic rule based on
the operation vector clock, with the device identifier used as a tie breaker").

## Verification
- With the original rule, the new property test fails within ~100 random cases; with option C it
  passes 500 cases. The full suite (51 tests) and 25 random harness scenarios pass.
- **SRS text to update in P2:** 8.1.3, third bullet ("When they are concurrent, the tie is broken
  by comparing device identifiers") should describe the (clock sum, device id) order and why.
