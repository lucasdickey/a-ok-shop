import { NextRequest, NextResponse } from "next/server";
import { getAgentProducts } from "@/app/lib/catalog";
import { getCorsHeaders } from "@/app/lib/cors";
import { getClothingSizes, isClothing, sizesInColor, sizesOnSale } from "@/app/lib/sizes";
import { listedForAgents } from "@/app/lib/fair-made";

type Variant = { availableForSale: boolean; selectedOptions?: readonly { name: string; value: string }[] };

const optionOf = (variant: Variant, name: string): string | undefined =>
  variant.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;

/**
 * Each color on sale with the sizes it sells in, in the catalog's order, as the purchase checks them
 * (sizesInColor): White has no XS on the Bella + Canvas 3001 tees while Printful is out of it, so
 * White lists S-2XL where other colors list XS-2XL. A color with no size on sale is left out. Empty
 * for a product that takes no size, or whose variants name no color.
 */
function sizesByColor(product: Parameters<typeof sizesOnSale>[0]): Record<string, string[]> {
  if (!isClothing(product.productType, product.tags ?? [])) return {};
  const variants = product.variants.edges.map(({ node }) => ({
    color: optionOf(node, "color"),
    size: optionOf(node, "size"),
    available: node.availableForSale,
  }));
  const byColor = new Map<string, string[]>();
  for (const { color } of variants) {
    if (!color || byColor.has(color)) continue;
    byColor.set(color, sizesInColor(getClothingSizes(product), variants, color));
  }
  return Object.fromEntries(Array.from(byColor).filter(([, sizes]) => sizes.length > 0));
}

export async function GET(request: NextRequest) {
  // Agent feed: includes agent-only SKUs the storefront hides, and only fair-made garments (app/lib/fair-made.ts).
  const products = listedForAgents(getAgentProducts());
  const origin = request.headers.get("origin");
  const corsHeaders = getCorsHeaders(origin);

  const agentProducts = products.map((product) => {
    const firstVariant = product.variants.edges[0]?.node;
    const amount = firstVariant ? parseFloat(firstVariant.price.amount) : 0;
    const currency = firstVariant?.price.currencyCode || "USD";

    return {
      id: product.id,
      handle: product.handle, // the purchase takes { handle, variantId, quantity, size }
      title: product.title,
      description: product.description,
      price: `${amount.toFixed(2)} ${currency}`,
      buyUrl: `/api/mpp/purchase`, // Base endpoint for buying via MPP
      // The sizes on sale in any color (sizesOnSale); the purchase refuses any other. Empty for non-clothing.
      sizes: sizesOnSale(product),
      // The sizes on sale in each color, since one color can lack a size the others have (White XS).
      sizesByColor: sizesByColor(product),
      variants: product.variants.edges.map((edge) => ({
        id: edge.node.id,
        title: edge.node.title,
        price: parseFloat(edge.node.price.amount),
        currency: edge.node.price.currencyCode,
        sku: edge.node.sku,
        available: edge.node.availableForSale,
      })),
      // What the purchase really takes: a Machine Payments Protocol credential holding a Stripe shared
      // payment token. It refuses a Tempo (crypto) credential, and has no x402 handling.
      capabilities: {
        paymentProtocols: ["stripe-mpp"],
        methods: ["spt"],
      },
    };
  });

  return NextResponse.json(
    {
      version: "1.0.0",
      shop: "A-OK",
      description: "Agentic commerce feed for machine-to-machine shopping.",
      products: agentProducts,
      endpoints: {
        catalog: "/api/mpp/products",
        buy: "/api/mpp/purchase",
      },
      testing:
        'Add "dry_run": true to the purchase body (or ?dry_run=1) to get the priced order, and to check a payment credential\'s form, without being charged. Send it once, under that name: other test-flag names (dryrun, test_mode, sandbox...), repeated values and any field the purchase doesn\'t read are refused, never ignored.',
    },
    { headers: corsHeaders }
  );
}

export function OPTIONS(request: NextRequest) {
  const origin = request.headers.get("origin");
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(origin),
  });
}
