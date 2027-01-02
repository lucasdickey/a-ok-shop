/*
 * What a page's words claim about the sizes that don't reach Canada in every color (sizesShortOfCanada,
 * app/lib/us-only.ts), read back from the text so the tests can hold it against checkout:
 *   "Size XS ships to Canada in Black only."                     only these colors go
 *   "Size XS ships to the US only."                              none goes
 *   "Size L doesn't ship to Canada in Black, Blue or Yellow."    every color but these goes
 *   "Tees in size L don't ship to Canada in Black."              the same, of tees alone
 */

const names = (list: string) => list.split(/, | and | or /);

/** One size's claim: whether it says a color of it reaches Canada, for a tee or another garment. */
export type SizeClaim = (color: string, tee: boolean) => boolean;

export function sizeClaims(text: string): Map<string, SizeClaim> {
  const claims = new Map<string, SizeClaim>();
  for (const [, size, colors] of Array.from(text.matchAll(/\b[Ss]ize ([A-Z0-9]+) ships to (?:Canada in ([^.;()]+?) only|the US only)/g))) {
    claims.set(size, (color) => Boolean(colors) && names(colors).includes(color));
  }
  // The colors end at the sentence, or at the next size's clause.
  const slow = /\b(tees in )?size ([A-Z0-9]+) (?:doesn't|don't) ship to Canada in ([^.;()]+?)(?=[.;()\n]|$|, (?:tees in )?size | and (?:tees in )?size )/gi;
  for (const [, tees, size, colors] of Array.from(text.matchAll(slow))) {
    claims.set(size, (color, tee) => (Boolean(tees) && !tee) || !names(colors).includes(color));
  }
  return claims;
}
