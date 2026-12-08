'use client';

import { useEffect, useState } from 'react';
import { christmasOrderByLine, type DeliveryLine } from '@/app/lib/christmas-delivery';

/*
 * The last day to order for Christmas delivery, said once and plainly, and after it, through
 * 25 December, that an order placed now may not arrive by Christmas (app/lib/christmas-delivery.ts).
 * Nothing shows before the browser has the date, or from 26 December. No countdown: the clock is
 * read only to change the line on time.
 */
export default function ChristmasOrderBy({
  lines,
  countries,
  className = '',
}: {
  lines: readonly DeliveryLine[];
  /** Where the page says it ships, when fewer places than its lines. */
  countries?: readonly string[];
  className?: string;
}) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  const line = now ? christmasOrderByLine(lines, now, { countries }) : null;
  if (!line) return null;
  return <p className={`text-xs text-dark-light ${className}`}>{line}</p>;
}
