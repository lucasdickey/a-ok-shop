import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type Stripe from "stripe";
import { getProductByHandle } from "@/app/lib/catalog";
import {
  GIFT_MESSAGE_FIELD_KEY,
  GIFT_MESSAGE_LABEL,
  GIFT_MESSAGE_MAX_LENGTH,
  cleanGiftMessage,
  giftMessageField,
  giftMessageFromSession,
  withoutGiftMessage,
} from "@/app/lib/gift-message";
import { createStoreCheckoutSession, type CartItemInput } from "@/app/lib/store-checkout";
import { ownerAlertEmail, toOrder } from "@/app/lib/paid-orders";
import { planPrintfulOrder, sendToPrintful, type FulfilmentOrder, type PrintfulSettings } from "@/app/lib/printful";
import { loadGiftCard } from "@/app/lib/gift-card";

/*
 * The buyer's optional gift note: typed on Stripe's checkout page, printed on Printful's packing slip,
 * shown in the owner's order email (to paste into Printful while orders are placed by hand) and on the
 * order's printable gift card. It is the buyer's own words: cleaned to plain text and kept out of logs.
 */

const NOTE = "Happy birthday, Sam. Try not to train on it.";

/* ------------------------------------------------------------------ cleaning */

describe("cleaning the gift note", () => {
  it("keeps ordinary text, accents and punctuation as written", () => {
    assert.equal(cleanGiftMessage(NOTE), NOTE);
    assert.equal(cleanGiftMessage("Joyeux Noël, Zoë! 50% more tokens <3"), "Joyeux Noël, Zoë! 50% more tokens <3");
  });

  it("is empty for nothing, blanks or anything but text", () => {
    for (const raw of [undefined, null, 42, {}, "", "   ", "\n\t"]) assert.equal(cleanGiftMessage(raw), "");
  });

  it("makes one line and drops tags, control and invisible characters, and emoji", () => {
    assert.equal(cleanGiftMessage("  Line one\r\n\nline two\tthree  "), "Line one line two three");
    assert.equal(cleanGiftMessage("<b>Hi</b> <script>alert(1)</script>there"), "Hi alert(1) there");
    assert.equal(cleanGiftMessage("Hi\u0000\u0007 \u200Bthere\u202E\uFEFF"), "Hi there");
    assert.equal(cleanGiftMessage("Merry Xmas \u{1F384}\u{1F44D}\u{1F3FD} 1\uFE0F\u20E3"), "Merry Xmas 1");
  });

  it("can't be tricked into keeping a tag by hiding a character inside it", () => {
    assert.equal(cleanGiftMessage("<\u200Bscript>x</script>"), "x");
    assert.equal(cleanGiftMessage("<\u00ADimg src=x onerror=alert(1)>hi"), "hi");
    assert.equal(cleanGiftMessage("<\u{1F381}b>bold"), "bold");
    assert.equal(cleanGiftMessage("<scr<b>ipt>alert(1)"), "<scr ipt>alert(1)", "what is left is no tag");
    assert.equal(cleanGiftMessage("before<!-- hidden -->after"), "before after");
  });

  it("keeps text that only looks like a tag, and symbols that are text", () => {
    assert.equal(cleanGiftMessage("To Sam <from Dad> xo"), "To Sam <from Dad> xo");
    assert.equal(cleanGiftMessage("a < b > c"), "a < b > c");
    assert.equal(cleanGiftMessage("A-OK\u2122 fan \u00A9 2026, love \u2665 Mom\u203C"), "A-OK\u2122 fan \u00A9 2026, love \u2665 Mom\u203C");
    assert.equal(cleanGiftMessage("Love \u2665\uFE0F"), "Love \u2665", "the heart stays, as text");
  });

  it("drops flags, and joiners that aren't between letters, but keeps them inside words", () => {
    assert.equal(cleanGiftMessage("Merry Xmas \u{1F1EC}\u{1F1E7}"), "Merry Xmas");
    assert.equal(cleanGiftMessage("\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645"), "\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645", "Persian spelling keeps its non-joiner");
    assert.equal(cleanGiftMessage("hi\u200D there\u200C"), "hi there");
    assert.equal(cleanGiftMessage("ok\u061C\u180E\u3164\u034F"), "ok");
  });

  it("cuts a long note to the limit by characters, never splitting one", () => {
    const long = "a".repeat(GIFT_MESSAGE_MAX_LENGTH - 1) + "\u{1D11E}" + "b".repeat(50);
    const cleaned = cleanGiftMessage(long);
    assert.equal(Array.from(cleaned).length, GIFT_MESSAGE_MAX_LENGTH);
    assert.ok(cleaned.endsWith("\u{1D11E}"), "the last character is whole");
  });

  it("takes the note out of text that may be logged", () => {
    assert.equal(withoutGiftMessage(`Printful refused: "${NOTE}" is too long`, NOTE), 'Printful refused: "[gift note]" is too long');
    assert.equal(withoutGiftMessage("Printful refused", ""), "Printful refused");
    assert.equal(withoutGiftMessage("Printful refused", undefined), "Printful refused");
  });

  it("takes out escaped and cut-off copies too, and leaves very short notes alone", () => {
    const quoted = `Ann said "hi" & <3 bye`;
    assert.equal(withoutGiftMessage(`{"message":"${JSON.stringify(quoted).slice(1, -1)}"}`, quoted), '{"message":"[gift note]"}');
    assert.equal(withoutGiftMessage(`bad: Ann said &quot;hi&quot; &amp; &lt;3 bye`, quoted), "bad: [gift note]");
    const body = `<html>Bad request for ${NOTE}`.slice(0, 40);
    assert.equal(withoutGiftMessage(body, NOTE), "<html>Bad request for [gift note]");
    assert.equal(withoutGiftMessage("400 Variant 4012 not found", "1"), "400 Variant 4012 not found");
  });
});

/* ------------------------------------------------------------------ the field on Stripe's page */

function fakeStripe() {
  const created: Stripe.Checkout.SessionCreateParams[] = [];
  const stripe = {
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams) => {
          created.push(params);
          return { id: `cs_test_${created.length}`, url: "https://checkout.stripe.com/c/pay/x", status: "open" } as Stripe.Checkout.Session;
        },
        list: async () => ({ data: [] }),
      },
    },
  } as unknown as Stripe;
  return { stripe, created };
}

function teeLine(): CartItemInput {
  const product = getProductByHandle("a-ok-key-rotation-tee");
  assert.ok(product);
  const variant = product.variants.edges.find(({ node }) => node.availableForSale)!.node;
  const color = variant.selectedOptions?.find((o) => o.name.toLowerCase() === "color")?.value;
  return { variantId: variant.id, quantity: 1, size: "M", color };
}

describe("the gift note field at checkout", () => {
  it("is one optional text field within Stripe's limits", () => {
    const field = giftMessageField();
    assert.equal(field.type, "text");
    assert.equal(field.optional, true);
    assert.match(field.key, /^[A-Za-z0-9]{1,200}$/, "Stripe takes letters and digits only");
    assert.equal(field.key, GIFT_MESSAGE_FIELD_KEY);
    assert.equal(field.label.custom, GIFT_MESSAGE_LABEL);
    assert.ok(GIFT_MESSAGE_LABEL.length <= 50, "Stripe's label limit is 50 characters");
    assert.equal(field.text?.maximum_length, GIFT_MESSAGE_MAX_LENGTH);
    assert.ok(GIFT_MESSAGE_MAX_LENGTH <= 255, "Stripe's text limit is 255 characters");
  });

  it("is on Stripe's page only when the checkout asks for it", async () => {
    const { stripe, created } = fakeStripe();
    const withNote = await createStoreCheckoutSession(stripe, [teeLine()], { baseUrl: "https://a-ok.ai", giftMessage: true });
    assert.ok(!("error" in withNote));
    // Beside the express phone field (app/lib/shipping.ts), which a tee's checkout also offers.
    assert.deepEqual(
      created[0].custom_fields?.filter((field) => field.key === GIFT_MESSAGE_FIELD_KEY),
      [giftMessageField()]
    );
    // Nothing else about the checkout changes.
    assert.equal(created[0].mode, "payment");
    assert.ok((created[0].custom_text?.submit as { message?: string } | undefined)?.message);

    await createStoreCheckoutSession(stripe, [teeLine()], { baseUrl: "https://a-ok.ai" });
    assert.equal(created[1].custom_fields?.some((field) => field.key === GIFT_MESSAGE_FIELD_KEY), false);
  });

  it("is offered by the shop's own checkout and the monthly deal, not the agent API", () => {
    const read = (file: string) => readFileSync(file, "utf8");
    assert.match(read("app/api/catalog/checkout/route.ts"), /giftMessage: true/);
    assert.match(read("app/api/monthly-deals/create-checkout-session/route.ts"), /giftMessage: true/);
    assert.doesNotMatch(read("app/api/acp/checkout/route.ts"), /giftMessage/);
  });
});

/* ------------------------------------------------------------------ a paid order */

const ADDRESS = { line1: "1 Main St", line2: null, city: "Portland", state: "OR", postal_code: "97201", country: "US" };

function customField(key: string, value: string | null): Stripe.Checkout.Session.CustomField {
  return {
    key,
    label: { type: "custom", custom: GIFT_MESSAGE_LABEL },
    optional: true,
    type: "text",
    text: { value, default_value: null, maximum_length: GIFT_MESSAGE_MAX_LENGTH, minimum_length: null },
  } as Stripe.Checkout.Session.CustomField;
}

function paidSession(customFields: Stripe.Checkout.Session.CustomField[]): Stripe.Checkout.Session {
  return {
    id: "cs_live_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0",
    object: "checkout.session",
    created: 1765180800,
    livemode: true,
    status: "complete",
    payment_status: "paid",
    payment_intent: "pi_3QabcDEFghiJKLmnoPQRstu1",
    metadata: { source: "a-ok-shop-catalog" },
    customer_details: { name: "Ada Buyer", email: "ada@example.com", phone: null },
    collected_information: { shipping_details: { name: "Ada Buyer", address: ADDRESS } },
    custom_fields: customFields,
    amount_subtotal: 3000,
    amount_total: 3000,
    total_details: { amount_shipping: 0, amount_tax: 0 },
  } as unknown as Stripe.Checkout.Session;
}

function teeLineItem(): Stripe.LineItem {
  const product = getProductByHandle("a-ok-key-rotation-tee")!;
  const variant = product.variants.edges.find(({ node }) => node.title === "Red / M")!.node;
  return {
    id: "li_1",
    object: "item",
    description: `${product.title} - Red / M`,
    quantity: 1,
    amount_total: 3000,
    price: { product: { id: "prod_1", deleted: undefined, metadata: { size: "M", color: "Red", variantId: variant.id, sku: variant.sku ?? "" } } },
  } as unknown as Stripe.LineItem;
}

describe("reading the note from a paid order", () => {
  it("reads the gift note field, cleaned, and ignores any other field", () => {
    assert.equal(giftMessageFromSession(paidSession([customField(GIFT_MESSAGE_FIELD_KEY, ` ${NOTE}\n`)])), NOTE);
    assert.equal(giftMessageFromSession(paidSession([customField("somethingelse", NOTE)])), "");
    assert.equal(giftMessageFromSession(paidSession([customField(GIFT_MESSAGE_FIELD_KEY, null)])), "");
    assert.equal(giftMessageFromSession(paidSession([])), "");
    assert.equal(giftMessageFromSession({ custom_fields: undefined as never }), "");
  });

  it("puts it on the order", () => {
    const order = toOrder(paidSession([customField(GIFT_MESSAGE_FIELD_KEY, NOTE)]), [teeLineItem()]);
    assert.equal(order.giftMessage, NOTE);
    assert.equal(toOrder(paidSession([]), [teeLineItem()]).giftMessage, "");
  });
});

/* ------------------------------------------------------------------ Printful's packing slip */

const SETTINGS: PrintfulSettings = {
  token: "test-printful-token",
  redis: true,
  autoConfirm: false,
  sendTestOrders: false,
  printFilesToken: "test-github-token",
  siteUrl: "https://a-ok.ai",
};

function fulfilmentOrder(giftMessage?: string): FulfilmentOrder {
  return { ...toOrder(paidSession([]), [teeLineItem()]), giftMessage };
}

describe("the note on Printful's packing slip", () => {
  it("goes in the packing slip message, and nothing else of the slip is set", () => {
    const plan = planPrintfulOrder(fulfilmentOrder(NOTE), SETTINGS);
    assert.equal(plan.kind, "order");
    if (plan.kind !== "order") return;
    assert.deepEqual(plan.request.packing_slip, { message: NOTE });
  });

  it("sends no packing slip at all without a note", () => {
    for (const note of [undefined, "", "   "]) {
      const plan = planPrintfulOrder(fulfilmentOrder(note), SETTINGS);
      assert.equal(plan.kind, "order");
      if (plan.kind === "order") assert.equal("packing_slip" in plan.request, false, JSON.stringify(note));
    }
  });

  it("is cleaned again on the way, whatever the order carries", () => {
    const plan = planPrintfulOrder(fulfilmentOrder(`<i>${"x".repeat(300)}</i>\n`), SETTINGS);
    assert.equal(plan.kind, "order");
    if (plan.kind === "order") assert.equal(plan.request.packing_slip?.message, "x".repeat(GIFT_MESSAGE_MAX_LENGTH));
  });

  it("reaches Printful in the order it creates", async () => {
    const posted: Array<{ packing_slip?: { message: string } }> = [];
    const fetch = async (url: string, init: RequestInit) => {
      if (init.method === "GET") return new Response(JSON.stringify({ code: 404, result: "Not Found" }), { status: 404 });
      const body = JSON.parse(String(init.body));
      posted.push(body);
      return new Response(JSON.stringify({ code: 200, result: { id: 7, external_id: body.external_id, status: "draft" } }), { status: 200 });
    };
    const result = await sendToPrintful(fulfilmentOrder(NOTE), { settings: SETTINGS, fetch });
    assert.equal(result.status, "sent");
    assert.deepEqual(posted[0].packing_slip, { message: NOTE });
  });

  it("is taken out of Printful's error text, which the webhook logs", async () => {
    const fetch = async (_url: string, init: RequestInit) => {
      if (init.method === "GET") return new Response(JSON.stringify({ code: 404, result: "Not Found" }), { status: 404 });
      const error = { reason: "BadRequest", message: `Packing slip message "${NOTE}" is not allowed` };
      return new Response(JSON.stringify({ code: 400, result: "Bad request", error }), { status: 400 });
    };
    const result = await sendToPrintful(fulfilmentOrder(NOTE), { settings: SETTINGS, fetch });
    assert.equal(result.status, "failed");
    if (result.status !== "failed") return;
    assert.ok(!result.reason.includes(NOTE), result.reason);
    assert.match(result.reason, /\[gift note\]/);
  });
});

/* ------------------------------------------------------------------ the owner's email */

describe("the note in the owner's order email", () => {
  const retryUntil = new Date("2026-12-10T12:00:00Z");
  const off = { status: "off", reason: "PRINTFUL_API_TOKEN isn't set" } as const;

  it("is set apart, whole, with what to do with it", () => {
    const order = toOrder(paidSession([customField(GIFT_MESSAGE_FIELD_KEY, NOTE)]), [teeLineItem()]);
    const email = ownerAlertEmail(order, off, retryUntil, retryUntil);
    const lines = email.text.split("\n");
    const heading = lines.indexOf("GIFT NOTE");
    assert.ok(heading > 0, email.text);
    assert.match(lines[heading + 1], /packing slip message/);
    assert.equal(lines[heading + 2], NOTE, "the note is a line of its own, ready to copy");
    assert.match(email.html, /<h2[^>]*>Gift note<\/h2>/);
    assert.ok(email.html.includes(NOTE));
  });

  it("is escaped in the HTML email", () => {
    const order = { ...toOrder(paidSession([]), [teeLineItem()]), giftMessage: `Tom & Jerry's "best" <3` };
    const email = ownerAlertEmail(order, off, retryUntil, retryUntil);
    assert.ok(email.html.includes("Tom &amp; Jerry&#39;s &quot;best&quot; &lt;3"), email.html);
    assert.ok(!email.html.includes("<3"));
  });

  it("isn't there when the buyer wrote none", () => {
    const email = ownerAlertEmail(toOrder(paidSession([]), [teeLineItem()]), off, retryUntil, retryUntil);
    assert.ok(!email.text.includes("GIFT NOTE"));
    assert.ok(!/Gift note/.test(email.html));
  });
});

/* ------------------------------------------------------------------ the printable gift card */

describe("the note on the printable gift card", () => {
  function stripeWith(session: Stripe.Checkout.Session) {
    return {
      checkout: {
        sessions: {
          retrieve: async () => session,
          listLineItems: async () => ({ data: [teeLineItem()], has_more: false }),
        },
      },
      paymentIntents: { retrieve: async () => { throw new Error("not used"); } },
    };
  }

  it("shows the buyer's note, cleaned, with the items", async () => {
    const card = await loadGiftCard(stripeWith(paidSession([customField(GIFT_MESSAGE_FIELD_KEY, `${NOTE} \u{1F381}`)])), paidSession([]).id);
    assert.ok(card);
    assert.equal(card.message, NOTE);
    assert.equal(card.items.length, 1);
  });

  it("has no note when the buyer wrote none", async () => {
    const card = await loadGiftCard(stripeWith(paidSession([])), paidSession([]).id);
    assert.ok(card);
    assert.equal("message" in card, false);
  });

  it("is drawn by the page as text, only when there is one", () => {
    const page = readFileSync("app/gift/[ref]/page.tsx", "utf8");
    assert.match(page, /\{card\.message && \(/);
    assert.doesNotMatch(page, /dangerouslySetInnerHTML/);
    assert.match(page, /className="ph-no-capture[^"]*"[^>]*>\s*\{card\.message\}/, "kept out of analytics");
  });
});
