// Central config: everything comes from the single .env file at the repo root.
const path = require('path');

try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch { /* .env is optional */ }

let cachedSA;
/**
 * Google Cloud service-account credentials, decoded from GOOGLE_SERVICE_ACCOUNT_B64.
 * Returns null when not configured. Pass the result as `credentials` to any
 * @google-cloud/* client, e.g. new Storage({ credentials: googleServiceAccount() }).
 */
function googleServiceAccount() {
  if (cachedSA !== undefined) return cachedSA;
  const b64 = process.env.GOOGLE_SERVICE_ACCOUNT_B64;
  if (!b64) return (cachedSA = null);
  try {
    cachedSA = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
  } catch (e) {
    console.warn(`[config] GOOGLE_SERVICE_ACCOUNT_B64 is not valid base64 JSON: ${e.message}`);
    cachedSA = null;
  }
  return cachedSA;
}

module.exports = { googleServiceAccount };
