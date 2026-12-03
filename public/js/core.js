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

  // Auth token provider is set once auth initialises (Firebase ID token or dev token).
  let tokenProvider = async () => null;
  async function api(path, body, method) {
    const headers = body ? { 'Content-Type': 'application/json' } : {};
    const t = await tokenProvider().catch(() => null);
    if (t) headers.Authorization = 'Bearer ' + t;
    const res = await fetch(path, { method: method || (body ? 'POST' : 'GET'), headers, body: body ? JSON.stringify(body) : undefined });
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

  const CTYPE = { office: 'Office', coworking: 'Co-working', shop: 'Shop', showroom: 'Showroom', warehouse: 'Warehouse' };
  const GENDER = { boys: 'Boys', girls: 'Girls', coed: 'Co-ed' };
  const FOOD = { veg: 'Veg meals', nonveg: 'Veg + non-veg meals', none: 'No food' };
  const shortlist = new Set();
  // Compare tray (up to 3 listings, per browser).
  const compare = new Set((() => { try { return JSON.parse(localStorage.getItem('rmd-compare') || '[]'); } catch { return []; } })());
  const saveCompare = () => { try { localStorage.setItem('rmd-compare', JSON.stringify([...compare])); } catch { /* ignore */ } renderCompareTray(); };
  function renderCompareTray() {
    let tray = document.getElementById('compareTray');
    if (!compare.size) { if (tray) tray.remove(); return; }
    if (!tray) { tray = document.createElement('div'); tray.id = 'compareTray'; tray.className = 'compare-tray'; document.body.appendChild(tray); }
    tray.innerHTML = `<span><b>${compare.size}</b> of 3 to compare</span><a class="btn btn--crimson btn--sm" href="/compare?ids=${[...compare].map(encodeURIComponent).join(',')}">Compare →</a><button type="button" class="link-btn" data-compare-clear>Clear</button>`;
  }
  const heart = (id) => `<span class="heart ${shortlist.has(id) ? 'is-on' : ''}" role="button" tabindex="0" aria-label="Shortlist" data-heart="${esc(id)}">♥</span>`;

  function cardHTML(l) {
    const cat = l.category || 'residential';
    const price = l.fromPrice ?? l.price;
    const delta = l.ai ? `<span class="card__delta"><span class="${l.ai.delta_pct > 0 ? 'up' : 'down'}">${l.ai.delta_pct > 0 ? '▲' : '▼'} ${Math.abs(l.ai.delta_pct)}%</span> vs AI fair price ${esc(money(l.ai.fair_price, l.mode))}${cat === 'pg' ? '/bed' : ''}</span>` : '';
    let loc, facts, priceTag;
    if (cat === 'pg') {
      loc = `${esc(l.localityName)} · ${GENDER[l.gender] || ''} PG`;
      priceTag = `${esc(inr(price))}<small>/bed</small>`;
      facts = [(l.rooms || []).map((r) => r.type).join(' · ') + ' sharing', FOOD[l.food], l.distanceKm != null ? `${l.distanceKm} km to campus` : l.college ? `${l.college.km} km · ${esc(l.college.name)}` : '',
        l.bedsAvailable != null ? `${l.bedsAvailable} beds free` : '', l.rating ? `★ ${l.rating}` : ''];
    } else if (cat === 'commercial') {
      loc = `${esc(l.localityName)} · ${CTYPE[l.ctype] || 'Commercial'}`;
      priceTag = `${esc(money(price, l.mode))}${perMonth(l.mode)}`;
      facts = [`${(l.sqft || 0).toLocaleString('en-IN')} sq.ft`, `₹${(l.rate || 0).toLocaleString('en-IN')}/sq.ft`, l.seats ? `${l.seats} seats` : '', l.floor === 0 ? 'Ground floor' : `Floor ${l.floor}`];
    } else {
      const furn = l.furnishing === 'full' ? 'Furnished' : l.furnishing === 'semi' ? 'Semi-furnished' : 'Unfurnished';
      loc = `${esc(l.localityName)} · ${l.bhk} BHK`;
      priceTag = `${esc(money(price, l.mode))}${perMonth(l.mode)}`;
      facts = [`${l.sqft} sq.ft`, `₹${(l.rate || 0).toLocaleString('en-IN')}/sq.ft`, `Floor ${l.floor}/${l.total_floors}`, furn];
    }
    const flags = [l.verified ? '<span class="flag flag--ok">Verified</span>' : '', l.source === 'owner' ? '<span class="flag">Owner · zero brokerage</span>' : '',
      l.source === 'sample' ? '<span class="flag flag--muted">Sample</span>' : ''].join('');
    return `<a class="card" href="/listing/${encodeURIComponent(l.id)}">
      <div class="card__art">
        ${l.image ? `<img src="${esc(l.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}${houseArt(l)}
        ${badge(l.ai)}${heart(l.id)}<span class="cmp ${compare.has(l.id) ? 'is-on' : ''}" role="button" tabindex="0" data-compare="${esc(l.id)}" aria-label="Add to compare">⇄</span>
        <div class="card__over"><span class="card__price">${priceTag}</span><span class="card__posted">${l.postedDaysAgo === 0 ? 'Today' : (l.postedDaysAgo ?? 0) + 'd ago'} · ${esc(l.postedBy)}</span></div>
      </div>
      <div class="card__body">
        <p class="card__loc">${loc}</p>
        <p class="card__title">${esc(l.title)}</p>
        ${flags ? `<div class="flags">${flags}</div>` : ''}
        ${delta}
        <div class="card__facts">${facts.filter(Boolean).map((f) => `<span>${f}</span>`).join('')}</div>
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
    const drop = $('.nav__drop');
    if (drop) {
      const btn = drop.querySelector('.nav__dropbtn');
      if (drop.querySelector('a.is-active')) btn.classList.add('is-active');
      btn.addEventListener('click', (e) => { e.stopPropagation(); const open = drop.classList.toggle('is-open'); btn.setAttribute('aria-expanded', open); });
      document.addEventListener('click', (e) => { if (!drop.contains(e.target)) { drop.classList.remove('is-open'); btn.setAttribute('aria-expanded', 'false'); } });
    }
    auth.ready.then(renderNavAuth);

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

  // ------------------------------------------------------------------ auth (Firebase or developer login)
  const loadScript = (src) => new Promise((ok, fail) => { const t = document.createElement('script'); t.src = src; t.onload = ok; t.onerror = fail; document.head.appendChild(t); });
  const FB_SDK = 'https://www.gstatic.com/firebasejs/10.14.1/';
  const auth = { mode: 'none', user: null, fb: null, features: {} };
  const devToken = { get() { try { return localStorage.getItem('rmd-dev-token'); } catch { return null; } }, set(v) { try { v ? localStorage.setItem('rmd-dev-token', v) : localStorage.removeItem('rmd-dev-token'); } catch { /* ignore */ } } };
  auth.ready = (async () => {
    try {
      const cfg = await (await fetch('/api/config')).json();
      auth.mode = cfg.auth;
      auth.features = cfg.features || {};
      if (cfg.auth === 'firebase') {
        await loadScript(FB_SDK + 'firebase-app-compat.js');
        await loadScript(FB_SDK + 'firebase-auth-compat.js');
        window.firebase.initializeApp(cfg.firebase);
        auth.fb = window.firebase.auth();
        await new Promise((r) => { const un = auth.fb.onAuthStateChanged(() => { un(); r(); }); });
        tokenProvider = async () => (auth.fb.currentUser ? auth.fb.currentUser.getIdToken() : null);
      } else if (cfg.auth === 'dev') {
        tokenProvider = async () => devToken.get();
      }
      if (await tokenProvider()) {
        try { auth.user = await api('/api/me'); } catch { auth.user = null; devToken.set(null); }
      }
      if (auth.user) {
        api('/api/me/shortlist').then((r) => { r.ids.forEach((id) => shortlist.add(id)); $$('[data-heart]').forEach((h) => h.classList.toggle('is-on', shortlist.has(h.dataset.heart))); }).catch(() => {});
      }
    } catch (e) { console.warn('auth init failed', e); }
    return auth.user;
  })();
  auth.signOut = async () => { if (auth.fb) await auth.fb.signOut(); devToken.set(null); location.href = '/'; };
  auth.devLogin = async (email, name) => { const r = await api('/api/auth/dev', { email, name }); devToken.set(r.token); return r.user; };
  auth.loginUrl = () => '/login?next=' + encodeURIComponent(location.pathname + location.search);
  auth.require = async (msg) => {
    await auth.ready;
    if (!auth.user) { if (msg) toast(msg); setTimeout(() => { location.href = auth.loginUrl(); }, msg ? 900 : 0); throw new Error('login required'); }
    return auth.user;
  };

  // ------------------------------------------------------------------ nav: account menu + notifications bell
  let lastNotif = null;
  function renderNavAuth() {
    const el = $('#navAuth');
    if (!el) return;
    if (!auth.user) { el.innerHTML = `<a class="nav__signin" href="${esc(auth.loginUrl())}">Sign in</a>`; return; }
    const u = auth.user;
    el.innerHTML = `<div class="bell"><button type="button" class="bell__btn" aria-label="Notifications"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg><b class="bell__count" hidden></b></button>
        <div class="bell__panel" hidden><div class="bell__head"><span class="eyebrow">Notifications</span><button type="button" class="link-btn" data-readall>Mark all read</button></div><div class="bell__list"></div><a class="bell__all" href="/account?tab=notifications">All notifications →</a></div></div>
      <div class="acct"><button type="button" class="acct__btn" aria-label="Account menu" aria-haspopup="menu" aria-expanded="false"><span class="acct__avatar">${esc((u.name || u.email || '?')[0].toUpperCase())}</span><span class="acct__name">${esc((u.name || '').split(' ')[0] || 'Account')}</span><span class="acct__caret" aria-hidden="true">▾</span></button>
        <div class="acct__menu" hidden><p class="acct__who"><b>${esc(u.name || 'You')}</b><small>${esc(u.email || '')} · ${u.role === 'owner' ? 'Owner' : 'Rent finder'}</small></p>
          <a href="/account">My account</a><a href="/account?tab=alerts">My alerts</a><a href="/account?tab=shortlist">Shortlist</a>
          ${u.role === 'owner' ? '<a href="/owner">Owner CRM</a><a href="/post">Post property</a>' : '<a href="/account?tab=profile">Become an owner</a>'}
          <button type="button" data-signout>Sign out</button></div></div>`;
    const bell = $('.bell', el), panel = $('.bell__panel', el), acct = $('.acct__menu', el);
    $('.bell__btn', el).addEventListener('click', async (e) => {
      e.stopPropagation(); setAcct(false); panel.hidden = !panel.hidden;
      if (!panel.hidden) {
        const r = await api('/api/me/notifications?pageSize=6');
        $('.bell__list', el).innerHTML = r.results.length ? r.results.map((n) => `<a class="notif ${n.read ? '' : 'is-unread'}" href="${esc(n.link || '/account?tab=notifications')}"><b>${esc(n.title)}</b><span>${esc(n.body || '').replace(/\n/g, '<br>')}</span><small>${esc(ago(n.createdAt))}</small></a>`).join('') : '<p class="fine" style="padding:14px">No notifications yet. Save a search with “Alert me” to get matches here.</p>';
      }
    });
    $('[data-readall]', el).addEventListener('click', async () => { await api('/api/me/notifications/read', {}); pollNotifs(); $$('.notif', el).forEach((n) => n.classList.remove('is-unread')); });
    const acctBtn = $('.acct__btn', el);
    const setAcct = (open) => { acct.hidden = !open; acctBtn.setAttribute('aria-expanded', open); acctBtn.classList.toggle('is-open', open); };
    acctBtn.addEventListener('click', (e) => { e.stopPropagation(); panel.hidden = true; setAcct(acct.hidden); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { setAcct(false); panel.hidden = true; } });
    $('[data-signout]', el).addEventListener('click', auth.signOut);
    document.addEventListener('click', (e) => { if (!bell.contains(e.target)) panel.hidden = true; if (!$('.acct', el).contains(e.target)) setAcct(false); });
    pollNotifs();
    setInterval(pollNotifs, 45000);
  }
  async function pollNotifs() {
    try {
      const r = await api('/api/me/notifications/unread');
      const c = $('.bell__count');
      if (c) { c.hidden = !r.unread; c.textContent = r.unread > 9 ? '9+' : r.unread; }
      if (r.latest && lastNotif && r.latest.id !== lastNotif && 'Notification' in window && Notification.permission === 'granted') {
        const n = new Notification(r.latest.title, { body: r.latest.body || '', tag: r.latest.id });
        n.onclick = () => { window.focus(); location.href = r.latest.link || '/account?tab=notifications'; };
      }
      lastNotif = r.latest ? r.latest.id : lastNotif || 'none';
    } catch { /* signed out or offline */ }
  }
  function ago(iso) {
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
  }

  // Keep hearts in sync for cards rendered after the shortlist loaded.
  new MutationObserver(() => { if (shortlist.size) $$('[data-heart]:not(.is-on)').forEach((h) => { if (shortlist.has(h.dataset.heart)) h.classList.add('is-on'); }); })
    .observe(document.documentElement, { childList: true, subtree: true });

  // Shortlist hearts (event delegation: works on every page).
  document.addEventListener('click', async (e) => {
    const h = e.target.closest('[data-heart]');
    if (!h) return;
    e.preventDefault(); e.stopPropagation();
    try { await auth.require('Sign in to shortlist homes.'); } catch { return; }
    const id = h.dataset.heart, on = !shortlist.has(id);
    on ? shortlist.add(id) : shortlist.delete(id);
    $$(`[data-heart="${CSS.escape(id)}"]`).forEach((x) => x.classList.toggle('is-on', on));
    await api('/api/me/shortlist/' + encodeURIComponent(id), null, on ? 'PUT' : 'DELETE').catch(() => toast('Could not update shortlist'));
    toast(on ? 'Added to your shortlist' : 'Removed from shortlist');
  });

  // "Alert me" for the current search.
  async function alertMe(criteria) {
    try { await auth.require('Sign in to save alerts. We’ll notify you when matching homes appear.'); } catch { return; }
    try {
      const a = await api('/api/me/alerts', { criteria });
      toast(`Alert saved: “${a.name}”. ${a.matchingNow} match right now; we’ll notify you about new ones and price drops.`);
    } catch (e) { toast(e.message); }
  }

  // Recently viewed (per browser).
  const recent = {
    get() { try { return JSON.parse(localStorage.getItem('rmd-recent') || '[]'); } catch { return []; } },
    push(id) { try { localStorage.setItem('rmd-recent', JSON.stringify([id, ...recent.get().filter((x) => x !== id)].slice(0, 24))); } catch { /* ignore */ } },
  };

  // ------------------------------------------------------------------ generic search page (PG, commercial)
  // fields: [{ key, el, type: 'select'|'seg'|'multi'|'toggle', def }]
  function searchPage({ category, path, fields, perPageDefault = '12', extraQuery = {}, onLoaded }) {
    const ctl = {};
    for (const f of fields) {
      const el = $(f.el);
      if (f.type === 'seg') { const sg = seg(el, f.def, () => change()); ctl[f.key] = { get: sg.get, set: (v) => sg.set(v || f.def) }; }
      else if (f.type === 'multi') {
        el.addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) { b.classList.toggle('is-on'); change(); } });
        ctl[f.key] = { get: () => $$('button.is-on', el).map((b) => b.dataset.v).join(','), set: (v) => { const on = String(v || '').split(','); $$('button[data-v]', el).forEach((b) => b.classList.toggle('is-on', on.includes(b.dataset.v))); } };
      } else if (f.type === 'toggle') { el.addEventListener('change', () => change()); ctl[f.key] = { get: () => (el.checked ? 'true' : ''), set: (v) => { el.checked = v === 'true'; } }; }
      else { el.addEventListener('change', () => change()); ctl[f.key] = { get: () => el.value, set: (v) => { el.value = v || f.def || ''; if (el.value !== String(v || f.def || '')) el.value = f.def || ''; } }; }
    }
    const readUrl = () => {
      const q = new URLSearchParams(location.search);
      const st = { page: Math.max(Number(q.get('page')) || 1, 1), pageSize: ['12', '24', '48'].includes(q.get('pageSize')) ? q.get('pageSize') : perPageDefault };
      fields.forEach((f) => { st[f.key] = q.get(f.key) ?? f.def ?? ''; });
      return st;
    };
    const urlFor = (st) => {
      const q = new URLSearchParams();
      Object.entries(st).forEach(([k, v]) => { const f = fields.find((x) => x.key === k); if (v !== '' && v != null && !(f && String(f.def ?? '') === String(v)) && !(k === 'page' && v === 1) && !(k === 'pageSize' && v === perPageDefault)) q.set(k, v); });
      return path + (q.toString() ? '?' + q : '');
    };
    let state = readUrl();
    let view = 'list', lastResults = [];
    const viewSeg = $('#viewToggle');
    if (viewSeg) seg(viewSeg, 'list', (v) => {
      view = v;
      $('#grid').hidden = v === 'map'; $('#resultsMap').hidden = v !== 'map';
      if (v === 'map') resultsMap($('#resultsMap'), lastResults);
    });
    const sync = () => { fields.forEach((f) => ctl[f.key].set(state[f.key])); const pp = $('#fPerPage'); if (pp) pp.value = state.pageSize; };
    function change() { fields.forEach((f) => { state[f.key] = ctl[f.key].get(); }); state.page = 1; load({ push: true }); }
    const pp = $('#fPerPage'); if (pp) pp.addEventListener('change', () => { state.pageSize = pp.value; state.page = 1; load({ push: true }); });
    async function load({ push = false, scroll = false } = {}) {
      if (push) history.pushState(null, '', urlFor(state));
      const grid = $('#grid');
      grid.innerHTML = '<div class="skeleton"></div>'.repeat(6);
      const q = new URLSearchParams({ category, ...extraQuery });
      Object.entries(state).forEach(([k, v]) => { if (v !== '' && v != null) q.set(k, v); });
      try {
        const d = await api('/api/listings?' + q);
        const totalPages = Math.max(Math.ceil(d.total / d.pageSize), 1);
        grid.innerHTML = d.total ? d.results.map(cardHTML).join('') : '<p class="empty">Nothing matches yet. Loosen a filter, or tap “Alert me” and we’ll tell you when something does.</p>';
        lastResults = d.results;
        if (view === 'map') resultsMap($('#resultsMap'), lastResults);
        const from = (d.page - 1) * d.pageSize + 1, to = Math.min(d.page * d.pageSize, d.total);
        $('#resultsMeta').innerHTML = `<b>${d.total}</b> ${category === 'pg' ? 'PGs & hostels' : 'spaces'}${d.total ? ` · showing ${from}–${to}` : ''}${d.median ? ` · median ${esc(category === 'pg' ? inr(d.median) + '/bed' : money(d.median, state.mode || 'rent'))}` : ''} · ${d.source === 'magicbricks' ? 'live from MagicBricks + owners' : 'owner & sample listings'}`;
        pager($('#pager'), { page: d.page, totalPages, total: d.total, label: 'results', href: (n) => urlFor({ ...state, page: n }),
          onPage: (n) => { state.page = n; load({ push: true, scroll: true }); } });
        if (scroll) $('#filters').scrollIntoView({ behavior: 'smooth', block: 'start' });
        onLoaded && onLoaded(d, state);
      } catch (e) { grid.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
    }
    addEventListener('popstate', () => { state = readUrl(); sync(); load(); });
    const reset = $('#fReset'); if (reset) reset.addEventListener('click', () => { fields.forEach((f) => { state[f.key] = f.def ?? ''; }); state.page = 1; sync(); load({ push: true }); });
    const alertBtn = $('#alertBtn'); if (alertBtn) alertBtn.addEventListener('click', () => { const c = { category, ...extraQuery }; fields.forEach((f) => { if (state[f.key] && f.key !== 'sort') c[f.key] = state[f.key]; }); alertMe(c); });
    sync(); load();
    return { get state() { return state; }, set(patch) { state = { ...state, ...patch, page: 1 }; sync(); load({ push: true }); } };
  }

  // ------------------------------------------------------------------ compare tray events
  document.addEventListener('click', (e) => {
    const c = e.target.closest('[data-compare]');
    if (c) {
      e.preventDefault(); e.stopPropagation();
      const id = c.dataset.compare;
      if (compare.has(id)) compare.delete(id);
      else if (compare.size >= 3) { toast('You can compare up to 3 at a time.'); return; }
      else compare.add(id);
      $$(`[data-compare="${CSS.escape(id)}"]`).forEach((x) => x.classList.toggle('is-on', compare.has(id)));
      saveCompare();
      return;
    }
    if (e.target.closest('[data-compare-clear]')) { compare.clear(); $$('[data-compare].is-on').forEach((x) => x.classList.remove('is-on')); saveCompare(); }
  });
  renderCompareTray();

  // ------------------------------------------------------------------ Firebase extras (loaded on demand)
  async function firebaseExtra(name) { // 'storage' | 'messaging'
    await auth.ready;
    if (auth.mode !== 'firebase') throw new Error('Firebase is not configured on this site.');
    if (!window.firebase[name]) await loadScript(FB_SDK + `firebase-${name}-compat.js`);
    return window.firebase[name]();
  }
  async function enablePush() {
    await auth.require('Sign in to get push alerts.');
    if (!auth.features.push) throw new Error('Push alerts are not set up on this site yet.');
    if (!('serviceWorker' in navigator) || !('Notification' in window)) throw new Error('This browser does not support push notifications.');
    if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications were not allowed.');
    const reg = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
    const messaging = await firebaseExtra('messaging');
    const token = await messaging.getToken({ vapidKey: auth.features.vapidKey, serviceWorkerRegistration: reg });
    await api('/api/me/push-token', { token });
    return true;
  }
  // Shrink in the browser (max 1600px, JPEG) so photos fit the free Firestore store.
  async function compressImage(file, maxSide = 1600) {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    for (const q of [0.8, 0.7, 0.6, 0.5, 0.4]) {
      const url = c.toDataURL('image/jpeg', q);
      if (url.length * 0.75 < 880 * 1024) return url;
    }
    return compressImage(file, Math.round(maxSide * 0.7));
  }
  async function uploadPhoto(file, folder = 'listings') {
    await auth.require('Sign in to upload photos.');
    if (!/^image\//.test(file.type)) throw new Error('Only images can be uploaded.');
    if (file.size > 20 * 1024 * 1024) throw new Error('Each photo must be under 20 MB.');
    if (!auth.features.storage) { // free path: compressed and stored by the server
      const r = await api('/api/photos', { data: await compressImage(file) });
      return r.url;
    }
    const storage = await firebaseExtra('storage');
    const ref = storage.ref(`${folder}/${auth.fb.currentUser.uid}/${Date.now()}-${file.name.replace(/[^\w.-]/g, '_')}`);
    await ref.put(file, { contentType: file.type });
    return ref.getDownloadURL();
  }

  // ------------------------------------------------------------------ results map (Mappls)
  let mapInst = null, mapMarkers = [];
  function resultsMap(el, listings) {
    if (typeof window.mappls === 'undefined') { el.innerHTML = '<p class="empty">Map unavailable (MAPPLS_API_KEY not set).</p>'; return; }
    const pts = listings.filter((l) => l.lat && l.lng);
    const draw = () => {
      mapMarkers.forEach((m) => { try { window.mappls.remove({ map: mapInst, layer: m }); } catch { /* gone */ } });
      mapMarkers = pts.map((l) => {
        const price = l.fromPrice ?? l.price;
        const label = l.category === 'pg' ? `₹${Math.round(price / 100) / 10}k` : money(price, l.mode).replace('₹', '₹');
        const cls = l.ai ? verdictCls(l.ai.verdict) : '';
        return new window.mappls.Marker({ map: mapInst, position: { lat: l.lat, lng: l.lng },
          html: `<div class="mprice ${cls}">${esc(label)}</div>`, width: 70, height: 28,
          popupHtml: `<div class="mpop"><h4>${esc(l.title)}</h4><p>${esc(l.localityName)} · ${esc(money(price, l.mode))}${l.category === 'pg' ? '/bed' : ''}${l.ai ? ` · <b>${esc(l.ai.verdict)}</b>` : ''}</p><p><a href="/listing/${encodeURIComponent(l.id)}">Open listing →</a></p></div>` });
      });
    };
    if (!mapInst || !document.body.contains(mapInst.__el)) {
      el.innerHTML = '';
      const c = pts[0] || { lat: 22.565, lng: 88.39 };
      mapInst = new window.mappls.Map(el.id, { center: { lat: c.lat, lng: c.lng }, zoom: 11, scrollwheel: false });
      mapInst.__el = el;
      mapInst.addListener('load', draw);
    } else draw();
  }

  // ------------------------------------------------------------------ sparkline for price trends
  function sparkline(points, { w = 280, h = 60 } = {}) {
    if (!points || points.length < 2) return '';
    const vals = points.map((p) => p.median);
    const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
    const xy = vals.map((v, i) => `${(i / (vals.length - 1)) * (w - 8) + 4},${h - 6 - ((v - lo) / span) * (h - 12)}`);
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${xy.join(' ')}" fill="none" stroke="currentColor" stroke-width="2"/>${xy.map((p) => `<circle cx="${p.split(',')[0]}" cy="${p.split(',')[1]}" r="2.5" fill="currentColor"/>`).join('')}</svg>`;
  }

  window.RMD = {
    compare, firebaseExtra, enablePush, uploadPhoto, resultsMap, sparkline,
    auth, alertMe, recent, searchPage, ago, CTYPE, GENDER, FOOD, isShortlisted: (id) => shortlist.has(id),
    $, $$, esc, inr, short, money, perMonth, api, toast, seg,
    TYPICAL_SQFT, BUDGET, MAX_OPTS, sliderToBudget, budgetToSlider, maxOptionFor,
    prefs, savePrefs, homesUrl, updateStickyBar,
    pager, houseArt, badge, verdictCls, cardHTML, ring, gauge,
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initChrome);
  else initChrome();
})();
