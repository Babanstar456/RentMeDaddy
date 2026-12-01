// Vercel Node.js Function: the whole Express app (pages + API).
// The AI runs as a sibling Python Function (api/ai_svc.py) at /ai-svc.
const { app, ensureReady } = require('../server/app');

// vercel.json rewrites every path to this function. Depending on how Vercel
// delivers it, the original path can arrive as ?rmdpath=, in the
// x-now-route-matches header, as /api/index/<path>, or unchanged.
// Normalise all of them so Express sees the real path.
function restoreUrl(req) {
  const before = req.url;
  const u = new URL(req.url, 'http://localhost');
  let path = u.pathname;
  const fromQuery = u.searchParams.get('rmdpath') ?? u.searchParams.get('__p');
  u.searchParams.delete('rmdpath');
  u.searchParams.delete('__p');
  const matches = req.headers['x-now-route-matches'];
  if (fromQuery !== null) {
    path = fromQuery;
  } else if (path === '/api/index' || path.startsWith('/api/index/')) {
    const m = matches ? new URLSearchParams(matches).get('1') : null;
    path = m !== null ? '/' + m : path.slice('/api/index'.length);
  }
  if (!path.startsWith('/')) path = '/' + path;
  const qs = u.searchParams.toString();
  req.url = path + (qs ? '?' + qs : '');
  res_debug.set(req, before);
}
const res_debug = new WeakMap();

module.exports = async (req, res) => {
  restoreUrl(req);
  if (process.env.RMD_DEBUG_ROUTING !== 'false') {
    res.setHeader('x-rmd-url-in', encodeURI(String(res_debug.get(req) || '')));
    res.setHeader('x-rmd-url-out', encodeURI(req.url));
  }
  try { await ensureReady(); } catch (e) { console.error('[warm-up]', e); }
  return app(req, res);
};
