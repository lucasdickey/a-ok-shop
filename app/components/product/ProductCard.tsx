'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import ProductPhoto from '@/app/components/ProductPhoto';
import { cardPhotoSizes } from '@/app/lib/product-photo';
import type { CardProduct } from '@/app/lib/card-product';
import { productCardLabel } from '@/app/products/categories';
import PixelFade from '@/app/components/PixelFade';
import { withSourceTag } from '@/app/lib/source-tag';

type ProductCardProps = {
  /** Only what the card shows: pass toCardProduct(product) from a server page (app/lib/card-product.ts). */
  product: CardProduct;
  /** Position in the list, shown as the receipt line number (ITEM / 01). */
  index?: number;
  /** Load the photo eagerly (for cards above the fold). */
  priority?: boolean;
  /** Garment color to show, from pickTileColors; the first photo shows when unset. */
  color?: string;
  /** A visit tag for the card's links (?src=, app/lib/source-tag.ts), such as the gift guide's. */
  sourceTag?: string;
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
  sourceTag,
  phoneColumns = 1,
}: ProductCardProps) {
  const { handle, title, priceRange, images, productType, tags } = product;

  const price = parseFloat(priceRange.minVariantPrice.amount);
  const photo = images.edges.find((edge) => color && edge.node.color === color)?.node ?? images.edges[0]?.node;
  const imageUrl = photo?.url || '/images/product-placeholder.jpg';
  const imageAlt = photo?.altText || title;
  const isChestDetail = photo?.presentation === 'chest-detail';
  // The links' address is the product's own, so search engines find one steady address per
  // product: the tile's color is picked at random on each visit, and a color in the address
  // gave them a new one every time (14 product pages were never fetched by Google).
  const plain = `/products/${handle}`;
  const href = sourceTag ? withSourceTag(plain, sourceTag) : plain;
  // A plain click still opens the product page on the color the tile shows.
  const shown = photo?.color ? `${plain}?color=${encodeURIComponent(photo.color)}` : plain;
  const clickHref = sourceTag ? withSourceTag(shown, sourceTag) : shown;
  const router = useRouter();
  const openShownColor = (event: React.MouseEvent<HTMLAnchorElement>) => {
    // A new tab or window (modifier keys, middle click) opens the address as written.
    if (clickHref === href || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    router.push(clickHref);
  };

  const itemNumber = String(index + 1).padStart(2, '0');
  const categoryLabel = productCardLabel(productType, tags);

  return (
    // No bottom border: the label ends in a torn receipt edge. The hard shadow sits to the right
    // only, so it doesn't double the teeth into a dark band.
    <article className="group flex h-full min-w-0 flex-col border-2 border-b-0 border-dark bg-club-paper [filter:drop-shadow(6px_0_0_#22221E)]">
      <Link
        href={href}
        onClick={openShownColor}
        // The title link below is the one keyboard and screen reader stop for this card.
        tabIndex={-1}
        aria-hidden="true"
        className={`relative block overflow-hidden border-b-2 border-dark ${PHOTO_BACKGROUNDS[index % PHOTO_BACKGROUNDS.length]}`}
      >
        <span className="absolute left-2 top-2 z-[1] border border-dark bg-club-paper px-1.5 py-0.5 font-mono text-[10px] font-normal sm:left-3 sm:top-3 sm:px-2 sm:py-1">
          ITEM / <b className="font-bold">{itemNumber}</b>
        </span>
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
      </Link>
      {/* Brighter receipt-slip paper with a faint 8-bit halftone sets the label apart from the page. */}
      {/* The text wears a soft halo in the paper color, so dots never crowd the letters. */}
      <div className="receipt-tear isolate flex flex-1 flex-col bg-club-slip p-3 [text-shadow:0_0_2px_#FFFBED,0_0_4px_#FFFBED,0_0_6px_#FFFBED] sm:p-4">
        <PixelFade />
        <p className="micro text-primary">{categoryLabel}</p>
        {/* From sm the price sits beside the name while the name's longest word and the price fit
            side by side, and wraps below the name when they don't (a long name on a narrow card,
            such as the Hallucination Club tees four across at 1024px): the name starts from no
            width and grows into the line, so only its longest word decides whether the price fits.
            A word longer than the whole card breaks rather than run past its edge. */}
        <h3 className="mt-1.5 flex flex-col gap-1 text-[15px] font-bold leading-tight sm:mt-2 sm:flex-row sm:flex-wrap sm:gap-x-3 sm:gap-y-1 sm:text-[17px]">
          <Link href={href} onClick={openShownColor} className="max-w-full no-underline [overflow-wrap:break-word] hover:underline sm:flex-1">
            {title}
          </Link>
          <span className="shrink-0">${price.toFixed(2)}</span>
        </h3>
      </div>
    </article>
  );
}
