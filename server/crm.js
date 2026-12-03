// Owner CRM (properties, AI-scored leads, PG bookings, stats) and the finder
// side of enquiries (callback / visit / booking requests, shortlist).
const store = require('./store');
const ai = require('./aiClient');
const alerts = require('./alerts');
const { byId, colleges } = require('./data');
const { nearestCollege } = require('./samples');
const llm = require('./llm');

const STAGES = ['new', 'contacted', 'visit', 'negotiation', 'won', 'lost'];
const STAGE_LABEL = { new: 'New', contacted: 'Contacted', visit: 'Visit scheduled', negotiation: 'Negotiation', won: 'Booked / closed', lost: 'Lost' };
const PG_AMEN = ['wifi', 'laundry', 'housekeeping', 'power_backup', 'cctv', 'gym', 'fridge', 'tv'];
const RES_AMEN = ['lift', 'parking', 'security', 'power_backup', 'gym', 'pool'];
const clampN = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : d; };
const str = (v, n = 200) => String(v ?? '').trim().slice(0, n);
const PALETTES = [['#e9b48a', '#c8553d'], ['#f2d0a4', '#8a9a5b'], ['#d8c3e6', '#7b5ea7'], ['#bcd8d0', '#3f7f73']];

/** Validate + normalise an owner's property into the shared listing shape. */
function buildProperty(body, owner, existing = {}) {
  const loc = byId[body.locality];
  if (!loc) throw new Error('Choose a locality.');
  const category = ['pg', 'commercial'].includes(body.category) ? body.category : 'residential';
  const mode = category === 'pg' ? 'rent' : body.mode === 'buy' ? 'buy' : 'rent';
  const photos = (Array.isArray(body.photos) ? body.photos : []).map((u) => str(u, 500)).filter((u) => /^https?:\/\//.test(u)).slice(0, 12);
  const base = {
    category, mode, locality: loc.id, localityName: loc.name, zone: loc.zone,
    lat: existing.lat ?? loc.lat + (Math.random() - 0.5) / 80, lng: existing.lng ?? loc.lng + (Math.random() - 0.5) / 80,
    title: str(body.title, 120), description: str(body.description, 2000), photos, image: photos[0] || null,
    phone: str(body.phone || owner.phone, 16), landmark: loc.landmarks[0], palette: existing.palette || PALETTES[Math.floor(Math.random() * 4)],
    source: 'owner', postedBy: 'Owner', ownerUid: owner.id, ownerName: owner.name, verified: Boolean(owner.phoneVerified || owner.emailVerified),
  };
  if (category === 'pg') {
    const rooms = (Array.isArray(body.rooms) ? body.rooms : []).slice(0, 4).map((r) => ({
      type: ['single', 'double', 'triple', 'four'].includes(r.type) ? r.type : 'double',
      price: clampN(r.price, 1000, 100000, 6000), deposit: clampN(r.deposit, 0, 300000, 0),
      totalBeds: clampN(r.totalBeds, 1, 500, 2), availableBeds: clampN(r.availableBeds, 0, 500, 1),
      ac: Boolean(r.ac), attachedBath: Boolean(r.attachedBath),
    })).map((r) => ({ ...r, availableBeds: Math.min(r.availableBeds, r.totalBeds) }));
    if (!rooms.length) throw new Error('Add at least one room type with a price.');
    const cheapest = rooms.reduce((a, b) => (a.price <= b.price ? a : b));
    return { ...base, gender: ['boys', 'girls', 'coed'].includes(body.gender) ? body.gender : 'coed',
      forWhom: ['students', 'professionals', 'both'].includes(body.forWhom) ? body.forWhom : 'both',
      food: ['veg', 'nonveg', 'none'].includes(body.food) ? body.food : 'veg',
      rooms, price: cheapest.price, occupancy: cheapest.type,
      amenities: (body.amenities || []).filter((a) => PG_AMEN.includes(a)),
      rules: (Array.isArray(body.rules) ? body.rules : String(body.rules || '').split('\n')).map((x) => str(x, 120)).filter(Boolean).slice(0, 10),
      menu: [], college: nearestCollege(base.lat, base.lng),
      title: base.title || `${loc.name} ${body.gender === 'girls' ? 'Girls' : body.gender === 'boys' ? 'Boys' : 'Co-living'} PG`,
      building: str(body.building, 60) || base.title };
  }
  const sqft = clampN(body.sqft, 100, 200000, 900);
  const price = clampN(body.price, 1000, 5e9, 0);
  if (!price) throw new Error('Enter a price.');
  const common = { ...base, sqft, price, rate: Math.round(price / sqft), floor: clampN(body.floor, 0, 80, 1),
    total_floors: Math.max(clampN(body.total_floors, 1, 80, 4), clampN(body.floor, 0, 80, 1)), age: clampN(body.age, 0, 100, 5),
    furnishing: ['unfurnished', 'semi', 'full'].includes(body.furnishing) ? body.furnishing : 'semi',
    amenities: (body.amenities || []).filter((a) => RES_AMEN.includes(a)), building: str(body.building, 60) };
  if (category === 'commercial') {
    const ctype = ['office', 'coworking', 'shop', 'showroom', 'warehouse'].includes(body.ctype) ? body.ctype : 'office';
    return { ...common, ctype, parking: common.amenities.includes('parking'), seats: clampN(body.seats, 0, 5000, null) || null,
      title: common.title || `${sqft} sq.ft ${ctype} in ${loc.name}` };
  }
  const bhk = clampN(body.bhk, 1, 6, 2);
  return { ...common, bhk, title: common.title || `${bhk} BHK in ${loc.name}` };
}

function mount(app, { required, ownerOnly, getListings, onListingChanged, getVerdicts }) {
  const findListing = (id) => getListings().find((l) => l.id === id) || store.get('properties', id);
  const decorate = (p) => ({ ...p, postedDaysAgo: Math.floor((Date.now() - Date.parse(p.createdAt)) / 864e5), ai: getVerdicts()[p.id] || null,
    leads: store.find('leads', (x) => x.listingId === p.id).length });

  // ---------------------------------------------------------- owner properties
  app.get('/api/owner/properties', ownerOnly, (req, res) => {
    res.json(store.find('properties', (p) => p.ownerUid === req.user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(decorate));
  });
  app.post('/api/owner/properties', ownerOnly, async (req, res) => {
    try {
      const doc = buildProperty(req.body, req.user);
      const p = store.insert('properties', { id: store.newId('O'), ...doc, status: 'active', views: 0 });
      await onListingChanged(p, { isNew: true });
      res.json(decorate(store.get('properties', p.id)));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  app.patch('/api/owner/properties/:id', ownerOnly, async (req, res) => {
    const p = store.get('properties', req.params.id);
    if (!p || p.ownerUid !== req.user.id) return res.status(404).json({ error: 'Property not found' });
    try {
      let patch = {};
      if (['active', 'paused', 'rented'].includes(req.body.status)) patch.status = req.body.status;
      if (req.body.full) patch = { ...patch, ...buildProperty({ ...p, ...req.body.full }, req.user, p) };
      if (Array.isArray(req.body.rooms) && p.category === 'pg') patch = { ...patch, ...buildProperty({ ...p, rooms: req.body.rooms }, req.user, p) };
      if (req.body.price && p.category !== 'pg') patch.price = clampN(req.body.price, 1000, 5e9, p.price), patch.rate = Math.round(patch.price / p.sqft);
      const before = p.price;
      const updated = store.update('properties', p.id, patch);
      await onListingChanged(updated, { isNew: patch.status === 'active' && p.status !== 'active', priceFrom: updated.price < before ? before : null });
      res.json(decorate(updated));
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
  app.delete('/api/owner/properties/:id', ownerOnly, (req, res) => {
    const p = store.get('properties', req.params.id);
    if (!p || p.ownerUid !== req.user.id) return res.status(404).json({ error: 'Property not found' });
    store.remove('properties', p.id);
    res.json({ ok: true });
  });
  app.post('/api/owner/assist', ownerOnly, async (req, res) => {
    try {
      const p = req.body.property || {};
      const loc = byId[p.locality];
      const out = await ai.call('/assist/listing', { property: { ...p, lat: p.lat || loc?.lat, lng: p.lng || loc?.lng } });
      const lang = ['en', 'bn', 'hinglish'].includes(req.body.lang) ? req.body.lang : 'en';
      const written = loc ? await llm.writeListing(p, { name: loc.name, tagline: loc.tagline, landmarks: loc.landmarks, scores: loc.scores }, lang) : null;
      if (written) out.generated = { ...written, by: 'claude' };
      res.json(out);
    } catch (e) { res.status(e.status || 503).json({ error: e.message }); }
  });

  // ---------------------------------------------------------- leads
  app.post('/api/leads', required, async (req, res) => {
    const l = findListing(String(req.body.listingId || ''));
    if (!l) return res.status(404).json({ error: 'Listing not found' });
    if (l.ownerUid === req.user.id) return res.status(400).json({ error: "That's your own listing." });
    const type = ['callback', 'visit', 'booking', 'message'].includes(req.body.type) ? req.body.type : 'message';
    const phone = str(req.body.phone || req.user.phone, 16);
    if ((type === 'callback' || type === 'booking') && !phone) return res.status(400).json({ error: 'Add a phone number so the owner can reach you.' });
    if (phone && !req.user.phone) store.update('users', req.user.id, { phone });
    const history = store.find('leads', (x) => x.finderUid === req.user.id && x.ownerUid && x.ownerUid === l.ownerUid).length;
    const lead = {
      id: store.newId('L'), listingId: l.id, listingTitle: l.title, listingCategory: l.category || 'residential', listingUrl: l.url || null,
      ownerUid: l.ownerUid || null, finderUid: req.user.id, name: req.user.name, email: req.user.email, phone, type,
      message: str(req.body.message, 1000), visitAt: str(req.body.visitAt, 30) || null, roomType: str(req.body.roomType, 10) || null,
      budget: clampN(req.body.budget, 0, 5e9, null), stage: 'new', notes: [],
    };
    try {
      const { results } = await ai.call('/leads/score', { items: [{ lead, listing: { title: l.title, price: l.price }, history }] });
      lead.ai = results[0];
    } catch { lead.ai = null; }
    store.insert('leads', lead);
    if (lead.ownerUid) {
      alerts.notify(lead.ownerUid, { type: 'lead', title: `New ${type} request${lead.ai ? ` · ${lead.ai.label} lead (${lead.ai.score})` : ''}`,
        body: `${lead.name || 'Someone'} · ${l.title}${lead.message ? `\n“${lead.message.slice(0, 120)}”` : ''}`, link: '/owner?tab=leads' });
    }
    res.json({ ok: true, lead: { id: lead.id, stage: lead.stage }, delivered: Boolean(lead.ownerUid),
      note: lead.ownerUid ? 'Sent to the owner. You’ll get a notification when they respond.' : 'Saved. This listing is managed outside RentMeDaddy. Use the MagicBricks link or the contact shown to reach the lister.' });
  });

  app.get('/api/me/enquiries', required, (req, res) => {
    const all = store.find('leads', (x) => x.finderUid === req.user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const pageSize = Math.min(Number(req.query.pageSize) || 8, 50), page = Math.max(Number(req.query.page) || 1, 1);
    res.json({ total: all.length, page, pageSize, results: all.slice((page - 1) * pageSize, page * pageSize).map(({ ai: _a, notes: _n, ...x }) => ({ ...x, stageLabel: STAGE_LABEL[x.stage] })) });
  });

  app.get('/api/owner/leads', ownerOnly, (req, res) => {
    let all = store.find('leads', (x) => x.ownerUid === req.user.id);
    if (STAGES.includes(req.query.stage)) all = all.filter((x) => x.stage === req.query.stage);
    if (req.query.listingId) all = all.filter((x) => x.listingId === req.query.listingId);
    if (req.query.q) { const q = String(req.query.q).toLowerCase(); all = all.filter((x) => `${x.name} ${x.email} ${x.phone} ${x.listingTitle} ${x.message}`.toLowerCase().includes(q)); }
    const sort = req.query.sort === 'newest' ? (a, b) => b.createdAt.localeCompare(a.createdAt) : (a, b) => (b.ai?.score ?? 0) - (a.ai?.score ?? 0) || b.createdAt.localeCompare(a.createdAt);
    all.sort(sort);
    const pageSize = Math.min(Number(req.query.pageSize) || 10, 100), page = Math.max(Number(req.query.page) || 1, 1);
    const counts = Object.fromEntries(STAGES.map((s) => [s, store.find('leads', (x) => x.ownerUid === req.user.id && x.stage === s).length]));
    res.json({ total: all.length, page, pageSize, counts, stages: STAGES.map((s) => ({ id: s, label: STAGE_LABEL[s] })), results: all.slice((page - 1) * pageSize, page * pageSize) });
  });

  app.patch('/api/owner/leads/:id', ownerOnly, (req, res) => {
    const lead = store.get('leads', req.params.id);
    if (!lead || lead.ownerUid !== req.user.id) return res.status(404).json({ error: 'Lead not found' });
    const patch = {};
    if (req.body.note) patch.notes = [...(lead.notes || []), { at: new Date().toISOString(), text: str(req.body.note, 500) }];
    if (req.body.followUpAt !== undefined) patch.followUpAt = str(req.body.followUpAt, 30) || null;
    if (STAGES.includes(req.body.stage) && req.body.stage !== lead.stage) {
      patch.stage = req.body.stage;
      // A won PG booking takes a bed out of availability.
      const p = store.get('properties', lead.listingId);
      if (req.body.stage === 'won' && p?.category === 'pg') {
        const rooms = p.rooms.map((r) => (r.type === (lead.roomType || p.occupancy) && r.availableBeds > 0 ? { ...r, availableBeds: r.availableBeds - 1 } : r));
        store.update('properties', p.id, { rooms });
      }
      alerts.notify(lead.finderUid, { type: 'lead_update', title: `Update on ${lead.listingTitle}`,
        body: { contacted: 'The owner has seen your request and will reach out.', visit: 'Your visit is scheduled. Check your phone for details.',
          negotiation: 'The owner is discussing terms with you.', won: lead.type === 'booking' ? 'Booking confirmed! 🎉' : 'Marked as closed by the owner.',
          lost: 'The owner has closed this enquiry.', new: 'Your enquiry is back in the owner’s queue.' }[req.body.stage],
        link: '/account?tab=enquiries' });
    }
    res.json(store.update('leads', lead.id, patch));
  });

  // On-demand AI reply draft in the owner's chosen language (Claude when configured).
  app.post('/api/owner/leads/:id/reply', ownerOnly, async (req, res) => {
    const lead = store.get('leads', req.params.id);
    if (!lead || lead.ownerUid !== req.user.id) return res.status(404).json({ error: 'Lead not found' });
    const lang = ['en', 'bn', 'hinglish'].includes(req.body.lang) ? req.body.lang : 'en';
    const listing = findListing(lead.listingId) || { title: lead.listingTitle };
    const text = await llm.draftLeadReply(lead, listing, lang);
    res.json({ reply: text || lead.ai?.reply || '', by: text ? 'claude' : 'template', lang });
  });

  app.get('/api/owner/stats', ownerOnly, (req, res) => {
    const props = store.find('properties', (p) => p.ownerUid === req.user.id);
    const leads = store.find('leads', (x) => x.ownerUid === req.user.id);
    const week = Date.now() - 7 * 864e5;
    const beds = props.filter((p) => p.category === 'pg').flatMap((p) => p.rooms);
    const total = beds.reduce((s, r) => s + r.totalBeds, 0), avail = beds.reduce((s, r) => s + r.availableBeds, 0);
    res.json({
      listings: props.length, active: props.filter((p) => p.status === 'active').length,
      views: props.reduce((s, p) => s + (p.views || 0), 0), leads: leads.length,
      leadsThisWeek: leads.filter((x) => Date.parse(x.createdAt) > week).length,
      hot: leads.filter((x) => x.ai?.label === 'hot' && !['won', 'lost'].includes(x.stage)).length,
      won: leads.filter((x) => x.stage === 'won').length,
      conversion: leads.length ? Math.round((leads.filter((x) => x.stage === 'won').length / leads.length) * 100) : 0,
      occupancy: total ? Math.round(((total - avail) / total) * 100) : null, beds: { total, available: avail },
      followUpsDue: leads.filter((x) => x.followUpAt && Date.parse(x.followUpAt) <= Date.now() + 864e5 && !['won', 'lost'].includes(x.stage)).length,
    });
  });

  // ---------------------------------------------------------- shortlist
  app.get('/api/me/shortlist', required, (req, res) => {
    const ids = store.get('shortlists', req.user.id)?.ids || [];
    const all = getListings();
    res.json({ ids, results: ids.map((id) => all.find((l) => l.id === id)).filter(Boolean).map((l) => ({ ...l, ai: getVerdicts()[l.id] || null })) });
  });
  app.put('/api/me/shortlist/:id', required, (req, res) => {
    const cur = store.get('shortlists', req.user.id);
    const ids = [...new Set([req.params.id, ...(cur?.ids || [])])].slice(0, 200);
    cur ? store.update('shortlists', req.user.id, { ids }) : store.insert('shortlists', { id: req.user.id, ids });
    res.json({ ids });
  });
  app.delete('/api/me/shortlist/:id', required, (req, res) => {
    const cur = store.get('shortlists', req.user.id);
    const ids = (cur?.ids || []).filter((x) => x !== req.params.id);
    if (cur) store.update('shortlists', req.user.id, { ids });
    res.json({ ids });
  });
}

module.exports = { mount, STAGES, colleges };
