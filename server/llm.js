// Claude-powered language features (optional). Enabled when ANTHROPIC_API_KEY is set
// (or another credential the SDK resolves). Every caller has a rule-based fallback,
// so the site works the same without a key, just less fluently.
//
//   parseQuery()       messy search text → structured filters (structured outputs)
//   writeListing()     owner listing title + description, in English / Bengali / Hinglish
//   draftLeadReply()   owner's reply to an enquiry, in the chosen language
const { Anthropic } = require('@anthropic-ai/sdk');
const { zodOutputFormat } = require('@anthropic-ai/sdk/helpers/zod');
const { z } = require('zod');
const { localities, colleges } = require('./data');

const MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';
const enabled = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) && process.env.CLAUDE_ENABLED !== 'false';
const client = enabled ? new Anthropic({ timeout: 25000, maxRetries: 1 }) : null;

const LOC_IDS = localities.map((l) => l.id);
const COLLEGE_IDS = colleges.map((c) => c.id);

const ParseSchema = z.object({
  category: z.enum(['residential', 'pg', 'commercial']),
  mode: z.enum(['rent', 'buy']).nullable(),
  bhk: z.number().int().min(1).max(4).nullable(),
  budget_min: z.number().nullable(),
  budget_max: z.number().nullable(),
  sqft: z.number().nullable(),
  localities: z.array(z.enum(LOC_IDS)),
  zone: z.enum(['Central', 'South', 'East', 'North', 'South-West', 'West']).nullable(),
  furnishing: z.enum(['unfurnished', 'semi', 'full']).nullable(),
  amenities: z.array(z.enum(['lift', 'parking', 'security', 'power_backup', 'gym', 'pool'])),
  priorities: z.array(z.enum(['metro', 'schools', 'nightlife', 'greenery', 'it_hub', 'safety', 'hospitals'])),
  gender: z.enum(['boys', 'girls', 'coed']).nullable(),
  occupancy: z.enum(['single', 'double', 'triple', 'four']).nullable(),
  food: z.enum(['veg', 'nonveg', 'none']).nullable(),
  for: z.enum(['students', 'professionals']).nullable(),
  ac: z.boolean().nullable(),
  attached_bath: z.boolean().nullable(),
  college: z.enum(COLLEGE_IDS).nullable(),
  ctype: z.enum(['office', 'coworking', 'shop', 'showroom', 'warehouse']).nullable(),
  seats: z.number().int().nullable(),
  understood: z.array(z.string()).describe('3-8 short chips summarising what was understood, e.g. "2 BHK", "under ₹35,000", "near metro"'),
});

const PARSE_SYSTEM = `You turn a Kolkata home-search request into filters for RentMeDaddy.
Localities (use these ids only): ${localities.map((l) => `${l.id}=${l.name}`).join(', ')}.
Map nearby areas to the closest id (e.g. Gariahat→ballygunge, Kasba/Ruby→em-bypass, Sector V→salt-lake, Kestopur/Baguiati→rajarhat, Lake Town/Nagerbazar→dum-dum).
Colleges (ids): ${colleges.map((c) => `${c.id}=${c.name}`).join(', ')}.
Money: k=thousand, L/lakh/lac=100,000, cr/crore=10,000,000; output rupees. Rent budgets are per month; PG budgets are per bed per month.
category: "pg" for PG/hostel/paying guest/bed/sharing/co-living; "commercial" for office/shop/showroom/warehouse/godown/co-working/seats; else "residential".
If the user didn't say rent or buy, infer from the budget size (≥ ₹15 lakh means buy) or leave null.
Leave anything not mentioned as null or an empty list. Users may write in English, Bengali or Hinglish.`;

function refused(msg) { return msg.stop_reason === 'refusal' || msg.stop_reason === 'max_tokens'; }

async function parseQuery(query) {
  if (!enabled) return null;
  try {
    const msg = await client.messages.parse({
      model: MODEL, max_tokens: 4000, system: PARSE_SYSTEM,
      output_config: { effort: 'low', format: zodOutputFormat(ParseSchema) },
      messages: [{ role: 'user', content: String(query).slice(0, 500) }],
    });
    if (refused(msg) || !msg.parsed_output) return null;
    const p = msg.parsed_output;
    return { ...p, query, priorities: Object.fromEntries(p.priorities.map((k) => [k, 1])), source: 'claude' };
  } catch (e) {
    console.warn(`[claude] parse failed, using rules: ${e.message}`);
    return null;
  }
}

const LANG = { en: 'English', bn: 'Bengali (Bangla script)', hinglish: 'Hinglish (Hindi-English mix in Latin script)' };
const textOf = (msg) => msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();

const ListingSchema = z.object({ title: z.string().describe('Max 70 characters, specific, no ALL CAPS'), description: z.string().describe('90-160 words') });

async function writeListing(property, facts, lang = 'en') {
  if (!enabled) return null;
  try {
    const msg = await client.messages.parse({
      model: MODEL, max_tokens: 4000,
      system: `You write honest, specific property listings for RentMeDaddy, a Kolkata rentals site. Write in ${LANG[lang] || LANG.en}. Use only the facts given; never invent amenities, distances or prices. No exclamation marks, no clichés like "dream home". Mention the most useful concrete details first.`,
      output_config: { effort: 'medium', format: zodOutputFormat(ListingSchema) },
      messages: [{ role: 'user', content: `Listing facts (JSON):\n${JSON.stringify({ ...property, locality_facts: facts })}` }],
    });
    if (refused(msg) || !msg.parsed_output) return null;
    return msg.parsed_output;
  } catch (e) {
    console.warn(`[claude] listing writer failed: ${e.message}`);
    return null;
  }
}

async function draftLeadReply(lead, listing, lang = 'en') {
  if (!enabled) return null;
  try {
    const msg = await client.messages.create({
      model: MODEL, max_tokens: 2000,
      system: `You draft short WhatsApp-style replies from a Kolkata property owner to a prospective tenant or buyer. Write in ${LANG[lang] || LANG.en}. 2-4 sentences, warm and direct, no emojis. Address the enquiry type (booking, visit, callback or message) and propose a concrete next step. Never promise anything not in the listing facts.`,
      output_config: { effort: 'low' },
      messages: [{ role: 'user', content: `Enquiry: ${JSON.stringify({ name: lead.name, type: lead.type, message: lead.message, roomType: lead.roomType, visitAt: lead.visitAt, budget: lead.budget })}\nListing: ${JSON.stringify({ title: listing.title, price: listing.price, locality: listing.localityName, category: listing.category, mode: listing.mode })}` }],
    });
    if (refused(msg)) return null;
    return textOf(msg) || null;
  } catch (e) {
    console.warn(`[claude] reply draft failed: ${e.message}`);
    return null;
  }
}

module.exports = { enabled, MODEL, parseQuery, writeListing, draftLeadReply, ParseSchema, ListingSchema };
