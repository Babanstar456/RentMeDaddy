// Thin client for the Python AI service.
// Local: the Python service on :8000 (started by server/index.js).
// Vercel: the Python function in this same project, mounted at /ai-svc.
const vercelHost = process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? process.env.VERCEL_PROJECT_PRODUCTION_URL : process.env.VERCEL_URL;
// A localhost AI_URL copied from .env into Vercel would point at nothing, so ignore it there.
const isLocal = (u) => /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)(:|\/|$)/.test(u || '');
const AI_URL = process.env.VERCEL && vercelHost && (!process.env.AI_URL || isLocal(process.env.AI_URL))
  ? `https://${vercelHost}/ai-svc`
  : process.env.AI_URL || 'http://127.0.0.1:8000';
// Lets the Node function call the Python function through Vercel Deployment Protection.
const BYPASS = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;

class AiUnavailable extends Error {}

async function call(path, body, timeoutMs = 10000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(AI_URL + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(BYPASS ? { 'x-vercel-protection-bypass': BYPASS } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(typeof data.detail === 'string' ? data.detail : 'AI request rejected');
      err.status = res.status;
      err.detail = data.detail;
      throw err;
    }
    return data;
  } catch (e) {
    if (e.status) throw e;
    throw new AiUnavailable(`AI service unreachable at ${AI_URL} (${e.name === 'AbortError' ? 'timeout' : e.message})`);
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { call, AiUnavailable, AI_URL };
