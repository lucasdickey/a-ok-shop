import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "fs";
import { join } from "path";
import type Stripe from "stripe";
import catalogData from "../product-catalog.json";
import type { Product } from "../app/lib/catalog";
import { teePrint } from "../app/lib/tee-print";
import { priceStoreCart } from "../app/lib/store-checkout";
import { toOrder } from "../app/lib/paid-orders";
import { planPrintfulOrder, verifyPrintFilePath, type PrintfulSettings } from "../app/lib/printful";
import { BACK_PRINT_AREAS, checkPrintFile, compareWithRecord, PRINT_AREAS, readProductRecords } from "../scripts/print-file-check";

/*
 * Every product the shop expects Printful to make with nobody placing the order, checked the way a
 * real order goes: the shopper's pick is priced by checkout (store-checkout.ts), comes back from
 * Stripe as the product's metadata, is read by the webhook (paid-orders.ts toOrder) and planned
 * for Printful (printful.ts planPrintfulOrder) with every setting on.
 *
 * The print files themselves live in the private archive. Point PRINT_FILES_DIR at a checkout of
 * lucasdickey/a-ok-print-files on main (the branch the shop's print-file link reads) to check them
 * too: `npm run check:automatic-orders`. That also compares each product's Printful ids and print
 * files with the archive's own record of the product, so a wrong size, colour or art fails.
 * Without it, that part is skipped.
 */

const products = (catalogData as unknown as { products: { edges: Array<{ node: Product }> } }).products.edges.map((e) => e.node);
const onSale = products.filter((p) => !p.archived);
type Variant = Product["variants"]["edges"][number]["node"];
const option = (variant: Variant, name: string) => variant.selectedOptions.find((o) => o.name.toLowerCase() === name)?.value ?? "";

/**
 * Products on sale that still come to the owner to place by hand, and why. A product missing
 * here that can't go to Printful by itself fails the test: give it print files and Printful
 * variants, or add it here on purpose.
 */
const BY_HAND: Record<string, string> = {
  // The Ape-ocalypse hoodie left this list once its Printful link named the Gildan 18500 (front and back),
  // and left BY_HAND_COLOURS once its Gray was linked to Sport Grey (14 December 2026).
  // The six all-over prints, which need a saved Printful template, are archived (off sale) since 10 December 2026.
  // So is the Operator Turnaround hoodie (no Printful variant or print-ready art), since 13 December 2026, until its
  // art is redrawn: put it back here if it returns without print-ready art. And the Fuzzy Spectrum sweatshirt
  // (no Printful variant or print-ready art), since 14 December 2026, until its original art and a fair-made blank
  // are in: put back "a-ok-fuzzy-spectrum-sweatshirt": "no Printful variant or print-ready art" if it returns without them.
};

/**
 * Colours of a product that otherwise goes to Printful by itself, still placed by hand, and why. The rest
 * of the product's colours are checked as above; these must go to the owner, never half-sent.
 */
const BY_HAND_COLOURS: Record<string, Record<string, string>> = {
  // Hallucinated Keystrokes went to Printful by itself in Black first (shop #278), then in Beige (Soft
  // Cream) and Brown once the archive's record named them, all three on the same print file. The
  // Ape-ocalypse hoodie's Gray left on 14 December 2026, linked to Gildan 18500 Sport Grey (5610-5614).
};

const handColour = (product: Product, color: string) => color in (BY_HAND_COLOURS[product.handle] ?? {});

const SENT_AS_FILE = ["front", "embroidery_front"];

const SETTINGS: PrintfulSettings = {
  token: "test-token",
  redis: true,
  autoConfirm: true,
  sendTestOrders: false,
  printFilesToken: "print-files-secret",
  siteUrl: "https://a-ok.ai",
};

const ADDRESSES: Record<string, Stripe.Address> = {
  US: { line1: "1 Main St", line2: null, city: "Austin", state: "TX", postal_code: "78701", country: "US" },
  CA: { line1: "1 King St W", line2: null, city: "Toronto", state: "ON", postal_code: "M5H 1A1", country: "CA" },
};

/** The paid order the webhook would read for one pick, after Stripe hands the checkout's lines back. */
function paidOrder(product: Product, variantId: string, size: string, color: string, country: string) {
  const priced = priceStoreCart([{ variantId, quantity: 1, size: size || undefined, color: color || undefined }]);
  if ("error" in priced) return { error: priced.error };
  const line = priced.lineItems[0];
  const data = line.price_data!;
  const productData = data.product_data!;
  const lineItem = {
    description: productData.name,
    quantity: line.quantity,
    amount_total: (data.unit_amount ?? 0) * (line.quantity ?? 1),
    price: { product: { metadata: productData.metadata, deleted: false } },
  } as unknown as Stripe.LineItem;
  const session = {
    id: "cs_live_test",
    payment_intent: "pi_test_automatic_orders",
    livemode: true,
    created: 1_765_000_000,
    metadata: {},
    customer_details: { name: "Test Buyer", email: "buyer@example.com", phone: null },
    collected_information: { shipping_details: { name: "Test Buyer", address: ADDRESSES[country] } },
    amount_subtotal: priced.subtotalCents,
    amount_total: priced.subtotalCents,
    total_details: { amount_shipping: 0, amount_tax: 0 },
  } as unknown as Stripe.Checkout.Session;
  return { order: toOrder(session, [lineItem]), unitCents: data.unit_amount ?? 0, countries: priced.shippingCountries };
}

/** Every colour and size a shopper can buy, with the catalog variant that is for sale. */
function picks(product: Product): Array<{ variant: Variant; size: string; color: string }> {
  return product.variants.edges
    .map((e) => e.node)
    .filter((v) => v.availableForSale)
    .map((variant) => ({ variant, size: option(variant, "size"), color: option(variant, "color") }));
}

/** The picks that go to Printful by themselves: all of them, less any colour in BY_HAND_COLOURS. */
const sentPicks = (product: Product) => picks(product).filter((p) => !handColour(product, p.color));

/** The product as the archive's record should match it: without the colours still placed by hand. */
const sentProduct = (product: Product): Product => ({
  ...product,
  variants: { edges: product.variants.edges.filter((e) => !handColour(product, option(e.node, "color"))) },
});

const isDigital = (p: Product) => (p.tags ?? []).some((t) => t.toLowerCase() === "digital");
const automatic = onSale.filter((p) => !isDigital(p) && !(p.handle in BY_HAND));

describe("automatic Printful orders, from checkout to Printful's order", () => {
  it("covers the products the shop expects to send by itself", () => {
    assert.ok(automatic.length >= 45, `only ${automatic.length} products go to Printful by themselves`);
    for (const handle of Object.keys(BY_HAND)) {
      assert.ok(onSale.some((p) => p.handle === handle), `${handle} is no longer on sale: take it off BY_HAND`);
    }
    for (const [handle, colors] of Object.entries(BY_HAND_COLOURS)) {
      const product = automatic.find((p) => p.handle === handle);
      assert.ok(product, `${handle} isn't an automatic product on sale: take it off BY_HAND_COLOURS`);
      for (const color of Object.keys(colors)) {
        assert.ok(picks(product).some((p) => p.color === color), `${handle} ${color} is no longer for sale: take it off BY_HAND_COLOURS`);
      }
    }
  });

  for (const product of automatic) {
    it(`${product.handle}: every colour and size becomes a complete Printful order`, () => {
      const design = product.printful;
      assert.ok(design, `${product.handle}: no print file on record (product.printful)`);
      // Placements the shop sends as a file: a front print, or a cap's front embroidery (pull request 126).
      const placement = design.placement as string;
      assert.ok(SENT_AS_FILE.includes(placement), `${product.handle}: a ${placement} design needs a saved Printful template`);
      const threads = ((design as { threadColors?: string[] }).threadColors ?? []).map((c) => c.toUpperCase());
      const all = sentPicks(product);
      assert.ok(all.length > 0, `${product.handle}: nothing for sale`);

      for (const { variant, size, color } of all) {
        const label = `${product.handle} ${color} ${size}`.trim();
        // A product page may send the colour's first variant with the size picked beside it.
        const firstOfColour = all.find((p) => p.color === color)!.variant;
        for (const sentId of Array.from(new Set([variant.id, firstOfColour.id]))) {
          const us = paidOrder(product, sentId, size, color, "US");
          assert.ok(!("error" in us), `${label}: checkout refused it: ${"error" in us ? us.error : ""}`);
          const countries = us.countries.filter((c) => c in ADDRESSES);
          assert.ok(countries.includes("US"), `${label}: checkout doesn't ship it to the US`);

          for (const country of countries) {
            const paid: ReturnType<typeof paidOrder> = country === "US" ? us : paidOrder(product, sentId, size, color, country);
            if ("error" in paid) assert.fail(`${label}: checkout refused it: ${paid.error}`);
            const plan = planPrintfulOrder(paid.order, SETTINGS);
            assert.equal(plan.kind, "order", `${label} to ${country}: ${plan.kind === "by-hand" ? plan.reasons.join("; ") : plan.kind}`);
            if (plan.kind !== "order") continue;
            const { request } = plan;

            // What Printful's order API needs: who it goes to, and what to print on what.
            assert.match(request.external_id, /^[A-Za-z0-9_-]{1,32}$/, `${label}: external id`);
            assert.equal(request.shipping, "STANDARD");
            const r = request.recipient;
            for (const [field, value] of Object.entries({ name: r.name, address1: r.address1, city: r.city, state_code: r.state_code, country_code: r.country_code, zip: r.zip })) {
              assert.ok(value, `${label} to ${country}: recipient ${field} is missing`);
            }
            assert.equal(r.country_code, country);

            assert.equal(request.items.length, 1, `${label}: one line in, one Printful item out`);
            const item = request.items[0];
            assert.equal(`printful-${item.variant_id}`, variant.sku, `${label}: wrong Printful variant (sent ${sentId})`);
            assert.ok(Number.isInteger(item.variant_id) && item.variant_id > 0, `${label}: variant id`);
            assert.equal(item.quantity, 1);
            assert.equal(item.retail_price, (paid.unitCents / 100).toFixed(2), `${label}: retail price`);
            assert.equal(item.product_template_id, undefined);

            const back: Record<string, string> | undefined = design.backFiles;
            assert.equal(item.files?.length, back ? 2 : 1, `${label}: ${back ? "a front and a back print file" : "one print file"}`);
            const file = item.files![0];
            assert.equal(file.type, placement, `${label}: placement`);
            const options = (item as { options?: Array<{ id: string; value: unknown }> }).options;
            if (placement === "embroidery_front") {
              // Printful stitches only in the thread colours the order names (its v1 hat example).
              assert.deepEqual(options?.find((o) => o.id === "embroidery_type")?.value, "flat", `${label}: embroidery type`);
              const sent = options?.find((o) => o.id === "thread_colors")?.value as string[] | undefined;
              assert.ok(sent && sent.length >= 1 && sent.length <= 6, `${label}: one to six thread colours`);
              assert.deepEqual(sent, Array.from(new Set(threads)), `${label}: the design's thread colours`);
            } else {
              assert.equal(options, undefined, `${label}: a print needs no item options`);
            }
            if ("id" in file) {
              // Art that lives only in the owner's Printful file library, sent by its id at its own size.
              const library = product.printful?.libraryFile;
              assert.ok(library, `${label}: sent a library file the catalog doesn't name`);
              assert.equal(file.id, library.id, `${label}: library file id`);
              assert.deepEqual(file.position, { ...library.position, limit_to_print_area: true }, `${label}: position`);
              continue;
            }
            assert.equal(design.libraryFile, undefined, `${label}: has a library file but was sent a link`);
            const link = new URL(file.url);
            assert.equal(`${link.origin}${link.pathname}`, "https://a-ok.ai/api/printful/print-file", `${label}: link`);
            const path = link.searchParams.get("path") ?? "";
            // A tee's front goes as the 12 x 16 inch copy of the colour's file, with the size that fills Printful's area.
            const tee: ReturnType<typeof teePrint> = product.productType === "T-Shirts" ? teePrint(design.files[color]) : null;
            assert.equal(path, tee ? tee.path : design.files[color], `${label}: print file is the colour's`);
            assert.ok(verifyPrintFilePath(path, link.searchParams.get("sig") ?? "", SETTINGS.printFilesToken!), `${label}: link signature`);
            // So does the sweatshirt's, drawn at that size. The rest go without a position.
            const wholeArea = { area_width: 1800, area_height: 2400, width: 1800, height: 2400, top: 0, left: 0, limit_to_print_area: true };
            assert.deepEqual(file.position, tee || product.productType === "Sweatshirts" ? wholeArea : undefined, `${label}: position`);
            if (back) {
              // A design printed on the back too: that colour's back file, as Printful's "back" placement.
              const backFile = item.files![1];
              assert.equal(backFile.type, "back", `${label}: back placement`);
              assert.ok("url" in backFile, `${label}: back file sent as a link`);
              const backLink = new URL(backFile.url);
              assert.equal(`${backLink.origin}${backLink.pathname}`, "https://a-ok.ai/api/printful/print-file", `${label}: back link`);
              const backPath = backLink.searchParams.get("path") ?? "";
              assert.equal(backPath, back[color], `${label}: back print file is the colour's`);
              assert.deepEqual(backFile.position, wholeArea, `${label}: back position`);
              assert.ok(verifyPrintFilePath(backPath, backLink.searchParams.get("sig") ?? "", SETTINGS.printFilesToken!), `${label}: back link signature`);
            }
          }
        }
      }
    });
  }

  it("leaves every other product or colour on sale to the owner, never half-sent", () => {
    for (const handle of Object.keys(BY_HAND_COLOURS)) {
      const product = automatic.find((p) => p.handle === handle);
      assert.ok(product, `${handle} no longer goes to Printful by itself: move it to BY_HAND, or take it off BY_HAND_COLOURS`);
      const colours = new Set(picks(product).map((p) => p.color));
      for (const color of Object.keys(BY_HAND_COLOURS[handle])) {
        assert.ok(colours.has(color), `${handle} no longer sells ${color}: take it off BY_HAND_COLOURS`);
      }
    }
    for (const product of onSale.filter((p) => !isDigital(p))) {
      const hand = product.handle in BY_HAND ? picks(product) : picks(product).filter((p) => handColour(product, p.color));
      for (const { variant, size, color } of hand) {
        const paid = paidOrder(product, variant.id, size, color, "US");
        if ("error" in paid) continue;
        const plan = planPrintfulOrder(paid.order, SETTINGS);
        assert.equal(plan.kind, "by-hand", `${product.handle} ${color} ${size} would now go by itself: take it off BY_HAND`);
      }
    }
    for (const product of automatic.filter((p) => p.handle in BY_HAND_COLOURS)) {
      for (const { variant, size, color } of picks(product).filter((p) => handColour(product, p.color))) {
        const paid = paidOrder(product, variant.id, size, color, "US");
        if ("error" in paid) assert.fail(`${product.handle} ${color} ${size}: checkout refused it: ${paid.error}`);
        const plan = planPrintfulOrder(paid.order, SETTINGS);
        assert.equal(plan.kind, "by-hand", `${product.handle} ${color} ${size} would now go by itself: take it off BY_HAND_COLOURS`);
      }
    }
  });

  it("names each picked size's Printful variant on an order of a product moved to a fair-made blank", () => {
    // The 2034 Prophecy hoodie (Gildan 18500) and Hallucinated Keystrokes tee (Bella + Canvas 3001), since
    // 14 December 2026. The order, and so Printful's order or the owner's order email, names the size picked;
    // a colour waits for the owner only for want of a linked print file (BY_HAND_COLOURS). An older cart
    // holds the colour's first variant (now size S) with the size beside it: that must name the picked size too.
    for (const handle of ["1984-ape", "a-ok-the-typewriter"]) {
      const product = onSale.find((p) => p.handle === handle)!;
      const all = picks(product);
      for (const { variant, size, color } of all) {
        const oldId = all.find((p) => p.color === color && p.size === "S")!.variant.id;
        for (const sentId of Array.from(new Set([variant.id, oldId]))) {
          const paid = paidOrder(product, sentId, size, color, "US");
          if ("error" in paid) assert.fail(`${handle} ${color} ${size}: checkout refused it: ${paid.error}`);
          assert.equal(paid.unitCents, Math.round(Number(variant.price.amount) * 100), `${handle} ${color} ${size}: price`);
          const [item] = paid.order.items;
          assert.equal(item.sku, variant.sku, `${handle} ${color} ${size}: the order names the picked size's Printful variant`);
          assert.match(item.sku, /^printful-\d+$/);
          const plan = planPrintfulOrder(paid.order, SETTINGS);
          assert.equal(plan.kind, handColour(product, color) ? "by-hand" : "order", `${handle} ${color} ${size}`);
          if (plan.kind === "by-hand") assert.match(plan.reasons.join(" "), new RegExp(`no print file on record for ${color}`), `${handle} ${color} ${size}`);
          if (plan.kind === "order") assert.equal(`printful-${plan.request.items[0].variant_id}`, variant.sku, `${handle} ${color} ${size}`);
        }
      }
    }
  });
});

const printFilesDir = process.env.PRINT_FILES_DIR?.trim();

describe("print files the automatic orders point at", { skip: printFilesDir ? false : "set PRINT_FILES_DIR to a checkout of the print-files archive on main" }, () => {
  // Each file once, with every product type it is printed on.
  const files = new Map<string, Set<string>>();
  for (const product of automatic) {
    for (const path of Object.values(product.printful?.files ?? {})) {
      if (!files.has(path)) files.set(path, new Set());
      files.get(path)!.add(product.productType);
    }
  }

  // Back print files, for designs printed on the back too.
  const backFiles = new Map<string, Set<string>>();
  for (const product of automatic) {
    for (const path of Object.values(product.printful?.backFiles ?? {})) {
      if (!backFiles.has(path)) backFiles.set(path, new Set());
      backFiles.get(path)!.add(product.productType);
    }
  }

  it("knows the print area of every product type sent", () => {
    for (const types of Array.from(files.values())) {
      for (const type of Array.from(types)) assert.ok(PRINT_AREAS[type], `no print area on record for ${type}`);
    }
    for (const types of Array.from(backFiles.values())) {
      for (const type of Array.from(types)) assert.ok(BACK_PRINT_AREAS[type], `no back print area on record for ${type}`);
    }
  });

  // The archive's own record of each product: the Printful ids and art the design tool sold it with.
  let records: ReturnType<typeof readProductRecords> | undefined;
  const productRecords = () => (records ??= readProductRecords(printFilesDir!));

  for (const product of automatic) {
    it(`${product.handle}: Printful ids and print files match the archive's record`, () => {
      const problems = compareWithRecord(sentProduct(product), productRecords());
      assert.deepEqual(problems, [], problems.join("\n"));
    });
  }

  /** A file sent with the size of the whole 12 x 16 inch area has its shape, or Printful would stretch or refuse it. */
  const assertFillsArea = ({ facts }: ReturnType<typeof checkPrintFile>, path: string) =>
    assert.deepEqual([facts.width, facts.height], [3600, 4800], `${path} isn't 12 x 16 inches at 300 pixels an inch`);

  for (const [path, types] of Array.from(files.entries())) {
    for (const type of Array.from(types)) {
      it(`${path} prints on ${type}`, () => {
        assert.ok(existsSync(join(printFilesDir!, path)), `${path} is not in the archive`);
        // A tee is printed from its 12 x 16 inch copy (npm run check:tee-files compares the two, pixel by pixel).
        const sent = type === "T-Shirts" ? teePrint(path)?.path : path;
        assert.ok(sent, `${path} has no 12 x 16 inch copy: npm run tee-files`);
        const full = join(printFilesDir!, sent);
        assert.ok(existsSync(full), `${sent} is not in the archive`);
        const report = checkPrintFile(full, type);
        assert.deepEqual(report.problems, [], `${sent}: ${report.problems.join("; ")}`);
        if (type === "Sweatshirts") assertFillsArea(report, path);
        if (type !== "T-Shirts") return;
        assert.ok(Math.abs((report.facts.dpi ?? 0) - report.facts.width / 12) <= 1, `${sent} doesn't say it is 12 inches wide`);
        // Printful's product page gives a smaller area for XS to M, 11.5 x 13.8 inches: the art keeps inside it.
        const [left, , right, bottom] = report.artEdges!.map((pixels) => (pixels * 12) / report.facts.width);
        assert.ok(left >= 0.25 && right <= 11.75 && bottom <= 13.8, `${sent}: art from ${left} to ${right} in across, ending ${bottom} in down`);
      });
    }
  }

  for (const [path, types] of Array.from(backFiles.entries())) {
    for (const type of Array.from(types)) {
      it(`${path} prints on the back of ${type}`, () => {
        const full = join(printFilesDir!, path);
        assert.ok(existsSync(full), `${path} is not in the archive`);
        const report = checkPrintFile(full, type, "back");
        assert.deepEqual(report.problems, [], `${path}: ${report.problems.join("; ")}`);
        assertFillsArea(report, path);
      });
    }
  }
});
