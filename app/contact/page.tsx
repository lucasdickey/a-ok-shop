import Link from "next/link";
import { shareMetadata } from "@/app/lib/share";
import { CONTACT_PATH, SITE_CONTACT_EMAIL, SITE_LEGAL_NAME } from "@/app/lib/site-jsonld";

/*
 * The contact page (/contact): who runs the shop and every way to reach it, on one page the footer links
 * from every page. Google's Merchant Center rules ask that a shop's contact details be easy to find and
 * the same in its footer, its contact page and Merchant Center, and recommend a page that says who is
 * behind the shop. It gives only what the site already publishes: the addresses the footer, the Terms,
 * the Return Policy and the privacy page give, the X profile the footer links, and the company name as
 * the Terms write it. The shop publishes no phone number or street address, so this page gives neither.
 * It states no policy of its own: the refund rule and shipping times live on their own pages.
 */

export const metadata = shareMetadata({
  path: CONTACT_PATH,
  title: "Contact | A-OK",
  description: `How to reach A-OK, the shop of Apes On Keys, run by ${SITE_LEGAL_NAME}: email ${SITE_CONTACT_EMAIL}.`,
});

export default function ContactPage() {
  return (
    <div className="receipt-doc">
      <p className="micro mb-4">A–OK / Contact / Keep this receipt</p>
      <h1 className="display-heading">Contact</h1>

      <div className="prose prose-lg max-w-none">
        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">Email us</h2>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>
              Orders, sizes and anything else: <a href={`mailto:${SITE_CONTACT_EMAIL}`}>{SITE_CONTACT_EMAIL}</a>.
              Include your order number if you have one.
            </li>
            <li>
              An item arrived damaged, misprinted or wrong: email a photo of it to{" "}
              <a href="mailto:returns@a-ok.ai">returns@a-ok.ai</a>, with your order number (see the{" "}
              <Link href="/returns">Return Policy</Link>).
            </li>
            <li>
              Your data and the mailing list: <a href="mailto:privacy@a-ok.ai">privacy@a-ok.ai</a> (see the{" "}
              <Link href="/privacy">Privacy Policy</Link>).
            </li>
          </ul>
          <p className="mb-4">
            We&apos;re also on X as{" "}
            <a href="https://x.com/apesonkeys" target="_blank" rel="noopener noreferrer">
              @apesonkeys
            </a>
            .
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">Who runs this shop</h2>
          <p className="mb-4">
            A-OK is the shop of Apes On Keys, which makes tees and hoodies with jokes for people who build with AI.
            The shop is run by {SITE_LEGAL_NAME}, doing business as A-OK (see the{" "}
            <Link href="/terms">Terms of Service</Link>).
          </p>
          <p className="mb-4">
            Every piece is printed or embroidered for its order by our print partner, who ships it to you. We hold no
            stock. Where we ship, what it costs and how long it takes are on the <Link href="/shipping">Shipping</Link>{" "}
            page.
          </p>
        </section>
      </div>
    </div>
  );
}
