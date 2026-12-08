'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { initAnalytics } from '@/app/lib/analytics';

// Starts PostHog once per page load. Renders nothing.
// PostHog keeps the first page it starts on, which its cleaning step (scrubOrderRefs) never sees, so
// it doesn't start on a page whose address or referrer holds an order reference it can't mask, like a
// gift card link opened from a message (see postHogConfig in app/lib/analytics.ts); it tries again on
// each page the visitor moves to. Every event it sends after starting is cleaned.
export default function PostHogInit() {
  const pathname = usePathname();

  useEffect(() => {
    const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
    if (!key) return;
    void initAnalytics(key);
  }, [pathname]);

  return null;
}
