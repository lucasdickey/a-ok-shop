import { afterEach, beforeEach, describe, it, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type Stripe from "stripe";
import { findCatalogVariant, getAgentProducts, getProductByHandle } from "@/app/lib/catalog";
import { PLACING_BUSINESS_DAYS } from "@/app/lib/christmas-delivery";
import { CHECKING_BUSINESS_DAYS } from "@/app/lib/placing";
import {
  agentDeliveryLines,
  checkoutDeliveryNote,
  deliveryTime,
  expressDeliveryTime,
  expressFor,
  expressLongestBusinessDays,
  orderEmailDeliveryLine,
  thankYouDeliverySteps,
} from "@/app/lib/delivery-time";
import { MONTHLY_DEAL, MONTHLY_DEAL_HANDLE, monthlyDealVariantId } from "@/app/lib/monthly-deal";
import { giveNewPrintFile } from "./support/new-print-file";
import { planPrintfulOrder, printfulSettings, type FulfilmentOrder } from "@/app/lib/printful";
import { fetchOrderDelivery } from "@/app/lib/order-ships-to";
import { loadOrderSummary } from "@/app/lib/order-summary";
import {
  AUTOMATIC_ORDER_SETTINGS,
  EXPRESS_PLACING_BUSINESS_DAYS,
  automaticOrdersLine,
  checkoutPlacingDays,
  missingAutomaticOrderSettings,
  orderPlacingDays,
  placingBusinessDays,
  productsPlacedByHand,
  sendsByItself,
} from "@/app/lib/placing-days";
import { createStoreCheckoutSession, type CartItemInput } from "@/app/lib/store-checkout";

/*
 * The wait to place an order with Printful follows the shop's own settings (app/lib/placing-days.ts):
 * it drops to a day in every delivery time only when automatic Printful orders are fully on, and the order
 * can go to Printful, and be checked and confirmed, by itself. Until then, the wording is today's, word for word.
 */

/** Every setting the automatic order path needs, with made-up values that must never be printed. */
const ALL_ON: Record<string, string> = {
  STRIPE_SECRET_KEY: "sk_live_NEVER_PRINT_1",
  STRIPE_WEBHOOK_SECRET_1: "whsec_NEVER_PRINT_2",
  PRINTFUL_API_TOKEN: "pf_NEVER_PRINT_3",
  REDIS_URL: "redis://user:NEVER_PRINT_4@redis.example:6379",
  PRINTFUL_AUTO_CONFIRM: "true",
  PRINT_FILES_GITHUB_TOKEN: "github_pat_NEVER_PRINT_5",
};

/** Each setting the path needs, by the names in the shop's environment that can provide it. */
const NEEDED: Array<{ label: string; names: string[] }> = [
  { label: "STRIPE_SECRET_KEY", names: ["STRIPE_SECRET_KEY"] },
  { label: "a Stripe webhook secret", names: ["STRIPE_WEBHOOK_SECRET_1", "STRIPE_WEBHOOK_SECRET_2", "STRIPE_WEBHOOK_SECRET"] },
  { label: "PRINTFUL_API_TOKEN", names: ["PRINTFUL_API_TOKEN"] },
  { label: "REDIS_URL", names: ["REDIS_URL"] },
  { label: "PRINTFUL_AUTO_CONFIRM", names: ["PRINTFUL_AUTO_CONFIRM"] },
  { label: "a print-file source", names: ["PRINT_FILES_GITHUB_TOKEN", "PRINTFUL_FILE_BASE_URL"] },
];

/** The build's answer about the print-files key: accepted, unless a test says otherwise. */
const KEY_ENDS = "AOK_PRINT_FILES_KEY_ENDS";
beforeEach(() => void (process.env[KEY_ENDS] = "never"));

const without = (names: string[]): Record<string, string> =>
  Object.fromEntries(Object.entries(ALL_ON).filter(([name]) => !names.includes(name)));

const colorOf = (node: { selectedOptions?: Array<{ name: string; value: string }> }) =>
  node.selectedOptions?.find((option) => option.name.toLowerCase() === "color")?.value ?? "";
const sizeOf = (node: { selectedOptions?: Array<{ name: string; value: string }> }) =>
  node.selectedOptions?.find((option) => option.name.toLowerCase() === "size")?.value ?? "";

/** A variant for sale of a product printed on the front from a print file: one the shop can send by itself. */
function frontPrintVariant(handle = "a-ok-all-angles-tee", color = "White") {
  const product = getProductByHandle(handle);
  assert.ok(product, `${handle} is in the catalog`);
  const variant = product.variants.edges
    .map((edge) => edge.node)
    .find((node) => node.availableForSale && colorOf(node) === color && sizeOf(node) === "M");
  assert.ok(variant, `${handle} sells ${color} in M`);
  return variant;
}

/** Products whose drafts the shop can't judge, so the owner confirms them. */
const CONFIRMED_BY_HAND = ["a-ok-baby-ape-little-operator", "a-ok-cap"];

/** Puts back the print files handPlacedVariant() took away, after each test. */
let restoreHandPlaced: (() => void) | null = null;
afterEach(() => restoreHandPlaced?.());

/**
 * A variant for sale that the shop places by hand. Since 14 December 2026 every catalog product on sale
 * goes to Printful by itself (the Ape-ocalypse Drip hoodie's Gray, the last one placed by hand, is Gildan
 * 18500 Sport Grey now), so this stands one in: the Drip hoodie in Gray with its print files taken away
 * until the test ends, which the order planner hands to the owner. The cart line names size M.
 */
function handPlacedVariant() {
  const handle = "ape-ocalypse-drip-dress-for-the-unknown";
  const product = getProductByHandle(handle);
  assert.ok(product, `${handle} is in the catalog`);
  const variant = product.variants.edges.map((edge) => edge.node).find((node) => node.availableForSale && colorOf(node) === "Gray");
  assert.ok(variant, `${handle} sells Gray`);
  const design = findCatalogVariant(variant.id)?.product.printful;
  assert.ok(design, `${handle} has a Printful design`);
  if (!restoreHandPlaced) {
    const { files, backFiles } = design;
    const withoutGray = (map: Record<string, string>) => Object.fromEntries(Object.entries(map).filter(([color]) => color !== "Gray"));
    design.files = withoutGray(files);
    if (backFiles) design.backFiles = withoutGray(backFiles);
    restoreHandPlaced = () => {
      design.files = files;
      design.backFiles = backFiles;
      restoreHandPlaced = null;
    };
  }
  assert.equal(sendsByItself(variant.id), false, `${handle} Gray stands in for an item placed by hand`);
  return { ...variant, selectedOptions: [...(variant.selectedOptions ?? []), { name: "Size", value: "M" }] };
}

// Today's wording, typed out in full: nothing about it may change while orders are placed by hand.
const TODAY = {
  deliveryTime:
    "We place your order with our print partner within 1-2 business days; from then, delivery takes about " +
    "7-10 business days in the US and 6-9 in Canada. In all, allow up to 12 business days in the US and 11 in Canada.",
  usOnly:
    "We place your order with our print partner within 1-2 business days; from then, delivery takes about " +
    "7-10 business days in the US. In all, allow up to 12 business days in the US.",
  thankYou: [
    "We place your order with our print partner within 1-2 business days",
    "From then, delivery takes about 7-10 business days in the US and 6-9 in Canada, printing or embroidery included",
  ],
  agents: [
    "Each piece is made for your order. We place it with our print partner within 1-2 business days.",
    "From then, delivery takes about 7-10 business days in the US and 6-9 in Canada, printing or embroidery included.",
  ],
};

// With nobody placing the order: Printful's own time, and the day the shop's own check can take.
const AUTOMATIC = Object.fromEntries(
  Object.entries(TODAY).map(([name, text]) => [
    name,
    JSON.parse(
      JSON.stringify(text).replace(/within 1-2 business days/g, "within 1 business day").replace("up to 12", "up to 11").replace("11 in Canada", "10 in Canada")
    ),
  ])
) as typeof TODAY;

/** Every shared delivery line, for a wait. */
function wording(placingDays: number) {
  return {
    deliveryTime: deliveryTime(placingDays),
    usOnly: deliveryTime(placingDays, ["US"]),
    checkout: checkoutDeliveryNote(placingDays),
    email: orderEmailDeliveryLine(placingDays),
    thankYou: thankYouDeliverySteps(placingDays),
    agents: agentDeliveryLines(placingDays),
  };
}

describe("with every setting on", () => {
  it("an order the shop can send by itself waits a day at most: 7-10 from then in the US, 6-9 in Canada", () => {
    const days = placingBusinessDays([frontPrintVariant().id], ALL_ON);
    assert.equal(days, CHECKING_BUSINESS_DAYS);
    const lines = wording(days);
    assert.equal(lines.deliveryTime, AUTOMATIC.deliveryTime);
    assert.equal(lines.usOnly, AUTOMATIC.usOnly);
    assert.equal(lines.checkout, `Made to order. ${AUTOMATIC.deliveryTime}`);
    assert.equal(lines.email, `Your items are made to order. ${AUTOMATIC.deliveryTime}`);
    assert.deepEqual(lines.thankYou, AUTOMATIC.thankYou);
    assert.deepEqual(lines.agents, AUTOMATIC.agents);
    for (const text of [lines.deliveryTime, lines.checkout, lines.email, ...lines.thankYou, ...lines.agents]) {
      assert.doesNotMatch(text, /1-2|12 business days|11 in Canada/i, text);
    }
  });

  it("either print-file source will do, and any one of the three webhook secrets", () => {
    const variant = [frontPrintVariant().id];
    const fileBase = { ...without(["PRINT_FILES_GITHUB_TOKEN"]), PRINTFUL_FILE_BASE_URL: "https://files.example" };
    assert.equal(placingBusinessDays(variant, fileBase), CHECKING_BUSINESS_DAYS);
    for (const name of ["STRIPE_WEBHOOK_SECRET_1", "STRIPE_WEBHOOK_SECRET_2", "STRIPE_WEBHOOK_SECRET"]) {
      const env = { ...without(["STRIPE_WEBHOOK_SECRET_1"]), [name]: "whsec_x" };
      assert.equal(placingBusinessDays(variant, env), CHECKING_BUSINESS_DAYS, name);
    }
  });

  it("an order with any item still placed by hand keeps today's wait", () => {
    const front = frontPrintVariant().id;
    for (const [label, ids] of [
      ["a product with no print file on record yet", [handPlacedVariant().id]],
      ["one by-hand item beside one that could go", [front, handPlacedVariant().id]],
      ["an item the catalog doesn't know", ["gid://a-ok/ProductVariant/does-not-exist"]],
      ["an order with no items read", []],
    ] as const) {
      assert.equal(placingBusinessDays(ids, ALL_ON), PLACING_BUSINESS_DAYS, label);
    }
  });

  it("the monthly deal goes by itself in every size and colour it sells, and an id it doesn't sell keeps the wait", () => {
    // Linked to the Gildan 18500 since 14 December 2026 (MONTHLY_DEAL_PRINTFUL in app/lib/monthly-deal.ts).
    for (const size of MONTHLY_DEAL.sizes) {
      for (const color of MONTHLY_DEAL.colors) {
        const deal = monthlyDealVariantId(size, color);
        assert.equal(sendsByItself(deal), true, `${color} ${size}`);
        assert.equal(placingBusinessDays([deal, frontPrintVariant().id], ALL_ON), CHECKING_BUSINESS_DAYS, `${color} ${size}`);
      }
    }
    for (const id of [monthlyDealVariantId("XS", "Black"), monthlyDealVariantId("M", "Purple"), monthlyDealVariantId("3XL", "Navy")]) {
      assert.equal(sendsByItself(id), false, id);
      assert.equal(placingBusinessDays([id], ALL_ON), PLACING_BUSINESS_DAYS, id);
    }
    // A line whose size or colour differs from what its id names goes to the owner, as the planner refuses it.
    assert.equal(sendsByItself({ variantId: monthlyDealVariantId("M", "Black"), size: "L" }), false);
    assert.equal(sendsByItself({ variantId: monthlyDealVariantId("M", "Black"), size: "M", color: "Black" }), true);
  });

  it("a page about no particular order checks every product on sale, so it keeps the wait while any is placed by hand", () => {
    // Since 14 December 2026 everything on sale goes by itself: the Drip hoodie's Gray was linked, then the
    // monthly deal. But the owner still confirms two: the shop can't judge the cap's stitching, nor see the
    // size of the Baby Ape's picture in a draft (app/lib/draft-check.ts). So a page about no order keeps the wait.
    assert.deepEqual(productsPlacedByHand().sort(), CONFIRMED_BY_HAND);
    // Should anything else on sale go by hand again (the stand-in), the list names it.
    handPlacedVariant();
    assert.deepEqual(productsPlacedByHand().sort(), [...CONFIRMED_BY_HAND, "ape-ocalypse-drip-dress-for-the-unknown"].sort());
    assert.equal(placingBusinessDays(undefined, ALL_ON), PLACING_BUSINESS_DAYS);
  });
});

describe("a print whose size isn't on record", () => {
  it("keeps the wait, as the shop won't confirm it: with its size it goes by itself", () => {
    const handle = "a-ok-blueprint-sweatshirt";
    const { id } = getProductByHandle(handle)!.variants.edges.find(({ node }) => node.availableForSale)!.node;
    assert.equal(sendsByItself(id), true);
    const restore = giveNewPrintFile(handle);
    try {
      assert.equal(sendsByItself(id), false);
    } finally {
      restore();
    }
  });
});

describe("an agent order is judged as it will really be placed", () => {
  // An agent sends its size apart from the variant, and the purchase accepts any size sold in the
  // variant's colour. The order planner refuses a line whose size or colour differs from its variant's,
  // and the owner places it by hand, so the promise must not drop the wait for it.
  const worldModelRed = (size: string) => {
    const product = getProductByHandle("a-ok-world-model-tee");
    assert.ok(product, "the World Model Tee is in the catalog");
    const variant = product.variants.edges
      .map((edge) => edge.node)
      .find((node) => node.availableForSale && colorOf(node) === "Red" && sizeOf(node) === size);
    assert.ok(variant, `the World Model Tee sells Red ${size}`);
    return variant.id;
  };

  /** The order planner's own verdict, with every setting on, for a one-line US order. */
  const plannerSendsIt = (variantId: string, size: string, color: string) => {
    const order: FulfilmentOrder = {
      sessionId: "pi_mismatch_test",
      paymentIntentId: "pi_mismatch_test",
      livemode: true,
      customerName: "",
      customerEmail: "buyer@example.com",
      customerPhone: "",
      shippingName: "Test Buyer",
      shippingAddress: { line1: "1 Main St", city: "New York", state: "NY", postal_code: "10001", country: "US" },
      items: [{ name: "A-OK World Model Tee", quantity: 1, size, color, variantId, sku: "", amountTotal: 3600 }],
    };
    return planPrintfulOrder(order, printfulSettings(ALL_ON)).kind !== "by-hand";
  };

  it("the Red XS variant sent with size S keeps the wait, as the planner sends it to the owner", () => {
    const xs = worldModelRed("XS");
    assert.equal(placingBusinessDays([xs], ALL_ON), CHECKING_BUSINESS_DAYS, "the variant alone can go by itself");
    assert.equal(plannerSendsIt(xs, "S", "Red"), false, "the planner refuses the mismatch");
    assert.equal(sendsByItself({ variantId: xs, size: "S", color: "Red" }), false);
    assert.equal(placingBusinessDays([{ variantId: xs, size: "S", color: "Red" }], ALL_ON), PLACING_BUSINESS_DAYS);
    assert.deepEqual(wording(placingBusinessDays([{ variantId: xs, size: "S", color: "Red" }], ALL_ON)), wording(PLACING_BUSINESS_DAYS));
  });

  it("the same variant sent with its own size still waits a day at most", () => {
    const xs = worldModelRed("XS");
    assert.equal(placingBusinessDays([{ variantId: xs, size: "XS", color: "Red" }], ALL_ON), CHECKING_BUSINESS_DAYS);
  });

  it("a colour that differs from the variant's keeps the wait too", () => {
    const m = worldModelRed("M");
    assert.equal(plannerSendsIt(m, "M", "Black"), false);
    assert.equal(placingBusinessDays([{ variantId: m, size: "M", color: "Black" }], ALL_ON), PLACING_BUSINESS_DAYS);
  });

  it("one mismatched line keeps the wait for the whole order", () => {
    const lines = [{ variantId: worldModelRed("M"), size: "M", color: "Red" }, { variantId: worldModelRed("XS"), size: "L", color: "Red" }];
    assert.equal(placingBusinessDays(lines, ALL_ON), PLACING_BUSINESS_DAYS);
  });

  it("for every size sent with the Red XS variant, the promise agrees with the planner", () => {
    const xs = worldModelRed("XS");
    for (const size of ["XS", "S", "M", "L", "XL", "2XL", ""]) {
      const expected = plannerSendsIt(xs, size, "Red") ? CHECKING_BUSINESS_DAYS : PLACING_BUSINESS_DAYS;
      assert.equal(placingBusinessDays([{ variantId: xs, size, color: "Red" }], ALL_ON), expected, size || "(no size)");
    }
  });
});

describe("a paid order is judged on its own address and shipping, not a made-up one", () => {
  /** A one-line order of a variant the shop can send by itself, to this address. */
  const paidOrder = (address: FulfilmentOrder["shippingAddress"], extra: Partial<FulfilmentOrder> = {}): FulfilmentOrder => {
    const variant = frontPrintVariant();
    return {
      sessionId: "pi_address_test",
      paymentIntentId: "pi_address_test",
      livemode: true,
      customerName: "agent-1",
      customerEmail: "buyer@example.com",
      customerPhone: "",
      shippingName: "Test Buyer",
      shippingAddress: address,
      items: [{ name: "A tee", quantity: 1, size: sizeOf(variant), color: colorOf(variant), variantId: variant.id, sku: "", amountTotal: 3600 }],
      ...extra,
    };
  };
  const COMPLETE = { line1: "1 Main St", city: "Portland", state: "OR", postal_code: "97201", country: "US" };
  const plannerSendsIt = (order: FulfilmentOrder) => planPrintfulOrder(order, printfulSettings(ALL_ON)).kind === "order";

  it("a complete US address, every setting on: a day at most, as the planner sends it", () => {
    const order = paidOrder(COMPLETE);
    assert.equal(plannerSendsIt(order), true);
    assert.equal(orderPlacingDays(order, ALL_ON), CHECKING_BUSINESS_DAYS);
  });

  it("an incomplete address keeps the wait, as the planner hands the order to the owner", () => {
    const incomplete: Array<[string, FulfilmentOrder]> = [
      ["no address at all", paidOrder(null)],
      ["no street", paidOrder({ ...COMPLETE, line1: "" })],
      ["no city", paidOrder({ ...COMPLETE, city: null })],
      ["no postal code", paidOrder({ ...COMPLETE, postal_code: undefined })],
      ["no country", paidOrder({ ...COMPLETE, country: "" })],
      ["no state for a US address", paidOrder({ ...COMPLETE, state: "" })],
      ["no name", paidOrder(COMPLETE, { shippingName: "", customerName: "" })],
    ];
    for (const [label, order] of incomplete) {
      assert.equal(plannerSendsIt(order), false, `${label}: the planner sends it by hand`);
      assert.equal(orderPlacingDays(order, ALL_ON), PLACING_BUSINESS_DAYS, label);
      // The item alone could go by itself: the old judgement, on a made-up address, dropped the wait.
      assert.equal(placingBusinessDays(order.items.map((item) => item.variantId), ALL_ON), CHECKING_BUSINESS_DAYS, label);
    }
    assert.deepEqual(wording(orderPlacingDays(paidOrder(null), ALL_ON)), wording(PLACING_BUSINESS_DAYS));
  });

  it("an express order keeps the wait even when the planner passes it, as Printful may offer no Express rate", () => {
    const order = paidOrder(COMPLETE, { express: true, customerPhone: "5035550123" });
    assert.equal(plannerSendsIt(order), true, "the planner passes it; the rate is only asked for when it is sent");
    assert.equal(orderPlacingDays(order, ALL_ON), PLACING_BUSINESS_DAYS);
    assert.equal(EXPRESS_PLACING_BUSINESS_DAYS, PLACING_BUSINESS_DAYS);
  });

  it("with any setting missing, every order keeps the wait", () => {
    for (const { label, names } of NEEDED) assert.equal(orderPlacingDays(paidOrder(COMPLETE), without(names)), PLACING_BUSINESS_DAYS, label);
    assert.equal(orderPlacingDays(paidOrder(COMPLETE), {}), PLACING_BUSINESS_DAYS);
  });

  it("checkout: express always keeps the wait; any other cart is judged item by item", () => {
    const front = frontPrintVariant().id;
    assert.equal(checkoutPlacingDays([front], true, ALL_ON), PLACING_BUSINESS_DAYS);
    assert.equal(checkoutPlacingDays([front], false, ALL_ON), CHECKING_BUSINESS_DAYS);
    assert.equal(checkoutPlacingDays([front, handPlacedVariant().id], false, ALL_ON), PLACING_BUSINESS_DAYS);
    assert.equal(checkoutPlacingDays([front], false, {}), PLACING_BUSINESS_DAYS);
  });

  it("the shipping page's express line keeps the wait whatever the settings", () => {
    const page = readFileSync("app/shipping/page.tsx", "utf8");
    assert.ok(page.includes("{expressDeliveryTime(EXPRESS_PLACING_BUSINESS_DAYS)}"));
    assert.match(expressDeliveryTime(EXPRESS_PLACING_BUSINESS_DAYS), /within 1-2 business days.*allow up to 10 business days/);
  });
});

describe("with any one setting missing", () => {
  for (const needed of NEEDED) {
    it(`without ${needed.label}, every line is today's, word for word`, () => {
      const env = without(needed.names);
      assert.equal(placingBusinessDays([frontPrintVariant().id], env), PLACING_BUSINESS_DAYS);
      const lines = wording(placingBusinessDays([frontPrintVariant().id], env));
      assert.equal(lines.deliveryTime, TODAY.deliveryTime);
      assert.equal(lines.usOnly, TODAY.usOnly);
      assert.equal(lines.checkout, `Made to order. ${TODAY.deliveryTime}`);
      assert.equal(lines.email, `Your items are made to order. ${TODAY.deliveryTime}`);
      assert.deepEqual(lines.thankYou, TODAY.thankYou);
      assert.deepEqual(lines.agents, TODAY.agents);
    });
  }

  it("auto-confirm counts only as \"true\": drafts still wait for a person", () => {
    for (const value of ["false", "", "1", "yes"]) {
      assert.equal(placingBusinessDays([frontPrintVariant().id], { ...ALL_ON, PRINTFUL_AUTO_CONFIRM: value }), PLACING_BUSINESS_DAYS, value);
    }
  });

  it("a setting of only spaces is missing", () => {
    assert.equal(placingBusinessDays([frontPrintVariant().id], { ...ALL_ON, PRINTFUL_API_TOKEN: "   " }), PLACING_BUSINESS_DAYS);
  });

  it("no settings at all, as in this test run, keeps today's wording everywhere, the shared defaults included", () => {
    assert.equal(placingBusinessDays(undefined, {}), PLACING_BUSINESS_DAYS);
    assert.equal(deliveryTime(), TODAY.deliveryTime);
    assert.deepEqual(thankYouDeliverySteps(), TODAY.thankYou);
    assert.deepEqual(agentDeliveryLines(), TODAY.agents);
  });

  it("each entry the check knows is one of the settings above, so none is forgotten", () => {
    // And one more, which is no setting: that GitHub accepts the print-files key.
    assert.equal(AUTOMATIC_ORDER_SETTINGS.length, NEEDED.length + 1);
    assert.equal(missingAutomaticOrderSettings(ALL_ON).length, 0);
    assert.equal(missingAutomaticOrderSettings({}).length, NEEDED.length);
  });
});

describe("with every setting on, but a print-files key that may not work", () => {
  const front = () => [frontPrintVariant().id];

  it("keeps today's wait everywhere unless the build saw GitHub accept the key", () => {
    // Refused or unknown (""), not built at all, or anything the build never writes.
    for (const answer of ["", undefined, "refused", "true", "0"]) {
      if (answer === undefined) delete process.env[KEY_ENDS];
      else process.env[KEY_ENDS] = answer;
      const days = placingBusinessDays(front(), ALL_ON);
      assert.equal(days, PLACING_BUSINESS_DAYS, String(answer));
      assert.equal(wording(days).deliveryTime, TODAY.deliveryTime);
      assert.equal(placingBusinessDays(undefined, ALL_ON), PLACING_BUSINESS_DAYS);
      assert.equal(checkoutPlacingDays(front(), false, ALL_ON), PLACING_BUSINESS_DAYS);
    }
  });

  it("shortens the wait until the day the key ends, and no longer", () => {
    process.env[KEY_ENDS] = new Date(Date.now() + 60_000).toISOString();
    assert.equal(placingBusinessDays(front(), ALL_ON), CHECKING_BUSINESS_DAYS);
    process.env[KEY_ENDS] = new Date(Date.now() - 60_000).toISOString();
    assert.equal(placingBusinessDays(front(), ALL_ON), PLACING_BUSINESS_DAYS);
  });

  it("doesn't need the key when print files come from PRINTFUL_FILE_BASE_URL", () => {
    process.env[KEY_ENDS] = "";
    assert.equal(placingBusinessDays(front(), { ...ALL_ON, PRINTFUL_FILE_BASE_URL: "https://files.example" }), CHECKING_BUSINESS_DAYS);
  });

  it("the build log says so, and doesn't call the key missing", () => {
    process.env[KEY_ENDS] = "";
    const line = automaticOrdersLine(ALL_ON);
    assert.match(line, /^Automatic Printful orders: off, .* Missing settings: a PRINT_FILES_GITHUB_TOKEN that GitHub accepts \(its own line in this log says what is wrong\)\.$/);
    assert.doesNotMatch(line, /NEVER_PRINT/);
  });
});

describe("the build log line", () => {
  it("says off and names what is missing, by name only", () => {
    const line = automaticOrdersLine(without(["PRINTFUL_API_TOKEN", "PRINTFUL_AUTO_CONFIRM"]));
    assert.match(line, /^Automatic Printful orders: off/);
    assert.match(line, /PRINTFUL_API_TOKEN/);
    assert.match(line, /PRINTFUL_AUTO_CONFIRM/);
    assert.doesNotMatch(line, /REDIS_URL|PRINT_FILES_GITHUB_TOKEN|STRIPE_SECRET_KEY/);
    assert.equal(line.split("\n").length, 1);
  });

  it("never prints a value, whatever is set", () => {
    for (const env of [ALL_ON, without(["REDIS_URL"]), without(["PRINTFUL_API_TOKEN"]), {}]) {
      const line = automaticOrdersLine(env);
      for (const value of Object.values(ALL_ON)) {
        if (value !== "true") assert.ok(!line.includes(value), `the line shows a value: ${line}`);
      }
      assert.doesNotMatch(line, /NEVER_PRINT/);
    }
  });

  it("with every setting on, says on, and names what is still placed by hand", () => {
    const today = automaticOrdersLine(ALL_ON);
    for (const handle of CONFIRMED_BY_HAND) assert.ok(today.includes(handle), handle);
    assert.doesNotMatch(today, /ape-ocalypse/);
    handPlacedVariant();
    const line = automaticOrdersLine(ALL_ON);
    assert.match(line, /^Automatic Printful orders: on\. Orders with these items are still placed or confirmed by hand/);
    assert.match(line, /ape-ocalypse-drip-dress-for-the-unknown/);
    assert.doesNotMatch(line, /the monthly deal/);
  });

  it("runs before the build, and a failure can't stop it", () => {
    const scripts = JSON.parse(readFileSync("package.json", "utf8")).scripts as Record<string, string>;
    assert.match(scripts["vercel-build"], /npm run --silent automatic-orders-line && npm run --silent check:phone-photos && next build --webpack$/);
    assert.match(scripts.prebuild, /npm run --silent automatic-orders-line/);
    assert.match(scripts["automatic-orders-line"], / \|\| echo "Automatic Printful orders: couldn't check at build time\."$/);
  });
});

/** A well-formed Checkout Session reference, as the shop's lookups require. */
const REF = "cs_test_b1B2c3D4e5F6g7H8i9J0k1L2m3";

describe("each delivery line takes the figure for its own order", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    for (const { names } of NEEDED) for (const name of names) delete process.env[name];
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  /** Stands in for Stripe: keeps the checkout sessions it is asked to create. */
  function checkoutStripe() {
    const created: Stripe.Checkout.SessionCreateParams[] = [];
    const stripe = {
      checkout: {
        sessions: {
          create: async (params: Stripe.Checkout.SessionCreateParams) => {
            created.push(params);
            const now = Math.floor(Date.now() / 1000);
            return { id: `cs_test_${created.length}`, url: "https://checkout.stripe.com/c/pay/x", status: "open", created: now, expires_at: now + 86400, metadata: params.metadata } as unknown as Stripe.Checkout.Session;
          },
          list: async () => ({ data: [] }),
        },
      },
    } as unknown as Stripe;
    return { stripe, created };
  }

  /** The note above Stripe's Pay button for this cart, and the countries its checkout offers. */
  async function payNote(items: CartItemInput[]): Promise<{ note?: string; countries: string[] }> {
    const fake = checkoutStripe();
    const result = await createStoreCheckoutSession(fake.stripe, items, { baseUrl: "https://a-ok.ai" });
    assert.ok(!("error" in result));
    const params = fake.created[0];
    const submit = params.custom_text?.submit;
    return { note: submit ? submit.message : undefined, countries: [...(params.shipping_address_collection?.allowed_countries ?? [])] };
  }

  const line = (variant: { id: string; selectedOptions?: Array<{ name: string; value: string }> }): CartItemInput => ({
    variantId: variant.id,
    quantity: 1,
    size: sizeOf(variant),
    color: colorOf(variant),
  });

  it("the Pay note: a day at most for a cart that can go by itself once every setting is on", async () => {
    const before = await payNote([line(frontPrintVariant())]);
    assert.equal(before.note, checkoutDeliveryNote(PLACING_BUSINESS_DAYS, before.countries));
    assert.match(before.note ?? "", /within 1-2 business days/);

    Object.assign(process.env, ALL_ON);
    const after = await payNote([line(frontPrintVariant())]);
    assert.equal(after.note, checkoutDeliveryNote(CHECKING_BUSINESS_DAYS, after.countries));
    assert.match(after.note ?? "", /^Made to order\. We place your order with our print partner within 1 business day; from then, delivery takes about 7-10 business days in the US/);

    // A cart with an item still placed by hand keeps the wait.
    const mixed = await payNote([line(frontPrintVariant()), line(handPlacedVariant())]);
    assert.equal(mixed.note, checkoutDeliveryNote(PLACING_BUSINESS_DAYS, mixed.countries));
    assert.match(mixed.note ?? "", /within 1-2 business days/);
  });

  /** An express checkout for this cart: the note above Pay and the longest time Stripe shows by the rate. */
  async function expressCheckout(items: CartItemInput[]): Promise<{ note?: string; longest?: number }> {
    const fake = checkoutStripe();
    const result = await createStoreCheckoutSession(fake.stripe, items, { baseUrl: "https://a-ok.ai", express: true });
    assert.ok(!("error" in result), "error" in result ? result.error : "");
    const params = fake.created[0];
    assert.deepEqual(params.shipping_address_collection?.allowed_countries, ["US"]);
    const rate = params.shipping_options?.[0]?.shipping_rate_data;
    const submit = params.custom_text?.submit;
    return { note: submit ? submit.message : undefined, longest: rate?.delivery_estimate?.maximum?.value };
  }

  it("express: the Pay note and Stripe's estimate keep the wait even with every setting on, as Printful may offer no Express rate", async () => {
    const before = await expressCheckout([line(frontPrintVariant())]);
    assert.equal(before.note, checkoutDeliveryNote(PLACING_BUSINESS_DAYS, ["US"], true));
    assert.equal(before.longest, expressLongestBusinessDays(PLACING_BUSINESS_DAYS));
    assert.match(before.note ?? "", /within 1-2 business days/);

    // With every setting on, a cart the shop can send by itself still keeps the wait when it is express:
    // sendToPrintful hands an express order to the owner if Printful offers no Express rate for it.
    Object.assign(process.env, ALL_ON);
    const after = await expressCheckout([line(frontPrintVariant())]);
    assert.equal(after.note, checkoutDeliveryNote(PLACING_BUSINESS_DAYS, ["US"], true));
    assert.equal(after.longest, expressLongestBusinessDays(PLACING_BUSINESS_DAYS));
    assert.equal(after.longest, 10);
    assert.match(after.note ?? "", /within 1-2 business days/);

    // Should a colour of an express product go by hand again (the stand-in below), its express checkout keeps
    // the wait, as the carts above do.
    const mixed = await expressCheckout([line(frontPrintVariant()), line(handPlacedVariant())]);
    assert.equal(mixed.note, checkoutDeliveryNote(PLACING_BUSINESS_DAYS, ["US"], true));
    assert.equal(mixed.longest, expressLongestBusinessDays(PLACING_BUSINESS_DAYS));
  });

  /** Stands in for Stripe's order lookup: one paid order with these lines. */
  function lookupStripe(variantIds: string[]) {
    const session = {
      id: REF,
      status: "complete",
      payment_status: "paid",
      currency: "usd",
      amount_subtotal: 3600,
      amount_total: 3600,
      total_details: { amount_shipping: 0, amount_tax: 0 },
      payment_intent: { id: "pi_x", status: "succeeded", latest_charge: { id: "ch_x", amount: 3600, amount_refunded: 0, refunded: false } },
      shipping_address_collection: { allowed_countries: ["US", "CA"] },
    } as unknown as Stripe.Checkout.Session;
    const data = variantIds.map((variantId, i) => ({
      id: `li_${i}`,
      quantity: 1,
      amount_total: 3600,
      description: "A tee",
      price: { product: { id: `prod_${i}`, metadata: { size: "M", variantId } } },
    })) as unknown as Stripe.LineItem[];
    return {
      checkout: {
        sessions: {
          retrieve: async () => session,
          listLineItems: async () => ({ data, has_more: false }),
        },
      },
    };
  }

  it("the order lookup behind both thank-you pages answers with the order's own figure", async () => {
    const front = frontPrintVariant().id;
    assert.equal((await loadOrderSummary(lookupStripe([front]), REF))?.placingDays, PLACING_BUSINESS_DAYS);
    Object.assign(process.env, ALL_ON);
    assert.equal((await loadOrderSummary(lookupStripe([front]), REF))?.placingDays, CHECKING_BUSINESS_DAYS);
    // The monthly deal goes by itself too since 14 December 2026; an item placed by hand keeps the wait.
    const deal = monthlyDealVariantId(MONTHLY_DEAL.sizes[0], MONTHLY_DEAL.colors[0]);
    assert.equal((await loadOrderSummary(lookupStripe([deal]), REF))?.placingDays, CHECKING_BUSINESS_DAYS);
    assert.equal((await loadOrderSummary(lookupStripe([deal, handPlacedVariant().id]), REF))?.placingDays, PLACING_BUSINESS_DAYS);
  });

  it("the shop thank-you page reads the figure, and ignores anything that isn't a whole number of days", async () => {
    const answer = (body: unknown) => async () => new Response(JSON.stringify(body), { status: 200 });
    const ref = REF;
    assert.deepEqual(await fetchOrderDelivery(ref, answer({ order: { shipsTo: ["US"], placingDays: 0 } })), { shipsTo: ["US"], placingDays: 0, downloads: [], downloadsOnly: false, receipt: null });
    assert.deepEqual(await fetchOrderDelivery(ref, answer({ order: { shipsTo: ["US", "CA"], placingDays: 2 } })), { shipsTo: ["US", "CA"], placingDays: 2, downloads: [], downloadsOnly: false, receipt: null });
    for (const odd of ["0", -1, 1.5, null, 99]) {
      assert.equal((await fetchOrderDelivery(ref, answer({ order: { shipsTo: ["US"], placingDays: odd } })))?.placingDays, null, String(odd));
    }
    // Unknown, the page words the steps for placing by hand.
    assert.deepEqual(thankYouDeliverySteps(undefined), TODAY.thankYou);
    assert.equal(await fetchOrderDelivery(ref, async () => new Response("", { status: 404 })), null);
  });

  it("the deal page and the agent email pass the figure from their own order", () => {
    assert.ok(readFileSync("app/monthly-deals/success/page.tsx", "utf8").includes("{deliveryTime(sessionData.placingDays, sessionData.shipsTo)}"));
    const route = readFileSync("app/api/stripe/webhook/route.ts", "utf8");
    // The agent email judges the same order that fulfilment plans, built by the same function.
    assert.ok(route.includes("placingDays: mppPlacingDays(paymentIntent)"));
    assert.ok(route.includes("return orderPlacingDays(toMPPOrder(paymentIntent, \"\"));"));
    assert.ok(route.includes("await fulfilPaidOrder(toMPPOrder(paymentIntent, "));
    assert.ok(route.includes("orderEmailDeliveryLine(orderData.placingDays, orderData.shipsTo)"));
  });

  it("no page shows a setting's name or which ones are missing", () => {
    for (const file of [
      "app/checkout/success/page.tsx",
      "app/monthly-deals/success/page.tsx",
      "app/lib/order-summary.ts",
      "app/lib/order-ships-to.ts",
      "app/lib/agents-page.ts",
    ]) {
      const source = readFileSync(file, "utf8");
      assert.doesNotMatch(source, /missingAutomaticOrderSettings|automaticOrdersLine|PRINTFUL_API_TOKEN|PRINTFUL_AUTO_CONFIRM/, file);
    }
  });
});

test("the products on sale this checks are the ones agents and people can buy", () => {
  assert.ok(getAgentProducts().length > 0);
});
