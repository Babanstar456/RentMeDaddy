/* Compare up to 3 listings side by side, best value per row highlighted. */
(() => {
  'use strict';
  const { $, esc, api, money, inr, compare, houseArt, verdictCls, CTYPE, GENDER, FOOD } = window.RMD;
  const qs = new URLSearchParams(location.search);
  const ids = (qs.get('ids') ? qs.get('ids').split(',') : [...compare]).filter(Boolean).slice(0, 3);
  const body = $('#compareBody');

  if (!ids.length) {
    body.innerHTML = '<p class="empty">Nothing to compare yet. Tap ⇄ on listing cards in <a href="/homes">Homes</a>, <a href="/pg">PGs</a> or <a href="/commercial">Commercial</a>.</p>';
    return;
  }

  Promise.all(ids.map((id) => api('/api/listings/' + encodeURIComponent(id)).catch(() => null))).then((items) => {
    const ls = items.filter(Boolean);
    if (!ls.length) { body.innerHTML = '<p class="empty">Those listings are no longer available.</p>'; return; }
    const priceOf = (l) => (l.category === 'pg' ? Math.min(...l.rooms.map((r) => r.price)) : l.price);
    const rank = { 'great deal': 0, 'fair price': 1, 'slightly high': 2, overpriced: 3 };

    // [label, value(l) for display, score(l) for "best" (lower is better) or null]
    const rows = [
      ['Price', (l) => `${esc(money(priceOf(l), l.mode))}${l.category === 'pg' ? '/bed' : l.mode === 'rent' ? '/mo' : ''}`, (l) => priceOf(l)],
      ['AI verdict', (l) => (l.ai ? `<b class="${verdictCls(l.ai.verdict)}">${esc(l.ai.verdict)}</b>` : '–'), (l) => (l.ai ? rank[l.ai.verdict] : 9)],
      ['vs AI fair price', (l) => (l.ai ? `${l.ai.delta_pct > 0 ? '▲' : '▼'} ${Math.abs(l.ai.delta_pct)}%` : '–'), (l) => (l.ai ? l.ai.delta_pct : 99)],
      ['Locality', (l) => `<a href="/locality/${esc(l.locality)}">${esc(l.localityName)}</a>`, null],
      ['₹ / sq.ft', (l) => (l.rate && l.category !== 'pg' ? `₹${l.rate.toLocaleString('en-IN')}` : '–'), (l) => (l.rate && l.category !== 'pg' ? l.rate : null)],
      ['Size', (l) => (l.category === 'pg' ? (l.rooms || []).map((r) => r.type).join(', ') + ' sharing' : `${l.sqft} sq.ft${l.bhk ? ` · ${l.bhk} BHK` : ''}`), (l) => (l.category === 'pg' ? null : -l.sqft)],
      ['Type', (l) => (l.category === 'pg' ? `${GENDER[l.gender] || ''} PG · ${FOOD[l.food] || ''}` : l.category === 'commercial' ? CTYPE[l.ctype] : { full: 'Furnished', semi: 'Semi-furnished', unfurnished: 'Unfurnished' }[l.furnishing] || ''), null],
      ['Floor', (l) => (l.floor != null && l.category !== 'pg' ? `${l.floor} of ${l.total_floors}` : '–'), null],
      ['Age', (l) => (l.age != null && l.category !== 'pg' ? `${l.age} yrs` : '–'), (l) => (l.category !== 'pg' ? l.age : null)],
      ['Amenities', (l) => (l.amenities || []).map((a) => a.replace('_', ' ')).join(', ') || '–', (l) => -(l.amenities || []).length],
      ['Nearest college', (l) => (l.nearbyColleges?.[0] ? `${esc(l.nearbyColleges[0].name)} · ${l.nearbyColleges[0].km} km` : '–'), (l) => l.nearbyColleges?.[0]?.km ?? null],
      ['Verified', (l) => (l.verified ? '✓ Verified' : '–'), (l) => (l.verified ? 0 : 1)],
      ['Posted by', (l) => esc(l.postedBy || '–'), null],
    ];
    const best = (score) => {
      if (!score) return new Set();
      const vals = ls.map((l) => score(l));
      const valid = vals.filter((v) => v != null && Number.isFinite(v));
      if (valid.length < 2) return new Set();
      const min = Math.min(...valid);
      return new Set(vals.map((v, i) => (v === min ? i : -1)).filter((i) => i >= 0));
    };

    body.innerHTML = `<div class="cmp-table" style="--cols:${ls.length}">
      <div class="cmp-row cmp-head"><span></span>${ls.map((l) => `<div class="cmp-card">
        <a href="/listing/${encodeURIComponent(l.id)}" class="cmp-art">${l.image ? `<img src="${esc(l.image)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}${houseArt(l)}</a>
        <a href="/listing/${encodeURIComponent(l.id)}" class="cmp-title">${esc(l.title)}</a>
        <button type="button" class="link-btn" data-compare="${esc(l.id)}">Remove</button></div>`).join('')}</div>
      ${rows.map(([label, val, score]) => { const b = best(score); return `<div class="cmp-row"><span class="cmp-label">${label}</span>${ls.map((l, i) => `<div class="${b.has(i) ? 'is-best' : ''}">${val(l)}</div>`).join('')}</div>`; }).join('')}
    </div>`;
    body.addEventListener('click', (e) => { if (e.target.matches('[data-compare]')) setTimeout(() => { location.href = '/compare'; }, 50); });
  });
})();
