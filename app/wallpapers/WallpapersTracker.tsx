'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { track, trackOnceStarted } from '@/app/lib/analytics';
import { rememberSourceTagIfNone } from '@/app/lib/source-tag';

/*
 * Counts a view of the wallpapers page (wallpapers_viewed) and each wallpaper opened (wallpaper_downloaded,
 * read from the link's data-wallpaper and data-size), and keeps the page's visit tag (WALLPAPERS_SOURCE_TAG,
 * passed in so the catalog stays out of the browser) when a link to the shop is clicked, as the topic pages
 * do: moving to a product page doesn't reload the site, and the link carries no tag (search engines would
 * file the product under it). A tag the visit already has, from a post or an ad, is kept.
 */
export default function WallpapersTracker({ sourceTag, children }: { sourceTag: string; children: ReactNode }) {
  const counted = useRef(false);
  useEffect(() => {
    if (counted.current) return;
    counted.current = true;
    void trackOnceStarted('wallpapers_viewed', {});
  }, []);

  return (
    <div
      onClickCapture={(event) => {
        const link = (event.target as Element).closest('a[href]');
        const href = link?.getAttribute('href') ?? '';
        if (href.startsWith('/products')) {
          rememberSourceTagIfNone(sourceTag);
        }
        const design = link?.getAttribute('data-wallpaper');
        const size = link?.getAttribute('data-size');
        if (design && (size === 'phone' || size === 'desktop')) {
          track('wallpaper_downloaded', { design, size });
        }
      }}
    >
      {children}
    </div>
  );
}
