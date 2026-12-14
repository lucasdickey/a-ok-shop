import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { findCatalogVariant } from "../app/lib/catalog";
import {
  itemPrintFiles,
  ownerAlertEmail,
  printFilePage,
  printfulGaveUpEmail,
  printfulRecoveredEmail,
  type Order,
  type OrderItem,
} from "../app/lib/paid-orders";
import type { FulfilmentResult } from "../app/lib/printful";

/*
 * The owner's paid-order email names, for each item to be placed with Printful by hand, the print file
 * in the archive's main branch and the print area it goes on, so a hand order never uses an old copy.
 */

const TEE = "gid://a-ok/ProductVariant/47200000000321"; // A-OK Drift Tee, Red / L
const HOODIE = "gid://a-ok/ProductVariant/47200000000429"; // A-OK Drift Hoodie, Red / L
const FUZZY = "gid://a-ok/ProductVariant/47200000000149"; // A-OK Fuzzy Spectrum Sweatshirt, Khaki / L: no file
const CAP = "gid://a-ok/ProductVariant/47200000003000"; // A-OK Cap, Ivory: embroidery
const BABY_APE = "gid://a-ok/ProductVariant/47200000000016"; // Baby Ape, White / L: Printful library file
const STICKER = "gid://a-ok/ProductVariant/47102065999999"; // digital

const TEE_FILE = "merch/2026-10-14-face-5/a-ok-drift-tee-print.png";
const HOODIE_FILE = "merch/2026-10-14-face2-4/a-ok-drift-hoodie-print.png";
const HOODIE_BACK = "merch/2026-10-14-face2-4/a-ok-drift-hoodie-back-print.png";

function line(variantId: string, name: string, color: string, size: string, sku = ""): OrderItem {
  return { name, quantity: 1, size, color, variantId, sku, amountTotal: 4500 };
}

const teeLine = line(TEE, "A-OK Drift Tee - Red / L", "Red", "L", "printful-4143");
const hoodieLine = line(HOODIE, "A-OK Drift Hoodie - Red / L", "Red", "L", "printful-5540");
const fuzzyLine = line(FUZZY, "A-OK Fuzzy Spectrum Sweatshirt - Khaki / L", "Khaki", "L");

/** The catalog's Drift Hoodie, printed on the back too: as the Ape-ocalypse Drip hoodie is once its record has back files. */
function withBackPrint(backFiles: Record<string, string>): typeof findCatalogVariant {
  return (variantId) => {
    const found = findCatalogVariant(variantId);
    if (!found || !found.product.printful) return found;
    return { ...found, product: { ...found.product, printful: { ...found.product.printful, backFiles } } };
  };
}

function order(items: OrderItem[]): Order {
  return {
    sessionId: "cs_live_print_files",
    paymentIntentId: "pi_print_files",
    source: "a-ok-shop-catalog",
    createdAt: new Date("2026-12-14T18:00:00Z"),
    customerName: "Ada Buyer",
    customerEmail: "ada@example.com",
    customerPhone: "",
    shippingName: "Ada Buyer",
    shippingAddress: { line1: "1 Main St", line2: null, city: "Portland", state: "OR", postal_code: "97201", country: "US" },
    items,
    amountSubtotal: 13500,
    amountShipping: 0,
    amountTax: 0,
    amountTotal: 13500,
    livemode: true,
  };
}

const retryUntil = new Date("2026-12-16T18:00:00Z");
const now = new Date("2026-12-14T18:05:00Z");
const off: FulfilmentResult = { status: "off", reason: "PRINTFUL_API_TOKEN isn't set" };
const draft: FulfilmentResult = { status: "sent", externalId: "pi_print_files", printfulId: 123, printfulStatus: "draft", alreadyThere: false };

// Made-up secrets, set as the live shop has them, so a test fails if either ever reaches an email.
const SECRETS = { PRINT_FILES_GITHUB_TOKEN: "ghp_madeUpPrintFilesToken123", PRINTFUL_API_TOKEN: "madeUpPrintfulToken456" };
Object.assign(process.env, SECRETS);

/** Nothing that could fetch a file without the owner's sign-in: the shop's signed link, its signature or a token. */
function assertNoSecrets(email: { text: string; html: string }) {
  for (const body of [email.text, email.html]) {
    assert.ok(!body.includes("/api/printful/print-file"), "the shop's signed print-file link is in the email");
    assert.ok(!/[?&]sig=/.test(body), "a signature is in the email");
    for (const secret of Object.values(SECRETS)) assert.ok(!body.includes(secret), "a token is in the email");
  }
}

describe("each item's print file and print area", () => {
  it("a tee: its front print file in the archive, for its colour", () => {
    const { heading, lines } = itemPrintFiles(teeLine);
    assert.equal(heading, "1 × A-OK Drift Tee · Red · L");
    assert.deepEqual(lines, [{ area: "Front print", path: TEE_FILE }]);
  });

  it("a hoodie printed on the back: both areas, each with its own file", () => {
    const { heading, lines } = itemPrintFiles(hoodieLine, withBackPrint({ Red: HOODIE_BACK }));
    assert.equal(heading, "1 × A-OK Drift Hoodie · Red · L");
    assert.deepEqual(lines, [
      { area: "Front print", path: HOODIE_FILE },
      { area: "Back print", path: HOODIE_BACK },
    ]);
  });

  it("a back print with no file for this colour says so, rather than naming another colour's", () => {
    const { lines } = itemPrintFiles(hoodieLine, withBackPrint({ Navy: HOODIE_BACK }));
    assert.equal(lines[1].area, "Back print");
    assert.equal(lines[1].path, undefined);
    assert.match(lines[1].note ?? "", /^No print file on record for Red\. Don't use an old copy/);
  });

  it("a product made by hand from the owner's own art: no file named, said plainly", () => {
    const { heading, lines } = itemPrintFiles(fuzzyLine);
    assert.equal(heading, "1 × A-OK Fuzzy Spectrum Sweatshirt · Khaki · L");
    assert.equal(lines.length, 1);
    assert.equal(lines[0].area, "Print file");
    assert.equal(lines[0].path, undefined);
    assert.match(lines[0].note ?? "", /no checked print file on record for this product/);
    assert.match(lines[0].note ?? "", /make it from your own original art/);
  });

  it("a cap: its embroidery file and Printful's thread colours", () => {
    const { lines } = itemPrintFiles(line(CAP, "A-OK Cap - Ivory", "Ivory", "", "printful-53146"));
    assert.deepEqual(lines[0], { area: "Front embroidery", path: "merch/2026-12-09-cap/a-ok-cap-front-embroidery.png" });
    assert.equal(lines[1].area, "Thread colours");
    assert.match(lines[1].note ?? "", /^#CC3333 .*flat embroidery/);
  });

  it("art kept only in Printful's file library: its file number, size and place", () => {
    const { lines } = itemPrintFiles(line(BABY_APE, "Baby Ape - White / L", "White", "L", "printful-4013"));
    assert.equal(lines.length, 1);
    assert.equal(lines[0].area, "Front print");
    assert.equal(
      lines[0].note,
      "File 1099781453 in your Printful file library, the only copy of this art on record. 7.24 in × 9.65 in, 1 in below the top of the 12 in × 16 in print area and 2.38 in from its left edge."
    );
  });

  it("a digital item: nothing to print", () => {
    const { lines } = itemPrintFiles(line(STICKER, "A-OK Machine-Payable Sticker", "", ""));
    assert.deepEqual(lines, [{ area: "Print file", note: "None: nothing to print for this item." }]);
  });

  it("an item no longer in the catalog: no file, said plainly", () => {
    const { heading, lines } = itemPrintFiles(line("gid://a-ok/ProductVariant/1", "Old Tee - Black / L", "Black", "L"));
    assert.equal(heading, "1 × Old Tee - Black / L · Black · L");
    assert.equal(lines[0].path, undefined);
    assert.match(lines[0].note ?? "", /no print file on record for it/);
  });

  it("the monthly deal: the Day 2 Monkey hoodie's front file, as its automatic order sends", () => {
    const file = "merch/legacy-same-vibes-but-more/same-vibes-but-more-print.png";
    for (const color of ["Black", "Navy", "Heather Grey"]) {
      const { heading, lines } = itemPrintFiles(line(`monthly-deal-2025-01-L-${color}`, `A-OK Day 2 Monkey Hoodie - ${color} / L`, color, "L"));
      assert.equal(heading, `1 × A-OK Day 2 Monkey Hoodie · ${color} · L`);
      assert.deepEqual(lines, [{ area: "Front print", path: file }]);
    }
    const odd = itemPrintFiles(line("monthly-deal-2025-01-L-Purple", "A-OK Day 2 Monkey Hoodie - Purple / L", "Purple", "L"));
    assert.equal(odd.lines[0].path, undefined);
    assert.match(odd.lines[0].note ?? "", /No print file on record for Purple/);
  });

  it("links a file to its page on the archive's main branch, never a signed link", () => {
    assert.equal(printFilePage(TEE_FILE, {}), `https://github.com/lucasdickey/a-ok-print-files/blob/main/${TEE_FILE}`);
    assert.equal(printFilePage(TEE_FILE, { PRINT_FILES_REPO: "owner/archive" }), `https://github.com/owner/archive/blob/main/${TEE_FILE}`);
    assert.equal(printFilePage(TEE_FILE, { PRINT_FILES_REPO: "https://evil.example/x" }), printFilePage(TEE_FILE, {}));
  });
});

describe("the owner's email names every hand-placed item's print file", () => {
  const threeItems = order([teeLine, hoodieLine, fuzzyLine]);

  it("Printful off: one block per item, with product, colour, size, print area and file", () => {
    const email = ownerAlertEmail(threeItems, off, retryUntil, now);
    assert.ok(email.text.includes("PRINT FILES\nUse the file named for each item, from the print-files archive's main branch"));
    assert.ok(email.text.includes(`- 1 × A-OK Drift Tee · Red · L\n    Front print: ${TEE_FILE}\n      ${printFilePage(TEE_FILE)}`));
    assert.ok(email.text.includes(`- 1 × A-OK Drift Hoodie · Red · L\n    Front print: ${HOODIE_FILE}`));
    assert.ok(email.text.includes("- 1 × A-OK Fuzzy Spectrum Sweatshirt · Khaki · L\n    Print file: The shop has no checked print file"));
    // The section comes before the buyer's details, right under what to do.
    assert.ok(email.text.indexOf("PRINT FILES") < email.text.indexOf("SHIP TO"));
    assert.ok(email.html.includes(`<a href="${printFilePage(TEE_FILE)}">${TEE_FILE}</a>`));
    assert.ok(email.html.includes("<strong>1 × A-OK Fuzzy Spectrum Sweatshirt · Khaki · L</strong><br/>Print file: The shop has no checked print file"));
    assertNoSecrets(email);
  });

  it("a line Printful can't take: the whole order is placed by hand, so every line gets its files", () => {
    const byHand: FulfilmentResult = { status: "by-hand", reasons: ["A-OK Fuzzy Spectrum Sweatshirt: has no Printful variant in the catalog"] };
    const email = ownerAlertEmail(threeItems, byHand, retryUntil, now);
    for (const path of [TEE_FILE, HOODIE_FILE]) assert.ok(email.text.includes(printFilePage(path)), path);
    assertNoSecrets(email);
  });

  it("a failure the shop has stopped retrying: the files; one it is still retrying: none yet", () => {
    const failed = (retry: boolean): FulfilmentResult => ({ status: "failed", externalId: "pi_print_files", reason: "Printful POST /orders: 400 bad", retry });
    assert.ok(ownerAlertEmail(threeItems, failed(false), retryUntil, now).text.includes("PRINT FILES"));
    assert.ok(!ownerAlertEmail(threeItems, failed(true), retryUntil, now).text.includes("PRINT FILES"));
    const gaveUp = printfulGaveUpEmail(threeItems, failed(true), retryUntil);
    assert.ok(gaveUp.text.includes(printFilePage(TEE_FILE)));
    assertNoSecrets(gaveUp);
  });

  it("the give-up email after a hand-off names the files too", () => {
    const email = printfulGaveUpEmail(threeItems, off, retryUntil);
    assert.ok(email.text.includes(printFilePage(HOODIE_FILE)));
  });

  it("a Printful draft: one short line per item, as the files are already in it", () => {
    const email = ownerAlertEmail(threeItems, draft, retryUntil, now);
    assert.ok(email.text.includes("PRINT FILES\nPrintful's order already holds each item's print file"));
    assert.ok(email.text.includes(`- 1 × A-OK Drift Tee · Red · L: front print ${TEE_FILE}`));
    assert.ok(!email.text.includes(printFilePage(TEE_FILE)), "a draft needs no links");
    assert.ok(printfulRecoveredEmail(threeItems, draft, retryUntil).text.includes(`front print ${HOODIE_FILE}`));
    assertNoSecrets(email);
  });

  it("an order Printful confirmed: nothing to place, so no print files", () => {
    const confirmed: FulfilmentResult = { ...draft, printfulStatus: "pending" } as FulfilmentResult;
    const email = ownerAlertEmail(threeItems, confirmed, retryUntil, now);
    assert.ok(!email.text.includes("PRINT FILES"));
    assert.ok(!email.html.includes("Print files"));
  });

  it("names the Ape-ocalypse Drip hoodie's back print once its catalog record has one", (t) => {
    const drip = findCatalogVariant("gid://a-ok/ProductVariant/46793011691739");
    const backFiles = drip?.product.printful?.backFiles;
    if (!drip || !backFiles) return t.skip("the Drip hoodie's print files aren't in the catalog on this branch");
    const color = drip.variant.selectedOptions.find((o) => o.name === "Color")?.value ?? "";
    const size = drip.variant.selectedOptions.find((o) => o.name === "Size")?.value ?? "";
    const email = ownerAlertEmail(order([line(drip.variant.id, drip.product.title, color, size)]), off, retryUntil, now);
    if (backFiles[color]) assert.ok(email.text.includes(`Back print: ${backFiles[color]}`));
    else assert.ok(email.text.includes(`Back print: No print file on record for ${color}`));
  });
});
