// Read-only status check of the Firebase project using the service account in .env.
const path = require('path');
try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch { /* use real env */ }
if (!process.env.GOOGLE_SERVICE_ACCOUNT_B64) { console.log('GOOGLE_SERVICE_ACCOUNT_B64 is not set in .env'); process.exit(1); }
const crypto = require('crypto');
const sa = JSON.parse(Buffer.from(process.env.GOOGLE_SERVICE_ACCOUNT_B64, 'base64').toString());
const b64u = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');

async function token() {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = b64u({ alg: 'RS256', typ: 'JWT' }) + '.' + b64u({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/firebase', aud: sa.token_uri, iat: now, exp: now + 3600 });
  const sig = crypto.sign('RSA-SHA256', Buffer.from(unsigned), sa.private_key).toString('base64url');
  const r = await fetch(sa.token_uri, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + sig }) });
  return (await r.json()).access_token;
}

(async () => {
  const H = { Authorization: 'Bearer ' + (await token()) };
  const get = async (u) => { const r = await fetch(u, { headers: H }); return [r.status, await r.json().catch(() => ({}))]; };
  const P = sa.project_id;
  const msg = (j) => (j.error ? j.error.message.split('. ')[0] : '');

  let [s, j] = await get(`https://firebase.googleapis.com/v1beta1/projects/${P}`);
  console.log('Firebase project      :', s, j.displayName || msg(j));
  [s, j] = await get(`https://firebase.googleapis.com/v1beta1/projects/${P}/webApps`);
  console.log('Web apps              :', s, JSON.stringify((j.apps || []).map((a) => [a.displayName, a.appId])) || msg(j), msg(j));
  if (j.apps && j.apps.length) {
    const [s2, c] = await get(`https://firebase.googleapis.com/v1beta1/projects/${P}/webApps/${j.apps[0].appId}/config`);
    console.log('Web config            :', s2, c.apiKey ? `apiKey present, authDomain=${c.authDomain}` : msg(c));
  }
  [s, j] = await get(`https://identitytoolkit.googleapis.com/admin/v2/projects/${P}/config`);
  console.log('Auth config           :', s, s === 200 ? JSON.stringify({ email: j.signIn && j.signIn.email, domains: j.authorizedDomains }) : msg(j));
  [s, j] = await get(`https://identitytoolkit.googleapis.com/admin/v2/projects/${P}/defaultSupportedIdpConfigs`);
  console.log('Sign-in providers     :', s, s === 200 ? JSON.stringify((j.defaultSupportedIdpConfigs || []).map((x) => [x.name.split('/').pop(), x.enabled])) : msg(j));
  [s, j] = await get(`https://firestore.googleapis.com/v1/projects/${P}/databases`);
  console.log('Firestore databases   :', s, s === 200 ? JSON.stringify((j.databases || []).map((d) => [d.name.split('/').pop(), d.locationId])) : msg(j));
})().catch((e) => console.log('ERR', e.message));
