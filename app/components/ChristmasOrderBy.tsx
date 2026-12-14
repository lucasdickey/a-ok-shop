'use client';

import { useEffect, useRef, useState } from 'react';
import {
  CHRISTMAS_GIFT_CARD_DETAIL,
  christmasExpressReachLine,
  christmasGiftCardLine,
  christmasGiftCardOffer,
  christmasOrderByLine,
  type DeliveryLine,
} from '@/app/lib/christmas-delivery';
import { track } from '@/app/lib/analytics';
import { GiftCardOfferSentence, useGiftCardsOn } from '@/app/components/GiftCardOffer';

/*
 * The last day to order for Christmas delivery, said once and plainly, and after it, through
 * 25 December, that an order placed now may not arrive by Christmas (app/lib/christmas-delivery.ts).
 * On those late days it adds that a card can be printed after paying, to give on the day, with a
 * short note on what the card shows: no link, since there is no order yet. Nothing shows before
 * the browser has the date, or from 26 December. No countdown: the clock is read only to change
 * the line on time. Where express is offered (expressOffered), and only after express's own date, a
 * second line says until when an express order still reaches Printful by its Christmas deadline, and
 * that arrival by Christmas isn't certain (christmasExpressReachLine). On those same late days, while
 * gift cards are on sale (GiftCardsOnProvider in app/layout.tsx), a last line offers the A–OK gift
 * card, a code shown as soon as it is paid (christmasGiftCardOffer); switched off, it never shows.
 */
export default function ChristmasOrderBy({
  lines,
  countries,
  express = false,
  expressOffered = false,
  placement,
  className = '',
}: {
  lines: readonly DeliveryLine[];
  /** Where the page says it ships, when fewer places than its lines. */
  countries?: readonly string[];
  /** The cart's Express choice: the dates then go by Printful's express deadline and time. */
  express?: boolean;
  /** Whether express is offered here for these lines, ticked or not: the product page's and cart's own test. */
  expressOffered?: boolean;
  /** Where the line is, for counting how often the gift card note is opened. */
  placement: 'product_page' | 'cart' | 'gift_guide' | 'agents_page' | 'team_orders' | 'llm_shirts' | 'agent_shirts' | 'data_scientists' | 'machine_learning_shirts' | 'ai_researcher_shirts' | 'software_engineer_shirts';
  className?: string;
}) {
  const [now, setNow] = useState<Date | null>(null);
  const opened = useRef(false);
  const giftCardsOn = useGiftCardsOn();
  useEffect(() => {
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  const line = now ? christmasOrderByLine(lines, now, { countries, express }) : null;
  const reach = now ? christmasExpressReachLine(lines, now, { expressOffered, countries }) : null;
  if (!now || (!line && !reach)) return null;
  const giftCard = line ? christmasGiftCardLine(lines, now, { countries, express }) : null;
  const reachLine = reach ? <p className={line ? 'mt-1' : undefined}>{reach}</p> : null;
  const offer = giftCard ? christmasGiftCardOffer(lines, now, { countries, express, giftCardsOn, placement }) : false;
  if (!giftCard) {
    return (
      <div className={`text-xs text-dark-light ${className}`}>
        {line && <p>{line}</p>}
        {reachLine}
      </div>
    );
  }

  return (
    <div className={`text-xs text-dark-light ${className}`}>
      <p>
        {line} {giftCard}
      </p>
      <details
        className="mt-1"
        onToggle={(event) => {
          if (!event.currentTarget.open || opened.current) return;
          opened.current = true;
          track('christmas_gift_card_opened', { placement });
        }}
      >
        <summary className="cursor-pointer underline underline-offset-2">What the note shows</summary>
        <p className="mt-1">{CHRISTMAS_GIFT_CARD_DETAIL}</p>
      </details>
      {reachLine}
      {offer && (
        <p className="mt-1">
          <GiftCardOfferSentence />
        </p>
      )}
    </div>
  );
}
