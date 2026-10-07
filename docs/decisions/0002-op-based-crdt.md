# 0002 — Operation-based CRDT with causal delivery

**Status:** accepted · **Requirements:** FR32, FR34–FR41, FR69

## Context
SRS 8.1.3 describes the stock counters in state-based form: each device raises only its own
totals and replicas merge counters with the element-wise maximum. The system also keeps an
append-only log of operations, delivers them in causal order (FR32) and applies each one
exactly once (FR35).

## Alternatives considered
| Option | How replicas converge | What is exchanged | Notes |
|---|---|---|---|
| A. Last-write-wins on records | later timestamp replaces earlier | whole records | baseline (FR61); loses concurrent sales |
| B. State-based CRDT | join (max) of full states | whole state | state grows with devices × products; no history |
| **C. Operation-based CRDT** | apply each operation once, in causal order | only missing operations | effects must commute; needs exactly-once causal delivery |

## Decision
Option C. Since the log and causal delivery are required anyway, the ledger applies each
operation's effect once. Every effect is designed to commute with every concurrent effect:

- sale → insert into a grow-only set keyed by (device, seq);
- receipt, opening stock → add to `inc[device]`; loss, sale → add to `dec[device]`;
- reversal → mark the sale and add its quantities to `ret[device of the sale]`, only the first
  time; concurrent reversals keep the smallest reversal key, so the result is order-independent;
- product field edit → register write: causally later wins; concurrent writes are ordered by
  device identifier.

Quantity = Σinc − Σdec + Σret. Stock may go negative; the oversell is reported (FR69).

## Verification
Property-based tests (fast-check, `core/test/ledger.test.js`) generate random 4-device histories
with partial exchanges and check, for hundreds of cases each: convergence under shuffled,
duplicated and chunked delivery; no lost operations; stock equal to an independent oracle;
commutativity and associativity over batches; exactly-once application. Mutation check:
breaking the concurrent-edit tie-break or the reversal rule makes these tests fail.

## Consequences
- **SRS updated (8.1.3, 2026-10-07):** previously said counters are merged with the element-wise maximum.
  The implemented design reaches the same converged values by applying operations exactly once;
  the `ret` counter is an addition for reversals.
- Only missing operations travel over the network (NFR04).
