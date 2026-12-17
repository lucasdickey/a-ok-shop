/*
 * What each garment is made of, by the Printful variant behind it, for Google's feed (app/lib/google-feed.ts).
 *
 * A fabric is stated only for the Printful colours listed here, by their variant ids: a colour the shop adds
 * later states none until its maker's word on it is read and its ids are added. Heathers differ from the
 * solid colours, so they are never covered by a solid colour's line: a solid colour is called one, and a
 * heather a heather, each only where a record below says so.
 *
 * Sources, read 16 December 2026:
 * - Bella + Canvas 3001: the maker's own page (bellacanvas.com/3001), "Solid Colors: 100% Airlume combed and
 *   ring-spun cotton, 32 singles, 4.2 oz."; its one exception is Ash (99/1), which the shop doesn't sell.
 *   Printful's 3001 page, read 10 December, gives Sage and Asphalt as 100% cotton too.
 * - Bella + Canvas 3001 heathers: the maker sells them as the 3001CVC, whose own page
 *   (bellacanvas.com/product/3001CVC/Unisex-Heather-CVC-Short-Sleeve-Tee.html) lists Heather Dust among its
 *   colours and gives "Heather CVC Colors: 52% Airlume combed and ring-spun cotton, 48% polyester, 32 singles,
 *   4.2 oz.", its exceptions being Athletic and Black Heather (90/10) and the Heather Prism colours. Printful's
 *   3001 record says "Heather colors contain polyester", with no percentages.
 * - Gildan 18500 and 18000 (Heavy Blend): Gildan's 18500 spec as its distributor SanMar shows it, "8-ounce,
 *   50/50 cotton/poly", with heathers 60/40 poly/cotton; Printful's 18000 page, read 9 and 14 December, "50%
 *   cotton, 50% polyester, 8.0 oz".
 * - Gildan 18500 Sport Grey: Printful's own 18500 record (its catalog's product 146, which sells Sport Grey)
 *   gives "50% pre-shrunk cotton, 50% polyester" and "Fabric weight: 8.0 oz/yd²", its one exception being
 *   Heather Sport Dark Navy (40/60). Gildan's 18500 spec sheet lists Sport Grey among its colours and names its
 *   60/40 heathers as Heather Dark Green, Dark Maroon, Dark Navy, Deep Royal and Scarlet Red, not Sport Grey.
 *   Neither calls Sport Grey a solid colour, so it isn't called one. Printful's public catalog, read 14 December
 *   2026, sells it as the 18500's heather grey (app/lib/monthly-deal.ts), so it is called a heather.
 * Not covered: the 3001's Heather Natural, whose mix no maker's page read here gives.
 *
 * Variant ids and their Printful colour names come from the print-files archive's product records
 * (tests/google-feed.test.ts checks them there when PRINT_FILES_DIR is set).
 */

export type Fabric = {
  /** The fabric in a shopper's words, for the description: "100% Airlume combed and ring-spun cotton". */
  words: string;
  /** Google's material attribute: its fibres, joined by "/" as Google asks. */
  material: string;
  /** The fabric's weight, as the maker gives it. */
  weight: string;
  /**
   * What kind of colour the maker sells these as, for the description ("a solid color", "a heather color"):
   * a solid colour or a heather, each only where a record says so.
   */
  colorType: "solid" | "heather";
};

const BC3001_SOLID: Fabric = { words: "100% Airlume combed and ring-spun cotton", material: "cotton", weight: "4.2 oz", colorType: "solid" };
const BC3001_HEATHER_CVC: Fabric = {
  words: "52% Airlume combed and ring-spun cotton, 48% polyester",
  material: "cotton/polyester",
  weight: "4.2 oz",
  colorType: "heather",
};
const HEAVY_BLEND: Fabric = { words: "50% cotton, 50% polyester", material: "cotton/polyester", weight: "8 oz", colorType: "solid" };
const HEAVY_BLEND_SPORT_GREY: Fabric = { ...HEAVY_BLEND, colorType: "heather" };

/** Printful's colours of one fabric, each with its variant ids (XS where the blank has one, then S to 2XL). */
type Covered = { fabric: Fabric; colors: Readonly<Record<string, readonly number[]>> };

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

export const FABRICS: Readonly<
  Record<"bc3001" | "bc3001Heather" | "gildan18500" | "gildan18500SportGrey" | "gildan18000", Covered>
> = {
  bc3001: {
    fabric: BC3001_SOLID,
    colors: {
      White: [9526, ...range(4011, 4015)],
      Black: [9527, ...range(4016, 4020)],
      Asphalt: range(4031, 4035),
      Brown: [9533, ...range(4046, 4050)],
      Kelly: [9541, ...range(4086, 4090)],
      Navy: [9546, ...range(4111, 4115)],
      Red: [9552, ...range(4141, 4145)],
      "Soft Cream": [9554, ...range(4151, 4155)],
      "True Royal": [9558, ...range(4171, 4175)],
      Yellow: [9560, ...range(4181, 4185)],
      Natural: range(14681, 14686),
      Sage: range(22049, 22054),
    },
  },
  bc3001Heather: {
    fabric: BC3001_HEATHER_CVC,
    colors: { "Heather Dust": range(10359, 10364) },
  },
  gildan18500: {
    fabric: HEAVY_BLEND,
    colors: {
      White: range(5522, 5526),
      Black: range(5530, 5534),
      Red: range(5538, 5542),
      "Irish Green": range(5546, 5550),
      "Dark Chocolate": range(5554, 5558),
      Navy: range(5594, 5598),
      Sand: range(12997, 13001),
      Gold: range(22118, 22122),
    },
  },
  gildan18500SportGrey: {
    fabric: HEAVY_BLEND_SPORT_GREY,
    colors: { "Sport Grey": range(5610, 5614) },
  },
  gildan18000: {
    fabric: HEAVY_BLEND,
    colors: { Royal: range(16870, 16874) },
  },
};

const BY_VARIANT: ReadonlyMap<number, Fabric> = new Map(
  Object.values(FABRICS).flatMap(({ fabric, colors }) => Object.values(colors).flat().map((id) => [id, fabric] as const))
);

/** The fabric of the Printful variant a catalog variant sends ("printful-4016"), or undefined where none is on record. */
export function fabricOf(sku: string | null | undefined): Fabric | undefined {
  const match = /^printful-(\d+)$/.exec(sku ?? "");
  return match ? BY_VARIANT.get(Number(match[1])) : undefined;
}
