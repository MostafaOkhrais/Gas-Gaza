// منطق التتبع والتوقّع — بدون اعتماديات، يعمل في المتصفح وفي Node.
(function (root) {
  const AR = '٠١٢٣٤٥٦٧٨٩', FA = '۰۱۲۳۴۵۶۷۸۹';

  function normDigits(s) {
    return String(s)
      .replace(/[٠-٩]/g, d => AR.indexOf(d))
      .replace(/[۰-۹]/g, d => FA.indexOf(d))
      .replace(/[,،٬]/g, '');
  }
  const toDay = iso => Date.UTC(...iso.split('-').map((x, i) => (i === 1 ? x - 1 : +x))) / 864e5;
  const dayDiff = (a, b) => Math.round(toDay(b) - toDay(a));
  function addDays(iso, n) {
    return new Date((toDay(iso) + n) * 864e5).toISOString().slice(0, 10);
  }

  // عدد المستفيدين لكل إدخال (إن لم يُذكر يُحسب من الشاحنات)
  function benefOf(e, perTruck) {
    return e.benef != null && e.benef !== '' ? +e.benef : (+e.trucks || 0) * perTruck;
  }

  // تقدير عدد المستفيدين للشاحنة الواحدة من الإدخالات التي فيها الرقمان
  function estimatePerTruck(entries, fallback) {
    let t = 0, b = 0;
    for (const e of entries) if (e.trucks > 0 && e.benef > 0) { t += +e.trucks; b += +e.benef; }
    return t ? b / t : fallback;
  }

  // توزيع الإدخالات بالترتيب الزمني على الكشوف (الفائض ينتقل للكشف التالي)
  function allocate(sheets, entries, perTruck) {
    const out = sheets.map(s => ({ ...s, filled: 0, startDate: null, endDate: null }));
    const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
    let i = 0;
    for (const e of sorted) {
      let left = benefOf(e, perTruck);
      while (left > 0 && i < out.length) {
        const s = out[i];
        const take = Math.min(left, s.total - s.filled);
        if (take > 0 && !s.startDate) s.startDate = e.date;
        s.filled += take; left -= take;
        if (s.filled >= s.total) { s.endDate = e.date; i++; }
      }
    }
    return { sheets: out, current: i, lastDate: sorted.length ? sorted[sorted.length - 1].date : null, sorted };
  }

  // متوسط المستفيدين اليومي في آخر W يوماً (الأيام بلا إدخال تُحسب صفراً)
  function dailyRate(sorted, perTruck, lastDate, W) {
    if (!lastDate) return 0;
    const from = addDays(lastDate, -(W - 1));
    let sum = 0;
    for (const e of sorted) if (e.date >= from && e.date <= lastDate) sum += benefOf(e, perTruck);
    const span = Math.min(W, dayDiff(sorted[0].date, lastDate) + 1);
    return sum / span;
  }

  function forecast(state) {
    const st = state.settings;
    const entries = state.entries.filter(e => e.date);
    const perTruck = st.autoPerTruck ? estimatePerTruck(entries, st.perTruck) : st.perTruck;
    const al = allocate(state.sheets, entries, perTruck);
    const res = { perTruck, ...al, rates: null, plan: [], roundEnd: null, newRoundStart: null };
    if (!al.lastDate) return res;

    const W = st.windowDays;
    const rAvg = dailyRate(al.sorted, perTruck, al.lastDate, W);
    const rAll = dailyRate(al.sorted, perTruck, al.lastDate, 9999);
    const r3 = dailyRate(al.sorted, perTruck, al.lastDate, 3);
    const cands = [rAvg, rAll, r3].filter(x => x > 0);
    res.rates = { expected: rAvg, optimistic: cands.length ? Math.max(...cands) : 0, pessimistic: cands.length ? Math.min(...cands) : 0 };

    const project = rate => {
      if (!(rate > 0)) return null;
      let cursor = al.lastDate, plan = [];
      for (let k = al.current; k < al.sheets.length; k++) {
        const s = al.sheets[k];
        const rem = s.total - s.filled;
        let start = k === al.current ? (s.startDate || al.lastDate) : addDays(cursor, st.gapSheetDays);
        const end = addDays(k === al.current ? al.lastDate : start, Math.ceil(rem / rate));
        plan.push({ name: s.name, start, end, remaining: rem });
        cursor = end;
      }
      return { plan, roundEnd: cursor, newRoundStart: addDays(cursor, st.gapRoundDays) };
    };
    res.scen = { expected: project(rAvg), optimistic: project(res.rates.optimistic), pessimistic: project(res.rates.pessimistic) };
    if (res.scen.expected) Object.assign(res, res.scen.expected);
    return res;
  }

  // استخراج الأرقام من نص منشور (تقريبي — يُراجَع يدوياً قبل الحفظ)
  function parsePost(text) {
    const t = normDigits(text);
    const num = '(\\d{1,7})';
    const pick = res => { for (const r of res) { const m = t.match(r); if (m) return +m[1]; } return null; };
    return {
      trucks: pick([new RegExp(num + '\\s*(?:شاحن|سيار|ناقل|مركب)'), /(?:شاحن|سيار|ناقل)\S*\D{0,12}(\d{1,3})(?!\d)/]),
      benef: pick([new RegExp(num + '\\s*(?:مستفيد|اسم|أسر|اسر|عائل|مواطن|رب أسر)'), /(?:تعبئة|تم توزيع|مستفيد\S*)\D{0,15}(\d{3,7})/]),
      date: (t.match(/(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/) || []).slice(1).map((x, i) => i ? x.padStart(2, '0') : x).join('-') || null,
    };
  }

  const api = { normDigits, dayDiff, addDays, benefOf, estimatePerTruck, allocate, dailyRate, forecast, parsePost };
  if (typeof module !== 'undefined') module.exports = api; else root.GasForecast = api;
})(this);
