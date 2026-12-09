/*
 * The colour and size a shopper last chose on a product page, kept for the browser tab
 * (sessionStorage), so the page opens on them again when the shopper comes back: from Stripe's Back
 * arrow (app/lib/cart-open.ts), which returns to the page's plain address, or by any other link that
 * names no colour. A link that names one (?color=, as the shop's tiles send) still wins.
 */

export type ProductChoice = { color: string | null; size: string | null };

type ChoiceStorage = Pick<Storage, "getItem" | "setItem">;

const KEY_PREFIX = "a-ok:choice:";

/** The tab's storage, or null where the browser refuses it (some private modes). */
export function choiceStorage(): ChoiceStorage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function saveChoice(storage: ChoiceStorage | null, handle: string, choice: ProductChoice): void {
  if (!storage) return;
  try {
    storage.setItem(KEY_PREFIX + handle, JSON.stringify({ color: choice.color, size: choice.size }));
  } catch {
    // A full or refused store only loses the convenience.
  }
}

/**
 * The saved choice, kept only where it still holds: a colour the page offers, and a size sold in it
 * (`sizesIn`). Anything else is dropped, so a colour taken off sale since never comes back.
 */
export function savedChoice(
  storage: ChoiceStorage | null,
  handle: string,
  colors: readonly string[],
  sizesIn: (color: string | null) => readonly string[]
): ProductChoice | null {
  if (!storage) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(storage.getItem(KEY_PREFIX + handle) ?? "null");
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const { color, size } = raw as Record<string, unknown>;
  const keptColor = typeof color === "string" && colors.includes(color) ? color : null;
  const keptSize = typeof size === "string" && sizesIn(keptColor).includes(size) ? size : null;
  if (!keptColor && !keptSize) return null;
  return { color: keptColor, size: keptSize };
}
