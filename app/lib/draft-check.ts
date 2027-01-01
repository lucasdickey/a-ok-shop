import { forgetRunOnce, hasRunOnce, keepNote, readNote, runOnce } from "@/app/lib/kv";
import { errorForLog, maskBuyer, maskEmails } from "@/app/lib/log-safe";
import {
  maskPrintfulSecrets,
  PAYMENT_UNREAD_REASON,
  planPrintfulOrder,
  printfulHandOffKey,
  printfulRequest,
  PrintfulError,
  printfulSettings,
  readOrder,
  type FulfilmentOrder,
  type PaymentProblem,
  type PrintfulItem,
  type PrintfulItemFile,
  type PrintfulOrder,
  type PrintfulSettings,
  type SendOptions,
} from "@/app/lib/printful";

/*
 * With PRINTFUL_AUTO_CONFIRM on, the shop looks at each Printful draft itself before it confirms it, which
 * is what makes Printful charge for it and make it. This is the only place that confirms an order.
 *
 * The draft is read back from Printful and compared with the order the buyer paid for, planned afresh from
 * Stripe's record of it: the items, their pictures, the address, the shipping and the cost. Then the payment is
 * read once more, and only then is it confirmed. Whatever is missing, odd or unanswered leaves it a draft.
 *
 * Price rule: Printful's total, with its shipping and tax, may not be more than the buyer paid before sales tax.
 *
 * Whose draft it is:
 * - The shop's, from just before it is made (claim), so no draft from before the switch was on, which the owner
 *   was asked to confirm, is ever confirmed behind their back. The claim holds until a daily reminder may have
 *   asked the owner to place the order by hand (mayHaveAsked), however the order then comes back: tried again,
 *   delivered by another Stripe destination or much later, or made anew after the owner deleted its draft.
 * - The owner's, for good, once a look finds something wrong: they are told what, and may be mending it. The shop
 *   still looks when asked, so that every email about the draft says what is wrong, but never confirms it. The same
 *   goes for an order the owner was asked to place by hand, whose draft turned up after all, and for one whose buyer
 *   was to have it by now: they have to agree to wait first. It is noted as the owner's before each look and handed
 *   back only for another, so a Redis that fails can't leave a wrong draft with the shop.
 * - Still the shop's when there is no answer yet, such as a picture Printful is still processing. The daily run
 *   (app/lib/waiting-orders.ts) looks again.
 *
 * The caller holds the order's Printful lock. Confirming is asked for once a look, only of a draft, and by the
 * order's own number, so a repeat can never make a second order.
 *
 * What it can't see: how the print looks. Printful's docs show a file's state, size in pixels and link in a
 * draft that is read back, but not where the picture sits, so that is worked out: a picture of the same shape
 * as the space it fills is whole and centered in it. The docs were read on 27 December 2026; no real draft has
 * been read yet.
 */

/** What a look at a draft led to. */
export type DraftCheck =
  /** Printful was asked to confirm it, and it is no draft any more. `refusal`: it is "failed" instead, with what Printful said. */
  | { kind: "confirmed"; costCents: number; paidCents: number; refusal?: string }
  /** No answer yet: the shop looks again on its next daily run. */
  | { kind: "later"; why: string }
  /**
   * Something isn't right, so the owner decides. No reasons: nothing is wrong now, and it is theirs only since an
   * earlier look (nothingWrongNow). `why`: what made it theirs then, if that is kept.
   */
  | { kind: "owner"; reasons: string[]; why?: string };

/** A paid order with what the buyer paid, in cents. */
export type PaidOrder = FulfilmentOrder & { amountTotal: number; amountTax: number };

/* ------------------------------------------------------------------ comparing */

/**
 * Printful's print areas in inches, by its product and placement, for the blanks the shop prints on: its own
 * figures, read on 22 December 2026 through app/api/printful/print-areas. An item on any other blank is left
 * to the owner until its areas are added here.
 */
const PRINT_AREAS: Readonly<Record<number, Readonly<Record<string, readonly [width: number, height: number]>>>> = {
  71: { front: [12, 16], back: [12, 16] }, // Bella + Canvas 3001 tee
  145: { front: [12, 16], back: [12, 16] }, // Gildan 18000 sweatshirt
  146: { front: [14, 14], back: [12, 16] }, // Gildan 18500 hoodie
};

/** Printful's position units to the inch (PrintfulLibraryFile in app/lib/catalog.ts). */
const UNITS_PER_INCH = 150;
/** The fewest pixels to the inch Printful asks of a print file. */
const MIN_PIXELS_PER_INCH = 150;
/** How far two proportions may differ, for rounding. */
const TOLERANCE = 0.01;

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Fields) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const words = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" ? String(value).trim().replace(/\s+/g, " ").toLowerCase() : "";
const close = (a: number, b: number) => Math.abs(a - b) <= TOLERANCE;
const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** Printful's amounts are text, like "15.00". Null for anything else. */
function cents(value: unknown): number | null {
  const amount = typeof value === "number" ? String(value) : value;
  return typeof amount === "string" && /^\d+(\.\d+)?$/.test(amount) ? Math.round(Number(amount) * 100) : null;
}

/** Where a picture sits in its print area, as shares of the area: left, top, width, height. */
type Box = readonly [number, number, number, number];
const WHOLE: Box = [0, 0, 1, 1];

function boxOf(position: unknown): Box | null {
  const { area_width, area_height, width, height, top, left } = fields(position);
  const numbers = [left, top, width, height, area_width, area_height];
  if (!numbers.every((n): n is number => typeof n === "number" && Number.isFinite(n)) || !area_width || !area_height) return null;
  const [l, t, w, h, areaWidth, areaHeight] = numbers as number[];
  return [l / areaWidth, t / areaHeight, w / areaWidth, h / areaHeight];
}
const sameBox = (a: Box, b: Box) => a.every((share, i) => close(share, b[i]));

/** Whether Printful's link to a picture is the shop's for this file. The version in it is the one it was sent with. */
function isSameLink(shown: unknown, sent: string): boolean {
  if (typeof shown !== "string") return false;
  try {
    const [a, b] = [new URL(shown), new URL(sent)];
    return a.origin === b.origin && a.pathname === b.pathname && a.searchParams.get("path") === b.searchParams.get("path");
  } catch {
    return false;
  }
}

/** Why the shop can never judge this item from its draft, or null. */
function unjudgeable(item: PrintfulItem): string | null {
  if (item.product_template_id) return "it is made from a design saved in Printful, which the shop can't look into";
  if (item.files?.some((file) => file.type.startsWith("embroidery"))) return "it is embroidered, and the shop can't judge stitching";
  return item.files?.length ? null : "it has no picture";
}

/**
 * Whether the shop can expect to confirm this item without the owner. Not for a picture smaller than its print
 * area: only its position gives it its size, and Printful's docs don't show that in a draft that is read back.
 */
export function isLikelyConfirmedByItself(item: PrintfulItem): boolean {
  if (unjudgeable(item)) return false;
  return item.files!.every((file) => !file.position || sameBox(boxOf(file.position) ?? WHOLE, WHOLE));
}

/** What a look at one thing found: what is wrong, and whether Printful hasn't finished with it. */
type Findings = { wrong: string[]; unfinished: boolean };

/** One picture as Printful has it, beside the one the shop sent. `picture` names it, like "the front picture of Drift Tee". */
function comparePicture(file: PrintfulItemFile, shown: Fields, area: readonly [number, number] | undefined, picture: string): Findings {
  const wrong: string[] = [];
  const isSent = "url" in file ? isSameLink(shown.url, file.url) : shown.id === file.id;
  if (!isSent) wrong.push(`${picture} isn't the one the shop sent, or Printful doesn't say which it is`);
  if (shown.status === "waiting") return { wrong, unfinished: true };
  if (shown.status !== "ok") return { wrong: [...wrong, `Printful couldn't take in ${picture}`], unfinished: false };

  const box = file.position ? boxOf(file.position) : WHOLE;
  const shownBox = shown.position ? boxOf(shown.position) : null;
  if (shown.position ? !box || !shownBox || !sameBox(shownBox, box) : !box || !sameBox(box, WHOLE)) {
    wrong.push(shown.position ? `${picture} doesn't sit where the shop put it` : `Printful doesn't show where ${picture} sits, and it isn't meant to fill its space`);
  }
  const sized = !file.position || (area && close(file.position.area_width / UNITS_PER_INCH, area[0]) && close(file.position.area_height / UNITS_PER_INCH, area[1]));
  const { width, height } = shown;
  if (!area || !sized) {
    wrong.push(`the shop has no record of how large ${picture} prints on this garment`);
  } else if (typeof width !== "number" || typeof height !== "number" || !(width > 0) || !(height > 0)) {
    wrong.push(`Printful doesn't say how large ${picture} is`);
  } else if (box) {
    const [inchesWide, inchesHigh] = [area[0] * box[2], area[1] * box[3]];
    if (!close(width / height / (inchesWide / inchesHigh), 1)) wrong.push(`${picture} doesn't have the shape of the space it fills, so it may be cut off or off center`);
    if (width / inchesWide < MIN_PIXELS_PER_INCH * (1 - TOLERANCE)) wrong.push(`${picture} is too small to print sharply`);
  }
  return { wrong, unfinished: false };
}

/** One item as Printful has it, beside the one that was paid for. */
function compareItem(item: PrintfulItem, shown: Fields): Findings {
  const name = item.name || "an item";
  const wrong: string[] = [];
  let unfinished = false;
  if (Number(shown.quantity) !== item.quantity) wrong.push(`the quantity of ${name} differs`);
  // Printful's docs give both on every item. Anything but a plain no needs a look.
  if (shown.discontinued !== false) wrong.push(`Printful may have stopped making the garment of ${name}`);
  if (shown.out_of_stock !== false) wrong.push(`the garment of ${name} may be out of stock at Printful`);
  const why = unjudgeable(item);
  if (why) return { wrong: [...wrong, `${name}: ${why}`], unfinished };

  // "preview" is Printful's own picture of the item. "default" is its other name for the front (its catalog's words).
  const pictures = list(shown.files).map(fields).filter(({ type }) => type !== "preview");
  const placement = ({ type }: Fields) => (type === "default" ? "front" : type);
  const areas = PRINT_AREAS[Number(fields(shown.product).product_id)];
  for (const file of item.files!) {
    const there = pictures.filter((picture) => placement(picture) === file.type);
    if (there.length !== 1) {
      wrong.push(`Printful has ${there.length} pictures for the ${file.type} of ${name}, not one`);
      continue;
    }
    const found = comparePicture(file, there[0], areas?.[file.type], `the ${file.type} picture of ${name}`);
    wrong.push(...found.wrong);
    unfinished ||= found.unfinished;
  }
  if (pictures.some((picture) => !item.files!.some(({ type }) => type === placement(picture)))) {
    wrong.push(`Printful has a picture on ${name} that the shop didn't send`);
  }
  return { wrong, unfinished };
}

const ADDRESS_WORDS = {
  name: "name",
  address1: "street",
  address2: "second address line",
  city: "city",
  state_code: "state",
  country_code: "country",
  zip: "postal code",
} as const;

export type Verdict = { kind: "right"; costCents: number; paidCents: number } | Exclude<DraftCheck, { kind: "confirmed" }>;

/**
 * Whether a draft, as Printful gives it, is the order that was paid for. Names no buyer's details in its
 * reasons, which are logged and emailed. It only compares: the payment is the caller's to read.
 */
export function judgeDraft(order: PaidOrder, draft: unknown, settings: PrintfulSettings): Verdict {
  const plan = planPrintfulOrder(order, settings);
  if (plan.kind !== "order") {
    return { kind: "owner", reasons: ["the shop's own records of this order have changed since it was sent", ...(plan.kind === "by-hand" ? plan.reasons : [])] };
  }
  const { request, express, unsized } = plan;
  const shown = fields(draft);
  const wrong: string[] = [];
  let unfinished = false;

  if (shown.external_id !== request.external_id) wrong.push("it doesn't have this payment's reference");

  const recipient = fields(shown.recipient);
  const differs = (Object.keys(ADDRESS_WORDS) as Array<keyof typeof ADDRESS_WORDS>).filter(
    (part) => words(recipient[part]) !== words(request.recipient[part])
  );
  if (differs.length) wrong.push(`the address differs from the buyer's (${differs.map((part) => ADDRESS_WORDS[part]).join(", ")})`);

  const shipsRight = express
    ? /express/i.test(`${shown.shipping} ${shown.shipping_service_name}`)
    : words(shown.shipping) === words(request.shipping);
  if (!shipsRight) wrong.push(`it doesn't ship by the ${express ? "Express" : "standard"} shipping the buyer chose`);

  if (request.packing_slip && words(fields(shown.packing_slip).message) !== words(request.packing_slip.message)) {
    wrong.push("the buyer's gift note isn't on it as they wrote it");
  }

  // Each item takes the draft's line that fits it best, as two designs can be on the same shirt.
  const left = list(shown.items).map(fields);
  for (const item of request.items) {
    const looks = left
      .filter(({ variant_id }) => variant_id === item.variant_id)
      .map((line) => ({ line, ...compareItem(item, line) }))
      .sort((a, b) => a.wrong.length - b.wrong.length);
    if (!looks.length) {
      wrong.push(`${item.name || "an item"} isn't on it in the color and size that was bought`);
      continue;
    }
    left.splice(left.indexOf(looks[0].line), 1);
    wrong.push(...looks[0].wrong);
    unfinished ||= looks[0].unfinished;
  }
  // Whatever the draft shows of it: Printful may have sized it by itself.
  for (const name of unsized) wrong.push(`the shop has no record of how large ${name} is to be printed`);
  if (left.length || list(shown.incomplete_items).length) wrong.push("it has an item the buyer didn't pay for, or one Printful calls incomplete");

  const costs = fields(shown.costs);
  const costCents = cents(costs.total);
  const paidCents = order.amountTotal - order.amountTax;
  if (costCents !== null) {
    if (costs.currency !== "USD") wrong.push("Printful's cost isn't in US dollars");
    else if (costCents === 0) wrong.push("Printful gives no cost for it");
    else if (costCents > paidCents) {
      wrong.push(`Printful's cost is ${dollars(costCents)}, more than the ${dollars(paidCents)} the buyer paid before sales tax`);
    }
  }

  if (wrong.length) return { kind: "owner", reasons: Array.from(new Set(wrong)) };
  if (unfinished) return { kind: "later", why: "Printful is still processing its pictures" };
  if (costCents === null) return { kind: "later", why: "Printful doesn't give its cost yet" };
  return { kind: "right", costCents, paidCents };
}

/* ------------------------------------------------------------------ whose draft it is */

/** Keeps that the shop said it looks at this order's draft itself: the moment, in ms, up to which no email is known to have asked for the order by hand. */
const claimKey = (order: Pick<FulfilmentOrder, "sessionId">) => `printful-draft-shop:${order.sessionId}`;
/** Remembers that the draft is the owner's to confirm, so the shop never does it any more. */
const ownerKey = (order: Pick<FulfilmentOrder, "sessionId">) => `printful-draft-owner:${order.sessionId}`;

/**
 * Keeps, in words for the owner, why the shop's try to confirm this draft didn't work. Printful says it only
 * once, and the shop never tries again, so without this only the first email could tell.
 */
const triedKey = (order: Pick<FulfilmentOrder, "sessionId">) => `printful-draft-tried:${order.sessionId}`;

/** Keeps why a draft nobody had found anything wrong with became the owner's, as the next look may not show it any more. */
const whyKey = (order: Pick<FulfilmentOrder, "sessionId">) => `printful-draft-why:${order.sessionId}`;

/** Each such reason, in words for the owner. */
const WHY_OWNERS = {
  // Only the webhook can't tell, while the day's reminder may be going out (reminderMayHaveAsked in app/lib/waiting-orders.ts).
  asked:
    "a notice of its payment came from Stripe in the hours when the daily reminder goes out, and the shop couldn't be sure that no reminder had asked you to place the order by hand",
  late: "the time its buyer was given was up",
} as const;
type WhyOwners = keyof typeof WHY_OWNERS;

/** A note that can't be kept or read only makes the later emails say less, so neither stops a look. */
const noteWhyOwners = (order: Pick<FulfilmentOrder, "sessionId">, why: WhyOwners): Promise<void> =>
  keepNote(whyKey(order), why).catch((error) => console.error("Printful draft:", errorForLog(error)));
async function whyOwners(order: Pick<FulfilmentOrder, "sessionId">): Promise<WhyOwners | null> {
  const kept = await readNote(whyKey(order)).catch(() => null);
  return kept === "asked" || kept === "late" ? kept : null;
}

/** The longest reason kept: Printful's own text has no limit. */
const REASON_LENGTH = 300;
const shortened = (text: string) => {
  const letters = Array.from(text);
  return letters.length > REASON_LENGTH ? `${letters.slice(0, REASON_LENGTH - 1).join("")}…` : text;
};

/**
 * Without the buyer's details, as it is kept for 90 days. A note that can't be masked or kept only makes the later emails say less.
 * `why`: with any email address still in it, as one may be written right after another detail (maskBuyer).
 * `ours`: the start of it that is the shop's own words (maskBuyer).
 */
async function noteTry(order: PaidOrder, why: string, ours?: string): Promise<void> {
  try {
    await keepNote(triedKey(order), shortened(maskBuyer(why, order, ours)));
  } catch (error) {
    console.error("Printful draft:", errorForLog(error));
  }
}

/** Why the shop's try to confirm this order's draft didn't work, or null for no such try, or one it can't read. */
export const whyTryFailed = (order: Pick<FulfilmentOrder, "sessionId">): Promise<string | null> =>
  readNote(triedKey(order)).catch(() => null);

/** Whether the owner was asked to place this order by hand. Unknown counts as yes. */
const wasHandedOff = async (order: Pick<FulfilmentOrder, "sessionId">) => (await hasRunOnce(printfulHandOffKey(order))) !== false;

/** The moment kept with the shop's claim on this draft, or null when it never said that it looks at it. */
async function claimedAt(order: Pick<FulfilmentOrder, "sessionId">): Promise<Date | null> {
  const kept = await readNote(claimKey(order));
  return kept === null ? null : new Date(Number(kept));
}
const keepClaim = (order: Pick<FulfilmentOrder, "sessionId">, notAskedUntil: Date) => keepNote(claimKey(order), String(notAskedUntil.getTime()));

/** The daily run sees the draft, so its email doesn't ask for the order by hand: a claim that held before it holds until then. */
export async function extendClaim(order: Pick<FulfilmentOrder, "sessionId">, { mayHaveAsked }: Pick<DraftDeps, "mayHaveAsked">, until: Date): Promise<void> {
  const claimed = await claimedAt(order);
  if (claimed !== null && claimed < until && !mayHaveAsked(claimed)) await keepClaim(order, until);
}

/** Whether the shop may still confirm this order's draft. Unknown counts as no. */
export async function isShopsDraft(order: Pick<FulfilmentOrder, "sessionId">, { mayHaveAsked }: Pick<DraftDeps, "mayHaveAsked">): Promise<boolean> {
  const claimed = await claimedAt(order);
  return claimed !== null && !mayHaveAsked(claimed) && (await hasRunOnce(ownerKey(order))) === false && !(await wasHandedOff(order));
}

/* ------------------------------------------------------------------ looking and confirming */

type Call = NonNullable<SendOptions["fetch"]>;
/** Printful's calls, none of which may last beyond this moment. */
type CallUntil = (deadline: number) => Call;

const PROBLEM_WORDS: Record<PaymentProblem["kind"], string> = {
  refunded: "the payment was refunded",
  "part-refunded": "part of the payment was refunded",
  disputed: "the buyer has disputed the payment",
};

/** Printful's file processing takes a moment, so a new draft gets this many looks in a row, this far apart. */
const LOOKS = 3;
const BETWEEN_LOOKS_MS = 4_000;
/** Reading the payment and confirming need about this long. With less left, the daily run does it. */
const TIME_TO_CONFIRM_MS = 15_000;
/** What must be left of it once the payment is read, however long that took. */
const TIME_LEFT_TO_CONFIRM_MS = 10_000;
/** Kept back from the confirming, to ask Printful what became of it if no answer comes. */
const TIME_TO_ASK_AGAIN_MS = 5_000;

export type DraftDeps = {
  /** The payment's refund or dispute as Stripe has it now, or null. Throws when Stripe can't be read. */
  paymentProblem: () => Promise<PaymentProblem | null>;
  /** The day the buyer was to have the order by, in words, if it has passed (passedPromise in app/lib/waiting-orders.ts). */
  passedPromise: string | null;
  /** Whether a daily reminder may have asked the owner, since this moment, to place the order by hand (reminderMayHaveAsked in app/lib/waiting-orders.ts). */
  mayHaveAsked: (since: Date) => boolean;
  /** For the claim, before which nobody can have been asked. Without it, every reminder may have. */
  paidAt?: Date;
  settings?: PrintfulSettings;
  /** Looks in a row while Printful isn't finished, and the wait between them. */
  looks?: number;
  betweenLooksMs?: number;
};

/** The two steps sendToPrintful and the daily run take for an order, each under its Printful lock. */
export function draftCheck(order: PaidOrder, deps: DraftDeps): NonNullable<SendOptions["draftCheck"]> {
  const settings = deps.settings ?? printfulSettings();
  return {
    // From the payment each time: if the shop makes a draft anew, the owner deleted the one that reminders saw.
    claim: () => keepClaim(order, deps.paidAt ?? new Date(0)),
    look: async (draft, callUntil, deadline) => {
      // The switch and the live payment are asked again here, as this is where money is spent.
      const claimed = settings.autoConfirm && order.livemode ? await claimedAt(order) : null;
      if (claimed === null) return { status: draft.status };
      const isShops = await isShopsDraft(order, deps);
      // Before the look, so that nothing is confirmed later that this one finds wrong. If it can't be noted, no look.
      let isNewlyOwners = false;
      await runOnce(ownerKey(order), async () => void (isNewlyOwners = true));
      const mayConfirm = isShops && !deps.passedPromise;
      const mayHaveAsked = deps.mayHaveAsked(claimed);
      if (isNewlyOwners && !mayConfirm && (mayHaveAsked || deps.passedPromise)) await noteWhyOwners(order, mayHaveAsked ? "asked" : "late");
      const looked = await lookAndConfirm(order, draft, { ...deps, settings, ...(mayConfirm ? {} : { looks: 1 }) }, callUntil, deadline, mayConfirm);
      if (!mayConfirm) {
        return forOwner(looked, {
          isShops,
          handedOff: await wasHandedOff(order),
          mayHaveAsked,
          passedPromise: deps.passedPromise,
          tryFailed: await whyTryFailed(order),
          why: await whyOwners(order),
        });
      }
      if (looked.check?.kind === "later") {
        // If this fails it stays the owner's, and the next email says so.
        await forgetRunOnce(ownerKey(order)).catch((error) => console.error("Printful draft:", errorForLog(error)));
      }
      return looked;
    },
  };
}

/**
 * What to say of a draft the shop doesn't confirm whatever it looks like. It reads as one for the owner to confirm
 * only when nothing is wrong with it and nothing else stands in the way: then there are no reasons.
 * `isShops`: it was still the shop's until this look, so only the passed promise is in the way.
 * `handedOff`: an email surely asked the owner to place the order by hand. `mayHaveAsked`: a daily reminder may have.
 * `tryFailed`: why the shop's own try to confirm it didn't work (whyTryFailed).
 * `why`: what made it the owner's at an earlier look (WhyOwners), or null when that isn't kept.
 */
function forOwner(
  { status, check }: { status: string; check?: DraftCheck },
  { isShops, handedOff, mayHaveAsked, passedPromise, tryFailed, why }: { isShops: boolean; handedOff: boolean; mayHaveAsked: boolean; passedPromise: string | null; tryFailed: string | null; why: WhyOwners | null }
): { status: string; check?: DraftCheck } {
  if (status !== "draft") return { status };
  const reasons: string[] = [];
  if (passedPromise) reasons.push(`the buyer was to have it by ${passedPromise}, so it may only be made if they still want it`);
  if (handedOff || mayHaveAsked) {
    const asked = handedOff ? "you were asked" : "a reminder may have asked you";
    reasons.push(`${asked} to place this order by hand before this draft turned up, so if you did, delete the draft or the order is made twice`);
  }
  if (check?.kind === "owner") reasons.push(...check.reasons);
  if (tryFailed) reasons.push(`${tryFailed} (at an earlier try${check ? "" : "; the shop finds nothing else wrong with it now"})`);
  // A passed promise is given above already, so one that made it theirs isn't given twice.
  else if (check?.kind !== "owner" && !isShops && !handedOff && !mayHaveAsked && (check || passedPromise) && !(passedPromise && why === "late")) {
    const earlier = why ? WHY_OWNERS[why] : "an earlier look or try to confirm it went wrong";
    reasons.push(`${earlier}${check ? "" : ", though the shop finds nothing else wrong with it now"}`);
  }
  if (check?.kind === "later") reasons.push(check.why);
  return { status, check: { kind: "owner", reasons, ...(reasons.length === 0 && why ? { why: WHY_OWNERS[why] } : {}) } };
}

async function lookAndConfirm(
  order: PaidOrder,
  { id }: PrintfulOrder,
  { paymentProblem, settings, looks = LOOKS, betweenLooksMs = BETWEEN_LOOKS_MS }: DraftDeps & { settings: PrintfulSettings },
  callUntil: CallUntil,
  deadline: number,
  mayConfirm: boolean
): Promise<{ status: string; check?: DraftCheck }> {
  const later = (why: string) => ({ status: "draft", check: { kind: "later" as const, why } });
  /** `kept`: the same reason as noteTry takes it. */
  const tryFailed = async (why: string, kept = why, ours?: string) => {
    await noteTry(order, kept, ours);
    return { status: "draft", check: { kind: "owner" as const, reasons: [why] } };
  };
  const hasTime = (neededMs: number) => deadline - Date.now() >= neededMs;
  const path = `/orders/${id}`;
  const read = async () => {
    const { result } = await printfulRequest(settings, callUntil(deadline), "GET", path, undefined, order.giftMessage);
    return { result, status: readOrder(result, "GET /orders").status };
  };

  try {
    let verdict: Verdict;
    for (let look = 1; ; look++) {
      const { result, status } = await read();
      // Confirmed or canceled meanwhile, by the owner.
      if (status !== "draft") return { status };
      verdict = judgeDraft(order, result, settings);
      if (verdict.kind !== "later" || look >= looks || !hasTime(TIME_TO_CONFIRM_MS + betweenLooksMs)) break;
      await new Promise((resolve) => setTimeout(resolve, betweenLooksMs));
    }
    if (verdict.kind !== "right") return { status: "draft", check: verdict };
    if (!mayConfirm) return { status: "draft" };
    const outOfTime = "the shop ran out of time to confirm it";
    if (!hasTime(TIME_TO_CONFIRM_MS)) return later(outOfTime);

    // The last thing asked before the money is spent.
    let problem: PaymentProblem | null;
    try {
      problem = await paymentProblem();
    } catch {
      return later(PAYMENT_UNREAD_REASON);
    }
    if (problem) return { status: "draft", check: { kind: "owner", reasons: [PROBLEM_WORDS[problem.kind]] } };
    if (!hasTime(TIME_LEFT_TO_CONFIRM_MS)) return later(outOfTime);

    const { costCents, paidCents } = verdict;
    const confirmed = (status: string) => ({ status, check: { kind: "confirmed" as const, costCents, paidCents } });
    let status: string;
    try {
      const { result } = await printfulRequest(settings, callUntil(deadline - TIME_TO_ASK_AGAIN_MS), "POST", `${path}/confirm`, undefined, order.giftMessage);
      status = readOrder(result, "POST /orders/confirm").status;
    } catch (error) {
      if (!(error instanceof PrintfulError)) throw error;
      // No clear answer can hide a yes, so the order itself is asked. It isn't asked to confirm again now.
      const now = await read().catch(() => null);
      const isRefused = now !== null && !error.retry;
      const what = isRefused
        ? "Printful refused to confirm it"
        : `Printful gave no clear answer when the shop confirmed it${now ? "" : ", so it may be confirmed after all"}`;
      const refusal = `${what}: ${safeReason(error, order, settings)}`;
      const kept = `${what}: ${withoutSecrets(error, order, settings)}`;
      // As printfulRequest starts its error text, up to Printful's error number. What follows is Printful's.
      const ours = `${what}: Printful POST ${path}/confirm: ${error.status} `;
      if (now?.status === "failed") {
        await noteTry(order, kept, ours);
        const { status, check } = confirmed(now.status);
        return { status, check: { ...check, refusal } };
      }
      if (now && now.status !== "draft") return confirmed(now.status);
      return isRefused ? tryFailed(refusal, kept, ours) : later(refusal);
    }
    if (status !== "draft") return confirmed(status);
    return tryFailed("Printful still shows it as a draft after the shop confirmed it");
  } catch (error) {
    if (!(error instanceof PrintfulError)) throw error;
    return later(`the shop couldn't read it in Printful: ${safeReason(error, order, settings)}`);
  }
}

/** Printful's error text can quote the order back: no key or gift note may be in what is kept, logged or sent. */
function withoutSecrets(error: PrintfulError, order: PaidOrder, settings: PrintfulSettings): string {
  return maskPrintfulSecrets(error.message, settings, order.giftMessage);
}

/** Nor an email address in what is logged or sent. What is kept goes through noteTry. */
function safeReason(error: PrintfulError, order: PaidOrder, settings: PrintfulSettings): string {
  return maskEmails(withoutSecrets(error, order, settings));
}
