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
 * It saves only when the shopper changes something, never on taking a cart over, so tabs can't answer each other
 * for ever.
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

  return { catchUp, change, watch };
}

/** Removes the saved copy, once its order is paid. */
export function forgetSavedCart(storage: DeviceStorage): void {
  try {
    storage()?.removeItem(CART_KEY);
  } catch {
    // Storage blocked: nothing was saved.
  }
}
