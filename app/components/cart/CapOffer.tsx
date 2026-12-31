'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { useCart } from './CartProvider';
import DrawnMockupBadge from '@/app/components/product/DrawnMockupBadge';
import { useVisitorCountryLookup } from '@/app/components/ShippingNotice';
import { track } from '@/app/lib/analytics';
import { CAP_OFFER_TAG, type CapOfferProduct } from '@/app/lib/cap-offer';
import { capOfferState, type SuggestionState } from '@/app/lib/cart-suggestion';
import { formatCents, toCents } from '@/app/lib/free-shipping';
import { cartLineHandle } from '@/app/lib/monthly-deal';
import { joinsASet, SET_PERCENT_OFF } from '@/app/lib/sets';
import { isUsOnly, usOnlyPlace } from '@/app/lib/us-only';

// The cap, loaded once per visit. A failed request is forgotten, so the next open tries again.
let loading: Promise<CapOfferProduct | null> | null = null;
function loadCapOffer(): Promise<CapOfferProduct | null> {
  loading ??= fetch('/api/cap-offer')
    .then((response) => {
      if (!response.ok) throw new Error(`cap-offer: ${response.status}`);
      return response.json() as Promise<{ offer?: CapOfferProduct | null }>;
    })
    .then((body) => body.offer ?? null)
    .catch(() => {
      loading = null;
      return null;
    });
  return loading;
}

/**
 * Above the cart's subtotal, for a US cart under the free-shipping mark that the cap would take
 * past it (app/lib/cap-offer.ts): one plain line offering the cap, with a colour and an Add button.
 * No timers, no pressure; nothing for Canada or for a cart that already ships free. `onState` tells the
 * cart whether it could show, and `showing` is the cart's answer: one suggestion at a time, a matching tee
 * before the cap (app/lib/cart-suggestion.ts).
 */
export default function CapOffer({
  hidden = false,
  showing,
  onState,
}: {
  hidden?: boolean;
  showing: boolean;
  onState?: (state: SuggestionState) => void;
}) {
  const { cart, subtotal, isOpen, addToCart, setKinds } = useCart();
  const { country, known: countryKnown } = useVisitorCountryLookup();
  const [cap, setCap] = useState<CapOfferProduct | null>(null);
  const [capLoaded, setCapLoaded] = useState(false);
  const [color, setColor] = useState('');

  useEffect(() => {
    if (!isOpen || cap) return;
    let active = true;
    void loadCapOffer().then((offer) => {
      if (!active) return;
      setCap(offer);
      setCapLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [isOpen, cap]);

  const subtotalCents = toCents(subtotal);
  // Worked out while the drawer is shut too, so it opens on the right suggestion.
  const state = capOfferState({
    hidden,
    countryKnown,
    country,
    capPriceCents: cap?.priceCents ?? null,
    capLoaded,
    subtotalCents,
    lines: cart.map((item) => ({ handle: cartLineHandle(item) })),
  });
  // Before the screen paints, so the cart never shows this line beside the one it replaces.
  useLayoutEffect(() => {
    onState?.(state);
  }, [state, onState]);
  const shown = showing && isOpen && state === 'shown';

  // One "shown" per open drawer and subtotal.
  const shownKey = useRef('');
  useEffect(() => {
    if (!shown) {
      if (!isOpen) shownKey.current = '';
      return;
    }
    const key = String(subtotalCents);
    if (key === shownKey.current) return;
    shownKey.current = key;
    track('cap_offer_shown', { subtotal });
  }, [shown, isOpen, subtotalCents, subtotal]);

  if (!shown || !cap) return null;

  const variant = cap.variants.find((option) => option.color === color) ?? cap.variants[0];
  const price = formatCents(cap.priceCents);
  // With a tee in the cart, the cap makes a set (app/lib/sets.ts): both 10% off.
  const makesASet =
    setKinds[cap.handle] === 'cap' &&
    joinsASet(
      cart.map((item) => ({
        kind: item.handle ? setKinds[item.handle] : undefined,
        unitCents: Math.round(item.price * 100),
        quantity: item.quantity,
      })),
      'cap',
      cap.priceCents
    );

  const add = () => {
    track('cap_offer_added', { subtotal, color: variant.color });
    addToCart({
      // The same line the cap's own page would add, so the two merge.
      id: [variant.id, variant.color].join(':'),
      title: `${cap.title} - ${variant.color}`,
      price: cap.priceCents / 100,
      quantity: 1,
      image: variant.image,
      variantId: variant.id,
      handle: cap.handle,
      color: variant.color,
      offer: CAP_OFFER_TAG,
    });
  };

  return (
    <div className="mb-3 flex items-center gap-3 border-2 border-dark bg-club-paper p-2 text-sm">
      <div className="w-12 flex-shrink-0">
        <div className="relative h-12 w-12 overflow-hidden border-2 border-dark bg-club-yellow">
          <Image src={variant.image} alt="" fill className="object-cover" sizes="48px" />
        </div>
        <DrawnMockupBadge photo={{ url: variant.image, altText: variant.imageAlt }} placement="below" />
      </div>
      <div className="min-w-0 flex-1">
        <p>
          Add the {cap.title} (<span className="font-mono">{price}</span>) and this order ships free
          {isUsOnly(cap.handle, variant.color) && `, to ${usOnlyPlace()}`}.
          {makesASet && ` With your tee it's a set: ${SET_PERCENT_OFF}% off both.`}
        </p>
        <div className="mt-1.5 flex items-center gap-2">
          {cap.variants.length > 1 ? (
            <label className="font-mono text-[11px] uppercase">
              <span className="sr-only">Color for the {cap.title}</span>
              <select
                value={variant.color}
                onChange={(e) => setColor(e.target.value)}
                className="min-h-[40px] border-2 border-dark bg-club-slip px-1 text-base"
              >
                {cap.variants.map((option) => (
                  <option key={option.id} value={option.color}>
                    {option.color}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span className="font-mono text-[11px] uppercase text-dark-light">{variant.color}</span>
          )}
          <button
            type="button"
            onClick={add}
            aria-label={`Add the ${cap.title} in ${variant.color} to cart`}
            className="ml-auto min-h-[40px] shrink-0 border-2 border-dark bg-club-yellow px-3 font-mono text-[11px] uppercase hover:bg-club-slip"
          >
            Add
          </button>
        </div>
      </div>
    </div>
  );
}
