import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getImageProps } from "next/image";
import { photoCopyWidths, productPhotoLoader } from "@/app/lib/product-photo";
import {
  CLUB_SIZES_BEFORE,
  HERO_SIZES_BEFORE,
  clubPhotoSizes,
  heroPhotoSizes,
  photoShape,
} from "@/app/lib/home-photos";

/*
 * The home page's two big photos (9 December 2026). The club photo beside "Real human." asked for 90% of
 * the screen on phones. It is drawn at the screen less 104px, so on 414 and 430 px phones at density 3 the
 * browser loaded its 2.8 MB original where the 163 KB 1080 copy covers it, and on 360 and 375 px phones the
 * 1080 copy where the 640 covers it. The hero photo had the same 90% hint.
 *
 * Boxes are CSS px, unrotated, measured in Chromium on a built copy of the shop (main at #146).
 * The hero is 350px tall below 1024 and 470px from 1024; the club box is 4:5.
 */

const CLUB_PHOTO = "/images/products/same-vibes-but-more-0.png"; // 1452 × 2048
const HERO_PHOTO = "/images/products/a-ok-sovereign-tee-red.webp"; // 1122 × 1402, 4:5 like most first photos

type Screen = { name: string; width: number; dpr: number; hero: number; heroHeight: number; club: number };
const SCREENS: Screen[] = [
  { name: "phone 320 at 2", width: 320, dpr: 2, hero: 200, heroHeight: 350, club: 216 },
  { name: "phone 360 at 2", width: 360, dpr: 2, hero: 240, heroHeight: 350, club: 256 },
  { name: "phone 375 at 2", width: 375, dpr: 2, hero: 255, heroHeight: 350, club: 271 },
  { name: "phone 390 at 3", width: 390, dpr: 3, hero: 270, heroHeight: 350, club: 286 },
  { name: "phone 414 at 3", width: 414, dpr: 3, hero: 294, heroHeight: 350, club: 310 },
  { name: "phone 430 at 3", width: 430, dpr: 3, hero: 310, heroHeight: 350, club: 326 },
  { name: "small tablet 600 at 2", width: 600, dpr: 2, hero: 474, heroHeight: 350, club: 496 },
  { name: "tablet 768 at 2", width: 768, dpr: 2, hero: 474, heroHeight: 350, club: 624 },
  { name: "tablet 1023 at 2", width: 1023, dpr: 2, hero: 474, heroHeight: 350, club: 879 },
  { name: "tablet 1024 at 2", width: 1024, dpr: 2, hero: 376, heroHeight: 470, club: 352 },
  { name: "laptop 1200 at 2", width: 1200, dpr: 2, hero: 466, heroHeight: 470, club: 440 },
  { name: "desktop 1280", width: 1280, dpr: 1, hero: 466, heroHeight: 470, club: 456 },
  { name: "desktop 1440 at 2", width: 1440, dpr: 2, hero: 466, heroHeight: 470, club: 536 },
  { name: "laptop 1536 at 125%", width: 1536, dpr: 1.25, hero: 466, heroHeight: 470, club: 560 },
  { name: "desktop 1920", width: 1920, dpr: 1, hero: 466, heroHeight: 470, club: 560 },
];

/** A `sizes` length at a screen width: "45vw", "600px" or "calc(50vw - 26px)". */
function lengthAt(length: string, screenWidth: number): number {
  const calc = length.match(/^calc\((\d+)vw - (\d+)px\)$/);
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

/** The file's pixel width a browser loads: Next's narrowest candidate at least as wide as asked. */
function loadedWidth(src: string, sizes: string, screen: Screen): number {
  const { props } = getImageProps({ src, alt: "", fill: true, sizes, loader: productPhotoLoader });
  const candidates = String(props.srcSet)
    .split(", ")
    .map((entry) => {
      const [url, w] = entry.split(" ");
      return { url, w: parseInt(w, 10) };
    });
  const asked = askedWidth(sizes, screen);
  const url = (candidates.find((c) => c.w >= asked) ?? candidates[candidates.length - 1]).url;
  const copy = url.match(/\/sized\/(\d+)\//);
  return copy ? Number(copy[1]) : photoShape(src)!.width;
}

/** Device px a photo is drawn at under object-cover: its box, or the box's height times its shape if wider. */
function drawnWidth(src: string, boxWidth: number, boxHeight: number, dpr: number): number {
  const { width, height } = photoShape(src)!;
  return Math.max(boxWidth, boxHeight * (width / height)) * dpr;
}

function checkPhoto(what: string, src: string, sizes: string, before: string, box: (s: Screen) => [number, number]) {
  const { width: original } = photoShape(src)!;
  for (const screen of SCREENS) {
    const [w, h] = box(screen);
    const drawn = drawnWidth(src, w, h, screen.dpr);
    const now = loadedWidth(src, sizes, screen);
    const was = loadedWidth(src, before, screen);
    assert.ok(now >= Math.min(drawn, original), `${what} on ${screen.name}: loads ${now}px, drawn ${Math.round(drawn)}px`);
    assert.ok(now <= was, `${what} on ${screen.name}: loads ${now}px, more than the ${was}px it loaded before`);
  }
}

test("the club photo loads its 1080 copy on the biggest phones and the 640 on small ones", () => {
  const sizes = clubPhotoSizes(CLUB_PHOTO);
  const at = (name: string) => loadedWidth(CLUB_PHOTO, sizes, SCREENS.find((s) => s.name === name)!);
  assert.equal(at("phone 430 at 3"), 1080);
  assert.equal(at("phone 414 at 3"), 1080);
  assert.equal(at("phone 390 at 3"), 1080);
  assert.equal(at("phone 375 at 2"), 640);
  assert.equal(at("phone 360 at 2"), 640);
  assert.equal(at("desktop 1440 at 2"), 1080);
});

test("the club photo is never drawn wider than the file it loads, nor loads a wider file than before", () => {
  const sizes = clubPhotoSizes(CLUB_PHOTO);
  checkPhoto("club photo", CLUB_PHOTO, sizes, CLUB_SIZES_BEFORE, (s) => [s.club, s.club * 1.25]);
});

test("the hero photo is never drawn wider than the file it loads, nor loads a wider file than before", () => {
  const sizes = heroPhotoSizes(HERO_PHOTO);
  checkPhoto("hero photo", HERO_PHOTO, sizes, HERO_SIZES_BEFORE, (s) => [s.hero, s.heroHeight]);
  const at = (name: string) => loadedWidth(HERO_PHOTO, sizes, SCREENS.find((s) => s.name === name)!);
  assert.equal(at("phone 430 at 3"), 1080);
  assert.equal(at("phone 414 at 3"), 1080);
  assert.equal(at("phone 375 at 2"), 640);
});

test("a hero photo of any shape in the catalog is drawn no wider than the file it loads", () => {
  const catalog = JSON.parse(readFileSync("product-catalog.json", "utf8"));
  const urls = new Set<string>();
  for (const { node } of catalog.products.edges) {
    const url = node.images.edges[0]?.node.url;
    if (url && photoCopyWidths(url).length > 0) urls.add(url);
  }
  assert.ok(urls.size > 40);
  for (const url of Array.from(urls)) {
    const sizes = heroPhotoSizes(url);
    const { width: original } = photoShape(url)!;
    for (const screen of SCREENS) {
      const drawn = drawnWidth(url, screen.hero, screen.heroHeight, screen.dpr);
      const now = loadedWidth(url, sizes, screen);
      assert.ok(now >= Math.min(drawn, original), `${url} on ${screen.name}: loads ${now}px, drawn ${Math.round(drawn)}px`);
    }
  }
});

test("a photo whose shape is unknown, or a club photo wider than its box, keeps the old hint", () => {
  assert.equal(heroPhotoSizes("/images/products/not-in-the-catalog.webp"), HERO_SIZES_BEFORE);
  assert.equal(heroPhotoSizes(undefined), HERO_SIZES_BEFORE);
  assert.equal(clubPhotoSizes("/images/products/not-in-the-catalog.webp"), CLUB_SIZES_BEFORE);
  assert.equal(clubPhotoSizes("/images/products/hallucination-club-2026-edition-2.webp"), CLUB_SIZES_BEFORE);
});

test("the home page uses these hints for its hero and club photos", () => {
  const page = readFileSync("app/page.tsx", "utf8");
  assert.match(page, /sizes=\{heroPhotoSizes\(heroImage\.url\)\}/);
  assert.match(page, /sizes=\{clubPhotoSizes\(clubImage\.url\)\}/);
  assert.doesNotMatch(page, /sizes="\(max-width: 1024px\) 90vw/);
});

test("a phone's first screen has the first shirt: the jokes and the small line follow its ticket below 640px", () => {
  const page = readFileSync("app/page.tsx", "utf8");
  const hero = page.slice(page.indexOf("{/* Hero */}"), page.indexOf("{/* Ticker */}"));
  // Written once each, and shown in one place at any width: around the button from sm, after the ticket below it.
  for (const text of ["For the confidently incorrect.", "No login. No secret handshake."]) assert.equal(page.split(text).length, 2, text);
  for (const name of ["heroJokes", "heroSmallLine"]) {
    assert.equal(hero.split(`<div className="hidden sm:block">{${name}}</div>`).length, 2, name);
    assert.equal(hero.split(`{${name}}`).length, 3, name);
  }
  assert.match(hero, /Choose your options[\s\S]*<\/Link>[\s\S]*<div className="[^"]*\bsm:hidden">\s*\{heroJokes\}\s*\{heroSmallLine\}\s*<\/div>\s*<\/section>/);
  // The headline takes two lines on phones and four from sm; what the shop is, and the button, stay above the photo.
  assert.equal(hero.match(/<br className="hidden sm:inline" \/>/g)?.length, 2);
  const order = ["</h1>", "A-OK is the Apes On Keys shop.", "Shop the collection.", "<ProductPhoto"].map((text) => hero.indexOf(text));
  assert.ok(order.every((at, i) => at > (order[i - 1] ?? 0)), String(order));
});
