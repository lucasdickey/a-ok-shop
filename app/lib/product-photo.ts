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
