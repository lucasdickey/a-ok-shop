import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
// The items' names are in this weight.
import "@/app/lib/headline-bold";
import { getStripeClient } from "@/app/lib/stripe-client";
import { isOrderRef, loadGiftCard, type GiftCard } from "@/app/lib/gift-card";
import { giftCardLookupAllowed } from "@/app/lib/gift-card-limit";
import PrintButton from "./PrintButton";
import { giftCardBusyMetadata, giftCardMetadata, giftCardNotFoundMetadata } from "./share";

/*
 * A card to print and hand over when a present is still on its way. Reached from the thank-you
 * pages and the agent order email by the order's Stripe id. What it may show, and why, is in
 * app/lib/gift-card.ts: item names, colours and pictures, never prices or the buyer's details.
 */

// Read from Stripe on every visit: an order's card is never built ahead of time or cached.
export const dynamic = "force-dynamic";

/**
 * The card for a reference, looked up once per request: the page's head and its body both use it
 * (React's cache), so a visit asks Stripe and counts against the lookup limit only once.
 */
const lookUpCard = cache(async (ref: string): Promise<GiftCard | "busy" | null> => {
  const stripe = getStripeClient();
  if (!stripe) return null;
  // Anything that isn't a Stripe order id is refused before Stripe is asked, and isn't counted.
  if (!isOrderRef(ref)) return null;
  // Each lookup asks Stripe, so a visitor (and the whole site) may make only so many (gift-card-limit.ts).
  // Checked before the lookup, so this answer says nothing about whether the order exists.
  if (!(await giftCardLookupAllowed(await headers()))) return "busy";
  return loadGiftCard(stripe, ref);
});

// Not indexed, no referrer, and a link preview with no picture or price (see ./share.ts). A
// reference with no card gets a plain "Gift card not found" title, never the card's own.
export async function generateMetadata(props: { params: Promise<{ ref: string }> }): Promise<Metadata> {
  const params = await props.params;
  const card = await lookUpCard(params.ref);
  if (card === "busy") return giftCardBusyMetadata;
  return card ? giftCardMetadata : giftCardNotFoundMetadata;
}

/** From this many lines, the printed list takes two columns so the note stays on one page. */
const TWO_COLUMNS_FROM = 4;
/** From this many lines, the printed list takes three columns, with smaller pictures and names. */
const THREE_COLUMNS_FROM = 7;

// When printing, only the card shows, on one page: no site header, footer, buttons or page colour.
// No ">" or quotes in here: React escapes them in a style tag, and the page would then differ
// between server and browser.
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

export default async function GiftCardPage(props: { params: Promise<{ ref: string }> }) {
  const params = await props.params;
  const card = await lookUpCard(params.ref);
  if (card === "busy") return <TooManyLookups />;
  if (!card) notFound();
  // Print only: how many columns the list takes on paper. The screen view is the same for every order.
  const printColumns = card.items.length >= THREE_COLUMNS_FROM ? 3 : card.items.length >= TWO_COLUMNS_FROM ? 2 : 1;
  const compact = printColumns === 3;

  return (
    <div className="gift-page px-5 py-12 sm:px-8 lg:py-16">
      <style>{PRINT_CSS}</style>
      <div className="mx-auto max-w-xl print:max-w-none">
        <div className="mb-8 space-y-4 print:hidden">
          <p>
            Print this and hand it over on the day. It shows what&apos;s coming, with no prices.
          </p>
          <div className="flex flex-col gap-4 sm:flex-row">
            <PrintButton />
            <Link href="/" className="btn btn-outline justify-between gap-6">
              Back to the shop <span aria-hidden="true">↗</span>
            </Link>
          </div>
        </div>

        <article className="gift-card receipt-slip px-6 py-8 sm:px-10 print:py-6">
          <p className="micro border-b border-dashed border-dark pb-4 text-center">A–OK / Apes On Keys</p>

          <h1 className={`display-heading mt-8 text-center text-[clamp(44px,10vw,72px)] print:mt-5 ${compact ? "print:text-[40px]" : "print:text-[52px]"}`}>
            A gift is
            <br />
            <span className="text-primary">on its way.</span>
          </h1>
          {/* True in every state (in the making, shipped or delivered): the shop doesn't reliably know which. */}
          <p className="mt-5 text-center print:mt-3">It&apos;s made to order, one at a time. This is what&apos;s coming:</p>

          {/* In print the list tightens: an order of four or more lines takes two columns, and one of
              seven or more takes three, with smaller pictures and names, so the note fits one Letter
              or A4 page; each item, and the buyer's message, stays whole on its page. */}
          <ul
            className={`mt-8 space-y-5 border-t-2 border-dashed border-dark pt-6 print:mt-5 print:space-y-3 print:pt-4 ${
              printColumns === 3
                ? "print:grid print:grid-cols-3 print:gap-3 print:space-y-0"
                : printColumns === 2
                  ? "print:grid print:grid-cols-2 print:gap-4 print:space-y-0"
                  : ""
            }`}
          >
            {card.items.map((item, index) => (
              <li key={`${item.name}-${item.color ?? ""}-${index}`} className={`flex items-center gap-5 print:break-inside-avoid ${compact ? "print:gap-3" : "print:gap-4"}`}>
                <div className={`relative h-24 w-24 shrink-0 overflow-hidden border border-dark bg-white ${compact ? "print:h-14 print:w-14" : "print:h-20 print:w-20"}`}>
                  {item.image && (
                    <Image src={item.image} alt="" fill className="object-contain" sizes="96px" />
                  )}
                </div>
                <div>
                  <p className={`font-display text-2xl font-bold uppercase leading-tight ${compact ? "print:text-sm" : "print:text-xl"}`}>{item.name}</p>
                  <p className="micro mt-1">
                    {[item.color, item.quantity > 1 ? `× ${item.quantity}` : ""].filter(Boolean).join(" · ")}
                  </p>
                </div>
              </li>
            ))}
          </ul>

          {/* The buyer's own note from checkout, as plain text (React escapes it); ph-no-capture keeps it out of analytics. */}
          {card.message && (
            <p className="ph-no-capture mt-10 whitespace-pre-line break-words border-t-2 border-dashed border-dark pt-6 text-center text-lg print:mt-6 print:break-inside-avoid print:pt-4">
              {card.message}
            </p>
          )}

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

function TooManyLookups() {
  return (
    <div className="gift-page px-5 py-12 sm:px-8 lg:py-16">
      <div className="mx-auto max-w-xl space-y-6">
        <h1 className="display-heading text-[clamp(36px,8vw,56px)]">Please hold.</h1>
        <p>Too many lookups from here lately. Wait a few minutes, then reload this page.</p>
        <Link href="/" className="btn btn-outline justify-between gap-6">
          Back to the shop <span aria-hidden="true">↗</span>
        </Link>
      </div>
    </div>
  );
}
