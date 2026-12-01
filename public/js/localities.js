/* Localities index: ratings (AI review summaries) + prices, paginated. */
(() => {
  'use strict';
  const { $, esc, api, seg, pager, inr } = window.RMD;
  const PER = 8;
  let rows = [], sort = 'rating', zone = '', page = 1;

  async function load() {
    const locs = await api('/api/localities');
    const sums = await Promise.all(locs.map((l) => api(`/api/localities/${l.id}/reviews?pageSize=1`).catch(() => null)));
    rows = locs.map((l, i) => ({ ...l, rv: sums[i] }));
    render();
  }
  function render() {
    let r = rows.filter((l) => !zone || l.zone === zone);
    r.sort(sort === 'name' ? (a, b) => a.name.localeCompare(b.name) : sort === 'cheap' ? (a, b) => a.rent[0] - b.rent[0]
      : (a, b) => (b.rv?.summary?.avg_rating ?? 0) - (a.rv?.summary?.avg_rating ?? 0));
    const totalPages = Math.max(Math.ceil(r.length / PER), 1);
    page = Math.min(page, totalPages);
    $('#locGrid').innerHTML = r.slice((page - 1) * PER, page * PER).map((l) => {
      const s = l.rv?.summary;
      return `<a class="loc-card" href="/locality/${esc(l.id)}">
        <div class="loc-card__top"><span class="eyebrow">${esc(l.zone)}</span>${s?.avg_rating ? `<span class="loc-card__rating">★ ${s.avg_rating}<small>/5 · ${s.count}</small></span>` : ''}</div>
        <h3>${esc(l.name)}</h3><p class="loc-card__tl">${esc(l.tagline)}</p>
        ${s ? `<p class="loc-card__ai">✦ ${esc(s.summary)}</p>` : ''}
        <dl><dt>Rent</dt><dd>₹${l.rent[0]}–${l.rent[1]}/sq.ft</dd><dt>Buy</dt><dd>₹${l.buy[0].toLocaleString('en-IN')}–${l.buy[1].toLocaleString('en-IN')}</dd>
        <dt>Listings</dt><dd>${l.counts.rent + l.counts.buy} homes · ${l.counts.pg} PGs · ${l.counts.commercial} commercial</dd></dl>
      </a>`;
    }).join('');
    pager($('#locPager'), { page, totalPages, total: r.length, label: 'localities', onPage: (n) => { page = n; render(); $('#locGrid').scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
  }
  seg($('#lSort'), 'rating', (v) => { sort = v; page = 1; render(); });
  $('#lZone').addEventListener('change', (e) => { zone = e.target.value; page = 1; render(); });
  load();
})();
