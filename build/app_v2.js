// ---------- helpers (shared by calcs and drawings in this file)
const TS = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const fmtDate = d3.utcFormat('%-d %b %Y');
const fmtDay = (d) => (d ? fmtDate(new Date(TS(d))) : 'n/d');
const ND = (t) => String(t).replace(/\bn\/d\b/gi, 'Not disclosed');
// Investor lists: drop "no lead named" notes and stray "Not disclosed" items; say "Not disclosed" only when no investor at all is known.
const NOLEAD = /^\s*(n\/d|not disclosed|none|-|—)?\s*$|^\s*\(?\s*no lead\b/i;
const invClean = (s) => {
  let t = String(s || '').replace(/\(\s*no lead\b[^()]*(\([^()]*\)[^()]*)*\)/gi, '').replace(/\bno lead named\b[^;·]*/gi, '');
  const parts = t.split(/\s*[;·]\s*/).map((x) => x.replace(/^[\s,·-]+|[\s,·-]+$/g, '').trim())
    .filter((x) => x && !/^(n\/d|not disclosed|none named|undisclosed( investors)?)\.?$/i.test(x));
  return parts.join('; ');
};
const leadClean = (s) => (NOLEAD.test(String(s || '')) ? '' : String(s));
const fmtNum = (v, dp) => (v == null ? 'Not disclosed' : v.toLocaleString('en-US', { minimumFractionDigits: dp || 0, maximumFractionDigits: dp == null ? 2 : dp }));

// ---------- speed: skip a redraw when nothing it reads has changed
// The dashboard reruns every drawing whenever any source loads or the width changes. Each drawing here
// keeps a note of the data it last drew from (and its width); if those are the same objects, it keeps what it drew.
// Calling dash.draw(name) from a button or a sort still redraws that drawing every time.
(() => {
  const realDraw = dash.draw.bind(dash);
  const CORE = ['all_rounds', 'kpis', 'week_stats'];
  const last = new WeakMap(), forced = Object.create(null);
  dash.draw = (name, fn) => {
    if (typeof fn !== 'function') { forced[name] = (forced[name] || 0) + 1; return realDraw(name); }
    return realDraw(name, (el) => {
      const ids = [...new Set([...(el.getAttribute('data-source') || '').split(/\s+/).filter(Boolean), ...CORE])];
      const sig = [forced[name] || 0, el.clientWidth, window.innerWidth];
      for (const id of ids) { const d = dash.data(id); sig.push(d.status, d.data); }
      const prev = last.get(el);
      if (prev && prev.length === sig.length && prev.every((v, i) => v === sig[i])) return;
      last.set(el, sig);
      return fn(el);
    });
  };
})();

// ---------- calcs
// One line per investment firm: short names, abbreviations and case variants of the same firm are folded into one name.
// Checked by search: HSG is the trade name of HongShan (formerly Sequoia China); "Valor" in the Hadrian and General Intuition rounds is Valor Equity Partners.
// Kept apart on purpose: Sequoia Capital, Peak XV Partners and HSG (three separate firms since 2023); Valor Capital Group; a16z speedrun (the accelerator programme).
const INVESTOR_ALIAS = {
  'a16z': 'Andreessen Horowitz (a16z)', 'andreessen horowitz': 'Andreessen Horowitz (a16z)', 'a16z speedrun': 'a16z speedrun',
  'sequoia': 'Sequoia Capital', 'altimeter': 'Altimeter Capital', 'atreides': 'Atreides Management', 'avenir growth': 'Avenir',
  'balderton': 'Balderton Capital', 'base10': 'Base10 Partners', 'bessemer': 'Bessemer Venture Partners', 'dst global partners': 'DST Global',
  'emergence': 'Emergence Capital', 'first round': 'First Round Capital', 'firstmark': 'FirstMark Capital', 'goldman sachs alts': 'Goldman Sachs Alternatives',
  'hongshan': 'HSG (HongShan)', 'hsg': 'HSG (HongShan)', 'index': 'Index Ventures', 'inovia': 'Inovia Capital', 'insight': 'Insight Partners',
  'khosla': 'Khosla Ventures', 'lightspeed': 'Lightspeed Venture Partners', 'menlo': 'Menlo Ventures', 'mirae': 'Mirae Asset',
  'new enterprise associates': 'NEA', 'nvidia': 'NVIDIA', 'peak xv': 'Peak XV Partners', "peak xv's surge": 'Peak XV Partners', 'peakspan': 'PeakSpan Capital',
  'pelion': 'Pelion Ventures', 'pico venture partners': 'Pico Venture Partners', 'scale vp': 'Scale Venture Partners', 'silverton': 'Silverton Partners',
  'smash': 'Smash Capital', 'softbank group': 'SoftBank', 'yc': 'Y Combinator', 'valor': 'Valor Equity Partners', 'scaleup europe fund/eqt': 'Scaleup Europe Fund',
  'quiet': 'Quiet Capital', 'matrix': 'Matrix Partners China', 'vertex ventures sea': 'Vertex Ventures SEA & India', 'wangsu science': 'Wangsu Science & Technology',
};
const INVESTOR_KEEP = { 'Higgsfield|valor': 'Valor' }; // source does not say which Valor
function investorName(raw, company) {
  let x = String(raw || '').replace(/^\s*((co-)?led by|seed:|pre-seed:|series [a-z]:|existing|plus)\s+/i, '').replace(/\s+(participated|returned|new|led seed|led earlier rounds|also backed|a)$/i, '').replace(/\s+/g, ' ').trim();
  const k = x.toLowerCase();
  if (INVESTOR_KEEP[company + '|' + k]) return INVESTOR_KEEP[company + '|' + k];
  return INVESTOR_ALIAS[k] || x;
}

// Base rows plus daily rows. A daily row with a company replaces the base row with the same id;
// a daily row marked patch only adds the full investor list to an existing row.
const mergeRounds = (baseRows, newRows) => {
  const byId = new Map();
  for (const r of baseRows || []) byId.set(r.id, r);
  for (const r of newRows || []) if (r && r.company && r.treatment !== 'Exclude') byId.set(r.id, { ...r, origin: r.origin || 'Daily update' });
  for (const r of newRows || []) if (r && !r.company && r.patch && byId.has(r.id)) { const { id, patch, ...rest } = r; if (rest.treatment === 'Exclude') byId.delete(r.id); else byId.set(r.id, { ...byId.get(r.id), ...rest }); }
  return byId;
};
// "n/d (primary round, series not named)" reads better as "Primary round, series not named".
const roundLabel = (v) => { const t = String(v || 'n/d'); const m = /^n\/d\s*\((.+)\)$/.exec(t); return m ? m[1].charAt(0).toUpperCase() + m[1].slice(1) : t; };
// the history list can arrive as an array or as its JSON text
const histList = (h) => { if (Array.isArray(h)) return h.map(String); const t = String(h || '').trim(); if (!t) return []; if (t[0] === '[') { try { const v = JSON.parse(t); return Array.isArray(v) ? v.map(String) : []; } catch (e) { return []; } } return t.split('\n').filter(Boolean); };
dash.calc('all_rounds', {
  title: 'All tracked rounds',
  description: 'Base file (rounds to 1 Dec 2026) plus the rounds added by the daily updates, one row per startup per quarter (the latest round is kept); a daily row replaces a base row with the same id.',
  inputs: ['rounds_base', 'rounds_new'],
  fn: (baseRows, newRows) => {
    const byId = mergeRounds(baseRows, newRows);
    const quarter = (d) => { if (!d) return 'n/d'; const y = +d.slice(0, 4), m = +d.slice(5, 7); return 'Q' + (Math.floor((m - 1) / 3) + 1) + ' CY' + String(y % 100).padStart(2, '0'); };
    // One row per startup per quarter: when a company has two rounds in a quarter, the latest one is kept.
    const latest = new Map();
    for (const r of byId.values()) {
      const k = String(r.company).trim().toLowerCase() + '|' + quarter(r.date);
      const p = latest.get(k);
      if (!p || String(r.date || '') > String(p.date || '')) latest.set(k, r);
    }
    return [...latest.values()].map((r) => ({
      id: r.id, date: r.date || null, quarter: quarter(r.date), company: r.company, hq: r.hq || 'n/d', country: r.country || 'n/d',
      track: r.track || 'Sector', sector: r.sector || 'Unclassified', round: roundLabel(r.round), stage: r.stage || 'Unlabelled',
      size: typeof r.size === 'number' ? r.size : null, size_text: r.size_text || '', size_min: typeof r.size === 'number' ? null : (typeof r.size_min === 'number' ? r.size_min : null), size_min_text: r.size_min_text || '', val: typeof r.val === 'number' ? r.val : null, val_text: r.val_text || '',
      lead: r.lead || 'n/d', desc: r.desc || '', src: r.src || '', url: r.url || '', added: r.added || '', origin: r.origin || '', india: !!r.india || /india/i.test(r.hq || ''),
      total: typeof r.total === 'number' ? r.total : null, fin: r.fin || '', investors: invClean(r.investors), investors_src: r.investors_src || '', checked: r.checked || '',
    })).sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.size || 0) - (a.size || 0));
  },
});

dash.calc('kpis', {
  title: 'Headline figures',
  description: 'Counts and sums for the current calendar quarter (the quarter of the latest announced round), the previous quarter, and the 7 days to the latest update. Sums use disclosed sizes only.',
  inputs: ['all_rounds', 'runlog'],
  fn: (rounds, logRows) => {
    const rows = (rounds || []).filter((r) => r.date);
    if (!rows.length) return [];
    const ts = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
    const prevQ = (q) => { const n = +q[1], y = +q.slice(5); return n === 1 ? 'Q4 CY' + String(y - 1).padStart(2, '0') : 'Q' + (n - 1) + ' CY' + String(y).padStart(2, '0'); };
    const asOf = rows.reduce((m, r) => (r.date > m ? r.date : m), rows[0].date);
    const runs = (logRows || []).map((l) => l.date || l.id).filter(Boolean).sort();
    const lastRun = runs.length ? runs[runs.length - 1] : 'not run yet';
    const ref = runs.length && runs[runs.length - 1] > asOf ? runs[runs.length - 1] : asOf;
    const curQ = rows.find((r) => r.date === asOf).quarter, pQ = prevQ(curQ);
    const cur = rows.filter((r) => r.quarter === curQ), prev = rows.filter((r) => r.quarter === pQ);
    const sum = (a) => a.reduce((s, r) => s + (r.size || 0), 0);
    const wkEnd = ts(ref) - 86400000; // the 7 full days before the latest run, same window as the day strip
    const wk = rows.filter((r) => ts(r.date) > wkEnd - 7 * 86400000 && ts(r.date) <= wkEnd);
    const bySec = new Map();
    for (const r of cur) if (r.track === 'Sector') bySec.set(r.sector, (bySec.get(r.sector) || 0) + 1);
    const top = [...bySec.entries()].sort((a, b) => b[1] - a[1])[0];
    // median of disclosed round sizes, US$ mn
    const med = (a) => { const v = a.map((r) => r.size).filter((x) => x != null).sort((x, y) => x - y); if (!v.length) return null; const m = Math.floor(v.length / 2); return Math.round((v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2) * 10) / 10; };
    // most active lead investor this quarter: rounds it led, then rounds it joined (named in the investor list or as lead)
    const skip = /^(n\/d|not disclosed|undisclosed|others?|angels?|angel investors?|individual.*|existing investors?|unnamed.*|various.*)$/i;
    const inv = new Map();
    for (const r of cur) {
      const names = new Set();
      String((r.investors || '') + ';' + (r.lead || '')).split(/[,;]|\band\b/).forEach((x) => { const t = x.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim(); if (t.length > 1 && !skip.test(t)) names.add(t); });
      const leadKey = String(r.lead || '').replace(/\([^)]*\)/g, '').split(/[,;]/)[0].trim().toLowerCase();
      for (const t of names) { const k = t.toLowerCase(); const o = inv.get(k) || { name: t, n: 0, led: 0 }; o.n++; if (leadKey && k === leadKey) o.led++; inv.set(k, o); }
    }
    const topInvRow = [...inv.values()].sort((x, y) => y.led - x.led || y.n - x.n)[0];
    const topInv = topInvRow ? [topInvRow.name, topInvRow] : null;
    return [{
      cur_q: curQ, prev_q: pQ, as_of: asOf, last_run: lastRun,
      cur_rounds: cur.length, cur_usd_bn: Math.round(sum(cur) / 10) / 100, prev_rounds: prev.length, prev_usd_bn: Math.round(sum(prev) / 10) / 100,
      cur_big: cur.filter((r) => (r.size || 0) >= 100).length, cur_unicorn: cur.filter((r) => (r.val || 0) >= 1).length,
      wk_rounds: wk.length, wk_usd_mn: Math.round(sum(wk)), top_sector: top ? top[0] : 'n/d',
      top_sector_rounds: top ? top[1] : 0, top_sector_usd_bn: top ? Math.round(sum(cur.filter((r) => r.track === 'Sector' && r.sector === top[0])) / 10) / 100 : 0,
      top_inv: topInv ? topInv[0] : 'n/d', top_inv_rounds: topInv ? topInv[1].n : 0, top_inv_led: topInv ? topInv[1].led : 0,
      med_mn: med(cur), prev_med_mn: med(prev), med_n: cur.filter((r) => r.size != null).length,
    }];
  },
});

dash.calc('sector_rank', {
  title: 'Sector ranking',
  description: 'Sector-specific rounds grouped by sector for the current and previous calendar quarter, ranked by rounds this quarter. Horizontal AI and infrastructure is left out.',
  inputs: ['all_rounds', 'kpis'],
  fn: (rounds, kpiRows) => {
    const k = (kpiRows || [])[0];
    if (!k) return [];
    const m = new Map();
    // the same point last quarter: as many days into the previous quarter as we are into this one
    const ref = /^\d{4}-\d{2}-\d{2}/.test(k.last_run || '') && k.last_run > k.as_of ? k.last_run.slice(0, 10) : String(k.as_of || '').slice(0, 10);
    let cut = null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(ref)) {
      const y = +ref.slice(0, 4), mo = +ref.slice(5, 7), q0 = Math.floor((mo - 1) / 3) * 3;
      const cs = Date.UTC(y, q0, 1), ps = Date.UTC(y, q0 - 3, 1), days = (Date.parse(ref + 'T00:00:00Z') - cs) / 86400000;
      cut = new Date(Math.min(ps + days * 86400000, cs - 86400000)).toISOString().slice(0, 10);
    }
    for (const r of rounds || []) {
      if (r.track !== 'Sector' || (r.quarter !== k.cur_q && r.quarter !== k.prev_q)) continue;
      const o = m.get(r.sector) || { sector: r.sector, cur_rounds: 0, cur_usd: 0, cur_big: 0, prev_rounds: 0, prev_usd: 0, same_rounds: 0, same_usd: 0 };
      if (r.quarter === k.cur_q) { o.cur_rounds++; o.cur_usd += r.size || 0; if ((r.size || 0) >= 100) o.cur_big++; }
      else { o.prev_rounds++; o.prev_usd += r.size || 0; if (!cut || (r.date && r.date <= cut)) { o.same_rounds++; o.same_usd += r.size || 0; } }
      m.set(r.sector, o);
    }
    return [...m.values()].sort((a, b) => b.cur_rounds - a.cur_rounds || b.cur_usd - a.cur_usd)
      .map((o, i) => ({ rank: i + 1, sector: o.sector, cur_rounds: o.cur_rounds, cur_usd_bn: Math.round(o.cur_usd / 10) / 100, cur_big: o.cur_big, prev_rounds: o.prev_rounds, prev_usd_bn: Math.round(o.prev_usd / 10) / 100,
        same_rounds: o.same_rounds, same_usd_bn: Math.round(o.same_usd / 10) / 100, same_to: cut }));
  },
});

dash.calc('infra_rank', {
  title: 'Infrastructure & horizontal ranking',
  description: 'AI labs, chips, data centres and other horizontal AI rounds, grouped by their own sectors for the current and previous calendar quarter. Kept apart from the sector ranking.',
  inputs: ['all_rounds', 'kpis'],
  fn: (rounds, kpiRows) => {
    const k = (kpiRows || [])[0];
    if (!k) return [];
    const m = new Map();
    for (const r of rounds || []) {
      if (r.track !== 'Horizontal' || (r.quarter !== k.cur_q && r.quarter !== k.prev_q)) continue;
      const o = m.get(r.sector) || { sector: r.sector, cur_rounds: 0, cur_usd: 0, cur_big: 0, prev_rounds: 0, prev_usd: 0 };
      if (r.quarter === k.cur_q) { o.cur_rounds++; o.cur_usd += r.size || 0; if ((r.size || 0) >= 100) o.cur_big++; } else { o.prev_rounds++; o.prev_usd += r.size || 0; }
      m.set(r.sector, o);
    }
    return [...m.values()].sort((a, b) => b.cur_usd - a.cur_usd || b.cur_rounds - a.cur_rounds)
      .map((o, i) => ({ rank: i + 1, sector: o.sector, cur_rounds: o.cur_rounds, cur_usd_bn: Math.round(o.cur_usd / 10) / 100, cur_big: o.cur_big, prev_rounds: o.prev_rounds, prev_usd_bn: Math.round(o.prev_usd / 10) / 100 }));
  },
});

dash.calc('infra_totals', {
  title: 'Infrastructure & horizontal totals',
  description: 'Rounds and disclosed US$ bn in the infrastructure & horizontal basket, this quarter and last.',
  inputs: ['infra_rank'],
  fn: (rows) => {
    const s = (f) => (rows || []).reduce((t, r) => t + (r[f] || 0), 0);
    return [{ cur_rounds: s('cur_rounds'), cur_usd_bn: Math.round(s('cur_usd_bn') * 100) / 100, cur_big: s('cur_big'), prev_rounds: s('prev_rounds'), prev_usd_bn: Math.round(s('prev_usd_bn') * 100) / 100 }];
  },
});

dash.calc('weekly', {
  title: 'Funding by week',
  description: 'All tracked rounds grouped by the Monday of the week they were announced: number of rounds, sum of disclosed sizes in US$ bn, rounds of US$100mn or more, and rounds at a US$1bn+ valuation.',
  inputs: ['all_rounds', 'kpis'],
  fn: (rounds, kpiRows) => {
    // weeks run Monday to Sunday and stop at the same day as the 7-day window (the day before the latest update)
    const k = (kpiRows || [])[0];
    const ref0 = k ? (k.last_run > k.as_of && /^\d{4}-/.test(k.last_run) ? k.last_run : k.as_of) : null;
    const end = ref0 ? new Date(TS(ref0) - 86400000).toISOString().slice(0, 10) : null;
    const m = new Map();
    for (const r of rounds || []) {
      if (!r.date || (end && r.date > end)) continue;
      const t = Date.UTC(+r.date.slice(0, 4), +r.date.slice(5, 7) - 1, +r.date.slice(8, 10));
      const dow = (new Date(t).getUTCDay() + 6) % 7;
      const wk = new Date(t - dow * 86400000).toISOString().slice(0, 10);
      const o = m.get(wk) || { week: wk, rounds: 0, usd: 0, big: 0, uni: 0 };
      o.rounds++; o.usd += r.size || 0; if ((r.size || 0) >= 100) o.big++; if ((r.val || 0) >= 1) o.uni++; m.set(wk, o);
    }
    return [...m.values()].sort((a, b) => a.week.localeCompare(b.week)).map((o) => ({ week: o.week, rounds: o.rounds, usd_bn: Math.round(o.usd / 10) / 100, big: o.big, uni: o.uni,
      complete: !end || new Date(TS(o.week) + 6 * 86400000).toISOString().slice(0, 10) <= end, data_to: end || '' }));
  },
});

dash.calc('latest', {
  title: 'New funding, last 7 days',
  description: 'Rounds announced in the 7 full days before the latest update (the same window as the headline tile), newest first, then largest first within a day.',
  inputs: ['all_rounds', 'kpis'],
  fn: (rounds, kpiRows) => {
    const k = (kpiRows || [])[0];
    if (!k) return [];
    const ts = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
    const ref0 = k.last_run > k.as_of && /^\d{4}-/.test(k.last_run) ? k.last_run : k.as_of;
    // the window ends the day before the latest morning run: that day's rounds are not all out yet
    const ref = new Date(ts(ref0) - 86400000).toISOString().slice(0, 10);
    return (rounds || []).filter((r) => r.date && ts(r.date) > ts(ref) - 7 * 86400000 && ts(r.date) <= ts(ref))
      .map((r) => ({ ...r, is_new: r.added === k.last_run, win_from: new Date(ts(ref) - 6 * 86400000).toISOString().slice(0, 10), win_to: ref }));
  },
});

dash.calc('week_stats', {
  title: 'Last 7 days at a glance',
  description: 'Number of rounds announced in the 7 days to the latest update, the sum of their disclosed sizes, and the largest round.',
  inputs: ['latest', 'kpis'],
  fn: (rows, kpiRows) => {
    const k = (kpiRows || [])[0]; if (!k) return [];
    const a = rows || []; const sized = a.filter((r) => r.size != null); const big = [...sized].sort((x, y) => y.size - x.size)[0];
    const ts = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
    const ref0 = k.last_run > k.as_of && /^\d{4}-/.test(k.last_run) ? k.last_run : k.as_of;
    // the window ends the day before the latest morning run: that day's rounds are not all out yet
    const ref = new Date(ts(ref0) - 86400000).toISOString().slice(0, 10);
    const sec = new Map(); for (const r of a) { const o = sec.get(r.sector) || { n: 0, usd: 0 }; o.n += 1; o.usd += r.size || 0; sec.set(r.sector, o); }
    const top = [...sec.entries()].sort((x, y) => y[1].n - x[1].n || y[1].usd - x[1].usd)[0];
    return [{ rounds: a.length, usd_mn: Math.round(sized.reduce((s, r) => s + r.size, 0)), usd_bn: Math.round(sized.reduce((s, r) => s + r.size, 0) / 10) / 100, undisclosed: a.length - sized.length,
      biggest: big ? big.company : 'n/d', biggest_usd_mn: big ? big.size : null, with_investors: a.filter((r) => r.investors).length,
      win_from: new Date(ts(ref) - 6 * 86400000).toISOString().slice(0, 10), win_to: ref, top_sector: top ? top[0] : 'Not disclosed', top_sector_rounds: top ? top[1].n : 0 }];
  },
});

dash.calc('verify_count', {
  title: 'Rounds waiting for a check',
  description: 'Number of rows in the verification queue.',
  inputs: ['verify'],
  fn: (verifyRows) => (verifyRows || []).length,
});

// ---------- small drawings: one value each
const clearSkel = (el, st) => { if (st !== 'loading') el.classList.remove('dash-skeleton'); };
const kpiDraw = (name, field, fmt) => dash.draw(name, (el) => {
  const k = dash.data('kpis'); clearSkel(el, k.status);
  const row = k.status === 'ok' && k.data ? k.data[0] : null;
  el.textContent = row && row[field] != null ? (fmt ? fmt(row[field]) : String(row[field])) : '—';
});
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v);
kpiDraw('k_rounds', 'cur_rounds', (v) => fmtNum(v, 0)); kpiDraw('k_prev_rounds', 'prev_rounds', (v) => fmtNum(v, 0)); kpiDraw('k_prev_q', 'prev_q');
kpiDraw('k_usd', 'cur_usd_bn', (v) => fmtNum(v, 2)); kpiDraw('k_prev_usd', 'prev_usd_bn', (v) => fmtNum(v, 2));
kpiDraw('k_wk', 'wk_rounds', (v) => fmtNum(v, 0)); kpiDraw('k_wk_usd', 'wk_usd_mn', (v) => fmtNum(v, 0));
kpiDraw('k_big', 'cur_big', (v) => fmtNum(v, 0));
kpiDraw('k_tsec', 'top_sector'); kpiDraw('k_tsec_n', 'top_sector_rounds', (v) => fmtNum(v, 0)); kpiDraw('k_tsec_usd', 'top_sector_usd_bn', (v) => fmtNum(v, 2));
kpiDraw('k_tinv', 'top_inv'); kpiDraw('k_tinv_n', 'top_inv_rounds', (v) => fmtNum(v, 0)); kpiDraw('k_tinv_led', 'top_inv_led', (v) => fmtNum(v, 0));
kpiDraw('k_med', 'med_mn', (v) => fmtNum(v, v % 1 ? 1 : 0)); kpiDraw('k_pmed', 'prev_med_mn', (v) => fmtNum(v, v % 1 ? 1 : 0)); kpiDraw('k_rounds_of', 'cur_rounds', (v) => fmtNum(v, 0)); kpiDraw('k_uni', 'cur_unicorn', (v) => fmtNum(v, 0));
kpiDraw('r_q', 'cur_q'); kpiDraw('r_pq', 'prev_q');
kpiDraw('h_q', 'cur_q'); kpiDraw('h_rounds', 'cur_rounds', (v) => fmtNum(v, 0)); kpiDraw('h_usd', 'cur_usd_bn', (v) => fmtNum(v, 2));
const infraDraw = (name, field, fmt) => dash.draw(name, (el) => {
  const k = dash.data('infra_totals'); clearSkel(el, k.status);
  const row = k.status === 'ok' && k.data ? k.data[0] : null;
  el.textContent = row && row[field] != null ? fmt(row[field]) : '—';
});
infraDraw('i_rounds', 'cur_rounds', (v) => fmtNum(v, 0)); infraDraw('i_usd', 'cur_usd_bn', (v) => fmtNum(v, 2));
infraDraw('i_prounds', 'prev_rounds', (v) => fmtNum(v, 0)); infraDraw('i_pusd', 'prev_usd_bn', (v) => fmtNum(v, 2));
dash.draw('k_verify', (el) => {
  const v = dash.data('verify_count'); clearSkel(el, v.status);
  el.textContent = v.status === 'ok' && v.data != null ? fmtNum(v.data, 0) : '—';
});

// ---------- table helpers
// a round reported only as a range ("hundreds of millions of yuan") shows its lower bound, e.g. ">14.9"; it never counts in US$ totals
const floorNum = (r) => (r.size == null && r.size_min != null ? '>' + fmtNum(r.size_min, r.size_min % 1 ? 1 : 0) : null);
const sizeText = (r) => (r.size != null ? fmtNum(r.size, r.size % 1 ? 2 : 0) : (floorNum(r) || (r.size_text ? ND(r.size_text) : 'Not disclosed')));
const valText = (r) => (r.val != null ? fmtNum(r.val, 2) : ND(r.val_text || 'Not disclosed'));
const td = (tr, text, cls) => { const c = document.createElement('td'); if (cls) c.className = cls; c.textContent = text == null || text === '' ? 'Not disclosed' : ND(text); tr.appendChild(c); return c; };
const srcCell = (tr, r) => {
  const c = document.createElement('td'); c.className = 'aft-nowrap';
  if (/^https?:\/\//.test(r.url || '')) { const a = document.createElement('a'); a.href = r.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = 'Source'; a.title = r.src || ''; c.appendChild(a); } else c.textContent = r.src || 'n/d';
  tr.appendChild(c);
};
const failRow = (tbody, cols, text) => { const tr = document.createElement('tr'); const c = document.createElement('td'); c.colSpan = cols; c.className = 'aft-fail'; c.textContent = text; tr.appendChild(c); tbody.replaceChildren(tr); };

// ---------- fresh funding
dash.onData(() => {
  const l = dash.data('latest');
  document.querySelectorAll('#latest-empty').forEach((p) => { p.hidden = !(l.status === 'ok' && l.data && l.data.length === 0); });
});
// ---------- charts
const tipFor = (box) => { let t = box.querySelector('.aft-tip'); if (!t) { t = document.createElement('div'); t.className = 'aft-tip'; t.hidden = true; box.appendChild(t); } return t; };
const showTip = (box, tip, event, title, lines) => {
  tip.replaceChildren(); const b = document.createElement('b'); b.textContent = title; tip.appendChild(b);
  for (const ln of lines) { const s = document.createElement('span'); s.textContent = ln; tip.appendChild(s); tip.appendChild(document.createElement('br')); }
  tip.hidden = false;
  const bb = box.getBoundingClientRect(); let x = event.clientX - bb.left + 12, y = event.clientY - bb.top + 12;
  if (x + tip.offsetWidth > box.clientWidth) x = Math.max(0, event.clientX - bb.left - tip.offsetWidth - 12);
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
};
const chartMsg = (box, text) => { const p = document.createElement('p'); p.className = 'aft-fail'; p.textContent = text; box.replaceChildren(p); };


let sectorMetric = 'cur_rounds';
dash.draw('sector_chart', (box) => {
  const s = dash.data('sector_rank'); clearSkel(box, s.status);
  if (s.status === 'error') return chartMsg(box, 'This chart could not be loaded.');
  if (s.status !== 'ok' || !s.data || !s.data.length) return box.replaceChildren();
  // change against the same point last quarter: risers to the right in orange, fallers to the left in grey
  const isR = sectorMetric === 'cur_rounds', curK = isR ? 'cur_rounds' : 'cur_usd_bn', sameK = isR ? 'same_rounds' : 'same_usd_bn';
  const rows = s.data.map((d) => ({ ...d, chg: Math.round((d[curK] - d[sameK]) * 100) / 100 })).filter((d) => d.chg !== 0);
  const up = rows.filter((d) => d.chg > 0).sort((a, b) => b.chg - a.chg).slice(0, 7);
  const down = rows.filter((d) => d.chg < 0).sort((a, b) => a.chg - b.chg).slice(0, 5).reverse();
  const data = [...up, ...down];
  if (!data.length) return chartMsg(box, 'No change against the same point last quarter yet.');
  const fmt = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + (isR ? fmtNum(Math.abs(v), 0) : fmtNum(Math.abs(v), Math.abs(v) >= 10 ? 1 : 2));
  const W = Math.max(320, box.clientWidth), row = 30, barH = 12;
  const longest = d3.max(data, (d) => secShort(d.sector).length) || 10, labW = Math.min(Math.round(longest * 7.2), 230);
  const plotW = Math.min(W - labW - 24, 760), x0 = Math.round((W - (labW + 12 + plotW)) / 2), m = { t: 8, l: x0 + labW + 12 };
  const H = m.t + data.length * row + (down.length && up.length ? 10 : 0) + 8;
  const lo = Math.min(0, d3.min(data, (d) => d.chg)), hi = Math.max(0, d3.max(data, (d) => d.chg));
  const x = d3.scaleLinear().domain([lo, hi]).range([m.l + 44, m.l + plotW - 44]);
  const yOf = (i) => m.t + i * row + (down.length && i >= up.length ? 10 : 0);
  const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img')
    .attr('aria-label', 'Change in ' + (isR ? 'rounds' : 'disclosed US$ bn') + ' by sector against the same point last quarter: ' + data.map((d) => d.sector + ' ' + fmt(d.chg)).join(', '));
  svg.append('line').attr('class', 'aft-seczero').attr('x1', x(0)).attr('x2', x(0)).attr('y1', 2).attr('y2', H - 4);
  const tip = document.createElement('div'); tip.className = 'aft-tip'; tip.hidden = true;
  const g = svg.append('g').selectAll('g').data(data).join('g').attr('class', 'aft-secrow').attr('transform', (d, i) => `translate(0,${yOf(i)})`);
  g.append('rect').attr('class', 'aft-sechit').attr('x', x0).attr('y', 0).attr('width', labW + 12 + plotW).attr('height', row);
  g.append('text').attr('class', 'aft-seclab').attr('x', x0 + labW).attr('y', row / 2).attr('dy', '0.32em').attr('text-anchor', 'end').text((d) => secShort(d.sector));
  g.append('rect').attr('class', (d) => 'aft-secbar' + (d.chg > 0 ? ' aft-sectop' : ' aft-secdown')).attr('y', (row - barH) / 2).attr('height', barH).attr('rx', barH / 2)
    .attr('x', (d) => Math.min(x(0), x(d.chg))).attr('width', (d) => Math.max(barH, Math.abs(x(d.chg) - x(0))));
  g.append('text').attr('class', 'aft-secval').attr('y', row / 2).attr('dy', '0.32em')
    .attr('x', (d) => (d.chg > 0 ? x(d.chg) + 8 : x(d.chg) - 8)).attr('text-anchor', (d) => (d.chg > 0 ? 'start' : 'end')).text((d) => fmt(d.chg));
  const same = s.data[0] && s.data[0].same_to ? ' (to ' + fmtDay(s.data[0].same_to) + ')' : '';
  g.on('pointermove', (event, d) => showTip(box, tip, event, d.sector, [
      (isR ? fmtNum(d.cur_rounds, 0) + ' rounds' : 'US$' + fmtNum(d.cur_usd_bn, 2) + 'bn') + ' this quarter so far',
      (isR ? fmtNum(d.same_rounds, 0) + ' rounds' : 'US$' + fmtNum(d.same_usd_bn, 2) + 'bn') + ' at the same point last quarter' + same,
      'Select to list its startups']))
    .on('pointerleave', () => { tip.hidden = true; })
    .on('click', (event, d) => openSector(d.sector)).style('cursor', 'pointer');
  box.replaceChildren(svg.node(), tip);
});
document.querySelectorAll('.aft-toggle').forEach((btn) => btn.addEventListener('click', () => {
  sectorMetric = btn.dataset.metric;
  document.querySelectorAll('.aft-toggle').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
  dash.draw('sector_chart');
}));

// ---------- explorer state
const state = { basket: '', day: '', q: '', sector: '', quarter: '', limit: 50, india: false, panelSector: '', company: '', cards: 12 };
const redrawExplorer = () => { dash.draw('x_rows'); dash.draw('x_count'); dash.draw('f_sector'); dash.draw('f_quarter'); };
const filtered = () => {
  const a = dash.data('all_rounds');
  if (a.status !== 'ok' || !a.data) return null;
  const q = state.q.trim().toLowerCase();
  return a.data.filter((r) => (!state.basket || r.track === state.basket) && (!state.sector || r.sector === state.sector) && (!state.quarter || r.quarter === state.quarter) && (!state.india || r.india)
    && (!q || (r.company + ' ' + r.lead + ' ' + r.investors + ' ' + r.desc + ' ' + r.hq + ' ' + r.round).toLowerCase().includes(q)));
};

// ---------- sector ranking table
dash.draw('rank_rows', (tbody) => {
  const s = dash.data('sector_rank');
  if (s.status === 'error') return failRow(tbody, 7, 'This table could not be loaded.');
  if (s.status !== 'ok' || !s.data) return tbody.replaceChildren();
  tbody.replaceChildren(...s.data.map((r) => {
    const tr = document.createElement('tr'); tr.dataset.key = encodeURIComponent(r.sector); tr.className = 'aft-click'; tr.tabIndex = 0;
    td(tr, r.rank, 'aft-num'); td(tr, r.sector, 'aft-co'); td(tr, fmtNum(r.cur_rounds, 0), 'aft-num'); td(tr, fmtNum(r.cur_usd_bn, 2), 'aft-num');
    td(tr, fmtNum(r.cur_big, 0), 'aft-num'); td(tr, fmtNum(r.prev_rounds, 0), 'aft-num'); td(tr, fmtNum(r.prev_usd_bn, 2), 'aft-num');
    const pick = () => openSector(r.sector);
    tr.addEventListener('click', pick); tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') pick(); });
    return tr;
  }));
});

// ---------- infrastructure & horizontal basket
dash.draw('infra_rows', (tbody) => {
  const s = dash.data('infra_rank');
  if (s.status === 'error') return failRow(tbody, 7, 'This table could not be loaded.');
  if (s.status !== 'ok' || !s.data) return tbody.replaceChildren();
  tbody.replaceChildren(...s.data.map((r) => {
    const tr = document.createElement('tr'); tr.dataset.key = encodeURIComponent(r.sector); tr.className = 'aft-click'; tr.tabIndex = 0;
    td(tr, r.rank, 'aft-num'); td(tr, r.sector, 'aft-co'); td(tr, fmtNum(r.cur_rounds, 0), 'aft-num'); td(tr, fmtNum(r.cur_usd_bn, 2), 'aft-num');
    td(tr, fmtNum(r.cur_big, 0), 'aft-num'); td(tr, fmtNum(r.prev_rounds, 0), 'aft-num'); td(tr, fmtNum(r.prev_usd_bn, 2), 'aft-num');
    const pick = () => openSector(r.sector);
    tr.addEventListener('click', pick); tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') pick(); });
    return tr;
  }));
});
dash.draw('infra_total', (tfoot) => {
  const s = dash.data('infra_rank'); if (s.status !== 'ok' || !s.data || !s.data.length) return tfoot.replaceChildren();
  const sum = (f) => s.data.reduce((t, r) => t + (r[f] || 0), 0);
  const tr = document.createElement('tr'); tr.className = 'aft-totrow';
  const c0 = document.createElement('td'); tr.appendChild(c0); td(tr, 'Total'); td(tr, fmtNum(sum('cur_rounds'), 0), 'aft-num'); td(tr, fmtNum(sum('cur_usd_bn'), 2), 'aft-num');
  td(tr, fmtNum(sum('cur_big'), 0), 'aft-num'); td(tr, fmtNum(sum('prev_rounds'), 0), 'aft-num'); td(tr, fmtNum(sum('prev_usd_bn'), 2), 'aft-num');
  tfoot.replaceChildren(tr);
});
let infraMetric = 'cur_usd_bn';
dash.draw('infra_chart', (box) => {
  const s = dash.data('infra_rank'); clearSkel(box, s.status);
  if (s.status === 'error') return chartMsg(box, 'This chart could not be loaded.');
  if (s.status !== 'ok' || !s.data || !s.data.length) return box.replaceChildren();
  // a fan of wedges around a centre disc, biggest first at twelve o'clock, going clockwise (the radial style Shivam picked from Entrackr)
  const isUsd = infraMetric === 'cur_usd_bn';
  const data = [...s.data].sort((a, b) => b[infraMetric] - a[infraMetric]);
  const W = Math.max(300, box.clientWidth);
  const span = Math.PI * 1.5, step = span / data.length, gap = 0.012;
  const cx = Math.round(W * 0.42), rMax = Math.max(110, Math.min(cx - 90, W - cx - 110, 260)), r0 = Math.round(rMax * 0.3);
  const max = d3.max(data, (d) => d[infraMetric]) || 1;
  const rs = d3.scaleSqrt().domain([0, max]).range([r0 + 14, rMax]);
  // height and centre follow from the wedges themselves (plus room for labels), so there is no empty band above or below
  let yMin = -r0 - 6, yMax = r0 + 6;
  data.forEach((d, i) => { const ro = rs(d[infraMetric]); for (let k = 0; k <= 6; k++) { const ang = i * step + (k / 6) * step; const c = -Math.cos(ang); const extra = c > 0.3 ? 34 : 16; yMin = Math.min(yMin, c * ro - (c < 0 ? extra : 0)); yMax = Math.max(yMax, c * ro + (c > 0 ? extra : 0)); } });
  const cy = Math.round(-yMin + 4), H = Math.round(yMax - yMin + 8);
  const fmtV = (d) => (isUsd ? fmtNum(d.cur_usd_bn, d.cur_usd_bn >= 10 ? 1 : 2) : fmtNum(d.cur_rounds, 0));
  const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img')
    .attr('aria-label', 'Radial bar chart of infrastructure and horizontal sectors this quarter by ' + (isUsd ? 'disclosed funding in US$ bn' : 'number of rounds') + ': ' + data.map((d) => d.sector + ' ' + fmtV(d)).join(', '));
  const g0 = svg.append('g').attr('transform', `translate(${cx},${cy})`);
  const arc = d3.arc().innerRadius(r0).padAngle(gap).padRadius(r0);
  const tip = document.createElement('div'); tip.className = 'aft-tip'; tip.hidden = true;
  const seg = g0.selectAll('g').data(data).join('g').attr('class', (d, i) => 'aft-fan' + (i === 0 ? ' top' : ''));
  seg.append('path').attr('d', (d, i) => arc({ startAngle: i * step, endAngle: (i + 1) * step, outerRadius: rs(d[infraMetric]) }));
  // value inside the wedge when it has room, else just past its tip
  seg.each(function (d, i) {
    const g = d3.select(this), mid = (i + 0.5) * step, ro = rs(d[infraMetric]);
    const room = (ro - r0) > 34 && ro * step > 34;
    const rv = room ? (r0 + ro) / 2 + (i === 0 ? (ro - r0) * 0.12 : 0) : ro + 14;
    const fs = i === 0 ? Math.max(22, Math.min(46, (ro - r0) * 0.3)) : room ? Math.max(13, Math.min(22, (ro - r0) * 0.28)) : 12;
    if (room) g.append('text').attr('class', 'aft-fanv' + (room ? ' in' : '')).attr('x', Math.sin(mid) * rv).attr('y', -Math.cos(mid) * rv).attr('dy', '0.35em').attr('text-anchor', 'middle').style('font-size', fs + 'px').text(fmtV(d));
    // name: outside the wedge, on the side it points to
    const rl = ro + 10, lx = Math.sin(mid) * rl, ly = -Math.cos(mid) * rl;
    const anchor = Math.sin(mid) > 0.25 ? 'start' : Math.sin(mid) < -0.25 ? 'end' : 'middle';
    const words = secShort(d.sector).split(' '); const lines = []; let cur = '';
    for (const w of words) { if ((cur + ' ' + w).trim().length > 16 && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
    lines.push(cur);
    const t = g.append('text').attr('class', 'aft-fanl').attr('x', lx).attr('y', ly - (lines.length - 1) * 6).attr('text-anchor', anchor);
    if (!room) lines.unshift('\u0000' + fmtV(d));
    t.attr('y', ly - (lines.length - 1) * 6);
    lines.forEach((ln, j) => { const sp = t.append('tspan').attr('x', lx).attr('dy', j ? '1.1em' : '0.35em'); if (ln[0] === '\u0000') sp.attr('class', 'aft-fanlv').text(ln.slice(1)); else sp.text(ln); });
  });
  seg.on('pointermove', (event, d) => showTip(box, tip, event, d.sector, [fmtNum(d.cur_rounds, 0) + ' rounds this quarter', 'US$' + fmtNum(d.cur_usd_bn, 2) + 'bn disclosed', fmtNum(d.prev_rounds, 0) + ' rounds previous quarter']))
    .on('pointerleave', () => { tip.hidden = true; })
    .on('click', (event, d) => openSector(d.sector));
  g0.append('circle').attr('r', r0 - 4).attr('class', 'aft-fanhub');
  const tot = d3.sum(data, (d) => d[infraMetric]);
  g0.append('text').attr('class', 'aft-fanhubv').attr('y', -4).attr('text-anchor', 'middle').text(isUsd ? 'US$' + fmtNum(tot, 1) + 'bn' : fmtNum(tot, 0));
  g0.append('text').attr('class', 'aft-fanhubl').attr('y', 14).attr('text-anchor', 'middle').text(isUsd ? 'disclosed' : 'rounds');
  box.replaceChildren(svg.node(), tip);
});
document.querySelectorAll('.aft-itoggle').forEach((btn) => btn.addEventListener('click', () => {
  infraMetric = btn.dataset.metric;
  document.querySelectorAll('.aft-itoggle').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
  dash.draw('infra_chart');
}));

// ---------- explorer
dash.draw('f_sector', (sel) => {
  const a = dash.data('all_rounds');
  const names = a.status === 'ok' && a.data ? [...new Set(a.data.filter((r) => !state.basket || r.track === state.basket).map((r) => r.sector))].sort() : [];
  sel.replaceChildren(new Option('All sectors', ''), ...names.map((n) => new Option(n, n)));
  sel.value = state.sector;
  sel.onchange = () => { state.sector = sel.value; state.limit = 50; dash.draw('x_rows'); dash.draw('x_count'); };
});
dash.draw('f_quarter', (sel) => {
  const a = dash.data('all_rounds');
  const names = a.status === 'ok' && a.data ? [...new Set(a.data.map((r) => r.quarter))].filter((q) => q !== 'n/d').sort((x, y) => (y.slice(5) + y[1]).localeCompare(x.slice(5) + x[1])) : [];
  sel.replaceChildren(new Option('All quarters', ''), ...names.map((n) => new Option(n, n)));
  sel.value = state.quarter;
  sel.onchange = () => { state.quarter = sel.value; state.limit = 50; dash.draw('x_rows'); dash.draw('x_count'); };
});
dash.draw('x_count', (el) => { const f = filtered(); el.textContent = f ? fmtNum(f.length, 0) : '—'; });
dash.draw('x_rows', (tbody) => {
  const a = dash.data('all_rounds');
  if (a.status === 'error') return failRow(tbody, 9, 'This table could not be loaded.');
  const f = filtered();
  if (!f) return tbody.replaceChildren();
  if (!f.length) { const tr = document.createElement('tr'); const c = document.createElement('td'); c.colSpan = 9; c.className = 'aft-empty'; c.textContent = 'No rounds match these filters. Press Reset to see every round'; tr.appendChild(c); return tbody.replaceChildren(tr); }
  const by = state.sort || 'date';
  const num = (v) => (v == null ? -1 : v);
  const rows = by === 'date' ? f : [...f].sort((x, y) => (by === 'company' ? String(x.company).localeCompare(String(y.company)) : num(y[by]) - num(x[by])) || (y.date || '').localeCompare(x.date || ''));
  tbody.replaceChildren(...rows.map((r) => {
    const tr = document.createElement('tr'); tr.dataset.key = r.id;
    td(tr, r.date ? fmtDay(r.date) : 'n/d', 'aft-nowrap aft-xdate');
    const co = coCell(tr, r.company); co.classList.add('aft-xco');
    if (r.desc) { const d = document.createElement('div'); d.className = 'aft-xdesc'; d.textContent = r.desc; d.title = r.desc; co.appendChild(d); }
    td(tr, r.hq, 'aft-xhq');
    const sc = td(tr, r.sector, 'aft-xsec');
    const chip = document.createElement('span'); chip.className = 'aft-xbasket'; chip.textContent = r.track === 'Horizontal' ? 'Infrastructure' : 'Sector'; sc.appendChild(document.createElement('br')); sc.appendChild(chip);
    const rc = td(tr, r.round);
    if (r.stage && r.stage !== 'Unlabelled' && r.stage !== r.round) { const s = document.createElement('div'); s.className = 'aft-xsub'; s.textContent = r.stage; rc.appendChild(s); }
    const numCell = (text) => { const c = td(tr, text, 'aft-num'); if (/^not disclosed\b/i.test(c.textContent)) { if (c.textContent.length > 13) c.title = c.textContent; c.textContent = 'Not disclosed'; c.classList.add('aft-xnd'); return c; } if (c.textContent.length > 18) { const t = c.textContent; c.textContent = ''; const d = document.createElement('div'); d.className = 'aft-xclamp'; d.textContent = t; d.title = t; c.appendChild(d); } return c; };
    const sc2 = numCell(sizeText(r)); if (r.size == null && r.size_min_text) sc2.title = r.size_min_text; numCell(valText(r)); numCell(r.total != null ? fmtNum(r.total, r.total % 1 ? 1 : 0) : 'Not disclosed');
    const inv = document.createElement('td'); inv.className = 'aft-xinv';
    const lead = leadClean(r.lead);
    const invs = invClean(r.investors);
    const all = invs || lead || '';
    if (!all) inv.textContent = 'Not disclosed';
    else {
      // bold line: the lead(s), or the first investor when no lead is known; the grey line lists everyone else once
      const key = (x) => String(x).replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
      const head = (lead ? ND(lead).split(/[,;]/) : [ND(all.split(/[,;]/)[0])]).map((x) => x.replace(/\s*\([^)]*\)/g, '').trim()).filter(Boolean);
      const seen = new Set(head.map(key));
      const b = document.createElement('div'); b.className = 'aft-xlead'; b.textContent = head.join('; '); b.title = head.join('; '); inv.appendChild(b);
      const rest = [];
      for (const x of invs.split(/[,;]/).map((y) => y.trim()).filter(Boolean)) { const k = key(x); if (!k || seen.has(k)) continue; seen.add(k); rest.push(x); }
      if (rest.length) { const o = document.createElement('div'); o.className = 'aft-xsub aft-xmore'; o.textContent = rest.join(', '); o.title = rest.join(', '); inv.appendChild(o); }
    }
    tr.appendChild(inv);
    return tr;
  }));
  document.querySelectorAll('#x-more').forEach((b) => { b.hidden = true; });
});
document.querySelectorAll('#f-sort').forEach((s) => s.addEventListener('change', () => { state.sort = s.value; dash.draw('x_rows'); document.querySelectorAll('.aft-xbox').forEach((b) => { b.scrollTop = 0; }); }));
let searchTimer = null;
document.querySelectorAll('#f-search').forEach((inp) => inp.addEventListener('input', () => {
  clearTimeout(searchTimer); searchTimer = setTimeout(() => { state.q = inp.value; state.limit = 50; dash.draw('x_rows'); dash.draw('x_count'); }, 200);
}));
document.querySelectorAll('#f-reset').forEach((b) => b.addEventListener('click', () => {
  state.q = ''; state.sector = ''; state.basket = ''; state.quarter = ''; state.limit = 50; state.india = false; state.sort = 'date'; document.querySelectorAll('#f-sort').forEach((s) => { s.value = 'date'; });
  document.querySelectorAll('#f-basket').forEach((s) => { s.value = ''; });
  document.querySelectorAll('#f-india').forEach((x) => x.setAttribute('aria-pressed', 'false'));
  document.querySelectorAll('#f-search').forEach((i) => { i.value = ''; });
  redrawExplorer();
}));
document.querySelectorAll('#x-more').forEach((b) => b.addEventListener('click', () => { state.limit += 50; dash.draw('x_rows'); }));

document.querySelectorAll('#f-basket').forEach((s) => s.addEventListener('change', () => { state.basket = s.value; state.sector = ''; state.limit = 50; redrawExplorer(); }));

// ---------- log and verification queue
dash.draw('log_list', (ul) => {
  const l = dash.data('runlog');
  const li = (title, text) => { const e = document.createElement('li'); const b = document.createElement('b'); b.textContent = title; const s = document.createElement('span'); s.textContent = text; e.append(b, s); return e; };
  if (l.status === 'error') return ul.replaceChildren(li('Could not load', 'The update log failed to load.'));
  if (l.status !== 'ok') return ul.replaceChildren();
  const rows = [...(l.data || [])].sort((a, b) => String(b.date || b.id).localeCompare(String(a.date || a.id))).slice(0, 30);
  if (!rows.length) return ul.replaceChildren(li('No updates yet', 'The first daily run will appear here.'));
  ul.replaceChildren(...rows.map((r) => li(fmtDay(String(r.date || r.id)) + ' — ' + fmtNum(Number(r.added) || 0, 0) + ' rounds added' + (typeof r.added_usd === 'number' ? ', US$' + fmtNum(r.added_usd, 0) + 'mn' : ''), String(r.headline || ''))));
});
dash.draw('verify_rows', (tbody) => {
  const v = dash.data('verify');
  if (v.status === 'error') return failRow(tbody, 4, 'This list could not be loaded.');
  if (v.status !== 'ok' || !v.data) return tbody.replaceChildren();
  const rows = [...v.data].sort((a, b) => String(b.added || '').localeCompare(String(a.added || '')) || String(a.company).localeCompare(String(b.company)));
  tbody.replaceChildren(...rows.map((r) => {
    const tr = document.createElement('tr'); tr.dataset.key = r.id;
    td(tr, r.company, 'aft-co'); td(tr, (r.date_text ? r.date_text + ', ' : '') + (r.round || 'n/d')); td(tr, r.size_text); td(tr, r.need, 'aft-wide');
    return tr;
  }));
});


// ====================================================================
// v2 additions: theme, digest, sparklines, deal cards, sector panel,
// cuts of the quarter, company page, CSV download
// ====================================================================

// ---------- theme (auto / light / dark); remembered per browser when storage is available
const applyTheme = (t) => {
  const root = document.documentElement;
  root.classList.toggle('aft-light', t === 'light'); root.classList.toggle('aft-dark', t === 'dark');
  document.querySelectorAll('.aft-themebtn').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.theme === t)));
};
let savedTheme = 'auto';
try { savedTheme = window.localStorage.getItem('aft-theme') || 'auto'; } catch (e) { savedTheme = 'auto'; }
applyTheme(savedTheme);
document.querySelectorAll('.aft-themebtn').forEach((b) => b.addEventListener('click', () => {
  applyTheme(b.dataset.theme);
  try { window.localStorage.setItem('aft-theme', b.dataset.theme); } catch (e) { /* storage not available: theme lasts for this visit */ }
}));

// ---------- calcs
dash.calc('cuts', {
  title: 'Cuts of the current quarter',
  description: 'Counted rounds of the current calendar quarter grouped four ways: by country, by stage, by round-size band and by lead investor (names split out of the lead-investor text; rows with no named lead are skipped). Each row has the number of rounds and the sum of disclosed sizes in US$ bn. A fifth group, "india", holds the India-linked total.',
  inputs: ['all_rounds', 'kpis'],
  fn: (rounds, kpiRows) => {
    const k = (kpiRows || [])[0];
    if (!k) return [];
    const cur = (rounds || []).filter((r) => r.quarter === k.cur_q);
    const groups = { country: new Map(), stage: new Map(), band: new Map(), investor: new Map(), india: new Map() };
    const add = (dim, key, r) => { const o = groups[dim].get(key) || { dim, key, rounds: 0, usd: 0 }; o.rounds++; o.usd += r.size || 0; groups[dim].set(key, o); };
    const band = (v) => (v == null ? 'Size not disclosed' : v >= 1000 ? 'US$1bn and above' : v >= 100 ? 'US$100mn to 1bn' : v >= 50 ? 'US$50mn to 100mn' : v >= 10 ? 'US$10mn to 50mn' : 'Under US$10mn');
    const stageName = { Early: 'Early (pre-seed to Series A)', Later: 'Later (Series B and up)', Unlabelled: 'No series named' };
    for (const r of cur) {
      const hq = String(r.hq || ''); const c = r.country && r.country !== 'n/d' ? r.country : (hq && hq !== 'n/d' ? hq.split('(')[0].split('/')[0].trim() : 'Not stated');
      add('country', c || 'Not stated', r); add('stage', stageName[r.stage] || 'No series named', r); add('band', band(r.size), r);
      if (r.india) add('india', 'India', r);
      const names = String(r.lead || '').replace(/\([^)]*\)/g, ' ').split(/,|;|&| and /).map((x) => investorName(x, r.company))
        .filter((x) => x.length > 1 && x.length < 40 && !/^(n\/d|no |none|see |undisclosed|others?|not |debt |managed by|gp at|consortium)/i.test(x) && !/lead|investor|named|debt/i.test(x) && !/^(india|technology|angels)$/i.test(x));
      for (const n of new Set(names)) add('investor', n, r);
    }
    const out = [];
    for (const dim of Object.keys(groups)) for (const o of groups[dim].values()) out.push({ dim: o.dim, key: o.key, rounds: o.rounds, usd_bn: Math.round(o.usd / 10) / 100 });
    return out.sort((a, b) => a.dim.localeCompare(b.dim) || b.rounds - a.rounds || b.usd_bn - a.usd_bn);
  },
});

dash.calc('company_rounds', {
  title: 'Every tracked round, by company',
  description: 'All rounds on file for each company, including an earlier round in the same quarter that the headline counts leave out. Base file plus daily additions; a daily row replaces a base row with the same id.',
  inputs: ['rounds_base', 'rounds_new'],
  fn: (baseRows, newRows) => {
    const byId = mergeRounds(baseRows, newRows);
    return [...byId.values()].map((r) => ({
      id: r.id, company: r.company, date: r.date || null, round: roundLabel(r.round), history: histList(r.history), size: typeof r.size === 'number' ? r.size : null, size_text: r.size_text || '',
      val: typeof r.val === 'number' ? r.val : null, val_text: r.val_text || '', lead: r.lead || 'n/d', desc: r.desc || '', hq: r.hq || 'n/d', sector: r.sector || '',
      total: typeof r.total === 'number' ? r.total : null, src: r.src || '', url: r.url || '', investors: invClean(r.investors),
    })).sort((a, b) => String(a.company).localeCompare(String(b.company)) || (b.date || '').localeCompare(a.date || ''));
  },
});

// ---------- digest line

// ---------- sparklines (last 16 weeks)
const spark = (name, field) => dash.draw(name, (box) => {
  const w = dash.data('weekly');
  if (w.status !== 'ok' || !w.data || w.data.length < 2) return box.replaceChildren();
  const data = w.data.slice(-16), W = 160, H = 34;
  const x = d3.scaleLinear().domain([0, data.length - 1]).range([2, W - 4]);
  const y = d3.scaleLinear().domain([0, d3.max(data, (d) => d[field]) || 1]).range([H - 3, 4]);
  const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('preserveAspectRatio', 'none').attr('role', 'img')
    .attr('aria-label', 'Trend over the last ' + data.length + ' weeks');
  svg.append('path').attr('class', 'aft-sparkarea').attr('d', d3.area().x((d, i) => x(i)).y0(H - 3).y1((d) => y(d[field]))(data));
  svg.append('path').attr('class', 'aft-sparkline').attr('d', d3.line().x((d, i) => x(i)).y((d) => y(d[field]))(data));
  svg.append('circle').attr('class', 'aft-sparkdot').attr('r', 2.5).attr('cx', x(data.length - 1)).attr('cy', y(data[data.length - 1][field]));
  box.replaceChildren(svg.node());
});


// ---------- company links and deal cards
const openCompany = (name) => {
  state.company = name;
  document.querySelectorAll('#company-panel').forEach((p) => { p.hidden = false; });
  dash.draw('co_title'); dash.draw('co_meta'); dash.draw('co_hist'); dash.draw('co_rows');
  document.querySelectorAll('#company-panel').forEach((p) => p.scrollIntoView({ behavior: 'smooth', block: 'start' }));
};
const coButton = (name) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'aft-colink'; b.textContent = name; b.addEventListener('click', () => openCompany(name)); return b; };
function coCell(tr, name) { const c = document.createElement('td'); c.className = 'aft-co'; c.appendChild(coButton(name)); tr.appendChild(c); return c; }
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = ND(text); return e; };
const moneyText = (r) => (r.size != null ? 'US$' + (r.size >= 1000 ? fmtNum(r.size / 1000, 2) + 'bn' : fmtNum(r.size, r.size % 1 ? 1 : 0) + 'mn') : (r.size_min != null ? '>US$' + fmtNum(r.size_min, r.size_min % 1 ? 1 : 0) + 'mn' : 'Size not disclosed'));
const dealCard = (r) => {
  const card = el('article', 'aft-deal'); card.dataset.key = r.id;
  const top = el('div', 'aft-dealtop'); top.appendChild(coButton(r.company));
  if (r.is_new) top.appendChild(el('span', 'aft-tag', 'New'));
  top.appendChild(el('span', 'aft-dealdate', fmtDay(r.date)));
  const amt = el('div', 'aft-dealamt', moneyText(r));
  const meta = el('div', 'aft-dealmeta', [r.round && r.round !== 'n/d' ? r.round : 'Round n/d', r.val != null ? 'US$' + fmtNum(r.val, 2) + 'bn valuation' : null].filter(Boolean).join(' · '));
  const chip = el('span', 'aft-chip', r.sector);
  const desc = el('p', 'aft-dealdesc', r.desc || 'No description in the source.');
  const foot = el('div', 'aft-dealfoot'); foot.appendChild(el('span', 'aft-deallead', leadClean(r.lead) ? 'Lead: ' + leadClean(r.lead) : (invClean(r.investors) ? 'Investors: ' + invClean(r.investors).split(';').slice(0, 2).map((x) => x.trim()).join(', ') + (invClean(r.investors).split(';').length > 2 ? ' and others' : '') : 'Investors: Not disclosed')));
  if (/^https?:\/\//.test(r.url || '')) { const a = el('a', 'aft-src', 'Source'); a.href = r.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.title = r.src || ''; foot.appendChild(a); }
  card.append(top, amt, meta, chip, desc, foot);
  return card;
};
const weekStat = (f) => (n) => { const w = dash.data('week_stats'); if (w.status !== 'ok' || !w.data || !w.data[0]) { n.textContent = '—'; return; } n.textContent = f(w.data[0]); };
dash.draw('w_rounds', weekStat((w) => fmtNum(w.rounds, 0)));
dash.draw('w_usd', weekStat((w) => fmtNum(w.usd_bn, 2)));
dash.draw('w_sector', weekStat((w) => w.top_sector));
dash.draw('w_sector_n', weekStat((w) => fmtNum(w.top_sector_rounds, 0)));
// Weekly line chart of rounds announced; the period buttons change how many weeks are shown.
let lineWeeks = 0;
dash.draw('week_line', (box) => {
  const w = dash.data('weekly'); clearSkel(box, w.status);
  if (w.status === 'error') return chartMsg(box, 'This chart could not be loaded.');
  if (w.status !== 'ok' || !w.data || !w.data.length) return box.replaceChildren();
  const all = w.data.filter((d) => d.week >= '2026-06-29'); const data = lineWeeks ? all.slice(-lineWeeks) : all;
  const W = Math.max(260, box.clientWidth), H = 260, m = { t: 16, r: 18, b: 28, l: 40 };
  const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img').attr('aria-label', 'Line chart of funding rounds announced each week');
  const x = d3.scalePoint().domain(data.map((d) => d.week)).range([m.l, W - m.r]).padding(0.3);
  const y = d3.scaleLinear().domain([0, d3.max(data, (d) => d.rounds) || 1]).nice().range([H - m.b, m.t]);
  svg.append('g').attr('class', 'aft-axis aft-gridline').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)));
  const every = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor((W - m.l) / 70)))); const monthFmt = d3.utcFormat('%-d %b');
  svg.append('g').attr('class', 'aft-axis').attr('transform', `translate(0,${H - m.b})`)
    .call(d3.axisBottom(x).tickValues(data.filter((d, i) => (data.length - 1 - i) % every === 0).map((d) => d.week)).tickFormat((d) => monthFmt(new Date(TS(d)))).tickSizeOuter(0));
  svg.append('path').datum(data).attr('class', 'aft-linepath').attr('d', d3.line().x((d) => x(d.week)).y((d) => y(d.rounds)));
  const tip = document.createElement('div'); tip.className = 'aft-tip'; tip.hidden = true;
  svg.append('g').selectAll('circle.aft-linedot').data(data).join('circle').attr('class', 'aft-linedot').attr('cx', (d) => x(d.week)).attr('cy', (d) => y(d.rounds)).attr('r', 4);
  svg.append('g').selectAll('circle.aft-linehit').data(data).join('circle').attr('class', 'aft-linehit').attr('cx', (d) => x(d.week)).attr('cy', (d) => y(d.rounds)).attr('r', 14)
    .on('pointermove', (event, d) => showTip(box, tip, event, 'Week of ' + fmtDay(d.week), [fmtNum(d.rounds, 0) + ' rounds announced', 'US$' + fmtNum(d.usd_bn, 2) + 'bn disclosed']))
    .on('pointerleave', () => { tip.hidden = true; });
  const last = data[data.length - 1];
  // put the note on the side of the dot the line does not run to: below when the line comes down into the last point, above when it comes up
  const prevPt = data[data.length - 2]; let below = prevPt ? prevPt.rounds >= last.rounds : false;
  if (below && y(last.rounds) + 22 > H - m.b) below = false; if (!below && y(last.rounds) - 14 < m.t) below = true;
  svg.append('text').attr('class', 'aft-val aft-linenote').attr('x', x(last.week) - 6).attr('y', y(last.rounds) + (below ? 20 : -12)).attr('text-anchor', 'end').text(fmtNum(last.rounds, 0) + (last.complete ? ' (week of ' + monthFmt(new Date(TS(last.week))) + ')' : ' (week so far, to ' + monthFmt(new Date(TS(last.data_to))) + ')'));
  box.replaceChildren(svg.node(), tip);
});
document.querySelectorAll('.aft-rangebtn').forEach((b) => b.addEventListener('click', () => {
  lineWeeks = Number(b.dataset.weeks) || 0;
  document.querySelectorAll('.aft-rangebtn').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  dash.draw('week_line');
}));
// the strip shows 7 days; the arrows move it a week at a time, back to the first tracked round and forward to the latest update
const dayView = { shift: 0, dir: 0 };
const weekDays = () => {
  const a = dash.data('all_rounds'), w = dash.data('week_stats');
  if (a.status !== 'ok' || !a.data || w.status !== 'ok' || !w.data || !w.data[0]) return null;
  const days = []; const end = TS(w.data[0].win_to) - dayView.shift * 7 * 86400000;
  for (let i = 0; i < 7; i += 1) { const d = new Date(end - i * 86400000).toISOString().slice(0, 10); const rows = a.data.filter((r) => r.date === d).sort((x, y) => (y.size || 0) - (x.size || 0)); days.push({ date: d, rows, usd: rows.reduce((t, r) => t + (r.size || 0), 0), sized: rows.filter((r) => r.size != null).length, floor: rows.reduce((t, r) => t + (r.size == null && r.size_min != null ? r.size_min : 0), 0) }); }
  return days;
};
const firstDay = () => { const a = dash.data('all_rounds'); if (a.status !== 'ok' || !a.data || !a.data.length) return null; return a.data.reduce((m, r) => (r.date && r.date < m ? r.date : m), '9999'); };
const moveDays = (step) => {
  const days = weekDays(); const first = firstDay(); if (!days) return;
  if (step > 0 && first && days[6].date <= first) return;
  if (step < 0 && dayView.shift === 0) return;
  dayView.shift += step; dayView.dir = step; state.day = ''; showDay();
};
document.querySelectorAll('[data-days-move]').forEach((b) => b.addEventListener('click', () => moveDays(Number(b.dataset.daysMove))));
const fmtWeekday = d3.utcFormat('%a');
const usdShort = (v) => (v >= 1000 ? fmtNum(v / 1000, 2) + 'bn' : fmtNum(v < 10 ? Math.round(v * 10) / 10 : Math.round(v), v < 10 && v % 1 ? 1 : 0) + 'mn');
// disclosed sizes add up; a day whose rounds only gave a yuan range shows the lower bound with ">", and "+" marks a total that leaves some out
const dayMoney = (d) => {
  if (d.sized) return 'US$' + usdShort(d.usd) + (d.sized < d.rows.length ? '+' : '');
  if (d.floor > 0) return '>US$' + usdShort(d.floor);
  return 'size not disclosed';
};
const showDay = () => {
  document.querySelectorAll('#day-panel').forEach((p) => { p.hidden = !state.day; });
  dash.draw('week_days'); dash.draw('days_range'); if (state.day) { dash.draw('week_day_title'); dash.draw('week_rows'); }
};
dash.draw('days_range', (el) => {
  const days = weekDays(); if (!days) { el.textContent = ''; return; }
  el.textContent = (dayView.shift === 0 ? 'Latest 7 days: ' : 'Showing ') + fmtDay(days[6].date).replace(/ \d{4}$/, '') + ' to ' + fmtDay(days[0].date);
});
dash.draw('week_days', (box) => {
  const days = weekDays(); if (!days) return box.replaceChildren();
  const first = firstDay();
  document.querySelectorAll('[data-days-move="-1"]').forEach((b) => { b.disabled = dayView.shift === 0; });
  document.querySelectorAll('[data-days-move="1"]').forEach((b) => { b.disabled = !!first && days[6].date <= first; });
  box.classList.remove('aft-slide-l', 'aft-slide-r'); if (dayView.dir) { void box.offsetWidth; box.classList.add(dayView.dir > 0 ? 'aft-slide-l' : 'aft-slide-r'); dayView.dir = 0; }
  box.replaceChildren(...days.map((d) => {
    const b = el('button', 'aft-daytile'); b.type = 'button'; b.setAttribute('aria-pressed', String(d.date === state.day)); b.disabled = !d.rows.length;
    b.append(el('span', 'aft-daytop', fmtWeekday(new Date(TS(d.date))) + ' ' + fmtDay(d.date).replace(/ \d{4}$/, '')), el('span', 'aft-daynum', fmtNum(d.rows.length, 0)),
      el('span', 'aft-daysub', d.rows.length ? (d.rows.length === 1 ? 'round' : 'rounds') + ' · ' + dayMoney(d) : 'no rounds'));
    b.addEventListener('click', () => { state.day = state.day === d.date ? '' : d.date; showDay(); });
    return b;
  }));
});
dash.draw('week_day_title', (h) => { const days = weekDays(); const d = days && days.find((x) => x.date === state.day); h.textContent = d ? fmtDay(d.date) + ' · ' + d.rows.length + (d.rows.length === 1 ? ' round' : ' rounds') : '—'; });
// Lead first, then up to three more names; the full list is in the tooltip and on the company view.
const investorCell = (tr, r) => {
  const c = document.createElement('td'); c.className = 'aft-inv';
  const full = ND(invClean(r.investors) || leadClean(r.lead) || 'Not disclosed'); const parts = full.split(';').map((x) => x.trim()).filter(Boolean);
  if (parts.length <= 4) c.textContent = parts.join(' · ') || 'Not disclosed';
  else { c.textContent = parts.slice(0, 4).join(' · ') + ' '; c.appendChild(el('span', 'aft-more', '+' + (parts.length - 4) + ' more')); c.title = full; }
  tr.appendChild(c); return c;
};
dash.draw('week_rows', (tbody) => {
  const l = dash.data('all_rounds');
  if (l.status === 'error') return failRow(tbody, 6, 'This list could not be loaded.');
  const days = weekDays(); if (!days) return tbody.replaceChildren();
  const d = days.find((x) => x.date === state.day); const rows = d ? d.rows : [];
  if (!rows.length) return tbody.replaceChildren();
  tbody.replaceChildren(...rows.map((r) => {
    const tr = document.createElement('tr'); tr.dataset.key = r.id;
    const co = document.createElement('td'); co.className = 'aft-cocell'; const top = el('div', 'aft-coline'); top.appendChild(coButton(r.company));
    if (r.is_new) top.appendChild(el('span', 'aft-tag', 'New'));
    if (/^https?:/.test(r.url)) { const a = el('a', 'aft-srclink', 'source ↗'); a.href = r.url; a.target = '_blank'; a.rel = 'noopener'; a.title = r.src || 'Source'; top.appendChild(a); }
    if (r.desc) co.append(top, el('div', 'aft-cosub', r.desc)); else co.append(top); tr.appendChild(co);
    td(tr, r.sector.replace(/ \(.*\).*$/, ''), 'aft-seccell'); td(tr, r.round); const szc = td(tr, r.size != null ? fmtNum(r.size, r.size % 1 ? 1 : 0) : (floorNum(r) || (r.total != null ? 'Not disclosed (US$' + fmtNum(r.total, 0) + 'mn total)' : 'Not disclosed')), 'aft-num'); if (r.size == null && r.size_min_text) szc.title = r.size_min_text;
    td(tr, r.val != null ? fmtNum(r.val, 2) : 'Not disclosed', 'aft-num'); investorCell(tr, r);
    return tr;
  }));
});

// ---------- sector panel
function openSector(name) {
  state.panelSector = name;
  document.querySelectorAll('#sector-panel').forEach((p) => { p.hidden = false; });
  dash.draw('sec_title'); dash.draw('sec_stats'); dash.draw('sec_deals');
  document.querySelectorAll('#sector-panel').forEach((p) => p.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}
const sectorRows = () => {
  const a = dash.data('all_rounds'), k = dash.data('kpis');
  if (a.status !== 'ok' || !a.data || k.status !== 'ok' || !k.data || !k.data[0] || !state.panelSector) return null;
  const all = a.data.filter((r) => r.sector === state.panelSector);
  return { k: k.data[0], cur: all.filter((r) => r.quarter === k.data[0].cur_q), prev: all.filter((r) => r.quarter === k.data[0].prev_q) };
};
dash.draw('sec_title', (h) => { h.textContent = state.panelSector || '—'; });
dash.draw('sec_stats', (box) => {
  const s = sectorRows(); if (!s) return box.replaceChildren();
  const sum = (a) => a.reduce((t, r) => t + (r.size || 0), 0), n = (a, f) => a.filter(f).length;
  const stat = (label, value, note) => { const d = el('div', 'aft-stat'); d.append(el('div', 'aft-lab', label), el('div', 'aft-statbig', value), el('div', 'aft-note', note)); return d; };
  const diff = s.cur.length - s.prev.length;
  box.replaceChildren(
    stat('Rounds, ' + s.k.cur_q, fmtNum(s.cur.length, 0), (diff >= 0 ? '+' : '') + diff + ' against all of ' + s.k.prev_q + ' (' + s.prev.length + ')'),
    stat('Disclosed funding', 'US$' + fmtNum(sum(s.cur) / 1000, 2) + 'bn', 'US$' + fmtNum(sum(s.prev) / 1000, 2) + 'bn in ' + s.k.prev_q),
    stat('Early / later stage', n(s.cur, (r) => r.stage === 'Early') + ' / ' + n(s.cur, (r) => r.stage === 'Later'), n(s.cur, (r) => r.stage === 'Unlabelled') + ' with no series named'),
    stat('US$100mn+ rounds', fmtNum(n(s.cur, (r) => (r.size || 0) >= 100), 0), n(s.cur, (r) => (r.val || 0) >= 1) + ' at a US$1bn+ valuation'),
    stat('India-linked', fmtNum(n(s.cur, (r) => r.india), 0), 'rounds this quarter'),
  );
});
dash.draw('sec_deals', (box) => {
  const s = sectorRows(); if (!s) return box.replaceChildren();
  const top = [...s.cur].sort((a, b) => (b.size || 0) - (a.size || 0)).slice(0, 6);
  box.replaceChildren(...(top.length ? top.map(dealCard) : [el('p', 'aft-empty', 'No rounds in this sector yet this quarter.')]));
});
document.querySelectorAll('#sec-close').forEach((b) => b.addEventListener('click', () => { document.querySelectorAll('#sector-panel').forEach((p) => { p.hidden = true; }); }));
document.querySelectorAll('#sec-all').forEach((b) => b.addEventListener('click', () => {
  state.sector = state.panelSector; state.limit = 50; redrawExplorer();
  document.querySelectorAll('#explorer').forEach((e) => e.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}));

// ---------- cuts of the quarter (simple bar lists)
const cutDraw = (name, dim, limit) => dash.draw(name, (box) => {
  const c = dash.data('cuts');
  if (c.status === 'error') return box.replaceChildren(el('p', 'aft-fail', 'This breakdown could not be loaded.'));
  if (c.status !== 'ok' || !c.data) return box.replaceChildren();
  const BAND_ORDER = ['Under US$10mn', 'US$10mn to 50mn', 'US$50mn to 100mn', 'US$100mn to 1bn', 'US$1bn and above', 'Size not disclosed'];
  let rows = c.data.filter((r) => r.dim === dim);
  if (dim === 'band') rows = [...rows].sort((x, y) => BAND_ORDER.indexOf(x.key) - BAND_ORDER.indexOf(y.key));
  rows = rows.slice(0, limit); const max = Math.max(1, ...rows.map((r) => r.rounds));
  // column heads so the two figures read as rounds and disclosed US$ bn
  const head = el('div', 'aft-barrow aft-barhead'); head.append(el('div', 'aft-barlabel', ''), el('div', 'aft-bartrackh', ''), el('div', 'aft-barnum', 'Rounds'), el('div', 'aft-barusd', 'US$ bn'));
  box.replaceChildren(head, ...rows.map((r) => {
    const row = el('div', 'aft-barrow'); row.title = r.key + ': ' + r.rounds + ' rounds, US$' + fmtNum(r.usd_bn, 2) + 'bn disclosed';
    const track = el('div', 'aft-bartrack'); const fill = el('div', 'aft-barfill'); fill.style.width = Math.max(2, Math.round((r.rounds / max) * 100)) + '%'; track.appendChild(fill);
    row.append(el('div', 'aft-barlabel', r.key), track, el('div', 'aft-barnum', fmtNum(r.rounds, 0)), el('div', 'aft-barusd', r.usd_bn > 0 ? fmtNum(r.usd_bn, r.usd_bn >= 10 ? 1 : 2) : '–'));
    return row;
  }));
});
cutDraw('cut_country', 'country', 8); cutDraw('cut_stage', 'stage', 3); cutDraw('cut_band', 'band', 6); cutDraw('cut_investor', 'investor', 10);
dash.draw('cut_india', (span) => {
  const c = dash.data('cuts');
  const r = c.status === 'ok' && c.data ? c.data.find((x) => x.dim === 'india') : null;
  span.textContent = r ? 'India-linked: ' + fmtNum(r.rounds, 0) + ' rounds, US$' + fmtNum(r.usd_bn, 2) + 'bn disclosed.' : '';
});

// ---------- company page
const companyRows = () => { const c = dash.data('company_rounds'); return c.status === 'ok' && c.data && state.company ? c.data.filter((r) => r.company === state.company) : null; };
dash.draw('co_title', (h) => { h.textContent = state.company || '—'; });
dash.draw('co_meta', (p) => {
  const rows = companyRows(); if (!rows || !rows.length) { p.textContent = '—'; return; }
  const r = rows[0], tot = rows.map((x) => x.total).find((v) => v != null);
  p.textContent = [r.desc, 'HQ: ' + r.hq, r.sector, rows.length + (rows.length === 1 ? ' round on file' : ' rounds on file'), tot != null ? 'US$' + fmtNum(tot, 0) + 'mn raised to date (as reported)' : null].filter(Boolean).map(ND).join(' · ');
});
dash.draw('co_hist', (p) => {
  const rows = companyRows(); const h = rows && rows.map((x) => x.history).find((x) => x && x.length);
  p.textContent = h ? 'Earlier rounds reported by public sources: ' + h.join(' · ') : '';
});
dash.draw('co_rows', (tbody) => {
  const rows = companyRows(); if (!rows) return tbody.replaceChildren();
  tbody.replaceChildren(...rows.map((r) => {
    const tr = document.createElement('tr'); tr.dataset.key = r.id;
    td(tr, r.date ? fmtDay(r.date) : 'n/d', 'aft-nowrap'); td(tr, r.round); td(tr, r.size != null ? fmtNum(r.size, r.size % 1 ? 2 : 0) : (floorNum(r) || 'Not disclosed'), 'aft-num'); td(tr, r.val != null ? fmtNum(r.val, 2) : 'n/d', 'aft-num');
    td(tr, ND(invClean(r.investors) || leadClean(r.lead) || 'Not disclosed'), 'aft-wide'); td(tr, [r.size_text, r.val_text].filter(Boolean).join('; ') || '—', 'aft-wide'); srcCell(tr, r);
    return tr;
  }));
});
document.querySelectorAll('#co-close').forEach((b) => b.addEventListener('click', () => { document.querySelectorAll('#company-panel').forEach((p) => { p.hidden = true; }); }));

// ---------- India toggle and CSV download
document.querySelectorAll('#f-india').forEach((b) => b.addEventListener('click', () => {
  state.india = !state.india; b.setAttribute('aria-pressed', String(state.india)); state.limit = 50; dash.draw('x_rows'); dash.draw('x_count');
}));
document.querySelectorAll('#x-csv').forEach((b) => b.addEventListener('click', () => {
  const f = filtered(); if (!f || !f.length) return;
  const cols = ['date', 'quarter', 'company', 'hq', 'track', 'sector', 'round', 'stage', 'size', 'size_text', 'val', 'val_text', 'lead', 'investors', 'total', 'fin', 'desc', 'src', 'url', 'added'];
  const q = (v) => { const t = v == null ? '' : String(v); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const csv = [cols.join(','), ...f.map((r) => cols.map((c) => q(r[c])).join(','))].join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' })); a.download = 'ai_startup_funding_rounds.csv';
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}));

// ---------- website layer: ticker, scroll reveal, progress bar, active section
dash.draw('ticker', (box) => {
  const s = dash.data('latest');
  if (s.status !== 'ok' || !s.data || !s.data.length) return box.replaceChildren();
  const rows = s.data.filter((r) => r.size != null).sort((x, y) => y.size - x.size).slice(0, 14);
  if (!rows.length) return box.replaceChildren();
  const row = () => {
    const ul = document.createElement('ul'); ul.className = 'aft-tickrow';
    rows.forEach((r) => {
      const li = document.createElement('li');
      const b = document.createElement('b'); b.textContent = r.company;
      const sp = document.createElement('span'); sp.textContent = r.round || r.sector || '';
      const n = document.createElement('span'); n.className = 'aft-tickamt'; n.textContent = 'US$' + fmtNum(r.size, r.size < 10 ? 1 : 0) + 'mn';
      li.append(b, sp, n); ul.appendChild(li);
    });
    return ul;
  };
  const second = row(); second.setAttribute('aria-hidden', 'true');
  box.replaceChildren(row(), second);
});

(() => {
  const root = document.querySelector('.aft');
  if (!root) return;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // progress bar and the lit section link both follow the page's own scroll, whichever element scrolls it
  const bar = root.querySelector('.aft-progress span');
  const topbar = root.querySelector('.aft-toprow');
  const links = [...root.querySelectorAll('.aft-nav a')];
  const targets = links.map((l) => ({ link: l, el: document.getElementById(l.getAttribute('href').slice(1)) })).filter((t) => t.el);
  const findScroller = () => { for (let n = root.parentElement; n && n !== document.body; n = n.parentElement) { const o = getComputedStyle(n).overflowY; if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight + 1) return n; } return document.scrollingElement || document.documentElement; };
  let scroller = findScroller();
  let ticking = false, lit = null;
  // one pill slides under the lit link instead of each link switching on and off
  const nav = root.querySelector('.aft-nav');
  const ink = (nav && nav.querySelector('.aft-navink')) || document.createElement('span');
  const moveInk = () => {
    if (!nav) return;
    if (!lit) { ink.style.opacity = '0'; return; }
    const l = lit.link;
    ink.style.width = l.offsetWidth + 'px'; ink.style.height = l.offsetHeight + 'px';
    ink.style.transform = 'translate(' + l.offsetLeft + 'px,' + l.offsetTop + 'px)';
    ink.style.opacity = '1';
  };
  const paint = () => {
    ticking = false;
    const isDoc = scroller === document.scrollingElement || scroller === document.documentElement;
    const viewH = isDoc ? window.innerHeight : scroller.clientHeight;
    const max = scroller.scrollHeight - viewH;
    if (bar) bar.style.transform = 'scaleX(' + (max > 0 ? Math.min(1, Math.max(0, scroller.scrollTop / max)) : 0) + ')';
    // a section takes the highlight once it fills the lower 35% of the visible area under the bar
    const barB = topbar ? topbar.getBoundingClientRect().bottom : 0;
    const scrTop = isDoc ? 0 : scroller.getBoundingClientRect().top;
    const visTop = Math.max(barB, scrTop);
    const line = visTop + (viewH - (visTop - scrTop)) * 0.65;
    let cur = null;
    targets.forEach((t) => { if (!t.el.closest('[hidden]') && t.el.getBoundingClientRect().top <= line) cur = t; });
    if (max > 0 && scroller.scrollTop >= max - 4 && targets.length) cur = targets[targets.length - 1];
    if (cur !== lit) {
      links.forEach((l) => l.removeAttribute('aria-current'));
      if (cur) cur.link.setAttribute('aria-current', 'true');
      lit = cur;
      moveInk();
    }
  };
  const onScroll = (e) => {
    const t = e.target;
    if (t && t.nodeType === 1 && root.contains(t)) return; // a box inside the page, like the rounds table
    if (t && t.nodeType === 1) scroller = t; else scroller = document.scrollingElement || document.documentElement;
    if (!ticking) { ticking = true; requestAnimationFrame(paint); }
  };
  document.addEventListener('scroll', onScroll, { capture: true, passive: true });
  const nudge = () => { if (!ticking) { ticking = true; requestAnimationFrame(paint); } };
  window.addEventListener('resize', () => { scroller = findScroller(); nudge(); moveInk(); }, { passive: true });
  ['wheel', 'touchmove', 'keyup'].forEach((ev) => window.addEventListener(ev, nudge, { passive: true }));
  window.addEventListener('hashchange', () => setTimeout(nudge, 400));
  setTimeout(() => { scroller = findScroller(); nudge(); }, 1500);
  paint();
  if (!('IntersectionObserver' in window)) return;
  if (still) return;
  // sections rise into place as they come into view, once
  root.classList.add('aft-motion');
  root.querySelectorAll('.aft-grid4 > *, .aft-grid2 > *, .aft-kpis > *').forEach((el) => { el.style.setProperty('--i', String([...el.parentNode.children].indexOf(el))); });
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } });
  }, { root: document, threshold: 0, rootMargin: '0px 0px -8% 0px' });
  root.querySelectorAll(':scope > section, :scope > .aft-details').forEach((el) => io.observe(el));
})();

// ---------- website layer 2: the giant total and the sector heatmap
dash.calc('totals', {
  title: 'Everything tracked',
  description: 'All tracked rounds in both baskets since tracking began: number of rounds, distinct startups, sum of disclosed sizes in US$ bn, rounds of US$100mn or more, and the first round date.',
  inputs: ['all_rounds'],
  fn: (rounds) => {
    const rs = (rounds || []).filter((r) => r.date);
    if (!rs.length) return [];
    const usd = rs.reduce((s, r) => s + (r.size || 0), 0);
    return [{ rounds: rs.length, startups: new Set(rs.map((r) => r.company)).size, usd_bn: Math.round(usd / 10) / 100,
      mega: rs.filter((r) => (r.size || 0) >= 100).length, sectors: new Set(rs.filter((r) => r.track === 'Sector').map((r) => r.sector)).size,
      first: rs.reduce((m, r) => (r.date < m ? r.date : m), rs[0].date) }];
  },
});

dash.calc('heat', {
  title: 'Rounds by sector and week, by quarter',
  description: 'Sector-basket rounds counted by sector and by week of announcement (weeks start Monday) within each calendar quarter, for every sector in the sector basket, busiest first. Sums use disclosed sizes only.',
  inputs: ['all_rounds'],
  fn: (rounds) => {
    const rs = (rounds || []).filter((r) => r.date && r.track === 'Sector' && /^Q\d/.test(r.quarter || ''));
    if (!rs.length) return [];
    const T = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
    const wkOf = (d) => { const t = T(d); const dow = (new Date(t).getUTCDay() + 6) % 7; return new Date(t - dow * 86400000).toISOString().slice(0, 10); };
    const out = [];
    const quarters = [...new Set(rs.map((r) => r.quarter))];
    const allSectors = [...new Set(rs.map((r) => r.sector))]; // every sector-basket sector, so each quarter lists them all, including those with no rounds
    for (const q of quarters) {
      const qr = rs.filter((r) => r.quarter === q);
      const y = 2000 + +q.slice(-2), qi = +q[1];
      const qStart = new Date(Date.UTC(y, (qi - 1) * 3, 1)).toISOString().slice(0, 10);
      const qEnd = new Date(Date.UTC(y, qi * 3, 0)).toISOString().slice(0, 10);
      const lastData = qr.reduce((m, r) => (r.date > m ? r.date : m), qr[0].date);
      const stop = lastData < qEnd ? lastData : qEnd;
      const weeks = []; for (let t = T(wkOf(qStart)); t <= T(wkOf(stop)); t += 7 * 86400000) weeks.push(new Date(t).toISOString().slice(0, 10));
      const cell = new Map(), tot = new Map();
      for (const r of qr) {
        const k = r.sector + '|' + wkOf(r.date); const o = cell.get(k) || { rounds: 0, usd: 0 }; o.rounds++; o.usd += r.size || 0; cell.set(k, o);
        tot.set(r.sector, (tot.get(r.sector) || 0) + 1);
      }
      for (const sct of allSectors) if (!tot.has(sct)) tot.set(sct, 0);
      const top = [...tot.entries()].sort((x, z) => z[1] - x[1] || x[0].localeCompare(z[0])).map((e) => e[0]);
      top.forEach((sct, si) => weeks.forEach((w, wi) => { const o = cell.get(sct + '|' + w) || { rounds: 0, usd: 0 }; out.push({ quarter: q, q_key: y * 10 + qi, sector: sct, sector_total: tot.get(sct), week: w, row: si, col: wi, rounds: o.rounds, usd_mn: Math.round(o.usd) }); }));
    }
    return out;
  },
});
const heatView = { q: '' };
dash.draw('heat_tabs', (box) => {
  const s = dash.data('heat'); if (s.status !== 'ok' || !s.data || !s.data.length) return box.replaceChildren();
  const qs = [...new Map(s.data.map((r) => [r.quarter, r.q_key])).entries()].sort((a, b) => a[1] - b[1]).map((e) => e[0]);
  if (!heatView.q || !qs.includes(heatView.q)) heatView.q = qs[qs.length - 1];
  box.replaceChildren(...qs.map((q) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'aft-btn aft-toggle2'; b.textContent = q; b.setAttribute('aria-pressed', String(q === heatView.q)); b.addEventListener('click', () => { heatView.q = q; dash.draw('heat_tabs'); dash.draw('heatmap'); }); return b; }));
});

const aftStill = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const aftCount = (el, to, dp, ms) => {
  const fmt = (v) => v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  el.textContent = fmt(to);
  if (aftStill() || !('IntersectionObserver' in window) || el.dataset.counted) return;
  el.dataset.counted = '1';
  const io = new IntersectionObserver((es) => {
    if (!es.some((e) => e.isIntersecting)) return;
    io.disconnect();
    const t0 = performance.now();
    const step = (t) => { const p = Math.min(1, (t - t0) / ms); const e = 1 - Math.pow(1 - p, 4); el.textContent = fmt(to * e); if (p < 1) requestAnimationFrame(step); };
    el.textContent = fmt(0); requestAnimationFrame(step);
  }, { root: document, threshold: 0.4 });
  io.observe(el);
};

dash.draw('big_total', (box) => {
  const s = dash.data('totals');
  const k = s.status === 'ok' && s.data && s.data[0];
  if (!k) return box.replaceChildren();
  const d = new Date(k.first + 'T00:00:00Z');
  const since = d.getUTCDate() + ' ' + d.toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' }) + ' ' + d.getUTCFullYear();
  const lab = document.createElement('p'); lab.className = 'aft-giantlab'; lab.textContent = 'Disclosed AI startup funding tracked since ' + since;
  const big = document.createElement('p'); big.className = 'aft-giant';
  const cur = document.createElement('span'); cur.className = 'aft-giantunit'; cur.textContent = 'US$';
  const num = document.createElement('span'); num.className = 'aft-giantnum';
  const unit = document.createElement('span'); unit.className = 'aft-giantunit'; unit.textContent = 'bn';
  big.append(cur, num, unit);
  const trio = document.createElement('dl'); trio.className = 'aft-trio';
  const add = (v, t) => { const g = document.createElement('div'); const dd = document.createElement('dd'); const dt = document.createElement('dt'); dt.textContent = t; g.append(dd, dt); trio.appendChild(g); aftCount(dd, v, 0, 1400); };
  box.replaceChildren(lab, big, trio);
  add(k.rounds, 'rounds counted'); add(k.startups, 'startups funded'); add(k.mega, 'rounds of US$100mn or more'); add(k.sectors, 'sectors covered');
  aftCount(num, k.usd_bn, 1, 1800);
});

dash.draw('heatmap', (box) => {
  const s = dash.data('heat');
  if (s.status !== 'ok' || !s.data || !s.data.length) { const p = document.createElement('p'); p.className = 'aft-empty'; p.textContent = 'No sector rounds yet'; return box.replaceChildren(p); }
  const qs = [...new Map(s.data.map((r) => [r.quarter, r.q_key])).entries()].sort((a, b) => a[1] - b[1]).map((e) => e[0]);
  const q = heatView.q && qs.includes(heatView.q) ? heatView.q : qs[qs.length - 1];
  const allQ = s.data.filter((r) => r.quarter === q);
  const rows = allQ.filter((r) => r.sector_total >= 10);
  const small = [...new Map(allQ.filter((r) => r.sector_total < 10).map((r) => [r.sector, r.sector_total])).entries()];
  const weeks = [...new Set(rows.map((r) => r.week))];
  const max = Math.max(...rows.map((r) => r.rounds), 1);
  const lvl = (v) => (v === 0 ? 0 : Math.min(5, Math.ceil((v / max) * 5)));
  const frag = document.createDocumentFragment();
  box.style.setProperty('--cols', String(weeks.length));
  const corner = document.createElement('span'); corner.className = 'aft-heatcorner'; corner.textContent = 'Week of'; frag.appendChild(corner);
  weeks.forEach((w) => { const c = document.createElement('span'); c.className = 'aft-heatwk'; const d = new Date(w + 'T00:00:00Z'); c.textContent = d.getUTCDate() + ' ' + d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }); frag.appendChild(c); });
  let row = -1;
  rows.forEach((r) => {
    if (r.row !== row) { row = r.row; const l = document.createElement('span'); l.className = 'aft-heatlab'; l.textContent = secShort(r.sector) + ' (' + r.sector_total + ')'; l.title = r.sector + ': ' + r.sector_total + ' rounds in ' + q; frag.appendChild(l); }
    const c = document.createElement('span'); c.className = 'aft-heatcell'; c.dataset.l = String(lvl(r.rounds));
    c.style.setProperty('--d', String(r.row * 25 + r.col * 18) + 'ms');
    c.textContent = String(r.rounds);
    const tip = r.sector + ', week of ' + fmtDay(r.week) + ': ' + r.rounds + (r.rounds === 1 ? ' round' : ' rounds') + (r.usd_mn ? ', US$' + fmtNum(r.usd_mn, 0) + 'mn disclosed' : '');
    c.title = tip; c.setAttribute('aria-label', tip); c.setAttribute('role', 'img');
    frag.appendChild(c);
  });
  const legend = document.createElement('p'); legend.className = 'aft-heatkey';
  legend.append('Fewer');
  for (let i = 0; i <= 5; i++) { const sw = document.createElement('span'); sw.className = 'aft-heatcell aft-heatsw'; sw.dataset.l = String(i); legend.appendChild(sw); }
  legend.append('More');
  const note = document.createElement('p'); note.className = 'aft-heatnote';
  note.textContent = small.length ? 'Not shown, under 10 rounds in ' + q + ': ' + small.map(([k, n]) => secShort(k) + ' (' + n + ')').join(', ') + '.' : '';
  box.replaceChildren(frag, legend, note);
});

// ---------- stage mix by month, and startups that raised more than once
const stageOf = (round) => {
  const t = String(round || '').toLowerCase();
  if (/pre-?seed|angel/.test(t)) return 'Pre-seed & angel';
  if (/pre-?(series )?a|seed/.test(t)) return /pre-?(series )?a/.test(t) ? 'Series A' : 'Seed';
  if (/series a/.test(t)) return 'Series A';
  if (/series b/.test(t)) return 'Series B';
  if (/series [c-z]/.test(t)) return 'Series C and later';
  return 'Round not named';
};
const STAGES = ['Pre-seed & angel', 'Seed', 'Series A', 'Series B', 'Series C and later', 'Round not named'];
dash.calc('stage_mix', {
  title: 'Stage mix by month',
  description: 'All tracked rounds by month of announcement and stage. Stage comes from the round name: pre-seed and angel; seed; Series A (including pre-Series A); Series B; Series C and later; and rounds with no series named. Shares are of that month\'s rounds, or of its disclosed US$.',
  inputs: ['all_rounds'],
  fn: (rounds) => {
    const m = new Map();
    for (const r of rounds || []) {
      if (!r.date) continue;
      const mo = r.date.slice(0, 7), st = stageOf(r.round);
      const k = mo + '|' + st; const o = m.get(k) || { month: mo, stage: st, rounds: 0, usd_mn: 0 }; o.rounds++; o.usd_mn += r.size || 0; m.set(k, o);
    }
    const months = [...new Set([...m.values()].map((o) => o.month))].sort();
    const out = [];
    for (const mo of months) {
      const tr = STAGES.reduce((s, st) => s + ((m.get(mo + '|' + st) || {}).rounds || 0), 0);
      const tu = STAGES.reduce((s, st) => s + ((m.get(mo + '|' + st) || {}).usd_mn || 0), 0);
      STAGES.forEach((st) => { const o = m.get(mo + '|' + st) || { rounds: 0, usd_mn: 0 }; out.push({ month: mo, stage: st, rounds: o.rounds, usd_mn: Math.round(o.usd_mn), share_rounds: tr ? Math.round((o.rounds / tr) * 1000) / 10 : 0, share_usd: tu ? Math.round((o.usd_mn / tu) * 1000) / 10 : 0, month_rounds: tr, month_usd_mn: Math.round(tu) }); });
    }
    return out;
  },
});
const stageView = { by: 'rounds' };
dash.draw('stage_bars', (box) => {
  const s = dash.data('stage_mix');
  if (s.status === 'error') { const p = document.createElement('p'); p.className = 'aft-fail'; p.textContent = 'This chart could not be loaded'; return box.replaceChildren(p); }
  if (s.status !== 'ok' || !s.data || !s.data.length) return box.replaceChildren();
  const share = stageView.by === 'rounds' ? 'share_rounds' : 'share_usd';
  const months = [...new Set(s.data.map((r) => r.month))];
  const frag = document.createDocumentFragment();
  months.forEach((mo) => {
    const rows = s.data.filter((r) => r.month === mo);
    const row = document.createElement('div'); row.className = 'aft-stagerow';
    const lab = document.createElement('span'); lab.className = 'aft-stagelab';
    const d = new Date(mo + '-01T00:00:00Z'); lab.textContent = d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }) + ' ' + d.getUTCFullYear();
    const tot = document.createElement('span'); tot.className = 'aft-stagetot';
    tot.textContent = stageView.by === 'rounds' ? fmtNum(rows[0].month_rounds, 0) + ' rounds' : 'US$' + fmtNum(rows[0].month_usd_mn / 1000, 2) + 'bn';
    const bar = document.createElement('div'); bar.className = 'aft-stagebar'; bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', lab.textContent + ': ' + rows.filter((r) => r[share] > 0).map((r) => r.stage + ' ' + r[share] + '%').join(', '));
    rows.forEach((r) => {
      if (!r[share]) return;
      const seg = document.createElement('span'); seg.className = 'aft-stageseg'; seg.dataset.s = String(STAGES.indexOf(r.stage));
      seg.style.flexGrow = String(r[share]);
      seg.title = r.stage + ': ' + r.rounds + (r.rounds === 1 ? ' round' : ' rounds') + ', US$' + fmtNum(r.usd_mn, 0) + 'mn (' + r[share] + '% of ' + (stageView.by === 'rounds' ? 'rounds' : 'US$') + ')';
      if (r[share] >= 9) seg.textContent = Math.round(r[share]) + '%';
      bar.appendChild(seg);
    });
    row.append(lab, bar, tot); frag.appendChild(row);
  });
  const key = document.createElement('div'); key.className = 'aft-stagekey';
  STAGES.forEach((st, i) => { const k = document.createElement('span'); const sw = document.createElement('i'); sw.className = 'aft-stageseg'; sw.dataset.s = String(i); k.append(sw, st); key.appendChild(k); });
  box.replaceChildren(frag, key);
});
document.querySelectorAll('[data-stage-by]').forEach((b) => b.addEventListener('click', () => {
  stageView.by = b.dataset.stageBy;
  document.querySelectorAll('[data-stage-by]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  dash.draw('stage_bars');
}));

dash.calc('repeaters', {
  title: 'Startups that raised more than once',
  description: 'Startups with two or more tracked rounds since tracking began: their first and latest round, days between them, and the change in disclosed size and in reported valuation where both are known.',
  inputs: ['all_rounds'],
  fn: (rounds) => {
    const m = new Map();
    for (const r of rounds || []) { if (!r.date || !String(r.company || '').trim()) continue; const k = String(r.company).trim().toLowerCase(); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
    const out = [];
    for (const list of m.values()) {
      if (list.length < 2) continue;
      list.sort((x, y) => x.date.localeCompare(y.date));
      const f = list[0], l = list[list.length - 1];
      const days = Math.round((Date.parse(l.date) - Date.parse(f.date)) / 86400000);
      out.push({ company: l.company, sector: l.sector, rounds: list.length, first_date: f.date, last_date: l.date, days, first_round: f.round, last_round: l.round,
        first_size: f.size, last_size: l.size, first_val: f.val, last_val: l.val, val_x: f.val && l.val ? Math.round((l.val / f.val) * 10) / 10 : null });
    }
    return out.sort((x, y) => y.last_date.localeCompare(x.last_date));
  },
});
dash.draw('rep_rows', (tbody) => {
  const s = dash.data('repeaters');
  if (s.status === 'error') return failRow(tbody, 6, 'This table could not be loaded.');
  if (s.status !== 'ok' || !s.data) return tbody.replaceChildren();
  if (!s.data.length) { const tr = document.createElement('tr'); const c = document.createElement('td'); c.colSpan = 6; c.className = 'aft-empty'; c.textContent = 'No startup has two tracked rounds yet'; tr.appendChild(c); return tbody.replaceChildren(tr); }
  tbody.replaceChildren(...s.data.map((r) => {
    const tr = document.createElement('tr'); tr.dataset.key = r.company;
    const co = coCell(tr, r.company); const sub = document.createElement('div'); sub.className = 'aft-xsub'; sub.textContent = r.sector; co.appendChild(sub);
    td(tr, fmtNum(r.rounds, 0), 'aft-num');
    const path = td(tr, r.first_round + ' to ' + r.last_round); const sub2 = document.createElement('div'); sub2.className = 'aft-xsub'; sub2.textContent = fmtDay(r.first_date) + ' to ' + fmtDay(r.last_date); path.appendChild(sub2);
    td(tr, fmtNum(r.days, 0), 'aft-num');
    { const f = (v) => (v != null ? fmtNum(v, v % 1 ? 1 : 0) : 'not disclosed'); td(tr, r.first_size == null && r.last_size == null ? 'Not disclosed' : f(r.first_size) + ' to ' + f(r.last_size), 'aft-num'); }
    td(tr, r.val_x != null ? r.val_x + 'x' : 'Not disclosed', 'aft-num');
    return tr;
  }));
});

// ---------- geography, valuation multiples, speed and step-ups (added 28 Dec 2026)
const SEC_SHORT = { 'Robotics, physical AI & manufacturing': 'Robotics & manufacturing', 'Finance function, banking & wealth': 'Finance, banking & wealth', 'Cybersecurity (incl. AI-agent security)': 'Cybersecurity', 'Healthcare delivery & clinical ops': 'Healthcare delivery', 'Software development & IT ops': 'Software dev & IT ops', 'AEC (Architecture, Engineering and Construction) / engineering design': 'AEC & engineering design', 'Customer service / CX': 'Customer service (CX)', 'World models / spatial intelligence': 'World models & spatial', 'Neurotech & brain-computer interfaces': 'Neurotech & BCI', 'Media generation & creative': 'Media & creative', 'AI labs & foundation models': 'AI labs & models', 'Data centres & GPU cloud': 'Data centres & GPU cloud' };
const secShort = (t) => SEC_SHORT[String(t).trim()] || t;
const med = (a) => { const s = a.filter((v) => typeof v === 'number' && isFinite(v)).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const curQuarter = (rows) => { const d = rows.reduce((mx, r) => (r.date && r.date > mx ? r.date : mx), ''); if (!d) return ''; const m = +d.slice(5, 7); return 'Q' + (Math.floor((m - 1) / 3) + 1) + ' CY' + d.slice(2, 4); };

dash.calc('geo', {
  title: 'Rounds and money by country',
  description: "Each country's share of counted rounds and of disclosed US$, since 1 July 2026 and for the current quarter; the top eight countries by rounds, the rest as Other.",
  inputs: ['all_rounds'],
  fn: (rows) => {
    const a = rows || []; const q = curQuarter(a); const out = [];
    for (const [period, set] of [['all', a], ['q', a.filter((r) => r.quarter === q)]]) {
      const by = new Map(); let n = 0, usd = 0;
      for (const r of set) {
        const c = String(r.country || '').trim() || 'Not disclosed'; const o = by.get(c) || { rounds: 0, usd: 0 };
        o.rounds++; o.usd += r.size || 0; by.set(c, o); n++; usd += r.size || 0;
      }
      const list = [...by.entries()].sort((x, y) => y[1].rounds - x[1].rounds);
      const top = list.slice(0, 8), rest = list.slice(8);
      if (rest.length) top.push(['Other', rest.reduce((o, [, v]) => ({ rounds: o.rounds + v.rounds, usd: o.usd + v.usd }), { rounds: 0, usd: 0 })]);
      top.forEach(([country, v]) => out.push({ period, quarter: q, country, rounds: v.rounds, usd_bn: Math.round(v.usd / 10) / 100,
        share_rounds: n ? Math.round((v.rounds / n) * 1000) / 10 : 0, share_usd: usd ? Math.round((v.usd / usd) * 1000) / 10 : 0 }));
    }
    return out;
  },
});
const geoView = { period: 'all' };
const GEO_SHADE = ['g0', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7'];
dash.draw('geo_chart', (box) => {
  const s = dash.data('geo'); clearSkel(box, s.status);
  if (s.status === 'error') return chartMsg(box, 'This chart could not be loaded.');
  if (s.status !== 'ok' || !s.data) return box.replaceChildren();
  // two stacked columns, share of rounds (left) and share of money (right), joined by a band per country: a band that widens means bigger rounds there
  let rows = s.data.filter((r) => r.period === geoView.period);
  if (!rows.length) return chartMsg(box, 'No rounds in this period yet.');
  const named = rows.filter((r) => r.country !== 'Other').slice(0, 6), rest = rows.filter((r) => !named.includes(r));
  const other = rest.reduce((o, r) => ({ country: 'Other', rounds: o.rounds + r.rounds, usd_bn: o.usd_bn + r.usd_bn, share_rounds: o.share_rounds + r.share_rounds, share_usd: o.share_usd + r.share_usd }), { country: 'Other', rounds: 0, usd_bn: 0, share_rounds: 0, share_usd: 0 });
  const data = other.rounds ? [...named, other] : named;
  const W = Math.max(300, box.clientWidth), H = 400, colW = 34, lab = Math.min(150, W * 0.27), m = { t: 26, b: 8 };
  const xL = lab, xR = W - lab - colW, gapPx = 3, n = data.length;
  const avail = H - m.t - m.b - gapPx * (n - 1);
  const totR = d3.sum(data, (d) => d.share_rounds) || 1, totU = d3.sum(data, (d) => d.share_usd) || 1;
  let yl = m.t, yr = m.t;
  const segs = data.map((d, i) => { const hl = Math.max(2, (d.share_rounds / totR) * avail), hr = Math.max(2, (d.share_usd / totU) * avail); const o = { d, i, l0: yl, l1: yl + hl, r0: yr, r1: yr + hr }; yl += hl + gapPx; yr += hr + gapPx; return o; });
  const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img')
    .attr('aria-label', 'Share of rounds against share of disclosed US$ by country: ' + data.map((d) => d.country + ' ' + Math.round(d.share_rounds * 10) / 10 + '% of rounds, ' + Math.round(d.share_usd * 10) / 10 + '% of money').join('; '));
  svg.append('text').attr('class', 'aft-geohead').attr('x', xL + colW / 2).attr('y', 14).attr('text-anchor', 'middle').text('Share of rounds');
  svg.append('text').attr('class', 'aft-geohead').attr('x', xR + colW / 2).attr('y', 14).attr('text-anchor', 'middle').text('Share of money');
  const tip = document.createElement('div'); tip.className = 'aft-tip'; tip.hidden = true;
  const g = svg.append('g').selectAll('g').data(segs).join('g').attr('class', (o) => 'aft-geoseg ' + (o.d.country === 'Other' ? 'gx' : GEO_SHADE[o.i]));
  const band = (o) => { const c = (xR - xL - colW) / 2, a = xL + colW, b = xR; return `M${a},${o.l0} C${a + c},${o.l0} ${b - c},${o.r0} ${b},${o.r0} L${b},${o.r1} C${b - c},${o.r1} ${a + c},${o.l1} ${a},${o.l1} Z`; };
  g.append('path').attr('class', 'aft-georib').attr('d', band);
  g.append('rect').attr('class', 'aft-geobar').attr('x', xL).attr('width', colW).attr('y', (o) => o.l0).attr('height', (o) => o.l1 - o.l0);
  g.append('rect').attr('class', 'aft-geobar').attr('x', xR).attr('width', colW).attr('y', (o) => o.r0).attr('height', (o) => o.r1 - o.r0);
  g.on('pointermove', (event, o) => showTip(box, tip, event, o.d.country, [fmtNum(o.d.rounds, 0) + ' rounds, ' + Math.round(o.d.share_rounds * 10) / 10 + '% of all', 'US$' + fmtNum(o.d.usd_bn, 2) + 'bn disclosed, ' + Math.round(o.d.share_usd * 10) / 10 + '% of all']))
    .on('pointerleave', () => { tip.hidden = true; });
  // labels beside each column, pushed apart so none overlap; a short leader joins a moved label to its segment
  const place = (items, top, bot) => { const gap = 15; items.forEach((it) => { it.y = it.c; }); for (let k = 1; k < items.length; k++) if (items[k].y - items[k - 1].y < gap) items[k].y = items[k - 1].y + gap; const over = items.length ? items[items.length - 1].y - bot : 0; if (over > 0) { items[items.length - 1].y -= over; for (let k = items.length - 2; k >= 0; k--) if (items[k + 1].y - items[k].y < gap) items[k].y = items[k + 1].y - gap; } return items; };
  const pct = (v) => (Math.round(v * 10) / 10) + '%';
  const L = place(segs.map((o) => ({ o, c: (o.l0 + o.l1) / 2 })), m.t, H - m.b);
  const R = place(segs.map((o) => ({ o, c: (o.r0 + o.r1) / 2 })), m.t, H - m.b);
  const lg = svg.append('g');
  for (const it of L) {
    if (Math.abs(it.y - it.c) > 2) lg.append('path').attr('class', 'aft-geolead').attr('d', `M${xL - 4},${it.c} L${xL - 10},${it.y}`);
    const t = lg.append('text').attr('class', 'aft-geolab').attr('x', xL - 12).attr('y', it.y).attr('dy', '0.35em').attr('text-anchor', 'end');
    t.append('tspan').text(it.o.d.country + ' '); t.append('tspan').attr('class', 'aft-geopct').text(pct(it.o.d.share_rounds));
  }
  for (const it of R) {
    if (Math.abs(it.y - it.c) > 2) lg.append('path').attr('class', 'aft-geolead').attr('d', `M${xR + colW + 4},${it.c} L${xR + colW + 10},${it.y}`);
    const t = lg.append('text').attr('class', 'aft-geolab').attr('x', xR + colW + 12).attr('y', it.y).attr('dy', '0.35em');
    t.append('tspan').attr('class', 'aft-geopct').text(pct(it.o.d.share_usd)); t.append('tspan').text(' ' + it.o.d.country);
  }
  box.replaceChildren(svg.node(), tip);
});
document.querySelectorAll('[data-geo]').forEach((b) => b.addEventListener('click', () => {
  geoView.period = b.dataset.geo; document.querySelectorAll('[data-geo]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); dash.draw('geo_chart');
}));
dash.draw('geo_note', (span) => {
  const s = dash.data('geo'); if (s.status !== 'ok' || !s.data) { span.textContent = ''; return; }
  const rows = s.data.filter((r) => r.period === geoView.period && r.country !== 'Other');
  const gap = [...rows].sort((a, b) => (b.share_usd - b.share_rounds) - (a.share_usd - a.share_rounds))[0];
  span.textContent = gap && gap.share_usd > gap.share_rounds ? gap.country + ' wins ' + gap.share_usd + '% of the money with ' + gap.share_rounds + '% of the rounds, so its rounds are larger than elsewhere.' : '';
});

// valuation compared with round size: only rounds that disclose both, and only a post-money figure (or one the sources do not label pre-money)
const postOnly = (r) => typeof r.val === 'number' && r.val > 0 && !(/pre-money/i.test(r.val_text || '') && !/post-money/i.test(r.val_text || ''));
dash.calc('val_size', {
  title: 'Valuation compared with round size',
  description: 'Each round that discloses both its size and a valuation that is not stated as pre-money: valuation in US$ bn, size in US$ mn, and how many times the round size the company is valued at.',
  inputs: ['all_rounds'],
  fn: (rows) => (rows || []).filter((r) => r.size > 0 && postOnly(r)).map((r) => ({
    id: r.id, company: r.company, sector: r.sector, track: r.track, stage: r.stage, round: r.round, date: r.date,
    size_mn: r.size, val_bn: r.val, multiple: Math.round((r.val * 1000 / r.size) * 10) / 10,
  })),
});
const STG_CLASS = { Early: 'e', Later: 'l', Unlabelled: 'u' };
dash.draw('val_scatter', (box) => {
  const s = dash.data('val_size'); clearSkel(box, s.status);
  if (s.status === 'error') return chartMsg(box, 'This chart could not be loaded.');
  if (s.status !== 'ok' || !s.data || !s.data.length) return box.replaceChildren();
  const data = s.data, W = Math.max(280, box.clientWidth), H = 340, m = { t: 14, r: 14, b: 40, l: 52 };
  const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img')
    .attr('aria-label', 'Scatter chart, log scales: round size in US$ mn across, valuation in US$ bn up; each dot is one round');
  const x = d3.scaleLog().domain([Math.max(0.3, d3.min(data, (d) => d.size_mn) * 0.8), d3.max(data, (d) => d.size_mn) * 1.2]).range([m.l, W - m.r]).clamp(true);
  const y = d3.scaleLog().domain([Math.max(0.005, d3.min(data, (d) => d.val_bn) * 0.8), d3.max(data, (d) => d.val_bn) * 1.2]).range([H - m.b, m.t]).clamp(true);
  const fx = (v) => (v >= 1000 ? fmtNum(v / 1000, 0) + 'bn' : fmtNum(v, 0) + 'mn'), fy = (v) => (v >= 1 ? fmtNum(v, 0) + 'bn' : fmtNum(v * 1000, 0) + 'mn');
  const inDom = (sc, vals) => { const [lo, hi] = sc.domain(); return vals.filter((v) => v >= lo && v <= hi); };
  svg.append('g').attr('class', 'aft-axis aft-gridline').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).tickValues(inDom(y, [0.01, 0.1, 1, 10, 100, 1000])).tickFormat(fy).tickSize(-(W - m.l - m.r)));
  svg.append('g').attr('class', 'aft-axis').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickValues(inDom(x, [1, 3, 10, 30, 100, 300, 1000, 3000, 10000])).tickFormat(fx).tickSizeOuter(0));
  svg.append('text').attr('class', 'aft-axtitle').attr('x', W - m.r).attr('y', H - 4).attr('text-anchor', 'end').text('Round size, US$ (log scale)');
  svg.append('text').attr('class', 'aft-axtitle').attr('x', m.l).attr('y', 10).text('Valuation, US$');
  // guide lines: valued at 5x, 10x and 25x the round
  const [x0, x1] = x.domain();
  for (const k of [5, 10, 25]) {
    const a = Math.max(x0, y.domain()[0] * 1000 / k), b = Math.min(x1, y.domain()[1] * 1000 / k); if (a >= b) continue;
    svg.append('line').attr('class', 'aft-guide').attr('x1', x(a)).attr('y1', y(a * k / 1000)).attr('x2', x(b)).attr('y2', y(b * k / 1000));
    svg.append('text').attr('class', 'aft-guidelab').attr('x', x(a) + 4).attr('y', y(a * k / 1000) - 5).text(k + 'x');
  }
  const tip = document.createElement('div'); tip.className = 'aft-tip'; tip.hidden = true;
  svg.append('g').selectAll('circle').data([...data].sort((a, b) => b.size_mn - a.size_mn)).join('circle')
    .attr('cx', (d) => x(d.size_mn)).attr('cy', (d) => y(d.val_bn)).attr('r', 5).attr('class', (d) => 'aft-dot ' + (STG_CLASS[d.stage] || 'u'))
    .on('pointermove', (event, d) => showTip(box, tip, event, d.company, [d.round + ', ' + fmtDay(d.date), 'Raised US$' + fmtNum(d.size_mn, d.size_mn % 1 ? 1 : 0) + 'mn at US$' + fmtNum(d.val_bn, 2) + 'bn', 'Valued at ' + d.multiple + 'x the round', secShort(d.sector)]))
    .on('pointerleave', () => { tip.hidden = true; });
  const key = el('div', 'aft-geokey');
  for (const [lab, c] of [['Early (seed to Series A)', 'e'], ['Later (Series B on)', 'l'], ['No series named', 'u']]) { const k = el('span'); k.append(el('i', 'aft-dotsw ' + c), lab); key.appendChild(k); }
  box.replaceChildren(key, svg.node(), tip);
});
dash.draw('val_bysector', (box) => {
  const s = dash.data('val_size'); clearSkel(box, s.status);
  if (s.status === 'error') return chartMsg(box, 'This chart could not be loaded.');
  if (s.status !== 'ok' || !s.data) return box.replaceChildren();
  const by = new Map(); for (const r of s.data) { if (!by.has(r.sector)) by.set(r.sector, []); by.get(r.sector).push(r.multiple); }
  const all = med(s.data.map((r) => r.multiple));
  const rows = [...by.entries()].filter(([, v]) => v.length >= 4).map(([k, v]) => ({ k, n: v.length, m: Math.round(med(v) * 10) / 10 })).sort((a, b) => b.m - a.m);
  const max = d3.max(rows, (r) => r.m) || 1; const frag = document.createDocumentFragment();
  for (const r of rows) {
    const row = el('div', 'aft-barrow' + (r.m >= all ? ' aft-hot' : '')); row.title = r.k + ': median ' + r.m + 'x the round size, across ' + r.n + ' rounds';
    const track = el('div', 'aft-bartrack'); const fill = el('div', 'aft-barfill'); fill.style.width = Math.max(2, Math.round((r.m / max) * 100)) + '%'; track.appendChild(fill);
    row.append(el('div', 'aft-barlabel', secShort(r.k)), track, el('div', 'aft-barnum', r.m + 'x'), el('div', 'aft-barusd', r.n + ' rds'));
    frag.appendChild(row);
  }
  const note = el('p', 'aft-cap', 'All rounds: median ' + (all != null ? Math.round(all * 10) / 10 : '—') + 'x. Sectors with four or more such rounds; highlighted ones sit above the median.');
  box.replaceChildren(frag, note);
});
dash.draw('val_stage', (span) => {
  const s = dash.data('val_size'); if (s.status !== 'ok' || !s.data) { span.textContent = '…'; return; }
  const e = med(s.data.filter((r) => r.stage === 'Early').map((r) => r.multiple)), l = med(s.data.filter((r) => r.stage === 'Later').map((r) => r.multiple));
  span.textContent = fmtNum(s.data.length, 0) + ' rounds disclose both. Early rounds are typically valued at ' + (e != null ? Math.round(e * 10) / 10 : '—') + 'x what they raise, later rounds at ' + (l != null ? Math.round(l * 10) / 10 : '—') + 'x.';
});

// speed and step-ups, read from each round's list of the company's earlier rounds ("Oct 2025: Series B, US$65M at US$465M valuation ...")
const MON3 = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const histMonth = (h) => { const m = /^([A-Z][a-z]{2,8})\.? (\d{4})\b/.exec(String(h)); if (!m) return null; const k = m[1].slice(0, 3).toLowerCase(); return k in MON3 ? +m[2] * 12 + MON3[k] : null; };
const histVal = (h) => {
  const t = String(h);
  if (/pre-money/i.test(t) && !/post-money/i.test(t)) return null;
  if (/\b(target|seeking|in talks|sought)\b/i.test(t)) return null;
  const m = /US\$\s?([\d.,]+)\s?(bn|billion|b|m|mn|million)\b\s+(?:post-money\s+)?valuation/i.exec(t)
    || /(?:valued|valuation)\s+(?:of\s+|at\s+)?(?:over\s+|about\s+|around\s+|more than\s+|nearly\s+|roughly\s+|above\s+)?US\$\s?([\d.,]+)\s?(bn|billion|b|m|mn|million)\b/i.exec(t);
  if (!m) return null; const v = parseFloat(m[1].replace(/,/g, '')); if (!isFinite(v) || v <= 0) return null;
  return /^b/i.test(m[2]) ? v : v / 1000;
};
dash.calc('stepups', {
  title: 'Speed and valuation step-ups',
  description: "For each round whose record lists the company's earlier rounds: months since the previous round, and, where both this round's valuation and an earlier US$ valuation are stated, how many times higher the company is valued now.",
  inputs: ['all_rounds', 'company_rounds'],
  fn: (rows, cos) => {
    const out = [], hist = new Map((cos || []).map((c) => [c.id, c.history]));
    for (const r of rows || []) {
      const h = hist.get(r.id) || []; if (!h.length || !r.date) continue;
      const now = +r.date.slice(0, 4) * 12 + +r.date.slice(5, 7) - 1;
      let gap = null; for (const x of h) { const mm = histMonth(x); if (mm != null) { gap = now - mm; break; } }
      if (gap != null && (gap < 0 || gap > 120)) gap = null;
      let prev = null, prevMonths = null, prevText = '';
      if (postOnly(r)) for (const x of h) { const v = histVal(x), mm = histMonth(x); if (v && mm != null && now - mm >= 0) { prev = v; prevMonths = now - mm; prevText = String(x); break; } }
      if (gap == null && prev == null) continue;
      out.push({ id: r.id, company: r.company, sector: r.sector, track: r.track, date: r.date, round: r.round, months_since_last: gap,
        val_bn: prev != null ? r.val : null, prev_val_bn: prev, months_between_vals: prevMonths, step_up: prev != null ? Math.round((r.val / prev) * 10) / 10 : null, prev_text: prevText });
    }
    return out;
  },
});
dash.draw('step_sectors', (tbody) => {
  const s = dash.data('stepups');
  if (s.status === 'error') return failRow(tbody, 4, 'This table could not be loaded.');
  if (s.status !== 'ok' || !s.data) return tbody.replaceChildren();
  const by = new Map(); for (const r of s.data) { if (!by.has(r.sector)) by.set(r.sector, { gaps: [], ups: [] }); const o = by.get(r.sector); if (r.months_since_last != null) o.gaps.push(r.months_since_last); if (r.step_up != null) o.ups.push(r.step_up); }
  const rows = [...by.entries()].filter(([, o]) => o.gaps.length >= 6).map(([k, o]) => ({ k, n: o.gaps.length, gap: med(o.gaps), nu: o.ups.length, up: o.ups.length >= 3 ? med(o.ups) : null }))
    .sort((a, b) => a.gap - b.gap || b.n - a.n);
  const allGap = med(s.data.map((r) => r.months_since_last));
  tbody.replaceChildren(...rows.map((r) => {
    const tr = document.createElement('tr'); if (r.gap < allGap) tr.className = 'aft-fast';
    td(tr, secShort(r.k)); td(tr, fmtNum(r.n, 0), 'aft-num'); td(tr, fmtNum(r.gap, r.gap % 1 ? 1 : 0), 'aft-num');
    const c = td(tr, r.up != null ? (Math.round(r.up * 10) / 10) + 'x' : 'Too few', 'aft-num'); c.title = r.nu + ' rounds with both valuations'; if (r.up == null) c.classList.add('aft-xnd');
    return tr;
  }));
});
dash.draw('step_note', (span) => {
  const s = dash.data('stepups'); if (s.status !== 'ok' || !s.data) { span.textContent = '…'; return; }
  const g = med(s.data.map((r) => r.months_since_last)), u = s.data.filter((r) => r.step_up != null);
  span.textContent = 'Typical gap between rounds: ' + (g != null ? fmtNum(g, g % 1 ? 1 : 0) : '—') + ' months (' + fmtNum(s.data.filter((r) => r.months_since_last != null).length, 0) + ' companies). Where both valuations are known (' + u.length + ' companies), the typical step-up is ' + (u.length ? Math.round(med(u.map((r) => r.step_up)) * 10) / 10 : '—') + 'x.';
});
dash.draw('step_top', (tbody) => {
  const s = dash.data('stepups');
  if (s.status === 'error') return failRow(tbody, 4, 'This table could not be loaded.');
  if (s.status !== 'ok' || !s.data) return tbody.replaceChildren();
  const rows = s.data.filter((r) => r.step_up != null).sort((a, b) => b.step_up - a.step_up).slice(0, 15);
  tbody.replaceChildren(...rows.map((r) => {
    const tr = document.createElement('tr'); tr.dataset.key = r.company;
    const co = coCell(tr, r.company); co.appendChild(el('div', 'aft-xsub', secShort(r.sector)));
    const fb = (v) => (v >= 1 ? 'US$' + fmtNum(v, v % 1 ? 2 : 0) + 'bn' : 'US$' + fmtNum(v * 1000, 0) + 'mn');
    const p = td(tr, fb(r.prev_val_bn) + ' to ' + fb(r.val_bn)); p.title = 'Earlier: ' + r.prev_text;
    td(tr, fmtNum(r.months_between_vals, 0), 'aft-num'); td(tr, r.step_up + 'x', 'aft-num');
    return tr;
  }));
});


// ---------- chapter takeaways: one plain sentence each, worked out from the data
const pctTxt = (v) => (Math.round(v * 10) / 10) + '%';
dash.draw('tk_sector', (p) => {
  const s = dash.data('sector_rank'); const k = dash.data('kpis');
  if (s.status !== 'ok' || !s.data || s.data.length < 2) { p.textContent = ''; return; }
  const [a, b] = s.data; const q = k.status === 'ok' && k.data && k.data[0] ? k.data[0].cur_q : 'this quarter';
  const jump = [...s.data].sort((x, y) => (y.cur_rounds - y.prev_rounds) - (x.cur_rounds - x.prev_rounds))[0];
  const cool = [...s.data].filter((x) => x.prev_rounds >= 8).sort((x, y) => (x.cur_rounds / x.prev_rounds) - (y.cur_rounds / y.prev_rounds))[0];
  let t = a.sector + ' led ' + q + ' with ' + a.cur_rounds + ' rounds, ' + (a.cur_rounds - b.cur_rounds) + ' more than ' + b.sector + '.';
  if (jump && jump.cur_rounds > jump.prev_rounds) t += ' The biggest jump on last quarter was ' + jump.sector + ' (' + jump.prev_rounds + ' to ' + jump.cur_rounds + ' rounds)';
  if (cool && cool.cur_rounds < cool.prev_rounds) t += ', while ' + cool.sector + ' cooled (' + cool.prev_rounds + ' to ' + cool.cur_rounds + ').'; else t += '.';
  p.textContent = t;
});
dash.draw('tk_infra', (p) => {
  const s = dash.data('infra_rank'); if (s.status !== 'ok' || !s.data || !s.data.length) { p.textContent = ''; return; }
  const tot = s.data.reduce((t, r) => t + r.cur_usd_bn, 0); const topU = [...s.data].sort((x, y) => y.cur_usd_bn - x.cur_usd_bn)[0]; const topR = [...s.data].sort((x, y) => y.cur_rounds - x.cur_rounds)[0];
  p.textContent = topU.sector + ' took US$' + fmtNum(topU.cur_usd_bn, 1) + 'bn of the US$' + fmtNum(tot, 1) + 'bn raised here this quarter (' + pctTxt(tot ? topU.cur_usd_bn / tot * 100 : 0) + ')' + (topR.sector !== topU.sector ? ', but ' + topR.sector + ' had the most rounds (' + topR.cur_rounds + '): many small cheques against a few very large ones.' : '.');
});
dash.draw('tk_geo', (p) => {
  const s = dash.data('geo'); if (s.status !== 'ok' || !s.data) { p.textContent = ''; return; }
  const rows = s.data.filter((r) => r.period === 'all' && r.country !== 'Other');
  const us = rows.find((r) => r.country === 'US'); const gap = [...rows].sort((x, y) => (x.share_usd - x.share_rounds) - (y.share_usd - y.share_rounds))[0];
  let t = us ? 'Since July, US startups took ' + pctTxt(us.share_usd) + ' of the money from ' + pctTxt(us.share_rounds) + ' of the rounds.' : '';
  if (gap && gap.country !== 'US') t += ' ' + gap.country + ' is the opposite: ' + pctTxt(gap.share_rounds) + ' of rounds but ' + pctTxt(gap.share_usd) + ' of the money, so its rounds are much smaller.';
  p.textContent = t;
});
