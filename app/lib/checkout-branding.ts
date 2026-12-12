import type Stripe from "stripe";
import { absoluteUrl } from "./site";
import { SITE_DISPLAY_NAME } from "./site-jsonld";

/*
 * How Stripe's payment page presents the shop. Without this, Stripe shows the account's public
 * business name ("The APES ON KEYS Collective", cut off on a phone) and no picture, since the
 * account has no logo or icon set. Each checkout now carries the shop's own name, the round A-OK
 * badge and the site's colours, so a shopper sees the shop they came from.
 *
 * Stripe applies the account's dashboard branding to any field left out here. The badge goes in as
 * the icon, not the logo: Stripe shows an icon beside the name and as the tab's icon, while a logo
 * takes the name's place. The picture is a 512px square PNG of the brand badge
 * (public/images/a-ok-suprised.jpg), as Stripe's image rules ask for: square, at least 128px, at
 * most 512 KB. Invoices and receipts still use the dashboard's branding.
 */

/** The badge on Stripe's payment page: a square PNG of the site's logo (SITE_LOGO_PATH). */
export const CHECKOUT_ICON_PATH = "/images/a-ok-checkout-icon.png";

/** The site's paper and receipt-red colours (tailwind.config.js: secondary and primary). */
export const CHECKOUT_BACKGROUND_COLOR = "#F7F3DF";
export const CHECKOUT_BUTTON_COLOR = "#C52224";

/** The branding sent with every checkout the shop opens. */
export const CHECKOUT_BRANDING: Stripe.Checkout.SessionCreateParams.BrandingSettings = {
  display_name: SITE_DISPLAY_NAME,
  icon: { type: "url", url: absoluteUrl(CHECKOUT_ICON_PATH) },
  background_color: CHECKOUT_BACKGROUND_COLOR,
  button_color: CHECKOUT_BUTTON_COLOR,
};

/** True when Stripe refused the request because of the branding: a bad field, image or colour. */
export function isBrandingRefusal(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { type, param, message } = error as { type?: unknown; param?: unknown; message?: unknown };
  if (type !== "StripeInvalidRequestError") return false;
  if (typeof param === "string" && param.startsWith("branding_settings")) return true;
  return typeof message === "string" && message.includes("branding_settings");
}

let refusalLogged = false;

/** For tests: lets the next refusal be logged again. */
export function resetBrandingRefusalLog(): void {
  refusalLogged = false;
}

/**
 * Creates the Checkout Session with the shop's branding. The branding only changes how the page
 * looks, so a refusal of it must never stop a sale: if Stripe refuses it, the same session is
 * created again without it, and the refusal is logged once per server instance. Any other error
 * is passed on unchanged.
 *
 * The second try uses its own idempotency key (the first one's, plus "-plain"), since Stripe may
 * have stored the refused request under the first key.
 */
export async function createBrandedCheckoutSession(
  stripe: Stripe,
  params: Stripe.Checkout.SessionCreateParams,
  idempotencyKey?: string,
  log: (message: string) => void = console.warn
): Promise<Stripe.Checkout.Session> {
  try {
    return await stripe.checkout.sessions.create(
      { ...params, branding_settings: CHECKOUT_BRANDING },
      idempotencyKey ? { idempotencyKey } : undefined
    );
  } catch (error) {
    if (!isBrandingRefusal(error)) throw error;
    if (!refusalLogged) {
      refusalLogged = true;
      const reason = error instanceof Error ? error.message : String(error);
      log(`Stripe refused the checkout branding; opening checkouts without it. ${reason}`);
    }
    return stripe.checkout.sessions.create(
      params,
      idempotencyKey ? { idempotencyKey: `${idempotencyKey}-plain` } : undefined
    );
  }
}
