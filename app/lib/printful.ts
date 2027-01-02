import { createHash, createHmac, timingSafeEqual } from "crypto";
import { findCatalogVariant, type PrintfulDesign, type PrintfulLibraryFile } from "@/app/lib/catalog";
import { MONTHLY_DEAL_PRINTFUL, isMonthlyDealVariant, monthlyDealVariantId } from "@/app/lib/monthly-deal";
import { getClothingSizes, isClothing } from "@/app/lib/sizes";
import { SITE_URL } from "@/app/lib/site";
import { cleanGiftMessage, giftMessageStretches } from "@/app/lib/gift-message";
import { hideStretches, stretchesOf, type HiddenStretch } from "@/app/lib/log-safe";
import { EXPRESS_COUNTRY } from "@/app/lib/shipping";
import { hasKnownSize, sizedPrint, type SizedPrint } from "@/app/lib/tee-print";
import type { DraftCheck } from "@/app/lib/draft-check";

/*
 * Sends a paid order to Printful, so nobody has to place it by hand.
 *
 * Each catalog variant's SKU is "printful-<id>": the Printful catalog variant (blank, colour and
 * size). The product's `printful` field in product-catalog.json says which print file goes on which
 * colour; Printful fetches the file from a signed link to the private print-files archive
 * (app/api/printful/print-file). Printful reuses a file it already fetched from the same address, so
 * the link names the file's version, and a mended print gets a new address (withFileVersions).
 * All-over prints are sent as a Printful product template instead, and art that lives only in the
 * owner's Printful file library as that file's id (`libraryFile`).
 * For a tee's front, the file sent is a 12 x 16 inch copy of the catalog's, with the size that fills
 * Printful's print area (app/lib/tee-print.ts, which has the sizes of the other prints too).
 * A design printed on the back as well (`backFiles`) sends that colour's back file as the "back"
 * placement beside the front one.
 * Embroidered caps send their file as the "embroidery_front" placement, with the design's thread
 * colours as the item's `thread_colors` option and `embroidery_type` "flat", as Printful's v1
 * catalog (product 1686) and its hat order example give them.
 *
 * Express: an order the buyer paid express for (app/lib/shipping.ts) asks Printful's shipping rates for
 * that very parcel and address, and goes with the rate Printful calls Express. Printful's order docs
 * name no fixed method id for it, so none is guessed. With no such rate offered, no phone number
 * (Printful's express needs one), or an address outside the US (express was priced for US
 * addresses), the order goes to the owner by hand, saying why: never quietly as standard.
 *
 * Safety rules:
 * - Never twice: the Printful order's external id comes from the Stripe payment, and the order is
 *   looked up by that id before it is created, and again after any error.
 * - Never lost: every outcome is returned for the owner's email; the webhook retries failures. An "OK"
 *   whose answer can't be read (empty, cut off, no order id) is a failure too, and so is a slow one.
 * - Never after a hand-off: once the owner has been told to place an order by hand, a later
 *   delivery of the same payment never sends it to Printful (SendOptions.handedOff).
 * - Never once the money went back: right before an order is made, its payment is read again
 *   (SendOptions.paymentProblem). One refunded in full is dropped; one refunded in part or disputed is
 *   the owner's to decide; and while Stripe can't be read, the order waits like after a Printful
 *   failure. The payment is read once more after the order is made, so the owner hears of a refund that
 *   came in between.
 * - Always made as a draft. With PRINTFUL_AUTO_CONFIRM "true", the shop then looks at the draft itself and
 *   confirms it only if it is right (app/lib/draft-check.ts); otherwise the owner confirms it. Off without
 *   PRINTFUL_API_TOKEN or without REDIS_URL (the webhook needs Redis to remember what it has told the
 *   owner); Stripe test-mode orders are skipped unless PRINTFUL_SEND_TEST_ORDERS is "true", and then only
 *   ever drafts.
 */

const PRINTFUL_API = "https://api.printful.com";
const REQUEST_TIMEOUT_MS = 25_000;
/** For all of one order's calls together, so the webhook still has time to email the owner (its maxDuration is 60 s). */
const ORDER_TIMEOUT_MS = 40_000;

/** The parts of a paid order Printful needs. The webhook's Order has these and more. */
export type FulfilmentOrder = {
  sessionId: string;
  paymentIntentId: string | null;
  livemode: boolean;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  shippingName: string;
  shippingAddress: {
    line1?: string | null;
    line2?: string | null;
    city?: string | null;
    state?: string | null;
    postal_code?: string | null;
    country?: string | null;
  } | null;
  items: Array<{
    name: string;
    quantity: number;
    size: string;
    color: string;
    variantId: string;
    sku: string;
    /** What the customer paid for this line, in cents, after any discount. */
    amountTotal: number;
  }>;
  /** The buyer's gift note (app/lib/gift-message.ts), printed on the packing slip. "" or absent: none. */
  giftMessage?: string;
  /** The buyer paid for express shipping: Printful must ship it express. */
  express?: boolean;
};

export type PrintfulSettings = {
  /** Printful private token. Without it, nothing is sent. */
  token?: string;
  /**
   * REDIS_URL is set. Without it nothing is sent either: the webhook can't remember that it told
   * the owner "retrying" or "place it by hand", so a later run could leave an order unplaced with
   * nobody told, or send Printful an order the owner was told to place by hand.
   */
  redis: boolean;
  /**
   * Which Printful store to use, for an account-level token. Optional: without it, the shop asks
   * Printful for the token's stores when a call needs one, and uses the one store (printfulFetch).
   */
  storeId?: string;
  /** "true": the shop checks each draft and confirms it, which charges for it (draft-check.ts). Otherwise the owner does. */
  autoConfirm: boolean;
  /** "true": Stripe test-mode orders are sent too, always as drafts. */
  sendTestOrders: boolean;
  /** Where Printful fetches print files: a copy of the archive at this address (which can't name a file's version)… */
  fileBaseUrl?: string;
  /** …or the private archive itself, through the shop's signed link (needs a read-only GitHub token). */
  printFilesToken?: string;
  siteUrl: string;
};

export function printfulSettings(env: Record<string, string | undefined> = process.env): PrintfulSettings {
  const text = (value: string | undefined) => value?.trim() || undefined;
  return {
    token: text(env.PRINTFUL_API_TOKEN),
    redis: Boolean(text(env.REDIS_URL)),
    storeId: text(env.PRINTFUL_STORE_ID),
    autoConfirm: env.PRINTFUL_AUTO_CONFIRM?.trim() === "true",
    sendTestOrders: env.PRINTFUL_SEND_TEST_ORDERS?.trim() === "true",
    fileBaseUrl: text(env.PRINTFUL_FILE_BASE_URL),
    printFilesToken: text(env.PRINT_FILES_GITHUB_TOKEN),
    siteUrl: SITE_URL,
  };
}

/* ------------------------------------------------------------------ external id */

const EXTERNAL_ID = /^[A-Za-z0-9_-]{1,32}$/;

/**
 * The Printful order's external id: the same for every retry of one paid order, so Printful never
 * gets it twice. Printful allows up to 32 letters, digits, dashes and underscores, which fits a
 * Stripe payment id (pi_…). A Checkout Session id is longer, so one without a payment (a 100%
 * discount) uses a hash of it.
 */
export function printfulExternalId(order: Pick<FulfilmentOrder, "sessionId" | "paymentIntentId">): string {
  if (order.paymentIntentId && EXTERNAL_ID.test(order.paymentIntentId)) return order.paymentIntentId;
  if (EXTERNAL_ID.test(order.sessionId)) return order.sessionId;
  return `cs_${createHash("sha256").update(order.sessionId).digest("hex").slice(0, 29)}`;
}

/** The lock every run holds while it looks up or creates this order in Printful, or records its hand-off. */
export function printfulLockKey(order: Pick<FulfilmentOrder, "sessionId" | "paymentIntentId">): string {
  return `printful:${printfulExternalId(order)}`;
}

/** Remembers (runOnce) that the owner was told to place this order by hand, so the shop never sends it to Printful. */
export function printfulHandOffKey(order: Pick<FulfilmentOrder, "sessionId">): string {
  return `printful-handed-off:${order.sessionId}`;
}

/** Remembers (runOnce) that the owner was told that the shop is retrying this order, before the email that says so. */
export function printfulRetryingKey(order: Pick<FulfilmentOrder, "sessionId">): string {
  return `printful-retrying:${order.sessionId}`;
}

/* ------------------------------------------------------------------ print-file links */

/** A print file's path in the archive: merch/<run>/<file>.png or .jpg, nothing else. */
export function isPrintFilePath(path: string): boolean {
  const parts = path.split("/");
  return (
    parts.length === 3 &&
    parts[0] === "merch" &&
    parts.slice(1).every((part) => /^[A-Za-z0-9._-]+$/.test(part) && part !== "." && part !== "..") &&
    /\.(png|jpe?g)$/i.test(parts[2])
  );
}

/** The archive commit that last changed the file: the link gives the file exactly as that commit left it. */
const COMMIT_VERSION = /^[0-9a-f]{40}$/;
/** One order's own link, for when GitHub couldn't name the commit: it gives the newest file, and no other order shares it. */
const ORDER_VERSION = /^order-[A-Za-z0-9_-]{1,32}$/;

/** What a print-file link may name as its file's version. */
export function isPrintFileVersion(version: string): boolean {
  return COMMIT_VERSION.test(version) || ORDER_VERSION.test(version);
}

/** The archive commit to read a link's file at, or undefined for the newest file. */
export function printFileCommit(version: string | undefined): string | undefined {
  return version && COMMIT_VERSION.test(version) ? version : undefined;
}

function linkKey(secret: string): Buffer {
  return createHash("sha256").update(`a-ok print-file link\n${secret}`).digest();
}

/**
 * Signature that lets Printful (and only someone with the link) fetch one print file, in the one version
 * the link names. Neither a path nor a version can hold a line break, so no two pairs sign the same text.
 */
export function signPrintFilePath(path: string, secret: string, version?: string): string {
  return createHmac("sha256", linkKey(secret)).update(version === undefined ? path : `${path}\n${version}`).digest("base64url");
}

export function verifyPrintFilePath(path: string, signature: string, secret: string, version?: string): boolean {
  const expected = Buffer.from(signPrintFilePath(path, secret, version));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** The address Printful fetches a print file from, or null when no file source is set up. */
export function printFileUrl(path: string, settings: PrintfulSettings, version?: string): string | null {
  if (settings.fileBaseUrl) {
    return `${settings.fileBaseUrl.replace(/\/+$/, "")}/${path.split("/").map(encodeURIComponent).join("/")}`;
  }
  if (settings.printFilesToken) {
    const sig = signPrintFilePath(path, settings.printFilesToken, version);
    const query = new URLSearchParams({ path, sig, ...(version === undefined ? {} : { v: version }) });
    return `${settings.siteUrl}/api/printful/print-file?${query.toString()}`;
  }
  return null;
}

/**
 * The order with each print-file link naming its file's version. Printful's docs say it reuses a file it
 * already has from the same address, so a mended print must have a new address to reach the shirt, while
 * an unchanged one keeps its address. The version is asked for as the order is sent: the archive changes
 * without the shop being deployed, so nothing kept in the shop could be sure to be up to date. When
 * GitHub can't name it, the link is this order's own: the order still goes, and never on an old copy.
 */
async function withFileVersions(
  request: PrintfulOrderRequest,
  settings: PrintfulSettings,
  fileVersion: NonNullable<SendOptions["fileVersion"]>
): Promise<PrintfulOrderRequest> {
  if (settings.fileBaseUrl) return request;
  const asked = new Map<string, Promise<string>>();
  const versionOf = (path: string) => {
    const version =
      asked.get(path) ??
      fileVersion(path)
        .catch(() => null)
        .then((commit) => (commit && COMMIT_VERSION.test(commit) ? commit : `order-${request.external_id}`));
    asked.set(path, version);
    return version;
  };
  const withVersion = async (file: PrintfulItemFile): Promise<PrintfulItemFile> => {
    if (!("url" in file)) return file;
    const path = new URL(file.url).searchParams.get("path") ?? "";
    return { ...file, url: printFileUrl(path, settings, await versionOf(path)) ?? file.url };
  };
  const items = await Promise.all(
    request.items.map(async (item) => (item.files ? { ...item, files: await Promise.all(item.files.map(withVersion)) } : item))
  );
  return { ...request, items };
}

/* ------------------------------------------------------------------ embroidery */

/**
 * Printful's standard embroidery threads, by the hex code its API takes for each (1839 Red is
 * #CC3333). The list is Printful's own, as its order API quotes it when an embroidered item's
 * `thread_colors` option is missing or wrong. A design may use up to six of them.
 */
export const PRINTFUL_THREAD_COLORS: readonly string[] = [
  "#FFFFFF", "#000000", "#96A1A8", "#A67843", "#FFCC00", "#E25C27", "#CC3366", "#CC3333",
  "#660000", "#333366", "#005397", "#3399FF", "#6B5294", "#01784E", "#7BA35A",
];

const MAX_THREAD_COLORS = 6;

/** The design's thread colours as Printful names them, or null when any is missing or not on its list. */
export function printfulThreadColors(colors: readonly string[] | undefined): string[] | null {
  const wanted = (colors ?? []).map((color) => color.trim().toUpperCase());
  if (wanted.length === 0 || wanted.length > MAX_THREAD_COLORS) return null;
  return wanted.every((color) => PRINTFUL_THREAD_COLORS.includes(color)) ? Array.from(new Set(wanted)) : null;
}

/* ------------------------------------------------------------------ order mapping */

export type PrintfulItem = {
  variant_id: number;
  quantity: number;
  name?: string;
  retail_price?: string;
  files?: PrintfulItemFile[];
  /** Item options, such as an embroidery's thread colours and type. */
  options?: Array<{ id: string; value: string | string[] }>;
  product_template_id?: number;
};

/** A print file as Printful's order takes it: fetched from a link, or already in the owner's file library. */
export type PrintfulItemFile =
  | {
      type: string;
      url: string;
      /** Absent: Printful fits the file to its area. Given for a file that fills the area exactly (app/lib/tee-print.ts). */
      position?: PrintfulLibraryFile["position"] & { limit_to_print_area: true };
    }
  | { type: string; id: number; position: PrintfulLibraryFile["position"] & { limit_to_print_area: true } };

export type PrintfulOrderRequest = {
  external_id: string;
  /** "STANDARD", or the id of the rate Printful offers as Express for this order (expressRate). */
  shipping: string;
  recipient: {
    name: string;
    address1: string;
    address2?: string;
    city: string;
    state_code?: string;
    country_code: string;
    zip: string;
    phone?: string;
    email?: string;
  };
  items: PrintfulItem[];
  /**
   * The buyer's gift note, as the packing slip's message. Printful's v1 docs describe it as the packing
   * slip message from the store settings, which an order can override; they give no length limit.
   * Only the message is sent, so the slip's email, phone and logo should stay as the store has them
   * (the docs suggest this, but don't say it outright). Printful also takes a separate `gift`
   * object (subject and message) that prints on the slip; it isn't used.
   */
  packing_slip?: { message: string };
};

export type PrintfulPlan =
  /**
   * `express`: ship by Printful's Express rate, looked up when the order is sent. `unsized`: the items with a
   * print whose size the shop doesn't know (hasKnownSize), which it may send but never confirms.
   */
  | { kind: "order"; request: PrintfulOrderRequest; express: boolean; unsized: string[] }
  | { kind: "nothing-to-ship" }
  | { kind: "by-hand"; reasons: string[] };

/** Countries where Printful needs a state or province code. */
const NEEDS_STATE = new Set(["US", "CA", "AU"]);

function option(options: Array<{ name: string; value: string }> | undefined, name: string): string | undefined {
  return options?.find((o) => o.name.toLowerCase() === name)?.value;
}

/** An item to send, `unsized` when it has a print whose size the shop doesn't know, or why it can't be sent. */
type MappedItem = { item: PrintfulItem; unsized?: boolean } | { reason: string };

/** One order line as a Printful item, null for a line with nothing to ship, or the reason it can't be sent. */
function mapLine(line: FulfilmentOrder["items"][number], settings: PrintfulSettings): MappedItem | null {
  const label = line.name || "An item";
  if (isMonthlyDealVariant(line.variantId)) return mapMonthlyDealLine(line, label, settings);
  const found = findCatalogVariant(line.variantId);
  if (!found) return { reason: `${label}: not found in the shop's catalog` };
  const { product, variant } = found;

  if ((product.tags ?? []).some((tag) => tag.toLowerCase() === "digital")) return null;

  const sku = variant.sku ?? "";
  const printfulVariant = /^printful-(\d+)$/.exec(sku)?.[1];
  if (!printfulVariant) return { reason: `${label}: has no Printful variant in the catalog` };
  if (line.sku && line.sku !== sku) {
    return { reason: `${label}: the order's SKU ${line.sku} no longer matches the catalog's ${sku}` };
  }

  // The variant must be exactly what the customer picked, or Printful prints the wrong thing.
  const variantSize = option(variant.selectedOptions, "size");
  const variantColor = option(variant.selectedOptions, "color");
  if (isClothing(product.productType, product.tags)) {
    if (!line.size || !getClothingSizes(product).includes(line.size)) {
      return { reason: `${label}: size ${line.size || "(none)"} isn't made on this garment` };
    }
    if (variantSize !== line.size) {
      return { reason: `${label}: the catalog variant is size ${variantSize ?? "(none)"}, the order says ${line.size}` };
    }
  }
  if (line.color && variantColor && line.color !== variantColor) {
    return { reason: `${label}: the catalog variant is ${variantColor}, the order says ${line.color}` };
  }

  const design = product.printful;
  if (!design) return { reason: `${label}: no print file on record for ${product.handle}` };
  return printfulItem(line, label, Number(printfulVariant), design, variantColor ?? line.color, product.productType === "Hoodies", settings);
}

/**
 * A monthly-deal line (app/lib/monthly-deal.ts, MONTHLY_DEAL_PRINTFUL): its Printful variant is looked up by the
 * line's own size and colour, which must be the ones its deal line id names, or the line goes by hand.
 */
function mapMonthlyDealLine(
  line: FulfilmentOrder["items"][number],
  label: string,
  settings: PrintfulSettings
): MappedItem {
  const { size, color } = line;
  if (!size || !color || line.variantId !== monthlyDealVariantId(size, color)) {
    return { reason: `${label}: the monthly deal line's size and colour don't match what was bought` };
  }
  const sizes = Object.prototype.hasOwnProperty.call(MONTHLY_DEAL_PRINTFUL.variants, color) ? MONTHLY_DEAL_PRINTFUL.variants[color] : undefined;
  const variantId = sizes && Object.prototype.hasOwnProperty.call(sizes, size) ? sizes[size] : undefined;
  if (!variantId || !Number.isSafeInteger(variantId)) {
    return { reason: `${label}: the monthly deal has no Printful variant on record for ${color} ${size}` };
  }
  return printfulItem(line, label, variantId, MONTHLY_DEAL_PRINTFUL.design, color, true, settings);
}

/** A file's size and place as Printful takes them, for one that has them on record. */
const positionOf = (print: SizedPrint | null) =>
  print?.position ? { position: { ...print.position, limit_to_print_area: true as const } } : {};

/** The Printful item for one line once its Printful variant and design are known, or why it can't be sent. */
function printfulItem(
  line: FulfilmentOrder["items"][number],
  label: string,
  printfulVariant: number,
  design: PrintfulDesign,
  color: string,
  isHoodie: boolean,
  settings: PrintfulSettings
): MappedItem {
  const item: PrintfulItem = {
    variant_id: printfulVariant,
    quantity: line.quantity,
    name: line.name,
    retail_price: (line.amountTotal / Math.max(line.quantity, 1) / 100).toFixed(2),
  };

  if (design.template) return { item: { ...item, product_template_id: design.template } };
  if (design.placement === "all-over") {
    return { reason: `${label}: an all-over print needs its design saved in Printful as a product template` };
  }
  if (design.placement !== "front" && design.placement !== "embroidery_front") {
    return { reason: `${label}: the shop doesn't know how to send a ${String(design.placement)} design to Printful` };
  }

  // Embroidery: Printful stitches the file in the thread colours the order names, so an order with none,
  // or one off its standard list, goes by hand rather than as something Printful would guess at.
  let options: PrintfulItem["options"];
  if (design.placement === "embroidery_front") {
    const threads = printfulThreadColors(design.threadColors);
    if (!threads) return { reason: `${label}: its embroidery has no thread colours from Printful's standard list on record` };
    options = [
      { id: "embroidery_type", value: "flat" },
      { id: "thread_colors", value: threads },
    ];
  }

  if (design.backFiles && design.placement !== "front") {
    return { reason: `${label}: a back print goes only with a front print` };
  }
  if (design.backFiles && design.libraryFile) {
    return { reason: `${label}: a back print isn't sent with a Printful library file` };
  }

  if (design.libraryFile) {
    const { id, position } = design.libraryFile;
    if (!Number.isSafeInteger(id) || id <= 0) return { reason: `${label}: the Printful library file id ${id} isn't valid` };
    return { item: { ...item, files: [{ type: "front", id, position: { ...position, limit_to_print_area: true } }] } };
  }

  const path = design.files[color];
  if (!path) return { reason: `${label}: no print file on record for ${color}` };
  if (!isPrintFilePath(path)) return { reason: `${label}: the print file path ${path} isn't in the archive's merch folder` };
  const print = sizedPrint(design.placement, path);
  let unsized = !hasKnownSize(design.placement, path, isHoodie);
  const url = printFileUrl(print?.path ?? path, settings);
  if (!url) return { reason: "Print files can't be reached: set PRINT_FILES_GITHUB_TOKEN (or PRINTFUL_FILE_BASE_URL)" };
  const files: PrintfulItemFile[] = [{ type: design.placement, url, ...positionOf(print) }];

  // A design printed on the back too: that colour's back file, or the whole line goes by hand.
  if (design.backFiles) {
    const backPath = design.backFiles[color];
    if (!backPath) return { reason: `${label}: no back print file on record for ${color}` };
    if (!isPrintFilePath(backPath)) return { reason: `${label}: the back print file path ${backPath} isn't in the archive's merch folder` };
    const backUrl = printFileUrl(backPath, settings);
    if (!backUrl) return { reason: "Print files can't be reached: set PRINT_FILES_GITHUB_TOKEN (or PRINTFUL_FILE_BASE_URL)" };
    files.push({ type: "back", url: backUrl, ...positionOf(sizedPrint("back", backPath)) });
    unsized ||= !hasKnownSize("back", backPath, isHoodie);
  }
  return { item: { ...item, files, ...(options ? { options } : {}) }, unsized };
}

/**
 * The Printful order for a paid order, or why it has to be placed by hand. All or nothing: if any
 * line can't be sent, none is, so a parcel is never split between Printful and a hand order.
 */
export function planPrintfulOrder(order: FulfilmentOrder, settings: PrintfulSettings): PrintfulPlan {
  const reasons: string[] = [];
  const items: PrintfulItem[] = [];
  const unsized: string[] = [];
  for (const line of order.items) {
    const mapped = mapLine(line, settings);
    if (mapped === null) continue;
    if ("reason" in mapped) {
      reasons.push(mapped.reason);
      continue;
    }
    items.push(mapped.item);
    if (mapped.unsized) unsized.push(line.name || "an item");
  }
  if (!reasons.length && !items.length) return { kind: "nothing-to-ship" };

  const address = order.shippingAddress;
  const country = address?.country?.toUpperCase() ?? "";
  const name = order.shippingName || order.customerName;
  if (!address?.line1 || !address.city || !address.postal_code || !country || !name) {
    reasons.push("The order has no complete shipping address");
  } else if (NEEDS_STATE.has(country) && !address.state) {
    reasons.push("The shipping address has no state or province");
  }
  if (order.express && country && country !== EXPRESS_COUNTRY) {
    reasons.push(
      `The buyer paid for Express, which is priced for US addresses, but the address is in ${country}. Check in Printful whether it offers Express there and at what cost before placing it`
    );
  }
  if (order.express && !order.customerPhone) {
    reasons.push("The buyer paid for Express but gave no phone number, which Printful's Express needs");
  }
  if (reasons.length) return { kind: "by-hand", reasons: Array.from(new Set(reasons)) };
  // Cleaned again here, so nothing but plain text of the right length ever reaches the slip.
  const giftMessage = cleanGiftMessage(order.giftMessage);

  return {
    kind: "order",
    express: Boolean(order.express),
    unsized,
    request: {
      external_id: printfulExternalId(order),
      shipping: "STANDARD",
      recipient: {
        name,
        address1: address!.line1!,
        ...(address!.line2 ? { address2: address!.line2 } : {}),
        city: address!.city!,
        // An agent may write the code in small letters (app/api/mpp/purchase/route.ts).
        ...(address!.state ? { state_code: NEEDS_STATE.has(country) ? address!.state.toUpperCase() : address!.state } : {}),
        country_code: country,
        zip: address!.postal_code!,
        ...(order.customerPhone ? { phone: order.customerPhone } : {}),
        ...(order.customerEmail ? { email: order.customerEmail } : {}),
      },
      items,
      ...(giftMessage ? { packing_slip: { message: giftMessage } } : {}),
    },
  };
}

/* ------------------------------------------------------------------ Printful API */

export class PrintfulError extends Error {
  /** HTTP status, or 0 when Printful didn't answer (the request may still have gone through). */
  readonly status: number;
  /** Worth trying again later (Printful busy or down, or a token problem the owner can fix). */
  readonly retry: boolean;

  constructor(message: string, status: number) {
    super(message);
    this.name = "PrintfulError";
    this.status = status;
    this.retry = status === 0 || status === 401 || status === 403 || status === 408 || status === 409 || status === 429 || status >= 500;
  }
}

/**
 * A print-file link's signature (base64url of a SHA-256 HMAC): it lets anyone with it fetch that file.
 * Also when the link is written escaped, as JSON (`&sig=`, `sig=`), URL-encoded once or
 * twice (`%26sig%3D`, `%2526sig%253D`) or with HTML codes (`&sig&#61;`), and in any case: so "sig"
 * only needs no letter before it, not a word break, or only an escape's letter (`\\nsig=`).
 */
const LINK_SIGNATURE = /(?<=^|[^A-Za-z]|\\[bfnrt])sig(=|%3D|%253D|\\u003D|&#61;|&#x3D;)[A-Za-z0-9_-]{20,}/gi;

/** Where the key, the print-files token and any print-file link's signature stand in Printful's text. */
function printfulSecretStretches(text: string, settings: Pick<PrintfulSettings, "token" | "printFilesToken">): HiddenStretch[] {
  const secrets: Array<[label: string, value: string | undefined]> = [
    ["<key>", settings.token],
    ["<print-files token>", settings.printFilesToken],
  ];
  const found = secrets.flatMap(([label, value]) =>
    value ? [value, encodeURIComponent(value)].flatMap((form) => stretchesOf(text, form, label)) : []
  );
  const signatures = new RegExp(LINK_SIGNATURE.source, LINK_SIGNATURE.flags);
  for (let match = signatures.exec(text); match; match = signatures.exec(text)) {
    // "sig" and the separator as written stay, so the owner can see a link was there.
    found.push({ start: match.index, end: match.index + match[0].length, label: `${match[0].slice(0, 3)}${match[1]}<signature>` });
  }
  // The longest first, so a secret that holds another is named for the larger one.
  return found.sort((a, b) => b.end - b.start - (a.end - a.start));
}

/**
 * Printful's text with the shop's Printful key, the print-files token and any print-file link's
 * signature masked, and the buyer's gift note, if given, replaced whole by "[gift note]", for a log
 * line or an email. Printful's error text can quote back what the shop sent: the order's file links
 * and the note are in it. The rest is kept, so the owner can act on it.
 *
 * The note and the secrets are found in the text as received and hidden in one step: a note that
 * holds something that looks like a signature is still found whole, and a note that happens to
 * stand inside a secret can't split it and leave part of it showing.
 */
export function maskPrintfulSecrets(
  text: string,
  settings: Pick<PrintfulSettings, "token" | "printFilesToken">,
  giftMessage?: string
): string {
  return hideStretches(text, [...giftMessageStretches(text, giftMessage), ...printfulSecretStretches(text, settings)]);
}

/** `dashboard_url`: Printful's own link to the order, when it gives one, as given (printfulOrderUrl checks it). */
export type PrintfulOrder = { id: number; external_id: string | null; status: string; dashboard_url?: string; /** When it was made, in Unix seconds. */ created?: number };

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** Printful's refusal when an account-wide key doesn't say which store a call is for. */
function asksForStoreId(status: number, text: string): boolean {
  return status === 400 && /store_id/i.test(text);
}

/** Store ids found by asking Printful, by key, so each server asks once. */
const foundStoreIds = new Map<string, string>();

/**
 * The one Printful store an account-wide key reaches. Throws a PrintfulError when Printful doesn't
 * answer, refuses, or lists no store or several: the shop can't pick one, so PRINTFUL_STORE_ID must.
 */
async function findPrintfulStoreId(token: string, fetchImpl: FetchLike, timeoutMs: number): Promise<string> {
  const known = foundStoreIds.get(token);
  if (known) return known;
  let response: Response;
  try {
    response = await fetchImpl(`${PRINTFUL_API}/stores`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new PrintfulError(`Printful didn't answer GET /stores: ${(error as Error).message}`, 0);
  }
  const text = await response.text().catch(() => "");
  if (!response.ok) {
    throw new PrintfulError(
      `Printful needs a store id for this key, and answered GET /stores with ${response.status}; set PRINTFUL_STORE_ID`,
      response.status
    );
  }
  let stores: unknown = null;
  try {
    stores = (JSON.parse(text) as { result?: unknown } | null)?.result;
  } catch {
    // Not JSON: read as no list.
  }
  if (!Array.isArray(stores)) throw new PrintfulError("Printful's list of stores couldn't be read", 502);
  if (stores.length !== 1) {
    throw new PrintfulError(
      `Printful needs a store id for this key, which reaches ${stores.length} stores; set PRINTFUL_STORE_ID to the shop's`,
      400
    );
  }
  const id = (stores[0] as { id?: unknown } | null)?.id;
  if (!Number.isSafeInteger(id) || (id as number) <= 0) throw new PrintfulError("Printful's list of stores couldn't be read", 502);
  foundStoreIds.set(token, String(id));
  return String(id);
}

/**
 * One call to Printful's API with the shop's key, and the store id when the shop knows it: a set
 * PRINTFUL_STORE_ID wins. Without one, if Printful refuses because an account-wide key must name its
 * store, the shop asks Printful for the key's stores, and with exactly one it makes the call again
 * for that store (remembered for later calls). Printful refuses such a call before doing anything,
 * so making it again can't do a thing twice. Throws what fetch throws, and a PrintfulError when the
 * store can't be found.
 */
export async function printfulFetch(
  settings: Pick<PrintfulSettings, "token" | "storeId">,
  fetchImpl: FetchLike,
  path: string,
  init: { method: "GET" | "POST"; body?: string; timeoutMs: number }
): Promise<Response> {
  const token = settings.token ?? "";
  const send = (storeId: string | undefined) => {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (storeId) headers["X-PF-Store-Id"] = storeId;
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    return fetchImpl(`${PRINTFUL_API}${path}`, {
      method: init.method,
      headers,
      body: init.body,
      signal: AbortSignal.timeout(init.timeoutMs),
    });
  };
  const storeId = settings.storeId ?? foundStoreIds.get(token);
  const response = await send(storeId);
  if (storeId || !asksForStoreId(response.status, await response.clone().text().catch(() => ""))) return response;
  return send(await findPrintfulStoreId(token, fetchImpl, init.timeoutMs));
}

export async function printfulRequest(
  settings: PrintfulSettings,
  fetchImpl: FetchLike,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  /** The buyer's gift note in `body`, kept out of the error text along with the secrets. */
  giftMessage?: string
): Promise<{ status: number; result: unknown }> {
  let response: Response;
  try {
    response = await printfulFetch(settings, fetchImpl, path, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
  } catch (error) {
    if (error instanceof PrintfulError) throw error;
    throw new PrintfulError(`Printful didn't answer ${method} ${path.split("?")[0]}: ${(error as Error).message}`, 0);
  }

  const text = await response.text().catch(() => "");
  let json: { result?: unknown; error?: { message?: string } } | null = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON: keep the text for the error message.
  }
  if (!response.ok) {
    // Masked before it is cut: a key, link signature or gift note that straddles the cut would show its first part.
    const detail =
      json?.error?.message ||
      (typeof json?.result === "string" ? json.result : "") ||
      maskPrintfulSecrets(text, settings, giftMessage).slice(0, 200);
    throw new PrintfulError(`Printful ${method} ${path.split("?")[0]}: ${response.status} ${detail}`.trim(), response.status);
  }
  return { status: response.status, result: json?.result };
}

/** Printful said "OK", but its answer is empty, cut off or not what was asked for. It may still have done it. */
function unreadableAnswer(call: string): PrintfulError {
  return new PrintfulError(`Printful ${call} said OK, but its answer couldn't be read`, 502);
}

/** The order in Printful's answer. Throws a PrintfulError worth retrying when there is no order id in it. */
export function readOrder(result: unknown, call: string): PrintfulOrder {
  const order = result as Partial<Record<keyof PrintfulOrder, unknown>> | null | undefined;
  const id = order?.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) throw unreadableAnswer(call);
  return {
    id,
    external_id: typeof order?.external_id === "string" ? order.external_id : null,
    // The id shows the order is there; the owner's email asks for a look at any status it doesn't know.
    status: typeof order?.status === "string" ? order.status : "unknown",
    ...(typeof order?.dashboard_url === "string" ? { dashboard_url: order.dashboard_url } : {}),
    // A number that can't be a time in seconds counts as none: the daily reminder must not fail over it.
    ...(typeof order?.created === "number" && order.created > 0 && order.created < 1e11 ? { created: order.created } : {}),
  };
}

/** The Printful order with this external id, or null if there is none. */
export async function findPrintfulOrder(
  externalId: string,
  settings: PrintfulSettings,
  fetchImpl: FetchLike = fetch
): Promise<PrintfulOrder | null> {
  try {
    const { result } = await printfulRequest(settings, fetchImpl, "GET", `/orders/@${encodeURIComponent(externalId)}`);
    return readOrder(result, "GET /orders");
  } catch (error) {
    if (error instanceof PrintfulError && error.status === 404) return null;
    throw error;
  }
}

/** One order in Printful's list, with the page to open it on. */
export type ListedPrintfulOrder = Pick<PrintfulOrder, "id" | "status" | "created"> & { url: string };

const LIST_PAGE_SIZE = 100;

/** Printful's own link to an order when it gives one, else its dashboard asked for that order. */
export function printfulOrderUrl({ id, dashboard_url: given }: Pick<PrintfulOrder, "id" | "dashboard_url">): string {
  if (given && /^https:\/\/(www\.)?printful\.com\//.test(given)) return given;
  return `https://www.printful.com/dashboard?order_id=${id}`;
}

/** An order from findPrintfulOrder, as findPrintfulOrders gives it. */
export function asListed(order: PrintfulOrder): ListedPrintfulOrder {
  return { id: order.id, status: order.status, created: order.created, url: printfulOrderUrl(order) };
}

/**
 * The orders Printful has for these external ids, by external id: read only, page by page until each is
 * found or the list ends. Where several have the same one, a canceled order gives way to any other. An order
 * can slip between two pages while the list is read, so ask for one that wasn't found by its id
 * (findPrintfulOrder) before calling it missing. Throws a PrintfulError when Printful can't be read.
 */
export async function findPrintfulOrders(
  externalIds: readonly string[],
  settings: PrintfulSettings,
  fetchImpl: FetchLike = fetch
): Promise<Map<string, ListedPrintfulOrder>> {
  const missing = new Set(externalIds);
  const found = new Map<string, ListedPrintfulOrder>();
  for (let offset = 0; missing.size > 0; offset += LIST_PAGE_SIZE) {
    const { result } = await printfulRequest(settings, fetchImpl, "GET", `/orders?offset=${offset}&limit=${LIST_PAGE_SIZE}`);
    if (!Array.isArray(result)) throw unreadableAnswer("GET /orders");
    for (const listed of result) {
      const order = readOrder(listed, "GET /orders");
      if (!order.external_id || !missing.has(order.external_id)) continue;
      found.set(order.external_id, asListed(order));
      // Another order with the same number may still be made, so a canceled one doesn't end the search for it.
      if (order.status !== "canceled") missing.delete(order.external_id);
    }
    if (result.length < LIST_PAGE_SIZE) break;
  }
  return found;
}

async function createPrintfulOrder(
  request: PrintfulOrderRequest,
  settings: PrintfulSettings,
  fetchImpl: FetchLike
): Promise<PrintfulOrder> {
  const { result } = await printfulRequest(
    settings,
    fetchImpl,
    "POST",
    "/orders?confirm=false",
    request,
    request.packing_slip?.message
  );
  return readOrder(result, "POST /orders");
}

/** One of Printful's shipping rates for a parcel (POST /shipping/rates). */
export type PrintfulRate = { id: string; name?: string; rate?: string; currency?: string };

/** The rate Printful offers as Express among these, or null: its id "EXPRESS", else the first named Express. */
export function pickExpressRate(rates: readonly PrintfulRate[]): PrintfulRate | null {
  const valid = rates.filter((rate) => rate && typeof rate.id === "string" && rate.id);
  return (
    valid.find((rate) => rate.id.toUpperCase() === "EXPRESS") ??
    valid.find((rate) => /express/i.test(rate.name ?? "") || /express/i.test(rate.id)) ??
    null
  );
}

function isRate(value: unknown): value is PrintfulRate {
  const rate = value as Partial<Record<keyof PrintfulRate, unknown>> | null;
  return typeof rate?.id === "string" && rate.id !== "" && (rate.name == null || typeof rate.name === "string");
}

/** Printful's shipping rates for this order's parcel and address. */
async function printfulRates(
  request: PrintfulOrderRequest,
  settings: PrintfulSettings,
  fetchImpl: FetchLike
): Promise<PrintfulRate[]> {
  const { address1, city, country_code, state_code, zip, phone } = request.recipient;
  const { result } = await printfulRequest(settings, fetchImpl, "POST", "/shipping/rates", {
    recipient: { address1, city, country_code, ...(state_code ? { state_code } : {}), zip, ...(phone ? { phone } : {}) },
    items: request.items.map((item) => ({ variant_id: item.variant_id, quantity: item.quantity })),
    currency: "USD",
  });
  if (!Array.isArray(result) || !result.every(isRate)) throw unreadableAnswer("POST /shipping/rates");
  return result;
}

/** "Express rate ($12.34)" */
function rateWords(rate: PrintfulRate): string {
  const name = (rate.name ?? "").trim() || rate.id;
  const price = rate.rate ? ` (${rate.currency && rate.currency !== "USD" ? `${rate.currency} ` : "$"}${rate.rate})` : "";
  return `${name}${price}`;
}

/* ------------------------------------------------------------------ sending */

export type FulfilmentResult =
  /** Not sent: Printful isn't set up, or a Stripe test order. `externalId` as below: it may have been set up before. */
  | { status: "off"; reason: string; externalId?: string }
  | { status: "nothing-to-ship" }
  /**
   * Not sent: something in the order can't be mapped, or an earlier run handed it to the owner.
   * The owner places it by hand. `externalId` is set when an earlier attempt may have reached
   * Printful, so the owner should search Printful for it first.
   */
  | { status: "by-hand"; reasons: string[]; externalId?: string }
  /** Printful has the order (made now, or by an earlier attempt). */
  | {
      status: "sent";
      externalId: string;
      printfulId: number;
      printfulStatus: string;
      alreadyThere: boolean;
      /** Printful's own link to the order, when it gave one (printfulOrderUrl). */
      dashboardUrl?: string;
      /** For an express order made now: Printful's rate, by name and price, as "Express rate ($12.34)". */
      shippingMethod?: string;
      /** What the shop's own look at the draft led to, with automatic confirming on. Absent: it didn't look. */
      check?: DraftCheck;
      /** Stripe didn't answer when the shop last asked about the payment, so it may have been refunded or disputed. */
      paymentUnread?: true;
    }
  /** The payment was refunded or disputed. `printful`: the order there, "none", or "unknown" when the shop didn't look. */
  | { status: "held"; problem: PaymentProblem; externalId: string; printful: PrintfulOrder | "none" | "unknown" }
  /** Printful refused or failed, or Stripe couldn't be asked about the payment. `retry`: it may work later. */
  | { status: "failed"; externalId: string; reason: string; retry: boolean };

type LeftToOwner = Extract<FulfilmentResult, { status: "off" | "by-hand" }>;

/** Why a paid order may not be one to make any more (paymentProblem in app/lib/gift-card.ts). */
export type PaymentProblem =
  | { kind: "refunded" }
  | { kind: "disputed" }
  | { kind: "part-refunded"; refundedCents: number; paidCents: number };

export type SendOptions = {
  settings?: PrintfulSettings;
  fetch?: FetchLike;
  /**
   * Runs the look-up-then-create step under a lock on `key`, so overlapping runs can't both create.
   * Anything it throws other than a PrintfulError (such as "lock busy") is passed to the caller.
   */
  lock?: <T>(key: string, fn: () => Promise<T>) => Promise<T>;
  /**
   * Whether the owner has already been told to place this order by hand. Asked under the lock,
   * before any Printful call; if so, nothing is sent and the result is "by-hand". The webhook
   * records the hand-off under the same lock, so a run can't slip an order in between.
   */
  handedOff?: () => Promise<boolean>;
  /** The payment's refund or dispute as Stripe has it now, or null for neither. Throws when Stripe can't be read. */
  paymentProblem?: () => Promise<PaymentProblem | null>;
  /**
   * The archive commit that last changed this print file, or null when it can't be told (archiveFileVersion
   * in app/lib/archive-file.ts). Absent: every order's links are its own.
   */
  fileVersion?: (path: string) => Promise<string | null>;
  /**
   * With automatic confirming on, for a live order: the shop's own look at the draft (draftCheck in
   * app/lib/draft-check.ts). Absent: it stays a draft for the owner.
   */
  draftCheck?: {
    /** Remembers, before the draft is made, that it is the shop's to look at. */
    claim: () => Promise<void>;
    /**
     * Looks at a draft and confirms it if it is right, all before `deadline`. Gives the order's status afterwards.
     * `callUntil` gives the calls to Printful, cut off at a moment of the look's choosing.
     */
    look: (draft: PrintfulOrder, callUntil: (deadline: number) => FetchLike, deadline: number) => Promise<{ status: string; check?: DraftCheck }>;
  };
};

/**
 * Why an order an earlier run handed to the owner isn't sent to Printful. Worded so it holds even if
 * that run's email never went out (the hand-off is recorded before the email is sent).
 */
export const HANDED_OFF_REASON =
  "An earlier attempt for this payment stopped sending it to Printful automatically, so the shop won't send it now";

/** Why an order waits while Stripe can't be read. Also in any email that then asks the owner to place it by hand. */
export const PAYMENT_UNREAD_REASON =
  "Stripe didn't answer when the shop asked whether this payment had been refunded, and the shop sends nothing without knowing";

/**
 * What the owner reads of a draft the shop looked at (draft-check.ts) with no reasons left against it. `why`: why the
 * shop left it to them, where that is kept. Otherwise it was one of two things, and the shop doesn't know which.
 * What came of a try to confirm it is kept too, and told instead.
 */
export const nothingWrongNow = (why?: string) =>
  `${
    why ? `The shop left this draft to you because ${why}` : "The shop was interrupted while checking or confirming this order, or something was wrong with it before"
  }. It finds nothing wrong now`;
export const CONFIRM_YOURSELF = ", so look it over and confirm it yourself.";

/**
 * Sends a paid order to Printful once. Safe to call again for the same order (as Stripe retries
 * do): it finds the order it made before instead of making another. Never throws a Printful
 * failure; it returns it.
 */
export async function sendToPrintful(order: FulfilmentOrder, options: SendOptions = {}): Promise<FulfilmentResult> {
  const settings = options.settings ?? printfulSettings();
  const callPrintful = options.fetch ?? fetch;
  const lock = options.lock ?? (<T,>(_key: string, fn: () => Promise<T>) => fn());

  // An order of downloads alone has nothing for Printful whatever its settings, so the owner's email
  // never asks for it to be placed by hand.
  const plan = planPrintfulOrder(order, settings);
  if (plan.kind === "nothing-to-ship") return { status: "nothing-to-ship" };

  const externalId = printfulExternalId(order);
  const paymentProblem = options.paymentProblem ?? (async () => null);
  /** Whether Stripe didn't answer the last time, about an order Printful already has. */
  let isPaymentUnread = false;
  /** Why the order must not be made or, once Printful has it, needs the owner. Null when the payment is good. */
  const heldBack = async (printful: PrintfulOrder | "none" | "unknown"): Promise<FulfilmentResult | null> => {
    let problem: PaymentProblem | null;
    try {
      problem = await paymentProblem();
      isPaymentUnread = false;
    } catch {
      if (typeof printful !== "object") return { status: "failed", externalId, reason: PAYMENT_UNREAD_REASON, retry: true };
      // An order Printful already has can't be held back any more, but the owner hears of it.
      isPaymentUnread = true;
      return null;
    }
    return problem && { status: "held", problem, externalId, printful };
  };
  /**
   * An order the shop won't send, left to the owner: they hear of a refund or dispute first, or that Stripe
   * couldn't tell. `externalId` marks one handed off before, which they may have placed since.
   */
  const leftToOwner = async (result: LeftToOwner): Promise<FulfilmentResult> => {
    const held = await heldBack("unknown");
    if (held && held.status !== "failed") return held;
    const unread = held ? [`${PAYMENT_UNREAD_REASON}. Check the payment in Stripe before you place it`] : [];
    if (await options.handedOff?.()) {
      const why = result.status === "off" ? [`Automatic Printful orders are off: ${result.reason}`] : result.reasons;
      return { status: "by-hand", reasons: [...why, HANDED_OFF_REASON, ...unread], externalId };
    }
    return result.status === "off"
      ? { ...result, reason: [result.reason, ...unread].join(". "), externalId }
      : { ...result, reasons: [...result.reasons, ...unread] };
  };

  if (!settings.token) return leftToOwner({ status: "off", reason: "PRINTFUL_API_TOKEN isn't set" });
  if (!settings.redis) {
    return leftToOwner({ status: "off", reason: "REDIS_URL isn't set, and the shop needs Redis to keep track of each order it sends" });
  }
  if (!order.livemode && !settings.sendTestOrders) {
    return { status: "off", reason: "this is a Stripe test-mode order (PRINTFUL_SEND_TEST_ORDERS isn't on)" };
  }

  if (plan.kind === "by-hand") return leftToOwner({ status: "by-hand", reasons: plan.reasons });

  let request = plan.request;
  let shippingMethod: string | undefined;
  // Test-mode orders are never confirmed, so they can't cost money.
  const ownLook = settings.autoConfirm && order.livemode ? options.draftCheck : undefined;
  const sent = (found: PrintfulOrder, alreadyThere: boolean, check?: DraftCheck): FulfilmentResult => ({
    status: "sent",
    externalId,
    printfulId: found.id,
    printfulStatus: found.status,
    alreadyThere,
    ...(found.dashboard_url ? { dashboardUrl: found.dashboard_url } : {}),
    ...(shippingMethod && !alreadyThere ? { shippingMethod } : {}),
    ...(check ? { check } : {}),
  });

  // Each call gets its usual time, or what is left of the order's if that is less.
  const deadline = Date.now() + ORDER_TIMEOUT_MS;
  const callUntil = (end: number): FetchLike => (url, init) =>
    callPrintful(url, { ...init, signal: AbortSignal.timeout(Math.max(0, Math.min(REQUEST_TIMEOUT_MS, end - Date.now()))) });
  const fetchImpl = callUntil(deadline);
  /** An order Printful has: a draft gets the shop's own look, if that is on. */
  const looked = async (found: PrintfulOrder, alreadyThere: boolean): Promise<{ found: PrintfulOrder; result: FulfilmentResult }> => {
    if (!ownLook || found.status !== "draft") return { found, result: sent(found, alreadyThere) };
    const { status, check } = await ownLook.look(found, callUntil, deadline);
    const now = { ...found, status };
    return { found: now, result: sent(now, alreadyThere, check) };
  };
  const withPaymentRead = (result: FulfilmentResult): FulfilmentResult =>
    result.status === "sent" && isPaymentUnread ? { ...result, paymentUnread: true } : result;

  try {
    return await lock(printfulLockKey(order), async (): Promise<FulfilmentResult> => {
      if (await options.handedOff?.()) return leftToOwner({ status: "by-hand", reasons: [] });
      // The payment comes before a failed look-up: a refund ends the retries while Printful is down too.
      const existing = await findPrintfulOrder(externalId, settings, fetchImpl).catch((error: Error) => error);
      // Before the payment is read, so that stays the last thing asked before the order is made.
      if (!existing) {
        request = await withFileVersions(request, settings, options.fileVersion ?? (async () => null));
        await ownLook?.claim();
      }
      const held = await heldBack(existing instanceof Error ? "unknown" : existing ?? "none");
      if (held) return held;
      if (existing instanceof Error) throw existing;
      if (existing) {
        const { found, result } = await looked(existing, true);
        // As after making one: a refund that came in meanwhile is told as one.
        return (result.status === "sent" && result.check && (await heldBack(found))) || withPaymentRead(result);
      }
      if (plan.express) {
        const rates = await printfulRates(plan.request, settings, fetchImpl);
        const express = pickExpressRate(rates);
        if (!express) {
          const offered = rates.map(rateWords).join(", ") || "none";
          return {
            status: "by-hand",
            reasons: [`The buyer paid for Express, but Printful offered no Express rate for this order (it offered: ${offered})`],
          };
        }
        request = { ...request, shipping: express.id };
        shippingMethod = rateWords(express);
        // Asking for rates can take a while.
        const heldNow = await heldBack("none");
        if (heldNow) return heldNow;
      }
      let made: PrintfulOrder;
      let alreadyThere = false;
      try {
        made = await createPrintfulOrder(request, settings, fetchImpl);
      } catch (error) {
        // A timeout can hide a success, and a repeat is refused by its external id:
        // either way, the order may be there now.
        const again = await findPrintfulOrder(externalId, settings, fetchImpl).catch(() => null);
        if (!again) throw error;
        made = again;
        alreadyThere = true;
      }
      const { found, result } = await looked(made, alreadyThere);
      return (await heldBack(found)) ?? withPaymentRead(result);
    });
  } catch (error) {
    if (!(error instanceof PrintfulError)) throw error;
    // Printful's error text can quote the order back: keep the buyer's gift note out of it, as it is
    // logged and emailed to the owner, and mask the key and any secret in it.
    const reason = maskPrintfulSecrets(error.message, settings, request.packing_slip?.message);
    return { status: "failed", externalId, reason, retry: error.retry };
  }
}
