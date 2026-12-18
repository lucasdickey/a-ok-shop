"use client";

import { useEffect } from "react";
import { forgetLastingSourceTag } from "@/app/lib/source-tag";

/**
 * On the gift card thank-you page, once Stripe shows the card paid: the post or ad that brought
 * this order has its credit, so a later order on this device starts afresh (as the shop's own
 * thank-you page does, app/checkout/success/page.tsx). Shows nothing. Plain TypeScript, no JSX,
 * so the tests can run it.
 */
export default function ForgetSourceTag(): null {
  useEffect(() => {
    forgetLastingSourceTag();
  }, []);
  return null;
}
