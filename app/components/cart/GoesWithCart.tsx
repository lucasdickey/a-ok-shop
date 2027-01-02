'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useCart, type CartItem } from './CartProvider';
import DrawnMockupBadge from '@/app/components/product/DrawnMockupBadge';
import { useVisitorCountry } from '@/app/components/ShippingNotice';
import { aiPhotoCaption } from '@/app/lib/ai-photo';
import { track } from '@/app/lib/analytics';
import { goesWithInCart } from '@/app/lib/cart-suggestion';
import {
  describeReason,
  pickCartLine,
  pickColor,
  pickForCountry,
  pickImage,
  pickInOwnColor,
  pickIsUsOnly,
  type GoesWithCard,
} from '@/app/lib/goes-with-card';
import { sizesInColor } from '@/app/lib/sizes';
import { usOnlyPlace } from '@/app/lib/us-only';

// One request per cart's contents per visit. A failed request is forgotten, so the next open tries again.
// `handles` is each cart variant's product handle, as the server knows it, for the cart's shipping note.
type Loaded = { picks: GoesWithCard[]; from: string[]; handles: Record<string, string> };
const loaded = new Map<string, Promise<Loaded>>();
function loadPicks(variantIds: string[]): Promise<Loaded> {
  const key = variantIds.join(',');
  let picks = loaded.get(key);
  if (!picks) {
    const query = new URLSearchParams(variantIds.map((id) => ['variant', id]));
    picks = fetch(`/api/goes-with?${query}`)
      .then((response) => {
        if (!response.ok) throw new Error(`goes-with: ${response.status}`);
        return response.json() as Promise<{ picks?: GoesWithCard[]; from?: string[]; handles?: Record<string, string> }>;
      })
      .then((body) => ({ picks: body.picks ?? [], from: body.from ?? [], handles: body.handles ?? {} }))
      .catch((error) => {
        loaded.delete(key);
        throw error;
      });
    loaded.set(key, picks);
  }
  return picks;
}

/**
 * Under the cart's lines: the product that goes best with what is in it (app/lib/goes-with.ts), with a
 * size picker and an Add button. Says why in a few words; no timers, no pressure. The cart shows it only
 * when no free-shipping line does, one suggestion at a time (app/lib/cart-suggestion.ts).
 */
export default function GoesWithCart({ showPicks = true }: {
  /**
   * False while another suggestion shows: it then only fills in handles for the shipping note.
   */
  showPicks?: boolean;
} = {}) {
  const { cart, isOpen, addToCart, closeCart, fillHandles } = useCart();
  const country = useVisitorCountry();
  const variantIds = Array.from(new Set(cart.map((item) => item.variantId).filter(Boolean))).sort();
  const key = variantIds.join(',');
  const [result, setResult] = useState<({ key: string } & Loaded) | null>(null);

  useEffect(() => {
    if (!isOpen || !key || result?.key === key) return;
    let cancelled = false;
    loadPicks(key.split(',')).then(
      (body) => {
        // Lines saved without a handle (before the shipping note) get it here, so the note covers them.
        fillHandles(body.handles);
        if (!cancelled) setResult({ key, ...body });
      },
      () => {} // no picks this time; the cart works as before
    );
    return () => {
      cancelled = true;
    };
  }, [isOpen, key, result?.key, fillHandles]);

  // Picks for an earlier cart stay up until the new ones arrive, minus anything now in the cart, and
  // minus US-only colours for a visitor not known to be in the US (the cap, for one).
  const inCart = new Set(cart.map((item) => item.variantId));
  const cartColors = cart.map((item) => item.color);
  const picks = goesWithInCart(
    (result?.picks ?? [])
      .filter((pick) => !pick.variants?.some((variant) => inCart.has(variant.id)))
      .map((pick) => pickForCountry(pickInOwnColor(pick, cartColors, country), country))
      .filter((pick): pick is GoesWithCard => pick !== null)
  );
  if (!showPicks || cart.length === 0 || picks.length === 0) return null;

  const from = result?.from.join(',') ?? '';

  return (
    <section aria-labelledby="cart-goes-with-title" className="mt-4 border-2 border-dark bg-club-paper p-3">
      <h3 id="cart-goes-with-title" className="micro text-[10px] text-dark-light">
        Goes with your cart
      </h3>
      <ul>
        {picks.map((pick, index) => (
          <GoesWithRow
            key={pick.handle}
            pick={pick}
            position={index + 1}
            preferredColors={cartColors}
            from={from}
            country={country}
            onAdd={addToCart}
            onOpen={closeCart}
          />
        ))}
      </ul>
    </section>
  );
}

function GoesWithRow({
  pick,
  position,
  preferredColors,
  from,
  country,
  onAdd,
  onOpen,
}: {
  pick: GoesWithCard;
  position: number;
  preferredColors: Array<string | undefined>;
  from: string;
  country: string | null;
  onAdd: (item: CartItem) => void;
  onOpen: () => void;
}) {
  const color = pickColor(pick, preferredColors);
  const image = pickImage(pick, color);
  // An AI-made picture says so beside the reason, in the product cards' words and size.
  const aiCaption = image ? aiPhotoCaption({ altText: image.alt }) : null;
  const needsSize = pick.sizes.length > 0;
  // Only the sizes sold in this color (White XS can be off sale while other colors keep it).
  const sizes = sizesInColor(pick.sizes, pick.variants ?? [], color);
  const [chosenSize, setChosenSize] = useState('');
  // Starts empty, as on the product page: clothes can't be exchanged, so nobody gets a size they didn't pick.
  const size = sizes.includes(chosenSize) ? chosenSize : '';
  const [sizeNeeded, setSizeNeeded] = useState(false);
  const sizeRef = useRef<HTMLSelectElement>(null);

  const matchesColor = (variant: { color?: string }) => !color || !variant.color || variant.color === color;
  const variant =
    (size && pick.variants?.find((v) => matchesColor(v) && v.size === size)) ||
    pick.variants?.find(matchesColor);
  const canAdd = Boolean(variant && (!needsSize || sizes.length > 0));
  const href = color ? `/products/${pick.handle}?color=${encodeURIComponent(color)}` : `/products/${pick.handle}`;
  const event = (action: 'opened' | 'added') =>
    track('goes_with_pick', { placement: 'cart', action, from, pick: pick.handle, reason: pick.reason.kind, position });

  const add = () => {
    if (!variant || !canAdd) return;
    if (needsSize && !size) {
      setSizeNeeded(true);
      sizeRef.current?.focus();
      return;
    }
    const lineSize = needsSize ? size : undefined;
    event('added');
    onAdd(pickCartLine(pick, variant.id, { size: lineSize, color, imageUrl: image?.url }));
  };

  return (
    <li className="mt-3 flex gap-3 border-t border-dashed border-dark pt-3 text-sm first:mt-2 first:border-t-0 first:pt-0">
      <div className="w-14 flex-shrink-0">
        <div className="relative h-14 w-14 overflow-hidden border-2 border-dark bg-club-yellow">
          {image && <Image src={image.url} alt="" fill className="object-cover" sizes="56px" />}
        </div>
        {image && <DrawnMockupBadge photo={{ url: image.url, altText: image.alt }} placement="below" />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="micro text-[10px] text-primary">{describeReason(pick.reason)}</span>
          {aiCaption && <span className="text-[11px] leading-[1.6]">{aiCaption}</span>}
        </p>
        <div className="flex justify-between gap-2">
          <Link
            href={href}
            onClick={() => {
              event('opened');
              onOpen();
            }}
            className="truncate font-semibold underline-offset-4 hover:underline"
          >
            {pick.title}
          </Link>
          <span className="shrink-0 font-mono">${pick.price.toFixed(2)}</span>
        </div>
        {/* Closer together on the narrowest phones, so a color name like Yellow stays whole beside the size. */}
        <div className="mt-2 flex items-center gap-2 max-[359px]:gap-1">
          {needsSize && (
            <label className="font-mono text-[11px] uppercase">
              <span className="sr-only">Size for {pick.title}</span>
              <select
                ref={sizeRef}
                value={size}
                aria-invalid={(sizeNeeded && !size) || undefined}
                aria-describedby="goes-with-size-needed"
                onChange={(e) => setChosenSize(e.target.value)}
                className={`min-h-[40px] border-2 bg-club-slip px-1 text-base ${
                  sizeNeeded && !size ? 'border-primary ring-2 ring-primary' : 'border-dark'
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
            aria-label={`Add ${pick.title} to cart`}
            className="ml-auto min-h-[40px] shrink-0 border-2 border-dark bg-club-yellow px-3 font-mono text-[11px] uppercase hover:bg-club-slip disabled:cursor-not-allowed disabled:opacity-40"
          >
            Add
          </button>
        </div>
        {/* The product page's words. Always here, so a screen reader hears it change. */}
        <p id="goes-with-size-needed" role="alert" className="text-xs font-semibold text-primary">
          {sizeNeeded && !size && <span className="mt-1 block">Pick a size first.</span>}
        </p>
        {/* The cart says where it ships; a pick that would narrow that says so before it is added, as soon as its
            size does (app/lib/us-only.ts). Checkout then takes US addresses only, as for any US-only line. */}
        <p role="status" className="text-[11px] text-dark-light">
          {pickIsUsOnly(pick, color, size, country) && <span className="mt-1 block">Ships to {usOnlyPlace()}.</span>}
        </p>
      </div>
    </li>
  );
}
