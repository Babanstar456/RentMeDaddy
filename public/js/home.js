/* Home: curtain intro, AI ask, live marquee, film section, chapter stats. */
(() => {
  'use strict';
  const { $, $$, esc, money, api, toast, BUDGET, prefs, savePrefs, homesUrl, maxOptionFor, verdictCls } = window.RMD;

  // ---- curtain intro (once per session)
  const intro = $('#intro');
  const done = () => intro.classList.add('is-done');
  let seen = '1';
  try { seen = sessionStorage.getItem('rmd-intro'); sessionStorage.setItem('rmd-intro', '1'); } catch { /* ignore */ }
  if (seen || matchMedia('(prefers-reduced-motion: reduce)').matches) done(); else setTimeout(done, 2000);
  $('#skipIntro').addEventListener('click', done);

  // ---- film: sticky stage progress → CSS vars
  const film = $('#film');
  const stage = film.querySelector('.film__stage');
  const onScroll = () => {
    const r = film.getBoundingClientRect();
    const span = film.offsetHeight - innerHeight;
    const t = Math.min(Math.max(-r.top / span, 0), 1);
    film.style.setProperty('--p', Math.min(t / 0.7, 1).toFixed(4));
    stage.style.setProperty('--exit', Math.max((t - 0.82) / 0.18, 0).toFixed(4));
  };
  addEventListener('scroll', () => requestAnimationFrame(onScroll), { passive: true });
  onScroll();

  // ---- live marquee of real listings
  Promise.all([api('/api/listings?mode=rent&sort=newest&pageSize=12'), api('/api/listings?mode=buy&sort=newest&pageSize=12')])
    .then(([r, b]) => {
      const items = r.results.concat(b.results).sort(() => 0.5 - Math.random());
      if (!items.length) return;
      const dot = { 'great deal': '#46e3a8', 'fair price': '#d9b46a', 'slightly high': '#ff8a9a', overpriced: '#e5132b' };
      const html = items.map((l) => `<a class="marquee__item" href="/listing/${encodeURIComponent(l.id)}">
          ${l.ai ? `<i style="background:${dot[l.ai.verdict]}"></i>` : ''}${esc(l.localityName)} · ${l.bhk} BHK · ${esc(money(l.price, l.mode))}<em>${l.mode === 'rent' ? 'to rent' : 'to buy'}${l.ai ? ', ' + esc(l.ai.verdict) : ''}</em></a>`).join('');
      $('#marquee').innerHTML = html + html; // doubled for a seamless loop
    }).catch(() => { $('.marquee').hidden = true; });

  // ---- chapter stats
  document.addEventListener('rmd:health', (e) => {
    const h = e.detail;
    const set = (k, v) => { const el = $(`[data-stat="${k}"]`); if (el) el.textContent = v; };
    set('listings', `${h.listings} ${h.source === 'magicbricks' ? 'live' : 'sample'} homes`);
    if (h.ai?.metrics?.rent) set('accuracy', `±${Math.round(h.ai.metrics.rent.mape * 100)}% median error`);
    $('#heroLive').textContent = h.source === 'magicbricks' ? `${h.listings} live homes · MagicBricks` : 'AI price-checked';
  });

  // ---- AI ask
  let heroMode = prefs.mode;
  const setTab = (m) => {
    heroMode = m;
    $$('.ask__tabs .tab').forEach((x) => { const on = x.dataset.mode === m; x.classList.toggle('is-active', on); x.setAttribute('aria-selected', on); });
    $('#askInput').placeholder = m === 'rent' ? '2 BHK near metro under 35k in south Kolkata' : '3 BHK in Salt Lake under 1.2 crore with parking';
  };
  setTab(heroMode);
  $$('.ask__tabs .tab').forEach((t) => t.addEventListener('click', () => setTab(t.dataset.mode)));
  $('#askChips').addEventListener('click', (e) => {
    const c = e.target.closest('.chip');
    if (!c) return;
    $('#askInput').value = c.textContent;
    $('#askForm').requestSubmit();
  });
  $('#askForm').addEventListener('submit', (e) => { e.preventDefault(); runAsk(); });

  async function runAsk() {
    const q = $('#askInput').value.trim() || $('#askInput').placeholder;
    const box = $('#answer');
    box.hidden = false;
    box.innerHTML = '<p class="eyebrow">Reading your request…</p><div class="skeleton" style="min-height:120px"></div>';
    try {
      const p = await api('/api/ai/parse', { query: q });
      const explicit = /\b(buy|buying|purchase|own|sale|invest|rent|renting|lease|rental|pg|tenant)\b/i.test(q);
      let mode = explicit && p.mode ? p.mode : heroMode;
      if (!explicit && p.budget_max) mode = p.budget_max >= 1.5e6 ? 'buy' : p.budget_max < 1e6 ? 'rent' : heroMode;

      const budget = p.budget_max ? Math.min(Math.max(p.budget_max, BUDGET[mode].min), BUDGET[mode].max) : prefs.budget[mode];
      const bhk = p.bhk || prefs.bhk;
      savePrefs({ mode, bhk, budget: { ...prefs.budget, [mode]: budget }, priorities: Object.keys(p.priorities || {}) });

      const homesParams = { mode, bhk: p.bhk || '', maxPrice: p.budget_max ? maxOptionFor(mode, p.budget_max) : '',
        localities: p.localities.length === 1 ? p.localities[0] : '', furnishing: p.furnishing || '' };
      const count = (await api('/api/listings?' + new URLSearchParams({ ...homesParams, pageSize: 1 }))).total;

      let recoHTML = '';
      if (p.budget_max) {
        const priorities = Object.fromEntries(Object.keys(p.priorities || {}).map((k) => [k, 1]));
        const data = await api('/api/ai/recommend', { mode, budget, bhk, priorities, limit: 20 });
        let top = data.results.filter((r) => r.status !== 'out of range');
        if (p.localities.length) {
          top = data.results.filter((r) => p.localities.includes(r.locality)).concat(top.filter((r) => !p.localities.includes(r.locality)));
        } else if (p.zone) {
          top = top.filter((r) => r.zone === p.zone).concat(top.filter((r) => r.zone !== p.zone));
        }
        top = top.slice(0, 4);
        recoHTML = top.length ? `<p class="eyebrow">Best-fit paras</p><div class="answer__list">${top.map((r) => `
          <a class="mini" href="${esc(homesUrl({ mode, bhk, maxPrice: maxOptionFor(mode, budget), localities: r.locality }))}">
            <span class="status status--${r.status.replace(/ /g, '-')}">${esc(r.status)}</span>
            <b>${esc(r.name)}</b><small>~${esc(money(r.expected_price, mode))} · score ${Math.round(r.score)}</small></a>`).join('')}</div>` : '';
        if (data.tip) recoHTML += `<p class="tip">${esc(data.tip)}</p>`;
      } else {
        recoHTML = '<p class="fine">Add a budget (like "under 30k" or "within 80 lakh") and I\'ll rank neighbourhoods too.</p>';
      }

      const understood = [`to ${mode}`].concat(p.understood.filter((s) => !/^to (rent|buy)$/.test(s)));
      const matchUrl = `/match?${new URLSearchParams({ mode, budget, bhk, p: Object.keys(p.priorities || {}).join(','), run: 1 })}`;
      box.innerHTML = `<p class="eyebrow">Here's what I understood</p>
        <div class="answer__understood">${understood.map((s) => `<span class="tag tag--accent">${esc(s)}</span>`).join('')}</div>
        ${recoHTML}
        <div class="answer__actions">
          <a class="btn btn--crimson" href="${esc(homesUrl(homesParams))}">See ${count} matching home${count === 1 ? '' : 's'} <span>→</span></a>
          <a class="btn btn--ghost" href="${esc(matchUrl)}">Full budget match</a>
        </div>`;
    } catch (err) {
      box.innerHTML = `<p class="eyebrow">Hmm.</p><p>${esc(err.message)}</p>`;
      toast(err.message);
    }
  }
})();
