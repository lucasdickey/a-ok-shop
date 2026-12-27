import { findCatalogVariant, getProductByHandle } from "@/app/lib/catalog";

/**
 * Gives a product a print file whose size isn't on record (app/lib/tee-print.ts), as a new design's would be, on the
 * back when it prints there, else on the front. Returns what puts the catalog back.
 */
export function giveNewPrintFile(handle: string): () => void {
  const design = findCatalogVariant(getProductByHandle(handle)!.variants.edges[0].node.id)!.product.printful!;
  const area = design.backFiles ? "backFiles" : "files";
  const saved = design[area]!;
  design[area] = Object.fromEntries(Object.keys(saved).map((color) => [color, "merch/2027-01-01-new/new-print.png"]));
  return () => void (design[area] = saved);
}
