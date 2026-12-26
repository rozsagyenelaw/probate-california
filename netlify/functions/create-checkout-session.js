// Stripe Checkout for the pricing page (/payment), dashboard add-ons (/request-accounting) and the
// standalone court appearance (/request-court-appearance). Amounts come from lib/pricing.js and
// config/business; the 3-payment plan is stopped after three charges by the webhook (lib/installments.js).
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const { getDb, corsHeaders, verifyCaller } = require('./lib/firebaseAdmin');
const { getBusinessSettings, defaults } = require('./lib/business');
const { createCheckout, capContextForCase } = require('./lib/checkout');
const { recordIncluded } = require('./lib/recordPayment');
const { isPaidCase } = require('./lib/intakeCase');

// Sold only on the caller's own case whose probate fee is paid (or on its payment plan)
const NEEDS_PAID_CASE = ['accounting_addon', 'accounting_only', 'house_sale'];
const { queueShortNoticeIncludedAlert } = require('./lib/paymentEmails');
const { alertFailureLimited, errorKind } = require('./lib/alert');

// The balance Rozsa confirmed and made visible to the client, not yet paid (same rule as the client home's balanceDue()).
function confirmedBalance(c) {
  const out = { cents: 0, keys: [], label: '' };
  const f = c.feeTierChange;
  if (f && f.status === 'confirmed' && f.clientVisible === true && f.kind === 'balance' && Number(f.deltaCents) > 0 && !f.paid) { out.cents += Math.round(Number(f.deltaCents)); out.keys.push('fee'); }
  const a = c.accountingTierChange;
  if (a && a.status === 'confirmed' && a.clientVisible === true && a.kind === 'charge' && Number(a.deltaCents) > 0 && !a.paid) { out.cents += Math.round(Number(a.deltaCents)); out.keys.push('accounting'); }
  out.label = out.keys.length === 2 ? 'Balance due: fee level and final accounting adjustments'
    : out.keys[0] === 'accounting' ? 'Accounting adjustment (more transactions than expected)' : 'Full Probate fee adjustment (estate value from the inventory)';
  return out;
}

exports.confirmedBalance = confirmedBalance;
exports.handler = async (event) => {
  const headers = corsHeaders(event);
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };

  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid request' }) }; }

  // For the office alert on a server failure: which step was running, and the ids once known. No client text.
  let step = 'settings';
  let alertCaseId = null;
  let alertUid = null;
  try {
    if (body.serviceType === 'fee_balance') return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid service type selected' }) }; // admin only
    let db = null; let settings = defaults;
    let settingsError = null;
    try { db = getDb(); settings = await getBusinessSettings(db); } catch (e) {
      console.warn('Firestore unavailable, using default settings:', e.message);
      settingsError = e;
    }

    // A signed-in caller's own account wins over an email typed in the body
    step = 'check-caller';
    const caller = await verifyCaller(event).catch(() => null);
    alertUid = caller ? caller.uid : null;
    // The default-settings alert is sent once the caller is known, so that it carries the signed-in account when there is one
    if (settingsError) {
      await alertFailureLimited(alertUid, 'checkout_failed', 'Checkout: the database or the settings could not be read, default settings used', { fn: 'create-checkout-session', step: 'settings', errorKind: errorKind(settingsError), caseId: null, uid: alertUid });
    }
    const customerEmail = (caller && caller.email) || body.customerEmail || null;

    // Add-ons for an existing case must belong to the caller
    let caseId = body.caseId || '';
    let caseDoc = null;
    if (caseId && db) {
      step = 'read-case';
      const c = await db.collection('cases').doc(caseId).get();
      if (!c.exists || (caller && c.data().userId !== caller.uid)) caseId = '';
      else caseDoc = c.data();
    }
    // Item v (Rozsa, fourth message A): we never refuse a payment. A purchase with no case is recorded by the Stripe
    // webhook, which makes the account and the case from the email (lib/recordPayment.js).

    // From the client home (W6 F33/F35): after paying, back to the client home thank-you page; Back from Stripe opens
    // the client home's "Add a service" page. Only for a signed-in client and their own case.
    alertCaseId = caseId || null;
    const portal = body.returnTo === 'portal' && caller && caseId;
    const portalReturn = portal ? { successQuery: 'next=portal&kind=addon', cancelPath: '/add-service' } : {};

    // W6 N6: the client pays a balance Rozsa confirmed (fee tier or accounting tier change) online. The amount is read
    // from the case on the server; the client can never set it.
    if (body.serviceType === 'balance_due') {
      if (!caller || !caseDoc) return { statusCode: 401, headers, body: JSON.stringify({ error: 'Please sign in again to pay the balance.' }) };
      const due = confirmedBalance(caseDoc);
      if (!due.cents) return { statusCode: 400, headers, body: JSON.stringify({ error: 'There is no balance to pay on your case.', code: 'no_balance' }) };
      step = 'balance-checkout';
      const co = await createCheckout(stripe, db, { alertFn: 'create-checkout-session', serviceType: 'fee_balance', balanceCents: due.cents, balanceLabel: due.label, balanceFor: due.keys.join(','), paymentPlan: 'full', customerEmail, caseId, userId: caller.uid, source: 'client-home-balance', ...portalReturn }, settings);
      console.log('Balance checkout created:', co.sessionId.slice(0, 12), due.keys.join(','));
      return { statusCode: 200, headers, body: JSON.stringify({ url: co.url, sessionId: co.sessionId }) };
    }

    if (NEEDS_PAID_CASE.includes(body.serviceType) && !(caller && caseDoc && isPaidCase(caseDoc))) {
      return { statusCode: 409, headers, body: JSON.stringify({ error: 'This service can be added once your case is open and its probate fee is paid. Please sign in to your client home to continue your case.', code: 'paid_case_required' }) };
    }

    // Add-ons on a full probate case stay within the Probate Code 10810 cap with what was already charged
    step = 'checkout';
    const capContext = ['accounting_addon', 'court_appearance', 'house_sale'].includes(body.serviceType) && caseId ? await capContextForCase(db, caseId) : null;
    const result = await createCheckout(stripe, db, {
      alertFn: 'create-checkout-session',
      capContext,
      serviceType: body.serviceType,
      probateType: body.probateType || (['simplified', 'full'].includes(body.serviceType) ? body.serviceType : null),
      accountingAddon: body.accountingAddon || null,
      courtAppearance: body.courtAppearance || null,
      houseSale: ['npa', 'confirmation'].includes(body.houseSale) ? body.houseSale : null,
      houseSaleCount: body.houseSaleCount || 1,
      hearing: body.hearingDetails || null,
      hearingId: caseId && body.hearingId ? String(body.hearingId) : null,
      paymentPlan: body.paymentPlan,
      customerEmail,
      caseId,
      userId: caller ? caller.uid : '',
      promoCode: body.promoCode || null,
      // Full probate for a small estate: the 10810 amount when lower than $3,995 (lib/pricing.js)
      estateValueCents: body.estateValue != null && body.estateValue !== '' ? Math.round(Math.max(0, Number(String(body.estateValue).replace(/[$,\s]/g, '')) || 0) * 100) : null,
      feeAgreementRequestId: body.feeAgreementRequestId || null,
      // Item v: never refused for a missing estate value; with no value and no range the fee is $3,995, flagged for Rozsa
      estateRange: body.estateRange || (body.serviceType === 'full' && !(Number(String(body.estateValue || '').replace(/[$,\s]/g, '')) > 0) ? 'up-to-1m' : null), // range picked at account creation (section 32)
      pricedFrom: body.serviceType === 'full' ? (Number(String(body.estateValue || '').replace(/[$,\s]/g, '')) > 0 ? 'answers' : (body.estateRange ? 'range' : 'default')) : '',
      source: body.serviceType === 'court_appearance' ? 'court-appearance-page' : (body.serviceType === 'accounting_addon' ? 'accounting-page' : 'payment-page'),
      cancelPath: body.serviceType === 'court_appearance' ? '/request-court-appearance?canceled=true' : (body.serviceType === 'accounting_addon' ? '/request-accounting?canceled=true' : undefined),
      ...portalReturn
    }, settings);
    if (result.included) {
      // Nothing to pay: the 10810 cap already covers it. Record it on the case the same way a payment would.
      step = 'record-included';
      const r = await recordIncluded(db, { caseId, userId: caller ? caller.uid : null, email: customerEmail, serviceType: body.serviceType, accountingAddon: body.accountingAddon || null, courtAppearance: body.courtAppearance || null, hearing: body.hearingDetails || null, hearingId: caseId && body.hearingId ? String(body.hearingId) : null, order: result.order });
      if (result.order && result.order.appearanceCheck && result.order.appearanceCheck.shortNotice && caseId) {
        await queueShortNoticeIncludedAlert(db, { caseId, email: customerEmail, customerName: caseDoc && caseDoc.clientName, hearing: body.hearingDetails || null, courtAppearance: body.courtAppearance || null }).catch(async (e) => {
          console.error('short notice alert:', e.message);
          await alertFailureLimited(alertUid, 'checkout_failed', 'Add-on checkout: the short notice message to the office could not be queued', { fn: 'create-checkout-session', step: 'short-notice-message', errorKind: errorKind(e), caseId: alertCaseId, uid: alertUid });
        });
      }
      return { statusCode: 200, headers, body: JSON.stringify({ included: true, caseId, message: 'This is included in your fee. There is nothing more to pay.', recorded: r.id }) };
    }
    console.log('Stripe session created:', result.sessionId.slice(0, 12), body.serviceType, body.paymentPlan);
    return { statusCode: 200, headers, body: JSON.stringify({ url: result.url, sessionId: result.sessionId }) };
  } catch (error) {
    console.error('Stripe checkout error:', error.type || '', error.message);
    if (error.userFacing) return { statusCode: error.status || 400, headers, body: JSON.stringify({ error: error.message, code: error.code || null }) };
    // A server failure (database or Stripe), not a refusal of the caller's own input: tell the office. Ids and a fixed
    // error kind only: never the error's text, a name, an address or an amount. One case is the caller's own input:
    // Stripe refusing the email address a signed-out visitor typed.
    const typedEmailRefused = !alertUid && error.type === 'StripeInvalidRequestError' && error.param === 'customer_email';
    if (!typedEmailRefused) {
      await alertFailureLimited(alertUid, 'checkout_failed', 'Checkout: the server could not start a payment', { fn: 'create-checkout-session', step, errorKind: errorKind(error), caseId: alertCaseId, uid: alertUid });
    }
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Something went wrong. Please try again in a moment. If it keeps happening, send us a message from your client portal or use the contact details at the bottom of myprobateca.com.' }) };
  }
};
