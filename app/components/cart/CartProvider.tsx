'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import { track } from '@/app/lib/analytics';
import { withHandles } from '@/app/lib/goes-with-card';
import type { CartOfferTag } from '@/app/lib/cap-offer';
import { afterAdd, takeCartOpenParam } from '@/app/lib/cart-open';
import { cartLineHandle } from '@/app/lib/monthly-deal';
import { lineQuantityLimit } from '@/app/lib/shipping';
import { setSaving as savingFromSets, type SetKind } from '@/app/lib/sets';

export type CartItem = {
  id: string;
  title: string;
  price: number;
  quantity: number;
  image: string;
  variantId: string;
  /**
   * The product's handle, for the cart's shipping note (app/lib/us-only.ts). Display only:
   * checkout works out where the order can ship from the variant on the server.
   */
  handle?: string;
  size?: string;
  color?: string;
  /** Added from the cart's cap offer (app/lib/cap-offer.ts), so checkout can tag the order. */
  offer?: CartOfferTag;
};

/** A short note after an add that didn't open the cart (see addToCart). */
export type CartAddedNote = { title: string; key: number; options?: string };

type CartContextType = {
  cart: CartItem[];
  isOpen: boolean;
  /** Set after an add to a cart that already held items: the page stays in view, with a note. */
  added: CartAddedNote | null;
  dismissAdded: () => void;
  openCart: () => void;
  closeCart: () => void;
  addToCart: (item: CartItem) => void;
  removeFromCart: (id: string) => void;
  updateQuantity: (id: string, quantity: number) => void;
  updateSize: (id: string, size: string) => void;
  /** Sets each line's product handle from the server's variant -> handle answer (lines saved without one). */
  fillHandles: (handles: Readonly<Record<string, string>>) => void;
  clearCart: () => void;
  totalItems: number;
  /** What checkout charges for the items, in dollars: the lines' prices less what sets take off. */
  subtotal: number;
  /** Which products go in a set, by handle (app/lib/sets.ts), from the server. */
  setKinds: Readonly<Record<string, SetKind>>;
  /** How many items are priced as sets, and what that takes off, in cents. Checkout works it out again on the server. */
  setSaving: { items: number; cents: number };
};

// Checkout rejects more than this per line (see app/lib/store-checkout.ts).
export const MAX_QUANTITY_PER_ITEM = 20;

const CartContext = createContext<CartContextType | undefined>(undefined);

export function useCart() {
  const context = useContext(CartContext);
  if (context === undefined) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
}

const NO_SET_KINDS: Readonly<Record<string, SetKind>> = {};

export default function CartProvider({
  children,
  setKinds = NO_SET_KINDS,
}: {
  children: ReactNode;
  /** Which products go in a set, by handle: the site's layout works it out from the catalog. */
  setKinds?: Readonly<Record<string, SetKind>>;
}) {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [added, setAdded] = useState<CartAddedNote | null>(null);
  // Whether this page visit has added anything yet: its first add opens the cart.
  const hasAdded = useRef(false);

  // Initialize cart from localStorage
  useEffect(() => {
    setMounted(true);
    const storedCart = localStorage.getItem('cart');
    let restored: CartItem[] = [];
    if (storedCart) {
      try {
        restored = JSON.parse(storedCart);
        setCart(restored);
      } catch (error) {
        console.error('Failed to parse cart from localStorage:', error);
        localStorage.removeItem('cart');
      }
    }
    // Back from Stripe's checkout (app/lib/cart-open.ts): show the cart again, and tidy the address.
    const { open, search } = takeCartOpenParam(window.location.search);
    if (open) {
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${search}${window.location.hash}`);
      if (Array.isArray(restored) && restored.length > 0) setIsOpen(true);
    }
  }, []);

  // Update localStorage when cart changes
  useEffect(() => {
    if (mounted) {
      localStorage.setItem('cart', JSON.stringify(cart));
    }
  }, [cart, mounted]);

  const openCart = () => {
    setAdded(null);
    setIsOpen(true);
  };
  const closeCart = () => setIsOpen(false);
  const dismissAdded = useCallback(() => setAdded(null), []);

  const addToCart = (item: CartItem) => {
    // Report only what actually lands in the cart; lines are capped at MAX_QUANTITY_PER_ITEM, a download at one.
    const limit = lineQuantityLimit(cartLineHandle(item), MAX_QUANTITY_PER_ITEM);
    const existingQuantity = cart.find((cartItem) => cartItem.id === item.id)?.quantity ?? 0;
    const addedQuantity = Math.min(limit, existingQuantity + item.quantity) - existingQuantity;

    setCart((prevCart) => {
      const existingItemIndex = prevCart.findIndex((cartItem) => cartItem.id === item.id);
      
      if (existingItemIndex > -1) {
        // Update quantity if item already exists. Copy the line instead of editing it in place:
        // React can run this updater twice, which would add the quantity twice.
        return prevCart.map((cartItem, index) =>
          index === existingItemIndex
            ? {
                ...cartItem,
                quantity: Math.min(limit, cartItem.quantity + item.quantity),
              }
            : cartItem
        );
      } else {
        // Add new item
        return [...prevCart, { ...item, quantity: Math.min(limit, item.quantity) }];
      }
    });
    if (addedQuantity > 0) {
      track('product_added_to_cart', {
        product_id: item.id,
        variant_id: item.variantId,
        title: item.title,
        price: item.price,
        quantity: addedQuantity,
        size: item.size,
        color: item.color,
      });
    }
    // The visit's first add opens the cart; later ones show a short note instead (app/lib/cart-open.ts).
    const next = afterAdd({ addedThisVisit: hasAdded.current, linesBefore: cart.length, isOpen });
    hasAdded.current = true;
    if (next === 'open') openCart();
    // Size and colour lead, so a second size of the same shirt reads plainly on a narrow screen.
    else if (next === 'note') {
      const options = [item.size, item.color].filter(Boolean).join(' ');
      setAdded({ title: options ? item.title.split(' - ')[0] : item.title, options: options || undefined, key: Date.now() });
    }
  };

  const removeFromCart = (id: string) => {
    setCart((prevCart) => prevCart.filter((item) => item.id !== id));
  };

  const updateQuantity = (id: string, quantity: number) => {
    if (quantity < 1) {
      removeFromCart(id);
      return;
    }
    
    setCart((prevCart) =>
      prevCart.map((item) =>
        item.id === id
          ? { ...item, quantity: Math.min(lineQuantityLimit(cartLineHandle(item), MAX_QUANTITY_PER_ITEM), quantity) }
          : item
      )
    );
  };

  // Lets a shopper fix a saved line whose size is no longer offered.
  const updateSize = (id: string, size: string) => {
    setCart((prevCart) =>
      prevCart.map((item) =>
        item.id === id
          ? {
              ...item,
              size,
              title: item.size ? item.title.replace(` - ${item.size}`, ` - ${size}`) : item.title,
            }
          : item
      )
    );
  };

  // Stable, so effects can list it without re-running.
  const fillHandles = useCallback((handles: Readonly<Record<string, string>>) => {
    setCart((prevCart) => withHandles(prevCart, handles));
  }, []);

  // Stable too, for the thank-you page's effect.
  const clearCart = useCallback(() => setCart([]), []);

  const totalItems = cart.reduce((total, item) => total + item.quantity, 0);
  
  // Sets (app/lib/sets.ts): two tees, or a tee and the cap, cost 10% less each, as checkout charges.
  // A line whose handle isn't known yet counts at its full price until the cart fills it in.
  const setSaving = savingFromSets(
    cart.map((item) => ({
      kind: item.handle ? setKinds[item.handle] : undefined,
      unitCents: Math.round(item.price * 100),
      quantity: item.quantity,
    }))
  );
  const listCents = cart.reduce((total, item) => total + Math.round(item.price * 100) * item.quantity, 0);
  const subtotal = (listCents - setSaving.cents) / 100;

  return (
    <CartContext.Provider
      value={{
        cart,
        isOpen,
        added,
        dismissAdded,
        openCart,
        closeCart,
        addToCart,
        removeFromCart,
        updateQuantity,
        updateSize,
        fillHandles,
        clearCart,
        totalItems,
        subtotal,
        setKinds,
        setSaving,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}
