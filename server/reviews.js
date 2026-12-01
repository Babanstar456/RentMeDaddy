// Locality ratings & reviews with an AI summary (aspect sentiment from the Python service).
const store = require('./store');
const ai = require('./aiClient');
const { localities, byId } = require('./data');

// A few seeded reviews per locality (flagged sample) so the AI summary has signal on day one.
const LINES = {
  metro: ['The metro is a short walk, so the commute is easy.', 'Metro connectivity is poor; you depend on autos and buses.'],
  schools: ['Good schools nearby, great for families.', 'Few good schools close by.'],
  nightlife: ['Lots of cafes and restaurants, very vibrant evenings.', 'Quiet after 9 pm, not many restaurants.'],
  greenery: ['Green and peaceful with parks around.', 'Not much greenery, quite dusty and congested.'],
  safety: ['Feels safe even late at night.', 'Some lanes feel unsafe at night.'],
  hospitals: ['Hospitals are close by, which is convenient for parents.', 'The nearest big hospital is far.'],
};
const EXTRA = ['Waterlogging is bad during the monsoon.', 'Traffic is terrible at peak hours.', 'Markets are close and affordable.', 'Rent is expensive for what you get.', 'Neighbours are friendly and helpful.'];
const NAMES = ['Ananya', 'Rohan', 'Sayan', 'Priyanka', 'Arijit', 'Moumita', 'Debjit', 'Tanushree', 'Kunal', 'Ishita'];

function seed() {
  let n = 0;
  return localities.flatMap((l) => Array.from({ length: 4 }, (_, i) => {
    const keys = Object.keys(LINES);
    const a = keys[(n + i) % keys.length], b = keys[(n + i + 3) % keys.length];
    const text = [LINES[a][l.scores[a] >= 7 ? 0 : 1], LINES[b][l.scores[b] >= 7 ? 0 : 1], EXTRA[(n++ + i) % EXTRA.length]].join(' ');
    const rating = Math.max(2, Math.min(5, Math.round((l.scores[a] + l.scores[b]) / 4 + (i % 2 ? 0.5 : 0))));
    return { id: `S${l.id}${i}`, locality: l.id, rating, text, name: NAMES[(n + i) % NAMES.length], livedFor: ['< 1 year', '1–3 years', '3+ years'][i % 3], source: 'sample', createdAt: new Date(Date.now() - (i + 1) * 36e5 * 24 * 23).toISOString() };
  }));
}
const SEEDED = seed();
const summaries = new Map();

const forLocality = (id) => SEEDED.filter((r) => r.locality === id).concat(store.find('reviews', (r) => r.locality === id))
  .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

async function summary(id) {
  if (summaries.has(id)) return summaries.get(id);
  const s = await ai.call('/reviews/analyse', { reviews: forLocality(id).map(({ rating, text }) => ({ rating, text })) });
  summaries.set(id, s);
  return s;
}

function mount(app, { required, optional }) {
  app.get('/api/localities/:id/reviews', optional, async (req, res) => {
    if (!byId[req.params.id]) return res.status(404).json({ error: 'Unknown locality' });
    const all = forLocality(req.params.id);
    const pageSize = Math.min(Number(req.query.pageSize) || 5, 20), page = Math.max(Number(req.query.page) || 1, 1);
    let ai_summary = null;
    try { ai_summary = await summary(req.params.id); } catch { /* AI offline */ }
    res.json({ total: all.length, page, pageSize, summary: ai_summary, results: all.slice((page - 1) * pageSize, page * pageSize) });
  });
  app.post('/api/localities/:id/reviews', required, (req, res) => {
    if (!byId[req.params.id]) return res.status(404).json({ error: 'Unknown locality' });
    const rating = Math.round(Number(req.body.rating));
    const text = String(req.body.text || '').trim().slice(0, 1500);
    if (!(rating >= 1 && rating <= 5) || text.length < 20) return res.status(400).json({ error: 'Give a 1–5 rating and at least 20 characters.' });
    if (store.find('reviews', (r) => r.locality === req.params.id && r.uid === req.user.id).length) return res.status(400).json({ error: 'You have already reviewed this locality.' });
    const r = store.insert('reviews', { id: store.newId('R'), locality: req.params.id, uid: req.user.id, name: req.user.name, rating, text,
      livedFor: String(req.body.livedFor || '').slice(0, 20), source: 'user' });
    summaries.delete(req.params.id);
    res.json(r);
  });
}

module.exports = { mount };
