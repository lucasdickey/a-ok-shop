"use client";

import { Suspense, useEffect, useState } from "react";
import { giftCardPath, isOrderRef } from "@/app/lib/gift-card-link";
import { expressDeliveryTime, thankYouDeliverySteps, type DeliveryCountry } from "@/app/lib/delivery-time";
import { fetchOrderDelivery, type OrderDownloadLink } from "@/app/lib/order-ships-to";
import { SHIPPED_EMAIL_STEP, firstOpening, receiptEmailStep, receiptMoney, type OrderReceipt } from "@/app/lib/order-receipt";
import { DOWNLOAD_HELP_EMAIL, SHIPPING_COUNTRIES } from "@/app/lib/shipping";
import { ORDER_LOADING_SPOKEN, ORDER_WAIT_MS, orderSpoken, type OrderLookup } from "@/app/lib/order-spoken";
import { SITE_CONTACT_EMAIL } from "@/app/lib/site-jsonld";
import { forgetLastingSourceTag } from "@/app/lib/source-tag";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useCart } from "@/app/components/cart/CartProvider";
import OrderPicks from "@/app/components/OrderPicks";
import NewsletterSignup from "@/app/components/NewsletterSignup";

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * What happens next, with the delivery time for the countries this order could ship to. The wait to
 * place the order is the server's figure for this order (app/lib/placing-days.ts); unknown, it is
 * the wait for placing it by hand. An express order
 * has its own time. `receipt` is null when what was paid is unknown.
 */
function nextSteps(
  shipsTo: readonly DeliveryCountry[] | null,
  placingDays: number | null,
  downloadsOnly: boolean,
  receipt: OrderReceipt | null
): string[] {
  // Downloads alone: nothing is printed, shipped or tracked.
  if (downloadsOnly) {
    return ["Your download is above, ready now", "You'll receive an email with a link back to this page"];
  }
  const receiptEmail = receiptEmailStep(receipt?.total ?? null);
  return [
    ...(receiptEmail ? [receiptEmail] : []),
    ...(receipt?.express
      ? [expressDeliveryTime()]
      : [...thankYouDeliverySteps(placingDays ?? undefined, shipsTo ?? SHIPPING_COUNTRIES)]),
    SHIPPED_EMAIL_STEP,
  ];
}

/**
 * What was bought and what it cost, so a buyer can look up the size they picked. Anyone with this page's
 * link sees it, so it says nothing about who bought it or where it goes.
 */
function Receipt({ receipt, downloadsOnly }: { receipt: OrderReceipt; downloadsOnly: boolean }) {
  return (
    <div className="mt-3 border-t border-dashed border-dark">
      <h2 className="sr-only">What you ordered</h2>
      <ul>
        {receipt.lines.map((line, index) => (
          <li key={index} className="receipt-line">
            <span>
              {line.quantity} × {line.name}
              {line.detail && <span className="block font-bold">{line.detail}</span>}
            </span>
            <span>{receiptMoney(line.amountTotal)}</span>
          </li>
        ))}
      </ul>
      {!downloadsOnly && (
        <div className="receipt-line">
          <span>{receipt.express ? "Express shipping" : "Shipping"}</span>
          <span>{receipt.shipping > 0 ? receiptMoney(receipt.shipping) : "Free"}</span>
        </div>
      )}
      <div className="receipt-line font-bold">
        <span>Total, in US dollars</span>
        <span>{receiptMoney(receipt.total)}</span>
      </div>
      {receipt.discount > 0 && (
        <p className="mt-3 text-sm">Your code saved you {receiptMoney(receipt.discount)}, already taken off the prices above.</p>
      )}
      {receipt.tax > 0 && <p className="mt-3 text-sm">The total includes {receiptMoney(receipt.tax)} tax.</p>}
      <p className="mt-3 text-sm">Save this page: opening it again shows your order.</p>
    </div>
  );
}

/**
 * The order's downloads (app/lib/downloads.ts): a button for each, whose link works for an hour. An
 * expired one comes back here, where the lookup makes a new one. A null link means the shop couldn't
 * make one, and the buyer is told whom to write to.
 */
function Downloads({ downloads, orderId }: { downloads: readonly OrderDownloadLink[]; orderId: string }) {
  return (
    <div className="mt-6 border-t-2 border-dashed border-dark pt-4">
      <h2 className="micro font-normal">Your download</h2>
      <ul className="mt-3 space-y-3">
        {downloads.map((download) =>
          download.url ? (
            <li key={download.title}>
              <a href={download.url} className="btn btn-primary w-full justify-between gap-6">
                Download {download.title} <span aria-hidden="true">↓</span>
              </a>
            </li>
          ) : (
            <li key={download.title}>
              <p>
                Your link to {download.title} couldn&apos;t be made just now. Please email{" "}
                <a href={`mailto:${DOWNLOAD_HELP_EMAIL}`} className="underline">{DOWNLOAD_HELP_EMAIL}</a> with your order ID,{" "}
                {orderId}, and we&apos;ll sort it out.
              </p>
            </li>
          )
        )}
      </ul>
      <p className="mt-3 text-sm">
        One ZIP file. Each link works for an hour; open this page again, or the link in your email, for a fresh one.
      </p>
    </div>
  );
}

/** The spinner, for the eye only: the page's spoken line says that the order is loading. */
function Processing({ label }: { label: string }) {
  return (
    <div className="space-y-4 py-16 text-center" aria-hidden="true">
      <div className="mx-auto h-14 w-14 animate-spin rounded-full border-4 border-dark border-t-transparent motion-reduce:animate-none" />
      <p className="micro">{label}</p>
    </div>
  );
}

function CheckoutSuccessContent({ speak }: { speak: (words: string) => void }) {
  const searchParams = useSearchParams();
  const sessionId = searchParams.get("session_id");
  const { clearCart } = useCart();
  const [loading, setLoading] = useState(true);
  const [shipsTo, setShipsTo] = useState<DeliveryCountry[] | null>(null);
  const [placingDays, setPlacingDays] = useState<number | null>(null);
  const [downloads, setDownloads] = useState<OrderDownloadLink[]>([]);
  const [downloadsOnly, setDownloadsOnly] = useState(false);
  const [receipt, setReceipt] = useState<OrderReceipt | null>(null);
  const [lookup, setLookup] = useState<OrderLookup>("waiting");
  // Only a paid order is found, so "Paid" and "confirmed" wait for it. The other words fill the same room.
  const paid = lookup === "found";
  // True when the order lookup gave no answer: a download's button can't be shown, so the page says what to do.
  const lookupFailed = lookup === "failed";

  useEffect(() => {
    if (!sessionId) {
      setLoading(false);
      return;
    }
    const order = sessionId.slice(-12);
    if (firstOpening(order, () => window.localStorage)) {
      // Take what was paid for out of the cart: the saved one, whether or not the cart has read it yet, and the one on the page.
      clearCart(order);
      // The post or ad that brought this order has its credit; a later order on this device starts afresh.
      forgetLastingSourceTag();
    }
    let cancelled = false;
    // Where this order could ship (app/lib/order-ships-to.ts), so a US-only order reads the US time
    // alone. The spinner waits for it a little; an answer that comes later updates the steps, and with
    // none they name both countries, as before.
    const countries = fetchOrderDelivery(sessionId).then((found) => {
      if (cancelled) return;
      if (!found) {
        setLookup("failed");
        return;
      }
      setLookup("found");
      if (found.shipsTo) setShipsTo(found.shipsTo);
      if (found.placingDays !== null) setPlacingDays(found.placingDays);
      setDownloads(found.downloads);
      setDownloadsOnly(found.downloadsOnly);
      setReceipt(found.receipt);
    });
    Promise.all([wait(1000), Promise.race([countries, wait(ORDER_WAIT_MS)])]).then(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId, clearCart]);

  const spoken = orderSpoken(Boolean(sessionId), loading, lookup);
  useEffect(() => speak(spoken), [speak, spoken]);

  if (!sessionId) {
    return (
      <div className="mx-auto max-w-xl px-5 py-16 text-center">
        <p className="micro mb-4">Receipt not found</p>
        <h1 className="display-heading mb-4 text-6xl">Invalid order</h1>
        <p className="mb-8">
          No order information found. Please contact support if you completed a purchase.
        </p>
        <Link href="/" className="btn btn-primary">
          Return home
        </Link>
      </div>
    );
  }

  if (loading) {
    return <Processing label="Processing your order..." />;
  }

  return (
    <div className="px-5 py-12 sm:px-8 lg:py-16">
      <div className="mx-auto max-w-xl">
        <div className="receipt-slip px-6 py-8 sm:px-8">
          <p className="micro border-b border-dashed border-dark pb-4 text-center">
            A–OK / Order receipt
          </p>
          <div className="mx-auto mt-6 flex h-[110px] w-[110px] rotate-12 flex-col items-center justify-center rounded-full border-2 border-dark bg-primary text-center font-display text-2xl font-bold leading-none text-club-paper shadow-[5px_5px_0_#22221E]">
            {paid ? "PAID" : "A–OK"}
            <span className="mt-2 font-mono text-[8px] font-normal">GOOD DECISION.</span>
          </div>
          <h1 className="display-heading mt-6 text-center text-[clamp(52px,12vw,84px)]">
            Order
            <br />
            <span className="text-primary">{paid ? "confirmed" : "received"}<span className="period-pulse">.</span></span>
          </h1>
          <p className="mt-4 text-center">
            {paid ? "Thank you for your purchase from A-OK Shop." : "Thank you for your order from A-OK Shop."}
          </p>

          <div className="receipt-line mt-4 border-t border-dashed border-dark">
            <span>Order ID</span>
            <span>{sessionId.slice(-12)}</span>
          </div>

          {receipt && <Receipt receipt={receipt} downloadsOnly={downloadsOnly} />}

          {downloads.length > 0 && <Downloads downloads={downloads} orderId={sessionId.slice(-12)} />}
          {lookup === "waiting" && <p className="mt-4 text-sm">We&apos;re still loading your items.</p>}
          {lookupFailed && (
            <p className="mt-4 text-sm">
              We couldn&apos;t load your items just now. If you&apos;ve just paid, reload this page in a minute. If they, or
              a download you bought, still don&apos;t show, email us at the address below.
            </p>
          )}

          <h2 className="micro mt-6 border-t-2 border-dashed border-dark pt-4 font-normal">
            What happens next?
          </h2>
          <ul>
            {nextSteps(shipsTo, placingDays, downloadsOnly, receipt).map((step) => (
              <li key={step} className="receipt-line !justify-start">
                <span className="text-primary" aria-hidden="true">→</span>
                <span>{step}</span>
              </li>
            ))}
          </ul>
          {!downloadsOnly && (
            <p className="mt-4 text-sm">Each piece is made for you, so we can&apos;t change or cancel an order once it&apos;s paid.</p>
          )}
          <p className="mt-3 text-sm">
            Questions? Email{" "}
            <a href={`mailto:${SITE_CONTACT_EMAIL}`} className="underline">{SITE_CONTACT_EMAIL}</a> from the address you ordered
            with: no order number needed.
            {!downloadsOnly && (
              <>
                {" "}If your order is late or lost, or arrives damaged or wrong, see the{" "}
                <Link href="/returns" className="underline">Return Policy</Link>.
              </>
            )}
          </p>

          {/* Nothing is on its way for an order of downloads alone. */}
          {isOrderRef(sessionId) && !downloadsOnly && (
            <div className="mt-6 border-t-2 border-dashed border-dark pt-4">
              <h2 className="micro font-normal">Giving it as a gift?</h2>
              <p className="mt-2">
                Print a note to hand over while it&apos;s on its way. It shows what&apos;s coming, with no prices.
              </p>
              <p className="mt-2">
                If you wrote a gift note at checkout, we ask our print partner to print it on the packing slip, which shows
                no prices. They can&apos;t if they make your order at one of their backup sites, so print this one too to be
                sure.
              </p>
              <Link href={giftCardPath(sessionId)} className="btn btn-outline mt-4 justify-between gap-6">
                Print a gift note <span aria-hidden="true">↗</span>
              </Link>
            </div>
          )}

          <div className="mt-6 flex justify-between border-t-2 border-dashed border-dark pt-4 text-[15px] font-bold">
            <span>YOU BELONG HERE.</span>
            <span aria-hidden="true">✓</span>
          </div>
        </div>

        <NewsletterSignup source="checkout_success" className="relative mt-10 border-2 border-dark bg-club-paper p-5" />

        <div className="mt-10 flex flex-col justify-center gap-4 sm:flex-row">
          <Link href="/" className="btn btn-primary justify-between gap-6">
            Continue shopping <span aria-hidden="true">↗</span>
          </Link>
          <Link href="/gallery" className="btn btn-outline justify-between gap-6">
            View gallery <span aria-hidden="true">↗</span>
          </Link>
        </div>

        <OrderPicks orderRef={sessionId} />
      </div>
    </div>
  );
}

export default function CheckoutSuccessPage() {
  const [spoken, setSpoken] = useState(ORDER_LOADING_SPOKEN);
  return (
    <>
      {/* Outside Suspense, so it is on the page from the start: only a change to a line already there is spoken. */}
      <p role="status" className="sr-only">{spoken}</p>
      <Suspense fallback={<Processing label="Loading..." />}>
        <CheckoutSuccessContent speak={setSpoken} />
      </Suspense>
    </>
  );
}
