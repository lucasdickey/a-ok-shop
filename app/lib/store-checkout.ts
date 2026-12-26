import { createHash } from "crypto";
import type Stripe from "stripe";
import { findCatalogVariant, getAllProducts, isSameId, type SimpleProduct } from "@/app/lib/catalog";
import type { CheckoutLabels } from "@/app/lib/checkout-labels";
import { createBrandedCheckoutSession } from "@/app/lib/checkout-branding";
import {
  DOWNLOAD_CHECKOUT_NOTE,
  DOWNLOAD_COUNTRY_NOTE,
  DOWNLOAD_SHOP_ONLY_NOTE,
  EXPRESS_COUNTRY,
  EXPRESS_SPEED,
  SHIPPING_COUNTRIES,
  SHIPPING_SPEED_KEY,
  expressShippingCents,
  normaliseCountry,
  regionName,
  shipsNothing,
  shipsTo,
  type ShippingCountry,
} from "@/app/lib/shipping";
import { standardShippingCents } from "@/app/lib/free-shipping";
import { cartShippingCountries, isUsOnly, usOnlyItem, usOnlyNote, type UsOnlyItem } from "@/app/lib/us-only";
import { EXPRESS_BUSINESS_DAYS, checkoutDeliveryNote, expressFor, expressLongestBusinessDays } from "@/app/lib/delivery-time";
import { checkoutPlacingDays } from "@/app/lib/placing-days";
import { isMonthlyDealVariant } from "@/app/lib/monthly-deal";
import { europeNote, europeShippingCents, shipsToEurope, type EuropeCountry } from "@/app/lib/europe";
import { getClothingSizes, isClothing, sizesInColor } from "@/app/lib/sizes";
import { errorForLog } from "@/app/lib/log-safe";
import { giftMessageField } from "@/app/lib/gift-message";
import { itemsInSets, setUnitCents, SET_PERCENT_OFF } from "@/app/lib/sets";
import { setKindOf } from "@/app/lib/sets-server";

/*
 * Turns a cart into a Stripe Checkout Session. Shared by the store's own checkout
 * (app/api/catalog/checkout) and the agent checkout (app/api/acp/checkout), so both
 * price items from the catalog, record size and color on the order, and charge the
 * same shipping.
 *
 * A checkout goes to the US and Canada, as always, unless the caller passes `shipTo`: a European
 * country whose setting is on (app/lib/europe.ts; the routes check that). Then every line must be one
 * that may go there, shipping is that country's own charge, and Stripe takes addresses there only.
 *
 * Express is chosen in the cart (`express`), since Stripe's hosted page can't offer a shipping rate to
 * one country only. An express checkout takes US addresses only, offers the express rate alone, and
 * turns on Stripe's own phone field, which Stripe requires; Printful's express needs a phone number.
 * Every other checkout offers standard shipping alone, with no phone field.
 *
 * A download (a product tagged "digital": shipsNothing) ships nothing, so it is left out of where the
 * order ships, express and its price. A cart of downloads alone pays no shipping, and Stripe asks for a
 * billing address instead of a shipping one; the buyer gets the file from the thank-you page
 * (app/lib/downloads.ts). Downloads are sold only to visitors in the US and Canada, through the shop's
 * own checkout, which passes `buyerCountry`; the AI-agent and monthly-deal checkouts don't, so they
 * refuse them. A download counts toward the free-shipping subtotal, as the Terms' "item subtotal" says.
 */

const MAX_QUANTITY_PER_ITEM = 20;
/** Stripe's own "keep me updated" box; Stripe decides where it shows (see `collectPromotionsConsent`). */
const PROMOTIONS_CONSENT: Stripe.Checkout.SessionCreateParams.ConsentCollection = { promotions: "auto" };

/**
 * When Stripe last refused that box, for each Stripe client. Until an hour has passed, checkouts open
 * without asking for it, which saves a call each. Then one asks again, so the box shows up by itself,
 * with no change here, once the account may use it (its terms are at dashboard.stripe.com/settings/checkout).
 */
const promotionsRefusedAt = new WeakMap<Stripe, number>();
const ASK_AGAIN_AFTER_MS = 60 * 60 * 1000;
export { SHIPPING_COUNTRIES };

/**
 * Why the store's and the AI agents' checkouts refuse the hoodie deal (app/lib/monthly-deal.ts), and where it is sold.
 * A shopper reads it only in a tab left open since before the cart sent the deal to its own checkout.
 */
export const DEAL_ELSEWHERE_NOTE =
  "The hoodie deal is sold only through the Checkout button in the cart on a-ok.ai. If you just pressed it, reload the page and try again.";

export type CartItemInput = {
  variantId: string;
  quantity: number;
  size?: string;
  color?: string;
};

type ProductVariant = SimpleProduct["variants"]["edges"][number]["node"];

/** Checks the shape of cart items. Returns null if anything is missing or out of range. */
export function parseCartItems(raw: unknown): CartItemInput[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;

  const items: CartItemInput[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") return null;
    const { variantId, quantity, size, color } = entry as Record<string, unknown>;
    if (typeof variantId !== "string" || !variantId) return null;
    if (
      typeof quantity !== "number" ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > MAX_QUANTITY_PER_ITEM
    ) {
      return null;
    }
    items.push({
      variantId,
      quantity,
      size: typeof size === "string" && size ? size : undefined,
      color: typeof color === "string" && color ? color : undefined,
    });
  }
  return items;
}

/** The most of one cart line checkout accepts; the cart caps lines at the same number (CartProvider). */
export { MAX_QUANTITY_PER_ITEM };

function getOption(variant: ProductVariant, name: string): string | undefined {
  return variant.selectedOptions?.find(
    (option) => option.name.toLowerCase() === name
  )?.value;
}

type Resolved = { product: SimpleProduct; variant: ProductVariant; size?: string };

/**
 * Resolve the variant the customer actually picked, by color. Clothing is
 * printed on demand in its supported sizes; the chosen size is validated
 * against the garment blank and recorded on the order.
 */
function resolveVariant(
  products: SimpleProduct[],
  item: CartItemInput
): Resolved | { error: string } | null {
  const product = products.find((p) =>
    p.variants.edges.some((v) => isSameId(v.node.id, item.variantId))
  );
  if (!product) return null;

  const allVariants = product.variants.edges.map((v) => v.node);
  const requested = allVariants.find((v) => isSameId(v.id, item.variantId));

  let size: string | undefined;
  if (isClothing(product.productType, product.tags)) {
    // Only accept known sizes: this value ends up in Stripe metadata and the owner's email.
    if (!item.size) return { error: `Choose a size for ${product.title}` };
    if (!getClothingSizes(product).includes(item.size)) {
      return { error: `${item.size.slice(0, 10)} is no longer offered for ${product.title}` };
    }
    // Some sizes are off sale in one color only (White XS while Printful is out of it), and the
    // size comes apart from the variant, so check the pair: never record a size Printful can't make.
    const pickedColor = item.color || (requested && getOption(requested, "color"));
    const sized = allVariants.map((v) => ({
      color: getOption(v, "color"),
      size: getOption(v, "size"),
      available: v.availableForSale,
    }));
    if (!sizesInColor(getClothingSizes(product), sized, pickedColor).includes(item.size)) {
      const inColor = pickedColor ? ` in ${pickedColor.slice(0, 40)}` : "";
      return { error: `${item.size} isn't available${inColor} for ${product.title}` };
    }
    size = item.size;
  }

  // A sold-out variant is never swapped for another one, unless the shopper's color or size
  // points elsewhere (the id is then only a stale pointer, from the product page or from a cart
  // saved before each size had a variant of its own). That size is on sale: checked above.
  const requestedSize = requested && getOption(requested, "size");
  if (
    requested &&
    !requested.availableForSale &&
    (!item.color || getOption(requested, "color") === item.color) &&
    (!size || !requestedSize || requestedSize === size)
  ) {
    return null;
  }

  const variants = allVariants.filter((v) => v.availableForSale);
  const matchColor = variants.some((v) => getOption(v, "color"));
  // With no color given (agents may send only a variant ID), keep the requested variant's color.
  const color = item.color || (requested && getOption(requested, "color"));
  const matchesColor = (variant: ProductVariant) =>
    !matchColor || !color || getOption(variant, "color") === color;

  // Prefer a variant whose size also matches (some products carry sizes in the catalog),
  // so variantId and sku agree with the size recorded on the order.
  const variant =
    (size && variants.find((v) => matchesColor(v) && getOption(v, "size") === size)) ||
    variants.find((v) => isSameId(v.id, item.variantId) && matchesColor(v)) ||
    variants.find(matchesColor);

  return variant ? { product, variant, size } : null;
}

export type CheckoutOptions = {
  baseUrl: string;
  /** Where Stripe sends the shopper afterwards. Default: the shop's own pages. */
  successUrl?: string;
  cancelUrl?: string;
  customerEmail?: string;
  locale?: Stripe.Checkout.SessionCreateParams.Locale;
  /** Extra notes on the order; `source` defaults to "a-ok-shop-catalog". */
  metadata?: Record<string, string>;
  /**
   * Where the checkout came from (app/lib/checkout-labels.ts). Written after `metadata`,
   * so a caller's own notes can't overwrite them.
   */
  labels?: CheckoutLabels;
  idempotencyKey?: string;
  /**
   * Who is checking out, such as the analytics visitor id. When set, the same visitor
   * checking out the same cart again within 30 minutes gets their open session back
   * instead of a new one.
   */
  reuseKey?: string;
  /**
   * Lines the caller has already priced on the server (for example the monthly deal,
   * which isn't in the catalog). They count toward the free-shipping threshold.
   */
  serverPricedLines?: ServerPricedLine[];
  /**
   * Show Stripe's own "keep me updated" box for marketing email (US shops and shoppers only;
   * Stripe decides where it appears and whether it starts ticked). The webhook records an opt-in.
   * For the shop's own checkout pages, not for AI agents.
   */
  collectPromotionsConsent?: boolean;
  /** A European country this order goes to alone (app/lib/europe.ts). Leave out for the US and Canada. */
  shipTo?: EuropeCountry;
  /**
   * The shopper chose express in the cart: the checkout takes US addresses only, charges express
   * (PricedCart.expressCents) and asks for a phone number. Refused for a cart that can't go express.
   */
  express?: boolean;
  /**
   * Offer the optional gift note on Stripe's page (app/lib/gift-message.ts), printed on Printful's
   * packing slip. For checkouts a person fills in; off for the agent API, whose callers don't type one.
   * Never on a cart of downloads alone: there is no packing slip.
   */
  giftMessage?: boolean;
  /**
   * The visitor's country, from their browser (checkout-labels.ts, visitorCountry), or null when unknown.
   * A cart with a download opens only when it is the US or Canada. Leave it out where no person's browser
   * is behind the call (the AI-agent and monthly-deal checkouts): a cart with a download is then refused.
   */
  buyerCountry?: string | null;
};

export type ServerPricedLine = {
  lineItem: Stripe.Checkout.SessionCreateParams.LineItem;
  /** Price of one unit in cents, as set by the server. */
  unitAmountCents: number;
  quantity: number;
  /**
   * What the line is, for where the cart can ship (app/lib/us-only.ts), set by the server like
   * the price. Required, so a server-priced line can't skip the US-only rule.
   */
  shipping: { handle: string; color?: string; title: string };
};

export type PricedCart = {
  lineItems: Stripe.Checkout.SessionCreateParams.LineItem[];
  subtotalCents: number;
  shippingCents: number;
  /**
   * Where this cart can ship: the US only if any line is a color we can't get to Canada in time
   * (us-only.ts), or the one European country it was priced for.
   */
  shippingCountries: ShippingCountry[] | [EuropeCountry];
  /** Each line that ships to the US only, named "Product in Color" (us-only.ts). */
  usOnlyItems: UsOnlyItem[];
  /** Items priced as part of a set (app/lib/sets.ts), and what that took off the subtotal, in cents. */
  setItems: number;
  setSavingCents: number;
  /**
   * Whether checkout offers paid express beside standard shipping. Not on an order for a European
   * country, nor for a cart with a line that has no Printful delivery time on record, or that Printful
   * won't ship express, like the cap (app/lib/delivery-time.ts, expressFor).
   */
  express: boolean;
  /** What express costs for this cart (app/lib/shipping.ts, expressShippingCents); 0 where it isn't offered. */
  expressCents: number;
  /** How many download items the cart holds (shipsNothing): nothing is printed or shipped for them. */
  downloads: number;
  /**
   * True for a cart of downloads alone: no shipping charge, no shipping address and no express.
   * `shippingCountries` is then where the buyer may be (the US and Canada), not where anything goes.
   */
  downloadsOnly: boolean;
};

/**
 * The picture Stripe's page shows beside a line: the product's photo in the chosen colour (else its
 * first garment photo), as a full https address. The catalog keeps photos as paths on this site
 * ("/images/products/..."), which Stripe can't load, so they are joined to the shop's own address.
 * No picture when there is no https address to give, such as on a local server.
 */
export function checkoutImages(
  product: Pick<SimpleProduct, "images">,
  color: string | undefined,
  imageBaseUrl: string | undefined
): string[] {
  const photos = product.images.edges.map((edge) => edge.node);
  const photo =
    (color && photos.find((node) => node.color === color && !node.presentation)) ||
    photos.find((node) => !node.presentation) ||
    photos[0];
  const url = photo?.url;
  if (!url) return [];
  if (url.startsWith("https://")) return [url];
  if (!url.startsWith("/") || url.startsWith("//") || !imageBaseUrl?.startsWith("https://")) return [];
  try {
    const base = new URL(imageBaseUrl);
    return [new URL(url, base.origin).toString()];
  } catch {
    return [];
  }
}

/**
 * Prices the cart from the server-side catalog (never from the client), with shipping.
 * Returns an error message for the shopper if an item can't be sold. `imageBaseUrl`, the shop's own
 * address, lets each line carry its photo to Stripe's page.
 *
 * Items that make a set (two fair-made tees, or a tee and the cap: app/lib/sets.ts) are priced 10%
 * less each. A cart line only partly in a set becomes two lines, one at the set price and one at the
 * full price, both for the same variant, size and colour, so the order still names whole items.
 */
export function priceStoreCart(
  items: CartItemInput[],
  serverPricedLines: ServerPricedLine[] = [],
  shipTo?: EuropeCountry,
  imageBaseUrl?: string
): PricedCart | { error: string } {
  const products = getAllProducts();
  const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [];
  let subtotalCents = 0;
  // Where each line can ship comes from the product and color resolved here, never from the client.
  const shipping: Array<{ handle: string; color?: string; size?: string; title: string }> = [];
  const usOnlyItems: UsOnlyItem[] = [];
  const resolvedLines: Array<Resolved & { unitAmount: number; quantity: number }> = [];
  // Each line's garment type and count, for the express price.
  const pieces: Array<{ productType?: string; quantity: number }> = [];
  // Download items ship nothing: they stay out of `shipping` and `pieces`, so where the order goes and
  // what express costs are decided by the printed items alone.
  let downloads = 0;
  const downloadTitles: string[] = [];

  for (const item of items) {
    const resolved = resolveVariant(products, item);
    if (resolved && "error" in resolved) return { error: resolved.error };
    if (!resolved) {
      // Only the cart's Checkout button sells the hoodie deal, at the deal's own checkout.
      if (isMonthlyDealVariant(item.variantId)) return { error: DEAL_ELSEWHERE_NOTE };
      // Taken off sale (archived, like the all-over prints): name it from the server's record, so the shopper knows what to remove.
      const retired = findCatalogVariant(item.variantId)?.product;
      if (retired?.archived) return { error: `${retired.title} is no longer available. Remove it from your cart.` };
      return { error: "An item in your cart is no longer available" };
    }

    const unitAmount = Math.round(parseFloat(resolved.variant.price.amount) * 100);
    if (!Number.isFinite(unitAmount) || unitAmount <= 0) {
      return { error: "An item in your cart has an invalid price" };
    }
    // A download is one file: one copy per order, as the cart allows (app/lib/shipping.ts, lineQuantityLimit).
    if (shipsNothing(resolved.product)) {
      const copies = item.quantity + resolvedLines.filter((line) => line.variant.id === resolved.variant.id).length;
      if (copies > 1) return { error: `${resolved.product.title} is one file, so an order holds one copy. Change its quantity to 1.` };
    }
    resolvedLines.push({ ...resolved, unitAmount, quantity: item.quantity });
  }

  // Which items make sets, from the products resolved here (never the client's word).
  const inSets = itemsInSets(
    resolvedLines.map((line) => ({
      kind: setKindOf(line.product, products),
      unitCents: line.unitAmount,
      quantity: line.quantity,
    }))
  );
  let setItems = 0;
  let setSavingCents = 0;

  resolvedLines.forEach(({ product, variant, size: resolvedSize, unitAmount, quantity }, index) => {
    const size = resolvedSize || "";
    const variantColor = getOption(variant, "color");
    if (shipsNothing(product)) {
      downloads += quantity;
      downloadTitles.push(product.title);
    } else {
      // The size Printful will make: some sizes reach Canada in time only in some colors (app/lib/us-only.ts).
      shipping.push({ handle: product.handle, color: variantColor, size, title: product.title });
      pieces.push({ productType: product.productType, quantity });
      if (isUsOnly(product.handle, variantColor, size)) {
        usOnlyItems.push(usOnlyItem(product.title, product.handle, variantColor, size));
      }
    }

    const line = (unit: number, count: number): Stripe.Checkout.SessionCreateParams.LineItem => ({
      price_data: {
        currency: "usd",
        product_data: {
          name: `${product.title} - ${[getOption(variant, "color") || variant.title, size]
            .filter(Boolean)
            .join(" / ")}`,
          images: checkoutImages(product, variantColor, imageBaseUrl),
          metadata: {
            size,
            color: getOption(variant, "color") || "",
            variantId: variant.id,
            sku: variant.sku || "",
          },
        },
        unit_amount: unit,
      },
      quantity: count,
    });

    // The items in a set first, at the set price; the rest, if any, at the full price.
    const inSet = inSets[index];
    if (inSet > 0) {
      const setUnit = setUnitCents(unitAmount);
      lineItems.push(line(setUnit, inSet));
      subtotalCents += setUnit * inSet;
      setItems += inSet;
      setSavingCents += (unitAmount - setUnit) * inSet;
    }
    if (quantity > inSet) {
      lineItems.push(line(unitAmount, quantity - inSet));
      subtotalCents += unitAmount * (quantity - inSet);
    }
  });

  for (const line of serverPricedLines) {
    lineItems.push(line.lineItem);
    subtotalCents += line.unitAmountCents * line.quantity;
    const { handle, color, title } = line.shipping;
    shipping.push({ handle, color, title });
    pieces.push({ productType: products.find((product) => product.handle === handle)?.productType, quantity: line.quantity });
    if (isUsOnly(handle, color)) usOnlyItems.push(usOnlyItem(title, handle, color));
  }

  if (lineItems.length === 0) return { error: "No items in cart" };

  if (shipTo) {
    // An order for one European country: every line must be one that may go there, by the product and
    // color resolved here (never the client's word), and it pays that country's shipping. Downloads are
    // sold in the US and Canada only, so none may go either.
    const refused = [
      ...shipping
        .filter((line) => !shipsToEurope(shipTo, line.handle, line.color))
        .map((line) => (line.color ? `${line.title} in ${line.color}` : line.title)),
      ...downloadTitles,
    ];
    if (refused.length > 0) return { error: europeNote(shipTo, refused) };
    return {
      lineItems,
      subtotalCents,
      shippingCents: europeShippingCents(shipTo, subtotalCents),
      shippingCountries: [shipTo],
      usOnlyItems: [],
      setItems,
      setSavingCents,
      express: false,
      expressCents: 0,
      downloads: 0,
      downloadsOnly: false,
    };
  }

  if (shipping.length === 0) {
    // Downloads alone: nothing to ship, so no shipping charge and no express.
    return {
      lineItems,
      subtotalCents,
      shippingCents: 0,
      shippingCountries: [...SHIPPING_COUNTRIES],
      usOnlyItems: [],
      setItems,
      setSavingCents,
      express: false,
      expressCents: 0,
      downloads,
      downloadsOnly: true,
    };
  }

  // The same rule the cart shows its total from (app/lib/free-shipping.ts).
  const shippingCents = standardShippingCents(subtotalCents);

  const shippingCountries = cartShippingCountries(shipping);
  const express = shippingCountries.includes(EXPRESS_COUNTRY) && expressFor(shipping.map((line) => line.handle));
  return {
    lineItems,
    subtotalCents,
    shippingCents,
    shippingCountries,
    usOnlyItems,
    setItems,
    setSavingCents,
    express,
    expressCents: express ? expressShippingCents(pieces) : 0,
    downloads,
    downloadsOnly: false,
  };
}

/** What a dry run returns: what checkout would charge, without opening a Stripe session. */
export type CheckoutQuote = {
  dry_run: true;
  /** What a real call would make. */
  would_create: "stripe_checkout_session";
  currency: "usd";
  line_items: Array<{
    name: string;
    quantity: number;
    unit_amount_cents: number;
    variant_id?: string;
    size?: string;
    color?: string;
  }>;
  subtotal_cents: number;
  shipping_cents: number;
  /** Subtotal plus shipping. Any tax and promotion code are applied on Stripe's page. */
  total_before_tax_cents: number;
  /** Where this cart can ship. The US only when it holds a color we can't get to Canada within two weeks. */
  shipping_countries: string[];
  /** The lines that keep this cart to the US, when there are any. */
  us_only_items?: string[];
  /** What sets took off the subtotal (app/lib/sets.ts), when the cart holds one; the line prices include it. */
  set_saving_cents?: number;
  /** The browser's country, from its IP address. Null when unknown, and for the agent API, where it would be the agent's server. */
  visitor_country: string | null;
  /** Null when the visitor's country is unknown. Shipping depends on the delivery address, not on this. */
  ships_to_visitor_country: boolean | null;
  note: string;
};

/** Prices the cart as checkout would, for a dry run. Creates nothing in Stripe. */
export function quoteStoreCheckout(
  items: CartItemInput[],
  options: {
    country: string | null;
    serverPricedLines?: ServerPricedLine[];
    shipTo?: EuropeCountry;
    /** As for the real checkout (CheckoutOptions): left out where downloads aren't sold, so the dry run refuses them too. */
    buyerCountry?: string | null;
  }
): CheckoutQuote | { error: string } {
  const priced = priceStoreCart(items, options.serverPricedLines, options.shipTo);
  if ("error" in priced) return priced;
  const downloadRefusal = downloadCountryError(priced.downloads, options.buyerCountry);
  if (downloadRefusal) return { error: downloadRefusal };

  return {
    dry_run: true,
    would_create: "stripe_checkout_session",
    currency: "usd",
    line_items: priced.lineItems.map((line) => {
      const data = line.price_data;
      const notes = data?.product_data?.metadata ?? {};
      return {
        name: data?.product_data?.name ?? "",
        quantity: line.quantity ?? 1,
        unit_amount_cents: data?.unit_amount ?? 0,
        ...(notes.variantId ? { variant_id: String(notes.variantId) } : {}),
        ...(notes.size ? { size: String(notes.size) } : {}),
        ...(notes.color ? { color: String(notes.color) } : {}),
      };
    }),
    subtotal_cents: priced.subtotalCents,
    shipping_cents: priced.shippingCents,
    total_before_tax_cents: priced.subtotalCents + priced.shippingCents,
    shipping_countries: [...priced.shippingCountries],
    ...(priced.usOnlyItems.length > 0 ? { us_only_items: Array.from(new Set(priced.usOnlyItems.map((item) => item.name))) } : {}),
    ...(priced.setSavingCents > 0 ? { set_saving_cents: priced.setSavingCents } : {}),
    visitor_country: options.country,
    ships_to_visitor_country: shipsTo(options.country, priced.shippingCountries),
    note: [
      "Dry run: no Stripe session was created and nothing was charged. Send the same request without dry_run to get a checkout link.",
      priced.downloadsOnly
        ? `Nothing in this cart ships: the download link is on the page right after the shopper pays, and in their email. Downloads are sold to buyers in ${regionName(priced.shippingCountries)}. Tax and promotion codes are applied on Stripe's page.`
        : `This cart ships to addresses in ${regionName(priced.shippingCountries)}; the shopper enters the address on Stripe's page. Tax and promotion codes are applied there too.`,
      ...(priced.usOnlyItems.length > 0 ? [usOnlyNote(priced.usOnlyItems)] : []),
      ...(priced.setItems > 0
        ? [`${priced.setItems} items are priced as sets (two tees, or a tee and the cap): ${SET_PERCENT_OFF}% off each, already in the line prices.`]
        : []),
    ].join(" "),
  };
}

/** How long an open session can be handed out again for the same cart. */
const REUSE_WINDOW_SECONDS = 30 * 60;
/** Sessions last 24 hours; don't hand out one that is about to expire. */
const MIN_SECONDS_LEFT = 60 * 60;

/** A short, stable hash of everything that makes a session what it is. */
function fingerprint(reuseKey: string, params: Stripe.Checkout.SessionCreateParams): string {
  return createHash("sha256")
    .update(JSON.stringify([reuseKey, params]))
    .digest("hex")
    .slice(0, 32);
}

/** An open session made for this fingerprint in the last 30 minutes, if any. */
async function findOpenSession(
  stripe: Stripe,
  cartFingerprint: string
): Promise<Stripe.Checkout.Session | null> {
  const now = Math.floor(Date.now() / 1000);
  // A short time limit: if Stripe is slow to answer, make a new session instead of waiting.
  const recent = await stripe.checkout.sessions.list(
    {
      status: "open",
      created: { gte: now - REUSE_WINDOW_SECONDS },
      limit: 100,
    },
    { timeout: 3000 }
  );
  return (
    recent.data.find(
      (session) =>
        session.metadata?.cart_fingerprint === cartFingerprint &&
        session.status === "open" &&
        Boolean(session.url) &&
        session.expires_at - now > MIN_SECONDS_LEFT
    ) ?? null
  );
}

/** The catalog variant id a checkout line carries in its product metadata, or "" when it has none. */
function lineVariantId(line: Stripe.Checkout.SessionCreateParams.LineItem): string {
  const id = line.price_data?.product_data?.metadata?.variantId;
  return typeof id === "string" ? id : "";
}

/** A cart of downloads alone ships nothing: Stripe asks for the billing address in place of a shipping one. */
const DOWNLOADS_ONLY_ADDRESS: Partial<Stripe.Checkout.SessionCreateParams> = { billing_address_collection: "required" };

/**
 * Why a cart with downloads can't check out here, or null when it can (or holds none): downloads are
 * sold only through the shop's own checkout (`buyerCountry` given), to visitors in the US and Canada.
 * An unknown country is refused too.
 */
export function downloadCountryError(downloads: number, buyerCountry: string | null | undefined): string | null {
  if (downloads === 0) return null;
  if (buyerCountry === undefined) return DOWNLOAD_SHOP_ONLY_NOTE;
  const country = normaliseCountry(buyerCountry);
  return country && (SHIPPING_COUNTRIES as readonly string[]).includes(country) ? null : DOWNLOAD_COUNTRY_NOTE;
}

/**
 * Prices the cart from the server-side catalog (never from the client) and creates the
 * Stripe Checkout Session, or hands back the visitor's open one for the same cart (see
 * `reuseKey`). Returns an error message for the shopper if an item can't be sold.
 */
export async function createStoreCheckoutSession(
  stripe: Stripe,
  items: CartItemInput[],
  options: CheckoutOptions
): Promise<{ session: Stripe.Checkout.Session; reused: boolean } | { error: string }> {
  // Check if Stripe Tax is enabled (requires tax registration in Stripe Dashboard)
  const automaticTaxEnabled = process.env.STRIPE_AUTOMATIC_TAX_ENABLED === "true";

  const priced = priceStoreCart(items, options.serverPricedLines, options.shipTo, options.baseUrl);
  if ("error" in priced) return priced;
  const { lineItems, shippingCents, shippingCountries, usOnlyItems, express, expressCents, downloadsOnly } = priced;
  const downloadRefusal = downloadCountryError(priced.downloads, options.buyerCountry);
  if (downloadRefusal) return { error: downloadRefusal };
  // Express, as chosen in the cart, and only for a cart that can go express.
  if (options.express && !express) {
    return { error: "Express isn't offered for this order. Untick Express in your cart to check out with standard shipping." };
  }
  const expressOrder = options.express === true;
  // The business days to allow for placing this order with Printful: 0 only when every item can reach
  // Printful with nobody placing it, and never for express, which Printful may not offer when the order
  // is sent (checkoutPlacingDays, app/lib/placing-days.ts). The delivery note and the express estimate
  // both count it, so neither promises fewer days than the order takes.
  const placingDays = checkoutPlacingDays(lineItems.map(lineVariantId), expressOrder);
  const customFields = [...(options.giftMessage && !downloadsOnly ? [giftMessageField()] : [])];
  const addressNote = expressOrder
    ? `Express ships to US addresses only.${
        (shippingCountries as readonly string[]).includes("CA") ? " To send this order to Canada, go back to your cart and untick Express." : ""
      }`
    : usOnlyItems.length > 0
      ? usOnlyNote(usOnlyItems)
      : null;

  // Stripe's address form offers only these countries, so a cart with a US-only color can't be sent to
  // Canada, an express order goes to the US alone, and an order priced for a European country can't go
  // anywhere else, whatever the browser said. One rate: express where the cart chose it, else standard.
  // The express estimate counts the wait to place the order, as every stated time does. A cart of
  // downloads alone has neither: Stripe asks for the billing address instead.
  const shippingParams = (): Partial<Stripe.Checkout.SessionCreateParams> => ({
    shipping_address_collection: {
      allowed_countries: expressOrder ? [EXPRESS_COUNTRY] : [...shippingCountries],
    },
    shipping_options: [
      expressOrder
        ? {
            shipping_rate_data: {
              type: "fixed_amount" as const,
              display_name: "Express (US addresses only)",
              fixed_amount: { amount: expressCents, currency: "usd" },
              delivery_estimate: {
                minimum: { unit: "business_day" as const, value: EXPRESS_BUSINESS_DAYS.fastest },
                maximum: { unit: "business_day" as const, value: expressLongestBusinessDays(placingDays) },
              },
              metadata: { [SHIPPING_SPEED_KEY]: EXPRESS_SPEED },
            },
          }
        : {
            shipping_rate_data: {
              type: "fixed_amount" as const,
              display_name: shippingCents > 0 ? "Standard shipping" : "Free shipping",
              fixed_amount: { amount: shippingCents, currency: "usd" },
            },
          },
    ],
  });

  const params: Stripe.Checkout.SessionCreateParams = {
    line_items: lineItems,
    mode: "payment",
    success_url:
      options.successUrl || `${options.baseUrl}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: options.cancelUrl || `${options.baseUrl}/products`,
    ...(downloadsOnly ? DOWNLOADS_ONLY_ADDRESS : shippingParams()),
    // Stripe's own phone field, which it requires, on express orders only: Printful's express needs a
    // phone number. Standard buyers aren't asked.
    ...(expressOrder && { phone_number_collection: { enabled: true } }),
    // Lets shoppers enter the code they win in Run, Human, Run! (created by /api/discount).
    allow_promotion_codes: true,
    customer_creation: "always",
    customer_email: options.customerEmail,
    locale: options.locale,
    // The analytics visitor id, so a Stripe order can be matched to the visit.
    client_reference_id: options.labels?.posthog_distinct_id,
    metadata: {
      source: "a-ok-shop-catalog",
      ...options.metadata,
      ...options.labels,
      // How many items were priced as sets (app/lib/sets.ts), so set sales can be counted in Stripe.
      ...(priced.setItems > 0 && { set_items: String(priced.setItems) }),
    },
    // Only enable automatic tax if configured in Stripe Dashboard
    ...(automaticTaxEnabled && {
      automatic_tax: {
        enabled: true,
      },
    }),
    ...(customFields.length > 0 && { custom_fields: customFields }),
    // Custom branding
    custom_text: {
      ...(addressNote && { shipping_address: { message: addressNote } }),
      submit: {
        // A US-only cart reads the US time alone: nothing about Canada, where it can't go; a
        // European order reads its own country's time; an express order, the express time. The wait
        // to place the order drops out only when this cart can reach Printful with nobody placing it.
        // A cart of downloads alone has nothing to deliver: the line says where the link comes.
        message: downloadsOnly ? DOWNLOAD_CHECKOUT_NOTE : checkoutDeliveryNote(placingDays, shippingCountries, expressOrder),
      },
    },
  };

  // The opt-in box is part of what the session is, so it is part of the reuse fingerprint.
  const consentParams: Stripe.Checkout.SessionCreateParams | null = options.collectPromotionsConsent
    ? { ...params, consent_collection: PROMOTIONS_CONSENT }
    : null;

  if (options.reuseKey) {
    // Where the Back arrow leads depends on the page the shopper left from; the same cart from another
    // page is still the same checkout, so it doesn't count toward reuse. The opt-in box does count.
    const cartFingerprint = fingerprint(options.reuseKey, { ...(consentParams ?? params), cancel_url: undefined });
    params.metadata = { ...params.metadata, cart_fingerprint: cartFingerprint };
    try {
      const open = await findOpenSession(stripe, cartFingerprint);
      if (open) return { session: open, reused: true };
    } catch (error) {
      // Reuse is a nicety: if the lookup fails, make a new session as before.
      console.error("Couldn't look up open checkout sessions:", error instanceof Error ? error.message : error);
    }
  }

  // The shop's name, badge and colours on Stripe's page, added after the fingerprint so how the page
  // looks doesn't change which open checkout a cart reuses. Opens without them if Stripe refuses them.
  const refusedAt = promotionsRefusedAt.get(stripe);
  if (consentParams && (refusedAt === undefined || Date.now() - refusedAt >= ASK_AGAIN_AFTER_MS)) {
    try {
      const session = await createBrandedCheckoutSession(
        stripe,
        // Spread again so the fingerprint label added above is on this session too.
        { ...params, consent_collection: PROMOTIONS_CONSENT },
        options.idempotencyKey ? `${options.idempotencyKey}:consent` : undefined
      );
      return { session, reused: false };
    } catch (error) {
      // If Stripe won't offer the box on this account, sell without it rather than fail checkout.
      if (!isConsentParamError(error)) throw error;
      promotionsRefusedAt.set(stripe, Date.now());
      console.error("Checkout: Stripe refused the marketing consent box; continuing without it:", errorForLog(error));
    }
  }

  const session = await createBrandedCheckoutSession(stripe, params, options.idempotencyKey);

  return { session, reused: false };
}

/**
 * True when Stripe refused the opt-in box. Some refusals name the field in `param`; the one for an
 * account that hasn't accepted Stripe's terms for the box ("To set `consent_collection.promotions`,
 * please visit … to agree to the Terms of Service.") names no param, only the field in its message.
 */
function isConsentParamError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { type, param, message } = error as { type?: unknown; param?: unknown; message?: unknown };
  if (typeof param === "string") return param.startsWith("consent_collection");
  return type === "StripeInvalidRequestError" && typeof message === "string" && message.includes("consent_collection");
}
