import { getAllProducts, onSaleDate, type SimpleProduct } from "@/app/lib/catalog";
import { getChaosMonkeys, type ChaosMonkey } from "@/app/lib/chaos-monkeys";
import { absoluteUrl, SITE_URL } from "@/app/lib/site";

/*
 * The news feed people follow in a feed reader: GET /feed.xml (app/feed.xml/route.ts), RSS 2.0.
 * It lists the shop's newest designs and its newest Chaos Monkeys, newest first, at most
 * NEWS_FEED_MAX_ITEMS. It is not the Google Shopping feed (app/lib/google-feed.ts), which lists every
 * colour and size for Merchant Center.
 *
 * Dates are the ones the records hold, never the build time:
 * - a design's is the day it went on sale (onSaleDate: its catalog record's publishedAt, else createdAt),
 *   so a design drafted days before its launch still reads as new to a feed reader;
 * - a Chaos Monkey's is its publication day in app/data/chaos-monkeys.json, which has no time of day,
 *   so it is written as that day at 00:00 GMT.
 *
 * Every link back to the site carries NEWS_FEED_TAGS, so visits from the feed can be counted. The
 * shop reads utm_content as a visit's source tag when there is no `src` (app/lib/source-tag.ts), so
 * a checkout from a feed visit is labelled "rss" in Stripe too.
 */

export const NEWS_FEED_PATH = "/feed.xml";
export const NEWS_FEED_TITLE = "A-OK: new designs and Chaos Monkeys";
export const NEWS_FEED_MAX_ITEMS = 30;
export const NEWS_FEED_DESCRIPTION_MAX = 300;

/** An hour's cache: the items change only with a deploy, and a reader checks back every so often anyway. */
export const NEWS_FEED_HEADERS = {
  "Content-Type": "application/rss+xml; charset=utf-8",
  "Cache-Control": "public, max-age=3600, s-maxage=3600",
};

/** The tags on every link back to the site. */
export const NEWS_FEED_TAGS: Readonly<Record<string, string>> = {
  utm_source: "rss",
  utm_medium: "feed",
  utm_campaign: "news",
  utm_content: "rss",
};

export type NewsFeedItem = {
  title: string;
  description: string;
  /** The site page, tagged (taggedLink). */
  link: string;
  /** Stays the same for the item, so a reader never shows it twice. */
  guid: string;
  /** Whether guid is the item's own address. */
  guidIsPermaLink: boolean;
  date: Date;
  category: string;
  image?: { url: string; type: string; width: number; height: number };
};

/** A site path as a full address with the feed's tags; a #fragment stays at the end. */
export function taggedLink(path: string, fragment?: string): string {
  const url = new URL(absoluteUrl(path));
  for (const [name, value] of Object.entries(NEWS_FEED_TAGS)) url.searchParams.set(name, value);
  if (fragment) url.hash = fragment;
  return url.toString();
}

/** Text cut to at most `max` characters, at a space, with an ellipsis when cut. */
export function shorten(text: string, max = NEWS_FEED_DESCRIPTION_MAX): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, "")}…`;
}

const IMAGE_TYPES: Record<string, string> = {
  webp: "image/webp",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  avif: "image/avif",
};

function imageOf(url: string, width: number, height: number): NewsFeedItem["image"] {
  const extension = url.split("?")[0].split(".").pop()?.toLowerCase() ?? "";
  const type = IMAGE_TYPES[extension];
  return type ? { url: absoluteUrl(url), type, width, height } : undefined;
}

export function productItem(product: SimpleProduct): NewsFeedItem {
  const photo = product.images.edges[0]?.node;
  return {
    title: product.title,
    description: shorten(product.seo?.description || product.description),
    link: taggedLink(`/products/${encodeURIComponent(product.handle)}`),
    guid: absoluteUrl(`/products/${encodeURIComponent(product.handle)}`),
    guidIsPermaLink: true,
    date: new Date(onSaleDate(product)),
    category: product.productType,
    image: photo?.width && photo.height ? imageOf(photo.url, photo.width, photo.height) : undefined,
  };
}

export function monkeyItem(monkey: ChaosMonkey): NewsFeedItem {
  return {
    title: `Chaos Monkey ${monkey.id}: ${monkey.title}`,
    description: shorten(`"${monkey.slogan}" ${monkey.joke} ${monkey.credit}.`),
    link: taggedLink("/chaos-monkeys", `drop-${monkey.date}`),
    guid: `a-ok-chaos-monkey-${monkey.id}`,
    guidIsPermaLink: false,
    date: new Date(`${monkey.date}T00:00:00Z`),
    category: "Chaos Monkeys",
    image: imageOf(monkey.image, monkey.width, monkey.height),
  };
}

/** The newest designs and Chaos Monkeys, newest first; on a tie, designs before monkeys, each in its own list's order. */
export function newsFeedItems(
  products: readonly SimpleProduct[] = getAllProducts(),
  monkeys: readonly ChaosMonkey[] = getChaosMonkeys()
): NewsFeedItem[] {
  return [...products.map(productItem), ...monkeys.map(monkeyItem)]
    .filter((item) => !Number.isNaN(item.date.getTime()))
    .sort((a, b) => b.date.getTime() - a.date.getTime())
    .slice(0, NEWS_FEED_MAX_ITEMS);
}

/** Characters XML 1.0 forbids anywhere (control characters but tab, newline and return). */
// eslint-disable-next-line no-control-regex
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/** Text made safe for an XML element or a double-quoted attribute. */
export function escapeXml(value: string): string {
  return value
    .replace(NOT_XML, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const tag = (name: string, value: string) => `<${name}>${escapeXml(value)}</${name}>`;

function itemXml(item: NewsFeedItem): string {
  const lines = [
    tag("title", item.title),
    tag("link", item.link),
    tag("description", item.description),
    `<guid isPermaLink="${item.guidIsPermaLink}">${escapeXml(item.guid)}</guid>`,
    tag("pubDate", item.date.toUTCString()),
    tag("category", item.category),
    ...(item.image
      ? [
          `<media:content url="${escapeXml(item.image.url)}" type="${escapeXml(item.image.type)}" medium="image" width="${item.image.width}" height="${item.image.height}"/>`,
        ]
      : []),
  ];
  return `<item>\n${lines.map((line) => `  ${line}`).join("\n")}\n</item>`;
}

/** The whole feed as RSS 2.0. Its build date is its newest item's, so it changes only when an item does. */
export function buildNewsFeedXml(items: readonly NewsFeedItem[] = newsFeedItems()): string {
  const listed = items.slice(0, NEWS_FEED_MAX_ITEMS);
  const newest = listed.reduce<Date | undefined>((latest, item) => (!latest || item.date > latest ? item.date : latest), undefined);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">',
    "<channel>",
    tag("title", NEWS_FEED_TITLE),
    tag("link", SITE_URL),
    tag("description", "The newest A-OK designs and Chaos Monkeys apes from a-ok.ai, newest first."),
    tag("language", "en-us"),
    `<atom:link href="${escapeXml(`${SITE_URL}${NEWS_FEED_PATH}`)}" rel="self" type="application/rss+xml"/>`,
    ...(newest ? [tag("lastBuildDate", newest.toUTCString())] : []),
    ...listed.map(itemXml),
    "</channel>",
    "</rss>",
    "",
  ].join("\n");
}
