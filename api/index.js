// Vercel Node.js Function: the whole Express app (pages + API).
// The AI runs as a sibling Python Function (api/ai_svc.py) at /ai-svc.
const { app, ensureReady } = require('../server/app');

// vercel.json rewrites every path to this function as /api/index?__p=<original path>.
// Restore the original URL so Express routes (/explore, /api/listings, …) match.
function restoreUrl(req) {
  const u = new URL(req.url, 'http://localhost');
  const p = u.searchParams.get('__p');
  if (p === null) return;
  u.searchParams.delete('__p');
  const qs = u.searchParams.toString();
  req.url = (p.startsWith('/') ? p : '/' + p) + (qs ? '?' + qs : '');
}

module.exports = async (req, res) => {
  restoreUrl(req);
  try { await ensureReady(); } catch (e) { console.error('[warm-up]', e); }
  return app(req, res);
};
