import { createHash } from "node:crypto";
import catalogData from "../../product-catalog.json";
import productChanges from "../data/product-changes.json";
import { heldBackPhotos } from "./catalog";

/*
 * The day each product's own record in product-catalog.json last changed, for its sitemap date
 * (productLastModified in app/sitemap.ts). The catalog's own updatedAt is not a real last-changed
 * date: it was set once, when each product came in, and edits since never moved it. Git history
 * can't be read when the site is built either (Vercel builds from a shallow clone). So each
 * product's day is stored in app/data/product-changes.json beside a fingerprint of its record
 * (productRecordFingerprint), and tests/product-changes.test.ts fails when a record changes and its
 * fingerprint wasn't updated. Chaos sell runs the update itself, in the commit that puts its products
 * on sale. A pull request runs it with its catalog change; one held for a launch day runs it on the
 * branch the day it merges, so the day is the live day. Then run:
 *
 *   npm run product-dates                 a changed or new product's day becomes today (UTC)
 *   npm run product-dates -- --from-git   every day rebuilt from the catalog's git history (needs a full clone)
 *   npm run product-dates -- --check      change nothing; name what is out of date
 *
 * A stored day, never the build time: a date that moves on every deploy tells search engines
 * nothing, and they learn to ignore it.
 */

export const PRODUCT_CHANGES_FILE = "app/data/product-changes.json";

export type ProductChange = { day: string; fingerprint: string };

/** Product handle → the day (UTC, "2026-12-08") its record last changed, and that record's fingerprint. */
export const PRODUCT_CHANGES: Readonly<Record<string, ProductChange>> = productChanges;

/**
 * Fields of a catalog record that don't change what the product's page shows: how Printful prints
 * it (server-only), the record's own dates, and where the home page features it.
 */
const NOT_ON_THE_PAGE = new Set(["printful", "createdAt", "updatedAt", "publishedAt", "featured", "featuredOrder"]);

/**
 * Stripe's ids for a product and for each variant's price, wherever they sit in the record. Checkout
 * prices from the catalog, so they never show on the page; the Stripe syncs (chaos sell's and chaos
 * stripe's, and scripts/sync-stripe-products.js) write only these, so a sync moves no product's day.
 */
const STRIPE_IDS = new Set(["stripeProductId", "stripePriceId"]);

/** JSON with every object's keys sorted, so moving a key in the file is no change, and no Stripe id (STRIPE_IDS). */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([key, v]) => v !== undefined && !STRIPE_IDS.has(key))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** A short fingerprint of what a catalog record gives its product page: every field but NOT_ON_THE_PAGE and STRIPE_IDS. */
export function productRecordFingerprint(record: Record<string, unknown>): string {
  const shown = Object.fromEntries(Object.entries(record).filter(([key]) => !NOT_ON_THE_PAGE.has(key)));
  return createHash("sha256").update(canonical(shown)).digest("hex").slice(0, 12);
}

/** Every record in a catalog file's JSON (product-catalog.json, now or at an earlier commit), by handle. */
export function catalogRecords(catalog: unknown): Map<string, Record<string, unknown>> {
  const edges = (catalog as { products?: { edges?: Array<{ node?: Record<string, unknown> }> } })?.products?.edges;
  const records = new Map<string, Record<string, unknown>>();
  for (const edge of Array.isArray(edges) ? edges : []) {
    const handle = edge?.node?.handle;
    if (typeof handle === "string" && edge.node) records.set(handle, edge.node);
  }
  return records;
}

/** Today's catalog records, by handle. */
export function currentCatalogRecords(): Map<string, Record<string, unknown>> {
  return catalogRecords(catalogData);
}

/**
 * The day the shop began to hold some pictures back (isHeldBackPhoto in app/lib/catalog.ts). It changed those
 * products' pages but not their records, so no fingerprint shows it.
 */
export const PHOTOS_HELD_BACK_DAY = "2026-12-24";

const HOLDS_PHOTOS_BACK: ReadonlySet<string> = new Set(heldBackPhotos().map(({ handle }) => handle));

/**
 * The day a product's page last changed: the stored day of its record, or PHOTOS_HELD_BACK_DAY where that is newer and
 * touched it; undefined for a product with no stored day.
 */
export function productChangedDay(handle: string): string | undefined {
  const day = PRODUCT_CHANGES[handle]?.day;
  return day && HOLDS_PHOTOS_BACK.has(handle) && day < PHOTOS_HELD_BACK_DAY ? PHOTOS_HELD_BACK_DAY : day;
}
