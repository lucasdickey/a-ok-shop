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
 * How many of each line's items are in a set, one count per line, in order. Each cap pairs with a
 * tee first; the tees left pair two by two. An item left over (a third tee, a second cap with one
 * tee) keeps its full price. When tees differ in price, the dearer ones go into sets first, so the
 * buyer gets the larger saving; between equal prices, the earlier line goes first.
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

  const tees = units("tee");
  const caps = units("cap");
  const capSets = Math.min(caps.length, tees.length);
  const teesInSets = capSets + 2 * Math.floor((tees.length - capSets) / 2);

  const counts = lines.map(() => 0);
  for (const unit of [...tees.slice(0, teesInSets), ...caps.slice(0, capSets)]) counts[unit.index] += 1;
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
 * in sets than before. (A cap added to two tees that are already a set makes no new one.)
 */
export function joinsASet(lines: readonly SetLine[], kind: SetKind, unitCents: number): boolean {
  const count = (all: readonly SetLine[]) => itemsInSets(all).reduce((sum, n) => sum + n, 0);
  return count([...lines, { kind, unitCents, quantity: 1 }]) > count(lines);
}

/**
 * The product page's line on sets, beside its shipping line. Plain, with no timer and no pressure.
 * `capOnSale` leaves the cap out of a tee's line while it isn't sold. A set always ships free: two
 * tees or a tee and the cap come to more than the free-shipping mark even at set prices (checked in
 * tests/sets.test.ts against the catalog).
 */
export function productSetLine(kind: SetKind, capOnSale: boolean): string {
  if (kind === "cap") return `Set: this cap with any Bella + Canvas tee, ${SET_PERCENT_OFF}% off both. A set ships free.`;
  const partner = capOnSale ? "another Bella + Canvas tee or the A-OK cap (US only)" : "another Bella + Canvas tee";
  return `Set: this tee with ${partner}, ${SET_PERCENT_OFF}% off both. A set ships free.`;
}

/** The cart's line for the saving: "Set price, 10% off 2 items". */
export function cartSetLine(items: number): string {
  return `Set price, ${SET_PERCENT_OFF}% off ${items} ${items === 1 ? "item" : "items"}`;
}
