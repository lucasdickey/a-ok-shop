'use client';

import { useEffect, useState } from 'react';

/**
 * Carries out the taps made before the page's buttons worked (app/lib/early-taps.ts). Renders nothing.
 *
 * It must come after CartProvider in the layout: React runs effects in that order, so the saved cart and the
 * size and colour last chosen here are read back first. The shopper's early picks follow at once, and the tap on
 * Add to Cart, the cart or the menu only when the page has drawn all of those.
 */
export default function EarlyTaps() {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (window.playEarlyTaps?.(step)) setStep(step + 1);
  }, [step]);
  return null;
}
