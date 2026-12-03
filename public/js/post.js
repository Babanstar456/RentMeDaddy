/* Post property wizard with AI pricing + copywriting. */
(() => {
  'use strict';
  const { $, $$, esc, api, auth, toast, money, inr, seg, uploadPhoto } = window.RMD;
  const qs = new URLSearchParams(location.search);
  let cat = ['pg', 'commercial'].includes(qs.get('category')) ? qs.get('category') : 'residential';
  let step = 1;
  const mode = seg($('#wMode'), 'rent', () => updatePriceLabel());

  auth.require('Sign in as an owner to post a property.').then(async (u) => {
    if (u.role !== 'owner') {
      if (confirm('Posting a property switches your account to Owner (you can still search and shortlist). Continue?')) {
        await api('/api/me', { role: 'owner' }, 'PATCH'); auth.user.role = 'owner';
      } else { location.href = '/account'; return; }
    }
    $('#wPhone').value = u.phone || '';
  }).catch(() => {});

  api('/api/localities').then((locs) => {
    $('#wLocality').innerHTML = locs.sort((a, b) => a.name.localeCompare(b.name)).map((l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('');
  });

  // ---- category
  const setCat = (c) => {
    cat = c;
    $$('#catPick [data-cat]').forEach((b) => b.classList.toggle('is-on', b.dataset.cat === c));
    $('#modeField').hidden = c === 'pg';
    $$('[data-for]').forEach((el) => { el.hidden = !el.dataset.for.split(' ').includes(c); });
    if (c === 'commercial') $('#wSqft').value = $('#wSqft').value === '950' ? 1200 : $('#wSqft').value;
    updatePriceLabel();
  };
  $('#catPick').addEventListener('click', (e) => { const b = e.target.closest('[data-cat]'); if (b) setCat(b.dataset.cat); });
  $$('.chips').forEach((c) => c.addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) b.classList.toggle('is-on'); }));
  function updatePriceLabel() { $('#priceLabel').textContent = mode.get() === 'buy' ? 'Expected price (₹)' : cat === 'commercial' ? 'Monthly lease rent (₹)' : 'Monthly rent (₹)'; }

  // ---- PG rooms
  const roomRow = (r = {}) => `<div class="room">
      <select data-k="type"><option value="single">Single</option><option value="double">Double</option><option value="triple">Triple</option><option value="four">4+ sharing</option></select>
      <label><span>₹/bed/mo</span><input data-k="price" type="number" min="1000" value="${r.price || ''}" placeholder="7500" /></label>
      <label><span>Deposit</span><input data-k="deposit" type="number" min="0" value="${r.deposit || ''}" placeholder="7500" /></label>
      <label><span>Total beds</span><input data-k="totalBeds" type="number" min="1" value="${r.totalBeds || 4}" /></label>
      <label><span>Available</span><input data-k="availableBeds" type="number" min="0" value="${r.availableBeds ?? 2}" /></label>
      <label class="switch"><input type="checkbox" data-k="ac" ${r.ac ? 'checked' : ''} /><span>AC</span></label>
      <label class="switch"><input type="checkbox" data-k="attachedBath" ${r.attachedBath ? 'checked' : ''} /><span>Attached bath</span></label>
      <button type="button" class="link-btn" data-rm>Remove</button></div>`;
  const addRoom = (r) => { $('#wRooms').insertAdjacentHTML('beforeend', roomRow(r)); const sel = $('#wRooms').lastElementChild.querySelector('[data-k=type]'); if (r?.type) sel.value = r.type; };
  addRoom({ type: 'double' });
  $('#addRoom').addEventListener('click', () => addRoom({ type: 'single' }));
  $('#wRooms').addEventListener('click', (e) => { if (e.target.matches('[data-rm]') && $$('#wRooms .room').length > 1) e.target.closest('.room').remove(); });
  const rooms = () => $$('#wRooms .room').map((el) => {
    const g = (k) => el.querySelector(`[data-k=${k}]`);
    return { type: g('type').value, price: Number(g('price').value), deposit: Number(g('deposit').value), totalBeds: Number(g('totalBeds').value),
      availableBeds: Number(g('availableBeds').value), ac: g('ac').checked, attachedBath: g('attachedBath').checked };
  });

  function collect() {
    const on = (sel) => $$(`${sel} button.is-on`).map((b) => b.dataset.v);
    const base = { category: cat, mode: cat === 'pg' ? 'rent' : mode.get(), locality: $('#wLocality').value, building: $('#wBuilding').value,
      title: $('#wTitle').value, description: $('#wDesc').value, phone: $('#wPhone').value,
      photos: $('#wPhotos').value.split(/\s+/).filter((u) => /^https?:\/\//.test(u)) };
    if (cat === 'pg') return { ...base, gender: $('#wGender').value, forWhom: $('#wFor').value, food: $('#wFood').value, rooms: rooms(), amenities: on('#wAmenPg'), rules: $('#wRules').value.split('\n') };
    return { ...base, bhk: Number($('#wBhk').value), ctype: $('#wCtype').value, sqft: Number($('#wSqft').value), floor: Number($('#wFloor').value),
      total_floors: Number($('#wTotal').value), age: Number($('#wAge').value), furnishing: $('#wFurnish').value, seats: Number($('#wSeats').value) || null,
      amenities: on('#wAmenRes'), price: Number($('#wPrice').value) };
  }

  // ---- AI assist
  $('#aiBtn').addEventListener('click', async () => {
    const btn = $('#aiBtn'); btn.disabled = true; btn.textContent = 'Thinking…';
    try {
      const p = collect();
      const r = await api('/api/owner/assist', { property: p, lang: $('#aiLang').value });
      const sp = r.suggested_price || {};
      let price = '';
      if (sp.rooms) {
        price = `<div class="kv">${sp.rooms.map((x) => `<div><span>${x.type} · per bed</span><b>${inr(x.p50)}</b><small>${inr(x.p10)} – ${inr(x.p90)}</small></div>`).join('')}</div>`;
        const rows = $$('#wRooms .room');
        sp.rooms.forEach((x, i) => { const inp = rows[i]?.querySelector('[data-k=price]'); if (inp && !inp.value) inp.value = x.p50; });
      } else if (sp.p50) {
        price = `<div class="kv"><div><span>AI fair ${p.mode === 'buy' ? 'price' : 'rent'}</span><b>${esc(money(sp.p50, p.mode))}</b><small>${esc(money(sp.p10, p.mode))} – ${esc(money(sp.p90, p.mode))}</small></div></div>`;
        if (!$('#wPrice').value) $('#wPrice').value = Math.round(sp.p50);
      }
      $('#wTitle').value = $('#wTitle').value || r.generated.title;
      $('#wDesc').value = r.generated.description;
      if (r.generated.by === 'claude') toast('Written by Claude from your listing details. Review it before publishing.');
      $('#aiOut').innerHTML = `${price}<p class="fine">Listing quality: <b>${r.quality.score}/100</b></p>${r.quality.tips.length ? `<ul class="tips">${r.quality.tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}`;
    } catch (e) { toast(e.message); } finally { btn.disabled = false; btn.textContent = '✦ Regenerate with AI'; }
  });

  // ---- photo upload (Firebase Storage)
  auth.ready.then(() => { if (!auth.features.photos && !auth.features.storage) $('#uploadField').hidden = true; });
  $('#wFiles').addEventListener('change', async (e) => {
    const files = [...e.target.files].slice(0, 12);
    for (const f of files) {
      const chip = document.createElement('div'); chip.className = 'thumb is-loading'; chip.textContent = 'Uploading…'; $('#thumbs').appendChild(chip);
      try {
        const url = await uploadPhoto(f);
        chip.className = 'thumb'; chip.innerHTML = `<img src="${esc(url)}" alt="">`;
        $('#wPhotos').value = ($('#wPhotos').value.trim() + '\n' + url).trim();
      } catch (err) { chip.remove(); toast(err.message); }
    }
    e.target.value = '';
  });

  // ---- steps
  function show(n) {
    step = n;
    $$('.wstep').forEach((f) => { f.hidden = Number(f.dataset.step) !== n; });
    $$('#steps li').forEach((li) => { li.classList.toggle('is-active', Number(li.dataset.step) === n); li.classList.toggle('is-done', Number(li.dataset.step) < n); });
    $('#prevBtn').hidden = n === 1; $('#nextBtn').hidden = n === 4; $('#publishBtn').hidden = n !== 4;
    if (n === 4) {
      const p = collect();
      $('#review').innerHTML = `<p class="eyebrow">Review</p><p><b>${esc(p.title || '(AI will title it)')}</b></p><p class="fine">${esc(p.category)} · ${esc(p.mode)} · ${esc($('#wLocality').selectedOptions[0]?.text || '')}${p.price ? ' · ' + esc(money(p.price, p.mode)) : ''}${p.rooms ? ' · from ' + inr(Math.min(...p.rooms.map((r) => r.price || 1e9))) + '/bed' : ''}</p>`;
    }
    scrollTo({ top: $('#steps').offsetTop - 90, behavior: 'smooth' });
  }
  $('#nextBtn').addEventListener('click', () => {
    if (step === 1 && !$$('#catPick .is-on').length) return toast('Pick what you are listing.');
    if (step === 2 && cat === 'pg' && rooms().some((r) => !r.price)) return toast('Add a price for every room type, or use AI in the next step.');
    show(step + 1);
  });
  $('#prevBtn').addEventListener('click', () => show(step - 1));
  $('#wizard').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#publishBtn'); btn.disabled = true;
    try {
      const p = await api('/api/owner/properties', collect());
      toast('Published! Matching renters with alerts are being notified.');
      setTimeout(() => { location.href = '/listing/' + encodeURIComponent(p.id); }, 700);
    } catch (err) { toast(err.message); btn.disabled = false; }
  });

  if (qs.get('category')) setCat(cat); else $$('[data-for]').forEach((el) => { el.hidden = !el.dataset.for.split(' ').includes(cat); });
})();
