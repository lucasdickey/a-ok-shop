/*
 * Size charts for the product page: Printful's own measurements for each garment the shop prints on,
 * read from Printful's product pages (Size guide > Product measurements) on 9 December 2026.
 *
 * A product gets a chart only when its garment is known (garmentOf below). Products whose garment no
 * record names get none, rather than a guess. The monthly deal, not a catalog product, names its own
 * (MONTHLY_DEAL.garment in app/lib/monthly-deal.ts: the Gildan 18500). The A-OK cap's garment is known (for its maker) but is one size, so it has
 * no chart. The Bella + Canvas 3501 long-sleeve tee's measurements were read on 10 December 2026.
 *
 * Kept free of catalog imports: the product page works out the chart on the server and hands the
 * browser only the rows it shows.
 */

export type GarmentKey = "bc3001" | "bc3501" | "gildan18500" | "gildan18000" | "m2480" | "chaser" | "aopTee" | "aopHoodie" | "ccCap";

/** One size's measurements: [inches, centimetres]. */
type Measure = readonly [number, number];
type SizeRow = { chest: Measure; length: Measure; sleeve?: Measure };

type Garment = {
  name: string;
  /** How the design goes on; "printed" when not said. */
  decoration?: "embroidered";
  /** Left out only for a one-size garment, which has no chart. */
  fit?: string;
  /** Printful's advice to order a size up, said beside the size picker. */
  sizeUp?: string;
  /** How far a garment can differ from the chart, in Printful's words; left out with fit. */
  tolerance?: string;
  /** Where the sleeve is measured from; each garment differs, so they can't be compared. */
  sleeveFrom?: string;
  sizes: Readonly<Record<string, SizeRow>>;
};

const BLANK_TOLERANCE = "Printful says a garment can differ from these figures by up to 2 in (5 cm).";
const AOP_TOLERANCE = "Printful says a garment can differ from these figures by up to 1 in (2.5 cm).";

const GILDAN_18500: Garment["sizes"] = {
  S: { chest: [20, 50.8], length: [27, 68.6], sleeve: [33.5, 85] },
  M: { chest: [22, 56], length: [28, 71], sleeve: [34.5, 87.6] },
  L: { chest: [24, 61], length: [29, 73.7], sleeve: [35.5, 90.2] },
  XL: { chest: [26, 66], length: [30, 76.2], sleeve: [36.5, 92.7] },
  "2XL": { chest: [28, 71], length: [31, 78.7], sleeve: [37.5, 95.3] },
};

export const GARMENTS: Readonly<Record<GarmentKey, Garment>> = {
  bc3001: {
    name: "Bella + Canvas 3001 tee",
    fit: "Regular fit",
    tolerance: BLANK_TOLERANCE,
    sizes: {
      XS: { chest: [16.5, 42], length: [27, 68.6] },
      S: { chest: [18, 45.7], length: [28, 71] },
      M: { chest: [20, 50.8], length: [29, 73.7] },
      L: { chest: [22, 56], length: [30, 76.2] },
      XL: { chest: [24, 61], length: [31, 78.7] },
      "2XL": { chest: [26, 66], length: [32, 81.3] },
    },
  },
  bc3501: {
    name: "Bella + Canvas 3501 long-sleeve tee",
    fit: "Regular fit",
    tolerance: BLANK_TOLERANCE,
    sleeveFrom: "the top of the sleeve to the sleeve's hem",
    sizes: {
      S: { chest: [18, 45.7], length: [28, 71], sleeve: [25.625, 65] },
      M: { chest: [20, 50.8], length: [29, 73.7], sleeve: [26.25, 66.6] },
      L: { chest: [22, 56], length: [30, 76.2], sleeve: [26.875, 68.3] },
      XL: { chest: [24, 61], length: [31, 78.7], sleeve: [27.5, 70] },
      "2XL": { chest: [26, 66], length: [32, 81.3], sleeve: [28.125, 71.4] },
    },
  },
  gildan18500: {
    name: "Gildan 18500 hoodie",
    fit: "Regular fit",
    tolerance: BLANK_TOLERANCE,
    sleeveFrom: "the centre back of the collar, over the shoulder, to the cuff",
    sizes: GILDAN_18500,
  },
  gildan18000: {
    // Printful's size guide for its product 145 (catalog data, read 14 December 2026) gives the same
    // length, width and sleeve (from the centre back of the collar) as the Gildan 18500, size for size.
    name: "Gildan 18000 crewneck sweatshirt",
    fit: "Regular fit",
    tolerance: BLANK_TOLERANCE,
    sleeveFrom: "the centre back of the collar, over the shoulder, to the cuff",
    sizes: GILDAN_18500,
  },
  m2480: {
    name: "Cotton Heritage M2480 crewneck sweatshirt",
    fit: "Regular fit",
    sizeUp: "This sweatshirt runs small: Printful suggests ordering one size up.",
    tolerance: BLANK_TOLERANCE,
    sleeveFrom: "the top of the sleeve to the cuff",
    sizes: {
      S: { chest: [20, 50.8], length: [27, 68.6], sleeve: [23.5, 59.7] },
      M: { chest: [21, 53.3], length: [28, 71], sleeve: [24, 61] },
      L: { chest: [23, 58.4], length: [29, 73.7], sleeve: [24, 61] },
      XL: { chest: [25, 63.5], length: [30, 76.2], sleeve: [24, 61] },
      "2XL": { chest: [26.5, 67.3], length: [31, 78.7], sleeve: [24, 61] },
    },
  },
  chaser: {
    name: "Stanley/Stella Chaser hoodie",
    fit: "Relaxed fit",
    sizeUp: "European sizing: Printful suggests US customers order one size up.",
    tolerance: BLANK_TOLERANCE,
    sleeveFrom: "the top of the sleeve to the cuff",
    sizes: {
      S: { chest: [22.5, 57.2], length: [26.75, 68], sleeve: [22.75, 57.8] },
      M: { chest: [24, 61], length: [27.5, 70], sleeve: [23, 58.4] },
      L: { chest: [25.5, 64.8], length: [28.25, 71.8], sleeve: [23.5, 59.7] },
      XL: { chest: [27.5, 70], length: [29.5, 75], sleeve: [23.75, 60.3] },
      "2XL": { chest: [29.5, 75], length: [30.5, 77.5], sleeve: [24, 61] },
    },
  },
  aopTee: {
    name: "all-over print tee",
    fit: "Regular fit",
    tolerance: AOP_TOLERANCE,
    sleeveFrom: "the shoulder seam to the sleeve's hem",
    sizes: {
      XS: { chest: [15.75, 40], length: [26, 66], sleeve: [8.25, 21] },
      S: { chest: [17.375, 44], length: [26.75, 68], sleeve: [8.625, 22] },
      M: { chest: [18.875, 48], length: [27.5, 70], sleeve: [9, 23] },
      L: { chest: [21.25, 54], length: [28.375, 72], sleeve: [9.5, 24] },
      XL: { chest: [23.625, 60], length: [29.125, 74], sleeve: [9.875, 25] },
      "2XL": { chest: [26, 66], length: [29.875, 76], sleeve: [10.25, 26] },
    },
  },
  aopHoodie: {
    name: "all-over print hoodie",
    fit: "Relaxed fit, dropped shoulders",
    tolerance: AOP_TOLERANCE,
    sleeveFrom: "the dropped shoulder seam to the cuff",
    sizes: {
      XS: { chest: [19.25, 49], length: [26.125, 66.5], sleeve: [22, 56] },
      S: { chest: [20.125, 51], length: [26.75, 68], sleeve: [22.5, 57] },
      M: { chest: [20.875, 53], length: [27.5, 70], sleeve: [22.875, 58] },
      L: { chest: [22.625, 57.5], length: [28.125, 71.5], sleeve: [23.625, 60] },
      XL: { chest: [24.125, 61.3], length: [28.75, 73], sleeve: [24.375, 62] },
      "2XL": { chest: [25.75, 65.5], length: [29.125, 74], sleeve: [25, 63.5] },
    },
  },
  ccCap: {
    // The A-OK cap's blank, as its own record names it. One size: no chart.
    name: "Comfort Colors Coastal Washed Cap",
    decoration: "embroidered",
    sizes: {},
  },
};

/** What the product page needs to draw a chart. Plain data, so the server can hand it to the browser. */
export type SizeChart = {
  garment: string;
  fit: string;
  sizeUp?: string;
  tolerance: string;
  sleeveFrom?: string;
  /** How to pick from the chart, and what to do between two sizes. */
  choose: string;
  rows: Array<{ size: string; chest: string; length: string; sleeve?: string }>;
};

type ProductForGarment = {
  handle: string;
  productType: string;
  description?: string;
  variants: { edges: ReadonlyArray<{ node: { sku?: string | null } }> };
};

/** The garment a product's own record names: its description, or an edge-to-edge print. */
function namedGarment(product: ProductForGarment, placement?: string): GarmentKey | null {
  const hoodie = /hoodie/i.test(product.productType);
  if (placement === "all-over") return hoodie ? "aopHoodie" : /t-?shirt/i.test(product.productType) ? "aopTee" : null;
  const text = product.description ?? "";
  if (/Bella \+ Canvas 3001/i.test(text)) return "bc3001";
  if (/Bella \+ Canvas 3501/i.test(text)) return "bc3501";
  if (/Gildan 18500/i.test(text)) return "gildan18500";
  if (/Gildan 18000/i.test(text)) return "gildan18000";
  if (/Cotton Heritage/i.test(text)) return "m2480";
  if (/Stanley\/Stella Chaser/i.test(text)) return "chaser";
  if (/\b(hats?|caps?)\b/i.test(product.productType) && /Comfort Colors/i.test(text)) return "ccCap";
  return null;
}

/**
 * The garment a product is printed on, or null when no record says. Its own record first; else, for
 * older products whose copy names no blank, the Printful variants it sends (each SKU is
 * "printful-<variant id>", one blank, colour and size): when they are variants another product's record
 * names, it is that garment. `placementOf` gives a product's Printful placement ("front" or
 * "all-over"), a server-only catalog field.
 */
export function garmentOf<P extends ProductForGarment>(
  product: P,
  all: readonly P[],
  placementOf: (product: P) => string | undefined = () => undefined
): GarmentKey | null {
  const own = namedGarment(product, placementOf(product));
  if (own) return own;

  const skus = new Set(product.variants.edges.map((edge) => edge.node.sku).filter((sku): sku is string => Boolean(sku)));
  if (skus.size === 0) return null;
  const found = new Set<GarmentKey>();
  for (const other of all) {
    if (other.handle === product.handle) continue;
    if (!other.variants.edges.some((edge) => edge.node.sku && skus.has(edge.node.sku))) continue;
    const garment = namedGarment(other, placementOf(other));
    if (garment) found.add(garment);
  }
  // Two garments sharing one Printful variant can't happen; if records ever disagree, show nothing.
  return found.size === 1 ? Array.from(found)[0] : null;
}

const FRACTIONS: Record<string, string> = {
  "0.125": "⅛",
  "0.25": "¼",
  "0.375": "⅜",
  "0.5": "½",
  "0.625": "⅝",
  "0.75": "¾",
  "0.875": "⅞",
};

/** 26.75 → "26¾ in". */
export function formatInches(value: number): string {
  const whole = Math.floor(value);
  const part = FRACTIONS[String(Math.round((value - whole) * 1000) / 1000)];
  if (value === whole) return `${whole} in`;
  return part ? `${whole}${part} in` : `${value} in`;
}

function both([inches, cm]: Measure): string {
  return `${formatInches(inches)} / ${cm} cm`;
}

/**
 * How to pick a size from the chart. Measuring one you own and comparing is Printful's own tip, on every size guide of
 * its (read 22 December 2026), and the chest is measured the same way there: flat, armpit to armpit. Printful and the
 * makers give no advice for between two sizes, so the larger one is the shop's: a loose fit can be worn, a tight one
 * can't be exchanged.
 */
function chooseLine(name: string): string {
  const kind = /hoodie/i.test(name) ? "hoodie" : /sweatshirt/i.test(name) ? "sweatshirt" : "tee";
  return `To compare, lay a ${kind} that fits you flat and measure it from armpit to armpit. Between two sizes? Take the larger one.`;
}

/** The chart for a garment, in the sizes this product sells and in the order given; null when none fits. */
export function sizeChartFor(garment: GarmentKey | null, sizes: readonly string[]): SizeChart | null {
  if (!garment) return null;
  const spec = GARMENTS[garment];
  const rows = sizes
    .filter((size) => spec.sizes[size])
    .map((size) => {
      const row = spec.sizes[size];
      return {
        size,
        chest: both(row.chest),
        length: both(row.length),
        ...(row.sleeve ? { sleeve: both(row.sleeve) } : {}),
      };
    });
  if (rows.length === 0 || !spec.fit || !spec.tolerance) return null;
  return {
    garment: spec.name,
    fit: spec.fit,
    ...(spec.sizeUp ? { sizeUp: spec.sizeUp } : {}),
    tolerance: spec.tolerance,
    ...(spec.sleeveFrom && rows.some((row) => row.sleeve) ? { sleeveFrom: spec.sleeveFrom } : {}),
    choose: chooseLine(spec.name),
    rows,
  };
}
