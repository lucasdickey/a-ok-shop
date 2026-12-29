'use client';

import { useState, useEffect, useMemo, useRef, type Ref } from 'react';
import Link from 'next/link';
import ProductPhoto from '@/app/components/ProductPhoto';
import { isPrintCloseUp, photoCaption, productPagePhotoFit, productPagePhotoSizes } from '@/app/lib/product-photo';
import AddToCartButton from '@/app/components/product/AddToCartButton';
import ShippingNotice, { CanadaSizesNote } from '@/app/components/ShippingNotice';
import ChristmasOrderBy from '@/app/components/ChristmasOrderBy';
import { isUsOnly, usOnlyColors, usOnlyPlace } from '@/app/lib/us-only';
import { europeCountriesFor, openEuropeCountries } from '@/app/lib/europe';
import { europeShortLine, expressFor, expressShortLine, standardShortLine } from '@/app/lib/delivery-time';
import { showsOneSize, sizesInColor } from '@/app/lib/sizes';
import GoesWith from '@/app/components/product/GoesWith';
import SizeChart from '@/app/components/product/SizeChart';
import type { GoesWithCard } from '@/app/lib/goes-with-card';
import type { SizeChart as SizeChartData } from '@/app/lib/size-charts';
import { productShippingLine } from '@/app/lib/free-shipping';
import { regionName, shipsNothing } from '@/app/lib/shipping';
import { cartLineFor, optionOf } from '@/app/lib/cart-line';
import { choiceStorage, saveChoice, savedChoice, searchWithChoice, useChoiceOfVisit } from '@/app/lib/product-choice';
import { withDetailsHeading } from '@/app/lib/description-heading';
import { returnsLines } from '@/app/lib/returns';
import { AGENT_ONLY_NOTICE, isAgentOnly } from '@/app/lib/agent-only';
import { CONTACT_PATH, SITE_LEGAL_NAME } from '@/app/lib/site-jsonld';

type ProductImage = {
  url: string;
  alt: string;
  width?: number;
  height?: number;
  color?: string;
  presentation?: 'chest-detail' | 'opens-page';
  /** What the caption adds for a photo an image model made (aiPhotoCaption, app/lib/press.ts); null for any other. */
  aiCaption?: string | null;
  /** What the caption adds for a photo that shows the print clearly too wide (app/lib/print-size-note.ts); null for any other. */
  printSizeNote?: string | null;
};

// Client component for size selection
export function SizeSelector({
  sizes,
  variants,
  onSizeSelect,
  value,
  selectRef,
  needed = false,
}: {
  sizes: string[];
  variants: any[];
  onSizeSelect: (size: string, variantId: string) => void;
  /** The chosen size, when the parent keeps it (the product page shares it with the bar at the bottom). */
  value?: string | null;
  selectRef?: Ref<HTMLSelectElement>;
  /** True once the shopper tried to add without a size: the box says to pick one. */
  needed?: boolean;
}) {
  const [ownSize, setOwnSize] = useState<string>('');
  const selectedSize = value === undefined ? ownSize : value ?? '';
  const setSelectedSize = (size: string) => {
    if (value === undefined) setOwnSize(size);
  };

  const handleSizeSelection = (size: string) => {
    setSelectedSize(size);

    // Find the variant ID for this size
    let variantId = '';

    // First try to find a variant with matching size
    const variant = variants.find(
      (v) =>
        v.selectedOptions?.some(
          (option: { name: string; value: string }) =>
            option.name.toLowerCase() === 'size' && option.value === size
        ) || v.title === size
    );

    if (variant) {
      variantId = variant.id;
    } else {
      // If no specific variant found, use the default variant
      variantId = variants[0]?.id || '';
    }

    onSizeSelect(size, variantId);
  };

  const handleSizeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const size = e.target.value;
    handleSizeSelection(size);
  };

  return (
    <div className="mt-6">
      <label htmlFor="size-select" className="micro mb-2 block">
        Size / {sizes[0]}–{sizes[sizes.length - 1]}
      </label>
      <select
        ref={selectRef}
        id="size-select"
        data-early-tap="size"
        value={selectedSize}
        onChange={handleSizeChange}
        aria-invalid={needed || undefined}
        aria-describedby="size-needed"
        className={`min-h-[48px] w-full rounded-none border-2 bg-club-slip px-3 font-mono text-base shadow-hard-sm ${
          needed ? 'border-primary ring-2 ring-primary' : 'border-dark'
        }`}
      >
        <option value="" disabled>
          Select a size
        </option>
        {sizes.map((size) => (
          <option key={size} value={size}>
            {size}
          </option>
        ))}
      </select>
      <p id="size-needed" role="alert" className="text-sm font-semibold text-primary">
        {needed && <span className="mt-2 block">Pick a size first.</span>}
      </p>
    </div>
  );
}

// Client component for color selection
export function ColorSelector({
  colors,
  onColorSelect,
  selectedColor,
  swatches,
}: {
  colors: string[];
  onColorSelect: (color: string) => void;
  selectedColor: string | null;
  /** Swatch color per color name, measured from the photos. */
  swatches?: Record<string, string>;
}) {
  // Function to determine the background color for the button
  const getColorStyle = (color: string) => {
    // Map color names to CSS colors
    const colorMap: Record<string, string> = {
      black: 'bg-black',
      white: 'bg-white',
      beige: 'bg-[#D9C7A7]',
      natural: 'bg-[#E8DACD]', // Gildan 5000 Natural, per the production notes
      oat: 'bg-[#EAE2CF]', // sampled from the Hallucination Club oat mockup
      red: 'bg-red-500',
      blue: 'bg-blue-500',
      green: 'bg-green-500',
      yellow: 'bg-yellow-400',
      purple: 'bg-purple-500',
      gray: 'bg-gray-500',
      navy: 'bg-blue-900',
      brown: 'bg-amber-800',
      orange: 'bg-orange-500',
      pink: 'bg-pink-500',
    };

    // Default to a gray background if color not in map
    return colorMap[color.toLowerCase()] || 'bg-gray-300';
  };

  return (
    <div className="mt-6">
      <h3 className="micro mb-2 font-normal">Color</h3>
      <div className="flex flex-wrap gap-2">
        {colors.map((color) => (
          <button
            type="button"
            key={color}
            data-early-tap="color"
            value={color}
            onClick={() => onColorSelect(color)}
            aria-pressed={selectedColor === color}
            style={swatches?.[color] ? { backgroundColor: swatches[color] } : undefined}
            className={`h-11 w-11 rounded-full border-2 border-dark ${swatches?.[color] ? '' : getColorStyle(color)} ${
              selectedColor === color
                ? 'shadow-hard-sm ring-2 ring-dark ring-offset-2 ring-offset-club-paper'
                : 'hover:-translate-y-0.5'
            }`}
            title={color}
            aria-label={`Select ${color} color`}
          />
        ))}
      </div>
      {selectedColor && (
        <p className="micro mt-2">Selected: {selectedColor}</p>
      )}
    </div>
  );
}

// Client component for product details
export function ProductDetails({
  product,
  images,
  variants,
  price,
  isClothingItem,
  hasSizeOptions,
  sizeOptions,
  sizeAvailability,
  hasColorOptions,
  colorOptions,
  colorAvailability,
  selectedImageIndex,
  selectedColor,
  onColorChange,
  sizeChart,
  setLine = null,
  initialSize,
  restoreChoice = false,
}: {
  product: any;
  images: ProductImage[];
  variants: any[];
  price: number;
  isClothingItem: boolean;
  hasSizeOptions: boolean;
  sizeOptions?: string[];
  sizeAvailability: Record<string, boolean>;
  hasColorOptions: boolean;
  colorOptions?: string[];
  colorAvailability: Record<string, boolean>;
  /**
   * Open on the colour and size the shopper last chose here in this tab (app/lib/product-choice.ts),
   * as after Stripe's Back arrow. False when the address names a colour, which then wins.
   */
  restoreChoice?: boolean;
  /** The size the address names, chosen from the start where the colour sells it (a Google feed item's own size). */
  initialSize?: string;
  selectedImageIndex: number;
  selectedColor: string | null;
  /** Called when a color is chosen, so the gallery can show that color's photo. */
  onColorChange: (color: string) => void;
  /** Printful's measurements for this garment, when it is known (app/lib/size-charts.ts). */
  sizeChart?: SizeChartData | null;
  /** The line on sets (app/lib/sets.ts), for a product that goes in one; null otherwise. */
  setLine?: string | null;
}) {
  const [selectedSize, setSelectedSize] = useState<string | null>(initialSize ?? null);

  // No size is chosen for the shopper: nothing can be returned or exchanged, so nobody should get an M they
  // didn't pick. Add to Cart without one goes to the size box, where the rule and the size chart are.
  const [sizeNeeded, setSizeNeeded] = useState(false);
  const sizeSelectRef = useRef<HTMLSelectElement>(null);
  const handleSizeSelect = (size: string) => {
    setSelectedSize(size);
    setSizeNeeded(false);
  };
  const askForSize = () => {
    setSizeNeeded(true);
    sizeSelectRef.current?.focus({ preventScroll: true });
    sizeSelectRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  // The sizes sold in a color: one color can lack a size the others have (app/lib/sizes.ts).
  const sizesIn = (color: string | null) =>
    sizesInColor(
      sizeOptions ?? [],
      variants.map((v) => ({ color: optionOf(v, 'color'), size: optionOf(v, 'size'), available: v.available })),
      color
    );
  const colorSizes = useMemo(
    () => sizesIn(selectedColor),
    // sizesIn is rebuilt each render; the inputs are what change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sizeOptions, variants, selectedColor]
  );
  const missingSizes = (sizeOptions ?? []).filter((size) => !colorSizes.includes(size));
  // A size kept from another color that this color isn't sold in counts as no choice yet.
  const chosenSize = selectedSize && colorSizes.includes(selectedSize) ? selectedSize : null;

  // Back on the page: open on the shopper's last colour and size. After the browser's Back or Forward that is
  // what this very visit last showed; after Stripe's Back arrow, or a link naming no colour, what the tab last
  // showed. Saving starts only after that, so the page's own first colour never overwrites them.
  const choiceRestored = useChoiceOfVisit(
    product.handle,
    { color: selectedColor, size: chosenSize },
    colorOptions ?? [],
    sizesIn,
    (seen) => {
      const saved = seen ?? (restoreChoice ? savedChoice(choiceStorage(), product.handle, colorOptions ?? [], sizesIn) : null);
      if (saved?.color && saved.color !== selectedColor) onColorChange(saved.color);
      if (seen || saved?.size) setSelectedSize(saved?.size ?? null);
    }
  );
  useEffect(() => {
    if (choiceRestored) saveChoice(choiceStorage(), product.handle, { color: selectedColor, size: chosenSize });
  }, [choiceRestored, product.handle, selectedColor, chosenSize]);
  // An address that names the colour or size (?color=Black from a shop tile) follows the pick, so a
  // reload or a shared link opens on it. Replaced, not added: Back still leaves the page in one step.
  useEffect(() => {
    if (!choiceRestored) return;
    const search = searchWithChoice(window.location.search, { color: selectedColor, size: chosenSize });
    if (search !== null) {
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${search}${window.location.hash}`);
    }
  }, [choiceRestored, selectedColor, chosenSize]);

  // The cart line (app/lib/cart-line.ts, shared with the gift guide's Add buttons): the variant is
  // picked by color, preferring the one carrying the chosen size, as checkout does.
  const { line: cartLine, variant: selectedVariant } = cartLineFor({
    product,
    variants,
    images,
    price,
    color: selectedColor,
    size: chosenSize,
    fallbackImage: images[selectedImageIndex],
  });

  // Some colors (or whole products) can't reach Canada within two weeks: app/lib/us-only.ts.
  // Checkout enforces it; this says so before the shopper gets there.
  const slowColors = usOnlyColors(product.handle, colorOptions ?? []);
  const allUsOnly =
    isUsOnly(product.handle) || (slowColors.length > 0 && slowColors.length === colorOptions?.length);
  // The picked size too: some sizes reach Canada in time only in some colors (XS on the 3001 only in Black).
  const shipsUsOnly = allUsOnly || isUsOnly(product.handle, selectedColor, chosenSize);
  // Open European countries (app/lib/europe.ts) this color goes to; with no color picked, those every
  // color goes to. None while every European setting is off.
  const europe = openEuropeCountries();
  const alsoTo = selectedColor
    ? europeCountriesFor(product.handle, selectedColor, europe)
    : europe.filter((country) =>
        (colorOptions && colorOptions.length > 0 ? colorOptions : [null]).every(
          (color) => europeCountriesFor(product.handle, color, [country]).length > 0
        )
      );
  const shippingLimit = shipsUsOnly
    ? allUsOnly || !selectedColor
      ? "We can't yet promise delivery to Canada within two weeks for this one."
      : `We can't yet promise delivery to Canada within two weeks in ${
          isUsOnly(product.handle, selectedColor) || !chosenSize ? selectedColor : `${selectedColor}, size ${chosenSize}`
        }.`
    : slowColors.length > 0
      ? `${slowColors.join(' and ')} ${slowColors.length > 1 ? 'ship' : 'ships'} to ${usOnlyPlace(europe)}.`
      : undefined;

  const returns = returnsLines({ sized: isClothingItem && hasSizeOptions, chart: Boolean(sizeChart) });

  return (
    <div className="min-w-0">
      <p className="micro">A–OK / Line item</p>
      <h1 className="display-heading mt-4 text-[clamp(48px,6vw,84px)]">{product.title}</h1>

      <div className="mt-6 flex items-baseline justify-between gap-4 border-y-2 border-dashed border-dark py-4">
        <span className="micro">Price</span>
        <p className="text-3xl font-bold">${price.toFixed(2)}</p>
      </div>
      {/* A download (shipsNothing, app/lib/shipping.ts) ships nothing: no countries, shipping price or
          delivery date, just that. */}
      {shipsNothing(product) ? (
        <p className="mt-2 text-xs text-dark-light">A download: nothing is printed or shipped.</p>
      ) : (
        <>
          <ShippingNotice
            className="mt-2"
            countries={shipsUsOnly ? ['US'] : undefined}
            alsoTo={alsoTo}
            limit={shippingLimit}
          />
          {/* What checkout charges (app/lib/shipping.ts): free from $30, so on every garment. It names the
              US and Canada only when a European country's line follows. */}
          <p className="mt-1 text-xs text-dark-light">
            {productShippingLine(
              Math.round(price * 100),
              alsoTo.length > 0 ? regionName(shipsUsOnly ? ['US'] : ['US', 'CA']) : undefined
            )}
          </p>
          {/* The usual time, in view beside express's. Each open European country's own line follows below. */}
          <p className="mt-1 text-xs text-dark-light">{standardShortLine(shipsUsOnly ? ['US'] : undefined)}</p>
          {/* Paid express to US addresses, as checkout offers it: not for the cap, nor a product with no delivery time on record. */}
          {expressFor([product.handle]) && (
            <p className="mt-1 text-xs text-dark-light">{expressShortLine()}</p>
          )}
          {/* Sets (app/lib/sets.ts): two tees, the same or different, or a tee with the cap, 10% off both. */}
          {setLine && <p className="mt-1 text-xs text-dark-light">{setLine}</p>}
          {/* Each open European country's charge and time; nothing while every country is closed. */}
          {alsoTo.map((country) => (
            <p key={country} className="mt-1 text-xs text-dark-light">
              {europeShortLine(country)}
            </p>
          ))}
          <ChristmasOrderBy
            placement="product_page"
            className="mt-1"
            expressOffered={expressFor([product.handle])}
            lines={[{ handle: product.handle, color: selectedColor, size: chosenSize }]}
            countries={shipsUsOnly ? ['US'] : undefined}
          />
        </>
      )}

      {/* Color selector for products with color options */}
      {hasColorOptions && colorOptions && (
        <ColorSelector
          colors={colorOptions}
          onColorSelect={onColorChange}
          selectedColor={selectedColor}
          swatches={product.swatches}
        />
      )}

      {/* Size selector for clothing items */}
      {isClothingItem && hasSizeOptions && sizeOptions && (
        <SizeSelector
          sizes={colorSizes}
          variants={variants}
          onSizeSelect={handleSizeSelect}
          value={chosenSize}
          selectRef={sizeSelectRef}
          needed={sizeNeeded && !chosenSize}
        />
      )}
      {isClothingItem && hasSizeOptions && (
        <CanadaSizesNote
          product={{
            handle: product.handle,
            sizesByColor: Object.fromEntries((colorOptions ?? []).map((color) => [color, sizesIn(color)])),
          }}
          className="mt-2 text-sm"
        />
      )}
      {/* A product that takes no size, like the cap, says so where the size picker would be; a download doesn't. */}
      {showsOneSize(product, variants) && (
        <p className="micro mt-6">Size / One size</p>
      )}
      {/* The return rule (app/lib/returns.ts) where the size is chosen, not only in the Questions; a download has its own. */}
      {!shipsNothing(product) && (
        <p className="mt-3 text-sm" data-testid="returns-line">
          <span className="font-semibold">{returns.rule}</span> {returns.refund}{' '}
          <Link href="/returns" className="underline underline-offset-4">
            Return policy
          </Link>
        </p>
      )}
      {isClothingItem && hasSizeOptions && sizeChart?.sizeUp && (
        <p className="mt-2 border-l-4 border-primary pl-2 text-sm font-semibold">{sizeChart.sizeUp}</p>
      )}
      {isClothingItem && hasSizeOptions && sizeChart && <SizeChart chart={sizeChart} selectedSize={chosenSize} />}
      {isClothingItem && hasSizeOptions && selectedColor && missingSizes.length > 0 && colorSizes.length > 0 && (
        <p className="mt-2 text-xs text-dark-light">
          {missingSizes.join(' and ')} {missingSizes.length > 1 ? "aren't" : "isn't"} available in {selectedColor} right now.
        </p>
      )}

      {/* Variant selector for non-clothing items with multiple variants */}
      {!isClothingItem && !hasColorOptions && variants.length > 1 && (
        <div className="mt-6">
          <h3 className="micro font-normal">Variants</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {variants.map((variant) => (
              <button
                key={variant.id}
                className="border-2 border-dark px-3 py-1 text-sm hover:bg-club-yellow"
              >
                {variant.title}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Add to cart button for all products but agent-only ones (app/lib/agent-only.ts): the people's
          checkout leaves those out, so the page says how an AI agent buys them instead. */}
      <div className="mt-6">
        {isAgentOnly(product) ? (
          <div className="border-2 border-dark bg-club-yellow p-4" data-testid="agent-only-notice">
            <p className="micro">{AGENT_ONLY_NOTICE.heading}</p>
            <p className="mt-2 text-sm">{AGENT_ONLY_NOTICE.body}</p>
            <p className="mt-2 break-all font-mono text-xs">{AGENT_ONLY_NOTICE.purchase}</p>
            <p className="mt-2 text-sm">
              {AGENT_ONLY_NOTICE.guideIntro}{' '}
              {AGENT_ONLY_NOTICE.guides.map((guide, index) => (
                <span key={guide.href}>
                  {index > 0 && ' and '}
                  <a href={guide.href} className="font-mono underline">
                    {guide.label}
                  </a>
                </span>
              ))}
              .
            </p>
          </div>
        ) : (
          <AddToCartButton
            product={cartLine}
            // The bar at the bottom of a phone's screen shows the size and lets the shopper change it there,
            // so it never adds a size the shopper hasn't seen.
            sizePicker={
              isClothingItem && hasSizeOptions && colorSizes.length > 0
                ? { sizes: colorSizes, value: chosenSize, onChange: handleSizeSelect }
                : undefined
            }
            barLabel={{ name: product.title, color: selectedColor || undefined }}
            onSizeNeeded={isClothingItem && hasSizeOptions && !chosenSize ? askForSize : undefined}
            showColorWarning={hasColorOptions && !selectedColor}
            unavailable={!selectedVariant}
          />
        )}
        {/* Who sells it: the company's name is otherwise only in the page's last lines. */}
        <p className="mt-3 text-xs text-dark-light" data-testid="seller-line">
          Sold by {SITE_LEGAL_NAME}, doing business as A-OK.{' '}
          <Link href={CONTACT_PATH} className="underline underline-offset-4">
            Contact us
          </Link>
        </p>
      </div>

      <div className="receipt-slip mt-10">
        <h3 className="micro mb-4 border-b border-dashed border-dark pb-3 text-center font-normal">
          Description / the fine print
        </h3>
        <div
          dangerouslySetInnerHTML={{
            __html: product.descriptionHtml
              ? withDetailsHeading(product.descriptionHtml, product.title)
              : (product.description
                ? product.description
                    .replace(/\n/g, '<br />')
                    .replace(/\r/g, '')
                : ''),
          }}
          className="product-description"
        />
      </div>

      {product.tags.length > 0 && (
        <div className="mt-10">
          <h3 className="micro font-normal">Tags</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {product.tags.map((tag: string) => (
              <span
                key={tag}
                className="border border-dark bg-club-yellow px-2.5 py-1 font-mono text-[11px] uppercase"
              >
                {tag}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// Client component for product images gallery
export function ProductPageContent({
  product,
  images,
  variants,
  price,
  isClothingItem,
  hasSizeOptions,
  sizeOptions,
  sizeAvailability,
  hasColorOptions,
  colorOptions,
  colorAvailability,
  requestedColor,
  requestedSize,
  goesWith = [],
  sizeChart = null,
  setLine = null,
}: {
  product: any;
  images: ProductImage[];
  variants: any[];
  price: number;
  isClothingItem: boolean;
  hasSizeOptions: boolean;
  sizeOptions?: string[];
  sizeAvailability: Record<string, boolean>;
  hasColorOptions: boolean;
  colorOptions?: string[];
  colorAvailability: Record<string, boolean>;
  /** Color to open on, e.g. the one a shop tile showed (?color=Blue). */
  requestedColor?: string;
  /** Size to open on, as a Google feed item's link names it (?size=XS); one not sold in the colour is ignored. */
  requestedSize?: string;
  /** Other products that go with this one (app/lib/goes-with.ts). */
  goesWith?: GoesWithCard[];
  /** Printful's measurements for this garment, when it is known (app/lib/size-charts.ts). */
  sizeChart?: SizeChartData | null;
  /** The line on sets (app/lib/sets.ts), for a product that goes in one; null otherwise. */
  setLine?: string | null;
}) {
  const firstPhotoColor = images[0]?.color;
  const initialColor =
    (requestedColor && colorOptions?.includes(requestedColor) ? requestedColor : undefined) ||
    (firstPhotoColor && colorOptions?.includes(firstPhotoColor) ? firstPhotoColor : undefined) ||
    colorOptions?.find((color) => color.toLowerCase() === 'black') ||
    colorOptions?.[0] ||
    null;
  const [selectedColor, setSelectedColor] = useState<string | null>(initialColor);
  const [selectedImageIndex, setSelectedImageIndex] = useState(() => {
    const index = images.findIndex((image) => image.color === initialColor);
    return index === -1 ? 0 : index;
  });
  const selectedImage = images[selectedImageIndex];

  // Show the chosen color's first photo; colors without one leave the photo as it is.
  const showColor = (color: string) => {
    setSelectedColor(color);
    const index = images.findIndex((image) => image.color === color);
    if (index !== -1) setSelectedImageIndex(index);
  };

  // A photo of the whole garment chooses its color. A close-up of the print doesn't, nor does the artwork, which has
  // none: a shopper who only looks at the print keeps the color they chose.
  const colorChosenBy = (image: ProductImage) =>
    image.color && colorOptions?.includes(image.color) && !isPrintCloseUp(image) ? image.color : null;
  const showImage = (index: number) => {
    setSelectedImageIndex(index);
    const color = images[index] && colorChosenBy(images[index]);
    if (color) setSelectedColor(color);
  };
  const closeUpInAnotherColor =
    selectedImage?.color && selectedImage.color !== selectedColor && isPrintCloseUp(selectedImage);

  const imageClassName = (image?: ProductImage) => {
    const fit = productPagePhotoFit(image, images);
    if (fit === 'close-up') {
      return 'object-cover object-[50%_30%] origin-[50%_10%] scale-[2]';
    }
    // The matching full-shirt view retains every edge of the garment.
    return fit === 'contain' ? 'object-contain' : 'object-cover';
  };
  const selectedFit = productPagePhotoFit(selectedImage, images);

  return (
    <>
      <div className="grid grid-cols-1 gap-10 md:grid-cols-2 lg:gap-14">
        {/* Product Images */}
        <div className="min-w-0 space-y-5">
          <div className="relative aspect-square overflow-hidden border-2 border-dark bg-club-yellow shadow-hard-lg">
            <ProductPhoto
              src={selectedImage?.url || '/product-placeholder.jpg'}
              alt={selectedImage?.alt || product.title}
              fill
              className={imageClassName(selectedImage)}
              priority
              sizes={productPagePhotoSizes({ closeUp: selectedFit === 'close-up', contained: selectedFit === 'contain', photo: selectedImage })}
            />
          </div>
          <div aria-live="polite">
            <p className="micro">{(selectedImage && photoCaption(selectedImage)) || product.title}</p>
            {/* The other photos choose their color, and "Selected:" is further down, so say that this one didn't. */}
            {closeUpInAnotherColor && selectedColor && (
              <p className="mt-1 text-sm">You still have {selectedColor} selected.</p>
            )}
            {selectedImage?.aiCaption && <p className="mt-1 text-sm">{selectedImage.aiCaption}</p>}
            {selectedImage?.printSizeNote && <p className="mt-1 text-sm">{selectedImage.printSizeNote}</p>}
          </div>

          {images.length > 1 && (
            <div className="grid grid-cols-4 gap-3">
              {images.map((image, index) => (
                <button
                  type="button"
                  key={index}
                  aria-label={`Show ${image.alt || `photo ${index + 1} of ${images.length}`}`}
                  aria-pressed={selectedImageIndex === index}
                  data-early-tap={colorChosenBy(image) ? 'color' : undefined}
                  value={colorChosenBy(image) ?? undefined}
                  // The chosen photo's offset takes its shirt color; photos without one stay red.
                  style={
                    selectedImageIndex === index && image.color && product.swatches?.[image.color]
                      ? { boxShadow: `5px 5px 0 ${product.swatches[image.color]}` }
                      : undefined
                  }
                  className={`relative aspect-square overflow-hidden border-2 border-dark bg-club-sky ${
                    selectedImageIndex === index ? 'shadow-hard-red' : 'hover:shadow-hard-sm'
                  }`}
                  onClick={() => showImage(index)}
                >
                  <ProductPhoto
                    src={image.url}
                    alt={image.alt}
                    fill
                    className={imageClassName(image)}
                    sizes="(max-width: 768px) 25vw, (max-width: 1200px) 20vw, 10vw"
                  />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Product Info */}
        <ProductDetails
          product={product}
          images={images}
          variants={variants}
          price={price}
          isClothingItem={isClothingItem}
          hasSizeOptions={hasSizeOptions}
          sizeOptions={sizeOptions}
          sizeAvailability={sizeAvailability}
          hasColorOptions={hasColorOptions}
          colorOptions={colorOptions}
          colorAvailability={colorAvailability}
          selectedImageIndex={selectedImageIndex}
          selectedColor={selectedColor}
          onColorChange={showColor}
          sizeChart={sizeChart}
          setLine={setLine}
          initialSize={requestedSize}
          restoreChoice={!(requestedColor && colorOptions?.includes(requestedColor))}
        />
      </div>
      <GoesWith picks={goesWith} from={product.handle} selectedColor={selectedColor} />
    </>
  );
}
