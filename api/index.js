// Vercel Node.js Function: the whole Express app (pages + API). Path restoration
// and warm-up happen inside the app (server/app.js), so this works the same as
// Vercel's Express auto-detection of server/index.js.
module.exports = require('../server/app').app;
