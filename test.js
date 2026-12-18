const assert = require('assert'), F = require('./forecast.js');
// مثال المستخدم: كشف 30000، 4 شاحنات = 8000 ثم 5 شاحنات = 10000 → المتبقي 12000
const state = {
  settings: { windowDays: 7, gapSheetDays: 0, gapRoundDays: 3, perTruck: 2000, autoPerTruck: true },
  sheets: [{ name: 'كشف 1', total: 30000 }, { name: 'كشف 2', total: 20000 }],
  entries: [{ date: '2026-12-16', trucks: 4, benef: 8000 }, { date: '2026-12-17', trucks: 5, benef: 10000 }],
};
const r = F.forecast(state);
assert.equal(r.perTruck, 2000);
assert.equal(r.sheets[0].filled, 18000);
assert.equal(r.sheets[0].total - r.sheets[0].filled, 12000);
assert.equal(r.rates.expected, 9000);
assert.equal(r.plan[0].end, '2026-12-19');          // 12000/9000 → يومان
assert.equal(r.roundEnd, '2026-12-22');             // + 20000/9000 → 3 أيام
assert.equal(r.newRoundStart, '2026-12-25');
// فائض ينتقل للكشف التالي
const o = F.allocate(state.sheets, [{ date: '2026-12-01', benef: 35000 }], 2000);
assert.equal(o.sheets[0].endDate, '2026-12-01'); assert.equal(o.sheets[1].filled, 5000);
// المحلّل
assert.deepEqual(F.parsePost('دخول ٥ شاحنات غاز، تم تعبئة ١٠,٠٠٠ مستفيد'), { trucks: 5, benef: 10000, date: null });
console.log('OK');
