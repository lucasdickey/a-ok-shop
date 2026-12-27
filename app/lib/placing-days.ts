import { CHECKING_BUSINESS_DAYS, PLACING_BUSINESS_DAYS } from "@/app/lib/placing";
import { findCatalogVariant, getAgentProducts } from "@/app/lib/catalog";
import { MONTHLY_DEAL, isMonthlyDealVariant, monthlyDealVariantId } from "@/app/lib/monthly-deal";
import { planPrintfulOrder, printfulSettings, type FulfilmentOrder, type PrintfulSettings } from "@/app/lib/printful";
import { SITE_URL } from "@/app/lib/site";
import { EUROPE_COLORS } from "@/app/lib/europe";
import { isLikelyConfirmedByItself } from "@/app/lib/draft-check";

/*
 * How many business days the shop's delivery times allow for placing an order with Printful
 * (app/lib/delivery-time.ts builds the wording from it). Server-only: it reads the shop's settings.
 *
 * While orders are placed by hand it is PLACING_BUSINESS_DAYS, the wait the thank-you page names. It drops
 * to CHECKING_BUSINESS_DAYS for an order only when nobody has to place or confirm it:
 *   1. every setting the automatic order path needs is set (the Stripe webhook, then
 *      app/lib/printful.ts sending and confirming the order), and GitHub accepted the print-files key
 *      when the site was built (printFilesKeyWorks), and
 *   2. every item in the order can go to Printful by itself, by the order planner's own rules
 *      (planPrintfulOrder): an item with no print file or no product template on record still
 *      emails the owner to place it by hand. The monthly deal goes by its own Printful record. And
 *      the shop has to be able to judge its draft (isLikelyConfirmedByItself in app/lib/draft-check.ts).
 *      A draft that turns out wrong still waits for the owner: nothing before it is made can tell.
 * With no particular order (the agents and team-orders pages), 2 is checked for every product on sale.
 *
 * Settings take effect on the next deployment, as every Vercel setting does. Nothing here ever shows
 * a setting's value, and no page says which settings are missing: only the build log names them.
 */

type Env = Record<string, string | undefined>;

const isSet = (value: string | undefined) => Boolean(value?.trim());

/**
 * Whether Printful can fetch print files through the shop's print-files key. GitHub is asked once, when
 * the site is built (next.config.js runs scripts/europe-placing-days.ts), so no page or checkout waits on
 * it: the build's answer is the day the key ends, "never", or "" when GitHub refused the key or the answer
 * isn't known. A key that stops working before its end date is noticed by the next build; until then each
 * order's email warns the owner (archiveKeyOwnerLine in app/lib/archive-file.ts).
 *
 * AOK_PRINT_FILES_KEY_ENDS is read by its literal name, as AOK_EUROPE_PLACING_DAYS is (app/lib/placing.ts).
 */
export function printFilesKeyWorks(now: Date = new Date()): boolean {
  const ends = process.env.AOK_PRINT_FILES_KEY_ENDS;
  return ends === "never" || Date.parse(ends ?? "") > now.getTime();
}

/**
 * What the automatic order path needs, by name, in the order a paid order meets them. An entry with
 * several names needs any one of them.
 */
export const AUTOMATIC_ORDER_SETTINGS: ReadonlyArray<{ name: string; isOn: (env: Env) => boolean }> = [
  // The webhook can't read a paid order without these (app/api/stripe/webhook/route.ts).
  { name: "STRIPE_SECRET_KEY", isOn: (env) => isSet(env.STRIPE_SECRET_KEY) },
  {
    name: "STRIPE_WEBHOOK_SECRET_1, STRIPE_WEBHOOK_SECRET_2 or STRIPE_WEBHOOK_SECRET",
    isOn: (env) => [env.STRIPE_WEBHOOK_SECRET_1, env.STRIPE_WEBHOOK_SECRET_2, env.STRIPE_WEBHOOK_SECRET].some(isSet),
  },
  // Read the way sendToPrintful reads them, so the two can't disagree.
  { name: "PRINTFUL_API_TOKEN", isOn: (env) => Boolean(printfulSettings(env).token) },
  { name: "REDIS_URL", isOn: (env) => printfulSettings(env).redis },
  { name: 'PRINTFUL_AUTO_CONFIRM (as "true")', isOn: (env) => printfulSettings(env).autoConfirm },
  {
    name: "PRINT_FILES_GITHUB_TOKEN or PRINTFUL_FILE_BASE_URL",
    isOn: (env) => {
      const settings = printfulSettings(env);
      return Boolean(settings.printFilesToken || settings.fileBaseUrl);
    },
  },
  // A key that is set but refused leaves Printful without files, so the owner puts them in by hand.
  {
    name: "a PRINT_FILES_GITHUB_TOKEN that GitHub accepts (its own line in this log says what is wrong)",
    isOn: (env) => {
      const settings = printfulSettings(env);
      return !settings.printFilesToken || Boolean(settings.fileBaseUrl) || printFilesKeyWorks();
    },
  },
];

/** The names of the settings automatic orders still need: none when they are fully on. Names only, never values. */
export function missingAutomaticOrderSettings(env: Env = process.env): string[] {
  return AUTOMATIC_ORDER_SETTINGS.filter((setting) => !setting.isOn(env)).map((setting) => setting.name);
}

/** Whether the order planner would send this order and the shop could then confirm it: it knows the size of every print. */
function goesByItself(order: FulfilmentOrder): boolean {
  const plan = planPrintfulOrder(order, ALL_ON);
  return plan.kind === "order" && plan.unsized.length === 0 && plan.request.items.every(isLikelyConfirmedByItself);
}

/** Settings as if every one were set, so the planner judges the item alone. Never sent anywhere. */
const ALL_ON: PrintfulSettings = {
  token: "placing-days-check",
  redis: true,
  autoConfirm: true,
  sendTestOrders: false,
  fileBaseUrl: "https://print-files.invalid",
  siteUrl: SITE_URL,
};

const option = (options: Array<{ name: string; value: string }> | undefined, name: string) =>
  options?.find((o) => o.name.toLowerCase() === name)?.value ?? "";

/**
 * One item of an order: its catalog variant id alone, as the catalog sells it, or the line as the
 * order will really be placed. An agent order sends its size apart from the variant, and the order
 * planner refuses a line whose size or colour differs from its variant's, so those are judged too.
 */
export type PlacingLine = string | { variantId: string; size?: string; color?: string };

/**
 * Whether one item would go to Printful with nobody placing or confirming it: the order planner's own
 * answer, and the draft check's, for a one-item order with a complete US address. A size or colour the
 * line leaves out is the variant's own.
 */
export function sendsByItself(line: PlacingLine): boolean {
  const { variantId, size, color } = typeof line === "string" ? { variantId: line } : line;
  const item = isMonthlyDealVariant(variantId) ? monthlyDealItem(variantId, size, color) : catalogItem(variantId, size, color);
  if (!item) return false;
  const order: FulfilmentOrder = {
    sessionId: "cs_placing_days_check",
    paymentIntentId: null,
    livemode: true,
    customerName: "",
    customerEmail: "",
    customerPhone: "",
    shippingName: "Placing days check",
    shippingAddress: { line1: "1 Main St", city: "New York", state: "NY", postal_code: "10001", country: "US" },
    items: [item],
  };
  return planPrintfulOrder(order, ALL_ON).kind === "nothing-to-ship" || goesByItself(order);
}

type CheckedItem = FulfilmentOrder["items"][number];

/** A catalog item as one order line, or null for an id the catalog doesn't know. */
function catalogItem(variantId: string, size?: string, color?: string): CheckedItem | null {
  const found = findCatalogVariant(variantId);
  if (!found) return null;
  const { variant } = found;
  return {
    name: "",
    quantity: 1,
    size: size ?? option(variant.selectedOptions, "size"),
    color: color ?? option(variant.selectedOptions, "color"),
    variantId,
    sku: variant.sku ?? "",
    amountTotal: Math.round(parseFloat(variant.price.amount) * 100) || 0,
  };
}

/**
 * A monthly-deal item as one order line, as its checkout writes it (app/lib/monthly-deal-checkout.ts): the
 * size and colour its line id names, or null for an id that names none the deal sells.
 */
function monthlyDealItem(variantId: string, size?: string, color?: string): CheckedItem | null {
  for (const dealSize of MONTHLY_DEAL.sizes) {
    for (const dealColor of MONTHLY_DEAL.colors) {
      if (monthlyDealVariantId(dealSize, dealColor) !== variantId) continue;
      return {
        name: "",
        quantity: 1,
        size: size ?? dealSize,
        color: color ?? dealColor,
        variantId,
        sku: "",
        amountTotal: Math.round(MONTHLY_DEAL.price * 100),
      };
    }
  }
  return null;
}

/** The variants a buyer can pick, by product on sale, agent-only ones included. */
function productsOnSale(): Array<{ handle: string; variantIds: string[] }> {
  return getAgentProducts().map((product) => ({
    handle: product.handle,
    variantIds: product.variants.edges.filter((edge) => edge.node.availableForSale).map((edge) => edge.node.id),
  }));
}

/**
 * The business days to allow for placing an order: CHECKING_BUSINESS_DAYS when nobody has to place it, otherwise
 * PLACING_BUSINESS_DAYS. Pass the order's lines (see PlacingLine: where a line's size or colour can
 * differ from its variant's, pass them); with none given, every product on sale is checked, and the
 * monthly deal with them, as productsPlacedByHand() does. An empty list or an unknown id counts as placed by hand.
 */
export function placingBusinessDays(lines?: readonly PlacingLine[] | null, env: Env = process.env): number {
  if (missingAutomaticOrderSettings(env).length > 0) return PLACING_BUSINESS_DAYS;
  const all: readonly PlacingLine[] = lines ?? [
    ...productsOnSale().flatMap((product) => product.variantIds),
    ...monthlyDealVariantIds(),
  ];
  if (all.length === 0) return PLACING_BUSINESS_DAYS;
  return all.every((line) => sendsByItself(line)) ? CHECKING_BUSINESS_DAYS : PLACING_BUSINESS_DAYS;
}

/**
 * The placing wait for an express order: always PLACING_BUSINESS_DAYS. The order planner passes an
 * express order to a US address with a phone number, but Printful's Express rate is only asked for
 * when the order is sent (sendToPrintful in app/lib/printful.ts), and when Printful offers none the
 * order goes to the owner to place by hand. Nothing before then can rule that out, so no express time
 * counts on nobody placing the order. The shipping page's express line uses it too.
 */
export const EXPRESS_PLACING_BUSINESS_DAYS = PLACING_BUSINESS_DAYS;

/**
 * The placing wait at checkout, before the buyer has typed an address: an express order keeps
 * EXPRESS_PLACING_BUSINESS_DAYS, any other order is judged item by item (placingBusinessDays).
 * Stripe's express estimate and the note above Pay both take this figure.
 */
export function checkoutPlacingDays(lines: readonly PlacingLine[], express: boolean, env: Env = process.env): number {
  return express ? EXPRESS_PLACING_BUSINESS_DAYS : placingBusinessDays(lines, env);
}

/**
 * The placing wait for a paid order, judged on the order exactly as fulfilment will plan it: its own
 * address, phone number, express choice and lines, not a made-up complete US address.
 * CHECKING_BUSINESS_DAYS only when every automatic-order setting is on, the order isn't express, and
 * the order planner (planPrintfulOrder) would send all of it and the shop could confirm it. An order the
 * planner hands to the owner, such as one with an incomplete address, keeps PLACING_BUSINESS_DAYS, as does one with nothing to print.
 */
export function orderPlacingDays(order: FulfilmentOrder, env: Env = process.env): number {
  if (order.express) return EXPRESS_PLACING_BUSINESS_DAYS;
  if (missingAutomaticOrderSettings(env).length > 0) return PLACING_BUSINESS_DAYS;
  return goesByItself(order) ? CHECKING_BUSINESS_DAYS : PLACING_BUSINESS_DAYS;
}

/**
 * Every item a buyer can send to Europe: each variant on sale whose product and color are in
 * EUROPE_COLORS (app/lib/europe.ts), as the catalog sells it.
 */
export function europeVariantIds(): string[] {
  return getAgentProducts().flatMap((product) => {
    const colors = (EUROPE_COLORS[product.handle] ?? []).map((color) => color.toLowerCase());
    if (colors.length === 0) return [];
    return product.variants.edges
      .filter((edge) => edge.node.availableForSale)
      .filter((edge) => colors.includes(option(edge.node.selectedOptions, "color").toLowerCase()))
      .map((edge) => edge.node.id);
  });
}

/**
 * The placing wait for orders to Europe: CHECKING_BUSINESS_DAYS only when automatic orders are fully on
 * and every item that may ship to Europe goes to Printful by itself; otherwise PLACING_BUSINESS_DAYS.
 * The build puts this figure in the site's code (europePlacingBusinessDays in app/lib/placing.ts), which
 * opens Norway on a 0 alone. So Norway stays closed: with a day's wait its slowest time is over two weeks.
 */
export function europePlacingDays(env: Env = process.env): number {
  const ids = europeVariantIds();
  return ids.length > 0 ? placingBusinessDays(ids, env) : PLACING_BUSINESS_DAYS;
}

/** The products on sale the owner would still place or confirm by hand with every setting on, by handle. */
export function productsPlacedByHand(): string[] {
  const handles = productsOnSale()
    .filter((product) => !product.variantIds.every(sendsByItself))
    .map((product) => product.handle);
  return monthlyDealVariantIds().every(sendsByItself) ? handles : [...handles, "the monthly deal"];
}

/** Every size and colour of the monthly deal, as its cart line ids. */
function monthlyDealVariantIds(): string[] {
  return MONTHLY_DEAL.sizes.flatMap((size) => MONTHLY_DEAL.colors.map((color) => monthlyDealVariantId(size, color)));
}

/** One plain line for the build log: whether automatic Printful orders are fully on, and if not, what's missing (names only). */
export function automaticOrdersLine(env: Env = process.env): string {
  const wait = `${PLACING_BUSINESS_DAYS} business days`;
  const missing = missingAutomaticOrderSettings(env);
  if (missing.length > 0) {
    return (
      `Automatic Printful orders: off, so every delivery time allows up to ${wait} to place the order by hand. ` +
      `Missing settings: ${missing.join("; ")}.`
    );
  }
  const byHand = productsPlacedByHand();
  if (byHand.length > 0) {
    return (
      `Automatic Printful orders: on. Orders with these items are still placed or confirmed by hand and keep the ${wait}: ` +
      `${byHand.join(", ")}.`
    );
  }
  return "Automatic Printful orders: on for everything on sale; delivery times allow a business day for the shop to check an order.";
}
