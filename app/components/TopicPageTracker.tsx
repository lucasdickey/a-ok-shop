'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { trackOnceStarted } from '@/app/lib/analytics';
import type { TopicPage } from '@/app/lib/topic-pages';
import { rememberSourceTagIfNone } from '@/app/lib/source-tag';

/*
 * Counts a view of a topic page (its viewedEvent, from app/lib/topic-pages.ts), and keeps the page's
 * visit tag when a product link on it is clicked, as the gift guide and the LLM shirts page do: moving
 * to a product page doesn't reload the site, so the address's tag isn't read on its own. A tag the
 * visit already has, from a post or ad, is kept. The tag and event are passed in, so the catalog stays
 * out of the browser.
 */
export default function TopicPageTracker({
  sourceTag,
  event,
  children,
}: {
  sourceTag: TopicPage['sourceTag'];
  event: TopicPage['viewedEvent'];
  children: ReactNode;
}) {
  const counted = useRef(false);
  useEffect(() => {
    if (counted.current) return;
    counted.current = true;
    void trackOnceStarted(event, {});
  }, [event]);

  return (
    <div
      onClickCapture={(clicked) => {
        const link = (clicked.target as Element).closest('a[href]');
        const href = link?.getAttribute('href') ?? '';
        if (href.startsWith('/products/') && href.includes(`src=${sourceTag}`)) {
          rememberSourceTagIfNone(sourceTag);
        }
      }}
    >
      {children}
    </div>
  );
}
