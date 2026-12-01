// Deterministic sample-listing generator. Swap this module for a real
// database / partner feed later: the API only needs `getListings()`.
const { localities } = require('./data');

function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(20261201);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const between = (a, b) => a + rand() * (b - a);
const weighted = (items, weights) => {
  const total = weights.reduce((s, w) => s + w, 0);
  let r = rand() * total;
  for (let i = 0; i < items.length; i++) { if ((r -= weights[i]) <= 0) return items[i]; }
  return items[items.length - 1];
};

const NAMES = ['Nilachal', 'Gitanjali', 'Sonar Tori', 'Krishnachura', 'Palash', 'Ganga Vista', 'Bakul Bagan',
  'Kadambini', 'Hooghly View', 'Shanti Kunj', 'Aakash Deep', 'Ruposhi', 'Shimul', 'Tagore Heights',
  'Basanta', 'Chandrabindu', 'Dakshin Hawa', 'Ekla Chalo', 'Jhinuk', 'Madhabilata', 'Megh Mallar',
  'Nabanna', 'Prantik', 'Sharodiya', 'Tilottama', 'Uttarayan', 'Bonolata', 'Kalpataru', 'Neel Diganta',
  'Sukanya', 'Rangamati', 'Sapthapadi'];
const SUFFIX = ['Residency', 'Apartments', 'Enclave', 'Heights', 'Abasan', 'Towers', 'Court', 'Bari', 'Greens'];
const TYPICAL_SQFT = { 1: 550, 2: 950, 3: 1350, 4: 1900 };
const FURN = ['unfurnished', 'semi', 'full'];
const PALETTES = [['#e9b48a', '#c8553d'], ['#f2d0a4', '#8a9a5b'], ['#d8c3e6', '#7b5ea7'], ['#bcd8d0', '#3f7f73'],
  ['#f5c77e', '#d1495b'], ['#c9d6ea', '#4a6fa5'], ['#f1b5a8', '#a23b2a'], ['#e6dcc6', '#6b5b45']];

function makeListing(i, mode) {
  const loc = pick(localities);
  const bhk = weighted([1, 2, 3, 4], [22, 42, 28, 8]);
  const sqft = Math.round(TYPICAL_SQFT[bhk] * between(0.78, 1.32) / 5) * 5;
  const totalFloors = pick([3, 4, 4, 5, 8, 12, 15, 20, 28]);
  const floor = Math.floor(rand() * (totalFloors + 1));
  const age = Math.round((totalFloors < 8 ? between(0, 30) : between(0, 12)) * 10) / 10;
  const amenities = ['security'];
  if (totalFloors >= 5) amenities.push('lift');
  if (rand() < 0.6) amenities.push('parking');
  if (rand() < 0.55) amenities.push('power_backup');
  if (rand() < (totalFloors >= 8 ? 0.25 : 0.05)) amenities.push('gym');
  if (totalFloors >= 12 && rand() < 0.18) amenities.push('pool');
  const furnishing = weighted(FURN, mode === 'buy' ? [45, 38, 17] : [35, 40, 25]);

  // Asking price: a point in the locality band, adjusted for the home, with
  // seller optimism/desperation baked in so the AI has something to judge.
  const [lo, hi] = loc[mode];
  let rate = lo * Math.pow(hi / lo, between(0.15, 0.85));
  const furnIdx = FURN.indexOf(furnishing);
  if (mode === 'rent') {
    rate *= [1, 1.09, 1.22][furnIdx] * Math.pow(sqft / 1000, -0.08) * (1 - Math.min(age * 0.006, 0.15));
  } else {
    rate *= [1, 1.03, 1.06][furnIdx] * (1 - Math.min(age * 0.011, 0.28));
  }
  rate *= 1 + 0.022 * amenities.length;
  rate *= weighted([0.8, 0.93, 1.0, 1.1, 1.3], [8, 20, 40, 22, 10]);
  const raw = rate * sqft;
  const price = mode === 'rent' ? Math.round(raw / 500) * 500 : Math.round(raw / 50000) * 50000;

  const name = `${pick(NAMES)} ${pick(SUFFIX)}`;
  return {
    id: `${mode === 'rent' ? 'R' : 'B'}${String(i).padStart(4, '0')}`,
    mode, title: `${bhk} BHK in ${name}`, building: name,
    locality: loc.id, localityName: loc.name, zone: loc.zone,
    lat: loc.lat + between(-0.008, 0.008), lng: loc.lng + between(-0.008, 0.008),
    bhk, sqft, floor, total_floors: totalFloors, age, furnishing, amenities,
    price, rate: Math.round(price / sqft),
    postedBy: weighted(['Owner', 'Agent', 'Builder'], mode === 'buy' ? [35, 35, 30] : [55, 45, 0]),
    postedDaysAgo: Math.floor(between(0, 45)),
    palette: pick(PALETTES), landmark: pick(loc.landmarks), source: 'sample', category: 'residential',
    verified: rand() < 0.4,
  };
}

const listings = [];
for (let i = 1; i <= 360; i++) listings.push(makeListing(i, 'rent'));
for (let i = 1; i <= 300; i++) listings.push(makeListing(i, 'buy'));

const magicbricks = require('./sources/magicbricks');
const samples = require('./samples');
const store = require('./store');

// LISTINGS_SOURCE: "auto" (default: live MagicBricks data when available, else sample),
// "live", "sample", or "both". Applies per category; PGs are always sample + owner-posted.
function pickSource(live, sample) {
  const src = (process.env.LISTINGS_SOURCE || 'auto').toLowerCase();
  if (src === 'sample') return sample;
  if (src === 'both') return live.concat(sample);
  if (src === 'live') return live;
  return live.length ? live : sample;
}

const ownerListings = () => store.find('properties', (p) => p.status === 'active');

function getListings() {
  const live = magicbricks.getLive();
  return [
    ...pickSource(live.filter((l) => l.category !== 'commercial'), listings),
    ...pickSource(live.filter((l) => l.category === 'commercial'), samples.commercial),
    ...samples.pgs,
    ...ownerListings(),
  ];
}

module.exports = { getListings, sampleListings: listings, magicbricks };
