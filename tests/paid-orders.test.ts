import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import {
  describeFulfilment,
  listAllLineItems,
  missingOwnerEmailSettings,
  ownerAlertEmail,
  ownerEmailLine,
  ownerEmailRecipients,
  printfulFollowUp,
  printfulGaveUpEmail,
  printfulRecoveredEmail,
  ifPlacedSeparately,
  tellsOwnerToPlaceByHand,
  toOrder,
} from "../app/lib/paid-orders";
import { HANDED_OFF_REASON, PAYMENT_UNREAD_REASON, type FulfilmentResult } from "../app/lib/printful";

function lineItem(n: number): Stripe.LineItem {
  return {
    id: `li_${n}`,
    object: "item",
    amount_discount: 0,
    amount_subtotal: 3000,
    amount_tax: 0,
    amount_total: 3000,
    currency: "usd",
    description: `Tee number ${n} - Red / M`,
    quantity: 1,
    price: {
      product: { id: `prod_${n}`, object: "product", deleted: undefined, metadata: { size: "M", color: "Red", variantId: `gid://a-ok/ProductVariant/${n}`, sku: `printful-${4000 + n}` } },
    },
  } as unknown as Stripe.LineItem;
}

/** A Stripe that pages line items 100 at a time, as the real one does. */
function fakeStripe(total: number) {
  const calls: Array<Stripe.Checkout.SessionListLineItemsParams> = [];
  const all = Array.from({ length: total }, (_, i) => lineItem(i + 1));
  return {
    calls,
    checkout: {
      sessions: {
        listLineItems: async (_id: string, params: Stripe.Checkout.SessionListLineItemsParams) => {
          calls.push(params);
          const start = params.starting_after ? all.findIndex((item) => item.id === params.starting_after) + 1 : 0;
          const data = all.slice(start, start + (params.limit ?? 10));
          return { data, has_more: start + data.length < all.length };
        },
      },
    },
  };
}

const session = {
  id: "cs_test_abc",
  created: 1765180800,
  livemode: false,
  payment_intent: "pi_test_123",
  metadata: { source: "a-ok-shop-catalog" },
  customer_details: { name: "Ada Buyer", email: "ada@example.com", phone: "+15035550100" },
  collected_information: { shipping_details: { name: "Ada Buyer", address: { line1: "1 Main St", line2: null, city: "Portland", state: "OR", postal_code: "97201", country: "US" } } },
  amount_subtotal: 36000,
  amount_total: 36000,
  total_details: { amount_shipping: 0, amount_tax: 0 },
} as unknown as Stripe.Checkout.Session;

describe("every line of an order reaches the owner (B3)", () => {
  it("pages through all line items, past the first 10 and past 100", async () => {
    const stripe = fakeStripe(205);
    const items = await listAllLineItems(stripe, "cs_test_abc");
    assert.equal(items.length, 205);
    assert.equal(stripe.calls.length, 3);
    assert.equal(stripe.calls[1].starting_after, "li_100");
    assert.deepEqual(stripe.calls[0].expand, ["data.price.product"]);
  });

  it("puts all 12 lines of a 12-line order in the owner's email", async () => {
    const order = toOrder(session, await listAllLineItems(fakeStripe(12), session.id));
    assert.equal(order.items.length, 12);
    assert.equal(order.items[11].sku, "printful-4012");
    const email = ownerAlertEmail(order, { status: "off", reason: "PRINTFUL_API_TOKEN isn't set" }, new Date());
    for (let n = 1; n <= 12; n++) assert.ok(email.text.includes(`Tee number ${n} - Red / M`), `line ${n} missing`);
    assert.ok(email.text.includes("ITEMS (12 lines)"));
    assert.ok(email.subject.startsWith("[TEST] "));
  });
});

describe("the owner's email says what to do", () => {
  const retryUntil = new Date("2026-12-08T12:00:00Z");
  const before = new Date("2026-12-08T07:00:00Z");
  const after = new Date("2026-12-08T13:00:00Z");

  it("asks to confirm a draft", () => {
    const sent: FulfilmentResult = { status: "sent", externalId: "pi_1", printfulId: 77, printfulStatus: "draft", alreadyThere: false };
    const { headline, lines } = describeFulfilment(sent, retryUntil, before);
    assert.match(headline, /draft #77 to confirm/);
    assert.match(lines.join(" "), /See that each item shows its picture\. If one doesn't, put in its file and set its size, both as below\. Then confirm the order in Printful/);
  });

  it("says nothing is needed once Printful has it confirmed", () => {
    const sent: FulfilmentResult = { status: "sent", externalId: "pi_1", printfulId: 77, printfulStatus: "pending", alreadyThere: true };
    assert.match(describeFulfilment(sent, retryUntil, before).lines.join(" "), /Nothing to do/);
  });

  it("says not to place it by hand while retries go on, and to place it after", () => {
    const failed: FulfilmentResult = { status: "failed", externalId: "pi_1", reason: "Printful POST /orders: 503", retry: true };
    assert.match(describeFulfilment(failed, retryUntil, before).lines.join(" "), /Don't place it by hand yet/);
    const late = describeFulfilment(failed, retryUntil, after);
    assert.match(late.headline, /place it by hand/);
    assert.match(late.lines.join(" "), /search Printful for reference pi_1/);
  });

  it("names no hour while retries go on without saying that it may still be sent after it", () => {
    const failed: FulfilmentResult = { status: "failed", externalId: "pi_1", reason: "Printful POST /orders: 503", retry: true };
    const said = describeFulfilment(failed, retryUntil, before).lines.join(" ");
    assert.match(said, /yet, however late it gets: wait for an email that says to\. The shop may still send it, and then there would be two\./);
    assert.match(said, /UTC, and may once more after that\./);
  });

  it("on a retry that got through, or a first email a day late, says what to do if the owner placed it too", async () => {
    const order = { ...toOrder(session, await listAllLineItems(fakeStripe(1), session.id)), createdAt: new Date("2026-12-07T17:00:00Z") }; // a Monday
    const sent: FulfilmentResult = { status: "sent", externalId: "pi_1", printfulId: 77, printfulStatus: "draft", alreadyThere: false };
    const DELETE = ["If you already placed this as a separate order, delete this one, or there will be two."];
    const CANCEL = ["If you also placed this as a separate order, cancel one of the two at once."];
    assert.deepEqual([ifPlacedSeparately("draft"), ifPlacedSeparately("pending")], [DELETE, CANCEL]);
    const firstEmail = (today: string) => (result: FulfilmentResult) =>
      ownerAlertEmail(order, result, retryUntil, before, undefined, { today, actBy: "2026-12-09", promisedBy: "2026-12-24" });
    const said = ({ text, html }: { text: string; html: string }) => {
      const body = text.split("\n");
      const lines = body.filter((line) => /as a separate order/.test(line));
      assert.ok(body.some((line) => /Printful order #77/.test(line)), text);
      if (lines.length) assert.ok(body.indexOf(lines[0]) < body.findIndex((line) => /Printful order #77/.test(line)), "before what to do with it");
      for (const line of lines) assert.ok(html.includes(line), html);
      return lines;
    };
    for (const email of [(result: FulfilmentResult) => printfulRecoveredEmail(order, result, retryUntil), firstEmail("2026-12-08")]) {
      assert.deepEqual(said(email(sent)), DELETE);
      assert.deepEqual(said(email({ ...sent, printfulStatus: "failed" })), DELETE);
      assert.deepEqual(said(email({ ...sent, check: { kind: "later", why: "a picture is being processed" } })), DELETE);
      for (const printfulStatus of ["pending", "inprocess", "inreview", "onhold"]) assert.deepEqual(said(email({ ...sent, printfulStatus })), CANCEL, printfulStatus);
      assert.deepEqual(said(email({ ...sent, printfulStatus: "canceled" })), []);
    }
    assert.deepEqual(said(firstEmail("2026-12-07")(sent)), [], "nobody can have asked for it yet");
    assert.deepEqual(said(ownerAlertEmail(order, sent, retryUntil, before)), []);
  });

  it("asks to place it by hand a business day late or more: says first not to place it again", async () => {
    const order = { ...toOrder(session, await listAllLineItems(fakeStripe(1), session.id)), createdAt: new Date("2026-12-07T17:00:00Z") }; // a Monday
    const AGAIN = /If you already placed this order by hand, don(?:'|&#39;)t place it again\./;
    const emails = (result: FulfilmentResult, today: string, of = order) => {
      const day = { today, actBy: "2026-12-09", promisedBy: "2026-12-24" };
      return [ownerAlertEmail(of, result, retryUntil, before, undefined, day), printfulGaveUpEmail(of, result, retryUntil, undefined, day)];
    };
    const notSent = { status: "held", externalId: "pi_1", printful: "none" } as const;
    const asking: FulfilmentResult[] = [
      { status: "failed", externalId: "pi_1", reason: "invalid zip", retry: false },
      { status: "by-hand", reasons: ["no print file"] },
      { status: "off", reason: "REDIS_URL isn't set" },
      { ...notSent, problem: { kind: "part-refunded", refundedCents: 1000, paidCents: 36000 } },
      { ...notSent, problem: { kind: "disputed" } },
    ];
    for (const result of asking) {
      for (const { text, html } of emails(result, "2026-12-08")) {
        const ask = text.search(/place it with Printful by hand/i);
        assert.ok(ask > 0 && text.search(AGAIN) > 0 && text.search(AGAIN) < ask, text);
        assert.match(html, AGAIN);
      }
      for (const { text } of emails(result, "2026-12-07")) assert.doesNotMatch(text, AGAIN, "nobody can have asked for it yet");
      // An express order's box stands above all of that, so it says so itself.
      for (const { text } of emails(result, "2026-12-08", { ...order, express: true, items: [{ ...order.items[0], variantId: "gid://a-ok/ProductVariant/47200000000818" }] })) {
        const isLeftOpen = result.status === "held" && result.problem.kind === "disputed";
        const box = /If it isn't there, and you haven't placed it by hand already, place it with Printful by/;
        assert.equal(box.test(text), !isLeftOpen, text);
        assert.doesNotMatch(text, /Place it with Printful by [A-Z]/);
      }
    }
    for (const result of [{ status: "failed", externalId: "pi_1", reason: "503", retry: true }, { ...notSent, problem: { kind: "refunded" } }] as FulfilmentResult[]) {
      assert.doesNotMatch(emails(result, "2026-12-08")[0].text, AGAIN, "nothing to place");
    }
  });

  it("says to place it by hand right away when Printful refused it", () => {
    const refused: FulfilmentResult = { status: "failed", externalId: "pi_1", reason: "invalid zip", retry: false };
    assert.match(
      describeFulfilment(refused, retryUntil, before).lines.join("\n"),
      /^First search Printful for reference pi_1, in case an earlier attempt got through\. If it isn't there, place it with Printful by hand\.$/m
    );
  });

  it("lists why an order couldn't be sent", () => {
    const byHand: FulfilmentResult = { status: "by-hand", reasons: ["Deal hoodie: the monthly deal isn't linked to a Printful product"] };
    const { headline, lines } = describeFulfilment(byHand, retryUntil, before);
    assert.equal(headline, "place it by hand");
    assert.match(lines.join(" "), /monthly deal/);
  });

  it("gives up with the full order in the email", async () => {
    const order = toOrder(session, await listAllLineItems(fakeStripe(2), session.id));
    const failed: FulfilmentResult = { status: "failed", externalId: "pi_test_123", reason: "Printful down", retry: true };
    const email = printfulGaveUpEmail(order, failed, retryUntil);
    assert.match(email.subject, /Place A-OK order by hand/);
    assert.ok(email.text.includes("1 Main St"));
    assert.ok(email.text.includes("Tee number 2"));
    assert.match(email.text, /If it isn't there, place it with Printful by hand/);
  });

  it("escapes order text in the HTML", async () => {
    const order = toOrder({ ...session, customer_details: { ...session.customer_details, email: "<b>x</b>@example.com" } } as Stripe.Checkout.Session, []);
    const email = ownerAlertEmail(order, { status: "nothing-to-ship" }, retryUntil, before);
    assert.ok(!email.html.includes("<b>x</b>"));
  });
});

describe("the follow-up email after a run that ends the retries", () => {
  const sent: FulfilmentResult = { status: "sent", externalId: "pi_1", printfulId: 101, printfulStatus: "draft", alreadyThere: false };
  const failed: FulfilmentResult = { status: "failed", externalId: "pi_1", reason: "Printful down", retry: true };
  const off: FulfilmentResult = { status: "off", reason: "PRINTFUL_API_TOKEN isn't set" };
  const byHand: FulfilmentResult = { status: "by-hand", reasons: ["Tee: no print file"] };
  const nothing: FulfilmentResult = { status: "nothing-to-ship" };

  it("after a \"retrying\" email, gives up for every outcome but sent", () => {
    // Printful switched off, a line that no longer maps, or nothing left to ship must not end
    // quietly: the owner was told not to place the order by hand yet.
    assert.equal(printfulFollowUp(sent, true), "recovered");
    assert.equal(printfulFollowUp(failed, true), "gave-up");
    assert.equal(printfulFollowUp(off, true), "gave-up");
    assert.equal(printfulFollowUp(byHand, true), "gave-up");
    assert.equal(printfulFollowUp(nothing, true), "gave-up");
  });

  it("sends nothing more when no \"retrying\" email went out", () => {
    for (const result of [sent, failed, off, byHand, nothing]) assert.equal(printfulFollowUp(result, false), null);
  });

  it("without Redis, adds the give-up email only to a failure", () => {
    // Each run then sends its own alert, which already says "place it by hand" for the others.
    assert.equal(printfulFollowUp(sent, null), null);
    assert.equal(printfulFollowUp(failed, null), "gave-up");
    assert.equal(printfulFollowUp(off, null), null);
    assert.equal(printfulFollowUp(byHand, null), null);
    assert.equal(printfulFollowUp(nothing, null), null);
  });

  it("tells the owner the retries stopped and why, whatever ended them", async () => {
    const order = toOrder(session, await listAllLineItems(fakeStripe(1), session.id));
    const retryUntil = new Date("2026-01-01T06:00:00Z");
    for (const result of [off, byHand, nothing]) {
      const email = printfulGaveUpEmail(order, result, retryUntil);
      assert.match(email.subject, /Place A-OK order by hand/);
      assert.match(email.text, /An earlier email said not to place this order by hand yet/);
      assert.match(email.text, /First search Printful for the reference in that email/);
      assert.ok(email.text.includes("1 Main St"));
    }
    assert.match(printfulGaveUpEmail(order, off, retryUntil).text, /Automatic Printful orders are off: PRINTFUL_API_TOKEN isn't set/);
    const withReference = printfulGaveUpEmail(order, { ...off, externalId: "pi_1" }, retryUntil).text;
    assert.deepEqual(withReference.match(/First search Printful for [^,]*/g), ["First search Printful for reference pi_1"], "said once");
    assert.match(printfulGaveUpEmail(order, byHand, retryUntil).text, /Tee: no print file/);
    assert.match(printfulGaveUpEmail(order, nothing, retryUntil).text, /place by hand whatever needs making/);
  });
});

describe("after a hand-off whose email never went out", () => {
  // A run recorded the hand-off, then the email service failed, so Stripe retried. The retry's
  // result is this one, and its alert is the first email the owner gets about the order.
  const handedOff: FulfilmentResult = { status: "by-hand", reasons: [HANDED_OFF_REASON], externalId: "cs_0123456789abcdef0123456789abc" };
  const retryUntil = new Date("2026-01-01T06:00:00Z");
  const now = new Date("2026-01-01T07:00:00Z");

  it("doesn't say an email already went out, and keeps the line to search Printful first", async () => {
    const order = toOrder(session, await listAllLineItems(fakeStripe(1), session.id));
    const { headline, lines } = describeFulfilment(handedOff, retryUntil, now);
    assert.equal(headline, "place it by hand, unless you already have");
    const printfulSection = lines.join("\n");
    assert.doesNotMatch(printfulSection, /email|already told|left this order to you/i);
    assert.match(printfulSection, /First search Printful for reference cs_0123456789abcdef0123456789abc, in case an earlier attempt got through\./);

    const email = ownerAlertEmail(order, handedOff, retryUntil, now);
    assert.match(email.subject, /place it by hand/);
    assert.ok(email.text.includes("First search Printful for reference cs_0123456789abcdef0123456789abc"));
    assert.ok(email.html.includes("First search Printful for reference cs_0123456789abcdef0123456789abc"));
    assert.equal(tellsOwnerToPlaceByHand(handedOff, retryUntil, now), true);
  });

  it("names the reference once in the give-up email, rather than pointing at another email", async () => {
    const order = toOrder(session, await listAllLineItems(fakeStripe(1), session.id));
    const email = printfulGaveUpEmail(order, handedOff, retryUntil);
    assert.doesNotMatch(email.text, /the reference in that email/);
    assert.equal(email.text.split("First search Printful for reference cs_0123456789abcdef0123456789abc").length - 1, 1);
  });

  it("adds no search line to a by-hand result that never reached Printful", () => {
    const unmapped: FulfilmentResult = { status: "by-hand", reasons: ["Tee: no print file"] };
    assert.doesNotMatch(describeFulfilment(unmapped, retryUntil, now).lines.join(" "), /search Printful/);
  });
});

describe("which alerts hand the order to the owner", () => {
  const retryUntil = new Date("2026-12-08T12:00:00Z");
  const before = new Date("2026-12-08T07:00:00Z");
  const after = new Date("2026-12-08T13:00:00Z");
  const sent: FulfilmentResult = { status: "sent", externalId: "pi_1", printfulId: 101, printfulStatus: "draft", alreadyThere: false };
  const retryable: FulfilmentResult = { status: "failed", externalId: "pi_1", reason: "Printful down", retry: true };
  const refused: FulfilmentResult = { status: "failed", externalId: "pi_1", reason: "invalid zip", retry: false };
  const off: FulfilmentResult = { status: "off", reason: "REDIS_URL isn't set" };
  const byHand: FulfilmentResult = { status: "by-hand", reasons: ["Tee: no print file"] };
  const nothing: FulfilmentResult = { status: "nothing-to-ship" };

  it("matches every alert that says \"place it by hand\", and no other", () => {
    for (const [result, now, expected] of [
      [sent, before, false],
      [nothing, before, false],
      [retryable, before, false],
      [retryable, after, true],
      [refused, before, true],
      [off, before, true],
      [byHand, before, true],
    ] as Array<[FulfilmentResult, Date, boolean]>) {
      assert.equal(tellsOwnerToPlaceByHand(result, retryUntil, now), expected, JSON.stringify(result));
      const says = /place it by hand/i.test(describeFulfilment(result, retryUntil, now).lines.join(" ") + describeFulfilment(result, retryUntil, now).headline);
      const saysDont = /Don't place it by hand yet/.test(describeFulfilment(result, retryUntil, now).lines.join(" "));
      assert.equal(says && !saysDont, expected, `wording of ${JSON.stringify(result)}`);
    }
  });

  it("never asks to place an order Printful may have before it says to search there, in the lines and in the whole email", async () => {
    const order = toOrder(session, await listAllLineItems(fakeStripe(1), session.id));
    const held = { status: "held", externalId: "pi_1", printful: "unknown" } as const;
    const mayBeThere: FulfilmentResult[] = [
      refused,
      retryable,
      { ...retryable, reason: PAYMENT_UNREAD_REASON },
      { ...off, externalId: "pi_1" },
      { ...byHand, externalId: "pi_1" },
      { ...held, problem: { kind: "disputed" } },
      { ...held, problem: { kind: "part-refunded", refundedCents: 500, paidCents: 3000 } },
    ];
    for (const result of mayBeThere) {
      const printfulPart = (text: string) => text.slice(text.indexOf("\nPRINTFUL\n"));
      const texts = [
        describeFulfilment(result, retryUntil, after).lines.join("\n"),
        printfulPart(ownerAlertEmail(order, result, retryUntil, after).text),
        printfulPart(printfulGaveUpEmail(order, result, retryUntil).text),
      ];
      for (const text of texts) {
        const [search, place] = [text.indexOf("First search Printful for reference pi_1"), text.search(/place it with Printful by hand/i)];
        assert.ok(search >= 0 && search < place, text);
        assert.equal(text.match(/First search Printful/g)?.length, 1, text);
        assert.match(text, /If it isn't there, [^\n]*place it with Printful by hand/);
      }
    }
  });

  it("says nothing of a search when Printful can't have the order", () => {
    const surelyNot: FulfilmentResult[] = [off, byHand, { status: "held", externalId: "pi_1", printful: "none", problem: { kind: "disputed" } }];
    for (const result of surelyNot) {
      const text = describeFulfilment(result, retryUntil, before).lines.join("\n");
      assert.match(text, /^(?:Place|If you still want it made, place) it with Printful by hand\./m);
      assert.doesNotMatch(text, /search|isn't there/i);
    }
  });

  it("says why Printful is off without Redis", () => {
    assert.match(describeFulfilment(off, retryUntil, before).lines.join(" "), /Automatic Printful orders are off: REDIS_URL isn't set/);
  });

  it("with Printful off, says what to do with an earlier draft, unless a print's size isn't on record", () => {
    const lines = (unsized: boolean) => describeFulfilment({ ...off, externalId: "pi_1" }, retryUntil, before, { unsized }).lines.join(" ");
    for (const unsized of [false, true]) assert.match(lines(unsized), /First search Printful for reference pi_1, in case an earlier attempt got through\./);
    assert.match(lines(false), /If it's a draft there, and you haven't placed it by hand already, check it against this email, see that each item shows its picture, then confirm it instead\. If it isn't there, place it/);
    assert.doesNotMatch(lines(true), /confirm/);
  });
});

describe("the owner's order email settings, as the webhook and the build log read them", () => {
  const SET = { RESEND_API_KEY: "re_test", ORDER_NOTIFICATION_EMAIL: "owner@example.com" };

  it("reads one address or several split by commas, skipping blanks", () => {
    assert.deepEqual(ownerEmailRecipients({ ORDER_NOTIFICATION_EMAIL: " a@example.com , ,b@example.com " }), [
      "a@example.com",
      "b@example.com",
    ]);
    assert.deepEqual(ownerEmailRecipients({}), []);
  });

  it("names nothing when both settings are set", () => {
    assert.deepEqual(missingOwnerEmailSettings(SET), []);
    assert.match(ownerEmailLine(SET), /^Owner order emails \(RESEND_API_KEY, ORDER_NOTIFICATION_EMAIL\): set/);
  });

  it("names each missing setting, counting blanks and an address list with no address as missing", () => {
    assert.deepEqual(missingOwnerEmailSettings({}), ["RESEND_API_KEY", "ORDER_NOTIFICATION_EMAIL"]);
    assert.deepEqual(missingOwnerEmailSettings({ ...SET, RESEND_API_KEY: "  " }), ["RESEND_API_KEY"]);
    assert.deepEqual(missingOwnerEmailSettings({ ...SET, ORDER_NOTIFICATION_EMAIL: " , " }), ["ORDER_NOTIFICATION_EMAIL"]);
    assert.match(ownerEmailLine({ RESEND_API_KEY: "re_test" }), /^Owner order emails: off, missing ORDER_NOTIFICATION_EMAIL\./);
  });

  it("never prints a setting's value", () => {
    const secret = { RESEND_API_KEY: "re_secret_value_123", ORDER_NOTIFICATION_EMAIL: "private@example.com" };
    for (const env of [secret, { RESEND_API_KEY: secret.RESEND_API_KEY }, { ORDER_NOTIFICATION_EMAIL: secret.ORDER_NOTIFICATION_EMAIL }]) {
      const line = ownerEmailLine(env);
      assert.ok(!line.includes(secret.RESEND_API_KEY) && !line.includes(secret.ORDER_NOTIFICATION_EMAIL), line);
    }
  });
});
