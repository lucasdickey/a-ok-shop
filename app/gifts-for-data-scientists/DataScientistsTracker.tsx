'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { trackOnceStarted } from '@/app/lib/analytics';
import { rememberSourceTagIfNone } from '@/app/lib/source-tag';

/*
 * Counts a view of the gifts for data scientists page (data_scientists_viewed), and keeps the
 * page's visit tag (DATA_SCIENTISTS_SOURCE_TAG, passed in so the catalog stays out of the browser)
 * when a product link on it is clicked, as the other topic pages do: moving to a product page
 * doesn't reload the site, and the link carries no tag (search engines would file the product under
 * it). A tag the visit already has, from a post or ad, is kept.
 */
export default function DataScientistsTracker({ sourceTag, children }: { sourceTag: string; children: ReactNode }) {
  const counted = useRef(false);
  useEffect(() => {
    if (counted.current) return;
    counted.current = true;
    void trackOnceStarted('data_scientists_viewed', {});
  }, []);

  return (
    <div
      onClickCapture={(event) => {
        const link = (event.target as Element).closest('a[href]');
        const href = link?.getAttribute('href') ?? '';
        if (href.startsWith('/products/')) {
          rememberSourceTagIfNone(sourceTag);
        }
      }}
    >
      {children}
    </div>
  );
}
