import { SHIPPING_COUNTRIES, type ShippingCountry } from "@/app/lib/shipping";
import { openEuropeCountries } from "@/app/lib/europe";
import { CLOTHING_SIZES } from "@/app/lib/sizes";

/*
 * Product colors we ship to US addresses only.
 *
 * The rule: delivery must take two weeks or less. Printful makes some colors only in its
 * US plants, and those take more than 10 business days to reach Canada, which passes
 * 14 calendar days. Products whose blank nobody has identified yet are here too, in every
 * color, until their Canada time is known.
 *
 * Keyed by product handle (the monthly deal, which has none, by MONTHLY_DEAL_HANDLE). `colors`
 * lists the Color option values (as in the catalog) that ship to the US only, or "all" for
 * every color. To reopen Canada for a color, delete it (or the whole entry) here: the product page, the cart, every checkout and the agent APIs
 * all read this list. Business days to Canada are Printful's estimates, read 2026-12-08.
 *
 * `offer` marks what ships to the US only because it is a US offer, not because it is slow to Canada: buyers
 * are told where it ships and given no reason (usOnlyNote). Only the hoodie deal is one.
 *
 * Kept apart from product-catalog.json, and free of catalog imports, so the browser can read it.
 */
export const US_ONLY: Readonly<Record<string, { colors: "all" | readonly string[]; why: string; offer?: true }>> = {
  // All-over prints: 15-17 business days to Canada.
  "a-ok-data-augmentation-tee": { colors: "all", why: "All-over tee: 15-17 business days to Canada" },
  "a-ok-infinite-monkeys-tee": { colors: "all", why: "All-over tee: 15-17 business days to Canada" },
  "a-ok-multithreaded-tee": { colors: "all", why: "All-over tee: 15-17 business days to Canada" },
  "a-ok-caps-lock-tee": { colors: "all", why: "All-over tee: 15-17 business days to Canada" },
  "a-ok-paperclip-maximizer-hoodie": { colors: "all", why: "All-over hoodie: 15-17 business days to Canada" },
  "a-ok-multithreaded-hoodie": { colors: "all", why: "All-over hoodie: 15-17 business days to Canada" },

  // Sweatshirts and the Chaser hoodie: their only color is made in the US.
  // Fuzzy Spectrum is off sale since 14 December 2026 until its original art and a fair-made blank are in; kept for its return.
  "a-ok-fuzzy-spectrum-sweatshirt": { colors: "all", why: "Cotton Heritage M2480 Khaki: 15-18 business days to Canada" },
  // Gildan 18000 Royal since 14 December 2026: Printful doesn't stock it in Canada. Its Canada time isn't read; the
  // 18000 sizes Printful doesn't stock there (Sand 2XL, read 9 December 2026) take 10-12 business days.
  "a-ok-blueprint-sweatshirt": { colors: "all", why: "Gildan 18000 Royal, not stocked in Canada: 10-12 business days to Canada" },
  "a-ok-operator-turnaround-hoodie": { colors: "all", why: "Stanley/Stella Chaser Khaki Green: 10-12 business days to Canada" },

  // The embroidered cap: 9-11 business days to Canada, one day past two weeks (Ivory and Black read; Granite not).
  "a-ok-cap": { colors: "all", why: "Comfort Colors Coastal Washed Cap: 9-11 business days to Canada" },

  // One slow color; the product's other colors reach Canada within two weeks.
  "a-ok-all-angles-tee": { colors: ["Natural"], why: "Bella + Canvas 3001 Natural: 10-12 business days to Canada" },
  // On the 3001 since its Printful link (White and Natural): times as read for the 3001 on 2026-12-08.
  "a-ok-baby-ape-little-operator": { colors: ["Natural"], why: "Bella + Canvas 3001 Natural: 10-12 business days to Canada" },
  "hallucination-club-2026-edition": { colors: ["Oat"], why: "Bella + Canvas 3001 Heather Dust: 10-12 business days to Canada" },
  "same-vibes-but-more": { colors: ["Beige"], why: "Gildan 18500 Sand (Day 2 Monkey): 10-12 business days to Canada" },
  "a-ok-for-america": { colors: ["Dark Chocolate"], why: "Gildan 18500 Dark Chocolate: 10-12 business days to Canada" },
  "a-ok-drift-hoodie": { colors: ["Yellow"], why: "Gildan 18500 Gold: 10-12 business days to Canada" },
  "a-ok-bubble-hoodie": { colors: ["Bone"], why: "Gildan 18500 Sand: 10-12 business days to Canada" },
  // Bone is off sale since 14 December 2026: Heather Natural takes 9-11 business days even to the US
  // (read at XS, S and M; tests/slow-3001-colors-off-sale.test.ts). Kept here for its return.
  "a-ok-backprop-tee": { colors: ["Bone"], why: "Bella + Canvas 3001 Heather Natural: 16-18 business days to Canada" },
  // Read 2026-12-10 at 2XL: Sage 10-12; its Gray (Asphalt), Yellow and Red 5-8, so they ship to Canada.
  "mixture-of-apes-finetuned-personalities-tee": { colors: ["Green"], why: "Bella + Canvas 3001 Sage: 10-12 business days to Canada" },
  // On the Gildan 18500 since its Printful link (Beige as Sand, White, Navy); White and Navy read 6-9 to
  // Canada at S and 2XL. Gray as Sport Grey (5610-5614) since 14 December 2026: stocked in Canada and 4-7
  // business days there at S to XL, 5-9 at 2XL (read that day on Printful's page for product 146), so it ships to Canada.
  "ape-ocalypse-drip-dress-for-the-unknown": { colors: ["Beige"], why: "Gildan 18500 Sand: 10-12 business days to Canada" },

  // On the 3001 since 14 December 2026 (#261). Its Black ships to Canada like every other 3001 Black (6-9).
  // Soft Cream (the shop's Beige) in S to 2XL (Printful variants 4151-4155) is stocked in Canada and reaches it in
  // 4-7 business days, making included, so it ships to Canada too. Its XS (9554) isn't stocked there and takes
  // 9-11, so it ships to the US only, by US_ONLY_SIZES below. Brown (4046-4050) isn't stocked there and
  // takes 9-11; its XS (9533) is off sale, 9-11 even to the US. Both read 14 December 2026 on Printful's catalogue for product 71.
  "a-ok-the-typewriter": {
    colors: ["Brown"],
    why: "Bella + Canvas 3001 Brown, not stocked in Canada: 9-11 business days to Canada",
  },
  // The 2034 Prophecy hoodie is on the Gildan 18500 in Red, Black and White since 14 December 2026 (#261): all
  // three reach Canada in 6-9 business days (read 2026-12-08 for the 18500), so it isn't here.

  // The monthly deal (app/lib/monthly-deal.ts), not a catalog product: its key is MONTHLY_DEAL_HANDLE.
  // Since 14 December 2026 it is linked to the Gildan 18500 like the catalog's Day 2 Monkey hoodie
  // (MONTHLY_DEAL_PRINTFUL): Black, Navy, and Heather Grey as Sport Grey, which all reach Canada in 6-9
  // business days (Sport Grey 4-9). It stays US only all the same: the deal is a US offer.
  "monthly-deal": { colors: "all", why: "Monthly deal hoodie: a US-only offer", offer: true },
};

/*
 * Sizes that reach Canada within two weeks only in some colors, whatever the product.
 *
 * Printful makes a tee's colors in Canada size by size: on the Bella + Canvas 3001, XS is made there
 * only in Black (Printful variant 9527: 4-7 business days to Canada). Every other color's XS comes
 * from outside Canada: Kelly, Navy, Red and Soft Cream (the shop's Green, Navy, Red and Beige;
 * variants 9541, 9546, 9552, 9554) take 9-11 business days. Read 14 December 2026 on Printful's 3001
 * page. True Royal, Yellow and Brown XS (9558, 9560, 9533) are slower still, even to the US, so they
 * are off sale in product-catalog.json, like White XS (9526).
 *
 * `canada` lists the Color option values whose size still ships to Canada. The 3001 is the only blank
 * the shop sells in XS (tests/us-only-sizes.test.ts checks that by Printful variant id), so a new
 * blank's XS must have its Canada time read and be added here, by color, before it goes on sale.
 */
export const US_ONLY_SIZES: Readonly<Record<string, { canada: readonly string[]; why: string }>> = {
  XS: { canada: ["Black"], why: "Bella + Canvas 3001 XS: made in Canada only in Black; other colors 9-11 business days" },
};

/*
 * For now: sizes of the Bella + Canvas 3001 tee that are too slow to Canada in these colors (as the shop names
 * them). Printful's published times are longer now: read 28 December 2026 on its 3001 page, these four take
 * 10-12 business days to Canada, and every other color and size the shop sends there takes 7-10.
 *
 * To reopen Canada for one, once a new reading is 10 or less, delete its color here (a size with none left goes
 * whole). Nothing else decides it; tests/slow-tee-sizes.test.ts shows these four as a buyer meets them, so its
 * examples change too. The next reading is due on 5 January 2027.
 */
export const SLOW_TEE_SIZES: Readonly<Record<string, readonly string[]>> = {
  L: ["Black", "Blue", "Yellow"], // Printful variants 4018, 4173 (True Royal) and 4183
  XL: ["Navy"], // Printful variant 4114
};

/**
 * The products that sell one of those colors in that size on another blank (the Gildan 18500 hoodie), which
 * SLOW_TEE_SIZES leaves alone. A product missing here is taken for a 3001 tee, so a new tee is never promised to
 * Canada by mistake. tests/slow-tee-sizes.test.ts checks both lists against the catalog's Printful variants.
 */
export const NOT_THE_3001_TEE: ReadonlySet<string> = new Set([
  "1984-ape",
  "a-ok-deepfake-hoodie",
  "a-ok-drift-hoodie",
  "a-ok-escape-key-hoodie",
  "a-ok-for-america",
  "a-ok-recursive-monk-tee", // a hoodie, whatever its address says
  "ape-ocalypse-drip-dress-for-the-unknown",
  "same-vibes-but-more",
]);

const ONLY_US: readonly ShippingCountry[] = ["US"];

/**
 * True when this size, in this color, ships to US addresses only: by US_ONLY_SIZES, whatever the product, or by
 * SLOW_TEE_SIZES, for a 3001 tee. No color counts as slow.
 */
function sizeIsUsOnly(handle: string | null | undefined, size: string | null | undefined, color?: string | null): boolean {
  if (!size) return false;
  const key = size.trim().toUpperCase();
  const wanted = color?.trim().toLowerCase();
  const holds = (colors: readonly string[]) => colors.some((value) => value.toLowerCase() === wanted);
  const rule = US_ONLY_SIZES[key];
  if (rule && (!wanted || !holds(rule.canada))) return true;
  const slow = (!handle || !NOT_THE_3001_TEE.has(handle)) && SLOW_TEE_SIZES[key];
  return Boolean(slow && (!wanted || holds(slow)));
}

/** True when this product, in this color, ships to US addresses only, whatever the size (US_ONLY). */
function productIsUsOnly(handle: string | null | undefined, color?: string | null): boolean {
  const rule = handle ? US_ONLY[handle] : undefined;
  if (!rule) return false;
  if (rule.colors === "all") return true;
  const wanted = color?.trim().toLowerCase();
  return Boolean(wanted) && rule.colors.some((value) => value.toLowerCase() === wanted);
}

/**
 * True when this product, in this color, ships to US addresses only. Give the size for one real line
 * (a cart line, the size picked on a product page, an order): some sizes ship to the US only in some
 * colors (US_ONLY_SIZES, SLOW_TEE_SIZES). Without a size, the answer is for the color as a whole, which
 * still reaches Canada in its other sizes.
 */
export function isUsOnly(handle: string | null | undefined, color?: string | null, size?: string | null): boolean {
  return productIsUsOnly(handle, color) || sizeIsUsOnly(handle, size, color);
}

/** A cart line's product alone: its title ends with its size and color ("A-OK Cap - Ivory", "Tee - XS - Navy"). */
export function bareLineTitle(title: string, color?: string | null, size?: string | null): string {
  return [color, size].reduce<string>(
    (name, part) => (part && name.endsWith(` - ${part}`) ? name.slice(0, -part.length - 3) : name),
    title
  );
}

/**
 * How a note names a line that ships to the US only: "Tee in Navy", with the size too when only the
 * size makes it so ("Tee in Navy, size XS").
 */
export function usOnlyLineName(
  title: string,
  handle: string | null | undefined,
  color?: string | null,
  size?: string | null
): string {
  // The title's own size and color come off first, so they are said once, not "Ivory in Ivory".
  const bare = bareLineTitle(title, color, size);
  const named = color ? `${bare} in ${color}` : bare;
  return size && !productIsUsOnly(handle, color) && sizeIsUsOnly(handle, size, color) ? `${named}, size ${size}` : named;
}

/**
 * How a page says "ships to the US only": those exact words while every European country is closed,
 * and "the US, not Canada" once one is open (app/lib/europe.ts), since some of these colors go there.
 */
export function usOnlyPlace(open: readonly string[] = openEuropeCountries()): string {
  return open.length === 0 ? "the US only" : "the US, not Canada";
}

/** The colors of a product that ship to the US only, out of the ones it sells. */
export function usOnlyColors(handle: string | null | undefined, colors: readonly string[]): string[] {
  return colors.filter((color) => isUsOnly(handle, color));
}

/**
 * The sizes, of those given, that ship to the US only in a color that otherwise reaches Canada
 * (US_ONLY_SIZES, SLOW_TEE_SIZES). None for a color that ships to the US only in every size.
 */
export function usOnlySizes(handle: string | null | undefined, color: string, sizes: readonly string[]): string[] {
  return isUsOnly(handle, color) ? [] : sizes.filter((size) => isUsOnly(handle, color, size));
}

/** "Red", "Red and Navy", "Red, Navy and Green", or with "or" before the last. */
export const inWords = (names: readonly string[], last: "and" | "or" = "and") =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} ${last} ${names[names.length - 1]}`;

/** A product's handle and the sizes it sells in each of its colors (sizesInColor, app/lib/sizes.ts). */
export type SoldSizes = { handle: string; sizesByColor: Readonly<Record<string, readonly string[]>> };

/**
 * Each size of these products that ships to the US only in some color whose other sizes reach Canada,
 * by the rule every checkout applies (isUsOnly):
 *   - US_ONLY_SIZES, where most colors are slow, names the colors that do go: "size XS ships to Canada in Black only".
 *   - SLOW_TEE_SIZES, where most do go, names those that don't: "size L doesn't ship to Canada in Black or Blue".
 *     Where another garment here goes in the same color and size, it says "tees in size L don't ship to Canada in ...".
 *   - When no color goes in that size: "size XS ships to the US only".
 */
export function sizesShortOfCanada(products: readonly SoldSizes[]): string[] {
  return CLOTHING_SIZES.flatMap((size) => {
    const sold = products.flatMap(({ handle, sizesByColor }) =>
      Object.keys(sizesByColor).filter((color) => sizesByColor[color].includes(size)).map((color) => ({ handle, color }))
    );
    const slow = sold.filter(({ handle, color }) => usOnlySizes(handle, color, [size]).length > 0).map(({ color }) => color);
    if (slow.length === 0) return [];
    const toCanada = Array.from(new Set(sold.filter(({ handle, color }) => !isUsOnly(handle, color, size)).map(({ color }) => color)));
    if (toCanada.length === 0) return [`size ${size} ships to ${usOnlyPlace()}`];
    if (US_ONLY_SIZES[size]) return [`size ${size} ships to Canada in ${inWords(toCanada)} only`];
    const not = `ship to Canada in ${inWords(Array.from(new Set(slow)).sort(), "or")}`;
    return [slow.some((color) => toCanada.includes(color)) ? `tees in size ${size} don't ${not}` : `size ${size} doesn't ${not}`];
  });
}

/** The same as sentences, "Size XS ships to Canada in Black only.", or "" when every size goes where its color goes. */
export function canadaSizesNote(products: readonly SoldSizes[]): string {
  return sizesShortOfCanada(products)
    .map((words) => `${words[0].toUpperCase()}${words.slice(1)}.`)
    .join(" ");
}

/** Where a cart can ship: every country each of its lines can go to. Empty carts ship anywhere we do. */
export function cartShippingCountries(
  lines: ReadonlyArray<{ handle?: string | null; color?: string | null; size?: string | null }>
): ShippingCountry[] {
  const limited = lines.some((line) => isUsOnly(line.handle, line.color, line.size));
  return [...(limited ? ONLY_US : SHIPPING_COUNTRIES)];
}

/** "A, B and 2 more": names for a sentence, at most three spelled out. */
function listNames(names: readonly string[]): string {
  const unique = Array.from(new Set(names));
  const shown = unique.slice(0, 3);
  const more = unique.length - shown.length;
  if (more > 0) return `${shown.join(", ")} and ${more} more`;
  if (shown.length <= 1) return shown.join("");
  return `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

/** A line that keeps an order to the US: its name for the note, and whether it is a US offer (`offer` in US_ONLY). */
export type UsOnlyItem = { name: string; offer?: boolean };

/** The UsOnlyItem for one line; call it only for a line that isUsOnly. */
export function usOnlyItem(
  title: string,
  handle: string | null | undefined,
  color?: string | null,
  size?: string | null
): UsOnlyItem {
  return { name: usOnlyLineName(title, handle, color, size), offer: Boolean(handle && US_ONLY[handle]?.offer) };
}

/**
 * Why an order ships to the US only, naming what makes it so. A US offer is said to ship to the US, with
 * no reason; everything else, a plain name included, is slow to Canada, and the sentence says so.
 * `saysOrder` false leaves out "so this order ships to US addresses only", for the cart, which says that
 * beside its total.
 */
export function usOnlyNote(items: ReadonlyArray<string | UsOnlyItem>, { saysOrder = true } = {}): string {
  const lines = items.map((item): UsOnlyItem => (typeof item === "string" ? { name: item } : item));
  const offers = lines.filter((line) => line.offer).map((line) => line.name);
  const slow = lines.filter((line) => !line.offer).map((line) => line.name);
  const offer = `${listNames(offers)} ${new Set(offers).size > 1 ? "ship" : "ships"} to US addresses only`;
  if (offers.length > 0 && slow.length === 0) return saysOrder ? `${offer}, and so does this order.` : `${offer}.`;
  const order = saysOrder ? ", so this order ships to US addresses only" : "";
  const reason = `We can't yet promise delivery to Canada within two weeks for ${listNames(slow)}${order}.`;
  return offers.length > 0 ? `${offer}. ${reason}` : reason;
}
