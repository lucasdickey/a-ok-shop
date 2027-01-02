import Link from "next/link";
import { canadaSizesSentence } from "@/app/lib/agent-docs";
import { BUSINESS_DAYS_LINE, deliveryTime, europeAlsoLines, expressCostLine, expressDeliveryTime } from "@/app/lib/delivery-time";
import { openEuropeCountries } from "@/app/lib/europe";
import { EXPRESS_PLACING_BUSINESS_DAYS, placingBusinessDays } from "@/app/lib/placing-days";
import { formatCents } from "@/app/lib/free-shipping";
import { agentSetLine } from "@/app/lib/sets-server";
import { shareMetadata } from "@/app/lib/share";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, SHIPPING_REGION } from "@/app/lib/shipping";

/*
 * The shipping page (/shipping): where the shop ships, what it costs and how long it takes, for
 * shoppers and for Google's shopping review, which looks for a shipping page that matches checkout.
 * Every figure comes from the code checkout charges by (app/lib/shipping.ts) and the sentence the
 * checkout note and order email use (app/lib/delivery-time.ts), so the page can't drift from them.
 * Its times count the wait to place an order with Printful as the agents page does: dropped only once
 * every product on sale reaches Printful with nobody placing it (app/lib/placing-days.ts). The express
 * time always keeps the wait, as express checkout does (EXPRESS_PLACING_BUSINESS_DAYS).
 * It states no return rule of its own: that lives on the Return Policy page.
 */

export const metadata = shareMetadata({
  path: "/shipping",
  title: "Shipping | A-OK",
  description: `Where A-OK ships, what shipping costs and how long delivery takes. Free shipping from ${formatCents(
    FREE_SHIPPING_THRESHOLD_CENTS
  )}.`,
});

export default function ShippingPage() {
  const europe = europeAlsoLines();
  const sets = agentSetLine();
  const placingDays = placingBusinessDays();
  return (
    <div className="receipt-doc">
      <p className="micro mb-4">A–OK / Shipping / Keep this receipt</p>
      <h1 className="display-heading">Shipping</h1>

      <div className="prose prose-lg max-w-none">
        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">Where we ship</h2>
          <p className="mb-4">
            We ship to {SHIPPING_REGION}.{" "}
            {openEuropeCountries().length === 0
              ? "A few items and colors ship to US addresses only; their product pages say so, and checkout offers only the countries your cart can go to."
              : "A few items and colors don't ship to Canada; their product pages say so, and checkout offers only the countries your cart can go to."}
            {canadaSizesSentence()}
            {europe ? ` ${europe}` : ""}
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">What it costs</h2>
          <ul className="list-disc pl-6 mb-4 space-y-2">
            <li>
              Orders of {formatCents(FREE_SHIPPING_THRESHOLD_CENTS)} or more ship free, counted on the items
              before any discount code.
            </li>
            <li>Below that, standard shipping is a flat {formatCents(FLAT_SHIPPING_CENTS)} per order.</li>
            <li>{expressCostLine()}</li>
            {sets && <li>{sets}</li>}
            <li>Prices and shipping are in US dollars, and the shipping charge shows at checkout before you pay.</li>
            <li>
              We normally print Canadian orders in Canada, so there&apos;s normally no duty or import tax to pay on delivery.
              If yours has to come from outside Canada, the carrier may ask you for tax, duty and a handling fee.
            </li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">How long it takes</h2>
          <p className="mb-4">Every piece is printed or embroidered for your order. {deliveryTime(placingDays)}</p>
          <p className="mb-4">{expressDeliveryTime(EXPRESS_PLACING_BUSINESS_DAYS)}</p>
          <p className="mb-4">
            {BUSINESS_DAYS_LINE} These times are our print partner&apos;s estimates, not guarantees.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">Returns, damaged and lost items</h2>
          <p className="mb-4">
            See our <Link href="/returns">Return Policy</Link>.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">Questions</h2>
          <p className="mb-4">
            Email <a href="mailto:info@a-ok.ai">info@a-ok.ai</a>. About an order, write from the address you
            ordered with: no order number needed.
          </p>
        </section>
      </div>
    </div>
  );
}
