'use client';

import { useEffect, useState } from 'react';
import {
  SHIPPING_COUNTRIES,
  SHIPPING_REGION,
  normaliseCountry,
  regionName,
  shipsTo,
} from '@/app/lib/shipping';

/*
 * Where we ship, said before checkout rather than on Stripe's address form. Visitors
 * whose country is elsewhere get one more line. Checkout stays open to them: they may be
 * sending a gift to an address we do ship to. A product or cart that ships to fewer places
 * (some colors are US only, see app/lib/us-only.ts) passes its own `countries`.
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

/** The visitor's country (the cart's cap offer reads it too). Null while loading or when unknown. */
export function useVisitorCountry(): string | null {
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
  countries = SHIPPING_COUNTRIES,
  limit,
}: {
  /** Said after the shipping line, such as when tax is worked out. */
  detail?: string;
  className?: string;
  /** Where this product or cart ships, when fewer places than the shop as a whole. */
  countries?: readonly string[];
  /** One plain line on why it ships to fewer places, or which colors do. */
  limit?: string;
}) {
  const country = useVisitorCountry();
  const everywhere = SHIPPING_COUNTRIES.every((code) => countries.includes(code));
  const region = everywhere ? SHIPPING_REGION : regionName(countries);
  const elsewhere = shipsTo(country, countries) === false;
  // A shop country this one can't reach, such as Canada for a US-only color.
  const shopCountry = elsewhere && shipsTo(country) === true ? normaliseCountry(country) : null;

  return (
    <div className={className}>
      <p className="micro text-[10px] text-dark-light">
        Ships to {everywhere ? region : `${region} only`}.{detail ? ` ${detail}` : ''}
      </p>
      {limit && <p className="mt-1 text-xs text-dark-light">{limit}</p>}
      {elsewhere && (
        <p role="note" className="mt-2 border-2 border-dark bg-club-yellow px-3 py-2 text-xs">
          {shopCountry
            ? `We can't ship this to ${regionName([shopCountry])} yet. A gift to an address in ${region} works.`
            : everywhere
              ? `Outside ${region}? We can't ship there. A gift to an address in either works.`
              : `Outside ${region}? We can't ship this there. A gift to an address in ${region} works.`}
        </p>
      )}
    </div>
  );
}
