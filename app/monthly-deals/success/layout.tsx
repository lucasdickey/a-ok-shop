import type { Metadata } from "next";
import type { ReactNode } from "react";

// The deal's thank-you page: one buyer's order, so it stays out of search.
export const metadata: Metadata = {
  title: "Thanks for your order · A-OK",
  robots: { index: false, follow: false },
  // No referrer, as on the gift pages (app/checkout/gift-card).
  referrer: "no-referrer",
};

export default function MonthlyDealSuccessLayout({ children }: { children: ReactNode }) {
  return children;
}
