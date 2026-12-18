import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getAllProducts, getProductByHandle, onSaleDate } from "@/app/lib/catalog";
import { getChaosMonkeys } from "@/app/lib/chaos-monkeys";
import {
  buildNewsFeedXml,
  escapeXml,
  NEWS_FEED_DESCRIPTION_MAX,
  NEWS_FEED_MAX_ITEMS,
  NEWS_FEED_PATH,
  NEWS_FEED_TAGS,
  newsFeedItems,
  productItem,
  shorten,
  taggedLink,
  type NewsFeedItem,
} from "@/app/lib/news-feed";
import { SITE_URL } from "@/app/lib/site";
import { GET as newsFeed } from "@/app/feed.xml/route";
import { putOnSale } from "../scripts/chaos-monkeys/lib/on-sale";

/*
 * The news feed (/feed.xml) is what a feed reader shows of the shop: the newest designs and Chaos
 * Monkeys, newest first, each linking back with the feed's tags so its visits can be counted. It must
 * be well-formed XML whatever the catalog's text holds, or a reader drops the whole feed.
 */

/**
 * Whether the text is well-formed XML as this feed writes it: every element closed in order, one root,
 * every & an entity, no < or raw quote out of place. No package: the feed uses no CDATA, comments or
 * doctype, so a small scanner is enough.
 */
function xmlProblem(xml: string): string | undefined {
  if (!xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n')) return "no XML declaration";
  const body = xml.slice(xml.indexOf("?>") + 2);
  const stack: string[] = [];
  let roots = 0;
  const token = /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>|<|&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g;
  let match: RegExpExecArray | null;
  while ((match = token.exec(body))) {
    if (match[0] === "<") return `a stray < at ${match.index}`;
    if (match[0].startsWith("&")) return `a bare & at ${match.index}`;
    const [, closing, name, , selfClosing] = match;
    if (closing) {
      if (stack.pop() !== name) return `</${name}> closes the wrong element`;
    } else if (!selfClosing) {
      if (stack.length === 0) roots += 1;
      stack.push(name);
    } else if (stack.length === 0) {
      roots += 1;
    }
  }
  if (stack.length) return `<${stack.join("> <")}> left open`;
  if (roots !== 1) return `${roots} root elements`;
  return undefined;
}

const itemsOf = (xml: string) => xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
const fieldOf = (item: string, name: string) => item.match(new RegExp(`<${name}[^>]*>([^<]*)</${name}>`))?.[1];
const unescape = (text: string) =>
  text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

const item = (overrides: Partial<NewsFeedItem> = {}): NewsFeedItem => ({
  title: "A tee",
  description: "A plain tee.",
  link: taggedLink("/products/a-tee"),
  guid: `${SITE_URL}/products/a-tee`,
  guidIsPermaLink: true,
  date: new Date("2026-12-01T00:00:00Z"),
  category: "T-Shirts",
  ...overrides,
});

test("text is escaped in elements and attributes, and characters XML forbids are dropped", () => {
  assert.equal(escapeXml(`Tom & "Jerry's" <b>`), "Tom &amp; &quot;Jerry&apos;s&quot; &lt;b&gt;");
  assert.equal(escapeXml("bell\u0007 and\u0000 nul"), "bell and nul");
  const xml = buildNewsFeedXml([
    item({
      title: `Fish & <chips> "quoted" it's`,
      description: "a </description><script>alert(1)</script> & more\u0008",
      category: "Tees & <tops>",
      link: taggedLink("/products/x&y"),
      image: { url: `${SITE_URL}/images/a"b&c.webp`, type: "image/webp", width: 10, height: 10 },
    }),
  ]);
  assert.equal(xmlProblem(xml), undefined);
  const only = itemsOf(xml)[0] ?? "";
  assert.equal(unescape(fieldOf(only, "title") ?? ""), `Fish & <chips> "quoted" it's`);
  assert.equal(unescape(fieldOf(only, "description") ?? ""), "a </description><script>alert(1)</script> & more");
  assert.ok(!xml.includes("<script>"), "no markup from the text gets through");
  assert.ok(only.includes('url="https://'), "the photo's address is an attribute");
  assert.ok(only.includes("a&quot;b&amp;c.webp"), "the photo's address is escaped in its attribute");
});

test("the scanner itself catches broken XML", () => {
  const good = '<?xml version="1.0" encoding="UTF-8"?>\n<rss><a x="1">t &amp; u</a><b/></rss>\n';
  assert.equal(xmlProblem(good), undefined);
  assert.ok(xmlProblem(good.replace("&amp;", "&")), "a bare &");
  assert.ok(xmlProblem(good.replace("</a>", "")), "an open element");
  assert.ok(xmlProblem(good.replace("t &amp; u", "t < u")), "a stray <");
  assert.ok(xmlProblem(`${good}<rss></rss>`), "two roots");
});

test("the feed holds at most 30 items, however many there are", () => {
  const many = Array.from({ length: 45 }, (_, i) => item({ guid: `g${i}`, date: new Date(Date.UTC(2026, 0, 1 + i)) }));
  assert.equal(NEWS_FEED_MAX_ITEMS, 30);
  assert.equal(itemsOf(buildNewsFeedXml(many)).length, 30);
  const products = Array.from({ length: 40 }, () => getAllProducts()[0]);
  assert.equal(newsFeedItems(products, getChaosMonkeys()).length, 30);
});

test("long descriptions are cut at a space, with an ellipsis", () => {
  const long = "word ".repeat(200);
  const cut = shorten(long);
  assert.ok(cut.length <= NEWS_FEED_DESCRIPTION_MAX, `${cut.length} characters`);
  assert.ok(cut.endsWith("word…"));
  assert.equal(shorten("  short   text "), "short text");
});

test("tagged links keep the path and a #fragment, and carry the feed's tags", () => {
  const link = new URL(taggedLink("/chaos-monkeys", "drop-2026-12-17"));
  assert.equal(link.origin + link.pathname, `${SITE_URL}/chaos-monkeys`);
  assert.equal(link.hash, "#drop-2026-12-17");
  for (const [name, value] of Object.entries(NEWS_FEED_TAGS)) assert.equal(link.searchParams.get(name), value);
  assert.deepEqual(
    { source: NEWS_FEED_TAGS.utm_source, medium: NEWS_FEED_TAGS.utm_medium, campaign: NEWS_FEED_TAGS.utm_campaign },
    { source: "rss", medium: "feed", campaign: "news" }
  );
});

test("the served feed: valid RSS 2.0, newest designs and monkeys first, every link tagged, every date from the records", async () => {
  const response = await newsFeed();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Content-Type") ?? "", /^application\/rss\+xml; charset=utf-8$/);
  assert.match(response.headers.get("Cache-Control") ?? "", /^public, max-age=\d+/);
  const xml = await response.text();

  assert.equal(xmlProblem(xml), undefined);
  assert.match(xml, /<rss version="2\.0" /);
  assert.equal((xml.match(/<channel>/g) ?? []).length, 1);
  for (const name of ["title", "link", "description"]) {
    assert.ok(new RegExp(`<channel>[\\s\\S]*?<${name}>[^<]+</${name}>[\\s\\S]*?<item>`).test(xml), `the channel has a ${name}`);
  }
  assert.ok(xml.includes(`<atom:link href="${SITE_URL}${NEWS_FEED_PATH}" rel="self"`), "the feed names its own address");

  const items = itemsOf(xml);
  const expected = Math.min(NEWS_FEED_MAX_ITEMS, getAllProducts().length + getChaosMonkeys().length);
  assert.equal(items.length, expected);

  const productDates = new Map(getAllProducts().map((p) => [`${SITE_URL}/products/${p.handle}`, new Date(onSaleDate(p)).toUTCString()]));
  const monkeyDates = new Map(getChaosMonkeys().map((m) => [`a-ok-chaos-monkey-${m.id}`, new Date(`${m.date}T00:00:00Z`).toUTCString()]));
  let previous = Infinity;
  let monkeys = 0;
  let designs = 0;
  for (const entry of items) {
    for (const name of ["title", "link", "description", "guid", "pubDate", "category"]) {
      assert.ok((fieldOf(entry, name) ?? "").trim().length > 0, `every item has a ${name}: ${entry}`);
    }
    const title = unescape(fieldOf(entry, "title")!);
    const link = new URL(unescape(fieldOf(entry, "link")!));
    assert.equal(link.origin, new URL(SITE_URL).origin, `${title} links back to the site`);
    for (const [name, value] of Object.entries(NEWS_FEED_TAGS)) {
      assert.equal(link.searchParams.get(name), value, `${title}'s link carries ${name}=${value}`);
    }
    assert.ok(unescape(fieldOf(entry, "description")!).length <= NEWS_FEED_DESCRIPTION_MAX);

    const pubDate = fieldOf(entry, "pubDate")!;
    const time = Date.parse(pubDate);
    assert.ok(time <= previous, `${title} is not newer than the item above it`);
    previous = time;

    const guid = unescape(fieldOf(entry, "guid")!);
    const recorded = productDates.get(guid) ?? monkeyDates.get(guid);
    assert.equal(pubDate, recorded, `${title}'s date is its record's`);
    if (monkeyDates.has(guid)) monkeys += 1;
    if (productDates.has(guid)) designs += 1;

    const photo = entry.match(/<media:content url="([^"]+)" type="(image\/[a-z]+)" medium="image" width="\d+" height="\d+"\/>/);
    assert.ok(photo, `${title} has a photo`);
    assert.ok(unescape(photo![1]).startsWith(`${SITE_URL}/`), `${title}'s photo is a full address on the site`);
  }
  assert.ok(monkeys > 0, "the newest Chaos Monkeys are in the feed");
  assert.ok(designs > 0, "the newest designs are in the feed");
  assert.equal(fieldOf(xml, "lastBuildDate"), fieldOf(items[0] ?? "", "pubDate"), "the feed's date is its newest item's, not the build time");
});

/**
 * Designs whose catalog record was written before they went on sale, and the moment each did: the
 * merge on main that first listed it on the storefront. A feed reader sorts by date, so a design dated
 * by its drafting day would sink below older news and read as stale.
 */
const ON_SALE: ReadonlyArray<{ handle: string; at: string; merge: string }> = [
  // Drafted 8 Dec (#125), held for the owner's pick, on sale with #269.
  { handle: "a-ok-refusal-tee", at: "2026-12-14T03:24:31Z", merge: "437bc9e (#269)" },
  { handle: "a-ok-distilled-tee", at: "2026-12-14T03:24:31Z", merge: "437bc9e (#269)" },
  { handle: "a-ok-backprop-tee", at: "2026-12-14T03:24:31Z", merge: "437bc9e (#269)" },
  { handle: "a-ok-bubble-hoodie", at: "2026-12-14T03:24:31Z", merge: "437bc9e (#269)" },
  // Written 9 Dec, on sale with #126.
  { handle: "a-ok-cap", at: "2026-12-10T08:30:34Z", merge: "82c09cb (#126)" },
  // Written 6 Oct, on sale with #62.
  { handle: "a-ok-blueprint-sweatshirt", at: "2026-10-07T20:57:30Z", merge: "a338386 (#62)" },
];

test("a design is dated by the day it went on sale, not the day its record was drafted", () => {
  for (const { handle, at, merge } of ON_SALE) {
    const product = getProductByHandle(handle);
    assert.ok(product, `${handle} is on sale`);
    assert.equal(new Date(onSaleDate(product!)).toISOString(), new Date(at).toISOString(), `${handle} went on sale with ${merge}`);
    assert.equal(productItem(product!).date.toISOString(), new Date(at).toISOString(), `the feed dates ${handle} by ${merge}`);
    assert.ok(Date.parse(product!.createdAt) < Date.parse(at), `${handle}'s record keeps its own, earlier createdAt`);
  }
  for (const product of getAllProducts()) {
    assert.ok(!Number.isNaN(Date.parse(onSaleDate(product))), `${product.handle} has an on-sale date`);
    assert.ok(Date.parse(onSaleDate(product)) >= Date.parse(product.createdAt), `${product.handle} can't go on sale before its record was written`);
  }
  const unknown = { handle: "not-in-the-catalog", createdAt: "2026-01-02T00:00:00Z" };
  assert.equal(onSaleDate(unknown), unknown.createdAt, "with no record, the date is createdAt");
});

/**
 * Records written from this moment on must go on sale strictly after they were written. A record is
 * always written before the merge that puts it on sale, so an honest publishedAt is later than its
 * createdAt; one equal to it was copied from the drafting day, as Refusal, Distilled, Backprop and
 * Bubble's were (drafted 8 Dec, on sale 14 Dec, dated 8 Dec until #357). Older records were written and
 * put on sale in one commit, or came from the shop's earlier platform, so their equal dates are true and
 * kept as they are.
 */
const LAUNCH_AFTER_DRAFT_FROM = "2026-12-01T00:00:00Z";

type CatalogDates = { handle: string; createdAt: string; publishedAt?: string; archived?: boolean };

/**
 * Why a catalog's products on sale lack a launch day the news feed can trust, one line each; none when
 * all is well. onSaleDate() falls back to createdAt, the drafting day, so a held drop merged without a
 * true publishedAt would show in the feed as days-old news. Archived products are off sale and not judged.
 */
function launchDayProblems(records: CatalogDates[]): string[] {
  const howToFix =
    'Set "publishedAt" in its record in product-catalog.json to when it goes on sale: the time the merge that ' +
    "puts it on sale reaches main, in UTC (for example 2026-12-14T03:24:31Z). Leave createdAt as it is. For a " +
    "drop held for a pick, set it in that pull request right before it merges.";
  const problems: string[] = [];
  for (const { handle, createdAt, publishedAt, archived } of records) {
    if (archived) continue;
    if (!publishedAt) {
      problems.push(`${handle} is on sale with no publishedAt, so the news feed would date it by its drafting day (${createdAt}). ${howToFix}`);
    } else if (Number.isNaN(Date.parse(publishedAt))) {
      problems.push(`${handle}'s publishedAt "${publishedAt}" is not a date. ${howToFix}`);
    } else if (Date.parse(publishedAt) < Date.parse(createdAt)) {
      problems.push(`${handle}'s publishedAt (${publishedAt}) is before its createdAt (${createdAt}); it can't go on sale before its record was written. ${howToFix}`);
    } else if (Date.parse(createdAt) >= Date.parse(LAUNCH_AFTER_DRAFT_FROM) && Date.parse(publishedAt) === Date.parse(createdAt)) {
      problems.push(`${handle}'s publishedAt is its createdAt (${createdAt}), the day its record was drafted, not the day it went on sale. ${howToFix}`);
    }
  }
  return problems;
}

const catalogDates = (text: string): CatalogDates[] =>
  (JSON.parse(text) as { products: { edges: Array<{ node: CatalogDates }> } }).products.edges.map(({ node }) => node);

test("every product on sale has a publishedAt the feed can trust", () => {
  const records = catalogDates(readFileSync("product-catalog.json", "utf8"));
  assert.ok(records.some((record) => !record.archived), "the catalog has products on sale");
  assert.deepEqual(launchDayProblems(records), []);
});

test("the launch-day guard catches a missing date and a date copied from the drafting day", () => {
  const draft = { handle: "a-held-tee", createdAt: "2026-12-08T23:30:00.000Z" };
  assert.equal(launchDayProblems([draft]).length, 1, "no publishedAt");
  assert.equal(launchDayProblems([{ ...draft, publishedAt: "" }]).length, 1, "an empty publishedAt");
  assert.equal(launchDayProblems([{ ...draft, publishedAt: "soon" }]).length, 1, "a publishedAt that isn't a date");
  assert.equal(launchDayProblems([{ ...draft, publishedAt: "2026-12-07T00:00:00Z" }]).length, 1, "on sale before it was written");
  // The 8 December mistake: the record's own drafting time copied into publishedAt (as the merch tool used to write it).
  assert.match(launchDayProblems([{ ...draft, publishedAt: "2026-12-08T23:30:00Z" }])[0] ?? "", /is its createdAt/);
  assert.deepEqual(launchDayProblems([{ ...draft, publishedAt: "2026-12-14T03:24:31Z" }]), [], "the merge time passes");
  assert.deepEqual(launchDayProblems([{ ...draft, archived: true }]), [], "an archived product is off sale and not judged");
  const october = { handle: "an-october-tee", createdAt: "2026-10-21T06:25:43.023Z" };
  assert.deepEqual(launchDayProblems([{ ...october, publishedAt: october.createdAt }]), [], "older records written and put on sale in one commit keep their dates");
});

test("a design the tool sells straight to main carries a launch time the guard accepts", () => {
  // A record as `chaos sell` builds it (catalogNode in its merch library): createdAt and updatedAt are the moment it
  // was written, and there is no publishedAt yet.
  const merch = readFileSync("scripts/chaos-monkeys/lib/merch.ts", "utf8");
  const built = merch.split("export function catalogNode(")[1]?.split("\n}\n")[0] ?? "";
  assert.match(built, /createdAt: now,/, "catalogNode dates the record by the moment it was written");
  assert.doesNotMatch(built, /publishedAt/, "a new record says nothing about its launch until it goes on sale");
  const createdAt = "2026-12-20T10:00:00.000Z";
  const node: { handle: string; createdAt: string; publishedAt?: string } = { handle: "a-ok-new-tee", createdAt };
  assert.equal(launchDayProblems([node]).length, 1, "sold to a branch, its pull request must set publishedAt");

  // Sold straight to main: putOnSale stamps the moment of the commit, after lint, build and Stripe.
  putOnSale(node, "2026-12-20T10:04:31.000Z");
  assert.equal(node.publishedAt, "2026-12-20T10:04:31.000Z");
  assert.deepEqual(launchDayProblems([node]), []);

  // Even on a clock that hasn't moved, the launch time is later than the drafting time.
  const sameMoment: { handle: string; createdAt: string; publishedAt?: string } = { handle: "a-ok-same-moment-tee", createdAt };
  putOnSale(sameMoment, createdAt);
  assert.ok(Date.parse(sameMoment.publishedAt!) > Date.parse(createdAt));
  assert.deepEqual(launchDayProblems([sameMoment]), []);

  // And `chaos sell` does so only when it sells straight to main, before the commit (the step itself needs Stripe).
  const sell = readFileSync("scripts/chaos-monkeys/chaos.ts", "utf8").split("async function sell(")[1] ?? "";
  const stamp = sell.indexOf('if (branch === "main") {\n    for (const { node } of added) putOnSale(node);\n    writeCatalog();');
  assert.ok(stamp > 0, "sell stamps the launch time when it sells to main");
  assert.ok(stamp < sell.indexOf("await commitAndPush("), "and does so before it commits");
  assert.equal(sell.split("putOnSale(").length, 2, "and nowhere else");
});

test("every page's head links the feed, so readers and browsers find it", () => {
  const layout = readFileSync("app/layout.tsx", "utf8");
  assert.match(layout, /<link rel="alternate" type="application\/rss\+xml" title=\{NEWS_FEED_TITLE\} href=\{`\$\{SITE_URL\}\$\{NEWS_FEED_PATH\}`\} \/>/);
  assert.match(readFileSync("app/components/layout/Footer.tsx", "utf8"), /href="\/feed\.xml"[^>]*>RSS</);
});
