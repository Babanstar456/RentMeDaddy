// Run with: npm test   (Node's built-in test runner, no extra dependencies)
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCriteria, matches, describe: describeAlert } = require('../server/filters');
const { commute, DESTINATIONS } = require('../server/insights');
const { limit } = require('../server/ratelimit');

const flat = { id: 'A1', category: 'residential', mode: 'rent', locality: 'salt-lake', zone: 'East', bhk: 2, price: 28000, sqft: 950,
  furnishing: 'semi', amenities: ['lift', 'parking'], postedBy: 'Owner', verified: true, lat: 22.58, lng: 88.415 };
const pg = { id: 'P1', category: 'pg', mode: 'rent', locality: 'jadavpur', zone: 'South', gender: 'girls', food: 'veg', forWhom: 'students',
  amenities: ['wifi'], lat: 22.4986, lng: 88.3712, rooms: [{ type: 'double', price: 7500, ac: false, attachedBath: true }, { type: 'single', price: 11000, ac: true, attachedBath: true }] };

test('residential filters match on mode, BHK, budget and locality', () => {
  assert.ok(matches(flat, parseCriteria({ mode: 'rent', bhk: '2', maxPrice: '30000', localities: 'salt-lake' })));
  assert.ok(!matches(flat, parseCriteria({ mode: 'buy' })));
  assert.ok(!matches(flat, parseCriteria({ maxPrice: '25000' })));
  assert.ok(!matches(flat, parseCriteria({ bhk: '3' })));
  assert.ok(matches(flat, parseCriteria({ amenities: 'lift', verified: 'true' })));
  assert.ok(!matches(flat, parseCriteria({ category: 'pg' })), 'category must match');
});

test('PG filters work room by room', () => {
  assert.ok(matches(pg, parseCriteria({ category: 'pg', gender: 'girls', maxPrice: '8000' })), 'double room fits 8k');
  assert.ok(!matches(pg, parseCriteria({ category: 'pg', occupancy: 'single', maxPrice: '8000' })), 'single room is 11k');
  assert.ok(matches(pg, parseCriteria({ category: 'pg', ac: 'true' })), 'the single room has AC');
  assert.ok(matches(pg, parseCriteria({ category: 'pg', college: 'ju', radiusKm: '2' })), 'next to JU');
  assert.ok(!matches(pg, parseCriteria({ category: 'pg', gender: 'boys' })));
});

test('AI verdict filter uses the verdict map', () => {
  const c = parseCriteria({ verdict: 'great deal' });
  assert.ok(matches(flat, c, { A1: { verdict: 'great deal' } }));
  assert.ok(!matches(flat, c, { A1: { verdict: 'overpriced' } }));
  assert.ok(!matches(flat, c, {}), 'no verdict yet → no match');
});

test('alerts get readable names', () => {
  const name = describeAlert(parseCriteria({ category: 'pg', gender: 'girls', localities: 'jadavpur', maxPrice: '9000' }), (id) => ({ jadavpur: 'Jadavpur' }[id]));
  assert.equal(name, 'Girls PG · Jadavpur · under ₹9,000');
});

test('commute estimates are plausible', () => {
  const ju = DESTINATIONS.find((d) => d.id === 'ju');
  const near = commute({ lat: 22.4995, lng: 88.372, locality: 'jadavpur' }, ju);
  assert.ok(near.km < 1 && near.walk != null, 'walkable to JU');
  const far = commute({ lat: 22.722, lng: 88.48, locality: 'barasat' }, DESTINATIONS.find((d) => d.id === 'park-street'));
  assert.ok(far.km > 20 && far.mins.cab > 60 && far.walk === null);
});

test('rate limiter returns 429 after the limit', () => {
  const mw = limit({ name: 't', max: 2, windowMs: 60000 });
  const req = { headers: { 'x-forwarded-for': '1.2.3.4' }, socket: {} };
  const codes = [];
  for (let i = 0; i < 3; i++) {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { codes.push(c); return { json() {} }; } };
    mw(req, res, () => codes.push(200));
  }
  assert.deepEqual(codes, [200, 200, 429]);
});
