'use client';

import { useEffect, useState } from 'react';

declare global {
  interface Window {
    /** From the script in the page's head (app/lib/early-taps.ts). True while there may be more to carry out. */
    playEarlyTaps?: () => boolean;
  }
}

/**
 * Carries out the taps made before the page's buttons worked (app/lib/early-taps.ts). Renders nothing.
 *
 * It must come after CartProvider in the layout: React runs effects in that order, so the saved cart and the
 * size and colour last chosen here are read back first. Each step waits for the page to have drawn the one
 * before: those, then the shopper's early picks, then the tap on Add to Cart, the cart or the menu.
 */
export default function EarlyTaps() {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (step === 0 || window.playEarlyTaps?.()) setStep((done) => done + 1);
  }, [step]);
  return null;
}
