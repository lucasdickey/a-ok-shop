'use client';

import { useEffect, useRef, useState } from 'react';
import { useCart, CartItem } from '@/app/components/cart/CartProvider';

// Checkout accepts at most this many of one item (see app/lib/store-checkout.ts).
const MAX_QUANTITY = 20;

type AddToCartButtonProps = {
  product: {
    id: string;
    title: string;
    price: number;
    image: string;
    variantId: string;
    /** The product's handle, so the cart can tell where it ships (app/lib/us-only.ts). */
    handle?: string;
    size?: string;
    color?: string;
  };
  quantity?: number;
  /** Given while a size is still to be chosen: called instead of adding, to take the shopper to the size box. */
  onSizeNeeded?: () => void;
  showColorWarning?: boolean;
  /** True when the chosen options don't match any variant that can be bought. */
  unavailable?: boolean;
  /**
   * The size picker's state, for the bar at the bottom of a phone's screen: it shows the chosen size
   * and lets the shopper change it there, so the bar never adds a size the shopper hasn't seen.
   */
  sizePicker?: { sizes: readonly string[]; value: string | null; onChange: (size: string) => void };
  /** What the bar names: the product and its colour, the size having its own box. Default: the cart title. */
  barLabel?: { name: string; color?: string };
};

export default function AddToCartButton({ 
  product, 
  quantity = 1, 
  onSizeNeeded,
  showColorWarning = false,
  unavailable = false,
  sizePicker,
  barLabel,
}: AddToCartButtonProps) {
  const { addToCart } = useCart();
  const [isAdding, setIsAdding] = useState(false);
  const [itemQuantity, setItemQuantity] = useState(quantity);
  const [showWarning, setShowWarning] = useState(false);
  const [warningMessage, setWarningMessage] = useState('');
  // Phones get a bar pinned to the bottom of the screen while the main button is scrolled away.
  const mainRowRef = useRef<HTMLDivElement>(null);
  const [showPinnedBar, setShowPinnedBar] = useState(false);

  useEffect(() => {
    const row = mainRowRef.current;
    if (!row || typeof IntersectionObserver === 'undefined') return;
    const footer = document.querySelector('footer');
    let rowVisible = true;
    let footerVisible = false;
    // Hide the bar near the footer so it never covers the footer links.
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === row) rowVisible = entry.isIntersecting;
        else footerVisible = entry.isIntersecting;
      }
      setShowPinnedBar(!rowVisible && !footerVisible);
    });
    observer.observe(row);
    if (footer) observer.observe(footer);
    return () => observer.disconnect();
  }, []);

  const handleAddToCart = () => {
    if (onSizeNeeded) {
      onSizeNeeded();
      return;
    }

    // The reason is already shown in the status message below the button.
    if (unavailable) return;

    if (showColorWarning) {
      setWarningMessage('Please select a color before adding to cart.');
      setShowWarning(true);
      setTimeout(() => {
        setShowWarning(false);
      }, 3000);
      return;
    }
    
    setIsAdding(true);
    
    const cartItem: CartItem = {
      id: product.id,
      title: product.title,
      price: product.price,
      quantity: itemQuantity,
      image: product.image,
      variantId: product.variantId,
      handle: product.handle,
      size: product.size,
      color: product.color,
    };
    
    addToCart(cartItem);
    
    setTimeout(() => {
      setIsAdding(false);
    }, 1000);
  };

  // A missing choice or an unavailable combination is explained next to the main button,
  // so the pinned bar scrolls back up to it instead of adding. A missing size has its own place to go.
  const needsAttention = !onSizeNeeded && (showColorWarning || unavailable);
  const handlePinnedAdd = () => {
    if (needsAttention) {
      mainRowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    handleAddToCart();
  };

  return (
    <div>
      <div ref={mainRowRef} className="flex flex-wrap items-center gap-4">
        <div className="flex min-h-[48px] items-center border-2 border-dark bg-club-slip font-mono">
          <button
            onClick={() => setItemQuantity(prev => Math.max(1, prev - 1))}
            className="min-h-[44px] min-w-[44px] px-3.5 py-2 hover:bg-club-yellow"
            aria-label="Decrease quantity"
          >
            -
          </button>
          <span className="px-3 py-2">{itemQuantity}</span>
          <button
            onClick={() => setItemQuantity(prev => Math.min(MAX_QUANTITY, prev + 1))}
            disabled={itemQuantity >= MAX_QUANTITY}
            className="min-h-[44px] min-w-[44px] px-3.5 py-2 hover:bg-club-yellow disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="Increase quantity"
          >
            +
          </button>
        </div>
        
        <button
          data-early-tap="add"
          onClick={handleAddToCart}
          disabled={isAdding}
          // aria-disabled (not disabled) keeps the button focusable so the reason is reachable.
          aria-disabled={unavailable || undefined}
          aria-describedby={unavailable ? 'add-to-cart-reason' : undefined}
          className={`btn btn-primary min-h-[52px] flex-1 narrow:basis-full disabled:cursor-not-allowed disabled:opacity-50 ${
            unavailable ? 'cursor-not-allowed opacity-50' : ''
          }`}
        >
          {isAdding ? 'Adding...' : unavailable ? 'Unavailable' : 'Add to Cart'}
        </button>
      </div>
      
      {/* The lasting reason is a polite status tied to the button; short warnings are alerts. */}
      <p id="add-to-cart-reason" role="status" className="mt-3 text-sm font-semibold text-primary">
        {unavailable ? 'That combination isn’t available. Try another size or color.' : ''}
      </p>
      <div role="alert" className="text-sm font-semibold text-primary">
        {showWarning && !unavailable ? warningMessage : ''}
      </div>

      {showPinnedBar && (
        <div
          // Closer together on a slightly enlarged page, so the price stays whole. Gone where there is no room for it,
          // and in a low computer window, where it covered what the keyboard was on.
          role="region"
          aria-label="Quick add to cart"
          className="fixed inset-x-0 bottom-0 z-30 flex items-center gap-3 snug:gap-2 snug:px-3 narrow:hidden shallow:[@media(pointer:fine)]:hidden border-t-2 border-dark bg-club-yellow px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-6px_0_#22221E] md:hidden"
        >
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold leading-tight">{barLabel?.name ?? product.title}</p>
            {/* About 130px wide on a 375px phone: the colour gets its own line, so a quantity of 2 or more
                never pushes it out of view, and the total stays short ("$60.00 · × 2"). On a narrower phone the
                line wraps rather than cut the quantity; the no-break space keeps "×" and its number together. */}
            <p className="overflow-hidden text-ellipsis font-mono text-sm">
              ${(product.price * itemQuantity).toFixed(2)}
              {itemQuantity > 1 && <span className="text-dark-light"> · ×&nbsp;{itemQuantity}</span>}
            </p>
            {barLabel?.color && <p className="truncate text-xs leading-tight text-dark-light">{barLabel.color}</p>}
          </div>
          {/* With no size chosen, the bar has one job: its button goes to the size box, the return rule and the chart. */}
          {sizePicker?.value && (
            <label className="shrink-0">
              <span className="block font-mono text-[10px] uppercase leading-none">Size</span>
              <select
                value={sizePicker.value}
                onChange={(e) => sizePicker.onChange(e.target.value)}
                className="mt-1 min-h-[40px] w-[4.5rem] rounded-none border-2 border-dark bg-club-slip px-1.5 font-mono text-base font-bold"
              >
                {sizePicker.sizes.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            onClick={handlePinnedAdd}
            disabled={isAdding}
            className={`btn btn-primary min-h-[48px] shrink-0 px-4 snug:px-3 disabled:cursor-not-allowed disabled:opacity-50 ${
              unavailable ? 'opacity-50' : ''
            }`}
          >
            {isAdding ? 'Adding...' : onSizeNeeded ? 'Choose a size' : unavailable ? 'Unavailable' : 'Add to Cart'}
          </button>
        </div>
      )}
    </div>
  );
}
