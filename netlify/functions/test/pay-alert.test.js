// Office alerts for server failures of the pay step and the add-on checkout (11/22/2026, list B6 row OTH-102).
// node --test netlify/functions/test/pay-alert.test.js
// Cut off from live: no network, no emulator, no credentials. The packages 'stripe' and 'firebase-admin' and the
// database helpers are replaced by stand-ins below; fetch (the alert's call to Google's log) and console.error (its
// Netlify log line) are caught. Any fetch to another address fails the test.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const path = require('path');

// An empty environment: demo project, emulator hosts on a port nothing listens on, no real credentials.
for (const k of Object.keys(process.env)) if (/^(FIREBASE|GOOGLE|GCLOUD|STRIPE|GMAIL|NETLIFY|URL$|SITE_NAME$)/.test(k)) delete process.env[k];
process.env.GCLOUD_PROJECT = 'demo-pay-alert';
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:9';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9';
process.env.STRIPE_SECRET_KEY = 'sk_test_fake_not_a_key';
process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({ project_id: 'demo-pay-alert', client_email: 'fake@demo-pay-alert.invalid', private_key: 'fake' });

// ---- stand-ins ----
const S = {}; // what the next call should do
function reset() {
  Object.assign(S, { caller: { uid: 'u1', email: 'client.one@example.com' }, fail: {}, paidCase: null, promoRows: [], stripePromo: [], stripeCreateError: null, stripePromoError: null,
    caseDocs: {}, payments: [], users: {}, unpaid: [], stripeCreates: 0, feeAgreement: false });
  require('../lib/alert')._resetAlertLimit();
  caught.fetches.length = 0; caught.lines.length = 0; caught.otherFetch.length = 0;
}
const dbErr = (what) => { const e = new Error(`14 UNAVAILABLE: ${what} for client.one@example.com amount $3,995.00`); e.code = 14; return e; };
const fakeDb = {
  collection(name) {
    const q = {
      where() { return q; }, limit() { return q; },
      async get() {
        if (S.fail[name + '.query']) throw dbErr(name + ' query');
        if (name === 'promoCodes') return { empty: !S.promoRows.length, docs: S.promoRows.map(d => ({ data: () => d })) };
        if (name === 'payments') return { docs: S.payments.map(d => ({ data: () => d })) };
        if (name === 'cases') return { docs: S.unpaid.map(d => ({ data: () => d, ref: { id: d.id, async set() { if (S.fail['cases.write']) throw dbErr('case write'); } } })) };
        return { empty: true, docs: [] };
      },
      doc(id) {
        const rid = id || 'newCase123';
        return { id: rid,
          async get() { if (S.fail[name + '.read']) throw dbErr(name + ' read'); const d = (name === 'cases' ? S.caseDocs : name === 'users' ? S.users : {})[rid]; return { exists: !!d, data: () => d }; },
          async set() { if (S.fail[name + '.write']) throw dbErr(name + ' write'); } };
      }
    };
    return q;
  }
};
const stripeErr = (type, extra = {}) => Object.assign(new Error(`Stripe said no to jane.doe@example.com for $3,995.00`), { type }, extra);
const fakeStripe = {
  promotionCodes: { async list() { if (S.stripePromoError) throw S.stripePromoError; return { data: S.stripePromo }; } },
  checkout: { sessions: { async create() { S.stripeCreates++; if (S.stripeCreateError) throw S.stripeCreateError; return { id: 'cs_test_fake_0001', url: 'https://checkout.stripe.com/c/pay/cs_test_fake_0001' }; } } }
};
const fakeAdmin = { apps: [{}], credential: { cert: () => ({ getAccessToken: async () => ({ access_token: 'fake-token-for-test' }) }) }, firestore: Object.assign(() => fakeDb, { FieldValue: { serverTimestamp: () => 'TS' } }), auth: () => ({}) };
const lib = (n) => path.join(__dirname, '..', 'lib', n + '.js');
const standIns = {
  [lib('firebaseAdmin')]: { admin: fakeAdmin, getDb: () => { if (S.fail.getDb) throw new Error('FIREBASE_SERVICE_ACCOUNT not set'); return fakeDb; }, verifyCaller: async () => S.caller,
    corsHeaders: () => ({ 'Content-Type': 'application/json' }) },
  [lib('business')]: { defaults: require('../lib/businessDefaults'), getBusinessSettings: async () => { if (S.fail.settings) throw dbErr('settings read'); const d = require('../lib/businessDefaults'); return S.feeAgreement ? { ...d, feeAgreementEnabled: true } : d; } },
  [lib('intakeCase')]: { findPaidCase: async () => { if (S.fail.findPaid) throw dbErr('paid case search'); return S.paidCase; }, attachIntake: async (db, found) => { if (S.fail.attach) throw dbErr('attach'); return found.id; },
    pickIntake: (f) => ({ decedent: (f && f.decedent) || {}, willExists: false }) },
  [lib('recordPayment')]: { recordIncluded: async () => { if (S.fail.recordIncluded) throw dbErr('record included'); return { id: 'pay_included_1' }; } },
  [lib('paymentEmails')]: { queueShortNoticeIncludedAlert: async () => { if (S.fail.shortNotice) throw dbErr('queue'); } }
};
const realLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === 'stripe') return () => fakeStripe;
  if (request === 'firebase-admin') return fakeAdmin;
  let file = null; try { file = Module._resolveFilename(request, parent); } catch { /* not a file */ }
  if (file && standIns[file]) return standIns[file];
  return realLoad.call(this, request, parent, ...rest);
};

// ---- catching the alert ----
const caught = { fetches: [], lines: [], otherFetch: [] };
global.fetch = async (url, opts) => {
  if (String(url) === 'https://logging.googleapis.com/v2/entries:write') { caught.fetches.push(JSON.parse(opts.body)); return { ok: true, status: 200 }; }
  caught.otherFetch.push(String(url)); throw new Error('test: a call to another address was tried');
};
const realError = console.error; const realWarn = console.warn; const realLog = console.log;
console.error = (...a) => { caught.lines.push(a.map(String).join(' ')); };
console.warn = () => {}; console.log = () => {};

const submit = require('../submit-intake').handler;
const checkout = require('../create-checkout-session').handler;
const { alertFailureLimited, errorKind, LIMIT_MS } = require('../lib/alert');
const ev = (body, method = 'POST') => ({ httpMethod: method, headers: { authorization: 'Bearer x' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const alerts = () => caught.fetches.map(f => f.entries[0].jsonPayload);
const alertLines = () => caught.lines.filter(l => l.includes('MPCA_ALERT') && l.startsWith('{'));
const ALLOWED = ['severity', 'message', 'mpcaAlert', 'source', 'site', 'fn', 'step', 'errorKind', 'caseId', 'uid'];
function checkShape(a) {
  for (const k of Object.keys(a)) assert.ok(ALLOWED.includes(k), 'unexpected field in alert: ' + k);
  const text = JSON.stringify(a);
  assert.doesNotMatch(text, /@/, 'an address reached the alert'); assert.doesNotMatch(text, /\$|3,995|3995/, 'an amount reached the alert');
}
async function one(handler, body, want) {
  const res = await handler(ev(body));
  assert.strictEqual(res.statusCode, want.status, 'status ' + res.body);
  assert.strictEqual(alerts().length, want.alerts, 'alerts to Google: ' + JSON.stringify(alerts()));
  assert.strictEqual(alertLines().length, want.alerts, 'alert lines to Netlify log');
  assert.deepStrictEqual(caught.otherFetch, []);
  if (want.alerts) { const a = alerts()[0]; checkShape(a); checkShape(JSON.parse(alertLines()[0]));
    assert.strictEqual(a.fn, want.fn); assert.strictEqual(a.step, want.step); assert.strictEqual(a.errorKind, want.kind);
    if ('caseId' in want) assert.strictEqual(a.caseId, want.caseId); if ('uid' in want) assert.strictEqual(a.uid, want.uid); }
  return res;
}
const intakeBody = (extra = {}) => ({ formData: { decedent: { firstName: 'Eleanor', lastName: 'Ellison' } }, selection: { probateType: 'full', estateRange: 'up-to-1m', paymentPlan: 'full', ...extra }, source: 'portal-intake' });
const SI = 'submit-intake', CC = 'create-checkout-session';

// ---------------- submit-intake: each server failure path alerts once ----------------
const siFailures = [
  ['settings cannot be read', () => { S.fail.settings = 1; }, {}, { step: 'settings', kind: 'database', caseId: null }],
  ['database not set up', () => { S.fail.getDb = 1; }, {}, { step: 'settings', kind: 'database_settings_missing', caseId: null }],
  ['search for a paid case fails', () => { S.fail.findPaid = 1; }, {}, { step: 'find-paid-case', kind: 'database', caseId: null }],
  ['paid case: answers cannot be attached', () => { S.paidCase = { id: 'paidCase1', how: 'paid-case', data: {} }; S.fail.attach = 1; }, {}, { step: 'attach-answers', kind: 'database', caseId: 'paidCase1' }],
  ['paid case: Stripe fails on the add-on checkout', () => { S.paidCase = { id: 'paidCase1', how: 'paid-case', data: {} }; S.stripeCreateError = stripeErr('StripeAPIError'); }, { accountingAddon: 'simple' }, { step: 'add-on-checkout', kind: 'stripe_api', caseId: 'paidCase1' }],
  ['account record cannot be read', () => { S.fail['users.read'] = 1; }, {}, { step: 'read-account', kind: 'database', caseId: null }],
  ['search for an unpaid case fails', () => { S.fail['cases.query'] = 1; }, {}, { step: 'find-unpaid-case', kind: 'database', caseId: null }],
  ['case cannot be written', () => { S.fail['cases.write'] = 1; }, {}, { step: 'write-case', kind: 'database', caseId: 'newCase123' }],
  ['account record cannot be written', () => { S.fail['users.write'] = 1; }, {}, { step: 'write-account', kind: 'database', caseId: 'newCase123' }],
  ['Stripe fails making the session (case left at pending payment)', () => { S.stripeCreateError = stripeErr('StripeAPIError'); }, {}, { step: 'fee-checkout', kind: 'stripe_api', caseId: 'newCase123' }],
  ['Stripe cannot be reached for the promo code', () => { S.stripePromoError = stripeErr('StripeConnectionError'); }, { promoCode: 'SAVE' }, { step: 'fee-checkout', kind: 'stripe_connection', caseId: 'newCase123' }],
  ['Stripe key refused', () => { S.stripeCreateError = stripeErr('StripeAuthenticationError'); }, {}, { step: 'fee-checkout', kind: 'stripe_authentication', caseId: 'newCase123' }]
];
for (const [name, arrange, sel, want] of siFailures) {
  test('submit-intake server failure alerts once: ' + name, async () => {
    reset(); arrange();
    const res = await one(submit, intakeBody(sel), { status: 500, alerts: 1, fn: SI, uid: 'u1', ...want });
    assert.match(JSON.parse(res.body).error, /^We could not send your answers\./); // the client's sentence is unchanged
  });
}
test('submit-intake: promo table unreadable is alerted once, and the press still succeeds through Stripe', async () => {
  reset(); S.fail['promoCodes.query'] = 1; S.stripePromo = [{ id: 'promo_1' }];
  await one(submit, intakeBody({ promoCode: 'SAVE' }), { status: 200, alerts: 1, fn: SI, step: 'promo-lookup', kind: 'database', caseId: 'newCase123', uid: 'u1' });
});

// ---------------- submit-intake: refusals of the client's own input and other refusals never alert ----------------
const siRefusals = [
  ['a promo code that does not exist', () => {}, intakeBody({ promoCode: 'NOPE' }), 400],
  ['not signed in', () => { S.caller = null; }, intakeBody(), 401],
  ['a body that is not JSON', () => {}, '{not json', 400],
  ['fee agreement required and not signed', () => { S.feeAgreement = true; }, intakeBody(), 409]
];
for (const [name, arrange, body, status] of siRefusals) {
  test('submit-intake refusal never alerts: ' + name, async () => {
    reset(); arrange();
    await one(submit, body, { status, alerts: 0 });
  });
}
test('submit-intake: wrong method never alerts', async () => { reset(); const r = await submit(ev({}, 'GET')); assert.strictEqual(r.statusCode, 405); assert.strictEqual(alerts().length, 0); });

// ---------------- submit-intake: success never alerts ----------------
test('submit-intake success (new unpaid case, Stripe session made): no alert', async () => {
  reset(); const res = await one(submit, intakeBody(), { status: 200, alerts: 0 });
  assert.strictEqual(JSON.parse(res.body).status, 'checkout'); assert.strictEqual(S.stripeCreates, 1);
});
test('submit-intake success (paid case, answers attached): no alert', async () => {
  reset(); S.paidCase = { id: 'paidCase1', how: 'paid-case', data: {} };
  const res = await one(submit, intakeBody(), { status: 200, alerts: 0 }); assert.strictEqual(JSON.parse(res.body).status, 'attached');
});

// ---------------- create-checkout-session ----------------
const addon = (extra = {}) => ({ serviceType: 'accounting_addon', accountingAddon: 'simple', paymentPlan: 'full', caseId: 'case9', returnTo: 'portal', ...extra });
const ownCase = () => { S.caseDocs.case9 = { userId: 'u1', serviceType: 'simplified' }; };
const ccFailures = [
  ['Stripe fails making the add-on session (signed in)', () => { ownCase(); S.stripeCreateError = stripeErr('StripeAPIError'); }, addon(), 500, { step: 'checkout', kind: 'stripe_api', caseId: 'case9', uid: 'u1' }],
  ['Stripe fails making a session (signed out)', () => { S.caller = null; S.stripeCreateError = stripeErr('StripeRateLimitError'); }, { serviceType: 'simplified', paymentPlan: 'full', customerEmail: 'visitor@example.com' }, 500, { step: 'checkout', kind: 'stripe_rate_limit', caseId: null, uid: null }],
  ['the case cannot be read', () => { S.fail['cases.read'] = 1; }, addon(), 500, { step: 'read-case', kind: 'database', caseId: null, uid: 'u1' }],
  ['Stripe fails on a confirmed balance', () => { S.caseDocs.case9 = { userId: 'u1', feeTierChange: { status: 'confirmed', clientVisible: true, kind: 'balance', deltaCents: 50000 } }; S.stripeCreateError = stripeErr('StripeAPIError'); }, { serviceType: 'balance_due', caseId: 'case9', returnTo: 'portal' }, 500, { step: 'balance-checkout', kind: 'stripe_api', caseId: 'case9', uid: 'u1' }],
  ['Stripe refuses the address of a signed-in account (not typed by the caller)', () => { ownCase(); S.stripeCreateError = stripeErr('StripeInvalidRequestError', { param: 'customer_email' }); }, addon(), 500, { step: 'checkout', kind: 'stripe_invalid_request', caseId: 'case9', uid: 'u1' }],
  ['database not set up: default settings used, alerted once, the session is still made', () => { S.caller = null; S.fail.getDb = 1; }, { serviceType: 'simplified', paymentPlan: 'full', customerEmail: 'visitor@example.com' }, 200, { step: 'settings', kind: 'database_settings_missing', caseId: null, uid: null }],
  ['settings unreadable: default settings used, alerted once', () => { S.caller = null; S.fail.settings = 1; }, { serviceType: 'simplified', paymentPlan: 'full', customerEmail: 'visitor@example.com' }, 200, { step: 'settings', kind: 'database', caseId: null, uid: null }]
];
for (const [name, arrange, body, status, want] of ccFailures) {
  test('create-checkout-session server failure alerts once: ' + name, async () => { reset(); arrange(); await one(checkout, body, { status, alerts: 1, fn: CC, ...want }); });
}
const ccRefusals = [
  ['a payment plan that does not exist', () => { ownCase(); }, addon({ paymentPlan: 'weekly' }), 400],
  ['fee_balance asked by a client', () => {}, { serviceType: 'fee_balance' }, 400],
  ['balance asked while signed out', () => { S.caller = null; }, { serviceType: 'balance_due', caseId: 'case9' }, 401],
  ['no balance on the case', () => { ownCase(); }, { serviceType: 'balance_due', caseId: 'case9' }, 400],
  ['a promo code that does not exist', () => { ownCase(); }, addon({ promoCode: 'NOPE' }), 400],
  ['a hearing date that has passed', () => { ownCase(); }, { serviceType: 'court_appearance', courtAppearance: 'uncontested', paymentPlan: 'full', caseId: 'case9', hearingDetails: { hearingDate: '2020-01-06' } }, 400],
  ['a body that is not JSON', () => {}, '{not json', 400],
  ['a signed-out visitor typed an address Stripe refuses (the caller\'s own input; answer unchanged)', () => { S.caller = null; S.stripeCreateError = stripeErr('StripeInvalidRequestError', { param: 'customer_email' }); }, { serviceType: 'simplified', paymentPlan: 'full', customerEmail: 'not-an-address' }, 500]
];
for (const [name, arrange, body, status] of ccRefusals) {
  test('create-checkout-session refusal never alerts: ' + name, async () => { reset(); arrange(); await one(checkout, body, { status, alerts: 0 }); });
}
test('create-checkout-session success (add-on from the client home): no alert', async () => { reset(); ownCase(); const r = await one(checkout, addon(), { status: 200, alerts: 0 }); assert.ok(JSON.parse(r.body).url); });
test('create-checkout-session success (signed out): no alert', async () => { reset(); S.caller = null; await one(checkout, { serviceType: 'simplified', paymentPlan: 'full', customerEmail: 'visitor@example.com' }, { status: 200, alerts: 0 }); });

// ---------------- included under the cap: the two record steps ----------------
const capped = () => { S.caseDocs.case9 = { userId: 'u1', serviceType: 'full', estateValueCents: 2000000 }; S.payments = [{ amountCents: 399500, ordinaryCents: 399500 }]; };
test('create-checkout-session: an add-on included under the cap cannot be recorded: alerts once', async () => {
  reset(); capped(); S.fail.recordIncluded = 1;
  await one(checkout, addon(), { status: 500, alerts: 1, fn: CC, step: 'record-included', kind: 'database', caseId: 'case9', uid: 'u1' });
  assert.strictEqual(S.stripeCreates, 0);
});
test('create-checkout-session: an add-on included under the cap, recorded: no alert', async () => { reset(); capped(); const r = await one(checkout, addon(), { status: 200, alerts: 0 }); assert.strictEqual(JSON.parse(r.body).included, true); });
test('submit-intake: an add-on included under the cap cannot be recorded: alerts once', async () => {
  reset(); capped(); S.paidCase = { id: 'case9', how: 'paid-case', data: {} }; S.fail.recordIncluded = 1;
  await one(submit, intakeBody({ accountingAddon: 'simple' }), { status: 500, alerts: 1, fn: SI, step: 'record-included', kind: 'database', caseId: 'case9', uid: 'u1' });
});

// ---------------- nothing of the error's text reaches the alert ----------------
test('an error whose message holds an email address and an amount: neither reaches the alert', async () => {
  reset(); S.stripeCreateError = stripeErr('StripeAPIError'); // message: "Stripe said no to jane.doe@example.com for $3,995.00"
  assert.match(S.stripeCreateError.message, /jane\.doe@example\.com/); assert.match(S.stripeCreateError.message, /\$3,995\.00/);
  await submit(ev(intakeBody()));
  const sent = JSON.stringify(caught.fetches) + '\n' + alertLines().join('\n');
  assert.strictEqual(caught.fetches.length, 1);
  assert.doesNotMatch(sent, /jane\.doe|example\.com|@/); assert.doesNotMatch(sent, /3,995|3995|\$/); assert.doesNotMatch(sent, /Eleanor|Ellison|client\.one/); assert.doesNotMatch(sent, /Stripe said no/);
  // The Netlify-only line that was there before still holds the message; it is not an alert line and goes to no one.
  assert.ok(caught.lines.some(l => l.startsWith('submit-intake error:')));
});
test('errorKind never returns the message', () => {
  for (const e of [new Error('a@b.co $5'), Object.assign(new Error('a@b.co $5'), { type: 'StripeWeirdNewError' }), Object.assign(new Error('a@b.co'), { code: 7 }), null, undefined, 'a@b.co'])
    assert.match(errorKind(e), /^(other|stripe_other|database)$/);
});

// ---------------- the limit per account ----------------
test('limit: the same account failing five times in a row alerts once; another account alerts on its own', async () => {
  reset(); S.stripeCreateError = stripeErr('StripeAPIError');
  for (let i = 0; i < 5; i++) { const r = await submit(ev(intakeBody())); assert.strictEqual(r.statusCode, 500); }
  assert.strictEqual(alerts().length, 1);
  assert.strictEqual(caught.lines.filter(l => l.startsWith('alert not repeated')).length, 4);
  S.caller = { uid: 'u2', email: 'client.two@example.com' }; await submit(ev(intakeBody()));
  assert.strictEqual(alerts().length, 2); assert.strictEqual(alerts()[1].uid, 'u2');
});
test('limit: after 10 minutes the same account alerts again', async () => {
  reset(); const realNow = Date.now; let t = realNow();
  Date.now = () => t;
  try {
    assert.strictEqual(await alertFailureLimited('u9', 'pay_step_failed', 'm', { fn: SI, step: 's' }), true);
    t += LIMIT_MS - 1000; assert.strictEqual(await alertFailureLimited('u9', 'pay_step_failed', 'm', { fn: SI, step: 's' }), false);
    t += 2000; assert.strictEqual(await alertFailureLimited('u9', 'pay_step_failed', 'm', { fn: SI, step: 's' }), true);
    assert.strictEqual(alerts().length, 2);
  } finally { Date.now = realNow; }
});
test('limit: callers with no account share one key', async () => {
  reset(); S.caller = null; S.stripeCreateError = stripeErr('StripeAPIError');
  for (let i = 0; i < 3; i++) await checkout(ev({ serviceType: 'simplified', paymentPlan: 'full', customerEmail: `visitor${i}@example.com` }));
  assert.strictEqual(alerts().length, 1);
});

// ---------------- alert fixes of 11/22/2026 (fifth order, Part 4 commit 1) ----------------
const { ALERT_TIMEOUT_MS } = require('../lib/alert');
test('fix: a promo table failure and a Stripe failure in one press give two alerts (the second is not hidden)', async () => {
  reset(); S.fail['promoCodes.query'] = 1; S.stripePromo = [{ id: 'promo_1' }]; S.stripeCreateError = stripeErr('StripeAPIError');
  const r = await submit(ev(intakeBody({ promoCode: 'SAVE' }))); assert.strictEqual(r.statusCode, 500);
  assert.deepStrictEqual(alerts().map(a => a.step), ['promo-lookup', 'fee-checkout']);
  for (const a of alerts()) { checkShape(a); assert.strictEqual(a.uid, 'u1'); }
});
test('fix: the same two steps failing again within 10 minutes add no alert (one per account, function and step)', async () => {
  reset(); S.fail['promoCodes.query'] = 1; S.stripePromo = [{ id: 'promo_1' }]; S.stripeCreateError = stripeErr('StripeAPIError');
  await submit(ev(intakeBody({ promoCode: 'SAVE' }))); await submit(ev(intakeBody({ promoCode: 'SAVE' })));
  assert.strictEqual(alerts().length, 2);
  assert.strictEqual(caught.lines.filter(l => l.startsWith('alert not repeated')).length, 2);
});
test('fix: a repeat of the same step alone within 10 minutes gives one alert', async () => {
  reset(); S.stripeCreateError = stripeErr('StripeAPIError');
  await submit(ev(intakeBody())); await submit(ev(intakeBody()));
  assert.strictEqual(alerts().length, 1);
});
test('fix: the default-settings alert of a signed-in caller carries its account, and the checkout goes on', async () => {
  reset(); S.fail.settings = 1;
  const r = await checkout(ev({ serviceType: 'simplified', paymentPlan: 'full' }));
  assert.strictEqual(r.statusCode, 200); assert.strictEqual(S.stripeCreates, 1);
  assert.strictEqual(alerts().length, 1); assert.strictEqual(alerts()[0].step, 'settings'); assert.strictEqual(alerts()[0].uid, 'u1'); checkShape(alerts()[0]);
});
test('fix: the default-settings alert of a signed-out caller carries no account', async () => {
  reset(); S.caller = null; S.fail.settings = 1;
  const r = await checkout(ev({ serviceType: 'simplified', paymentPlan: 'full', customerEmail: 'visitor@example.com' }));
  assert.strictEqual(r.statusCode, 200); assert.strictEqual(alerts().length, 1); assert.strictEqual(alerts()[0].uid, null);
});
// Google's answer held back: fetch never answers (it only ends when the caller's time limit cuts it off)
const heldFetch = (url, opts) => new Promise((resolve, reject) => { if (opts && opts.signal) opts.signal.addEventListener('abort', () => reject(new Error('aborted'))); });
test('fix: with Google\'s answer held back, a failing press answers within the time limit plus the normal time', async () => {
  reset(); S.stripeCreateError = stripeErr('StripeAPIError');
  const t0 = Date.now(); const normal = await submit(ev(intakeBody())); const normalMs = Date.now() - t0; assert.strictEqual(normal.statusCode, 500);
  reset(); S.stripeCreateError = stripeErr('StripeAPIError');
  const realFetch = global.fetch; global.fetch = heldFetch;
  try {
    const t1 = Date.now(); const r = await submit(ev(intakeBody())); const ms = Date.now() - t1;
    assert.strictEqual(r.statusCode, 500); assert.match(JSON.parse(r.body).error, /^We could not send your answers\./);
    assert.ok(ms >= ALERT_TIMEOUT_MS - 50, 'waited ' + ms); assert.ok(ms <= ALERT_TIMEOUT_MS + normalMs + 400, 'answered after ' + ms + ' ms');
    assert.ok(caught.lines.some(l => l.includes('no answer within ' + ALERT_TIMEOUT_MS + ' ms')));
    assert.strictEqual(alertLines().length, 1); // the Netlify line is written in every case
  } finally { global.fetch = realFetch; }
});
test('fix: with Google\'s answer held back, the default-settings path still makes the checkout within the time limit plus the normal time', async () => {
  reset();
  const t0 = Date.now(); await checkout(ev({ serviceType: 'simplified', paymentPlan: 'full' })); const normalMs = Date.now() - t0;
  reset(); S.fail.settings = 1;
  const realFetch = global.fetch; global.fetch = heldFetch;
  try {
    const t1 = Date.now(); const r = await checkout(ev({ serviceType: 'simplified', paymentPlan: 'full' })); const ms = Date.now() - t1;
    assert.strictEqual(r.statusCode, 200); assert.strictEqual(S.stripeCreates, 1);
    assert.ok(ms <= ALERT_TIMEOUT_MS + normalMs + 400, 'answered after ' + ms + ' ms');
  } finally { global.fetch = realFetch; }
});
test('fix: the time limit is at most 2 seconds', () => { assert.ok(ALERT_TIMEOUT_MS <= 2000 && ALERT_TIMEOUT_MS > 0); });

// ---------------- OTH-106: a case id sent by a signed-out caller is refused (fifth order, Part 4 commit 2) ----------------
test('OTH-106: a signed-out caller with a case id is refused 401, with no case read, no record and no Stripe call', async () => {
  reset(); capped(); S.caller = null; S.fail['cases.read'] = 1; S.fail.recordIncluded = 1; // either would give 500 and an alert if it were reached
  const r = await checkout(ev(addon({ customerEmail: 'visitor@example.com' })));
  assert.strictEqual(r.statusCode, 401); assert.deepStrictEqual(JSON.parse(r.body), { error: 'Please sign in.' });
  assert.strictEqual(S.stripeCreates, 0); assert.strictEqual(alerts().length, 0); assert.strictEqual(alertLines().length, 0);
});
test('OTH-106: the case of the finding (an add-on the cap covers, case id known, signed out) is no longer recorded', async () => {
  reset(); capped(); S.caller = null;
  const r = await checkout(ev(addon()));
  assert.strictEqual(r.statusCode, 401); assert.strictEqual(JSON.parse(r.body).included, undefined); assert.strictEqual(S.stripeCreates, 0);
});
test('OTH-106: a signed-out caller with a case id is refused for every service type, and even when the settings cannot be read', async () => {
  for (const serviceType of ['accounting_addon', 'court_appearance', 'house_sale', 'balance_due', 'simplified', 'full']) {
    reset(); capped(); S.caller = null; S.fail.settings = 1;
    const r = await checkout(ev({ serviceType, caseId: 'case9', paymentPlan: 'full', customerEmail: 'visitor@example.com' }));
    assert.strictEqual(r.statusCode, 401, serviceType); assert.strictEqual(S.stripeCreates, 0); assert.strictEqual(alerts().length, 0);
  }
});
test('OTH-106, as before: a signed-in caller with its own case gets the add-on checkout for that case', async () => {
  reset(); ownCase();
  const r = await checkout(ev(addon())); assert.strictEqual(r.statusCode, 200); assert.ok(JSON.parse(r.body).url); assert.strictEqual(S.stripeCreates, 1);
});
test('OTH-106, as before: a signed-in caller with its own case and an add-on the cap covers has it recorded as included', async () => {
  reset(); capped();
  const r = await checkout(ev(addon())); assert.strictEqual(r.statusCode, 200); assert.strictEqual(JSON.parse(r.body).included, true); assert.strictEqual(JSON.parse(r.body).caseId, 'case9');
});
test('OTH-106, as before: a signed-in caller with another account\'s case: the case id is dropped and nothing is recorded on that case', async () => {
  reset(); capped(); S.caller = { uid: 'u2', email: 'client.two@example.com' };
  const r = await checkout(ev(addon())); const b = JSON.parse(r.body);
  assert.strictEqual(r.statusCode, 200); assert.strictEqual(b.included, undefined); assert.ok(b.url); assert.strictEqual(S.stripeCreates, 1); // a purchase with no case, as before
});
test('OTH-106, as before: a signed-out purchase with no case id (the pricing page) makes a session', async () => {
  reset(); S.caller = null;
  for (const caseId of ['', null, undefined]) {
    const r = await checkout(ev({ serviceType: 'simplified', paymentPlan: 'full', customerEmail: 'visitor@example.com', caseId }));
    assert.strictEqual(r.statusCode, 200); assert.ok(JSON.parse(r.body).url);
  }
  assert.strictEqual(S.stripeCreates, 3);
});
test.after(() => { console.error = realError; console.warn = realWarn; console.log = realLog; Module._load = realLoad; });
