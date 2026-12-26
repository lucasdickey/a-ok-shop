import sized from "@/app/data/sized-product-photos.json";

/*
 * Phone-sized copies of the shop's own product photos. scripts/make-phone-photos.py writes WebP copies
 * 384, 640 and 1080 px wide to public/images/products/sized/<width>/ and lists them in
 * app/data/sized-product-photos.json. For each width the browser asks for (from the image's `sizes`
 * and the screen), the smallest copy at least that wide is sent, so a photo is never shown with fewer
 * pixels than it would get today; wider than the widest copy, or with no copy, the photo itself.
 */

const PHOTOS = "/images/products/";
const SIZED_WIDTHS: Readonly<Record<string, readonly number[]>> = sized;

/** The copy widths a photo address has, or none (another folder, a remote photo, no copy yet). */
export function photoCopyWidths(src: string): readonly number[] {
  if (!src.startsWith(PHOTOS)) return [];
  const name = src.slice(PHOTOS.length);
  if (!name || name.includes("/") || name.includes("?")) return [];
  return Object.prototype.hasOwnProperty.call(SIZED_WIDTHS, name) ? SIZED_WIDTHS[name] : [];
}

/** The address to send for `src` when the browser wants `width` px: the smallest copy that wide, else `src`. */
export function productPhotoUrl(src: string, width: number): string {
  const copy = photoCopyWidths(src).find((w) => w >= width);
  if (!copy) return src;
  const base = src.slice(PHOTOS.length).replace(/\.[^.]+$/, "");
  return `${PHOTOS}sized/${copy}/${base}.webp`;
}

/** For next/image's `loader`. */
export function productPhotoLoader({ src, width }: { src: string; width: number; quality?: number }): string {
  return productPhotoUrl(src, width);
}

/*
 * `sizes` hints: how wide a photo shows at each screen width, so the browser asks for a copy at least
 * that wide. A chest close-up is drawn at twice its box (scale-[2]), so above phone widths it asks for
 * twice the width, and an ordinary desktop screen gets the photo itself, as before the copies. A full-width
 * phone close-up keeps the plain hint, never under 360px (CLOSE_UP_PHONE_FLOOR, below): it gets at least
 * the 1080 copy, within 4% of the 1122 px photo, and asking for its drawn width would only send the full
 * photo over mobile data. A close-up in the shop's grid of two asks for twice its box, as drawn: the 1080
 * copy on a 390px phone at density 3, the 640 on a 360px phone at density 2.
 */
const CLOSE_UP_ZOOM = 2;

/*
 * A chest close-up on a phone, on its own row or as the product page's main photo, is drawn at twice a box
 * the screen less 72px wide: 1,152 device px on a 360px phone at density 2, wider than the photo itself. Its
 * plain hint, the screen less 40px, asked for 640px there, so that phone loaded the 640 copy. Below 400px it
 * now asks for 360px, so density 2 and 3 load the 1080 copy (62 KB; the 1122px photo itself is 191 KB, 4%
 * wider for three times the weight). From 400px the plain hint asks for at least 360px and is kept, so no
 * phone loads a narrower file than before.
 */
const CLOSE_UP_PHONE_MIN = 360;
const CLOSE_UP_PHONE_FLOOR = `(max-width: ${CLOSE_UP_PHONE_MIN + 40}px) ${CLOSE_UP_PHONE_MIN}px, `;

/** A photo's own width and height in px, from the catalog. */
type PhotoShape = { width?: number; height?: number };

/*
 * A full-width photo on a phone is the screen less 72px (measured in Chromium from 320px to the hint's
 * breakpoint: the page's 20px margins and the sheet's own gutters). The old hint, the screen less 40px,
 * asked past the 1080 copy on the biggest phones (430px at density 3 asked 1170), so they loaded the
 * photo itself. A photo wider than its box (object-cover) is drawn wider than the box: a card, and the
 * product page's main photo when it is cropped to fill its box, ask for that drawn width (cardPhotoSizes,
 * productPagePhotoSizes). A photo of unknown shape keeps the old hint, so it never gets a narrower copy.
 */
const PHONE_FULL_WIDTH = "calc(100vw - 72px)";
const PHONE_FULL_WIDTH_BEFORE = "calc(100vw - 40px)";

/** Whether the photo, drawn to cover a box `boxAspect` wide for each 1 tall, is no wider than the box. */
function fitsBox(photo: PhotoShape | undefined, boxAspect: number): boolean {
  if (!photo?.width || !photo?.height) return false;
  return photo.width / photo.height <= boxAspect;
}

/**
 * How many times its box's width a photo is drawn when it covers the box: 1 for a photo no wider than the
 * box, else its shape over the box's (a 1400 × 1048 photo in a 7:8 card: 1.53). Unknown shape: null.
 */
export function coverScale(photo: PhotoShape | undefined, boxAspect: number): number | null {
  if (!photo?.width || !photo?.height) return null;
  return Math.max(1, photo.width / photo.height / boxAspect);
}

/**
 * `calc(<vw>vw - <px>px)` times `scale`, rounded so it never asks for less: the screen share up to a
 * tenth of a vw, the margin down to a whole px.
 */
function scaledLength(vw: number, px: number, scale: number): string {
  const share = Math.ceil(vw * scale * 10 - 1e-9) / 10;
  const margin = Math.floor(px * scale + 1e-9);
  return `calc(${share}vw - ${margin}px)`;
}

const CARD_BOX_ASPECT = 7 / 8; // ProductCard's photo box (aspect-[7/8])
const PAGE_BOX_ASPECT = 1; // the product page's main photo box (aspect-square)

/**
 * A product card's photo. On phones a card on its own row is the screen less 72px. A grid of two (the
 * shop's) also loses its 12px gap: measured in Chromium, a card in that grid is half the screen less 44px
 * (the page's sheet adds its own gutters), so a close-up there, drawn at twice its box, is the screen less
 * 88px. Wider screens show two to five cards a row. Pass the photo's shape so a card on its own row asks
 * for its box alone.
 *
 * A photo wider than the card's 7:8 box is cropped to fill it, so it is drawn wider than the box by its
 * shape over the box's (coverScale): Hallucination Club (4:3) at 1.53 times. On phones such a photo asks
 * for that drawn width, so it loads a copy as wide as it shows (a 1080 copy drawn 1,456px wide on a 390px
 * phone, before). A photo that fits keeps its hint, as does one of unknown shape, and a close-up on its
 * own row (see above, never under 360px). Desktop hints don't change.
 */
export function cardPhotoSizes({
  closeUp = false,
  phoneColumns = 1,
  photo,
}: { closeUp?: boolean; phoneColumns?: 1 | 2; photo?: PhotoShape } = {}): string {
  const zoom = closeUp ? CLOSE_UP_ZOOM : 1;
  const scale = coverScale(photo, CARD_BOX_ASPECT);
  const wide = scale !== null && scale > 1;
  let phone: string;
  if (phoneColumns === 2) {
    if (closeUp) phone = wide ? scaledLength(100, 88, scale) : "calc(100vw - 88px)";
    else phone = wide ? scaledLength(50, 44, scale) : "calc(50vw - 26px)";
  } else if (closeUp) {
    phone = PHONE_FULL_WIDTH_BEFORE;
  } else if (wide) {
    phone = scaledLength(100, 72, scale);
  } else {
    phone = scale === null ? PHONE_FULL_WIDTH_BEFORE : PHONE_FULL_WIDTH;
  }
  const floor = closeUp && phoneColumns === 1 ? CLOSE_UP_PHONE_FLOOR : "";
  return `${floor}(max-width: 720px) ${phone}, (max-width: 1100px) ${50 * zoom}vw, ${33 * zoom}vw`;
}

/** A photo on the product page, as the catalog lists it. */
type PagePhoto = PhotoShape & { url?: string; presentation?: string };

/**
 * How the product page draws a photo in its square box: a chest close-up is cropped to fill it at twice its
 * size; a full view whose close-up uses the same file is fitted whole inside it, every edge of the garment
 * kept (object-contain); any other photo is cropped to fill it (object-cover). `photos` is the page's list.
 */
export function productPagePhotoFit(
  photo: PagePhoto | undefined,
  photos: readonly PagePhoto[]
): "close-up" | "contain" | "cover" {
  if (photo?.presentation === "chest-detail") return "close-up";
  return photos.some((other) => other.url === photo?.url && other.presentation === "chest-detail") ? "contain" : "cover";
}

/**
 * Whether a photo shows a garment's print up close rather than the whole garment: marked "chest-detail", or described
 * as the garment's print or a close-up ("Drawn mockup of the Red A-OK Scaled Up Tee's print up close, not a photo").
 * It has the color it was drawn or taken on, but looking at it chooses no color: the product page keeps the shopper's.
 * tests/print-close-ups.test.ts fails when a close-up's description doesn't say so.
 */
export function isPrintCloseUp(photo: { alt?: string | null; presentation?: string }): boolean {
  return photo.presentation === "chest-detail" || /['’]s print\b|\bclose-up\b|\bup close\b/i.test(photo.alt ?? "");
}

/**
 * The product page's photos in its own order: one marked "opens-page" comes before the other photos of its
 * color, so the page opens on it. The catalog lists it last, so a shop tile, the cart, checkout, a gift note,
 * the feeds and the share card, which take a product's or a color's first photo, keep the whole garment.
 */
export function productPagePhotoOrder<T extends { color?: string; presentation?: string }>(photos: readonly T[]): T[] {
  const ordered = photos.filter((photo) => photo.presentation !== "opens-page");
  for (const opener of photos.filter((photo) => photo.presentation === "opens-page")) {
    const first = ordered.findIndex((photo) => photo.color === opener.color);
    ordered.splice(first === -1 ? ordered.length : first, 0, opener);
  }
  return ordered;
}

/**
 * The product page's main photo: the screen less 72px on phones (pass the photo's shape); from 768px half
 * the page, which sits in a sheet at most 1360px wide (SiteChrome), so the photo is never wider than about
 * 590px.
 *
 * A photo wider than the square box and cropped to fill it is drawn wider than the box, by its shape
 * (coverScale): Hallucination Club (4:3) at 1.34 times. On phones it asks for that drawn width, as a card
 * does, so a 390px phone at density 3 loads the 1,400px photo, not the 1080 copy drawn 1,274px wide. Pass
 * `contained` for a photo fitted whole inside the box (productPagePhotoFit): it is drawn no wider than the
 * box and keeps its hint, as do a close-up (never under 360px, see CLOSE_UP_PHONE_FLOOR) and a photo of
 * unknown shape. Desktop hints don't change.
 */
export function productPagePhotoSizes({
  closeUp = false,
  contained = false,
  photo,
}: { closeUp?: boolean; contained?: boolean; photo?: PhotoShape } = {}): string {
  const zoom = closeUp ? CLOSE_UP_ZOOM : 1;
  const scale = coverScale(photo, PAGE_BOX_ASPECT);
  let phone: string;
  if (closeUp || scale === null) phone = PHONE_FULL_WIDTH_BEFORE;
  else if (fitsBox(photo, PAGE_BOX_ASPECT)) phone = PHONE_FULL_WIDTH;
  else phone = contained ? PHONE_FULL_WIDTH_BEFORE : scaledLength(100, 72, scale);
  const floor = closeUp ? CLOSE_UP_PHONE_FLOOR : "";
  return `${floor}(max-width: 767px) ${phone}, (max-width: 1360px) ${45 * zoom}vw, ${600 * zoom}px`;
}

/**
 * The words under a product page's photo: its description, less "worn by a model" where the line below
 * (aiCaption, from aiPhotoCaption in app/lib/press.ts) says the person isn't real. Readers took the two
 * together for a contradiction.
 */
export function photoCaption(photo: { alt: string; aiCaption?: string | null }): string {
  return photo.aiCaption ? photo.alt.replace(/(, worn by| on) a model$/, '') : photo.alt;
}
