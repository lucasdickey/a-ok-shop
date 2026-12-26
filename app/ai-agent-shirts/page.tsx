import Link from "next/link";
import MoreByTopic from "@/app/components/MoreByTopic";
import ChristmasOrderBy from "@/app/components/ChristmasOrderBy";
import ChristmasLateNote from "@/app/gift-guide/ChristmasLateNote";
import GiftPickCard from "@/app/gift-guide/GiftPickCard";
import { canadaSizesSentence } from "@/app/lib/agent-docs";
import { toCardProduct } from "@/app/lib/card-product";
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
  let position = 0;
  // On phones these two paragraphs follow the first shirt, so the first screen shows that shirt; from sm they
  // sit under the heading. Written into both places, with the other hidden, so that a screen reader
  // meets them where the eye does.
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

        {sections.map((section) => (
          <section key={section.id} aria-labelledby={`group-${section.id}`} className="mb-16 sm:mb-6">
            <h2
              id={`group-${section.id}`}
              className="display-heading scroll-mt-24 border-y-2 border-dashed border-dark py-2 text-3xl sm:py-3 md:text-4xl"
            >
              {section.title}
            </h2>
            <p className="mb-5 mt-3 max-w-2xl leading-relaxed sm:mb-8 sm:mt-4">{section.intro}</p>
            <ul className="grid grid-cols-1 gap-x-6 gap-y-10 sm:grid-cols-2 sm:gap-y-0 lg:grid-cols-4">
              {section.items.map((item) => {
                const index = position++;
                return (
                  <li key={item.product.id} className="flex flex-col sm:row-span-6 sm:grid sm:grid-cols-1 sm:grid-rows-subgrid sm:pb-10">
                    {/* As on the gift guide: colour, size and Add on the card. Only the first card is in a
                        phone's first screen, so only its photo is fetched ahead of the page. */}
                    <GiftPickCard
                      product={toCardProduct(item.product)}
                      index={index}
                      priority={index === 0}
                      sourceTag={AGENT_SHIRTS_SOURCE_TAG}
                    />
                    <p className="mt-4 text-sm leading-relaxed">{item.joke}</p>
                    {item.shippingNote ? <p className="mt-2 text-xs text-dark-light">{item.shippingNote}</p> : null}
                    {index === 0 ? <div className="mt-10 sm:hidden">{about}</div> : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}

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
