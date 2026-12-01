// Single firebase-admin app, initialised from the service account in .env.
const { googleServiceAccount } = require('./config');

let app = null;
function admin() {
  if (app) return require('firebase-admin');
  const sa = googleServiceAccount();
  if (!sa) return null;
  const fb = require('firebase-admin');
  app = fb.apps.length ? fb.app() : fb.initializeApp({ credential: fb.credential.cert(sa), projectId: process.env.FIREBASE_PROJECT_ID || sa.project_id });
  return fb;
}

module.exports = { admin };
