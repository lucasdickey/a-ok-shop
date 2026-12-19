import { quoteStoreCheckout, type CartItemInput } from "@/app/lib/store-checkout";
import { normaliseCountry, regionName, shipsTo } from "@/app/lib/shipping";
import { isEuropeCountry, openEuropeCountries, type EuropeCountry } from "@/app/lib/europe";
import { usOnlyNote } from "@/app/lib/us-only";

/*
 * The check the begin_checkout tool (an AI agent in the visitor's browser, WebMCP) passes before the
 * checkout route opens a Stripe session for it. Agents opened checkouts for shoppers the shop can't
 * ship to, and those could never be paid. So: the country the order goes to, as the agent states it
 * (`delivery_country`), or else the visitor's own (from their connection), must be one this cart
 * ships to, by the same rules as the cart and Stripe's address form (shipping.ts, us-only.ts,
 * europe.ts). When it is, the agent is told the total with shipping and what the shopper does next.
 *
 * Only the agent's real checkout is checked: the cart's own button and dry runs are as before.
 */

/** "Norway", "the US", "Canada"; the code itself if it has no name. */
export function countryName(code: string): string {
  if (code === "US" || code === "CA" || isEuropeCountry(code)) return regionName([code]);
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** "the US or Canada": where one delivery address may be. */
export function anyOf(countries: readonly string[]): string {
  const names = regionName(countries);
  const last = names.lastIndexOf(" and ");
  return last < 0 ? names : `${names.slice(0, last)} or ${names.slice(last + 5)}`;
}

/** The country an agent states: a two-letter code ("UK" read as GB), nothing, or an error. */
export function parseDeliveryCountry(value: unknown): { country: string | null } | { error: string } {
  if (value === undefined || value === null || value === "") return { country: null };
  const raw = typeof value === "string" ? value.trim().toUpperCase() : "";
  const country = normaliseCountry(raw === "UK" ? "GB" : raw);
  if (!country) {
    return { error: "delivery_country must be the two-letter code of the country the order ships to, like US or CA. No checkout was opened." };
  }
  return { country };
}

export type AgentCheckoutCheck =
  | {
      ok: true;
      /** The country checked, or null when neither the agent nor the connection says. */
      deliveryCountry: string | null;
      deliveryCountrySource: "stated" | "visitor" | null;
      shippingCountries: string[];
      subtotalCents: number;
      shippingCents: number;
      totalBeforeTaxCents: number;
    }
  | { ok: false; error: string; shippingCountries?: string[]; deliveryCountry?: string };

/** Prices the cart as checkout will and checks where it goes. Creates nothing in Stripe. */
export function checkAgentCheckout(
  items: CartItemInput[],
  options: { visitorCountry: string | null; deliveryCountry: unknown; shipTo?: EuropeCountry }
): AgentCheckoutCheck {
  const stated = parseDeliveryCountry(options.deliveryCountry);
  if ("error" in stated) return { ok: false, error: stated.error };

  // A European ship_to has already been checked, and makes its own checkout for that country.
  const deliveryCountry = options.shipTo ?? stated.country ?? options.visitorCountry;
  const deliveryCountrySource = options.shipTo || stated.country ? "stated" : options.visitorCountry ? "visitor" : null;

  // An open European country has its own checkout, which ship_to asks for (europe.ts).
  if (!options.shipTo && isEuropeCountry(deliveryCountry) && openEuropeCountries().includes(deliveryCountry)) {
    return {
      ok: false,
      error: `For an address in ${countryName(deliveryCountry)}, call begin_checkout again with ship_to set to ${deliveryCountry}: that opens a checkout for ${countryName(deliveryCountry)}, at its own shipping. No checkout was opened.`,
      deliveryCountry,
    };
  }

  const quote = quoteStoreCheckout(items, { country: deliveryCountry, shipTo: options.shipTo, buyerCountry: options.visitorCountry });
  if ("error" in quote) return { ok: false, error: quote.error };
  const shippingCountries = quote.shipping_countries;
  const region = regionName(shippingCountries);

  if (deliveryCountry && shipsTo(deliveryCountry, shippingCountries) === false) {
    const name = countryName(deliveryCountry);
    // The shop ships to Canada, but not every colour gets there within two weeks: name what keeps
    // this cart to the US, rather than saying Canada is closed.
    const usOnlyItems = deliveryCountry === "CA" ? quote.us_only_items ?? [] : [];
    const error =
      usOnlyItems.length > 0
        ? `${usOnlyNote(usOnlyItems)} No checkout was opened. For an address in Canada, remove ${usOnlyItems.length === 1 ? "it" : "them"} first${deliveryCountrySource === "visitor" ? "; if the order goes to a US address, call begin_checkout again with delivery_country set to US" : ""}.`
        : deliveryCountrySource === "stated"
          ? `We can't ship to ${name} yet: this cart ships only to ${region}. No checkout was opened.`
          : `The shopper's connection is in ${name}, and we can't ship there yet: this cart ships only to ${region}. No checkout was opened. If the order goes to an address in ${anyOf(shippingCountries)} (a gift, say), call begin_checkout again with delivery_country set to that country's code.`;
    return { ok: false, error, shippingCountries, deliveryCountry };
  }

  return {
    ok: true,
    deliveryCountry,
    deliveryCountrySource,
    shippingCountries,
    subtotalCents: quote.subtotal_cents,
    shippingCents: quote.shipping_cents,
    totalBeforeTaxCents: quote.total_before_tax_cents,
  };
}

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** What the agent is told once checkout opens: the total, and what the shopper must do. */
export function agentCheckoutAnswer(
  check: Extract<AgentCheckoutCheck, { ok: true }>,
  session: { url: string | null; expires_at?: number | null }
) {
  const region = anyOf(check.shippingCountries);
  const expiresAt = typeof session.expires_at === "number" ? new Date(session.expires_at * 1000).toISOString() : null;
  const shipping = check.shippingCents === 0 ? "free shipping" : `${dollars(check.shippingCents)} shipping`;
  return {
    currency: "usd",
    subtotal_cents: check.subtotalCents,
    shipping_cents: check.shippingCents,
    total_before_tax_cents: check.totalBeforeTaxCents,
    ships_to: check.shippingCountries,
    delivery_country: check.deliveryCountry,
    ...(expiresAt ? { expires_at: expiresAt } : {}),
    next_step: [
      `Total ${dollars(check.totalBeforeTaxCents)} (${dollars(check.subtotalCents)} for the items and ${shipping}), before any tax or promotion code, which Stripe's page adds.`,
      `Nothing is paid yet. The shopper must open the checkout link (it opens in this tab), enter a delivery address in ${region} and their card on Stripe's page, and press Pay.`,
      expiresAt ? `The link works until ${expiresAt.replace("T", " ").slice(0, 16)} UTC.` : "",
    ]
      .filter(Boolean)
      .join(" "),
  };
}
