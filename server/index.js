// Local / long-running server (npm start). Vercel uses api/index.js instead.
require('./config'); // loads .env
const aiProcess = require('./aiProcess');
const { app, PORT, warmVerdicts, onMagicbricksRefresh, auth, ai, magicbricks } = require('./app');

app.listen(PORT, async () => {
  console.log(`\n  RentMeDaddy → http://localhost:${PORT}   (auth: ${auth.firebaseEnabled ? 'Firebase' : auth.devLoginEnabled ? 'developer login, Firebase not configured' : 'disabled'})\n`);
  await aiProcess.start(ai.AI_URL);
  warmVerdicts();
  magicbricks.start(onMagicbricksRefresh);
});
