'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { trackOnceStarted } from '@/app/lib/analytics';
import { rememberSourceTagIfNone } from '@/app/lib/source-tag';

/*
 * Counts a view of the gift guide (gift_guide_viewed), and keeps the guide's visit tag
 * (GIFT_GUIDE_SOURCE_TAG, passed in so the catalog stays out of the browser) when a product link on
 * it is clicked. The links carry no tag (search engines would file the product under it), and
 * moving to a product page doesn't reload the site (SourceTagInit reads an address's tag on the
 * first page only). A tag the visit already has, from a post or ad, is kept.
 */
export default function GiftGuideTracker({ sourceTag, children }: { sourceTag: string; children: ReactNode }) {
  const counted = useRef(false);
  useEffect(() => {
    if (counted.current) return;
    counted.current = true;
    void trackOnceStarted('gift_guide_viewed', {});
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
