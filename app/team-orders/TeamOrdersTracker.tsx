'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { trackOnceStarted } from '@/app/lib/analytics';
import { rememberSourceTagIfNone } from '@/app/lib/source-tag';

/*
 * Counts a view of the team orders page (team_orders_viewed), and keeps the page's visit tag
 * (TEAM_ORDERS_SOURCE_TAG, passed in so the catalog stays out of the browser) when a link on it to
 * the shop is clicked, as the gift guide and the "Send your agent" page do: moving to another page
 * doesn't reload the site, so the address's tag isn't read on its own. A tag the visit already has,
 * from a post or ad, is kept.
 */
export default function TeamOrdersTracker({ sourceTag, children }: { sourceTag: string; children: ReactNode }) {
  const counted = useRef(false);
  useEffect(() => {
    if (counted.current) return;
    counted.current = true;
    void trackOnceStarted('team_orders_viewed', {});
  }, []);

  return (
    <div
      onClickCapture={(event) => {
        const link = (event.target as Element).closest('a[href]');
        const href = link?.getAttribute('href') ?? '';
        if (href.startsWith('/products') && href.includes(`src=${sourceTag}`)) {
          rememberSourceTagIfNone(sourceTag);
        }
      }}
    >
      {children}
    </div>
  );
}
