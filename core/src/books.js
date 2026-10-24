// The books of account, derived from the ledger by double entry.
//
// Nothing here is stored or synced. Every sale, return, purchase, expense, stock loss and money
// movement in the ledger becomes one journal entry whose debits equal its credits, and every book
// (cash book, petty cash book, sales/purchases/returns journals, general ledger, trial balance,
// income statement, balance sheet) is a view of that journal. Because the journal is a function
// of the ledger, phones that hold the same ledger hold the same books; and because every entry
// balances on its own, the trial balance balances after any merge (see decision 0009).
//
// Simplifications for a micro shop: cash basis (no customer credit or supplier credit yet), stock
// valued at average cost, no tax, no depreciation. Stock losses are valued at the current
// average cost, so their value can change when deliveries with a cost arrive later.

import { EXPENSE_CATEGORIES } from './operation.js';
import { averageCost, isCounted } from './ledger.js';

const EXPENSE_NAMES = { rent: 'Rent', electricity: 'Electricity', transport: 'Transport', wages: 'Wages', supplies: 'Shop supplies', other: 'Other expenses' };

/** Chart of accounts. `type` decides the side the balance normally sits on. */
export const ACCOUNTS = Object.freeze({
  cash: { name: 'Cash in drawer', type: 'asset' },
  mobile: { name: 'bKash / Nagad', type: 'asset' },
  petty: { name: 'Petty cash', type: 'asset' },
  inventory: { name: 'Stock (at cost)', type: 'asset' },
  capital: { name: "Owner's capital", type: 'equity' },
  drawings: { name: "Owner's drawings", type: 'equity', contra: true },
  sales: { name: 'Sales', type: 'income' },
  returns: { name: 'Sales returns', type: 'income', contra: true },
  cogs: { name: 'Cost of goods sold', type: 'expense' },
  loss: { name: 'Stock lost or damaged', type: 'expense' },
  ...Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [`expense:${c}`, { name: EXPENSE_NAMES[c] ?? c, type: 'expense' }])),
});

export const ACCOUNT_ORDER = Object.keys(ACCOUNTS);

const MONEY_ACCOUNT = { cash: 'cash', mobile: 'mobile', petty: 'petty' };

const entry = (key, time, kind, memo, lines) => ({
  key,
  time,
  kind,
  memo,
  lines: lines.filter((l) => l.debit || l.credit),
});
const dr = (account, amount) => ({ account, debit: amount, credit: 0 });
const cr = (account, amount) => ({ account, debit: 0, credit: amount });

function productNames(ledger) {
  return Object.fromEntries(Object.values(ledger.products).map((p) => [p.productId, p.fields.name?.value ?? '?']));
}

function costOf(lines) {
  return lines.reduce((a, l) => a + (l.costPaisa === undefined ? 0 : l.qty * l.costPaisa), 0);
}

/**
 * Every journal entry, oldest first. kind: 'sale', 'return', 'purchase', 'opening', 'expense',
 * 'loss' or 'money'. Each entry's debits equal its credits.
 */
export function journal(ledger) {
  const names = productNames(ledger);
  const out = [];
  const describe = (lines) => lines.map((l) => `${l.qty} × ${names[l.productId] ?? '?'}`).join(', ');

  for (const [key, s] of Object.entries(ledger.sales)) {
    if (s.duplicate) continue; // the same order accepted twice was never a second sale
    const money = s.payment === 'mobile' ? 'mobile' : 'cash';
    const cost = costOf(s.lines);
    const order = s.orderId ? ` (order #${s.orderId})` : '';
    out.push(entry(key, s.deviceTime, 'sale', `Sale${order}: ${describe(s.lines)}`, [
      dr(money, s.totalPaisa), cr('sales', s.totalPaisa), dr('cogs', cost), cr('inventory', cost),
    ]));
    if (s.reversedBy) {
      out.push(entry(`${key}/return`, s.reversedAt ?? s.deviceTime, 'return', `Returned${order}: ${describe(s.lines)}`, [
        dr('returns', s.totalPaisa), cr(money, s.totalPaisa), dr('inventory', cost), cr('cogs', cost),
      ]));
    }
  }
  for (const [key, b] of Object.entries(ledger.purchases ?? {})) {
    const what = `${b.qty} × ${names[b.productId] ?? '?'}`;
    if (b.paidFrom === 'owner') out.push(entry(key, b.deviceTime, 'opening', `Opening stock: ${what}`, [dr('inventory', b.costPaisa), cr('capital', b.costPaisa)]));
    else out.push(entry(key, b.deviceTime, 'purchase', `Bought ${what}`, [dr('inventory', b.costPaisa), cr(MONEY_ACCOUNT[b.paidFrom] ?? 'cash', b.costPaisa)]));
  }
  for (const [key, x] of Object.entries(ledger.expenses ?? {})) {
    if (x.reversedBy) continue; // removed by mistake: not part of the books
    const memo = `${EXPENSE_NAMES[x.category] ?? x.category}${x.note ? `: ${x.note}` : ''}`;
    out.push(entry(key, x.deviceTime, 'expense', memo, [dr(`expense:${x.category}`, x.amountPaisa), cr(MONEY_ACCOUNT[x.paidFrom] ?? 'cash', x.amountPaisa)]));
  }
  for (const [key, l] of Object.entries(ledger.losses ?? {})) {
    const value = l.qty * (averageCost(ledger, l.productId) ?? 0);
    out.push(entry(key, l.deviceTime, 'loss', `Stock ${l.reason}: ${l.qty} × ${names[l.productId] ?? '?'}`, [dr('loss', value), cr('inventory', value)]));
  }
  for (const [key, m] of Object.entries(ledger.moves ?? {})) {
    const note = m.note ? `: ${m.note}` : '';
    if (m.from === 'owner') out.push(entry(key, m.deviceTime, 'money', `Owner put money in${note}`, [dr(MONEY_ACCOUNT[m.to], m.amountPaisa), cr('capital', m.amountPaisa)]));
    else if (m.to === 'owner') out.push(entry(key, m.deviceTime, 'money', `Owner took money out${note}`, [dr('drawings', m.amountPaisa), cr(MONEY_ACCOUNT[m.from], m.amountPaisa)]));
    else out.push(entry(key, m.deviceTime, 'money', `Moved money from ${ACCOUNTS[m.from].name} to ${ACCOUNTS[m.to].name}${note}`, [dr(m.to, m.amountPaisa), cr(m.from, m.amountPaisa)]));
  }
  return out.filter((e) => e.lines.length > 0).sort((a, b) => a.time - b.time || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** Debit minus credit per account over the given entries. */
export function balances(entries) {
  const out = {};
  for (const e of entries) for (const l of e.lines) out[l.account] = (out[l.account] ?? 0) + l.debit - l.credit;
  return out;
}

/** Balance shown the way people read it: positive on the account's normal side. */
export function naturalBalance(account, debitMinusCredit) {
  const a = ACCOUNTS[account];
  const debitSide = a.type === 'asset' || a.type === 'expense' || a.contra;
  return debitSide ? debitMinusCredit : -debitMinusCredit;
}

const until = (entries, to) => entries.filter((e) => e.time < to);
const within = (entries, from, to) => entries.filter((e) => e.time >= from && e.time < to);

/** Trial balance at `to`: each account's balance in the debit or credit column; the columns are equal. */
export function trialBalance(ledger, to = Infinity) {
  const b = balances(until(journal(ledger), to));
  const rows = ACCOUNT_ORDER.filter((a) => b[a]).map((a) => ({ account: a, name: ACCOUNTS[a].name, debit: Math.max(0, b[a]), credit: Math.max(0, -b[a]) }));
  return { rows, debit: rows.reduce((s, r) => s + r.debit, 0), credit: rows.reduce((s, r) => s + r.credit, 0) };
}

/** Income statement (profit and loss) for [from, to). */
export function incomeStatement(ledger, from, to) {
  const b = balances(within(journal(ledger), from, to));
  const v = (a) => b[a] ?? 0;
  const salesPaisa = -v('sales');
  const returnsPaisa = v('returns');
  const netSalesPaisa = salesPaisa - returnsPaisa;
  const cogsPaisa = v('cogs');
  const grossPaisa = netSalesPaisa - cogsPaisa;
  const expenses = EXPENSE_CATEGORIES.map((c) => ({ category: c, name: EXPENSE_NAMES[c], amountPaisa: v(`expense:${c}`) })).filter((x) => x.amountPaisa);
  const lossPaisa = v('loss');
  const expensesPaisa = expenses.reduce((s, x) => s + x.amountPaisa, 0) + lossPaisa;
  // Items sold in the period whose cost was never recorded: the gross profit is too high by their cost.
  let uncostedQty = 0;
  for (const s of Object.values(ledger.sales)) {
    if (!isCounted(s) || s.deviceTime < from || s.deviceTime >= to) continue;
    for (const l of s.lines) if (l.costPaisa === undefined) uncostedQty += l.qty;
  }
  return { salesPaisa, returnsPaisa, netSalesPaisa, cogsPaisa, grossPaisa, expenses, lossPaisa, expensesPaisa, netPaisa: grossPaisa - expensesPaisa, uncostedQty };
}

/**
 * Profit for [from, to) in short form (Home and Reports). Same figures as the income statement:
 * revenue is net of returns, expenses include stock losses.
 */
export function profitBetween(ledger, from, to) {
  const s = incomeStatement(ledger, from, to);
  return { revenuePaisa: s.netSalesPaisa, cogsPaisa: s.cogsPaisa, grossPaisa: s.grossPaisa, expensesPaisa: s.expensesPaisa, netPaisa: s.netPaisa, uncostedQty: s.uncostedQty };
}

/** Balance sheet at `to`: what the shop has = what the owner put in − took out + profit so far. */
export function balanceSheet(ledger, to = Infinity) {
  const b = balances(until(journal(ledger), to));
  const v = (a) => b[a] ?? 0;
  const assets = ['cash', 'mobile', 'petty', 'inventory'].map((a) => ({ account: a, name: ACCOUNTS[a].name, amountPaisa: v(a) }));
  const totalAssetsPaisa = assets.reduce((s, a) => s + a.amountPaisa, 0);
  const capitalPaisa = -v('capital');
  const drawingsPaisa = v('drawings');
  const profitPaisa = -ACCOUNT_ORDER.filter((a) => ACCOUNTS[a].type === 'income' || ACCOUNTS[a].type === 'expense').reduce((s, a) => s + v(a), 0);
  const equityPaisa = capitalPaisa - drawingsPaisa + profitPaisa;
  return { assets, totalAssetsPaisa, capitalPaisa, drawingsPaisa, profitPaisa, equityPaisa, balanced: totalAssetsPaisa === equityPaisa };
}

/**
 * The book of one account (cash book, petty cash book, or any general ledger account) for
 * [from, to): opening balance, each entry with money in and out, a running balance, closing balance.
 */
export function accountBook(ledger, account, from = -Infinity, to = Infinity) {
  const all = journal(ledger);
  const opening = naturalBalance(account, balances(until(all, from))[account] ?? 0);
  let running = opening;
  const rows = [];
  for (const e of within(all, from, to)) {
    for (const l of e.lines) {
      if (l.account !== account) continue;
      const change = naturalBalance(account, l.debit - l.credit);
      running += change;
      rows.push({ key: e.key, time: e.time, kind: e.kind, memo: e.memo, debit: l.debit, credit: l.credit, balance: running });
    }
  }
  return { account, name: ACCOUNTS[account].name, opening, rows, closing: running };
}

/** Money in each place now (cash drawer, bKash/Nagad, petty cash). */
export function moneyBalances(ledger, to = Infinity) {
  const b = balances(until(journal(ledger), to));
  return { cash: b.cash ?? 0, mobile: b.mobile ?? 0, petty: b.petty ?? 0 };
}
