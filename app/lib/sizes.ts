// Kept separate from catalog.ts so client components can use it without bundling the catalog.

/** Default sizes for clothing printed on demand. Individual blanks can restrict this list. */
export const CLOTHING_SIZES: readonly string[] = ["XS", "S", "M", "L", "XL", "2XL"];

/** Tees, hoodies and crewneck sweatshirts take a size. */
export function isClothing(productType: string, tags: readonly string[] = []): boolean {
  return [productType, ...tags].some((value) => {
    const text = value.toLowerCase();
    return text.includes("t-shirt") || text.includes("tshirt") || text.includes("hoodie") || text.includes("sweatshirt");
  });
}

/**
 * Whether a product page says "Size / One size" where a garment's size picker would be: true for a
 * product that isn't clothing, isn't a download (tagged "digital", like the machine-payable sticker)
 * and whose variants name no size, like the cap.
 */
export function showsOneSize(
  product: { productType: string; tags?: readonly string[] },
  variants: readonly { selectedOptions?: readonly { name: string; value: string }[] | null }[]
): boolean {
  const tags = product.tags ?? [];
  if (isClothing(product.productType, tags)) return false;
  if (tags.some((tag) => tag.toLowerCase() === "digital")) return false;
  return !variants.some((v) => v.selectedOptions?.some((o) => o.name.toLowerCase() === "size" && o.value));
}

/** Use a blank's supported sizes when specified, keeping the existing default otherwise. */
export function getClothingSizes(product: { supportedSizes?: readonly string[] }): readonly string[] {
  return product.supportedSizes ?? CLOTHING_SIZES;
}

/** A variant as color, size and whether it is on sale (`availableForSale` in product-catalog.json). */
export type SizedVariant = { color?: string | null; size?: string | null; available?: boolean };

/**
 * The sizes a garment is sold in, in one color: `sizes` (its blank's, from getClothingSizes), less
 * any size whose variant in that color is off sale. That is how one color in one size is taken off
 * sale while Printful is out of it, such as White XS on the Bella + Canvas 3001: set that variant's
 * `availableForSale` to false in product-catalog.json, and back to true when Printful has it again.
 *
 * `variants` may list every variant (with `available`) or only those on sale. A color whose
 * variants carry no size keeps every size. With no color, a size counts if any color has it.
 * The product page, the cart's picks, every checkout, the in-browser agent tools (through
 * /api/storefront) and the agent-readable pages (agent-docs.ts) use this, so they agree.
 */
export function sizesInColor(
  sizes: readonly string[],
  variants: readonly SizedVariant[],
  color?: string | null
): string[] {
  const wanted = color?.trim().toLowerCase();
  const inColor = variants.filter((v) => !wanted || !v.color || v.color.toLowerCase() === wanted);
  if (!inColor.some((v) => v.size)) return [...sizes];
  return sizes.filter((size) => inColor.some((v) => v.size === size && v.available !== false));
}

/**
 * Checks the size an agent asked for (any case) against what a product is sold in: `sizes` in any
 * color, `inColor` in the chosen one (both from sizesInColor). Returns the size as the shop writes
 * it, or why it can't be had with the sizes the agent can pick instead. Used by the in-browser agent
 * tools (components/WebMcpTools.tsx), so they offer what checkout accepts.
 */
export function chooseSize(
  requested: unknown,
  sizes: readonly string[],
  inColor: readonly string[],
  color?: string | null
): { size: string } | { error: string; sizes: string[] } {
  const offered = [...inColor];
  const wanted = requested === undefined || requested === null ? "" : String(requested).trim().toLowerCase();
  if (!wanted) return { error: "Choose a size.", sizes: offered };
  const size = inColor.find((s) => s.toLowerCase() === wanted);
  if (size) return { size };
  const elsewhere = sizes.find((s) => s.toLowerCase() === wanted);
  if (elsewhere && color) return { error: `${elsewhere} isn't available in ${color} right now.`, sizes: offered };
  return { error: `"${String(requested)}" isn't a size we print for this product.`, sizes: offered };
}

/** What sizesOnSale reads of a product: its type and tags, its blank's sizes and its variants. */
export type SizedProduct = {
  productType: string;
  tags?: readonly string[];
  supportedSizes?: readonly string[];
  variants: {
    edges: readonly { node: { availableForSale: boolean; selectedOptions?: readonly { name: string; value: string }[] } }[];
  };
};

/**
 * The sizes a garment is on sale in, in any color: its blank's sizes less any size that is off sale
 * in every color, as checkout checks them. Empty for a product that takes no size. The agent pages,
 * /llms.txt and the share cards name these, so none offers a size that checkout refuses. Given a
 * `color`, only the sizes on sale in that color (sizesInColor), as a share card names for the color
 * its photo shows: White XS on the Bella + Canvas 3001 is off sale while Black XS sells.
 */
export function sizesOnSale(product: SizedProduct, color?: string | null): string[] {
  if (!isClothing(product.productType, product.tags ?? [])) return [];
  const variants = product.variants.edges.map(({ node }) => {
    const option = (name: string) => node.selectedOptions?.find((o) => o.name.toLowerCase() === name)?.value;
    return { color: option("color"), size: option("size"), available: node.availableForSale };
  });
  return sizesInColor(getClothingSizes(product), variants, color);
}

/** What withSizesOnSale reads and returns: a sized product with its options and each variant's sale flag. */
type ProductWithOptions = SizedProduct & { options?: readonly { name: string; values: readonly string[] }[] };

/**
 * A product as the agent catalog feeds hand it out (/api/acp/catalog, /api/mpp/catalog and
 * /api/catalog): its Size option holds only sizesOnSale, and a variant whose size the blank lacks
 * (getClothingSizes) reads as off sale, as checkout refuses both. The catalog's own size list can
 * name more, such as XS on the Operator Turnaround hoodie, whose Chaser blank has no XS, or on the
 * Virtual Machine tee, sold only in White, where XS is off sale. A product that takes no size is
 * returned as it is.
 */
export function withSizesOnSale<P extends ProductWithOptions>(product: P): P {
  if (!isClothing(product.productType, product.tags ?? [])) return product;
  const onSale = sizesOnSale(product);
  const blank = getClothingSizes(product);
  const isSize = (name: string) => name.toLowerCase() === "size";
  return {
    ...product,
    options: product.options?.map((option) =>
      isSize(option.name) ? { ...option, values: option.values.filter((value) => onSale.includes(value)) } : option
    ),
    variants: {
      ...product.variants,
      edges: product.variants.edges.map((edge) => {
        const size = edge.node.selectedOptions?.find((o) => isSize(o.name))?.value;
        if (!size || blank.includes(size) || !edge.node.availableForSale) return edge;
        return { ...edge, node: { ...edge.node, availableForSale: false } };
      }),
    },
  };
}
