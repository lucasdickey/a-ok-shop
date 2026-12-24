'use client';

import { useEffect, useState } from 'react';
import {
  SHIPPING_COUNTRIES,
  SHIPPING_REGION,
  dollarsNote,
  normaliseCountry,
  regionName,
  shipsTo,
} from '@/app/lib/shipping';
import { openEuropeCountries } from '@/app/lib/europe';
import { canadaSizesNote, type SoldSizes } from '@/app/lib/us-only';

/*
 * Where we ship, said before checkout rather than on Stripe's address form. Visitors
 * whose country is elsewhere get one more line. Checkout stays open to them: they may be
 * sending a gift to an address we do ship to. A product or cart that ships to fewer places
 * (some colors are US only, see app/lib/us-only.ts) passes its own `countries`. A product that can
 * also go to an open European country (app/lib/europe.ts) passes those in `alsoTo`; while every
 * European setting is off there are none, and the notice reads as it always did.
 */

const STORAGE_KEY = 'a-ok-visitor-country';
let lookup: Promise<string | null> | null = null;

/** The visitor's country, looked up once per tab. Null while loading or when unknown. */
export function loadVisitorCountry(): Promise<string | null> {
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

/**
 * The visitor's country, and whether the lookup is done (`known`): the cart's suggestions wait for it
 * rather than show one line and swap it for another (app/lib/cart-suggestion.ts).
 */
export function useVisitorCountryLookup(): { country: string | null; known: boolean } {
  const [state, setState] = useState<{ country: string | null; known: boolean }>({ country: null, known: false });
  useEffect(() => {
    let active = true;
    void loadVisitorCountry().then((value) => {
      if (active) setState({ country: value, known: true });
    });
    return () => {
      active = false;
    };
  }, []);
  return state;
}

/** The visitor's country (the cart's cap offer reads it too). Null while loading or when unknown. */
export function useVisitorCountry(): string | null {
  return useVisitorCountryLookup().country;
}

/**
 * Beside a size menu, for a visitor in Canada: the sizes of this product that ship there in some colors only
 * (app/lib/us-only.ts). Nothing for anyone else, or where every size goes where its color goes.
 */
export function CanadaSizesNote({ product, className }: { product: SoldSizes; className: string }) {
  const note = useVisitorCountry() === 'CA' ? canadaSizesNote([product]) : '';
  return note ? <p className={className}>{note}</p> : null;
}

export default function ShippingNotice({
  detail,
  className = '',
  countries = SHIPPING_COUNTRIES,
  alsoTo = [],
  limit,
  saysPlace = true,
}: {
  /** Said after the shipping line, such as when tax is worked out. */
  detail?: string;
  className?: string;
  /** Where this product or cart ships, when fewer places than the shop as a whole. */
  countries?: readonly string[];
  /** Open European countries this product or color can go to as well (app/lib/europe.ts). */
  alsoTo?: readonly string[];
  /** One plain line on why it ships to fewer places, or which colors do. */
  limit?: string;
  /** False where the page says "Ships to the US only" itself, as the cart does beside its total. */
  saysPlace?: boolean;
}) {
  const country = useVisitorCountry();
  const dollars = dollarsNote(country);
  const everywhere = SHIPPING_COUNTRIES.every((code) => countries.includes(code));
  const home = everywhere ? SHIPPING_REGION : regionName(countries);
  // "the US and Canada, and Norway", or "the US and Norway" for a color that can't go to Canada.
  const region =
    alsoTo.length === 0 ? home : everywhere ? `${SHIPPING_REGION}, and ${regionName(alsoTo)}` : regionName([...countries, ...alsoTo]);
  const elsewhere = shipsTo(country, [...countries, ...alsoTo]) === false;
  // A shop country this one can't reach, such as Canada for a US-only color, or an open European
  // country for a piece that can't go there.
  const shopCountry =
    elsewhere && shipsTo(country, [...SHIPPING_COUNTRIES, ...openEuropeCountries()]) === true
      ? normaliseCountry(country)
      : null;
  // Where the page says "Ships to the US only" itself, that goes for a gift too: Express, say, of things that
  // could go to Canada without it.
  const gift = (place: string) => `A gift to ${saysPlace ? `an address in ${place}` : 'a US address'} works.`;

  return (
    <div className={className}>
      {(saysPlace || detail || dollars) && (
        <p className="micro text-[10px] text-dark-light">
          {saysPlace && `Ships to ${everywhere || alsoTo.length > 0 ? region : `${region} only`}.`}{detail ? ` ${detail}` : ''}{dollars ? ` ${dollars}` : ''}
        </p>
      )}
      {limit && <p className="mt-1 text-xs text-dark-light">{limit}</p>}
      {elsewhere && (
        <p role="note" className="mt-2 border-2 border-dark bg-club-yellow px-3 py-2 text-xs">
          {shopCountry
            ? `We can't ship this to ${regionName([shopCountry])} yet. ${gift(region)}`
            : everywhere && alsoTo.length === 0
              ? `Outside ${region}? We can't ship there. ${gift('either')}`
              : `Outside ${region}? We can't ship this there. ${gift(region)}`}
        </p>
      )}
    </div>
  );
}
