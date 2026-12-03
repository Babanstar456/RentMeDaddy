// Alert engine for rent finders: saved searches are matched against new
// listings (owner posts, MagicBricks refreshes) and price drops, and matches
// become in-app notifications ranked by the AI fair-price verdict.
const store = require('./store');
const { parseCriteria, matches, describe } = require('./filters');
const { byId } = require('./data');

let getVerdicts = () => ({});
const init = (opts) => { getVerdicts = opts.getVerdicts; };

const PATHS = { residential: '/homes', pg: '/pg', commercial: '/commercial' };
const money = (n) => (n >= 1e7 ? `₹${(n / 1e7).toFixed(2).replace(/\.?0+$/, '')} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(1).replace(/\.0$/, '')} L` : `₹${Math.round(n).toLocaleString('en-IN')}`);
const VERDICT_RANK = { 'great deal': 0, 'fair price': 1, 'slightly high': 2, overpriced: 3 };

function searchLink(raw) {
  const c = parseCriteria(raw);
  const q = new URLSearchParams();
  Object.entries(raw || {}).forEach(([k, v]) => { if (v !== '' && v != null && k !== 'category') q.set(k, Array.isArray(v) ? v.join(',') : v); });
  return PATHS[c.category] + (q.toString() ? '?' + q : '');
}

function notify(uid, n) {
  const doc = store.insert('notifications', { id: store.newId('n_'), uid, read: false, ...n });
  require('./notify').deliver(doc); // email / push, per the user's settings
  return doc;
}

function label(l) {
  if (l.category === 'pg') return `${l.localityName} · ${l.building} · from ${money(l.price)}/bed`;
  if (l.category === 'commercial') return `${l.localityName} · ${l.ctype} ${l.sqft} sq.ft · ${money(l.price)}`;
  return `${l.localityName} · ${l.bhk} BHK · ${money(l.price)}`;
}

/** New listings arrived: notify every alert they match. */
function onNewListings(listings) {
  if (!listings.length) return 0;
  const verdicts = getVerdicts();
  let sent = 0;
  for (const a of store.find('alerts', (x) => x.active)) {
    const c = parseCriteria(a.criteria);
    const hits = listings.filter((l) => l.ownerUid !== a.uid && matches(l, c, verdicts))
      .sort((x, y) => (VERDICT_RANK[verdicts[x.id]?.verdict] ?? 9) - (VERDICT_RANK[verdicts[y.id]?.verdict] ?? 9));
    if (!hits.length) continue;
    const deals = hits.filter((l) => verdicts[l.id]?.verdict === 'great deal').length;
    notify(a.uid, {
      type: 'alert_match',
      title: `${hits.length} new match${hits.length > 1 ? 'es' : ''} for “${a.name}”${deals ? ` · ${deals} great deal${deals > 1 ? 's' : ''}` : ''}`,
      body: hits.slice(0, 3).map((l) => `${label(l)}${verdicts[l.id] ? ` (${verdicts[l.id].verdict})` : ''}`).join('\n'),
      link: hits.length === 1 ? `/listing/${encodeURIComponent(hits[0].id)}` : searchLink(a.criteria),
      alertId: a.id,
    });
    store.update('alerts', a.id, { lastMatchedAt: new Date().toISOString(), matchCount: (a.matchCount || 0) + hits.length });
    sent++;
  }
  return sent;
}

/** Price drops (≥3%): notify alert owners whose search matches and anyone who shortlisted the home. */
function onPriceDrops(drops) {
  if (!drops.length) return 0;
  const verdicts = getVerdicts();
  let sent = 0;
  const shortlists = store.all('shortlists');
  for (const { listing: l, from } of drops) {
    const pct = Math.round((1 - l.price / from) * 100);
    const users = new Set(shortlists.filter((s) => (s.ids || []).includes(l.id)).map((s) => s.id));
    for (const a of store.find('alerts', (x) => x.active && x.priceDrops !== false)) {
      if (matches(l, parseCriteria(a.criteria), verdicts)) users.add(a.uid);
    }
    for (const uid of users) {
      if (uid === l.ownerUid) continue;
      notify(uid, { type: 'price_drop', title: `Price dropped ${pct}%: ${l.title}`, body: `${money(from)} → ${money(l.price)}${verdicts[l.id] ? ` · now ${verdicts[l.id].verdict}` : ''}`, link: `/listing/${encodeURIComponent(l.id)}` });
      sent++;
    }
  }
  return sent;
}

function mount(app, { required, getListings }) {
  app.get('/api/me/alerts', required, (req, res) => {
    res.json(store.find('alerts', (a) => a.uid === req.user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((a) => ({ ...a, link: searchLink(a.criteria) })));
  });
  app.post('/api/me/alerts', required, (req, res) => {
    const raw = req.body.criteria || {};
    const c = parseCriteria(raw);
    if (store.find('alerts', (a) => a.uid === req.user.id).length >= 25) return res.status(400).json({ error: 'You can keep up to 25 alerts.' });
    const name = String(req.body.name || describe(c, (id) => byId[id]?.name || id)).slice(0, 80);
    const now = getListings().filter((l) => matches(l, c, getVerdicts())).length;
    const a = store.insert('alerts', { id: store.newId('a_'), uid: req.user.id, name, criteria: raw, active: true, priceDrops: true, matchCount: 0 });
    res.json({ ...a, link: searchLink(raw), matchingNow: now });
  });
  app.patch('/api/me/alerts/:id', required, (req, res) => {
    const a = store.get('alerts', req.params.id);
    if (!a || a.uid !== req.user.id) return res.status(404).json({ error: 'Alert not found' });
    const patch = {};
    if (typeof req.body.active === 'boolean') patch.active = req.body.active;
    if (typeof req.body.priceDrops === 'boolean') patch.priceDrops = req.body.priceDrops;
    if (typeof req.body.name === 'string') patch.name = req.body.name.slice(0, 80);
    res.json(store.update('alerts', a.id, patch));
  });
  app.delete('/api/me/alerts/:id', required, (req, res) => {
    const a = store.get('alerts', req.params.id);
    if (!a || a.uid !== req.user.id) return res.status(404).json({ error: 'Alert not found' });
    store.remove('alerts', a.id);
    res.json({ ok: true });
  });

  app.get('/api/me/notifications', required, (req, res) => {
    const all = store.find('notifications', (n) => n.uid === req.user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const pageSize = Math.min(Number(req.query.pageSize) || 10, 50);
    const page = Math.max(Number(req.query.page) || 1, 1);
    res.json({ total: all.length, unread: all.filter((n) => !n.read).length, page, pageSize, results: all.slice((page - 1) * pageSize, page * pageSize) });
  });
  app.get('/api/me/notifications/unread', required, (req, res) => {
    const unread = store.find('notifications', (n) => n.uid === req.user.id && !n.read);
    unread.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ unread: unread.length, latest: unread[0] || null });
  });
  app.post('/api/me/notifications/read', required, (req, res) => {
    const ids = Array.isArray(req.body.ids) ? new Set(req.body.ids) : null;
    store.find('notifications', (n) => n.uid === req.user.id && !n.read && (!ids || ids.has(n.id))).forEach((n) => store.update('notifications', n.id, { read: true }));
    res.json({ ok: true });
  });
}

module.exports = { init, mount, notify, onNewListings, onPriceDrops, searchLink };
