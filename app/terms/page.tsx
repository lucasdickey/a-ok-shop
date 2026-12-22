import { shareMetadata } from '@/app/lib/share';
import { deliveryTime, europeAlsoLines, expressCostLine, expressDeliveryTime } from '@/app/lib/delivery-time';
import { formatCents } from '@/app/lib/free-shipping';
import { TERMS_DATE } from '@/app/lib/legal-dates';
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, SHIPPING_REGION } from '@/app/lib/shipping';
import React from 'react';

export const metadata = shareMetadata({
  path: '/terms',
  title: 'Terms of Service | A-OK',
  description: 'Terms of service for A-OK',
});

export default function TermsOfService() {
  return (
    <div className="receipt-doc">
      <p className="micro mb-4">A–OK / Terms / Keep this receipt</p>
      <h1 className="display-heading">Terms of Service</h1>

      <div className="prose prose-lg max-w-none">
        <p className="text-gray-600 mb-6">
          <strong>Effective Date:</strong> {TERMS_DATE}
        </p>

        <p className="mb-6">
          Welcome to A-OK! This website and shop are run by One-Off Dev, Inc, doing business as
          A-OK (&quot;A-OK&quot;, &quot;we&quot; or &quot;us&quot;). By accessing or using our website and services, you
          agree to be bound by these Terms of Service. Please read them carefully.
        </p>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">1. Acceptance of Terms</h2>
          <p className="mb-4">
            By purchasing from A-OK, whether through our website, mobile app, or via AI-powered
            assistants like ChatGPT, you agree to these terms and conditions. If you do not agree,
            please do not use our services.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">2. Products and Services</h2>
          <p className="mb-4">
            A-OK sells AI-inspired streetwear and merchandise. We strive to display our products
            as accurately as possible, but we cannot guarantee that colors, designs, or specifications
            will be exactly as shown on your device.
          </p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>All prices are in USD unless otherwise stated</li>
            <li>We reserve the right to modify prices at any time</li>
            <li>Product availability is subject to change</li>
            <li>We reserve the right to limit quantities on any product</li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">3. Ordering and Payment</h2>
          <p className="mb-4">
            <strong>Order Acceptance:</strong> Your order is an offer to purchase. We reserve the
            right to accept or decline any order for any reason.
          </p>
          <p className="mb-4">
            <strong>Payment:</strong> All payments are processed securely by Stripe. We accept major
            credit cards and other payment methods as displayed at checkout.
          </p>
          <p className="mb-4">
            <strong>Pricing Errors:</strong> If we discover a pricing error after you&apos;ve placed an
            order, we&apos;ll notify you and give you the option to cancel or pay the correct price.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">4. AI-Powered Shopping</h2>
          <p className="mb-4">
            When you shop via AI assistants (such as ChatGPT):
          </p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>The AI acts as your agent to facilitate the purchase</li>
            <li>You authorize the AI to access product information and create checkout sessions</li>
            <li>Payment is securely tokenized and processed by Stripe</li>
            <li>You are responsible for verifying order details before completing purchase</li>
            <li>The AI platform&apos;s terms of service also apply to your interaction with the assistant</li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">5. Shipping and Delivery</h2>
          <p className="mb-4">
            We currently ship to {SHIPPING_REGION}. Every item is printed or
            embroidered when you order it, and the delivery times below include that.
          </p>
          {/* The same sentence as the checkout note and order email, from app/lib/delivery-time.ts.
              If its figures change, move the last-updated line at the end of these terms too. */}
          <p className="mb-4">{deliveryTime()}</p>
          <p className="mb-4">
            A few items and colors ship to the US only, because they can&apos;t reach Canada in
            that time, or we don&apos;t yet know that they can. Their product pages say so.
          </p>
          <p className="mb-4">
            The delivery times are our print partner&apos;s estimates. All of these times are
            estimates, not guarantees.
          </p>
          <p className="mb-4">
            Standard shipping in {SHIPPING_REGION} is a flat {formatCents(FLAT_SHIPPING_CENTS)} per order, and
            free on orders of {formatCents(FREE_SHIPPING_THRESHOLD_CENTS)} or more, counted on the
            item subtotal before any discount code. Checkout shows the shipping charge before you
            pay.{europeAlsoLines() ? ` ${europeAlsoLines()}` : ''} Except as our Return Policy says,
            we are not responsible for delays caused by shipping carriers, customs, or circumstances
            beyond our control.
          </p>
          <p className="mb-4">
            {expressCostLine()} {expressDeliveryTime()}
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">6. Returns and Refunds</h2>
          <p className="mb-4">
            See our <a href="/returns" className="text-blue-600 hover:underline">Return Policy</a>{' '}
            for complete details. In summary:
          </p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>No returns or exchanges: each item is printed to order, and we hold no stock</li>
            <li>
              If an item arrives damaged or misprinted, or isn&apos;t the item you ordered, email a photo
              of it and we&apos;ll refund it
            </li>
            <li>
              Refunds issued to original payment method; a gift card&apos;s part comes back as a new code (see
              section 16)
            </li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">7. Intellectual Property</h2>
          <p className="mb-4">
            All content on A-OK, including designs, logos, text, and images, is the property
            of A-OK or its licensors and is protected by copyright and trademark laws.
          </p>
          <p className="mb-4">
            You may not use, reproduce, or distribute any content from our site without written
            permission.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">8. User Accounts</h2>
          <p className="mb-4">
            If we offer user accounts in the future:
          </p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>You are responsible for maintaining account security</li>
            <li>You must provide accurate information</li>
            <li>You must be at least 13 years old to create an account</li>
            <li>We reserve the right to terminate accounts that violate these terms</li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">9. Prohibited Uses</h2>
          <p className="mb-4">You may not use our services to:</p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>Violate any laws or regulations</li>
            <li>Infringe on intellectual property rights</li>
            <li>Transmit malware or harmful code</li>
            <li>Engage in fraudulent activities</li>
            <li>Harass, abuse, or harm others</li>
            <li>Attempt to gain unauthorized access to our systems</li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">10. Limitation of Liability</h2>
          <p className="mb-4">
            To the fullest extent permitted by law, A-OK shall not be liable
            for any indirect, incidental, special, consequential, or punitive damages, including loss
            of profits, data, or goodwill, arising from your use of our services.
          </p>
          <p className="mb-4">
            Our total liability for any claim arising from these terms shall not exceed the amount
            you paid for the product or service in question.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">11. Indemnification</h2>
          <p className="mb-4">
            You agree to indemnify and hold harmless A-OK, its affiliates, and its employees
            from any claims, damages, liabilities, and expenses arising from your use of our services
            or violation of these terms.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">12. Governing Law</h2>
          <p className="mb-4">
            These terms are governed by the laws of the United States and the State of California,
            without regard to conflict of law principles. Any disputes shall be resolved in the courts
            of California.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">13. Changes to Terms</h2>
          <p className="mb-4">
            We reserve the right to modify these terms at any time. We&apos;ll notify you of significant
            changes by posting a notice on our website or sending an email. Your continued use of our
            services after changes constitutes acceptance of the new terms.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">14. Severability</h2>
          <p className="mb-4">
            If any provision of these terms is found to be unenforceable, the remaining provisions
            shall remain in full effect.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">15. Contact Information</h2>
          <p className="mb-4">
            For questions about these Terms of Service, please contact us:
          </p>
          <div className="receipt-slip mb-6 p-6">
            <p className="mb-2">
              <strong>Business:</strong> One-Off Dev, Inc, doing business as A-OK
            </p>
            <p className="mb-2">
              <strong>Email:</strong>{' '}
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
              <strong>Twitter:</strong>{' '}
              <a href="https://x.com/apesonkeys" className="text-blue-600 hover:underline" target="_blank" rel="noopener noreferrer">
                @apesonkeys
              </a>
            </p>
          </div>
        </section>

        {/*
          The gift card's terms, as the owner approved them (14 December 2026), shown whether or not
          gift cards are on sale: a code already sold keeps working after the switch goes off. The
          buying page's "Before you buy" list (GIFT_CARD_TERMS in app/lib/gift-code.ts) is these in
          short and links here; change the two together.
        */}
        <section id="gift-cards" className="mb-8 scroll-mt-24">
          <h2 className="text-2xl font-semibold mb-4">16. Gift card terms</h2>
          <p className="mb-4">
            <strong>What it is.</strong> An A-OK gift card is a code worth $25, $50 or $100, in US
            dollars, off one order at a-ok.ai. It is sold by One-Off Dev, Inc, doing business as A-OK.
          </p>
          <p className="mb-4">
            <strong>Using it.</strong> Enter the code at checkout. It works on one order whose items
            come to at least the card&apos;s value: a $50 card on an order of $50 or more in items. The
            full value comes off the items, so none of it is left over. Shipping and any tax are
            charged as usual. It can&apos;t be used together with another discount code.
          </p>
          <p className="mb-4">
            <strong>No expiry, no fees.</strong> The card doesn&apos;t expire, and there are no fees of
            any kind.
          </p>
          <p className="mb-4">
            <strong>Cash.</strong> It can&apos;t be exchanged for cash, except where the law requires it.
          </p>
          <p className="mb-4">
            <strong>Where.</strong> Gift cards are sold in the US, in US dollars, for use at a-ok.ai.
          </p>
          <p className="mb-4">
            <strong>Refunds.</strong> Once a gift card has been used, it can&apos;t be refunded. If you
            haven&apos;t used it, write to us and we&apos;ll refund it to the card you paid with; the code
            then stops working.
          </p>
          <p className="mb-4">
            <strong>If an order is refunded.</strong> If an order paid partly with a gift card is
            refunded, for example because an item arrived damaged, we send a new code for the gift
            card&apos;s part.
          </p>
          <p className="mb-4">
            <strong>Keep it safe.</strong> Anyone who has the code can use it, so share it only with
            the person it&apos;s for. The page you saw after paying shows the code again: keep its
            address. If you lose the code, write to{' '}
            <a href="mailto:info@a-ok.ai" className="text-blue-600 hover:underline">
              info@a-ok.ai
            </a>{' '}
            with your Stripe receipt and we&apos;ll look it up. We can&apos;t replace a code that
            someone else has already used.
          </p>
          <p className="mb-4">
            <strong>Changes.</strong> We may update these terms. A change never lowers the value of a
            card already sold, and never adds an expiry date or a fee to it.
          </p>
          <p className="mb-4">
            <strong>Questions.</strong>{' '}
            <a href="mailto:info@a-ok.ai" className="text-blue-600 hover:underline">
              info@a-ok.ai
            </a>
          </p>
        </section>

        <div className="mt-12 border-t-2 border-dashed border-dark pt-8">
          <p className="text-sm text-gray-500">
            These terms of service were last updated on {TERMS_DATE}.
          </p>
          <p className="text-sm text-gray-500 mt-2">
            By using A-OK, you acknowledge that you have read, understood, and agree to be bound
            by these Terms of Service.
          </p>
        </div>
      </div>
    </div>
  );
}
