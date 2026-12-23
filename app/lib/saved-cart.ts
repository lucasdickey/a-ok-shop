/*
 * The cart's saved copy on this device (localStorage), so it is still there on the next visit. A browser
 * may refuse the store altogether (cookies blocked), have none (some apps' built-in browsers), or refuse
 * only some calls (a full store). None of that may stop the shop: the cart then lasts for the visit alone.
 */
import type { CartItem } from "@/app/components/cart/CartProvider";
import { deviceStore } from "@/app/lib/source-tag";

type CartStorage = NonNullable<ReturnType<typeof deviceStore>>;

const CART_KEY = "cart";

/** The cart saved on this device, or an empty one where there is none or it can't be read. */
export function readSavedCart(storage: CartStorage | null = deviceStore()): CartItem[] {
  let raw: string | null = null;
  try {
    raw = storage?.getItem(CART_KEY) ?? null;
  } catch {
    // Storage blocked: start with an empty cart.
  }
  if (!raw) return [];
  try {
    const saved: unknown = JSON.parse(raw);
    if (Array.isArray(saved)) return saved;
  } catch (error) {
    console.error("Failed to parse cart from localStorage:", error);
  }
  forgetSavedCart(storage);
  return [];
}

/** Saves the cart on this device, where the browser lets it. */
export function saveCart(cart: readonly CartItem[], storage: CartStorage | null = deviceStore()): void {
  try {
    storage?.setItem(CART_KEY, JSON.stringify(cart));
  } catch {
    // Storage full or blocked: the cart on the page still works.
  }
}

/** Removes the saved copy, once its order is paid. */
export function forgetSavedCart(storage: CartStorage | null = deviceStore()): void {
  try {
    storage?.removeItem?.(CART_KEY);
  } catch {
    // Storage blocked: nothing was saved.
  }
}
