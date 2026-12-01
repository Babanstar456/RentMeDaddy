/* Rent vs buy: yield table, sortable, paginated 8 per page (state in URL). */
(() => {
  'use strict';
  const { $, esc, inr, short, api, seg, pager, homesUrl } = window.RMD;
  const PER_PAGE = 8;
  const qs = new URLSearchParams(location.search);
  let sort = ['yield', 'price', 'name'].includes(qs.get('sort')) ? qs.get('sort') : 'yield';
  let page = Math.max(Number(qs.get('page')) || 1, 1);
  let rows = [], med = 0, maxY = 1;

  const url = (p, s = sort) => '/rent-vs-buy?' + new URLSearchParams({ sort: s, page: p });

  function render() {
    const sorted = rows.slice().sort(sort === 'name' ? (a, b) => a.name.localeCompare(b.name)
      : sort === 'price' ? (a, b) => b.buy_rate - a.buy_rate : (a, b) => b.yield_pct - a.yield_pct);
    const totalPages = Math.ceil(sorted.length / PER_PAGE);
    page = Math.min(page, totalPages);
    const slice = sorted.slice((page - 1) * PER_PAGE, page * PER_PAGE);
    $('#yieldMeta').textContent = `${rows.length} localities · median gross yield ${med}%`;
    $('#yieldTable').innerHTML = `<div class="yrow yrow--head"><span>#</span><span>Locality</span><span>Gross yield</span><span>2 BHK rent</span><span>2 BHK price</span><span>Verdict</span></div>`
      + slice.map((r, i) => {
        const v = r.yield_pct > med + 0.25 ? 'Buy-to-let pays' : r.yield_pct < med - 0.25 ? 'Cheaper to rent' : 'Balanced';
        return `<div class="yrow" style="animation-delay:${i * 50}ms">
          <span class="yrow__n">${String((page - 1) * PER_PAGE + i + 1).padStart(2, '0')}</span>
          <a class="yrow__name" style="text-decoration:none" href="${esc(homesUrl({ localities: r.locality }))}">${esc(r.name)}<small>₹${r.buy_rate.toLocaleString('en-IN')}/sq.ft to buy · ₹${r.rent_rate}/sq.ft to rent</small></a>
          <span class="yrow__bar"><i style="width:${(r.yield_pct / maxY) * 70}%"></i><b>${r.yield_pct}%</b></span>
          <span>${esc(inr(r.typical_2bhk_rent))}/mo</span>
          <span>${esc(short(r.typical_2bhk_price))}</span>
          <span class="verdict">${v}</span>
        </div>`;
      }).join('');
    pager($('#yieldPager'), { page, totalPages, total: rows.length, label: 'localities', href: (n) => url(n),
      onPage: (n) => { page = n; history.pushState(null, '', url(page)); render(); $('#yield').scrollIntoView({ behavior: 'smooth' }); } });
  }

  seg($('#ySort'), sort, (v) => { sort = v; page = 1; history.pushState(null, '', url(1)); render(); });
  addEventListener('popstate', () => {
    const q = new URLSearchParams(location.search);
    sort = q.get('sort') || 'yield'; page = Number(q.get('page')) || 1; render();
  });

  api('/api/ai/insights').then((d) => {
    rows = d.rows;
    const ys = rows.map((r) => r.yield_pct).sort((a, b) => a - b);
    med = ys[Math.floor(ys.length / 2)]; maxY = ys[ys.length - 1];
    render();
  }).catch((err) => { $('#yieldTable').innerHTML = `<p class="empty">${esc(err.message)}</p>`; });
})();
