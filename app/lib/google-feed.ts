import googleFeedPhotos from "@/app/data/google-feed-photos.json";
import { getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { fabricOf, type Fabric } from "@/app/lib/fabrics";
import { garmentFor, listedForAgents } from "@/app/lib/fair-made";
import { MAKERS } from "@/app/lib/product-questions";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS } from "@/app/lib/shipping";
import { absoluteUrl, SITE_URL } from "@/app/lib/site";
import { GARMENTS as GARMENT_RECORDS, type GarmentKey } from "@/app/lib/size-charts";
import { getClothingSizes, isClothing, sizesInColor } from "@/app/lib/sizes";
import { isDrawnMockup } from "@/app/lib/drawn-mockup";

/*
 * The product feed for Google Merchant Center (free listings in Google's Shopping tab), served as
 * RSS 2.0 with Google's g: namespace at /api/feed/google.xml. Linked from no page: the owner points
 * a Merchant Center account at it.
 *
 * One item per colour and size a US shopper can buy, read the way checkout reads them
 * (priceStoreCart in app/lib/store-checkout.ts): only variants on sale, only sizes in sizesInColor
 * for that colour, at the variant's own price. Off-sale colours and sizes are left out, not listed
 * as out of stock. Each item links to its product page with its colour and size chosen (?color=Green&size=XS).
 * Products are the fair-made ones (listedForAgents), as in every other feed the
 * shop serves; archived and agent-only products never reach getAllProducts. tests/google-feed.test.ts
 * prices every item through checkout.
 *
 * Photos are at least 500 px a side, as Google asks from 31 January 2027; a colour whose own photos
 * are all smaller stays out until a large enough one is in the catalog. Drawn mockups stay out of
 * Google's feed too (isDrawnMockup, below): a colour shown only in them waits for a photo the same way.
 * tests/google-feed-photos.test.ts looks at every photo the feed sends for the burned-in "DRAWN MOCKUP · NOT A
 * PHOTO" stamp, by its pixels, whatever its alt text says. A photo replaced under the same file name gets a new
 * address in the XML (googlePhotoLink, below), so Google doesn't go on showing the old picture.
 * The ChatGPT feed, built from these items, keeps them (app/lib/chatgpt-feed.ts). Descriptions leave out any
 * sentence about shipping, as Google asks; the shipping attributes below carry it instead. Google's description
 * of a tee, hoodie or sweatshirt opens with its own colour, fabric and pattern (googleDescription, below), with
 * material and pattern attributes beside it; the ChatGPT feed keeps the catalog's plain description.
 *
 * Shipping is the US rule checkout charges for one item: the flat rate below the free-shipping
 * threshold, free from it, with the threshold given too. Delivery times are left to the Merchant
 * Center account's shipping settings, since Printful's figures don't split into handling and transit.
 *
 * Every item of an AI-titled product (isAiTitled, below) carries custom_label_0 "ai-title", so a Shopping
 * campaign can be limited to them; other items carry no custom label. The ChatGPT feed doesn't take it.
 *
 * Items carry product highlights and product details (googleHighlights and googleDetails, below), which Google
 * shows on its free listing panels: its fit, how it is made, who makes the garment and which garment it is, each
 * from the shop's own records, and left out where a record doesn't say. Google asks sellers not to repeat a fact
 * across the description, highlights and details, so each fact is said once: fabric, weight, colour and pattern in
 * the description (with the material and pattern attributes), selling points in the highlights, the garment in the
 * details, and a highlight or detail the item's description already gives is left out. The ChatGPT feed doesn't
 * take them.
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
  /** The plain name with colour and size, "Hallucinated Keystrokes Tee (Black, M)": the ChatGPT feed's title. */
  title: string;
  /** What Google's feed calls the item (googleTitle, below): brand, design, garment, phrase, colour. */
  googleTitle: string;
  /** The catalog's plain description: the ChatGPT feed's. */
  description: string;
  /** What Google's feed says of the item (googleDescription, below): its colour, fabric and pattern, then the catalog's words. */
  googleDescription: string;
  link: string;
  imageLink: string;
  additionalImageLinks: string[];
  availability: "in_stock";
  /** "30.00 USD" */
  price: string;
  brand: string;
  condition: "new";
  /** Google's spelling; Microsoft's feed sends "FALSE" (app/lib/microsoft-feed.ts). */
  identifierExists: "no" | "FALSE";
  googleProductCategory: string;
  productType: string;
  /** "ai-title" on every item of an AI-titled product (isAiTitled, below), else absent. */
  customLabel0?: typeof AI_TITLE_LABEL;
  itemGroupId: string;
  color?: string;
  /** Google's material: the fibres of this colour's fabric (app/lib/fabrics.ts), where its maker's word is on record. */
  material?: string;
  /** Google's pattern: "graphic print" on every printed tee, hoodie and sweatshirt; absent on the cap. */
  pattern?: typeof GRAPHIC_PRINT;
  size: string;
  /** Google's product_highlight: none, or 2 or 3 short selling points on the item (googleHighlights, below). */
  productHighlights: string[];
  /** Google's product_detail: section, name and value facts the description and highlights don't give (googleDetails, below). */
  productDetails: ProductDetail[];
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

/** What a product is, in the words shoppers search for, by the catalog's product type. */
const GARMENTS = [
  { name: "T-Shirt", type: /\bt-?shirts?\b/i, words: /\b(tee|t-shirt|shirt)\b/i },
  { name: "Hoodie", type: /hoodie/i, words: /\bhoodie\b/i },
  { name: "Sweatshirt", type: /sweatshirt/i, words: /\bsweatshirt\b/i },
  { name: "Cap", type: /\bcaps?\b/i, words: /\bcap\b/i },
  { name: "Hat", type: /\bhats?\b/i, words: /\bhat\b/i },
] as const;

type Garment = (typeof GARMENTS)[number];

/** The garment a product is: its product type first, then its title and tags (the cap's type is "Hats"). */
function garmentOf(product: SimpleProduct): Garment | undefined {
  const byType = GARMENTS.find((garment) => garment.type.test(product.productType));
  if (byType && byType.name !== "Hat") return byType;
  return GARMENTS.find((garment) => garment.name === "Cap" && [product.title, ...product.tags].some((v) => garment.type.test(v))) ?? byType;
}

/** Parts of a catalog SEO title that only repeat the brand, which the title already opens with. */
const BRAND_ONLY = /^(a-ok|apes on keys)$/i;
const BRAND_WORDS = /\b(a-ok|apes on keys)\b/gi;
/** A garment word that closes a descriptive phrase ("Glitch Art AI Satire T-Shirt"), already said in the title. */
const TRAILING_GARMENT = /\s*\b(t-shirt|tee|shirt|hoodie|sweatshirt|crewneck|cap|hat)$/i;

/** "GLITCHED VECTORS" → "Glitched Vectors"; a name with any lower-case letter is kept as written. */
function unshout(text: string): string {
  if (/[a-z]/.test(text)) return text;
  return text.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, start: string, letter: string) => start + letter.toUpperCase());
}

/** The design's name from the product title: no brand, no garment word, no subtitle after a dash. */
function designName(product: SimpleProduct): string {
  const name = product.title
    .split(/\s+[—–]\s+/)[0]
    .replace(/^a-ok\b[\s-]*/i, "")
    .replace(TRAILING_GARMENT, "")
    .trim();
  return unshout(name || product.title);
}

/**
 * The title test of 20 December 2026 (marketing/title-test-2026-12-20.md): 15 of the feed's 51 products, drawn
 * at random with balance rules, open their Google title with the words buyers search for that are true of the
 * design, then the garment, then the design, instead of with the brand, which Google reads as the phrase "a ok".
 * The other 36 keep the title googleTitle builds below, as the control. Each value is the title before the colour,
 * which googleTitle adds as for every product; the brand stays in the item's brand attribute. Google's free listings
 * showings for the two groups are compared 7 and 14 days after this goes live, and the 14-day read decides whether
 * this form goes to every product or this table goes. tests/google-feed.test.ts holds both groups to Google's rules.
 */
export const TITLE_TEST: Readonly<Record<string, string>> = {
  "a-ok-baby-ape-little-operator": "Tech Graphic Adult T-Shirt, Baby Ape Little Operator",
  "a-ok-deepfake-tee": "Deepfake AI Joke T-Shirt, Ape Holding a Mask of Himself",
  "a-ok-drift-hoodie": "Machine Learning Joke Hoodie, Model Drift Ape",
  "a-ok-drift-tee": "Machine Learning Joke T-Shirt, Data Drift Ape",
  "a-ok-for-america": "Corporate Humor Hoodie, Executive Ape in a Suit",
  "a-ok-insert-token-tee": "LLM Joke Pixel Art T-Shirt, Insert Token Ape",
  "a-ok-out-of-distribution-tee": "Machine Learning 8-Bit T-Shirt, Out of Distribution",
  "a-ok-recursive-monk-tee": "AI Agent Joke Hoodie, Recursive Monk Meditating Apes",
  "a-ok-refusal-tee": "AI Safety Pixel Art T-Shirt, Refusal Shield Ape",
  "a-ok-resharded-tee": "Software Engineer Joke T-Shirt, Resharded Ape",
  "a-ok-serverless-tee": "Cloud Computing Joke T-Shirt, Serverless Ape Diagram",
  "a-ok-sovereign-tee": "Sovereign AI T-Shirt, Crowned Ape on a Server Rack",
  "a-ok-transformer-unit-exploded-view-tee": "AI Exploded View Diagram T-Shirt, Transformer Unit Ape",
  "a-ok-world-model-tee": "Generative AI Pixel Art T-Shirt, World Model Ape",
  "mixture-of-apes-finetuned-personalities-tee": "LLM Joke T-Shirt, Mixture of Experts Ape Lineup",
};

/**
 * The title Google's feed gives an item, which Google matches shopping searches on: brand, design, what the
 * item is, a short descriptive phrase where the catalog's SEO title gives one, then the colour. Never a size
 * (the size attribute carries it), and nothing the catalog doesn't say. A product in the title test (TITLE_TEST,
 * above) gets its test title and the colour instead.
 *
 * Built from the SEO title ("A-OK Glitched Vectors Tee | Glitch Art AI Satire T-Shirt" → "A-OK Glitched
 * Vectors T-Shirt, Glitch Art AI Satire, Black"): its first part that names the product's own garment, and no
 * other, is the head; the next part that adds words is the phrase. A product with no such SEO title gets brand,
 * design name and garment ("A-OK Hallucinated Keystrokes T-Shirt, Black"). No pipes, no all-caps, at most
 * Google's 150 characters. The ChatGPT feed keeps the plain item title.
 */
export function googleTitle(product: SimpleProduct, color?: string): string {
  const test = Object.hasOwn(TITLE_TEST, product.handle) ? TITLE_TEST[product.handle] : undefined;
  if (test) return [test, color].filter(Boolean).join(", ").slice(0, 150);
  const garment = garmentOf(product);
  const parts = (product.seo?.title ?? "")
    .split("|")
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter((part) => part && !BRAND_ONLY.test(part));
  const namesGarment = (part: string) =>
    !!garment && garment.words.test(part) && !GARMENTS.some((other) => other !== garment && other.words.test(part));
  const headIndex = parts.findIndex(namesGarment);

  let head = `A-OK ${designName(product)}${garment ? ` ${garment.name}` : ""}`;
  let phrase = "";
  if (headIndex >= 0) {
    head = `A-OK ${unshout(parts[headIndex].replace(/^a-ok\b\s*/i, "")).replace(/\btee\b/gi, "T-Shirt")}`;
    phrase =
      parts
        .filter((_, index) => index !== headIndex)
        .map((part) => part.replace(BRAND_WORDS, " ").replace(/\s+/g, " ").trim().replace(TRAILING_GARMENT, "").trim())
        .find((part) => part && !head.toLowerCase().includes(part.toLowerCase())) ?? "";
  }
  return [head, phrase, color].filter(Boolean).join(", ").slice(0, 150);
}

/** Google's pattern for a garment with a design printed on it: every tee, hoodie and sweatshirt the feed lists. */
export const GRAPHIC_PRINT = "graphic print";

/** How the description names a fabric's kind of colour (app/lib/fabrics.ts). */
const COLOR_TYPE_WORDS: Readonly<Record<Fabric["colorType"], string>> = { solid: "a solid color", heather: "a heather color" };

/** The garments whose items carry a pattern and the colour, fabric and pattern sentence: not the cap. */
const PRINTED_GARMENTS: ReadonlySet<Garment["name"]> = new Set<Garment["name"]>(["T-Shirt", "Hoodie", "Sweatshirt"]);

/**
 * The description Google's feed gives an item: one sentence naming this item's own colour, its fabric where its
 * maker's word is on record (app/lib/fabrics.ts), and its pattern, then the catalog's own words on the design.
 * Merchant Center asks Shirts & Tops to say colour, pattern and material in the description, and found none in a
 * list of colours on offer or a blank's model number. A colour whose fabric isn't on record gets colour and
 * pattern alone; one on record is called "a solid color" or "a heather color", as its record gives it.
 * "Black unisex T-shirt in 100% Airlume combed and ring-spun cotton (4.2 oz), a solid color with a graphic print."
 * "Oat unisex T-shirt in 52% Airlume combed and ring-spun cotton, 48% polyester (4.2 oz), a heather color with a graphic print."
 * Anything else (the cap) keeps the catalog's words. At most Google's 5000 characters.
 */
export function googleDescription(product: SimpleProduct, color: string | undefined, fabric: Fabric | undefined, description: string): string {
  const garment = garmentOf(product);
  if (!garment || !PRINTED_GARMENTS.has(garment.name) || !color) return description;
  const noun = garment.name === "T-Shirt" ? "T-shirt" : garment.name.toLowerCase();
  const lead = !fabric
    ? `${color} unisex ${noun} with a ${GRAPHIC_PRINT}.`
    : `${color} unisex ${noun} in ${fabric.words} (${fabric.weight}), ${COLOR_TYPE_WORDS[fabric.colorType]} with a ${GRAPHIC_PRINT}.`;
  return `${lead} ${description}`.slice(0, 5000);
}

/** The custom label (custom_label_0) on every item of an AI-titled product, for a Shopping campaign to pick them by. */
export const AI_TITLE_LABEL = "ai-title";

/** Words a shopper reads as AI in a search title: AI, LLM, agent, agentic, model, inference. */
const AI_WORDS = /\b(ai|llms?|agents?|agentic|models?|inference)\b/i;

/**
 * AI-titled: the catalog's SEO title, with the brand and the design's own name taken out, still names AI
 * ("A-OK Drift Hoodie | Model Drift Ape Hoodie"). The design's name alone doesn't count, so "March of the
 * Agents" (Ape Drum Line Graphic) and "AI-Powered" (Ape Behind the Robot Mask) aren't, nor is a product with
 * no SEO title. A Shopping campaign limited to this label shows only shirts whose descriptive words speak
 * to the AI audience.
 */
export function isAiTitled(product: SimpleProduct): boolean {
  const name = designName(product).toLowerCase();
  const rest = (product.seo?.title ?? "").replace(BRAND_WORDS, " ").toLowerCase().split(name).join(" ");
  return AI_WORDS.test(rest);
}

/** One of Google's product_detail facts: "General", "Fit", "Regular fit". */
export type ProductDetail = { section: string; name: string; value: string };

/** Google's limits: a highlight up to 150 characters; a detail's section and name up to 140, its value up to 1000. */
export const HIGHLIGHT_MAX = 150;
export const DETAIL_NAME_MAX = 140;
export const DETAIL_VALUE_MAX = 1000;

/** Google turns away an item with fewer product highlights than this, so an item has this many or none. */
export const HIGHLIGHTS_MIN = 2;

/** "Fair Labor Association" → "the Fair Labor Association's"; "Fair Wear" → "Fair Wear's". */
const groupsList = (group: string) => `${/association$/i.test(group) ? "the " : ""}${group}'s list`;

/** Whether a description already says a phrase, a space and a hyphen counted alike ("regular-fit" says "Regular fit"). */
function says(description: string, phrase: string): boolean {
  const words = phrase.toLowerCase().split(/[\s-]+/).filter(Boolean);
  const text = description.toLowerCase();
  return words.length > 0 && new RegExp(words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s-]+")).test(text);
}

/** The garment's maker and model, which is how descriptions name it: "Bella + Canvas 3001 tee" → "Bella + Canvas 3001". */
const makerAndModel = (name: string) => /^.*?\d\w*/.exec(name)?.[0] ?? name;

/**
 * The product highlights Google's feed gives an item: the selling points a shopper scans for, which Google keeps
 * apart from the technical facts in product details and asks not to repeat from the title, description or details.
 * Its fit (app/lib/size-charts.ts), that it is made to order, and that the garment's maker is on a labour group's
 * list (MAKERS, as the product page's "Who makes it?" answer reads it). The fabric is in the description and the
 * garment in the details, so neither is here; "unisex" opens every printed garment's description and is in the
 * gender attribute. A highlight the item's description already gives is left out, and so are all of them when
 * fewer than Google's minimum of two would be left. A fact no record gives is left out, never guessed.
 * "Regular fit" · "Printed to order" · "Made by a maker on the Fair Labor Association's list"
 */
export function googleHighlights(garment: GarmentKey | null, description: string): string[] {
  if (!garment) return [];
  const record = GARMENT_RECORDS[garment];
  const maker = MAKERS[garment];
  const highlights = [
    record.fit ?? "",
    record.decoration === "embroidered" ? "Embroidered to order" : "Printed to order",
    maker ? `Made by a maker on ${groupsList(maker.group)}` : "",
  ]
    .filter((text) => text && !says(description, text))
    .map((text) => text.slice(0, HIGHLIGHT_MAX));
  return highlights.length >= HIGHLIGHTS_MIN ? highlights : [];
}

/**
 * The product details Google's feed gives an item, under "General": the technical facts that the description and
 * highlights don't give, which today is the garment it is printed on, by maker and model ("Bella + Canvas 3001
 * tee", app/lib/size-charts.ts), left out where the item's description already names that maker and model. Fabric
 * and weight are in the description and the material attribute, and fit, how it is made and the maker's labor
 * group are in the highlights, so none of them is repeated here.
 */
export function googleDetails(garment: GarmentKey | null, description: string): ProductDetail[] {
  if (!garment) return [];
  const name = GARMENT_RECORDS[garment].name;
  if (says(description, makerAndModel(name))) return [];
  return [{ section: "General", name: "Garment", value: name.slice(0, DETAIL_VALUE_MAX) }];
}

/** Google's smallest photo, in px on each side, from 31 January 2027. */
export const MIN_PHOTO_PX = 500;

type Photo = SimpleProduct["images"]["edges"][number]["node"];

/**
 * Large enough for Google, by the catalog's own size (tests/wide-card-photos.test.ts holds it to the
 * file's). A photo with no size given counts as too small.
 */
const largeEnough = (photo: Photo) => (photo.width ?? 0) >= MIN_PHOTO_PX && (photo.height ?? 0) >= MIN_PHOTO_PX;

/** A drawn mockup, by the catalog's alt text (app/lib/drawn-mockup.ts); Google's feed leaves these out. */
export { isDrawnMockup };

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
  const label: Pick<GoogleFeedItem, "customLabel0"> = isAiTitled(product) ? { customLabel0: AI_TITLE_LABEL } : {};
  const garmentKey = garmentFor(product);
  const items: GoogleFeedItem[] = [];

  for (const color of colors) {
    const inColor = onSale.filter((node) => optionOf(node, "color") === color);
    const photos = photosFor(product, color, drawnMockups);
    if (!photos || inColor.length === 0) continue;
    const colorLink = color
      ? `${SITE_URL}/products/${product.handle}?color=${encodeURIComponent(color)}`
      : `${SITE_URL}/products/${product.handle}`;
    // The item's own page: its colour and, where it has one, its size chosen, as Google asks of a variant's link.
    const linkFor = (size?: string) =>
      size ? `${colorLink}${color ? "&" : "?"}size=${encodeURIComponent(size)}` : colorLink;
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
      const fabric = fabricOf(variant.sku);
      const garment = garmentOf(product);
      const printed = !!garment && PRINTED_GARMENTS.has(garment.name);
      const googleText = googleDescription(product, color, fabric, description);

      items.push({
        id: size && !optionOf(variant, "size") ? `${variantTail}-${size}` : variantTail,
        title: (named ? `${product.title} (${named})` : product.title).slice(0, 150),
        googleTitle: googleTitle(product, color),
        description,
        googleDescription: googleText,
        link: linkFor(size),
        imageLink: photos.main,
        additionalImageLinks: photos.more,
        availability: "in_stock",
        price: dollars(cents),
        brand: BRAND,
        condition: "new",
        identifierExists: "no",
        googleProductCategory: isHat(product) ? CATEGORY.hats : CATEGORY.tops,
        productType: product.productType,
        ...label,
        itemGroupId: idTail(product.id),
        ...(color ? { color } : {}),
        ...(fabric && printed ? { material: fabric.material } : {}),
        ...(printed ? { pattern: GRAPHIC_PRINT } : {}),
        size: size ?? ONE_SIZE,
        productHighlights: googleHighlights(garmentKey, googleText),
        productDetails: googleDetails(garmentKey, googleText),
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

const REPLACED_PHOTOS: ReadonlySet<string> = new Set(googleFeedPhotos.replaced);
const PHOTO_HASHES: Readonly<Record<string, string>> = googleFeedPhotos.photos;

/**
 * Photos Google left on "In progress" under their first "?v=" address, by their file's hash. Each gets the next 12
 * characters of its hash instead, a second new address, so Google fetches it once more. Keyed by the hash, so it stops
 * applying by itself when the photo is replaced. The Key Rotation Tee's White photo sat on "Missing image / In progress"
 * in Merchant Center from the 19 Dec 2026 fetch to at least 20 Dec 01:07 UTC, with no warning, though its file is laid
 * out like photos Google shows (the same WebP chunks and AI mark as the Refusal tee's Green, shown at its "?v=").
 */
const REFETCHED_PHOTO_HASHES: ReadonlySet<string> = new Set([
  "4a5dbcdac171d31865d7a04b29d077f07602b658df3c2d8883de693fe381a950", // a-ok-key-rotation-tee-white.webp
]);

/**
 * The address Google's feed gives a photo. Google keeps its own copy of each picture by its address, so a photo
 * replaced under the same file name would go on showing the old picture in Google's listings (the Refusal tee's
 * Green photo, a stamped drawn mockup until 15 Dec 2026, still showed the stamp on 17 Dec). A photo the record lists
 * as replaced (app/data/google-feed-photos.json, kept by scripts/google-feed-photos.ts) gets "?v=" and the start of
 * its file's hash, which changes with each replacement, so Google fetches it anew; every other photo keeps its plain
 * address. Only Google's XML uses it: the items, the ChatGPT feed and the product pages keep the plain address.
 */
export function googlePhotoLink(url: string): string {
  const photo = new URL(url).pathname;
  const hash = PHOTO_HASHES[photo];
  if (!REPLACED_PHOTOS.has(photo) || !hash) return url;
  return `${url}?v=${REFETCHED_PHOTO_HASHES.has(hash) ? hash.slice(12, 24) : hash.slice(0, 12)}`;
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

function itemXml(item: GoogleFeedItem, photoLink: PhotoLink): string {
  const lines = [
    tag("g:id", item.id),
    tag("g:title", item.googleTitle),
    tag("g:description", item.googleDescription),
    tag("g:link", item.link),
    tag("g:image_link", photoLink(item.imageLink)),
    ...item.additionalImageLinks.map((url) => tag("g:additional_image_link", photoLink(url))),
    tag("g:availability", item.availability),
    tag("g:price", item.price),
    tag("g:brand", item.brand),
    tag("g:condition", item.condition),
    tag("g:identifier_exists", item.identifierExists),
    tag("g:google_product_category", item.googleProductCategory),
    tag("g:product_type", item.productType),
    ...(item.customLabel0 ? [tag("g:custom_label_0", item.customLabel0)] : []),
    tag("g:item_group_id", item.itemGroupId),
    ...(item.color ? [tag("g:color", item.color)] : []),
    ...(item.material ? [tag("g:material", item.material)] : []),
    ...(item.pattern ? [tag("g:pattern", item.pattern)] : []),
    tag("g:size", item.size),
    tag("g:size_system", item.sizeSystem),
    tag("g:gender", item.gender),
    tag("g:age_group", item.ageGroup),
    ...item.productHighlights.map((highlight) => tag("g:product_highlight", highlight)),
    ...item.productDetails.map(
      (detail) =>
        `<g:product_detail>${tag("g:section_name", detail.section)}${tag("g:attribute_name", detail.name)}${tag(
          "g:attribute_value",
          detail.value
        )}</g:product_detail>`
    ),
    `<g:shipping>${tag("g:country", "US")}${tag("g:service", "Standard")}${tag("g:price", item.shippingPrice)}</g:shipping>`,
    `<g:free_shipping_threshold>${tag("g:country", "US")}${tag(
      "g:price_threshold",
      dollars(FREE_SHIPPING_THRESHOLD_CENTS)
    )}</g:free_shipping_threshold>`,
  ];
  return `<item>\n${lines.map((line) => `  ${line}`).join("\n")}\n</item>`;
}

/** How a feed writes a photo's address: Google's feed uses googlePhotoLink; Microsoft's swaps in a JPEG (app/lib/microsoft-feed.ts). */
export type PhotoLink = (url: string) => string;

/** The whole feed as RSS 2.0 with Google's namespace. */
export function buildGoogleFeedXml(
  items: readonly GoogleFeedItem[] = googleFeedItems(),
  photoLink: PhotoLink = googlePhotoLink
): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">',
    "<channel>",
    tag("title", "A-OK Shop"),
    tag("link", SITE_URL),
    tag("description", "Nerdwear from Apes On Keys, printed or embroidered to order."),
    ...items.map((item) => itemXml(item, photoLink)),
    "</channel>",
    "</rss>",
    "",
  ].join("\n");
}
