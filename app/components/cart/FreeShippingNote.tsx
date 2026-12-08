'use client';

import { useEffect, useRef } from 'react';
import { useCart } from './CartProvider';
import { track } from '@/app/lib/analytics';
import {
  FLAT_SHIPPING_CENTS,
  FREE_SHIPPING_THRESHOLD_CENTS,
  formatCents,
  freeShippingProgress,
  toCents,
} from '@/app/lib/free-shipping';

/**
 * Above the cart's subtotal: how far the cart is from free shipping, said once and plainly,
 * with the flat rate beside it. No timers, no pressure. Checkout charges the same rule
 * (app/lib/free-shipping.ts), for the US and Canada alike.
 */
export default function FreeShippingNote() {
  const { cart, subtotal, isOpen } = useCart();
  const progress = freeShippingProgress(toCents(subtotal));

  // Analytics: one "shown" per open drawer and gap; "reached" when the cart crosses the mark
  // while the drawer is open.
  const shownKey = useRef('');
  const wasQualified = useRef(progress.qualifies);
  useEffect(() => {
    if (!isOpen || cart.length === 0) {
      shownKey.current = '';
      wasQualified.current = progress.qualifies;
      return;
    }
    if (progress.qualifies) {
      if (!wasQualified.current) track('free_shipping_reached', { subtotal });
    } else {
      const key = String(progress.remainingCents);
      if (key !== shownKey.current) {
        shownKey.current = key;
        track('free_shipping_nudge_shown', { subtotal, remaining: progress.remainingCents / 100 });
      }
    }
    wasQualified.current = progress.qualifies;
  }, [isOpen, cart.length, progress.qualifies, progress.remainingCents, subtotal]);

  if (cart.length === 0) return null;

  if (progress.qualifies) {
    return (
      <p className="micro mb-3 flex items-center gap-2 text-dark" aria-live="polite">
        <span className="text-primary" aria-hidden="true">✓</span> Ships free. Cleared the{' '}
        {formatCents(FREE_SHIPPING_THRESHOLD_CENTS)} mark.
      </p>
    );
  }

  return (
    <div className="mb-3">
      <p className="text-sm font-semibold" aria-live="polite">
        <span className="font-mono">{formatCents(progress.remainingCents)}</span> from free shipping.
      </p>
      <div className="mt-1.5 h-2 border border-dark bg-club-paper" aria-hidden="true">
        <div className="h-full bg-primary" style={{ width: `${progress.percent}%` }} />
      </div>
      <p className="micro mt-1.5 text-[10px] text-dark-light">
        Or don&apos;t. Shipping is a flat {formatCents(FLAT_SHIPPING_CENTS)} under{' '}
        {formatCents(FREE_SHIPPING_THRESHOLD_CENTS)}.
      </p>
    </div>
  );
}
