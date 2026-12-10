import catalogData from "../../product-catalog.json";

/*
 * `sizes` hints for the home page's two big photos: the hero ticket and the club photo ("Real human.").
 * They used to ask for 90% of the screen on phones, more than either photo is drawn, so the biggest phones
 * (414 and 430 px at density 3) loaded the club photo's 2.8 MB original where its 1080 copy covers it.
 *
 * The boxes below were measured in Chromium on a built copy of the shop (9 December 2026), unrotated
 * (the -rotate-3 and -rotate-[4deg] tilt grows the outer bounding box, not the photo's own pixels):
 * - Club photo (aspect-[4/5]): the screen less 104px below 640, less 128px below 768, less 144px below 1024;
 *   from 1024 it sits in a column: half the screen less 160px, then less 184px from 1280, at most 560px.
 * - Hero photo: the screen less 120px, at most 474px, and 350px tall below 1024; from 1024, 376 to 466px
 *   wide and 470px tall.
 * Under object-cover a photo wider than its box is scaled to the box's height, so it is drawn wider than
 * the box. These hints count that from the photo's width and height in the catalog. When the shape isn't
 * known, or the club photo is wider than its box, the old hints stay, so no photo is drawn with fewer
 * pixels than before.
 */

/** The hints before this change, kept for photos whose shape we don't know. */
export const HERO_SIZES_BEFORE = "(max-width: 1024px) 90vw, 510px";
export const CLUB_SIZES_BEFORE = "(max-width: 1024px) 90vw, 45vw";

const HERO_PHONE_HEIGHT = 350;
const HERO_PHONE_MAX_WIDTH = 474;
const HERO_PHONE_MARGIN = 120;
const HERO_DESKTOP_HEIGHT = 470;
const HERO_DESKTOP_MAX_WIDTH = 466;
const CLUB_BOX_RATIO = 4 / 5;

type Shape = { width: number; height: number };

let shapes: Map<string, Shape> | null = null;

/** A catalog photo's width and height, by its address; none for a photo the catalog doesn't list. */
export function photoShape(url: string | undefined): Shape | null {
  if (!url) return null;
  if (!shapes) {
    shapes = new Map();
    for (const { node } of (catalogData as any).products.edges) {
      for (const { node: image } of node.images?.edges ?? []) {
        if (image?.url && image.width > 0 && image.height > 0) shapes.set(image.url, { width: image.width, height: image.height });
      }
    }
  }
  return shapes.get(url) ?? null;
}

/**
 * The hero photo: drawn at its box's width, or, for a photo wider than its box, at the box's height times
 * the photo's shape. On a 4:5 photo that is 280px up to a 400px screen, then the screen less 120px, then 474px.
 */
export function heroPhotoSizes(url: string | undefined): string {
  const shape = photoShape(url);
  if (!shape) return HERO_SIZES_BEFORE;
  const ratio = shape.width / shape.height;
  const phoneFloor = Math.ceil(HERO_PHONE_HEIGHT * ratio);
  const desktop = Math.max(HERO_DESKTOP_MAX_WIDTH, Math.ceil(HERO_DESKTOP_HEIGHT * ratio));
  if (phoneFloor >= HERO_PHONE_MAX_WIDTH) return `(max-width: 1023px) ${phoneFloor}px, ${desktop}px`;
  return [
    `(max-width: ${phoneFloor + HERO_PHONE_MARGIN}px) ${phoneFloor}px`,
    `(max-width: ${HERO_PHONE_MAX_WIDTH + HERO_PHONE_MARGIN}px) calc(100vw - ${HERO_PHONE_MARGIN}px)`,
    `(max-width: 1023px) ${HERO_PHONE_MAX_WIDTH}px`,
    `${desktop}px`,
  ].join(", ");
}

/** The club photo: drawn at its box's width when it is no wider than the 4:5 box, as the hoodie shot is. */
export function clubPhotoSizes(url: string | undefined): string {
  const shape = photoShape(url);
  if (!shape || shape.width / shape.height > CLUB_BOX_RATIO) return CLUB_SIZES_BEFORE;
  return "(max-width: 639px) calc(100vw - 104px), (max-width: 1023px) calc(100vw - 128px), (max-width: 1279px) calc(50vw - 160px), (max-width: 1487px) calc(50vw - 184px), 560px";
}
