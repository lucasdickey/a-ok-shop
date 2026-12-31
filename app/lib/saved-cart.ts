/*
 * The cart's saved copy on this device, so it is still there on the next visit. A browser may refuse its
 * store altogether (cookies blocked), have none (some apps' built-in browsers), or refuse only some calls (a
 * full store). None of that may stop the shop: the cart then lasts for the visit alone.
 */
import type { CartItem } from "@/app/components/cart/CartProvider";

/**
 * How to reach the browser's store. Each page passes a function that names it, because where cookies are
 * blocked just naming the store is an error, so it has to happen inside the guard.
 */
export type DeviceStorage = () => Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;

const CART_KEY = "cart";
const CHECKOUT_KEY = "a-ok-checkout";
const EXPRESS_KEY = "a-ok-express";

/** How long a tick on Express counts: a look at Stripe's page and back, not a tab opened again another day. */
export const EXPRESS_KEPT_MS = 60 * 60 * 1000;

/** What checkout charges a line for (parseCartItems, app/lib/store-checkout.ts): each color is a variant of its own. */
const shirt = (line: CartItem) => `${line.variantId}:${line.size ?? ""}`;

/**
 * Notes what the checkout at `url` was sent, so that paying takes out only that (sharedCart, paid). It is kept for
 * the tab alone (sessionStorage), one checkout at a time, under the end of its id, as Stripe's address has it.
 */
export function noteCheckout(url: string, lines: CartItem[], tab: DeviceStorage): void {
  try {
    const order = url.split(/[?#]/)[0].slice(-12);
    tab()?.setItem(CHECKOUT_KEY, JSON.stringify({ order, shirts: lines.map(shirt) }));
  } catch {
    // Not noted: paying empties the whole cart.
  }
}

/** What this tab noted for the order, or null where it noted nothing or another checkout. */
function notedShirts(order: string, tab: DeviceStorage): string[] | null {
  try {
    const noted = JSON.parse(tab()?.getItem(CHECKOUT_KEY) ?? "null");
    return noted?.order === order && Array.isArray(noted.shirts) ? noted.shirts : null;
  } catch {
    return null;
  }
}

/**
 * Keeps the shopper's tick on Express for the tab alone (sessionStorage), as the time it was made, or forgets it.
 * The cart itself is kept for days and shared between tabs, so the choice isn't kept with it.
 */
export function keepExpress(picked: boolean, tab: DeviceStorage, now: number = Date.now()): void {
  try {
    if (picked) tab()?.setItem(EXPRESS_KEY, String(now));
    else tab()?.removeItem(EXPRESS_KEY);
  } catch {
    // Not kept: the tick lasts until the page is left.
  }
}

/** Whether Express was ticked in this tab within EXPRESS_KEPT_MS. Never on a guess: anything unreadable is a no. */
export function keptExpress(tab: DeviceStorage, now: number = Date.now()): boolean {
  try {
    const at = Number(tab()?.getItem(EXPRESS_KEY) ?? NaN);
    return at <= now && now - at < EXPRESS_KEPT_MS;
  } catch {
    return false;
  }
}

/** The lines in a saved copy, or null where there is none or it holds something else. */
function parseCart(raw: string | null): CartItem[] | null {
  if (!raw) return null;
  try {
    const saved: unknown = JSON.parse(raw);
    if (Array.isArray(saved)) return saved;
  } catch (error) {
    console.error("Failed to parse the saved cart:", error);
  }
  return null;
}

/**
 * One cart for all of a shopper's open tabs. Each tab shows a copy of the saved cart and takes over what another
 * tab saved: before every change of its own, so neither tab's items are lost, and when the browser says so (watch).
 * It saves only when the shopper changes something or a price has changed (app/lib/cart-prices.ts), never on taking
 * a cart over, so tabs can't answer each other for ever.
 *
 * Only a saved list replaces the cart on the page, and only one that isn't the copy this tab last saw. A store that
 * can't be read, has lost its copy or refused the last save leaves the page's cart alone, until another tab saves
 * one. An emptied cart is saved as an empty list.
 */
export function sharedCart(storage: DeviceStorage) {
  let cart: CartItem[] = [];
  // The saved copy as this tab last read or wrote it.
  let seen: string | null = null;

  /** The cart, with whatever another tab saved since. */
  const catchUp = (): CartItem[] => {
    try {
      const raw = storage()?.getItem(CART_KEY) ?? null;
      if (raw !== seen) {
        seen = raw;
        cart = parseCart(raw) ?? cart;
      }
    } catch {
      // Storage blocked: the cart on the page still works.
    }
    return cart;
  };

  /** Changes the cart as it is now in every tab, saves it where the browser lets it, and returns it. */
  const change = (update: (cart: CartItem[]) => CartItem[]): CartItem[] => {
    const before = catchUp();
    cart = update(before);
    if (cart === before) return cart;
    try {
      const raw = JSON.stringify(cart);
      const store = storage();
      if (store) {
        store.setItem(CART_KEY, raw);
        seen = raw;
      }
    } catch {
      // Storage full or blocked: the cart on the page still works.
    }
    return cart;
  };

  /**
   * Takes out what the order paid for, given the last 12 characters of its id, and returns what is left: a shirt
   * added in another tab since. One that was in the order goes whole, however many there are now, and with no note
   * of this very order everything goes: better an emptied cart than one that still holds what was just paid for.
   */
  const paid = (order: string, tab: DeviceStorage): CartItem[] => {
    const shirts = notedShirts(order, tab);
    const left = shirts ? catchUp().filter((line) => !shirts.includes(shirt(line))) : [];
    // The saved copy goes first, in case the store refuses the new one.
    forgetSavedCart(storage);
    return change(() => left);
  };

  /**
   * Hands `show` the cart when another tab saves one ("storage"), and when this tab comes back into view or out of
   * the browser's Back ("visibilitychange", "pageshow"), since phones pause the tabs behind. Returns how to stop.
   */
  const watch = (win: EventTarget, doc: EventTarget, show: (cart: CartItem[]) => void): (() => void) => {
    const update = () => show(catchUp());
    win.addEventListener("storage", update);
    win.addEventListener("pageshow", update);
    doc.addEventListener("visibilitychange", update);
    return () => {
      win.removeEventListener("storage", update);
      win.removeEventListener("pageshow", update);
      doc.removeEventListener("visibilitychange", update);
    };
  };

  return { catchUp, change, paid, watch };
}

/** Removes the saved copy. */
export function forgetSavedCart(storage: DeviceStorage): void {
  try {
    storage()?.removeItem(CART_KEY);
  } catch {
    // Storage blocked: nothing was saved.
  }
}
