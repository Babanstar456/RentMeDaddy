// Vercel Node.js Function: the whole Express app (pages + API).
// The AI runs as a sibling Python Function (api/ai_svc.py) at /ai-svc.
const { app, ensureReady } = require('../server/app');

module.exports = async (req, res) => {
  try { await ensureReady(); } catch (e) { console.error('[warm-up]', e); }
  return app(req, res);
};
