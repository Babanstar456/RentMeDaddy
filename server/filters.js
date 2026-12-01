// One filter implementation shared by the listings API and the alerts engine,
// so "alert me for this search" matches exactly what the search page shows.
const { colleges } = require('./data');

const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : String(v).split(',')).map((s) => String(s).trim()).filter(Boolean);
const num = (v) => (v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const bool = (v) => v === true || v === 'true' || v === '1';

function haversine(a, b) {
  const r = (x) => (x * Math.PI) / 180;
  const d = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(d));
}

/** Normalise raw query/alert criteria into a typed object. */
function parseCriteria(q = {}) {
  const category = ['pg', 'commercial'].includes(q.category) ? q.category : 'residential';
  return {
    category,
    mode: category === 'pg' ? 'rent' : q.mode === 'buy' ? 'buy' : 'rent',
    localities: list(q.localities), zone: q.zone || '',
    bhk: list(q.bhk).map(Number), amenities: list(q.amenities), verdict: list(q.verdict),
    minPrice: num(q.minPrice), maxPrice: num(q.maxPrice), minSqft: num(q.minSqft), maxSqft: num(q.maxSqft),
    furnishing: q.furnishing || '', postedBy: list(q.postedBy).map((s) => s.toLowerCase()), verified: bool(q.verified),
    // PG
    gender: q.gender || '', occupancy: list(q.occupancy), food: q.food || '', forWhom: q.forWhom || '',
    ac: bool(q.ac), attachedBath: bool(q.attachedBath), college: q.college || '', radiusKm: num(q.radiusKm) || 3,
    // commercial
    ctype: list(q.ctype), minSeats: num(q.minSeats),
  };
}

function pgRooms(l, c) {
  return (l.rooms || []).filter((r) =>
    (!c.occupancy.length || c.occupancy.includes(r.type)) && (!c.ac || r.ac) && (!c.attachedBath || r.attachedBath) &&
    (c.maxPrice === null || r.price <= c.maxPrice) && (c.minPrice === null || r.price >= c.minPrice));
}

/** Does one listing satisfy the criteria? verdicts: id → AI verdict. */
function matches(l, c, verdicts = {}) {
  if ((l.category || 'residential') !== c.category) return false;
  if (l.mode !== c.mode) return false;
  if (c.localities.length && !c.localities.includes(l.locality)) return false;
  if (c.zone && l.zone !== c.zone) return false;
  if (c.verdict.length && !(verdicts[l.id] && c.verdict.includes(verdicts[l.id].verdict))) return false;
  if (c.postedBy.length && !c.postedBy.includes(String(l.postedBy).toLowerCase())) return false;
  if (c.verified && !l.verified) return false;
  if (!c.amenities.every((a) => (l.amenities || []).includes(a))) return false;

  if (c.category === 'pg') {
    if (c.gender && l.gender !== c.gender) return false;
    if (c.food && (c.food === 'any' ? l.food === 'none' : l.food !== c.food)) return false;
    if (c.forWhom && l.forWhom !== 'both' && l.forWhom !== c.forWhom) return false;
    if (c.college) {
      const col = colleges.find((x) => x.id === c.college);
      if (col && haversine(l, col) > c.radiusKm) return false;
    }
    return pgRooms(l, c).length > 0;
  }

  if (c.minPrice !== null && l.price < c.minPrice) return false;
  if (c.maxPrice !== null && l.price > c.maxPrice) return false;
  if (c.minSqft !== null && l.sqft < c.minSqft) return false;
  if (c.maxSqft !== null && l.sqft > c.maxSqft) return false;
  if (c.furnishing && l.furnishing !== c.furnishing) return false;
  if (c.category === 'commercial') {
    if (c.ctype.length && !c.ctype.includes(l.ctype)) return false;
    if (c.minSeats !== null && (l.seats || 0) < c.minSeats) return false;
    return true;
  }
  if (c.bhk.length && !(c.bhk.includes(l.bhk) || (c.bhk.includes(4) && l.bhk >= 4))) return false;
  return true;
}

/** Human label for an alert, e.g. "Girls PG · Jadavpur · under ₹8,000". */
function describe(c, localityName = (id) => id) {
  const money = (n) => (n >= 1e7 ? `₹${(n / 1e7).toFixed(2).replace(/\.?0+$/, '')} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(1).replace(/\.0$/, '')} L` : `₹${Math.round(n).toLocaleString('en-IN')}`);
  const parts = [];
  if (c.category === 'pg') parts.push(`${c.gender ? { boys: 'Boys', girls: 'Girls', coed: 'Co-ed' }[c.gender] + ' ' : ''}PG`);
  else if (c.category === 'commercial') parts.push(`${c.ctype.length ? c.ctype.join('/') : 'Commercial'} to ${c.mode}`);
  else parts.push(`${c.bhk.length ? c.bhk.join('/') + ' BHK' : 'Homes'} to ${c.mode}`);
  if (c.localities.length) parts.push(c.localities.map(localityName).join(', '));
  if (c.college) parts.push(`near ${(colleges.find((x) => x.id === c.college) || {}).name || c.college}`);
  if (c.maxPrice) parts.push(`under ${money(c.maxPrice)}`);
  if (c.occupancy.length) parts.push(c.occupancy.join('/') + ' sharing');
  return parts.join(' · ');
}

module.exports = { parseCriteria, matches, pgRooms, describe, haversine };
