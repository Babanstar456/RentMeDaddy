# RentMeDaddy

**Your budget, your Kolkata.** An AI-powered rent & buy finder for Kolkata. Tell it what you can spend and it shows which neighbourhoods fit, which listings are priced fairly, and which to walk away from.

Kolkata prices swing hugely by locality: rents from ~₹10/sq.ft/month in Barasat to ₹100+ in Alipore, and sale prices from ~₹3,000/sq.ft to ₹25,000+. RentMeDaddy turns that into a decision.

## Run it

```bash
npm install
npm start          # → http://localhost:3000
```

That's it. The Node server:
1. serves the website and API,
2. creates `ai/.venv` and installs Python packages on first run (needs Python 3.9+),
3. launches the Python AI service as a child process (models train in ~15s on first boot, then load from cache),
4. pulls live listings from MagicBricks if `APIFY_TOKEN` is set, otherwise uses built-in sample listings.

All configuration lives in **one `.env` file** at the repo root (gitignored, never committed). `npm run dev` restarts on file changes.

| Variable | Purpose |
|---|---|
| `PORT`, `AI_URL`, `AI_AUTOSTART` | web port, AI service URL, and whether Node launches Python |
| `APIFY_TOKEN`, `MB_ACTOR`, `MB_MAX_ITEMS`, `MB_REFRESH_HOURS`, `LISTINGS_SOURCE` | live MagicBricks listings (see below) |
| `MAPPLS_API_KEY` | Mappls (MapmyIndia) Web SDK static key for the map. Whitelist your domain in the Mappls console |
| `GOOGLE_CLOUD_PROJECT`, `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_B64` | Firebase Admin service account (base64 JSON): verifies sign-in tokens, Firestore, push |
| `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, `FIREBASE_APP_ID`, `FIREBASE_STORAGE_BUCKET`, `FIREBASE_MESSAGING_SENDER_ID` | Firebase web app config: email/Google sign-in, phone OTP, photo uploads |
| `FIRESTORE=true` | Store users, leads, alerts and price history in Firestore (required on Vercel) |
| `FIREBASE_VAPID_KEY` | Web push certificate key, which turns on push notifications |
| `ANTHROPIC_API_KEY`, `CLAUDE_MODEL` | Claude for search understanding, listing copy and lead replies (English/Bengali/Hinglish). Empty = rule-based |
| `RESEND_API_KEY`, `ALERT_EMAIL_FROM` | Email delivery for alerts and leads |
| `PUBLIC_SITE_URL` | Absolute links in emails, share links and SEO tags |
| `MB_PER_LOCALITY`, `MB_PER_LOCALITY_ITEMS` | One MagicBricks search per locality (wider coverage, ~$0.60/run at 10 items) |
| `RMD_DEBUG_ROUTING=true` | Adds routing debug headers on Vercel |
| `MB_INPUT_TEMPLATE` (optional) | exact actor input JSON for other MagicBricks actors; placeholders `{{url}}`, `{{mode}}`, `{{maxItems}}` |

## Pages

| Route | Page | Pagination |
|---|---|---|
| `/` | Home: AI ask (*"2 BHK near metro under 35k in south Kolkata"*), live listings ticker, chapter index | none |
| `/explore` | Price spectrum for 20 localities + Mappls map | none |
| `/match` | Budget match: localities ranked by affordability (60%) + your priorities (40%) | 5 per page |
| `/homes` | Live listings with filters and an AI verdict on each | server-side, 12/24/48 per page; filters and page live in the URL |
| `/listing/:id` | Listing detail, fair-price gauge, similar homes, link to MagicBricks | none |
| `/fair-price` | Estimator: P10–P90 range, EMI or income needed, nearby comparisons. Prefillable by URL | none |
| `/rent-vs-buy` | Gross rental yield per locality, sortable | 8 per page |

Each page is a fragment in `public/pages/`, wrapped by `server/pages.js` in the shared `public/layout.html` (nav, footer, sticky budget bar). Front-end JS is `public/js/core.js` (shared helpers, pager, cards) plus one script per page. Budget, size and priorities follow the visitor across pages through localStorage.

The design language is cinema-noir: ink, bone, crimson and gold, Bebas Neue with Instrument Serif italics, an oxblood film stage, and grain.

## What renters and owners get

- **AI fair-price verdict** on every listing, with **"Why this price?"**: what each feature (furnishing, floor, AC, meals…) adds to the price.
- **Price trends** per locality from real listings (snapshots recorded on every refresh; see `data/history/`).
- **Compare** up to 3 listings, **map view** on Homes / PG / Commercial, **commute estimates** to colleges and offices.
- **Negotiation helper**, **share on WhatsApp**, shortlist, recently viewed.
- **Alerts** for saved searches and price drops, in the app, by email (Resend) and as push notifications (FCM).
- **Owners:** post free with AI pricing and an AI-written listing (Claude, in English / Bengali / Hinglish), photo upload (Firebase Storage), phone-OTP verified badge, CRM with AI-scored leads and reply drafts.

## AI that learns from real prices

The price models start from simulated data built on the locality bands, then blend in real asking prices as they accumulate: once a group (rent, buy, commercial rent, commercial buy) has 60+ real listings in `data/history/snapshots.jsonl`, retraining weights them 3x. Retrain locally with `npm run train:ai` (or just start the server: it retrains when the data changes), then commit `ai/models/compact.npz` so Vercel serves the new model.

## Tests

```bash
npm test          # filters, alerts, commute estimates, rate limiting
npm run test:ai   # search parser, lead scoring, review summaries
```

## Firebase rules

`firebase/storage.rules` (owners upload photos only into their own folder, images ≤ 8 MB) and `firebase/firestore.rules` (no direct browser access; the server uses the Admin SDK). Paste them into the Firebase console, or deploy with `firebase deploy --only firestore:rules,storage`.

## Architecture

```
browser ──► Node/Express (server/) ──► Python FastAPI (ai/)
               │  listings, filters        │  quantile GBM price models (P10/P50/P90)
               │  AI verdict cache         │  budget→locality recommender
               │  spawns the AI service    │  natural-language query parser
               ▼
         MagicBricks via Apify (server/sources/magicbricks.js), cached to data/cache/
```

- **`data/localities.json`** is the single source of truth for 20 localities: rent and sale bands, coordinates and lifestyle scores. Edit it and the models retrain automatically on the next start.
- **`ai/model.py`** uses gradient-boosted quantile regressors on log(₹/sq.ft), with features for locality, BHK, area, furnishing, floor, age and amenities. Validation metrics are at `/api/health`.
- **`ai/nlp.py`** is a rule-based parser that handles Kolkata spellings (*Jadavpore, Bhowanipur, Saltlake, Sector V*), lakh/crore/k amounts, ranges, furnishing, amenities and lifestyle cues.

## Live data: MagicBricks Property Scraper (Apify)

Set in `.env`:

```
APIFY_TOKEN=apify_api_...
MB_ACTOR=memo23/magicbricks-property-scraper
MB_MAX_ITEMS=100          # per mode (rent + sale), pay-per-result on Apify
MB_REFRESH_HOURS=12
LISTINGS_SOURCE=auto      # auto | live | sample | both
```

The server scrapes Kolkata rent and sale listings in the background, maps each locality to the 20 tracked ones (by name aliases, then by GPS within 4 km), and caches the result to `data/cache/magicbricks.json`. Restarts within the refresh window reuse the cache and don't spend credits. Listings outside tracked localities, or missing price or area, are skipped. The count is shown at `/api/health`.

To use a different MagicBricks actor, set `MB_ACTOR`. If its input schema differs, also set `MB_INPUT_TEMPLATE`. The normalizer accepts the common field-name variants.

> Scraped data is subject to MagicBricks' terms of use. Check them before deploying this commercially.

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | server, AI model metrics, MagicBricks status |
| GET | `/api/localities` | localities + listing counts |
| GET | `/api/listings` | `mode, localities, zone, bhk, minPrice, maxPrice, furnishing, amenities, verdict, sort, page, pageSize` |
| GET | `/api/listings/:id` | listing + AI verdict + similar homes |
| POST | `/api/ai/parse` | `{ query }` |
| POST | `/api/ai/recommend` | `{ mode, budget, bhk, priorities: { metro: 1, schools: 1, … } }` |
| POST | `/api/ai/estimate` | `{ locality, mode, bhk, sqft, floor, total_floors, age, furnishing, amenities }` |
| POST | `/api/ai/search` | parse + recommend in one call |
| GET | `/api/ai/insights` | rent/sale rates and yield per locality |

## Notes

- Price bands are indicative market figures, cross-checked against live MagicBricks prices. They are model estimates, not valuations.
- Rent bands are **per sq.ft per month**. Kolkata residential rents are roughly ₹10–110/sq.ft/month; sale prices are roughly ₹3,000–26,000/sq.ft.
