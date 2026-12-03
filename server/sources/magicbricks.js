// Live listings from a MagicBricks Property Scraper actor on Apify.
//
// Configure via env (see .env.example):
//   APIFY_TOKEN            required to enable live data
//   MB_ACTOR               actor id (default "memo23/magicbricks-property-scraper")
//   MB_MAX_ITEMS           items per search (default 150)
//   MB_REFRESH_HOURS       background refresh interval (default 12)
//   MB_INPUT_TEMPLATE      optional JSON input with {{url}}, {{mode}} and {{maxItems}} placeholders,
//                          for actors whose input schema differs from the default
//
// Different MagicBricks actors return different field names, so `normalize()`
// accepts the common variants and maps them onto RentMeDaddy's listing shape.
const fs = require('fs');
const path = require('path');
const { localities, byId } = require('../data');

const TOKEN = process.env.APIFY_TOKEN || '';
const ACTOR = process.env.MB_ACTOR || 'memo23/magicbricks-property-scraper';
const MAX_ITEMS = Number(process.env.MB_MAX_ITEMS) || 150;
// Per-locality mode: ~PER_LOCALITY_ITEMS listings from each of the 20 tracked localities per mode.
// Cost guide (memo23 actor, free plan): roughly $0.0015 per listing, so 20 localities x 10 x 2 modes ≈ $0.60 a run.
const PER_LOCALITY = String(process.env.MB_PER_LOCALITY).toLowerCase() === 'true';
const PER_LOCALITY_ITEMS = Math.min(Math.max(Number(process.env.MB_PER_LOCALITY_ITEMS) || 10, 1), 50);
// MagicBricks' own spelling of our localities.
const MB_LOCALITY_NAMES = ['Salt Lake City', 'New Town', 'Rajarhat', 'Park Street', 'Chowringhee', 'Alipore', 'Ballygunge',
  'Southern Avenue', 'Bhawanipore', 'Prince Anwar Shah Road', 'Eastern Metropolitan Bypass', 'Tollygunge', 'Jadavpur',
  'Behala', 'Garia', 'Joka', 'Dum Dum', 'Madhyamgram', 'Barasat', 'Howrah'];
// Between 1 hour and 20 days: setInterval can't exceed ~24.8 days (2^31-1 ms) and
// silently fires every 1 ms if it does, which would hammer the paid Apify API.
const REFRESH_HOURS = Math.min(Math.max(Number(process.env.MB_REFRESH_HOURS) || 12, 1), 480);
const REFRESH_MS = REFRESH_HOURS * 3600 * 1000;
const CACHE = path.join(__dirname, '..', '..', 'data', 'cache', 'magicbricks.json');
const PROPTYPE = 'Multistorey-Apartment,Builder-Floor-Apartment,Penthouse,Studio-Apartment,Residential-House,Villa';

const enabled = () => Boolean(TOKEN);

function searchUrl(mode) {
  const kind = mode === 'buy' ? 'property-for-sale' : 'property-for-rent';
  return `https://www.magicbricks.com/${kind}/residential-real-estate?proptype=${PROPTYPE}&cityName=Kolkata`;
}

const COMMERCIAL_TYPES = 'Commercial-Office-Space,Office-ITPark-SEZ,Commercial-Shop,Commercial-Showroom,Warehouse/-Godown';
const commercialUrl = (mode) => `https://www.magicbricks.com/${mode === 'buy' ? 'property-for-sale' : 'property-for-rent'}/commercial-real-estate?proptype=${COMMERCIAL_TYPES}&cityName=Kolkata`;

function actorInput(mode, kind = 'residential') {
  if (kind === 'commercial') {
    const url = commercialUrl(mode);
    const proxy = { useApifyProxy: true, apifyProxyGroups: ['RESIDENTIAL'], apifyProxyCountry: 'IN' };
    return ACTOR === 'memo23/magicbricks-property-scraper'
      ? { startUrls: [url], maxItems: Math.ceil(MAX_ITEMS / 2), maxItemsPerSearch: Math.ceil(MAX_ITEMS / 2), scrapeDetails: false, proxy }
      : { searchUrl: url, url, startUrls: [{ url }], maxItems: Math.ceil(MAX_ITEMS / 2), maxProperties: Math.ceil(MAX_ITEMS / 2), proxyConfig: proxy, proxyConfiguration: proxy };
  }
  const url = searchUrl(mode);
  if (process.env.MB_INPUT_TEMPLATE) {
    const raw = process.env.MB_INPUT_TEMPLATE
      .replace(/{{url}}/g, url).replace(/{{mode}}/g, mode).replace(/{{maxItems}}/g, String(MAX_ITEMS));
    return JSON.parse(raw);
  }
  const proxy = { useApifyProxy: true, apifyProxyGroups: ['RESIDENTIAL'], apifyProxyCountry: 'IN' };
  if (ACTOR === 'memo23/magicbricks-property-scraper') {
    // MB_PER_LOCALITY=true: one search per tracked locality (wider coverage, more Apify credit).
    if (PER_LOCALITY) {
      return { city: 'Kolkata', transactionType: mode === 'buy' ? 'sale' : 'rent', localities: MB_LOCALITY_NAMES,
        maxItemsPerSearch: PER_LOCALITY_ITEMS, maxItems: PER_LOCALITY_ITEMS * MB_LOCALITY_NAMES.length, scrapeDetails: false, proxy };
    }
    return { city: 'Kolkata', transactionType: mode === 'buy' ? 'sale' : 'rent', maxItems: MAX_ITEMS,
      maxItemsPerSearch: MAX_ITEMS, scrapeDetails: false, proxy };
  }
  if (ACTOR === 'scrapeai/magicbricks-property-scraper') {
    return { searchUrl: url, maxProperties: MAX_ITEMS, sortBy: 'premiumRecent', pageNumber: 1, useProxy: true, proxyConfig: proxy };
  }
  // Superset of the input keys used by other popular MagicBricks actors.
  return {
    searchUrl: url, url, startUrls: [{ url }], searchMode: mode, city: 'Kolkata',
    maxItems: MAX_ITEMS, maxResults: MAX_ITEMS, results_wanted: MAX_ITEMS, max_pages: Math.ceil(MAX_ITEMS / 30),
    proxyConfiguration: proxy,
  };
}

async function runActor(mode, kind = 'residential') {
  const endpoint = `https://api.apify.com/v2/acts/${ACTOR.replace('/', '~')}/run-sync-get-dataset-items?format=json&clean=true`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 330000); // Apify sync runs cap at 300s
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(actorInput(mode, kind)),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`Apify ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const items = await res.json();
    if (!Array.isArray(items)) throw new Error('Apify returned a non-array dataset');
    return items;
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------------ normalisation
const first = (o, keys) => {
  for (const k of keys) {
    const v = k.split('.').reduce((x, p) => (x == null ? x : x[p]), o);
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
};

function parseMoney(v) {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  const s = String(v).toLowerCase().replace(/,/g, '').replace(/₹|rs\.?|inr/g, '');
  const m = s.match(/(\d+(?:\.\d+)?)\s*(cr|crore|crores|lac|lacs|lakh|lakhs|l|k|thousand)?\b/);
  if (!m) return null;
  const mult = { cr: 1e7, crore: 1e7, crores: 1e7, lac: 1e5, lacs: 1e5, lakh: 1e5, lakhs: 1e5, l: 1e5, k: 1e3, thousand: 1e3 }[m[2]] || 1;
  return Number(m[1]) * mult;
}

function parseArea(v) {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  const s = String(v).toLowerCase().replace(/,/g, '');
  const m = s.match(/(\d+(?:\.\d+)?)\s*(sq\.?\s*m|sqm|sq\.?\s*yd|sqyrd|sq\.?\s*ft|sqft)?/);
  if (!m) return null;
  const n = Number(m[1]);
  if (/m/.test(m[2] || '') && !/ft/.test(m[2])) return n * 10.764;
  if (/yd|yrd/.test(m[2] || '')) return n * 9;
  return n;
}

function parseAge(v) {
  if (typeof v === 'number') return v;
  const s = String(v || '').toLowerCase();
  if (!s) return 5;
  if (/new|under construction|ready to move/.test(s) && !/\d/.test(s)) return 0;
  const n = (s.match(/\d+(\.\d+)?/g) || []).map(Number);
  if (!n.length) return 5;
  if (/less than|within|under/.test(s)) return n[0] / 2;
  if (/more than|above|over|\+/.test(s)) return n[0] + 3;
  return n.reduce((a, b) => a + b, 0) / n.length;
}

const ALIASES = [
  ['salt-lake', ['salt lake', 'saltlake', 'bidhannagar', 'bidhan nagar', 'sector v', 'sector 5', 'sector-v', 'sector 1', 'sector 2', 'sector 3', 'ultadanga', 'kankurgachi', 'phool bagan', 'phoolbagan', 'beleghata']],
  ['new-town', ['new town', 'newtown', 'action area', 'eco park']],
  ['rajarhat', ['rajarhat', 'kestopur', 'baguiati', 'chinar park', 'teghoria', 'kaikhali', 'vip road', 'v.i.p road', 'jyangra', 'hatiara', 'narayanpur']],
  ['park-street', ['park street', 'camac street', 'park circus', 'elgin', 'loudon street']],
  ['chowringhee', ['chowringhee', 'esplanade', 'dharmatala', 'theatre road', 'shakespeare sarani']],
  ['alipore', ['alipore', 'new alipore']],
  ['ballygunge', ['ballygunge', 'gariahat', 'hindustan park', 'gol park']],
  ['rabindra-sarobar', ['southern avenue', 'lake gardens', 'lake road', 'rabindra sarobar', 'dhakuria', 'golf green', 'rashbehari', 'lake market', 'selimpur']],
  ['south-city', ['prince anwar shah', 'jodhpur park', 'south city']],
  ['bhawanipore', ['bhawanipore', 'bhowanipore', 'bhawanipur', 'bhowanipur', 'elgin road', 'hazra', 'lansdowne', 'sarat bose', 'harish mukherjee', 'kalighat']],
  ['tollygunge', ['tollygunge', 'tollyganj', 'regent park', 'netaji nagar', 'charu market', 'bansdroni']],
  ['jadavpur', ['jadavpur', 'santoshpur', 'baghajatin', 'bagha jatin', 'survey park']],
  ['em-bypass', ['eastern metropolitan bypass', 'em bypass', 'e m bypass', 'e.m. bypass', 'kasba', 'anandapur', 'mukundapur', 'ruby', 'picnic garden', 'tiljala', 'kalikapur', 'haltu', 'ajoy nagar', 'purba jadavpur', 'madurdaha', 'chingrighata', 'topsia']],
  ['garia', ['garia', 'narendrapur', 'kamalgazi', 'sonarpur', 'boral', 'patuli']],
  ['behala', ['behala', 'sarsuna', 'parnasree', 'sakher bazar', 'taratala', 'barisha']],
  ['joka', ['joka', 'pailan', 'amtala', 'thakurpukur', 'bakhrahat']],
  ['dum-dum', ['dum dum', 'dumdum', 'nager bazar', 'nagerbazar', 'lake town', 'laketown', 'kalindi', 'jessore road', 'motijheel', 'bangur']],
  ['madhyamgram', ['madhyamgram', 'birati', 'new barrackpore']],
  ['barasat', ['barasat']],
  ['howrah', ['howrah', 'shibpur', 'santragachi', 'liluah', 'bally']],
];

function haversine(a, b) {
  const r = (x) => (x * Math.PI) / 180;
  const d = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(d));
}

// Match by name only: scraped coordinates are often missing (0,0) or
// approximate on Apify's free tier, so GPS is used just to place pins.
function matchLocality(...texts) {
  for (const t of texts) {
    const s = ` ${String(t || '').toLowerCase()} `;
    for (const [id, names] of ALIASES) if (names.some((n) => s.includes(n))) return id;
  }
  return null;
}

const NON_RESIDENTIAL = /office|commercial|shop|showroom|warehouse|godown|plot|land\b|industrial|co-?working|hotel|restaurant|sez|retail|factory/i;

const PALETTES = [['#e9b48a', '#c8553d'], ['#f2d0a4', '#8a9a5b'], ['#d8c3e6', '#7b5ea7'], ['#bcd8d0', '#3f7f73'],
  ['#f5c77e', '#d1495b'], ['#c9d6ea', '#4a6fa5'], ['#f1b5a8', '#a23b2a'], ['#e6dcc6', '#6b5b45']];
const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

function normalize(raw, mode) {
  const title = first(raw, ['title', 'name', 'propertyTitle', 'heading', 'propertyName']) || '';
  const price = parseMoney(first(raw, ['price', 'priceValue', 'price_inr', 'priceInr', 'priceNumeric', 'rent', 'monthlyRent', 'amount', 'expectedPrice', 'priceText', 'price.value']));
  const bhkRaw = first(raw, ['bhk', 'bedrooms', 'bedroom', 'noOfBedrooms', 'numberOfBedrooms', 'beds']);
  const bhk = Number(bhkRaw) || Number((String(title).match(/(\d)\s*bhk/i) || [])[1]) || null;
  const sqft = parseArea(first(raw, ['coveredArea', 'covered_area', 'superArea', 'carpetArea', 'carpet_area', 'carpetAreaSqft', 'super_area', 'superBuiltUpArea', 'builtUpArea', 'area', 'areaSqft', 'sqft', 'size']));
  const lat = Number(first(raw, ['latitude', 'lat', 'geo.lat', 'coordinates.lat', 'location.lat']));
  const lng = Number(first(raw, ['longitude', 'lng', 'lon', 'geo.lng', 'geo.lon', 'coordinates.lng', 'location.lng']));
  const typeText = `${title} ${first(raw, ['propertyType', 'type', 'category']) || ''}`;
  const commercial = NON_RESIDENTIAL.test(typeText);
  const ctype = !commercial ? null : /co-?working|seat/i.test(typeText) ? 'coworking' : /showroom/i.test(typeText) ? 'showroom'
    : /shop|retail/i.test(typeText) ? 'shop' : /warehouse|godown|storage/i.test(typeText) ? 'warehouse' : /office|it park|sez/i.test(typeText) ? 'office' : null;
  if (commercial && !ctype) return null; // plots, land, hotels: out of scope
  // Most specific field first: the locality field, then the title, then the address.
  const locality = matchLocality(first(raw, ['locality', 'localityName', 'locality_name', 'subLocality']), title,
    first(raw, ['address', 'location', 'area_name']));

  if (!price || !sqft || sqft < 150 || sqft > 9500 || !locality) return null;
  // Guard against rent/sale mix-ups in scraped data.
  if (mode === 'rent' && (price < 2000 || price > (commercial ? 5_000_000 : 1_000_000))) return null;
  if (mode === 'buy' && (price < 500_000 || price > 500_000_000)) return null;

  const loc = byId[locality];
  const floorText = String(first(raw, ['floor', 'floorNumber', 'floorNo']) || '');
  const fm = floorText.match(/(ground|lower|upper|\d+)\D+(\d+)/i);
  const floor = fm ? (/\d/.test(fm[1]) ? Number(fm[1]) : 0) : (Number(floorText) || 2);
  const total = Number(first(raw, ['totalFloors', 'total_floors', 'floors'])) || (fm ? Number(fm[2]) : Math.max(floor, 4));
  const furnText = String(first(raw, ['furnishing', 'furnished', 'furnishingStatus', 'furnishing_status']) || '').toLowerCase();
  const furnishing = /semi/.test(furnText) ? 'semi' : /unfurn/.test(furnText) ? 'unfurnished' : /furn/.test(furnText) ? 'full' : 'semi';
  const amenRaw = first(raw, ['amenities', 'features', 'facilities']);
  let amenText = (Array.isArray(amenRaw) ? amenRaw.join(' ') : String(amenRaw || '')).toLowerCase();
  const parking = String(first(raw, ['parking']) || '');
  if (parking && !/^none|^no\b|^0/i.test(parking)) amenText += ' parking';
  const amenities = ['security'].concat(
    [['lift', /lift|elevator/], ['parking', /parking/], ['power_backup', /power|backup/], ['gym', /gym|fitness/], ['pool', /pool/]]
      .filter(([, re]) => re.test(amenText)).map(([a]) => a));
  const id = String(first(raw, ['id', 'propertyId', 'property_id', 'listingId', 'url']) || `${title}-${price}`);
  const postedText = String(first(raw, ['postedDateExact', 'postedDate', 'posted_on', 'postedOn', 'postedAt', 'updatedAt']) || '');
  const postedMs = Date.parse(postedText);
  const seats = ctype === 'coworking' ? Math.max(4, Math.round(sqft / 60)) : ctype === 'office' ? Math.round(sqft / 90) : null;
  const usableBhk = Math.min(Math.max(bhk || (sqft < 700 ? 1 : sqft < 1150 ? 2 : sqft < 1650 ? 3 : 4), 1), 4);

  return {
    id: `MB${commercial ? 'C' : ''}${mode === 'rent' ? 'R' : 'B'}${hash(id).toString(36)}`,
    mode, source: 'magicbricks', category: commercial ? 'commercial' : 'residential', ctype,
    verified: /verified/i.test(JSON.stringify(first(raw, ['badges', 'tags', 'isVerified']) || '')),
    title: title || `${usableBhk} BHK in ${loc.name}`,
    building: first(raw, ['projectName', 'project', 'society']) || '',
    locality, localityName: loc.name, zone: loc.zone,
    ...(Number.isFinite(lat) && Number.isFinite(lng) && haversine({ lat, lng }, loc) < 3.5
      ? { lat, lng } : { lat: loc.lat + ((hash(id) % 100) - 50) / 8000, lng: loc.lng + ((hash(id + 'x') % 100) - 50) / 8000 }),
    bhk: usableBhk, sqft: Math.round(sqft), floor: Math.min(floor, total), total_floors: total,
    age: parseAge(first(raw, ['ageOfConstruction', 'ageOfProperty', 'age', 'propertyAge'])),
    furnishing, amenities, price: Math.round(price), rate: Math.round(price / sqft), seats,
    parking: amenities.includes('parking'),
    postedBy: String(first(raw, ['listerType', 'postedBy', 'ownerType', 'sellerType', 'listedBy', 'lister.type', 'seller.type']) || 'Agent'),
    postedDaysAgo: Number.isFinite(postedMs) ? Math.max(0, Math.floor((Date.now() - postedMs) / 864e5)) : 0,
    palette: PALETTES[hash(id) % PALETTES.length], landmark: loc.landmarks[0],
    url: first(raw, ['propertyUrl', 'url', 'link', 'detailUrl']) || null,
    image: first(raw, ['image', 'imageUrl', 'image_url', 'mainImage', 'thumbnail', 'images.0', 'photos.0']) || null,
  };
}

// ------------------------------------------------------------------ cache + refresh
let live = [];
let previous = new Map(); // id → price before the latest refresh (for price-drop alerts)
let status = { enabled: enabled(), actor: ACTOR, lastRefresh: null, count: 0, dropped: 0, error: null };

// The free Apify plan truncates some titles ("…Apartment for Resale in").
const fixTitle = (l) => ({ ...l, title: /\bin\s*$/i.test(l.title) ? `${l.title.trim()} ${l.localityName}` : l.title });

function loadCache() {
  try {
    const blob = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
    live = (blob.listings || []).map(fixTitle);
    Object.assign(status, { lastRefresh: blob.at, count: live.length, dropped: blob.dropped || 0 });
  } catch { /* no cache yet */ }
}

let refreshing = false;
async function refresh(onUpdate) {
  if (!enabled() || refreshing) return; // never run two scrapes at once
  refreshing = true;
  try {
    const out = [];
    let dropped = 0;
    const runs = [['rent', 'residential'], ['buy', 'residential']];
    if (String(process.env.MB_COMMERCIAL ?? 'true') !== 'false') runs.push(['rent', 'commercial'], ['buy', 'commercial']);
    for (const [mode, kind] of runs) {
      let items = [];
      try { items = await runActor(mode, kind); } catch (e) { console.warn(`[magicbricks] ${kind} ${mode} run failed: ${e.message}`); continue; }
      for (const it of items) {
        const n = normalize(it, mode);
        n ? out.push(n) : dropped++;
      }
    }
    previous = new Map(live.map((l) => [l.id, l.price]));
    const seen = new Set();
    live = out.filter((l) => !seen.has(l.id) && seen.add(l.id)).map(fixTitle);
    Object.assign(status, { lastRefresh: new Date().toISOString(), count: live.length, dropped, error: null });
    fs.mkdirSync(path.dirname(CACHE), { recursive: true });
    fs.writeFileSync(CACHE, JSON.stringify({ at: status.lastRefresh, dropped, listings: live }));
    console.log(`[magicbricks] ${live.length} Kolkata listings loaded (${dropped} skipped: missing price/area or outside tracked localities)`);
    onUpdate && onUpdate();
  } catch (e) {
    status.error = e.message;
    console.warn(`[magicbricks] refresh failed: ${e.message}`);
  } finally {
    refreshing = false;
  }
}

function start(onUpdate) {
  loadCache();
  if (!enabled()) {
    console.log('[magicbricks] APIFY_TOKEN not set; using sample listings');
    return;
  }
  const stale = !status.lastRefresh || Date.now() - Date.parse(status.lastRefresh) > REFRESH_MS;
  if (stale) refresh(onUpdate);
  setInterval(() => refresh(onUpdate), REFRESH_MS).unref();
}

// ------------------------------------------------------------------ serverless (Vercel)
// No long-running timers there: listings are read from the datasets of recent
// successful actor runs, and a daily Vercel Cron starts new runs asynchronously.
const api = (p, init = {}) => fetch(`https://api.apify.com/v2${p}`, { ...init, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
const modeOf = (raw) => (/sale|resale|new property|buy/i.test(String(first(raw, ['transactionType', 'listingType', 'sourceMode']) || '')) ? 'buy' : 'rent');

let apifyLoadedAt = 0;
async function loadFromApify({ maxAgeMs = 3600e3 } = {}) {
  if (!enabled() || Date.now() - apifyLoadedAt < maxAgeMs) return false;
  apifyLoadedAt = Date.now();
  const runs = (await (await api(`/acts/${ACTOR.replace('/', '~')}/runs?status=SUCCEEDED&desc=1&limit=8`)).json()).data?.items || [];
  const recent = runs.filter((r) => Date.now() - Date.parse(r.finishedAt) < 4 * 864e5);
  const out = [];
  let dropped = 0;
  for (const r of recent) {
    const items = await (await api(`/datasets/${r.defaultDatasetId}/items?clean=true&format=json&limit=1000`)).json();
    for (const it of Array.isArray(items) ? items : []) { const n = normalize(it, modeOf(it)); n ? out.push(n) : dropped++; }
  }
  if (!out.length) return false;
  previous = new Map(live.map((l) => [l.id, l.price]));
  const seen = new Set();
  live = out.filter((l) => !seen.has(l.id) && seen.add(l.id)).map(fixTitle);
  Object.assign(status, { lastRefresh: recent[0]?.finishedAt || null, count: live.length, dropped, error: null });
  return true;
}

/** Cron entry point: start fresh scrapes without waiting (cost-guarded). */
async function startRunsAsync() {
  if (!enabled()) return { started: 0, reason: 'APIFY_TOKEN not set' };
  const latest = (await (await api(`/acts/${ACTOR.replace('/', '~')}/runs?desc=1&limit=1`)).json()).data?.items?.[0];
  if (latest && Date.now() - Date.parse(latest.startedAt) < 6 * 3600e3) return { started: 0, reason: 'a run started in the last 6 hours' };
  const runs = [['rent', 'residential'], ['buy', 'residential']];
  if (String(process.env.MB_COMMERCIAL ?? 'true') !== 'false') runs.push(['rent', 'commercial'], ['buy', 'commercial']);
  let started = 0;
  for (const [mode, kind] of runs) {
    const r = await api(`/acts/${ACTOR.replace('/', '~')}/runs`, { method: 'POST', body: JSON.stringify(actorInput(mode, kind)) });
    if (r.ok) started++;
  }
  return { started };
}

module.exports = { start, refresh, loadFromApify, startRunsAsync, getLive: () => live, getPrevious: () => previous, getStatus: () => status, normalize };
