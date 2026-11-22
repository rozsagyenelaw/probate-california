// Intake submit (item 17). Signed-in client only (Firebase ID token).
// - Already paid: the answers go onto the paid case, payment status stays paid, no fee checkout.
//   Optional add-ons chosen at intake (court appearance, accounting) get a checkout for the add-on only.
// - Not paid yet: one case is opened (or the unpaid one reused) and the fee checkout starts.
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const { admin, getDb, corsHeaders, verifyCaller } = require('./lib/firebaseAdmin');
const { getBusinessSettings } = require('./lib/business');
const { findPaidCase, attachIntake, pickIntake } = require('./lib/intakeCase');
const { createCheckout, UserError, capContextForCase } = require('./lib/checkout');
const { recordIncluded } = require('./lib/recordPayment');
const { assessEligibility } = require('./lib/eligibility');
const { missingLines, answersComplete, feeBasisFor, withAccountDefaults } = require('./lib/questions');
const { alertFailureLimited, errorKind } = require('./lib/alert');

// Start screen range keys (portal) to the payment keys
const RANGE_KEYS = { upTo1M: 'up-to-1m', '1Mto2M': '1m-to-2m', over2M: 'over-2m', 'up-to-1m': 'up-to-1m', '1m-to-2m': '1m-to-2m', 'over-2m': 'over-2m' };

const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : null);

exports.handler = async (event) => {
  const headers = corsHeaders(event);
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };

  const caller = await verifyCaller(event);
  if (!caller) return { statusCode: 401, headers, body: JSON.stringify({ error: 'Please sign in again to send your answers.' }) };

  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid request' }) }; }
  const formData = body.formData || {};
  const sel = body.selection || {};
  const courtInfo = body.courtInfo ? { courthouse: str(body.courtInfo.name), address: str(body.courtInfo.address), phone: str(body.courtInfo.phone, 40) } : {};

  // For the office alert on a server failure: which step was running, and the case id once known. No client text.
  let step = 'settings';
  let alertCaseId = null;
  try {
    const db = getDb();
    const settings = await getBusinessSettings(db);
    const uid = caller.uid;
    const email = String(caller.email || '').toLowerCase();

    step = 'find-paid-case';
    const found = await findPaidCase(db, uid, email);
    if (found) {
      step = 'attach-answers';
      alertCaseId = found.id || (found.ref && found.ref.id) || null;
      const caseId = await attachIntake(db, found, uid, formData, { source: body.source || 'main-site-intake', courtInfo });
      alertCaseId = caseId;
      console.log('submit-intake: attached to paid case', caseId.slice(0, 6), found.how);
      // Add-ons chosen in intake that are not already paid for
      const wantsAccounting = sel.accountingAddon && !(found.data.addOns && found.data.addOns.accounting) ? sel.accountingAddon : null;
      const wantsCourt = sel.courtAppearance || null;
      const wantsSale = ['npa', 'confirmation'].includes(sel.houseSale) ? sel.houseSale : null;
      if (wantsAccounting || wantsCourt || wantsSale) {
        step = 'add-on-checkout';
        const capContext = await capContextForCase(db, caseId);
        const co = await createCheckout(stripe, db, {
          alertFn: 'submit-intake',
          capContext,
          serviceType: wantsCourt ? 'court_appearance' : (wantsAccounting ? 'accounting_addon' : 'house_sale'),
          accountingAddon: wantsAccounting, courtAppearance: wantsCourt, hearing: sel.hearing, houseSale: wantsSale, houseSaleCount: sel.houseSaleCount || 1,
          paymentPlan: 'full', customerEmail: email, caseId, userId: uid, source: 'intake-addon', cancelPath: '/dashboard'
        }, settings);
        if (co.included) {
          step = 'record-included';
          await recordIncluded(db, { caseId, userId: uid, email, serviceType: wantsCourt ? 'court_appearance' : (wantsAccounting ? 'accounting_addon' : 'house_sale'), accountingAddon: wantsAccounting, courtAppearance: wantsCourt, hearing: sel.hearing, order: co.order });
          return { statusCode: 200, headers, body: JSON.stringify({ status: 'attached', caseId, alreadyPaid: true, how: found.how, includedUnder10810: true }) };
        }
        return { statusCode: 200, headers, body: JSON.stringify({ status: 'attached', caseId, alreadyPaid: true, how: found.how, addOnCheckoutUrl: co.url }) };
      }
      return { statusCode: 200, headers, body: JSON.stringify({ status: 'attached', caseId, alreadyPaid: true, how: found.how }) };
    }

    // Not paid: open (or reuse) one unpaid case, then the fee checkout
    const serviceType = sel.probateType === 'simplified' ? 'simplified' : 'full';
    // Item v (Rozsa, fourth message A, 2026-10-12): WE NEVER REFUSE A PAYMENT. A client may pay before the questions are
    // finished; the case records what is still missing, and the fee comes from the estate range chosen on the first
    // screen until the answers are complete (never from partial answers).
    // Fix 5: the account's email, and the name and phone from the start screen, count as answered
    step = 'read-account';
    const userSnap = await db.collection('users').doc(uid).get();
    const ud = userSnap.exists ? userSnap.data() : {};
    const answers = withAccountDefaults(formData, { email, firstName: ud.firstName, lastName: ud.lastName, phone: ud.phone });
    const complete = answersComplete(answers);
    const elig = assessEligibility(formData);
    const answersValueCents = complete && elig.totals && elig.totals.countedTotal > 0 ? Math.round(elig.totals.countedTotal * 100) : null;
    let range = sel.estateRange || null;
    if (!range) { const r = ud.startSelection && ud.startSelection.estateRange; range = RANGE_KEYS[r] || null; }
    const fb = feeBasisFor({ formData: answers, estateRange: range, answersValueCents });
    // Simplified that the answers do not (yet) show to fit: accepted, and Rozsa confirms the service after her review
    const serviceReview = serviceType === 'simplified' && !elig.simplifiedFits ? (complete ? 'simplified-does-not-fit' : 'simplified-to-confirm') : null;
    const intake = pickIntake(formData);
    const d = intake.decedent || {};
    const county = d.lastAddress && d.lastAddress.county;
    step = 'find-unpaid-case';
    const existing = (await db.collection('cases').where('userId', '==', uid).where('status', '==', 'pending_payment').get()).docs
      .filter(x => !x.data().archived && !['paid', 'installments_active'].includes(x.data().paymentStatus));
    const ref = existing.length ? existing[0].ref : db.collection('cases').doc();
    const caseData = {
      ...intake,
      id: ref.id,
      userId: uid,
      clientEmail: email,
      status: 'pending_payment',
      paymentStatus: 'pending',
      currentPhase: 1,
      phaseStatuses: { 1: 'in_progress', 2: 'pending', 3: 'pending', 4: 'pending', 5: 'pending', 6: 'pending', 7: 'pending', 8: 'pending', 9: 'pending', 10: 'pending', 11: 'pending' },
      estateName: `Estate of ${[d.firstName, d.lastName].filter(Boolean).join(' ')}`,
      filingCounty: county || null,
      probateType: intake.willExists ? 'testate' : 'intestate',
      serviceType,
      addOns: { accounting: sel.accountingAddon || null },
      court: { county: county || null, courthouse: courtInfo.courthouse || null, address: courtInfo.address || null, phone: courtInfo.phone || null, caseNumber: null },
      payment: { plan: sel.paymentPlan === 'installments' ? 'installments' : 'full', status: 'pending', paidAt: null },
      intakeCompletedAt: complete ? admin.firestore.FieldValue.serverTimestamp() : null,
      intakeSubmittedAt: admin.firestore.FieldValue.serverTimestamp(),
      questionsMissing: missingLines(answers),
      answersValueCents,
      pricedFrom: serviceType === 'full' ? fb.use : 'flat',
      priceFlag: serviceType === 'full' ? fb.flag : null,
      serviceReview,
      intakeSource: body.source || 'main-site-intake',
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    };
    if (!existing.length) caseData.createdAt = admin.firestore.FieldValue.serverTimestamp();
    step = 'write-case';
    alertCaseId = ref.id;
    await ref.set(caseData, { merge: true });
    step = 'write-account';
    await db.collection('users').doc(uid).set({ currentCaseId: ref.id, paymentPlan: caseData.payment.plan, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });

    step = 'fee-checkout';
    const co = await createCheckout(stripe, db, {
      alertFn: 'submit-intake',
      serviceType, probateType: serviceType, accountingAddon: sel.accountingAddon || null,
      courtAppearance: sel.courtAppearance || null, hearing: sel.hearing,
      houseSale: ['npa', 'confirmation'].includes(sel.houseSale) ? sel.houseSale : null, houseSaleCount: sel.houseSaleCount || 1,
      paymentPlan: sel.paymentPlan === 'installments' ? 'installments' : 'full',
      customerEmail: email, caseId: ref.id, userId: uid, promoCode: sel.promoCode || null, source: 'intake', cancelPath: '/intake?canceled=true',
      // Decision 32 (W3-home): the portal flow's thank-you page (password set there) is in the client home
      ...(body.source === 'portal-intake' ? { successQuery: 'next=portal' } : {}),
      estateValueCents: fb.estateValueCents, feeAgreementRequestId: sel.feeAgreementRequestId || null, estateRange: fb.estateRange,
      pricedFrom: serviceType === 'full' ? fb.use : 'flat'
    }, settings);
    return { statusCode: 200, headers, body: JSON.stringify({ status: 'checkout', caseId: ref.id, url: co.url }) };
  } catch (err) {
    console.error('submit-intake error:', err.message);
    if (err.userFacing) return { statusCode: err.status || 400, headers, body: JSON.stringify({ error: err.message, code: err.code || null }) };
    // A server failure (database or Stripe), not a refusal of the client's own input: tell the office. Ids and a fixed
    // error kind only: never the error's text, a name, an address, an answer or an amount.
    await alertFailureLimited(caller.uid, 'pay_step_failed', 'Pay step: the server could not finish a press of the send or pay button', { fn: 'submit-intake', step, errorKind: errorKind(err), caseId: alertCaseId, uid: caller.uid });
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'We could not send your answers. Please try again. If it keeps happening, send us a message from your client portal.' }) };
  }
};
