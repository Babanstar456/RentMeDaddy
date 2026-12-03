/* Homes: filters + server-side pagination, all state in the URL. */
(() => {
  'use strict';
  const { $, $$, esc, money, api, seg, MAX_OPTS, prefs, savePrefs, pager, cardHTML, alertMe, resultsMap } = window.RMD;
  let view = 'list', lastResults = [];
  const FIELDS = { localities: '#fLocality', bhk: '#fBhk', maxPrice: '#fMax', furnishing: '#fFurnish', verdict: '#fVerdict', sort: '#fSort', pageSize: '#fPerPage' };

  let state = readUrl();
  let fMode;

  function readUrl() {
    const q = new URLSearchParams(location.search);
    return {
      mode: q.get('mode') === 'buy' ? 'buy' : (q.get('mode') === 'rent' ? 'rent' : prefs.mode),
      localities: q.get('localities') || '', bhk: q.get('bhk') || '', maxPrice: q.get('maxPrice') || '',
      furnishing: q.get('furnishing') || '', verdict: q.get('verdict') || '', sort: q.get('sort') || 'deal',
      pageSize: ['12', '24', '48'].includes(q.get('pageSize')) ? q.get('pageSize') : '12',
      page: Math.max(Number(q.get('page')) || 1, 1),
    };
  }

  function urlFor(s) {
    const q = new URLSearchParams();
    const defaults = { sort: 'deal', pageSize: '12', page: 1 };
    Object.entries(s).forEach(([k, v]) => { if (v !== '' && v != null && defaults[k] !== v) q.set(k, v); });
    return '/homes' + (q.toString() ? '?' + q : '');
  }

  function fillMaxOptions(mode) {
    $('#fMax').innerHTML = '<option value="">No max price</option>' + MAX_OPTS[mode].map((v) => `<option value="${v}">Up to ${money(v, mode)}</option>`).join('');
  }

  function syncControls() {
    fMode.set(state.mode);
    fillMaxOptions(state.mode);
    Object.entries(FIELDS).forEach(([k, sel]) => {
      const el = $(sel);
      el.value = state[k];
      if (el.value !== String(state[k])) el.value = ''; // unknown value → reset
    });
  }

  function readControls() {
    const s = { mode: fMode.get(), page: 1 };
    Object.entries(FIELDS).forEach(([k, sel]) => { s[k] = $(sel).value; });
    return s;
  }

  async function load({ push = false, scroll = false } = {}) {
    if (push) history.pushState(state, '', urlFor(state));
    const grid = $('#grid');
    grid.innerHTML = '<div class="skeleton"></div>'.repeat(Math.min(Number(state.pageSize), 6));
    const q = new URLSearchParams();
    Object.entries(state).forEach(([k, v]) => { if (v !== '' && v != null) q.set(k, v); });
    try {
      const data = await api('/api/listings?' + q);
      const totalPages = Math.max(Math.ceil(data.total / data.pageSize), 1);
      if (state.page > totalPages && data.total) { state.page = totalPages; return load({ push: false }); }
      lastResults = data.results;
      if (view === 'map') setTimeout(() => resultsMap($('#resultsMap'), lastResults));
      grid.innerHTML = data.total
        ? data.results.map(cardHTML).join('')
        : '<p class="empty">No homes match these filters. Try a higher max price or another locality.</p>';
      const from = (data.page - 1) * data.pageSize + 1, to = Math.min(data.page * data.pageSize, data.total);
      $('#resultsMeta').innerHTML = `<b>${data.total}</b> homes for ${state.mode}${data.total ? ` · showing ${from}–${to}` : ''}${data.median ? ` · median ${esc(money(data.median, state.mode))}` : ''} · ${data.source === 'magicbricks' ? 'live from MagicBricks' : 'sample listings'}${data.verdictsReady ? '' : ' · AI verdicts warming up…'}`;
      pager($('#pager'), {
        page: data.page, totalPages, total: data.total, label: 'homes',
        href: (n) => urlFor({ ...state, page: n }),
        onPage: (n) => { state.page = n; load({ push: true, scroll: true }); },
      });
      if (scroll) $('#filters').scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (!state.localities && !state.verdict) savePrefs({ mode: state.mode });
    } catch (err) {
      grid.innerHTML = `<p class="empty">${esc(err.message)}</p>`;
    }
  }

  api('/api/localities').then((locs) => {
    const sel = $('#fLocality');
    locs.slice().sort((a, b) => a.name.localeCompare(b.name)).forEach((l) =>
      sel.insertAdjacentHTML('beforeend', `<option value="${esc(l.id)}">${esc(l.name)} (${l.counts[state.mode] ?? 0})</option>`));
    fMode = seg($('#fMode'), state.mode, (v) => { fillMaxOptions(v); state = { ...readControls(), mode: v, maxPrice: '' }; load({ push: true }); });
    syncControls();
    $$('#filters select, #fPerPage').forEach((s) => s.addEventListener('change', () => { state = readControls(); load({ push: true }); }));
    $('#fReset').addEventListener('click', () => {
      state = { mode: state.mode, localities: '', bhk: '', maxPrice: '', furnishing: '', verdict: '', sort: 'deal', pageSize: state.pageSize, page: 1 };
      syncControls();
      load({ push: true });
    });
    addEventListener('popstate', () => { state = readUrl(); syncControls(); load(); });
    seg($('#viewToggle'), 'list', (v) => {
      view = v; $('#grid').hidden = v === 'map'; $('#resultsMap').hidden = v !== 'map';
      if (v === 'map') resultsMap($('#resultsMap'), lastResults);
    });
    $('#alertBtn').addEventListener('click', () => {
      const c = { category: 'residential', mode: state.mode };
      ['localities', 'bhk', 'maxPrice', 'furnishing', 'verdict'].forEach((k) => { if (state[k]) c[k] = state[k]; });
      alertMe(c);
    });
    load();
  });
})();
