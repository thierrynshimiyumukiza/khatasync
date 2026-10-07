# 0001 — Quantities are whole units; money is whole paisa

**Status:** accepted · **Requirements:** FR06, FR13, FR70, NFR11

## Context
Stock and money are summed across devices. Floating-point sums such as 0.1 + 0.2 are not
exact, and two replicas adding the same numbers in a different order can get different
results. That would break convergence (FR41) even though the merge itself is correct.

## Alternatives considered
| Option | Exact | Order-independent | Simple UI |
|---|---|---|---|
| A. Floating-point quantities and taka | no | no | yes |
| B. Integer milli-units and integer paisa | yes | yes | needs unit conversion everywhere |
| **C. Integer quantities of the product's unit, integer paisa** | yes | yes | yes |

## Decision
Option C. Quantities are positive integers of the product's own unit. A shop that sells
loose goods defines the unit at the granularity it sells, for example "250 g" or "1 kg pack".
Prices and totals are integer paisa, parsed from and displayed as taka with two decimals.

## Consequences
- All ledger arithmetic is exact integer arithmetic, so addition order cannot matter.
- Fractional quantities such as 1.5 kg cannot be entered; this is a stated limitation.
