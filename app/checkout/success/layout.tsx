import type { Metadata } from "next";
import type { ReactNode } from "react";

// The same title for every order, and true with none: browsers keep it in their history, and visit counters read it.
export const metadata: Metadata = {
  title: "Your order · A-OK",
  // No referrer, as on the gift pages (app/checkout/gift-card).
  referrer: "no-referrer",
};

export default function CheckoutSuccessLayout({ children }: { children: ReactNode }) {
  return children;
}
