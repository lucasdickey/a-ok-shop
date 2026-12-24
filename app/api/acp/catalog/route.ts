import { NextRequest, NextResponse } from "next/server";

import { aiMadeImages } from "@/app/lib/ai-photo";
import { getAllProducts } from "@/app/lib/catalog";
import { getCorsHeaders } from "@/app/lib/cors";
import { listedForAgents } from "@/app/lib/fair-made";
import { withSizesOnSale } from "@/app/lib/sizes";
import { absoluteUrl } from "@/app/lib/site";

type CatalogProduct = ReturnType<typeof getAllProducts>[number];

type VariantNode = CatalogProduct["variants"]["edges"][number]["node"];

function normaliseImageUrl(url: string | null | undefined) {
  if (!url) {
    return null;
  }

  return absoluteUrl(url);
}

function mapVariant(product: CatalogProduct, variant: VariantNode) {
  const attributes = (variant.selectedOptions || []).reduce<
    Record<string, string>
  >((acc, option) => {
    if (option?.name && option?.value) {
      acc[option.name] = option.value;
    }
    return acc;
  }, {});

  return {
    id: variant.id,
    title: variant.title,
    sku: variant.sku ?? undefined,
    availableForSale: Boolean(variant.availableForSale),
    pricing: {
      currency: product.priceRange.minVariantPrice.currencyCode,
      amount: parseFloat(variant.price.amount),
      compareAtAmount: variant.compareAtPrice
        ? parseFloat(variant.compareAtPrice.amount)
        : undefined,
    },
    attributes,
  };
}

function mapProduct(product: CatalogProduct) {
  const options = (product.options || []).map((option) => ({
    name: option.name,
    values: option.values,
  }));

  const variants = product.variants.edges.map((edge) =>
    mapVariant(product, edge.node)
  );

  const media = product.images.edges
    .map((edge) => {
      const url = normaliseImageUrl(edge.node.url);
      if (!url) {
        return null;
      }

      return {
        id: edge.node.id,
        type: "image" as const,
        url,
        altText: edge.node.altText ?? undefined,
      };
    })
    .filter((value): value is NonNullable<typeof value> => Boolean(value));

  return {
    id: product.id,
    handle: product.handle,
    title: product.title,
    description: product.description,
    descriptionHtml: product.descriptionHtml || undefined,
    productType: product.productType || undefined,
    tags: product.tags,
    options,
    variants,
    media,
    ai_made_images: aiMadeImages(media),
    defaultPrice: {
      currency: product.priceRange.minVariantPrice.currencyCode,
      amount: parseFloat(product.priceRange.minVariantPrice.amount),
    },
    createdAt: product.createdAt,
    updatedAt: product.updatedAt ?? product.createdAt,
  };
}

type CatalogResponse = {
  protocol: string;
  merchant: {
    id: string;
    name: string;
    currency: string;
  };
  catalog: {
    products: Array<ReturnType<typeof mapProduct>>;
  };
};

export async function GET(request: NextRequest) {
  // Fair-made products only (app/lib/fair-made.ts); the others stay on sale with their own pages.
  const products = listedForAgents(getAllProducts());

  const response: CatalogResponse = {
    protocol: "acp-draft-2024-12",
    merchant: {
      id: process.env.NEXT_PUBLIC_SHOP_NAME || "a-ok-shop",
      name: process.env.NEXT_PUBLIC_SHOP_NAME || "A-OK",
      currency:
        products[0]?.priceRange.minVariantPrice.currencyCode || "USD",
    },
    catalog: {
      // Only the sizes checkout sells (sizes.ts, withSizesOnSale), not the catalog's raw size list.
      products: products.map((product) => mapProduct(withSizesOnSale(product))),
    },
  };

  const origin = request.headers.get("origin");

  return NextResponse.json(response, {
    headers: getCorsHeaders(origin),
  });
}

export function OPTIONS(request: NextRequest) {
  const origin = request.headers.get("origin");

  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(origin),
  });
}

export const runtime = "nodejs";
