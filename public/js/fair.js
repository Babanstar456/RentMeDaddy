/* Fair-price estimator. Prefillable via URL (?locality&mode&bhk&sqft&floor&total&age&furnishing&amenities&ask&run=1). */
(() => {
  'use strict';
  const { $, $$, esc, inr, short, money, api, toast, seg, TYPICAL_SQFT, prefs, gauge } = window.RMD;
  const qs = new URLSearchParams(location.search);

  let eMode;
  api('/api/localities').then((locs) => {
    const sel = $('#eLocality');
    locs.slice().sort((a, b) => a.name.localeCompare(b.name)).forEach((l) => sel.insertAdjacentHTML('beforeend', `<option value="${esc(l.id)}">${esc(l.name)}</option>`));
    sel.value = qs.get('locality') || 'salt-lake';
    eMode = seg($('#eMode'), qs.get('mode') || prefs.mode, (v) => { $('#eAsk').placeholder = v === 'rent' ? 'e.g. 32000' : 'e.g. 8500000'; });
    $('#eBhk').addEventListener('change', (e) => { $('#eSqft').value = TYPICAL_SQFT[e.target.value]; });
    $('#eAmen').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) b.classList.toggle('is-on'); });
    $('#fairForm').addEventListener('submit', (e) => { e.preventDefault(); run(); });

    const setIf = (sel, k) => { if (qs.has(k)) $(sel).value = qs.get(k); };
    setIf('#eBhk', 'bhk'); setIf('#eSqft', 'sqft'); setIf('#eFloor', 'floor'); setIf('#eTotal', 'total');
    setIf('#eAge', 'age'); setIf('#eFurnish', 'furnishing'); setIf('#eAsk', 'ask');
    if (!qs.has('sqft')) $('#eSqft').value = TYPICAL_SQFT[$('#eBhk').value];
    if (qs.has('amenities')) { const a = qs.get('amenities').split(','); $$('#eAmen button').forEach((b) => b.classList.toggle('is-on', a.includes(b.dataset.k))); }
    if (qs.get('run')) run();
  });

  async function run() {
    const mode = eMode.get();
    const floor = Number($('#eFloor').value) || 0;
    const body = {
      locality: $('#eLocality').value, mode, bhk: Number($('#eBhk').value), sqft: Number($('#eSqft').value) || null,
      floor, total_floors: Math.max(Number($('#eTotal').value) || 1, floor, 1),
      age: Number($('#eAge').value) || 0, furnishing: $('#eFurnish').value,
      amenities: $$('#eAmen button.is-on').map((b) => b.dataset.k),
    };
    const ask = Number($('#eAsk').value) || 0;
    const out = $('#fairResult');
    out.innerHTML = '<div class="skeleton"></div>';
    try {
      const r = await api('/api/ai/estimate', body);
      const f = r.finance;
      let verdict = '';
      if (ask) {
        const d = ((ask - r.price.p50) / r.price.p50) * 100;
        const v = ask <= r.price.p10 ? 'a great deal' : d <= 6 ? 'a fair price' : ask <= r.price.p90 ? 'slightly high' : 'overpriced';
        verdict = `<p class="lede">An asking price of <b>${esc(money(ask, mode))}</b> is <b class="${d > 0 ? 'up' : 'down'}">${Math.abs(d).toFixed(1)}% ${d > 0 ? 'above' : 'below'}</b> the fair price, so it's <b>${v}</b>.</p>`;
      }
      const marks = [{ v: r.price.p50, label: 'Fair' }].concat(ask ? [{ v: ask, label: 'Asking' }] : []);
      const all = [{ name: r.name, price: r.price.p50, self: true }].concat(r.comparisons.map((c) => ({ name: c.name, price: c.price })));
      const maxP = Math.max(...all.map((a) => a.price));
      const unit = mode === 'rent' ? '/sq.ft/mo' : '/sq.ft';
      out.innerHTML = `<div class="est">
        <p class="eyebrow">${esc(r.name)} · ${body.bhk} BHK · ${r.sqft} sq.ft · ${mode}</p>
        <p class="est__big">${esc(money(r.price.p50, mode))}${mode === 'rent' ? ' <small>a month</small>' : ''}</p>
        <p class="est__range">Likely range <b>${esc(money(r.price.p10, mode))} – ${esc(money(r.price.p90, mode))}</b> · ₹${r.rate.p50.toLocaleString('en-IN')}${unit}</p>
        ${gauge(r.price.p10, r.price.p90, marks)}
        <div class="gauge__ends"><span>P10</span><span>P90</span></div>
        ${verdict}
        <div class="kv">${mode === 'buy' ? `
          <div><span>Down payment · 20%</span><b>${esc(short(f.down_payment))}</b></div>
          <div><span>EMI · ${f.years}y @ ${(f.rate * 100).toFixed(1)}%</span><b>${esc(inr(f.emi))}</b></div>
          <div><span>Stamp duty + reg.</span><b>${esc(short(f.stamp_duty_est))}</b></div>
          <div><span>Gross rental yield</span><b>${r.rental_yield}%</b></div>` : `
          <div><span>Income needed · 30% rule</span><b>${esc(inr(f.min_monthly_income))}</b></div>
          <div><span>Typical deposit · 3 mo</span><b>${esc(inr(f.deposit_est))}</b></div>
          <div><span>Market band</span><b>₹${r.band[0]}–${r.band[1]}</b></div>`}
        </div>
        <p class="eyebrow">The same home elsewhere</p>
        <div class="bars">${all.map((a) => `<div class="bars__row ${a.self ? 'is-self' : ''}"><span>${esc(a.name)}</span><div class="bars__fill" style="width:${(a.price / maxP) * 100}%"></div><span>${esc(money(a.price, mode))}</span></div>`).join('')}</div>
      </div>`;
    } catch (err) {
      out.innerHTML = `<div class="placeholder"><p class="eyebrow">Couldn't estimate</p><p>${esc(err.message)}</p></div>`;
      toast(err.message);
    }
  }
})();
