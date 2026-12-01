/* RentMeDaddy core: shared helpers for every page (no build step). */
(() => {
  'use strict';

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inr = (n) => '₹' + Math.round(n).toLocaleString('en-IN');
  const short = (n) => {
    if (n >= 1e7) return '₹' + (n / 1e7).toFixed(n >= 1e8 ? 1 : 2).replace(/\.?0+$/, '') + ' Cr';
    if (n >= 1e5) return '₹' + (n / 1e5).toFixed(1).replace(/\.0$/, '') + ' L';
    return inr(n);
  };
  const money = (n, mode) => (mode === 'rent' ? inr(n) : short(n));
  const perMonth = (mode) => (mode === 'rent' ? '<small>/mo</small>' : '');

  async function api(path, body) {
    const res = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('is-shown');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('is-shown'), 4200);
  }

  function seg(el, value, onChange) {
    const set = (v) => $$('button', el).forEach((b) => b.classList.toggle('is-active', b.dataset.v === String(v)));
    if (value !== undefined && value !== null) set(value);
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-v]');
      if (!b) return;
      set(b.dataset.v);
      onChange && onChange(b.dataset.v);
    });
    return { set, get: () => $('button.is-active', el)?.dataset.v };
  }

  // ------------------------------------------------------------------ constants & preferences
  const TYPICAL_SQFT = { 1: 550, 2: 950, 3: 1350, 4: 1900 };
  const BUDGET = { rent: { min: 5000, max: 300000, def: 30000, step: 500 }, buy: { min: 1500000, max: 60000000, def: 7500000, step: 50000 } };
  const MAX_OPTS = {
    rent: [10000, 15000, 20000, 25000, 30000, 40000, 50000, 75000, 100000, 150000],
    buy: [2500000, 4000000, 6000000, 8000000, 10000000, 15000000, 20000000, 30000000, 50000000],
  };
  const sliderToBudget = (v, mode) => {
    const { min, max, step } = BUDGET[mode];
    return Math.round((min * Math.pow(max / min, v / 1000)) / step) * step;
  };
  const budgetToSlider = (b, mode) => {
    const { min, max } = BUDGET[mode];
    return Math.round((Math.log(b / min) / Math.log(max / min)) * 1000);
  };

  // What the visitor told us (budget, size, priorities) follows them across pages.
  const DEFAULT_PREFS = { mode: 'rent', bhk: 2, budget: { rent: BUDGET.rent.def, buy: BUDGET.buy.def }, priorities: [] };
  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem('rmd-prefs') || 'null');
      if (p && p.budget) return { ...DEFAULT_PREFS, ...p, budget: { ...DEFAULT_PREFS.budget, ...p.budget } };
    } catch { /* storage unavailable */ }
    return JSON.parse(JSON.stringify(DEFAULT_PREFS));
  }
  const prefs = loadPrefs();
  function savePrefs(patch) {
    Object.assign(prefs, patch || {});
    try { localStorage.setItem('rmd-prefs', JSON.stringify(prefs)); } catch { /* ignore */ }
    updateStickyBar();
  }

  function homesUrl(params) {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') q.set(k, v); });
    const s = q.toString();
    return '/homes' + (s ? '?' + s : '');
  }
  const maxOptionFor = (mode, budget) => MAX_OPTS[mode].find((v) => v >= budget) || '';

  function updateStickyBar() {
    const bar = $('#stickybar');
    if (!bar) return;
    const b = prefs.budget[prefs.mode];
    $('#sbMode').textContent = prefs.mode === 'rent' ? 'Rent' : 'Buy';
    $('#sbLine').innerHTML = `${prefs.bhk} BHK · up to <b>${esc(money(b, prefs.mode))}</b>`;
    $('#sbCta').href = homesUrl({ mode: prefs.mode, bhk: prefs.bhk, maxPrice: maxOptionFor(prefs.mode, b) });
  }

  // ------------------------------------------------------------------ pagination
  // render a numbered pager: « Prev 1 … 4 5 6 … 20 Next »
  function pager(el, { page, totalPages, total, label = 'results', href, onPage }) {
    if (!el) return;
    if (!totalPages || totalPages <= 1) { el.innerHTML = total ? `<p class="pager__info">${total} ${esc(label)}</p>` : ''; return; }
    const nums = new Set([1, totalPages, page - 1, page, page + 1]);
    if (page <= 3) [2, 3, 4].forEach((n) => nums.add(n));
    if (page >= totalPages - 2) [totalPages - 1, totalPages - 2, totalPages - 3].forEach((n) => nums.add(n));
    const list = [...nums].filter((n) => n >= 1 && n <= totalPages).sort((a, b) => a - b);
    const item = (n, text, cls = '', extra = '') => href
      ? `<a href="${esc(href(n))}" data-page="${n}" class="${cls}" ${extra}>${text}</a>`
      : `<button type="button" data-page="${n}" class="${cls}" ${extra}>${text}</button>`;
    let html = item(page - 1, '← Prev', 'pager__step', page <= 1 ? 'aria-disabled="true" tabindex="-1"' : '');
    let prev = 0;
    for (const n of list) {
      if (n - prev > 1) html += '<span aria-hidden="true">…</span>';
      html += item(n, String(n).padStart(2, '0'), '', n === page ? 'aria-current="page"' : `aria-label="Page ${n}"`);
      prev = n;
    }
    html += item(page + 1, 'Next →', 'pager__step', page >= totalPages ? 'aria-disabled="true" tabindex="-1"' : '');
    html += `<p class="pager__info">Page ${page} of ${totalPages}${total ? ` · ${total} ${esc(label)}` : ''}</p>`;
    el.innerHTML = html;
    if (onPage) {
      el.onclick = (e) => {
        const t = e.target.closest('[data-page]');
        if (!t || t.getAttribute('aria-disabled') === 'true') return;
        if (e.metaKey || e.ctrlKey || e.shiftKey) return; // let new-tab clicks through
        e.preventDefault();
        onPage(Number(t.dataset.page));
      };
    }
  }

  // ------------------------------------------------------------------ visuals
  function houseArt(l, wide = false) {
    const floors = Math.min(l.total_floors || 5, wide ? 12 : 9);
    const w = wide ? 1200 : 400, h = wide ? 520 : 300;
    const bw = wide ? 300 : 150, bx = w * 0.5 - bw / 2, fh = (h - 70) / Math.max(floors, 4);
    const seed = [...String(l.id)].reduce((a, c) => a + c.charCodeAt(0), 0);
    let win = '';
    for (let f = 0; f < floors; f++) {
      for (let c = 0; c < 4; c++) {
        const lit = (seed + f * 7 + c * 3) % 4 === 0;
        win += `<rect x="${bx + 14 + c * ((bw - 28) / 4)}" y="${h - 30 - (f + 1) * fh + fh * 0.3}" width="${(bw - 28) / 4 - 9}" height="${fh * 0.42}" fill="${lit ? '#d9b46a' : 'rgba(244,241,236,.07)'}"/>`;
      }
    }
    const top = h - 30 - floors * fh;
    const sunX = w * (0.2 + (seed % 60) / 100);
    return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs><linearGradient id="g${esc(l.id)}${wide ? 'w' : ''}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#14060a"/><stop offset=".7" stop-color="#4b0b1b"/><stop offset="1" stop-color="#e5132b"/></linearGradient></defs>
      <rect width="${w}" height="${h}" fill="url(#g${esc(l.id)}${wide ? 'w' : ''})"/>
      <circle cx="${sunX}" cy="${h * 0.62}" r="${h * 0.12}" fill="#d9b46a" opacity=".55"/>
      <rect x="${bx - 90}" y="${top + 60}" width="70" height="${h - top - 60}" fill="#0e0e13"/>
      <rect x="${bx + bw + 16}" y="${top + 34}" width="90" height="${h - top - 34}" fill="#0e0e13"/>
      <rect x="${bx}" y="${top}" width="${bw}" height="${h - top}" fill="#07070a"/>
      ${win}
      <rect y="${h - 30}" width="${w}" height="30" fill="#07070a"/>
    </svg>`;
  }

  const verdictCls = (v) => 'v--' + String(v).replace(/ /g, '-');
  const badge = (ai) => (ai ? `<span class="badge ${verdictCls(ai.verdict)}"><i></i>${esc(ai.verdict)}</span>` : '');

  function cardHTML(l) {
    const delta = l.ai ? `<span class="card__delta"><span class="${l.ai.delta_pct > 0 ? 'up' : 'down'}">${l.ai.delta_pct > 0 ? '▲' : '▼'} ${Math.abs(l.ai.delta_pct)}%</span> vs AI fair price ${esc(money(l.ai.fair_price, l.mode))}</span>` : '';
    const furn = l.furnishing === 'full' ? 'Furnished' : l.furnishing === 'semi' ? 'Semi-furnished' : 'Unfurnished';
    return `<a class="card" href="/listing/${encodeURIComponent(l.id)}">
      <div class="card__art">
        ${l.image ? `<img src="${esc(l.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}${houseArt(l)}
        ${badge(l.ai)}
        <div class="card__over"><span class="card__price">${esc(money(l.price, l.mode))}${perMonth(l.mode)}</span><span class="card__posted">${l.postedDaysAgo === 0 ? 'Today' : l.postedDaysAgo + 'd ago'} · ${esc(l.postedBy)}</span></div>
      </div>
      <div class="card__body">
        <p class="card__loc">${esc(l.localityName)} · ${l.bhk} BHK</p>
        <p class="card__title">${esc(l.title)}</p>
        ${delta}
        <div class="card__facts"><span>${l.sqft} sq.ft</span><span>₹${l.rate.toLocaleString('en-IN')}/sq.ft</span><span>Floor ${l.floor}/${l.total_floors}</span><span>${furn}</span></div>
      </div></a>`;
  }

  function ring(score) {
    const r = 27, c = 2 * Math.PI * r;
    const color = score >= 75 ? 'var(--mint)' : score >= 55 ? 'var(--gold)' : 'var(--crimson-2)';
    return `<div class="ring"><svg viewBox="0 0 64 64" width="64" height="64"><circle cx="32" cy="32" r="${r}" fill="none" stroke="var(--line-2)" stroke-width="3"/>
      <circle cx="32" cy="32" r="${r}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-dasharray="${(c * score) / 100} ${c}"/></svg><span>${Math.round(score)}</span></div>`;
  }

  function gauge(lo, hi, marks) {
    const vals = [lo, hi, ...marks.map((m) => m.v)];
    const min = Math.min(...vals) * 0.9, max = Math.max(...vals) * 1.1;
    const p = (v) => ((v - min) / (max - min)) * 100;
    return `<div class="gauge"><div class="gauge__track" style="left:${p(lo)}%;right:${100 - p(hi)}%"></div>
      ${marks.map((m) => `<div class="gauge__pin" style="left:${p(m.v)}%">${esc(m.label)}</div>`).join('')}</div>`;
  }

  // ------------------------------------------------------------------ chrome
  function initChrome() {
    const page = document.body.dataset.page;
    $$('.nav__links a').forEach((a) => a.classList.toggle('is-active', a.dataset.nav === page));

    const menu = $('#menuBtn'), links = $('#navLinks');
    menu.addEventListener('click', () => {
      const open = links.classList.toggle('is-open');
      menu.setAttribute('aria-expanded', open);
      menu.firstElementChild.textContent = open ? 'Close' : 'Menu';
      document.body.style.overflow = open ? 'hidden' : '';
    });

    const nav = $('#nav'), bar = $('#stickybar'), footer = $('.footer');
    const showBar = page !== 'homes' && page !== 'listing';
    let ticking = false;
    const onScroll = () => {
      nav.classList.toggle('is-scrolled', scrollY > 30);
      const nearFooter = footer.getBoundingClientRect().top < innerHeight - 40;
      bar.classList.toggle('is-shown', showBar && scrollY > innerHeight * 0.6 && !nearFooter);
      ticking = false;
    };
    addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
    onScroll();
    updateStickyBar();

    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => entries.forEach((en) => {
        if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); }
      }), { threshold: 0.08 });
      $$('.section__head, .page-hero > *, .chapter, .map-wrap, .footer__top, .footer__mega').forEach((el) => { el.classList.add('reveal'); io.observe(el); });
    }

    // Live indicator: green when MagicBricks data is flowing.
    api('/api/health').then((h) => {
      const live = $('#navLive');
      if (h.source === 'magicbricks') { live.hidden = false; live.querySelector('span').textContent = `Live · ${h.listings}`; live.title = 'Live listings from MagicBricks'; }
      document.dispatchEvent(new CustomEvent('rmd:health', { detail: h }));
    }).catch(() => {});
  }

  window.RMD = {
    $, $$, esc, inr, short, money, perMonth, api, toast, seg,
    TYPICAL_SQFT, BUDGET, MAX_OPTS, sliderToBudget, budgetToSlider, maxOptionFor,
    prefs, savePrefs, homesUrl, updateStickyBar,
    pager, houseArt, badge, verdictCls, cardHTML, ring, gauge,
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initChrome);
  else initChrome();
})();
