/*
 * Reads the card tags of a running copy of the shop, as X and other sites do when a link is
 * shared, and loads each card's picture.
 *
 *   npm run build && npm start             then, in another terminal:
 *   npm run check:share-cards              checks http://localhost:3000
 *   npm run check:share-cards -- <base>    checks another copy, e.g. a preview or https://a-ok.ai
 *
 * Checks every launch link (scripts/launch-links.ts) and every product page. Picture addresses
 * in the tags point at a-ok.ai; when checking another copy, they are fetched from that copy,
 * since new pictures aren't on a-ok.ai until it is deployed.
 */
import { pathToFileURL } from "node:url";
import { getAllProducts } from "@/app/lib/catalog";
import { shipsNothing } from "@/app/lib/shipping";
import { SITE_URL } from "@/app/lib/site";
import { LAUNCH_LINKS, pathOf } from "@/scripts/launch-links";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/+$/, "");

/** The content of each <meta property|name="..." content="..."> tag, by name (first wins). */
function metaTags(html: string): Map<string, string> {
  const tags = new Map<string, string>();
  for (const [tag] of Array.from(html.matchAll(/<meta\s[^>]*>/gi))) {
    const name = tag.match(/\s(?:property|name)="([^"]+)"/i)?.[1];
    const content = tag.match(/\scontent="([^"]*)"/i)?.[1];
    if (name && content !== undefined && !tags.has(name)) tags.set(name, decode(content));
  }
  return tags;
}

const decode = (text: string) =>
  text.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

/** Width and height from a PNG, JPEG or WebP picture's header. */
function imageSize(b: Buffer): { width: number; height: number } | null {
  if (b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i < b.length; ) {
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 12, 16) === "VP8X") {
    return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
  }
  return null;
}

/** A schema.org value that may be given as one entry or as a list of them. */
const asList = <T>(value: T | T[] | undefined | null): T[] => (value == null ? [] : Array.isArray(value) ? value : [value]);

type ShippingEntry = {
  shippingRate?: { value?: string | number; currency?: string };
  shippingDestination?: { addressCountry?: string } | { addressCountry?: string }[];
};

/**
 * Reads a product page's schema.org Product data: its price, and each shipping entry's countries
 * and rate. Shipping may be one entry or a list (one per country, plus express); each must name
 * where it goes and what it costs. A download (shipsNothing, such as the Desk Kit) has a price and
 * no shipping entry at all, so pass `download` for one: it reads as a download, and any shipping
 * entry on it is reported.
 */
export function productSearchData(html: string, { download = false }: { download?: boolean } = {}): { price?: string; problems: string[] } {
  const blocks = Array.from(html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g), (m) => m[1]);
  // One Product, or a ProductGroup whose variants each carry an offer (buildProductJsonLd): read its first.
  const product = blocks.map((text) => JSON.parse(text)).find((data) => ["Product", "ProductGroup"].includes(data?.["@type"]));
  const offer = product?.["@type"] === "ProductGroup" ? product.hasVariant?.[0]?.offers : product?.offers;
  const shipping = asList<ShippingEntry>(offer?.shippingDetails);
  if (download && offer?.price) {
    const problems = shipping.length === 0 ? [] : ["a download's search data names shipping"];
    return { price: `${offer.price} ${offer.priceCurrency}, a download`, problems };
  }
  if (!offer?.price || shipping.length === 0) return { problems: ["no product search data with price and shipping"] };
  const problems: string[] = [];
  const ships = shipping.map((entry, i) => {
    const countries = asList(entry.shippingDestination).map((d) => d.addressCountry).filter(Boolean);
    const rate = entry.shippingRate?.value;
    if (countries.length === 0) problems.push(`shipping entry ${i + 1} names no country`);
    if (rate === undefined || rate === "") problems.push(`shipping entry ${i + 1} has no rate`);
    return `${countries.join("+") || "?"} for ${rate ?? "?"}`;
  });
  return { price: `${offer.price} ${offer.priceCurrency}, ships ${ships.join(", ")}`, problems };
}

type Result = { link: string; problems: string[]; title?: string; description?: string; image?: string; size?: string; kb?: number; price?: string };

async function check(link: string): Promise<Result> {
  const problems: string[] = [];
  // X's crawler names itself Twitterbot; some sites answer it differently, so ask as it does.
  const response = await fetch(`${base}${link}`, { headers: { "User-Agent": "Twitterbot/1.0" }, redirect: "follow" });
  if (!response.ok) return { link, problems: [`page answered ${response.status}`] };
  const html = await response.text();
  const tags = metaTags(html);
  const need = ["og:title", "og:description", "og:url", "og:image", "og:image:width", "og:image:height", "twitter:card", "twitter:image"];
  for (const name of need) if (!tags.get(name)) problems.push(`no ${name}`);
  if (tags.get("twitter:card") !== "summary_large_image") problems.push(`twitter:card is ${tags.get("twitter:card")}`);
  // The home page's address may come with or without its trailing slash; both are the same page.
  const ownUrl = `${SITE_URL}${pathOf(link)}`.replace(/\/$/, "");
  if (tags.get("og:url")?.replace(/\/$/, "") !== ownUrl) problems.push(`og:url is ${tags.get("og:url")}`);
  const image = tags.get("og:image") ?? "";
  if (!/^https:\/\//.test(image)) problems.push(`picture address is not a full https address: ${image}`);
  if (tags.get("twitter:image") !== image) problems.push("twitter:image differs from og:image");

  const result: Result = { link, problems, title: tags.get("og:title"), description: tags.get("og:description"), image };
  if (pathOf(link).startsWith("/products/")) {
    const product = getAllProducts().find((p) => `/products/${p.handle}` === pathOf(link));
    const search = productSearchData(html, { download: product ? shipsNothing(product) : false });
    problems.push(...search.problems);
    result.price = search.price;
  }

  if (image) {
    const fetchFrom = base === SITE_URL ? image : image.replace(SITE_URL, base);
    const picture = await fetch(fetchFrom).catch((error: Error) => error);
    if (picture instanceof Error) {
      problems.push(`picture didn't load: ${picture.cause instanceof Error ? picture.cause.message : picture.message}`);
      return result;
    }
    const type = picture.headers.get("content-type") ?? "";
    if (!picture.ok || !type.startsWith("image/")) problems.push(`picture answered ${picture.status} ${type}`);
    else {
      const bytes = Buffer.from(await picture.arrayBuffer());
      const size = imageSize(bytes);
      result.kb = Math.round(bytes.length / 1024);
      result.size = size ? `${size.width}×${size.height}` : "unknown";
      if (!size || String(size.width) !== tags.get("og:image:width") || String(size.height) !== tags.get("og:image:height")) {
        problems.push(`picture is ${result.size}, tags say ${tags.get("og:image:width")}×${tags.get("og:image:height")}`);
      }
      if (bytes.length > 5 * 1024 * 1024) problems.push("picture is over X's 5 MB limit");
    }
  }
  return result;
}

async function main() {
  const productLinks = getAllProducts().map((product) => `/products/${product.handle}`);
  const links = Array.from(new Set([...LAUNCH_LINKS, ...productLinks]));
  const results: Result[] = [];
  for (const link of links) results.push(await check(link));
  for (const r of results) {
    const mark = r.problems.length === 0 ? "ok  " : "FAIL";
    console.log(`${mark} ${r.link}\n     ${r.title ?? ""}\n     ${r.image ?? ""} ${r.size ?? ""} ${r.kb ?? ""} KB${r.price ? `\n     ${r.price}` : ""}`);
    for (const problem of r.problems) console.log(`     - ${problem}`);
  }
  const failed = results.filter((r) => r.problems.length > 0).length;
  console.log(`\n${results.length - failed} of ${results.length} links unfold into a card with a picture that loads (${base}).`);
  process.exit(failed > 0 ? 1 : 0);
}

// Runs only when started as a script, so tests can import productSearchData.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
