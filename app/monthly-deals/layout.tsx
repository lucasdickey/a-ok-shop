import type { ReactNode } from "react";
// The deal's banner, price and buy button are in this weight: without it first, the photo jumps as the page loads.
import "@/app/lib/headline-bold";
import { MONTHLY_DEAL_DESCRIPTION, MONTHLY_DEAL_TITLE } from "@/app/lib/monthly-deal";
import { shareMetadata } from "@/app/lib/share";

/*
 * The monthly deal's page is drawn in the browser, so its search title, description and address
 * live here. Both are built from the deal itself (app/lib/monthly-deal.ts), so a new deal brings
 * its own name and price.
 */
export const metadata = shareMetadata({
  path: "/monthly-deals",
  title: MONTHLY_DEAL_TITLE,
  description: MONTHLY_DEAL_DESCRIPTION,
});

export default function MonthlyDealsLayout({ children }: { children: ReactNode }) {
  return children;
}
