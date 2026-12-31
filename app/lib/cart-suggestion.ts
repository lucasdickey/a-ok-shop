import { showsCapOffer } from "@/app/lib/cap-offer";
import { FREE_SHIPPING_THRESHOLD_CENTS, showsFreeShippingPick } from "@/app/lib/free-shipping";
import { normaliseCountry } from "@/app/lib/shipping";

/*
 * The cart's one suggestion. The cart can suggest an item three ways: the free-shipping pick
 * (app/lib/free-shipping-pick.ts), a matching tee for a cart under the mark; the cap's line
 * (app/lib/cap-offer.ts), for a US cart the cap takes to free shipping when there is no such tee; and
 * "goes with your cart" (app/lib/goes-with.ts). It shows one at a time, never a stack of them: a line that
 * takes the cart to free shipping first, as it gives a reason, else the best "goes with" pick. While a
 * line that would go first is still loading, none shows, so another doesn't come up and vanish again.
 *
 * Each line keeps its own rules (who gets it, sizes on sale, colours that ship there, nothing for free
 * shipping while express is ticked); this only chooses among the ones that pass them.
 *
 * Kept free of catalog imports so the browser can load it.
 */

/** Where one line stands: still loading what it needs, showing, or not showing. */
export type SuggestionState = "pending" | "shown" | "none";

export type CartSuggestion = "cap-offer" | "free-shipping-pick" | "goes-with";

/** "Goes with your cart" picks the cart shows: the best one. */
export const MAX_GOES_WITH_IN_CART = 1;

/** Which one suggestion the cart shows; null while a line that would go before it is still loading. */
export function cartSuggestion(input: {
  capOffer: SuggestionState;
  freeShippingPick: SuggestionState;
}): CartSuggestion | null {
  if (input.freeShippingPick === "shown") return "free-shipping-pick";
  if (input.freeShippingPick === "pending") return null;
  if (input.capOffer === "shown") return "cap-offer";
  if (input.capOffer === "pending") return null;
  return "goes-with";
}

/**
 * The cap's line (app/components/cart/CapOffer.tsx): whether it could show, were no pick to go first. It waits only where it could still show: a cart
 * under the mark whose visitor's country isn't known yet, or a US one while the cap is loading.
 */
export function capOfferState(input: {
  hidden: boolean;
  /** False while the visitor's country is being looked up. */
  countryKnown: boolean;
  country: string | null | undefined;
  /** The cap's price once loaded; null when it is off sale or couldn't load. */
  capPriceCents: number | null;
  capLoaded: boolean;
  subtotalCents: number;
  lines: ReadonlyArray<{ handle?: string | null }>;
}): SuggestionState {
  const { countryKnown, country, capPriceCents, capLoaded, subtotalCents, lines } = input;
  if (input.hidden || lines.length === 0 || !(subtotalCents < FREE_SHIPPING_THRESHOLD_CENTS)) return "none";
  if (!countryKnown || (normaliseCountry(country) === "US" && !capLoaded)) return "pending";
  return capPriceCents !== null && showsCapOffer({ country, subtotalCents, lines, capPriceCents }) ? "shown" : "none";
}

/**
 * The free-shipping pick (app/components/cart/FreeShippingPick.tsx). `answer` is the server's pick for
 * this very cart, country and subtotal: undefined until it arrives, null when there is none.
 */
export function freeShippingPickState(input: {
  hidden: boolean;
  express: boolean;
  countryKnown: boolean;
  country: string | null | undefined;
  subtotalCents: number;
  lineCount: number;
  answer: { handle: string } | null | undefined;
  handlesInCart: ReadonlySet<string | undefined>;
}): SuggestionState {
  const { express, country, subtotalCents, lineCount, answer } = input;
  if (input.hidden) return "none";
  if (!input.countryKnown) {
    // It could still show once the country is in, if that is the US or Canada.
    return showsFreeShippingPick({ express, country: "US", subtotalCents, lineCount }) ? "pending" : "none";
  }
  if (!showsFreeShippingPick({ express, country, subtotalCents, lineCount })) return "none";
  if (answer === undefined) return "pending";
  return answer !== null && !input.handlesInCart.has(answer.handle) ? "shown" : "none";
}

/** The "goes with" picks the cart shows, from those left for this cart and country: the best one. */
export function goesWithInCart<T>(picks: readonly T[]): T[] {
  return picks.slice(0, MAX_GOES_WITH_IN_CART);
}
