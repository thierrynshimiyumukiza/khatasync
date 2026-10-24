// "More" menu.
export function render(ctx) {
  const items = [
    ['#/profile', 'Shop profile', ctx.store.device.isOwner ? 'Shop name, owner, logo and contact' : 'Shop name, owner and contact'],
    ['#/orders', 'WhatsApp orders', 'Share your catalogue, read and sell customer orders'],
    ['#/stock', 'Stock', 'Stock arrivals with what you paid, and losses'],
    ['#/sales', 'Sales', 'Sales by day, reverse a sale'],
    ['#/expenses', 'Expenses', 'Rent, electricity, transport and other costs'],
    ['#/money', 'Money', 'Cash in drawer, bKash / Nagad, petty cash, owner money in and out'],
    ['#/reports', 'Reports', 'Daily summary, profit, stock report, export'],
    ['#/books', 'Books', 'Profit & loss, balance sheet, cash book, journal, ledger, trial balance'],
    ['#/usage', 'Data usage', 'Mobile data used by syncing'],
    ['#/devices', 'Devices', 'Add phones by QR code, remove phones'],
    ['#/settings', 'Settings', 'Dark mode and text size'],
  ];
  return `
    <h1>More</h1>
    <div class="card menu">
      ${items.map(([href, title, sub]) => `<a href="${href}"><span>${title}<div class="small muted" style="font-weight:400">${sub}</div></span><span aria-hidden="true">›</span></a>`).join('')}
    </div>
    <h2>For evaluation</h2>
    <div class="card menu">
      <a href="#/inspector"><span>Sync inspector<div class="small muted" style="font-weight:400">Technical view for testing and demonstration</div></span><span aria-hidden="true">›</span></a>
      <a href="#/lab"><span>Merge lab<div class="small muted" style="font-weight:400">Compare KhataSync with last-write-wins side by side</div></span><span aria-hidden="true">›</span></a>
    </div>
    <p class="small muted center">KhataSync · this phone: ${ctx.store.device.deviceId}</p>`;
}

export function mount() {}
