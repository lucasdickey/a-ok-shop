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
 * phone photo keeps the plain hint: it already gets the 1080 copy, within 4% of the 1122 px photo, and
 * asking for more would only send the full photo over mobile data. A close-up in the shop's grid of two
 * asks for twice its box, as drawn: the 1080 copy on a 390px phone at density 3, the 640 on a 360px
 * phone at density 2.
 */
const CLOSE_UP_ZOOM = 2;

/** A photo's own width and height in px, from the catalog. */
type PhotoShape = { width?: number; height?: number };

/*
 * A full-width photo on a phone is the screen less 72px (measured in Chromium from 320px to the hint's
 * breakpoint: the page's 20px margins and the sheet's own gutters). The old hint, the screen less 40px,
 * asked past the 1080 copy on the biggest phones (430px at density 3 asked 1170), so they loaded the
 * photo itself. A photo wider than its box (object-cover) is drawn wider than the box, so it keeps the
 * old hint, as does a photo of unknown shape: neither ever gets a narrower copy than before.
 */
const PHONE_FULL_WIDTH = "calc(100vw - 72px)";
const PHONE_FULL_WIDTH_BEFORE = "calc(100vw - 40px)";

/** Whether the photo, drawn to cover a box `boxAspect` wide for each 1 tall, is no wider than the box. */
function fitsBox(photo: PhotoShape | undefined, boxAspect: number): boolean {
  if (!photo?.width || !photo?.height) return false;
  return photo.width / photo.height <= boxAspect;
}

const CARD_BOX_ASPECT = 7 / 8; // ProductCard's photo box (aspect-[7/8])
const PAGE_BOX_ASPECT = 1; // the product page's main photo box (aspect-square)

/**
 * A product card's photo. On phones a card on its own row is the screen less 72px. A grid of two (the
 * shop's) also loses its 12px gap: measured in Chromium, a card in that grid is half the screen less 44px
 * (the page's sheet adds its own gutters), so a close-up there, drawn at twice its box, is the screen less
 * 88px. Wider screens show two to five cards a row. Pass the photo's shape so a card on its own row asks
 * for its box alone.
 */
export function cardPhotoSizes({
  closeUp = false,
  phoneColumns = 1,
  photo,
}: { closeUp?: boolean; phoneColumns?: 1 | 2; photo?: PhotoShape } = {}): string {
  const zoom = closeUp ? CLOSE_UP_ZOOM : 1;
  const ownRow = !closeUp && fitsBox(photo, CARD_BOX_ASPECT) ? PHONE_FULL_WIDTH : PHONE_FULL_WIDTH_BEFORE;
  const phone = phoneColumns === 2 ? (closeUp ? "calc(100vw - 88px)" : "calc(50vw - 26px)") : ownRow;
  return `(max-width: 720px) ${phone}, (max-width: 1100px) ${50 * zoom}vw, ${33 * zoom}vw`;
}

/**
 * The product page's main photo: the screen less 72px on phones (pass the photo's shape); from 768px half
 * the page, which sits in a sheet at most 1360px wide (SiteChrome), so the photo is never wider than about
 * 590px.
 */
export function productPagePhotoSizes({ closeUp = false, photo }: { closeUp?: boolean; photo?: PhotoShape } = {}): string {
  const zoom = closeUp ? CLOSE_UP_ZOOM : 1;
  const phone = !closeUp && fitsBox(photo, PAGE_BOX_ASPECT) ? PHONE_FULL_WIDTH : PHONE_FULL_WIDTH_BEFORE;
  return `(max-width: 767px) ${phone}, (max-width: 1360px) ${45 * zoom}vw, ${600 * zoom}px`;
}
