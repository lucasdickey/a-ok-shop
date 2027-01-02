'use client';

import ProductPhoto from '@/app/components/ProductPhoto';
import ProductLink from '@/app/components/product/ProductLink';
import DrawnMockupBadge from '@/app/components/product/DrawnMockupBadge';
import { useVisitorCountry } from '@/app/components/ShippingNotice';
import { aiPhotoCaption } from '@/app/lib/ai-photo';
import { track } from '@/app/lib/analytics';
import { describeReason, pickColor, pickImage, pickInOwnColor, type GoesWithCard } from '@/app/lib/goes-with-card';

// Photo panel colors rotate through the Club Receipt palette, as on the shop's product cards.
const PHOTO_BACKGROUNDS = ['bg-club-yellow', 'bg-club-sky', 'bg-club-gold'];

/**
 * Under a product: a few other products that go with it, chosen by the catalog's own series, designs
 * and tags (app/lib/goes-with.ts). Each says why in a few words; nothing claims what others bought.
 */
export default function GoesWith({
  picks,
  from,
  selectedColor,
}: {
  picks: GoesWithCard[];
  /** Handle of the product the page shows. */
  from: string;
  selectedColor: string | null;
}) {
  const country = useVisitorCountry();
  if (picks.length === 0) return null;

  return (
    <section aria-labelledby="goes-with-title" className="mt-14 border-t-2 border-dashed border-dark pt-8 lg:mt-16">
      <p className="micro">A–OK / Goes with</p>
      <h2 id="goes-with-title" className="display-heading mt-2 text-[clamp(32px,4vw,48px)]">
        Goes with
      </h2>
      <ul className="mt-6 grid grid-cols-2 gap-4 sm:gap-5 lg:grid-cols-4">
        {picks.map((listed, index) => {
          const pick = pickInOwnColor(listed, [selectedColor], country);
          const color = pickColor(pick, [selectedColor]);
          const image = pickImage(pick, color);
          // An AI-made picture says so beside the reason, in the product cards' words and size.
          const aiCaption = image ? aiPhotoCaption({ altText: image.alt }) : null;
          const opened = () =>
            track('goes_with_pick', {
              placement: 'product_page',
              action: 'opened',
              from,
              pick: pick.handle,
              reason: pick.reason.kind,
              position: index + 1,
            });
          return (
            <li key={pick.handle} className="min-w-0">
              <article className="group flex h-full flex-col border-2 border-dark bg-club-paper shadow-hard-sm">
                <ProductLink
                  handle={pick.handle}
                  color={color}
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
                      sizes="(max-width: 1024px) 50vw, 25vw"
                      className="object-cover transition-transform duration-300 group-hover:scale-[1.035] motion-reduce:transition-none"
                    />
                  )}
                  {image && <DrawnMockupBadge photo={{ url: image.url, altText: image.alt }} />}
                </ProductLink>
                <div className="flex flex-1 flex-col bg-club-slip p-3">
                  <p className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="micro text-[10px] text-primary">{describeReason(pick.reason)}</span>
                    {aiCaption && <span className="text-[11px] leading-[1.6]">{aiCaption}</span>}
                  </p>
                  <h3 className="mt-1 flex flex-col gap-1 text-sm font-bold leading-tight sm:flex-row sm:justify-between sm:gap-3">
                    <ProductLink handle={pick.handle} color={color} onClick={opened} className="no-underline hover:underline">
                      {pick.title}
                    </ProductLink>
                    <span className="shrink-0 font-mono font-normal">${pick.price.toFixed(2)}</span>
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
