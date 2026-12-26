import React from 'react';
import { PRIVACY_DATE } from '@/app/lib/legal-dates';
import { shareMetadata } from '@/app/lib/share';
import { SOURCE_TAG_KEEP_DAYS } from '@/app/lib/source-tag';

/*
 * What the shop does with people's details, in plain words. Each line is checked against the code, so change
 * the two together: a new service that gets visitors' or buyers' details, or a new thing kept in the browser,
 * belongs here too (tests/privacy-page.test.ts).
 */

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
          <strong>Effective Date:</strong> {PRIVACY_DATE}
        </p>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">1. Information We Collect</h2>
          <p className="mb-4">
            When you use this site or buy from One-Off Dev, Inc, doing business as A-OK, we collect:
          </p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>
              <strong>Contact and delivery:</strong> Your name, email address and delivery address. Stripe may also
              ask for your billing address. We ask for a phone number only if you choose Express shipping.
            </li>
            <li>
              <strong>Payment:</strong> You pay through Stripe. We never get your full card number.
            </li>
            <li>
              <strong>Your order:</strong> What you bought, when, what it cost, and your gift note if you add one.
            </li>
            <li>
              <strong>Gift cards:</strong> When you start to buy a gift card, Stripe keeps its code and value with the
              record of that checkout, so we can show you the code again. When the code is used, Stripe&apos;s record of
              that order shows it too.
            </li>
            <li>
              <strong>How you got here:</strong> When you press Checkout or start to buy a gift card, we add to
              Stripe&apos;s record the country your connection seems to be in, whether you or an AI agent opened the
              checkout, the random number our
              visit counter PostHog gave your browser, and the tag of the post or link that brought you, if there is
              one. This lets us match an order to any visits PostHog counted before it.
            </li>
            <li>
              <strong>Limits on codes, checkouts and order pages:</strong> To limit abuse, we keep your IP address for
              up to a day when you win a discount code in our game, for up to ten minutes when you open a thank-you
              page, a printable gift note or a gift card checkout, and for up to a minute when you press Checkout, or
              an AI assistant does it for you.
            </li>
          </ul>
          <p className="mb-4">
            <strong>Mailing list, only if you sign up:</strong> We keep your email address, when you signed up, the
            page you signed up on, and the wording you agreed to. To limit abuse, a scrambled form of your IP address
            is kept for up to an hour, never the address itself.
          </p>
          <p className="mb-4">
            US shoppers may also see a box at Stripe checkout about getting our emails; Stripe decides whether it
            starts ticked. If it is ticked when you pay for an order shipping to the US, we record the same details
            and the order&apos;s Stripe reference.
          </p>
          <p className="mb-4">
            If you unsubscribe, we keep that record, marked as unsubscribed, so we never email you marketing again by
            mistake. Signing up again on our site, or a ticked box at a later Stripe checkout, doesn&apos;t undo that.
            Only the button on your own unsubscribe link&apos;s page does.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">2. How We Use Your Information</h2>
          <p className="mb-4">We use your information to:</p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>Take your payment, and print and deliver your order</li>
            <li>Email you about your order, such as the tracking details when it ships</li>
            <li>
              Email new designs and offers to people who signed up for our mailing list, through an email
              service, which gets your email address. Every one of these emails has an unsubscribe link.
            </li>
            <li>Answer you when you write to us</li>
            <li>
              Check, when you start to buy a gift card, that your connection seems to be in the US, the only place we
              sell them
            </li>
            <li>See which pages, posts and links people come from and buy from, so we can improve the shop</li>
            <li>Comply with legal obligations</li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">3. Who Gets It</h2>
          <p className="mb-4">These companies get some of your information because of the work they do for the shop:</p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>
              <strong>Stripe</strong> takes payments. It gets your payment details and everything else you enter at
              checkout.
            </li>
            <li>
              <strong>Printful</strong> prints and ships our orders. It gets the name and address the order goes to,
              your email address, your phone number if you gave one, what to print, what you paid for it, and your
              gift note. The carrier that delivers the parcel gets the delivery details.
            </li>
            <li>
              <strong>Resend</strong> sends the shop&apos;s order emails: yours, such as the one with tracking
              details, and ours, which can include your order, name, contact details, address and gift note. The
              company that runs our email gets ours too, and anything you write to us.
            </li>
            <li>
              <strong>Vercel</strong> runs this website, so every visit passes through it, IP address included. It
              also counts visits for us: the page, the site you came from, your rough location, and your type of
              device and browser. The gallery page can also load pictures from our art experiment&apos;s own site,
              self-replicating-art.vercel.app, which Vercel runs too and which then gets your IP address.
            </li>
            <li>
              <strong>PostHog</strong> shows us how the shop is used. It gives your browser a random visitor number,
              and gets the pages you open, the site you came from, what you do here (such as clicks, items added to
              your cart and game wins), your type of device and browser, your screen size, language and time zone, and
              your IP address, which it can use to work out your rough location. This goes straight from your browser
              to PostHog&apos;s own address, us.i.posthog.com, so an ad blocker can stop it (section 6).
            </li>
            <li>
              <strong>A database service</strong> stores the mailing list, the limits in section 1, print requests
              (section 6), orders paid by AI assistants (section 7) and order reference numbers. The mailing list and
              print requests have no set end date.
            </li>
            {/* Not in the code: the owner connects Claude to these services outside the shop. True connected or not. */}
            <li>
              <strong>Anthropic</strong> runs Claude, the AI assistant that helps us run the shop. When we connect
              Claude to a service we use, such as Stripe or our email, it can read what that service holds about you:
              for example your name, email address, delivery address and order, and anything you wrote to us. Stripe
              never shows it your full card number.
            </li>
          </ul>
          <p className="mb-4">
            We <strong>never sell</strong> your personal information to third parties.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">4. Data Security</h2>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>This site uses HTTPS, so what you send through it is encrypted on the way</li>
            <li>Card payments are handled by Stripe, which is PCI-compliant</li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">5. Your Rights</h2>
          <p className="mb-4">You have the right to:</p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li><strong>Access:</strong> Request a copy of your personal data</li>
            <li><strong>Correction:</strong> Update or correct your information</li>
            <li><strong>Deletion:</strong> Request deletion of your data (the shop has no customer accounts)</li>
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
            We keep these in your browser, as cookies or in its storage:
          </p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>Your cart</li>
            <li>
              Your PostHog visitor number, with the first page you opened and the site you came from, in a cookie that
              lasts a year and in your browser&apos;s storage
            </li>
            <li>
              The tag of the post, ad or link that brought you here, such as &ldquo;x01&rdquo;. We use it for up to{' '}
              {SOURCE_TAG_KEEP_DAYS} days, to see which ones lead to orders. After you order, it is gone once you close
              the tab.
            </li>
            <li>
              A random ID, in a cookie that lasts a year, if you ask us to print a Chaos Monkey. With that ID, our
              database keeps which ones you asked for and a scrambled form of your IP address, never the address
              itself, to keep the counts fair.
            </li>
            <li>
              The last characters of your recent order references, so that opening a thank-you page again
              doesn&apos;t empty your cart
            </li>
            <li>
              Until you close the tab: the color and size you last picked, the country your connection seems to be
              in, the tag above, PostHog&apos;s number for the tab, and what you last took to checkout, with the last
              characters of its reference
            </li>
          </ul>
          <p className="mb-4">What you can do about it:</p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>
              Use an ad blocker that stops PostHog. PostHog then doesn&apos;t learn which pages you open or what you do
              here, and the shop works the same. Some blockers still let your browser load PostHog&apos;s settings and
              program files, which shows it your IP address. Many also stop Vercel&apos;s visit count. Your browser
              still makes a visitor number, and pressing Checkout still adds it to Stripe&apos;s record.
            </li>
            <li>
              Clear this site&apos;s data in your browser settings. That removes everything in the list above from
              your browser, your cart too. Your next visit gets a new visitor number.
            </li>
            <li>
              Blocking cookies doesn&apos;t stop your visit from being counted, and the shop doesn&apos;t respond to
              &ldquo;Do Not Track&rdquo; signals.
            </li>
            <li>
              Turning off JavaScript stops both PostHog and Vercel&apos;s visit count, but the cart and checkout need
              it.
            </li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">7. AI-Powered Shopping</h2>
          <p className="mb-4">
            When you shop through AI assistants like ChatGPT:
          </p>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>
              The assistant sends us what you want to buy, and may send your name, email and delivery
              address
            </li>
            <li>
              You pay on Stripe&apos;s page, or the assistant pays with a payment token from Stripe. Either way, we
              never get your full card number.
            </li>
            <li>
              If the assistant pays, we also keep the order, with any name, email and address it sent, in our database for
              30 days
            </li>
            <li>
              The assistant gets our answer to its request, such as the order number and total. We don&apos;t send
              the company behind it updates on your order.
            </li>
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
          <p className="mb-4">
            <strong>Notice of {PRIVACY_DATE}:</strong> We rewrote this policy in plainer words, with more detail on who
            gets your information, how visits are counted, and what is kept in your browser.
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
              <strong>Company:</strong> One-Off Dev, Inc, doing business as A-OK
            </p>
          </div>
        </section>

        <div className="mt-12 border-t-2 border-dashed border-dark pt-8">
          <p className="text-sm text-gray-500">
            This privacy policy was last updated on {PRIVACY_DATE}.
          </p>
        </div>
      </div>
    </div>
  );
}
