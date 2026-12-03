// Authentication: Firebase Auth ID tokens (verified with firebase-admin using the
// service account from .env). Until the Firebase web config is filled in, a
// signed developer login is available outside production.
const crypto = require('crypto');
const { googleServiceAccount } = require('./config');
const store = require('./store');

const FB = {
  apiKey: process.env.FIREBASE_API_KEY || '',
  authDomain: process.env.FIREBASE_AUTH_DOMAIN || '',
  projectId: process.env.FIREBASE_PROJECT_ID || googleServiceAccount()?.project_id || '',
  appId: process.env.FIREBASE_APP_ID || '',
  storageBucket: process.env.FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || '',
};
const VAPID_KEY = process.env.FIREBASE_VAPID_KEY || '';
const firebaseEnabled = Boolean(FB.apiKey && FB.appId && googleServiceAccount());
const devLoginEnabled = !firebaseEnabled && process.env.NODE_ENV !== 'production';
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const adminAuth = firebaseEnabled ? require('./firebase').admin().auth() : null;

// ---- developer tokens: base64url(payload).hmac
function signDev(payload) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + 7 * 864e5 })).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `dev.${body}.${sig}`;
}
function verifyDev(token) {
  const [, body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expect = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  const p = JSON.parse(Buffer.from(body, 'base64url').toString());
  return p.exp > Date.now() ? p : null;
}

async function identify(req) {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) return null;
  const token = h.slice(7);
  try {
    if (token.startsWith('dev.')) {
      if (!devLoginEnabled) return null;
      const p = verifyDev(token);
      return p && { uid: p.uid, email: p.email, name: p.name, provider: 'dev' };
    }
    if (!adminAuth) return null;
    const d = await adminAuth.verifyIdToken(token);
    return { uid: d.uid, email: d.email || '', name: d.name || '', picture: d.picture || '', provider: d.firebase?.sign_in_provider, phoneNumber: d.phone_number || '', emailVerified: Boolean(d.email_verified) };
  } catch {
    return null;
  }
}

function upsertUser(id) {
  const existing = store.get('users', id.uid);
  if (existing) return existing;
  return store.insert('users', { id: id.uid, email: id.email, name: id.name || (id.email || '').split('@')[0], picture: id.picture || '', role: null, phone: '' });
}

async function optional(req, _res, next) {
  const id = await identify(req);
  req.user = id ? upsertUser(id) : null;
  if (req.user) {
    req.tokenPhone = id.phoneNumber || '';
    // Google sign-ins and confirmed emails count as verified (free, unlike SMS OTP).
    if (id.emailVerified && !req.user.emailVerified) req.user = store.update('users', req.user.id, { emailVerified: true });
  }
  next();
}
function required(req, res, next) {
  optional(req, res, () => (req.user ? next() : res.status(401).json({ error: 'Please sign in first.' })));
}
function ownerOnly(req, res, next) {
  required(req, res, () => (req.user.role === 'owner' ? next() : res.status(403).json({ error: 'This area is for property owners. Switch your account to Owner in Account settings.' })));
}

function mount(app) {
  app.get('/api/config', (_req, res) => res.json({
    auth: firebaseEnabled ? 'firebase' : devLoginEnabled ? 'dev' : 'none',
    firebase: firebaseEnabled ? FB : null,
    features: { push: Boolean(firebaseEnabled && VAPID_KEY), vapidKey: firebaseEnabled ? VAPID_KEY : '', storage: Boolean(firebaseEnabled && FB.storageBucket && process.env.FIREBASE_STORAGE_ENABLED === 'true'), photos: true, phone: Boolean(firebaseEnabled && process.env.PHONE_AUTH_ENABLED === 'true'), emailVerify: firebaseEnabled },
  }));

  // Firebase phone OTP: the client links a phone number to the account, then the
  // server trusts the phone_number claim inside the verified ID token.
  app.post('/api/me/verify-email', required, (req, res) => {
    if (!req.user.emailVerified) return res.status(400).json({ error: 'Email not verified yet. Click the link in the email we sent, then try again.' });
    res.json(req.user);
  });

  app.post('/api/me/verify-phone', required, (req, res) => {
    if (!req.tokenPhone) return res.status(400).json({ error: 'Phone not verified yet. Complete the OTP step first.' });
    res.json(store.update('users', req.user.id, { phone: req.tokenPhone, phoneVerified: true }));
  });

  app.post('/api/auth/dev', (req, res) => {
    if (!devLoginEnabled) return res.status(404).json({ error: 'Developer login is disabled.' });
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email.' });
    const uid = 'dev_' + crypto.createHash('sha1').update(email).digest('hex').slice(0, 16);
    const name = String(req.body.name || '').trim().slice(0, 60);
    const user = upsertUser({ uid, email, name });
    if (name && !user.name) store.update('users', uid, { name });
    res.json({ token: signDev({ uid, email, name: name || user.name }), user: store.get('users', uid) });
  });

  app.get('/api/me', required, (req, res) => res.json(req.user));
  app.patch('/api/me', required, (req, res) => {
    const patch = {};
    if (['finder', 'owner'].includes(req.body.role)) patch.role = req.body.role;
    if (typeof req.body.name === 'string') patch.name = req.body.name.trim().slice(0, 60);
    if (typeof req.body.phone === 'string') patch.phone = req.body.phone.replace(/[^\d+ ]/g, '').slice(0, 16);
    res.json(store.update('users', req.user.id, patch));
  });
}

module.exports = { mount, optional, required, ownerOnly, firebaseEnabled, devLoginEnabled };
