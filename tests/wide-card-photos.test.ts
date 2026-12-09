import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, openSync, readSync, closeSync } from "node:fs";
import { getImageProps } from "next/image";
import catalogData from "../product-catalog.json";
import sized from "@/app/data/sized-product-photos.json";
import { cardPhotoSizes, coverScale, photoCopyWidths, productPhotoLoader } from "@/app/lib/product-photo";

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

/** A `sizes` length at a screen width: "45vw", "calc(50vw - 26px)" or "calc(152.7vw - 109px)". */
function lengthAt(length: string, screenWidth: number): number {
  const calc = length.match(/^calc\(([\d.]+)vw - (\d+)px\)$/);
  if (calc) return (Number(calc[1]) * screenWidth) / 100 - Number(calc[2]);
  const vw = length.match(/^(\d+)vw$/);
  if (vw) return (Number(vw[1]) * screenWidth) / 100;
  throw new Error(`unknown length ${length}`);
}

/** The file a browser loads: from Next's own srcset, the narrowest candidate at least as wide as asked. */
function chosenFile(src: string, sizes: string, screen: { width: number; dpr: number }): string {
  const media = sizes.split(/,\s*(?![^()]*\))/)[0].match(/^\(max-width: (\d+)px\)\s+(.+)$/);
  assert.ok(media && screen.width <= Number(media[1]), sizes);
  const asked = lengthAt(media[2], screen.width) * screen.dpr;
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
