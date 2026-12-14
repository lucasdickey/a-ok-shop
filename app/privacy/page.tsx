import React from 'react';
import { shareMetadata } from '@/app/lib/share';

export const metadata = shareMetadata({
  path: '/privacy',
  title: 'Privacy Policy | A-OK',
  description: 'Privacy policy for A-OK',
});

export default function PrivacyPolicy() {
  return (
    <div className="receipt-doc">
      <p className="micro mb-4">A–OK / Privacy / Keep this receipt</p>
      <h1 className="display-heading">Privacy Policy</h1>

      <div className="prose prose-lg max-w-none">
        <p className="text-gray-600 mb-6">
          <strong>Effective Date:</strong> December 14, 2026
        </p>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">1. Information We Collect</h2>
          <p className="mb-4">
            When you purchase from One-Off Dev, Inc, doing business as A-OK, we collect information necessary to complete your order:
          </p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li><strong>Contact Information:</strong> Name, email address, phone number</li>
            <li><strong>Shipping Information:</strong> Delivery address</li>
            <li><strong>Payment Information:</strong> Processed securely by Stripe (we never store your card details)</li>
            <li><strong>Order History:</strong> Products purchased, order dates, and amounts</li>
            <li>
              <strong>Mailing List (only if you sign up):</strong> Your email address, when you signed up, the
              page you signed up on, and the wording you agreed to. To limit abuse, a scrambled form of your IP
              address is kept for up to an hour, never the address itself. US shoppers may also see a box at
              Stripe checkout about getting our emails; Stripe decides whether it starts ticked. If it is ticked
              when you pay for an order shipping to the US, we record the same details. If you unsubscribe, we
              keep your email address marked as unsubscribed so we never email you marketing again by mistake.
              Signing up again on our site, or a ticked box at a later Stripe checkout, doesn&apos;t undo that.
            </li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">2. How We Use Your Information</h2>
          <p className="mb-4">We use your information to:</p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>Process and fulfill your orders</li>
            <li>Send order confirmations and shipping updates</li>
            <li>
              Email new designs and offers to people who signed up for our mailing list, through an email
              service that sends on our behalf. Every one of these emails has an unsubscribe link.
            </li>
            <li>Respond to customer service inquiries</li>
            <li>Improve our products and services</li>
            <li>Comply with legal obligations</li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">3. Information Sharing</h2>
          <p className="mb-4">
            We share your information only with trusted partners necessary to fulfill your order:
          </p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li><strong>Payment Processor:</strong> Stripe processes all payments securely</li>
            <li><strong>Shipping Carriers:</strong> We share delivery information with shipping providers</li>
            <li><strong>Analytics:</strong> PostHog receives page views and site activity, including your IP
 address, so we can see how the store is used</li>
            <li><strong>AI Agents:</strong> When you shop via ChatGPT or other AI assistants, they facilitate
 your purchase on your behalf</li>
          </ul>
          <p className="mb-4">
            We <strong>never sell</strong> your personal information to third parties.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">4. Data Security</h2>
          <p className="mb-4">
            We implement industry-standard security measures to protect your information:
          </p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>All data transmitted via HTTPS encryption</li>
            <li>Payment data handled exclusively by PCI-compliant Stripe</li>
            <li>Regular security audits and monitoring</li>
            <li>Limited employee access to personal data</li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">5. Your Rights</h2>
          <p className="mb-4">You have the right to:</p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li><strong>Access:</strong> Request a copy of your personal data</li>
            <li><strong>Correction:</strong> Update or correct your information</li>
            <li><strong>Deletion:</strong> Request deletion of your account and data</li>
            <li><strong>Opt-out:</strong> Unsubscribe from marketing communications</li>
          </ul>
          <p className="mb-4">
            To exercise these rights, contact us at{' '}
            <a href="mailto:privacy@a-ok.ai" className="text-blue-600 hover:underline">
              privacy@a-ok.ai
            </a>
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">6. Cookies and Tracking</h2>
          <p className="mb-4">
            We use cookies and similar technologies to:
          </p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>Remember your cart contents</li>
            <li>
              Remember which Chaos Monkeys you asked us to print, using a random ID with no personal details.
              To keep those counts fair, we also store a scrambled form of your IP address, never the address itself.
            </li>
            <li>Analyze site traffic and usage patterns</li>
            <li>Improve site performance and user experience</li>
          </ul>
          <p className="mb-4">
            You can control cookies through your browser settings.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">7. AI-Powered Shopping</h2>
          <p className="mb-4">
            When you shop through AI assistants like ChatGPT:
          </p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>The AI agent facilitates your purchase on your behalf</li>
            <li>Your payment information is securely tokenized and never exposed</li>
            <li>We share order status updates with the AI platform to keep you informed</li>
            <li>Your conversation with the AI is subject to that platform&apos;s privacy policy</li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">8. Children&apos;s Privacy</h2>
          <p className="mb-4">
            Our service is not directed to children under 13. We do not knowingly collect personal
            information from children under 13.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">9. Changes to This Policy</h2>
          <p className="mb-4">
            We may update this privacy policy from time to time. We&apos;ll notify you of significant
            changes by email or by posting a notice on our website.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">10. Contact Us</h2>
          <p className="mb-4">
            If you have questions about this privacy policy, please contact us:
          </p>
          <div className="receipt-slip mb-6 p-6">
            <p className="mb-2">
              <strong>Email:</strong>{' '}
              <a href="mailto:privacy@a-ok.ai" className="text-blue-600 hover:underline">
                privacy@a-ok.ai
              </a>
            </p>
            <p className="mb-2">
              <strong>Website:</strong>{' '}
              <a href="https://a-ok.ai" className="text-blue-600 hover:underline">
                a-ok.ai
              </a>
            </p>
            <p>
              <strong>Mail:</strong> One-Off Dev, Inc, doing business as A-OK
            </p>
          </div>
        </section>

        <div className="mt-12 border-t-2 border-dashed border-dark pt-8">
          <p className="text-sm text-gray-500">
            This privacy policy was last updated on December 14, 2026.
          </p>
        </div>
      </div>
    </div>
  );
}
