'use client';

import ProductPhoto from '@/app/components/ProductPhoto';
import { aiPhotoCaption } from '@/app/lib/ai-photo';
import { isDrawnMockup } from '@/app/lib/drawn-mockup';
import { cardPhotoSizes } from '@/app/lib/product-photo';
import type { CardProduct } from '@/app/lib/card-product';
import { productCardLabel } from '@/app/products/categories';
import PixelFade from '@/app/components/PixelFade';
import ProductLink from '@/app/components/product/ProductLink';
import DrawnMockupBadge from '@/app/components/product/DrawnMockupBadge';

type ProductCardProps = {
  /** Only what the card shows: pass toCardProduct(product) from a server page (app/lib/card-product.ts). */
  product: CardProduct;
  /** Position in the list, shown as the receipt line number (ITEM / 01). */
  index?: number;
  /** Load the photo eagerly (for cards above the fold). */
  priority?: boolean;
  /** Garment color to show, from pickTileColors; the first photo shows when unset. */
  color?: string;
  /** The size picked on a card that has its own Size box (GiftPickCard): its links open the product page on it. */
  size?: string;
  /** Cards a row on phones: the shop's grid shows two, so its phones ask for a smaller photo. */
  phoneColumns?: 1 | 2;
};

// Photo panel colors rotate through the Club Receipt palette.
const PHOTO_BACKGROUNDS = ['bg-club-yellow', 'bg-club-sky', 'bg-club-gold'];

export default function ProductCard({
  product,
  index = 0,
  priority = false,
  color,
  size,
  phoneColumns = 1,
}: ProductCardProps) {
  const { handle, title, priceRange, images, productType, tags } = product;

  const price = parseFloat(priceRange.minVariantPrice.amount);
  const photo = images.edges.find((edge) => color && edge.node.color === color)?.node ?? images.edges[0]?.node;
  const imageUrl = photo?.url || '/images/product-placeholder.jpg';
  const imageAlt = photo?.altText || title;
  const isChestDetail = photo?.presentation === 'chest-detail';
  const aiCaption = photo ? aiPhotoCaption(photo) : null;
  // The links write the product's own address, so search engines find one steady address per
  // product (the tile's color is picked at random on each visit); a plain click still opens the
  // color the tile shows (ProductLink). A page's visit tag is kept by its tracker, not in the address.
  const link = { handle, color: photo?.color, size };

  const itemNumber = String(index + 1).padStart(2, '0');
  const categoryLabel = productCardLabel(productType, tags);

  return (
    // No bottom border: the label ends in a torn receipt edge. The hard shadow sits to the right
    // only, so it doesn't double the teeth into a dark band.
    <article className="group flex h-full min-w-0 flex-col border-2 border-b-0 border-dark bg-club-paper [filter:drop-shadow(6px_0_0_#22221E)]">
      <ProductLink
        {...link}
        // The title link below is the one keyboard and screen reader stop for this card.
        tabIndex={-1}
        aria-hidden="true"
        className={`relative block overflow-hidden border-b-2 border-dark [container-type:inline-size] ${PHOTO_BACKGROUNDS[index % PHOTO_BACKGROUNDS.length]}`}
      >
        {/* On phones the number sits at the photo's foot. From sm the foot holds "Choose options", so it
            sits in the top corner, over the backdrop and the shoulder: any lower, it covers the print's
            lettering on a narrow card. A drawn mockup may carry a red "Drawn mockup · not a photo" label
            painted near its top left, about 11% to 16% of the card's width down, and no card in the shop
            is wide enough (about 408px, with the hover zoom lifting the label) to fit both at the top. So
            there the number sits just under that label, at 16% of the card's width plus 4px. */}
        <span
          className={`absolute bottom-2 left-2 z-[1] border border-dark bg-club-paper px-1.5 py-0.5 font-mono text-[10px] font-normal sm:bottom-auto ${
            photo && isDrawnMockup(photo) ? 'sm:top-[calc(16cqw+4px)]' : 'sm:top-2'
          }`}
        >
          ITEM / <b className="font-bold">{itemNumber}</b>
        </span>
        <DrawnMockupBadge photo={photo} />
        <div className="relative aspect-[7/8] w-full">
          <ProductPhoto
            src={imageUrl}
            alt={imageAlt}
            fill
            priority={priority}
            sizes={cardPhotoSizes({ closeUp: isChestDetail, phoneColumns, photo })}
            className={`object-cover transition-transform duration-300 motion-reduce:transition-none ${
              isChestDetail
                ? 'scale-[2] origin-[50%_10%] object-[50%_30%] group-hover:scale-[2.07]'
                : 'group-hover:scale-[1.035]'
            }`}
          />
        </div>
        <span className="absolute bottom-3 right-3 hidden border border-dark bg-club-paper px-3 py-2 text-xs shadow-hard-sm sm:block">
          Choose options <span aria-hidden="true">↗</span>
        </span>
      </ProductLink>
      {/* Brighter receipt-slip paper with a faint 8-bit halftone sets the label apart from the page. */}
      {/* The text wears a soft halo in the paper color, so dots never crowd the letters. */}
      <div className="receipt-tear isolate flex flex-1 flex-col bg-club-slip p-3 [text-shadow:0_0_2px_#FFFBED,0_0_4px_#FFFBED,0_0_6px_#FFFBED] sm:p-4">
        <PixelFade />
        {/* An AI-made picture says so right under it, in the words its product page uses. It takes the end of the
            category's line, and a line of its own on a card too narrow for both. */}
        <p className="flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="micro text-primary">{categoryLabel}</span>
          {aiCaption && <span className="text-[11px] leading-[1.6]">{aiCaption}</span>}
        </p>
        {/* From sm the price sits beside the name while the name's longest word and the price fit
            side by side, and wraps below the name when they don't (a long name on a narrow card,
            such as the Hallucination Club tees four across at 1024px): the name starts from no
            width and grows into the line, so only its longest word decides whether the price fits.
            A word longer than the whole card breaks rather than run past its edge. */}
        <h3 className="mt-1.5 flex flex-col gap-1 text-[15px] font-bold leading-tight sm:mt-2 sm:flex-row sm:flex-wrap sm:gap-x-3 sm:gap-y-1 sm:text-[17px]">
          <ProductLink {...link} className="max-w-full no-underline [overflow-wrap:break-word] hover:underline sm:flex-1">
            {title}
          </ProductLink>
          <span className="shrink-0">${price.toFixed(2)}</span>
        </h3>
      </div>
    </article>
  );
}
