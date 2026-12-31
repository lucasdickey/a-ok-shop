'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import { trackOnceStarted } from '@/app/lib/analytics';
import { keepExpress, keptExpress, noteCheckout, sharedCart, type DeviceStorage } from '@/app/lib/saved-cart';
import { withHandles } from '@/app/lib/goes-with-card';
import { loadLinesNow, withLinesNow, type LineNow } from '@/app/lib/cart-prices';
import type { CartOfferTag } from '@/app/lib/cap-offer';
import { afterAdd, takeCartOpenParam } from '@/app/lib/cart-open';
import { setSaving as savingFromSets, type SetKind } from '@/app/lib/sets';

export type CartItem = {
  id: string;
  title: string;
  price: number;
  /** What it cost when it was added, only while that isn't `price` (app/lib/cart-prices.ts). */
  addedPrice?: number;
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
  /** The open cart was opened by an add, not by the shopper, so a tap may still be on its way (app/lib/cart-open.ts). */
  openedByAdd: boolean;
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
  /** Puts the lines the server was `asked` about at its prices (app/lib/cart-prices.ts), as when checkout refuses an old one. */
  takeLinesNow: (asked: CartItem[], now: readonly LineNow[]) => void;
  /** Notes what the checkout at `url` was sent, so paying takes out only that (app/lib/saved-cart.ts). */
  noteCheckout: (url: string, sent: CartItem[]) => void;
  /** Empties the cart or, given the end of a paid order's id, takes out what that order held. */
  clearCart: (paidOrder?: string) => void;
  totalItems: number;
  /** What checkout charges for the items, in dollars: the lines' prices less what sets take off. */
  subtotal: number;
  /** The shopper ticked Express in this visit. Whether the cart can go express is the cart's to say (CartDrawer). */
  expressPicked: boolean;
  pickExpress: (picked: boolean) => void;
  /** Which products go in a set, by handle (app/lib/sets.ts), from the server. */
  setKinds: Readonly<Record<string, SetKind>>;
  /** How many items are priced as sets, and what that takes off, in cents. Checkout works it out again on the server. */
  setSaving: { items: number; cents: number };
};

// Checkout rejects more than this per line (see app/lib/store-checkout.ts).
export const MAX_QUANTITY_PER_ITEM = 20;

const tabStorage: DeviceStorage = () => window.sessionStorage;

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
  // The cart saved on this device, which every open tab shares (app/lib/saved-cart.ts), and the copy on the page.
  const [saved] = useState(() => sharedCart(() => window.localStorage));
  const [cart, drawCart] = useState<CartItem[]>([]);
  // Express, kept for this tab, so it is still ticked after a look at Stripe's page.
  const [expressPicked, drawExpress] = useState(false);
  const pickExpress = useCallback((picked: boolean) => {
    keepExpress(picked, tabStorage);
    drawExpress(picked);
  }, []);
  // An emptied cart, whichever tab emptied it, forgets Express: the next order starts afresh.
  const showCart = useCallback(
    (lines: CartItem[]) => {
      drawCart(lines);
      if (lines.length === 0) pickExpress(false);
    },
    [pickExpress]
  );
  // Every change goes through the saved cart, so it adds to what another tab did. Stable, for effects.
  const setCart = useCallback((change: (cart: CartItem[]) => CartItem[]) => showCart(saved.change(change)), [saved, showCart]);
  const [isOpen, setIsOpen] = useState(false);
  const [openedByAdd, setOpenedByAdd] = useState(false);
  const [added, setAdded] = useState<CartAddedNote | null>(null);
  // Whether this page visit has added anything yet: its first add opens the cart.
  const hasAdded = useRef(false);

  // Start from the cart saved on this device, if the browser keeps one, and keep up with the other tabs
  useEffect(() => {
    const restored = saved.catchUp();
    showCart(restored);
    drawExpress(keptExpress(tabStorage));
    // Back from Stripe's checkout (app/lib/cart-open.ts): show the cart again, and tidy the address.
    const { open, search } = takeCartOpenParam(window.location.search);
    if (open) {
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${search}${window.location.hash}`);
      if (restored.length > 0) setIsOpen(true);
    }
    return saved.watch(window, document, showCart);
  }, [saved, showCart]);

  // A page the browser kept whole and brings back with Back: an order may have been paid, or an hour gone by, since.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) drawExpress(keptExpress(tabStorage));
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  const openCart = () => {
    setAdded(null);
    setOpenedByAdd(false);
    setIsOpen(true);
  };
  const closeCart = () => setIsOpen(false);
  const dismissAdded = useCallback(() => setAdded(null), []);

  const addToCart = (item: CartItem) => {
    // Report only what actually lands in the cart; lines are capped at MAX_QUANTITY_PER_ITEM.
    const existingQuantity = cart.find((cartItem) => cartItem.id === item.id)?.quantity ?? 0;
    const addedQuantity = Math.min(MAX_QUANTITY_PER_ITEM, existingQuantity + item.quantity) - existingQuantity;

    setCart((prevCart) => {
      const existingItemIndex = prevCart.findIndex((cartItem) => cartItem.id === item.id);
      
      if (existingItemIndex > -1) {
        // Update quantity if item already exists. Copy the line instead of editing it in place:
        // the cart on the page still holds the old one.
        return prevCart.map((cartItem, index) =>
          index === existingItemIndex
            ? {
                ...cartItem,
                quantity: Math.min(MAX_QUANTITY_PER_ITEM, cartItem.quantity + item.quantity),
              }
            : cartItem
        );
      } else {
        // Add new item
        return [...prevCart, { ...item, quantity: Math.min(MAX_QUANTITY_PER_ITEM, item.quantity) }];
      }
    });
    if (addedQuantity > 0) {
      // An add kept from before the page worked (app/lib/early-taps.ts) can come before PostHog has loaded.
      void trackOnceStarted('product_added_to_cart', {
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
    if (next === 'open') {
      openCart();
      setOpenedByAdd(true);
    }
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
        item.id === id ? { ...item, quantity: Math.min(MAX_QUANTITY_PER_ITEM, quantity) } : item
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
  }, [setCart]);

  const takeLinesNow = useCallback(
    (asked: CartItem[], now: readonly LineNow[]) => setCart((prevCart) => withLinesNow(prevCart, asked, now)),
    [setCart]
  );

  // Today's prices for a cart that may be days old: on each page, when the cart opens or its lines change, and when
  // the tab comes back into view. With no answer the saved prices stay, and checkout refuses any that is out of date.
  const lineIds = cart.map((item) => `${item.id}/${item.size}`).join();
  useEffect(() => {
    if (!lineIds) return;
    const refresh = () => {
      if (document.visibilityState === 'hidden') return;
      const asked = saved.catchUp();
      loadLinesNow(asked).then((now) => takeLinesNow(asked, now), () => {});
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, [lineIds, isOpen, saved, takeLinesNow]);

  // Stable too, for the thank-you page's effect.
  const clearCart = useCallback(
    (paidOrder?: string) => {
      showCart(paidOrder ? saved.paid(paidOrder, tabStorage) : saved.change(() => []));
      pickExpress(false);
    },
    [saved, showCart, pickExpress]
  );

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
        openedByAdd,
        added,
        dismissAdded,
        openCart,
        closeCart,
        addToCart,
        removeFromCart,
        updateQuantity,
        updateSize,
        fillHandles,
        takeLinesNow,
        noteCheckout: (url, sent) => noteCheckout(url, sent, tabStorage),
        clearCart,
        totalItems,
        subtotal,
        expressPicked,
        pickExpress,
        setKinds,
        setSaving,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}
