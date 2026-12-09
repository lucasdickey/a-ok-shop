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

/**
 * A product card's photo. On phones the page's 20px side margins (px-5) take 40px, and a grid of two
 * (the shop's) also loses its 12px gap. Measured in Chromium, a card in that grid is half the screen less
 * 44px (the page's sheet adds its own gutters), so a close-up there, drawn at twice its box, is the
 * screen less 88px. Wider screens show two to five cards a row.
 */
export function cardPhotoSizes({ closeUp = false, phoneColumns = 1 }: { closeUp?: boolean; phoneColumns?: 1 | 2 } = {}): string {
  const zoom = closeUp ? CLOSE_UP_ZOOM : 1;
  const phone = phoneColumns === 2 ? (closeUp ? "calc(100vw - 88px)" : "calc(50vw - 26px)") : "calc(100vw - 40px)";
  return `(max-width: 720px) ${phone}, (max-width: 1100px) ${50 * zoom}vw, ${33 * zoom}vw`;
}

/**
 * The product page's main photo: the screen less 40px of margins on phones; from 768px half the page,
 * which sits in a sheet at most 1360px wide (SiteChrome), so the photo is never wider than about 590px.
 */
export function productPagePhotoSizes({ closeUp = false }: { closeUp?: boolean } = {}): string {
  const zoom = closeUp ? CLOSE_UP_ZOOM : 1;
  return `(max-width: 767px) calc(100vw - 40px), (max-width: 1360px) ${45 * zoom}vw, ${600 * zoom}px`;
}
