// Free photo storage for owner listings (no Firebase Storage / Blaze plan needed).
// The browser shrinks each photo to ≤1600px JPEG before upload; the server keeps it
//   • in Firestore (collection "photos", stored as bytes) when FIRESTORE=true, or
//   • on local disk (data/photos/) when running locally without Firestore.
// Firestore's free tier holds 1 GB, i.e. several thousand listing photos.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');

const USE_FIRESTORE = String(process.env.FIRESTORE).toLowerCase() === 'true';
const DIR = path.join(__dirname, '..', 'data', 'photos');
const MAX_BYTES = 900 * 1024; // Firestore documents max out at 1 MiB
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const db = () => require('./firebase').firestore();

async function save(uid, mime, buf) {
  const id = crypto.randomBytes(9).toString('base64url');
  if (USE_FIRESTORE) {
    await db().collection('photos').doc(id).set({ uid, mime, data: buf, size: buf.length, createdAt: new Date().toISOString() });
  } else {
    if (process.env.VERCEL) throw new Error('Photo storage needs FIRESTORE=true on Vercel.');
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(path.join(DIR, `${id}.${TYPES[mime]}`), buf);
    fs.writeFileSync(path.join(DIR, `${id}.json`), JSON.stringify({ uid, mime }));
  }
  return id;
}

async function load(id) {
  if (!/^[\w-]{8,24}$/.test(id)) return null;
  if (USE_FIRESTORE) {
    const snap = await db().collection('photos').doc(id).get();
    if (!snap.exists) return null;
    const d = snap.data();
    return { mime: d.mime, buf: Buffer.from(d.data) };
  }
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(DIR, `${id}.json`), 'utf8'));
    return { mime: meta.mime, buf: fs.readFileSync(path.join(DIR, `${id}.${TYPES[meta.mime]}`)) };
  } catch { return null; }
}

function mount(app, { required, limit }) {
  app.post('/api/photos', limit({ name: 'photos', max: 40, windowMs: 60 * 60e3 }), required, express.json({ limit: '1.4mb' }), async (req, res) => {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body.data || ''));
    if (!m) return res.status(400).json({ error: 'Send a JPEG, PNG or WebP image.' });
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > MAX_BYTES) return res.status(413).json({ error: 'Photo too large after compression (max 900 KB).' });
    try {
      const id = await save(req.user.id, m[1], buf);
      res.json({ id, url: `/api/photos/${id}` });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  app.get('/api/photos/:id', async (req, res) => {
    try {
      const p = await load(req.params.id);
      if (!p) return res.status(404).end();
      res.set({ 'Content-Type': p.mime, 'Cache-Control': 'public, max-age=31536000, s-maxage=31536000, immutable' }).send(p.buf);
    } catch { res.status(500).end(); }
  });
}

module.exports = { mount };
