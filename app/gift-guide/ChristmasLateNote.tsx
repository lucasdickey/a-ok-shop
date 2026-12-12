'use client';

import { useEffect, useState } from 'react';
import { CHRISTMAS_GIFT_CARD_DETAIL, christmasLateOrderNote, type DeliveryLine } from '@/app/lib/christmas-delivery';

/*
 * The gift guide's note that a gift may arrive after Christmas, as a list item. It follows the
 * shop's own Christmas line (app/lib/christmas-delivery.ts, christmasLateOrderNote): read in the
 * browser, like ChristmasOrderBy, so it goes at midnight Eastern between 25 and 26 December
 * without a rebuild. Nothing shows before the browser has the date.
 */
export default function ChristmasLateNote({ lines }: { lines: readonly DeliveryLine[] }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  const note = now ? christmasLateOrderNote(lines, now) : null;
  if (!note) return null;
  return (
    <li>
      {note} {CHRISTMAS_GIFT_CARD_DETAIL}
    </li>
  );
}
