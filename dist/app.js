'use strict';
const F = FreshLoop;
const storageKey = 'freshloop-workspace-v1';
const main = document.querySelector('main');
const modal = document.querySelector('dialog');
const form = document.querySelector('#form');
const titles = { overview:'Overview', inventory:'Inventory', decisions:'Decisions', agents:'Agent workspace', history:'Activity log', guide:'Demo guide', backup:'Backup & restore' };
let view = 'overview';
let storeFilter = 'all';
let riskOnly = false;
let inventoryQuery = '';
let selectedSku = '';
let transferReceipt = null;
let restoreCandidate = null;
let agentKey = 'vel/milk';
let saveForm;
let timeout;
let state;
try {
  state = JSON.parse(localStorage.getItem(storageKey)) || F.seed();
} catch {
  state = F.seed();
}
// Older workspaces contain ordered counts without calendar dates.
state.historyEnd ||= {};
for (const id of Object.keys(state.sales)) state.historyEnd[id] ||= F.plus(state.day,-1);
let plan;
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
const rupees = value => new Intl.NumberFormat('en-IN', { style:'currency', currency:'INR', maximumFractionDigits:2, minimumFractionDigits:0 }).format(value);
const product = sku => state.products.find(item => item.id === sku);
const dateLabel = day => new Intl.DateTimeFormat('en-IN', { day:'numeric', month:'short', year:'numeric', timeZone:'UTC' }).format(new Date(day + 'T00:00:00Z'));
const button = (label, action, id = '', cls = '') => '<button type="button" class="' + cls + '" data-action="' + action + '" data-id="' + esc(id) + '">' + label + '</button>';
const pill = (label, tone = '') => '<span class="pill ' + tone + '">' + esc(label) + '</span>';
const heading = (title, subtitle, actions = '') => '<div class="between page-head"><div><h1>' + title + '</h1><p>' + subtitle + '</p></div><div class="row">' + actions + '</div></div>';
const options = items => items.map(([value, label]) => '<option value="' + esc(value) + '">' + esc(label) + '</option>').join('');
const select = (label, name, items) => '<label>' + label + '<select name="' + name + '">' + options(items) + '</select></label>';
const input = (label, name, type, value, attrs = '') => '<label>' + label + '<input required name="' + name + '" type="' + type + '" value="' + esc(value) + '" ' + attrs + '></label>';
const skuOptions = () => state.products.map(item => [item.id, item.name]);
const storeOptions = Object.entries(F.stores);
const stockTotal = rows => rows.reduce((sum, row) => sum + row.batches.reduce((sub, b) => sub + b.qty, 0), 0);
const riskTotal = rows => rows.reduce((sum, row) => sum + row.batches.reduce((sub, b) => sub + (b.days >= 0 ? b.risk || 0 : 0), 0), 0);
const expiredTotal = rows => rows.reduce((sum, row) => sum + row.batches.reduce((sub, b) => sub + (b.days < 0 ? b.qty : 0), 0), 0);

function notify(message) {
  const toast = document.querySelector('#toast');
  toast.textContent = message;
  clearTimeout(timeout);
  timeout = setTimeout(() => { toast.textContent = ''; }, 4200);
}

function commit(next, message) {
  localStorage.setItem(storageKey, JSON.stringify(next));
  const latest = next.log[0];
  transferReceipt = null;
  if (latest?.type === 'Transfer' && latest.actualQty > 0 && next.log.length > state.log.length) {
    const balances = [latest.store, latest.to].map(store => {
      const count = batches => batches.filter(b => b.sku === latest.sku && b.store === store).reduce((sum,b) => sum + b.qty,0);
      return { store, before:count(state.batches), after:count(next.batches) };
    });
    transferReceipt = { ...latest, balances };
  }
  state = next;
  render();
  notify(message);
}

function table(headers, rows, empty) {
  if (!rows.length) return '<p>' + empty + '</p>';
  return '<div class="table-wrap"><table><thead><tr>' + headers.map(h => '<th scope="col">' + h + '</th>').join('') + '</tr></thead><tbody>' +
    rows.map(row => '<tr>' + row.map(cell => '<td>' + cell + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
}

function titleFor(option) {
  if (option.type === 'Transfer') return 'Move ' + option.qty + ' units to ' + F.stores[option.to];
  if (option.type === 'Markdown') return 'Mark down ' + option.qty + ' units by ' + option.discount + '%';
  return 'Order ' + option.qty + ' units';
}

function evidence(option) {
  const row = plan.rows.find(item => item.id === F.key(option.store, option.sku));
  const batch = row.batches.find(item => item.id === option.batch);
  if (option.type === 'Transfer') return batch.risk + ' units in batch ' + (batch.lot || batch.id) + ' may go unsold. The receiving store can sell the transfer before expiry. This move is ' + state.rules.distance + ' km with an estimated transport cost of ' + rupees(state.rules.transport) + '.';
  if (option.type === 'Markdown') return 'Batch ' + (batch.lot || batch.id) + ' has ' + batch.risk + ' units at risk. The new price is ' + rupees(option.price) + ' with ' + rupees(F.money(option.price - row.product.cost)) + ' margin per unit.';
  const usable = row.batches.reduce((sum, b) => sum + (b.expected || 0), 0);
  return row.forecast.units + ' forecast + ' + row.product.safety + ' safety buffer − ' + usable + ' sellable on hand − ' + row.incoming + ' incoming' +
    (option.after ? ' − ' + (option.before - option.qty) + ' proposed transfer units. The original suggestion was ' + option.before + '.' : '.');
}

function overviewProposal(option) {
  const row = plan.rows.find(item => item.id === F.key(option.store, option.sku));
  const impact = option.type === 'Order'
    ? 'Adds ' + option.qty + ' units to incoming stock on approval.'
    : option.saved + ' units potentially saved · ' + rupees(option.benefit) + ' estimated net benefit';
  return '<article class="card"><div class="between"><small>' + esc(row.product.name) + ' · ' + F.stores[option.store] + '</small>' +
    pill(option.after ? 'Awaiting transfer decision' : 'Pending approval', 'warn') + '</div><h3 style="margin-top:8px">' + titleFor(option) +
    '</h3><p>' + esc(evidence(option)) + '</p><p class="mint">' + impact + '</p><div class="row actions">' +
    button('Review decisions', 'goto', 'decisions') + '</div></article>';
}

function overview() {
  const total = stockTotal(plan.rows);
  const risk = riskTotal(plan.rows);
  const stores = storeOptions.map(([id, name]) => {
    const rows = plan.rows.filter(row => row.store === id);
    return { name, stock: stockTotal(rows), risk: riskTotal(rows), expired: expiredTotal(rows) };
  });
  const riskLines = [];
  const incomingLines = [];
  let onOrder = 0;
  for (const [id, name] of storeOptions) {
    const atRisk = plan.rows.filter(row => row.store === id && riskTotal([row]) > 0);
    if (atRisk.length) riskLines.push(name + ' · ' + atRisk.map(row => riskTotal([row]) + ' ' + row.product.name).join(' + '));
    const incoming = plan.rows.filter(row => row.store === id).reduce((sum, row) => sum + row.incoming, 0);
    if (incoming) incomingLines.push(name + ' ' + incoming);
    onOrder += incoming;
  }
  if (plan.rows.some(row => row.batches.some(b => b.qty > 0 && b.risk === null))) riskLines.push('Some batches need sales data');
  const waiting = plan.proposals.filter(option => option.after).length;
  const decisionLines = [String(plan.proposals.length - waiting) + ' ready to review'];
  if (waiting) decisionLines.push(waiting + ' waiting for a transfer decision');
  const stockedProducts = new Set(state.batches.filter(batch => batch.qty > 0).map(batch => batch.sku)).size;
  const metrics = [
    ['⌂', 'Stock in both stores', total, 'units', ['across ' + stockedProducts + (stockedProducts === 1 ? ' product' : ' products'), stores.map(item => item.name + ' ' + item.stock).join(' · ')], 'inventory','View stock by product'],
    ['◷', 'May go unsold before expiry', risk, 'units', riskLines.length ? riskLines : ['No units currently forecast at risk'], 'risk','View at-risk batches'],
    ['☑', 'Decisions to review', plan.proposals.length, 'decisions', decisionLines, 'decisions','Review decisions'],
    ['🚚', 'Ordered, waiting for delivery', onOrder, 'units', incomingLines.length ? [incomingLines.join(' · ')] : ['No supplier deliveries pending'], 'incoming','View incoming orders']
  ];
  const largest = Math.max(1, ...stores.map(item => item.stock));
  const chart = stores.map(item => '<div><div class="between chart-label"><strong>' + item.name + '</strong><span>' + item.stock +
    ' on hand · <span class="warm">' + item.risk + ' at risk</span>' + (item.expired ? ' · ' + item.expired + ' expired' : '') +
    '</span></div><div class="track" aria-hidden="true"><div class="bar" style="width:' + (item.stock / largest * 100) +
    '%"><div class="bar risk" style="width:' + (item.stock ? item.risk / item.stock * 100 : 0) + '%"></div></div></div></div>').join('');
  return '<section class="market-hero"><div class="market-intro"><h1>Store overview</h1><p>Stock, expiry risk and manager decisions across Velachery and Adyar.</p>' +
    button('Review decisions →', 'goto', 'decisions', 'primary') + '</div><div class="market-photo"><img src="grocery-still-life.webp" alt=""></div></section><div class="overview-metrics">' + metrics.map(([icon, label, value, unit, lines, target, link]) =>
    '<article class="card"><h2><span aria-hidden="true">' + icon + '</span> ' + label + '</h2><strong>' + value + ' ' +
    (value === 1 ? unit.slice(0,-1) : unit) + '</strong>' + lines.map(line => '<p>' + esc(line) + '</p>').join('') + button(link + ' →','shortcut',target,'metric-link') + '</article>').join('') +
    '</div><div class="grid"><section class="card"><h2>Stock by store</h2><small>Amber shows units forecast to go unsold.</small><div class="chart">' + chart + '</div><div class="actions">' +
    button('Open inventory', 'goto', 'inventory') + '</div></section><section><div class="section-head"><h2>Priority recommendation</h2></div>' +
    (plan.proposals.length ? overviewProposal(plan.proposals[0]) : '<div class="card"><p>No pending recommendations.</p></div>') + '</section></div>';
}

function batchTable(batches, empty) {
  return table(['Product / batch','Store','Units','Expiry','Risk','Price',''], batches.map(b => [
      '<strong>' + esc(product(b.sku).name) + '</strong><br><small>' + esc(b.lot || b.id) + '</small>', F.stores[b.store], b.qty, dateLabel(b.expiry),
      pill(b.band + (b.risk === null ? '' : ' · ' + b.risk), ['High','Expired'].includes(b.band) ? 'warn' : 'neutral'),
      b.markdown == null ? rupees(product(b.sku).price) : rupees(b.markdown) + ' <small>markdown</small>', button('Edit count', 'stock', b.id)
    ]), empty);
}

function productResults() {
  const branches = storeOptions.filter(([id]) => storeFilter === 'all' || storeFilter === id);
  const matches = state.products.filter(item => item.name.toLowerCase().includes(inventoryQuery.trim().toLowerCase()));
  const byStore = new Map(plan.rows.map(row => [row.id,row]));
  let details = '';
  const summaries = matches.map(item => {
    const rows = branches.map(([store]) => byStore.get(F.key(store,item.id)));
    const total = stockTotal(rows);
    const open = selectedSku === item.id;
    if (open) {
      const batches = rows.flatMap(row => row.batches).filter(b => b.qty > 0).sort((a,b) => a.expiry.localeCompare(b.expiry));
      details = '<section class="batch-detail" id="selected-batches"><div class="between"><h3>' + esc(item.name) +
        ' · Batch details</h3>' + pill(total + (total === 1 ? ' unit' : ' units')) + '</div>' +
        batchTable(batches, 'No stock on hand for this product in the selected stores.') + '</section>';
    }
    const toggle = '<button type="button" class="product-toggle" data-action="batches" data-id="' + esc(item.id) +
      '" aria-expanded="' + open + '">' + esc(item.name) + (open ? ' ▴' : ' ▾') + '</button>';
    return [toggle, ...rows.map(row => stockTotal([row])), '<strong>' + total + '</strong>'];
  });
  return table(['Product', ...branches.map(([,name]) => name), 'Total units'], summaries, 'No matching products.') + details;
}

function inventory() {
  const rows = plan.rows.filter(row => storeFilter === 'all' || row.store === storeFilter);
  const batches = rows.flatMap(row => row.batches.filter(b => b.qty > 0 && (!riskOnly || (b.days >= 0 && b.risk > 0)))).sort((a,b) => a.expiry.localeCompare(b.expiry));
  const orders = state.orders.filter(o => !o.received && (storeFilter === 'all' || o.store === storeFilter));
  return heading('Inventory', 'Enter quantities by batch so each expiry date is tracked separately.',
    button('Add product', 'product') + button('Enter sales history', 'sales') + button('Record sale', 'recordSale', '', 'primary') + button('Billing demo', 'billing')) +
    '<section class="card"><div class="between section-head"><h2>' + (riskOnly ? 'Stock on hand' : 'Stock by product') + '</h2>' + (riskOnly ? '<div class="row">' + pill('At risk · ' + batches.length + ' batches','warn') + button('Show all batches','shortcut','inventory') + '</div>' : '') + '<label>Filter by store<select id="store-filter">' + options([['all','Both stores'], ...storeOptions]) + '</select></label></div>' +
    (riskOnly ? batchTable(batches, 'No at-risk batches for this selection.') :
      '<label class="product-search">Search products<input type="search" id="product-search" placeholder="Enter a product name" value="' +
      esc(inventoryQuery) + '"></label><div id="product-results">' + productResults() + '</div>') +
    '</section><section class="card section" id="incoming-section" tabindex="-1"><div class="between section-head"><h2>Incoming orders</h2>' + button('Record incoming order', 'incoming') + '</div>' +
    table(['Product','Store','Units',''], orders.map(o => [esc(product(o.sku).name), F.stores[o.store], o.qty, button('Receive stock', 'receive', o.id)]), 'No orders awaiting receipt.') + '</section>' + savedBills();
}

function decisionCard(option) {
  const row = plan.rows.find(item => item.id === F.key(option.store, option.sku));
  const order = option.type === 'Order';
  const usable = row.batches.reduce((sum, batch) => sum + (batch.expected || 0), 0);
  const transfer = option.after && plan.proposals.find(item => item.id === option.after);
  const orderNote = transfer
    ? '<div class="order-path"><span>Approve ' + transfer.qty + '-unit transfer → <b>Order ' + option.qty + '</b></span><span>Skip the transfer → <b>Order ' + option.before + '</b></span></div>'
    : '';
  const metrics = order
    ? [['Expected sales per day', row.forecast.units], ['Extra units to keep', row.product.safety], ['Units to order', option.qty]]
    : [['May go unsold before expiry', row.batches.find(batch => batch.id === option.batch).risk], ['Extra units we could sell', option.saved], ['Money we could recover after costs', rupees(option.benefit)]];
  let bars;
  if (order) {
    bars = [['Can sell now or already on order', usable + row.incoming]];
    if (option.after) bars.push(['Total if the transfer arrives', usable + row.incoming + option.before - option.qty]);
    bars.push(['Total units needed', row.forecast.units + row.product.safety]);
  } else {
    bars = [['No action', 0]];
    const eligible = row.options.filter(item => item.batch === option.batch && !state.dismissed.includes(item.id));
    for (const type of ['Markdown', 'Transfer']) {
      const best = eligible.filter(item => item.type === type).sort((a,b) => b.benefit - a.benefit)[0];
      if (best) bars.push([type === 'Markdown' ? best.discount + '% discount' : 'Transfer to ' + F.stores[best.to], best.benefit]);
    }
  }
  const maximum = Math.max(1, ...bars.map(([,value]) => value));
  const chart = bars.map(([label,value]) => '<div><div class="between chart-label"><span>' + label + '</span><strong>' +
    (order ? value + ' units' : rupees(value)) + '</strong></div><div class="track" aria-hidden="true"><div class="bar" style="width:' +
    (100 * value / maximum) + '%"></div></div></div>').join('');
  return '<article class="card decision-card" tabindex="-1" id="' + esc(option.id) + '"><div class="between"><small>' + esc(row.product.name) + ' · ' + F.stores[row.store] +
    '</small>' + pill(option.after ? 'Decide on the transfer first' : 'Ready for your decision','warn') + '</div><h2>' + titleFor(option) +
    '</h2>' + orderNote + '<dl>' + metrics.map(([label,value]) => '<div><dt>' + label + '</dt><dd>' + value + '</dd></div>').join('') +
    '</dl><h3>' + (order ? 'How many units do we need?' : 'How much could each option recover after costs?') + '</h3><div class="chart">' + chart +
    '</div><details><summary>Calculation details</summary><p>' + esc(evidence(option)) + '</p><small>Forecast confidence ' +
    row.forecast.confidence + '% (heuristic) · ' + (order ? 'Order today' : 'Act today') + '</small></details><div class="row actions">' +
    (option.after ? '' : button('Approve','approve',option.id,'primary') + button('Modify','modify',option.id)) +
    button('Reject','reject',option.id) + '</div></article>';
}

function transferConfirmation() {
  if (!transferReceipt) return '';
  const receipt = transferReceipt;
  const nextOrder = plan.proposals.find(p => p.type === 'Order' && p.store === receipt.to && p.sku === receipt.sku);
  const batch = state.batches.find(b => b.id === receipt.batch);
  return '<section class="card transfer-receipt" role="status"><div class="between"><h2>✓ ' + receipt.actualQty + ' units moved</h2>' +
    button('Dismiss','dismissReceipt') + '</div><p>' + esc(product(receipt.sku).name) + ' · Batch ' + esc(batch?.lot || receipt.batch) +
    '</p><div class="balances">' + receipt.balances.map(b => '<div><small>' + F.stores[b.store] + ' · on hand</small><strong>' + b.before +
      ' → ' + b.after + '</strong></div>').join('') + '</div>' + (nextOrder ? button('Review order · ' + nextOrder.qty + ' units →','reviewOrder',nextOrder.id) : '') + '</section>';
}

function decisions() {
  const cards = plan.proposals.filter(p => !p.after).map(p => {
    const linked = plan.proposals.find(other => other.after === p.id);
    if (!linked) return decisionCard(p);
    return '<section class="linked-decisions" aria-label="Transfer and linked order">' + decisionCard(p) +
      '<span class="link-arrow" aria-hidden="true">→</span>' + decisionCard(linked) + '</section>';
  });
  return heading('Decisions', 'Compare stock quantities and expected savings before you decide.') +
    transferConfirmation() + (plan.proposals.length ? '<div class="grid">' + cards.join('') + '</div>' :
      '<section class="card"><p>No proposals are waiting. Add stock or record new sales to update recommendations.</p></section>');
}

function flow() {
  return '<div class="flow"><span>Stock + sales</span><b aria-hidden="true">→</b><span>5 agents</span><b aria-hidden="true">→</b><span>Orchestrator</span><b aria-hidden="true">→</b><span>Manager review</span><b aria-hidden="true">→</b><span>Stock / activity log</span></div>';
}

function agents() {
  const row = plan.rows.find(item => item.id === agentKey) || plan.rows[0];
  const observations = F.dailySales(state,row.store,row.product.id).slice(-7);
  const series = observations.map(([,qty]) => qty);
  const max = Math.max(1, ...series);
  const markdown = row.options.filter(o => o.type === 'Markdown').sort((a,b) => b.saved - a.saved || b.benefit - a.benefit)[0];
  const transfer = row.options.filter(o => o.type === 'Transfer').sort((a,b) => b.benefit - a.benefit)[0];
  return heading('Agent workspace', 'See each specialist’s output and the orchestrator’s final plan.', button('Business rules', 'rules')) +
    '<section class="card"><h2>How decisions flow</h2>' + flow() + '</section><div class="grid"><section class="card"><div class="between"><h2>Agent outputs</h2><label>Store and product<select id="agent-select">' +
    options(plan.rows.map(item => [item.id, F.stores[item.store] + ' · ' + item.product.name])) + '</select></label></div><div class="agent-list">' +
    '<div><strong>Demand</strong><p>' + (row.forecast ? row.forecast.units + ' units per day · ' + row.forecast.confidence + '% heuristic confidence.' : 'Enter recent sales to calculate a forecast.') + '</p></div>' +
    '<div><strong>Freshness</strong><p>' + riskTotal([row]) + ' known units at risk · ' + expiredTotal([row]) + ' expired units. Open Inventory to check each batch.</p></div>' +
    '<div><strong>Replenishment</strong><p>' + row.order + ' units suggested before transfers · ' + row.incoming + ' incoming.</p></div>' +
    '<div><strong>Markdown</strong><p>' + (markdown ? markdown.discount + '% on ' + markdown.qty + ' units · ' + markdown.saved + ' extra sales estimated.' : 'No eligible markdown with a positive estimated effect.') + '</p></div>' +
    '<div><strong>Transfer</strong><p>' + (transfer ? transfer.qty + ' units to ' + F.stores[transfer.to] + ' · ' + rupees(transfer.benefit) + ' estimated benefit.' : 'No feasible transfer with a positive estimated benefit.') + '</p></div></div></section>' +
    '<div class="stack" style="margin-top:0"><section class="card"><h2>Recent daily sales</h2>' +
    (series.length ? '<p>Oldest to newest · ' + (row.forecast ? row.forecast.mean.toFixed(1) + ' units/day average from completed days' : 'First sales recorded') + '</p><div class="spark" aria-label="Daily sales">' +
      series.map((units,index) => '<div><span>' + units + '</span><i style="height:' + (units / max * 70) + 'px"></i><small>' + (observations[index][0] === state.day ? 'So far' : observations[index][0].slice(5)) + '</small></div>').join('') + '</div>' : '<p>No sales history entered.</p>') +
    '</section><section class="card"><h2>Orchestrator comparison</h2><p>Estimated recovery above doing nothing. The order action addresses shortage separately.</p>' +
    table(['Option','Estimated waste benefit'], [['Do nothing','₹0'], ...row.options.filter(o => o.type !== 'Order').map(o => [titleFor(o), rupees(o.benefit)])], '') +
    '<p><strong>Selected:</strong> ' + (row.proposals.map(titleFor).join(', ') || 'No proposal') + '</p></section></div></div>';
}

function history() {
  return heading('Activity log', 'Review manager decisions, received stock and stock count changes.') + '<section class="card">' +
    table(['When','Product / store','Action','Result','Note'], state.log.map(item => [
      esc(new Date(item.time).toLocaleString('en-IN')), esc(product(item.sku)?.name || 'Workspace') + (item.store ? '<br><small>' + F.stores[item.store] + '</small>' : ''),
      esc(item.type), pill(item.decision, item.decision === 'Rejected' ? 'warn' : 'neutral') + (item.actualQty ? ' · ' + item.actualQty + ' units' : ''), esc(item.note)
    ]), 'Activity appears here after you save a stock change or review a proposal.') + '</section>';
}

function backupSummary(s) {
  return '<p><strong>' + s.batches.reduce((n,b) => n+b.qty,0) + ' units on hand</strong> · ' +
    s.products.length + ' products · ' + s.bills.length + ' bills</p><p>Analysis date · ' + dateLabel(s.day) + '</p>';
}

function backup() {
  return heading('Backup &amp; restore','Move your saved FreshLoop workspace between browsers or computers.') +
    '<div class="grid"><section class="card"><h2>Save a backup</h2><p>Download your stock, sales, bills, orders, decisions and business rules together.</p>' +
    backupSummary({...state,bills:state.bills || []}) + '<div class="actions">' + button('Export backup','exportBackup','','primary') +
    '</div><p>Copy the downloaded file to your pen drive.</p></section><section class="card"><h2>Restore a backup</h2>' +
    '<p>Open FreshLoop on the other computer. Choose the file directly from your pen drive or Downloads folder.</p>' +
    '<label class="section">Choose backup file<input id="backup-file" type="file" accept=".json,application/json"></label>' +
    '<div id="backup-preview" aria-live="polite"></div></section></div>';
}

async function previewBackup(input) {
  restoreCandidate = null;
  const preview = document.querySelector('#backup-preview');
  preview.textContent = '';
  const file = input.files[0];
  if (!file) return;
  try {
    const data = workspaceBackup.read(await file.text());
    if (!input.isConnected || input.files[0] !== file) return;
    restoreCandidate = data;
    preview.innerHTML = '<h3 class="section">Backup preview</h3>' + backupSummary(data) +
      '<p>Restoring replaces all FreshLoop data saved in this browser with this backup.</p><div class="row actions">' +
      button('Cancel','cancelRestore') + button('Restore this backup','restoreBackup','','primary') + '</div>';
  } catch (error) {
    if (input.isConnected && input.files[0] === file) preview.textContent = error instanceof SyntaxError ? 'Choose a valid FreshLoop JSON backup.' : error.message;
  }
}

function guide() {
  return heading('Demo guide', 'Follow the milk example or enter your own stock counts.', button('Reset demo data', 'reset')) +
    '<section class="card"><h2>Stock entry to manager approval</h2>' + flow() +
    '<ol class="guide-list"><li><strong>Add stock.</strong> Select a store and product, enter a batch number, count and expiry date. For 50 milk packets with one expiry, enter 50 in one batch. If 20 expire tomorrow and 30 expire in five days, enter two batches. Use Edit count on an existing batch when correcting a count.</li>' +
    '<li><strong>Record sale.</strong> In Inventory, confirm the batch and quantity sold. Saving deducts stock and updates the daily sales graph.</li><li><strong>Enter sales history.</strong> Record up to seven daily units sold for the selected store and product, oldest first. Use 0 for a day with zero sales. A scenario multiplier can represent an expected festival, promotion or weather change.</li>' +
    '<li><strong>Review agents.</strong> Demand averages sales. Freshness estimates unsold units by expiry. Replenishment compares demand and safety stock against usable stock and incoming orders. Markdown tests price cuts. Transfer checks the receiving store’s demand, travel and cost.</li>' +
    '<li><strong>Review decisions.</strong> The orchestrator compares feasible options and picks a proposal. Approve it, modify the quantity within its feasible limit, or reject it with a reason.</li>' +
    '<li><strong>Check results.</strong> Transfers update both stores. Markdown marks the approved batch quantity with a reduced price. Orders go to Incoming orders. Select Receive stock when they arrive and enter the batch and expiry. Review actions in Activity log.</li></ol></section>' +
    '<section class="card section"><h2>Walk through the seeded example</h2><p>Velachery has 100 milk packets and sells 30 a day. Of the 20 expiring tomorrow, about 8 are expected to sell at Velachery, leaving 12 at risk. Adyar has 10 packets and sells 60 a day.</p>' +
    '<p>Compare a 10% markdown with moving all 20 packets to Adyar. The markdown estimates ₹162 of recovered value. Transfer estimates ₹210 after transport. Approve the move to raise Adyar’s stock to 30 and recalculate its proposed order from 60 to 40.</p>' +
    '<p>These figures are estimates from illustrative data. This workspace stores changes in this browser. The analysis date is ' + dateLabel(state.day) + '. ' + button('Change analysis date', 'date') + '</p></section>';
}

function render() {
  plan = F.orchestrate(state);
  const renderers = { overview, inventory, decisions, agents, history, guide, backup };
  document.querySelector('#page-title').textContent = titles[view];
  document.querySelector('#as-of').textContent = dateLabel(state.day);
  document.querySelector('#nav-count').textContent = plan.proposals.length || '';
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'));
  main.dataset.view = view;
  main.innerHTML = '<div class="scaffold">' + renderers[view]() + '</div>';
  const storeSelect = document.querySelector('#store-filter');
  const agentSelect = document.querySelector('#agent-select');
  if (storeSelect) storeSelect.value = storeFilter;
  if (agentSelect) agentSelect.value = agentKey;
}

function openForm(title, fields, label, handler, defaults = {}) {
  document.querySelector('#modal-title').textContent = title;
  document.querySelector('#fields').innerHTML = fields;
  document.querySelector('#error').textContent = '';
  document.querySelector('#submit').textContent = label;
  for (const [name, value] of Object.entries(defaults)) form.elements[name].value = value;
  document.querySelector('#submit').disabled = false;
  document.querySelector('#submit').formNoValidate = false;
  saveForm = handler;
  modal.showModal();
}

function log(next, type, entry, actualQty, note = '') {
  next.log.unshift({ time:new Date().toISOString(), type, sku:entry.sku, store:entry.store, decision:'Recorded', actualQty, note });
}

function go(destination, filtered = false) {
  restoreCandidate = null;
  riskOnly = filtered;
  inventoryQuery = '';
  selectedSku = '';
  transferReceipt = null;
  view = destination;
  render();
  window.scrollTo(0, 0);
  main.focus();
}

function addStock(id, orderId) {
  const existing = state.batches.find(b => b.id === id);
  const order = state.orders.find(o => o.id === orderId && !o.received);
  const record = existing || order;
  const storeSku = record
    ? '<p>' + esc(product(record.sku).name) + ' · ' + F.stores[record.store] + '</p>'
    : '<div class="cols">' + select('Store', 'store', storeOptions) + select('Product', 'sku', skuOptions()) + '</div>';
  openForm(existing ? 'Edit stock count' : order ? 'Receive stock' : 'Add stock batch',
    storeSku + '<div class="cols">' +
    input('Batch number', 'lot', 'text', existing?.lot || existing?.id || '', 'maxlength="50"') +
    input('Units in this batch', 'qty', 'number', record?.qty ?? '', 'min="' + (existing ? 0 : 1) + '" max="' + (order?.qty || 1000000) + '" step="1"') +
    '</div>' + input('Expiry date', 'expiry', 'date', existing?.expiry || F.plus(state.day,1)) +
    '<small>Use a separate batch for each expiry date. For a new delivery, enter the batch number from the packaging.</small>',
    'Save stock', (next, data) => {
      const lot = data.lot.trim();
      if (!lot) throw new Error('Enter a batch number.');
      const entry = { id:existing?.id || crypto.randomUUID(), store:record?.store || data.store, sku:record?.sku || data.sku, qty:Number(data.qty), lot, expiry:data.expiry };
      const duplicate = next.batches.find(b => b.id !== entry.id && b.qty > 0 && (b.lot || b.id).toLowerCase() === lot.toLowerCase() &&
        b.store === entry.store && b.sku === entry.sku && b.expiry === entry.expiry && b.markdown === existing?.markdown);
      if (duplicate && !order) throw new Error('This batch already exists. Use Edit count on its inventory row.');
      if (existing) Object.assign(next.batches.find(b => b.id === id), entry);
      else if (duplicate) duplicate.qty += entry.qty;
      else next.batches.push(entry);
      if (order) {
        const incoming = next.orders.find(o => o.id === orderId);
        if (incoming.qty === entry.qty) incoming.received = true;
        else incoming.qty -= entry.qty;
      }
      log(next, existing ? 'Stock count changed' : order ? 'Order received' : 'Stock batch added', entry, entry.qty, 'Batch ' + lot);
      return 'Stock saved. Recommendations updated.';
    }, !record && storeFilter !== 'all' ? { store:storeFilter } : {});
}

function applySale(next,store,sku,batchId,qty) {
  const batch = next.batches.find(b => b.id === batchId && b.store === store && b.sku === sku);
  if (!batch || batch.expiry < next.day || !Number.isSafeInteger(qty) || qty < 1 || qty > batch.qty) {
    throw new Error('Choose an unexpired batch with enough stock for this sale.');
  }
  next.historyEnd ||= {};
  next.historyEnd[F.key(batch.store,batch.sku)] ||= F.plus(next.day,-1);
  batch.qty -= qty;
  log(next,'Sale',batch,qty,'Batch ' + (batch.lot || batch.id) + ' · ' + next.day);
  Object.assign(next.log[0], { saleDay:next.day, batch:batch.id });
  return batch;
}

function savedBills() {
  const bills = (state.bills || []).filter(b => storeFilter === 'all' || b.store === storeFilter);
  if (!bills.length) return '';
  return '<section class="card section"><h2>Completed demo bills</h2>' + bills.map(bill =>
    '<details><summary>' + esc(bill.number) + ' · ' + F.stores[bill.store] + ' · ' + dateLabel(bill.day) + ' · ' + rupees(bill.total) + '</summary>' +
    table(['Product','Batch','Units','Unit price','Amount'],bill.lines.map(l =>
      [esc(l.name),esc(l.lot),l.qty,rupees(l.price),rupees(F.money(l.price*l.qty))]),'') + '</details>').join('') + '</section>';
}

function billing() {
  const lines = new Map();
  const billId = crypto.randomUUID();
  openForm('Billing demo', '<p>Checkout for ' + dateLabel(state.day) + '</p>' +
    select('Store','store',storeOptions) + select('Product','sku',skuOptions()) +
    select('Confirm the batch sold','batch',[]) + input('Units to add','qty','number',1,'min="1" step="1"') +
    '<button type="button" id="add-bill-line">Add to bill</button><div id="bill-cart" aria-live="polite"></div>',
    'Complete bill',(next) => {
      next.bills ||= [];
      const existing = next.bills.find(b => b.id === billId);
      if (existing) return existing.number + ' already completed.';
      if (!lines.size) throw new Error('Add at least one item.');
      const store = form.elements.store.value;
      const number = 'FL-' + String(next.bills.length + 1).padStart(4,'0');
      const items = [];
      for (const [id,qty] of lines) {
        const item = next.batches.find(b => b.id === id);
        if (!item) throw new Error('Batch is no longer available.');
        const batch = applySale(next,store,item.sku,id,qty);
        const sku = next.products.find(p => p.id === batch.sku);
        items.push({name:sku.name,sku:sku.id,lot:batch.lot || id,batch:id,qty,price:batch.markdown ?? sku.price});
        next.log[0].billId = billId;
        next.log[0].note += ' · ' + number;
      }
      const total = F.money(items.reduce((sum,l) => sum + l.price*l.qty,0));
      next.bills.unshift({id:billId,number,store,day:next.day,lines:items,total});
      return number + ' completed · ' + rupees(total) + '. Stock and sales updated.';
    }, {store:storeFilter === 'all' ? 'vel' : storeFilter, sku:selectedSku || state.products[0].id});
  const fields = form.elements;
  const add = document.querySelector('#add-bill-line');
  const cart = document.querySelector('#bill-cart');
  // Complete bill validates the committed cart independently of the draft line.
  document.querySelector('#submit').formNoValidate = true;
  function refresh() {
    const oldBatch = fields.batch.value;
    const eligible = state.batches.filter(b => b.store === fields.store.value && b.sku === fields.sku.value &&
      b.expiry >= state.day && b.qty > (lines.get(b.id) || 0)).sort((a,b) => a.expiry.localeCompare(b.expiry));
    fields.batch.innerHTML = options(eligible.map(b => [b.id,(b.lot || b.id) + ' · ' + (b.qty - (lines.get(b.id) || 0)) + ' available · ' + dateLabel(b.expiry)]));
    if (eligible.some(b => b.id === oldBatch)) fields.batch.value = oldBatch;
    add.disabled = !eligible.length;
    fields.store.disabled = !!lines.size;
    document.querySelector('#submit').disabled = !lines.size;
    let total = 0;
    const rows = Array.from(lines, ([id,qty]) => {
      const b = state.batches.find(x => x.id === id);
      const productInfo = product(b.sku);
      const amount = F.money(qty * (b.markdown ?? productInfo.price));
      total += amount;
      return [esc(productInfo.name) + '<br><small>' + esc(b.lot || id) + '</small>',qty,rupees(amount),button('Remove','removeLine',id)];
    });
    cart.innerHTML = (!eligible.length ? '<p>No more sellable stock for this product.</p>' : '') +
      table(['Product / batch','Units','Amount',''],rows,'Add items to start the bill.') + '<p><strong>Total ' + rupees(total) + '</strong></p>';
  }
  add.onclick = () => {
    const b = state.batches.find(x => x.id === fields.batch.value);
    const qty = fields.qty.valueAsNumber;
    const already = lines.get(b?.id) || 0;
    if (!b || !Number.isSafeInteger(qty) || qty < 1 || qty + already > b.qty) {
      document.querySelector('#error').textContent = 'Enter a whole quantity within the available stock.';
      return;
    }
    document.querySelector('#error').textContent = '';
    lines.set(b.id,already + qty);
    fields.qty.value = 1;
    refresh();
  };
  cart.onclick = event => {
    const remove = event.target.closest('[data-action="removeLine"]');
    if (remove) { lines.delete(remove.dataset.id); refresh(); }
  };
  fields.store.onchange = fields.sku.onchange = refresh;
  refresh();
}

function recordSale() {
  openForm('Record sale', '<p>Sale date · ' + dateLabel(state.day) + '</p><div class="cols">' +
    select('Store','store',storeOptions) + select('Product','sku',skuOptions()) + '</div>' +
    select('Confirm the batch sold','batch',[]) + '<small>Earliest expiry is suggested first. Choose the batch actually sold.</small>' +
    input('Units sold','qty','number',1,'min="1" step="1"') + '<p id="sale-balance" aria-live="polite"></p>',
    'Save sale', (next,data) => {
      const qty = Number(data.qty);
      const batch = applySale(next,data.store,data.sku,data.batch,qty);
      return qty + ' sold · ' + batch.qty + ' left in this batch. Daily sales updated.';
    }, {store:storeFilter === 'all' ? 'vel' : storeFilter, sku:selectedSku || state.products[0].id});
  const fields = form.elements;
  function balance() {
    const batch = state.batches.find(b => b.id === fields.batch.value);
    fields.qty.max = batch?.qty || 0;
    const qty = fields.qty.valueAsNumber;
    document.querySelector('#sale-balance').textContent = !batch ? 'No unexpired stock available for this selection.' :
      Number.isSafeInteger(qty) && qty > 0 && qty <= batch.qty ? batch.qty + ' on hand → ' + (batch.qty - qty) + ' after this sale' :
      'Available in this batch: ' + batch.qty;
    document.querySelector('#submit').disabled = !batch;
  }
  function refreshBatches() {
    const batches = state.batches.filter(b => b.store === fields.store.value && b.sku === fields.sku.value && b.qty > 0 && b.expiry >= state.day)
      .sort((a,b) => a.expiry.localeCompare(b.expiry));
    fields.batch.innerHTML = options(batches.map(b => [b.id,(b.lot || b.id) + ' · ' + b.qty + ' available · ' + dateLabel(b.expiry)]));
    balance();
  }
  fields.store.onchange = fields.sku.onchange = refreshBatches;
  fields.batch.onchange = balance;
  fields.qty.oninput = balance;
  refreshBatches();
}

function salesForm() {
  const salesFields = '<div class="cols">' + select('Store', 'store', storeOptions) + select('Product', 'sku', skuOptions()) +
    '</div><label>Daily units sold, oldest first<textarea required name="history" rows="2" placeholder="28, 30, 32, 29, 31, 33, 27"></textarea></label>' +
    input('Expected demand multiplier', 'factor', 'number', 1, 'min="0" max="5" step="0.01"') +
    '<small>Enter 1–7 completed daily totals ending the day before the analysis date. These replace the historical totals for this product and store. Use 1 for typical demand or 1.2 for an expected 20% increase.</small>';
  openForm('Enter recent sales', salesFields, 'Save sales', (next, data) => {
    const values = data.history.trim().split(/[\s,;]+/);
    if (values.length < 1 || values.length > 7 || values.some(v => !/^\d+$/.test(v) || Number(v) > 1000000)) throw new Error('Enter one to seven whole daily counts from 0 to 1,000,000.');
    const key = F.key(data.store,data.sku);
    next.sales[key] = values.map(Number);
    next.historyEnd ||= {};
    next.historyEnd[key] = F.plus(next.day,-1);
    next.factors[key] = Number(data.factor);
    return 'Sales saved. Forecast updated.';
  });
}

const handlers = {
  exportBackup: () => {
    const file = new Blob([JSON.stringify({format:workspaceBackup.format,version:workspaceBackup.version,workspace:state})],{type:'application/json'});
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'freshloop-backup-' + state.day + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url),60000);
  },
  cancelRestore: () => go('backup'),
  restoreBackup: () => {
    if (!restoreCandidate) return;
    try {
      localStorage.setItem(storageKey,JSON.stringify(restoreCandidate));
    } catch {
      notify('Could not save this backup in this browser. Your current workspace is still active.');
      return;
    }
    state = restoreCandidate;
    storeFilter = 'all';
    agentKey = F.key('vel',state.products[0].id);
    go('overview');
    notify('Workspace restored. You can now continue on this computer.');
  },
  recordSale,
  billing,
  batches: sku => {
    selectedSku = selectedSku === sku ? '' : sku;
    document.querySelector('#product-results').innerHTML = productResults();
    Array.from(document.querySelectorAll('.product-toggle')).find(el => el.dataset.id === sku)?.focus({preventScroll:true});
    if (selectedSku) document.querySelector('#selected-batches').scrollIntoView({block:'nearest'});
  },
  shortcut: target => {
    storeFilter = 'all';
    go(target === 'decisions' ? target : 'inventory',target === 'risk');
    if (target === 'incoming') document.querySelector('#incoming-section').focus();
  },
  dismissReceipt: () => { transferReceipt = null; render(); main.focus(); },
  reviewOrder: id => document.getElementById(id)?.focus(),
  goto: go,
  close: () => modal.close(),
  stock: id => addStock(id),
  receive: id => addStock('', id),
  sales: salesForm,
  product: () => openForm('Add a product', input('Product name','name','text','','maxlength="80"') +
    input('Category','category','text','','maxlength="40"') + '<div class="cols">' +
    input('Cost per unit (₹)','cost','number','','min="0" max="1000000" step="0.01"') +
    input('Selling price (₹)','price','number','','min="0.01" max="1000000" step="0.01"') + '</div>' +
    input('Safety stock (units)','safety','number',0,'min="0" max="1000000" step="1"'), 'Save product', (next, data) => {
      const name = data.name.trim();
      const category = data.category.trim();
      if (!name || !category) throw new Error('Enter the product name and category.');
      if (next.products.some(p => p.name.toLowerCase() === name.toLowerCase())) throw new Error('This product is already in the catalogue.');
      if (Number(data.price) < Number(data.cost)) throw new Error('Selling price must cover cost.');
      next.products.push({ id:crypto.randomUUID(), name, category, cost:Number(data.cost), price:Number(data.price), safety:Number(data.safety) });
      return 'Product added. You can now enter stock and sales.';
    }),
  incoming: () => openForm('Record incoming order', '<div class="cols">' + select('Store','store',storeOptions) + select('Product','sku',skuOptions()) +
    '</div>' + input('Quantity on order','qty','number','','min="1" max="1000000" step="1"'), 'Save incoming order', (next, data) => {
      const order = { id:crypto.randomUUID(), sku:data.sku, store:data.store, qty:Number(data.qty), received:false };
      next.orders.push(order);
      log(next,'Incoming order added',order,order.qty);
      return 'Incoming order recorded.';
    }),
  rules: () => {
    const fields = [
      ['Minimum margin (₹)','minMargin',0,1000000,'0.01'], ['Discount cap (%)','maxDiscount',0,40,1],
      ['Distance between stores (km)','distance',0,500,0.1], ['Maximum transfer distance (km)','maxDistance',0,500,0.1],
      ['Travel time (minutes)','minutes',0,1440,1], ['Transport per trip (₹)','transport',0,100000,0.01],
      ['Older batch demand share (0–1)','olderShare',0,1,0.01], ['Discount response multiplier','sensitivity',0,10,0.1]
    ];
    openForm('Business rules','<div class="cols">' + fields.map(([label,name,min,max,step]) =>
      input(label,name,'number',state.rules[name],'min="' + min + '" max="' + max + '" step="' + step + '"')).join('') +
      '</div>','Save rules',(next,data) => {
        for (const [,name] of fields) next.rules[name] = Number(data[name]);
        return 'Business rules updated.';
      });
  },
  date: () => openForm('Change analysis date',input('Analysis date','day','date',state.day),'Save date',(next,data) => {
    next.day = data.day;
    return 'Analysis date updated.';
  }),
  reset: () => openForm('Reset demo data','<p>This replaces this browser’s stock, sales, orders and activity with the original sample data.</p>',
    'Reset demo',(next) => {
      Object.assign(next,F.seed());
      agentKey = 'vel/milk';
      storeFilter = 'all';
      return 'Sample data restored.';
    })
};

for (const [action, result] of [['approve','Approved'],['modify','Modified'],['reject','Rejected']]) {
  handlers[action] = id => {
    const option = plan.proposals.find(p => p.id === id);
    if (!option) return;
    const quantity = action === 'modify'
      ? input('Confirmed quantity','qty','number',option.qty,'min="1" max="' + option.qty + '" step="1"')
      : '';
    const note = '<label>' + (action === 'reject' ? 'Reason for rejection' : 'Manager note (optional)') +
      '<textarea name="note" maxlength="500" ' + (action === 'reject' ? 'required' : '') + '></textarea></label>';
    openForm(action === 'approve' ? 'Approve proposal' : action === 'modify' ? 'Modify and confirm' : 'Reject proposal',
      '<p>' + titleFor(option) + ' · ' + esc(product(option.sku).name) + '</p>' + quantity + note,
      action === 'approve' ? 'Confirm approval' : action === 'modify' ? 'Confirm change' : 'Confirm rejection',
      (next,data) => {
        F.decide(next,id,result,Number(data.qty ?? option.qty),data.note.trim());
        return 'Decision recorded. Recommendations updated.';
      });
  };
}

document.addEventListener('click', event => {
  const target = event.target.closest('button');
  if (!target) return;
  if (target.dataset.view) go(target.dataset.view);
  else if (handlers[target.dataset.action]) handlers[target.dataset.action](target.dataset.id);
});

document.addEventListener('input', event => {
  if (event.target.id !== 'product-search') return;
  inventoryQuery = event.target.value;
  document.querySelector('#product-results').innerHTML = productResults();
});

document.addEventListener('change', event => {
  if (event.target.id === 'backup-file') previewBackup(event.target);
  if (event.target.id === 'store-filter') {
    storeFilter = event.target.value;
    render();
    document.querySelector('#store-filter').focus();
  }
  if (event.target.id === 'agent-select') {
    agentKey = event.target.value;
    render();
    document.querySelector('#agent-select').focus();
  }
});

form.addEventListener('submit', event => {
  event.preventDefault();
  try {
    const next = structuredClone(state);
    const text = saveForm(next,Object.fromEntries(new FormData(form)));
    commit(next,text);
    modal.close();
  } catch (error) {
    document.querySelector('#error').textContent = error.message;
  }
});
render();
