// Token Launch Radar: renders window.RADAR. No network, no framework.
(function () {
  'use strict';
  var R = window.RADAR;
  var rows = R.rows;
  var bySlug = {};
  rows.forEach(function (r) { bySlug[r.slug] = r; });
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function money(v) {
    var a = Math.abs(v), s = v < 0 ? '-$' : '$';
    if (a >= 1e9) return s + (a / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return s + (a / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return s + (a / 1e3).toFixed(1) + 'K';
    return s + Math.round(a);
  }
  function moneyFull(v) { return '$' + Math.round(v).toLocaleString('en-US'); }
  function moneyR(v) { return money(Math.round(v)); }
  function pct(v) { return v === null ? '—' : (v > 0 ? '+' : '') + v.toFixed(1) + '%'; }
  function ageText(days) {
    if (days === null) return 'unknown';
    if (days >= 730) return (days / 365).toFixed(1) + ' yrs';
    if (days >= 60) return Math.round(days / 30.4) + ' mo';
    return days + ' d';
  }
  function tierBadge(r) {
    return '<span class="badge' + (r.tier === 'Watchlist' ? ' watchlist' : r.tier === 'Above-floor find' ? ' find' : '') + '">' + r.tier + '</span>';
  }
  $('snapshot-badge').textContent = 'Snapshot ' + R.as_of + ' · ' + R.snapshot_protocols + ' protocols · floor ' + money(R.floor_usd);
  $('model-version').textContent = R.model_version;
  var totalImplied = rows.reduce(function (s, r) { return s + r.implied_value_usd; }, 0);
  var totalTvl = rows.reduce(function (s, r) { return s + r.tvl_usd; }, 0);
  var medianImplied = rows[Math.floor(rows.length / 2)].implied_value_usd;
  var watchlistCovered = rows.filter(function (r) { return r.tier === 'Watchlist'; }).length;
  var finds = rows.filter(function (r) { return r.tier === 'Above-floor find'; }).length;
  var kpis = [
    ['Protocols ranked', String(R.board_size), 'every one records no token in the snapshot', ''],
    ['Watchlist covered', watchlistCovered + ' / ' + R.watchlist_size, 'the floor, never the ceiling', 'teal'],
    ['Above-floor finds', String(finds), 'pre-token, over the floor, off the watchlist', ''],
    ['Total implied value', money(totalImplied), 'median row ' + money(medianImplied), 'gold'],
    ['Total expected value', money(rows.reduce(function (s, r) { return s + r.expected_value_usd; }, 0)), 'implied × fitted launch probability · board TVL ' + money(totalTvl), 'teal'],
  ];
  $('kpis').innerHTML = kpis.map(function (k) {
    return '<div class="kpi ' + k[3] + '"><div class="kpi-label">' + k[0] + '</div><div class="kpi-value">' + k[1] + '</div><div class="kpi-note">' + k[2] + '</div></div>';
  }).join('');
  var M = R.model;
  $('formula').innerHTML =
    '<b>implied value</b> = TVL × category multiple × sublinear scale × growth factor × log-age maturity × chain breadth<br>' +
    '<span class="f-note">multiple:</span> trimmed geometric mean of live mcap/TVL in the category (min/max dropped with 5+ comps), winsorised [' + M.ratio_winsor_low + ', ' + M.ratio_winsor_high + '], shrunk to the global median ' + R.global_median + ' in log space (k=' + M.shrink_k_strong + ' under ' + M.strong_below_n + ' comps, else k=' + M.shrink_k_weak + '; chosen by leave-one-out validation), capped [' + M.multiple_floor + ', ' + M.multiple_cap + ']<br>' +
    '<span class="f-note">sublinear:</span> (TVL / $100M)^-' + M.sublinear_exponent + ' clamped [' + M.sublinear_floor + ', ' + M.sublinear_cap + '] &nbsp; <span class="f-note">growth:</span> 1 + ' + M.growth_weight + '·tanh(change_7d / ' + M.growth_scale_pct + ') &nbsp; <span class="f-note">age:</span> ' + M.age_floor + ' + ' + M.age_range + '·log1p(age)/log1p(' + M.age_cap_days + ') &nbsp; <span class="f-note">breadth:</span> 1 + ' + M.breadth_weight + '·log2(1 + chains)';
  $('comps-note').textContent = 'Priced from ' + R.live_universe + ' live-token protocols (TVL ≥ ' + money(M.comp_min_tvl_usd) + '); thin categories shrink hardest to the global median, so one odd comp cannot price a sector.';
  $('comps-table').innerHTML =
    '<thead><tr><th>Category</th><th>Live comps</th><th>Median mcap/TVL</th><th>Multiple used</th></tr></thead><tbody>' +
    R.comps.map(function (c) {
      return '<tr><td>' + esc(c.category) + '</td><td>' + c.live_n + '</td><td>' + (c.median_ratio === null ? '—' : c.median_ratio.toFixed(3)) + '</td><td class="mult">' + c.multiple.toFixed(3) + 'x</td></tr>';
    }).join('') + '</tbody>';
  var catTotals = {};
  rows.forEach(function (r) { var k = r.category || 'Uncategorised'; catTotals[k] = (catTotals[k] || 0) + r.implied_value_usd; });
  var catList = Object.keys(catTotals).map(function (k) { return [k, catTotals[k]]; }).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 9);
  var catMax = catList[0][1];
  $('category-chart').innerHTML = catList.map(function (c) {
    return '<div class="chart-bar-row"><span class="cat">' + esc(c[0]) + '</span><span class="bar-track"><span class="bar-fill" style="display:block;width:' + Math.max(2, (c[1] / catMax) * 100) + '%"></span></span><span class="val">' + money(c[1]) + '</span></div>';
  }).join('');
  (function scatter() {
    var W = 560, H = 240, pad = 34;
    var xs = rows.map(function (r) { return Math.log10(r.tvl_usd); });
    var ys = rows.map(function (r) { return Math.log10(r.implied_value_usd); });
    var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
    var y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
    function X(v) { return pad + ((v - x0) / (x1 - x0)) * (W - pad - 8); }
    function Y(v) { return H - pad - ((v - y0) / (y1 - y0)) * (H - pad - 10); }
    var dots = rows.map(function (r) {
      var gold = r.tier === 'Watchlist';
      return '<circle cx="' + X(Math.log10(r.tvl_usd)).toFixed(1) + '" cy="' + Y(Math.log10(r.implied_value_usd)).toFixed(1) + '" r="' + (gold ? 3.4 : 2.4) + '" fill="' + (gold ? '#e8b64c' : '#3ec6b8') + '" opacity="' + (gold ? 0.95 : 0.55) + '"><title>' + esc(r.name) + ' — TVL ' + money(r.tvl_usd) + ', implied ' + money(r.implied_value_usd) + '</title></circle>';
    }).join('');
    var top = rows[0];
    $('scatter').innerHTML =
      '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Scatter of TVL against implied value">' +
      '<line x1="' + pad + '" y1="' + (H - pad) + '" x2="' + (W - 8) + '" y2="' + (H - pad) + '" stroke="#26313f"/>' +
      '<line x1="' + pad + '" y1="10" x2="' + pad + '" y2="' + (H - pad) + '" stroke="#26313f"/>' +
      '<text x="' + (W - 8) + '" y="' + (H - 12) + '" fill="#93a3b5" font-size="11" text-anchor="end">TVL (log)</text>' +
      '<text x="6" y="16" fill="#93a3b5" font-size="11">Implied (log)</text>' + dots +
      '<text x="' + (X(Math.log10(top.tvl_usd)) - 6).toFixed(1) + '" y="' + (Y(Math.log10(top.implied_value_usd)) + (Y(Math.log10(top.implied_value_usd)) < 34 ? 18 : -8)).toFixed(1) + '" fill="#e8b64c" font-size="11" text-anchor="end">' + esc(top.name) + '</text></svg>';
  })();
  var categories = [];
  var chains = [];
  rows.forEach(function (r) {
    var c = r.category || 'Uncategorised';
    if (categories.indexOf(c) < 0) categories.push(c);
    r.chains.forEach(function (ch) { if (chains.indexOf(ch) < 0) chains.push(ch); });
  });
  categories.sort(); chains.sort();
  $('f-category').innerHTML = '<option value="">All categories</option>' + categories.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
  $('f-chain').innerHTML = '<option value="">All chains</option>' + chains.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
  $('board-sub').textContent = R.board_size + ' pre-token protocols ranked by implied value: all ' + R.watchlist_size + ' watchlist protocols, ' + finds + ' above-floor finds the watchlist rule leaves out, and the early protocols below the ' + money(R.floor_usd) + ' floor. Wrapped, staked, bridged and exchange products are screened out before pricing.';
  var state = { search: '', category: '', chain: '', tier: '', momentum: '', sort: 'rank', watchlistOnly: false, selected: null, opener: 'board-body' };
  var CANON = { growth: M.growth_weight, sub: M.sublinear_exponent, age: M.age_range };
  var sandbox = { growth: CANON.growth, sub: CANON.sub, age: CANON.age };
  function sandboxActive() {
    return sandbox.growth !== CANON.growth || sandbox.sub !== CANON.sub || sandbox.age !== CANON.age;
  }
  function clampN(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function priceWith(r, p) {
    var sub = clampN(Math.pow(r.tvl_usd / M.sublinear_reference_usd, -p.sub), M.sublinear_floor, M.sublinear_cap);
    var growth = r.change_7d === null ? 1 : 1 + p.growth * Math.tanh(clampN(r.change_7d, -80, 150) / M.growth_scale_pct);
    var ageF = r.age_days === null ? M.unknown_age_factor : M.age_floor + p.age * (Math.log1p(Math.min(r.age_days, M.age_cap_days)) / Math.log1p(M.age_cap_days));
    var breadth = 1 + M.breadth_weight * Math.log2(1 + Math.min(r.chains.length, 31));
    return {
      implied: Math.max(1, Math.round(r.tvl_usd * r.model.multiple * sub * growth * ageF * breadth)),
      sublinear: sub, growth_factor: growth, age_factor: ageF, breadth_factor: breadth,
    };
  }
  function viewRows() {
    if (!sandboxActive()) {
      return rows.map(function (r) { return { r: r, implied: r.implied_value_usd, rank: r.rank }; });
    }
    var priced = rows.map(function (r) { return { r: r, implied: priceWith(r, sandbox).implied, rank: 0 }; });
    priced.sort(function (a, b) { return b.implied - a.implied || a.r.rank - b.r.rank; });
    priced.forEach(function (v, i) { v.rank = i + 1; });
    return priced;
  }
  function rankRange(r) {
    function rankAt(gw) {
      var p = { growth: gw, sub: CANON.sub, age: CANON.age };
      var mine = priceWith(r, p).implied;
      var ahead = 0;
      rows.forEach(function (o) { if (o !== r && priceWith(o, p).implied > mine) ahead++; });
      return ahead + 1;
    }
    var a = rankAt(0), b = rankAt(0.7);
    return [Math.min(a, b), Math.max(a, b)];
  }
  function sorted(list) {
    var k = state.sort;
    function val(v) {
      var r = v.r;
      if (k === 'tvl') return r.tvl_usd;
      if (k === 'growth') return r.change_7d === null ? -999 : r.change_7d;
      if (k === 'age') return r.age_days === null ? -1 : r.age_days;
      if (k === 'farm') return r.farm_score;
      if (k === 'readiness') return r.readiness;
      if (k === 'density') return v.implied / r.tvl_usd;
      if (k === 'expected') return v.implied * r.launch_probability;
      if (k === 'probability') return r.launch_probability;
      return -v.rank;
    }
    return list.slice().sort(function (a, b) { return val(b) - val(a) || a.rank - b.rank; });
  }
  var evRankMap = {};
  rows.slice().sort(function (a, b) { return b.expected_value_usd - a.expected_value_usd; }).forEach(function (r, i) { evRankMap[r.slug] = i + 1; });
  function renderBoard() {
    var q = state.search.trim().toLowerCase();
    var view = viewRows();
    var effMax = view.reduce(function (s, v) { return Math.max(s, v.implied); }, 1);
    var list = view.filter(function (v) {
      var r = v.r;
      if (state.watchlistOnly && r.tier !== 'Watchlist') return false;
      if (state.category && (r.category || 'Uncategorised') !== state.category) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.tier && r.tier !== state.tier) return false;
      if (state.momentum && r.momentum !== state.momentum) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      return true;
    });
    list = sorted(list);
    var shownImplied = list.reduce(function (s, v) { return s + v.implied; }, 0);
    var shownEv = list.reduce(function (s, v) { return s + v.implied * v.r.launch_probability; }, 0);
    var evView = state.sort === 'expected';
    $('result-count').textContent = 'Showing ' + list.length + ' of ' + rows.length + ' protocols · ' + money(shownImplied) + ' of implied value in view' +
      (evView ? ' · ' + moneyR(shownEv) + ' of expected value (rank column shows EV position)' : '') +
      (sandboxActive() ? ' · sandbox prices (' + R.model_version + ' rank in each row)' : '') +
      (state.category || state.chain || state.tier || state.momentum || q ? ' · filters active' : '');
    if (!list.length) {
      $('board-body').innerHTML = '<tr><td colspan="9" class="empty-state">No protocols match — loosen a filter or clear the search.</td></tr>';
      return;
    }
    $('board-body').innerHTML = list.map(function (v, idx) {
      var r = v.r;
      var g = r.change_7d;
      var gCls = g === null ? '' : g >= 0 ? 'up' : 'down';
      var rankCell = evView ? (idx + 1) : v.rank;
      var sub = r.slug + (evView ? ' · implied #' + r.rank : '') + (sandboxActive() ? ' · Compass #' + r.rank : ''), chs = '', ci = 0;
      if (sub.length > 40) sub = r.slug.slice(0, 39 - sub.length + r.slug.length) + '…' + sub.slice(r.slug.length);
      while (ci < r.chains.length && sub.length + chs.length + r.chains[ci].length < (ci ? 32 : 34)) { chs += (ci ? ', ' : '') + r.chains[ci]; ci++; }
      if (ci) sub += ' · ' + chs + (r.chains.length > ci ? ' +' + (r.chains.length - ci) : '');
      return '<tr tabindex="0" data-slug="' + esc(r.slug) + '" aria-label="Open detail for ' + esc(r.name) + '"' + (state.selected === r.slug ? ' class="selected"' : '') + '>' +
        '<td><span class="rank' + (rankCell <= 3 ? ' top' : '') + '">' + rankCell + '</span></td>' +
        '<td><span class="proto-name">' + esc(r.name) + '</span>' + tierBadge(r) + '<span class="proto-slug">' + esc(sub) + '</span></td>' +
        '<td>' + esc(r.category || 'Uncategorised') + '</td>' +
        '<td>' + money(r.tvl_usd) + '</td>' +
        '<td class="' + gCls + '">' + pct(g) + '</td>' +
        '<td>' + ageText(r.age_days) + '</td>' +
        '<td>' + r.model.multiple.toFixed(3) + 'x</td>' +
        '<td><span class="implied">' + money(v.implied) + '</span><span class="implied-bar"><i style="width:' + Math.max(1.5, (v.implied / effMax) * 100) + '%"></i></span><span class="prob-line">launch <b>' + Math.round(r.launch_probability * 100) + '%</b> · EV ' + moneyR(v.implied * r.launch_probability) + ' (EV #' + evRankMap[r.slug] + ')</span></td>' +
        '<td><span class="score">' + r.farm_score + '</span> <span class="momentum ' + esc(r.momentum) + '">' + esc(r.momentum) + '</span></td></tr>';
    }).join('');
    bindRows($('board-body'));
  }
  // Rows open their detail by click, Enter or Space, through the #/p/<slug> hash.
  function openDetail(slug, from) {
    state.opener = from;
    if (window.location.hash === '#/p/' + slug) showDetail(slug, true);
    else window.location.hash = '#/p/' + slug;
  }
  function bindRows(scope) {
    [].forEach.call(scope.querySelectorAll('tr[data-slug]'), function (tr) {
      var slug = tr.getAttribute('data-slug');
      tr.addEventListener('click', function () { openDetail(slug, scope.id); });
      tr.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(slug, scope.id); }
      });
    });
  }
  function hideDetail() {
    var slug = state.selected;
    $('detail').hidden = true;
    state.selected = null;
    renderBoard();
    if (slug) {
      var tr = $(state.opener || 'board-body').querySelector('tr[data-slug="' + slug + '"]');
      if (tr) tr.focus();
    }
  }
  function wfRow(label, value, display, base) {
    // Bars encode log-deviation from ×1 (centre = no effect).
    var cls = base ? 'wf-fill base' : value < 1 ? 'wf-fill neg' : 'wf-fill';
    var left, width;
    if (base) { left = 0; width = Math.min(100, value * 100); }
    else {
      var dev = Math.min(50, Math.abs(Math.log10(value)) / 0.3 * 50);
      left = value < 1 ? 50 - dev : 50;
      width = dev;
    }
    return '<div class="wf-row"><span class="wf-label">' + label + '</span><span class="wf-track"><span class="' + cls + '" style="left:' + left.toFixed(1) + '%;width:' + width.toFixed(1) + '%"></span></span><span class="wf-val">' + display + '</span></div>';
  }
  function stepHtml(step) {
    var costAt = step.indexOf(' Cost: ');
    var timeAt = step.indexOf(' Time: ');
    var text = costAt >= 0 ? step.slice(0, costAt) : step;
    var cost = costAt >= 0 && timeAt > costAt ? step.slice(costAt + 7, timeAt) : '';
    var time = timeAt >= 0 ? step.slice(timeAt + 7).replace(/\.$/, '') : '';
    return '<li>' + esc(text) + '<div class="step-meta">' +
      (cost ? '<span class="chip">Cost: ' + esc(cost) + '</span>' : '') +
      (time ? '<span class="chip time">Time: ' + esc(time) + '</span>' : '') + '</div></li>';
  }
  // Farm economics: capital-weighted gross = EV x share x (capital / $150) / wallets.
  function farmEconHtml(r, effImplied) {
    var ev = effImplied * r.launch_probability;
    var share = 0.05;
    var wallets = 20000;
    var weight = r.farm_capital_usd / 150;
    var grossEven = (ev * share) / wallets;
    var gross = grossEven * weight;
    var cheapChains = ['Base', 'Arbitrum', 'Optimism', 'Polygon', 'BSC', 'Solana', 'Avalanche', 'Linea', 'Scroll', 'zkSync Era', 'Mantle', 'Blast', 'Sonic', 'Berachain', 'Unichain', 'Katana', 'Stable', 'Morph', 'Arc', 'Tempo', 'Hyperliquid L1'];
    var hasCheap = r.chains.some(function (c) { return cheapChains.indexOf(c) >= 0; });
    var perTx = hasCheap ? 0.35 : 4.5;
    var gasEst = Math.round(14 * perTx * 10) / 10;
    var net = gross - gasEst;
    var breakeven = (gasEst * wallets) / (effImplied * share * weight);
    var shares = [0.02, 0.05, 0.10];
    var walletCounts = [5000, 20000, 50000];
    var grid = '<table class="econ-grid"><tr><th>Net / wallet ×' + weight.toFixed(1) + '</th>' + walletCounts.map(function (w) { return '<th>' + (w / 1000) + 'k wallets</th>'; }).join('') + '</tr>' +
      shares.map(function (s, si) {
        return '<tr><th>' + Math.round(s * 100) + '% share</th>' + walletCounts.map(function (w, wi) {
          var n = (ev * s * weight) / w - gasEst;
          return '<td class="' + (n >= 0 ? 'pos' : 'neg') + (si === 1 && wi === 1 ? ' center-cell' : '') + '">' + moneyR(n) + '</td>';
        }).join('') + '</tr>';
      }).join('') + '</table>';
    var verdict = breakeven >= 1
      ? 'Even a certain launch would not cover the gas at this capture rate — on these assumptions this plan does not pencil out.'
      : 'At that weighted capture rate the plan breaks even if the true launch probability exceeds <b>' + (breakeven * 100).toFixed(1) + '%</b> — the fitted probability here is ' + Math.round(r.launch_probability * 100) + '%, so the centre case ' + (net >= 0 ? 'clears the bar' : 'falls short') + '.';
    return '<div class="farm-econ"><b>Farm economics, assumptions stated.</b> This plan deploys <b>$' + r.farm_capital_usd + '</b> (recoverable; only gas is spent — about 14 transactions on ' + (hasCheap ? 'its cheapest chain' : 'Ethereum mainnet') + ' ≈ $' + gasEst + ' over the plan). If a launch distributes <b>5%</b> of its value to farmers across <b>20,000</b> comparable wallets, an even split pays EV ' + moneyR(ev) + ' × 5% / 20,000 ≈ <b>' + moneyR(grossEven) + '</b>. Drops usually weight by capital deployed, so this plan\'s <b>$' + r.farm_capital_usd + '</b> against a $150 benchmark farmer captures <b>×' + weight.toFixed(1) + '</b> of an even split: expected gross ≈ <b>' + moneyR(gross) + '</b>, net of gas ≈ <b>' + moneyR(net) + '</b>. ' + verdict + ' The grid stress-tests share × wallets at this plan\'s capital weight (outlined = centre case); a flat, unweighted drop would pay the even-split figure instead.' + grid + '</div>';
  }
  function peersHtml(r) {
    var entry = (R.category_peers || []).filter(function (c) { return c.category === (r.category || 'Uncategorised'); })[0];
    if (!entry || !entry.peers.length) return '<p class="mini-note">No live comps in this category at the $10M TVL floor — the global median prices this row.</p>';
    return '<p class="mini-note">Live peers behind that multiple (largest first): ' +
      entry.peers.map(function (p) { return '<b>' + esc(p.name) + '</b> ' + p.ratio.toFixed(2) + 'x on ' + money(p.tvl_usd) + ' TVL'; }).join(' · ') + '.</p>';
  }
  function showDetail(slug, scroll) {
    var r = bySlug[slug];
    if (!r) return;
    state.selected = slug;
    var m = r.model;
    var priced = sandboxActive() ? priceWith(r, sandbox) : null;
    var eff = priced || { implied: r.implied_value_usd, sublinear: m.sublinear, growth_factor: m.growth_factor, age_factor: m.age_factor, breadth_factor: m.breadth_factor };
    var effImplied = eff.implied, effSub = eff.sublinear, effGrowth = eff.growth_factor, effAge = eff.age_factor, effBreadth = eff.breadth_factor;
    var baseValue = r.tvl_usd * m.multiple;
    var density = (effImplied / r.tvl_usd).toFixed(3);
    var range = rankRange(r);
    var evRank = evRankMap[r.slug];
    var facts = [
      ['Rank', '#' + r.rank + ' of ' + rows.length + ' (by implied value) · #' + evRank + ' by expected value'],
      ['Tier', r.tier],
      ['Category', r.category || 'Uncategorised'],
      ['Chains', r.chains.join(', ') || '—'],
      ['TVL', moneyFull(r.tvl_usd)],
      ['7-day TVL change', pct(r.change_7d) + ' (' + r.momentum + ')'],
      ['Tracked since', r.listed_at || 'not in snapshot'],
      ['Age with no token recorded', ageText(r.age_days)],
      ['Token record', 'none in snapshot (no mcap, gecko id or symbol)'],
      ['Data confidence', r.confidence + (r.confidence === 'A' ? ' — age and growth both reported' : ' — a field is missing, priced neutrally')],
      ['Launch readiness', r.readiness + ' / 100'],
      ['Farm score', r.farm_score + ' / 100'],
      ['Rank under growth sweep', range[0] === range[1] ? 'holds at #' + range[0] + ' (growth weight 0 to 0.7)' : '#' + range[0] + ' – #' + range[1] + ' (growth weight 0 to 0.7)'],
      ['Launch probability (fitted)', Math.round(r.launch_probability * 100) + '% — logistic fit on the snapshot, cross-validated AUC ' + R.launch_model.auc + (r.launch_probability_no_missing_flag !== undefined ? '; ' + Math.round(r.launch_probability_no_missing_flag * 100) + '% without the missing-listing-date adjustment (no listing date on record — the model reads that as an older, backfilled listing)' : '')],
      ['Expected value', moneyR(effImplied * r.launch_probability) + (priced ? ' (sandbox implied × probability)' : ' (implied × probability)')],
      ['Implied value per $1 TVL', '$' + density],
    ];
    $('detail').hidden = false;
    $('detail').innerHTML =
      '<div class="detail-head"><div><h2>#' + r.rank + ' · ' + esc(r.name) + tierBadge(r) + '</h2>' +
      '<p class="panel-sub">' + esc(r.slug) + ' · ' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ')) + '</p></div>' +
      '<div class="detail-value"><div class="big">' + money(effImplied) + '</div><div class="band">' + (priced ? 'sandbox price · ' + R.model_version + ': ' + money(r.implied_value_usd) : 'implied launch value · band ' + money(r.band_low_usd) + ' – ' + money(r.band_high_usd)) + '</div>' +
      '<button class="close-detail" id="close-detail" type="button">Close detail</button></div></div>' +
      '<div class="detail-grid"><div><h3>The pricing, factor by factor</h3>' +
      '<p class="mini-note">TVL × ' + m.multiple.toFixed(3) + 'x category multiple = ' + money(baseValue) + ' before adjustments. The multiple is the ' + esc(r.category || 'global') + ' trimmed geometric mean of live mcap/TVL' + (m.comp_median_ratio === null ? ' (no live comps, global median used)' : ' (median ' + m.comp_median_ratio.toFixed(3) + ' across ' + m.comp_live_n + (m.comp_live_n === 1 ? ' live comp — a single peer, so shrinkage does most of the work' : ' live comps') + ')') + ', shrunk toward the global median ' + R.global_median + ' in log space. Factor bars show log-deviation from ×1.00 (centre = no effect).</p>' +
      peersHtml(r) +
      '<div class="waterfall">' +
      wfRow('Category multiple', m.multiple, m.multiple.toFixed(3) + 'x', true) +
      wfRow('Sublinear TVL scale', effSub, '×' + effSub.toFixed(3), false) +
      wfRow('7-day growth (tanh-damped)', effGrowth, '×' + effGrowth.toFixed(3), false) +
      wfRow('Log-age maturity', effAge, '×' + effAge.toFixed(3), false) +
      wfRow('Chain breadth (' + r.chains.length + ' chains)', effBreadth, '×' + effBreadth.toFixed(3), false) +
      '</div>' +
      '<p class="mini-note">' + money(r.tvl_usd) + ' × ' + m.multiple.toFixed(3) + ' × ' + effSub.toFixed(3) + ' × ' + effGrowth.toFixed(3) + ' × ' + effAge.toFixed(3) + ' × ' + effBreadth.toFixed(3) + ' = <b>' + moneyFull(effImplied) + '</b>. Band: ×' + M.band_low + ' to ×' + M.band_high + ' for comp dispersion.</p>' +
      '<table class="fact-table">' + facts.map(function (f) { return '<tr><td>' + f[0] + '</td><td>' + esc(f[1]) + '</td></tr>'; }).join('') + '</table></div>' +
      '<div><h3>Farm plan — ' + r.farm_steps.length + ' steps, with costs and times</h3>' +
      '<p class="mini-note">Sized from this protocol\'s record — category, chains and their gas, TVL tier, age; readiness ' + r.readiness + '/100 sets the holding window.</p>' +
      farmEconHtml(r, effImplied) +
      '<ol class="farm-steps">' + r.farm_steps.map(stepHtml).join('') + '</ol></div></div>';
    $('close-detail').addEventListener('click', function () { window.location.hash = '#/board'; });
    [].forEach.call($('board-body').querySelectorAll('tr'), function (tr) {
      tr.className = tr.getAttribute('data-slug') === slug ? 'selected' : '';
    });
    if (scroll) $('detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  $('live-table').innerHTML =
    '<thead><tr><th>Protocol</th><th>Category</th><th>TVL</th><th>Market cap</th><th>mcap / TVL</th><th>7-day</th></tr></thead><tbody>' +
    R.live.map(function (p) {
      var g = p.change_7d;
      return '<tr><td>' + esc(p.name) + '</td><td>' + esc(p.category || '—') + '</td><td>' + money(p.tvl_usd) + '</td><td>' + money(p.mcap_usd) + '</td><td>' + p.ratio.toFixed(3) + 'x</td><td class="' + (g === null ? '' : g >= 0 ? 'up' : 'down') + '">' + pct(g) + '</td></tr>';
    }).join('') + '</tbody>';
  $('foot-source').textContent = 'Source: ' + R.source + ' · Snapshot date ' + R.as_of + ' · Model ' + R.model_version + '.';
  (function () {
    var T10 = ' fill="#8b96b0" font-size="10"', T11 = ' fill="#8b96b0" font-size="11"';
    var V = R.validation;
    var metrics = [
      ['Leave-one-out n', String(V.n), 'live tokens repriced without themselves'],
      ['Median log error', V.median_abs_log_error.toFixed(2) + ' dex', 'typical miss ≈ ' + Math.pow(10, V.median_abs_log_error).toFixed(1) + 'x — crypto comps are dispersed'],
      ['Within 2x', Math.round(V.within_2x_share * 100) + '%', 'global-median baseline: ' + Math.round(V.baseline_within_2x_share * 100) + '% — comps add rank order, not point accuracy'],
      ['Top-10 precision', V.top10_precision + ' / 10', 'predicted top 10 landing in the actual top 20'],
      ['Rank correlation', V.spearman.toFixed(2), 'predicted vs actual market cap, Spearman'],
    ];
    $('validation-metrics').innerHTML = '<div class="metric-row">' + metrics.map(function (m) {
      return '<div class="metric"><div class="mv">' + m[1] + '</div><div class="ml"><b>' + m[0] + '</b><br>' + m[2] + '</div></div>';
    }).join('') + '</div>';
    var pts = V.points;
    var lo = Math.min.apply(null, pts.map(function (p) { return Math.log10(Math.min(p.actual_usd, p.predicted_usd)); }));
    var hi = Math.max.apply(null, pts.map(function (p) { return Math.log10(Math.max(p.actual_usd, p.predicted_usd)); }));
    var W = 520, H = 340, pad = 56;
    var X = function (v) { return pad + ((v - lo) / (hi - lo)) * (W - pad - 12); };
    var Y = function (v) { return H - pad - ((v - lo) / (hi - lo)) * (H - pad - 12); };
    var d2 = Math.log10(2);
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Leave-one-out predicted against actual market cap" style="width:100%;height:auto">';
    svg += '<line x1="' + X(lo) + '" y1="' + Y(lo) + '" x2="' + X(hi) + '" y2="' + Y(hi) + '" stroke="#e8b64c" stroke-width="1.5"/>';
    svg += '<line x1="' + X(lo) + '" y1="' + Y(lo + d2) + '" x2="' + X(hi - d2) + '" y2="' + Y(hi) + '" stroke="#3a4560" stroke-dasharray="4 4"/>';
    svg += '<line x1="' + X(lo + d2) + '" y1="' + Y(lo) + '" x2="' + X(hi) + '" y2="' + Y(hi - d2) + '" stroke="#3a4560" stroke-dasharray="4 4"/>';
    pts.forEach(function (p) {
      svg += '<circle cx="' + X(Math.log10(p.actual_usd)).toFixed(1) + '" cy="' + Y(Math.log10(p.predicted_usd)).toFixed(1) + '" r="3" fill="#3ec6b8" fill-opacity="0.75"><title>' + esc(p.name) + ': actual ' + money(p.actual_usd) + ', predicted ' + money(p.predicted_usd) + '</title></circle>';
    });
    [7, 8, 9, 10].forEach(function (e) {
      if (e < lo || e > hi) return;
      svg += '<line x1="' + X(e) + '" y1="' + (H - pad) + '" x2="' + X(e) + '" y2="' + (H - pad + 5) + '" stroke="#8b96b0"/><text x="' + X(e) + '" y="' + (H - pad + 17) + '"' + T10 + ' text-anchor="middle">' + money(Math.pow(10, e)) + '</text>';
      svg += '<line x1="' + (pad - 5) + '" y1="' + Y(e) + '" x2="' + pad + '" y2="' + Y(e) + '" stroke="#8b96b0"/><text x="' + (pad - 8) + '" y="' + (Y(e) + 3) + '"' + T10 + ' text-anchor="end">' + money(Math.pow(10, e)) + '</text>';
    });
    svg += '<text x="' + (W - 10) + '" y="' + (H - 12) + '"' + T11 + ' text-anchor="end">actual market cap →</text>';
    svg += '<text x="12" y="18"' + T11 + '>predicted (leave-one-out) ↑</text>';
    svg += '<text x="' + (X(hi) - 8) + '" y="' + (Y(hi) + 28) + '" fill="#e8b64c" font-size="11" text-anchor="end">exact</text></svg>';
    $('validation-scatter').innerHTML = svg + '<p class="mini-note">Each dot is a live token priced without seeing itself; dashed lines are the 2x corridor. The spread is the uncertainty the board\'s ×' + M.band_low + '–×' + M.band_high + ' bands carry.</p>';
    var L = R.launch_model;
    $('launch-note').textContent = 'Logistic regression on all ' + L.trained_on + ' snapshot protocols (label: records a token). 5-fold CV AUC ' + L.auc + ', Brier ' + L.brier + ' vs a ' + Math.round(L.base_rate * 100) + '% base rate; features chosen by that CV (5 scored AUC 0.704, the shipped 9 score ' + L.auc + '). Strongest feature, counterintuitively: a missing listing date raises the probability — DefiLlama backfilled older listings without dates and 79% of those record a token, so it acts as an age proxy; detail views disclose its effect per protocol. The category base rate is leave-one-out.';
    $('launch-table').innerHTML =
      '<thead><tr><th>Feature</th><th>Weight</th><th>Reads as</th></tr></thead><tbody>' +
      L.coefficients.map(function (c) {
        var reads = c.feature.indexOf('base rate') >= 0 ? 'categories where tokens are common launch more' :
          c.feature.indexOf('momentum') >= 0 ? 'cross-sectionally, fading TVL correlates with a token already recorded' :
          c.feature.indexOf('missing') >= 0 ? 'no listing date on record — mostly older backfilled listings, 79% of which record a token' :
          c.feature.indexOf('vs category') >= 0 ? 'standing out inside its own category matters, not just raw size' :
          c.weight > 0 ? 'higher → more likely to record a token' : 'higher → less likely';
        return '<tr><td>' + esc(c.feature) + '</td><td>' + c.weight.toFixed(3) + '</td><td>' + reads + '</td></tr>';
      }).join('') + '</tbody>';
    var CW = 520, CH = 240, cpad = 40;
    var CX = function (v) { return cpad + v * (CW - cpad - 14); };
    var CY = function (v) { return CH - cpad - v * (CH - cpad - 14); };
    var csvg = '<svg viewBox="0 0 ' + CW + ' ' + CH + '" role="img" aria-label="Launch probability calibration" style="width:100%;height:auto">';
    csvg += '<line x1="' + CX(0) + '" y1="' + CY(0) + '" x2="' + CX(1) + '" y2="' + CY(1) + '" stroke="#e8b64c" stroke-width="1.5" stroke-dasharray="5 4"/>';
    L.calibration.forEach(function (b) {
      if (!b.n) return;
      csvg += '<circle cx="' + CX(b.predicted).toFixed(1) + '" cy="' + CY(b.observed).toFixed(1) + '" r="5" fill="#3ec6b8" fill-opacity="0.85"><title>' + b.bin + ': predicted ' + Math.round(b.predicted * 100) + '%, observed ' + Math.round(b.observed * 100) + '% (n=' + b.n + ')</title></circle>';
      csvg += '<text x="' + CX(b.predicted).toFixed(1) + '" y="' + (CY(b.observed) - 10).toFixed(1) + '"' + T10 + ' text-anchor="middle">' + Math.round(b.observed * 100) + '%</text>';
    });
    [0, 0.5, 1].forEach(function (v) {
      csvg += '<line x1="' + CX(v) + '" y1="' + (CH - cpad) + '" x2="' + CX(v) + '" y2="' + (CH - cpad + 5) + '" stroke="#8b96b0"/><text x="' + CX(v) + '" y="' + (CH - cpad + 17) + '"' + T10 + ' text-anchor="middle">' + Math.round(v * 100) + '%</text>';
      csvg += '<line x1="' + (cpad - 5) + '" y1="' + CY(v) + '" x2="' + cpad + '" y2="' + CY(v) + '" stroke="#8b96b0"/><text x="' + (cpad - 8) + '" y="' + (CY(v) + 3) + '"' + T10 + ' text-anchor="end">' + Math.round(v * 100) + '%</text>';
    });
    csvg += '<text x="' + (CW - 10) + '" y="' + (CH - 12) + '"' + T11 + ' text-anchor="end">predicted probability →</text>';
    csvg += '<text x="48" y="18"' + T11 + '>observed token-record rate ↑</text></svg>';
    $('calibration').innerHTML = '<h4>Calibration (out-of-fold)</h4>' + csvg + '<p class="mini-note">Each dot is a held-out probability quintile: mean prediction vs the share that records a token. Dots on the diagonal mean a "30%" happens about 30% of the time — the board\'s expected values lean on that.</p>';
    var bins = new Array(10).fill(0);
    rows.forEach(function (r) { bins[Math.min(9, Math.floor(r.launch_probability * 10))]++; });
    var bmax = Math.max.apply(null, bins), HW = 520, HH = 150, hpad = 34, bw = (HW - hpad - 10) / 10;
    var hsvg = '<svg viewBox="0 0 ' + HW + ' ' + HH + '" role="img" aria-label="Launch probability distribution" style="width:100%;height:auto">';
    bins.forEach(function (n, i) {
      var h = (n / bmax) * (HH - hpad - 32), cx = (hpad + i * bw + bw / 2).toFixed(1);
      hsvg += '<rect x="' + (hpad + i * bw + 2).toFixed(1) + '" y="' + (HH - hpad - h).toFixed(1) + '" width="' + (bw - 4).toFixed(1) + '" height="' + h.toFixed(1) + '" fill="#3ec6b8" fill-opacity="0.8"><title>' + (i * 10) + '–' + (i * 10 + 10) + '%: ' + n + ' protocols</title></rect>';
      hsvg += '<text x="' + cx + '" y="' + (HH - hpad - h - 4).toFixed(1) + '" fill="#8b96b0" font-size="9.5" text-anchor="middle">' + n + '</text><text x="' + cx + '" y="' + (HH - hpad + 14) + '" fill="#8b96b0" font-size="9.5" text-anchor="middle">' + (i * 10) + '%</text>';
    });
    hsvg += '<text x="10" y="14"' + T11 + '>board protocols per probability band ↑</text></svg>';
    $('prob-dist').innerHTML = '<h4>Where the board sits</h4>' + hsvg + '<p class="mini-note">Fitted probabilities across all ' + rows.length + ' ranked protocols — mostly long shots, priced by the expected-value view rather than hidden.</p>';
  })();
  var ledgerState = { search: '', klass: '' };
  var KLASS_LABEL = { ranked: 'Ranked', 'live-comp': 'Live comp', 'token-no-comp': 'Token, under floor', 'token-unpriced': 'Token unpriced', product: 'Product set aside' };
  (function () {
    var counts = {};
    R.ledger.forEach(function (x) { counts[x.klass] = (counts[x.klass] || 0) + 1; });
    $('ledger-counts').innerHTML = Object.keys(KLASS_LABEL).map(function (k) {
      return '<span>' + KLASS_LABEL[k] + ' <b>' + (counts[k] || 0) + '</b></span>';
    }).join('') + '<span>Total <b>' + R.ledger.length + '</b></span>';
  })();
  function renderLedger() {
    var q = ledgerState.search.trim().toLowerCase();
    var list = R.ledger.filter(function (x) {
      if (ledgerState.klass && x.klass !== ledgerState.klass) return false;
      if (q && x.name.toLowerCase().indexOf(q) < 0 && x.slug.indexOf(q) < 0) return false;
      return true;
    });
    var shown = list.slice(0, 120);
    $('ledger-count').textContent = 'Showing ' + shown.length + ' of ' + list.length + ' matching protocols (largest TVL first)' + (list.length > shown.length ? ' — refine the search to see the rest' : '');
    $('ledger-table').innerHTML =
      '<thead><tr><th>Protocol</th><th>Category</th><th>TVL</th><th>Class</th><th>Why</th></tr></thead><tbody>' +
      (shown.length ? '' : '<tr><td colspan="5" class="empty-state">No protocols match — clear the search or pick another class.</td></tr>') +
      shown.map(function (x) {
        var ranked = x.klass === 'ranked';
        return '<tr' + (ranked ? ' tabindex="0" data-slug="' + esc(x.slug) + '" aria-label="Open detail for ' + esc(x.name) + '"' : '') + '><td>' + esc(x.name) + '<span class="proto-slug">' + esc(x.slug) + '</span></td><td>' + esc(x.category || '—') + '</td><td>' + money(x.tvl_usd) + '</td><td><span class="klass ' + x.klass + '">' + KLASS_LABEL[x.klass] + '</span></td><td>' + esc(x.detail) + (ranked ? ' — open detail' : '') + '</td></tr>';
      }).join('') + '</tbody>';
    bindRows($('ledger-table'));
  }
  $('l-search').addEventListener('input', function (e) { ledgerState.search = e.target.value; renderLedger(); });
  $('l-class').addEventListener('change', function (e) { ledgerState.klass = e.target.value; renderLedger(); });
  renderLedger();
  function bind(id, key, isCheck) {
    $(id).addEventListener('input', function (e) {
      state[key] = isCheck ? e.target.checked : e.target.value;
      renderBoard();
    });
  }
  bind('f-search', 'search');
  bind('f-category', 'category');
  bind('f-chain', 'chain');
  bind('f-tier', 'tier');
  bind('f-momentum', 'momentum');
  bind('f-sort', 'sort');
  bind('f-watchlist', 'watchlistOnly', true);
  function syncSortUI() {
    $('f-sort').value = state.sort;
    $('rv-implied').className = 'rv-btn' + (state.sort === 'expected' ? '' : ' active');
    $('rv-ev').className = 'rv-btn' + (state.sort === 'expected' ? ' active' : '');
    [].forEach.call(document.querySelectorAll('th[data-sort]'), function (th) {
      var on = th.getAttribute('data-sort') === state.sort || (state.sort === 'expected' && th.textContent === 'Rank');
      th.className = on ? 'sorted' : '';
      th.setAttribute('aria-sort', on ? 'descending' : 'none');
    });
  }
  $('f-sort').addEventListener('input', syncSortUI);
  $('rv-implied').addEventListener('click', function () { state.sort = 'rank'; syncSortUI(); renderBoard(); });
  $('rv-ev').addEventListener('click', function () { state.sort = 'expected'; syncSortUI(); renderBoard(); });
  [].forEach.call(document.querySelectorAll('th[data-sort]'), function (th) {
    th.addEventListener('click', function () {
      state.sort = th.getAttribute('data-sort');
      syncSortUI();
      renderBoard();
    });
  });
  syncSortUI();
  (function () {
    function ranksAt(p) {
      var priced = rows.map(function (r) { return { slug: r.slug, v: priceWith(r, p).implied }; });
      priced.sort(function (a, b) { return b.v - a.v; });
      var out = {};
      priced.forEach(function (x, i) { out[x.slug] = i + 1; });
      return { ranks: out, top10: priced.slice(0, 10).map(function (x) { return x.slug; }) };
    }
    var base = ranksAt(CANON);
    var variants = [[0, CANON.sub, CANON.age], [0.7, CANON.sub, CANON.age], [CANON.growth, 0, CANON.age], [CANON.growth, 0.16, CANON.age], [CANON.growth, CANON.sub, 0], [CANON.growth, CANON.sub, 0.5]];
    var minRho = 1, minOverlap = 10, n = rows.length;
    variants.forEach(function (t) {
      var v = ranksAt({ growth: t[0], sub: t[1], age: t[2] });
      var d2 = 0;
      rows.forEach(function (r) { var d = base.ranks[r.slug] - v.ranks[r.slug]; d2 += d * d; });
      var rho = 1 - (6 * d2) / (n * (n * n - 1));
      var overlap = v.top10.filter(function (s) { return base.top10.indexOf(s) >= 0; }).length;
      if (rho < minRho) minRho = rho;
      if (overlap < minOverlap) minOverlap = overlap;
    });
    $('stability-note').textContent = 'Stability check (computed live): sweeping any one factor across its plausible range keeps rank correlation at ' + minRho.toFixed(2) + '+ and at least ' + minOverlap + ' of the top 10 in place — TVL and the comps drive the ranking, not any one dial.';
  })();
  function syncSandbox() {
    [['growth', 'sb-growth'], ['sub', 'sb-sub'], ['age', 'sb-age']].forEach(function (p) {
      $(p[1]).value = sandbox[p[0]];
      $(p[1] + '-out').textContent = sandbox[p[0]].toFixed(2);
    });
    $('sb-active').hidden = !sandboxActive();
    renderBoard();
    if (state.selected) showDetail(state.selected, false);
  }
  [['growth', 'sb-growth'], ['sub', 'sb-sub'], ['age', 'sb-age']].forEach(function (p) {
    $(p[1]).addEventListener('input', function (e) { sandbox[p[0]] = parseFloat(e.target.value); syncSandbox(); });
  });
  $('sb-reset').addEventListener('click', function () {
    sandbox = { growth: CANON.growth, sub: CANON.sub, age: CANON.age };
    syncSandbox();
  });
  // Hash routes: #/p/<slug> detail; #/board closes it; #/board?.. presets filters.
  function applyHash() {
    var h = window.location.hash || '';
    if (h.indexOf('#/p/') === 0) {
      showDetail(h.slice(4), true);
      return;
    }
    if (h.indexOf('#/board?') === 0) {
      var params = {};
      h.slice(8).split('&').forEach(function (pair) {
        var kv = pair.split('=');
        if (kv.length === 2) params[kv[0]] = decodeURIComponent(kv[1]);
      });
      [['category', 'f-category'], ['chain', 'f-chain'], ['tier', 'f-tier'], ['momentum', 'f-momentum']].forEach(function (p) {
        if (params[p[0]]) { state[p[0]] = params[p[0]]; $(p[1]).value = params[p[0]]; }
      });
      if (params.sort) { state.sort = params.sort; syncSortUI(); }
      if (params.watchlist) { state.watchlistOnly = true; $('f-watchlist').checked = true; }
      renderBoard();
      return;
    }
    hideDetail();
  }
  syncSandbox();
  applyHash();
  window.addEventListener('hashchange', applyHash);
})();
