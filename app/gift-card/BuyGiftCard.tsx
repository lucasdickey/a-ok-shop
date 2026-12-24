'use client';

import { useEffect, useState } from 'react';
import { getAnalyticsId } from '@/app/lib/analytics';
import { getSourceTag } from '@/app/lib/source-tag';

type Choice = { cents: number; label: string };

/*
 * The gift card page's three buttons. Each opens a Stripe checkout for that amount
 * (app/api/gift-card/checkout), with the same visit labels the cart sends, so a checkout started
 * from a team check (?src=team-check) or a post's link is counted as one.
 */
export default function BuyGiftCard({ choices }: { choices: readonly Choice[] }) {
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Coming back from Stripe with the Back button can restore this page as it was left, buttons still off: free them,
  // as the cart does (app/components/cart/CartDrawer.tsx).
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(null);
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  async function buy(cents: number) {
    setBusy(cents);
    setError(null);
    try {
      const response = await fetch('/api/gift-card/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cents, analytics_id: getAnalyticsId(), source_tag: getSourceTag() }),
      });
      const answer = await response.json().catch(() => ({}));
      if (!response.ok || typeof answer?.url !== 'string') {
        throw new Error(typeof answer?.error === 'string' ? answer.error : "Couldn't open the checkout. Please try again.");
      }
      window.location.href = answer.url;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn't open the checkout. Please try again.");
      setBusy(null);
    }
  }

  return (
    <div>
      <ul className="grid gap-4 sm:grid-cols-3">
        {choices.map((choice) => (
          <li key={choice.cents}>
            <button
              type="button"
              onClick={() => buy(choice.cents)}
              disabled={busy !== null}
              className="btn btn-primary w-full justify-between gap-6 disabled:opacity-60"
            >
              <span>{busy === choice.cents ? 'Opening…' : `Buy ${choice.label}`}</span>
              <span aria-hidden="true">↗</span>
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="mt-4 text-primary">
          {error}
        </p>
      )}
    </div>
  );
}
