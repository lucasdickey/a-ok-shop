import Link from "next/link";
import MoreByTopic from "@/app/components/MoreByTopic";
import ChristmasOrderBy from "@/app/components/ChristmasOrderBy";
import ProductGroups from "@/app/components/ProductGroups";
import { canadaSizesSentence } from "@/app/lib/agent-docs";
import { formatCents } from "@/app/lib/free-shipping";
import {
  GIFT_GUIDE_DESCRIPTION,
  GIFT_GUIDE_PATH,
  GIFT_GUIDE_SOURCE_TAG,
  GIFT_GUIDE_TITLE,
  giftGuideSections,
} from "@/app/lib/gift-guide";
import { GIFT_GUIDE_SHARE_IMAGE, shareMetadata } from "@/app/lib/share";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, SHIPPING_REGION } from "@/app/lib/shipping";
import { deliveryTime, europeAlsoLines } from "@/app/lib/delivery-time";
import { itemListJsonLd, jsonLdText } from "@/app/lib/item-list";
import { agentSetLine } from "@/app/lib/sets-server";
import { openEuropeCountries } from "@/app/lib/europe";
import ChristmasLateNote from "./ChristmasLateNote";
import GiftGuideTracker from "./GiftGuideTracker";
import { GIFT_CARD_PATH, giftCardAmountsText, giftCardsOn } from "@/app/lib/gift-code";

/*
 * The gift guide: for someone buying a present for a person who works in AI or follows it
 * closely, who may not get the jokes themselves. Products and groups: app/lib/gift-guide.ts.
 * Delivery wording comes only from the shop's own Christmas line (ChristmasOrderBy) and
 * shipping settings; the guide promises nothing they don't.
 */

export const metadata = shareMetadata({
  path: GIFT_GUIDE_PATH,
  title: GIFT_GUIDE_TITLE,
  description: GIFT_GUIDE_DESCRIPTION,
  image: GIFT_GUIDE_SHARE_IMAGE,
});

export default function GiftGuidePage() {
  const sections = giftGuideSections();
  // The Christmas line reads every product on the page, as the cart reads its lines.
  const lines = sections.flatMap((section) => section.items.map((item) => ({ handle: item.product.handle })));
  const listed = sections.flatMap((section) => section.items.map((item) => item.product));
  const sets = agentSetLine();
  // Both shown in the header from sm, and after the first product on phones (ProductGroups).
  const about = (
    <>
      <p className="max-w-xl text-lg leading-relaxed">
        T-shirts and hoodies with jokes about how AI gets made: training, agents, very long documents, the
        occasional confident mistake. People who work in AI get them at a glance. You don&apos;t need to.
      </p>
      <p className="mt-4 max-w-xl text-lg leading-relaxed">
        For AI engineers, machine learning engineers,{" "}
        <Link href="/gifts-for-data-scientists">data scientists</Link> and researchers, and anyone who has
        explained a context window at dinner.
      </p>
      <p className="mt-4 max-w-xl text-lg leading-relaxed">
        They&apos;re grouped below by the kind of person they suit, and each joke is explained in one plain
        line. Everything is printed when you order.
      </p>
    </>
  );
  const giftCard = (
    <>
      {/* Only while the gift card switch is on (app/lib/gift-code.ts). */}
      {giftCardsOn() && (
        <p className="mt-4 max-w-xl text-lg leading-relaxed">
          An <Link href={GIFT_CARD_PATH}>A–OK gift card</Link> needs no shipping: it is a code you get as soon as you
          pay, to print or send on. {giftCardAmountsText()}.
        </p>
      )}
    </>
  );

  return (
    <GiftGuideTracker sourceTag={GIFT_GUIDE_SOURCE_TAG}>
      <div className="px-5 pb-10 pt-5 sm:px-8 sm:pt-10 lg:px-[4vw] lg:py-16">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdText(itemListJsonLd("Gifts for AI and ML engineers", GIFT_GUIDE_PATH, listed)) }}
        />
        <header className="mb-5 max-w-3xl sm:mb-12">
          <p className="micro">A–OK / Gifts for AI and ML engineers</p>
          <h1 className="display-heading mt-2 text-[min(11.5vw,56px)] sm:mt-4 sm:text-[clamp(56px,8vw,112px)]">
            Gifts for someone
            <br />
            <span className="text-primary">in AI.</span>
          </h1>
          <div className="mt-6 hidden sm:block">{about}</div>
          <ChristmasOrderBy placement="gift_guide" lines={lines} className="mt-6 max-w-xl" />
          <div className="hidden sm:block">{giftCard}</div>
        </header>

        <ProductGroups sections={sections} sourceTag={GIFT_GUIDE_SOURCE_TAG} about={<>{about}{giftCard}</>} />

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
              Shipping is free
              from {formatCents(FREE_SHIPPING_THRESHOLD_CENTS)}, and a flat {formatCents(FLAT_SHIPPING_CENTS)} below
              that.{europeAlsoLines() ? ` ${europeAlsoLines()}` : ""}
            </li>
            {sets && <li>{sets}</li>}
            {/* Only while the shop's Christmas line says an order may not arrive in time. */}
            <ChristmasLateNote lines={lines} />
            <li>
              Buying for a whole team? <Link href="/team-orders">Team orders</Link> ship to one address.
            </li>
            <MoreByTopic current="/gift-guide" />
          </ul>
        </section>
      </div>
    </GiftGuideTracker>
  );
}
