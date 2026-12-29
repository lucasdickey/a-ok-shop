import type { Metadata } from "next";
import shareCards from "../data/share-cards.json";
import type { SimpleProduct } from "./catalog";
import { absoluteUrl, SITE_URL } from "./site";
import { SITE_DISPLAY_NAME } from "./site-jsonld";
import { sizesOnSale, type SizedProduct } from "./sizes";

/*
 * What a shared link unfolds into on X, iMessage, Slack, Discord, LinkedIn and the rest:
 * the Open Graph and X card tags of a page. Every page builds them here, so each carries a
 * full picture address with its size, its own address, a title and a description.
 *
 * Product pages show a wide card drawn for the product (its photo, name and price), made by
 * `npm run share-cards` into public/images/share/ and listed in app/data/share-cards.json.
 * The product photos themselves are tall, and X crops a large card's picture to a wide strip.
 */

/**
 * The site name on every share card (og:site_name). The same name the home page's data gives Google
 * (site-jsonld.ts), so search and share previews call the shop one thing.
 */
export const SITE_NAME = SITE_DISPLAY_NAME;
/**
 * The home page's search title and description, and the fallback for any page without its own. In
 * plain words that say what the shop sells, as people search for it: the upside-down mark means
 * nothing to a search engine, so it stays on the share card only (SITE_SHARE_TITLE). Both open with
 * "A-OK shop", the way people search for the shop by name ("a ok", "aok shop").
 */
export const SITE_TITLE = "A-OK Shop by Apes On Keys · Tees and hoodies about AI";
export const SITE_DESCRIPTION =
  "The A-OK shop by Apes On Keys: tees and hoodies with dry jokes about tokens, context windows and agents, for people who work in AI. Printed when you order.";
/** The share card's title on the home page and on pages without their own: the brand's upside-down mark. */
export const SITE_SHARE_TITLE = "ꓘO-∀ - A-OK Merch";
/** The share card's description on the home page and on pages without their own. */
export const SITE_SHARE_DESCRIPTION = "Apes On Keys - Nerd Streetwear (for real)";

export type ShareImage = { url: string; width: number; height: number; alt: string };

/**
 * The site-wide card, for pages without their own and for any product whose card is missing or out of date. It isn't
 * drawn by the script. The "v" goes up when the picture changes, so sites that keep a copy by its address fetch it anew.
 */
export const SITE_SHARE_IMAGE: ShareImage = {
  url: "/images/og-club-receipt.png?v=2",
  width: 1200,
  height: 630,
  alt: "Good taste. Keep the receipt. The Hallucination Club v1.0 tee in navy with an A-OK receipt ticket, $30.",
};

/** The game page's card, drawn by the same script. */
export const GAME_SHARE_IMAGE: ShareImage = {
  url: "/images/share/game.jpg",
  width: 1200,
  height: 630,
  alt: "Run, Human, Run!, the A-OK arcade game: win it for 25% off.",
};

/** The gift guide's card (/gift-guide), drawn by the same script. No price on it, so it never goes out of date. */
export const GIFT_GUIDE_SHARE_IMAGE: ShareImage = {
  url: "/images/share/gift-guide.jpg",
  width: 1200,
  height: 630,
  alt: "A-OK gift guide: tees and hoodies for someone who works in AI, with each joke explained.",
};

/** The "Send your agent" page's card (/agents), drawn by the same script. No price on it. */
export const AGENTS_SHARE_IMAGE: ShareImage = {
  url: "/images/share/agents.jpg",
  width: 1200,
  height: 630,
  alt: "A-OK: your AI agent can shop here. Copy the prompt; it finds a tee and opens checkout, and you pay.",
};

/** The LLM shirts page's card (/llm-shirts), drawn by the same script. No price on it. */
export const LLM_SHIRTS_SHARE_IMAGE: ShareImage = {
  url: "/images/share/llm-shirts.jpg",
  width: 1200,
  height: 630,
  alt: "A-OK LLM shirts: tees and a hoodie about how large language models work and fail, with each joke explained.",
};

/**
 * The AI agent shirts page's card (/ai-agent-shirts), drawn by the same script. No price on it. The "v" goes up when
 * the picture changes, as on the site-wide card above.
 */
export const AGENT_SHIRTS_SHARE_IMAGE: ShareImage = {
  url: "/images/share/agent-shirts.jpg?v=2",
  width: 1200,
  height: 630,
  alt: "A-OK AI agent shirts: a black hoodie with an ape climbing out of an ESC key. Tees and hoodies about AI agents, for the people who build them, with each joke explained.",
};

/** The gifts for data scientists page's card (/gifts-for-data-scientists), drawn by the same script. No price on it. */
export const DATA_SCIENTISTS_SHARE_IMAGE: ShareImage = {
  url: "/images/share/data-scientists.jpg",
  width: 1200,
  height: 630,
  alt: "A-OK gifts for data scientists: tees and a hoodie about drift, missing values, loss curves and embeddings, with each joke explained.",
};

/** Where a product's drawn card is served. */
export const shareCardPath = (handle: string) => `/images/share/${handle}.jpg`;

/** Size of every drawn card: the 1.91:1 picture X, Facebook and LinkedIn show in full. */
export const SHARE_CARD_SIZE = { width: 1200, height: 630 } as const;

const KINDS: Record<string, string> = { "T-Shirts": "Tee", Hoodies: "Hoodie", Sweatshirts: "Sweatshirt" };

/** "$30", or "$12.50" when there are cents. */
export function formatPrice(amount: string | number, currency = "USD"): string {
  const value = Number(amount);
  const text = Number.isInteger(value) ? String(value) : value.toFixed(2);
  return currency === "USD" ? `$${text}` : `${text} ${currency}`;
}

/**
 * What a product's card shows. The card's record keeps the same facts, so a card drawn
 * before a change of price, name, photo or sizes is never served.
 */
/**
 * The share card's size range, "XS–2XL": the sizes on sale (sizesOnSale) in the color the card's
 * photo shows, the product's first. A White tee whose White XS is off sale says "S–2XL" even when
 * Black XS sells. "" for a product without sizes.
 */
export function shareCardSizeRange(product: SizedProduct & { images?: { edges: readonly { node: { color?: string } }[] } }): string {
  const sizes = sizesOnSale(product, product.images?.edges[0]?.node.color);
  return sizes.length > 1 ? `${sizes[0]}–${sizes[sizes.length - 1]}` : sizes[0] ?? "";
}

export function productCardFacts(product: Pick<SimpleProduct, "title" | "productType" | "priceRange" | "images">) {
  const kind = KINDS[product.productType] ?? product.productType.replace(/s$/, "");
  // "A-OK Transformer Unit — Exploded View Tee" -> name "Transformer Unit", line "Exploded View".
  const bare = product.title
    .replace(/^A-OK\s+/i, "")
    .replace(new RegExp(`\\s+(${kind}|T-Shirt|Tee|Hoodie|Sweatshirt)$`, "i"), "")
    .trim();
  const [name, ...rest] = bare.split(/\s+[—–]\s+/);
  const line = rest.join(" — ").replace(new RegExp(`\\s+(${kind}|Tee|Hoodie|Sweatshirt)$`, "i"), "").trim();
  const photo = product.images.edges[0]?.node;
  return {
    name: name.trim(),
    line,
    kind,
    price: formatPrice(product.priceRange.minVariantPrice.amount, product.priceRange.minVariantPrice.currencyCode),
    photo: photo?.url ?? "",
    photoAlt: photo?.altText ?? product.title,
  };
}

/** The card's first slip line: how the product is made. An embroidered cap isn't printed. */
export function shareCardMadeLine(placement: string | null | undefined): string {
  return placement === "embroidery_front" ? "Embroidered when you order" : "Printed when you order";
}

/**
 * What a drawn card shows, as it was drawn: `sizes` is the size range on its slip (shareCardSizeRange),
 * `photoHash` a fingerprint of the photo file's bytes (scripts/share-photo-hash.ts). A photo replaced
 * under the same name keeps its path, so only the fingerprint shows the card is out of date: the shop
 * test compares it, not this file, so serving a page never reads a photo. Cards left in place for
 * products no longer on sale were drawn before fingerprints were kept, and have none.
 */
export type ShareCardRecord = {
  file: string;
  width: number;
  height: number;
  name: string;
  line: string;
  price: string;
  photo: string;
  photoHash?: string;
  sizes: string;
};

const CARDS = (shareCards as { cards: Record<string, ShareCardRecord> }).cards;

/**
 * The drawn card's record, when one was made from the product as it is now: same name, line,
 * price, photo and size range. A card whose sizes no longer match what is on sale is never
 * served, so a shared link never promises a size that checkout won't sell.
 */
export function currentShareCard(product: SimpleProduct): ShareCardRecord | null {
  const card = CARDS[product.handle];
  if (!card) return null;
  const facts = productCardFacts(product);
  const same =
    card.name === facts.name &&
    card.line === facts.line &&
    card.price === facts.price &&
    card.photo === facts.photo &&
    card.sizes === shareCardSizeRange(product);
  return same ? card : null;
}

/** The picture a shared product link shows: its drawn card, else the site-wide one. */
export function productShareImage(product: SimpleProduct): ShareImage {
  const card = currentShareCard(product);
  if (!card) return SITE_SHARE_IMAGE;
  const { price, photoAlt } = productCardFacts(product);
  return { url: card.file, width: card.width, height: card.height, alt: `${photoAlt}. ${product.title}, ${price}.` };
}

type ShareInput = {
  /** The page's own path, such as /products/a-ok-long-context-tee. */
  path: string;
  /** Browser tab and search title. */
  title: string;
  /** Search description. */
  description: string;
  /** Card title and description, when they differ from the search ones. */
  shareTitle?: string;
  shareDescription?: string;
  image?: ShareImage;
};

/** Title, description, canonical address and card tags for one page. */
export function shareMetadata({ path, title, description, shareTitle, shareDescription, image = SITE_SHARE_IMAGE }: ShareInput): Metadata {
  const url = `${SITE_URL}${path === "/" ? "/" : path}`;
  const images = [{ url: absoluteUrl(image.url), width: image.width, height: image.height, alt: image.alt }];
  const cardTitle = shareTitle ?? title;
  const cardDescription = shareDescription ?? description;
  return {
    title,
    description,
    alternates: { canonical: url },
    // Lets Google show the page's photos large in its results, instead of at its default size. Here, not in the root
    // layout, so it stays off the "not found" page and order pages (tests/large-photos.test.ts). A page that sets its
    // own `robots` to stay out of search replaces this whole.
    robots: { "max-image-preview": "large" },
    openGraph: { type: "website", locale: "en_US", siteName: SITE_NAME, url, title: cardTitle, description: cardDescription, images },
    twitter: { card: "summary_large_image", title: cardTitle, description: cardDescription, images },
  };
}

/** A product page's tags: its card, its price in the title, and the price tags Facebook and Pinterest read. */
export function productShareMetadata(product: SimpleProduct): Metadata {
  const { price } = productCardFacts(product);
  const title = product.seo?.title ?? `${product.title} | A-OK`;
  const description = product.seo?.description ?? product.description.slice(0, 160);
  const metadata = shareMetadata({
    path: `/products/${product.handle}`,
    title,
    description,
    shareTitle: `${product.seo?.socialTitle ?? product.title}, ${price}`,
    shareDescription: product.seo?.socialDescription ?? description,
    image: productShareImage(product),
  });
  return {
    ...metadata,
    other: {
      "product:price:amount": Number(product.priceRange.minVariantPrice.amount).toFixed(2),
      "product:price:currency": product.priceRange.minVariantPrice.currencyCode,
    },
  };
}
