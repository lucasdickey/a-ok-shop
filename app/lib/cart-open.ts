/*
 * When the cart opens. Stripe's Back arrow takes a shopper who leaves checkout to the page they pressed
 * Checkout on, with the cart open again, instead of the full product list; and an add opens the cart
 * only when that helps (afterAdd), and then ignores stray taps for a moment (isStrayPress). Kept free of
 * server imports so the cart (app/components/cart/CartProvider.tsx) can use it.
 */

/** Added to the return address; the cart opens when a page loads with it, then drops it. */
export const CART_OPEN_PARAM = "cart";
const CART_OPEN_VALUE = "open";

/** Pages that make no sense to land on again from checkout. */
const NO_RETURN = [/^\/api(\/|$)/, /^\/checkout(\/|$)/, /^\/monthly-deals\/success(\/|$)/];

/**
 * The address for Stripe's Back arrow, or undefined to keep the default. `path` comes from the
 * browser, so only a plain path on this site is taken: never another site, and no query, which
 * could carry a campaign tag that would count the visit twice.
 */
export function cartReturnUrl(baseUrl: string, path: unknown): string | undefined {
  if (typeof path !== "string" || path.length === 0 || path.length > 200) return undefined;
  // One leading slash, then ordinary path characters only: no "//host", "\", "?" or "#".
  if (!/^\/(?![/\\])[A-Za-z0-9\-._~/%]*$/.test(path)) return undefined;
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    return undefined;
  }
  const url = new URL(path, base.origin);
  if (url.origin !== base.origin) return undefined;
  // Checked on the path as resolved and decoded, so "/products/../checkout/success", "/%2e%2e/api/x" or
  // "/%61pi/x" can't slip past, and a resolved "//" (from "/x/..//host") is refused like a typed one.
  let resolved: string;
  try {
    resolved = decodeURIComponent(url.pathname);
  } catch {
    return undefined;
  }
  if (/^\/[/\\]/.test(resolved) || NO_RETURN.some((pattern) => pattern.test(resolved))) return undefined;
  url.searchParams.set(CART_OPEN_PARAM, CART_OPEN_VALUE);
  return url.toString();
}

/**
 * Reads the cart-open parameter from a page's query string. Returns whether to open the cart, and the
 * query string without it, for history.replaceState.
 */
export function takeCartOpenParam(search: string): { open: boolean; search: string } {
  const params = new URLSearchParams(search);
  if (params.get(CART_OPEN_PARAM) !== CART_OPEN_VALUE) return { open: false, search };
  params.delete(CART_OPEN_PARAM);
  const rest = params.toString();
  return { open: true, search: rest ? `?${rest}` : "" };
}

/**
 * What the cart does after an add: "open" the drawer on the visit's first add (or into an empty
 * cart), so the shopper sees the free-shipping line and picks; "note" on later adds, a short line
 * with a way into the cart that leaves the page in view (a team buyer adding size after size);
 * "none" when the drawer is already open, as for an add from its own picks.
 */
export function afterAdd(state: { addedThisVisit: boolean; linesBefore: number; isOpen: boolean }): "open" | "note" | "none" {
  if (state.isOpen) return "none";
  if (!state.addedThisVisit || state.linesBefore === 0) return "open";
  return "note";
}

/**
 * How long a cart that an add opened ignores taps and clicks. It slides in under a finger that may still be tapping,
 * and on a phone its Checkout button can sit just where Add to Cart was. The slide takes 0.3 seconds, more on a slow
 * phone, and a person about half a second to see the cart and stop. 0.7 seconds was once too short, in Firefox.
 */
export const OPENING_PAUSE_MS = 1_000;

/**
 * Whether a tap or click was meant for what was there before the cart opened. `openedAt` is when an add opened it, on
 * the clock of event.timeStamp (performance.now()), or null when the shopper opened it. The press's own time counts,
 * not when the page got round to it, so a tap that waited behind a busy script is still a stray one. A press by key,
 * or by a screen reader that presses as a key does, has no click count (detail 0). It goes to what has the focus,
 * not to a spot on the screen, so it always counts.
 */
export function isStrayPress(press: Pick<UIEvent, "detail" | "timeStamp">, openedAt: number | null): boolean {
  return openedAt !== null && press.detail > 0 && press.timeStamp - openedAt < OPENING_PAUSE_MS;
}

/** A press in the open cart: where on the screen and when, and how many lines the cart held then. */
export type CartPress = Pick<MouseEvent, "clientX" | "clientY" | "timeStamp"> & { lines: number };

/** How far apart the two taps of a double tap can land, in pixels: about a fingertip, or one of the cart's Add buttons. */
const SAME_SPOT_PX = 60;

/**
 * Whether a tap or click is the second of a double tap on Add in the cart's own suggestion. The first one put a line in
 * the cart, which moves what is around it, so the second would land on something else, paid Express for one. Only the
 * same spot counts, so a quick press on Checkout or + goes through; and a key always does, as in isStrayPress.
 */
export function isRepeatedAdd(press: CartPress & Pick<UIEvent, "detail">, last: CartPress | null): boolean {
  return (
    last !== null &&
    press.lines > last.lines &&
    isStrayPress(press, last.timeStamp) &&
    Math.hypot(press.clientX - last.clientX, press.clientY - last.clientY) < SAME_SPOT_PX
  );
}
