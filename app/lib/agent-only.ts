import { SITE_URL } from "./site";

/**
 * Tag marking a SKU that exists for machine buyers only.
 *
 * The machine-payable sticker is priced at $0.50, the smallest card payment
 * Stripe takes, so an MPP settlement can be demonstrated for pocket change. That
 * price makes no sense on the human storefront — checkout would add $9.99 of
 * freight to a fifty-cent digital download — so
 * tagged products are served to agents and hidden from people.
 *
 * Kept here, apart from the catalog, so the product page can check it in the browser without
 * loading the whole catalog (app/lib/catalog.ts re-exports it).
 */
export const AGENT_ONLY_TAG = "agent-only";

export function isAgentOnly(product: { tags?: readonly string[] }): boolean {
  return (product.tags ?? []).some((tag) => tag.toLowerCase() === AGENT_ONLY_TAG);
}

/**
 * What an agent-only product's page shows in place of Add to Cart: the people's checkout leaves these
 * items out (app/lib/store-checkout.ts), so the cart would only end in an error. Only the
 * machine-payment purchase sells them; /llms.txt and /openapi.json describe it.
 */
export const AGENT_ONLY_NOTICE = {
  heading: "Sold to AI agents only",
  body: "This one isn't sold through the cart. AI agents buy it with a machine payment, paid with a Stripe shared payment token:",
  purchase: `POST ${SITE_URL}/api/mpp/purchase`,
  guideIntro: "To have an agent buy it, point it at",
  guides: [
    { label: "/llms.txt", href: "/llms.txt" },
    { label: "/openapi.json", href: "/openapi.json" },
  ],
} as const;
