/*
 * Pictures that show the print a fifth or more wider than it comes on the shirt. Each says so in one line under the
 * picture. They were compared with the print files on 22 December 2026, and the other tee pictures that far off were
 * remade with the print at its true size. These stayed as they are, because we don't know who the people in them are.
 *
 * When one of them is replaced by a picture that shows the print at its true size, take it off this list.
 */
export const PRINT_SHOWN_TOO_WIDE: ReadonlySet<string> = new Set([
  "/images/products/hallucination-club-2026-edition-0.webp",
  "/images/products/hallucination-club-2026-edition-1.webp",
  "/images/products/hallucination-club-2026-edition-2.webp",
  "/images/products/a-ok-baby-ape-little-operator-2.webp",
  "/images/products/a-ok-baby-ape-little-operator-3.webp",
  "/images/products/a-ok-baby-ape-little-operator-4.webp",
  "/images/products/a-ok-baby-ape-little-operator-5.webp",
  "/images/products/a-ok-march-of-the-agents-tee-3.png",
]);

/** What a product page says under a picture whose print is clearly too wide, or null for any other. */
export function printSizeNote(photo: { url: string }): string | null {
  return PRINT_SHOWN_TOO_WIDE.has(photo.url) ? "The real print is smaller than this picture shows." : null;
}
