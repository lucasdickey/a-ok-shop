import { describe, it } from "node:test";
import assert from "node:assert/strict";
import catalogData from "../product-catalog.json";
import { findCatalogVariant, getProductByHandle, type Product } from "../app/lib/catalog";
import { hasKnownSize, sizedPrint, TEE_FILES, teePrint } from "../app/lib/tee-print";
import {
  HANDED_OFF_REASON,
  PrintfulError,
  asListed,
  isPrintFilePath,
  maskPrintfulSecrets,
  planPrintfulOrder,
  printFileUrl,
  printfulExternalId,
  printfulLockKey,
  printfulFetch,
  printfulSettings,
  sendToPrintful,
  verifyPrintFilePath,
  type FulfilmentOrder,
  type FulfilmentResult,
  type PrintfulItemFile,
  type PrintfulSettings,
} from "../app/lib/printful";
import { ownerAlertEmail, printfulGaveUpEmail, type Order } from "../app/lib/paid-orders";
import { errorForLog, maskSecrets } from "../app/lib/log-safe";
import { giveNewPrintFile } from "./support/new-print-file";

/* ------------------------------------------------------------------ fixtures from the real catalog */

type Node = { handle: string; variants: { edges: Array<{ node: { id: string; title: string; sku: string | null; price: { amount: string }; selectedOptions: Array<{ name: string; value: string }> } }> } };
const products = (catalogData as unknown as { products: { edges: Array<{ node: Node }> } }).products.edges.map((e) => e.node);

/** An order line for a catalog variant, as the webhook builds it from Stripe's metadata. */
function line(handle: string, title: string, overrides: Partial<FulfilmentOrder["items"][number]> = {}) {
  const product = products.find((p) => p.handle === handle);
  assert.ok(product, `no product ${handle}`);
  const variant = product.variants.edges.find((e) => e.node.title === title)?.node;
  assert.ok(variant, `no variant ${handle} ${title}`);
  const option = (name: string) => variant.selectedOptions.find((o) => o.name === name)?.value ?? "";
  const quantity = overrides.quantity ?? 1;
  return {
    name: `${handle} - ${title}`,
    quantity,
    size: option("Size"),
    color: option("Color"),
    variantId: variant.id,
    sku: variant.sku ?? "",
    amountTotal: Math.round(Number(variant.price.amount) * 100) * quantity,
    ...overrides,
  };
}

const ADDRESS = { line1: "1 Main St", line2: "Apt 2", city: "Portland", state: "OR", postal_code: "97201", country: "US" };

function order(items: FulfilmentOrder["items"], overrides: Partial<FulfilmentOrder> = {}): FulfilmentOrder {
  return {
    sessionId: "cs_live_a1BcD2eFgH3iJkL4mNoP5qRsT6uVwX7yZa8BcD9eFgH0iJkL1mNoP2qRsT3uVwX4yZ",
    paymentIntentId: "pi_3QabcdEFGHijklMNOPqrst12",
    livemode: true,
    customerName: "Ada Buyer",
    customerEmail: "ada@example.com",
    customerPhone: "+15035550100",
    shippingName: "Ada Buyer",
    shippingAddress: ADDRESS,
    items,
    ...overrides,
  };
}

/** A print file's link; fails the test if the file was sent from Printful's library instead. */
function linkOf(file: PrintfulItemFile): string {
  assert.ok("url" in file, "expected a print file link, got a library file");
  return file.url;
}

const SETTINGS: PrintfulSettings = {
  token: "test-printful-token",
  redis: true,
  autoConfirm: false,
  sendTestOrders: false,
  printFilesToken: "test-github-token",
  siteUrl: "https://a-ok.ai",
};

/* ------------------------------------------------------------------ mapping */

describe("mapping a paid order to a Printful order", () => {
  it("names the Printful variant from the SKU and the colour's print file", () => {
    const plan = planPrintfulOrder(order([line("a-ok-key-rotation-tee", "Red / M", { quantity: 2 })]), SETTINGS);
    assert.equal(plan.kind, "order");
    if (plan.kind !== "order") return;
    const [item] = plan.request.items;
    assert.equal(item.variant_id, 4142);
    assert.equal(item.quantity, 2);
    assert.equal(item.retail_price, "30.00");
    assert.equal(item.files?.length, 1);
    assert.equal(item.files?.[0].type, "front");
    const url = new URL(linkOf(item.files![0]));
    assert.equal(url.origin + url.pathname, "https://a-ok.ai/api/printful/print-file");
    const path = url.searchParams.get("path")!;
    assert.equal(path, "merch/tees-12x16/a-ok-key-rotation-tee-print-12x16.png");
    assert.ok(verifyPrintFilePath(path, url.searchParams.get("sig")!, "test-github-token"));
    assert.deepEqual(plan.request.recipient, {
      name: "Ada Buyer",
      address1: "1 Main St",
      address2: "Apt 2",
      city: "Portland",
      state_code: "OR",
      country_code: "US",
      zip: "97201",
      phone: "+15035550100",
      email: "ada@example.com",
    });
    assert.equal(plan.request.shipping, "STANDARD");
    assert.equal(plan.request.external_id, "pi_3QabcdEFGHijklMNOPqrst12");
  });

  it("prints each colour from the file made for it", () => {
    const product = findCatalogVariant(line("a-ok-local-minimum-tee", "Black / L").variantId)!.product;
    const files = product.printful!.files;
    const distinct = new Set(Object.values(files));
    assert.equal(distinct.size, 3, "this tee has an original, a light-ink print file and one for Red");
    for (const color of ["Black", "White", "Navy", "Red"]) {
      const plan = planPrintfulOrder(order([line("a-ok-local-minimum-tee", `${color} / L`)]), SETTINGS);
      assert.equal(plan.kind, "order");
      if (plan.kind !== "order") continue;
      const path = new URL(linkOf(plan.request.items[0].files![0])).searchParams.get("path");
      assert.equal(path, teePrint(files[color])!.path);
    }
  });

  it("maps a Gildan hoodie in a size the blank comes in", () => {
    const plan = planPrintfulOrder(order([line("a-ok-escape-key-hoodie", "Black / M")]), SETTINGS);
    assert.equal(plan.kind, "order");
    if (plan.kind === "order") assert.equal(plan.request.items[0].variant_id, 5531);
  });

  it("never sends a size the garment isn't made in (B4: Gildan hoodie in XS)", () => {
    const plan = planPrintfulOrder(order([line("a-ok-escape-key-hoodie", "Black / XS")]), SETTINGS);
    assert.equal(plan.kind, "by-hand");
    if (plan.kind === "by-hand") assert.match(plan.reasons.join(" "), /isn't made on this garment|no Printful variant/);
  });

  it("sends nothing when any line can't be mapped, so a parcel is never split", () => {
    const plan = planPrintfulOrder(
      order([line("a-ok-key-rotation-tee", "Red / M"), line("a-ok-fuzzy-spectrum-sweatshirt", "Khaki / M")]),
      SETTINGS
    );
    assert.equal(plan.kind, "by-hand");
    if (plan.kind === "by-hand") {
      assert.equal(plan.reasons.length, 1);
      assert.match(plan.reasons[0], /has no Printful variant/);
    }
  });

  it("sends an all-over print only as a saved Printful template", () => {
    const tee = line("a-ok-multithreaded-tee", "All-over / L");
    const withoutTemplate = planPrintfulOrder(order([tee]), SETTINGS);
    assert.equal(withoutTemplate.kind, "by-hand");
    if (withoutTemplate.kind === "by-hand") assert.match(withoutTemplate.reasons[0], /product template/);

    const design = findCatalogVariant(tee.variantId)!.product.printful!;
    design.template = 987654;
    try {
      const withTemplate = planPrintfulOrder(order([tee]), SETTINGS);
      assert.equal(withTemplate.kind, "order");
      if (withTemplate.kind === "order") {
        assert.equal(withTemplate.request.items[0].product_template_id, 987654);
        assert.equal(withTemplate.request.items[0].variant_id, 33940);
        assert.equal(withTemplate.request.items[0].files, undefined);
      }
    } finally {
      delete design.template;
    }
  });

  it("sends the monthly deal as the Day 2 Monkey hoodie on the Gildan 18500, and leaves unknown items to the owner", () => {
    const DEAL_FILE = "merch/legacy-same-vibes-but-more/same-vibes-but-more-print.png";
    const deal = { name: "Deal hoodie", quantity: 1, size: "M", color: "Black", variantId: "monthly-deal-2025-01-M-Black", sku: "", amountTotal: 5000 };
    // Black and Navy as the catalog's other 18500 hoodies; Heather Grey as Printful's Sport Grey.
    for (const [color, size, variantId] of [
      ["Black", "M", 5531],
      ["Navy", "S", 5594],
      ["Navy", "2XL", 5598],
      ["Heather Grey", "L", 5612],
    ] as const) {
      const plan = planPrintfulOrder(order([{ ...deal, size, color, variantId: `monthly-deal-2025-01-${size}-${color}` }]), SETTINGS);
      assert.equal(plan.kind, "order", `${color} ${size}`);
      if (plan.kind !== "order") continue;
      const [item] = plan.request.items;
      assert.equal(item.variant_id, variantId, `${color} ${size}`);
      assert.equal(item.retail_price, "50.00");
      assert.deepEqual(item.files!.map((f) => [f.type, new URL(linkOf(f)).searchParams.get("path")]), [["front", DEAL_FILE]]);
    }
    // The catalog's Day 2 Monkey hoodie sends the same file and the same Black ids.
    const catalog = planPrintfulOrder(order([line("same-vibes-but-more", "Black / M")]), SETTINGS);
    assert.equal(catalog.kind, "order");
    if (catalog.kind === "order") {
      assert.equal(catalog.request.items[0].variant_id, 5531);
      assert.equal(new URL(linkOf(catalog.request.items[0].files![0])).searchParams.get("path"), DEAL_FILE);
    }

    // A size or colour the blank isn't linked in, or a line that disagrees with its own id, goes by hand.
    for (const bad of [
      { ...deal, size: "XS", variantId: "monthly-deal-2025-01-XS-Black" },
      { ...deal, color: "Purple", variantId: "monthly-deal-2025-01-M-Purple" },
      { ...deal, color: "constructor", variantId: "monthly-deal-2025-01-M-constructor" },
      { ...deal, size: "L" },
      { ...deal, size: "" },
    ]) {
      const plan = planPrintfulOrder(order([bad]), SETTINGS);
      assert.equal(plan.kind, "by-hand", `${bad.color} ${bad.size}`);
      if (plan.kind === "by-hand") assert.match(plan.reasons[0], /monthly deal/);
    }

    const unknown = { ...deal, name: "Ghost", variantId: "gid://a-ok/ProductVariant/999999999999999" };
    const second = planPrintfulOrder(order([unknown]), SETTINGS);
    assert.equal(second.kind, "by-hand");
  });

  it("refuses a line whose size, colour or SKU disagrees with the catalog variant", () => {
    for (const bad of [
      line("a-ok-key-rotation-tee", "Red / M", { size: "L" }),
      line("a-ok-key-rotation-tee", "Red / M", { color: "Black" }),
      line("a-ok-key-rotation-tee", "Red / M", { sku: "printful-9999" }),
    ]) {
      assert.equal(planPrintfulOrder(order([bad]), SETTINGS).kind, "by-hand");
    }
  });

  it("ships nothing for a digital item, and leaves it out of a mixed order", () => {
    const sticker = line("a-ok-machine-payable-sticker", "Digital");
    assert.equal(planPrintfulOrder(order([sticker]), SETTINGS).kind, "nothing-to-ship");
    const mixed = planPrintfulOrder(order([sticker, line("a-ok-key-rotation-tee", "Red / M")]), SETTINGS);
    assert.equal(mixed.kind, "order");
    if (mixed.kind === "order") assert.equal(mixed.request.items.length, 1);
  });

  it("needs a full address, with a state for the US and Canada", () => {
    const tee = line("a-ok-key-rotation-tee", "Red / M");
    assert.equal(planPrintfulOrder(order([tee], { shippingAddress: null }), SETTINGS).kind, "by-hand");
    assert.equal(planPrintfulOrder(order([tee], { shippingAddress: { ...ADDRESS, state: null } }), SETTINGS).kind, "by-hand");
    assert.equal(planPrintfulOrder(order([tee], { shippingAddress: { ...ADDRESS, country: "CA", state: "ON" } }), SETTINGS).kind, "order");
    const smallLetters = planPrintfulOrder(order([tee], { shippingAddress: { ...ADDRESS, state: "or" } }), SETTINGS);
    assert.equal(smallLetters.kind === "order" && smallLetters.request.recipient.state_code, "OR");
  });

  it("sends art from Printful's file library by its id, at its own size, with no link needed", () => {
    // Baby Ape's art lives only in the owner's Printful library (little-operator-original.png).
    for (const title of ["White / M", "Natural / XS"]) {
      const plan = planPrintfulOrder(order([line("a-ok-baby-ape-little-operator", title)]), { ...SETTINGS, printFilesToken: undefined });
      assert.equal(plan.kind, "order", title);
      if (plan.kind !== "order") continue;
      const item = plan.request.items[0];
      assert.equal(item.variant_id, title === "White / M" ? 4012 : 14681);
      assert.deepEqual(item.files, [
        {
          type: "front",
          id: 1099781453,
          position: { area_width: 1800, area_height: 2400, width: 1086, height: 1448, top: 150, left: 357, limit_to_print_area: true },
        },
      ]);
      assert.equal(item.product_template_id, undefined);
    }
  });

  it("refuses a library file id that isn't a whole positive number", () => {
    const tee = line("a-ok-baby-ape-little-operator", "White / M");
    const design = findCatalogVariant(tee.variantId)!.product.printful!;
    const saved = design.libraryFile!;
    design.libraryFile = { ...saved, id: 0 };
    try {
      const plan = planPrintfulOrder(order([tee]), SETTINGS);
      assert.equal(plan.kind, "by-hand");
      if (plan.kind === "by-hand") assert.match(plan.reasons[0], /library file id/);
    } finally {
      design.libraryFile = saved;
    }
  });

  it("sends a design printed on the back too with its back file, as Printful's back placement", () => {
    const plan = planPrintfulOrder(order([line("ape-ocalypse-drip-dress-for-the-unknown", "Navy / L")]), SETTINGS);
    assert.equal(plan.kind, "order");
    if (plan.kind !== "order") return;
    const item = plan.request.items[0];
    assert.equal(item.variant_id, 5596);
    assert.deepEqual(item.files?.map((f) => f.type), ["front", "back"]);
    const paths = item.files!.map((f) => new URL(linkOf(f)).searchParams.get("path"));
    // Navy takes the light-ink files: black ink is hard to see on it.
    assert.deepEqual(paths, [
      "merch/legacy-ape-ocalypse-drip-dress-for-the-unknown/ape-ocalypse-drip-dress-for-the-unknown-clean-plain-print-light-ink.png",
      "merch/legacy-ape-ocalypse-drip-dress-for-the-unknown/ape-ocalypse-drip-dress-for-the-unknown-clean-back-print-light-ink.png",
    ]);
    // A light colour keeps the black-ink files.
    const white = planPrintfulOrder(order([line("ape-ocalypse-drip-dress-for-the-unknown", "White / L")]), SETTINGS);
    assert.equal(white.kind, "order");
    if (white.kind !== "order") return;
    assert.deepEqual(
      white.request.items[0].files!.map((f) => new URL(linkOf(f)).searchParams.get("path")),
      [
        "merch/legacy-ape-ocalypse-drip-dress-for-the-unknown/ape-ocalypse-drip-dress-for-the-unknown-clean-plain-print.png",
        "merch/legacy-ape-ocalypse-drip-dress-for-the-unknown/ape-ocalypse-drip-dress-for-the-unknown-clean-back-print.png",
      ]
    );
  });

  it("leaves a back-printed design to the owner when its colour has no back file, and sends Gray as Sport Grey", () => {
    const hoodie = line("ape-ocalypse-drip-dress-for-the-unknown", "White / M");
    const design = findCatalogVariant(hoodie.variantId)!.product.printful!;
    const saved = design.backFiles!;
    design.backFiles = { ...saved, White: "" };
    try {
      const plan = planPrintfulOrder(order([hoodie]), SETTINGS);
      assert.equal(plan.kind, "by-hand");
      if (plan.kind === "by-hand") assert.match(plan.reasons[0], /no back print file on record for White/);
    } finally {
      design.backFiles = saved;
    }
    // Gray is Gildan 18500 Sport Grey since 14 December 2026, and keeps the black-ink files like White.
    const gray = planPrintfulOrder(order([line("ape-ocalypse-drip-dress-for-the-unknown", "Gray / M")]), SETTINGS);
    assert.equal(gray.kind, "order");
    if (gray.kind !== "order") return;
    assert.equal(gray.request.items[0].variant_id, 5611);
    assert.deepEqual(
      gray.request.items[0].files!.map((f) => new URL(linkOf(f)).searchParams.get("path")),
      [
        "merch/legacy-ape-ocalypse-drip-dress-for-the-unknown/ape-ocalypse-drip-dress-for-the-unknown-clean-plain-print.png",
        "merch/legacy-ape-ocalypse-drip-dress-for-the-unknown/ape-ocalypse-drip-dress-for-the-unknown-clean-back-print.png",
      ]
    );
  });

  it("can't send a front print without a way for Printful to fetch the file", () => {
    const plan = planPrintfulOrder(order([line("a-ok-key-rotation-tee", "Red / M")]), { ...SETTINGS, printFilesToken: undefined });
    assert.equal(plan.kind, "by-hand");
    if (plan.kind === "by-hand") assert.match(plan.reasons[0], /PRINT_FILES_GITHUB_TOKEN/);
  });
});

describe("a tee's front print fills Printful's 12 x 16 inch area", () => {
  /** The front file sent for one catalog pick: its path in the archive, and its position. */
  const sentFront = (handle: string, title: string) => {
    const plan = planPrintfulOrder(order([line(handle, title)]), SETTINGS);
    assert.equal(plan.kind, "order", handle);
    if (plan.kind !== "order") throw new Error("not an order");
    const file = plan.request.items[0].files![0];
    return { path: new URL(linkOf(file)).searchParams.get("path"), position: file.position };
  };
  const WHOLE_AREA = { area_width: 1800, area_height: 2400, width: 1800, height: 2400, top: 0, left: 0, limit_to_print_area: true };

  it("sends the 12 x 16 inch copy of the colour's file at the size of the whole area, for every size", () => {
    for (const size of ["XS", "M", "2XL"]) {
      assert.deepEqual(sentFront("a-ok-deepfake-tee", `Black / ${size}`), {
        path: "merch/tees-12x16/a-ok-deepfake-tee-print-12x16.png",
        position: WHOLE_AREA,
      });
    }
    // Art too tall to print at its true size: its copy is drawn smaller on the same shape, so nothing differs here.
    assert.deepEqual(sentFront("a-ok-sharded-tee", "Red / M"), {
      path: "merch/tees-12x16/a-ok-sharded-tee-print-on-red-12x16.png",
      position: WHOLE_AREA,
    });
  });

  it("gives every tee file a copy of its own, in the archive's merch folder", () => {
    const copies = TEE_FILES.map((file) => teePrint(file)!.path);
    assert.equal(new Set(copies).size, TEE_FILES.length, "two tee files would share a copy");
    for (const copy of copies) {
      assert.ok(isPrintFilePath(copy), copy);
      assert.ok(!TEE_FILES.includes(copy), `${copy}: a copy of a copy`);
    }
  });

  it("knows a copy for every tee file on sale", () => {
    for (const product of products as unknown as Array<Product>) {
      if (product.archived || product.productType !== "T-Shirts" || product.printful?.placement !== "front") continue;
      for (const path of Object.values(product.printful.files)) {
        assert.ok(teePrint(path), `${path} isn't in TEE_FILES (app/lib/tee-print.ts), so it would print about 20% small: add it, then run npm run tee-files`);
      }
    }
  });

  it("leaves a hoodie's front, and a file with no copy, for Printful to fit to the area", () => {
    assert.equal(sentFront("a-ok-deepfake-hoodie", "Black / M").position, undefined);
    assert.equal(sentFront("ape-ocalypse-drip-dress-for-the-unknown", "Navy / M").position, undefined);
    assert.equal(teePrint("merch/new/uncut-print.png"), null);
  });

  it("sends the sweatshirt's front and the Drip hoodie's back at the size of the whole area too, in every color and size on sale", () => {
    for (const [handle, area] of [["a-ok-blueprint-sweatshirt", "front"], ["ape-ocalypse-drip-dress-for-the-unknown", "back"]] as const) {
      const onSale = getProductByHandle(handle)!.variants.edges.filter(({ node }) => node.availableForSale);
      assert.ok(onSale.length >= 5);
      for (const { node } of onSale) {
        const plan = planPrintfulOrder(order([line(handle, node.title)]), SETTINGS);
        assert.ok(plan.kind === "order", node.title);
        assert.deepEqual(plan.unsized, []);
        assert.deepEqual(plan.request.items[0].files!.find(({ type }) => type === area)!.position, WHOLE_AREA, node.title);
      }
    }
  });

  it("knows a size only for the part of the garment it was drawn for", () => {
    const back = findCatalogVariant(line("ape-ocalypse-drip-dress-for-the-unknown", "Navy / L").variantId)!.product.printful!.backFiles!.Navy;
    assert.equal(sizedPrint("front", back), null);
    assert.equal(hasKnownSize("front", back, false), false);
    assert.equal(hasKnownSize("back", back, true), true);
  });

  it("sends the cap without a position, and names an item with a file whose size isn't on record", () => {
    const cap = getProductByHandle("a-ok-cap")!.variants.edges[0].node;
    const paidCap = { ...line("a-ok-cap", cap.title), color: cap.title.split(" / ")[0], size: "" };
    const plan = planPrintfulOrder(order([paidCap]), SETTINGS);
    assert.ok(plan.kind === "order", JSON.stringify(plan));
    assert.equal(plan.request.items[0].files![0].position, undefined);
    assert.deepEqual(plan.unsized, []);
    for (const handle of ["a-ok-blueprint-sweatshirt", "ape-ocalypse-drip-dress-for-the-unknown"]) {
      const restore = giveNewPrintFile(handle);
      try {
        const item = line(handle, getProductByHandle(handle)!.variants.edges.find(({ node }) => node.availableForSale)!.node.title);
        const unknown = planPrintfulOrder(order([item]), SETTINGS);
        assert.ok(unknown.kind === "order");
        assert.deepEqual(unknown.unsized, [item.name]);
        assert.equal(unknown.request.items[0].files!.at(-1)!.position, undefined);
      } finally {
        restore();
      }
    }
  });

  it("hands the order to the owner, once, when Printful refuses the position", async () => {
    const calls: string[] = [];
    const fetchImpl = async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${new URL(url).pathname.split("/")[1]}`);
      return init.method === "GET"
        ? new Response(JSON.stringify({ code: 404, result: "Not found" }), { status: 404 })
        : new Response(JSON.stringify({ code: 400, result: "Bad request", error: { message: "Invalid position" } }), { status: 400 });
    };
    const tee = line("a-ok-deepfake-tee", "Black / M");
    const paid = order([tee]);
    const result = await sendToPrintful(paid, { settings: SETTINGS, fetch: fetchImpl });
    assert.equal(result.status, "failed");
    if (result.status !== "failed") return;
    assert.equal(result.retry, false);
    assert.match(result.reason, /Invalid position/);
    assert.deepEqual(calls.filter((call) => call.startsWith("POST")), ["POST orders"]);

    // The owner's email says so, and names the same file.
    const now = new Date("2026-12-22T12:00:00Z");
    const email = ownerAlertEmail(
      { ...paid, source: "test", createdAt: now, amountSubtotal: 3000, amountShipping: 0, amountTax: 0, amountTotal: 3000 } as Order,
      result,
      new Date("2026-12-24T12:00:00Z"),
      now
    );
    assert.match(email.subject, /place it by hand \(Printful failed\)/);
    assert.match(email.text, /Invalid position/);
    assert.ok(email.text.includes("Front print: merch/tees-12x16/a-ok-deepfake-tee-print-12x16.png"));
  });
});

describe("print-file links", () => {
  it("only signs and accepts paths inside the archive's merch folder", () => {
    assert.ok(isPrintFilePath("merch/2026-11-08-blogs-5/a-ok-key-rotation-tee-print.png"));
    for (const bad of ["merch/../secrets.png", "merch/x/../../y.png", "README.md", "merch/run/file.json", "/merch/a/b.png", "merch/a/b/c.png"]) {
      assert.equal(isPrintFilePath(bad), false, bad);
    }
  });

  it("rejects a link whose path or signature was changed", () => {
    const url = new URL(printFileUrl("merch/a/b-print.png", SETTINGS)!);
    const sig = url.searchParams.get("sig")!;
    assert.ok(verifyPrintFilePath("merch/a/b-print.png", sig, "test-github-token"));
    assert.equal(verifyPrintFilePath("merch/a/c-print.png", sig, "test-github-token"), false);
    assert.equal(verifyPrintFilePath("merch/a/b-print.png", sig, "another-token"), false);
    assert.equal(verifyPrintFilePath("merch/a/b-print.png", "short", "test-github-token"), false);
  });

  it("uses a file host instead when one is set", () => {
    assert.equal(
      printFileUrl("merch/run 1/a b.png", { ...SETTINGS, fileBaseUrl: "https://files.example.com/aok/" }),
      "https://files.example.com/aok/merch/run%201/a%20b.png"
    );
  });
});

describe("the Printful external id", () => {
  it("is the Stripe payment id, within Printful's 32 characters", () => {
    const id = printfulExternalId({ sessionId: "cs_live_x".padEnd(66, "x"), paymentIntentId: "pi_3QabcdEFGHijklMNOPqrst12" });
    assert.equal(id, "pi_3QabcdEFGHijklMNOPqrst12");
  });

  it("falls back to a stable hash of a long Checkout Session id", () => {
    const sessionId = "cs_live_a1BcD2eFgH3iJkL4mNoP5qRsT6uVwX7yZa8BcD9eFgH0iJkL1mNoP2qRsT3uVwX4yZ";
    const id = printfulExternalId({ sessionId, paymentIntentId: null });
    assert.match(id, /^[A-Za-z0-9_-]{1,32}$/);
    assert.equal(id, printfulExternalId({ sessionId, paymentIntentId: null }));
    assert.notEqual(id, printfulExternalId({ sessionId: `${sessionId}2`, paymentIntentId: null }));
  });
});

/* ------------------------------------------------------------------ never twice */

type Behaviour = "ok" | "timeout-after-create" | "500" | "400" | "401" | "get-503";

/** A Printful that keeps orders by external id, refuses a repeat id, and can misbehave on cue. */
class FakePrintful {
  orders = new Map<string, { id: number; external_id: string; status: string; body: unknown }>();
  posts: Array<{ confirm: boolean; body: { external_id: string } }> = [];
  next: Behaviour[] = [];
  enforceUnique = true;
  /** Lets overlapping calls interleave between the look-up and the create. */
  delayMs = 0;
  private nextId = 1000;

  fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const behaviour = this.next.shift() ?? "ok";
    const { pathname, searchParams } = new URL(url);
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify({ code: status, ...(body as object) }), { status, headers: { "Content-Type": "application/json" } });
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));

    if (init.method === "GET" && pathname.startsWith("/orders/@")) {
      if (behaviour === "get-503") return json(503, { result: "Service unavailable", error: { reason: "Unavailable", message: "Try later" } });
      const found = this.orders.get(decodeURIComponent(pathname.slice("/orders/@".length)));
      return found ? json(200, { result: found }) : json(404, { result: "Not Found", error: { reason: "NotFound", message: "Not Found" } });
    }
    if (init.method === "POST" && pathname === "/orders") {
      const body = JSON.parse(String(init.body)) as { external_id: string };
      const confirm = searchParams.get("confirm") === "true";
      if (behaviour === "500") return json(500, { result: "Internal error", error: { reason: "Internal", message: "Something broke" } });
      if (behaviour === "400") return json(400, { result: "Bad request", error: { reason: "BadRequest", message: "Recipient: invalid zip" } });
      if (behaviour === "401") return json(401, { result: "Unauthorized", error: { reason: "Unauthorized", message: "Invalid token" } });
      if (this.enforceUnique && this.orders.has(body.external_id)) {
        return json(400, { result: "Bad request", error: { reason: "BadRequest", message: "Order with this External ID already exists" } });
      }
      const created = { id: this.nextId++, external_id: body.external_id, status: confirm ? "pending" : "draft", body };
      this.orders.set(body.external_id, created);
      this.posts.push({ confirm, body });
      if (behaviour === "timeout-after-create") throw new Error("The operation was aborted due to timeout");
      return json(200, { result: created });
    }
    return json(404, { result: "Not Found" });
  };
}

const paid = () => order([line("a-ok-key-rotation-tee", "Red / M")]);

describe("sending to Printful never orders twice", () => {
  it("creates the order once; a retry finds it instead of creating another", async () => {
    const printful = new FakePrintful();
    const first = await sendToPrintful(paid(), { settings: SETTINGS, fetch: printful.fetch });
    assert.equal(first.status, "sent");
    if (first.status === "sent") assert.equal(first.alreadyThere, false);
    for (let retry = 0; retry < 5; retry++) {
      const again = await sendToPrintful(paid(), { settings: SETTINGS, fetch: printful.fetch });
      assert.equal(again.status, "sent");
      if (again.status === "sent") assert.equal(again.alreadyThere, true);
    }
    assert.equal(printful.posts.length, 1);
    assert.equal(printful.orders.size, 1);
  });

  it("finds the order when Printful made it but the answer timed out", async () => {
    const printful = new FakePrintful();
    printful.next = ["ok", "timeout-after-create"]; // look-up, then the create that times out
    const result = await sendToPrintful(paid(), { settings: SETTINGS, fetch: printful.fetch });
    assert.equal(result.status, "sent");
    assert.equal(printful.orders.size, 1);
    await sendToPrintful(paid(), { settings: SETTINGS, fetch: printful.fetch });
    assert.equal(printful.posts.length, 1);
  });

  it("makes one order when two runs overlap, even without a lock", async () => {
    const printful = new FakePrintful();
    printful.delayMs = 5;
    const results = await Promise.all([
      sendToPrintful(paid(), { settings: SETTINGS, fetch: printful.fetch }),
      sendToPrintful(paid(), { settings: SETTINGS, fetch: printful.fetch }),
    ]);
    assert.deepEqual(results.map((r) => r.status), ["sent", "sent"]);
    assert.equal(printful.orders.size, 1);
    assert.equal(printful.posts.length, 1);
  });

  it("lets a busy lock through to the caller instead of calling it a Printful failure", async () => {
    const printful = new FakePrintful();
    const busy = async () => {
      throw new Error("Another run is already working on printful:pi_3QabcdEFGHijklMNOPqrst12");
    };
    await assert.rejects(sendToPrintful(paid(), { settings: SETTINGS, fetch: printful.fetch, lock: busy }), /already working/);
    assert.equal(printful.posts.length, 0);
  });

  it("reports a failure that may pass, and a later retry makes the one order", async () => {
    const printful = new FakePrintful();
    printful.next = ["ok", "500"];
    const first = await sendToPrintful(paid(), { settings: SETTINGS, fetch: printful.fetch });
    assert.equal(first.status, "failed");
    if (first.status === "failed") assert.equal(first.retry, true);
    assert.equal(printful.orders.size, 0);

    const second = await sendToPrintful(paid(), { settings: SETTINGS, fetch: printful.fetch });
    assert.equal(second.status, "sent");
    assert.equal(printful.orders.size, 1);
  });

  it("doesn't create anything when the look-up itself fails", async () => {
    const printful = new FakePrintful();
    printful.next = ["get-503"];
    const result = await sendToPrintful(paid(), { settings: SETTINGS, fetch: printful.fetch });
    assert.equal(result.status, "failed");
    if (result.status === "failed") assert.equal(result.retry, true);
    assert.equal(printful.posts.length, 0);
  });

  it("treats a refusal as final, and a token problem as worth retrying", async () => {
    const refused = new FakePrintful();
    refused.next = ["ok", "400"];
    const a = await sendToPrintful(paid(), { settings: SETTINGS, fetch: refused.fetch });
    assert.equal(a.status, "failed");
    if (a.status === "failed") {
      assert.equal(a.retry, false);
      assert.match(a.reason, /invalid zip/);
    }

    const badToken = new FakePrintful();
    badToken.next = ["ok", "401"];
    const b = await sendToPrintful(paid(), { settings: SETTINGS, fetch: badToken.fetch });
    assert.equal(b.status, "failed");
    if (b.status === "failed") assert.equal(b.retry, true);
  });
});

describe("Printful's own link to an order", () => {
  const LINK = "https://www.printful.com/dashboard?order_id=77";
  /** A made-up Printful that has the order already, or makes it, and gives this link with it. */
  const giving = (dashboard_url: unknown, isThere: boolean): Fetch => async (url, init) =>
    init.method === "GET" && !isThere
      ? Response.json({ result: "Not Found" }, { status: 404 })
      : Response.json({ result: { id: 77, external_id: "pi_3QabcdEFGHijklMNOPqrst12", status: "draft", dashboard_url } });

  it("comes with the result, for an order made now and one found, and only when it is text", async () => {
    for (const isThere of [false, true]) {
      const result = await sendToPrintful(paid(), { settings: SETTINGS, fetch: giving(LINK, isThere) });
      assert.ok(result.status === "sent" && result.alreadyThere === isThere);
      assert.equal(result.dashboardUrl, LINK);
      for (const other of [undefined, null, 5, ""]) {
        const without = await sendToPrintful(paid(), { settings: SETTINGS, fetch: giving(other, isThere) });
        assert.ok(without.status === "sent" && !("dashboardUrl" in without), String(other));
      }
    }
  });

  it("is the one the daily reminder uses, however the order was found, and only an address of Printful's", () => {
    const listed = (dashboard_url?: string) => asListed({ id: 77, external_id: null, status: "draft", dashboard_url }).url;
    assert.equal(listed("https://printful.com/dashboard/orders/77"), "https://printful.com/dashboard/orders/77");
    for (const other of [undefined, "", "https://www.printful.com.evil.example/", "javascript:alert(1)"]) assert.equal(listed(other), LINK);
  });
});

describe("drafts, the switch and test orders", () => {
  it("creates drafts, whether automatic confirmation is on or off", async () => {
    const drafts = new FakePrintful();
    const draft = await sendToPrintful(paid(), { settings: SETTINGS, fetch: drafts.fetch });
    assert.equal(drafts.posts[0].confirm, false);
    if (draft.status === "sent") assert.equal(draft.printfulStatus, "draft");

    // On, it is still made as a draft: the shop confirms it after its own look (tests/draft-check.test.ts).
    const auto = new FakePrintful();
    const unseen = await sendToPrintful(paid(), { settings: { ...SETTINGS, autoConfirm: true }, fetch: auto.fetch });
    assert.equal(auto.posts[0].confirm, false);
    if (unseen.status === "sent") assert.equal(unseen.printfulStatus, "draft", "nothing confirms it without that look");
  });

  it("is off without a Printful token, and calls nothing", async () => {
    const printful = new FakePrintful();
    const result = await sendToPrintful(paid(), { settings: { ...SETTINGS, token: undefined }, fetch: printful.fetch });
    assert.equal(result.status, "off");
    assert.equal(printful.posts.length + printful.orders.size, 0);
  });

  it("is off without Redis, and calls nothing (P2)", async () => {
    // Without Redis the webhook can't remember a "retrying" or "place it by hand" email, so every
    // order goes to the owner to place by hand, as before Printful was connected.
    const printful = new FakePrintful();
    const result = await sendToPrintful(paid(), { settings: { ...SETTINGS, redis: false }, fetch: printful.fetch });
    assert.equal(result.status, "off");
    if (result.status === "off") assert.match(result.reason, /REDIS_URL isn't set/);
    assert.equal(printful.posts.length + printful.orders.size, 0);
  });

  it("reads Redis from REDIS_URL, and a blank one counts as unset", () => {
    assert.equal(printfulSettings({ PRINTFUL_API_TOKEN: "t", REDIS_URL: "redis://localhost:6379" }).redis, true);
    assert.equal(printfulSettings({ PRINTFUL_API_TOKEN: "t", REDIS_URL: "  " }).redis, false);
    assert.equal(printfulSettings({ PRINTFUL_API_TOKEN: "t" }).redis, false);
  });

  it("skips Stripe test-mode orders, or sends them only as drafts when asked", async () => {
    const skipped = new FakePrintful();
    const off = await sendToPrintful(order(paid().items, { livemode: false }), { settings: { ...SETTINGS, autoConfirm: true }, fetch: skipped.fetch });
    assert.equal(off.status, "off");
    assert.equal(skipped.posts.length, 0);

    const allowed = new FakePrintful();
    await sendToPrintful(order(paid().items, { livemode: false }), {
      settings: { ...SETTINGS, autoConfirm: true, sendTestOrders: true },
      fetch: allowed.fetch,
    });
    assert.equal(allowed.posts.length, 1);
    assert.equal(allowed.posts[0].confirm, false);
  });

  it("sends the token, and the store id only when set", async () => {
    const seen: Array<Record<string, string>> = [];
    const printful = new FakePrintful();
    const spy = (url: string, init: RequestInit) => {
      seen.push(init.headers as Record<string, string>);
      return printful.fetch(url, init);
    };
    await sendToPrintful(paid(), { settings: { ...SETTINGS, storeId: "12345" }, fetch: spy });
    assert.equal(seen[0].Authorization, "Bearer test-printful-token");
    assert.equal(seen[0]["X-PF-Store-Id"], "12345");
  });

  it("classifies Printful's answers", () => {
    assert.equal(new PrintfulError("x", 0).retry, true);
    assert.equal(new PrintfulError("x", 429).retry, true);
    assert.equal(new PrintfulError("x", 503).retry, true);
    assert.equal(new PrintfulError("x", 400).retry, false);
    assert.equal(new PrintfulError("x", 404).retry, false);
  });
});

describe("an order the owner was told to place by hand never reaches Printful", () => {
  it("sends nothing once the hand-off is recorded, even with Printful back up", async () => {
    const printful = new FakePrintful();
    const result = await sendToPrintful(paid(), { settings: SETTINGS, fetch: printful.fetch, handedOff: async () => true });
    assert.equal(result.status, "by-hand");
    if (result.status === "by-hand") {
      assert.deepEqual(result.reasons, [HANDED_OFF_REASON]);
      // The reference an earlier attempt would have used, so the owner can search Printful for it.
      assert.equal(result.externalId, printfulExternalId(paid()));
    }
    assert.equal(printful.posts.length + printful.orders.size, 0);
  });

  it("words the reason so it holds even if the hand-off email never went out", () => {
    // The hand-off is recorded before its email; if the email then fails, the next run's alert is
    // the first the owner sees, so the reason must not say they were already told.
    assert.doesNotMatch(HANDED_OFF_REASON, /email|told|left this order to you|already/i);
  });

  it("asks under the order's lock, so a hand-off can't land between the check and the create", async () => {
    const printful = new FakePrintful();
    const events: string[] = [];
    let handedOff = false;
    const lock = async <T,>(key: string, fn: () => Promise<T>) => {
      events.push(`lock ${key}`);
      try {
        return await fn();
      } finally {
        events.push("unlock");
      }
    };
    const check = async () => {
      events.push("check");
      return handedOff;
    };
    const first = await sendToPrintful(paid(), { settings: SETTINGS, fetch: printful.fetch, lock, handedOff: check });
    assert.equal(first.status, "sent");
    assert.deepEqual(events, [`lock ${printfulLockKey(paid())}`, "check", "unlock"]);
    assert.equal(printfulLockKey(paid()), "printful:pi_3QabcdEFGHijklMNOPqrst12");

    // A later delivery after a hand-off: nothing new is made, not even a look-up.
    handedOff = true;
    const calls = printful.posts.length;
    const again = await sendToPrintful(paid(), { settings: SETTINGS, fetch: printful.fetch, lock, handedOff: check });
    assert.equal(again.status, "by-hand");
    assert.equal(printful.posts.length, calls);
  });

  it("goes ahead as before when no hand-off is recorded", async () => {
    const printful = new FakePrintful();
    const result = await sendToPrintful(paid(), { settings: SETTINGS, fetch: printful.fetch, handedOff: async () => false });
    assert.equal(result.status, "sent");
    assert.equal(printful.orders.size, 1);
  });
});

/* ------------------------------------------------------------------ an account-wide key */

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Stands in for Printful with an account-wide key: any call without a store id is refused, as the live API did. */
function accountWideKey(inner: Fetch, stores: unknown) {
  const calls: Array<{ path: string; store?: string }> = [];
  const fetch: Fetch = async (url, init) => {
    const { pathname } = new URL(url);
    const store = (init.headers as Record<string, string>)["X-PF-Store-Id"];
    calls.push({ path: pathname, store });
    if (pathname === "/stores") return new Response(JSON.stringify({ code: 200, result: stores }), { status: 200 });
    if (!store) {
      const refusal = "This endpoint requires `store_id`!";
      return new Response(JSON.stringify({ code: 400, result: refusal, error: { reason: "BadRequest", message: refusal } }), { status: 400 });
    }
    return inner(url, init);
  };
  return { calls, fetch };
}

describe("an account-wide Printful key with no store id set", () => {
  it("finds the key's one store, sends the order for it, and asks only once", async () => {
    const printful = new FakePrintful();
    const key = accountWideKey(printful.fetch, [{ id: 7001, name: "A-OK", type: "native" }]);
    const settings = { ...SETTINGS, token: "account-key-orders" };
    const result = await sendToPrintful(paid(), { settings, fetch: key.fetch });
    assert.equal(result.status, "sent");
    assert.equal(printful.posts.length, 1);
    assert.deepEqual(key.calls.slice(0, 3), [
      { path: `/orders/@${printfulExternalId(paid())}`, store: undefined },
      { path: "/stores", store: undefined },
      { path: `/orders/@${printfulExternalId(paid())}`, store: "7001" },
    ]);
    assert.ok(key.calls.slice(2).every((call) => call.store === "7001" || call.path === "/stores"));

    // The store is remembered: the next order goes straight to it.
    const before = key.calls.length;
    const next = order([line("a-ok-key-rotation-tee", "Red / L")], { sessionId: "cs_live_second", paymentIntentId: "pi_second" });
    assert.equal((await sendToPrintful(next, { settings, fetch: key.fetch })).status, "sent");
    assert.ok(key.calls.slice(before).every((call) => call.store === "7001"));
    assert.equal(key.calls.filter((call) => call.path === "/stores").length, 1);
  });

  it("sends nothing when the key reaches no store or several, and says to set the store id", async () => {
    for (const [token, stores] of [["account-key-none", []], ["account-key-two", [{ id: 1 }, { id: 2 }]]] as const) {
      const printful = new FakePrintful();
      const key = accountWideKey(printful.fetch, stores);
      const result = await sendToPrintful(paid(), { settings: { ...SETTINGS, token }, fetch: key.fetch });
      assert.equal(result.status, "failed");
      if (result.status === "failed") {
        assert.match(result.reason, /PRINTFUL_STORE_ID/);
        assert.equal(result.retry, false);
      }
      assert.equal(printful.posts.length, 0);
    }
  });

  it("treats an unreadable list of stores as an error worth retrying", async () => {
    for (const [token, stores] of [["account-key-junk", null], ["account-key-bad-id", [{ id: "7001" }]]] as const) {
      const printful = new FakePrintful();
      const result = await sendToPrintful(paid(), { settings: { ...SETTINGS, token }, fetch: accountWideKey(printful.fetch, stores).fetch });
      assert.equal(result.status, "failed");
      if (result.status === "failed") assert.equal(result.retry, true);
      assert.equal(printful.posts.length, 0);
    }
  });

  it("never asks for the store when PRINTFUL_STORE_ID is set", async () => {
    const printful = new FakePrintful();
    const key = accountWideKey(printful.fetch, [{ id: 7001 }]);
    const result = await sendToPrintful(paid(), { settings: { ...SETTINGS, token: "account-key-set", storeId: "12345" }, fetch: key.fetch });
    assert.equal(result.status, "sent");
    assert.ok(key.calls.every((call) => call.store === "12345"));
  });

  it("asks nothing more of a key tied to one store", async () => {
    const paths: string[] = [];
    const printful = new FakePrintful();
    const response = await printfulFetch({ token: "store-key" }, async (url, init) => {
      paths.push(new URL(url).pathname);
      return printful.fetch(url, init);
    }, "/orders/@nothing", { method: "GET", timeoutMs: 1000 });
    assert.equal(response.status, 404);
    assert.deepEqual(paths, ["/orders/@nothing"]);
  });
});

/* ------------------------------------------------------------------ no key in logs or emails */

describe("Printful's error text never carries the key or a secret into a log or the owner's email", () => {
  // A key with characters that URL-encoding changes, so both spellings are tested.
  const KEY = "pf-live+Key/with=chars0123456789";
  const FILES_TOKEN = "github_pat_print-files-0123456789abcdef";
  const settings: PrintfulSettings = { ...SETTINGS, token: KEY, printFilesToken: FILES_TOKEN };

  /** Printful finds no order, then refuses the new one, quoting back the key, the token and the file link. */
  const echoingPrintful = async (url: string, init: RequestInit): Promise<Response> => {
    const { pathname } = new URL(url);
    if (init.method === "GET") return new Response(JSON.stringify({ code: 404, result: "Not Found" }), { status: 404 });
    const body = JSON.parse(String(init.body)) as { items: Array<{ files?: Array<{ url?: string }> }> };
    const link = body.items[0].files?.[0]?.url ?? "";
    assert.match(link, /sig=/, "the test needs a signed print-file link to echo");
    const message =
      `Recipient: invalid zip. Request to ${pathname} with Authorization: Bearer ${KEY} ` +
      `(token=${encodeURIComponent(KEY)}, files ${FILES_TOKEN}) could not fetch ${link}`;
    return new Response(JSON.stringify({ code: 400, result: message, error: { reason: "BadRequest", message } }), { status: 400 });
  };

  const forEmail = (): Order => ({
    ...paid(),
    shippingAddress: ADDRESS,
    source: "a-ok-shop-catalog",
    createdAt: new Date("2026-12-14T10:00:00Z"),
    amountSubtotal: 3000,
    amountShipping: 999,
    amountTax: 0,
    amountTotal: 3999,
  });

  /** Everything the shop writes from a failed send: the log line, the retry error and both owner emails. */
  function everythingWritten(result: FulfilmentResult): string {
    assert.equal(result.status, "failed");
    if (result.status !== "failed") return "";
    const now = new Date("2026-12-14T10:05:00Z");
    const retryUntil = new Date("2026-12-15T10:00:00Z");
    const alert = ownerAlertEmail(forEmail(), result, retryUntil, now);
    const gaveUp = printfulGaveUpEmail(forEmail(), result, retryUntil);
    return [
      `Printful for ${forEmail().sessionId}: failed: ${result.reason}`,
      errorForLog(new Error(`Printful order not made yet, Stripe will retry: ${result.reason}`)),
      alert.subject,
      alert.text,
      alert.html,
      gaveUp.subject,
      gaveUp.text,
      gaveUp.html,
    ].join("\n");
  }

  function assertNoSecret(written: string) {
    for (const secret of [KEY, encodeURIComponent(KEY), FILES_TOKEN]) {
      assert.ok(!written.includes(secret), `"${secret}" reached a log line or email`);
    }
    assert.doesNotMatch(written, /sig(=|%3D|\\u003D)[A-Za-z0-9_-]{8,}/i, "a print-file link's signature reached a log line or email");
  }

  /** Printful finds no order, then answers the new one with this text, made from the order's file link. */
  const rawPrintful =
    (status: number, answer: (link: string) => string) =>
    async (_url: string, init: RequestInit): Promise<Response> => {
      if (init.method === "GET") return new Response(JSON.stringify({ code: 404, result: "Not Found" }), { status: 404 });
      const body = JSON.parse(String(init.body)) as { items: Array<{ files?: Array<{ url?: string }> }> };
      const link = body.items[0].files?.[0]?.url ?? "";
      assert.match(link, /&sig=/, "the test needs a signed print-file link to echo");
      return new Response(answer(link), { status });
    };

  it("masks them in a refusal, and keeps the rest of Printful's text for the owner", async () => {
    const result = await sendToPrintful(paid(), { settings, fetch: echoingPrintful });
    const written = everythingWritten(result);
    assertNoSecret(written);
    if (result.status !== "failed") return;
    assert.equal(result.retry, false);
    assert.match(result.reason, /^Printful POST \/orders: 400 Recipient: invalid zip\./);
    assert.match(result.reason, /Bearer <key> \(token=<key>, files <print-files token>\)/);
    assert.match(result.reason, /print-file\?path=merch%2F[^&\s]+&sig=<signature>/, "the file's path stays, so the owner knows which file");
    assert.match(written, /Sending it to Printful failed: Printful POST \/orders: 400 Recipient: invalid zip/);
  });

  it("masks them when Printful doesn't answer and the connection error quotes the key", async () => {
    const unreachable = async (): Promise<Response> => {
      throw new Error(`connect ECONNREFUSED api.printful.com (Authorization: Bearer ${KEY})`);
    };
    const result = await sendToPrintful(paid(), { settings, fetch: unreachable });
    assertNoSecret(everythingWritten(result));
    if (result.status !== "failed") return;
    assert.equal(result.retry, true);
    assert.match(result.reason, /^Printful didn't answer GET \/orders\/@pi_\w+: connect ECONNREFUSED api\.printful\.com \(Authorization: Bearer <key>\)$/);
  });

  it("masks a key that the 200-character cut of Printful's raw text would split", async () => {
    // Not JSON, so the shop keeps the first 200 characters: the key starts 9 characters before the cut.
    const result = await sendToPrintful(paid(), { settings, fetch: rawPrintful(500, () => `${"x".repeat(190)} ${KEY}`) });
    assertNoSecret(everythingWritten(result));
    if (result.status !== "failed") return;
    assert.ok(!result.reason.includes(KEY.slice(0, 6)), `the key's first part reached the reason: ${result.reason}`);
    assert.match(result.reason, /^Printful POST \/orders: 500 x{190} <key>$/);
  });

  it("masks a link signature that the 200-character cut would leave too short to recognise", async () => {
    const result = await sendToPrintful(paid(), {
      settings,
      fetch: rawPrintful(502, (link) => {
        const at = link.indexOf("&sig=");
        assert.ok(at < 180, "the link's path must fit before the cut for this test");
        // Ten characters of the signature fall before the cut.
        return `${"x".repeat(200 - at - "&sig=".length - 10)}${link}`;
      }),
    });
    assertNoSecret(everythingWritten(result));
    if (result.status !== "failed") return;
    assert.match(result.reason, /print-file\?path=merch%2F[^&\s]+&sig=<sig/, "the file's path stays, so the owner knows which file");
  });

  it("masks a link signature that Printful's raw text writes escaped", async () => {
    // JSON with no message, so the shop keeps Printful's raw text, here with "&" and "/" escaped.
    const answer = (link: string) => JSON.stringify({ code: 400, result: { url: link } }).replace(/&/g, "\\u0026").replace(/\//g, "\\/");
    const result = await sendToPrintful(paid(), { settings, fetch: rawPrintful(400, answer) });
    assertNoSecret(everythingWritten(result));
    if (result.status !== "failed") return;
    assert.match(result.reason, /print-file\?path=merch%2F[^\\\s]+\\u0026sig=<signature>/, "the file's path stays, so the owner knows which file");
  });

  it("masks a link signature however the link is escaped, and only a signature", () => {
    const SIG = "AbCdEfGhIjKlMnOpQrStUv_-0123456789";
    const cases: Array<[string, string]> = [
      [`?path=a.png&sig=${SIG}`, "?path=a.png&sig=<signature>"],
      [`?path=a.png\\u0026sig=${SIG}`, "?path=a.png\\u0026sig=<signature>"],
      [`?path=a.png\\u0026sig\\u003d${SIG}`, "?path=a.png\\u0026sig\\u003d<signature>"],
      [`?path=a.png&amp;sig=${SIG}`, "?path=a.png&amp;sig=<signature>"],
      [`%3Fpath%3Da.png%26sig%3D${SIG}`, "%3Fpath%3Da.png%26sig%3D<signature>"],
      [`sig=${SIG} at the start`, "sig=<signature> at the start"],
      [`%253Fpath%253Da.png%2526sig%253D${SIG}`, "%253Fpath%253Da.png%2526sig%253D<signature>"],
      [`?path=a.png&amp;sig&#61;${SIG}`, "?path=a.png&amp;sig&#61;<signature>"],
      [`?path=a.png&amp;sig&#x3d;${SIG}`, "?path=a.png&amp;sig&#x3d;<signature>"],
      [`?path=a.png&Sig=${SIG}`, "?path=a.png&Sig=<signature>"],
      [`?path=a.png&SIG=${SIG}`, "?path=a.png&SIG=<signature>"],
      [`"error":"bad link\\nsig=${SIG}"`, `"error":"bad link\\nsig=<signature>"`],
      // Not a signature: "sig" inside a word, or too short to be one.
      [`design=${SIG}`, `design=${SIG}`],
      [`msig=${SIG}`, `msig=${SIG}`],
      [`Signature=${SIG}`, `Signature=${SIG}`],
      ["?path=a.png&sig=short", "?path=a.png&sig=short"],
    ];
    for (const [text, masked] of cases) assert.equal(maskPrintfulSecrets(text, settings), masked, text);
  });

  describe("with the buyer's gift note in Printful's text", () => {
    // A note that holds what looks like a link signature: masking it first used to stop the note
    // from being found, and its other words reached the log and the owner's email.
    const NOTE = "Happy birthday Zebulon! sig=AbCdEfGhIjKlMnOpQrStUv xoxo, Quillfeather";
    const withNote = (giftMessage: string) => ({ ...paid(), giftMessage });

    function assertNoNote(written: string, note: string) {
      for (const word of note.split(/\W+/).filter((word) => word.length >= 4)) {
        assert.ok(!written.includes(word), `"${word}" from the gift note reached a log line or email:\n${written}`);
      }
    }

    it("replaces the whole note in Printful's raw text, even one that holds a signature", async () => {
      const result = await sendToPrintful(withNote(NOTE), {
        settings,
        fetch: rawPrintful(400, (link) => `<html>Bad packing slip "${NOTE}" for ${link}</html>`),
      });
      const written = everythingWritten(result);
      assertNoSecret(written);
      assertNoNote(written, NOTE);
      if (result.status !== "failed") return;
      assert.match(result.reason, /^Printful POST \/orders: 400 <html>Bad packing slip "\[gift note\]" for https:\/\/\S+&sig=<sig/);
    });

    it("replaces the whole note when Printful's raw text escapes it as JSON", async () => {
      const answer = () => JSON.stringify({ code: 400, result: { packing_slip: { message: NOTE } } });
      const result = await sendToPrintful(withNote(NOTE), { settings, fetch: rawPrintful(400, answer) });
      assertNoNote(everythingWritten(result), NOTE);
      if (result.status !== "failed") return;
      assert.match(result.reason, /"message":"\[gift note\]"/);
    });

    it("replaces the whole note in Printful's error message, and masks the link beside it", async () => {
      const fetch = rawPrintful(400, (link) => {
        const message = `Packing slip "${NOTE}" refused for ${link}`;
        return JSON.stringify({ code: 400, result: message, error: { reason: "BadRequest", message } });
      });
      const result = await sendToPrintful(withNote(NOTE), { settings, fetch });
      const written = everythingWritten(result);
      assertNoSecret(written);
      assertNoNote(written, NOTE);
      if (result.status !== "failed") return;
      assert.match(result.reason, /Packing slip "\[gift note\]" refused for \S+&sig=<signature>&v=order-pi_\w+$/);
    });

    it("hides the whole key when the note happens to stand inside it", async () => {
      // Taking the note out first would split the key, and neither half would then be masked.
      const inKey = KEY.slice(12, 26);
      const result = await sendToPrintful(withNote(inKey), { settings, fetch: echoingPrintful });
      const written = everythingWritten(result);
      assertNoSecret(written);
      for (const part of [KEY.slice(0, 12), KEY.slice(26)]) {
        assert.ok(!written.includes(part), `part of the key, "${part}", reached a log line or email`);
      }
      if (result.status !== "failed") return;
      assert.match(result.reason, /Bearer \[gift note\] \(token=<key>, files <print-files token>\)/);
    });

    it("keeps the rest of the text, and a note too short to search for", () => {
      assert.equal(
        maskPrintfulSecrets(`slip "${NOTE}" and ${KEY}`, settings, NOTE),
        'slip "[gift note]" and <key>'
      );
      assert.equal(maskPrintfulSecrets("Hi! bad zip", settings, "Hi!"), "Hi! bad zip");
      assert.equal(maskPrintfulSecrets("bad zip", settings, undefined), "bad zip");
    });
  });

  it("masks a secret that holds another whole, and skips an empty one", () => {
    assert.equal(maskSecrets("a abc b", [["<short>", "abc"], ["<long>", "a abc b"]]), "<long>");
    assert.equal(maskSecrets("abc", [["<empty>", ""], ["<unset>", undefined]]), "abc");
  });

  it("leaves text without a secret as it was", () => {
    const text = "Printful POST /orders: 400 Recipient: invalid zip";
    assert.equal(maskPrintfulSecrets(text, settings), text);
    assert.equal(maskPrintfulSecrets(text, { token: undefined, printFilesToken: undefined }), text);
  });
});
