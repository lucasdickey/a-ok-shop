/*
 * The return rule in short, for the places where a shopper decides: beside the size box on a product page and
 * above Checkout in the cart. The rule itself is the Return Policy page's (app/returns/page.tsx): no returns or
 * exchanges, since each piece is made for its order, and a refund for an item that arrives damaged, misprinted
 * or wrong, on a photo. These lines restate it and promise nothing more; tests/size-choice.test.ts checks them
 * against that page.
 */

/**
 * Where a buyer sends the photo. Every page and guide that tells buyers to email one takes the address from here;
 * tests/returns-address.test.ts checks that none types it by hand.
 */
export const RETURNS_EMAIL = "returns@a-ok.ai";

/**
 * The rule and the refund, and the rule alone in `short`, where there is room for one line. `sized`: something here
 * is sold in sizes; `chart`: its size chart is on the page.
 */
export function returnsLines({ sized, chart = false }: { sized: boolean; chart?: boolean }): { rule: string; short: string; refund: string } {
  const size = sized ? ", even for size" : "";
  const rule = `Made for your order, so no returns or exchanges${size}.`;
  return {
    rule: sized && chart ? `${rule} Check the size chart first.` : rule,
    short: `No returns or exchanges${size}.`,
    refund: "Damaged, misprinted or wrong item? Send a photo and we'll refund it.",
  };
}

/**
 * The old Return Policy's window for reporting a problem. Unused: the owner's rule (10 Dec 2026) sets no time
 * limit for the photo, so no page states one (tests/product-questions.test.ts checks this). Kept until the owner
 * says whether to delete it, as the repository's rules ask before deleting code.
 */
export const REPORT_PROBLEM_DAYS = 7;
