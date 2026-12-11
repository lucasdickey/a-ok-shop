'use client';

import { useEffect, useRef, useState } from 'react';
import {
  CHRISTMAS_GIFT_CARD_DETAIL,
  christmasGiftCardLine,
  christmasOrderByLine,
  type DeliveryLine,
} from '@/app/lib/christmas-delivery';
import { track } from '@/app/lib/analytics';

/*
 * The last day to order for Christmas delivery, said once and plainly, and after it, through
 * 25 December, that an order placed now may not arrive by Christmas (app/lib/christmas-delivery.ts).
 * On those late days it adds that a card can be printed after paying, to give on the day, with a
 * short note on what the card shows: no link, since there is no order yet. Nothing shows before
 * the browser has the date, or from 26 December. No countdown: the clock is read only to change
 * the line on time.
 */
export default function ChristmasOrderBy({
  lines,
  countries,
  express = false,
  placement,
  className = '',
}: {
  lines: readonly DeliveryLine[];
  /** Where the page says it ships, when fewer places than its lines. */
  countries?: readonly string[];
  /** The cart's Express choice: the dates then go by Printful's express deadline and time. */
  express?: boolean;
  /** Where the line is, for counting how often the gift card note is opened. */
  placement: 'product_page' | 'cart' | 'gift_guide' | 'agents_page' | 'team_orders' | 'llm_shirts' | 'agent_shirts' | 'data_scientists' | 'machine_learning_shirts' | 'ai_researcher_shirts' | 'software_engineer_shirts';
  className?: string;
}) {
  const [now, setNow] = useState<Date | null>(null);
  const opened = useRef(false);
  useEffect(() => {
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  const line = now ? christmasOrderByLine(lines, now, { countries, express }) : null;
  if (!line || !now) return null;
  const giftCard = christmasGiftCardLine(lines, now, { countries, express });
  if (!giftCard) return <p className={`text-xs text-dark-light ${className}`}>{line}</p>;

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
    </div>
  );
}
