'use client';

import { Analytics } from '@vercel/analytics/next';
import { beforeSendToVercel } from '@/app/lib/analytics';

// Vercel's page-view count, with no order reference in the page address (see scrubOrderRefs).
export default function VercelAnalytics() {
  return <Analytics beforeSend={beforeSendToVercel} />;
}
