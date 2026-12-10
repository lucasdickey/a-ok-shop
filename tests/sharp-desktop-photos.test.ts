import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { getImageProps } from "next/image";
import { cardPhotoSizes, productPagePhotoSizes, productPhotoLoader } from "@/app/lib/product-photo";

/*
 * Sharp product photos on desktop (9 December 2026). With the phone-sized copies, the `sizes` hints pick
 * the copy: the product page said a third of the screen past 1200px, and chest close-ups, drawn at twice
 * their box, asked for their box alone. An ordinary (density 1) desktop got the 640 copy for a close-up
 * about 1,000px wide. Phones must not get bigger photos back.
 *
 * Widths are the photos' boxes in CSS px, measured in Chromium on the shop's pages (layout as of #143).
 */

const ORIGINAL_WIDTH = 1122; // the product photos' own width
const CLOSE_UP = 2; // a chest close-up is drawn at twice its box (scale-[2])
const PHOTO = "/images/products/a-ok-all-angles-tee-yellow-front.webp";

type Screen = { name: string; width: number; dpr: number };
const PHONE: Screen = { name: "phone 390", width: 390, dpr: 3 };
const DESKTOPS: Screen[] = [
  { name: "desktop 1280", width: 1280, dpr: 1 },
  { name: "desktop 1920", width: 1920, dpr: 1 },
  { name: "laptop 1536 at 125%", width: 1536, dpr: 1.25 },
];

/** A `sizes` length at a screen width: "45vw", "600px" or "calc(50vw - 26px)". */
function lengthAt(length: string, screenWidth: number): number {
  const calc = length.match(/^calc\(([\d.]+)vw - (\d+)px\)$/);
  if (calc) return (Number(calc[1]) * screenWidth) / 100 - Number(calc[2]);
  const vw = length.match(/^(\d+)vw$/);
  if (vw) return (Number(vw[1]) * screenWidth) / 100;
  const px = length.match(/^(\d+)px$/);
  if (px) return Number(px[1]);
  throw new Error(`unknown length ${length}`);
}

/** The width the browser asks for: the first `(max-width: Npx)` the screen fits, else the last length. */
function askedWidth(sizes: string, screen: Screen): number {
  for (const part of sizes.split(/,\s*(?![^()]*\))/)) {
    const media = part.match(/^\(max-width: (\d+)px\)\s+(.+)$/);
    if (!media) return lengthAt(part.trim(), screen.width) * screen.dpr;
    if (screen.width <= Number(media[1])) return lengthAt(media[2], screen.width) * screen.dpr;
  }
  throw new Error(`no length for ${screen.name} in ${sizes}`);
}

/** The file a browser loads: from Next's own srcset, the narrowest candidate at least as wide as asked. */
function chosenFile(sizes: string, screen: Screen): string {
  const { props } = getImageProps({ src: PHOTO, alt: "", fill: true, sizes, loader: productPhotoLoader });
  const candidates = String(props.srcSet)
    .split(", ")
    .map((entry) => {
      const [url, w] = entry.split(" ");
      return { url, w: parseInt(w, 10) };
    });
  const asked = askedWidth(sizes, screen);
  return (candidates.find((c) => c.w >= asked) ?? candidates[candidates.length - 1]).url;
}

/** A file's pixel width: a copy's folder, else the photo itself. */
function fileWidth(url: string): number {
  const copy = url.match(/\/sized\/(\d+)\//);
  return copy ? Number(copy[1]) : ORIGINAL_WIDTH;
}

type Case = { what: string; sizes: string; before: string; zoom: number; phoneBox: number; desktopBox: Record<string, number> };

// Hints as merged in #143, for the phone comparison.
const CARD_BEFORE = "(max-width: 720px) calc(100vw - 40px), (max-width: 1100px) 50vw, 33vw";
const PAGE_BEFORE = "(max-width: 768px) calc(100vw - 40px), (max-width: 1200px) 50vw, 33vw";

// Card boxes: the widest grid on each screen (the shop's three a row; the home page's are narrower).
// The 1536 px laptop isn't measured: its boxes are worked out from the same layout, rounded up.
const CARD_DESKTOP = { "desktop 1280": 329, "desktop 1920": 381, "laptop 1536 at 125%": 400 };
const PAGE_DESKTOP = { "desktop 1280": 491, "desktop 1920": 569, "laptop 1536 at 125%": 591 };

const CASES: Case[] = [
  { what: "card", sizes: cardPhotoSizes(), before: CARD_BEFORE, zoom: 1, phoneBox: 318, desktopBox: CARD_DESKTOP },
  { what: "card close-up", sizes: cardPhotoSizes({ closeUp: true }), before: CARD_BEFORE, zoom: 2, phoneBox: 318, desktopBox: CARD_DESKTOP },
  { what: "shop grid card", sizes: cardPhotoSizes({ phoneColumns: 2 }), before: CARD_BEFORE, zoom: 1, phoneBox: 151, desktopBox: CARD_DESKTOP },
  {
    what: "shop grid card close-up",
    sizes: cardPhotoSizes({ closeUp: true, phoneColumns: 2 }),
    before: CARD_BEFORE,
    zoom: 2,
    phoneBox: 151,
    desktopBox: CARD_DESKTOP,
  },
  { what: "product page photo", sizes: productPagePhotoSizes(), before: PAGE_BEFORE, zoom: 1, phoneBox: 318, desktopBox: PAGE_DESKTOP },
  {
    what: "product page close-up",
    sizes: productPagePhotoSizes({ closeUp: true }),
    before: PAGE_BEFORE,
    zoom: 2,
    phoneBox: 318,
    desktopBox: PAGE_DESKTOP,
  },
];

test("on desktop a photo loads a copy at least as wide as it shows, close-ups zoomed in, else the photo itself", () => {
  for (const c of CASES) {
    for (const screen of DESKTOPS) {
      const shown = Math.min(c.desktopBox[screen.name] * c.zoom * screen.dpr, ORIGINAL_WIDTH);
      const file = chosenFile(c.sizes, screen);
      assert.ok(fileWidth(file) >= shown, `${c.what} on ${screen.name}: ${file} for ${shown}px shown`);
    }
  }
});

test("phones load the same copy as before, or a smaller one, and never the photo itself", () => {
  for (const c of CASES) {
    const now = chosenFile(c.sizes, PHONE);
    const before = chosenFile(c.before, PHONE);
    assert.ok(fileWidth(now) <= fileWidth(before), `${c.what}: ${now}, was ${before}`);
    assert.match(now, /\/sized\//, c.what);
    // Never narrower than the box shows, unzoomed (zoomed, for the shop's grid of two, in the next test).
    assert.ok(fileWidth(now) >= c.phoneBox * PHONE.dpr, `${c.what}: ${now} for ${c.phoneBox * PHONE.dpr}px`);
  }
  // The shop's grid of two: a 640 copy, not the 1080.
  assert.match(chosenFile(cardPhotoSizes({ phoneColumns: 2 }), PHONE), /\/sized\/640\//);
});

test("on phones the close-up in the shop's grid of two loads a copy at least as wide as it is drawn", () => {
  // Its box in CSS px, measured in Chromium: half the screen less 44px. Drawn at twice that.
  const phones: { screen: Screen; box: number }[] = [
    { screen: { name: "phone 360 at 2", width: 360, dpr: 2 }, box: 136 },
    { screen: { name: "phone 375 at 2", width: 375, dpr: 2 }, box: 144 },
    { screen: PHONE, box: 151 },
    { screen: { name: "phone 430 at 3", width: 430, dpr: 3 }, box: 171 },
  ];
  const sizes = cardPhotoSizes({ closeUp: true, phoneColumns: 2 });
  for (const { screen, box } of phones) {
    const drawn = box * CLOSE_UP * screen.dpr;
    const file = chosenFile(sizes, screen);
    assert.ok(fileWidth(file) >= drawn, `${screen.name}: ${file} for ${drawn}px drawn`);
    // A copy, not the photo itself, and no wider than before the copies were sized for phones.
    assert.match(file, /\/sized\//, screen.name);
    assert.ok(fileWidth(file) <= fileWidth(chosenFile(CARD_BEFORE, screen)), `${screen.name}: ${file}`);
  }
  // The 390 phone at density 3 draws it 906px wide: the 1080 copy, not the 640.
  assert.match(chosenFile(sizes, PHONE), /\/sized\/1080\//);
});

test("on phones a photo on its own row loads a copy as wide as its box, not the photo itself", () => {
  // Measured in Chromium (9 December 2026): a card on its own row (home, gift guide, team orders) and the
  // product page's main photo are both the screen less 72px on phones. The hint used to say less 40px,
  // so the biggest phones asked past the 1080 copy and loaded the photo itself.
  const phones: Screen[] = [
    { name: "phone 360 at 2", width: 360, dpr: 2 },
    { name: "phone 375 at 2", width: 375, dpr: 2 },
    PHONE,
    { name: "phone 414 at 3", width: 414, dpr: 3 },
    { name: "phone 430 at 3", width: 430, dpr: 3 },
  ];
  const portrait = { width: 1122, height: 1402 }; // most product photos: 4:5, narrower than either box
  const wide = { width: 1400, height: 1048 }; // wider than its box: drawn wider than the box
  const hints = [
    { what: "card", sizes: (photo?: { width: number; height: number }) => cardPhotoSizes({ photo }), before: CARD_BEFORE },
    { what: "product page photo", sizes: (photo?: { width: number; height: number }) => productPagePhotoSizes({ photo }), before: PAGE_BEFORE },
  ];
  for (const { what, sizes, before } of hints) {
    for (const screen of phones) {
      const box = screen.width - 72;
      const file = chosenFile(sizes(portrait), screen);
      assert.ok(fileWidth(file) >= Math.min(box * screen.dpr, ORIGINAL_WIDTH), `${what} on ${screen.name}: ${file} for ${box * screen.dpr}px`);
      assert.ok(fileWidth(file) <= fileWidth(chosenFile(before, screen)), `${what} on ${screen.name}: ${file}, bigger than before`);
      // A wide photo fitted whole inside the product page's box loads just what it did before; one cropped
      // to fill a box asks for its drawn width (tests/wide-card-photos.test.ts). A photo of unknown shape
      // loads what it did before on both.
      if (what === "product page photo") {
        const contained = productPagePhotoSizes({ contained: true, photo: wide });
        assert.equal(chosenFile(contained, screen), chosenFile(before, screen), `${what} wide on ${screen.name}`);
      }
      assert.equal(chosenFile(sizes(), screen), chosenFile(before, screen), `${what} unknown shape on ${screen.name}`);
    }
    // The biggest phones: the 1080 copy (drawn 1074px), not the 1122px photo.
    assert.match(chosenFile(sizes(portrait), phones[4]), /\/sized\/1080\//, `${what} on phone 430 at 3`);
  }
  assert.equal(cardPhotoSizes({ closeUp: true, photo: portrait }), cardPhotoSizes({ closeUp: true }));
  assert.equal(
    cardPhotoSizes({ closeUp: true, phoneColumns: 2, photo: portrait }),
    cardPhotoSizes({ closeUp: true, phoneColumns: 2 })
  );
  assert.equal(cardPhotoSizes({ phoneColumns: 2, photo: portrait }), cardPhotoSizes({ phoneColumns: 2 }));
  assert.equal(productPagePhotoSizes({ closeUp: true, photo: portrait }), productPagePhotoSizes({ closeUp: true }));
  // Desktop hints don't change with the photo's shape.
  for (const screen of DESKTOPS) {
    assert.equal(chosenFile(cardPhotoSizes({ photo: portrait }), screen), chosenFile(cardPhotoSizes(), screen), screen.name);
    assert.equal(chosenFile(productPagePhotoSizes({ photo: portrait }), screen), chosenFile(productPagePhotoSizes(), screen), screen.name);
  }
});

test("cards and the product page take their hints from these, close-ups and the photo's shape counted", () => {
  const card = readFileSync("app/components/product/ProductCard.tsx", "utf8");
  assert.match(card, /sizes=\{cardPhotoSizes\(\{ closeUp: isChestDetail, phoneColumns, photo \}\)\}/);
  assert.match(readFileSync("app/products/ProductBrowser.tsx", "utf8"), /<ProductCard[^>]*phoneColumns=\{2\}/);
  assert.match(
    readFileSync("app/products/[handle]/ProductPageClient.tsx", "utf8"),
    /sizes=\{productPagePhotoSizes\(\{ closeUp: selectedFit === 'close-up', contained: selectedFit === 'contain', photo: selectedImage \}\)\}/
  );
  assert.match(readFileSync("app/products/[handle]/page.tsx", "utf8"), /width: node\.width,\s+height: node\.height,/);
});

/** The ICC profile a WebP file carries, if any (its ICCP chunk). */
function webpProfile(path: string): Buffer | null {
  const file = readFileSync(path);
  for (let at = 12; at + 8 <= file.length; ) {
    const size = file.readUInt32LE(at + 4);
    if (file.toString("ascii", at, at + 4) === "ICCP") return file.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size % 2);
  }
  return null;
}

/** The ICC profile a PNG carries, if any (its iCCP chunk: a name, a nul, a method byte, then deflated). */
function pngProfile(path: string): Buffer | null {
  const file = readFileSync(path);
  for (let at = 8; at + 8 <= file.length; ) {
    const size = file.readUInt32BE(at);
    if (file.toString("ascii", at + 4, at + 8) === "iCCP") {
      const data = file.subarray(at + 8, at + 8 + size);
      return inflateSync(data.subarray(data.indexOf(0) + 2));
    }
    at += 12 + size;
  }
  return null;
}

test("a photo whose colour profile isn't sRGB keeps it in its copies, so they show its colours", () => {
  // The For America hoodie photo carries a monitor's profile; without it, phones showed it darker.
  const own = pngProfile("public/images/products/a-ok-for-america-biz-rendered.png");
  assert.ok(own, "the photo has a colour profile");
  for (const width of [384, 640, 1080]) {
    const profile = webpProfile(`public/images/products/sized/${width}/a-ok-for-america-biz-rendered.webp`);
    assert.ok(profile, `${width} copy has a colour profile`);
    assert.ok(profile.equals(own), `${width} copy has the photo's own profile`);
  }
  // sRGB photos' copies carry none: browsers assume sRGB, and it would add up to 3 KB to each.
  assert.equal(webpProfile("public/images/products/sized/640/a-ok-local-minimum-tee-red.webp"), null);
});
