import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readPrintAreas, soldPrintfulVariants, type SoldVariant } from "../app/lib/printful-print-areas";
import { GET, fetchCache } from "../app/api/printful/print-areas/route";
import robots from "../app/robots";
import sitemap from "../app/sitemap";

const TOKEN = "test-token+areas/0123456789";
const FILES_TOKEN = "test-files-token-0123456789";
const SETTINGS = { token: TOKEN, printFilesToken: FILES_TOKEN };

/* A made-up Printful. The answers' shapes follow Printful's v1 docs; every number here is invented. */

const TEE: SoldVariant[] = [
  { id: 101, color: "Black", size: "S" },
  { id: 102, color: "Black", size: "L" },
  { id: 103, color: "White", size: "L" },
];
const CAP: SoldVariant[] = [{ id: 201, color: "Black", size: null }];

type FakeProduct = { title: string; files: unknown[]; variants: number[]; printfiles: unknown };

const PRODUCTS: Record<number, FakeProduct> = {
  7: {
    title: "Made-up Tee",
    files: [
      { id: "default", type: "front", title: "Front print", additional_price: null, options: [{ id: "secret_option" }] },
      { id: "front_large", type: "front_large", title: "Large front print", additional_price: "5.95" },
    ],
    // 199 is a Printful variant the shop doesn't sell.
    variants: [101, 102, 103, 199],
    printfiles: {
      product_id: 7,
      available_placements: { front: "Front print", front_large: "Large front print", back: "Back print" },
      printfiles: [
        { printfile_id: 1, width: 1800, height: 2400, dpi: 150, fill_mode: "fit", can_rotate: false },
        { printfile_id: 2, width: 2250, height: 2700, dpi: 150, fill_mode: "cover", can_rotate: false },
      ],
      variant_printfiles: [
        { variant_id: 101, placements: { front: 1, back: 1 } },
        { variant_id: 102, placements: { front: 1, front_large: 2, back: 1 } },
        { variant_id: 103, placements: { front: 1, front_large: 2, back: 1 } },
        { variant_id: 199, placements: { front: 1 } },
      ],
      account_note: "not for callers",
    },
  },
  8: {
    title: "Made-up Cap",
    files: [],
    variants: [201],
    printfiles: {
      product_id: 8,
      available_placements: { embroidery_front: "Front" },
      printfiles: [{ printfile_id: 9, width: 1650, height: 600, dpi: 300, fill_mode: "fit", can_rotate: false }],
      variant_printfiles: [{ variant_id: 201, placements: { embroidery_front: 9 } }],
    },
  },
};

const ok = (result: unknown) => new Response(JSON.stringify({ code: 200, result }), { status: 200 });

/** Answers like Printful, or with `instead` for the paths it returns a response for. */
function fakePrintful(products: Record<number, FakeProduct> = PRODUCTS, instead: (path: string) => Response | null = () => null) {
  const calls: Array<{ method: string; path: string; headers: Record<string, string>; body: unknown }> = [];
  const fetchImpl = async (url: string, init: RequestInit) => {
    const { origin, pathname, search } = new URL(url);
    assert.equal(origin, "https://api.printful.com");
    const path = pathname + search;
    calls.push({ method: String(init.method), path, headers: init.headers as Record<string, string>, body: init.body });
    const special = instead(path);
    if (special) return special;
    const [, kind, id] = /^\/(products\/variant|products|mockup-generator\/printfiles)\/(\d+)$/.exec(path) ?? [];
    const productId = kind === "products/variant" ? Object.keys(products).map(Number).find((key) => products[key].variants.includes(Number(id))) : Number(id);
    const product = productId === undefined ? undefined : products[productId];
    if (!kind || !product) return new Response(JSON.stringify({ code: 404, result: "Not found" }), { status: 404 });
    if (kind === "mockup-generator/printfiles") return ok(product.printfiles);
    const about = { id: productId, title: product.title, currency: "USD", files: product.files };
    if (kind === "products") return ok({ product: about, variants: product.variants.map((variant) => ({ id: variant, product_id: productId })) });
    return ok({ variant: { id: Number(id), product_id: productId }, product: about });
  };
  return { calls, fetchImpl };
}

describe("soldPrintfulVariants", () => {
  it("finds the shop's variants from the catalog, once each, less those off sale", () => {
    const sold = soldPrintfulVariants();
    assert.ok(sold.length > 50);
    assert.equal(new Set(sold.map((variant) => variant.id)).size, sold.length);
    assert.deepEqual(sold.find((variant) => variant.id === 4018), { id: 4018, color: "Black", size: "L" });
    // White XS on the Bella + Canvas 3001 is off sale.
    assert.ok(!sold.some((variant) => variant.color === "White" && variant.size === "XS"));
  });
});

describe("readPrintAreas", () => {
  it("gives each variant's areas by placement, in inches beside Printful's numbers and words", async () => {
    const printful = fakePrintful();
    const before = Date.now();
    const { answer, log } = await readPrintAreas(SETTINGS, printful.fetchImpl, [...TEE, ...CAP]);
    assert.ok(answer.status === "ok");
    const { readAt, ...rest } = answer;
    assert.ok(Date.parse(readAt) >= before && Date.parse(readAt) <= Date.now(), readAt);
    const front = { widthInches: 12, heightInches: 16, widthPixels: 1800, heightPixels: 2400, dpi: 150, fillMode: "fit", canRotate: false, printfileId: 1 };
    const large = { widthInches: 15, heightInches: 18, widthPixels: 2250, heightPixels: 2700, dpi: 150, fillMode: "cover", canRotate: false, printfileId: 2 };
    assert.deepEqual(rest, {
      status: "ok",
      products: [
        {
          productId: 7,
          name: "Made-up Tee",
          placementLabels: { front: "Front print", front_large: "Large front print", back: "Back print" },
          filePrices: [
            { id: "default", type: "front", title: "Front print", additionalPrice: null },
            { id: "front_large", type: "front_large", title: "Large front print", additionalPrice: "5.95" },
          ],
          currency: "USD",
          areas: [
            { sizes: ["S"], placements: { front, back: front }, variants: [TEE[0]] },
            { sizes: ["L"], placements: { front, front_large: large, back: front }, variants: [TEE[1], TEE[2]] },
          ],
        },
        {
          productId: 8,
          name: "Made-up Cap",
          placementLabels: { embroidery_front: "Front" },
          filePrices: [],
          currency: "USD",
          areas: [
            {
              sizes: [],
              placements: {
                embroidery_front: { widthInches: 5.5, heightInches: 2, widthPixels: 1650, heightPixels: 600, dpi: 300, fillMode: "fit", canRotate: false, printfileId: 9 },
              },
              variants: CAP,
            },
          ],
        },
      ],
      notRead: [],
    });
    assert.deepEqual(log, []);
  });

  it("only reads, three calls to a blank however many variants it has", async () => {
    const printful = fakePrintful();
    await readPrintAreas({ ...SETTINGS, storeId: "12345" }, printful.fetchImpl, [...TEE, ...CAP]);
    assert.deepEqual(
      printful.calls.map((call) => call.path),
      ["/products/variant/101", "/products/7", "/mockup-generator/printfiles/7", "/products/variant/201", "/products/8", "/mockup-generator/printfiles/8"]
    );
    for (const call of printful.calls) {
      assert.equal(call.method, "GET");
      assert.equal(call.body, undefined);
      assert.equal(call.headers.Authorization, `Bearer ${TOKEN}`);
      assert.equal(call.headers["X-PF-Store-Id"], "12345");
    }
  });

  it("asks nothing of Printful without the key", async () => {
    const printful = fakePrintful();
    const { answer } = await readPrintAreas({}, printful.fetchImpl, TEE);
    assert.deepEqual(answer, { status: "not-configured", reason: "PRINTFUL_API_TOKEN isn't set" });
    assert.equal(printful.calls.length, 0);
  });

  it("stops at once when Printful refuses the key, and masks both keys in the log", async () => {
    const message = `Bad key ${TOKEN} / ${encodeURIComponent(TOKEN)} / ${FILES_TOKEN}`;
    const printful = fakePrintful(PRODUCTS, () => new Response(JSON.stringify({ code: 401, error: { message } }), { status: 401 }));
    const { answer, log } = await readPrintAreas(SETTINGS, printful.fetchImpl, [...TEE, ...CAP]);
    assert.deepEqual(answer, { status: "error", reason: "Printful refused the request (HTTP 401)" });
    assert.equal(printful.calls.length, 1);
    assert.match(log.join("\n"), /401: .*Bad key <key> \/ <key> \/ <print-files token>/);
    for (const value of [TOKEN, encodeURIComponent(TOKEN), FILES_TOKEN]) assert.ok(!log.join("\n").includes(value));
  });

  it("keeps what it read when Printful turns it away part-way", async () => {
    const printful = fakePrintful(PRODUCTS, (path) => (path === "/products/variant/201" ? new Response("slow down", { status: 429 }) : null));
    const { answer } = await readPrintAreas(SETTINGS, printful.fetchImpl, [...TEE, ...CAP]);
    assert.equal(answer.status, "partial");
    if (answer.status !== "partial") return;
    assert.deepEqual(answer.products.map((product) => product.productId), [7]);
    assert.deepEqual(answer.notRead, [{ reason: "Printful refused the request (HTTP 429)", variants: CAP }]);
  });

  it("goes on to the next blank when Printful has no answer for one", async () => {
    const printful = fakePrintful(PRODUCTS, (path) => (path === "/mockup-generator/printfiles/7" ? new Response("{}", { status: 404 }) : null));
    const { answer } = await readPrintAreas(SETTINGS, printful.fetchImpl, [...TEE, ...CAP]);
    assert.equal(answer.status, "partial");
    if (answer.status !== "partial") return;
    assert.deepEqual(answer.products.map((product) => product.productId), [8]);
    assert.deepEqual(answer.notRead, [{ reason: "Printful refused the request (HTTP 404)", variants: TEE }]);
    assert.equal(printful.calls.length, 6);
  });

  it("names the variants Printful gives no areas for, and an area whose size can't be read", async () => {
    const tee = PRODUCTS[7];
    const printfiles = {
      available_placements: [],
      printfiles: [
        { printfile_id: 1, width: 1800, height: 2400, dpi: 150, fill_mode: "fit", can_rotate: false },
        { printfile_id: 2, width: 2250, height: 2700, dpi: 0 },
      ],
      variant_printfiles: [
        { variant_id: 101, placements: { front: 1 } },
        { variant_id: 102, placements: { front: 1, front_large: 2, back: 77 } },
      ],
    };
    const printful = fakePrintful({ 7: { ...tee, printfiles } });
    const { answer, log } = await readPrintAreas(SETTINGS, printful.fetchImpl, TEE);
    assert.equal(answer.status, "partial");
    if (answer.status !== "partial") return;
    assert.deepEqual(answer.notRead, [{ reason: "Printful gives no clear print areas for these", variants: [TEE[2]] }]);
    const [, second] = answer.products[0].areas;
    assert.equal(second.placements.front?.widthInches, 12);
    assert.equal(second.placements.front_large, null);
    assert.equal(second.placements.back, null);
    assert.match(log.join("\n"), /print file that can't be read: .*2250/);
  });

  it("gives no size where Printful's answer is empty, or says two things", async () => {
    const area = { width: 1800, height: 2400, dpi: 150, fill_mode: "fit", can_rotate: false };
    const printfiles = {
      available_placements: {},
      printfiles: [
        { printfile_id: 1, ...area },
        { printfile_id: 1, ...area },
        { printfile_id: 2, ...area },
        { printfile_id: 2, ...area, width: 2250 },
      ],
      variant_printfiles: [
        { variant_id: 101, placements: {} },
        { variant_id: 102, placements: { front: 1 } },
        { variant_id: 102, placements: { front: 1, back: 1 } },
        { variant_id: 103, placements: { front: 1, front_large: 2 } },
        { variant_id: 103, placements: { front: 1, front_large: 2 } },
      ],
    };
    const printful = fakePrintful({ 7: { ...PRODUCTS[7], printfiles } });
    const { answer } = await readPrintAreas(SETTINGS, printful.fetchImpl, TEE);
    assert.ok(answer.status === "partial");
    assert.deepEqual(answer.notRead, [{ reason: "Printful gives no clear print areas for these", variants: [TEE[0], TEE[1]] }]);
    assert.equal(answer.products[0].areas.length, 1);
    // The same thing said twice still counts; two sizes for one print file don't.
    assert.equal(answer.products[0].areas[0].placements.front?.widthInches, 12);
    assert.equal(answer.products[0].areas[0].placements.front_large, null);
  });

  for (const [name, body] of [
    ["an HTML page", "<html>maintenance</html>"],
    ["an empty body", ""],
    ["a null result", JSON.stringify({ code: 200, result: null })],
    ["a list", JSON.stringify([1, 2])],
    ["another shape", JSON.stringify({ code: 200, result: { data: [] } })],
  ]) {
    for (const path of ["/products/variant/101", "/products/7", "/mockup-generator/printfiles/7"]) {
      // Without the product's own variant list, the other sizes are simply looked up one by one.
      if (name === "another shape" && path === "/products/7") continue;
      it(`gives no made-up areas when ${path} answers OK with ${name}`, async () => {
        const printful = fakePrintful(PRODUCTS, (asked) => (asked === path ? new Response(body, { status: 200 }) : null));
        const { answer } = await readPrintAreas(SETTINGS, printful.fetchImpl, [TEE[0]]);
        assert.deepEqual(answer, { status: "error", reason: "Printful's answer couldn't be read" });
      });
    }
  }

  it("reports Printful not answering", async () => {
    const { answer } = await readPrintAreas(SETTINGS, async () => { throw new Error("network down"); }, TEE);
    assert.deepEqual(answer, { status: "error", reason: "Printful didn't answer" });
  });

  it("stops after 15 blanks and names the variants not asked for", async () => {
    const sold = Array.from({ length: 40 }, (_, i) => ({ id: 1000 + i, color: null, size: "S" }));
    const printfiles = PRODUCTS[8].printfiles as object;
    const many = Object.fromEntries(
      sold.map(({ id }) => [
        id,
        { ...PRODUCTS[8], variants: [id], printfiles: { ...printfiles, variant_printfiles: [{ variant_id: id, placements: { embroidery_front: 9 } }] } },
      ])
    );
    const printful = fakePrintful(many);
    const { answer } = await readPrintAreas(SETTINGS, printful.fetchImpl, sold);
    assert.equal(printful.calls.length, 45);
    assert.ok(answer.status === "partial");
    assert.equal(answer.products.length, 15);
    assert.deepEqual(answer.notRead.map(({ variants }) => variants), [sold.slice(15)]);
  });
});

/*
 * These call the route's own function, so they see the headers it sends, but not what Next does around
 * it. That Next saves none of Printful's replies shows only on the built site.
 */
describe("/api/printful/print-areas", () => {
  const KEYS = ["PRINTFUL_API_TOKEN", "PRINT_FILES_GITHUB_TOKEN", "PRINTFUL_STORE_ID", "REDIS_URL"] as const;
  const saved: Partial<Record<(typeof KEYS)[number], string>> = {};
  const realFetch = globalThis.fetch;
  const realNow = Date.now;
  const realLog = { log: console.log, warn: console.warn, error: console.error };
  let logged: string[] = [];
  let clock = realNow();

  beforeEach(() => {
    for (const key of KEYS) saved[key] = process.env[key];
    delete process.env.REDIS_URL;
    delete process.env.PRINTFUL_STORE_ID;
    process.env.PRINTFUL_API_TOKEN = TOKEN;
    process.env.PRINT_FILES_GITHUB_TOKEN = FILES_TOKEN;
    // Each test starts in a fresh ten minutes of the call limit.
    clock += 700_000;
    Date.now = () => clock;
    logged = [];
    for (const level of ["log", "warn", "error"] as const) {
      console[level] = (...args: unknown[]) => void logged.push(args.map(String).join(" "));
    }
  });

  afterEach(() => {
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    globalThis.fetch = realFetch;
    Date.now = realNow;
    Object.assign(console, realLog);
  });

  /** A Printful where every variant the shop sells belongs to one made-up product. */
  function shopPrintful(instead?: (path: string) => Response | null) {
    const ids = soldPrintfulVariants().map((variant) => variant.id);
    const variant_printfiles = ids.map((id) => ({ variant_id: id, placements: { front: 1 } }));
    const printfiles = { ...(PRODUCTS[7].printfiles as object), variant_printfiles };
    const printful = fakePrintful({ 7: { ...PRODUCTS[7], variants: ids, printfiles } }, instead);
    globalThis.fetch = printful.fetchImpl as typeof fetch;
    return printful;
  }

  it("answers for every variant on sale, unlisted, with nothing but print areas, and lets a web cache keep it six hours", async () => {
    shopPrintful();
    const response = await GET();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "public, max-age=300, s-maxage=21600");
    assert.equal(response.headers.get("x-robots-tag"), "noindex");
    const text = await response.text();
    const answer = JSON.parse(text);
    assert.equal(answer.status, "ok");
    assert.equal(answer.products[0].areas[0].variants.length, soldPrintfulVariants().length);
    // Fields Printful adds that the shop didn't ask for stay out.
    assert.doesNotMatch(text, /not for callers|secret_option/);
    for (const value of [TOKEN, encodeURIComponent(TOKEN), FILES_TOKEN]) assert.ok(!(text + logged.join("\n")).includes(value));
  });

  it("keeps the keys and Printful's error text out of the answer, and tells web caches not to keep a failure", async () => {
    shopPrintful(() => new Response(JSON.stringify({ code: 403, error: { message: `Scope missing for ${TOKEN}` } }), { status: 403 }));
    const response = await GET();
    assert.equal(response.status, 502);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-robots-tag"), "noindex");
    const text = await response.text();
    assert.deepEqual(JSON.parse(text), { status: "error", reason: "Printful refused the request (HTTP 403)" });
    assert.match(logged.join("\n"), /Scope missing for <key>/);
    assert.ok(!logged.join("\n").includes(TOKEN));
  });

  it("keeps Printful's error text out of a partial answer too, and tells web caches not to keep it", async () => {
    const [first] = soldPrintfulVariants();
    shopPrintful((path) => (path === `/products/variant/${first.id}` ? new Response(`No such thing, ${TOKEN}`, { status: 404 }) : null));
    const response = await GET();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const text = await response.text();
    const answer = JSON.parse(text);
    assert.equal(answer.status, "partial");
    assert.deepEqual(answer.notRead, [{ reason: "Printful refused the request (HTTP 404)", variants: [first] }]);
    assert.ok(!text.includes("No such thing") && !text.includes(TOKEN));
  });

  it("is unavailable without the key", async () => {
    delete process.env.PRINTFUL_API_TOKEN;
    const printful = shopPrintful();
    const response = await GET();
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(printful.calls.length, 0);
  });

  it("allows two reads per ten minutes, then asks Printful nothing", async () => {
    const printful = shopPrintful();
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await GET()).status);
    assert.deepEqual(statuses, [200, 200, 429, 429]);
    assert.equal(printful.calls.length, 6);
  });

  it("asks Next to save none of Printful's replies", () => {
    assert.equal(fetchCache, "force-no-store");
  });

  it("takes no input, and stands in no sitemap", async () => {
    assert.equal(GET.length, 0);
    assert.doesNotMatch(JSON.stringify(await sitemap()), /print-areas/);
    assert.doesNotMatch(JSON.stringify(robots()), /print-areas/);
  });
});
