/* Listing detail page. */
(() => {
  'use strict';
  const { $, esc, money, api, houseArt, verdictCls, gauge, cardHTML, homesUrl } = window.RMD;
  const id = decodeURIComponent(location.pathname.split('/').pop() || '');

  if (document.referrer && new URL(document.referrer).pathname === '/homes') {
    $('#backLink').href = new URL(document.referrer).pathname + new URL(document.referrer).search;
  }

  api('/api/listings/' + encodeURIComponent(id)).then((l) => {
    const m = l.mode, ai = l.ai;
    document.title = `${l.title} · RentMeDaddy`;
    const furn = { full: 'Furnished', semi: 'Semi-furnished', unfurnished: 'Unfurnished' }[l.furnishing] || l.furnishing;
    const fairQs = new URLSearchParams({ locality: l.locality, mode: m, bhk: l.bhk, sqft: l.sqft, floor: l.floor, total: l.total_floors,
      age: l.age, furnishing: l.furnishing, amenities: l.amenities.join(','), ask: l.price, run: 1 });

    const verdict = ai ? `
      <p class="eyebrow">AI fair-price check</p>
      <p class="v-title ${verdictCls(ai.verdict)}">${esc(ai.verdict)}</p>
      <p>Similar homes here usually go for <b>${esc(money(ai.range[0], m))} – ${esc(money(ai.range[1], m))}</b>. The model's fair price is <b>${esc(money(ai.fair_price, m))}</b>, so this one is
        <b class="${ai.delta_pct > 0 ? 'up' : 'down'}">${Math.abs(ai.delta_pct)}% ${ai.delta_pct > 0 ? 'above' : 'below'}</b> it.</p>
      ${gauge(ai.range[0], ai.range[1], [{ v: l.price, label: 'Asking' }, { v: ai.fair_price, label: 'Fair' }])}
      <div class="gauge__ends"><span>P10 ${esc(money(ai.range[0], m))}</span><span>P90 ${esc(money(ai.range[1], m))}</span></div>
      ${ai.delta_pct > 6 ? `<p class="tip">Negotiation tip: open around ${esc(money(Math.min(l.price, ai.fair_price), m))} and point to cheaper comparable homes.</p>` : ''}`
      : '<p class="fine">AI verdict unavailable right now.</p>';

    $('#listingBody').innerHTML = `
      <div class="listing__media">${l.image ? `<img src="${esc(l.image)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}${houseArt(l, true)}</div>
      <div class="listing__grid">
        <div>
          <p class="eyebrow">${esc(l.localityName)} · ${esc(l.zone)} Kolkata · ${l.source === 'magicbricks' ? 'MagicBricks' : 'Sample'} · ${esc(l.id)}</p>
          <h1>${esc(l.title)}</h1>
          <p class="listing__price">${esc(money(l.price, m))} ${m === 'rent' ? '<small>/ month</small>' : ''} <small>· ₹${l.rate.toLocaleString('en-IN')}/sq.ft</small></p>
          <div class="kv">
            <div><span>Bedrooms</span><b>${l.bhk} BHK</b></div>
            <div><span>Area</span><b>${l.sqft} sq.ft</b></div>
            <div><span>Floor</span><b>${l.floor} / ${l.total_floors}</b></div>
            <div><span>Age</span><b>${l.age} yrs</b></div>
            <div><span>Furnishing</span><b>${esc(furn)}</b></div>
            <div><span>Posted by</span><b>${esc(l.postedBy)}</b></div>
          </div>
          <div class="amen">${l.amenities.map((a) => `<span class="tag">${esc(a.replace('_', ' '))}</span>`).join('')}<span class="tag tag--accent">Near ${esc(l.landmark)}</span></div>
          <p class="lede"><i>${esc(l.localityInfo.tagline)}</i></p>
          <div class="answer__actions">
            ${l.url ? `<a class="btn btn--crimson" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">View on MagicBricks <span>↗</span></a>` : ''}
            <a class="btn btn--ghost" href="/fair-price?${esc(fairQs)}">Re-price with other specs</a>
            <a class="btn btn--ghost" href="${esc(homesUrl({ mode: m, localities: l.locality }))}">More in ${esc(l.localityName)}</a>
          </div>
        </div>
        <aside class="panel verdict-card">${verdict}</aside>
      </div>`;

    if (l.similar.length) {
      $('#similarSection').hidden = false;
      $('#similarGrid').innerHTML = l.similar.map(cardHTML).join('');
    }
  }).catch((err) => {
    $('#listingBody').innerHTML = `<p class="empty">${esc(err.message)}. <a href="/homes">Back to all homes</a></p>`;
  });
})();
