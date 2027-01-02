'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useCart } from './CartProvider';
import DrawnMockupBadge from '@/app/components/product/DrawnMockupBadge';
import { useVisitorCountryLookup } from '@/app/components/ShippingNotice';
import { aiPhotoCaption } from '@/app/lib/ai-photo';
import { track } from '@/app/lib/analytics';
import { freeShippingPickState, type SuggestionState } from '@/app/lib/cart-suggestion';
import { formatCents, freeShippingProgress, secondTeeLine, showsFreeShippingPick, toCents } from '@/app/lib/free-shipping';
import type { FreeShippingPick as Pick } from '@/app/lib/free-shipping-pick';
import {
  describeReason,
  pickCartLine,
  pickColor,
  pickImage,
  pickInOwnColor,
  pickIsUsOnly,
  pickPageHref,
} from '@/app/lib/goes-with-card';
import { cartLineHandle } from '@/app/lib/monthly-deal';
import { addingToSets, setOfferLine } from '@/app/lib/sets';
import { sizesInColor } from '@/app/lib/sizes';
import { usOnlyPlace } from '@/app/lib/us-only';

// One request per cart, country and subtotal per visit. A failed request is forgotten, so the next open tries again.
const loaded = new Map<string, Promise<Pick | null>>();
function loadPick(query: string): Promise<Pick | null> {
  let pick = loaded.get(query);
  if (!pick) {
    pick = fetch(`/api/free-shipping-pick?${query}`)
      .then((response) => {
        if (!response.ok) throw new Error(`free-shipping-pick: ${response.status}`);
        return response.json() as Promise<{ pick?: Pick | null }>;
      })
      .then((body) => body.pick ?? null)
      .catch(() => {
        loaded.delete(query);
        return null;
      });
    loaded.set(query, pick);
  }
  return pick;
}

/**
 * Above the cart's subtotal, under the free-shipping mark: one item that takes the cart past it
 * (app/lib/free-shipping-pick.ts), with its price, a size where it takes one, and an Add button. A US cart
 * holding a tee also sees what a second one adds to its total (secondTeeLine). No timers, no
 * pressure, and nothing while express is ticked, as express is charged on every order. `onState` tells the
 * cart whether it shows, so the cart shows one suggestion at a time (app/lib/cart-suggestion.ts).
 */
export default function FreeShippingPick({
  hidden = false,
  express = false,
  onState,
}: {
  hidden?: boolean;
  express?: boolean;
  onState?: (state: SuggestionState) => void;
}) {
  const { cart, subtotal, isOpen, addToCart, closeCart, setKinds, setSaving } = useCart();
  const { country, known: countryKnown } = useVisitorCountryLookup();
  const subtotalCents = toCents(subtotal);
  const wanted =
    !hidden && isOpen && showsFreeShippingPick({ express, country, subtotalCents, lineCount: cart.length });

  const variantIds = Array.from(new Set(cart.map((item) => item.variantId).filter(Boolean))).sort();
  const query = new URLSearchParams([
    ...variantIds.map((id) => ['variant', id]),
    ['country', country ?? ''],
    ['subtotal', String(subtotalCents)],
  ]).toString();
  const [result, setResult] = useState<{ query: string; pick: Pick | null } | null>(null);

  useEffect(() => {
    if (!wanted || result?.query === query) return;
    let active = true;
    void loadPick(query).then((pick) => {
      if (active) setResult({ query, pick });
    });
    return () => {
      active = false;
    };
  }, [wanted, query, result?.query]);

  // Only the answer for this very cart: an older one could promise free shipping it no longer gives.
  const answer = result?.query === query ? result.pick : undefined;
  const handlesInCart = new Set(cart.map((item) => cartLineHandle(item)));
  // Worked out while the drawer is shut too, so it opens on the right suggestion.
  const state = freeShippingPickState({
    hidden,
    express,
    countryKnown,
    country,
    subtotalCents,
    lineCount: cart.length,
    answer,
    handlesInCart,
  });
  // Before the screen paints, so the cart never shows this line beside the one it replaces.
  useLayoutEffect(() => {
    onState?.(state);
  }, [state, onState]);
  const pick = wanted && answer ? answer : null;
  const shown = pick !== null && state === 'shown';

  // One "shown" per open drawer and pick.
  const shownKey = useRef('');
  useEffect(() => {
    if (!shown || !pick) {
      if (!isOpen) shownKey.current = '';
      return;
    }
    const key = `${pick.handle}:${subtotalCents}`;
    if (key === shownKey.current) return;
    shownKey.current = key;
    track('free_shipping_pick_shown', { subtotal, pick: pick.handle, closes: pick.closesGap });
  }, [shown, pick, isOpen, subtotalCents, subtotal]);

  // The size picked for the pick in view, or that one is needed: another pick starts empty again. Nothing is
  // chosen for the shopper, as on the product page: clothes can't be exchanged.
  const [choice, setChoice] = useState({ handle: '', size: '', needed: false });
  const sizeRef = useRef<HTMLSelectElement>(null);
  if (!shown || !pick) return null;

  const cartColors = cart.map((item) => item.color);
  const { reason } = pickInOwnColor(pick, cartColors, country);
  const color = pickColor({ ...pick, reason }, cartColors);
  const image = pickImage(pick, color);
  // An AI-made picture says so above the offer, in the product cards' words and size.
  const aiCaption = image ? aiPhotoCaption({ altText: image.alt }) : null;
  const needsSize = pick.sizes.length > 0;
  // Only the sizes on sale in this colour (pick.sizes is already the product's sizesOnSale).
  const sizes = sizesInColor(pick.sizes, pick.variants ?? [], color);
  const size = choice.handle === pick.handle && sizes.includes(choice.size) ? choice.size : '';
  const sizeNeeded = choice.handle === pick.handle && choice.needed && !size;
  const matchesColor = (variant: { color?: string }) => !color || !variant.color || variant.color === color;
  const variant =
    (size && pick.variants?.find((v) => matchesColor(v) && v.size === size)) || pick.variants?.find(matchesColor);
  const canAdd = Boolean(variant && (!needsSize || sizes.length > 0));

  const price = formatCents(pick.priceCents);
  // A tee that makes a set with a tee or the cap in the cart says so, as the cap's line does (app/lib/sets.ts).
  // The sum below is at set prices, as checkout charges them; a set always reaches free shipping.
  const pickKind = setKinds[pick.handle];
  const sets = pickKind
    ? addingToSets(
        cart.map((item) => ({
          kind: item.handle ? setKinds[item.handle] : undefined,
          unitCents: Math.round(item.price * 100),
          quantity: item.quantity,
        })),
        pickKind,
        pick.priceCents
      )
    : null;
  const addedSavingCents = sets ? sets.savingCents - setSaving.cents : 0;
  const withPickCents = subtotalCents + pick.priceCents - addedSavingCents;
  const left = freeShippingProgress(withPickCents).remainingCents;
  const moreLine = pickKind === 'tee' && sets?.partner === 'tee' ? secondTeeLine(country, subtotalCents, withPickCents) : null;

  const add = () => {
    if (!variant || !canAdd) return;
    if (needsSize && !size) {
      setChoice({ handle: pick.handle, size: '', needed: true });
      sizeRef.current?.focus();
      return;
    }
    const lineSize = needsSize ? size : undefined;
    track('free_shipping_pick_added', {
      subtotal,
      pick: pick.handle,
      closes: pick.closesGap,
      ...(lineSize ? { size: lineSize } : {}),
      ...(color ? { color } : {}),
    });
    addToCart(pickCartLine(pick, variant.id, { size: lineSize, color, imageUrl: image?.url }));
    setChoice({ handle: '', size: '', needed: false });
  };

  return (
    <div className="mb-3 flex items-start gap-3 border-2 border-dark bg-club-paper p-2 text-sm">
      <div className="w-12 flex-shrink-0">
        <div className="relative h-12 w-12 overflow-hidden border-2 border-dark bg-club-yellow">
          {image && <Image src={image.url} alt="" fill className="object-cover" sizes="48px" />}
        </div>
        {image && <DrawnMockupBadge photo={{ url: image.url, altText: image.alt }} placement="below" />}
      </div>
      <div className="min-w-0 flex-1">
        {(pick.matched || aiCaption) && (
          <p className="flex flex-wrap items-baseline justify-between gap-x-2">
            {pick.matched && <span className="micro text-[10px] text-primary">{describeReason(reason)}</span>}
            {aiCaption && <span className="text-[11px] leading-[1.6]">{aiCaption}</span>}
          </p>
        )}
        <p>
          Add the{' '}
          <Link href={pickPageHref(pick, color)} onClick={closeCart} className="font-semibold underline-offset-4 hover:underline">
            {pick.title}
          </Link>{' '}
          (<span className="font-mono">{price}</span>)
          {left === 0 ? ' and this order ships free.' : ` and you are ${formatCents(left)} from free shipping.`}
          {sets?.partner && ` ${setOfferLine(sets.partner)}`}
          {moreLine && ` ${moreLine}`}
        </p>
        <div className="mt-1.5 flex items-center gap-2">
          {needsSize && (
            <label className="font-mono text-[11px] uppercase">
              <span className="sr-only">Size for the {pick.title}</span>
              <select
                ref={sizeRef}
                value={size}
                onChange={(e) => setChoice({ handle: pick.handle, size: e.target.value, needed: false })}
                aria-invalid={sizeNeeded || undefined}
                aria-describedby="free-shipping-pick-size-needed"
                className={`min-h-[40px] border-2 bg-club-slip px-1 text-base ${
                  sizeNeeded ? 'border-primary ring-2 ring-primary' : 'border-dark'
                }`}
              >
                <option value="" disabled>
                  Size
                </option>
                {sizes.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
          )}
          {color && <span className="truncate font-mono text-[11px] uppercase text-dark-light">{color}</span>}
          <button
            type="button"
            onClick={add}
            disabled={!canAdd}
            aria-label={`Add the ${pick.title}${color ? ` in ${color}` : ''} to cart`}
            className="ml-auto min-h-[40px] shrink-0 border-2 border-dark bg-club-yellow px-3 font-mono text-[11px] uppercase hover:bg-club-slip disabled:cursor-not-allowed disabled:opacity-40"
          >
            Add
          </button>
        </div>
        {/* The product page's words. Always here, so a screen reader hears it change. */}
        <p id="free-shipping-pick-size-needed" role="alert" className="text-xs font-semibold text-primary">
          {sizeNeeded && <span className="mt-1 block">Pick a size first.</span>}
        </p>
        {/* A pick that would narrow where the cart ships says so before it is added, as soon as its size does
            (app/lib/us-only.ts). The box is always here, so a screen reader hears it. */}
        <p role="status" className="text-[11px] text-dark-light">
          {pickIsUsOnly(pick, color, size, country) && <span className="mt-1 block">Ships to {usOnlyPlace()}.</span>}
        </p>
      </div>
    </div>
  );
}
