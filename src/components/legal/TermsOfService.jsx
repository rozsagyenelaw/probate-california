import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Scale } from 'lucide-react';
import { Helmet } from 'react-helmet-async';
import ClientLoginButton from '../common/ClientLoginButton';

const TermsOfService = () => {
  const navigate = useNavigate();

  return (
    <>
      <Helmet>
        <title>Terms of Service | California Probate Services | MyProbateCA</title>
        <meta name="description" content="Terms of Service for MyProbateCA flat-fee probate services. Learn about our limited scope representation, pricing, refund policy, and client responsibilities." />
        <link rel="canonical" href="https://myprobateca.com/terms" />
        <meta name="robots" content="index, follow" />
      </Helmet>
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <header className="bg-white shadow-sm">
        <div className="max-w-4xl mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <button
              onClick={() => navigate(-1)}
              className="flex items-center text-gray-600 hover:text-gray-900"
            >
              <ArrowLeft className="h-5 w-5 mr-2" />
              Back
            </button>
            <div className="flex items-center">
              <div className="bg-blue-900 p-2 rounded-lg mr-2">
                <Scale className="h-5 w-5 text-white" />
              </div>
              <span className="font-semibold text-gray-900">California Probate</span>
            </div>
            <ClientLoginButton tone="light" compact />
          </div>
        </div>
      </header>

      {/* Content */}
      <main className="max-w-4xl mx-auto px-4 py-8">
        <div className="bg-white rounded-xl shadow-sm p-8">
          <h1 className="text-3xl font-bold text-gray-900 mb-2">Terms of Service</h1>
          <p className="text-gray-500 mb-8">Law Offices of Rozsa Gyene | Last Updated: December 2026</p>

          <div className="prose max-w-none">
            <section className="mb-8">
              <h2 className="text-xl font-semibold text-gray-900 mb-4">1. Service Description</h2>
              <p className="text-gray-700 mb-4">
                The Law Offices of Rozsa Gyene ("we," "us," or "our") provides flat-fee probate document preparation services with attorney review for California residents. Our services include:
              </p>
              <ul className="list-disc pl-6 text-gray-700 space-y-2 mb-4">
                <li>Preparation of probate petition and supporting documents</li>
                <li>Attorney review of all court filings</li>
                <li>Preparation of the notice for newspaper publication (you arrange and pay for the publication)</li>
                <li>Preparation of inventory and appraisal forms</li>
                <li>Creditor claim management guidance</li>
                <li>Preparation of the petition for final distribution (a final accounting, if one is needed, is a separate add-on)</li>
                <li>Online dashboard access for case tracking</li>
              </ul>
            </section>

            <section className="mb-8">
              <h2 className="text-xl font-semibold text-gray-900 mb-4">2. Limited Scope Representation</h2>
              <p className="text-gray-700 mb-4">
                Our services constitute <strong>limited scope representation</strong> for document preparation. This means:
              </p>
              <ul className="list-disc pl-6 text-gray-700 space-y-2 mb-4">
                <li>We prepare court documents based on information you provide</li>
                <li>You are responsible for filing documents with the court</li>
                <li>You are responsible for appearing at court hearings (or purchasing our court appearance add-on)</li>
                <li>We do not represent you in contested matters without separate agreement</li>
                <li>This service is designed for uncontested probate cases where all heirs agree on distribution</li>
              </ul>
              <p className="text-gray-700 mb-4">
                Our flat fee does not include court filing fees, newspaper publication costs, probate referee fees, or bond premiums, which are paid directly to third parties.
              </p>
            </section>

            <section className="mb-8">
              <h2 className="text-xl font-semibold text-gray-900 mb-4">3. Pricing and Payment Terms</h2>
              <p className="text-gray-700 mb-4">Our services are offered at the following flat rates:</p>
              <ul className="list-disc pl-6 text-gray-700 space-y-2 mb-4">
                <li><strong>Simplified Probate:</strong> $2,495 (for a primary residence worth up to $750,000)</li>
                <li><strong>Full Probate:</strong> by the value of the property that goes through probate: up to $1,000,000, $3,995; over $1,000,000 up to $2,000,000, $5,995; over $2,000,000, $7,995. Your fee is never more than Probate Code section 10810 allows.</li>
                <li><strong>Court Appearance (Remote):</strong> $500 per hearing</li>
                <li><strong>Court Appearance (Contested/Complex):</strong> $600 per hearing</li>
                <li><strong>Final Accounting, if one is needed:</strong> $995 for fewer than 50 transactions; $1,995 for 50 or more</li>
                <li><strong>House Sale Papers:</strong> $995 when the home is sold by Notice of Proposed Action; $1,495 when the court must confirm the sale (per property)</li>
              </ul>
              <p className="text-gray-700 mb-4">
                <strong>Payment Options:</strong>
              </p>
              <ul className="list-disc pl-6 text-gray-700 space-y-2 mb-4">
                <li>Pay in full at time of service</li>
                <li>Split into 3 monthly payments at no additional cost</li>
                <li>Klarna, if it is offered to you at checkout (subject to Klarna's approval and Klarna's own terms)</li>
              </ul>
            </section>

            <section className="mb-8">
              <h2 className="text-xl font-semibold text-gray-900 mb-4">4. Refund Policy</h2>
              <p className="text-gray-700 mb-4">
                Your written fee agreement, which you sign before you pay, has the full refund terms. In short:
              </p>
              <ul className="list-disc pl-6 text-gray-700 space-y-2 mb-4">
                <li><strong>Nothing is earned when you pay:</strong> No part of the fee is non-refundable. The flat fee is earned in stages, as the work described in your fee agreement is completed.</li>
                <li><strong>If the work ends early:</strong> If the representation ends for any reason before the work is finished, we promptly refund everything you paid that has not been earned, and tell you in writing which stage was reached and how much is refunded.</li>
                <li><strong>If we cannot take your case:</strong> If we decide, before we deliver your completed petition to you for signature and filing, that we cannot take your matter (for example, because it is contested or is not a case this service handles), we refund the entire amount you paid. No administrative fee is kept.</li>
                <li><strong>Court appearances:</strong> If no hearing is held, or we do not appear, the appearance fee is refunded in full.</li>
              </ul>
              <p className="text-gray-700 mb-4">
                If these terms and your signed fee agreement differ, your fee agreement controls.
              </p>
            </section>

            <section className="mb-8">
              <h2 className="text-xl font-semibold text-gray-900 mb-4">5. Client Responsibilities</h2>
              <p className="text-gray-700 mb-4">As our client, you agree to:</p>
              <ul className="list-disc pl-6 text-gray-700 space-y-2 mb-4">
                <li>Provide accurate and complete information about the decedent, estate, heirs, and assets</li>
                <li>Respond to our requests for information or clarification within 10 business days</li>
                <li>File documents with the court as instructed</li>
                <li>Meet all court-imposed deadlines</li>
                <li>Notify us promptly of any disputes, objections, or changes to case circumstances</li>
                <li>Maintain confidentiality of your login credentials</li>
              </ul>
            </section>

            <section className="mb-8">
              <h2 className="text-xl font-semibold text-gray-900 mb-4">6. Malpractice Insurance and Liability</h2>
              <p className="text-gray-700 mb-4">
                The Law Offices of Rozsa Gyene carries professional liability (malpractice) insurance. Nothing in these Terms of Service or on this website limits our liability to you for professional malpractice (Rule 1.8.8(a) of the California Rules of Professional Conduct).
              </p>
            </section>

            <section className="mb-8">
              <h2 className="text-xl font-semibold text-gray-900 mb-4">7. Governing Law</h2>
              <p className="text-gray-700 mb-4">
                These Terms of Service are governed by the laws of the State of California. Any disputes arising from these terms or our services shall be resolved in the courts of Los Angeles County, California.
              </p>
            </section>

            <section className="mb-8">
              <h2 className="text-xl font-semibold text-gray-900 mb-4">8. Changes to Terms</h2>
              <p className="text-gray-700 mb-4">
                We reserve the right to modify these Terms of Service at any time. Changes will be effective upon posting to this website. Your continued use of our services after changes constitutes acceptance of the modified terms.
              </p>
            </section>

            <section className="mb-8">
              <h2 className="text-xl font-semibold text-gray-900 mb-4">9. Contact Information</h2>
              <div className="bg-gray-50 rounded-lg p-6">
                <p className="font-semibold text-gray-900 mb-2">Law Offices of Rozsa Gyene</p>
                <p className="text-gray-700">California State Bar #208356</p>
                <p className="text-gray-700">Phone: <a href="tel:+18183374071" className="text-blue-600 hover:underline">818-337-4071</a></p>
                <p className="text-gray-700">Email: <a href="mailto:rozsa@myprobateca.com" className="text-blue-600 hover:underline">rozsa@myprobateca.com</a></p>
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
    </>
  );
};

export default TermsOfService;
