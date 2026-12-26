import { getAllProducts, getFeaturedProducts, getProductByHandle, getProductsByCategory, isShopOnlyDownload, type SimpleProduct } from "@/app/lib/catalog";
import { formatDropDate, getChaosMonkeys, getLatestDrop, type ChaosMonkey } from "@/app/lib/chaos-monkeys";
import { absoluteUrl, SITE_URL } from "@/app/lib/site";
import { BUILDERS_PAGE_URL, testItem } from "@/app/lib/agent-builders-page";
import { noReturnsPolicyJsonLd } from "@/app/lib/site-jsonld";
import { AI_PHOTO_RULE, aiPhotoCaption } from "@/app/lib/ai-photo";
import { EXPRESS_COUNTRY, EXPRESS_SHIPPING_CENTS, FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, SHIPPING_COUNTRIES, shipsNothing } from "@/app/lib/shipping";
import { CLOTHING_SIZES, isClothing, showsOneSize, sizesInColor, sizesOnSale } from "@/app/lib/sizes";
import { canadaSizesNote, inWords, isUsOnly, sizesShortOfCanada, usOnlyPlace } from "@/app/lib/us-only";
import { agentSetLine } from "@/app/lib/sets-server";
import { withSourceTag } from "@/app/lib/source-tag";
import {
  deliveryTime,
  deliveryTimeJsonLd,
  europeAlsoLines,
  expressCostLine,
  expressDeliveryTime,
  expressDeliveryTimeJsonLd,
  expressFor,
} from "@/app/lib/delivery-time";
import { fairMakersWords, isFairMade } from "@/app/lib/fair-made";
import { formatCents } from "@/app/lib/free-shipping";
import { googleFeedItems, type GoogleFeedItem } from "@/app/lib/google-feed";
import {
  EUROPE,
  europeCountriesFor,
  europeNames,
  europeShippingCents,
  europeShippingWords,
  openEuropeCountries,
  type EuropeCountry,
} from "@/app/lib/europe";

/*
 * Plain-text versions of the shop for AI agents: /llms.txt, the markdown pages
 * (/index.md, /products/<handle>.md, /chaos-monkeys.md) and the structured data on product
 * pages. Everything is built from the catalog and the Chaos Monkeys manifest, so it stays
 * in step with the site. Like the shop pages, it never lists agent-only items.
 *
 * /llms.txt offers only fair-made products (isFairMade in app/lib/fair-made.ts), as the topic
 * pages do: the owner's rule is no merchandise from sweatshops. The others stay on sale, with
 * their own pages, but the map that sends agents shopping doesn't list them.
 */

const CATEGORIES = [
  { id: "t-shirts", label: "Tees" },
  { id: "hoodies", label: "Hoodies & sweatshirts" },
  { id: "hats", label: "Hats" },
] as const;

/**
 * Headers for the plain-text copies for AI agents (llms.txt and the .md pages). Agents still read
 * them, but search engines don't list them: a shopper who lands on one can't buy, and Bing ranked a
 * product's .md copy above its real page. Links in them are still followed to the real pages.
 */
export const MARKDOWN_HEADERS = { "Content-Type": "text/markdown; charset=utf-8", "X-Robots-Tag": "noindex" };

/** Keeps catalog text from breaking markdown link labels. */
const label = (text: string) => text.replace(/([[\]\\])/g, "\\$1");
const money = (amount: number, currency: string) =>
  `${currency === "USD" ? "$" : ""}${amount.toFixed(2)}${currency === "USD" ? "" : ` ${currency}`}`;

export const productUrl = (handle: string) => `${SITE_URL}/products/${handle}`;
export const productMarkdownUrl = (handle: string) => `${productUrl(handle)}.md`;

function variantFacts(product: SimpleProduct) {
  return product.variants.edges.map(({ node }) => {
    const option = (name: string) => node.selectedOptions?.find((o) => o.name.toLowerCase() === name)?.value;
    return { id: node.id, color: option("color"), size: option("size"), available: node.availableForSale };
  });
}

/** True when each color on sale comes in every one of the sizes in `sizes`. */
function everyColorHasEvery(product: SimpleProduct, colors: readonly string[], sizes: readonly string[]): boolean {
  const variants = variantFacts(product);
  return colors.every((color) => sizesInColor(sizes, variants, color).length === sizes.length);
}

/**
 * The facts a shopper picks from: price, sellable colors and sizes. `sizes` are those sold in any
 * color and `sizesByColor` each color's own, by the rule of the product page and every checkout
 * (sizes.ts, sizesInColor), so these pages never offer a size checkout refuses.
 */
export function describeProduct(product: SimpleProduct) {
  const variants = variantFacts(product);
  const colorOption = product.options?.find((o) => o.name.toLowerCase() === "color")?.values ?? [];
  const category = CATEGORIES.find((c) => getProductsByCategory(c.id).some((p) => p.id === product.id));
  const colors = colorOption.filter((color) => variants.some((v) => v.color === color && v.available));
  const sizes = sizesOnSale(product);
  return {
    price: Number(product.priceRange.minVariantPrice.amount),
    currency: product.priceRange.minVariantPrice.currencyCode,
    category: category?.label ?? product.productType,
    colors,
    sizes,
    sizesByColor: Object.fromEntries(colors.map((color) => [color, sizesInColor(sizes, variants, color)])) as Record<string, string[]>,
    variants,
    images: product.images.edges.map(({ node }) => ({ ...node, url: absoluteUrl(node.url) })),
  };
}

function productLine(product: SimpleProduct) {
  const { price, currency, colors } = describeProduct(product);
  const facts = [money(price, currency), colors.length > 0 ? `${colors.length} color${colors.length > 1 ? "s" : ""}` : null];
  return `- [${label(product.title)}](${productMarkdownUrl(product.handle)}): ${facts.filter(Boolean).join(", ")}`;
}

/** The sizes a product sells, as checkout takes them: "sizes S, M, L, XL, 2XL", "one size", or null. */
function sizesWords(product: SimpleProduct, colors: readonly string[], sizes: readonly string[]): string | null {
  if (sizes.length > 0) {
    const gaps = everyColorHasEvery(product, colors, sizes) ? "" : " (not every color in every size)";
    return `sizes ${sizes.join(", ")}${gaps}`;
  }
  return showsOneSize(product, product.variants.edges.map(({ node }) => node)) ? "one size" : null;
}

/** "ships to the US only", "Natural ships to the US only", or null when every color goes to the US and Canada. */
function usOnlyWords(handle: string, colors: readonly string[]): string | null {
  const usOnly = colors.filter((color) => isUsOnly(handle, color));
  if (colors.length === 0 ? isUsOnly(handle) : usOnly.length === colors.length) return `ships to ${usOnlyPlace()}`;
  if (usOnly.length === 0) return null;
  return `${usOnly.join(" and ")} ${usOnly.length === 1 ? "ships" : "ship"} to ${usOnlyPlace()}`;
}

/** A product's handle and the sizes on sale in each color, as the Canada rule reads them (app/lib/us-only.ts). */
const soldSizes = (product: SimpleProduct) => ({ handle: product.handle, sizesByColor: describeProduct(product).sizesByColor });

/**
 * Which sizes reach Canada in some colors only, for everything on sale, as a sentence with a space before it:
 * " Size XS ships to Canada in Black only." or "". The assistants' pages and the shop's own pages both say it.
 */
export function canadaSizesSentence(): string {
  const note = canadaSizesNote(getAllProducts().map(soldSizes));
  return note && ` ${note}`;
}

/**
 * One product in /llms.txt: its markdown page, price, colors, the sizes on sale (sizesOnSale, as
 * checkout sells them), any color that ships to the US only, and its web page.
 */
function llmsProductLine(product: SimpleProduct) {
  const { price, currency, colors, sizes } = describeProduct(product);
  const facts = [
    money(price, currency),
    colors.length > 0 ? `${colors.length} color${colors.length > 1 ? "s" : ""}` : null,
    sizesWords(product, colors, sizes),
    usOnlyWords(product.handle, colors),
    `web page ${productUrl(product.handle)}`,
  ];
  return `- [${label(product.title)}](${productMarkdownUrl(product.handle)}): ${facts.filter(Boolean).join("; ")}`;
}

/** The products /llms.txt offers: fair-made (the owner's no-sweatshop rule), with at least one variant on sale. */
function llmsProducts(products: readonly SimpleProduct[]): SimpleProduct[] {
  return products.filter(
    (product) => isFairMade(product) && product.variants.edges.some(({ node }) => node.availableForSale)
  );
}

/**
 * Delivery, shipping and returns in /llms.txt, in the same sentences the shipping page, the gift guide
 * and the Terms use (app/lib/delivery-time.ts), so the agents' summary never promises something else.
 * Then what sets take off, which the machine-payment purchase doesn't (it charges the listed prices).
 */
function llmsDeliveryLines(): string[] {
  const sets = agentSetLine();
  return [
    deliveryTime(),
    `Shipping is free from ${formatCents(FREE_SHIPPING_THRESHOLD_CENTS)}, and ${formatCents(FLAT_SHIPPING_CENTS)} below that.`,
    `${expressCostLine()} ${expressDeliveryTime()}`,
    sets && `${sets} That is in the shop's cart and the ACP checkout; the machine-payment purchase charges every item's full price.`,
    europeAlsoLines(),
  ].filter((line): line is string => Boolean(line));
}

const HOW_AGENTS_CAN_SHOP = `## For AI agents

- **Markdown pages.** The home page, the Chaos Monkeys page and the page of every product sold through the cart have a markdown version: add \`.md\` to the address (for example ${SITE_URL}/index.md). Items sold to agents only, such as the $0.50 sticker, have none: they are bought only through the machine-payment purchase, and ${SITE_URL}/api/mpp/products lists them.
- **Pictures.** ${AI_PHOTO_RULE}
- **In the browser (WebMCP).** In a browser that supports WebMCP, every page offers tools: \`search_products\`, \`get_product\`, \`add_to_cart\`, \`view_cart\`, \`update_cart_item\`, \`begin_checkout\`, \`list_chaos_monkeys\`, \`request_print\` and \`open_page\`. Tees and hoodies need a size; ask the shopper rather than guessing. \`begin_checkout\` opens Stripe's checkout page, where the shopper enters shipping and payment.
- **Testing an agent?** Use the dry run: \`begin_checkout\` with \`{"dry_run":true}\`, or \`"dry_run":true\` in the body of the ACP checkout or of the machine-payment purchase (POST ${SITE_URL}/api/mpp/purchase, products at ${SITE_URL}/api/mpp/products). It returns the price, shipping and the countries we ship to, and opens no checkout and charges nothing. On the machine-payment purchase it also checks a payment credential's form without using it. Send \`dry_run\` once, under that name: there, other test-flag names (\`dryrun\`, \`test_mode\`, \`sandbox\`...) and repeated values are refused before any charge, never ignored. Both the machine-payment purchase and the ACP checkout refuse any field they don't read, naming it, rather than ignoring it. We ship to the US and Canada only.
- **Product data.** [Product feed (JSON)](${SITE_URL}/api/feed/products.json), [ChatGPT shopping feed (JSONL)](${SITE_URL}/api/feed/chatgpt.jsonl), [checkout manifest](${SITE_URL}/.well-known/acp.json).
- **API descriptions (OpenAPI).** [Machine-payment purchase](${SITE_URL}/openapi.json): POST ${SITE_URL}/api/mpp/purchase, paid by the Machine Payments Protocol with a Stripe shared payment token (no crypto). [ACP checkout](${SITE_URL}/.well-known/openapi.json), the shop's own draft and not the published Agentic Commerce Protocol flow: ${SITE_URL}/api/acp/catalog and ${SITE_URL}/api/acp/checkout, which open a Stripe checkout page for the shopper.`;

/**
 * The agents' section, with one more line while a European country is open (app/lib/europe.ts);
 * while none is, exactly HOW_AGENTS_CAN_SHOP.
 */
function howAgentsCanShop(open: readonly EuropeCountry[] = openEuropeCountries()): string {
  if (open.length === 0) return HOW_AGENTS_CAN_SHOP;
  const example = open[0];
  const rates = open.map((country) => `${EUROPE[country].name} ${europeShippingWords(country)}`).join("; ");
  const section = HOW_AGENTS_CAN_SHOP.replace(
    "We ship to the US and Canada only.",
    `We ship to the US and Canada, and most tees and hoodies to ${europeNames(open)}.`
  );
  return `${section}
- **Shipping to ${europeNames(open)}.** Each product's page says which colors go there. Add \`"ship_to":"${example}"\` (the country's two-letter code) to the ACP checkout body or to \`begin_checkout\`: that checkout takes addresses in that country only, at its own shipping (${rates}). A cart holding anything that can't go there is refused with the reason.`;
}

/** "orders ship to the US and Canada", and the open European countries (app/lib/europe.ts). */
function ordersShipTo(open: readonly EuropeCountry[] = openEuropeCountries()): string {
  return open.length === 0
    ? "orders ship to the US and Canada"
    : `orders ship to the US and Canada, and most tees and hoodies to ${europeNames(open)} too`;
}

/**
 * The sizes line for every tee and hoodie listed: "in sizes XS, S, M, L, XL, 2XL" while each sells all
 * of them; else the full list, and that some items start or stop at another size, as each page says.
 */
function clothingSizesWords(): string {
  const all = `in sizes ${CLOTHING_SIZES.join(", ")}`;
  const runs = getAllProducts()
    .filter((product) => isClothing(product.productType, product.tags) && isFairMade(product))
    .map((product) => sizesOnSale(product))
    .filter((sizes) => sizes.length < CLOTHING_SIZES.length);
  if (runs.length === 0) return all;
  // When every shorter item sells one unbroken run to the largest size, from the same start, say so.
  const start = runs[0][0];
  const fromStart = CLOTHING_SIZES.slice(CLOTHING_SIZES.indexOf(start)).join();
  const some = runs.every((sizes) => sizes.join() === fromStart) ? `some start at ${start}` : "some come in fewer";
  return `${all} (${some}: each item's page lists its own sizes)`;
}

/** /llms.txt: what the shop is, and where everything is. */
export function buildLlmsTxt(): string {
  const listed = CATEGORIES.map((category) => ({ category, products: llmsProducts(getProductsByCategory(category.id)) }));
  const sections = listed
    .filter(({ products }) => products.length > 0)
    .map(({ category, products }) => `## ${category.label}\n\n${products.map(llmsProductLine).join("\n")}`);
  const makers = fairMakersWords(listed.flatMap(({ products }) => products));

  return `# A-OK

> A-OK (Apes On Keys) sells nerd streetwear "for the confidently incorrect": print-on-demand tees and hoodies, plus Chaos Monkeys, a series of AI-made ape posters, each dated, that shoppers can ask us to print. Prices are in US dollars, checkout runs on Stripe, and ${ordersShipTo()}.

Every tee and hoodie is printed when it's ordered, ${clothingSizesWords()}, in the colors listed on its page.${canadaSizesSentence()} Because each item is made to order and we hold no stock, there are no returns or exchanges; an item that arrives damaged, misprinted or wrong is refunded when the buyer emails a photo of it.

${makers ? `Every product listed here is printed or embroidered on a garment from a maker on an independent labour group's list: ${makers}.\n\n` : ""}${llmsDeliveryLines().join("\n\n")}

${howAgentsCanShop()}

## Pages

- [Home](${SITE_URL}/index.md): what A-OK is, featured products and the latest Chaos Monkeys
- [Chaos Monkeys](${SITE_URL}/chaos-monkeys.md): every monkey so far, newest first
- [Shop](${SITE_URL}/products): every product
- [Buying for a person](${SITE_URL}/agents.md): a short guide for an agent shopping on someone's behalf, from choosing to checkout
- [For people building agents](${BUILDERS_PAGE_URL}): how the shop takes agent orders, its addresses, and the $0.50 sticker as a real test purchase
- [Shipping](${SITE_URL}/shipping): costs, delivery times and where we ship
- [Press](${SITE_URL}/press): about Apes On Keys, photos and facts

## Catalog feeds

Each lists the products above as JSON, with only the sizes checkout sells.

- [Catalog](${SITE_URL}/api/catalog): every product; add \`?category=t-shirts\`, \`hoodies\` or \`hats\` for one category
- [Hosted checkout catalog](${SITE_URL}/api/acp/catalog): for the ACP checkout (${SITE_URL}/api/acp/checkout)
- [Machine Payments Protocol catalog](${SITE_URL}/api/mpp/catalog): for Machine Payments Protocol purchases (${SITE_URL}/api/mpp/purchase); it also lists items sold to agents only
- [ChatGPT shopping feed](${SITE_URL}/api/feed/chatgpt.jsonl): OpenAI's product feed format as JSON Lines, one line per color and size on sale, for US shoppers

${sections.join("\n\n")}

## Optional

- [Returns policy](${SITE_URL}/returns)
- [Terms](${SITE_URL}/terms)
- [Privacy](${SITE_URL}/privacy)
- [The game](${SITE_URL}/game): a retro maze chase (dodge the apes, grab the UBI credits); winners get a discount code
- [Art archive](${SITE_URL}/gallery)
`;
}

/**
 * The visit tag on the terminal catalog's links, so an order that started from `curl -L a-ok.ai` shows
 * `terminal` as its source in Stripe. Not one of the shop's own page tags (IN_SHOP_SOURCE_TAGS): like a
 * post's tag, it comes from outside the site.
 */
export const TERMINAL_SOURCE_TAG = "terminal";

/** Headers for the terminal catalog: plain text, not listed by search engines, never cached (middleware.ts). */
export const TERMINAL_HEADERS = {
  "Content-Type": "text/plain; charset=utf-8",
  "X-Robots-Tag": "noindex",
  "Cache-Control": "no-store",
  Vary: "User-Agent, Accept",
};

const TERMINAL_WIDTH = 76;

/** Wraps a paragraph at TERMINAL_WIDTH, each line starting with `indent`. */
function wrapText(text: string, indent = ""): string {
  const lines: string[] = [];
  let line = indent;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line.trim() && `${line} ${word}`.length > TERMINAL_WIDTH) {
      lines.push(line);
      line = indent + word;
    } else {
      line = line.trim() ? `${line} ${word}` : indent + word;
    }
  }
  if (line.trim()) lines.push(line);
  return lines.join("\n");
}

/** "XS-2XL" for an unbroken run of clothing sizes, else the list; "one size", or "" when none applies. */
function terminalSizes(product: SimpleProduct, sizes: readonly string[]): string {
  if (sizes.length === 0) return showsOneSize(product, product.variants.edges.map(({ node }) => node)) ? "one size" : "";
  const start = CLOTHING_SIZES.indexOf(sizes[0] as (typeof CLOTHING_SIZES)[number]);
  const unbroken = start >= 0 && sizes.every((size, i) => CLOTHING_SIZES[start + i] === size);
  return unbroken && sizes.length > 1 ? `${sizes[0]}-${sizes[sizes.length - 1]}` : sizes.join(", ");
}

/**
 * One product in the terminal catalog: name, price and the sizes on sale in any color (sizesOnSale, as
 * checkout sells them), its page with the terminal tag, and a note when a color ships to the US only.
 */
function terminalProductLines(product: SimpleProduct): string {
  const { price, currency, colors, sizes } = describeProduct(product);
  const head = `  ${product.title.padEnd(52)} ${money(price, currency).padStart(7)}`;
  const sizeWords = terminalSizes(product, sizes);
  const usOnly = usOnlyWords(product.handle, colors);
  return [
    sizeWords ? `${head}  ${sizeWords}` : head,
    `    ${withSourceTag(productUrl(product.handle), TERMINAL_SOURCE_TAG)}`,
    ...(usOnly ? [wrapText(`${usOnly[0].toUpperCase()}${usOnly.slice(1)}.`, "    ")] : []),
  ].join("\n");
}

/**
 * The home page for terminals (`curl -L a-ok.ai`, served at /catalog.txt; middleware.ts sends curl, Wget,
 * HTTPie and xh there from /): every product /llms.txt lists, with price, sizes and its page, then the
 * agent-only sticker that the agent builders' page offers as a test purchase.
 */
export function buildTerminalCatalog(): string {
  const sections = CATEGORIES.map((category) => ({ category, products: llmsProducts(getProductsByCategory(category.id)) }))
    .filter(({ products }) => products.length > 0)
    .map(({ category, products }) => `${category.label.toUpperCase()}\n\n${products.map(terminalProductLines).join("\n\n")}`);
  const shipping = `Shipping is free from ${formatCents(FREE_SHIPPING_THRESHOLD_CENTS)}, and ${formatCents(FLAT_SHIPPING_CENTS)} below that.`;
  const sets = agentSetLine();

  return `A-OK (Apes On Keys)
Clothes for humans who make things with machines.
For the confidently incorrect. The creatively misaligned.

${wrapText(`Plain text, since you came by terminal. Prices are in US dollars. Everything is printed when you order, and ${ordersShipTo()}.${canadaSizesSentence()} ${shipping} ${sets ? `${sets} ` : ""}Because each item is made to order, there are no returns or exchanges; an item that arrives damaged, misprinted or wrong is refunded when you email a photo of it. Sizes are those on sale in any color; some colors lack one, as each page shows.`)}

${sections.join("\n\n")}

BUILDING AN AI SHOPPING AGENT?

${wrapText(`A ${testItem().price} sticker is sold to agents only, as a real test purchase through a 402 machine payment. The requests, and a dry run that charges nothing: ${BUILDERS_PAGE_URL}`, "  ")}

Photos and checkout: ${SITE_URL}/ in a browser.
${wrapText(`Some product pictures there are AI-made; the product's page says "${aiPhotoCaption({ altText: "Tee, on its own" })}" under those.`)}
For AI agents: ${SITE_URL}/llms.txt
`;
}

function monkeyBlock(monkey: ChaosMonkey) {
  return `### #${monkey.id}: ${monkey.title}

${formatDropDate(monkey.date)}. "${monkey.slogan}"

${monkey.joke}

![${label(monkey.alt)}](${absoluteUrl(monkey.image)})

Page: ${SITE_URL}/chaos-monkeys#n${monkey.id}`;
}

/** /index.md: the home page. */
export function buildHomeMarkdown(): string {
  const featured = getFeaturedProducts();
  const latest = getLatestDrop();
  return `# A-OK: Good taste.

For the confidently incorrect. The creatively misaligned.

Apes On Keys makes clothes for humans who make things with machines. Bring your strange ideas. Keep the interesting mistakes.

Web page: ${SITE_URL}/

## Featured

${featured.map(productLine).join("\n")}

All products: ${SITE_URL}/llms.txt

## Latest Chaos Monkeys${latest[0] ? ` (${formatDropDate(latest[0].date)})` : ""}

The newest apes in Chaos Monkeys, a series of AI-made ape posters. Shoppers can ask us to print one as a tee.

${latest.map(monkeyBlock).join("\n\n")}

All of them: ${SITE_URL}/chaos-monkeys.md

${howAgentsCanShop()}
`;
}

/** /chaos-monkeys.md: every monkey, newest first. */
export function buildChaosMonkeysMarkdown(): string {
  const monkeys = getChaosMonkeys();
  return `# Chaos Monkeys

A series of AI-made ape posters from A-OK, each with the date it was published. ${monkeys.length} so far, newest first. Shoppers can ask us to print any of them as a tee with the "Print this" button on the page, or the \`request_print\` tool in a WebMCP browser.

Web page: ${SITE_URL}/chaos-monkeys

${monkeys.map(monkeyBlock).join("\n\n")}
`;
}

/**
 * Where a product ships, by the US-only rule (app/lib/us-only.ts) that every checkout applies,
 * naming the colors that go to the US only, and any size that reaches Canada in fewer colors than
 * the others (XS), so an agent can pick one that reaches the buyer.
 */
function shipsToLine(product: SimpleProduct, colors: readonly string[]): string {
  const { handle } = product;
  const usOnly = colors.filter((color) => isUsOnly(handle, color));
  const why = "we can't yet promise delivery to Canada within two weeks";
  if (colors.length === 0 ? isUsOnly(handle) : usOnly.length === colors.length) {
    return `- Ships to: ${usOnlyPlace()}${colors.length > 1 ? ", in every color" : ""} (${why})`;
  }
  const sizes = inWords(sizesShortOfCanada([soldSizes(product)]));
  if (usOnly.length === 0) {
    return `- Ships to: the US and Canada${colors.length > 1 ? ", in every color" : ""}${sizes ? `, except that ${sizes}` : ""}`;
  }
  return `- Ships to: the US and Canada, but ${inWords(usOnly)} ${usOnly.length === 1 ? "ships" : "ship"} to ${usOnlyPlace()}, and so does any cart holding ${usOnly.length === 1 ? "it" : "one"} (${why})${sizes ? `; ${sizes}` : ""}`;
}

/**
 * The European countries a product goes to, while any is open (app/lib/europe.ts): one line each,
 * naming the colors when not every one goes, the shipping charge and the delivery time. Nothing while
 * every country is closed, or for a product that can't go to any open one.
 */
function europeLines(handle: string, colors: readonly string[]): string[] {
  const open = openEuropeCountries();
  return open.flatMap((country) => {
    const going = colors.filter((color) => europeCountriesFor(handle, color, [country]).length > 0);
    if (going.length === 0) return [];
    const which =
      going.length === colors.length
        ? colors.length > 1
          ? ", in every color"
          : ""
        : `, in ${going.length === 1 ? going[0] : `${going.slice(0, -1).join(", ")} and ${going[going.length - 1]}`} only`;
    return [
      `- Also ships to ${EUROPE[country].name}${which}: send \`"ship_to":"${country}"\` at checkout. Shipping ${europeShippingWords(country)}. ${deliveryTime(undefined, [country])}`,
    ];
  });
}

/**
 * The visit tag for sales an agent makes from these guides: the same as the "Send your agent" page's
 * (AGENTS_SOURCE_TAG in app/lib/agents-page.ts, which imports this file; a test keeps the two equal).
 */
const AGENT_SOURCE_TAG = "agents";

/** /products/<handle>.md: one product. Returns null for unknown or agent-only products. */
export function buildProductMarkdown(handle: string): string | null {
  const product = getProductByHandle(handle);
  if (!product || !getAllProducts().some((p) => p.id === product.id)) return null;
  if (isShopOnlyDownload(product.handle)) return buildDownloadMarkdown(product);
  const { price, currency, category, colors, sizes, sizesByColor, variants, images } = describeProduct(product);
  // Colors that lack a size the product is otherwise sold in (White XS while Printful is out of it).
  const shortColors = colors.filter((color) => sizesByColor[color].length < sizes.length);
  const rows = variantRows(variants, colors);
  // Sizes the Variants table lists that no color sells, by sizesOnSale: XS on the Day 2 Monkey hoodie.
  const unsold = Array.from(new Set(rows.flatMap((v) => v.size ?? []))).filter((size) => !sizes.includes(size));

  const facts = [
    `- Price: ${money(price, currency)}`,
    `- Category: ${category}`,
    colors.length > 0 ? `- Colors: ${colors.join(", ")}` : null,
    sizes.length > 0
      ? `- Sizes: ${sizes.join(", ")} (${
          !everyColorHasEvery(product, colors, sizes)
            ? "printed to order; the Variants table below shows which sizes each color comes in"
            : unsold.length > 0
              ? `printed to order; ${inWords(unsold)} ${unsold.length === 1 ? "is" : "are"} not available`
              : "printed to order, so every size is available"
        })`
      : null,
    ...shortColors.map((color) => {
      const missing = sizes.filter((size) => !sizesByColor[color].includes(size));
      return `- ${color} comes in ${sizesByColor[color].join(", ")} only (${missing.join(", ")} not available in ${color} right now)`;
    }),
    `- Web page: ${productUrl(product.handle)}`,
    shipsToLine(product, colors),
    ...europeLines(product.handle, colors),
  ].filter(Boolean);

  const taggedUrl = withSourceTag(productUrl(product.handle), AGENT_SOURCE_TAG);
  const toolExample = JSON.stringify({
    handle: product.handle,
    ...(colors[0] ? { color: colors[0] } : {}),
    ...(sizes.length > 0 ? { size: "<shopper's size>" } : {}),
    quantity: 1,
  });

  return `# ${product.title}

${facts.join("\n")}

${product.description.trim()}

## Photos

${images.map((image) => `![${label(image.altText || product.title)}](${image.url})${image.color ? ` (${image.color})` : ""}`).join("\n")}

## How to buy

- On the web page: open ${taggedUrl} (the tag in the address tells us an agent made the sale), pick a color${sizes.length > 0 ? " and size" : ""}, add it to the cart, open the cart and remove anything the shopper didn't choose, then check out with Stripe.
- In a WebMCP browser: open ${taggedUrl}, then \`add_to_cart\` with \`${toolExample}\`, then \`view_cart\` and remove anything the shopper didn't choose (\`update_cart_item\` with quantity 0), then \`begin_checkout\`.
- Through the [ACP checkout](${SITE_URL}/.well-known/openapi.json): POST ${SITE_URL}/api/acp/checkout with \`{"cart":{"items":[{"variantId":"<a variant ID below>"${sizes.length > 0 ? ',"size":"<shopper\'s size>"' : ""},"quantity":1}]},"metadata":{"source_tag":"${AGENT_SOURCE_TAG}"}}\`, then send the shopper to the returned \`checkout_session.url\`. Keep \`"metadata":{"source_tag":"${AGENT_SOURCE_TAG}"}\`: it tells us an agent made the sale. Add \`"dry_run":true\` to test without opening a checkout.

## Variants

| Variant ID | Color | Size | Available |
| --- | --- | --- | --- |
${rows.map((v) => `| ${v.id} | ${v.color ?? ""} | ${v.size ?? (sizes.length > 0 ? "any size listed above" : "")} | ${v.available ? "yes" : "no"} |`).join("\n")}
`;
}

/**
 * /products/<handle>.md for a download sold in the shop's own cart only (the Desk Kit): no colors, sizes,
 * shipping or variant table, and no agent checkout, since the ACP checkout and the agent payment route
 * refuse it. An agent gives the person the page; they buy it there.
 */
function buildDownloadMarkdown(product: SimpleProduct): string {
  const { price, currency, images } = describeProduct(product);
  const taggedUrl = withSourceTag(productUrl(product.handle), AGENT_SOURCE_TAG);
  return `# ${product.title}

- Price: ${money(price, currency)}
- A download: nothing is printed or shipped. Sold to buyers in the US and Canada.
- Web page: ${productUrl(product.handle)}

${product.description.trim()}

## Photos

${images.map((image) => `![${label(image.altText || product.title)}](${image.url})`).join("\n")}

## How to buy

It is sold through this website's own cart only: the ACP checkout and the agent payment route don't sell it. The person pays with Stripe, and their download link is on the page right after they pay, and in their email. A cart holds one copy: it is one file.

- On the web page: open ${taggedUrl} (the tag in the address tells us an agent made the sale), add it to the cart, open the cart and remove anything the shopper didn't choose, then check out with Stripe.
- In a WebMCP browser: open ${taggedUrl}, then \`add_to_cart\` with \`{"handle":"${product.handle}"}\`, then \`view_cart\` and remove anything the shopper didn't choose (\`update_cart_item\` with quantity 0), then \`begin_checkout\`.
`;
}

/**
 * The variants a guide's table lists: a size off sale in a color on sale stays, marked "no" (White XS);
 * a color off sale in every size (Bone on the Backprop tee) is left out, like the color list leaves it.
 */
function variantRows<V extends { color?: string }>(variants: readonly V[], colors: readonly string[]): readonly V[] {
  if (colors.length === 0) return variants;
  return variants.filter((v) => !v.color || colors.includes(v.color));
}

/**
 * The shipping options and return policy of one offer: the product's, or one colour's (colors names it alone),
 * at that offer's own price.
 */
function offerTerms(product: SimpleProduct, colors: readonly string[], priceCents: number) {
  // Canada too when any color on sale ships there (us-only.ts); the rate is the checkout's for this one item.
  const toCanada = colors.length > 0 ? colors.some((color) => !isUsOnly(product.handle, color)) : !isUsOnly(product.handle);
  const countries = SHIPPING_COUNTRIES.filter((country) => country === "US" || toCanada);
  const shippingCents = priceCents >= FREE_SHIPPING_THRESHOLD_CENTS ? 0 : FLAT_SHIPPING_CENTS;
  // One entry per country, as Google takes one delivery time per entry (app/lib/delivery-time.ts).
  const homeShipping = countries.map((country) => ({
    "@type": "OfferShippingDetails",
    shippingRate: { "@type": "MonetaryAmount", value: (shippingCents / 100).toFixed(2), currency: "USD" },
    shippingDestination: [{ "@type": "DefinedRegion", addressCountry: country }],
    deliveryTime: deliveryTimeJsonLd(country),
  }));
  // Paid express to US addresses where checkout offers it, at its price for one piece, charged even
  // where standard shipping is free.
  const expressShipping = expressFor([product.handle])
    ? [
        {
          "@type": "OfferShippingDetails",
          shippingRate: {
            "@type": "MonetaryAmount",
            value: (EXPRESS_SHIPPING_CENTS / 100).toFixed(2),
            currency: "USD",
          },
          shippingDestination: [{ "@type": "DefinedRegion", addressCountry: EXPRESS_COUNTRY }],
          deliveryTime: expressDeliveryTimeJsonLd(),
        },
      ]
    : [];
  // Each open European country some color on sale can go to (app/lib/europe.ts), at its rate for this one item.
  const europe = openEuropeCountries().filter((country) =>
    colors.some((color) => europeCountriesFor(product.handle, color, [country]).length > 0)
  );
  const europeShipping = europe.map((country) => ({
    "@type": "OfferShippingDetails",
    shippingRate: {
      "@type": "MonetaryAmount",
      value: (europeShippingCents(country, priceCents) / 100).toFixed(2),
      currency: "USD",
    },
    shippingDestination: [{ "@type": "DefinedRegion", addressCountry: country }],
    deliveryTime: deliveryTimeJsonLd(country),
  }));
  return {
    // A download (shipsNothing) has no shipping rate or delivery time to give.
    shippingDetails: shipsNothing(product) ? [] : [...homeShipping, ...expressShipping, ...europeShipping],
    // Made to order, so no returns; an item that arrives damaged, misprinted or wrong is refunded on a photo (see /returns).
    hasMerchantReturnPolicy: noReturnsPolicyJsonLd([...countries, ...europe]),
  };
}

const IN_STOCK = "https://schema.org/InStock";
const NEW_CONDITION = "https://schema.org/NewCondition";

/**
 * schema.org data for a product page, so search engines and agents read the price, stock and shipping.
 *
 * A product with items in Google's feed (app/lib/google-feed.ts) is a ProductGroup, as Google describes
 * product variants chosen on one page: one variant per feed item, with the feed's own id as its sku, the
 * feed's item_group_id as productGroupID, and the feed's link (the page with that colour and size chosen,
 * ?color=Green&size=XS) as its offer's url. Merchant Center pairs a page's variant with a feed item by
 * sku, so the shop's pages and feed items are read as the same products, not counted twice.
 * Only the feed's items are listed: a colour Google's feed leaves out (shown only in a drawn mockup) is
 * left out here too, so no variant names an id the feed doesn't have.
 *
 * A product with no feed items (a drawn-mockup-only one, or anything not apparel) stays one Product at its
 * plain address, at its lowest price.
 */
export function buildProductJsonLd(product: SimpleProduct): ProductJsonLd | ProductGroupJsonLd {
  const { price, currency, colors, images } = describeProduct(product);
  const shared = {
    name: product.title,
    description: product.description.slice(0, 5000),
    url: productUrl(product.handle),
    image: images.slice(0, 10).map((image) => image.url),
    brand: { "@type": "Brand", name: "A-OK" },
  } as const;

  const items = googleFeedItems([product]);
  if (items.length === 0) {
    const available = product.variants.edges.some(({ node }) => node.availableForSale);
    return {
      "@context": "https://schema.org",
      "@type": "Product",
      ...shared,
      ...(colors.length > 0 ? { color: colors.join(", ") } : {}),
      offers: {
        "@type": "Offer",
        url: productUrl(product.handle),
        price: price.toFixed(2),
        priceCurrency: currency,
        availability: available ? IN_STOCK : "https://schema.org/OutOfStock",
        itemCondition: NEW_CONDITION,
        ...offerTerms(product, colors, Math.round(price * 100)),
      },
    };
  }

  const priceOf = new Map(product.variants.edges.map(({ node }) => [node.id, node.price]));
  const varies = (pick: (item: GoogleFeedItem) => string | undefined) => new Set(items.map(pick)).size > 1;
  const productGroupID = items[0].itemGroupId;
  return {
    "@context": "https://schema.org",
    "@type": "ProductGroup",
    ...shared,
    productGroupID,
    variesBy: [
      ...(varies((item) => item.color) ? ["https://schema.org/color"] : []),
      ...(varies((item) => item.size) ? ["https://schema.org/size"] : []),
    ],
    hasVariant: items.map((item) => {
      // The feed only lists variants with a US dollar price, so the catalog's price is there.
      const { amount, currencyCode } = priceOf.get(item.checkout.variantId)!;
      const cents = Math.round(parseFloat(amount) * 100);
      return {
        "@type": "Product",
        sku: item.id,
        inProductGroupWithID: productGroupID,
        name: item.title,
        image: [item.imageLink, ...item.additionalImageLinks],
        ...(item.color ? { color: item.color } : {}),
        size: item.size,
        offers: {
          "@type": "Offer",
          url: item.link,
          price: (cents / 100).toFixed(2),
          priceCurrency: currencyCode,
          availability: IN_STOCK,
          itemCondition: NEW_CONDITION,
          ...offerTerms(product, item.color ? [item.color] : colors, cents),
        },
      };
    }),
  };
}

/** One offer as a product page's search data gives it. */
export type ProductOfferJsonLd = {
  "@type": "Offer";
  url: string;
  price: string;
  priceCurrency: string;
  availability: string;
  itemCondition: string;
} & ReturnType<typeof offerTerms>;

type SharedJsonLd = {
  "@context": "https://schema.org";
  name: string;
  description: string;
  url: string;
  image: string[];
  brand: { "@type": "Brand"; name: string };
};

/** A product with no colour and size items in Google's feed: one offer at its plain address. */
export type ProductJsonLd = SharedJsonLd & { "@type": "Product"; color?: string; offers: ProductOfferJsonLd };

/** One colour and size: a feed item. */
export type ProductVariantJsonLd = {
  "@type": "Product";
  sku: string;
  inProductGroupWithID: string;
  name: string;
  image: string[];
  color?: string;
  size: string;
  offers: ProductOfferJsonLd;
};

/** A product whose colours and sizes are in Google's feed, one variant per feed item. */
export type ProductGroupJsonLd = SharedJsonLd & {
  "@type": "ProductGroup";
  productGroupID: string;
  variesBy: string[];
  hasVariant: ProductVariantJsonLd[];
};

/** Every offer in a product page's search data: the product's one, or each variant's. */
export function productJsonLdOffers(data: ProductJsonLd | ProductGroupJsonLd): ProductOfferJsonLd[] {
  return data["@type"] === "Product" ? [data.offers] : data.hasVariant.map((variant) => variant.offers);
}
