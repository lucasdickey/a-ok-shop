import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { findCatalogVariant, getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { deliveryTime } from "@/app/lib/delivery-time";
import { productShippingLine } from "@/app/lib/free-shipping";
import { PRIVACY_DATE, RETURNS_DATE, TERMS_DATE } from "@/app/lib/legal-dates";
import { garmentOf, sizeChartFor, type GarmentKey } from "@/app/lib/size-charts";
import { getClothingSizes, isClothing } from "@/app/lib/sizes";
import { isUsOnly } from "@/app/lib/us-only";
import { MAKERS, RETURNS_ANSWER, faqJsonLd, productQuestions, type ProductQuestion, type ProductQuestionsInput } from "@/app/lib/product-questions";

/*
 * The product page's Questions (app/lib/product-questions.ts): each answer follows the data the rest
 * of the shop reads, a US-only product says so, and the FAQ markup carries the same words.
 */

const NOW = new Date("2026-12-09T15:00:00Z");
const AFTER_CHRISTMAS = new Date("2026-12-30T15:00:00Z");

type Product = NonNullable<ReturnType<typeof getProductByHandle>>;

const colorOf = (node: { selectedOptions?: Array<{ name: string; value: string }> }) =>
  node.selectedOptions?.find((option) => option.name.toLowerCase() === "color")?.value;

/** The page's inputs for a catalog product: its colors on sale, garment and chart. */
function inputFor(handle: string, overrides: Partial<ProductQuestionsInput> = {}): ProductQuestionsInput {
  // Archived products too (the all-over prints, off sale since 10 December 2026), so their answers stay right if they return.
  const product = getProductByHandle(handle, { includeArchived: true }) as Product;
  assert.ok(product, `${handle} is in the catalog`);
  const colors = Array.from(
    new Set(
      product.variants.edges
        .map((edge) => edge.node)
        .filter((node) => node.availableForSale)
        .map(colorOf)
        .filter((color): color is string => Boolean(color))
    )
  );
  const clothing = isClothing(product.productType, product.tags);
  const garment = garmentOf(
    product,
    getAllProducts(),
    (p) => findCatalogVariant(p.variants.edges[0]?.node.id ?? "")?.product.printful?.placement
  );
  return {
    handle,
    priceCents: Math.round(parseFloat(product.priceRange.minVariantPrice.amount) * 100),
    colors,
    isClothing: clothing,
    garment,
    sizeChart: clothing ? sizeChartFor(garment, getClothingSizes(product)) : null,
    now: NOW,
    openEurope: [],
    ...overrides,
  };
}

const answer = (input: ProductQuestionsInput, id: ProductQuestion["id"]) => productQuestions(input).find((q) => q.id === id)?.answer;

test("every product answers arrival, shipping and agents from the shop's own lines", () => {
  for (const product of getAllProducts()) {
    const input = inputFor(product.handle);
    const ids = productQuestions(input).map((q) => q.id);
    for (const id of ["arrive", "shipping", "returns", "agent"] as const) assert.ok(ids.includes(id), `${product.handle}: ${id}`);
    assert.equal(new Set(ids).size, ids.length, `${product.handle}: no question twice`);

    const usOnly = isUsOnly(product.handle) || (input.colors.length > 0 && input.colors.every((c) => isUsOnly(product.handle, c)));
    assert.ok(
      answer(input, "arrive")!.startsWith(deliveryTime(undefined, usOnly ? ["US"] : ["US", "CA"])),
      `${product.handle}: the delivery line the checkout shows`
    );
    assert.equal(answer(input, "shipping"), productShippingLine(input.priceCents), `${product.handle}: shipping line`);
  }
});

test("a US-only product says so, and names no Canada delivery time", () => {
  // Hallucinated Keystrokes was here until #261 named its blank: now only Beige and Brown are (next test).
  for (const handle of ["a-ok-multithreaded-tee", "a-ok-operator-turnaround-hoodie", "a-ok-blueprint-sweatshirt"]) {
    const arrive = answer(inputFor(handle), "arrive")!;
    assert.match(arrive, /so it ships to the US only\./, handle);
    assert.doesNotMatch(arrive, /in Canada/, handle);
    assert.ok(arrive.includes(deliveryTime(undefined, ["US"])), handle);
  }
});

test("a product with one slow color names it, and keeps Canada's time for the rest", () => {
  const arrive = answer(inputFor("a-ok-all-angles-tee"), "arrive")!;
  assert.ok(arrive.startsWith(deliveryTime(undefined, ["US", "CA"])));
  assert.match(arrive, /Natural ships to the US only: we can't yet promise delivery to Canada within two weeks in that color\./);
  const keystrokes = answer(inputFor("a-ok-the-typewriter"), "arrive")!;
  assert.ok(keystrokes.startsWith(deliveryTime(undefined, ["US", "CA"])));
  assert.match(keystrokes, /Brown ships to the US only: we can't yet promise delivery to Canada within two weeks in that color\./);
  assert.doesNotMatch(keystrokes, /Beige/);
  // The 2034 Prophecy hoodie reaches Canada in all three colours (Gildan 18500 Red, Black and White).
  const prophecy = answer(inputFor("1984-ape"), "arrive")!;
  assert.ok(prophecy.startsWith(deliveryTime(undefined, ["US", "CA"])));
  assert.doesNotMatch(prophecy, /US only/);
});

test("a product that ships to the US and Canada says nothing of US only", () => {
  const arrive = answer(inputFor("a-ok-local-minimum-tee"), "arrive")!;
  assert.doesNotMatch(arrive, /US only/);
  assert.match(arrive, /in Canada/);
});

test("the Christmas line shows while the shop shows it, and not after Christmas", () => {
  const input = inputFor("a-ok-local-minimum-tee", { now: new Date("2026-12-01T15:00:00Z") });
  assert.match(answer(input, "arrive")!, /for delivery by Christmas/);
  assert.doesNotMatch(answer({ ...input, now: AFTER_CHRISTMAS }, "arrive")!, /Christmas/);
});

test("fit is answered only where the garment is known, with the size-up note where Printful gives one", () => {
  const tee = answer(inputFor("a-ok-local-minimum-tee"), "fit")!;
  assert.match(tee, /^Bella \+ Canvas 3001 tee, regular fit\./);
  assert.match(tee, /size chart on this page/);
  assert.doesNotMatch(tee, /size up/);

  for (const handle of ["a-ok-fuzzy-spectrum-sweatshirt", "a-ok-operator-turnaround-hoodie"]) {
    assert.match(answer(inputFor(handle), "fit")!, /one size up/, handle);
  }
  // On fair-made blanks since 14 December 2026: a known garment, so a fit answer, with no size-up note.
  assert.match(answer(inputFor("a-ok-blueprint-sweatshirt"), "fit")!, /^Gildan 18000 crewneck sweatshirt, regular fit\./);
  assert.match(answer(inputFor("1984-ape"), "fit")!, /^Gildan 18500 hoodie, regular fit\./);
  assert.match(answer(inputFor("a-ok-the-typewriter"), "fit")!, /^Bella \+ Canvas 3001 tee, regular fit\./);
  for (const handle of ["a-ok-blueprint-sweatshirt", "1984-ape", "a-ok-the-typewriter"]) {
    assert.doesNotMatch(answer(inputFor(handle), "fit")!, /size up/, handle);
  }
  // On the Gildan 18500 since its Printful link.
  assert.match(answer(inputFor("ape-ocalypse-drip-dress-for-the-unknown"), "fit")!, /^Gildan 18500 hoodie, regular fit\./);
  for (const handle of ["a-ok-machine-payable-sticker"]) {
    assert.equal(answer(inputFor(handle), "fit"), undefined, handle);
  }
});

test("who makes it is answered only for a maker on a labour group's list", () => {
  assert.match(answer(inputFor("a-ok-local-minimum-tee"), "maker")!, /Bella \+ Canvas 3001 tee\. Bella \+ Canvas is a member company of the Fair Labor Association/);
  assert.match(answer(inputFor("a-ok-escape-key-hoodie"), "maker")!, /Gildan 18500 hoodie\. Gildan is a member company of the Fair Labor Association/);
  assert.match(answer(inputFor("a-ok-operator-turnaround-hoodie"), "maker")!, /Stanley\/Stella is a member of Fair Wear/);
  // The cap is embroidered, not printed, and its maker is listed through its parent company.
  assert.equal(
    answer(inputFor("a-ok-cap"), "maker"),
    "It's embroidered for your order on a Comfort Colors Coastal Washed Cap. Comfort Colors is a Gildan brand, and Gildan is a member company of the Fair Labor Association, an independent group that checks working conditions in its members' factories."
  );
  assert.equal(answer(inputFor("a-ok-cap"), "fit"), undefined, "a one-size cap has no fit answer");
  assert.match(answer(inputFor("a-ok-blueprint-sweatshirt"), "maker")!, /Gildan 18000 crewneck sweatshirt\. Gildan is a member company of the Fair Labor Association/);
  assert.match(answer(inputFor("a-ok-the-typewriter"), "maker")!, /Bella \+ Canvas 3001 tee\. Bella \+ Canvas is a member company/);
  // Cotton Heritage is on neither list; all-over prints and unknown blanks name no maker.
  assert.match(answer(inputFor("ape-ocalypse-drip-dress-for-the-unknown"), "maker")!, /Gildan 18500 hoodie\. Gildan is a member company/);
  for (const handle of ["a-ok-fuzzy-spectrum-sweatshirt", "a-ok-multithreaded-tee", "a-ok-machine-payable-sticker"]) {
    assert.equal(answer(inputFor(handle), "maker"), undefined, handle);
  }
  const listed: GarmentKey[] = ["bc3001", "gildan18500", "gildan18000", "chaser", "ccCap"];
  assert.deepEqual(Object.keys(MAKERS).sort(), [...listed].sort());
});

test("shipping follows the checkout's rule on both sides of the free-shipping line", () => {
  const input = inputFor("a-ok-local-minimum-tee");
  assert.equal(answer({ ...input, priceCents: 2500 }, "shipping"), "Shipping $9.99, free on orders from $30.");
  assert.equal(answer({ ...input, priceCents: 3000 }, "shipping"), "Ships free: every order from $30 does.");
});

test("an open European country adds its time and charge", () => {
  const input = inputFor("a-ok-local-minimum-tee", { openEurope: ["GB"] });
  assert.match(answer(input, "arrive")!, /in the UK/);
  assert.match(answer(input, "shipping")!, /^The US and Canada: .*The UK: shipping \$9\.99, free from \$50\.00\.$/);
});

test("every product answers returns with one rule: no returns, a refund for a damaged, misprinted or wrong item on a photo", () => {
  for (const product of getAllProducts()) {
    const questions = productQuestions(inputFor(product.handle));
    const returns = questions.find((q) => q.id === "returns");
    assert.ok(returns, product.handle);
    assert.equal(returns.question, "Can I return it?");
    assert.equal(returns.answer, RETURNS_ANSWER);
    assert.deepEqual(returns.link, { href: "/returns", label: "Return policy" });
    // Shown right after shipping, before the agent answer.
    const ids = questions.map((q) => q.id);
    assert.equal(ids.indexOf("returns"), ids.indexOf("shipping") + 1, product.handle);
  }
  assert.match(RETURNS_ANSWER, /^No\. /);
  assert.match(RETURNS_ANSWER, /damaged or misprinted, or it's the wrong item/);
  assert.match(RETURNS_ANSWER, /photo/);
  // The owner's rule sets no time limit for the photo, so the answer names none.
  assert.doesNotMatch(RETURNS_ANSWER, /\bdays?\b|within|week/i);
  assert.doesNotMatch(RETURNS_ANSWER, /30|final sale|sales are final|exchange it|replace/i);
});

test("the Terms, the return policy and the agent notes state one return rule, with no time limit", () => {
  const page = readFileSync("app/returns/page.tsx", "utf8");
  assert.match(page, /No Returns or Exchanges/);
  const terms = readFileSync("app/terms/page.tsx", "utf8");
  assert.match(terms, /No returns or exchanges/);
  for (const file of ["app/returns/page.tsx", "app/terms/page.tsx", "app/lib/agent-docs.ts", "app/lib/agents-page.ts", "app/press/page.tsx", "app/lib/product-questions.ts", "app/components/TopicPage.tsx"]) {
    const text = readFileSync(file, "utf8");
    assert.doesNotMatch(text, /30-day|30 day|sales are final|all sales final|put right|prepaid return|replacement/i, file);
    // The owner's rule sets no window for the photo: no page may add one.
    assert.doesNotMatch(text, /REPORT_PROBLEM_DAYS|\d+ days of (delivery|receiving)|within \d+ days/, file);
  }
});

test("the legal pages each carry one date, kept in app/lib/legal-dates.ts: the effective date is the last-updated date", () => {
  const pages = { "app/returns/page.tsx": "RETURNS_DATE", "app/terms/page.tsx": "TERMS_DATE", "app/privacy/page.tsx": "PRIVACY_DATE" };
  for (const [file, name] of Object.entries(pages)) {
    const text = readFileSync(file, "utf8");
    assert.ok(text.includes(`<strong>Effective Date:</strong> {${name}}`), `${file}: effective date`);
    assert.ok(text.includes(`last updated on {${name}}.`), `${file}: last-updated date`);
    assert.doesNotMatch(text, /[A-Z][a-z]+ \d{1,2}, 20\d\d/, `${file}: a date written by hand`);
  }
  for (const date of [RETURNS_DATE, TERMS_DATE, PRIVACY_DATE]) assert.match(date, /^[A-Z][a-z]+ \d{1,2}, 20\d\d$/);
});

test("no page says damage is the only reason for a refund, and the Terms' line on delays leaves room for the Return Policy", () => {
  for (const file of readdirSync("app", { recursive: true, encoding: "utf8" }).filter((name) => /\.tsx?$/.test(name))) {
    assert.doesNotMatch(readFileSync(`app/${file}`, "utf8"), /only a refund if/, file);
  }
  assert.match(readFileSync("app/terms/page.tsx", "utf8"), /Except as our Return Policy says,\s+we are not responsible for delays/);
});

test("the FAQ markup is valid FAQPage JSON-LD with the shown words", () => {
  for (const product of getAllProducts()) {
    const questions = productQuestions(inputFor(product.handle));
    // As the page writes it: "<" escaped so no answer can close the script tag.
    const written = JSON.stringify(faqJsonLd(questions)).replace(/</g, "\\u003c");
    assert.doesNotMatch(written, /</, product.handle);
    const data = JSON.parse(written);
    assert.equal(data["@context"], "https://schema.org");
    assert.equal(data["@type"], "FAQPage");
    assert.equal(data.mainEntity.length, questions.length);
    data.mainEntity.forEach((entity: { "@type": string; name: string; acceptedAnswer: { "@type": string; text: string } }, i: number) => {
      assert.equal(entity["@type"], "Question");
      assert.equal(entity.acceptedAnswer["@type"], "Answer");
      assert.equal(entity.name, questions[i].question);
      assert.equal(entity.acceptedAnswer.text, questions[i].answer);
      assert.ok(entity.acceptedAnswer.text.length > 20, `${product.handle}: ${entity.name}`);
    });
  }
});

test("the section draws its markup and its words from the same list", () => {
  const source = readFileSync("app/components/product/ProductQuestions.tsx", "utf8");
  assert.match(source, /faqJsonLd\(questions\)/);
  assert.match(source, /\{q\.question\}/);
  assert.match(source, /\{q\.answer\}/);
  const page = readFileSync("app/products/[handle]/page.tsx", "utf8");
  assert.match(page, /<ProductQuestions\s/);
});
