import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type Stripe from "stripe";
import { NextRequest } from "next/server";
import { getAllProducts, getProductByHandle, type SimpleProduct } from "@/app/lib/catalog";
import { createStoreCheckoutSession, quoteStoreCheckout, type CartItemInput } from "@/app/lib/store-checkout";
import { getClothingSizes, isClothing, sizesInColor } from "@/app/lib/sizes";
import {
  buildHomeMarkdown,
  buildLlmsTxt,
  buildProductJsonLd,
  buildProductMarkdown,
} from "@/app/lib/agent-docs";
import { agentsShippingLine, buildAgentsGuide } from "@/app/lib/agents-page";
import { teamShippingLine } from "@/app/lib/team-orders";
import {
  agentDeliveryLines,
  checkoutDeliveryNote,
  deliveryTime,
  orderEmailDeliveryLine,
  thankYouDeliverySteps,
} from "@/app/lib/delivery-time";
import { POST as catalogCheckout } from "@/app/api/catalog/checkout/route";
import { POST as agentCheckout } from "@/app/api/acp/checkout/route";
import { POST as mppPurchase } from "@/app/api/mpp/purchase/route";
import { GET as visitorCountry } from "@/app/api/visitor-country/route";

/*
 * Everything a shopper or an agent is told or charged, gathered in one place, so a test can check
 * that a change leaves it all exactly as it was (tests/europe-off.test.ts compares each output with
 * the saved copy in tests/fixtures/shop-outputs-before-europe/, first taken from main before the
 * Europe settings were added). Each output is kept as its exact text, one file per output, so a
 * failing name points at one file, a pull request's diff shows the very words that changed, and two
 * pull requests that change different outputs, or different lines of one, merge without a clash.
 */

/*
 * The day the date-bound outputs are taken at. The agents' home page lists products put on sale in the 31 days
 * before today, so with the real clock its fingerprint would change as products age, with no code change.
 */
const FINGERPRINT_DAY = new Date("2026-12-09T12:00:00Z");

/** Runs `build` as if the clock read `at` (new Date() and Date.now()), then puts the real clock back. */
function atClock<T>(at: Date, build: () => T): T {
  const RealDate = globalThis.Date;
  const fixed = at.getTime();
  class FixedDate extends RealDate {
    constructor(...args: [] | [string | number | Date]) {
      super(args.length === 0 ? fixed : args[0]);
    }
    static now(): number {
      return fixed;
    }
  }
  globalThis.Date = FixedDate as DateConstructor;
  try {
    return build();
  } finally {
    globalThis.Date = RealDate;
  }
}

/**
 * The agents' home page with its featured designs in the order they were drafted. After its hand-set ones, the page
 * itself puts the latest on sale first (tests/home-page-full.test.ts checks that), and a waiting product's launch time is set only as it goes on
 * sale, so in the page's own order this saved copy would change with every launch, with no word of it changed.
 */
function homeMarkdownInDraftOrder(): string {
  const drafted = new Map(getAllProducts().map((product) => [product.handle, Date.parse(product.createdAt)]));
  const draftedAt = (line: string) => drafted.get(/\/products\/([^)]+)\.md\)/.exec(line)?.[1] ?? "");
  const lines = buildHomeMarkdown().split("\n");
  const inOrder = lines.filter((line) => draftedAt(line) !== undefined).sort((a, b) => draftedAt(b)! - draftedAt(a)!);
  return lines.map((line) => (draftedAt(line) === undefined ? line : inOrder.shift()!)).join("\n");
}

type Option = { name: string; value: string };
const optionOf = (node: { selectedOptions?: Option[] | null }, name: string) =>
  node.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;

/** One cart line for each colour a product sells, in the first size checkout takes for it. */
export function oneLinePerColour(product: SimpleProduct): Array<{ color: string; item: CartItemInput }> {
  const nodes = product.variants.edges.map((edge) => edge.node);
  const colours = Array.from(new Set(nodes.filter((n) => n.availableForSale).map((n) => optionOf(n, "color") ?? "")));
  const sized = nodes.map((n) => ({ color: optionOf(n, "color"), size: optionOf(n, "size"), available: n.availableForSale }));
  return colours.map((color) => {
    const variant = nodes.find((n) => n.availableForSale && (optionOf(n, "color") ?? "") === color)!;
    const size = isClothing(product.productType, product.tags)
      ? sizesInColor(getClothingSizes(product), sized, color || undefined)[0]
      : undefined;
    return { color, item: { variantId: variant.id, quantity: 1, size, color: color || undefined } };
  });
}

/** A Stripe stand-in that hands back the parameters checkout would send. */
function capturingStripe() {
  const sent: Stripe.Checkout.SessionCreateParams[] = [];
  const stripe = {
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams) => {
          sent.push(params);
          return { id: "cs_test", url: "https://checkout.stripe.test/cs_test", status: "open" };
        },
        list: async () => ({ data: [] }),
      },
    },
  } as unknown as Stripe;
  return { stripe, sent };
}

function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

/**
 * An output as the text that is saved and compared: a string exactly as it is, anything else as JSON
 * with one field per line. Text starts with "T", JSON with "J", so the two can never be confused.
 */
const fingerprint = (value: unknown) => (typeof value === "string" ? `T${value}` : `J${JSON.stringify(value, null, 2)}\n`);

const address = (country: string) => ({
  name: "Test Buyer",
  address: { line1: "1 Test St", city: "Testville", state: "TS", postal_code: "12345", country },
});

/** Runs with Stripe's secret unset (dry runs and the payment challenge need none), as the tests do. */
async function withEnv<T>(env: Record<string, string | undefined>, run: () => Promise<T>): Promise<T> {
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

/** Every output, by name, as its exact text (see `fingerprint`). */
export async function shopOutputs(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const products = getAllProducts();

  for (const product of products) {
    for (const { color, item } of oneLinePerColour(product)) {
      // A product with no colour (the Desk Kit, a download) is saved under "one".
      const key = `${product.handle}:${color || "one"}`;
      out[`quote:${key}`] = fingerprint(quoteStoreCheckout([item], { country: null, buyerCountry: "US" }));
      const { stripe, sent } = capturingStripe();
      // A US shopper, as the shop's own cart says (a download is sold only to a buyer the shop places in the US or Canada).
      await createStoreCheckoutSession(stripe, [item], { baseUrl: "https://a-ok.ai", buyerCountry: "US" });
      out[`session:${key}`] = fingerprint(sent[0] ?? null);
    }
    out[`guide:${product.handle}`] = fingerprint(buildProductMarkdown(product.handle) ?? "");
    out[`jsonld:${product.handle}`] = fingerprint(buildProductJsonLd(product));
  }

  // Mixed carts: two tees over the free-shipping line, a tee with a US-only colour, a tee and a hoodie.
  // Archived products too: the all-over cart below holds one, which checkout refuses since 10 December 2026.
  const line = (handle: string, color: string, size = "M", quantity = 1): CartItemInput => {
    const product = getProductByHandle(handle, { includeArchived: true })!;
    const variant = product.variants.edges.map((e) => e.node).find((n) => n.availableForSale && optionOf(n, "color") === color)!;
    return { variantId: variant.id, quantity, size, color };
  };
  const carts: Record<string, CartItemInput[]> = {
    twoTees: [line("a-ok-sovereign-tee", "Red", "M", 2)],
    usOnlyMix: [line("a-ok-sovereign-tee", "Red"), line("a-ok-all-angles-tee", "Natural")],
    teeAndHoodie: [line("a-ok-sovereign-tee", "Red"), line("a-ok-drift-hoodie", "Yellow", "L")],
    allOver: [line("a-ok-infinite-monkeys-tee", "All-over")],
  };
  for (const [name, items] of Object.entries(carts)) {
    out[`quote:cart:${name}`] = fingerprint(quoteStoreCheckout(items, { country: "NO" }));
    const { stripe, sent } = capturingStripe();
    await createStoreCheckoutSession(stripe, items, { baseUrl: "https://a-ok.ai" });
    out[`session:cart:${name}`] = fingerprint(sent[0] ?? null);
  }

  // The routes, as a browser or an agent calls them, from Norway, asking for Norway, with Stripe's secret unset.
  await withEnv({ STRIPE_SECRET_KEY: undefined }, async () => {
    for (const [name, items] of Object.entries(carts)) {
      for (const body of [
        { items, dry_run: true },
        { items, dry_run: true, ship_to: "NO" },
      ]) {
        const response = await catalogCheckout(post("https://a-ok.ai/api/catalog/checkout", body, { "x-vercel-ip-country": "NO" }));
        out[`route:store:${name}:${"ship_to" in body ? "asks-NO" : "plain"}`] = fingerprint([response.status, await response.json()]);
      }
      for (const body of [
        { cart: { items }, dry_run: true },
        { cart: { items }, dry_run: true, ship_to: "NO" },
      ]) {
        const response = await agentCheckout(post("https://a-ok.ai/api/acp/checkout", body));
        out[`route:agent:${name}:${"ship_to" in body ? "asks-NO" : "plain"}`] = fingerprint([response.status, await response.json()]);
      }
    }
    for (const country of ["NO", "US", ""]) {
      const response = visitorCountry(
        new NextRequest("https://a-ok.ai/api/visitor-country", { headers: country ? { "x-vercel-ip-country": country } : {} })
      );
      out[`route:visitor-country:${country || "unknown"}`] = fingerprint(await response.json());
    }
  });

  // The agent payment route's first answer: what it would charge, or why it refuses.
  await withEnv({ STRIPE_SECRET_KEY: "sk_test_outputs", STRIPE_NETWORK_ID: "net_outputs" }, async () => {
    const mppLine = (handle: string, color: string, quantity = 1) => {
      const product = getProductByHandle(handle)!;
      const variant = product.variants.edges.map((e) => e.node).find((n) => n.availableForSale && optionOf(n, "color") === color)!;
      return { handle, variantId: variant.id, quantity, size: "M" };
    };
    const cases: Record<string, unknown> = {
      teeUS: { items: [mppLine("a-ok-sovereign-tee", "Red")], shipping: address("US") },
      teeCA: { items: [mppLine("a-ok-sovereign-tee", "Red")], shipping: address("CA") },
      teeNO: { items: [mppLine("a-ok-sovereign-tee", "Red")], shipping: address("NO") },
      teeGB: { items: [mppLine("a-ok-sovereign-tee", "Red")], shipping: address("GB") },
      twoTeesDE: { items: [mppLine("a-ok-sovereign-tee", "Red", 2)], shipping: address("DE") },
      slowCA: { items: [mppLine("a-ok-all-angles-tee", "Natural")], shipping: address("CA") },
      noAddress: { items: [mppLine("a-ok-sovereign-tee", "Red")] },
    };
    for (const [name, body] of Object.entries(cases)) {
      const response = await mppPurchase(post("https://a-ok.ai/api/mpp/purchase", body));
      const json = await response.json();
      out[`route:mpp:${name}`] = fingerprint([response.status, json.error ?? null, json.amount ?? null]);
    }
  });

  out["agents:llms.txt"] = fingerprint(buildLlmsTxt());
  out["agents:index.md"] = fingerprint(atClock(FINGERPRINT_DAY, homeMarkdownInDraftOrder));
  out["agents:guide"] = fingerprint(buildAgentsGuide(FINGERPRINT_DAY));
  out["agents:shipping-line"] = fingerprint(agentsShippingLine());
  out["team:shipping-line"] = fingerprint(teamShippingLine());

  for (const countries of [undefined, ["US"], ["CA"], ["US", "CA"]] as const) {
    const name = countries ? countries.join("+") : "default";
    for (const placing of [undefined, 0]) {
      const key = `${name}:placing-${placing ?? "default"}`;
      out[`delivery:checkout:${key}`] = fingerprint(checkoutDeliveryNote(placing, countries as string[] | undefined));
      out[`delivery:email:${key}`] = fingerprint(orderEmailDeliveryLine(placing, countries as string[] | undefined));
      out[`delivery:thank-you:${key}`] = fingerprint(thankYouDeliverySteps(placing, countries as string[] | undefined));
      out[`delivery:time:${key}`] = fingerprint(deliveryTime(placing, countries as string[] | undefined));
    }
  }
  out["delivery:agents"] = fingerprint(agentDeliveryLines());

  return out;
}

/*
 * The saved outputs: one file per output, its path made from its name, each ":" a folder, ending in
 * .txt for text and .json for anything else. "agents:llms.txt" is agents/llms.txt.txt, and
 * "quote:a-ok-sovereign-tee:Red" is quote/a-ok-sovereign-tee/Red.json. Other files there (the README)
 * are not outputs.
 */
export const SAVED_OUTPUTS_DIR = "tests/fixtures/shop-outputs-before-europe";

const fileOf = (name: string, text: string) => `${name.split(":").join("/")}${text.startsWith("T") ? ".txt" : ".json"}`;

/** Every saved output file under `dir`, as a path with "/" between folders, sorted. */
function savedFiles(dir: string, folder = ""): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(join(dir, folder), { withFileTypes: true })) {
    const path = folder ? `${folder}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...savedFiles(dir, path));
    else if (entry.isFile() && /\.(txt|json)$/.test(entry.name)) files.push(path);
  }
  return files.sort();
}

/** The saved outputs, by name, in the same form as `shopOutputs` gives them. */
export function readSavedOutputs(dir = SAVED_OUTPUTS_DIR): Record<string, string> {
  const saved: Record<string, string> = {};
  for (const file of savedFiles(dir)) {
    const json = file.endsWith(".json");
    const name = file.slice(0, json ? -".json".length : -".txt".length).split("/").join(":");
    saved[name] = (json ? "J" : "T") + readFileSync(join(dir, file), "utf8");
  }
  return saved;
}

/** Saves `outputs` (from `shopOutputs`), and removes the saved file of any output that is gone. */
export function writeSavedOutputs(outputs: Record<string, string>, dir = SAVED_OUTPUTS_DIR): void {
  const keep = new Set<string>();
  for (const [name, text] of Object.entries(outputs)) {
    if (name.includes("/")) throw new Error(`An output name can't hold "/": ${name}`);
    const file = fileOf(name, text);
    keep.add(file);
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text.slice(1));
  }
  for (const file of savedFiles(dir)) {
    if (!keep.has(file)) rmSync(join(dir, file));
  }
}
