import { getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { listedForAgents } from "@/app/lib/fair-made";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS } from "@/app/lib/shipping";
import { absoluteUrl, SITE_URL } from "@/app/lib/site";
import { getClothingSizes, isClothing, sizesInColor } from "@/app/lib/sizes";

/*
 * The product feed for Google Merchant Center (free listings in Google's Shopping tab), served as
 * RSS 2.0 with Google's g: namespace at /api/feed/google.xml. Linked from no page: the owner points
 * a Merchant Center account at it.
 *
 * One item per colour and size a US shopper can buy, read the way checkout reads them
 * (priceStoreCart in app/lib/store-checkout.ts): only variants on sale, only sizes in sizesInColor
 * for that colour, at the variant's own price. Off-sale colours and sizes are left out, not listed
 * as out of stock. Products are the fair-made ones (listedForAgents), as in every other feed the
 * shop serves; archived and agent-only products never reach getAllProducts. tests/google-feed.test.ts
 * prices every item through checkout.
 *
 * Photos are at least 500 px a side, as Google asks from 31 January 2027; a colour whose own photos
 * are all smaller stays out until a large enough one is in the catalog. Drawn mockups stay out of
 * Google's feed too (isDrawnMockup, below): a colour shown only in them waits for a photo the same way.
 * The ChatGPT feed, built from these items, keeps them (app/lib/chatgpt-feed.ts). Descriptions leave out any
 * sentence about shipping, as Google asks; the shipping attributes below carry it instead.
 *
 * Shipping is the US rule checkout charges for one item: the flat rate below the free-shipping
 * threshold, free from it, with the threshold given too. Delivery times are left to the Merchant
 * Center account's shipping settings, since Printful's figures don't split into handling and transit.
 */

export const GOOGLE_FEED_PATH = "/api/feed/google.xml";

const BRAND = "A-OK";
/** Google's own word for a product sold in one size (the size attribute's "one size fits all" values). */
export const ONE_SIZE = "one size";

const CATEGORY = {
  tops: "Apparel & Accessories > Clothing > Shirts & Tops",
  hats: "Apparel & Accessories > Clothing Accessories > Hats",
} as const;

export type GoogleFeedItem = {
  id: string;
  title: string;
  description: string;
  link: string;
  imageLink: string;
  additionalImageLinks: string[];
  availability: "in_stock";
  /** "30.00 USD" */
  price: string;
  brand: string;
  condition: "new";
  identifierExists: "no";
  googleProductCategory: string;
  productType: string;
  itemGroupId: string;
  color?: string;
  size: string;
  sizeSystem: "US";
  gender: "unisex";
  ageGroup: "adult";
  /** US shipping for this one item, as checkout charges it: "9.99 USD" or "0.00 USD". */
  shippingPrice: string;
  /** What checkout is sent to buy this item; not part of the XML. */
  checkout: { variantId: string; color?: string; size?: string };
};

type Variant = SimpleProduct["variants"]["edges"][number]["node"];

const optionOf = (variant: Variant, name: string) =>
  variant.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;

/** The last part of a catalog id, unique within its kind: "gid://a-ok/ProductVariant/47200000000065" → "47200000000065". */
function idTail(id: string): string {
  return id.split("/").pop() || id;
}

const dollars = (cents: number) => `${(cents / 100).toFixed(2)} USD`;

/** Words that make a sentence about shipping, which Google asks descriptions to leave out. */
const SHIPPING_WORDS = /\b(ship|ships|shipped|shipping|deliver|delivers|delivered|delivery|deliveries)\b/i;

/**
 * Plain text for Google: tags dropped, whitespace collapsed, any sentence about shipping left out
 * (the product page keeps it), within Google's 5000 characters.
 */
function plainText(text: string): string {
  return text
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => !SHIPPING_WORDS.test(sentence))
    .join(" ")
    .slice(0, 5000);
}

function isHat(product: SimpleProduct): boolean {
  return [product.productType, ...product.tags].some((value) => /\b(hats?|caps?)\b/i.test(value));
}

/** Google's smallest photo, in px on each side, from 31 January 2027. */
export const MIN_PHOTO_PX = 500;

type Photo = SimpleProduct["images"]["edges"][number]["node"];

/**
 * Large enough for Google, by the catalog's own size (tests/wide-card-photos.test.ts holds it to the
 * file's). A photo with no size given counts as too small.
 */
const largeEnough = (photo: Photo) => (photo.width ?? 0) >= MIN_PHOTO_PX && (photo.height ?? 0) >= MIN_PHOTO_PX;

/**
 * A drawn mockup, as the catalog marks one in its alt text ("Drawn mockup of the Green A-OK Refusal Tee,
 * not a photo"). Most carry a burned-in "DRAWN MOCKUP · NOT A PHOTO" label, and Google's image rules turn
 * away text over a product photo, and drawings of products outside hardware and vehicle parts.
 */
export const isDrawnMockup = (photo: { altText?: string | null }) => /^drawn mockup\b/i.test(photo.altText ?? "");

/**
 * The product's photo in this colour (as Stripe's page picks it), then its other photos in that colour,
 * each at least MIN_PHOTO_PX a side and listed once. A colour with photos of its own is shown only in
 * them: while none will do, the colour is left out (null), never shown in another colour's photo.
 * Without drawn mockups, a drawn one never does.
 */
function photosFor(
  product: SimpleProduct,
  color: string | undefined,
  drawnMockups: boolean
): { main: string; more: string[] } | null {
  const photos = product.images.edges.map((edge) => edge.node).filter((photo) => photo.url);
  const usable = (photo: Photo) => largeEnough(photo) && (drawnMockups || !isDrawnMockup(photo));
  const own = photos.filter((photo) => color && photo.color === color && !photo.presentation);
  const main = own.length
    ? own.find(usable)
    : photos.find((photo) => !photo.presentation && usable(photo)) || photos.find(usable);
  if (!main) return null;
  const mainUrl = absoluteUrl(main.url);
  const more = Array.from(
    new Set(
      photos
        .filter((photo) => photo !== main && usable(photo) && (!color || photo.color === color))
        .map((photo) => absoluteUrl(photo.url))
    )
  )
    .filter((url) => url !== mainUrl)
    .slice(0, 10);
  return { main: mainUrl, more };
}

/** One product's items: every colour on sale, in every size checkout takes in that colour. */
function itemsFor(product: SimpleProduct, drawnMockups: boolean): GoogleFeedItem[] {
  if (!product.availableForSale) return [];
  const clothing = isClothing(product.productType, product.tags);
  // Apparel only: Google's clothing attributes below would be untrue of anything else.
  if (!clothing && !isHat(product)) return [];
  const nodes = product.variants.edges.map((edge) => edge.node);
  const onSale = nodes.filter((node) => node.availableForSale);
  const sized = nodes.map((node) => ({
    color: optionOf(node, "color"),
    size: optionOf(node, "size"),
    available: node.availableForSale,
  }));
  const colors = Array.from(new Set(onSale.map((node) => optionOf(node, "color"))));
  const description = plainText(product.description || product.descriptionHtml || product.title) || product.title;
  const items: GoogleFeedItem[] = [];

  for (const color of colors) {
    const inColor = onSale.filter((node) => optionOf(node, "color") === color);
    const photos = photosFor(product, color, drawnMockups);
    if (!photos || inColor.length === 0) continue;
    const link = color
      ? `${SITE_URL}/products/${product.handle}?color=${encodeURIComponent(color)}`
      : `${SITE_URL}/products/${product.handle}`;
    const sizes: Array<string | undefined> = clothing
      ? sizesInColor(getClothingSizes(product), sized, color)
      : [undefined];

    for (const size of sizes) {
      // The variant checkout resolves: the one in this size where the catalog carries sizes, else the colour's.
      const variant = (size && inColor.find((node) => optionOf(node, "size") === size)) || inColor[0];
      const cents = Math.round(parseFloat(variant.price.amount) * 100);
      if (!Number.isFinite(cents) || cents <= 0 || variant.price.currencyCode !== "USD") continue;
      const variantTail = idTail(variant.id);
      const named = [color, size].filter(Boolean).join(", ");

      items.push({
        id: size && !optionOf(variant, "size") ? `${variantTail}-${size}` : variantTail,
        title: (named ? `${product.title} (${named})` : product.title).slice(0, 150),
        description,
        link,
        imageLink: photos.main,
        additionalImageLinks: photos.more,
        availability: "in_stock",
        price: dollars(cents),
        brand: BRAND,
        condition: "new",
        identifierExists: "no",
        googleProductCategory: isHat(product) ? CATEGORY.hats : CATEGORY.tops,
        productType: product.productType,
        itemGroupId: idTail(product.id),
        ...(color ? { color } : {}),
        size: size ?? ONE_SIZE,
        sizeSystem: "US",
        gender: "unisex",
        ageGroup: "adult",
        shippingPrice: dollars(cents >= FREE_SHIPPING_THRESHOLD_CENTS ? 0 : FLAT_SHIPPING_CENTS),
        checkout: { variantId: variant.id, ...(color ? { color } : {}), ...(size ? { size } : {}) },
      });
    }
  }
  return items;
}

/**
 * Every item the Google feed lists, newest product first. With drawnMockups, a colour shown only in
 * drawn mockups is listed too (the ChatGPT feed's choice); Google's feed leaves it out.
 */
export function googleFeedItems(
  products: readonly SimpleProduct[] = getAllProducts(),
  { drawnMockups = false }: { drawnMockups?: boolean } = {}
): GoogleFeedItem[] {
  return listedForAgents(products).flatMap((product) => itemsFor(product, drawnMockups));
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const tag = (name: string, value: string) => `<${name}>${escapeXml(value)}</${name}>`;

function itemXml(item: GoogleFeedItem): string {
  const lines = [
    tag("g:id", item.id),
    tag("g:title", item.title),
    tag("g:description", item.description),
    tag("g:link", item.link),
    tag("g:image_link", item.imageLink),
    ...item.additionalImageLinks.map((url) => tag("g:additional_image_link", url)),
    tag("g:availability", item.availability),
    tag("g:price", item.price),
    tag("g:brand", item.brand),
    tag("g:condition", item.condition),
    tag("g:identifier_exists", item.identifierExists),
    tag("g:google_product_category", item.googleProductCategory),
    tag("g:product_type", item.productType),
    tag("g:item_group_id", item.itemGroupId),
    ...(item.color ? [tag("g:color", item.color)] : []),
    tag("g:size", item.size),
    tag("g:size_system", item.sizeSystem),
    tag("g:gender", item.gender),
    tag("g:age_group", item.ageGroup),
    `<g:shipping>${tag("g:country", "US")}${tag("g:service", "Standard")}${tag("g:price", item.shippingPrice)}</g:shipping>`,
    `<g:free_shipping_threshold>${tag("g:country", "US")}${tag(
      "g:price_threshold",
      dollars(FREE_SHIPPING_THRESHOLD_CENTS)
    )}</g:free_shipping_threshold>`,
  ];
  return `<item>\n${lines.map((line) => `  ${line}`).join("\n")}\n</item>`;
}

/** The whole feed as RSS 2.0 with Google's namespace. */
export function buildGoogleFeedXml(items: readonly GoogleFeedItem[] = googleFeedItems()): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">',
    "<channel>",
    tag("title", "A-OK Shop"),
    tag("link", SITE_URL),
    tag("description", "Nerdwear from Apes On Keys, printed or embroidered to order."),
    ...items.map(itemXml),
    "</channel>",
    "</rss>",
    "",
  ].join("\n");
}
