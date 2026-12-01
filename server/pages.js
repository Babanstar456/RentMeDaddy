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
  { route: '/homes', page: 'homes', title: 'Homes for rent & sale in Kolkata · RentMeDaddy',
    description: 'Live Kolkata listings, each price-checked by AI.' },
  { route: '/listing/:id', page: 'listing', title: 'Listing · RentMeDaddy',
    description: 'Listing details with an AI fair-price verdict.' },
  { route: '/fair-price', page: 'fair', title: 'Fair-price check · RentMeDaddy',
    description: 'Estimate a fair rent or sale price for any Kolkata home.' },
  { route: '/rent-vs-buy', page: 'yield', title: 'Rent vs buy in Kolkata · RentMeDaddy',
    description: 'Gross rental yield for every Kolkata locality.' },
];

const read = (f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8');
const cache = new Map();

function render(p) {
  if (process.env.NODE_ENV === 'production' && cache.has(p.page)) return cache.get(p.page);
  const html = read('layout.html')
    .replace('{{title}}', p.title)
    .replace('{{description}}', p.description)
    .replace(/{{page}}/g, p.page)
    .replace('{{head}}', '')
    .replace('{{scripts}}', p.map ? mapplsScript() : '')
    .replace('{{content}}', read(`pages/${p.page}.html`));
  cache.set(p.page, html);
  return html;
}

function mount(app) {
  for (const p of PAGES) app.get(p.route, (_req, res) => res.type('html').send(render(p)));
}

module.exports = { mount };
