/* Listing detail: homes, PGs and commercial spaces, with AI verdict and enquiry / booking. */
(() => {
  'use strict';
  const { $, $$, esc, money, inr, api, auth, toast, houseArt, verdictCls, gauge, cardHTML, homesUrl, recent, CTYPE, GENDER, FOOD, sparkline } = window.RMD;
  const id = decodeURIComponent(location.pathname.split('/').pop() || '');
  const ref = document.referrer && new URL(document.referrer);
  if (ref && ref.host === location.host && ['/homes', '/pg', '/commercial'].includes(ref.pathname)) $('#backLink').href = ref.pathname + ref.search;

  api('/api/listings/' + encodeURIComponent(id)).then((l) => {
    recent.push(l.id);
    const m = l.mode, ai = l.ai, cat = l.category || 'residential';
    const unit = cat === 'pg' ? '/bed' : '';
    document.title = `${l.title} · RentMeDaddy`;
    $('#backLink').textContent = { pg: '← All PGs & hostels', commercial: '← All commercial spaces', residential: '← All homes' }[cat];
    if (!ref) $('#backLink').href = { pg: '/pg', commercial: '/commercial', residential: '/homes' }[cat];

    const verdict = ai ? `
      <p class="eyebrow">AI fair-price check</p>
      <p class="v-title ${verdictCls(ai.verdict)}">${esc(ai.verdict)}</p>
      <p>Similar ${cat === 'pg' ? 'beds' : 'places'} here usually go for <b>${esc(money(ai.range[0], m))} – ${esc(money(ai.range[1], m))}${unit}</b>. The model's fair price is <b>${esc(money(ai.fair_price, m))}${unit}</b>, so ${cat === 'pg' ? 'the cheapest bed' : 'this one'} is
        <b class="${ai.delta_pct > 0 ? 'up' : 'down'}">${Math.abs(ai.delta_pct)}% ${ai.delta_pct > 0 ? 'above' : 'below'}</b> it.</p>
      ${gauge(ai.range[0], ai.range[1], [{ v: cat === 'pg' ? Math.min(...l.rooms.map((r) => r.price)) : l.price, label: 'Asking' }, { v: ai.fair_price, label: 'Fair' }])}
      <div class="gauge__ends"><span>P10 ${esc(money(ai.range[0], m))}</span><span>P90 ${esc(money(ai.range[1], m))}</span></div>
      ${ai.delta_pct > 6 ? `<p class="tip">Negotiation tip: open around ${esc(money(ai.fair_price, m))}${unit} and point to cheaper comparable places nearby.</p>` : ''}`
      : '<p class="fine">AI verdict is warming up. Refresh in a moment.</p>';

    // ---- category-specific facts
    let kv = [], extra = '';
    if (cat === 'pg') {
      kv = [['For', `${GENDER[l.gender] || ''}${l.forWhom && l.forWhom !== 'both' ? ' · ' + l.forWhom : ''}`], ['Food', FOOD[l.food] || '–'],
        ['Beds free', l.rooms.reduce((s, r) => s + r.availableBeds, 0)], ['Rating', l.rating ? `★ ${l.rating} (${l.reviews})` : 'New']];
      extra = `<p class="eyebrow" style="margin-top:34px">Rooms &amp; prices</p>
        <div class="rtable"><div class="rtable__row rtable__head"><span>Sharing</span><span>Per bed / month</span><span>Deposit</span><span>Features</span><span>Available</span><span></span></div>
        ${l.rooms.map((r) => `<div class="rtable__row"><span><b>${esc(r.type)}</b></span><span>${inr(r.price)}</span><span>${r.deposit ? inr(r.deposit) : '–'}</span>
          <span>${[r.ac ? 'AC' : 'Non-AC', r.attachedBath ? 'Attached bath' : 'Shared bath'].join(' · ')}</span>
          <span class="${r.availableBeds ? 'down' : 'up'}">${r.availableBeds ? `${r.availableBeds} of ${r.totalBeds} beds` : 'Full'}</span>
          <span>${r.availableBeds ? `<button class="btn btn--crimson btn--sm" data-book="${esc(r.type)}">Book bed</button>` : ''}</span></div>`).join('')}</div>
        ${l.menu && l.menu.length ? `<p class="eyebrow" style="margin-top:28px">On the menu</p><div class="amen">${l.menu.map((x) => `<span class="tag">${esc(x)}</span>`).join('')}</div>` : ''}
        ${l.rules && l.rules.length ? `<p class="eyebrow" style="margin-top:28px">House rules</p><ul class="rules">${l.rules.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
    } else if (cat === 'commercial') {
      kv = [['Type', CTYPE[l.ctype] || 'Commercial'], ['Area', `${(l.sqft || 0).toLocaleString('en-IN')} sq.ft`], ['Seats', l.seats || '–'],
        ['Floor', l.floor === 0 ? 'Ground' : `${l.floor} / ${l.total_floors}`], ['Furnishing', { full: 'Plug & play', semi: 'Semi', unfurnished: 'Bare shell' }[l.furnishing] || '–'],
        ['Parking', l.parking ? 'Yes' : 'No'], ['Posted by', l.postedBy]];
    } else {
      kv = [['Bedrooms', `${l.bhk} BHK`], ['Area', `${l.sqft} sq.ft`], ['Floor', `${l.floor} / ${l.total_floors}`], ['Age', `${l.age} yrs`],
        ['Furnishing', { full: 'Furnished', semi: 'Semi-furnished', unfurnished: 'Unfurnished' }[l.furnishing] || l.furnishing], ['Posted by', l.postedBy]];
    }

    const contact = l.source === 'owner'
      ? (l.contact ? `<a class="btn btn--ink btn--block" href="tel:${esc(l.contact)}">Call owner · ${esc(l.contact)}</a>` : l.contactHidden ? `<a class="btn btn--ghost btn--block" href="${esc(auth.loginUrl())}">Sign in to see the owner's number</a>` : '')
      : l.url ? `<a class="btn btn--ghost btn--block" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">Contact on MagicBricks ↗</a>` : '';

    const tabs = [['callback', 'Callback'], ['visit', 'Schedule visit'], ...(cat === 'pg' ? [['booking', 'Book a bed']] : []), ['message', 'Message']];
    const enquiry = l.mine ? '<p class="tip">This is your listing. <a href="/owner?tab=leads">See its leads in the CRM →</a></p>' : `
      <p class="eyebrow" style="margin-top:30px">${l.source === 'owner' ? 'Contact the owner' : 'Enquire'}</p>
      <div class="tabs" id="enqTabs">${tabs.map(([v, t], i) => `<button type="button" data-type="${v}" class="${i ? '' : 'is-active'}">${t}</button>`).join('')}</div>
      <form id="enqForm" class="enq-form">
        <label class="field" data-show="booking"><span class="label">Room type</span><select id="eRoom">${(l.rooms || []).filter((r) => r.availableBeds).map((r) => `<option value="${esc(r.type)}">${esc(r.type)} · ${inr(r.price)}/bed</option>`).join('')}</select></label>
        <label class="field" data-show="visit"><span class="label">Visit date &amp; time</span><input id="eWhen" type="datetime-local" /></label>
        <label class="field" data-show="callback visit booking message"><span class="label">Phone</span><input id="ePhone" type="tel" placeholder="98300 00000" value="${esc(auth.user?.phone || '')}" /></label>
        <label class="field" data-show="callback visit booking message"><span class="label">Your budget (optional)</span><input id="eBudget" type="number" min="0" placeholder="${cat === 'pg' ? 'per bed / month' : m === 'buy' ? 'total' : 'per month'}" /></label>
        <label class="field" data-show="callback visit booking message"><span class="label">Message</span><textarea id="eMsg" rows="3" maxlength="1000" placeholder="${cat === 'pg' ? 'e.g. Joining JU in July, need a bed from 1st' : 'e.g. Looking to move in next month'}"></textarea></label>
        <button class="btn btn--crimson btn--block" type="submit" id="eSubmit">Request callback <span>→</span></button>
        <p class="fine">${l.source === 'owner' ? 'Goes straight to the owner, and you’ll be notified when they respond.' : 'Saved to your enquiries. This lister is on MagicBricks, so use the link above to reach them directly.'}</p>
      </form>`;

    $('#listingBody').innerHTML = `
      <div class="listing__media">${l.image ? `<img src="${esc(l.image)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}${houseArt(l, true)}
        <span class="heart" role="button" tabindex="0" aria-label="Shortlist" data-heart="${esc(l.id)}">♥</span></div>
      <div class="listing__grid">
        <div>
          <p class="eyebrow"><a href="/locality/${esc(l.locality)}" style="text-decoration:none">${esc(l.localityName)}</a> · ${esc(l.zone)} Kolkata · ${{ magicbricks: 'MagicBricks', owner: 'Owner · zero brokerage', sample: 'Sample listing' }[l.source] || ''}</p>
          <h1>${esc(l.title)}</h1>
          <p class="listing__price">${cat === 'pg' ? 'from ' : ''}${esc(money(cat === 'pg' ? Math.min(...l.rooms.map((r) => r.price)) : l.price, m))}${unit} ${m === 'rent' ? '<small>/ month</small>' : ''} ${l.rate && cat !== 'pg' ? `<small>· ₹${l.rate.toLocaleString('en-IN')}/sq.ft</small>` : ''}</p>
          <div class="flags">${l.verified ? '<span class="flag flag--ok">Verified</span>' : ''}${l.source === 'owner' ? '<span class="flag">Zero brokerage</span>' : ''}</div>
          <div class="kv">${kv.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
          <div class="amen">${(l.amenities || []).map((a) => `<span class="tag">${esc(a.replace('_', ' '))}</span>`).join('')}${l.landmark ? `<span class="tag tag--accent">Near ${esc(l.landmark)}</span>` : ''}</div>
          ${l.description ? `<p class="lede">${esc(l.description)}</p>` : `<p class="lede"><i>${esc(l.localityInfo.tagline)}</i></p>`}
          ${extra}
          ${l.nearbyColleges?.length ? `<p class="eyebrow" style="margin-top:28px">Colleges nearby</p><div class="amen">${l.nearbyColleges.map((c) => `<span class="tag">${esc(c.name)} · ${c.km} km</span>`).join('')}</div>` : ''}
          <div class="answer__actions" style="margin-top:28px">
            ${cat === 'residential' ? `<a class="btn btn--ghost" href="/fair-price?${esc(new URLSearchParams({ locality: l.locality, mode: m, bhk: l.bhk, sqft: l.sqft, floor: l.floor, total: l.total_floors, age: l.age, furnishing: l.furnishing, amenities: (l.amenities || []).join(','), ask: l.price, run: 1 }))}">Re-price with other specs</a>` : ''}
            <a class="btn btn--ghost" href="/locality/${esc(l.locality)}">${esc(l.localityName)} reviews</a>
            <a class="btn btn--ghost" href="${esc(cat === 'residential' ? homesUrl({ mode: m, localities: l.locality }) : `/${cat}?localities=${encodeURIComponent(l.locality)}`)}">More in ${esc(l.localityName)}</a>
          </div>
          <div id="insights" class="insights"><div class="skeleton" style="min-height:160px"></div></div>
        </div>
        <aside class="panel verdict-card s-ink">${verdict}<div style="margin-top:22px">${contact}</div>${enquiry}</aside>
      </div>`;

    // ---- enquiry form
    if (!l.mine) {
      let type = 'callback';
      const setType = (t) => {
        type = t;
        $$('#enqTabs [data-type]').forEach((b) => b.classList.toggle('is-active', b.dataset.type === t));
        $$('#enqForm [data-show]').forEach((f) => { f.hidden = !f.dataset.show.split(' ').includes(t); });
        $('#eSubmit').firstChild.textContent = { callback: 'Request callback ', visit: 'Schedule visit ', booking: 'Request booking ', message: 'Send message ' }[t];
      };
      setType('callback');
      $('#enqTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-type]'); if (b) setType(b.dataset.type); });
      $('#listingBody').addEventListener('click', (e) => {
        const b = e.target.closest('[data-book]'); if (!b) return;
        setType('booking'); $('#eRoom').value = b.dataset.book; $('#enqForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      $('#enqForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        try { await auth.require('Sign in to contact the owner. It takes 10 seconds.'); } catch { return; }
        const btn = $('#eSubmit'); btn.disabled = true;
        try {
          const r = await api('/api/leads', { listingId: l.id, type, phone: $('#ePhone').value, message: $('#eMsg').value,
            visitAt: type === 'visit' ? $('#eWhen').value : null, roomType: type === 'booking' ? $('#eRoom').value : null, budget: Number($('#eBudget').value) || null });
          $('#enqForm').innerHTML = `<p class="tip">✓ ${esc(r.note)}</p><a class="btn btn--ghost btn--block" href="/account?tab=enquiries">Track your enquiries →</a>`;
        } catch (err) { toast(err.message); btn.disabled = false; }
      });
    }

    loadInsights(l);
    if (l.similar.length) {
      $('#similarSection').hidden = false;
      $('#similarGrid').innerHTML = l.similar.map(cardHTML).join('');
    }
  }).catch((err) => {
    $('#listingBody').innerHTML = `<p class="empty">${esc(err.message)}. <a href="/homes">Back to all homes</a></p>`;
  });

  // ---------------------------------------------------------------- AI insights
  async function loadInsights(l, dest) {
    const box = $('#insights');
    const unitTxt = l.category === 'pg' ? '/bed' : l.mode === 'rent' ? '/mo' : '';
    try {
      const [ins, trend, dests] = await Promise.all([
        api(`/api/listings/${encodeURIComponent(l.id)}/insights${dest ? '?dest=' + encodeURIComponent(dest) : ''}`),
        api(`/api/trends?locality=${encodeURIComponent(l.locality)}&category=${l.category || 'residential'}&mode=${l.mode}`).catch(() => null),
        api('/api/destinations'),
      ]);
      const ex = ins.explain;
      const maxAbs = ex ? Math.max(1, ...ex.factors.map((f) => Math.abs(f.delta))) : 1;
      const why = ex && ex.factors.length ? `<div class="ins-block"><p class="eyebrow">Why this price?</p>
          <p class="fine">AI fair price ${esc(money(ex.fair, l.mode))}${unitTxt}. What each feature is worth, versus the same ${l.category === 'pg' ? 'bed' : 'home'} without it:</p>
          <div class="drivers">${ex.factors.map((f) => `<div class="driver"><span>${esc(f.label)}</span><i><b class="${f.delta >= 0 ? 'pos' : 'neg'}" style="width:${Math.round(Math.abs(f.delta) / maxAbs * 100)}%"></b></i><em class="${f.delta >= 0 ? 'up' : 'down'}">${f.delta >= 0 ? '+' : '−'}${esc(money(Math.abs(f.delta), l.mode))}</em></div>`).join('')}</div>
          <p class="fine">${esc(ex.locality.name)} is ${Math.abs(ex.locality.vs_city_pct)}% ${ex.locality.vs_city_pct >= 0 ? 'above' : 'below'} Kolkata's middle price band.</p></div>` : '';
      const opts = dests.map((d) => `<option value="${esc(d.id)}" ${d.id === dest ? 'selected' : ''}>${esc(d.name)}</option>`).join('');
      const commute = `<div class="ins-block"><p class="eyebrow">Commute (approx.)</p>
          <select id="destSel" class="input"><option value="">Nearest key places</option>${opts}</select>
          <div class="commutes">${ins.commutes.map((c) => `<div class="commute"><b>${esc(c.name)}</b><span>${c.km} km</span>
            <span>${c.walk != null ? `🚶 ${c.walk} min · ` : ''}🚕 ${c.mins.cab} min · 🚌 ${c.mins.bus} min${c.mins.metro ? ` · 🚇 ${c.mins.metro} min` : ''}</span></div>`).join('')}</div>
          <p class="fine">Peak-hour estimates from straight-line distance, not live traffic.</p></div>`;
      const tr = trend && trend.weeks.length ? `<div class="ins-block"><p class="eyebrow">${esc(l.localityName)} price trend · real listings</p>
          ${trend.weeks.length > 1 ? `<div class="trend">${sparkline(trend.weeks)}<span class="${trend.changePct > 0 ? 'up' : 'down'}">${trend.changePct != null ? `${trend.changePct > 0 ? '▲' : '▼'} ${Math.abs(trend.changePct)}% since ${esc(trend.since)}` : ''}</span></div>` : ''}
          <p class="fine">Median ${esc(money(trend.weeks[trend.weeks.length - 1].median, l.mode))} ${esc(trend.unit)} across ${trend.weeks[trend.weeks.length - 1].count} live listings this week. Tracking since ${esc(trend.since)}; the trend line fills in week by week.</p></div>` : '';
      const nego = ins.negotiation ? `<div class="ins-block"><p class="eyebrow">Negotiation helper</p>
          <p class="fine">Suggested opening offer <b>${esc(money(ins.negotiation.opening, l.mode))}${unitTxt}</b>, a fair close around <b>${esc(money(ins.negotiation.target, l.mode))}${unitTxt}</b>.</p>
          <textarea id="negoMsg" rows="4" class="nego">${esc(ins.negotiation.message)}</textarea>
          <div class="answer__actions"><button type="button" class="btn btn--ghost btn--sm" id="negoCopy">Copy</button>
          <a class="btn btn--ghost btn--sm" id="negoWa" target="_blank" rel="noopener" href="https://wa.me/${l.contact ? l.contact.replace(/\D/g, '').replace(/^(\d{10})$/, '91$1') : ''}?text=${encodeURIComponent(ins.negotiation.message)}">Send on WhatsApp</a></div></div>` : '';
      const share = `<div class="ins-block"><p class="eyebrow">Share &amp; location</p>
          <div class="answer__actions"><a class="btn btn--ghost btn--sm" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`${l.title} · ${money(l.category === 'pg' ? Math.min(...l.rooms.map((r) => r.price)) : l.price, l.mode)}${unitTxt} · ${location.origin}/listing/${l.id}`)}">Share on WhatsApp</a>
          <button type="button" class="btn btn--ghost btn--sm" id="copyLink">Copy link</button></div>
          <div id="listingMap" class="listing-map"></div></div>`;
      box.innerHTML = `<p class="eyebrow ins-head">AI insights</p>${why}${tr}${commute}${nego}${share}`;
      $('#destSel').addEventListener('change', (e) => loadInsights(l, e.target.value));
      $('#negoCopy')?.addEventListener('click', () => { navigator.clipboard?.writeText($('#negoMsg').value); toast('Message copied'); });
      $('#negoMsg')?.addEventListener('input', (e) => { $('#negoWa').href = $('#negoWa').href.split('?')[0] + '?text=' + encodeURIComponent(e.target.value); });
      $('#copyLink').addEventListener('click', () => { navigator.clipboard?.writeText(`${location.origin}/listing/${l.id}`); toast('Link copied'); });
      if (window.mappls && l.lat) {
        const m = new window.mappls.Map('listingMap', { center: { lat: l.lat, lng: l.lng }, zoom: 14, scrollwheel: false });
        m.addListener('load', () => new window.mappls.Marker({ map: m, position: { lat: l.lat, lng: l.lng } }));
      } else $('#listingMap').remove();
    } catch (e) {
      box.innerHTML = `<p class="fine">Insights unavailable right now (${esc(e.message)}).</p>`;
    }
  }
})();
