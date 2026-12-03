// Document store for users, owner properties, leads, alerts, notifications,
// shortlists and reviews.
//
// Backends:
//   • local file  data/db.json (default when running `npm start`)
//   • Firestore   set FIRESTORE=true (needed on Vercel/serverless, where the disk is
//                 ephemeral). Collections are cached in memory and written through.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const COLLECTIONS = ['users', 'properties', 'leads', 'alerts', 'notifications', 'shortlists', 'reviews'];
const SERVERLESS = Boolean(process.env.VERCEL);
const USE_FIRESTORE = String(process.env.FIRESTORE).toLowerCase() === 'true';
const FILE = SERVERLESS ? '/tmp/rentmedaddy-db.json' : path.join(__dirname, '..', 'data', 'db.json');

let db = Object.fromEntries(COLLECTIONS.map((c) => [c, {}]));
let firestore = null;
let loadedAt = 0;

function loadFile() {
  try {
    const loaded = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    for (const c of COLLECTIONS) db[c] = loaded[c] || {};
  } catch { /* first run */ }
}

async function loadFirestore() {
  const fresh = {};
  await Promise.all(COLLECTIONS.map(async (c) => {
    const snap = await firestore.collection(c).get();
    fresh[c] = {};
    snap.forEach((d) => { fresh[c][d.id] = d.data(); });
  }));
  db = fresh;
  loadedAt = Date.now();
}

let listening = false;
function listen() {
  for (const c of COLLECTIONS) {
    firestore.collection(c).onSnapshot((snap) => {
      snap.docChanges().forEach((ch) => {
        if (ch.type === 'removed') delete db[c][ch.doc.id];
        else db[c][ch.doc.id] = ch.doc.data();
      });
      loadedAt = Date.now();
    }, (e) => { console.warn(`[store] listener ${c} stopped: ${e.message}`); listening = false; });
  }
  listening = true;
}

let ready;
if (USE_FIRESTORE) {
  const fb = require('./firebase').admin();
  if (!fb) throw new Error('FIRESTORE=true needs GOOGLE_SERVICE_ACCOUNT_B64 in the environment.');
  firestore = fb.firestore();
  // One full load, then live listeners stream only the changes (instead of re-reading
  // every collection on a timer), so reads scale with activity, not with traffic.
  ready = loadFirestore().then(listen).catch((e) => { console.error(`[store] Firestore load failed: ${e.message}`); });
} else {
  loadFile();
  ready = Promise.resolve();
  if (SERVERLESS) console.warn('[store] Running on serverless without FIRESTORE=true: user data lives in /tmp and will be lost between invocations.');
}

let timer = null;
function persist(col, id) {
  if (firestore) {
    const ref = firestore.collection(col).doc(id);
    (db[col][id] ? ref.set(db[col][id]) : ref.delete()).catch((e) => console.error(`[store] write ${col}/${id} failed: ${e.message}`));
    return;
  }
  clearTimeout(timer);
  timer = setTimeout(() => {
    const tmp = FILE + '.tmp';
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, FILE);
  }, 150);
}
process.on('exit', () => { if (timer && !firestore) { clearTimeout(timer); fs.writeFileSync(FILE, JSON.stringify(db)); } });

const now = () => new Date().toISOString();
const newId = (prefix) => `${prefix}${crypto.randomBytes(6).toString('base64url')}`;

module.exports = {
  newId,
  backend: firestore ? 'firestore' : SERVERLESS ? 'tmp' : 'file',
  ready: () => ready,
  /** On serverless, other instances write too: reload the cache if it's older than maxAgeMs. */
  async sync(maxAgeMs = 15000) {
    await ready;
    if (firestore && !listening && Date.now() - loadedAt > maxAgeMs) await loadFirestore().catch(() => {});
  },
  get: (col, id) => db[col][id] || null,
  all: (col) => Object.values(db[col]),
  find: (col, pred) => Object.values(db[col]).filter(pred),
  insert(col, doc) {
    const d = { createdAt: now(), updatedAt: now(), ...doc };
    db[col][d.id] = d;
    persist(col, d.id);
    return d;
  },
  update(col, id, patch) {
    if (!db[col][id]) return null;
    db[col][id] = { ...db[col][id], ...patch, updatedAt: now() };
    persist(col, id);
    return db[col][id];
  },
  remove(col, id) {
    const had = Boolean(db[col][id]);
    delete db[col][id];
    persist(col, id);
    return had;
  },
};
