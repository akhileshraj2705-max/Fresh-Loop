(function (root) {
  'use strict';
  const DAY = 86400000;
  const date = value => Date.parse(value + 'T00:00:00Z') / DAY;
  const plus = (value, days) => new Date((date(value) + days) * DAY).toISOString().slice(0, 10);
  const today = () => {
    const now = new Date();
    return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())).toISOString().slice(0, 10);
  };
  const money = value => Math.round(value * 100) / 100;
  const rules = { minMargin: 2, maxDiscount: 20, maxDistance: 15, distance: 8, minutes: 40, transport: 150, olderShare: 0.27, sensitivity: 2 };
  const stores = { vel: 'Velachery', ady: 'Adyar' };
  const key = (store, sku) => store + '/' + sku;
  const seed = (day = today()) => ({
    day, historyEnd: {}, rules: { ...rules }, log: [], orders: [], bills: [], dismissed: [],
    products: [
      { id: 'milk', name: 'Milk 500 ml', category: 'Dairy', cost: 24, price: 30, safety: 10 },
      { id: 'bread', name: 'Whole wheat bread', category: 'Bakery', cost: 32, price: 52, safety: 4 },
      { id: 'curd', name: 'Fresh curd 400 g', category: 'Dairy', cost: 28, price: 45, safety: 5 }
    ],
    batches: [
      ['B101', 'vel', 'milk', 20, 1], ['B102', 'vel', 'milk', 80, 5], ['B201', 'ady', 'milk', 10, 5],
      ['B301', 'vel', 'bread', 24, 1], ['B302', 'vel', 'bread', 8, 4], ['B303', 'ady', 'bread', 12, 4],
      ['B401', 'vel', 'curd', 22, 5], ['B402', 'ady', 'curd', 24, 5]
    ].map(([id, store, sku, qty, days]) => ({ id, store, sku, qty, expiry: plus(day, days) })),
    sales: {
      'vel/milk': [28,30,32,29,31,33,27], 'ady/milk': [58,62,55,64,60,59,62],
      'vel/bread': [12,10,13,11,14,12,12], 'ady/bread': [4,6,5,6,3,5,6],
      'vel/curd': [7,6,8,7,6,8,7], 'ady/curd': [6,7,8,6,7,8,7]
    },
    factors: {}
  });

  function dailySales(state, store, sku) {
    const id = key(store, sku);
    const history = state.sales[id] || [];
    const end = state.historyEnd?.[id] || plus(state.day, -1);
    const days = new Map();
    history.forEach((qty, i) => days.set(plus(end, i + 1 - history.length), qty));
    for (const entry of state.log) {
      if (entry.type === 'Sale' && entry.store === store && entry.sku === sku && entry.saleDay > end && entry.saleDay <= state.day) {
        days.set(entry.saleDay, (days.get(entry.saleDay) || 0) + entry.actualQty);
      }
    }
    return [...days].filter(([day]) => day <= state.day).sort(([a], [b]) => a.localeCompare(b));
  }

  function demandAgent(history, factor = 1) {
    if (!history?.length) return null;
    const mean = history.reduce((sum, units) => sum + units, 0) / history.length;
    const sd = Math.sqrt(history.reduce((sum, units) => sum + (units - mean) ** 2, 0) / history.length);
    const confidence = Math.max(0, Math.round(100 * (history.length / 7) * (1 - Math.min(1, sd / Math.max(1, mean)))));
    return { units: Math.round(mean * factor), mean, confidence, history, factor };
  }

  function freshnessAgent(batches, forecast, day, rules) {
    const sorted = [...batches].sort((a, b) => a.expiry.localeCompare(b.expiry));
    let allocated = 0;
    return sorted.map(batch => {
      const days = date(batch.expiry) - date(day);
      let expected = null;
      if (days < 0) expected = 0;
      else if (forecast) {
        const horizon = Math.max(1, days);
        const newerStock = sorted.reduce((sum, other) => sum + (other.expiry > batch.expiry ? other.qty : 0), 0);
        const capacity = horizon * forecast.units;
        const remaining = Math.max(0, capacity - allocated);
        const share = newerStock && days <= 2 ? rules.olderShare : 1;
        expected = Math.min(batch.qty, Math.max(Math.floor(remaining * share), remaining - newerStock));
        allocated += expected;
      }
      const risk = expected === null ? null : batch.qty - expected;
      const ratio = batch.qty && risk !== null ? risk / batch.qty : 0;
      return { ...batch, days, expected, risk, band: days < 0 ? 'Expired' : risk === null ? 'Unknown' : ratio > .5 ? 'High' : ratio >= .2 ? 'Medium' : 'Low' };
    });
  }

  function replenishmentAgent(product, forecast, batches, incoming, adjustment = 0) {
    if (!forecast || batches.some(b => b.band === 'High' && b.qty > 0)) return 0;
    const usable = batches.reduce((sum, batch) => sum + (batch.expected || 0), 0);
    return Math.max(0, forecast.units + product.safety - usable - incoming - adjustment);
  }

  function markdownAgent(product, batch, forecast, rules) {
    if (!forecast || !batch.risk || batch.days < 0 || batch.markdown) return [];
    return [5, 10, 15, 20, 25, 30, 35, 40].flatMap(discount => {
      const price = money(product.price * (1 - discount / 100));
      if (discount > rules.maxDiscount || money(price - product.cost) < rules.minMargin) return [];
      const saved = Math.min(batch.risk, Math.floor(forecast.units * Math.max(1, batch.days) * rules.sensitivity * discount / 100));
      return saved ? [{ type: 'Markdown', batch: batch.id, qty: batch.risk, saved, price, discount, benefit: money(saved * price) }] : [];
    });
  }

  function transferAgent(product, batch, source, target, rules) {
    if (!source.forecast || !target.forecast || !batch.risk || batch.markdown || batch.days < 1 || batch.days * 1440 <= rules.minutes || rules.distance > rules.maxDistance) return [];
    const senderReserve = source.batches.filter(b => b.id !== batch.id).reduce((sum, b) => sum + (b.expected || 0), 0);
    const maxSend = Math.max(0, batch.qty - Math.max(0, source.forecast.units + product.safety - senderReserve));
    const targetQty = target.batches.reduce((sum, b) => sum + (b.days >= 0 ? b.qty : 0), 0);
    const time = batch.days - rules.minutes / 1440;
    const capacity = Math.max(0, Math.floor(target.forecast.units * time) - targetQty - target.incoming);
    const qty = Math.min(maxSend, capacity);
    if (!qty) return [];
    const saved = Math.min(batch.risk, qty);
    const benefit = money(saved * product.price - rules.transport);
    return benefit > 0 ? [{ type: 'Transfer', batch: batch.id, qty, saved, benefit, to: target.store }] : [];
  }

  function orchestrate(state) {
    const rows = state.products.flatMap(product => Object.keys(stores).map(store => {
      const id = key(store, product.id);
      const forecast = demandAgent(dailySales(state, store, product.id).filter(([day]) => day < state.day).slice(-7).map(([,qty]) => qty), state.factors[id]);
      const inventory = state.batches.filter(b => b.sku === product.id && b.store === store);
      const batches = freshnessAgent(inventory, forecast, state.day, state.rules);
      const incoming = state.orders.filter(o => o.store === store && o.sku === product.id && !o.received).reduce((sum, o) => sum + o.qty, 0);
      const order = replenishmentAgent(product, forecast, batches, incoming);
      return { id, product, store, forecast, batches, incoming, order, options: [], proposals: [] };
    }));
    const identify = (row, option) => ({ ...option, sku: row.product.id, store: row.store, id: JSON.stringify([row.id, option.type, option.batch, option.qty, option.discount, option.to, option.saved, option.benefit, state.day]) });
    for (const row of rows) {
      const target = rows.find(other => other.product.id === row.product.id && other.store !== row.store);
      row.options = row.batches.flatMap(batch => [
        ...markdownAgent(row.product, batch, row.forecast, state.rules),
        ...transferAgent(row.product, batch, row, target, state.rules)
      ]).map(option => identify(row, option));
      if (row.order) row.options.push(identify(row, { type: 'Order', qty: row.order }));
    }
    const selected = [];
    const endpoints = new Set();
    const candidates = rows.flatMap(row => row.options).filter(option => option.benefit > 0 && !state.dismissed.includes(option.id))
      .sort((a, b) => b.benefit - a.benefit || b.saved - a.saved);
    for (const option of candidates) {
      const source = key(option.store, option.sku);
      const target = option.to && key(option.to, option.sku);
      if (endpoints.has(source) || (target && endpoints.has(target))) continue;
      selected.push(option);
      endpoints.add(source);
      if (target) endpoints.add(target);
    }
    for (const row of rows) {
      const inbound = selected.find(option => option.to === row.store && option.sku === row.product.id);
      if (!selected.some(option => option.store === row.store && option.sku === row.product.id)) {
        const qty = replenishmentAgent(row.product, row.forecast, row.batches, row.incoming, inbound?.qty || 0);
        const option = identify(row, { type: 'Order', qty, after: inbound?.id, before: row.order });
        if (qty && !state.dismissed.includes(option.id)) selected.push(option);
      }
      row.proposals = selected.filter(option => option.store === row.store && option.sku === row.product.id);
    }
    return { rows, proposals: selected };
  }

  function decide(state, proposalId, decision, qty, note) {
    const plan = orchestrate(state);
    const option = plan.proposals.find(item => item.id === proposalId);
    if (!option) throw new Error('This proposal changed. Open the updated recommendation.');
    if (!['Approved', 'Modified', 'Rejected'].includes(decision)) throw new Error('Choose a valid decision.');
    if (decision === 'Rejected') {
      if (!note.trim()) throw new Error('Enter a reason for rejecting the proposal.');
      state.dismissed.push(option.id);
      qty = 0;
    } else {
      if (option.after) throw new Error('Decide on the incoming transfer first.');
      if (!Number.isSafeInteger(qty) || qty < 1 || qty > option.qty) throw new Error('Enter a whole quantity between 1 and ' + option.qty + '.');
      if (option.type === 'Order') {
        state.orders.push({ id: crypto.randomUUID(), sku: option.sku, store: option.store, qty, received: false });
      } else {
        const batch = state.batches.find(item => item.id === option.batch);
        if (option.type === 'Transfer') {
          const row = plan.rows.find(item => item.id === key(option.store, option.sku));
          const risk = row.batches.find(item => item.id === option.batch).risk;
          if (money(Math.min(qty, risk) * row.product.price - state.rules.transport) <= 0) throw new Error('At this quantity, the recovered value does not cover transport.');
          batch.qty -= qty;
          const { markdown, ...stock } = batch;
          state.batches.push({ ...stock, id: crypto.randomUUID(), lot: batch.lot || batch.id, store: option.to, qty });
        } else if (qty < batch.qty) {
          batch.qty -= qty;
          state.batches.push({ ...batch, id: crypto.randomUUID(), lot: batch.lot || batch.id, qty, markdown: option.price });
        } else {
          batch.markdown = option.price;
        }
        state.dismissed.push(option.id);
      }
    }
    state.log.unshift({ time: new Date().toISOString(), ...option, decision, actualQty: qty, note });
  }

  const api = { dailySales, today, plus, stores, seed, key, money, demandAgent, freshnessAgent, replenishmentAgent, markdownAgent, transferAgent, orchestrate, decide };
  if (typeof module !== 'undefined') module.exports = api;
  else root.FreshLoop = api;
})(globalThis);
