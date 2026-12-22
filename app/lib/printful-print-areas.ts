import { getAgentProducts } from "@/app/lib/catalog";
import { maskPrintfulSecrets, printfulFetch, PrintfulError, type PrintfulSettings } from "@/app/lib/printful";
import { withSizesOnSale } from "@/app/lib/sizes";

/*
 * Reads from Printful how large the print areas are on every garment, color and size the shop sells,
 * for app/api/printful/print-areas. It only reads (GET), and changes nothing in Printful or in how
 * orders are sent.
 *
 * The Printful product behind a garment isn't written in the catalog, so Printful is asked:
 * - GET /products/variant/<id> names the variant's product.
 * - GET /products/<product id> lists that product's variants, and what each kind of print file costs extra.
 * - GET /mockup-generator/printfiles/<product id> gives the print areas of all its variants.
 * One round thus settles a whole blank, and the next starts from the first variant still without one.
 *
 * The last answer's shape, from Printful's v1 docs: `printfiles` lists areas as { printfile_id, width,
 * height, dpi, fill_mode, can_rotate }, in pixels, and `variant_printfiles` gives each variant's areas
 * as { variant_id, placements: { front: <printfile_id>, ... } }. No technique is named, so Printful
 * answers for the product's default one.
 *
 * What goes to the caller is picked field by field. Printful's error text goes only into `log`, for
 * the server log, with the shop's keys masked.
 */

const REQUEST_TIMEOUT_MS = 10_000;
/** Start no new round after this long, so the answer is out before the route's own time limit. */
const START_WITHIN_MS = 25_000;
/** The shop sells on under ten blanks. This only bounds the calls if Printful's answers make no sense. */
const MAX_ROUNDS = 15;

const UNREADABLE = "Printful's answer couldn't be read";

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** A Printful variant the shop sells. */
export type SoldVariant = { id: number; color: string | null; size: string | null };

export type PrintArea = {
  widthInches: number;
  heightInches: number;
  /** Printful's own numbers, which the inches are worked out from: pixels divided by dpi. */
  widthPixels: number;
  heightPixels: number;
  dpi: number;
  /** Printful's own word on how a file of another shape or size is fitted, such as "fit" or "cover". */
  fillMode: string | null;
  canRotate: boolean | null;
  printfileId: number;
};

export type ProductPrintAreas = {
  productId: number;
  name: string | null;
  /** Printful's placement names ("front", "front_large", "back"...) and its label for each. */
  placementLabels: Record<string, string>;
  /** What Printful lists for each kind of print file, with its extra price. */
  filePrices: Array<{ id: string | null; type: string | null; title: string | null; additionalPrice: string | null }>;
  currency: string | null;
  /** Variants that share the same areas, by placement. An area is null when Printful's answer doesn't give its size. */
  areas: Array<{ sizes: string[]; placements: Record<string, PrintArea | null>; variants: SoldVariant[] }>;
};

export type PrintAreasAnswer =
  /** "partial": something couldn't be read. `notRead` says which variants, or an area above is null. */
  | {
      status: "ok" | "partial";
      /** When Printful was asked, so a kept copy of the answer shows its age. */
      readAt: string;
      products: ProductPrintAreas[];
      notRead: Array<{ reason: string; variants: SoldVariant[] }>;
    }
  | { status: "not-configured" | "error"; reason: string };

/** `answer` is safe to show anyone. `log` is for the server log only: it may hold Printful's text, masked. */
export type PrintAreasResult = { answer: PrintAreasAnswer; log: string[] };

/** Every Printful variant on sale in the shop, once each, in catalog order. */
export function soldPrintfulVariants(): SoldVariant[] {
  const found = new Map<number, SoldVariant>();
  for (const product of getAgentProducts()) {
    if (!product.availableForSale) continue;
    for (const { node } of withSizesOnSale(product).variants.edges) {
      const id = Number(/^printful-(\d+)$/.exec(node.sku ?? "")?.[1]);
      if (!node.availableForSale || !id || found.has(id)) continue;
      const option = (name: string) => node.selectedOptions?.find((o) => o.name.toLowerCase() === name)?.value ?? null;
      found.set(id, { id, color: option("color"), size: option("size") });
    }
  }
  return Array.from(found.values());
}

/** A failed read. `reason` is the shop's own words, `detail` is for the log. */
class ReadError extends Error {
  readonly reason: string;
  readonly detail: string;
  /** Only this variant or product failed, so the others are still worth asking for. */
  readonly onlyThisOne: boolean;

  constructor(reason: string, detail: string, onlyThisOne = false) {
    super(detail);
    this.reason = reason;
    this.detail = detail;
    this.onlyThisOne = onlyThisOne;
  }
}

type Fields = Record<string, unknown>;

const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const fields = (value: unknown): Fields => (isFields(value) ? value : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string | null => (typeof value === "string" ? value : typeof value === "number" ? String(value) : null);
const isId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const isSize = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

const inches = (pixels: number, dpi: number) => Math.round((pixels / dpi) * 100) / 100;

/** One entry of Printful's `printfiles`, or null when its size doesn't read clearly. */
function readArea(entry: unknown): PrintArea | null {
  const { printfile_id, width, height, dpi, fill_mode, can_rotate } = fields(entry);
  if (!isId(printfile_id) || !isSize(width) || !isSize(height) || !isSize(dpi)) return null;
  return {
    widthInches: inches(width, dpi),
    heightInches: inches(height, dpi),
    widthPixels: width,
    heightPixels: height,
    dpi,
    fillMode: text(fill_mode),
    canRotate: typeof can_rotate === "boolean" ? can_rotate : null,
    printfileId: printfile_id,
  };
}

/** Keeps one value per id. An id given twice with different values keeps null: there is no telling which is right. */
function keepOne<T>(kept: Map<unknown, T | null>, id: unknown, value: T): void {
  const same = !kept.has(id) || JSON.stringify(kept.get(id)) === JSON.stringify(value);
  kept.set(id, same ? value : null);
}

/** Variants with the very same areas, grouped, so a size that prints differently stands out. */
function groupByAreas(variants: ReadonlyArray<{ variant: SoldVariant; placements: Record<string, PrintArea | null> }>): ProductPrintAreas["areas"] {
  const groups = new Map<string, ProductPrintAreas["areas"][number]>();
  for (const { variant, placements } of variants) {
    const key = JSON.stringify(placements);
    const group = groups.get(key) ?? { sizes: [], placements, variants: [] };
    if (variant.size && !group.sizes.includes(variant.size)) group.sizes.push(variant.size);
    group.variants.push(variant);
    groups.set(key, group);
  }
  return Array.from(groups.values());
}

/** Asks Printful for the print areas of every variant given: by default, all the shop sells. */
export async function readPrintAreas(
  settings: Pick<PrintfulSettings, "token" | "storeId" | "printFilesToken">,
  fetchImpl: FetchLike = fetch,
  sold: readonly SoldVariant[] = soldPrintfulVariants()
): Promise<PrintAreasResult> {
  if (!settings.token) return { answer: { status: "not-configured", reason: "PRINTFUL_API_TOKEN isn't set" }, log: [] };

  const mask = (value: string) => maskPrintfulSecrets(value, settings).slice(0, 300);

  /** The `result` of one GET, or a ReadError. */
  async function get(path: string): Promise<Fields> {
    let response: Response;
    let body: string;
    try {
      response = await printfulFetch(settings, fetchImpl, path, { method: "GET", timeoutMs: REQUEST_TIMEOUT_MS });
      body = await response.text();
    } catch (error) {
      const storeUnknown = error instanceof PrintfulError && error.status !== 0;
      throw new ReadError(
        storeUnknown ? "The shop couldn't tell which Printful store to use" : "Printful didn't answer",
        `GET ${path}: ${mask((error as Error).message)}`
      );
    }
    if (!response.ok) {
      throw new ReadError(
        `Printful refused the request (HTTP ${response.status})`,
        `GET ${path} answered ${response.status}: ${mask(body)}`,
        response.status === 400 || response.status === 404
      );
    }
    let json: unknown = null;
    try {
      json = JSON.parse(body);
    } catch {
      // Not JSON: read as no result below.
    }
    const result = fields(json).result;
    if (!isFields(result)) throw new ReadError(UNREADABLE, `GET ${path} gave no result: ${mask(body)}`);
    return result;
  }

  const products: ProductPrintAreas[] = [];
  const notRead: Array<{ reason: string; variants: SoldVariant[] }> = [];
  const log: string[] = [];

  /** The areas of one product's variants. Those Printful gives none for go into `notRead`. */
  async function readAreas(productId: number, variants: readonly SoldVariant[], about: Fields): Promise<void> {
    const path = `/mockup-generator/printfiles/${productId}`;
    const result = await get(path);
    if (!Array.isArray(result.printfiles) || !Array.isArray(result.variant_printfiles)) {
      throw new ReadError(UNREADABLE, `GET ${path} lists no print files: ${mask(JSON.stringify(result))}`, true);
    }
    const areaById = new Map<unknown, PrintArea | null>();
    for (const entry of result.printfiles) {
      const area = readArea(entry);
      if (area) keepOne(areaById, area.printfileId, area);
      else log.push(`GET ${path} has a print file that can't be read: ${mask(JSON.stringify(entry))}`);
    }
    const placementsOf = new Map<unknown, Record<string, PrintArea | null> | null>();
    for (const entry of result.variant_printfiles) {
      const { variant_id, placements } = fields(entry);
      if (!isFields(placements) || Object.keys(placements).length === 0) continue;
      keepOne(
        placementsOf,
        variant_id,
        Object.fromEntries(Object.entries(placements).map(([name, id]) => [name, areaById.get(id) ?? null]))
      );
    }

    const read = variants.flatMap((variant) => {
      const placements = placementsOf.get(variant.id);
      return placements ? [{ variant, placements }] : [];
    });
    const without = variants.filter((variant) => !placementsOf.get(variant.id));
    if (without.length) {
      notRead.push({ reason: "Printful gives no clear print areas for these", variants: without });
      log.push(`GET ${path} has no clear areas for variants ${without.map((variant) => variant.id).join(", ")}`);
    }
    if (!read.length) return;
    products.push({
      productId,
      name: text(about.title),
      placementLabels: Object.fromEntries(
        Object.entries(fields(result.available_placements)).map(([name, label]) => [name, text(label) ?? ""])
      ),
      filePrices: list(about.files).map((file) => {
        const { id, type, title, additional_price } = fields(file);
        return { id: text(id), type: text(type), title: text(title), additionalPrice: text(additional_price) };
      }),
      currency: text(about.currency),
      areas: groupByAreas(read),
    });
  }

  const startedAt = Date.now();
  const readAt = new Date(startedAt).toISOString();
  let left = [...sold];
  for (let round = 0; left.length > 0; round++) {
    if (round >= MAX_ROUNDS || Date.now() - startedAt > START_WITHIN_MS) {
      notRead.push({ reason: "Not asked: Printful took too long, or too many calls", variants: left });
      break;
    }
    // Until Printful says which other variants share its product, a round is about this one alone.
    let current = [left[0]];
    try {
      const variantPath = `/products/variant/${left[0].id}`;
      const productId = fields((await get(variantPath)).variant).product_id;
      if (!isId(productId)) throw new ReadError(UNREADABLE, `GET ${variantPath} names no product`, true);

      const product = await get(`/products/${productId}`);
      const siblings = new Set(list(product.variants).map((variant) => fields(variant).id));
      current = left.filter((variant, index) => index === 0 || siblings.has(variant.id));
      await readAreas(productId, current, fields(product.product));
    } catch (error) {
      if (!(error instanceof ReadError)) throw error;
      log.push(error.detail);
      // A bad key, or a busy or silent Printful, would meet every other call too: stop asking.
      notRead.push({ reason: error.reason, variants: error.onlyThisOne ? current : left });
      if (!error.onlyThisOne) break;
    }
    left = left.filter((variant) => !current.includes(variant));
  }

  if (products.length === 0) {
    return { answer: { status: "error", reason: notRead[0]?.reason ?? "The shop has nothing from Printful on sale" }, log };
  }
  const sizeMissing = products.some((product) => product.areas.some((group) => Object.values(group.placements).includes(null)));
  return { answer: { status: notRead.length || sizeMissing ? "partial" : "ok", readAt, products, notRead }, log };
}
