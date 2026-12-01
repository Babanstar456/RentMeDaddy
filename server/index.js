const path = require('path');
require('./config'); // loads .env
const express = require('express');
const { localities, byId } = require('./data');
const { getListings, magicbricks } = require('./listings');
const ai = require('./aiClient');
const aiProcess = require('./aiProcess');
const pages = require('./pages');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
app.use(express.json({ limit: '200kb' }));
app.use(['/layout.html', '/pages'], (_req, res) => res.status(404).end()); // templates aren't public pages
app.use(express.static(path.join(__dirname, '..', 'public'), { index: false }));
pages.mount(app);

// ------------------------------------------------------------------ AI verdict cache
// Every listing gets a fair-price verdict from the AI service. Computed once in
// the background and refreshed if the AI service restarts.
let verdicts = {};
let aiReady = false;
const bootAt = Date.now();

async function warmVerdicts() {
  try {
    const clamp = (v, lo, hi) => Math.min(Math.max(Number(v) || lo, lo), hi);
    const all = getListings().map(({ id, locality, mode, bhk, sqft, furnishing, floor, total_floors, age, amenities, price }) => {
      const tf = clamp(total_floors, 1, 60);
      return { id, locality, mode, bhk: clamp(bhk, 1, 4), sqft: clamp(sqft, 150, 9500), furnishing,
        floor: Math.min(clamp(floor, 0, 60), tf), total_floors: tf, age: clamp(age, 0, 80), amenities, price };
    });
    const { results } = await ai.call('/fairness', { listings: all }, 60000);
    verdicts = { ...verdicts, ...results };
    aiReady = true;
    console.log(`[ai] fair-price verdicts ready for ${Object.keys(results).length} listings`);
  } catch (e) {
    aiReady = false;
    if (!/unreachable/.test(e.message) || Date.now() - bootAt > 60000) console.warn(`[ai] ${e.message}; retrying in 10s`);
    setTimeout(warmVerdicts, /unreachable/.test(e.message) && Date.now() - bootAt < 60000 ? 3000 : 10000);
  }
}

const withVerdict = (l) => ({ ...l, ai: verdicts[l.id] || null });

// ------------------------------------------------------------------ helpers
const list = (v) => (v === undefined || v === '' ? [] : String(v).split(',').map((s) => s.trim()).filter(Boolean));
const num = (v) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

function aiError(res, e) {
  if (e instanceof ai.AiUnavailable) {
    return res.status(503).json({ error: 'The AI service is offline. Start it with `npm run ai` and try again.', detail: e.message });
  }
  return res.status(e.status || 500).json({ error: e.message, detail: e.detail });
}

// ------------------------------------------------------------------ routes
app.get('/api/health', async (_req, res) => {
  let aiHealth = null;
  try { aiHealth = await ai.call('/health', null, 3000); } catch (e) { aiHealth = { status: 'down', error: e.message }; }
  res.json({ status: 'ok', listings: getListings().length, source: getListings()[0]?.source || 'none', magicbricks: magicbricks.getStatus(), verdictsReady: aiReady, ai: aiHealth });
});

app.get('/api/localities', (_req, res) => {
  const all = getListings();
  res.json(localities.map((l) => ({
    ...l,
    counts: {
      rent: all.filter((x) => x.locality === l.id && x.mode === 'rent').length,
      buy: all.filter((x) => x.locality === l.id && x.mode === 'buy').length,
    },
  })));
});

app.get('/api/listings', (req, res) => {
  const q = req.query;
  const mode = q.mode === 'buy' ? 'buy' : 'rent';
  const locs = list(q.localities);
  const bhks = list(q.bhk).map(Number);
  const amen = list(q.amenities);
  const minPrice = num(q.minPrice);
  const maxPrice = num(q.maxPrice);
  const minSqft = num(q.minSqft);
  const verdictFilter = list(q.verdict);

  let rows = getListings().filter((l) =>
    l.mode === mode &&
    (!locs.length || locs.includes(l.locality)) &&
    (!q.zone || l.zone === q.zone) &&
    (!bhks.length || bhks.includes(l.bhk) || (bhks.includes(4) && l.bhk >= 4)) &&
    (minPrice === null || l.price >= minPrice) &&
    (maxPrice === null || l.price <= maxPrice) &&
    (minSqft === null || l.sqft >= minSqft) &&
    (!q.furnishing || l.furnishing === q.furnishing) &&
    amen.every((a) => l.amenities.includes(a)) &&
    (!verdictFilter.length || (verdicts[l.id] && verdictFilter.includes(verdicts[l.id].verdict))),
  ).map(withVerdict);

  const sorts = {
    price_asc: (a, b) => a.price - b.price,
    price_desc: (a, b) => b.price - a.price,
    rate_asc: (a, b) => a.rate - b.rate,
    newest: (a, b) => a.postedDaysAgo - b.postedDaysAgo,
    deal: (a, b) => (a.ai?.delta_pct ?? 99) - (b.ai?.delta_pct ?? 99),
  };
  rows.sort(sorts[q.sort] || sorts.deal);

  const pageSize = Math.min(num(q.pageSize) || 12, 48);
  const page = Math.max(num(q.page) || 1, 1);
  const prices = rows.map((r) => r.price).sort((a, b) => a - b);
  res.json({
    total: rows.length,
    page, pageSize,
    median: prices.length ? prices[Math.floor(prices.length / 2)] : null,
    verdictsReady: aiReady,
    source: getListings()[0]?.source || 'none',
    results: rows.slice((page - 1) * pageSize, page * pageSize),
  });
});

app.get('/api/listings/:id', (req, res) => {
  const l = getListings().find((x) => x.id === req.params.id);
  if (!l) return res.status(404).json({ error: 'Listing not found' });
  const similar = getListings()
    .filter((x) => x.id !== l.id && x.mode === l.mode && x.bhk === l.bhk &&
      (x.locality === l.locality || byId[x.locality].tier === byId[l.locality].tier))
    .sort((a, b) => Math.abs(a.price - l.price) - Math.abs(b.price - l.price))
    .slice(0, 4).map(withVerdict);
  res.json({ ...withVerdict(l), localityInfo: byId[l.locality], similar });
});

// AI proxies ------------------------------------------------------------
for (const route of ['estimate', 'recommend', 'parse']) {
  app.post(`/api/ai/${route}`, async (req, res) => {
    try { res.json(await ai.call(`/${route}`, req.body)); } catch (e) { aiError(res, e); }
  });
}

app.get('/api/ai/insights', async (_req, res) => {
  try { res.json(await ai.call('/insights')); } catch (e) { aiError(res, e); }
});

// One-shot "ask anything": parse the sentence, then search listings and rank localities.
app.post('/api/ai/search', async (req, res) => {
  try {
    const parsed = await ai.call('/parse', { query: String(req.body.query || '') });
    const mode = parsed.mode || 'rent';
    const budget = parsed.budget_max || null;
    const rec = budget
      ? await ai.call('/recommend', { mode, budget, bhk: parsed.bhk || 2, sqft: parsed.sqft || undefined,
        furnishing: parsed.furnishing || 'semi', priorities: parsed.priorities, limit: 6 })
      : null;
    res.json({ parsed, recommendations: rec });
  } catch (e) { aiError(res, e); }
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
app.use((req, res) => (path.extname(req.path) ? res.status(404).end() : res.redirect('/')));

app.listen(PORT, async () => {
  console.log(`\n  RentMeDaddy → http://localhost:${PORT}\n`);
  await aiProcess.start(ai.AI_URL);
  warmVerdicts();
  magicbricks.start(() => warmVerdicts());
});
