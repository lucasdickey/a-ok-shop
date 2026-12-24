/*
 * Drawn mockups: pictures of a product drawn for the shop, not photographed. The catalog marks one in its alt text
 * ("Drawn mockup of the Ivory A-OK Cap, not a photo").
 *
 * Most have a red "DRAWN MOCKUP · NOT A PHOTO" stamp painted in near their top left. The others say so only in a small
 * grey line at their foot, which a product card's crop cuts off, so a card puts its own small "Drawn mockup" badge on
 * them (app/components/product/DrawnMockupBadge.tsx). A drawing added without the stamp gets the badge by itself.
 * tests/google-feed-photos.test.ts reads every drawn mockup's pixels and fails when a picture and this list disagree.
 */

type Photo = { url: string; altText?: string | null };

/**
 * A drawn mockup, as the catalog marks one in its alt text ("Drawn mockup of the Green A-OK Refusal Tee,
 * not a photo"). Most carry a burned-in "DRAWN MOCKUP · NOT A PHOTO" label, and Google's image rules turn
 * away text over a product photo, and drawings of products outside hardware and vehicle parts.
 */
export const isDrawnMockup = (photo: { altText?: string | null }) => /^drawn mockup\b/i.test(photo.altText ?? "");

/**
 * The drawn mockups with the stamp painted in, by their catalog address. The beanie's (#368) and the January tees'
 * (#307) are listed before those products reach the catalog, so neither gets a second label whichever merges first.
 */
const STAMPED_DRAWN_MOCKUPS: ReadonlySet<string> = new Set(
  [
    "a-ok-backprop-tee-white",
    "a-ok-black-box-tee-black",
    "a-ok-black-box-tee-white",
    "a-ok-bubble-hoodie-bone",
    "a-ok-bubble-hoodie-white",
    "a-ok-distilled-tee-green",
    "a-ok-distilled-tee-red",
    "a-ok-distilled-tee-white",
    "a-ok-emergent-tee-black",
    "a-ok-emergent-tee-navy",
    "a-ok-emergent-tee-white",
    "a-ok-insert-token-tee-red-print-close-up",
    "a-ok-local-minimum-tee-red-print-close-up",
    "a-ok-off-by-one-tee-black",
    "a-ok-off-by-one-tee-black-chest",
    "a-ok-off-by-one-tee-black-print-close-up",
    "a-ok-off-by-one-tee-white",
    "a-ok-off-by-one-tee-white-print-close-up",
    "a-ok-refusal-tee-black",
    "a-ok-refusal-tee-navy",
    "a-ok-refusal-tee-red",
    "a-ok-scaled-up-tee-red-print-close-up",
    "a-ok-self-replicating-tee-black",
    "a-ok-self-replicating-tee-white",
    "a-ok-shape-mismatch-tee-black",
    "a-ok-shape-mismatch-tee-navy",
    "a-ok-shape-mismatch-tee-white",
    "a-ok-shape-mismatch-tee-white-print-close-up",
    "a-ok-sovereign-tee-black",
    "a-ok-transformer-unit-exploded-view-tee-black-print-close-up",
    // #368
    "a-ok-beanie-black",
    "a-ok-beanie-misty-grey",
    // #307
    "a-ok-ape-in-the-middle-tee-white",
    "a-ok-cron-job-tee-white",
    "a-ok-cron-job-tee-yellow",
  ].map((name) => `/images/products/${name}.webp`)
);

/** Whether a card showing this picture needs the "Drawn mockup" badge: a drawing with no stamp of its own. */
export const needsDrawnMockupBadge = (photo: Photo) => isDrawnMockup(photo) && !STAMPED_DRAWN_MOCKUPS.has(photo.url);
