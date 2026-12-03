// Price history: one snapshot per real listing per day (MagicBricks + owner posts,
// never sample data). Powers locality price trends and lets the AI retrain on
// real Kolkata asking prices (ai/model.py reads data/history/snapshots.jsonl).
//
// Storage: local JSONL file when running `npm start`; Firestore collection
// "snapshots" when FIRESTORE=true (e.g. on Vercel).
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'data', 'history');
const FILE = path.join(DIR, 'snapshots.jsonl');
const USE_FIRESTORE = String(process.env.FIRESTORE).toLowerCase() === 'true';
const SERVERLESS = Boolean(process.env.VERCEL);

const day = (d = new Date()) => d.toISOString().slice(0, 10);
const isReal = (l) => l.source === 'magicbricks' || l.source === 'owner';

function snapshot(l, d) {
  const s = { id: l.id, d, src: l.source, cat: l.category || 'residential', mode: l.mode, loc: l.locality,
    price: l.price, sqft: l.sqft || null, rate: l.rate || null };
  if (s.cat === 'pg') {
    const cheapest = (l.rooms || []).reduce((a, b) => (a && a.price <= b.price ? a : b), null);
    Object.assign(s, { occupancy: cheapest?.type, ac: Boolean(cheapest?.ac), bath: Boolean(cheapest?.attachedBath), food: l.food, gender: l.gender, price: cheapest?.price ?? l.price });
  } else {
    Object.assign(s, { bhk: l.bhk || null, ctype: l.ctype || null, furnishing: l.furnishing, floor: l.floor, total_floors: l.total_floors, age: l.age, amenities: l.amenities || [] });
  }
  return s;
}

// ---------------------------------------------------------------- local file backend
let cache = null; // array of snapshots
function loadLocal() {
  if (cache) return cache;
  cache = [];
  try {
    for (const line of fs.readFileSync(FILE, 'utf8').split('\n')) if (line) cache.push(JSON.parse(line));
  } catch { /* no history yet */ }
  return cache;
}

let firestore = null;
function fsdb() {
  if (!firestore) firestore = require('./firebase').admin().firestore();
  return firestore;
}

/** Record today's snapshot for every real listing (idempotent per listing per day). */
async function record(listings) {
  const d = day();
  const rows = listings.filter(isReal).filter((l) => l.price > 0).map((l) => snapshot(l, d));
  if (!rows.length) return 0;
  if (USE_FIRESTORE) {
    const db = fsdb();
    for (let i = 0; i < rows.length; i += 400) {
      const batch = db.batch();
      rows.slice(i, i + 400).forEach((r) => batch.set(db.collection('snapshots').doc(`${r.d}_${r.id}`), r));
      await batch.commit();
    }
    trendCache.clear();
    return rows.length;
  }
  if (SERVERLESS) return 0; // ephemeral disk: nothing worth keeping without Firestore
  const have = new Set(loadLocal().filter((s) => s.d === d).map((s) => s.id));
  const fresh = rows.filter((r) => !have.has(r.id));
  if (!fresh.length) return 0;
  fs.mkdirSync(DIR, { recursive: true });
  fs.appendFileSync(FILE, fresh.map((r) => JSON.stringify(r)).join('\n') + '\n');
  cache.push(...fresh);
  trendCache.clear();
  return fresh.length;
}

// ---------------------------------------------------------------- trends
const trendCache = new Map();
const median = (a) => { const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
function weekOf(d) { // ISO week start (Monday) as YYYY-MM-DD
  const t = new Date(d + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return day(t);
}

async function rowsFor(locality, category, mode) {
  if (USE_FIRESTORE) {
    let q = fsdb().collection('snapshots').where('cat', '==', category).where('mode', '==', mode);
    if (locality) q = q.where('loc', '==', locality);
    const snap = await q.get();
    return snap.docs.map((x) => x.data());
  }
  return loadLocal().filter((s) => s.cat === category && s.mode === mode && (!locality || s.loc === locality));
}

/** Weekly median price-per-unit (₹/sq.ft, or ₹/bed for PGs) for a locality (or the city). */
async function trends({ locality = '', category = 'residential', mode = 'rent' } = {}) {
  const key = `${locality}|${category}|${mode}`;
  const hit = trendCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60e3) return hit.value;
  const rows = await rowsFor(locality, category, mode);
  const unit = (s) => (category === 'pg' ? s.price : s.rate || (s.sqft ? s.price / s.sqft : null));
  const byWeek = new Map();
  for (const s of rows) {
    const u = unit(s); if (!u) continue;
    const w = weekOf(s.d);
    if (!byWeek.has(w)) byWeek.set(w, { values: [], ids: new Set() });
    const b = byWeek.get(w);
    if (!b.ids.has(s.id)) { b.ids.add(s.id); b.values.push(u); }
  }
  const weeks = [...byWeek.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([week, b]) => ({ week, median: Math.round(median(b.values)), count: b.values.length }));
  const first = weeks.find((w) => w.count >= 3), last = [...weeks].reverse().find((w) => w.count >= 3);
  const change = first && last && first !== last ? Math.round(((last.median - first.median) / first.median) * 1000) / 10 : null;
  const value = { locality, category, mode, unit: category === 'pg' ? 'per bed / month' : mode === 'rent' ? 'per sq.ft / month' : 'per sq.ft',
    since: rows.length ? rows.reduce((m, s) => (s.d < m ? s.d : m), rows[0].d) : null, observations: rows.length, weeks, changePct: change };
  trendCache.set(key, { at: Date.now(), value });
  return value;
}

module.exports = { record, trends, FILE };
