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

// Firestore for the configured database. A database created in the console as
// "default" is not the special "(default)" one, so the id is configurable.
let fsInstance = null;
function firestore() {
  if (fsInstance) return fsInstance;
  const fb = admin();
  if (!fb) throw new Error('Firestore needs GOOGLE_SERVICE_ACCOUNT_B64.');
  const { getFirestore } = require('firebase-admin/firestore');
  const dbId = process.env.FIRESTORE_DATABASE_ID || '(default)';
  fsInstance = dbId === '(default)' ? getFirestore(fb.app()) : getFirestore(fb.app(), dbId);
  return fsInstance;
}

module.exports = { admin, firestore };
