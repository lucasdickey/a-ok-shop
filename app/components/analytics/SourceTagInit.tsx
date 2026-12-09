'use client';

import { useEffect } from 'react';
import { rememberSourceTag } from '@/app/lib/source-tag';

// Keeps the tag of the post or ad link the visitor landed on (?src=x01), for checkout. A tag from the
// shop's own links (?src=gift-guide) never replaces one the visit has, e.g. on a reload. Renders nothing.
export default function SourceTagInit() {
  useEffect(() => {
    rememberSourceTag(window.location.search);
  }, []);

  return null;
}
