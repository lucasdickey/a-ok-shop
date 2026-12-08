'use client';

import { useEffect, useState } from 'react';
import { SHIPPING_REGION, shipsTo } from '@/app/lib/shipping';

/*
 * Where we ship, said before checkout rather than on Stripe's address form. Visitors
 * whose country is elsewhere get one more line. Checkout stays open to them: they may be
 * sending a gift to an address we do ship to.
 */

const STORAGE_KEY = 'a-ok-visitor-country';
let lookup: Promise<string | null> | null = null;

/** The visitor's country, looked up once per tab. Null while loading or when unknown. */
function loadVisitorCountry(): Promise<string | null> {
  lookup ??= (async () => {
    try {
      const saved = window.sessionStorage.getItem(STORAGE_KEY);
      if (saved !== null) return saved || null;
    } catch {
      // Storage blocked: ask the server instead.
    }
    const response = await fetch('/api/visitor-country', { cache: 'no-store' });
    if (!response.ok) return null;
    const data = (await response.json()) as { country?: unknown };
    const country = typeof data.country === 'string' ? data.country : null;
    try {
      window.sessionStorage.setItem(STORAGE_KEY, country ?? '');
    } catch {
      // Not saved; the next page asks again.
    }
    return country;
  })().catch(() => null);
  return lookup;
}

function useVisitorCountry(): string | null {
  const [country, setCountry] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void loadVisitorCountry().then((value) => {
      if (active) setCountry(value);
    });
    return () => {
      active = false;
    };
  }, []);
  return country;
}

export default function ShippingNotice({
  detail,
  className = '',
}: {
  /** Said after the shipping line, such as when tax is worked out. */
  detail?: string;
  className?: string;
}) {
  const country = useVisitorCountry();
  const elsewhere = shipsTo(country) === false;

  return (
    <div className={className}>
      <p className="micro text-[10px] text-dark-light">
        Ships to {SHIPPING_REGION}.{detail ? ` ${detail}` : ''}
      </p>
      {elsewhere && (
        <p role="note" className="mt-2 border-2 border-dark bg-club-yellow px-3 py-2 text-xs">
          Outside {SHIPPING_REGION}? We can&apos;t ship there. A gift to an address in either works.
        </p>
      )}
    </div>
  );
}
