/* Explore: price spectrum + map. */
(() => {
  'use strict';
  const { $, esc, inr, money, api, toast, seg, TYPICAL_SQFT, prefs, savePrefs, sliderToBudget, budgetToSlider, homesUrl, maxOptionFor } = window.RMD;
  const spec = { mode: prefs.mode, bhk: prefs.bhk };
  let localities = [];

  function syncSlider() {
    $('#specRange').value = budgetToSlider(prefs.budget[spec.mode], spec.mode);
    $('#specOut').textContent = money(prefs.budget[spec.mode], spec.mode);
  }

  function renderSpectrum() {
    const { mode, bhk } = spec;
    const sqft = TYPICAL_SQFT[bhk];
    const budget = prefs.budget[mode];
    const budgetRate = budget / sqft;
    const [axMin, axMax] = mode === 'rent' ? [8, 130] : [2500, 30000];
    const pos = (v) => Math.max(0, Math.min(100, (Math.log(v / axMin) / Math.log(axMax / axMin)) * 100));
    const rows = [...localities].sort((a, b) => b[mode][1] - a[mode][1]);
    const fits = rows.filter((l) => budgetRate >= l[mode][0]).length;
    const unit = mode === 'rent' ? '/sq.ft/mo' : '/sq.ft';

    $('#specBudget').innerHTML = `At <b>${esc(money(budget, mode))}</b>, a ${bhk} BHK of about ${sqft} sq.ft works out to <b>${inr(budgetRate)}${unit}</b>. That fits in <b>${fits} of ${rows.length}</b> paras.`;
    const ticks = mode === 'rent' ? [10, 20, 40, 80, 120] : [3000, 6000, 12000, 20000, 30000];
    $('#spectrumList').innerHTML = rows.map((l) => {
      const [lo, hi] = l[mode];
      const fit = budgetRate >= lo;
      const mid = (pos(lo) + pos(hi)) / 2;
      return `<a class="spec-row ${fit ? 'is-fit' : 'is-out'}" style="text-decoration:none" href="${esc(homesUrl({ mode, localities: l.id, bhk, maxPrice: fit ? maxOptionFor(mode, budget) : '' }))}">
        <div class="spec-row__name">${esc(l.name)}<small>${esc(l.zone)}</small></div>
        <div class="spec-track" title="₹${lo}–₹${hi}${unit}">
          <div class="spec-bar" style="left:${pos(lo)}%;right:${100 - pos(hi)}%;background-position:${mid}% 0"></div>
          <div class="spec-mark" style="left:${pos(budgetRate)}%"></div>
        </div>
        <div class="spec-row__val"><b>${esc(money(lo * sqft, mode))} – ${esc(money(hi * sqft, mode))}</b>₹${lo.toLocaleString('en-IN')}–${hi.toLocaleString('en-IN')}${unit}</div>
      </a>`;
    }).join('') + `<div class="spec-axis">${ticks.map((t) =>
      `<span style="position:absolute;left:${pos(t)}%;transform:translateX(-50%)">₹${t >= 1000 ? t / 1000 + 'k' : t}</span>`).join('')}</div>`;
  }

  // ---- map (Mappls / MapmyIndia)
  let map, mapReady = false, markers = [];
  function rampColor(t) {
    const stops = [[70, 227, 168], [217, 180, 106], [229, 19, 43]];
    const s = t < 0.5 ? 0 : 1, k = t < 0.5 ? t * 2 : (t - 0.5) * 2;
    return `rgb(${stops[s].map((v, i) => Math.round(v + (stops[s + 1][i] - v) * k)).join(',')})`;
  }
  function initMap() {
    if (typeof mappls === 'undefined') {
      $('#map').innerHTML = '<p class="empty">Map unavailable: set MAPPLS_API_KEY in .env.</p>';
      return;
    }
    map = new mappls.Map('map', { center: { lat: 22.565, lng: 88.39 }, zoom: 11, zoomControl: true, scrollwheel: false });
    map.addListener('load', () => {
      mapReady = true;
      // Prefer a night style when the account offers one.
      try {
        const styles = mappls.getStyles ? mappls.getStyles() : [];
        const night = (styles || []).find((s) => /night|dark/i.test(`${s.name} ${s.displayName}`));
        if (night) mappls.setStyle(night.name);
      } catch { /* style list not available on this key */ }
      renderMap();
    });
  }
  function renderMap() {
    if (!mapReady) return;
    markers.forEach((m) => { try { mappls.remove({ map, layer: m }); } catch { /* already gone */ } });
    markers = [];
    const mode = spec.mode;
    const mids = localities.map((l) => Math.sqrt(l[mode][0] * l[mode][1]));
    const lo = Math.min(...mids), hi = Math.max(...mids);
    const unit = mode === 'rent' ? '/sq.ft/month' : '/sq.ft';
    localities.forEach((l, i) => {
      const t = Math.log(mids[i] / lo) / Math.log(hi / lo);
      const size = Math.round(34 + t * 34);
      const label = mode === 'rent' ? `₹${Math.round(mids[i])}` : `₹${(mids[i] / 1000).toFixed(1)}k`;
      const html = `<div class="mpin" style="width:${size}px;height:${size}px;background:${rampColor(t)}" title="${esc(l.name)}"><span>${label}</span></div>`;
      const popup = `<div class="mpop"><h4>${esc(l.name)}</h4><p><i>${esc(l.tagline)}</i></p>
          <p><b>₹${l[mode][0].toLocaleString('en-IN')} – ₹${l[mode][1].toLocaleString('en-IN')}</b> ${unit}</p>
          <p>${l.counts[mode]} homes listed for ${mode}</p>
          <p><a href="${esc(homesUrl({ mode, localities: l.id }))}">See homes →</a></p></div>`;
      markers.push(new mappls.Marker({ map, position: { lat: l.lat, lng: l.lng }, html, width: size, height: size, offset: [0, size / 2], popupHtml: popup }));
    });
    $('#mapLegend').innerHTML = `<b>${mode === 'rent' ? 'Rent' : 'Sale'} ₹/sq.ft</b><div class="grad"></div><div class="ends"><span>₹${Math.round(lo).toLocaleString('en-IN')}</span><span>₹${Math.round(hi).toLocaleString('en-IN')}</span></div><div class="mcredit">Map © Mappls MapmyIndia</div>`;
  }

  api('/api/localities').then((data) => {
    localities = data;
    seg($('#specMode'), spec.mode, (v) => { spec.mode = v; savePrefs({ mode: v }); syncSlider(); renderSpectrum(); renderMap(); });
    seg($('#specBhk'), spec.bhk, (v) => { spec.bhk = Number(v); savePrefs({ bhk: spec.bhk }); renderSpectrum(); });
    $('#specRange').addEventListener('input', (e) => {
      savePrefs({ budget: { ...prefs.budget, [spec.mode]: sliderToBudget(Number(e.target.value), spec.mode) } });
      $('#specOut').textContent = money(prefs.budget[spec.mode], spec.mode);
      renderSpectrum();
    });
    syncSlider();
    renderSpectrum();
    initMap();
  }).catch((e) => toast('Could not load localities: ' + e.message));
})();
