// Delivers in-app notifications to other channels:
//   • email via Resend         (RESEND_API_KEY + ALERT_EMAIL_FROM)
//   • web/phone push via FCM   (Firebase configured + the user's device tokens)
// Users choose channels in Account → Profile (user.notify = { email, push }).
const store = require('./store');

const RESEND_KEY = process.env.RESEND_API_KEY || '';
const FROM = process.env.ALERT_EMAIL_FROM || 'RentMeDaddy <onboarding@resend.dev>';
const SITE = (process.env.PUBLIC_SITE_URL || 'https://rentmedaddy.vercel.app').replace(/\/$/, '');

// Free alternative to Resend: any SMTP account, e.g. Gmail with an app password
// (SMTP_HOST=smtp.gmail.com, SMTP_PORT=465, SMTP_USER=you@gmail.com, SMTP_PASS=<16-char app password>).
const SMTP = process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS;
let transport = null;
function smtp() {
  if (!transport) {
    const port = Number(process.env.SMTP_PORT) || 465;
    transport = require('nodemailer').createTransport({ host: process.env.SMTP_HOST, port, secure: port === 465, auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } });
  }
  return transport;
}

const channels = () => ({ email: Boolean(RESEND_KEY || SMTP), push: Boolean(require('./auth').firebaseEnabled && process.env.FIREBASE_VAPID_KEY) });
const prefs = (u) => ({ email: u.notify?.email !== false, push: u.notify?.push !== false });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function sendEmail(u, n) {
  const link = SITE + (n.link || '/account?tab=notifications');
  const html = `<div style="font-family:Inter,Arial,sans-serif;background:#07070a;color:#f4f1ec;padding:28px">
    <p style="font:700 11px Arial;letter-spacing:.2em;text-transform:uppercase;color:#ff3d5a;margin:0 0 12px">RentMeDaddy</p>
    <h1 style="font:600 20px Georgia,serif;margin:0 0 10px">${esc(n.title)}</h1>
    <p style="color:#cfccd3;line-height:1.6;white-space:pre-line;margin:0 0 20px">${esc(n.body || '')}</p>
    <a href="${esc(link)}" style="display:inline-block;background:#e5132b;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600">Open in RentMeDaddy</a>
    <p style="color:#6d6c75;font-size:12px;margin-top:26px">You're getting this because of your alerts or listings on RentMeDaddy. Turn off email in Account → Profile.</p></div>`;
  if (!RESEND_KEY && SMTP) {
    await smtp().sendMail({ from: process.env.ALERT_EMAIL_FROM || `RentMeDaddy <${process.env.SMTP_USER}>`, to: u.email, subject: n.title, html, text: `${n.title}\n\n${n.body || ''}\n\n${link}` });
    return;
  }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [u.email], subject: n.title, html, text: `${n.title}\n\n${n.body || ''}\n\n${link}` }),
  });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 160)}`);
}

async function sendPush(u, n) {
  const tokens = (u.pushTokens || []).slice(0, 10);
  if (!tokens.length) return;
  const fb = require('./firebase').admin();
  const res = await fb.messaging().sendEachForMulticast({
    tokens,
    notification: { title: n.title, body: (n.body || '').split('\n')[0].slice(0, 180) },
    webpush: { fcmOptions: { link: SITE + (n.link || '/account?tab=notifications') } },
  });
  // Forget tokens the browser has revoked.
  const dead = res.responses.map((r, i) => (!r.success && /registration-token-not-registered|invalid-argument/.test(r.error?.code || '') ? tokens[i] : null)).filter(Boolean);
  if (dead.length) store.update('users', u.id, { pushTokens: tokens.filter((t) => !dead.includes(t)) });
}

/** Fire-and-forget delivery for a stored notification. */
function deliver(n) {
  const u = store.get('users', n.uid);
  if (!u) return;
  const ch = channels(), p = prefs(u);
  if (ch.email && p.email && u.email) sendEmail(u, n).catch((e) => console.warn(`[notify] email: ${e.message}`));
  if (ch.push && p.push) sendPush(u, n).catch((e) => console.warn(`[notify] push: ${e.message}`));
}

function mount(app, { required }) {
  app.post('/api/me/push-token', required, (req, res) => {
    const token = String(req.body.token || '').slice(0, 4096);
    if (!token) return res.status(400).json({ error: 'Missing token' });
    const tokens = [token, ...(req.user.pushTokens || []).filter((t) => t !== token)].slice(0, 5);
    store.update('users', req.user.id, { pushTokens: tokens });
    res.json({ ok: true, devices: tokens.length });
  });
  app.patch('/api/me/notify', required, (req, res) => {
    const notify = { email: req.body.email !== false, push: req.body.push !== false };
    store.update('users', req.user.id, { notify });
    res.json({ notify, available: channels() });
  });
  app.get('/api/me/notify', required, (req, res) => res.json({ notify: prefs(req.user), available: channels() }));
}

module.exports = { deliver, mount, channels };
