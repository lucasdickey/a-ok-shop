import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getStripeClient } from "@/app/lib/stripe-client";
import { giftCardLookupAllowed } from "@/app/lib/gift-card-limit";
import {
  GIFT_CARD_PATH,
  giftCardDollars,
  giftCodeGroups,
  isCheckoutSessionId,
  issueGiftCode,
  type GiftCode,
  type GiftCodeAnswer,
} from "@/app/lib/gift-code";
import PrintButton from "@/app/gift/[ref]/PrintButton";
import ForgetSourceTag from "./ForgetSourceTag";

/*
 * The page Stripe sends a gift card buyer to: the code, on a card to print, in the gift note's
 * style (app/gift/[ref]/page.tsx). The code is made here or by the payment webhook, whichever
 * comes first, and only once Stripe shows the checkout paid (app/lib/gift-code.ts, issueGiftCode).
 * Reloading shows the same code. It doesn't read the gift card switch: with the switch off nobody can
 * open a checkout, so only a buyer who paid before it went off reaches a code here, and they keep
 * it. Any other address answers "not found", switch on or off.
 *
 * The address holds the checkout's id and the page shows a code worth money, so: no index, no
 * referrer, no picture in a link preview, the code kept out of analytics (ph-no-capture), and
 * the same per-visitor lookup limit as the gift note, since each visit asks Stripe.
 */

export const dynamic = "force-dynamic";

const TITLE = "An A–OK gift card";
export const metadata: Metadata = {
  title: `${TITLE} | A-OK`,
  description: "A gift card for a-ok.ai.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
  openGraph: { type: "website", title: TITLE, description: "A gift card for a-ok.ai." },
  twitter: { card: "summary", title: TITLE, description: "A gift card for a-ok.ai." },
};

// When printing, only the card shows: no site header, footer, buttons or page colour. No ">" or
// quotes in here: React escapes them in a style tag, and the page would differ between server and browser.
const PRINT_CSS = `
@page { margin: 14mm; }
@media print {
  html, body { background: #fff !important; }
  .receipt-sheet header, .receipt-sheet footer { display: none !important; }
  .receipt-sheet { min-height: 0 !important; border: 0 !important; box-shadow: none !important; }
  .receipt-sheet, .receipt-sheet main, .gift-page { padding: 0 !important; margin: 0 !important; max-width: none !important; }
  .gift-card { box-shadow: none !important; break-inside: avoid; }
  .gift-card::after { display: none; }
}
`;

type SearchParams = { session_id?: string | string[] };

export default async function GiftCardThanksPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sessionId = (await searchParams).session_id;
  if (!isCheckoutSessionId(sessionId)) notFound();
  const stripe = getStripeClient();
  if (!stripe) notFound();
  // Checked before the lookup, so this answer says nothing about whether the checkout exists.
  if (!(await giftCardLookupAllowed(await headers()))) {
    return <Notice title="Please hold.">Too many lookups from here lately. Wait a few minutes, then reload this page.</Notice>;
  }

  let answer: GiftCodeAnswer | null;
  try {
    answer = await issueGiftCode(stripe, sessionId);
  } catch (error) {
    console.error("Gift code not fetched:", error instanceof Error ? error.message : error);
    return (
      <Notice title="One moment.">
        We couldn&apos;t fetch your code just now. Reload this page in a minute. If it still doesn&apos;t show, write to
        info@a-ok.ai with your Stripe receipt.
      </Notice>
    );
  }

  if (!answer) notFound();
  if (answer.status === "unpaid") {
    return (
      <Notice title="Not paid yet.">
        Stripe hasn&apos;t confirmed this payment. If you paid, reload this page in a minute.
      </Notice>
    );
  }
  if (answer.status === "refunded") {
    return <Notice title="Refunded.">This gift card was refunded, so it has no code that works.</Notice>;
  }
  if (answer.status === "disputed") {
    return (
      <Notice title="Payment disputed.">
        This gift card&apos;s payment is disputed with the card&apos;s bank, so it has no code that works. If that&apos;s a
        mistake, write to info@a-ok.ai with your Stripe receipt.
      </Notice>
    );
  }
  if (answer.status === "off") {
    return (
      <Notice title="Turned off.">
        This gift card&apos;s code has been turned off. Write to info@a-ok.ai with your Stripe receipt and we&apos;ll look into it.
      </Notice>
    );
  }
  return <GiftCodeCard card={answer} />;
}

function GiftCodeCard({ card }: { card: GiftCode }) {
  const dollars = giftCardDollars(card.cents);
  const used = card.status === "used";

  return (
    <div className="gift-page px-5 py-12 sm:px-8 lg:py-16">
      <style>{PRINT_CSS}</style>
      {/* Only a paid card reaches here: its order carried the post's tag, so the device forgets it. */}
      <ForgetSourceTag />
      <div className="mx-auto max-w-xl print:max-w-none">
        <div className="mb-8 space-y-4 print:hidden">
          <p className="micro">A–OK / Gift card receipt</p>
          {used ? (
            <p>This code has been used on an order.</p>
          ) : (
            <>
              <p>
                Paid, thank you. Here&apos;s the code. Print the card below, or keep this page&apos;s address: it shows the
                code again. Stripe&apos;s receipt email doesn&apos;t include it.
              </p>
              <p>Anyone with the code can use it, so share it only with the person it&apos;s for.</p>
            </>
          )}
          <div className="flex flex-col gap-4 sm:flex-row">
            {!used && <PrintButton label="Print the card" />}
            <Link href="/" className="btn btn-outline justify-between gap-6">
              Back to the shop <span aria-hidden="true">↗</span>
            </Link>
          </div>
        </div>

        <article className="gift-card receipt-slip px-6 py-8 sm:px-10 print:py-6">
          <p className="micro border-b border-dashed border-dark pb-4 text-center">A–OK / Apes On Keys</p>

          <h1 className="display-heading mt-8 text-center text-[clamp(44px,10vw,72px)] print:mt-5 print:text-[52px]">
            {dollars}
            <br />
            <span className="text-primary">at A–OK.</span>
          </h1>
          <p className="mt-5 text-center print:mt-3">
            A gift card for a-ok.ai. Pick a tee, hoodie or cap, and enter this code at checkout:
          </p>

          {/* The code in groups of four; copying it gives the letters alone, as checkout takes them. */}
          <p
            className={`ph-no-capture mt-6 border-y-2 border-dashed border-dark py-5 text-center font-mono text-2xl font-bold tracking-wider sm:text-3xl ${used ? "line-through" : ""}`}
          >
            {giftCodeGroups(card.code).map((group, index) => (
              <span key={index} className={index > 0 ? "ml-3" : ""}>
                {group}
              </span>
            ))}
          </p>
          <p className="micro mt-4 text-center">
            {used ? "Used" : `One order with items of ${dollars} or more · No expiry`}
          </p>

          <div className="mt-10 grid gap-6 border-t-2 border-dashed border-dark pt-6 sm:grid-cols-2 print:mt-6 print:grid-cols-2 print:pt-4">
            <p className="micro flex items-end gap-2">
              To <span className="block h-6 flex-1 border-b border-dark" aria-hidden="true" />
            </p>
            <p className="micro flex items-end gap-2">
              From <span className="block h-6 flex-1 border-b border-dark" aria-hidden="true" />
            </p>
          </div>

          <p className="micro mt-8 text-center print:mt-5">a-ok.ai</p>
        </article>
      </div>
    </div>
  );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="gift-page px-5 py-12 sm:px-8 lg:py-16">
      <div className="mx-auto max-w-xl space-y-6">
        <p className="micro">A–OK / Gift card</p>
        <h1 className="display-heading text-[clamp(36px,8vw,56px)]">{title}</h1>
        <p>{children}</p>
        <Link href={GIFT_CARD_PATH} className="btn btn-outline justify-between gap-6">
          Gift cards <span aria-hidden="true">↗</span>
        </Link>
      </div>
    </div>
  );
}
