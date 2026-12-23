import Link from "next/link";
import MoreByTopic from "@/app/components/MoreByTopic";
import ChristmasOrderBy from "@/app/components/ChristmasOrderBy";
import ChristmasLateNote from "@/app/gift-guide/ChristmasLateNote";
import GiftPickCard from "@/app/gift-guide/GiftPickCard";
import { canadaSizesSentence } from "@/app/lib/agent-docs";
import { toCardProduct } from "@/app/lib/card-product";
import {
  DATA_SCIENTISTS_DESCRIPTION,
  DATA_SCIENTISTS_PATH,
  DATA_SCIENTISTS_SOURCE_TAG,
  DATA_SCIENTISTS_TITLE,
  dataScientistsSections,
} from "@/app/lib/data-scientist-gifts";
import { deliveryTime, europeAlsoLines } from "@/app/lib/delivery-time";
import { openEuropeCountries } from "@/app/lib/europe";
import { formatCents } from "@/app/lib/free-shipping";
import { itemListJsonLd, jsonLdText } from "@/app/lib/item-list";
import { DATA_SCIENTISTS_SHARE_IMAGE, shareMetadata } from "@/app/lib/share";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, SHIPPING_REGION } from "@/app/lib/shipping";
import DataScientistsTracker from "./DataScientistsTracker";

/*
 * Gifts for data scientists: tees and a hoodie whose joke a data scientist gets, each with one plain
 * line. Products and groups: app/lib/data-scientist-gifts.ts. Built like the AI agent shirts and LLM
 * shirts pages, with the gift guide's cards and Add. Delivery wording comes only from the shop's own
 * delivery code and Christmas line; the page promises nothing they don't.
 */

export const metadata = shareMetadata({
  path: DATA_SCIENTISTS_PATH,
  title: DATA_SCIENTISTS_TITLE,
  description: DATA_SCIENTISTS_DESCRIPTION,
  image: DATA_SCIENTISTS_SHARE_IMAGE,
});

export default function DataScientistsPage() {
  const sections = dataScientistsSections();
  // The Christmas line reads every product on the page, as the cart reads its lines.
  const lines = sections.flatMap((section) => section.items.map((item) => ({ handle: item.product.handle })));
  const listed = sections.flatMap((section) => section.items.map((item) => item.product));
  let position = 0;

  return (
    <DataScientistsTracker sourceTag={DATA_SCIENTISTS_SOURCE_TAG}>
      <div className="px-5 py-10 sm:px-8 lg:px-[4vw] lg:py-16">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: jsonLdText(itemListJsonLd("Gifts for data scientists", DATA_SCIENTISTS_PATH, listed)),
          }}
        />
        <header className="mb-12 max-w-3xl">
          <p className="micro">A–OK / Gifts for data scientists</p>
          <h1 className="display-heading mt-4 text-[clamp(56px,8vw,112px)]">
            Gifts for a data <span className="text-primary">scientist.</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed">
            T-shirts and a hoodie with jokes about the work itself: data that drifts once a model is in use, values that go
            missing, a loss curve that settles in the wrong dip, a search for the nearest match. A data
            scientist reads each one at a glance.
          </p>
          <p className="mt-4 max-w-xl text-lg leading-relaxed">
            You don&apos;t have to: one line under each says what the joke is. Everything is printed when you
            order.
          </p>
          <ChristmasOrderBy placement="data_scientists" lines={lines} className="mt-6 max-w-xl" />
        </header>

        {sections.map((section) => (
          <section key={section.id} aria-labelledby={`group-${section.id}`} className="mb-16 sm:mb-6">
            <h2
              id={`group-${section.id}`}
              className="display-heading scroll-mt-24 border-y-2 border-dashed border-dark py-3 text-3xl md:text-4xl"
            >
              {section.title}
            </h2>
            <p className="mb-8 mt-4 max-w-2xl leading-relaxed">{section.intro}</p>
            <ul className="grid grid-cols-1 gap-x-6 gap-y-10 sm:grid-cols-2 sm:gap-y-0 lg:grid-cols-4">
              {section.items.map((item) => {
                const index = position++;
                return (
                  <li key={item.product.id} className="flex flex-col sm:row-span-6 sm:grid sm:grid-cols-1 sm:grid-rows-subgrid sm:pb-10">
                    {/* As on the gift guide: colour, size and Add on the card. No card is in a phone's
                        first screen, so none of their photos is fetched ahead of the page. */}
                    <GiftPickCard
                      product={toCardProduct(item.product)}
                      index={index}
                      priority={false}
                      sourceTag={DATA_SCIENTISTS_SOURCE_TAG}
                    />
                    <p className="mt-4 text-sm leading-relaxed">{item.joke}</p>
                    {item.shippingNote ? <p className="mt-2 text-xs text-dark-light">{item.shippingNote}</p> : null}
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
                ? "Any piece or color that ships to US addresses only is marked above."
                : "Any piece or color that doesn't ship to Canada is marked above."}
              {canadaSizesSentence()}{" "}
              Shipping is free from {formatCents(FREE_SHIPPING_THRESHOLD_CENTS)}, and a flat{" "}
              {formatCents(FLAT_SHIPPING_CENTS)} below that.{europeAlsoLines() ? ` ${europeAlsoLines()}` : ""}
            </li>
            {/* Only while the shop's Christmas line says an order may not arrive in time. */}
            <ChristmasLateNote lines={lines} />
            <MoreByTopic current="/gifts-for-data-scientists" />
          </ul>
        </section>
      </div>
    </DataScientistsTracker>
  );
}
