// Multi-page routing: each page is a content fragment in public/pages/,
// wrapped in the shared public/layout.html (nav, footer, sticky bar).
const fs = require('fs');
const path = require('path');

const PUBLIC = path.join(__dirname, '..', 'public');
// Maps: Mappls (MapmyIndia) Web SDK v3. The static key is a browser key by
// design, so whitelist your domains for it in the Mappls console.
const mapplsScript = () => (process.env.MAPPLS_API_KEY
  ? `<script src="https://sdk.mappls.com/map/sdk/web?v=3.0&access_token=${encodeURIComponent(process.env.MAPPLS_API_KEY)}"></script>`
  : '<!-- MAPPLS_API_KEY not set: map disabled -->');

const PAGES = [
  { route: '/', page: 'home', title: 'RentMeDaddy · Kolkata homes by budget',
    description: 'Tell RentMeDaddy your budget and it tells you where in Kolkata you can live, with live listings and AI fair-price checks.' },
  { route: '/explore', page: 'explore', title: 'Explore Kolkata prices · RentMeDaddy', map: true,
    description: 'Rent and sale price bands for 20 Kolkata localities, on a spectrum and a map.' },
  { route: '/match', page: 'match', title: 'Budget match · RentMeDaddy',
    description: 'Rank Kolkata neighbourhoods by what your budget affords and what matters to you.' },
  { route: '/homes', page: 'homes', map: true, title: 'Homes for rent & sale in Kolkata · RentMeDaddy',
    description: 'Live Kolkata listings, each price-checked by AI.' },
  { route: '/compare', page: 'compare', title: 'Compare homes · RentMeDaddy', description: 'Compare Kolkata homes, PGs and offices side by side with AI price verdicts.' },
  { route: '/listing/:id', page: 'listing', map: true, title: 'Listing · RentMeDaddy',
    description: 'Listing details with an AI fair-price verdict.' },
  { route: '/fair-price', page: 'fair', title: 'Fair-price check · RentMeDaddy',
    description: 'Estimate a fair rent or sale price for any Kolkata home.' },
  { route: '/pg', page: 'pg', map: true, title: 'PG & hostels in Kolkata · RentMeDaddy',
    description: 'Boys, girls and co-living PGs near Kolkata colleges, with AI-checked bed prices, booking and alerts.' },
  { route: '/commercial', page: 'commercial', map: true, title: 'Offices, shops & co-working in Kolkata · RentMeDaddy',
    description: 'Commercial spaces to lease or buy in Kolkata, price-checked by AI.' },
  { route: '/login', page: 'login', title: 'Sign in · RentMeDaddy', description: 'Sign in to save alerts, shortlist homes and manage your listings.' },
  { route: '/post', page: 'post', title: 'Post property free · RentMeDaddy', description: 'List your flat, PG or commercial space free, with AI pricing and an AI-written description.' },
  { route: '/owner', page: 'owner', title: 'Owner CRM · RentMeDaddy', description: 'Manage listings, AI-scored leads and PG bookings.' },
  { route: '/account', page: 'account', title: 'My account · RentMeDaddy', description: 'Your alerts, notifications, shortlist and enquiries.' },
  { route: '/localities', page: 'localities', title: 'Kolkata localities: reviews & prices · RentMeDaddy', description: 'Resident ratings with AI summaries, prices and listings for every Kolkata locality.' },
  { route: '/locality/:id', page: 'locality', title: 'Locality · RentMeDaddy', description: 'Reviews, AI summary, prices and listings for this Kolkata locality.' },
  { route: '/tools', page: 'tools', title: 'EMI, loan eligibility & katha converter · RentMeDaddy', description: 'EMI and loan eligibility calculators, rent affordability and West Bengal land-unit converter.' },
  { route: '/rent-vs-buy', page: 'yield', title: 'Rent vs buy in Kolkata · RentMeDaddy',
    description: 'Gross rental yield for every Kolkata locality.' },
];

const read = (f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8');
const cache = new Map();
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SITE = (process.env.PUBLIC_SITE_URL || 'https://rentmedaddy.vercel.app').replace(/\/$/, '');

function template(p) {
  if (process.env.NODE_ENV === 'production' && cache.has(p.page)) return cache.get(p.page);
  const html = read('layout.html')
    .replace(/{{page}}/g, p.page)
    .replace('{{scripts}}', p.map ? mapplsScript() : '')
    .replace('{{content}}', read(`pages/${p.page}.html`));
  cache.set(p.page, html);
  return html;
}

// Per-request meta (title, description, social preview, structured data, crawlable summary).
function render(p, meta = {}) {
  const title = meta.title || p.title;
  const description = meta.description || p.description;
  const url = SITE + (meta.path || p.route);
  const head = [
    `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:site_name" content="RentMeDaddy" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(description)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    `<meta property="og:type" content="website" />`,
    meta.image ? `<meta property="og:image" content="${esc(meta.image.startsWith('/') ? SITE + meta.image : meta.image)}" />` : '',
    `<meta name="twitter:card" content="${meta.image ? 'summary_large_image' : 'summary'}" />`,
    meta.jsonld ? `<script type="application/ld+json">${JSON.stringify(meta.jsonld).replace(/</g, '\\u003c')}</script>` : '',
  ].filter(Boolean).join('\n  ');
  let html = template(p)
    .replace('{{title}}', esc(title))
    .replace('{{description}}', esc(description))
    .replace('{{head}}', head);
  if (meta.prerender && meta.prerenderInto) html = html.replace(meta.prerenderInto, meta.prerender);
  return html;
}

const money = (n, mode) => (mode === 'rent' ? `₹${Math.round(n).toLocaleString('en-IN')}` : n >= 1e7 ? `₹${(n / 1e7).toFixed(2).replace(/\.?0+$/, '')} Cr` : `₹${(n / 1e5).toFixed(1).replace(/\.0$/, '')} L`);

function listingMeta(l, req) {
  const cat = l.category || 'residential';
  const price = cat === 'pg' ? Math.min(...(l.rooms || [{ price: l.price }]).map((r) => r.price)) : l.price;
  const priceText = `${cat === 'pg' ? 'from ' : ''}${money(price, l.mode)}${cat === 'pg' ? '/bed' : l.mode === 'rent' ? '/month' : ''}`;
  const facts = cat === 'pg' ? `${l.gender === 'girls' ? 'Girls' : l.gender === 'boys' ? 'Boys' : 'Co-ed'} PG · ${(l.rooms || []).map((r) => r.type).join(', ')} sharing`
    : cat === 'commercial' ? `${l.sqft} sq.ft ${l.ctype}` : `${l.bhk} BHK · ${l.sqft} sq.ft · ${l.furnishing}`;
  const description = `${facts} in ${l.localityName}, Kolkata. ${priceText}.${l.ai ? ` AI verdict: ${l.ai.verdict}.` : ''} ${(l.description || '').slice(0, 120)}`.trim();
  return {
    path: req.path, image: l.image || undefined,
    title: `${l.title} · ${priceText} · RentMeDaddy`, description,
    jsonld: { '@context': 'https://schema.org', '@type': 'RealEstateListing', name: l.title, description, url: SITE + req.path,
      ...(l.image ? { image: l.image } : {}),
      offers: { '@type': 'Offer', price: Math.round(price), priceCurrency: 'INR', businessFunction: l.mode === 'buy' ? 'http://purl.org/goodrelations/v1#Sell' : 'http://purl.org/goodrelations/v1#LeaseOut' },
      contentLocation: { '@type': 'Place', name: `${l.localityName}, Kolkata`, geo: { '@type': 'GeoCoordinates', latitude: l.lat, longitude: l.lng } } },
    prerenderInto: '<div class="skeleton" style="height:60vh"></div>',
    prerender: `<div class="listing__ssr"><p class="eyebrow">${esc(l.localityName)} · Kolkata</p><h1>${esc(l.title)}</h1><p class="listing__price">${esc(priceText)}</p><p class="lede">${esc(facts)}. ${esc(l.description || '')}</p></div>`,
  };
}

function localityMeta(loc, req) {
  return {
    path: req.path,
    title: `${loc.name}, Kolkata: rent, prices & reviews · RentMeDaddy`,
    description: `${loc.tagline} Rent ₹${loc.rent[0]}–${loc.rent[1]}/sq.ft a month, buy ₹${loc.buy[0].toLocaleString('en-IN')}–${loc.buy[1].toLocaleString('en-IN')}/sq.ft. Resident reviews with an AI summary.`,
    jsonld: { '@context': 'https://schema.org', '@type': 'Place', name: `${loc.name}, Kolkata`, geo: { '@type': 'GeoCoordinates', latitude: loc.lat, longitude: loc.lng } },
  };
}

/** resolvers: { listing(id) → listing or null, locality(id) → locality or null } */
function mount(app, resolvers = {}) {
  for (const p of PAGES) {
    app.get(p.route, (req, res) => {
      let meta = {};
      try {
        if (p.page === 'listing' && resolvers.listing) { const l = resolvers.listing(req.params.id); if (l) meta = listingMeta(l, req); }
        if (p.page === 'locality' && resolvers.locality) { const loc = resolvers.locality(req.params.id); if (loc) meta = localityMeta(loc, req); }
      } catch (e) { console.warn('[pages] meta failed:', e.message); }
      res.type('html').send(render(p, meta));
    });
  }
}

module.exports = { mount };
