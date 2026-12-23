/*
 * The cart's saved copy on this device, so it is still there on the next visit. A browser may refuse its
 * store altogether (cookies blocked), have none (some apps' built-in browsers), or refuse only some calls (a
 * full store). None of that may stop the shop: the cart then lasts for the visit alone.
 */
import type { CartItem } from "@/app/components/cart/CartProvider";

/**
 * How to reach the browser's store, such as `() => window.localStorage`. A function, because where cookies
 * are blocked just naming the store is an error, so it has to happen inside the guard.
 */
export type DeviceStorage = () => Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;

const CART_KEY = "cart";

/** The cart saved on this device, or an empty one where there is none or it can't be read. */
export function readSavedCart(storage: DeviceStorage): CartItem[] {
  let raw: string | null = null;
  try {
    raw = storage()?.getItem(CART_KEY) ?? null;
  } catch {
    // Storage blocked: start with an empty cart.
  }
  if (!raw) return [];
  try {
    const saved: unknown = JSON.parse(raw);
    if (Array.isArray(saved)) return saved;
  } catch (error) {
    console.error("Failed to parse the saved cart:", error);
  }
  forgetSavedCart(storage);
  return [];
}

/** Saves the cart on this device, where the browser lets it. */
export function saveCart(cart: readonly CartItem[], storage: DeviceStorage): void {
  try {
    storage()?.setItem(CART_KEY, JSON.stringify(cart));
  } catch {
    // Storage full or blocked: the cart on the page still works.
  }
}

/** Removes the saved copy, once its order is paid. */
export function forgetSavedCart(storage: DeviceStorage): void {
  try {
    storage()?.removeItem(CART_KEY);
  } catch {
    // Storage blocked: nothing was saved.
  }
}
