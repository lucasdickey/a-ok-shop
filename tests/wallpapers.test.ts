import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildCheckoutLabels } from "@/app/lib/checkout-labels";
import { shareMetadata } from "@/app/lib/share";
import { SITE_URL } from "@/app/lib/site";
import {
  getSourceTag,
  IN_SHOP_SOURCE_TAGS,
  parseSourceTag,
  rememberSourceTag,
  rememberSourceTagIfNone,
  SOURCE_TAG_STORAGE_KEY,
  withSourceTag,
} from "@/app/lib/source-tag";
import {
  WALLPAPER_BACKGROUNDS,
  WALLPAPER_DESIGNS,
  WALLPAPER_DIR,
  WALLPAPER_SIZES,
  WALLPAPERS_CHANGED,
  WALLPAPERS_DESCRIPTION,
  WALLPAPERS_PATH,
  WALLPAPERS_SHARE_IMAGE,
  WALLPAPERS_SOURCE_TAG,
  WALLPAPERS_TITLE,
  wallpaperFile,
  wallpaperImageEntries,
  wallpaperPreview,
  wallpapersFingerprint,
  wallpapersOnSale,
  type WallpaperSize,
} from "@/app/lib/wallpapers";
import sitemap from "@/app/sitemap";
import { GET } from "@/app/sitemap-images.xml/route";

/*
 * The free wallpapers page (/wallpapers): wallpapers made from the very print file each product is
 * printed from, only for products on sale, in files the site serves at the sizes it says; a page search
 * engines read, listed in both sitemaps and the footer; and product links that stay plain while an order
 * from the page still says it came from there.
 */

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const publicFile = (address: string) => path.join(root, "public", address);
const page = read("app/wallpapers/page.tsx");
const tracker = read("app/wallpapers/WallpapersTracker.tsx");
const SIZES = Object.keys(WALLPAPER_SIZES) as WallpaperSize[];

type RawProduct = { handle: string; archived?: boolean; printful?: { files?: Record<string, string> } };
const rawProducts = (
  JSON.parse(read("product-catalog.json")) as { products: { edges: Array<{ node: RawProduct }> } }
).products.edges.map(({ node }) => node);

/** A PNG's width, height and colour type, from its header. */
function pngHeader(file: string): { width: number; height: number; colourType: number } {
  const bytes = readFileSync(file);
  assert.equal(bytes.subarray(1, 4).toString("latin1"), "PNG", `${file} is a PNG`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), colourType: bytes[25] };
}

/** A JPEG's width and height, from its frame header. */
function jpegSize(file: string): { width: number; height: number } | null {
  const bytes = readFileSync(file);
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
    }
    i += 2 + bytes.readUInt16BE(i + 2);
  }
  return null;
}

test("each wallpaper is made from a print file its product is printed from", () => {
  assert.ok(WALLPAPER_DESIGNS.length >= 6 && WALLPAPER_DESIGNS.length <= 10, "six to ten designs");
  for (const design of WALLPAPER_DESIGNS) {
    // Archived products count too: one that goes off sale only leaves the page (wallpapersOnSale).
    const product = rawProducts.find((p) => p.handle === design.handle);
    assert.ok(product, `${design.handle} is in the catalog`);
    assert.ok(
      Object.values(product.printful?.files ?? {}).includes(design.source),
      `${design.id}: ${design.source} is one of the files ${design.handle} is printed from`
    );
  }
});

test("the page's sitemap day was moved when what it shows last changed", () => {
  const now = wallpapersFingerprint();
  assert.equal(
    now,
    WALLPAPERS_CHANGED.fingerprint,
    `What /wallpapers shows changed (a design added or removed, or its product off sale or renamed). In app/lib/wallpapers.ts, WALLPAPERS_CHANGED, set day to the day this change goes live and fingerprint to "${now}".`
  );
  assert.match(WALLPAPERS_CHANGED.day, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(!Number.isNaN(Date.parse(WALLPAPERS_CHANGED.day)));
});

test("a design whose product goes off sale leaves the page", () => {
  const gone = WALLPAPER_DESIGNS[0].handle;
  const products = wallpapersOnSale().map(({ product }) => product).filter((product) => product.handle !== gone);
  const shown = wallpapersOnSale(products).map(({ design }) => design.handle);
  assert.ok(!shown.includes(gone));
  assert.equal(shown.length, WALLPAPER_DESIGNS.length - 1);
});

test("one design per product and file name, each on one of the brand's three colours", () => {
  assert.equal(new Set(WALLPAPER_DESIGNS.map((d) => d.id)).size, WALLPAPER_DESIGNS.length);
  assert.equal(new Set(WALLPAPER_DESIGNS.map((d) => d.handle)).size, WALLPAPER_DESIGNS.length);
  const brand = read("scripts/chaos-monkeys/BRAND.md");
  for (const colour of Object.values(WALLPAPER_BACKGROUNDS)) assert.ok(brand.includes(colour), `${colour} is in the brand palette`);
  for (const design of WALLPAPER_DESIGNS) {
    assert.match(design.id, /^[a-z0-9-]+$/);
    assert.ok(design.alt.length > 20 && design.alt.length <= 125, `${design.id}: a short description of the picture`);
  }
});

test("designs whose print file draws another company's shoe or staging stay off the page", () => {
  // From the brand checks of December 2026: a toe cap and sole band like Converse's (Embodied, Sovereign), a
  // well-known basketball shoe's colour blocking with a black panel where its logo goes (Serverless), a curved
  // white band on each shoe's side close to a skate shoe's side stripe (Neural Net), stripes or a swoosh the
  // shop's print file still has (Singularity, Similarity Search, FLOPS, Temperature 0.0, All Angles,
  // Transformer, Drip), and Apple's 1984 ad (2034 Prophecy). Add one only once the shop prints a file with
  // plain shoes, and the whole picture is judged again against BRAND.md.
  const kept = [
    "a-ok-embodied-tee",
    "a-ok-sovereign-tee",
    "a-ok-serverless-tee",
    "a-ok-neural-net-tee",
    "a-ok-singularity-tee",
    "a-ok-similarity-search-tee",
    "a-ok-flops-tee",
    "a-ok-temperature-zero-tee",
    "a-ok-all-angles-tee",
    "a-ok-transformer-unit-exploded-view-tee",
    "ape-ocalypse-drip-dress-for-the-unknown",
    "1984-ape",
  ];
  for (const design of WALLPAPER_DESIGNS) assert.ok(!kept.includes(design.handle), design.handle);
});

test("every file is there, at the size the page says, and nothing else is in the folder", () => {
  const expected = new Set<string>([WALLPAPERS_SHARE_IMAGE.url]);
  let total = 0;
  for (const design of WALLPAPER_DESIGNS) {
    for (const size of SIZES) {
      const address = wallpaperFile(design.id, size);
      expected.add(address);
      assert.ok(existsSync(publicFile(address)), `${address} exists: run npm run wallpapers`);
      const header = pngHeader(publicFile(address));
      assert.equal(header.width, WALLPAPER_SIZES[size].width, address);
      assert.equal(header.height, WALLPAPER_SIZES[size].height, address);
      assert.equal(header.colourType, 3, `${address} is a 256-colour PNG`);
      total += statSync(publicFile(address)).size;
    }
    const preview = wallpaperPreview(design.id);
    expected.add(preview);
    assert.ok(existsSync(publicFile(preview)), `${preview} exists`);
    const bytes = readFileSync(publicFile(preview));
    assert.equal(bytes.subarray(0, 4).toString("latin1"), "RIFF");
    assert.equal(bytes.subarray(8, 12).toString("latin1"), "WEBP");
    assert.ok(bytes.length < 60 * 1024, `${preview} is a small preview`);
    total += bytes.length;
  }
  assert.deepEqual(jpegSize(publicFile(WALLPAPERS_SHARE_IMAGE.url)), { width: 1200, height: 630 });
  total += statSync(publicFile(WALLPAPERS_SHARE_IMAGE.url)).size;
  assert.ok(total < 6 * 1024 * 1024, `all files together are ${(total / 1024 / 1024).toFixed(1)} MB`);

  const onDisk = new Set<string>();
  for (const dir of [WALLPAPER_DIR, `${WALLPAPER_DIR}/preview`]) {
    // Hidden files (a Mac's .DS_Store) aren't the site's.
    for (const name of readdirSync(publicFile(dir))) {
      if (!name.startsWith(".") && statSync(publicFile(`${dir}/${name}`)).isFile()) onDisk.add(`${dir}/${name}`);
    }
  }
  assert.deepEqual([...onDisk].sort(), [...expected].sort());
});

test("its own search title, description, address and share card, open to search engines", () => {
  assert.ok(WALLPAPERS_TITLE.length <= 60, `title is ${WALLPAPERS_TITLE.length} characters`);
  assert.ok(WALLPAPERS_DESCRIPTION.length <= 160, `description is ${WALLPAPERS_DESCRIPTION.length} characters`);
  assert.match(WALLPAPERS_TITLE, /^Free AI Wallpapers/);
  assert.match(WALLPAPERS_DESCRIPTION, /free for personal use/i);
  assert.doesNotMatch(`${WALLPAPERS_TITLE} ${WALLPAPERS_DESCRIPTION}`, /!|best|ultimate|funny/i);
  const metadata = shareMetadata({ path: WALLPAPERS_PATH, title: WALLPAPERS_TITLE, description: WALLPAPERS_DESCRIPTION, image: WALLPAPERS_SHARE_IMAGE });
  assert.equal((metadata.alternates as { canonical: string }).canonical, `${SITE_URL}/wallpapers`);
  const og = metadata.openGraph as { url: string; images: Array<{ url: string; width: number; height: number }> };
  assert.equal(og.url, `${SITE_URL}/wallpapers`);
  assert.deepEqual(og.images[0], { url: `${SITE_URL}${WALLPAPERS_SHARE_IMAGE.url}`, width: 1200, height: 630, alt: WALLPAPERS_SHARE_IMAGE.alt });
  assert.match(page, /shareMetadata\(\{\s+path: WALLPAPERS_PATH,\s+title: WALLPAPERS_TITLE,\s+description: WALLPAPERS_DESCRIPTION,\s+image: WALLPAPERS_SHARE_IMAGE,\s+\}\)/);
  assert.doesNotMatch(page, /robots|noindex/);
  assert.match(page, /Free for personal use\./);
});

test("the sitemap lists the page with a fixed day, the image sitemap its wallpapers, and the footer links it", async () => {
  assert.equal(WALLPAPERS_PATH, "/wallpapers");
  assert.ok(existsSync(path.join(root, "app/wallpapers/page.tsx")), "the page lives at the address");
  const entry = sitemap().find((e) => e.url === `${SITE_URL}/wallpapers`);
  assert.equal(entry?.lastModified, WALLPAPERS_CHANGED.day);

  const [images] = wallpaperImageEntries();
  assert.equal(images.url, `${SITE_URL}/wallpapers`);
  assert.equal(images.images.length, wallpapersOnSale().length * SIZES.length);
  // With no design on sale, the page has no image entry rather than an empty one.
  assert.deepEqual(wallpaperImageEntries(wallpapersOnSale([])), []);
  const xml = await GET().text();
  assert.ok(xml.includes(`<loc>${SITE_URL}/wallpapers</loc>`));
  for (const image of images.images) {
    assert.ok(xml.includes(`<image:loc>${image}</image:loc>`), image);
    assert.ok(existsSync(publicFile(image.slice(SITE_URL.length))), `${image} is a file the site serves`);
  }

  assert.match(read("app/components/layout/Footer.tsx"), /<Link href="\/wallpapers" className=\{linkClass\}>\s+Free wallpapers\s+<\/Link>/);
});

/** Stands in for the tab's session storage. */
function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

test("product links stay plain, and a click keeps the page's visit tag, which never takes a post's credit", () => {
  assert.equal(WALLPAPERS_SOURCE_TAG, "wallpaper");
  assert.equal(parseSourceTag(WALLPAPERS_SOURCE_TAG), WALLPAPERS_SOURCE_TAG);
  assert.ok(IN_SHOP_SOURCE_TAGS.has(WALLPAPERS_SOURCE_TAG));
  assert.match(page, /<WallpapersTracker sourceTag=\{WALLPAPERS_SOURCE_TAG\}>/);
  assert.match(page, /<ProductLink handle=\{product\.handle\}>\{keepBrandWhole\(product\.title\)\}<\/ProductLink>/);
  assert.doesNotMatch(page, /[?&]src=|withSourceTag|[?&]color=/);
  // The brand's word joiner is drawn by CSS on an aria-hidden span, never put in the text, so link names read
  // aloud and copied text stay plain "A-OK".
  assert.doesNotMatch(page, /\u2060|\\u2060/);
  assert.match(page, /<span aria-hidden="true" className="before:content-\['\\2060'\]" \/>/);
  assert.match(tracker, /if \(href\.startsWith\('\/products'\)\) \{\s*rememberSourceTagIfNone\(sourceTag\);/);
  assert.match(tracker, /trackOnceStarted\('wallpapers_viewed', \{\}\)/);

  // A visit a post brought keeps the post's credit; one with no tag gets the page's.
  const link = withSourceTag("/products/a-ok-sovereign-tee", WALLPAPERS_SOURCE_TAG);
  const search = link.slice(link.indexOf("?"));
  const fromPost = memoryStorage({ [SOURCE_TAG_STORAGE_KEY]: "x01" });
  rememberSourceTagIfNone(WALLPAPERS_SOURCE_TAG, fromPost);
  rememberSourceTag(search, fromPost);
  assert.equal(getSourceTag(fromPost, null), "x01");
  const fresh = memoryStorage();
  rememberSourceTagIfNone(WALLPAPERS_SOURCE_TAG, fresh);
  assert.equal(getSourceTag(fresh, null), "wallpaper");
});

test("an order that started on the page carries the tag to its Stripe checkout", () => {
  const labels = buildCheckoutLabels({ channel: "site", country: "US", sourceTag: parseSourceTag(WALLPAPERS_SOURCE_TAG) });
  assert.equal(labels.source_tag, "wallpaper");
});

test("each wallpaper link opens its file and is counted with its design and size", () => {
  // Two size links per design plus the preview, each marked for the count.
  assert.match(page, /href=\{wallpaperFile\(design\.id, size\)\}[\s\S]*?data-wallpaper=\{design\.id\}\s+data-size=\{size\}/);
  assert.match(page, /href=\{wallpaperFile\(design\.id, "phone"\)\}[\s\S]*?data-wallpaper=\{design\.id\}\s+data-size="phone"/);
  assert.match(tracker, /track\('wallpaper_downloaded', \{ design, size \}\)/);
  assert.match(read("app/lib/analytics.ts"), /wallpaper_downloaded: \{ design: string; size: 'phone' \| 'desktop' \};/);
});
