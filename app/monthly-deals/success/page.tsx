"use client";

import { useEffect, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { giftCardPath, isOrderRef } from "@/app/lib/gift-card-link";
import { useCart } from "@/app/components/cart/CartProvider";
import OrderPicks from "@/app/components/OrderPicks";
import { deliveryTime } from "@/app/lib/delivery-time";
import { SHIPPED_EMAIL_STEP, firstOpening, receiptEmailStep } from "@/app/lib/order-receipt";
import type { ShippingCountry } from "@/app/lib/shipping";
import { forgetLastingSourceTag } from "@/app/lib/source-tag";
import { SITE_CONTACT_EMAIL } from "@/app/lib/site-jsonld";
import { ORDER_LOADING_SPOKEN, ORDER_SLOW, ORDER_WAIT_MS, orderSpoken } from "@/app/lib/order-spoken";

// What the order lookup answers (app/lib/order-summary.ts): items and amounts, nothing about the buyer.
type OrderSummary = {
  lines: { name: string; size?: string; color?: string; quantity: number; amountTotal: number }[];
  currency: string;
  amountSubtotal: number;
  amountShipping: number;
  amountTax: number;
  amountDiscount: number;
  amountTotal: number;
  // Where this order's checkout let it ship: the US only for the deal hoodie (app/lib/us-only.ts).
  shipsTo: ShippingCountry[];
  /** Business days to allow for placing the order (app/lib/placing-days.ts); missing means placed by hand. */
  placingDays?: number;
};

const money = (amount: number) => `$${(amount / 100).toFixed(2)}`;

function MonthlyDealsSuccessContent({ speak }: { speak: (words: string) => void }) {
  const searchParams = useSearchParams();
  const sessionId = searchParams.get("session_id");
  const { clearCart } = useCart();
  const [sessionData, setSessionData] = useState<OrderSummary | null>(null);
  const [tooManyLookups, setTooManyLookups] = useState(false);
  const [loading, setLoading] = useState(true);
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (sessionId) {
      const order = sessionId.slice(-12);
      if (firstOpening(order, () => window.localStorage)) {
        // As the shop's thank-you page does: the deal's checkout charges for everything it was sent.
        clearCart(order);
        // The post or ad that brought this order has its credit; a later order on this device starts afresh.
        forgetLastingSourceTag();
      }
      // The order's summary. The reference goes in the body, so it stays out of request logs.
      fetch("/api/monthly-deals/checkout-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ref: sessionId }),
      })
        .then(async (response) => {
          if (response.status === 429) setTooManyLookups(true);
          const data = response.ok ? await response.json() : null;
          setSessionData(data?.order ?? null);
          setLoading(false);
        })
        .catch(() => {
          setLoading(false);
        });
    } else {
      setLoading(false);
    }
  }, [sessionId, clearCart]);

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), ORDER_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);

  const spoken = orderSpoken(Boolean(sessionId), loading && !slow, loading ? "waiting" : sessionData ? "found" : "failed");
  // A second late: a change while the screen reader is still taking the page in is read twice.
  useEffect(() => {
    const timer = setTimeout(() => speak(spoken), 1000);
    return () => clearTimeout(timer);
  }, [speak, spoken]);

  if (loading) {
    return (
      <div className="container mx-auto py-16 px-8 text-center">
        <div className="max-w-2xl mx-auto">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#8B1E24] mx-auto mb-4"></div>
          <p className="text-gray-600">{slow ? ORDER_SLOW : "Loading order confirmation..."}</p>
        </div>
      </div>
    );
  }

  // Somebody who has just paid can land here: the lookup failed, or a bank payment hasn't settled yet.
  if (sessionId && !sessionData) {
    return (
      <div className="container mx-auto py-16 px-8 text-center">
        <div className="max-w-2xl mx-auto">
          <h1 className="text-3xl font-bebas-neue text-dark mb-4">
            ORDER RECEIVED
          </h1>
          <p className="text-gray-600 mb-8">
            Thank you for your order.{" "}
            {tooManyLookups ? (
              "Too many order lookups from here lately. Wait a few minutes, then reload this page to see its details."
            ) : (
              <>
                We couldn&apos;t load its details just now. If you&apos;ve just paid, reload this page in a minute. If they
                still don&apos;t show, email us at{" "}
                <a href={`mailto:${SITE_CONTACT_EMAIL}`} className="underline">{SITE_CONTACT_EMAIL}</a>.
              </>
            )}
          </p>
        </div>
      </div>
    );
  }

  if (!sessionId || !sessionData) {
    return (
      <div className="container mx-auto py-16 px-8 text-center">
        <div className="max-w-2xl mx-auto">
          <h1 className="text-3xl font-bebas-neue text-dark mb-4">
            ORDER NOT FOUND
          </h1>
          <p className="text-gray-600 mb-8">
            We couldn&apos;t find your order. If you just completed a purchase, please check your email for confirmation.
          </p>
          <Link href="/monthly-deals" className="btn btn-primary">
            Back to the hoodie deal
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="container mx-auto py-16 px-8">
      <div className="max-w-2xl mx-auto text-center">
        {/* Success Icon */}
        <div className="mb-8">
          <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <svg className="w-8 h-8 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <h1 className="text-4xl font-bebas-neue text-dark mb-4">
            ORDER CONFIRMED!
          </h1>
          <p className="text-xl text-gray-600 mb-2">
            Thank you for your purchase
          </p>
        </div>

        {/* Order Details */}
        <div className="bg-gray-50 rounded-lg p-6 border-2 border-gray-200 mb-8 text-left">
          <h2 className="text-xl font-bebas-neue mb-4 text-center">ORDER DETAILS</h2>
          
          {sessionData.lines.length > 0 && (
            <div className="space-y-3 mb-4">
              {sessionData.lines.map((item, index) => (
                <div key={index} className="flex justify-between items-center">
                  <div>
                    <span className="font-medium">{item.name}</span>
                    {item.quantity > 1 && (
                      <span className="text-gray-600"> (Qty: {item.quantity})</span>
                    )}
                    {(item.color || item.size) && (
                      <span className="block text-sm text-gray-600">
                        {[item.color, item.size].filter(Boolean).join(" / ")}
                      </span>
                    )}
                  </div>
                  <span>{money(item.amountTotal)}</span>
                </div>
              ))}
            </div>
          )}

          <hr className="border-gray-300 my-4" />
          
          <div className="space-y-2">
            <div className="flex justify-between">
              <span>Subtotal:</span>
              <span>{money(sessionData.amountSubtotal)}</span>
            </div>
            {sessionData.amountDiscount > 0 && (
              <div className="flex justify-between">
                <span>Discount:</span>
                <span>−{money(sessionData.amountDiscount)}</span>
              </div>
            )}
            {sessionData.amountShipping > 0 && (
              <div className="flex justify-between">
                <span>Shipping:</span>
                <span>{money(sessionData.amountShipping)}</span>
              </div>
            )}
            {sessionData.amountTax > 0 && (
              <div className="flex justify-between">
                <span>Tax:</span>
                <span>{money(sessionData.amountTax)}</span>
              </div>
            )}
            <hr className="border-gray-300" />
            <div className="flex justify-between font-bebas-neue text-lg">
              <span>TOTAL PAID:</span>
              <span>{money(sessionData.amountTotal)}</span>
            </div>
          </div>
        </div>

        {/* Next Steps */}
        <div className="bg-yellow-50 rounded-lg p-6 border border-yellow-200 mb-8">
          <h3 className="font-bebas-neue text-lg mb-3 text-yellow-800">WHAT&apos;S NEXT?</h3>
          <div className="text-left space-y-2 text-yellow-700">
            <p>✓ Your order has been confirmed and payment processed</p>
            {receiptEmailStep(sessionData.amountTotal) && <p>→ {receiptEmailStep(sessionData.amountTotal)}</p>}
            <p>→ Your item is made to order. {deliveryTime(sessionData.placingDays, sessionData.shipsTo)}</p>
            <p>→ {SHIPPED_EMAIL_STEP}</p>
          </div>
        </div>

        {/* Gift note: no prices, for handing over while the order is on its way */}
        {isOrderRef(sessionId) && (
          <div className="border-2 border-dashed border-dark p-6 mb-8 text-left">
            <h3 className="font-bebas-neue text-lg mb-2">GIVING IT AS A GIFT?</h3>
            <p className="mb-4">
              Print a note to hand over while it&apos;s on its way. It shows what&apos;s coming, with no prices.
            </p>
            <Link href={giftCardPath(sessionId)} className="btn btn-outline inline-block">
              Print a gift note
            </Link>
          </div>
        )}

        {/* Action Buttons */}
        <div className="space-y-4">
          <Link href="/monthly-deals" className="btn btn-primary inline-block">
            Back to the hoodie deal
          </Link>
          <div>
            <Link href="/" className="text-gray-600 hover:text-gray-800 underline">
              Return to A-OK
            </Link>
          </div>
        </div>

        <OrderPicks orderRef={sessionId} />

        {/* Support */}
        <div className="mt-12 pt-8 border-t border-gray-200">
          <p className="text-gray-500 text-sm">
            Questions about your order? Contact us at{" "}
            <a href={`mailto:${SITE_CONTACT_EMAIL}`} className="underline">
              {SITE_CONTACT_EMAIL}
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}

export default function MonthlyDealsSuccess() {
  const [spoken, setSpoken] = useState(ORDER_LOADING_SPOKEN);
  return (
    <>
    {/* As on the shop's thank-you page: outside Suspense, since only a change to a line already there is spoken. */}
    <p role="status" className="sr-only">{spoken}</p>
    <Suspense fallback={
      <div className="container mx-auto py-16 px-8 text-center">
        <div className="max-w-2xl mx-auto">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#8B1E24] mx-auto mb-4"></div>
          <p className="text-gray-600">Loading order confirmation...</p>
        </div>
      </div>
    }>
      <MonthlyDealsSuccessContent speak={setSpoken} />
    </Suspense>
    </>
  );
}