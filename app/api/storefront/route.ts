import { NextResponse } from "next/server";
import { aiPhotoCaption } from "@/app/lib/ai-photo";
import { getAllProducts, getProductsByCategory } from "@/app/lib/catalog";
import { getChaosMonkeys } from "@/app/lib/chaos-monkeys";
import { listedForAgents } from "@/app/lib/fair-made";
import { getClothingSizes, isClothing, sizesInColor } from "@/app/lib/sizes";

// What the storefront shows, for the in-page agent tools (components/WebMcpTools.tsx).
// Built from the same catalog as the shop pages, so it never lists agent-only items.
// `products` holds only fair-made products (app/lib/fair-made.ts): the agent's search reads those alone.
// The others stay on sale, so they come under `unlisted`, for an agent that already names one by handle.
export const dynamic = "force-static";

const CATEGORIES = [
  { id: "t-shirts", label: "Tees" },
  { id: "hoodies", label: "Hoodies" },
  { id: "hats", label: "Hats" },
] as const;

export async function GET() {
  const categoryOf = new Map<string, string>();
  for (const category of CATEGORIES) {
    for (const product of getProductsByCategory(category.id)) {
      if (!categoryOf.has(product.id)) categoryOf.set(product.id, category.label);
    }
  }

  const all = getAllProducts();
  const listed = new Set(listedForAgents(all, all).map((product) => product.id));
  const items = all.map((product) => {
    const variants = product.variants.edges.map(({ node }) => {
      const option = (name: string) =>
        node.selectedOptions?.find((o) => o.name.toLowerCase() === name)?.value;
      return { id: node.id, color: option("color"), size: option("size"), available: node.availableForSale };
    });
    const colorOption = product.options?.find((o) => o.name.toLowerCase() === "color")?.values ?? [];
    const sellableColors = colorOption.filter((color) => variants.some((v) => v.color === color && v.available));
    const images = product.images.edges.map(({ node }) => node);
    // A picture and, when an image model made it, what the product page says under it.
    const picture = (image: (typeof images)[number] | undefined) => ({
      image: image?.url ?? null,
      imageNote: image ? aiPhotoCaption(image) : null,
    });
    // The blank's sizes, less those off sale in a color (White XS, for one): the same rule as the
    // product page and every checkout (sizes.ts, sizesInColor), so an agent is never offered a
    // size checkout would refuse.
    const blankSizes = isClothing(product.productType, product.tags) ? getClothingSizes(product) : [];
    const sizesFor = (color?: string) => (blankSizes.length > 0 ? sizesInColor(blankSizes, variants, color) : []);
    return {
      handle: product.handle,
      listed: listed.has(product.id),
      title: product.title,
      url: `/products/${product.handle}`,
      category: categoryOf.get(product.id) ?? product.productType,
      price: Number(product.priceRange.minVariantPrice.amount),
      currency: product.priceRange.minVariantPrice.currencyCode,
      description: product.description.slice(0, 400),
      ...picture(images[0]),
      colors: sellableColors.map((name) => ({
        name,
        swatch: product.swatches?.[name] ?? null,
        ...picture(images.find((image) => image.color === name)),
        sizes: sizesFor(name),
      })),
      // In any color; each color's own list is under colors.
      sizes: sizesFor(),
      variants,
    };
  });

  const chaosMonkeys = getChaosMonkeys().map((monkey) => ({
    id: monkey.id,
    title: monkey.title,
    slogan: monkey.slogan,
    joke: monkey.joke,
    date: monkey.date,
    image: monkey.image,
    url: `/chaos-monkeys#n${monkey.id}`,
  }));

  return NextResponse.json({
    products: items.filter((item) => item.listed),
    unlisted: items.filter((item) => !item.listed),
    chaosMonkeys,
  });
}
