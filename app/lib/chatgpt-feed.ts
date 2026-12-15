import feedPhotos from "@/app/data/feed-photos.json";
import { getAllProducts } from "@/app/lib/catalog";
import { googleFeedItems, type GoogleFeedItem } from "@/app/lib/google-feed";
import { absoluteUrl, SITE_URL } from "@/app/lib/site";

/*
 * The product feed for ChatGPT shopping, in OpenAI's product feed format
 * (https://developers.openai.com/commerce/specs/file-upload/products.md), served as JSONL, one row
 * per line, at /api/feed/chatgpt.jsonl. The owner points ChatGPT's Business Hub at that address.
 *
 * Each row is one item of the Google feed (app/lib/google-feed.ts), drawn mockups kept: one colour and size a US shopper
 * can buy, read the way checkout reads them, at the variant's own price, with the colour's own photo
 * and US shipping for one item. Only the fair-made products are listed (listedForAgents), and only
 * sizes on sale, so every row is in stock. tests/chatgpt-feed.test.ts prices every row through checkout.
 *
 * US only: the shop also ships to Canada, but OpenAI asks for other markets only after it confirms
 * them. Shoppers pay on the shop's own Stripe page, so in-chat checkout is off. There are no returns,
 * since every piece is made to order: the returns page says what happens when one arrives damaged.
 * No gtin or mpn (print on demand has none, and OpenAI asks not to invent one), and no reviews.
 *
 * Photos are JPEG or PNG, the formats OpenAI names: a WebP photo is shown as its JPEG copy of the same size, made by
 * scripts/make-feed-photos.ts (npm run feed-photos). Google's feed keeps the WebP photos, which Google takes.
 *
 * The older JSON feed at /api/feed/products.json (app/lib/product-feed.ts) stays as it is for other agents.
 */

export const CHATGPT_FEED_PATH = "/api/feed/chatgpt.jsonl";

/** The seller's name, as the shop calls itself; the brand on the clothes is "A-OK". */
export const SELLER_NAME = "A-OK Shop";

/** The countries the feed offers to: the US alone (OpenAI's standard upload). */
export const TARGET_COUNTRIES = ["US"] as const;

export type ChatGptFeedRow = {
  // Required by OpenAI on every row.
  item_id: string;
  title: string;
  description: string;
  url: string;
  brand: string;
  seller_name: string;
  image_url: string;
  availability: "in_stock";
  /** "30.00 USD" */
  price: string;
  target_countries: string[];
  store_country: "US";

  // One product's colours and sizes, as one group of variants.
  group_id: string;
  listing_has_variations: true;
  variant_dict: { color?: string; size?: string };

  additional_image_urls: string[];
  condition: "new";
  product_category: string;
  color?: string;
  size: string;
  gender: "unisex";
  age_group: "adult";

  /** US shipping for this one item, as checkout charges it: "9.99 USD" or "0.00 USD". */
  shipping_price: string;

  accepts_returns: false;
  return_policy: string;

  is_eligible_search: true;
  is_eligible_checkout: false;
  seller_privacy_policy: string;
  seller_tos: string;
};

const PRODUCT_WEBP = /\/images\/products\/([^/?#]+)\.webp$/;

/**
 * The photo in a format OpenAI names: a product photo in WebP becomes its JPEG copy
 * (/images/feed-photos/<name>.jpg) once scripts/make-feed-photos.ts has made one; any other photo is shown as it is.
 */
export function chatGptPhoto(url: string): string {
  const name = PRODUCT_WEBP.exec(url)?.[1];
  return name && `${name}.webp` in feedPhotos ? absoluteUrl(`/images/feed-photos/${name}.jpg`) : url;
}

/** One Google feed item as a ChatGPT feed row. */
export function chatGptRow(item: GoogleFeedItem): ChatGptFeedRow {
  const variant: ChatGptFeedRow["variant_dict"] = {
    ...(item.checkout.color ? { color: item.checkout.color } : {}),
    // The cap is sold in one size, so its colours are its only choice.
    ...(item.checkout.size ? { size: item.checkout.size } : {}),
  };
  return {
    item_id: item.id,
    title: item.title,
    description: item.description,
    url: item.link,
    brand: item.brand,
    seller_name: SELLER_NAME,
    image_url: chatGptPhoto(item.imageLink),
    availability: item.availability,
    price: item.price,
    target_countries: [...TARGET_COUNTRIES],
    store_country: "US",
    group_id: item.itemGroupId,
    listing_has_variations: true,
    variant_dict: variant,
    additional_image_urls: item.additionalImageLinks.map(chatGptPhoto),
    condition: item.condition,
    product_category: item.googleProductCategory,
    ...(item.color ? { color: item.color } : {}),
    size: item.size,
    gender: item.gender,
    age_group: item.ageGroup,
    shipping_price: item.shippingPrice,
    accepts_returns: false,
    return_policy: `${SITE_URL}/returns`,
    is_eligible_search: true,
    is_eligible_checkout: false,
    seller_privacy_policy: `${SITE_URL}/privacy`,
    seller_tos: `${SITE_URL}/terms`,
  };
}

/** The Google feed's items this feed lists: all of them, drawn mockups kept (Google's feed leaves those out). */
export function chatGptFeedItems(): GoogleFeedItem[] {
  return googleFeedItems(getAllProducts(), { drawnMockups: true });
}

/** Every row of the ChatGPT feed, newest product first. */
export function chatGptFeedRows(items: readonly GoogleFeedItem[] = chatGptFeedItems()): ChatGptFeedRow[] {
  return items.map(chatGptRow);
}

/** The whole feed as JSONL: one JSON object per line, each line ending in a newline. */
export function buildChatGptFeedJsonl(rows: readonly ChatGptFeedRow[] = chatGptFeedRows()): string {
  return rows.map((row) => `${JSON.stringify(row)}\n`).join("");
}
