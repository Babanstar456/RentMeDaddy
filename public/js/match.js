/* Budget match: AI-ranked localities, paginated 5 per page. */
(() => {
  'use strict';
  const { $, $$, esc, money, api, toast, seg, BUDGET, prefs, savePrefs, sliderToBudget, budgetToSlider, homesUrl, maxOptionFor, pager, ring } = window.RMD;
  const PER_PAGE = 5;

  // URL params (from the home page "Full budget match" link) override saved prefs.
  const qs = new URLSearchParams(location.search);
  if (qs.get('mode') === 'rent' || qs.get('mode') === 'buy') {
    const mode = qs.get('mode');
    const b = Number(qs.get('budget'));
    savePrefs({
      mode,
      bhk: Math.min(Math.max(Number(qs.get('bhk')) || prefs.bhk, 1), 4),
      budget: b ? { ...prefs.budget, [mode]: Math.min(Math.max(b, BUDGET[mode].min), BUDGET[mode].max) } : prefs.budget,
      priorities: qs.has('p') ? qs.get('p').split(',').filter(Boolean) : prefs.priorities,
    });
  }

  let results = null, page = 1;

  function syncBudgetUI() {
    const mode = prefs.mode;
    $('#budgetRange').value = budgetToSlider(prefs.budget[mode], mode);
    $('#budgetOut').textContent = money(prefs.budget[mode], mode) + (mode === 'rent' ? ' / mo' : '');
    $('#budgetMin').textContent = money(BUDGET[mode].min, mode);
    $('#budgetMax').textContent = money(BUDGET[mode].max, mode);
  }

  seg($('#matchMode'), prefs.mode, (v) => { savePrefs({ mode: v }); syncBudgetUI(); });
  seg($('#matchBhk'), prefs.bhk, (v) => savePrefs({ bhk: Number(v) }));
  $('#budgetRange').addEventListener('input', (e) => {
    savePrefs({ budget: { ...prefs.budget, [prefs.mode]: sliderToBudget(Number(e.target.value), prefs.mode) } });
    syncBudgetUI();
  });
  $$('#prio button').forEach((b) => b.classList.toggle('is-on', prefs.priorities.includes(b.dataset.k)));
  $('#prio').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-k]');
    if (!b) return;
    b.classList.toggle('is-on');
    savePrefs({ priorities: $$('#prio button.is-on').map((x) => x.dataset.k) });
  });
  $('#matchForm').addEventListener('submit', (e) => { e.preventDefault(); run(); });
  syncBudgetUI();

  async function run() {
    const btn = $('#matchForm button[type=submit]');
    btn.disabled = true;
    $('#recoList').innerHTML = '<li class="skeleton" style="min-height:110px"></li>'.repeat(3);
    $('#recoPager').innerHTML = '';
    try {
      const priorities = Object.fromEntries(prefs.priorities.map((k) => [k, 1]));
      results = await api('/api/ai/recommend', { mode: prefs.mode, budget: prefs.budget[prefs.mode], bhk: prefs.bhk, priorities, limit: 50 });
      page = 1;
      render();
    } catch (err) {
      $('#recoList').innerHTML = '';
      $('#matchSummary').textContent = err.message;
      toast(err.message);
    } finally {
      btn.disabled = false;
    }
  }

  function render() {
    const d = results, mode = d.mode;
    const totalPages = Math.ceil(d.results.length / PER_PAGE);
    $('#matchSummary').innerHTML = `With <em>${esc(money(d.budget, mode))}${mode === 'rent' ? ' a month' : ''}</em> for a ${d.bhk} BHK of about ${d.sqft} sq.ft, <em>${d.matches} of ${d.results.length}</em> Kolkata paras are in play.`
      + (d.tip ? `<div class="tip">${esc(d.tip)}</div>` : '');
    const slice = d.results.slice((page - 1) * PER_PAGE, page * PER_PAGE);
    $('#recoList').innerHTML = slice.map((r, i) => {
      const rank = (page - 1) * PER_PAGE + i + 1;
      const fits = r.status !== 'out of range';
      return `<li class="${fits ? '' : 'is-out'}" style="animation-delay:${i * 60}ms">
        ${ring(r.score)}
        <div>
          <h3><small>${String(rank).padStart(2, '0')}</small>${esc(r.name)}</h3>
          <p class="tl">${esc(r.tagline)}</p>
          <div class="why">${r.reasons.map((x) => `<span class="tag">${esc(x)}</span>`).join('')}</div>
        </div>
        <div class="price">
          <span class="status status--${r.status.replace(/ /g, '-')}">${esc(r.status)}</span>
          <b>${esc(money(r.expected_price, mode))}</b>
          <small>typical · ₹${r.rate.toLocaleString('en-IN')}/sq.ft</small>
          <a class="link-btn" href="${esc(homesUrl({ mode, localities: r.locality, bhk: d.bhk, maxPrice: fits ? maxOptionFor(mode, d.budget) : '' }))}">See homes →</a>
        </div>
      </li>`;
    }).join('');
    pager($('#recoPager'), { page, totalPages, total: d.results.length, label: 'localities', onPage: (n) => {
      page = n; render();
      $('#matchSummary').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } });
  }

  run();
})();
