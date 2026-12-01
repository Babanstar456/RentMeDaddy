// Deterministic sample PG/hostel and commercial listings (flagged source: 'sample').
// Real owner-posted listings and live MagicBricks commercial data sit alongside these.
const { localities, byId, colleges } = require('./data');
const { haversine } = require('./filters');

function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(777);
const pick = (a) => a[Math.floor(rand() * a.length)];
const between = (a, b) => a + rand() * (b - a);
const weighted = (items, w) => { let r = rand() * w.reduce((s, x) => s + x, 0); for (let i = 0; i < items.length; i++) if ((r -= w[i]) <= 0) return items[i]; return items[0]; };
const PALETTES = [['#e9b48a', '#c8553d'], ['#f2d0a4', '#8a9a5b'], ['#d8c3e6', '#7b5ea7'], ['#bcd8d0', '#3f7f73']];

function nearestCollege(lat, lng) {
  let best = null;
  for (const c of colleges) { const d = haversine({ lat, lng }, c); if (!best || d < best.km) best = { id: c.id, name: c.name, km: Math.round(d * 10) / 10 }; }
  return best;
}

// ---------------------------------------------------------------- PG / hostels
const PG_NAMES = ['Nest', 'Abode', 'Nivas', 'Basa', 'Griha', 'Living', 'Residency', 'Hostel', 'Haven', 'Stay'];
const PG_PREFIX = ['Shanti', 'Aalo', 'Megh', 'Palash', 'Shimul', 'Bakul', 'Kadam', 'Ganga', 'Sonar', 'Nil', 'Akash', 'Basanta', 'Chhaya', 'Jharna'];
const PG_AMEN = ['wifi', 'laundry', 'housekeeping', 'power_backup', 'cctv', 'gym', 'fridge', 'tv'];
const RULES = ['Gate closes at 10:30 pm', 'No smoking or alcohol', 'Guests allowed in the common area only', 'Visitors until 8 pm',
  'No pets', 'Two months’ notice before leaving', 'Biometric entry', 'Quiet hours after 11 pm'];
const MENU = { veg: ['Luchi & aloo dum', 'Dal, bhaat, posto', 'Paneer curry & roti', 'Khichuri on rainy days'],
  nonveg: ['Maacher jhol & bhaat', 'Egg curry & roti', 'Chicken kosha (Sunday)', 'Dal, bhaat, bhaja'], none: [] };

function bedPrice(loc, type, ac, bath, food, gender, nAmen, nearCampus) {
  const [lo, hi] = loc.rent;
  let p = 1800 + 120 * lo * Math.pow(hi / lo, between(0.2, 0.8));
  p *= { single: 1.45, double: 1, triple: 0.82, four: 0.72 }[type];
  if (ac) p *= 1.18; if (bath) p *= 1.1;
  p *= { none: 1, veg: 1.22, nonveg: 1.28 }[food];
  if (gender === 'girls') p *= 1.05;
  p *= 1 + 0.02 * nAmen; if (nearCampus) p *= 1.08;
  p *= weighted([0.82, 0.95, 1, 1.08, 1.25], [10, 22, 38, 20, 10]);
  return Math.round(p / 100) * 100;
}

function makePG(i) {
  const anchor = rand() < 0.7 ? pick(colleges) : null;
  const loc = anchor ? byId[anchor.locality] : pick(localities.filter((l) => l.scores.it_hub >= 7));
  const lat = (anchor ? anchor.lat : loc.lat) + between(-0.012, 0.012);
  const lng = (anchor ? anchor.lng : loc.lng) + between(-0.012, 0.012);
  const gender = weighted(['boys', 'girls', 'coed'], [42, 38, 20]);
  const food = weighted(['veg', 'nonveg', 'none'], [40, 42, 18]);
  const amenities = PG_AMEN.filter((_, k) => rand() < [0.92, 0.6, 0.55, 0.65, 0.7, 0.12, 0.45, 0.35][k]);
  const college = nearestCollege(lat, lng);
  const types = ['single', 'double', 'triple', 'four'].filter((_, k) => rand() < [0.55, 0.85, 0.5, 0.15][k]);
  if (!types.length) types.push('double');
  const rooms = types.map((type) => {
    const ac = rand() < 0.4, attachedBath = rand() < 0.45;
    const price = bedPrice(loc, type, ac, attachedBath, food, gender, amenities.length, college.km < 1.5);
    const totalBeds = { single: 1, double: 2, triple: 3, four: 4 }[type] * Math.floor(between(2, 9));
    return { type, price, deposit: price * (rand() < 0.5 ? 1 : 2), totalBeds, availableBeds: Math.floor(rand() * Math.min(totalBeds, 6)), ac, attachedBath };
  });
  const cheapest = rooms.reduce((a, b) => (a.price <= b.price ? a : b));
  const name = `${pick(PG_PREFIX)} ${pick(PG_NAMES)}`;
  const label = { boys: 'Boys PG', girls: 'Girls PG', coed: 'Co-living' }[gender];
  return {
    id: `P${String(i).padStart(4, '0')}`, category: 'pg', mode: 'rent', source: 'sample',
    title: `${name} · ${label} in ${loc.name}`, building: name,
    locality: loc.id, localityName: loc.name, zone: loc.zone, lat, lng,
    gender, forWhom: weighted(['students', 'professionals', 'both'], [45, 25, 30]), food, menu: MENU[food],
    rooms, price: cheapest.price, occupancy: cheapest.type, amenities,
    rules: RULES.filter(() => rand() < 0.45).slice(0, 5), college,
    postedBy: weighted(['Owner', 'Manager'], [60, 40]), verified: rand() < 0.55,
    postedDaysAgo: Math.floor(between(0, 40)), palette: pick(PALETTES), landmark: pick(loc.landmarks),
    rating: Math.round(between(3.4, 4.9) * 10) / 10, reviews: Math.floor(between(3, 120)),
  };
}

// ---------------------------------------------------------------- commercial
const CT = {
  office: { base: 1500, names: ['Business Centre', 'Corporate Tower', 'Trade Centre', 'Chambers'] },
  coworking: { base: 1200, names: ['Cowork Hub', 'Workspace', 'Studio Desks', 'Collab'] },
  shop: { base: 350, names: ['Market', 'Arcade', 'Bazaar', 'Plaza'] },
  showroom: { base: 1800, names: ['Galleria', 'Showroom Complex', 'High Street'] },
  warehouse: { base: 6000, names: ['Logistics Park', 'Godown', 'Warehousing'] },
};
const MULT = { rent: { office: 1.3, coworking: 2.2, shop: 2.0, showroom: 1.7, warehouse: 0.5 }, buy: { office: 1.15, coworking: 1.2, shop: 1.7, showroom: 1.5, warehouse: 0.45 } };

function makeCommercial(i, mode) {
  const ctype = weighted(Object.keys(CT), mode === 'rent' ? [38, 14, 26, 10, 12] : [42, 0, 32, 14, 12]);
  const loc = ctype === 'warehouse' ? pick(localities.filter((l) => l.tier <= 2)) : ctype === 'office' || ctype === 'coworking' ? pick(localities.filter((l) => l.scores.it_hub >= 5)) : pick(localities);
  const sqft = Math.round(CT[ctype].base * between(0.4, 2.2) / 10) * 10;
  const floor = ['shop', 'showroom', 'warehouse'].includes(ctype) && rand() < 0.7 ? 0 : Math.floor(between(1, 16));
  const furnishing = ctype === 'coworking' ? 'full' : weighted(['unfurnished', 'semi', 'full'], [45, 35, 20]);
  const age = Math.round(between(0, 25) * 10) / 10;
  const parking = rand() < 0.5;
  const [lo, hi] = loc[mode];
  let rate = lo * Math.pow(hi / lo, between(0.15, 0.85)) * MULT[mode][ctype] * Math.pow(sqft / 1000, -0.06);
  rate *= [1, 1.08, 1.16][['unfurnished', 'semi', 'full'].indexOf(furnishing)];
  if (ctype === 'shop' || ctype === 'showroom') rate *= floor === 0 ? 1.2 : 0.75;
  rate *= 1 - Math.min(age * (mode === 'rent' ? 0.008 : 0.012), 0.3);
  rate *= weighted([0.8, 0.93, 1, 1.1, 1.3], [8, 20, 40, 22, 10]);
  const price = mode === 'rent' ? Math.round(rate * sqft / 500) * 500 : Math.round(rate * sqft / 50000) * 50000;
  const seats = ctype === 'coworking' ? Math.max(4, Math.round(sqft / 60)) : ctype === 'office' ? Math.round(sqft / 90) : null;
  const name = `${pick(['Sector', 'Diamond', 'Unique', 'Sky', 'Infinity', 'Chatterjee', 'Bose', 'Mukherjee', 'Eastern', 'Hooghly'])} ${pick(CT[ctype].names)}`;
  return {
    id: `C${mode === 'rent' ? 'R' : 'B'}${String(i).padStart(4, '0')}`, category: 'commercial', mode, ctype, source: 'sample',
    title: `${sqft.toLocaleString('en-IN')} sq.ft ${{ office: 'office space', coworking: 'co-working space', shop: 'shop', showroom: 'showroom', warehouse: 'warehouse' }[ctype]} in ${name}`,
    building: name, locality: loc.id, localityName: loc.name, zone: loc.zone,
    lat: loc.lat + between(-0.008, 0.008), lng: loc.lng + between(-0.008, 0.008),
    sqft, floor, total_floors: Math.max(floor, Math.floor(between(2, 20))), age, furnishing, parking, seats,
    amenities: ['security'].concat(rand() < 0.7 ? ['power_backup'] : [], rand() < 0.6 ? ['lift'] : [], parking ? ['parking'] : []),
    price, rate: Math.round(price / sqft), postedBy: weighted(['Owner', 'Agent', 'Builder'], [35, 50, 15]),
    verified: rand() < 0.5, postedDaysAgo: Math.floor(between(0, 45)), palette: pick(PALETTES), landmark: pick(loc.landmarks),
  };
}

const pgs = Array.from({ length: 110 }, (_, i) => makePG(i + 1));
const commercial = [...Array.from({ length: 100 }, (_, i) => makeCommercial(i + 1, 'rent')), ...Array.from({ length: 50 }, (_, i) => makeCommercial(i + 1, 'buy'))];

module.exports = { pgs, commercial, nearestCollege };
