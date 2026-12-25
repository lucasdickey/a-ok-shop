import { getAllProducts, getProductsByCategory, type SimpleProduct } from "@/app/lib/catalog";
import { newTileSeed } from "@/app/lib/tileColors";
import ProductBrowser from "./ProductBrowser";
import { toCardProduct } from "@/app/lib/card-product";
import { CATEGORY_FILTERS, categoryPageTitle, categorySearchPage } from "./categories";
import { shareMetadata } from "@/app/lib/share";

// The shop page's search title. A category with its own (the hoodies list) gets that, at its own address; another
// category names itself in the tab but stays the shop page for search (categoryPageTitle).
export async function generateMetadata(props: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const searchParams = await props.searchParams;
  const category = typeof searchParams.category === "string" ? searchParams.category : "";
  return shareMetadata(
    categorySearchPage(category) ?? {
      path: "/products",
      title: categoryPageTitle(category),
      description: "Tees and hoodies about tokens, context windows and the interesting mistakes in between. Printed when you order.",
    }
  );
}

export const dynamic = "force-dynamic";
export const revalidate = 0; // Disable caching for this page

export default async function ProductsPage(props: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const searchParams = await props.searchParams;
  let products: SimpleProduct[] = [];
  // Product ids in each category, worked out here with the catalog's own rules so the
  // browser can switch categories in place without asking the server again.
  const categoryIds: Record<string, string[]> = {};
  let error = null;

  const category =
    typeof searchParams.category === "string" ? searchParams.category.toLowerCase() : "";

  try {
    products = getAllProducts();
    const categories = new Set(CATEGORY_FILTERS.map((filter) => filter.category).filter(Boolean));
    // Also honor a category that has no chip, e.g. an older link.
    if (category) categories.add(category);
    for (const name of Array.from(categories)) {
      categoryIds[name] = getProductsByCategory(name).map((product) => product.id);
    }
  } catch (err) {
    console.error("Error in products page:", err);
    error = err instanceof Error ? err.message : "Unknown error occurred";
  }

  return (
    <>
      {error ? (
        <div role="alert" className="receipt-slip mx-5 mt-10 sm:mx-8 lg:mx-[4vw]">
          <p className="micro border-b border-dashed border-dark pb-3 text-primary">Error loading products</p>
          <p className="mt-3">{error}</p>
          <p className="mt-2 text-sm">Please try again or contact support if the issue persists.</p>
        </div>
      ) : null}
      {/* ProductBrowser reads the category from the address. The page is drawn on each visit
          (force-dynamic), so the server sends the whole grid and needs no Suspense placeholder. None on
          purpose: if the grid's script file failed to load, a placeholder would replace the server's
          grid with its "Loading" line, leaving Google no product links (app/lib/keep-server-page.ts). */}
      <ProductBrowser products={products.map(toCardProduct)} categoryIds={categoryIds} tileSeed={newTileSeed()} />
    </>
  );
}
