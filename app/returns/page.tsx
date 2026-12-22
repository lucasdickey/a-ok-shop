import React from 'react';
import { RETURNS_DATE } from '@/app/lib/legal-dates';
import { shareMetadata } from '@/app/lib/share';

export const metadata = shareMetadata({
  path: '/returns',
  title: 'Return Policy | A-OK',
  description: 'Return and refund policy for A-OK',
});

export default function ReturnPolicy() {
  return (
    <div className="receipt-doc">
      <p className="micro mb-4">A–OK / Returns / Keep this receipt</p>
      <h1 className="display-heading">Return & Refund Policy</h1>

      <div className="prose prose-lg max-w-none">
        <p className="text-gray-600 mb-6">
          <strong>Effective Date:</strong> {RETURNS_DATE}
        </p>

        <p className="mb-6">
          We want you to love your A-OK purchase! Please read our return policy carefully before
          ordering.
        </p>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">Just-In-Time Manufacturing</h2>
          <div className="mb-6 border-2 border-l-8 border-dark border-l-primary bg-club-yellow p-6">
            <p className="text-lg font-semibold mb-2">No Returns or Exchanges</p>
            <p className="mb-4">
              Because we use <strong>just-in-time manufacturing</strong>, each product is made
              specifically for you when you order. We hold no stock, so a returned item would have
              nowhere to go. We don&apos;t accept returns or exchanges.
            </p>
            <p className="mb-0">
              If your item arrives damaged or misprinted, or isn&apos;t the item you ordered, we&apos;ll
              refund it (see below).
            </p>
          </div>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">Cancellations</h2>
          <p className="mb-4">
            Each piece is made for you, so we <strong>don&apos;t change or cancel an order</strong> once
            it&apos;s paid.
          </p>
          <p className="mb-4">
            But if your order won&apos;t reach you within the delivery time on our{' '}
            <a href="/shipping" className="text-blue-600 hover:underline">Shipping page</a>, and it
            hasn&apos;t shipped yet, you can cancel it for a full refund: email info@a-ok.ai.
          </p>
          <p className="mb-4">
            Please double-check your size, color, and shipping address before completing your purchase.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">Lost Packages</h2>
          <p className="mb-4">
            If your package hasn&apos;t arrived by the end of the delivery time on our{' '}
            <a href="/shipping" className="text-blue-600 hover:underline">Shipping page</a>, email
            info@a-ok.ai within the next ten days. If you do, and the carrier has lost it, we&apos;ll
            send the lost items again at no cost to you, or refund any we can&apos;t send again. This
            doesn&apos;t cover a package that tracking shows as delivered.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">Damaged, Misprinted or Wrong Items</h2>
          <p className="mb-4">
            If your item arrives damaged or misprinted, or isn&apos;t the item you ordered, we&apos;ll refund it:
          </p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>Email a photo of the item to returns@a-ok.ai</li>
            <li>Write from the email address you ordered with: no order number needed</li>
            <li>Keep the item: there is nothing to send back</li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">AI-Powered Purchases</h2>
          <p className="mb-4">
            If you purchased through an AI assistant (like ChatGPT):
          </p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>The same policy applies: no returns or exchanges</li>
            <li>A damaged, misprinted or wrong item is refunded the same way, on a photo of it</li>
            <li>
              Write from the email address on the order: no order number needed. If the order has no email
              address, send its order number instead
            </li>
            <li>Email the photo to returns@a-ok.ai</li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">Contact Us</h2>
          <p className="mb-4">
            Have questions about returns? We&apos;re here to help!
          </p>
          <div className="receipt-slip mb-6 p-6">
            <p className="mb-2">
              <strong>Returns Email:</strong>{' '}
              <a href="mailto:returns@a-ok.ai" className="text-blue-600 hover:underline">
                returns@a-ok.ai
              </a>
            </p>
            <p className="mb-2">
              <strong>General Support:</strong>{' '}
              <a href="mailto:info@a-ok.ai" className="text-blue-600 hover:underline">
                info@a-ok.ai
              </a>
            </p>
            <p className="mb-2">
              <strong>Website:</strong>{' '}
              <a href="https://a-ok.ai" className="text-blue-600 hover:underline">
                a-ok.ai
              </a>
            </p>
            <p className="mb-2">
              <strong>Response Time:</strong> Within 24-48 hours (Monday-Friday)
            </p>
          </div>
        </section>

        <div className="mt-12 border-t-2 border-dashed border-dark pt-8">
          <p className="text-sm text-gray-500">
            This return policy was last updated on {RETURNS_DATE}.
          </p>
          <p className="text-sm text-gray-500 mt-2">
            We reserve the right to refuse a refund request that doesn&apos;t meet this policy.
          </p>
        </div>
      </div>
    </div>
  );
}
