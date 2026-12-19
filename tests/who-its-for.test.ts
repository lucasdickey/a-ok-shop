import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getAllProducts } from "@/app/lib/catalog";
import { fairMadeLine, garmentFor, isFairMade } from "@/app/lib/fair-made";
import { shipsNothing } from "@/app/lib/shipping";
import { MAKERS } from "@/app/lib/product-questions";
import { MACHINE_LEARNING_SHIRTS, TOPIC_LINKS, TOPIC_PAGES } from "@/app/lib/topic-pages";

// The home page and the press page say, in one plain line, who the shop is for, and name the makers of
// its fair-made pieces in a line counted from the catalog (fairMadeLine in app/lib/fair-made.ts), so it
// never says "all" while a piece on sale fails the maker check. Every topic page links every other one
// through one shared row (app/components/MoreByTopic.tsx).

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const all = getAllProducts();
// The pieces on sale: a download isn't one, as nothing is made (fairMadeOnSale in app/lib/fair-made.ts).
const onSale = all.filter((product) => !shipsNothing(product) && product.variants.edges.some(({ node }) => node.availableForSale));

test("the home page and the press page say who the shop is for, in the same plain words", () => {
  const home = read("app/page.tsx");
  const press = read("app/press/page.tsx");
  assert.match(home, /Tees and hoodies with jokes for people who build with AI\./);
  assert.match(press, /Apes On Keys makes tees and hoodies with jokes for people who build with AI\./);
  // On the home page it comes before the jokes about it, in the first screen.
  assert.ok(home.indexOf("people who build with AI") < home.indexOf("For the confidently incorrect."));
});

test("the fair-made line counts the catalog with the shared rule, and names only the makers it passes", () => {
  const line = fairMadeLine();
  assert.ok(line, "some pieces on sale are fair-made");
  const fair = onSale.filter((product) => isFairMade(product, all));
  // Every piece on sale passes the check today (tests/fair-made.test.ts, OFF_THE_LISTS), so the line says all.
  assert.equal(fair.length, onSale.length, "today every piece on sale passes the check");
  assert.ok(line.startsWith(`All ${onSale.length} pieces on sale `), line);

  const makers = new Set(fair.map((product) => MAKERS[garmentFor(product, all)!]!.maker));
  for (const maker of Array.from(makers)) assert.ok(line.includes(maker), `${maker} is named`);
  for (const record of Object.values(MAKERS)) {
    if (!makers.has(record!.maker)) assert.ok(!line.includes(record!.maker), `${record!.maker} sells nothing today`);
  }
  // Each maker sits under its own labour group, a member as a member and Comfort Colors as a Gildan brand, as the
  // press page's Plain facts says (tests/press.test.ts). Stanley/Stella's only piece, the Operator Turnaround hoodie,
  // is off sale until its art is redrawn, so the Fair Wear part comes and goes with it.
  const fla = "Bella \\+ Canvas and Gildan, member companies of the Fair Labor Association, and Comfort Colors, a Gildan brand";
  assert.match(
    line,
    new RegExp(makers.has("Stanley/Stella") ? `${fla}; and Stanley/Stella, a member of Fair Wear\\.$` : `${fla}\\.$`)
  );
  // The count takes in the Comfort Colors cap, which is embroidered, so the line can't say only "printed".
  assert.match(line, / pieces on sale are printed or embroidered on garments /, line);
  // The sweatshirts' maker is on no list, so it is never named.
  assert.doesNotMatch(line, /Cotton Heritage|sweatshirt/i);
});

test("the fair-made line says all only when every piece on sale passes, and nothing when none does", () => {
  const fair = onSale.filter((product) => isFairMade(product, all));
  assert.match(fairMadeLine(fair) ?? "", new RegExp(`^All ${fair.length} pieces on sale `));
  const unlisted = onSale.filter((product) => !isFairMade(product, all));
  assert.equal(fairMadeLine(unlisted), null);
});

test("both pages print the fair-made line from the shared rule, not a copy", () => {
  for (const file of ["app/page.tsx", "app/press/page.tsx"]) {
    const page = read(file);
    assert.match(page, /const fairMade = fairMadeLine\(\);/, file);
    assert.match(page, /\{fairMade\}/, file);
    assert.doesNotMatch(page, /Fair Labor Association|\b48\b|\b53\b/, file);
  }
});

test("every topic page links every other one, the three newest included, through one shared row", () => {
  const hrefs = TOPIC_LINKS.map((topic) => topic.href);
  for (const page of TOPIC_PAGES) assert.ok(hrefs.includes(page.path), page.path);
  for (const href of ["/gift-guide", "/llm-shirts", "/ai-agent-shirts", "/gifts-for-data-scientists"]) {
    assert.ok(hrefs.includes(href), href);
  }
  assert.equal(new Set(hrefs).size, hrefs.length);
  for (const href of hrefs) {
    assert.ok(existsSync(path.join(root, "app", href, "page.tsx")), `${href} is a page`);
  }
  // The older pages draw the row with their own address, so it leaves them out.
  for (const href of ["/gift-guide", "/llm-shirts", "/ai-agent-shirts", "/gifts-for-data-scientists"]) {
    const page = read(`app${href}/page.tsx`);
    assert.match(page, new RegExp(`<MoreByTopic current="${href}" />`), href);
    assert.doesNotMatch(page, /More by (topic|who they suit):/, `${href} keeps no list of its own`);
  }
  assert.match(read("app/components/TopicPage.tsx"), /<MoreByTopic current=\{page\.path\} \/>/);
});

test("the FLOPS line means what the shirt means: a chip's calculations each second", () => {
  const flops = MACHINE_LEARNING_SHIRTS.groups.flatMap((group) => group.picks).find((pick) => pick.handle === "a-ok-flops-tee");
  assert.ok(flops);
  assert.match(flops.joke, /FLOPS, the calculations it does each second/);
  assert.doesNotMatch(flops.joke, /Training is counted/);
  assert.doesNotMatch(read("app/lib/topic-pages.ts"), /FLOPs/);
});
