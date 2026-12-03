/* Owner CRM: KPIs, AI-scored leads pipeline, PG bookings, property management. */
(() => {
  'use strict';
  const { $, $$, esc, api, auth, toast, money, inr, pager, ago, verdictCls } = window.RMD;
  const STAGES = [['new', 'New'], ['contacted', 'Contacted'], ['visit', 'Visit'], ['negotiation', 'Negotiation'], ['won', 'Booked / won'], ['lost', 'Lost']];
  const qs = new URLSearchParams(location.search);
  let tab = ['overview', 'leads', 'bookings', 'properties'].includes(qs.get('tab')) ? qs.get('tab') : 'overview';
  const leadState = { stage: qs.get('stage') || '', q: '', sort: 'score', page: 1 };
  let bookPage = 1, propPage = 1, props = [];

  auth.require('Sign in to open the owner desk.').then(async (u) => {
    if (u.role !== 'owner') {
      $('.crm').innerHTML = `<div class="panel"><p class="eyebrow">Owner desk</p><p class="lede">Your account is set up as a rent finder. Switch to an owner account to post properties and manage leads.</p><p style="margin-top:18px"><button class="btn btn--crimson" id="becomeOwner">Switch to owner</button></p></div>`;
      $('#becomeOwner').addEventListener('click', async () => { await api('/api/me', { role: 'owner' }, 'PATCH'); location.reload(); });
      return;
    }
    $$('#tabs [data-tab]').forEach((b) => b.addEventListener('click', () => go(b.dataset.tab)));
    go(tab, true);
  }).catch(() => {});

  function go(t, initial) {
    tab = t;
    $$('#tabs [data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === t));
    $$('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== t; });
    if (!initial) history.replaceState(null, '', '/owner?tab=' + t);
    ({ overview, leads, bookings, properties })[t]();
  }

  // ---------------------------------------------------------------- lead card
  const typeLabel = { booking: 'Bed booking', visit: 'Site visit', callback: 'Callback', message: 'Message' };
  function leadCard(l) {
    const ai = l.ai || {};
    const wa = l.phone ? `https://wa.me/${l.phone.replace(/\D/g, '').replace(/^(\d{10})$/, '91$1')}?text=${encodeURIComponent(ai.reply || '')}` : null;
    return `<article class="lead" data-id="${esc(l.id)}">
      <div class="lead__score lead__score--${esc(ai.label || 'na')}"><b>${ai.score ?? '–'}</b><span>${esc(ai.label || 'unscored')}</span></div>
      <div class="lead__main">
        <p class="lead__who"><b>${esc(l.name || 'Anonymous')}</b> · ${esc(typeLabel[l.type] || l.type)}${l.roomType ? ' · ' + esc(l.roomType) : ''}${l.visitAt ? ' · ' + esc(l.visitAt.replace('T', ' ')) : ''} <small>${esc(ago(l.createdAt))}</small></p>
        <p class="lead__listing"><a href="/listing/${encodeURIComponent(l.listingId)}">${esc(l.listingTitle)}</a></p>
        ${l.message ? `<p class="lead__msg">“${esc(l.message)}”</p>` : ''}
        ${ai.reasons ? `<div class="why">${ai.reasons.map((r) => `<span class="tag">${esc(r)}</span>`).join('')}</div>` : ''}
        ${ai.next_action ? `<p class="lead__next">✦ ${esc(ai.next_action)}</p>` : ''}
        ${(l.notes || []).length ? `<ul class="lead__notes">${l.notes.slice(-3).map((n) => `<li><small>${esc(ago(n.at))}</small> ${esc(n.text)}</li>`).join('')}</ul>` : ''}
        <details class="lead__reply"><summary>AI reply draft</summary><p>${esc(ai.reply || '')}</p>
          <div class="lead__langs"><button type="button" class="link-btn" data-copy>Copy</button><span>Rewrite in</span><button type="button" class="link-btn" data-reply="en">English</button><button type="button" class="link-btn" data-reply="bn">বাংলা</button><button type="button" class="link-btn" data-reply="hinglish">Hinglish</button></div></details>
      </div>
      <div class="lead__side">
        <select data-stage aria-label="Stage">${STAGES.map(([v, t]) => `<option value="${v}" ${l.stage === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
        <div class="lead__actions">
          ${l.phone ? `<a class="btn btn--ink btn--sm" href="tel:${esc(l.phone)}">Call</a>` : ''}
          ${wa ? `<a class="btn btn--ghost btn--sm" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
          ${l.email ? `<a class="btn btn--ghost btn--sm" href="mailto:${esc(l.email)}?subject=${encodeURIComponent(l.listingTitle)}&body=${encodeURIComponent(ai.reply || '')}">Email</a>` : ''}
        </div>
        ${l.type === 'booking' && !['won', 'lost'].includes(l.stage) ? `<div class="lead__actions"><button class="btn btn--crimson btn--sm" data-set="won">Confirm booking</button><button class="btn btn--ghost btn--sm" data-set="lost">Decline</button></div>` : ''}
        <form class="lead__note" data-note><input placeholder="Add a note…" maxlength="300" /><input type="date" title="Follow-up date" value="${esc((l.followUpAt || '').slice(0, 10))}" data-follow /></form>
      </div>
    </article>`;
  }
  function bindLeads(container, reload) {
    container.onchange = async (e) => {
      const card = e.target.closest('.lead'); if (!card) return;
      if (e.target.matches('[data-stage]')) { await patch(card.dataset.id, { stage: e.target.value }); toast('Stage updated. The renter has been notified.'); reload(); }
      if (e.target.matches('[data-follow]')) { await patch(card.dataset.id, { followUpAt: e.target.value }); toast('Follow-up set'); }
    };
    container.onclick = async (e) => {
      const card = e.target.closest('.lead'); if (!card) return;
      if (e.target.matches('[data-set]')) { await patch(card.dataset.id, { stage: e.target.dataset.set }); toast(e.target.dataset.set === 'won' ? 'Booking confirmed. A bed was taken out of availability.' : 'Declined'); reload(); }
      if (e.target.matches('[data-reply]')) {
        const p = card.querySelector('.lead__reply p'); p.textContent = 'Writing…';
        try {
          const r = await api('/api/owner/leads/' + encodeURIComponent(card.dataset.id) + '/reply', { lang: e.target.dataset.reply });
          p.textContent = r.reply;
          const wa = card.querySelector('a[href^="https://wa.me/"]'); if (wa) wa.href = wa.href.split('?')[0] + '?text=' + encodeURIComponent(r.reply);
          if (r.by !== 'claude') toast('Template reply. Add an Anthropic API key for AI-written replies in any language.');
        } catch (err) { p.textContent = ''; toast(err.message); }
      }
      if (e.target.matches('[data-copy]')) { navigator.clipboard?.writeText(card.querySelector('.lead__reply p').textContent); toast('Reply copied'); }
    };
    container.onsubmit = async (e) => {
      e.preventDefault();
      const card = e.target.closest('.lead'); const inp = e.target.querySelector('input:not([data-follow])');
      if (!inp.value.trim()) return;
      await patch(card.dataset.id, { note: inp.value }); inp.value = ''; toast('Note saved'); reload();
    };
  }
  const patch = (id, body) => api('/api/owner/leads/' + encodeURIComponent(id), body, 'PATCH');

  // ---------------------------------------------------------------- overview
  async function overview() {
    const [s, hot, all] = await Promise.all([api('/api/owner/stats'), api('/api/owner/leads?pageSize=5&sort=score'), api('/api/owner/leads?pageSize=100')]);
    const k = (label, v, sub) => `<div class="kpi"><span>${label}</span><b>${v}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
    $('#kpis').innerHTML = k('Active listings', `${s.active}/${s.listings}`) + k('Views', s.views) + k('Leads · 7 days', s.leadsThisWeek, `${s.leads} total`)
      + k('Hot leads open', s.hot, 'AI score ≥ 70') + k('Conversion', s.conversion + '%', `${s.won} won`) + (s.occupancy != null ? k('PG occupancy', s.occupancy + '%', `${s.beds.available} of ${s.beds.total} beds free`) : '')
      + k('Follow-ups due', s.followUpsDue);
    const open = hot.results.filter((l) => !['won', 'lost'].includes(l.stage));
    $('#hotList').innerHTML = open.length ? open.map(leadCard).join('') : `<p class="empty">No open leads yet. ${s.listings ? 'Share your listing link to get enquiries.' : '<a href="/post">Post your first property →</a>'}</p>`;
    const due = all.results.filter((l) => l.followUpAt && Date.parse(l.followUpAt) <= Date.now() + 864e5 && !['won', 'lost'].includes(l.stage));
    $('#dueList').innerHTML = due.length ? due.map(leadCard).join('') : '<p class="empty">Nothing due. Set follow-up dates on leads to see them here.</p>';
    bindLeads($('#hotList'), overview); bindLeads($('#dueList'), overview);
  }

  // ---------------------------------------------------------------- leads
  async function leads() {
    const q = new URLSearchParams({ page: leadState.page, pageSize: 8, sort: leadState.sort });
    if (leadState.stage) q.set('stage', leadState.stage);
    if (leadState.q) q.set('q', leadState.q);
    const d = await api('/api/owner/leads?' + q);
    const total = Object.values(d.counts).reduce((a, b) => a + b, 0);
    $('#pipeline').innerHTML = `<button data-stage="" class="${leadState.stage ? '' : 'is-active'}">All <b>${total}</b></button>` + d.stages.map((s) => `<button data-stage="${s.id}" class="${leadState.stage === s.id ? 'is-active' : ''}">${esc(s.label)} <b>${d.counts[s.id]}</b></button>`).join('');
    $('#leadList').innerHTML = d.results.length ? d.results.map(leadCard).join('') : '<p class="empty">No leads in this stage.</p>';
    pager($('#leadPager'), { page: d.page, totalPages: Math.ceil(d.total / d.pageSize), total: d.total, label: 'leads', onPage: (n) => { leadState.page = n; leads(); } });
    bindLeads($('#leadList'), leads);
  }
  $('#pipeline').addEventListener('click', (e) => { const b = e.target.closest('[data-stage]'); if (b) { leadState.stage = b.dataset.stage; leadState.page = 1; leads(); } });
  let qTimer; $('#leadQ').addEventListener('input', (e) => { clearTimeout(qTimer); qTimer = setTimeout(() => { leadState.q = e.target.value; leadState.page = 1; leads(); }, 300); });
  $('#leadSort').addEventListener('change', (e) => { leadState.sort = e.target.value; leadState.page = 1; leads(); });

  // ---------------------------------------------------------------- bookings
  async function bookings() {
    const d = await api('/api/owner/leads?pageSize=100&sort=newest');
    const all = d.results.filter((l) => l.type === 'booking');
    const per = 6, totalPages = Math.max(Math.ceil(all.length / per), 1);
    bookPage = Math.min(bookPage, totalPages);
    $('#bookList').innerHTML = all.length ? all.slice((bookPage - 1) * per, bookPage * per).map(leadCard).join('') : '<p class="empty">No bed bookings yet.</p>';
    pager($('#bookPager'), { page: bookPage, totalPages, total: all.length, label: 'bookings', onPage: (n) => { bookPage = n; bookings(); } });
    bindLeads($('#bookList'), bookings);
  }

  // ---------------------------------------------------------------- properties
  async function properties() {
    props = await api('/api/owner/properties');
    const per = 5, totalPages = Math.max(Math.ceil(props.length / per), 1);
    propPage = Math.min(propPage, totalPages);
    $('#propList').innerHTML = props.length ? props.slice((propPage - 1) * per, propPage * per).map((p) => `
      <article class="prop" data-id="${esc(p.id)}">
        <div class="prop__main">
          <p class="card__loc">${esc(p.localityName)} · ${esc(p.category)} · ${esc(p.mode)} · <span class="status status--${p.status === 'active' ? 'comfortable' : 'stretch'}">${esc(p.status)}</span></p>
          <h3><a href="/listing/${encodeURIComponent(p.id)}">${esc(p.title)}</a></h3>
          <p class="fine">${p.views || 0} views · ${p.leads} leads · posted ${p.postedDaysAgo}d ago ${p.ai ? `· AI: <b class="${verdictCls(p.ai.verdict)}">${esc(p.ai.verdict)}</b> (fair ${esc(p.category === 'pg' ? inr(p.ai.fair_price) + '/bed' : money(p.ai.fair_price, p.mode))})` : ''}</p>
          ${p.category === 'pg' ? `<div class="beds">${p.rooms.map((r, i) => `<div class="beds__row"><span>${esc(r.type)} · ${inr(r.price)}/bed</span><button class="bed-btn" data-bed="${i}" data-d="-1">−</button><b>${r.availableBeds}</b><button class="bed-btn" data-bed="${i}" data-d="1">+</button><small>of ${r.totalBeds} free</small></div>`).join('')}</div>`
            : `<form class="prop__price" data-price><label><span class="label">${p.mode === 'buy' ? 'Price' : 'Rent'}</span><input type="number" value="${p.price}" min="1000" /></label><button class="btn btn--ghost btn--sm">Update price</button><small class="fine">Price drops notify shortlisters &amp; alerts</small></form>`}
        </div>
        <div class="prop__side">
          <button class="btn btn--ghost btn--sm" data-status="${p.status === 'active' ? 'paused' : 'active'}">${p.status === 'active' ? 'Pause' : 'Activate'}</button>
          ${p.status !== 'rented' ? '<button class="btn btn--ghost btn--sm" data-status="rented">Mark rented / sold</button>' : ''}
          <a class="btn btn--ghost btn--sm" href="/owner?tab=leads" data-leads>Leads (${p.leads})</a>
          <button class="link-btn" data-del>Delete</button>
        </div>
      </article>`).join('') : '<p class="empty">No properties yet. <a href="/post">Post one free →</a></p>';
    pager($('#propPager'), { page: propPage, totalPages, total: props.length, label: 'properties', onPage: (n) => { propPage = n; properties(); } });
  }
  $('#propList').addEventListener('click', async (e) => {
    const card = e.target.closest('.prop'); if (!card) return;
    const id = card.dataset.id, p = props.find((x) => x.id === id);
    const upd = (body) => api('/api/owner/properties/' + encodeURIComponent(id), body, 'PATCH');
    if (e.target.matches('[data-status]')) { await upd({ status: e.target.dataset.status }); toast('Status updated'); properties(); }
    if (e.target.matches('[data-bed]')) {
      const rooms = p.rooms.map((r, i) => (i === Number(e.target.dataset.bed) ? { ...r, availableBeds: Math.max(0, Math.min(r.totalBeds, r.availableBeds + Number(e.target.dataset.d))) } : r));
      await upd({ rooms }); properties();
    }
    if (e.target.matches('[data-del]') && confirm('Delete this listing permanently?')) { await api('/api/owner/properties/' + encodeURIComponent(id), null, 'DELETE'); toast('Deleted'); properties(); }
  });
  $('#propList').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = e.target.closest('.prop').dataset.id;
    try { await api('/api/owner/properties/' + encodeURIComponent(id), { price: Number(e.target.querySelector('input').value) }, 'PATCH'); toast('Price updated'); properties(); } catch (err) { toast(err.message); }
  });
})();
