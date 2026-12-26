'use client';

import { useEffect, useState } from 'react';
import ProductPhoto from '@/app/components/ProductPhoto';
import DrawnMockupBadge from '@/app/components/product/DrawnMockupBadge';
import Link from 'next/link';
import { aiPhotoCaption } from '@/app/lib/ai-photo';
import { track } from '@/app/lib/analytics';
import { describeReason, pickColor, pickImage, pickPageHref, type GoesWithCard } from '@/app/lib/goes-with-card';
import { isOrderRef } from '@/app/lib/gift-card-link';

// Photo panel colors rotate through the Club Receipt palette, as on the product page's picks.
const PHOTO_BACKGROUNDS = ['bg-club-yellow', 'bg-club-sky', 'bg-club-gold'];

/**
 * On the thank-you pages, under the receipt: two to four products that go with what was just bought
 * (app/lib/order-picks.ts), each a link to its own page. Plain words, no offer, no timer. Shows
 * nothing until the picks arrive, and nothing at all if they don't.
 *
 * The order's reference is sent only in the request body to the shop's own server. The picks' links
 * and the click event carry no order reference, session id or anything else about the order.
 */
export default function OrderPicks({ orderRef }: { orderRef: string | null }) {
  const [picks, setPicks] = useState<GoesWithCard[]>([]);

  useEffect(() => {
    if (!isOrderRef(orderRef)) return;
    let cancelled = false;
    fetch('/api/order-picks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: orderRef }),
      cache: 'no-store',
    })
      .then((response) => (response.ok ? (response.json() as Promise<{ picks?: GoesWithCard[] }>) : { picks: [] }))
      .then((body) => {
        if (!cancelled) setPicks(Array.isArray(body.picks) ? body.picks : []);
      })
      .catch(() => {}); // no picks this time; the page is complete without them
    return () => {
      cancelled = true;
    };
  }, [orderRef]);

  if (picks.length === 0) return null;

  return (
    <section aria-labelledby="order-picks-title" className="mt-12 border-t-2 border-dashed border-dark pt-8 text-left">
      <h2 id="order-picks-title" className="micro font-normal">
        Goes with your order
      </h2>
      <ul className="mt-4 grid grid-cols-2 gap-4">
        {picks.map((pick, index) => {
          const color = pickColor(pick, []);
          const image = pickImage(pick, color);
          // An AI-made picture says so beside the reason, in the product cards' words and size.
          const aiCaption = image ? aiPhotoCaption({ altText: image.alt }) : null;
          const href = pickPageHref(pick, color);
          const opened = () =>
            track('goes_with_pick', {
              placement: 'thank_you',
              action: 'opened',
              pick: pick.handle,
              reason: pick.reason.kind,
              position: index + 1,
            });
          return (
            <li key={pick.handle} className="min-w-0">
              <article className="group flex h-full flex-col border-2 border-dark bg-club-paper">
                <Link
                  href={href}
                  onClick={opened}
                  // The title link is the one keyboard and screen reader stop for this card.
                  tabIndex={-1}
                  aria-hidden="true"
                  className={`relative block aspect-square overflow-hidden border-b-2 border-dark ${
                    PHOTO_BACKGROUNDS[index % PHOTO_BACKGROUNDS.length]
                  }`}
                >
                  {image && (
                    <ProductPhoto
                      src={image.url}
                      alt=""
                      fill
                      sizes="(max-width: 640px) 50vw, 280px"
                      className="object-cover"
                    />
                  )}
                  {image && <DrawnMockupBadge photo={{ url: image.url, altText: image.alt }} />}
                </Link>
                <div className="flex flex-1 flex-col bg-club-slip p-3">
                  <p className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="micro text-[10px] text-primary">{describeReason(pick.reason)}</span>
                    {aiCaption && <span className="text-[11px] leading-[1.6]">{aiCaption}</span>}
                  </p>
                  <h3 className="mt-1 flex flex-col gap-1 text-sm font-bold leading-tight">
                    <Link href={href} onClick={opened} className="no-underline hover:underline">
                      {pick.title}
                    </Link>
                    <span className="font-mono font-normal">${pick.price.toFixed(2)}</span>
                  </h3>
                </div>
              </article>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
