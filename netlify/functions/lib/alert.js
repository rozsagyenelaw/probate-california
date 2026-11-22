// Central failure alert for Netlify functions (W1-infra, item 11). Same contract as the Cloud Functions helper
// (myprobateca-portal functions/lib/alert.js): an ERROR entry with the marker MPCA_ALERT and field mpcaAlert=<kind>.
// Netlify logs are not watched, so the entry is ALSO written to Google Cloud Logging (log "netlify-functions",
// resource "global") with the service account in FIREBASE_SERVICE_ACCOUNT (needs roles/logging.logWriter).
// The alert policy "MyProbateCA email or text failed" then emails rozsagyenelaw1@gmail.com.
// Usage:  const { alertFailure } = require('./lib/alert');
//         await alertFailure('payment_failed', 'Webhook could not record a payment', { fn: 'stripe-webhook', error: err.message });
// Never throws. Never put passwords, tokens, card data, full emails or phone numbers in details.
const admin = require('firebase-admin');

const MARKER = 'MPCA_ALERT';
const PROJECT = 'probate-california';

let credential = null;
function getCredential() {
  if (credential) return credential;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) return null;
  credential = admin.credential.cert(JSON.parse(raw));
  return credential;
}

// The call to Google's log never holds a client's answer for long: after ALERT_TIMEOUT_MS the caller goes on. The line
// to Netlify's own log is written first in every case; a call cut off by the limit is noted there too.
const ALERT_TIMEOUT_MS = 2000;

async function writeToGoogle(text, kind, details, signal) {
  try {
    const cred = getCredential();
    if (!cred) return;
    const { access_token: token } = await cred.getAccessToken();
    if (signal.aborted) return;
    const res = await fetch('https://logging.googleapis.com/v2/entries:write', {
      method: 'POST',
      signal,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        logName: `projects/${PROJECT}/logs/netlify-functions`,
        resource: { type: 'global', labels: { project_id: PROJECT } },
        entries: [{ severity: 'ERROR', jsonPayload: { message: text, mpcaAlert: kind, source: 'netlify', site: process.env.SITE_NAME || null, ...details } }]
      })
    });
    if (!res.ok) console.error(`${MARKER} could not write to Cloud Logging: HTTP ${res.status}`);
  } catch (err) {
    if (!signal.aborted) console.error(`${MARKER} could not write to Cloud Logging: ${err.message}`);
  }
}

async function alertFailure(kind, message, details = {}) {
  const text = `${MARKER} ${kind}: ${message}`;
  console.error(JSON.stringify({ severity: 'ERROR', message: text, mpcaAlert: kind, ...details }));
  const ctl = new AbortController();
  let timer = null;
  const limit = new Promise((resolve) => { timer = setTimeout(() => { ctl.abort(); resolve('limit'); }, ALERT_TIMEOUT_MS); });
  try {
    const out = await Promise.race([writeToGoogle(text, kind, details, ctl.signal), limit]);
    if (out === 'limit') console.error(`${MARKER} could not write to Cloud Logging: no answer within ${ALERT_TIMEOUT_MS} ms`);
  } finally {
    clearTimeout(timer);
  }
}

// Pay step and add-on checkout (11/22/2026). alertFailure itself sends every time it is called. For failures a caller
// can set off again and again by pressing, this sends at most one alert per account, function and step in 10 minutes,
// so a second failure at another step of the same press is not hidden. The count is kept in memory, so it holds per
// running copy of the function (Netlify may run more than one copy).
// Callers with no account share the one key 'signed-out'. Returns true when the alert was sent.
const LIMIT_MS = 10 * 60 * 1000;
const lastSent = new Map();
async function alertFailureLimited(accountKey, kind, message, details = {}) {
  const key = `${accountKey || 'signed-out'}|${details.fn || ''}|${details.step || ''}`;
  const now = Date.now();
  const last = lastSent.get(key);
  if (last && now - last < LIMIT_MS) {
    console.error(`alert not repeated (one per account, function and step in 10 minutes): ${kind} ${details.fn || ''} ${details.step || ''}`);
    return false;
  }
  if (lastSent.size > 500) lastSent.clear();
  lastSent.set(key, now);
  await alertFailure(kind, message, details);
  return true;
}

// A fixed word for the kind of error, so that an alert never carries the error's own text (which can hold an email
// address or an amount). Never returns any part of err.message.
const STRIPE_KINDS = {
  StripeCardError: 'stripe_card', StripeInvalidRequestError: 'stripe_invalid_request', StripeAPIError: 'stripe_api',
  StripeAuthenticationError: 'stripe_authentication', StripePermissionError: 'stripe_permission',
  StripeRateLimitError: 'stripe_rate_limit', StripeConnectionError: 'stripe_connection', StripeIdempotencyError: 'stripe_idempotency'
};
function errorKind(err) {
  const t = err && typeof err.type === 'string' ? err.type : '';
  if (STRIPE_KINDS[t]) return STRIPE_KINDS[t];
  if (/^Stripe/.test(t)) return 'stripe_other';
  if (err && err.message === 'FIREBASE_SERVICE_ACCOUNT not set') return 'database_settings_missing';
  if (err && typeof err.code === 'number') return 'database';
  return 'other';
}

module.exports = { alertFailure, alertFailureLimited, errorKind, MARKER, LIMIT_MS, ALERT_TIMEOUT_MS, _resetAlertLimit: () => lastSent.clear() };
