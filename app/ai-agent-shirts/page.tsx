import Link from "next/link";
import MoreByTopic from "@/app/components/MoreByTopic";
import ChristmasOrderBy from "@/app/components/ChristmasOrderBy";
import ProductGroups from "@/app/components/ProductGroups";
import ChristmasLateNote from "@/app/gift-guide/ChristmasLateNote";
import { canadaSizesSentence } from "@/app/lib/agent-docs";
import { deliveryTime, europeAlsoLines } from "@/app/lib/delivery-time";
import { openEuropeCountries } from "@/app/lib/europe";
import { formatCents } from "@/app/lib/free-shipping";
import { itemListJsonLd, jsonLdText } from "@/app/lib/item-list";
import {
  AGENT_SHIRTS_DESCRIPTION,
  AGENT_SHIRTS_PATH,
  AGENT_SHIRTS_SOURCE_TAG,
  AGENT_SHIRTS_TITLE,
  agentShirtsSections,
} from "@/app/lib/agent-shirts";
import { AGENT_SHIRTS_SHARE_IMAGE, shareMetadata } from "@/app/lib/share";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, SHIPPING_REGION } from "@/app/lib/shipping";
import AgentShirtsTracker from "./AgentShirtsTracker";

/*
 * AI agent shirts: the shop's tees and hoodies about AI agents, for the people who build them, each
 * with one plain line on the joke. Products and groups: app/lib/agent-shirts.ts. Built like the LLM
 * shirts page and the gift guide, with their cards and Add. Delivery wording comes only from the
 * shop's own delivery code and Christmas line; the page promises nothing they don't.
 */

export const metadata = shareMetadata({
  path: AGENT_SHIRTS_PATH,
  title: AGENT_SHIRTS_TITLE,
  description: AGENT_SHIRTS_DESCRIPTION,
  image: AGENT_SHIRTS_SHARE_IMAGE,
});

export default function AgentShirtsPage() {
  const sections = agentShirtsSections();
  // The Christmas line reads every product on the page, as the cart reads its lines.
  const lines = sections.flatMap((section) => section.items.map((item) => ({ handle: item.product.handle })));
  const listed = sections.flatMap((section) => section.items.map((item) => item.product));
  // Shown under the heading from sm, and after the first product on phones (ProductGroups).
  const about = (
    <>
      <p className="max-w-xl text-lg leading-relaxed">
        T-shirts and hoodies about AI agents, for the people who build them and sit with them while they run. Each takes a
        real part of the job (a run that goes on for days, a context that gets squeezed, an orchestrator
        handing out tasks) and puts it on a shirt, most often with the ape living through it.
      </p>
      <p className="mt-4 max-w-xl text-lg leading-relaxed">
        One line under each says what it&apos;s about. Everything is printed when you order.
      </p>
    </>
  );

  return (
    <AgentShirtsTracker sourceTag={AGENT_SHIRTS_SOURCE_TAG}>
      <div className="px-5 pb-10 pt-5 sm:px-8 sm:pt-10 lg:px-[4vw] lg:py-16">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdText(itemListJsonLd("AI agent t-shirts", AGENT_SHIRTS_PATH, listed)) }}
        />
        <header className="mb-5 max-w-3xl sm:mb-12">
          <p className="micro">A–OK / AI agent t-shirts</p>
          {/* On phones, as large as fits on one line. */}
          <h1 className="display-heading mt-2 text-[min(11.5vw,56px)] sm:mt-4 sm:text-[clamp(56px,8vw,112px)]">
            AI agent <span className="text-primary">t-shirts.</span>
          </h1>
          <div className="mt-6 hidden sm:block">{about}</div>
          <ChristmasOrderBy placement="agent_shirts" lines={lines} className="mt-6 max-w-xl" />
        </header>

        <ProductGroups sections={sections} sourceTag={AGENT_SHIRTS_SOURCE_TAG} about={about} />

        <section aria-labelledby="before-you-order" className="receipt-slip max-w-3xl">
          <h2 id="before-you-order" className="micro border-b border-dashed border-dark pb-3">
            Before you order
          </h2>
          <ul className="mt-4 space-y-3 text-sm leading-relaxed">
            <li>{deliveryTime()}</li>
            <li>
              Each piece is printed for your order, so there are no returns or exchanges, only a refund if it arrives damaged, misprinted or wrong (
              <Link href="/returns">returns</Link>). Each product page lists its sizes.
            </li>
            <li>
              We ship to {SHIPPING_REGION}.{" "}
              {openEuropeCountries().length === 0
                ? "A few pieces ship to US addresses only, marked above."
                : "A few pieces don't ship to Canada, marked above."}
              {canadaSizesSentence()}{" "}
              Shipping is free from {formatCents(FREE_SHIPPING_THRESHOLD_CENTS)}, and a flat{" "}
              {formatCents(FLAT_SHIPPING_CENTS)} below that.{europeAlsoLines() ? ` ${europeAlsoLines()}` : ""}
            </li>
            {/* Only while the shop's Christmas line says an order may not arrive in time. */}
            <ChristmasLateNote lines={lines} />
            <MoreByTopic current="/ai-agent-shirts" />
          </ul>
        </section>
      </div>
    </AgentShirtsTracker>
  );
}
