/* One locality: AI review summary, aspect scores, paginated reviews, write a review. */
(() => {
  'use strict';
  const { $, $$, esc, api, auth, toast, pager, ago, homesUrl, sparkline, money } = window.RMD;
  const id = decodeURIComponent(location.pathname.split('/').pop() || '');
  let page = 1, rating = 0;

  api('/api/localities').then((locs) => {
    const l = locs.find((x) => x.id === id);
    if (!l) { $('#locHero').innerHTML = '<p class="empty">Unknown locality. <a href="/localities">See all →</a></p>'; return; }
    document.title = `${l.name} reviews & prices · RentMeDaddy`;
    $('#locHero').innerHTML = `<p class="eyebrow"><a href="/localities" style="text-decoration:none">Localities</a> · ${esc(l.zone)} Kolkata</p>
      <h1 class="title title--xl">${esc(l.name)}. <em>${esc(l.tagline.split(',')[0].replace(/\.$/, ''))}.</em></h1>
      <p class="lede">${esc(l.tagline)} Landmarks: ${l.landmarks.map(esc).join(', ')}.</p>
      <div class="answer__actions" style="margin-top:26px">
        <a class="btn btn--crimson" href="${esc(homesUrl({ mode: 'rent', localities: l.id }))}">${l.counts.rent} homes to rent</a>
        <a class="btn btn--ghost" href="${esc(homesUrl({ mode: 'buy', localities: l.id }))}">${l.counts.buy} to buy</a>
        <a class="btn btn--ghost" href="/pg?localities=${esc(l.id)}">${l.counts.pg} PGs</a>
        <a class="btn btn--ghost" href="/commercial?localities=${esc(l.id)}">${l.counts.commercial} commercial</a></div>`;
    const bar = (k, v) => `<div class="aspect"><span>${esc(k.replace('_', ' '))}</span><i><b style="width:${v * 10}%"></b></i><em>${v}</em></div>`;
    $('#locStats').innerHTML = `<p class="eyebrow">At a glance</p>
      <div class="kv"><div><span>Rent / sq.ft</span><b>₹${l.rent[0]}–${l.rent[1]}</b></div><div><span>Buy / sq.ft</span><b>₹${(l.buy[0] / 1000).toFixed(1)}k–${(l.buy[1] / 1000).toFixed(1)}k</b></div></div>
      <p class="eyebrow">Livability scores</p>${Object.entries(l.scores).map(([k, v]) => bar(k === 'it_hub' ? 'IT hubs' : k, v)).join('')}
      ${l.colleges.length ? `<p class="eyebrow" style="margin-top:18px">Colleges</p><div class="amen">${l.colleges.map((c) => `<span class="tag">${esc(c)}</span>`).join('')}</div>` : ''}`;
  });

  async function reviews() {
    const d = await api(`/api/localities/${encodeURIComponent(id)}/reviews?page=${page}&pageSize=5`);
    const s = d.summary;
    if (s) {
      $('#aiSummary').innerHTML = `<div class="ai-sum"><b class="ai-sum__rating">★ ${s.avg_rating ?? '–'}</b><div><p class="ai-sum__text">${esc(s.summary)}</p>
        <p class="fine">${s.count} reviews · ${s.sentiment ?? '–'}% positive sentences</p></div></div>
        ${Object.keys(s.aspects).length ? `<div class="aspects">${Object.entries(s.aspects).map(([k, v]) => `<div class="aspect"><span>${esc(k)}</span><i><b style="width:${v * 10}%"></b></i><em>${v}</em></div>`).join('')}</div>` : ''}`;
    } else $('#aiSummary').innerHTML = '<p class="fine">The AI summary will appear once the AI service responds.</p>';
    $('#reviewList').innerHTML = d.results.map((r) => `<article class="review-item"><p><b>${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</b> <span class="fine">${esc(r.name || 'Resident')} · lived ${esc(r.livedFor || '')} · ${esc(ago(r.createdAt))}${r.source === 'sample' ? ' · sample' : ''}</span></p><p>${esc(r.text)}</p></article>`).join('') || '<p class="empty">No reviews yet. Be the first.</p>';
    pager($('#reviewPager'), { page: d.page, totalPages: Math.ceil(d.total / d.pageSize), total: d.total, label: 'reviews', onPage: (n) => { page = n; reviews(); } });
  }
  reviews();

  Promise.all(['rent', 'buy'].map((mode) => api(`/api/trends?locality=${encodeURIComponent(id)}&mode=${mode}`).catch(() => null))).then(([rent, buy]) => {
    const block = (t, label) => {
      if (!t || !t.weeks.length) return `<div class="trend-col"><b>${label}</b><p class="fine">No real listings tracked yet.</p></div>`;
      const last = t.weeks[t.weeks.length - 1];
      return `<div class="trend-col"><b>${label}</b><p class="trend-now">${esc(money(last.median, t.mode))}<small> ${esc(t.unit)}</small></p>
        ${t.weeks.length > 1 ? `<div class="trend">${sparkline(t.weeks)}<span class="${t.changePct > 0 ? 'up' : 'down'}">${t.changePct != null ? `${t.changePct > 0 ? '▲' : '▼'} ${Math.abs(t.changePct)}%` : ''}</span></div>` : ''}
        <p class="fine">Median of ${last.count} live listings this week · tracking since ${esc(t.since)}</p></div>`;
    };
    $('#trendBox').innerHTML = block(rent, 'Rent') + block(buy, 'Buy');
  });

  $('#stars').addEventListener('click', (e) => {
    const b = e.target.closest('[data-r]'); if (!b) return;
    rating = Number(b.dataset.r);
    $$('#stars [data-r]').forEach((x) => x.classList.toggle('is-on', Number(x.dataset.r) <= rating));
  });
  $('#reviewForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await auth.require('Sign in to post a review.'); } catch { return; }
    if (!rating) return toast('Tap the stars to rate.');
    try {
      await api(`/api/localities/${encodeURIComponent(id)}/reviews`, { rating, text: $('#rText').value, livedFor: $('#rLived').value });
      toast('Thanks! Your review is live, and the AI summary has been updated.'); $('#rText').value = ''; page = 1; reviews();
    } catch (err) { toast(err.message); }
  });
})();
