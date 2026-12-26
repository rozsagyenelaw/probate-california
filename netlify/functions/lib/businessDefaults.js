// Defaults for Rozsa's business questions, as she answered them on 2026-10-10 (notes/00-ROZSA-DECISIONS-2026-10-10.md).
// Same keys as src/config/businessDefaults.js and the portal's functions/businessDefaults.js.
// The live values are in Firestore config/business, which wins when a key is present.
module.exports = {
  filingBy: 'client',
  accountingTierRule: 'transactions', // decisions section 30
  contestedHearing: { offered: true, price: 600 }, // unchanged
  livingTrustOffers: 'keep-current',
  installmentExact: true,              // three payments add up exactly to the price
  payFromEstate: false,
  experienceClaim: '500+ Cases',
  payoutAccount: 'trust',              // takes effect with MyProbateCA's own Stripe account
  lastWeekdaySlot: '13:30',
  // Every client signs the fee agreement before paying (Rozsa, 12/26/2026). A missing field or unreadable settings mean ON.
  // To turn it off, write feeAgreementEnabled: false in config/business; never delete the field.
  feeAgreementEnabled: true
};
