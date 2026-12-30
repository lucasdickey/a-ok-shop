import catalogData from "../../product-catalog.json";
import { absoluteUrl } from "./site";
import { GARMENTS, garmentOf } from "./size-charts";
import { isAgentOnly } from "./agent-only";

// Types reflecting the static product catalog JSON bundled with the app
export type Product = {
  id: string;
  handle: string;
  title: string;
  description: string;
  descriptionHtml?: string;
  productType: string;
  vendor: string;
  tags: string[];
  stripeProductId?: string; // Stripe product ID for this product
  featured?: boolean; // Whether this product is featured on homepage
  featuredOrder?: number; // Display order for featured products
  /** Taken off the shop: hidden from every listing, feed and product page, and no longer for sale. Kept for past orders. */
  archived?: boolean;
  /** Search and social-preview copy for the product page, from the product's copy file. */
  seo?: { title?: string; description?: string; socialTitle?: string; socialDescription?: string };
  /** Swatch color per Color option value, measured from the product's photos. */
  swatches?: Record<string, string>;
  /** Sizes supported by the specific garment blank, when different from the shop default. */
  supportedSizes?: string[];
  /** How Printful prints this product, for orders sent to it automatically (app/lib/printful.ts). Server-only. */
  printful?: PrintfulDesign;
  /**
   * A download's file (a product tagged "digital"). Either a site path under public/ ("/images/..."), handed
   * to AI agents as an open link in their confirmation (orderDownloads), or a path in the private print-files
   * archive ("downloads/<folder>/<name>.zip"), sold through the shop's own checkout and handed over by a
   * signed link that runs out (app/lib/downloads.ts).
   */
  download?: string;
  priceRange: {
    minVariantPrice: {
      amount: string;
      currencyCode: string;
    };
    maxVariantPrice: {
      amount: string;
      currencyCode: string;
    };
  };
  compareAtPriceRange?: {
    minVariantPrice: {
      amount: string;
      currencyCode: string;
    };
    maxVariantPrice: {
      amount: string;
      currencyCode: string;
    };
  };
  images: {
    edges: Array<{
      node: {
        id: string;
        url: string;
        altText: string | null;
        width: number;
        height: number;
        /** The garment color this photo shows; artwork-only images have none. */
        color?: string;
        /**
         * "chest-detail": show the chest print close up while keeping the full garment asset. "opens-page": the picture
         * the product page opens on in its color, listed last so every other place keeps the garment picture.
         */
        presentation?: "chest-detail" | "opens-page";
      };
    }>;
  };
  variants: {
    edges: Array<{
      node: {
        id: string;
        title: string;
        sku: string;
        stripePriceId?: string; // Stripe price ID for this variant
        price: {
          amount: string;
          currencyCode: string;
        };
        compareAtPrice?: {
          amount: string;
          currencyCode: string;
        } | null;
        availableForSale: boolean;
        selectedOptions: Array<{
          name: string;
          value: string;
        }>;
      };
    }>;
  };
  options: Array<{
    id: string;
    name: string;
    values: string[];
  }>;
  collections?: {
    edges: Array<{
      node: {
        id: string;
        handle: string;
        title: string;
      };
    }>;
  };
  onlineStoreUrl?: string;
  availableForSale: boolean;
  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
};

/**
 * What Printful needs to print a product, besides the blank's variant (each variant's SKU is
 * "printful-<Printful catalog variant id>"). Written by the design tool when it sells a product.
 */
export type PrintfulDesign = {
  /**
   * "front": one chest print file per colour. "all-over": printed edge to edge, which needs `template`.
   * "embroidery_front": stitched on the front of a cap, one file per colour, in `threadColors`.
   */
  placement: "front" | "all-over" | "embroidery_front";
  /** Shop colour → the print file's path in the private print-files archive (lucasdickey/a-ok-print-files). */
  files: Record<string, string>;
  /** A Printful product template id: the design saved in Printful. Used instead of `files` when set. */
  template?: number;
  /**
   * Embroidery only: the thread colours, as the hex codes Printful's API names its standard threads by
   * (thread 1839 Red is #CC3333). See PRINTFUL_THREAD_COLORS in app/lib/printful.ts.
   */
  threadColors?: string[];
  /**
   * Front art that lives only in the owner's Printful file library, used for every colour in place
   * of `files` (which is then empty). Printful takes a library file by its id; the position keeps
   * it at its own size, since a file sent without one is stretched to fill the print area.
   */
  libraryFile?: PrintfulLibraryFile;
  /**
   * Front prints only: shop colour → a second print file, for the back, in the print-files archive.
   * Sent as Printful's "back" placement beside the front file, fitted to the back print area.
   */
  backFiles?: Record<string, string>;
};

/** A file in the owner's Printful file library, and where it prints (Printful's item file `position`). */
export type PrintfulLibraryFile = {
  /** The file's id in Printful's file library. */
  id: number;
  /**
   * In Printful's position units: the front print area is area_width × area_height, and the file
   * sits width × height at top/left inside it. 150 units an inch, Printful's own frame for a tee
   * front (1800 × 2400 = 12 × 16 in).
   */
  position: { area_width: number; area_height: number; width: number; height: number; top: number; left: number };
};

export type CatalogVariant = Product["variants"]["edges"][number]["node"];

// Simplified product type for API responses derived from the static catalog
export type SimpleProduct = {
  id: string;
  handle: string;
  title: string;
  description: string;
  descriptionHtml?: string;
  createdAt: string;
  updatedAt: string;
  stripeProductId?: string;
  featured?: boolean;
  featuredOrder?: number;
  archived?: boolean;
  seo?: { title?: string; description?: string; socialTitle?: string; socialDescription?: string };
  /** Swatch color per Color option value, measured from the product's photos. */
  swatches?: Record<string, string>;
  supportedSizes?: string[];
  priceRange: {
    minVariantPrice: {
      amount: string;
      currencyCode: string;
    };
  };
  images: {
    edges: Array<{
      node: {
        id: string;
        url: string;
        altText: string;
        /** The photo's own size in px, so its `sizes` hint can tell one wider than its box. */
        width?: number;
        height?: number;
        color?: string;
        presentation?: "chest-detail" | "opens-page";
      };
    }>;
  };
  variants: {
    edges: Array<{
      node: {
        id: string;
        title: string;
        sku?: string;
        stripePriceId?: string;
        price: {
          amount: string;
          currencyCode: string;
        };
        compareAtPrice?: {
          amount: string;
          currencyCode: string;
        } | null;
        availableForSale: boolean;
        selectedOptions?: Array<{
          name: string;
          value: string;
        }>;
      };
    }>;
  };
  options?: Array<{
    name: string;
    values: string[];
  }>;
  tags: string[];
  productType: string;
  availableForSale: boolean;
};

// Load all products from the embedded JSON catalog
function loadProducts(): Product[] {
  return catalogData.products.edges.map(({ node }: any) => node as Product);
}

// Extract the trailing numeric identifier from a product id
// (e.g. "gid://a-ok/Product/8755818758363" -> 8755818758363).
// Newer products have larger numeric IDs, so sorting by this value
// in descending order yields newest-first ordering.
function getNumericProductId(id: string): number {
  const match = id.match(/(\d+)(?!.*\d)/);
  return match ? Number(match[1]) : 0;
}

/**
 * True when two product or variant ids refer to the same item. Ids used to
 * carry a different prefix; carts and agents may still send those, and the
 * trailing number never changed, so it is compared too.
 */
export function isSameId(a: string, b: string): boolean {
  if (a === b) return true;
  const n = getNumericProductId(a);
  return n > 0 && n === getNumericProductId(b);
}

/** The same text for two ids exactly when `isSameId` says they match: the trailing number, else the id itself. */
function idKey(id: string): string {
  return String(getNumericProductId(id) || id);
}

// The agent-only tag and its check live in app/lib/agent-only.ts, which the browser can load too.
export { AGENT_ONLY_TAG } from "./agent-only";

/**
 * Whether the shop holds a picture back. It shows its garments on their own, so the pictures the catalog describes as
 * "worn by a model" stay in the catalog, and their files open at the same addresses, but no page, cart, feed or list
 * for agents shows them. Everything reads the catalog through loadMappedProducts, which leaves them out.
 */
export function isHeldBackPhoto(photo: { altText?: string | null }): boolean {
  return /, worn by a model$/.test(photo.altText ?? "");
}

/** The pictures held back from products still on sale, each with its product's handle. */
export function heldBackPhotos(): Array<{ handle: string; url: string }> {
  return loadProducts()
    .filter((product) => !product.archived)
    .flatMap(({ handle, images }) =>
      images.edges.filter(({ node }) => isHeldBackPhoto(node)).map(({ node }) => ({ handle, url: node.url }))
    );
}

/** A product's description, ending with where its garment is made (origin in app/lib/size-charts.ts) where that is on record. */
function describedWithOrigin(product: Product, all: readonly Product[]): Pick<SimpleProduct, "description" | "descriptionHtml"> {
  const { description, descriptionHtml } = product;
  const garment = garmentOf(product, all, (p) => p.printful?.placement);
  const origin = garment && GARMENTS[garment].origin;
  if (!origin) return { description, descriptionHtml };
  return {
    description: `${description.trim()} ${origin}`,
    // The line break keeps the words apart where a feed drops the tags.
    descriptionHtml: descriptionHtml && `${descriptionHtml}\n<p>${origin}</p>`,
  };
}

// Every product, agent-only and archived ones included, sorted newest first.
function loadMappedProducts(): SimpleProduct[] {
  const products = [...loadProducts()].sort(
    (a, b) => getNumericProductId(b.id) - getNumericProductId(a.id)
  );

  return products.map((product) => ({
    id: product.id,
    handle: product.handle,
    title: product.title,
    ...describedWithOrigin(product, products),
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
    stripeProductId: product.stripeProductId,
    featured: product.featured,
    featuredOrder: product.featuredOrder,
    archived: product.archived,
    seo: product.seo,
    swatches: product.swatches,
    supportedSizes: product.supportedSizes,
    priceRange: {
      minVariantPrice: {
        amount: product.priceRange.minVariantPrice.amount,
        currencyCode: product.priceRange.minVariantPrice.currencyCode,
      },
    },
    images: {
      edges: product.images.edges.filter((edge) => !isHeldBackPhoto(edge.node)).map((edge) => ({
        node: {
          id: edge.node.id,
          url: edge.node.url,
          altText: edge.node.altText || product.title,
          width: edge.node.width,
          height: edge.node.height,
          color: edge.node.color,
          presentation: edge.node.presentation,
        },
      })),
    },
    variants: {
      edges: product.variants.edges.map((edge) => ({
        node: {
          id: edge.node.id,
          title: edge.node.title,
          sku: edge.node.sku,
          stripePriceId: edge.node.stripePriceId,
          price: {
            amount: edge.node.price.amount,
            currencyCode: edge.node.price.currencyCode,
          },
          compareAtPrice: edge.node.compareAtPrice ?? undefined,
          availableForSale: edge.node.availableForSale,
          selectedOptions: edge.node.selectedOptions,
        },
      })),
    },
    options: product.options.map((option) => ({
      name: option.name,
      values: option.values,
    })),
    tags: product.tags,
    productType: product.productType,
    availableForSale: product.availableForSale,
  }));
}

// Products still on sale: everything but the archived ones.
function loadLiveProducts(): SimpleProduct[] {
  return loadMappedProducts().filter((product) => !product.archived);
}

/**
 * Products for the human storefront (sorted newest first).
 * Agent-only SKUs are excluded — see {@link AGENT_ONLY_TAG} — and so are archived ones.
 */
export function getAllProducts(): SimpleProduct[] {
  return loadLiveProducts().filter((product) => !isAgentOnly(product));
}

/**
 * Products for machine buyers (MPP / ACP feeds), including agent-only SKUs but not archived ones.
 */
export function getAgentProducts(): SimpleProduct[] {
  return loadLiveProducts();
}

// Words that place a product in each shop category.
const CATEGORY_WORDS: Record<string, string[]> = {
  hats: ["hat", "cap"],
  "t-shirts": ["shirt", "tee"],
  hoodies: ["hoodie", "sweatshirt"],
};

// Get products by category (using productType, then tags)
export function getProductsByCategory(category: string): SimpleProduct[] {
  const normalizedCategory = category.toLowerCase();
  const words = CATEGORY_WORDS[normalizedCategory] ?? [normalizedCategory];
  const matches = (value: string) => words.some((word) => value.toLowerCase().includes(word));

  return getAllProducts().filter((product) => {
    // The product's own type decides when it names a category, so a tee tagged
    // "red hoodie" (describing the artwork) stays out of Hoodies.
    const type = product.productType.toLowerCase();
    const typeIsHoodie = CATEGORY_WORDS.hoodies.some((word) => type.includes(word));
    const typeIsKnown =
      typeIsHoodie ||
      CATEGORY_WORDS.hats.some((word) => type.includes(word)) ||
      type.includes("t-shirt") ||
      type.includes("tee");
    if (typeIsKnown) {
      // "Sweatshirts" contains "shirt"; it belongs with hoodies, not tees.
      if (normalizedCategory === "t-shirts" && typeIsHoodie) return false;
      return matches(type);
    }
    return matches(type) || product.tags.some(matches);
  });
}

/**
 * Get a single product by handle.
 *
 * Resolves agent-only SKUs too: this backs the MPP purchase route, which has to
 * be able to price and sell the machine-payable sticker even though the
 * storefront never lists it. Archived products resolve only with
 * `includeArchived`, for orders placed before they came off the shop.
 *
 * With `anyCapitals`, a handle written in other capitals (A-OK-Cap, as an address typed from a post or
 * a photo often is) finds the product too; the product page then moves the address to the catalog's
 * own handle. Handles are unique whatever the capitals (tests/product-address-capitals.test.ts), so
 * the match is never ambiguous.
 */
export function getProductByHandle(
  handle: string,
  options: { includeArchived?: boolean; anyCapitals?: boolean } = {}
): SimpleProduct | null {
  const products = options.includeArchived ? loadMappedProducts() : loadLiveProducts();
  const exact = products.find((product) => product.handle === handle);
  if (exact || !options.anyCapitals) return exact ?? null;
  const lower = handle.toLowerCase();
  return products.find((product) => product.handle.toLowerCase() === lower) ?? null;
}

/**
 * When a product went on sale: its catalog record's publishedAt, else its createdAt. The two differ for
 * a design drafted ahead of its launch, such as a drop held for the owner's pick: createdAt stays the
 * drafting day, and publishedAt is the moment the merge that put it on sale reached main. Set
 * publishedAt so when such a drop merges. The news feed dates designs by this, and the home page picks and
 * orders by it the designs that aren't set by hand (HOME_PAGE_FIRST, HOME_PAGE_NEXT).
 */
export function onSaleDate(product: { handle: string; createdAt: string }): string {
  return loadProducts().find((record) => record.handle === product.handle)?.publishedAt || product.createdAt;
}

/**
 * The product and variant a paid order line refers to, archived and agent-only products included,
 * with the server-only fields (such as `printful`) that `SimpleProduct` leaves out.
 */
export function findCatalogVariant(variantId: string): { product: Product; variant: CatalogVariant } | null {
  if (!variantId) return null;
  variantsById ??= listVariantsById();
  return variantsById.get(idKey(variantId)) ?? null;
}

// Every variant by idKey, made on first use: a page looks up many, and the catalog never changes
// while a server runs.
let variantsById: Map<string, { product: Product; variant: CatalogVariant }> | undefined;

function listVariantsById() {
  const byId: NonNullable<typeof variantsById> = new Map();
  for (const product of loadProducts()) {
    for (const { node } of product.variants.edges) {
      const key = idKey(node.id);
      if (!byId.has(key)) byId.set(key, { product, variant: node });
    }
  }
  return byId;
}

/** A file a paid order hands over: the product it comes with, and the file's full address. */
export type OrderDownload = { handle: string; title: string; url: string };

/**
 * The files a paid order hands over, once per product, in the order's order: one for each item whose
 * product has a `download` (the machine-payable sticker). Archived and agent-only products count, so
 * the answer to a repeat of an old order still carries its file. Empty when nothing in it is a download.
 *
 * The link is open, not tied to the order: the sticker's file is its product photo, already public, so
 * a signed link would add a secret to keep and protect nothing.
 */
export function orderDownloads(items: ReadonlyArray<{ handle: string }>): OrderDownload[] {
  const products = loadProducts();
  const handles = Array.from(new Set(items.map((item) => item.handle)));
  return handles.flatMap((handle) => {
    const product = products.find((candidate) => candidate.handle === handle);
    // Only a public site file has an open link; a file in the private archive never gets one.
    return product?.download?.startsWith("/") ? [{ handle, title: product.title, url: absoluteUrl(product.download) }] : [];
  });
}

/**
 * True for a download whose file is in the private archive (its `download` isn't a site path): sold only
 * through the shop's own checkout, never to an AI agent's purchase (app/api/mpp/purchase/route.ts).
 */
export function isShopOnlyDownload(handle: string): boolean {
  const download = loadProducts().find((product) => product.handle === handle)?.download;
  return Boolean(download) && !download!.startsWith("/");
}

/**
 * The products that open the home page, in this order, however long ago they went on sale. One that isn't on sale
 * is skipped, and the next takes its place. New launches follow, then HOME_PAGE_NEXT (getFeaturedProducts).
 */
export const HOME_PAGE_FIRST: readonly string[] = [
  "a-ok-auto-compact-tee",
  "a-ok-long-running-tee",
  "a-ok-singularity-tee",
  "a-ok-off-by-one-tee",
  "a-ok-escape-key-hoodie",
  "a-ok-inpainting-tee",
];

/**
 * The products that come next, in this order, under the same rules. A design that went on sale after this list was set
 * comes before them for its first month, so a launch still shows right after HOME_PAGE_FIRST.
 */
export const HOME_PAGE_NEXT: readonly string[] = [
  "a-ok-mechanical-tee",
  "a-ok-flops-tee",
  "a-ok-long-context-tee",
  "a-ok-neural-net-tee",
  "a-ok-ai-powered-tee",
  "a-ok-deepfake-tee",
];
const HOME_PAGE_NEXT_SET = Date.parse("2026-12-26T00:00:00Z");

// After those, only products that went on sale in the last month are featured, so the homepage shows the current style.
const FEATURED_WINDOW_DAYS = 31;
// If fewer than this many are that new, the next newest fill in, so a quiet month never thins the page.
const MIN_FEATURED = 10;

/**
 * The graphic a product carries, read from its title: "A-OK Multithreaded Tee" and "A-OK Multithreaded Hoodie"
 * are the same design on two garments.
 */
export function designOf(product: { title: string }): string {
  return product.title
    .toLowerCase()
    .replace(/\s+(all-over(\s+print)?\s+)?(t-shirt|tee|shirt|hoodie|sweatshirt|crewneck|crew neck|sweater)$/, "")
    .trim();
}

/**
 * The home page's products: the hand-set ones first (HOME_PAGE_FIRST), then any launched since HOME_PAGE_NEXT was set,
 * then HOME_PAGE_NEXT, then the rest of the last month's by featuredOrder, then newest first.
 */
export function getFeaturedProducts(now: Date = new Date()): SimpleProduct[] {
  const all = getAllProducts();
  const onSale = (product: SimpleProduct) => Date.parse(onSaleDate(product)) || 0;
  const named = (handles: readonly string[]) => handles.flatMap((handle) => all.find((product) => product.handle === handle) ?? []);
  const cutoff = now.getTime() - FEATURED_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  const byPriority = [...all].sort((a, b) => (a.featuredOrder ?? 999) - (b.featuredOrder ?? 999) || onSale(b) - onSale(a));
  const launched = byPriority.filter((product) => onSale(product) >= Math.max(cutoff, HOME_PAGE_NEXT_SET));
  const opening = [...named(HOME_PAGE_FIRST), ...launched, ...named(HOME_PAGE_NEXT)];
  // One garment per graphic: a design sold as a tee and a hoodie shows once here, as the garment that comes first
  // in this order; the other stays in the shop's full list.
  const seen = new Set<string>();
  const distinct = [...opening, ...byPriority].filter((product) => !seen.has(designOf(product)) && Boolean(seen.add(designOf(product))));
  const newestFirst = [...distinct].sort((a, b) => onSale(b) - onSale(a));
  const recent = newestFirst.filter((product) => onSale(product) >= cutoff);
  const picked = recent.length >= MIN_FEATURED ? recent : newestFirst.slice(0, MIN_FEATURED);
  return distinct.filter((product) => opening.includes(product) || picked.includes(product));
}
