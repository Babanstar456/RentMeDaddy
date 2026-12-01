/* Commercial search: offices, co-working, shops, showrooms, warehouses. */
(() => {
  'use strict';
  const { $, esc, api, money, searchPage, toast } = window.RMD;
  const BUDGETS = { rent: [15000, 30000, 50000, 100000, 200000, 500000, 1000000], buy: [2500000, 5000000, 10000000, 20000000, 50000000, 100000000] };
  const fillMax = (mode) => { const cur = $('#fMax').value; $('#fMax').innerHTML = '<option value="">Any budget</option>' + BUDGETS[mode].map((v) => `<option value="${v}">Up to ${money(v, mode)}${mode === 'rent' ? '/mo' : ''}</option>`).join(''); $('#fMax').value = cur; };
  const startMode = new URLSearchParams(location.search).get('mode') === 'buy' ? 'buy' : 'rent';
  fillMax(startMode);

  api('/api/localities').then((locs) => {
    $('#fLocality').insertAdjacentHTML('beforeend', locs.filter((l) => l.counts.commercial).sort((a, b) => a.name.localeCompare(b.name)).map((l) => `<option value="${esc(l.id)}">${esc(l.name)} (${l.counts.commercial})</option>`).join(''));
    const page = searchPage({
      category: 'commercial', path: '/commercial',
      fields: [
        { key: 'mode', el: '#fMode', type: 'seg', def: 'rent' },
        { key: 'ctype', el: '#fType', type: 'multi', def: '' },
        { key: 'localities', el: '#fLocality', type: 'select', def: '' },
        { key: 'maxPrice', el: '#fMax', type: 'select', def: '' },
        { key: 'minSqft', el: '#fSqft', type: 'select', def: '' },
        { key: 'minSeats', el: '#fSeats', type: 'select', def: '' },
        { key: 'furnishing', el: '#fFurnish', type: 'select', def: '' },
        { key: 'postedBy', el: '#fPosted', type: 'select', def: '' },
        { key: 'verified', el: '#fVerified', type: 'toggle', def: '' },
        { key: 'sort', el: '#fSort', type: 'select', def: 'deal' },
      ],
      onLoaded: (_d, st) => fillMax(st.mode || 'rent'),
    });

    $('#askForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const q = $('#askInput').value.trim() || $('#askInput').placeholder;
      try {
        const p = await api('/api/ai/parse', { query: q });
        if (p.category !== 'commercial') toast('Showing commercial spaces. For homes or PGs use the other tabs.');
        const mode = p.mode === 'buy' ? 'buy' : 'rent';
        fillMax(mode);
        const max = p.budget_max ? (BUDGETS[mode].find((v) => v >= p.budget_max) || BUDGETS[mode].at(-1)) : '';
        page.set({ mode, ctype: p.ctype || '', localities: p.localities[0] || '', maxPrice: max ? String(max) : '',
          minSqft: p.sqft ? String([300, 800, 1500, 3000, 6000].filter((v) => v <= p.sqft * 0.85).pop() || '') : '',
          minSeats: p.seats ? String([5, 10, 20, 50].filter((v) => v <= p.seats).pop() || '') : '', furnishing: p.furnishing || '' });
        $('#askUnderstood').innerHTML = p.understood.map((s) => `<span class="tag tag--accent">${esc(s)}</span>`).join(' ');
      } catch (err) { toast(err.message); }
    });
  });
})();
