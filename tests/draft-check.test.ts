import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { getProductByHandle } from "../app/lib/catalog";
import { draftAsShown, type Shown } from "./support/draft-as-shown";
import { giveNewPrintFile } from "./support/new-print-file";
import type { DraftCheck, PaidOrder } from "../app/lib/draft-check";
import type { PaymentProblem, PrintfulOrderRequest, PrintfulSettings } from "../app/lib/printful";

/*
 * The shop's own look at a Printful draft before it confirms it (app/lib/draft-check.ts), with a made-up
 * Printful, Stripe and Redis: nothing leaves the test. Confirming spends money, so each case also counts
 * how often Printful was asked to.
 */

const redisData = new Map<string, string>();
/** Redis still reads, but keeps nothing new. */
let redisStuck = false;
/** The one key Redis doesn't keep. */
let redisRefuses: string | null = null;
class FakeRedis {
  private write() {
    if (redisStuck) throw new Error("Redis is down");
  }
  async get(key: string) {
    return redisData.get(key) ?? null;
  }
  async set(key: string, value: string, ...options: unknown[]) {
    this.write();
    if (key === redisRefuses) throw new Error("Redis is down");
    if (options.includes("NX") && redisData.has(key)) return null;
    redisData.set(key, value);
    return "OK";
  }
  async del(key: string) {
    this.write();
    return Number(redisData.delete(key));
  }
}
// @types/node 20 doesn't describe mock.module yet (Node 22.3+, --experimental-test-module-mocks).
(mock as unknown as { module(specifier: string, options: { defaultExport?: unknown }): void }).module("ioredis", { defaultExport: FakeRedis });
const modules = Promise.all([import("../app/lib/draft-check"), import("../app/lib/printful"), import("../app/lib/kv")]);

const SETTINGS: PrintfulSettings = {
  token: "test-printful-token",
  autoConfirm: true,
  sendTestOrders: false,
  printFilesToken: undefined,
  fileBaseUrl: "https://files.example.com",
  siteUrl: "https://a-ok.ai",
  redis: true,
};

type Item = PaidOrder["items"][number];
function item(handle: string, title: string, more: Partial<Item> = {}): Item {
  const variant = getProductByHandle(handle)!.variants.edges.find(({ node }) => node.title === title)?.node;
  assert.ok(variant, `${handle} has ${title}`);
  const [color, size] = title.split(" / ");
  return { name: handle, quantity: 1, size, color, variantId: variant.id, sku: variant.sku ?? "", amountTotal: 3000, ...more };
}
const TEE = item("a-ok-key-rotation-tee", "Red / M");

const paid = (more: Partial<PaidOrder> = {}): PaidOrder =>
  ({
    sessionId: "cs_live_draft",
    paymentIntentId: "pi_3Draft",
    livemode: true,
    customerName: "Ada Buyer",
    customerEmail: "ada@example.com",
    customerPhone: "5035550123",
    shippingName: "Ada Buyer",
    shippingAddress: { line1: "1 Main St", line2: null, city: "Portland", state: "OR", postal_code: "97201", country: "US" },
    items: [TEE],
    amountTotal: 3600,
    amountTax: 0,
    ...more,
  }) as PaidOrder;

/** What the shop sends Printful for an order. */
async function requestOf(order: PaidOrder): Promise<PrintfulOrderRequest> {
  const [, { planPrintfulOrder }] = await modules;
  const plan = planPrintfulOrder(order, SETTINGS);
  assert.ok(plan.kind === "order", JSON.stringify(plan));
  return plan.request;
}

/** What the shop would send for an order, and the draft Printful would then show, spoiled by `spoil`. */
async function judge(order: PaidOrder, spoil: (draft: Shown) => void = () => {}, productId = 71) {
  const [{ judgeDraft }] = await modules;
  const draft = draftAsShown(await requestOf(order), 1000, "draft", productId);
  spoil(draft);
  return judgeDraft(order, draft, SETTINGS);
}

const picture = (draft: Shown, i = 0) => draft.items[i].files[0];

describe("a draft that is what was paid for", () => {
  it("is right, with Printful's cost beside what was paid", async () => {
    assert.deepEqual(await judge(paid()), { kind: "right", costCents: 1787, paidCents: 3600 });
  });

  it("is right for two designs on the same shirt, in either order", async () => {
    const twice = paid({ items: [TEE, item("a-ok-distilled-tee", "Red / M", { quantity: 2, amountTotal: 6000 })], amountTotal: 9600 });
    assert.equal((await judge(twice)).kind, "right");
    assert.equal((await judge(twice, (draft) => void draft.items.reverse())).kind, "right");
  });

  it("is right when the address differs only in spaces and capitals", async () => {
    assert.equal((await judge(paid(), (draft) => void (draft.recipient.city = " PORTLAND "))).kind, "right");
  });
});

describe("a draft that isn't", () => {
  const cases: Array<[what: string, spoil: (draft: Shown) => void, reason: RegExp]> = [
    ["another payment's reference", (d) => void (d.external_id = "pi_other"), /doesn't have this payment's reference/],
    ["another color or size", (d) => void (d.items[0].variant_id = 1), /isn't on it in the color and size that was bought/],
    ["another quantity", (d) => void (d.items[0].quantity = 2), /the quantity of .* differs/],
    ["no items", (d) => void (d.items = []), /isn't on it/],
    ["no items field", (d) => void delete d.items, /isn't on it/],
    ["an item too many", (d) => void d.items.push({ ...d.items[0] }), /an item the buyer didn't pay for/],
    ["an incomplete item", (d) => void d.incomplete_items.push({ name: "x" }), /one Printful calls incomplete/],
    ["a discontinued garment", (d) => void (d.items[0].discontinued = true), /may have stopped making/],
    ["no word on stock", (d) => void delete d.items[0].out_of_stock, /may be out of stock/],
    ["another picture", (d) => void (picture(d).url = "https://files.example.com/merch/other.png"), /isn't the one the shop sent/],
    ["no link to the picture", (d) => void (picture(d).url = null), /isn't the one the shop sent/],
    ["a picture that failed", (d) => void (picture(d).status = "failed"), /couldn't take in the front picture/],
    ["a picture in an unknown state", (d) => void (picture(d).status = "new-state"), /couldn't take in the front picture/],
    ["no picture", (d) => void (d.items[0].files = []), /0 pictures for the front/],
    ["the picture twice", (d) => void d.items[0].files.push({ ...picture(d) }), /2 pictures for the front/],
    ["a picture on the back too", (d) => void d.items[0].files.push({ ...picture(d), type: "back" }), /a picture on .* that the shop didn't send/],
    ["a picture of another shape", (d) => void (picture(d).height = 3600), /doesn't have the shape of the space it fills/],
    ["a small picture", (d) => void Object.assign(picture(d), { width: 900, height: 1200 }), /too small to print sharply/],
    ["no picture size", (d) => void delete picture(d).width, /doesn't say how large/],
    [
      "the picture off center",
      (d) => void (picture(d).position = { area_width: 1800, area_height: 2400, width: 1800, height: 2400, top: 0, left: 100 }),
      /doesn't sit where the shop put it/,
    ],
    ["a garment with no print area on record", (d) => void (d.items[0].product.product_id = 9999), /no record of how large/],
    ["another street", (d) => void (d.recipient.address1 = "2 Main St"), /the address differs from the buyer's \(street\)/],
    ["another country", (d) => void (d.recipient.country_code = "CA"), /\(country\)/],
    ["a second address line nobody gave", (d) => void (d.recipient.address2 = "Apt 4"), /\(second address line\)/],
    ["no address", (d) => void delete d.recipient, /\(name, street, city, state, country, postal code\)/],
    ["other shipping", (d) => void (d.shipping = "PRINTFUL_FAST"), /doesn't ship by the standard shipping/],
    ["a cost above what was paid", (d) => void (d.costs.total = "36.01"), /Printful's cost is \$36\.01, more than the \$36\.00/],
    ["no cost at all, as 0.00", (d) => void (d.costs.total = "0.00"), /gives no cost/],
    ["a cost in euros", (d) => void (d.costs.currency = "EUR"), /isn't in US dollars/],
  ];
  for (const [what, spoil, reason] of cases) {
    it(`with ${what}: the owner's, with the reason`, async () => {
      const verdict = await judge(paid(), spoil);
      assert.equal(verdict.kind, "owner");
      const text = (verdict as { reasons: string[] }).reasons.join("; ");
      assert.match(text, reason);
      assert.doesNotMatch(text, /Ada|Main St|97201|example\.com/, "no buyer's details, and no links");
    });
  }

  it("isn't an order at all: the owner's", async () => {
    const [{ judgeDraft }] = await modules;
    for (const answer of [null, undefined, "ok", [], {}]) assert.equal(judgeDraft(paid(), answer, SETTINGS).kind, "owner");
  });

  it("costs exactly what was paid: right; and sales tax isn't the shop's to spend", async () => {
    const at36 = (d: Shown) => void (d.costs.total = "36.00");
    assert.equal((await judge(paid(), at36)).kind, "right");
    assert.equal((await judge(paid({ amountTax: 1 }), at36)).kind, "owner");
  });

  it("lacks the buyer's gift note, or has it changed", async () => {
    const gift = paid({ giftMessage: "Happy birthday, Grace" });
    assert.equal((await judge(gift)).kind, "right");
    for (const packing_slip of [null, { message: "Happy birthday" }]) {
      const verdict = await judge(gift, (d) => void (d.packing_slip = packing_slip));
      assert.match(JSON.stringify(verdict), /gift note/);
      assert.doesNotMatch(JSON.stringify(verdict), /Grace/);
    }
  });

  it("ships by standard though the buyer paid for Express", async () => {
    const express = paid({ express: true });
    assert.match(JSON.stringify(await judge(express)), /doesn't ship by the Express shipping/);
    assert.equal((await judge(express, (d) => void (d.shipping_service_name = "Express (1-3 business days)"))).kind, "right");
  });
});

describe("a picture sent by the shop's own signed link, as the live shop does", () => {
  // Every such link has the same address: only what follows the "?" says which file it is.
  const live: PrintfulSettings = { ...SETTINGS, fileBaseUrl: undefined, printFilesToken: "test-print-files-token" };
  const judgeLive = async (change: (link: URL) => void) => {
    const [{ judgeDraft }, { planPrintfulOrder }] = await modules;
    const plan = planPrintfulOrder(paid(), live);
    assert.ok(plan.kind === "order");
    const shown = draftAsShown(plan.request, 1000);
    const link = new URL(picture(shown).url);
    assert.ok(link.searchParams.get("path")?.endsWith("a-ok-key-rotation-tee-print-12x16.png"), link.href);
    change(link);
    picture(shown).url = link.href;
    return judgeDraft(paid(), shown, live);
  };

  it("is right with the version it was sent with, and wrong for another file", async () => {
    assert.equal((await judgeLive((link) => link.searchParams.set("v", "a".repeat(40)))).kind, "right");
    for (const change of [
      (link: URL) => link.searchParams.set("path", "merch/tees-12x16/a-ok-distilled-tee-print-12x16.png"),
      (link: URL) => link.searchParams.delete("path"),
    ]) {
      assert.match(JSON.stringify(await judgeLive(change)), /isn't the one the shop sent/);
    }
  });
});

describe("a hoodie's front, whose print area is square", () => {
  it("is right with a square picture, and wrong with one shaped for a tee", async () => {
    const hoodie = paid({ items: [item("a-ok-drift-hoodie", "Red / L")], amountTotal: 6000 });
    const sized = (width: number, height: number) => (d: Shown) => void Object.assign(picture(d), { width, height });
    assert.equal((await judge(hoodie, sized(3900, 3900), 146)).kind, "right");
    assert.match(JSON.stringify(await judge(hoodie, sized(3600, 4800), 146)), /doesn't have the shape of the space it fills/);
  });
});

describe("a draft Printful hasn't finished", () => {
  it("is looked at again: a picture still waiting, or no cost yet", async () => {
    assert.deepEqual(await judge(paid(), (d) => void (picture(d).status = "waiting")), { kind: "later", why: "Printful is still processing its pictures" });
    for (const costs of [null, {}, { total: null }, { total: "soon" }]) {
      assert.deepEqual(await judge(paid(), (d) => void (d.costs = costs)), { kind: "later", why: "Printful doesn't give its cost yet" });
    }
  });

  it("is the owner's at once if something else is wrong", async () => {
    assert.equal((await judge(paid(), (d) => void ((picture(d).status = "waiting"), (d.items[0].quantity = 3)))).kind, "owner");
  });
});

describe("items the shop can't judge", () => {
  const first = (handle: string) => getProductByHandle(handle)!.variants.edges[0].node.title;

  it("an embroidered cap always waits for the owner", async () => {
    const title = first("a-ok-cap");
    const cap = { ...item("a-ok-cap", title), color: title.split(" / ")[0] };
    assert.match(JSON.stringify(await judge(paid({ items: [cap] }), () => {}, 1686)), /embroidered/);
  });

  it("a picture smaller than its print area waits, unless Printful shows where it sits", async () => {
    const handle = "a-ok-baby-ape-little-operator";
    const order = paid({ items: [item(handle, first(handle))] });
    const { position } = (await requestOf(order)).items[0].files![0];
    assert.ok(position);
    const shaped = (d: Shown) => void Object.assign(picture(d), { width: position.width * 2, height: position.height * 2 });
    assert.match(JSON.stringify(await judge(order, shaped)), /doesn't show where the front picture/);
    const shownToo = (d: Shown) => (shaped(d), void (picture(d).position = position));
    assert.equal((await judge(order, shownToo)).kind, "right");
  });
});

describe("the sweatshirt's front and the Drip hoodie's back", () => {
  const SWEATSHIRT = "a-ok-blueprint-sweatshirt";
  const DRIP = "ape-ocalypse-drip-dress-for-the-unknown";
  const of = (handle: string) => paid({ items: [item(handle, handle === DRIP ? "Navy / L" : "Team Royal / L")], amountTotal: 7500 });
  const square = (d: Shown) => void Object.assign(picture(d), { width: 3900, height: 3900 });

  it("are right, as their sizes are on record", async () => {
    assert.equal((await judge(of(SWEATSHIRT), () => {}, 145)).kind, "right");
    assert.equal((await judge(of(DRIP), square, 146)).kind, "right");
  });

  it("wait for the owner with a file whose size isn't, however right the draft looks", async () => {
    for (const [handle, productId] of [[SWEATSHIRT, 145], [DRIP, 146]] as const) {
      const restore = giveNewPrintFile(handle);
      try {
        const verdict = await judge(of(handle), handle === DRIP ? square : () => {}, productId);
        assert.deepEqual(verdict, { kind: "owner", reasons: [`the shop has no record of how large ${handle} is to be printed`] });
      } finally {
        restore();
      }
    }
  });
});

/* ------------------------------------------------------------------ sending, looking and confirming */

/** The made-up Printful: one order, and every call made to it. */
let calls: string[];
let draft: Shown | null;
let spoil: (draft: Shown) => void;
/** What confirming answers; by default it confirms. */
let onConfirm: () => Response;
let onRead: () => void;
let problem: () => PaymentProblem | null;

const confirms = () => calls.filter((call) => call.endsWith("/confirm")).length;
const makes = () => calls.filter((call) => call.startsWith("POST /orders?")).length;
const failure = (status: number, message: string) => Response.json({ code: status, error: { message } }, { status });

const printful = async (address: string | URL, init: RequestInit = {}): Promise<Response> => {
  const url = new URL(String(address));
  assert.equal(url.host, "api.printful.com");
  calls.push(`${init.method} ${url.pathname}${url.search}`);
  if (url.pathname === "/orders/1000/confirm") return onConfirm();
  if (init.method === "POST") {
    assert.equal(url.pathname, "/orders");
    const request = JSON.parse(String(init.body)) as PrintfulOrderRequest;
    if (draft) return failure(400, "Order with this External ID already exists");
    draft = draftAsShown(request, 1000);
    spoil(draft);
    return Response.json({ result: draft });
  }
  if (url.pathname === "/orders/1000") onRead();
  return draft ? Response.json({ result: draft }) : Response.json({ result: "Not Found" }, { status: 404 });
};
const confirmIt = () => {
  draft!.status = "pending";
  return Response.json({ result: draft });
};

const savedRedis = process.env.REDIS_URL;
beforeEach(() => {
  process.env.REDIS_URL = "redis://test.invalid";
  redisData.clear();
  redisStuck = false;
  calls = [];
  draft = null;
  spoil = () => {};
  onConfirm = confirmIt;
  onRead = () => {};
  problem = () => null;
  mayHaveAsked = false;
});
afterEach(() => {
  if (savedRedis === undefined) delete process.env.REDIS_URL;
  else process.env.REDIS_URL = savedRedis;
});

/** Whether a reminder may have asked the owner to place the order by hand since the shop claimed it. */
let mayHaveAsked = false;

async function send(order = paid(), settings = SETTINGS, passedPromise: string | null = null) {
  const [{ draftCheck }, { sendToPrintful }, { withLock }] = await modules;
  const result = await sendToPrintful(order, {
    settings,
    fetch: printful,
    lock: (key, step) => withLock(key, 60, step),
    draftCheck: draftCheck(order, { settings, paymentProblem: async () => problem(), passedPromise, mayHaveAsked: () => mayHaveAsked, betweenLooksMs: 1 }),
  });
  assert.equal(result.status, "sent", JSON.stringify(result));
  return result as { printfulStatus: string; check?: DraftCheck };
}

describe("with automatic confirming on", () => {
  const WHY_KEY = "note:printful-draft-why:cs_live_draft";
  const WHY_ASKED =
    "a notice of its payment came from Stripe in the hours when the daily reminder goes out, and the shop couldn't be sure that no reminder had asked you to place the order by hand";

  it("makes a draft, reads it back, confirms it once, and does nothing more on a repeat", async () => {
    const result = await send();
    assert.deepEqual(calls, ["GET /orders/@pi_3Draft", "POST /orders?confirm=false", "GET /orders/1000", "POST /orders/1000/confirm"]);
    assert.equal(result.printfulStatus, "pending");
    assert.deepEqual(result.check, { kind: "confirmed", costCents: 1787, paidCents: 3600 });
    await send();
    assert.equal(makes(), 1);
    assert.equal(confirms(), 1);
  });

  it("never confirms an order with a print whose size isn't on record, alone or beside a tee", async () => {
    const restore = giveNewPrintFile("a-ok-blueprint-sweatshirt");
    try {
      const sweatshirt = item("a-ok-blueprint-sweatshirt", "Team Royal / L", { amountTotal: 6000 });
      for (const items of [[sweatshirt], [TEE, sweatshirt]]) {
        draft = null;
        redisData.clear();
        spoil = (d) => void (d.items.at(-1).product.product_id = 145);
        for (let run = 0; run < 2; run++) {
          assert.match(JSON.stringify((await send(paid({ items, amountTotal: 9900 }))).check), /"owner".*no record of how large a-ok-blueprint-sweatshirt/);
        }
      }
      assert.equal(confirms(), 0);
    } finally {
      restore();
    }
  });

  it("reads the payment after the draft and before confirming", async () => {
    problem = () => (calls.push("payment"), null);
    await send();
    assert.deepEqual(calls.slice(-3), ["GET /orders/1000", "payment", "POST /orders/1000/confirm"]);
  });

  for (const [kind, words] of [["refunded", /was refunded/], ["part-refunded", /part of the payment/], ["disputed", /disputed/]] as const) {
    it(`never confirms once the payment is ${kind}`, async () => {
      problem = () => ({ kind, refundedCents: 100, paidCents: 3600 }) as PaymentProblem;
      const { check } = await send();
      assert.equal(check?.kind, "owner");
      assert.match(JSON.stringify(check), words);
      assert.equal(confirms(), 0);
    });
  }

  it("never confirms while Stripe can't be read, and tries again later", async () => {
    problem = () => {
      throw new Error("down");
    };
    assert.equal((await send()).check?.kind, "later");
    assert.equal(confirms(), 0);
    problem = () => null;
    assert.equal((await send()).check?.kind, "confirmed");
    assert.equal(makes(), 1);
  });

  it("waits a little for a picture, then leaves it for later", async () => {
    let reads = 0;
    spoil = (d) => void (picture(d).status = "waiting");
    onRead = () => void (++reads === 2 && (picture(draft!).status = "ok"));
    assert.equal((await send()).check?.kind, "confirmed");
    assert.equal(reads, 2);

    draft = null;
    redisData.clear();
    calls = [];
    onRead = () => {};
    assert.equal((await send()).check?.kind, "later");
    assert.equal(calls.filter((call) => call === "GET /orders/1000").length, 3);
    assert.equal(confirms(), 0);
  });

  it("gives a wrong draft to the owner for good, even once it is put right", async () => {
    spoil = (d) => void (d.items[0].quantity = 2);
    assert.equal((await send()).check?.kind, "owner");
    // Asked again, as when the email about it couldn't be sent: the reason is still given.
    assert.match(JSON.stringify((await send()).check), /quantity/);
    draft!.items[0].quantity = 1;
    const again = await send();
    assert.equal(again.printfulStatus, "draft");
    assert.deepEqual(again.check, { kind: "owner", reasons: [] }, "nothing left to settle");
    draft!.items[0].files[0].status = "waiting";
    assert.match(JSON.stringify((await send()).check), /an earlier look or try to confirm it went wrong","Printful is still processing/);
    assert.equal(confirms(), 0);
  });

  it("never confirms an order the owner was asked to place by hand, and warns of a second one", async () => {
    onConfirm = () => failure(503, "busy");
    await send();
    onConfirm = confirmIt;
    redisData.set("once:printful-handed-off:cs_live_draft", "done");
    calls = [];
    assert.match(JSON.stringify((await send()).check), /asked to place this order by hand.*delete the draft or the order is made twice/);
    assert.equal(confirms(), 0);
  });

  it("never confirms an order a reminder may have asked for by hand, for good, and the draft's email says why", async () => {
    const reasons = ["a reminder may have asked you to place this order by hand before this draft turned up, so if you did, delete the draft or the order is made twice"];
    mayHaveAsked = true;
    for (let run = 0; run < 2; run++) assert.deepEqual((await send()).check, { kind: "owner", reasons });
    mayHaveAsked = false;
    const later = await send();
    assert.equal(later.printfulStatus, "draft");
    assert.deepEqual(later.check, { kind: "owner", reasons: [], why: WHY_ASKED }, "nothing was ever wrong with it");
    picture(draft!).status = "waiting";
    assert.deepEqual((await send()).check, { kind: "owner", reasons: [WHY_ASKED, "Printful is still processing its pictures"] });
    assert.equal(confirms(), 0);
  });

  it("gives a reminder as the reason only for a draft that this made the owner's, and only if that is on record", async () => {
    // Something was wrong first, so the reminder came too late to be why.
    spoil = (d) => void (d.items[0].quantity = 2);
    await send();
    draft!.items[0].quantity = 1;
    mayHaveAsked = true;
    await send();
    mayHaveAsked = false;
    assert.deepEqual((await send()).check, { kind: "owner", reasons: [] });

    spoil = () => {};
    const log = mock.method(console, "error", () => {});
    for (const lost of ["can't be kept", "isn't one the shop knows"]) {
      draft = null;
      redisData.clear();
      mayHaveAsked = true;
      redisRefuses = lost === "can't be kept" ? WHY_KEY : null;
      assert.match(JSON.stringify((await send()).check), /a reminder may have asked you/, "a note that fails doesn't stop the look");
      redisRefuses = null;
      if (lost !== "can't be kept") redisData.set(WHY_KEY, "constructor");
      mayHaveAsked = false;
      assert.deepEqual((await send()).check, { kind: "owner", reasons: [] }, lost);
    }
    log.mock.restore();
    assert.equal(confirms(), 0);
  });

  it("doesn't look at all while Redis can't note whose draft it is, so nothing found wrong is confirmed later", async () => {
    const [{ draftCheck }] = await modules;
    const check = draftCheck(paid(), { settings: SETTINGS, paymentProblem: async () => null, passedPromise: null, mayHaveAsked: () => false });
    await check.claim();
    draft = null;
    await printful("https://api.printful.com/orders", { method: "POST", body: JSON.stringify(await requestOf(paid())) });
    redisStuck = true;
    calls = [];
    await assert.rejects(check.look({ id: 1000, external_id: "pi_3Draft", status: "draft" }, () => printful, Date.now() + 40_000), /Redis is down/);
    assert.deepEqual(calls, []);
  });

  it("is the owner's if Redis fails as the look ends, whatever the look found", async () => {
    const log = mock.method(console, "error", () => {});
    for (const wrong of [true, false]) {
      draft = null;
      redisData.clear();
      spoil = (d) => void (wrong ? (d.costs.total = "99.00") : (picture(d).status = "waiting"));
      onRead = () => {
        redisStuck = true;
        // As if it had run out: a lock that can't be given back.
        redisData.delete("lock:printful:pi_3Draft");
      };
      assert.equal((await send()).check?.kind, wrong ? "owner" : "later");
      onRead = () => {};
      redisStuck = false;
      Object.assign(picture(draft!), { status: "ok" });
      draft!.costs.total = "17.87";
      assert.deepEqual((await send()).check, { kind: "owner", reasons: [] });
      assert.equal(confirms(), 0);
    }
    log.mock.restore();
  });

  it("asks to confirm at most once, unless the answer was unclear: a draft that comes back is the owner's", async () => {
    await send();
    draft!.status = "draft";
    assert.equal((await send()).check?.kind, "owner");
    assert.equal(confirms(), 1);
  });

  it("never confirms an order whose promised day has passed, but still looks and says what else is wrong", async () => {
    const day = "Thursday, December 24";
    const reasonsOf = async () => ((await send(paid(), SETTINGS, day)).check as { reasons: string[] }).reasons;
    const late = `the buyer was to have it by ${day}, so it may only be made if they still want it`;
    assert.deepEqual(await reasonsOf(), [late]);
    assert.deepEqual(await reasonsOf(), [late], "and no more on a later day, as nothing went wrong before");
    picture(draft!).status = "waiting";
    assert.deepEqual(await reasonsOf(), [late, "Printful is still processing its pictures"]);
    picture(draft!).status = "ok";
    // For good, also if the promised day should ever read otherwise.
    assert.deepEqual((await send()).check, { kind: "owner", reasons: [], why: "the time its buyer was given was up" });
    // The owner's since an earlier look went wrong: the day still comes first, so nothing says to simply confirm it.
    draft = null;
    redisData.clear();
    spoil = (d) => void (d.items[0].quantity = 2);
    await send();
    draft!.items[0].quantity = 1;
    spoil = () => {};
    const [first, second] = await reasonsOf();
    assert.equal(first, late);
    assert.match(second, /an earlier look or try to confirm it went wrong, though the shop finds nothing else wrong/);
    for (const [change, reason] of [
      [(d: Shown) => void (d.items[0].quantity = 2), /the quantity of .* differs/],
      [(d: Shown) => void (picture(d).status = "waiting"), /still processing its pictures/],
    ] as const) {
      draft = null;
      redisData.clear();
      spoil = change;
      const reasons = await reasonsOf();
      assert.equal(reasons.length, 2);
      assert.equal(reasons[0], late);
      assert.match(reasons[1], reason);
    }
    assert.equal(confirms(), 0);
  });

  it("never confirms a draft from before the switch was on", async () => {
    await send(paid(), { ...SETTINGS, autoConfirm: false });
    assert.equal((await send()).printfulStatus, "draft");
    assert.equal(confirms(), 0);
  });

  it("leaves alone a draft the owner confirmed or canceled meanwhile", async () => {
    for (const status of ["pending", "canceled"]) {
      draft = null;
      redisData.clear();
      onRead = () => void (draft!.status = status);
      assert.equal((await send()).printfulStatus, status);
      assert.equal(confirms(), 0);
    }
  });

  it("two runs at once make one order and confirm it once", async () => {
    const results = await Promise.allSettled([send(), send(), send()]);
    assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
    assert.equal(makes(), 1);
    assert.equal(confirms(), 1);
  });
});

describe("with little time left", () => {
  async function lookWith(msLeft: number, paymentProblem = async (): Promise<PaymentProblem | null> => null) {
    const [{ draftCheck }] = await modules;
    const check = draftCheck(paid(), { settings: SETTINGS, paymentProblem, passedPromise: null, mayHaveAsked: () => false, betweenLooksMs: 1 });
    await check.claim();
    await printful("https://api.printful.com/orders", { method: "POST", body: JSON.stringify(await requestOf(paid())) });
    const ends: number[] = [];
    const start = Date.now();
    const looked = await check.look(
      { id: 1000, external_id: "pi_3Draft", status: "draft" },
      (end) => (ends.push(end - start), printful),
      start + msLeft
    );
    return { looked, ends };
  }

  it("doesn't start to confirm, and looks again later", async () => {
    const { looked } = await lookWith(14_000);
    assert.deepEqual(looked, { status: "draft", check: { kind: "later", why: "the shop ran out of time to confirm it" } });
    assert.equal(confirms(), 0);
  });

  it("nor after a slow answer from Stripe", async () => {
    const realNow = Date.now;
    const slow = mock.method(Date, "now", () => realNow());
    const { looked } = await lookWith(20_000, async () => {
      slow.mock.mockImplementation(() => realNow() + 12_000);
      return null;
    });
    slow.mock.restore();
    assert.equal(looked.check?.kind, "later");
    assert.equal(confirms(), 0);
  });

  it("keeps five seconds back to ask what became of the confirming", async () => {
    const { looked, ends } = await lookWith(20_000);
    assert.equal(looked.check?.kind, "confirmed");
    assert.deepEqual(ends, [20_000, 15_000]);
  });
});

describe("when confirming gets no clear yes", () => {
  it("a timeout that went through counts as confirmed, and isn't repeated", async () => {
    onConfirm = () => {
      confirmIt();
      throw new Error("timed out");
    };
    const result = await send();
    assert.equal(result.printfulStatus, "pending");
    assert.equal(result.check?.kind, "confirmed");
    await send();
    assert.equal(confirms(), 1);
  });

  for (const [what, answer] of [
    ["a timeout that didn't", () => { throw new Error("timed out"); }],
    ["a 503", () => failure(503, "busy")],
    ["an answer that isn't an order", () => new Response("<html>")],
  ] as Array<[string, () => Response]>) {
    it(`${what} stays a draft, and the next look confirms it once`, async () => {
      onConfirm = answer;
      const { check, printfulStatus } = await send();
      assert.equal(printfulStatus, "draft");
      assert.equal(check?.kind, "later");
      assert.equal(confirms(), 1, "not asked twice in one look");
      onConfirm = confirmIt;
      assert.equal((await send()).check?.kind, "confirmed");
      assert.equal(makes(), 1);
    });
  }

  it("a refusal is the owner's, in Printful's words without the key or the buyer's email", async () => {
    onConfirm = () => failure(400, "No payment method for ada@example.com, test-printful-token");
    const { check } = await send();
    assert.equal(check?.kind, "owner");
    assert.match(JSON.stringify(check), /Printful refused to confirm it: .*No payment method/);
    assert.doesNotMatch(JSON.stringify(check), /ada@example|test-printful-token/);
  });

  it("the reason of a refusal is given again at every later look, until the draft is gone", async () => {
    onConfirm = () => failure(400, "No payment method for ada@example.com, test-printful-token");
    await send();
    const again = await send();
    assert.equal(again.printfulStatus, "draft");
    assert.match(
      JSON.stringify(again.check),
      /^\{"kind":"owner","reasons":\["Printful refused to confirm it: [^"]*No payment method[^"]*\(at an earlier try; the shop finds nothing else wrong with it now\)"\]\}$/
    );
    draft!.items[0].quantity = 2;
    assert.match(JSON.stringify((await send()).check), /the quantity of .* differs","Printful refused to confirm it: .*\(at an earlier try\)"/);
    assert.equal(confirms(), 1, "never asked to confirm again");
    assert.doesNotMatch(JSON.stringify(Array.from(redisData)), /ada@example|test-printful-token/, "nor is either kept");
  });

  it("the reason is kept without the buyer's name, address and phone, and not at any length", async () => {
    onConfirm = () => failure(400, `Recipient ADA BUYER, 1 Main  St, Portland, OR 97201, +1 (503) 555-0123 isn't complete. ${"Please check it. ".repeat(300)}`);
    await send();
    const kept = redisData.get("note:printful-draft-tried:cs_live_draft") ?? Array.from(redisData).find(([key]) => key.startsWith("note:"))![1];
    assert.match(kept, /^Printful refused to confirm it: .* 400 Recipient \[name\], \[address\], \[address\], \[address\] \[address\], \+?1? ?\(?\[phone\] isn't complete\. Please check it\./);
    assert.doesNotMatch(kept, /ada|buyer|main|portland|97201|555/i);
    assert.equal(Array.from(kept).length, 300);
    assert.ok(kept.endsWith("…"));
    assert.ok(JSON.stringify((await send()).check).includes(kept.slice(0, -1)), "and later looks give what was kept");
  });

  it("the reason is kept with Printful's error number, also when the buyer's address has the same number", async () => {
    const [{ whyTryFailed }] = await modules;
    const lives = (line1: string, more: { line2?: string; postal_code?: string } = {}) => paid({ shippingAddress: { ...paid().shippingAddress!, line1, ...more } });
    const cases: Array<[order: PaidOrder, number: number, status: string, start: string]> = [
      [lives("400 Main St"), 400, "draft", "refused to confirm it"],
      [lives("12 Oak St", { line2: "Apt 402" }), 402, "draft", "refused to confirm it"],
      [lives("12 Oak St", { postal_code: "404" }), 404, "draft", "refused to confirm it"],
      [lives("500 5th Ave"), 500, "failed", "gave no clear answer when the shop confirmed it"],
    ];
    for (const [order, number, status, start] of cases) {
      redisData.clear();
      draft = null;
      onConfirm = () => {
        draft!.status = status;
        return failure(number, `Can't ship to ${number}, ${order.shippingAddress!.line1}`);
      };
      await send(order);
      assert.equal(await whyTryFailed(order), `Printful ${start}: Printful POST /orders/${draft!.id}/confirm: ${number} Can't ship to [address], [address]`);
    }
  });

  it("the reason is kept without them also beside a line break or sign written as a code, and told at once as Printful wrote it", async () => {
    const [{ whyTryFailed }] = await modules;
    const order = paid({ customerPhone: "+1 (503) 555-0123", shippingAddress: { ...paid().shippingAddress!, line1: "742 Evergreen Terrace", line2: "Apt 5B", city: "New York" } });
    const said = (between: string) => ["Ada Buyer", "742 Evergreen Terrace", "Apt 5B", "New York", "+1 (503) 555-0123", "742", "New York", "ada@example.com"].join(between);
    const bodies: Array<[body: string, kept: string]> = [
      [JSON.stringify({ errors: said("\n") }), String.raw`{"errors":"[name]\n[address]\n[address]\n[address]\n[phone]\n[address]\n[email]"}`],
      [`<p>${said("&nbsp;")}</p>`, "<p>[name]&nbsp;[address]&nbsp;[address]&nbsp;[address]&nbsp;[phone]&nbsp;[address]&nbsp;[address]&nbsp;[email]</p>"],
      ["<p>742&nbsp;Evergreen&nbsp;Terrace, New&nbsp;York</p>", "<p>[address], [address]</p>"],
      [`to=${encodeURIComponent(said(", "))}`, "to=[name]%2C%20[address]%2C%20[address]%2C%20[address]%2C%20[phone]%2C%20[address]%2C%20[address]%2C%20[email]"],
    ];
    for (const [body, kept] of bodies) {
      redisData.clear();
      draft = null;
      onConfirm = () => new Response(body, { status: 400 });
      const start = "Printful refused to confirm it: Printful POST /orders/";
      const [told] = ((await send(order)).check as { reasons: string[] }).reasons;
      assert.ok(told.startsWith(`${start}${draft!.id}/confirm: 400 `) && /742( |&nbsp;|%20)Evergreen/.test(told), told);
      assert.equal(await whyTryFailed(order), `${start}${draft!.id}/confirm: 400 ${kept}`);
    }
  });

  it("a refusal whose reason can't be masked is still told at once, and isn't kept", async () => {
    const log = mock.method(console, "error", () => {});
    const order = paid();
    let refused = false;
    Object.defineProperty(order, "customerName", {
      get() {
        if (refused) throw new Error("no masking");
        return "Ada Buyer";
      },
    });
    onConfirm = () => ((refused = true), failure(400, "No payment method on file"));
    assert.match(JSON.stringify((await send(order)).check), /Printful refused to confirm it: .*No payment method/);
    assert.ok(!redisData.has("note:printful-draft-tried:cs_live_draft"));
    assert.match(String(log.mock.calls[0].arguments[1]), /no masking/);
    log.mock.restore();
  });

  it("a refusal that Redis can't keep is still told at once, and later reads as something wrong before", async () => {
    const log = mock.method(console, "error", () => {});
    onConfirm = () => {
      redisStuck = true;
      redisData.delete("lock:printful:pi_3Draft");
      return failure(400, "No payment method");
    };
    assert.match(JSON.stringify((await send()).check), /No payment method/);
    redisStuck = false;
    assert.deepEqual((await send()).check, { kind: "owner", reasons: [] });
    assert.equal(confirms(), 1);
    log.mock.restore();
  });

  it("an order that Printful calls failed instead keeps Printful's reason too", async () => {
    const [{ whyTryFailed }] = await modules;
    onConfirm = () => {
      draft!.status = "failed";
      return failure(400, "No payment method");
    };
    const { check, printfulStatus } = await send();
    assert.equal(printfulStatus, "failed");
    assert.match((check as { refusal: string }).refusal, /^Printful refused to confirm it: .*No payment method/);
    assert.equal(await whyTryFailed(paid()), (check as { refusal: string }).refusal);
    assert.equal(confirms(), 1);
  });

  it("an answer that isn't JSON never lets a part of the buyer's gift note through", async () => {
    const note = "Happy birthday, dear Grace, from all of us at the lighthouse";
    onConfirm = () => new Response(`<p>${"x".repeat(150)} ${note}</p>`, { status: 400 });
    const { check } = await send(paid({ giftMessage: note }));
    assert.equal(check?.kind, "owner");
    assert.doesNotMatch(JSON.stringify(check), /birthday|Grace/);
  });

  it("when Printful can't even be asked, the owner hears that it may be confirmed after all", async () => {
    let asked = false;
    onConfirm = () => {
      asked = true;
      throw new Error("timed out");
    };
    onRead = () => {
      if (asked) throw new Error("timed out");
    };
    assert.match(JSON.stringify((await send()).check), /may be confirmed after all/);
  });

  it("a yes that leaves it a draft is the owner's", async () => {
    onConfirm = () => Response.json({ result: draft });
    assert.match(JSON.stringify((await send()).check), /still shows it as a draft/);
    assert.match(JSON.stringify((await send()).check), /still shows it as a draft after the shop confirmed it \(at an earlier try; the shop finds nothing else wrong/);
  });
});

describe("with automatic confirming off, or for a test payment", () => {
  for (const [what, order, settings] of [
    ["off", paid(), { ...SETTINGS, autoConfirm: false }],
    ["a test payment", paid({ livemode: false }), { ...SETTINGS, sendTestOrders: true }],
  ] as const) {
    it(`${what}: the draft is made and nothing else is called or remembered`, async () => {
      const result = await send(order, settings);
      assert.deepEqual(calls, ["GET /orders/@pi_3Draft", "POST /orders?confirm=false"]);
      assert.equal(result.printfulStatus, "draft");
      assert.equal(result.check, undefined);
      assert.equal(redisData.size, 0);
    });
  }
});
