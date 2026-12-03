// Local / long-running server (npm start). Vercel uses api/index.js instead.
require('./config'); // loads .env
const aiProcess = require('./aiProcess');
const { app, PORT, warmVerdicts, onMagicbricksRefresh, auth, ai, magicbricks } = require('./app');

if (process.env.VERCEL) {
  // On Vercel, Express is invoked per request; no background timers, child processes
  // or scrapes here. Warm-up runs per request (server/app.js), and the daily
  // Vercel Cron (/api/cron/refresh) is the only thing that starts MagicBricks scrapes.
  module.exports = app;
} else app.listen(PORT, async () => {
  console.log(`\n  RentMeDaddy → http://localhost:${PORT}   (auth: ${auth.firebaseEnabled ? 'Firebase' : auth.devLoginEnabled ? 'developer login, Firebase not configured' : 'disabled'})\n`);
  await aiProcess.start(ai.AI_URL);
  warmVerdicts();
  require('./history').record(magicbricks.getLive()).then((n) => n && console.log(`[history] ${n} price snapshots recorded`)).catch(() => {});
  magicbricks.start(onMagicbricksRefresh);
});
