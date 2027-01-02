'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Image from 'next/image';
import GoesWithCart from './GoesWithCart';
import { MAX_QUANTITY_PER_ITEM, useCart } from './CartProvider';
import { CLOTHING_SIZES } from '@/app/lib/sizes';
import { linePriceText } from '@/app/lib/cart-line';
import { priceChangeLine } from '@/app/lib/cart-prices';
import { cartSetLine } from '@/app/lib/sets';
import { returnsLines } from '@/app/lib/returns';
import { getAnalyticsId, track } from '@/app/lib/analytics';
import { getSourceTag } from '@/app/lib/source-tag';
import ShippingNotice, { loadVisitorCountry } from '@/app/components/ShippingNotice';
import FreeShippingNote from './FreeShippingNote';
import CapOffer from './CapOffer';
import FreeShippingPick from './FreeShippingPick';
import { cartOfferField } from '@/app/lib/cap-offer';
import { checkoutProblem } from '@/app/lib/checkout-message';
import { CART_TAB_STOPS, cartTabTarget } from '@/app/lib/cart-focus';
import { isRepeatedAdd, isStrayPress, type CartPress } from '@/app/lib/cart-open';
import { cartSuggestion, type SuggestionState } from '@/app/lib/cart-suggestion';
import ChristmasOrderBy from '@/app/components/ChristmasOrderBy';
import { expressGoneNote } from '@/app/lib/express-gone';
import { isUsOnly, usOnlyItem, usOnlyNote, usOnlyPlace } from '@/app/lib/us-only';
import { MONTHLY_DEAL, MONTHLY_DEAL_HANDLE, cartLineHandle } from '@/app/lib/monthly-deal';
import {
  EUROPE,
  europeNote,
  europeShippingWords,
  isEuropeCountry,
  openEuropeCountries,
  shipsToEurope,
  type EuropeCountry,
} from '@/app/lib/europe';
import { deliveryTime, expressCartLine, expressFor, standardCartTime } from '@/app/lib/delivery-time';
import { DOWNLOAD_CART_NOTE, cartShipsNothing, expressCartCents, isDownloadHandle } from '@/app/lib/shipping';
import { cartTotal, expressCartShippingLine, formatCents, toCents } from '@/app/lib/free-shipping';

/** European countries open for orders (app/lib/europe.ts): fixed when the site is built, empty while all are off. */
const EUROPE_OPEN = openEuropeCountries();

export default function CartDrawer() {
  const { cart, isOpen, openedByAdd, openCart, closeCart, removeFromCart, updateQuantity, updateSize, subtotal, setSaving, added, dismissAdded, noteCheckout, takeLinesNow, expressPicked, pickExpress } =
    useCart();
  const drawerRef = useRef<HTMLDivElement>(null);
  // The drawer and the dark area beside it.
  const layerRef = useRef<HTMLDivElement>(null);
  // When an add opened the cart, for isStrayPress; null while the shopper opened it, or it is shut.
  const openedAt = useRef<number | null>(null);
  useLayoutEffect(() => {
    openedAt.current = isOpen && openedByAdd ? performance.now() : null;
  }, [isOpen, openedByAdd]);
  // The last press in the cart that wasn't ignored, for isRepeatedAdd.
  const lastPress = useRef<CartPress | null>(null);
  
  // A cart holding the hoodie deal goes to the deal's own checkout, from any page: the store's doesn't sell the deal,
  // while the deal's prices every other line as the store's does (app/api/monthly-deals/create-checkout-session).
  const isMonthlyDeals = cart.some((item) => cartLineHandle(item) === MONTHLY_DEAL_HANDLE);
  // Lines that keep the whole order to US addresses (app/lib/us-only.ts), said before Stripe's page.
  // Checkout works this out again on the server; this is only the note.
  const usOnlyLines = cart
    .filter((item) => isUsOnly(cartLineHandle(item), item.color, item.size))
    .map((item) => usOnlyItem(item.title, cartLineHandle(item), item.color, item.size));
  // Downloads ship nothing (app/lib/shipping.ts, DOWNLOAD_HANDLES): a cart of them alone has no shipping,
  // express, free-shipping lines or Christmas dates, and the lines that remain leave them out.
  const downloadsOnly = cartShipsNothing(cart.map((item) => cartLineHandle(item)));
  const shippedLines = cart.filter((item) => !isDownloadHandle(cartLineHandle(item)));
  const returns = returnsLines({ sized: shippedLines.some((item) => item.size) });
  // Whether this cart can go express: not with the cap or the Operator Turnaround hoodie in it.
  // Stripe's page can't offer a rate to the US alone, so Express is chosen here (expressPicked), and checkout
  // then takes US addresses only and asks for a phone number (app/lib/store-checkout.ts).
  const cartExpress = expressFor(cart.map((item) => cartLineHandle(item)));
  // True from the Checkout press until Stripe's page opens, so a second press
  // doesn't open a second checkout.
  const [checkingOut, setCheckingOut] = useState(false);
  // Why the last Checkout press failed, in words for the shopper, and the order it was about (`contents`).
  const [refused, setRefused] = useState<{ reason: string; contents: string } | null>(null);
  // Stripe's page that the browser was sent to, for which order and when; null while the shop's server is still asked.
  const sentTo = useRef<{ url: string; order: string; at: number } | null>(null);

  // Where the order goes, once a European country is open (app/lib/europe.ts): '' is the US and
  // Canada, as always. It starts on the visitor's own country when that one is open, until the
  // shopper picks. The monthly deal has its own checkout and goes to the US only.
  const offerEurope = EUROPE_OPEN.length > 0 && !isMonthlyDeals && !downloadsOnly;
  const [shipTo, setShipTo] = useState<EuropeCountry | ''>('');
  const picked = useRef(false);
  useEffect(() => {
    if (EUROPE_OPEN.length === 0) return;
    let active = true;
    void loadVisitorCountry().then((country) => {
      if (active && !picked.current && isEuropeCountry(country) && EUROPE_OPEN.includes(country)) setShipTo(country);
    });
    return () => {
      active = false;
    };
  }, []);
  const destination = offerEurope && shipTo ? shipTo : null;
  // Express goes to the US only, never with a European destination or the monthly deal's own checkout.
  const offerExpress = cartExpress && !destination && !isMonthlyDeals;
  const express = offerExpress && expressPicked;
  // An order that can go to US addresses only, for a line in it or for Express: said beside the total, in view with Checkout.
  const orderUsOnly = !destination && !downloadsOnly && (express || usOnlyLines.length > 0);
  // Express was ticked, and something added or picked since took it away: said there too, so its price doesn't vanish unexplained.
  const expressGone =
    expressPicked && !offerExpress && !downloadsOnly
      ? expressGoneNote(cart.map((item) => ({ ...item, handle: cartLineHandle(item) })), destination)
      : '';
  // What the order costs, as checkout will charge it (app/lib/free-shipping.ts): standard shipping, or express
  // when ticked. A promotion code is entered on Stripe's page, after this.
  const totals = cartTotal(
    toCents(subtotal),
    downloadsOnly
      ? 0
      : express
        ? expressCartCents(cart.map((item) => ({ handle: cartLineHandle(item), quantity: item.quantity })))
        : undefined
  );
  const total = formatCents(totals.totalCents);
  // What the shopper can change about the order. Prices are left out: a refused checkout may bring in today's
  // (takeLinesNow), and its reason has to stay then.
  const contents = JSON.stringify([cart.map(({ id, size, quantity }) => [id, size, quantity]), destination, express]);
  const problem = refused?.contents === contents ? refused.reason : '';
  // Forgotten, not just hidden, once the order changes or the cart is shut: an old reason mustn't come back over a
  // Checkout that works. One that comes while the cart is shut stays for the next opening.
  useEffect(() => {
    if (refused && refused.contents !== contents) setRefused(null);
  }, [refused, contents]);
  useEffect(() => {
    if (!isOpen) setRefused(null);
  }, [isOpen]);
  // The cart shows one suggestion at a time (app/lib/cart-suggestion.ts): the free-shipping pick or the cap's
  // line where one fits, else one "goes with" pick. Both lines report here; neither shows with a European destination.
  const [capOfferState, setCapOfferState] = useState<SuggestionState>('pending');
  const [freeShippingPickState, setFreeShippingPickState] = useState<SuggestionState>('pending');
  const suggestion = cartSuggestion({
    capOffer: destination ? 'none' : capOfferState,
    freeShippingPick: destination ? 'none' : freeShippingPickState,
  });
  // Open European countries every line can go to, for the US and Canada notice: none while all are closed.
  const cartAlsoTo = offerEurope
    ? EUROPE_OPEN.filter((country) => cart.every((item) => shipsToEurope(country, cartLineHandle(item), item.color)))
    : [];
  // Lines that can't go to the chosen European country; checkout refuses them too, on the server.
  const notToDestination = destination
    ? cart
        .filter((item) => !shipsToEurope(destination, cartLineHandle(item), item.color))
        .map((item) => item.title)
    : [];

  // Coming back from Stripe with the Back button can restore this page as it was left,
  // button still busy: free it again. Back or Forward pressed while Stripe's page loads needs the same: Chrome
  // then stays in the shop, with this drawer still on the page. While the shop's server is still being asked,
  // the button stays busy, as Stripe's page is yet to open.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      sentTo.current = null;
      setCheckingOut(false);
    };
    const onPopState = () => {
      if (sentTo.current) setCheckingOut(false);
    };
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  // Handle click outside to close
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      // The header's cart button toggles the drawer itself.
      if (target.closest('[data-cart-toggle]')) return;
      // The second tap of a double tap on Add to Cart lands beside the drawer while it slides in.
      if (layerRef.current?.contains(target) && isStrayPress(event, openedAt.current)) return;
      if (drawerRef.current && !drawerRef.current.contains(target)) {
        closeCart();
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen, closeCart]);

  // Keyboard support for the dialog: focus moves in on open, Tab stays inside,
  // Escape closes, and focus returns to where it was. closeCart changes every
  // render, so read it through a ref to run this only when the drawer opens or closes.
  const closeCartRef = useRef(closeCart);
  closeCartRef.current = closeCart;
  // The drawer opens below the header so the header's cart button stays in reach
  // as the close control. Measured on open, since the header's height varies.
  const [top, setTop] = useState(0);
  useLayoutEffect(() => {
    if (!isOpen && !added) return;
    const header = document.querySelector('header');
    setTop(header ? Math.max(0, Math.round(header.getBoundingClientRect().bottom)) : 0);
  }, [isOpen, added]);

  // The note after an add that left the cart closed goes away on its own.
  useEffect(() => {
    if (!added) return;
    const timer = window.setTimeout(dismissAdded, 5000);
    return () => window.clearTimeout(timer);
  }, [added, dismissAdded]);

  useEffect(() => {
    if (!isOpen) return;
    // Add to Cart disables itself briefly, which drops focus to the page body;
    // fall back to the header's cart button so focus has somewhere to return.
    const active = document.activeElement as HTMLElement | null;
    const previouslyFocused =
      active && active !== document.body
        ? active
        : document.querySelector<HTMLElement>('[data-cart-toggle]');
    drawerRef.current?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeCartRef.current();
        return;
      }
      const drawer = drawerRef.current;
      if (event.key !== 'Tab' || !drawer) return;
      // Tab goes through the header's cart button, which closes the cart, and the cart itself, and stays there.
      const target = cartTabTarget({
        active: document.activeElement as HTMLElement | null,
        toggle: document.querySelector<HTMLElement>('[data-cart-toggle]'),
        stops: Array.from(drawer.querySelectorAll<HTMLElement>(CART_TAB_STOPS)),
        back: event.shiftKey,
      });
      if (!target) return;
      event.preventDefault();
      target.focus();
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus({ preventScroll: true });
    };
  }, [isOpen]);

  // Prevent scrolling when drawer is open
  useEffect(() => {
    if (isOpen) {
      // As wide as the scrollbar that goes away, so the header doesn't shift sideways.
      document.body.style.paddingRight = `${window.innerWidth - document.documentElement.clientWidth}px`;
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }

    return () => {
      document.body.style.paddingRight = '';
      document.body.style.overflow = 'unset';
    };
  }, [isOpen]);

  const handleCheckout = async () => {
    if (cart.length === 0 || checkingOut) return;
    setCheckingOut(true);
    setRefused(null);

    const flow = isMonthlyDeals ? 'monthly_deals' : 'catalog';
    track('checkout_started', {
      item_count: cart.reduce((count, item) => count + item.quantity, 0),
      subtotal,
      flow,
    });

    // Pressed again right after Back or Forward: on to the same page of Stripe's. Safari may still be loading it,
    // and until then it fails whatever the shop's server is asked.
    const order = JSON.stringify([cart, destination, express]);
    const last = sentTo.current;
    if (last?.order === order && Date.now() - last.at < 60_000) {
      closeCart();
      window.location.href = last.url;
      return;
    }
    sentTo.current = null;

    try {
      // Use Stripe checkout for all products
      const apiEndpoint = isMonthlyDeals
        ? "/api/monthly-deals/create-checkout-session"
        : "/api/catalog/checkout";

      const response = await fetch(apiEndpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          items: cart,
          subtotal,
          channel: 'site',
          analytics_id: getAnalyticsId(),
          source_tag: getSourceTag(),
          // Checkout tags the order only if the cart really holds the cap (app/lib/cap-offer.ts).
          cart_offer: cartOfferField(cart),
          ...(destination ? { ship_to: destination } : {}),
          ...(express ? { express: true } : {}),
          // Stripe's Back arrow returns to this page with the cart open (app/lib/cart-open.ts).
          return_path: window.location.pathname,
        }),
      });

      if (!response.ok) {
        // Show the server's reason (e.g. "Choose a size for …") so the shopper knows what to fix.
        const { error, lines } = await response.json().catch(() => ({ error: undefined }));
        // A price changed while this page was open: the cart takes today's, to be looked at before paying.
        if (Array.isArray(lines)) takeLinesNow(cart, lines);
        throw new Error(typeof error === "string" ? error : "Failed to create checkout session");
      }

      const { url } = await response.json();
      noteCheckout(url, cart);

      // Close cart drawer
      closeCart();

      // Redirect to Stripe Checkout
      sentTo.current = { url, order, at: Date.now() };
      window.location.href = url;
    } catch (error) {
      console.error('Error creating checkout:', error);
      const reason = error instanceof Error ? error.message : '';
      track('checkout_failed', { reason: reason || 'unknown', flow });
      setCheckingOut(false);
      // In the cart as well as in a message box: some apps' own browsers hide those without a word.
      setRefused({ reason: checkoutProblem(error), contents });
      alert(checkoutProblem(error));
    }
  };

  // The drawer stays in the page so it can slide in and out. When closed it is
  // hidden (visibility), which also keeps it out of the tab order and screen readers;
  // on close, hiding waits until the 300ms slide-out has finished.
  const itemCount = cart.reduce((count, item) => count + item.quantity, 0);

  return (
    <>
    {added && !isOpen && (
      <div
        style={{ top: top + 8 }}
        className="fixed inset-x-3 z-[36] flex items-center gap-3 border-2 border-dark bg-club-slip px-3 py-2 shadow-hard-sm sm:left-auto sm:right-4 sm:w-[380px]"
      >
        <p role="status" className="min-w-0 flex-1 truncate text-sm">
          <span className="font-semibold">Added{added.options ? ` ${added.options}` : ''}:</span> {added.title}
        </p>
        <button onClick={openCart} className="btn btn-primary min-h-[44px] shrink-0 px-3 text-sm">
          View cart ({itemCount})
        </button>
        <button
          onClick={dismissAdded}
          aria-label="Close"
          className="min-h-[44px] min-w-[32px] shrink-0 font-mono text-lg leading-none hover:text-primary"
        >
          ×
        </button>
      </div>
    )}
    <div
      ref={layerRef}
      // Before anything in the cart hears it: Checkout, Express, Remove and the rest.
      onClickCapture={(event) => {
        const { clientX, clientY, timeStamp, detail } = event;
        const press = { clientX, clientY, timeStamp, detail, lines: cart.length };
        if (!isStrayPress(event, openedAt.current) && !isRepeatedAdd(press, lastPress.current)) {
          lastPress.current = press;
          return;
        }
        event.preventDefault();
        event.stopPropagation();
      }}
      style={{ top }}
      className={`fixed inset-x-0 bottom-0 z-[35] motion-reduce:[transition:none] ${
        isOpen ? 'visible [transition:visibility_0s]' : 'pointer-events-none invisible [transition:visibility_0s_linear_300ms]'
      }`}
    >
      {/* Only the backdrop fades; the drawer stays solid while it slides. */}
      <div
        aria-hidden="true"
        className={`absolute inset-0 bg-club-blue-dark/60 transition-opacity duration-300 motion-reduce:transition-none ${
          isOpen ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <div
        ref={drawerRef}
        id="cart-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cart-title"
        // Read out as the cart opens, for an item added while it was shut; its own live region speaks while it is open.
        aria-describedby={expressGone ? 'cart-express-gone' : undefined}
        tabIndex={-1}
        // One scrolling panel, with Checkout pinned at its foot: on a phone, a small scroll box inside a
        // tall fixed footer cut lines and picks off. What takes the focus stops above that foot (about 290px), not
        // under it, with room for "Pick a size first." below a size box. On a phone held sideways (shallow) only the
        // Checkout button and one line above it are pinned, about 80px.
        className={`absolute bottom-0 right-0 top-0 flex w-full flex-col overflow-y-auto overscroll-contain scroll-pb-[330px] shallow:scroll-pb-[120px] border-l-2 border-dark bg-club-slip px-5 pt-5 [@media(max-height:600px)]:!pt-2 shadow-[-10px_0_0_#22221E] outline-none transition-transform duration-300 motion-reduce:transition-none max-w-md sm:w-[420px] sm:px-6 sm:pt-6 [container-type:inline-size] ${
          isOpen ? 'translate-x-0 ease-out' : 'translate-x-[calc(100%+12px)] ease-in'
        }`}
      >
        {/* On a short phone this shrinks, so the first item's − and + stay in view when the set's line makes the foot taller. */}
        <div className="border-b-2 border-dashed border-dark pb-4 [@media(max-height:600px)]:pb-1">
          <div>
            <p className="micro [@media(max-height:600px)]:hidden">A–OK / Store receipt</p>
            <h2 id="cart-title" className="display-heading mt-1 text-4xl sm:text-5xl [@media(max-height:600px)]:mt-0 [@media(max-height:600px)]:!text-2xl/none">
              Your cart
            </h2>
          </div>
        </div>

        {/* Said by a screen reader after +, − and Remove, or when a price changes. It stays here while its words
            change, also when the cart empties: a line that comes with its words already in it isn't always read. */}
        <p role="status" className="sr-only">
          {itemCount === 0
            ? 'Your cart is empty.'
            : `${itemCount} item${itemCount === 1 ? '' : 's'} in your cart. ${
                destination ? `Subtotal ${formatCents(totals.subtotalCents)}` : `Total ${total}`
              }.`}
        </p>
        {cart.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center pb-5 text-center">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="mb-3 h-10 w-10 text-dark-light"
            >
              <circle cx="8" cy="21" r="1" />
              <circle cx="19" cy="21" r="1" />
              <path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12" />
            </svg>
            <p className="micro">0 line items</p>
            <p className="mt-1 text-base font-semibold">Your cart is empty</p>
            <button
              onClick={closeCart}
              className="btn btn-primary mt-5"
            >
              Continue Shopping
            </button>
          </div>
        ) : (
          <>
            <div className="flex-1 py-2 shallow:pt-0">
              {cart.map((item) => (
                <div key={item.id} className="flex border-b border-dashed border-dark py-3 text-sm">
                  <div className="relative h-14 w-14 flex-shrink-0 overflow-hidden border-2 border-dark bg-club-yellow">
                    <Image
                      src={item.image || '/product-placeholder.jpg'}
                      alt={item.title}
                      fill
                      className="object-cover"
                      sizes="(max-width: 768px) 12vw, 10vw"
                    />
                  </div>
                  <div className="ml-3 flex min-w-0 flex-1 flex-col">
                    <div className="flex justify-between gap-2 text-sm font-semibold">
                      <h3 className="truncate text-sm font-semibold">{item.title}</h3>
                      <p className="shrink-0 text-right font-mono text-sm">{linePriceText(item.price, item.quantity).total}</p>
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-x-3 font-mono text-[11px] uppercase text-dark-light">
                      {item.size && CLOTHING_SIZES.includes(item.size) && <span>Size: {item.size}</span>}
                      {item.size && !CLOTHING_SIZES.includes(item.size) && (
                        // Saved before the size list changed: let the shopper pick an offered size.
                        <label className="text-primary">
                          {item.size} is no longer offered. Size:{' '}
                          <select
                            value=""
                            onChange={(e) => updateSize(item.id, e.target.value)}
                            className="border border-dark bg-club-paper text-base"
                          >
                            <option value="" disabled>Choose</option>
                            {CLOTHING_SIZES.map((size) => (
                              <option key={size} value={size}>{size}</option>
                            ))}
                          </select>
                        </label>
                      )}
                      {item.color && <span>Color: {item.color}</span>}
                    </div>
                    {priceChangeLine(item) && <p className="mt-0.5 text-xs">{priceChangeLine(item)}</p>}
                    {/* As on the deal's page: its photo shows one colour. A line saved with an older photo shows another. */}
                    {item.image === MONTHLY_DEAL.images[0] && cartLineHandle(item) === MONTHLY_DEAL_HANDLE && item.color !== MONTHLY_DEAL.photoColor && (
                      <p className="mt-0.5 text-[11px] text-dark-light">Shown in {MONTHLY_DEAL.photoColor}.</p>
                    )}
                    <div className="mt-2 flex items-center justify-between">
                      <div className="flex items-center border-2 border-dark bg-club-paper font-mono">
                        <button
                          onClick={() => updateQuantity(item.id, item.quantity - 1)}
                          className="min-h-[40px] min-w-[40px] text-xs hover:bg-club-yellow"
                          aria-label={`Decrease quantity, ${item.title}`}
                        >
                          -
                        </button>
                        <span className="px-2 text-xs">{item.quantity}</span>
                        <button
                          onClick={() => updateQuantity(item.id, item.quantity + 1)}
                          disabled={item.quantity >= MAX_QUANTITY_PER_ITEM}
                          className="min-h-[40px] min-w-[40px] text-xs hover:bg-club-yellow disabled:cursor-not-allowed disabled:opacity-40"
                          aria-label={`Increase quantity, ${item.title}`}
                        >
                          +
                        </button>
                      </div>
                      {/* From 2 on, the single price: in this row, so + adds no line that would move + itself. */}
                      {item.quantity > 1 && (
                        <span className="flex-1 px-2 font-mono text-[11px] text-dark-light">
                          {linePriceText(item.price, item.quantity).each}
                        </span>
                      )}
                      <button
                        onClick={() => removeFromCart(item.id)}
                        aria-label={`Remove ${item.title}`}
                        className="min-h-[44px] px-1 font-mono text-[11px] uppercase text-primary underline underline-offset-4 hover:text-primary-dark"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </div>
              ))}
              {/* While another suggestion shows, the panel still fills in handles, for the shipping note. */}
              <GoesWithCart showPicks={suggestion === 'goes-with'} />
              <div className="mt-2">
                {offerEurope && (
                  <label className="mb-3 flex items-center justify-between gap-3 text-xs">
                    <span className="micro">Ship to</span>
                    <select
                      value={shipTo}
                      onChange={(event) => {
                        picked.current = true;
                        const value = event.target.value;
                        setShipTo(isEuropeCountry(value) ? value : '');
                      }}
                      className="min-h-[40px] border-2 border-dark bg-white px-2 font-mono text-base"
                    >
                      <option value="">US or Canada</option>
                      {EUROPE_OPEN.map((country) => (
                        <option key={country} value={country}>
                          {EUROPE[country].label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {/* The cap ships to the US only, and the monthly deal has its own checkout, so neither gets the offer.
                    Express is charged on every order, so with it ticked neither line suggests anything for free shipping.
                    The pick goes first where both fit, so the cart never shows two. */}
                {!destination && (
                  <CapOffer
                    hidden={isMonthlyDeals || express || downloadsOnly}
                    showing={suggestion === 'cap-offer'}
                    onState={setCapOfferState}
                  />
                )}
                {!destination && (
                  <FreeShippingPick
                    hidden={isMonthlyDeals || downloadsOnly}
                    express={express}
                    onState={setFreeShippingPickState}
                  />
                )}
                {/* Norway pays its shipping on every order, so the free-shipping line is only for the rest. Express is
                    charged on every order too, so with it ticked the cart says what express costs instead. */}
                {downloadsOnly ? (
                  <p className="mt-1 text-xs text-dark-light">{DOWNLOAD_CART_NOTE}</p>
                ) : express ? (
                  <p className="mb-3 text-sm font-semibold" aria-live="polite">
                    {expressCartShippingLine(totals.shippingCents, totals.subtotalCents)}
                  </p>
                ) : (
                  (!destination || EUROPE[destination].freeFromCents !== null) && <FreeShippingNote />
                )}
                {destination ? (
                  <div className="mt-1">
                    <p className="micro text-[10px] text-dark-light">
                      Ships to {EUROPE[destination].name}. Shipping {europeShippingWords(destination)}. Taxes calculated at checkout.
                    </p>
                    <p className="mt-1 text-xs text-dark-light">{deliveryTime(undefined, [destination])}</p>
                    {notToDestination.length > 0 && (
                      <p role="note" className="mt-2 border-2 border-dark bg-club-yellow px-3 py-2 text-xs">
                        {europeNote(destination, notToDestination)}
                      </p>
                    )}
                  </div>
                ) : downloadsOnly ? null : (
                  <>
                    <ShippingNotice
                      className="mt-1"
                      countries={usOnlyLines.length > 0 ? ['US'] : undefined}
                      alsoTo={cartAlsoTo}
                      limit={usOnlyLines.length > 0 ? usOnlyNote(usOnlyLines, { saysOrder: false }) : undefined}
                      saysPlace={!orderUsOnly}
                    />
                    {/* The usual time to the US, where the cart is too narrow for it in the Shipping row below: never in both. */}
                    {!express && (
                      <p className="mt-1 hidden text-xs text-dark-light [@container(max-width:19.8rem)]:block">
                        Standard delivery: {standardCartTime(false)}.
                      </p>
                    )}
                    {/* Paid express, chosen here, where this cart can go express (expressFor). Where it can't, the reason:
                        the other items' pages say that Express is chosen in the cart. Not while an item saved long ago is still
                        looked up (GoesWithCart): until then it counts as one that can't go express. */}
                    {!offerExpress && !expressPicked && cart.every((item) => cartLineHandle(item)) && (
                      <p className="mt-1 text-xs text-dark-light">
                        {expressGoneNote(cart.map((item) => ({ ...item, handle: cartLineHandle(item) })))}
                      </p>
                    )}
                    {offerExpress && (
                      <label className="mt-2 flex items-start gap-2 text-xs text-dark-light">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={expressPicked}
                          onChange={(event) => pickExpress(event.target.checked)}
                        />
                        <span>
                          <span className="font-bold text-dark">Express to a US address</span>: {expressCartLine()}
                        </span>
                      </label>
                    )}
                    {/* The Christmas dates are for the US and Canada only. */}
                    <ChristmasOrderBy
                      placement="cart"
                      express={express}
                      expressOffered={offerExpress}
                      className="mt-1"
                      lines={shippedLines.map((item) => ({ handle: cartLineHandle(item), color: item.color, size: item.size }))}
                    />
                  </>
                )}
              </div>
            </div>
            {/* On a phone held sideways (shallow) this foot would cover the whole cart, items and all. There its box goes
                (contents), and of what it holds only the Checkout button stays pinned, with the total on it and the return
                rule in short above it. */}
            <div className="sticky bottom-0 shallow:contents -mx-5 border-t-2 border-dashed border-dark bg-club-slip px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:-mx-6 sm:px-6">
              {/* Sets (app/lib/sets.ts): what two tees, or a tee and the cap, take off. The subtotal below includes it. */}
              {setSaving.cents > 0 && (
                <div className="mb-1 flex justify-between text-sm">
                  <p>{cartSetLine(setSaving.items)}</p>
                  <p className="font-mono">−{formatCents(setSaving.cents)}</p>
                </div>
              )}
              {destination ? (
                <div className="flex justify-between text-lg font-bold">
                  <p>SUBTOTAL</p>
                  <p className="font-mono">${subtotal.toFixed(2)}</p>
                </div>
              ) : (
                // The US and Canada: the shipping checkout will charge, and the total, so Stripe's page holds no surprise.
                <dl>
                  <div className="flex justify-between text-sm">
                    <dt>Subtotal</dt>
                    <dd className="font-mono">{formatCents(totals.subtotalCents)}</dd>
                  </div>
                  <div className="flex justify-between text-sm">
                    <dt className={orderUsOnly ? 'font-semibold' : undefined}>
                      {orderUsOnly ? `${express ? 'Ships Express' : 'Ships'} to ${usOnlyPlace()}` : 'Shipping'}
                      {/* The usual time to the US, here so it is in view with Checkout. It fits on one line on a phone 360 wide,
                          so this foot hides no more of the items. In a cart narrower than that for its letters (rem), a phone's
                          or a computer's, it would take a second line and cover their buttons, so it stands above instead.
                          With Express ticked, its own line gives the time. */}
                      {!express && !downloadsOnly && (
                        <span className="text-xs font-normal tracking-tight [@container(max-width:19.8rem)]:hidden">, {standardCartTime(orderUsOnly)}</span>
                      )}
                    </dt>
                    <dd className="font-mono">
                      {downloadsOnly ? 'None' : totals.shippingCents === 0 ? 'Free' : formatCents(totals.shippingCents)}
                    </dd>
                  </div>
                  <div className="mt-1 flex justify-between text-lg font-bold">
                    <dt>TOTAL</dt>
                    <dd className="font-mono">{total}</dd>
                  </div>
                </dl>
              )}
              {/* Always here, so a screen reader hears Express go. */}
              <p id="cart-express-gone" role="status" className="text-xs font-semibold">
                {expressGone && <span className="mt-1 block">{expressGone}</span>}
              </p>
              {/* The return rule, for lines added without a product page's size box in view (the gift guide, a pick). */}
              {!downloadsOnly && (
                <p className="mt-2 text-xs">
                  {returns.rule} {returns.refund}
                </p>
              )}
              <div className="mt-3 shallow:sticky shallow:bottom-0 shallow:border-t-2 shallow:border-dashed shallow:border-dark shallow:bg-club-slip shallow:pb-2 shallow:pt-1">
                {/* Sideways the return rule above scrolls out of view, so its short form stays with the button. A screen
                    reader has just read the full one. */}
                {!downloadsOnly && (
                  <p aria-hidden="true" className="hidden text-xs shallow:mb-1 shallow:block">
                    {returns.short}
                  </p>
                )}
                {/* Always here, so a screen reader hears the reason arrive. */}
                <p role="alert" className="text-sm font-semibold text-primary">
                  {problem && <span className="mb-2 block shallow:mb-1">{problem}</span>}
                </p>
                {/* aria-disabled rather than disabled, so focus stays on the button while it works. */}
                <button
                  onClick={handleCheckout}
                  aria-disabled={checkingOut}
                  // Faded while a cart that an add opened still ignores taps (OPENING_PAUSE_MS), so the wait can be seen.
                  className={`btn btn-primary min-h-[52px] shallow:min-h-[44px] w-full justify-between aria-disabled:cursor-wait aria-disabled:opacity-60 ${
                    isOpen && openedByAdd ? 'cart-pause' : ''
                  }`}
                >
                  <span>
                    {checkingOut ? 'Opening checkout…' : 'Checkout'}
                    {/* As in the TOTAL line, which scrolls there. A European order's line gives only a subtotal. */}
                    {!checkingOut && !destination && <span className="hidden shallow:inline"> {total}</span>}
                  </span>{' '}
                  <span aria-hidden="true">↗</span>
                </button>
                <span role="status" className="sr-only">
                  {checkingOut ? 'Opening checkout' : ''}
                </span>
              </div>
              <div className="mt-1 flex justify-center text-xs">
                <button
                  onClick={closeCart}
                  className="micro min-h-[44px] px-2 underline underline-offset-4 hover:text-primary"
                >
                  Continue Shopping
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
    </>
  );
}
