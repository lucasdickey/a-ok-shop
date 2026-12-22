import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { shareMetadata } from "@/app/lib/share";
import {
  GIFT_CARD_AMOUNTS_CENTS,
  GIFT_CARD_PATH,
  GIFT_CARD_TERMS,
  GIFT_CARD_TERMS_PATH,
  giftCardAmountsText,
  giftCardDollars,
  giftCardsOn,
} from "@/app/lib/gift-code";
import BuyGiftCard from "./BuyGiftCard";

/*
 * Where a shopper buys a gift card (app/lib/gift-code.ts). "Not found" while the switch is off.
 * The list under "Before you buy" is the card's terms in short (GIFT_CARD_TERMS), shown before
 * anyone pays.
 */

export async function generateMetadata(): Promise<Metadata> {
  if (!giftCardsOn()) return {};
  return shareMetadata({
    path: GIFT_CARD_PATH,
    title: "Gift card | A-OK",
    description: `An A–OK gift card for ${giftCardAmountsText()}: a code you get as soon as you pay, to print or send on.`,
  });
}

export default function GiftCardPage() {
  if (!giftCardsOn()) notFound();
  const choices = GIFT_CARD_AMOUNTS_CENTS.map((cents) => ({ cents, label: `a ${giftCardDollars(cents)} card` }));

  return (
    <div className="px-5 py-10 sm:px-8 lg:px-[4vw] lg:py-16">
      <header className="mb-10 max-w-3xl">
        <p className="micro">A–OK / Gift card</p>
        <h1 className="display-heading mt-4 text-[clamp(56px,8vw,112px)]">
          The A–OK
          <br />
          <span className="text-primary">gift card.</span>
        </h1>
        <p className="mt-6 max-w-xl text-lg leading-relaxed">
          Everything here is printed when it&apos;s ordered, so it takes a while to arrive. A gift card doesn&apos;t. Pay,
          and the next page shows a code to print on a card or send on. They pick the design, color and size.
        </p>
        <p className="mt-4 max-w-xl text-lg leading-relaxed">
          {giftCardAmountsText()}, sold in the US only. Or see the <Link href="/gift-guide">gift guide</Link> for something to wrap.
        </p>
      </header>

      <section aria-label="Choose an amount" className="mb-12 max-w-3xl">
        <BuyGiftCard choices={choices} />
      </section>

      <section aria-labelledby="before-you-buy" className="receipt-slip max-w-3xl">
        <h2 id="before-you-buy" className="micro border-b border-dashed border-dark pb-3">
          Before you buy
        </h2>
        <ul className="mt-4 space-y-3 text-sm leading-relaxed">
          {GIFT_CARD_TERMS.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p className="mt-4 text-sm leading-relaxed">
          The full terms are on our <Link href={GIFT_CARD_TERMS_PATH}>Terms page</Link>.
        </p>
      </section>
    </div>
  );
}
