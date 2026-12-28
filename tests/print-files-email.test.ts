import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findCatalogVariant, getAllProducts, getProductByHandle } from "../app/lib/catalog";
import { printFilePage, type ArchiveKeyCheck } from "../app/lib/archive-file";
import {
  itemPrintFiles,
  ownerAlertEmail,
  printfulGaveUpEmail,
  printfulRecoveredEmail,
  unsizedPrints,
  type Order,
  type OrderItem,
} from "../app/lib/paid-orders";
import type { FulfilmentResult } from "../app/lib/printful";
import { giveNewPrintFile } from "./support/new-print-file";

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

const TEE_FILE = "merch/tees-12x16/a-ok-drift-tee-print-12x16.png"; // the copy its automatic order sends (app/lib/tee-print.ts)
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
    assert.deepEqual(lines, [{ area: "Front print", path: TEE_FILE, size: "steps" }]);
  });

  it("a hoodie printed on the back: both areas, each with its own file", () => {
    const { heading, lines } = itemPrintFiles(hoodieLine, withBackPrint({ Red: HOODIE_BACK }));
    assert.equal(heading, "1 × A-OK Drift Hoodie · Red · L");
    assert.deepEqual(lines, [
      { area: "Front print", path: HOODIE_FILE, size: "steps" },
      { area: "Back print", path: HOODIE_BACK, size: "unknown" },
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
    const { byHand, ...rest } = lines[0];
    assert.deepEqual(rest, { area: "Front embroidery", path: "merch/2026-12-09-cap/a-ok-cap-front-embroidery.png" });
    assert.match(byHand ?? "", /5\.5 in wide, in the middle [^]*without stretching it\. The lettering is then 2\.81 in wide and 0\.95 in tall/);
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
      assert.deepEqual(lines, [{ area: "Front print", path: file, size: "steps" }]);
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

  it("Baby Ape beside a tee and a cap: the words on size are true for the one with a size to set, and for the others", () => {
    const babyApe = line(BABY_APE, "Baby Ape - White / L", "White", "L", "printful-4013");
    const cap = line(CAP, "A-OK Cap - Ivory", "Ivory", "", "printful-53146");
    const email = ownerAlertEmail(order([babyApe, teeLine, cap]), off, retryUntil, now);
    // Baby Ape's only file is in Printful's library, and prints 7.24 in wide on a 12 in area.
    assert.match(email.text, /Front print: File 1099781453 in your Printful file library, .* 7\.24 in × 9\.65 in/);
    for (const body of [email.text, email.html.replaceAll("&#39;", "'")]) {
      assert.ok(body.includes("or in Printful's file library, unless the item's line says its file is there."));
      assert.ok(body.includes("Where a line gives a size, set the file to that size and place."));
      assert.ok(body.includes("IF YOU PLACE A FRONT PICTURE YOURSELF, and its line gives no size, in Printful's design tool:"));
    }
    // The others name a file and no size.
    const files = [teeLine, cap].flatMap((item) => itemPrintFiles(item).lines).filter((l) => l.path);
    assert.equal(files.length, 2);
    for (const file of files) assert.equal(file.note, undefined);
  });

  it("wherever a file is named, says how large to set it, by size, and that nobody has measured a print", () => {
    const wrong: FulfilmentResult = { ...draft, check: { kind: "owner", reasons: ["the address differs from the buyer's (street)"] } } as FulfilmentResult;
    for (const result of [off, draft, wrong]) {
      const email = ownerAlertEmail(threeItems, result, retryUntil, now);
      for (const body of [email.text, email.html.replaceAll("&#39;", "'")]) {
        assert.match(body, /Make it as large as the box allows without cropping or stretching it, in the middle, with the file's top edge at the top of the box/);
        assert.match(body, /Hoodie, or tee in XS, S or M: leave it like that\.(\n- |<\/li><li>)Tee in L, XL or 2XL: read the height the tool shows\. About 18: type width 12 and height 16\. About 16: leave it\. Anything else: don't confirm the order yet\./);
        assert.match(body, /not proven: no print has been measured/);
        assert.doesNotMatch(body, /fills its whole print area/);
      }
    }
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

  it("a Printful draft: one short line per item, as the shop gave Printful the files", () => {
    const email = ownerAlertEmail(threeItems, draft, retryUntil, now);
    assert.ok(email.text.includes("PRINT FILES\nThe shop gave Printful these print files. If one is missing from the order"));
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

describe("a draft the shop looked at and didn't confirm", () => {
  it("the order email gives every reason, and never reads as one to simply confirm", () => {
    const reasons = ["the address differs from the buyer's (street)", "Printful's cost is $99.00, more than the $36.00 the buyer paid before sales tax"];
    const email = ownerAlertEmail(order([teeLine]), { ...draft, check: { kind: "owner", reasons } }, retryUntil, now);
    assert.match(email.subject, /Printful draft #123 needs a look/);
    for (const reason of reasons) assert.ok(email.text.includes(`- ${reason}`), reason);
    assert.match(email.text, /Settle that before you confirm it in Printful\. The shop won't confirm it/);
    assert.doesNotMatch(email.text, /to confirm —|Confirm it in Printful to have it made/);
  });

  it("with nothing wrong now, the order email says to look it over and confirm it, and names nothing to settle", () => {
    const nothingWrong: FulfilmentResult = { ...draft, alreadyThere: true, check: { kind: "owner", reasons: [] } } as FulfilmentResult;
    const NOW_FINE = "The shop was interrupted while checking or confirming this order, or something was wrong with it before. It finds nothing wrong now, so look it over and confirm it yourself.";
    const email = ownerAlertEmail(order([teeLine]), nothingWrong, retryUntil, now);
    assert.match(email.subject, /Printful draft #123 needs a look/);
    assert.ok(email.text.includes(`is waiting as a draft. It was made by an earlier attempt.\n${NOW_FINE}\nPrintful doesn't charge for it or make it until you do.`), email.text);
    const keyRefused = ownerAlertEmail(order([teeLine]), nothingWrong, retryUntil, now, { kind: "refused", status: 404 });
    assert.ok(keyRefused.text.includes(NOW_FINE), keyRefused.text);
    assert.doesNotMatch(keyRefused.text, /needs its print files|put in each item's/, "the shop saw the pictures in the draft");
    for (const { text } of [email, keyRefused]) assert.doesNotMatch(text, /because:|Settle that|The shop won't confirm it/);
  });

  it("one Printful calls failed after the shop's try to confirm it: the email has Printful's reason", () => {
    const check = { kind: "confirmed", costCents: 1787, paidCents: 3600, refusal: "Printful refused to confirm it: no payment method" } as const;
    const { text } = ownerAlertEmail(order([teeLine]), { ...draft, printfulStatus: "failed", check }, retryUntil, now);
    assert.match(text, /has the status "failed"\. Open it in Printful and do what it asks\.\nWhen the shop tried to confirm it: Printful refused to confirm it: no payment method\n/);
  });

  it("says to check the payment first when Stripe didn't answer, wherever the owner is to confirm the order", () => {
    const FIRST = /CHECK THE PAYMENT FIRST: Stripe didn't answer when the shop last asked whether it had been refunded or disputed\./;
    const sent = (more: object) => ({ ...draft, paymentUnread: true, ...more }) as FulfilmentResult;
    const refused = { kind: "refused", status: 404 } as const;
    for (const [result, key] of [
      [sent({}), undefined],
      [sent({}), refused],
      [sent({ check: { kind: "owner", reasons: [] } }), undefined],
      [sent({ check: { kind: "owner", reasons: ["the address differs"] } }), undefined],
      [sent({ printfulStatus: "failed" }), undefined],
    ] as const) {
      assert.match(ownerAlertEmail(order([teeLine]), result, retryUntil, now, key).text, FIRST);
      assert.match(printfulRecoveredEmail(order([teeLine]), result, retryUntil, key).text, FIRST);
      assert.doesNotMatch(ownerAlertEmail(order([teeLine]), { ...result, paymentUnread: undefined } as FulfilmentResult, retryUntil, now, key).text, FIRST);
    }
    for (const printfulStatus of ["pending", "fulfilled", "canceled"]) {
      assert.doesNotMatch(ownerAlertEmail(order([teeLine]), sent({ printfulStatus }), retryUntil, now).text, FIRST, printfulStatus);
    }
  });

  it("the order email says when the shop looks again", () => {
    const email = ownerAlertEmail(order([teeLine]), { ...draft, check: { kind: "later", why: "Printful is still processing its pictures" } }, retryUntil, now);
    assert.match(email.subject, /Printful draft #123, the shop looks again/);
    assert.match(email.text, /Printful is still processing its pictures[^]*The shop looks again once a day/);
    assert.match(email.text, /look it over, with its pictures and its payment in Stripe, and confirm it yourself/);
    assert.doesNotMatch(email.text, /Confirm it in Printful to have it made/);
  });
});

const cap = line(CAP, "A-OK Cap - Ivory", "Ivory", "", "printful-53146");
const catalogLine = (handle: string) => {
  const { title, variants } = getProductByHandle(handle, { includeArchived: true })!;
  const { node } = variants.edges[0];
  const option = (name: string) => (node.selectedOptions ?? []).find((o) => o.name.toLowerCase() === name)?.value ?? "";
  return line(node.id, title, option("color"), option("size"), node.sku ?? "");
};
const blueprint = catalogLine("a-ok-blueprint-sweatshirt");
const drip = catalogLine("ape-ocalypse-drip-dress-for-the-unknown");

describe("a print whose size isn't on record: the owner is told not to confirm the order yet", () => {
  let restore: Array<() => void>;
  before(() => (restore = ["a-ok-cap", "a-ok-blueprint-sweatshirt", "ape-ocalypse-drip-dress-for-the-unknown"].map(giveNewPrintFile)));
  after(() => restore.forEach((putBack) => putBack()));
  const allOver = catalogLine("a-ok-caps-lock-tee");
  const DONT = /DON'T CONFIRM THIS ORDER YET: how large to print this isn't worked out: ([^\n]*)\. Printful would make it/;
  /** Words that ask for a confirm, in any of the shop's emails about an order. */
  const ASKS = /(?:then|and|To have it made sooner, look it over and) confirm (?:it|the order)|to confirm —/i;
  const held = (kind: "disputed" | "part-refunded", printful: unknown) =>
    ({ status: "held", problem: kind === "disputed" ? { kind } : { kind, refundedCents: 500, paidCents: 3600 }, externalId: "pi_print_files", printful }) as FulfilmentResult;
  const at = (more: object) => ({ ...draft, ...more }) as FulfilmentResult;
  const waiting: FulfilmentResult[] = [
    draft,
    at({ printfulStatus: "failed" }),
    at({ check: { kind: "owner", reasons: [] } }),
    at({ check: { kind: "owner", reasons: ["it is embroidered, and the shop can't judge stitching"] } }),
    held("disputed", { id: 123, external_id: "pi_print_files", status: "draft" }),
    held("part-refunded", "none"),
    off,
    { status: "by-hand", reasons: ["no thread colours"] },
    { status: "failed", externalId: "pi_print_files", reason: "400 bad", retry: false },
  ];
  const keys: Array<ArchiveKeyCheck | undefined> = [undefined, { kind: "refused", status: 404 }, { kind: "no-answer", why: 503 }];

  it("each such item alone or beside a tee, whatever became of the order: said first, by name, and beside the item", () => {
    for (const [item, name] of [
      [cap, "1 × A-OK Cap · Ivory (front embroidery)"],
      [blueprint, "Blueprint Sweatshirt · Team Royal · "],
      [drip, " (back print)"],
      [allOver, " (all-over print)"],
      [fuzzyLine, "1 × A-OK Fuzzy Spectrum Sweatshirt · Khaki · L (print file)"],
    ] as const) {
      for (const items of [[item], [teeLine, item]]) {
        for (const result of waiting) {
          for (const key of keys) {
            const about = `${name}, ${items.length}, ${JSON.stringify(result)}, ${key?.kind}`;
            const emails = [ownerAlertEmail(order(items), result, retryUntil, now, key)];
            if (result.status === "sent") emails.push(printfulRecoveredEmail(order(items), result, retryUntil, key));
            else emails.push(printfulGaveUpEmail(order(items), result, retryUntil, key));
            for (const { subject, text, html } of emails) {
              const body = text.split("\n");
              const first = body.findIndex((words) => DONT.test(words));
              assert.ok(first === body.indexOf("PRINTFUL") + 1 && first > 0, `${about}\n${text}`);
              assert.ok(DONT.exec(text)![1].includes(name), about);
              assert.equal(text.includes(", its other items too,"), items.length > 1, about);
              assert.match(text, /SIZE NOT WORKED OUT YET, so don't confirm the order/, about);
              assert.doesNotMatch(`${subject}\n${text}`, ASKS, about);
              assert.match(html.replaceAll("&#39;", "'"), DONT, about);
              assert.match(html.replaceAll("&#39;", "'"), /SIZE NOT WORKED OUT YET, so don't confirm the order/, about);
              assert.equal(text.includes("IF YOU PLACE A FRONT PICTURE YOURSELF"), items.length > 1 || item === drip, about);
            }
            if (!emails[0].subject.includes("[")) assert.match(emails[0].subject, /, don't confirm it yet — /, about);
          }
        }
      }
    }
  });

  it("only that print is marked, not the front of the hoodie or the tee beside it", () => {
    for (const result of [draft, off]) {
      const { text } = ownerAlertEmail(order([teeLine, drip]), result, retryUntil, now);
      assert.equal(text.split("SIZE NOT WORKED OUT YET").length, 2);
      assert.match(text, /new-print\.png(\n\s+https:[^\n]*\n\s+| \()SIZE NOT WORKED OUT YET/);
    }
  });

  it("a draft the shop looks at again itself: only not to confirm it by hand", () => {
    const { text } = ownerAlertEmail(order([drip]), at({ check: { kind: "later", why: "Printful is still processing its pictures" } }), retryUntil, now);
    assert.match(text, /confirms it if everything is right[^]*still a draft in two days, don't confirm it yourself yet/);
    assert.doesNotMatch(text, ASKS);
  });

  it("nothing of it once there is nothing to confirm", () => {
    for (const result of [
      ...["pending", "inprocess", "fulfilled", "canceled"].map((printfulStatus) => at({ printfulStatus })),
      { status: "held", problem: { kind: "refunded" }, externalId: "pi_print_files", printful: { id: 123, external_id: "pi_print_files", status: "draft" } } as FulfilmentResult,
      { status: "failed", externalId: "pi_print_files", reason: "503", retry: true } as FulfilmentResult,
    ]) {
      const { subject, text } = ownerAlertEmail(order([cap]), result, retryUntil, now);
      assert.doesNotMatch(`${subject}\n${text}`, /don't confirm (?:it|this)/i, JSON.stringify(result));
    }
  });

  it("an embroidery whose size isn't on record: only that, and nothing yet of looking at the stitching", () => {
    assert.doesNotMatch(ownerAlertEmail(order([cap]), draft, retryUntil, now).text, /LOOK AT THE EMBROIDERY/);
  });

  it("nor for a tee, a hoodie's front, the monthly deal, Baby Ape or a download", () => {
    const deal = line("monthly-deal-2025-01-L-Navy", "A-OK Day 2 Monkey Hoodie - Navy / L", "Navy", "L");
    const babyApe = line(BABY_APE, "Baby Ape - White / L", "White", "L", "printful-4013");
    assert.equal(unsizedPrints(order([catalogLine("a-ok-paperclip-maximizer-hoodie")])).length, 1, "but a hoodie printed all over");
    const items = [teeLine, hoodieLine, deal, babyApe, line(STICKER, "A-OK Machine-Payable Sticker", "", "")];
    assert.deepEqual(unsizedPrints(order(items)), []);
    for (const result of waiting) {
      assert.doesNotMatch(ownerAlertEmail(order(items), result, retryUntil, now).text, /DON'T CONFIRM THIS|SIZE NOT WORKED OUT/);
    }
  });

  it("every tee and hoodie on sale with a front file has steps for its size", () => {
    const fronts = getAllProducts()
      .map(({ handle }) => findCatalogVariant(getProductByHandle(handle)!.variants.edges[0].node.id)!.product)
      .filter(({ productType, printful }) => printful?.placement === "front" && !printful.libraryFile && ["T-Shirts", "Hoodies"].includes(productType));
    assert.ok(fronts.length > 40);
    for (const { handle } of fronts) assert.equal(itemPrintFiles(catalogLine(handle)).lines[0].size, "steps", handle);
  });
});

describe("the sweatshirt, the hoodie's back and the cap have their sizes on record", () => {
  const FILL = "Make the whole file fill the print area, all four edges on its edges: 12 × 16 in.";
  const SIZES = [
    [blueprint, `${FILL} The drawing then prints about 9.6 in wide and 11.8 in tall. Not measured on a real print yet.`],
    [drip, `${FILL} The lettering then prints about 8.9 in wide and 13.9 in tall. Not measured on a real print yet.`],
    [cap, "The lettering is then 2.81 in wide and 0.95 in tall, about half as wide as the area. No cap has been stitched yet."],
  ] as const;
  const LOOK = /^LOOK AT THE EMBROIDERY BEFORE YOU HAVE THIS MADE: 1 × A-OK Cap · Ivory\. The shop can't judge stitching, so it never confirms this order: that is yours to do\. First see in Printful/m;
  const readable = (html: string) => html.replaceAll("&#39;", "'");

  it("nothing on sale has a print without a size", () => {
    const items = getAllProducts().flatMap(({ handle }) =>
      getProductByHandle(handle)!
        .variants.edges.filter(({ node }) => node.availableForSale)
        .map(({ node }) => ({ ...catalogLine(handle), variantId: node.id, color: "" }))
    );
    assert.ok(items.length > 300);
    assert.deepEqual(unsizedPrints(order(items)), []);
  });

  it("each email about such an order gives the size beside the file, and doesn't ask to wait", () => {
    const refused = { kind: "refused", status: 404 } as const;
    for (const [item, size] of SIZES) {
      for (const items of [[item], [teeLine, item]]) {
        for (const [result, key] of [[draft, undefined], [draft, refused], [off, undefined]] as const) {
          const { subject, text, html } = ownerAlertEmail(order(items), result, retryUntil, now, key);
          assert.ok(text.includes(size) && readable(html).includes(size), text);
          assert.doesNotMatch(`${subject}\n${text}`, /don't confirm (?:it|this)|NOT WORKED OUT/i);
          if (result === draft) assert.match(text, /Then confirm the order/);
          assert.equal(LOOK.test(text), item === cap, text);
          assert.equal(readable(html).includes("LOOK AT THE EMBROIDERY"), item === cap);
          if (item === cap && result === draft) assert.ok(text.indexOf("LOOK AT THE EMBROIDERY") < text.indexOf("confirm the order"), "said first");
        }
      }
    }
  });

  it("beside a print without a size, the cap's line waits until that is settled", () => {
    const { text } = ownerAlertEmail(order([cap, fuzzyLine]), draft, retryUntil, now);
    assert.match(text, /DON'T CONFIRM THIS ORDER YET/);
    assert.doesNotMatch(text, LOOK);
  });

  it("the cap's line also comes when the shop looked at the draft, or the payment is disputed, but not once it is being made", () => {
    const owners = { ...draft, check: { kind: "owner", reasons: ["it is embroidered, and the shop can't judge stitching"] } } as FulfilmentResult;
    const held = { status: "held", problem: { kind: "disputed" }, externalId: "pi_print_files", printful: { id: 123, external_id: "pi_print_files", status: "draft" } } as FulfilmentResult;
    for (const result of [owners, held]) {
      const { text } = ownerAlertEmail(order([cap]), result, retryUntil, now);
      assert.match(text, LOOK);
      assert.ok(text.includes(SIZES[2][1]), text);
    }
    assert.doesNotMatch(ownerAlertEmail(order([cap]), { ...draft, printfulStatus: "pending" } as FulfilmentResult, retryUntil, now).text, LOOK);
  });
});

describe("the size comes before the confirming", () => {
  it("in what to do, for a missing picture and for one that may be", () => {
    const refused = ownerAlertEmail(order([teeLine]), draft, retryUntil, now, { kind: "refused", status: 404 }).text;
    const unsure = ownerAlertEmail(order([teeLine]), draft, retryUntil, now, { kind: "no-answer", why: 503 }).text;
    for (const text of [refused, unsure]) assert.match(text, /set its size[^]*?[Tt]hen confirm the order/);
    assert.ok(unsure.indexOf("LOOK FOR THE PICTURES") < unsure.indexOf("Then confirm the order"));
  });
});

describe("Printful has the order but GitHub refused the print-files key: the owner puts the files in", () => {
  const twoItems = order([teeLine, hoodieLine]);
  const refused = { kind: "refused", status: 404 } as const;

  it("a draft: says the files are missing, not filled in, and names every file with its link", () => {
    const email = ownerAlertEmail(twoItems, draft, retryUntil, now, refused);
    assert.match(email.subject, /^New A-OK order: Printful #123 needs its print files — /);
    assert.ok(email.text.includes("Printful can't fetch its print files: GitHub refused the shop's print-files key when the shop sent it."));
    assert.ok(email.text.includes("In Printful, open order #123, put in each item's print file named below, and set its size as below. Then confirm the order."));
    assert.ok(!email.text.includes("with the print file, colour and size filled in"));
    assert.ok(!email.text.includes("The shop gave Printful these print files"));
    for (const path of [TEE_FILE, HOODIE_FILE]) assert.ok(email.text.includes(printFilePage(path)), path);
    assert.ok(email.html.includes(`<a href="${printFilePage(TEE_FILE)}">${TEE_FILE}</a>`));
    // The key's own warning, with how to fix it, still follows.
    assert.match(email.text, /PRINT-FILES KEY REFUSED/);
    assertNoSecrets(email);
  });

  it("an order Printful confirmed: the same, since Printful puts it back as failed", () => {
    const confirmed: FulfilmentResult = { ...draft, printfulStatus: "pending", alreadyThere: true } as FulfilmentResult;
    const email = ownerAlertEmail(twoItems, confirmed, retryUntil, now, refused);
    // One the shop checked had its files: nothing is said of confirming it.
    const checked = { ...confirmed, check: { kind: "confirmed", costCents: 1787, paidCents: 3600 } } as FulfilmentResult;
    assert.match(ownerAlertEmail(twoItems, checked, retryUntil, now, refused).text, /is confirmed \(status: pending\)\. Nothing to do/);
    const wrong = { ...draft, check: { kind: "owner", reasons: ["the address differs from the buyer's (street)"] } } as FulfilmentResult;
    const both = ownerAlertEmail(twoItems, wrong, retryUntil, now, refused).text;
    assert.match(both, /can't fetch its print files[^]*- the address differs from the buyer's \(street\)[^]*Settle that before you confirm it/);
    assert.ok(email.text.includes("Printful order #123 (reference pi_print_files) was made by an earlier attempt"));
    assert.ok(email.text.includes("If Printful shows it as failed, do the same and confirm it again."));
    assert.ok(email.text.includes(printFilePage(HOODIE_FILE)));
  });

  it("an express order keeps the line naming Printful's express rate", () => {
    const express: FulfilmentResult = { ...draft, shippingMethod: "Express (FedEx 2Day)" } as FulfilmentResult;
    const email = ownerAlertEmail(twoItems, express, retryUntil, now, refused);
    assert.match(email.subject, /needs its print files/);
    assert.ok(email.text.includes("refused the shop's print-files key when the shop sent it. It ships by Printful's Express (FedEx 2Day)."));
    assert.ok(email.html.includes("It ships by Printful&#39;s Express (FedEx 2Day)."));
  });

  it("an order Printful marked failed: put the files in and confirm it", () => {
    const failed: FulfilmentResult = { ...draft, printfulStatus: "failed" } as FulfilmentResult;
    const email = ownerAlertEmail(twoItems, failed, retryUntil, now, refused);
    assert.match(email.subject, /Printful #123 needs its print files/);
    assert.ok(email.text.includes(printFilePage(TEE_FILE)));
  });

  it("an order already past the file stage keeps the earlier wording: no advice to put files in", () => {
    for (const printfulStatus of ["inprocess", "partial", "fulfilled", "canceled", "onhold", "archived"]) {
      const past: FulfilmentResult = { ...draft, printfulStatus, alreadyThere: true } as FulfilmentResult;
      const email = ownerAlertEmail(twoItems, past, retryUntil, now, refused);
      const before = ownerAlertEmail(twoItems, past, retryUntil, now);
      assert.equal(email.subject, before.subject, printfulStatus);
      assert.ok(!email.text.includes("needs its print files"), printfulStatus);
      assert.ok(!email.text.includes("put in each item's print file"), printfulStatus);
      // The same email as with a working key, plus the key's own warning.
      assert.equal(email.text.replace(/\nPRINT-FILES KEY REFUSED[^\n]*/, ""), before.text, printfulStatus);
      assert.match(email.text, /PRINT-FILES KEY REFUSED/);
    }
  });

  it("the email when an order reaches Printful on a retry says the same", () => {
    const email = printfulRecoveredEmail(twoItems, draft, retryUntil, refused);
    assert.match(email.subject, /^A-OK order now with Printful: Printful #123 needs its print files — /);
    assert.ok(email.text.includes(printFilePage(TEE_FILE)));
    // The key's warning, as in the first email, so this email alone says what to fix.
    assert.match(email.text, /^PRINT-FILES KEY REFUSED: /m);
    assert.match(email.html, /PRINT-FILES KEY REFUSED: /);
    // Only the archive's own pages become links: an address in Printful's error text stays plain.
    const failed: FulfilmentResult = { status: "failed", externalId: "pi_print_files", reason: "see https://www.printful.com/help", retry: false };
    const gaveUp = printfulGaveUpEmail(twoItems, failed, retryUntil).html;
    assert.ok(gaveUp.includes("see https://www.printful.com/help"));
    assert.ok(!gaveUp.includes('<a href="https://www.printful.com'));
    // With a working key and no download in the order, nothing is added.
    assert.doesNotMatch(printfulRecoveredEmail(twoItems, draft, retryUntil, { kind: "works", ends: "never" }).text, /PRINT-FILES KEY|Download: /);
    assertNoSecrets(email);
  });

  it("art Printful already holds (a library file) needs no key: the usual draft email", () => {
    const babyApe = order([line(BABY_APE, "Baby Ape - White / L", "White", "L", "printful-4013")]);
    const email = ownerAlertEmail(babyApe, draft, retryUntil, now, refused);
    assert.match(email.subject, /Printful draft #123 to confirm/);
    assert.ok(!email.text.includes("needs its print files"));
  });

  it("print files served from PRINTFUL_FILE_BASE_URL need no key: the usual draft email", (t) => {
    process.env.PRINTFUL_FILE_BASE_URL = "https://files.example.com";
    t.after(() => delete process.env.PRINTFUL_FILE_BASE_URL);
    const email = ownerAlertEmail(twoItems, draft, retryUntil, now, refused);
    assert.match(email.subject, /Printful draft #123 to confirm/);
  });

  it("a key that works: the usual draft email, which still asks to see the pictures", () => {
    for (const check of [{ kind: "works", ends: "never" } as const, undefined]) {
      const email = ownerAlertEmail(twoItems, draft, retryUntil, now, check);
      assert.match(email.subject, /Printful draft #123 to confirm/);
      assert.ok(email.text.includes("The shop gave Printful these print files"));
      assert.match(email.text, /with the colour and size filled in\.\nSee that each item shows its picture\. If one doesn't, put in its file and set its size, both as below\. Then confirm the order/);
      assert.doesNotMatch(email.text, /LOOK FOR THE PICTURES/);
    }
  });
});

describe("GitHub gave no clear answer about the print-files key: the owner looks for the pictures", () => {
  const twoItems = order([teeLine, hoodieLine]);
  const LOOK = /LOOK FOR THE PICTURES: GitHub gave no clear answer when the shop checked its print-files key, so a picture may be missing from the order in Printful\. See that each item shows its own\. If one is missing, put in the file named below and set its size as below before the order is made\./;
  const noAnswers: ArchiveKeyCheck[] = [{ kind: "no-answer", why: "timed-out" }, { kind: "no-answer", why: "unreachable" }, { kind: "no-answer", why: 503 }];
  const at = (printfulStatus: string, more: object = {}) => ({ ...draft, printfulStatus, ...more }) as FulfilmentResult;

  it("a draft: never says that they are filled in, and links every file", () => {
    for (const key of noAnswers) {
      for (const email of [ownerAlertEmail(twoItems, draft, retryUntil, now, key), printfulRecoveredEmail(twoItems, draft, retryUntil, key)]) {
        assert.match(email.subject, /Printful draft #123: look for its pictures — /);
        assert.match(email.text, LOOK);
        assert.match(email.html.replaceAll("&#39;", "'"), LOOK);
        assert.doesNotMatch(email.text, /print file[^.]* filled in|The shop gave Printful these print files|PRINT-FILES KEY/);
        for (const path of [TEE_FILE, HOODIE_FILE]) assert.ok(email.text.includes(printFilePage(path)), path);
        assertNoSecrets(email);
      }
    }
  });

  it("the same for one that is wrong, failed, or confirmed but not begun, which is then not one with nothing to do", () => {
    for (const result of [at("draft", { check: { kind: "owner", reasons: ["the address differs"] } }), at("failed"), at("pending", { alreadyThere: true })]) {
      const { text } = ownerAlertEmail(twoItems, result, retryUntil, now, noAnswers[0]);
      assert.match(text, LOOK);
      assert.ok(text.includes(printFilePage(TEE_FILE)));
      assert.doesNotMatch(text, /Nothing to do/);
    }
  });

  it("and for a draft whose payment was disputed or refunded in part, but not one refunded in full", () => {
    const held = (problem: object): FulfilmentResult =>
      ({ status: "held", problem, externalId: "pi_print_files", printful: { id: 123, external_id: "pi_print_files", status: "draft" } }) as FulfilmentResult;
    for (const problem of [{ kind: "disputed" }, { kind: "part-refunded", refundedCents: 500, paidCents: 3600 }]) {
      for (const email of [ownerAlertEmail(twoItems, held(problem), retryUntil, now, noAnswers[0]), printfulGaveUpEmail(twoItems, held(problem), retryUntil, noAnswers[0])]) {
        assert.match(email.text, LOOK);
        assert.ok(email.text.includes(printFilePage(TEE_FILE)));
      }
      const refused = ownerAlertEmail(twoItems, held(problem), retryUntil, now, { kind: "refused", status: 404 }).text;
      assert.match(refused, /LOOK FOR THE PICTURES: GitHub refused the shop's print-files key, so a picture may be missing/);
    }
    assert.doesNotMatch(ownerAlertEmail(twoItems, held({ kind: "refunded" }), retryUntil, now, noAnswers[0]).text, /LOOK FOR/);
  });

  it("not where the shop saw the pictures itself, will look again, or it is past the time for it", () => {
    const seen = [
      at("pending", { check: { kind: "confirmed", costCents: 1787, paidCents: 3600 } }),
      at("draft", { check: { kind: "owner", reasons: [] } }),
      at("draft", { check: { kind: "later", why: "Printful is still processing its pictures" } }),
      ...["inprocess", "fulfilled", "canceled"].map((status) => at(status)),
    ];
    for (const result of seen) assert.doesNotMatch(ownerAlertEmail(twoItems, result, retryUntil, now, noAnswers[0]).text, /LOOK FOR/, JSON.stringify(result));
  });

  it("nor for art Printful already holds, which needs no key", () => {
    const babyApe = order([line(BABY_APE, "Baby Ape - White / L", "White", "L", "printful-4013")]);
    assert.doesNotMatch(ownerAlertEmail(babyApe, draft, retryUntil, now, noAnswers[0]).text, /LOOK FOR/);
  });
});

describe("the order's page in Printful, and how to put a picture in", () => {
  const items = order([teeLine, hoodieLine]);
  const PAGE = "https://www.printful.com/dashboard?order_id=123";
  const OPEN = "Open it in Printful";
  const DONT = "See it in Printful, but don't confirm it yet";
  const STEPS = [
    "HOW TO PUT A PICTURE IN (Printful's buttons may have other names):",
    "1. Save the file from its link below. In the order in Printful, choose Change order, then Edit under the product.",
    "2. Delete an empty or broken picture (Layers, the three dots, Delete). Then choose Uploads and add the file.",
    "3. Set its size and place as below. Do the same for each item without its picture, then choose Continue.",
    "4. Before you confirm the order, see that each item has its own picture, set to its size as below, and the right colour and garment size. If this email names something to settle, settle that first.",
    "If Printful doesn't let you change the picture, stop and leave the order as it is: don't confirm or delete it, and don't place a second one.",
  ];
  const refused = { kind: "refused", status: 404 } as const;
  const works = { kind: "works", ends: "never" } as const;
  const noAnswer = { kind: "no-answer", why: "timed-out" } as const;
  const sent = (more: object = {}) => ({ ...draft, dashboardUrl: PAGE, ...more }) as FulfilmentResult;
  const held = (problem: object, printful: unknown) => ({ status: "held", problem, externalId: "pi_print_files", printful }) as FulfilmentResult;
  const there = (status: string) => ({ id: 123, external_id: "pi_print_files", status, dashboard_url: PAGE });
  const later = { check: { kind: "later", why: "Printful is still processing its pictures" } };
  type Email = { text: string; html: string };

  /** The email has this one link to the order, in both versions, and the steps or none of them. */
  function assertHas({ text, html }: Email, label: string | null, hasSteps: boolean, about = "") {
    const readable = html.replaceAll("&#39;", "'");
    const links = label ? [`${label}: ${PAGE}`] : [];
    assert.deepEqual(text.split("\n").filter((words) => words.includes("printful.com")), links, `${about}\n${text}`);
    assert.deepEqual(readable.match(/<a href="[^"]*printful\.com[^<]*<\/a>/g) ?? [], label ? [`<a href="${PAGE}">${label}</a>`] : [], about);
    assert.equal(text.includes(STEPS.join("\n")), hasSteps, `${about}\n${text}`);
    assert.equal(readable.includes(STEPS.join("<br/>")), hasSteps, about);
    if (!hasSteps) assert.doesNotMatch(text + readable, /HOW TO PUT A PICTURE IN|Change order/, about);
  }

  it("the key refused: the link right after what to do, then the steps, all before the print files", () => {
    const email = ownerAlertEmail(items, sent(), retryUntil, now, refused);
    assertHas(email, OPEN, true);
    assert.ok(email.text.includes(`until it's confirmed.\n${OPEN}: ${PAGE}\n${STEPS[0]}`), email.text);
    assert.ok(email.text.indexOf(STEPS[5]) < email.text.indexOf("PRINT-FILES KEY REFUSED"));
    assert.ok(email.text.indexOf(STEPS[5]) < email.text.indexOf("PRINT FILES\n"));
    assertNoSecrets(email);
  });

  it("the key working: the link alone, after what to look for", () => {
    const email = ownerAlertEmail(items, sent(), retryUntil, now, works);
    assertHas(email, OPEN, false);
    assert.ok(email.text.includes(`or make it until then.\n${OPEN}: ${PAGE}\n`), email.text);
  });

  it("no answer from GitHub: both, as a picture may be missing", () => {
    const email = ownerAlertEmail(items, sent(), retryUntil, now, noAnswer);
    assertHas(email, OPEN, true);
    assert.ok(email.text.indexOf("LOOK FOR THE PICTURES") < email.text.indexOf(OPEN));
  });

  it("a retry that got through: as in the first email", () => {
    for (const [key, hasSteps] of [[refused, true], [noAnswer, true], [works, false]] as const) {
      assertHas(printfulRecoveredEmail(items, sent({ alreadyThere: true }), retryUntil, key), OPEN, hasSteps, key.kind);
    }
  });

  it("an order that mustn't be confirmed yet: a link that says so, and no steps", () => {
    const unsized = order([teeLine, catalogLine("a-ok-caps-lock-tee")]);
    for (const key of [refused, noAnswer, works]) {
      for (const result of [sent(), sent({ printfulStatus: "failed" }), sent({ check: { kind: "owner", reasons: ["the address differs"] } }), held({ kind: "disputed" }, there("draft"))]) {
        const email = ownerAlertEmail(unsized, result, retryUntil, now, key);
        assertHas(email, DONT, false, `${key.kind}, ${JSON.stringify(result)}`);
        assert.ok(email.text.indexOf("DON'T CONFIRM THIS ORDER YET") < email.text.indexOf(DONT));
      }
    }
    assertHas(ownerAlertEmail(unsized, sent(later), retryUntil, now, works), DONT, false);
  });

  it("whatever has to be settled first comes before the link and the steps", () => {
    const wrong = sent({ check: { kind: "owner", reasons: ["the address differs from the buyer's (street)"] }, paymentUnread: true });
    for (const [key, hasSteps] of [[refused, true], [works, false]] as const) {
      const email = ownerAlertEmail(items, wrong, retryUntil, now, key);
      assertHas(email, OPEN, hasSteps, key.kind);
      for (const first of ["CHECK THE PAYMENT FIRST", "Settle that before you confirm it"]) {
        assert.ok(email.text.includes(first) && email.text.indexOf(first) < email.text.indexOf(OPEN), first);
      }
    }
  });

  it("wherever else there is something to do in Printful: the link, with steps only when a picture may be missing", () => {
    const part = { kind: "part-refunded", refundedCents: 500, paidCents: 3600 };
    for (const [result, key, hasSteps] of [
      [sent({ printfulStatus: "failed" }), refused, true],
      [sent({ printfulStatus: "pending" }), refused, true],
      [sent({ printfulStatus: "pending" }), noAnswer, true],
      [sent({ printfulStatus: "onhold" }), refused, false],
      [sent({ check: { kind: "owner", reasons: [] } }), refused, false],
      [sent(later), works, false],
      [held({ kind: "disputed" }, there("draft")), works, false],
      [held(part, there("draft")), refused, true],
      [held({ kind: "refunded" }, there("draft")), refused, false],
      [held({ kind: "refunded" }, there("pending")), works, false],
    ] as const) {
      assertHas(ownerAlertEmail(items, result, retryUntil, now, key), OPEN, hasSteps, `${key.kind}, ${JSON.stringify(result)}`);
      if (result.status === "held") assertHas(printfulGaveUpEmail(items, result, retryUntil, key), OPEN, hasSteps, `gave up, ${JSON.stringify(result)}`);
    }
  });

  it("no link when Printful doesn't have the order, or nothing is left to do there", () => {
    const failed = (retry: boolean): FulfilmentResult => ({ status: "failed", externalId: "pi_print_files", reason: "Printful POST /orders: 503", retry });
    const byHand: FulfilmentResult = { status: "by-hand", reasons: ["no Express rate"], externalId: "pi_print_files" };
    for (const key of [refused, noAnswer, works]) {
      for (const result of [off, byHand, failed(true), failed(false), held({ kind: "disputed" }, "none"), held({ kind: "refunded" }, "unknown"), held({ kind: "disputed" }, there("canceled"))]) {
        assertHas(ownerAlertEmail(items, result, retryUntil, now, key), null, false, `${key.kind}, ${JSON.stringify(result)}`);
        assertHas(printfulGaveUpEmail(items, result, retryUntil, key), null, false, `gave up, ${key.kind}, ${JSON.stringify(result)}`);
      }
    }
    for (const result of [sent({ printfulStatus: "pending" }), sent({ printfulStatus: "fulfilled" }), sent({ printfulStatus: "pending", check: { kind: "confirmed", costCents: 1787, paidCents: 3600 } })]) {
      assertHas(ownerAlertEmail(items, result, retryUntil, now, works), null, false, JSON.stringify(result));
    }
  });

  it("the address: Printful's own when it is one, escaped, else the dashboard asked for that order", () => {
    const own = 'https://printful.com/dashboard/orders?a=1&b="2"';
    const email = ownerAlertEmail(items, sent({ dashboardUrl: own }), retryUntil, now, works);
    assert.ok(email.text.includes(`\n${OPEN}: ${own}\n`));
    assert.ok(email.html.includes(`<a href="https://printful.com/dashboard/orders?a=1&amp;b=&quot;2&quot;">${OPEN}</a>`), email.html);
    for (const dashboardUrl of [undefined, "", "javascript:alert(1)", "http://www.printful.com/dashboard", "https://www.printful.com.evil.example/", "https://evil.example/https://www.printful.com/"]) {
      assertHas(ownerAlertEmail(items, sent({ dashboardUrl }), retryUntil, now, works), OPEN, false, String(dashboardUrl));
      assertHas(ownerAlertEmail(items, held({ kind: "disputed" }, { ...there("draft"), dashboard_url: dashboardUrl }), retryUntil, now, works), OPEN, false, String(dashboardUrl));
    }
  });
});
