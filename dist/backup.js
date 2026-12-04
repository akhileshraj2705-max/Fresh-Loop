'use strict';
const workspaceBackup = {
  format: 'freshloop-workspace',
  version: 1,
  read(text) {
    const data = JSON.parse(text);
    if (data?.format !== this.format || data.version !== this.version) throw Error('Choose a FreshLoop workspace backup (version 1).');
    const s = data.workspace;
    const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
    const string = x => typeof x === 'string';
    const day = x => string(x) && /^\d{4}-\d\d-\d\d$/.test(x) && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().startsWith(x);
    const number = x => Number.isFinite(x) && x >= 0;
    const count = x => Number.isSafeInteger(x) && x >= 0;
    const store = x => Object.hasOwn(FreshLoop.stores,x);
    const check = ok => { if (!ok) throw Error('This backup contains missing or invalid workspace data.'); };
    check(object(s) && day(s.day));
    for (const field of ['products','batches','orders','log','dismissed']) check(Array.isArray(s[field]));
    for (const field of ['sales','factors','rules']) check(object(s[field]));
    s.bills ??= [];
    s.historyEnd ??= {};
    check(Array.isArray(s.bills) && object(s.historyEnd));
    check(s.products.length && s.products.every(p => object(p) && string(p.id) && p.id && string(p.name) && string(p.category) && number(p.cost) && number(p.price) && count(p.safety)));
    const ids = new Set(s.products.map(p => p.id));
    check(ids.size === s.products.length);
    const inventory = r => object(r) && string(r.id) && store(r.store) && ids.has(r.sku) && count(r.qty);
    check(s.batches.every(b => inventory(b) && day(b.expiry) && (b.lot == null || string(b.lot)) && (b.markdown == null || number(b.markdown))));
    check(new Set(s.batches.map(b => b.id)).size === s.batches.length);
    check(s.orders.every(o => inventory(o) && typeof o.received === 'boolean'));
    check(s.bills.every(b => object(b) && string(b.number) && day(b.day) && store(b.store) && number(b.total) && Array.isArray(b.lines) &&
      b.lines.every(l => object(l) && string(l.name) && string(l.lot) && count(l.qty) && number(l.price))));
    check(s.log.every(l => object(l) && string(l.type) && string(l.decision) && typeof l.time === 'string' && count(l.actualQty) &&
      (l.type !== 'Sale' || (day(l.saleDay) && ids.has(l.sku) && store(l.store)))));
    check(s.dismissed.every(string) && Object.values(s.sales).every(seq => Array.isArray(seq) && seq.length <= 7 && seq.every(count)));
    check(Object.values(s.factors).every(number) && Object.values(s.historyEnd).every(day));
    for (const field of Object.keys(FreshLoop.seed(s.day).rules)) check(number(s.rules[field]));
    for (const key of Object.keys(s.sales)) s.historyEnd[key] ||= FreshLoop.plus(s.day,-1);
    FreshLoop.orchestrate(s);
    return s;
  }
};
