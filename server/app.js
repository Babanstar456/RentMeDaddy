const path = require('path');
require('./config'); // loads .env
const express = require('express');
const { localities, byId, colleges } = require('./data');
const { getListings, magicbricks } = require('./listings');
const { parseCriteria, matches, pgRooms, haversine } = require('./filters');
const ai = require('./aiClient');
const pages = require('./pages');
const auth = require('./auth');
const alerts = require('./alerts');
const crm = require('./crm');
const reviews = require('./reviews');
const store = require('./store');
const history = require('./history');
const insights = require('./insights');
const llm = require('./llm');
const notify = require('./notify');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const ON_VERCEL = Boolean(process.env.VERCEL);

// Vercel: whichever entry it routes through (api/index.js or its Express
// auto-detection of server/index.js), requests may arrive rewritten as
// /api/index?rmdpath=<original>. Restore the real path, then warm up.
function restoreVercelPath(req) {
  const u = new URL(req.url, 'http://localhost');
  let p = u.pathname;
  const q = u.searchParams.get('rmdpath') ?? u.searchParams.get('__p');
  u.searchParams.delete('rmdpath'); u.searchParams.delete('__p');
  if (q !== null) p = q;
  else if (p === '/api/index' || p.startsWith('/api/index/')) {
    const m = req.headers['x-now-route-matches'] ? new URLSearchParams(req.headers['x-now-route-matches']).get('path') : null;
    p = m !== null ? '/' + m : p.slice('/api/index'.length);
  }
  if (!p.startsWith('/')) p = '/' + p;
  const qs = u.searchParams.toString();
  return p + (qs ? '?' + qs : '');
}
app.use(async (req, res, next) => {
  if (!ON_VERCEL) return next();
  const before = req.url;
  req.url = restoreVercelPath(req);
  req.originalUrl = req.url;
  if (process.env.RMD_DEBUG_ROUTING === 'true') { res.setHeader('x-rmd-url-in', encodeURI(before)); res.setHeader('x-rmd-url-out', encodeURI(req.url)); }
  try { await ensureReady(); } catch (e) { console.error('[warm-up]', e); }
  next();
});
const jsonBody = express.json({ limit: '300kb' });
app.use((req, res, next) => (req.path === '/api/photos' ? next() : jsonBody(req, res, next))); // photos parse their own larger body
require('./ratelimit').mount(app);
app.use(['/layout.html', '/pages'], (_req, res) => res.status(404).end()); // templates aren't public pages
app.use(express.static(path.join(__dirname, '..', 'public'), { index: false, redirect: false }));
pages.mount(app, {
  listing: (id) => { const l = getListings().find((x) => x.id === id); return l ? { ...l, ai: verdicts[l.id] || null } : null; },
  locality: (id) => byId[id] || null,
});

// ------------------------------------------------------------------ AI verdict cache
// Every listing (homes, PGs, commercial) gets a fair-price verdict from the AI service.
let verdicts = {};
let aiReady = false;
const bootAt = Date.now();
const clamp = (v, lo, hi) => Math.min(Math.max(Number(v) || lo, lo), hi);

function fairnessInput(l) {
  const base = { id: l.id, locality: l.locality, mode: l.mode, category: l.category || 'residential', amenities: l.amenities || [] };
  if (l.category === 'pg') {
    const r = (l.rooms || []).reduce((a, b) => (a.price <= b.price ? a : b), l.rooms?.[0] || {});
    return { ...base, mode: 'rent', occupancy: r.type || 'double', ac: Boolean(r.ac), attached_bath: Boolean(r.attachedBath),
      food: l.food || 'veg', gender: l.gender || 'coed', lat: l.lat, lng: l.lng, price: r.price || l.price };
  }
  const tf = clamp(l.total_floors, 1, 60);
  return { ...base, bhk: clamp(l.bhk || 2, 1, 4), sqft: clamp(l.sqft, 60, 290000), furnishing: l.furnishing || 'semi',
    floor: Math.min(clamp(l.floor, 0, 60), tf), total_floors: tf, age: clamp(l.age, 0, 80), price: l.price,
    ctype: l.ctype || 'office', parking: Boolean(l.parking) };
}

async function scoreListings(list) {
  const { results } = await ai.call('/fairness', { listings: list.map(fairnessInput) }, 90000);
  verdicts = { ...verdicts, ...results };
  return results;
}

const SERVERLESS = ON_VERCEL;
async function warmVerdicts() {
  try {
    const results = await scoreListings(getListings());
    aiReady = true;
    console.log(`[ai] fair-price verdicts ready for ${Object.keys(results).length} listings`);
  } catch (e) {
    aiReady = false;
    if (SERVERLESS) { console.warn(`[ai] ${e.message}`); return; } // next request retries
    if (!/unreachable/.test(e.message) || Date.now() - bootAt > 60000) console.warn(`[ai] ${e.message}; retrying in 10s`);
    setTimeout(warmVerdicts, /unreachable/.test(e.message) && Date.now() - bootAt < 60000 ? 3000 : 10000);
  }
}

// After a MagicBricks refresh: verdicts, then alerts for new listings and price drops.
async function onMagicbricksRefresh() {
  await warmVerdicts();
  history.record(magicbricks.getLive()).then((n) => n && console.log(`[history] ${n} price snapshots recorded`)).catch((e) => console.warn(`[history] ${e.message}`));
  const prev = magicbricks.getPrevious();
  if (!prev.size) return; // first load: nothing to compare against
  const live = magicbricks.getLive();
  const fresh = live.filter((l) => !prev.has(l.id));
  const drops = live.filter((l) => prev.has(l.id) && l.price <= prev.get(l.id) * 0.97).map((l) => ({ listing: l, from: prev.get(l.id) }));
  const a = alerts.onNewListings(fresh), b = alerts.onPriceDrops(drops);
  if (a || b) console.log(`[alerts] ${a} alert notifications, ${b} price-drop notifications`);
}

// Owner posted / edited a listing.
async function onListingChanged(p, { isNew, priceFrom }) {
  try { await scoreListings([p]); } catch { /* AI offline: verdict fills in on next warm-up */ }
  if (p.status !== 'active') return;
  history.record([p]).catch(() => {});
  if (isNew) alerts.onNewListings([p]);
  if (priceFrom) alerts.onPriceDrops([{ listing: p, from: priceFrom }]);
}

const getVerdicts = () => verdicts;
alerts.init({ getVerdicts });

function publicListing(l, viewer) {
  const { ownerUid, phone, ...rest } = l;
  const out = { ...rest, ai: verdicts[l.id] || null, mine: Boolean(viewer && ownerUid === viewer.id) };
  if (l.source === 'owner') {
    out.postedDaysAgo = Math.floor((Date.now() - Date.parse(l.createdAt)) / 864e5);
    out.contact = viewer ? phone || null : null; // phone numbers only for signed-in users
    out.contactHidden = !viewer && Boolean(phone);
  }
  return out;
}

function aiError(res, e) {
  if (e instanceof ai.AiUnavailable) return res.status(503).json({ error: 'The AI service is starting up or offline. Try again in a few seconds.', detail: e.message });
  return res.status(e.status || 500).json({ error: e.message, detail: e.detail });
}

// ------------------------------------------------------------------ routes
auth.mount(app);
alerts.mount(app, { required: auth.required, getListings });
crm.mount(app, { required: auth.required, ownerOnly: auth.ownerOnly, getListings, onListingChanged, getVerdicts });
reviews.mount(app, { required: auth.required, optional: auth.optional });
insights.mount(app, { getListings, getVerdicts, fairnessInput, optional: auth.optional });
notify.mount(app, { required: auth.required });
require('./photos').mount(app, { required: auth.required, limit: require('./ratelimit').limit });

// One-stop features (server/features/*.js), each exporting mount(app, deps). See docs/FEATURE_GUIDE.md.
const FEATURES = ['metro', 'waterlog', 'projects', 'calculators', 'documents', 'chat', 'living', 'portfolio', 'invest', 'services'];
const featureDeps = {
  auth: { required: auth.required, optional: auth.optional, ownerOnly: auth.ownerOnly },
  store, notify: alerts.notify, getListings, getVerdicts, ai, limit: require('./ratelimit').limit, byId, localities, colleges,
};
for (const name of FEATURES) {
  const file = path.join(__dirname, 'features', `${name}.js`);
  if (!require('fs').existsSync(file)) continue;
  try { require(file).mount(app, featureDeps); } catch (e) { console.error(`[features] ${name} failed to mount: ${e.message}`); }
}

// Firebase Cloud Messaging service worker (must live at the site root).
app.get('/firebase-messaging-sw.js', (_req, res) => {
  const cfg = { apiKey: process.env.FIREBASE_API_KEY || '', authDomain: process.env.FIREBASE_AUTH_DOMAIN || '', projectId: process.env.FIREBASE_PROJECT_ID || '',
    appId: process.env.FIREBASE_APP_ID || '', messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || '' };
  res.type('application/javascript').set('Service-Worker-Allowed', '/').send(`importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');
firebase.initializeApp(${JSON.stringify(cfg)});
firebase.messaging();`);
});

app.get('/api/health', async (_req, res) => {
  // Which service account is this deployment using, and can it actually read Firestore?
  let firestoreCheck = null;
  if (store.backend === 'firestore') {
    try { await require('./firebase').firestore().collection('snapshots').limit(1).get(); firestoreCheck = 'ok'; } catch (e) { firestoreCheck = e.message.slice(0, 120); }
  }
  const sa = require('./config').googleServiceAccount();
  let aiHealth = null;
  try { aiHealth = await ai.call('/health', null, 3000); } catch (e) { aiHealth = { status: 'down', error: e.message }; }
  const all = getListings();
  const count = (c) => all.filter((l) => (l.category || 'residential') === c).length;
  res.json({ status: 'ok', listings: all.length, byCategory: { residential: count('residential'), pg: count('pg'), commercial: count('commercial') },
    source: magicbricks.getLive().length ? 'magicbricks' : 'sample', magicbricks: magicbricks.getStatus(), verdictsReady: aiReady,
    auth: auth.firebaseEnabled ? 'firebase' : auth.devLoginEnabled ? 'dev' : 'none', users: store.all('users').length,
    storage: { backend: store.backend, firestoreDatabase: store.backend === 'firestore' ? (process.env.FIRESTORE_DATABASE_ID || '(default)') : null, firestoreCheck, serviceAccount: sa ? sa.client_email : null, firebaseProject: process.env.FIREBASE_PROJECT_ID || null },
    features: { push: Boolean(auth.firebaseEnabled && process.env.FIREBASE_VAPID_KEY), email: require('./notify').channels().email, claude: llm.enabled },
    ai: aiHealth });
});

app.get('/api/localities', (_req, res) => {
  const all = getListings();
  res.json(localities.map((l) => {
    const here = all.filter((x) => x.locality === l.id);
    return { ...l, colleges: colleges.filter((c) => c.locality === l.id).map((c) => c.name),
      counts: { rent: here.filter((x) => x.mode === 'rent' && (x.category || 'residential') === 'residential').length,
        buy: here.filter((x) => x.mode === 'buy' && (x.category || 'residential') === 'residential').length,
        pg: here.filter((x) => x.category === 'pg').length, commercial: here.filter((x) => x.category === 'commercial').length } };
  }));
});

app.get('/api/colleges', (_req, res) => res.json(colleges));

// Real price history (MagicBricks + owner listings): weekly medians per locality.
app.get('/api/trends', async (req, res) => {
  try {
    const category = ['pg', 'commercial'].includes(req.query.category) ? req.query.category : 'residential';
    const mode = category === 'pg' ? 'rent' : req.query.mode === 'buy' ? 'buy' : 'rent';
    const locality = byId[req.query.locality] ? req.query.locality : '';
    const [local, city] = await Promise.all([history.trends({ locality, category, mode }), locality ? history.trends({ category, mode }) : null]);
    res.json({ ...local, city });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/listings', auth.optional, (req, res) => {
  const c = parseCriteria(req.query);
  const col = c.college ? colleges.find((x) => x.id === c.college) : null;
  let rows = getListings().filter((l) => matches(l, c, verdicts)).map((l) => {
    const out = publicListing(l, req.user);
    if (c.category === 'pg') {
      const rooms = pgRooms(l, c);
      out.fromPrice = Math.min(...rooms.map((r) => r.price));
      out.bedsAvailable = l.rooms.reduce((s, r) => s + r.availableBeds, 0);
      if (col) out.distanceKm = Math.round(haversine(l, col) * 10) / 10;
    }
    return out;
  });
  const price = (x) => x.fromPrice ?? x.price;
  const sorts = {
    price_asc: (a, b) => price(a) - price(b), price_desc: (a, b) => price(b) - price(a),
    rate_asc: (a, b) => (a.rate ?? price(a)) - (b.rate ?? price(b)), newest: (a, b) => a.postedDaysAgo - b.postedDaysAgo,
    deal: (a, b) => (a.ai?.delta_pct ?? 99) - (b.ai?.delta_pct ?? 99),
    nearest: (a, b) => (a.distanceKm ?? a.college?.km ?? 99) - (b.distanceKm ?? b.college?.km ?? 99),
    rating: (a, b) => (b.rating ?? 0) - (a.rating ?? 0), size: (a, b) => (b.sqft ?? 0) - (a.sqft ?? 0),
  };
  rows.sort(sorts[req.query.sort] || sorts.deal);
  const pageSize = Math.min(Number(req.query.pageSize) || 12, 48);
  const page = Math.max(Number(req.query.page) || 1, 1);
  const prices = rows.map(price).sort((a, b) => a - b);
  res.json({ total: rows.length, page, pageSize, category: c.category, median: prices.length ? prices[Math.floor(prices.length / 2)] : null,
    verdictsReady: aiReady, source: magicbricks.getLive().some((l) => (l.category || 'residential') === c.category) ? 'magicbricks' : 'sample',
    results: rows.slice((page - 1) * pageSize, page * pageSize) });
});

app.get('/api/listings/:id', auth.optional, (req, res) => {
  const all = getListings();
  const l = all.find((x) => x.id === req.params.id) || (req.user && store.get('properties', req.params.id)?.ownerUid === req.user.id ? store.get('properties', req.params.id) : null);
  if (!l) return res.status(404).json({ error: 'Listing not found' });
  if (l.source === 'owner' && (!req.user || req.user.id !== l.ownerUid)) store.update('properties', l.id, { views: (l.views || 0) + 1 });
  const cat = l.category || 'residential';
  const similar = all.filter((x) => x.id !== l.id && (x.category || 'residential') === cat && x.mode === l.mode &&
      (cat === 'pg' ? x.gender === l.gender && haversine(x, l) < 4 : cat === 'commercial' ? x.ctype === l.ctype : x.bhk === l.bhk) &&
      (x.locality === l.locality || byId[x.locality].tier === byId[l.locality].tier || cat === 'pg'))
    .sort((a, b) => Math.abs(a.price - l.price) - Math.abs(b.price - l.price)).slice(0, 4).map((x) => publicListing(x, req.user));
  const nearbyColleges = colleges.map((c) => ({ ...c, km: Math.round(haversine(l, c) * 10) / 10 })).filter((c) => c.km < 5).sort((a, b) => a.km - b.km).slice(0, 4);
  res.json({ ...publicListing(l, req.user), localityInfo: byId[l.locality], similar, nearbyColleges });
});

// AI proxies ------------------------------------------------------------
app.post('/api/ai/parse', async (req, res) => {
  const query = String(req.body.query || '').slice(0, 500);
  const fromClaude = await llm.parseQuery(query);
  if (fromClaude) return res.json(fromClaude);
  try { res.json({ ...(await ai.call('/parse', { query })), source: 'rules' }); } catch (e) { aiError(res, e); }
});
for (const route of ['estimate', 'recommend']) {
  app.post(`/api/ai/${route}`, async (req, res) => {
    try { res.json(await ai.call(`/${route}`, req.body)); } catch (e) { aiError(res, e); }
  });
}
app.get('/api/ai/insights', async (_req, res) => {
  try { res.json(await ai.call('/insights')); } catch (e) { aiError(res, e); }
});

// Vercel Cron (vercel.json): start fresh MagicBricks scrapes. Vercel sends CRON_SECRET as a bearer token.
app.get('/api/cron/daily', async (req, res) => {
  if (!process.env.CRON_SECRET || req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).json({ error: 'Unauthorized' });
  const base = `${process.env.VERCEL ? 'https' : req.protocol}://${req.get('host')}`;
  const jobs = ['/api/cron/refresh', '/api/cron/rent-reminders', '/api/cron/price-check'];
  const out = {};
  for (const j of jobs) {
    try {
      const r = await fetch(base + j, { headers: { Authorization: req.headers.authorization } });
      out[j] = r.status === 404 ? 'not installed' : await r.json().catch(() => r.status);
    } catch (e) { out[j] = { error: e.message }; }
  }
  res.json(out);
});

app.get('/api/cron/refresh', async (req, res) => {
  if (!process.env.CRON_SECRET || req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).json({ error: 'Unauthorized' });
  try { res.json(await magicbricks.startRunsAsync()); } catch (e) { res.status(500).json({ error: e.message }); }
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
app.use((req, res) => (path.extname(req.path) ? res.status(404).end() : res.redirect('/')));

// ------------------------------------------------------------------ serverless warm-up
// Called before each request on Vercel: sync the store, load live listings from
// Apify's stored datasets (hourly), and compute AI verdicts once per instance.
let warming = null;
async function ensureReady() {
  await store.sync();
  if (!warming) {
    warming = (async () => {
      try {
        if (await magicbricks.loadFromApify()) await onMagicbricksRefresh();
      } catch (e) { console.warn(`[magicbricks] ${e.message}`); }
      if (!aiReady) await warmVerdicts();
    })().finally(() => { warming = null; });
  }
  // Don't hold requests hostage: wait at most 8s for the first warm-up.
  await Promise.race([warming, new Promise((r) => setTimeout(r, aiReady ? 0 : 8000))]);
}

module.exports = { app, PORT, warmVerdicts, onMagicbricksRefresh, ensureReady, auth, ai, magicbricks };
