'use client';

import { useMemo, useRef, useState } from 'react';
import type { CardProduct } from '@/app/lib/card-product';
import ProductCard from '@/app/components/product/ProductCard';
import ProductLink from '@/app/components/product/ProductLink';
import { CanadaSizesNote } from '@/app/components/ShippingNotice';
import { useCart } from '@/app/components/cart/CartProvider';
import { cartLineFor, lineInputs, quickAddOptions } from '@/app/lib/cart-line';
import { useChoiceOfVisit } from '@/app/lib/product-choice';
import { rememberSourceTagIfNone } from '@/app/lib/source-tag';

/*
 * A gift guide card with its own Add: pick a colour (where there is more than one) and a size, and add
 * without leaving the guide. The size starts empty, never a preset M: there are no returns or
 * exchanges, and a gift buyer should choose it. The line is built as the product page builds it (app/lib/cart-line.ts), so
 * the cart merges an add from either. The product page, with the size chart, is one tap away,
 * and opens on the colour and size picked here.
 */
export default function GiftPickCard({
  product,
  index,
  priority,
  sourceTag,
}: {
  product: CardProduct;
  index: number;
  priority: boolean;
  /** The guide's visit tag: kept for the visit on an add, as a click on a product link keeps it. */
  sourceTag: string;
}) {
  const { cart, addToCart } = useCart();
  const options = useMemo(() => quickAddOptions(product), [product]);
  const soldSizes = useMemo(
    () => ({
      handle: product.handle,
      sizesByColor: options ? Object.fromEntries(options.colors.map((c) => [c, options.sizesIn(c)])) : {},
    }),
    [product.handle, options]
  );
  const [color, setColor] = useState<string | null>(options?.startColor ?? null);
  const [size, setSize] = useState('');
  const [message, setMessage] = useState('');
  // The cart line the last "Added" message is about: once it leaves the cart, the message goes too.
  const [addedLine, setAddedLine] = useState<string | null>(null);
  const sizeRef = useRef<HTMLSelectElement>(null);
  const sizes = options?.sizesIn(color) ?? [];
  const chosenSize = sizes.includes(size) ? size : '';
  // Back or Forward to this visit brings back what the card showed; a fresh visit starts anew.
  useChoiceOfVisit(product.handle, { color, size: chosenSize || null }, options?.colors ?? [], options?.sizesIn ?? (() => []), (seen) => {
    if (seen?.color) setColor(seen.color);
    if (seen) setSize(seen.size ?? '');
  });

  const card = (
    <ProductCard product={product} index={index} priority={priority} color={color ?? undefined} size={chosenSize} />
  );
  if (!options) return card;

  const id = `gift-${product.handle}`;

  const add = () => {
    if (!chosenSize) {
      setMessage('Pick a size first.');
      setAddedLine(null);
      sizeRef.current?.focus();
      return;
    }
    const { line, variant } = cartLineFor({ product, ...lineInputs(product), color, size: chosenSize });
    if (!variant) {
      setMessage('That color and size isn’t available right now.');
      setAddedLine(null);
      return;
    }
    rememberSourceTagIfNone(sourceTag);
    addToCart({ ...line, quantity: 1 });
    setMessage(`Added ${chosenSize}${color ? ` ${color}` : ''}.`);
    setAddedLine(line.id);
  };
  const shownMessage = addedLine && !cart.some((item) => item.id === addedLine) ? '' : message;

  return (
    // From two cards a row, the card's four parts (photo and name, Color/Size/Add, the status line, the
    // details link) are rows of the list item's subgrid, which shares its rows with the cards beside it.
    // So a name or a details link that wraps to more lines grows the whole row, and every card's
    // controls stay level, however long the name. Each gift page's list item spans six rows: these four,
    // then the joke and the shipping note. Its list has no row gap from two cards a row (a gap would
    // open between these parts too): each list item's bottom padding spaces the rows, and its
    // section's bottom margin is that much smaller. Here and on the list item, sm:grid-cols-1 keeps the
    // one column at its share of the row: a grid's default column grows to fit the Color/Size/Add line,
    // which would make a card with a Color picker wider, its photo taller, than the card beside it.
    <div data-early-card className="flex flex-col sm:row-span-4 sm:grid sm:grid-cols-1 sm:grid-rows-subgrid">
      {card}
      {/* A card narrower than 16.5rem (four across from 1024 to about 1366 px, two across near 640 px,
          the narrowest phones) has too little room left for a colour name beside Size and Add: the
          Color picker then takes a line of its own, and Size grows beside Add. The query sits on this
          line, not on the card: a query container there would end the subgrid that levels the rows. */}
      <div className="mt-3 flex flex-wrap items-end gap-2 [container-type:inline-size]">
        {options.colors.length > 1 && (
          <label className="min-w-0 flex-1 [@container(max-width:16.5rem)]:basis-full">
            <span className="micro block">Color</span>
            <select
              id={`${id}-color`}
              data-early-tap="color"
              value={color ?? ''}
              onChange={(e) => {
                setColor(e.target.value);
                setMessage('');
              }}
              className="mt-1 min-h-[48px] w-full rounded-none border-2 border-dark bg-club-slip px-2 font-mono text-base"
            >
              {options.colors.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        )}
        <label
          className={
            options.colors.length > 1
              ? 'w-[5.5rem] shrink-0 [@container(max-width:16.5rem)]:w-auto [@container(max-width:16.5rem)]:min-w-0 [@container(max-width:16.5rem)]:flex-1'
              : 'min-w-0 flex-1'
          }
        >
          <span className="micro block">Size</span>
          <select
            ref={sizeRef}
            id={`${id}-size`}
            data-early-tap="size"
            value={chosenSize}
            onChange={(e) => {
              setSize(e.target.value);
              setMessage('');
            }}
            className="mt-1 min-h-[48px] w-full rounded-none border-2 border-dark bg-club-slip px-2 font-mono text-base font-bold"
          >
            <option value="" disabled>
              Pick
            </option>
            {sizes.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          data-early-tap="add"
          data-early-color={color ?? undefined}
          data-early-size={chosenSize || undefined}
          onClick={add}
          aria-describedby={`${id}-status`}
          className="btn btn-primary min-h-[48px] shrink-0 px-4"
        >
          Add
        </button>
      </div>
      {/* One row: a note for visitors in Canada on sizes that don't all ship there, then the status line. */}
      <div>
        <CanadaSizesNote product={soldSizes} className="mt-2 text-xs text-dark-light" />
        <p id={`${id}-status`} role="status" className="mt-1 min-h-[1.25rem] text-sm font-semibold text-primary">
          {shownMessage}
        </p>
      </div>
      <ProductLink handle={product.handle} color={color} size={chosenSize} className="text-link text-sm">
        {options.colors.length === 1 && color ? `In ${color}. ` : ''}Size chart and details
      </ProductLink>
    </div>
  );
}
