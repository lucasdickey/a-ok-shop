import { NextRequest, NextResponse } from "next/server";
import { aiMadeImages } from "@/app/lib/ai-photo";
import { getAllProducts, getProductsByCategory } from "@/app/lib/catalog";
import { listedForAgents } from "@/app/lib/fair-made";
import { withSizesOnSale } from "@/app/lib/sizes";

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const category = searchParams.get("category");

    // Nothing on the site calls this list, so whoever reads it is an agent or a script: it lists only
    // fair-made products, like every other agent list (listedForAgents in app/lib/fair-made.ts).
    // Only the sizes checkout sells (sizes.ts, withSizesOnSale), not the catalog's raw size list.
    const products = listedForAgents(category ? getProductsByCategory(category) : getAllProducts()).map((product) => ({
      ...withSizesOnSale(product),
      ai_made_images: aiMadeImages(product.images.edges.map(({ node }) => node)),
    }));

    return NextResponse.json({
      products,
      count: products.length,
    });
  } catch (error) {
    console.error("Error fetching products:", error);
    return NextResponse.json(
      { error: "Failed to fetch products" },
      { status: 500 }
    );
  }
}
