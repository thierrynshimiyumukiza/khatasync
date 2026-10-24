# 0009 — The books of account are derived by double entry from the ledger

**Status:** accepted

## Context
Shop owners want profit, the cash in the drawer and, for lenders or an accountant, the usual books:
cash book, petty cash book, sales/purchases/returns journals, general ledger, trial balance,
income statement and balance sheet. Several phones record offline and merge later.

## Alternatives considered
| Option | Merge behaviour | Typing for the user |
|---|---|---|
| A. Users post journal entries (debit/credit) themselves | entries are a grow-only set, fine | high; shopkeepers do not think in debits and credits |
| B. Store running account balances and update them | concurrent updates overwrite or double count | none |
| **C. Derive one balanced journal entry from each recorded action; every book is a view** | the journal is a function of the ledger, so it converges with it | none beyond what is recorded today |

## Decision
Option C (`core/src/books.js`). The sale, return, purchase with a cost, expense, stock loss and
money move already in the ledger each produce one entry with equal debits and credits:

| Action | Entry |
|---|---|
| Sale (cash or bKash/Nagad) | Dr Cash or Mobile / Cr Sales; Dr Cost of goods sold / Cr Stock (sale line cost) |
| Reversed sale | Dr Sales returns / Cr Cash or Mobile; Dr Stock / Cr Cost of goods sold |
| Delivery with a cost | Dr Stock / Cr Cash or Mobile |
| Opening stock with a cost | Dr Stock / Cr Owner's capital |
| Expense | Dr Expense (category) / Cr Cash, Mobile or Petty cash |
| Stock loss | Dr Stock lost / Cr Stock, at the current average cost |
| Money move | owner → place: Dr place / Cr Capital; place → owner: Dr Drawings / Cr place; else Dr to / Cr from |

Every book filters or sums the journal. Because each entry balances, **the trial balance balances
and the balance sheet equation holds after any merge, in any arrival order**; this is a direct
consequence of the design, and is checked by a property test over random multi-phone histories.

New recorded facts this needs: payment method on a sale (`payment: cash | mobile`), what a
delivery or expense was paid from (`paidFrom`), money moves (`money.move` with from/to among
owner, cash, mobile, petty), and dated grow-only records in the ledger for purchases with a cost,
stock losses and money moves (counters alone have no dates). A reversal now keeps its time
(`reversedAt`, with the winning reversal) so a return is dated when it happened.

A duplicate order sale (decision 0008) and a removed expense are not in the books.

**Saved data from older versions:** the derived state carries a format number
(`LEDGER_FORMAT`). A phone that saved an older format rebuilds the derived state once from the
whole operation log on start (the old checkpoint is dropped; the next sync makes a new one), so
the books cover everything recorded before the update.

## Limits (stated in the app)
Cash basis: no customer credit (khata) or supplier credit yet, so no receivables or payables.
Stock at average cost; losses valued at the current average cost, so their value can change when
deliveries with a cost arrive later. No tax, no depreciation.

## Verification
- `core/test/books.test.js`: a full shop day checked against hand-calculated cash, bKash and
  petty cash balances, income statement, balance sheet and cash book; periods carry balances
  forward; removed expenses and duplicate order sales are excluded; validation; and a property
  test: in random three-phone histories delivered in random orders, the trial balance and balance
  sheet always balance and every phone derives the identical journal.
- `client/test/booksUi.test.js`: opening cash and money moves, payment by bKash, the books
  screens, and the one-time rebuild of data saved by an older version.
