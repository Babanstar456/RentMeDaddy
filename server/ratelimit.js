// Small fixed-window rate limiter keyed by client IP (+ user when signed in).
// In-memory, so on serverless it limits per instance: enough to stop casual
// abuse and runaway scripts; put a WAF or Upstash in front for hard limits.
const buckets = new Map();

function clientKey(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
  return ip || 'unknown';
}

function limit({ name, max, windowMs }) {
  return (req, res, next) => {
    const key = `${name}:${clientKey(req)}`;
    const now = Date.now();
    let b = buckets.get(key);
    if (!b || now > b.reset) { b = { count: 0, reset: now + windowMs }; buckets.set(key, b); }
    b.count += 1;
    res.setHeader('RateLimit-Limit', max);
    res.setHeader('RateLimit-Remaining', Math.max(0, max - b.count));
    if (b.count > max) {
      res.setHeader('Retry-After', Math.ceil((b.reset - now) / 1000));
      return res.status(429).json({ error: 'Too many requests. Please slow down and try again shortly.' });
    }
    next();
  };
}

// Sweep expired buckets so memory stays flat.
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (now > b.reset) buckets.delete(k); }, 60e3).unref();

const MIN = 60e3;
function mount(app) {
  app.use('/api/ai/', limit({ name: 'ai', max: 60, windowMs: MIN }));
  app.use('/api/auth/dev', limit({ name: 'devauth', max: 10, windowMs: 10 * MIN }));
  app.post('/api/leads', limit({ name: 'leads', max: 10, windowMs: 10 * MIN }));
  app.post('/api/me/alerts', limit({ name: 'alerts', max: 30, windowMs: 60 * MIN }));
  app.post('/api/localities/:id/reviews', limit({ name: 'reviews', max: 5, windowMs: 60 * MIN }));
  app.post('/api/owner/assist', limit({ name: 'assist', max: 20, windowMs: 10 * MIN }));
  app.post('/api/owner/leads/:id/reply', limit({ name: 'reply', max: 30, windowMs: 10 * MIN }));
  app.post('/api/owner/properties', limit({ name: 'post', max: 20, windowMs: 60 * MIN }));
}

module.exports = { mount, limit };
