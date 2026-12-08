'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { initAnalytics } from '@/app/lib/analytics';
import { hasOrderRef } from '@/app/lib/gift-card-link';

// Starts PostHog once per page load. Renders nothing.
// On a page opened with an order reference in its address (a gift card link, usually opened by the
// person getting the present), it waits until the visitor moves to a page without one: PostHog keeps
// the first page it starts on in a cookie, which its own cleaning step (scrubOrderRefs) never sees.
// Every event it sends after starting is cleaned, so later visits to such pages record "[order]".
export default function PostHogInit() {
  const pathname = usePathname();

  useEffect(() => {
    const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
    if (!key) return;
    if (pathname?.startsWith('/gift/') && hasOrderRef(window.location.href)) return;
    void initAnalytics(key);
  }, [pathname]);

  return null;
}
