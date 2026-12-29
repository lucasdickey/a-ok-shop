import { test } from "node:test";
import assert from "node:assert/strict";
import sitemap, { LIST_CHANGED, LIST_PAGES, listFingerprint, listPageLastModified } from "@/app/sitemap";
import { getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { SITE_URL } from "@/app/lib/site";
import { AI_RESEARCHER_SHIRTS, topicPageSections } from "@/app/lib/topic-pages";

/*
 * The gift guide's and the six topic pages' sitemap dates follow their own content: the newest of
 * their wording, their list and the products they list, from stored dates alone, never the clock.
 */

const ADDRESSES = [
  "/gift-guide",
  "/llm-shirts",
  "/ai-agent-shirts",
  "/gifts-for-data-scientists",
  "/machine-learning-shirts",
  "/ai-researcher-shirts",
  "/software-engineer-shirts",
];

test("each list page has a list date, and no other page does", () => {
  assert.deepEqual(LIST_PAGES.map((page) => page.path), ADDRESSES);
  assert.deepEqual(Object.keys(LIST_CHANGED).sort(), [...ADDRESSES].sort());
  for (const [path, { day }] of Object.entries(LIST_CHANGED)) {
    assert.match(day, /^\d{4}-\d{2}-\d{2}$/, path);
    assert.ok(!Number.isNaN(Date.parse(day)), path);
  }
});

for (const page of LIST_PAGES) {
  test(`${page.path}: its list date was moved when its list last changed`, () => {
    const now = listFingerprint(page.sections());
    assert.equal(
      now,
      LIST_CHANGED[page.path].fingerprint,
      `The products or joke lines on ${page.path} changed. In app/sitemap.ts, LIST_CHANGED, set its day to the day this change goes live and its fingerprint to "${now}".`
    );
  });
}

test("the sitemap gives each list page the date its own content gives it", () => {
  const entries = sitemap();
  for (const page of LIST_PAGES) {
    const entry = entries.find((e) => e.url === `${SITE_URL}${page.path}`);
    assert.equal(entry?.lastModified, listPageLastModified(page.path, page.sections()), page.path);
  }
  // Two reads agree: nothing in it is read from the clock.
  assert.deepEqual(sitemap(), entries);
});

test("today's dates: every page from its own last list change, newer than the next drop on 14 December", () => {
  const dates = Object.fromEntries(sitemap().map((entry) => [entry.url, entry.lastModified]));
  const ownDay: Record<string, string> = {
    "/gift-guide": "2026-12-29",
    "/llm-shirts": "2026-12-29",
    "/ai-agent-shirts": "2026-12-29",
    "/gifts-for-data-scientists": "2026-12-29",
    "/machine-learning-shirts": "2026-12-29",
    "/ai-researcher-shirts": "2026-12-29",
    "/software-engineer-shirts": "2026-12-29",
  };
  for (const address of ADDRESSES) {
    assert.equal(dates[`${SITE_URL}${address}`], ownDay[address], address);
  }
});

/** The catalog with one product's dates changed. */
function withDates(handle: string, dates: Partial<Pick<SimpleProduct, "updatedAt" | "createdAt">>): SimpleProduct[] {
  return getAllProducts().map((product) => (product.handle === handle ? { ...product, ...dates } : product));
}

test("a page's date follows its newest product, and a product on no list moves no list page", () => {
  const listed = topicPageSections(AI_RESEARCHER_SHIRTS)[0].items[0].product.handle;
  const sections = topicPageSections(AI_RESEARCHER_SHIRTS, withDates(listed, { updatedAt: "2027-01-05T18:30:00.000Z" }));
  assert.equal(listPageLastModified(AI_RESEARCHER_SHIRTS.path, sections), "2027-01-05");

  // With no updatedAt, its createdAt counts, as for the product's own sitemap entry.
  const created = topicPageSections(AI_RESEARCHER_SHIRTS, withDates(listed, { updatedAt: "", createdAt: "2027-02-01T00:00:00Z" }));
  assert.equal(listPageLastModified(AI_RESEARCHER_SHIRTS.path, created), "2027-02-01");

  // A date that doesn't read as one is passed over, never a failed sitemap.
  const unreadable = topicPageSections(AI_RESEARCHER_SHIRTS, withDates(listed, { updatedAt: "soon" }));
  assert.equal(listPageLastModified(AI_RESEARCHER_SHIRTS.path, unreadable), LIST_CHANGED[AI_RESEARCHER_SHIRTS.path].day);

  const unlisted = getAllProducts().find((product) => !LIST_PAGES.some((page) => page.sections().some((s) => s.items.some((i) => i.product.handle === product.handle))));
  assert.ok(unlisted, "a product on no list page");
  const newer = withDates(unlisted.handle, { updatedAt: "2027-03-01T00:00:00Z" });
  const ai = AI_RESEARCHER_SHIRTS.path;
  assert.equal(listPageLastModified(ai, topicPageSections(AI_RESEARCHER_SHIRTS, newer)), listPageLastModified(ai, topicPageSections(AI_RESEARCHER_SHIRTS)));
});

test("a product taken off a page changes its fingerprint, even when it leaves no newer date behind", () => {
  const sections = topicPageSections(AI_RESEARCHER_SHIRTS);
  const gone = sections[0].items[0].product.handle;
  const without = topicPageSections(AI_RESEARCHER_SHIRTS, getAllProducts().filter((product) => product.handle !== gone));
  assert.notEqual(listFingerprint(without), listFingerprint(sections));
  // Its date can't drop below the list's own day, though the newest product left is older.
  assert.ok(listPageLastModified(AI_RESEARCHER_SHIRTS.path, without) >= LIST_CHANGED[AI_RESEARCHER_SHIRTS.path].day);
});
