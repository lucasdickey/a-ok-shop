import { NextRequest, NextResponse } from "next/server";
import { getProductByHandle } from "@/app/lib/catalog";
import { withSizesOnSale } from "@/app/lib/sizes";

export async function GET(
  request: NextRequest,
  { params }: { params: { handle: string } }
) {
  try {
    const product = getProductByHandle(params.handle);

    if (!product) {
      return NextResponse.json(
        { error: "Product not found" },
        { status: 404 }
      );
    }

    // Only the sizes checkout sells (sizes.ts, withSizesOnSale), not the catalog's raw size list.
    return NextResponse.json({ product: withSizesOnSale(product) });
  } catch (error) {
    console.error("Error fetching product:", error);
    return NextResponse.json(
      { error: "Failed to fetch product" },
      { status: 500 }
    );
  }
}
