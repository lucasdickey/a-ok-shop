import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, openSync, readSync, closeSync, readFileSync, statSync } from "node:fs";
import { getImageProps } from "next/image";
import catalogData from "../product-catalog.json";
import sized from "@/app/data/sized-product-photos.json";
import {
  cardPhotoSizes,
  coverScale,
  photoCopyWidths,
  productPagePhotoFit,
  productPagePhotoSizes,
  productPhotoLoader,
} from "@/app/lib/product-photo";

/*
 * Wide photos on phone cards (9 December 2026). A photo wider than a card's 7:8 box is cropped to fill it,
 * so it is drawn wider than the box: Hallucination Club (4:3) at 1.53 times. Its hint asked for the box,
 * so a 390px phone at density 3 loaded the 1080 copy and drew it about 1,456px wide. Cards now ask for the
 * drawn width, and wide photos have a copy up to 1920px, so they don't fall back on the photo itself (for
 * some a PNG of nearly 1 MB) when a phone asks for more than 1080px.
 *
 * Boxes in CSS px, measured in Chromium on a built copy of the shop: a card on its own row (home, gift
 * guide, LLM shirts, team orders) is the screen less 72px; in the shop's grid of two, half the screen
 * less 44px.
 */

const CARD_BOX = 7 / 8;
const PHONES = [
  { name: "phone 360 at 2", width: 360, dpr: 2 },
  { name: "phone 375 at 2", width: 375, dpr: 2 },
  { name: "phone 390 at 3", width: 390, dpr: 3 },
  { name: "phone 414 at 3", width: 414, dpr: 3 },
  { name: "phone 430 at 3", width: 430, dpr: 3 },
];
const LAYOUTS = [
  { what: "own row", phoneColumns: 1 as const, box: (w: number) => w - 72 },
  { what: "shop grid", phoneColumns: 2 as const, box: (w: number) => w / 2 - 44 },
];

/** A local image's width and height, read from its header: PNG, JPEG or WebP. */
function imageSize(path: string): { width: number; height: number } {
  const fd = openSync(path, "r");
  const head = Buffer.alloc(64 * 1024);
  const n = readSync(fd, head, 0, head.length, 0);
  closeSync(fd);
  const b = head.subarray(0, n);
  if (b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
    const kind = b.toString("ascii", 12, 16);
    if (kind === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (kind === "VP8L") {
      const bits = b.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (kind === "VP8X") return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      const marker = b[i + 1];
      const length = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      }
      i += 2 + length;
    }
  }
  throw new Error(`can't read the size of ${path}`);
}

const fileWidths = new Map<string, number>();
/** The real width of a file the shop serves, by its address. */
function fileWidth(url: string): number {
  if (!fileWidths.has(url)) fileWidths.set(url, imageSize(`public${url}`).width);
  return fileWidths.get(url)!;
}

/** A `sizes` length at a screen width: "45vw", "360px", "calc(50vw - 26px)" or "calc(152.7vw - 109px)". */
function lengthAt(length: string, screenWidth: number): number {
  const calc = length.match(/^calc\(([\d.]+)vw - (\d+)px\)$/);
  if (calc) return (Number(calc[1]) * screenWidth) / 100 - Number(calc[2]);
  const vw = length.match(/^(\d+)vw$/);
  if (vw) return (Number(vw[1]) * screenWidth) / 100;
  const px = length.match(/^(\d+)px$/);
  if (px) return Number(px[1]);
  throw new Error(`unknown length ${length}`);
}

/** The phone length of a `sizes` hint at a screen width: the first `(max-width: Npx)` the screen fits. */
function phoneLength(sizes: string, screenWidth: number): number {
  for (const part of sizes.split(/,\s*(?![^()]*\))/)) {
    const media = part.match(/^\(max-width: (\d+)px\)\s+(.+)$/);
    assert.ok(media && Number(media[1]) <= 767, `${sizes} has no phone length for ${screenWidth}px`);
    if (screenWidth <= Number(media[1])) return lengthAt(media[2], screenWidth);
  }
  throw new Error(`no phone length for ${screenWidth}px in ${sizes}`);
}

/** The file a browser loads: from Next's own srcset, the narrowest candidate at least as wide as asked. */
function chosenFile(src: string, sizes: string, screen: { width: number; dpr: number }): string {
  const asked = phoneLength(sizes, screen.width) * screen.dpr;
  const { props } = getImageProps({ src, alt: "", fill: true, sizes, loader: productPhotoLoader });
  const candidates = String(props.srcSet)
    .split(", ")
    .map((entry) => {
      const [url, w] = entry.split(" ");
      return { url, w: parseInt(w, 10) };
    });
  return (candidates.find((c) => c.w >= asked) ?? candidates[candidates.length - 1]).url;
}

type Photo = { url: string; width: number; height: number; presentation?: string };
const photos: Photo[] = [];
for (const { node } of (catalogData as any).products.edges) {
  for (const { node: image } of node.images?.edges ?? []) photos.push(image);
}
const local = Array.from(new Map(photos.filter((p) => p.url.startsWith("/images/")).map((p) => [p.url, p] as const)).values());

test("every catalog photo's width and height are its file's", () => {
  // The hints rest on these: a wrong size could ask for too small a copy.
  assert.ok(local.length > 200);
  for (const photo of local) {
    assert.ok(existsSync(`public${photo.url}`), photo.url);
    assert.deepEqual(imageSize(`public${photo.url}`), { width: photo.width, height: photo.height }, photo.url);
  }
});

test("every listed copy exists, and only wide photos have one up to 1920px", () => {
  for (const [name, widths] of Object.entries(sized as Record<string, number[]>)) {
    const own = imageSize(`public/images/products/${name}`);
    for (const width of widths) {
      const copy = `public/images/products/sized/${width}/${name.replace(/\.[^.]+$/, "")}.webp`;
      assert.ok(existsSync(copy), copy);
      assert.equal(imageSize(copy).width, Math.min(width, own.width), copy);
    }
    if (widths.includes(1920)) assert.ok(own.width / own.height > CARD_BOX, name);
  }
});

test("on phones a wide photo on a card loads a file at least as wide as it is drawn, or the widest there is", () => {
  const wide = local.filter((p) => p.width / p.height > CARD_BOX && photoCopyWidths(p.url).length > 0);
  assert.ok(wide.some((p) => p.url.includes("hallucination-club-2026-edition")));
  for (const photo of wide) {
    const scale = coverScale(photo, CARD_BOX)!;
    const copies = photoCopyWidths(photo.url).map((w) => productPhotoLoader({ src: photo.url, width: w }));
    const widest = Math.max(photo.width, ...copies.map(fileWidth));
    for (const layout of LAYOUTS) {
      const sizes = cardPhotoSizes({ phoneColumns: layout.phoneColumns, photo });
      for (const screen of PHONES) {
        const drawn = Math.round(layout.box(screen.width) * scale * screen.dpr);
        const file = chosenFile(photo.url, sizes, screen);
        const where = `${photo.url} (${layout.what}) on ${screen.name}: ${file} for ${drawn}px drawn`;
        assert.ok(fileWidth(file) >= Math.min(drawn, widest), where);
        // A copy that covers it is sent, not the photo itself.
        if (copies.some((c) => fileWidth(c) >= drawn)) assert.match(file, /\/sized\//, where);
      }
    }
  }
});

test("a photo that fits its card, one of unknown shape, and a close-up on its own row keep their hints", () => {
  const portrait = { width: 1122, height: 1402 };
  const desktop = "(max-width: 1100px) 50vw, 33vw";
  assert.equal(cardPhotoSizes({ photo: portrait }), `(max-width: 720px) calc(100vw - 72px), ${desktop}`);
  assert.equal(cardPhotoSizes({ phoneColumns: 2, photo: portrait }), `(max-width: 720px) calc(50vw - 26px), ${desktop}`);
  assert.equal(cardPhotoSizes(), `(max-width: 720px) calc(100vw - 40px), ${desktop}`);
  assert.equal(cardPhotoSizes({ phoneColumns: 2 }), `(max-width: 720px) calc(50vw - 26px), ${desktop}`);
  assert.equal(cardPhotoSizes({ closeUp: true, phoneColumns: 2, photo: portrait }), cardPhotoSizes({ closeUp: true, phoneColumns: 2 }));
  assert.equal(cardPhotoSizes({ closeUp: true, photo: { width: 1400, height: 1048 } }), cardPhotoSizes({ closeUp: true }));
  // Exactly 7:8 fits.
  assert.equal(cardPhotoSizes({ photo: { width: 700, height: 800 } }), cardPhotoSizes({ photo: portrait }));
});

test("a wide card's hint is its box times its shape over the box's, rounded up, and desktop hints don't change", () => {
  const club = { width: 1400, height: 1048 }; // Hallucination Club, 1.53 times its box
  assert.equal(cardPhotoSizes({ photo: club }), "(max-width: 720px) calc(152.7vw - 109px), (max-width: 1100px) 50vw, 33vw");
  assert.equal(cardPhotoSizes({ phoneColumns: 2, photo: club }), "(max-width: 720px) calc(76.4vw - 67px), (max-width: 1100px) 50vw, 33vw");
  for (const screen of PHONES) {
    for (const layout of LAYOUTS) {
      const asked = lengthAt(cardPhotoSizes({ phoneColumns: layout.phoneColumns, photo: club }).split(/,\s*(?![^()]*\))/)[0].replace(/^\(max-width: 720px\)\s+/, ""), screen.width);
      const drawn = layout.box(screen.width) * coverScale(club, CARD_BOX)!;
      assert.ok(asked >= drawn && asked <= drawn + 1.5, `${layout.what} on ${screen.name}: asks ${asked} for ${drawn}`);
    }
  }
});

/*
 * Wide photos on the product page (9 December 2026). The main photo sits in a square box the screen less
 * 72px wide on phones. A photo wider than square and cropped to fill it (object-cover) is drawn wider than
 * the box, by its shape: Hallucination Club (4:3) at 1.34 times. Its hint asked for the screen less 40px,
 * so a 390px phone at density 3 loaded the 1080 copy and drew it about 1,274px wide. A full view whose
 * close-up uses the same file is fitted whole inside the box (object-contain), no wider than the box, and
 * keeps its hint; so does a chest close-up.
 */

const PAGE_BOX = 1;
const pageBox = (screenWidth: number) => screenWidth - 72;

/** The hint the product page's main photo had before: the screen less 40px, or less 72px for a photo that fits. */
function pageSizesBefore(closeUp: boolean, photo: { width: number; height: number }): string {
  const phone = !closeUp && photo.width / photo.height <= PAGE_BOX ? "calc(100vw - 72px)" : "calc(100vw - 40px)";
  return `(max-width: 767px) ${phone}, (max-width: 1360px) ${closeUp ? 90 : 45}vw, ${closeUp ? 1200 : 600}px`;
}

type PagePhoto = Photo & { url: string };
const pages: { handle: string; images: PagePhoto[] }[] = (catalogData as any).products.edges.map(({ node }: any) => ({
  handle: node.handle,
  images: (node.images?.edges ?? []).map(({ node: image }: any) => image),
}));

/** Every local photo that can be a product page's main photo, with how the page draws it and its hint. */
const mainPhotos = pages.flatMap(({ handle, images }) =>
  images
    .filter((photo) => photo.url.startsWith("/images/") && photo.width && photo.height)
    .map((photo) => {
      const fit = productPagePhotoFit(photo, images);
      const sizes = productPagePhotoSizes({ closeUp: fit === "close-up", contained: fit === "contain", photo });
      return { handle, photo, fit, sizes, before: pageSizesBefore(fit === "close-up", photo) };
    })
);

/** How wide the page draws the main photo, in device px. */
function pageDrawn(fit: string, photo: Photo, screen: { width: number; dpr: number }): number {
  const box = pageBox(screen.width);
  const shape = photo.width / photo.height;
  if (fit === "contain") return Math.round(box * Math.min(1, shape / PAGE_BOX) * screen.dpr);
  return Math.round(box * coverScale(photo, PAGE_BOX)! * (fit === "close-up" ? 2 : 1) * screen.dpr);
}

test("on phones a wide product page photo cropped to fill its box loads a file at least as wide as it is drawn, or the widest there is", () => {
  const wide = mainPhotos.filter((m) => m.fit === "cover" && m.photo.width / m.photo.height > PAGE_BOX);
  assert.ok(wide.some((m) => m.handle === "hallucination-club-2026-edition"));
  assert.ok(wide.some((m) => m.handle === "a-ok-all-angles-tee"));
  for (const { handle, photo, fit, sizes } of wide) {
    const copies = photoCopyWidths(photo.url).map((w) => productPhotoLoader({ src: photo.url, width: w }));
    const widest = Math.max(photo.width, ...copies.map(fileWidth));
    for (const screen of PHONES) {
      const drawn = pageDrawn(fit, photo, screen);
      const file = chosenFile(photo.url, sizes, screen);
      const where = `${handle} ${photo.url} on ${screen.name}: ${file} for ${drawn}px drawn`;
      assert.ok(fileWidth(file) >= Math.min(drawn, widest), where);
      // A copy that covers it is sent, not the photo itself.
      if (copies.some((c) => fileWidth(c) >= drawn)) assert.match(file, /\/sized\//, where);
    }
  }
});

test("on phones no product page photo gets heavier where it was already sharp, and none gets narrower", () => {
  let checked = 0;
  for (const { handle, photo, fit, sizes, before } of mainPhotos) {
    for (const screen of PHONES) {
      const drawn = pageDrawn(fit, photo, screen);
      const was = chosenFile(photo.url, before, screen);
      const now = chosenFile(photo.url, sizes, screen);
      const where = `${handle} ${photo.url} (${fit}) on ${screen.name}: ${was} then ${now}, ${drawn}px drawn`;
      assert.ok(fileWidth(now) >= Math.min(fileWidth(was), drawn), where);
      if (fileWidth(was) >= drawn) assert.ok(statSync(`public${now}`).size <= statSync(`public${was}`).size, where);
      checked++;
    }
  }
  assert.ok(checked > 1000, `${checked}`);
});

test("a wide photo fitted inside the product page's box, a close-up and one of unknown shape keep their hints", () => {
  const club = { width: 1400, height: 1048 };
  const portrait = { width: 1122, height: 1402 };
  const desktop = "(max-width: 1360px) 45vw, 600px";
  assert.equal(productPagePhotoSizes({ photo: club }), `(max-width: 767px) calc(133.6vw - 96px), ${desktop}`);
  assert.equal(productPagePhotoSizes({ contained: true, photo: club }), `(max-width: 767px) calc(100vw - 40px), ${desktop}`);
  assert.equal(productPagePhotoSizes({ photo: portrait }), `(max-width: 767px) calc(100vw - 72px), ${desktop}`);
  assert.equal(productPagePhotoSizes({ contained: true, photo: portrait }), productPagePhotoSizes({ photo: portrait }));
  assert.equal(productPagePhotoSizes(), `(max-width: 767px) calc(100vw - 40px), ${desktop}`);
  assert.equal(productPagePhotoSizes({ closeUp: true, photo: club }), productPagePhotoSizes({ closeUp: true }));
  // Exactly square fits.
  assert.equal(productPagePhotoSizes({ photo: { width: 900, height: 900 } }), productPagePhotoSizes({ photo: portrait }));
  for (const screen of PHONES) {
    const asked = lengthAt("calc(133.6vw - 96px)", screen.width);
    const drawn = pageBox(screen.width) * coverScale(club, PAGE_BOX)!;
    assert.ok(asked >= drawn && asked <= drawn + 1.5, `${screen.name}: asks ${asked} for ${drawn}`);
  }
});

test("the product page draws and sizes its main photo by one rule", () => {
  const front = { url: "/images/products/x.webp", width: 1400, height: 1048 };
  const closeUp = { ...front, presentation: "chest-detail" };
  const other = { url: "/images/products/y.webp", width: 1400, height: 1048 };
  assert.equal(productPagePhotoFit(closeUp, [front, closeUp, other]), "close-up");
  assert.equal(productPagePhotoFit(front, [front, closeUp, other]), "contain");
  assert.equal(productPagePhotoFit(other, [front, closeUp, other]), "cover");
  assert.equal(productPagePhotoFit(undefined, [front, closeUp]), "cover");
  const page = readFileSync("app/products/[handle]/ProductPageClient.tsx", "utf8");
  assert.match(page, /const fit = productPagePhotoFit\(image, images\);/);
  assert.match(page, /const selectedFit = productPagePhotoFit\(selectedImage, images\);/);
  assert.match(
    page,
    /sizes=\{productPagePhotoSizes\(\{ closeUp: selectedFit === 'close-up', contained: selectedFit === 'contain', photo: selectedImage \}\)\}/
  );
});

/*
 * The chest close-up on phones (9 December 2026). On its own row or as the product page's main photo it is
 * drawn at twice a box the screen less 72px wide, wider than the photo itself on every phone. Its hint, the
 * screen less 40px, sent a 360px phone at density 2 the 640 copy for 1,152px drawn. Below 400px it now asks
 * for 360px, so density 2 and 3 load at least the 1080 copy, and no phone loads a narrower file than before.
 */
const CLOSE_UP_PHONES = [
  ...PHONES,
  { name: "phone 320 at 2", width: 320, dpr: 2 },
  { name: "phone 360 at 3", width: 360, dpr: 3 },
  { name: "phone 393 at 2.75", width: 393, dpr: 2.75 },
  { name: "phone 412 at 2.625", width: 412, dpr: 2.625 },
  { name: "phone 430 at 2", width: 430, dpr: 2 },
];

test("on phones a chest close-up loads at least the 1080 copy, and never a narrower file than before", () => {
  const closeUps = photos.filter((p) => p.presentation === "chest-detail" && p.url.startsWith("/images/"));
  const yellow = closeUps.find((p) => p.url.endsWith("a-ok-all-angles-tee-yellow-front.webp"));
  assert.ok(yellow);
  const plain = "calc(100vw - 40px)";
  for (const photo of closeUps) {
    const hints = [
      {
        what: "product page",
        sizes: productPagePhotoSizes({ closeUp: true, photo }),
        before: `(max-width: 767px) ${plain}, (max-width: 1360px) 90vw, 1200px`,
      },
      {
        what: "card on its own row",
        sizes: cardPhotoSizes({ closeUp: true, photo }),
        before: `(max-width: 720px) ${plain}, (max-width: 1100px) 100vw, 66vw`,
      },
    ];
    for (const { what, sizes, before } of hints) {
      for (const screen of CLOSE_UP_PHONES) {
        const was = chosenFile(photo.url, before, screen);
        const now = chosenFile(photo.url, sizes, screen);
        const where = `${photo.url} (${what}) on ${screen.name}: ${was} then ${now}`;
        assert.ok(fileWidth(now) >= Math.min(1080, photo.width), where);
        assert.ok(fileWidth(now) >= fileWidth(was), where);
      }
    }
  }
  // The 360px phone at density 2 got the 640 copy; now the 1080 copy, not the photo itself.
  const before = `(max-width: 767px) ${plain}, (max-width: 1360px) 90vw, 1200px`;
  const page = productPagePhotoSizes({ closeUp: true, photo: yellow });
  assert.match(chosenFile(yellow.url, before, PHONES[0]), /\/sized\/640\//);
  assert.match(chosenFile(yellow.url, page, PHONES[0]), /\/sized\/1080\//);
});

test("a close-up asks for at least 360px below 400px on its own row and the product page, not in the shop's grid", () => {
  assert.equal(
    productPagePhotoSizes({ closeUp: true }),
    "(max-width: 400px) 360px, (max-width: 767px) calc(100vw - 40px), (max-width: 1360px) 90vw, 1200px"
  );
  assert.equal(
    cardPhotoSizes({ closeUp: true }),
    "(max-width: 400px) 360px, (max-width: 720px) calc(100vw - 40px), (max-width: 1100px) 100vw, 66vw"
  );
  assert.equal(cardPhotoSizes({ closeUp: true, phoneColumns: 2 }), "(max-width: 720px) calc(100vw - 88px), (max-width: 1100px) 100vw, 66vw");
  assert.ok(!productPagePhotoSizes().includes("(max-width: 400px)"));
  assert.ok(!cardPhotoSizes().includes("(max-width: 400px)"));
  // At 400px the plain hint asks 360px too, so the two meet.
  assert.equal(lengthAt("calc(100vw - 40px)", 400), 360);
});
