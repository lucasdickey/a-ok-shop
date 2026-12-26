import { randomInt } from "crypto";
import type Stripe from "stripe";

/*
 * The A–OK gift card: a shopper pays $25, $50 or $100 on a Stripe checkout of its own, and the
 * next page shows one code worth that much off one order at the shop. Printed tees can't reach a
 * buyer in time for every occasion; a code can, the moment it is paid for.
 *
 * Not to be confused with the printable gift note (app/lib/gift-card.ts, app/gift/[ref]), which
 * the buyer of an order prints to say a present is on its way. In the code this card is a "gift
 * code" to keep the two apart; shoppers only ever see "gift card" for this and "gift note" for that.
 *
 * - Switched off unless SELL_GIFT_CARDS is "true". Off, the buying page, its checkout route and
 *   the gift guide's link answer "not found" or don't show, so no card can be bought. Selling stored
 *   value needs terms the owner approves, so it stays off until they turn it on with the terms.
 *   The thank-you page still shows a card someone has paid for, so a buyer who paid as the switch
 *   went off isn't left without their code; to anything else it answers "not found".
 * - Sold in the US only, as the terms say: the checkout opens only for a visitor whose connection
 *   seems to be in the US (GIFT_CARD_COUNTRY), the way downloads are limited to the US and Canada.
 *   Stripe Checkout has no setting for the buyer's or the card's country, only for shipping. A VPN,
 *   or a checkout link passed on to someone abroad, can still get past it. The code itself works
 *   on any order the shop takes, wherever the person given it lives.
 * - The checkout holds one line and nothing to ship, takes cards only (wallets like Apple Pay are
 *   cards; pay-later and bank methods aren't, and some refuse gift cards), takes no discount code,
 *   and can be paid for an hour, not Stripe's usual day, so turning the switch off ends sales soon.
 * - The code is chosen when the checkout opens and kept in its metadata. It becomes a Stripe
 *   promotion code only once Stripe says the checkout is paid, checked here on the server, never
 *   from the browser. Both the thank-you page and the payment webhook ask for it (issueGiftCode):
 *   whichever comes first makes it, and every later ask finds the same one. The promotion code's id
 *   is kept on the payment; before making one, Stripe is asked for a code with these letters made
 *   for this checkout, used or not; and Stripe refuses a second live code with the same letters. So
 *   one payment never gets two codes, whatever reloads, retries or races happen.
 * - Each code is single use, never expires, and takes an amount off: one shared coupon per amount
 *   (like the game's reward, app/api/discount). It works only on an order whose items come to at
 *   least the card's value, so the whole value is always spent and no balance is ever left over:
 *   several states require a small leftover balance to be paid out or reissued.
 * - Codes already sold keep working at checkout whether the switch is on or off.
 * - A card whose payment is refunded (in full or in part) or disputed gets no code, and a code it
 *   already has is turned off, unless it has been used: the shop isn't paid twice back for one card.
 *   The webhook does this when Stripe reports the refund or dispute (recheckGiftCodeOfPayment), and
 *   so does every visit to the thank-you page, by the same issueGiftCode. The code then carries
 *   turned_off in Stripe: each reason acted on, "refunded", "disputed" or "disputed,refunded", and
 *   the thank-you page says which (a dispute first). That is done once for each reason: a code the
 *   owner turns back on in Stripe afterwards (a dispute won, say) stays on, and the page shows it
 *   again, until the payment meets a reason not yet acted on (a dispute after a part refund).
 */

/** The switch, read by its literal name. Anything but "true" (any case) is off, and so is no value. */
export function giftCardsOn(value: string | undefined = process.env.SELL_GIFT_CARDS): boolean {
  return value?.trim().toLowerCase() === "true";
}

/** What a gift card can be worth, in US cents. */
export const GIFT_CARD_AMOUNTS_CENTS = [2500, 5000, 10000] as const;
export type GiftCardCents = (typeof GIFT_CARD_AMOUNTS_CENTS)[number];

/** The buying page and the thank-you page's paths. */
export const GIFT_CARD_PATH = "/gift-card";
export const GIFT_CARD_THANKS_PATH = "/checkout/gift-card";
/** Where the card's full terms are: their own section of the Terms page. */
export const GIFT_CARD_TERMS_PATH = "/terms#gift-cards";

/** Gift cards are sold in the US only: the country a buyer's connection has to be in. */
export const GIFT_CARD_COUNTRY = "US";
/** Why a gift card checkout is refused for a visitor outside the US, or whose country is unknown. */
export const GIFT_CARD_COUNTRY_NOTE =
  "Gift cards are sold in the US only, and we couldn't confirm you're there. If you're in the US and using a VPN, turn it off and try again.";

/** Marks a Stripe checkout and payment as a gift card, so the webhook never sends it to Printful. */
export const GIFT_CARD_SOURCE = "a-ok-gift-card";
const CENTS_KEY = "gift_card_cents";
const CODE_KEY = "gift_card_code";
/** On the payment: the id of the promotion code it bought. */
export const PROMOTION_CODE_KEY = "gift_card_promotion_code";

/**
 * The card's terms in short, listed on the buying page before anyone pays. Keep them the same as
 * the terms the owner approves; the minimum order is what issueGiftCode sets on each code.
 */
export const GIFT_CARD_TERMS = [
  "Use it on one order at a-ok.ai whose items come to at least the card's value: a $50 card on $50 or more. So none of it is left over. Shipping and any tax are charged as usual.",
  "It doesn't expire, and there are no fees.",
  "It can't be exchanged for cash, except where the law requires it. Once it has been used, it can't be refunded.",
  "Anyone with the code can use it, so share it only with the person it's for. Lost it? Write to info@a-ok.ai with your Stripe receipt and we'll look it up.",
] as const;

/** "$25", "$50", "$100": whole dollars, as the cards are sold. */
export function giftCardDollars(cents: number): string {
  return `$${Math.round(cents / 100)}`;
}

/** The amounts sold, in words: "$25, $50 or $100". */
export function giftCardAmountsText(): string {
  const dollars = GIFT_CARD_AMOUNTS_CENTS.map(giftCardDollars);
  return `${dollars.slice(0, -1).join(", ")} or ${dollars[dollars.length - 1]}`;
}

/** An amount the shop sells, or null. Takes a number or its digits, as a form or JSON may send it. */
export function parseGiftCardCents(value: unknown): GiftCardCents | null {
  const cents = typeof value === "string" && /^\d{1,6}$/.test(value.trim()) ? Number(value) : value;
  return GIFT_CARD_AMOUNTS_CENTS.find((amount) => amount === cents) ?? null;
}

// Letters and digits only (Stripe allows nothing else), with no 0/O or 1/I to misread off paper.
const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const CODE_PATTERN = /^GIFT[23456789A-HJ-NP-Z]{12}$/;

/** A new code: GIFT and 12 random characters (60 bits), from the system's secure random source. */
export function newGiftCode(pick: (max: number) => number = randomInt): string {
  let code = "GIFT";
  for (let i = 0; i < 12; i++) code += CODE_ALPHABET[pick(CODE_ALPHABET.length)];
  return code;
}

/** The code in groups of four, for reading off a card. */
export function giftCodeGroups(code: string): string[] {
  return code.match(/.{1,4}/g) ?? [code];
}

/** Stripe's labels for a checkout, as app/lib/checkout-labels.ts builds them (strings only). */
type Labels = Record<string, string | undefined>;

/** How long a gift card checkout can be paid for: an hour (Stripe allows 30 minutes to a day). */
export const GIFT_CARD_CHECKOUT_SECONDS = 60 * 60;

/**
 * The Checkout Session for one gift card. `code` and `now` (milliseconds) are for tests; a real
 * checkout draws a new code and uses the clock.
 */
export function giftCardCheckoutParams(
  cents: GiftCardCents,
  options: { baseUrl: string; labels?: Labels; code?: string; now?: number }
): Stripe.Checkout.SessionCreateParams {
  const name = `A-OK gift card, ${giftCardDollars(cents)}`;
  const dollars = giftCardDollars(cents);
  const labels = Object.fromEntries(
    Object.entries(options.labels ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === "string")
  );
  return {
    mode: "payment",
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: cents,
          product_data: {
            name,
            description: `One code worth ${dollars} off an order of ${dollars} or more at a-ok.ai, shown as soon as you pay. No expiry.`,
          },
        },
      },
    ],
    payment_method_types: ["card"],
    allow_promotion_codes: false,
    submit_type: "pay",
    expires_at: Math.floor((options.now ?? Date.now()) / 1000) + GIFT_CARD_CHECKOUT_SECONDS,
    success_url: `${options.baseUrl}${GIFT_CARD_THANKS_PATH}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${options.baseUrl}${GIFT_CARD_PATH}`,
    client_reference_id: labels.posthog_distinct_id,
    metadata: {
      ...labels,
      source: GIFT_CARD_SOURCE,
      [CENTS_KEY]: String(cents),
      [CODE_KEY]: options.code ?? newGiftCode(),
    },
    payment_intent_data: {
      description: name,
      metadata: { source: GIFT_CARD_SOURCE, [CENTS_KEY]: String(cents) },
    },
    custom_text: {
      submit: { message: "Sold in the US only. Your code shows on the next page as soon as you pay." },
    },
  };
}

/** True for a checkout this module opened, whatever its state. */
export function isGiftCardSession(session: Pick<Stripe.Checkout.Session, "metadata">): boolean {
  return session.metadata?.source === GIFT_CARD_SOURCE;
}

/** True for a Checkout Session id, the only reference the thank-you page takes. */
export function isCheckoutSessionId(value: unknown): value is string {
  return typeof value === "string" && /^cs_(?:live|test)_[A-Za-z0-9]{20,200}$/.test(value);
}

export type GiftCode = {
  /** ready: can be used; used: spent on an order; off: turned off in Stripe (after a refund, say). */
  status: "ready" | "used" | "off";
  code: string;
  cents: GiftCardCents;
};

/** Why a card's money went back, or may: the card then has no code that works. */
export type MoneyBack = "refunded" | "disputed";

/** What the thank-you page can show for a checkout, or null when it isn't a gift card at all. */
export type GiftCodeAnswer = GiftCode | { status: "unpaid" } | { status: "refunded" } | { status: "disputed" };

/** On a code turned off by the shop: why, as a MoneyBack. */
export const TURNED_OFF_KEY = "turned_off";

/** Every reason, in the order the page and the code's note give them: a dispute first. */
const MONEY_BACK: readonly MoneyBack[] = ["disputed", "refunded"];

/**
 * Each reason a card's money went back, or may: from Stripe's own record of the charge (refunded,
 * any part of it, or disputed), and from the event that asked, if any, since a dispute's event may
 * come before its charge shows it. A dispute first; empty for neither.
 */
function moneyBack(charge: Stripe.PaymentIntent["latest_charge"], reported?: MoneyBack): MoneyBack[] {
  const seen = new Set<MoneyBack>(reported ? [reported] : []);
  if (charge && typeof charge !== "string") {
    if (charge.disputed) seen.add("disputed");
    if (charge.refunded || charge.amount_refunded > 0) seen.add("refunded");
  }
  return MONEY_BACK.filter((reason) => seen.has(reason));
}

/** The shared coupon behind every card of one amount. */
export function giftCardCouponId(cents: GiftCardCents): string {
  return `aok-gift-card-${cents}`;
}

const stripeCode = (error: unknown) => (error as { code?: string } | null)?.code;

async function giftCardCoupon(stripe: Stripe, cents: GiftCardCents): Promise<string> {
  const id = giftCardCouponId(cents);
  // Which products it is limited to, if any, comes only when asked for.
  const expand = ["applies_to"];
  let coupon: Stripe.Coupon | null = null;
  try {
    coupon = await stripe.coupons.retrieve(id, { expand });
  } catch (error) {
    if (stripeCode(error) !== "resource_missing") throw error;
  }
  if (!coupon) {
    try {
      coupon = await stripe.coupons.create({
        id,
        amount_off: cents,
        currency: "usd",
        duration: "once",
        name: `A-OK gift card ${giftCardDollars(cents)}`,
        metadata: { source: GIFT_CARD_SOURCE },
      });
    } catch (error) {
      // Made a moment ago by another request for the same amount.
      if (stripeCode(error) !== "resource_already_exists") throw error;
      coupon = await stripe.coupons.retrieve(id, { expand });
    }
  }
  // A coupon edited or replaced by hand would sell the wrong value: stop, and let the logs say why.
  if (coupon.amount_off !== cents || coupon.currency !== "usd" || coupon.percent_off || !coupon.valid) {
    throw new Error(`Coupon ${id} isn't ${giftCardDollars(cents)} off in US dollars; no gift code made`);
  }
  // Nor may it carry a limit the card's terms don't have: a code stops working when its coupon does.
  if (coupon.redeem_by || coupon.max_redemptions || coupon.applies_to?.products?.length) {
    throw new Error(`Coupon ${id} has an end date, a use limit or a product limit; no gift code made`);
  }
  return coupon.id;
}

/** The promotion code this checkout made, found by its code whether live, used or off, or null. */
async function findPromotionCode(stripe: Stripe, code: string, sessionId: string): Promise<Stripe.PromotionCode | null> {
  const { data } = await stripe.promotionCodes.list({ code, limit: 10 });
  return data.find((promotion) => promotion.metadata?.checkout_session === sessionId) ?? null;
}

function describe(promotion: Stripe.PromotionCode, cents: GiftCardCents): GiftCode {
  // Stripe turns a code off once it has had its one use, so a used code is told apart first.
  const used = promotion.max_redemptions !== null && promotion.times_redeemed >= promotion.max_redemptions;
  return { status: used ? "used" : promotion.active ? "ready" : "off", code: promotion.code, cents };
}

/** Stripe's short name for what went wrong, never its message, which may quote the code. */
function stripeProblem(error: unknown): string {
  const { code, type } = (error ?? {}) as { code?: unknown; type?: unknown };
  return typeof code === "string" && code ? code : typeof type === "string" && type ? type : "an error";
}

/**
 * The gift code a checkout bought, made the first time it is asked for once Stripe shows the
 * checkout paid. Null when the checkout doesn't exist, isn't a gift card, or its record is out of
 * shape (logged). Throws when Stripe can't be reached or is still busy with another request for the
 * same code: the page says to reload, and the webhook fails so Stripe tries it again. `reported` is
 * for the webhook: a refund or dispute its event reports, counted even before the charge shows it.
 */
export async function issueGiftCode(
  stripe: Stripe,
  sessionId: string,
  reported?: MoneyBack
): Promise<GiftCodeAnswer | null> {
  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["payment_intent.latest_charge"] });
  } catch (error) {
    if (stripeCode(error) === "resource_missing") return null;
    throw error;
  }
  if (!isGiftCardSession(session)) return null;

  const cents = parseGiftCardCents(session.metadata?.[CENTS_KEY]);
  const code = session.metadata?.[CODE_KEY];
  // Only this module writes these, and the buyer paid exactly the card's value in dollars.
  if (!cents || !code || !CODE_PATTERN.test(code) || session.currency !== "usd" || session.amount_subtotal !== cents) {
    console.error(`Gift card checkout ${sessionId} doesn't match a card the shop sells; no gift code made`);
    return null;
  }

  if (session.status !== "complete" || session.payment_status !== "paid") return { status: "unpaid" };

  const payment =
    typeof session.payment_intent === "string"
      ? await stripe.paymentIntents.retrieve(session.payment_intent, { expand: ["latest_charge"] })
      : session.payment_intent;
  if (!payment) return { status: "unpaid" };

  // Made before: the same one, as it stands now. Or made by a run that stopped before noting it on
  // the payment: found by its letters, even once used or turned off, when Stripe would no longer
  // refuse a second live code with them.
  const madeId = payment.metadata?.[PROMOTION_CODE_KEY];
  let promotion = madeId ? await stripe.promotionCodes.retrieve(madeId) : await findPromotionCode(stripe, code, session.id);

  // Refunded or disputed: no code is made, and one made before is turned off unless used.
  const back = moneyBack(payment.latest_charge, reported);
  if (back.length) return promotion ? turnOffUnlessUsed(stripe, promotion, cents, back) : { status: back[0] };
  if (madeId && promotion) return describe(promotion, cents);

  if (!promotion) {
    const coupon = await giftCardCoupon(stripe, cents);
    try {
      promotion = await stripe.promotionCodes.create(
        {
          promotion: { type: "coupon", coupon },
          code,
          max_redemptions: 1,
          // Only on an order whose items come to the card's value or more, so none of it is ever left over.
          restrictions: { minimum_amount: cents, minimum_amount_currency: "usd" },
          metadata: { source: GIFT_CARD_SOURCE, checkout_session: session.id, payment_intent: payment.id },
        },
        // Two asks at once with one key make one code. Stripe keeps a key's answer for a day, errors
        // too, so the key changes each hour: an error it kept holds a code up for an hour at most.
        { idempotencyKey: `gift-card-code-${session.id}-${Math.floor(Date.now() / 3_600_000)}` }
      );
    } catch (error) {
      // Stripe refuses a second live code with the same letters: this checkout's code was made already.
      promotion = await findPromotionCode(stripe, code, session.id);
      if (!promotion) throw new Error(`No gift code made for checkout ${session.id} (Stripe: ${stripeProblem(error)})`);
    }
  }

  await stripe.paymentIntents.update(payment.id, { metadata: { [PROMOTION_CODE_KEY]: promotion.id } });
  console.log(`Gift code made for checkout ${session.id}: ${giftCardDollars(cents)}`);

  // A refund or dispute that came after the payment was read above, while the code was being made,
  // may have found no code to turn off. Read the charge again now the code exists: any later one
  // finds it, by the id just noted or by its letters.
  const late = moneyBack((await stripe.paymentIntents.retrieve(payment.id, { expand: ["latest_charge"] })).latest_charge);
  if (late.length) return turnOffUnlessUsed(stripe, promotion, cents, late);
  return describe(promotion, cents);
}

/**
 * Turns off the code of a card whose money went back, and notes why on it, unless it was used: an
 * order it paid for has gone already. Once for each reason: Stripe keeps a charge marked refunded or
 * disputed for good, so a code the owner turned back on after that is left on, until a reason not
 * yet noted on it comes (a dispute after a part refund, or a refund after a dispute). Returns what
 * the thank-you page shows. `reasons` is moneyBack's, never empty.
 */
async function turnOffUnlessUsed(
  stripe: Stripe,
  promotion: Stripe.PromotionCode,
  cents: GiftCardCents,
  reasons: MoneyBack[]
): Promise<GiftCodeAnswer> {
  const now = describe(promotion, cents);
  if (now.status === "used") return now;
  const shown = { status: reasons[0] };
  const noted = (promotion.metadata?.[TURNED_OFF_KEY] ?? "").split(",");
  if (reasons.some((reason) => !noted.includes(reason))) {
    const all = MONEY_BACK.filter((reason) => reasons.includes(reason) || noted.includes(reason)).join(",");
    await stripe.promotionCodes.update(promotion.id, { active: false, metadata: { [TURNED_OFF_KEY]: all } });
    console.log(`Gift code ${promotion.id} turned off: payment ${all}`);
    return shown;
  }
  return promotion.active ? now : shown;
}

/**
 * For Stripe's refund and dispute events: the gift card checkout that took this payment, if any, is
 * looked at again by issueGiftCode, which turns its unused code off. `reported` is what the event
 * says happened. Null, having changed nothing, for a payment that isn't a gift card's (a tee order,
 * an agent's order).
 */
export async function recheckGiftCodeOfPayment(
  stripe: Stripe,
  paymentIntentId: string,
  reported?: MoneyBack
): Promise<GiftCodeAnswer | null> {
  const { data } = await stripe.checkout.sessions.list({ payment_intent: paymentIntentId, limit: 1 });
  const session = data[0];
  if (!session || !isGiftCardSession(session)) return null;
  return issueGiftCode(stripe, session.id, reported);
}
