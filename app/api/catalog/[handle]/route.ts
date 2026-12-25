import { NextRequest, NextResponse } from "next/server";
import { aiMadeImages } from "@/app/lib/ai-photo";
import { getProductByHandle } from "@/app/lib/catalog";
import { withSizesOnSale } from "@/app/lib/sizes";

export async function GET(
  request: NextRequest,
  props: { params: Promise<{ handle: string }> }
) {
  const params = await props.params;
  try {
    const product = getProductByHandle(params.handle);

    if (!product) {
      return NextResponse.json(
        { error: "Product not found" },
        { status: 404 }
      );
    }

    // Only the sizes checkout sells (sizes.ts, withSizesOnSale), not the catalog's raw size list.
    // The same product as in the whole list (/api/catalog), its AI-made pictures named too.
    return NextResponse.json({
      product: { ...withSizesOnSale(product), ai_made_images: aiMadeImages(product.images.edges.map(({ node }) => node)) },
    });
  } catch (error) {
    console.error("Error fetching product:", error);
    return NextResponse.json(
      { error: "Failed to fetch product" },
      { status: 500 }
    );
  }
}
