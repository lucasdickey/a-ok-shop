/*
 * Sets: two fair-made items bought together cost 10% less each. A set is two tees, or a tee and the
 * A-OK cap. Only fair-made garments go in a set (app/lib/fair-made.ts): today the Bella + Canvas 3001
 * tee and the Comfort Colors cap (setKindOf in app/lib/sets-server.ts). The cap ships to the US only,
 * so a cart holding it, set or not, goes to the US only (app/lib/us-only.ts).
 *
 * The shop sets the price itself: checkout lowers the price of each item that is in a set
 * (priceStoreCart in app/lib/store-checkout.ts). No Stripe coupon or promotion code is involved, and
 * each item stays an ordinary line with its own variant, size and colour, so the Printful order gets
 * whole items, as for any other cart (app/lib/printful.ts).
 *
 * Kept free of catalog imports so the browser can load it: which products are set tees or the cap is
 * worked out on the server and handed to the page.
 */

/** What an item is in a set: a tee, or the cap. Anything else is in no set. */
export type SetKind = "tee" | "cap";

/** How much less each item in a set costs, in percent. */
export const SET_PERCENT_OFF = 10;

/** One item's price in a set, in cents: 10% off, rounded to the cent. */
export function setUnitCents(unitCents: number): number {
  return Math.round((unitCents * (100 - SET_PERCENT_OFF)) / 100);
}

export type SetLine = {
  kind: SetKind | null | undefined;
  /** One item's full price, in cents. */
  unitCents: number;
  quantity: number;
};

/**
 * How many of each line's items are in a set, one count per line, in order. Sets are made the way
 * that saves the buyer the most: some caps each pair with a tee, and the tees left pair two by two.
 * Every way is tried, from no cap in a set to as many as there are tees, so two $40 tees and the
 * cap make a set of the two tees ($8.00 off), not of a tee and the cap ($7.20). An item left over (a
 * third tee, a second cap with one tee) keeps its full price: the cheapest tee, when one is left.
 * Between equal savings, fewer caps; between equal prices, the earlier line goes first.
 */
export function itemsInSets(lines: readonly SetLine[]): number[] {
  const units = (kind: SetKind) =>
    lines
      .flatMap((line, index) =>
        line.kind === kind && Number.isFinite(line.unitCents) && line.unitCents > 0
          ? Array.from({ length: Math.max(0, Math.floor(line.quantity)) }, () => ({ index, cents: line.unitCents }))
          : []
      )
      .sort((a, b) => b.cents - a.cents || a.index - b.index);
  const saved = (items: readonly { cents: number }[]) =>
    items.reduce((sum, item) => sum + item.cents - setUnitCents(item.cents), 0);

  const tees = units("tee");
  const caps = units("cap");
  let best = { caps: 0, tees: 0, cents: -1 };
  for (let capSets = 0; capSets <= Math.min(caps.length, tees.length); capSets += 1) {
    const teesInSets = capSets + 2 * Math.floor((tees.length - capSets) / 2);
    const cents = saved(tees.slice(0, teesInSets)) + saved(caps.slice(0, capSets));
    if (cents > best.cents) best = { caps: capSets, tees: teesInSets, cents };
  }

  const counts = lines.map(() => 0);
  for (const unit of [...tees.slice(0, best.tees), ...caps.slice(0, best.caps)]) counts[unit.index] += 1;
  return counts;
}

/** What sets take off a cart: how many items are in a set, and the saving, in cents. */
export function setSaving(lines: readonly SetLine[]): { items: number; cents: number } {
  const counts = itemsInSets(lines);
  return counts.reduce(
    (total, count, index) => ({
      items: total.items + count,
      cents: total.cents + (lines[index].unitCents - setUnitCents(lines[index].unitCents)) * count,
    }),
    { items: 0, cents: 0 }
  );
}

/**
 * Whether one more item of `kind` would make a new set with what the cart already holds: more items
 * in sets than before. (A cap added to two tees that are already a set makes no new one, even where
 * it would take a tee's place.)
 */
export function joinsASet(lines: readonly SetLine[], kind: SetKind, unitCents: number): boolean {
  const count = (all: readonly SetLine[]) => itemsInSets(all).reduce((sum, n) => sum + n, 0);
  return count([...lines, { kind, unitCents, quantity: 1 }]) > count(lines);
}

/**
 * What one more item of `kind` does to a cart's sets, for a suggestion that offers it: what it would
 * pair with (a tee or the cap already in the cart), or null when it makes no new set, and the cart's
 * whole set saving once it is in, in cents, so the suggestion's free-shipping sum is the one checkout
 * charges.
 */
export function addingToSets(
  lines: readonly SetLine[],
  kind: SetKind,
  unitCents: number
): { partner: SetKind | null; savingCents: number } {
  const after = [...lines, { kind, unitCents, quantity: 1 }];
  const savingCents = setSaving(after).cents;
  if (!joinsASet(lines, kind, unitCents)) return { partner: null, savingCents };
  const before = itemsInSets(lines);
  const now = itemsInSets(after);
  const joined = lines.findIndex((line, index) => now[index] > before[index]);
  // A cart whose sets only reshuffle still has a partner of the same kind (two tees).
  return { partner: joined >= 0 ? (lines[joined].kind ?? kind) : kind, savingCents };
}

/** The suggestion's line when the item it offers makes a set: "With your tee it's a set: 10% off both." */
export function setOfferLine(partner: SetKind): string {
  return `With your ${partner} it's a set: ${SET_PERCENT_OFF}% off both.`;
}

/**
 * The product page's line on sets, beside its shipping line. Plain, with no timer and no pressure.
 * `capOnSale` leaves the cap out of a tee's line while it isn't sold. In the US and Canada a set
 * always ships free: two tees or a tee and the cap come to more than the free-shipping mark even at
 * set prices (checked in tests/sets.test.ts against the catalog). The tee's line names those two
 * countries because two tees may go to a European country with a rule of its own (Norway never
 * ships free); the cap, and so a set with it, ships to the US only.
 */
export function productSetLine(kind: SetKind, capOnSale: boolean): string {
  if (kind === "cap") return `Set: this cap with any short-sleeve Bella + Canvas tee, ${SET_PERCENT_OFF}% off both. A set ships free.`;
  // "The same or different": shoppers took "another tee" to mean another design, and planned on full price for two of one.
  const pairs = `any two short-sleeve Bella + Canvas tees, the same or different${capOnSale ? ", or this tee and the A-OK cap (US only)" : ""}`;
  return `Set: ${pairs}: ${SET_PERCENT_OFF}% off both, taken off in your cart. A set ships free in the US and Canada.`;
}

/** The cart's line for the saving: "Set price, 10% off 2 items". */
export function cartSetLine(items: number): string {
  return `Set price, ${SET_PERCENT_OFF}% off ${items} ${items === 1 ? "item" : "items"}`;
}
