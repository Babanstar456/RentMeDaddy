/* Rent-finder account: alerts, notifications, shortlist, enquiries, recently viewed, profile. */
(() => {
  'use strict';
  const { $, $$, esc, api, auth, toast, pager, cardHTML, recent, ago, seg, alertMe, enablePush } = window.RMD;
  const qs = new URLSearchParams(location.search);
  const TABS = ['alerts', 'notifications', 'shortlist', 'enquiries', 'recent', 'profile'];
  let tab = TABS.includes(qs.get('tab')) ? qs.get('tab') : 'alerts';
  let notifPage = 1, enqPage = 1, shortPage = 1;

  auth.require('Sign in to see your account.').then((u) => {
    $('#hello').innerHTML = `Hi ${esc((u.name || 'there').split(' ')[0])}, <em>your corner.</em>`;
    $$('#tabs [data-tab]').forEach((b) => b.addEventListener('click', () => go(b.dataset.tab)));
    go(tab, true);
  }).catch(() => {});

  function go(t, initial) {
    tab = t;
    $$('#tabs [data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === t));
    $$('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== t; });
    if (!initial) history.replaceState(null, '', '/account?tab=' + t);
    ({ alerts, notifications, shortlist, enquiries, recent: recentTab, profile })[t]();
  }

  // ---- alerts
  async function alerts() {
    const list = await api('/api/me/alerts');
    $('#alertList').innerHTML = list.length ? list.map((a) => `<article class="alert-row" data-id="${esc(a.id)}">
        <div><h3><a href="${esc(a.link)}">${esc(a.name)}</a></h3><p class="fine">${a.matchCount || 0} matches sent${a.lastMatchedAt ? ' · last ' + esc(ago(a.lastMatchedAt)) : ''} · created ${esc(ago(a.createdAt))}</p></div>
        <label class="switch"><input type="checkbox" data-k="active" ${a.active ? 'checked' : ''}/><span>Active</span></label>
        <label class="switch"><input type="checkbox" data-k="priceDrops" ${a.priceDrops !== false ? 'checked' : ''}/><span>Price drops</span></label>
        <a class="btn btn--ghost btn--sm" href="${esc(a.link)}">View matches</a>
        <button class="link-btn" data-del>Delete</button></article>`).join('')
      : '<p class="empty">No alerts yet. Tap “Alert me” on any search, or quick-add one above.</p>';
  }
  $('#alertList').addEventListener('change', async (e) => {
    const row = e.target.closest('.alert-row'); if (!row || !e.target.dataset.k) return;
    await api('/api/me/alerts/' + row.dataset.id, { [e.target.dataset.k]: e.target.checked }, 'PATCH'); toast('Alert updated');
  });
  $('#alertList').addEventListener('click', async (e) => {
    if (!e.target.matches('[data-del]')) return;
    await api('/api/me/alerts/' + e.target.closest('.alert-row').dataset.id, null, 'DELETE'); toast('Alert deleted'); alerts();
  });
  $$('[data-quick]').forEach((b) => b.addEventListener('click', async () => { await alertMe(JSON.parse(b.dataset.quick)); alerts(); }));
  $('#pushBtn').addEventListener('click', async () => {
    if (!('Notification' in window)) return toast('This browser does not support desktop notifications.');
    const p = await Notification.requestPermission();
    toast(p === 'granted' ? 'Desktop alerts on. You’ll get a pop-up while RentMeDaddy is open.' : 'Desktop alerts were not allowed.');
  });

  // ---- notifications
  async function notifications() {
    const d = await api(`/api/me/notifications?page=${notifPage}&pageSize=10`);
    $('#notifMeta').innerHTML = `<b>${d.total}</b> notifications · ${d.unread} unread`;
    $('#notifList').innerHTML = d.results.length ? d.results.map((n) => `<a class="notif notif--row ${n.read ? '' : 'is-unread'}" href="${esc(n.link || '#')}" data-id="${esc(n.id)}">
        <span class="notif__type">${esc({ alert_match: 'New match', price_drop: 'Price drop', lead: 'New lead', lead_update: 'Enquiry update' }[n.type] || n.type)}</span>
        <b>${esc(n.title)}</b><span>${esc(n.body || '').replace(/\n/g, '<br>')}</span><small>${esc(ago(n.createdAt))}</small></a>`).join('')
      : '<p class="empty">Nothing yet.</p>';
    pager($('#notifPager'), { page: d.page, totalPages: Math.ceil(d.total / d.pageSize), total: d.total, label: 'notifications', onPage: (n) => { notifPage = n; notifications(); } });
  }
  $('#notifList').addEventListener('click', (e) => { const a = e.target.closest('[data-id]'); if (a) api('/api/me/notifications/read', { ids: [a.dataset.id] }); });
  $('#readAll').addEventListener('click', async () => { await api('/api/me/notifications/read', {}); notifications(); });

  // ---- shortlist
  async function shortlist() {
    const d = await api('/api/me/shortlist');
    const per = 9, totalPages = Math.max(Math.ceil(d.results.length / per), 1);
    shortPage = Math.min(shortPage, totalPages);
    $('#shortGrid').innerHTML = d.results.length ? d.results.slice((shortPage - 1) * per, shortPage * per).map(cardHTML).join('') : '<p class="empty">Tap ♥ on any listing to shortlist it.</p>';
    pager($('#shortPager'), { page: shortPage, totalPages, total: d.results.length, label: 'shortlisted', onPage: (n) => { shortPage = n; shortlist(); } });
  }

  // ---- enquiries
  async function enquiries() {
    const d = await api(`/api/me/enquiries?page=${enqPage}&pageSize=8`);
    $('#enqList').innerHTML = d.results.length ? d.results.map((x) => `<article class="enq">
        <div><p class="card__loc">${esc({ booking: 'Bed booking', visit: 'Site visit', callback: 'Callback', message: 'Message' }[x.type])} · ${esc(ago(x.createdAt))}</p>
          <h3><a href="/listing/${encodeURIComponent(x.listingId)}">${esc(x.listingTitle)}</a></h3>${x.message ? `<p class="fine">“${esc(x.message)}”</p>` : ''}</div>
        <span class="status status--${x.stage === 'won' ? 'comfortable' : x.stage === 'lost' ? 'out-of-range' : x.ownerUid ? 'within-reach' : 'stretch'}">${x.ownerUid ? esc(x.stageLabel) : 'External lister'}</span>
        ${!x.ownerUid && x.listingUrl ? `<a class="btn btn--ghost btn--sm" href="${esc(x.listingUrl)}" target="_blank" rel="noopener">Contact on MagicBricks ↗</a>` : ''}
      </article>`).join('') : '<p class="empty">No enquiries yet. Request a callback, schedule a visit or book a bed from any listing.</p>';
    pager($('#enqPager'), { page: d.page, totalPages: Math.ceil(d.total / d.pageSize), total: d.total, label: 'enquiries', onPage: (n) => { enqPage = n; enquiries(); } });
  }

  // ---- recently viewed
  async function recentTab() {
    const ids = recent.get().slice(0, 12);
    if (!ids.length) { $('#recentGrid').innerHTML = '<p class="empty">Homes you open will appear here.</p>'; return; }
    const items = await Promise.all(ids.map((id) => api('/api/listings/' + encodeURIComponent(id)).catch(() => null)));
    $('#recentGrid').innerHTML = items.filter(Boolean).map(cardHTML).join('');
  }

  // ---- profile
  let roleSeg;
  function profile() {
    const u = auth.user;
    $('#pName').value = u.name || ''; $('#pPhone').value = u.phone || ''; $('#pEmail').textContent = `Signed in as ${u.email}${auth.mode === 'dev' ? ' (developer login)' : ''}`;
    roleSeg = roleSeg || seg($('#pRole'), u.role || 'finder');
    renderPhone(); loadNotify();
  }
  $('#profileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const u = await api('/api/me', { name: $('#pName').value, phone: $('#pPhone').value, role: roleSeg.get() }, 'PATCH');
    Object.assign(auth.user, u); toast('Profile saved');
  });
  $('#signOut').addEventListener('click', auth.signOut);

  // ---- alert delivery channels
  async function loadNotify() {
    try {
      const r = await api('/api/me/notify');
      $('#nEmail').checked = r.notify.email; $('#nPush').checked = r.notify.push;
      $('#nAvail').textContent = [r.available.email ? '' : 'Email alerts are not switched on for this site yet.', r.available.push ? '' : 'Push alerts are not switched on for this site yet.'].filter(Boolean).join(' ') || 'Alerts arrive in the app, by email and as push notifications.';
      $('#pushHere').hidden = !r.available.push;
    } catch { /* signed out */ }
  }
  ['#nEmail', '#nPush'].forEach((sel) => $(sel).addEventListener('change', async () => {
    await api('/api/me/notify', { email: $('#nEmail').checked, push: $('#nPush').checked }, 'PATCH'); toast('Alert settings saved');
  }));
  $('#pushHere').addEventListener('click', async () => { try { await enablePush(); toast('Push notifications are on for this device.'); } catch (e) { toast(e.message); } });

  // ---- phone verification (Firebase phone auth)
  let confirmation = null, verifier = null;
  function renderPhone() {
    const u = auth.user;
    $('#pVerified').textContent = u.phoneVerified ? `✓ ${u.phone}` : '';
    $('#phoneVerify').hidden = !(auth.mode === 'firebase' && auth.features.phone);
    $('#emailVerify').hidden = !(auth.mode === 'firebase' && auth.features.emailVerify && !auth.features.phone);
    $('#eVerified').textContent = u.emailVerified ? '✓ Verified' : '';
    $('#eVerifyText').textContent = u.emailVerified ? 'Your email is verified. Your listings show a “Verified” badge.' : 'Confirm your email to get a “Verified” badge on your listings.';
    $('#eSend').hidden = $('#eDone').hidden = Boolean(u.emailVerified);
  }
  $('#eSend').addEventListener('click', async () => {
    try { await auth.fb.currentUser.sendEmailVerification(); toast(`Verification email sent to ${auth.user.email}. Click the link, then come back here.`); }
    catch (e) { toast((e.message || 'Could not send').replace('Firebase: ', '')); }
  });
  $('#eDone').addEventListener('click', async () => {
    try {
      await auth.fb.currentUser.reload();
      await auth.fb.currentUser.getIdToken(true);
      Object.assign(auth.user, await api('/api/me/verify-email', {}));
      renderPhone(); toast('Email verified.');
    } catch (e) { toast(e.message); }
  });
  $('#otpSend').addEventListener('click', async () => {
    const phone = $('#otpPhone').value.replace(/[\s-]/g, '');
    const e164 = /^\+/.test(phone) ? phone : '+91' + phone.replace(/^0/, '');
    if (!/^\+\d{10,15}$/.test(e164)) return toast('Enter a valid mobile number.');
    try {
      verifier = verifier || new window.firebase.auth.RecaptchaVerifier('recaptcha', { size: 'invisible' });
      confirmation = await auth.fb.currentUser.linkWithPhoneNumber(e164, verifier);
      $('#otpStep').hidden = false; toast('OTP sent by SMS.');
    } catch (e) { toast((e.message || 'Could not send OTP').replace('Firebase: ', '')); }
  });
  $('#otpVerify').addEventListener('click', async () => {
    try {
      await confirmation.confirm($('#otpCode').value.trim());
      await auth.fb.currentUser.getIdToken(true);
      Object.assign(auth.user, await api('/api/me/verify-phone', {}));
      renderPhone(); $('#otpStep').hidden = true; toast('Phone verified.');
    } catch (e) { toast((e.message || 'Wrong code').replace('Firebase: ', '')); }
  });

})();
