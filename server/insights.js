// Per-listing insights for renters: what drives the price (AI what-if), approximate
// commute times, and a negotiation message grounded in the fair price + comparables.
const ai = require('./aiClient');
const { byId, colleges } = require('./data');
const { haversine } = require('./filters');

// Common Kolkata destinations (offices, transit hubs) alongside the colleges list.
const PLACES = [
  { id: 'sector-v', name: 'Sector V (Salt Lake IT hub)', lat: 22.5726, lng: 88.4339, metro: true },
  { id: 'newtown-it', name: 'New Town IT parks (DLF, Ecospace)', lat: 22.5806, lng: 88.4636, metro: false },
  { id: 'park-street', name: 'Park Street', lat: 22.5530, lng: 88.3520, metro: true },
  { id: 'esplanade', name: 'Esplanade / Dharmatala', lat: 22.5646, lng: 88.3510, metro: true },
  { id: 'howrah-stn', name: 'Howrah Station', lat: 22.5839, lng: 88.3426, metro: true },
  { id: 'sealdah', name: 'Sealdah Station', lat: 22.5675, lng: 88.3700, metro: true },
  { id: 'airport', name: 'Kolkata Airport', lat: 22.6547, lng: 88.4467, metro: false },
  { id: 'camac', name: 'Camac Street / AJC Bose Road offices', lat: 22.5457, lng: 88.3545, metro: true },
];
const DESTINATIONS = [...PLACES, ...colleges.map((c) => ({ id: c.id, name: c.name, lat: c.lat, lng: c.lng, metro: (byId[c.locality]?.scores.metro || 0) >= 8 }))];

/** Rough door-to-door minutes. Kolkata peak-hour averages; clearly labelled as estimates in the UI. */
function commute(from, to) {
  const km = haversine(from, to) * 1.35; // road factor
  const fromMetro = (byId[from.locality]?.scores.metro || 0) >= 8;
  const mins = {
    cab: Math.round(8 + km / 20 * 60),
    bus: Math.round(15 + km / 13 * 60),
    metro: fromMetro && to.metro ? Math.round(18 + km / 30 * 60) : null,
  };
  return { km: Math.round(km * 10) / 10, mins, walk: km <= 1.5 ? Math.round(km / 4.5 * 60) : null };
}

function commutes(l, destId) {
  const list = destId ? DESTINATIONS.filter((d) => d.id === destId) : DESTINATIONS;
  return list.map((d) => ({ id: d.id, name: d.name, ...commute(l, d) })).sort((a, b) => a.km - b.km);
}

const money = (n) => (n >= 1e7 ? `₹${(n / 1e7).toFixed(2).replace(/\.?0+$/, '')} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(1).replace(/\.0$/, '')} L` : `₹${Math.round(n).toLocaleString('en-IN')}`);

function negotiation(l, verdict, comparables) {
  if (!verdict) return null;
  const cat = l.category || 'residential';
  const asking = cat === 'pg' ? Math.min(...l.rooms.map((r) => r.price)) : l.price;
  const unit = cat === 'pg' ? ' per bed' : l.mode === 'rent' ? ' a month' : '';
  const target = Math.min(asking, verdict.fair_price);
  const open = Math.round(Math.min(asking * 0.92, verdict.range[0] + (verdict.fair_price - verdict.range[0]) * 0.5) / (l.mode === 'buy' ? 10000 : 100)) * (l.mode === 'buy' ? 10000 : 100);
  const cheaper = comparables.filter((c) => (c.fromPrice ?? c.price) < asking).slice(0, 2);
  const lines = [
    `Hi, I'm interested in ${l.title}${l.localityName ? ` in ${l.localityName}` : ''}.`,
    verdict.delta_pct > 3
      ? `Comparable ${cat === 'pg' ? 'beds' : 'places'} nearby are going for ${money(verdict.range[0])}–${money(verdict.fair_price)}${unit}${cheaper.length ? `, for example ${cheaper.map((c) => `${money(c.fromPrice ?? c.price)} at ${c.building || c.localityName}`).join(' and ')}` : ''}.`
      : `The asking price looks fair for the area, and I'm ready to move quickly.`,
    verdict.delta_pct > 3 ? `Would you consider ${money(open)}${unit}? I can ${l.mode === 'buy' ? 'arrange the token amount this week' : 'pay the deposit and move in on your preferred date'}.` : `Could we close at ${money(target)}${unit} if I confirm this week?`,
  ];
  return { opening: open, target, message: lines.join(' ') };
}

function mount(app, { getListings, getVerdicts, fairnessInput, optional }) {
  app.get('/api/destinations', (_req, res) => res.json(DESTINATIONS.map(({ id, name }) => ({ id, name }))));

  app.get('/api/listings/:id/insights', optional, async (req, res) => {
    const all = getListings();
    const l = all.find((x) => x.id === req.params.id);
    if (!l) return res.status(404).json({ error: 'Listing not found' });
    const verdict = getVerdicts()[l.id] || null;
    let explain = null;
    try { explain = await ai.call('/explain', fairnessInput(l), 15000); } catch { /* AI offline: insights degrade gracefully */ }
    const cat = l.category || 'residential';
    const comparables = all.filter((x) => x.id !== l.id && (x.category || 'residential') === cat && x.mode === l.mode && x.locality === l.locality
      && (cat !== 'residential' || x.bhk === l.bhk) && (cat !== 'commercial' || x.ctype === l.ctype))
      .sort((a, b) => (a.fromPrice ?? a.price) - (b.fromPrice ?? b.price)).slice(0, 6);
    res.json({ explain, commutes: commutes(l, req.query.dest).slice(0, req.query.dest ? 1 : 6), negotiation: negotiation(l, verdict, comparables) });
  });
}

module.exports = { mount, commute, DESTINATIONS };
