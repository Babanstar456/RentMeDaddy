/* EMI, loan eligibility, rent affordability, West Bengal area units. */
(() => {
  'use strict';
  const { $, $$, esc, inr, short, homesUrl } = window.RMD;
  const n = (sel) => Number($(sel).value) || 0;
  const emi = (P, rate, years) => { const r = rate / 1200, k = years * 12; return r ? (P * r * (1 + r) ** k) / ((1 + r) ** k - 1) : P / k; };
  const out = (k, v, sub = '') => `<div><span>${k}</span><b>${v}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;

  function calcEmi() {
    const P = n('#tLoan'), e = emi(P, n('#tRate'), n('#tYears')), total = e * n('#tYears') * 12;
    $('#emiOut').innerHTML = `<div class="kv">${out('Monthly EMI', inr(e))}${out('Total interest', short(total - P))}${out('Total payable', short(total))}</div>
      <p class="fine">Lenders typically cap EMIs at about 50% of net income, so you'd want a net income of at least <b>${inr(e / 0.5)}</b>/month for this loan.</p>
      <a class="btn btn--ghost btn--sm" href="${esc(homesUrl({ mode: 'buy', maxPrice: Math.round(P / 0.8) }))}">Homes up to ${esc(short(P / 0.8))} (with 20% down) →</a>`;
  }
  function calcElig() {
    const room = Math.max(n('#tIncome') * 0.5 - n('#tExisting'), 0);
    const r = n('#tRate2') / 1200, k = n('#tYears2') * 12;
    const loan = r ? room * ((1 + r) ** k - 1) / (r * (1 + r) ** k) : room * k;
    const prop = loan / 0.8;
    $('#eligOut').innerHTML = `<div class="kv">${out('Max EMI', inr(room))}${out('Loan eligibility', short(loan))}${out('Property budget', short(prop), 'at 80% loan-to-value')}</div>
      <p class="fine">Plus about 7% for stamp duty and registration in West Bengal (~${esc(short(prop * 0.07))}).</p>
      <a class="btn btn--crimson btn--sm" href="/match?mode=buy&budget=${Math.round(prop)}&bhk=2&run=1">AI: which paras fit ${esc(short(prop))}? →</a>`;
  }
  function calcRent() {
    const inc = n('#tIncome3'), max = inc * 0.3, bed = inc * 0.25;
    $('#rentOut').innerHTML = `<div class="kv">${out('Comfortable rent', inr(max), '30% of income')}${out('Stretch', inr(inc * 0.4), '40%: tight')}${out('PG bed budget', inr(bed), 'food often included')}</div>
      <div class="answer__actions"><a class="btn btn--crimson btn--sm" href="/match?mode=rent&budget=${Math.round(max)}&bhk=${max > 30000 ? 2 : 1}&run=1">AI budget match →</a>
      <a class="btn btn--ghost btn--sm" href="${esc(homesUrl({ mode: 'rent', maxPrice: [10000, 15000, 20000, 25000, 30000, 40000, 50000, 75000, 100000, 150000].find((v) => v >= max) || '' }))}">Flats ≤ ${esc(inr(max))}</a>
      <a class="btn btn--ghost btn--sm" href="/pg?maxPrice=${[4000, 6000, 8000, 10000, 12000, 15000, 20000].find((v) => v >= bed) || 20000}">PGs ≤ ${esc(inr(bed))}</a></div>`;
  }
  // West Bengal: 1 katha = 720 sq.ft, 1 chatak = 45 sq.ft, 1 bigha = 20 katha, 1 decimal = 435.6 sq.ft
  const SQFT = { sqft: 1, sqm: 10.7639, sqyd: 9, katha: 720, chatak: 45, bigha: 14400, decimal: 435.6, acre: 43560 };
  const LABEL = { sqft: 'Sq.ft', sqm: 'Sq.m', sqyd: 'Sq.yd', katha: 'Katha', chatak: 'Chatak', bigha: 'Bigha', decimal: 'Decimal', acre: 'Acre' };
  function calcArea() {
    const sq = n('#tArea') * SQFT[$('#tUnit').value];
    $('#areaOut').innerHTML = `<div class="kv">${Object.keys(SQFT).filter((u) => u !== $('#tUnit').value).map((u) => out(LABEL[u], (sq / SQFT[u]).toLocaleString('en-IN', { maximumFractionDigits: u === 'sqft' || u === 'sqm' ? 0 : 3 }))).join('')}</div>
      <p class="fine">West Bengal: 1 katha = 720 sq.ft = 16 chatak; 1 bigha = 20 katha.</p>`;
  }
  const bind = (form, fn) => { $(form).addEventListener('input', fn); $(form).addEventListener('submit', (e) => e.preventDefault()); fn(); };
  bind('#emiForm', calcEmi); bind('#eligForm', calcElig); bind('#rentForm', calcRent); bind('#areaForm', calcArea);
  $$('.tool').forEach(() => {});
})();
