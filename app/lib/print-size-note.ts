/*
 * Pictures that show the print a fifth or more wider than it comes on the shirt. Each says so in one line under the
 * picture. They were compared with the print files on 22 December 2026, and the other tee pictures that far off were
 * remade with the print at its true size. These stayed as they are, because we don't know who the people in them are.
 *
 * When one of them is replaced by a picture that shows the print at its true size, take it off this list.
 *
 * Each comes with the width that prints. Hallucination Club's and March of the Agents' art was measured in the print files
 * the orders send. Baby Ape's file is only in Printful's library, so its art isn't measured: the order places the whole
 * file 1086 of the 1800 units across a 12-inch area, 7.24 inches, and the art can't be wider than that.
 */
const HALLUCINATION_CLUB = "about 8.4 inches wide";
const BABY_APE = "about 7.2 inches wide at most";

/** Each picture's address, and how wide its print really is. */
export const PRINT_SHOWN_TOO_WIDE: ReadonlyMap<string, string> = new Map([
  ["/images/products/hallucination-club-2026-edition-0.webp", HALLUCINATION_CLUB],
  ["/images/products/hallucination-club-2026-edition-1.webp", HALLUCINATION_CLUB],
  ["/images/products/hallucination-club-2026-edition-2.webp", HALLUCINATION_CLUB],
  ["/images/products/a-ok-baby-ape-little-operator-2.webp", BABY_APE],
  ["/images/products/a-ok-baby-ape-little-operator-3.webp", BABY_APE],
  ["/images/products/a-ok-baby-ape-little-operator-4.webp", BABY_APE],
  ["/images/products/a-ok-baby-ape-little-operator-5.webp", BABY_APE],
  ["/images/products/a-ok-march-of-the-agents-tee-3.png", "about 10 inches wide"],
]);

/** What a product page says under a picture whose print is clearly too wide, or null for any other. */
export function printSizeNote(photo: { url: string }): string | null {
  const width = PRINT_SHOWN_TOO_WIDE.get(photo.url);
  return width ? `The real print is smaller than this picture shows: ${width}.` : null;
}
