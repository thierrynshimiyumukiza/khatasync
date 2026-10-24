# 0008 — WhatsApp orders become sales offline; one sale per order; average cost; expenses

**Status:** accepted

## Context
Small shops already take orders on WhatsApp, typed by hand and copied into a notebook. The shop
phone is often offline or has no data, and the KhataSync server (a laptop) is not always on.
Shop owners also want to know their profit, which needs what stock cost and what the shop spent.

## Decisions

### 1. WhatsApp carries the order; the order link carries the data
The customer opens a catalogue page (`client/shop.html`) from a link. The catalogue sits in the
link after `#`, so the page needs no server and, once opened, works offline. "Order on WhatsApp"
opens WhatsApp's click-to-chat (`wa.me/<shop number>?text=…`) with a readable message and an
order link: `<app>/app/#/order?o=K7F3AB&d=rice:2,tea:1&n=Karim&t=880…`.

On the shop phone the link opens the installed app, which is cached by the service worker, so it
opens with no network. The order is after `#`, which browsers never send to a server.
"Accept and sell" records an ordinary `sale.record` with `orderId` and `customer`, offline.
Alternatives: the WhatsApp Business Platform (automatic, but needs Meta verification, per-
conversation fees and an always-on server, and orders would go through a server first); SMS
gateways (paid). Both are future work.

Other ways in: Android's share sheet (manifest `share_target`, GET to `/app/?text=…`, moved into
the hash on start) and pasting. Typed orders ("2 rice, 1 tea") are matched to products by words;
equally good matches are offered as a choice; Bangla digits are read.

**Prices** always come from the shop's own product list; the message's prices are only for the
customer to read, so editing the message cannot change a price.

### 2. One sale per order, decided the same way on every phone
If the order is forwarded and two phones accept it while offline, there are two sales with one
`orderId`. The ledger keeps `orders[orderId]` = the smallest sale key; every other sale of the order
is marked `duplicate` and its stock is returned. The winner depends only on the set of sales, and a
sale that loses can never win again (the set only grows), so its stock is returned exactly once.
A reversal of a duplicate returns nothing (already returned). `isCounted(sale)` = not reversed and
not duplicate, used by every total. The customer page keeps the same order number when the same
cart is sent twice, so a resent message is also caught.

### 3. Cost: average cost from two counters; the sale keeps its own cost
`stock.receipt` may carry `costPaisa` (what the delivery cost) and `product.create` a
`unitCostPaisa` for opening stock. Per product the ledger keeps two monotone per-device counters,
units with a known cost and their total cost, so average cost = sum/sum is independent of the
order deliveries arrive in. FIFO was rejected: it depends on the order of deliveries, which
offline phones do not agree on, so past profit would change after a merge.
Each sale line stores the cost the selling phone knew (`costPaisa`), so a sale's profit never
changes later. Lines without a cost are reported as such instead of being counted as free.

### 4. Expenses
`expense.record` (amount, category, note) and `expense.reverse` form a grow-only set like sales.
Profit = sales − cost of goods sold − expenses (`profitBetween`).

### 5. Online catalogue (optional)
The owner phone may publish the catalogue with photos (`PUT /api/catalogue`); anyone with its
public id can read it (`GET /api/catalogue/:id`, CORS `*`), so `shop.html` can be served from free
static hosting and still fetch fresh prices and photos. The public catalogue holds only shop
name, WhatsApp number, note, logo and products with name, unit, price and photo; the server
refuses anything else.

## Verification
- `core/test/orders.test.js`: two and three phones accepting one order in every arrival order
  give one counted sale and stock taken once; reversal and duplicate together return stock once;
  a property test over random multi-phone histories (with orders, costs and expenses) checks
  stock = stock in − losses − counted sales and one counted sale per order; average cost is
  order-independent; profit and expenses; validation.
- `core/test/helpers.js`: the random histories used by all existing convergence tests now include
  order sales, costs and expenses, and the independent stock model applies the one-sale-per-order rule.
- `server/test/relayContract.test.js`, `server/test/http.test.js`: catalogue publish (owner only,
  stable id, only public fields), public read with CORS.
- `client/test/orders.test.js`: links, messages, typed orders. `client/test/ordersUi.test.js`:
  accepting an order offline, "already sold", choosing between matches, the catalogue link,
  "accepted twice" shown, cost on stock and products, expenses and the profit card, and the
  customer page building the WhatsApp message.
