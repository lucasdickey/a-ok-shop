import { createHash } from "node:crypto";
import { getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import type { ShareImage } from "@/app/lib/share";
import { SITE_URL } from "@/app/lib/site";

/*
 * The free wallpapers page (/wallpapers): phone and desktop wallpapers made from the shop's own print
 * files, each set on one plain colour, with a link to the tee or hoodie it is printed on. It is a way in
 * for people who search for and share AI wallpapers; each one points at a product.
 *
 * The files are made by `npm run wallpapers` (scripts/make-wallpapers.ts) from the print files repository
 * (lucasdickey/a-ok-print-files), the same file Printful prints the product from (the catalog's
 * `printful.files`), and are kept in public/images/wallpapers/. Downloads are 256-colour PNGs, which every
 * phone and computer takes as a wallpaper; the page's previews are small WebP copies.
 *
 * Designs were picked from the products on sale for a clear single image, most of them among the owner's
 * kept favourites (print files TASTE.md, "More of"), and only where the whole picture meets the brand guide
 * (scripts/chaos-monkeys/BRAND.md) with no doubt: no other company's mark, and no shoe that reads as one
 * company's. So Sovereign and Embodied (a toe cap and sole band like Converse's), Serverless (a well-known
 * basketball shoe's colour blocking, with a black panel where its logo goes), Neural Net (a curved white band
 * on each shoe's side, close to a skate shoe's side stripe), and the designs whose print file the shop sells
 * still has a stripe or swoosh on a shoe, stay out (tests/wallpapers.test.ts names them).
 * A design whose product goes off sale leaves the page.
 *
 * A click on a product link keeps the visit tag WALLPAPERS_SOURCE_TAG (app/lib/source-tag.ts) for the visit,
 * as the topic pages do: the link's address stays plain, and a post's or ad's tag is never replaced. An
 * order that started here shows "Came from: wallpaper" in the owner's order email and `source_tag` on
 * the Stripe Checkout Session.
 */

/** The page's address. */
export const WALLPAPERS_PATH = "/wallpapers";

/** The visit tag a click on the page's product links keeps. */
export const WALLPAPERS_SOURCE_TAG = "wallpaper";

/** Search title and description (about 60 and 160 characters show in results). */
export const WALLPAPERS_TITLE = "Free AI Wallpapers for Phone and Desktop · A-OK";
export const WALLPAPERS_DESCRIPTION =
  "Free AI wallpapers for your phone and desktop: the A-OK ape from our tees and hoodies on deepfakes, the AI bubble, voice mode and more. Free for personal use.";

/**
 * The day what the page shows last changed, for the sitemap, beside a fingerprint of it
 * (wallpapersFingerprint): the designs shown, their products' names, colours and source files. A fixed
 * day, never the build time (as LIST_CHANGED in app/sitemap.ts): a product going off sale or renamed, or a
 * wallpaper added, removed, or made from another file or on another colour changes the fingerprint, and
 * tests/wallpapers.test.ts then fails with the new one. Set it here with the day the change goes live.
 */
export const WALLPAPERS_CHANGED = { day: "2026-12-17", fingerprint: "6d6ef66d4459" };

/** Where the files are served from (public/images/wallpapers/). */
export const WALLPAPER_DIR = "/images/wallpapers";

/** The sizes made for each design: a 6.7-inch phone's screen (iPhone Pro Max), and a 1440p desktop. */
export const WALLPAPER_SIZES = {
  phone: { width: 1290, height: 2796, label: "Phone" },
  desktop: { width: 2560, height: 1440, label: "Desktop" },
} as const;

export type WallpaperSize = keyof typeof WALLPAPER_SIZES;

/** The page's previews: the phone wallpaper, this wide (px), shown at most about 280 px wide. */
export const PREVIEW_WIDTH = 480;

/** The brand's three colours (BRAND.md, Palette), the only backgrounds a wallpaper uses. */
export const WALLPAPER_BACKGROUNDS = { bone: "#F1E8D6", ink: "#0B0B0C", red: "#C8161D" } as const;

export type WallpaperDesign = {
  /** The files' name: <id>-phone.png, <id>-desktop.png, preview/<id>.webp. */
  id: string;
  /** The product the art is printed on. */
  handle: string;
  /** The print file the wallpaper is made from, inside the print files repository: one of the product's `printful.files`. */
  source: string;
  background: keyof typeof WALLPAPER_BACKGROUNDS;
  /** What the picture shows, for screen readers and image search. */
  alt: string;
};

/**
 * Products whose print file draws another company's shoe or staging, from the brand checks of December 2026:
 * a toe cap and sole band like Converse's (Embodied, Sovereign), a well-known basketball shoe's colour blocking
 * with a black panel where its logo goes (Serverless), a curved white band on each shoe's side close to a skate
 * shoe's side stripe (Neural Net), stripes or a swoosh the shop's print file still has (Singularity, Similarity
 * Search, FLOPS, Temperature 0.0, All Angles, Transformer, Drip), and Apple's 1984 ad (2034 Prophecy). They stay
 * off this page and the press page's featured shirts (app/lib/press.ts). Remove one only once the shop prints a
 * file with plain shoes, its photos show them, and the whole picture is judged again against BRAND.md.
 */
export const OTHER_COMPANY_MARK_HANDLES: readonly string[] = [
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

/** The designs, in the page's order: colours alternate so neighbours differ. */
export const WALLPAPER_DESIGNS: readonly WallpaperDesign[] = [
  {
    id: "deepfake",
    handle: "a-ok-deepfake-hoodie",
    source: "merch/2026-10-18-apparel-11/a-ok-deepfake-hoodie-print.png",
    background: "ink",
    alt: "The A-OK ape holding up a mask of his own face, in a red Apes On Keys hoodie, on black.",
  },
  {
    id: "voice-mode",
    handle: "a-ok-voice-mode-tee",
    source: "merch/2026-10-14-face2-5/a-ok-voice-mode-tee-print.png",
    background: "bone",
    alt: "The A-OK ape's head drawn as a machine, a speaker cone in his open mouth, on cream.",
  },
  {
    id: "ai-powered",
    handle: "a-ok-ai-powered-tee",
    source: "merch/2026-10-14-face-7/a-ok-ai-powered-tee-print.png",
    background: "red",
    alt: "The A-OK ape holding a robot mask over half his face, on a torn street poster on red.",
  },
  {
    id: "escape-key",
    handle: "a-ok-escape-key-hoodie",
    source: "merch/2026-10-14-face-11/a-ok-escape-key-hoodie-print.png",
    background: "ink",
    alt: "The A-OK ape climbing out of a giant Esc key, on black.",
  },
  {
    id: "bubble",
    handle: "a-ok-bubble-hoodie",
    source: "merch/2026-11-25-6/a-ok-bubble-hoodie-print.png",
    background: "bone",
    alt: "The A-OK ape blowing a big red bubble, in a cream Apes On Keys hoodie, on cream.",
  },
  {
    id: "inpainting",
    handle: "a-ok-inpainting-tee",
    source: "merch/2026-10-27-apparel2-3/a-ok-inpainting-tee-print.png",
    background: "ink",
    alt: "The A-OK ape with a paintbrush, painting in a torn patch of his own hoodie, on black.",
  },
  {
    id: "long-context",
    handle: "a-ok-long-context-tee",
    source: "merch/2026-10-14-face2-1/a-ok-long-context-tee-print-light-ink.png",
    background: "ink",
    alt: "The A-OK ape holding up a long red scroll that piles at his feet, on black.",
  },
];

/** A wallpaper's file address (from the site's root). */
export function wallpaperFile(id: string, size: WallpaperSize): string {
  return `${WALLPAPER_DIR}/${id}-${size}.png`;
}

/** A design's preview address (from the site's root). */
export function wallpaperPreview(id: string): string {
  return `${WALLPAPER_DIR}/preview/${id}.webp`;
}

/** The name a download is saved under. */
export function wallpaperDownloadName(id: string, size: WallpaperSize): string {
  return `a-ok-${id}-${size}-wallpaper.png`;
}

/** The page's share card, drawn by the same script: five phone wallpapers side by side, no words. */
export const WALLPAPERS_SHARE_IMAGE: ShareImage = {
  url: `${WALLPAPER_DIR}/share.jpg`,
  width: 1200,
  height: 630,
  alt: "Five free A-OK phone wallpapers side by side: the ape on black, cream and red.",
};

/** The designs whose product is on sale today, each with its product, in the page's order. */
export function wallpapersOnSale(
  products: readonly SimpleProduct[] = getAllProducts()
): Array<{ design: WallpaperDesign; product: SimpleProduct }> {
  return WALLPAPER_DESIGNS.flatMap((design) => {
    const product = products.find((p) => p.handle === design.handle);
    return product ? [{ design, product }] : [];
  });
}

/** A short fingerprint of what the page shows: each design shown, its product's name, its colour and its source file. */
export function wallpapersFingerprint(shown = wallpapersOnSale()): string {
  const facts = shown.map(({ design, product }) => [design.id, design.handle, product.title, design.background, design.source]);
  return createHash("sha256").update(JSON.stringify(facts)).digest("hex").slice(0, 12);
}

/**
 * The image sitemap's entry for the page, every wallpaper it offers as full addresses: one entry, or none
 * when no design is on sale (a page entry with no images is no use to Google Images).
 */
export function wallpaperImageEntries(shown = wallpapersOnSale()): Array<{ url: string; images: string[] }> {
  const images = shown.flatMap(({ design }) =>
    (Object.keys(WALLPAPER_SIZES) as WallpaperSize[]).map((size) => `${SITE_URL}${wallpaperFile(design.id, size)}`)
  );
  return images.length > 0 ? [{ url: `${SITE_URL}${WALLPAPERS_PATH}`, images }] : [];
}
