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
  LLM_SHIRTS_DESCRIPTION,
  LLM_SHIRTS_PATH,
  LLM_SHIRTS_SOURCE_TAG,
  LLM_SHIRTS_TITLE,
  llmShirtsSections,
} from "@/app/lib/llm-shirts";
import { LLM_SHIRTS_SHARE_IMAGE, shareMetadata } from "@/app/lib/share";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, SHIPPING_REGION } from "@/app/lib/shipping";
import LlmShirtsTracker from "./LlmShirtsTracker";

/*
 * LLM shirts: the shop's tees and hoodie about how large language models work and fail, each with
 * one plain line on the joke. Products and groups: app/lib/llm-shirts.ts. Built like the gift guide,
 * with its cards and Add. Delivery wording comes only from the shop's own delivery code and
 * Christmas line; the page promises nothing they don't.
 */

export const metadata = shareMetadata({
  path: LLM_SHIRTS_PATH,
  title: LLM_SHIRTS_TITLE,
  description: LLM_SHIRTS_DESCRIPTION,
  image: LLM_SHIRTS_SHARE_IMAGE,
});

export default function LlmShirtsPage() {
  const sections = llmShirtsSections();
  // The Christmas line reads every product on the page, as the cart reads its lines.
  const lines = sections.flatMap((section) => section.items.map((item) => ({ handle: item.product.handle })));
  const listed = sections.flatMap((section) => section.items.map((item) => item.product));
  // Shown under the heading from sm, and after the first product on phones (ProductGroups).
  const about = (
    <>
      <p className="max-w-xl text-lg leading-relaxed">
        T-shirts and a hoodie about large language models, for people who talk to one all day. Each takes a real idea (a
        context window, a temperature setting, a hallucination) and has the ape live through it.
      </p>
      <p className="mt-4 max-w-xl text-lg leading-relaxed">
        One line under each says what it&apos;s about. Everything is printed when you order.
      </p>
    </>
  );

  return (
    <LlmShirtsTracker sourceTag={LLM_SHIRTS_SOURCE_TAG}>
      <div className="px-5 pb-10 pt-5 sm:px-8 sm:pt-10 lg:px-[4vw] lg:py-16">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdText(itemListJsonLd("LLM joke t-shirts", LLM_SHIRTS_PATH, listed)) }}
        />
        <header className="mb-5 max-w-3xl sm:mb-12">
          <p className="micro">A–OK / LLM joke t-shirts</p>
          <h1 className="display-heading mt-2 text-[min(11.5vw,56px)] sm:mt-4 sm:text-[clamp(56px,8vw,112px)]">
            LLM joke <span className="text-primary">t-shirts.</span>
          </h1>
          <div className="mt-6 hidden sm:block">{about}</div>
          <ChristmasOrderBy placement="llm_shirts" lines={lines} className="mt-6 max-w-xl" />
        </header>

        <ProductGroups sections={sections} sourceTag={LLM_SHIRTS_SOURCE_TAG} about={about} />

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
            <MoreByTopic current="/llm-shirts" />
          </ul>
        </section>
      </div>
    </LlmShirtsTracker>
  );
}
