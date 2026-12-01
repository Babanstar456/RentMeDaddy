/* PG & hostels search. */
(() => {
  'use strict';
  const { $, $$, esc, api, searchPage, toast } = window.RMD;

  Promise.all([api('/api/colleges'), api('/api/localities')]).then(([cols, locs]) => {
    $('#fCollege').insertAdjacentHTML('beforeend', cols.slice().sort((a, b) => a.name.localeCompare(b.name)).map((c) => `<option value="${esc(c.id)}">Near ${esc(c.name)}</option>`).join(''));
    $('#fLocality').insertAdjacentHTML('beforeend', locs.filter((l) => l.counts.pg).sort((a, b) => a.name.localeCompare(b.name)).map((l) => `<option value="${esc(l.id)}">${esc(l.name)} (${l.counts.pg})</option>`).join(''));

    const page = searchPage({
      category: 'pg', path: '/pg',
      fields: [
        { key: 'gender', el: '#fGender', type: 'seg', def: '' },
        { key: 'occupancy', el: '#fOcc', type: 'multi', def: '' },
        { key: 'college', el: '#fCollege', type: 'select', def: '' },
        { key: 'localities', el: '#fLocality', type: 'select', def: '' },
        { key: 'maxPrice', el: '#fMax', type: 'select', def: '' },
        { key: 'food', el: '#fFood', type: 'select', def: '' },
        { key: 'forWhom', el: '#fFor', type: 'select', def: '' },
        { key: 'amenities', el: '#fAmen', type: 'multi', def: '' },
        { key: 'ac', el: '#fAc', type: 'toggle', def: '' },
        { key: 'attachedBath', el: '#fBath', type: 'toggle', def: '' },
        { key: 'verified', el: '#fVerified', type: 'toggle', def: '' },
        { key: 'sort', el: '#fSort', type: 'select', def: 'deal' },
      ],
    });

    // AI natural-language search → filters
    $('#askForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const q = $('#askInput').value.trim() || $('#askInput').placeholder;
      try {
        const p = await api('/api/ai/parse', { query: /pg|hostel|paying guest|sharing|bed/i.test(q) ? q : 'pg ' + q });
        const nearest = [4000, 6000, 8000, 10000, 12000, 15000, 20000].find((v) => p.budget_max && v >= p.budget_max) || (p.budget_max ? 20000 : '');
        page.set({
          gender: p.gender || '', occupancy: p.occupancy || '', food: p.food || '', forWhom: p.for || '',
          college: p.college || '', localities: p.college ? '' : (p.localities[0] || ''), maxPrice: nearest ? String(nearest) : '',
          ac: p.ac ? 'true' : '', attachedBath: p.attached_bath ? 'true' : '', sort: p.college ? 'nearest' : 'deal',
        });
        $('#askUnderstood').innerHTML = p.understood.map((s) => `<span class="tag tag--accent">${esc(s)}</span>`).join(' ');
      } catch (err) { toast(err.message); }
    });
  });
})();
